// Decodes an era's TopoJSON off the main thread and hands back GeoJSON text as a
// transferable buffer, so the screen stays responsive while an era loads.
// Reports progress as it goes: bytes received, then the decoding step.
importScripts('vendor/topojson-client.min.js');
const enc = new TextEncoder();
// Which shapes cover a point? Worked out from the borders themselves, so it doesn't depend on
// what the map happens to be showing. Returns the shapes that contain it, and (for places on a
// simplified coast) those within about 25 km.
const inRing = (r, x, y) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const inPoly = (p, x, y) => inRing(p[0], x, y) && !p.slice(1).some((h) => inRing(h, x, y));
const covers = (g, x, y) => !!g && (g.type === 'Polygon' ? inPoly(g.coordinates, x, y) : g.type === 'MultiPolygon' && g.coordinates.some((p) => inPoly(p, x, y)));
let last = null;   // the era looked at last, kept for a moment while places are being tapped
async function coverAt(url, [x, y]) {
  if (last?.url !== url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(url + ' ' + r.status);
    const t = await r.json();
    last = { url, fs: topojson.feature(t, t.objects[Object.keys(t.objects)[0]]).features };
  }
  clearTimeout(last.tm); last.tm = setTimeout(() => { last = null; }, 30000);
  const at = [], near = [], k = 0.22, kx = k / Math.max(0.2, Math.cos((y * Math.PI) / 180));
  const around = [...Array(8).keys()].map((i) => [x + kx * Math.cos((i * Math.PI) / 4), y + k * Math.sin((i * Math.PI) / 4)]);
  for (const f of last.fs) {
    if (covers(f.geometry, x, y)) at.push(f.properties.i);
    else if (around.some(([a, b]) => covers(f.geometry, a, b))) near.push(f.properties.i);
  }
  return { at, near };
}
self.onmessage = async (e) => {
  const { id, url, cover } = e.data;
  if (cover) {
    try { self.postMessage({ id, cover: await coverAt(url, cover) }); } catch (err) { self.postMessage({ id, error: String(err) }); }
    return;
  }
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(url + ' ' + r.status);
    let text;
    if (r.body && r.body.getReader) {
      const reader = r.body.getReader(), parts = [];
      let n = 0, last = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); n += value.length;
        if (n - last > 98304) { last = n; self.postMessage({ id, progress: n }); }
      }
      const all = new Uint8Array(n); let o = 0;
      for (const p of parts) { all.set(p, o); o += p.length; }
      text = new TextDecoder().decode(all);
      self.postMessage({ id, progress: n, phase: 'decode' });
    } else {
      text = await r.text();
      self.postMessage({ id, progress: text.length, phase: 'decode' });
    }
    const t = JSON.parse(text);
    const gj = topojson.feature(t, t.objects[Object.keys(t.objects)[0]]);
    const buf = enc.encode(JSON.stringify(gj)).buffer;
    self.postMessage({ id, buf }, [buf]);
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
