#!/usr/bin/env python3
"""City populations through time -> data/places/cities.json

Source: Reba, Reitsma & Seto (2016) "Spatializing 6,000 years of global urbanization from
3700 BC to AD 2000", Scientific Data 3:160034 — geocoded versions of Chandler (1987) and
Modelski (2003), published on figshare. Runs in GitHub Actions (needs open internet).

Each city becomes [name, lon, lat, [year, pop, year, pop, …]] with years ascending.
"""
import csv, io, json, os, re, sys, time, urllib.request
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'places', 'cities.json')
API = 'https://api.figshare.com/v2'
UA = {'User-Agent': 'OrbisAtlasBuilder/1.0 (https://github.com/jackhale98/orbis)'}
WANT = ['Chandler Population Data', 'Modelski Ancient Population Data', 'Modelski Modern Population Data']


def get(url, data=None):
    for k in range(4):
        try:
            req = urllib.request.Request(url, data=json.dumps(data).encode() if data else None,
                                         headers={**UA, 'Content-Type': 'application/json'})
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.read()
        except Exception as e:
            print('  retry', url, e, flush=True); time.sleep(5 * (k + 1))
    raise SystemExit('failed: ' + url)


def find_article(title):
    hits = json.loads(get(f'{API}/articles/search', {'search_for': f'"{title}"', 'page_size': 20}))
    for h in hits:
        if h.get('title', '').strip().lower() == title.lower():
            return h['id']
    for h in hits:
        if all(w.lower() in h.get('title', '').lower() for w in title.split()[:2]):
            return h['id']
    return None


def year_of(col):
    m = re.match(r'^\s*(BC|AD|BCE|CE)?[ _]?(-?\d{1,4})\s*(BC|BCE|AD|CE)?\s*$', col, re.I)
    if not m:
        return None
    y = int(m.group(2))
    bc = (m.group(1) or m.group(3) or '').upper().startswith('B')
    return -abs(y) if bc else y


def parse(text, label):
    rd = csv.DictReader(io.StringIO(text))
    cols = rd.fieldnames or []
    low = {c.lower().strip(): c for c in cols}
    name = next((low[k] for k in ('city', 'name', 'cityname') if k in low), cols[0])
    lat = next(low[k] for k in low if k.startswith('lat'))
    lon = next(low[k] for k in low if k.startswith('lon') or k.startswith('lng'))
    ycols = [(c, year_of(c)) for c in cols if year_of(c) is not None]
    print(f'  {label}: {len(ycols)} year columns, e.g. {ycols[:3]} … {ycols[-2:]}', flush=True)
    out = []
    for r in rd:
        try:
            la, lo = float(r[lat]), float(r[lon])
        except (TypeError, ValueError):
            continue
        series = []
        for c, y in ycols:
            v = (r.get(c) or '').replace(',', '').strip()
            if v:
                try:
                    series.append((y, float(v)))
                except ValueError:
                    pass
        if series:
            out.append((r[name].strip(), lo, la, series))
    return out


credits, cities = [], defaultdict(lambda: {'name': None, 'lon': 0, 'lat': 0, 'pts': {}})
for title in WANT:
    aid = find_article(title)
    if not aid:
        print('not found:', title, flush=True); continue
    art = json.loads(get(f'{API}/articles/{aid}'))
    lic = (art.get('license') or {}).get('name', 'unknown')
    credits.append({'title': art.get('title'), 'license': lic, 'doi': art.get('doi'), 'url': art.get('url_public_html')})
    print(f'{title}: article {aid}, license {lic}', flush=True)
    for f in art.get('files', []):
        if not f['name'].lower().endswith('.csv'):
            continue
        raw = get(f['download_url']).decode('utf-8-sig', errors='replace')
        for nm, lo, la, series in parse(raw, f['name']):
            key = (nm.lower(), round(lo, 1), round(la, 1))
            c = cities[key]
            c['name'], c['lon'], c['lat'] = nm, lo, la
            for y, p in series:
                c['pts'].setdefault(y, []).append(p)

rows = []
for c in cities.values():
    pts = sorted((y, sum(v) / len(v)) for y, v in c['pts'].items())
    flat = [x for y, p in pts for x in (y, round(p))]
    rows.append([c['name'], round(c['lon'], 3), round(c['lat'], 3), flat])
rows.sort(key=lambda r: -max(r[3][1::2]))
if not rows:
    raise SystemExit('no cities parsed')
mx = rows[0]
print(f'{len(rows)} cities; largest value {max(mx[3][1::2])} ({mx[0]}); sample {rows[0][:3]} {rows[0][3][:10]}', flush=True)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump({'built': time.strftime('%Y-%m-%d'), 'sources': credits,
           'note': 'Reba, Reitsma & Seto 2016, Scientific Data 3:160034 (Chandler 1987; Modelski 2003)',
           'fields': ['name', 'lon', 'lat', 'series [year, population, …]'], 'cities': rows},
          open(OUT, 'w'), separators=(',', ':'), ensure_ascii=False)
print('wrote', OUT, os.path.getsize(OUT), flush=True)
