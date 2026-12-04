const SHELL_CACHE = 'scriptureworks-shell-v2';
const ASSET_CACHE = 'scriptureworks-assets-v1';
const PACK_CACHE = 'scriptureworks-packs-v1';
const FREEBIBLE_CACHE = 'scriptureworks-freebible-v1';

const PRECACHE_URLS = [
  '/app/',
  '/app/index.html',
  '/packs/index.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const valid = new Set([SHELL_CACHE, ASSET_CACHE, PACK_CACHE, FREEBIBLE_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !valid.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache live update manifests or OTA bundles in Service Worker
  if (url.pathname.startsWith('/updates/')) return;

  // 1. HTML navigations: Network First with offline shell fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(req);
          if (cached) return cached;
          return (await caches.match('/app/')) || (await caches.match('/app/index.html')) || Response.error();
        })
    );
    return;
  }

  // 2. Hashed build assets (JS, CSS, WASM, fonts): Cache First
  if (url.pathname.startsWith('/app/assets/') || url.pathname.endsWith('.wasm') || url.pathname.endsWith('.woff2')) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  // 3. Pack JSON indexes: Stale While Revalidate
  if (url.pathname.startsWith('/packs/') && url.pathname.endsWith('.json')) {
    event.respondWith(
      caches.open(PACK_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const network = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
    return;
  }

  // 4. Compiled .spack binaries: Cache First (backed by OPFS in worker too)
  if (url.pathname.startsWith('/packs/') && url.pathname.endsWith('.spack')) {
    event.respondWith(
      caches.open(PACK_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  // 5. Free Use Bible API responses: Cache First for chapters, SWR for catalogs
  if (url.pathname.startsWith('/api/freebible/')) {
    const isCatalog =
      url.pathname.endsWith('/available_translations.json') ||
      url.pathname.endsWith('/available_commentaries.json');
    event.respondWith(
      caches.open(FREEBIBLE_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit && !isCatalog) return hit;
        const net = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => hit);
        return hit || net;
      })
    );
  }
});
