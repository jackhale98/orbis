/* Orbis — a fast historical atlas.
   Borders: Cliopatria (Seshat, CC BY 4.0). Events: Wikidata (CC0). Base: Natural Earth. */

const $ = (s) => document.querySelector(s);
// If the offline helper (service worker) is stuck "activating", every request waits behind it.
// Spot that early and start it afresh, once per session; files saved for offline are kept.
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  navigator.serviceWorker.getRegistration().then((reg) => {
    const w = reg?.active;
    if (!w || w.state !== 'activating') return;
    setTimeout(async () => {
      if (w.state !== 'activating' || sessionStorage.getItem('orbis-sw-reset')) return;
      sessionStorage.setItem('orbis-sw-reset', '1');
      try { await reg.unregister(); } catch {}
      location.reload();
    }, 5000);
  }).catch(() => {});
}
const MIN_Y = -3400, MAX_Y = 2024;   // the same years as in build/events.py and build/check_data.py
const PALETTE = ['#d98f6a', '#a993d6', '#7fb69a', '#d9bd62', '#6fa3cf', '#cf7f8f', '#9dbb63', '#c79a6b', '#8e97da', '#62b5b2'];
const LAND = '#394152', OCEAN = '#0f2136';
const COL = { war: '#ff6a3d', battle: '#ffd166', treaty: '#5fe3c0', ally: '#e9c46a', event: '#c39bff' };
const EV_KIND = { revolution: ['Revolution / coup', '#ff8fab'], disaster: ['Disaster', '#ffa94d'], epidemic: ['Epidemic', '#a3e635'],
  exploration: ['Exploration', '#38bdf8'], event: ['Historic event', '#c39bff'] };
// Non-linear timeline: more room for the dense centuries.
const SEG_P = [0, 0.12, 0.27, 0.45, 0.66, 0.83, 1];
const SEG_Y = [MIN_Y, -1000, 0, 800, 1500, 1800, MAX_Y];
const TICKS = [[-1000, '1000 BC'], [1, 'AD 1'], [800, '800'], [1500, '1500'], [1800, '1800'], [MAX_Y, '2024']];

const store = {
  get(k, d) { try { const v = localStorage.getItem('orbis.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('orbis.' + k, JSON.stringify(v)); } catch {} },
};

const fmtYear = (y) => (y < 0 ? [String(-y), 'BC'] : y < 1000 ? [String(y), 'AD'] : [String(y), '']);
const yStr = (y) => { const [n, e] = fmtYear(y); return e === 'AD' ? 'AD ' + n : e ? n + ' ' + e : n; };
const span = (a, b) => (a === b ? yStr(a) : a < 0 && b < 0 ? `${-a}–${-b} BC` : a < 0 ? `${yStr(a)} – ${yStr(b)}` : `${a < 1000 ? 'AD ' : ''}${a}–${b}`);
// Years from a to b (there is no year 0), and "1 year" / "3 years"
const yearsBetween = (a, b) => b - a - (a < 0 && b > 0 ? 1 : 0);
const plural = (n, one) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
// Dates of a war (its last field: 1 = still going on, 2 = nobody recorded an end) and of a reign (sixth field: 1 = still in office)
const warSpan = (w) => (w[9] === 1 ? `${yStr(w[2])} – today` : w[9] === 2 ? `from ${yStr(w[2])}` : span(w[2], w[3]));
const reignSpan = (r) => (r[5] ? `${yStr(r[2])} – today` : span(r[2], r[3]));
const RANGE_NOTE = 'The atlas runs from 3400 BC to 2024';
const fixZero = (y, dir = 1) => (y === 0 ? dir : y);
const clampY = (y) => Math.max(MIN_Y, Math.min(MAX_Y, y));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LETTERS = { ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', æ: 'ae', œ: 'oe', ß: 'ss', ı: 'i', ə: 'a' };
// For comparing names: no accents, apostrophes or punctuation, so "Hundred Years' War",
// "Serbian–Ottoman" and "Łódź" are found by typing them plainly.
const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[øłđðþæœßıə]/g, (c) => LETTERS[c]).replace(/['’‘ʼʻʿʾ′.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function posToYear(p) {
  p = Math.max(0, Math.min(1, p));
  for (let i = 1; i < SEG_P.length; i++) if (p <= SEG_P[i]) {
    const t = (p - SEG_P[i - 1]) / (SEG_P[i] - SEG_P[i - 1]);
    return fixZero(Math.round(SEG_Y[i - 1] + t * (SEG_Y[i] - SEG_Y[i - 1])));
  }
  return MAX_Y;
}
function yearToPos(y) {
  for (let i = 1; i < SEG_Y.length; i++) if (y <= SEG_Y[i]) {
    return SEG_P[i - 1] + ((y - SEG_Y[i - 1]) / (SEG_Y[i] - SEG_Y[i - 1])) * (SEG_P[i] - SEG_P[i - 1]);
  }
  return 1;
}

/* ---------------- state ---------------- */
const S = {
  year: 1500,
  chunk: -1,
  shownYear: null,
  layers: Object.assign({ wars: true, battles: true, treaties: true, alliances: true, events: true, empires: true, peoples: true, places: true, rivers: true, geo: true, saver: false, capitals: true, roads: true, pop: false, base: 'plain' }, store.get('layers', {})),
  sel: null,           // {type:'polity'|'war'|'battle'|'treaty'|'year', ...}
  hl: [],              // highlighted feature ids in active chunk
  dragging: false,
  yf: 'all',           // filter in the "this year" panel
  month: 0,            // 0 = whole year, 1–12 = a month within the year
  playing: false,
};

let P = null;          // polities.json
let E = null;          // events.json (may be null until loaded / if missing)
let eventsState = 'loading'; // 'loading' | 'ok' | 'missing'
let byQid = new Map(); // qid -> [row indices], kind 0/1 only
let spanByName = [];   // name idx -> [from, to]
let nameByQid = new Map(); // qid -> [name indices]
let firstRow = [];     // name idx -> a row index (for its colour)
let chunkRows = [];    // chunk -> [row indices]
const chunkReady = {};

/* ---------------- map ---------------- */
// Battery saver renders at a lower resolution (about half the pixels on a phone).
function pixelRatioFor() { const d = window.devicePixelRatio || 1; return S.layers.saver ? Math.min(d, 1.25) : Math.min(d, 2); }
const glyphs = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '') + 'fonts/{fontstack}/{range}.pbf';
// Without WebGL (switched off, or a very old device) there is no map: say so instead of loading forever.
function noMap(err) {
  const sub = $('#splash .sub');
  if (sub) { $('#splash').classList.add('failed'); sub.textContent = 'This browser can’t draw the map: it needs WebGL, which is switched off or not supported here. Try turning on hardware acceleration, or another browser.'; }
  throw err;
}
let map;
try { map = new maplibregl.Map({
  container: 'map',
  style: {
    version: 8,
    projection: { type: 'globe' },
    glyphs,
    sky: { 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.9, 4, 0.5, 6, 0] },
    sources: { empty: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
    layers: [
      { id: 'ocean', type: 'background', paint: { 'background-color': OCEAN } },
      { id: 'z-land', type: 'line', source: 'empty' },
      { id: 'z-fill', type: 'line', source: 'empty' },
      { id: 'z-water', type: 'line', source: 'empty' },
      { id: 'z-line', type: 'line', source: 'empty' },
      { id: 'z-events', type: 'line', source: 'empty' },
      { id: 'z-geolabel', type: 'line', source: 'empty' },
      { id: 'z-label', type: 'line', source: 'empty' },
    ],
  },
  center: store.get('center', [24, 38]),
  zoom: store.get('zoom', 1.7),
  minZoom: 0.6,
  maxZoom: 7.5,
  pixelRatio: pixelRatioFor(),
  maxTileCacheSize: 120, // bounded tile cache (imagery especially)
  fadeDuration: 0,
  dragRotate: false,
  pitchWithRotate: false,
  touchPitch: false,
  attributionControl: false,
}); } catch (err) { noMap(err); }
map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'Borders © <a href="https://github.com/Seshat-Global-History-Databank/cliopatria">Cliopatria/Seshat</a> CC BY 4.0 · Events © <a href="https://www.wikidata.org">Wikidata</a> · <a href="https://www.naturalearthdata.com">Natural Earth</a>' }), 'top-left');
map.touchZoomRotate.disableRotation();
map.keyboard.disableRotation();

// Data files are asked for by version (see data-versions.js), so files that refer to each other always match.
const dataURL = (u) => (self.ORBIS_DATA?.[u] ? `${u}?v=${self.ORBIS_DATA[u]}` : u);
const checkFresh = (r) => { if (r.status === 409) offerUpdate(); return r; };
const fetchJSON = (u) => fetch(dataURL(u)).then(checkFresh).then((r) => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchTries(u, tries = 3) { for (let k = 1; ; k++) try { return await fetchJSON(u); } catch (e) { if (k >= tries) throw e; await pause(900 * k); } }
const topo = (t) => topojson.feature(t, t.objects[Object.keys(t.objects)[0]]);

/* ---------------- boot ---------------- */
// The address holds the whole view: #y=1812&at=lon,lat,zoom&open=war:Q78994
const readHash = () => {
  const h = new URLSearchParams(location.hash.slice(1)), y = parseInt(h.get('y'), 10), at = (h.get('at') || '').split(',').map(Number);
  return { year: Number.isFinite(y) ? clampY(fixZero(y)) : null, at: at.length === 3 && at.every(Number.isFinite) && Math.abs(at[1]) <= 90 ? at : null, open: h.get('open') };
};
const startAt = readHash();
let linkYear = startAt.year;
let pendingOpen = startAt.open;   // opened once the data it needs has arrived
S.year = startAt.year ?? clampY(fixZero(store.get('year', 1500)));
if (startAt.at) map.jumpTo({ center: [startAt.at[0], startAt.at[1]], zoom: startAt.at[2] });
history.replaceState({ orbis: 1 }, '');   // a reload starts with nothing open

const mapReady = new Promise((r) => map.on('load', r));
// ---- what's loading: a small registry shown when you tap the loading note ----
const TASKS = new Map(); let taskSeq = 0, tasksQueued = false;
function task(label) {
  const id = ++taskSeq, t = { label, stage: 'waiting', t0: performance.now(), ts: performance.now(), bytes: 0 };
  TASKS.set(id, t); renderTasksSoon();
  return {
    set(stage, extra) { t.stage = stage; t.ts = performance.now(); Object.assign(t, extra || {}); renderTasksSoon(); },
    bytes(n) { t.bytes = n; renderTasksSoon(); },
    done(ok = true, why) { if (t.end) return; t.stage = ok ? 'done' : 'failed' + (why ? `: ${why}` : ''); t.end = performance.now(); renderTasksSoon(); setTimeout(() => { TASKS.delete(id); renderTasksSoon(); }, 10000); },
  };
}
const trackLoad = (label, p) => { const k = task(label); k.set('downloading'); p.then(() => k.done(), (e) => k.done(false, e?.message)); return p; };
function renderTasksSoon() { if (tasksQueued) return; tasksQueued = true; requestAnimationFrame(() => { tasksQueued = false; renderTasks(); }); }
const politiesReady = trackLoad('Places and names of every state', fetchTries('data/polities.json'));
politiesReady.catch(() => {});   // handled in boot()
const baseReady = Promise.all(['land', 'lakes', 'rivers', 'geo'].map((n) => fetchTries(`data/base/${n}.json`)));

(async function boot() {
  buildTicks();
  setThumb(S.year);
  renderYearLabel(S.year);
  // Show the globe as soon as the map engine is up; borders and data stream in after,
  // with a note on the map instead of a blocking splash (matters on slow connections).
  await mapReady;
  $('#splash').classList.add('gone');
  setTimeout(() => $('#splash').remove(), 400);
  baseReady.then(addBase).catch(console.warn);
  showLoading(true, 'Loading the atlas…', 0);
  try { P = await politiesReady; }
  catch (e) { diag('places and names failed: ' + (e?.message || e)); loadError('Couldn’t load the atlas. Tap to try again.', () => location.reload()); return; }
  indexPolities();
  addInteractionLayers();
  addPlaceLayers();
  addCapitalLayers();
  const ci = chunkOf(S.year);
  showLoading(true, null, 0);
  await loadChunk(ci);
  applyYear(true);
  tryOpen();
  document.querySelector('.maplibre-ctrl-attrib, .maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  // the population layer appears in the layers list only once its data has been built
  const popTog = document.querySelector('#layers input[data-layer="pop"]')?.closest('label');
  if (popTog) { popTog.hidden = true; loadPop().then((m) => { if (m && m.years?.length) popTog.hidden = false; }); }
  idle(() => {
    loadPlaces();
  });
  idle(() => loadChunk(ci + 1).then(() => loadChunk(ci - 1)));
  loadEvents();
  if (!store.get('hinted', false)) {
    setTimeout(() => { $('#hint').hidden = false; setTimeout(() => ($('#hint').hidden = true), 4500); store.set('hinted', true); }, 1200);
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    const t0 = performance.now(); let reloading = false;
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      // A new version took over: reload straight away if we've only just opened, otherwise offer it.
      if (performance.now() - t0 < 8000) { reloading = true; location.reload(); return; }
      offerUpdate();
    });
    navigator.serviceWorker.register('sw.js').then((r) => {
      const checked = r.update();
      // A new version asks to take over as soon as it's installed. If the old one is busy at that
      // moment the browser can lose track of the request, so repeat it for as long as one is waiting.
      setInterval(() => r.waiting?.postMessage('takeover'), 5000);
      return checked;
    }).catch(() => {});
    // Fill the offline cache later, on a decent connection, so it never competes with what's on screen.
    // People who saved Orbis for offline use get missing files (after an update) topped up quietly.
    const c = navigator.connection, slow = c && (c.saveData || /(^|-)2g|3g/.test(c.effectiveType || ''));
    const off = offPrefs();
    if (off && !slow) setTimeout(() => navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: 'warm', imagery: off.imagery, summaries: off.summaries })), 60000);
  }
})();

// Everything that can be missing after a bad connection is loaded by a function that can simply be called again.
function loadPlaces() {
  if (!ANC) trackLoad('Ancient places (Pleiades)', fetchTries('data/places/pleiades.json')).then((d) => { ANC = d.places; refreshPlaces(); tryOpen(); }).catch(() => {});
  if (!CITIES) trackLoad('City populations', fetchTries('data/places/cities.json')).then((d) => { CITIES = d.cities; refreshPlaces(); tryOpen(); }).catch(() => {});
}
function loadEvents() {
  if (E) return;
  eventsState = 'loading';
  trackLoad('Wars, battles, treaties and events', fetchTries('data/events.json')).then((e) => {
    E = e; eventsState = 'ok'; indexEvents(); refreshInteractions(); monthsYear = null; renderMonths(); if (S.sel) renderSel(true); tryOpen();
  }).catch((e) => { console.warn('events unavailable', e); eventsState = 'missing'; updateHappening(); if (S.sel) renderSel(true); });
}
addEventListener('online', () => {
  if (!P) return;
  for (const c of Object.keys(chunkFailed)) delete chunkFailed[c];
  loadPlaces(); if (eventsState === 'missing') loadEvents();
  if (RUL?.missing || LIN?.missing) { RUL = LIN = null; if (S.sel) stateData(); }
  if (!CAPS) loadCapitals();
  if (chunkOf(S.year) !== S.chunk) applyYear(true);
});
function offerUpdate() { toast('New version available — tap to refresh', { keep: true, run: () => location.reload() }); }

const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 300));

// Wikidata often names the modern country, or another entry for the same state, as the side in a
// war ("United Kingdom", "France", "Ancient Rome"). These are the mapped states it means; which
// one applies depends on the year (see locate).
const SAME_STATE = {
  Q145: ['Q161885', 'Q174193'],                             // United Kingdom: Great Britain, then the UK
  Q142: ['Q70972', 'Q58296', 'Q219817', 'Q877619', 'Q71084', 'Q207162', 'Q58326', 'Q71092', 'Q70802', 'Q152582', 'Q69829', 'Q200686'],   // France, kingdom to Fifth Republic
  Q3399982: ['Q29'], Q1044536: ['Q29'], Q766543: ['Q80702'],   // Spain; the Hispanic Monarchy
  Q1747689: ['Q201038', 'Q17167', 'Q2277'],                 // Ancient Rome: kingdom, republic, empire
  Q34: ['Q2460755'], Q214102: ['Q30'],                      // Sweden; the Union in the American Civil War
  Q18234383: ['Q161205'], Q63135869: ['Q180114'],           // Safavid Iran; Ayyubids
  Q153136: ['Q699964'], Q256961: ['Q47261'], Q165154: ['Q2577303'],   // Habsburg monarchy; Bavaria; Sardinia
  Q16056854: ['Q171150'], Q1470101: ['Q171150'], Q1649871: ['Q8890160'],   // Hungary; Poland
  Q193619: ['Q258'], Q146328: ['Q928'], Q865: ['Q13426199'], Q3108185: ['Q796'],   // South Africa; Philippines; Republic of China; Iraq
  Q2184: ['Q236036', 'Q15180'], Q36704: ['Q191077', 'Q83286'],   // Soviet Russia; Yugoslavia
};
const otherIds = new Map();   // the reverse: mapped state's id -> the other ids it goes by
function addSameStates() {
  otherIds.clear();
  for (const [q, to] of Object.entries(SAME_STATE)) {
    if (!byQid.has(q)) byQid.set(q, to.flatMap((t) => byQid.get(t) || []));
    for (const t of to) otherIds.set(t, [...(otherIds.get(t) || []), q]);
  }
}
const withOthers = (qs) => { for (const q of [...qs]) for (const o of otherIds.get(q) || []) qs.add(o); return qs; };

function indexPolities() {
  const R = P.rows;
  realmOf = new Map();
  R.forEach((r) => { if (r[3] === 1) realmOf.set(P.names[r[0]][0], r[0]); });
  spanByName = P.names.map(() => [Infinity, -Infinity]);
  chunkRows = P.chunks.slice(0, -1).map(() => []);
  firstRow = P.names.map(() => -1);
  R.forEach((r, i) => {
    const [n, f, t, k] = r;
    const sp = spanByName[n]; if (f < sp[0]) sp[0] = f; if (t > sp[1]) sp[1] = t;
    if (firstRow[n] < 0 && k !== 2) firstRow[n] = i;
    if (k !== 2) {
      const q = P.names[n][2];
      if (q) { let a = byQid.get(q); if (!a) byQid.set(q, (a = [])); a.push(i); }
    }
    for (let c = 0; c < chunkRows.length; c++) if (f < P.chunks[c + 1] && t >= P.chunks[c]) chunkRows[c].push(i);
  });
  addSameStates();
  byDisplay = new Map();
  P.names.forEach((nm, n) => { if (firstRow[n] < 0) return; let a = byDisplay.get(nm[0]); if (!a) byDisplay.set(nm[0], (a = [])); a.push(n); });
  nameByQid = new Map();
  P.names.forEach((nm, n) => { if (nm[2] && firstRow[n] >= 0) { let a = nameByQid.get(nm[2]); if (!a) nameByQid.set(nm[2], (a = [])); a.push(n); } });
}

function chunkOf(y) {
  const C = P ? P.chunks : [MIN_Y];
  for (let i = 0; i < C.length - 1; i++) if (y < C[i + 1]) return i;
  return C.length - 2;
}

function addBase([land, lakes, rivers, geo]) {
  map.addSource('land', { type: 'geojson', data: topo(land), tolerance: 0.5 });
  map.addSource('lakes', { type: 'geojson', data: topo(lakes), tolerance: 0.5 });
  map.addSource('rivers', { type: 'geojson', data: topo(rivers), tolerance: 0.5 });
  map.addLayer({ id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': LAND } }, 'z-land');
  map.addLayer({ id: 'lakes', type: 'fill', source: 'lakes', paint: { 'fill-color': OCEAN } }, 'z-water');
  map.addLayer({ id: 'rivers', type: 'line', source: 'rivers', layout: { visibility: S.layers.rivers ? 'visible' : 'none' },
    paint: { 'line-color': '#4d86b8', 'line-opacity': 0.75, 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.4, 5, 1.4] } }, 'z-water');
  addGeography(geo);
  if (imgMeta) setBaseStyle(S.layers.base);
}

/* ---------------- physical geography: ranges, deserts, basins, seas, peaks ---------------- */
const GEO_TINT = { range: ['#2b2620', 0.32], desert: ['#c9a96a', 0.2], basin: ['#5d9a9a', 0.16], plateau: ['#9c8a66', 0.14],
  delta: ['#6fae7a', 0.22], wetland: ['#6fae7a', 0.22], tundra: ['#b9c6d2', 0.14] };
const GEO_LAYERS = ['geo-tint', 'geo-sea', 'geo-land', 'geo-land2', 'geo-peak', 'river-lbl', 'lake-lbl'];
function addGeography(geo) {
  const v = S.layers.geo ? 'visible' : 'none';
  map.addSource('geo-tint', { type: 'geojson', data: topo(geo.tint), tolerance: 0.6 });
  map.addSource('geo-lbl', { type: 'geojson', data: geo.labels });
  const m = (i) => ['match', ['get', 'c'], ...Object.entries(GEO_TINT).flatMap(([k, c]) => [k, c[i]]), i ? 0 : '#000'];
  map.addLayer({ id: 'geo-tint', type: 'fill', source: 'geo-tint', layout: { visibility: v },
    paint: { 'fill-color': m(0), 'fill-opacity': m(1), 'fill-antialias': false } }, 'z-water');
  const italic = ['Open Sans Italic'];
  const seaLbl = { 'text-color': '#86b2dd', 'text-halo-color': 'rgba(10,25,45,.8)', 'text-halo-width': 1 };
  const landLbl = { 'text-color': '#e3d2a8', 'text-halo-color': 'rgba(20,16,8,.75)', 'text-halo-width': 1.1 };
  const rankOk = (zoomRanks) => ['<=', ['get', 'r'], ['step', ['zoom'], ...zoomRanks]];
  map.addLayer({ id: 'geo-sea', type: 'symbol', source: 'geo-lbl', filter: ['all', ['in', ['get', 'c'], ['literal', ['sea', 'ocean']]], rankOk([1, 2, 3, 3, 5, 4, 9])],
    layout: { visibility: v, 'text-field': ['get', 'n'], 'text-font': italic, 'text-size': ['case', ['==', ['get', 'c'], 'ocean'], 13, 11],
      'text-letter-spacing': ['case', ['==', ['get', 'c'], 'ocean'], 0.3, 0.1], 'text-transform': ['case', ['==', ['get', 'c'], 'ocean'], 'uppercase', 'none'],
      'text-max-width': 7, 'symbol-sort-key': ['get', 'r'], 'text-optional': true }, paint: seaLbl }, 'z-geolabel');
  const landClasses = ['range', 'desert', 'basin', 'plateau', 'plain', 'delta', 'valley', 'tundra', 'wetland', 'peninsula', 'isthmus'];
  map.addLayer({ id: 'geo-land', type: 'symbol', source: 'geo-lbl', minzoom: 1.5, filter: ['all', ['in', ['get', 'c'], ['literal', landClasses]], rankOk([2, 3, 3, 4, 4, 5, 9])],
    layout: { visibility: v, 'text-field': ['get', 'n'], 'text-font': italic, 'text-size': ['interpolate', ['linear'], ['zoom'], 2, 9.5, 6, 13],
      'text-transform': 'uppercase', 'text-letter-spacing': 0.16, 'text-max-width': 8, 'symbol-sort-key': ['get', 'r'], 'text-optional': true },
    paint: { ...landLbl, 'text-opacity': 0.85 } }, 'z-geolabel');
  map.addLayer({ id: 'geo-land2', type: 'symbol', source: 'geo-lbl', minzoom: 4, filter: ['==', ['get', 'c'], 'region'],
    layout: { visibility: v, 'text-field': ['get', 'n'], 'text-font': italic, 'text-size': 11, 'text-max-width': 8 }, paint: { ...landLbl, 'text-opacity': 0.7 } }, 'z-geolabel');
  map.addLayer({ id: 'geo-peak', type: 'symbol', source: 'geo-lbl', minzoom: 3.5, filter: ['in', ['get', 'c'], ['literal', ['peak', 'low']]],
    layout: { visibility: v, 'text-field': ['case', ['==', ['get', 'c'], 'peak'], ['concat', '▲ ', ['get', 'n']], ['concat', '▼ ', ['get', 'n']]],
      'text-font': italic, 'text-size': 10, 'text-anchor': 'top', 'text-max-width': 8, 'symbol-sort-key': ['get', 'r'] }, paint: { ...landLbl, 'text-opacity': 0.8 } }, 'z-geolabel');
  map.addLayer({ id: 'river-lbl', type: 'symbol', source: 'rivers', minzoom: 3, filter: ['has', 'name'],
    layout: { visibility: S.layers.geo && S.layers.rivers ? 'visible' : 'none', 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': italic,
      'text-size': 10.5, 'text-letter-spacing': 0.08, 'symbol-spacing': 320 }, paint: seaLbl }, 'z-geolabel');
  map.addLayer({ id: 'lake-lbl', type: 'symbol', source: 'lakes', minzoom: 3.5, filter: ['has', 'name'],
    layout: { visibility: v, 'text-field': ['get', 'name'], 'text-font': italic, 'text-size': 10.5, 'text-max-width': 6 }, paint: seaLbl }, 'z-geolabel');
}
function setGeoVisibility() {
  for (const id of GEO_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', S.layers.geo && (id !== 'river-lbl' || S.layers.rivers) && !(id === 'geo-tint' && imageryOn()) ? 'visible' : 'none');
}

/* ---------------- border chunks ---------------- */
const yf = (y) => ['all', ['<=', ['get', 'f'], y], ['>=', ['get', 't'], y]];
const pal = ['to-color', ['at', ['get', 'c'], ['literal', PALETTE]]];
// Geometry layers never change filter: the year is applied with feature-state ("on"), which
// updates on the very next frame without re-tiling. Only label layers are re-filtered by year.
const kindLayers = (ci) => [
  { id: `fill${ci}`, kind: ['==', ['get', 'k'], 0] },
  { id: `edge${ci}`, kind: ['==', ['get', 'k'], 0] },
  { id: `emp${ci}`, kind: ['==', ['get', 'k'], 1] },
  { id: `rel${ci}`, kind: ['==', ['get', 'k'], 2] },
  { id: `ppl${ci}`, kind: ['==', ['get', 'k'], 3] },
  { id: `ppe${ci}`, kind: ['==', ['get', 'k'], 3] },
  { id: `hl${ci}`, kind: ['!=', ['get', 'k'], 2] },
  { id: `lbe${ci}`, kind: ['==', ['get', 'k'], 1], label: true },
  { id: `lbu${ci}`, kind: ['all', ['==', ['get', 'k'], 0], ['!', ['get', 'm']]], label: true },
  { id: `lbm${ci}`, kind: ['all', ['==', ['get', 'k'], 0], ['get', 'm']], label: true },
  { id: `lbp${ci}`, kind: ['==', ['get', 'k'], 3], label: true },
];
const ON = ['boolean', ['feature-state', 'on'], false];
const HL = ['boolean', ['feature-state', 'hl'], false];
// Country fills are solid on the plain map and become tints over imagery.
const imageryOn = () => S.layers.base !== 'plain' && !!imgMeta?.[S.layers.base];
function peopleOpacity(dimmed) {
  const im = imageryOn();
  const v = dimmed ? (im ? 0.12 : 0.24) : (im ? 0.3 : 0.5);
  return ['case', ON, ['case', HL, im ? 0.6 : 0.85, v], 0];
}
function fillOpacity(dimmed) {
  const im = imageryOn();
  const v = dimmed ? (im ? 0.12 : 0.42) : (im ? 0.34 : 0.82);
  return ['case', ON, ['case', HL, im ? 0.62 : 0.95, v], 0];
}
let imgMeta = null;
const onSets = {}; // chunk -> Set of feature ids currently switched on
function syncOn(ci, y) {
  const src = `b${ci}`, prev = onSets[ci] || new Set(), next = new Set();
  for (const i of chunkRows[ci]) { const r = P.rows[i]; if (r[1] <= y && r[2] >= y) next.add(i); }
  for (const i of prev) if (!next.has(i)) map.setFeatureState({ source: src, id: i }, { on: false });
  for (const i of next) if (!prev.has(i)) map.setFeatureState({ source: src, id: i }, { on: true });
  onSets[ci] = next;
}

// Era files are decoded in a worker (fetch + TopoJSON -> GeoJSON text) off the main thread.
let decoder = null, decodeSeq = 0;
const decodeWaiting = new Map();
// ---- diagnostics: a small log of what failed, shown under ⓘ → "Something not working?" ----
const DIAG = [];
const diag = (m) => { DIAG.push(`${new Date().toISOString().slice(11, 19)} ${String(m).slice(0, 300)}`); if (DIAG.length > 60) DIAG.shift(); };
addEventListener('error', (e) => diag('error: ' + (e.message || e.target?.src || e.target?.href || 'resource')), true);
addEventListener('unhandledrejection', (e) => diag('rejection: ' + (e.reason?.message || e.reason)));
// Can the map's background thread read shapes handed over as an in-memory blob? Not every
// Safari can; then the shapes are given to it directly (uses a little more memory).
const blobOK = new Promise((res) => {
  try {
    const data = URL.createObjectURL(new Blob(['{"ok":1}'], { type: 'application/json' }));
    const code = URL.createObjectURL(new Blob(['onmessage=function(e){fetch(e.data).then(function(r){return r.json()}).then(function(j){postMessage(!!j.ok)},function(){postMessage(false)})}'], { type: 'text/javascript' }));
    const w = new Worker(code);
    const done = (v) => { clearTimeout(t); try { w.terminate(); } catch {} res(v); if (!v) diag('blob hand-over not supported: using direct data'); };
    const t = setTimeout(() => done(false), 3000);
    w.onmessage = (e) => done(e.data === true); w.onerror = () => done(false);
    w.postMessage(data);
  } catch (e) { diag('blob probe failed: ' + e); res(false); }
});
let blobBroken = false;
blobOK.then((v) => { if (!v) MAX_LOADED = 3; });
// Decode on this page instead (slower to scroll during it, but always works).
async function decodeHere(url, onProgress) {
  diag('decoding on the page: ' + url.split('/').pop());
  onProgress?.({ phase: 'decode-page' });
  const r = checkFresh(await fetch(url));
  if (!r.ok) throw new Error(url.split('/').pop() + ' ' + r.status);
  const t = await r.json();
  const gj = topojson.feature(t, t.objects[Object.keys(t.objects)[0]]);
  return new TextEncoder().encode(JSON.stringify(gj)).buffer;
}
let decoderBroken = false, decoderAlive = false;
function decodeEra(url, onProgress) {
  url = new URL(url, location.href).href;
  if (decoderBroken) return decodeHere(url, onProgress);
  try {
    if (!decoder) {
      decoder = new Worker('decode-worker.js');
      decoder.onmessage = ({ data }) => { decoderAlive = true; const w = decodeWaiting.get(data.id); if (!w) return;
        if (data.cover) { decodeWaiting.delete(data.id); clearTimeout(w.tm); return w.resolve(data.cover); }
        if (!data.buf && !data.error) { w.onProgress?.(data); return; } decodeWaiting.delete(data.id); clearTimeout(w.tm); data.error ? w.reject(new Error(data.error)) : w.resolve(data.buf); };
      // a worker that fails to start would otherwise leave every era "loading" forever
      decoder.onerror = decoder.onmessageerror = (ev) => {
        diag('decoder failed: ' + (ev?.message || 'could not start'));
        decoderBroken = true;
        for (const w of decodeWaiting.values()) { clearTimeout(w.tm); w.cover ? w.reject(new Error('no decoder')) : decodeHere(w.url).then(w.resolve, w.reject); }
        decodeWaiting.clear();
      };
    }
  } catch { decoderBroken = true; return decodeHere(url, onProgress); }
  const id = ++decodeSeq;
  return new Promise((resolve, reject) => {
    // no answer in 12 s: decode here instead
    // a worker that has never answered in 12 s isn't running: decode here instead. A working
    // one that's just busy is left to finish (decoding twice would only slow things down).
    const tm = setTimeout(() => { if (!decoderAlive && decodeWaiting.delete(id)) { diag('decoder silent: decoding on the page'); decodeHere(url).then(resolve, reject); } }, 12000);
    decodeWaiting.set(id, { resolve, reject, tm, url, onProgress });
    decoder.postMessage({ id, url });
  });
}
// Which shapes of an era cover a point ({at, near} feature ids), asked of the same worker.
const coverCache = new Map();
function coverAt(ci, at) {
  const x = ((((at[0] + 180) % 360) + 360) % 360) - 180, key = `${ci}|${x.toFixed(3)}|${at[1].toFixed(3)}`;
  if (!coverCache.has(key)) {
    const entry = { ids: null };
    if (coverCache.size > 200) coverCache.delete(coverCache.keys().next().value);
    coverCache.set(key, entry);
    entry.p = new Promise((resolve, reject) => {
      if (!decoder || decoderBroken) return reject(new Error('no decoder'));
      const id = ++decodeSeq;
      decodeWaiting.set(id, { resolve, reject, cover: true, tm: setTimeout(() => { decodeWaiting.delete(id); reject(new Error('no answer')); }, 20000) });
      decoder.postMessage({ id, url: new URL(dataURL(eraFile(ci)), location.href).href, cover: [x, at[1]] });
    }).then((c) => { entry.ids = c; refreshSheetSoon(); }, (e) => { entry.ids = { failed: true }; diag('place lookup: ' + e.message); refreshSheetSoon(); });
  }
  return coverCache.get(key).ids;
}
// Memory budget: keep the current era, its neighbours and at most one other recently used
// era. Anything further away is unloaded and comes back from the offline cache when needed.
const blobUrls = {}, chunkUsed = {};
let MAX_LOADED = 5;   // 3 when shapes are kept on the page (see blobOK)
function unloadChunk(c) {
  for (const l of kindLayers(c)) if (map.getLayer(l.id)) map.removeLayer(l.id);
  for (const id of [`b${c}`, `l${c}`]) if (map.getSource(id)) map.removeSource(id);
  if (blobUrls[c]) { URL.revokeObjectURL(blobUrls[c]); delete blobUrls[c]; }
  delete chunkReady[c]; delete onSets[c]; delete labelYear[c];
  S.hl = S.hl.filter((h) => h.src !== `b${c}`);
}
// Free far-away eras, never the one being shown, the one the year now needs, or their neighbours.
function evictChunks() {
  const want = chunkOf(S.year), keep = new Set([want - 1, want, want + 1, S.chunk - 1, S.chunk, S.chunk + 1]);
  const loaded = Object.keys(chunkReady).map(Number).filter((c) => chunkReady[c]?.done);
  const far = loaded.filter((c) => !keep.has(c)).sort((a, b) => (chunkUsed[a] || 0) - (chunkUsed[b] || 0));
  let n = loaded.length;
  while (n > MAX_LOADED && far.length) { unloadChunk(far.shift()); n--; }
}
const eraFile = (ci) => `data/borders/c${String(ci).padStart(2, '0')}.topo.json`;
const chunkFailed = {};   // era -> when it last gave up
// Resolves to true when the era is on the map, false when it couldn't be loaded.
function loadChunk(ci) {
  if (!P || ci < 0 || ci >= P.chunks.length - 1) return Promise.resolve(false);
  if (chunkReady[ci]) return chunkReady[ci];
  const k = task(`Borders ${span(P.chunks[ci], P.chunks[ci + 1] - 1)}${ci === chunkOf(S.year) ? '' : ' (nearby era, loaded ahead)'}`);
  k.set('downloading');
  const onProgress = (d) => { if (d.progress != null) k.bytes(d.progress); if (d.phase === 'decode') k.set('decoding the shapes'); if (d.phase === 'decode-page') k.set('decoding on the page (background decoder unavailable)'); };
  const p = (chunkReady[ci] = (async () => {
    let buf, tries = 0;
    for (;;) {
      try { buf = await decodeEra(dataURL(eraFile(ci)), onProgress); break; }
      catch (err) {
        diag(`era ${ci} decode failed (try ${tries + 1}): ${err?.message || err}`);
        if (/ 409$/.test(err?.message)) offerUpdate();
        // a failed era must not stay "loading": try a few times, then say so (see applyYear)
        if (++tries >= 4) throw err;
        k.set(`retrying (attempt ${tries + 1} of 4): ${err?.message || err}`);
        if (chunkOf(S.year) === ci) showLoading(true, `Still loading the borders of ${yStr(S.year)}…`, 0);
        await new Promise((r) => setTimeout(r, 1500 * tries));
      }
    }
    const labels = { type: 'FeatureCollection', features: [] };
    for (const i of chunkRows[ci]) {
      const r = P.rows[i];
      if (r[3] === 2 || r[5] == null) continue;
      labels.features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [r[5], r[6]] },
        properties: { i, f: r[1], t: r[2], k: r[3], a: r[7], m: r[8] >= 0, nm: P.names[r[0]][0] } });
    }
    const vis = 'none', y = S.year;
    // Hand the shapes to the map's worker as a blob URL, so this page doesn't also keep its
    // own copy in memory (iOS reloads pages that use too much).
    let data;
    if (!blobBroken && (await blobOK)) data = blobUrls[ci] = URL.createObjectURL(new Blob([buf], { type: 'application/json' }));
    else data = JSON.parse(new TextDecoder().decode(buf));
    if (map.getSource(`b${ci}`)) unloadChunk(ci), (chunkReady[ci] = p);
    k.set('handing the shapes to the map', { bytes: buf.byteLength });
    map.addSource(`b${ci}`, { type: 'geojson', data, promoteId: 'i', tolerance: 0.4 });
    // the map tiles the shapes in its own background thread; done when it says the source is loaded
    const srcId = `b${ci}`, onSrc = (e) => { if (e.sourceId === srcId && map.isSourceLoaded(srcId)) { map.off('sourcedata', onSrc); k.done(); } };
    map.on('sourcedata', onSrc); setTimeout(() => { map.off('sourcedata', onSrc); k.done(); }, 20000);
    map.addSource(`l${ci}`, { type: 'geojson', data: labels });
    const L = Object.fromEntries(kindLayers(ci).map((l) => [l.id, l.label ? ['all', yf(y), l.kind] : l.kind]));
    const hlOn = ['all', ON, HL];
    map.addLayer({ id: `fill${ci}`, type: 'fill', source: `b${ci}`, filter: L[`fill${ci}`], layout: { visibility: vis },
      paint: { 'fill-color': pal, 'fill-opacity': fillOpacity(S.dimmed), 'fill-antialias': false } }, 'z-fill');
    // Peoples & cultural regions (gap filler): lighter, dashed edges — approximate, not states.
    map.addLayer({ id: `ppl${ci}`, type: 'fill', source: `b${ci}`, filter: L[`ppl${ci}`], layout: { visibility: vis },
      paint: { 'fill-color': pal, 'fill-opacity': peopleOpacity(S.dimmed), 'fill-antialias': false } }, 'z-fill');
    map.addLayer({ id: `ppe${ci}`, type: 'line', source: `b${ci}`, filter: L[`ppe${ci}`], layout: { visibility: vis },
      paint: { 'line-color': '#f4f6fb', 'line-opacity': ['case', ON, 0.7, 0], 'line-dasharray': [2.5, 1.5], 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.6, 6, 1.6] } }, 'z-line');
    map.addLayer({ id: `edge${ci}`, type: 'line', source: `b${ci}`, filter: L[`edge${ci}`], layout: { visibility: vis },
      paint: { 'line-color': imageryOn() ? '#f4f1e8' : '#0b1220', 'line-opacity': ['case', ON, imageryOn() ? 0.5 : 0.55, 0], 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.4, 6, 1.2] } }, 'z-line');
    map.addLayer({ id: `emp${ci}`, type: 'line', source: `b${ci}`, filter: L[`emp${ci}`], layout: { visibility: S.layers.empires ? vis : 'none', 'line-join': 'round' },
      paint: { 'line-color': '#f1f3f8', 'line-opacity': ['case', ON, 0.55, 0], 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.9, 6, 2.2] } }, 'z-line');
    map.addLayer({ id: `rel${ci}`, type: 'line', source: `b${ci}`, filter: L[`rel${ci}`], layout: { visibility: S.layers.alliances ? vis : 'none', 'line-join': 'round' },
      paint: { 'line-color': COL.ally, 'line-opacity': ['case', ON, 0.85, 0], 'line-dasharray': [2, 1.5], 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 1, 6, 2.4] } }, 'z-line');
    map.addLayer({ id: `hl${ci}`, type: 'line', source: `b${ci}`, filter: L[`hl${ci}`], layout: { visibility: vis, 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 1.4, 6, 3], 'line-opacity': ['case', hlOn, 0.95, 0] } }, 'z-events');
    const lblSize = (base, k) => ['interpolate', ['linear'], ['zoom'],
      1, ['min', base + 6, ['max', base - 2, ['*', k, ['ln', ['max', 10, ['get', 'a']]]]]],
      6, ['min', base + 14, ['max', base + 4, ['*', k * 1.6, ['ln', ['max', 10, ['get', 'a']]]]]]];
    const halo = { 'text-color': '#f4f6fb', 'text-halo-color': 'rgba(8,12,22,.85)', 'text-halo-width': 1.3, 'text-halo-blur': 0.4 };
    map.addLayer({ id: `lbe${ci}`, type: 'symbol', source: `l${ci}`, filter: L[`lbe${ci}`], layout: { visibility: vis,
      'text-field': ['get', 'nm'], 'text-font': ['Open Sans Semibold'], 'text-transform': 'uppercase', 'text-letter-spacing': 0.14,
      'text-size': lblSize(9, 0.62), 'text-max-width': 9, 'symbol-sort-key': ['-', 0, ['get', 'a']], 'text-padding': 3 },
      paint: { ...halo, 'text-color': '#ffffff', 'text-opacity': ['interpolate', ['linear'], ['zoom'], 4, 1, 5.5, 0.35] } }, 'z-label');
    map.addLayer({ id: `lbu${ci}`, type: 'symbol', source: `l${ci}`, filter: L[`lbu${ci}`], layout: { visibility: vis,
      'text-field': ['get', 'nm'], 'text-font': ['Open Sans Semibold'], 'text-size': lblSize(8, 0.58), 'text-max-width': 7,
      'symbol-sort-key': ['-', 0, ['get', 'a']], 'text-padding': 2 }, paint: halo }, 'z-label');
    map.addLayer({ id: `lbp${ci}`, type: 'symbol', source: `l${ci}`, filter: L[`lbp${ci}`], minzoom: 1.8, layout: { visibility: vis,
      'text-field': ['get', 'nm'], 'text-font': ['Open Sans Italic'], 'text-size': lblSize(8, 0.5), 'text-max-width': 7,
      'symbol-sort-key': ['-', 1e9, ['get', 'a']], 'text-padding': 2, 'text-optional': true }, paint: { ...halo, 'text-color': '#cfd6e2', 'text-halo-width': 1 } }, `lbe${ci}`); // below state labels, so states win collisions
    map.addLayer({ id: `lbm${ci}`, type: 'symbol', source: `l${ci}`, filter: L[`lbm${ci}`], minzoom: 3, layout: { visibility: vis,
      'text-field': ['get', 'nm'], 'text-font': ['Open Sans Italic'], 'text-size': lblSize(8, 0.55), 'text-max-width': 7,
      'symbol-sort-key': ['-', 0, ['get', 'a']], 'text-padding': 2 }, paint: { ...halo, 'text-color': '#dfe4ee' } }, 'z-label');
    chunkReady[ci].done = true;
    // the era the year needs counts as just used; a preloaded neighbour as used a while ago
    chunkUsed[ci] = ci === chunkOf(S.year) ? performance.now() : chunkUsed[ci] || performance.now() - 1e6;
    if (S.chunk >= 0 && Math.abs(ci - S.chunk) <= 1) showChunks(S.chunk);
    evictChunks();
    delete chunkFailed[ci];
    return true;
  })().catch((e) => { chunkFailed[ci] = performance.now(); console.warn(e); diag(`era ${ci} failed: ${e?.message || e}`); k.done(false, e?.message); delete chunkReady[ci]; return false; }));
  return p;
}

function restyleFills() {
  if (!P) return;
  const im = imageryOn();
  for (let c = 0; c < P.chunks.length - 1; c++) {
    if (map.getLayer(`fill${c}`)) map.setPaintProperty(`fill${c}`, 'fill-opacity', fillOpacity(S.dimmed));
    if (map.getLayer(`ppl${c}`)) map.setPaintProperty(`ppl${c}`, 'fill-opacity', peopleOpacity(S.dimmed));
    if (map.getLayer(`edge${c}`)) { map.setPaintProperty(`edge${c}`, 'line-color', im ? '#f4f1e8' : '#0b1220'); map.setPaintProperty(`edge${c}`, 'line-opacity', ['case', ON, im ? 0.5 : 0.55, 0]); }
  }
}

/* ---------------- base map style: plain / relief / satellite imagery ---------------- */
const TILE_ROOT = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '') + 'tiles/';
function setBaseStyle(mode) {
  if (mode !== 'plain' && !imgMeta?.[mode]) mode = 'plain';
  S.layers.base = mode; store.set('layers', S.layers);
  for (const k of Object.keys(imgMeta || {})) {
    const id = 'img-' + k;
    if (k === mode && !map.getLayer(id)) {
      const m = imgMeta[k];
      map.addSource(id, { type: 'raster', tiles: [TILE_ROOT + k + '/{z}/{x}/{y}.webp'], tileSize: m.tileSize || 512, maxzoom: m.maxzoom,
        attribution: k === 'sat' ? 'Imagery: NASA Blue Marble' : 'Relief: Natural Earth II' });
      map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-fade-duration': 150, 'raster-saturation': k === 'sat' ? -0.05 : 0 } }, 'z-land');
    }
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', k === mode ? 'visible' : 'none');
  }
  const im = mode !== 'plain';
  for (const id of ['land', 'geo-tint']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', im ? 'none' : (id === 'geo-tint' && !S.layers.geo ? 'none' : 'visible'));
  if (map.getLayer('lakes')) map.setPaintProperty('lakes', 'fill-opacity', im ? 0 : 1);
  document.querySelectorAll('#basesel button').forEach((b) => b.classList.toggle('on', b.dataset.base === mode));
  S.styleDirty = true; restyleFills(); styleRoads();
}
fetchJSON('tiles/meta.json').then((m) => {
  imgMeta = m;
  const seg = $('#basesel');
  for (const b of seg.querySelectorAll('button')) b.hidden = b.dataset.base !== 'plain' && !m[b.dataset.base];
  $('#basewrap').hidden = false;
  mapReady.then(() => baseReady.then(() => setBaseStyle(S.layers.base)));
}).catch(() => {});

// The current era's shapes and its neighbours' stay drawn ("warm"), with every shape of the
// neighbours switched off. Crossing an era boundary is then just a feature-state change —
// no re-tiling, no blank flash. Labels are only shown for the current era.
function clearOn(ci) {
  for (const i of onSets[ci] || []) map.setFeatureState({ source: `b${ci}`, id: i }, { on: false });
  onSets[ci] = new Set();
}
function showChunks(cur) {
  if (!P || cur < 0) return;
  for (let c = 0; c < P.chunks.length - 1; c++) {
    if (!chunkReady[c]?.done) continue;
    if (c !== cur && onSets[c]?.size) clearOn(c);
    const warm = Math.abs(c - cur) <= 1;
    for (const l of kindLayers(c)) {
      if (!map.getLayer(l.id)) continue;
      // neighbours keep only their fills drawn (cheap, and enough to avoid a blank flash)
      let v = l.label ? c === cur : c === cur || (warm && !S.layers.saver && /^(fill|ppl)/.test(l.id));
      if (l.id.startsWith('emp')) v = v && S.layers.empires;
      if (l.id.startsWith('rel')) v = v && catOn('alliances');
      if (/^(ppl|ppe|lbp)/.test(l.id)) v = v && S.layers.peoples;
      map.setLayoutProperty(l.id, 'visibility', v ? 'visible' : 'none');
    }
  }
}

function setChunkFilters(ci, y) {
  syncOn(ci, y);
  setLabelFilters(ci, y);
}
const labelYear = {};
function setLabelFilters(ci, y) {
  if (labelYear[ci] === y) return;
  labelYear[ci] = y;
  for (const l of kindLayers(ci)) if (l.label && map.getLayer(l.id)) map.setFilter(l.id, ['all', yf(y), l.kind]);
}

let loadingT = null, loadingRetry = null;
const LOADING_MARK = `<svg class="pw" viewBox="-46 -46 92 92" width="22" height="22" aria-hidden="true"><clipPath id="cl"><circle r="40"/></clipPath><g clip-path="url(#cl)" stroke="#0f2136" stroke-width="2.2" stroke-linejoin="round"><path class="p" pathLength="100" d="M-42 -42 H6 L2 -18 L-14 -8 L-42 -12 Z" fill="#7fa7c9" style="animation-delay:0.00s"/><path class="p" pathLength="100" d="M6 -42 H42 V-4 L18 2 L2 -18 Z" fill="#b9a76a" style="animation-delay:0.18s"/><path class="p" pathLength="100" d="M-42 -12 L-14 -8 L-8 14 L-26 30 L-42 26 Z" fill="#8f86c2" style="animation-delay:0.36s"/><path class="p" pathLength="100" d="M-14 -8 L2 -18 L18 2 L12 22 L-8 14 Z" fill="#6fa39b" style="animation-delay:0.54s"/><path class="p" pathLength="100" d="M18 2 L42 -4 V42 H20 L12 22 Z" fill="#c78f7e" style="animation-delay:0.72s"/><path class="p" pathLength="100" d="M-42 26 L-26 30 L-8 14 L12 22 L20 42 H-42 Z" fill="#9fb98a" style="animation-delay:0.90s"/></g><circle r="40" fill="none" stroke="#e6e9e1" stroke-width="3.2"/><path class="st" d="M-0.5 -7.5 L1.6 -1.9 L7.6 -1.9 L2.8 1.7 L4.6 7.4 L-0.5 4 L-5.6 7.4 L-3.8 1.7 L-8.6 -1.9 L-2.6 -1.9 Z" fill="#fff" stroke="#0f2136" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
// A load that has given up: the note says so and tapping it tries again.
function loadError(text, retry) { showLoading(true, text, 0); loadingRetry = retry; }
function showLoading(on, text, delay = 250) {
  clearTimeout(loadingT); loadingT = null; loadingRetry = null;
  // only mention it if it takes a noticeable moment
  if (on) loadingT = setTimeout(() => { const el = $('#loading'); el.innerHTML = LOADING_MARK + esc(text || `Drawing the borders of ${yStr(S.year)}…`); el.hidden = false; }, delay);
  else $('#loading').hidden = true;
}

/* ---------------- year application (rAF-batched) ---------------- */
let frameQueued = false, lastInteractions = 0, interTimer = null, lastLabels = 0, labelTimer = null;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function setYear(y, opts = {}) {
  y = clampY(fixZero(Math.round(y), opts.dir || 1));
  if (y === S.year && !opts.force) return;
  S.year = y;
  if (!opts.keepMonth) S.month = opts.month || 0;
  renderYearLabel(y);
  setThumb(y);
  if (!frameQueued) { frameQueued = true; requestAnimationFrame(() => { frameQueued = false; applyYear(); }); }
}

function applyYear(force) {
  if (!P) return;
  const y = S.year, ci = chunkOf(y);
  const ready = chunkReady[ci] && chunkReady[ci].done;
  if (!ready) {
    if (S.chunk >= 0) setChunkFilters(S.chunk, y);
    const failed = () => loadError(`Couldn’t load the borders of ${yStr(S.year)}. Tap to try again.`, () => { delete chunkFailed[chunkOf(S.year)]; applyYear(true); });
    // gave up on this era a moment ago: don't hammer the connection, wait for a tap (or for it to come back)
    if (chunkFailed[ci] && performance.now() - chunkFailed[ci] < 30000) { failed(); return saveSoon(); }
    showLoading(true);
    if (!chunkReady[ci]?.awaited) {
      const p = loadChunk(ci); p.awaited = true;
      p.then((ok) => { if (ok || chunkOf(S.year) !== ci) applyYear(true); else failed(); });
    }
    return saveSoon();
  }
  if (!$('#loading').hidden || loadingT) showLoading(false);   // the borders for this year are here
  if (ci !== S.chunk) {
    setChunkFilters(ci, y);
    S.chunk = ci;
    showChunks(ci);
    chunkUsed[ci] = performance.now();
    evictChunks();
    idle(() => loadChunk(ci + 1).then(() => loadChunk(ci - 1)));
    applyHighlight();
    if (S.sel) refreshSheetSoon();
  } else if (force || S.shownYear !== y) {
    syncOn(ci, y);
    clearTimeout(labelTimer);
    const now = performance.now();
    if (!(S.dragging || S.playing) || now - lastLabels > 120) { lastLabels = now; setLabelFilters(ci, y); }
    else labelTimer = setTimeout(() => { lastLabels = performance.now(); setLabelFilters(S.chunk, S.year); }, 130);
  }
  S.shownYear = y;
  renderMonths();
  refreshPlacesSoon();
  // Interaction lines are heavier: throttle while scrubbing, settle after.
  const now = performance.now();
  clearTimeout(interTimer);
  if (!S.dragging && !S.playing || now - lastInteractions > 140) { lastInteractions = now; refreshInteractions(); }
  else interTimer = setTimeout(refreshInteractions, 150);
  saveSoon();
}

let saveT = null;
function saveSoon() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    store.set('year', S.year);
    const c = map.getCenter(); store.set('center', [+c.lng.toFixed(2), +c.lat.toFixed(2)]); store.set('zoom', +map.getZoom().toFixed(2));
    if (!pendingOpen) history.replaceState(history.state || { orbis: 1 }, '', viewHash());
  }, 400);
}
map.on('moveend', saveSoon);


/* ---------------- interactions: wars, battles, treaties ---------------- */
let actorQ = [];
let warBattles = new Map(), warBattlesYear = new Map();
function indexEvents() {
  // Items Wikidata has no English name for (title is just an id) aren't useful on the map.
  const named = (x) => !/^Q\d+$/.test(x[1]);
  E.wars.forEach((w) => { if (!named(w)) { const n = [...new Set(w[7].map((a) => E.actors[a][1]))].slice(0, 3); w[1] = n.length ? n.join(' – ') + ' conflict' : 'Unnamed conflict'; w.unnamed = true; } });
  // nor are ones from years the map doesn't cover
  const shown = (x) => named(x) && x[2] >= MIN_Y && x[2] <= MAX_Y;
  E.treaties = E.treaties.filter(shown); E.battles = E.battles.filter(shown); E.events = (E.events || []).filter(shown);
  // Entries spanning centuries are series or umbrella topics (e.g. "Serbian–Ottoman Wars",
  // 1352–1913), not one war: they stay searchable but aren't drawn or listed as being fought.
  E.wars.forEach((w) => { w.series = w[3] - w[2] > 150; });
  actorQ = E.actors.map((a) => a[0]);
  warBattles = new Map(); warBattlesYear = new Map();
  E.battles.forEach((b, i) => {
    if (b[5] < 0) return;
    let a = warBattles.get(b[5]); if (!a) warBattles.set(b[5], (a = [])); a.push(i);
    let m = warBattlesYear.get(b[5]); if (!m) warBattlesYear.set(b[5], (m = new Map()));
    let l = m.get(b[2]); if (!l) m.set(b[2], (l = [])); l.push(i);
  });
  const d = $('#build-info'); if (d && E.built) d.textContent = `Event data built ${E.built}: ${E.wars.length.toLocaleString()} wars, ${E.battles.length.toLocaleString()} battles, ${E.treaties.length.toLocaleString()} treaties.`;
}

// Where is actor `a` (index into E.actors) in year y? Prefers the Cliopatria polity's label point.
function locate(a, y) {
  const q = actorQ[a];
  const rows = byQid.get(q);
  if (rows) {
    let best = null, bd = Infinity;
    for (const i of rows) {
      const r = P.rows[i]; if (r[5] == null) continue;
      const d = y < r[1] ? r[1] - y : y > r[2] ? y - r[2] : 0;
      if (d < bd || (d === bd && r[7] > P.rows[best][7])) { bd = d; best = i; }
    }
    if (best != null && bd <= 40) {
      const r = P.rows[best], A = E.actors[a];
      // Continent-spanning empires: their label point can be far from the action, so use the capital.
      const p = r[7] > 3e6 && A[2] != null ? [A[2], A[3]] : [r[5], r[6]];
      return { p, row: best, name: P.names[r[0]][0] };
    }
  }
  const A = E.actors[a];
  return A[2] == null ? (rows ? { p: null, name: A[1] } : null) : { p: [A[2], A[3]], row: null, name: A[1] };
}
const actorName = (a, y) => { const l = locate(a, y); return l ? l.name : E.actors[a][1]; };

function gc(a, b, n = 40) {
  const R = Math.PI / 180, toV = ([lo, la]) => [Math.cos(la * R) * Math.cos(lo * R), Math.cos(la * R) * Math.sin(lo * R), Math.sin(la * R)];
  const A = toV(a), B = toV(b);
  const d = Math.acos(Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])));
  if (d < 1e-6) return [a, b];
  const out = []; let prev = null;
  for (let i = 0; i <= n; i++) {
    const t = i / n, s = Math.sin(d), k1 = Math.sin((1 - t) * d) / s, k2 = Math.sin(t * d) / s;
    const x = k1 * A[0] + k2 * B[0], yv = k1 * A[1] + k2 * B[1], z = k1 * A[2] + k2 * B[2];
    let lo = Math.atan2(yv, x) / R; const la = Math.atan2(z, Math.hypot(x, yv)) / R;
    if (prev != null) { while (lo - prev > 180) lo -= 360; while (lo - prev < -180) lo += 360; }
    prev = lo; out.push([lo, la]);
  }
  return out;
}
function centroid(pts) {
  const R = Math.PI / 180; let x = 0, yv = 0, z = 0;
  for (const [lo, la] of pts) { x += Math.cos(la * R) * Math.cos(lo * R); yv += Math.cos(la * R) * Math.sin(lo * R); z += Math.sin(la * R); }
  return [Math.atan2(yv, x) / R, Math.atan2(z, Math.hypot(x, yv)) / R];
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

const FC = (features) => ({ type: 'FeatureCollection', features });
const line = (coords, props) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: props });
const pt = (c, props) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: props });

function addInteractionLayers() {
  for (const s of ['wars', 'hubs', 'battles', 'treaties', 'kevents', 'selpt']) map.addSource(s, { type: 'geojson', data: FC([]) });
  map.addLayer({ id: 'selpt', type: 'circle', source: 'selpt', paint: { 'circle-radius': 9, 'circle-color': 'rgba(255,255,255,0.15)', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } }, 'z-label');
  const kcol = ['match', ['get', 'k'], ...Object.entries(EV_KIND).flatMap(([k, v]) => [k, v[1]]), COL.event];
  map.addLayer({ id: 'kev-glow', type: 'circle', source: 'kevents', paint: { 'circle-radius': 16, 'circle-color': kcol, 'circle-blur': 1, 'circle-opacity': ['case', ['get', 'dim'], 0, 0.5] } }, 'z-events');
  map.addLayer({ id: 'kev', type: 'circle', source: 'kevents', paint: { 'circle-radius': ['interpolate', ['linear'], ['get', 'imp'], 0, 5.5, 1, 8.5], 'circle-color': kcol,
    'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2, 'circle-opacity': ['case', ['get', 'dim'], 0.3, 1], 'circle-stroke-opacity': ['case', ['get', 'dim'], 0.3, 1] } }, 'z-events');
  map.addLayer({ id: 'kev-lbl', type: 'symbol', source: 'kevents', minzoom: 2,
    layout: { 'text-field': ['get', 'nm'], 'text-font': ['Open Sans Semibold'], 'text-size': 12, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 9, 'text-optional': true, 'symbol-sort-key': ['-', 0, ['get', 'imp']] },
    paint: { 'text-color': kcol, 'text-halo-color': 'rgba(12,8,24,.85)', 'text-halo-width': 1.2 } }, 'z-label');
  const W = (lo, hi) => ['interpolate', ['linear'], ['get', 'imp'], 0, lo, 1, hi];
  map.addLayer({ id: 'war-glow', type: 'line', source: 'wars', layout: { 'line-cap': 'round' },
    paint: { 'line-color': COL.war, 'line-blur': 3, 'line-opacity': ['case', ['get', 'dim'], 0.05, 0.28], 'line-width': W(3, 9) } }, 'z-events');
  map.addLayer({ id: 'war-line', type: 'line', source: 'wars', layout: { 'line-cap': 'round' },
    paint: { 'line-color': ['case', ['get', 'sel'], '#ffb199', COL.war], 'line-opacity': ['case', ['get', 'dim'], 0.18, 0.95], 'line-width': W(0.9, 2.6) } }, 'z-events');
  map.addLayer({ id: 'treaty-line', type: 'line', source: 'treaties', filter: ['==', ['geometry-type'], 'LineString'],
    paint: { 'line-color': COL.treaty, 'line-width': 1.6, 'line-dasharray': [1.5, 1.5], 'line-opacity': ['get', 'op'] } }, 'z-events');
  map.addLayer({ id: 'treaty-pt', type: 'circle', source: 'treaties', filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': 5, 'circle-color': COL.treaty, 'circle-stroke-color': '#062a22', 'circle-stroke-width': 1.5, 'circle-opacity': ['get', 'op'], 'circle-stroke-opacity': ['get', 'op'] } }, 'z-events');
  map.addLayer({ id: 'hub', type: 'circle', source: 'hubs',
    paint: { 'circle-radius': ['interpolate', ['linear'], ['get', 'imp'], 0, 3.5, 1, 7], 'circle-color': COL.war,
      'circle-stroke-color': '#2a0d05', 'circle-stroke-width': 1.5, 'circle-opacity': ['case', ['get', 'dim'], 0.25, 1], 'circle-stroke-opacity': ['case', ['get', 'dim'], 0.25, 1] } }, 'z-events');
  map.addLayer({ id: 'battle-glow', type: 'circle', source: 'battles', filter: ['get', 'now'],
    paint: { 'circle-radius': 9, 'circle-color': COL.battle, 'circle-blur': 1, 'circle-opacity': 0.35 } }, 'z-events');
  map.addLayer({ id: 'battle', type: 'circle', source: 'battles',
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, ['case', ['get', 'now'], 3.6, 2.6], 5, ['case', ['get', 'now'], 5.5, 3.5]], 'circle-color': ['case', ['get', 'now'], COL.battle, '#b89a52'],
      'circle-stroke-color': '#241a02', 'circle-stroke-width': 1.2 } }, 'z-events');
  map.addLayer({ id: 'battle-lbl', type: 'symbol', source: 'battles', minzoom: 3.2, filter: ['get', 'now'],
    layout: { 'text-field': ['get', 'nm'], 'text-font': ['Open Sans Italic'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 9, 'text-optional': true },
    paint: { 'text-color': '#ffe3a1', 'text-halo-color': 'rgba(20,14,0,.85)', 'text-halo-width': 1.2 } }, 'z-label');
  setEventVisibility();
}

// A category shows if its layer toggle is on — unless the year panel is filtered to one category.
function catOn(cat) {
  const t = S.sel?.type;
  if (t === 'year' && S.yf !== 'all') return S.yf === cat;
  if (cat === 'wars' && t === 'war') return true;
  if (cat === 'battles' && (t === 'war' || t === 'battle')) return true;
  if (cat === 'treaties' && t === 'treaty') return true;
  if (cat === 'events' && t === 'event') return true;
  return !!S.layers[cat];
}
function setEventVisibility() {
  const v = (on) => (on ? 'visible' : 'none');
  for (const id of ['war-glow', 'war-line', 'hub']) map.getLayer(id) && map.setLayoutProperty(id, 'visibility', v(catOn('wars')));
  for (const id of ['battle', 'battle-glow', 'battle-lbl']) map.getLayer(id) && map.setLayoutProperty(id, 'visibility', v(catOn('battles')));
  for (const id of ['treaty-line', 'treaty-pt']) map.getLayer(id) && map.setLayoutProperty(id, 'visibility', v(catOn('treaties')));
  for (const id of ['kev', 'kev-glow', 'kev-lbl']) map.getLayer(id) && map.setLayoutProperty(id, 'visibility', v(catOn('events')));
  if (S.chunk >= 0) showChunks(S.chunk);
}

const MAX_WARS = 36, MAX_BATTLES = 45;
let current = { wars: [], treaties: [], battles: [], events: [] };

// Is a dated item visible in month mode? (same year: up to and including the month)
const inMonth = (y, m) => !S.month || y < S.year || (m || 0) <= S.month;
// Where a war's lines meet: the centre of this year's battles if there are any (so it
// follows the fighting); otherwise the war's own coordinates; and when Wikidata only
// gives a broad region (e.g. "West Africa"), the point between the participants.
// Great-circle distance in km.
const kmBetween = (a, b) => { const r = Math.PI / 180, s = Math.sin(a[1] * r) * Math.sin(b[1] * r) + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.cos((a[0] - b[0]) * r); return 6371 * Math.acos(Math.min(1, Math.max(-1, s))); };
// The centre of the biggest group of points within ~900 km of each other. For a war fought in
// one region that's the plain centre; for one fought on several continents it's the main
// theatre, instead of an average that lands in mid-ocean.
function mainCluster(pts, km = 900) {
  if (pts.length <= 2) return pts.length === 2 && kmBetween(pts[0], pts[1]) > km ? pts[0] : centroid(pts);
  let best = null, bestN = -1;
  for (const p of pts) { const n = pts.filter((q) => kmBetween(p, q) <= km).length; if (n > bestN) { bestN = n; best = p; } }
  return centroid(pts.filter((q) => kmBetween(best, q) <= km));
}
function warHub(w, y, locs) {
  const W = E.wars[w], by = warBattlesYear.get(w);
  let bs = by && (by.get(y) || by.get(y - 1) || by.get(y + 1));
  if (bs && S.month && y === S.year) {
    const near = bs.filter((b) => E.battles[b][2] === y && E.battles[b][8] && Math.abs(E.battles[b][8] - S.month) <= 1);
    if (near.length) bs = near;
  }
  if (bs) return mainCluster(bs.map((b) => [E.battles[b][3], E.battles[b][4]]));
  // no battles that year: the war's own place, or (if it only has a centre of all its battles)
  // the main theatre of all its battles, or the main group of the sides
  const all = warBattles.get(w);
  if (W[8] === 2 && all && all.length) return mainCluster(all.map((b) => [E.battles[b][3], E.battles[b][4]]));
  const broad = W[8] === 1 || W[8] === -1;
  if (W[5] != null && !(broad && locs.length > 1)) return [W[5], W[6]];
  return locs.length > 1 ? mainCluster(locs.map((l) => l.p), 1500) : W[5] != null ? [W[5], W[6]] : null;
}

function warGeometry(w, y, feats, hubs, props) {
  const W = E.wars[w];
  const yy = Math.max(W[2], Math.min(W[3], y));
  const locs = W[7].map((a) => locate(a, yy)).filter((l) => l && l.p);
  if (!locs.length) return;
  const hub = warHub(w, yy, locs);
  if (!hub) return;
  const seen = new Set();
  for (const l of locs) {
    const k = l.p.join(); if (seen.has(k)) continue; seen.add(k);
    if (dist(l.p, hub) < 0.6) continue;
    feats.push(line(gc(l.p, hub), { w, ...props }));
  }
  hubs.push(pt(hub, { w, ...props }));
}

function refreshInteractions() {
  if (!E || !map.getSource('wars')) { updateHappening(); applyHighlight(); return; }
  const y = S.year, sel = S.sel;
  // Active wars by importance
  const active = [];
  for (let i = 0; i < E.wars.length; i++) { const w = E.wars[i]; if (w[2] > y) break; if (w[3] >= y && !w.series) active.push(i); }
  active.sort((a, b) => E.wars[b][4] - E.wars[a][4]);
  const maxSL = Math.max(1, ...active.slice(0, 5).map((i) => E.wars[i][4]));
  const focusWars = sel?.type === 'war' ? new Set([sel.id]) : sel?.type === 'polity' ? new Set(polityWars(sel, y)) : null;
  const shown = new Set(active.slice(0, MAX_WARS));
  if (focusWars) focusWars.forEach((w) => shown.add(w));
  const feats = [], hubs = [];
  for (const w of shown) {
    const imp = Math.min(1, Math.sqrt(E.wars[w][4] / maxSL));
    const isSel = focusWars ? focusWars.has(w) : false;
    warGeometry(w, y, feats, hubs, { imp: isSel ? Math.max(imp, 0.7) : imp, sel: isSel, dim: !!focusWars && !isSel });
  }
  map.getSource('wars').setData(FC(feats));
  map.getSource('hubs').setData(FC(hubs));

  // Battles: this year (or the selected war's battles so far)
  const bfeats = [];
  let allBattles = null;
  if (sel?.type === 'war' || sel?.type === 'battle') {
    const wid = sel.type === 'war' ? sel.id : E.battles[sel.id][5];
    for (const b of warBattles.get(wid) || (sel.type === 'battle' ? [sel.id] : [])) {
      const B = E.battles[b]; if ((B[2] > y || !inMonth(B[2], B[8])) && sel.type === 'war' && y >= E.wars[wid][2]) continue;
      bfeats.push(pt([B[3], B[4]], { b, now: (B[2] === y && (!S.month || B[8] === S.month)) || (sel.type === 'battle' && b === sel.id), nm: B[1] }));
    }
    if (sel.type === 'battle' && !warBattles.get(wid)) { const B = E.battles[sel.id]; bfeats.push(pt([B[3], B[4]], { b: sel.id, now: true, nm: B[1] })); }
  } else {
    const bs = [];
    for (let i = lowerBound(E.battles, y, 2); i < E.battles.length && E.battles[i][2] === y; i++) if (inMonth(y, E.battles[i][8])) bs.push(i);
    // in month mode: this month's battles first, then earlier ones (faded)
    const cur = (b) => !S.month || E.battles[b][8] === S.month;
    bs.sort((a, b) => (cur(b) - cur(a)) || E.battles[b][6] - E.battles[a][6]);
    allBattles = bs;
    for (const b of bs.slice(0, MAX_BATTLES)) { const B = E.battles[b]; bfeats.push(pt([B[3], B[4]], { b, now: cur(b), nm: B[1] })); }
  }
  map.getSource('battles').setData(FC(bfeats));

  // Treaties signed this year (this month, when stepping by month)
  const tfeats = [], tl = [];
  for (let i = lowerBound(E.treaties, y, 2); i < E.treaties.length && E.treaties[i][2] === y; i++) if (inMonth(y, E.treaties[i][7])) tl.push(i);
  if (sel?.type === 'treaty' && !tl.includes(sel.id)) tl.push(sel.id);
  for (const t of tl) {
    const T = E.treaties[t], op = sel?.type === 'treaty' ? (t === sel.id ? 1 : 0.15) : 1;
    const locs = T[6].map((a) => locate(a, T[2])).filter((l) => l && l.p);
    const at = T[3] != null ? [T[3], T[4]] : locs.length > 1 ? centroid(locs.map((l) => l.p)) : null;
    if (!at) continue;
    for (const l of locs) if (dist(l.p, at) > 0.6) tfeats.push(line(gc(l.p, at), { t, op }));
    tfeats.push(pt(at, { t, op }));
  }
  map.getSource('treaties').setData(FC(tfeats));
  const al = sel?.type === 'actor' ? locate(sel.id, y) : null;
  map.getSource('selpt').setData(FC(al && al.p ? [pt(al.p, {})] : []));

  // Key events happening this year
  const kev = [], EV = E.events || [];
  for (let i = 0; i < EV.length; i++) { const e = EV[i]; if (e[2] > y) break; if (e[3] >= y && inMonth(e[2], e[9])) kev.push(i); }
  if (sel?.type === 'event' && !kev.includes(sel.id)) kev.push(sel.id);
  kev.sort((a, b) => EV[b][6] - EV[a][6]);
  const maxEv = Math.max(1, ...kev.slice(0, 3).map((i) => EV[i][6]));
  map.getSource('kevents').setData(FC(kev.slice(0, 80).map((i) => { const e = EV[i];
    return pt([e[4], e[5]], { e: i, k: e[8], nm: e[1], imp: Math.min(1, Math.sqrt(e[6] / maxEv)), dim: sel?.type === 'event' && sel.id !== i }); })));
  current = { wars: active, treaties: tl.filter((t) => E.treaties[t][2] === y), battles: allBattles || bfeats.map((f) => f.properties.b), events: kev.filter((i) => EV[i][2] <= y) };
  updateHappening();
  if (S.sel && S.sel.type !== 'battle' && S.sel.type !== 'treaty') refreshSheetSoon();
  applyHighlight();
}

function lowerBound(arr, y, k) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m][k] < y) lo = m + 1; else hi = m; } return lo; }

function activeRelations(y) {
  const out = [];
  if (!P || S.chunk < 0) return out;
  for (const i of chunkRows[chunkOf(y)]) { const r = P.rows[i]; if (r[3] === 2 && r[1] <= y && r[2] >= y) out.push(i); }
  return out;
}

// Badge on the "this year" button: number of wars (red) or other happenings (blue).
function updateHappening() {
  const y = S.year, badge = $('#year-badge');
  const w = E ? current.wars.length : 0;
  const other = (E ? current.battles.length + current.treaties.length + (current.events || []).length : 0) + activeRelations(y).length;
  const n = w || other;
  badge.hidden = !n;
  badge.textContent = n > 99 ? '99+' : n;
  badge.classList.toggle('quiet', !w);
  $('#btn-year').setAttribute('aria-label', `What's happening in ${yStr(y)}: ${w} wars, ${other} other events`);
}

/* ---------------- highlight ---------------- */
function highlightRows() {
  const sel = S.sel, y = S.year; if (!sel || !P) return [];
  const rowsFor = (q) => (byQid.get(q) || []).filter((i) => P.rows[i][1] <= y && P.rows[i][2] >= y);
  if (sel.type === 'polity') return P.rows.map((r, i) => i).filter((i) => P.rows[i][0] === sel.n && P.rows[i][1] <= y && P.rows[i][2] >= y);
  if (sel.type === 'ruler' && sel.n != null) return polityRowsNow(sel.n);
  if (sel.type === 'cap' && CAPS) return namesForQ(CAPS[sel.id][5]).flatMap((m) => polityRowsNow(m));
  if (sel.type === 'rel') return [sel.id, ...(P.rows[sel.id][9] || []).flatMap((c) => polityRowsNow(c))].filter((i) => P.rows[i][1] <= y && P.rows[i][2] >= y);
  if (sel.type === 'road') return [];
  if (!E) return [];
  let acts = sel.type === 'war' ? E.wars[sel.id][7] : sel.type === 'battle' ? E.battles[sel.id][7] : sel.type === 'treaty' ? E.treaties[sel.id][6] : sel.type === 'event' ? E.events[sel.id][7] : [];
  if (sel.type === 'year') {
    const f = S.yf;
    acts = [];
    if (f === 'all' || f === 'wars') for (const w of current.wars.slice(0, MAX_WARS)) acts.push(...E.wars[w][7]);
    if (f === 'treaties') for (const t of current.treaties) acts.push(...E.treaties[t][6]);
    if (f === 'events') for (const e of current.events) acts.push(...E.events[e][7]);
    if (f === 'battles') for (const b of current.battles) acts.push(...E.battles[b][7]);
    if (f === 'alliances') return activeRelations(y).flatMap((i) => (P.rows[i][9] || []).flatMap((c) => polityRowsNow(c)));
  }
  return acts.flatMap((a) => rowsFor(actorQ[a]));
}
function applyHighlight() {
  if (S.chunk < 0) return;
  const src = `b${S.chunk}`;
  const want = new Set((S.sel && S.sel.type === 'polity' ? polityRowsNow(S.sel.n) : highlightRows()).filter((i) => chunkOf(S.year) === S.chunk));
  for (const { src: s, id } of S.hl) if (!(s === src && want.has(id))) map.getSource(s) && map.setFeatureState({ source: s, id }, { hl: false });
  for (const id of want) map.setFeatureState({ source: src, id }, { hl: true });
  S.hl = [...want].map((id) => ({ src, id }));
  const dimmed = !!(S.sel && want.size);
  if (dimmed === S.dimmed && !S.styleDirty) return;
  S.dimmed = dimmed; S.styleDirty = false;
  restyleFills();
}
// Selecting "Kingdom of France" means the whole realm: the royal domain, the composite
// "(Kingdom of France)" and every territory recorded as part of it that year.
let realmOf = new Map(); // display name -> composite name index
function realmIndex(n) { return realmOf.get(P.names[n][0]); }
function polityRowsNow(n) {
  const y = S.year, out = [], c = realmIndex(n);
  for (const i of chunkRows[chunkOf(y)] || []) {
    const r = P.rows[i];
    if (r[1] > y || r[2] < y) continue;
    if (r[0] === n || (c != null && (r[0] === c || r[8] === c))) out.push(i);
  }
  return out;
}
function realmMembers(n, y) {
  const c = realmIndex(n); if (c == null) return [];
  const out = new Set();
  for (const i of chunkRows[chunkOf(y)] || []) { const r = P.rows[i]; if (r[8] === c && r[1] <= y && r[2] >= y && r[0] !== n && P.names[r[0]][0] !== P.names[n][0]) out.add(r[0]); }
  return [...out];
}

/* ---------------- polity interactions ---------------- */
function polityQids(n, y) {
  const q = new Set(); const nm = P.names[n]; if (nm[2]) q.add(nm[2]);
  // include the empire it belongs to (wars are often recorded against the empire)
  for (const i of chunkRows[chunkOf(y)] || []) { const r = P.rows[i]; if (r[0] === n && r[1] <= y && r[2] >= y && r[8] >= 0 && P.names[r[8]][2]) q.add(P.names[r[8]][2]); }
  return withOthers(q);
}
// Is this Wikidata id used by another polity on the map in year y? (e.g. Xiongnu / Southern Xiongnu)
function sharedNow(n, y) {
  const q = P.names[n][2]; if (!q) return false;
  return namesForQ(q).some((m) => P.names[m][0] !== P.names[n][0] && spanByName[m][0] <= y && spanByName[m][1] >= y);
}
// For a shared entry, keep a war only if its fighting (that year) was near this polity's land.
function warNearPolity(w, n, y) {
  const lp = polityRowsNow(n).map((i) => [P.rows[i][5], P.rows[i][6]]).filter((p) => p[0] != null);
  if (!lp.length) return true;
  const yy = Math.max(E.wars[w][2], Math.min(E.wars[w][3], y));
  const hub = warHub(w, yy, []);
  if (!hub) return true;
  return lp.some((p) => kmBetween(p, hub) <= 1200);
}
function warNearPolityAt(w, n, y) {
  const lp = P.rows.filter((r) => r[0] === n && r[1] <= y && r[2] >= y && r[5] != null).map((r) => [r[5], r[6]]);
  if (!lp.length) return true;
  const hub = warHub(w, Math.max(E.wars[w][2], Math.min(E.wars[w][3], y)), []);
  return !hub || lp.some((p) => kmBetween(p, hub) <= 1200);
}
function polityWars(sel, y) {
  if (!E) return [];
  const qs = polityQids(sel.n, y), out = [];
  for (let i = 0; i < E.wars.length; i++) { const w = E.wars[i]; if (w[2] > y) break; if (w[3] >= y && !w.series && w[7].some((a) => qs.has(actorQ[a]))) out.push(i); }
  const shared = sharedNow(sel.n, y);
  return (shared ? out.filter((w) => warNearPolity(w, sel.n, y)) : out).sort((a, b) => E.wars[b][4] - E.wars[a][4]);
}

/* ---------------- sheet ---------------- */
const wikiCache = new Map();
// Saved summaries (for offline reading): shards of {qid: [title, description, extract, thumbnail]}
const SUM_SHARDS = 64, sumShards = new Map(), packed = new Map();
const sumOn = () => !!offPrefs()?.summaries || !navigator.onLine;
function sumLookup(q) {
  if (!q || !/^Q\d+$/.test(q)) return Promise.resolve(null);
  const k = +q.slice(1) % SUM_SHARDS;
  if (!sumShards.has(k)) {
    if (sumShards.size >= 12) sumShards.delete(sumShards.keys().next().value); // keep memory small
    sumShards.set(k, fetchJSON(`summaries/s${String(k).padStart(2, '0')}.json`).catch((e) => { if (!/ 404$/.test(e.message)) sumShards.delete(k); return null; }));
  }
  return sumShards.get(k).then((s) => {
    const e = s?.[q];
    if (e) packed.set(e[0], { title: e[0], description: e[1], extract: e[2], thumbnail: e[3] ? { source: e[3] } : null,
      content_urls: { mobile: { page: 'https://en.m.wikipedia.org/wiki/' + encodeURIComponent(e[0].replace(/ /g, '_')) } } });
    return e ? e[0] : null;
  });
}
async function wiki(title) {
  if (!title) return null;
  if (packed.has(title)) return packed.get(title);
  if (wikiCache.has(title)) return wikiCache.get(title);
  const p = fetch('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title.replace(/ /g, '_')))
    .then((r) => { if (r.ok) return r.json(); if (r.status !== 404) wikiCache.delete(title); return null; })
    .catch(() => { wikiCache.delete(title); return null; });   // try again next time
  wikiCache.set(title, p); return p;
}
// Resolve the English Wikipedia title for a Wikidata id (exact), else search by name.
const titleCache = new Map();
function wikiTitle({ q, name, hint }) {
  const key = q || name + '|' + (hint || '');
  if (titleCache.has(key)) return titleCache.get(key);
  const saved = q && sumOn() ? sumLookup(q) : Promise.resolve(null);
  const byQ = q ? saved.then((t) => t || fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${q}&props=sitelinks&sitefilter=enwiki&format=json&origin=*`)
    .then((r) => r.json()).then((d) => d.entities?.[q]?.sitelinks?.enwiki?.title || null).catch(() => { titleCache.delete(key); return null; })) : Promise.resolve(null);
  const p = byQ.then((t) => t || fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(name + (hint ? ' ' + hint : ''))}&srlimit=1&format=json&origin=*`)
    .then((r) => r.json()).then((d) => d.query?.search?.[0]?.title || name).catch(() => { titleCache.delete(key); return name; }));
  titleCache.set(key, p); return p;
}
function wikiBlock(title, q) {
  const id = 'w' + Math.random().toString(36).slice(2);
  let resolved = '';
  // a saved summary (looked up by Wikidata id) comes first when offline reading is on
  (q && sumOn() ? sumLookup(q) : Promise.resolve(null)).then((t) => t || title).then((t) => { resolved = t || ''; return wiki(t); }).then((d) => {
    const el = document.getElementById(id); if (!el) return;
    if (!d || !d.extract) {
      el.innerHTML = !navigator.onLine ? `<div class="empty">Offline — ${offPrefs()?.summaries ? 'no saved summary for this one.' : 'save Wikipedia summaries under ⓘ to read them without a connection.'}</div>`
        : resolved ? `<a class="wlink" href="https://en.m.wikipedia.org/w/index.php?search=${encodeURIComponent(resolved)}" target="_blank" rel="noopener">Search Wikipedia for “${esc(resolved)}” ›</a>` : '';
      return;
    }
    el.innerHTML = `<div class="wiki">${d.thumbnail ? `<img src="${esc(d.thumbnail.source)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<p>${esc(d.extract)}</p></div>
      <a class="wlink" href="${esc(d.content_urls?.mobile?.page || d.content_urls?.desktop?.page || '#')}" target="_blank" rel="noopener">Read on Wikipedia ›</a>`;
  });
  return `<div id="${id}"><div class="empty">Loading summary…</div></div>`;
}

/* ---- Bottom sheet ----------------------------------------------------------------
   One mechanism only: the sheet keeps its size and slides (transform: translateY).
   Rest positions: open (0), collapsed (only the title bar shows; the rest slides behind
   the timeline) and closed (off the bottom). It tracks the finger 1:1 and on release
   settles at the position the gesture was heading for (position + velocity), with a
   decelerating curve and no bounce. */
const sheetEl = $('#sheet');
let sheetState = 'closed', sheetY = 0;
const EASE = 'transform 340ms cubic-bezier(.32,.72,0,1)';
const sheetH = () => sheetEl.offsetHeight;
function peekOffset() { return Math.max(0, sheetH() - 64); }
// On a wide screen (or a phone on its side) the sheet is a panel down the left instead: it doesn't
// slide or drag, collapsing just leaves its title bar.
const sideMode = matchMedia('(min-width: 1000px) and (min-height: 501px), (min-width: 640px) and (max-height: 500px)');
const sideW = () => (sideMode.matches && !sheetEl.hidden && sheetState !== 'closed' ? $('#sheetwrap').offsetLeft + $('#sheetwrap').offsetWidth : 0);
const restY = (st) => (sideMode.matches ? (st === 'closed' ? 1 : 0) : st === 'open' ? 0 : st === 'peek' ? peekOffset() : sheetH() + 30);
function moveSheet(y, animate) {
  sheetY = y;
  sheetEl.style.transition = animate ? EASE : 'none';
  sheetEl.style.transform = !sideMode.matches ? `translate3d(0, ${y}px, 0)` : y > 0 ? 'translate3d(calc(-100% - 30px), 0, 0)' : 'none';
}
function settle(st, after) {
  if (st === 'peek') sheetEl.scrollTop = 0;
  sheetState = st;
  sheetEl.classList.toggle('peek', st === 'peek');
  $('#sheet-head').setAttribute('aria-hidden', String(st !== 'peek'));
  $('#sheet-body').inert = st === 'peek';     // nothing behind the title bar should take focus
  $('#sheet-peek').setAttribute('aria-label', st === 'peek' ? 'Expand' : 'Collapse');
  moveSheet(restY(st), true);
  const done = () => { sheetEl.removeEventListener('transitionend', done); clearTimeout(tm); after && after(); };
  const tm = setTimeout(done, 420);
  sheetEl.addEventListener('transitionend', done);
  sheetVisible();
  if (st !== 'closed') padMap();
}
function openSheet(html) {
  $('#sheet-body').innerHTML = html;
  const st = S.peekNext ? 'peek' : 'open'; S.peekNext = false;
  // Android back (and browser back) closes the sheet instead of leaving the app
  if ((sheetEl.hidden || sheetState === 'closed') && !history.state?.sheet) history.pushState({ orbis: 1, sheet: 1 }, '', location.hash);
  sheetEl.scrollTop = 0;
  if (sheetEl.hidden || sheetState === 'closed') {
    sheetEl.hidden = false;
    moveSheet(sheetH() + 30, false);          // start just below the screen…
    sheetEl.getBoundingClientRect();          // …commit that position…
    requestAnimationFrame(() => settle(st)); // …then slide up
  } else settle(st);
  // someone using the keyboard should land in what they opened
  if (byKeyboard) sheetEl.focus({ preventScroll: true });
}
let byKeyboard = false;
document.addEventListener('keydown', () => { byKeyboard = true; }, true);
document.addEventListener('pointerdown', () => { byKeyboard = false; }, true);
function setPeek(on) { settle(on ? 'peek' : 'open'); }
// Content that arrives later (a summary, a picture) makes the sheet taller; keep a tucked sheet showing only its header.
if (window.ResizeObserver) new ResizeObserver(() => { if (!sheetEl.hidden && sheetState === 'peek' && !S.sheetDrag) { moveSheet(restY('peek'), false); sheetVisible(); } }).observe(sheetEl);
$('#sheet-peek').onclick = () => setPeek(sheetState !== 'peek');
// How much of the sheet is on screen (for the map padding and the month rail).
function sheetVisible() {
  document.documentElement.style.setProperty('--side', sideW() + 'px');
  document.body.classList.toggle('side-open', sideW() > 0);
  const v = sheetEl.hidden || sideMode.matches ? 0 : Math.max(0, sheetH() - restY(sheetState));
  document.documentElement.style.setProperty('--sheet-vis', v + 'px');
  return v;
}
(() => {
  let y0 = 0, x0 = 0, base = 0, mode = null, lastY = 0, lastT = 0, vel = 0, active = false;
  const start = (x, y) => { if (sideMode.matches) return; active = true; mode = null; x0 = x; y0 = lastY = y; lastT = performance.now(); vel = 0; base = sheetY; };
  const move = (x, y, e, fromHandle) => {
    if (!active) return;
    const dy = y - y0, dx = x - x0, now = performance.now();
    vel = 0.8 * ((y - lastY) / Math.max(1, now - lastT)) + 0.2 * vel; lastY = y; lastT = now;
    if (mode === null) {
      if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
      // Take over for vertical moves on the handle/title, on a collapsed sheet, or when
      // pulling down while the content is already scrolled to the top. Otherwise it's a scroll.
      const vertical = Math.abs(dy) > Math.abs(dx);
      mode = vertical && (fromHandle || sheetState === 'peek' || (dy > 0 && sheetEl.scrollTop <= 0)) ? 'drag' : 'scroll';
      if (mode === 'drag') { y0 = y; base = sheetY; S.sheetDrag = true; }
    }
    if (mode !== 'drag') return;
    e?.cancelable && e.preventDefault();
    let ny = base + (y - y0);
    if (ny < 0) ny = -Math.sqrt(-ny) * 3;                 // gentle resistance above fully open
    moveSheet(ny, false);
  };
  const end = () => {
    if (!active) return;
    active = false; S.sheetDrag = false;
    if (mode !== 'drag') return;
    // where would it come to rest? (current position projected by the release speed)
    const proj = sheetY + vel * 180;
    const cands = [['open', restY('open')], ['peek', restY('peek')], ['closed', restY('closed')]];
    let target = cands.reduce((a, c) => (Math.abs(c[1] - proj) < Math.abs(a[1] - proj) ? c : a))[0];
    if (vel > 1.2 && target === 'open') target = 'peek';    // a flick always moves at least one step
    if (vel < -1.2) target = 'open';
    if (target === 'closed') closeSheet(); else settle(target);
  };
  const onHandle = (t) => !!t.closest?.('.grab, .kicker, .sheet-title, .back');
  // a drag that starts on the lifeline belongs to the lifeline, not the sheet
  sheetEl.addEventListener('touchstart', (e) => { if (e.touches.length === 1 && !e.target.closest('.life')) { start(e.touches[0].clientX, e.touches[0].clientY); sheetEl._h = onHandle(e.target); } }, { passive: true });
  sheetEl.addEventListener('touchmove', (e) => move(e.touches[0].clientX, e.touches[0].clientY, e, sheetEl._h), { passive: false });
  sheetEl.addEventListener('touchend', end); sheetEl.addEventListener('touchcancel', end);
  sheetEl.addEventListener('mousedown', (e) => { if (onHandle(e.target) && !sideMode.matches) { start(e.clientX, e.clientY); sheetEl._h = true; e.preventDefault(); } });
  addEventListener('mousemove', (e) => active && move(e.clientX, e.clientY, null, true));
  addEventListener('mouseup', end);
  // a tap on a collapsed sheet opens it
  sheetEl.addEventListener('click', (e) => { if (sheetState === 'peek' && !e.target.closest('button, a')) settle('open'); });
  addEventListener('resize', () => { if (!sheetEl.hidden) moveSheet(restY(sheetState), false); sheetVisible(); });
})();
// Keep the globe centred in the space above the timeline and the visible part of the sheet.
const sheetPad = () => ({ bottom: sheetEl.hidden || sheetState === 'closed' ? 0 : Math.min(sheetVisible(), innerHeight * 0.5) * 0.85, top: 0, left: sideW() * 0.9, right: 0 });
function padMap() { if (Date.now() < camLock) return; map.easeTo({ padding: sheetPad(), duration: 340 }); }

/* ---- history: Back closes whatever was opened last ----
   Every state says what is open: { orbis: 1, sheet?: 1, modal?: id }. */
let afterBack = null;
addEventListener('popstate', () => {
  const st = history.state || {};
  for (const id of MODALS) if (!$('#' + id).hidden && st.modal !== id) hideModal(id);
  if (!sheetEl.hidden && sheetState !== 'closed' && !st.sheet) closeSheet(true);
  if (st.orbis) saveSoon();       // the entry we came back to has an old address
  const f = afterBack; afterBack = null; f?.();
});
// A pasted or edited address (our own steps always carry a state)
addEventListener('hashchange', () => {
  if (history.state?.orbis) return;
  history.replaceState({ orbis: 1 }, '');
  const h = readHash();
  stopPlay();
  if (h.at) map.jumpTo({ center: [h.at[0], h.at[1]], zoom: h.at[2] });
  if (h.year != null) { setYear(h.year); applyYear(true); }
  pendingOpen = h.open; linkYear = h.year; tryOpen(!!h.at);
});

/* ---- dialogs: about, search, year entry ---- */
const MODALS = ['about', 'search', 'yearbox'];
const openModalId = () => MODALS.find((id) => !$('#' + id).hidden);
let modalFrom = null;
function openModal(id, focus) {
  const el = $('#' + id);
  if (!el.hidden) return;
  modalFrom = document.activeElement;
  stopPlay();
  el.hidden = false;
  for (const x of ['#map', '#topbar', '#panel', '#monthrail']) $(x).inert = true;
  history.pushState({ ...(history.state || { orbis: 1 }), modal: id }, '');
  setTimeout(() => { const f = focus && $(focus); (f || el).focus({ preventScroll: true }); f?.select?.(); }, 50);
}
function hideModal(id) {
  $('#' + id).hidden = true;
  for (const x of ['#map', '#topbar', '#panel', '#monthrail']) $(x).inert = false;
  if (modalFrom?.isConnected && modalFrom !== document.body) modalFrom.focus({ preventScroll: true });
  modalFrom = null;
}
// Close a dialog, then do `then` (which may open a sheet) once the history step is done.
function closeModal(id, then) {
  if ($('#' + id).hidden) return then?.();
  hideModal(id);
  if (history.state?.modal !== id) return then?.();
  let ran = false; const once = () => { if (!ran) { ran = true; then?.(); } };
  afterBack = once; setTimeout(once, 600);
  history.back();
}
for (const id of MODALS) {
  const el = $('#' + id);
  el.addEventListener('click', (e) => { if (e.target === el && id !== 'search') closeModal(id); });
  // Tab stays inside the dialog
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const f = [...el.querySelectorAll('button, a[href], input, [tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1], at = document.activeElement;
    if (e.shiftKey && (at === first || at === el)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  });
}
function closeSheet(fromHistory) {
  if (!fromHistory && history.state?.sheet) { history.back(); return; } // popstate will close it
  settle('closed', () => { if (sheetState === 'closed') { sheetEl.hidden = true; sheetVisible(); } });
  map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 340 });
  S.stack = [];
  $('#btn-year').classList.remove('on');
  S.yf = 'all';
  padMap();
  S.sel = null;
  refreshCapitals();
  setEventVisibility();
  refreshInteractions();
  saveSoon();
  if (sheetEl.contains(document.activeElement)) document.activeElement.blur();
}
$('#sheet-close').onclick = () => closeSheet();

let sheetT = null;
function refreshSheetSoon() { if (S.lifeDrag) return; clearTimeout(sheetT); sheetT = setTimeout(() => S.sel && renderSel(true), S.dragging || S.playing ? 250 : 0); }

// Years in a sheet are buttons: tap to jump the timeline there.
const ylink = (y, label) => `<button class="ylink" data-act="year:${y}">${esc(label || yStr(y))}</button>`;
function ylinks(a, b) {
  if (a === b || b == null) return ylink(a);
  return `${ylink(a)}<span class="ydash">–</span>${ylink(b)}`;
}
function itemHTML({ act, color, t1, t2, yr, icon, cls }) {
  // An index line: mark, name, dotted leader, dates; the description runs underneath.
  return `<button class="item${cls ? ' ' + cls : ''}" data-act="${esc(act)}">${icon ? `<span class="ricon" style="color:${color}">${icon}</span>` : `<span class="dot" style="background:${color}"></span>`}<span class="t1">${esc(t1)}</span><span class="lead"></span><span class="yr">${yr ? esc(yr) : ''}</span>${t2 ? `<span class="t2">${esc(t2)}</span>` : ''}</button>`;
}
// Tappable chips for participants: jump to that country (or place) in the current year.
// The ones with borders come first, by how many of the war's battles they fought in and their size.
const partsCache = new Map();
function battleCounts(w) {
  if (!partsCache.has(w)) {
    const m = new Map();
    // a battle with no sides of its own lists all of the war's, which says nothing about who fought it
    const all = E.wars[w][7].length;
    for (const b of warBattles.get(w) || []) if (E.battles[b][7].length < Math.max(3, all * 0.6)) for (const a of E.battles[b][7]) m.set(a, (m.get(a) || 0) + 1);
    partsCache.set(w, m);
  }
  return partsCache.get(w);
}
function actorChips(list, y, color, { max = 10, war = null, key = '' } = {}) {
  const seen = new Set(), out = [], fought = war != null ? battleCounts(war) : null;
  const sorted = list.map((a) => {
    const l = locate(a, y), r = l && l.row != null ? 0 : l && l.p ? 1 : 2;
    return { a, r, n: (fought?.get(a) || 0) + (r === 0 ? 2 * Math.log10((P.rows[l.row][7] || 0) + 1) : 0) };
  }).sort((x, z) => x.r - z.r || z.n - x.n);
  for (const { a, r } of sorted) {
    const nm = actorName(a, y); if (seen.has(nm)) continue; seen.add(nm);
    out.push(`<button class="chip${r === 2 ? ' ghost' : ''}" data-act="actor:${a}"><i style="background:${r === 2 ? '#555' : color}"></i>${esc(nm)}</button>`);
  }
  if (!out.length) return '';
  const all = out.length <= max + 1 || S.sel?.open?.['c' + key];
  return `<div class="chips">${(all ? out : out.slice(0, max)).join('')}${all ? '' : `<button class="chip more-chip" data-act="open:c${esc(key)}">+${out.length - max} more</button>`}</div>`;
}
const nameChip = (n, color) => `<button class="chip" data-act="name:${n}"><i style="background:${color || polColor(n)}"></i>${esc(P.names[n][0])}</button>`;

const GEO_KIND = { range: 'Mountain range', desert: 'Desert', basin: 'Basin', plateau: 'Plateau', plain: 'Plain', delta: 'Delta', valley: 'Valley',
  tundra: 'Tundra', wetland: 'Wetland', peninsula: 'Peninsula', isthmus: 'Isthmus', region: 'Region', sea: 'Sea', ocean: 'Ocean', peak: 'Mountain',
  low: 'Depression', river: 'River', lake: 'Lake' };
const GEO_HINT = { river: 'river', lake: 'lake', range: 'mountains', desert: 'desert', peak: 'mountain' };
// Which polities cover a point this year, worked out from the borders themselves (so the place
// needn't be on screen). null while it's being looked up; the sheet refreshes when it's known.
function heldBy(at, y) {
  if (!at || S.chunk < 0) return [];
  const c = coverAt(chunkOf(y), at);
  if (!c) return null;
  const inYear = (i) => P.rows[i][3] !== 2 && P.rows[i][1] <= y && P.rows[i][2] >= y;
  let rows = c.failed ? heldOnScreen(at) : c.at.filter(inYear);
  if (!rows.length && !c.failed) rows = c.near.filter(inYear).slice(0, 2);   // a port just off a simplified coast
  const out = [], seen = new Set();
  const add = (n) => { const nm = P.names[n][0]; if (!seen.has(nm)) { seen.add(nm); out.push(n); } };
  rows.sort((a, b) => P.rows[a][7] - P.rows[b][7]);
  for (const i of rows) { add(P.rows[i][0]); if (P.rows[i][8] >= 0) add(P.rows[i][8]); }
  return out;
}
// Without the worker, ask what's drawn there, if the point is in view.
function heldOnScreen(at) {
  const p = map.project(at), back = map.unproject(p);
  if (kmBetween([back.lng, back.lat], at) > 50) return [];
  return [...new Set(map.queryRenderedFeatures(p, { layers: [`fill${S.chunk}`, `ppl${S.chunk}`].filter((id) => map.getLayer(id)) }).map((f) => f.properties.i))];
}
const heldChips = (held) => (held?.length ? `<div class="chips">${held.map((n) => nameChip(n)).join('')}</div>` : '');

// "Year 3 of 6"
const warYear = (W, y) => { const n = yearsBetween(W[2], y) + 1; return W[9] ? (n > 1 ? `Year ${n}` : '') : W[3] > W[2] ? `Year ${n} of ${yearsBetween(W[2], W[3]) + 1}` : ''; };
const YF = [['all', 'All'], ['wars', 'Wars'], ['battles', 'Battles'], ['treaties', 'Treaties'], ['alliances', 'Alliances'], ['events', 'Key events']];
const noEvents = () => (eventsState === 'loading' ? 'Loading wars and events…' : navigator.onLine ? 'War and event data isn\'t available yet.' : 'War and event data hasn\'t been downloaded yet — reconnect once to save it for offline use.');
function yearPanel(y) {
  const rels = activeRelations(y);
  const counts = { wars: current.wars.length, battles: current.battles.length, treaties: current.treaties.length, alliances: rels.length, events: (current.events || []).length };
  const f = S.yf, show = (k) => f === 'all' || f === k;
  let h = `<div class="kicker lead-in">The world in</div><div class="sheet-title">${S.month ? MONTHS[S.month - 1] + ' ' : ''}${esc(yStr(y))}</div>`;
  h += `<div class="fchips">${YF.map(([k, l]) => (k === 'all' || counts[k]) ? `<button class="fchip${f === k ? ' on' : ''}" data-act="yf:${k}">${l}${k !== 'all' ? ` <span>${counts[k]}</span>` : ''}</button>` : '').join('')}</div>`;
  if (!E) h += `<div class="empty">${noEvents()}</div>`;
  if (show('wars') && counts.wars) {
    h += `<div class="sec">Wars underway</div>`;
    h += current.wars.slice(0, f === 'wars' ? 200 : 12).map((w) => { const W = E.wars[w];
      return `<div class="group">${itemHTML({ act: 'war:' + w, color: COL.war, t1: W[1], t2: warYear(W, y), yr: warSpan(W) })}${actorChips(W[7], y, COL.war, { max: 6, war: w, key: 'w' + w })}</div>`; }).join('');
    if (f === 'all' && counts.wars > 12) h += `<button class="more" data-act="yf:wars">All ${counts.wars} wars ›</button>`;
  }
  if (show('events') && counts.events) {
    h += `<div class="sec">Key events</div>`;
    h += current.events.slice(0, f === 'events' ? 200 : 8).map((i) => { const ev = E.events[i], [kn, kc] = EV_KIND[ev[8]] || EV_KIND.event;
      return `<div class="group">${itemHTML({ act: 'event:' + i, color: kc, t1: ev[1], t2: kn, yr: span(ev[2], ev[3]) })}${actorChips(ev[7], y, kc, { max: 5, key: 'e' + i })}</div>`; }).join('');
    if (f === 'all' && counts.events > 8) h += `<button class="more" data-act="yf:events">All ${counts.events} key events ›</button>`;
  }
  if (show('battles') && counts.battles) {
    h += `<div class="sec">${S.month ? `Battles — ${MONTHS[S.month - 1]} first, then earlier in ${esc(yStr(y))}` : 'Battles this year'}</div>`;
    const mk = (b) => (S.month ? (E.battles[b][8] === S.month ? -1 : 13 - (E.battles[b][8] || 0)) : E.battles[b][8] || 13);
    const bl = current.battles.slice().sort((a, b) => mk(a) - mk(b));
    h += bl.slice(0, f === 'battles' ? 400 : 8).map((b) => itemHTML({ act: 'battle:' + b, color: COL.battle, t1: E.battles[b][1], t2: E.battles[b][5] >= 0 ? E.wars[E.battles[b][5]][1] : '', yr: E.battles[b][8] ? MONTHS[E.battles[b][8] - 1] : '' })).join('');
    if (f === 'all' && counts.battles > 8) h += `<button class="more" data-act="yf:battles">All ${counts.battles} battles ›</button>`;
  }
  if (show('treaties') && counts.treaties) {
    h += `<div class="sec">Treaties signed in ${esc(yStr(y))}</div>`;
    h += current.treaties.map((t) => `<div class="group">${itemHTML({ act: 'treaty:' + t, color: COL.treaty, t1: E.treaties[t][1], yr: yStr(E.treaties[t][2]) })}${actorChips(E.treaties[t][6], E.treaties[t][2], COL.treaty, { max: 6, key: 't' + t })}</div>`).join('');
  }
  if (show('alliances') && counts.alliances) {
    h += `<div class="sec">Alliances &amp; unions</div>`;
    h += rels.map((i) => { const r = P.rows[i];
      return `<div class="group">${itemHTML({ act: 'rel:' + i, color: COL.ally, t1: P.names[r[0]][0], yr: span(r[1], r[2]) })}<div class="chips">${(r[9] || []).map((c) => nameChip(c, COL.ally)).join('')}</div></div>`; }).join('');
  }
  if (E && !Object.values(counts).some(Boolean)) h += '<div class="empty">Nothing recorded this year — try the dice for somewhere livelier.</div>';
  return h;
}

const warItem = (w, y, exclude, cls) => {
  const W = E.wars[w];
  const others = W[7].map((a) => actorName(a, y)).filter((n) => !exclude || !exclude.has(n));
  const uniq = [...new Set(others)];
  return itemHTML({ act: 'war:' + w, color: COL.war, t1: W[1], t2: uniq.length ? (exclude ? 'vs ' : '') + uniq.slice(0, 4).join(', ') + (uniq.length > 4 ? ` +${uniq.length - 4}` : '') : '', yr: warSpan(W), cls });
};

function setSheetHead() {
  const el = $('#sheet-head'); if (!el || !S.sel) return;
  let yrs = '';
  if (S.sel.type === 'polity') yrs = isPeople(S.sel.n) ? '' : span(spanByName[S.sel.n][0], spanByName[S.sel.n][1]);
  el.innerHTML = esc(selLabel(S.sel)) + (yrs ? `<i>${esc(yrs)}</i>` : '');
}
function renderSel(update) {
  setTimeout(setSheetHead, 0);
  const sel = S.sel; if (!sel) return;
  const y = S.year;
  let h = '', keepWiki = update && $('#sheet-body [data-wiki]');
  if (sel.type === 'polity') {
    const nm = P.names[sel.n], sp = spanByName[sel.n];
    const rowsNow = polityRowsNow(sel.n);
    const memberOf = rowsNow.map((i) => P.rows[i][8]).find((m) => m >= 0);
    const kd = P.rows[sel.row][3];
    h += kd === 3 || isPeople(sel.n)
      ? `<div class="kicker"><span class="dot" style="background:${PALETTE[P.rows[sel.row][4]]}"></span>People or region</div>`
      : `<div class="kicker"><span class="dot" style="background:${PALETTE[P.rows[sel.row][4]]}"></span>${kd === 1 ? 'Empire' : 'State'}, ${segmentsOf(sel.n).map((s) => ylinks(s[0], s[1])).join('<span class="again">; again </span>')}</div>`;
    h += `<div class="sheet-title">${esc(nm[0])}</div>`;
    h += `<div class="sheet-sub life-cap">${lifeCaption(sel.n, y)}</div>`;
    // where historians' dates differ from the map's (early borders change in coarse steps)
    if (isPeople(sel.n)) h += `<div class="muted dated">This outline comes from snapshot maps of particular years, so it shows where the people were at those dates, not when they lived; most lived there long before and after.</div>`;
    const hd = isPeople(sel.n) ? null : RUL?.d?.[nm[2]], segs = segmentsOf(sel.n), cs = segSpan(sel.n, y);
    // dates that belong to a different period of this name
    const hdSeg = hd && segs.find(([f, t]) => (hd[0] ?? -1e9) <= t && (hd[1] ?? 1e9) >= f);
    if (hd && segs.length > 1 && hdSeg && hdSeg !== cs)
      h += `<div class="muted dated">The map uses this name for separate periods. Wikidata’s dates, ${hd[0] != null ? ylink(hd[0]) : '?'} – ${hd[1] != null ? ylink(hd[1]) : 'today'}, belong to the ${hdSeg[0] < cs[0] ? 'earlier' : 'later'} one; this period may be a different state of the same name.</div>`;
    else if (hd) h += datedNote(sel.n, hd, cs);
    var PS = politySections(sel.n, y);
    h += PS.top;
    // in a period that isn't the one the Wikidata entry describes, look the name up afresh
    const homeSeg = hdSeg || segs.reduce((p, q) => (q[1] - q[0] > p[1] - p[0] ? q : p));
    const otherPeriod = segs.length > 1 && cs !== homeSeg;
    const wt = otherPeriod ? (sel.wiki2 ||= wikiTitle({ name: nm[0] })) : nm[1] || (sel.wiki ||= wikiTitle({ q: nm[2] || null, name: nm[0] }));
    const wkey = (otherPeriod ? 'p2:' : '') + (nm[1] || 'n:' + nm[0]);
    h += `<div data-wiki="${esc(wkey)}">${keepWiki && keepWiki.dataset.wiki === wkey ? keepWiki.innerHTML : wikiBlock(wt, otherPeriod ? null : nm[2])}</div>`;
    const mem = realmMembers(sel.n, y);
    if (mem.length) h += `<div class="sec">Realm in ${esc(yStr(y))}: ${mem.length} other ${mem.length === 1 ? 'territory' : 'territories'}</div><div class="chips">${(sel.open?.realm ? mem : mem.slice(0, 24)).map((m) => nameChip(m)).join('')}${mem.length > 24 && !sel.open?.realm ? `<button class="chip more-chip" data-act="open:realm">+${mem.length - 24} more</button>` : ''}</div>`;
    const wars = polityWars(sel, y);
    const self = new Set([nm[0], memberOf != null ? P.names[memberOf][0] : '']);
    h += `<div class="sec">At war in ${esc(yStr(y))}</div>`;
    h += E ? (wars.length ? wars.slice(0, sel.open?.atwar ? 200 : 12).map((w) => warItem(w, y, self)).join('') + (wars.length > 12 && !sel.open?.atwar ? `<button class="more" data-act="open:atwar">All ${wars.length} wars ›</button>` : '') : '<div class="empty">No recorded wars this year.</div>') : `<div class="empty">${noEvents()}</div>`;
    const rels = activeRelations(y).filter((i) => (P.rows[i][9] || []).includes(sel.n));
    if (rels.length) {
      h += `<div class="sec">Alliances &amp; unions</div>`;
      h += rels.map((i) => itemHTML({ act: 'rel:' + i, color: COL.ally, t1: P.names[P.rows[i][0]][0], t2: (P.rows[i][9] || []).filter((c) => c !== sel.n).map((c) => P.names[c][0]).join(', '), yr: span(P.rows[i][1], P.rows[i][2]) })).join('');
    }
    if (E) {
      const qs = polityQids(sel.n, y), tr = [];
      for (let i = lowerBound(E.treaties, y - 25, 2); i < E.treaties.length && E.treaties[i][2] <= y + 25; i++) if (E.treaties[i][6].some((a) => qs.has(actorQ[a]))) tr.push(i);
      if (tr.length) {
        h += `<div class="sec">Treaties within 25 years</div>`;
        h += tr.sort((a, b) => Math.abs(E.treaties[a][2] - y) - Math.abs(E.treaties[b][2] - y)).slice(0, 8)
          .map((t) => itemHTML({ act: 'treaty:' + t, color: COL.treaty, t1: E.treaties[t][1], t2: E.treaties[t][6].map((a) => actorName(a, E.treaties[t][2])).filter((n) => n !== nm[0]).slice(0, 4).join(', '), yr: yStr(E.treaties[t][2]) })).join('');
      }
    }
    h += PS.rest;
  } else if (sel.type === 'ruler') {
    if (!stateData() || !RUL.p[sel.q]?.[sel.i]) h += `<div class="empty">Loading…</div>`;
    else {
      const list = RUL.p[sel.q], r = list[sel.i], n = sel.n, yrs = yearsBetween(r[2], r[3]), office = /president|minister|chair|secretary|governor|chancellor|leader/i.test(RUL.t[r[4]] || '');
      h += `<div class="kicker"><span class="dot" style="background:${polColor(n)}"></span>${esc(RUL.t[r[4]] || 'Head of state')}, ${r[5] ? `${ylink(r[2])} – today` : ylinks(r[2], r[3])}</div><div class="sheet-title">${esc(r[0])}</div>`;
      h += `<div class="sheet-sub">${r[5] ? `${office ? 'In office' : 'Reigning'} since ${esc(yStr(r[2]))}` : `${office ? 'In office' : 'Reigned'} ${yrs > 0 ? plural(yrs, 'year') : 'less than a year'}`} — <a href="#" data-act="name:${n}">${esc(P.names[n][0])}</a></div>`;
      const nb = (k, lbl) => list[k] ? `<div class="succ"><span class="lbl">${lbl}</span><button class="chip" data-act="ruler:${sel.q}:${k}"><i style="background:${polColor(n)}"></i>${esc(list[k][0])} <span class="cy">${esc(reignSpan(list[k]))}</span></button></div>` : '';
      h += nb(sel.i - 1, 'Preceded by') + nb(sel.i + 1, 'Succeeded by');
      sel.wiki ||= wikiTitle({ q: r[1], name: r[0] });
      h += `<div data-wiki="ruler:${sel.id}">${keepWiki && keepWiki.dataset.wiki === 'ruler:' + sel.id ? keepWiki.innerHTML : wikiBlock(sel.wiki)}</div>`;
      const ws = lifeWars(n).filter((w) => E.wars[w][3] >= r[2] && E.wars[w][2] <= r[3]);
      if (ws.length) h += `<div class="sec">Wars during the reign <span class="cnt">${ws.length}</span></div>` + ws.slice(0, 40).map((w) => warItem(w, Math.max(E.wars[w][2], r[2]), new Set([P.names[n][0]]))).join('');
    }
  } else if (sel.type === 'cap') {
    const c = CAPS[sel.id], ns = namesForQ(c[5]);
    const n = c[7] ?? ns.find((m) => spanByName[m][0] <= c[4] && spanByName[m][1] >= c[3]) ?? ns[0];
    h += `<div class="kicker"><span class="dot cap"></span>Capital, ${ylinks(c[3], c[4])}</div><div class="sheet-title">${esc(c[0])}</div>`;
    const ci = cityNear(c[1], c[2], c[0]), cp = ci >= 0 ? popAt(CITIES[ci][3], y) : 0;
    h += `<div class="sheet-sub">${n != null ? `Seat of <a href="#" data-act="name:${n}">${esc(P.names[n][0])}</a>` : ''}</div>`;
    if (ci >= 0) h += `<div class="sheet-sub">${popText(CITIES[ci][3], y)}</div>`;
    if (ci >= 0) h += sparkline(CITIES[ci][3], y) + `<button class="more" data-act="city:${ci}">${esc(CITIES[ci][0])} as a city: population over time ›</button>`;
    sel.wiki ||= wikiTitle({ q: c[6] || null, name: c[0] });
    h += `<div data-wiki="cap:${sel.id}">${keepWiki && keepWiki.dataset.wiki === 'cap:' + sel.id ? keepWiki.innerHTML : wikiBlock(sel.wiki)}</div>`;
    const all = (n != null ? capsOf(n) : capsByQ.get(c[5]) || []).filter((i, k, arr) => arr.findIndex((j) => CAPS[j][0] === CAPS[i][0] && CAPS[j][3] === CAPS[i][3]) === k).sort((x, z) => CAPS[x][3] - CAPS[z][3]);
    if (all.length > 1) h += `<div class="sec">Capitals of ${n != null ? esc(P.names[n][0]) : 'this state'}</div>` + all.map((i) => itemHTML({ act: 'cap:' + i, color: '#fff', t1: CAPS[i][0], yr: span(CAPS[i][3], CAPS[i][4]), cls: i === sel.id ? 'now' : '' })).join('');
  } else if (sel.type === 'road') {
    const p = sel.p;
    h += `<div class="kicker"><span class="dot road"></span>Roman ${p.t === 1 ? 'main' : 'secondary'} road</div><div class="sheet-title">${esc((p.n || 'Unnamed road').replace(/\s*-\s*/g, ' – '))}</div>`;
    h += `<div class="sheet-sub">${p.c === 1 ? 'Course known for certain' : p.c === 3 ? 'Course hypothetical' : 'Course conjectured from sources and terrain'}${p.b ? `; built under ${esc(p.b)}` : ''}</div>`;
    h += `<div class="muted">Shown from ${ylink(p.y)}, when ${p.y <= -312 ? 'the first great road, the Via Appia, was begun' : 'Rome held the ground it crosses on this map'}. The network is reconstructed as it stood around AD 150 by <i>Itiner-e</i> (de Soto, Pažout, Brughmans et al., 2025, CC BY 4.0).</div>`;
    h += `<a class="wlink" href="https://itiner-e.org" target="_blank" rel="noopener">Explore on Itiner-e ›</a>`;
  } else if (sel.type === 'war') {
    const W = E.wars[sel.id];
    const yy = Math.max(W[2], Math.min(W[3], y));
    h += `<div class="kicker"><span class="dot war"></span>${W.series ? 'Series of wars' : 'War'}, ${W[9] === 1 ? `${ylink(W[2])} – today` : W[9] === 2 ? `from ${ylink(W[2])}` : ylinks(W[2], W[3])}</div><div class="sheet-title">${esc(W[1])}</div>`;
    if (W.series) h += `<div class="muted dated">Wikidata records this as one entry spanning ${yearsBetween(W[2], W[3])} years. It groups separate conflicts, so it isn’t drawn on the map as a single war; its own wars appear under their own names.</div>`;
    h += `<div class="sheet-sub">${y < W[2] ? `Starts in ${plural(yearsBetween(y, W[2]), 'year')}` : y > W[3] ? (W[9] === 2 ? '' : `Ended ${plural(yearsBetween(W[3], y), 'year')} earlier`) : W.series ? '' : [warYear(W, y) || (W[9] ? '' : 'Fought within the year'), W[9] === 1 ? 'still going on' : ''].filter(Boolean).join(', ').replace(/^s/, 'S')}</div>`;
    if (W[9] === 2) h += `<div class="muted dated">Wikidata has no end date for this war, so it’s only shown ${W[3] > W[2] ? `until its last recorded battle, in ${ylink(W[3])}` : 'in the year it began'}.</div>`;
    h += `<div class="sec">Participants</div>${actorChips(W[7], yy, COL.war, { max: 30, war: sel.id, key: 'w' + sel.id }) || '<div class="empty">Not recorded</div>'}`;
    if (!W.unnamed) h += `<div data-wiki="${esc(W[1])}">${keepWiki && keepWiki.dataset.wiki === W[1] ? keepWiki.innerHTML : wikiBlock(W[1], W[0])}</div>`;
    const bs = (warBattles.get(sel.id) || []).slice().sort((a, b) => E.battles[a][2] - E.battles[b][2]);
    h += `<div class="sec">Battles${bs.length ? ` (${bs.length})` : ''}</div>`;
    bs.sort((a, b) => E.battles[a][2] - E.battles[b][2] || (E.battles[a][8] || 0) - (E.battles[b][8] || 0));
    h += bs.length ? bs.slice(0, sel.open?.battles ? 1e9 : 60).map((b) => itemHTML({ act: 'battle:' + b, color: E.battles[b][2] <= y ? COL.battle : '#6b5d3a', t1: E.battles[b][1], yr: (E.battles[b][8] ? MONTHS[E.battles[b][8] - 1] + ' ' : '') + yStr(E.battles[b][2]) })).join('') + (bs.length > 60 && !sel.open?.battles ? `<button class="more" data-act="open:battles">All ${bs.length} battles ›</button>` : '') : '<div class="empty">No located battles recorded.</div>';
    if (!(y >= W[2] && y <= W[3])) h += `<button class="more" data-act="year:${W[2]}">Jump to the start (${yStr(W[2])}) ›</button>`;
  } else if (sel.type === 'battle') {
    const B = E.battles[sel.id];
    h += `<div class="kicker"><span class="dot battle"></span>Battle, ${B[8] ? MONTHS[B[8] - 1] + ' ' : ''}${ylink(B[2])}</div><div class="sheet-title">${esc(B[1])}</div>`;
    if (B[5] >= 0) h += `<div class="sheet-sub">Part of <a href="#" data-act="war:${B[5]}">${esc(E.wars[B[5]][1])}</a></div>`;
    if (B[7].length) h += actorChips(B[7], B[2], COL.battle, { max: 20, key: 'b' + sel.id });
    h += `<div data-wiki="${esc(B[1])}">${wikiBlock(B[1], B[0])}</div>`;
  } else if (sel.type === 'treaty') {
    const T = E.treaties[sel.id];
    h += `<div class="kicker"><span class="dot treaty"></span>Treaty, ${ylink(T[2])}</div><div class="sheet-title">${esc(T[1])}</div>`;
    h += `<div class="sec">Parties</div>${actorChips(T[6], T[2], COL.treaty, { max: 30, key: 't' + sel.id }) || '<div class="empty">Not recorded</div>'}`;
    h += `<div data-wiki="${esc(T[1])}">${wikiBlock(T[1], T[0])}</div>`;
  } else if (sel.type === 'rel') {
    const r = P.rows[sel.id];
    h += `<div class="kicker"><span class="dot ally"></span>Alliance or union, ${ylinks(r[1], r[2])}</div><div class="sheet-title">${esc(P.names[r[0]][0])}</div>`;
    h += `<div class="sec">Members</div>` + (r[9] || []).map((c) => itemHTML({ act: 'name:' + c, color: COL.ally, t1: P.names[c][0] })).join('');
  } else if (sel.type === 'event') {
    const ev = E.events[sel.id], [kname, kcol] = EV_KIND[ev[8]] || EV_KIND.event;
    h += `<div class="kicker"><span class="dot" style="background:${kcol}"></span>${kname}, ${ylinks(ev[2], ev[3])}</div><div class="sheet-title">${esc(ev[1])}</div>`;
    if (ev[7].length) h += `<div class="sec">Involved</div>` + actorChips(ev[7], ev[2], kcol, { key: 'e' + sel.id });
    h += `<div data-wiki="${esc(ev[1])}">${keepWiki && keepWiki.dataset.wiki === ev[1] ? keepWiki.innerHTML : wikiBlock(ev[1], ev[0])}</div>`;
  } else if (sel.type === 'year') {
    h += yearPanel(y);
  } else if (sel.type === 'actor') {
    const A = E.actors[sel.id], l = locate(sel.id, y);
    h += `<div class="kicker"><span class="dot war"></span>Participant</div><div class="sheet-title">${esc(A[1])}</div>`;
    h += `<div class="sheet-sub">No borders mapped for ${esc(yStr(y))}${l && l.p ? ' — marked at its recorded location' : ''}</div>`;
    const q = /^Q\d+$/.test(A[0]) ? A[0] : null;
    if (!sel.wiki) sel.wiki = wikiTitle({ q, name: A[1] });
    h += `<div data-wiki="actor:${sel.id}">${keepWiki && keepWiki.dataset.wiki === 'actor:' + sel.id ? keepWiki.innerHTML : wikiBlock(sel.wiki)}</div>`;
    const ws = []; E.wars.forEach((w, i) => { if (w[7].includes(sel.id)) ws.push(i); });
    if (ws.length) h += `<div class="sec">Wars (${ws.length})</div>` + ws.slice(0, sel.open?.wars ? 1e9 : 30).map((w) => itemHTML({ act: 'war:' + w, color: COL.war, t1: E.wars[w][1], yr: warSpan(E.wars[w]) })).join('')
      + (ws.length > 30 && !sel.open?.wars ? `<button class="more" data-act="open:wars">All ${ws.length} wars ›</button>` : '');
    if (q) h += `<a class="wlink" href="https://www.wikidata.org/wiki/${q}" target="_blank" rel="noopener">Wikidata ›</a>`;
  } else if (sel.type === 'city') {
    const c = CITIES[sel.id], p = popAt(c[3], y);
    h += `<div class="kicker"><span class="dot" style="background:#ffd98a"></span>City</div><div class="sheet-title">${esc(c[0])}</div>`;
    h += `<div class="sheet-sub">${popText(c[3], y)}</div>`;
    h += sparkline(c[3], y);
    const held = heldBy([c[1], c[2]], y);
    h += heldChips(held);
    if (!sel.wiki) sel.wiki = wikiTitle({ name: c[0] });
    h += `<div data-wiki="city:${sel.id}">${keepWiki && keepWiki.dataset.wiki === 'city:' + sel.id ? keepWiki.innerHTML : wikiBlock(sel.wiki)}</div>`;
    h += `<div class="muted">Estimates: Tertius Chandler, <i>Four Thousand Years of Urban Growth</i> (1987), geocoded by Reba, Reitsma &amp; Seto (2016, CC BY 4.0). Between estimates the size is interpolated.</div>`;
  } else if (sel.type === 'anc') {
    const a = ANC[sel.id];
    h += `<div class="kicker"><span class="dot" style="background:#e8d6ad"></span>Ancient place: ${(PTYPE[a[5]] || 'Place').toLowerCase()}</div><div class="sheet-title">${esc(a[0])}</div>`;
    h += `<div class="sheet-sub">Attested ${ylinks(a[3], a[4])}</div>`;
    const held = heldBy([a[1], a[2]], y);
    h += heldChips(held);
    if (!sel.wiki) sel.wiki = wikiTitle({ name: a[0].split('/')[0].replace(/[\[\]‘’]/g, ''), hint: 'ancient' });
    h += `<div data-wiki="anc:${sel.id}">${keepWiki && keepWiki.dataset.wiki === 'anc:' + sel.id ? keepWiki.innerHTML : wikiBlock(sel.wiki)}</div>`;
    h += `<a class="wlink" href="https://pleiades.stoa.org/places/${a[7]}" target="_blank" rel="noopener">Pleiades gazetteer ›</a>`;
  } else if (sel.type === 'geo') {
    const g = sel.g, kind = GEO_KIND[g.c] || 'Place';
    h += `<div class="kicker"><span class="dot geo"></span>${kind}${g.e ? `, ${Number(g.e).toLocaleString()} m` : ''}</div><div class="sheet-title">${esc(g.n)}</div>`;
    const held = heldBy(sel.at, y);
    h += `<div class="sheet-sub">${!held ? 'Looking up who held it…' : held.length ? `In ${esc(yStr(y))} part of` : `No mapped state here in ${esc(yStr(y))}`}</div>`;
    h += heldChips(held);
    if (!sel.wiki) sel.wiki = wikiTitle({ q: g.q, name: g.n, hint: GEO_HINT[g.c] || '' });
    h += `<div data-wiki="geo:${esc(g.n)}">${keepWiki && keepWiki.dataset.wiki === 'geo:' + g.n ? keepWiki.innerHTML : wikiBlock(sel.wiki)}</div>`;
    if (g.q) h += `<a class="wlink" href="https://www.wikidata.org/wiki/${esc(g.q)}" target="_blank" rel="noopener">Wikidata ›</a>`;
  }
  h += `<button class="more share" data-act="share:">Share this view ›</button>`;
  const prev = S.stack?.length ? S.stack[S.stack.length - 1] : null;
  if (prev) h = `<button class="back" data-act="back:0">‹ ${esc(selLabel(prev))}</button>` + h;
  const body = $('#sheet-body'), st = $('#sheet').scrollTop;
  if (update && !$('#sheet').hidden) {
    const at = body.contains(document.activeElement) ? document.activeElement.dataset.act : null;   // keep the keyboard's place
    body.innerHTML = h; $('#sheet').scrollTop = st;
    if (at) (body.querySelector(`[data-act="${CSS.escape(at)}"]`) || sheetEl).focus({ preventScroll: true });
  } else openSheet(h);
}

/* ---- links to a view: what's open, named so that it survives a rebuild of the data ---- */
const LINK = {
  polity: (s) => 'state:' + P.names[s.n][0], war: (s) => 'war:' + E.wars[s.id][0], battle: (s) => 'battle:' + E.battles[s.id][0],
  treaty: (s) => 'treaty:' + E.treaties[s.id][0], event: (s) => 'event:' + E.events[s.id][0], actor: (s) => 'actor:' + E.actors[s.id][0],
  rel: (s) => 'alliance:' + P.names[P.rows[s.id][0]][0], city: (s) => 'city:' + CITIES[s.id][0], anc: (s) => 'place:' + ANC[s.id][7], year: () => 'year:',
  ruler: (s) => { const r = RUL.p[s.q]?.[s.i]; return r && `ruler:${s.q}/${r[1]}/${r[2]}`; }, cap: (s) => { const c = CAPS[s.id]; return `capital:${c[5]}/${c[6]}/${c[3]}`; },
};
const linkOf = (s) => { try { return (s && LINK[s.type]?.(s)) || ''; } catch { return ''; } };
// Open what a link names. Returns false while the data it needs is still on its way.
function openLink(link) {
  const k = link.slice(0, link.indexOf(':')), v = link.slice(link.indexOf(':') + 1), gone = () => { toast('That link points to something that isn’t in the atlas any more'); return true; };
  const go = (act) => { doAct(act); return true; };
  if (k === 'year') return select({ type: 'year' }), true;
  if (k === 'state') { const n = byDisplay.get(v)?.[0]; return n == null ? gone() : go('name:' + n); }
  if (k === 'alliance') { const i = P.rows.findIndex((r) => r[3] === 2 && P.names[r[0]][0] === v); return i < 0 ? gone() : go('rel:' + i); }
  const at = (list, f, act) => { if (!list) return false; const i = list.findIndex(f); return i < 0 ? gone() : go(act + i); };
  if (k === 'war') return at(E?.wars, (x) => x[0] === v, 'war:');
  if (k === 'battle') return at(E?.battles, (x) => x[0] === v, 'battle:');
  if (k === 'treaty') return at(E?.treaties, (x) => x[0] === v, 'treaty:');
  if (k === 'event') return at(E?.events, (x) => x[0] === v, 'event:');
  if (k === 'actor') return at(E?.actors, (x) => x[0] === v, 'actor:');
  if (k === 'city') return at(CITIES, (x) => x[0] === v, 'city:');
  if (k === 'place') return at(ANC, (x) => String(x[7]) === v, 'anc:');
  const [q, w, f] = v.split('/');
  if (k === 'capital') return at(CAPS, (c) => c[5] === q && String(c[6]) === w && c[3] === +f, 'cap:') ;
  if (k === 'ruler') {
    if (!stateData()) return false;
    if (RUL.missing) return true;
    const l = RUL.p[q] || [], i = Math.max(l.findIndex((r) => r[1] === w && r[2] === +f), -1), j = i >= 0 ? i : l.findIndex((r) => r[1] === w);
    return j < 0 ? gone() : go(`ruler:${q}:${j}`);
  }
  return true;
}
let holdCamera = false;     // a link that says where to look shouldn't then fly off to its subject
function tryOpen(keepView = !!startAt.at) {
  if (!pendingOpen || !P || S.chunk < 0) return;
  const link = pendingOpen; pendingOpen = null; holdCamera = keepView;
  // a link's year is the year to show, even if it's outside the subject's own dates
  const y = S.year;
  if (!openLink(link)) pendingOpen = link;
  else if (linkYear != null && S.year !== y) { setYear(y); applyYear(true); if (S.sel) renderSel(true); }
  holdCamera = false;
}
const viewHash = () => {
  const c = map.getCenter(), open = linkOf(S.sel);
  return `#y=${S.year}&at=${c.lng.toFixed(2)},${c.lat.toFixed(2)},${map.getZoom().toFixed(2)}` + (open ? '&open=' + encodeURIComponent(open).replace(/%3A/g, ':').replace(/%20/g, '+').replace(/%2F/g, '/') : '');
};
async function shareView() {
  const url = location.href.split('#')[0] + viewHash(), title = `${S.sel && S.sel.type !== 'year' ? selLabel(S.sel) + ', ' : ''}${yStr(S.year)} — Orbis`;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) { try { await navigator.share({ title, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { prompt('Copy this link:', url); }
}

const sameSel = (a, b) => a && b && a.type === b.type && (a.id ?? a.n ?? a.g?.n) === (b.id ?? b.n ?? b.g?.n);
function selLabel(s) {
  if (!s) return '';
  if (s.type === 'polity') return P.names[s.n][0];
  if (s.type === 'war') return E.wars[s.id][1];
  if (s.type === 'battle') return E.battles[s.id][1];
  if (s.type === 'treaty') return E.treaties[s.id][1];
  if (s.type === 'event') return E.events[s.id][1];
  if (s.type === 'rel') return P.names[P.rows[s.id][0]][0];
  if (s.type === 'geo') return s.g.n;
  if (s.type === 'actor') return E.actors[s.id][1];
  if (s.type === 'city') return CITIES[s.id][0];
  if (s.type === 'anc') return ANC[s.id][0];
  if (s.type === 'year') return 'The world in ' + yStr(s.year || S.year);
  if (s.type === 'ruler') return RUL?.p[s.q]?.[s.i]?.[0] || 'Ruler';
  if (s.type === 'cap') return CAPS?.[s.id]?.[0] || 'Capital';
  if (s.type === 'road') return s.p.n || 'Roman road';
  return '';
}
function select(sel, opts = {}) {
  // Remember where we came from so the sheet can offer "‹ Back to …"
  if (S.sel && !opts.back && !sameSel(S.sel, sel) && !sheetEl.hidden && sheetState !== 'closed') {
    S.stack = (S.stack || []).concat([{ ...S.sel, year: S.sel.type === 'year' ? S.year : S.sel.year }]).slice(-20);
  }
  if (sel.type === 'year') sel.year = S.year;
  S.sel = sel;
  refreshCapitals();
  $('#btn-year').classList.toggle('on', sel?.type === 'year');
  setEventVisibility();
  renderSel();
  refreshInteractions();
  saveSoon();
  // after the sheet has started to open: that eases the map's padding, which would cancel the flight
  if (opts.fly && !holdCamera) requestAnimationFrame(() => S.sel === sel && map.flyTo({ center: opts.fly, zoom: Math.max(map.getZoom(), opts.zoom || 2.6), speed: 1.6, essential: true, padding: sheetPad() }));
  else padMap();
}

$('#sheet-body').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  e.preventDefault();
  doAct(b.dataset.act);
});

// A short note at the top. `keep` leaves it up until tapped; `run` is what tapping does.
function toast(msg, { keep = false, run = null } = {}) {
  const t = $('#toast');
  if (toast.keep && !keep) return;      // don't cover "new version available"
  t.textContent = msg; t.hidden = false; toast.keep = keep;
  t.onclick = () => { t.hidden = true; toast.keep = false; run?.(); };
  clearTimeout(toast.t); if (!keep) toast.t = setTimeout(() => (t.hidden = true), 3200);
}
function doAct(act) {
  const k = act.slice(0, act.indexOf(':')), v = act.slice(act.indexOf(':') + 1); const i = +v;
  if (k === 'war') {
    const W = E.wars[i];
    if (S.year < W[2] || S.year > W[3]) setYear(W[2]);
    // where the fighting is (or between the sides, when Wikidata has no place for the war)
    const hub = warHub(i, S.year, W[7].map((a) => locate(a, S.year)).filter((l) => l && l.p));
    select({ type: 'war', id: i }, { fly: hub });
  } else if (k === 'battle') {
    const B = E.battles[i]; setYear(B[2], { month: B[8] || 0, force: true }); renderYearLabel(S.year);
    select({ type: 'battle', id: i }, { fly: [B[3], B[4]], zoom: 3.5 });
  } else if (k === 'treaty') {
    const T = E.treaties[i]; setYear(T[2]);
    select({ type: 'treaty', id: i }, { fly: T[3] != null ? [T[3], T[4]] : null });
  } else if (k === 'event') {
    const ev = E.events[i]; if (S.year < ev[2] || S.year > ev[3]) setYear(ev[2]);
    select({ type: 'event', id: i }, { fly: [ev[4], ev[5]], zoom: 3 });
  } else if (k === 'actor') {
    const l = locate(i, S.year);
    if (l && l.row != null) return selectName(P.rows[l.row][0]);
    // No borders for this participant: give it its own sheet (so "‹ Back" works) and mark where it was.
    select({ type: 'actor', id: i }, { fly: l && l.p ? l.p : null, zoom: 3 });
  } else if (k === 'city') {
    const c = CITIES[i], s0 = c[3];
    if (popAt(s0, S.year) <= 0) setYear(s0.filter((_, j) => j % 2 === 0).reduce((a, b) => (Math.abs(b - S.year) < Math.abs(a - S.year) ? b : a)));
    select({ type: 'city', id: i }, { fly: [c[1], c[2]], zoom: 4 });
  } else if (k === 'anc') {
    const a = ANC[i];
    if (S.year < a[3] || S.year > a[4]) setYear(Math.max(a[3], Math.min(a[4], S.year)));
    select({ type: 'anc', id: i }, { fly: [a[1], a[2]], zoom: 5 });
  } else if (k === 'back') {
    const prev = S.stack.pop(); if (!prev) return;
    select(prev, { back: true });
  } else if (k === 'yf') {
    S.yf = v; setEventVisibility(); renderSel(true); refreshInteractions();
  } else if (k === 'rel') {
    // the same alliance can have several entries: the one nearest this year
    const same = P.rows.map((_, j) => j).filter((j) => P.rows[j][3] === 2 && P.rows[j][0] === P.rows[i][0]);
    const j = nearestRow(same, S.year), R = P.rows[j];
    setYear(Math.max(R[1], Math.min(R[2], S.year)));
    select({ type: 'rel', id: j }, { fly: S.sel?.type === 'year' || R[5] == null ? null : [R[5], R[6]] });
  } else if (k === 'share') {
    shareView();
  } else if (k === 'name') {
    selectName(i);
  } else if (k === 'goto') {
    const [m, yy] = v.split(':').map(Number); stopPlay(); setYear(yy); applyYear(true); selectName(m);
  } else if (k === 'ruler') {
    const [q, ii] = v.split(':'), r = RUL?.p[q]?.[+ii]; if (!r) return;
    if (S.year < r[2] || S.year > r[3]) { stopPlay(); setYear(r[2]); applyYear(true); }
    const n = S.sel?.type === 'polity' || S.sel?.type === 'ruler' ? S.sel.n : (namesForQ(q).find((m) => spanByName[m][0] <= r[3] && spanByName[m][1] >= r[2]) ?? namesForQ(q)[0]);
    select({ type: 'ruler', q, i: +ii, id: v, n });
  } else if (k === 'cap') {
    const c = CAPS[i]; if (S.year < c[3] || S.year > c[4]) { stopPlay(); setYear(c[3]); applyYear(true); }
    select({ type: 'cap', id: i }, { fly: [c[1], c[2]], zoom: Math.max(3.5, map.getZoom()) });
  } else if (k === 'open') {
    S.sel.open = { ...(S.sel.open || {}), [v]: true }; renderSel(true);
  } else if (k === 'year') {
    stopPlay(); setYear(i); applyYear(true);
  }
}

const yearsAway = (r, y) => (y < r[1] ? r[1] - y : y > r[2] ? y - r[2] : 0);
const nearestRow = (rows, y) => rows.reduce((a, b) => { const d = yearsAway(P.rows[b], y) - yearsAway(P.rows[a], y); return d < 0 || (d === 0 && P.rows[b][7] > P.rows[a][7]) ? b : a; });
function selectName(n, fly = true) {
  // a realm and its core land share a name: look at both, but keep to the one asked for if it's there
  const of = (m) => P.rows.map((_, i) => i).filter((i) => P.rows[i][0] === m);
  const own = of(n), all = [...new Set([...own, ...twins(n).flatMap(of)])];
  if (!all.length) return;
  const y0 = S.year, near = nearestRow(all, y0), i = own.length && yearsAway(P.rows[nearestRow(own, y0)], y0) <= yearsAway(P.rows[near], y0) ? nearestRow(own, y0) : near;
  const r = P.rows[i], y = Math.max(r[1], Math.min(r[2], y0));   // not on the map this year: go to the closest year it is
  if (y !== y0) { stopPlay(); setYear(y); toast(`${P.names[r[0]][0]} isn’t on the map of ${yStr(y0)}: moved to ${yStr(y)}`); }
  select({ type: 'polity', n: r[0], row: i }, { fly: fly && r[5] != null ? [r[5], r[6]] : null });
}

/* ---------------- map taps ---------------- */
// Everything under a point, in tap priority order, each with a label and what opening it does.
function hitsAt(p, lngLat) {
  const out = [], seen = new Set(), pad = 14;
  const has = (id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none';
  const add = (key, label, kind, run, n) => { if (!seen.has(key)) { seen.add(key); out.push({ label, kind, run, n }); } };
  const bright = (fs) => fs.sort((a, b) => !!a.properties.dim - !!b.properties.dim);   // what's in focus before what's faded
  const pts = ['kev', 'battle', 'treaty-pt', 'hub', 'cap-dot', 'city-dot', 'anc-dot'].filter(has);
  for (const f of pts.length ? bright(map.queryRenderedFeatures([[p.x - pad, p.y - pad], [p.x + pad, p.y + pad]], { layers: pts })) : []) {
    const pr = f.properties, id = f.layer.id;
    if (id === 'kev') add('e' + pr.e, E.events[pr.e][1], 'Event', () => select({ type: 'event', id: pr.e }));
    else if (id === 'battle') add('b' + pr.b, E.battles[pr.b][1], 'Battle', () => doAct('battle:' + pr.b));
    else if (id === 'treaty-pt') add('t' + pr.t, E.treaties[pr.t][1], 'Treaty', () => doAct('treaty:' + pr.t));
    else if (id === 'hub') add('w' + pr.w, E.wars[pr.w][1], 'War', () => select({ type: 'war', id: pr.w }));
    else if (id === 'cap-dot') add('cap' + pr.i, CAPS[pr.i][0], 'Capital', () => select({ type: 'cap', id: pr.i }));
    else if (id === 'city-dot') add('c' + pr.c, CITIES[pr.c][0], 'City', () => select({ type: 'city', id: pr.c }));
    else if (id === 'anc-dot') add('a' + pr.a, ANC[pr.a][0], 'Ancient place', () => select({ type: 'anc', id: pr.a }));
  }
  const geoL = ['geo-peak', 'lake-lbl', 'river-lbl', 'geo-sea', 'geo-land', 'geo-land2'].filter(has);
  const gf = geoL.length ? map.queryRenderedFeatures([[p.x - 8, p.y - 8], [p.x + 8, p.y + 8]], { layers: geoL }) : [];
  const lakeHit = !gf.length && map.getLayer('lakes') ? map.queryRenderedFeatures(p, { layers: ['lakes'] }) : [];
  for (const g0 of gf.length ? gf : lakeHit) {
    const pr = g0.properties, lid = g0.layer.id;
    const g = lid === 'river-lbl' ? { n: pr.name, c: 'river' } : lid === 'lake-lbl' || lid === 'lakes' ? { n: pr.name, c: 'lake', q: pr.wikidataid } : { n: pr.n, c: pr.c, q: pr.q, e: pr.e };
    if (g.n) add('g' + g.n, g.n, GEO_KIND[g.c] || 'Place', () => select({ type: 'geo', g, at: [lngLat.lng, lngLat.lat] }));
  }
  const lnL = ['war-line', 'treaty-line', 'road-main', 'road-sec'].filter(has);
  for (const f of lnL.length ? bright(map.queryRenderedFeatures([[p.x - 5, p.y - 5], [p.x + 5, p.y + 5]], { layers: lnL })) : []) {
    const pr = f.properties, id = f.layer.id;
    if (id === 'war-line') add('w' + pr.w, E.wars[pr.w][1], 'War', () => select({ type: 'war', id: pr.w }));
    else if (id === 'treaty-line') add('t' + pr.t, E.treaties[pr.t][1], 'Treaty', () => doAct('treaty:' + pr.t));
    else add('r' + pr.y + pr.n, pr.n || 'Roman road', 'Roman road', () => select({ type: 'road', id: 'r' + pr.y + pr.n, p: pr }));
  }
  const fl = [`fill${S.chunk}`, `ppl${S.chunk}`].filter(has);
  for (const f of fl.length ? map.queryRenderedFeatures(p, { layers: fl }).filter((f) => f.properties.f <= S.year && f.properties.t >= S.year) : []) {
    const i = f.properties.i, r = P.rows[i];
    add('p:' + P.names[r[0]][0], P.names[r[0]][0], r[3] === 3 ? 'People or region' : 'State', () => select({ type: 'polity', n: r[0], row: i }), r[0]);
    if (r[8] >= 0) add('p:' + P.names[r[8]][0], P.names[r[8]][0], 'Empire', () => selectName(r[8], false));
  }
  return out;
}
// Long press on the map: choose among everything under your finger.
let suppressClick = false;
function chooseAt(p, lngLat) {
  const hits = hitsAt(p, lngLat);
  if (!hits.length) return;
  suppressClick = true; setTimeout(() => (suppressClick = false), 700);
  if (hits.length === 1) return hits[0].run();
  const r = map.getCanvas().getBoundingClientRect();
  const anchor = { getBoundingClientRect: () => ({ left: r.left + p.x, top: r.top + p.y, bottom: r.top + p.y, width: 0 }) };
  openMenu(anchor, 'Open…', hits.slice(0, 9).map((h) => ({ label: `${esc(h.label)}<small>${esc(h.kind)}</small>`, run: h.run })));
}
(() => {
  let t = null, start = null;
  const cancel = () => { clearTimeout(t); t = null; };
  map.on('touchstart', (e) => {
    cancel();
    if (S.chunk < 0 || e.originalEvent.touches.length !== 1) return;
    start = e.point; const ll = e.lngLat;
    t = setTimeout(() => { t = null; chooseAt(start, ll); }, 480);
  });
  map.on('touchmove', (e) => { if (t && start && (Math.abs(e.point.x - start.x) > 8 || Math.abs(e.point.y - start.y) > 8)) cancel(); });
  map.on('touchend', cancel); map.on('touchcancel', cancel);
  map.on('movestart', cancel);
  map.on('contextmenu', (e) => { e.preventDefault?.(); if (S.chunk >= 0) chooseAt(e.point, e.lngLat); });
})();

map.on('click', (e) => {
  if (S.chunk < 0) return;
  if (suppressClick) { suppressClick = false; return; }
  // 1. points (generous box) 2. geography labels 3. lines (tight box) 4. countries
  const hits = hitsAt(e.point, e.lngLat);
  if (!hits.length) { if (S.sel) closeSheet(); return; }
  // tapping a member territory selects it; tapping it again selects its empire
  const again = S.sel?.type === 'polity' && hits[0].n === S.sel.n && hits[1]?.kind === 'Empire';
  hits[again ? 1 : 0].run();
});
// With a mouse: name whatever is under the pointer.
(() => {
  const tip = $('#hover'), hovers = matchMedia('(hover: hover) and (pointer: fine)');
  let last = 0, t = null;
  const hide = () => { clearTimeout(t); tip.hidden = true; };
  const show = (e) => {
    last = performance.now();
    const h = S.chunk >= 0 && !map.isMoving() ? hitsAt(e.point, e.lngLat)[0] : null;
    map.getCanvas().style.cursor = h ? 'pointer' : '';
    if (!h || !hovers.matches || !$('#menu').hidden) return hide();
    tip.innerHTML = `${esc(h.label)}<small>${esc(h.kind)}</small>`; tip.hidden = false;
    const w = tip.offsetWidth, below = e.point.y < 60;
    tip.style.transform = `translate(${Math.round(Math.max(6, Math.min(innerWidth - w - 6, e.point.x - w / 2)))}px, ${Math.round(e.point.y + (below ? 22 : -tip.offsetHeight - 14))}px)`;
  };
  map.on('mousemove', (e) => { clearTimeout(t); const wait = 50 - (performance.now() - last); if (wait <= 0) show(e); else t = setTimeout(() => show(e), wait); });
  map.on('mouseout', hide); map.on('movestart', hide); map.on('mousedown', hide);
})();

/* ---------------- timeline UI ---------------- */
function buildTicks() {
  $('#ticks').innerHTML = TICKS.map(([y, l]) => `<span style="left:${(yearToPos(y) * 100).toFixed(2)}%">${l}</span>`).join('');
}
function setThumb(y) {
  const p = yearToPos(y) * 100;
  $('#thumb').style.left = p + '%';
  $('#track-fill').style.width = p + '%';
  const t = $('#track'); t.setAttribute('aria-valuenow', y); t.setAttribute('aria-valuetext', yStr(y));
}
function renderYearLabel(y) {
  const [n, e] = fmtYear(y);
  $('#year-month').textContent = S.month ? MONTHS[S.month - 1] : '';
  $('#year-num').textContent = n;
  $('#year-era').textContent = e;
}
// Month strip: shown when the year has month-dated battles, treaties or events.
function monthsWithData(y) {
  const has = new Array(13).fill(0);
  if (!E) return has;
  for (let i = lowerBound(E.battles, y, 2); i < E.battles.length && E.battles[i][2] === y; i++) has[E.battles[i][8] || 0]++;
  for (let i = lowerBound(E.treaties, y, 2); i < E.treaties.length && E.treaties[i][2] === y; i++) has[E.treaties[i][7] || 0]++;
  for (let i = lowerBound(E.events, y, 2); i < E.events.length && E.events[i][2] === y; i++) has[E.events[i][9] || 0]++;
  return has;
}
// Month rail: a vertical strip over the left of the globe, shown only for years with
// month-dated items. Overlaying the map means nothing else moves when it appears.
let monthsYear = null;
const rail = $('#monthrail');
const anyMonthsCache = new Map();
const anyMonths = (y) => { if (!E) return false; if (!anyMonthsCache.has(y)) anyMonthsCache.set(y, monthsWithData(y).slice(1).some(Boolean)); return anyMonthsCache.get(y); };
function nearMonths(y) { for (let d = 0; d <= 15; d++) if (anyMonths(y - d) || anyMonths(y + d)) return true; return false; }
rail.innerHTML = `<button data-m="0">Year</button>` + MONTHS.map((m, i) => `<button data-m="${i + 1}">${m}<i></i></button>`).join('');
function renderMonths() {
  const y = S.year;
  if (monthsYear !== y) {
    monthsYear = y;
    const has = monthsWithData(y);
    // Stay visible while nearby years have month data, so it doesn't flicker during playback.
    rail.classList.toggle('show', nearMonths(y));
    rail.querySelectorAll('button').forEach((b) => { const m = +b.dataset.m; b.classList.toggle('has', m > 0 && has[m] > 0); });
  }
  rail.querySelectorAll('button').forEach((b) => { const on = +b.dataset.m === S.month; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}
function setMonth(m) {
  if (m === S.month) return;
  S.month = m; renderYearLabel(S.year); renderMonths(); refreshInteractions();
}
(() => {
  // Tap a month, or slide up and down the rail to scrub through the year.
  let active = false;
  const monthAt = (y) => {
    let best = null, bd = Infinity;
    for (const b of rail.querySelectorAll('button')) { const r = b.getBoundingClientRect(); const d = Math.abs(y - (r.top + r.height / 2)); if (d < bd) { bd = d; best = b; } }
    return best ? +best.dataset.m : 0;
  };
  const pick = (e) => { const m = monthAt(e.clientY); if (m !== S.month) { setMonth(m); navigator.vibrate?.(4); } };
  rail.addEventListener('pointerdown', (e) => { e.preventDefault(); active = true; rail.setPointerCapture(e.pointerId); rail.classList.add('drag'); stopPlay(); pick(e); });
  rail.addEventListener('pointermove', (e) => { if (active) pick(e); });
  const end = () => { active = false; rail.classList.remove('drag'); };
  rail.addEventListener('pointerup', end); rail.addEventListener('pointercancel', end);
  rail.addEventListener('click', (e) => { const b = e.detail === 0 && e.target.closest('button'); if (b) { stopPlay(); setMonth(+b.dataset.m); } });   // keyboard
})();

// Drag anywhere on the track. Hold still for a moment to switch to fine mode:
// then every FINE_PX of movement is one year, so you can land on an exact year.
const track = $('#track'), bubble = $('#bubble');
const FINE_PX = 9;
let trackRect = null, holdT = null, fine = null, downX = 0;
const showBubble = () => {
  bubble.textContent = yStr(S.year);
  const w = track.clientWidth, bw = bubble.offsetWidth || 60, x = yearToPos(S.year) * w;
  bubble.style.left = Math.max(bw / 2 - 6, Math.min(w - bw / 2 + 6, x)) + 'px';
};
track.addEventListener('pointerdown', (e) => {
  trackRect = track.getBoundingClientRect();
  track.setPointerCapture(e.pointerId);
  S.dragging = true; track.classList.add('drag'); stopPlay();
  downX = e.clientX; fine = null;
  setYear(posToYear((e.clientX - trackRect.left) / trackRect.width));
  showBubble();
  clearTimeout(holdT);
  holdT = setTimeout(() => enterFine(downX), 380);
});
function enterFine(x) {
  fine = { x, y: S.year };
  track.classList.add('fine');
  navigator.vibrate?.(8);
  showBubble();
}
track.addEventListener('pointermove', (e) => {
  if (!S.dragging) return;
  if (!fine) {
    if (Math.abs(e.clientX - downX) > 6) { clearTimeout(holdT); holdT = setTimeout(() => enterFine(e.clientX), 380); downX = e.clientX; }
    setYear(posToYear((e.clientX - trackRect.left) / trackRect.width));
  } else {
    const d = Math.round((e.clientX - fine.x) / FINE_PX);
    let y = fine.y + d; if (fine.y > 0 && y <= 0) y -= 1; if (fine.y < 0 && y >= 0) y += 1;
    setYear(y, { dir: d >= 0 ? 1 : -1 });
  }
  showBubble();
});
const endDrag = () => {
  clearTimeout(holdT);
  if (!S.dragging) return;
  S.dragging = false; fine = null; track.classList.remove('drag', 'fine'); applyYear(true);
};
track.addEventListener('pointerup', endDrag);
track.addEventListener('pointercancel', endDrag);

// Hold-to-repeat step buttons with acceleration
function stepper(btn, dir) {
  let t = null, n = 0;
  const tick = () => {
    const step = n < 8 ? 1 : n < 25 ? 5 : n < 45 ? 10 : 25;
    let y = S.year + dir * step; if (S.year < 0 && y >= 0) y = 1; if (S.year > 0 && y <= 0) y = -1;
    setYear(y, { dir }); n++; t = setTimeout(tick, n === 1 ? 380 : 70);
  };
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); stopPlay(); n = 0; tick(); });
  const stop = () => { clearTimeout(t); t = null; if (n) applyYear(true); n = 0; };
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, stop));
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('click', (e) => { if (e.detail === 0) { stopPlay(); setYear(nextYear(S.year, dir), { dir }); } });   // keyboard and screen readers
}
stepper($('#prev'), -1);
stepper($('#next'), 1);

// Play: constant speed along the (non-linear) track, so dense eras slow down naturally.
// The speed button scales it; at the slowest settings it steps at most one year at a time.
const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4];
let speed = store.get('speed', 1);
if (!SPEEDS.includes(speed)) speed = 1;
let playDir = store.get('dir', 1) === -1 ? -1 : 1;
const speedLabel = (v) => (v === 0.1 ? '⅒×' : v === 0.25 ? '¼×' : v === 0.5 ? '½×' : v + '×');
function setSpeed(v) {
  speed = v; store.set('speed', v); $('#speed').textContent = speedLabel(v);
  if (S.playing) playPos = yearToPos(S.year);
}
function setDir(d) {
  playDir = d; store.set('dir', d);
  $('#play').classList.toggle('rev', d < 0);
  $('#play').setAttribute('aria-label', d < 0 ? 'Play backwards' : 'Play');
}
setSpeed(speed); setDir(playDir);

// Long-press menus (speed, play direction). A short tap keeps its normal action.
function longPress(el, onLong) {
  let t = null, fired = false, t0 = 0;
  const fire = () => { if (fired) return; fired = true; clearTimeout(t); navigator.vibrate?.(10); onLong(); };
  el.addEventListener('pointerdown', () => { fired = false; t0 = performance.now(); clearTimeout(t); t = setTimeout(fire, 420); });
  // if the main thread was busy, the timer may not have run yet — the hold time decides
  el.addEventListener('pointerup', () => { if (t0 && performance.now() - t0 >= 420) fire(); clearTimeout(t); t0 = 0; });
  ['pointerleave', 'pointercancel'].forEach((ev) => el.addEventListener(ev, () => { clearTimeout(t); t0 = 0; }));
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('click', (e) => { if (fired) { e.stopImmediatePropagation(); e.preventDefault(); fired = false; } }, true);
}
function openMenu(anchor, title, items) {
  const m = $('#menu');
  m.innerHTML = `<div class="pop-title">${title}</div>` + items.map((it, i) =>
    `<button data-i="${i}" class="${it.on ? 'on' : ''}"><span>${it.label}</span>${it.on ? '<b>✓</b>' : ''}</button>`).join('');
  m.hidden = false;
  if (byKeyboard) m.querySelector('button')?.focus();
  const r = anchor.getBoundingClientRect(), w = m.offsetWidth;
  m.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  if (r.top < m.offsetHeight + 24) { m.style.bottom = 'auto'; m.style.top = (r.bottom ?? r.top) + 14 + 'px'; }
  else { m.style.top = 'auto'; m.style.bottom = innerHeight - r.top + 10 + 'px'; }
  m.onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; m.hidden = true; items[+b.dataset.i].run(); };
}
document.addEventListener('pointerdown', (e) => { if (!$('#menu').hidden && !e.target.closest('#menu')) $('#menu').hidden = true; }, true);

// Without a pointer there's no long press: Shift+Enter (or the menu key) opens the same menus.
for (const id of ['#speed', '#play']) $(id).addEventListener('keydown', (e) => { if (e.key === 'ContextMenu' || (e.shiftKey && (e.key === 'Enter' || e.key === 'F10'))) { e.preventDefault(); MENUS[id](); } });
$('#speed').onclick = () => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]);
const MENUS = {};
longPress($('#speed'), MENUS['#speed'] = () => openMenu($('#speed'), 'Playback speed',
  SPEEDS.slice().reverse().map((v) => ({ label: `${speedLabel(v)}<small>${v <= 0.25 ? 'month by month' : v < 1 ? 'year by year' : v === 1 ? 'normal' : 'faster'}</small>`, on: v === speed, run: () => setSpeed(v) }))));
longPress($('#play'), MENUS['#play'] = () => openMenu($('#play'), 'Play',
  [{ label: '▶&nbsp; Forward in time', on: playDir > 0, run: () => { setDir(1); stopPlay(); startPlay(); } },
   { label: '◀&nbsp; Backward in time', on: playDir < 0, run: () => { setDir(-1); stopPlay(); startPlay(); } }]));

let playRaf = null, playLast = 0, playPos = 0;
const nextYear = (y, d) => { let n = y + d; if (n === 0) n = d; return n; };
const monthList = (y) => { const h = monthsWithData(y); const out = []; for (let m = 1; m <= 12; m++) if (h[m]) out.push(m); return out; };
function stepMonth() {
  // One month forward or back, skipping empty months; years without month data are passed through whole.
  const ms = monthList(S.year);
  if (playDir > 0) {
    const n = ms.find((m) => m > S.month);
    if (n) return setMonth(n);
    const y = nextYear(S.year, 1); if (y > MAX_Y) return stopPlay();
    setYear(y); playPos = yearToPos(y);
    const f = monthList(y)[0]; if (f) setMonth(f);
  } else {
    const p = S.month ? ms.filter((m) => m < S.month).pop() : null;
    if (p) return setMonth(p);
    const y = nextYear(S.year, -1); if (y < MIN_Y) return stopPlay();
    setYear(y); playPos = yearToPos(y);
    const l = monthList(y).pop(); if (l) setMonth(l);
  }
}
function startPlay() {
  if (playDir > 0 && S.year >= MAX_Y) setYear(MIN_Y);
  if (playDir < 0 && S.year <= MIN_Y) setYear(MAX_Y);
  S.playing = true; $('#play').classList.add('on');
  playPos = yearToPos(S.year); playLast = performance.now();
  let mAcc = 0;
  const loop = (now) => {
    if (!S.playing) return;
    const dt = Math.min(0.1, (now - playLast) / 1000); playLast = now;
    if (speed <= 0.25 && E) {
      // Month by month: ~0.25s per month at ¼×, ~0.6s at ⅒×.
      mAcc += dt;
      if (mAcc >= (speed === 0.1 ? 0.6 : 0.25)) { mAcc = 0; stepMonth(); }
      playRaf = requestAnimationFrame(loop); return;
    }
    playPos += dt * 0.011 * speed * playDir;
    if (playPos >= 1) { setYear(MAX_Y); stopPlay(); return; }
    if (playPos <= 0) { setYear(MIN_Y); stopPlay(); return; }
    let y = posToYear(playPos);
    // Never skip years at slow speeds: at most one year per step.
    if (speed <= 0.5 && Math.abs(y - S.year) > 1) { y = nextYear(S.year, playDir); playPos = yearToPos(y); }
    if (y !== S.year) setYear(y, { dir: playDir });
    playRaf = requestAnimationFrame(loop);
  };
  playRaf = requestAnimationFrame(loop);
}
function stopPlay() {
  if (!S.playing) return;
  S.playing = false; $('#play').classList.remove('on'); cancelAnimationFrame(playRaf); applyYear(true);
}
$('#play').onclick = () => (S.playing ? stopPlay() : startPlay());

// Swipe on the big year to fine-scrub (1 year per 8px)
(() => {
  const el = $('#year'); let sx = null, sy0 = 0, moved = false;
  el.addEventListener('pointerdown', (e) => { sx = e.clientX; sy0 = S.year; moved = false; el.setPointerCapture(e.pointerId); stopPlay(); });
  el.addEventListener('pointermove', (e) => {
    if (sx == null) return; const d = Math.round((e.clientX - sx) / 8);
    if (Math.abs(e.clientX - sx) > 6) { moved = true; S.dragging = true; }
    if (moved) { let y = sy0 + d; if (sy0 > 0 && y <= 0) y -= 1; if (sy0 < 0 && y >= 0) y += 1; setYear(y, { dir: d >= 0 ? 1 : -1 }); }
  });
  el.addEventListener('pointerup', () => { if (sx != null && !moved) openYearBox(); sx = null; if (moved) { S.dragging = false; applyYear(true); } });
  el.addEventListener('pointercancel', () => { sx = null; S.dragging = false; });
  el.addEventListener('click', (e) => { if (e.detail === 0) openYearBox(); });   // keyboard and screen readers
})();

// Year entry
const QUICK = [[-2560, 'Pyramids'], [-490, 'Marathon'], [-44, 'Caesar'], [117, 'Rome at peak'], [800, 'Charlemagne'], [1066, 'Hastings'], [1279, 'Mongols'], [1453, 'Constantinople'], [1648, 'Westphalia'], [1812, 'Napoleon'], [1914, 'WWI'], [1942, 'WWII'], [1991, 'USSR ends']];
let era = 'AD';
const setEra = (v) => { era = v; document.querySelectorAll('#yearbox .seg button').forEach((b) => { b.classList.toggle('on', b.dataset.era === v); b.setAttribute('aria-pressed', b.dataset.era === v); }); };
function openYearBox() {
  setEra(S.year < 0 ? 'BC' : 'AD');
  $('#yinput').value = Math.abs(S.year); $('#ynote').textContent = RANGE_NOTE + '.'; $('#ynote').classList.remove('bad');
  $('#quick').innerHTML = QUICK.map(([y, l]) => `<button data-y="${y}">${l}</button>`).join('');
  openModal('yearbox', '#yinput');
}
document.querySelectorAll('#yearbox .seg button').forEach((b) => (b.onclick = () => setEra(b.dataset.era)));
const jumpTo = (y) => closeModal('yearbox', () => { setYear(y); applyYear(true); });
$('#quick').onclick = (e) => { const b = e.target.closest('[data-y]'); if (b) jumpTo(+b.dataset.y); };
$('#ycancel').onclick = () => closeModal('yearbox');
const goYear = () => {
  const n = parseInt($('#yinput').value, 10), y = era === 'BC' ? -n : n;
  // say so rather than quietly going somewhere else
  if (!(n > 0) || y < MIN_Y || y > MAX_Y) { $('#ynote').textContent = n > 0 ? `${yStr(y)} is outside the atlas. ${RANGE_NOTE}.` : 'Type a year, like 1453.'; $('#ynote').classList.add('bad'); $('#yinput').select(); return; }
  jumpTo(y);
};
$('#ygo').onclick = goYear;
$('#yinput').addEventListener('keydown', (e) => e.key === 'Enter' && goYear());

$('#btn-year').onclick = () => { $('#hint').hidden = true; S.sel?.type === 'year' ? closeSheet() : select({ type: 'year' }); };

/* ---------------- layers popover ---------------- */
const showLayers = (on) => { $('#layers').hidden = !on; $('#btn-layers').setAttribute('aria-expanded', on); };
$('#btn-layers').onclick = (e) => { e.stopPropagation(); showLayers($('#layers').hidden); if (byKeyboard && !$('#layers').hidden) $('#layers').querySelector('button, input').focus(); };
document.addEventListener('pointerdown', (e) => { if (!$('#layers').hidden && !e.target.closest('#layers') && !e.target.closest('#btn-layers')) showLayers(false); });
document.querySelectorAll('#basesel button').forEach((b) => (b.onclick = () => setBaseStyle(b.dataset.base)));
document.querySelectorAll('#layers input').forEach((inp) => {
  inp.checked = !!S.layers[inp.dataset.layer];
  inp.onchange = () => {
    S.layers[inp.dataset.layer] = inp.checked; store.set('layers', S.layers);
    if (map.getLayer('rivers')) map.setLayoutProperty('rivers', 'visibility', S.layers.rivers ? 'visible' : 'none');
    setGeoVisibility();
    setPlacesVisibility();
    for (const id of ['cap-dot', 'cap-sel', 'cap-lbl']) map.getLayer(id) && map.setLayoutProperty(id, 'visibility', S.layers.capitals ? 'visible' : 'none');
    refreshRoads(); refreshPop();
    if (inp.dataset.layer === 'saver') map.setPixelRatio(pixelRatioFor());
    if (S.chunk >= 0) showChunks(S.chunk);
    setEventVisibility();
  };
});

/* ---------------- cities (population through time) & ancient places (Pleiades) ---------------- */
let CITIES = null, ANC = null;
const PTYPE = { s: 'Settlement', v: 'Village', f: 'Fort', p: 'Port', t: 'Sanctuary / temple', o: 'Oasis' };
// What the estimates say for a year: a value between two estimates close together, the
// nearest estimate when one is within 60 years, or nothing.
function popInfo(series, y) {
  const n = series.length / 2;
  let lo = -1, hi = -1;
  for (let i = 0; i < n; i++) { if (series[i * 2] <= y) lo = i; if (series[i * 2] >= y && hi < 0) hi = i; }
  const at = (i) => [series[i * 2], series[i * 2 + 1]];
  if (lo >= 0 && hi >= 0) {
    const [ya, pa] = at(lo), [yb, pb] = at(hi);
    if (ya === yb) return { p: pa, kind: 'exact', a: ya };
    if (yb - ya <= 250) return { p: pa + (pb - pa) * ((y - ya) / (yb - ya)), kind: 'between', a: ya, b: yb };
  }
  const near = [lo, hi].filter((i) => i >= 0).map(at).sort((u, v) => Math.abs(u[0] - y) - Math.abs(v[0] - y))[0];
  if (near && Math.abs(near[0] - y) <= 60) return { p: near[1], kind: 'nearest', a: near[0] };
  return { p: 0, kind: 'none', a: lo >= 0 ? at(lo)[0] : null, b: hi >= 0 ? at(hi)[0] : null };
}
function popText(series, y) {
  const i = popInfo(series, y);
  if (i.kind === 'exact') return `About ${fmtPop(i.p)} people in ${esc(yStr(y))}`;
  if (i.kind === 'between') return `About ${fmtPop(i.p)} people in ${esc(yStr(y))}, between estimates for ${ylink(i.a)} and ${ylink(i.b)}`;
  if (i.kind === 'nearest') return `About ${fmtPop(i.p)} people in ${ylink(i.a)}, the nearest estimate`;
  return `No population estimate near ${esc(yStr(y))}${i.a != null || i.b != null ? `; the nearest are for ${[i.a, i.b].filter((v) => v != null).map(ylink).join(' and ')}` : ''}`;
}
const popAt = (series, y) => popInfo(series, y).p;   // the dots follow the same rule as the text
function addPlaceLayers() {
  map.addSource('cities', { type: 'geojson', data: FC([]) });
  map.addSource('ancient', { type: 'geojson', data: FC([]) });
  const v = S.layers.places ? 'visible' : 'none';
  map.addLayer({ id: 'anc-dot', type: 'circle', source: 'ancient', layout: { visibility: v },
    filter: ['<=', ['get', 't'], ['step', ['zoom'], -1, 2.2, 0, 3.8, 1, 5.2, 2]],
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 1.8, 6, 3.2], 'circle-color': '#e8d6ad', 'circle-stroke-color': '#2a2110', 'circle-stroke-width': 0.8 } }, 'kev-glow');
  map.addLayer({ id: 'anc-lbl', type: 'symbol', source: 'ancient', layout: { visibility: v, 'text-field': ['get', 'nm'], 'text-font': ['Open Sans Italic'],
    'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10, 7, 12], 'text-offset': [0, 0.7], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 8, 'symbol-sort-key': ['get', 't'] },
    filter: ['<=', ['get', 't'], ['step', ['zoom'], -1, 3, 0, 4.5, 1, 6, 2]],
    paint: { 'text-color': '#efe3c6', 'text-halo-color': 'rgba(20,14,4,.85)', 'text-halo-width': 1.1 } }, 'z-geolabel');
  map.addLayer({ id: 'city-dot', type: 'circle', source: 'cities', layout: { visibility: v, 'circle-sort-key': ['get', 'p'] },
    filter: ['>=', ['get', 'p'], ['step', ['zoom'], 250000, 2.4, 80000, 3.4, 25000, 4.5, 0]],
    paint: { 'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'p']], 0, 2, 300, 4.5, 1500, 11],
      'circle-color': 'rgba(255,240,205,0.7)', 'circle-stroke-color': '#3a2a0a', 'circle-stroke-width': 1 } }, 'kev-glow');
  map.addLayer({ id: 'city-lbl', type: 'symbol', source: 'cities', layout: { visibility: v, 'text-field': ['get', 'nm'], 'text-font': ['Open Sans Semibold'],
    'text-size': ['interpolate', ['linear'], ['sqrt', ['get', 'p']], 0, 10, 1500, 13.5], 'text-offset': [0, 0.9], 'text-anchor': 'top',
    'text-optional': true, 'text-max-width': 8, 'symbol-sort-key': ['-', 0, ['get', 'p']] },
    filter: ['>=', ['get', 'p'], ['step', ['zoom'], 200000, 2.5, 60000, 3.5, 15000, 5, 0]],
    paint: { 'text-color': '#fff4dc', 'text-halo-color': 'rgba(30,20,4,.85)', 'text-halo-width': 1.2 } }, 'kev-lbl');
}
function refreshPlaces() {
  refreshCapitals(); refreshRoads(); if (S.layers.pop || map.getLayer('pop-a')) refreshPop();
  if (!map.getSource('cities')) return;
  const y = S.year;
  if (CITIES) {
    const f = [];
    for (let i = 0; i < CITIES.length; i++) { const c = CITIES[i], p = popAt(c[3], y); if (p > 0) f.push(pt([c[1], c[2]], { c: i, p: Math.round(p), nm: c[0] })); }
    map.getSource('cities').setData(FC(f));
  }
  if (ANC) {
    const f = [];
    for (let i = 0; i < ANC.length; i++) { const a = ANC[i]; if (a[3] <= y && a[4] >= y) f.push(pt([a[1], a[2]], { a: i, t: a[6], nm: a[0] })); }
    map.getSource('ancient').setData(FC(f));
  }
}
function setPlacesVisibility() {
  for (const id of ['anc-dot', 'anc-lbl', 'city-dot', 'city-lbl']) map.getLayer(id) && map.setLayoutProperty(id, 'visibility', S.layers.places ? 'visible' : 'none');
}
let placesTimer = null, lastPlaces = 0;
function refreshPlacesSoon() {
  const now = performance.now(); clearTimeout(placesTimer);
  if (!(S.dragging || S.playing) || now - lastPlaces > 250) { lastPlaces = now; refreshPlaces(); }
  else placesTimer = setTimeout(() => { lastPlaces = performance.now(); refreshPlaces(); }, 260);
}
function sparkline(series, y) {
  const n = series.length / 2; if (n < 2) return '';
  const xs = [], ps = []; for (let i = 0; i < n; i++) { xs.push(series[i * 2]); ps.push(series[i * 2 + 1]); }
  const x0 = xs[0], x1 = xs[n - 1], pm = Math.max(...ps), W = 300, H = 64;
  const X = (x) => ((x - x0) / (x1 - x0 || 1)) * W, Y = (p) => H - 4 - (p / pm) * (H - 10);
  const d = xs.map((x, i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(ps[i]).toFixed(1)}`).join('');
  const cx = Math.max(x0, Math.min(x1, y));
  return `<svg viewBox="0 0 ${W} ${H}" class="spark"><path d="${d}" fill="none" stroke="#ffd98a" stroke-width="2"/>
    <line x1="${X(cx)}" x2="${X(cx)}" y1="0" y2="${H}" stroke="#8fb8ff" stroke-width="1.5" stroke-dasharray="3 3"/>
    ${xs.map((x, i) => `<circle cx="${X(x).toFixed(1)}" cy="${Y(ps[i]).toFixed(1)}" r="2.2" fill="#ffd98a"/>`).join('')}</svg>
    <div class="spark-axis"><span>${esc(yStr(x0))}</span><span>${esc(yStr(x1))}</span></div>`;
}
const fmtPop = (p) => (p >= 999500 ? (p / 1e6).toFixed(p >= 1e7 ? 0 : 1) + ' million' : p >= 1e3 ? Math.round(p / 1e3) + ',000' : String(Math.round(p)));

/* ---------------- a state through time: rulers & capitals (Wikidata), what came before and
   after, who held its heartland (computed from the borders), Roman roads (Itiner-e) and
   population density (HYDE) ---------------- */
let RUL = null, LIN = null, CAPS = null, capsByQ = new Map(), capsByN = new Map();
// Loaded when first needed. A failure isn't remembered, so the next time it's needed it's tried again.
const lazy = (u) => { let p = null; return () => (p ||= fetchJSON(u).catch(() => { p = null; return null; })); };
const lazyT = (u, label) => { let p = null; return () => (p ||= trackLoad(label, fetchTries(u, 2)).catch(() => { p = null; return null; })); };
const loadRulers = lazyT('data/rulers.json', 'Rulers and recorded successions'), loadLineage = lazyT('data/lineage.json', 'Who held each land over time');
// true when rulers and lineage are in memory; otherwise starts loading and re-renders after
function stateData() {
  const lost = RUL?.missing || LIN?.missing;
  if (lost && performance.now() - lost > 20000) RUL = LIN = null;
  if (RUL && LIN) return true;
  Promise.all([loadRulers(), loadLineage()]).then(([r, l]) => {
    RUL = r || { t: [], p: {}, s: {}, missing: performance.now() }; LIN = l || { b: {}, a: {}, l: {}, missing: performance.now() };
    if (S.sel && (S.sel.type === 'polity' || S.sel.type === 'ruler')) renderSel(true);
    tryOpen();
  });
  return false;
}
function namesForQ(q) { return (q && nameByQid.get(q)) || []; }
// A realm and its core territory share a display name ("Kingdom of France"); look both up.
let byDisplay = new Map();
const twins = (n) => byDisplay.get(P.names[n][0]) || [n];
const linGet = (tbl, n) => { for (const m of twins(n)) if (tbl[m]) return tbl[m]; return null; };
const polColor = (n) => PALETTE[P.rows[firstRow[n]]?.[4] || 0];
// [ruler, index] pairs within the polity's years
// A name can be on the map in separate periods (a state that came back, or two states of one
// name, like the medieval and the modern Principality of Serbia). Gaps over a century split them.
const segCache = new Map();
function segmentsOf(n) {
  if (segCache.has(n)) return segCache.get(n);
  const iv = P.rows.filter((r) => r[0] === n && r[3] !== 2).map((r) => [r[1], r[2]]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [f, t] of iv) { const last = out[out.length - 1]; if (last && f - last[1] <= 100) last[1] = Math.max(last[1], t); else out.push([f, t]); }
  segCache.set(n, out.length ? out : [spanByName[n]]);
  return segCache.get(n);
}
function segSpan(n, y = S.year) {
  const s = segmentsOf(n);
  return s.find(([f, t]) => y >= f && y <= t) || s.reduce((a, b) => (Math.min(Math.abs(y - b[0]), Math.abs(y - b[1])) < Math.min(Math.abs(y - a[0]), Math.abs(y - a[1])) ? b : a));
}
function rulersOf(n) {
  const q = P.names[n][2], list = (q && RUL && RUL.p[q]) || [], [f, t] = segSpan(n);
  return list.map((r, i) => [r, i]).filter(([r]) => r[3] >= f - 1 && r[2] <= t + 1);
}
const rulerAt = (rs, y) => { let best = null; for (const x of rs) if (x[0][2] <= y && x[0][3] >= y) best = x; return best; };
// a capital belongs to one mapped polity (index 7) when the data says so, else to its Wikidata id
function capsOf(n) {
  const own = twins(n).flatMap((m) => capsByN.get(m) || []);
  return own.length || capsByN.size ? own : capsByQ.get(P.names[n][2]) || [];
}
function capitalAt(n, y) {
  const ix = capsOf(n);
  for (const i of ix) if (CAPS[i][3] <= y && CAPS[i][4] >= y) return i;
  return -1;
}
// All recorded wars of a state (and of the realm it names) over its whole existence.
function lifeWars(n) {
  if (!E) return [];
  const qs = new Set(), q = P.names[n][2]; if (q) qs.add(q);
  const c = realmIndex(n); if (c != null && P.names[c][2]) qs.add(P.names[c][2]);
  if (!qs.size) return [];
  withOthers(qs);
  const [f, t] = segSpan(n), out = [];
  for (let i = 0; i < E.wars.length; i++) { const w = E.wars[i]; if (w[2] > t) break; if (w[3] >= f && !w.series && w[7].some((a) => qs.has(actorQ[a]))) out.push(i); }
  // a Wikidata entry shared with another polity at the time: keep wars fought near this one's land
  return out.filter((w) => { const y = Math.max(f, Math.min(t, E.wars[w][2])); return !sharedNow(n, y) || warNearPolityAt(w, n, y); });
}
const shortName = (s) => s.replace(/ (of|von|de|di|da) [A-Z].*$/, '');
const tickStep = (len) => [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => len / s <= 5) || 2000;
const yShort = (y) => (y < 0 ? `${-y} BC` : String(y));

// The lifeline: a chronological chart of the state — reigns along the top, wars underneath,
// the current year as a cursor. Drag across it to move through the state's history.
function lifeline(n, rulers, wars, y) {
  const [f, t] = segSpan(n, y), len = t - f + 1;
  const W = Math.round(Math.max(260, Math.min(640, innerWidth - 12) - 36));
  const X = (y) => ((y - f) / len) * W;
  const band = rulers.length ? 18 : 0, top = band ? band + 6 : !wars.length ? 16 : 2;
  // wars into lanes
  const lanes = [], bars = [];
  for (const w of wars) {
    const W0 = E.wars[w], x0 = X(Math.max(W0[2], f)), x1 = Math.max(x0 + 2.5, X(Math.min(W0[3], t) + 1));
    let k = lanes.findIndex((e) => e + 2 < x0);
    if (k < 0) { if (lanes.length < 6) { k = lanes.length; lanes.push(0); } else k = lanes.indexOf(Math.min(...lanes)); }
    lanes[k] = Math.max(lanes[k], x1);
    bars.push(`<g data-w="${w}"${W0[2] <= y && W0[3] >= y ? ' class="on"' : ''} data-a="${W0[2]}" data-b="${W0[3]}"><rect x="${x0.toFixed(1)}" y="${top + k * 7 - 1.5}" width="${(x1 - x0).toFixed(1)}" height="7" fill="transparent"/><rect class="wb" x="${x0.toFixed(1)}" y="${top + k * 7}" width="${(x1 - x0).toFixed(1)}" height="4" rx="1"/></g>`);
  }
  const axis = top + Math.max(1, lanes.length) * 7 + 3, H = axis + 15;
  let cells = '';
  rulers.forEach(([r], j) => {
    const x0 = X(Math.max(r[2], f)), x1 = Math.max(x0 + 1, X(Math.min(r[3], t) + 1)), nm = shortName(r[0]);
    cells += `<rect class="rc${j % 2}" x="${x0.toFixed(1)}" y="0" width="${(x1 - x0).toFixed(1)}" height="${band}"/>`;
    if (x1 - x0 > nm.length * 5.3 + 8) cells += `<text x="${((x0 + x1) / 2).toFixed(1)}" y="12.5">${esc(nm)}</text>`;
  });
  const st = tickStep(len); let ticks = '';
  for (let y = Math.ceil(f / st) * st; y <= t; y += st) {
    const x = X(y); if (x < 52 || x > W - 52) continue;   // keep clear of the start and end years
    ticks += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${axis - 3}" y2="${axis}"/><text x="${x.toFixed(1)}" y="${axis + 12}">${yShort(y === 0 ? 1 : y)}</text>`;
  }
  return `<div class="life" data-n="${n}" data-f="${f}" data-t="${t}" data-w="${W}">
    <svg viewBox="0 -2 ${W} ${H + 2}" style="aspect-ratio:${W}/${H + 2}">
      ${cells}${bars.join('')}${!rulers.length && !wars.length ? `<rect class="lifebar" x="0" y="${top + 1}" width="${W}" height="4" rx="1" style="fill:${polColor(n)}"/><text class="none" x="${W / 2}" y="${top - 3}">No rulers or wars recorded</text>` : ''}
      <line class="ax" x1="0" x2="${W}" y1="${axis}" y2="${axis}"/>${ticks}
      <text class="end s" x="0" y="${axis + 12}">${yShort(f)}</text><text class="end e" x="${W}" y="${axis + 12}">${yShort(t)}</text>
      <g class="cur${y < f || y > t ? ' out' : ''}" transform="translate(${(((Math.max(f, Math.min(t, y)) - f + 0.5) / len) * W).toFixed(1)},0)"><line y1="-2" y2="${axis}"/><path d="M-4,-2 L4,-2 L0,3 Z"/></g>
    </svg></div>`;
}
function lifeCursor(el, y) {
  const f = +el.dataset.f, t = +el.dataset.t, W = +el.dataset.w;
  const cy = Math.max(f, Math.min(t, y)), x = ((cy - f + 0.5) / (t - f + 1)) * W;
  const g = el.querySelector('.cur'); g.setAttribute('transform', `translate(${x.toFixed(1)},0)`); g.classList.toggle('out', y < f || y > t);
  for (const b of el.querySelectorAll('[data-w]')) b.classList.toggle('on', +b.dataset.a <= y && +b.dataset.b >= y);
}
// The line under the title: who ruled, from where, that year.
// Peoples and regions come from snapshot maps (historical-basemaps): their "years" are only
// which snapshots show them, never when the people lived. Describe them that way.
const isPeople = (n) => P.rows[firstRow[n]]?.[3] === 3;
function mapYears(n) {
  const ys = [...new Set(P.rows.filter((r) => r[0] === n).map((r) => r[1]))].sort((a, b) => a - b);
  return ys;
}
function onMapsText(n, short) {
  const ys = mapYears(n);
  if (ys.length === 1) return short ? `${yShort(ys[0])} map` : `on the map of ${yStr(ys[0])}`;
  return short ? `maps ${yShort(ys[0])}–${yShort(ys[ys.length - 1])}` : `on the maps of ${yStr(ys[0])} to ${yStr(ys[ys.length - 1])}`;
}
function lifeCaption(n, y) {
  if (isPeople(n)) {
    const [f, t] = spanByName[n];
    return y < f || y > t ? `Not on the map of ${esc(yStr(y))}; shown ${esc(onMapsText(n))}` : `<b>${esc(yStr(y))}</b> — shown ${esc(onMapsText(n))}`;
  }
  const [f, t] = segSpan(n, y);
  if (y < f || y > t) return `Not on the map in ${esc(yStr(y))} — ${y < f ? 'appears' : 'last mapped'} in ${ylink(y < f ? f : t)}`;
  const parts = [];
  const r = RUL ? rulerAt(rulersOf(n), y) : null;
  if (r) parts.push(`<a href="#" data-act="ruler:${P.names[n][2]}:${r[1]}">${esc(r[0][0])}</a>`);
  const c = CAPS ? capitalAt(n, y) : -1;
  if (c >= 0) parts.push(`capital <a href="#" data-act="cap:${c}">${esc(CAPS[c][0])}</a>`);
  const mem = polityRowsNow(n).map((i) => P.rows[i][8]).find((m) => m >= 0);
  if (mem != null && P.names[mem][0] !== P.names[n][0]) parts.push(`part of <a href="#" data-act="name:${mem}">${esc(P.names[mem][0])}</a>`);
  return `<b>${esc(yStr(y))}</b>${parts.length ? ' — ' + parts.join('; ') : ''}`;
}
// Predecessors / successors: shapes that held its land the year before / after (computed
// from the borders), plus "replaces" / "replaced by" recorded on Wikidata.
// Why Wikidata's dates for a state differ from the map's, case by case.
function datedNote(n, hd, cs) {
  const [f, t] = hd, [a, b] = cs, endT = t ?? MAX_Y;
  const dStart = f == null ? 0 : a - f, dEnd = endT - b;   // positive: Wikidata reaches further
  if (Math.abs(dStart) <= 10 && Math.abs(dEnd) <= 10) return '';
  const usual = `Usually dated ${f != null ? ylink(f) : '?'} – ${t != null ? ylink(t) : 'today'}.`;
  // dates that barely overlap the map's: Wikidata's entry is probably a different state of this name
  const lo = Math.max(f ?? a, a), hi = Math.min(endT, b), shorter = Math.min(b - a, endT - (f ?? a)) + 1;
  if (hi - lo + 1 < 0.25 * shorter)
    return `<div class="muted dated">Wikidata dates a state of this name ${f != null ? ylink(f) : '?'} – ${t != null ? ylink(t) : 'today'}, which hardly overlaps the map’s, so that entry and the summary below may be about a different state with the same name.</div>`;
  const slack = a < -500 ? 100 : 30;   // early borders move a century at a time
  if (Math.abs(dStart) <= slack && Math.abs(dEnd) <= slack)
    return `<div class="muted dated">${usual} The map’s dates are rounder because its borders change in steps${a < 0 ? ', a century at a time this far back' : ''}.</div>`;
  // whose land the map shows instead, from the lineage of the same ground
  const top = (tbl, y) => (linGet(tbl, n) || []).filter(([m]) => P.names[m][0] !== P.names[n][0] && spanByName[m][0] <= y && spanByName[m][1] >= y)
    .sort((x, z) => z[1] - x[1])[0]?.[0];
  const go = (m, y) => { const nm = P.names[m][0];
    const the = /^(the |al-)/i.test(nm) ? '' : /^(kingdom|empire|duchy|grand|county|sultanate|republic|house|caliphate|khanate|principality|emirate|margraviate|electorate|confederation|united|holy|dutch|british|french|spanish|portuguese|ottoman|austrian|russian|mughal|danish|swedish)\b|\b(empire|kingdom|dynasty|sultanate|confederation|republic|khanate|caliphate|union|indies|states|raj|commonwealth|federation)$/i.test(nm) ? 'the ' : '';
    return `${the}<a href="#" data-act="goto:${m}:${y}">${esc(nm)}</a>`; };
  const out = [usual];
  if (dStart > slack) {
    const m = top(LIN.b, a - 1);
    out.push(m != null ? `Before ${ylink(a)} the map gives its land to ${go(m, a - 1)}.` : `The map only shows it from ${ylink(a)}.`);
  } else if (dStart < -slack) out.push(`The map shows this name from ${ylink(a)}, earlier than it is usually dated.`);
  if (dEnd > slack && b < MAX_Y) {
    const m = top(LIN.a, b + 1);
    out.push(`${m != null ? `From ${ylink(b + 1)} the map gives its land to ${go(m, b + 1)}` : `The map stops showing it after ${ylink(b)}`}, though it lasted, at least in name, ${t != null ? 'until ' + ylink(t) : 'to this day'}.`);
  } else if (dEnd < -slack) out.push(`The map keeps the name until ${b >= MAX_Y ? 'today' : ylink(b)} for the state that carried on after ${ylink(t)}.`);
  return `<div class="muted dated">${out.join(' ')}</div>`;
}
function succession(n) {
  const nm = P.names[n][0], [f, t] = spanByName[n], q = P.names[n][2];
  const pre = new Map(), suc = new Map();
  for (const [m, s] of linGet(LIN.b, n) || []) if (P.names[m][0] !== nm) pre.set(m, s);
  for (const [m, s] of linGet(LIN.a, n) || []) if (P.names[m][0] !== nm) suc.set(m, s);
  const ws = q && RUL.s[q];
  const pick = (qq, before) => {
    const c = namesForQ(qq).filter((m) => P.names[m][0] !== nm);
    if (!c.length) return null;
    return c.reduce((a, b) => (before ? Math.abs(spanByName[b][1] - f) < Math.abs(spanByName[a][1] - f) : Math.abs(spanByName[b][0] - t) < Math.abs(spanByName[a][0] - t)) ? b : a);
  };
  if (ws) {
    for (const qq of ws[0]) { const m = pick(qq, true); if (m != null && !pre.has(m) && spanByName[m][0] < f) pre.set(m, 0); }
    for (const qq of ws[1]) { const m = pick(qq, false); if (m != null && !suc.has(m) && spanByName[m][1] > t) suc.set(m, 0); }
  }
  // one entry per name (a realm and its core land share one)
  for (const mp of [pre, suc]) { const seen = new Set(); for (const m of [...mp.keys()]) { const k = P.names[m][0]; if (seen.has(k)) mp.delete(m); else seen.add(k); } }
  const chip = (m, y) => `<button class="chip" data-act="goto:${m}:${y}"><i style="background:${polColor(m)}"></i>${esc(P.names[m][0])} <span class="cy">${esc(isPeople(m) ? onMapsText(m, true) : span(spanByName[m][0], spanByName[m][1]))}</span></button>`;
  const clampTo = (m, y) => Math.max(spanByName[m][0], Math.min(spanByName[m][1], y));
  let h = '';
  const pl = isPeople(n), lb = pl ? 'Earlier maps show here' : 'Preceded by', la = pl ? 'Later maps show here' : 'Succeeded by';
  if (pre.size) h += `<div class="succ"><span class="lbl">${lb}</span>${[...pre.keys()].slice(0, 6).map((m) => chip(m, clampTo(m, f - 1))).join('')}</div>`;
  if (suc.size && t < MAX_Y) h += `<div class="succ"><span class="lbl">${la}</span>${[...suc.keys()].slice(0, 6).map((m) => chip(m, clampTo(m, t + 1))).join('')}</div>`;
  return h;
}
// A long list shows a window around "now" until the reader asks for all of it.
function windowed(key, list, nowIdx, render, label, size = 8) {
  const open = S.sel.open?.[key];
  if (open || list.length <= size + 2) return list.map(render).join('');
  const c = Math.max(0, nowIdx < 0 ? 0 : nowIdx);
  let a = Math.max(0, c - Math.floor(size / 2)); const b = Math.min(list.length, a + size); a = Math.max(0, b - size);
  return (a > 0 ? `<button class="more up" data-act="open:${key}">${a} earlier ›</button>` : '') + list.slice(a, b).map((x, i) => render(x, a + i)).join('')
    + (b < list.length ? `<button class="more" data-act="open:${key}">${list.length - b} later — ${label} ›</button>` : '');
}
function politySections(n, y) {
  const ready = stateData();
  const q = P.names[n][2], nm = P.names[n][0];
  let top = '', rest = '';
  if (!ready) return { top: `<div class="empty">Loading rulers and history…</div>`, rest: '' };
  if (RUL.missing || LIN.missing) rest += `<div class="empty">Rulers and history couldn’t be loaded. Check the connection and open this again in a moment.</div>`;
  const rulers = rulersOf(n), wars = lifeWars(n);
  if (!isPeople(n)) top += lifeline(n, rulers, wars, y);
  top += succession(n);
  if (rulers.length) {
    const now = rulers.findIndex(([r]) => r[2] <= y && r[3] >= y), near = now >= 0 ? now : rulers.findIndex(([r]) => r[2] > y);
    rest += `<div class="sec">Rulers <span class="cnt">${rulers.length}</span></div>` + windowed('rulers', rulers, near < 0 ? rulers.length - 1 : near,
      ([r, i], j) => itemHTML({ act: `ruler:${q}:${i}`, color: polColor(n), t1: r[0], yr: reignSpan(r), cls: j === now ? 'now' : '' }), `all ${rulers.length} rulers`);
  }
  if (wars.length) {
    const self = new Set([nm]);
    const near = wars.findIndex((w) => E.wars[w][3] >= y);
    rest += `<div class="sec">Wars in its history <span class="cnt">${wars.length}</span></div>` + windowed('wars', wars, near < 0 ? wars.length - 1 : near,
      (w) => warItem(w, Math.max(E.wars[w][2], Math.min(E.wars[w][3], y)), self, E.wars[w][2] <= y && E.wars[w][3] >= y ? 'now' : ''), `all ${wars.length} wars`);
  }
  const lin = linGet(LIN.l, n);
  if (lin && lin.length > 1) {
    const now = lin.findIndex((e) => e[1] <= y && e[2] >= y);
    const capHere = CAPS ? capitalAt(n, Math.max(spanByName[n][0], Math.min(spanByName[n][1], y))) : -1;
    rest += `<div class="sec">This land through time</div><div class="muted note">Everyone who has held the spot at the heart of ${esc(nm)}’s territory, in order. The dates are when each held that spot, so they can differ from a state’s full dates.</div>`
      + windowed('land', lin, now < 0 ? lin.findIndex((e) => e[0] === n) : now, (e, j) => itemHTML({ act: `goto:${e[0]}:${Math.max(e[1], Math.min(e[2], y))}`, color: polColor(e[0]),
        t1: P.names[e[0]][0], t2: e[3] >= 0 && P.names[e[3]][0] !== P.names[e[0]][0] ? 'part of ' + P.names[e[3]][0] : '', yr: isPeople(e[0]) ? onMapsText(e[0], true) : span(e[1], e[2]),
        cls: (P.names[e[0]][0] === nm ? 'self' : '') + (j === now ? ' now' : '') }), 'to the present', 10);
  }
  return { top, rest };
}

/* lifeline gestures: drag to move through the years, tap a war to open it */
$('#sheet-body').addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.life'); if (!el || e.button > 0) return;
  const svg = el.querySelector('svg'), box = svg.getBoundingClientRect();
  const f = +el.dataset.f, t = +el.dataset.t;
  const yAt = (cx) => clampY(fixZero(Math.floor(f + Math.max(0, Math.min(0.9999, (cx - box.left) / box.width)) * (t - f + 1))));
  const x0 = e.clientX, y0 = e.clientY; let moved = false, dead = false;
  try { el.setPointerCapture(e.pointerId); } catch {}
  S.lifeDrag = true;
  const n = +el.dataset.n, cap = $('#sheet-body .life-cap');
  const mv = (ev) => {
    if (dead) return;
    if (!moved) {
      if (Math.abs(ev.clientX - x0) < 5) return;
      moved = true; stopPlay(); S.dragging = true; el.classList.add('drag');
    }
    const y = yAt(ev.clientX);
    if (y !== S.year) { setYear(y); lifeCursor(el, y); if (cap) cap.innerHTML = lifeCaption(n, y); }
  };
  const done = (ev, cancelled) => {
    el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', cancel);
    S.lifeDrag = false; el.classList.remove('drag');
    if (moved) { S.dragging = false; applyYear(true); renderSel(true); return; }
    if (cancelled || dead) return;
    const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('[data-w]');
    if (hit && el.contains(hit)) return doAct('war:' + hit.dataset.w);
    stopPlay(); setYear(yAt(ev.clientX)); applyYear(true); renderSel(true);
  };
  const up = (ev) => done(ev, false), cancel = (ev) => done(ev, true);
  el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', cancel);
});

/* ---- loading panel: tap the loading note to see what's loading ---- */
function renderTasks() {
  const el = $('#loadpanel'); if (!el || el.hidden) return;
  const now = performance.now(), secs = (ms) => (ms < 950 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
  const rows = [...TASKS.values()].sort((a, b) => !!a.end - !!b.end || a.t0 - b.t0);
  const sw = navigator.serviceWorker?.controller ? 'offline helper running' : 'offline helper not running';
  el.querySelector('.lp-list').innerHTML = rows.length ? rows.map((t) => `<div class="lp-row${t.end ? ' done' : ''}${t.stage.startsWith('failed') ? ' bad' : ''}">
      <span class="lp-l">${esc(t.label)}</span>
      <span class="lp-s">${esc(t.stage)}${t.bytes ? ` · ${fmtBytes(t.bytes)}` : ''} · ${secs((t.end || now) - t.t0)}</span></div>`).join('')
    : '<div class="lp-row done"><span class="lp-l">Everything is loaded.</span></div>';
  el.querySelector('.lp-foot').textContent = `${navigator.onLine ? 'Online' : 'Offline'} · ${sw}${DIAG.length ? ` · ${DIAG.length} problem${DIAG.length === 1 ? '' : 's'} noted (ⓘ → Something not working?)` : ''}`;
}
let lpTimer = null;
function openLoadPanel() {
  const el = $('#loadpanel'); el.hidden = false; renderTasks();
  clearInterval(lpTimer); lpTimer = setInterval(() => (el.hidden ? clearInterval(lpTimer) : renderTasks()), 250);
}
$('#loading').addEventListener('click', () => (loadingRetry ? loadingRetry() : openLoadPanel()));
$('#loadpanel').addEventListener('click', () => { $('#loadpanel').hidden = true; });

/* ---- map errors: log them, and if the map can't read blob shapes, switch to direct data ---- */
map.on('error', (e) => {
  const id = e.sourceId || '';
  diag('map error' + (id ? ` [${id}]` : '') + ': ' + (e.error?.message || e.error || 'unknown'));
  const m = /^b(\d+)$/.exec(id);
  if (m && !blobBroken && blobUrls[+m[1]]) {
    blobBroken = true; MAX_LOADED = 3;
    diag('switching to direct data');
    for (const c of Object.keys(blobUrls).map(Number)) unloadChunk(c);
    applyYear(true);
  }
});
async function diagReport() {
  const L = [`Orbis report ${new Date().toISOString()}`, navigator.userAgent,
    `home screen app: ${!!(matchMedia('(display-mode: standalone)').matches || navigator.standalone)}  online: ${navigator.onLine}`];
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    L.push(`offline worker: ${reg ? ['active', 'waiting', 'installing'].map((k) => k + '=' + (reg[k]?.state || '-')).join(' ') : 'not registered'}; controlling page: ${!!navigator.serviceWorker?.controller}`);
  } catch (e) { L.push('offline worker: ' + e); }
  try { const e = await navigator.storage?.estimate?.(); if (e) L.push(`storage: ${fmtBytes(e.usage || 0)} of ${fmtBytes(e.quota || 0)}`); } catch {}
  L.push(`blob hand-over: ${await Promise.race([blobOK, new Promise((r) => setTimeout(() => r('pending'), 200))])}${blobBroken ? ' (failed in use)' : ''}`);
  L.push(`decoder: ${decoderBroken ? 'failed, decoding on page' : decoder ? 'running' : 'not started'}`);
  L.push(`year ${S.year}, era ${S.chunk}; eras: ${Object.entries(chunkReady).map(([c, p]) => c + (p.done ? '✓' : '…')).join(' ') || 'none'}`);
  try { L.push(`shapes drawn now: ${map.getLayer('fill' + S.chunk) ? map.queryRenderedFeatures({ layers: ['fill' + S.chunk] }).length + ' (' + map.getLayoutProperty('fill' + S.chunk, 'visibility') + ')' : 'no layer'}`); } catch (e) { L.push('shapes: ' + e); }
  L.push('— log —', ...(DIAG.length ? DIAG : ['(nothing went wrong that the app noticed)']));
  return L.join('\n');
}
$('#diag-copy').onclick = async () => {
  const t = await diagReport(), box = $('#diag');
  box.textContent = t; box.hidden = false;
  try { await navigator.clipboard.writeText(t); $('#diag-st').textContent = 'Copied — paste it into a message.'; }
  catch { $('#diag-st').textContent = 'Select the text below and copy it.'; }
};

// The Chandler city at (or right next to) a capital, preferring one with the same name.
function cityNear(lon, lat, name) {
  if (!CITIES) return -1;
  const nm = norm(name || ''); let best = -1, bd = 1e9;
  CITIES.forEach((c, i) => {
    const d = Math.hypot((c[1] - lon) * Math.cos((lat * Math.PI) / 180), c[2] - lat);
    const same = nm && (norm(c[0]) === nm || norm(c[0]).startsWith(nm) || nm.startsWith(norm(c[0])));
    const score = same ? d * 0.25 : d;
    if (d < (same ? 0.6 : 0.2) && score < bd) { bd = score; best = i; }
  });
  return best;
}

/* ---- capitals on the map ---- */
function addCapitalLayers() {
  map.addSource('capitals', { type: 'geojson', data: FC([]) });
  const v = S.layers.capitals ? 'visible' : 'none';
  // capitals are stars, drawn once into the map's sprite (crisp at any zoom)
  const star = (fill, stroke, px = 44) => {
    const c = document.createElement('canvas'); c.width = c.height = px; const g = c.getContext('2d');
    const cx = px / 2, cy = px / 2 + px * 0.03, R1 = px * 0.44, R2 = R1 * 0.45;
    g.beginPath();
    for (let k = 0; k < 10; k++) { const r = k % 2 ? R2 : R1, t = -Math.PI / 2 + (k * Math.PI) / 5; g[k ? 'lineTo' : 'moveTo'](cx + r * Math.cos(t), cy + r * Math.sin(t)); }
    g.closePath(); g.lineJoin = 'round'; g.lineWidth = px * 0.09; g.strokeStyle = stroke; g.stroke(); g.fillStyle = fill; g.fill();
    return g.getImageData(0, 0, px, px);
  };
  if (!map.hasImage('cap-star')) map.addImage('cap-star', star('#ffffff', '#11171a'), { pixelRatio: 2 });
  if (!map.hasImage('cap-star-sel')) map.addImage('cap-star-sel', star('#ffd166', '#11171a'), { pixelRatio: 2 });
  map.addLayer({ id: 'cap-dot', type: 'symbol', source: 'capitals', minzoom: 1.6, layout: { visibility: v, 'icon-image': 'cap-star',
    'icon-size': ['interpolate', ['linear'], ['zoom'], 1.6, 0.42, 5, 0.75], 'icon-allow-overlap': true, 'icon-ignore-placement': true } }, 'kev-glow');
  map.addLayer({ id: 'cap-sel', type: 'symbol', source: 'capitals', layout: { visibility: v, 'icon-image': 'cap-star-sel',
    'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.6, 5, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true }, filter: ['==', ['get', 's'], ''] }, 'kev-glow');
  map.addLayer({ id: 'cap-lbl', type: 'symbol', source: 'capitals', minzoom: 3.6, layout: { visibility: v, 'text-field': ['get', 'nm'], 'text-font': ['Open Sans Semibold'],
    'text-size': 11.5, 'text-offset': [0, 0.8], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 8 },
    paint: { 'text-color': '#fff', 'text-halo-color': 'rgba(10,14,18,.9)', 'text-halo-width': 1.3 } }, 'kev-lbl');
  loadCapitals();
}
function loadCapitals() {
  trackLoad('Capitals', fetchTries('data/capitals.json')).then((d) => {
    CAPS = d.c; capsByQ = new Map(); capsByN = new Map();
    CAPS.forEach((c, i) => {
      let a = capsByQ.get(c[5]); if (!a) capsByQ.set(c[5], (a = [])); a.push(i);
      if (c[7] != null) { let b = capsByN.get(c[7]); if (!b) capsByN.set(c[7], (b = [])); b.push(i); }
    });
    map.getSource('capitals').setData(FC(CAPS.map((c, i) => pt([c[1], c[2]], { i, f: c[3], t: c[4], s: c[5], n: c[7] ?? -1, nm: c[0] }))));
    refreshCapitals();
    if (S.sel?.type === 'polity') renderSel(true);
    tryOpen();
  }).catch(() => {});
}
function refreshCapitals() {
  if (!map.getLayer('cap-dot')) return;
  const y = S.year, inYear = ['all', ['<=', ['get', 'f'], y], ['>=', ['get', 't'], y]];
  map.setFilter('cap-dot', inYear);
  map.setFilter('cap-lbl', inYear);
  // the selected polity's own capital(s): by polity when the data names one, else by Wikidata id
  const sn = S.sel?.type === 'polity' ? S.sel.n : S.sel?.type === 'ruler' ? S.sel.n : S.sel?.type === 'cap' && CAPS ? CAPS[S.sel.id][7] ?? null : null;
  const q = S.sel?.type === 'polity' ? P.names[S.sel.n][2] || '' : S.sel?.type === 'cap' && CAPS ? CAPS[S.sel.id][5] : S.sel?.type === 'ruler' ? S.sel.q : '';
  const ns = sn != null && P ? twins(sn) : [];
  map.setFilter('cap-sel', ['all', inYear, ['any', ['in', ['get', 'n'], ['literal', ns.length ? ns : [-2]]], ['all', ['==', ['get', 'n'], -1], ['==', ['get', 's'], q || '—']]]]);
}

/* ---- Roman roads ---- */
let roadsAt = 0, roadsState = null; // null | 'loading' | 'ok' | 'missing'
const ROAD_Y = [-320, 1500];
function roadsWanted() { return S.layers.roads && S.year >= ROAD_Y[0] && S.year <= ROAD_Y[1]; }
function ensureRoads() {
  if (!roadsWanted() || (roadsState && !(roadsState === 'missing' && performance.now() - roadsAt > 30000))) return;
  roadsState = 'loading';
  trackLoad('Roman roads', fetchJSON('data/roads/roads.json')).then((d) => {
    roadsState = 'ok';
    map.addSource('roads', { type: 'geojson', data: d, tolerance: 0.6 });
    const base = { type: 'line', source: 'roads', layout: { 'line-cap': 'round', 'line-join': 'round' } };
    map.addLayer({ ...base, id: 'road-sec', minzoom: 3.2, filter: ['==', ['get', 't'], 2], paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 3.2, 0.5, 7, 1.6], 'line-opacity': 0.6 } }, 'z-line');
    map.addLayer({ ...base, id: 'road-main', filter: ['==', ['get', 't'], 1], paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 4, 1.3, 7, 2.6], 'line-opacity': 0.85 } }, 'z-line');
    styleRoads(); refreshRoads();
  }).catch(() => { roadsState = 'missing'; roadsAt = performance.now(); });
}
function styleRoads() {
  if (!map.getLayer('road-main')) return;
  const col = S.layers.base === 'plain' ? '#3b2413' : '#ffe2a8';
  for (const id of ['road-main', 'road-sec']) map.setPaintProperty(id, 'line-color', col);
}
function refreshRoads() {
  ensureRoads();
  if (!map.getLayer('road-main')) return;
  const y = S.year, vis = roadsWanted() ? 'visible' : 'none';
  const inYear = ['all', ['<=', ['get', 'y'], y], ['>=', ['+', ['get', 'e'], 150], y]];
  for (const [id, t] of [['road-main', 1], ['road-sec', 2]]) {
    map.setLayoutProperty(id, 'visibility', vis);
    if (vis === 'visible') map.setFilter(id, ['all', ['==', ['get', 't'], t], inYear]);
  }
}

/* ---- population density (HYDE) ---- */
let popMeta = null, popFrames = [null, null];
const loadPop = lazy('data/hyde/meta.json');
function refreshPop() {
  const want = S.layers.pop;
  if (!want) { for (const id of ['pop-a', 'pop-b']) map.getLayer(id) && map.setLayoutProperty(id, 'visibility', 'none'); return; }
  if (!popMeta) { loadPop().then((m) => { if (m && m.years?.length) { popMeta = m; refreshPop(); } else toast('Population data isn’t available yet.'); }); return; }
  const ys = popMeta.years, y = S.year;
  let i = ys.length - 1; while (i > 0 && ys[i] > y) i--;
  const a = ys[i], b = ys[Math.min(ys.length - 1, i + 1)];
  const w = y <= a || a === b ? 0 : Math.min(1, (y - a) / (b - a));
  const [W, Sth, Ea, N] = popMeta.bounds, coords = [[W, N], [Ea, N], [Ea, Sth], [W, Sth]];
  const vis = y < ys[0] - 200 ? 'none' : 'visible';
  [[a, 'pop-a', 1 - w], [b, 'pop-b', w]].forEach(([yr, id, op], k) => {
    const url = `data/hyde/pop_${yr}.webp`;
    if (!map.getSource(id)) {
      map.addSource(id, { type: 'image', url, coordinates: coords });
      map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, 'z-water');
    } else if (popFrames[k] !== yr) map.getSource(id).updateImage({ url, coordinates: coords });
    popFrames[k] = yr;
    map.setLayoutProperty(id, 'visibility', vis);
    map.setPaintProperty(id, 'raster-opacity', 0.9 * op);
  });
}

/* ---------------- random moment ---------------- */
function pickWeighted(n, w) {
  let tot = 0; const ws = new Float64Array(n);
  for (let i = 0; i < n; i++) { ws[i] = Math.max(0, w(i)); tot += ws[i]; }
  let r = Math.random() * tot;
  for (let i = 0; i < n; i++) { r -= ws[i]; if (r <= 0) return i; }
  return n - 1;
}
// A random pick should say plainly what it found: the map frames the subject (a battle up close,
// a war's whole theatre, a state's full extent), the sheet stays tucked down so the map shows,
// a card at the top names it, and a ring pulses where it is.
let camLock = 0;
const unwrapLon = (lon, ref) => lon - 360 * Math.round((lon - ref) / 360);
function boundsOf(boxes) {
  const ref = boxes[0][0];
  let w = 1e9, s = 90, e = -1e9, n = -90;
  for (const [lon, lat, dlon = 0, dlat = 0] of boxes) {
    const x = unwrapLon(lon, ref);
    w = Math.min(w, x - dlon); e = Math.max(e, x + dlon);
    s = Math.max(-85, Math.min(s, lat - dlat)); n = Math.min(85, Math.max(n, lat + dlat));
  }
  return [[w, s], [e, n]];
}
// a box around a polity's label point, sized from its area
function areaBox(lon, lat, km2) {
  const half = Math.sqrt(Math.max(km2, 2000)) * 0.62;
  const dlat = Math.min(35, half / 111), dlon = Math.min(80, half / (111 * Math.max(0.2, Math.cos(lat * Math.PI / 180))));
  return [lon, lat, dlon, dlat];
}
function frame(bounds, maxZoom, focus) {
  camLock = Date.now() + 2600;
  const peekShows = sheetEl.hidden || sideMode.matches ? 0 : sheetH() - peekOffset();
  const pad = { top: Math.min(120, innerHeight * 0.2), bottom: Math.min(peekShows, innerHeight * 0.5) + 150, left: 30 + (sideMode.matches ? $('#sheetwrap').offsetLeft + $('#sheetwrap').offsetWidth : 0), right: 66 };
  // Measure with no padding (the padding left by an open sheet would be added on top),
  // then fly there while easing that padding away.
  const zero = { top: 0, bottom: 0, left: 0, right: 0 }, was = map.getPadding();
  map.jumpTo({ padding: zero });
  const cam = map.cameraForBounds(bounds, { padding: pad, maxZoom });
  map.jumpTo({ padding: was });
  if (!cam) return;
  map.flyTo({ center: cam.center, zoom: Math.min(maxZoom, cam.zoom), padding: zero, speed: 1.4, curve: 1.5, essential: true });
  map.once('moveend', () => { camLock = 0; if (focus) pulseAt(focus); });
}
function pulseAt(p) {
  if (pulseAt.m) pulseAt.m.remove();
  const el = document.createElement('div'); el.className = 'pulse'; el.innerHTML = '<i></i><i></i><i></i>';
  pulseAt.m = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(p).addTo(map);
  const m = pulseAt.m; setTimeout(() => { m.remove(); if (pulseAt.m === m) pulseAt.m = null; }, 4200);
}
function announce(kicker, title, color) {
  const el = $('#reveal');
  el.innerHTML = `<span class="rv-k"><span class="dot" style="background:${color}"></span>${esc(kicker)}</span><b>${esc(title)}</b>`;
  el.hidden = false; document.body.classList.add('revealing'); el.classList.remove('out', 'in'); void el.offsetWidth; el.classList.add('in');
  clearTimeout(announce.t);
  announce.t = setTimeout(() => { el.classList.add('out'); announce.t = setTimeout(() => { el.hidden = true; el.classList.remove('in', 'out'); document.body.classList.remove('revealing'); }, 400); }, 5200);
}
$('#reveal').onclick = () => { $('#reveal').hidden = true; document.body.classList.remove('revealing'); if (!sheetEl.hidden) settle('open'); };
const EV_ARTICLE = { revolution: 'A revolution or coup', disaster: 'A disaster', epidemic: 'An epidemic', exploration: 'A voyage of exploration', event: 'A historic event' };

function randomMoment() {
  stopPlay();
  const roll = Math.random();
  S.peekNext = true; setTimeout(() => { S.peekNext = false; });
  if (E && roll < 0.5 && E.wars.length) {
    // a war with something to show, favouring well-documented ones
    const i = pickWeighted(E.wars.length, (k) => { const w = E.wars[k]; return w.series || (w[5] == null && w[7].length < 2) ? 0 : Math.sqrt(w[4] + 1); });
    const W = E.wars[i];
    // a year with fighting in it if there is one
    const by = warBattlesYear.get(i), ys = by ? [...by.keys()].filter((y) => y >= W[2] && y <= W[3]) : [];
    const y = ys.length ? ys[Math.floor(Math.random() * ys.length)] : fixZero(W[2] + Math.floor(Math.random() * (W[3] - W[2] + 1)));
    setYear(y); applyYear(true);
    select({ type: 'war', id: i });
    const locs = W[7].map((a) => locate(a, y)).filter((l) => l && l.p);
    const hub = warHub(i, y, locs) || (locs[0] && locs[0].p);
    if (hub) {
      const near = [...locs.map((l) => l.p), ...((by && by.get(y)) || []).map((b) => [E.battles[b][3], E.battles[b][4]])]
        .filter((p) => kmBetween(p, hub) < 3500);
      frame(boundsOf([[hub[0], hub[1], 3, 2.2], ...near.map((p) => [p[0], p[1], 1.2, 0.9])]), 4.6, hub);
    }
    return announce(W[3] > W[2] || W[9] ? `A war, ${warSpan(W)}, seen in ${yStr(y)}` : `A war, ${yStr(y)}`, W[1], COL.war);
  }
  if (E && roll < 0.66 && (E.events || []).length) {
    const i = pickWeighted(E.events.length, (k) => Math.sqrt(E.events[k][6] + 1)), ev = E.events[i];
    setYear(ev[2]); applyYear(true);
    select({ type: 'event', id: i });
    frame(boundsOf([[ev[4], ev[5], 6, 4.5]]), 4.4, [ev[4], ev[5]]);
    const [, kc] = EV_KIND[ev[8]] || EV_KIND.event;
    return announce(`${EV_ARTICLE[ev[8]] || EV_ARTICLE.event}, ${ev[3] > ev[2] ? span(ev[2], ev[3]) : yStr(ev[2])}`, ev[1], kc);
  }
  if (E && roll < 0.82 && E.battles.length) {
    const i = pickWeighted(E.battles.length, (k) => Math.sqrt(E.battles[k][6] + 1)), B = E.battles[i];
    setYear(B[2], { month: B[8] || 0, force: true }); renderYearLabel(S.year); applyYear(true);
    select({ type: 'battle', id: i });
    frame(boundsOf([[B[3], B[4], 5, 3.8]]), 4.6, [B[3], B[4]]);
    const war = B[5] != null && B[5] >= 0 ? E.wars[B[5]] : null;
    const the = (t) => (/^(the |world war)/i.test(t) ? t : 'the ' + t);
    return announce(war ? `A battle of ${the(war[1])}, ${yStr(B[2])}` : `A battle, ${yStr(B[2])}`, B[1], COL.battle);
  }
  // a polity at a random point in its history, favouring bigger and longer-lived ones
  const i = pickWeighted(P.rows.length, (k) => { const r = P.rows[k]; return r[3] <= 1 && r[5] != null && !isPeople(r[0]) ? Math.log10(r[7] + 10) * Math.sqrt(r[2] - r[1] + 1) : 0; });
  const r = P.rows[i]; setYear(r[1] + Math.floor(Math.random() * (r[2] - r[1] + 1))); applyYear(true);
  select({ type: 'polity', n: r[0], row: i });
  const rows = polityRowsNow(r[0]).filter((k) => P.rows[k][5] != null);
  const boxes = (rows.length ? rows : [i]).map((k) => areaBox(P.rows[k][5], P.rows[k][6], P.rows[k][7]));
  // centre on the biggest piece and leave out far-flung colonies that would shrink it to a dot
  const big = (rows.length ? rows : [i]).sort((a, b) => P.rows[b][7] - P.rows[a][7])[0], c = [P.rows[big][5], P.rows[big][6]];
  frame(boundsOf(boxes.filter((b) => kmBetween([b[0], b[1]], c) < 4000)), 5, c);
  announce(`${r[3] === 1 ? 'An empire' : 'A state'} in ${yStr(S.year)}`, P.names[r[0]][0], PALETTE[r[4]]);
}
$('#btn-random').onclick = randomMoment;

/* ---------------- about ---------------- */
$('#btn-about').onclick = () => { openModal('about'); $('#about .card').scrollTop = 0; renderOffline(); renderDownloads(); };

/* ---------------- downloads & offline ---------------- */
const fmtBytes = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(b >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
let dlManifest = null;
function renderDownloads() {
  const el = $('#dl');
  if (!dlManifest) {
    el.innerHTML = `<div class="sec">Download the data</div><p class="muted">Loading the list…</p>`;
    fetchJSON('downloads/manifest.json').then((m) => { dlManifest = m; renderDownloads(); })
      .catch(() => { el.querySelector('p').textContent = 'The download files are built with each update of the site; they aren’t available here yet.'; });
  } else {
    const m = dlManifest, groups = {};
    for (const f of m.files) (groups[f.group] ||= []).push(f);
    el.innerHTML = `<div class="sec">Download the data</div>
      <p class="muted">Everything on the map as tables (CSV) and shapes (GeoJSON), with Wikidata ids so it joins up with other data. Built ${esc(m.built)}. Please credit the sources listed with each file.</p>
      <a class="dl-all" href="downloads/${m.all.file}" download>All of it, one zip <span>${fmtBytes(m.all.bytes)}</span></a>
      <a class="dl-readme" href="downloads/${m.readme}" target="_blank" rel="noopener">What every column means (README) ›</a>`
      + Object.entries(groups).map(([g, fs]) => `<div class="dl-g">${esc(g)}</div>` + fs.map((f) =>
        `<a class="dl-f" href="downloads/${f.file}" download><span class="t1">${esc(f.title)}</span><span class="lead"></span><span class="yr">${fmtBytes(f.bytes)} · ${esc(f.format.replace(' (zipped)', ' zip'))}</span><span class="t2">${f.rows.toLocaleString()} ${f.format.startsWith('GeoJSON') ? 'shapes' : 'rows'} — ${esc(f.licence.split(' — ')[0])}</span></a>`).join('')).join('');
  }
}
/* Use Orbis offline: save the app, every era's data and optionally the imagery on the device. */
const OFF_KEY = 'orbis-offline';
const offPrefs = () => { try { return JSON.parse(localStorage.getItem(OFF_KEY)) || null; } catch { return null; } };
const swAsk = async (msg, onProgress, timeout = 8000) => {
  const reg = await Promise.race([navigator.serviceWorker?.ready, new Promise((r) => setTimeout(r, timeout))]);
  if (!reg?.active) return null;
  return new Promise((res) => {
    const ch = new MessageChannel();
    // the helper can be stopped by the browser half way: don't wait on it for ever
    let quiet = null;
    const wait = () => { clearTimeout(quiet); quiet = setTimeout(() => res(msg.type === 'status' ? null : { stalled: true }), msg.type === 'status' ? 15000 : 60000); };
    wait();
    ch.port1.onmessage = (e) => { wait(); if (msg.type === 'status' || e.data.finished) clearTimeout(quiet); if (msg.type === 'status' || e.data.finished) res(e.data); else onProgress?.(e.data); };
    reg.active.postMessage(msg, [ch.port2]);
  });
};
async function renderOffline() {
  const el = $('#offline'); if (!el) return;
  const p = offPrefs(), img = new Set(p?.imagery || []);
  el.innerHTML = `<div class="sec">Use Orbis offline</div>
    <p class="muted" id="off-status">Checking what’s saved on this device…</p>
    <label class="off-opt"><input type="checkbox" checked disabled> The atlas: every era’s borders, wars, rulers, places and roads <span>6 MB</span></label>
    <label class="off-opt"><input type="checkbox" data-img="sat"${img.has('sat') ? ' checked' : ''}> Satellite map <span>14 MB</span></label>
    <label class="off-opt"><input type="checkbox" data-img="relief"${img.has('relief') ? ' checked' : ''}> Relief map <span>16 MB</span></label>
    <label class="off-opt" id="off-sum-row" hidden><input type="checkbox" data-sum${p?.summaries ? ' checked' : ''}> Wikipedia summaries for every state, war, battle, ruler and capital <span id="off-sum-size"></span></label>
    <div class="off-bar" hidden><i></i></div>
    <div class="acts left"><button id="off-save" class="pri">${p ? 'Update offline copy' : 'Save for offline use'}</button>${p ? '<button id="off-remove">Remove</button>' : ''}</div>
    <p class="muted small">Without the summaries, Wikipedia needs a connection; ones you’ve opened stay readable. ${/iPhone|iPad/.test(navigator.userAgent) ? 'On iPhone, save from the Home Screen app: it keeps its own storage, separate from Safari.' : ''}</p>`;
  const st = $('#off-status'), btn = $('#off-save'), bar = el.querySelector('.off-bar'), fill = bar.querySelector('i');
  if (!('serviceWorker' in navigator) || !('caches' in window)) { st.textContent = 'This browser can’t keep websites offline.'; btn.disabled = true; return; }
  fetchJSON('summaries/meta.json').then((m) => {
    if (!m?.count) return;
    $('#off-sum-row').hidden = false;
    $('#off-sum-size').textContent = fmtBytes(m.bytes * 0.4);   // sent compressed
    $('#off-sum-row').title = `${m.count.toLocaleString()} summaries`;
  }).catch(() => {});
  const status = await swAsk({ type: 'status' });
  let used = ''; try { const e = await navigator.storage?.estimate?.(); if (e?.usage) used = ` · ${fmtBytes(e.usage)} on this device`; } catch {}
  if (!status) st.textContent = 'Offline storage is getting ready. Reload the page if this doesn’t change.';
  else if (status.core === 0) st.innerHTML = `<b>Saved for offline use</b>${p?.at ? ` on ${esc(new Date(p.at).toLocaleDateString())}` : ''}${status.sat === 0 ? ', with the satellite map' : ''}${status.relief === 0 ? (status.sat === 0 ? ' and' : ', with') + ' the relief map' : ''}${p?.summaries && status.summaries === 0 ? ', and Wikipedia summaries' : ''}${used}.`;
  else st.textContent = p ? `Some files are missing (the site was updated). Update to save them${used}.` : `Not saved yet${used}.`;
  btn.onclick = async () => {
    const imagery = [...el.querySelectorAll('[data-img]:checked')].map((x) => x.dataset.img);
    const summaries = !!el.querySelector('[data-sum]:checked');
    btn.disabled = true; bar.hidden = false; fill.style.width = '2%'; st.textContent = 'Saving…';
    try { await navigator.storage?.persist?.(); } catch {}
    const r = await swAsk({ type: 'warm', imagery, summaries }, (d) => { fill.style.width = `${Math.max(2, (d.done / d.total) * 100)}%`; st.textContent = `Saving… ${d.done} of ${d.total} files`; });
    btn.disabled = false; bar.hidden = true;
    if (!r) { st.textContent = 'Offline storage isn’t ready yet. Reload the page and try again.'; return; }
    localStorage.setItem(OFF_KEY, JSON.stringify({ at: Date.now(), imagery, summaries }));
    if (r.stalled) { st.textContent = 'Saving stopped part way. What’s saved is kept; press the button again to carry on.'; return; }
    if (r.failed) { st.textContent = `${r.total - r.failed} of ${r.total} files saved. Try again on a better connection for the rest.`; return; }
    toast('Orbis is saved for offline use');
    renderOffline();
  };
  const rm = $('#off-remove');
  if (rm) rm.onclick = async () => {
    localStorage.removeItem(OFF_KEY);
    await caches.delete('orbis-tiles');
    const d = await caches.open('orbis-data'); for (const k of await d.keys()) if (k.url.includes('/summaries/')) await d.delete(k);
    st.textContent = 'Removed. The parts you use will still load faster next time.';
    renderOffline();
  };
}
$('#about-close').onclick = $('#about-x').onclick = () => closeModal('about');

/* ---------------- search ---------------- */
// Every word typed must start a word of the name, in any order: "battle hastings" finds the
// Battle of Hastings, "world war 2" World War II. The better known and the bigger come first.
const ROMAN = Object.fromEntries('i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx'.split(' ').map((r, i) => [r, String(i + 1)]));
const SMALL = new Set(['the', 'of', 'and', 'in', 'at', 'a', 'de', 'la', 'le']);
let searchIndex = null, searchKey = '', searchMax = 50;
const searchState = () => [E, CITIES, ANC, RUL && !RUL.missing, CAPS].map(Boolean).join();
function buildSearch() {
  const items = [];
  const add = (k, act, label, yr, what, w) => {
    const n = norm(label), extra = n.split(' ').filter((t) => ROMAN[t]).map((t) => ROMAN[t]).join(' ');
    items.push({ k, act, label, yr, what, w, n, s: ` ${n}${extra ? ' ' + extra : ''} ` });
  };
  // one line per name (a realm and its core land share one), opening the biggest
  const area = new Map(); P.rows.forEach((r) => { if (r[3] !== 2) area.set(r[0], Math.max(area.get(r[0]) || 0, r[7] || 0)); });
  for (const [label, ns0] of byDisplay) {
    const ns = ns0.filter((n) => area.has(n)); if (!ns.length) continue;
    const n = ns.reduce((a, b) => (area.get(b) > area.get(a) ? b : a)), pl = isPeople(n);
    add('p', 'name:' + n, label, pl ? onMapsText(n, true) : span(Math.min(...ns.map((m) => spanByName[m][0])), Math.max(...ns.map((m) => spanByName[m][1]))),
      pl ? 'People or region' : ns.some((m) => P.rows[firstRow[m]][3] === 1) ? 'Empire' : 'State', (pl ? 0.2 : 0.8) + 2.4 * (Math.log10(area.get(n) + 10) / 7.5));
  }
  const rel = new Map(); P.rows.forEach((r, i) => { if (r[3] === 2) { const e = rel.get(r[0]); if (e) { e[1] = Math.min(e[1], r[1]); e[2] = Math.max(e[2], r[2]); } else rel.set(r[0], [i, r[1], r[2]]); } });
  for (const [n, [i, f, t]] of rel) add('l', 'rel:' + i, P.names[n][0], span(f, t), 'Alliance or union', 0.6);
  const fame = (sl) => Math.min(2.6, sl / 45);
  if (E) {
    E.wars.forEach((w, i) => { if (w[2] <= MAX_Y && w[3] >= MIN_Y) add('w', 'war:' + i, w[1], warSpan(w), w.series ? 'Series of wars' : 'War', 0.6 + fame(w[4])); });
    E.battles.forEach((b, i) => add('b', 'battle:' + i, b[1], yStr(b[2]), b[5] >= 0 ? 'Battle, ' + E.wars[b[5]][1] : 'Battle', 0.2 + fame(b[6])));
    E.treaties.forEach((t, i) => add('t', 'treaty:' + i, t[1], yStr(t[2]), 'Treaty', 0.2 + fame(t[5])));
    E.events.forEach((e, i) => add('e', 'event:' + i, e[1], span(e[2], e[3]), (EV_KIND[e[8]] || EV_KIND.event)[0], 0.4 + fame(e[6])));
  }
  if (CITIES) CITIES.forEach((c, i) => { const ps = c[3].filter((_, j) => j % 2); add('c', 'city:' + i, c[0], '', 'City', 0.4 + Math.log10(Math.max(...ps, 10)) / 5); });
  if (ANC) ANC.forEach((a, i) => a[6] < 2 && add('a', 'anc:' + i, a[0], span(a[3], a[4]), 'Ancient ' + (PTYPE[a[5]] || 'place').toLowerCase(), 0.1));
  // someone who ruled several states at once appears once
  const reigns = new Set(), size = (q) => Math.max(0, ...namesForQ(q).map((n) => area.get(n) || 0));
  if (RUL) for (const [q, list, w] of Object.entries(RUL.p).map((e) => [...e, size(e[0])]).sort((a, b) => b[2] - a[2]).map(([q, l, km]) => [q, l, 0.4 + 0.9 * (Math.log10(km + 10) / 7.5)])) list.forEach((r, i) => !reigns.has(r[1] + r[2]) && reigns.add(r[1] + r[2]) && add('r', `ruler:${q}:${i}`, r[0], reignSpan(r), `Ruler, ${P.names[namesForQ(q)[0]]?.[0] || ''}`, w));
  searchIndex = items; searchKey = searchState();
}
const ICON = { r: ['♔', '#5b6766'], p: ['◉', '#2f4f7f'], w: ['⚔', '#a8322a'], b: ['✦', '#9a6b12'], t: ['✎', '#2d7466'], e: ['★', '#6b4e9a'], c: ['●', '#9a6b12'], a: ['⌂', '#5b6766'], l: ['∞', '#8a6a1c'] };
const typedYear = (q) => { const m = q.match(/^(ad )?(\d{1,4})( ?(ad|ce|bc|bce))?$/); if (!m) return null; const y = /^b/.test(m[4] || '') ? -m[2] : +m[2]; return y && y >= MIN_Y && y <= MAX_Y ? y : null; };
function searchFor(raw) {
  let q = norm(raw).replace(/\b(ww|wwi|wwii|ww1|ww2)\b/, (m) => ({ ww: 'world war', wwi: 'world war 1', ww1: 'world war 1', wwii: 'world war 2', ww2: 'world war 2' })[m])
    .replace(/\bfirst world war\b/, 'world war 1').replace(/\bsecond world war\b/, 'world war 2');
  let ts = q.split(' ').filter(Boolean); if (!ts.length) return [];
  if (ts.some((t) => !SMALL.has(t))) ts = ts.filter((t, i) => !SMALL.has(t) || (i === ts.length - 1 && t.length < 3 && ts.length === 1));
  const res = [], heads = ts.map((t) => ' ' + t);
  for (const it of searchIndex) {
    if (!heads.every((h) => it.s.includes(h))) continue;
    const whole = heads.filter((h) => it.s.includes(h + ' ')).length / heads.length;
    res.push([it, (it.n === q ? 4 : it.n.startsWith(q) ? 0.5 : 0) + whole + it.w]);
  }
  // nothing starts that way: look inside words
  if (!res.length && q.length > 2) for (const it of searchIndex) if (it.n.includes(q)) res.push([it, it.w]);
  return res.sort((a, b) => b[1] - a[1]).map(([it]) => it);
}
const lineOf = (it) => { const [icon, color] = ICON[it.k]; return itemHTML({ act: it.act, icon, color, t1: it.label, t2: it.what, yr: it.yr }); };
function runSearch(raw) {
  if (!searchIndex || searchKey !== searchState()) buildSearch();
  const out = $('#results'), y = typedYear(norm(raw));
  if (!norm(raw)) { out.innerHTML = '<div class="empty">Try “Mongol”, “battle hastings”, “world war 2”, “Cleopatra” or a year, like 1066.</div>'; return; }
  const res = searchFor(raw);
  let h = y ? itemHTML({ act: 'year:' + y, icon: '◷', color: '#1c2629', t1: `Go to ${yStr(y)}`, t2: 'Year' }) : '';
  h += res.slice(0, searchMax).map(lineOf).join('');
  if (res.length > searchMax) h += `<button class="more" data-more>Show more (${(res.length - searchMax).toLocaleString()} left) ›</button>`;
  if (!E && eventsState !== 'ok') h += `<div class="empty">${noEvents()}</div>`;
  out.innerHTML = h || '<div class="empty">No matches. Try fewer letters, or another spelling.</div>';
}
$('#btn-search').onclick = openSearch;
function openSearch() {
  if (!P) return;
  stateData(); loadRulers().then(() => setTimeout(() => { if (!$('#search').hidden && $('#q').value) runSearch($('#q').value); }));
  $('#q').value = ''; searchMax = 50; runSearch('');
  openModal('search', '#q');
}
$('#scancel').onclick = () => closeModal('search');
let sq = null;
$('#q').addEventListener('input', (e) => { clearTimeout(sq); sq = setTimeout(() => { searchMax = 50; runSearch(e.target.value); $('#results').scrollTop = 0; }, 80); });
$('#results').addEventListener('click', (e) => {
  if (e.target.closest('[data-more]')) { searchMax += 150; const st = $('#results').scrollTop; runSearch($('#q').value); $('#results').scrollTop = st; return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act;
  closeModal('search', () => { doAct(act); applyYear(true); });
});
// arrows move through the results, Enter opens the first
$('#search').addEventListener('keydown', (e) => {
  const list = [...$('#results').querySelectorAll('button')], at = list.indexOf(document.activeElement);
  if (e.key === 'Enter' && e.target.id === 'q') { e.preventDefault(); clearTimeout(sq); runSearch($('#q').value); $('#results [data-act]')?.click(); }
  else if (e.key === 'ArrowDown' && list.length) { e.preventDefault(); list[Math.min(list.length - 1, at + 1)].focus(); }
  else if (e.key === 'ArrowUp' && at >= 0) { e.preventDefault(); (at ? list[at - 1] : $('#q')).focus(); }
});

// Keyboard. The arrow keys belong to the timeline, so the map moves with W A S D and + −.
map.keyboard.disable();
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {      // close whatever is on top
    const modal = openModalId();
    if (!$('#menu').hidden) $('#menu').hidden = true;
    else if (!$('#loadpanel').hidden) $('#loadpanel').hidden = true;
    else if (modal) closeModal(modal);
    else if (!$('#layers').hidden) { showLayers(false); $('#btn-layers').focus(); }
    else if (S.sel) closeSheet();
    else return;
    e.preventDefault(); return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || openModalId() || !$('#menu').hidden) return;
  if (e.target.closest?.('input:not([type=checkbox]), textarea, select')) return;
  const step = e.shiftKey ? 10 : 1, on = e.target.closest?.('button, a, input');
  const pan = { w: [0, -120], a: [-120, 0], s: [0, 120], d: [120, 0] }[e.key.toLowerCase()];
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const d = e.key === 'ArrowLeft' ? -1 : 1; stopPlay(); const y = S.year + d * step; setYear(S.year < 0 !== y < 0 || y === 0 ? (d > 0 ? Math.max(1, y) : Math.min(-1, y)) : y, { dir: d }); }
  else if (e.key === 'PageUp' || e.key === 'PageDown') { if (sheetEl.contains(e.target)) return; stopPlay(); const d = e.key === 'PageUp' ? -1 : 1; setYear(S.year + d * 100, { dir: d }); }
  else if (e.target.id === 'track' && (e.key === 'Home' || e.key === 'End')) setYear(e.key === 'Home' ? MIN_Y : MAX_Y);
  else if (e.key === ' ') { if (on) return; S.playing ? stopPlay() : startPlay(); }     // on a button, Space presses it
  else if (e.key === 'r') randomMoment();
  else if (e.key === '/') openSearch();
  else if (e.key === 'g') openYearBox();
  else if (e.key === '+' || e.key === '=') map.zoomIn();
  else if (e.key === '-') map.zoomOut();
  else if (pan) map.panBy(pan);
  else return;
  e.preventDefault();
});

// keep the attribution clear of the bottom panel
function layoutVars() {
  const tl = $('#timeline').offsetHeight, vis = sheetVisible();
  document.documentElement.style.setProperty('--panel-h', tl + vis + 'px');
  document.documentElement.style.setProperty('--tl-h', tl + 'px');
  // Not enough room above the timeline and sheet (sheet open on a small phone): tuck the rail away.
  rail.classList.toggle('cramped', innerHeight - tl - vis < (sideMode.matches ? 270 : 330));
}
new ResizeObserver(layoutVars).observe($('#panel'));
sideMode.addEventListener('change', () => { if (!sheetEl.hidden) { moveSheet(restY(sheetState), false); if (sheetState !== 'closed') padMap(); } layoutVars(); });
new MutationObserver(layoutVars).observe(sheetEl, { attributes: true, attributeFilter: ['class', 'hidden'] });

window.orbis = { map, S, setYear, doAct, selectName, get P() { return P; }, diagReport: () => diagReport(), direct: () => { blobBroken = true; MAX_LOADED = 3; }, warHub: (w, y) => warHub(w, y, []), popText: (s, y) => popText(s, y), popAt: (s, y) => popAt(s, y), polityWars: (n, y) => polityWars({ n }, y), get E() { return E; }, get RUL() { return RUL; }, heldBy: (at, y) => heldBy(at, y)?.map((n) => P.names[n][0]), search: (q) => { runSearch(q); return searchFor(q).map((x) => x.label); }, get CITIES() { return CITIES; } }; // handy for debugging
