// Orbis service worker: app shell cache-first, data stale-while-revalidate, Wikipedia network-first.
const VERSION = 'orbis-v1';
// tiles/meta.json is fetched network-first via the data rule below (stale-while-revalidate).
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/topojson-client.min.js', 'decode-worker.js',
  'data/polities.json', 'data/base/land.json', 'data/base/lakes.json', 'data/base/rivers.json', 'data/base/geo.json',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];
const DATA = [...Array(26).keys()].map((i) => `data/borders/c${String(i).padStart(2, '0')}.topo.json`).concat(['data/events.json', 'data/places/pleiades.json', 'data/places/cities.json', 'data/base/geo.json']);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION && !k.startsWith('orbis-tiles') && !k.endsWith('-wiki')) await caches.delete(k);
    await self.clients.claim();
    // Warm the rest of the atlas in the background so it works fully offline.
    const c = await caches.open(VERSION);
    for (const u of DATA) { if (!(await c.match(u))) { try { await c.add(u); } catch {} } }
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname.endsWith('wikipedia.org') || url.hostname.endsWith('wikimedia.org') || url.hostname.endsWith('wikidata.org')) {
    e.respondWith(fetch(e.request).then((r) => {
      const copy = r.clone(); caches.open(VERSION + '-wiki').then((c) => c.put(e.request, copy)); return r;
    }).catch(() => caches.match(e.request)));
    return;
  }
  if (url.origin !== location.origin) return;
  // Imagery tiles: cache-first in a cache that survives app updates (only tiles you've viewed).
  if (url.pathname.includes('/tiles/') && url.pathname.endsWith('.webp')) {
    e.respondWith(caches.open('orbis-tiles').then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  const isData = url.pathname.includes('/data/') || url.pathname.endsWith('/meta.json');
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; });
    const shell = !url.pathname.includes('/vendor/') && (url.pathname.endsWith('/') || /\.(html|js|css|webmanifest)$/.test(url.pathname));
    if (shell && hit) {
      // app shell: try the network briefly so updates show up, fall back to the cache offline
      return Promise.race([net, new Promise((r) => setTimeout(() => r(hit), 1500))]).catch(() => hit);
    }
    if (hit) { if (isData) net.catch(() => {}); return hit; }
    return net;
  }));
});
