// Network first for the app itself (so updates land right away), cached copy when offline.
const CACHE = 'cadence-shell-12';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'lib/music-sync.js', 'lib/library-songs.js', 'lib/weekly.js', 'lib/connect.js', 'lib/prayers.js', 'config.js', 'lib/store.js', 'lib/meta.js', 'lib/tags.js', 'lib/cloud.js', 'lib/engine.js', 'lib/search.js', 'lib/matches.js', 'lib/catalog.js', 'lib/discover.js', 'lib/flow.js', 'lib/image.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('cadence-shell-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.endsWith('version.json') || u.pathname.includes('/sounds/')) return;   // rain sounds stream straight from the network (seeking needs ranges)
  const navigation = e.request.mode === 'navigate';
  // Keep a canonical offline document after loading a specific app build.
  if (navigation) u.searchParams.delete('fof-build');
  const key = navigation ? u.href : e.request;
  const cache = caches.open(CACHE);
  const response = fetch(e.request, { cache: 'no-cache' });
  e.waitUntil(response.then(async r => {
    if (r.ok && r.status !== 206) {
      const copy = r.clone();
      await (await cache).put(key, copy);
    }
  }).catch(() => {}));
  e.respondWith(response.catch(async () => {
    const c = await cache;
    const cached = await c.match(key, { ignoreSearch: !u.search });
    return cached || (navigation && await c.match('index.html')) || Response.error();
  }));
});
