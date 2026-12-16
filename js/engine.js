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
                    groupBy: a.defaultGroupBy ? [a.defaultGroupBy] : [],
                    view: (mobile && views.includes('kanban')) ? 'kanban' : (a.defaultView || views[0]),
                    sort: a.defaultSort ? { ...a.defaultSort } : null,
                    page: 0,
                    open: {},
                    selected: {}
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
        visibleColumns(a) {
            return (a.columns || []).filter(c => (!c.admin || this.isAdmin));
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
            const sig = JSON.stringify([this.dataVersion, this.currentStore, st.query, st.terms, st.filters, st.groupBy, st.sort, st.page, a.sig ? a.sig() : 0]);
            const m = memo.get(a.id);
            if (m && m.sig === sig) return m.val;

            let recs = a.records() || [];
            // free text (committed terms AND live query)
            const terms = [...st.terms, st.query].map(t => U.norm(t.trim())).filter(Boolean);
            if (terms.length) {
                const fields = a.searchFields || [];
                recs = recs.filter(r => terms.every(t => fields.some(f => U.norm(typeof f === 'function' ? f(r) : r[f]).includes(t))));
            }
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
            link.download = a.title + ' ' + U.today() + '.csv';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 2000);
            this.showToast('تم تصدير ' + rows.length + ' سجل');
        },

        openRecord(r) { const a = this.ca; if (a && a.open) a.open(r); },
        createRecord() { const a = this.ca; if (a && a.create) a.create.fn(); },
        rowClass(r) { const a = this.ca; if (!a || !a.rowClass || !r) return ''; try { return a.rowClass(r); } catch (e) { return ''; } }
    };
})();
