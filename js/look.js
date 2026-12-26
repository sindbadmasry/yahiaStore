/* =====================================================================
   Product look: what a product card shows instead of plain initials.
   1. the product photo (Inventory.Image, a small JPEG data URL)
   2. a known brand, in its own colours, with the model under it
   3. an icon for the kind of product (phone, charger, case...)
   ===================================================================== */
(function () {
    const BRANDS = [
        { k: 'apple', label: '', icon: 'fa-brands fa-apple', bg: ['#111111', '#3f3f46'], re: /(i ?phone|ا[يى]فون|آيفون|أيفون|apple|(?:^|\s)[اآ]بل(?:\s|$)|i ?pad|[اآأ]يباد|airpods?|ايربودز)/i },
        { k: 'samsung', label: 'SAMSUNG', bg: ['#1428a0', '#3b5bdb'], re: /(samsung|سامسون[جغ]|galaxy|جالاكسي|جلاكسي)/i },
        { k: 'xiaomi', label: 'Xiaomi', bg: ['#ff6900', '#ff9a4d'], re: /(xiaomi|شاوم[يى]|redmi|ريدم[يى]|poco|بوكو)/i },
        { k: 'oppo', label: 'OPPO', bg: ['#047857', '#10b981'], re: /(oppo|[اأ]وبو)/i },
        { k: 'realme', label: 'realme', bg: ['#f5c400', '#ffd84d'], fg: '#1f1f1f', re: /(realme|ريلم[يى])/i },
        { k: 'huawei', label: 'HUAWEI', bg: ['#c7000b', '#ef4444'], re: /(huawei|هواو[يى])/i },
        { k: 'honor', label: 'HONOR', bg: ['#0b1f4d', '#2563eb'], re: /(honor|هونر|هونور)/i },
        { k: 'vivo', label: 'vivo', bg: ['#415fff', '#6d83ff'], re: /(vivo|ف[يى]فو)/i },
        { k: 'infinix', label: 'Infinix', bg: ['#0f172a', '#16a34a'], re: /(infinix|[اإ]نفين[يى]كس)/i },
        { k: 'tecno', label: 'TECNO', bg: ['#0057b8', '#2b8cff'], re: /(tecno|تكنو|تيكنو)/i },
        { k: 'nokia', label: 'NOKIA', bg: ['#124191', '#3b6fd8'], re: /(nokia|نوكيا)/i },
        { k: 'motorola', label: 'motorola', bg: ['#001f3f', '#5c6f84'], re: /(motorola|موتورولا)/i },
        { k: 'lenovo', label: 'Lenovo', bg: ['#e2231a', '#f87171'], re: /(lenovo|لينوفو)/i },
        { k: 'google', label: 'Pixel', icon: 'fa-brands fa-google', bg: ['#4285f4', '#34a853'], re: /(pixel|بكسل|google)/i },
        { k: 'anker', label: 'anker', bg: ['#0096d6', '#38bdf8'], re: /(anker|[اأ]نكر)/i },
        { k: 'oraimo', label: 'oraimo', bg: ['#5a9e1a', '#8bc34a'], re: /(oraimo|[اأ]ورايمو)/i },
        { k: 'joyroom', label: 'JOYROOM', bg: ['#b91c1c', '#ef4444'], re: /(joyroom|جوي ?روم)/i },
        { k: 'baseus', label: 'Baseus', bg: ['#1f2937', '#4b5563'], re: /(baseus|باسيوس|بيسوس)/i },
        { k: 'jbl', label: 'JBL', bg: ['#ff6a00', '#ff3d00'], re: /(\bjbl\b|جي ?بي ?[اإ]ل)/i },
        { k: 'sony', label: 'SONY', bg: ['#111111', '#525252'], re: /(sony|سوني)/i },
        { k: 'lg', label: 'LG', bg: ['#a50034', '#e11d48'], re: /(\blg\b)/i }
    ];
    // Order matters: the first match wins ("كارت ميموري" before "كارت").
    const KINDS = [
        { icon: 'fa-sd-card', c: '#0e7490', re: /(ميمور[يى]|memory|\bsd\b|فلاش[ةه]|flash)/i },
        { icon: 'fa-sim-card', c: '#15803d', re: /(\bsim\b|شريح|خط|كارت|كروت|رصيد|فك[ةه])/i },
        { icon: 'fa-battery-full', c: '#a16207', re: /(باور ?بانك|power ?bank|باوربنك)/i },
        { icon: 'fa-plug-circle-bolt', c: '#b45309', re: /(شاحن|charger|adapter|[اأ]دابتر|راس شحن)/i },
        { icon: 'fa-plug', c: '#92400e', re: /(كابل|كابيل|cable|وصل[ةه])/i },
        { icon: 'fa-headphones', c: '#6d28d9', re: /(سماع|هيدفون|head ?phone|earbuds|airpods|ايربودز|هاندز|handsfree)/i },
        { icon: 'fa-shield-halved', c: '#be185d', re: /(جراب|كفر|cover|\bcase\b|بامبر)/i },
        { icon: 'fa-layer-group', c: '#0369a1', re: /(سكرين|[اإ]سكرين|لزق|glass|protector|حماي[ةه])/i },
        { icon: 'fa-clock', c: '#7c3aed', re: /(ساع[ةه]|watch|باند|band)/i },
        { icon: 'fa-volume-high', c: '#c2410c', re: /(سبيكر|speaker|مكبر)/i },
        { icon: 'fa-car-side', c: '#475569', re: /(حامل|holder|عربي[ةه])/i },
        { icon: 'fa-battery-half', c: '#ca8a04', re: /(بطاري|battery)/i },
        { icon: 'fa-microchip', c: '#4b5563', re: /(قطع غيار|بورد|ايسي|\bic\b|فلات[ةه]|شاش[ةه] (ت|أ|ا)صل[يى])/i },
        { icon: 'fa-tablet-screen-button', c: '#1d4ed8', re: /(تابلت|tablet|\btab\b|[اآأ]يباد|i ?pad)/i },
        { icon: 'fa-laptop', c: '#334155', re: /(لاب ?توب|laptop)/i },
        { icon: 'fa-gamepad', c: '#9333ea', re: /(دراع|جيم|game|بلايستيشن|playstation)/i },
        { icon: 'fa-mobile-screen-button', c: '#0369a1', re: /(موبايل|هاتف|تليفون|جوال|phone|i ?phone|galaxy|ا[يى]فون|آيفون|سامسون|شاوم|ريدم|[اأ]وبو|ريلم|هواو|[اإ]نفين|تكنو|نوكيا|ف[يى]فو|هونر)/i }
    ];
    const memo = new Map();
    const tint = (hex, a) => {
        const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
        const mix = v => Math.round(v + (255 - v) * a);
        return 'rgb(' + mix(r) + ',' + mix(g) + ',' + mix(b) + ')';
    };
    function modelOf(name, re) {
        let m = String(name || '').replace(new RegExp(re.source, 'gi'), ' ').replace(/[—–\-|/]+/g, ' ').replace(/\s+/g, ' ').trim();
        if (m.length > 18) m = m.slice(0, 17).trim() + '…';
        return m;
    }
    function compute(p) {
        if (p.Image && /^data:image\//.test(p.Image)) return { type: 'img', src: p.Image };
        const name = String(p.Product_Name || p.name || ''), text = name + ' ' + (p.Parent || '') + ' ' + (p.Category || '');
        const kind = KINDS.find(k => k.re.test(text));
        const b = BRANDS.find(x => x.re.test(name + ' ' + (p.Parent || '')));
        if (b) {
            return {
                type: 'brand', brand: b.label, brandIcon: b.icon || '', model: b.k === 'apple' && /(phone|فون)/i.test(name) ? ('iPhone ' + modelOf(name, b.re).split(' ').filter((t, i, a) => !a.slice(0, i + 1).some(x => /[\u0600-\u06FF]/.test(x))).join(' ')).trim() : modelOf(name, b.re),
                kindIcon: kind && kind.icon !== 'fa-mobile-screen-button' ? kind.icon : '',
                style: 'background:linear-gradient(135deg,' + b.bg[0] + ',' + b.bg[1] + ');color:' + (b.fg || '#fff')
            };
        }
        const c = kind ? kind.c : (window.U ? U.colorFor(p.Category || name) : '#6b7280');
        const hex = /^#[0-9a-f]{6}$/i.test(c) ? c : '#6b7280';
        return {
            type: 'icon', icon: kind ? kind.icon : 'fa-box-open',
            style: 'background:linear-gradient(135deg,' + tint(hex, .86) + ',' + tint(hex, .72) + ');color:' + hex
        };
    }
    window.Look = {
        BRANDS, KINDS,
        of(p) {
            if (!p) return { type: 'icon', icon: 'fa-box-open', style: '' };
            const key = [p.Code, p.Product_Name, p.Parent, p.Category, p.Image ? p.Image.length + p.Image.slice(-24) : ''].join('|');
            let v = memo.get(key);
            if (!v) { v = compute(p); if (memo.size > 3000) memo.clear(); memo.set(key, v); }
            return v;
        },
        /** Inner HTML of a card picture (the container takes class 'p-look is-<type>' and the style). */
        html(p) {
            const v = this.of(p), esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
            if (v.type === 'img') return '<img src="' + esc(v.src) + '" alt="" loading="lazy" decoding="async">';
            if (v.type === 'brand') {
                return '<span class="p-brand">' + (v.brandIcon ? '<i class="' + esc(v.brandIcon) + '"></i>' : '') + (v.brand ? '<b>' + esc(v.brand) + '</b>' : '') +
                    (v.model ? '<small>' + esc(v.model) + '</small>' : '') + '</span>' + (v.kindIcon ? '<i class="fa-solid p-kind ' + esc(v.kindIcon) + '"></i>' : '');
            }
            return '<i class="fa-solid p-icon ' + esc(v.icon) + '"></i>';
        },
        /** Shrink a picked photo to a small JPEG for the product card (longest side `max`, white background). */
        thumb(file, max = 256) {
            return new Promise((resolve, reject) => {
                if (!file || !/^image\//.test(file.type)) return reject(new Error('اختر صورة'));
                const img = new Image(), url = URL.createObjectURL(file);
                img.onload = () => {
                    const k = Math.min(1, max / Math.max(img.width, img.height));
                    const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
                    const c = document.createElement('canvas'); c.width = w; c.height = h;
                    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
                    URL.revokeObjectURL(url);
                    let q = 0.78, out = c.toDataURL('image/jpeg', q);
                    while (out.length > 60000 && q > 0.35) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
                    resolve(out);
                };
                img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('تعذر قراءة الصورة')); };
                img.src = url;
            });
        }
    };
})();
