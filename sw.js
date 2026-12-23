// Orbis service worker.
// - App shell (html/js/css): network first with a short timeout, cached per version.
// - Data (borders, events, places…): asked for by version ("?v=<hash>", see data-versions.js)
//   and kept in a cache that survives app updates. The files refer to each other by position,
//   so a file is only ever served as the version that was asked for. One that hasn't changed
//   keeps its hash, so a new deploy doesn't make anyone download the atlas again.
// - Imagery tiles: cache-first in their own long-lived cache.
// - Wikipedia/Wikidata: network first, cache as fallback.
// The full atlas is only fetched for offline use when the page asks ('warm'), which it does
// some time after loading and only on a decent connection.
const VERSION = 'orbis-v1';
importScripts('data-versions.js');
const versioned = (u) => (self.ORBIS_DATA[u] ? `${u}?v=${self.ORBIS_DATA[u]}` : u);
const DATA_CACHE = 'orbis-data';
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(undefined), ms))]);
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'data-versions.js', 'manifest.webmanifest',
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
  setTimeout(tidy, 5000);
});
// The browser may stop a worker before that timer fires, so messages from the page (which keep
// the worker alive until they're dealt with) tidy up too.
function tidy() {
  const keep = (k) => k === VERSION || k === DATA_CACHE || k === 'orbis-wiki' || k.startsWith('orbis-tiles');
  return caches.keys().then((ks) => Promise.all(ks.filter((k) => !keep(k)).map((k) => caches.delete(k)))).catch(() => {});
}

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
    return [...Array(m.shards || 64).keys()].map((i) => versioned(`summaries/s${String(i).padStart(2, '0')}.json`));
  } catch { return []; }
}
async function plan(imagery, summaries) {
  const s = await caches.open(VERSION), d = await caches.open(DATA_CACHE), t = await caches.open('orbis-tiles');
  return SHELL.map((u) => [s, u]).concat(DATA.map((u) => [d, versioned(u)]))
    .concat(summaries ? (await summaryUrls()).map((u) => [d, u]) : [])
    .concat((imagery || []).filter((k) => IMAGERY.includes(k)).flatMap((k) => tileUrls(k).map((u) => [u.endsWith('.json') ? d : t, u])));
}
const abs = (u) => new URL(u, self.registration.scope).href;
async function missing(list) {
  const have = new Map();
  const keysOf = async (c) => { if (!have.has(c)) have.set(c, new Set((await c.keys()).map((r) => r.url))); return have.get(c); };
  const out = [];
  for (const [c, u] of list) if (!(await keysOf(c)).has(abs(u))) out.push([c, u]);
  return out;
}
let warming = null;
const listeners = new Set();   // everyone waiting for a save hears about the progress of whatever is running
self.addEventListener('message', (e) => {
  const msg = typeof e.data === 'string' ? { type: e.data } : e.data || {};
  const port = e.ports && e.ports[0];
  if (msg.type === 'takeover') { e.waitUntil(self.skipWaiting()); return; }   // asked while still waiting
  if (self.registration.active?.state === 'activated') e.waitUntil(tidy());
  if (msg.type === 'status') {
    e.waitUntil((async () => {
      const res = {};
      const d = await caches.open(DATA_CACHE), t = await caches.open('orbis-tiles');
      res.core = (await missing(await plan([]))).length;
      res.summaries = (await missing([...Array(64).keys()].map((i) => [d, versioned(`summaries/s${String(i).padStart(2, '0')}.json`)]))).length;
      for (const k of IMAGERY) res[k] = (await missing(tileUrls(k).filter((u) => u.endsWith('.webp')).map((u) => [t, u]))).length;
      port && port.postMessage(res);
    })());
    return;
  }
  if (msg.type !== 'warm') return;
  if (port) listeners.add(port);
  const tell = (d) => listeners.forEach((p) => p.postMessage(d));
  const run = async () => {
    const todo = await missing(await plan(msg.imagery, msg.summaries));
    const total = todo.length; let done = 0, failed = 0, i = 0;
    tell({ done, total });
    const worker = async () => {
      while (i < todo.length) {
        const [c, u] = todo[i++];
        try { const r = await whole(u, { cache: 'no-cache' }); if (r.ok && (await rightVersion(u, r.body))) await keepOnly(c, u, r.response()); else failed++; } catch { failed++; }
        done++;
        tell({ done, total });
      }
    };
    await Promise.all([1, 2, 3].map(worker));   // gently, so the map itself stays quick
    return { done, total, failed };
  };
  // a save asked for while another is running waits for it, then fetches whatever it still needs
  const mine = (warming = (warming || Promise.resolve()).catch(() => {}).then(run));
  e.waitUntil(mine.catch(() => ({ done: 0, total: 0, failed: 1 })).then((r) => {
    if (port) { listeners.delete(port); port.postMessage({ ...r, finished: true }); }
    if (warming === mine) warming = null;
  }));
});

// Fetch a file whole: its contents are needed to check the version anyway, and the cache and the
// page can then each be given a finished copy.
async function whole(req, opts) {
  const r = await fetch(req, opts), body = await r.arrayBuffer();
  const type = r.headers.get('content-type');
  return { ok: r.ok, body, response: () => new Response(body, { status: r.status, statusText: r.statusText, headers: type ? { 'content-type': type } : {} }) };
}
// Is this the version its address asks for? (No version in the address: anything goes.)
async function rightVersion(u, body) {
  const v = new URL(u, self.registration.scope).searchParams.get('v');
  if (!v || !self.crypto?.subtle) return true;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
  return [...h.slice(0, 6)].map((x) => x.toString(16).padStart(2, '0')).join('') === v;
}
// Store a file and drop its other versions.
async function keepOnly(c, u, r) {
  await c.put(u, r);
  const full = abs(typeof u === 'string' ? u : u.url), path = full.split('?')[0];
  if (path !== full) for (const k of await c.keys(path, { ignoreSearch: true })) if (k.url !== full) await c.delete(k);
}
// These hold positions in polities.json, so another version of them is never a stand-in.
const LINKED = /\/data\/(borders\/|lineage\.json|capitals\.json)/;
async function dataFile(req, url) {
  const c = await caches.open(DATA_CACHE);
  const hit = await within(c.match(req), 2500).catch(() => undefined);
  if (hit) return hit;
  try {
    let r = await whole(req);
    if (r.ok && !(await rightVersion(req.url, r.body))) r = await whole(req, { cache: 'reload' });
    if (r.ok && !(await rightVersion(req.url, r.body))) return new Response('The site has a newer version of this file', { status: 409, statusText: 'Newer version' });
    if (r.ok) await keepOnly(c, req, r.response()).catch(() => {});
    return r.response();
  } catch (err) {
    // offline: an older copy is fine for files that stand on their own
    const old = LINKED.test(url.pathname) ? undefined : await c.match(req, { ignoreSearch: true });
    if (old) return old;
    throw err;
  }
}

const WIKI_MAX = 800;
let wikiPuts = 0;
async function keepWiki(req, r) {
  const c = await caches.open('orbis-wiki');
  await c.put(req, r);
  if (++wikiPuts % 40) return;
  const ks = await c.keys();   // oldest first
  await Promise.all(ks.slice(0, Math.max(0, ks.length - WIKI_MAX)).map((k) => c.delete(k)));
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname.endsWith('wikipedia.org') || url.hostname.endsWith('wikimedia.org') || url.hostname.endsWith('wikidata.org')) {
    e.respondWith(fetch(e.request).then(async (r) => {
      // pictures come back "opaque" (status hidden); anything else must have worked to be kept
      if (r.ok || r.type === 'opaque') { const copy = r.clone(); e.waitUntil(keepWiki(e.request, copy).catch(() => {})); return r; }
      return (await caches.match(e.request)) || r;
    }).catch(async () => (await caches.match(e.request)) || Response.error()));
    return;
  }
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/downloads/')) return; // big files: straight from the network
  if (url.pathname.includes('/tiles/') && url.pathname.endsWith('.webp')) {
    e.respondWith(caches.open('orbis-tiles').then(async (c) => (await within(c.match(e.request), 2500).catch(() => undefined)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()).catch(() => {}); return r; })));
    return;
  }
  if (/\/(data|summaries)\//.test(url.pathname) && url.searchParams.has('v')) { e.respondWith(dataFile(e.request, url)); return; }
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
    const net = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()).catch(() => {}); return r.ok || !hit ? r : hit; });
    if (hit && !url.pathname.includes('/vendor/')) {
      // app shell: try the network briefly so updates show up, fall back to the cache
      return Promise.race([net, new Promise((r) => setTimeout(() => r(hit), 1500))]).catch(() => hit);
    }
    if (hit) return hit;
    return net;
  }));
});
