// Service worker: keeps Prep Pal working with no signal.
// Your data's offline storage is handled separately (on the phone, and by Firebase when it's set up).
// Bump VERSION whenever you change the app files so phones pick up the update.
const VERSION = 'prep-pal-v9';
const SHELL = [
  './', './index.html', './app.js', './recipes.js', './builds.js', './foods.js', './styles.css', './firebase-config.js',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];
const FIREBASE_CDN = 'https://www.gstatic.com/firebasejs/';
const FONTS = ['https://fonts.googleapis.com/', 'https://fonts.gstatic.com/'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })));
    try {
      const text = await (await fetch('./firebase-config.js')).text();
      const version = text.match(/FIREBASE_VERSION\s*=\s*['"]([^'"]+)/)?.[1];
      const configured = !/firebaseConfig\s*=\s*null/.test(text);
      if (version && configured) await cache.addAll(['firebase-app.js', 'firebase-firestore.js', 'firebase-auth.js'].map((f) => `${FIREBASE_CDN}${version}/${f}`));
    } catch { /* fetched and cached on first use instead */ }
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== VERSION) await caches.delete(key);
    await self.clients.claim();
  })());
});

// Stale-while-revalidate: answer instantly from the cache, refresh it in the background.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const cdn = req.url.startsWith(FIREBASE_CDN) || FONTS.some((f) => req.url.startsWith(f));
  if (!sameOrigin && !cdn) return; // leave Firestore and sign-in traffic alone

  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const key = req.mode === 'navigate' ? './index.html' : req;
    const cached = await cache.match(key, { ignoreSearch: req.mode === 'navigate' });
    const network = fetch(req).then((res) => {
      if (res.ok || res.type === 'opaque') cache.put(key, res.clone());
      return res;
    }).catch(() => null);
    if (cached) { e.waitUntil(network); return cached; }
    return (await network) || new Response('Offline', { status: 503, statusText: 'Offline' });
  })());
});
