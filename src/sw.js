/* Primadonna service worker. Built into dist/sw.js by vite.config.ts (version + file list filled in).
 *
 * - Caches the whole app shell on install, so the app opens offline.
 * - A new version installs alongside the old one and WAITS. The page shows
 *   "Neue Version – neu laden"; on tap it sends SKIP_WAITING and reloads.
 * - Only the cache is replaced. Data lives in IndexedDB and is never touched here.
 * - Matching ignores Vary headers (servers send "Vary: Origin/Accept-Encoding", which would
 *   otherwise make module scripts miss the cache when offline).
 * - All paths are relative to this file, so it works under /primadonna/ or any other base.
 */
const VERSION = '__VERSION__';
const ASSETS = [/*__ASSETS__*/];
const PREFIX = 'primadonna-shell-';
const CACHE = PREFIX + VERSION;
const scopeUrl = (p) => new URL(p, self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS.map((a) => new Request(scopeUrl(a), { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // App shell: always this version's index.html (also for ?speak=1), network only as fallback.
    event.respondWith(
      (async () => {
        const c = await caches.open(CACHE);
        const o = { ignoreVary: true };
        return (await c.match(scopeUrl('index.html'), o)) || (await c.match(scopeUrl('./'), o)) || fetch(req);
      })(),
    );
    return;
  }
  event.respondWith(
    (async () => {
      const c = await caches.open(CACHE);
      return (await c.match(req, { ignoreSearch: true, ignoreVary: true })) || fetch(req);
    })(),
  );
});
