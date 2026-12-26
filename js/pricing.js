/* =====================================================================
   Pricing rules shared by the point of sale and the embedded server:
   price lists, automatic promotions, discount coupons, loyalty points.
   Pure functions: the server recomputes what the screen shows, so a
   discount is only accepted when the rules really grant it.
   ===================================================================== */
(function () {
    const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
    const r2 = v => Math.round(num(v) * 100) / 100;
    const on = v => !(v === false || v === 'false' || v === 0 || v === '0');

    const PROMO_TYPES = {
        bxgy: 'اشترِ X واحصل على Y بخصم',
        pct: 'خصم نسبة على صنف أو تصنيف',
        order: 'خصم على الفاتورة فوق حد أدنى'
    };

    /** Is a promotion running on a day (YYYY-MM-DD)? */
    function promoActive(p, day) {
        if (!p || !on(p.Active)) return false;
        if (p.Start && String(p.Start).slice(0, 10) > day) return false;
        if (p.End && String(p.End).slice(0, 10) < day) return false;
        return true;
    }
    function promoMatches(p, line, item) {
        if (p.Code) return String(p.Code) === String(line.code);
        if (p.Category) return !!item && (item.Category || 'صنف عام') === p.Category;
        return true;
    }
    /**
     * Automatic promotions on a cart.
     * lines: [{ code, price, qty, disc }] (disc = manual line discount), getItem(code) → product.
     * Each line gets the best promotion that matches it; then the best order promotion applies.
     */
    function promotions(lines, promos, getItem, day) {
        const act = (promos || []).filter(p => promoActive(p, day));
        const res = lines.map(l => {
            let best = 0, bestId = '', bestName = '';
            const item = getItem ? getItem(l.code) : null;
            const qty = num(l.qty), price = num(l.price);
            act.forEach(p => {
                if (p.Type === 'order' || !promoMatches(p, l, item)) return;
                let d = 0;
                if (p.Type === 'bxgy') {
                    const buy = Math.max(1, num(p.Min_Qty) || 1), free = Math.max(1, num(p.Free_Qty) || 1);
                    d = Math.floor(qty / (buy + free)) * free * price * (num(p.Pct) || 100) / 100;
                } else if (p.Type === 'pct' && qty >= Math.max(1, num(p.Min_Qty) || 1)) d = qty * price * num(p.Pct) / 100;
                if (d > best) { best = d; bestId = p.ID; bestName = p.Name || ''; }
            });
            const room = Math.max(0, qty * price - Math.max(0, num(l.disc)));
            return { disc: r2(Math.min(best, room)), promo: best > 0 ? bestId : '', name: best > 0 ? bestName : '' };
        });
        const net = lines.reduce((t, l, i) => t + num(l.price) * num(l.qty) - Math.max(0, num(l.disc)) - res[i].disc, 0);
        let order = 0, orderPromo = '', orderName = '';
        act.filter(p => p.Type === 'order' && net > 0 && net >= num(p.Min_Total)).forEach(p => {
            const d = num(p.Amount) > 0 ? num(p.Amount) : net * num(p.Pct) / 100;
            if (d > order) { order = d; orderPromo = p.ID; orderName = p.Name || ''; }
        });
        order = r2(Math.min(order, Math.max(0, net)));
        return { lines: res, order, orderPromo, orderName, lineTotal: r2(res.reduce((t, x) => t + x.disc, 0)), total: r2(res.reduce((t, x) => t + x.disc, 0) + order) };
    }

    /** Value of a coupon on an order net of other discounts. → { value } or { error } */
    function couponValue(c, net, day) {
        if (!c) return { error: 'كود الخصم غير موجود' };
        if (!on(c.Active)) return { error: 'كود الخصم موقوف' };
        if (c.Expiry && String(c.Expiry).slice(0, 10) < day) return { error: 'انتهت صلاحية كود الخصم' };
        if (num(c.Max_Uses) > 0 && num(c.Used) >= num(c.Max_Uses)) return { error: 'استُخدم كود الخصم الحد الأقصى من المرات' };
        if (num(c.Min_Total) > 0 && net < num(c.Min_Total)) return { error: 'الحد الأدنى للفاتورة لاستخدام الكود ' + num(c.Min_Total) };
        let v = c.Type === 'pct' ? net * num(c.Value) / 100 : num(c.Value);
        if (c.Type === 'pct' && num(c.Max_Disc) > 0) v = Math.min(v, num(c.Max_Disc));
        return { value: r2(Math.max(0, Math.min(v, net))) };
    }

    /** Price of a product on a price list ('' / retail = selling price). lists: [{ id, name, pct }] */
    function listPrice(item, listId, lists) {
        const base = num(item && item.Selling_Price);
        if (!item || !listId || listId === 'retail') return base;
        if (listId === 'wholesale') return num(item.Wholesale_Price) > 0 ? num(item.Wholesale_Price) : base;
        const l = (lists || []).find(x => x.id === listId);
        return l && num(l.pct) ? r2(base * (1 - num(l.pct) / 100)) : base;
    }

    /** Loyalty tiers from "اسم:حد الإنفاق:مضاعف" lines (or an array). */
    function parseTiers(v) {
        if (Array.isArray(v)) return v;
        return String(v || '').split(/[\n,،]+/).map(s => s.trim()).filter(Boolean).map(s => {
            const [name, min, mult] = s.split(':').map(x => x.trim());
            return { name, min: num(min), mult: num(mult) || 1 };
        }).filter(t => t.name).sort((a, b) => a.min - b.min);
    }
    function tierOf(spent, tiers) {
        let t = null;
        parseTiers(tiers).forEach(x => { if (spent >= x.min) t = x; });
        return t;
    }
    /** Points earned on an amount: one point per `earnPer` currency units, times the tier multiplier. */
    function earnPoints(amount, earnPer, mult) {
        const per = num(earnPer);
        if (per <= 0 || amount <= 0) return 0;
        return Math.floor(amount / per * (num(mult) || 1));
    }

    window.Pricing = { PROMO_TYPES, promoActive, promotions, couponValue, listPrice, parseTiers, tierOf, earnPoints };
})();
