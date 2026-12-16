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
        uid() {
            if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
            return 'op-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        },
        esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); },
        /** Code 128 (set B) barcode as an SVG string. */
        code128Svg(text, height = 50) {
            const P = U._C128;
            const str = String(text == null ? '' : text).replace(/[^\x20-\x7E]/g, '');
            if (!str) return '';
            const codes = [104];
            for (const ch of str) codes.push(ch.charCodeAt(0) - 32);
            let check = 104;
            for (let i = 1; i < codes.length; i++) check += codes[i] * i;
            codes.push(check % 103, 106);
            let x = 10, bars = '';
            codes.forEach(c => {
                const w = P[c];
                for (let i = 0; i < w.length; i++) {
                    const n = +w[i];
                    if (i % 2 === 0) bars += '<rect x="' + x + '" y="0" width="' + n + '" height="' + height + '"/>';
                    x += n;
                }
            });
            const width = x + 10;
            return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '" preserveAspectRatio="none" class="o-barcode-svg"><g fill="#000">' + bars + '</g></svg>';
        },
        _C128: ['212222','222122','222221','121223','121322','131222','122213','122312','132212','221213','221312','231212','112232','122132','122231','113222','123122','123221','223211','221132','221231','213212','223112','312131','311222','321122','321221','312212','322112','322211','212123','212321','232121','111323','131123','131321','112313','132113','132311','211313','231113','231311','112133','112331','132131','113123','113321','133121','313121','211331','231131','213113','213311','213131','311123','311321','331121','312113','312311','332111','314111','221411','431111','111224','111422','121124','121421','141122','141221','112214','112412','122114','122411','142112','142211','241211','221114','413111','241112','134111','111242','121142','121241','114212','124112','124211','411212','421112','421211','212141','214121','412121','111143','111341','131141','114113','114311','411113','411311','113141','114131','311141','411131','211412','211214','211232','2331112'],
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
