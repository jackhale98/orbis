#!/usr/bin/env python3
# (re-run trigger)
"""Population density frames from HYDE 3.3 (Klein Goldewijk et al., Utrecht University, CC BY 4.0).

Runs in GitHub Actions. Finds the baseline population zips on Utrecht's Yoda data portal,
reads the 5-arc-minute population grids for a set of years, and writes one small
Web-Mercator image per year:
  data/hyde/pop_<year>.webp   (transparent where almost nobody lived)
  data/hyde/meta.json         {"years": [...], "bounds": [w, s, e, n]}
"""
import io, json, math, os, re, sys, time, urllib.request, urllib.parse, urllib.error, zipfile
from html.parser import HTMLParser
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'hyde')
CACHE = os.path.join(ROOT, 'build', 'cache', 'hyde')
# landing pages of the HYDE 3.3 publications; their "View contents" links lead to the files
ROOTS = ['https://public.yoda.uu.nl/geo/UU01/94FNH0.html', 'https://public.yoda.uu.nl/geo/UU01/AEZZIT.html',
         'https://public.yoda.uu.nl/geo/UU01/67UHB4.html']
UA = 'OrbisAtlasBuilder/1.0 (+https://github.com/jackhale98/orbis)'
YEARS = [-3000, -2000, -1000, 0] + list(range(100, 1800, 100)) + [1750, 1800, 1850, 1900, 1950, 2000, 2020]
YEARS = sorted(set(YEARS))
SIZE = 1024
MAXLAT = 85.0511287798
T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:6.0f}s]', *a, flush=True)


def get(url, binary=False):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    for k in range(4):
        try:
            with urllib.request.urlopen(req, timeout=600) as r:
                b = r.read()
                return b if binary else b.decode('utf-8', 'replace')
        except urllib.error.HTTPError as e:
            log('  fetch failed', url, e)
            if e.code in (403, 404, 410):
                return None
            time.sleep(5 * (k + 1))
        except Exception as e:
            log('  fetch failed', url, e)
            time.sleep(5 * (k + 1))
    return None


class Links(HTMLParser):
    def __init__(self):
        super().__init__(); self.links = []
    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            for k, v in attrs:
                if k == 'href' and v:
                    self.links.append(v)


def crawl():
    """Breadth-first walk of the public listing; returns {year: zip url} for population zips."""
    found = {}
    for root in ROOTS:
        # the landing page links to the data vault on another host; crawl under that link
        html = get(root)
        if not html:
            continue
        p = Links(); p.feed(html)
        vaults = [h for h in p.links if 'public.data.uu.nl' in h]
        log('landing', root, '->', vaults)
        if not vaults:
            continue
        start = vaults[0].replace(':443/', '/')
        if not start.endswith('/'):
            start += '/'
        scope = urllib.parse.unquote(start).lower()
        queue, seen = [(start, 0)], set()
        while queue:
            url, d = queue.pop(0)
            if url in seen or d > 5:
                continue
            seen.add(url)
            html = get(url)
            if html is None:
                continue
            p = Links(); p.feed(html)
            if d <= 1:
                log('listing', url, '->', len(html), 'chars;', len(p.links), 'links:', p.links[:60])
            if 'anubis' in html.lower() and 'href' not in html.lower():
                log('  blocked by bot protection at', url)
                continue
            for h in p.links:
                full = urllib.parse.urljoin(url, h).split('#')[0].replace(':443/', '/')
                if not urllib.parse.unquote(full).lower().startswith(scope) or full == url or h.startswith('#') or h.startswith('?'):
                    continue
                low = urllib.parse.unquote(full).lower()
                m = re.search(r'/(\d+)(ad|bc)_pop\.zip$', low)
                if m:
                    y = int(m.group(1)) * (-1 if m.group(2) == 'bc' else 1)
                    # prefer the baseline scenario over lower/upper estimates
                    rank = 0 if 'base' in low else 2 if ('lower' in low or 'upper' in low) else 1
                    if y not in found or rank < found[y][0]:
                        found[y] = (rank, full)
                elif (full.endswith('/') or '?' in full or full.endswith('.html')) and not low.endswith(('.zip', '.nc', '.pdf', '.txt', '.asc')) \
                        and not any(x in low for x in ('lower', 'upper', 'anthromes', 'netcdf')):
                    queue.append((full, d + 1))
        if found:
            log(len(found), 'population zips under', root)
            break
    return {y: u for y, (r, u) in found.items()}


def read_asc(raw):
    text = raw.decode('ascii', 'replace')
    lines = text.split('\n', 6)
    hdr = {}
    for ln in lines[:6]:
        k, v = ln.split()[:2]
        hdr[k.lower()] = float(v)
    data = np.array(lines[6].split(), dtype=np.float32)
    nc, nr = int(hdr['ncols']), int(hdr['nrows'])
    a = data[: nc * nr].reshape(nr, nc)
    a[a == hdr.get('nodata_value', -9999)] = 0
    return a, hdr


def density(zbytes, year):
    z = zipfile.ZipFile(io.BytesIO(zbytes))
    names = z.namelist()
    pick = next((n for n in names if os.path.basename(n).lower().startswith('popd')), None)
    if pick:
        a, h = read_asc(z.read(pick))
        return a, h
    pick = next((n for n in names if os.path.basename(n).lower().startswith('popc')), None)
    if not pick:
        raise ValueError('no population grid in ' + ', '.join(names))
    a, h = read_asc(z.read(pick))
    cs = h['cellsize']
    lat_top = h['yllcorner'] + cs * a.shape[0]
    lats = lat_top - cs * (np.arange(a.shape[0]) + 0.5)
    area = (6371.0 ** 2) * math.radians(cs) * np.abs(np.sin(np.radians(lats + cs / 2)) - np.sin(np.radians(lats - cs / 2)))
    return a / area[:, None], h


# atlas ramp: pale ochre where sparse, deep rust where crowded
STOPS = [(0.5, (222, 196, 140, 0)), (2, (214, 170, 100, 70)), (10, (201, 128, 66, 120)),
         (50, (178, 84, 44, 165)), (200, (140, 46, 28, 200)), (1000, (92, 20, 16, 225))]


def colour(d):
    ld = np.log10(np.maximum(d, 1e-6))
    xs = np.log10([s[0] for s in STOPS])
    out = np.zeros(d.shape + (4,), dtype=np.float32)
    for ch in range(4):
        out[..., ch] = np.interp(ld, xs, [s[1][ch] for s in STOPS], left=0, right=STOPS[-1][1][ch])
    out[d < STOPS[0][0]] = 0
    return out.astype(np.uint8)


def to_mercator(a, h):
    """Equirectangular grid -> SIZE x SIZE Web Mercator image (block mean then nearest sampling)."""
    cs = h['cellsize']
    nr, nc = a.shape
    # block-mean to 0.25° so small towns don't sparkle
    f = max(1, int(round(0.25 / cs)))
    nr2, nc2 = nr // f, nc // f
    a = a[: nr2 * f, : nc2 * f].reshape(nr2, f, nc2, f).mean(axis=(1, 3))
    cs2 = cs * f
    top = h['yllcorner'] + cs * nr
    left = h['xllcorner']
    ys = np.arange(SIZE) + 0.5
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * ys / SIZE))))
    rows = np.clip(((top - lat) / cs2).astype(int), 0, nr2 - 1)
    lon = -180 + 360 * (np.arange(SIZE) + 0.5) / SIZE
    cols = np.clip(((lon - left) / cs2).astype(int), 0, nc2 - 1)
    return a[rows[:, None], cols[None, :]]


def main():
    os.makedirs(OUT, exist_ok=True); os.makedirs(CACHE, exist_ok=True)
    urls = crawl()
    if not urls:
        raise SystemExit('No HYDE population zips found — the portal layout or access rules may have changed (see log above).')
    log('available years', sorted(urls)[:8], '…', sorted(urls)[-5:])
    done = []
    for y in YEARS:
        u = urls.get(y)
        if not u:
            log('  no grid for', y); continue
        z = get(u, binary=True)
        if not z:
            continue
        try:
            d, h = density(z, y)
        except Exception as e:
            log('  could not read', u, e); continue
        img = colour(to_mercator(d, h))
        Image.fromarray(img, 'RGBA').save(os.path.join(OUT, f'pop_{y}.webp'), 'WEBP', quality=72, method=6)
        done.append(y)
        log(f'  {y}: max density {float(d.max()):.0f}/km², total ~{float((d > 0).sum())} cells, '
            f'{os.path.getsize(os.path.join(OUT, f"pop_{y}.webp"))} bytes')
    if not done:
        raise SystemExit('No frames written')
    json.dump({'years': done, 'bounds': [-180, -MAXLAT, 180, MAXLAT],
               'credit': 'HYDE 3.3, Klein Goldewijk et al., Utrecht University (CC BY 4.0)'},
              open(os.path.join(OUT, 'meta.json'), 'w'))
    log('wrote', len(done), 'frames')


main()
