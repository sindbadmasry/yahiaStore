/* =====================================================================
   App & action registry (Odoo "ir.ui.menu" + "ir.actions" equivalent).
   - APPS: what shows on the home menu and in each app's top menu.
   - buildActions(app): view definitions rendered by js/engine.js.
     Action types: generic (columns/kanban → list & kanban views) or
     custom (template: '<name>' → hand-made screen in index.html).
   ===================================================================== */
window.APPS = [
    { id: 'dashboard', name: 'لوحة المعلومات', icon: 'fa-chart-line', color: '#017E84', menus: [{ action: 'dashboard.main', label: 'نظرة عامة' }] },
    { id: 'pos', name: 'نقطة البيع', icon: 'fa-cash-register', color: '#E46F78', menus: [] },
    { id: 'sales', name: 'المبيعات', icon: 'fa-file-invoice-dollar', color: '#F1A33F', menus: [{ action: 'sales.orders', label: 'الفواتير' }, { action: 'sales.lines', label: 'تحليل المبيعات' }] },
    { id: 'inventory', name: 'المخزون', icon: 'fa-boxes-stacked', color: '#7C6CBF', admin: true, menus: [{ action: 'inventory.products', label: 'المنتجات' }, { action: 'inventory.valuation', label: 'تقييم المخزون' }] },
    { id: 'maintenance', name: 'الصيانة', icon: 'fa-screwdriver-wrench', color: '#3E87C4', menus: [{ action: 'maintenance.requests', label: 'طلبات الصيانة' }] },
    { id: 'customers', name: 'العملاء', icon: 'fa-address-book', color: '#E26B6B', admin: true, menus: [{ action: 'customers.list', label: 'العملاء' }] },
    { id: 'installments', name: 'الأقساط', icon: 'fa-hand-holding-dollar', color: '#1AA39A', admin: true, menus: [{ action: 'installments.due', label: 'الاستحقاقات' }, { action: 'installments.contracts', label: 'العقود' }] },
    { id: 'purchases', name: 'المشتريات', icon: 'fa-truck-fast', color: '#E8913A', admin: true, menus: [{ action: 'purchases.invoices', label: 'فواتير المشتريات' }, { action: 'purchases.suppliers', label: 'الموردون' }] },
    { id: 'wallets', name: 'المحافظ', icon: 'fa-wallet', color: '#2D9C5A', admin: true, menus: [{ action: 'wallets.list', label: 'المحافظ' }, { action: 'wallets.transactions', label: 'الحركات' }] },
    { id: 'accounting', name: 'المحاسبة', icon: 'fa-scale-balanced', color: '#5A6ACF', admin: true, menus: [{ action: 'accounting.overview', label: 'الخزينة' }, { action: 'accounting.journal', label: 'دفتر اليومية' }, { action: 'accounting.expenses', label: 'المصروفات' }] },
    { id: 'reports', name: 'التقارير', icon: 'fa-chart-pie', color: '#B5527F', admin: true, menus: [{ action: 'reports.profit', label: 'الأرباح' }, { action: 'reports.products', label: 'تحليل المنتجات' }] },
    { id: 'settings', name: 'الإعدادات', icon: 'fa-gear', color: '#6B7280', admin: true, menus: [{ action: 'settings.general', label: 'عام' }, { action: 'settings.users', label: 'المستخدمون' }] }
];

window.RegistryMixin = {
    apps: window.APPS,
    actions: {},
    appById(id) { return this.apps.find(a => a.id === id); },
    get visibleApps() {
        const q = U.norm(this.homeSearch.trim());
        return this.apps.filter(a => (!a.admin || this.isAdmin) && (!q || U.norm(a.name).includes(q)));
    },
    appBadge(id) {
        switch (id) {
            case 'inventory': return this.shortagesCount;
            case 'installments': return this.dueTodayCount;
            case 'pos': return this.cart.length;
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
                searchFields: ['Customer', r => app.saleRef(r), 'User', 'Payment_Type'],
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
                        const cost = inv ? U.num(inv.Cost_Price) : 0;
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

            // ------------------------------------------------------------- Inventory
            {
                id: 'inventory.products', app: 'inventory', title: 'المنتجات', views: ['kanban', 'list'], defaultView: 'list',
                records: () => app.data.Inventory || [],
                searchFields: ['Product_Name', 'Code', 'Category'],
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
                    avatar: r => r.Product_Name,
                    title: r => r.Product_Name,
                    sub: r => (r.Code || '') + ' • ' + (r.Category || ''),
                    amount: r => U.money(r.Selling_Price),
                    badge: r => U.num(r.Stock) <= 0 ? { text: 'نفد', cls: 'badge-danger' } : app.isShort(r) ? { text: 'متاح: ' + r.Stock + ' (ناقص)', cls: 'badge-warning' } : { text: 'متاح: ' + r.Stock, cls: 'badge-success' },
                    color: r => U.num(r.Stock) <= 0 ? 'danger' : app.isShort(r) ? 'warning' : ''
                },
                open: r => app.openProduct(r),
                create: { label: 'جديد', fn: () => app.newProduct() }
            },
            { id: 'inventory.valuation', app: 'inventory', title: 'تقييم المخزون', template: 'valuation' },

            // ------------------------------------------------------------- Maintenance
            {
                id: 'maintenance.requests', app: 'maintenance', title: 'طلبات الصيانة', views: ['kanban', 'list'],
                records: () => app.data.Maintenance || [],
                searchFields: ['Client_Name', 'Phone_Number', 'Phone_Type', 'Issue', 'ID'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                defaultGroupBy: 'status',
                groupBys: [
                    { id: 'status', label: 'الحالة', fn: r => app.maintStatus(r) },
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
                    money('Expected_Cost', 'التكلفة المتوقعة', { value: r => U.num(r.Expected_Cost) })
                ],
                kanban: {
                    title: r => r.Phone_Type || 'جهاز',
                    sub: r => (r.Client_Name || '') + (r.Phone_Number ? ' • ' + r.Phone_Number : ''),
                    body: r => r.Issue,
                    badge: r => app.maintBadge(r),
                    amount: r => r.Expected_Cost ? U.money(r.Expected_Cost) : '',
                    avatar: r => r.Client_Name
                },
                open: r => app.openMaintenance(r),
                create: { label: 'استلام جهاز', fn: () => app.newMaintenance() }
            },

            // ------------------------------------------------------------- Customers
            {
                id: 'customers.list', app: 'customers', title: 'العملاء', views: ['kanban', 'list'],
                records: () => app.customers,
                searchFields: ['name', 'phone'],
                defaultSort: { key: 'debt', dir: 'desc' },
                filters: [
                    { id: 'debt', label: 'عليهم مديونية', group: 'd', fn: r => r.debt > 0 },
                    { id: 'clear', label: 'خالصين', group: 'd', fn: r => r.debt <= 0 },
                    { id: 'inst', label: 'لديهم عقود تقسيط', group: 'i', fn: r => r.contracts > 0 }
                ],
                groupBys: [{ id: 'status', label: 'حالة الحساب', fn: r => r.debt > 0 ? 'عليه مديونية' : 'خالص' }],
                columns: [
                    { key: 'name', label: 'العميل', cls: 'fw-semibold' },
                    { key: 'phone', label: 'الهاتف', cls: 'ltr' },
                    { key: 'invoices', label: 'الفواتير', type: 'number', mobile: false },
                    { key: 'lastDate', label: 'آخر شراء', type: 'date', mobile: false },
                    money('total', 'إجمالي المشتريات'),
                    money('paid', 'المدفوع', { mobile: false }),
                    money('debt', 'المديونية')
                ],
                rowClass: r => r.debt > 0 ? 'row-danger' : '',
                kanban: {
                    avatar: r => r.name,
                    title: r => r.name,
                    sub: r => r.phone || 'بدون رقم',
                    badge: r => r.debt > 0 ? { text: 'مديونية ' + U.money(r.debt), cls: 'badge-danger' } : { text: 'خالص', cls: 'badge-success' },
                    amount: r => U.money(r.total),
                    color: r => r.debt > 0 ? 'danger' : ''
                },
                open: r => app.openCustomer(r)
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
                searchFields: [r => app.supplierName(r), 'Invoice_ID', 'ID', 'Note'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [
                    { id: 'cash', label: 'نقدي', group: 'p', fn: r => r.Payment_Type !== 'Credit' },
                    { id: 'credit', label: 'آجل', group: 'p', fn: r => r.Payment_Type === 'Credit' }
                ],
                groupBys: [{ id: 'supplier', label: 'المورد', fn: r => app.supplierName(r) }, { id: 'month', label: 'الشهر', fn: r => U.toDayKey(r.Date).slice(0, 7), sortDesc: true }],
                columns: [
                    { key: 'ref', label: 'الرقم', value: r => r.Invoice_ID || r.ID || ('#' + (r._i + 1)), cls: 'fw-semibold' },
                    { key: 'Date', label: 'التاريخ', type: 'date' },
                    { key: 'supplier', label: 'المورد', value: r => app.supplierName(r) },
                    { key: 'Payment_Type', label: 'الدفع', type: 'badge', badge: r => r.Payment_Type === 'Credit' ? { text: 'آجل', cls: 'badge-danger' } : { text: 'نقدي', cls: 'badge-success' } },
                    money('Total', 'الإجمالي', { value: r => U.num(r.Total) }),
                    money('Paid', 'المدفوع', { value: r => U.num(r.Paid), mobile: false })
                ],
                kanban: {
                    avatar: r => app.supplierName(r),
                    title: r => app.supplierName(r),
                    sub: r => (r.Invoice_ID || r.ID || '') + ' • ' + U.date(r.Date),
                    badge: r => r.Payment_Type === 'Credit' ? { text: 'آجل', cls: 'badge-danger' } : { text: 'نقدي', cls: 'badge-success' },
                    amount: r => U.money(r.Total)
                },
                open: r => app.openPurchase(r),
                create: { label: 'جديد', fn: () => app.newPurchase() }
            },
            {
                id: 'purchases.suppliers', app: 'purchases', title: 'الموردون', views: ['kanban', 'list'],
                records: () => app.data.Suppliers || [],
                searchFields: ['Name', 'Phone'],
                defaultSort: { key: 'Balance', dir: 'desc' },
                filters: [{ id: 'debt', label: 'لهم مستحقات', fn: r => U.num(r.Balance) > 0 }],
                columns: [
                    { key: 'Name', label: 'المورد', cls: 'fw-semibold' },
                    { key: 'Phone', label: 'الهاتف', cls: 'ltr' },
                    money('Balance', 'الرصيد المستحق', { value: r => U.num(r.Balance) })
                ],
                kanban: {
                    avatar: r => r.Name,
                    title: r => r.Name,
                    sub: r => r.Phone || 'بدون رقم هاتف',
                    badge: r => U.num(r.Balance) > 0 ? { text: 'مستحق ' + U.money(r.Balance), cls: 'badge-danger' } : { text: 'لا يوجد مستحقات', cls: 'badge-success' }
                },
                open: r => app.openSupplier(r)
            },

            // ------------------------------------------------------------- Wallets
            {
                id: 'wallets.list', app: 'wallets', title: 'المحافظ', views: ['kanban', 'list'], defaultView: 'kanban',
                records: () => app.dynamicWallets,
                searchFields: ['name'],
                columns: [
                    { key: 'name', label: 'المحفظة', cls: 'fw-semibold' },
                    { key: 'count', label: 'عدد الحركات', type: 'number' },
                    money('profit', 'الأرباح'),
                    money('balance', 'الرصيد')
                ],
                kanban: {
                    avatar: r => r.name,
                    title: r => r.name,
                    sub: r => r.count + ' حركة • أرباح ' + U.money(r.profit),
                    amount: r => U.money(r.balance),
                    buttons: [
                        { label: 'إيداع', icon: 'fa-arrow-down', cls: 'btn-light text-success', fn: r => app.openWalletTxModal('وارد', r.name) },
                        { label: 'سحب', icon: 'fa-arrow-up', cls: 'btn-light text-danger', fn: r => app.openWalletTxModal('سحب', r.name) }
                    ]
                },
                open: r => app.openWallet(r),
                create: { label: 'حركة جديدة', fn: () => app.openWalletTxModal('وارد') }
            },
            {
                id: 'wallets.transactions', app: 'wallets', title: 'حركات المحافظ', views: ['list', 'kanban'],
                records: () => app.data.Wallets || [],
                searchFields: ['Wallet_Name', 'Name', 'Type', 'Notes', 'User'],
                dateField: 'Date',
                defaultSort: { key: 'Date', dir: 'desc' },
                filters: [
                    { id: 'in', label: 'وارد', group: 't', fn: r => app.walletTxSign(r) > 0 },
                    { id: 'out', label: 'صادر', group: 't', fn: r => app.walletTxSign(r) < 0 }
                ],
                groupBys: [{ id: 'wallet', label: 'المحفظة', fn: r => r.Wallet_Name || r.Name }, { id: 'type', label: 'النوع', fn: r => r.Type }, { id: 'day', label: 'اليوم', fn: r => U.toDayKey(r.Date), sortDesc: true }],
                columns: [
                    { key: 'Date', label: 'التاريخ', type: 'datetime' },
                    { key: 'wallet', label: 'المحفظة', value: r => r.Wallet_Name || r.Name },
                    { key: 'Type', label: 'النوع', type: 'badge', badge: r => ({ text: r.Type, cls: app.walletTxSign(r) > 0 ? 'badge-success' : 'badge-danger' }) },
                    { key: 'Notes', label: 'ملاحظات', mobile: false },
                    { key: 'User', label: 'المستخدم', mobile: false },
                    money('Profit_Margin', 'الربح', { value: r => U.num(r.Profit_Margin || r.profit) }),
                    money('Amount', 'المبلغ', { value: r => app.walletTxSign(r) * U.num(r.Amount) })
                ],
                kanban: {
                    title: r => (r.Type || '') + ' - ' + (r.Wallet_Name || r.Name || ''),
                    sub: r => U.datetime(r.Date) + (r.Notes ? ' • ' + r.Notes : ''),
                    amount: r => U.money(r.Amount),
                    color: r => app.walletTxSign(r) > 0 ? 'success' : 'danger'
                },
                create: { label: 'حركة جديدة', fn: () => app.openWalletTxModal('وارد') }
            },

            // ------------------------------------------------------------- Accounting
            { id: 'accounting.overview', app: 'accounting', title: 'الخزينة', template: 'treasury' },
            {
                id: 'accounting.journal', app: 'accounting', title: 'دفتر اليومية', views: ['list'],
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
                groupBys: [{ id: 'day', label: 'اليوم', fn: r => U.toDayKey(r.Date), sortDesc: true }, { id: 'month', label: 'الشهر', fn: r => U.toDayKey(r.Date).slice(0, 7), sortDesc: true }, { id: 'desc', label: 'البيان', fn: r => app.expDesc(r) }],
                columns: [
                    { key: 'Date', label: 'التاريخ', type: 'datetime' },
                    { key: 'desc', label: 'البيان', value: r => app.expDesc(r), cls: 'fw-semibold' },
                    { key: 'method', label: 'الدفع', type: 'badge', badge: r => app.expMethod(r) === 'Wallet' ? { text: 'محفظة' + (r.Wallet_Name ? ' - ' + r.Wallet_Name : ''), cls: 'badge-info' } : { text: 'الدرج', cls: 'badge-success' } },
                    { key: 'User', label: 'المستخدم', mobile: false },
                    money('Amount', 'المبلغ', { value: r => U.num(r.Amount) })
                ],
                kanban: { title: r => app.expDesc(r), sub: r => U.datetime(r.Date), amount: r => U.money(r.Amount), color: () => 'warning' },
                create: { label: 'مصروف جديد', fn: () => app.openAddExpenseModal() }
            },

            // ------------------------------------------------------------- Reports
            { id: 'reports.profit', app: 'reports', title: 'تقرير الأرباح', template: 'report' },
            { id: 'reports.products', app: 'reports', title: 'تحليل المنتجات', template: 'reportProducts' },

            // ------------------------------------------------------------- Settings
            { id: 'settings.general', app: 'settings', title: 'الإعدادات العامة', template: 'settings' },
            {
                id: 'settings.users', app: 'settings', title: 'المستخدمون', views: ['list', 'kanban'],
                records: () => (app.data.Users || []).map((u, i) => ({ _k: i, name: u.Username || u.username || u.Name || u.User || '—', role: u.Role || u.role || '', store: u.Store || u.Branch || '' })),
                searchFields: ['name', 'role'],
                groupBys: [{ id: 'role', label: 'الصلاحية', fn: r => r.role === 'admin' ? 'مدير' : 'موظف' }],
                columns: [
                    { key: 'name', label: 'اسم المستخدم', cls: 'fw-semibold' },
                    { key: 'role', label: 'الصلاحية', type: 'badge', badge: r => r.role === 'admin' ? { text: 'مدير', cls: 'badge-brand' } : { text: 'موظف', cls: 'badge-info' } },
                    { key: 'store', label: 'الفرع' }
                ],
                kanban: { avatar: r => r.name, title: r => r.name, badge: r => r.role === 'admin' ? { text: 'مدير', cls: 'badge-brand' } : { text: 'موظف', cls: 'badge-info' } }
            }
        ];
        const map = {};
        defs.forEach(d => { map[d.id] = d; });
        return map;
    }
};
