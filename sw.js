// Network first for the app itself (so updates land right away), cached copy when offline.
const CACHE = 'cadence-shell-5';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'config.js', 'lib/store.js', 'lib/meta.js', 'lib/tags.js', 'lib/cloud.js', 'lib/engine.js', 'lib/search.js', 'lib/discover.js', 'lib/flow.js', 'lib/image.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('cadence-shell-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.endsWith('version.json') || u.pathname.includes('/sounds/')) return;   // rain sounds stream straight from the network (seeking needs ranges)
  const navigation = e.request.mode === 'navigate';
  const versioned = u.searchParams.has('v');
  // Keep a canonical offline document after loading a specific app build.
  if (navigation) u.searchParams.delete('fof-build');
  const key = navigation ? u.href : e.request;
  const cache = caches.open(CACHE);
  // A file stamped with a build number never changes, so a saved copy opens the app instantly.
  // index.html stays network first, so a new build still lands on the next open.
  if (versioned && !navigation) {
    e.respondWith((async () => {
      try { const hit = await (await cache).match(e.request); if (hit) return hit; } catch {}
      const r = await fetch(e.request);
      if (r.ok && r.status !== 206) {
        const copy = r.clone();
        // keep one copy per file: drop the ones from older builds (no waitUntil here: Safari refuses it this late)
        cache.then(async c => { await c.put(e.request, copy); for (const k of await c.keys()) { const ku = new URL(k.url); if (ku.pathname === u.pathname && ku.searchParams.has('v') && ku.search !== u.search) await c.delete(k); } }).catch(() => {});
      }
      return r;
    })());
    return;
  }
  const response = fetch(e.request, { cache: 'no-cache' });
  e.waitUntil(response.then(async r => {
    if (r.ok && r.status !== 206) {
      const copy = r.clone();
      await (await cache).put(key, copy);
    }
  }).catch(() => {}));
  e.respondWith(response.catch(async () => {
    const c = await cache;
    const cached = await c.match(key, { ignoreSearch: !versioned });
    return cached || (navigation && await c.match('index.html')) || Response.error();
  }));
});
