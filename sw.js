// Orbis service worker.
// - App shell (html/js/css): network first with a short timeout, cached per version.
// - Data (borders, events, places…): kept in a cache that survives app updates and served
//   from it straight away, refreshed in the background (stale-while-revalidate). So a new
//   deploy doesn't make anyone download the atlas again.
// - Imagery tiles: cache-first in their own long-lived cache.
// - Wikipedia/Wikidata: network first, cache as fallback.
// The full atlas is only fetched for offline use when the page asks ('warm'), which it does
// some time after loading and only on a decent connection.
const VERSION = 'orbis-v1';
const DATA_CACHE = 'orbis-data';
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/topojson-client.min.js', 'decode-worker.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];
const DATA = ['data/polities.json', 'data/base/land.json', 'data/base/lakes.json', 'data/base/rivers.json', 'data/base/geo.json']
  .concat([...Array(26).keys()].map((i) => `data/borders/c${String(i).padStart(2, '0')}.topo.json`))
  .concat(['data/events.json', 'data/places/pleiades.json', 'data/places/cities.json', 'data/capitals.json', 'data/rulers.json', 'data/lineage.json']);

self.addEventListener('install', (e) => {
  // the page has just fetched these, so this is normally served from the HTTP cache
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keep = (k) => k === VERSION || k === DATA_CACHE || k.startsWith('orbis-tiles') || k.endsWith('-wiki');
    for (const k of await caches.keys()) if (!keep(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

let warming = false;
self.addEventListener('message', (e) => {
  if (e.data !== 'warm' || warming) return;
  warming = true;
  e.waitUntil((async () => {
    const c = await caches.open(DATA_CACHE);
    for (const u of DATA) { if (!(await c.match(u, { ignoreSearch: true }))) { try { await c.add(u); } catch {} } }
    warming = false;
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
  if (url.pathname.includes('/tiles/') && url.pathname.endsWith('.webp')) {
    e.respondWith(caches.open('orbis-tiles').then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  const isData = url.pathname.includes('/data/') || url.pathname.includes('/fonts/') || url.pathname.endsWith('/meta.json');
  if (isData) {
    e.respondWith(caches.open(DATA_CACHE).then(async (c) => {
      const hit = await c.match(e.request, { ignoreSearch: true });
      const net = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; });
      if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
      return net;
    }));
    return;
  }
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (hit && !url.pathname.includes('/vendor/')) {
      // app shell: try the network briefly so updates show up, fall back to the cache
      return Promise.race([net, new Promise((r) => setTimeout(() => r(hit), 1500))]).catch(() => hit);
    }
    if (hit) return hit;
    return net;
  }));
});
