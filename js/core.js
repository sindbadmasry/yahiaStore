/* =====================================================================
   Core: state, backend API (Google Apps Script), offline queue, auth,
   navigation (with browser/Android back support), dialogs, notifications.
   ===================================================================== */
const API_URL = "https://script.google.com/macros/s/AKfycbzNTEg8fiuwfd8WgnTbF_FGhTXBsRTwj8jdDC9yPtotf6dLm_nnP1VZvMZkf2EfK0RW/exec";
const APP_VERSION = '7.0.0';
const EMPTY_DATA = () => ({ Inventory: [], Maintenance: [], Wallets: [], Sales: [], Settings: [], Users: [], Expenses: [], Customers: [], Installments: [], Suppliers: [], Purchases: [], SupplierPayments: [], Returns: [], Serials: [], StockCounts: [], Shifts: [], Audit: [], Config: [], BranchStock: [], Transfers: [], ProductExtras: [], MaintLog: [] });
const READ_ACTIONS = ['getAllData', 'login', 'listBackups', 'ping'];

window.CoreMixin = {
    // ---------- State ----------
    version: APP_VERSION,
    loading: false,
    loadingCount: 0,
    isLoggedIn: false,
    isOnline: navigator.onLine,
    offlineQueue: U.parseJSON(localStorage.getItem('2m_offline_queue'), []) || [],
    user: { username: '', role: '' },
    currentStore: localStorage.getItem('2m_store') || 'الرئيسي',
    loginForm: { username: '', password: '' },
    data: EMPTY_DATA(),
    dataVersion: 0,
    lastSync: null,
    shopCash: 0,
    notifications: [],
    _notifSeq: 0,

    // navigation: { screen: 'home'|'app'|'pos', app, stack: [{kind:'action'|'form', ...}] }
    nav: { screen: 'home', app: null, stack: [] },
    dialog: null,          // name of the open dialog (single slot)
    confirmState: { message: '', onConfirm: null, danger: true },
    userMenuOpen: false,
    homeSearch: '',

    get isAdmin() { return this.user.role === 'admin'; },

    // ---------- Notifications (Odoo-style toasts) ----------
    showToast(message, type = 'success') {
        const id = ++this._notifSeq;
        this.notifications.push({ id, message, type });
        if (this.notifications.length > 4) this.notifications.shift();
        setTimeout(() => { this.notifications = this.notifications.filter(n => n.id !== id); }, type === 'error' ? 5000 : 3000);
    },
    dismissToast(id) { this.notifications = this.notifications.filter(n => n.id !== id); },

    // ---------- Dialogs (integrated with history so Android back closes them) ----------
    openDialog(name) {
        if (this.dialog === name) return;
        const replace = !!this.dialog;
        this.dialog = name;
        const state = { nav: U.clone(this.nav), dialog: name };
        replace ? history.replaceState(state, '') : history.pushState(state, '');
    },
    closeDialog() {
        if (!this.dialog) return;
        if (history.state && history.state.dialog) history.back();
        else this.dialog = null;
    },
    showConfirm(message, callback, danger = true) {
        this.confirmState = { message, onConfirm: callback, danger };
        this.openDialog('confirm');
    },
    executeConfirm() {
        const cb = this.confirmState.onConfirm;
        this.closeDialog();
        if (cb) setTimeout(cb, 0);
    },

    // ---------- API (offline-first wrapper) ----------
    async callApi(action, dataObj = {}) {
        const payloadData = U.clean(dataObj);
        payloadData.auditStore = this.currentStore;
        payloadData.auditUser = this.user.username;
        payloadData.auditTime = new Date().toISOString();

        const queueable = !READ_ACTIONS.includes(action) && action !== 'backupNow';
        // Unique id per write: the server extension ignores re-sends of the same operation
        if (queueable && !payloadData.clientOpId) payloadData.clientOpId = U.uid();
        const enqueue = (msg) => {
            this.offlineQueue.push({ action, data: payloadData, timestamp: Date.now() });
            localStorage.setItem('2m_offline_queue', JSON.stringify(this.offlineQueue));
            this.showToast(msg, 'warning');
            return { success: true, offline: true };
        };

        if (!this.isOnline && queueable) return enqueue('أنت غير متصل. تم حفظ العملية محلياً للمزامنة');

        this.loadingCount++; this.loading = true;
        try {
            const response = await fetch(API_URL, {
                method: 'POST',
                body: JSON.stringify({ action, data: payloadData }),
                headers: { 'Content-Type': 'text/plain;charset=utf-8' } // avoids CORS preflight on Apps Script
            });
            return await response.json();
        } catch (error) {
            if (queueable) return enqueue('حدث خطأ بالاتصال، تم الحفظ في طابور العمليات');
            this.showToast('فشل الاتصال بالخادم، تأكد من اتصالك بالإنترنت', 'error');
            return { success: false, error: error.message };
        } finally {
            this.loadingCount = Math.max(0, this.loadingCount - 1);
            this.loading = this.loadingCount > 0;
        }
    },
    /** Run an API write, toast, refresh. Returns true on success (or queued offline). */
    async apiWrite(action, payload, okMsg, errMsg) {
        const res = await this.callApi(action, payload);
        if (res && (res.success || res.offline)) {
            if (!res.offline) this.showToast(okMsg);
            if (!res.offline) this.fetchData();
            return true;
        }
        this.showToast((res && res.error) || errMsg || 'حدث خطأ غير متوقع', 'error');
        return false;
    },
    async syncOfflineQueue() {
        if (this.offlineQueue.length === 0 || !this.isOnline) return;
        this.showToast(`جاري مزامنة ${this.offlineQueue.length} عملية معلقة...`, 'warning');
        const queue = [...this.offlineQueue];
        this.offlineQueue = [];
        localStorage.removeItem('2m_offline_queue');
        for (const item of queue) {
            // send the original payload (keeps original audit time)
            const res = await this.callApi(item.action, item.data);
            if (res && res.offline) break; // connection dropped again; remaining items stay queued below
        }
        if (this.offlineQueue.length === 0) this.showToast('تمت المزامنة بنجاح!');
        this.fetchData();
    },
    clearOfflineQueue() {
        this.showConfirm('سيتم حذف جميع العمليات المعلقة نهائياً دون إرسالها. متابعة؟', () => {
            this.offlineQueue = [];
            localStorage.removeItem('2m_offline_queue');
            this.showToast('تم مسح طابور العمليات', 'warning');
        });
    },

    // ---------- Data ----------
    async fetchData() {
        const res = await this.callApi('getAllData');
        if (res && !res.error && typeof res === 'object') {
            const data = Object.assign(EMPTY_DATA(), res);
            Object.keys(data).forEach(table => {
                if (Array.isArray(data[table])) data[table].forEach((r, i) => {
                    if (r && typeof r === 'object' && !Array.isArray(r)) {
                        Object.defineProperty(r, '_i', { value: i, enumerable: false });
                    }
                });
            });
            this.data = data;
            const cash = (data.Settings || []).find(s => s.Key === 'Shop_Cash' || s.Setting_Name === 'Shop_Cash' || s[0] === 'Shop_Cash');
            this.shopCash = cash ? Number(cash.Value || cash[1] || 0) : 0;
            this.dataVersion++;
            this.lastSync = new Date();
            try { localStorage.setItem('2m_cache', JSON.stringify(res)); } catch (e) { /* quota */ }
        }
    },
    loadCachedData() {
        const cached = U.parseJSON(localStorage.getItem('2m_cache'), null);
        if (cached) {
            this.data = Object.assign(EMPTY_DATA(), cached);
            const cash = (this.data.Settings || []).find(s => s.Key === 'Shop_Cash' || s.Setting_Name === 'Shop_Cash');
            this.shopCash = cash ? Number(cash.Value || 0) : 0;
            this.dataVersion++;
        }
    },

    // ---------- Auth ----------
    initCore() {
        this.applyTheme();
        window.addEventListener('online', () => { this.isOnline = true; this.syncOfflineQueue(); });
        window.addEventListener('offline', () => { this.isOnline = false; this.showToast('أنت الآن في وضع عدم الاتصال', 'error'); });
        window.addEventListener('popstate', (e) => this.onPopState(e));
        this.$watch('currentStore', v => localStorage.setItem('2m_store', v));

        const saved = U.parseJSON(localStorage.getItem('2m_session'), null);
        if (saved && saved.username) {
            this.user = saved; this.isLoggedIn = true;
            this.loadCachedData();
            this.fetchData();
            this.syncOfflineQueue();
            this.restoreFromHash();
        }
    },
    async login() {
        if (!this.loginForm.username || !this.loginForm.password) return this.showToast('أدخل بيانات الدخول كاملة', 'error');
        const res = await this.callApi('login', this.loginForm);
        if (res && res.success) {
            this.user = res.user; this.isLoggedIn = true;
            localStorage.setItem('2m_session', JSON.stringify(res.user));
            this.loginForm.password = '';
            this.fetchData();
            history.replaceState({ nav: U.clone(this.nav) }, '', '#');
            this.showToast('مرحباً بك في النظام');
        } else { this.showToast(res && res.error ? res.error : 'بيانات غير صحيحة', 'error'); }
    },
    logout() {
        this.showConfirm('تسجيل الخروج من النظام؟', () => {
            localStorage.removeItem('2m_session');
            localStorage.removeItem('2m_cache');
            location.hash = '';
            location.reload();
        }, false);
    },

    // ---------- Navigation ----------
    _pushNav(nav, replace = false) {
        this.nav = nav;
        this.dialog = null;
        this.userMenuOpen = false;
        const hash = nav.screen === 'home' ? '#' : '#/' + (nav.screen === 'pos' ? 'pos' : nav.app + '/' + ((nav.stack.find(s => s.kind === 'action') || {}).action || ''));
        const state = { nav: U.clone(nav) };
        replace ? history.replaceState(state, '', hash) : history.pushState(state, '', hash);
    },
    onPopState(e) {
        const st = e.state;
        if (!st || !st.nav) { this.dialog = null; this.nav = { screen: 'home', app: null, stack: [] }; return; }
        this.dialog = st.dialog || null;
        this.nav = st.nav;
        this.syncFormDraft();
    },
    restoreFromHash() {
        const m = location.hash.match(/^#\/([^/]+)(?:\/(.+))?$/);
        if (m && m[1] === 'pos') { this.openPos(true); return; }
        if (m && this.appById(m[1])) { this.openApp(m[1], m[2], true); return; }
        history.replaceState({ nav: U.clone(this.nav) }, '', '#');
    },
    goHome() { this._pushNav({ screen: 'home', app: null, stack: [] }); },
    openApp(appId, actionId, replace = false) {
        const app = this.appById(appId);
        if (!app) return;
        if (app.admin && !this.isAdmin) return this.showToast('هذا التطبيق مخصص للمديرين فقط', 'error');
        if (app.id === 'pos') return this.openPos(replace);
        const act = (actionId && this.actions[actionId]) ? actionId : app.menus[0].action;
        this._pushNav({ screen: 'app', app: appId, stack: [this._actionEntry(act)] }, replace);
    },
    _actionEntry(actionId, extra = {}) {
        const a = this.actions[actionId];
        return Object.assign({ kind: 'action', action: actionId, title: a ? a.title : '' }, extra);
    },
    /** Switch top-level menu inside the current app (resets breadcrumbs, like Odoo). */
    doAction(actionId, opts = {}) {
        const a = this.actions[actionId];
        if (!a) return;
        const appId = a.app || this.nav.app;
        if (opts.filters || opts.groupBy || opts.query) {
            const st = this.searchState(actionId);
            if (opts.filters) st.filters = [...opts.filters];
            if (opts.groupBy !== undefined) st.groupBy = opts.groupBy ? [opts.groupBy] : [];
            if (opts.query !== undefined) st.terms = opts.query ? [opts.query] : [];
            st.page = 0;
        }
        this._pushNav({ screen: 'app', app: appId, stack: [this._actionEntry(actionId)] });
    },
    /** Push a form/sub-view on top of the breadcrumb stack. */
    pushEntry(entry) {
        const stack = [...this.nav.stack, entry];
        this._pushNav({ screen: 'app', app: this.nav.app, stack });
    },
    goBreadcrumb(index) {
        const stack = this.nav.stack.slice(0, index + 1);
        this._pushNav({ screen: 'app', app: this.nav.app, stack });
    },
    goBack() {
        if (this.nav.stack.length > 1) history.back();
        else this.goHome();
    },
    get current() { return this.nav.stack[this.nav.stack.length - 1] || null; },
    get currentApp() { return this.appById(this.nav.app); },
    get breadcrumbs() {
        return this.nav.stack.map((s, i) => ({ index: i, title: s.kind === 'action' ? (this.actions[s.action] || {}).title : this.formTitle(s) }));
    },

    // ---------- Barcode scanner ----------
    scanner: null,
    _scanCallback: null,
    openScanner(callback) {
        this._scanCallback = callback;
        this.openDialog('scanner');
        this.$nextTick(() => {
            if (typeof Html5Qrcode === 'undefined') { this.showToast('مكتبة الماسح غير متاحة', 'error'); return this.closeScanner(); }
            this.scanner = new Html5Qrcode('reader');
            this.scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 250, height: 160 } },
                (text) => this.handleScanResult(text), () => { })
                .catch(() => { this.showToast('يرجى إعطاء صلاحية الكاميرا للمتصفح', 'error'); this.closeScanner(); });
        });
    },
    handleScanResult(text) {
        const cb = this._scanCallback;
        this.closeScanner();
        if (cb) cb(text);
        this.showToast('تم المسح بنجاح');
    },
    closeScanner() {
        const s = this.scanner;
        this.scanner = null;
        if (s) s.stop().then(() => s.clear()).catch(() => { });
        if (this.dialog === 'scanner') this.closeDialog();
    }
};
