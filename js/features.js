/* =====================================================================
   Optional features (Settings › Features). Every feature can be switched
   on or off by the administrator; switched off, the app behaves exactly
   as before. This file holds the catalog of features and their settings,
   a generic dialog form, staff permissions, manager approval by PIN,
   the alerts bell, HR & payroll, the offline queue, automatic backups,
   the daily WhatsApp report, the public catalog and the customer display.
   ===================================================================== */
(function () {
    const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
    /** Memo for heavy getters: recomputed only when its key (data version + inputs) changes. */
    const memo = {};
    const cached = (name, key, fn) => { const m = memo[name]; if (m && m.k === key) return m.v; const v = fn(); memo[name] = { k: key, v }; return v; };

    const SECTIONS = [
        { id: 'staff', label: 'الموظفون والرقابة', icon: 'fa-user-shield' },
        { id: 'stock', label: 'المشتريات والمخزون والتسعير', icon: 'fa-boxes-stacked' },
        { id: 'crm', label: 'العملاء والأقساط والصيانة', icon: 'fa-handshake' },
        { id: 'finance', label: 'المحاسبة المتقدمة', icon: 'fa-scale-balanced' },
        { id: 'ops', label: 'التشغيل والأتمتة', icon: 'fa-gears' },
        { id: 'apps', label: 'تطبيقات النظام', icon: 'fa-table-cells' }
    ];
    const N = (k, label, def, extra) => Object.assign({ k, label, type: 'number', def }, extra || {});
    const C = (k, label, def) => ({ k, label, type: 'check', def });
    const T = (k, label, def, extra) => Object.assign({ k, label, type: 'text', def }, extra || {});
    const FEATURES = [
        // ---- phase 4: staff, permissions & control
        { key: 'perms', sec: 'staff', icon: 'fa-user-lock', title: 'صلاحيات تفصيلية لكل موظف', desc: 'حدد لكل موظف ما يستطيع فعله: البيع، الخصم، البيع الآجل، المرتجعات، الصيانة والتحصيل، المحافظ المسموح بها، المصروفات، رؤية التكلفة والأرباح، وعرض المخزون والعملاء.', link: { action: 'settings.users', label: 'المستخدمون والصلاحيات' } },
        {
            key: 'approvals', sec: 'staff', icon: 'fa-key', title: 'موافقة المدير برمز PIN', desc: 'عمليات حساسة يقوم بها الموظف تتوقف حتى يكتب المدير رمزه على نفس الجهاز، وتُسجل الموافقة على المستند وفي سجل التدقيق.', extra: 'pin',
            opts: [N('discount_pct', 'خصم الموظف أكبر من (%)', 10), C('below_cost', 'البيع بأقل من التكلفة', true), N('return_days', 'مرتجع بعد عدد أيام من البيع', 14), C('return_noinv', 'مرتجع بدون فاتورة', true), N('expense_max', 'مصروف أكبر من (0 = بدون)', 0), C('wallet_override', 'تجاوز حدود المحفظة', true), C('credit_limit', 'تجاوز حد ائتمان العميل', true)]
        },
        {
            key: 'hr', sec: 'staff', icon: 'fa-id-card', title: 'شؤون الموظفين والرواتب', desc: 'ملفات الموظفين، الحضور والانصراف، السلف والمكافآت والخصومات، كشف الرواتب الشهري بعمولات البيع والصيانة، وترحيل الرواتب والسلف للحسابات.', link: { app: 'hr', label: 'فتح شؤون الموظفين' },
            opts: [N('workdays', 'أيام العمل في الشهر', 26), C('absence_deduct', 'خصم أيام الغياب من الراتب', false)]
        },
        {
            key: 'alerts', sec: 'staff', icon: 'fa-bell', title: 'تنبيهات المدير', desc: 'جرس في أعلى الشاشة يجمع ما يحتاج انتباهك: عجز الوردية، فاتورة ملغاة، خصم كبير أو موافقة استثنائية، محفظة قريبة من حدها، نفاد المخزون، أقساط وشيكات مستحقة، تجاوز الموازنة...',
            opts: [N('days', 'فترة المتابعة (يوم)', 7), N('discount_pct', 'تنبيه عند خصم أكبر من (%)', 15), N('shift_diff', 'تنبيه عند فرق وردية أكبر من', 20), C('stock', 'نفاد المخزون', true), C('installments', 'الأقساط المتأخرة', true)]
        },
        // ---- phase 5: purchasing, stock & pricing
        { key: 'po', sec: 'stock', icon: 'fa-file-signature', title: 'أوامر الشراء', desc: 'طلب عرض سعر ← أمر شراء مؤكد ← استلام جزئي أو كامل يُنشئ فاتورة المشتريات تلقائياً ويتابع الكميات المتبقية وتأخر المورد.', link: { action: 'purchases.orders', label: 'أوامر الشراء' } },
        {
            key: 'reorder', sec: 'stock', icon: 'fa-wand-magic-sparkles', title: 'اقتراحات الشراء الذكية', desc: 'كمية الطلب المقترحة من معدل البيع الفعلي ومدة توريد المورد والكميات المطلوبة في أوامر مفتوحة، مع إنشاء أمر شراء لكل مورد بضغطة.', link: { action: 'purchases.suggest', label: 'اقتراحات الشراء' },
            opts: [N('days', 'احسب معدل البيع من آخر (يوم)', 60), N('lead', 'مدة التوريد الافتراضية (يوم)', 7), N('cover', 'يكفي المخزون بعد الطلب (يوم)', 30)]
        },
        { key: 'variants', sec: 'stock', icon: 'fa-palette', title: 'متغيرات المنتج', desc: 'لون وسعة ومقاس: كل متغير بباركود وسعر ومخزون مستقل، يُنشأ دفعة واحدة ويُجمع تحت المنتج الأساسي في القوائم والتقارير.', link: { action: 'inventory.products', label: 'المنتجات' } },
        { key: 'pricelists', sec: 'stock', icon: 'fa-tags', title: 'قوائم الأسعار', desc: 'سعر قطاعي وسعر جملة لكل منتج وقوائم خاصة بنسبة خصم، تُطبق تلقائياً في نقطة البيع حسب قائمة العميل.', opts: [{ k: 'lists', label: 'قوائم إضافية (اسم:نسبة الخصم)', type: 'textarea', def: 'VIP:5', ph: 'VIP:5' }] },
        { key: 'promotions', sec: 'stock', icon: 'fa-gift', title: 'العروض التلقائية', desc: 'اشترِ 2 والثالث بخصم، خصم نسبة على صنف أو تصنيف، خصم على الفاتورة فوق مبلغ — تُطبق تلقائياً في نقطة البيع ولا تُحسب من حد خصم الموظف.', link: { action: 'sales.promotions', label: 'العروض' } },
        { key: 'coupons', sec: 'stock', icon: 'fa-ticket', title: 'كوبونات الخصم', desc: 'أكواد خصم بنسبة أو مبلغ، بحد أدنى للفاتورة وعدد مرات استخدام وتاريخ انتهاء، تُكتب في شاشة الدفع.', link: { action: 'sales.coupons', label: 'الكوبونات' } },
        // ---- phase 6: customers, installments, repairs
        {
            key: 'loyalty', sec: 'crm', icon: 'fa-crown', title: 'نقاط الولاء وفئات العملاء', desc: 'يكسب العميل نقاطاً على كل فاتورة ويستبدلها خصماً في نقطة البيع، مع فئات (فضي، ذهبي...) حسب إجمالي مشترياته تضاعف النقاط. المرتجع والإلغاء يعكسان النقاط.', link: { action: 'customers.loyalty', label: 'حركات النقاط' },
            opts: [N('earn_per', 'نقطة لكل (جنيه)', 10), N('point_value', 'قيمة النقطة عند الاستبدال (جنيه)', 0.1, { step: '0.01' }), N('min_redeem', 'أقل عدد نقاط للاستبدال', 50), { k: 'tiers', label: 'الفئات (اسم:حد الإنفاق:مضاعف)', type: 'textarea', def: 'فضي:0:1\nذهبي:20000:1.5\nبلاتيني:50000:2' }]
        },
        {
            key: 'inst_plus', sec: 'crm', icon: 'fa-folder-open', title: 'ملف التقسيط المتكامل', desc: 'بيانات العميل والضامن وصور المستندات داخل العقد، غرامة تأخير بعد فترة سماح تُطبق بضغطة، وقائمة تذكير قبل الاستحقاق على واتساب.', link: { action: 'installments.reminders', label: 'التذكيرات والغرامات' },
            opts: [N('late_fee', 'غرامة التأخير', 50), { k: 'late_type', label: 'نوع الغرامة', type: 'select', def: 'fixed', options: [['fixed', 'مبلغ ثابت لكل قسط'], ['pct', 'نسبة من القسط المتأخر']] }, N('grace_days', 'فترة السماح بعد الاستحقاق (يوم)', 3), N('remind_days', 'التذكير قبل الاستحقاق (يوم)', 3)]
        },
        {
            key: 'tracking', sec: 'crm', icon: 'fa-qrcode', title: 'تتبع الصيانة للعميل', desc: 'رابط وQR على إيصال الاستلام يعرض للعميل حالة جهازه لحظياً بدون حساب (يظهر الاسم الأول والموديل والحالة فقط).',
            opts: [T('phone', 'رقم التواصل الظاهر للعميل', ''), C('show_cost', 'إظهار التكلفة للعميل', true), T('base_url', 'رابط الموقع العام (اختياري)', '', { ph: 'https://step-ecbb5.web.app' })]
        },
        { key: 'repair_warranty', sec: 'crm', icon: 'fa-shield-heart', title: 'ضمان الإصلاح', desc: 'عند عودة نفس الجهاز خلال مدة الضمان يُستلم كإصلاح بضمان بدون تكلفة، مع تقرير بتكلفة الضمان (قطع الغيار) والفني.', opts: [N('days', 'مدة ضمان الإصلاح (يوم)', 30)] },
        // ---- phase 7: advanced accounting & operations
        { key: 'banks', sec: 'finance', icon: 'fa-building-columns', title: 'البنوك والشيكات', desc: 'حسابات بنكية وإيداع وسحب وتحويلات، شيكات واردة وصادرة بتواريخ استحقاق وتنبيهات، وتسوية بنكية مع كشف الحساب.', link: { action: 'accounting.banks', label: 'البنوك' }, opts: [N('alert_days', 'التنبيه قبل استحقاق الشيك (يوم)', 3)] },
        { key: 'budget', sec: 'finance', icon: 'fa-bullseye', title: 'الموازنة التقديرية', desc: 'موازنة شهرية لكل حساب إيرادات ومصروفات، ومقارنتها بالفعلي مع نسبة التنفيذ وتنبيه عند الاقتراب من الحد.', link: { action: 'accounting.budget', label: 'الموازنة' }, opts: [N('alert_pct', 'التنبيه عند بلوغ (%) من الموازنة', 90)] },
        { key: 'year_close', sec: 'finance', icon: 'fa-lock', title: 'إقفال السنة المالية', desc: 'قيد إقفال يرحّل صافي الإيرادات والمصروفات إلى الأرباح المرحلة (3900) ويقفل السنة محاسبياً، مع إمكانية إلغاء الإقفال.', link: { action: 'accounting.close', label: 'إقفال السنة' } },
        { key: 'assets', sec: 'finance', icon: 'fa-building', title: 'الأصول الثابتة والإهلاك', desc: 'سجل الأصول (أجهزة، أثاث، ديكور، سيارة...) وإهلاك شهري تلقائي بالقسط الثابت، وبيع أو استبعاد الأصل بأرباحه أو خسائره.', link: { action: 'accounting.assets', label: 'الأصول الثابتة' } },
        { key: 'offline', sec: 'ops', icon: 'fa-plane-slash', title: 'العمل بدون إنترنت (طابور المزامنة)', desc: 'البيع والعمليات تعمل دائماً بدون إنترنت؛ هذه الخاصية تعرض طابور العمليات المحفوظة على الجهاز وحالة رفعها، وتميّز الفواتير المسجلة دون اتصال.' },
        { key: 'auto_backup', sec: 'ops', icon: 'fa-clock-rotate-left', title: 'نسخ احتياطي يومي تلقائي', desc: 'نسخة كاملة يومياً على جهاز المدير مع الاحتفاظ بآخر النسخ، وتنزيلها أو استعادتها بضغطة.', extra: 'backups', opts: [N('keep', 'عدد النسخ المحفوظة', 7), C('download', 'تنزيل ملف النسخة تلقائياً كل يوم', false)] },
        { key: 'daily_report', sec: 'ops', icon: 'fa-paper-plane', title: 'تقرير يومي على واتساب', desc: 'ملخص اليوم (مبيعات، أرباح، مصروفات، صيانة، محافظ، نقدية الدرج، المتأخرات) جاهز للإرسال لرقم المالك بضغطة، مع تنبيه في موعده.', extra: 'report', opts: [{ k: 'phone', label: 'رقم واتساب المالك', type: 'tel', def: '' }, N('hour', 'موعد التقرير (الساعة 0-23)', 22), C('profit', 'تضمين الأرباح', true)] },
        { key: 'catalog', sec: 'ops', icon: 'fa-store', title: 'كتالوج أونلاين', desc: 'صفحة عامة بأسماء المنتجات وأسعارها وتوفرها فقط (بدون التكلفة أو الكميات) للمشاركة مع العملاء، مع طلب عبر واتساب.', extra: 'catalog', opts: [{ k: 'phone', label: 'رقم واتساب الطلبات', type: 'tel', def: '' }, C('show_out', 'إظهار الأصناف غير المتوفرة', true), C('show_price', 'إظهار الأسعار في الكتالوج', true), C('auto', 'تحديث الكتالوج تلقائياً عند تغيّر المخزون أو الأسعار', true), C('requests', 'السماح للعملاء بطلب منتج غير موجود', true), T('note', 'رسالة أعلى الكتالوج', ''), T('address', 'العنوان (يظهر في الكتالوج)', ''), T('hours', 'مواعيد العمل', '')] },
        { key: 'display', sec: 'ops', icon: 'fa-display', title: 'شاشة العميل', desc: 'شاشة ثانية مواجهة للعميل تعرض الأصناف والخصومات والإجمالي لحظياً أثناء البيع، ثم رسالة شكر.', extra: 'display' },
        { key: 'eta', sec: 'ops', icon: 'fa-file-invoice', title: 'الفاتورة والإيصال الإلكتروني (مصلحة الضرائب)', desc: 'يحتاج تسجيلاً رسمياً في منظومة الفاتورة الإلكترونية وشهادة توقيع إلكتروني وخادماً وسيطاً للتوقيع والإرسال، لذلك لا يمكن تفعيله من داخل التطبيق وحده.', disabled: true },
        // ---- existing apps
        { key: 'app_maintenance', sec: 'apps', icon: 'fa-screwdriver-wrench', title: 'الصيانة', desc: 'استلام وإصلاح وتسليم الأجهزة.', def: true },
        { key: 'app_installments', sec: 'apps', icon: 'fa-hand-holding-dollar', title: 'الأقساط', desc: 'البيع بالتقسيط وعقود الأقساط والتحصيل.', def: true },
        { key: 'app_wallets', sec: 'apps', icon: 'fa-wallet', title: 'المحافظ الإلكترونية', desc: 'فودافون كاش وغيرها: الإيداع والسحب والعمولات.', def: true },
        { key: 'app_shortages', sec: 'apps', icon: 'fa-clipboard-list', title: 'النواقص', desc: 'طلبات العملاء لأصناف غير متوفرة.', def: true }
    ];
    const BY_KEY = {};
    FEATURES.forEach(f => { BY_KEY[f.key] = f; });

    const PERMS = [
        { k: 'sell', label: 'البيع من نقطة البيع', icon: 'fa-cash-register' },
        { k: 'discount', label: 'منح خصم في الفاتورة', icon: 'fa-percent' },
        { k: 'credit', label: 'البيع الآجل والتقسيط', icon: 'fa-hand-holding-dollar' },
        { k: 'returns', label: 'المرتجعات والاستبدال', icon: 'fa-rotate-left' },
        { k: 'maintenance', label: 'استلام وتحديث الصيانة', icon: 'fa-screwdriver-wrench' },
        { k: 'maint_collect', label: 'تسليم الأجهزة وتحصيل الصيانة', icon: 'fa-money-bill-wave' },
        { k: 'wallets', label: 'عمليات المحافظ', icon: 'fa-wallet' },
        { k: 'expenses', label: 'تسجيل المصروفات', icon: 'fa-receipt' },
        { k: 'collect', label: 'تحصيل الأقساط ومديونيات العملاء', icon: 'fa-coins' },
        { k: 'shortages', label: 'النواقص', icon: 'fa-clipboard-list' },
        { k: 'see_cost', label: 'رؤية التكلفة والأرباح', icon: 'fa-eye' },
        { k: 'view_stock', label: 'عرض المخزون والأرصدة', icon: 'fa-boxes-stacked' },
        { k: 'view_customers', label: 'عرض العملاء والأقساط', icon: 'fa-address-book' }
    ];

    // ---------------- local backups (IndexedDB on this device)
    const BK_DB = '2m-erp-backups';
    function idb() {
        return new Promise((res, rej) => {
            const r = indexedDB.open(BK_DB, 1);
            r.onupgradeneeded = () => r.result.createObjectStore('snaps', { keyPath: 'id' });
            r.onsuccess = () => res(r.result);
            r.onerror = () => rej(r.error);
        });
    }
    async function idbRun(mode, fn) {
        const db = await idb();
        return new Promise((res, rej) => {
            const tx = db.transaction('snaps', mode);
            const out = fn(tx.objectStore('snaps'));
            tx.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
            tx.onerror = () => rej(tx.error);
        });
    }
    let bc = null;

    window.FeaturesMixin = {
        FEATURES, FEATURE_SECTIONS: SECTIONS, PERMS,

        // =================================================================
        // Feature switches & settings
        // =================================================================
        get featMap() { const m = this.cfg('features', {}); return m && typeof m === 'object' ? m : {}; },
        feat(key) {
            const m = this.featMap;
            if (m[key] !== undefined) return m[key] === true;
            return !!(BY_KEY[key] && BY_KEY[key].def);
        },
        /** A setting of a feature (its default when never saved). */
        fo(key, opt) {
            const o = this.cfg('feat_' + key, {}) || {};
            if (o[opt] !== undefined && o[opt] !== '' && o[opt] !== null) return o[opt];
            const d = BY_KEY[key] && (BY_KEY[key].opts || []).find(x => x.k === opt);
            return d ? d.def : undefined;
        },
        fs: { q: '', sec: 'all', drafts: {} },
        get featList() {
            const q = U.norm(this.fs.q.trim());
            return FEATURES.filter(f => (this.fs.sec === 'all' || f.sec === this.fs.sec) && (!q || U.norm(f.title + ' ' + f.desc).includes(q)));
        },
        featSectionList(sec) { return this.featList.filter(f => f.sec === sec); },
        featCount(sec) { const l = FEATURES.filter(f => !f.disabled && (!sec || f.sec === sec)); return { on: l.filter(f => this.feat(f.key)).length, total: l.length }; },
        initFeatDraft(f) {
            if (!f.opts || this.fs.drafts[f.key]) return;
            const d = {};
            f.opts.forEach(o => { d[o.k] = this.fo(f.key, o.k); });
            this.fs.drafts[f.key] = d;
        },
        async toggleFeature(f) {
            if (f.disabled) return;
            const on = !this.feat(f.key);
            const map = Object.assign({}, this.featMap, { [f.key]: on });
            const ok = await this.setCfg('features', map, (on ? 'تم تفعيل ' : 'تم إيقاف ') + '«' + f.title + '»');
            if (ok && on) {
                this.initFeatDraft(f);
                if (f.key === 'approvals' && !this.cfg('approval_email', '')) this.showToast('اضبط رمز PIN للمدير من بطاقة الخاصية', 'warning');
                if (f.key === 'auto_backup') setTimeout(() => this.runAutoBackup(), 1500);
            }
        },
        async saveFeatOpts(f) {
            const d = this.fs.drafts[f.key];
            if (!d) return;
            const out = {};
            (f.opts || []).forEach(o => {
                let v = d[o.k];
                if (o.type === 'number') v = v === '' || v === null || v === undefined ? o.def : Number(v);
                if (o.type === 'check') v = !!v;
                out[o.k] = v;
            });
            await this.setCfg('feat_' + f.key, out, 'تم حفظ إعدادات «' + f.title + '»');
        },
        featLink(f) {
            if (!f.link) return;
            if (f.link.app) return this.openApp(f.link.app);
            const a = this.actions[f.link.action];
            if (a) this.openApp(a.app, f.link.action);
        },
        /** Apps and menus switched by features (and staff permissions). */
        appAllowed(a) {
            if (!a) return false;
            if (a.feature && !this.feat(a.feature)) return false;
            if (this.isAdmin) return true;
            if (a.admin) return !!(a.perm && this.feat('perms') && this.can(a.perm));
            return !a.need || [].concat(a.need).some(p => this.can(p));
        },
        appMenus(a) {
            if (!a) return [];
            return a.menus.filter(m => (!m.feature || this.feat(m.feature)) && (!m.anyFeature || m.anyFeature.some(k => this.feat(k)))
                && (this.isAdmin || (!m.admin && (!a.admin || m.worker))));
        },

        // =================================================================
        // Generic dialog form: openGForm({ title, icon, fields, data, submit })
        // field: { k, label, type: text|number|date|month|tel|textarea|select|check|password, options, req, show, help, ph, step, list }
        // =================================================================
        gf: null,
        openGForm(spec) {
            const data = Object.assign({}, spec.data || {});
            (spec.fields || []).forEach(f => { if (data[f.k] === undefined || data[f.k] === null) data[f.k] = f.def !== undefined ? f.def : (f.type === 'check' ? false : ''); });
            this.gf = Object.assign({ okLabel: 'حفظ', icon: 'fa-pen-to-square', size: '' }, spec, { data });
            this.openDialog('gform');
        },
        get gfFields() { return this.gf ? this.gf.fields.filter(f => !f.show || f.show(this.gf.data, this)) : []; },
        gfOptions(f) {
            const o = typeof f.options === 'function' ? f.options(this.gf.data, this) : f.options;
            return (o || []).map(x => (Array.isArray(x) ? { v: x[0], t: x[1] } : (x && typeof x === 'object' ? x : { v: x, t: x })));
        },
        get gfValid() { return !!this.gf && this.gfFields.every(f => !f.req || (this.gf.data[f.k] !== '' && this.gf.data[f.k] !== undefined && this.gf.data[f.k] !== null)); },
        async submitGForm() {
            const g = this.gf;
            if (!g || !this.gfValid || this.loading) return;
            const d = Object.assign({}, g.data);
            g.fields.forEach(f => {
                if (f.type === 'number') d[f.k] = d[f.k] === '' || d[f.k] === null ? '' : Number(d[f.k]);
                if (f.type === 'check') d[f.k] = !!d[f.k];
            });
            const ok = await g.submit(d);
            if (ok !== false && this.dialog === 'gform' && this.gf === g) this.closeDialog();
        },

        // =================================================================
        // Staff permissions
        // =================================================================
        get myPerms() {
            const u = (this.data.Users || []).find(x => x._id === this.user.uid);
            return Object.assign({}, Server.PERM_DEFAULTS, U.parseJSON(u && u.Perms, {}) || {});
        },
        /** Can the signed-in user do this? (administrators always can) */
        can(p) {
            if (this.isAdmin) return true;
            if (!this.feat('perms')) return !['see_cost', 'view_stock', 'view_customers'].includes(p);
            return !!this.myPerms[p];
        },
        get seeCost() { return this.can('see_cost'); },
        walletOk(name) {
            if (this.isAdmin || !this.feat('perms')) return true;
            const l = U.parseJSON(this.myPerms.wallet_list, []) || [];
            return !l.length || l.includes(name);
        },
        permDefaults() { return Object.assign({ wallet_list: [] }, Server.PERM_DEFAULTS); },

        // =================================================================
        // Manager approval (PIN typed on this device)
        // =================================================================
        pinAsk: { open: false, reasons: [], error: '', pin: '', resolve: null },
        /** Ask the manager's PIN over whatever is on screen (the form being saved stays open). */
        requestPin(reasons, error) {
            return new Promise(resolve => {
                if (this.pinAsk.resolve) this.pinAsk.resolve(null);
                this.pinAsk = { open: true, reasons: reasons || [], error: error || '', pin: '', resolve };
                this.$nextTick(() => { const el = document.querySelector('[data-pin-input]'); if (el) el.focus(); });
            });
        },
        submitPin() {
            if (!/^\d{4,8}$/.test(this.pinAsk.pin)) return;
            const r = this.pinAsk.resolve, pin = this.pinAsk.pin;
            this.pinAsk = { open: false, reasons: [], error: '', pin: '', resolve: null };
            if (r) r(pin);
        },
        cancelPin() {
            const r = this.pinAsk.resolve;
            this.pinAsk = { open: false, reasons: [], error: '', pin: '', resolve: null };
            if (r) r(null);
        },
        /** A check made on the screen (credit limit...) approved by the manager's PIN. */
        async approveHere(reason) {
            if (this.isAdmin) return true;
            if (!this.feat('approvals')) return false;
            const res = await this.callApi('verifyApproval', { reason });
            return !!(res && res.success);
        },
        get approvalPinSet() { return !!this.cfg('approval_email', ''); },
        pinForm: { pin: '', pin2: '' },
        async savePin() {
            const f = this.pinForm;
            if (!/^\d{4,8}$/.test(f.pin)) return this.showToast('الرمز من 4 إلى 8 أرقام', 'error');
            if (f.pin !== f.pin2) return this.showToast('الرمزان غير متطابقين', 'error');
            const ok = await this.apiWrite('setApprovalPin', { pin: f.pin }, 'تم حفظ رمز موافقة المدير');
            if (ok) this.pinForm = { pin: '', pin2: '' };
        },

        // =================================================================
        // Alerts bell
        // =================================================================
        alertsOpen: false,
        alertSeen: U.parseJSON(localStorage.getItem('2m_alerts_seen'), []) || [],
        deniedTables: [],
        get alerts() {
            if (!this.isAdmin) return [];
            const key = [this.dataVersion, this.deniedTables.join(','), U.today(), this.dailyReportDue, this.offlinePending.length, this.backupDue].join('|');
            return cached('alerts', key, () => this.buildAlerts());
        },
        buildAlerts() {
            const out = [];
            const A = (id, icon, level, title, text, go, date) => out.push({ id, icon, level, title, text, go, date: date || '' });
            const today = U.today();
            if (this.deniedTables.length) A('rules:' + this.deniedTables.length, 'fa-shield-halved', 'danger', 'قواعد قاعدة البيانات تحتاج تحديثاً', 'انشر ملف firestore.rules الجديد من Firebase Console › Firestore › Rules لتعمل الخصائص الجديدة (' + this.deniedTables.join('، ') + ')', null, '');
            if (!this.feat('alerts')) return out;
            const days = Math.max(1, U.num(this.fo('alerts', 'days')));
            const since = U.addDays(today, -days);
            (this.data.VoidedSales || []).filter(s => U.toDayKey(s.Voided_At || s.Date) >= since).forEach(s => A('void:' + this.saleKey(s), 'fa-ban', 'danger', 'فاتورة ملغاة ' + this.saleRef(s), U.money(s.Total) + ' — بواسطة ' + (s.Voided_By || '—') + (s.Void_Reason ? ' — ' + s.Void_Reason : ''), () => this.openSale(s), s.Voided_At || s.Date));
            const dp = U.num(this.fo('alerts', 'discount_pct'));
            (this.data.Sales || []).filter(s => U.toDayKey(s.Date) >= since).forEach(s => {
                const g = U.num(s.Gross), manual = U.num(s.Discount) - U.num(s.Promo_Discount) - U.num(s.Coupon_Discount) - U.num(s.Points_Discount);
                if (dp > 0 && g > 0 && manual / g * 100 > dp) A('disc:' + this.saleKey(s), 'fa-percent', 'warning', 'خصم ' + Math.round(manual / g * 100) + '% على ' + this.saleRef(s), U.money(manual) + ' — ' + (s.User || '') + ' — ' + (s.Customer || ''), () => this.openSale(s), s.Date);
                if (s.Approved) A('appr:' + this.saleKey(s), 'fa-key', 'info', 'موافقة مدير على ' + this.saleRef(s), s.Approved + ' — ' + (s.User || ''), () => this.openSale(s), s.Date);
                if (s.Negative_Stock) A('neg:' + this.saleKey(s), 'fa-arrow-down-wide-short', 'warning', 'بيع بالسالب ' + this.saleRef(s), 'أصناف بيعت بأكثر من رصيدها', () => this.openSale(s), s.Date);
            });
            const sd = U.num(this.fo('alerts', 'shift_diff'));
            (this.data.Shifts || []).filter(s => s.Status === 'Closed' && U.toDayKey(s.Close_Time) >= since && Math.abs(U.num(s.Difference)) > sd).forEach(s => A('shift:' + s.ID, 'fa-cash-register', U.num(s.Difference) < 0 ? 'danger' : 'warning', (U.num(s.Difference) < 0 ? 'عجز' : 'زيادة') + ' وردية ' + U.money(Math.abs(U.num(s.Difference))), (s.User || '') + ' — ' + (s.Store || '') + ' — ' + U.datetime(s.Close_Time), () => this.doAction('accounting.shifts'), s.Close_Time));
            this.walletAlerts.forEach(w => A('wal:' + w.name + ':' + today + ':' + Math.round(w.top / 10), 'fa-wallet', w.top >= 100 ? 'danger' : 'warning', 'المحفظة ' + w.name + ' عند ' + Math.round(w.top) + '% من حدها', 'راجع حدود الإيداع والسحب والرصيد', () => this.openWallet(w), today));
            if (this.fo('alerts', 'stock')) {
                const out0 = (this.data.Inventory || []).filter(i => U.num(i.Stock) <= 0).length;
                if (out0) A('stock:' + today + ':' + out0, 'fa-box-open', 'warning', out0 + ' صنف نفد من المخزون', 'راجع إعادة الطلب واقتراحات الشراء', () => this.openApp('inventory', 'inventory.reorder'), today);
            }
            if (this.fo('alerts', 'installments') && this.feat('app_installments')) {
                const late = this.allInstallmentsList.filter(l => l.isLate);
                if (late.length) A('inst:' + today + ':' + late.length, 'fa-hand-holding-dollar', 'danger', late.length + ' قسط متأخر', 'بإجمالي ' + U.money(U.sum(late, l => l.amount)), () => this.openApp('installments', 'installments.due'), today);
            }
            if (this.feat('inst_plus')) { const f = this.lateFeeCandidates; if (f.count) A('fee:' + today + ':' + f.count, 'fa-gavel', 'info', 'غرامات تأخير مستحقة على ' + f.count + ' عقد', 'بقيمة ' + U.money(f.total) + ' — طبّقها من التذكيرات', () => this.openApp('installments', 'installments.reminders'), today); }
            if (this.feat('banks')) this.chequesDue.forEach(q => A('chq:' + q.ID + ':' + (q.Due_Date < today ? 'late' : 'due'), 'fa-money-check', q.Due_Date < today ? 'danger' : 'warning', (q.Dir === 'in' ? 'شيك وارد' : 'شيك صادر') + ' رقم ' + q.Number + (q.Due_Date < today ? ' متأخر' : ' يستحق ' + U.date(q.Due_Date)), U.money(q.Amount) + ' — ' + (q.Customer || q.Supplier_Name || ''), () => this.openApp('accounting', 'accounting.cheques'), q.Due_Date));
            if (this.feat('budget')) this.budgetAlerts.forEach(b => A('bud:' + b.month + ':' + b.code + ':' + (b.pct >= 100 ? 'over' : 'near'), 'fa-bullseye', b.pct >= 100 ? 'danger' : 'warning', b.name + ' بلغ ' + Math.round(b.pct) + '% من الموازنة', U.money(b.actual) + ' من ' + U.money(b.budget), () => this.openApp('accounting', 'accounting.budget'), today));
            if (this.feat('po')) (this.data.PurchaseOrders || []).filter(p => ['مؤكد', 'استلام جزئي'].includes(p.Status) && p.Expected_Date && p.Expected_Date < today).forEach(p => A('po:' + p.ID, 'fa-truck-ramp-box', 'warning', 'تأخر توريد ' + (p.Doc_No || p.ID), (p.Supplier_Name || '') + ' — كان متوقعاً ' + U.date(p.Expected_Date), () => this.openPO(p), p.Expected_Date));
            if (this.feat('catalog') && this.catalogRequestsNew.length) { const n = this.catalogRequestsNew; A('creq:' + n.length + ':' + n[n.length - 1].ID, 'fa-store', 'info', n.length + ' طلب جديد من الكتالوج', n.slice(0, 3).map(r => r.Item).join('، '), () => this.openApp('sales', 'sales.catalogRequests'), U.toDayKey(n[n.length - 1].Date)); }
            if (this.feat('daily_report') && this.dailyReportDue) A('dr:' + today, 'fa-paper-plane', 'info', 'تقرير اليوم جاهز للإرسال', 'اضغط لإرساله على واتساب', () => this.sendDailyReport(), today);
            if (this.feat('offline') && this.offlinePending.length) A('off:' + this.offlinePending.length, 'fa-cloud-arrow-up', 'warning', this.offlinePending.length + ' عملية لم تُرفع بعد', 'محفوظة على هذا الجهاز وتُرفع عند عودة الاتصال', () => this.openDialog('offlineQueue'), '');
            if (!this.feat('auto_backup') && this.backupDue) A('backup:' + today.slice(0, 7), 'fa-shield-halved', 'info', 'لا توجد نسخة احتياطية حديثة', 'نزّل نسخة من الإعدادات أو فعّل النسخ التلقائي', () => this.openApp('settings', 'settings.general'), '');
            const rank = { danger: 0, warning: 1, info: 2 };
            return out.sort((a, b) => rank[a.level] - rank[b.level] || String(b.date).localeCompare(String(a.date)));
        },
        get alertsUnread() { const seen = new Set(this.alertSeen); return this.alerts.filter(a => !seen.has(a.id)).length; },
        alertIsNew(a) { return !this.alertSeen.includes(a.id); },
        markAlertsRead() {
            this.alertSeen = U.uniq(this.alertSeen.concat(this.alerts.map(a => a.id))).slice(-600);
            localStorage.setItem('2m_alerts_seen', JSON.stringify(this.alertSeen));
        },
        openAlert(a) {
            if (!this.alertSeen.includes(a.id)) { this.alertSeen = this.alertSeen.concat(a.id).slice(-600); localStorage.setItem('2m_alerts_seen', JSON.stringify(this.alertSeen)); }
            this.alertsOpen = false;
            if (a.go) a.go();
        },

        // =================================================================
        // HR: employees, attendance, advances, payroll
        // =================================================================
        hr: { month: U.today().slice(0, 7) },
        get employees() { return (this.data.Employees || []).slice().sort((a, b) => String(a.Name).localeCompare(String(b.Name), 'ar')); },
        empById(id) { return (this.data.Employees || []).find(e => e.ID === id) || null; },
        get staffUsernames() { return (this.data.Users || []).map(u => u.Username).filter(Boolean); },
        empAdvances(id) {
            return r2(U.sum((this.data.EmpTx || []).filter(t => t.Emp_ID === id && t.Type === 'advance'), t => t.Amount) - U.sum((this.data.Payslips || []).filter(p => p.Emp_ID === id && !p.Reversed), p => p.Advances));
        },
        openEmployee(e) {
            this.openGForm({
                title: e ? 'الموظف: ' + e.Name : 'موظف جديد', icon: 'fa-id-card', data: e ? Object.assign({}, e, { Active: e.Active !== false }) : { Active: true, Start_Date: U.today() },
                fields: [
                    { k: 'Name', label: 'الاسم', req: true }, { k: 'Job', label: 'الوظيفة', ph: 'بائع، فني صيانة...' }, { k: 'Phone', label: 'الهاتف', type: 'tel' },
                    { k: 'Username', label: 'مستخدم النظام', type: 'select', options: () => [['', '— غير مرتبط —']].concat(this.staffUsernames.map(u => [u, u])), help: 'لحساب عمولة مبيعاته وحضوره' },
                    { k: 'Salary', label: 'الراتب الشهري', type: 'number', req: true },
                    { k: 'Commission_Pct', label: 'عمولة المبيعات %', type: 'number', help: 'فارغ = حسب إعدادات العمولات العامة' },
                    { k: 'Tech_Pct', label: 'عمولة الصيانة % من المصنعية', type: 'number' },
                    { k: 'Start_Date', label: 'تاريخ التعيين', type: 'date' }, { k: 'Active', label: 'على رأس العمل', type: 'check' }, { k: 'Notes', label: 'ملاحظات', type: 'textarea' }
                ],
                submit: d => this.apiWrite('saveEmployee', d, e ? 'تم تحديث بيانات الموظف' : 'تمت إضافة الموظف')
            });
        },
        openEmpTx(type, emp) {
            const titles = { advance: 'صرف سلفة', bonus: 'مكافأة / حافز', deduction: 'خصم / جزاء' };
            this.openGForm({
                title: titles[type] || 'حركة موظف', icon: type === 'advance' ? 'fa-money-bill-transfer' : type === 'bonus' ? 'fa-award' : 'fa-scale-unbalanced',
                data: { empId: emp ? emp.ID : '', type, month: this.hr.month, method: 'Cash' },
                fields: [
                    { k: 'empId', label: 'الموظف', type: 'select', req: true, options: () => [['', '— اختر —']].concat(this.employees.filter(e => e.Active !== false).map(e => [e.ID, e.Name])) },
                    { k: 'type', label: 'النوع', type: 'select', options: [['advance', 'سلفة (تُصرف الآن وتُخصم من الراتب)'], ['bonus', 'مكافأة على راتب الشهر'], ['deduction', 'خصم من راتب الشهر']] },
                    { k: 'amount', label: 'المبلغ', type: 'number', req: true },
                    { k: 'month', label: 'شهر الراتب', type: 'month', show: d => d.type !== 'advance' },
                    { k: 'method', label: 'الصرف من', type: 'select', options: [['Cash', 'نقدية الدرج'], ['Wallet', 'محفظة']], show: d => d.type === 'advance' },
                    { k: 'walletName', label: 'المحفظة', type: 'select', options: () => [['', '— اختر —']].concat(this.dynamicWallets.map(w => [w.name, w.name])), show: d => d.type === 'advance' && d.method === 'Wallet' },
                    { k: 'note', label: 'البيان' }
                ],
                submit: d => this.apiWrite('addEmpTx', d, 'تم تسجيل الحركة')
            });
        },
        /** Sales and gross profit of a user over [from, to] (returns deducted). */
        userSales(user, from, to) {
            let sales = 0, profit = 0;
            (this.data.Sales || []).forEach(s => { if ((s.User || '') === user && U.inRange(s.Date, from, to)) { sales += U.num(s.Total); profit += U.num(s.Total) - this.saleCost(s); } });
            (this.data.Returns || []).forEach(r => { if ((r.User || '') === user && U.inRange(r.Date, from, to)) { sales -= U.num(r.Total); profit -= U.num(r.Total) - U.num(r.Cost); } });
            return { sales: r2(sales), profit: r2(profit) };
        },
        get payrollRows() { return cached('payroll', this.dataVersion + '|' + this.hr.month, () => this.buildPayroll(this.hr.month)); },
        buildPayroll(m) {
            const from = m + '-01', to = U.dayKey(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0));
            const cfg = this.commissionCfg, workdays = Math.max(1, U.num(this.fo('hr', 'workdays')) || 26), deductAbs = !!this.fo('hr', 'absence_deduct');
            return this.employees.filter(e => e.Active !== false || (this.data.Payslips || []).some(p => p.Emp_ID === e.ID && p.Month === m)).map(e => {
                const slip = (this.data.Payslips || []).find(p => p.Emp_ID === e.ID && p.Month === m && !p.Reversed) || null;
                const st = e.Username ? this.userSales(e.Username, from, to) : { sales: 0, profit: 0 };
                const rate = e.Commission_Pct !== '' && e.Commission_Pct !== undefined && e.Commission_Pct !== null ? U.num(e.Commission_Pct) : U.num(cfg.rates && cfg.rates[e.Username] !== undefined && cfg.rates[e.Username] !== '' ? cfg.rates[e.Username] : (e.Username ? cfg.rate : 0));
                const salesComm = r2(Math.max(0, cfg.base === 'sales' ? st.sales : st.profit) * rate / 100);
                const jobs = (this.data.Maintenance || []).filter(x => x.Collected && U.inRange(x.Collected_Date, from, to) && x.Technician && (x.Technician === e.Name || x.Technician === e.Username));
                const labor = U.sum(jobs, x => U.num(x.Paid_Amount) - U.num(x.VAT) - U.num(x.Parts_Cost));
                const techComm = r2(Math.max(0, labor) * U.num(e.Tech_Pct) / 100);
                const tx = (this.data.EmpTx || []).filter(t => t.Emp_ID === e.ID && t.Month === m);
                const bonus = r2(U.sum(tx.filter(t => t.Type === 'bonus'), t => t.Amount));
                const att = (this.data.Attendance || []).filter(a => e.Username && a.User === e.Username && a.Day >= from && a.Day <= to);
                const present = att.filter(a => a.In && a.Status !== 'absent' && a.Status !== 'leave').length, absent = att.filter(a => a.Status === 'absent').length;
                const absDed = deductAbs ? r2(absent * U.num(e.Salary) / workdays) : 0;
                const deductions = r2(U.sum(tx.filter(t => t.Type === 'deduction'), t => t.Amount) + absDed);
                const base = U.num(e.Salary), commission = r2(salesComm + techComm);
                const gross = r2(base + commission + bonus - deductions);
                const advances = Math.max(0, this.empAdvances(e.ID));
                const adv = r2(Math.min(advances, Math.max(0, gross)));
                return { e, slip, base, salesComm, techComm, commission, bonus, deductions, absDed, gross, advances, adv, net: r2(gross - adv), present, absent, hours: r2(U.sum(att, a => a.Hours)), sales: st.sales, jobs: jobs.length };
            });
        },
        get payrollTotals() { const r = this.payrollRows; return { gross: r2(U.sum(r, x => x.slip ? x.slip.Gross : x.gross)), net: r2(U.sum(r, x => x.slip ? x.slip.Net : x.net)), paid: r.filter(x => x.slip).length, count: r.length }; },
        payrollShift(n) { const d = new Date(this.hr.month + '-01T00:00:00'); d.setMonth(d.getMonth() + n); this.hr.month = U.dayKey(d).slice(0, 7); },
        paySalaryRow(row) {
            this.openGForm({
                title: 'صرف راتب ' + row.e.Name + ' — ' + this.hr.month, icon: 'fa-money-check-dollar', okLabel: 'صرف الراتب',
                data: { empId: row.e.ID, month: this.hr.month, base: row.base, commission: row.commission, bonus: row.bonus, deductions: row.deductions, advances: row.adv, method: 'Cash', days: row.present },
                intro: 'الأساسي ' + U.money(row.base) + ' + العمولات ' + U.money(row.commission) + ' + المكافآت ' + U.money(row.bonus) + ' − الخصومات ' + U.money(row.deductions) + (row.advances ? ' — السلف القائمة ' + U.money(row.advances) : ''),
                fields: [
                    { k: 'base', label: 'الراتب الأساسي', type: 'number' }, { k: 'commission', label: 'العمولات', type: 'number' }, { k: 'bonus', label: 'المكافآت', type: 'number' },
                    { k: 'deductions', label: 'الخصومات', type: 'number' }, { k: 'advances', label: 'خصم من السلف', type: 'number', help: 'الحد الأقصى ' + U.money(row.advances) },
                    { k: 'method', label: 'الصرف من', type: 'select', options: [['Cash', 'نقدية الدرج'], ['Wallet', 'محفظة']] },
                    { k: 'walletName', label: 'المحفظة', type: 'select', options: () => [['', '— اختر —']].concat(this.dynamicWallets.map(w => [w.name, w.name])), show: d => d.method === 'Wallet' },
                    { k: 'note', label: 'ملاحظات' }
                ],
                submit: d => this.apiWrite('paySalary', d, 'تم صرف الراتب وترحيله للحسابات')
            });
        },
        get myAttendance() { return (this.data.Attendance || []).find(a => a.User === this.user.username && a.Day === U.today()) || null; },
        async attendancePunch() {
            const a = this.myAttendance;
            if (a && a.In && !a.Out) { const res = await this.callApi('checkOut', {}); if (res && res.success) this.showToast('تم تسجيل الانصراف — ' + U.int(res.hours) + ' ساعة'); else this.showToast((res && res.error) || 'تعذر التسجيل', 'error'); return; }
            await this.apiWrite('checkIn', {}, 'تم تسجيل الحضور — يوم موفق');
        },
        editAttendance(a) {
            const t = v => (v ? U.time(v) : '');
            this.openGForm({
                title: 'تعديل الحضور', icon: 'fa-user-clock',
                data: a ? { user: a.User, day: a.Day, in: t(a.In), out: t(a.Out), status: a.Status || 'present', note: a.Note || '' } : { day: U.today(), status: 'present', in: '09:00', out: '' },
                fields: [
                    { k: 'user', label: 'الموظف (المستخدم)', type: 'select', req: true, options: () => [['', '— اختر —']].concat(this.staffUsernames.map(u => [u, u])) },
                    { k: 'day', label: 'اليوم', type: 'date', req: true },
                    { k: 'status', label: 'الحالة', type: 'select', options: [['present', 'حاضر'], ['late', 'متأخر'], ['absent', 'غائب'], ['leave', 'إجازة']] },
                    { k: 'in', label: 'الحضور', type: 'time', show: d => ['present', 'late'].includes(d.status) }, { k: 'out', label: 'الانصراف', type: 'time', show: d => ['present', 'late'].includes(d.status) },
                    { k: 'note', label: 'ملاحظة' }
                ],
                submit: d => this.apiWrite('saveAttendance', d, 'تم حفظ الحضور')
            });
        },
        attStatus(a) { return ({ present: { text: 'حاضر', cls: 'badge-success' }, late: { text: 'متأخر', cls: 'badge-warning' }, absent: { text: 'غائب', cls: 'badge-danger' }, leave: { text: 'إجازة', cls: 'badge-info' } })[a.Status || 'present'] || { text: a.Status, cls: 'badge-info' }; },

        // =================================================================
        // Offline queue (operations saved on this device until uploaded)
        // =================================================================
        offlineLog: U.parseJSON(localStorage.getItem('2m_offline_log'), []) || [],
        logOffline(action, res) {
            const e = { id: U.uid(), action, label: this.auditLabel(action), ref: res.docNo || res.invoiceId || res.id || '', time: new Date().toISOString(), synced: false };
            this.offlineLog = this.offlineLog.concat(e).slice(-200);
            localStorage.setItem('2m_offline_log', JSON.stringify(this.offlineLog));
        },
        get offlinePending() { return this.offlineLog.filter(e => !e.synced); },
        markOfflineSynced() {
            const n = this.offlinePending.length;
            if (!n) return;
            const t = new Date().toISOString();
            this.offlineLog = this.offlineLog.map(e => (e.synced ? e : Object.assign({}, e, { synced: true, syncedAt: t })));
            localStorage.setItem('2m_offline_log', JSON.stringify(this.offlineLog));
            if (this.feat('offline')) this.showToast('تم رفع ' + n + ' عملية محفوظة على الجهاز إلى الخادم');
        },
        clearOfflineLog() { this.offlineLog = this.offlinePending; localStorage.setItem('2m_offline_log', JSON.stringify(this.offlineLog)); },

        // =================================================================
        // Automatic daily backups (this device)
        // =================================================================
        bk: { list: [], loaded: false, running: false },
        async loadLocalBackups() {
            try {
                const all = await idbRun('readonly', s => s.getAll());
                this.bk.list = (all || []).map(x => ({ id: x.id, created: x.created, count: x.count, size: x.size })).sort((a, b) => b.id.localeCompare(a.id));
            } catch (e) { this.bk.list = []; }
            this.bk.loaded = true;
        },
        async runAutoBackup(force) {
            if (!this.isAdmin || !this.feat('auto_backup') || this.loadingData || this.bk.running || !window.indexedDB) return;
            const id = U.today();
            if (!force && localStorage.getItem('2m_auto_bk_day') === id) return;
            this.bk.running = true;
            try {
                const dump = Server.exportData();
                const count = Object.values(dump.tables).reduce((t, r) => t + r.length, 0);
                if (!count) return;
                const str = JSON.stringify(dump);
                await idbRun('readwrite', s => s.put({ id, created: new Date().toISOString(), count, size: str.length, data: str }));
                const keep = Math.max(1, U.num(this.fo('auto_backup', 'keep')) || 7);
                const all = await idbRun('readonly', s => s.getAllKeys());
                const old = (all || []).sort().reverse().slice(keep);
                if (old.length) await idbRun('readwrite', s => old.forEach(k => s.delete(k)));
                localStorage.setItem('2m_auto_bk_day', id);
                if (this.fo('auto_backup', 'download')) this.downloadText(str, '2m-erp-auto-' + id + '.json');
                await this.loadLocalBackups();
                if (force) this.showToast('تم حفظ نسخة اليوم على هذا الجهاز (' + count + ' سجل)');
            } catch (e) { if (force) this.showToast('تعذر حفظ النسخة: ' + (e.message || e), 'error'); }
            finally { this.bk.running = false; }
        },
        downloadText(str, name) {
            const blob = new Blob([str], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob); a.download = name;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 2000);
            this.lastBackup = new Date().toISOString();
            localStorage.setItem('2m_last_backup', this.lastBackup);
        },
        async downloadLocalBackup(id) {
            const x = await idbRun('readonly', s => s.get(id));
            if (x && x.data) this.downloadText(x.data, '2m-erp-backup-' + id + '.json');
        },
        async restoreLocalBackup(id) {
            const x = await idbRun('readonly', s => s.get(id));
            const obj = x && U.parseJSON(x.data, null);
            if (!obj || !obj.tables) return this.showToast('النسخة غير صالحة', 'error');
            this.showConfirm('استعادة نسخة ' + U.date(id) + ' (' + x.count + ' سجل)؟ السجلات الحالية بنفس المعرّف ستُستبدل.', async () => {
                this.loadingCount++; this.loading = true;
                const res = await Server.restoreData(obj, this.apiCtx);
                this.loadingCount = Math.max(0, this.loadingCount - 1); this.loading = this.loadingCount > 0;
                if (res.success) this.showToast('تمت استعادة ' + res.count + ' سجل'); else this.showToast(res.error || 'تعذرت الاستعادة', 'error');
            });
        },

        // =================================================================
        // Daily WhatsApp report
        // =================================================================
        drSent: localStorage.getItem('2m_dr_sent') || '',
        get dailyReportDue() {
            const now = new Date();
            return this.isAdmin && this.drSent !== U.today() && now.getHours() >= U.num(this.fo('daily_report', 'hour'));
        },
        dailyReportText(day) {
            day = day || U.today();
            const on = v => U.toDayKey(v) === day;
            const sales = (this.data.Sales || []).filter(s => on(s.Date));
            const total = U.sum(sales, s => s.Total), cost = U.sum(sales, s => this.saleCost(s));
            const rets = (this.data.Returns || []).filter(r => on(r.Date));
            const exps = (this.data.Expenses || []).filter(e => on(e.Date));
            const maint = (this.data.Maintenance || []).filter(m => m.Collected && on(m.Collected_Date));
            const recv = (this.data.Maintenance || []).filter(m => on(m.Date));
            const wal = (this.data.Wallets || []).filter(w => on(w.Date) && !w.Reversed && w.Service !== 'reversal');
            const inst = (this.data.InstPayments || []).filter(p => on(p.Date));
            const cp = (this.data.CustPayments || []).filter(p => on(p.Date));
            const late = this.allInstallmentsList.filter(l => l.isLate);
            const L = [];
            L.push('📊 تقرير ' + this.shopName + ' — ' + U.date(day));
            L.push('');
            L.push('🛒 المبيعات: ' + U.money(total) + ' (' + sales.length + ' فاتورة)');
            if (this.fo('daily_report', 'profit')) L.push('💰 مجمل الربح: ' + U.money(total - cost - U.sum(rets, r => U.num(r.Total) - U.num(r.Cost))));
            if (rets.length) L.push('↩️ المرتجعات: ' + U.money(U.sum(rets, r => r.Total)) + ' (' + rets.length + ')');
            const disc = U.sum(sales, s => s.Discount);
            if (disc) L.push('🏷️ الخصومات: ' + U.money(disc));
            L.push('🧾 المصروفات: ' + U.money(U.sum(exps, e => e.Amount)));
            if (this.feat('app_maintenance')) L.push('🔧 الصيانة: تحصيل ' + U.money(U.sum(maint, m => m.Paid_Amount)) + ' • استلام ' + recv.length + ' جهاز');
            if (this.feat('app_wallets') && wal.length) L.push('📱 المحافظ: ' + wal.length + ' عملية • عمولات ' + U.money(U.sum(wal, w => w.Profit_Margin)));
            if (inst.length || cp.length) L.push('💵 التحصيلات: ' + U.money(U.sum(inst, p => p.Amount) + U.sum(cp, p => p.Amount)));
            L.push('');
            this.cashByStore.forEach(c => L.push('🏦 درج ' + c.store + ': ' + U.money(c.value)));
            if (this.feat('app_wallets')) L.push('📲 أرصدة المحافظ: ' + U.money(this.getTotalWalletBalance()));
            if (late.length) L.push('⚠️ أقساط متأخرة: ' + late.length + ' بقيمة ' + U.money(U.sum(late, l => l.amount)));
            const out0 = (this.data.Inventory || []).filter(i => U.num(i.Stock) <= 0).length;
            if (out0) L.push('📦 أصناف نفدت: ' + out0);
            return L.join('\n');
        },
        sendDailyReport() {
            const phone = this.fo('daily_report', 'phone');
            if (!phone) { this.showToast('أدخل رقم واتساب المالك في إعدادات «التقرير اليومي»', 'error'); return this.openApp('settings', 'settings.features'); }
            window.open(this.waLink(phone, this.dailyReportText()), '_blank');
            this.drSent = U.today();
            localStorage.setItem('2m_dr_sent', this.drSent);
        },

        // =================================================================
        // Public catalog & public links
        // =================================================================
        get publicBase() {
            const b = String(this.fo('tracking', 'base_url') || '').trim() || (location.origin + location.pathname.replace(/[^/]*$/, ''));
            return b.replace(/\/*$/, '/');
        },
        get catalogUrl() { return this.publicBase + 'catalog.html'; },
        /** Categories and products the administrator keeps out of the public catalog. */
        get catalogHidden() {
            const h = this.cfg('catalog_hidden', {}) || {};
            return { cats: Array.isArray(h.cats) ? h.cats : [], items: Array.isArray(h.items) ? h.items.map(String) : [] };
        },
        catalogHiddenCat(c) { return this.catalogHidden.cats.includes(c); },
        catalogHiddenItem(code) { return this.catalogHidden.items.includes(String(code)); },
        async toggleCatalogHidden(kind, v) {
            const h = this.catalogHidden, arr = h[kind], k = kind === 'items' ? String(v) : v;
            const next = Object.assign({}, h, { [kind]: arr.includes(k) ? arr.filter(x => x !== k) : arr.concat([k]) });
            await this.setCfg('catalog_hidden', next, arr.includes(k) ? 'سيظهر في الكتالوج' : 'تم الإخفاء من الكتالوج');
        },
        catSearch: '',
        get catalogCategories() {
            const n = {}; (this.data.Inventory || []).forEach(i => { const c = i.Category || 'صنف عام'; n[c] = (n[c] || 0) + 1; });
            return Object.keys(n).sort().map(c => ({ c, n: n[c] }));
        },
        get catalogSearchResults() {
            const q = U.norm(this.catSearch.trim());
            const list = (this.data.Inventory || []).filter(i => i.Product_Name);
            if (!q) return list.filter(i => this.catalogHiddenItem(i.Code)).slice(0, 50);
            return list.filter(i => U.norm(i.Product_Name + ' ' + i.Code).includes(q)).slice(0, 30);
        },
        get catalogItems() {
            const showOut = !!this.fo('catalog', 'show_out'), noPrice = !this.fo('catalog', 'show_price'), h = this.catalogHidden;
            return (this.data.Inventory || []).filter(i => i.Product_Name && (showOut || U.num(i.Stock) > 0) && U.num(i.Selling_Price) > 0 && !h.cats.includes(i.Category || 'صنف عام') && !h.items.includes(String(i.Code)))
                .map(i => ({ n: i.Product_Name, p: noPrice ? 0 : U.num(i.Selling_Price), c: i.Category || 'صنف عام', a: U.num(i.Stock) > 0, g: i.Parent || '' }));
        },
        get catalogSig() {
            const s = JSON.stringify([this.catalogItems, this.catalogMeta]);
            let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
            return s.length + ':' + h;
        },
        catalogAt: localStorage.getItem('2m_catalog_at') || '',
        get catalogMeta() {
            const o = k => this.fo('catalog', k);
            return { phone: o('phone') || '', note: o('note') || '', noPrice: !o('show_price'), requests: !!o('requests'), address: o('address') || '', hours: o('hours') || '' };
        },
        // ---- products customers asked for from the catalog (administrators)
        CATALOG_REQ_STATUSES: Server.CATALOG_REQ_STATUSES || ['جديد', 'تم التواصل', 'تم التوفير', 'حُوّل للنواقص', 'مرفوض'],
        catReqBadge(r) {
            const s = r.Status || 'جديد';
            return { text: s, cls: s === 'جديد' ? 'badge-danger' : s === 'تم التواصل' ? 'badge-warning' : s === 'تم التوفير' ? 'badge-success' : s === 'مرفوض' ? 'badge-secondary' : 'badge-info' };
        },
        get catalogRequestsNew() { return (this.data.CatalogRequests || []).filter(r => (r.Status || 'جديد') === 'جديد'); },
        catReqWhatsApp(r) {
            const shop = this.cfg('shop_name', '') || '';
            return this.waLink(r.Phone, 'مرحباً ' + (r.Name || '') + '، بخصوص طلبك من كتالوج ' + shop + ': «' + (r.Item || '') + '»');
        },
        async setCatalogReq(r, data, msg) { return this.apiWrite('setCatalogRequest', Object.assign({ id: r.ID }, data), msg || 'تم التحديث'); },
        openCatalogRequest(r) {
            const canShort = this.feat('app_shortages') && !r.Shortage_ID;
            this.openGForm({
                title: 'طلب من الكتالوج: ' + (r.Item || ''), icon: 'fa-store', okLabel: 'حفظ',
                intro: [r.Name ? 'العميل: ' + r.Name : '', 'الهاتف: ' + (r.Phone || ''), 'الكمية: ' + (r.Qty || 1), 'التاريخ: ' + U.datetime(r.Date), r.Note ? 'ملاحظة العميل: ' + r.Note : ''].filter(Boolean).join(' • '),
                data: { status: r.Status || 'جديد', adminNote: r.Admin_Note || '', toShortage: false },
                fields: [
                    { k: 'status', label: 'الحالة', type: 'select', options: this.CATALOG_REQ_STATUSES.filter(s => s !== 'حُوّل للنواقص' || r.Shortage_ID).map(s => [s, s]) },
                    { k: 'adminNote', label: 'ملاحظة داخلية', type: 'textarea' },
                    { k: 'toShortage', label: 'نقله إلى قائمة النواقص لمتابعة الشراء', type: 'check', show: () => canShort }
                ],
                submit: d => this.setCatalogReq(r, d.toShortage ? { toShortage: true, adminNote: d.adminNote } : { status: d.status, adminNote: d.adminNote }, d.toShortage ? 'تم النقل إلى النواقص' : 'تم الحفظ')
            });
        },
        async publishCatalog(silent) {
            const items = this.catalogItems, sig = this.catalogSig;
            if (!items.length) { if (!silent) this.showToast('لا توجد منتجات بأسعار للنشر', 'warning'); return; }
            const payload = Object.assign({ items }, this.catalogMeta);
            let res;
            if (silent) { try { res = await Server.call('publishCatalog', U.clean(payload), this.apiCtx); } catch (e) { res = null; } }
            else res = await this.callApi('publishCatalog', payload);
            if (res && res.success) {
                if (!silent) this.showToast('تم نشر الكتالوج (' + res.count + ' صنف)');
                this.catalogAt = new Date().toISOString();
                localStorage.setItem('2m_catalog_at', this.catalogAt); localStorage.setItem('2m_catalog_sig', sig);
            } else if (!silent) this.showToast((res && res.error) || 'تعذر النشر', 'error');
        },
        /** Automatic catalog: an administrator's device republishes about a minute after products, prices or stock change. */
        autoCatalogTick() {
            if (!this.isLoggedIn || !this.isAdmin || !this.isOnline || this.loadingData || this.loading) return;
            if (!this.feat('catalog') || !this.fo('catalog', 'auto')) return;
            const sig = this.catalogSig;
            if (sig === localStorage.getItem('2m_catalog_sig')) { this._catPending = null; return; }
            if (this._catPending !== sig) { this._catPending = sig; this._catSince = Date.now(); return; }
            if (Date.now() - this._catSince >= 50000) { this._catPending = null; this.publishCatalog(true); }
        },
        copyText(t, msg) {
            const done = () => this.showToast(msg || 'تم النسخ');
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, () => window.prompt('انسخ الرابط:', t));
            else window.prompt('انسخ الرابط:', t);
        },
        qrSvg(text, cell) {
            if (typeof qrcode === 'undefined' || !text) return '';
            try {
                qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
                const q = qrcode(0, 'M'); q.addData(String(text)); q.make();
                return q.createSvgTag({ cellSize: cell || 3, margin: 2, scalable: true });
            } catch (e) { return ''; }
        },

        // =================================================================
        // Customer display (second screen, same device)
        // =================================================================
        openCustomerDisplay() {
            window.open('display.html', '2m-display', 'width=1100,height=760');
            setTimeout(() => this.broadcastDisplay(), 800);
        },
        broadcastDisplay() {
            if (!this.feat('display') || typeof BroadcastChannel === 'undefined') return;
            if (!bc) {
                bc = new BroadcastChannel('2m-display');
                bc.onmessage = ev => { if (ev.data && ev.data.type === 'hello') this.broadcastDisplay(); };
            }
            const promo = this.feat('promotions') ? this.cartPromo : null;
            const o = this.pos.lastOrder;
            bc.postMessage({
                type: 'state', shop: this.shopName, screen: this.pos.screen,
                lines: this.cart.map((l, i) => ({ name: l.name, qty: U.num(l.qty), price: U.num(l.price), total: r2(this.lineTotal(l, i)), promo: promo && promo.lines[i] && promo.lines[i].disc ? promo.lines[i].name : '' })),
                gross: r2(this.cartGross), discount: r2(this.cartDiscount), total: r2(this.cartTotal), count: this.cartCount,
                customer: this.checkout.customer || '', points: this.feat('loyalty') && this.checkout.customer ? this.customerPoints(this.checkout.customer) : null,
                last: this.pos.screen === 'receipt' && o ? { total: o.total, ref: o.ref, earned: o.earned || 0 } : null
            });
        },

        // =================================================================
        // Timers and watchers
        // =================================================================
        initFeatures() {
            this.$watch('pendingSync', v => { if (!v && this.isOnline) this.markOfflineSynced(); });
            this.$watch('isOnline', v => { if (v && !this.pendingSync) setTimeout(() => this.markOfflineSynced(), 3000); });
            // customer display: mirror the order on the second screen (debounced)
            let dispT = null;
            const disp = () => { if (!this.feat('display') || this.nav.screen !== 'pos') return; clearTimeout(dispT); dispT = setTimeout(() => this.broadcastDisplay(), 120); };
            this.$watch('cart', disp); this.$watch('checkout', disp); this.$watch('pos.screen', disp); this.$watch('nav.screen', disp);
            const tick = () => { if (this.isLoggedIn && !this.loadingData) this.runAutoBackup(); };
            setTimeout(tick, 20000);
            setInterval(tick, 15 * 60 * 1000);
            setInterval(() => this.autoCatalogTick(), window.__catalogTickMs || 20000);
        }
    };
})();
