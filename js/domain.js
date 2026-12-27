/* =====================================================================
   Business logic of the screens. Writes go through callApi(action, data),
   handled by the embedded server (js/server.js).
   ===================================================================== */
(function () {
    const PAY_LABELS = { Cash: 'كاش', Wallet: 'محفظة', Credit: 'آجل', Installment: 'تقسيط', Mixed: 'متعدد' };
    const PAY_BADGES = { Cash: 'badge-success', Wallet: 'badge-info', Credit: 'badge-danger', Installment: 'badge-warning', Mixed: 'badge-brand' };
    let invIndexCache = { v: -1, map: new Map() };

    window.DomainMixin = {
        PAY_LABELS,
        forms: {},          // drafts for form views: { product: {...}, maintenance: {...}, ... }
        formOrig: {},       // pristine copies to compute "dirty"
        filterDate: { from: U.today(), to: U.today() },
        dashPeriod: 'today',

        // =================================================================
        // Generic form helpers
        // =================================================================
        openForm(form, rec, draft, title) {
            this.forms[form] = draft;
            this.formOrig[form] = U.clone(draft);
            this.pushEntry({ kind: 'form', form, key: rec ? this.recKey(form, rec) : null, title: title || null });
        },
        recKey(form, r) {
            switch (form) {
                case 'product': return r.Code;
                case 'sale': return r.Invoice_ID || r.ID || ('i' + r._i);
                case 'contract': return r.ID;
                case 'supplier': return r.ID || r.Name;
                case 'customer': return r.name;
                case 'wallet': return r.name;
                case 'purchase': return r.Invoice_ID || r.ID || ('i' + r._i);
                default: return r.ID || ('i' + r._i);
            }
        },
        isDirty(form) { return !!form && JSON.stringify(this.forms[form]) !== JSON.stringify(this.formOrig[form]); },
        discardForm(form) { this.forms[form] = U.clone(this.formOrig[form]); },
        formTitle(entry) {
            if (entry.title) return entry.title;
            const rec = this.formRecord(entry);
            const f = this.forms[entry.form] || {};
            switch (entry.form) {
                case 'product': return entry.key ? (rec ? rec.Product_Name : entry.key) : 'جديد';
                case 'sale': return 'فاتورة ' + (rec ? this.saleRef(rec) : entry.key);
                case 'maintenance': return entry.key ? (rec ? (rec.Client_Name || '') + ' - ' + (rec.Phone_Type || '') : entry.key) : 'استلام جديد';
                case 'contract': return entry.key ? 'عقد ' + entry.key : 'عقد جديد';
                case 'customer': return entry.key;
                case 'supplier': return rec ? rec.Name : entry.key;
                case 'wallet': return entry.key;
                case 'purchase': return entry.key ? 'فاتورة مشتريات ' + ((rec && rec.Doc_No) || entry.key) : 'فاتورة مشتريات جديدة';
                default: return this.extFormTitle(entry) || f.title || '';
            }
        },
        formRecord(entry) {
            if (!entry || !entry.key) return null;
            const k = entry.key;
            const byKey = (arr, form) => (arr || []).find(r => this.recKey(form, r) == k);
            switch (entry.form) {
                case 'product': return this.invByCode(k);
                case 'sale': return byKey(this.data.Sales, 'sale') || byKey(this.data.VoidedSales, 'sale');
                case 'maintenance': return byKey(this.data.Maintenance, 'maintenance');
                case 'contract': return (this.data.Installments || []).find(c => c.ID == k);
                case 'customer': return this.customers.find(c => c.name === k);
                case 'supplier': return byKey(this.data.Suppliers, 'supplier');
                case 'wallet': return this.dynamicWallets.find(w => w.name === k);
                case 'purchase': return byKey(this.data.Purchases, 'purchase');
            }
            return this.extFormRecord(entry);
        },
        get cr() { return this.formRecord(this.current); },
        /** After back/forward navigation make sure the draft matches the record shown. */
        syncFormDraft() {
            const e = this.current;
            if (!e || e.kind !== 'form') return;
            const f = this.forms[e.form];
            if (f && f._key === e.key) return;
            const rec = this.formRecord(e);
            if (e.form === 'product') this.forms.product = this._productDraft(rec);
            else if (e.form === 'maintenance' && !e.key) this.forms.maintenance = this._maintenanceDraft();
            else if (e.form === 'contract' && !e.key) this.forms.contract = this._contractDraft();
            else if (e.form === 'purchase' && !e.key) this.forms.purchase = this._purchaseDraft();
            else this.forms[e.form] = { _key: e.key, tab: 'main' };
            this.formOrig[e.form] = U.clone(this.forms[e.form]);
        },

        // =================================================================
        // Inventory
        // =================================================================
        invByCode(code) {
            if (invIndexCache.v !== this.dataVersion) {
                const map = new Map();
                (this.data.Inventory || []).forEach(i => map.set(String(i.Code), i));
                (this.data.Inventory || []).forEach(i => { const b = String(i.Barcode || '').trim(); if (b && !map.has(b)) map.set(b, i); });
                invIndexCache = { v: this.dataVersion, map };
            }
            return invIndexCache.map.get(String(code));
        },
        isShort(item) { return U.num(item.Stock) <= U.num(item.Min_Stock || 1); },
        get shortagesCount() { return (this.data.Inventory || []).filter(i => this.isShort(i)).length; },
        get productCategories() {
            return U.uniq(['صنف عام', 'هاتف جديد', 'هاتف مستعمل', ...(this.data.Inventory || []).map(i => i.Category).filter(Boolean)]);
        },
        /** Next free product code: one past the largest short numeric code (from 1001). */
        nextProductCode() {
            let max = 1000;
            (this.data.Inventory || []).forEach(i => { const c = String(i.Code || ''); if (/^\d{1,7}$/.test(c)) max = Math.max(max, Number(c)); });
            return String(max + 1);
        },
        /** An in-store EAN-13 barcode (prefix 200) made from the code; codes that are not numbers keep the code itself. */
        autoBarcode(code) {
            const c = String(code || '').trim();
            if (!/^\d{1,9}$/.test(c)) return c;
            const b = '200' + c.padStart(9, '0');
            const sum = b.split('').reduce((t, d, i) => t + Number(d) * (i % 2 ? 3 : 1), 0);
            return b + ((10 - (sum % 10)) % 10);
        },
        regenProductCode() { const f = this.forms.product; if (!f || f._editing) return; const auto = !f.Barcode || f.Barcode === this.autoBarcode(f.Code); f.Code = this.nextProductCode(); if (auto) f.Barcode = this.autoBarcode(f.Code); },
        onProductCodeInput() { const f = this.forms.product; if (f && !f._editing && f._autoBarcode) f.Barcode = this.autoBarcode(f.Code); },
        _productDraft(rec, category) {
            const d = rec ? { ...rec } : { Category: category || 'صنف عام', Code: this.nextProductCode(), Product_Name: '', Cost_Price: '', Selling_Price: '', Stock: 1, Min_Stock: 1 };
            if (!rec) { d.Barcode = this.autoBarcode(d.Code); d._autoBarcode = true; } else d.Barcode = rec.Barcode || '';
            d._key = rec ? rec.Code : null;
            d._editing = !!rec;
            const x = rec ? this.productExtra(rec.Code) : null;
            d.Warranty_Months = x ? U.num(x.Warranty_Months) : 0;
            d.Track_Serial = x ? /^(true|1|yes)$/i.test(String(x.Track_Serial)) : false;
            return d;
        },
        openProduct(rec) { this.openForm('product', rec, this._productDraft(rec)); },
        newProduct(category) {
            if (!this.isAdmin) return;
            this.openForm('product', null, this._productDraft(null, category));
        },
        checkExistingProduct() {
            const f = this.forms.product;
            if (!f || f._editing || !f.Code) return;
            const existing = this.invByCode(f.Code);
            if (existing) {
                this.forms.product = this._productDraft(existing);
                this.formOrig.product = U.clone(this.forms.product);
                this.current.key = existing.Code;
                this.showToast('تم جلب بيانات المنتج الموجود مسبقاً للتعديل', 'warning');
            }
        },
        /** A scanned or typed barcode that belongs to a product already in stock opens that product instead. */
        checkExistingBarcode() {
            const f = this.forms.product, bc = String((f && f.Barcode) || '').trim();
            if (!f || !bc) return;
            const other = this.invByCode(bc);
            if (!other || other.Code === f.Code) return;
            if (f._editing) return this.showToast('هذا الباركود مستخدم للمنتج ' + other.Product_Name, 'warning');
            this.forms.product = this._productDraft(other);
            this.formOrig.product = U.clone(this.forms.product);
            this.current.key = other.Code;
            this.showToast('هذا الباركود لمنتج موجود: تم فتحه للتعديل', 'warning');
        },
        async pickProductImage(ev) {
            const file = ev.target.files && ev.target.files[0];
            ev.target.value = '';
            if (!file) return;
            try { this.forms.product.Image = await Look.thumb(file); }
            catch (e) { this.showToast(e.message || 'تعذر قراءة الصورة', 'error'); }
        },
        async saveProduct() {
            const f = this.forms.product;
            if (!f.Code || !f.Product_Name || f.Selling_Price === '' || f.Selling_Price == null) return this.showToast('الكود والاسم وسعر البيع حقول إلزامية', 'error');
            const orig = this.formOrig.product || {};
            const payload = Object.assign({}, f, { isNew: !f._editing });
            if (f._editing) { payload.stockDelta = U.num(f.Stock) - U.num(orig.Stock); delete payload.Stock; }
            const ok = await this.apiWrite('saveProduct', payload, f._editing ? 'تم تحديث بيانات المنتج' : 'تم إضافة المنتج بنجاح', 'فشل في حفظ بيانات المنتج');
            if (ok) { this.formOrig.product = U.clone(f); this.goBack(); }
        },
        productStats(code) {
            let qty = 0, revenue = 0, profit = 0; const lines = [];
            const item = this.invByCode(code);
            (this.data.Sales || []).forEach(s => {
                this.saleItems(s).forEach(it => {
                    if (String(it.code) === String(code)) {
                        qty += U.num(it.qty); revenue += this.saleLineNet(s, it);
                        profit += this.saleLineNet(s, it) - this.lineCost(it) * U.num(it.qty);
                        lines.push({ date: s.Date, qty: it.qty, price: it.price, customer: s.Customer || 'عميل نقدي', user: s.User || s.auditUser || '', sale: s });
                    }
                });
            });
            (this.data.Purchases || []).forEach(p => {
                U.parseJSON(p.Items || p.Items_JSON, []).forEach(it => {
                    if (String(it.code) === String(code)) lines.push({ date: p.Date, qty: it.qty, price: it.cost, purchase: true, customer: this.supplierName(p), user: p.User || '' });
                });
            });
            lines.sort((a, b) => new Date(b.date) - new Date(a.date));
            return { qty, revenue, profit, lines: lines.slice(0, 30) };
        },
        get inventoryValuation() {
            const cats = {};
            (this.data.Inventory || []).forEach(i => {
                const c = i.Category || 'غير مصنف';
                const x = cats[c] = cats[c] || { name: c, count: 0, qty: 0, cost: 0, sale: 0, short: 0 };
                x.count++; x.qty += U.num(i.Stock);
                x.cost += U.num(i.Stock) * U.num(i.Cost_Price); x.sale += U.num(i.Stock) * U.num(i.Selling_Price);
                if (this.isShort(i)) x.short++;
            });
            const rows = Object.values(cats).sort((a, b) => b.cost - a.cost);
            const tot = rows.reduce((t, r) => ({ count: t.count + r.count, qty: t.qty + r.qty, cost: t.cost + r.cost, sale: t.sale + r.sale, short: t.short + r.short }), { count: 0, qty: 0, cost: 0, sale: 0, short: 0 });
            return { rows, tot };
        },

        // =================================================================
        // Sales
        // =================================================================
        saleItems(s) { return U.parseJSON(s && s.Items_JSON, []) || []; },
        salePaid(s) { return U.num(s.Paid !== undefined && s.Paid !== '' ? s.Paid : s.Total); },
        saleDue(s) { return (s.Payment_Type === 'Credit') ? Math.max(0, U.num(s.Total) - this.salePaid(s)) : 0; },
        /** Internal key of an invoice (links returns, contracts, serials). */
        saleKey(s) { return s.Invoice_ID || s.ID || ('#' + (s._i + 1)); },
        /** Number shown to people: the sequential number once the server gave one. */
        saleRef(s) { return s.Doc_No || this.saleKey(s); },
        docRef(r) { return r.Doc_No || r.ID || r.Invoice_ID || ('#' + (r._i + 1)); },
        /** Unit cost of a sold line: the cost saved at the time of sale (older invoices: today's cost). */
        /** Net revenue of a sold line: after its own discount and its share of the invoice discount. */
        saleLineNet(s, it) {
            const own = U.num(it.price) * U.num(it.qty) - U.num(it.disc);
            const invDisc = U.num(s && s.Invoice_Discount);
            if (!invDisc) return own;
            const all = U.sum(this.saleItems(s), x => U.num(x.price) * U.num(x.qty) - U.num(x.disc));
            return all > 0 ? own - invDisc * own / all : own;
        },
        salePayments(s) { return U.parseJSON(s && s.Payments_JSON, []) || []; },
        lineCost(it) { if (it.cost !== undefined && it.cost !== '') return U.num(it.cost); const inv = this.invByCode(it.code); return inv ? U.num(inv.Cost_Price) : 0; },
        payBadge(t) { return { text: PAY_LABELS[t] || t || '—', cls: PAY_BADGES[t] || '' }; },
        get todaySalesInvoices() { const t = U.today(); return (this.data.Sales || []).filter(s => U.toDayKey(s.Date) === t).reverse(); },
        openSale(s) { this.openForm('sale', s, { _key: this.recKey('sale', s), tab: 'lines' }); },
        saleCost(s) {
            return U.sum(this.saleItems(s), it => this.lineCost(it) * U.num(it.qty));
        },
        printPage() { window.print(); },
        voidSale(s) {
            if (!this.isAdmin || !s || s.Voided) return;
            if (this.returnsFor(s).length) return this.showToast('على الفاتورة مرتجعات: استخدم المرتجع بدلاً من الإلغاء', 'error');
            this.showConfirm('إلغاء الفاتورة ' + this.saleRef(s) + '؟ سيُعاد المخزون ويُرد المبلغ من الدرج أو المحفظة، وتبقى الفاتورة في سجل الفواتير الملغاة.', async () => {
                const reason = (window.prompt('سبب الإلغاء (اختياري):') || '').trim();
                const ok = await this.apiWrite('voidSale', { id: this.saleKey(s), reason }, 'تم إلغاء الفاتورة', 'تعذر إلغاء الفاتورة');
                if (ok) this.goBack();
            });
        },

        // =================================================================
        // POS
        // =================================================================
        cart: [],
        pos: { category: 'all', search: '', selected: -1, mode: 'qty', buffer: '', screen: 'products', mobileView: 'products', lastOrder: null, exchangeCredit: 0, priceList: 'retail' },
        checkout: { customer: '', type: 'Cash', paid: '', walletName: '', updateCashOrWallet: true, months: 1, downpaymentType: 'Cash', interestRate: 0, installmentDurationType: 'Monthly', previewInstAmount: 0, discount: 0, payments: [], coupon: '', redeemPoints: 0 },
        openPos(replace = false) { this.pos.screen = 'products'; this._pushNav({ screen: 'pos', app: 'pos', stack: [] }, replace); },
        get posCategories() { return U.uniq((this.data.Inventory || []).map(i => i.Category || 'صنف عام')); },
        get filteredInventoryPOS() {
            const q = U.norm(this.pos.search.trim());
            return (this.data.Inventory || []).filter(item => {
                const matchSearch = !q || U.norm(item.Product_Name).includes(q) || String(item.Code || '').includes(this.pos.search.trim()) || String(item.Barcode || '').includes(this.pos.search.trim());
                const matchCat = this.pos.category === 'all' || (item.Category || 'صنف عام') === this.pos.category;
                return matchSearch && matchCat;
            }).slice(0, 300);
        },
        get cartGross() { return this.cart.reduce((sum, item) => sum + (U.num(item.price) * U.num(item.qty)), 0); },
        /** Line discounts: typed on the line + automatic promotions. */
        get cartLineDisc() { const p = this.cartPromo; return this.cart.reduce((sum, item, i) => sum + U.num(item.disc) + (p && p.lines[i] ? p.lines[i].disc : 0), 0); },
        /** Every discount: lines, invoice, order promotion, coupon and loyalty points. */
        get cartDiscount() { const p = this.cartPromo; return Math.round((this.cartLineDisc + U.num(this.checkout.discount) + (p ? p.order : 0) + this.couponDisc + this.pointsDisc) * 100) / 100; },
        get cartTotal() { return Math.max(0, Math.round((this.cartGross - this.cartDiscount) * 100) / 100); },
        linePromo(l, i) { const p = this.cartPromo; if (!p) return null; const k = i === undefined ? this.cart.indexOf(l) : i; return p.lines[k] && p.lines[k].disc ? p.lines[k] : null; },
        lineTotal(l, i) { const pr = this.linePromo(l, i); return U.num(l.price) * U.num(l.qty) - U.num(l.disc) - (pr ? pr.disc : 0); },
        startEditTotal() {
            this.totalDraft = this.cartTotal;
            this.editTotal = true;
            this.$nextTick(() => { const el = document.querySelector('[data-final-total]'); if (el) { el.focus(); el.select(); } });
        },
        /** Final price typed by the seller: lower → invoice discount; higher (one item) → that item's price. */
        setFinalTotal(v) {
            if (!this.editTotal) return;
            this.editTotal = false;
            if (v === '' || v === null || v === undefined) return;
            const target = Math.round(U.num(v) * 100) / 100, cur = this.cartTotal;
            if (target < 0 || Math.abs(target - cur) < 0.005) return;
            if (target < cur) {
                this.checkout.discount = Math.round((U.num(this.checkout.discount) + cur - target) * 100) / 100;
            } else {
                const extra = target - cur, inv = U.num(this.checkout.discount);
                if (extra <= inv + 0.005) this.checkout.discount = Math.round((inv - extra) * 100) / 100;
                else if (this.cart.length === 1) {
                    const l = this.cart[0];
                    this.checkout.discount = 0;
                    l.price = Math.round((U.num(l.price) + (extra - inv) / Math.max(1, U.num(l.qty))) * 100) / 100;
                } else return this.showToast('لزيادة السعر عدّل سعر الصنف من الطلب', 'warning');
            }
            this.syncPaid();
        },
        setInvDiscountPct(p) { this.checkout.discount = Math.round((this.cartGross - this.cartLineDisc) * p) / 100; this.syncPaid(); },
        syncPaid() {
            const c = this.checkout;
            if (c.type === 'Cash' || c.type === 'Wallet') c.paid = this.cartTotal;
            if (c.type === 'Mixed' && c.payments.length) { const others = U.sum(c.payments.slice(1), p => p.amount); c.payments[0].amount = Math.max(0, Math.round((this.cartTotal - others) * 100) / 100); }
        },
        get mixedPaid() { return U.sum(this.checkout.payments || [], p => p.amount); },
        addMixedWallet() { this.checkout.payments.push({ method: 'Wallet', wallet: '', amount: 0 }); },
        get cartCount() { return this.cart.reduce((s, i) => s + U.num(i.qty), 0); },
        addToCart(item) {
            const avail = this.availableQty(item);
            const inCart = U.sum(this.cart.filter(c => c.code === item.Code), c => c.qty);
            // selling below zero: allowed by the setting, or for an administrator (who confirms at checkout)
            const negOk = this.isAdmin || [true, 'true', 1, '1'].includes(this.cfg('allow_negative_stock', false));
            if (avail <= 0 && !negOk) {
                const msg = U.num(item.Stock) > 0 ? 'المنتج غير متوفر في فرع ' + this.currentStore : 'هذا المنتج غير متوفر حالياً بالمخزون';
                return this.showConfirm(msg + ' — تسجيله في النواقص كطلب عميل؟', () => this.newShortage({ item: item.Product_Name, code: item.Code }), false);
            }
            if (inCart >= avail && !negOk) return this.showToast('الكمية المطلوبة تتجاوز المخزون المتاح', 'warning');
            if (inCart >= avail) this.showToast('تنبيه: الكمية تتجاوز المخزون المتاح (' + Math.max(0, avail) + ')', 'warning');
            const tracked = this.isTracked(item);
            const idx = tracked ? -1 : this.cart.findIndex(c => c.code === item.Code);
            if (idx >= 0) {
                this.cart[idx].qty++;
                this.pos.selected = idx;
            } else {
                const price = this.itemPrice(item);
                const line = { code: item.Code, name: item.Product_Name, price, listPrice: price, qty: 1, max: avail };
                if (tracked) { line.tracked = true; line.serial = ''; line.warrantyMonths = this.warrantyMonths(item.Code); }
                this.cart.push(line);
                this.pos.selected = this.cart.length - 1;
                if (tracked) this.$nextTick(() => this.openSerialPicker(this.cart.length - 1));
            }
            this.pos.buffer = '';
        },
        posScan(code) {
            const item = this.invByCode(code);
            if (item) this.addToCart(item); else { this.pos.search = code; this.showToast('لم يتم العثور على منتج بهذا الكود', 'warning'); }
        },
        posSearchEnter() {
            const s = this.pos.search.trim(); if (!s) return;
            const exact = this.invByCode(s);
            if (exact) { this.addToCart(exact); this.pos.search = ''; }
            else if (this.filteredInventoryPOS.length === 1) { this.addToCart(this.filteredInventoryPOS[0]); this.pos.search = ''; }
        },
        selectLine(i) { this.pos.selected = i; this.pos.buffer = ''; },
        setNumMode(m) { this.pos.mode = m; this.pos.buffer = ''; },
        numpad(key) {
            const line = this.cart[this.pos.selected];
            if (!line) return;
            if (key === 'back') {
                if (!this.pos.buffer) {
                    if (this.pos.mode === 'qty') { this.cart.splice(this.pos.selected, 1); this.pos.selected = Math.min(this.pos.selected, this.cart.length - 1); return; }
                    this.pos.buffer = String(this.pos.mode === 'disc' ? U.num(line.disc) : line.price);
                }
                this.pos.buffer = this.pos.buffer.slice(0, -1);
            } else if (key === '+/-') {
                return;
            } else {
                if (key === '.' && this.pos.buffer.includes('.')) return;
                this.pos.buffer += key;
            }
            const v = this.pos.buffer === '' ? 0 : Number(this.pos.buffer);
            if (this.pos.mode === 'qty') {
                if (line.tracked && v > 1) { this.pos.buffer = '1'; line.qty = 1; return this.showToast('الأجهزة ذات الرقم التسلسلي تُضاف كل جهاز في سطر', 'warning'); }
                if (v > U.num(line.max) && !(this.isAdmin || [true, 'true', 1, '1'].includes(this.cfg('allow_negative_stock', false)))) { this.showToast('الكمية تتجاوز المخزون المتاح (' + line.max + ')', 'warning'); this.pos.buffer = String(line.max); line.qty = U.num(line.max); return; }
                line.qty = v;
            } else if (this.pos.mode === 'disc') {
                const max = U.num(line.price) * U.num(line.qty);
                if (v > max) { this.pos.buffer = String(max); line.disc = max; return this.showToast('الخصم لا يتجاوز قيمة السطر', 'warning'); }
                line.disc = v;
            } else line.price = v;
        },
        removeLine(i) { this.cart.splice(i, 1); this.pos.selected = Math.min(this.pos.selected, this.cart.length - 1); },
        clearCart() { if (this.cart.length) this.showConfirm('إلغاء الطلب الحالي وتفريغ السلة؟', () => { this.cart = []; this.pos.selected = -1; this.pos.exchangeCredit = 0; this.checkout.discount = 0; }); },
        openCheckoutModal() {
            this.cart = this.cart.filter(l => U.num(l.qty) > 0);
            if (!this.cart.length) return;
            this.payMore = false; this.editTotal = false;
            this.checkout = { customer: this.checkout.customer || '', type: 'Cash', paid: 0, walletName: '', updateCashOrWallet: true, months: 1, downpaymentType: 'Cash', interestRate: 0, installmentDurationType: 'Monthly', previewInstAmount: 0, discount: 0, payments: [], coupon: '', redeemPoints: 0 };
            this.couponInput = '';
            this.onCheckoutCustomer();
            this.checkout.paid = this.cartTotal;
            this.pos.screen = 'payment';
        },
        setPayType(t) {
            this.checkout.type = t;
            if (t === 'Cash' || t === 'Wallet') this.checkout.paid = this.cartTotal;
            if (t === 'Mixed') this.checkout.payments = [{ method: 'Cash', amount: this.cartTotal }, { method: 'Wallet', wallet: '', amount: 0 }];
            if (t === 'Credit' || t === 'Installment') this.checkout.paid = 0;
            this.checkout.previewInstAmount = 0;
        },
        get customerNames() {
            return U.uniq([
                ...(this.data.Customers || []).map(c => c.Name || c.Customer_Name || c.Customer).filter(Boolean),
                ...(this.data.Sales || []).map(s => s.Customer),
                ...(this.data.Installments || []).map(i => i.Customer)
            ].filter(c => c && c !== 'عميل نقدي'));
        },
        get instPreview() {
            const principal = this.cartTotal - U.num(this.checkout.paid);
            const total = principal * (1 + U.num(this.checkout.interestRate) / 100);
            const n = Math.max(1, U.num(this.checkout.months));
            return { principal, total, each: total / n };
        },
        previewInstallment() {
            if (this.instPreview.principal <= 0) return this.showToast('مبلغ التقسيط يجب أن يكون أكبر من الصفر', 'error');
            this.checkout.previewInstAmount = this.instPreview.each;
        },
        async confirmSale() {
            if (this.cart.length === 0) return;
            const c = this.checkout;
            if ((c.type === 'Installment' || c.type === 'Credit') && !c.customer) return this.showToast('اسم العميل إلزامي في حالة البيع الآجل أو التقسيط', 'error');
            if ((c.type === 'Wallet' || (c.type === 'Installment' && U.num(c.paid) > 0 && c.downpaymentType === 'Wallet')) && !c.walletName) return this.showToast('يرجى تحديد المحفظة الإلكترونية المستلمة', 'error');
            if (c.type === 'Mixed') {
                c.payments = c.payments.filter(p => U.num(p.amount) > 0);
                if (c.payments.some(p => p.method === 'Wallet' && !p.wallet)) return this.showToast('حدد المحفظة لكل دفعة محفظة', 'error');
                if (Math.abs(this.mixedPaid - this.cartTotal) > 0.009) return this.showToast('مجموع الدفعات ' + U.money(this.mixedPaid) + ' لا يساوي الإجمالي ' + U.money(this.cartTotal), 'error');
            }
            const missing = this.cart.find(l => l.tracked && !l.serial);
            if (missing) return this.showToast('أدخل رقم IMEI / السيريال للجهاز: ' + missing.name, 'error');
            if (c.type === 'Installment') c.previewInstAmount = this.instPreview.each;
            if ((c.type === 'Credit' || c.type === 'Installment') && !this._creditOk) {
                const limit = this.creditLimit(c.customer);
                const cust = this.customers.find(x => x.name === c.customer);
                const newDebt = (cust ? cust.debt : 0) + (this.cartTotal - U.num(c.paid));
                if (limit > 0 && newDebt > limit) {
                    const msg = 'مديونية العميل ستصبح ' + U.money(newDebt) + ' وتتجاوز حد الائتمان ' + U.money(limit);
                    if (!this.isAdmin && this.feat('approvals') && this.fo('approvals', 'credit_limit')) {
                        if (!(await this.approveHere('تجاوز حد ائتمان ' + c.customer + ': ' + msg))) return;
                        this._creditOk = true;
                        return this.confirmSale().finally(() => { this._creditOk = false; });
                    }
                    if (!this.isAdmin) return this.showToast(msg + ' — يلزم موافقة المدير', 'error');
                    return this.showConfirm(msg + '. اعتماد البيع رغم ذلك؟', () => { this._creditOk = true; this.confirmSale().finally(() => { this._creditOk = false; }); });
                }
            }
            if (U.num(c.redeemPoints) > 0 && U.num(c.redeemPoints) > this.maxRedeem) return this.showToast('أقصى نقاط يمكن استبدالها ' + this.maxRedeem, 'error');
            const promo = this.cartPromo;
            const payload = {
                items: this.cart.map((l, i) => {
                    const o = { code: l.code, name: l.name, price: l.price, qty: l.qty, max: l.max, disc: U.num(l.disc) };
                    if (l.tracked) { o.serial = l.serial; o.warrantyMonths = l.warrantyMonths; }
                    if (promo && promo.lines[i] && promo.lines[i].disc) { o.promoDisc = promo.lines[i].disc; o.promo = promo.lines[i].promo; }
                    if (l.listPrice !== undefined) o.listPrice = l.listPrice;
                    return o;
                }),
                total: this.cartTotal, override: !!this._stockOk,
                checkoutDetails: Object.assign({}, c, { promoOrder: promo ? promo.order : 0, couponDisc: this.couponDisc, redeemPoints: this.pointsDisc ? Math.floor(U.num(c.redeemPoints)) : 0, coupon: this.couponDisc ? c.coupon : '', priceList: this.feat('pricelists') && this.pos.priceList !== 'retail' ? this.pos.priceList : '' })
            };
            const res = await this.callApi('processSale', payload);
            if (res && !res.success && res.stock && this.isAdmin && !this._stockOk) {
                return this.showConfirm(res.error + '. البيع رغم ذلك (يصبح الرصيد بالسالب)؟', () => { this._stockOk = true; this.confirmSale().finally(() => { this._stockOk = false; }); });
            }
            if (res && res.success) {
                this.pos.lastOrder = { lines: this.cart.map((l, i) => Object.assign(U.clone(l), { promoDisc: (this.linePromo(l, i) || {}).disc || 0, promoName: (this.linePromo(l, i) || {}).name || '' })), total: this.cartTotal, discount: this.cartDiscount, checkout: U.clone(c), date: new Date().toISOString(), ref: res.docNo || res.invoiceId || res.id || '', offline: !!res.queued, exchangeCredit: U.num(this.pos.exchangeCredit), earned: U.num(res.earned), approved: res.approved || '', coupon: this.couponDisc ? { code: c.coupon, value: this.couponDisc } : null, points: this.pointsDisc ? { n: Math.floor(U.num(c.redeemPoints)), value: this.pointsDisc } : null, orderPromo: promo && promo.order ? { name: promo.orderName, value: promo.order } : null, priceList: this.feat('pricelists') && this.pos.priceList !== 'retail' ? this.priceListName(this.pos.priceList) : '' };
                this.cart = []; this.pos.selected = -1; this.pos.exchangeCredit = 0;
                this.checkout.customer = ''; this.checkout.discount = 0; this.checkout.payments = []; this.checkout.coupon = ''; this.checkout.redeemPoints = 0;
                if (this.pos.priceList !== 'retail') this.pos.priceList = 'retail';
                this.pos.screen = 'receipt';
                this.broadcastDisplay();
                { this.showToast('تم اعتماد الفاتورة بنجاح'); this.fetchData(); }
            } else this.showToast((res && res.error) || 'حدث خطأ غير متوقع أثناء إتمام العملية', 'error');
        },
        newOrder() { this.pos.screen = 'products'; this.pos.mobileView = 'products'; this.pos.lastOrder = null; },

        // =================================================================
        // Maintenance
        // =================================================================
        _maintenanceDraft() { return { _key: null, Client_Name: '', Phone_Number: '', Phone_Type: '', Issue: '', Expected_Cost: '', Warranty_Of: '' }; },
        openMaintenance(r) { this.openForm('maintenance', r, { _key: this.recKey('maintenance', r) }); },
        newMaintenance() { this.openForm('maintenance', null, this._maintenanceDraft()); },
        maintStatus(r) { return r.Status || r.status || 'تم الاستلام'; },
        maintBadge(r) {
            const s = this.maintStatus(r);
            const cls = this.isDeliveredStatus(s) ? 'badge-success' : /جاهز|Ready/i.test(s) ? 'badge-info' : /إصلاح|جاري|Progress/i.test(s) ? 'badge-warning' : /ملغ|رفض|Cancel/i.test(s) ? 'badge-danger' : 'badge-brand';
            return { text: s, cls };
        },
        async saveNewMaintenance() {
            const f = this.forms.maintenance;
            if (!f.Client_Name || !f.Phone_Type || !f.Issue) return this.showToast('اسم العميل والموديل ووصف العطل حقول إلزامية', 'error');
            const res = await this.callApi('saveMaintenance', f);
            if (!(res && res.success)) return this.showToast((res && res.error) || 'خطأ أثناء الحفظ', 'error');
            this.showToast(f.Warranty_Of ? 'تم استلام الجهاز بضمان الإصلاح' : 'تم استلام الجهاز بنجاح وفتح كارت صيانة');
            this.formOrig.maintenance = U.clone(f); this.goBack();
            // repair tracking: offer to send the customer the public status link
            if (res.token && f.Phone_Number) setTimeout(() => this.showConfirm('إرسال رابط متابعة حالة الجهاز للعميل على واتساب؟', () => this.shareTracking({ ID: res.id, Track_Token: res.token, Client_Name: f.Client_Name, Phone_Type: f.Phone_Type, Phone_Number: f.Phone_Number }), false), 450);
        },

        // =================================================================
        // Expenses / cash drawer
        // =================================================================
        expenseForm: { description: '', amount: '', paymentMethod: 'Cash', walletName: '', account: '5100' },
        cashForm: { value: '' },
        openAddExpenseModal(account) { this.expenseForm = { description: '', amount: '', paymentMethod: 'Cash', walletName: '', account: account || '5100' }; this.openDialog('expense'); },
        get expenseAccounts() { return this.accounts.filter(a => a.type === 'expense' && !a.control && a.active !== false); },
        async submitExpense() {
            const f = this.expenseForm;
            if (!f.description || !f.amount) return this.showToast('أدخل البيان والمبلغ', 'error');
            if (f.paymentMethod === 'Wallet' && !f.walletName) return this.showToast('يرجى اختيار المحفظة المراد الخصم منها', 'error');
            const res = await this.callApi('addExpense', f);
            if (res && res.success) {
                this.closeDialog();
                { this.showToast('تم تسجيل المصروف بنجاح'); this.fetchData(); }
            } else this.showToast((res && res.error) || 'حدث خطأ في التسجيل', 'error');
        },
        expDesc(e) { return e.Description || e.description || e.Item || e.Notes || e.Name || '—'; },
        expMethod(e) { return e.Payment_Method || e.paymentMethod || e.Method || 'Cash'; },
        openCashAdjust() { this.cashForm = { value: this.shopCash }; this.openDialog('cash'); },
        async updateShopCash() {
            const v = this.cashForm.value;
            if (v === '' || isNaN(v)) return this.showToast('أدخل رقماً صحيحاً', 'error');
            const res = await this.callApi('updateSettings', { key: 'Shop_Cash', value: Number(v) });
            if (res && res.success) {
                this.shopCash = Number(v);
                this.closeDialog();
                this.showToast('تم تسوية رصيد الدرج بنجاح');
            } else this.showToast((res && res.error) || 'تعذر تحديث الرصيد', 'error');
        },

        // =================================================================
        // Installments
        // =================================================================
        payInstForm: { amount: '', method: 'Cash', walletName: '' },
        activeInstDetails: {},
        penaltyForm: { amount: '' },
        generateInstallmentSchedule(contract) {
            const t = U.today();
            return (U.parseJSON(contract && contract.Schedule, []) || []).map((s, i) => ({ ...s, index: i + 1, isLate: s.status !== 'Paid' && s.dueDate < t, isToday: s.status !== 'Paid' && s.dueDate === t }));
        },
        hasLateInstallment(contract) { return this.generateInstallmentSchedule(contract).some(s => s.isLate); },
        contractRemaining(c) { return U.num(c.Total) - U.num(c.Paid); },
        contractState(c) {
            if (this.contractRemaining(c) <= 0) return { text: 'مسدد', cls: 'badge-success', key: 'done' };
            if (this.hasLateInstallment(c)) return { text: 'متأخر', cls: 'badge-danger', key: 'late' };
            return { text: 'جاري', cls: 'badge-info', key: 'running' };
        },
        nextDue(c) { return this.generateInstallmentSchedule(c).find(s => s.status !== 'Paid') || null; },
        customerPhone(name) {
            const c = (this.data.Customers || []).find(x => (x.Name || x.Customer_Name || x.Customer) === name && (x.Phone || x.Phone_Number));
            if (c) return c.Phone || c.Phone_Number;
            const i = (this.data.Installments || []).find(x => x.Customer === name && x.Phone);
            if (i) return i.Phone;
            const s = (this.data.Sales || []).find(x => x.Customer === name && (x.Phone || x.Customer_Phone));
            return s ? (s.Phone || s.Customer_Phone) : '';
        },
        get allInstallmentsList() {
            const list = [];
            (this.data.Installments || []).forEach(contract => {
                const sched = this.generateInstallmentSchedule(contract);
                const phone = contract.Phone || this.customerPhone(contract.Customer);
                sched.forEach(s => list.push({
                    _k: contract.ID + '-' + s.index,
                    contractId: contract.ID, contract,
                    customer: contract.Customer, phone: phone || '',
                    invoiceId: contract.Invoice_ID || contract.ID,
                    dueDate: s.dueDate, amount: U.num(s.amount), status: s.status,
                    isLate: s.isLate, isToday: s.isToday,
                    schedIndex: s.index, totalCount: sched.length
                }));
            });
            return list;
        },
        instLineState(l) {
            if (l.status === 'Paid') return { text: 'مدفوع', cls: 'badge-success' };
            if (l.isLate) return { text: 'متأخر', cls: 'badge-danger' };
            if (l.isToday) return { text: 'مستحق اليوم', cls: 'badge-warning' };
            return { text: 'قادم', cls: 'badge-info' };
        },
        get dueTodayCount() { return this.allInstallmentsList.filter(i => i.isToday || i.isLate).length; },
        getRemainingInstallmentsTotal() { return U.sum(this.data.Installments || [], c => this.contractRemaining(c)); },
        openContract(c) { this.openForm('contract', c, { _key: c.ID, tab: 'schedule' }); },
        openCollect(contract, amount) {
            this.activeInstDetails = contract;
            const next = this.nextDue(contract);
            this.payInstForm = { amount: amount != null ? amount : (next ? next.amount : ''), method: 'Cash', walletName: '' };
            this.openDialog('payInst');
        },
        async payInstallment() {
            const f = this.payInstForm;
            if (!f.amount) return this.showToast('أدخل مبلغ الدفعة', 'error');
            if (f.method === 'Wallet' && !f.walletName) return this.showToast('اختر المحفظة المستلمة', 'error');
            const res = await this.callApi('payInstallment', { id: this.activeInstDetails.ID, ...f });
            if (res && res.success) {
                this.closeDialog();
                { this.showToast('تم سداد الدفعة بنجاح'); this.fetchData(); }
            } else this.showToast((res && res.error) || 'خطأ في تسجيل الدفعة', 'error');
        },
        openPenalty(contract) { this.activeInstDetails = contract; this.penaltyForm = { amount: '' }; this.openDialog('penalty'); },
        async addPenalty() {
            const a = this.penaltyForm.amount;
            if (!a || isNaN(a)) return this.showToast('أدخل مبلغ الغرامة', 'error');
            const res = await this.callApi('addInstallmentPenalty', { id: this.activeInstDetails.ID, amount: a });
            if (res && res.success) {
                this.closeDialog();
                { this.showToast('تمت إضافة غرامة التأخير بنجاح'); this.fetchData(); }
            } else this.showToast((res && res.error) || 'تعذر إضافة الغرامة', 'error');
        },
        _contractDraft() { return { _key: null, customer: '', invoiceId: '', total: '', deposit: '', months: 1, startDate: U.today() }; },
        newContract() { this.openForm('contract', null, this._contractDraft()); },
        get contractSchedulePreview() {
            const f = this.forms.contract; if (!f || f._key) return [];
            const n = Math.max(1, Math.min(120, U.num(f.months)));
            const each = (U.num(f.total) - U.num(f.deposit)) / n;
            return Array.from({ length: n }).map((_, i) => {
                const d = new Date((f.startDate || U.today()) + 'T00:00:00'); d.setMonth(d.getMonth() + i);
                return { dueDate: U.dayKey(d), amount: each, status: 'Pending' };
            });
        },
        async saveNewContract() {
            const f = this.forms.contract;
            if (!f.customer || !f.total) return this.showToast('أكمل البيانات الإلزامية', 'error');
            if (U.num(f.total) - U.num(f.deposit) <= 0) return this.showToast('المتبقي للتقسيط يجب أن يكون أكبر من صفر', 'error');
            const payload = { ...f, schedule: JSON.stringify(this.contractSchedulePreview) };
            const ok = await this.apiWrite('saveNewInstallmentContract', payload, 'تم إنشاء عقد التقسيط بنجاح', 'حدث خطأ أثناء حفظ العقد');
            if (ok) { this.formOrig.contract = U.clone(f); this.goBack(); }
        },

        // =================================================================
        // Customers (CRM)
        // =================================================================
        get customers() {
            const map = new Map();
            const get = (name) => {
                if (!map.has(name)) map.set(name, { name, phone: '', total: 0, paid: 0, debt: 0, invoices: 0, contracts: 0, lastDate: '', firstDate: '' });
                return map.get(name);
            };
            (this.data.Customers || []).forEach(c => { const n = c.Name || c.Customer_Name || c.Customer; if (n) { const x = get(n); x.phone = c.Phone || c.Phone_Number || x.phone; } });
            (this.data.Sales || []).forEach(s => {
                if (!s.Customer || s.Customer === 'عميل نقدي') return;
                const x = get(s.Customer);
                x.total += U.num(s.Total); x.paid += this.salePaid(s); x.debt += this.saleDue(s); x.invoices++;
                const k = U.toDayKey(s.Date);
                if (k && (!x.lastDate || k > x.lastDate)) x.lastDate = k;
                if (k && (!x.firstDate || k < x.firstDate)) x.firstDate = k;
                if (!x.phone && (s.Phone || s.Customer_Phone)) x.phone = s.Phone || s.Customer_Phone;
            });
            (this.data.Installments || []).forEach(i => {
                if (!i.Customer) return;
                const x = get(i.Customer);
                x.total += U.num(i.Total); x.paid += U.num(i.Paid); x.debt += this.contractRemaining(i); x.contracts++;
                if (!x.phone && i.Phone) x.phone = i.Phone;
            });
            (this.data.Maintenance || []).forEach(m => {
                if (!m.Collected || !m.Client_Name || !m.Payments_JSON) return;
                const due = U.num(m.Due), atDelivery = U.num(m.Paid_Amount) - U.num(m.Deposit) - U.num(m.Collected_Now);
                if (atDelivery <= 0.005) return;
                const x = get(m.Client_Name);
                x.total += atDelivery; x.paid += atDelivery - due; x.debt += due;
                if (!x.phone && m.Phone_Number) x.phone = m.Phone_Number;
            });
            (this.data.Returns || []).forEach(r => {
                if (!r.Customer || r.Customer === 'عميل نقدي' || !map.has(r.Customer)) return;
                const x = map.get(r.Customer);
                x.total -= U.num(r.Total);
                if (r.Refund_Method === 'Debt') x.debt = Math.max(0, x.debt - U.num(r.Total));
            });
            (this.data.CustPayments || []).concat(this.custSettlements).forEach(p => { if (map.has(p.Customer)) { const x = map.get(p.Customer); x.paid += U.num(p.Amount); x.debt = Math.max(0, x.debt - U.num(p.Amount)); } });
            map.forEach(x => { x.limit = this.creditLimit(x.name); x.overLimit = x.limit > 0 && x.debt > x.limit; });
            return Array.from(map.values());
        },
        get totalCustomerDebt() { return U.sum(this.customers, c => c.debt); },
        openCustomer(c) { this.openForm('customer', c, { _key: c.name, tab: 'sales' }); },
        getCustomerHistory(name) { return (this.data.Sales || []).filter(s => s.Customer === name).reverse(); },
        getCustomerInstallments(name) { return (this.data.Installments || []).filter(i => i.Customer === name).reverse(); },

        // =================================================================
        // Purchases & suppliers
        // =================================================================
        supplierName(p) {
            if (p.Supplier_Name) return p.Supplier_Name;
            const s = (this.data.Suppliers || []).find(x => x.ID == p.Supplier_ID);
            return s ? s.Name : (p.Supplier_ID || '—');
        },
        supplierPurchases(sup) { return (this.data.Purchases || []).filter(p => p.Supplier_ID == sup.ID || p.Supplier_Name == sup.Name).reverse(); },
        supplierLedger(sup) {
            if (!sup) return [];
            const tx = [];
            (this.data.Purchases || []).filter(p => p.Supplier_ID == sup.ID || p.Supplier_Name == sup.Name).forEach(p => {
                const debtAdded = U.num(p.Total) - U.num(p.Paid !== undefined && p.Paid !== '' ? p.Paid : p.Total);
                if (p.Payment_Type === 'Credit' || debtAdded > 0) tx.push({ date: p.Date, type: 'فاتورة مشتريات آجل', ref: p.Doc_No || p.Invoice_ID || p.ID, amount: debtAdded, isDebt: true });
            });
            (this.data.SupplierPayments || []).filter(pay => pay.Supplier_ID == sup.ID || pay.Supplier_Name == sup.Name).forEach(pay => {
                tx.push({ date: pay.Date, type: 'سداد دفعة نقدية', ref: pay.ID, amount: U.num(pay.Amount), isDebt: false });
            });
            (this.data.PurchaseReturns || []).filter(r => r.Refund_Method !== 'Cash' && (r.Supplier_ID == sup.ID || r.Supplier_Name == sup.Name)).forEach(r => {
                tx.push({ date: r.Date, type: 'مرتجع مشتريات', ref: r.Doc_No || r.ID, amount: U.num(r.Total), isDebt: false });
            });
            tx.sort((a, b) => new Date(a.date) - new Date(b.date));
            let bal = 0; tx.forEach(t => { bal += t.isDebt ? t.amount : -t.amount; t.balance = bal; });
            return tx.reverse();
        },
        openSupplier(s) { this.openForm('supplier', s, { _key: this.recKey('supplier', s), tab: 'ledger' }); },
        openPurchase(p) { this.openForm('purchase', p, { _key: this.recKey('purchase', p) }); },
        _purchaseDraft(supplierId) { return { _key: null, supplierId: supplierId || '', date: U.today(), items: [], paymentType: 'Cash', paidAmount: 0, note: '', search: '', vat: true }; },
        newPurchase(supplierId) { this.openForm('purchase', null, this._purchaseDraft(supplierId)); },
        get purFiltered() {
            const f = this.forms.purchase; if (!f || !f.search) return [];
            const t = U.norm(f.search);
            return (this.data.Inventory || []).filter(i => U.norm(i.Product_Name).includes(t) || String(i.Code || '').includes(f.search)).slice(0, 8);
        },
        get purSubtotal() { const f = this.forms.purchase; return f ? U.sum(f.items, i => U.num(i.cost) * U.num(i.qty)) : 0; },
        get purVat() { const f = this.forms.purchase; return f && f.vat !== false && this.vatRate ? Math.round(this.purSubtotal * this.vatRate) / 100 : 0; },
        get purTotal() { return Math.round((this.purSubtotal + this.purVat) * 100) / 100; },
        get purRemaining() { const f = this.forms.purchase; return !f || f.paymentType === 'Cash' ? 0 : Math.max(0, this.purTotal - U.num(f.paidAmount)); },
        addPurItem(product) {
            const f = this.forms.purchase;
            const ex = f.items.find(i => i.code === product.Code);
            if (ex) ex.qty++;
            else f.items.push({ code: product.Code, name: product.Product_Name, cost: U.num(product.Cost_Price), qty: 1 });
            f.search = '';
        },
        purScan(code) {
            const p = this.invByCode(code);
            if (p) this.addPurItem(p); else { this.forms.purchase.search = code; this.showToast('المنتج غير مسجل بالمخزون', 'warning'); }
        },
        async savePurchase() {
            const f = this.forms.purchase;
            if (!f.supplierId) return this.showToast('يرجى تحديد المورد أولاً', 'error');
            if (!f.items.length) return this.showToast('يجب إضافة صنف واحد على الأقل', 'error');
            if (f.paymentType === 'Credit' && U.num(f.paidAmount) >= this.purTotal) return this.showToast('المبلغ المدفوع يجب أن يكون أقل من الإجمالي في الشراء الآجل', 'warning');
            const payload = {
                supplierId: f.supplierId, date: f.date, items: JSON.stringify(f.items), total: this.purTotal,
                paymentType: f.paymentType, paid: f.paymentType === 'Cash' ? this.purTotal : U.num(f.paidAmount),
                debt: this.purRemaining, note: f.note, vat: f.vat !== false
            };
            const ok = await this.apiWrite('savePurchaseInvoice', payload, 'تم حفظ فاتورة المشتريات وتحديث المخزون', 'حدث خطأ أثناء حفظ الفاتورة');
            if (ok) { this.formOrig.purchase = U.clone(f); this.goBack(); }
        },

        // =================================================================
        // Accounting: unified cash journal derived from all tables
        // =================================================================
        get journal() {
            const out = [];
            (this.data.Sales || []).forEach(s => {
                const paid = this.salePaid(s);
                const label = 'فاتورة ' + this.saleRef(s) + ' - ' + (s.Customer || 'عميل نقدي');
                const base = { date: s.Date, journal: 'المبيعات', label, credit: 0, user: s.User || s.auditUser || '', src: { form: 'sale', rec: s } };
                if (s.Payment_Type === 'Mixed') this.salePayments(s).forEach((p, i) => out.push(Object.assign({ _k: 's' + s._i + '-' + i, method: p.method === 'Wallet' ? 'محفظة' : 'نقدية', debit: U.num(p.amount) }, base)));
                else if (paid) out.push(Object.assign({ _k: 's' + s._i, method: s.Payment_Type === 'Wallet' ? 'محفظة' : 'نقدية', debit: paid }, base));
            });
            (this.data.Expenses || []).forEach(e => out.push({ _k: 'e' + e._i, date: e.Date, journal: 'المصروفات', label: this.expDesc(e), method: this.expMethod(e) === 'Wallet' ? 'محفظة' : 'نقدية', debit: 0, credit: U.num(e.Amount || e.amount), user: e.User || e.auditUser || '' }));
            (this.data.Wallets || []).forEach(w => {
                const sign = this.walletTxSign(w);
                if (!sign || w.Source) return; // automatic movements are already counted by their sale / expense / return
                out.push({ _k: 'w' + w._i, date: w.Date, journal: 'المحافظ', label: (w.Type || '') + ' - ' + (w.Wallet_Name || w.Name || '') + (w.Notes ? ' (' + w.Notes + ')' : ''), method: 'محفظة', debit: sign > 0 ? U.num(w.Amount) : 0, credit: sign < 0 ? U.num(w.Amount) : 0, user: w.User || '' });
            });
            (this.data.Purchases || []).forEach(p => {
                const paid = U.num(p.Paid !== undefined && p.Paid !== '' ? p.Paid : p.Total);
                if (paid) out.push({ _k: 'p' + p._i, date: p.Date, journal: 'المشتريات', label: 'مشتريات من ' + this.supplierName(p), method: 'نقدية', debit: 0, credit: paid, user: p.User || '', src: { form: 'purchase', rec: p } });
            });
            (this.data.PurchaseReturns || []).forEach(r => {
                if (r.Refund_Method === 'Cash') out.push({ _k: 'pr' + r._i, date: r.Date, journal: 'المشتريات', label: 'مرتجع مشتريات ' + (r.Doc_No || r.ID) + ' - ' + (r.Supplier_Name || ''), method: 'نقدية', debit: U.num(r.Total), credit: 0, user: r.User || '' });
            });
            (this.data.Returns || []).forEach(r => {
                if (r.Refund_Method === 'Debt') return;
                out.push({ _k: 'r' + r._i, date: r.Date, journal: 'المرتجعات', label: 'مرتجع فاتورة ' + (r.Invoice_ID || '') + ' - ' + (r.Customer || 'عميل نقدي'), method: r.Refund_Method === 'Wallet' ? 'محفظة' : 'نقدية', debit: 0, credit: U.num(r.Total), user: r.User || '', Store: r.Store, src: { form: 'return', rec: r } });
            });
            (this.data.SupplierPayments || []).forEach(p => out.push({ _k: 'sp' + p._i, date: p.Date, journal: 'المشتريات', label: 'سداد مورد - ' + (p.Supplier_Name || p.Supplier_ID || ''), method: p.Method === 'Wallet' ? 'محفظة' : 'نقدية', debit: 0, credit: U.num(p.Amount), user: p.User || '', Store: p.Store }));
            (this.data.CustPayments || []).forEach(p => out.push({ _k: 'cp' + p._i, date: p.Date, journal: 'تحصيلات العملاء', label: 'تحصيل من ' + (p.Customer || '') + (p.Doc_No ? ' (' + p.Doc_No + ')' : ''), method: p.Method === 'Wallet' ? 'محفظة' : 'نقدية', debit: U.num(p.Amount), credit: 0, user: p.User || '', Store: p.Store }));
            (this.data.Maintenance || []).forEach(m => {
                const pays = this.maintPays(m);
                if (!m.Payments_JSON) { if (m.Collected && U.num(m.Paid_Amount)) out.push({ _k: 'm' + m._i, date: m.Collected_Date || m.Date, journal: 'الصيانة', label: 'إصلاح ' + (m.Phone_Type || '') + ' - ' + (m.Client_Name || ''), method: m.Pay_Method === 'Wallet' ? 'محفظة' : 'نقدية', debit: U.num(m.Paid_Amount), credit: 0, user: m.Collected_By || '', Store: m.Collected_Store }); return; }
                pays.forEach(p => { if (U.num(p.amount)) out.push({ _k: 'mp' + p.key, date: p.date, journal: 'الصيانة', label: (p.kind === 'deposit' ? 'عربون إصلاح ' : p.kind === 'refund' ? 'رد عربون إصلاح ' : p.kind === 'later' ? 'متبقي إصلاح ' : 'إصلاح ') + (m.Phone_Type || '') + ' - ' + (m.Client_Name || ''), method: p.method === 'Wallet' ? 'محفظة' : 'نقدية', debit: Math.max(0, U.num(p.amount)), credit: Math.max(0, -U.num(p.amount)), user: p.user || '', Store: p.store, src: { form: 'maintenance', rec: m } }); });
                this.maintParts(m).forEach(x => { const v = U.num(x.cost) * U.num(x.qty); if (x.external && v && (x.paid === 'Cash' || x.paid === 'Wallet')) out.push({ _k: 'mx' + x.key, date: x.date, journal: 'الصيانة', label: 'قطعة خارجية ' + (x.name || '') + ' - ' + (m.Phone_Type || ''), method: x.paid === 'Wallet' ? 'محفظة' : 'نقدية', debit: 0, credit: v, user: x.user || '', Store: x.store, src: { form: 'maintenance', rec: m } }); });
            });
            (this.data.CashAdjustments || []).forEach(a => out.push({ _k: 'ca' + a._i, date: a.Date, journal: 'الخزينة', label: a.Note || 'تسوية الدرج', method: 'نقدية', debit: Math.max(0, U.num(a.Diff)), credit: Math.max(0, -U.num(a.Diff)), user: a.User || '', Store: a.Store }));
            (this.data.InstPayments || []).forEach(p => out.push({ _k: 'ip' + p._i, date: p.Date, journal: 'الأقساط', label: 'تحصيل قسط - عقد ' + (p.Contract_ID || '') + ' - ' + (p.Customer || ''), method: p.Method === 'Wallet' ? 'محفظة' : 'نقدية', debit: U.num(p.Amount), credit: 0, user: p.User || '', Store: p.Store }));
            return out;
        },
        openJournal(j) { if (j.src) this.openForm(j.src.form, j.src.rec, { _key: this.recKey(j.src.form, j.src.rec), tab: 'lines' }); },

        // =================================================================
        // Dashboard
        // =================================================================
        setDashPeriod(p) {
            this.dashPeriod = p;
            if (p === 'today') this.filterDate = { from: U.today(), to: U.today() };
            if (p === 'week') this.filterDate = { from: U.weekStart(), to: U.weekEnd() };
            if (p === 'month') this.filterDate = { from: U.monthStart(), to: U.monthEnd() };
        },
        get dash() { return this.dashFor(this.filterDate.from, this.filterDate.to); },
        /** Same figures for the previous period of the same kind (yesterday, last week, last month). */
        get dashPrev() {
            const { from, to } = this.filterDate;
            if (this.dashPeriod === 'month') { const d = new Date(from + 'T00:00:00'); const a = new Date(d.getFullYear(), d.getMonth() - 1, 1), b = new Date(d.getFullYear(), d.getMonth(), 0); return this.dashFor(U.dayKey(a), U.dayKey(b)); }
            const n = Math.round((new Date(to) - new Date(from)) / 86400000) + 1;
            return this.dashFor(U.addDays(from, -n), U.addDays(from, -1));
        },
        /** Change against the previous period: { pct, up, text } (null when there is nothing to compare). */
        trend(cur, prev) {
            cur = U.num(cur); prev = U.num(prev);
            if (!prev) return cur ? { up: cur > 0, text: 'جديد', title: 'لا توجد قيمة في الفترة السابقة' } : null;
            const p = (cur - prev) / Math.abs(prev) * 100;
            return { up: p >= 0, text: (p >= 0 ? '▲ ' : '▼ ') + Math.abs(p).toFixed(0) + '%', title: 'الفترة السابقة: ' + U.money(prev) };
        },
        dashFor(from, to) {
            let sales = 0, profit = 0, invoices = 0, walletProfit = 0, expenses = 0, returns = 0;
            this.returnsInRange(from, to).forEach(r => { returns += U.num(r.Total); sales -= U.num(r.Total); profit -= U.num(r.Total) - U.num(r.Cost); });
            (this.data.Sales || []).forEach(s => {
                if (!U.inRange(s.Date, from, to) || !this.inBranch(s)) return;
                invoices++; sales += U.num(s.Total);
                this.saleItems(s).forEach(it => { profit += this.saleLineNet(s, it) - this.lineCost(it) * U.num(it.qty); });
            });
            (this.data.Wallets || []).forEach(w => { if (U.inRange(w.Date, from, to) && this.inBranch(w)) walletProfit += U.num(w.Profit_Margin || w.profit); });
            (this.data.Expenses || []).forEach(e => { if (U.inRange(e.Date, from, to) && this.inBranch(e)) expenses += U.num(e.Amount); });
            const mt = this.maintFigures(from, to, true);
            const vat = this.salesVat(from, to, true);
            return { sales, profit: profit + walletProfit + mt.profit - vat, walletProfit, invoices, expenses, returns, maint: mt.revenue, maintProfit: mt.profit, maintCount: mt.count, vat };
        },
        /** Repairs in a period: revenue collected (before VAT), parts taken, profit. */
        maintFigures(from, to, branch) {
            let revenue = 0, parts = 0, count = 0;
            (this.data.Maintenance || []).forEach(m => {
                if (m.Collected && U.inRange(m.Collected_Date, from, to) && (!branch || this.inBranch({ Store: m.Collected_Store || m.Store }))) { revenue += U.num(m.Paid_Amount) - U.num(m.VAT); count++; }
                this.maintParts(m).forEach(x => { if (U.inRange(x.date || m.Date, from, to) && (!branch || this.inBranch({ Store: x.store || m.Store }))) parts += U.num(x.cost) * U.num(x.qty); });
            });
            return { revenue, parts, profit: revenue - parts, count };
        },
        /** Net output VAT on sales (sales VAT − returns VAT) in a period. */
        salesVat(from, to, branch) {
            const ok = r => U.inRange(r.Date, from, to) && (!branch || this.inBranch(r));
            return U.sum((this.data.Sales || []).filter(ok), s => s.VAT) - U.sum((this.data.Returns || []).filter(ok), r => r.VAT);
        },
        getLast7DaysSales() {
            const days = []; let max = 0;
            for (let i = 6; i >= 0; i--) {
                const k = U.addDays(U.today(), -i);
                const total = U.sum((this.data.Sales || []).filter(s => U.toDayKey(s.Date) === k), s => s.Total);
                max = Math.max(max, total);
                days.push({ label: k.slice(8, 10) + '/' + k.slice(5, 7), total, percent: 0 });
            }
            days.forEach(d => { d.percent = max === 0 ? 0 : (d.total / max) * 100; });
            return days;
        },
        getRecentActivityFeed() {
            const feed = [];
            (this.data.Sales || []).slice(-6).forEach(s => feed.push({ date: s.Date, title: 'فاتورة مبيعات - ' + (s.Customer || 'عميل نقدي'), user: s.User || 'مدير النظام', amount: '+' + U.money(s.Total), amountClass: 'text-success', icon: 'fa-cart-shopping', color: '#2D9C5A', open: () => this.openSale(s) }));
            (this.data.Wallets || []).slice(-3).forEach(w => {
                const out = this.walletTxSign(w) < 0;
                feed.push({ date: w.Date, title: 'عملية محفظة - ' + (w.Type || 'تحويل') + ' (' + (w.Wallet_Name || w.Name || '') + ')', user: w.User || 'النظام', amount: (out ? '-' : '+') + U.money(w.Amount), amountClass: out ? 'text-danger' : 'text-success', icon: 'fa-wallet', color: '#3E87C4' });
            });
            (this.data.Expenses || []).slice(-3).forEach(e => feed.push({ date: e.Date, title: 'مصروف - ' + this.expDesc(e), user: e.User || 'النظام', amount: '-' + U.money(e.Amount), amountClass: 'text-danger', icon: 'fa-money-bill-transfer', color: '#E8913A' }));
            return feed.sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 8);
        },

        // =================================================================
        // Reports
        // =================================================================
        report: { period: 'month', from: U.monthStart(), to: U.monthEnd(), tab: 'category' },
        setReportFilter(type) {
            this.report.period = type;
            if (type === 'today') { this.report.from = U.today(); this.report.to = U.today(); }
            if (type === 'week') { this.report.from = U.weekStart(); this.report.to = U.weekEnd(); }
            if (type === 'month') { this.report.from = U.monthStart(); this.report.to = U.monthEnd(); }
            if (type === 'year') { this.report.from = U.yearStart(); this.report.to = U.today(); }
        },
        get metrics() {
            const { from, to } = this.report;
            let totalSales = 0, totalCost = 0, totalExpenses = 0, walletProfit = 0;
            const cats = {}, prods = {}, days = {}, pay = {};
            (this.data.Expenses || []).forEach(e => { if (U.inRange(e.Date, from, to) && this.inBranch(e)) totalExpenses += U.num(e.Amount); });
            (this.data.Wallets || []).forEach(w => { if (U.inRange(w.Date, from, to) && this.inBranch(w)) walletProfit += U.num(w.Profit_Margin || w.profit); });
            let invoices = 0, totalReturns = 0, returnsCost = 0;
            this.returnsInRange(from, to).forEach(r => { totalReturns += U.num(r.Total); returnsCost += U.num(r.Cost); });
            (this.data.Sales || []).forEach(s => {
                if (!U.inRange(s.Date, from, to) || !this.inBranch(s)) return;
                invoices++;
                let invCost = 0;
                this.saleItems(s).forEach(it => {
                    const inv = this.invByCode(it.code);
                    const unitCost = this.lineCost(it);
                    const cat = inv ? (inv.Category || 'غير مصنف') : 'غير مصنف';
                    const name = inv ? inv.Product_Name : (it.name || it.code);
                    const lineCost = unitCost * U.num(it.qty), lineSales = this.saleLineNet(s, it);
                    invCost += lineCost;
                    const c = cats[cat] = cats[cat] || { name: cat, sales: 0, profit: 0, qty: 0 };
                    c.sales += lineSales; c.profit += lineSales - lineCost; c.qty += U.num(it.qty);
                    const p = prods[name] = prods[name] || { name, sales: 0, profit: 0, qty: 0 };
                    p.sales += lineSales; p.profit += lineSales - lineCost; p.qty += U.num(it.qty);
                });
                totalSales += U.num(s.Total); totalCost += invCost;
                const dk = U.toDayKey(s.Date);
                const d = days[dk] = days[dk] || { name: dk, sales: 0, profit: 0, count: 0 };
                d.sales += U.num(s.Total); d.profit += U.num(s.Total) - invCost; d.count++;
                const pt = PAY_LABELS[s.Payment_Type] || s.Payment_Type || 'أخرى';
                const py = pay[pt] = pay[pt] || { name: pt, sales: 0, count: 0 };
                py.sales += U.num(s.Total); py.count++;
            });
            const catArray = Object.values(cats).sort((a, b) => b.profit - a.profit);
            const prodArray = Object.values(prods).sort((a, b) => b.qty - a.qty);
            const dayArray = Object.values(days).sort((a, b) => a.name.localeCompare(b.name));
            const maxDay = Math.max(1, ...dayArray.map(d => d.sales));
            totalSales -= totalReturns; totalCost -= returnsCost;
            const mt = this.maintFigures(from, to, true);
            const totalVat = this.salesVat(from, to, true);
            return {
                totalSales, totalCost, totalExpenses, walletProfit, invoices, totalReturns, totalVat,
                maintRevenue: mt.revenue, maintParts: mt.parts, maintProfit: mt.profit, maintCount: mt.count,
                grossProfit: totalSales - totalVat - totalCost,
                netProfit: totalSales - totalVat - totalCost - totalExpenses + walletProfit + mt.profit,
                catArray, topProducts: prodArray.slice(0, 10), prodArray,
                dayArray: dayArray.map(d => ({ ...d, percent: d.sales / maxDay * 100 })),
                payArray: Object.values(pay).sort((a, b) => b.sales - a.sales),
                maxCatSales: catArray.length ? Math.max(...catArray.map(c => c.sales)) : 1,
                margin: totalSales ? ((totalSales - totalCost) / totalSales * 100) : 0
            };
        }
    };
})();
