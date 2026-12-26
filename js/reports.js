/* =====================================================================
   Report center (Odoo "Reporting" menus): one engine, many reports.
   A report is { id, cat, title, icon, desc, opts?, run(app, from, to, opt) }
   and run() returns { kpis, columns, rows, chart, note }.
   Column types: text | int | money | pct | date | datetime | badge
   ===================================================================== */
window.ReportsMixin = (function () {
    const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
    const pct = (a, b) => (b ? r2(a / b * 100) : 0);
    const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    const daysBetween = (a, b) => Math.round((new Date(U.toDayKey(b) + 'T00:00:00') - new Date(U.toDayKey(a) + 'T00:00:00')) / 86400000);
    const GRAN = [['day', 'يومي'], ['week', 'أسبوعي'], ['month', 'شهري'], ['year', 'سنوي']];
    function periodKey(v, gran) {
        const k = U.toDayKey(v);
        if (!k) return '';
        if (gran === 'month') return k.slice(0, 7);
        if (gran === 'year') return k.slice(0, 4);
        if (gran === 'week') { const d = new Date(k + 'T00:00:00'); d.setDate(d.getDate() - d.getDay()); return U.dayKey(d); }
        return k;
    }
    function periodLabel(k, gran) {
        if (gran === 'month') return MONTHS[Number(k.slice(5, 7)) - 1] + ' ' + k.slice(0, 4);
        if (gran === 'year') return k;
        if (gran === 'week') return 'أسبوع ' + U.date(k);
        return U.date(k);
    }
    /** Group rows by key into accumulator objects. */
    function group(list, keyFn, init) {
        const m = new Map();
        list.forEach(x => { const k = keyFn(x); if (k === undefined || k === null) return; if (!m.has(k)) m.set(k, init(k, x)); });
        return m;
    }
    const money = (key, label, extra) => Object.assign({ key, label, type: 'money' }, extra || {});
    const int = (key, label, extra) => Object.assign({ key, label, type: 'int' }, extra || {});
    const text = (key, label, extra) => Object.assign({ key, label, type: 'text' }, extra || {});
    const pc = (key, label, foot) => ({ key, label, type: 'pct', foot });

    // ------------------------------------------------------------------ data helpers (this = app)
    const H = {
        sales(app, from, to) { return (app.data.Sales || []).filter(s => U.inRange(s.Date, from, to) && app.inBranch(s)); },
        returns(app, from, to) { return (app.data.Returns || []).filter(r => U.inRange(r.Date, from, to) && app.inBranch(r)); },
        purchases(app, from, to) { return (app.data.Purchases || []).filter(p => U.inRange(p.Date, from, to) && app.inBranch(p)); },
        /** Sale lines with net (after discounts, before VAT), cost and profit. */
        lines(app, from, to) {
            const out = [];
            H.sales(app, from, to).forEach(s => {
                const ex = U.num(s.Total) ? 1 - U.num(s.VAT) / U.num(s.Total) : 1;
                app.saleItems(s).forEach(it => {
                    const inv = app.invByCode(it.code);
                    const net = app.saleLineNet(s, it) * ex, cost = app.lineCost(it) * U.num(it.qty);
                    out.push({ s, it, code: String(it.code), name: inv ? inv.Product_Name : (it.name || it.code), cat: inv ? (inv.Category || 'غير مصنف') : 'غير مصنف', qty: U.num(it.qty), net, cost, profit: net - cost, gross: U.num(it.price) * U.num(it.qty) });
                });
            });
            return out;
        },
        /** Returned lines (before VAT), with their cost. */
        retLines(app, from, to) {
            const out = [];
            H.returns(app, from, to).forEach(r => {
                const ex = U.num(r.Total) ? 1 - U.num(r.VAT) / U.num(r.Total) : 1;
                (U.parseJSON(r.Items_JSON, []) || []).forEach(it => {
                    const inv = app.invByCode(it.code);
                    const net = U.num(it.price) * U.num(it.qty) * ex, cost = app.lineCost(it) * U.num(it.qty);
                    out.push({ r, code: String(it.code), name: inv ? inv.Product_Name : (it.name || it.code), cat: inv ? (inv.Category || 'غير مصنف') : 'غير مصنف', qty: U.num(it.qty), net, cost });
                });
            });
            return out;
        },
        /** Sales summary per key (sales lines minus returns). */
        salesBy(app, from, to, keyLine, keyRet, label) {
            const m = new Map();
            const get = k => { if (!m.has(k)) m.set(k, { key: k, label: label ? label(k) : k, invoices: new Set(), qty: 0, sales: 0, cost: 0, returns: 0 }); return m.get(k); };
            H.lines(app, from, to).forEach(l => { const x = get(keyLine(l)); x.invoices.add(l.s); x.qty += l.qty; x.sales += l.net; x.cost += l.cost; });
            H.retLines(app, from, to).forEach(l => { const k = keyRet(l); if (k === undefined) return; const x = get(k); x.qty -= l.qty; x.returns += l.net; x.sales -= l.net; x.cost -= l.cost; });
            const rows = Array.from(m.values()).map(x => ({ label: x.label, key: x.key, invoices: x.invoices.size, qty: x.qty, sales: r2(x.sales), returns: r2(x.returns), cost: r2(x.cost), profit: r2(x.sales - x.cost), margin: pct(x.sales - x.cost, x.sales) }));
            const tot = U.sum(rows, r => r.sales);
            rows.forEach(r => { r.share = pct(r.sales, tot); });
            return rows.sort((a, b) => b.sales - a.sales);
        },
        salesKpis(rows) {
            const s = U.sum(rows, r => r.sales), p = U.sum(rows, r => r.profit);
            return [{ label: 'صافي المبيعات (قبل الضريبة)', value: s, type: 'money' }, { label: 'التكلفة', value: U.sum(rows, r => r.cost), type: 'money' }, { label: 'مجمل الربح', value: p, type: 'money' }, { label: 'هامش الربح', value: pct(p, s), type: 'pct' }];
        },
        salesCols(first) {
            return [first, int('invoices', 'الفواتير'), int('qty', 'الكمية'), money('sales', 'صافي المبيعات'), money('returns', 'المرتجعات'), money('cost', 'التكلفة'), money('profit', 'الربح'),
                pc('margin', 'الهامش', rows => pct(U.sum(rows, r => r.profit), U.sum(rows, r => r.sales))), pc('share', 'النسبة', () => 100)];
        },
        /** Cash & wallet movements (from the treasury journal) in a period. */
        cashMoves(app, from, to) { return app.journal.filter(j => U.inRange(j.date, from, to) && app.inBranch(j)); },
        stockAt(app) { return (app.data.Inventory || []); },
        lastSaleDate(app) {
            const m = {};
            (app.data.Sales || []).forEach(s => app.saleItems(s).forEach(it => { const k = String(it.code); if (!m[k] || String(s.Date) > m[k]) m[k] = String(s.Date); }));
            return m;
        }
    };

    // ------------------------------------------------------------------ report definitions
    const REPORTS = [
        // ============================== Sales
        {
            id: 'sales_period', cat: 'المبيعات', icon: 'fa-chart-line', title: 'المبيعات حسب الفترة', desc: 'صافي المبيعات والتكلفة والربح يومياً أو أسبوعياً أو شهرياً',
            opts: [{ key: 'gran', label: 'التجميع', choices: GRAN, def: 'day' }],
            run(app, from, to, o) {
                const g = o.gran || 'day';
                const m = new Map();
                const get = k => { if (!m.has(k)) m.set(k, { key: k, label: periodLabel(k, g), invoices: 0, gross: 0, discount: 0, returns: 0, vat: 0, sales: 0, cost: 0 }); return m.get(k); };
                H.sales(app, from, to).forEach(s => { const x = get(periodKey(s.Date, g)); x.invoices++; x.gross += U.num(s.Gross || s.Total); x.discount += U.num(s.Discount); x.vat += U.num(s.VAT); x.sales += U.num(s.Total) - U.num(s.VAT); x.cost += app.saleCost(s); });
                H.returns(app, from, to).forEach(r => { const x = get(periodKey(r.Date, g)); x.returns += U.num(r.Total); x.vat -= U.num(r.VAT); x.sales -= U.num(r.Total) - U.num(r.VAT); x.cost -= U.num(r.Cost); });
                const rows = Array.from(m.values()).sort((a, b) => a.key.localeCompare(b.key)).map(x => Object.assign(x, { profit: r2(x.sales - x.cost), margin: pct(x.sales - x.cost, x.sales), avg: x.invoices ? r2((x.sales + x.vat) / x.invoices) : 0 }));
                const s = U.sum(rows, r => r.sales), p = U.sum(rows, r => r.profit);
                return {
                    kpis: [{ label: 'صافي المبيعات', value: s, type: 'money' }, { label: 'الفواتير', value: U.sum(rows, r => r.invoices), type: 'int' }, { label: 'متوسط الفاتورة', value: U.sum(rows, r => r.invoices) ? (s + U.sum(rows, r => r.vat)) / U.sum(rows, r => r.invoices) : 0, type: 'money' }, { label: 'مجمل الربح', value: p, type: 'money', hint: 'هامش ' + pct(p, s) + '%' }],
                    columns: [text('label', 'الفترة', { sortKey: 'key' }), int('invoices', 'الفواتير'), money('gross', 'قبل الخصم'), money('discount', 'الخصم'), money('returns', 'المرتجعات'), money('vat', 'الضريبة'), money('sales', 'صافي المبيعات'), money('cost', 'التكلفة'), money('profit', 'الربح'), pc('margin', 'الهامش', rs => pct(U.sum(rs, r => r.profit), U.sum(rs, r => r.sales))), money('avg', 'متوسط الفاتورة', { noSum: true })],
                    rows, chart: { label: 'label', value: 'sales', series: true, value2: 'profit' }
                };
            }
        },
        {
            id: 'sales_product', cat: 'المبيعات', icon: 'fa-box', title: 'المبيعات حسب المنتج', desc: 'الكميات والإيراد والربح لكل منتج بعد المرتجعات',
            run(app, from, to) {
                const rows = H.salesBy(app, from, to, l => l.code, l => l.code, k => { const i = app.invByCode(k); return i ? i.Product_Name : k; });
                return { kpis: H.salesKpis(rows), columns: H.salesCols(text('label', 'المنتج', { open: r => app.openProduct(app.invByCode(r.key)) })), rows, chart: { label: 'label', value: 'sales' } };
            }
        },
        {
            id: 'sales_category', cat: 'المبيعات', icon: 'fa-tags', title: 'المبيعات حسب التصنيف', desc: 'أداء كل تصنيف منتجات',
            run(app, from, to) {
                const rows = H.salesBy(app, from, to, l => l.cat, l => l.cat);
                return { kpis: H.salesKpis(rows), columns: H.salesCols(text('label', 'التصنيف')), rows, chart: { label: 'label', value: 'sales' } };
            }
        },
        {
            id: 'sales_customer', cat: 'المبيعات', icon: 'fa-user-tag', title: 'المبيعات حسب العميل', desc: 'أكبر العملاء شراءً وربحاً',
            run(app, from, to) {
                const rows = H.salesBy(app, from, to, l => l.s.Customer || 'عميل نقدي', l => l.r.Customer || 'عميل نقدي');
                return { kpis: H.salesKpis(rows), columns: H.salesCols(text('label', 'العميل', { open: r => r.label !== 'عميل نقدي' && app.openCustomer(app.customers.find(c => c.name === r.label)) })), rows, chart: { label: 'label', value: 'sales' } };
            }
        },
        {
            id: 'sales_seller', cat: 'المبيعات', icon: 'fa-user-tie', title: 'المبيعات حسب البائع', desc: 'أداء كل موظف بيع',
            run(app, from, to) {
                const rows = H.salesBy(app, from, to, l => l.s.User || '—', l => l.r.User || '—');
                return { kpis: H.salesKpis(rows), columns: H.salesCols(text('label', 'البائع')), rows, chart: { label: 'label', value: 'sales' } };
            }
        },
        {
            id: 'sales_branch', cat: 'المبيعات', icon: 'fa-store', title: 'المبيعات حسب الفرع', desc: 'مقارنة الفروع',
            run(app, from, to) {
                const rows = H.salesBy(app, from, to, l => l.s.Store || app.MAIN_STORE, l => l.r.Store || app.MAIN_STORE);
                return { kpis: H.salesKpis(rows), columns: H.salesCols(text('label', 'الفرع')), rows, chart: { label: 'label', value: 'sales' } };
            }
        },
        {
            id: 'sales_payment', cat: 'المبيعات', icon: 'fa-credit-card', title: 'المبيعات حسب طريقة الدفع', desc: 'كاش، محفظة، آجل، تقسيط، متعدد',
            run(app, from, to) {
                const m = group(H.sales(app, from, to), s => s.Payment_Type || 'Cash', k => ({ label: app.PAY_LABELS[k] || k, invoices: 0, total: 0, paid: 0, due: 0 }));
                H.sales(app, from, to).forEach(s => { const x = m.get(s.Payment_Type || 'Cash'); x.invoices++; x.total += U.num(s.Total); x.paid += app.salePaid(s); x.due += U.num(s.Total) - app.salePaid(s); });
                const rows = Array.from(m.values()).sort((a, b) => b.total - a.total);
                const T = U.sum(rows, r => r.total);
                rows.forEach(r => { r.share = pct(r.total, T); r.avg = r.invoices ? r2(r.total / r.invoices) : 0; });
                return { kpis: [{ label: 'إجمالي المبيعات', value: T, type: 'money' }, { label: 'المحصّل', value: U.sum(rows, r => r.paid), type: 'money' }, { label: 'آجل / تقسيط', value: U.sum(rows, r => r.due), type: 'money' }],
                    columns: [text('label', 'الطريقة'), int('invoices', 'الفواتير'), money('total', 'الإجمالي'), money('paid', 'المحصّل'), money('due', 'المتبقي'), money('avg', 'متوسط الفاتورة', { noSum: true }), pc('share', 'النسبة', () => 100)], rows, chart: { label: 'label', value: 'total' } };
            }
        },
        {
            id: 'sales_hour', cat: 'المبيعات', icon: 'fa-clock', title: 'ساعات الذروة وأيام الأسبوع', desc: 'متى يبيع المحل أكثر',
            opts: [{ key: 'by', label: 'حسب', choices: [['hour', 'الساعة'], ['weekday', 'يوم الأسبوع']], def: 'hour' }],
            run(app, from, to, o) {
                const byHour = (o.by || 'hour') === 'hour';
                const n = byHour ? 24 : 7;
                const rows = Array.from({ length: n }, (_, i) => ({ key: i, label: byHour ? String(i).padStart(2, '0') + ':00' : WEEKDAYS[i], invoices: 0, total: 0 }));
                H.sales(app, from, to).forEach(s => { const d = new Date(s.Date); if (isNaN(d)) return; const x = rows[byHour ? d.getHours() : d.getDay()]; x.invoices++; x.total += U.num(s.Total); });
                const T = U.sum(rows, r => r.total);
                rows.forEach(r => { r.share = pct(r.total, T); r.avg = r.invoices ? r2(r.total / r.invoices) : 0; });
                const best = rows.slice().sort((a, b) => b.total - a.total)[0];
                return { kpis: [{ label: byHour ? 'ساعة الذروة' : 'أفضل يوم', value: best && best.total ? best.label : '—', type: 'text' }, { label: 'مبيعاتها', value: best ? best.total : 0, type: 'money' }, { label: 'إجمالي الفواتير', value: U.sum(rows, r => r.invoices), type: 'int' }],
                    columns: [text('label', byHour ? 'الساعة' : 'اليوم', { sortKey: 'key' }), int('invoices', 'الفواتير'), money('total', 'المبيعات'), money('avg', 'متوسط الفاتورة', { noSum: true }), pc('share', 'النسبة', () => 100)], rows: byHour ? rows.filter(r => r.invoices) : rows, chart: { label: 'label', value: 'total', series: true } };
            }
        },
        {
            id: 'sales_discounts', cat: 'المبيعات', icon: 'fa-percent', title: 'الخصومات', desc: 'كل فاتورة عليها خصم، ومن منحه',
            run(app, from, to) {
                const rows = H.sales(app, from, to).filter(s => U.num(s.Discount) > 0).map(s => ({ ref: app.saleRef(s), date: s.Date, customer: s.Customer || 'عميل نقدي', user: s.User || '', gross: U.num(s.Gross), discount: U.num(s.Discount), total: U.num(s.Total), rate: pct(s.Discount, s.Gross), s }));
                return { kpis: [{ label: 'إجمالي الخصومات', value: U.sum(rows, r => r.discount), type: 'money' }, { label: 'فواتير بخصم', value: rows.length, type: 'int' }, { label: 'متوسط نسبة الخصم', value: pct(U.sum(rows, r => r.discount), U.sum(rows, r => r.gross)), type: 'pct' }],
                    columns: [text('ref', 'الفاتورة', { open: r => app.openSale(r.s), cls: 'ltr' }), { key: 'date', label: 'التاريخ', type: 'datetime' }, text('customer', 'العميل'), text('user', 'البائع'), money('gross', 'قبل الخصم'), money('discount', 'الخصم'), money('total', 'الصافي'), pc('rate', 'النسبة', rs => pct(U.sum(rs, r => r.discount), U.sum(rs, r => r.gross)))], rows, sort: { key: 'discount', dir: 'desc' } };
            }
        },
        {
            id: 'sales_returns', cat: 'المبيعات', icon: 'fa-rotate-left', title: 'تحليل المرتجعات', desc: 'أكثر الأصناف رجوعاً وأسبابها',
            opts: [{ key: 'by', label: 'حسب', choices: [['product', 'المنتج'], ['reason', 'السبب'], ['method', 'طريقة الرد']], def: 'product' }],
            run(app, from, to, o) {
                const by = o.by || 'product';
                const m = new Map();
                const get = k => { if (!m.has(k)) m.set(k, { label: k, count: 0, qty: 0, total: 0 }); return m.get(k); };
                if (by === 'product') H.retLines(app, from, to).forEach(l => { const x = get(l.name); x.count++; x.qty += l.qty; x.total += l.net; });
                else H.returns(app, from, to).forEach(r => { const x = get(by === 'reason' ? (r.Reason || 'بدون سبب') : (app.REFUND_LABELS[r.Refund_Method] || r.Refund_Method)); x.count++; x.qty += U.sum(U.parseJSON(r.Items_JSON, []) || [], i => i.qty); x.total += U.num(r.Total); });
                const rows = Array.from(m.values()).sort((a, b) => b.total - a.total);
                const sold = U.sum(H.sales(app, from, to), s => s.Total);
                return { kpis: [{ label: 'قيمة المرتجعات', value: U.sum(H.returns(app, from, to), r => r.Total), type: 'money' }, { label: 'عدد المرتجعات', value: H.returns(app, from, to).length, type: 'int' }, { label: 'نسبة المرتجع من المبيعات', value: pct(U.sum(H.returns(app, from, to), r => r.Total), sold), type: 'pct' }],
                    columns: [text('label', by === 'product' ? 'المنتج' : by === 'reason' ? 'السبب' : 'طريقة الرد'), int('count', 'المرات'), int('qty', 'الكمية'), money('total', 'القيمة')], rows, chart: { label: 'label', value: 'total' } };
            }
        },
        {
            id: 'sales_voided', cat: 'المبيعات', icon: 'fa-ban', title: 'الفواتير الملغاة', desc: 'من ألغى ومتى ولماذا',
            run(app, from, to) {
                const rows = (app.data.VoidedSales || []).filter(s => U.inRange(s.Voided_At || s.Date, from, to)).map(s => ({ ref: app.saleRef(s), date: s.Date, at: s.Voided_At, by: s.Voided_By || '', user: s.User || '', reason: s.Void_Reason || '', total: U.num(s.Total), s }));
                return { kpis: [{ label: 'عدد الملغاة', value: rows.length, type: 'int' }, { label: 'قيمتها', value: U.sum(rows, r => r.total), type: 'money' }],
                    columns: [text('ref', 'الفاتورة', { open: r => app.openSale(r.s), cls: 'ltr' }), { key: 'date', label: 'تاريخ الفاتورة', type: 'datetime' }, text('user', 'البائع'), { key: 'at', label: 'تاريخ الإلغاء', type: 'datetime' }, text('by', 'ألغاها'), text('reason', 'السبب'), money('total', 'القيمة')], rows };
            }
        },

        // ============================== Purchases
        {
            id: 'pur_supplier', cat: 'المشتريات', icon: 'fa-truck', title: 'المشتريات حسب المورد', desc: 'حجم التعامل والمدفوع والمتبقي لكل مورد',
            run(app, from, to) {
                const m = new Map();
                const get = (id, name) => { if (!m.has(id)) m.set(id, { id, label: name, invoices: 0, total: 0, vat: 0, paid: 0, returns: 0, payments: 0 }); return m.get(id); };
                H.purchases(app, from, to).forEach(p => { const x = get(p.Supplier_ID, app.supplierName(p)); x.invoices++; x.total += U.num(p.Total); x.vat += U.num(p.VAT); x.paid += U.num(p.Paid !== undefined && p.Paid !== '' ? p.Paid : p.Total); });
                (app.data.PurchaseReturns || []).filter(r => U.inRange(r.Date, from, to)).forEach(r => { get(r.Supplier_ID, r.Supplier_Name || r.Supplier_ID).returns += U.num(r.Total); });
                (app.data.SupplierPayments || []).filter(p => U.inRange(p.Date, from, to)).forEach(p => { get(p.Supplier_ID, p.Supplier_Name || p.Supplier_ID).payments += U.num(p.Amount); });
                const rows = Array.from(m.values()).map(x => Object.assign(x, { net: r2(x.total - x.returns), balance: U.num(((app.data.Suppliers || []).find(s => s.ID === x.id) || {}).Balance) })).sort((a, b) => b.total - a.total);
                return { kpis: [{ label: 'إجمالي المشتريات', value: U.sum(rows, r => r.total), type: 'money' }, { label: 'المرتجعات', value: U.sum(rows, r => r.returns), type: 'money' }, { label: 'المدفوع مع الفواتير + السداد', value: U.sum(rows, r => r.paid + r.payments), type: 'money' }, { label: 'أرصدة الموردين الحالية', value: U.sum(rows, r => r.balance), type: 'money' }],
                    columns: [text('label', 'المورد', { open: r => app.openSupplier((app.data.Suppliers || []).find(s => s.ID === r.id)) }), int('invoices', 'الفواتير'), money('total', 'المشتريات'), money('vat', 'الضريبة'), money('returns', 'المرتجعات'), money('net', 'الصافي'), money('paid', 'المدفوع مع الفواتير'), money('payments', 'سداد لاحق'), money('balance', 'الرصيد الحالي')], rows, chart: { label: 'label', value: 'total' } };
            }
        },
        {
            id: 'pur_product', cat: 'المشتريات', icon: 'fa-cart-flatbed', title: 'المشتريات حسب المنتج', desc: 'الكميات المشتراة ومتوسط سعر الشراء',
            run(app, from, to) {
                const m = new Map();
                H.purchases(app, from, to).forEach(p => (U.parseJSON(p.Items || p.Items_JSON, []) || []).forEach(it => {
                    const k = String(it.code); const inv = app.invByCode(k);
                    if (!m.has(k)) m.set(k, { key: k, label: inv ? inv.Product_Name : (it.name || k), qty: 0, total: 0, min: Infinity, max: 0, invoices: 0 });
                    const x = m.get(k); x.qty += U.num(it.qty); x.total += U.num(it.cost) * U.num(it.qty); x.min = Math.min(x.min, U.num(it.cost)); x.max = Math.max(x.max, U.num(it.cost)); x.invoices++;
                }));
                const rows = Array.from(m.values()).map(x => Object.assign(x, { avg: x.qty ? r2(x.total / x.qty) : 0, min: x.min === Infinity ? 0 : x.min, cur: U.num((app.invByCode(x.key) || {}).Cost_Price) })).sort((a, b) => b.total - a.total);
                return { kpis: [{ label: 'قيمة المشتريات (قبل الضريبة)', value: U.sum(rows, r => r.total), type: 'money' }, { label: 'أصناف', value: rows.length, type: 'int' }, { label: 'وحدات', value: U.sum(rows, r => r.qty), type: 'int' }],
                    columns: [text('label', 'المنتج', { open: r => app.openProduct(app.invByCode(r.key)) }), int('invoices', 'مرات الشراء'), int('qty', 'الكمية'), money('total', 'القيمة'), money('avg', 'متوسط السعر', { noSum: true }), money('min', 'أقل سعر', { noSum: true }), money('max', 'أعلى سعر', { noSum: true }), money('cur', 'متوسط التكلفة الحالي', { noSum: true })], rows, chart: { label: 'label', value: 'total' } };
            }
        },
        {
            id: 'pur_period', cat: 'المشتريات', icon: 'fa-calendar-days', title: 'المشتريات حسب الفترة', desc: 'المشتريات والسداد على مدار الوقت',
            opts: [{ key: 'gran', label: 'التجميع', choices: GRAN, def: 'month' }],
            run(app, from, to, o) {
                const g = o.gran || 'month';
                const m = new Map();
                const get = k => { if (!m.has(k)) m.set(k, { key: k, label: periodLabel(k, g), invoices: 0, total: 0, cash: 0, credit: 0, returns: 0, payments: 0 }); return m.get(k); };
                H.purchases(app, from, to).forEach(p => { const x = get(periodKey(p.Date, g)); const paid = U.num(p.Paid !== undefined && p.Paid !== '' ? p.Paid : p.Total); x.invoices++; x.total += U.num(p.Total); x.cash += paid; x.credit += U.num(p.Total) - paid; });
                (app.data.PurchaseReturns || []).filter(r => U.inRange(r.Date, from, to)).forEach(r => { get(periodKey(r.Date, g)).returns += U.num(r.Total); });
                (app.data.SupplierPayments || []).filter(p => U.inRange(p.Date, from, to)).forEach(p => { get(periodKey(p.Date, g)).payments += U.num(p.Amount); });
                const rows = Array.from(m.values()).sort((a, b) => a.key.localeCompare(b.key));
                return { kpis: [{ label: 'المشتريات', value: U.sum(rows, r => r.total), type: 'money' }, { label: 'منها آجل', value: U.sum(rows, r => r.credit), type: 'money' }, { label: 'سداد الموردين', value: U.sum(rows, r => r.payments), type: 'money' }],
                    columns: [text('label', 'الفترة', { sortKey: 'key' }), int('invoices', 'الفواتير'), money('total', 'المشتريات'), money('cash', 'مدفوع نقداً'), money('credit', 'آجل'), money('returns', 'المرتجعات'), money('payments', 'سداد الموردين')], rows, chart: { label: 'label', value: 'total', series: true } };
            }
        },

        // ============================== Inventory
        {
            id: 'stock_status', cat: 'المخزون', icon: 'fa-warehouse', title: 'حالة المخزون والتغطية', desc: 'الرصيد والقيمة وعدد الأيام التي يكفيها المخزون بمعدل البيع',
            opts: [{ key: 'days', label: 'معدل البيع آخر', choices: [['30', '30 يوماً'], ['60', '60 يوماً'], ['90', '90 يوماً']], def: '30' }],
            run(app, from, to, o) {
                const days = Number(o.days || 30), since = U.addDays(U.today(), -days + 1);
                const sold = {};
                H.lines(app, since, U.today()).forEach(l => { sold[l.code] = (sold[l.code] || 0) + l.qty; });
                const rows = H.stockAt(app).map(i => {
                    const q = U.num(i.Stock), rate = (sold[String(i.Code)] || 0) / days;
                    return { key: i.Code, label: i.Product_Name, cat: i.Category || 'غير مصنف', qty: q, min: U.num(i.Min_Stock || 1), cost: U.num(i.Cost_Price), value: r2(q * U.num(i.Cost_Price)), saleValue: r2(q * U.num(i.Selling_Price)), sold: sold[String(i.Code)] || 0, cover: q <= 0 ? 0 : rate ? Math.floor(q / rate) : 999, state: q <= 0 ? 'نفد' : app.isShort(i) ? 'ناقص' : 'متوفر' };
                }).sort((a, b) => b.value - a.value);
                return { kpis: [{ label: 'قيمة المخزون (تكلفة)', value: U.sum(rows, r => r.value), type: 'money' }, { label: 'بسعر البيع', value: U.sum(rows, r => r.saleValue), type: 'money' }, { label: 'أصناف نافدة', value: rows.filter(r => r.qty <= 0).length, type: 'int' }, { label: 'تكفي أقل من 7 أيام', value: rows.filter(r => r.cover < 7 && r.qty > 0).length, type: 'int' }],
                    columns: [text('label', 'المنتج', { open: r => app.openProduct(app.invByCode(r.key)) }), text('cat', 'التصنيف'), int('qty', 'الرصيد'), int('min', 'حد الطلب', { noSum: true }), money('cost', 'التكلفة', { noSum: true }), money('value', 'القيمة'), money('saleValue', 'بسعر البيع'), int('sold', 'مباع في الفترة'), { key: 'cover', label: 'يكفي (يوم)', type: 'int', noSum: true, fmt: v => (v >= 999 ? '∞' : U.int(v)) }, { key: 'state', label: 'الحالة', type: 'badge', badge: r => ({ text: r.state, cls: r.state === 'نفد' ? 'badge-danger' : r.state === 'ناقص' ? 'badge-warning' : 'badge-success' }) }], rows, chart: { label: 'label', value: 'value' } };
            }
        },
        {
            id: 'stock_moves', cat: 'المخزون', icon: 'fa-right-left', title: 'حركة الأصناف خلال الفترة', desc: 'رصيد أول المدة + الوارد − المنصرف = رصيد آخر المدة',
            run(app, from, to) {
                const rows = H.stockAt(app).map(i => {
                    const card = app.stockCard(i.Code).rows || [];
                    const x = { key: i.Code, label: i.Product_Name, open: 0, in: 0, out: 0, close: U.num(i.Stock) };
                    card.forEach(r => {
                        const k = U.toDayKey(r.date);
                        if (k > to) x.close -= U.num(r.qtyIn) - U.num(r.qtyOut);
                        else if (k >= from) { x.in += U.num(r.qtyIn); x.out += U.num(r.qtyOut); }
                    });
                    x.open = x.close - x.in + x.out;
                    x.value = r2(x.close * U.num(i.Cost_Price));
                    return x;
                }).filter(x => x.in || x.out || x.close).sort((a, b) => (b.in + b.out) - (a.in + a.out));
                return { kpis: [{ label: 'وحدات واردة', value: U.sum(rows, r => r.in), type: 'int' }, { label: 'وحدات منصرفة', value: U.sum(rows, r => r.out), type: 'int' }, { label: 'قيمة رصيد آخر المدة', value: U.sum(rows, r => r.value), type: 'money' }],
                    columns: [text('label', 'المنتج', { open: r => app.openProduct(app.invByCode(r.key)) }), int('open', 'أول المدة'), int('in', 'وارد'), int('out', 'منصرف'), int('close', 'آخر المدة'), money('value', 'قيمة آخر المدة')], rows };
            }
        },
        {
            id: 'stock_slow', cat: 'المخزون', icon: 'fa-hourglass-end', title: 'الأصناف الراكدة', desc: 'أصناف عليها رصيد ولم تُبع منذ مدة',
            opts: [{ key: 'days', label: 'لم تُبع منذ', choices: [['30', '30 يوماً'], ['60', '60 يوماً'], ['90', '90 يوماً'], ['180', '180 يوماً']], def: '60' }],
            run(app, from, to, o) {
                const days = Number(o.days || 60), last = H.lastSaleDate(app), today = U.today();
                const rows = H.stockAt(app).filter(i => U.num(i.Stock) > 0).map(i => {
                    const l = last[String(i.Code)] || '';
                    return { key: i.Code, label: i.Product_Name, cat: i.Category || 'غير مصنف', qty: U.num(i.Stock), value: r2(U.num(i.Stock) * U.num(i.Cost_Price)), last: l, idle: l ? daysBetween(l, today) : daysBetween(i.Created || '2000-01-01', today) };
                }).filter(r => r.idle >= days).sort((a, b) => b.value - a.value);
                return { kpis: [{ label: 'أصناف راكدة', value: rows.length, type: 'int' }, { label: 'قيمتها المجمدة', value: U.sum(rows, r => r.value), type: 'money' }, { label: 'من إجمالي المخزون', value: pct(U.sum(rows, r => r.value), app.inventoryValuation.tot.cost), type: 'pct' }],
                    columns: [text('label', 'المنتج', { open: r => app.openProduct(app.invByCode(r.key)) }), text('cat', 'التصنيف'), int('qty', 'الرصيد'), money('value', 'القيمة'), { key: 'last', label: 'آخر بيع', type: 'date', empty: 'لم يُبع' }, int('idle', 'أيام بلا بيع', { noSum: true })], rows, chart: { label: 'label', value: 'value' } };
            }
        },
        {
            id: 'stock_abc', cat: 'المخزون', icon: 'fa-ranking-star', title: 'تحليل ABC', desc: 'A = الأصناف التي تصنع 80% من الإيراد، B = 15%، C = الباقي',
            run(app, from, to) {
                const rows = H.salesBy(app, from, to, l => l.code, l => l.code, k => { const i = app.invByCode(k); return i ? i.Product_Name : k; }).filter(r => r.sales > 0);
                const T = U.sum(rows, r => r.sales); let cum = 0;
                rows.forEach(r => { cum += r.sales; r.cum = pct(cum, T); r.cls = r.cum - r.share < 80 ? 'A' : r.cum - r.share < 95 ? 'B' : 'C'; });
                const cnt = c => rows.filter(r => r.cls === c).length;
                return { kpis: [{ label: 'أصناف A', value: cnt('A'), type: 'int', hint: '80% من الإيراد' }, { label: 'أصناف B', value: cnt('B'), type: 'int' }, { label: 'أصناف C', value: cnt('C'), type: 'int' }],
                    columns: [text('label', 'المنتج', { open: r => app.openProduct(app.invByCode(r.key)) }), { key: 'cls', label: 'الفئة', type: 'badge', badge: r => ({ text: r.cls, cls: r.cls === 'A' ? 'badge-success' : r.cls === 'B' ? 'badge-warning' : 'badge-secondary' }) }, int('qty', 'الكمية'), money('sales', 'المبيعات'), money('profit', 'الربح'), pc('share', 'النسبة', () => 100), pc('cum', 'التراكمي')], rows, sort: { key: 'sales', dir: 'desc' } };
            }
        },
        {
            id: 'stock_branch', cat: 'المخزون', icon: 'fa-code-branch', title: 'المخزون حسب الفرع', desc: 'توزيع الكميات بين الفروع',
            run(app) {
                const branches = app.branches;
                const rows = H.stockAt(app).map(i => {
                    const x = { key: i.Code, label: i.Product_Name, total: U.num(i.Stock) };
                    branches.forEach(b => { x['b_' + b] = app.branchQty(i.Code, b); });
                    return x;
                }).sort((a, b) => b.total - a.total);
                return { kpis: [{ label: 'الفروع', value: branches.length, type: 'int' }, { label: 'إجمالي الوحدات', value: U.sum(rows, r => r.total), type: 'int' }],
                    columns: [text('label', 'المنتج', { open: r => app.openProduct(app.invByCode(r.key)) })].concat(branches.map(b => int('b_' + b, b))).concat([int('total', 'الإجمالي')]), rows };
            }
        },
        {
            id: 'stock_counts', cat: 'المخزون', icon: 'fa-clipboard-check', title: 'فروقات الجرد', desc: 'العجز والزيادة في كل جرد',
            run(app, from, to) {
                const rows = [];
                (app.data.StockCounts || []).filter(c => U.inRange(c.Date, from, to)).forEach(c => app.countLines(c).filter(l => U.num(l.diff)).forEach(l => {
                    const inv = app.invByCode(l.code);
                    rows.push({ ref: c.ID, date: c.Date, label: inv ? inv.Product_Name : (l.name || l.code), expected: U.num(l.expected), counted: U.num(l.counted), diff: U.num(l.diff), value: r2(U.num(l.diff) * U.num((inv || {}).Cost_Price)), applied: c.Applied ? 'مطبق' : 'غير مطبق' });
                }));
                return { kpis: [{ label: 'صافي فرق الكمية', value: U.sum(rows, r => r.diff), type: 'int' }, { label: 'صافي فرق القيمة', value: U.sum(rows, r => r.value), type: 'money' }, { label: 'عجز', value: U.sum(rows.filter(r => r.value < 0), r => r.value), type: 'money' }],
                    columns: [text('ref', 'الجرد', { cls: 'ltr' }), { key: 'date', label: 'التاريخ', type: 'date' }, text('label', 'المنتج'), int('expected', 'المتوقع'), int('counted', 'الفعلي'), int('diff', 'الفرق'), money('value', 'قيمة الفرق'), text('applied', 'الحالة')], rows };
            }
        },
        {
            id: 'warranty', cat: 'المخزون', icon: 'fa-shield-halved', title: 'الضمانات', desc: 'أجهزة ينتهي ضمانها قريباً أو انتهى',
            opts: [{ key: 'within', label: 'ينتهي خلال', choices: [['30', '30 يوماً'], ['90', '90 يوماً'], ['all', 'كل الضمانات']], def: '30' }],
            run(app, from, to, o) {
                const t = U.today(), lim = o.within === 'all' ? '9999-12-31' : U.addDays(t, Number(o.within || 30));
                const rows = (app.data.Serials || []).filter(s => s.Warranty_End && s.Status === 'Sold' && U.toDayKey(s.Warranty_End) <= lim).map(s => {
                    const inv = app.invByCode(s.Code), left = daysBetween(t, s.Warranty_End);
                    return { serial: s.Serial, label: inv ? inv.Product_Name : s.Code, customer: s.Customer || '', sold: s.Sold_Date, end: s.Warranty_End, left, state: left < 0 ? 'منتهي' : 'ساري' };
                }).sort((a, b) => a.left - b.left);
                return { kpis: [{ label: 'سارية', value: rows.filter(r => r.left >= 0).length, type: 'int' }, { label: 'منتهية', value: rows.filter(r => r.left < 0).length, type: 'int' }],
                    columns: [text('serial', 'السيريال', { cls: 'ltr' }), text('label', 'المنتج'), text('customer', 'العميل'), { key: 'sold', label: 'تاريخ البيع', type: 'date' }, { key: 'end', label: 'نهاية الضمان', type: 'date' }, int('left', 'متبقي (يوم)', { noSum: true }), { key: 'state', label: 'الحالة', type: 'badge', badge: r => ({ text: r.state, cls: r.state === 'منتهي' ? 'badge-secondary' : r.left < 15 ? 'badge-warning' : 'badge-success' }) }], rows };
            }
        },

        // ============================== Customers
        {
            id: 'cust_top', cat: 'العملاء', icon: 'fa-crown', title: 'أفضل العملاء', desc: 'المشتريات، عدد الزيارات، متوسط الفاتورة، آخر زيارة، المديونية',
            run(app, from, to) {
                const m = new Map();
                H.sales(app, from, to).filter(s => s.Customer && s.Customer !== 'عميل نقدي').forEach(s => {
                    if (!m.has(s.Customer)) m.set(s.Customer, { label: s.Customer, invoices: 0, total: 0, profit: 0, last: '' });
                    const x = m.get(s.Customer); x.invoices++; x.total += U.num(s.Total); x.profit += U.num(s.Total) - U.num(s.VAT) - app.saleCost(s); if (String(s.Date) > x.last) x.last = String(s.Date);
                });
                const debts = {}; app.customers.forEach(c => { debts[c.name] = c.debt; });
                const rows = Array.from(m.values()).map(x => Object.assign(x, { avg: r2(x.total / x.invoices), debt: debts[x.label] || 0, phone: app.customerPhone(x.label) })).sort((a, b) => b.total - a.total);
                return { kpis: [{ label: 'عملاء اشتروا', value: rows.length, type: 'int' }, { label: 'مشترياتهم', value: U.sum(rows, r => r.total), type: 'money' }, { label: 'أكبر عميل', value: rows[0] ? rows[0].label : '—', type: 'text' }],
                    columns: [text('label', 'العميل', { open: r => app.openCustomer(app.customers.find(c => c.name === r.label)) }), text('phone', 'الهاتف', { cls: 'ltr' }), int('invoices', 'الفواتير'), money('total', 'المشتريات'), money('avg', 'متوسط الفاتورة', { noSum: true }), money('profit', 'الربح منه'), { key: 'last', label: 'آخر شراء', type: 'date' }, money('debt', 'المديونية')], rows, chart: { label: 'label', value: 'total' } };
            }
        },
        {
            id: 'cust_balances', cat: 'العملاء', icon: 'fa-scale-unbalanced', title: 'أرصدة العملاء', desc: 'المديونيات على العملاء: آجل وتقسيط',
            run(app) {
                const rows = app.customers.filter(c => c.debt > 0.009).map(c => ({ label: c.name, phone: c.phone, credit: Math.max(0, app.customerCreditDue(c.name)), inst: U.sum((app.data.Installments || []).filter(i => i.Customer === c.name), i => app.contractRemaining(i)), debt: c.debt, limit: c.limit, over: c.overLimit ? 'تجاوز الحد' : '' })).sort((a, b) => b.debt - a.debt);
                return { kpis: [{ label: 'إجمالي المديونيات', value: U.sum(rows, r => r.debt), type: 'money' }, { label: 'آجل', value: U.sum(rows, r => r.credit), type: 'money' }, { label: 'تقسيط', value: U.sum(rows, r => r.inst), type: 'money' }, { label: 'عملاء تجاوزوا الحد', value: rows.filter(r => r.over).length, type: 'int' }],
                    columns: [text('label', 'العميل', { open: r => app.openCustomer(app.customers.find(c => c.name === r.label)) }), text('phone', 'الهاتف', { cls: 'ltr' }), money('credit', 'آجل'), money('inst', 'تقسيط'), money('debt', 'الإجمالي'), money('limit', 'حد الائتمان', { noSum: true }), { key: 'over', label: '', type: 'badge', badge: r => (r.over ? { text: r.over, cls: 'badge-danger' } : { text: '', cls: '' }) }], rows, chart: { label: 'label', value: 'debt' } };
            }
        },
        {
            id: 'cust_inactive', cat: 'العملاء', icon: 'fa-user-clock', title: 'عملاء انقطعوا', desc: 'عملاء لم يشتروا منذ مدة — فرصة للتواصل',
            opts: [{ key: 'days', label: 'منذ', choices: [['30', '30 يوماً'], ['60', '60 يوماً'], ['90', '90 يوماً'], ['180', '180 يوماً']], def: '60' }],
            run(app, from, to, o) {
                const days = Number(o.days || 60), t = U.today();
                const rows = app.customers.filter(c => c.lastDate && daysBetween(c.lastDate, t) >= days).map(c => ({ label: c.name, phone: c.phone, last: c.lastDate, idle: daysBetween(c.lastDate, t), invoices: c.invoices, total: c.total })).sort((a, b) => b.total - a.total);
                return { kpis: [{ label: 'عملاء منقطعون', value: rows.length, type: 'int' }, { label: 'كانت مشترياتهم', value: U.sum(rows, r => r.total), type: 'money' }],
                    columns: [text('label', 'العميل', { open: r => app.openCustomer(app.customers.find(c => c.name === r.label)) }), text('phone', 'الهاتف', { cls: 'ltr' }), { key: 'last', label: 'آخر شراء', type: 'date' }, int('idle', 'أيام الانقطاع', { noSum: true }), int('invoices', 'الفواتير'), money('total', 'إجمالي مشترياته')], rows };
            }
        },
        {
            id: 'cust_collections', cat: 'العملاء', icon: 'fa-hand-holding-dollar', title: 'التحصيلات', desc: 'تحصيلات الآجل والأقساط في الفترة',
            run(app, from, to) {
                const rows = [];
                (app.data.CustPayments || []).filter(p => U.inRange(p.Date, from, to)).forEach(p => rows.push({ date: p.Date, ref: p.Doc_No || p.ID, kind: 'آجل', label: p.Customer, method: p.Method === 'Wallet' ? 'محفظة' : 'نقدي', user: p.User || '', amount: U.num(p.Amount) }));
                (app.data.InstPayments || []).filter(p => U.inRange(p.Date, from, to)).forEach(p => rows.push({ date: p.Date, ref: p.Contract_ID, kind: 'قسط', label: p.Customer, method: p.Method === 'Wallet' ? 'محفظة' : 'نقدي', user: p.User || '', amount: U.num(p.Amount) }));
                rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));
                return { kpis: [{ label: 'إجمالي التحصيل', value: U.sum(rows, r => r.amount), type: 'money' }, { label: 'تحصيل آجل', value: U.sum(rows.filter(r => r.kind === 'آجل'), r => r.amount), type: 'money' }, { label: 'تحصيل أقساط', value: U.sum(rows.filter(r => r.kind === 'قسط'), r => r.amount), type: 'money' }],
                    columns: [{ key: 'date', label: 'التاريخ', type: 'datetime' }, text('ref', 'المرجع', { cls: 'ltr' }), { key: 'kind', label: 'النوع', type: 'badge', badge: r => ({ text: r.kind, cls: r.kind === 'قسط' ? 'badge-info' : 'badge-brand' }) }, text('label', 'العميل'), text('method', 'الطريقة'), text('user', 'بواسطة'), money('amount', 'المبلغ')], rows };
            }
        },

        // ============================== Installments
        {
            id: 'inst_schedule', cat: 'الأقساط', icon: 'fa-calendar-check', title: 'جدول الاستحقاق والتحصيل', desc: 'المستحق مقابل المحصّل شهرياً',
            run(app, from, to) {
                const m = new Map();
                const get = k => { if (!m.has(k)) m.set(k, { key: k, label: periodLabel(k, 'month'), due: 0, paid: 0, count: 0 }); return m.get(k); };
                (app.data.Installments || []).forEach(c => app.generateInstallmentSchedule(c).forEach(x => { if (!U.inRange(x.dueDate, from, to)) return; const y = get(x.dueDate.slice(0, 7)); y.due += U.num(x.amount); y.paid += U.num(x.paidAmount || (x.status === 'Paid' ? x.amount : 0)); y.count++; }));
                const rows = Array.from(m.values()).sort((a, b) => a.key.localeCompare(b.key)).map(x => Object.assign(x, { left: r2(x.due - x.paid), rate: pct(x.paid, x.due) }));
                return { kpis: [{ label: 'المستحق في الفترة', value: U.sum(rows, r => r.due), type: 'money' }, { label: 'المحصّل منه', value: U.sum(rows, r => r.paid), type: 'money' }, { label: 'نسبة التحصيل', value: pct(U.sum(rows, r => r.paid), U.sum(rows, r => r.due)), type: 'pct' }],
                    columns: [text('label', 'الشهر', { sortKey: 'key' }), int('count', 'الأقساط'), money('due', 'المستحق'), money('paid', 'المحصّل'), money('left', 'المتبقي'), pc('rate', 'نسبة التحصيل', rs => pct(U.sum(rs, r => r.paid), U.sum(rs, r => r.due)))], rows, chart: { label: 'label', value: 'due', value2: 'paid', series: true } };
            }
        },
        {
            id: 'inst_late', cat: 'الأقساط', icon: 'fa-triangle-exclamation', title: 'الأقساط المتأخرة', desc: 'كل قسط تأخر عن موعده',
            run(app) {
                const t = U.today(); const rows = [];
                (app.data.Installments || []).forEach(c => app.generateInstallmentSchedule(c).filter(x => x.isLate).forEach(x => rows.push({ contract: c.ID, label: c.Customer, phone: app.customerPhone(c.Customer), n: x.index, due: x.dueDate, late: daysBetween(x.dueDate, t), amount: r2(U.num(x.amount) - U.num(x.paidAmount)), c })));
                rows.sort((a, b) => b.late - a.late);
                return { kpis: [{ label: 'أقساط متأخرة', value: rows.length, type: 'int' }, { label: 'قيمتها', value: U.sum(rows, r => r.amount), type: 'money' }, { label: 'عملاء متأخرون', value: new Set(rows.map(r => r.label)).size, type: 'int' }],
                    columns: [text('contract', 'العقد', { cls: 'ltr', open: r => app.openForm('contract', r.c, { _key: app.recKey('contract', r.c) }) }), text('label', 'العميل'), text('phone', 'الهاتف', { cls: 'ltr' }), int('n', 'رقم القسط', { noSum: true }), { key: 'due', label: 'الاستحقاق', type: 'date' }, int('late', 'أيام التأخير', { noSum: true }), money('amount', 'المبلغ')], rows };
            }
        },

        // ============================== Treasury & expenses
        {
            id: 'cash_daily', cat: 'الخزينة والمصروفات', icon: 'fa-cash-register', title: 'حركة الخزينة اليومية', desc: 'الوارد والصادر وصافي كل يوم (نقدية ومحافظ)',
            opts: [{ key: 'method', label: 'الطريقة', choices: [['all', 'الكل'], ['نقدية', 'نقدية'], ['محفظة', 'محافظ']], def: 'all' }],
            run(app, from, to, o) {
                const m = new Map();
                H.cashMoves(app, from, to).filter(j => !o.method || o.method === 'all' || j.method === o.method).forEach(j => {
                    const k = U.toDayKey(j.date);
                    if (!m.has(k)) m.set(k, { key: k, label: U.date(k), in: 0, out: 0, count: 0 });
                    const x = m.get(k); x.in += U.num(j.debit); x.out += U.num(j.credit); x.count++;
                });
                const rows = Array.from(m.values()).sort((a, b) => a.key.localeCompare(b.key)).map(x => Object.assign(x, { net: r2(x.in - x.out) }));
                return { kpis: [{ label: 'الوارد', value: U.sum(rows, r => r.in), type: 'money' }, { label: 'الصادر', value: U.sum(rows, r => r.out), type: 'money' }, { label: 'الصافي', value: U.sum(rows, r => r.net), type: 'money' }],
                    columns: [text('label', 'اليوم', { sortKey: 'key' }), int('count', 'الحركات'), money('in', 'وارد'), money('out', 'صادر'), money('net', 'الصافي')], rows, chart: { label: 'label', value: 'in', value2: 'out', series: true } };
            }
        },
        {
            id: 'cash_sources', cat: 'الخزينة والمصروفات', icon: 'fa-money-bill-transfer', title: 'مصادر واستخدامات النقدية', desc: 'من أين جاءت الأموال وأين ذهبت',
            run(app, from, to) {
                const m = new Map();
                H.cashMoves(app, from, to).forEach(j => { if (!m.has(j.journal)) m.set(j.journal, { label: j.journal, in: 0, out: 0, count: 0 }); const x = m.get(j.journal); x.in += U.num(j.debit); x.out += U.num(j.credit); x.count++; });
                const rows = Array.from(m.values()).map(x => Object.assign(x, { net: r2(x.in - x.out) })).sort((a, b) => b.net - a.net);
                return { kpis: [{ label: 'الوارد', value: U.sum(rows, r => r.in), type: 'money' }, { label: 'الصادر', value: U.sum(rows, r => r.out), type: 'money' }, { label: 'صافي التدفق', value: U.sum(rows, r => r.net), type: 'money' }],
                    columns: [text('label', 'المصدر'), int('count', 'الحركات'), money('in', 'وارد'), money('out', 'صادر'), money('net', 'الصافي')], rows, chart: { label: 'label', value: 'net' } };
            }
        },
        {
            id: 'expenses', cat: 'الخزينة والمصروفات', icon: 'fa-receipt', title: 'المصروفات', desc: 'حسب الحساب أو البيان أو الشهر أو الموظف',
            opts: [{ key: 'by', label: 'حسب', choices: [['account', 'الحساب'], ['desc', 'البيان'], ['month', 'الشهر'], ['user', 'الموظف'], ['branch', 'الفرع']], def: 'account' }],
            run(app, from, to, o) {
                const by = o.by || 'account';
                const key = e => by === 'account' ? app.accountName(e.Account || '5100') : by === 'desc' ? app.expDesc(e) : by === 'month' ? U.toDayKey(e.Date).slice(0, 7) : by === 'user' ? (e.User || '—') : (e.Store || app.MAIN_STORE);
                const m = new Map();
                (app.data.Expenses || []).filter(e => U.inRange(e.Date, from, to) && app.inBranch(e)).forEach(e => { const k = key(e); if (!m.has(k)) m.set(k, { key: k, label: by === 'month' ? periodLabel(k, 'month') : k, count: 0, amount: 0, cash: 0, wallet: 0 }); const x = m.get(k); x.count++; x.amount += U.num(e.Amount); if (app.expMethod(e) === 'Wallet') x.wallet += U.num(e.Amount); else x.cash += U.num(e.Amount); });
                const rows = Array.from(m.values()).sort((a, b) => by === 'month' ? a.key.localeCompare(b.key) : b.amount - a.amount);
                const T = U.sum(rows, r => r.amount); rows.forEach(r => { r.share = pct(r.amount, T); });
                const sales = U.sum(H.sales(app, from, to), s => U.num(s.Total) - U.num(s.VAT));
                return { kpis: [{ label: 'إجمالي المصروفات', value: T, type: 'money' }, { label: 'عدد المصروفات', value: U.sum(rows, r => r.count), type: 'int' }, { label: 'نسبتها من المبيعات', value: pct(T, sales), type: 'pct' }],
                    columns: [text('label', by === 'account' ? 'الحساب' : by === 'desc' ? 'البيان' : by === 'month' ? 'الشهر' : by === 'user' ? 'الموظف' : 'الفرع', { sortKey: 'key' }), int('count', 'العدد'), money('cash', 'نقدي'), money('wallet', 'محفظة'), money('amount', 'الإجمالي'), pc('share', 'النسبة', () => 100)], rows, chart: { label: 'label', value: 'amount', series: by === 'month' } };
            }
        },
        {
            id: 'shifts', cat: 'الخزينة والمصروفات', icon: 'fa-user-clock', title: 'الورديات والفروقات', desc: 'العجز والزيادة لكل وردية وموظف',
            run(app, from, to) {
                const rows = (app.data.Shifts || []).filter(s => U.inRange(s.Open_Time, from, to)).map(s => ({ label: s.User || '', store: s.Store || '', open: s.Open_Time, close: s.Close_Time || '', opening: U.num(s.Opening_Cash), expected: U.num(s.Expected_Cash), counted: U.num(s.Counted_Cash), diff: U.num(s.Difference), state: s.Status === 'Open' ? 'مفتوحة' : 'مغلقة' })).sort((a, b) => String(b.open).localeCompare(String(a.open)));
                return { kpis: [{ label: 'الورديات', value: rows.length, type: 'int' }, { label: 'صافي الفروقات', value: U.sum(rows, r => r.diff), type: 'money' }, { label: 'إجمالي العجز', value: U.sum(rows.filter(r => r.diff < 0), r => r.diff), type: 'money' }],
                    columns: [text('label', 'الموظف'), text('store', 'الفرع'), { key: 'open', label: 'الفتح', type: 'datetime' }, { key: 'close', label: 'الإغلاق', type: 'datetime' }, money('opening', 'رصيد الفتح', { noSum: true }), money('expected', 'المتوقع', { noSum: true }), money('counted', 'الفعلي', { noSum: true }), money('diff', 'الفرق'), text('state', 'الحالة')], rows };
            }
        },

        // ============================== Maintenance
        {
            id: 'maint_revenue', cat: 'الصيانة', icon: 'fa-screwdriver-wrench', title: 'إيرادات وأرباح الصيانة', desc: 'كل جهاز تم تسليمه: المحصّل، قطع الغيار، الربح',
            run(app, from, to) {
                const rows = (app.data.Maintenance || []).filter(m => m.Collected && U.inRange(m.Collected_Date, from, to)).map(m => {
                    const rev = U.num(m.Paid_Amount) - U.num(m.VAT), parts = U.num(m.Parts_Cost);
                    return { id: m.ID, label: m.Phone_Type || '', customer: m.Client_Name || '', tech: m.Technician || '', received: m.Date, delivered: m.Collected_Date, days: daysBetween(m.Date, m.Collected_Date), revenue: r2(rev), parts, profit: r2(rev - parts), m };
                }).sort((a, b) => String(b.delivered).localeCompare(String(a.delivered)));
                return { kpis: [{ label: 'أجهزة مُسلّمة', value: rows.length, type: 'int' }, { label: 'الإيراد (قبل الضريبة)', value: U.sum(rows, r => r.revenue), type: 'money' }, { label: 'قطع الغيار', value: U.sum(rows, r => r.parts), type: 'money' }, { label: 'صافي الربح', value: U.sum(rows, r => r.profit), type: 'money' }],
                    columns: [text('id', 'الطلب', { cls: 'ltr', open: r => app.openMaintenance(r.m) }), text('label', 'الجهاز'), text('customer', 'العميل'), text('tech', 'الفني'), { key: 'delivered', label: 'التسليم', type: 'date' }, int('days', 'مدة الإصلاح (يوم)', { noSum: true }), money('revenue', 'الإيراد'), money('parts', 'القطع'), money('profit', 'الربح')], rows };
            }
        },
        {
            id: 'maint_analysis', cat: 'الصيانة', icon: 'fa-microchip', title: 'تحليل الصيانة', desc: 'حسب الفني أو الموديل أو الحالة، مع متوسط مدة الإصلاح',
            opts: [{ key: 'by', label: 'حسب', choices: [['tech', 'الفني'], ['model', 'الموديل'], ['status', 'الحالة']], def: 'tech' }],
            run(app, from, to, o) {
                const by = o.by || 'tech';
                const m = new Map();
                (app.data.Maintenance || []).filter(r => U.inRange(r.Date, from, to)).forEach(r => {
                    const k = by === 'tech' ? (r.Technician || 'غير محدد') : by === 'model' ? (r.Phone_Type || 'غير محدد') : app.MAINT_STAGES[app.maintStageIndex(r)];
                    if (!m.has(k)) m.set(k, { label: k, count: 0, delivered: 0, days: 0, revenue: 0, parts: 0 });
                    const x = m.get(k); x.count++;
                    if (r.Collected) { x.delivered++; x.days += daysBetween(r.Date, r.Collected_Date); x.revenue += U.num(r.Paid_Amount) - U.num(r.VAT); }
                    x.parts += U.num(r.Parts_Cost);
                });
                const rows = Array.from(m.values()).map(x => Object.assign(x, { avgDays: x.delivered ? r2(x.days / x.delivered) : 0, profit: r2(x.revenue - x.parts) })).sort((a, b) => b.count - a.count);
                return { kpis: [{ label: 'أجهزة مستلمة', value: U.sum(rows, r => r.count), type: 'int' }, { label: 'مُسلّمة', value: U.sum(rows, r => r.delivered), type: 'int' }, { label: 'متوسط مدة الإصلاح', value: U.sum(rows, r => r.delivered) ? r2(U.sum(rows, r => r.days) / U.sum(rows, r => r.delivered)) + ' يوم' : '—', type: 'text' }],
                    columns: [text('label', by === 'tech' ? 'الفني' : by === 'model' ? 'الموديل' : 'الحالة'), int('count', 'مستلم'), int('delivered', 'مُسلّم'), { key: 'avgDays', label: 'متوسط المدة (يوم)', type: 'int', noSum: true }, money('revenue', 'الإيراد'), money('parts', 'القطع'), money('profit', 'الربح')], rows, chart: { label: 'label', value: 'count' } };
            }
        },

        // ============================== Staff & demand
        {
            id: 'staff_activity', cat: 'الموظفون', icon: 'fa-people-group', title: 'نشاط الموظفين', desc: 'ما أنجزه كل موظف في الفترة',
            run(app, from, to) {
                const m = new Map();
                const get = u => { const k = u || '—'; if (!m.has(k)) m.set(k, { label: k, sales: 0, salesAmt: 0, returns: 0, maint: 0, delivered: 0, wallet: 0, walletProfit: 0, expenses: 0, collections: 0 }); return m.get(k); };
                H.sales(app, from, to).forEach(s => { const x = get(s.User); x.sales++; x.salesAmt += U.num(s.Total); });
                H.returns(app, from, to).forEach(r => { get(r.User).returns++; });
                (app.data.Maintenance || []).filter(r => U.inRange(r.Date, from, to)).forEach(r => { get(r.User).maint++; });
                (app.data.Maintenance || []).filter(r => r.Collected && U.inRange(r.Collected_Date, from, to)).forEach(r => { get(r.Collected_By).delivered++; });
                (app.data.Wallets || []).filter(w => U.inRange(w.Date, from, to) && !w.Source).forEach(w => { const x = get(w.User); x.wallet++; x.walletProfit += U.num(w.Profit_Margin); });
                (app.data.Expenses || []).filter(e => U.inRange(e.Date, from, to)).forEach(e => { get(e.User).expenses += U.num(e.Amount); });
                (app.data.CustPayments || []).concat(app.data.InstPayments || []).filter(p => U.inRange(p.Date, from, to)).forEach(p => { get(p.User).collections += U.num(p.Amount); });
                const rows = Array.from(m.values()).sort((a, b) => b.salesAmt - a.salesAmt);
                return { kpis: [{ label: 'موظفون نشطون', value: rows.length, type: 'int' }, { label: 'أعلى مبيعات', value: rows[0] ? rows[0].label : '—', type: 'text' }],
                    columns: [text('label', 'الموظف'), int('sales', 'فواتير'), money('salesAmt', 'المبيعات'), int('returns', 'مرتجعات'), int('maint', 'صيانة مستلمة'), int('delivered', 'صيانة مُسلّمة'), int('wallet', 'عمليات محافظ'), money('walletProfit', 'ربح المحافظ'), money('collections', 'تحصيلات'), money('expenses', 'مصروفات')], rows, chart: { label: 'label', value: 'salesAmt' } };
            }
        },
        {
            id: 'demand', cat: 'النواقص', icon: 'fa-clipboard-list', title: 'الطلب غير الملبّى (النواقص)', desc: 'أكثر ما يطلبه العملاء ولا يجدونه',
            run(app, from, to) {
                const m = new Map();
                (app.data.Shortages || []).filter(r => U.inRange(r.Date, from, to)).forEach(r => {
                    const k = r.Code ? 'c:' + r.Code : 'n:' + U.norm(r.Item);
                    if (!m.has(k)) m.set(k, { label: r.Item, requests: 0, qty: 0, open: 0, notified: 0, cancelled: 0 });
                    const x = m.get(k); x.requests++; x.qty += U.num(r.Qty) || 1;
                    if (app.shortIsOpen(r)) x.open++; if (r.Status === 'تم إبلاغ العميل') x.notified++; if (r.Status === 'ملغي') x.cancelled++;
                });
                const rows = Array.from(m.values()).sort((a, b) => b.requests - a.requests);
                return { kpis: [{ label: 'طلبات', value: U.sum(rows, r => r.requests), type: 'int' }, { label: 'مفتوحة', value: U.sum(rows, r => r.open), type: 'int' }, { label: 'تم تلبيتها', value: U.sum(rows, r => r.notified), type: 'int' }],
                    columns: [text('label', 'الصنف'), int('requests', 'الطلبات'), int('qty', 'الكمية'), int('open', 'مفتوحة'), int('notified', 'تم إبلاغ العميل'), int('cancelled', 'ملغاة')], rows, chart: { label: 'label', value: 'requests' } };
            }
        }
    ];

    return {
        REPORTS,
        rc: { id: 'sales_period', opt: {}, sort: null, q: '', menu: false },
        get reportCats() {
            const cats = [];
            const only = this.ca && this.ca.template === 'reportCenter' && this.ca.cats;
            REPORTS.forEach(r => { if (only && !only.includes(r.cat)) return; let c = cats.find(x => x.name === r.cat); if (!c) cats.push(c = { name: r.cat, items: [] }); c.items.push(r); });
            return cats;
        },
        get rcDef() { return REPORTS.find(r => r.id === this.rc.id) || REPORTS[0]; },
        openReport(id) {
            const def = REPORTS.find(r => r.id === id); if (!def) return;
            const opt = {}; (def.opts || []).forEach(o => { opt[o.key] = o.def; });
            this.rc = { id, opt, sort: def.sort ? Object.assign({}, def.sort) : null, q: '', menu: false };
            if (!(this.current.kind === 'action' && this.ca && this.ca.template === 'reportCenter')) this.doAction('reports.center');
        },
        /** Current report result (rows filtered by the search box and sorted). */
        get rcResult() {
            const def = this.rcDef;
            let res;
            try { res = def.run(this, this.report.from, this.report.to, this.rc.opt) || {}; } catch (e) { console.error(e); res = { rows: [], columns: [], kpis: [], error: e.message }; }
            let rows = res.rows || [];
            const q = U.norm(this.rc.q.trim());
            if (q) rows = rows.filter(r => (res.columns || []).some(c => (c.type === 'text' || c.type === 'badge') && U.norm(String(r[c.key] || '')).includes(q)));
            const st = this.rc.sort;
            if (st) {
                const col = (res.columns || []).find(c => c.key === st.key);
                const k = col && col.sortKey ? col.sortKey : st.key;
                rows = rows.slice().sort((a, b) => { const x = a[k], y = b[k]; const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? '')); return st.dir === 'desc' ? -c : c; });
            }
            return Object.assign({ kpis: [], columns: [] }, res, { rows });
        },
        rcSort(col) {
            const st = this.rc.sort;
            this.rc.sort = st && st.key === col.key ? { key: col.key, dir: st.dir === 'asc' ? 'desc' : 'asc' } : { key: col.key, dir: col.type === 'text' || col.type === 'date' ? 'asc' : 'desc' };
        },
        rcCell(col, r) {
            const v = r[col.key];
            if (col.fmt) return col.fmt(v, r);
            if (col.type === 'money') return U.money(v);
            if (col.type === 'int') return U.int(v);
            if (col.type === 'pct') return (U.num(v)).toFixed(1) + '%';
            if (col.type === 'date') return v ? U.date(v) : (col.empty || '');
            if (col.type === 'datetime') return v ? U.datetime(v) : '';
            return v === undefined || v === null ? '' : String(v);
        },
        rcFoot(col, rows) {
            if (col.foot) return (U.num(col.foot(rows))).toFixed(1) + '%';
            if (col.noSum || !['money', 'int'].includes(col.type)) return '';
            const s = U.sum(rows, r => r[col.key]);
            return col.type === 'money' ? U.money(s) : U.int(s);
        },
        rcKpi(k) { return k.type === 'money' ? U.money(k.value) : k.type === 'pct' ? (U.num(k.value)).toFixed(1) + '%' : k.type === 'int' ? U.int(k.value) : String(k.value); },
        /** Bars for the report chart: time series keep their order, rankings show the top 12. */
        get rcChart() {
            const res = this.rcResult, ch = res.chart;
            if (!ch || !res.rows.length) return null;
            let rows = res.rows.filter(r => U.num(r[ch.value]) || (ch.value2 && U.num(r[ch.value2])));
            if (!ch.series) rows = rows.slice().sort((a, b) => U.num(b[ch.value]) - U.num(a[ch.value])).slice(0, 12);
            else rows = rows.slice().sort((a, b) => String(a.key ?? a[ch.label]).localeCompare(String(b.key ?? b[ch.label]))).slice(-40);
            const max = Math.max(1, ...rows.map(r => Math.max(Math.abs(U.num(r[ch.value])), ch.value2 ? Math.abs(U.num(r[ch.value2])) : 0)));
            const col = res.columns.find(c => c.key === ch.value) || {}, col2 = ch.value2 ? (res.columns.find(c => c.key === ch.value2) || {}) : null;
            return { series: !!ch.series, label1: col.label, label2: col2 && col2.label, bars: rows.map(r => ({ label: String(r[ch.label]), v: U.num(r[ch.value]), v2: ch.value2 ? U.num(r[ch.value2]) : null, p: Math.abs(U.num(r[ch.value])) / max * 100, p2: ch.value2 ? Math.abs(U.num(r[ch.value2])) / max * 100 : 0, neg: U.num(r[ch.value]) < 0, fmt: col.type === 'money' ? U.money(r[ch.value]) : U.int(r[ch.value]) })) };
        },
        get dashTop() {
            const rows = REPORTS.find(r => r.id === 'sales_product').run(this, this.filterDate.from, this.filterDate.to, {}).rows.filter(r => r.sales > 0).slice(0, 6);
            const max = Math.max(1, ...rows.map(r => r.sales));
            return rows.map(r => Object.assign({ p: r.sales / max * 100 }, r));
        },
        rcExport() {
            const res = this.rcResult;
            const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
            const lines = [res.columns.map(c => esc(c.label)).join(',')];
            res.rows.forEach(r => lines.push(res.columns.map(c => esc(['money', 'int', 'pct'].includes(c.type) ? U.num(r[c.key]) : this.rcCell(c, r))).join(',')));
            const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
            const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'report-' + this.rcDef.id + '-' + this.report.from + '_' + this.report.to + '.csv'; a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 2000);
            this.showToast('تم تصدير ' + res.rows.length + ' سطر');
        }
    };
})();
