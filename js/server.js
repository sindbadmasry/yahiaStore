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
        'CustPayments', 'CashAdjustments', 'JournalEntries', 'Accounts'];
    const ADMIN_TABLES = ['Audit'];
    const NO_RESTORE = ['Users', 'Audit', 'Counters'];
    /** Documents that get a sequential, gap-free number (per year) once they reach the server. */
    const NUMBERED = { Sales: { key: 'Invoice_ID', prefix: 'INV' }, Returns: { key: 'ID', prefix: 'RET' }, Purchases: { key: 'ID', prefix: 'PUR' }, PurchaseReturns: { key: 'ID', prefix: 'PRT' }, JournalEntries: { key: 'ID', prefix: 'JE' }, CustPayments: { key: 'ID', prefix: 'RCV' } };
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
                loaded: TABLES.every(t => meta.loaded[t] || !watched(t))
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
            ['password', 'Password', 'current', 'next'].forEach(k => { if (d[k] !== undefined) d[k] = '***'; });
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
        'saveNewInstallmentContract', 'closeShift', 'addMaintPart', 'removeMaintPart'];
    const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'];
    const accountOf = code => (window.COA ? COA.ACCOUNTS.find(a => a.code === String(code)) : null) || byKey('Accounts', 'Code', String(code));

    const SHORT_OPEN = 'مطلوب';
    const SHORT_STATUSES = ['مطلوب', 'تم الطلب', 'وصل', 'تم إبلاغ العميل', 'ملغي'];
    const ACTIONS = {
        // ---------------- sales
        processSale(d, B, c) {
            const co = d.checkoutDetails || {};
            const items = list(d.items).filter(i => num(i.qty) > 0);
            if (!items.length) return fail('السلة فارغة');
            const type = co.type || 'Cash';
            // discounts: per line (amount on the line) and on the whole invoice
            const gross = round2(items.reduce((t, i) => t + num(i.price) * num(i.qty), 0));
            const lineDisc = round2(items.reduce((t, i) => t + Math.max(0, num(i.disc)), 0));
            const invDisc = round2(Math.max(0, num(co.discount)));
            const discount = round2(lineDisc + invDisc);
            if (items.some(i => num(i.disc) > num(i.price) * num(i.qty))) return fail('خصم السطر أكبر من قيمته');
            if (discount > gross) return fail('الخصم أكبر من قيمة الفاتورة');
            const maxPct = num(cfgValue('max_discount_pct'));
            if (!c.isAdmin && maxPct > 0 && gross > 0 && discount / gross * 100 > maxPct + 0.001) return fail('الخصم يتجاوز الحد المسموح للموظف (' + maxPct + '%) — يلزم المدير');
            const total = round2(gross - discount);
            const customer = String(co.customer || '').trim() || 'عميل نقدي';
            if ((type === 'Credit' || type === 'Installment') && customer === 'عميل نقدي') return fail('اسم العميل إلزامي في البيع الآجل والتقسيط');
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
                if (num(i.disc) > 0) o.disc = round2(i.disc);
                if (i.serial) { o.serial = String(i.serial).trim(); o.warrantyMonths = num(i.warrantyMonths); }
                return o;
            });
            B.set('Sales', id, B.stamp({ Invoice_ID: id, Date: B.t, Customer: customer, Payment_Type: type, Total: total, Paid: paid, Wallet_Name: walletName, Contract_ID: contractId, Items_JSON: JSON.stringify(lines), Funds_Updated: upd, Gross: gross, Discount: discount, Invoice_Discount: invDisc, Payments_JSON: payments.length ? JSON.stringify(payments) : '', Negative_Stock: short.length ? short.map(x => x.code).join(',') : '', VAT: vatIn(total, vatRate()), VAT_Rate: vatRate() }), false);
            lines.forEach(it => {
                B.stock(it.code, -it.qty);
                if (it.serial) markSerialSold(B, it, id, customer);
            });
            B.customer(customer);
            return { invoiceId: id, contractId };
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
            return {};
        },
        processReturn(d, B) {
            const items = list(d.items).filter(i => num(i.qty) > 0);
            if (!items.length) return fail('لا توجد أصناف للمرتجع');
            const sale = d.invoiceId ? byKey('Sales', 'Invoice_ID', d.invoiceId) : null;
            if (d.invoiceId && !sale) return fail('الفاتورة الأصلية غير موجودة');
            if (sale && sale.Voided) return fail('الفاتورة ملغاة ولا يمكن الإرجاع منها');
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
                VAT: vatIn(total, sale ? num(sale.VAT_Rate) : vatRate()), VAT_Rate: sale ? num(sale.VAT_Rate) : vatRate()
            }), false);
            return { id, total };
        },

        // ---------------- inventory
        saveProduct(d, B) {
            const code = String(d.Code === undefined ? '' : d.Code).trim();
            if (!code || !d.Product_Name) return fail('الكود والاسم مطلوبان');
            const exists = byKey('Inventory', 'Code', code);
            const rec = {
                Code: code, Product_Name: String(d.Product_Name).trim(), Category: d.Category || 'صنف عام',
                Cost_Price: num(d.Cost_Price), Selling_Price: num(d.Selling_Price), Stock: num(d.Stock), Min_Stock: num(d.Min_Stock)
            };
            if (!exists) rec.Created = B.t;
            B.set('Inventory', code, rec);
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
            B.set('Maintenance', id, B.stamp({
                ID: id, Date: B.t, Client_Name: String(d.Client_Name).trim(), Phone_Number: d.Phone_Number || '', Phone_Type: d.Phone_Type,
                Issue: d.Issue, Expected_Cost: num(d.Expected_Cost), Status: 'تم الاستلام'
            }), false);
            B.add('MaintLog', { Time: B.t, Maint_Key: id, Status: 'تم الاستلام', Note: 'تم استلام الجهاز', User: B.ctx.user });
            B.customer(String(d.Client_Name).trim(), d.Phone_Number);
            return { id };
        },
        updateMaintenance(d, B) {
            const id = d.id || d.key;
            const m = byKey('Maintenance', 'ID', id);
            if (!m) return fail('طلب الصيانة غير موجود');
            const rec = {};
            // delivery: the repair is paid now (once), into the drawer or a wallet
            if (d.status && /تسليم|Delivered/i.test(d.status) && !m.Collected) {
                const amount = round2(d.collectAmount !== undefined && d.collectAmount !== '' ? d.collectAmount : (d.finalCost !== undefined && d.finalCost !== '' ? d.finalCost : (m.Final_Cost || m.Expected_Cost)));
                if (amount < 0) return fail('مبلغ التحصيل غير صحيح');
                const method = d.collectMethod === 'Wallet' ? 'Wallet' : 'Cash';
                if (amount > 0) {
                    const lk = lockedFail(); if (lk) return lk;
                    if (method === 'Wallet') { if (!d.walletName) return fail('حدد المحفظة'); B.wallet(d.walletName, IN, amount, 'صيانة ' + id, 'maintenance'); }
                    else B.cash(amount);
                }
                Object.assign(rec, { Collected: true, Paid_Amount: amount, Pay_Method: method, Wallet_Name: method === 'Wallet' ? d.walletName : '', Collected_Date: B.t, Collected_By: B.ctx.user, Collected_Store: B.ctx.store, VAT: vatIn(amount, vatRate()), VAT_Rate: vatRate() });
            }
            if (d.status) rec.Status = d.status;
            if (d.finalCost !== undefined && d.finalCost !== '') rec.Final_Cost = num(d.finalCost);
            if (d.technician !== undefined) rec.Technician = d.technician;
            if (d.serial !== undefined) rec.Serial = d.serial;
            if (d.status && /تسليم|Delivered/i.test(d.status)) rec.Delivered_Date = B.t;
            B.set('Maintenance', id, rec);
            B.add('MaintLog', { Time: B.t, Maint_Key: id, Status: d.status || '', Note: d.note || '', User: B.ctx.user });
            return {};
        },

        // ---------------- cash, expenses, wallets
        addExpense(d, B) {
            const amount = round2(d.amount);
            if (!d.description || amount <= 0) return fail('أدخل البيان والمبلغ');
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
        walletTransaction(d, B, c) {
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
            const override = !!d.override && c.isAdmin;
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
            B.set('Customers', name, { Name: name, Phone: d.phone || '', Notes: d.notes || '' });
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
            B.set('CustPayments', id, B.stamp({ ID: id, Date: B.t, Customer: name, Amount: amount, Method: method, Wallet_Name: method === 'Wallet' ? d.walletName : '', Note: d.note || '' }), false);
            if (method === 'Cash') B.cash(amount); else B.wallet(d.walletName, IN, amount, 'تحصيل من ' + name, 'customer');
            return { id };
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
        addMaintPart(d, B) {
            const m = byKey('Maintenance', 'ID', d.id);
            if (!m) return fail('طلب الصيانة غير موجود');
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
            const rest = parts.filter(x => x.key !== d.key);
            B.set('Maintenance', m.ID, { Parts_JSON: JSON.stringify(rest), Parts_Cost: round2(rest.reduce((t, x) => t + x.cost * x.qty, 0)) });
            B.stock(part.code, num(part.qty), part.store);
            B.add('MaintLog', { Time: B.t, Maint_Key: m.ID, Status: '', Note: 'إرجاع قطعة للمخزون: ' + part.name + ' × ' + part.qty, User: B.ctx.user });
            return {};
        },

        // ---------------- users (admin)
        async addUser(d, B, c) {
            const deny = isAdminOnly(c); if (deny) return deny;
            const username = String(d.username || '').trim();
            if (!username) return fail('اسم المستخدم مطلوب');
            if (String(d.password || '').length < 6) return fail('كلمة المرور 6 أحرف على الأقل');
            if (find('Users', u => String(u.Username_Key || u.Username || '').toLowerCase() === username.toLowerCase())) return fail('اسم المستخدم مسجل بالفعل');
            const sec = firebase.apps.find(a => a.name === 'user-admin') || firebase.initializeApp(window.FIREBASE_CONFIG, 'user-admin');
            const sa = sec.auth();
            if (emulator && !sa.__emu) { sa.useEmulator('http://' + emulator + ':9099', { disableWarnings: true }); sa.__emu = true; }
            await sa.setPersistence(firebase.auth.Auth.Persistence.NONE);
            const cred = await sa.createUserWithEmailAndPassword(emailFor(username), d.password);
            const uid = cred.user.uid;
            await sa.signOut();
            B.set('Users', uid, { Username: username, Username_Key: username.toLowerCase(), Role: d.role === 'admin' ? 'admin' : 'worker', Store: d.store || MAIN_STORE, Active: true, Created: B.t }, false);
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
            B.set('Users', u._id, { Role: d.role === 'admin' ? 'admin' : 'worker', Store: d.store || MAIN_STORE, Active: d.active !== false });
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
    const NUMBER_AFTER = { processSale: { table: 'Sales', res: 'invoiceId' }, processReturn: { table: 'Returns', res: 'id' }, savePurchaseInvoice: { table: 'Purchases', res: 'id' }, returnPurchase: { table: 'PurchaseReturns', res: 'id' }, saveJournalEntry: { table: 'JournalEntries', res: 'id' }, reverseJournalEntry: { table: 'JournalEntries', res: 'id' }, receiveCustomerPayment: { table: 'CustPayments', res: 'id' } };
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
        try {
            const B = new Batch(ctx);
            const res = (await fn(Object.assign({}, data), B, ctx)) || {};
            if (res.success === false) return res;
            let queued = false;
            if (B.n) { B.audit(action, data); queued = await B.commit(); }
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

    window.Server = {
        MAIN_STORE, TABLES,
        init, onAuth, login, logout, currentSession, needsSetup, setupAdmin,
        startSync, stopSync, call, exportData, restoreData, errMsg, emailFor,
        onLateError: null,
        get ready() { return !!app; }
    };
})();
