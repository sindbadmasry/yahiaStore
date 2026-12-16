/* =====================================================================
   2M ERP — Backend extensions (Google Apps Script, V8 runtime)
   ---------------------------------------------------------------------
   This file adds the features required by the new web client without
   touching your existing business logic.

   INSTALL (see backend/README.md for the full Arabic guide):
     1. In your Apps Script project rename your existing function
            function doPost(e) { ... }
        to
            function doPostCore(e) { ... }
        (only the name changes; nothing inside it).
     2. Add this file to the project (File > New > Script, name "Extensions").
     3. Deploy > Manage deployments > Edit > Version: New version > Deploy.
        The /exec URL stays the same.
     4. (Optional) Run `installDailyBackup` once from the editor to schedule
        a daily copy of the spreadsheet to Google Drive.

   How it works: this file defines the new doPost(e). Every request comes
   here first:
     - writes carrying a clientOpId already processed are skipped
       (safe re-sends from the offline queue),
     - new actions are handled here,
     - everything else is forwarded to your doPostCore(e) unchanged,
     - getAllData is enriched with the new tables,
     - successful writes are recorded in the "Audit" sheet.
   ===================================================================== */

var EXT_VERSION = '1.0.0';

/** Leave empty when the script is bound to the spreadsheet. */
var EXT_SPREADSHEET_ID = '';

/** Names of your existing sheets (change if yours differ). */
var EXT_SHEETS = {
  Inventory: 'Inventory',
  Sales: 'Sales',
  Maintenance: 'Maintenance',
  Users: 'Users',
  Settings: 'Settings',
  Expenses: 'Expenses',
  Wallets: 'Wallets',
  Purchases: 'Purchases'
};

/** Sheets created and owned by this extension. */
var EXT_TABLES = {
  Returns: ['ID', 'Date', 'Invoice_ID', 'Customer', 'Items_JSON', 'Total', 'Cost', 'Refund_Method', 'Wallet_Name', 'Reason', 'User', 'Store'],
  Serials: ['Serial', 'Code', 'Product_Name', 'Status', 'Added_Date', 'Invoice_ID', 'Customer', 'Sold_Date', 'Warranty_Months', 'Warranty_End', 'Store', 'Notes'],
  StockCounts: ['ID', 'Date', 'User', 'Store', 'Lines_JSON', 'Diff_Qty', 'Diff_Value', 'Applied', 'Note'],
  Shifts: ['ID', 'Store', 'User', 'Open_Time', 'Opening_Cash', 'Close_Time', 'Expected_Cash', 'Counted_Cash', 'Difference', 'Notes', 'Status', 'Closed_By'],
  Audit: ['Time', 'User', 'Store', 'Action', 'Details', 'Op_ID'],
  Config: ['Key', 'Value'],
  BranchStock: ['Code', 'Store', 'Qty'],
  Transfers: ['ID', 'Date', 'From', 'To', 'Items_JSON', 'User', 'Note'],
  ProductExtras: ['Code', 'Warranty_Months', 'Track_Serial'],
  MaintLog: ['Time', 'Maint_Key', 'Status', 'Note', 'User'],
  Ops: ['Op_ID', 'Time', 'Action']
};

/** Name of the main branch: its stock is derived (total - other branches). */
var MAIN_STORE = 'الرئيسي';

/** Actions that only read data (not audited, not de-duplicated). */
var READ_ACTIONS = { getAllData: 1, login: 1, listBackups: 1, ping: 1 };

/** Sheet stamped with Store/User after a successful core write. */
var STAMP_AFTER = { processSale: 'Sales', saveMaintenance: 'Maintenance', addExpense: 'Expenses', walletTransaction: 'Wallets', savePurchaseInvoice: 'Purchases' };

// =====================================================================
// Entry point
// =====================================================================
function doPost(e) {
  var req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return extJson_({ success: false, error: 'Bad request' }); }
  var action = req.action || '';
  var data = req.data || {};
  var isWrite = !READ_ACTIONS[action];
  var lock = null;

  try {
    if (isWrite) { lock = LockService.getScriptLock(); lock.waitLock(30000); }

    // 1) idempotency for offline re-sends
    if (isWrite && data.clientOpId && extOpSeen_(data.clientOpId)) {
      return extJson_({ success: true, duplicate: true });
    }

    // 2) route
    var result;
    if (action === 'login') result = extLogin_(e, data);
    else if (EXT_ACTIONS[action]) result = EXT_ACTIONS[action](data);
    else {
      result = extCallCore_(e);
      if (action === 'getAllData' && result && typeof result === 'object' && !result.error) result = extEnrich_(result);
      if (result && result.success && EXT_AFTER[action]) {
        try { EXT_AFTER[action](data, result); } catch (hookErr) { result.extWarning = String(hookErr); }
      }
      if (result && result.success && STAMP_AFTER[action]) {
        try { extStampLastRow_(STAMP_AFTER[action], data); } catch (stampErr) { /* non blocking */ }
      }
    }

    // 3) remember op + audit
    if (isWrite && result && result.success) {
      if (data.clientOpId) extMarkOp_(data.clientOpId, action);
      extAudit_(action, data);
    }
    return extJson_(result);
  } catch (err) {
    return extJson_({ success: false, error: String(err && err.message || err) });
  } finally {
    if (lock) try { lock.releaseLock(); } catch (x) { }
  }
}

/** New actions implemented by this file. */
var EXT_ACTIONS = {
  ping: function () { return { success: true, version: EXT_VERSION }; },
  addUser: extAddUser_,
  updateUser: extUpdateUser_,
  updateMaintenance: extUpdateMaintenance_,
  processReturn: extProcessReturn_,
  addSerials: extAddSerials_,
  saveStockCount: extSaveStockCount_,
  openShift: extOpenShift_,
  closeShift: extCloseShift_,
  setConfig: extSetConfig_,
  stockTransfer: extStockTransfer_,
  backupNow: function () { return dailyBackup(); },
  listBackups: extListBackups_
};

/** Hooks run after your original action succeeded. */
var EXT_AFTER = {
  processSale: function (data, result) {
    var items = extItems_(data.items);
    var store = data.auditStore || MAIN_STORE;
    var invoiceId = result.invoiceId || result.id || result.Invoice_ID || '';
    var customer = (data.checkoutDetails && data.checkoutDetails.customer) || '';
    items.forEach(function (it) {
      extBranchAdjust_(it.code, store, -extNum_(it.qty));
      if (it.serial) extMarkSerialSold_(it, invoiceId, customer, store);
    });
  },
  savePurchaseInvoice: function (data) {
    var store = data.auditStore || MAIN_STORE;
    extItems_(data.items).forEach(function (it) {
      extBranchAdjust_(it.code, store, extNum_(it.qty));
      if (it.serials && it.serials.length) extAddSerials_({ code: it.code, serials: it.serials, auditStore: store });
    });
  },
  saveProduct: function (data) {
    if (data.Code === undefined || data.Code === '') return;
    if (data.Warranty_Months === undefined && data.Track_Serial === undefined) return;
    extUpsert_('ProductExtras', 'Code', data.Code, {
      Code: data.Code,
      Warranty_Months: extNum_(data.Warranty_Months),
      Track_Serial: data.Track_Serial ? 'TRUE' : 'FALSE'
    });
  }
};

// =====================================================================
// getAllData enrichment
// =====================================================================
function extEnrich_(res) {
  Object.keys(EXT_TABLES).forEach(function (t) {
    if (t === 'Ops') return;
    var rows = extReadTable_(t);
    if (t === 'Audit') rows = rows.slice(-400);
    if (t === 'MaintLog') rows = rows.slice(-1500);
    res[t] = rows;
  });
  // never ship password hashes to the browser
  if (Array.isArray(res.Users)) {
    res.Users = res.Users.map(function (u) {
      var o = {};
      Object.keys(u).forEach(function (k) { if (!/^pass/i.test(k)) o[k] = u[k]; });
      return o;
    });
  }
  res._ext = { version: EXT_VERSION, mainStore: MAIN_STORE };
  return res;
}

// =====================================================================
// Auth: hashed passwords (migrates plain-text passwords on first login)
// =====================================================================
function extLogin_(e, data) {
  var username = String(data.username || '').trim();
  var password = String(data.password || '');
  var t = extUsers_();
  var row = t ? extFindRow_(t, t.cols.user, username) : -1;

  if (row > 0) {
    var active = t.cols.active ? t.sheet.getRange(row, t.cols.active).getValue() : '';
    if (extIsFalse_(active)) return { success: false, error: 'هذا الحساب موقوف، راجع المدير' };
    var stored = String(t.sheet.getRange(row, t.cols.pass).getValue() || '');
    if (stored.indexOf('sha256$') === 0) {
      if (!extCheckPassword_(password, stored)) return { success: false, error: 'بيانات الدخول غير صحيحة' };
      var role = t.cols.role ? String(t.sheet.getRange(row, t.cols.role).getValue() || '') : '';
      var store = t.cols.store ? String(t.sheet.getRange(row, t.cols.store).getValue() || '') : '';
      return { success: true, user: { username: username, role: role || 'worker', store: store } };
    }
    // plain text: let the original login decide, then upgrade the stored password
    var res = extCallCore_(e);
    if (res && res.success && stored === password) {
      t.sheet.getRange(row, t.cols.pass).setValue(extHashPassword_(password));
    }
    return res;
  }
  return extCallCore_(e);
}

function extUsers_() {
  var sh = extSheet_(EXT_SHEETS.Users);
  if (!sh) return null;
  var h = extHeaders_(sh);
  var find = function (names) { for (var i = 0; i < names.length; i++) { var x = h.indexOf(names[i]); if (x >= 0) return x + 1; } return 0; };
  var cols = {
    user: find(['Username', 'username', 'User', 'Name', 'اسم المستخدم']),
    pass: find(['Password', 'password', 'Pass', 'كلمة المرور']),
    role: find(['Role', 'role', 'الصلاحية']),
    store: find(['Store', 'Branch', 'الفرع']),
    active: find(['Active', 'active'])
  };
  if (!cols.user || !cols.pass) return null;
  return { sheet: sh, cols: cols, headers: h };
}

function extAddUser_(data) {
  var t = extUsers_();
  if (!t) return { success: false, error: 'لم يتم العثور على ورقة المستخدمين أو أعمدتها (Username / Password)' };
  var username = String(data.username || '').trim();
  if (!username || !data.password) return { success: false, error: 'اسم المستخدم وكلمة المرور مطلوبان' };
  if (String(data.password).length < 4) return { success: false, error: 'كلمة المرور قصيرة جداً' };
  if (extFindRow_(t, t.cols.user, username) > 0) return { success: false, error: 'اسم المستخدم مستخدم بالفعل' };
  if (!t.cols.active) t.cols.active = extEnsureColumn_(t.sheet, 'Active');
  if (!t.cols.store) t.cols.store = extEnsureColumn_(t.sheet, 'Store');
  if (!t.cols.role) t.cols.role = extEnsureColumn_(t.sheet, 'Role');
  var width = t.sheet.getLastColumn();
  var row = new Array(width).fill('');
  row[t.cols.user - 1] = username;
  row[t.cols.pass - 1] = extHashPassword_(String(data.password));
  row[t.cols.role - 1] = data.role === 'admin' ? 'admin' : 'worker';
  row[t.cols.store - 1] = data.store || MAIN_STORE;
  row[t.cols.active - 1] = 'TRUE';
  t.sheet.appendRow(row);
  return { success: true };
}

function extUpdateUser_(data) {
  var t = extUsers_();
  if (!t) return { success: false, error: 'لم يتم العثور على ورقة المستخدمين' };
  var row = extFindRow_(t, t.cols.user, String(data.username || '').trim());
  if (row < 1) return { success: false, error: 'المستخدم غير موجود' };
  if (data.role !== undefined) {
    if (!t.cols.role) t.cols.role = extEnsureColumn_(t.sheet, 'Role');
    t.sheet.getRange(row, t.cols.role).setValue(data.role === 'admin' ? 'admin' : 'worker');
  }
  if (data.store !== undefined) {
    if (!t.cols.store) t.cols.store = extEnsureColumn_(t.sheet, 'Store');
    t.sheet.getRange(row, t.cols.store).setValue(data.store);
  }
  if (data.active !== undefined) {
    if (String(data.username) === String(data.auditUser) && !data.active) return { success: false, error: 'لا يمكنك إيقاف حسابك الحالي' };
    if (!t.cols.active) t.cols.active = extEnsureColumn_(t.sheet, 'Active');
    t.sheet.getRange(row, t.cols.active).setValue(data.active ? 'TRUE' : 'FALSE');
  }
  if (data.password) {
    if (String(data.password).length < 4) return { success: false, error: 'كلمة المرور قصيرة جداً' };
    t.sheet.getRange(row, t.cols.pass).setValue(extHashPassword_(String(data.password)));
  }
  return { success: true };
}

function extHashPassword_(pw) {
  var salt = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  return 'sha256$' + salt + '$' + extSha256_(salt + pw);
}
function extCheckPassword_(pw, stored) {
  var p = stored.split('$');
  return p.length === 3 && extSha256_(p[1] + pw) === p[2];
}
function extSha256_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length === 1 ? '0' + v : v; }).join('');
}

// =====================================================================
// Maintenance workflow
// =====================================================================
function extUpdateMaintenance_(data) {
  var sh = extSheet_(EXT_SHEETS.Maintenance);
  if (!sh) return { success: false, error: 'ورقة الصيانة غير موجودة' };
  var row = extLocateMaintenance_(sh, data);
  if (row < 2) return { success: false, error: 'تعذر تحديد طلب الصيانة في الشيت' };
  var set = function (header, value) {
    if (value === undefined || value === null) return;
    var c = extEnsureColumn_(sh, header);
    sh.getRange(row, c).setValue(value);
  };
  set('Status', data.status);
  if (data.finalCost !== undefined && data.finalCost !== '') set('Final_Cost', extNum_(data.finalCost));
  if (data.technician !== undefined) set('Technician', data.technician);
  if (data.serial !== undefined) set('Serial', data.serial);
  if (data.status && /تسليم|Delivered/i.test(data.status)) set('Delivered_Date', new Date());
  extAppend_('MaintLog', { Time: new Date(), Maint_Key: data.key || '', Status: data.status || '', Note: data.note || '', User: data.auditUser || '' });
  return { success: true };
}

function extLocateMaintenance_(sh, data) {
  var h = extHeaders_(sh);
  var values = sh.getDataRange().getValues();
  var idCol = h.indexOf('ID');
  if (data.id && idCol >= 0) {
    for (var r = 1; r < values.length; r++) if (String(values[r][idCol]) === String(data.id)) return r + 1;
  }
  // fall back to the row index sent by the client, verified against name + model
  var idx = Number(data.rowIndex);
  var nameCol = h.indexOf('Client_Name'), typeCol = h.indexOf('Phone_Type');
  if (!isNaN(idx) && idx >= 0 && idx + 1 < values.length) {
    var v = values[idx + 1];
    if ((nameCol < 0 || String(v[nameCol]) === String(data.clientName || '')) && (typeCol < 0 || String(v[typeCol]) === String(data.phoneType || ''))) return idx + 2;
  }
  for (var i = values.length - 1; i >= 1; i--) {
    if (nameCol >= 0 && typeCol >= 0 && String(values[i][nameCol]) === String(data.clientName || '') && String(values[i][typeCol]) === String(data.phoneType || '')) return i + 1;
  }
  return -1;
}

// =====================================================================
// Returns / exchanges
// =====================================================================
function extProcessReturn_(data) {
  var items = extItems_(data.items).filter(function (i) { return extNum_(i.qty) > 0; });
  if (!items.length) return { success: false, error: 'لا توجد أصناف للمرتجع' };
  var store = data.auditStore || MAIN_STORE;
  var total = 0, cost = 0;
  items.forEach(function (it) {
    total += extNum_(it.price) * extNum_(it.qty);
    var p = extInventoryRow_(it.code);
    if (p) {
      cost += extNum_(p.values[p.cols.cost - 1]) * extNum_(it.qty);
      if (p.cols.stock) p.sheet.getRange(p.row, p.cols.stock).setValue(extNum_(p.values[p.cols.stock - 1]) + extNum_(it.qty));
    }
    extBranchAdjust_(it.code, store, extNum_(it.qty));
    if (it.serial) extUpsert_('Serials', 'Serial', it.serial, { Serial: it.serial, Status: 'Returned', Notes: 'مرتجع من ' + (data.invoiceId || '') });
  });
  var method = data.refundMethod || 'Cash';
  if (method === 'Cash') {
    extAdjustShopCash_(-total);
  } else if (method === 'Wallet') {
    if (!data.walletName) return { success: false, error: 'حدد المحفظة' };
    var w = extCallCoreAction_('walletTransaction', { type: 'سحب', wallet: data.walletName, amount: total, profit: 0, notes: 'مرتجع فاتورة ' + (data.invoiceId || ''), fromCash: false, auditUser: data.auditUser, auditStore: store });
    if (!w || !w.success) return { success: false, error: 'تعذر تسجيل حركة المحفظة: ' + (w && w.error || '') };
  }
  var id = 'RET-' + extStamp_();
  extAppend_('Returns', {
    ID: id, Date: new Date(), Invoice_ID: data.invoiceId || '', Customer: data.customer || '',
    Items_JSON: JSON.stringify(items), Total: total, Cost: cost, Refund_Method: method,
    Wallet_Name: data.walletName || '', Reason: data.reason || '', User: data.auditUser || '', Store: store
  });
  return { success: true, id: id, total: total };
}

// =====================================================================
// Serial numbers / IMEI
// =====================================================================
function extAddSerials_(data) {
  var serials = (data.serials || []).map(function (s) { return String(s).trim(); }).filter(String);
  if (!data.code || !serials.length) return { success: false, error: 'الكود والأرقام التسلسلية مطلوبة' };
  var p = extInventoryRow_(data.code);
  var name = p && p.cols.name ? p.values[p.cols.name - 1] : '';
  var existing = {};
  extReadTable_('Serials').forEach(function (r) { existing[String(r.Serial)] = r; });
  var added = 0, dup = [];
  serials.forEach(function (s) {
    if (existing[s] && existing[s].Status !== 'Returned') { dup.push(s); return; }
    if (existing[s]) extUpsert_('Serials', 'Serial', s, { Code: data.code, Product_Name: name, Status: 'InStock', Store: data.auditStore || MAIN_STORE });
    else extAppend_('Serials', { Serial: s, Code: data.code, Product_Name: name, Status: 'InStock', Added_Date: new Date(), Store: data.auditStore || MAIN_STORE });
    added++;
  });
  return { success: true, added: added, duplicates: dup };
}

function extMarkSerialSold_(it, invoiceId, customer, store) {
  var months = extNum_(it.warrantyMonths);
  if (!months) {
    var ex = extReadTable_('ProductExtras').filter(function (r) { return String(r.Code) === String(it.code); })[0];
    months = ex ? extNum_(ex.Warranty_Months) : 0;
  }
  var end = '';
  if (months) { end = new Date(); end.setMonth(end.getMonth() + months); }
  var p = extInventoryRow_(it.code);
  extUpsert_('Serials', 'Serial', String(it.serial), {
    Serial: String(it.serial), Code: it.code, Product_Name: (p && p.cols.name ? p.values[p.cols.name - 1] : it.name || ''),
    Status: 'Sold', Invoice_ID: invoiceId, Customer: customer, Sold_Date: new Date(),
    Warranty_Months: months || '', Warranty_End: end, Store: store
  });
}

// =====================================================================
// Stock count (inventory adjustment)
// =====================================================================
function extSaveStockCount_(data) {
  var lines = extItems_(data.lines);
  if (!lines.length) return { success: false, error: 'لا توجد بنود جرد' };
  var diffQty = 0, diffValue = 0;
  lines.forEach(function (l) {
    var p = extInventoryRow_(l.code);
    var expected = p && p.cols.stock ? extNum_(p.values[p.cols.stock - 1]) : extNum_(l.expected);
    var d = extNum_(l.counted) - expected;
    l.expected = expected; l.diff = d;
    diffQty += d;
    diffValue += d * (p && p.cols.cost ? extNum_(p.values[p.cols.cost - 1]) : 0);
    if (data.apply && p && p.cols.stock && d !== 0) p.sheet.getRange(p.row, p.cols.stock).setValue(extNum_(l.counted));
  });
  var id = 'CNT-' + extStamp_();
  extAppend_('StockCounts', { ID: id, Date: new Date(), User: data.auditUser || '', Store: data.auditStore || '', Lines_JSON: JSON.stringify(lines), Diff_Qty: diffQty, Diff_Value: diffValue, Applied: data.apply ? 'TRUE' : 'FALSE', Note: data.note || '' });
  return { success: true, id: id, diffQty: diffQty, diffValue: diffValue };
}

// =====================================================================
// Cash shifts (open / close register)
// =====================================================================
function extOpenShift_(data) {
  var store = data.auditStore || MAIN_STORE;
  var open = extReadTable_('Shifts').filter(function (s) { return s.Status === 'Open' && s.Store === store; });
  if (open.length) return { success: false, error: 'توجد وردية مفتوحة بالفعل لهذا الفرع' };
  var id = 'SH-' + extStamp_();
  extAppend_('Shifts', { ID: id, Store: store, User: data.auditUser || '', Open_Time: new Date(), Opening_Cash: extNum_(data.openingCash), Status: 'Open', Notes: data.note || '' });
  return { success: true, id: id };
}

function extCloseShift_(data) {
  var shifts = extReadTable_('Shifts');
  var s = shifts.filter(function (x) { return x.ID === data.id; })[0];
  if (!s || s.Status !== 'Open') return { success: false, error: 'الوردية غير موجودة أو مغلقة' };
  var expected = extNum_(data.expected);
  var counted = extNum_(data.counted);
  extUpsert_('Shifts', 'ID', data.id, {
    Close_Time: new Date(), Expected_Cash: expected, Counted_Cash: counted,
    Difference: counted - expected, Notes: [s.Notes, data.note].filter(String).join(' | '),
    Status: 'Closed', Closed_By: data.auditUser || ''
  });
  if (data.adjustCash) extSetShopCash_(counted);
  return { success: true, difference: counted - expected };
}

// =====================================================================
// Config (key/value: credit limits, commissions, branches, templates...)
// =====================================================================
function extSetConfig_(data) {
  if (!data.key) return { success: false, error: 'key مطلوب' };
  var v = typeof data.value === 'object' ? JSON.stringify(data.value) : data.value;
  extUpsert_('Config', 'Key', data.key, { Key: data.key, Value: v });
  return { success: true };
}

// =====================================================================
// Multi-branch stock. Inventory.Stock stays the TOTAL across branches.
// BranchStock holds quantities of the non-main branches; the main
// branch quantity = total - sum(other branches).
// =====================================================================
function extBranchAdjust_(code, store, delta) {
  if (!code || !delta || !store || store === MAIN_STORE) return;
  var sh = extTable_('BranchStock');
  var values = sh.getDataRange().getValues();
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][0]) === String(code) && String(values[r][1]) === String(store)) {
      sh.getRange(r + 1, 3).setValue(Math.max(0, extNum_(values[r][2]) + delta));
      return;
    }
  }
  if (delta > 0) sh.appendRow([code, store, delta]);
}

function extStockTransfer_(data) {
  var from = data.from, to = data.to;
  var items = extItems_(data.items).filter(function (i) { return extNum_(i.qty) > 0; });
  if (!from || !to || from === to) return { success: false, error: 'حدد فرعين مختلفين' };
  if (!items.length) return { success: false, error: 'لا توجد أصناف للتحويل' };
  items.forEach(function (it) {
    extBranchAdjust_(it.code, from, -extNum_(it.qty));
    extBranchAdjust_(it.code, to, extNum_(it.qty));
  });
  var id = 'TR-' + extStamp_();
  extAppend_('Transfers', { ID: id, Date: new Date(), From: from, To: to, Items_JSON: JSON.stringify(items), User: data.auditUser || '', Note: data.note || '' });
  return { success: true, id: id };
}

// =====================================================================
// Backups (Drive). Run installDailyBackup() once from the editor.
// =====================================================================
function dailyBackup() {
  var ss = extSS_();
  var folder = extBackupFolder_();
  var name = ss.getName() + ' - نسخة ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH-mm');
  DriveApp.getFileById(ss.getId()).makeCopy(name, folder);
  // keep the latest 30 copies
  var files = [], it = folder.getFiles();
  while (it.hasNext()) files.push(it.next());
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  files.slice(30).forEach(function (f) { f.setTrashed(true); });
  return { success: true, name: name };
}

function installDailyBackup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'dailyBackup') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(3).create();
  return 'تم جدولة النسخ الاحتياطي اليومي الساعة 3 صباحاً';
}

function extListBackups_() {
  var folder = extBackupFolder_();
  var out = [], it = folder.getFiles();
  while (it.hasNext()) { var f = it.next(); out.push({ name: f.getName(), date: f.getDateCreated(), url: f.getUrl() }); }
  out.sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
  var scheduled = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'dailyBackup'; });
  return { success: true, backups: out.slice(0, 30), scheduled: scheduled };
}

function extBackupFolder_() {
  var name = '2M ERP Backups';
  var it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}

// =====================================================================
// Idempotency + audit
// =====================================================================
function extOpSeen_(opId) {
  var cache = CacheService.getScriptCache();
  if (cache.get('op_' + opId)) return true;
  var sh = extTable_('Ops');
  var last = sh.getLastRow();
  if (last < 2) return false;
  var from = Math.max(2, last - 3000);
  var ids = sh.getRange(from, 1, last - from + 1, 1).getValues();
  for (var i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]) === String(opId)) return true;
  return false;
}
function extMarkOp_(opId, action) {
  CacheService.getScriptCache().put('op_' + opId, '1', 21600);
  extTable_('Ops').appendRow([opId, new Date(), action]);
}
function extAudit_(action, data) {
  var details = {};
  Object.keys(data || {}).forEach(function (k) {
    if (/^audit|clientOpId|password/i.test(k)) return;
    details[k] = data[k];
  });
  var s = JSON.stringify(details);
  if (s.length > 1500) s = s.slice(0, 1500) + '…';
  extTable_('Audit').appendRow([new Date(), data.auditUser || '', data.auditStore || '', action, s, data.clientOpId || '']);
}

/** Write Store/User on the row your action just appended, if those cells are empty. */
function extStampLastRow_(sheetKey, data) {
  var sh = extSheet_(EXT_SHEETS[sheetKey]);
  if (!sh || sh.getLastRow() < 2) return;
  var row = sh.getLastRow();
  var storeCol = extEnsureColumn_(sh, 'Store');
  if (!sh.getRange(row, storeCol).getValue()) sh.getRange(row, storeCol).setValue(data.auditStore || MAIN_STORE);
  var h = extHeaders_(sh);
  var userCol = h.indexOf('User') + 1;
  if (userCol && !sh.getRange(row, userCol).getValue() && data.auditUser) sh.getRange(row, userCol).setValue(data.auditUser);
}

// =====================================================================
// Helpers
// =====================================================================
function extJson_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function extSS_() { return EXT_SPREADSHEET_ID ? SpreadsheetApp.openById(EXT_SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet(); }
function extSheet_(name) { return extSS_().getSheetByName(name); }
function extNum_(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function extIsFalse_(v) { return v === false || /^(false|no|0|لا|موقوف)$/i.test(String(v).trim()); }
function extStamp_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyMMddHHmmss') + Math.floor(Math.random() * 90 + 10); }
function extItems_(v) {
  if (Array.isArray(v)) return v;
  try { var a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

function extCallCore_(e) {
  if (typeof doPostCore !== 'function') throw new Error('doPostCore غير موجودة: أعد تسمية doPost الأصلية إلى doPostCore');
  var out = doPostCore(e);
  var text = out && typeof out.getContent === 'function' ? out.getContent() : out;
  try { return typeof text === 'string' ? JSON.parse(text) : text; } catch (err) { return { success: false, error: 'Bad core response' }; }
}
function extCallCoreAction_(action, data) {
  return extCallCore_({ postData: { contents: JSON.stringify({ action: action, data: data }), type: 'text/plain' }, parameter: {} });
}

function extHeaders_(sh) {
  var w = sh.getLastColumn();
  return w ? sh.getRange(1, 1, 1, w).getValues()[0].map(String) : [];
}
function extEnsureColumn_(sh, header) {
  var h = extHeaders_(sh);
  var i = h.indexOf(header);
  if (i >= 0) return i + 1;
  var c = h.length + 1;
  sh.getRange(1, c).setValue(header);
  return c;
}
function extFindRow_(t, col, value) {
  var last = t.sheet.getLastRow();
  if (last < 2) return -1;
  var vals = t.sheet.getRange(2, col, last - 1, 1).getValues();
  for (var i = 0; i < vals.length; i++) if (String(vals[i][0]).trim() === String(value)) return i + 2;
  return -1;
}

/** Get (or create) one of the extension's own sheets, with headers. */
function extTable_(name) {
  var ss = extSS_();
  var sh = ss.getSheetByName(name);
  var headers = EXT_TABLES[name];
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  } else {
    headers.forEach(function (hd) { extEnsureColumn_(sh, hd); });
  }
  return sh;
}
function extReadTable_(name) {
  var sh = extSS_().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  var values = sh.getDataRange().getValues();
  var h = values[0].map(String);
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var o = {}, empty = true;
    for (var c = 0; c < h.length; c++) {
      if (!h[c]) continue;
      var v = values[r][c];
      if (v instanceof Date) v = v.toISOString();
      if (v !== '' && v !== null) empty = false;
      o[h[c]] = v;
    }
    if (!empty) out.push(o);
  }
  return out;
}
function extAppend_(name, obj) {
  var sh = extTable_(name);
  var h = extHeaders_(sh);
  sh.appendRow(h.map(function (k) { return obj[k] === undefined ? '' : obj[k]; }));
}
function extUpsert_(name, keyHeader, key, obj) {
  var sh = extTable_(name);
  var h = extHeaders_(sh);
  var kc = h.indexOf(keyHeader);
  var values = sh.getDataRange().getValues();
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][kc]) === String(key)) {
      Object.keys(obj).forEach(function (k) {
        var c = h.indexOf(k);
        if (c >= 0) sh.getRange(r + 1, c + 1).setValue(obj[k]);
      });
      return;
    }
  }
  var full = {}; full[keyHeader] = key;
  Object.keys(obj).forEach(function (k) { full[k] = obj[k]; });
  sh.appendRow(h.map(function (k) { return full[k] === undefined ? '' : full[k]; }));
}

function extInventoryRow_(code) {
  var sh = extSheet_(EXT_SHEETS.Inventory);
  if (!sh) return null;
  var h = extHeaders_(sh);
  var cols = { code: h.indexOf('Code') + 1, stock: h.indexOf('Stock') + 1, cost: h.indexOf('Cost_Price') + 1, name: h.indexOf('Product_Name') + 1 };
  if (!cols.code) return null;
  var values = sh.getDataRange().getValues();
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][cols.code - 1]) === String(code)) return { sheet: sh, row: r + 1, values: values[r], cols: cols };
  }
  return null;
}

function extSettingsCashCell_() {
  var sh = extSheet_(EXT_SHEETS.Settings);
  if (!sh) return null;
  var values = sh.getDataRange().getValues();
  for (var r = 0; r < values.length; r++) if (String(values[r][0]) === 'Shop_Cash') return sh.getRange(r + 1, 2);
  return null;
}
function extAdjustShopCash_(delta) {
  var cell = extSettingsCashCell_();
  if (cell) cell.setValue(extNum_(cell.getValue()) + delta);
  else extCallCoreAction_('updateSettings', { key: 'Shop_Cash', value: delta });
}
function extSetShopCash_(value) {
  var res = extCallCoreAction_('updateSettings', { key: 'Shop_Cash', value: extNum_(value) });
  if (!res || !res.success) { var cell = extSettingsCashCell_(); if (cell) cell.setValue(extNum_(value)); }
}
