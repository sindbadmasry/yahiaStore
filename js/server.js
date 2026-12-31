/* =====================================================================
   Embedded server: the whole backend runs inside the app on Firebase.
   - Authentication: Firebase Auth (email/password; usernames are mapped
     to internal e-mail addresses, so staff log in with a plain username).
   - Database: Cloud Firestore, one collection per table. Live listeners
     keep every device in sync; the local IndexedDB cache makes the app
     work offline and uploads pending writes when the connection returns.
   - Every business operation (sale, purchase, return...) is one atomic
     batch: stock, cash drawer, wallets and the audit log change together.
   Public API: window.Server (init, login, logout, call, startSync...).
   ===================================================================== */
(function () {
    const MAIN_STORE = 'الرئيسي';
    const TABLES = ['Inventory', 'Maintenance', 'Wallets', 'Sales', 'Settings', 'Users', 'Expenses', 'Customers', 'Installments',
        'Suppliers', 'Purchases', 'SupplierPayments', 'InstPayments', 'Returns', 'Serials', 'StockCounts', 'Shifts', 'Audit',
        'Config', 'BranchStock', 'Transfers', 'ProductExtras', 'MaintLog', 'WalletAccounts', 'WalletChecks', 'Counters', 'PurchaseReturns', 'Shortages',
        'CustPayments', 'CashAdjustments', 'JournalEntries', 'Accounts',
        // optional features (Settings › Features)
        'Employees', 'Attendance', 'EmpTx', 'Payslips', 'PurchaseOrders', 'Promotions', 'Coupons', 'Loyalty',
        'BankAccounts', 'BankTx', 'Cheques', 'Assets', 'CatalogRequests'];
    /** Read by administrators only (staff devices do not download them). */
    const ADMIN_TABLES = ['Audit', 'Employees', 'EmpTx', 'Payslips', 'PurchaseOrders', 'BankAccounts', 'BankTx', 'Assets', 'CatalogRequests'];
    /** Added with the optional features: a device whose database rules are older just sees them empty. */
    const OPTIONAL_TABLES = ['Employees', 'Attendance', 'EmpTx', 'Payslips', 'PurchaseOrders', 'Promotions', 'Coupons', 'Loyalty', 'BankAccounts', 'BankTx', 'Cheques', 'Assets'];
    const NO_RESTORE = ['Users', 'Audit', 'Counters'];
    /** Documents that get a sequential, gap-free number (per year) once they reach the server. */
    const NUMBERED = { Sales: { key: 'Invoice_ID', prefix: 'INV' }, Returns: { key: 'ID', prefix: 'RET' }, Purchases: { key: 'ID', prefix: 'PUR' }, PurchaseReturns: { key: 'ID', prefix: 'PRT' }, JournalEntries: { key: 'ID', prefix: 'JE' }, CustPayments: { key: 'ID', prefix: 'RCV' }, PurchaseOrders: { key: 'ID', prefix: 'PO' } };
    const USER_DOMAIN = '@users.2m-erp.app';

    let app = null, auth = null, db = null, FV = null, emulator = null;
    const cache = {};
    TABLES.forEach(t => { cache[t] = []; });
    const meta = { pending: {}, fromCache: {}, loaded: {} };
    let unsubs = [], onDataCb = null, emitTimer = null, numberTimer = null;

    // ------------------------------------------------------------------ utils
    const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
    const round2 = v => Math.round(num(v) * 100) / 100;
    const nowIso = () => new Date().toISOString();
    const pad = n => String(n).padStart(2, '0');
    const todayKey = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const list = v => { if (Array.isArray(v)) return v; try { const x = JSON.parse(v || '[]'); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
    /** Firestore document id from any business key (codes, names...). */
    const docId = k => encodeURIComponent(String(k).trim()).replace(/\./g, '%2E') || '_';
    function newId(prefix) {
        const d = new Date();
        const stamp = String(d.getFullYear()).slice(2) + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
        return prefix + '-' + stamp + '-' + Math.random().toString(36).slice(2, 5).toUpperCase();
    }
    function fail(msg) { return { success: false, error: msg }; }
    const find = (t, fn) => cache[t].find(fn) || null;
    const byKey = (t, field, v) => find(t, r => String(r[field]) === String(v));

    function emailFor(username) {
        const key = String(username || '').trim().toLowerCase();
        let hex = Array.from(new TextEncoder().encode(key)).map(b => b.toString(16).padStart(2, '0')).join('');
        if (hex.length > 56) {
            let h = 2166136261;
            for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
            hex = hex.slice(0, 48) + h.toString(16).padStart(8, '0');
        }
        return 'u' + hex + USER_DOMAIN;
    }

    function errMsg(e) {
        const code = (e && e.code) || '';
        const map = {
            'auth/invalid-credential': 'اسم المستخدم أو كلمة المرور غير صحيحة',
            'auth/wrong-password': 'اسم المستخدم أو كلمة المرور غير صحيحة',
            'auth/user-not-found': 'اسم المستخدم أو كلمة المرور غير صحيحة',
            'auth/invalid-login-credentials': 'اسم المستخدم أو كلمة المرور غير صحيحة',
            'auth/too-many-requests': 'محاولات كثيرة خاطئة، انتظر قليلاً ثم أعد المحاولة',
            'auth/network-request-failed': 'لا يوجد اتصال بالإنترنت',
            'auth/email-already-in-use': 'اسم المستخدم مسجل بالفعل',
            'auth/weak-password': 'كلمة المرور ضعيفة (6 أحرف على الأقل)',
            'auth/operation-not-allowed': 'تسجيل الدخول بالبريد وكلمة المرور غير مفعّل في مشروع Firebase',
            'auth/requires-recent-login': 'لأسباب أمنية سجّل الخروج ثم الدخول مرة أخرى قبل تغيير كلمة المرور',
            'permission-denied': 'لا تملك صلاحية تنفيذ هذه العملية',
            'unavailable': 'تعذر الاتصال بقاعدة البيانات',
            'resource-exhausted': 'تم تجاوز الحد المسموح من قاعدة البيانات مؤقتاً'
        };
        return map[code] || (e && e.message) || String(e);
    }

    // ------------------------------------------------------------------ init
    function init() {
        if (app) return;
        if (typeof firebase === 'undefined') throw new Error('Firebase SDK not loaded');
        app = firebase.initializeApp(window.FIREBASE_CONFIG);
        auth = firebase.auth();
        db = firebase.firestore();
        FV = firebase.firestore.FieldValue;
        emulator = localStorage.getItem('fb_emulator'); // development only: "host" of a local Firebase emulator
        db.settings({ ignoreUndefinedProperties: true, cacheSizeBytes: firebase.firestore.CACHE_SIZE_UNLIMITED, merge: true });
        if (emulator) { db.useEmulator(emulator, 8080); auth.useEmulator('http://' + emulator + ':9099', { disableWarnings: true }); }
        db.enablePersistence({ synchronizeTabs: true }).catch(() => { /* private mode / old browser: memory cache only */ });
    }

    // ------------------------------------------------------------------ auth
    function onAuth(cb) { init(); return auth.onAuthStateChanged(cb); }
    async function profile(uid) {
        const s = await db.collection('Users').doc(uid).get();
        return s.exists ? Object.assign({ uid }, s.data()) : null;
    }
    function sessionFrom(p) { return { username: p.Username, role: p.Role === 'admin' ? 'admin' : 'worker', store: p.Store || MAIN_STORE, uid: p.uid }; }
    async function login(username, password) {
        init();
        try {
            const cred = await auth.signInWithEmailAndPassword(emailFor(username), password);
            const p = await profile(cred.user.uid);
            if (!p) { await auth.signOut(); return fail('هذا الحساب غير مسجل في النظام'); }
            if (p.Active === false) { await auth.signOut(); return fail('هذا الحساب موقوف، راجع المدير'); }
            return { success: true, user: sessionFrom(p) };
        } catch (e) { return fail(errMsg(e)); }
    }
    async function logout() { stopSync(); if (auth) await auth.signOut(); }
    async function currentSession() {
        const u = auth && auth.currentUser;
        if (!u) return null;
        const p = await profile(u.uid);
        return p ? Object.assign(sessionFrom(p), { active: p.Active !== false }) : null;
    }
    /** true when the database has never been set up (no administrator yet). */
    async function needsSetup() {
        init();
        try { const s = await db.collection('meta').doc('setup').get({ source: 'server' }); return !s.exists; }
        catch (e) { return false; }
    }
    /** First run: create the first administrator account and the base settings. */
    async function setupAdmin(f) {
        init();
        const username = String(f.username || '').trim();
        if (!username || !f.password) return fail('أدخل اسم المستخدم وكلمة المرور');
        if (String(f.password).length < 6) return fail('كلمة المرور 6 أحرف على الأقل');
        try {
            let cred;
            try { cred = await auth.createUserWithEmailAndPassword(emailFor(username), f.password); }
            catch (e) {
                if (e.code !== 'auth/email-already-in-use') throw e;
                cred = await auth.signInWithEmailAndPassword(emailFor(username), f.password); // resume an interrupted setup
            }
            const uid = cred.user.uid, t = nowIso();
            const b1 = db.batch();
            b1.set(db.collection('Users').doc(uid), { Username: username, Username_Key: username.toLowerCase(), Role: 'admin', Store: MAIN_STORE, Active: true, Created: t });
            b1.set(db.collection('meta').doc('setup'), { Created: t, By: username });
            await b1.commit();
            const b2 = db.batch();
            b2.set(db.collection('Settings').doc('Shop_Cash'), { Key: 'Shop_Cash', Value: num(f.cash) });
            if (f.shop) b2.set(db.collection('Config').doc('shop_name'), { Key: 'shop_name', Value: String(f.shop) });
            b2.set(db.collection('Audit').doc(), { Time: t, User: username, Store: MAIN_STORE, Action: 'setup', Details: 'إعداد النظام لأول مرة' });
            await b2.commit();
            return { success: true, user: sessionFrom({ Username: username, Role: 'admin', Store: MAIN_STORE, uid }) };
        } catch (e) { return fail(errMsg(e)); }
    }

    // ------------------------------------------------------------------ live data
    function sortKey(r) { return String(r.Date || r.Time || r.Open_Time || r.Added_Date || r.Created || ''); }
    function rebuild(t, snap) {
        const rows = snap.docs.map(d => {
            const o = d.data();
            Object.defineProperty(o, '_id', { value: d.id, enumerable: false });
            return o;
        });
        if (t === 'Audit') rows.reverse();
        else rows.sort((a, b) => { const x = sortKey(a), y = sortKey(b); return x < y ? -1 : x > y ? 1 : 0; });
        rows.forEach((o, i) => Object.defineProperty(o, '_i', { value: i, enumerable: false }));
        cache[t] = rows;
    }
    function emit() {
        clearTimeout(emitTimer);
        emitTimer = setTimeout(() => {
            if (!onDataCb) return;
            const tables = {};
            TABLES.forEach(t => { tables[t] = cache[t]; });
            onDataCb({
                tables,
                pending: Object.values(meta.pending).some(Boolean),
                offline: Object.values(meta.fromCache).some(Boolean),
                loaded: TABLES.every(t => meta.loaded[t] || !watched(t)),
                denied: meta.denied || []
            });
            if (!Object.values(meta.pending).some(Boolean) && !Object.values(meta.fromCache).some(Boolean)) {
                clearTimeout(numberTimer); numberTimer = setTimeout(numberPending, 1500);
            }
        }, 40);
    }
    let syncAdmin = false, syncGen = 0;
    const watched = t => syncAdmin || !ADMIN_TABLES.includes(t);
    function startSync(isAdmin, cb, onError) {
        init();
        stopSync();
        onDataCb = cb; syncAdmin = !!isAdmin;
        const gen = ++syncGen;
        // A listener can be refused while the user's own profile is still on its way to the server
        // (right after first-run setup or a new sign-in): retry a few times before reporting it.
        const listen = (t, attempt) => {
            let q = db.collection(t);
            if (t === 'Audit') q = q.orderBy('Time', 'desc').limit(1000);
            unsubs.push(q.onSnapshot({ includeMetadataChanges: true }, snap => {
                meta.pending[t] = snap.metadata.hasPendingWrites;
                meta.fromCache[t] = snap.metadata.fromCache;
                if (!meta.loaded[t] || snap.docChanges().length) rebuild(t, snap);
                meta.loaded[t] = true;
                emit();
            }, err => {
                if (err && err.code === 'permission-denied' && attempt < 6) {
                    setTimeout(() => { if (gen === syncGen && onDataCb) listen(t, attempt + 1); }, 700 * (attempt + 1));
                    return;
                }
                if (err && err.code === 'permission-denied' && OPTIONAL_TABLES.includes(t)) {
                    // database rules not published yet for this feature: work without it
                    meta.loaded[t] = true; meta.denied = (meta.denied || []).concat(t); emit();
                    return;
                }
                if (onError) onError(t, err, errMsg(err));
            }));
        };
        TABLES.filter(watched).forEach(t => listen(t, 0));
    }
    function stopSync() {
        syncGen++;
        unsubs.forEach(u => { try { u(); } catch (e) { } });
        unsubs = []; onDataCb = null;
        TABLES.forEach(t => { cache[t] = []; meta.pending[t] = false; meta.fromCache[t] = false; meta.loaded[t] = false; });
        meta.denied = [];
    }

    // ------------------------------------------------------------------ write batch
    class Batch {
        constructor(ctx) { this.b = db.batch(); this.n = 0; this.ctx = ctx; this.t = nowIso(); }
        ref(col, id) { return id === undefined ? db.collection(col).doc() : db.collection(col).doc(docId(id)); }
        set(col, id, obj, merge = true) { this.b.set(this.ref(col, id), obj, merge ? { merge: true } : {}); this.n++; }
        add(col, obj) { const r = this.ref(col); this.b.set(r, obj); this.n++; return r.id; }
        inc(col, id, field, delta, base) { this.set(col, id, Object.assign({}, base || {}, { [field]: FV.increment(num(delta)) })); }
        stamp(o) { return Object.assign(o, { User: this.ctx.user, Store: this.ctx.store }); }
        /** Cash drawer of a store (each branch has its own drawer). */
        cash(delta, store) { const k = cashKey(store || this.ctx.store); if (round2(delta)) this.inc('Settings', k, 'Value', round2(delta), { Key: k }); }
        /** Automatic wallet movement created by another operation (Source keeps the journal from counting it twice). */
        wallet(name, type, amount, notes, source) {
            if (!name || !round2(amount)) return;
            this.add('Wallets', this.stamp({ ID: newId('W'), Date: this.t, Wallet_Name: name, Type: type, Amount: round2(amount), Profit_Margin: 0, Notes: notes || '', Source: source }));
        }
        stock(code, delta, store) {
            if (!round2(delta) || !byKey('Inventory', 'Code', code)) return;
            this.inc('Inventory', code, 'Stock', delta);
            this.branch(code, store || this.ctx.store, delta);
        }
        branch(code, store, delta) {
            if (!store || store === MAIN_STORE || !round2(delta)) return;
            this.inc('BranchStock', code + '|' + store, 'Qty', delta, { Code: String(code), Store: store });
        }
        customer(name, phone) {
            if (!name || name === 'عميل نقدي' || byKey('Customers', 'Name', name)) return;
            this.set('Customers', name, { Name: name, Phone: phone || '', Created: this.t });
        }
        audit(action, data) {
            const d = Object.assign({}, data);
            ['password', 'Password', 'current', 'next', 'pin', 'approvalPin'].forEach(k => { if (d[k] !== undefined) d[k] = '***'; });
            if (d.data !== undefined && String(d.data).length > 200) d.data = '[ملف]';
            if (d.Image) d.Image = '[صورة]';
            let s = ''; try { s = JSON.stringify(d); } catch (e) { s = ''; }
            this.add('Audit', { Time: this.t, User: this.ctx.user, Store: this.ctx.store, Action: action, Details: s.slice(0, 1500) });
        }
        /** Commit. Resolves true when the write is only stored on this device (offline), false when the server confirmed it. */
        async commit() {
            const p = this.b.commit();
            let answered = false;
            p.catch(e => { if (answered && Server.onLateError) Server.onLateError(errMsg(e)); });
            const r = await Promise.race([p.then(() => 'ok'), sleep(navigator.onLine ? 8000 : 60).then(() => 'queued')]);
            answered = true;
            return r === 'queued';
        }
    }

    // ------------------------------------------------------------------ business operations
    const IN = 'وارد', OUT = 'سحب';
    const addDays = (k, n) => { const d = new Date(String(k).slice(0, 10) + 'T00:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
    function addMonths(dateKey, n, weekly) {
        const d = new Date(dateKey + 'T00:00:00');
        if (weekly) d.setDate(d.getDate() + 7 * n); else d.setMonth(d.getMonth() + n);
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }
    function markSerialSold(B, it, invoiceId, customer) {
        const prod = byKey('Inventory', 'Code', it.code);
        const extra = byKey('ProductExtras', 'Code', it.code);
        const months = num(it.warrantyMonths) || (extra ? num(extra.Warranty_Months) : 0);
        let end = '';
        if (months) { const e = new Date(); e.setMonth(e.getMonth() + months); end = e.toISOString(); }
        B.set('Serials', String(it.serial).trim(), {
            Serial: String(it.serial).trim(), Code: String(it.code), Product_Name: prod ? prod.Product_Name : (it.name || ''),
            Status: 'Sold', Invoice_ID: invoiceId, Customer: customer, Sold_Date: B.t, Warranty_Months: months || '', Warranty_End: end, Store: B.ctx.store
        });
    }
    function addSerialRows(B, code, serials) {
        const prod = byKey('Inventory', 'Code', code);
        const seen = new Set();
        let added = 0; const duplicates = [];
        serials.map(s => String(s).trim()).filter(Boolean).forEach(s => {
            if (seen.has(s)) return; seen.add(s);
            const ex = byKey('Serials', 'Serial', s);
            if (ex && ex.Status !== 'Returned') { duplicates.push(s); return; }
            const rec = { Serial: s, Code: String(code), Product_Name: prod ? prod.Product_Name : '', Status: 'InStock', Store: B.ctx.store, Invoice_ID: '', Customer: '', Sold_Date: '', Warranty_End: '' };
            if (!ex) rec.Added_Date = B.t;
            B.set('Serials', s, rec);
            added++;
        });
        return { added, duplicates };
    }
    const cashKey = store => (!store || store === MAIN_STORE) ? 'Shop_Cash' : 'Shop_Cash|' + store;
    const isAdminOnly = (c) => (c.isAdmin ? null : fail('هذه العملية للمديرين فقط'));
    function cfgValue(key) { const r = byKey('Config', 'Key', key); return r ? r.Value : undefined; }
    /** Quantity on hand of a product in a store (the main store holds what no branch holds). */
    function storeQty(code, store) {
        const item = byKey('Inventory', 'Code', code);
        const total = item ? num(item.Stock) : 0;
        if (list(cfgValue('branches')).length <= 1) return total;
        const rows = cache.BranchStock.filter(r => String(r.Code) === String(code));
        if (!store || store === MAIN_STORE) return total - rows.reduce((t, r) => t + num(r.Qty), 0);
        const r = rows.find(x => x.Store === store);
        return r ? num(r.Qty) : 0;
    }
    /** Lines that would take a product below zero in the seller's store. */
    function stockShortages(items, store) {
        const need = {};
        items.forEach(i => { const k = String(i.code); need[k] = (need[k] || 0) + num(i.qty); });
        const out = [];
        Object.keys(need).forEach(code => {
            const p = byKey('Inventory', 'Code', code);
            if (!p) return;
            const have = storeQty(code, store);
            if (need[code] > have) out.push({ code, name: p.Product_Name, need: need[code], have });
        });
        return out;
    }
    const allowNegative = () => { const v = cfgValue('allow_negative_stock'); return v === true || v === 'true' || v === 1 || v === '1'; };
    /** Weighted average cost after receiving qty at unitCost. */
    function avgCost(p, qty, unitCost) {
        const oldQty = Math.max(0, num(p.Stock)), oldCost = num(p.Cost_Price);
        if (oldQty + qty <= 0 || oldQty <= 0 || !oldCost) return round2(unitCost);
        return Math.round(((oldQty * oldCost + qty * unitCost) / (oldQty + qty)) * 10000) / 10000;
    }

    // ---------------- VAT and closed periods
    /** VAT rate in percent (0 = VAT not used). Sales prices include it; purchase costs are before it. */
    const vatRate = () => Math.min(100, Math.max(0, num(cfgValue('vat_rate'))));
    /** VAT contained in an amount that includes it. */
    const vatIn = (amount, rate) => (rate > 0 ? round2(num(amount) * rate / (100 + rate)) : 0);
    const lockDate = () => String(cfgValue('lock_date') || '').slice(0, 10);
    /** Error when a date (ISO / YYYY-MM-DD) falls in a closed period. */
    function lockedFail(date) {
        const l = lockDate();
        const k = String(date || todayKey()).slice(0, 10);
        return l && k <= l ? fail('الفترة حتى ' + l + ' مقفلة محاسبياً: لا يمكن تسجيل أو تعديل عمليات بتاريخ ' + k) : null;
    }
    /** Operations that post money or stock: refused while today is inside a closed period. */
    const LEDGER_ACTIONS = ['processSale', 'voidSale', 'processReturn', 'addExpense', 'walletTransaction', 'walletTransfer', 'reconcileWallet', 'reverseWalletTx',
        'payInstallment', 'paySupplier', 'savePurchaseInvoice', 'returnPurchase', 'saveJournalEntry', 'reverseJournalEntry', 'receiveCustomerPayment', 'saveStockCount',
        'saveNewInstallmentContract', 'closeShift', 'addMaintPart', 'removeMaintPart', 'maintPayment', 'undoMaintCollection',
        'addEmpTx', 'paySalary', 'receivePO', 'bankTransaction', 'saveCheque', 'setChequeStatus', 'saveAsset', 'disposeAsset', 'applyLateFees'];
    const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'];
    const accountOf = code => (window.COA ? COA.ACCOUNTS.find(a => a.code === String(code)) : null) || byKey('Accounts', 'Code', String(code));

    // ---------------- optional features (Settings › Features): switched on/off by the administrator
    const parseObj = v => { if (v && typeof v === 'object') return v; try { const o = JSON.parse(v || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } };
    const featOn = key => parseObj(cfgValue('features'))[key] === true;
    /** A setting of a feature (Config "feat_<key>"). */
    function fopt(key, opt, def) { const o = parseObj(cfgValue('feat_' + key)); return o[opt] === undefined || o[opt] === '' || o[opt] === null ? optDefault(key, opt, def) : o[opt]; }
    /** Default of an option as the Settings › Features page shows it (one source of truth for screen and server). */
    function optDefault(key, opt, def) {
        const all = window.FeaturesMixin && window.FeaturesMixin.FEATURES;
        const f = all && all.find(x => x.key === key);
        const o = f && (f.opts || []).find(x => x.k === opt);
        return o && o.def !== undefined ? o.def : def;
    }
    const truthy = v => v === true || v === 'true' || v === 1 || v === '1';
    /** Operation → feature it belongs to (refused while the feature is off). */
    const FEATURE_OF = {
        saveEmployee: 'hr', checkIn: 'hr', checkOut: 'hr', saveAttendance: 'hr', addEmpTx: 'hr', paySalary: 'hr',
        savePO: 'po', setPOStatus: 'po', receivePO: 'po', createVariants: 'variants', savePromotion: 'promotions', saveCoupon: 'coupons',
        adjustPoints: 'loyalty', updateContractInfo: 'inst_plus', applyLateFees: 'inst_plus', markReminded: 'inst_plus', enableTracking: 'tracking',
        saveBankAccount: 'banks', bankTransaction: 'banks', reconcileBank: 'banks', saveCheque: 'banks', setChequeStatus: 'banks',
        closeYear: 'year_close', reopenYear: 'year_close', saveAsset: 'assets', disposeAsset: 'assets', publishCatalog: 'catalog', setCatalogRequest: 'catalog'
    };
    const FEATURE_NAMES = { hr: 'شؤون الموظفين', po: 'أوامر الشراء', variants: 'متغيرات المنتج', promotions: 'العروض', coupons: 'الكوبونات', loyalty: 'نقاط الولاء', inst_plus: 'ملف التقسيط', tracking: 'تتبع الصيانة', banks: 'البنوك والشيكات', year_close: 'إقفال السنة', assets: 'الأصول الثابتة', catalog: 'الكتالوج' };

    // ---------------- staff permissions (feature "perms"): administrators can do everything
    const PERM_DEFAULTS = { sell: true, discount: true, credit: true, returns: true, maintenance: true, maint_collect: true, wallets: true, expenses: true, collect: true, shortages: true, see_cost: false, view_stock: false, view_customers: false };
    const PERM_LABELS = { sell: 'البيع', discount: 'منح الخصم', credit: 'البيع الآجل والتقسيط', returns: 'المرتجعات', maintenance: 'الصيانة', maint_collect: 'تسليم الأجهزة وتحصيل الصيانة', wallets: 'عمليات المحافظ', expenses: 'تسجيل المصروفات', collect: 'التحصيل من العملاء', shortages: 'النواقص' };
    /** Operation → permission it needs. */
    const PERM_OF = { processSale: 'sell', processReturn: 'returns', saveMaintenance: 'maintenance', updateMaintenance: 'maintenance', addMaintPart: 'maintenance', maintPayment: 'maint_collect', walletTransaction: 'wallets', walletTransfer: 'wallets', reconcileWallet: 'wallets', addExpense: 'expenses', payInstallment: 'collect', receiveCustomerPayment: 'collect', addInstallmentPenalty: 'collect', saveShortage: 'shortages', setShortageStatus: 'shortages' };
    function userPerms(c) {
        const u = c && c.uid ? cache.Users.find(x => x._id === c.uid) : null;
        return Object.assign({}, PERM_DEFAULTS, parseObj(u && u.Perms));
    }
    /** A clean permissions map from the user dialog (unknown keys dropped). */
    function permsRec(src) {
        const p = {};
        Object.keys(PERM_DEFAULTS).forEach(k => { if (src[k] !== undefined) p[k] = !!src[k]; });
        p.wallet_list = list(src.wallet_list).map(String).slice(0, 50);
        return p;
    }
    function denyPerm(c, key) {
        if (!c || c.isAdmin || !featOn('perms')) return null;
        return userPerms(c)[key] ? null : fail('لا تملك صلاحية ' + (PERM_LABELS[key] || key) + ' — راجع المدير');
    }
    function walletAllowed(c, name) {
        if (!c || c.isAdmin || !featOn('perms')) return true;
        const allowed = list(userPerms(c).wallet_list);
        return !allowed.length || allowed.includes(name);
    }

    // ---------------- manager approval (feature "approvals")
    // The PIN is the password of a dedicated Firebase Auth account: nothing that could be guessed is stored
    // in the database, and Firebase limits wrong attempts. Checking it needs the internet.
    const pinPass = pin => '2m-approve:' + String(pin);
    async function secondaryAuth(name) {
        const sec = firebase.apps.find(a => a.name === name) || firebase.initializeApp(window.FIREBASE_CONFIG, name);
        const sa = sec.auth();
        if (emulator && !sa.__emu) { sa.useEmulator('http://' + emulator + ':9099', { disableWarnings: true }); sa.__emu = true; }
        await sa.setPersistence(firebase.auth.Auth.Persistence.NONE);
        return sa;
    }
    async function verifyPin(pin) {
        const email = cfgValue('approval_email');
        if (!email) return { ok: false, error: 'لم يُضبط رمز موافقة المدير بعد (الإعدادات › الخصائص)' };
        if (!/^\d{4,8}$/.test(String(pin || ''))) return { ok: false, error: 'رمز موافقة المدير غير صحيح' };
        if (!navigator.onLine) return { ok: false, error: 'التحقق من رمز المدير يحتاج اتصالاً بالإنترنت' };
        try {
            const sa = await secondaryAuth('approval');
            await sa.signInWithEmailAndPassword(String(email), pinPass(pin));
            await sa.signOut();
            return { ok: true };
        } catch (e) {
            const code = (e && e.code) || '';
            return { ok: false, error: code === 'auth/too-many-requests' ? 'محاولات خاطئة كثيرة: انتظر قليلاً ثم أعد المحاولة' : code === 'auth/network-request-failed' ? 'لا يوجد اتصال بالإنترنت للتحقق من الرمز' : 'رمز موافقة المدير غير صحيح' };
        }
    }
    /** null when allowed; otherwise a refusal the screen answers by asking the manager's PIN. */
    async function approvalGate(c, d, reasons) {
        if (!reasons.length || (c && c.isAdmin) || !featOn('approvals')) return null;
        if (!d.approvalPin) return Object.assign(fail('يلزم موافقة المدير: ' + reasons.join(' • ')), { approval: true, reasons });
        const v = await verifyPin(d.approvalPin);
        return v.ok ? null : Object.assign(fail(v.error), { approval: true, reasons, badPin: true });
    }
    const approvalOn = () => featOn('approvals');

    // ---------------- loyalty points (feature "loyalty")
    const pointsOf = customer => round2(cache.Loyalty.filter(l => l.Customer === customer).reduce((t, l) => t + num(l.Points), 0));
    const customerSpent = customer => cache.Sales.filter(s => !s.Voided && s.Customer === customer).reduce((t, s) => t + num(s.Total), 0);
    // ---------------- public maintenance tracking (feature "tracking")
    function randomToken(n) { const a = new Uint8Array(n || 16); crypto.getRandomValues(a); return Array.from(a, b => b.toString(36).padStart(2, '0').slice(-2)).join(''); }
    const firstName = n => String(n || '').trim().split(/\s+/)[0] || '';
    const CATALOG_REQ_STATUSES = ['جديد', 'تم التواصل', 'تم التوفير', 'حُوّل للنواقص', 'مرفوض'];
    const MAINT_STAGES = ['تم الاستلام', 'جاري الفحص', 'جاري الإصلاح', 'جاهز للتسليم', 'تم التسليم'];
    /** Handed to the customer: «تم التسليم» (and old spellings) but never «جاهز للتسليم», which also contains «تسليم». */
    const isDelivered = st => { st = String(st || ''); return st === 'تم التسليم' || (/تسليم|سلم|Delivered|Done/i.test(st) && !/جاهز|Ready/i.test(st)); };
    /** Public status card of a repair (Track/<token>): no phone number, no full name. */
    function trackDoc(m, status, B, isNew) {
        const st = String(status || m.Status || MAINT_STAGES[0]);
        let stage = MAINT_STAGES.indexOf(st);
        if (stage < 0) stage = isDelivered(st) ? 4 : /جاهز|Ready/i.test(st) ? 3 : /إصلاح/.test(st) ? 2 : /فحص/.test(st) ? 1 : 0;
        const o = {
            Ref: m.ID, Device: m.Phone_Type || '', Client: firstName(m.Client_Name), Status: st, Stage: stage, Cancelled: /ملغ|رفض|Cancel/i.test(st),
            Updated: B.t, Shop: String(cfgValue('shop_name') || '2M'), Phone: String(fopt('tracking', 'phone', '') || ''),
            Cost: truthy(fopt('tracking', 'show_cost', true)) ? num(m.Final_Cost || m.Expected_Cost) : null, Warranty: !!m.Warranty_Of,
            History: FV.arrayUnion({ s: st, t: B.t })
        };
        if (isNew) o.Created = m.Date || B.t;
        return o;
    }
    /** Outstanding salary advances of an employee (paid advances − advances deducted from salaries). */
    const advancesOf = empId => round2(cache.EmpTx.filter(t => t.Emp_ID === empId && t.Type === 'advance').reduce((s, t) => s + num(t.Amount), 0)
        - cache.Payslips.filter(p => p.Emp_ID === empId && !p.Reversed).reduce((s, p) => s + num(p.Advances), 0));
    /** Money leaving / entering through cash or a wallet for the optional modules. */
    function payOut(B, method, wallet, amount, note, source) {
        if (method === 'Wallet') { if (!wallet) return fail('اختر المحفظة'); B.wallet(wallet, OUT, amount, note, source); }
        else B.cash(-amount);
        return null;
    }
    function payIn(B, method, wallet, amount, note, source) {
        if (method === 'Wallet') { if (!wallet) return fail('اختر المحفظة'); B.wallet(wallet, IN, amount, note, source); }
        else B.cash(amount);
        return null;
    }
    const BANK_TYPES = { deposit: 'إيداع من الخزينة', withdraw: 'سحب إلى الخزينة', fee: 'مصروفات بنكية', interest: 'فوائد دائنة', owner_in: 'إيداع من المالك', owner_out: 'سحب للمالك', supplier: 'تحويل لمورد', customer: 'تحويل من عميل', cheque_in: 'تحصيل شيك', cheque_out: 'صرف شيك', asset: 'شراء أصل' };
    const bankBalance = name => {
        const a = byKey('BankAccounts', 'Name', name);
        const sign = t => (['deposit', 'interest', 'owner_in', 'customer', 'cheque_in'].includes(t.Type) ? 1 : -1);
        return round2(num(a && a.Opening) + cache.BankTx.filter(t => t.Bank === name).reduce((s, t) => s + sign(t) * num(t.Amount), 0));
    };

    const SHORT_OPEN = 'مطلوب';
    const SHORT_STATUSES = ['مطلوب', 'تم الطلب', 'وصل', 'تم إبلاغ العميل', 'ملغي'];
    const ACTIONS = {
        // ---------------- sales
        async processSale(d, B, c) {
            const co = d.checkoutDetails || {};
            const items = list(d.items).filter(i => num(i.qty) > 0);
            if (!items.length) return fail('السلة فارغة');
            const type = co.type || 'Cash';
            const day = todayKey();
            const customer = String(co.customer || '').trim() || 'عميل نقدي';
            if ((type === 'Credit' || type === 'Installment') && customer === 'عميل نقدي') return fail('اسم العميل إلزامي في البيع الآجل والتقسيط');
            if (type === 'Credit' || type === 'Installment') { const deny = denyPerm(c, 'credit'); if (deny) return deny; }
            // automatic promotions: the screen's discounts are accepted only when the rules grant them
            const promoOn = featOn('promotions');
            const P = promoOn ? Pricing.promotions(items.map(i => ({ code: i.code, price: num(i.price), qty: num(i.qty), disc: num(i.disc) })), cache.Promotions, code => byKey('Inventory', 'Code', code), day) : null;
            items.forEach((i, k) => {
                const claim = promoOn ? round2(Math.max(0, num(i.promoDisc))) : 0;
                i.promoDisc = P && claim <= P.lines[k].disc + 0.01 ? claim : (claim ? -1 : 0);
                i.promo = i.promoDisc > 0 ? P.lines[k].promo : '';
            });
            if (items.some(i => i.promoDisc < 0)) return fail('تغيّرت العروض المتاحة: حدّث السلة وأعد المحاولة');
            const promoOrder = promoOn ? round2(Math.max(0, num(co.promoOrder))) : 0;
            if (promoOn && promoOrder > P.order + 0.01) return fail('تغيّرت العروض المتاحة: حدّث السلة وأعد المحاولة');
            // discounts: per line (amount on the line) and on the whole invoice
            const gross = round2(items.reduce((t, i) => t + num(i.price) * num(i.qty), 0));
            const manualLine = round2(items.reduce((t, i) => t + Math.max(0, num(i.disc)), 0));
            const promoLine = round2(items.reduce((t, i) => t + i.promoDisc, 0));
            const manualInv = round2(Math.max(0, num(co.discount)));
            if (items.some(i => Math.max(0, num(i.disc)) + i.promoDisc > num(i.price) * num(i.qty) + 0.001)) return fail('خصم السطر أكبر من قيمته');
            // coupon and loyalty points: valued here, never trusted from the screen
            let couponDisc = 0, coupon = null;
            const net0 = round2(gross - manualLine - promoLine - manualInv - promoOrder);
            if (co.coupon) {
                if (!featOn('coupons')) return fail('كوبونات الخصم غير مفعلة');
                coupon = byKey('Coupons', 'Code', String(co.coupon).trim().toUpperCase());
                const v = Pricing.couponValue(coupon, net0, day);
                if (v.error) return fail(v.error);
                couponDisc = v.value;
                if (co.couponDisc !== undefined && Math.abs(couponDisc - num(co.couponDisc)) > 0.01) return fail('تغيّرت قيمة كود الخصم إلى ' + couponDisc + ': راجع الفاتورة وأعد المحاولة');
            }
            let pointsDisc = 0, redeem = 0;
            if (num(co.redeemPoints) > 0) {
                if (!featOn('loyalty')) return fail('نقاط الولاء غير مفعلة');
                if (customer === 'عميل نقدي') return fail('استبدال النقاط يحتاج اسم العميل');
                redeem = Math.floor(num(co.redeemPoints));
                const bal = pointsOf(customer);
                if (redeem > bal) return fail('رصيد نقاط العميل ' + bal + ' فقط');
                if (redeem < num(fopt('loyalty', 'min_redeem', 0))) return fail('الحد الأدنى للاستبدال ' + num(fopt('loyalty', 'min_redeem', 0)) + ' نقطة');
                pointsDisc = round2(Math.min(redeem * num(fopt('loyalty', 'point_value', 0.1)), Math.max(0, net0 - couponDisc)));
            }
            const autoDisc = round2(promoLine + promoOrder + couponDisc + pointsDisc);
            const invDisc = round2(manualInv + promoOrder + couponDisc + pointsDisc);
            const lineDisc = round2(manualLine + promoLine);
            const discount = round2(lineDisc + invDisc);
            const manualDisc = round2(manualLine + manualInv);
            if (discount > gross + 0.001) return fail('الخصم أكبر من قيمة الفاتورة');
            if (manualDisc > 0) { const deny = denyPerm(c, 'discount'); if (deny) return deny; }
            // the manager approves: a big discount, selling below cost (the employee's own discounts only)
            const reasons = [];
            const maxPct = num(cfgValue('max_discount_pct'));
            const pct = gross > 0 ? manualDisc / gross * 100 : 0;
            if (!c.isAdmin && maxPct > 0 && pct > maxPct + 0.001) {
                if (!approvalOn()) return fail('الخصم يتجاوز الحد المسموح للموظف (' + maxPct + '%) — يلزم المدير');
                reasons.push('خصم ' + round2(pct) + '% أكبر من حد الموظف ' + maxPct + '%');
            }
            if (approvalOn()) {
                const lim = num(fopt('approvals', 'discount_pct', 10));
                if (lim > 0 && pct > lim + 0.001 && !reasons.length) reasons.push('خصم ' + round2(pct) + '% (الحد ' + lim + '%)');
                if (truthy(fopt('approvals', 'below_cost', true))) {
                    items.forEach(i => {
                        const p = byKey('Inventory', 'Code', i.code);
                        const unit = (num(i.price) * num(i.qty) - Math.max(0, num(i.disc))) / num(i.qty);
                        if (p && num(p.Cost_Price) > 0 && unit < num(p.Cost_Price) - 0.001) reasons.push('بيع ' + (i.name || p.Product_Name) + ' بأقل من التكلفة');
                    });
                }
            }
            const gate = await approvalGate(c, d, reasons);
            if (gate) return gate;
            const total = round2(gross - discount);
            const short = stockShortages(items, B.ctx.store);
            if (short.length && !allowNegative() && !(d.override && c.isAdmin)) {
                return Object.assign(fail('الكمية غير متوفرة: ' + short.map(x => x.name + ' (المتاح ' + x.have + ' والمطلوب ' + x.need + ')').join('، ')), { stock: true, shortages: short });
            }
            const id = newId('INV');
            const paid = (type === 'Cash' || type === 'Wallet' || type === 'Mixed') ? total : Math.min(total, round2(co.paid));
            const upd = co.updateCashOrWallet !== false;
            let walletName = '';
            let payments = [];
            if (type === 'Mixed') {
                payments = list(co.payments).map(p => ({ method: p.method === 'Wallet' ? 'Wallet' : 'Cash', wallet: p.method === 'Wallet' ? String(p.wallet || '') : '', amount: round2(p.amount) })).filter(p => p.amount > 0);
                if (payments.length < 1) return fail('أدخل مبالغ الدفع');
                if (payments.some(p => p.method === 'Wallet' && !p.wallet)) return fail('حدد المحفظة لكل دفعة محفظة');
                const sum = round2(payments.reduce((t, p) => t + p.amount, 0));
                if (Math.abs(sum - total) > 0.009) return fail('مجموع الدفعات (' + sum + ') لا يساوي الإجمالي (' + total + ')');
                if (upd) payments.forEach(p => { if (p.method === 'Wallet') B.wallet(p.wallet, IN, p.amount, 'فاتورة ' + id, 'sale'); else B.cash(p.amount); });
                walletName = (payments.find(p => p.method === 'Wallet') || {}).wallet || '';
            }
            if (type === 'Cash' && upd) B.cash(paid);
            if (type === 'Wallet') { walletName = co.walletName || ''; if (!walletName) return fail('حدد المحفظة'); if (upd) B.wallet(walletName, IN, paid, 'فاتورة ' + id, 'sale'); }
            if (type === 'Credit' && upd) B.cash(paid);
            let contractId = '';
            if (type === 'Installment') {
                if (paid > 0 && upd) {
                    if (co.downpaymentType === 'Wallet') { walletName = co.walletName || ''; if (!walletName) return fail('حدد المحفظة'); B.wallet(walletName, IN, paid, 'مقدم فاتورة ' + id, 'sale'); }
                    else B.cash(paid);
                }
                const principal = round2(total - paid);
                if (principal <= 0) return fail('مبلغ التقسيط يجب أن يكون أكبر من الصفر');
                const n = Math.max(1, Math.min(120, Math.round(num(co.months) || 1)));
                const weekly = co.installmentDurationType === 'Weekly';
                const totalI = round2(principal * (1 + num(co.interestRate) / 100));
                const each = round2(totalI / n);
                const start = todayKey();
                const schedule = Array.from({ length: n }).map((_, i) => ({ dueDate: addMonths(start, i + 1, weekly), amount: i === n - 1 ? round2(totalI - each * (n - 1)) : each, status: 'Pending' }));
                contractId = newId('C');
                B.set('Installments', contractId, B.stamp({
                    ID: contractId, Date: B.t, Customer: customer, Invoice_ID: id, Total: totalI, Paid: 0, Principal: principal,
                    Deposit: paid, Interest_Rate: num(co.interestRate), Months: n, Period: weekly ? 'Weekly' : 'Monthly', Schedule: JSON.stringify(schedule)
                }), false);
            }
            const lines = items.map(i => {
                const p = byKey('Inventory', 'Code', i.code);
                const o = { code: String(i.code), name: i.name || (p ? p.Product_Name : ''), price: num(i.price), qty: num(i.qty), cost: p ? round2(p.Cost_Price) : 0 };
                const ld = round2(Math.max(0, num(i.disc)) + i.promoDisc);
                if (ld > 0) o.disc = ld;
                if (i.promoDisc > 0) { o.promo = i.promo; o.promoDisc = i.promoDisc; }
                if (i.serial) { o.serial = String(i.serial).trim(); o.warrantyMonths = num(i.warrantyMonths); }
                if (i.listPrice !== undefined && num(i.listPrice) !== num(i.price)) o.listPrice = num(i.listPrice);
                return o;
            });
            const rec = { Invoice_ID: id, Date: B.t, Customer: customer, Payment_Type: type, Total: total, Paid: paid, Wallet_Name: walletName, Contract_ID: contractId, Items_JSON: JSON.stringify(lines), Funds_Updated: upd, Gross: gross, Discount: discount, Invoice_Discount: invDisc, Payments_JSON: payments.length ? JSON.stringify(payments) : '', Negative_Stock: short.length ? short.map(x => x.code).join(',') : '', VAT: vatIn(total, vatRate()), VAT_Rate: vatRate() };
            if (autoDisc) Object.assign(rec, { Promo_Discount: round2(promoLine + promoOrder), Coupon: coupon ? coupon.Code : '', Coupon_Discount: couponDisc, Points_Redeemed: redeem, Points_Discount: pointsDisc });
            if (promoOrder) rec.Order_Promo = P.orderPromo;
            if (co.priceList) rec.Price_List = String(co.priceList);
            if (reasons.length) Object.assign(rec, { Approved: reasons.join(' • '), Approved_At: B.t });
            if (!navigator.onLine) rec.Offline = true;
            B.set('Sales', id, B.stamp(rec), false);
            lines.forEach(it => {
                B.stock(it.code, -it.qty);
                if (it.serial) markSerialSold(B, it, id, customer);
            });
            B.customer(customer);
            if (coupon) B.inc('Coupons', coupon.Code, 'Used', 1);
            // loyalty: points used and earned on this invoice
            let earned = 0;
            if (featOn('loyalty') && customer !== 'عميل نقدي') {
                if (redeem) B.add('Loyalty', B.stamp({ ID: newId('LP'), Date: B.t, Customer: customer, Points: -redeem, Type: 'redeem', Ref: id, Value: pointsDisc, Note: 'استبدال على فاتورة' }));
                const tier = Pricing.tierOf(customerSpent(customer), fopt('loyalty', 'tiers', ''));
                earned = Pricing.earnPoints(total, fopt('loyalty', 'earn_per', 10), tier ? tier.mult : 1);
                if (earned) B.add('Loyalty', B.stamp({ ID: newId('LP'), Date: B.t, Customer: customer, Points: earned, Type: 'earn', Ref: id, Note: tier ? 'فئة ' + tier.name : '' }));
            }
            return { invoiceId: id, contractId, total, earned, approved: reasons.length ? reasons : undefined };
        },
        voidSale(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const s = byKey('Sales', 'Invoice_ID', d.id);
            if (!s) return fail('الفاتورة غير موجودة');
            if (s.Voided) return fail('الفاتورة ملغاة من قبل');
            const lk = lockedFail(s.Date); if (lk) return lk;
            if (cache.Returns.some(r => String(r.Invoice_ID) === String(s.Invoice_ID))) return fail('على الفاتورة مرتجعات: لا يمكن إلغاؤها، استخدم المرتجع');
            const contract = s.Contract_ID ? byKey('Installments', 'ID', s.Contract_ID) : null;
            if (contract && num(contract.Paid) > 0) return fail('تم تحصيل أقساط على هذه الفاتورة: لا يمكن إلغاؤها');
            const reason = String(d.reason || '').trim();
            const store = s.Store || B.ctx.store;
            list(s.Items_JSON).forEach(it => {
                B.stock(it.code, num(it.qty), store);
                if (it.serial) B.set('Serials', String(it.serial).trim(), { Status: 'InStock', Invoice_ID: '', Customer: '', Sold_Date: '', Warranty_End: '', Notes: 'إلغاء فاتورة ' + s.Invoice_ID });
            });
            const paid = round2(s.Paid !== undefined && s.Paid !== '' ? s.Paid : s.Total);
            if (s.Funds_Updated !== false && paid) {
                if (s.Payment_Type === 'Mixed') list(s.Payments_JSON).forEach(p => { if (p.method === 'Wallet') B.wallet(p.wallet, OUT, p.amount, 'إلغاء فاتورة ' + s.Invoice_ID, 'void'); else B.cash(-num(p.amount), store); });
                else if (s.Wallet_Name && (s.Payment_Type === 'Wallet' || s.Payment_Type === 'Installment')) B.wallet(s.Wallet_Name, OUT, paid, 'إلغاء فاتورة ' + s.Invoice_ID, 'void');
                else B.cash(-paid, store);
            }
            if (contract) B.set('Installments', contract._id, { Voided: true, Voided_At: B.t });
            B.set('Sales', s._id, { Voided: true, Voided_By: B.ctx.user, Voided_At: B.t, Void_Reason: reason });
            if (s.Coupon && byKey('Coupons', 'Code', s.Coupon)) B.inc('Coupons', s.Coupon, 'Used', -1);
            // loyalty points of the invoice go back: earned ones are taken, redeemed ones returned
            cache.Loyalty.filter(l => String(l.Ref) === String(s.Invoice_ID) && num(l.Points)).forEach(l => {
                B.add('Loyalty', B.stamp({ ID: newId('LP'), Date: B.t, Customer: l.Customer, Points: -num(l.Points), Type: 'reverse', Ref: s.Invoice_ID, Note: 'إلغاء فاتورة' }));
            });
            return {};
        },
        async processReturn(d, B, c) {
            const items = list(d.items).filter(i => num(i.qty) > 0);
            if (!items.length) return fail('لا توجد أصناف للمرتجع');
            const sale = d.invoiceId ? byKey('Sales', 'Invoice_ID', d.invoiceId) : null;
            if (d.invoiceId && !sale) return fail('الفاتورة الأصلية غير موجودة');
            if (sale && sale.Voided) return fail('الفاتورة ملغاة ولا يمكن الإرجاع منها');
            const reasons = [];
            if (approvalOn()) {
                const maxDays = num(fopt('approvals', 'return_days', 14));
                const age = sale ? Math.floor((Date.now() - new Date(sale.Date).getTime()) / 86400000) : 0;
                if (sale && maxDays > 0 && age > maxDays) reasons.push('مرتجع بعد ' + age + ' يوم من البيع (الحد ' + maxDays + ')');
                if (!sale && truthy(fopt('approvals', 'return_noinv', true))) reasons.push('مرتجع بدون فاتورة');
            }
            const gate = await approvalGate(c, d, reasons);
            if (gate) return gate;
            const saleLines = sale ? list(sale.Items_JSON) : [];
            if (sale) {
                const prev = cache.Returns.filter(r => String(r.Invoice_ID) === String(d.invoiceId));
                const returned = code => prev.reduce((t, r) => t + list(r.Items_JSON).reduce((x, it) => x + (String(it.code) === String(code) ? num(it.qty) : 0), 0), 0);
                const asked = {};
                items.forEach(i => { asked[String(i.code)] = (asked[String(i.code)] || 0) + num(i.qty); });
                for (const code of Object.keys(asked)) {
                    const sold = saleLines.filter(l => String(l.code) === code).reduce((t, l) => t + num(l.qty), 0);
                    const left = sold - returned(code);
                    if (asked[code] > left) return fail('الكمية المرتجعة من الصنف ' + code + ' أكبر من المتاح للإرجاع (' + Math.max(0, left) + ')');
                }
                const soldSerials = saleLines.filter(l => l.serial).map(l => String(l.serial));
                const bad = items.find(i => i.serial && !soldSerials.includes(String(i.serial).trim()));
                if (bad) return fail('السيريال ' + bad.serial + ' ليس من هذه الفاتورة');
            }
            let total = 0, cost = 0;
            const store = sale ? (sale.Store || B.ctx.store) : B.ctx.store;
            items.forEach(it => {
                total += num(it.price) * num(it.qty);
                const line = saleLines.find(l => String(l.code) === String(it.code) && l.cost !== undefined);
                const p = byKey('Inventory', 'Code', it.code);
                const unit = line ? num(line.cost) : (p ? num(p.Cost_Price) : 0);
                it.cost = unit;
                cost += unit * num(it.qty);
                B.stock(it.code, num(it.qty), store);
                if (it.serial) B.set('Serials', String(it.serial).trim(), { Serial: String(it.serial).trim(), Code: String(it.code), Status: 'Returned', Notes: 'مرتجع من ' + (d.invoiceId || '') });
            });
            total = round2(total);
            const method = d.refundMethod || 'Cash';
            if (method === 'Cash') B.cash(-total, store);
            else if (method === 'Wallet') { if (!d.walletName) return fail('حدد المحفظة'); B.wallet(d.walletName, OUT, total, 'مرتجع فاتورة ' + (d.invoiceId || ''), 'return'); }
            const id = newId('RET');
            B.set('Returns', id, B.stamp({
                ID: id, Date: B.t, Invoice_ID: d.invoiceId || '', Customer: d.customer || '', Items_JSON: JSON.stringify(items),
                Total: total, Cost: round2(cost), Refund_Method: method, Wallet_Name: d.walletName || '', Reason: d.reason || '',
                VAT: vatIn(total, sale ? num(sale.VAT_Rate) : vatRate()), VAT_Rate: sale ? num(sale.VAT_Rate) : vatRate(),
                Approved: reasons.join(' • ')
            }), false);
            // loyalty: the points earned on the returned part are taken back
            if (sale && num(sale.Total) > 0) {
                const earned = cache.Loyalty.filter(l => String(l.Ref) === String(sale.Invoice_ID) && l.Type === 'earn').reduce((t, l) => t + num(l.Points), 0);
                const back = Math.min(earned, Math.round(earned * total / num(sale.Total)));
                if (back > 0) B.add('Loyalty', B.stamp({ ID: newId('LP'), Date: B.t, Customer: sale.Customer, Points: -back, Type: 'reverse', Ref: id, Note: 'مرتجع من ' + (sale.Doc_No || sale.Invoice_ID) }));
            }
            return { id, total };
        },

        // ---------------- inventory
        saveProduct(d, B) {
            let code = String(d.Code === undefined ? '' : d.Code).trim();
            if (!code) { let max = 1000; cache.Inventory.forEach(i => { const c = String(i.Code || ''); if (/^\d{1,7}$/.test(c)) max = Math.max(max, Number(c)); }); code = String(max + 1); }
            if (!d.Product_Name) return fail('اسم المنتج مطلوب');
            if (/[\/]/.test(code) || code.length > 64) return fail('الكود لا يقبل الشرطة المائلة /');
            const exists = byKey('Inventory', 'Code', code);
            if (d.isNew && exists) return fail('الكود ' + code + ' مستخدم للمنتج «' + exists.Product_Name + '»: اختر كوداً آخر');
            if (!exists) { const sameBc = find('Inventory', i => String(i.Barcode || '') === code); if (sameBc) return fail('الكود ' + code + ' هو باركود المنتج «' + sameBc.Product_Name + '»'); }
            const rec = {
                Code: code, Product_Name: String(d.Product_Name).trim(), Category: d.Category || 'صنف عام',
                Cost_Price: num(d.Cost_Price), Selling_Price: num(d.Selling_Price), Min_Stock: num(d.Min_Stock)
            };
            if (!exists) { rec.Created = B.t; rec.Stock = num(d.Stock); }
            // an existing product: its quantity moves by the change made on the form (a stock adjustment), never back to a stale value
            let adj = 0;
            if (exists) {
                adj = d.stockDelta !== undefined ? num(d.stockDelta) : (d.Stock !== undefined && d.Stock !== '' ? num(d.Stock) - num(exists.Stock) : 0);
                adj = round2(adj);
            }
            if (d.Wholesale_Price !== undefined) rec.Wholesale_Price = num(d.Wholesale_Price);
            if (d.Parent !== undefined) rec.Parent = String(d.Parent || '').trim();
            if (d.Attrs !== undefined) rec.Attrs = String(d.Attrs || '').trim();
            if (d.Barcode !== undefined) {
                const bc = String(d.Barcode || '').trim();
                if (bc.length > 64) return fail('الباركود طويل جداً');
                const clash = bc && find('Inventory', i => String(i.Code) !== code && (String(i.Code) === bc || String(i.Barcode || '') === bc));
                if (clash) return fail('الباركود ' + bc + ' مستخدم للمنتج ' + clash.Product_Name);
                rec.Barcode = bc;
            }
            if (d.Image !== undefined) {
                const img = String(d.Image || '');
                if (img && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img) || img.length > 90000)) return fail('صورة المنتج غير صالحة أو حجمها كبير');
                rec.Image = img;
            }
            B.set('Inventory', code, rec);
            if (adj) {
                const cur = num(exists.Stock);
                B.stock(code, adj);
                const id = newId('CNT');
                B.set('StockCounts', id, B.stamp({ ID: id, Date: B.t, Lines_JSON: JSON.stringify([{ code, name: rec.Product_Name, expected: cur, counted: round2(cur + adj), diff: adj }]), Diff_Qty: adj, Diff_Value: round2(adj * num(rec.Cost_Price)), Applied: true, Note: 'تعديل الكمية من شاشة المنتج' }), false);
            }
            if (d.Warranty_Months !== undefined || d.Track_Serial !== undefined) {
                B.set('ProductExtras', code, { Code: code, Warranty_Months: num(d.Warranty_Months), Track_Serial: !!d.Track_Serial });
            }
            return { code };
        },
        addSerials(d, B) {
            if (!d.code || !list(d.serials).length) return fail('الكود والأرقام التسلسلية مطلوبة');
            return addSerialRows(B, d.code, list(d.serials));
        },
        saveStockCount(d, B) {
            const lines = list(d.lines);
            if (!lines.length) return fail('لا توجد بنود جرد');
            let diffQty = 0, diffValue = 0;
            lines.forEach(l => {
                const p = byKey('Inventory', 'Code', l.code);
                const expected = p ? num(p.Stock) : num(l.expected);
                const diff = num(l.counted) - expected;
                l.expected = expected; l.diff = diff;
                diffQty += diff; diffValue += diff * (p ? num(p.Cost_Price) : 0);
                if (d.apply && p && diff !== 0) B.set('Inventory', l.code, { Stock: num(l.counted) });
            });
            const id = newId('CNT');
            B.set('StockCounts', id, B.stamp({ ID: id, Date: B.t, Lines_JSON: JSON.stringify(lines), Diff_Qty: diffQty, Diff_Value: round2(diffValue), Applied: !!d.apply, Note: d.note || '' }), false);
            return { id, diffQty, diffValue };
        },
        stockTransfer(d, B) {
            const items = list(d.items).filter(i => num(i.qty) > 0);
            if (!d.from || !d.to || d.from === d.to) return fail('حدد فرعين مختلفين');
            if (!items.length) return fail('لا توجد أصناف للتحويل');
            items.forEach(it => { B.branch(it.code, d.from, -num(it.qty)); B.branch(it.code, d.to, num(it.qty)); });
            const id = newId('TR');
            B.set('Transfers', id, B.stamp({ ID: id, Date: B.t, From: d.from, To: d.to, Items_JSON: JSON.stringify(items), Note: d.note || '' }), false);
            return { id };
        },

        // ---------------- maintenance
        saveMaintenance(d, B) {
            if (!d.Client_Name || !d.Phone_Type || !d.Issue) return fail('اسم العميل والموديل ووصف العطل مطلوبة');
            const id = newId('M');
            const rec = {
                ID: id, Date: B.t, Client_Name: String(d.Client_Name).trim(), Phone_Number: d.Phone_Number || '', Phone_Type: d.Phone_Type,
                Issue: d.Issue, Expected_Cost: num(d.Expected_Cost), Status: 'تم الاستلام'
            };
            // repair warranty: the same device back within the warranty days is repaired free of charge
            if (d.Warranty_Of) {
                if (!featOn('repair_warranty')) return fail('ضمان الإصلاح غير مفعل');
                const prev = byKey('Maintenance', 'ID', d.Warranty_Of);
                if (!prev || !isDelivered(prev.Status)) return fail('الإصلاح السابق غير موجود أو لم يُسلَّم');
                const days = num(fopt('repair_warranty', 'days', 30));
                const age = Math.floor((Date.now() - new Date(prev.Delivered_Date || prev.Collected_Date || prev.Date).getTime()) / 86400000);
                if (days > 0 && age > days) return fail('انتهى ضمان الإصلاح السابق (' + age + ' يوم من التسليم، والضمان ' + days + ' يوم)');
                Object.assign(rec, { Warranty_Of: prev.ID, Expected_Cost: 0 });
            }
            let token = '';
            if (featOn('tracking')) { token = randomToken(12); rec.Track_Token = token; }
            B.set('Maintenance', id, B.stamp(rec), false);
            B.add('MaintLog', { Time: B.t, Maint_Key: id, Status: 'تم الاستلام', Note: rec.Warranty_Of ? 'استلام بضمان إصلاح ' + rec.Warranty_Of : 'تم استلام الجهاز', User: B.ctx.user });
            if (token) B.set('Track', token, trackDoc(rec, 'تم الاستلام', B, true), false);
            B.customer(String(d.Client_Name).trim(), d.Phone_Number);
            return { id, token };
        },
        enableTracking(d, B) {
            const m = byKey('Maintenance', 'ID', d.id);
            if (!m) return fail('طلب الصيانة غير موجود');
            if (m.Track_Token) return { token: m.Track_Token };
            const token = randomToken(12);
            B.set('Maintenance', m.ID, { Track_Token: token });
            B.set('Track', token, trackDoc(m, m.Status || 'تم الاستلام', B, true), false);
            return { token };
        },
        updateMaintenance(d, B, c) {
            const id = d.id || d.key;
            const m = byKey('Maintenance', 'ID', id);
            if (!m) return fail('طلب الصيانة غير موجود');
            const rec = {};
            if (d.status && isDelivered(d.status) && !m.Collected) { const deny = denyPerm(c, 'maint_collect'); if (deny) return deny; }
            if (d.status === 'ملغي' && m.Collected) return fail('الجهاز سُلّم وتم تحصيله: لا يمكن إلغاء الطلب بعد التسليم');
            if (m.Collected && d.finalCost !== undefined && d.finalCost !== '' && round2(d.finalCost) !== round2(m.Paid_Amount || m.Final_Cost)) return fail('لا يمكن تغيير سعر الإصلاح بعد التسليم والتحصيل');
            // cancelled: the deposit can be given back to the customer
            if (d.status === 'ملغي' && d.refund && !m.Collected) {
                const pays = list(m.Payments_JSON), held = round2(pays.reduce((t, p) => t + num(p.amount), 0));
                if (held <= 0) return fail('لا يوجد عربون لرده');
                const deny = denyPerm(c, 'maint_collect'); if (deny) return deny;
                const lk = lockedFail(); if (lk) return lk;
                const method = d.refundMethod === 'Wallet' ? 'Wallet' : 'Cash';
                if (method === 'Wallet') { if (!d.walletName) return fail('حدد المحفظة'); if (!walletAllowed(c, d.walletName)) return fail('غير مسموح لك بالعمل على المحفظة ' + d.walletName); B.wallet(d.walletName, OUT, held, 'رد عربون صيانة ' + id, 'maintenance'); }
                else B.cash(-held);
                pays.push({ key: newId('MPay'), date: B.t, amount: -held, method, wallet: method === 'Wallet' ? d.walletName : '', kind: 'refund', user: B.ctx.user, store: B.ctx.store });
                Object.assign(rec, { Payments_JSON: JSON.stringify(pays), Deposit: 0, Refunded: held });
                B.add('MaintLog', { Time: B.t, Maint_Key: id, Status: '', Note: 'رد العربون ' + held + (method === 'Wallet' ? ' (محفظة ' + d.walletName + ')' : ' (نقدي)'), User: B.ctx.user });
            }
            // delivery: the repair price is earned now; what was not paid (deposits + paid now) can go on the customer's account
            if (d.status && isDelivered(d.status) && !m.Collected) {
                const price = round2(d.finalCost !== undefined && d.finalCost !== '' ? d.finalCost : (m.Warranty_Of ? 0 : (m.Final_Cost || m.Expected_Cost)));
                const pays = list(m.Payments_JSON);
                let deposit = round2(pays.reduce((t, p) => t + num(p.amount), 0));
                // the price ended below what was paid in advance: give the difference back now
                if (deposit > price + 0.005) {
                    if (!d.refundExcess) return fail('العربون (' + deposit + ') أكبر من سعر الإصلاح (' + price + '): اختر رد الفرق للعميل');
                    const back = round2(deposit - price), rm = d.refundMethod === 'Wallet' ? 'Wallet' : 'Cash';
                    const lk0 = lockedFail(); if (lk0) return lk0;
                    if (rm === 'Wallet') { if (!d.walletName) return fail('حدد المحفظة'); if (!walletAllowed(c, d.walletName)) return fail('غير مسموح لك بالعمل على المحفظة ' + d.walletName); B.wallet(d.walletName, OUT, back, 'رد فرق عربون صيانة ' + id, 'maintenance'); }
                    else B.cash(-back);
                    pays.push({ key: newId('MPay'), date: B.t, amount: -back, method: rm, wallet: rm === 'Wallet' ? d.walletName : '', kind: 'refund', user: B.ctx.user, store: B.ctx.store });
                    deposit = price;
                    d.collectAmount = 0;
                }
                let now = round2(d.collectAmount !== undefined && d.collectAmount !== '' ? d.collectAmount : Math.max(0, price - deposit));
                if (price < 0 || now < 0) return fail('مبلغ التحصيل غير صحيح');
                if (round2(deposit + now) > price + 0.005) return fail('المحصّل (' + round2(deposit + now) + ') أكبر من تكلفة الإصلاح (' + price + ')');
                const due = round2(price - deposit - now);
                if (due > 0.005) {
                    if (d.dueTo !== 'account') return fail('المتبقي ' + due + ' لم يُحصّل: حصّله كاملاً أو اختر «الباقي آجل على حساب العميل»');
                    if (!m.Client_Name) return fail('اكتب اسم العميل لتسجيل الباقي على حسابه');
                    const deny2 = denyPerm(c, 'credit'); if (deny2) return deny2;
                }
                const method = d.collectMethod === 'Wallet' ? 'Wallet' : 'Cash';
                if (now > 0) {
                    const lk = lockedFail(); if (lk) return lk;
                    if (method === 'Wallet') { if (!d.walletName) return fail('حدد المحفظة'); if (!walletAllowed(c, d.walletName)) return fail('غير مسموح لك بالعمل على المحفظة ' + d.walletName); B.wallet(d.walletName, IN, now, 'صيانة ' + id, 'maintenance'); }
                    else B.cash(now);
                    pays.push({ key: newId('MPay'), date: B.t, amount: now, method, wallet: method === 'Wallet' ? d.walletName : '', kind: 'delivery', user: B.ctx.user, store: B.ctx.store });
                }
                if (due > 0.005) B.customer(m.Client_Name, m.Phone_Number);
                Object.assign(rec, {
                    Collected: true, Paid_Amount: price, Deposit: deposit, Collected_Now: now, Due: due > 0.005 ? due : 0, Payments_JSON: JSON.stringify(pays),
                    Pay_Method: method, Wallet_Name: method === 'Wallet' ? d.walletName : '', Collected_Date: B.t, Collected_By: B.ctx.user, Collected_Store: B.ctx.store,
                    VAT: vatIn(price, vatRate()), VAT_Rate: vatRate()
                });
            }
            if (d.status) rec.Status = d.status;
            if (d.finalCost !== undefined && d.finalCost !== '') rec.Final_Cost = num(d.finalCost);
            if (d.technician !== undefined) rec.Technician = d.technician;
            if (d.serial !== undefined) rec.Serial = d.serial;
            if (d.status && isDelivered(d.status) && !m.Delivered_Date) rec.Delivered_Date = B.t;
            B.set('Maintenance', id, rec);
            B.add('MaintLog', { Time: B.t, Maint_Key: id, Status: d.status || '', Note: d.note || '', User: B.ctx.user });
            if (m.Track_Token && (d.status || rec.Final_Cost !== undefined)) B.set('Track', m.Track_Token, trackDoc(Object.assign({}, m, rec), rec.Status || m.Status, B, false));
            return {};
        },

        // ---------------- cash, expenses, wallets
        async addExpense(d, B, c) {
            const amount = round2(d.amount);
            if (!d.description || amount <= 0) return fail('أدخل البيان والمبلغ');
            const expMax = approvalOn() ? num(fopt('approvals', 'expense_max', 0)) : 0;
            const reasons = expMax > 0 && amount > expMax ? ['مصروف ' + amount + ' أكبر من ' + expMax] : [];
            const gate = await approvalGate(c, d, reasons);
            if (gate) return gate;
            const method = d.paymentMethod === 'Wallet' ? 'Wallet' : 'Cash';
            if (method === 'Wallet' && !d.walletName) return fail('اختر المحفظة');
            const account = String(d.account || '5100');
            const acc = accountOf(account);
            if (!acc || acc.control || !/^5\d{3}$/.test(account)) return fail('حساب المصروف غير صالح');
            const id = newId('EXP');
            B.set('Expenses', id, B.stamp({ ID: id, Date: B.t, Description: d.description, Amount: amount, Payment_Method: method, Wallet_Name: method === 'Wallet' ? d.walletName : '', Account: account }), false);
            if (method === 'Cash') B.cash(-amount); else B.wallet(d.walletName, OUT, amount, 'مصروف: ' + d.description, 'expense');
            return { id };
        },
        updateSettings(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            if (!d.key) return fail('المفتاح مطلوب');
            const key = d.key === 'Shop_Cash' ? cashKey(B.ctx.store) : d.key;
            if (/^Shop_Cash/.test(key)) {
                const old = num((byKey('Settings', 'Key', key) || {}).Value), val = round2(d.value);
                if (round2(val - old)) B.add('CashAdjustments', B.stamp({ ID: newId('CA'), Date: B.t, Old: old, New: val, Diff: round2(val - old), Source: 'manual', Note: d.note || 'تسوية رصيد الدرج' }));
            }
            B.set('Settings', key, { Key: key, Value: /^Shop_Cash/.test(key) ? num(d.value) : d.value });
            return {};
        },
        // ---------------- wallets
        saveWalletAccount(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const name = String(d.name || '').trim();
            if (!name) return fail('اسم المحفظة مطلوب');
            const exists = byKey('WalletAccounts', 'Name', name);
            if (d.isNew && exists) return fail('توجد محفظة بنفس الاسم');
            const rec = {
                Name: name, Provider: d.provider || 'other', Phone: d.phone || '', Store: d.store || MAIN_STORE, Active: d.active !== false, Notes: d.notes || '',
                Daily_In: num(d.daily_in), Daily_Out: num(d.daily_out), Monthly_In: num(d.monthly_in), Monthly_Out: num(d.monthly_out), Max_Balance: num(d.max_balance),
                Fee_CashOut_Per1000: num(d.fee_cashout_per1000), Fee_CashOut_Min: num(d.fee_cashout_min), Fee_CashIn_Per1000: num(d.fee_cashin_per1000), Fee_CashIn_Min: num(d.fee_cashin_min),
                Fee_Service_Fixed: num(d.fee_service_fixed), Cost_Out_Per1000: num(d.cost_out_per1000), Cost_Out_Max: num(d.cost_out_max), Cost_In_Per1000: num(d.cost_in_per1000)
            };
            if (!exists) rec.Created = B.t;
            B.set('WalletAccounts', name, rec);
            const hasTx = cache.Wallets.some(t => WalletCalc.walletOf(t) === name);
            if (!exists && !hasTx && round2(d.opening)) {
                const o = round2(d.opening);
                B.add('Wallets', B.stamp({ ID: newId('W'), Date: B.t, Wallet_Name: name, Type: o > 0 ? 'رصيد افتتاحي' : 'تسوية عجز', Service: 'opening', Amount: Math.abs(o), Profit_Margin: 0, Notes: 'رصيد افتتاحي' }));
            }
            return {};
        },
        async walletTransaction(d, B, c) {
            const name = String(d.wallet || '').trim();
            const amount = round2(d.amount);
            if (!name || amount <= 0) return fail('اختر المحفظة وأدخل المبلغ');
            const acct = byKey('WalletAccounts', 'Name', name);
            // services (new) or a plain manual movement (type: وارد / سحب)
            let svcKey = d.service;
            if (!svcKey || !WalletCalc.SERVICES[svcKey]) svcKey = (d.type === OUT || d.type === 'صادر') ? 'manual_out' : 'manual_in';
            const svc = WalletCalc.SERVICES[svcKey];
            const calc = WalletCalc.fee(acct, svcKey, amount);
            const fee = d.fee !== undefined && d.fee !== '' ? round2(d.fee) : (d.profit !== undefined && d.profit !== '' ? round2(d.profit) : calc.fee);
            const cost = d.cost !== undefined && d.cost !== '' ? round2(d.cost) : calc.cost;
            const ref = String(d.ref || '').trim();
            if (!walletAllowed(c, name)) return fail('غير مسموح لك بالعمل على المحفظة ' + name);
            let override = !!d.override && c.isAdmin;
            if (d.override && !c.isAdmin && approvalOn() && truthy(fopt('approvals', 'wallet_override', true))) {
                const gate = await approvalGate(c, d, ['تجاوز حدود المحفظة أو رقم عملية مكرر']);
                if (gate) return gate;
                override = true;
            }
            if (ref && !override) {
                const dup = find('Wallets', t => !t.Reversed && String(t.Ref_No || '') === ref);
                if (dup) return Object.assign(fail('رقم العملية ' + ref + ' مسجل من قبل (' + (dup.Wallet_Name || '') + ')'), { duplicate: true });
            }
            const u = WalletCalc.usage(cache.Wallets, name);
            const issues = WalletCalc.check(acct, u, svc.dir, amount);
            if (issues.length && !override) return Object.assign(fail(issues.map(i => i.msg).join(' • ')), { limit: true, issues });
            // drawer: the amount per the service, the fee is collected in cash
            let cashEffect = 0;
            const useCash = svc.cash !== 0 ? d.cashEffect !== false : !!d.fromCash;
            if (useCash) cashEffect = svc.cash !== 0 ? svc.cash * amount + fee : (svc.dir > 0 ? amount : -amount);
            const id = newId('W');
            B.set('Wallets', id, B.stamp({
                ID: id, Date: B.t, Wallet_Name: name, Type: svc.dir > 0 ? IN : OUT, Service: svcKey, Amount: amount,
                Fee: fee, Cost: cost, Profit_Margin: round2(fee - cost), Customer_Phone: String(d.phone || '').trim(), Ref_No: ref,
                Notes: d.notes || '', Cash_Effect: round2(cashEffect), Over_Limit: issues.length ? issues.map(i => i.key).join(',') : ''
            }), false);
            if (cashEffect) B.cash(cashEffect);
            return { id, fee, cost, cashEffect: round2(cashEffect), balance: round2(u.balance + svc.dir * amount) };
        },
        walletTransfer(d, B, c) {
            const from = String(d.from || '').trim(), to = String(d.to || '').trim();
            const amount = round2(d.amount), cost = round2(d.cost);
            if (!from || !to || from === to) return fail('اختر محفظتين مختلفتين');
            if (amount <= 0) return fail('أدخل المبلغ');
            const override = !!d.override && c.isAdmin;
            const issues = WalletCalc.check(byKey('WalletAccounts', 'Name', from), WalletCalc.usage(cache.Wallets, from), -1, amount + cost)
                .concat(WalletCalc.check(byKey('WalletAccounts', 'Name', to), WalletCalc.usage(cache.Wallets, to), 1, amount));
            if (issues.length && !override) return Object.assign(fail(issues.map(i => i.msg).join(' • ')), { limit: true, issues });
            const tid = newId('WT');
            const base = { Service: 'transfer', Transfer_ID: tid, Notes: d.notes || '', Cash_Effect: 0, Fee: 0 };
            B.set('Wallets', tid + '-O', B.stamp(Object.assign({ ID: tid + '-O', Date: B.t, Wallet_Name: from, Type: 'تحويل صادر', Amount: round2(amount + cost), Cost: cost, Profit_Margin: -cost, Counterpart: to }, base)), false);
            B.set('Wallets', tid + '-I', B.stamp(Object.assign({ ID: tid + '-I', Date: B.t, Wallet_Name: to, Type: 'تحويل وارد', Amount: amount, Cost: 0, Profit_Margin: 0, Counterpart: from }, base)), false);
            return { id: tid };
        },
        reconcileWallet(d, B) {
            const name = String(d.wallet || '').trim();
            if (!name || d.actual === '' || d.actual === undefined) return fail('أدخل الرصيد الفعلي');
            const actual = round2(d.actual);
            const system = WalletCalc.usage(cache.Wallets, name).balance;
            const diff = round2(actual - system);
            if (diff) {
                B.add('Wallets', B.stamp({ ID: newId('W'), Date: B.t, Wallet_Name: name, Type: diff > 0 ? 'تسوية زيادة' : 'تسوية عجز', Service: 'adjust', Amount: Math.abs(diff), Profit_Margin: 0, Fee: 0, Cost: 0, Cash_Effect: 0, Notes: 'مطابقة رصيد' + (d.note ? ' - ' + d.note : '') }));
            }
            B.add('WalletChecks', B.stamp({ ID: newId('WC'), Date: B.t, Wallet_Name: name, System: system, Actual: actual, Diff: diff, Note: d.note || '' }));
            B.set('WalletAccounts', name, { Name: name, Last_Check: B.t, Last_Actual: actual });
            return { diff, system };
        },
        reverseWalletTx(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const tx = byKey('Wallets', 'ID', d.id);
            if (!tx) return fail('الحركة غير موجودة');
            if (tx.Reversed) return fail('تم إلغاء هذه الحركة من قبل');
            if (tx.Service === 'reversal') return fail('لا يمكن إلغاء حركة إلغاء');
            if (tx.Source) return fail('هذه الحركة ناتجة عن عملية أخرى (بيع / مصروف / مرتجع): ألغِ العملية الأصلية');
            const legs = tx.Transfer_ID ? cache.Wallets.filter(t => t.Transfer_ID === tx.Transfer_ID) : [tx];
            const opposite = { 'وارد': OUT, 'إيداع': OUT, 'تحويل وارد': 'تحويل صادر', 'تسوية زيادة': 'تسوية عجز', 'رصيد افتتاحي': 'تسوية عجز', 'سحب': IN, 'صادر': IN, 'تحويل صادر': 'تحويل وارد', 'تسوية عجز': 'تسوية زيادة' };
            legs.forEach(t => {
                const id = newId('WR');
                B.set('Wallets', id, B.stamp({
                    ID: id, Date: B.t, Wallet_Name: t.Wallet_Name, Type: opposite[t.Type] || (WalletCalc.sign(t) > 0 ? OUT : IN), Service: 'reversal', Amount: num(t.Amount),
                    Fee: -num(t.Fee), Cost: -num(t.Cost), Profit_Margin: -num(t.Profit_Margin), Cash_Effect: -num(t.Cash_Effect), Reversal_Of: t.ID,
                    Notes: 'إلغاء حركة ' + t.ID + (d.reason ? ' - ' + d.reason : '')
                }), false);
                B.set('Wallets', t._id, { Reversed: true, Reversed_By: B.ctx.user, Reversed_At: B.t, Reverse_Reason: d.reason || '' });
                if (num(t.Cash_Effect)) B.cash(-num(t.Cash_Effect), t.Store);
            });
            return {};
        },
        setConfig(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            if (!d.key) return fail('المفتاح مطلوب');
            B.set('Config', d.key, { Key: d.key, Value: d.value !== null && typeof d.value === 'object' ? JSON.stringify(d.value) : (d.value === undefined ? '' : d.value) }, false);
            return {};
        },
        openShift(d, B) {
            const store = B.ctx.store;
            if (find('Shifts', s => s.Status === 'Open' && (s.Store || MAIN_STORE) === store)) return fail('توجد وردية مفتوحة بالفعل لهذا الفرع');
            const id = newId('SH');
            B.set('Shifts', id, B.stamp({ ID: id, Open_Time: B.t, Opening_Cash: num(d.openingCash), Status: 'Open', Notes: d.note || '' }), false);
            return { id };
        },
        closeShift(d, B) {
            const s = byKey('Shifts', 'ID', d.id);
            if (!s || s.Status !== 'Open') return fail('الوردية غير موجودة أو مغلقة');
            const expected = num(d.expected), counted = num(d.counted);
            B.set('Shifts', d.id, { Close_Time: B.t, Expected_Cash: expected, Counted_Cash: counted, Difference: round2(counted - expected), Notes: [s.Notes, d.note].filter(Boolean).join(' | '), Status: 'Closed', Closed_By: B.ctx.user });
            if (d.adjustCash) {
                const k = cashKey(s.Store || B.ctx.store);
                const old = num((byKey('Settings', 'Key', k) || {}).Value);
                if (round2(counted - old)) B.add('CashAdjustments', Object.assign(B.stamp({ ID: newId('CA'), Date: B.t, Old: old, New: counted, Diff: round2(counted - old), Source: 'shift', Shift_ID: s.ID, Note: 'جرد نقدية عند إغلاق الوردية' }), { Store: s.Store || B.ctx.store }));
                B.set('Settings', k, { Key: k, Value: counted });
            }
            return { difference: counted - expected };
        },

        // ---------------- installments
        payInstallment(d, B) {
            const c = byKey('Installments', 'ID', d.id);
            if (!c) return fail('العقد غير موجود');
            const amount = round2(d.amount);
            if (amount <= 0) return fail('أدخل مبلغ الدفعة');
            const method = d.method === 'Wallet' ? 'Wallet' : 'Cash';
            if (method === 'Wallet' && !d.walletName) return fail('اختر المحفظة');
            const sched = list(c.Schedule);
            let left = amount; const today = todayKey();
            sched.forEach(s => {
                if (left <= 0 || s.status === 'Paid') return;
                const due = round2(num(s.amount) - num(s.paidAmount));
                if (left + 0.009 >= due) { s.paidAmount = num(s.amount); s.status = 'Paid'; s.paidDate = today; left = round2(left - due); }
                else { s.paidAmount = round2(num(s.paidAmount) + left); s.lastPaidDate = today; left = 0; }
            });
            B.set('Installments', d.id, { Schedule: JSON.stringify(sched), Paid: FV.increment(amount) });
            B.add('InstPayments', B.stamp({ ID: newId('IP'), Date: B.t, Contract_ID: d.id, Customer: c.Customer || '', Amount: amount, Method: method, Wallet_Name: method === 'Wallet' ? d.walletName : '' }));
            if (method === 'Cash') B.cash(amount); else B.wallet(d.walletName, IN, amount, 'قسط عقد ' + d.id, 'installment');
            return {};
        },
        addInstallmentPenalty(d, B) {
            const c = byKey('Installments', 'ID', d.id);
            if (!c) return fail('العقد غير موجود');
            const amount = round2(d.amount);
            if (amount <= 0) return fail('أدخل مبلغ الغرامة');
            const sched = list(c.Schedule);
            sched.push({ dueDate: todayKey(), amount, status: 'Pending', penalty: true });
            B.set('Installments', d.id, { Schedule: JSON.stringify(sched), Total: FV.increment(amount) });
            return {};
        },
        saveNewInstallmentContract(d, B) {
            const customer = String(d.customer || '').trim();
            const financed = round2(num(d.total) - num(d.deposit));
            if (!customer || financed <= 0) return fail('أكمل بيانات العقد');
            const sched = list(d.schedule);
            const id = newId('C');
            B.set('Installments', id, B.stamp({
                ID: id, Date: B.t, Customer: customer, Invoice_ID: d.invoiceId || '', Total: financed, Paid: 0, Deposit: num(d.deposit),
                Months: sched.length, Period: 'Monthly', Schedule: JSON.stringify(sched)
            }), false);
            B.customer(customer);
            return { id };
        },

        // ---------------- customers & suppliers
        saveCustomer(d, B) {
            const name = String(d.name || '').trim();
            if (!name) return fail('اسم العميل مطلوب');
            if (!d.editing && byKey('Customers', 'Name', name)) return fail('العميل مسجل بالفعل');
            const rec = { Name: name, Phone: d.phone || '', Notes: d.notes || '' };
            if (d.priceList !== undefined) rec.Price_List = String(d.priceList || '');
            B.set('Customers', name, rec);
            return {};
        },
        saveSupplier(d, B) {
            const name = String(d.name || '').trim();
            if (!name) return fail('اسم المورد مطلوب');
            if (!d.id && find('Suppliers', s => String(s.Name).trim() === name)) return fail('المورد مسجل بالفعل');
            const id = d.id || newId('S');
            const rec = { ID: id, Name: name, Phone: d.phone || '' };
            if (!d.id) { rec.Balance = 0; rec.Created = B.t; }
            B.set('Suppliers', id, rec);
            return { id };
        },
        paySupplier(d, B) {
            const s = byKey('Suppliers', 'ID', d.supplierId);
            if (!s) return fail('المورد غير موجود');
            const amount = round2(d.amount);
            if (amount <= 0) return fail('أدخل المبلغ');
            const method = d.method === 'Wallet' ? 'Wallet' : 'Cash';
            if (method === 'Wallet' && !d.walletName) return fail('اختر المحفظة');
            const id = newId('SP');
            B.set('SupplierPayments', id, B.stamp({ ID: id, Date: B.t, Supplier_ID: s.ID, Supplier_Name: s.Name, Amount: amount, Method: method, Wallet_Name: method === 'Wallet' ? d.walletName : '', Note: d.note || '' }), false);
            B.inc('Suppliers', s.ID, 'Balance', -amount);
            if (method === 'Cash') B.cash(-amount); else B.wallet(d.walletName, OUT, amount, 'سداد مورد ' + s.Name, 'supplier');
            return { id };
        },
        // ---------------- shortages (customer requests for items we don't have)
        saveShortage(d, B, c) {
            const item = String(d.item || '').trim();
            if (!item) return fail('اكتب اسم الصنف المطلوب');
            const qty = Math.max(1, num(d.qty) || 1);
            const id = d.id || newId('N');
            const rec = { Item: item, Code: String(d.code || ''), Qty: qty, Customer: String(d.customer || '').trim(), Phone: String(d.phone || '').trim(), Note: String(d.note || '') };
            if (d.id) {
                if (!byKey('Shortages', 'ID', d.id)) return fail('الطلب غير موجود');
            } else Object.assign(rec, B.stamp({ ID: id, Date: B.t, Status: SHORT_OPEN }));
            B.set('Shortages', id, rec);
            return { id };
        },
        setShortageStatus(d, B, c) {
            const r = byKey('Shortages', 'ID', d.id);
            if (!r) return fail('الطلب غير موجود');
            if (!SHORT_STATUSES.includes(d.status)) return fail('حالة غير معروفة');
            B.set('Shortages', r.ID, { Status: d.status, Status_Date: B.t, Status_By: (c && c.user) || '' });
            return {};
        },
        // ---------------- customer payments (credit sales)
        receiveCustomerPayment(d, B) {
            const name = String(d.customer || '').trim();
            const amount = round2(d.amount);
            if (!name || name === 'عميل نقدي') return fail('حدد العميل');
            if (amount <= 0) return fail('أدخل المبلغ');
            const method = d.method === 'Wallet' ? 'Wallet' : 'Cash';
            if (method === 'Wallet' && !d.walletName) return fail('اختر المحفظة');
            const id = newId('CP');
            // what the customer still owes on delivered repairs is settled first, on the repairs themselves (oldest first)
            let rest = amount;
            const open = cache.Maintenance.filter(m => m.Collected && m.Payments_JSON && num(m.Due) > 0.005 && String(m.Client_Name || '').trim() === name)
                .sort((a, b) => String(a.Collected_Date).localeCompare(String(b.Collected_Date)));
            for (const m of open) {
                if (rest <= 0.005) break;
                const a = round2(Math.min(rest, num(m.Due)));
                const pays = list(m.Payments_JSON);
                pays.push({ key: newId('MPay'), date: B.t, amount: a, method, wallet: method === 'Wallet' ? d.walletName : '', kind: 'later', via: id, user: B.ctx.user, store: B.ctx.store, note: d.note || '' });
                B.set('Maintenance', m.ID, { Payments_JSON: JSON.stringify(pays), Due: round2(num(m.Due) - a) });
                B.add('MaintLog', { Time: B.t, Maint_Key: m.ID, Status: '', Note: 'تحصيل المتبقي ' + a + ' من شاشة تحصيلات العملاء', User: B.ctx.user });
                rest = round2(rest - a);
            }
            if (rest > 0.005) B.set('CustPayments', id, B.stamp({ ID: id, Date: B.t, Customer: name, Amount: rest, Method: method, Wallet_Name: method === 'Wallet' ? d.walletName : '', Note: d.note || '' }), false);
            if (method === 'Cash') B.cash(amount); else B.wallet(d.walletName, IN, amount, 'تحصيل من ' + name, 'customer');
            return { id, toRepairs: round2(amount - rest) };
        },

        // ---------------- accounting (manual entries, extra accounts)
        saveJournalEntry(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const date = String(d.date || todayKey()).slice(0, 10);
            const lk = lockedFail(date); if (lk) return lk;
            const lines = list(d.lines).map(l => ({ account: String(l.account || ''), debit: round2(l.debit), credit: round2(l.credit), note: String(l.note || '') }))
                .filter(l => l.account && (l.debit || l.credit));
            if (lines.length < 2) return fail('القيد يحتاج سطرين على الأقل');
            for (const l of lines) {
                const a = accountOf(l.account);
                if (!a) return fail('حساب غير معروف: ' + l.account);
                if (a.control) return fail('الحساب «' + a.name + '» يُحرَّك من عملياته فقط (بيع، شراء، محفظة...) وليس بقيد يدوي');
                if (l.debit < 0 || l.credit < 0 || (l.debit && l.credit)) return fail('كل سطر مدين أو دائن فقط بمبلغ موجب');
            }
            const dr = round2(lines.reduce((t, l) => t + l.debit, 0)), cr = round2(lines.reduce((t, l) => t + l.credit, 0));
            if (Math.abs(dr - cr) > 0.009) return fail('القيد غير متوازن: المدين ' + dr + ' والدائن ' + cr);
            const label = String(d.label || '').trim();
            if (!label) return fail('اكتب بيان القيد');
            const cashNet = round2(lines.filter(l => l.account === '1010').reduce((t, l) => t + l.debit - l.credit, 0));
            if (cashNet) B.cash(cashNet);
            const id = newId('JE');
            const t = new Date();
            B.set('JournalEntries', id, B.stamp({
                ID: id, Date: date === todayKey() ? B.t : date + 'T' + pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':00', Label: label, Ref: String(d.ref || ''),
                Lines_JSON: JSON.stringify(lines), Total: dr, Reversal_Of: d.reversal || ''
            }), false);
            return { id };
        },
        reverseJournalEntry(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const je = byKey('JournalEntries', 'ID', d.id);
            if (!je) return fail('القيد غير موجود');
            if (je.Reversed) return fail('تم عكس هذا القيد من قبل');
            if (je.Reversal_Of) return fail('لا يمكن عكس قيد عكسي');
            const lines = list(je.Lines_JSON).map(l => ({ account: l.account, debit: num(l.credit), credit: num(l.debit), note: l.note }));
            const res = ACTIONS.saveJournalEntry({ date: todayKey(), label: 'عكس قيد ' + (je.Doc_No || je.ID) + (d.reason ? ' - ' + d.reason : ''), lines, reversal: je.ID }, B, c);
            if (res.success === false) return res;
            B.set('JournalEntries', je._id, { Reversed: true, Reversed_By: B.ctx.user, Reversed_At: B.t });
            return res;
        },
        saveAccount(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const code = String(d.code || '').trim(), name = String(d.name || '').trim();
            if (!/^[1-5]\d{3}$/.test(code)) return fail('رقم الحساب 4 أرقام يبدأ برقم نوعه (1 أصول … 5 مصروفات)');
            if (!name) return fail('اسم الحساب مطلوب');
            const type = ACCOUNT_TYPES[Number(code[0]) - 1];
            const sys = window.COA && COA.ACCOUNTS.find(a => a.code === code);
            if (sys) return fail('رقم الحساب محجوز لحساب النظام «' + sys.name + '»');
            const exists = byKey('Accounts', 'Code', code);
            if (exists && !d.editing) return fail('رقم الحساب مستخدم');
            B.set('Accounts', code, { Code: code, Name: name, Type: type, Active: d.active !== false });
            return { code };
        },

        savePurchaseInvoice(d, B) {
            const s = byKey('Suppliers', 'ID', d.supplierId);
            if (!s) return fail('حدد المورد');
            const items = list(d.items).filter(i => num(i.qty) > 0);
            if (!items.length) return fail('أضف صنفاً واحداً على الأقل');
            const rate = d.vat === false || d.vat === 'false' ? 0 : vatRate();
            const subtotal = round2(items.reduce((t, i) => t + num(i.cost) * num(i.qty), 0));
            const vat = round2(subtotal * rate / 100);
            const total = rate ? round2(subtotal + vat) : round2(d.total !== undefined ? d.total : subtotal);
            if (d.date) { const lk = lockedFail(d.date); if (lk) return lk; }
            const paid = d.paymentType === 'Credit' ? Math.min(total, round2(d.paid)) : total;
            const debt = round2(total - paid);
            const id = newId('P');
            const t = new Date();
            const date = d.date && d.date !== todayKey() ? d.date + 'T' + pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':00' : B.t;
            B.set('Purchases', id, B.stamp({
                ID: id, Date: date, Supplier_ID: s.ID, Supplier_Name: s.Name, Total: total, Paid: paid,
                Payment_Type: d.paymentType === 'Credit' ? 'Credit' : 'Cash', Items: JSON.stringify(items), Note: d.note || '',
                Subtotal: rate ? subtotal : total, VAT: vat, VAT_Rate: rate
            }), false);
            const qtyIn = {};
            items.forEach(it => {
                const p = byKey('Inventory', 'Code', it.code);
                if (p && num(it.cost) > 0) {
                    const k = String(it.code), prevQty = num(p.Stock) + (qtyIn[k] || 0);
                    const newCost = avgCost(Object.assign({}, p, { Stock: prevQty, Cost_Price: qtyIn[k] ? p.__avg : p.Cost_Price }), num(it.qty), num(it.cost));
                    Object.defineProperty(p, '__avg', { value: newCost, writable: true, configurable: true });
                    qtyIn[k] = (qtyIn[k] || 0) + num(it.qty);
                    B.set('Inventory', it.code, { Cost_Price: newCost, Last_Cost: round2(it.cost) });
                }
                B.stock(it.code, num(it.qty));
                if (it.serials && it.serials.length) addSerialRows(B, it.code, it.serials);
            });
            B.cash(-paid);
            if (debt) B.inc('Suppliers', s.ID, 'Balance', debt);
            const codes = items.map(i => String(i.code));
            cache.Shortages.filter(r => r.Code && codes.includes(String(r.Code)) && [SHORT_OPEN, 'تم الطلب'].includes(r.Status))
                .forEach(r => B.set('Shortages', r.ID, { Status: 'وصل', Status_Date: B.t, Purchase_ID: id }));
            return { id };
        },

        returnPurchase(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const pur = byKey('Purchases', 'ID', d.purchaseId);
            if (!pur) return fail('فاتورة الشراء غير موجودة');
            const items = list(d.items).filter(i => num(i.qty) > 0);
            if (!items.length) return fail('حدد كمية مرتجعة لصنف واحد على الأقل');
            const lines = list(pur.Items || pur.Items_JSON);
            const prev = cache.PurchaseReturns.filter(r => String(r.Purchase_ID) === String(pur.ID));
            let total = 0;
            for (const it of items) {
                const bought = lines.filter(l => String(l.code) === String(it.code)).reduce((t, l) => t + num(l.qty), 0);
                const back = prev.reduce((t, r) => t + list(r.Items_JSON).reduce((x, l) => x + (String(l.code) === String(it.code) ? num(l.qty) : 0), 0), 0);
                if (num(it.qty) > bought - back) return fail('الكمية المرتجعة من ' + (it.name || it.code) + ' أكبر من المتاح (' + Math.max(0, bought - back) + ')');
                const line = lines.find(l => String(l.code) === String(it.code)) || {};
                it.cost = round2(line.cost !== undefined ? line.cost : it.cost);
                total += it.cost * num(it.qty);
                if (storeQty(it.code, pur.Store || B.ctx.store) < num(it.qty) && !allowNegative()) return fail('رصيد ' + (it.name || it.code) + ' في المخزون أقل من الكمية المرتجعة');
            }
            const pRate = num(pur.VAT_Rate);
            const pVat = round2(total * pRate / 100);
            total = round2(total + pVat);
            const method = d.refundMethod === 'Cash' ? 'Cash' : 'Debt';
            const id = newId('PR');
            B.set('PurchaseReturns', id, B.stamp({
                ID: id, Date: B.t, Purchase_ID: pur.ID, Supplier_ID: pur.Supplier_ID, Supplier_Name: pur.Supplier_Name || '',
                Items_JSON: JSON.stringify(items.map(i => ({ code: String(i.code), name: i.name || '', qty: num(i.qty), cost: i.cost }))), Total: total, Refund_Method: method, Reason: d.reason || '', VAT: pVat, VAT_Rate: pRate
            }), false);
            items.forEach(i => B.stock(i.code, -num(i.qty), pur.Store || B.ctx.store));
            if (method === 'Cash') B.cash(total, pur.Store || B.ctx.store);
            else B.inc('Suppliers', pur.Supplier_ID, 'Balance', -total);
            return { id, total };
        },
        async addMaintPart(d, B, c) {
            const m = byKey('Maintenance', 'ID', d.id);
            if (!m) return fail('طلب الصيانة غير موجود');
            if (/ملغي/.test(m.Status || '')) return fail('الطلب ملغي');
            if (d.external) {
                const name = String(d.name || '').trim(), qty = num(d.qty) || 1, cost = round2(d.cost);
                if (!name || cost < 0 || qty <= 0) return fail('اكتب اسم القطعة وتكلفتها');
                const method = ['Cash', 'Wallet'].includes(d.method) ? d.method : 'None', total = round2(cost * qty);
                // money leaving the drawer or a wallet follows the same manager-approval limit as an expense
                const expMax = approvalOn() && method !== 'None' ? num(fopt('approvals', 'expense_max', 0)) : 0;
                const gate = await approvalGate(c, d, expMax > 0 && total > expMax ? ['قطعة غيار مدفوعة ' + total + ' أكبر من حد المصروف ' + expMax] : []);
                if (gate) return gate;
                if (method !== 'None' && total > 0) {
                    const lk = lockedFail(); if (lk) return lk;
                    if (method === 'Wallet') { if (!d.walletName) return fail('حدد المحفظة'); if (!walletAllowed(c, d.walletName)) return fail('غير مسموح لك بالعمل على المحفظة ' + d.walletName); B.wallet(d.walletName, OUT, total, 'قطعة غيار خارجية: ' + name, 'maintenance'); }
                    else B.cash(-total);
                }
                const parts = list(m.Parts_JSON);
                parts.push({ key: newId('MP'), code: '', name, qty, cost, external: true, paid: method, wallet: method === 'Wallet' ? d.walletName : '', supplier: String(d.supplier || '').trim(), date: B.t, user: B.ctx.user, store: B.ctx.store });
                B.set('Maintenance', m.ID, { Parts_JSON: JSON.stringify(parts), Parts_Cost: round2(parts.reduce((t, x) => t + x.cost * x.qty, 0)) });
                B.add('MaintLog', { Time: B.t, Maint_Key: m.ID, Status: '', Note: 'قطعة خارجية: ' + name + ' × ' + qty + ' بتكلفة ' + total + (method === 'Cash' ? ' (من الدرج)' : method === 'Wallet' ? ' (من ' + d.walletName + ')' : ' (لم تُدفع من المحل)'), User: B.ctx.user });
                return {};
            }
            const p = byKey('Inventory', 'Code', d.code);
            if (!p) return fail('الصنف غير موجود بالمخزون');
            const qty = num(d.qty) || 1;
            if (storeQty(p.Code, B.ctx.store) < qty && !allowNegative()) return fail('رصيد ' + p.Product_Name + ' غير كافٍ');
            const parts = list(m.Parts_JSON);
            parts.push({ key: newId('MP'), code: String(p.Code), name: p.Product_Name, qty, cost: round2(p.Cost_Price), date: B.t, user: B.ctx.user, store: B.ctx.store });
            B.set('Maintenance', m.ID, { Parts_JSON: JSON.stringify(parts), Parts_Cost: round2(parts.reduce((t, x) => t + x.cost * x.qty, 0)) });
            B.stock(p.Code, -qty);
            B.add('MaintLog', { Time: B.t, Maint_Key: m.ID, Status: '', Note: 'صرف قطعة: ' + p.Product_Name + ' × ' + qty, User: B.ctx.user });
            return {};
        },
        removeMaintPart(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const m = byKey('Maintenance', 'ID', d.id);
            if (!m) return fail('طلب الصيانة غير موجود');
            const parts = list(m.Parts_JSON);
            const part = parts.find(x => x.key === d.key);
            if (!part) return fail('القطعة غير موجودة');
            const lkp = lockedFail(part.date); if (lkp) return lkp;
            const rest = parts.filter(x => x.key !== d.key);
            B.set('Maintenance', m.ID, { Parts_JSON: JSON.stringify(rest), Parts_Cost: round2(rest.reduce((t, x) => t + x.cost * x.qty, 0)) });
            if (part.external) {
                const total = round2(num(part.cost) * num(part.qty));
                if (part.paid === 'Cash' && total > 0) B.cash(total, part.store);
                if (part.paid === 'Wallet' && total > 0) B.wallet(part.wallet, IN, total, 'إلغاء قطعة خارجية: ' + part.name, 'maintenance');
            } else B.stock(part.code, num(part.qty), part.store);
            B.add('MaintLog', { Time: B.t, Maint_Key: m.ID, Status: '', Note: 'إرجاع قطعة للمخزون: ' + part.name + ' × ' + part.qty, User: B.ctx.user });
            return {};
        },

        /** Administrator: undo a collection recorded before the device was handed over (moving to «جاهز للتسليم» used to collect). */
        undoMaintCollection(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const m = byKey('Maintenance', 'ID', d.id);
            if (!m) return fail('طلب الصيانة غير موجود');
            if (!m.Collected) return fail('الطلب غير مُحصّل');
            if (isDelivered(m.Status)) return fail('الجهاز مُسلّم فعلاً: التحصيل صحيح');
            const lk = lockedFail(m.Collected_Date); if (lk) return lk;
            let pays = list(m.Payments_JSON), back = 0;
            if (m.Payments_JSON) {
                if (pays.some(p => p.kind === 'later')) return fail('سُجّلت دفعات بعد هذا التحصيل: راجعها يدوياً');
                pays.filter(p => p.kind === 'delivery').forEach(p => {
                    const a = round2(p.amount); back += a;
                    if (p.method === 'Wallet') B.wallet(p.wallet, OUT, a, 'إلغاء تحصيل مبكر ' + m.ID, 'maintenance'); else B.cash(-a, p.store);
                });
                pays = pays.filter(p => p.kind !== 'delivery');
            } else {
                back = round2(m.Paid_Amount);
                if (m.Pay_Method === 'Wallet' || m.Wallet_Name) B.wallet(m.Wallet_Name, OUT, back, 'إلغاء تحصيل مبكر ' + m.ID, 'maintenance'); else B.cash(-back, m.Collected_Store);
            }
            B.set('Maintenance', m.ID, {
                Collected: false, Paid_Amount: 0, Collected_Now: 0, Due: 0, VAT: 0, Deposit: round2(pays.reduce((t, p) => t + num(p.amount), 0)),
                Payments_JSON: m.Payments_JSON ? JSON.stringify(pays) : '', Collected_Date: '', Collected_By: '', Collected_Store: '', Delivered_Date: '', Pay_Method: '', Wallet_Name: ''
            });
            B.add('MaintLog', { Time: B.t, Maint_Key: m.ID, Status: '', Note: 'إلغاء تحصيل مُسجّل قبل التسليم (' + back + ')', User: B.ctx.user });
            return { back };
        },

        /** A payment from the repair customer: a deposit before delivery, or settling what was left on account after it. */
        maintPayment(d, B, c) {
            const m = byKey('Maintenance', 'ID', d.id);
            if (!m) return fail('طلب الصيانة غير موجود');
            if (/ملغي/.test(m.Status || '')) return fail('الطلب ملغي');
            const amount = round2(d.amount);
            if (amount <= 0) return fail('أدخل المبلغ');
            const method = d.method === 'Wallet' ? 'Wallet' : 'Cash';
            if (method === 'Wallet') { if (!d.walletName) return fail('حدد المحفظة'); if (!walletAllowed(c, d.walletName)) return fail('غير مسموح لك بالعمل على المحفظة ' + d.walletName); }
            const pays = list(m.Payments_JSON), rec = {};
            let kind = 'deposit';
            if (m.Collected) {
                const due = num(m.Due);
                if (due <= 0) return fail('لا يوجد مبلغ متبقٍ على هذا الطلب');
                if (amount > due + 0.005) return fail('المبلغ أكبر من المتبقي (' + due + ')');
                kind = 'later'; rec.Due = round2(due - amount);
            } else {
                const price = num(m.Final_Cost || m.Expected_Cost), paid = pays.reduce((t, p) => t + num(p.amount), 0);
                if (price > 0 && paid + amount > price + 0.005) return fail('العربون أكبر من تكلفة الإصلاح (' + price + ')');
            }
            if (method === 'Wallet') B.wallet(d.walletName, IN, amount, (kind === 'deposit' ? 'عربون صيانة ' : 'تحصيل صيانة ') + m.ID, 'maintenance'); else B.cash(amount);
            pays.push({ key: newId('MPay'), date: B.t, amount, method, wallet: method === 'Wallet' ? d.walletName : '', kind, user: B.ctx.user, store: B.ctx.store, note: String(d.note || '') });
            rec.Payments_JSON = JSON.stringify(pays);
            if (kind === 'deposit') rec.Deposit = round2(pays.filter(p => p.kind === 'deposit' || p.kind === 'refund').reduce((t, p) => t + num(p.amount), 0));
            B.set('Maintenance', m.ID, rec);
            B.add('MaintLog', { Time: B.t, Maint_Key: m.ID, Status: '', Note: (kind === 'deposit' ? 'عربون ' : 'تحصيل المتبقي ') + amount + (method === 'Wallet' ? ' (محفظة ' + d.walletName + ')' : ' (نقدي)'), User: B.ctx.user });
            return {};
        },

        // ================================================================ optional features (Settings › Features)
        // ---------------- manager approval PIN
        async setApprovalPin(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const pin = String(d.pin || '');
            if (!/^\d{4,8}$/.test(pin)) return fail('الرمز من 4 إلى 8 أرقام');
            if (/^(\d)\1+$/.test(pin) || '01234567890'.includes(pin) || '98765432109'.includes(pin)) return fail('اختر رمزاً أصعب من الأرقام المكررة أو المتتالية');
            const email = 'pin-' + randomToken(10) + USER_DOMAIN;
            const sa = await secondaryAuth('approval');
            await sa.createUserWithEmailAndPassword(email, pinPass(pin));
            await sa.signOut();
            B.set('Config', 'approval_email', { Key: 'approval_email', Value: email }, false);
            return {};
        },
        /** Manager approval for a check done on the screen (credit limit...). */
        async verifyApproval(d, B) {
            const reasons = [String(d.reason || 'عملية تحتاج موافقة المدير').slice(0, 200)];
            if (!d.approvalPin) return Object.assign(fail('يلزم موافقة المدير: ' + reasons[0]), { approval: true, reasons });
            const v = await verifyPin(d.approvalPin);
            if (!v.ok) return Object.assign(fail(v.error), { approval: true, reasons, badPin: true });
            B.audit('approval', { reason: reasons[0] });
            B.noAudit = true;
            return {};
        },

        // ---------------- HR: employees, attendance, advances, payroll
        saveEmployee(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const name = String(d.Name || '').trim();
            if (!name) return fail('اسم الموظف مطلوب');
            if (!d.ID && find('Employees', e => String(e.Name).trim() === name)) return fail('يوجد موظف بنفس الاسم');
            const id = d.ID || newId('EMP');
            const uname = String(d.Username || '').trim();
            if (uname && find('Employees', e => e.Username === uname && e.ID !== id)) return fail('هذا المستخدم مرتبط بموظف آخر');
            const rec = {
                ID: id, Name: name, Phone: String(d.Phone || ''), Job: String(d.Job || ''), Username: uname, Salary: round2(d.Salary),
                Commission_Pct: d.Commission_Pct === '' || d.Commission_Pct === undefined || d.Commission_Pct === null ? '' : num(d.Commission_Pct), Tech_Pct: num(d.Tech_Pct),
                Start_Date: String(d.Start_Date || '').slice(0, 10), Active: !(d.Active === false || d.Active === 'false'), Notes: String(d.Notes || '')
            };
            if (!d.ID) rec.Created = B.t;
            B.set('Employees', id, rec);
            return { id };
        },
        checkIn(d, B) {
            const day = todayKey(), key = B.ctx.user + '|' + day;
            const ex = find('Attendance', a => a.User === B.ctx.user && a.Day === day);
            if (ex && ex.In) return fail('تم تسجيل حضورك اليوم الساعة ' + new Date(ex.In).toTimeString().slice(0, 5));
            B.set('Attendance', key, B.stamp({ ID: key, Day: day, In: B.t, Out: '', Hours: 0, Status: 'present' }), false);
            return {};
        },
        checkOut(d, B) {
            const day = todayKey();
            const ex = find('Attendance', a => a.User === B.ctx.user && a.Day === day);
            if (!ex || !ex.In) return fail('سجّل الحضور أولاً');
            const hours = round2((Date.now() - new Date(ex.In).getTime()) / 3600000);
            B.set('Attendance', ex.ID, { User: ex.User, Out: B.t, Hours: hours });
            return { hours };
        },
        saveAttendance(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const user = String(d.user || '').trim(), day = String(d.day || '').slice(0, 10);
            if (!user || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail('حدد الموظف واليوم');
            const status = ['present', 'late', 'absent', 'leave'].includes(d.status) ? d.status : 'present';
            const at = hm => (/^\d{1,2}:\d{2}$/.test(String(hm || '')) ? new Date(day + 'T' + String(hm).padStart(5, '0') + ':00').toISOString() : '');
            const tin = ['present', 'late'].includes(status) ? at(d.in) : '', tout = ['present', 'late'].includes(status) ? at(d.out) : '';
            const hours = tin && tout ? Math.max(0, round2((new Date(tout) - new Date(tin)) / 3600000)) : 0;
            const key = user + '|' + day;
            B.set('Attendance', key, { ID: key, Day: day, User: user, Store: d.store || B.ctx.store, In: tin, Out: tout, Hours: hours, Status: status, Note: String(d.note || ''), Edited_By: B.ctx.user, Edited_At: B.t });
            return {};
        },
        addEmpTx(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const e = byKey('Employees', 'ID', d.empId);
            if (!e) return fail('اختر الموظف');
            const type = ['advance', 'bonus', 'deduction'].includes(d.type) ? d.type : '';
            if (!type) return fail('نوع الحركة غير معروف');
            const amount = round2(d.amount);
            if (amount <= 0) return fail('أدخل المبلغ');
            const month = /^\d{4}-\d{2}$/.test(String(d.month || '')) ? String(d.month) : todayKey().slice(0, 7);
            const method = d.method === 'Wallet' ? 'Wallet' : 'Cash';
            if (type === 'advance') { const bad = payOut(B, method, d.walletName, amount, 'سلفة ' + e.Name, 'hr'); if (bad) return bad; }
            const id = newId('ET');
            B.set('EmpTx', id, B.stamp({
                ID: id, Date: B.t, Emp_ID: e.ID, Emp_Name: e.Name, Type: type, Amount: amount, Month: month,
                Method: type === 'advance' ? method : '', Wallet_Name: type === 'advance' && method === 'Wallet' ? String(d.walletName) : '', Note: String(d.note || '')
            }), false);
            return { id };
        },
        paySalary(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const e = byKey('Employees', 'ID', d.empId);
            if (!e) return fail('الموظف غير موجود');
            const month = String(d.month || '');
            if (!/^\d{4}-\d{2}$/.test(month)) return fail('حدد الشهر');
            if (find('Payslips', p => p.Emp_ID === e.ID && p.Month === month && !p.Reversed)) return fail('تم صرف راتب ' + e.Name + ' عن شهر ' + month + ' من قبل');
            const base = round2(d.base), commission = round2(d.commission), bonus = round2(d.bonus), deductions = round2(d.deductions);
            if ([base, commission, bonus, deductions].some(v => v < 0)) return fail('القيم لا تكون سالبة');
            const gross = round2(base + commission + bonus - deductions);
            if (gross < 0) return fail('الخصومات أكبر من المستحق');
            const adv = round2(Math.min(Math.max(0, num(d.advances)), Math.max(0, advancesOf(e.ID)), gross));
            const net = round2(gross - adv);
            const method = d.method === 'Wallet' ? 'Wallet' : 'Cash';
            if (net > 0) { const bad = payOut(B, method, d.walletName, net, 'راتب ' + e.Name + ' ' + month, 'hr'); if (bad) return bad; }
            const id = newId('PS');
            B.set('Payslips', id, B.stamp({
                ID: id, Date: B.t, Month: month, Emp_ID: e.ID, Emp_Name: e.Name, Base: base, Commission: commission, Bonus: bonus, Deductions: deductions,
                Gross: gross, Advances: adv, Net: net, Method: method, Wallet_Name: method === 'Wallet' ? String(d.walletName || '') : '', Days: num(d.days), Note: String(d.note || '')
            }), false);
            return { id, net };
        },

        // ---------------- purchase orders
        savePO(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const s = byKey('Suppliers', 'ID', d.supplierId);
            if (!s) return fail('حدد المورد');
            const items = list(d.items).filter(i => num(i.qty) > 0).map(i => ({ code: String(i.code), name: String(i.name || ''), qty: num(i.qty), cost: round2(i.cost), received: 0 }));
            if (!items.length) return fail('أضف صنفاً واحداً على الأقل');
            const ex = d.id ? byKey('PurchaseOrders', 'ID', d.id) : null;
            if (d.id && !ex) return fail('أمر الشراء غير موجود');
            if (ex && ex.Status !== 'مسودة') return fail('لا يمكن تعديل أمر شراء بعد تأكيده');
            const id = ex ? ex.ID : newId('PO');
            const rec = { Supplier_ID: s.ID, Supplier_Name: s.Name, Items_JSON: JSON.stringify(items), Total: round2(items.reduce((t, i) => t + i.qty * i.cost, 0)), Expected_Date: String(d.expected || '').slice(0, 10), Note: String(d.note || '') };
            if (!ex) Object.assign(rec, B.stamp({ ID: id, Date: B.t, Status: 'مسودة' }));
            if (d.confirm) Object.assign(rec, { Status: 'مؤكد', Confirmed_At: B.t, Confirmed_By: B.ctx.user });
            B.set('PurchaseOrders', id, rec);
            return { id };
        },
        setPOStatus(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const po = byKey('PurchaseOrders', 'ID', d.id);
            if (!po) return fail('أمر الشراء غير موجود');
            if (d.status === 'مؤكد') {
                if (po.Status !== 'مسودة') return fail('أمر الشراء ليس مسودة');
                B.set('PurchaseOrders', po.ID, { Status: 'مؤكد', Confirmed_At: B.t, Confirmed_By: B.ctx.user });
            } else if (d.status === 'ملغي') {
                if (['مستلم', 'ملغي', 'مغلق'].includes(po.Status)) return fail('أمر الشراء ' + po.Status);
                const anyIn = list(po.Items_JSON).some(i => num(i.received) > 0);
                B.set('PurchaseOrders', po.ID, { Status: anyIn ? 'مغلق' : 'ملغي', Cancel_Reason: String(d.reason || ''), Cancelled_At: B.t, Cancelled_By: B.ctx.user });
            } else return fail('حالة غير معروفة');
            return {};
        },
        receivePO(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const po = byKey('PurchaseOrders', 'ID', d.id);
            if (!po) return fail('أمر الشراء غير موجود');
            if (!['مؤكد', 'استلام جزئي'].includes(po.Status)) return fail('أكّد أمر الشراء أولاً');
            const lines = list(po.Items_JSON);
            const take = list(d.items).filter(i => num(i.qty) > 0);
            if (!take.length) return fail('حدد الكميات المستلمة');
            const items = [];
            for (const t of take) {
                const l = lines.find(x => String(x.code) === String(t.code));
                if (!l) return fail('الصنف ' + t.code + ' ليس في أمر الشراء');
                const left = round2(num(l.qty) - num(l.received));
                if (num(t.qty) > left + 0.0001) return fail('الكمية المستلمة من ' + (l.name || l.code) + ' أكبر من المتبقي (' + left + ')');
                l.received = round2(num(l.received) + num(t.qty));
                const it = { code: l.code, name: l.name, qty: num(t.qty), cost: t.cost !== undefined && t.cost !== '' ? round2(t.cost) : num(l.cost) };
                if (t.serials && list(t.serials).length) it.serials = list(t.serials);
                items.push(it);
            }
            const res = ACTIONS.savePurchaseInvoice({ supplierId: po.Supplier_ID, items, paymentType: d.paymentType, paid: d.paid, vat: d.vat, note: 'استلام أمر الشراء ' + (po.Doc_No || po.ID) + (d.note ? ' — ' + d.note : '') }, B, c);
            if (res.success === false) return res;
            const done = lines.every(x => num(x.received) >= num(x.qty));
            B.set('PurchaseOrders', po.ID, { Items_JSON: JSON.stringify(lines), Status: done ? 'مستلم' : 'استلام جزئي', Purchase_IDs: FV.arrayUnion(res.id), Last_Receipt: B.t });
            return { id: po.ID, purchaseId: res.id };
        },

        // ---------------- product variants
        createVariants(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const parent = String(d.parent || '').trim();
            if (!parent) return fail('اسم المنتج الأساسي مطلوب');
            const rows = list(d.rows).filter(r => String(r.code || '').trim() && String(r.attrs || '').trim());
            if (!rows.length) return fail('لا توجد متغيرات لإنشائها');
            if (rows.length > 200) return fail('الحد الأقصى 200 متغير في المرة الواحدة');
            const seen = new Set();
            for (const r of rows) {
                const code = String(r.code).trim();
                if (seen.has(code)) return fail('الكود ' + code + ' مكرر');
                seen.add(code);
                if (byKey('Inventory', 'Code', code)) return fail('الكود ' + code + ' مستخدم لمنتج آخر');
            }
            rows.forEach(r => {
                const code = String(r.code).trim(), attrs = String(r.attrs).trim();
                B.set('Inventory', code, {
                    Code: code, Product_Name: parent + ' — ' + attrs, Category: d.category || 'صنف عام', Cost_Price: num(r.cost), Selling_Price: num(r.price),
                    Wholesale_Price: num(r.wholesale), Stock: 0, Min_Stock: num(d.minStock), Parent: parent, Attrs: attrs, Created: B.t
                }, false);
            });
            return { count: rows.length };
        },

        // ---------------- promotions & coupons
        savePromotion(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const name = String(d.Name || '').trim();
            if (!name) return fail('اسم العرض مطلوب');
            const type = Pricing.PROMO_TYPES[d.Type] ? d.Type : '';
            if (!type) return fail('اختر نوع العرض');
            if (type === 'pct' && !(num(d.Pct) > 0 && num(d.Pct) <= 100)) return fail('نسبة الخصم من 1 إلى 100');
            if (type === 'bxgy' && !(num(d.Min_Qty) >= 1 && num(d.Free_Qty) >= 1)) return fail('حدد كمية الشراء والكمية المخفضة');
            if (type === 'bxgy' && !(num(d.Pct) > 0 && num(d.Pct) <= 100)) return fail('نسبة الخصم على الكمية المخفضة من 1 إلى 100 (100 = مجاناً)');
            if (type === 'order' && !(num(d.Pct) > 0 || num(d.Amount) > 0)) return fail('حدد نسبة أو مبلغ الخصم');
            if (d.Start && d.End && String(d.End) < String(d.Start)) return fail('تاريخ النهاية قبل البداية');
            const id = d.ID || newId('PRM');
            B.set('Promotions', id, {
                ID: id, Name: name, Type: type, Code: type === 'order' ? '' : String(d.Code || '').trim(), Category: type === 'order' ? '' : String(d.Category || ''),
                Min_Qty: num(d.Min_Qty), Free_Qty: num(d.Free_Qty), Pct: num(d.Pct), Amount: num(d.Amount), Min_Total: num(d.Min_Total),
                Start: String(d.Start || '').slice(0, 10), End: String(d.End || '').slice(0, 10), Active: !(d.Active === false || d.Active === 'false'), Updated: B.t
            });
            return { id };
        },
        saveCoupon(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const code = String(d.Code || '').trim().toUpperCase();
            if (!/^[A-Z0-9_-]{3,24}$/.test(code)) return fail('الكود من 3 إلى 24 حرفاً لاتينياً أو رقماً');
            const ex = byKey('Coupons', 'Code', code);
            if (ex && d.isNew) return fail('الكود مستخدم من قبل');
            const type = d.Type === 'pct' ? 'pct' : 'amount', value = num(d.Value);
            if (value <= 0 || (type === 'pct' && value > 100)) return fail('قيمة الخصم غير صحيحة');
            const rec = { Code: code, Type: type, Value: value, Max_Disc: num(d.Max_Disc), Min_Total: num(d.Min_Total), Max_Uses: Math.max(0, Math.floor(num(d.Max_Uses))), Expiry: String(d.Expiry || '').slice(0, 10), Active: !(d.Active === false || d.Active === 'false'), Note: String(d.Note || '') };
            if (!ex) Object.assign(rec, { Used: 0, Created: B.t });
            B.set('Coupons', code, rec);
            return { code };
        },
        adjustPoints(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const name = String(d.customer || '').trim();
            const pts = Math.round(num(d.points));
            if (!name || name === 'عميل نقدي') return fail('حدد العميل');
            if (!pts) return fail('أدخل عدد النقاط (موجب للإضافة وسالب للخصم)');
            B.add('Loyalty', B.stamp({ ID: newId('LP'), Date: B.t, Customer: name, Points: pts, Type: 'adjust', Ref: '', Note: String(d.note || 'تسوية يدوية') }));
            return {};
        },

        // ---------------- installment file: customer & guarantor, documents, late fees, reminders
        updateContractInfo(d, B) {
            const ct = byKey('Installments', 'ID', d.id);
            if (!ct) return fail('العقد غير موجود');
            const f = k => String(d[k] === undefined ? '' : d[k]).trim();
            B.set('Installments', ct.ID, { Phone: f('Phone'), National_ID: f('National_ID'), Address: f('Address'), Job: f('Job'), Guarantor_Name: f('Guarantor_Name'), Guarantor_Phone: f('Guarantor_Phone'), Guarantor_ID: f('Guarantor_ID'), Guarantor_Address: f('Guarantor_Address'), Notes: f('Notes') });
            return {};
        },
        addAttachment(d, B) {
            const ref = String(d.refId || '').trim();
            if (!ref) return fail('المستند غير محدد');
            const data = String(d.data || '');
            if (!/^data:image\/(jpeg|png|webp);base64,/.test(data)) return fail('المرفق يجب أن يكون صورة');
            if (data.length > 900000) return fail('الصورة كبيرة جداً بعد الضغط');
            const id = newId('ATT');
            B.set('Attachments', id, B.stamp({ ID: id, Date: B.t, Ref_Type: String(d.refType || ''), Ref_ID: ref, Name: String(d.name || 'صورة').slice(0, 80), Data: data }), false);
            return { id };
        },
        applyLateFees(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const fee = num(fopt('inst_plus', 'late_fee', 0)), pct = fopt('inst_plus', 'late_type', 'fixed') === 'pct', grace = Math.max(0, num(fopt('inst_plus', 'grace_days', 3)));
            if (fee <= 0) return fail('حدد قيمة غرامة التأخير من إعدادات الخاصية');
            const today = todayKey(), ids = d.ids ? list(d.ids).map(String) : null;
            let count = 0, total = 0;
            cache.Installments.filter(ct => !ct.Voided && (!ids || ids.includes(String(ct.ID)))).forEach(ct => {
                const sched = list(ct.Schedule);
                let add = 0;
                sched.forEach(s => {
                    if (s.penalty || s.status === 'Paid' || s.feeApplied || !s.dueDate) return;
                    if (addDays(s.dueDate, grace) >= today) return;
                    const f = round2(pct ? (num(s.amount) - num(s.paidAmount)) * fee / 100 : fee);
                    if (f <= 0) return;
                    s.feeApplied = today; add = round2(add + f);
                });
                if (!add) return;
                sched.push({ dueDate: today, amount: add, status: 'Pending', penalty: true, auto: true });
                B.set('Installments', ct.ID, { Schedule: JSON.stringify(sched), Total: FV.increment(add) });
                count++; total = round2(total + add);
            });
            if (!count) return fail('لا توجد أقساط متأخرة تستحق غرامة');
            return { count, total };
        },
        markReminded(d, B) {
            const ct = byKey('Installments', 'ID', d.id);
            if (!ct) return fail('العقد غير موجود');
            B.set('Installments', ct.ID, { Last_Reminder: B.t, Reminders: FV.increment(1) });
            return {};
        },

        // ---------------- banks & cheques
        saveBankAccount(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const name = String(d.Name || '').trim();
            if (!name) return fail('اسم الحساب البنكي مطلوب');
            const ex = byKey('BankAccounts', 'Name', name);
            if (d.isNew && ex) return fail('يوجد حساب بنكي بنفس الاسم');
            const rec = { Name: name, Bank: String(d.Bank || ''), Number: String(d.Number || ''), IBAN: String(d.IBAN || ''), Active: !(d.Active === false || d.Active === 'false'), Notes: String(d.Notes || '') };
            if (!ex) Object.assign(rec, { Opening: round2(d.Opening), Created: B.t });
            B.set('BankAccounts', name, rec);
            return {};
        },
        bankTransaction(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const bank = byKey('BankAccounts', 'Name', d.bank);
            if (!bank) return fail('اختر الحساب البنكي');
            const type = BANK_TYPES[d.type] && !['cheque_in', 'cheque_out', 'asset'].includes(d.type) ? d.type : '';
            if (!type) return fail('نوع الحركة غير معروف');
            const amount = round2(d.amount);
            if (amount <= 0) return fail('أدخل المبلغ');
            const date = String(d.date || todayKey()).slice(0, 10);
            const lk = lockedFail(date); if (lk) return lk;
            const incoming = ['deposit', 'interest', 'owner_in', 'customer'].includes(type);
            if (!incoming && amount > bankBalance(bank.Name) + 0.001 && !d.force) return Object.assign(fail('رصيد الحساب البنكي ' + bankBalance(bank.Name) + ' لا يكفي'), { balance: true });
            const id = newId('BT');
            const rec = { ID: id, Date: date === todayKey() ? B.t : date + 'T12:00:00', Bank: bank.Name, Type: type, Amount: amount, Note: String(d.note || ''), Reconciled: false, Method: '', Wallet_Name: '' };
            const method = d.method === 'Wallet' ? 'Wallet' : 'Cash';
            if (type === 'deposit' || type === 'withdraw') {
                const bad = type === 'deposit' ? payOut(B, method, d.walletName, amount, 'إيداع بالبنك ' + bank.Name, 'bank') : payIn(B, method, d.walletName, amount, 'سحب من البنك ' + bank.Name, 'bank');
                if (bad) return bad;
                rec.Method = method; rec.Wallet_Name = method === 'Wallet' ? String(d.walletName) : '';
            }
            if (type === 'supplier') {
                const s = byKey('Suppliers', 'ID', d.supplierId);
                if (!s) return fail('حدد المورد');
                B.inc('Suppliers', s.ID, 'Balance', -amount);
                Object.assign(rec, { Supplier_ID: s.ID, Supplier_Name: s.Name });
            }
            if (type === 'customer') {
                const name = String(d.customer || '').trim();
                if (!name || name === 'عميل نقدي') return fail('حدد العميل');
                rec.Customer = name;
                // staff devices do not download bank movements: keep the customer's own total of bank receipts
                B.inc('Customers', name, 'Bank_Paid', amount, { Name: name });
            }
            B.set('BankTx', id, B.stamp(rec), false);
            return { id };
        },
        reconcileBank(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const bank = byKey('BankAccounts', 'Name', d.bank);
            if (!bank) return fail('اختر الحساب البنكي');
            const mark = new Set(list(d.ids).map(String));
            cache.BankTx.filter(t => t.Bank === bank.Name).forEach(t => {
                const on = mark.has(String(t.ID));
                if (on !== !!t.Reconciled) B.set('BankTx', t.ID, { Reconciled: on, Recon_Date: on ? B.t : '' });
            });
            B.set('BankAccounts', bank.Name, { Last_Statement: round2(d.statement), Last_Statement_Date: String(d.date || todayKey()).slice(0, 10), Last_Recon: B.t, Last_Recon_By: B.ctx.user });
            return {};
        },
        saveCheque(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const dir = d.dir === 'out' ? 'out' : 'in';
            const amount = round2(d.amount);
            if (amount <= 0) return fail('أدخل مبلغ الشيك');
            const no = String(d.number || '').trim();
            if (!no) return fail('رقم الشيك مطلوب');
            const due = String(d.due || '').slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return fail('تاريخ الاستحقاق مطلوب');
            const id = newId('CHQ');
            const rec = { ID: id, Date: B.t, Dir: dir, Number: no, Amount: amount, Due_Date: due, Drawee: String(d.drawee || '').trim(), Status: 'معلق', Note: String(d.note || '') };
            if (dir === 'in') {
                const name = String(d.customer || '').trim();
                if (!name || name === 'عميل نقدي') return fail('حدد العميل');
                rec.Customer = name;
            } else {
                const s = byKey('Suppliers', 'ID', d.supplierId);
                if (!s) return fail('حدد المورد');
                const bank = byKey('BankAccounts', 'Name', d.bank);
                if (!bank) return fail('حدد الحساب البنكي المسحوب عليه الشيك');
                Object.assign(rec, { Supplier_ID: s.ID, Supplier_Name: s.Name, Bank: bank.Name });
            }
            const dup = find('Cheques', x => x.Dir === dir && String(x.Number) === no && !['مرفوض', 'ملغي'].includes(x.Status) && (dir === 'out' ? x.Bank === rec.Bank : x.Drawee === rec.Drawee));
            if (dup) return fail('الشيك رقم ' + no + ' مسجل من قبل');
            if (dir === 'out') B.inc('Suppliers', rec.Supplier_ID, 'Balance', -amount);
            B.set('Cheques', id, B.stamp(rec), false);
            return { id };
        },
        setChequeStatus(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const q = byKey('Cheques', 'ID', d.id);
            if (!q) return fail('الشيك غير موجود');
            if (q.Status !== 'معلق') return fail('حالة الشيك «' + q.Status + '» ولا يمكن تغييرها');
            if (d.status === 'محصل' || d.status === 'مصروف') {
                const bankName = q.Dir === 'in' ? d.bank : q.Bank;
                const bank = byKey('BankAccounts', 'Name', bankName);
                if (!bank) return fail('اختر الحساب البنكي');
                const tid = newId('BT');
                B.set('BankTx', tid, B.stamp({ ID: tid, Date: B.t, Bank: bank.Name, Type: q.Dir === 'in' ? 'cheque_in' : 'cheque_out', Amount: num(q.Amount), Note: (q.Dir === 'in' ? 'تحصيل شيك ' : 'صرف شيك ') + q.Number + ' — ' + (q.Customer || q.Supplier_Name || ''), Ref: q.ID, Reconciled: false }), false);
                B.set('Cheques', q.ID, { Status: q.Dir === 'in' ? 'محصل' : 'مصروف', Status_Date: B.t, Deposit_Bank: bank.Name });
            } else if (d.status === 'مرفوض' || d.status === 'ملغي') {
                if (q.Dir === 'out') B.inc('Suppliers', q.Supplier_ID, 'Balance', num(q.Amount));
                B.set('Cheques', q.ID, { Status: d.status, Status_Date: B.t, Status_Note: String(d.note || '') });
            } else return fail('حالة غير معروفة');
            return {};
        },

        // ---------------- fiscal year closing
        closeYear(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const year = String(d.year || '');
            if (!/^\d{4}$/.test(year)) return fail('حدد السنة');
            if (year >= todayKey().slice(0, 4)) return fail('لا يمكن إقفال سنة لم تنتهِ بعد');
            if (find('JournalEntries', j => String(j.Closing) === year && !j.Reversed && !j.Reversal_Of)) return fail('تم إقفال سنة ' + year + ' من قبل');
            const end = year + '-12-31';
            if (lockDate() && lockDate() >= end) return fail('الفترة مقفلة حتى ' + lockDate() + ': افتح القفل قبل الإقفال');
            const lines = list(d.lines).map(l => ({ account: String(l.account), debit: round2(l.debit), credit: round2(l.credit), note: '' })).filter(l => l.debit || l.credit);
            if (!lines.length) return fail('لا توجد أرصدة إيرادات ومصروفات لإقفالها');
            for (const l of lines) {
                const a = accountOf(l.account);
                const type = a ? (a.type || a.Type) : '';
                if (!a) return fail('حساب غير معروف: ' + l.account);
                if (!['income', 'expense'].includes(type) && l.account !== '3900') return fail('قيد الإقفال يخص الإيرادات والمصروفات والأرباح المرحلة فقط');
                if (l.debit < 0 || l.credit < 0) return fail('مبالغ القيد لا تكون سالبة');
            }
            const dr = round2(lines.reduce((t, l) => t + l.debit, 0)), cr = round2(lines.reduce((t, l) => t + l.credit, 0));
            if (Math.abs(dr - cr) > 0.009) return fail('قيد الإقفال غير متوازن');
            const id = newId('JE');
            B.set('JournalEntries', id, B.stamp({ ID: id, Date: end + 'T23:59:00', Label: 'قيد إقفال السنة المالية ' + year, Ref: 'CLOSE-' + year, Lines_JSON: JSON.stringify(lines), Total: dr, Closing: year }), false);
            if (d.lock !== false) B.set('Config', 'lock_date', { Key: 'lock_date', Value: end }, false);
            return { id };
        },
        reopenYear(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const year = String(d.year || '');
            const je = find('JournalEntries', j => String(j.Closing) === year && !j.Reversed && !j.Reversal_Of);
            if (!je) return fail('لا يوجد قيد إقفال قائم لسنة ' + year);
            if (find('JournalEntries', j => j.Closing && String(j.Closing) > year && !j.Reversed && !j.Reversal_Of)) return fail('ألغِ إقفال السنوات التالية أولاً');
            const lines = list(je.Lines_JSON).map(l => ({ account: l.account, debit: num(l.credit), credit: num(l.debit), note: '' }));
            const id = newId('JE');
            B.set('JournalEntries', id, B.stamp({ ID: id, Date: year + '-12-31T23:59:30', Label: 'إلغاء إقفال السنة المالية ' + year, Ref: 'REOPEN-' + year, Lines_JSON: JSON.stringify(lines), Total: num(je.Total), Closing: year, Reversal_Of: je.ID }), false);
            B.set('JournalEntries', je.ID, { Reversed: true, Reversed_By: B.ctx.user, Reversed_At: B.t });
            const prev = find('JournalEntries', j => String(j.Closing) === String(Number(year) - 1) && !j.Reversed && !j.Reversal_Of);
            if (lockDate() >= year + '-12-31') B.set('Config', 'lock_date', { Key: 'lock_date', Value: prev ? (Number(year) - 1) + '-12-31' : '' }, false);
            return { id };
        },

        // ---------------- fixed assets
        saveAsset(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const name = String(d.Name || '').trim();
            if (!name) return fail('اسم الأصل مطلوب');
            const cost = round2(d.Cost), salvage = round2(d.Salvage), life = Math.round(num(d.Life_Months));
            if (cost <= 0) return fail('أدخل تكلفة الأصل');
            if (salvage < 0 || salvage >= cost) return fail('قيمة الخردة يجب أن تكون أقل من التكلفة');
            if (life < 1 || life > 600) return fail('العمر الإنتاجي بالشهور من 1 إلى 600');
            const date = String(d.Date || todayKey()).slice(0, 10);
            const lk = lockedFail(date); if (lk) return lk;
            const method = ['Cash', 'Wallet', 'Bank', 'Credit', 'Owner'].includes(d.Pay_Method) ? d.Pay_Method : 'Cash';
            const id = newId('FA');
            const rec = { ID: id, Name: name, Category: String(d.Category || ''), Date: date + 'T12:00:00', Cost: cost, Salvage: salvage, Life_Months: life, Pay_Method: method, Wallet_Name: method === 'Wallet' ? String(d.Wallet_Name || '') : '', Bank: method === 'Bank' ? String(d.Bank || '') : '', Status: 'active', Notes: String(d.Notes || '') };
            if (method === 'Cash' || method === 'Wallet') { const bad = payOut(B, method, d.Wallet_Name, cost, 'شراء أصل: ' + name, 'asset'); if (bad) return bad; }
            if (method === 'Bank') {
                const bank = byKey('BankAccounts', 'Name', d.Bank);
                if (!bank) return fail('اختر الحساب البنكي');
                const tid = newId('BT');
                B.set('BankTx', tid, B.stamp({ ID: tid, Date: rec.Date, Bank: bank.Name, Type: 'asset', Amount: cost, Note: 'شراء أصل: ' + name, Ref: id, Reconciled: false }), false);
            }
            B.set('Assets', id, B.stamp(rec), false);
            return { id };
        },
        disposeAsset(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const a = byKey('Assets', 'ID', d.id);
            if (!a) return fail('الأصل غير موجود');
            if (a.Status === 'disposed') return fail('تم استبعاد الأصل من قبل');
            const amount = round2(d.amount);
            if (amount < 0) return fail('مبلغ البيع غير صحيح');
            const date = String(d.date || todayKey()).slice(0, 10);
            if (date < String(a.Date).slice(0, 10)) return fail('تاريخ الاستبعاد قبل تاريخ الشراء');
            const lk = lockedFail(date); if (lk) return lk;
            const method = d.method === 'Wallet' ? 'Wallet' : 'Cash';
            if (amount > 0) { const bad = payIn(B, method, d.walletName, amount, 'بيع أصل: ' + a.Name, 'asset'); if (bad) return bad; }
            B.set('Assets', a.ID, { Status: 'disposed', Disposed_Date: date + 'T12:00:00', Disposal_Amount: amount, Disposal_Method: method, Disposal_Wallet: method === 'Wallet' ? String(d.walletName || '') : '', Disposal_Note: String(d.note || '') });
            return {};
        },

        // ---------------- public online catalog (names, prices and availability only)
        /** Administrator: follow up a product a customer asked for from the public catalog. */
        setCatalogRequest(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const r = byKey('CatalogRequests', 'ID', d.id);
            if (!r) return fail('الطلب غير موجود');
            const rec = { Updated_At: B.t, Updated_By: B.ctx.user };
            if (d.status !== undefined) { if (!CATALOG_REQ_STATUSES.includes(d.status)) return fail('حالة غير معروفة'); rec.Status = d.status; }
            if (d.adminNote !== undefined) rec.Admin_Note = String(d.adminNote || '').slice(0, 300);
            if (d.toShortage) {
                if (r.Shortage_ID) return fail('الطلب محوَّل للنواقص بالفعل');
                const sid = newId('N');
                B.set('Shortages', sid, B.stamp({ ID: sid, Date: B.t, Status: SHORT_OPEN, Item: String(r.Item || ''), Code: '', Qty: Math.max(1, num(r.Qty) || 1), Customer: String(r.Name || ''), Phone: String(r.Phone || ''), Note: 'من الكتالوج' + (r.Note ? ': ' + r.Note : '') }));
                Object.assign(rec, { Shortage_ID: sid, Status: 'حُوّل للنواقص' });
            }
            B.set('CatalogRequests', r.ID, rec);
            return {};
        },
        publishCatalog(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const items = list(d.items).slice(0, 6000).map(i => ({ n: String(i.n || '').slice(0, 120), p: d.noPrice ? 0 : round2(i.p), c: String(i.c || '').slice(0, 60), a: !!i.a, g: String(i.g || '').slice(0, 80) })).filter(i => i.n);
            const per = 1200, pages = Math.max(1, Math.ceil(items.length / per));
            for (let k = 0; k < pages; k++) B.set('Catalog', 'p' + k, { Page: k, Items: items.slice(k * per, (k + 1) * per) }, false);
            B.set('Catalog', 'main', { Shop: String(cfgValue('shop_name') || '2M'), Phone: String(d.phone || ''), Note: String(d.note || '').slice(0, 300), NoPrice: !!d.noPrice, Requests: !!d.requests, Address: String(d.address || '').slice(0, 160), Hours: String(d.hours || '').slice(0, 120), Updated: B.t, Pages: pages, Count: items.length }, false);
            B.noAudit = true;
            B.audit('publishCatalog', { count: items.length, pages });
            return { count: items.length, pages };
        },

        // ---------------- users (admin)
        async addUser(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const username = String(d.username || '').trim();
            if (!username) return fail('اسم المستخدم مطلوب');
            if (String(d.password || '').length < 6) return fail('كلمة المرور 6 أحرف على الأقل');
            if (find('Users', u => String(u.Username_Key || u.Username || '').toLowerCase() === username.toLowerCase())) return fail('اسم المستخدم مسجل بالفعل');
            const sa = await secondaryAuth('user-admin');
            const cred = await sa.createUserWithEmailAndPassword(emailFor(username), d.password);
            const uid = cred.user.uid;
            await sa.signOut();
            const urec = { Username: username, Username_Key: username.toLowerCase(), Role: d.role === 'admin' ? 'admin' : 'worker', Store: d.store || MAIN_STORE, Active: true, Created: B.t };
            if (d.perms && typeof d.perms === 'object') urec.Perms = permsRec(d.perms);
            B.set('Users', uid, urec, false);
            return { uid };
        },
        async updateUser(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const u = find('Users', x => String(x.Username) === String(d.username));
            if (!u) return fail('المستخدم غير موجود');
            const self = u._id === c.uid;
            if (self && (d.active === false || d.role !== 'admin')) return fail('لا يمكنك إيقاف حسابك أو إلغاء صلاحية المدير عن نفسك');
            if (d.password) {
                if (!self) return fail('لا يمكن تغيير كلمة مرور مستخدم آخر من هنا. يغيّرها المستخدم بنفسه من قائمته، أو أوقف الحساب وأنشئ حساباً جديداً');
                await auth.currentUser.updatePassword(d.password);
            }
            const urec = { Role: d.role === 'admin' ? 'admin' : 'worker', Store: d.store || MAIN_STORE, Active: d.active !== false };
            if (d.perms && typeof d.perms === 'object') urec.Perms = permsRec(d.perms);
            B.set('Users', u._id, urec);
            return {};
        },
        async changePassword(d) {
            const u = auth.currentUser;
            if (!u) return fail('سجّل الدخول أولاً');
            if (String(d.next || '').length < 6) return fail('كلمة المرور الجديدة 6 أحرف على الأقل');
            const cred = firebase.auth.EmailAuthProvider.credential(u.email, d.current || '');
            await u.reauthenticateWithCredential(cred);
            await u.updatePassword(d.next);
            return {};
        }
    };

    /** Run a business operation. ctx: { user, store, uid, isAdmin }. */
    // ------------------------------------------------------------------ sequential numbering
    const NUMBER_AFTER = { processSale: { table: 'Sales', res: 'invoiceId' }, processReturn: { table: 'Returns', res: 'id' }, savePurchaseInvoice: { table: 'Purchases', res: 'id' }, returnPurchase: { table: 'PurchaseReturns', res: 'id' }, saveJournalEntry: { table: 'JournalEntries', res: 'id' }, reverseJournalEntry: { table: 'JournalEntries', res: 'id' }, receiveCustomerPayment: { table: 'CustPayments', res: 'id' },
        savePO: { table: 'PurchaseOrders', res: 'id' }, receivePO: { table: 'Purchases', res: 'purchaseId' }, closeYear: { table: 'JournalEntries', res: 'id' }, reopenYear: { table: 'JournalEntries', res: 'id' } };
    /** Give a document the next number of its series (transaction: gap-free, safe across devices). */
    async function assignNumber(table, id) {
        const cfg = NUMBERED[table];
        const ref = db.collection(table).doc(docId(id));
        return db.runTransaction(async tx => {
            const doc = await tx.get(ref);
            if (!doc.exists) return '';
            const r = doc.data();
            if (r.Doc_No) return r.Doc_No;
            const year = String(r.Date || nowIso()).slice(0, 4);
            const cref = db.collection('Counters').doc(cfg.prefix + '-' + year);
            const c = await tx.get(cref);
            const next = (c.exists ? num(c.data().Last) : 0) + 1;
            const no = cfg.prefix + '-' + year + '-' + String(next).padStart(5, '0');
            tx.set(cref, { Series: cfg.prefix, Year: year, Last: next });
            tx.update(ref, { Doc_No: no });
            return no;
        });
    }
    let numbering = false;
    /** Number documents saved offline (or before numbering existed), oldest first. */
    async function numberPending() {
        if (numbering || !navigator.onLine || !auth || !auth.currentUser) return;
        numbering = true;
        try {
            for (const table of Object.keys(NUMBERED)) {
                const key = NUMBERED[table].key;
                const todo = cache[table].filter(r => !r.Doc_No && r[key]).sort((a, b) => String(a.Date).localeCompare(String(b.Date))).slice(0, 200);
                for (const r of todo) await assignNumber(table, r._id ? decodeURIComponent(r._id) : r[key]);
            }
        } catch (e) { /* retried on the next sync */ }
        finally { numbering = false; }
    }

    async function call(action, data, ctx) {
        init();
        const fn = ACTIONS[action];
        if (!fn) return fail('عملية غير معروفة: ' + action);
        if (!auth.currentUser) return fail('انتهت الجلسة، سجّل الدخول مرة أخرى');
        if (LEDGER_ACTIONS.includes(action)) { const lk = lockedFail(); if (lk) return lk; }
        const feat = FEATURE_OF[action];
        if (feat && !featOn(feat)) return fail('خاصية «' + (FEATURE_NAMES[feat] || feat) + '» غير مفعلة (الإعدادات › الخصائص)');
        if (PERM_OF[action]) { const deny = denyPerm(ctx, PERM_OF[action]); if (deny) return deny; }
        try {
            const B = new Batch(ctx);
            const res = (await fn(Object.assign({}, data), B, ctx)) || {};
            if (res.success === false) return res;
            let queued = false;
            if (B.n) { if (!B.noAudit) B.audit(action, data); queued = await B.commit(); }
            const nb = NUMBER_AFTER[action];
            if (nb && !queued && res[nb.res]) { try { res.docNo = await assignNumber(nb.table, res[nb.res]); } catch (e) { /* numbered later */ } }
            return Object.assign(res, { success: true, queued });
        } catch (e) {
            return fail(errMsg(e));
        }
    }

    // ------------------------------------------------------------------ backup / restore (JSON file)
    function exportData() {
        const tables = {};
        TABLES.forEach(t => { tables[t] = cache[t].map(r => Object.assign({ _id: r._id }, r)); });
        return { app: '2M ERP', format: 1, exported: nowIso(), projectId: (window.FIREBASE_CONFIG || {}).projectId, tables };
    }
    async function restoreData(obj, ctx) {
        if (!ctx.isAdmin) return fail('هذه العملية للمديرين فقط');
        if (!obj || !obj.tables) return fail('ملف النسخة غير صالح');
        let count = 0, batch = db.batch(), n = 0;
        try {
            for (const t of Object.keys(obj.tables)) {
                if (!TABLES.includes(t) || NO_RESTORE.includes(t)) continue;
                for (const r of obj.tables[t] || []) {
                    if (!r || typeof r !== 'object') continue;
                    const rec = Object.assign({}, r); const id = rec._id; delete rec._id;
                    batch.set(id ? db.collection(t).doc(String(id)) : db.collection(t).doc(), rec);
                    n++; count++;
                    if (n >= 400) { await batch.commit(); batch = db.batch(); n = 0; }
                }
            }
            batch.set(db.collection('Audit').doc(), { Time: nowIso(), User: ctx.user, Store: ctx.store, Action: 'restore', Details: 'استعادة ' + count + ' سجل من نسخة ' + (obj.exported || '') });
            await batch.commit();
            return { success: true, count };
        } catch (e) { return fail(errMsg(e)); }
    }

    /** Pictures attached to a document (kept apart: they are loaded when the document is opened). */
    async function listAttachments(refId) {
        init();
        try {
            const snap = await db.collection('Attachments').where('Ref_ID', '==', String(refId)).get();
            return snap.docs.map(d => Object.assign({ _id: d.id }, d.data())).sort((a, b) => String(a.Date).localeCompare(String(b.Date)));
        } catch (e) { return []; }
    }

    window.Server = {
        MAIN_STORE, TABLES, PERM_DEFAULTS, BANK_TYPES, CATALOG_REQ_STATUSES,
        init, onAuth, login, logout, currentSession, needsSetup, setupAdmin,
        startSync, stopSync, call, exportData, restoreData, errMsg, emailFor, listAttachments,
        onLateError: null,
        get ready() { return !!app; }
    };
})();
