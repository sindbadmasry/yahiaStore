/* =====================================================================
   Wallet rules shared by the screens and the embedded server:
   providers (default limits), services, fees, balances and limit usage.
   Pure functions only (no state) — window.WalletCalc.
   ===================================================================== */
(function () {
    const IN_TYPES = ['وارد', 'إيداع', 'تحويل وارد', 'تسوية زيادة', 'رصيد افتتاحي'];
    const OUT_TYPES = ['صادر', 'سحب', 'تحويل صادر', 'تسوية عجز'];
    /** Movements that are bookkeeping only and do not consume the network limits. */
    const NO_LIMIT_SERVICES = ['adjust', 'opening', 'reversal'];

    /** Starting values when a wallet is created (editable per wallet). 0 = no limit. */
    const PROVIDERS = {
        vodafone: { label: 'فودافون كاش', color: '#E60000', daily_in: 60000, daily_out: 60000, monthly_in: 200000, monthly_out: 200000, max_balance: 100000 },
        etisalat: { label: 'اتصالات كاش', color: '#78B833', daily_in: 60000, daily_out: 60000, monthly_in: 200000, monthly_out: 200000, max_balance: 100000 },
        orange: { label: 'أورنج كاش', color: '#FF7900', daily_in: 60000, daily_out: 60000, monthly_in: 200000, monthly_out: 200000, max_balance: 100000 },
        we: { label: 'WE Pay', color: '#5C2D91', daily_in: 60000, daily_out: 60000, monthly_in: 200000, monthly_out: 200000, max_balance: 100000 },
        instapay: { label: 'إنستاباي', color: '#4B2A86', daily_in: 0, daily_out: 120000, monthly_in: 0, monthly_out: 400000, max_balance: 0 },
        bank: { label: 'حساب بنكي', color: '#1F4E79', daily_in: 0, daily_out: 0, monthly_in: 0, monthly_out: 0, max_balance: 0 },
        other: { label: 'أخرى', color: '#6B7280', daily_in: 0, daily_out: 0, monthly_in: 0, monthly_out: 0, max_balance: 0 }
    };

    /**
     * Services offered at the counter.
     * dir: +1 money enters the wallet, -1 leaves it. cash: effect on the drawer for the amount.
     * fee: which fee rule applies. cost: network charge applied ('out' = sending fee).
     */
    const SERVICES = {
        cash_out: { label: 'سحب كاش لعميل', hint: 'العميل يحوّل إلى محفظتك وتسلّمه المبلغ كاش', icon: 'fa-hand-holding-dollar', dir: 1, cash: -1, fee: 'cashout', cost: 'in', counter: true },
        cash_in: { label: 'إيداع / تحويل لعميل', hint: 'العميل يدفع كاش وتحوّل له من محفظتك', icon: 'fa-paper-plane', dir: -1, cash: 1, fee: 'cashin', cost: 'out', counter: true },
        topup: { label: 'شحن رصيد', hint: 'شحن رصيد موبايل من المحفظة مقابل كاش', icon: 'fa-sim-card', dir: -1, cash: 1, fee: 'fixed', cost: null, counter: true },
        bill: { label: 'دفع فاتورة', hint: 'دفع فاتورة (كهرباء، إنترنت...) من المحفظة مقابل كاش', icon: 'fa-file-invoice', dir: -1, cash: 1, fee: 'fixed', cost: null, counter: true },
        feed: { label: 'تغذية المحفظة من الدرج', hint: 'إيداع كاش من الدرج في المحفظة', icon: 'fa-arrow-down', dir: 1, cash: -1, fee: null, cost: null },
        drain: { label: 'تسييل إلى الدرج', hint: 'سحب رصيد من المحفظة كاش إلى الدرج', icon: 'fa-arrow-up', dir: -1, cash: 1, fee: null, cost: 'out' },
        manual_in: { label: 'حركة وارد يدوية', hint: 'إضافة رصيد بدون أثر على الدرج', icon: 'fa-plus', dir: 1, cash: 0, fee: 'manual', cost: null },
        manual_out: { label: 'حركة صادر يدوية', hint: 'خصم رصيد بدون أثر على الدرج', icon: 'fa-minus', dir: -1, cash: 0, fee: 'manual', cost: null }
    };
    const SERVICE_LABELS = Object.assign({ transfer: 'تحويل بين المحافظ', adjust: 'تسوية مطابقة', opening: 'رصيد افتتاحي', reversal: 'إلغاء حركة' },
        Object.fromEntries(Object.entries(SERVICES).map(([k, v]) => [k, v.label])));

    const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
    const pad = n => String(n).padStart(2, '0');
    const dayKey = d => { const x = d instanceof Date ? d : new Date(d); return isNaN(x) ? '' : x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()); };
    const sign = tx => IN_TYPES.includes(tx.Type) ? 1 : OUT_TYPES.includes(tx.Type) ? -1 : 0;
    const walletOf = tx => tx.Wallet_Name || tx.Name || '';
    const countsForLimits = tx => !tx.Reversed && !NO_LIMIT_SERVICES.includes(tx.Service) && tx.Source !== 'void';

    /** Balance and limit usage of one wallet (txs = all wallet movements). */
    function usage(txs, name, now = new Date()) {
        const today = dayKey(now), month = today.slice(0, 7);
        const u = { balance: 0, dayIn: 0, dayOut: 0, monthIn: 0, monthOut: 0, count: 0, todayCount: 0, profit: 0, fees: 0, last: '' };
        (txs || []).forEach(tx => {
            if (walletOf(tx) !== name) return;
            const s = sign(tx), a = num(tx.Amount), k = dayKey(tx.Date);
            u.balance += s * a; u.count++;
            u.profit += num(tx.Profit_Margin !== undefined ? tx.Profit_Margin : tx.profit);
            u.fees += num(tx.Fee);
            if (k === today) u.todayCount++;
            if (!u.last || String(tx.Date) > u.last) u.last = String(tx.Date || '');
            if (!countsForLimits(tx) || !s) return;
            if (k.slice(0, 7) === month) { if (s > 0) u.monthIn += a; else u.monthOut += a; }
            if (k === today) { if (s > 0) u.dayIn += a; else u.dayOut += a; }
        });
        Object.keys(u).forEach(k => { if (typeof u[k] === 'number') u[k] = Math.round(u[k] * 100) / 100; });
        return u;
    }

    function limits(acct) {
        const a = acct || {};
        return { daily_in: num(a.Daily_In), daily_out: num(a.Daily_Out), monthly_in: num(a.Monthly_In), monthly_out: num(a.Monthly_Out), max_balance: num(a.Max_Balance) };
    }

    /** Room left for a movement in direction dir (+1 in / -1 out). Infinity when unlimited. */
    function room(acct, u, dir) {
        const L = limits(acct);
        const r = [];
        if (dir > 0) {
            if (L.daily_in) r.push(L.daily_in - u.dayIn);
            if (L.monthly_in) r.push(L.monthly_in - u.monthIn);
            if (L.max_balance) r.push(L.max_balance - u.balance);
        } else {
            if (L.daily_out) r.push(L.daily_out - u.dayOut);
            if (L.monthly_out) r.push(L.monthly_out - u.monthOut);
            r.push(u.balance);
        }
        return r.length ? Math.max(0, Math.min(...r)) : Infinity;
    }

    /** Problems a movement would cause. Empty array = allowed. */
    function check(acct, u, dir, amount) {
        const L = limits(acct), a = num(amount), out = [];
        const money = v => Math.round(v).toLocaleString('en-US');
        if (acct && acct.Active === false) out.push({ key: 'inactive', msg: 'المحفظة موقوفة' });
        if (dir > 0) {
            if (L.daily_in && u.dayIn + a > L.daily_in) out.push({ key: 'daily_in', msg: 'تتجاوز حد الوارد اليومي (المتبقي ' + money(Math.max(0, L.daily_in - u.dayIn)) + ')' });
            if (L.monthly_in && u.monthIn + a > L.monthly_in) out.push({ key: 'monthly_in', msg: 'تتجاوز حد الوارد الشهري (المتبقي ' + money(Math.max(0, L.monthly_in - u.monthIn)) + ')' });
            if (L.max_balance && u.balance + a > L.max_balance) out.push({ key: 'max_balance', msg: 'الرصيد سيتجاوز الحد الأقصى للمحفظة (' + money(L.max_balance) + ')' });
        } else if (dir < 0) {
            if (L.daily_out && u.dayOut + a > L.daily_out) out.push({ key: 'daily_out', msg: 'تتجاوز حد الصادر اليومي (المتبقي ' + money(Math.max(0, L.daily_out - u.dayOut)) + ')' });
            if (L.monthly_out && u.monthOut + a > L.monthly_out) out.push({ key: 'monthly_out', msg: 'تتجاوز حد الصادر الشهري (المتبقي ' + money(Math.max(0, L.monthly_out - u.monthOut)) + ')' });
            if (a > u.balance + 0.001) out.push({ key: 'balance', msg: 'رصيد المحفظة غير كافٍ (' + money(u.balance) + ')' });
        }
        return out;
    }

    /** Customer fee and network cost of a service. */
    function fee(acct, service, amount) {
        const a = num(amount), x = acct || {}, s = SERVICES[service] || {};
        const rule = (per1000, min) => a > 0 ? Math.max(num(min), Math.ceil(a / 1000 * num(per1000))) : 0;
        let f = 0, c = 0;
        if (s.fee === 'cashout') f = rule(x.Fee_CashOut_Per1000, x.Fee_CashOut_Min);
        else if (s.fee === 'cashin') f = rule(x.Fee_CashIn_Per1000, x.Fee_CashIn_Min);
        else if (s.fee === 'fixed') f = a > 0 ? num(x.Fee_Service_Fixed) : 0;
        if (s.cost === 'out' && a > 0) { c = a / 1000 * num(x.Cost_Out_Per1000); if (num(x.Cost_Out_Max)) c = Math.min(c, num(x.Cost_Out_Max)); }
        if (s.cost === 'in' && a > 0) c = a / 1000 * num(x.Cost_In_Per1000);
        return { fee: Math.round(f * 100) / 100, cost: Math.round(c * 100) / 100 };
    }

    window.WalletCalc = { IN_TYPES, OUT_TYPES, PROVIDERS, SERVICES, SERVICE_LABELS, NO_LIMIT_SERVICES, sign, walletOf, usage, limits, room, check, fee, dayKey, countsForLimits };
})();
