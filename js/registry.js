/* =====================================================================
   App & action registry (Odoo "ir.ui.menu" + "ir.actions" equivalent).
   - APPS: what shows on the home menu and in each app's top menu.
   - buildActions(app): view definitions rendered by js/engine.js.
     Action types: generic (columns/kanban → list & kanban views) or
     custom (template: '<name>' → hand-made screen in index.html).
   ===================================================================== */
window.APPS = [
    { id: 'dashboard', name: 'لوحة المعلومات', icon: 'fa-chart-line', color: '#017E84', menus: [{ action: 'dashboard.main', label: 'نظرة عامة' }] },
    { id: 'pos', name: 'نقطة البيع', icon: 'fa-cash-register', color: '#E46F78', need: 'sell', menus: [] },
    { id: 'sales', name: 'المبيعات', icon: 'fa-file-invoice-dollar', color: '#F1A33F', menus: [{ action: 'sales.orders', label: 'الفواتير' }, { action: 'sales.returns', label: 'المرتجعات' }, { action: 'sales.voided', label: 'الملغاة', admin: true }, { action: 'sales.promotions', label: 'العروض', admin: true, feature: 'promotions' }, { action: 'sales.coupons', label: 'الكوبونات', admin: true, feature: 'coupons' }, { action: 'sales.lines', label: 'تحليل المبيعات' }, { action: 'sales.reporting', label: 'التقارير', admin: true }, { action: 'sales.catalogRequests', label: 'طلبات الكتالوج', admin: true, feature: 'catalog' }] },
    { id: 'inventory', name: 'المخزون', icon: 'fa-boxes-stacked', color: '#7C6CBF', admin: true, perm: 'view_stock', menus: [{ action: 'inventory.products', label: 'المنتجات', worker: true }, { action: 'inventory.reorder', label: 'إعادة الطلب' }, { action: 'inventory.counts', label: 'الجرد' }, { action: 'inventory.serials', label: 'السيريال والضمان' }, { action: 'inventory.transfers', label: 'تحويلات الفروع' }, { action: 'inventory.valuation', label: 'تقييم المخزون' }, { action: 'inventory.reporting', label: 'التقارير', admin: true }] },
    { id: 'shortages', name: 'النواقص', icon: 'fa-clipboard-list', color: '#C2410C', feature: 'app_shortages', need: 'shortages', menus: [{ action: 'shortages.requests', label: 'طلبات العملاء' }, { action: 'shortages.items', label: 'أصناف ناقصة' }, { action: 'shortages.reporting', label: 'التقارير', admin: true }] },
    { id: 'maintenance', name: 'الصيانة', icon: 'fa-screwdriver-wrench', color: '#3E87C4', feature: 'app_maintenance', need: ['maintenance', 'maint_collect'], menus: [{ action: 'maintenance.requests', label: 'طلبات الصيانة' }, { action: 'maintenance.reporting', label: 'التقارير', admin: true }] },
    { id: 'customers', name: 'العملاء', icon: 'fa-address-book', color: '#E26B6B', admin: true, perm: 'view_customers', menus: [{ action: 'customers.list', label: 'العملاء', worker: true }, { action: 'customers.loyalty', label: 'نقاط الولاء', feature: 'loyalty', worker: true }, { action: 'customers.reporting', label: 'التقارير', admin: true }] },
    { id: 'installments', name: 'الأقساط', icon: 'fa-hand-holding-dollar', color: '#1AA39A', admin: true, feature: 'app_installments', perm: 'view_customers', menus: [{ action: 'installments.due', label: 'الاستحقاقات', worker: true }, { action: 'installments.contracts', label: 'العقود', worker: true }, { action: 'installments.reminders', label: 'التذكيرات والغرامات', feature: 'inst_plus' }, { action: 'installments.reporting', label: 'التقارير', admin: true }] },
    { id: 'purchases', name: 'المشتريات', icon: 'fa-truck-fast', color: '#E8913A', admin: true, menus: [{ action: 'purchases.orders', label: 'أوامر الشراء', feature: 'po' }, { action: 'purchases.invoices', label: 'فواتير المشتريات' }, { action: 'purchases.suggest', label: 'اقتراحات الشراء', feature: 'reorder' }, { action: 'purchases.returns', label: 'المرتجعات' }, { action: 'purchases.suppliers', label: 'الموردون' }, { action: 'purchases.reporting', label: 'التقارير', admin: true }] },
    { id: 'wallets', name: 'المحافظ', icon: 'fa-wallet', color: '#2D9C5A', feature: 'app_wallets', need: 'wallets', menus: [{ action: 'wallets.quick', label: 'عملية سريعة' }, { action: 'wallets.list', label: 'المحافظ' }, { action: 'wallets.transactions', label: 'الحركات' }, { action: 'wallets.report', label: 'التقارير' }] },
    { id: 'hr', name: 'الموظفون', icon: 'fa-id-card', color: '#0E7490', admin: true, feature: 'hr', menus: [{ action: 'hr.employees', label: 'الموظفون' }, { action: 'hr.attendance', label: 'الحضور والانصراف' }, { action: 'hr.tx', label: 'السلف والمكافآت' }, { action: 'hr.payroll', label: 'الرواتب' }] },
    { id: 'accounting', name: 'المحاسبة', icon: 'fa-scale-balanced', color: '#5A6ACF', admin: true, menus: [{ action: 'accounting.overview', label: 'الخزينة' }, { action: 'accounting.moves', label: 'القيود' }, { action: 'accounting.reports', label: 'التقارير المالية' }, { action: 'accounting.aging', label: 'أعمار الديون' }, { action: 'accounting.banks', label: 'البنوك', feature: 'banks' }, { action: 'accounting.cheques', label: 'الشيكات', feature: 'banks' }, { action: 'accounting.assets', label: 'الأصول الثابتة', feature: 'assets' }, { action: 'accounting.budget', label: 'الموازنة', feature: 'budget' }, { action: 'accounting.chart', label: 'دليل الحسابات' }, { action: 'accounting.journal', label: 'حركة النقدية' }, { action: 'accounting.expenses', label: 'المصروفات' }, { action: 'accounting.shifts', label: 'الورديات' }, { action: 'accounting.close', label: 'إقفال السنة', feature: 'year_close' }, { action: 'accounting.reporting', label: 'التقارير', admin: true }] },
    { id: 'reports', name: 'التقارير', icon: 'fa-chart-pie', color: '#B5527F', admin: true, menus: [{ action: 'reports.center', label: 'كل التقارير' }, { action: 'reports.profit', label: 'الأرباح' }, { action: 'reports.products', label: 'تحليل المنتجات' }, { action: 'reports.sellers', label: 'البائعون والعمولات' }] },
    { id: 'settings', name: 'الإعدادات', icon: 'fa-gear', color: '#6B7280', admin: true, menus: [{ action: 'settings.general', label: 'عام' }, { action: 'settings.features', label: 'الخصائص' }, { action: 'settings.users', label: 'المستخدمون' }, { action: 'settings.audit', label: 'سجل التدقيق' }] }
];

window.RegistryMixin = {
    apps: window.APPS,
    actions: {},
    appById(id) { return this.apps.find(a => a.id === id); },
    get visibleApps() {
        const q = U.norm(this.homeSearch.trim());
        return this.apps.filter(a => this.appAllowed(a) && (!q || U.norm(a.name).includes(q)));
    },
    appBadge(id) {
        switch (id) {
            case 'inventory': return this.shortagesCount;
            case 'shortages': return this.shortActionCount;
            case 'installments': return this.dueTodayCount;
            case 'maintenance': return (this.data.Maintenance || []).filter(r => this.maintStageIndex(r) === 3).length;
            case 'pos': return this.cart.length;
            case 'wallets': return this.walletAlerts.length;
            case 'purchases': return this.feat('po') ? (this.data.PurchaseOrders || []).filter(p => ['مؤكد', 'استلام جزئي'].includes(p.Status) && p.Expected_Date && p.Expected_Date < U.today()).length : 0;
            case 'accounting': return this.feat('banks') ? this.chequesDue.length : 0;
            default: return 0;
        }
    },
    appIconStyle(a) {
        const n = parseInt(a.color.slice(1), 16);
        const dark = '#' + [16, 8, 0].map(s => Math.round(((n >> s) & 255) * 0.72).toString(16).padStart(2, '0')).join('');
        return `background: linear-gradient(135deg, ${a.color} 0%, ${dark} 100%)`;
    },

    buildActions() {
        const app = this;
        const money = (key, label, extra = {}) => Object.assign({ key, label, type: 'money', sum: true }, extra);
        const defs = [
            // ------------------------------------------------------------- Dashboard
            { id: 'dashboard.main', app: 'dashboard', title: 'لوحة المعلومات', template: 'dashboard' },

            // ------------------------------------------------------------- Sales
            {
                id: 'sales.orders', app: 'sales', title: 'الفواتير', views: ['list', 'kanban'],
                records: () => app.data.Sales || [],
                searchFields: ['Customer', r => app.saleRef(r), 'Invoice_ID', 'User', 'Payment_Type'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [
                    { id: 'cash', label: 'كاش', group: 'pay', fn: r => r.Payment_Type === 'Cash' },
                    { id: 'wallet', label: 'محفظة', group: 'pay', fn: r => r.Payment_Type === 'Wallet' },
                    { id: 'credit', label: 'آجل', group: 'pay', fn: r => r.Payment_Type === 'Credit' },
                    { id: 'inst', label: 'تقسيط', group: 'pay', fn: r => r.Payment_Type === 'Installment' },
                    { id: 'due', label: 'عليها مديونية', group: 'due', fn: r => app.saleDue(r) > 0 }
                ],
                groupBys: [
                    { id: 'pay', label: 'طريقة الدفع', fn: r => app.PAY_LABELS[r.Payment_Type] || r.Payment_Type || 'أخرى' },
                    { id: 'customer', label: 'العميل', fn: r => r.Customer || 'عميل نقدي' },
                    { id: 'user', label: 'البائع', fn: r => r.User || r.auditUser || 'غير محدد' },
                    { id: 'day', label: 'اليوم', fn: r => U.toDayKey(r.Date), sortDesc: true }
                ],
                columns: [
                    { key: 'ref', label: 'الرقم', value: r => app.saleRef(r), cls: 'fw-semibold' },
                    { key: 'Date', label: 'التاريخ', type: 'datetime' },
                    { key: 'Customer', label: 'العميل', value: r => r.Customer || 'عميل نقدي' },
                    { key: 'User', label: 'البائع', value: r => r.User || r.auditUser || '', mobile: false },
                    { key: 'Payment_Type', label: 'الدفع', type: 'badge', badge: r => app.payBadge(r.Payment_Type) },
                    money('Total', 'الإجمالي', { value: r => U.num(r.Total) }),
                    money('due', 'المتبقي', { value: r => app.saleDue(r), mobile: false })
                ],
                rowClass: r => app.saleDue(r) > 0 ? 'row-danger' : '',
                kanban: {
                    title: r => r.Customer || 'عميل نقدي',
                    sub: r => app.saleRef(r) + ' • ' + U.datetime(r.Date),
                    badge: r => app.payBadge(r.Payment_Type),
                    amount: r => U.money(r.Total),
                    color: r => app.saleDue(r) > 0 ? 'danger' : ''
                },
                open: r => app.openSale(r),
                create: { label: 'نقطة البيع', fn: () => app.openPos() }
            },
            {
                id: 'sales.lines', app: 'sales', title: 'تحليل المبيعات', views: ['list'],
                records: () => {
                    const out = [];
                    (app.data.Sales || []).forEach(s => app.saleItems(s).forEach((it, i) => {
                        const inv = app.invByCode(it.code);
                        const cost = app.lineCost(it);
                        out.push({ _k: s._i + '-' + i, sale: s, Date: s.Date, ref: app.saleRef(s), customer: s.Customer || 'عميل نقدي', name: inv ? inv.Product_Name : (it.name || it.code), code: it.code, category: inv ? (inv.Category || 'غير مصنف') : 'غير مصنف', qty: U.num(it.qty), price: U.num(it.price), total: U.num(it.price) * U.num(it.qty), profit: (U.num(it.price) - cost) * U.num(it.qty), user: s.User || '' });
                    }));
                    return out;
                },
                searchFields: ['name', 'code', 'customer', 'ref', 'category'],
                dateField: 'Date',
                defaultFilters: ['_d_month'],
                defaultGroupBy: 'category',
                defaultSort: { key: 'Date', dir: 'desc' },
                groupBys: [
                    { id: 'category', label: 'التصنيف', fn: r => r.category },
                    { id: 'product', label: 'المنتج', fn: r => r.name },
                    { id: 'customer', label: 'العميل', fn: r => r.customer },
                    { id: 'user', label: 'البائع', fn: r => r.user || 'غير محدد' },
                    { id: 'day', label: 'اليوم', fn: r => U.toDayKey(r.Date), sortDesc: true },
                    { id: 'month', label: 'الشهر', fn: r => U.toDayKey(r.Date).slice(0, 7), sortDesc: true }
                ],
                columns: [
                    { key: 'Date', label: 'التاريخ', type: 'date' },
                    { key: 'ref', label: 'الفاتورة', mobile: false },
                    { key: 'name', label: 'المنتج', cls: 'fw-semibold' },
                    { key: 'category', label: 'التصنيف', mobile: false },
                    { key: 'qty', label: 'الكمية', type: 'number', sum: true },
                    money('total', 'المبيعات'),
                    money('profit', 'الربح', { admin: true })
                ],
                open: r => app.openSale(r.sale)
            },

            {
                id: 'sales.voided', app: 'sales', title: 'الفواتير الملغاة', views: ['list'],
                records: () => app.data.VoidedSales || [],
                searchFields: ['Customer', r => app.saleRef(r), 'Invoice_ID', 'Voided_By', 'Void_Reason'],
                dateField: 'Date',
                defaultSort: { key: 'Voided_At', dir: 'desc' },
                groupBys: [{ id: 'by', label: 'ألغاها', fn: r => r.Voided_By || '—' }, { id: 'seller', label: 'البائع', fn: r => r.User || '—' }, { id: 'reason', label: 'السبب', fn: r => r.Void_Reason || 'بدون سبب' }, { id: 'month', label: 'الشهر', fn: r => U.toDayKey(r.Date).slice(0, 7), sortDesc: true }],
                columns: [
                    { key: 'ref', label: 'الرقم', value: r => app.saleRef(r), cls: 'fw-semibold' },
                    { key: 'Date', label: 'تاريخ الفاتورة', type: 'datetime' },
                    { key: 'Customer', label: 'العميل', value: r => r.Customer || 'عميل نقدي' },
                    { key: 'Voided_At', label: 'تاريخ الإلغاء', type: 'datetime', mobile: false },
                    { key: 'Voided_By', label: 'ألغاها', mobile: false },
                    { key: 'Void_Reason', label: 'السبب', mobile: false },
                    money('Total', 'الإجمالي', { value: r => U.num(r.Total) })
                ],
                open: r => app.openSale(r)
            },
            {
                id: 'sales.returns', app: 'sales', title: 'المرتجعات', views: ['list', 'kanban'],
                records: () => app.data.Returns || [],
                searchFields: ['ID', 'Doc_No', 'Invoice_ID', 'Customer', 'Reason', 'User', r => app.invoiceNo(r.Invoice_ID)],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [
                    { id: 'cash', label: 'رد نقدي', group: 'm', fn: r => r.Refund_Method === 'Cash' },
                    { id: 'wallet', label: 'رد محفظة', group: 'm', fn: r => r.Refund_Method === 'Wallet' },
                    { id: 'debt', label: 'خصم مديونية', group: 'm', fn: r => r.Refund_Method === 'Debt' }
                ],
                groupBys: [{ id: 'method', label: 'طريقة الرد', fn: r => app.REFUND_LABELS[r.Refund_Method] || r.Refund_Method }, { id: 'customer', label: 'العميل', fn: r => r.Customer || 'عميل نقدي' }, { id: 'month', label: 'الشهر', fn: r => U.toDayKey(r.Date).slice(0, 7), sortDesc: true }],
                columns: [
                    { key: 'ref', label: 'الرقم', value: r => app.docRef(r), cls: 'fw-semibold' },
                    { key: 'Date', label: 'التاريخ', type: 'datetime' },
                    { key: 'Invoice_ID', label: 'الفاتورة', value: r => app.invoiceNo(r.Invoice_ID) },
                    { key: 'Customer', label: 'العميل', value: r => r.Customer || 'عميل نقدي' },
                    { key: 'method', label: 'الرد', type: 'badge', badge: r => ({ text: app.REFUND_LABELS[r.Refund_Method] || r.Refund_Method, cls: r.Refund_Method === 'Debt' ? 'badge-warning' : 'badge-info' }), mobile: false },
                    { key: 'Reason', label: 'السبب', mobile: false },
                    money('Total', 'القيمة', { value: r => U.num(r.Total) })
                ],
                kanban: { title: r => r.Customer || 'عميل نقدي', sub: r => (r.Invoice_ID || '') + ' • ' + U.datetime(r.Date), amount: r => U.money(r.Total), badge: r => ({ text: app.REFUND_LABELS[r.Refund_Method] || r.Refund_Method, cls: 'badge-info' }), color: () => 'warning' },
                open: r => app.openReturnRec(r)
            },

            // ------------------------------------------------------------- Inventory
            {
                id: 'inventory.products', app: 'inventory', title: 'المنتجات', views: ['kanban', 'list'], defaultView: 'list',
                records: () => app.data.Inventory || [],
                searchFields: ['Product_Name', 'Code', 'Barcode', 'Category'],
                defaultSort: { key: 'Product_Name', dir: 'asc' },
                filters: [
                    { id: 'short', label: 'النواقص', group: 'stock', fn: r => app.isShort(r) },
                    { id: 'out', label: 'نفد من المخزون', group: 'stock', fn: r => U.num(r.Stock) <= 0 },
                    { id: 'avail', label: 'متوفر', group: 'stock', fn: r => U.num(r.Stock) > 0 },
                    { id: 'new', label: 'هواتف جديدة', group: 'cat', fn: r => r.Category === 'هاتف جديد' },
                    { id: 'used', label: 'هواتف مستعملة', group: 'cat', fn: r => r.Category === 'هاتف مستعمل' },
                    { id: 'gen', label: 'أصناف عامة', group: 'cat', fn: r => !String(r.Category || '').includes('هاتف') }
                ],
                groupBys: [{ id: 'category', label: 'التصنيف', fn: r => r.Category || 'غير مصنف' }],
                columns: [
                    { key: 'Code', label: 'الكود', cls: 'text-muted ltr' },
                    { key: 'Product_Name', label: 'المنتج', cls: 'fw-semibold' },
                    { key: 'Category', label: 'التصنيف', type: 'badge', badge: r => ({ text: r.Category || 'غير مصنف', cls: 'badge-brand' }), mobile: false },
                    { key: 'Stock', label: 'الكمية', type: 'number', sum: true },
                    money('Cost_Price', 'التكلفة', { admin: true, sum: false, mobile: false }),
                    money('Selling_Price', 'سعر البيع', { sum: false }),
                    money('value', 'قيمة المخزون', { admin: true, value: r => U.num(r.Stock) * U.num(r.Cost_Price), mobile: false })
                ],
                rowClass: r => U.num(r.Stock) <= 0 ? 'row-danger' : app.isShort(r) ? 'row-warning' : '',
                kanban: {
                    avatar: r => r.Product_Name, look: true,
                    title: r => r.Product_Name,
                    sub: r => (r.Code || '') + ' • ' + (r.Category || ''),
                    amount: r => U.money(r.Selling_Price),
                    badge: r => U.num(r.Stock) <= 0 ? { text: 'نفد', cls: 'badge-danger' } : app.isShort(r) ? { text: 'متاح: ' + r.Stock + ' (ناقص)', cls: 'badge-warning' } : { text: 'متاح: ' + r.Stock, cls: 'badge-success' },
                    color: r => U.num(r.Stock) <= 0 ? 'danger' : app.isShort(r) ? 'warning' : ''
                },
                open: r => app.openProduct(r),
                create: { label: 'جديد', fn: () => app.newProduct() },
                menuItems: [
                    { label: 'طباعة ملصقات باركود للنتائج', icon: 'fa-barcode', fn: () => app.openLabels(app.processed.all) },
                    { label: 'فاتورة شراء للنواقص', icon: 'fa-truck', fn: () => app.createReorderPurchase() }
                ]
            },
            {
                id: 'inventory.reorder', app: 'inventory', title: 'إعادة الطلب', views: ['list', 'kanban'],
                records: () => (app.data.Inventory || []).filter(i => app.isShort(i)),
                searchFields: ['Product_Name', 'Code', 'Barcode', 'Category'],
                defaultSort: { key: 'Stock', dir: 'asc' },
                groupBys: [{ id: 'category', label: 'التصنيف', fn: r => r.Category || 'غير مصنف' }],
                columns: [
                    { key: 'Code', label: 'الكود', cls: 'text-muted ltr', mobile: false },
                    { key: 'Product_Name', label: 'المنتج', cls: 'fw-semibold' },
                    { key: 'Stock', label: 'المتاح', type: 'number' },
                    { key: 'Min_Stock', label: 'حد الطلب', type: 'number', value: r => U.num(r.Min_Stock || 1) },
                    { key: 'suggest', label: 'الكمية المقترحة', type: 'number', value: r => app.reorderQty(r), sum: true },
                    money('cost', 'التكلفة المتوقعة', { value: r => app.reorderQty(r) * U.num(r.Cost_Price), admin: true })
                ],
                rowClass: r => U.num(r.Stock) <= 0 ? 'row-danger' : 'row-warning',
                kanban: { title: r => r.Product_Name, sub: r => 'المتاح ' + U.int(r.Stock) + ' • الحد ' + U.int(r.Min_Stock || 1), amount: r => 'اطلب ' + app.reorderQty(r), color: r => U.num(r.Stock) <= 0 ? 'danger' : 'warning' },
                open: r => app.openProduct(r),
                create: { label: 'إنشاء فاتورة شراء', fn: () => app.createReorderPurchase(app.processed.all) }
            },
            {
                id: 'inventory.counts', app: 'inventory', title: 'الجرد', views: ['list', 'kanban'],
                records: () => app.data.StockCounts || [],
                searchFields: ['ID', 'User', 'Note'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [{ id: 'applied', label: 'تمت التسوية', group: 'a', fn: r => /true/i.test(String(r.Applied)) }, { id: 'draft', label: 'بدون تسوية', group: 'a', fn: r => !/true/i.test(String(r.Applied)) }, { id: 'short', label: 'به عجز', fn: r => U.num(r.Diff_Qty) < 0 }],
                groupBys: [{ id: 'user', label: 'بواسطة', fn: r => r.User || '—' }, { id: 'state', label: 'الحالة', fn: r => /true/i.test(String(r.Applied)) ? 'تمت التسوية' : 'بدون تسوية' }, { id: 'month', label: 'الشهر', fn: r => U.toDayKey(r.Date).slice(0, 7), sortDesc: true }],
                columns: [
                    { key: 'ID', label: 'الرقم', cls: 'fw-semibold' },
                    { key: 'Date', label: 'التاريخ', type: 'datetime' },
                    { key: 'User', label: 'بواسطة', mobile: false },
                    { key: 'lines', label: 'البنود', type: 'number', value: r => app.countLines(r).length, mobile: false },
                    { key: 'Applied', label: 'الحالة', type: 'badge', badge: r => /true/i.test(String(r.Applied)) ? { text: 'تمت التسوية', cls: 'badge-success' } : { text: 'بدون تسوية', cls: 'badge-info' } },
                    { key: 'Diff_Qty', label: 'فرق الكمية', type: 'number', value: r => U.num(r.Diff_Qty), sum: true },
                    money('Diff_Value', 'فرق القيمة', { value: r => U.num(r.Diff_Value), admin: true })
                ],
                rowClass: r => U.num(r.Diff_Qty) < 0 ? 'row-danger' : '',
                kanban: { title: r => r.ID, sub: r => U.datetime(r.Date) + ' • ' + (r.User || ''), amount: r => U.money(r.Diff_Value), color: r => U.num(r.Diff_Qty) < 0 ? 'danger' : 'success' },
                open: r => app.openCountRec(r),
                create: { label: 'جرد جديد', fn: () => app.newCount() }
            },
            {
                id: 'inventory.serials', app: 'inventory', title: 'السيريال والضمان', views: ['list', 'kanban'],
                records: () => app.data.Serials || [],
                searchFields: ['Serial', 'Product_Name', 'Code', 'Customer', 'Invoice_ID'],
                dateField: r => r.Sold_Date || r.Added_Date,
                defaultSort: { key: 'Added_Date', dir: 'desc' },
                filters: [
                    { id: 'stock', label: 'بالمخزون', group: 's', fn: r => r.Status === 'InStock' },
                    { id: 'sold', label: 'مباع', group: 's', fn: r => r.Status === 'Sold' },
                    { id: 'returned', label: 'مرتجع', group: 's', fn: r => r.Status === 'Returned' },
                    { id: 'warranty', label: 'في الضمان', group: 'w', fn: r => !!app.warrantyState(r).active },
                    { id: 'expired', label: 'انتهى الضمان', group: 'w', fn: r => r.Status === 'Sold' && r.Warranty_End && !app.warrantyState(r).active }
                ],
                groupBys: [{ id: 'status', label: 'الحالة', fn: r => app.warrantyState(r).text.replace(/ \(.*/, '') }, { id: 'product', label: 'المنتج', fn: r => r.Product_Name || r.Code }],
                columns: [
                    { key: 'Serial', label: 'IMEI / السيريال', cls: 'ltr fw-semibold' },
                    { key: 'Product_Name', label: 'المنتج' },
                    { key: 'Customer', label: 'العميل', mobile: false },
                    { key: 'Invoice_ID', label: 'الفاتورة', mobile: false },
                    { key: 'Added_Date', label: 'الإضافة', type: 'date', mobile: false },
                    { key: 'Warranty_End', label: 'نهاية الضمان', type: 'date', mobile: false },
                    { key: 'state', label: 'الحالة', type: 'badge', badge: r => app.warrantyState(r) }
                ],
                kanban: { title: r => r.Serial, sub: r => (r.Product_Name || '') + (r.Customer ? ' • ' + r.Customer : ''), badge: r => app.warrantyState(r) },
                open: r => { const p = app.invByCode(r.Code); if (p && app.isAdmin) app.openProduct(p); },
                create: { label: 'فحص الضمان', fn: () => app.openWarranty() }
            },
            {
                id: 'inventory.transfers', app: 'inventory', title: 'تحويلات الفروع', views: ['list', 'kanban'],
                records: () => app.data.Transfers || [],
                searchFields: ['ID', 'From', 'To', 'User', 'Note'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                groupBys: [{ id: 'from', label: 'من فرع', fn: r => r.From }, { id: 'to', label: 'إلى فرع', fn: r => r.To }],
                columns: [
                    { key: 'ID', label: 'الرقم', cls: 'fw-semibold' },
                    { key: 'Date', label: 'التاريخ', type: 'datetime' },
                    { key: 'From', label: 'من' },
                    { key: 'To', label: 'إلى' },
                    { key: 'qty', label: 'الكمية', type: 'number', sum: true, value: r => U.sum(U.parseJSON(r.Items_JSON, []) || [], i => i.qty) },
                    { key: 'User', label: 'بواسطة', mobile: false }
                ],
                kanban: { title: r => r.From + ' ← ' + r.To, sub: r => r.ID + ' • ' + U.datetime(r.Date), amount: r => U.int(U.sum(U.parseJSON(r.Items_JSON, []) || [], i => i.qty)) + ' قطعة' },
                open: r => app.openTransferRec(r),
                create: { label: 'تحويل جديد', fn: () => app.newTransfer() }
            },
            { id: 'inventory.valuation', app: 'inventory', title: 'تقييم المخزون', template: 'valuation' },

            // ------------------------------------------------------------- Maintenance
            {
                id: 'maintenance.requests', app: 'maintenance', title: 'طلبات الصيانة', views: ['kanban', 'list'],
                records: () => app.data.Maintenance || [],
                searchFields: ['Client_Name', 'Phone_Number', 'Phone_Type', 'Issue', 'ID'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                chips: { fn: r => (/ملغي/.test(r.Status || '') ? 'ملغي' : app.MAINT_STAGES[app.maintStageIndex(r)]), order: app.MAINT_STAGES.concat(['ملغي']) },
                filters: [
                    { id: 'open', label: 'قيد العمل', group: 's', fn: r => app.maintStageIndex(r) < 3 },
                    { id: 'ready', label: 'جاهز للتسليم', group: 's', fn: r => app.maintStageIndex(r) === 3 },
                    { id: 'done', label: 'تم التسليم', group: 's', fn: r => app.maintStageIndex(r) === 4 },
                    { id: 'early', label: 'مُحصّل قبل التسليم (للمراجعة)', group: 'r', fn: r => !!r.Collected && !app.isDeliveredStatus(r.Status) }
                ],
                groupBys: [
                    { id: 'status', label: 'الحالة', fn: r => (/ملغي/.test(r.Status || '') ? 'ملغي' : app.MAINT_STAGES[app.maintStageIndex(r)]), order: app.MAINT_STAGES.concat(['ملغي']) },
                    { id: 'model', label: 'الموديل', fn: r => r.Phone_Type || 'غير محدد' },
                    { id: 'day', label: 'تاريخ الاستلام', fn: r => U.toDayKey(r.Date) || 'غير محدد', sortDesc: true }
                ],
                columns: [
                    { key: 'ID', label: 'الرقم', value: r => r.ID || ('#' + (r._i + 1)), mobile: false },
                    { key: 'Date', label: 'الاستلام', type: 'date' },
                    { key: 'Client_Name', label: 'العميل', cls: 'fw-semibold' },
                    { key: 'Phone_Number', label: 'الهاتف', cls: 'ltr', mobile: false },
                    { key: 'Phone_Type', label: 'الجهاز' },
                    { key: 'Issue', label: 'العطل', mobile: false },
                    { key: 'Status', label: 'الحالة', type: 'badge', badge: r => app.maintBadge(r) },
                    money('Expected_Cost', 'التكلفة', { value: r => U.num(r.Final_Cost || r.Expected_Cost) })
                ],
                kanban: {
                    title: r => r.Phone_Type || 'جهاز',
                    sub: r => (r.Client_Name || '') + (r.Phone_Number ? ' • ' + r.Phone_Number : ''),
                    body: r => r.Issue,
                    badge: r => app.maintBadge(r),
                    amount: r => (r.Final_Cost || r.Expected_Cost) ? U.money(r.Final_Cost || r.Expected_Cost) : ''
                },
                rowButton: { label: 'المرحلة التالية', icon: 'fa-forward-step', show: r => app.maintStageIndex(r) < 4 && !/ملغي/.test(r.Status || ''), fn: r => app.openMaintStatus(r, app.MAINT_STAGES[app.maintStageIndex(r) + 1]) },
                open: r => app.openMaintenance(r),
                create: { label: 'استلام جهاز', fn: () => app.newMaintenance() }
            },

            // ------------------------------------------------------------- Shortages
            {
                id: 'sales.catalogRequests', app: 'sales', title: 'طلبات الكتالوج', views: ['list', 'kanban'],
                records: () => app.data.CatalogRequests || [],
                searchFields: ['Item', 'Name', 'Phone', 'Note', 'Admin_Note'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                chips: { fn: r => r.Status || 'جديد', order: app.CATALOG_REQ_STATUSES },
                groupBys: [
                    { id: 'status', label: 'الحالة', fn: r => r.Status || 'جديد', order: app.CATALOG_REQ_STATUSES },
                    { id: 'item', label: 'المنتج المطلوب', fn: r => r.Item || 'غير محدد' },
                    { id: 'day', label: 'التاريخ', fn: r => U.toDayKey(r.Date) || 'غير محدد', sortDesc: true }
                ],
                columns: [
                    { key: 'Date', label: 'التاريخ', type: 'datetime' },
                    { key: 'Item', label: 'المنتج المطلوب', cls: 'fw-semibold' },
                    { key: 'Qty', label: 'الكمية', type: 'number', mobile: false },
                    { key: 'Name', label: 'العميل' },
                    { key: 'Phone', label: 'الهاتف', cls: 'ltr' },
                    { key: 'Note', label: 'ملاحظة', mobile: false },
                    { key: 'Status', label: 'الحالة', type: 'badge', badge: r => app.catReqBadge(r) }
                ],
                rowClass: r => (r.Status || 'جديد') === 'جديد' ? 'row-warning' : '',
                kanban: {
                    title: r => r.Item,
                    sub: r => (r.Name || 'عميل') + ' • ' + (r.Phone || ''),
                    body: r => r.Note,
                    badge: r => app.catReqBadge(r),
                    amount: r => 'الكمية ' + U.int(r.Qty || 1)
                },
                rowButton: { label: 'واتساب', icon: 'fa-comments', show: r => !!r.Phone, fn: r => { window.open(app.catReqWhatsApp(r), '_blank'); if ((r.Status || 'جديد') === 'جديد') app.setCatalogReq(r, { status: 'تم التواصل' }, 'تم تسجيل التواصل'); } },
                open: r => app.openCatalogRequest(r)
            },
            {
                id: 'shortages.requests', app: 'shortages', title: 'طلبات النواقص', views: ['list', 'kanban'],
                records: () => app.data.Shortages || [],
                searchFields: ['Item', 'Code', 'Customer', 'Phone', 'Note', 'User'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                defaultFilters: ['open'],
                filters: [
                    { id: 'open', label: 'مفتوحة', group: 's', fn: r => app.shortIsOpen(r) },
                    { id: 'new', label: 'مطلوب', group: 's', fn: r => (r.Status || 'مطلوب') === 'مطلوب' },
                    { id: 'arrived', label: 'وصل — أبلغ العميل', group: 's', fn: r => r.Status === 'وصل' },
                    { id: 'closed', label: 'مغلقة', group: 's', fn: r => !app.shortIsOpen(r) },
                    { id: 'mine', label: 'فرعي', group: 'b', fn: r => (r.Store || '') === app.currentStore }
                ],
                groupBys: [
                    { id: 'item', label: 'الصنف', fn: r => r.Item || 'غير محدد' },
                    { id: 'status', label: 'الحالة', fn: r => r.Status || 'مطلوب', order: app.SHORT_STATUSES },
                    { id: 'store', label: 'الفرع', fn: r => r.Store || 'غير محدد' },
                    { id: 'day', label: 'التاريخ', fn: r => U.toDayKey(r.Date) || 'غير محدد', sortDesc: true }
                ],
                columns: [
                    { key: 'Date', label: 'التاريخ', type: 'date' },
                    { key: 'Item', label: 'الصنف المطلوب', cls: 'fw-semibold' },
                    { key: 'Qty', label: 'الكمية', type: 'number', sum: true },
                    { key: 'Customer', label: 'العميل' },
                    { key: 'Phone', label: 'الهاتف', cls: 'ltr', mobile: false },
                    { key: 'stock', label: 'المتاح الآن', type: 'number', mobile: false, value: r => { const i = r.Code && app.invByCode(r.Code); return i ? U.num(i.Stock) : ''; } },
                    { key: 'Store', label: 'الفرع', mobile: false },
                    { key: 'Status', label: 'الحالة', type: 'badge', badge: r => app.shortBadge(r) }
                ],
                rowClass: r => r.Status === 'وصل' ? 'row-success' : (r.Status || 'مطلوب') === 'مطلوب' ? 'row-warning' : '',
                kanban: {
                    title: r => r.Item,
                    sub: r => (r.Customer || 'بدون عميل') + (r.Phone ? ' • ' + r.Phone : ''),
                    body: r => r.Note,
                    badge: r => app.shortBadge(r),
                    amount: r => 'الكمية ' + U.int(r.Qty || 1),
                    avatar: r => r.Item,
                    color: r => r.Status === 'وصل' ? 'success' : (r.Status || 'مطلوب') === 'مطلوب' ? 'danger' : ''
                },
                rowButton: { label: 'المرحلة التالية', icon: 'fa-forward-step', show: r => !!app.shortNext(r), fn: r => app.advanceShortage(r) },
                open: r => app.openShortage(r),
                create: { label: 'تسجيل طلب', all: true, fn: () => app.newShortage() },
                menuItems: [
                    { label: 'فاتورة شراء للطلبات المعروضة', icon: 'fa-truck', admin: true, fn: () => app.orderShortages(app.processed.all.filter(r => (r.Status || 'مطلوب') === 'مطلوب')) }
                ]
            },
            {
                id: 'shortages.items', app: 'shortages', title: 'أصناف ناقصة', views: ['list', 'kanban'],
                records: () => (app.data.Inventory || []).filter(i => app.isShort(i)),
                searchFields: ['Product_Name', 'Code', 'Barcode', 'Category'],
                defaultSort: { key: 'Stock', dir: 'asc' },
                filters: [
                    { id: 'out', label: 'نفد', group: 's', fn: r => U.num(r.Stock) <= 0 },
                    { id: 'low', label: 'تحت الحد', group: 's', fn: r => U.num(r.Stock) > 0 },
                    { id: 'asked', label: 'عليه طلبات عملاء', group: 'd', fn: r => app.shortDemand(r) > 0 }
                ],
                groupBys: [
                    { id: 'supplier', label: 'آخر مورد', fn: r => (app.lastPurchaseOf(r.Code) || {}).supplier || 'غير معروف' },
                    { id: 'category', label: 'التصنيف', fn: r => r.Category || 'غير مصنف' }
                ],
                columns: [
                    { key: 'Code', label: 'الكود', cls: 'text-muted ltr', mobile: false },
                    { key: 'Product_Name', label: 'المنتج', cls: 'fw-semibold' },
                    { key: 'Stock', label: 'المتاح', type: 'number' },
                    { key: 'Min_Stock', label: 'حد الطلب', type: 'number', value: r => U.num(r.Min_Stock || 1), mobile: false },
                    { key: 'demand', label: 'طلبات العملاء', type: 'number', value: r => app.shortDemand(r), sum: true },
                    { key: 'suggest', label: 'المقترح', type: 'number', value: r => app.reorderQty(r), sum: true },
                    { key: 'supplier', label: 'آخر مورد', value: r => (app.lastPurchaseOf(r.Code) || {}).supplier || '', mobile: false, admin: true },
                    money('cost', 'التكلفة المتوقعة', { value: r => app.reorderQty(r) * U.num(r.Last_Cost || r.Cost_Price), admin: true })
                ],
                rowClass: r => U.num(r.Stock) <= 0 ? 'row-danger' : 'row-warning',
                kanban: {
                    title: r => r.Product_Name,
                    sub: r => 'المتاح ' + U.int(r.Stock) + ' • الحد ' + U.int(r.Min_Stock || 1) + (app.shortDemand(r) ? ' • طلبات ' + app.shortDemand(r) : ''),
                    amount: r => 'اطلب ' + app.reorderQty(r),
                    badge: r => U.num(r.Stock) <= 0 ? { text: 'نفد', cls: 'badge-danger' } : { text: 'ناقص', cls: 'badge-warning' },
                    color: r => U.num(r.Stock) <= 0 ? 'danger' : 'warning'
                },
                rowButton: { label: 'طلب عميل', icon: 'fa-user-plus', show: () => true, fn: r => app.newShortage({ item: r.Product_Name, code: r.Code }) },
                open: r => app.isAdmin ? app.openProduct(r) : app.newShortage({ item: r.Product_Name, code: r.Code }),
                create: { label: 'إنشاء فاتورة شراء', fn: () => app.orderShortages(app.processed.all) }
            },

            // ------------------------------------------------------------- Customers
            {
                id: 'customers.list', app: 'customers', title: 'العملاء', views: ['kanban', 'list'],
                records: () => app.customers,
                searchFields: ['name', 'phone'],
                defaultSort: { key: 'debt', dir: 'desc' },
                groupBys: [{ id: 'status', label: 'حالة الحساب', fn: r => r.debt > 0 ? 'عليه مديونية' : 'خالص' }],
                columns: [
                    { key: 'name', label: 'العميل', cls: 'fw-semibold' },
                    { key: 'phone', label: 'الهاتف', cls: 'ltr' },
                    { key: 'invoices', label: 'الفواتير', type: 'number', mobile: false },
                    { key: 'lastDate', label: 'آخر شراء', type: 'date', mobile: false },
                    money('total', 'إجمالي المشتريات'),
                    money('paid', 'المدفوع', { mobile: false }),
                    money('debt', 'المديونية'),
                    money('limit', 'حد الائتمان', { value: r => r.limit, sum: false, mobile: false })
                ],
                filters: [
                    { id: 'debt', label: 'عليهم مديونية', group: 'd', fn: r => r.debt > 0 },
                    { id: 'clear', label: 'خالصين', group: 'd', fn: r => r.debt <= 0 },
                    { id: 'inst', label: 'لديهم عقود تقسيط', group: 'i', fn: r => r.contracts > 0 },
                    { id: 'over', label: 'تجاوزوا حد الائتمان', group: 'o', fn: r => r.overLimit }
                ],
                rowClass: r => r.overLimit ? 'row-danger' : r.debt > 0 ? 'row-warning' : '',
                kanban: {
                    avatar: r => r.name,
                    title: r => r.name,
                    sub: r => r.phone || 'بدون رقم',
                    badge: r => r.debt > 0 ? { text: 'مديونية ' + U.money(r.debt), cls: 'badge-danger' } : { text: 'خالص', cls: 'badge-success' },
                    amount: r => U.money(r.total),
                    color: r => r.debt > 0 ? 'danger' : ''
                },
                open: r => app.openCustomer(r),
                create: { label: 'عميل جديد', fn: () => app.openCustomerDialog() }
            },

            // ------------------------------------------------------------- Installments
            {
                id: 'installments.due', app: 'installments', title: 'الاستحقاقات', views: ['list', 'kanban'],
                records: () => app.allInstallmentsList,
                searchFields: ['customer', 'phone', 'invoiceId', 'contractId'],
                dateField: 'dueDate',
                defaultFilters: ['today', 'late'],
                defaultSort: { key: 'dueDate', dir: 'asc' },
                filters: [
                    { id: 'today', label: 'مستحقة اليوم', group: 's', fn: r => r.isToday },
                    { id: 'late', label: 'متأخرة', group: 's', fn: r => r.isLate },
                    { id: 'upcoming', label: 'قادمة', group: 's', fn: r => r.status !== 'Paid' && !r.isLate && !r.isToday },
                    { id: 'paid', label: 'مدفوعة', group: 's', fn: r => r.status === 'Paid' }
                ],
                groupBys: [
                    { id: 'customer', label: 'العميل', fn: r => r.customer },
                    { id: 'state', label: 'الحالة', fn: r => app.instLineState(r).text },
                    { id: 'month', label: 'شهر الاستحقاق', fn: r => String(r.dueDate || '').slice(0, 7) }
                ],
                columns: [
                    { key: 'dueDate', label: 'الاستحقاق', type: 'date' },
                    { key: 'customer', label: 'العميل', cls: 'fw-semibold' },
                    { key: 'phone', label: 'الهاتف', cls: 'ltr', mobile: false },
                    { key: 'sched', label: 'القسط', value: r => r.schedIndex + '/' + r.totalCount, mobile: false },
                    { key: 'invoiceId', label: 'الفاتورة', mobile: false },
                    { key: 'state', label: 'الحالة', type: 'badge', badge: r => app.instLineState(r) },
                    money('amount', 'المبلغ')
                ],
                rowClass: r => r.isLate ? 'row-danger' : r.status === 'Paid' ? 'row-muted' : '',
                rowButton: { label: 'تحصيل', icon: 'fa-hand-holding-dollar', show: r => r.status !== 'Paid', fn: r => app.openCollect(r.contract, r.amount) },
                menuItems: [{ label: 'تذكير واتساب للمتأخرين', icon: 'fa-brands fa-whatsapp', fn: () => app.openDialog('reminders') }],
                kanban: {
                    avatar: r => r.customer,
                    title: r => r.customer,
                    sub: r => 'قسط ' + r.schedIndex + '/' + r.totalCount + ' • ' + U.date(r.dueDate),
                    badge: r => app.instLineState(r),
                    amount: r => U.money(r.amount),
                    color: r => r.isLate ? 'danger' : r.isToday ? 'warning' : r.status === 'Paid' ? 'success' : ''
                },
                open: r => app.openContract(r.contract)
            },
            {
                id: 'installments.contracts', app: 'installments', title: 'عقود التقسيط', views: ['list', 'kanban'],
                records: () => app.data.Installments || [],
                searchFields: ['Customer', 'ID', 'Invoice_ID', 'Phone'],
                defaultFilters: ['running', 'late'],
                filters: [
                    { id: 'running', label: 'جارية', group: 's', fn: r => app.contractState(r).key === 'running' },
                    { id: 'late', label: 'متأخرة', group: 's', fn: r => app.contractState(r).key === 'late' },
                    { id: 'done', label: 'مسددة', group: 's', fn: r => app.contractState(r).key === 'done' }
                ],
                groupBys: [{ id: 'state', label: 'الحالة', fn: r => app.contractState(r).text }, { id: 'customer', label: 'العميل', fn: r => r.Customer }],
                columns: [
                    { key: 'ID', label: 'العقد', cls: 'fw-semibold' },
                    { key: 'Customer', label: 'العميل' },
                    { key: 'next', label: 'القسط القادم', value: r => (app.nextDue(r) || {}).dueDate || '', type: 'date', mobile: false },
                    { key: 'state', label: 'الحالة', type: 'badge', badge: r => app.contractState(r) },
                    money('Total', 'الإجمالي', { value: r => U.num(r.Total), mobile: false }),
                    money('Paid', 'المدفوع', { value: r => U.num(r.Paid), mobile: false }),
                    money('remaining', 'المتبقي', { value: r => app.contractRemaining(r) })
                ],
                rowClass: r => app.contractState(r).key === 'late' ? 'row-danger' : '',
                kanban: {
                    avatar: r => r.Customer,
                    title: r => r.Customer,
                    sub: r => 'عقد ' + r.ID + ' • المتبقي ' + U.money(app.contractRemaining(r)),
                    progress: r => U.num(r.Total) ? Math.min(100, U.num(r.Paid) / U.num(r.Total) * 100) : 0,
                    badge: r => app.contractState(r),
                    amount: r => U.money(r.Total),
                    color: r => ({ late: 'danger', done: 'success' })[app.contractState(r).key] || ''
                },
                open: r => app.openContract(r),
                create: { label: 'عقد جديد', fn: () => app.newContract() }
            },

            // ------------------------------------------------------------- Purchases
            {
                id: 'purchases.invoices', app: 'purchases', title: 'فواتير المشتريات', views: ['list', 'kanban'],
                records: () => app.data.Purchases || [],
                searchFields: [r => app.supplierName(r), 'Invoice_ID', 'ID', 'Doc_No', 'Note'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [
                    { id: 'cash', label: 'نقدي', group: 'p', fn: r => r.Payment_Type !== 'Credit' },
                    { id: 'credit', label: 'آجل', group: 'p', fn: r => r.Payment_Type === 'Credit' }
                ],
                groupBys: [{ id: 'supplier', label: 'المورد', fn: r => app.supplierName(r) }, { id: 'month', label: 'الشهر', fn: r => U.toDayKey(r.Date).slice(0, 7), sortDesc: true }],
                columns: [
                    { key: 'ref', label: 'الرقم', value: r => r.Doc_No || r.Invoice_ID || r.ID || ('#' + (r._i + 1)), cls: 'fw-semibold' },
                    { key: 'Date', label: 'التاريخ', type: 'date' },
                    { key: 'supplier', label: 'المورد', value: r => app.supplierName(r) },
                    { key: 'Payment_Type', label: 'الدفع', type: 'badge', badge: r => r.Payment_Type === 'Credit' ? { text: 'آجل', cls: 'badge-danger' } : { text: 'نقدي', cls: 'badge-success' } },
                    money('Total', 'الإجمالي', { value: r => U.num(r.Total) }),
                    money('Paid', 'المدفوع', { value: r => U.num(r.Paid), mobile: false })
                ],
                kanban: {
                    avatar: r => app.supplierName(r),
                    title: r => app.supplierName(r),
                    sub: r => (r.Doc_No || r.Invoice_ID || r.ID || '') + ' • ' + U.date(r.Date),
                    badge: r => r.Payment_Type === 'Credit' ? { text: 'آجل', cls: 'badge-danger' } : { text: 'نقدي', cls: 'badge-success' },
                    amount: r => U.money(r.Total)
                },
                open: r => app.openPurchase(r),
                create: { label: 'جديد', fn: () => app.newPurchase() }
            },
            {
                id: 'purchases.returns', app: 'purchases', title: 'مرتجعات المشتريات', views: ['list'],
                records: () => app.data.PurchaseReturns || [],
                searchFields: ['ID', 'Doc_No', 'Supplier_Name', 'Reason', 'User'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [{ id: 'cash', label: 'استرداد نقدي', group: 'm', fn: r => r.Refund_Method === 'Cash' }, { id: 'acc', label: 'خصم من الحساب', group: 'm', fn: r => r.Refund_Method !== 'Cash' }],
                groupBys: [{ id: 'supplier', label: 'المورد', fn: r => r.Supplier_Name || '—' }, { id: 'method', label: 'الاسترداد', fn: r => r.Refund_Method === 'Cash' ? 'نقدي' : 'خصم من الحساب' }, { id: 'reason', label: 'السبب', fn: r => r.Reason || 'بدون سبب' }, { id: 'month', label: 'الشهر', fn: r => U.toDayKey(r.Date).slice(0, 7), sortDesc: true }],
                columns: [
                    { key: 'ref', label: 'الرقم', value: r => r.Doc_No || r.ID, cls: 'fw-semibold' },
                    { key: 'Date', label: 'التاريخ', type: 'datetime' },
                    { key: 'Supplier_Name', label: 'المورد' },
                    { key: 'pur', label: 'فاتورة الشراء', value: r => { const p = (app.data.Purchases || []).find(x => x.ID === r.Purchase_ID); return p ? (p.Doc_No || p.ID) : r.Purchase_ID; }, mobile: false },
                    { key: 'method', label: 'الاسترداد', type: 'badge', badge: r => r.Refund_Method === 'Cash' ? { text: 'نقدي', cls: 'badge-success' } : { text: 'خصم من الحساب', cls: 'badge-info' } },
                    money('Total', 'القيمة', { value: r => U.num(r.Total) })
                ],
                open: r => { const p = (app.data.Purchases || []).find(x => x.ID === r.Purchase_ID); if (p) app.openPurchase(p); }
            },
            {
                id: 'purchases.suppliers', app: 'purchases', title: 'الموردون', views: ['kanban', 'list'],
                records: () => app.data.Suppliers || [],
                searchFields: ['Name', 'Phone'],
                defaultSort: { key: 'Balance', dir: 'desc' },
                filters: [{ id: 'debt', label: 'لهم مستحقات', fn: r => U.num(r.Balance) > 0 }, { id: 'clear', label: 'بدون مستحقات', fn: r => U.num(r.Balance) <= 0 }],
                groupBys: [{ id: 'state', label: 'الحالة', fn: r => U.num(r.Balance) > 0 ? 'لهم مستحقات' : 'بدون مستحقات' }],
                columns: [
                    { key: 'Name', label: 'المورد', cls: 'fw-semibold' },
                    { key: 'Phone', label: 'الهاتف', cls: 'ltr' },
                    { key: 'invoices', label: 'الفواتير', type: 'number', value: r => (app.data.Purchases || []).filter(p => p.Supplier_ID === r.ID).length, sum: true, mobile: false },
                    money('purchases', 'إجمالي المشتريات', { value: r => U.sum((app.data.Purchases || []).filter(p => p.Supplier_ID === r.ID), p => p.Total), mobile: false }),
                    { key: 'last', label: 'آخر شراء', type: 'date', value: r => ((app.data.Purchases || []).filter(p => p.Supplier_ID === r.ID).map(p => String(p.Date)).sort().pop() || ''), mobile: false },
                    money('Balance', 'الرصيد المستحق', { value: r => U.num(r.Balance) })
                ],
                kanban: {
                    avatar: r => r.Name,
                    title: r => r.Name,
                    sub: r => r.Phone || 'بدون رقم هاتف',
                    badge: r => U.num(r.Balance) > 0 ? { text: 'مستحق ' + U.money(r.Balance), cls: 'badge-danger' } : { text: 'لا يوجد مستحقات', cls: 'badge-success' }
                },
                open: r => app.openSupplier(r),
                create: { label: 'مورد جديد', fn: () => app.openSupplierDialog() }
            },

            // ------------------------------------------------------------- Wallets
            { id: 'wallets.quick', app: 'wallets', title: 'عملية سريعة', template: 'walletQuick' },
            { id: 'wallets.list', app: 'wallets', title: 'المحافظ', template: 'walletBoard' },
            { id: 'wallets.report', app: 'wallets', title: 'تقارير المحافظ', template: 'walletReport' },
            {
                id: 'wallets.transactions', app: 'wallets', title: 'حركات المحافظ', views: ['list', 'kanban'],
                records: () => app.data.Wallets || [],
                searchFields: ['Wallet_Name', 'Name', 'Type', 'Notes', 'User', 'Customer_Phone', 'Ref_No', 'ID', r => app.wTxLabel(r)],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [
                    { id: 'in', label: 'وارد للمحفظة', group: 't', fn: r => app.walletTxSign(r) > 0 },
                    { id: 'out', label: 'صادر من المحفظة', group: 't', fn: r => app.walletTxSign(r) < 0 },
                    { id: 'counter', label: 'خدمات العملاء', group: 's', fn: r => !!(app.WSERVICES[r.Service] && app.WSERVICES[r.Service].counter) },
                    { id: 'transfer', label: 'تحويلات بين المحافظ', group: 's', fn: r => r.Service === 'transfer' },
                    { id: 'adjust', label: 'تسويات المطابقة', group: 's', fn: r => r.Service === 'adjust' },
                    { id: 'auto', label: 'من البيع والمصروفات', group: 's', fn: r => !!r.Source },
                    { id: 'reversed', label: 'ملغاة', group: 'x', fn: r => r.Reversed || r.Service === 'reversal' },
                    { id: 'over', label: 'تجاوزت الحد بموافقة', group: 'x', fn: r => !!r.Over_Limit }
                ],
                groupBys: [
                    { id: 'wallet', label: 'المحفظة', fn: r => r.Wallet_Name || r.Name },
                    { id: 'service', label: 'الخدمة', fn: r => app.wTxLabel(r) || 'أخرى' },
                    { id: 'phone', label: 'هاتف العميل', fn: r => r.Customer_Phone || 'بدون رقم' },
                    { id: 'user', label: 'الموظف', fn: r => r.User || 'غير محدد' },
                    { id: 'day', label: 'اليوم', fn: r => U.toDayKey(r.Date), sortDesc: true }
                ],
                columns: [
                    { key: 'Date', label: 'التاريخ', type: 'datetime' },
                    { key: 'wallet', label: 'المحفظة', value: r => r.Wallet_Name || r.Name },
                    { key: 'service', label: 'الخدمة', type: 'badge', badge: r => ({ text: app.wTxLabel(r) + (r.Reversed ? ' (ملغاة)' : ''), cls: r.Reversed || r.Service === 'reversal' ? '' : app.walletTxSign(r) > 0 ? 'badge-success' : 'badge-danger' }) },
                    { key: 'Customer_Phone', label: 'هاتف العميل', cls: 'ltr', mobile: false },
                    { key: 'Ref_No', label: 'المرجع', cls: 'ltr', mobile: false },
                    { key: 'User', label: 'الموظف', mobile: false },
                    money('Fee', 'العمولة', { value: r => U.num(r.Fee), mobile: false }),
                    money('Profit_Margin', 'الربح', { value: r => U.num(r.Profit_Margin || r.profit) }),
                    money('Amount', 'المبلغ', { value: r => app.walletTxSign(r) * U.num(r.Amount) })
                ],
                kanban: {
                    title: r => app.wTxLabel(r) + ' - ' + (r.Wallet_Name || r.Name || ''),
                    sub: r => U.datetime(r.Date) + (r.Customer_Phone ? ' • ' + r.Customer_Phone : '') + (r.Notes ? ' • ' + r.Notes : ''),
                    badge: r => r.Reversed ? { text: 'ملغاة', cls: '' } : null,
                    amount: r => U.money(r.Amount),
                    color: r => app.walletTxSign(r) > 0 ? 'success' : 'danger'
                },
                rowButton: { label: 'إلغاء', icon: 'fa-rotate-left', show: r => app.canReverse(r), fn: r => app.reverseWalletTx(r) },
                create: { label: 'عملية جديدة', fn: () => app.openWalletQuick() }
            },

            // ------------------------------------------------------------- Accounting
            { id: 'accounting.overview', app: 'accounting', title: 'الخزينة', template: 'treasury' },
            { id: 'accounting.reports', app: 'accounting', title: 'التقارير المالية', template: 'finreports' },
            { id: 'accounting.aging', app: 'accounting', title: 'أعمار الديون', template: 'aging' },
            {
                id: 'accounting.moves', app: 'accounting', title: 'القيود المحاسبية', views: ['list'],
                records: () => app.moves,
                searchFields: ['label', 'ref', 'journal'],
                dateField: 'date',
                defaultSort: { key: 'date', dir: 'desc' },
                defaultFilters: ['_d_month'],
                filters: [
                    { id: 'manual', label: 'قيود يدوية', group: 'j', fn: r => r.journal === 'قيود يدوية' },
                    { id: 'auto', label: 'قيود العمليات', group: 'j', fn: r => r.journal !== 'قيود يدوية' }
                ],
                groupBys: [{ id: 'journal', label: 'اليومية', fn: r => r.journal }, { id: 'day', label: 'اليوم', fn: r => r.day, sortDesc: true }, { id: 'month', label: 'الشهر', fn: r => r.day.slice(0, 7), sortDesc: true }],
                columns: [
                    { key: 'date', label: 'التاريخ', type: 'date' },
                    { key: 'ref', label: 'المرجع', cls: 'ltr text-muted', mobile: false },
                    { key: 'journal', label: 'اليومية', type: 'badge', badge: r => ({ text: r.journal, cls: r.journal === 'قيود يدوية' ? 'badge-warning' : 'badge-brand' }) },
                    { key: 'label', label: 'البيان', cls: 'fw-semibold' },
                    { key: 'accts', label: 'الحسابات', mobile: false, value: r => r.lines.map(l => app.accountName(l.a)).filter((v, i, a) => a.indexOf(v) === i).join('، ') },
                    money('amount', 'المبلغ')
                ],
                open: r => app.openMove(r),
                create: { label: 'قيد يدوي', fn: () => app.newJournalEntry() }
            },
            {
                id: 'accounting.chart', app: 'accounting', title: 'دليل الحسابات', views: ['list'],
                records: () => app.chartRows,
                searchFields: ['code', 'name', 'typeLabel'],
                defaultSort: { key: 'code', dir: 'asc' },
                defaultGroupBy: 'type',
                groupBys: [{ id: 'type', label: 'النوع', fn: r => r.typeLabel, order: Object.values(window.COA.TYPES) }],
                columns: [
                    { key: 'code', label: 'الرقم', cls: 'ltr fw-semibold' },
                    { key: 'name', label: 'الحساب' },
                    { key: 'typeLabel', label: 'النوع', mobile: false },
                    { key: 'kind', label: '', mobile: false, type: 'badge', badge: r => r.control ? { text: 'تلقائي', cls: 'badge-info' } : r.custom ? { text: 'مضاف', cls: 'badge-warning' } : { text: 'يدوي', cls: 'badge-secondary' } },
                    money('balance', 'الرصيد الحالي', { sum: false })
                ],
                open: r => app.openAccountLedger(r.code),
                create: { label: 'حساب جديد', fn: () => app.newAccount() }
            },
            {
                id: 'accounting.journal', app: 'accounting', title: 'حركة النقدية', views: ['list'],
                records: () => app.journal,
                searchFields: ['label', 'journal', 'user'],
                dateField: 'date',
                defaultFilters: ['_d_month'],
                defaultSort: { key: 'date', dir: 'desc' },
                filters: [
                    { id: 'in', label: 'مقبوضات', group: 'd', fn: r => r.debit > 0 },
                    { id: 'out', label: 'مدفوعات', group: 'd', fn: r => r.credit > 0 },
                    { id: 'cash', label: 'نقدية', group: 'm', fn: r => r.method === 'نقدية' },
                    { id: 'wallet', label: 'محافظ', group: 'm', fn: r => r.method === 'محفظة' }
                ],
                groupBys: [{ id: 'journal', label: 'اليومية', fn: r => r.journal }, { id: 'day', label: 'اليوم', fn: r => U.toDayKey(r.date), sortDesc: true }, { id: 'method', label: 'طريقة الدفع', fn: r => r.method }],
                columns: [
                    { key: 'date', label: 'التاريخ', type: 'date' },
                    { key: 'journal', label: 'اليومية', type: 'badge', badge: r => ({ text: r.journal, cls: 'badge-brand' }) },
                    { key: 'label', label: 'البيان' },
                    { key: 'method', label: 'الطريقة', mobile: false },
                    money('debit', 'مدين (وارد)'),
                    money('credit', 'دائن (صادر)')
                ],
                open: r => app.openJournal(r)
            },
            {
                id: 'accounting.expenses', app: 'accounting', title: 'المصروفات', views: ['list', 'kanban'],
                records: () => app.data.Expenses || [],
                searchFields: [r => app.expDesc(r), 'User'],
                dateField: 'Date',
                defaultFilters: ['_d_month'],
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [
                    { id: 'cash', label: 'من الدرج', group: 'm', fn: r => app.expMethod(r) !== 'Wallet' },
                    { id: 'wallet', label: 'من محفظة', group: 'm', fn: r => app.expMethod(r) === 'Wallet' }
                ],
                groupBys: [{ id: 'account', label: 'الحساب', fn: r => app.accountName(r.Account || '5100') }, { id: 'day', label: 'اليوم', fn: r => U.toDayKey(r.Date), sortDesc: true }, { id: 'month', label: 'الشهر', fn: r => U.toDayKey(r.Date).slice(0, 7), sortDesc: true }, { id: 'desc', label: 'البيان', fn: r => app.expDesc(r) }, { id: 'user', label: 'المستخدم', fn: r => r.User || '—' }],
                columns: [
                    { key: 'Date', label: 'التاريخ', type: 'datetime' },
                    { key: 'desc', label: 'البيان', value: r => app.expDesc(r), cls: 'fw-semibold' },
                    { key: 'Account', label: 'الحساب', value: r => app.accountName(r.Account || '5100'), mobile: false },
                    { key: 'method', label: 'الدفع', type: 'badge', badge: r => app.expMethod(r) === 'Wallet' ? { text: 'محفظة' + (r.Wallet_Name ? ' - ' + r.Wallet_Name : ''), cls: 'badge-info' } : { text: 'الدرج', cls: 'badge-success' } },
                    { key: 'User', label: 'المستخدم', mobile: false },
                    money('Amount', 'المبلغ', { value: r => U.num(r.Amount) })
                ],
                kanban: { title: r => app.expDesc(r), sub: r => U.datetime(r.Date), amount: r => U.money(r.Amount), color: () => 'warning' },
                create: { label: 'مصروف جديد', fn: () => app.openAddExpenseModal() }
            },

            {
                id: 'accounting.shifts', app: 'accounting', title: 'الورديات', views: ['list', 'kanban'],
                records: () => app.data.Shifts || [],
                searchFields: ['ID', 'User', 'Store', 'Notes'],
                dateField: 'Open_Time',
                defaultSort: { key: 'Open_Time', dir: 'desc' },
                filters: [
                    { id: 'open', label: 'مفتوحة', group: 's', fn: r => r.Status === 'Open' },
                    { id: 'short', label: 'بها عجز', group: 'd', fn: r => U.num(r.Difference) < 0 },
                    { id: 'over', label: 'بها زيادة', group: 'd', fn: r => U.num(r.Difference) > 0 }
                ],
                groupBys: [{ id: 'user', label: 'الموظف', fn: r => r.User }, { id: 'store', label: 'الفرع', fn: r => r.Store }, { id: 'month', label: 'الشهر', fn: r => U.toDayKey(r.Open_Time).slice(0, 7), sortDesc: true }],
                columns: [
                    { key: 'Open_Time', label: 'الفتح', type: 'datetime' },
                    { key: 'Close_Time', label: 'الإغلاق', type: 'datetime', mobile: false },
                    { key: 'User', label: 'الموظف' },
                    { key: 'Store', label: 'الفرع', mobile: false },
                    { key: 'Status', label: 'الحالة', type: 'badge', badge: r => r.Status === 'Open' ? { text: 'مفتوحة', cls: 'badge-info' } : { text: 'مغلقة', cls: '' } },
                    money('Expected_Cash', 'المتوقع', { value: r => U.num(r.Expected_Cash), sum: false, mobile: false }),
                    money('Counted_Cash', 'الفعلي', { value: r => U.num(r.Counted_Cash), sum: false, mobile: false }),
                    money('Difference', 'الفرق', { value: r => U.num(r.Difference) })
                ],
                rowClass: r => U.num(r.Difference) < 0 ? 'row-danger' : '',
                kanban: { title: r => r.User + ' • ' + (r.Store || ''), sub: r => U.datetime(r.Open_Time) + (r.Close_Time ? ' ← ' + U.time(r.Close_Time) : ''), amount: r => r.Status === 'Open' ? 'مفتوحة' : U.money(r.Difference), color: r => U.num(r.Difference) < 0 ? 'danger' : r.Status === 'Open' ? 'info' : 'success' },
                create: { label: 'فتح / إغلاق وردية', fn: () => app.openShiftDialog() }
            },

            // ------------------------------------------------------------- Reports
            { id: 'reports.center', app: 'reports', title: 'مركز التقارير', template: 'reportCenter' },
            { id: 'sales.reporting', app: 'sales', title: 'التقارير', template: 'reportCenter', report: 'sales_period', cats: ['المبيعات', 'العملاء'] },
            { id: 'inventory.reporting', app: 'inventory', title: 'التقارير', template: 'reportCenter', report: 'stock_status', cats: ['المخزون'] },
            { id: 'shortages.reporting', app: 'shortages', title: 'التقارير', template: 'reportCenter', report: 'demand', cats: ['النواقص'] },
            { id: 'maintenance.reporting', app: 'maintenance', title: 'التقارير', template: 'reportCenter', report: 'maint_revenue', cats: ['الصيانة'] },
            { id: 'customers.reporting', app: 'customers', title: 'التقارير', template: 'reportCenter', report: 'cust_top', cats: ['العملاء'] },
            { id: 'installments.reporting', app: 'installments', title: 'التقارير', template: 'reportCenter', report: 'inst_schedule', cats: ['الأقساط'] },
            { id: 'purchases.reporting', app: 'purchases', title: 'التقارير', template: 'reportCenter', report: 'pur_supplier', cats: ['المشتريات'] },
            { id: 'accounting.reporting', app: 'accounting', title: 'التقارير', template: 'reportCenter', report: 'cash_daily', cats: ['الخزينة والمصروفات'] },
            { id: 'reports.profit', app: 'reports', title: 'تقرير الأرباح', template: 'report' },
            { id: 'reports.products', app: 'reports', title: 'تحليل المنتجات', template: 'reportProducts' },
            { id: 'reports.sellers', app: 'reports', title: 'البائعون والعمولات', template: 'sellers' },

            // ------------------------------------------------------------- Settings
            { id: 'settings.general', app: 'settings', title: 'الإعدادات العامة', template: 'settings' },
            {
                id: 'settings.users', app: 'settings', title: 'المستخدمون', views: ['list', 'kanban'],
                records: () => app.usersList,
                searchFields: ['name', 'role', 'store'],
                filters: [{ id: 'active', label: 'نشط', group: 'a', fn: r => r.active }, { id: 'inactive', label: 'موقوف', group: 'a', fn: r => !r.active }],
                groupBys: [{ id: 'role', label: 'الصلاحية', fn: r => r.role === 'admin' ? 'مدير' : 'موظف' }, { id: 'store', label: 'الفرع', fn: r => r.store || 'غير محدد' }],
                columns: [
                    { key: 'name', label: 'اسم المستخدم', cls: 'fw-semibold' },
                    { key: 'role', label: 'الصلاحية', type: 'badge', badge: r => r.role === 'admin' ? { text: 'مدير', cls: 'badge-brand' } : { text: 'موظف', cls: 'badge-info' } },
                    { key: 'store', label: 'الفرع' },
                    { key: 'active', label: 'الحالة', type: 'badge', badge: r => r.active ? { text: 'نشط', cls: 'badge-success' } : { text: 'موقوف', cls: 'badge-danger' } }
                ],
                rowClass: r => r.active ? '' : 'row-muted',
                kanban: { avatar: r => r.name, title: r => r.name, sub: r => r.store || '', badge: r => !r.active ? { text: 'موقوف', cls: 'badge-danger' } : r.role === 'admin' ? { text: 'مدير', cls: 'badge-brand' } : { text: 'موظف', cls: 'badge-info' } },
                open: r => app.openUserDialog(r),
                create: { label: 'مستخدم جديد', fn: () => app.openUserDialog(null) }
            },
            {
                id: 'settings.audit', app: 'settings', title: 'سجل التدقيق', views: ['list', 'kanban'],
                records: () => app.data.Audit || [],
                searchFields: ['User', 'Action', r => app.auditLabel(r.Action), 'Details', 'Store'],
                dateField: 'Time',
                defaultSort: { key: 'Time', dir: 'desc' },
                groupBys: [{ id: 'user', label: 'المستخدم', fn: r => r.User || 'غير محدد' }, { id: 'action', label: 'العملية', fn: r => app.auditLabel(r.Action) }, { id: 'day', label: 'اليوم', fn: r => U.toDayKey(r.Time), sortDesc: true }],
                columns: [
                    { key: 'Time', label: 'الوقت', type: 'datetime' },
                    { key: 'User', label: 'المستخدم', cls: 'fw-semibold' },
                    { key: 'Store', label: 'الفرع', mobile: false },
                    { key: 'Action', label: 'العملية', type: 'badge', badge: r => ({ text: app.auditLabel(r.Action), cls: 'badge-brand' }) },
                    { key: 'Details', label: 'التفاصيل', cls: 'o-audit-details', mobile: false }
                ],
                kanban: { avatar: r => r.User, title: r => app.auditLabel(r.Action), sub: r => (r.User || '') + ' • ' + U.datetime(r.Time), body: r => String(r.Details || '').slice(0, 140) }
            },
            // ============================================================= v9: optional modules (Settings › Features)
            { id: 'settings.features', app: 'settings', title: 'الخصائص', template: 'features' },
            {
                id: 'sales.promotions', app: 'sales', title: 'العروض', views: ['list', 'kanban'],
                records: () => app.data.Promotions || [],
                searchFields: ['Name', 'Code', 'Category'],
                defaultSort: { key: 'Start', dir: 'desc' },
                filters: [{ id: 'live', label: 'سارية الآن', group: 'a', fn: r => Pricing.promoActive(r, U.today()) }, { id: 'off', label: 'منتهية أو موقوفة', group: 'a', fn: r => !Pricing.promoActive(r, U.today()) }],
                groupBys: [{ id: 'type', label: 'النوع', fn: r => Pricing.PROMO_TYPES[r.Type] || r.Type || '' }, { id: 'state', label: 'الحالة', fn: r => app.promoBadge(r).text }],
                columns: [
                    { key: 'Name', label: 'العرض', cls: 'fw-semibold' },
                    { key: 'rule', label: 'القاعدة', value: r => app.promoDesc(r) },
                    { key: 'Start', label: 'من', type: 'date', mobile: false },
                    { key: 'End', label: 'إلى', type: 'date', mobile: false },
                    { key: 'uses', label: 'فواتير', type: 'number', value: r => app.promoUses(r).count, mobile: false },
                    money('given', 'إجمالي الخصم', { value: r => app.promoUses(r).value }),
                    { key: 'state', label: 'الحالة', type: 'badge', badge: r => app.promoBadge(r) }
                ],
                rowClass: r => Pricing.promoActive(r, U.today()) ? '' : 'row-muted',
                kanban: { title: r => r.Name, sub: r => app.promoDesc(r), badge: r => app.promoBadge(r), amount: r => U.money(app.promoUses(r).value) },
                open: r => app.openPromotion(r),
                create: { label: 'عرض جديد', fn: () => app.openPromotion(null) }
            },
            {
                id: 'sales.coupons', app: 'sales', title: 'كوبونات الخصم', views: ['list', 'kanban'],
                records: () => app.data.Coupons || [],
                searchFields: ['Code', 'Note'],
                defaultSort: { key: 'Code', dir: 'asc' },
                filters: [{ id: 'ok', label: 'صالحة', group: 'a', fn: r => !app.couponState(r).off }, { id: 'off', label: 'منتهية أو موقوفة', group: 'a', fn: r => app.couponState(r).off }],
                columns: [
                    { key: 'Code', label: 'الكود', cls: 'fw-semibold ltr' },
                    { key: 'value', label: 'الخصم', value: r => r.Type === 'pct' ? U.num(r.Value) + '%' + (U.num(r.Max_Disc) ? ' (حتى ' + U.money(r.Max_Disc) + ')' : '') : U.money(r.Value) },
                    money('Min_Total', 'لفاتورة من', { value: r => U.num(r.Min_Total), sum: false, mobile: false }),
                    { key: 'Used', label: 'الاستخدام', value: r => U.int(r.Used) + (U.num(r.Max_Uses) ? ' / ' + U.int(r.Max_Uses) : '') },
                    money('given', 'إجمالي الخصم', { value: r => app.couponTotal(r) }),
                    { key: 'Expiry', label: 'ينتهي', type: 'date', mobile: false },
                    { key: 'state', label: 'الحالة', type: 'badge', badge: r => app.couponState(r) }
                ],
                rowClass: r => app.couponState(r).off ? 'row-muted' : '',
                kanban: { title: r => r.Code, sub: r => (r.Type === 'pct' ? U.num(r.Value) + '%' : U.money(r.Value)) + ' • استخدم ' + U.int(r.Used), badge: r => app.couponState(r), amount: r => U.money(app.couponTotal(r)) },
                open: r => app.openCoupon(r),
                create: { label: 'كوبون جديد', fn: () => app.openCoupon(null) }
            },
            {
                id: 'customers.loyalty', app: 'customers', title: 'نقاط الولاء', views: ['list', 'kanban'],
                records: () => app.loyaltyBoard,
                searchFields: ['name'],
                defaultSort: { key: 'points', dir: 'desc' },
                filters: [{ id: 'redeemable', label: 'يمكنهم الاستبدال', group: 'r', fn: r => r.points > 0 && r.points >= U.num(app.fo('loyalty', 'min_redeem')) }],
                groupBys: [{ id: 'tier', label: 'الفئة', fn: r => (r.tier && r.tier.name) || 'بدون فئة' }],
                columns: [
                    { key: 'name', label: 'العميل', cls: 'fw-semibold' },
                    { key: 'tier', label: 'الفئة', type: 'badge', badge: r => r.tier ? { text: r.tier.name, cls: 'badge-warning' } : { text: '—', cls: 'badge-secondary' } },
                    { key: 'points', label: 'الرصيد', type: 'number', sum: true },
                    money('value', 'قيمة الرصيد'),
                    { key: 'earned', label: 'المكتسب', type: 'number', mobile: false },
                    { key: 'redeemed', label: 'المستبدل', type: 'number', mobile: false },
                    { key: 'last', label: 'آخر حركة', type: 'date', mobile: false }
                ],
                kanban: { avatar: r => r.name, title: r => r.name, sub: r => ((r.tier && r.tier.name) ? r.tier.name + ' • ' : '') + 'آخر حركة ' + U.date(r.last), amount: r => U.int(r.points) + ' نقطة' },
                open: r => { const c = app.customers.find(x => x.name === r.name); if (c) app.openCustomer(c); },
                create: { label: 'تسوية نقاط', fn: () => app.adjustPointsDialog('') }
            },
            { id: 'installments.reminders', app: 'installments', title: 'التذكيرات والغرامات', template: 'instReminders' },
            {
                id: 'purchases.orders', app: 'purchases', title: 'أوامر الشراء', views: ['list', 'kanban'],
                records: () => app.data.PurchaseOrders || [],
                searchFields: ['Doc_No', 'ID', 'Supplier_Name', 'Note'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [
                    { id: 'rfq', label: 'طلبات عروض أسعار', group: 's', fn: r => r.Status === 'مسودة' },
                    { id: 'open', label: 'بانتظار الاستلام', group: 's', fn: r => ['مؤكد', 'استلام جزئي'].includes(r.Status) },
                    { id: 'done', label: 'مستلمة', group: 's', fn: r => r.Status === 'مستلم' },
                    { id: 'late', label: 'متأخرة عن موعدها', group: 'l', fn: r => app.poLate(r) }
                ],
                groupBys: [{ id: 'status', label: 'الحالة', fn: r => r.Status || 'مسودة' }, { id: 'supplier', label: 'المورد', fn: r => r.Supplier_Name || '' }, { id: 'month', label: 'الشهر', fn: r => U.toDayKey(r.Date).slice(0, 7), sortDesc: true }],
                columns: [
                    { key: 'ref', label: 'الرقم', value: r => r.Doc_No || r.ID, cls: 'fw-semibold' },
                    { key: 'Date', label: 'التاريخ', type: 'date' },
                    { key: 'Supplier_Name', label: 'المورد' },
                    { key: 'Expected_Date', label: 'الاستلام المتوقع', type: 'date', mobile: false },
                    money('Total', 'الإجمالي', { value: r => U.num(r.Total) }),
                    { key: 'left', label: 'متبقي استلامه', type: 'number', value: r => app.poLeft(r), mobile: false },
                    { key: 'Status', label: 'الحالة', type: 'badge', badge: r => app.poBadge(r) }
                ],
                rowClass: r => app.poLate(r) ? 'row-danger' : ['ملغي', 'مغلق'].includes(r.Status) ? 'row-muted' : '',
                kanban: { avatar: r => r.Supplier_Name, title: r => r.Supplier_Name, sub: r => (r.Doc_No || r.ID) + ' • ' + U.date(r.Date), badge: r => app.poBadge(r), amount: r => U.money(r.Total), color: r => app.poLate(r) ? 'danger' : '' },
                open: r => app.openPO(r),
                create: { label: 'طلب عرض سعر', fn: () => app.newPO() }
            },
            {
                id: 'purchases.suggest', app: 'purchases', title: 'اقتراحات الشراء', views: ['list'],
                records: () => app.reorderSuggest,
                searchFields: ['Product_Name', 'Code', 'supplierName', 'Category'],
                defaultSort: { key: 'daysLeft', dir: 'asc' },
                filters: [{ id: 'urgent', label: 'ينفد قبل وصول التوريد', group: 'u', fn: r => r.urgent }, { id: 'nosup', label: 'بدون مورد سابق', group: 's', fn: r => !r.supplierId }],
                groupBys: [{ id: 'supplier', label: 'المورد', fn: r => r.supplierName || 'بدون مورد سابق' }, { id: 'category', label: 'التصنيف', fn: r => r.Category }],
                columns: [
                    { key: 'Code', label: 'الكود', cls: 'text-muted ltr', mobile: false },
                    { key: 'Product_Name', label: 'المنتج', cls: 'fw-semibold' },
                    { key: 'Stock', label: 'المتاح', type: 'number' },
                    { key: 'rate', label: 'البيع / شهر', type: 'number', mobile: false },
                    { key: 'daysLeft', label: 'يكفي (يوم)', value: r => r.daysLeft >= 999 ? '—' : U.int(r.daysLeft) },
                    { key: 'onOrder', label: 'في أوامر مفتوحة', type: 'number', mobile: false },
                    { key: 'suggest', label: 'الكمية المقترحة', type: 'number', sum: true },
                    { key: 'supplierName', label: 'آخر مورد', mobile: false },
                    money('cost', 'التكلفة المتوقعة', { value: r => r.suggest * r.cost })
                ],
                rowClass: r => r.urgent ? 'row-danger' : '',
                open: r => app.suggestToPO(r),
                create: { label: 'إنشاء أوامر الشراء', fn: () => app.createPOsFromSuggest(app.processed.all) }
            },
            {
                id: 'hr.employees', app: 'hr', title: 'الموظفون', views: ['kanban', 'list'],
                records: () => app.employees,
                searchFields: ['Name', 'Job', 'Phone', 'Username'],
                filters: [{ id: 'active', label: 'على رأس العمل', group: 'a', fn: r => r.Active !== false }, { id: 'left', label: 'تركوا العمل', group: 'a', fn: r => r.Active === false }],
                groupBys: [{ id: 'job', label: 'الوظيفة', fn: r => r.Job || 'غير محدد' }],
                columns: [
                    { key: 'Name', label: 'الاسم', cls: 'fw-semibold' },
                    { key: 'Job', label: 'الوظيفة' },
                    { key: 'Phone', label: 'الهاتف', cls: 'ltr', mobile: false },
                    { key: 'Username', label: 'المستخدم', mobile: false },
                    money('Salary', 'الراتب', { value: r => U.num(r.Salary) }),
                    money('adv', 'سلف قائمة', { value: r => Math.max(0, app.empAdvances(r.ID)) })
                ],
                rowClass: r => r.Active === false ? 'row-muted' : '',
                kanban: { avatar: r => r.Name, title: r => r.Name, sub: r => (r.Job || 'موظف') + (r.Username ? ' • ' + r.Username : ''), amount: r => U.money(r.Salary), badge: r => r.Active === false ? { text: 'ترك العمل', cls: 'badge-secondary' } : app.empAdvances(r.ID) > 0 ? { text: 'سلفة ' + U.money(app.empAdvances(r.ID)), cls: 'badge-warning' } : null },
                open: r => app.openEmployee(r),
                create: { label: 'موظف جديد', fn: () => app.openEmployee(null) }
            },
            {
                id: 'hr.attendance', app: 'hr', title: 'الحضور والانصراف', views: ['list', 'kanban'],
                records: () => app.data.Attendance || [],
                searchFields: ['User', 'Note', 'Store'],
                dateField: 'Day',
                defaultSort: { key: 'Day', dir: 'desc' },
                filters: [{ id: 'today', label: 'اليوم', group: 'd', fn: r => r.Day === U.today() }, { id: 'late', label: 'تأخير', group: 's', fn: r => r.Status === 'late' }, { id: 'absent', label: 'غياب', group: 's', fn: r => r.Status === 'absent' }, { id: 'leave', label: 'إجازة', group: 's', fn: r => r.Status === 'leave' }],
                groupBys: [{ id: 'user', label: 'الموظف', fn: r => r.User || '' }, { id: 'month', label: 'الشهر', fn: r => String(r.Day || '').slice(0, 7), sortDesc: true }, { id: 'day', label: 'اليوم', fn: r => r.Day, sortDesc: true }],
                columns: [
                    { key: 'Day', label: 'اليوم', type: 'date' },
                    { key: 'User', label: 'الموظف', cls: 'fw-semibold' },
                    { key: 'In', label: 'الحضور', value: r => r.In ? U.time(r.In) : '—' },
                    { key: 'Out', label: 'الانصراف', value: r => r.Out ? U.time(r.Out) : (r.In && r.Day === U.today() ? 'في العمل' : '—') },
                    { key: 'Hours', label: 'الساعات', type: 'number', sum: true },
                    { key: 'Status', label: 'الحالة', type: 'badge', badge: r => app.attStatus(r) }
                ],
                kanban: { avatar: r => r.User, title: r => r.User, sub: r => U.date(r.Day) + ' • ' + (r.In ? U.time(r.In) : '—') + ' ← ' + (r.Out ? U.time(r.Out) : '—'), badge: r => app.attStatus(r), amount: r => U.num(r.Hours) ? U.num(r.Hours) + ' س' : '' },
                open: r => app.editAttendance(r),
                create: { label: 'تسجيل يدوي', fn: () => app.editAttendance(null) }
            },
            {
                id: 'hr.tx', app: 'hr', title: 'السلف والمكافآت والخصومات', views: ['list', 'kanban'],
                records: () => app.data.EmpTx || [],
                searchFields: ['Emp_Name', 'Note', 'Month'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [{ id: 'advance', label: 'سلف', group: 't', fn: r => r.Type === 'advance' }, { id: 'bonus', label: 'مكافآت', group: 't', fn: r => r.Type === 'bonus' }, { id: 'deduction', label: 'خصومات', group: 't', fn: r => r.Type === 'deduction' }],
                groupBys: [{ id: 'emp', label: 'الموظف', fn: r => r.Emp_Name || '' }, { id: 'type', label: 'النوع', fn: r => app.empTxBadge(r).text }, { id: 'month', label: 'شهر الراتب', fn: r => r.Month || '', sortDesc: true }],
                columns: [
                    { key: 'Date', label: 'التاريخ', type: 'date' },
                    { key: 'Emp_Name', label: 'الموظف', cls: 'fw-semibold' },
                    { key: 'Type', label: 'النوع', type: 'badge', badge: r => app.empTxBadge(r) },
                    { key: 'Month', label: 'شهر الراتب', mobile: false },
                    money('Amount', 'المبلغ', { value: r => U.num(r.Amount) }),
                    { key: 'Note', label: 'البيان', mobile: false }
                ],
                kanban: { avatar: r => r.Emp_Name, title: r => r.Emp_Name, sub: r => U.date(r.Date) + (r.Note ? ' • ' + r.Note : ''), badge: r => app.empTxBadge(r), amount: r => U.money(r.Amount) },
                create: { label: 'حركة جديدة', fn: () => app.openEmpTx('advance') }
            },
            { id: 'hr.payroll', app: 'hr', title: 'الرواتب', template: 'payroll' },
            { id: 'accounting.banks', app: 'accounting', title: 'البنوك', template: 'banks' },
            {
                id: 'accounting.cheques', app: 'accounting', title: 'الشيكات', views: ['list', 'kanban'],
                records: () => app.data.Cheques || [],
                searchFields: ['Number', 'Customer', 'Supplier_Name', 'Drawee', 'Bank', 'Deposit_Bank'],
                dateField: 'Due_Date',
                defaultSort: { key: 'Due_Date', dir: 'asc' },
                filters: [
                    { id: 'in', label: 'واردة', group: 'd', fn: r => r.Dir === 'in' }, { id: 'out', label: 'صادرة', group: 'd', fn: r => r.Dir === 'out' },
                    { id: 'pending', label: 'معلقة', group: 's', fn: r => r.Status === 'معلق' }, { id: 'week', label: 'تستحق خلال أسبوع', group: 'w', fn: r => r.Status === 'معلق' && r.Due_Date <= U.addDays(U.today(), 7) }
                ],
                groupBys: [{ id: 'status', label: 'الحالة', fn: r => r.Status }, { id: 'dir', label: 'النوع', fn: r => r.Dir === 'in' ? 'واردة' : 'صادرة' }, { id: 'month', label: 'شهر الاستحقاق', fn: r => String(r.Due_Date || '').slice(0, 7) }],
                columns: [
                    { key: 'Number', label: 'رقم الشيك', cls: 'fw-semibold ltr' },
                    { key: 'Dir', label: 'النوع', type: 'badge', badge: r => r.Dir === 'in' ? { text: 'وارد', cls: 'badge-success' } : { text: 'صادر', cls: 'badge-warning' } },
                    { key: 'party', label: 'الطرف', value: r => r.Customer || r.Supplier_Name || '' },
                    { key: 'Due_Date', label: 'الاستحقاق', type: 'date' },
                    money('Amount', 'المبلغ', { value: r => U.num(r.Amount) }),
                    { key: 'bank', label: 'البنك', value: r => r.Dir === 'in' ? (r.Deposit_Bank || r.Drawee || '') : (r.Bank || ''), mobile: false },
                    { key: 'Status', label: 'الحالة', type: 'badge', badge: r => app.chqBadge(r) }
                ],
                rowClass: r => r.Status === 'معلق' && r.Due_Date < U.today() ? 'row-danger' : r.Status === 'معلق' && r.Due_Date <= U.addDays(U.today(), 3) ? 'row-warning' : ['مرفوض', 'ملغي'].includes(r.Status) ? 'row-muted' : '',
                kanban: { title: r => (r.Dir === 'in' ? 'وارد: ' : 'صادر: ') + (r.Customer || r.Supplier_Name || ''), sub: r => 'رقم ' + r.Number + ' • يستحق ' + U.date(r.Due_Date), badge: r => app.chqBadge(r), amount: r => U.money(r.Amount), color: r => r.Status === 'معلق' && r.Due_Date < U.today() ? 'danger' : '' },
                open: r => app.openCheque(r.Dir, r),
                create: { label: 'تسجيل شيك', fn: () => app.openCheque('in') }
            },
            {
                id: 'accounting.assets', app: 'accounting', title: 'الأصول الثابتة', views: ['list', 'kanban'],
                records: () => app.assetsList,
                searchFields: ['Name', 'Category', 'ID'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [{ id: 'active', label: 'قيد الاستخدام', group: 's', fn: r => r.Status !== 'disposed' }, { id: 'disposed', label: 'مستبعدة', group: 's', fn: r => r.Status === 'disposed' }],
                groupBys: [{ id: 'cat', label: 'الفئة', fn: r => r.Category || 'غير مصنف' }],
                columns: [
                    { key: 'Name', label: 'الأصل', cls: 'fw-semibold' },
                    { key: 'Category', label: 'الفئة', mobile: false },
                    { key: 'Date', label: 'تاريخ الشراء', type: 'date' },
                    money('Cost', 'التكلفة', { value: r => U.num(r.Cost) }),
                    money('monthly', 'الإهلاك الشهري', { mobile: false }),
                    money('accumulated', 'مجمع الإهلاك'),
                    money('book', 'القيمة الدفترية'),
                    { key: 'state', label: 'الحالة', type: 'badge', badge: r => app.assetBadge(r) }
                ],
                rowClass: r => r.Status === 'disposed' ? 'row-muted' : '',
                kanban: { title: r => r.Name, sub: r => (r.Category || 'أصل') + ' • ' + U.date(r.Date), badge: r => app.assetBadge(r), amount: r => U.money(r.book) },
                open: r => app.openAsset(r),
                create: { label: 'أصل جديد', fn: () => app.openAsset(null) }
            },
            { id: 'accounting.budget', app: 'accounting', title: 'الموازنة التقديرية', template: 'budget' },
            { id: 'accounting.close', app: 'accounting', title: 'إقفال السنة المالية', template: 'yearClose' }
        ];
        const map = {};
        defs.forEach(d => {
            // every grouped view with numeric measures also gets Odoo's graph & pivot views
            if (d.columns && d.groupBys && d.groupBys.length && d.views && !d.views.includes('graph')) d.views = d.views.concat(['graph', 'pivot']);
            map[d.id] = d;
        });
        return map;
    }
};
