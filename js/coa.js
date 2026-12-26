/* =====================================================================
   Chart of accounts (shared by the server layer and the accounting UI).
   type: asset | liability | equity | income | expense
   control: balance kept by a sub-ledger (drawer, wallets, customers,
            stock, suppliers): manual journal entries may not post to it,
            except the drawer, which a manual entry really moves.
   ===================================================================== */
(function () {
    const A = (code, name, type, extra) => Object.assign({ code, name, type }, extra || {});
    window.COA = {
        TYPES: { asset: 'أصول', liability: 'خصوم', equity: 'حقوق ملكية', income: 'إيرادات', expense: 'مصروفات' },
        ACCOUNTS: [
            A('1010', 'الصندوق (نقدية الدرج)', 'asset', { cash: true }),
            A('1020', 'المحافظ الإلكترونية', 'asset', { control: true }),
            A('1030', 'البنوك', 'asset', { control: true, bank: true }),
            A('1050', 'شيكات تحت التحصيل', 'asset', { control: true }),
            A('1100', 'العملاء — مبيعات آجلة', 'asset', { control: true }),
            A('1110', 'العملاء — عقود التقسيط', 'asset', { control: true }),
            A('1200', 'المخزون', 'asset', { control: true }),
            A('1300', 'ضريبة القيمة المضافة — مدخلات', 'asset', { control: true }),
            A('1400', 'سلف الموظفين', 'asset', { control: true }),
            A('1500', 'الأصول الثابتة', 'asset', { control: true }),
            A('1590', 'مجمع إهلاك الأصول الثابتة', 'asset', { control: true, contra: true }),
            A('2010', 'الموردون', 'liability', { control: true }),
            A('2050', 'شيكات صادرة (أوراق دفع)', 'liability', { control: true }),
            A('2060', 'عربون عملاء الصيانة (مقدم)', 'liability', { control: true }),
            A('2100', 'ضريبة القيمة المضافة — مخرجات', 'liability', { control: true }),
            A('2900', 'قروض وأرصدة دائنة أخرى', 'liability'),
            A('3010', 'رأس المال والأرصدة الافتتاحية', 'equity'),
            A('3020', 'جاري المالك وتمويل المحافظ', 'equity'),
            A('3900', 'أرباح مرحلة', 'equity', { control: true }),
            A('4010', 'المبيعات', 'income', { control: true }),
            A('4020', 'مردودات المبيعات', 'income', { control: true, contra: true }),
            A('4100', 'إيرادات الصيانة', 'income', { control: true }),
            A('4200', 'عمولات خدمات المحافظ', 'income', { control: true }),
            A('4300', 'فوائد وغرامات التقسيط', 'income', { control: true }),
            A('4900', 'إيرادات أخرى', 'income'),
            A('5010', 'تكلفة البضاعة المباعة', 'expense', { control: true }),
            A('5020', 'تكلفة قطع غيار الصيانة', 'expense', { control: true }),
            A('5100', 'المصروفات التشغيلية', 'expense', { opex: true }),
            A('5110', 'الإيجار', 'expense', { opex: true }),
            A('5120', 'الرواتب والأجور', 'expense', { opex: true }),
            A('5130', 'الكهرباء والمياه', 'expense', { opex: true }),
            A('5140', 'الإنترنت والاتصالات', 'expense', { opex: true }),
            A('5150', 'النقل والمواصلات', 'expense', { opex: true }),
            A('5160', 'صيانة المحل والأدوات', 'expense', { opex: true }),
            A('5170', 'الدعاية والإعلان', 'expense', { opex: true }),
            A('5180', 'رسوم بنكية وعمولات دفع', 'expense', { opex: true }),
            A('5190', 'ضيافة ونثريات', 'expense', { opex: true }),
            A('5200', 'فروقات الجرد', 'expense', { control: true }),
            A('5210', 'فروقات تسوية المحافظ', 'expense', { control: true }),
            A('5220', 'عجز وزيادة الخزينة', 'expense'),
            A('5300', 'إهلاك الأصول الثابتة', 'expense', { control: true }),
            A('5900', 'مصروفات أخرى', 'expense', { opex: true })
        ],
        /** Debit-normal types (balance = debit − credit). */
        debitNormal(type) { return type === 'asset' || type === 'expense'; }
    };
})();
