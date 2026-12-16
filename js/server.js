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
        'Config', 'BranchStock', 'Transfers', 'ProductExtras', 'MaintLog', 'WalletAccounts', 'WalletChecks'];
    const ADMIN_TABLES = ['Audit'];
    const NO_RESTORE = ['Users', 'Audit'];
    const USER_DOMAIN = '@users.2m-erp.app';

    let app = null, auth = null, db = null, FV = null, emulator = null;
    const cache = {};
    TABLES.forEach(t => { cache[t] = []; });
    const meta = { pending: {}, fromCache: {}, loaded: {} };
    let unsubs = [], onDataCb = null, emitTimer = null;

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
        cash(delta) { if (round2(delta)) this.inc('Settings', 'Shop_Cash', 'Value', round2(delta), { Key: 'Shop_Cash' }); }
        /** Automatic wallet movement created by another operation (Source keeps the journal from counting it twice). */
        wallet(name, type, amount, notes, source) {
            if (!name || !round2(amount)) return;
            this.add('Wallets', this.stamp({ ID: newId('W'), Date: this.t, Wallet_Name: name, Type: type, Amount: round2(amount), Profit_Margin: 0, Notes: notes || '', Source: source }));
        }
        stock(code, delta) {
            if (!round2(delta) || !byKey('Inventory', 'Code', code)) return;
            this.inc('Inventory', code, 'Stock', delta);
            this.branch(code, this.ctx.store, delta);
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
    const isAdminOnly = (c) => (c.isAdmin ? null : fail('هذه العملية للمديرين فقط'));

    const ACTIONS = {
        // ---------------- sales
        processSale(d, B) {
            const co = d.checkoutDetails || {};
            const items = list(d.items).filter(i => num(i.qty) > 0);
            if (!items.length) return fail('السلة فارغة');
            const type = co.type || 'Cash';
            const total = round2(d.total !== undefined ? d.total : items.reduce((s, i) => s + num(i.price) * num(i.qty), 0));
            const customer = String(co.customer || '').trim() || 'عميل نقدي';
            if ((type === 'Credit' || type === 'Installment') && customer === 'عميل نقدي') return fail('اسم العميل إلزامي في البيع الآجل والتقسيط');
            const id = newId('INV');
            const paid = (type === 'Cash' || type === 'Wallet') ? total : Math.min(total, round2(co.paid));
            const upd = co.updateCashOrWallet !== false;
            let walletName = '';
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
                const o = { code: String(i.code), name: i.name || '', price: num(i.price), qty: num(i.qty) };
                if (i.serial) { o.serial = String(i.serial).trim(); o.warrantyMonths = num(i.warrantyMonths); }
                return o;
            });
            B.set('Sales', id, B.stamp({ Invoice_ID: id, Date: B.t, Customer: customer, Payment_Type: type, Total: total, Paid: paid, Wallet_Name: walletName, Contract_ID: contractId, Items_JSON: JSON.stringify(lines) }), false);
            lines.forEach(it => {
                B.stock(it.code, -it.qty);
                if (it.serial) markSerialSold(B, it, id, customer);
            });
            B.customer(customer);
            return { invoiceId: id, contractId };
        },
        processReturn(d, B) {
            const items = list(d.items).filter(i => num(i.qty) > 0);
            if (!items.length) return fail('لا توجد أصناف للمرتجع');
            let total = 0, cost = 0;
            items.forEach(it => {
                total += num(it.price) * num(it.qty);
                const p = byKey('Inventory', 'Code', it.code);
                if (p) cost += num(p.Cost_Price) * num(it.qty);
                B.stock(it.code, num(it.qty));
                if (it.serial) B.set('Serials', String(it.serial).trim(), { Serial: String(it.serial).trim(), Code: String(it.code), Status: 'Returned', Notes: 'مرتجع من ' + (d.invoiceId || '') });
            });
            total = round2(total);
            const method = d.refundMethod || 'Cash';
            if (method === 'Cash') B.cash(-total);
            else if (method === 'Wallet') { if (!d.walletName) return fail('حدد المحفظة'); B.wallet(d.walletName, OUT, total, 'مرتجع فاتورة ' + (d.invoiceId || ''), 'return'); }
            const id = newId('RET');
            B.set('Returns', id, B.stamp({
                ID: id, Date: B.t, Invoice_ID: d.invoiceId || '', Customer: d.customer || '', Items_JSON: JSON.stringify(items),
                Total: total, Cost: round2(cost), Refund_Method: method, Wallet_Name: d.walletName || '', Reason: d.reason || ''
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
            if (!byKey('Maintenance', 'ID', id)) return fail('طلب الصيانة غير موجود');
            const rec = {};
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
            const id = newId('EXP');
            B.set('Expenses', id, B.stamp({ ID: id, Date: B.t, Description: d.description, Amount: amount, Payment_Method: method, Wallet_Name: method === 'Wallet' ? d.walletName : '' }), false);
            if (method === 'Cash') B.cash(-amount); else B.wallet(d.walletName, OUT, amount, 'مصروف: ' + d.description, 'expense');
            return { id };
        },
        updateSettings(d, B) {
            if (!d.key) return fail('المفتاح مطلوب');
            B.set('Settings', d.key, { Key: d.key, Value: d.key === 'Shop_Cash' ? num(d.value) : d.value });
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
                if (num(t.Cash_Effect)) B.cash(-num(t.Cash_Effect));
            });
            return {};
        },
        setConfig(d, B) {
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
            if (d.adjustCash) B.set('Settings', 'Shop_Cash', { Key: 'Shop_Cash', Value: counted });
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
        savePurchaseInvoice(d, B) {
            const s = byKey('Suppliers', 'ID', d.supplierId);
            if (!s) return fail('حدد المورد');
            const items = list(d.items).filter(i => num(i.qty) > 0);
            if (!items.length) return fail('أضف صنفاً واحداً على الأقل');
            const total = round2(d.total !== undefined ? d.total : items.reduce((t, i) => t + num(i.cost) * num(i.qty), 0));
            const paid = d.paymentType === 'Credit' ? Math.min(total, round2(d.paid)) : total;
            const debt = round2(total - paid);
            const id = newId('P');
            const t = new Date();
            const date = d.date && d.date !== todayKey() ? d.date + 'T' + pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':00' : B.t;
            B.set('Purchases', id, B.stamp({
                ID: id, Date: date, Supplier_ID: s.ID, Supplier_Name: s.Name, Total: total, Paid: paid,
                Payment_Type: d.paymentType === 'Credit' ? 'Credit' : 'Cash', Items: JSON.stringify(items), Note: d.note || ''
            }), false);
            items.forEach(it => {
                B.stock(it.code, num(it.qty));
                if (it.serials && it.serials.length) addSerialRows(B, it.code, it.serials);
            });
            B.cash(-paid);
            if (debt) B.inc('Suppliers', s.ID, 'Balance', debt);
            return { id };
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
    async function call(action, data, ctx) {
        init();
        const fn = ACTIONS[action];
        if (!fn) return fail('عملية غير معروفة: ' + action);
        if (!auth.currentUser) return fail('انتهت الجلسة، سجّل الدخول مرة أخرى');
        try {
            const B = new Batch(ctx);
            const res = (await fn(Object.assign({}, data), B, ctx)) || {};
            if (res.success === false) return res;
            let queued = false;
            if (B.n) { B.audit(action, data); queued = await B.commit(); }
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
