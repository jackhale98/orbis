// Decodes an era's TopoJSON off the main thread and hands back GeoJSON text as a
// transferable buffer, so the screen stays responsive while an era loads.
importScripts('vendor/topojson-client.min.js');
const enc = new TextEncoder();
self.onmessage = async (e) => {
  const { id, url } = e.data;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(url + ' ' + r.status);
    const t = await r.json();
    const gj = topojson.feature(t, t.objects[Object.keys(t.objects)[0]]);
    const buf = enc.encode(JSON.stringify(gj)).buffer;
    self.postMessage({ id, buf }, [buf]);
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
