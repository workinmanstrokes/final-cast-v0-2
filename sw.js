// Final Cast service worker (build 0.2.7, VEX 5.6 item 1).
// Before 0.2.7 index.html registered this file but it did not exist,
// so the PWA offline cache never worked. Rules here:
//  - Versioned cache: bump CACHE on every release. On activate, every
//    older cache is deleted, so a player can never be stuck on a
//    stale build.
//  - skipWaiting + clients.claim: a new worker takes over at once;
//    index.html reloads once on controllerchange onto the new build.
//  - Navigations and code/data (html/js/json) are network-first, so
//    online players always get the newest build; the cache is the
//    offline fallback. Static assets (icon, manifest) are cache-first.
const CACHE = 'final-cast-v0.2.7';
const CORE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icon.svg',
  'src/main.js',
  'src/playtest.js',
  'src/tuning.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(CORE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.location.origin)) return;
  const networkFirst = request.mode === 'navigate' || /\.(?:html|js|json|webmanifest)$/.test(new URL(request.url).pathname);
  if (networkFirst) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
          return res;
        })
        .catch(() => caches.match(request, { ignoreSearch: true })
          .then((hit) => hit || caches.match('index.html')))
    );
  } else {
    event.respondWith(
      caches.match(request, { ignoreSearch: true })
        .then((hit) => hit || fetch(request).then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
          return res;
        }))
    );
  }
});
