/* =====================================================================
   Wallets (mobile money): wallet accounts with daily / monthly limits,
   counter services with automatic fees, transfers between wallets and
   the drawer, balance reconciliation, reversals, receipts and reports.
   Rules (limits, fees, balances) live in js/wallet-calc.js.
   ===================================================================== */
(function () {
    const C = window.WalletCalc;
    let wCache = { v: -1, day: '', list: [] };
    const blankAcct = () => ({
        isNew: true, name: '', provider: 'vodafone', phone: '', store: 'الرئيسي', active: true, notes: '', opening: '',
        daily_in: 0, daily_out: 0, monthly_in: 0, monthly_out: 0, max_balance: 0,
        fee_cashout_per1000: 10, fee_cashout_min: 5, fee_cashin_per1000: 10, fee_cashin_min: 5, fee_service_fixed: 5,
        cost_out_per1000: 1, cost_out_max: 15, cost_in_per1000: 0
    });

    window.WalletMixin = {
        WSERVICES: C.SERVICES, WPROVIDERS: C.PROVIDERS, WSERVICE_LABELS: C.SERVICE_LABELS,

        // =================================================================
        // Wallet list with balances & limit usage
        // =================================================================
        walletTxSign(w) { return C.sign(w); },
        walletAccount(name) { return (this.data.WalletAccounts || []).find(a => a.Name === name) || null; },
        pctOf(used, lim) { return lim ? Math.min(100, Math.max(0, used / lim * 100)) : 0; },
        barCls(p) { return p >= 100 ? 'danger' : p >= 80 ? 'warning' : 'success'; },
        get dynamicWallets() {
            const day = C.dayKey(new Date());
            if (wCache.v === this.dataVersion && wCache.day === day) return wCache.list;
            const txs = this.data.Wallets || [];
            const names = new Set((this.data.WalletAccounts || []).map(a => a.Name).filter(Boolean));
            txs.forEach(t => { const n = C.walletOf(t); if (n) names.add(n); });
            const list = Array.from(names).map(name => {
                const acct = this.walletAccount(name);
                const u = C.usage(txs, name);
                const L = C.limits(acct);
                const prov = C.PROVIDERS[(acct && acct.Provider) || 'other'] || C.PROVIDERS.other;
                const pct = {
                    dayIn: this.pctOf(u.dayIn, L.daily_in), dayOut: this.pctOf(u.dayOut, L.daily_out),
                    monthIn: this.pctOf(u.monthIn, L.monthly_in), monthOut: this.pctOf(u.monthOut, L.monthly_out),
                    balance: this.pctOf(u.balance, L.max_balance)
                };
                const top = Math.max(pct.dayIn, pct.dayOut, pct.monthIn, pct.monthOut, pct.balance);
                return Object.assign({}, u, {
                    name, acct, limits: L, pct, top, hasLimits: Object.values(L).some(Boolean),
                    provider: (acct && acct.Provider) || 'other', providerLabel: prov.label, color: prov.color,
                    phone: acct ? acct.Phone || '' : '', store: acct ? acct.Store || '' : '', active: !acct || acct.Active !== false,
                    roomIn: C.room(acct, u, 1), roomOut: C.room(acct, u, -1),
                    lastCheck: acct ? acct.Last_Check || '' : '', registered: !!acct
                });
            }).filter(w => this.walletOk(w.name)).sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, 'ar'));
            wCache = { v: this.dataVersion, day, list };
            return list;
        },
        walletByName(name) { return this.dynamicWallets.find(w => w.name === name) || null; },
        calcWallet(name) { const w = this.walletByName(name); return { balance: w ? w.balance : 0 }; },
        getTotalWalletBalance() { return U.sum(this.dynamicWallets, w => w.balance); },
        get walletAlerts() { return this.dynamicWallets.filter(w => w.active && w.top >= 80); },
        get walletTotals() {
            const t = { balance: 0, todayIn: 0, todayOut: 0, todayProfit: 0, todayCount: 0 };
            const today = C.dayKey(new Date());
            this.dynamicWallets.forEach(w => { t.balance += w.balance; t.todayIn += w.dayIn; t.todayOut += w.dayOut; });
            (this.data.Wallets || []).forEach(x => { if (C.dayKey(x.Date) === today && x.Service !== 'reversal' && !x.Reversed) { t.todayProfit += U.num(x.Profit_Margin); t.todayCount++; } });
            return t;
        },
        fmtLimit(v) { return v ? U.money(v) : 'بدون حد'; },
        openWallet(w) { this.openForm('wallet', w, { _key: w.name, tab: 'tx' }); },
        walletTxs(name) { return (this.data.Wallets || []).filter(x => C.walletOf(x) === name).slice().reverse(); },
        walletChecks(name) { return (this.data.WalletChecks || []).filter(x => x.Wallet_Name === name).slice().reverse(); },
        wTxLabel(t) { return C.SERVICE_LABELS[t.Service] || t.Type || ''; },

        // =================================================================
        // Wallet account (create / edit)
        // =================================================================
        wAcctForm: blankAcct(),
        openWalletAccount(w) {
            const a = w && (w.acct || this.walletAccount(w.name || w));
            if (a) {
                this.wAcctForm = {
                    isNew: false, name: a.Name, provider: a.Provider || 'other', phone: a.Phone || '', store: a.Store || 'الرئيسي', active: a.Active !== false, notes: a.Notes || '', opening: '',
                    daily_in: U.num(a.Daily_In), daily_out: U.num(a.Daily_Out), monthly_in: U.num(a.Monthly_In), monthly_out: U.num(a.Monthly_Out), max_balance: U.num(a.Max_Balance),
                    fee_cashout_per1000: U.num(a.Fee_CashOut_Per1000), fee_cashout_min: U.num(a.Fee_CashOut_Min), fee_cashin_per1000: U.num(a.Fee_CashIn_Per1000), fee_cashin_min: U.num(a.Fee_CashIn_Min),
                    fee_service_fixed: U.num(a.Fee_Service_Fixed), cost_out_per1000: U.num(a.Cost_Out_Per1000), cost_out_max: U.num(a.Cost_Out_Max), cost_in_per1000: U.num(a.Cost_In_Per1000)
                };
            } else {
                this.wAcctForm = blankAcct();
                this.wAcctForm.store = this.currentStore;
                if (w) { this.wAcctForm.name = w.name || w; this.wAcctForm.isNew = true; this.wAcctForm.legacy = true; }
                this.applyProviderDefaults();
            }
            this.openDialog('walletAccount');
        },
        applyProviderDefaults() {
            const p = C.PROVIDERS[this.wAcctForm.provider] || C.PROVIDERS.other;
            ['daily_in', 'daily_out', 'monthly_in', 'monthly_out', 'max_balance'].forEach(k => { this.wAcctForm[k] = p[k]; });
        },
        async saveWalletAccount() {
            const f = this.wAcctForm;
            if (!f.name.trim()) return this.showToast('اسم المحفظة مطلوب', 'error');
            const res = await this.callApi('saveWalletAccount', Object.assign({}, f, { isNew: f.isNew && !f.legacy }));
            if (res && res.success) { this.closeDialog(); this.showToast(f.isNew ? 'تمت إضافة المحفظة' : 'تم حفظ بيانات المحفظة'); }
            else this.showToast((res && res.error) || 'تعذر الحفظ', 'error');
        },

        // =================================================================
        // Counter screen (quick operation)
        // =================================================================
        wq: { service: 'cash_out', wallet: '', amount: '', fee: '', feeTouched: false, phone: '', ref: '', notes: '', cashEffect: true, done: null },
        openWalletQuick(service, wallet) {
            this.wq = { service: service || 'cash_out', wallet: wallet || '', amount: '', fee: '', feeTouched: false, phone: '', ref: '', notes: '', cashEffect: true, done: null };
            this.doAction('wallets.quick');
        },
        /** Kept for older buttons: type وارد/سحب opens the counter screen. */
        openWalletTxModal(type, wallet = '') { this.openWalletQuick(type === 'سحب' ? 'cash_in' : 'cash_out', wallet); },
        get wqSvc() { return C.SERVICES[this.wq.service] || C.SERVICES.cash_out; },
        get wqCounterServices() { return Object.entries(C.SERVICES).map(([k, v]) => Object.assign({ key: k }, v)); },
        get wqCalc() { const w = this.walletByName(this.wq.wallet); return C.fee(w ? w.acct : null, this.wq.service, this.wq.amount); },
        get wqFee() { return this.wq.feeTouched ? U.num(this.wq.fee) : this.wqCalc.fee; },
        setWqFee(v) { this.wq.fee = v; this.wq.feeTouched = v !== ''; },
        setWqService(k) { this.wq.service = k; this.wq.feeTouched = false; this.wq.fee = ''; this.wq.done = null; },
        get wqWallets() {
            const dir = this.wqSvc.dir, amt = U.num(this.wq.amount);
            return this.dynamicWallets.filter(w => w.active).map(w => {
                const room = dir > 0 ? w.roomIn : w.roomOut;
                const issues = amt ? C.check(w.acct, w, dir, amt) : [];
                return { w, room, fits: !issues.length, issues };
            }).sort((a, b) => (b.fits - a.fits) || ((b.room === Infinity ? 1e15 : b.room) - (a.room === Infinity ? 1e15 : a.room)));
        },
        get wqBest() { const x = this.wqWallets.find(x => x.fits); return x ? x.w.name : ''; },
        get wqIssues() {
            const w = this.walletByName(this.wq.wallet);
            if (!w || !U.num(this.wq.amount)) return [];
            return C.check(w.acct, w, this.wqSvc.dir, U.num(this.wq.amount));
        },
        get wqSummary() {
            const s = this.wqSvc, a = U.num(this.wq.amount), fee = this.wqFee, cost = this.wqCalc.cost;
            const cash = this.wq.cashEffect && s.cash !== 0 ? s.cash * a + fee : 0;
            return {
                wallet: s.dir * a, cash, profit: fee - cost, fee, cost,
                customerPays: s.dir < 0 ? a + fee : fee, customerGets: s.dir > 0 ? Math.max(0, a - fee) : 0
            };
        },
        wqAddAmount(v) { this.wq.amount = U.num(this.wq.amount) + v; },
        async submitWalletQuick(override = false) {
            const q = this.wq;
            if (!q.wallet) return this.showToast('اختر المحفظة', 'error');
            if (!U.num(q.amount)) return this.showToast('أدخل المبلغ', 'error');
            const payload = { wallet: q.wallet, service: q.service, amount: U.num(q.amount), fee: this.wqFee, phone: q.phone, ref: q.ref, notes: q.notes, cashEffect: q.cashEffect, override };
            const res = await this.callApi('walletTransaction', payload);
            if (res && res.success) {
                const svc = this.wqSvc, sum = this.wqSummary;
                this.wq.done = {
                    id: res.id, date: new Date().toISOString(), service: svc.label, dir: svc.dir, wallet: q.wallet, amount: U.num(q.amount), fee: res.fee,
                    phone: q.phone, ref: q.ref, customerPays: sum.customerPays, customerGets: sum.customerGets, balance: res.balance
                };
                this.wq.amount = ''; this.wq.fee = ''; this.wq.feeTouched = false; this.wq.phone = ''; this.wq.ref = ''; this.wq.notes = '';
                this.showToast('تم تسجيل العملية — ربح ' + U.money(U.num(res.fee) - U.num(res.cost)));
                return true;
            }
            if (res && (res.limit || res.duplicate) && this.isAdmin && !override) {
                this.showConfirm((res.error || '') + '. اعتماد العملية رغم ذلك؟', () => this.submitWalletQuick(true));
                return false;
            }
            this.showToast((res && res.error) + (res && res.limit && !this.isAdmin ? ' — اختر محفظة أخرى أو اطلب موافقة المدير' : ''), 'error');
            return false;
        },
        wqNew() { this.wq.done = null; },
        walletReceiptText(r) {
            if (!r) return '';
            return [this.shopName + ' — إيصال ' + r.service, 'رقم العملية: ' + r.id, 'التاريخ: ' + U.datetime(r.date), 'المبلغ: ' + U.money(r.amount), 'العمولة: ' + U.money(r.fee),
                r.dir < 0 ? 'إجمالي المدفوع: ' + U.money(r.customerPays) : 'المبلغ المسلَّم: ' + U.money(r.customerGets),
                r.ref ? 'الرقم المرجعي: ' + r.ref : '', 'شكراً لتعاملكم معنا'].filter(Boolean).join('\n');
        },

        // =================================================================
        // Transfer between wallets / reconciliation / reversal
        // =================================================================
        wTrForm: { from: '', to: '', amount: '', cost: '', notes: '' },
        openWalletTransfer(from) { this.wTrForm = { from: from || '', to: '', amount: '', cost: '', notes: '' }; this.openDialog('walletTransfer'); },
        async submitWalletTransfer(override = false) {
            const f = this.wTrForm;
            if (!f.from || !f.to || f.from === f.to) return this.showToast('اختر محفظتين مختلفتين', 'error');
            if (!U.num(f.amount)) return this.showToast('أدخل المبلغ', 'error');
            const res = await this.callApi('walletTransfer', Object.assign({}, f, { override }));
            if (res && res.success) { this.closeDialog(); this.showToast('تم التحويل من ' + f.from + ' إلى ' + f.to); return; }
            if (res && res.limit && this.isAdmin && !override) return this.showConfirm(res.error + '. تنفيذ التحويل رغم ذلك؟', () => this.submitWalletTransfer(true));
            this.showToast((res && res.error) || 'تعذر التحويل', 'error');
        },
        wRecForm: { wallet: '', actual: '', note: '' },
        openWalletRecon(name) { this.wRecForm = { wallet: name || '', actual: '', note: '' }; this.openDialog('walletRecon'); },
        get wRecDiff() { const f = this.wRecForm; return f.actual === '' ? null : U.num(f.actual) - this.calcWallet(f.wallet).balance; },
        async submitWalletRecon() {
            const f = this.wRecForm;
            if (!f.wallet || f.actual === '') return this.showToast('اختر المحفظة وأدخل الرصيد الفعلي', 'error');
            const res = await this.callApi('reconcileWallet', f);
            if (res && res.success) {
                this.closeDialog();
                this.showToast(res.diff ? 'تمت المطابقة وتسجيل تسوية ' + (res.diff > 0 ? 'زيادة ' : 'عجز ') + U.money(Math.abs(res.diff)) : 'الرصيد مطابق ✔', res.diff ? 'warning' : 'success');
            } else this.showToast((res && res.error) || 'تعذر الحفظ', 'error');
        },
        canReverse(t) { return this.isAdmin && t && !t.Reversed && t.Service !== 'reversal' && !t.Source && !!t.ID; },
        reverseWalletTx(t) {
            if (!this.canReverse(t)) return;
            this.showConfirm('إلغاء الحركة ' + t.ID + ' (' + this.wTxLabel(t) + ' ' + U.money(t.Amount) + ')؟ ستُسجَّل حركة عكسية ويُعاد أثرها على الرصيد والدرج.', async () => {
                const res = await this.callApi('reverseWalletTx', { id: t.ID });
                if (res && res.success) this.showToast('تم إلغاء الحركة'); else this.showToast((res && res.error) || 'تعذر الإلغاء', 'error');
            });
        },

        // =================================================================
        // Report
        // =================================================================
        get walletReport() {
            const { from, to } = this.report;
            const byW = {}, byU = {}, byS = {}, byD = {};
            const tot = { count: 0, inVol: 0, outVol: 0, fees: 0, cost: 0, profit: 0 };
            const add = (map, key, t, s, a) => {
                const x = map[key] = map[key] || { name: key, count: 0, inVol: 0, outVol: 0, fees: 0, cost: 0, profit: 0 };
                x.count++; if (s > 0) x.inVol += a; else x.outVol += a;
                x.fees += U.num(t.Fee); x.cost += U.num(t.Cost); x.profit += U.num(t.Profit_Margin);
            };
            (this.data.Wallets || []).forEach(t => {
                if (!U.inRange(t.Date, from, to) || !this.inBranch(t)) return;
                if (t.Reversed || t.Service === 'reversal' || t.Service === 'adjust' || t.Service === 'opening') return;
                const s = C.sign(t), a = U.num(t.Amount);
                if (!s) return;
                add(byW, C.walletOf(t), t, s, a);
                add(byU, t.User || 'غير محدد', t, s, a);
                add(byS, this.wTxLabel(t) || (t.Source ? 'من عمليات أخرى' : 'أخرى'), t, s, a);
                add(byD, C.dayKey(t.Date), t, s, a);
                tot.count++; if (s > 0) tot.inVol += a; else tot.outVol += a;
                tot.fees += U.num(t.Fee); tot.cost += U.num(t.Cost); tot.profit += U.num(t.Profit_Margin);
            });
            const sort = m => Object.values(m).sort((a, b) => (b.inVol + b.outVol) - (a.inVol + a.outVol));
            const days = Object.values(byD).sort((a, b) => a.name.localeCompare(b.name));
            const maxDay = Math.max(1, ...days.map(d => d.inVol + d.outVol));
            days.forEach(d => { d.percent = (d.inVol + d.outVol) / maxDay * 100; });
            const checks = (this.data.WalletChecks || []).filter(c => U.inRange(c.Date, from, to));
            return { wallets: sort(byW), users: sort(byU), services: sort(byS), days, tot, checks, shortage: U.sum(checks.filter(c => U.num(c.Diff) < 0), c => c.Diff), excess: U.sum(checks.filter(c => U.num(c.Diff) > 0), c => c.Diff) };
        }
    };
})();
