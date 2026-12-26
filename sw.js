/* Service worker — offline app shell (Firebase Hosting or any sub-path: all URLs are relative).
   - App shell & vendored libs: cache-first (versioned).
   - index.html / navigations: network-first, fallback to cache (so updates arrive).
   - Firebase (Auth / Firestore) & non-GET requests: never cached here;
     Firestore keeps its own offline copy in IndexedDB. */
const CACHE_NAME = 'step-v9.0.5';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './css/odoo.css',
  './js/firebase-config.js',
  './js/util.js',
  './js/pricing.js',
  './js/look.js',
  './js/server.js',
  './js/core.js',
  './js/engine.js',
  './js/domain.js',
  './js/ext.js',
  './js/wallet-calc.js',
  './js/wallets.js',
  './js/coa.js',
  './js/accounting.js',
  './js/reports.js',
  './js/features.js',
  './js/modules.js',
  './js/registry.js',
  './js/main.js',
  './vendor/alpine.min.js',
  './vendor/firebase/firebase-app-compat.js',
  './vendor/firebase/firebase-auth-compat.js',
  './vendor/firebase/firebase-firestore-compat.js',
  './vendor/html5-qrcode.min.js',
  './vendor/qrcode.js',
  './track.html',
  './catalog.html',
  './display.html',
  './vendor/fontawesome/css/all.min.css',
  './vendor/fontawesome/webfonts/fa-solid-900.woff2',
  './vendor/fontawesome/webfonts/fa-regular-400.woff2',
  './vendor/fontawesome/webfonts/fa-brands-400.woff2',
  './vendor/fonts/cairo-arabic-400-normal.woff2',
  './vendor/fonts/cairo-arabic-600-normal.woff2',
  './vendor/fonts/cairo-arabic-700-normal.woff2',
  './vendor/fonts/cairo-latin-400-normal.woff2',
  './vendor/fonts/cairo-latin-600-normal.woff2',
  './vendor/fonts/cairo-latin-700-normal.woff2'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(names => Promise.all(names.filter(n => n !== CACHE_NAME).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Firebase and other origins: straight to network

  if (req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')) {
    // each page keeps its own copy (the public tracking / catalog / display pages are not the app)
    const page = url.pathname.split('/').pop();
    const key = !page || page === 'index.html' ? './index.html' : './' + page;
    event.respondWith(
      fetch(req)
        .then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE_NAME).then(c => c.put(key, copy)); } return res; })
        .catch(() => caches.match(key, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
    );
    return;
  }

  // App code (js/css): network first (revalidated, so a new release is picked up at once), cache when offline.
  if (/\.(js|css)$/.test(url.pathname)) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE_NAME).then(c => c.put(req, copy)); } return res; })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  // Fonts, icons, images: cache first.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(cached => cached || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE_NAME).then(c => c.put(req, copy)); }
      return res;
    }))
  );
});
