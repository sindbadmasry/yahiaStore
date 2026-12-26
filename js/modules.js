/* =====================================================================
   Optional business modules (each switched by a feature, see features.js):
   purchase orders & smart reorder, product variants, price lists,
   promotions, coupons, loyalty points, installment file (guarantor,
   documents, late fees, reminders), repair tracking & warranty,
   banks & cheques, budget, fiscal year closing, fixed assets.
   ===================================================================== */
(function () {
    const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
    const PO_BADGES = { 'مسودة': 'badge-brand', 'مؤكد': 'badge-info', 'استلام جزئي': 'badge-warning', 'مستلم': 'badge-success', 'ملغي': 'badge-danger', 'مغلق': 'badge-secondary' };
    const CHQ_BADGES = { 'معلق': 'badge-warning', 'محصل': 'badge-success', 'مصروف': 'badge-success', 'مرفوض': 'badge-danger', 'ملغي': 'badge-secondary' };
    const BANK_IN = ['deposit', 'interest', 'owner_in', 'customer', 'cheque_in'];
    let budCache = { v: -1, alerts: [] }, setCache = { v: -1, list: [] }, promoCache = { v: -1, m: {} };
    /** Memo for heavy getters: recomputed only when its key (data version + inputs) changes. */
    const memo = {};
    const cached = (name, key, fn) => { const m = memo[name]; if (m && m.k === key) return m.v; const v = fn(); memo[name] = { k: key, v }; return v; };

    /** Shrink a picture to a JPEG data URL small enough for one database document. */
    function compressImage(file, max = 1400) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                let { width: w, height: h } = img;
                const k = Math.min(1, max / Math.max(w, h));
                w = Math.round(w * k); h = Math.round(h * k);
                const c = document.createElement('canvas');
                c.width = w; c.height = h;
                c.getContext('2d').drawImage(img, 0, 0, w, h);
                URL.revokeObjectURL(url);
                let q = 0.72, out = c.toDataURL('image/jpeg', q);
                while (out.length > 850000 && q > 0.3) { q -= 0.12; out = c.toDataURL('image/jpeg', q); }
                resolve(out);
            };
            img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('تعذر قراءة الصورة')); };
            img.src = url;
        });
    }

    window.ModulesMixin = {
        PO_BADGES, CHQ_BADGES,

        // =================================================================
        // Purchase orders
        // =================================================================
        poLines(p) { return U.parseJSON(p && p.Items_JSON, []) || []; },
        poLeft(p) { return r2(U.sum(this.poLines(p), l => Math.max(0, U.num(l.qty) - U.num(l.received)))); },
        poBadge(p) { return { text: p.Status || 'مسودة', cls: PO_BADGES[p.Status] || 'badge-info' }; },
        poLate(p) { return ['مؤكد', 'استلام جزئي'].includes(p.Status) && !!p.Expected_Date && p.Expected_Date < U.today(); },
        openPO(p) { this.openForm('po', p, { _key: p.ID }); },
        newPO(prefill) {
            const lead = U.num(this.fo('reorder', 'lead')) || 7;
            this.openForm('po', null, Object.assign({ _key: null, supplierId: '', expected: U.addDays(U.today(), lead), note: '', items: [], search: '' }, prefill || {}));
        },
        get poFiltered() {
            const f = this.forms.po; if (!f || !f.search) return [];
            const t = U.norm(f.search);
            return (this.data.Inventory || []).filter(i => U.norm(i.Product_Name).includes(t) || String(i.Code || '').includes(f.search)).slice(0, 8);
        },
        addPOItem(p) {
            const f = this.forms.po;
            const ex = f.items.find(i => i.code === p.Code);
            if (ex) ex.qty++; else f.items.push({ code: p.Code, name: p.Product_Name, cost: U.num(p.Last_Cost || p.Cost_Price), qty: 1 });
            f.search = '';
        },
        poScan(code) { const p = this.invByCode(code); if (p) this.addPOItem(p); else { this.forms.po.search = code; this.showToast('المنتج غير مسجل بالمخزون', 'warning'); } },
        get poFormTotal() { const f = this.forms.po; return f ? r2(U.sum(f.items, i => U.num(i.cost) * U.num(i.qty))) : 0; },
        async savePOForm(confirm) {
            const f = this.forms.po;
            if (!f.supplierId) return this.showToast('اختر المورد', 'error');
            if (!f.items.length) return this.showToast('أضف صنفاً واحداً على الأقل', 'error');
            const res = await this.callApi('savePO', { id: f._key || '', supplierId: f.supplierId, items: f.items, expected: f.expected, note: f.note, confirm: !!confirm });
            if (res && res.success) {
                this.showToast(confirm ? 'تم تأكيد أمر الشراء' : 'تم حفظ طلب عرض السعر');
                if (f._key) { this.forms.po = { _key: f._key }; this.formOrig.po = U.clone(this.forms.po); return; }
                this.formOrig.po = U.clone(f);
                history.back();
                setTimeout(() => { const po = (this.data.PurchaseOrders || []).find(x => x.ID === res.id); if (po) this.openPO(po); }, 450);
            } else this.showToast((res && res.error) || 'تعذر الحفظ', 'error');
        },
        editPO(p) {
            this.forms.po = { _key: p.ID, supplierId: p.Supplier_ID, expected: p.Expected_Date || '', note: p.Note || '', items: this.poLines(p).map(l => ({ code: l.code, name: l.name, qty: l.qty, cost: l.cost })), search: '', _edit: true };
            this.formOrig.po = U.clone(this.forms.po);
        },
        async poSetStatus(p, status) {
            const go = async () => {
                const reason = status === 'ملغي' ? (window.prompt('سبب الإلغاء (اختياري):') || '') : '';
                await this.apiWrite('setPOStatus', { id: p.ID, status, reason }, status === 'مؤكد' ? 'تم تأكيد أمر الشراء' : 'تم إلغاء المتبقي من أمر الشراء');
            };
            if (status === 'ملغي') this.showConfirm('إلغاء أمر الشراء ' + (p.Doc_No || p.ID) + '؟ ما تم استلامه يبقى كما هو.', go); else go();
        },
        rcv: { id: '', lines: [], paymentType: 'Credit', paid: 0, vat: true, note: '' },
        openReceivePO(p) {
            this.rcv = { id: p.ID, ref: p.Doc_No || p.ID, supplier: p.Supplier_Name, lines: this.poLines(p).map(l => ({ code: l.code, name: l.name, ordered: U.num(l.qty), received: U.num(l.received), left: r2(U.num(l.qty) - U.num(l.received)), qty: r2(Math.max(0, U.num(l.qty) - U.num(l.received))), cost: U.num(l.cost) })).filter(l => l.left > 0), paymentType: 'Credit', paid: 0, vat: true, note: '' };
            this.openDialog('poReceive');
        },
        get rcvTotal() { return r2(U.sum(this.rcv.lines, l => U.num(l.qty) * U.num(l.cost))); },
        async submitReceivePO() {
            const r = this.rcv;
            const items = r.lines.filter(l => U.num(l.qty) > 0).map(l => ({ code: l.code, qty: U.num(l.qty), cost: U.num(l.cost) }));
            if (!items.length) return this.showToast('أدخل الكميات المستلمة', 'error');
            const res = await this.callApi('receivePO', { id: r.id, items, paymentType: r.paymentType, paid: U.num(r.paid), vat: r.vat, note: r.note });
            if (res && res.success) { this.closeDialog(); this.showToast('تم الاستلام وإنشاء فاتورة المشتريات ' + (res.docNo || res.purchaseId)); }
            else this.showToast((res && res.error) || 'تعذر الاستلام', 'error');
        },
        poPurchases(p) { const ids = p.Purchase_IDs || []; return (this.data.Purchases || []).filter(x => ids.includes(x.ID)); },

        // =================================================================
        // Smart reorder suggestions
        // =================================================================
        get reorderSuggest() {
            const days = Math.max(7, U.num(this.fo('reorder', 'days')) || 60), defLead = U.num(this.fo('reorder', 'lead')) || 7, cover = U.num(this.fo('reorder', 'cover')) || 30;
            const from = U.addDays(U.today(), -days);
            const sold = {}, onOrder = {}, lastBuy = {};
            (this.data.Sales || []).forEach(s => { if (U.toDayKey(s.Date) >= from) this.saleItems(s).forEach(it => { sold[it.code] = (sold[it.code] || 0) + U.num(it.qty); }); });
            (this.data.Returns || []).forEach(r => { if (U.toDayKey(r.Date) >= from) (U.parseJSON(r.Items_JSON, []) || []).forEach(it => { sold[it.code] = (sold[it.code] || 0) - U.num(it.qty); }); });
            (this.data.PurchaseOrders || []).forEach(p => { if (['مسودة', 'مؤكد', 'استلام جزئي'].includes(p.Status)) this.poLines(p).forEach(l => { onOrder[l.code] = (onOrder[l.code] || 0) + Math.max(0, U.num(l.qty) - U.num(l.received)); }); });
            (this.data.Purchases || []).forEach(p => (U.parseJSON(p.Items || p.Items_JSON, []) || []).forEach(it => { lastBuy[it.code] = { sup: p.Supplier_ID, cost: U.num(it.cost), date: p.Date }; }));
            const sups = {}; (this.data.Suppliers || []).forEach(s => { sups[s.ID] = s; });
            return (this.data.Inventory || []).map(i => {
                const code = String(i.Code), rate = Math.max(0, (sold[code] || 0) / days), stock = U.num(i.Stock), min = U.num(i.Min_Stock || 0);
                const lb = lastBuy[code] || null, sup = lb ? sups[lb.sup] : null;
                const lead = sup && U.num(sup.Lead_Days) ? U.num(sup.Lead_Days) : defLead;
                const need = Math.ceil(rate * (lead + cover));
                const target = Math.max(need, min + (rate ? 0 : 1));
                const suggest = Math.max(0, target - stock - (onOrder[code] || 0));
                const daysLeft = rate ? Math.floor(Math.max(0, stock) / rate) : (stock > 0 ? 999 : 0);
                return { Code: code, Product_Name: i.Product_Name, Category: i.Category || 'غير مصنف', Stock: stock, Min_Stock: min, rate: r2(rate * 30), daysLeft, lead, onOrder: onOrder[code] || 0, suggest, supplierId: sup ? sup.ID : '', supplierName: sup ? sup.Name : '', cost: lb ? lb.cost : U.num(i.Cost_Price), urgent: daysLeft <= lead };
            }).filter(x => x.suggest > 0 && (x.rate > 0 || x.Stock <= x.Min_Stock));
        },
        async createPOsFromSuggest(rows) {
            const list = (rows || this.reorderSuggest).filter(r => r.suggest > 0);
            const bySup = {};
            list.forEach(r => { if (r.supplierId) (bySup[r.supplierId] = bySup[r.supplierId] || []).push(r); });
            const noSup = list.filter(r => !r.supplierId).length;
            const groups = Object.keys(bySup);
            if (!groups.length) return this.showToast('لا يوجد مورد سابق لهذه الأصناف: أنشئ أمر الشراء يدوياً', 'warning');
            this.showConfirm('إنشاء ' + groups.length + ' أمر شراء (مسودة) لـ ' + (list.length - noSup) + ' صنف' + (noSup ? ' — ' + noSup + ' صنف بدون مورد سابق سيُترك' : '') + '؟', async () => {
                let n = 0;
                for (const sid of groups) {
                    const res = await this.callApi('savePO', { supplierId: sid, items: bySup[sid].map(r => ({ code: r.Code, name: r.Product_Name, qty: r.suggest, cost: r.cost })), expected: U.addDays(U.today(), bySup[sid][0].lead), note: 'من اقتراحات الشراء' });
                    if (res && res.success) n++;
                }
                this.showToast('تم إنشاء ' + n + ' أمر شراء');
                this.doAction('purchases.orders');
            }, false);
        },
        suggestToPO(r) { this.newPO({ supplierId: r.supplierId, items: [{ code: r.Code, name: r.Product_Name, qty: r.suggest, cost: r.cost }], expected: U.addDays(U.today(), r.lead) }); },

        // =================================================================
        // Product variants
        // =================================================================
        vf: { parent: '', category: '', attrs: [], price: '', cost: '', wholesale: '', prefix: '', minStock: 1, rows: [] },
        openVariants(p) {
            this.vf = {
                parent: p ? (p.Parent || p.Product_Name) : '', category: p ? (p.Category || 'صنف عام') : 'صنف عام',
                attrs: [{ name: 'اللون', values: '' }, { name: 'السعة', values: '' }],
                price: p ? U.num(p.Selling_Price) : '', cost: p ? U.num(p.Cost_Price) : '', wholesale: p ? U.num(p.Wholesale_Price) || '' : '', prefix: p ? String(p.Code) : '', minStock: 1, rows: []
            };
            this.openDialog('variants');
        },
        buildVariants() {
            const f = this.vf;
            const lists = f.attrs.map(a => String(a.values || '').split(/[,،\n]+/).map(x => x.trim()).filter(Boolean)).filter(l => l.length);
            if (!lists.length) { f.rows = []; return; }
            let combos = [[]];
            lists.forEach(l => { combos = combos.flatMap(c => l.map(v => c.concat(v))); });
            const prefix = String(f.prefix || '').trim() || ('V' + Date.now().toString().slice(-5));
            const old = {}; f.rows.forEach(r => { old[r.attrs] = r; });
            f.rows = combos.slice(0, 200).map((c, i) => {
                const attrs = c.join(' / ');
                return old[attrs] || { attrs, code: prefix + '-' + String(i + 1).padStart(2, '0'), price: f.price, cost: f.cost, wholesale: f.wholesale };
            });
        },
        async submitVariants() {
            const f = this.vf;
            if (!f.parent.trim()) return this.showToast('اكتب اسم المنتج الأساسي', 'error');
            if (!f.rows.length) return this.showToast('اكتب قيم الخصائص ثم اضغط توليد', 'error');
            const ok = await this.apiWrite('createVariants', { parent: f.parent, category: f.category, minStock: f.minStock, rows: f.rows }, 'تم إنشاء ' + f.rows.length + ' متغير');
            if (ok) this.closeDialog();
        },
        variantsOf(p) { const parent = p && (p.Parent || p.Product_Name); return parent ? (this.data.Inventory || []).filter(i => i.Parent === parent) : []; },

        // =================================================================
        // Price lists
        // =================================================================
        get priceLists() {
            const out = [{ id: 'retail', name: 'قطاعي' }, { id: 'wholesale', name: 'جملة' }];
            String(this.fo('pricelists', 'lists') || '').split(/[\n,،]+/).map(s => s.trim()).filter(Boolean).forEach(s => {
                const [name, pct] = s.split(':').map(x => x.trim());
                if (name) out.push({ id: 'L:' + name, name, pct: U.num(pct) });
            });
            return out;
        },
        priceListName(id) { const l = this.priceLists.find(x => x.id === id); return l ? l.name : 'قطاعي'; },
        customerPriceList(name) { const c = (this.data.Customers || []).find(x => x.Name === name); return (c && c.Price_List) || ''; },
        itemPrice(item) { return this.feat('pricelists') ? Pricing.listPrice(item, this.pos.priceList, this.priceLists) : U.num(item.Selling_Price); },
        setPriceList(id, silent) {
            if (!this.feat('pricelists')) return;
            this.pos.priceList = id || 'retail';
            this.cart.forEach(l => { const it = this.invByCode(l.code); if (it) { l.price = Pricing.listPrice(it, this.pos.priceList, this.priceLists); l.listPrice = l.price; } });
            if (!silent && this.cart.length) this.showToast('تم تطبيق أسعار «' + this.priceListName(this.pos.priceList) + '» على السلة');
        },
        onCheckoutCustomer() {
            if (!this.feat('pricelists')) return;
            const l = this.customerPriceList(this.checkout.customer);
            if (l && l !== this.pos.priceList) { this.setPriceList(l); this.syncPaid(); }
        },

        // =================================================================
        // Promotions & coupons (the server recomputes both)
        // =================================================================
        get cartPromo() {
            if (!this.feat('promotions') || !this.cart.length) return null;
            return Pricing.promotions(this.cart.map(l => ({ code: l.code, price: U.num(l.price), qty: U.num(l.qty), disc: U.num(l.disc) })), this.data.Promotions || [], code => this.invByCode(code), U.today());
        },
        get activePromotions() { const t = U.today(); return (this.data.Promotions || []).filter(p => Pricing.promoActive(p, t)); },
        /** Invoices that used a promotion and the discount it gave. */
        promoUses(p) {
            if (promoCache.v !== this.dataVersion) {
                const m = {};
                (this.data.Sales || []).forEach(s => {
                    const seen = new Set();
                    this.saleItems(s).forEach(it => { if (it.promo) { const x = m[it.promo] = m[it.promo] || { count: 0, value: 0 }; x.value += U.num(it.promoDisc); if (!seen.has(it.promo)) { x.count++; seen.add(it.promo); } } });
                    if (s.Order_Promo) { const x = m[s.Order_Promo] = m[s.Order_Promo] || { count: 0, value: 0 }; x.value += Math.max(0, U.num(s.Promo_Discount) - U.sum(this.saleItems(s), it => it.promoDisc)); if (!seen.has(s.Order_Promo)) x.count++; }
                });
                promoCache = { v: this.dataVersion, m };
            }
            const x = promoCache.m[p.ID] || { count: 0, value: 0 };
            return { count: x.count, value: r2(x.value) };
        },
        couponState(c) {
            const t = U.today();
            if (c.Active === false || c.Active === 'false') return { text: 'موقوف', cls: 'badge-secondary', off: true };
            if (c.Expiry && c.Expiry < t) return { text: 'منتهي', cls: 'badge-danger', off: true };
            if (U.num(c.Max_Uses) && U.num(c.Used) >= U.num(c.Max_Uses)) return { text: 'استُنفد', cls: 'badge-warning', off: true };
            return { text: 'صالح', cls: 'badge-success', off: false };
        },
        couponTotal(c) { return r2(U.sum((this.data.Sales || []).filter(s => s.Coupon === c.Code), s => s.Coupon_Discount)); },
        promoBadge(p) { const t = U.today(); if (p.Active === false || p.Active === 'false') return { text: 'موقوف', cls: 'badge-secondary' }; if (p.End && p.End < t) return { text: 'منتهي', cls: 'badge-danger' }; if (p.Start && p.Start > t) return { text: 'قادم', cls: 'badge-info' }; return { text: 'سارٍ', cls: 'badge-success' }; },
        promoDesc(p) {
            const tgt = p.Code ? ((this.invByCode(p.Code) || {}).Product_Name || p.Code) : p.Category ? 'تصنيف ' + p.Category : 'كل المنتجات';
            if (p.Type === 'bxgy') return 'اشترِ ' + U.num(p.Min_Qty) + ' واحصل على ' + U.num(p.Free_Qty) + (U.num(p.Pct) >= 100 ? ' مجاناً' : ' بخصم ' + U.num(p.Pct) + '%') + ' — ' + tgt;
            if (p.Type === 'pct') return 'خصم ' + U.num(p.Pct) + '% على ' + tgt + (U.num(p.Min_Qty) > 1 ? ' عند شراء ' + U.num(p.Min_Qty) + ' فأكثر' : '');
            return (U.num(p.Amount) ? 'خصم ' + U.money(p.Amount) : 'خصم ' + U.num(p.Pct) + '%') + ' على الفاتورة من ' + U.money(p.Min_Total);
        },
        openPromotion(p) {
            this.openGForm({
                title: p ? 'العرض: ' + p.Name : 'عرض جديد', icon: 'fa-gift', data: p ? Object.assign({}, p, { Active: p.Active !== false && p.Active !== 'false' }) : { Type: 'bxgy', Min_Qty: 2, Free_Qty: 1, Pct: 50, Active: true, Start: U.today() },
                fields: [
                    { k: 'Name', label: 'اسم العرض', req: true, ph: 'مثال: الثالثة بنصف السعر' },
                    { k: 'Type', label: 'النوع', type: 'select', options: Object.entries(Pricing.PROMO_TYPES) },
                    { k: 'Code', label: 'على صنف (الكود)', list: () => (this.data.Inventory || []).slice(0, 400).map(i => ({ v: i.Code, t: i.Product_Name })), show: d => d.Type !== 'order', help: 'اتركه فارغاً لتطبيقه على تصنيف أو على كل المنتجات' },
                    { k: 'Category', label: 'أو على تصنيف', type: 'select', options: () => [['', '— الكل —']].concat(this.productCategories.map(c => [c, c])), show: d => d.Type !== 'order' && !d.Code },
                    { k: 'Min_Qty', label: d => (d.Type === 'bxgy' ? 'اشترِ (كمية)' : 'أقل كمية'), type: 'number', show: d => d.Type !== 'order' },
                    { k: 'Free_Qty', label: 'واحصل على (كمية)', type: 'number', show: d => d.Type === 'bxgy' },
                    { k: 'Pct', label: d => (d.Type === 'bxgy' ? 'بخصم % (100 = مجاناً)' : 'نسبة الخصم %'), type: 'number' },
                    { k: 'Amount', label: 'أو مبلغ خصم ثابت', type: 'number', show: d => d.Type === 'order' },
                    { k: 'Min_Total', label: 'لفاتورة من', type: 'number', show: d => d.Type === 'order' },
                    { k: 'Start', label: 'من تاريخ', type: 'date' }, { k: 'End', label: 'إلى تاريخ', type: 'date' }, { k: 'Active', label: 'مفعل', type: 'check' }
                ],
                submit: d => this.apiWrite('savePromotion', d, 'تم حفظ العرض')
            });
        },
        openCoupon(c) {
            this.openGForm({
                title: c ? 'الكوبون ' + c.Code : 'كوبون جديد', icon: 'fa-ticket', data: c ? Object.assign({}, c, { Active: c.Active !== false && c.Active !== 'false' }) : { Type: 'pct', Active: true, isNew: true, Code: Math.random().toString(36).slice(2, 8).toUpperCase() },
                fields: [
                    { k: 'Code', label: 'الكود', req: true, ph: 'SALE10', disabled: !!c },
                    { k: 'Type', label: 'نوع الخصم', type: 'select', options: [['pct', 'نسبة %'], ['amount', 'مبلغ ثابت']] },
                    { k: 'Value', label: 'القيمة', type: 'number', req: true },
                    { k: 'Max_Disc', label: 'أقصى خصم (للنسبة)', type: 'number', show: d => d.Type === 'pct' },
                    { k: 'Min_Total', label: 'الحد الأدنى للفاتورة', type: 'number' },
                    { k: 'Max_Uses', label: 'عدد مرات الاستخدام (0 = بلا حد)', type: 'number' },
                    { k: 'Expiry', label: 'ينتهي في', type: 'date' }, { k: 'Active', label: 'مفعل', type: 'check' }, { k: 'Note', label: 'ملاحظة' }
                ],
                submit: d => this.apiWrite('saveCoupon', d, 'تم حفظ الكوبون')
            });
        },
        couponInput: '',
        get cartNet0() { const p = this.cartPromo; return r2(this.cartGross - this.cartLineDisc - U.num(this.checkout.discount) - (p ? p.order : 0)); },
        get couponInfo() {
            const code = String(this.checkout.coupon || '').trim().toUpperCase();
            if (!this.feat('coupons') || !code) return null;
            const c = (this.data.Coupons || []).find(x => String(x.Code).toUpperCase() === code);
            return Object.assign({ code }, Pricing.couponValue(c, this.cartNet0, U.today()));
        },
        get couponDisc() { const i = this.couponInfo; return i && !i.error ? i.value : 0; },
        applyCoupon() {
            const code = this.couponInput.trim().toUpperCase();
            if (!code) return;
            this.checkout.coupon = code;
            const i = this.couponInfo;
            if (i && i.error) { this.showToast(i.error, 'error'); this.checkout.coupon = ''; return; }
            this.couponInput = '';
            this.syncPaid();
            this.showToast('تم تطبيق الكوبون: خصم ' + U.money(this.couponDisc));
        },
        removeCoupon() { this.checkout.coupon = ''; this.syncPaid(); },

        // =================================================================
        // Loyalty points
        // =================================================================
        customerPoints(name) { return r2(U.sum((this.data.Loyalty || []).filter(l => l.Customer === name), l => l.Points)); },
        customerSpent(name) { return U.sum((this.data.Sales || []).filter(s => s.Customer === name), s => s.Total); },
        customerTier(name) { return Pricing.tierOf(this.customerSpent(name), this.fo('loyalty', 'tiers')); },
        get pointsValue() { return U.num(this.fo('loyalty', 'point_value')) || 0; },
        get pointsDisc() {
            if (!this.feat('loyalty') || !U.num(this.checkout.redeemPoints)) return 0;
            return r2(Math.min(Math.floor(U.num(this.checkout.redeemPoints)) * this.pointsValue, Math.max(0, this.cartNet0 - this.couponDisc)));
        },
        get maxRedeem() {
            const name = this.checkout.customer;
            if (!this.feat('loyalty') || !name || name === 'عميل نقدي' || !this.pointsValue) return 0;
            const bal = Math.floor(this.customerPoints(name));
            return Math.max(0, Math.min(bal, Math.floor(Math.max(0, this.cartNet0 - this.couponDisc) / this.pointsValue)));
        },
        get earnPreview() {
            const name = this.checkout.customer;
            if (!this.feat('loyalty') || !name || name === 'عميل نقدي') return 0;
            const t = this.customerTier(name);
            return Pricing.earnPoints(this.cartTotal, this.fo('loyalty', 'earn_per'), t ? t.mult : 1);
        },
        redeemAll() { this.checkout.redeemPoints = this.maxRedeem; this.syncPaid(); },
        get loyaltyBoard() {
            const map = {};
            (this.data.Loyalty || []).forEach(l => { const x = map[l.Customer] = map[l.Customer] || { name: l.Customer, points: 0, earned: 0, redeemed: 0, last: '' }; x.points += U.num(l.Points); if (U.num(l.Points) > 0) x.earned += U.num(l.Points); if (l.Type === 'redeem') x.redeemed -= U.num(l.Points); if (String(l.Date) > x.last) x.last = l.Date; });
            return Object.values(map).map(x => Object.assign(x, { points: r2(x.points), tier: this.customerTier(x.name), value: r2(x.points * this.pointsValue) })).sort((a, b) => b.points - a.points);
        },
        adjustPointsDialog(name) {
            this.openGForm({
                title: 'تسوية نقاط', icon: 'fa-crown', data: { customer: name || '' },
                fields: [{ k: 'customer', label: 'العميل', req: true, list: () => this.customerNames.map(n => ({ v: n })) }, { k: 'points', label: 'النقاط (+ إضافة / − خصم)', type: 'number', req: true }, { k: 'note', label: 'السبب' }],
                submit: d => this.apiWrite('adjustPoints', d, 'تم تسجيل التسوية')
            });
        },

        // =================================================================
        // Installment file: customer & guarantor data, documents, late fees, reminders
        // =================================================================
        openContractInfo(c) {
            this.openGForm({
                title: 'ملف العقد ' + c.ID, icon: 'fa-folder-open', size: 'lg', data: Object.assign({ id: c.ID }, c),
                fields: [
                    { k: 'Phone', label: 'هاتف العميل', type: 'tel' }, { k: 'National_ID', label: 'الرقم القومي للعميل' }, { k: 'Address', label: 'عنوان العميل' }, { k: 'Job', label: 'جهة العمل' },
                    { k: 'Guarantor_Name', label: 'اسم الضامن' }, { k: 'Guarantor_Phone', label: 'هاتف الضامن', type: 'tel' }, { k: 'Guarantor_ID', label: 'الرقم القومي للضامن' }, { k: 'Guarantor_Address', label: 'عنوان الضامن' },
                    { k: 'Notes', label: 'ملاحظات', type: 'textarea' }
                ],
                submit: d => this.apiWrite('updateContractInfo', d, 'تم حفظ ملف العقد')
            });
        },
        att: { ref: '', list: [], loading: false, view: null },
        async loadAttachments(refId) {
            this.att = { ref: refId, list: [], loading: true, view: null };
            const l = await Server.listAttachments(refId);
            if (this.att.ref === refId) this.att = { ref: refId, list: l, loading: false, view: null };
        },
        async uploadAttachment(refType, refId, ev) {
            const files = Array.from((ev.target && ev.target.files) || []);
            ev.target.value = '';
            for (const file of files) {
                if (!/^image\//.test(file.type)) { this.showToast('اختر صورة (بطاقة، إيصال، عقد موقّع...)', 'error'); continue; }
                try {
                    const data = await compressImage(file);
                    await this.apiWrite('addAttachment', { refType, refId, name: file.name, data }, 'تم رفع ' + file.name);
                } catch (e) { this.showToast(e.message || 'تعذر رفع الصورة', 'error'); }
            }
            await this.loadAttachments(refId);
        },
        viewAttachment(a) { this.att.view = a; this.openDialog('attView'); },
        get lateFeeCandidates() { return cached('fees', this.dataVersion + '|' + U.today(), () => this.buildLateFees()); },
        buildLateFees() {
            if (!this.feat('inst_plus')) return { count: 0, total: 0, rows: [] };
            const fee = U.num(this.fo('inst_plus', 'late_fee')), pct = this.fo('inst_plus', 'late_type') === 'pct', grace = Math.max(0, U.num(this.fo('inst_plus', 'grace_days')));
            const today = U.today(), rows = [];
            if (fee <= 0) return { count: 0, total: 0, rows };
            (this.data.Installments || []).forEach(c => {
                let add = 0, n = 0;
                (U.parseJSON(c.Schedule, []) || []).forEach(s => {
                    if (s.penalty || s.status === 'Paid' || s.feeApplied || !s.dueDate || U.addDays(s.dueDate, grace) >= today) return;
                    const f = r2(pct ? (U.num(s.amount) - U.num(s.paidAmount)) * fee / 100 : fee);
                    if (f > 0) { add += f; n++; }
                });
                if (add) rows.push({ id: c.ID, customer: c.Customer, count: n, amount: r2(add) });
            });
            return { count: rows.length, total: r2(U.sum(rows, r => r.amount)), rows };
        },
        applyLateFees(ids) {
            const c = this.lateFeeCandidates;
            if (!c.count) return this.showToast('لا توجد أقساط تستحق غرامة الآن', 'info');
            this.showConfirm('تطبيق غرامات تأخير بقيمة ' + U.money(ids ? U.sum(c.rows.filter(r => ids.includes(r.id)), r => r.amount) : c.total) + ' على ' + (ids ? ids.length : c.count) + ' عقد؟', async () => {
                const res = await this.callApi('applyLateFees', ids ? { ids } : {});
                if (res && res.success) this.showToast('تم تطبيق ' + U.money(res.total) + ' غرامات على ' + res.count + ' عقد'); else this.showToast((res && res.error) || 'تعذر التطبيق', 'error');
            });
        },
        get reminderBoard() { return cached('remind', this.dataVersion + '|' + U.today(), () => this.buildReminders()); },
        buildReminders() {
            const days = Math.max(0, U.num(this.fo('inst_plus', 'remind_days')));
            const limit = U.addDays(U.today(), days), today = U.today();
            const by = new Map();
            this.allInstallmentsList.filter(l => l.status !== 'Paid' && l.dueDate && l.dueDate <= limit).forEach(l => {
                const c = l.contract || {};
                const k = c.ID || l.contractId;
                if (!by.has(k)) by.set(k, { id: k, customer: c.Customer || l.customer, phone: c.Phone || this.customerPhone(c.Customer || l.customer) || '', guarantor: c.Guarantor_Name || '', gphone: c.Guarantor_Phone || '', amount: 0, count: 0, date: l.dueDate, late: false, last: c.Last_Reminder || '', reminders: U.num(c.Reminders) });
                const x = by.get(k);
                x.amount += U.num(l.amount); x.count++;
                if (l.dueDate < x.date) x.date = l.dueDate;
                if (l.dueDate < today) x.late = true;
            });
            return Array.from(by.values()).sort((a, b) => a.date.localeCompare(b.date)).map(x => Object.assign(x, { amount: r2(x.amount), remindedToday: U.toDayKey(x.last) === today, daysLate: x.late ? Math.round((new Date(today) - new Date(x.date)) / 864e5) : 0 }));
        },
        reminderMsg(x) { return this.fillTpl('reminder', { name: x.customer, amount: U.money(x.amount), date: U.date(x.date), count: x.count }); },
        async sendReminder(x, toGuarantor) {
            const phone = toGuarantor ? x.gphone : x.phone;
            if (!phone) return this.showToast('لا يوجد رقم هاتف', 'error');
            window.open(this.waLink(phone, this.reminderMsg(x)), '_blank');
            await this.callApi('markReminded', { id: x.id });
        },

        // =================================================================
        // Repair tracking (public link + QR) and repair warranty
        // =================================================================
        trackUrl(token) { return token ? this.publicBase + 'track.html?t=' + token : ''; },
        async ensureTracking(m) {
            if (m.Track_Token) return m.Track_Token;
            const res = await this.callApi('enableTracking', { id: m.ID });
            if (res && res.success) return res.token;
            this.showToast((res && res.error) || 'تعذر إنشاء رابط التتبع', 'error');
            return '';
        },
        async shareTracking(m) {
            const token = await this.ensureTracking(m);
            if (!token) return;
            const text = 'مرحباً ' + (m.Client_Name || '') + '، يمكنك متابعة حالة جهازك ' + (m.Phone_Type || '') + ' لدى ' + this.shopName + ' من هنا: ' + this.trackUrl(token);
            if (m.Phone_Number) window.open(this.waLink(m.Phone_Number, text), '_blank'); else this.copyText(this.trackUrl(token), 'تم نسخ رابط التتبع');
        },
        warrantyCandidates(phone) {
            if (!this.feat('repair_warranty') || !phone || String(phone).replace(/\D/g, '').length < 6) return [];
            const days = U.num(this.fo('repair_warranty', 'days')) || 30, since = U.addDays(U.today(), -days);
            const p = String(phone).replace(/\D/g, '');
            return (this.data.Maintenance || []).filter(m => String(m.Phone_Number || '').replace(/\D/g, '') === p && /تسليم|Delivered/i.test(m.Status || '') && U.toDayKey(m.Delivered_Date || m.Collected_Date || m.Date) >= since).slice(-5).reverse();
        },

        // =================================================================
        // Banks & cheques
        // =================================================================
        /** Customer debts settled outside the drawer: cheques received (not bounced) and bank transfers. */
        get custSettlements() {
            const key = this.dataVersion + '|' + this.isAdmin + '|' + this.deniedTables.length;
            if (setCache.v === key) return setCache.list;
            const out = [];
            (this.data.Cheques || []).forEach(q => { if (q.Dir === 'in' && q.Customer && !['مرفوض', 'ملغي'].includes(q.Status)) out.push({ Customer: q.Customer, Amount: U.num(q.Amount), Date: q.Date, label: 'شيك رقم ' + q.Number + (q.Status === 'معلق' ? ' (تحت التحصيل)' : '') }); });
            // administrators see each bank receipt; staff devices (no bank data) use the total kept on the customer
            if (this.isAdmin && !this.deniedTables.includes('BankTx')) (this.data.BankTx || []).forEach(t => { if (t.Type === 'customer' && t.Customer) out.push({ Customer: t.Customer, Amount: U.num(t.Amount), Date: t.Date, label: 'تحويل بنكي — ' + t.Bank }); });
            else (this.data.Customers || []).forEach(c => { if (U.num(c.Bank_Paid) > 0) out.push({ Customer: c.Name, Amount: U.num(c.Bank_Paid), Date: '', label: 'تحويلات بنكية' }); });
            setCache = { v: key, list: out };
            return out;
        },
        bankSign(t) { return BANK_IN.includes(t.Type) ? 1 : -1; },
        bankBal(name, onlyRec) { const a = (this.data.BankAccounts || []).find(b => b.Name === name); return r2(U.num(a && a.Opening) + U.sum((this.data.BankTx || []).filter(t => t.Bank === name && (!onlyRec || t.Reconciled)), t => this.bankSign(t) * U.num(t.Amount))); },
        get bankAccounts() { return (this.data.BankAccounts || []).map(b => Object.assign({}, b, { balance: this.bankBal(b.Name), unrec: (this.data.BankTx || []).filter(t => t.Bank === b.Name && !t.Reconciled).length })); },
        bankTxs(name) { return (this.data.BankTx || []).filter(t => t.Bank === name).slice().sort((a, b) => String(b.Date).localeCompare(String(a.Date))); },
        openBankAccount(b) {
            this.openGForm({
                title: b ? 'الحساب البنكي ' + b.Name : 'حساب بنكي جديد', icon: 'fa-building-columns', data: b ? Object.assign({}, b, { Active: b.Active !== false }) : { Active: true, isNew: true },
                fields: [{ k: 'Name', label: 'اسم الحساب', req: true, disabled: !!b, ph: 'مثال: البنك الأهلي — جاري' }, { k: 'Bank', label: 'البنك' }, { k: 'Number', label: 'رقم الحساب' }, { k: 'IBAN', label: 'IBAN' },
                    { k: 'Opening', label: 'الرصيد الافتتاحي', type: 'number', show: () => !b }, { k: 'Active', label: 'نشط', type: 'check' }, { k: 'Notes', label: 'ملاحظات', type: 'textarea' }],
                submit: d => this.apiWrite('saveBankAccount', d, 'تم حفظ الحساب البنكي')
            });
        },
        openBankTx(bank, type) {
            const T = Server.BANK_TYPES;
            this.openGForm({
                title: 'حركة بنكية', icon: 'fa-money-bill-transfer', data: { bank: bank || ((this.bankAccounts[0] || {}).Name || ''), type: type || 'deposit', date: U.today(), method: 'Cash' },
                fields: [
                    { k: 'bank', label: 'الحساب البنكي', type: 'select', req: true, options: () => this.bankAccounts.filter(b => b.Active !== false).map(b => [b.Name, b.Name + ' — ' + U.money(b.balance)]) },
                    { k: 'type', label: 'النوع', type: 'select', options: ['deposit', 'withdraw', 'supplier', 'customer', 'fee', 'interest', 'owner_in', 'owner_out'].map(k => [k, T[k]]) },
                    { k: 'amount', label: 'المبلغ', type: 'number', req: true }, { k: 'date', label: 'التاريخ', type: 'date' },
                    { k: 'method', label: d => (d.type === 'deposit' ? 'من' : 'إلى'), type: 'select', options: [['Cash', 'نقدية الدرج'], ['Wallet', 'محفظة']], show: d => ['deposit', 'withdraw'].includes(d.type) },
                    { k: 'walletName', label: 'المحفظة', type: 'select', options: () => [['', '— اختر —']].concat(this.dynamicWallets.map(w => [w.name, w.name])), show: d => ['deposit', 'withdraw'].includes(d.type) && d.method === 'Wallet' },
                    { k: 'supplierId', label: 'المورد', type: 'select', options: () => [['', '— اختر —']].concat((this.data.Suppliers || []).map(s => [s.ID, s.Name + ' (' + U.money(s.Balance) + ')'])), show: d => d.type === 'supplier' },
                    { k: 'customer', label: 'العميل', list: () => this.customerNames.map(n => ({ v: n })), show: d => d.type === 'customer' },
                    { k: 'note', label: 'البيان' }
                ],
                submit: async d => {
                    const res = await this.callApi('bankTransaction', d);
                    if (res && !res.success && res.balance) return new Promise(r => this.showConfirm(res.error + ' — التسجيل رغم ذلك (رصيد سالب)؟', async () => r(await this.apiWrite('bankTransaction', Object.assign(d, { force: true }), 'تم تسجيل الحركة'))));
                    if (res && res.success) { this.showToast('تم تسجيل الحركة البنكية'); return true; }
                    this.showToast((res && res.error) || 'تعذر التسجيل', 'error'); return false;
                }
            });
        },
        recon: { bank: '', statement: '', date: '', marked: [] },
        openRecon(b) {
            this.recon = { bank: b.Name, statement: b.Last_Statement !== undefined ? b.Last_Statement : '', date: U.today(), marked: (this.data.BankTx || []).filter(t => t.Bank === b.Name && t.Reconciled).map(t => t.ID) };
            this.openDialog('bankRecon');
        },
        get reconInfo() {
            const r = this.recon;
            const a = (this.data.BankAccounts || []).find(b => b.Name === r.bank) || {};
            const rows = this.bankTxs(r.bank);
            const cleared = r2(U.num(a.Opening) + U.sum(rows.filter(t => r.marked.includes(t.ID)), t => this.bankSign(t) * U.num(t.Amount)));
            return { rows, book: this.bankBal(r.bank), cleared, diff: r.statement === '' ? null : r2(U.num(r.statement) - cleared) };
        },
        toggleRecon(id) { const m = this.recon.marked; this.recon.marked = m.includes(id) ? m.filter(x => x !== id) : m.concat(id); },
        async submitRecon() {
            const ok = await this.apiWrite('reconcileBank', { bank: this.recon.bank, ids: this.recon.marked, statement: U.num(this.recon.statement), date: this.recon.date }, 'تم حفظ التسوية البنكية');
            if (ok) this.closeDialog();
        },
        chqBadge(q) { return { text: q.Status === 'محصل' ? 'محصّل' : q.Status === 'مصروف' ? 'تم الصرف' : q.Status, cls: CHQ_BADGES[q.Status] || 'badge-info' }; },
        get chequesDue() {
            const lim = U.addDays(U.today(), U.num(this.fo('banks', 'alert_days')) || 3);
            return (this.data.Cheques || []).filter(q => q.Status === 'معلق' && q.Due_Date <= lim).sort((a, b) => a.Due_Date.localeCompare(b.Due_Date));
        },
        openCheque(dir, q) {
            if (q) { this.chqView = q; return this.openDialog('cheque'); }
            this.openGForm({
                title: 'تسجيل شيك', icon: 'fa-money-check', data: { dir: dir || 'in', due: U.addDays(U.today(), 30) },
                fields: [
                    { k: 'dir', label: 'نوع الشيك', type: 'select', options: [['in', 'وارد من عميل (سداد مديونية)'], ['out', 'صادر لمورد (سداد رصيده)']] },
                    { k: 'customer', label: 'العميل', req: true, list: () => this.customerNames.map(n => ({ v: n })), show: d => d.dir === 'in' },
                    { k: 'supplierId', label: 'المورد', type: 'select', req: true, options: () => [['', '— اختر —']].concat((this.data.Suppliers || []).map(s => [s.ID, s.Name + ' (' + U.money(s.Balance) + ')'])), show: d => d.dir === 'out' },
                    { k: 'bank', label: 'مسحوب على حسابنا', type: 'select', req: true, options: () => [['', '— اختر —']].concat(this.bankAccounts.map(b => [b.Name, b.Name])), show: d => d.dir === 'out' },
                    { k: 'number', label: 'رقم الشيك', req: true }, { k: 'amount', label: 'المبلغ', type: 'number', req: true }, { k: 'due', label: 'تاريخ الاستحقاق', type: 'date', req: true },
                    { k: 'drawee', label: 'بنك الشيك', show: d => d.dir === 'in' }, { k: 'note', label: 'ملاحظة' }
                ],
                submit: d => this.apiWrite('saveCheque', d, 'تم تسجيل الشيك')
            });
        },
        chqView: null,
        empTxBadge(t) { return ({ advance: { text: 'سلفة', cls: 'badge-warning' }, bonus: { text: 'مكافأة', cls: 'badge-success' }, deduction: { text: 'خصم', cls: 'badge-danger' } })[t.Type] || { text: t.Type || '', cls: 'badge-info' }; },
        assetBadge(a) { return a.Status === 'disposed' ? { text: U.num(a.Disposal_Amount) ? 'مُباع' : 'مستبعد', cls: 'badge-secondary' } : U.num(a.book) <= U.num(a.Salvage) + 0.01 ? { text: 'مُهلك بالكامل', cls: 'badge-info' } : { text: 'قيد الاستخدام', cls: 'badge-success' }; },
        chequeAction(q, status) {
            if (status === 'محصل' && q.Dir === 'in') {
                return this.openGForm({
                    title: 'تحصيل الشيك ' + q.Number, icon: 'fa-building-columns', okLabel: 'تحصيل', data: { id: q.ID, status, bank: (this.bankAccounts[0] || {}).Name || '' },
                    fields: [{ k: 'bank', label: 'أودع في الحساب', type: 'select', req: true, options: () => this.bankAccounts.map(b => [b.Name, b.Name]) }],
                    submit: d => this.apiWrite('setChequeStatus', d, 'تم تحصيل الشيك')
                });
            }
            const msg = { 'مصروف': 'تأكيد صرف الشيك ' + q.Number + ' من ' + q.Bank + '؟', 'مرفوض': 'تسجيل رفض الشيك ' + q.Number + '؟ سيعود المبلغ ' + (q.Dir === 'in' ? 'مديونية على العميل' : 'رصيداً للمورد'), 'ملغي': 'إلغاء الشيك ' + q.Number + '؟' }[status];
            this.showConfirm(msg, async () => {
                const note = status !== 'مصروف' ? (window.prompt('ملاحظة (اختياري):') || '') : '';
                await this.apiWrite('setChequeStatus', { id: q.ID, status, note }, 'تم تحديث حالة الشيك');
            }, status !== 'مصروف');
        },

        // =================================================================
        // Budget vs actual
        // =================================================================
        bud: { month: U.today().slice(0, 7), draft: {}, editing: false },
        get budgetMap() { const m = this.cfg('budgets', {}); return m && typeof m === 'object' ? m : {}; },
        get budgetAccounts() { return this.accounts.filter(a => (a.type === 'income' && !a.contra) || (a.type === 'expense' && !['5200', '5210'].includes(a.code))); },
        budgetRowsFor(month) { return cached('bud:' + month, this.dataVersion, () => this.buildBudgetRows(month)); },
        buildBudgetRows(month) {
            const from = month + '-01', to = U.dayKey(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
            const bal = {}; this.balances(from, to, true).forEach(b => { bal[b.code] = b; });
            const plan = this.budgetMap[month] || {};
            return this.budgetAccounts.map(a => {
                const b = bal[a.code] || { debit: 0, credit: 0 };
                const actual = r2(a.type === 'income' ? b.credit - b.debit : b.debit - b.credit);
                const budget = U.num(plan[a.code]);
                return { code: a.code, name: a.name, type: a.type, actual, budget, variance: r2(a.type === 'income' ? actual - budget : budget - actual), pct: budget ? actual / budget * 100 : null };
            }).filter(r => r.budget || r.actual);
        },
        get budgetRows() { return this.budgetRowsFor(this.bud.month); },
        get budgetTotals() {
            const rows = this.budgetRows, inc = rows.filter(r => r.type === 'income'), exp = rows.filter(r => r.type === 'expense');
            const s = (l, k) => r2(U.sum(l, r => r[k]));
            return { incBudget: s(inc, 'budget'), incActual: s(inc, 'actual'), expBudget: s(exp, 'budget'), expActual: s(exp, 'actual'), netBudget: r2(s(inc, 'budget') - s(exp, 'budget')), netActual: r2(s(inc, 'actual') - s(exp, 'actual')) };
        },
        budgetEdit() {
            const plan = this.budgetMap[this.bud.month] || {};
            const d = {}; this.budgetAccounts.forEach(a => { d[a.code] = plan[a.code] !== undefined ? plan[a.code] : ''; });
            this.bud.draft = d; this.bud.editing = true;
        },
        budgetCopyPrev() {
            const d = new Date(this.bud.month + '-01T00:00:00'); d.setMonth(d.getMonth() - 1);
            const prev = this.budgetMap[U.dayKey(d).slice(0, 7)];
            if (!prev) return this.showToast('لا توجد موازنة للشهر السابق', 'warning');
            this.budgetEdit();
            Object.keys(prev).forEach(k => { this.bud.draft[k] = prev[k]; });
        },
        budgetFromActual() {
            const d = new Date(this.bud.month + '-01T00:00:00'); d.setMonth(d.getMonth() - 1);
            const rows = this.budgetRowsFor(U.dayKey(d).slice(0, 7));
            this.budgetEdit();
            rows.forEach(r => { if (r.actual > 0) this.bud.draft[r.code] = Math.ceil(r.actual / 10) * 10; });
        },
        async budgetSave() {
            const plan = {};
            Object.keys(this.bud.draft).forEach(k => { const v = U.num(this.bud.draft[k]); if (v) plan[k] = v; });
            const map = Object.assign({}, this.budgetMap, { [this.bud.month]: plan });
            if (await this.setCfg('budgets', map, 'تم حفظ موازنة ' + this.bud.month)) this.bud.editing = false;
        },
        budgetShift(n) { const d = new Date(this.bud.month + '-01T00:00:00'); d.setMonth(d.getMonth() + n); this.bud.month = U.dayKey(d).slice(0, 7); this.bud.editing = false; },
        get budgetAlerts() {
            if (budCache.v === this.dataVersion) return budCache.alerts;
            const month = U.today().slice(0, 7), lim = U.num(this.fo('budget', 'alert_pct')) || 90;
            const alerts = this.budgetMap[month] ? this.budgetRowsFor(month).filter(r => r.type === 'expense' && r.budget > 0 && r.pct >= lim).map(r => Object.assign({ month }, r)) : [];
            budCache = { v: this.dataVersion, alerts };
            return alerts;
        },

        // =================================================================
        // Fiscal year closing
        // =================================================================
        yc: { year: String(new Date().getFullYear() - 1) },
        get closedYears() { return (this.data.JournalEntries || []).filter(j => j.Closing && !j.Reversed && !j.Reversal_Of).map(j => String(j.Closing)).sort(); },
        get closeYearOptions() {
            const first = this.moves.length ? Number(this.moves[0].day.slice(0, 4)) : new Date().getFullYear() - 1;
            const out = []; for (let y = new Date().getFullYear() - 1; y >= Math.min(first, new Date().getFullYear() - 1); y--) out.push(String(y));
            return out;
        },
        closingPreview(year) { return cached('close:' + year, this.dataVersion, () => this.buildClosing(year)); },
        buildClosing(year) {
            const rows = this.balances('', year + '-12-31').filter(r => (r.type === 'income' || r.type === 'expense') && Math.abs(r.close) > 0.005);
            const lines = rows.map(r => ({ account: r.code, name: r.name, type: r.type, balance: r.close, debit: r.close < 0 ? r2(-r.close) : 0, credit: r.close > 0 ? r2(r.close) : 0 }));
            const d = r2(U.sum(lines, l => l.debit)), c = r2(U.sum(lines, l => l.credit));
            const profit = r2(d - c);
            if (profit > 0) lines.push({ account: '3900', name: this.accountName('3900'), debit: 0, credit: profit });
            else if (profit < 0) lines.push({ account: '3900', name: this.accountName('3900'), debit: -profit, credit: 0 });
            return { lines, profit, income: r2(U.sum(rows.filter(r => r.type === 'income'), r => -r.close)), expense: r2(U.sum(rows.filter(r => r.type === 'expense'), r => r.close)) };
        },
        closeYearNow() {
            const y = this.yc.year, p = this.closingPreview(y);
            if (!p.lines.length) return this.showToast('لا توجد أرصدة إيرادات ومصروفات لسنة ' + y, 'warning');
            this.showConfirm('إقفال السنة المالية ' + y + '؟ سيُرحّل ' + (p.profit >= 0 ? 'صافي ربح ' : 'صافي خسارة ') + U.money(Math.abs(p.profit)) + ' إلى الأرباح المرحلة وتُقفل الفترة حتى ' + y + '-12-31.', async () => {
                await this.apiWrite('closeYear', { year: y, lines: p.lines.map(l => ({ account: l.account, debit: l.debit, credit: l.credit })), lock: true }, 'تم إقفال السنة المالية ' + y);
            });
        },
        reopenYearNow(y) { this.showConfirm('إلغاء إقفال سنة ' + y + '؟ سيُنشأ قيد عكسي ويُفتح القفل المحاسبي لتلك السنة.', () => this.apiWrite('reopenYear', { year: y }, 'تم إلغاء إقفال ' + y)); },

        // =================================================================
        // Fixed assets
        // =================================================================
        get assetsList() { return (this.data.Assets || []).map(a => { const s = this.assetSchedule(a); return Object.assign({}, a, { accumulated: s.accumulated, book: s.book, monthly: s.monthly, months: s.rows.length }); }); },
        assetView: null,
        openAsset(a) {
            if (a) { this.assetView = a; return this.openDialog('asset'); }
            this.openGForm({
                title: 'أصل ثابت جديد', icon: 'fa-building', data: { Date: U.today(), Pay_Method: 'Cash', Life_Months: 36, Salvage: 0 },
                fields: [
                    { k: 'Name', label: 'اسم الأصل', req: true, ph: 'مثال: ثلاجة عرض، لابتوب، ديكور المحل' }, { k: 'Category', label: 'الفئة', list: () => U.uniq((this.data.Assets || []).map(x => x.Category).filter(Boolean)).map(v => ({ v })) },
                    { k: 'Date', label: 'تاريخ الشراء', type: 'date', req: true }, { k: 'Cost', label: 'التكلفة', type: 'number', req: true },
                    { k: 'Life_Months', label: 'العمر الإنتاجي (شهور)', type: 'number', req: true }, { k: 'Salvage', label: 'قيمة الخردة في النهاية', type: 'number' },
                    { k: 'Pay_Method', label: 'الدفع من', type: 'select', options: () => [['Cash', 'نقدية الدرج'], ['Wallet', 'محفظة']].concat(this.feat('banks') ? [['Bank', 'حساب بنكي']] : []).concat([['Credit', 'آجل / قرض'], ['Owner', 'من المالك مباشرة']]) },
                    { k: 'Wallet_Name', label: 'المحفظة', type: 'select', options: () => [['', '— اختر —']].concat(this.dynamicWallets.map(w => [w.name, w.name])), show: d => d.Pay_Method === 'Wallet' },
                    { k: 'Bank', label: 'الحساب البنكي', type: 'select', options: () => [['', '— اختر —']].concat(this.bankAccounts.map(b => [b.Name, b.Name])), show: d => d.Pay_Method === 'Bank' },
                    { k: 'Notes', label: 'ملاحظات', type: 'textarea' }
                ],
                submit: d => this.apiWrite('saveAsset', d, 'تم تسجيل الأصل')
            });
        },
        disposeAssetDialog(a) {
            const s = this.assetSchedule(a);
            this.openGForm({
                title: 'بيع / استبعاد ' + a.Name, icon: 'fa-right-from-bracket', okLabel: 'استبعاد', intro: 'القيمة الدفترية الآن ' + U.money(s.book) + ' (التكلفة ' + U.money(a.Cost) + ' − مجمع الإهلاك ' + U.money(s.accumulated) + ')',
                data: { id: a.ID, date: U.today(), amount: 0, method: 'Cash' },
                fields: [{ k: 'date', label: 'التاريخ', type: 'date', req: true }, { k: 'amount', label: 'مبلغ البيع (0 = استبعاد/تلف)', type: 'number' },
                    { k: 'method', label: 'التحصيل في', type: 'select', options: [['Cash', 'نقدية الدرج'], ['Wallet', 'محفظة']], show: d => U.num(d.amount) > 0 },
                    { k: 'walletName', label: 'المحفظة', type: 'select', options: () => [['', '— اختر —']].concat(this.dynamicWallets.map(w => [w.name, w.name])), show: d => U.num(d.amount) > 0 && d.method === 'Wallet' },
                    { k: 'note', label: 'السبب' }],
                submit: d => this.apiWrite('disposeAsset', d, 'تم استبعاد الأصل')
            });
        }
    };
})();
