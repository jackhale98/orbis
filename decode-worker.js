// Decodes an era's TopoJSON off the main thread and hands back GeoJSON text as a
// transferable buffer, so the screen stays responsive while an era loads.
// Reports progress as it goes: bytes received, then the decoding step.
importScripts('vendor/topojson-client.min.js');
const enc = new TextEncoder();
self.onmessage = async (e) => {
  const { id, url } = e.data;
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
