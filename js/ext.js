/* =====================================================================
   Extended business features: maintenance workflow, users, audit, returns
   & exchanges, serial numbers / warranty, stock counts, reorder, barcode
   labels, cash shifts, credit limits, reminders, customer statements,
   commissions, branches & transfers, backups (JSON export / restore), dark mode.
   ===================================================================== */
(function () {
    const MAINT_STAGES = ['تم الاستلام', 'جاري الفحص', 'جاري الإصلاح', 'جاهز للتسليم', 'تم التسليم'];
    const MAIN_STORE = 'الرئيسي';
    const REFUND_LABELS = { Cash: 'نقدي من الدرج', Wallet: 'محفظة', Debt: 'خصم من المديونية' };
    const DEFAULT_TPL = {
        reminder: 'مرحباً {name}، نذكّركم بقسط مستحق بقيمة {amount} بتاريخ {date}. شكراً لتعاملكم مع {shop}.',
        ready: 'مرحباً {name}، جهازكم {device} جاهز للاستلام. التكلفة: {cost}. {shop}',
        statement: 'مرحباً {name}، رصيد حسابكم لدى {shop} هو {balance}.'
    };
    let cfgCache = { v: -1, map: {} };
    let retCache = { v: -1, byInv: new Map() };
    let serCache = { v: -1, byCode: new Map(), bySerial: new Map() };

    window.ExtMixin = {
        MAINT_STAGES, MAIN_STORE, REFUND_LABELS,

        // =================================================================
        // Config (key/value store in "Config")
        // =================================================================
        get cfgMap() {
            if (cfgCache.v !== this.dataVersion) {
                const map = {};
                (this.data.Config || []).forEach(r => { if (r.Key !== undefined && r.Key !== '') map[r.Key] = r.Value; });
                cfgCache = { v: this.dataVersion, map };
            }
            return cfgCache.map;
        },
        cfg(key, def) {
            const v = this.cfgMap[key];
            if (v === undefined || v === '') return def;
            if (typeof v === 'string' && /^[\[{]/.test(v.trim())) return U.parseJSON(v, def);
            return v;
        },
        async setCfg(key, value, okMsg) {
            const res = await this.callApi('setConfig', { key, value });
            if (res && res.success) { if (okMsg) this.showToast(okMsg); return true; }
            this.showToast((res && res.error) || 'تعذر حفظ الإعداد', 'error');
            return false;
        },
        get shopName() { return this.cfg('shop_name', '2M'); },
        tpl(name) { return this.cfg('tpl_' + name, DEFAULT_TPL[name]); },
        fillTpl(name, vars) {
            return String(this.tpl(name)).replace(/\{(\w+)\}/g, (m, k) => (k === 'shop' ? this.shopName : (vars[k] !== undefined ? vars[k] : m)));
        },
        waLink(phone, text) { return 'https://wa.me/' + U.phoneForWa(phone) + '?text=' + encodeURIComponent(text); },

        // =================================================================
        // Dark mode
        // =================================================================
        theme: localStorage.getItem('2m_theme') || 'light',
        applyTheme() { document.documentElement.setAttribute('data-theme', this.theme); const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = this.theme === 'dark' ? '#262A36' : '#714B67'; },
        toggleTheme() { this.theme = this.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('2m_theme', this.theme); this.applyTheme(); },

        // =================================================================
        // Branches (multi-store)
        // =================================================================
        branchFilter: '',
        get branches() { return U.uniq([MAIN_STORE, ...(this.cfg('branches', []) || []), this.currentStore].filter(Boolean)); },
        recStore(r) { return r ? (r.Store || r.auditStore || r.Branch || '') : ''; },
        inBranch(r) {
            if (!this.branchFilter || !r || typeof r !== 'object') return true;
            const s = this.recStore(r);
            return !s || s === this.branchFilter;
        },
        branchForm: { name: '' },
        async addBranch() {
            const n = this.branchForm.name.trim();
            if (!n) return;
            if (this.branches.includes(n)) return this.showToast('الفرع موجود بالفعل', 'warning');
            const list = this.branches.filter(b => b !== MAIN_STORE).concat(n);
            if (await this.setCfg('branches', list, 'تمت إضافة الفرع')) this.branchForm.name = '';
        },
        removeBranch(b) {
            if (b === MAIN_STORE) return;
            this.showConfirm('حذف الفرع "' + b + '" من القائمة؟ (لا تُحذف حركاته السابقة)', () => this.setCfg('branches', this.branches.filter(x => x !== MAIN_STORE && x !== b), 'تم حذف الفرع'));
        },
        get hasBranchStock() { return this.branches.length > 1; },
        branchQty(code, store) {
            const item = this.invByCode(code);
            const total = item ? U.num(item.Stock) : 0;
            const rows = (this.data.BranchStock || []).filter(r => String(r.Code) === String(code));
            if (store === MAIN_STORE) return Math.max(0, total - U.sum(rows, r => r.Qty));
            const r = rows.find(x => x.Store === store);
            return r ? U.num(r.Qty) : 0;
        },
        availableQty(item) { return this.hasBranchStock ? this.branchQty(item.Code, this.currentStore) : U.num(item.Stock); },

        _transferDraft() { return { _key: null, from: this.currentStore, to: this.branches.find(b => b !== this.currentStore) || '', lines: [], note: '', search: '' }; },
        newTransfer() { this.openForm('transfer', null, this._transferDraft()); },
        get trFiltered() {
            const f = this.forms.transfer; if (!f || !f.search) return [];
            const t = U.norm(f.search);
            return (this.data.Inventory || []).filter(i => U.norm(i.Product_Name).includes(t) || String(i.Code || '').includes(f.search)).slice(0, 8);
        },
        addTrItem(p) {
            const f = this.forms.transfer;
            if (!f.lines.find(l => l.code === p.Code)) f.lines.push({ code: p.Code, name: p.Product_Name, qty: 1 });
            f.search = '';
        },
        async saveTransfer() {
            const f = this.forms.transfer;
            if (!f.from || !f.to || f.from === f.to) return this.showToast('اختر فرعين مختلفين', 'error');
            const lines = f.lines.filter(l => U.num(l.qty) > 0);
            if (!lines.length) return this.showToast('أضف صنفاً واحداً على الأقل', 'error');
            const over = lines.find(l => U.num(l.qty) > this.branchQty(l.code, f.from));
            if (over) return this.showToast('الكمية المحولة من "' + over.name + '" أكبر من المتاح في الفرع المصدر', 'error');
            const ok = await this.apiWrite('stockTransfer', { from: f.from, to: f.to, items: lines, note: f.note }, 'تم تحويل المخزون بين الفروع', 'تعذر التحويل');
            if (ok) { this.formOrig.transfer = U.clone(f); this.goBack(); }
        },

        // =================================================================
        // Maintenance workflow
        // =================================================================
        maintKey(r) { return r ? (r.ID || ('row' + r._i)) : ''; },
        maintStageIndex(r) {
            const s = this.maintStatus(r);
            const i = MAINT_STAGES.indexOf(s);
            if (i >= 0) return i;
            if (this.isDeliveredStatus(s)) return 4;
            if (/جاهز|Ready/i.test(s)) return 3;
            if (/إصلاح|جاري|Progress/i.test(s)) return 2;
            return 0;
        },
        maintLog(r) {
            const k = this.maintKey(r);
            return (this.data.MaintLog || []).filter(l => String(l.Maint_Key) === String(k)).sort((a, b) => new Date(b.Time) - new Date(a.Time));
        },
        maintForm: { status: '', finalCost: '', note: '', technician: '', notify: true, collect: '', method: 'Cash', walletName: '' },
        /** Delivering a repair that has not been paid yet: the payment is taken in the same step. */
        /** «تم التسليم» (and old spellings), never «جاهز للتسليم», which also contains «تسليم». */
        isDeliveredStatus(st) { st = String(st || ''); return st === 'تم التسليم' || (/تسليم|سلم|Delivered|Done/i.test(st) && !/جاهز|Ready/i.test(st)); },
        get maintCollecting() { return !!(this.maintTarget && this.isDeliveredStatus(this.maintForm.status) && !this.maintTarget.Collected); },
        /** Paid in advance beyond the final price: to be given back at delivery. */
        get maintExcess() {
            if (!this.maintCollecting) return 0;
            return Math.max(0, Math.round((U.sum(this.maintPays(this.maintTarget), p => p.amount) - U.num(this.maintForm.finalCost)) * 100) / 100);
        },
        maintTarget: null,
        openMaintStatus(r, status) {
            this.maintTarget = r;
            const price = r.Warranty_Of ? U.num(r.Final_Cost) : (r.Final_Cost || r.Expected_Cost || '');
            const rest = Math.max(0, Math.round((U.num(price) - U.sum(this.maintPays(r), p => p.amount)) * 100) / 100);
            this.maintForm = { status: status || this.maintStatus(r), finalCost: price, note: '', technician: r.Technician || '', notify: true, collect: rest, method: 'Cash', walletName: '', dueTo: false, refund: true, refundMethod: 'Cash', refundExcess: true };
            this.openDialog('maintStatus');
        },
        async submitMaintStatus() {
            const r = this.maintTarget, f = this.maintForm;
            if (!r || !f.status) return;
            const payload = { key: this.maintKey(r), id: r.ID || '', rowIndex: r._i, clientName: r.Client_Name || '', phoneType: r.Phone_Type || '', status: f.status, finalCost: f.finalCost, note: f.note, technician: f.technician };
            if (this.maintCollecting) {
                if (f.method === 'Wallet' && !f.walletName) return this.showToast('اختر المحفظة', 'error');
                if (this.maintExcess > 0.005) {
                    if (!f.refundExcess) return this.showToast('العربون أكبر من السعر: اختر رد الفرق للعميل أو عدّل السعر', 'error');
                    if (f.refundMethod === 'Wallet' && !f.walletName) return this.showToast('اختر المحفظة', 'error');
                    Object.assign(payload, { refundExcess: true, refundMethod: f.refundMethod, walletName: f.walletName });
                    f.collect = 0;
                } else if (this.maintDueAfter < -0.005) return this.showToast('المحصّل أكبر من تكلفة الإصلاح', 'error');
                if (this.maintDueAfter > 0.005 && !f.dueTo) return this.showToast('حصّل المبلغ كاملاً أو فعّل «الباقي آجل على حساب العميل»', 'error');
                Object.assign(payload, { collectAmount: f.collect === '' ? 0 : f.collect, collectMethod: f.method, walletName: payload.walletName || f.walletName, dueTo: f.dueTo ? 'account' : '' });
            }
            if (this.maintRefunding && f.refund) {
                if (f.refundMethod === 'Wallet' && !f.walletName) return this.showToast('اختر المحفظة', 'error');
                Object.assign(payload, { refund: true, refundMethod: f.refundMethod, walletName: f.walletName });
            }
            if (r.Collected) delete payload.finalCost;
            const res = await this.callApi('updateMaintenance', payload);
            if (res && res.success) {
                this.closeDialog();
                const wa = f.notify && /جاهز/.test(f.status) && r.Phone_Number
                    ? this.waLink(r.Phone_Number, this.fillTpl('ready', { name: r.Client_Name || '', device: r.Phone_Type || '', cost: U.money(f.finalCost || r.Expected_Cost) }))
                    : null;
                { this.showToast('تم تحديث حالة الجهاز'); this.fetchData(); }
                if (wa) window.open(wa, '_blank');
            } else this.showToast((res && res.error) || 'تعذر تحديث الحالة', 'error');
        },

        // =================================================================
        // Users (admin)
        // =================================================================
        userForm: { username: '', password: '', role: 'worker', store: MAIN_STORE, active: true, _editing: false, _self: false },
        get usersList() {
            return (this.data.Users || []).map((u, i) => ({
                _k: u._id || i, name: u.Username || '—', role: u.Role || '', store: u.Store || '', active: u.Active !== false, self: u._id === this.user.uid,
                perms: u.Perms ? Object.assign(this.permDefaults(), U.parseJSON(u.Perms, {}) || {}) : null
            }));
        },
        openUserDialog(u) {
            const perms = Object.assign(this.permDefaults(), (u && u.perms) || {});
            perms.wallet_list = [].concat(U.parseJSON(perms.wallet_list, []) || []);
            this.userForm = u
                ? { username: u.name, password: '', role: u.role === 'admin' ? 'admin' : 'worker', store: u.store || MAIN_STORE, active: u.active, _editing: true, _self: u.self, perms }
                : { username: '', password: '', role: 'worker', store: this.currentStore, active: true, _editing: false, _self: false, perms };
            this.openDialog('user');
        },
        toggleUserWallet(name) {
            const l = this.userForm.perms.wallet_list, i = l.indexOf(name);
            if (i >= 0) l.splice(i, 1); else l.push(name);
        },
        async saveUser() {
            const f = this.userForm;
            if (!f.username) return this.showToast('اسم المستخدم مطلوب', 'error');
            if (!f._editing && (!f.password || f.password.length < 6)) return this.showToast('كلمة المرور 6 أحرف على الأقل', 'error');
            if (f._editing && f.password && f.password.length < 6) return this.showToast('كلمة المرور 6 أحرف على الأقل', 'error');
            const action = f._editing ? 'updateUser' : 'addUser';
            const payload = f._editing ? { username: f.username, role: f.role, store: f.store, active: f.active, password: (f._self && f.password) || undefined } : { username: f.username, password: f.password, role: f.role, store: f.store };
            if (this.feat('perms') && f.role !== 'admin') payload.perms = U.clone(f.perms);
            const res = await this.callApi(action, payload);
            if (res && res.success) {
                this.closeDialog();
                this.showToast(f._editing ? 'تم تحديث المستخدم' : 'تمت إضافة المستخدم — يمكنه الدخول الآن باسم ' + f.username);
            } else this.showToast((res && res.error) || 'تعذر حفظ المستخدم', 'error');
        },
        auditLabel(a) {
            return ({
                processSale: 'بيع', saveProduct: 'حفظ منتج', saveMaintenance: 'استلام صيانة', updateMaintenance: 'تحديث صيانة', maintPayment: 'تحصيل صيانة', undoMaintCollection: 'إلغاء تحصيل مبكر', addExpense: 'مصروف',
                updateSettings: 'تعديل إعدادات', walletTransaction: 'حركة محفظة', payInstallment: 'تحصيل قسط', addInstallmentPenalty: 'غرامة تأخير',
                saveNewInstallmentContract: 'عقد تقسيط', savePurchaseInvoice: 'فاتورة مشتريات', processReturn: 'مرتجع', addUser: 'إضافة مستخدم',
                updateUser: 'تعديل مستخدم', addSerials: 'إضافة سيريالات', saveStockCount: 'جرد', openShift: 'فتح وردية', closeShift: 'إغلاق وردية',
                setConfig: 'إعداد', stockTransfer: 'تحويل مخزون', saveSupplier: 'حفظ مورد', paySupplier: 'سداد مورد',
                saveCustomer: 'حفظ عميل', setup: 'إعداد النظام', restore: 'استعادة نسخة',
                // v9 optional features
                approval: 'موافقة مدير', verifyApproval: 'موافقة مدير', setApprovalPin: 'ضبط رمز الموافقة', setFeature: 'تشغيل/إيقاف خاصية',
                saveEmployee: 'حفظ موظف', checkIn: 'تسجيل حضور', checkOut: 'تسجيل انصراف', saveAttendance: 'تعديل حضور', addEmpTx: 'سلفة/مكافأة/خصم', paySalary: 'صرف راتب',
                savePO: 'أمر شراء', setPOStatus: 'حالة أمر شراء', receivePO: 'استلام أمر شراء', createVariants: 'إنشاء متغيرات', savePromotion: 'حفظ عرض', saveCoupon: 'حفظ كوبون',
                adjustPoints: 'تسوية نقاط', updateContractInfo: 'ملف عقد تقسيط', addAttachment: 'رفع مستند', applyLateFees: 'غرامات تأخير', markReminded: 'تذكير قسط', enableTracking: 'رابط تتبع',
                saveBankAccount: 'حساب بنكي', bankTransaction: 'حركة بنكية', reconcileBank: 'تسوية بنكية', saveCheque: 'تسجيل شيك', setChequeStatus: 'حالة شيك',
                closeYear: 'إقفال سنة مالية', reopenYear: 'إعادة فتح سنة', saveAsset: 'أصل ثابت', disposeAsset: 'استبعاد أصل', publishCatalog: 'نشر الكتالوج'
            })[a] || a;
        },

        // =================================================================
        // Returns & exchanges
        // =================================================================
        _retIndex() {
            if (retCache.v !== this.dataVersion) {
                const byInv = new Map();
                (this.data.Returns || []).forEach(r => {
                    const k = String(r.Invoice_ID || '');
                    if (!byInv.has(k)) byInv.set(k, []);
                    byInv.get(k).push(r);
                });
                retCache = { v: this.dataVersion, byInv };
            }
            return retCache.byInv;
        },
        returnsFor(s) { return s ? (this._retIndex().get(String(this.saleKey(s))) || []) : []; },
        /** Shown number of an invoice from its internal key. */
        invoiceNo(key) { if (!key) return ''; const s = (this.data.Sales || []).find(x => this.saleKey(x) == key) || (this.data.VoidedSales || []).find(x => this.saleKey(x) == key); return s ? this.saleRef(s) : key; },
        returnedQty(s, code) {
            return U.sum(this.returnsFor(s), r => U.sum(U.parseJSON(r.Items_JSON, []) || [], it => String(it.code) === String(code) ? it.qty : 0));
        },
        saleReturnTotal(s) { return U.sum(this.returnsFor(s), r => r.Total); },
        returnItems(r) { return U.parseJSON(r && r.Items_JSON, []) || []; },
        openReturn(s, exchange = false) {
            const lines = this.saleItems(s).map(it => {
                const max = Math.max(0, U.num(it.qty) - this.returnedQty(s, it.code));
                const unit = U.num(it.qty) ? Math.round(this.saleLineNet(s, it) / U.num(it.qty) * 100) / 100 : U.num(it.price);
                return { code: it.code, name: it.name || (this.invByCode(it.code) || {}).Product_Name || it.code, price: unit, sold: U.num(it.qty), max, qty: 0, serial: it.serial || '' };
            });
            if (!lines.some(l => l.max > 0)) return this.showToast('تم إرجاع كل أصناف هذه الفاتورة بالفعل', 'warning');
            const due = this.saleDue(s);
            this.openForm('return', null, {
                _key: null, invoiceId: this.saleKey(s), customer: s.Customer || '', saleType: s.Payment_Type,
                lines, refundMethod: due > 0 ? 'Debt' : (s.Payment_Type === 'Wallet' ? 'Wallet' : 'Cash'), walletName: s.Wallet_Name || '',
                reason: '', exchange
            }, exchange ? 'استبدال - ' + this.saleRef(s) : 'مرتجع - ' + this.saleRef(s));
        },
        get retTotal() { const f = this.forms.return; return f && f.lines ? U.sum(f.lines, l => U.num(l.qty) * U.num(l.price)) : 0; },
        async saveReturn() {
            const f = this.forms.return;
            const items = f.lines.filter(l => U.num(l.qty) > 0).map(l => ({ code: l.code, name: l.name, price: l.price, qty: U.num(l.qty), serial: l.serial || '' }));
            if (!items.length) return this.showToast('حدد كمية مرتجعة لصنف واحد على الأقل', 'error');
            if (f.lines.some(l => U.num(l.qty) > l.max)) return this.showToast('الكمية المرتجعة أكبر من المتاح للإرجاع', 'error');
            if (f.refundMethod === 'Wallet' && !f.walletName) return this.showToast('اختر المحفظة', 'error');
            const total = this.retTotal;
            const payload = { invoiceId: f.invoiceId, customer: f.customer, items, refundMethod: f.exchange ? 'Cash' : f.refundMethod, walletName: f.walletName, reason: f.reason || (f.exchange ? 'استبدال' : '') };
            const res = await this.callApi('processReturn', payload);
            if (res && res.success) {
                this.formOrig.return = U.clone(f);
                { this.showToast('تم تسجيل المرتجع بقيمة ' + U.money(total)); this.fetchData(); }
                if (f.exchange) {
                    this.checkout.customer = f.customer && f.customer !== 'عميل نقدي' ? f.customer : '';
                    this.pos.exchangeCredit = total;
                    this.openPos();
                    this.showToast('رصيد الاستبدال ' + U.money(total) + ' — أضف الأصناف الجديدة', 'warning');
                } else this.goBack();
            } else this.showToast((res && res.error) || 'تعذر تسجيل المرتجع', 'error');
        },
        returnsInRange(from, to) { return (this.data.Returns || []).filter(r => U.inRange(r.Date, from, to) && this.inBranch(r)); },

        // =================================================================
        // Serial numbers / IMEI & warranty
        // =================================================================
        _serIndex() {
            if (serCache.v !== this.dataVersion) {
                const byCode = new Map(), bySerial = new Map();
                (this.data.Serials || []).forEach(s => {
                    const c = String(s.Code);
                    if (!byCode.has(c)) byCode.set(c, []);
                    byCode.get(c).push(s);
                    bySerial.set(String(s.Serial), s);
                });
                serCache = { v: this.dataVersion, byCode, bySerial };
            }
            return serCache;
        },
        serialsFor(code, status) { const l = this._serIndex().byCode.get(String(code)) || []; return status ? l.filter(s => s.Status === status) : l; },
        serialRec(serial) { return this._serIndex().bySerial.get(String(serial).trim()); },
        productExtra(code) { return (this.data.ProductExtras || []).find(x => String(x.Code) === String(code)) || null; },
        isTracked(item) {
            if (!item) return false;
            const x = this.productExtra(item.Code || item.code);
            return x ? /^(true|1|yes)$/i.test(String(x.Track_Serial)) : false;
        },
        warrantyMonths(code) { const x = this.productExtra(code); return x ? U.num(x.Warranty_Months) : 0; },
        warrantyState(s) {
            if (!s) return { text: '—', cls: '' };
            if (s.Status === 'InStock') return { text: 'بالمخزون', cls: 'badge-info' };
            if (s.Status === 'Returned') return { text: 'مرتجع', cls: 'badge-warning' };
            if (!s.Warranty_End) return { text: 'مباع بدون ضمان', cls: '' };
            const left = Math.ceil((new Date(s.Warranty_End) - new Date()) / 864e5);
            return left >= 0 ? { text: 'في الضمان (' + left + ' يوم)', cls: 'badge-success', active: true } : { text: 'انتهى الضمان', cls: 'badge-danger' };
        },
        serialForm: { code: '', text: '' },
        openAddSerials(code) {
            this.serialForm = { code, text: '' };
            this.openDialog('serials');
        },
        /** Scan from inside a dialog: the scanner replaces the dialog, then we reopen it once history settled. */
        _reopenAfterScan(name, fn) { this.openScanner(t => { fn(t); setTimeout(() => this.openDialog(name), 400); }); },
        scanIntoSerials() { this._reopenAfterScan('serials', t => { this.serialForm.text = (this.serialForm.text ? this.serialForm.text.trim() + '\n' : '') + t; }); },
        async submitSerials() {
            const serials = U.uniq(this.serialForm.text.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean));
            if (!serials.length) return this.showToast('أدخل رقم IMEI واحداً على الأقل', 'error');
            const res = await this.callApi('addSerials', { code: this.serialForm.code, serials });
            if (res && res.success) {
                this.closeDialog();
                {
                    this.showToast('تمت إضافة ' + (res.added || serials.length) + ' رقم' + (res.duplicates && res.duplicates.length ? ' • مكرر: ' + res.duplicates.join(', ') : ''), res.duplicates && res.duplicates.length ? 'warning' : 'success');
                    this.fetchData();
                }
            } else this.showToast((res && res.error) || 'تعذر الحفظ', 'error');
        },
        warrantyQ: '',
        get warrantyResult() {
            const q = this.warrantyQ.trim();
            if (!q) return null;
            const s = this.serialRec(q);
            if (s) return { serial: s };
            // fallback: search the sold lines for a serial typed at the POS
            const sale = (this.data.Sales || []).find(x => this.saleItems(x).some(it => String(it.serial || '') === q));
            return sale ? { sale } : { none: true };
        },
        openWarranty() { this.warrantyQ = ''; this.openDialog('warranty'); },
        scanWarranty() { this._reopenAfterScan('warranty', t => { this.warrantyQ = t; }); },
        // POS serial picking
        serialLine: -1,
        serialPick: '',
        openSerialPicker(i) { this.serialLine = i; this.serialPick = this.cart[i] ? (this.cart[i].serial || '') : ''; this.openDialog('serialPick'); },
        get serialOptions() {
            const l = this.cart[this.serialLine]; if (!l) return [];
            const used = this.cart.map(c => c.serial).filter(Boolean);
            return this.serialsFor(l.code, 'InStock').filter(s => !used.includes(String(s.Serial)) || String(s.Serial) === l.serial);
        },
        applySerial(v, close = true) {
            const l = this.cart[this.serialLine]; if (!l) return;
            const s = String(v || this.serialPick).trim();
            if (s && this.cart.some((c, i) => i !== this.serialLine && c.serial === s)) return this.showToast('هذا الرقم مستخدم في سطر آخر', 'error');
            const rec = s ? this.serialRec(s) : null;
            if (rec && rec.Status === 'Sold') return this.showToast('هذا الرقم مسجل كمباع من قبل', 'error');
            if (rec && String(rec.Code) !== String(l.code)) return this.showToast('هذا الرقم يخص منتجاً آخر', 'error');
            l.serial = s;
            if (close) this.closeDialog();
        },
        scanSerialForLine() { const i = this.serialLine; this.openScanner(t => { this.serialLine = i; this.serialPick = t; this.applySerial(t, false); }); },

        // =================================================================
        // Stock count (inventory adjustment)
        // =================================================================
        _countDraft() { return { _key: null, lines: [], note: '', apply: true, search: '', category: '' }; },
        newCount() { this.openForm('count', null, this._countDraft()); },
        get countFiltered() {
            const f = this.forms.count; if (!f || !f.search) return [];
            const t = U.norm(f.search);
            return (this.data.Inventory || []).filter(i => U.norm(i.Product_Name).includes(t) || String(i.Code || '').includes(f.search)).slice(0, 8);
        },
        addCountItem(p, inc = 0) {
            const f = this.forms.count;
            let l = f.lines.find(x => String(x.code) === String(p.Code));
            if (!l) { l = { code: p.Code, name: p.Product_Name, expected: U.num(p.Stock), counted: inc ? 0 : U.num(p.Stock), cost: U.num(p.Cost_Price) }; f.lines.unshift(l); }
            if (inc) l.counted = U.num(l.counted) + inc;
            f.search = '';
        },
        countScan(code) {
            const p = this.invByCode(code);
            if (p) { this.addCountItem(p, 1); this.showToast('+1 ' + p.Product_Name); }
            else this.showToast('المنتج غير مسجل', 'warning');
        },
        countScanLoop() { this.openScanner(c => { this.countScan(c); setTimeout(() => { if (this.current && this.current.form === 'count') this.countScanLoop(); }, 900); }); },
        loadCountCategory() {
            const f = this.forms.count;
            (this.data.Inventory || []).filter(i => !f.category || (i.Category || 'غير مصنف') === f.category).forEach(p => this.addCountItem(p));
        },
        get countTotals() {
            const f = this.forms.count; if (!f || !f.lines) return { qty: 0, value: 0, lines: 0 };
            let qty = 0, value = 0, lines = 0;
            f.lines.forEach(l => { const d = U.num(l.counted) - U.num(l.expected); if (d) lines++; qty += d; value += d * U.num(l.cost); });
            return { qty, value, lines };
        },
        async saveCount() {
            const f = this.forms.count;
            if (!f.lines.length) return this.showToast('أضف منتجات للجرد', 'error');
            const lines = f.lines.map(l => ({ code: l.code, name: l.name, expected: U.num(l.expected), counted: U.num(l.counted) }));
            const go = async () => {
                const ok = await this.apiWrite('saveStockCount', { lines, note: f.note, apply: f.apply }, f.apply ? 'تم حفظ الجرد وتسوية الكميات' : 'تم حفظ الجرد (بدون تسوية)', 'تعذر حفظ الجرد');
                if (ok) { this.formOrig.count = U.clone(f); this.goBack(); }
            };
            if (f.apply && this.countTotals.lines) this.showConfirm('سيتم تعديل كمية ' + this.countTotals.lines + ' منتج لتطابق العدّ الفعلي. متابعة؟', go, false);
            else go();
        },
        countLines(c) { return U.parseJSON(c && c.Lines_JSON, []) || []; },

        // =================================================================
        // Reorder (replenishment)
        // =================================================================
        reorderQty(i) { return Math.max(1, U.num(i.Min_Stock || 1) * 2 - U.num(i.Stock)); },
        createReorderPurchase(rows) {
            const list = (rows && rows.length ? rows : (this.data.Inventory || []).filter(i => this.isShort(i)));
            if (!list.length) return this.showToast('لا توجد نواقص حالياً', 'warning');
            this.newPurchase();
            this.forms.purchase.items = list.map(i => ({ code: i.Code, name: i.Product_Name, cost: U.num(i.Cost_Price), qty: this.reorderQty(i) }));
            this.forms.purchase.note = 'طلب إعادة تموين تلقائي';
            this.showToast('تم تجهيز فاتورة شراء بـ ' + list.length + ' صنف ناقص — اختر المورد وراجع الكميات');
        },

        // =================================================================
        // Barcode labels (Code 128, printed on label sheets)
        // =================================================================
        labelForm: { items: [], showPrice: true, showName: true, size: '50x25' },
        printMode: '',
        openLabels(products) {
            const list = (products || []).filter(Boolean).slice(0, 200);
            if (!list.length) return this.showToast('لا توجد منتجات للطباعة', 'warning');
            this.labelForm = { items: list.map(p => ({ code: String(p.Barcode || p.Code), name: p.Product_Name, price: U.num(p.Selling_Price), copies: 1 })), showPrice: true, showName: true, size: '50x25' };
            this.openDialog('labels');
        },
        get labelSheet() {
            const out = [];
            this.labelForm.items.forEach(it => { for (let i = 0; i < Math.min(500, U.num(it.copies)); i++) out.push(it); });
            return out;
        },
        barcodeSvg(code) { return U.code128Svg(code); },
        printAs(mode) {
            this.printMode = mode;
            document.body.setAttribute('data-print', mode);
            const done = () => { document.body.removeAttribute('data-print'); this.printMode = ''; window.removeEventListener('afterprint', done); };
            window.addEventListener('afterprint', done);
            this.$nextTick(() => setTimeout(() => window.print(), 50));
        },

        // =================================================================
        // Cash shifts (open / close register)
        // =================================================================
        get currentShift() { return (this.data.Shifts || []).find(s => s.Status === 'Open' && (s.Store || MAIN_STORE) === this.currentStore) || null; },
        shiftForm: { openingCash: '', counted: '', note: '', adjustCash: true },
        shiftSummary(s) {
            if (!s) return null;
            const from = new Date(s.Open_Time).getTime(), to = s.Close_Time ? new Date(s.Close_Time).getTime() : Date.now();
            const inWin = d => { const t = new Date(d).getTime(); return t >= from && t <= to; };
            const store = s.Store || MAIN_STORE;
            const mine = r => !this.recStore(r) || this.recStore(r) === store;
            let cashSales = 0, salesCount = 0, otherSales = 0, expenses = 0, refunds = 0;
            (this.data.Sales || []).forEach(x => {
                if (!inWin(x.Date) || !mine(x)) return;
                salesCount++;
                if (x.Payment_Type === 'Wallet') otherSales += U.num(x.Total);
                else cashSales += this.salePaid(x);
            });
            (this.data.Expenses || []).forEach(e => { if (inWin(e.Date) && mine(e) && this.expMethod(e) !== 'Wallet') expenses += U.num(e.Amount); });
            (this.data.Returns || []).forEach(r => { if (inWin(r.Date) && mine(r) && r.Refund_Method === 'Cash') refunds += U.num(r.Total); });
            return { cashSales, salesCount, otherSales, expenses, refunds, net: U.num(s.Opening_Cash) + cashSales - expenses - refunds };
        },
        openShiftDialog() {
            const s = this.currentShift;
            this.shiftForm = { openingCash: this.shopCash, counted: '', note: '', adjustCash: true };
            this.openDialog(s ? 'shiftClose' : 'shiftOpen');
        },
        async submitOpenShift() {
            const res = await this.callApi('openShift', { openingCash: U.num(this.shiftForm.openingCash), note: this.shiftForm.note });
            if (res && res.success) { this.closeDialog(); { this.showToast('تم فتح الوردية'); this.fetchData(); } }
            else this.showToast((res && res.error) || 'تعذر فتح الوردية', 'error');
        },
        async submitCloseShift() {
            const s = this.currentShift, f = this.shiftForm;
            if (f.counted === '' || isNaN(f.counted)) return this.showToast('أدخل النقدية الفعلية بالدرج', 'error');
            const res = await this.callApi('closeShift', { id: s.ID, expected: this.shopCash, counted: U.num(f.counted), note: f.note, adjustCash: f.adjustCash });
            if (res && res.success) {
                this.closeDialog();
                const diff = U.num(f.counted) - this.shopCash;
                if (f.adjustCash) this.shopCash = U.num(f.counted);
                this.showToast(diff === 0 ? 'تم إغلاق الوردية — الدرج مطابق' : 'تم إغلاق الوردية — ' + (diff > 0 ? 'زيادة ' : 'عجز ') + U.money(Math.abs(diff)), diff === 0 ? 'success' : 'warning');
                this.fetchData();
            } else this.showToast((res && res.error) || 'تعذر إغلاق الوردية', 'error');
        },

        // =================================================================
        // Customers: credit limits, statements, reminders
        // =================================================================
        creditLimit(name) {
            const own = this.cfg('credit:' + name, '');
            if (own !== '' && own !== undefined) return U.num(own);
            return U.num(this.cfg('credit_default', 0));
        },
        creditForm: { value: '' },
        async saveCreditLimit(name, v) { await this.setCfg('credit:' + name, v === '' ? '' : U.num(v), 'تم حفظ حد الائتمان'); },
        customerReturnsDebt(name) { return U.sum((this.data.Returns || []).filter(r => r.Customer === name && r.Refund_Method === 'Debt'), r => r.Total); },
        statement: { name: '', rows: [], balance: 0 },
        buildStatement(name) {
            const rows = [];
            (this.data.Sales || []).filter(s => s.Customer === name).forEach(s => {
                rows.push({ date: s.Date, label: 'فاتورة ' + this.saleRef(s) + ' (' + (this.PAY_LABELS[s.Payment_Type] || s.Payment_Type || '') + ')', debit: U.num(s.Total), credit: 0 });
                const paid = s.Payment_Type === 'Installment' ? 0 : this.salePaid(s);
                if (paid) rows.push({ date: s.Date, label: 'مدفوع مع الفاتورة', debit: 0, credit: paid });
            });
            (this.data.Installments || []).filter(c => c.Customer === name).forEach(c => {
                const linked = (this.data.Sales || []).some(s => s.Customer === name && this.saleKey(s) == c.Invoice_ID);
                const sale = linked ? (this.data.Sales || []).find(s => this.saleKey(s) == c.Invoice_ID) : null;
                if (sale) {
                    // the installment invoice total is a debit; down payment + collected installments are credits
                    rows.push({ date: sale.Date, label: 'مقدم عقد ' + c.ID, debit: 0, credit: this.salePaid(sale) });
                    const extra = U.num(c.Total) - (U.num(sale.Total) - this.salePaid(sale));
                    if (extra > 0) rows.push({ date: sale.Date, label: 'فوائد / غرامات عقد ' + c.ID, debit: extra, credit: 0 });
                } else rows.push({ date: (this.generateInstallmentSchedule(c)[0] || {}).dueDate || '', label: 'عقد تقسيط ' + c.ID, debit: U.num(c.Total), credit: 0 });
                this.generateInstallmentSchedule(c).filter(x => x.status === 'Paid').forEach(x => rows.push({ date: x.paidDate || x.dueDate, label: 'سداد قسط ' + x.index + ' - عقد ' + c.ID, debit: 0, credit: U.num(x.paidAmount || x.amount) }));
            });
            (this.data.Returns || []).filter(r => r.Customer === name).forEach(r => rows.push({ date: r.Date, label: 'مرتجع ' + (r.Invoice_ID || '') + ' (' + (REFUND_LABELS[r.Refund_Method] || r.Refund_Method) + ')', debit: r.Refund_Method === 'Debt' ? 0 : U.num(r.Total), credit: U.num(r.Total) }));
            (this.data.CustPayments || []).filter(p => p.Customer === name).forEach(p => rows.push({ date: p.Date, label: 'تحصيل ' + (p.Doc_No || p.ID) + (p.Method === 'Wallet' ? ' (محفظة)' : ' (نقدي)'), debit: 0, credit: U.num(p.Amount) }));
            this.custSettlements.filter(p => p.Customer === name).forEach(p => rows.push({ date: p.Date, label: p.label, debit: 0, credit: U.num(p.Amount) }));
            rows.sort((a, b) => new Date(a.date) - new Date(b.date));
            let bal = 0; rows.forEach(r => { bal += r.debit - r.credit; r.balance = bal; });
            return { name, rows, balance: bal, phone: this.customerPhone(name) };
        },
        openStatement(name) { this.statement = this.buildStatement(name); this.openDialog('statement'); },
        get reminderList() {
            const by = new Map();
            this.allInstallmentsList.filter(l => l.status !== 'Paid' && (l.isLate || l.isToday)).forEach(l => {
                if (!by.has(l.customer)) by.set(l.customer, { customer: l.customer, phone: l.phone, amount: 0, count: 0, date: l.dueDate, late: false });
                const x = by.get(l.customer);
                x.amount += l.amount; x.count++; x.late = x.late || l.isLate;
                if (l.dueDate < x.date) x.date = l.dueDate;
            });
            return Array.from(by.values()).sort((a, b) => a.date.localeCompare(b.date));
        },
        reminderText(x) { return this.fillTpl('reminder', { name: x.customer, amount: U.money(x.amount), date: U.date(x.date), count: x.count }); },
        tplForm: { reminder: '', ready: '', statement: '', shop: '', creditDefault: '', negative: false, maxDisc: '', vatRate: '', taxNo: '' },
        loadTplForm() { this.tplForm = { reminder: this.tpl('reminder'), ready: this.tpl('ready'), statement: this.tpl('statement'), shop: this.shopName, creditDefault: this.cfg('credit_default', ''), negative: [true, 'true', 1, '1'].includes(this.cfg('allow_negative_stock', false)), maxDisc: this.cfg('max_discount_pct', ''), vatRate: this.cfg('vat_rate', ''), taxNo: this.cfg('tax_number', '') }; },
        async saveTemplates() {
            const f = this.tplForm;
            await this.setCfg('tpl_reminder', f.reminder);
            await this.setCfg('tpl_ready', f.ready);
            await this.setCfg('tpl_statement', f.statement);
            await this.setCfg('shop_name', f.shop);
            await this.setCfg('allow_negative_stock', !!f.negative);
            await this.setCfg('max_discount_pct', f.maxDisc === '' ? '' : U.num(f.maxDisc));
            await this.setCfg('vat_rate', f.vatRate === '' ? '' : Math.min(100, Math.max(0, U.num(f.vatRate))));
            await this.setCfg('tax_number', String(f.taxNo || '').trim());
            await this.setCfg('credit_default', f.creditDefault === '' ? '' : U.num(f.creditDefault), 'تم حفظ الإعدادات');
        },

        // =================================================================
        // Commissions (per seller, report period)
        // =================================================================
        get commissionCfg() { return Object.assign({ base: 'profit', rate: 0, rates: {} }, this.cfg('commission', {}) || {}); },
        commForm: { base: 'profit', rate: 0, rates: {} },
        loadCommForm() { this.commForm = U.clone(this.commissionCfg); },
        saveCommForm() { this.setCfg('commission', this.commForm, 'تم حفظ إعدادات العمولات'); },
        get sellerReport() {
            const { from, to } = this.report;
            const cfg = this.commissionCfg;
            const map = {};
            const get = u => (map[u] = map[u] || { user: u, invoices: 0, sales: 0, profit: 0, returns: 0, items: 0 });
            (this.data.Sales || []).forEach(s => {
                if (!U.inRange(s.Date, from, to) || !this.inBranch(s)) return;
                const x = get(s.User || s.auditUser || 'غير محدد');
                x.invoices++; x.sales += U.num(s.Total); x.profit += U.num(s.Total) - this.saleCost(s);
                x.items += U.sum(this.saleItems(s), i => i.qty);
            });
            this.returnsInRange(from, to).forEach(r => { const x = get(r.User || 'غير محدد'); x.returns += U.num(r.Total); x.profit -= U.num(r.Total) - U.num(r.Cost); x.sales -= U.num(r.Total); });
            const rows = Object.values(map).map(x => {
                const rate = U.num(cfg.rates && cfg.rates[x.user] !== undefined && cfg.rates[x.user] !== '' ? cfg.rates[x.user] : cfg.rate);
                const base = cfg.base === 'sales' ? x.sales : x.profit;
                return Object.assign(x, { rate, commission: Math.max(0, base) * rate / 100, avg: x.invoices ? x.sales / x.invoices : 0 });
            }).sort((a, b) => b.sales - a.sales);
            const max = Math.max(1, ...rows.map(r => r.sales));
            rows.forEach(r => { r.percent = r.sales / max * 100; });
            return { rows, total: rows.reduce((t, r) => ({ sales: t.sales + r.sales, profit: t.profit + r.profit, commission: t.commission + r.commission, invoices: t.invoices + r.invoices }), { sales: 0, profit: 0, commission: 0, invoices: 0 }) };
        },

        // =================================================================
        // Backups: download the whole database as a JSON file / restore it
        // =================================================================
        lastBackup: localStorage.getItem('2m_last_backup') || '',
        downloadBackup() {
            const dump = Server.exportData();
            const blob = new Blob([JSON.stringify(dump)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = '2m-erp-backup-' + U.today() + '.json';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 2000);
            this.lastBackup = new Date().toISOString();
            localStorage.setItem('2m_last_backup', this.lastBackup);
            const n = Object.values(dump.tables).reduce((t, r) => t + r.length, 0);
            this.showToast('تم تنزيل نسخة احتياطية (' + n + ' سجل)');
        },
        get backupDue() { return !this.lastBackup || (Date.now() - new Date(this.lastBackup).getTime()) > 7 * 864e5; },
        restoreBackup(ev) {
            const file = ev.target.files && ev.target.files[0];
            ev.target.value = '';
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                const obj = U.parseJSON(reader.result, null);
                if (!obj || !obj.tables) return this.showToast('ملف النسخة غير صالح', 'error');
                const n = Object.values(obj.tables).reduce((t, r) => t + (r || []).length, 0);
                this.showConfirm('استعادة ' + n + ' سجل من نسخة ' + U.datetime(obj.exported) + '؟ السجلات الحالية بنفس المعرّف ستُستبدل.', async () => {
                    this.loadingCount++; this.loading = true;
                    const res = await Server.restoreData(obj, this.apiCtx);
                    this.loadingCount = Math.max(0, this.loadingCount - 1); this.loading = this.loadingCount > 0;
                    if (res.success) this.showToast('تمت استعادة ' + res.count + ' سجل');
                    else this.showToast(res.error || 'تعذرت الاستعادة', 'error');
                });
            };
            reader.readAsText(file);
        },

        // =================================================================
        // Suppliers & customers (create / edit / pay)
        // =================================================================
        supForm: { id: '', name: '', phone: '' },
        openSupplierDialog(s) { this.supForm = s ? { id: s.ID, name: s.Name || '', phone: s.Phone || '' } : { id: '', name: '', phone: '' }; this.openDialog('supplierEdit'); },
        async saveSupplierDialog() {
            const f = this.supForm;
            if (!f.name.trim()) return this.showToast('اسم المورد مطلوب', 'error');
            const res = await this.callApi('saveSupplier', { id: f.id || undefined, name: f.name, phone: f.phone });
            if (res && res.success) { this.closeDialog(); this.showToast(f.id ? 'تم تحديث المورد' : 'تمت إضافة المورد'); }
            else this.showToast((res && res.error) || 'تعذر الحفظ', 'error');
        },
        supPayForm: { supplierId: '', name: '', amount: '', method: 'Cash', walletName: '', note: '' },
        openPaySupplier(s) { this.supPayForm = { supplierId: s.ID, name: s.Name, amount: U.num(s.Balance) > 0 ? U.num(s.Balance) : '', method: 'Cash', walletName: '', note: '' }; this.openDialog('supplierPay'); },
        async submitPaySupplier() {
            const f = this.supPayForm;
            if (!U.num(f.amount)) return this.showToast('أدخل المبلغ', 'error');
            if (f.method === 'Wallet' && !f.walletName) return this.showToast('اختر المحفظة', 'error');
            const res = await this.callApi('paySupplier', f);
            if (res && res.success) { this.closeDialog(); this.showToast('تم تسجيل سداد ' + U.money(f.amount) + ' للمورد'); }
            else this.showToast((res && res.error) || 'تعذر التسجيل', 'error');
        },
        custForm: { name: '', phone: '', editing: false },
        openCustomerDialog(c) { this.custForm = c ? { name: c.name, phone: c.phone || '', editing: true, priceList: this.customerPriceList(c.name) } : { name: '', phone: '', editing: false, priceList: '' }; this.openDialog('customerEdit'); },
        async saveCustomerDialog() {
            const f = this.custForm;
            if (!f.name.trim()) return this.showToast('اسم العميل مطلوب', 'error');
            const payload = Object.assign({}, f);
            if (!this.feat('pricelists')) delete payload.priceList;
            const res = await this.callApi('saveCustomer', payload);
            if (res && res.success) { this.closeDialog(); this.showToast(f.editing ? 'تم تحديث بيانات العميل' : 'تمت إضافة العميل'); }
            else this.showToast((res && res.error) || 'تعذر الحفظ', 'error');
        },

        // =================================================================
        // Form registry hooks (used by DomainMixin.formRecord / formTitle)
        // =================================================================
        extFormRecord(entry) {
            const k = entry.key;
            switch (entry.form) {
                case 'return': return (this.data.Returns || []).find(r => r.ID == k) || null;
                case 'count': return (this.data.StockCounts || []).find(r => r.ID == k) || null;
                case 'transfer': return (this.data.Transfers || []).find(r => r.ID == k) || null;
                case 'po': return (this.data.PurchaseOrders || []).find(r => r.ID == k) || null;
            }
            return null;
        },
        extFormTitle(entry) {
            switch (entry.form) {
                case 'return': return entry.key ? 'مرتجع ' + entry.key : 'مرتجع جديد';
                case 'count': return entry.key ? 'جرد ' + entry.key : 'جرد جديد';
                case 'transfer': return entry.key ? 'تحويل ' + entry.key : 'تحويل جديد';
                case 'po': { const p = entry.key ? (this.data.PurchaseOrders || []).find(x => x.ID === entry.key) : null; return entry.key ? 'أمر شراء ' + ((p && p.Doc_No) || entry.key) : 'أمر شراء جديد'; }
            }
            return '';
        },
        openReturnRec(r) { this.openForm('return', r, { _key: r.ID }); },
        openCountRec(r) { this.openForm('count', r, { _key: r.ID }); },
        openTransferRec(r) { this.openForm('transfer', r, { _key: r.ID }); },

        // =================================================================
        // Stock card: every movement of a product with the running balance
        // =================================================================
        stockCard(code) {
            code = String(code);
            const rows = [];
            const add = (date, type, ref, qtyIn, qtyOut, party, open) => rows.push({ date, type, ref, qtyIn, qtyOut, party: party || '', open });
            const qOf = (items) => U.sum((items || []).filter(it => String(it.code) === code), it => it.qty);
            (this.data.Purchases || []).forEach(p => { const q = qOf(U.parseJSON(p.Items || p.Items_JSON, [])); if (q) add(p.Date, 'شراء', p.Doc_No || p.ID, q, 0, this.supplierName(p), () => this.openPurchase(p)); });
            (this.data.PurchaseReturns || []).forEach(r => { const q = qOf(U.parseJSON(r.Items_JSON, [])); if (q) add(r.Date, 'مرتجع مشتريات', r.Doc_No || r.ID, 0, q, r.Supplier_Name); });
            [...(this.data.Sales || []), ...(this.data.VoidedSales || [])].forEach(s => {
                const q = qOf(this.saleItems(s));
                if (!q) return;
                add(s.Date, 'بيع', this.saleRef(s), 0, q, s.Customer || 'عميل نقدي', () => this.openSale(s));
                if (s.Voided) add(s.Voided_At, 'إلغاء فاتورة', this.saleRef(s), q, 0, s.Voided_By, () => this.openSale(s));
            });
            (this.data.Returns || []).forEach(r => { const q = qOf(U.parseJSON(r.Items_JSON, [])); if (q) add(r.Date, 'مرتجع مبيعات', this.docRef(r), q, 0, r.Customer || '', () => this.openReturnRec(r)); });
            (this.data.Maintenance || []).forEach(m => U.parseJSON(m.Parts_JSON, []).forEach(pt => { if (String(pt.code) === code) add(pt.date, 'صرف صيانة', m.ID, 0, U.num(pt.qty), m.Client_Name, () => this.openMaintenance(m)); }));
            (this.data.StockCounts || []).forEach(c => {
                if (!c.Applied) return;
                U.parseJSON(c.Lines_JSON, []).forEach(l => { if (String(l.code) === code && U.num(l.diff)) add(c.Date, 'تسوية جرد', c.ID, Math.max(0, U.num(l.diff)), Math.max(0, -U.num(l.diff)), c.User, () => this.openCountRec(c)); });
            });
            rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
            const item = this.invByCode(code);
            const current = item ? U.num(item.Stock) : 0;
            const opening = current - U.sum(rows, r => r.qtyIn - r.qtyOut);
            let bal = opening;
            rows.forEach(r => { bal += r.qtyIn - r.qtyOut; r.balance = bal; });
            return { rows: rows.reverse(), opening, current, totIn: U.sum(rows, r => r.qtyIn), totOut: U.sum(rows, r => r.qtyOut) };
        },

        // =================================================================
        // Purchase returns (to the supplier)
        // =================================================================
        purRetForm: { purchaseId: '', lines: [], refundMethod: 'Debt', reason: '' },
        purReturnedQty(p, code) {
            return U.sum((this.data.PurchaseReturns || []).filter(r => String(r.Purchase_ID) === String(p.ID)), r => U.sum(U.parseJSON(r.Items_JSON, []), it => String(it.code) === String(code) ? it.qty : 0));
        },
        purchaseReturns(p) { return (this.data.PurchaseReturns || []).filter(r => String(r.Purchase_ID) === String(p.ID)); },
        openPurchaseReturn(p) {
            const lines = U.parseJSON(p.Items || p.Items_JSON, []).map(it => ({ code: it.code, name: it.name || (this.invByCode(it.code) || {}).Product_Name || it.code, cost: U.num(it.cost), bought: U.num(it.qty), max: Math.max(0, U.num(it.qty) - this.purReturnedQty(p, it.code)), qty: 0 }));
            if (!lines.some(l => l.max > 0)) return this.showToast('تم إرجاع كل أصناف هذه الفاتورة', 'warning');
            this.purRetForm = { purchaseId: p.ID, lines, refundMethod: p.Payment_Type === 'Credit' ? 'Debt' : 'Cash', reason: '' };
            this.openDialog('purReturn');
        },
        get purRetTotal() { return U.sum(this.purRetForm.lines, l => U.num(l.qty) * U.num(l.cost)); },
        async submitPurchaseReturn() {
            const f = this.purRetForm;
            if (f.lines.some(l => U.num(l.qty) > l.max)) return this.showToast('الكمية أكبر من المتاح للإرجاع', 'error');
            const items = f.lines.filter(l => U.num(l.qty) > 0).map(l => ({ code: l.code, name: l.name, qty: U.num(l.qty), cost: l.cost }));
            if (!items.length) return this.showToast('حدد كمية مرتجعة', 'error');
            const res = await this.callApi('returnPurchase', { purchaseId: f.purchaseId, items, refundMethod: f.refundMethod, reason: f.reason });
            if (res && res.success) { this.closeDialog(); this.showToast('تم تسجيل مرتجع المشتريات بقيمة ' + U.money(res.total)); }
            else this.showToast((res && res.error) || 'تعذر تسجيل المرتجع', 'error');
        },

        // =================================================================
        // Shortages: items customers asked for that we don't have
        // =================================================================
        SHORT_STATUSES: ['مطلوب', 'تم الطلب', 'وصل', 'تم إبلاغ العميل', 'ملغي'],
        SHORT_FLOW: ['مطلوب', 'تم الطلب', 'وصل', 'تم إبلاغ العميل'],
        shortForm: { id: '', item: '', code: '', qty: 1, customer: '', phone: '', note: '' },
        shortItemSearch: '',
        shortBadge(r) {
            const cls = { 'مطلوب': 'badge-danger', 'تم الطلب': 'badge-info', 'وصل': 'badge-success', 'تم إبلاغ العميل': 'badge-secondary', 'ملغي': 'badge-secondary' };
            return { text: r.Status || 'مطلوب', cls: cls[r.Status] || 'badge-danger' };
        },
        shortIsOpen(r) { return ['مطلوب', 'تم الطلب', 'وصل'].includes(r.Status || 'مطلوب'); },
        shortNext(r) { const i = this.SHORT_FLOW.indexOf(r.Status || 'مطلوب'); return i >= 0 && i < this.SHORT_FLOW.length - 1 ? this.SHORT_FLOW[i + 1] : ''; },
        /** Requests that need someone to act: still to be ordered, or arrived and the customer not told yet. */
        get shortActionCount() { return (this.data.Shortages || []).filter(r => ['مطلوب', 'وصل'].includes(r.Status || 'مطلوب')).length; },
        /** Open requests for the same product (by code, or by name when not linked). */
        shortDemand(i) {
            const name = U.norm(i.Product_Name || '');
            return U.sum((this.data.Shortages || []).filter(r => this.shortIsOpen(r) && (r.Code ? String(r.Code) === String(i.Code) : U.norm(r.Item) === name)), r => U.num(r.Qty) || 1);
        },
        /** Last purchase of a product: supplier and cost. */
        lastPurchaseOf(code) {
            const k = String(code);
            const p = (this.data.Purchases || []).filter(x => U.parseJSON(x.Items || x.Items_JSON, []).some(it => String(it.code) === k))
                .sort((a, b) => String(b.Date).localeCompare(String(a.Date)))[0];
            if (!p) return null;
            const it = U.parseJSON(p.Items || p.Items_JSON, []).find(x => String(x.code) === k) || {};
            return { supplier: p.Supplier_Name || '', supplierId: p.Supplier_ID, cost: U.num(it.cost), date: p.Date };
        },
        get shortItemResults() {
            const q = String(this.shortItemSearch || '').trim().toLowerCase();
            if (!q) return [];
            return (this.data.Inventory || []).filter(p => String(p.Code).toLowerCase().includes(q) || String(p.Product_Name || '').toLowerCase().includes(q)).slice(0, 6);
        },
        newShortage(pre = {}) {
            this.shortForm = Object.assign({ id: '', item: '', code: '', qty: 1, customer: '', phone: '', note: '' }, pre);
            this.shortItemSearch = '';
            this.openDialog('shortage');
        },
        openShortage(r) {
            this.newShortage({ id: r.ID, item: r.Item || '', code: r.Code || '', qty: U.num(r.Qty) || 1, customer: r.Customer || '', phone: r.Phone || '', note: r.Note || '' });
        },
        get shortFormOpen() { const r = (this.data.Shortages || []).find(x => x.ID === this.shortForm.id); return !!(r && this.shortIsOpen(r)); },
        cancelShortageForm() {
            const r = (this.data.Shortages || []).find(x => x.ID === this.shortForm.id);
            if (r) this.cancelShortage(r); // the confirm replaces this dialog
        },
        fillShortPhone() {
            const c = (this.data.Customers || []).find(x => String(x.Name).trim() === String(this.shortForm.customer).trim());
            if (c && c.Phone && !this.shortForm.phone) this.shortForm.phone = c.Phone;
        },
        pickShortItem(p) { this.shortForm.item = p.Product_Name; this.shortForm.code = p.Code; this.shortItemSearch = ''; },
        async submitShortage() {
            const f = this.shortForm;
            if (!String(f.item || '').trim()) return this.showToast('اكتب اسم الصنف المطلوب', 'error');
            const res = await this.callApi('saveShortage', f);
            if (res && res.success) { this.closeDialog(); this.showToast(f.id ? 'تم تحديث الطلب' : 'تم تسجيل الصنف في النواقص'); }
            else this.showToast((res && res.error) || 'تعذر الحفظ', 'error');
        },
        async setShortageStatus(r, status) {
            const res = await this.callApi('setShortageStatus', { id: r.ID, status });
            if (res && res.success) this.showToast('الحالة: ' + status);
            else this.showToast((res && res.error) || 'تعذر التحديث', 'error');
        },
        /** Move a request to its next stage; telling the customer opens WhatsApp with a ready message. */
        advanceShortage(r) {
            const next = this.shortNext(r);
            if (!next) return;
            if (next === 'تم إبلاغ العميل' && r.Phone) {
                const msg = 'مرحباً ' + (r.Customer || '') + '، نود إبلاغك بتوفر ' + (r.Item || 'طلبك') + ' لدينا الآن. ' + this.shopName;
                window.open(this.waLink(r.Phone, msg.trim()), '_blank');
            }
            this.setShortageStatus(r, next);
        },
        cancelShortage(r) { this.showConfirm('إلغاء طلب «' + r.Item + '»؟', () => this.setShortageStatus(r, 'ملغي')); },
        /** Purchase draft from requests / short items (admin). */
        orderShortages(rows) {
            const lines = {};
            (rows || []).forEach(r => {
                const inv = r.Code && this.invByCode(r.Code);
                if (!inv) return;
                const isItem = r.Product_Name !== undefined; // an inventory row, not a customer request
                const code = String(inv.Code);
                lines[code] = lines[code] || { code: inv.Code, name: inv.Product_Name, cost: U.num(inv.Last_Cost || inv.Cost_Price), qty: 0 };
                lines[code].qty += isItem ? this.reorderQty(inv) : (U.num(r.Qty) || 1);
            });
            const items = Object.values(lines);
            if (!items.length) return this.showToast('لا توجد أصناف مرتبطة بالمخزون لطلبها — اربط الطلب بمنتج أولاً', 'warning');
            const sup = items.map(i => this.lastPurchaseOf(i.code)).find(x => x && x.supplierId);
            this.newPurchase(sup ? sup.supplierId : '');
            this.forms.purchase.items = items;
            this.forms.purchase.note = 'طلب نواقص';
            this.showToast('تم تجهيز فاتورة شراء بـ ' + items.length + ' صنف — راجع المورد والكميات');
        },

        // =================================================================
        // Maintenance: spare parts taken from stock
        // =================================================================
        maintParts(r) { return U.parseJSON(r && r.Parts_JSON, []) || []; },
        maintPays(r) { return U.parseJSON(r && r.Payments_JSON, []) || []; },
        /** What the repair customer still owes: before delivery the price minus deposits, after it what was left on account. */
        maintBalance(r) {
            if (!r) return 0;
            if (r.Collected) return Math.max(0, U.num(r.Due));
            if (/ملغي/.test(r.Status || '')) return 0;
            const price = r.Warranty_Of ? U.num(r.Final_Cost) : U.num(r.Final_Cost || r.Expected_Cost);
            return Math.max(0, Math.round((price - U.sum(this.maintPays(r), p => p.amount)) * 100) / 100);
        },
        maintPartSearch: '',
        maintQuick: { cost: '', paid: 'Cash', wallet: '' },
        async setMaintPrice(r, v) {
            const n = U.num(v);
            if (v === '' || n < 0 || n === U.num(r.Final_Cost || r.Expected_Cost)) return;
            await this.apiWrite('updateMaintenance', { id: r.ID, finalCost: n, note: 'تعديل السعر إلى ' + n }, 'تم حفظ السعر', 'تعذر حفظ السعر');
        },
        /** One row: a description (optional) and a cost, paid from the drawer, a wallet or not by the shop. */
        async quickMaintCost(r) {
            const q = this.maintQuick, cost = U.num(q.cost);
            if (!(cost > 0)) return this.showToast('اكتب التكلفة', 'error');
            if (q.paid === 'Wallet' && !q.wallet) return this.showToast('اختر المحفظة', 'error');
            const ok = await this.apiWrite('addMaintPart', { id: r.ID, external: true, name: this.maintPartSearch.trim() || 'تكلفة إصلاح', qty: 1, cost, method: q.paid, walletName: q.wallet }, 'تمت إضافة التكلفة', 'تعذرت الإضافة');
            if (ok !== false) { this.maintPartSearch = ''; q.cost = ''; }
        },
        get maintPartResults() {
            const q = String(this.maintPartSearch || '').trim().toLowerCase();
            if (!q) return [];
            return (this.data.Inventory || []).filter(p => String(p.Code).toLowerCase().includes(q) || String(p.Product_Name || '').toLowerCase().includes(q)).slice(0, 8);
        },
        openExternalPart(r) {
            const W = () => [['', '— اختر —']].concat(this.dynamicWallets.map(w => [w.name, w.name]));
            this.openGForm({
                title: 'قطعة غيار من خارج المخزون', icon: 'fa-screwdriver-wrench', okLabel: 'إضافة', data: { qty: 1, method: 'Cash' },
                intro: 'لقطعة اشتريتها لهذا الجهاز ولا تُسجَّل في المخزون. تُحسب تكلفتها على الإصلاح.',
                fields: [
                    { k: 'name', label: 'القطعة', req: true, ph: 'مثال: شاشة iPhone 11 أصلية' },
                    { k: 'qty', label: 'الكمية', type: 'number', req: true },
                    { k: 'cost', label: 'تكلفة القطعة الواحدة', type: 'number', req: true },
                    { k: 'method', label: 'دُفع ثمنها من', type: 'select', options: [['Cash', 'الدرج (نقدي)'], ['Wallet', 'محفظة'], ['None', 'لم تُدفع من المحل (دفعها المالك/الفني)']] },
                    { k: 'walletName', label: 'المحفظة', type: 'select', options: W, show: d => d.method === 'Wallet', req: true },
                    { k: 'supplier', label: 'المورد / المحل', ph: 'اختياري' }
                ],
                submit: d => this.apiWrite('addMaintPart', Object.assign({ id: r.ID, external: true }, d), 'تمت إضافة القطعة')
            });
        },
        openMaintPayment(r) {
            const bal = this.maintBalance(r), W = () => [['', '— اختر —']].concat(this.dynamicWallets.map(w => [w.name, w.name]));
            this.openGForm({
                title: r.Collected ? 'تحصيل المتبقي — ' + (r.Client_Name || '') : 'تسجيل عربون / دفعة مقدمة', icon: 'fa-hand-holding-dollar', okLabel: 'تحصيل',
                intro: (r.Collected ? 'المتبقي على العميل: ' : 'المتبقي من تكلفة الإصلاح: ') + U.money(bal),
                data: { amount: bal || '', method: 'Cash' },
                fields: [
                    { k: 'amount', label: 'المبلغ', type: 'number', req: true },
                    { k: 'method', label: 'طريقة الدفع', type: 'select', options: [['Cash', 'نقدي (الدرج)'], ['Wallet', 'محفظة إلكترونية']] },
                    { k: 'walletName', label: 'المحفظة', type: 'select', options: W, show: d => d.method === 'Wallet', req: true },
                    { k: 'note', label: 'ملاحظة' }
                ],
                submit: d => this.apiWrite('maintPayment', Object.assign({ id: r.ID }, d), 'تم تسجيل المبلغ')
            });
        },
        maintHeld(r) { return Math.round(U.sum(this.maintPays(r), p => p.amount) * 100) / 100; },
        get maintRefunding() { return !!(this.maintTarget && this.maintForm.status === 'ملغي' && !this.maintTarget.Collected && this.maintHeld(this.maintTarget) > 0); },
        maintPayKind(p) { return p.kind === 'refund' ? 'رد عربون' : p.kind === 'deposit' ? 'عربون' : p.kind === 'later' ? 'تحصيل متبقي' : 'عند التسليم'; },
        get maintDueAfter() {
            const r = this.maintTarget, f = this.maintForm;
            if (!r || !this.maintCollecting) return 0;
            const dep = U.sum(this.maintPays(r), p => p.amount);
            return Math.round((U.num(f.finalCost) - dep - U.num(f.collect)) * 100) / 100;
        },
        undoMaintCollection(r) {
            const amt = r.Payments_JSON ? U.sum(this.maintPays(r).filter(p => p.kind === 'delivery'), p => p.amount) : U.num(r.Paid_Amount);
            this.showConfirm('سُجّل تحصيل ' + U.money(amt) + ' لهذا الطلب قبل تسليم الجهاز. إلغاء هذا التحصيل يخصم المبلغ من الدرج/المحفظة ويعيد الطلب غير مُحصّل، ليُحصَّل عند التسليم الفعلي. متأكد؟',
                () => this.apiWrite('undoMaintCollection', { id: r.ID }, 'تم إلغاء التحصيل المبكر', 'تعذر الإلغاء'));
        },
        async addMaintPart(r, p) {
            this.maintPartSearch = '';
            await this.apiWrite('addMaintPart', { id: r.ID, code: p.Code, qty: 1 }, 'تم صرف القطعة من المخزون', 'تعذر صرف القطعة');
        },
        removeMaintPart(r, part) {
            this.showConfirm(part.external ? 'حذف القطعة الخارجية ' + part.name + (part.paid === 'Cash' || part.paid === 'Wallet' ? ' ورد ثمنها؟' : '؟') : 'إرجاع ' + part.name + ' للمخزون وحذفها من الطلب؟', () => this.apiWrite('removeMaintPart', { id: r.ID, key: part.key }, 'تمت إعادة القطعة للمخزون', 'تعذر الإرجاع'));
        }
    };
})();
