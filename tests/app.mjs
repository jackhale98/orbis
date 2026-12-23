// Browser tests: the app is opened for real and checked for what a visitor would notice.
//   node tests/app.mjs            all of them
//   node tests/app.mjs links sw   just these
// Needs Playwright with Chromium. The app talks to no outside service here: those requests are cut off.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(import.meta.dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
function serve(dir) {
  const srv = http.createServer((q, r) => {
    const f = path.join(dir, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
    fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'max-age=0' }); r.end(b); });
  });
  return new Promise((res) => srv.listen(0, () => res({ url: `http://localhost:${srv.address().port}/`, close: () => srv.close() })));
}
const site = await serve(ROOT);
const GL = ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'];
async function open(hash = '#y=1812', { w = 640, h = 520, pre, wait = true, args = GL, url = site.url, sw = 'block' } = {}) {
  const browser = await chromium.launch({ args }), ctx = await browser.newContext({ viewport: { width: w, height: h }, serviceWorkers: sw });
  const p = await ctx.newPage(), errors = [];
  p.setDefaultTimeout(20000);
  p.on('pageerror', (e) => errors.push(e.message));
  await ctx.route((u) => u.hostname !== 'localhost', (r) => r.abort());
  if (pre) await pre(p, ctx);
  await p.goto(url + hash);
  if (wait) await p.waitForFunction(() => window.orbis?.S.chunk >= 0 && orbis.E && orbis.CITIES && document.querySelector('#loading').hidden, null, { timeout: 45000 });
  const sheet = () => p.evaluate(() => (document.querySelector('#sheet').hidden || document.querySelector('#sheet').style.transform.includes('%') ? null : document.querySelector('#sheet .sheet-title')?.textContent));
  const year = () => p.evaluate(() => orbis.S.year);
  const shown = (sel) => p.evaluate((s) => !document.querySelector(s).hidden, sel);
  return { p, ctx, sheet, year, shown, errors, done: async () => { assert.deepEqual(errors, []); await browser.close(); } };
}
const until = async (f, what, ms = 8000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 60)); } assert.fail('never happened: ' + what); };

const T = {
  async states() {
    const { p, sheet, year, done } = await open('#y=1812');
    const pick = (name) => p.evaluate((n) => orbis.selectName(orbis.P.names.findIndex((x) => x[0] === n)), name);
    await pick('Kingdom of France');
    assert.equal(await year(), 1791, 'goes to the closest year the state is on the map, not its first');
    assert.equal(await sheet(), 'Kingdom of France');
    await p.evaluate(() => document.querySelector('#sheet-close').click()); await until(async () => !(await sheet()), 'the sheet closes'); await p.waitForTimeout(500);
    await p.evaluate(() => orbis.setYear(2020)); await pick('Republic of India');
    await until(() => p.evaluate(() => Math.abs(orbis.map.getCenter().lng - 79) < 6 && !orbis.map.isMoving()), 'the map goes to India', 12000);
    // who holds a place doesn't depend on what's on screen
    const held = (at, y) => p.evaluate(async ([a, yy]) => { orbis.setYear(yy); for (let i = 0; i < 100; i++) { const r = orbis.S.chunk >= 0 && orbis.heldBy(a, yy); if (r) return r; await new Promise((r2) => setTimeout(r2, 80)); } }, [at, y]);
    assert.deepEqual(await held([139.7, 35.7], 1930), ['Empire of Japan']);
    assert.ok((await held([12.5, 41.9], 100)).includes('Roman Empire'));
    // the UK is in the Second World War, under whichever id Wikidata uses for it
    assert.ok(await p.evaluate(() => { const uk = orbis.P.names.findIndex((x) => x[0] === 'United Kingdom'); orbis.setYear(1942); return orbis.polityWars(uk, 1942).some((w) => orbis.E.wars[w][1] === 'World War II'); }));
    // the dot on the map and the sentence in the sheet agree
    const bad = await p.evaluate(() => { let n = 0; for (const y of [-500, 100, 1000, 1850, 1990, 2020]) for (const c of orbis.CITIES) if ((orbis.popAt(c[3], y) > 0) !== /^About/.test(orbis.popText(c[3], y))) n++; return n; });
    assert.equal(bad, 0);
    await done();
  },
  async wars() {
    const { p, year, done } = await open('#y=2010');
    const war = (t) => p.evaluate((x) => { orbis.doAct('war:' + orbis.E.wars.findIndex((w) => w[1] === x)); return document.querySelector('#sheet-body').textContent; }, t);
    assert.match(await war('Somali Civil War (2009–present)'), /2009 – today.*still going on/);
    assert.ok(!(await p.evaluate(() => orbis.E.battles.concat(orbis.E.treaties).some((b) => b[2] > 2024 || b[2] < -3400))));
    await p.evaluate(() => orbis.setYear(1938)); await p.evaluate(() => orbis.S.year);
    await war('World War II');
    assert.equal(await year(), 1939);
    await p.evaluate(() => orbis.setYear(1938)); await until(() => p.evaluate(() => /Starts in 1 year(?!s)/.test(document.querySelector('#sheet-body').textContent)), 'Starts in 1 year');
    await p.evaluate(() => orbis.setYear(1942)); await until(() => p.evaluate(() => /Year 4 of 7/.test(document.querySelector('#sheet-body').textContent)), 'Year 4 of 7');
    const chips = () => p.evaluate(() => [...document.querySelectorAll('#sheet-body .chips')][0].querySelectorAll('.chip').length);
    const first = await p.evaluate(() => [...document.querySelectorAll('#sheet-body .chip')].slice(0, 6).map((c) => c.textContent));
    assert.ok(first.includes('United Kingdom') && first.includes('Nazi Germany'), 'main participants first: ' + first);
    const n = await chips(), more = await p.$('#sheet-body .more-chip');
    if (more) { await p.evaluate(() => document.querySelector('#sheet-body .more-chip').click()); assert.ok((await chips()) > n); }
    await done();
  },
  async keyboard() {
    const { p, sheet, year, shown, done } = await open('#y=1812');
    const at = () => p.evaluate(() => orbis.map.getCenter().lng);
    const x0 = await at();
    await p.keyboard.press('ArrowRight'); assert.equal(await year(), 1813);
    await p.keyboard.press('Shift+ArrowLeft'); assert.equal(await year(), 1803);
    await p.focus('#next'); await p.keyboard.press('Enter'); assert.equal(await year(), 1804);
    await p.focus('#btn-layers'); await p.keyboard.press(' ');
    assert.ok(await shown('#layers')); assert.ok(!(await p.evaluate(() => orbis.S.playing)), 'Space on a button presses the button');
    await p.focus('#layers input[data-layer="rivers"]'); await p.keyboard.press(' '); assert.equal(await p.evaluate(() => orbis.S.layers.rivers), false);
    await p.keyboard.press('Escape'); assert.ok(!(await shown('#layers')));
    await p.evaluate(() => { document.activeElement.blur(); window.dispatchEvent(new Event('x')); });
    await p.dispatchEvent('body', 'keydown', { key: 'r', ctrlKey: true }); assert.equal(await sheet(), null, 'Ctrl+R is the browser’s');
    await p.focus('#year'); await p.keyboard.press('Enter'); assert.ok(await shown('#yearbox'));
    await p.waitForFunction(() => document.activeElement.id === 'yinput');
    await p.fill('#yinput', '2050'); await p.keyboard.press('Enter'); assert.ok(await shown('#yearbox')); assert.match(await p.textContent('#ynote'), /outside the atlas/);
    await p.fill('#yinput', '1453'); await p.keyboard.press('Enter'); await until(async () => (await year()) === 1453, 'go to 1453'); assert.ok(!(await shown('#yearbox')));
    await p.focus('#year'); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.activeElement.id === 'yinput'); await p.keyboard.press('Escape'); assert.ok(!(await shown('#yearbox')));
    assert.equal(await p.evaluate(() => document.activeElement.id), 'year', 'focus goes back to what opened it');
    await p.keyboard.press('/'); await p.waitForFunction(() => document.activeElement.id === 'q'); await p.keyboard.type('battle hastings'); await p.keyboard.press('Enter');
    await until(async () => (await sheet()) === 'Battle of Hastings', 'Enter opens the first result'); assert.equal(await year(), 1066);
    await p.keyboard.press('Escape'); await until(async () => !(await sheet()), 'Escape closes the sheet');
    assert.equal((await p.evaluate(() => orbis.S.sel)), null); assert.ok(Math.abs(x0 - 24) < 0.5);
    await done();
  },
  async back() {
    const { p, sheet, year, shown, done } = await open('#y=1812');
    await p.evaluate(() => orbis.doAct('name:' + orbis.P.names.findIndex((x) => x[0] === 'Russian Empire'))); assert.equal(await sheet(), 'Russian Empire');
    await p.evaluate(() => document.querySelector('#btn-about').click()); assert.ok(await shown('#about'));
    await p.evaluate(() => document.querySelector('#about-close').click()); await p.waitForTimeout(900);
    assert.ok(!(await shown('#about'))); assert.equal(await sheet(), 'Russian Empire', 'closing About leaves the sheet alone');
    await p.evaluate(() => document.querySelector('#btn-search').click()); await p.goBack(); await until(async () => !(await shown('#search')), 'Back closes the search'); assert.equal(await sheet(), 'Russian Empire');
    await p.goBack(); await until(async () => !(await sheet()), 'Back closes the sheet'); assert.equal(await year(), 1812);
    await p.evaluate(() => { document.querySelector('#layers').hidden = false; document.querySelector('#year').dispatchEvent(new MouseEvent('click', { detail: 0, bubbles: true })); });
    if (await p.evaluate(() => !document.querySelector('#basewrap').hidden)) assert.equal(await p.evaluate(() => document.querySelectorAll('#basesel .on').length), 1);
    await done();
  },
  async links() {
    const a = await open('#y=1942&at=20,45,2.4&open=war:Q362');
    await until(async () => (await a.sheet()) === 'World War II', 'the link opens the war');
    assert.equal(await a.year(), 1942);
    const c = await a.p.evaluate(() => [orbis.map.getCenter().lng, orbis.map.getZoom()]); assert.ok(Math.abs(c[0] - 20) < 25 && Math.abs(c[1] - 2.4) < 0.3, 'and keeps its view: ' + c);
    await until(() => a.p.evaluate(() => location.hash.includes('open=war:Q362')), 'the address follows');
    await a.p.evaluate(() => { location.hash = '#y=-44&open=state:Roman+Republic'; });
    await until(async () => (await a.sheet()) === 'Roman Republic' && (await a.year()) === -44, 'an edited address is followed');
    await a.p.evaluate(() => { location.hash = '#y=1804&open=ruler:Q71084/Q517/1804'; });
    await until(async () => /Napoleon/.test(await a.sheet() || ''), 'a link to a ruler');
    await a.done();
  },
  async search() {
    const { p, done } = await open('#y=1812');
    const s = (q) => p.evaluate((x) => orbis.search(x), q);
    assert.equal((await s('world war 2'))[0], 'World War II'); assert.equal((await s('ww1'))[0], 'World War I');
    assert.equal((await s('hundred years war'))[0], "Hundred Years' War"); assert.ok((await s('serbian ottoman')).length);
    const fr = await s('kingdom of france'); assert.equal(fr.filter((x) => x === 'Kingdom of France').length, 1);
    assert.ok((await s('france')).indexOf('Kingdom of France') < (await s('france')).indexOf('France Antarctique'));
    assert.ok((await s('alliance between')).length > 5, 'alliances can be found'); assert.equal((await s('lodz'))[0].normalize(), 'Lodz');
    await until(() => p.evaluate(() => { document.querySelector('#btn-search').click(); return !!orbis.RUL; }), 'rulers'); assert.match(await p.evaluate(() => { orbis.search('napoleon'); return document.querySelector('#results').textContent; }), /^\S*Napoleon1804–1814Ruler, First French Empire/);
    assert.match(await p.evaluate(() => { orbis.search('44 bc'); return document.querySelector('#results').textContent; }), /Go to 44 BC/);
    await done();
  },
  async failures() {
    // no WebGL: say so
    const g = await open('', { wait: false, args: ['--disable-gpu', '--disable-webgl', '--disable-webgl2', '--disable-3d-apis'] });
    await until(() => g.p.evaluate(() => /WebGL/.test(document.querySelector('#splash .sub')?.textContent)), 'a message without WebGL', 15000);
    await g.p.context().browser().close();
    // an era that can't be fetched: a few tries, a message, and a tap that tries again
    let n = 0, broken = true;
    const e = await open('#y=1812', { pre: (p) => p.route('**/borders/c*.topo.json*', (r) => { if (!/c\d+/.test(r.request().url())) return r.continue(); n++; return broken ? r.abort() : r.continue(); }), wait: false });
    await until(() => e.p.evaluate(() => /Tap to try again/.test(document.querySelector('#loading').textContent) && !document.querySelector('#loading').hidden), 'the message about borders', 45000);
    const tries = n; await e.p.waitForTimeout(4000); assert.ok(n - tries <= 4, `keeps asking after giving up: ${n - tries} more in 4 s`);
    broken = false; await e.p.evaluate(() => document.querySelector('#loading').click());
    await until(() => e.p.evaluate(() => orbis.S.chunk >= 0), 'a tap loads it', 20000);
    await e.done();
  },
  async layout() {
    for (const [w, h, hash] of [[320, 568, '#y=-3400'], [390, 760, '#y=1942'], [844, 390, '#y=1942&open=year:'], [1280, 760, '#y=1942&open=year:']]) {
      const { p, done } = await open(hash, { w, h });
      await p.waitForTimeout(700);
      const r = await p.evaluate(() => { const b = (q) => document.querySelector(q).getBoundingClientRect(); return { play: b('#play').right, prev: b('#prev').left, sheet: document.querySelector('#sheet').hidden ? null : [b('#sheet').left, b('#sheet').width, b('#sheet').height],
        kick: document.querySelector('.lead-in') && b('.lead-in').top < b('#sheet .sheet-title').top, pop: getComputedStyle(document.querySelector('[data-layer=pop]').closest('label')).display }; });
      assert.ok(r.play <= w && r.prev >= 0, `${w}px: the year row fits (${r.prev}–${r.play})`);
      assert.equal(r.pop, 'none', 'no switch for population data that isn’t there');
      if (r.sheet) { assert.ok(r.sheet[2] > 250, `${w}×${h}: the sheet shows something (${r.sheet[2]}px)`); assert.ok(r.sheet[0] < 40 && r.sheet[1] < w / 2, 'as a side panel'); assert.ok(r.kick, '“The world in” comes before the year'); }
      await done();
    }
  },
  // A new version of the data must never be mixed with the old one, in the cache or half way through a deploy.
  async sw() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbis-'));
    for (const f of ['index.html', 'app.js', 'data-versions.js', 'style.css', 'sw.js', 'decode-worker.js', 'manifest.webmanifest', 'icons', 'vendor', 'fonts', 'data']) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
    const stamp = () => execFileSync('python3', [path.join(ROOT, 'build/data_versions.py'), dir]);
    stamp();
    const s = await serve(dir), a = await open('#y=1812', { url: s.url, sw: 'allow' }), { p } = a;
    await p.evaluate(() => navigator.serviceWorker.ready); await p.reload(); await p.waitForFunction(() => navigator.serviceWorker.controller && window.orbis?.S.chunk >= 0);
    // "deploy": one more polity row at the top would shift every index; here a name is marked
    const f = path.join(dir, 'data/polities.json'), P = JSON.parse(fs.readFileSync(f)); P.names[0][0] = 'NEW VERSION'; fs.writeFileSync(f, JSON.stringify(P));
    // a tab still on the old version asks for the old file: it gets that or nothing, never the new one
    const got = await p.evaluate(async () => { for (const k of await caches.keys()) if (k === 'orbis-data') await caches.delete(k); const r = await fetch('data/polities.json?v=' + ORBIS_DATA['data/polities.json']); return [r.status, (await r.text()).includes('NEW VERSION')]; });
    assert.deepEqual(got, [409, false]);
    stamp(); fs.writeFileSync(path.join(dir, 'sw.js'), fs.readFileSync(path.join(dir, 'sw.js'), 'utf8').replace("'orbis-v1'", "'orbis-v2'"));
    await until(async () => { await p.reload(); await p.waitForFunction(() => window.orbis?.S.chunk >= 0); return p.evaluate(() => orbis.P.names[0][0] === 'NEW VERSION'); }, 'the new version arrives', 25000);
    // the app reloads itself when a new worker takes over just after opening: let that finish first
    const worker = () => p.evaluate(async () => { const g = await navigator.serviceWorker.getRegistration(), c = navigator.serviceWorker.controller; return { installing: g?.installing?.state, waiting: g?.waiting?.state, active: g?.active?.state, controller: c?.state, same: g?.active === c, caches: (await caches.keys()).filter((k) => /-v\d/.test(k)), open: Math.round(performance.now()) }; }).catch((e) => ({ error: e.message.slice(0, 80) }));
    let w; await until(async () => { w = await worker(); return !w.error && !w.installing && !w.waiting && w.active === 'activated' && w.same && w.caches.includes('orbis-v2'); }, 'the new worker takes over', 25000).catch((e) => { e.message += ' ' + JSON.stringify(w); throw e; });
    await p.waitForTimeout(500); await p.reload(); await p.waitForFunction(() => window.orbis?.S.chunk >= 0);
    await p.evaluate(() => navigator.serviceWorker.controller.postMessage('tidy'));
    await until(() => p.evaluate(async () => !(await caches.keys()).includes('orbis-v1')), 'the old version’s cache is cleared');
    const urls = await p.evaluate(async () => (await (await caches.open('orbis-data')).keys()).map((r) => r.url).filter((u) => u.includes('polities.json')));
    assert.equal(urls.length, 1, 'the old copy is gone'); assert.ok(urls[0].endsWith(await p.evaluate(() => ORBIS_DATA['data/polities.json'])));
    // two saves at once: both finish, and the second one's wishes are met too
    const r = await p.evaluate(async () => { const ask = (m) => new Promise((res) => { const c = new MessageChannel(); c.port1.onmessage = (e) => e.data.finished && res(e.data); navigator.serviceWorker.controller.postMessage(m, [c.port2]); }); return Promise.all([ask({ type: 'warm' }), ask({ type: 'warm' })]); });
    assert.equal(r.length, 2); assert.equal(r[1].failed, 0);
    await p.context().setOffline(true); await p.reload(); await p.waitForFunction(() => window.orbis?.S.chunk >= 0 && orbis.E); assert.equal(await p.evaluate(() => orbis.P.names[0][0]), 'NEW VERSION', 'and it all works offline');
    await a.done(); s.close(); fs.rmSync(dir, { recursive: true });
  },
};

const want = process.argv.slice(2), names = want.length ? want : Object.keys(T);
let bad = 0;
for (const n of names) {
  const t = Date.now();
  try { await T[n](); console.log(`ok    ${n} (${((Date.now() - t) / 1000).toFixed(1)} s)`); }
  catch (e) { bad++; console.log(`FAIL  ${n}: ${e.message}\n${(e.stack || '').split('\n').filter((l) => l.includes('app.mjs')).slice(0, 3).join('\n')}`); }
}
site.close();
process.exit(bad ? 1 : 0);
