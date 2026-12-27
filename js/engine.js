/* =====================================================================
   View engine: Odoo-like search (filters / group by / free text facets),
   list & kanban rendering data, sorting, grouping, pagination, export.
   Every "action" in js/registry.js is rendered by this engine.
   ===================================================================== */
(function () {
    const memo = new Map();
    const ids = new WeakMap(); let idSeq = 0; // actionId -> { sig, val }   (not reactive on purpose)
    const LIMIT = 80;
    const DATE_FILTERS = [
        { id: '_d_today', label: 'اليوم', group: '_date', range: () => [U.today(), U.today()] },
        { id: '_d_week', label: 'هذا الأسبوع', group: '_date', range: () => [U.weekStart(), U.weekEnd()] },
        { id: '_d_month', label: 'هذا الشهر', group: '_date', range: () => [U.monthStart(), U.monthEnd()] },
        { id: '_d_30', label: 'آخر 30 يوماً', group: '_date', range: () => [U.addDays(U.today(), -29), U.today()] },
        { id: '_d_year', label: 'هذا العام', group: '_date', range: () => [U.yearStart(), U.today()] }
    ];

    window.EngineMixin = {
        searchStates: {},
        searchPanelOpen: false,

        initEngine() {
            const mobile = window.matchMedia('(max-width: 767.98px)').matches;
            const states = {};
            Object.values(this.actions).forEach(a => {
                if (!a.columns && !a.kanban) return;
                const views = a.views || ['list'];
                states[a.id] = {
                    query: '',
                    terms: [],
                    filters: [...(a.defaultFilters || [])],
                    chip: a.chips ? (a.chips.def || '') : '',
                    groupBy: a.defaultGroupBy ? [a.defaultGroupBy] : [],
                    view: (mobile && views.includes('kanban')) ? 'kanban' : (a.defaultView || views[0]),
                    sort: a.defaultSort ? { ...a.defaultSort } : null,
                    page: 0,
                    open: {},
                    selected: {},
                    graph: { type: 'bar', measure: '__count', groupBy: '' },
                    pivot: { row: '', col: '', measure: '__count' }
                };
            });
            this.searchStates = states;
        },

        /** Stable identity key for x-for (records may lack an id column). */
        rid(r) {
            if (!r || typeof r !== 'object') return String(r);
            let v = ids.get(r);
            if (!v) { v = ++idSeq; ids.set(r, v); }
            return v;
        },
        searchState(id) { return this.searchStates[id]; },
        get ca() { const c = this.current; return c && c.kind === 'action' ? this.actions[c.action] : null; },
        get cs() { const a = this.ca; return a ? this.searchStates[a.id] : null; },

        allFilters(a) {
            const list = [...(a.filters || [])];
            if (a.dateField) list.push(...DATE_FILTERS);
            return list;
        },
        filterGroups(a) {
            // [[filter, filter], [filter]] — groups render separated in the dropdown
            const groups = []; let last = null;
            this.allFilters(a).forEach(f => {
                const g = f.group || f.id;
                if (g !== last || !groups.length) { groups.push([]); last = g; }
                groups[groups.length - 1].push(f);
            });
            // Merge consecutive single-groups without explicit group into one visual block
            return groups;
        },

        // ---------- Facets ----------
        get facets() {
            const a = this.ca, st = this.cs;
            if (!a || !st) return [];
            const out = [];
            const all = this.allFilters(a);
            const byGroup = {};
            st.filters.forEach(id => {
                const f = all.find(x => x.id === id); if (!f) return;
                const g = f.group || f.id;
                (byGroup[g] = byGroup[g] || []).push(f);
            });
            Object.keys(byGroup).forEach(g => out.push({ kind: 'filter', key: g, label: byGroup[g].map(f => f.label).join(' أو '), icon: 'fa-filter' }));
            if (st.groupBy.length) {
                out.push({ kind: 'groupby', key: 'gb', label: st.groupBy.map(id => ((a.groupBys || []).find(g => g.id === id) || {}).label).join(' > '), icon: 'fa-layer-group' });
            }
            st.terms.forEach((t, i) => out.push({ kind: 'term', key: 't' + i, index: i, label: t, icon: 'fa-magnifying-glass' }));
            return out;
        },
        removeFacet(f) {
            const a = this.ca, st = this.cs;
            if (f.kind === 'filter') {
                const all = this.allFilters(a);
                st.filters = st.filters.filter(id => { const x = all.find(y => y.id === id); return x && (x.group || x.id) !== f.key; });
            } else if (f.kind === 'groupby') st.groupBy = [];
            else if (f.kind === 'term') st.terms.splice(f.index, 1);
            st.page = 0;
        },
        removeLastFacet() {
            const st = this.cs;
            if (!st || st.query) return;
            const f = this.facets; if (f.length) this.removeFacet(f[f.length - 1]);
        },
        commitQuery() {
            const st = this.cs;
            if (!st) return;
            const q = st.query.trim();
            if (q) { st.terms.push(q); st.query = ''; st.page = 0; }
        },
        toggleFilter(id) {
            const st = this.cs;
            const i = st.filters.indexOf(id);
            if (i >= 0) st.filters.splice(i, 1);
            else {
                // date filters are exclusive between themselves (simpler than Odoo's multi-period)
                if (id.startsWith('_d_')) st.filters = st.filters.filter(x => !x.startsWith('_d_'));
                st.filters.push(id);
            }
            st.page = 0;
        },
        toggleGroupBy(id) {
            const st = this.cs;
            st.groupBy = st.groupBy[0] === id ? [] : [id];
            st.open = {};
            st.page = 0;
        },
        setView(v) { const st = this.cs; if (st) { st.view = v; st.page = 0; } },
        sortBy(col) {
            if (col.sortable === false) return;
            const st = this.cs;
            if (st.sort && st.sort.key === col.key) st.sort.dir = st.sort.dir === 'asc' ? 'desc' : 'asc';
            else st.sort = { key: col.key, dir: col.type === 'money' || col.type === 'number' ? 'desc' : 'asc' };
        },
        toggleGroupOpen(key) { const st = this.cs; st.open[key] = !st.open[key]; },
        pageNext() { const p = this.processed; if (p.offset + p.limit < p.total) this.cs.page++; },
        pagePrev() { if (this.cs.page > 0) this.cs.page--; },

        // ---------- Columns ----------
        /** Chips with counts, counted on what the search leaves (before the chip itself). */
        get chipList() {
            const a = this.ca, st = this.cs;
            if (!a || !a.chips || !st) return [];
            const terms = [...st.terms, st.query].map(t => U.norm(t.trim())).filter(Boolean), fields = a.searchFields || [];
            const recs = (a.records() || []).filter(r => this.inBranch(r) && (!terms.length || terms.every(t => fields.some(f => U.norm(typeof f === 'function' ? f(r) : r[f]).includes(t)))));
            const n = {}; recs.forEach(r => { const k = a.chips.fn(r); n[k] = (n[k] || 0) + 1; });
            return [{ v: '', t: a.chips.all || 'الكل', n: recs.length }].concat(a.chips.order.map(v => ({ v, t: v, n: n[v] || 0, cls: a.chips.cls ? a.chips.cls(v) : '' })));
        },
        setChip(v) { if (this.cs) { this.cs.chip = v; this.cs.page = 0; } },
        /** Index of the first column a phone shows: grouped rows put their label there too. */
        mobileFirstCol(a) { const i = this.visibleColumns(a).findIndex(c => c.mobile !== false); return i < 0 ? 0 : i; },
        visibleColumns(a) {
            return (a.columns || []).filter(c => (!c.admin || this.isAdmin) && (!c.cost || this.seeCost) && (!c.feature || this.feat(c.feature)));
        },
        cellValue(col, r) { if (!r) return ''; try { return col.value ? col.value(r) : r[col.key]; } catch (e) { return ''; } },
        /** Guarded kanban field accessor (Alpine may re-evaluate a card during teardown). */
        kb(field, r) {
            const k = this.ca && this.ca.kanban;
            if (!k || !k[field] || !r) return '';
            try { return k[field](r); } catch (e) { return ''; }
        },
        rbShow(r) { const b = this.ca && this.ca.rowButton; if (!b || !r) return false; try { return b.show(r); } catch (e) { return false; } },
        cellText(col, r) {
            const v = this.cellValue(col, r);
            switch (col.type) {
                case 'money': return U.money(v);
                case 'number': return U.int(v);
                case 'date': return U.date(v);
                case 'datetime': return U.datetime(v);
                case 'badge': return (col.badge ? col.badge(r) : { text: v }).text;
                default: return v == null || v === '' ? '' : String(v);
            }
        },
        cellBadge(col, r) { if (!r) return { text: '', cls: '' }; try { return col.badge ? col.badge(r) : { text: this.cellValue(col, r), cls: '' }; } catch (e) { return { text: '', cls: '' }; } },
        isNumCol(col) { return col.type === 'money' || col.type === 'number'; },
        colSum(col, rows) { return U.sum(rows, r => this.cellValue(col, r)); },
        fmtAgg(col, v) { return col.type === 'money' ? U.money(v) : U.int(v); },

        // ---------- Processing (memoised per data version + search state) ----------
        get processed() {
            const a = this.ca, st = this.cs;
            if (!a || !st) return { rows: [], groups: null, total: 0, offset: 0, limit: LIMIT, all: [] };
            const sig = JSON.stringify([this.dataVersion, this.currentStore, this.branchFilter, st.query, st.terms, st.filters, st.chip, st.view, st.groupBy, st.sort, st.page, a.sig ? a.sig() : 0]);
            const m = memo.get(a.id);
            if (m && m.sig === sig) return m.val;

            let recs = (a.records() || []).filter(r => this.inBranch(r));
            // free text (committed terms AND live query)
            const terms = [...st.terms, st.query].map(t => U.norm(t.trim())).filter(Boolean);
            if (terms.length) {
                const fields = a.searchFields || [];
                recs = recs.filter(r => terms.every(t => fields.some(f => U.norm(typeof f === 'function' ? f(r) : r[f]).includes(t))));
            }
            // status chips (a one-tap filter bar above the records)
            if (a.chips && st.chip && (st.view === 'list' || st.view === 'kanban')) recs = recs.filter(r => a.chips.fn(r) === st.chip);
            // filters: OR inside a group, AND across groups
            if (st.filters.length) {
                const all = this.allFilters(a);
                const groups = {};
                st.filters.forEach(id => { const f = all.find(x => x.id === id); if (f) (groups[f.group || f.id] = groups[f.group || f.id] || []).push(f); });
                recs = recs.filter(r => Object.values(groups).every(fs => fs.some(f => {
                    if (f.range) { const [from, to] = f.range(); return U.inRange(typeof a.dateField === 'function' ? a.dateField(r) : r[a.dateField], from, to); }
                    return f.fn(r);
                })));
            }
            // sort
            if (st.sort) {
                const col = (a.columns || []).find(c => c.key === st.sort.key) || { key: st.sort.key };
                const dir = st.sort.dir === 'asc' ? 1 : -1;
                const isNum = this.isNumCol(col);
                const isDate = col.type === 'date' || col.type === 'datetime';
                recs = [...recs].sort((x, y) => {
                    let vx = this.cellValue(col, x), vy = this.cellValue(col, y);
                    if (isNum) return (U.num(vx) - U.num(vy)) * dir;
                    if (isDate) { vx = new Date(vx).getTime() || 0; vy = new Date(vy).getTime() || 0; return (vx - vy) * dir; }
                    return String(vx ?? '').localeCompare(String(vy ?? ''), 'ar') * dir;
                });
            }
            let groups = null;
            if (st.groupBy.length) {
                const gb = (a.groupBys || []).find(g => g.id === st.groupBy[0]);
                if (gb) {
                    const map = new Map();
                    recs.forEach(r => {
                        const k = String(gb.fn(r) ?? 'غير محدد') || 'غير محدد';
                        if (!map.has(k)) map.set(k, []);
                        map.get(k).push(r);
                    });
                    groups = Array.from(map.entries()).map(([key, rows]) => ({ key, label: key, rows, count: rows.length }));
                    if (gb.order) groups.sort((g1, g2) => gb.order.indexOf(g1.key) - gb.order.indexOf(g2.key));
                    else if (gb.sortDesc) groups.sort((g1, g2) => g2.key.localeCompare(g1.key));
                    else groups.sort((g1, g2) => g1.key.localeCompare(g2.key, 'ar'));
                }
            }
            const total = recs.length;
            const offset = groups ? 0 : Math.min(st.page * LIMIT, Math.max(0, total - 1));
            const rows = groups ? [] : recs.slice(offset, offset + LIMIT);
            const val = { rows, groups, total, offset, limit: LIMIT, all: recs };
            memo.set(a.id, { sig, val });
            return val;
        },

        // ---------- Export ----------
        exportCsv() {
            const a = this.ca; if (!a) return;
            const cols = this.visibleColumns(a);
            const rows = this.processed.all;
            const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
            const lines = [cols.map(c => esc(c.label)).join(',')];
            rows.forEach(r => lines.push(cols.map(c => esc(this.isNumCol(c) ? U.num(this.cellValue(c, r)) : this.cellText(c, r))).join(',')));
            const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = a.id.replace(/\./g, '-') + '-' + U.today() + '.csv';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 2000);
            this.showToast('تم تصدير ' + rows.length + ' سجل');
        },

        // ---------- Graph & pivot (analysis views) ----------
        measures(a) {
            return [{ key: '__count', label: 'العدد', type: 'number' }].concat(this.visibleColumns(a).filter(c => c.sum && this.isNumCol(c)));
        },
        _measureVal(a, key, rows) {
            if (key === '__count') return rows.length;
            const col = (a.columns || []).find(c => c.key === key);
            return col ? this.colSum(col, rows) : 0;
        },
        fmtMeasure(a, key, v) {
            const col = key === '__count' ? null : (a.columns || []).find(c => c.key === key);
            return col && col.type === 'money' ? U.money(v) : U.int(v);
        },
        _groupRows(a, gbId, rows) {
            const gb = (a.groupBys || []).find(g => g.id === gbId);
            const map = new Map();
            if (!gb) { map.set('الإجمالي', rows); return { map, gb: null }; }
            rows.forEach(r => { let k; try { k = String(gb.fn(r) ?? 'غير محدد') || 'غير محدد'; } catch (e) { k = 'غير محدد'; } if (!map.has(k)) map.set(k, []); map.get(k).push(r); });
            return { map, gb };
        },
        get graphData() {
            const a = this.ca, st = this.cs;
            if (!a || !st || st.view !== 'graph') return null;
            const gbId = st.graph.groupBy || st.groupBy[0] || ((a.groupBys || [])[0] || {}).id;
            const { map, gb } = this._groupRows(a, gbId, this.processed.all);
            let items = Array.from(map.entries()).map(([label, rows]) => ({ label, value: this._measureVal(a, st.graph.measure, rows) }));
            const chrono = gb && (gb.sortDesc || /day|month|date/.test(gb.id));
            if (chrono) items.sort((x, y) => x.label.localeCompare(y.label));
            else items.sort((x, y) => y.value - x.value);
            if (!chrono && items.length > 15) {
                const rest = items.slice(14);
                items = items.slice(0, 14).concat([{ label: 'أخرى (' + rest.length + ')', value: U.sum(rest, i => i.value) }]);
            }
            const max = Math.max(1, ...items.map(i => Math.abs(i.value)));
            const total = U.sum(items, i => i.value);
            items.forEach((it, i) => { it.pct = Math.abs(it.value) / max * 100; it.share = total ? it.value / total * 100 : 0; it.color = U.colorFor(it.label + i); });
            return { items, max, total, gbId, measure: st.graph.measure };
        },
        /** SVG for line & pie charts (bar chart is rendered with HTML/CSS). */
        graphSvg() {
            const g = this.graphData, st = this.cs;
            if (!g || !g.items.length) return '';
            if (st.graph.type === 'pie') {
                const pos = g.items.filter(i => i.value > 0);
                const tot = U.sum(pos, i => i.value) || 1;
                let ang = -Math.PI / 2, out = '';
                pos.forEach(it => {
                    const a2 = ang + it.value / tot * Math.PI * 2;
                    const large = a2 - ang > Math.PI ? 1 : 0;
                    const p = (r, t) => (100 + r * Math.cos(t)).toFixed(2) + ' ' + (100 + r * Math.sin(t)).toFixed(2);
                    if (pos.length === 1) out += '<circle cx="100" cy="100" r="90" fill="' + it.color + '"/><circle cx="100" cy="100" r="50" style="fill:var(--o-view-bg)"/>';
                    else out += '<path d="M ' + p(90, ang) + ' A 90 90 0 ' + large + ' 1 ' + p(90, a2) + ' L ' + p(50, a2) + ' A 50 50 0 ' + large + ' 0 ' + p(50, ang) + ' Z" fill="' + it.color + '"><title>' + U.esc(it.label) + '</title></path>';
                    ang = a2;
                });
                return '<svg viewBox="0 0 200 200" class="o-graph-pie">' + out + '</svg>';
            }
            // line
            const W = 600, H = 240, pad = 30, n = g.items.length;
            const min = Math.min(0, ...g.items.map(i => i.value));
            const max = Math.max(1, ...g.items.map(i => i.value));
            const x = i => pad + (n === 1 ? (W - 2 * pad) / 2 : i * (W - 2 * pad) / (n - 1));
            const y = v => H - pad - (v - min) / (max - min || 1) * (H - 2 * pad);
            const pts = g.items.map((it, i) => x(i).toFixed(1) + ',' + y(it.value).toFixed(1)).join(' ');
            let grid = '';
            for (let k = 0; k <= 4; k++) { const yy = pad + k * (H - 2 * pad) / 4; grid += '<line x1="' + pad + '" x2="' + (W - pad) + '" y1="' + yy + '" y2="' + yy + '" class="o-graph-grid"/>'; }
            const dots = g.items.map((it, i) => '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(it.value).toFixed(1) + '" r="4"><title>' + U.esc(it.label + ': ' + this.fmtMeasure(this.ca, g.measure, it.value)) + '</title></circle>').join('');
            const labels = g.items.map((it, i) => (n <= 12 || i % Math.ceil(n / 12) === 0) ? '<text x="' + x(i).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + U.esc(String(it.label).slice(-10)) + '</text>' : '').join('');
            return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="o-graph-line">' + grid + '<polygon points="' + x(0).toFixed(1) + ',' + y(min).toFixed(1) + ' ' + pts + ' ' + x(n - 1).toFixed(1) + ',' + y(min).toFixed(1) + '" class="o-graph-area"/><polyline points="' + pts + '" class="o-graph-stroke"/>' + dots + labels + '</svg>';
        },
        get pivotData() {
            const a = this.ca, st = this.cs;
            if (!a || !st || st.view !== 'pivot') return null;
            const rowId = st.pivot.row || st.groupBy[0] || ((a.groupBys || [])[0] || {}).id;
            const colId = st.pivot.col && st.pivot.col !== rowId ? st.pivot.col : '';
            const m = st.pivot.measure;
            const all = this.processed.all;
            const { map: rowMap, gb: rgb } = this._groupRows(a, rowId, all);
            const colKeys = colId ? Array.from(this._groupRows(a, colId, all).map.keys()) : [];
            const cgb = (a.groupBys || []).find(g => g.id === colId);
            if (cgb && (cgb.sortDesc || /day|month/.test(cgb.id))) colKeys.sort(); else colKeys.sort((x, y) => x.localeCompare(y, 'ar'));
            const cols = colKeys.slice(0, 24);
            const rows = Array.from(rowMap.entries()).map(([label, recs]) => {
                const cells = cols.map(ck => this._measureVal(a, m, this._groupRows(a, colId, recs).map.get(ck) || []));
                return { label, cells, total: this._measureVal(a, m, recs), count: recs.length };
            });
            if (rgb && (rgb.sortDesc || /day|month/.test(rgb.id))) rows.sort((x, y) => y.label.localeCompare(x.label)); else rows.sort((x, y) => y.total - x.total);
            const colTotals = cols.map((ck, i) => U.sum(rows, r => r.cells[i]));
            return { rowId, colId, cols, rows, colTotals, total: this._measureVal(a, m, all), measure: m };
        },
        exportPivotCsv() {
            const p = this.pivotData, a = this.ca; if (!p) return;
            const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
            const lines = [[''].concat(p.cols, ['الإجمالي']).map(esc).join(',')];
            p.rows.forEach(r => lines.push([r.label].concat(r.cells, [r.total]).map(esc).join(',')));
            lines.push(['الإجمالي'].concat(p.colTotals, [p.total]).map(esc).join(','));
            const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = a.id.replace(/\./g, '-') + '-pivot-' + U.today() + '.csv';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 2000);
        },
        drillGroup(label, gbId) {
            const a = this.ca, st = this.cs;
            if (!a || !gbId) return;
            st.groupBy = [gbId]; st.open = { [label]: true }; st.view = 'list'; st.page = 0;
        },

        openRecord(r) { const a = this.ca; if (a && a.open) a.open(r); },
        createRecord() { const a = this.ca; if (a && a.create) a.create.fn(); },
        rowClass(r) { const a = this.ca; if (!a || !a.rowClass || !r) return ''; try { return a.rowClass(r); } catch (e) { return ''; } }
    };
})();
