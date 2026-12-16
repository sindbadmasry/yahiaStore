/* =====================================================================
   Pure helpers (no Alpine state). Exposed as global `U`.
   ===================================================================== */
(function () {
    const pad = n => String(n).padStart(2, '0');

    const U = {
        /** Local YYYY-MM-DD for a Date (or now). */
        dayKey(d = new Date()) {
            return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
        },
        /** Normalise any date-ish value from the sheet to a local YYYY-MM-DD (or ''). */
        toDayKey(v) {
            if (!v) return '';
            if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
            const d = new Date(v);
            return isNaN(d) ? String(v).slice(0, 10) : U.dayKey(d);
        },
        today() { return U.dayKey(); },
        addDays(key, n) { const d = new Date(key + 'T00:00:00'); d.setDate(d.getDate() + n); return U.dayKey(d); },
        weekStart() { const d = new Date(); d.setDate(d.getDate() - d.getDay()); return U.dayKey(d); },
        weekEnd() { return U.addDays(U.weekStart(), 6); },
        monthStart() { const d = new Date(); return U.dayKey(new Date(d.getFullYear(), d.getMonth(), 1)); },
        monthEnd() { const d = new Date(); return U.dayKey(new Date(d.getFullYear(), d.getMonth() + 1, 0)); },
        yearStart() { return new Date().getFullYear() + '-01-01'; },
        inRange(v, from, to) { const k = U.toDayKey(v); return !!k && k >= from && k <= to; },

        num(v) { const n = Number(v); return isFinite(n) ? n : 0; },
        money(v) {
            return U.num(v).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ج';
        },
        int(v) { return U.num(v).toLocaleString('en-US', { maximumFractionDigits: 2 }); },
        date(v) {
            if (!v) return '';
            const d = new Date(v);
            if (isNaN(d)) return String(v);
            return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear();
        },
        datetime(v) {
            if (!v) return '';
            const d = new Date(v);
            if (isNaN(d)) return String(v);
            const hasTime = !(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v));
            return U.date(v) + (hasTime ? ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : '');
        },
        time(v) {
            const d = new Date(v);
            return isNaN(d) ? '' : pad(d.getHours()) + ':' + pad(d.getMinutes());
        },
        relative(v) {
            const k = U.toDayKey(v), t = U.today();
            if (!k) return '';
            if (k === t) return 'اليوم ' + U.time(v);
            if (k === U.addDays(t, -1)) return 'أمس ' + U.time(v);
            return U.date(v);
        },
        initials(name) {
            const s = String(name || '?').trim();
            if (!s) return '?';
            const parts = s.split(/\s+/);
            return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
        },
        /** Deterministic pleasant color for a string (Odoo avatar style). */
        colorFor(s) {
            const palette = ['#714B67', '#017E84', '#E46F78', '#3E87C4', '#F1A33F', '#2D9C5A', '#7C6CBF', '#B5527F', '#1AA39A', '#E8913A', '#5A6ACF', '#8B6F47'];
            let h = 0; const str = String(s || '');
            for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
            return palette[h % palette.length];
        },
        parseJSON(s, fallback) {
            if (Array.isArray(s) || (s && typeof s === 'object')) return s;
            try { return JSON.parse(s || ''); } catch (e) { return fallback; }
        },
        clone(o) { return JSON.parse(JSON.stringify(o)); },
        norm(s) {
            // Arabic-insensitive search: unify alef/yaa/taa marbuta, strip tashkeel
            return String(s == null ? '' : s).toLowerCase()
                .replace(/[ً-ْ]/g, '')
                .replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
        },
        uniq(arr) { return Array.from(new Set(arr)); },
        sum(arr, fn) { return arr.reduce((s, x) => s + U.num(fn ? fn(x) : x), 0); },
        phoneForWa(p) {
            let d = String(p || '').replace(/\D/g, '');
            if (d.startsWith('00')) d = d.slice(2);
            if (d.startsWith('0')) d = '2' + d; // Egypt local -> intl
            return d;
        },
        /** Merge objects keeping getters/setters intact (spread would evaluate getters). */
        compose(...parts) {
            const target = {};
            parts.forEach(p => Object.defineProperties(target, Object.getOwnPropertyDescriptors(p)));
            return target;
        },
        /** Strip private (_-prefixed) keys before sending to the backend. */
        clean(obj) {
            if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
            const out = {};
            Object.keys(obj).forEach(k => { if (k[0] !== '_') out[k] = obj[k]; });
            return out;
        }
    };

    window.U = U;
})();
