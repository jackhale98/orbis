/* Orbis — a fast historical atlas.
   Borders: Cliopatria (Seshat, CC BY 4.0). Events: Wikidata (CC0). Base: Natural Earth. */

const $ = (s) => document.querySelector(s);
const MIN_Y = -3400, MAX_Y = 2024;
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
const fixZero = (y, dir = 1) => (y === 0 ? dir : y);
const clampY = (y) => Math.max(MIN_Y, Math.min(MAX_Y, y));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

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
  layers: Object.assign({ wars: true, battles: true, treaties: true, alliances: true, events: true, empires: true, rivers: true, geo: true, base: 'plain' }, store.get('layers', {})),
  sel: null,           // {type:'polity'|'war'|'battle'|'treaty'|'year', ...}
  hl: [],              // highlighted feature ids in active chunk
  dragging: false,
  yf: 'all',           // filter in the "this year" panel
  playing: false,
};

let P = null;          // polities.json
let E = null;          // events.json (may be null until loaded / if missing)
let eventsState = 'loading'; // 'loading' | 'ok' | 'missing'
let byQid = new Map(); // qid -> [row indices], kind 0/1 only
let spanByName = [];   // name idx -> [from, to]
let chunkRows = [];    // chunk -> [row indices]
const chunkReady = {};

/* ---------------- map ---------------- */
const glyphs = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '') + 'fonts/{fontstack}/{range}.pbf';
const map = new maplibregl.Map({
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
  pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
  fadeDuration: 0,
  dragRotate: false,
  pitchWithRotate: false,
  touchPitch: false,
  attributionControl: { compact: true, customAttribution: 'Borders © <a href="https://github.com/Seshat-Global-History-Databank/cliopatria">Cliopatria/Seshat</a> CC BY 4.0 · Events © <a href="https://www.wikidata.org">Wikidata</a> · <a href="https://www.naturalearthdata.com">Natural Earth</a>' },
});
map.touchZoomRotate.disableRotation();
map.keyboard.disableRotation();

const fetchJSON = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
const topo = (t) => topojson.feature(t, t.objects[Object.keys(t.objects)[0]]);

/* ---------------- boot ---------------- */
const hashYear = parseInt((location.hash.match(/y=(-?\d+)/) || [])[1], 10);
S.year = clampY(fixZero(Number.isFinite(hashYear) ? hashYear : store.get('year', 1500)));

const mapReady = new Promise((r) => map.on('load', r));
const politiesReady = fetchJSON('data/polities.json');
const baseReady = Promise.all(['land', 'lakes', 'rivers', 'geo'].map((n) => fetchJSON(`data/base/${n}.json`)));

(async function boot() {
  buildTicks();
  setThumb(S.year);
  renderYearLabel(S.year);
  [P] = await Promise.all([politiesReady, mapReady]);
  indexPolities();
  addInteractionLayers();
  const ci = chunkOf(S.year);
  await loadChunk(ci);
  baseReady.then(addBase).catch(console.warn);
  applyYear(true);
  $('#splash').classList.add('gone');
  document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  setTimeout(() => $('#splash').remove(), 400);
  idle(() => { loadChunk(ci + 1); loadChunk(ci - 1); });
  fetchJSON('data/events.json').then((e) => { E = e; eventsState = 'ok'; indexEvents(); refreshInteractions(); if (S.sel) renderSel(true); }).catch((e) => {
    console.warn('events unavailable', e); eventsState = 'missing'; updateHappening(); if (S.sel) renderSel(true);
  });
  if (!store.get('hinted', false)) {
    setTimeout(() => { $('#hint').hidden = false; setTimeout(() => ($('#hint').hidden = true), 4500); store.set('hinted', true); }, 1200);
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();

const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 300));

function indexPolities() {
  const R = P.rows;
  spanByName = P.names.map(() => [Infinity, -Infinity]);
  chunkRows = P.chunks.slice(0, -1).map(() => []);
  R.forEach((r, i) => {
    const [n, f, t, k] = r;
    const sp = spanByName[n]; if (f < sp[0]) sp[0] = f; if (t > sp[1]) sp[1] = t;
    if (k !== 2) {
      const q = P.names[n][2];
      if (q) { let a = byQid.get(q); if (!a) byQid.set(q, (a = [])); a.push(i); }
    }
    for (let c = 0; c < chunkRows.length; c++) if (f < P.chunks[c + 1] && t >= P.chunks[c]) chunkRows[c].push(i);
  });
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
  { id: `hl${ci}`, kind: ['!=', ['get', 'k'], 2] },
  { id: `lbe${ci}`, kind: ['==', ['get', 'k'], 1], label: true },
  { id: `lbu${ci}`, kind: ['all', ['==', ['get', 'k'], 0], ['!', ['get', 'm']]], label: true },
  { id: `lbm${ci}`, kind: ['all', ['==', ['get', 'k'], 0], ['get', 'm']], label: true },
];
const ON = ['boolean', ['feature-state', 'on'], false];
const HL = ['boolean', ['feature-state', 'hl'], false];
// Country fills are solid on the plain map and become tints over imagery.
const imageryOn = () => S.layers.base !== 'plain' && !!imgMeta?.[S.layers.base];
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

function loadChunk(ci) {
  if (!P || ci < 0 || ci >= P.chunks.length - 1) return Promise.resolve();
  if (chunkReady[ci]) return chunkReady[ci];
  return (chunkReady[ci] = (async () => {
    const t = await fetchJSON(`data/borders/c${String(ci).padStart(2, '0')}.topo.json`);
    const gj = topo(t);
    const labels = { type: 'FeatureCollection', features: [] };
    for (const i of chunkRows[ci]) {
      const r = P.rows[i];
      if (r[3] === 2 || r[5] == null) continue;
      labels.features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [r[5], r[6]] },
        properties: { i, f: r[1], t: r[2], k: r[3], a: r[7], m: r[8] >= 0, nm: P.names[r[0]][0] } });
    }
    const vis = 'none', y = S.year;
    map.addSource(`b${ci}`, { type: 'geojson', data: gj, promoteId: 'i', tolerance: 0.4 });
    map.addSource(`l${ci}`, { type: 'geojson', data: labels });
    const L = Object.fromEntries(kindLayers(ci).map((l) => [l.id, l.label ? ['all', yf(y), l.kind] : l.kind]));
    const hlOn = ['all', ON, HL];
    map.addLayer({ id: `fill${ci}`, type: 'fill', source: `b${ci}`, filter: L[`fill${ci}`], layout: { visibility: vis },
      paint: { 'fill-color': pal, 'fill-opacity': fillOpacity(S.dimmed), 'fill-antialias': false } }, 'z-fill');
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
    map.addLayer({ id: `lbm${ci}`, type: 'symbol', source: `l${ci}`, filter: L[`lbm${ci}`], minzoom: 3, layout: { visibility: vis,
      'text-field': ['get', 'nm'], 'text-font': ['Open Sans Italic'], 'text-size': lblSize(8, 0.55), 'text-max-width': 7,
      'symbol-sort-key': ['-', 0, ['get', 'a']], 'text-padding': 2 }, paint: { ...halo, 'text-color': '#dfe4ee' } }, 'z-label');
    chunkReady[ci].done = true;
  })().catch((e) => { console.warn(e); delete chunkReady[ci]; }));
}

function restyleFills() {
  const im = imageryOn();
  for (let c = 0; c < P.chunks.length - 1; c++) {
    if (map.getLayer(`fill${c}`)) map.setPaintProperty(`fill${c}`, 'fill-opacity', fillOpacity(S.dimmed));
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
  for (const id of ['land', 'lakes', 'geo-tint']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', im ? 'none' : (id === 'geo-tint' && !S.layers.geo ? 'none' : 'visible'));
  document.querySelectorAll('#basesel button').forEach((b) => b.classList.toggle('on', b.dataset.base === mode));
  S.styleDirty = true; restyleFills();
}
fetchJSON('tiles/meta.json').then((m) => {
  imgMeta = m;
  const seg = $('#basesel');
  for (const b of seg.querySelectorAll('button')) b.hidden = b.dataset.base !== 'plain' && !m[b.dataset.base];
  $('#basewrap').hidden = false;
  mapReady.then(() => baseReady.then(() => setBaseStyle(S.layers.base)));
}).catch(() => {});

function chunkVisible(ci, on) {
  for (const { id } of kindLayers(ci)) {
    if (!map.getLayer(id)) continue;
    let v = on;
    if (id.startsWith('emp')) v = on && S.layers.empires;
    if (id.startsWith('rel')) v = on && catOn('alliances');
    map.setLayoutProperty(id, 'visibility', v ? 'visible' : 'none');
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

/* ---------------- year application (rAF-batched) ---------------- */
let frameQueued = false, lastInteractions = 0, interTimer = null, lastLabels = 0, labelTimer = null;
function setYear(y, opts = {}) {
  y = clampY(fixZero(Math.round(y), opts.dir || 1));
  if (y === S.year && !opts.force) return;
  S.year = y;
  renderYearLabel(y);
  setThumb(y);
  if (!frameQueued) { frameQueued = true; requestAnimationFrame(() => { frameQueued = false; applyYear(); }); }
}

function applyYear(force) {
  if (!P) return;
  const y = S.year, ci = chunkOf(y);
  const ready = chunkReady[ci] && chunkReady[ci].done;
  if (!ready) {
    loadChunk(ci).then(() => applyYear(true));
    if (S.chunk >= 0) setChunkFilters(S.chunk, y);
    return;
  }
  if (ci !== S.chunk) {
    setChunkFilters(ci, y);
    chunkVisible(ci, true);
    if (S.chunk >= 0) chunkVisible(S.chunk, false);
    S.chunk = ci;
    idle(() => { loadChunk(ci + 1); loadChunk(ci - 1); });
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
    history.replaceState(null, '', '#y=' + S.year);
  }, 400);
}
map.on('moveend', saveSoon);

/* ---------------- interactions: wars, battles, treaties ---------------- */
let actorQ = [];
let warBattles = new Map();
function indexEvents() {
  actorQ = E.actors.map((a) => a[0]);
  warBattles = new Map();
  E.battles.forEach((b, i) => { if (b[5] >= 0) { let a = warBattles.get(b[5]); if (!a) warBattles.set(b[5], (a = [])); a.push(i); } });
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
  for (const s of ['wars', 'hubs', 'battles', 'treaties', 'kevents']) map.addSource(s, { type: 'geojson', data: FC([]) });
  const kcol = ['match', ['get', 'k'], ...Object.entries(EV_KIND).flatMap(([k, v]) => [k, v[1]]), COL.event];
  map.addLayer({ id: 'kev-glow', type: 'circle', source: 'kevents', paint: { 'circle-radius': 12, 'circle-color': kcol, 'circle-blur': 1, 'circle-opacity': ['case', ['get', 'dim'], 0, 0.35] } }, 'z-events');
  map.addLayer({ id: 'kev', type: 'circle', source: 'kevents', paint: { 'circle-radius': ['interpolate', ['linear'], ['get', 'imp'], 0, 4, 1, 6.5], 'circle-color': kcol,
    'circle-stroke-color': '#1a1030', 'circle-stroke-width': 1.5, 'circle-opacity': ['case', ['get', 'dim'], 0.3, 1] } }, 'z-events');
  map.addLayer({ id: 'kev-lbl', type: 'symbol', source: 'kevents', minzoom: 2.6,
    layout: { 'text-field': ['get', 'nm'], 'text-font': ['Open Sans Italic'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 9, 'text-optional': true, 'symbol-sort-key': ['-', 0, ['get', 'imp']] },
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
  if (S.chunk >= 0) chunkVisible(S.chunk, true);
}

const MAX_WARS = 36, MAX_BATTLES = 45;
let current = { wars: [], treaties: [], battles: [], events: [] };

function warGeometry(w, y, feats, hubs, props) {
  const W = E.wars[w];
  const yy = Math.max(W[2], Math.min(W[3], y));
  const locs = W[7].map((a) => locate(a, yy)).filter((l) => l && l.p);
  if (!locs.length) return;
  const hub = W[5] != null ? [W[5], W[6]] : locs.length > 1 ? centroid(locs.map((l) => l.p)) : null;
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
  for (let i = 0; i < E.wars.length; i++) { const w = E.wars[i]; if (w[2] > y) break; if (w[3] >= y) active.push(i); }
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
      const B = E.battles[b]; if (B[2] > y && sel.type === 'war' && y >= E.wars[wid][2]) continue;
      bfeats.push(pt([B[3], B[4]], { b, now: B[2] === y || (sel.type === 'battle' && b === sel.id), nm: B[1] }));
    }
    if (sel.type === 'battle' && !warBattles.get(wid)) { const B = E.battles[sel.id]; bfeats.push(pt([B[3], B[4]], { b: sel.id, now: true, nm: B[1] })); }
  } else {
    const bs = [];
    for (let i = lowerBound(E.battles, y, 2); i < E.battles.length && E.battles[i][2] === y; i++) bs.push(i);
    bs.sort((a, b) => E.battles[b][6] - E.battles[a][6]);
    allBattles = bs;
    for (const b of bs.slice(0, MAX_BATTLES)) { const B = E.battles[b]; bfeats.push(pt([B[3], B[4]], { b, now: true, nm: B[1] })); }
  }
  map.getSource('battles').setData(FC(bfeats));

  // Treaties signed in the last few years, fading with age
  const tfeats = [], tl = [];
  for (let i = lowerBound(E.treaties, y - 3, 2); i < E.treaties.length && E.treaties[i][2] <= y; i++) tl.push(i);
  if (sel?.type === 'treaty' && !tl.includes(sel.id)) tl.push(sel.id);
  for (const t of tl) {
    const T = E.treaties[t], op = sel?.type === 'treaty' ? (t === sel.id ? 1 : 0.15) : 1 - (y - T[2]) * 0.22;
    const locs = T[6].map((a) => locate(a, T[2])).filter((l) => l && l.p);
    const at = T[3] != null ? [T[3], T[4]] : locs.length > 1 ? centroid(locs.map((l) => l.p)) : null;
    if (!at) continue;
    for (const l of locs) if (dist(l.p, at) > 0.6) tfeats.push(line(gc(l.p, at), { t, op }));
    tfeats.push(pt(at, { t, op }));
  }
  map.getSource('treaties').setData(FC(tfeats));

  // Key events happening this year
  const kev = [], EV = E.events || [];
  for (let i = 0; i < EV.length; i++) { const e = EV[i]; if (e[2] > y) break; if (e[3] >= y) kev.push(i); }
  if (sel?.type === 'event' && !kev.includes(sel.id)) kev.push(sel.id);
  kev.sort((a, b) => EV[b][6] - EV[a][6]);
  const maxEv = Math.max(1, ...kev.slice(0, 3).map((i) => EV[i][6]));
  map.getSource('kevents').setData(FC(kev.slice(0, 80).map((i) => { const e = EV[i];
    return pt([e[4], e[5]], { e: i, k: e[8], nm: e[1], imp: Math.min(1, Math.sqrt(e[6] / maxEv)), dim: sel?.type === 'event' && sel.id !== i }); })));
  current = { wars: active, treaties: tl.filter((t) => E.treaties[t][2] <= y), battles: allBattles || bfeats.map((f) => f.properties.b), events: kev.filter((i) => EV[i][2] <= y) };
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
function polityRowsNow(n) {
  const y = S.year, out = [];
  for (const i of chunkRows[chunkOf(y)] || []) { const r = P.rows[i]; if (r[0] === n && r[1] <= y && r[2] >= y) out.push(i); }
  return out;
}

/* ---------------- polity interactions ---------------- */
function polityQids(n, y) {
  const q = new Set(); const nm = P.names[n]; if (nm[2]) q.add(nm[2]);
  // include the empire it belongs to (wars are often recorded against the empire)
  for (const i of chunkRows[chunkOf(y)] || []) { const r = P.rows[i]; if (r[0] === n && r[1] <= y && r[2] >= y && r[8] >= 0 && P.names[r[8]][2]) q.add(P.names[r[8]][2]); }
  return q;
}
function polityWars(sel, y) {
  if (!E) return [];
  const qs = polityQids(sel.n, y), out = [];
  for (let i = 0; i < E.wars.length; i++) { const w = E.wars[i]; if (w[2] > y) break; if (w[3] >= y && w[7].some((a) => qs.has(actorQ[a]))) out.push(i); }
  return out.sort((a, b) => E.wars[b][4] - E.wars[a][4]);
}

/* ---------------- sheet ---------------- */
const wikiCache = new Map();
async function wiki(title) {
  if (!title) return null;
  if (wikiCache.has(title)) return wikiCache.get(title);
  const p = fetch('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title.replace(/ /g, '_')))
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  wikiCache.set(title, p); return p;
}
function wikiBlock(title) {
  const id = 'w' + Math.random().toString(36).slice(2);
  wiki(title).then((d) => {
    const el = document.getElementById(id); if (!el) return;
    if (!d || !d.extract) { el.innerHTML = navigator.onLine ? '' : '<div class="empty">Offline — summary unavailable.</div>'; return; }
    el.innerHTML = `<div class="wiki">${d.thumbnail ? `<img src="${esc(d.thumbnail.source)}" alt="" loading="lazy">` : ''}<p>${esc(d.extract)}</p></div>
      <a class="wlink" href="${esc(d.content_urls?.mobile?.page || d.content_urls?.desktop?.page || '#')}" target="_blank" rel="noopener">Read on Wikipedia ›</a>`;
  });
  return `<div id="${id}"><div class="empty">Loading summary…</div></div>`;
}

function openSheet(html) {
  $('#sheet-body').innerHTML = html;
  $('#sheet').hidden = false;
  $('#sheet').scrollTop = 0;
}
// Keep the globe centred in the space above the timeline and sheet.
const sheetPad = () => ({ bottom: $('#sheet').hidden ? 0 : Math.min($('#sheet').offsetHeight, innerHeight * 0.48) * 0.85, top: 0, left: 0, right: 0 });
function padMap() { map.easeTo({ padding: sheetPad(), duration: 300 }); }
function closeSheet() {
  $('#sheet').hidden = true;
  $('#btn-year').classList.remove('on');
  S.yf = 'all';
  padMap();
  S.sel = null;
  setEventVisibility();
  refreshInteractions();
}
$('#sheet-close').onclick = closeSheet;

let sheetT = null;
function refreshSheetSoon() { clearTimeout(sheetT); sheetT = setTimeout(() => S.sel && renderSel(true), S.dragging || S.playing ? 250 : 0); }

function itemHTML({ act, color, t1, t2, yr, icon }) {
  return `<button class="item" data-act="${esc(act)}">${icon ? `<span class="ricon" style="color:${color}">${icon}</span>` : `<span class="dot" style="background:${color}"></span>`}
    <span class="tx"><div class="t1">${esc(t1)}</div>${t2 ? `<div class="t2">${esc(t2)}</div>` : ''}</span>${yr ? `<span class="yr">${esc(yr)}</span>` : ''}</button>`;
}
// Tappable chips for participants: jump to that country (or place) in the current year.
function actorChips(list, y, color, max = 10) {
  const seen = new Set(), out = [];
  for (const a of list) {
    const nm = actorName(a, y); if (seen.has(nm)) continue; seen.add(nm);
    out.push(`<button class="chip" data-act="actor:${a}"><i style="background:${color}"></i>${esc(nm)}</button>`);
  }
  const more = out.length > max ? `<span class="chip ghost">+${out.length - max}</span>` : '';
  return out.length ? `<div class="chips">${out.slice(0, max).join('')}${more}</div>` : '';
}

const YF = [['all', 'All'], ['wars', 'Wars'], ['battles', 'Battles'], ['treaties', 'Treaties'], ['alliances', 'Alliances'], ['events', 'Key events']];
const noEvents = () => (eventsState === 'loading' ? 'Loading wars and events…' : navigator.onLine ? 'War and event data isn\'t available yet.' : 'War and event data hasn\'t been downloaded yet — reconnect once to save it for offline use.');
function yearPanel(y) {
  const rels = activeRelations(y);
  const counts = { wars: current.wars.length, battles: current.battles.length, treaties: current.treaties.length, alliances: rels.length, events: (current.events || []).length };
  const f = S.yf, show = (k) => f === 'all' || f === k;
  let h = `<div class="kicker">The world in</div><div class="sheet-title">${esc(yStr(y))}</div>`;
  h += `<div class="fchips">${YF.map(([k, l]) => (k === 'all' || counts[k]) ? `<button class="fchip${f === k ? ' on' : ''}" data-act="yf:${k}">${l}${k !== 'all' ? ` <span>${counts[k]}</span>` : ''}</button>` : '').join('')}</div>`;
  if (!E) h += `<div class="empty">${noEvents()}</div>`;
  if (show('wars') && counts.wars) {
    h += `<div class="sec">Wars underway</div>`;
    h += current.wars.slice(0, f === 'wars' ? 80 : 12).map((w) => { const W = E.wars[w];
      return `<div class="group">${itemHTML({ act: 'war:' + w, color: COL.war, t1: W[1], t2: W[3] > W[2] ? `Year ${y - W[2] + 1} of ${W[3] - W[2] + 1}` : '', yr: span(W[2], W[3]) })}${actorChips(W[7], y, COL.war, 6)}</div>`; }).join('');
    if (f === 'all' && counts.wars > 12) h += `<button class="more" data-act="yf:wars">All ${counts.wars} wars ›</button>`;
  }
  if (show('events') && counts.events) {
    h += `<div class="sec">Key events</div>`;
    h += current.events.slice(0, f === 'events' ? 80 : 8).map((i) => { const ev = E.events[i], [kn, kc] = EV_KIND[ev[8]] || EV_KIND.event;
      return `<div class="group">${itemHTML({ act: 'event:' + i, color: kc, t1: ev[1], t2: kn, yr: span(ev[2], ev[3]) })}${actorChips(ev[7], y, kc, 5)}</div>`; }).join('');
  }
  if (show('battles') && counts.battles) {
    h += `<div class="sec">Battles this year</div>`;
    h += current.battles.slice(0, f === 'battles' ? 100 : 8).map((b) => itemHTML({ act: 'battle:' + b, color: COL.battle, t1: E.battles[b][1], t2: E.battles[b][5] >= 0 ? E.wars[E.battles[b][5]][1] : '' })).join('');
    if (f === 'all' && counts.battles > 8) h += `<button class="more" data-act="yf:battles">All ${counts.battles} battles ›</button>`;
  }
  if (show('treaties') && counts.treaties) {
    h += `<div class="sec">Recent treaties</div>`;
    h += current.treaties.map((t) => `<div class="group">${itemHTML({ act: 'treaty:' + t, color: COL.treaty, t1: E.treaties[t][1], yr: yStr(E.treaties[t][2]) })}${actorChips(E.treaties[t][6], E.treaties[t][2], COL.treaty, 6)}</div>`).join('');
  }
  if (show('alliances') && counts.alliances) {
    h += `<div class="sec">Alliances &amp; unions</div>`;
    h += rels.map((i) => { const r = P.rows[i];
      return `<div class="group">${itemHTML({ act: 'rel:' + i, color: COL.ally, t1: P.names[r[0]][0], yr: span(r[1], r[2]) })}<div class="chips">${(r[9] || []).map((c) => `<button class="chip" data-act="name:${c}"><i style="background:${COL.ally}"></i>${esc(P.names[c][0])}</button>`).join('')}</div></div>`; }).join('');
  }
  if (E && !Object.values(counts).some(Boolean)) h += '<div class="empty">Nothing recorded this year — try the dice for somewhere livelier.</div>';
  return h;
}

const warItem = (w, y, exclude) => {
  const W = E.wars[w];
  const others = W[7].map((a) => actorName(a, y)).filter((n) => !exclude || !exclude.has(n));
  const uniq = [...new Set(others)];
  return itemHTML({ act: 'war:' + w, color: COL.war, t1: W[1], t2: uniq.length ? (exclude ? 'vs ' : '') + uniq.slice(0, 4).join(', ') + (uniq.length > 4 ? ` +${uniq.length - 4}` : '') : '', yr: span(W[2], W[3]) });
};

function renderSel(update) {
  const sel = S.sel; if (!sel) return;
  const y = S.year;
  let h = '', keepWiki = update && $('#sheet-body [data-wiki]');
  if (sel.type === 'polity') {
    const nm = P.names[sel.n], sp = spanByName[sel.n];
    const rowsNow = polityRowsNow(sel.n);
    const memberOf = rowsNow.map((i) => P.rows[i][8]).find((m) => m >= 0);
    h += `<div class="kicker"><span class="dot" style="background:${PALETTE[P.rows[sel.row][4]]}"></span>${P.rows[sel.row][3] === 1 ? 'Empire' : 'Polity'} · ${span(sp[0], sp[1])}</div>`;
    h += `<div class="sheet-title">${esc(nm[0])}</div>`;
    h += `<div class="sheet-sub">${rowsNow.length ? `In ${yStr(y)}` : `Not on the map in ${yStr(y)}`}${memberOf != null ? ` · part of ${esc(P.names[memberOf][0])}` : ''}</div>`;
    h += `<div data-wiki="${esc(nm[1])}">${keepWiki && keepWiki.dataset.wiki === nm[1] ? keepWiki.innerHTML : wikiBlock(nm[1])}</div>`;
    const wars = polityWars(sel, y);
    const self = new Set([nm[0], memberOf != null ? P.names[memberOf][0] : '']);
    h += `<div class="sec">At war in ${esc(yStr(y))}</div>`;
    h += E ? (wars.length ? wars.slice(0, 12).map((w) => warItem(w, y, self)).join('') + (wars.length > 12 ? `<div class="empty">+${wars.length - 12} more</div>` : '') : '<div class="empty">No recorded wars this year.</div>') : `<div class="empty">${noEvents()}</div>`;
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
  } else if (sel.type === 'war') {
    const W = E.wars[sel.id];
    const yy = Math.max(W[2], Math.min(W[3], y));
    h += `<div class="kicker"><span class="dot war"></span>War · ${span(W[2], W[3])}</div><div class="sheet-title">${esc(W[1])}</div>`;
    h += `<div class="sheet-sub">${y < W[2] ? `Starts in ${W[2] - y} years` : y > W[3] ? `Ended ${y - W[3]} years ago` : `Year ${y - W[2] + 1} of ${W[3] - W[2] + 1}`}</div>`;
    h += `<div class="sec">Participants</div>${actorChips(W[7], yy, COL.war, 30) || '<div class="empty">Not recorded</div>'}`;
    h += `<div data-wiki="${esc(W[1])}">${keepWiki && keepWiki.dataset.wiki === W[1] ? keepWiki.innerHTML : wikiBlock(W[1])}</div>`;
    const bs = (warBattles.get(sel.id) || []).slice().sort((a, b) => E.battles[a][2] - E.battles[b][2]);
    h += `<div class="sec">Battles${bs.length ? ` (${bs.length})` : ''}</div>`;
    h += bs.length ? bs.slice(0, 60).map((b) => itemHTML({ act: 'battle:' + b, color: E.battles[b][2] <= y ? COL.battle : '#6b5d3a', t1: E.battles[b][1], yr: yStr(E.battles[b][2]) })).join('') : '<div class="empty">No located battles recorded.</div>';
    if (!(y >= W[2] && y <= W[3])) h += `<button class="more" data-act="year:${W[2]}">Jump to the start (${yStr(W[2])}) ›</button>`;
  } else if (sel.type === 'battle') {
    const B = E.battles[sel.id];
    h += `<div class="kicker"><span class="dot battle"></span>Battle · ${yStr(B[2])}</div><div class="sheet-title">${esc(B[1])}</div>`;
    if (B[5] >= 0) h += `<div class="sheet-sub">Part of <a href="#" data-act="war:${B[5]}">${esc(E.wars[B[5]][1])}</a></div>`;
    if (B[7].length) h += actorChips(B[7], B[2], COL.battle, 20);
    h += `<div data-wiki="${esc(B[1])}">${wikiBlock(B[1])}</div>`;
  } else if (sel.type === 'treaty') {
    const T = E.treaties[sel.id];
    h += `<div class="kicker"><span class="dot treaty"></span>Treaty · ${yStr(T[2])}</div><div class="sheet-title">${esc(T[1])}</div>`;
    h += `<div class="sec">Parties</div>${actorChips(T[6], T[2], COL.treaty, 30)}`;
    h += `<div data-wiki="${esc(T[1])}">${wikiBlock(T[1])}</div>`;
  } else if (sel.type === 'rel') {
    const r = P.rows[sel.id];
    h += `<div class="kicker"><span class="dot ally"></span>Alliance / union · ${span(r[1], r[2])}</div><div class="sheet-title">${esc(P.names[r[0]][0])}</div>`;
    h += `<div class="sec">Members</div>` + (r[9] || []).map((c) => itemHTML({ act: 'name:' + c, color: COL.ally, t1: P.names[c][0] })).join('');
  } else if (sel.type === 'event') {
    const ev = E.events[sel.id], [kname, kcol] = EV_KIND[ev[8]] || EV_KIND.event;
    h += `<div class="kicker"><span class="dot" style="background:${kcol}"></span>${kname} · ${span(ev[2], ev[3])}</div><div class="sheet-title">${esc(ev[1])}</div>`;
    if (ev[7].length) h += `<div class="sec">Involved</div>` + actorChips(ev[7], ev[2], kcol);
    h += `<div data-wiki="${esc(ev[1])}">${keepWiki && keepWiki.dataset.wiki === ev[1] ? keepWiki.innerHTML : wikiBlock(ev[1])}</div>`;
  } else if (sel.type === 'year') {
    h += yearPanel(y);
  }
  const body = $('#sheet-body'), st = $('#sheet').scrollTop;
  if (update && !$('#sheet').hidden) { body.innerHTML = h; $('#sheet').scrollTop = st; } else openSheet(h);
}

function select(sel, opts = {}) {
  S.sel = sel;
  $('#btn-year').classList.toggle('on', sel?.type === 'year');
  setEventVisibility();
  renderSel();
  refreshInteractions();
  if (opts.fly) map.flyTo({ center: opts.fly, zoom: Math.max(map.getZoom(), opts.zoom || 2.6), speed: 1.6, essential: true, padding: sheetPad() });
  else padMap();
}

$('#sheet-body').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  e.preventDefault();
  doAct(b.dataset.act);
});

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2600);
}
function doAct(act) {
  const k = act.slice(0, act.indexOf(':')), v = act.slice(act.indexOf(':') + 1); const i = +v;
  if (k === 'war') {
    const W = E.wars[i];
    if (S.year < W[2] || S.year > W[3]) setYear(W[2]);
    select({ type: 'war', id: i }, { fly: W[5] != null ? [W[5], W[6]] : null });
  } else if (k === 'battle') {
    const B = E.battles[i]; setYear(B[2]);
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
    if (l && l.p) { map.flyTo({ center: l.p, zoom: Math.max(map.getZoom(), 3), padding: sheetPad(), essential: true }); toast(`${l.name} — no mapped borders for ${yStr(S.year)}`); }
    else toast(`${E.actors[i][1]} isn't on the map for ${yStr(S.year)}`);
  } else if (k === 'yf') {
    S.yf = v; setEventVisibility(); renderSel(true); refreshInteractions();
  } else if (k === 'rel') {
    select({ type: 'rel', id: i });
  } else if (k === 'name') {
    selectName(i);
  } else if (k === 'year') {
    setYear(i);
  }
}

function selectName(n, fly = true) {
  const y = S.year;
  let rows = P.rows.map((r, i) => i).filter((i) => P.rows[i][0] === n);
  if (!rows.length) return;
  let now = rows.filter((i) => P.rows[i][1] <= y && P.rows[i][2] >= y);
  if (!now.length) { setYear(P.rows[rows[0]][1]); now = [rows[0]]; }
  const r = now.sort((a, b) => P.rows[b][7] - P.rows[a][7])[0];
  select({ type: 'polity', n, row: r }, { fly: fly && P.rows[r][5] != null ? [P.rows[r][5], P.rows[r][6]] : null });
}

/* ---------------- map taps ---------------- */
map.on('click', (e) => {
  if (S.chunk < 0) return;
  const p = e.point, pad = 14;
  const box = [[p.x - pad, p.y - pad], [p.x + pad, p.y + pad]];
  const has = (id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none';
  const evLayers = ['kev', 'battle', 'treaty-pt', 'hub', 'war-line', 'treaty-line'].filter(has);
  const ev = evLayers.length ? map.queryRenderedFeatures(box, { layers: evLayers }) : [];
  // prefer non-dimmed items
  const pick = ev.find((f) => !f.properties.dim) || ev[0];
  if (pick) {
    const pr = pick.properties;
    if (pick.layer.id === 'battle') return doAct('battle:' + pr.b);
    if (pick.layer.id === 'kev') return select({ type: 'event', id: pr.e });
    if (pick.layer.id.startsWith('treaty')) return doAct('treaty:' + pr.t);
    return select({ type: 'war', id: pr.w });
  }
  const fl = [`fill${S.chunk}`].filter(has);
  const pf = map.queryRenderedFeatures(p, { layers: fl }).filter((f) => f.properties.f <= S.year && f.properties.t >= S.year);
  if (pf.length) {
    const i = pf[0].properties.i; const r = P.rows[i];
    // tapping a member territory: select it; tapping again selects its empire
    if (S.sel?.type === 'polity' && S.sel.n === r[0] && r[8] >= 0) return selectName(r[8], false);
    return select({ type: 'polity', n: r[0], row: i });
  }
  if (S.sel) closeSheet();
});
map.on('mousemove', (e) => {
  if (S.chunk < 0) return;
  const ls = ['kev', 'battle', 'hub', 'war-line', 'treaty-pt', `fill${S.chunk}`].filter((id) => map.getLayer(id));
  map.getCanvas().style.cursor = map.queryRenderedFeatures(e.point, { layers: ls }).some((f) => !f.properties.f || (f.properties.f <= S.year && f.properties.t >= S.year)) ? 'pointer' : '';
});

/* ---------------- timeline UI ---------------- */
function buildTicks() {
  $('#ticks').innerHTML = TICKS.map(([y, l]) => `<span style="left:${(yearToPos(y) * 100).toFixed(2)}%">${l}</span>`).join('');
}
function setThumb(y) {
  const p = yearToPos(y) * 100;
  $('#thumb').style.left = p + '%';
  $('#track-fill').style.width = p + '%';
}
function renderYearLabel(y) {
  const [n, e] = fmtYear(y);
  $('#year-num').textContent = n;
  $('#year-era').textContent = e;
}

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
}
stepper($('#prev'), -1);
stepper($('#next'), 1);

// Play: constant speed along the (non-linear) track, so dense eras slow down naturally.
// The speed button scales it; at the slowest settings it steps at most one year at a time.
const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4];
let speed = store.get('speed', 1);
if (!SPEEDS.includes(speed)) speed = 1;
const speedLabel = (v) => (v === 0.1 ? '⅒×' : v === 0.25 ? '¼×' : v === 0.5 ? '½×' : v + '×');
$('#speed').textContent = speedLabel(speed);
$('#speed').onclick = () => {
  speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
  store.set('speed', speed); $('#speed').textContent = speedLabel(speed);
  if (S.playing) playPos = yearToPos(S.year);
};
let playRaf = null, playLast = 0, playPos = 0, playAcc = 0;
function startPlay() {
  if (S.year >= MAX_Y) setYear(MIN_Y);
  S.playing = true; $('#play').classList.add('on');
  playPos = yearToPos(S.year); playLast = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.1, (now - playLast) / 1000); playLast = now;
    playPos += dt * 0.011 * speed;
    let y = posToYear(playPos);
    // Never skip years at slow speeds: advance by at most one year per step.
    if (speed <= 0.5 && y > S.year + 1) { y = S.year + 1 === 0 ? 1 : S.year + 1; playPos = yearToPos(y); }
    if (playPos >= 1) { setYear(MAX_Y); stopPlay(); return; }
    if (y !== S.year) setYear(y);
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
})();

// Year entry
const QUICK = [[-2560, 'Pyramids'], [-490, 'Marathon'], [-44, 'Caesar'], [117, 'Rome at peak'], [800, 'Charlemagne'], [1066, 'Hastings'], [1279, 'Mongols'], [1453, 'Constantinople'], [1648, 'Westphalia'], [1812, 'Napoleon'], [1914, 'WWI'], [1942, 'WWII'], [1991, 'USSR ends']];
let era = 'AD';
function openYearBox() {
  $('#yearbox').hidden = false;
  era = S.year < 0 ? 'BC' : 'AD';
  document.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.era === era));
  const inp = $('#yinput'); inp.value = Math.abs(S.year); setTimeout(() => { inp.focus(); inp.select(); }, 50);
  $('#quick').innerHTML = QUICK.map(([y, l]) => `<button data-y="${y}">${l}</button>`).join('');
}
document.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => { era = b.dataset.era; document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b)); }));
$('#quick').onclick = (e) => { const b = e.target.closest('[data-y]'); if (!b) return; $('#yearbox').hidden = true; setYear(+b.dataset.y); applyYear(true); };
$('#ycancel').onclick = () => ($('#yearbox').hidden = true);
const goYear = () => { const n = parseInt($('#yinput').value, 10); if (n > 0) { setYear(era === 'BC' ? -n : n); applyYear(true); } $('#yearbox').hidden = true; };
$('#ygo').onclick = goYear;
$('#yinput').addEventListener('keydown', (e) => e.key === 'Enter' && goYear());
$('#yearbox').addEventListener('click', (e) => e.target.id === 'yearbox' && ($('#yearbox').hidden = true));

$('#btn-year').onclick = () => { $('#hint').hidden = true; S.sel?.type === 'year' ? closeSheet() : select({ type: 'year' }); };

/* ---------------- layers popover ---------------- */
$('#btn-layers').onclick = (e) => { e.stopPropagation(); $('#layers').hidden = !$('#layers').hidden; };
document.addEventListener('pointerdown', (e) => { if (!$('#layers').hidden && !e.target.closest('#layers') && !e.target.closest('#btn-layers')) $('#layers').hidden = true; });
document.querySelectorAll('#basesel button').forEach((b) => (b.onclick = () => setBaseStyle(b.dataset.base)));
document.querySelectorAll('#layers input').forEach((inp) => {
  inp.checked = !!S.layers[inp.dataset.layer];
  inp.onchange = () => {
    S.layers[inp.dataset.layer] = inp.checked; store.set('layers', S.layers);
    if (map.getLayer('rivers')) map.setLayoutProperty('rivers', 'visibility', S.layers.rivers ? 'visible' : 'none');
    setGeoVisibility();
    if (S.chunk >= 0) chunkVisible(S.chunk, true);
    setEventVisibility();
  };
});

/* ---------------- random moment ---------------- */
function pickWeighted(n, w) {
  let tot = 0; const ws = new Float64Array(n);
  for (let i = 0; i < n; i++) { ws[i] = Math.max(0, w(i)); tot += ws[i]; }
  let r = Math.random() * tot;
  for (let i = 0; i < n; i++) { r -= ws[i]; if (r <= 0) return i; }
  return n - 1;
}
function randomMoment() {
  stopPlay();
  const roll = Math.random();
  if (E && roll < 0.55 && E.wars.length) {
    // a war with something to show, favouring well-documented ones
    const i = pickWeighted(E.wars.length, (k) => { const w = E.wars[k]; return w[5] == null && w[7].length < 2 ? 0 : Math.sqrt(w[4] + 1); });
    const W = E.wars[i]; setYear(W[2] + Math.floor(Math.random() * (W[3] - W[2] + 1))); applyYear(true);
    return select({ type: 'war', id: i }, { fly: W[5] != null ? [W[5], W[6]] : null, zoom: 2.4 });
  }
  if (E && roll < 0.68 && (E.events || []).length) {
    const i = pickWeighted(E.events.length, (k) => Math.sqrt(E.events[k][6] + 1));
    return doAct('event:' + i);
  }
  if (E && roll < 0.82 && E.battles.length) {
    const i = pickWeighted(E.battles.length, (k) => Math.sqrt(E.battles[k][6] + 1));
    return doAct('battle:' + i);
  }
  // a polity at a random point in its history, favouring bigger and longer-lived ones
  const i = pickWeighted(P.rows.length, (k) => { const r = P.rows[k]; return r[3] === 0 && r[5] != null ? Math.log10(r[7] + 10) * Math.sqrt(r[2] - r[1] + 1) : 0; });
  const r = P.rows[i]; setYear(r[1] + Math.floor(Math.random() * (r[2] - r[1] + 1))); applyYear(true);
  select({ type: 'polity', n: r[0], row: i }, { fly: [r[5], r[6]], zoom: 2.8 });
}
$('#btn-random').onclick = randomMoment;

/* ---------------- about ---------------- */
$('#btn-about').onclick = () => ($('#about').hidden = false);
$('#about-close').onclick = () => ($('#about').hidden = true);
$('#about').addEventListener('click', (e) => e.target.id === 'about' && ($('#about').hidden = true));

/* ---------------- search ---------------- */
let searchIndex = null;
function buildSearch() {
  const items = [];
  P.names.forEach((nm, n) => { const sp = spanByName[n]; if (sp[0] !== Infinity && P.rows.some((r) => r[0] === n && r[3] !== 2)) items.push({ k: 'p', n, label: nm[0], s: norm(nm[0]), yr: span(sp[0], sp[1]), w: 2 }); });
  if (E) {
    E.wars.forEach((w, i) => items.push({ k: 'w', i, label: w[1], s: norm(w[1]), yr: span(w[2], w[3]), w: 1 + w[4] / 50 }));
    E.battles.forEach((b, i) => b[6] >= 3 && items.push({ k: 'b', i, label: b[1], s: norm(b[1]), yr: yStr(b[2]), w: b[6] / 50 }));
    E.treaties.forEach((t, i) => items.push({ k: 't', i, label: t[1], s: norm(t[1]), yr: yStr(t[2]), w: t[5] / 50 }));
    (E.events || []).forEach((e, i) => items.push({ k: 'e', i, label: e[1], s: norm(e[1]), yr: span(e[2], e[3]), w: e[6] / 50 }));
  }
  searchIndex = items;
}
const ICON = { p: ['◉', '#8fb8ff'], w: ['⚔', COL.war], b: ['✦', COL.battle], t: ['✎', COL.treaty], e: ['★', COL.event] };
function runSearch(q) {
  if (!searchIndex || (E && !searchIndex.some((x) => x.k === 'w'))) buildSearch();
  q = norm(q.trim());
  const out = $('#results');
  if (!q) { out.innerHTML = '<div class="empty" style="padding:14px 0">Try “Mongol”, “Hastings”, “Westphalia” or “Ottoman”.</div>'; return; }
  const res = [];
  for (const it of searchIndex) {
    const at = it.s.indexOf(q); if (at < 0) continue;
    res.push([it, (at === 0 ? 3 : it.s.includes(' ' + q) ? 2 : 1) + it.w]);
  }
  res.sort((a, b) => b[1] - a[1]);
  out.innerHTML = res.slice(0, 50).map(([it]) => {
    const [ic, col] = ICON[it.k];
    const act = it.k === 'p' ? 'name:' + it.n : ({ w: 'war:', b: 'battle:', t: 'treaty:', e: 'event:' })[it.k] + it.i;
    return itemHTML({ act, icon: ic, color: col, t1: it.label, yr: it.yr });
  }).join('') || '<div class="empty" style="padding:14px 0">No matches.</div>';
}
$('#btn-search').onclick = () => { $('#search').hidden = false; $('#q').value = ''; runSearch(''); setTimeout(() => $('#q').focus(), 50); };
$('#scancel').onclick = () => ($('#search').hidden = true);
let sq = null;
$('#q').addEventListener('input', (e) => { clearTimeout(sq); sq = setTimeout(() => runSearch(e.target.value), 80); });
$('#results').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  $('#search').hidden = true; doAct(b.dataset.act); applyYear(true);
});

// keyboard (desktop)
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowLeft') setYear(S.year - (e.shiftKey ? 10 : 1), { dir: -1 });
  if (e.key === 'ArrowRight') setYear(S.year + (e.shiftKey ? 10 : 1));
  if (e.key === ' ') { e.preventDefault(); S.playing ? stopPlay() : startPlay(); }
  if (e.key === 'r') randomMoment();
  if (e.key === 'Escape') { $('#search').hidden = true; $('#yearbox').hidden = true; if (S.sel) closeSheet(); }
});

// keep the attribution clear of the bottom panel
const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--panel-h', $('#panel').offsetHeight + 'px'));
ro.observe($('#panel'));

window.orbis = { map, S, setYear }; // handy for debugging
