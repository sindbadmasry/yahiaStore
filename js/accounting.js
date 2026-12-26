/* =====================================================================
   Accounting (double entry).
   Every business document already stored (sales, returns, purchases,
   payments, wallet movements, repairs, stock counts...) is turned into a
   balanced journal entry with debit / credit lines on the chart of
   accounts (js/coa.js). Manual entries (JournalEntries) add adjustments.
   Balances the sub-ledgers keep themselves (drawer, wallets, stock value,
   suppliers) are reconciled by one opening entry, so the books always
   agree with what the app shows.
   Reports: trial balance, income statement, balance sheet, VAT, aging.
   ===================================================================== */
window.AccountingMixin = (function () {
    const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
    let movesCache = { v: -1, moves: [] };

    return {
        COA: window.COA,
        acct: { period: 'month', from: U.monthStart(), to: U.monthEnd(), tab: 'trial', agingTab: 'customers', lock: '' },
        jeForm: { date: U.today(), label: '', ref: '', lines: [] },
        acctForm: { code: '', name: '', editing: false },
        moveView: null,
        ledgerView: { code: '', rows: [], opening: 0, closing: 0 },
        custPayForm: { customer: '', amount: '', method: 'Cash', walletName: '', note: '', due: 0 },

        // ------------------------------------------------------------- chart
        get accounts() {
            const sys = COA.ACCOUNTS.map(a => Object.assign({ system: true }, a));
            const custom = (this.data.Accounts || []).filter(a => a.Code && !sys.some(s => s.code === String(a.Code)))
                .map(a => ({ code: String(a.Code), name: a.Name, type: a.Type, active: a.Active !== false, custom: true }));
            return sys.concat(custom).sort((a, b) => a.code.localeCompare(b.code));
        },
        accountName(code) { const a = this.accounts.find(x => x.code === String(code)); return a ? a.name : String(code); },
        accountType(code) { const a = this.accounts.find(x => x.code === String(code)); return a ? a.type : ''; },
        get manualAccounts() { return this.accounts.filter(a => !a.control && a.active !== false); },
        isVat() { return U.num(this.cfg('vat_rate', 0)) > 0; },
        get vatRate() { return Math.min(100, Math.max(0, U.num(this.cfg('vat_rate', 0)))); },
        get lockDate() { return String(this.cfg('lock_date', '') || '').slice(0, 10); },

        // ------------------------------------------------------------- journal entries
        /** All journal entries (cached per data version). Each: { id, date, journal, ref, label, src, lines: [{ a, d, c }] } */
        get moves() {
            if (movesCache.v === this.dataVersion && movesCache.store === this.totalCash) return movesCache.moves;
            const out = [];
            const D = this.data;
            const pay = (method, wallet) => (method === 'Wallet' || wallet ? '1020' : '1010');
            const mv = (id, date, journal, ref, label, lines, src) => {
                const ls = lines.filter(l => r2(l.d) || r2(l.c)).map(l => ({ a: l.a, d: r2(l.d), c: r2(l.c) }));
                if (ls.length) out.push({ id, date, journal, ref, label, lines: ls, src: src || null });
            };
            const dr = (a, v) => (v >= 0 ? { a, d: v, c: 0 } : { a, d: 0, c: -v });
            const cr = (a, v) => (v >= 0 ? { a, d: 0, c: v } : { a, d: -v, c: 0 });

            // sales
            (D.Sales || []).forEach(s => {
                const T = U.num(s.Total), vat = U.num(s.VAT), paid = this.salePaid(s), ref = this.saleRef(s);
                const L = [];
                const funds = s.Funds_Updated !== false;
                if (s.Payment_Type === 'Mixed') this.salePayments(s).forEach(p => L.push(dr(funds ? pay(p.method) : '3020', U.num(p.amount))));
                else if (paid) L.push(dr(funds ? pay(s.Payment_Type === 'Wallet' || (s.Payment_Type === 'Installment' && s.Wallet_Name) ? 'Wallet' : 'Cash') : '3020', paid));
                const rest = r2(T - (s.Payment_Type === 'Mixed' ? U.sum(this.salePayments(s), p => p.amount) : paid));
                if (rest) L.push(dr(s.Payment_Type === 'Installment' ? '1110' : '1100', rest));
                L.push(cr('4010', T - vat), cr('2100', vat));
                const cost = U.sum(this.saleItems(s), it => this.lineCost(it) * U.num(it.qty));
                if (cost) L.push(dr('5010', cost), cr('1200', cost));
                mv('S' + this.saleKey(s), s.Date, 'المبيعات', ref, 'فاتورة ' + ref + ' — ' + (s.Customer || 'عميل نقدي'), L, { form: 'sale', rec: s });
            });
            // installment contracts: interest, penalties, standalone contracts
            const salesByKey = {};
            (D.Sales || []).forEach(s => { salesByKey[this.saleKey(s)] = s; });
            (D.Installments || []).forEach(c => {
                const sched = U.parseJSON(c.Schedule, []) || [];
                const pen = sched.filter(x => x.penalty);
                const penSum = U.sum(pen, x => x.amount);
                const sale = c.Invoice_ID ? salesByKey[c.Invoice_ID] : null;
                if (sale) {
                    const interest = r2(U.num(c.Total) - penSum - (U.num(sale.Total) - this.salePaid(sale)));
                    if (interest) mv('CI' + c.ID, c.Date || sale.Date, 'الأقساط', c.ID, 'فوائد عقد ' + c.ID + ' — ' + (c.Customer || ''), [dr('1110', interest), cr('4300', interest)]);
                } else {
                    const base = r2(U.num(c.Total) - penSum);
                    if (base) mv('CI' + c.ID, c.Date || (sched[0] || {}).dueDate, 'الأقساط', c.ID, 'عقد تقسيط مستقل ' + c.ID + ' — ' + (c.Customer || ''), [dr('1110', base), cr('3010', base)]);
                }
                pen.forEach((x, i) => mv('CP' + c.ID + '-' + i, x.dueDate, 'الأقساط', c.ID, 'غرامة تأخير عقد ' + c.ID, [dr('1110', U.num(x.amount)), cr('4300', U.num(x.amount))]));
            });
            (D.InstPayments || []).forEach(p => mv('IP' + (p.ID || p._i), p.Date, 'الأقساط', p.ID || '', 'تحصيل قسط — عقد ' + (p.Contract_ID || '') + ' — ' + (p.Customer || ''), [dr(pay(p.Method, p.Wallet_Name), U.num(p.Amount)), cr('1110', U.num(p.Amount))]));
            (D.CustPayments || []).forEach(p => mv('CP' + p.ID, p.Date, 'تحصيلات العملاء', p.Doc_No || p.ID, 'تحصيل من العميل ' + (p.Customer || ''), [dr(pay(p.Method, p.Wallet_Name), U.num(p.Amount)), cr('1100', U.num(p.Amount))]));
            // customer returns
            (D.Returns || []).forEach(r => {
                const T = U.num(r.Total), vat = r.VAT !== undefined ? U.num(r.VAT) : 0, cost = U.num(r.Cost);
                const to = r.Refund_Method === 'Debt' ? '1100' : pay(r.Refund_Method, r.Refund_Method === 'Wallet');
                mv('R' + (r.ID || r._i), r.Date, 'المرتجعات', r.Doc_No || r.ID || '', 'مرتجع فاتورة ' + (r.Invoice_ID || '') + ' — ' + (r.Customer || 'عميل نقدي'),
                    [dr('4020', T - vat), dr('2100', vat), cr(to, T), dr('1200', cost), cr('5010', cost)], { form: 'return', rec: r });
            });
            // purchases
            (D.Purchases || []).forEach(p => {
                const T = U.num(p.Total), vat = U.num(p.VAT), paid = U.num(p.Paid !== undefined && p.Paid !== '' ? p.Paid : p.Total);
                mv('P' + p.ID, p.Date, 'المشتريات', p.Doc_No || p.ID, 'مشتريات من ' + this.supplierName(p), [dr('1200', T - vat), dr('1300', vat), cr('1010', paid), cr('2010', T - paid)], { form: 'purchase', rec: p });
            });
            (D.PurchaseReturns || []).forEach(r => {
                const T = U.num(r.Total), vat = U.num(r.VAT);
                mv('PR' + r.ID, r.Date, 'المشتريات', r.Doc_No || r.ID, 'مرتجع مشتريات — ' + (r.Supplier_Name || ''), [dr(r.Refund_Method === 'Cash' ? '1010' : '2010', T), cr('1200', T - vat), cr('1300', vat)]);
            });
            (D.SupplierPayments || []).forEach(p => mv('SP' + p.ID, p.Date, 'المشتريات', p.ID, 'سداد للمورد ' + (p.Supplier_Name || ''), [dr('2010', U.num(p.Amount)), cr(pay(p.Method, p.Wallet_Name), U.num(p.Amount))]));
            // expenses
            (D.Expenses || []).forEach(e => mv('E' + (e.ID || e._i), e.Date, 'المصروفات', e.ID || '', this.expDesc(e), [dr(e.Account || '5100', U.num(e.Amount)), cr(this.expMethod(e) === 'Wallet' ? '1020' : '1010', U.num(e.Amount))]));
            // repairs: revenue when delivered and paid, parts when taken from stock
            (D.Maintenance || []).forEach(m => {
                const P = U.num(m.Paid_Amount), vat = U.num(m.VAT), who = (m.Phone_Type || '') + ' — ' + (m.Client_Name || '');
                const pays = this.maintPays(m);
                pays.forEach(p => {
                    const a = U.num(p.amount);
                    if (!a || p.kind === 'delivery') return;
                    if (p.kind === 'refund') mv('MR' + p.key, p.date, 'الصيانة', m.ID, 'رد عربون إصلاح ' + who, [dr('2060', -a), cr(pay(p.method, p.wallet), -a)]);
                    else if (p.kind === 'deposit') mv('MD' + p.key, p.date, 'الصيانة', m.ID, 'عربون إصلاح ' + who, [dr(pay(p.method, p.wallet), a), cr('2060', a)]);
                    else mv('ML' + p.key, p.date, 'الصيانة', m.ID, 'تحصيل متبقي إصلاح ' + who, [dr(pay(p.method, p.wallet), a), cr('1100', a)]);
                });
                if (m.Collected && P) {
                    if (m.Payments_JSON) {
                        const dep = U.num(m.Deposit), now = U.num(m.Collected_Now), due = r2(P - dep - now);
                        mv('M' + m.ID, m.Collected_Date || m.Delivered_Date || m.Date, 'الصيانة', m.ID, 'إصلاح ' + who, [dr('2060', dep), dr(pay(m.Pay_Method, m.Wallet_Name), now), dr('1100', due), cr('4100', P - vat), cr('2100', vat)], { form: 'maintenance', rec: m });
                    } else mv('M' + m.ID, m.Collected_Date || m.Delivered_Date || m.Date, 'الصيانة', m.ID, 'إصلاح ' + who, [dr(pay(m.Pay_Method, m.Wallet_Name), P), cr('4100', P - vat), cr('2100', vat)]);
                }
                this.maintParts(m).forEach(x => {
                    const v = U.num(x.cost) * U.num(x.qty);
                    const from = x.external ? (x.paid === 'Cash' ? '1010' : x.paid === 'Wallet' ? '1020' : '3020') : '1200';
                    mv('MP' + x.key, x.date || m.Date, 'الصيانة', m.ID, (x.external ? 'قطعة خارجية ' : 'قطعة غيار ') + (x.name || x.code) + ' — ' + (m.Phone_Type || ''), [dr('5020', v), cr(from, v)]);
                });
            });
            // stock counts applied, drawer adjustments
            (D.StockCounts || []).forEach(k => { const v = U.num(k.Diff_Value); if (k.Applied && v) mv('K' + k.ID, k.Date, 'المخزون', k.ID, 'فروقات جرد ' + k.ID, [dr('1200', v), cr('5200', v)]); });
            (D.CashAdjustments || []).forEach(a => { const v = U.num(a.Diff); mv('CA' + a.ID, a.Date, 'الخزينة', a.ID, (a.Note || 'تسوية الدرج') + (a.Store ? ' — ' + a.Store : ''), [dr('1010', v), cr('5220', v)]); });
            // wallet movements of their own (service fees, deposits, transfers, reconciliations)
            (D.Wallets || []).forEach(w => {
                const sign = this.walletTxSign(w);
                if (!sign || w.Source) return; // sale / expense / return... are posted by their own document
                const wd = sign * U.num(w.Amount), cd = U.num(w.Cash_Effect), fee = U.num(w.Fee);
                const rest = r2(wd + cd - fee);
                const other = w.Service === 'adjust' ? '5210' : w.Service === 'opening' ? '3010' : '3020';
                mv('W' + (w.ID || w._i), w.Date, 'المحافظ', w.Ref_No || w.ID || '', (w.Type || '') + ' — ' + (w.Wallet_Name || '') + (w.Notes ? ' (' + w.Notes + ')' : ''), [dr('1020', wd), dr('1010', cd), cr('4200', fee), cr(other, rest)]);
            });
            // HR: salary advances and paid payslips
            (D.EmpTx || []).forEach(t => { if (t.Type === 'advance') mv('EA' + t.ID, t.Date, 'الرواتب', t.ID, 'سلفة — ' + (t.Emp_Name || ''), [dr('1400', U.num(t.Amount)), cr(pay(t.Method, t.Wallet_Name), U.num(t.Amount))]); });
            (D.Payslips || []).forEach(p => mv('PS' + p.ID, p.Date, 'الرواتب', p.ID, 'راتب ' + (p.Month || '') + ' — ' + (p.Emp_Name || ''), [dr('5120', U.num(p.Gross)), cr('1400', U.num(p.Advances)), cr(pay(p.Method, p.Wallet_Name), U.num(p.Net))]));
            // banks: opening balances and every bank movement (the bank book)
            (D.BankAccounts || []).forEach(b => { if (U.num(b.Opening)) mv('BO' + b.Name, b.Created || U.today(), 'البنوك', b.Name, 'رصيد افتتاحي — ' + b.Name, [dr('1030', U.num(b.Opening)), cr('3010', U.num(b.Opening))]); });
            (D.BankTx || []).forEach(t => {
                const A = U.num(t.Amount);
                const other = { deposit: pay(t.Method, t.Wallet_Name), withdraw: pay(t.Method, t.Wallet_Name), fee: '5180', interest: '4900', owner_in: '3020', owner_out: '3020', supplier: '2010', customer: '1100', cheque_in: '1050', cheque_out: '2050', asset: '1500' }[t.Type] || '3020';
                const into = ['deposit', 'interest', 'owner_in', 'customer', 'cheque_in'].includes(t.Type);
                mv('BT' + t.ID, t.Date, 'البنوك', t.ID, (this.bankTypeLabel(t.Type)) + ' — ' + (t.Bank || '') + (t.Note ? ' (' + t.Note + ')' : ''), into ? [dr('1030', A), cr(other, A)] : [dr(other, A), cr('1030', A)]);
            });
            // cheques: received ones settle the customer, issued ones the supplier; bounced / cancelled ones undo it
            (D.Cheques || []).forEach(q => {
                const A = U.num(q.Amount), inn = q.Dir === 'in';
                mv('CQ' + q.ID, q.Date, 'الشيكات', q.Number, (inn ? 'شيك وارد من ' + (q.Customer || '') : 'شيك صادر إلى ' + (q.Supplier_Name || '')) + ' رقم ' + q.Number, inn ? [dr('1050', A), cr('1100', A)] : [dr('2010', A), cr('2050', A)]);
                if (q.Status === 'مرفوض' || q.Status === 'ملغي') mv('CQB' + q.ID, q.Status_Date || q.Date, 'الشيكات', q.Number, (q.Status === 'مرفوض' ? 'رفض' : 'إلغاء') + ' شيك رقم ' + q.Number, inn ? [dr('1100', A), cr('1050', A)] : [dr('2050', A), cr('2010', A)]);
            });
            // fixed assets: purchase, monthly depreciation (derived), disposal
            (D.Assets || []).forEach(a => {
                const cost = U.num(a.Cost);
                const src = { Cash: '1010', Wallet: '1020', Credit: '2900', Owner: '3020' }[a.Pay_Method];
                if (src) mv('FA' + a.ID, a.Date, 'الأصول', a.ID, 'شراء أصل ثابت — ' + a.Name, [dr('1500', cost), cr(src, cost)]);
                const sched = this.assetSchedule(a);
                sched.rows.forEach(r => mv('DEP' + a.ID + '-' + r.month, r.date, 'الأصول', a.ID, 'إهلاك ' + a.Name + ' — ' + r.month, [dr('5300', r.amount), cr('1590', r.amount)]));
                if (a.Status === 'disposed') {
                    const P = U.num(a.Disposal_Amount), acc = sched.accumulated, gain = r2(P - (cost - acc));
                    const L = [dr(pay(a.Disposal_Method, a.Disposal_Wallet), P), dr('1590', acc), cr('1500', cost)];
                    if (gain > 0) L.push(cr('4900', gain)); else if (gain < 0) L.push(dr('5900', -gain));
                    mv('FAD' + a.ID, a.Disposed_Date, 'الأصول', a.ID, 'استبعاد أصل — ' + a.Name, L);
                }
            });
            // manual entries (and the fiscal year closing entries)
            (D.JournalEntries || []).forEach(j => mv('JE' + j.ID, j.Date, j.Closing ? 'إقفال' : 'قيود يدوية', j.Doc_No || j.ID, j.Label || '', (U.parseJSON(j.Lines_JSON, []) || []).map(l => ({ a: String(l.account), d: U.num(l.debit), c: U.num(l.credit) })), { je: j }));

            // opening / reconciliation entry: what the sub-ledgers hold but no document explains
            const bal = {};
            out.forEach(m => m.lines.forEach(l => { bal[l.a] = (bal[l.a] || 0) + l.d - l.c; }));
            const actual = { '1010': this.totalCash, '1020': this.getTotalWalletBalance(), '1200': this.inventoryValuation.tot.cost, '2010': -U.sum(D.Suppliers || [], s => s.Balance) };
            const L = [];
            Object.keys(actual).forEach(a => { const diff = r2(actual[a] - (bal[a] || 0)); if (Math.abs(diff) > 0.009) L.push(dr(a, diff)); });
            if (L.length) {
                const net = r2(U.sum(L, l => l.d - l.c));
                L.push(cr('3010', net));
                const first = out.reduce((m, x) => (x.date && String(x.date) < m ? String(x.date) : m), U.today());
                mv('OPEN', String(first).slice(0, 10) + 'T00:00:00', 'افتتاحي', 'OPEN', 'أرصدة افتتاحية وتسويات غير مقيدة بمستند', L);
            }
            out.forEach(m => { m.day = U.toDayKey(m.date); m.amount = r2(U.sum(m.lines, l => l.d)); if (m.src && m.src.je && m.src.je.Closing) m.closing = true; });
            out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
            movesCache = { v: this.dataVersion, store: this.totalCash, moves: out };
            return out;
        },
        bankTypeLabel(t) { return (Server.BANK_TYPES || {})[t] || t || ''; },
        /** Straight-line depreciation of a fixed asset: one row per month ended, from the month after purchase
            until it is fully depreciated or disposed of. */
        assetSchedule(a) {
            const cost = U.num(a.Cost), base = r2(cost - U.num(a.Salvage)), life = Math.max(1, Math.round(U.num(a.Life_Months)));
            const monthly = r2(base / life);
            const start = new Date(String(a.Date).slice(0, 10) + 'T00:00:00');
            const stop = a.Status === 'disposed' ? String(a.Disposed_Date).slice(0, 10) : U.today();
            const rows = [];
            let acc = 0;
            for (let i = 1; i <= life && !isNaN(start); i++) {
                const key = U.dayKey(new Date(start.getFullYear(), start.getMonth() + i + 1, 0));
                if (key > stop) break;
                const amount = i === life ? r2(base - acc) : Math.min(monthly, r2(base - acc));
                if (amount <= 0) break;
                acc = r2(acc + amount);
                rows.push({ month: key.slice(0, 7), date: key + 'T23:00:00', amount, accumulated: acc, book: r2(cost - acc) });
            }
            return { rows, monthly, accumulated: acc, book: r2(cost - acc), base, life };
        },
        docMove(id) { return this.moves.find(m => m.id === id) || null; },
        showDocMove(id) { const m = this.docMove(id); if (m) { this.moveView = m; this.openDialog('move'); } },
        moveLines(m) { return m.lines.map(l => Object.assign({ name: this.accountName(l.a) }, l)); },
        openMove(m) {
            if (m.src && m.src.form && !m.src.je) return this.openForm(m.src.form, m.src.rec, { _key: this.recKey(m.src.form, m.src.rec), tab: 'lines' });
            this.moveView = m; this.openDialog('move');
        },

        // ------------------------------------------------------------- balances & reports
        setAcctPeriod(p) {
            this.acct.period = p;
            if (p === 'month') { this.acct.from = U.monthStart(); this.acct.to = U.monthEnd(); }
            if (p === 'quarter') { const d = new Date(); const q = Math.floor(d.getMonth() / 3) * 3; this.acct.from = d.getFullYear() + '-' + String(q + 1).padStart(2, '0') + '-01'; this.acct.to = this._quarterEnd(d.getFullYear(), q); }
            if (p === 'year') { this.acct.from = U.yearStart(); this.acct.to = new Date().getFullYear() + '-12-31'; }
            if (p === 'all') { this.acct.from = '2000-01-01'; this.acct.to = U.today(); }
        },
        _quarterEnd(y, q) { const last = new Date(y, q + 3, 0); return y + '-' + String(last.getMonth() + 1).padStart(2, '0') + '-' + String(last.getDate()).padStart(2, '0'); },
        /** Per account: opening (before from), debit and credit in [from, to], closing.
            noClosing: leave the fiscal year closing entries out (income statement of a period). */
        balances(from, to, noClosing) {
            const m = {};
            const get = a => (m[a] = m[a] || { code: a, open: 0, debit: 0, credit: 0 });
            this.moves.forEach(mv => {
                const k = mv.day;
                if (to && k > to) return;
                if (noClosing && mv.closing) return;
                mv.lines.forEach(l => {
                    const x = get(l.a);
                    if (from && k < from) x.open += l.d - l.c;
                    else { x.debit += l.d; x.credit += l.c; }
                });
            });
            return Object.values(m).map(x => {
                const a = this.accounts.find(z => z.code === x.code) || { name: x.code, type: '' };
                const close = x.open + x.debit - x.credit;
                return Object.assign(x, { name: a.name, type: a.type, close: r2(close), open: r2(x.open), debit: r2(x.debit), credit: r2(x.credit) });
            }).sort((a, b) => a.code.localeCompare(b.code));
        },
        get trialBalance() {
            const rows = this.balances(this.acct.from, this.acct.to).filter(r => r.open || r.debit || r.credit);
            const tot = { openD: 0, openC: 0, debit: 0, credit: 0, closeD: 0, closeC: 0 };
            rows.forEach(r => {
                tot.openD += Math.max(0, r.open); tot.openC += Math.max(0, -r.open);
                tot.debit += r.debit; tot.credit += r.credit;
                tot.closeD += Math.max(0, r.close); tot.closeC += Math.max(0, -r.close);
            });
            Object.keys(tot).forEach(k => { tot[k] = r2(tot[k]); });
            return { rows, tot, balanced: Math.abs(tot.debit - tot.credit) < 0.01 && Math.abs(tot.closeD - tot.closeC) < 0.01 };
        },
        /** Income statement for [from, to]. */
        get incomeStatement() {
            const rows = this.balances(this.acct.from, this.acct.to, true);
            const net = r => r2(r.credit - r.debit); // income positive
            const pick = (type, sign) => rows.filter(r => r.type === type && (r.debit || r.credit)).map(r => ({ code: r.code, name: r.name, amount: sign * net(r) }));
            const income = pick('income', 1), expense = pick('expense', -1);
            const cogs = expense.filter(r => ['5010', '5020'].includes(r.code));
            const opex = expense.filter(r => !['5010', '5020'].includes(r.code));
            const revenue = r2(U.sum(income, r => r.amount)), cost = r2(U.sum(cogs, r => r.amount)), other = r2(U.sum(opex, r => r.amount));
            return { income, cogs, opex, revenue, cost, gross: r2(revenue - cost), expenses: other, net: r2(revenue - cost - other) };
        },
        /** Balance sheet at `to`. */
        get balanceSheet() {
            const rows = this.balances('', this.acct.to);
            const side = type => rows.filter(r => r.type === type && r.close).map(r => ({ code: r.code, name: r.name, amount: COA.debitNormal(type) ? r.close : -r.close }));
            const assets = side('asset'), liabilities = side('liability'), equity = side('equity');
            const earnings = r2(-U.sum(rows.filter(r => r.type === 'income' || r.type === 'expense'), r => r.close));
            const tA = r2(U.sum(assets, r => r.amount)), tL = r2(U.sum(liabilities, r => r.amount)), tE = r2(U.sum(equity, r => r.amount) + earnings);
            return { assets, liabilities, equity, earnings, tA, tL, tE, balanced: Math.abs(tA - tL - tE) < 0.01 };
        },
        /** VAT: output (sales, repairs) − input (purchases), by month of the period. */
        get vatReport() {
            const { from, to } = this.acct;
            const months = {};
            let out = 0, inp = 0, salesBase = 0, purBase = 0;
            this.moves.forEach(m => {
                if (m.day < from || m.day > to) return;
                const mo = m.day.slice(0, 7);
                const x = months[mo] = months[mo] || { month: mo, out: 0, inp: 0 };
                m.lines.forEach(l => {
                    if (l.a === '2100') { x.out += l.c - l.d; out += l.c - l.d; }
                    if (l.a === '1300') { x.inp += l.d - l.c; inp += l.d - l.c; }
                    if (['4010', '4020', '4100'].includes(l.a)) salesBase += l.c - l.d;
                    if (l.a === '1200' && ['المشتريات'].includes(m.journal)) purBase += l.d - l.c;
                });
            });
            const rows = Object.values(months).filter(x => x.out || x.inp).sort((a, b) => a.month.localeCompare(b.month)).map(x => Object.assign(x, { out: r2(x.out), inp: r2(x.inp), net: r2(x.out - x.inp) }));
            return { rows, out: r2(out), inp: r2(inp), net: r2(out - inp), salesBase: r2(salesBase), purBase: r2(purBase), rate: this.vatRate };
        },
        /** Ledger of one account over the report period, with a running balance. */
        openAccountLedger(code) {
            const { from, to } = this.acct;
            const type = this.accountType(code);
            const sgn = COA.debitNormal(type) ? 1 : -1;
            let opening = 0; const rows = [];
            this.moves.forEach(m => {
                if (m.day > to) return;
                m.lines.filter(l => l.a === code).forEach(l => {
                    if (m.day < from) opening += l.d - l.c;
                    else rows.push({ m, date: m.date, ref: m.ref, label: m.label, journal: m.journal, d: l.d, c: l.c });
                });
            });
            let bal = opening;
            rows.forEach(r => { bal += r.d - r.c; r.balance = r2(sgn * bal); });
            this.ledgerView = { code, name: this.accountName(code), rows: rows.reverse(), opening: r2(sgn * opening), closing: r2(sgn * bal), debit: r2(U.sum(rows, r => r.d)), credit: r2(U.sum(rows, r => r.c)) };
            this.openDialog('ledger');
        },
        /** Monthly comparative income statement (up to the last 12 months of the period). */
        get incomeCompare() {
            const { from, to } = this.acct;
            const months = [];
            let d = new Date(from.slice(0, 7) + '-01T00:00:00');
            const end = to.slice(0, 7);
            const first = this.moves.length ? this.moves[0].day.slice(0, 7) : end;
            while (U.dayKey(d).slice(0, 7) <= end && months.length < 400) { const k = U.dayKey(d).slice(0, 7); if (k >= first) months.push(k); d.setMonth(d.getMonth() + 1); }
            const cols = months.slice(-12);
            const acc = {};
            this.moves.forEach(m => {
                const mo = m.day.slice(0, 7);
                if (m.closing || !cols.includes(mo) || m.day < from || m.day > to) return;
                m.lines.forEach(l => {
                    const t = this.accountType(l.a);
                    if (t !== 'income' && t !== 'expense') return;
                    const x = acc[l.a] = acc[l.a] || { code: l.a, name: this.accountName(l.a), type: t, v: {} };
                    x.v[mo] = (x.v[mo] || 0) + (t === 'income' ? l.c - l.d : l.d - l.c);
                });
            });
            const rows = Object.values(acc).sort((a, b) => a.code.localeCompare(b.code));
            rows.forEach(r => { r.total = r2(U.sum(cols, c => r.v[c] || 0)); cols.forEach(c => { r.v[c] = r2(r.v[c] || 0); }); });
            const sum = (list, c) => r2(U.sum(list, r => (c ? r.v[c] : r.total)));
            const inc = rows.filter(r => r.type === 'income'), cogs = rows.filter(r => r.type === 'expense' && ['5010', '5020'].includes(r.code)), opex = rows.filter(r => r.type === 'expense' && !['5010', '5020'].includes(r.code));
            const line = fn => { const o = { v: {} }; cols.forEach(c => { o.v[c] = fn(c); }); o.total = fn(null); return o; };
            const rev = line(c => sum(inc, c)), cost = line(c => sum(cogs, c)), ex = line(c => sum(opex, c));
            const pick = (o, c) => (c ? o.v[c] : o.total);
            const gross = line(c => r2(pick(rev, c) - pick(cost, c))), net = line(c => r2(pick(rev, c) - pick(cost, c) - pick(ex, c)));
            const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
            return { cols, labels: cols.map(c => MONTHS[Number(c.slice(5, 7)) - 1] + ' ' + c.slice(2, 4)), inc, cogs, opex, rev, cost, ex, gross, net };
        },
        /** Cash flow statement (direct method) for cash + wallets over the period. */
        get cashFlow() {
            const { from, to } = this.acct;
            const CASH = ['1010', '1020', '1030'];
            const cat = code => {
                const t = this.accountType(code);
                if (code === '2900' || t === 'equity') return 'fin';
                if (/^1[5-9]/.test(code)) return 'inv';
                return 'op';
            };
            const LABELS = { op: 'الأنشطة التشغيلية', inv: 'الأنشطة الاستثمارية', fin: 'الأنشطة التمويلية' };
            let opening = 0;
            const sec = { op: {}, inv: {}, fin: {} };
            this.moves.forEach(m => {
                if (m.day > to) return;
                const cash = U.sum(m.lines.filter(l => CASH.includes(l.a)), l => l.d - l.c);
                if (m.day < from || m.id === 'OPEN') { opening += cash; return; }
                if (Math.abs(cash) < 0.005) return;
                const other = m.lines.filter(l => !CASH.includes(l.a));
                if (!other.length) return; // drawer <-> wallet
                const weight = U.sum(other, l => Math.abs(l.d - l.c)) || 1;
                other.forEach(l => {
                    const share = cash * Math.abs(l.d - l.c) / weight;
                    const c = cat(l.a);
                    const key = c === 'op' ? m.journal : this.accountName(l.a);
                    const x = sec[c][key] = sec[c][key] || { label: key, in: 0, out: 0 };
                    if (share >= 0) x.in += share; else x.out -= share;
                });
            });
            const sections = Object.keys(sec).map(k => {
                const rows = Object.values(sec[k]).map(x => ({ label: x.label, in: r2(x.in), out: r2(x.out), net: r2(x.in - x.out) })).sort((a, b) => b.net - a.net);
                return { key: k, label: LABELS[k], rows, net: r2(U.sum(rows, r => r.net)) };
            });
            const change = r2(U.sum(sections, s => s.net));
            const flat = [];
            sections.forEach(sc => {
                flat.push({ kind: 'head', label: sc.label });
                sc.rows.forEach(r => flat.push(Object.assign({ kind: 'row' }, r)));
                flat.push({ kind: 'total', label: 'صافي التدفق من ' + sc.label, in: r2(U.sum(sc.rows, r => r.in)), out: r2(U.sum(sc.rows, r => r.out)), net: sc.net });
            });
            return { sections, flat, opening: r2(opening), change, closing: r2(opening + change) };
        },
        /** Key financial ratios for the period / at its end. */
        get finRatios() {
            const is = this.incomeStatement;
            const bal = {}; this.balances('', this.acct.to).forEach(b => { bal[b.code] = b.close; });
            const open = {}; this.balances('', U.addDays(this.acct.from, -1)).forEach(b => { open[b.code] = b.close; });
            const g = c => U.num(bal[c]);
            const curA = g('1010') + g('1020') + g('1030') + g('1050') + g('1100') + g('1110') + g('1200') + g('1300') + g('1400');
            const curL = -(g('2010') + g('2050') + g('2100') + g('2900'));
            const days = Math.max(1, Math.round((new Date(this.acct.to) - new Date(this.acct.from)) / 86400000) + 1);
            const avgInv = (U.num(open['1200']) + g('1200')) / 2;
            const cogs = U.sum(is.cogs, r => r.amount);
            const turnover = avgInv > 0 ? cogs / avgInv : 0;
            const sales = is.revenue;
            const equity = this.balanceSheet.tE;
            const pct = (a, b) => (b ? r2(a / b * 100) : null);
            const R = (label, value, unit, hint, good) => ({ label, value, unit, hint, good });
            return [
                R('هامش مجمل الربح', pct(is.gross, sales), '%', 'مجمل الربح ÷ صافي الإيرادات', v => v >= 20),
                R('هامش صافي الربح', pct(is.net, sales), '%', 'صافي الربح ÷ صافي الإيرادات', v => v >= 5),
                R('نسبة المصروفات للإيرادات', pct(is.expenses, sales), '%', 'المصروفات التشغيلية ÷ الإيرادات', v => v <= 25),
                R('نسبة التداول', curL > 0 ? r2(curA / curL) : null, 'مرة', 'الأصول المتداولة ÷ الخصوم المتداولة (الأفضل أكبر من 1.5)', v => v >= 1.5),
                R('نسبة السيولة السريعة', curL > 0 ? r2((curA - g('1200')) / curL) : null, 'مرة', 'الأصول المتداولة بدون المخزون ÷ الخصوم المتداولة', v => v >= 1),
                R('دوران المخزون', turnover ? r2(turnover) : null, 'مرة', 'تكلفة المبيعات ÷ متوسط المخزون خلال الفترة', v => v >= days / 90),
                R('متوسط أيام بقاء المخزون', turnover ? Math.round(days / turnover) : null, 'يوم', 'عدد الأيام التي يبقاها الصنف في المخزن قبل بيعه', v => v <= 90),
                R('متوسط أيام التحصيل', sales > 0 ? Math.round((g('1100') + g('1110')) / sales * days) : null, 'يوم', 'مديونيات العملاء ÷ المبيعات × أيام الفترة', v => v <= 45),
                R('متوسط أيام السداد للموردين', cogs > 0 ? Math.round(-g('2010') / cogs * days) : null, 'يوم', 'أرصدة الموردين ÷ تكلفة المبيعات × أيام الفترة', () => true),
                R('العائد على حقوق الملكية', pct(is.net, equity), '%', 'صافي ربح الفترة ÷ حقوق الملكية', v => v > 0),
                R('نسبة الديون إلى حقوق الملكية', equity ? r2(curL / equity) : null, 'مرة', 'إجمالي الخصوم ÷ حقوق الملكية (الأفضل أقل من 1)', v => v < 1)
            ].map(r => Object.assign(r, { ok: r.value === null ? null : !!r.good(r.value) }));
        },
        /** General ledger: every account with movement in the period, its lines and running balance. */
        get generalLedger() {
            const { from, to } = this.acct;
            const acc = {};
            this.moves.forEach(m => {
                if (m.day > to) return;
                m.lines.forEach(l => {
                    const x = acc[l.a] = acc[l.a] || { code: l.a, open: 0, rows: [] };
                    if (m.day < from) x.open += l.d - l.c; else x.rows.push({ m, date: m.date, ref: m.ref, label: m.label, journal: m.journal, d: l.d, c: l.c });
                });
            });
            return Object.values(acc).filter(x => x.rows.length).sort((a, b) => a.code.localeCompare(b.code)).map(x => {
                let bal = x.open;
                x.rows.forEach(r => { bal += r.d - r.c; r.balance = r2(bal); });
                return { code: x.code, name: this.accountName(x.code), open: r2(x.open), rows: x.rows, debit: r2(U.sum(x.rows, r => r.d)), credit: r2(U.sum(x.rows, r => r.c)), close: r2(bal) };
            });
        },
        glOpen: {},
        get chartRows() {
            const bal = {}; this.balances('', U.today()).forEach(b => { bal[b.code] = b.close; });
            return this.accounts.map(a => Object.assign({}, a, { typeLabel: COA.TYPES[a.type] || a.type, balance: r2((COA.debitNormal(a.type) ? 1 : -1) * (bal[a.code] || 0)) }));
        },

        // ------------------------------------------------------------- manual entries & accounts
        newJournalEntry() {
            this.jeForm = { date: U.today(), label: '', ref: '', lines: [{ account: '', debit: '', credit: '', note: '' }, { account: '', debit: '', credit: '', note: '' }] };
            this.openDialog('je');
        },
        get jeTotals() { const l = this.jeForm.lines; const d = r2(U.sum(l, x => x.debit)), c = r2(U.sum(l, x => x.credit)); return { d, c, diff: r2(d - c) }; },
        async submitJournalEntry() {
            const f = this.jeForm, t = this.jeTotals;
            if (!f.label.trim()) return this.showToast('اكتب بيان القيد', 'error');
            if (!t.d || t.diff) return this.showToast('القيد غير متوازن: الفرق ' + U.money(t.diff), 'error');
            const res = await this.callApi('saveJournalEntry', { date: f.date, label: f.label, ref: f.ref, lines: f.lines.map(l => ({ account: l.account, debit: U.num(l.debit), credit: U.num(l.credit), note: l.note })) });
            if (res && res.success) { this.closeDialog(); this.showToast('تم ترحيل القيد ' + (res.docNo || '')); }
            else this.showToast((res && res.error) || 'تعذر ترحيل القيد', 'error');
        },
        reverseJournalEntry(j) {
            this.showConfirm('عكس القيد ' + (j.Doc_No || j.ID) + '؟ سيُسجَّل قيد عكسي بتاريخ اليوم.', async () => {
                const res = await this.callApi('reverseJournalEntry', { id: j.ID });
                if (res && res.success) this.showToast('تم عكس القيد'); else this.showToast((res && res.error) || 'تعذر العكس', 'error');
            });
        },
        newAccount() { this.acctForm = { code: '', name: '', editing: false }; this.openDialog('account'); },
        editAccount(a) { if (!a.custom) return this.openAccountLedger(a.code); this.acctForm = { code: a.code, name: a.name, editing: true }; this.openDialog('account'); },
        async submitAccount() {
            const res = await this.callApi('saveAccount', this.acctForm);
            if (res && res.success) { this.closeDialog(); this.showToast('تم حفظ الحساب'); }
            else this.showToast((res && res.error) || 'تعذر الحفظ', 'error');
        },
        async saveLockDate(v) {
            if (v && v > U.today()) return this.showToast('تاريخ الإقفال لا يكون في المستقبل', 'error');
            await this.setCfg('lock_date', v || '', v ? 'تم إقفال الفترة حتى ' + v : 'تم فتح كل الفترات');
        },

        // ------------------------------------------------------------- customer payments
        customerCreditDue(name) {
            const due = U.sum((this.data.Sales || []).filter(s => s.Customer === name), s => this.saleDue(s));
            const paid = U.sum((this.data.CustPayments || []).concat(this.custSettlements).filter(p => p.Customer === name), p => p.Amount);
            const ret = U.sum((this.data.Returns || []).filter(r => r.Customer === name && r.Refund_Method === 'Debt'), r => r.Total);
            return r2(due - paid - ret);
        },
        openCustPay(name) {
            const due = Math.max(0, this.customerCreditDue(name));
            this.custPayForm = { customer: name || '', amount: due || '', method: 'Cash', walletName: '', note: '', due };
            this.openDialog('custPay');
        },
        async submitCustPay() {
            const f = this.custPayForm;
            if (!f.customer) return this.showToast('حدد العميل', 'error');
            if (U.num(f.amount) <= 0) return this.showToast('أدخل المبلغ', 'error');
            const res = await this.callApi('receiveCustomerPayment', { customer: f.customer, amount: U.num(f.amount), method: f.method, walletName: f.walletName, note: f.note });
            if (res && res.success) { this.closeDialog(); this.showToast('تم تحصيل ' + U.money(f.amount) + ' من ' + f.customer); }
            else this.showToast((res && res.error) || 'تعذر التحصيل', 'error');
        },

        // ------------------------------------------------------------- debt aging
        AGING_BUCKETS: [['notDue', 'غير مستحق'], ['b30', '0 - 30 يوم'], ['b60', '31 - 60'], ['b90', '61 - 90'], ['old', 'أكثر من 90']],
        _bucket(days) { return days < 0 ? 'notDue' : days <= 30 ? 'b30' : days <= 60 ? 'b60' : days <= 90 ? 'b90' : 'old'; },
        /** Allocate credits to the oldest debits first; returns open debits [{ date, amount }]. */
        _fifo(debits, credit) {
            debits.sort((a, b) => String(a.date).localeCompare(String(b.date)));
            let left = credit;
            return debits.map(x => { const use = Math.min(x.amount, Math.max(0, left)); left -= use; return { date: x.date, due: x.due, amount: r2(x.amount - use) }; }).filter(x => x.amount > 0.009);
        },
        _agingRow(name, open, extra) {
            const today = U.today();
            const row = { name, notDue: 0, b30: 0, b60: 0, b90: 0, old: 0, total: 0, oldest: '' };
            open.forEach(x => {
                const ref = U.toDayKey(x.due || x.date);
                const days = Math.round((new Date(today) - new Date(ref)) / 86400000);
                row[this._bucket(days)] += x.amount; row.total += x.amount;
                if (!row.oldest || ref < row.oldest) row.oldest = ref;
            });
            Object.keys(row).forEach(k => { if (typeof row[k] === 'number') row[k] = r2(row[k]); });
            return Object.assign(row, extra || {});
        },
        get customerAging() {
            const names = new Set();
            (this.data.Sales || []).forEach(s => { if (this.saleDue(s) > 0) names.add(s.Customer); });
            (this.data.Installments || []).forEach(c => { if (this.contractRemaining(c) > 0) names.add(c.Customer); });
            const rows = [];
            names.forEach(name => {
                if (!name) return;
                const debits = (this.data.Sales || []).filter(s => s.Customer === name && this.saleDue(s) > 0).map(s => ({ date: s.Date, amount: this.saleDue(s) }));
                const credit = U.sum((this.data.CustPayments || []).concat(this.custSettlements).filter(p => p.Customer === name), p => p.Amount) + U.sum((this.data.Returns || []).filter(r => r.Customer === name && r.Refund_Method === 'Debt'), r => r.Total);
                const open = this._fifo(debits, credit);
                (this.data.Installments || []).filter(c => c.Customer === name).forEach(c => this.generateInstallmentSchedule(c).forEach(x => {
                    const left = r2(U.num(x.amount) - U.num(x.paidAmount));
                    if (x.status !== 'Paid' && left > 0) open.push({ date: x.dueDate, due: x.dueDate, amount: left });
                }));
                const row = this._agingRow(name, open, { phone: this.customerPhone ? this.customerPhone(name) : '' });
                if (row.total > 0.009) rows.push(row);
            });
            return this._agingTotals(rows.sort((a, b) => b.total - a.total));
        },
        get supplierAging() {
            const rows = [];
            (this.data.Suppliers || []).forEach(sup => {
                const mine = x => x.Supplier_ID == sup.ID || x.Supplier_Name == sup.Name;
                const debits = (this.data.Purchases || []).filter(mine).map(p => ({ date: p.Date, amount: r2(U.num(p.Total) - U.num(p.Paid !== undefined && p.Paid !== '' ? p.Paid : p.Total)) })).filter(x => x.amount > 0);
                const credit = U.sum((this.data.SupplierPayments || []).filter(mine), p => p.Amount) + U.sum((this.data.PurchaseReturns || []).filter(r => r.Refund_Method !== 'Cash' && mine(r)), r => r.Total);
                const open = this._fifo(debits, credit);
                // balance the app keeps but no invoice explains (opening balance)
                const diff = r2(U.num(sup.Balance) - U.sum(open, x => x.amount));
                if (diff > 0.009) open.push({ date: sup.Created || '2000-01-01', amount: diff });
                const row = this._agingRow(sup.Name, open, { id: sup.ID });
                if (row.total > 0.009) rows.push(row);
            });
            return this._agingTotals(rows.sort((a, b) => b.total - a.total));
        },
        _agingTotals(rows) {
            const tot = { notDue: 0, b30: 0, b60: 0, b90: 0, old: 0, total: 0 };
            rows.forEach(r => Object.keys(tot).forEach(k => { tot[k] += r[k]; }));
            Object.keys(tot).forEach(k => { tot[k] = r2(tot[k]); });
            return { rows, tot };
        }
    };
})();
