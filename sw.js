// Orbis service worker.
// - App shell (html/js/css): network first with a short timeout, cached per version.
// - Data (borders, events, places…): kept in a cache that survives app updates and served
//   from it straight away, refreshed in the background (stale-while-revalidate). So a new
//   deploy doesn't make anyone download the atlas again.
// - Imagery tiles: cache-first in their own long-lived cache.
// - Wikipedia/Wikidata: network first, cache as fallback.
// The full atlas is only fetched for offline use when the page asks ('warm'), which it does
// some time after loading and only on a decent connection.
const VERSION = 'orbis-v2';
const DATA_CACHE = 'orbis-data';
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(undefined), ms))]);
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/topojson-client.min.js', 'decode-worker.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];
const DATA = ['data/polities.json', 'data/base/land.json', 'data/base/lakes.json', 'data/base/rivers.json', 'data/base/geo.json']
  .concat([...Array(26).keys()].map((i) => `data/borders/c${String(i).padStart(2, '0')}.topo.json`))
  .concat(['data/events.json', 'data/places/pleiades.json', 'data/places/cities.json', 'data/capitals.json', 'data/rulers.json', 'data/lineage.json', 'data/roads/roads.json'])
  .concat(['Open Sans Semibold', 'Open Sans Italic'].flatMap((f) => ['0-255', '256-511', '512-767', '768-1023', '7680-7935', '8192-8447', '9472-9727'].map((r) => `fonts/${f}/${r}.pbf`)))
  .concat(['400-normal', '400-italic', '700-normal'].flatMap((v) => [`fonts/web/libre-caslon-text-latin-${v}.woff2`, `fonts/web/libre-caslon-text-latin-ext-${v}.woff2`]));

self.addEventListener('install', (e) => {
  // the page has just fetched these, so this is normally served from the HTTP cache
  // file by file, so one missing file can't stop the offline app from installing
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  // Take over straight away; while a worker is "activating" every request waits, so tidying
  // up old caches happens afterwards and never holds anything up.
  e.waitUntil(self.clients.claim());
  const keep = (k) => k === VERSION || k === DATA_CACHE || k === 'orbis-wiki' || k.startsWith('orbis-tiles');
  setTimeout(() => caches.keys().then((ks) => Promise.all(ks.filter((k) => !keep(k)).map((k) => caches.delete(k)))).catch(() => {}), 5000);
});

// Offline: 'warm' fetches the app and all data (and, if asked, every imagery tile) into the
// caches, reporting progress on the message port; 'status' reports what is already saved.
const IMAGERY = ['sat', 'relief'];
const tileUrls = (k) => { const out = ['tiles/meta.json']; for (let z = 0; z <= 5; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) out.push(`tiles/${k}/${z}/${x}/${y}.webp`); return out; };
async function summaryUrls() {
  try {
    const r = await fetch('summaries/meta.json', { cache: 'no-cache' });
    if (!r.ok) return [];
    const m = await r.clone().json();
    (await caches.open(DATA_CACHE)).put('summaries/meta.json', r);
    return [...Array(m.shards || 64).keys()].map((i) => `summaries/s${String(i).padStart(2, '0')}.json`);
  } catch { return []; }
}
async function plan(imagery, summaries) {
  const s = await caches.open(VERSION), d = await caches.open(DATA_CACHE), t = await caches.open('orbis-tiles');
  return SHELL.map((u) => [s, u]).concat(DATA.map((u) => [d, u]))
    .concat(summaries ? (await summaryUrls()).map((u) => [d, u]) : [])
    .concat((imagery || []).filter((k) => IMAGERY.includes(k)).flatMap((k) => tileUrls(k).map((u) => [u.endsWith('.json') ? d : t, u])));
}
const abs = (u) => new URL(u, self.registration.scope).href;
async function missing(list) {
  const have = new Map();
  const keysOf = async (c) => { if (!have.has(c)) have.set(c, new Set((await c.keys()).map((r) => r.url.split('?')[0]))); return have.get(c); };
  const out = [];
  for (const [c, u] of list) if (!(await keysOf(c)).has(abs(u))) out.push([c, u]);
  return out;
}
let warming = null;
self.addEventListener('message', (e) => {
  const msg = typeof e.data === 'string' ? { type: e.data } : e.data || {};
  const port = e.ports && e.ports[0];
  if (msg.type === 'status') {
    e.waitUntil((async () => {
      const res = {};
      const d = await caches.open(DATA_CACHE), t = await caches.open('orbis-tiles');
      res.core = (await missing(await plan([]))).length;
      res.summaries = (await missing([...Array(64).keys()].map((i) => [d, `summaries/s${String(i).padStart(2, '0')}.json`]))).length;
      for (const k of IMAGERY) res[k] = (await missing(tileUrls(k).filter((u) => u.endsWith('.webp')).map((u) => [t, u]))).length;
      port && port.postMessage(res);
    })());
    return;
  }
  if (msg.type !== 'warm') return;
  warming ||= (async () => {
    const todo = await missing(await plan(msg.imagery, msg.summaries));
    const total = todo.length; let done = 0, failed = 0, i = 0;
    const worker = async () => {
      while (i < todo.length) {
        const [c, u] = todo[i++];
        try { const r = await fetch(u, { cache: 'no-cache' }); if (r.ok) await c.put(u, r); else failed++; } catch { failed++; }
        done++;
        if (port && (done % 10 === 0 || done === total)) port.postMessage({ done, total });
      }
    };
    await Promise.all([1, 2, 3].map(worker));   // gently, so the map itself stays quick
    return { done, total, failed };
  })().finally(() => setTimeout(() => (warming = null), 0));
  e.waitUntil(warming.then((r) => port && port.postMessage({ ...r, finished: true })));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname.endsWith('wikipedia.org') || url.hostname.endsWith('wikimedia.org') || url.hostname.endsWith('wikidata.org')) {
    e.respondWith(fetch(e.request).then((r) => {
      const copy = r.clone(); caches.open('orbis-wiki').then((c) => c.put(e.request, copy)); return r;
    }).catch(() => caches.match(e.request)));
    return;
  }
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/downloads/')) return; // big files: straight from the network
  if (url.pathname.includes('/tiles/') && url.pathname.endsWith('.webp')) {
    e.respondWith(caches.open('orbis-tiles').then(async (c) => (await within(c.match(e.request), 2500).catch(() => undefined)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()).catch(() => {}); return r; })));
    return;
  }
  const isData = url.pathname.includes('/data/') || url.pathname.includes('/summaries/') || url.pathname.includes('/fonts/') || url.pathname.endsWith('/meta.json');
  if (isData) {
    e.respondWith(caches.open(DATA_CACHE).then(async (c) => {
      const hit = await within(c.match(e.request, { ignoreSearch: true }), 2500).catch(() => undefined);
      const net = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()).catch(() => {}); return r; });
      if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
      return net;
    }));
    return;
  }
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await within(c.match(e.request, { ignoreSearch: true }), 2500).catch(() => undefined);
    const net = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()).catch(() => {}); return r; });
    if (hit && !url.pathname.includes('/vendor/')) {
      // app shell: try the network briefly so updates show up, fall back to the cache
      return Promise.race([net, new Promise((r) => setTimeout(() => r(hit), 1500))]).catch(() => hit);
    }
    if (hit) return hit;
    return net;
  }));
});
