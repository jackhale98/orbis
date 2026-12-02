#!/usr/bin/env python3
"""Roman roads from Itiner-e (de Soto, Pažout, Brughmans et al. 2025, CC BY 4.0).

Runs in GitHub Actions (needs Zenodo). Writes data/roads/roads.json: a slim GeoJSON with
  t  1 main road, 2 secondary road
  c  1 certain, 2 conjectured, 3 hypothetical course
  n  road name, when the dataset gives one
  y  first year the road lies inside Roman territory on our map (never before 312 BCE),
     or its recorded construction date if later
  e  last year it does, or its recorded end date
  b  who built it, when recorded (e.g. "Claudius (46 CE)")
The dataset shows the network around 150 CE; giving each road the year Rome first held the
ground under it lets the network grow with the empire as the timeline plays.
"""
import json, os, re, sys, urllib.request, collections, glob
from shapely.geometry import shape, mapping
from shapely.strtree import STRtree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import topo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = 'https://zenodo.org/records/17122148/files/itinere_roads.geojson?download=1'
CACHE = os.path.join(ROOT, 'build', 'cache', 'itinere_roads.geojson')
OUT = os.path.join(ROOT, 'data', 'roads', 'roads.json')
ROMAN = {'Roman Republic', 'Roman Empire', 'Eastern Roman Empire', 'Western Roman Empire', 'Byzantine Empire'}
FIRST = -312   # Via Appia

os.makedirs(os.path.dirname(CACHE), exist_ok=True)
if not os.path.exists(CACHE):
    print('downloading', URL, flush=True)
    req = urllib.request.Request(URL, headers={'User-Agent': 'OrbisAtlasBuilder/1.0 (https://github.com/jackhale98/orbis)'})
    with urllib.request.urlopen(req, timeout=600) as r, open(CACHE, 'wb') as f:
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            f.write(b)
gj = json.load(open(CACHE, encoding='utf-8'))
feats = gj['features']
print(len(feats), 'features; crs', gj.get('crs'))

# ---- find the fields (documented in the Zenodo "Data field description"; matched loosely) ----
keys = collections.Counter(k for f in feats[:2000] for k in (f.get('properties') or {}))
print('fields:', dict(keys))
for k in keys:
    vals = collections.Counter(str((f['properties'] or {}).get(k))[:40] for f in feats)
    if len(vals) < 25:
        print(f'  {k}: {dict(vals.most_common(12))}')
    else:
        print(f'  {k}: {len(vals)} distinct, e.g. {[v for v, _ in vals.most_common(4)]}')


def find(pred):
    for k in keys:
        vs = {str((f['properties'] or {}).get(k)).lower() for f in feats[:5000]}
        if pred(k.lower(), vs):
            return k
    return None


K_TYPE = 'Type' if 'Type' in keys else find(lambda k, vs: any('main' in v for v in vs) and any('second' in v for v in vs))
K_CERT = 'Segment_s' if 'Segment_s' in keys else find(lambda k, vs: any('conject' in v or 'hypoth' in v for v in vs))
K_NAME = 'Name' if 'Name' in keys else find(lambda k, vs: k in ('name', 'road_name', 'nom', 'label') or ('name' in k and len(vs) > 50))
print('type field:', K_TYPE, '| certainty field:', K_CERT, '| name field:', K_NAME)


def kind(v):
    v = str(v or '').lower()
    return 1 if 'main' in v else 2 if 'second' in v else 2


def cert(v):
    v = str(v or '').lower()
    return 1 if v.startswith('cert') or v == 'known' else 3 if 'hypoth' in v else 2


def merc_to_lonlat(x, y, ellipsoidal=True):
    """World Mercator (EPSG:3395, WGS84 ellipsoid) or Web Mercator (3857) metres -> degrees."""
    import math
    a, e = 6378137.0, 0.0818191908426
    lon = math.degrees(x / a)
    t = math.exp(-y / a)
    phi = math.pi / 2 - 2 * math.atan(t)
    if ellipsoidal:
        for _ in range(8):
            es = e * math.sin(phi)
            phi = math.pi / 2 - 2 * math.atan(t * ((1 - es) / (1 + es)) ** (e / 2))
    return (lon, math.degrees(phi))


ELLIPSOIDAL = '3395' in json.dumps(gj.get('crs') or {})


# ---- Roman territory over time, from our own border chunks ----
P = json.load(open(os.path.join(ROOT, 'data', 'polities.json')))
roman_n = {i for i, n in enumerate(P['names']) if n[0] in ROMAN}
rgeoms, rspan, seen = [], [], set()
for path in sorted(glob.glob(os.path.join(ROOT, 'data', 'borders', 'c*.topo.json'))):
    for props, g in topo.features(path):
        i = props['i']
        if i in seen:
            continue
        r = P['rows'][i]
        if r[0] in roman_n and r[3] == 0 and r[2] >= -600 and r[1] <= 1500:
            seen.add(i); rgeoms.append(g.buffer(0.15)); rspan.append((r[1], r[2]))
tree = STRtree(rgeoms)
print(len(rgeoms), 'Roman territory shapes')

out, kinds, certs, years = [], collections.Counter(), collections.Counter(), []
for f in feats:
    g = f.get('geometry')
    if not g:
        continue
    geom = shape(g)
    c0 = geom.coords[0] if geom.geom_type == 'LineString' else geom.geoms[0].coords[0]
    if abs(c0[0]) > 360 or abs(c0[1]) > 90:      # Web Mercator metres -> degrees
        from shapely.ops import transform
        geom = transform(lambda x, y, z=None: merc_to_lonlat(x, y, ELLIPSOIDAL), geom)
    geom = geom.simplify(0.008, preserve_topology=False)
    if geom.is_empty:
        continue
    p = f.get('properties') or {}
    line = max(geom.geoms, key=lambda x: x.length) if geom.geom_type.startswith('Multi') else geom
    mid = line.interpolate(0.5, normalized=True)
    hits = [k for k in tree.query(mid) if rgeoms[k].contains(mid)]
    if hits:
        y0 = max(FIRST, min(rspan[k][0] for k in hits))
        y1 = max(rspan[k][1] for k in hits)
    else:
        y0, y1 = 14, 476    # outside our mapped Roman shapes: show for the high empire
    # the dataset's own dates (9999 = unknown): built no earlier than, abandoned by
    def num(k):
        try:
            v = float(p.get(k))
            return None if v >= 9999 else int(v)
        except (TypeError, ValueError):
            return None
    lo, hi = num('Lower_Date'), num('Upper_Date')
    if lo is not None:
        y0 = max(y0, lo)
    if hi is not None:
        y1 = min(y1, hi) if hits else hi
    years.append(y0)
    t, c = kind(p.get(K_TYPE)), cert(p.get(K_CERT))
    kinds[t] += 1; certs[c] += 1
    props = {'t': t, 'c': c, 'y': y0, 'e': y1}
    nm = str(p.get(K_NAME) or '').strip() if K_NAME else ''
    if nm and nm.lower() not in ('none', 'null', 'nan', 'unknown'):
        props['n'] = nm
    b = str(p.get('Cons_per_e') or '').strip()
    if b and b.lower() != 'none':
        props['b'] = b[:80]
    def rnd(o):
        if isinstance(o, (list, tuple)):
            if o and isinstance(o[0], (int, float)):
                return [round(o[0], 3), round(o[1], 3)]
            return [rnd(x) for x in o]
        return o
    gm = mapping(geom)
    out.append({'type': 'Feature', 'properties': props, 'geometry': {'type': gm['type'], 'coordinates': rnd(gm['coordinates'])}})

os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump({'type': 'FeatureCollection', 'features': out}, open(OUT, 'w'), separators=(',', ':'), ensure_ascii=False)
years.sort()
print(len(out), 'roads;', dict(kinds), dict(certs), 'first-year quartiles', [years[len(years) * q // 4] for q in range(4)] if years else [],
      os.path.getsize(OUT), 'bytes')
