#!/usr/bin/env python3
"""Build Orbis border data from one or more sources listed in build/sources.json.

Usage: python3 build/borders.py            (reads build/sources.json)
Needs: shapely, and mapshaper on PATH (npm i -g mapshaper) or MAPSHAPER env var.

How sources combine
  Sources are applied in priority order (lowest first). A higher-priority source
  "wins" inside its year window and region: lower-priority shapes are cut away
  there (and kept unchanged outside it), then its own shapes are added. So a
  detailed atlas of, say, Europe 1789–1815 can replace Cliopatria for just
  that place and period. See build/SOURCES.md.

Outputs (under data/):
  polities.json          one row per record + a name table + source credits
  borders/cNN.topo.json  simplified geometry split into time chunks (TopoJSON)
"""
import json, os, subprocess, sys, tempfile, math, urllib.request, zipfile, io
from collections import defaultdict
from shapely.geometry import shape, mapping
from shapely.ops import polylabel, unary_union
from shapely.strtree import STRtree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data')
CACHE = os.path.join(ROOT, 'build', 'cache')
MAPSHAPER = os.environ.get('MAPSHAPER', 'mapshaper')

# Era chunks [start, end) — finer where history is denser.
CHUNKS = [-3400, -1500, -500, 0, 300, 500, 650, 800, 900, 1000, 1100, 1200, 1300, 1400, 1475, 1550, 1625, 1700, 1750, 1800, 1835, 1870, 1895, 1920, 1950, 1985, 2025]
NCOLORS = 10
DEFAULT_FIELDS = {'name': 'Name', 'from': 'FromYear', 'to': 'ToYear', 'type': 'Type', 'wikipedia': 'Wikipedia',
                  'wikidata': 'Wikidata', 'memberOf': 'MemberOf', 'components': 'Components'}

cfg = json.load(open(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'build', 'sources.json')))


def read_geojson(path_or_url):
    """Local path (relative to repo) or URL; .zip archives must contain one .geojson."""
    if path_or_url.startswith('http'):
        os.makedirs(CACHE, exist_ok=True)
        local = os.path.join(CACHE, path_or_url.rsplit('/', 1)[-1])
        if not os.path.exists(local):
            print('  downloading', path_or_url, flush=True)
            urllib.request.urlretrieve(path_or_url, local)
        path_or_url = local
    path = path_or_url if os.path.isabs(path_or_url) else os.path.join(ROOT, path_or_url)
    if path.endswith('.zip'):
        with zipfile.ZipFile(path) as z:
            name = next(n for n in z.namelist() if n.endswith('.geojson') and not n.startswith('__'))
            return json.load(io.TextIOWrapper(z.open(name), encoding='utf-8'))['features']
    return json.load(open(path, encoding='utf-8'))['features']


def load_source(src):
    """Normalise a source into records: dict(name, f, t, type, wiki, qid, member, comp, geom, src)."""
    fields = {**DEFAULT_FIELDS, **src.get('fields', {})}
    files = src.get('files') or [{'path': src['path']}]
    recs = []
    for fl in files:
        for ft in read_geojson(fl['path']):
            p = ft['properties'] or {}
            g = ft['geometry']
            name = p.get(fields['name'])
            if not g or not name:
                continue
            f = fl.get('from', p.get(fields['from']))
            t = fl.get('to', p.get(fields['to']))
            if f is None or t is None:
                raise SystemExit(f"{src['id']}: feature '{name}' has no years — set from/to on the file entry")
            geom = shape(g)
            if not geom.is_valid:
                geom = geom.buffer(0)
            if geom.is_empty or geom.geom_type not in ('Polygon', 'MultiPolygon'):
                continue
            recs.append(dict(name=str(name), f=int(f), t=int(t),
                             type=(p.get(fields['type']) or src.get('type', 'POLITY')).upper(),
                             wiki=p.get(fields['wikipedia']) or '', qid=p.get(fields['wikidata']) or '',
                             member=(p.get(fields['memberOf']) or ''), comp=(p.get(fields['components']) or ''),
                             geom=geom, src=src['id']))
    return recs


def _groupby_window(recs):
    out = defaultdict(list)
    for r in recs:
        out[(r['f'], r['t'])].append(r)
    return out


# Base first, then overrides by priority; gap fillers ("mode": "fill") run last.
sources = sorted(cfg['borders'], key=lambda s: (s.get('mode') == 'fill', s.get('priority', 0)))
records = []
credits = []
for src in sources:
    print('source', src['id'], flush=True)
    recs = load_source(src)
    credits.append({k: src.get(k, '') for k in ('id', 'title', 'license', 'url', 'homepage')})
    if not records:
        records = recs
        print(f'  {len(recs)} records (base)')
        continue
    if src.get('mode') == 'fill':
        # Gap filler: keep only what lies outside everything already mapped in the same years.
        # Shapes mostly covered already (>60%) are dropped, so states aren't drawn twice.
        base = [r for r in records if r['type'] != 'RELATION']
        simp = [r['geom'].simplify(0.02) for r in base]
        tree = STRtree(simp)
        added = 0
        for (fa, fb), group in sorted(_groupby_window(recs).items()):
            idx = [i for i in tree.query(unary_union([r['geom'].envelope for r in group]))
                   if base[i]['f'] <= fb and base[i]['t'] >= fa]
            cover = unary_union([simp[i] for i in idx]).buffer(0.05) if idx else None
            for r in group:
                g = r['geom'] if cover is None else r['geom'].difference(cover)
                if g.geom_type == 'GeometryCollection':
                    g = unary_union([x for x in g.geoms if x.geom_type in ('Polygon', 'MultiPolygon')])
                if g.is_empty or g.area < 0.4 * r['geom'].area or g.area < 0.2:
                    continue
                if g.geom_type == 'MultiPolygon':  # drop crumbs left along borders
                    parts = [x for x in g.geoms if x.area > 0.05]
                    if not parts:
                        continue
                    g = unary_union(parts)
                records.append({**r, 'geom': g, 'type': src.get('type', 'PEOPLE')})
                added += 1
        print(f'  {len(recs)} records, {added} fill gaps')
        continue
    a = src.get('from', min(r['f'] for r in recs))
    b = src.get('to', max(r['t'] for r in recs))
    reg = src.get('region', 'auto')
    if reg == 'world':
        region = None
    elif reg == 'auto':
        region = unary_union([r['geom'] for r in recs]).buffer(0.02)
    else:
        region = unary_union([shape(ft['geometry']) for ft in read_geojson(reg)]).buffer(0)
    kept = []
    cut = 0
    for r in records:
        if r['t'] < a or r['f'] > b:
            kept.append(r); continue
        if r['f'] < a:
            kept.append({**r, 't': a - 1})
        if r['t'] > b:
            kept.append({**r, 'f': b + 1})
        if region is not None:
            rest = r['geom'].difference(region)
            if not rest.is_empty and rest.area > 1e-4:
                if rest.geom_type == 'GeometryCollection':
                    rest = unary_union([g for g in rest.geoms if g.geom_type in ('Polygon', 'MultiPolygon')])
                kept.append({**r, 'f': max(r['f'], a), 't': min(r['t'], b), 'geom': rest})
                continue
        cut += 1
    for r in recs:
        if r['t'] >= a and r['f'] <= b:
            kept.append({**r, 'f': max(r['f'], a), 't': min(r['t'], b)})
    records = kept
    print(f'  {len(recs)} records override {a}..{b} ({reg}); {cut} lower-priority records replaced')

feats = [{'type': 'Feature', 'geometry': mapping(r['geom']),
          'properties': {'Name': r['name'], 'FromYear': r['f'], 'ToYear': r['t'], 'Type': r['type'], 'Wikipedia': r['wiki'],
                         'Wikidata': r['qid'], 'MemberOf': r['member'], 'Components': r['comp'], 'Area': r['geom'].area, 'Src': r['src']}}
         for r in records]
src_index = {s['id']: i for i, s in enumerate(sources)}
print('records', len(feats))

# ---------- names, kinds, groups ----------
def strip(n):
    return n[1:-1] if n.startswith('(') and n.endswith(')') else n

names, name_idx = [], {}
def nid(name, wiki, qid):
    if name not in name_idx:
        name_idx[name] = len(names)
        names.append([strip(name), wiki or '', qid or ''])
    e = names[name_idx[name]]
    if wiki and not e[1]: e[1] = wiki
    if qid and not e[2]: e[2] = qid
    return name_idx[name]

# Area in km² (approx., equal-area scaling by latitude) for label priority.
def km2(g):
    lat = g.centroid.y
    return g.area * (111.32 ** 2) * max(0.05, math.cos(math.radians(lat)))

rows = []
geoms = []
for i, f in enumerate(feats):
    p = f['properties']
    kind = 2 if p['Type'] == 'RELATION' else 3 if p['Type'] == 'PEOPLE' else (1 if p['Name'].startswith('(') else 0)
    member = (p.get('MemberOf') or '').split(';')[0].strip()
    group = member if (kind == 0 and member) else p['Name']
    g = records[i]['geom']
    geoms.append(g)
    rows.append(dict(i=i, name=p['Name'], n=nid(p['Name'], p.get('Wikipedia'), p.get('Wikidata')),
                     f=p['FromYear'], t=p['ToYear'], k=kind, group=group,
                     m=(nid(member, '', '') if member else -1), a=int(km2(g)), s=src_index[p['Src']],
                     comp=[nid(c.strip(), '', '') for c in (p.get('Components') or '').split(';') if c.strip()] if kind == 2 else []))

# ---------- label points ----------
for r, g in zip(rows, geoms):
    if g is None or g.is_empty:
        r['lp'] = None; continue
    part = max(g.geoms, key=lambda x: x.area) if g.geom_type == 'MultiPolygon' else g
    try:
        pt = polylabel(part, tolerance=max(0.01, math.sqrt(part.area) / 50))
    except Exception:
        pt = part.representative_point()
    r['lp'] = (round(pt.x, 3), round(pt.y, 3))

# ---------- colours: greedy graph colouring of groups that ever touch ----------
print('computing adjacency')
adj = defaultdict(set)
cand = [j for j, r in enumerate(rows) if r['k'] != 2 and geoms[j] is not None]
simp = [geoms[j].simplify(0.05) for j in cand]
tree = STRtree(simp)
for a_pos, j in enumerate(cand):
    ra = rows[j]
    for b_pos in tree.query(simp[a_pos].buffer(0.05)):
        k = cand[b_pos]
        if k <= j: continue
        rb = rows[k]
        if rb['group'] == ra['group']: continue
        if rb['f'] > ra['t'] or ra['f'] > rb['t']: continue
        # composites only conflict with things outside them
        if ra['k'] == 1 or rb['k'] == 1: continue
        adj[ra['group']].add(rb['group']); adj[rb['group']].add(ra['group'])

size = defaultdict(int)
for r in rows:
    size[r['group']] = max(size[r['group']], r['a'])
color = {}
for gname in sorted(size, key=lambda g: (-len(adj[g]), -size[g])):
    used = {color[o] for o in adj[gname] if o in color}
    # prefer a stable hash-based colour if free, else first free
    pref = sum(map(ord, gname)) % NCOLORS
    choice = next((c for c in [pref] + list(range(NCOLORS)) if c not in used), pref)
    color[gname] = choice
for r in rows:
    r['c'] = color.get(r['group'], 0)
print('groups', len(size), 'max degree', max((len(v) for v in adj.values()), default=0))

# ---------- polities.json ----------
os.makedirs(os.path.join(OUT, 'borders'), exist_ok=True)
prow = []
for r in rows:
    lp = r['lp'] or (None, None)
    prow.append([r['n'], r['f'], r['t'], r['k'], r['c'], lp[0], lp[1], r['a'], r['m'], r['comp'], r['s']])
# hand-checked corrections to the sources' own Wikidata links (build/link_fixes.json)
sys.path.insert(0, os.path.join(ROOT, 'build'))
from apply_link_fixes import apply as apply_link_fixes
print(apply_link_fixes(names), 'links corrected', flush=True)
json.dump({'chunks': CHUNKS, 'sources': credits,
           'fields': ['name', 'from', 'to', 'kind', 'color', 'lon', 'lat', 'area', 'member', 'components', 'source'],
           'names': names, 'rows': prow},
          open(os.path.join(OUT, 'polities.json'), 'w'), separators=(',', ':'), ensure_ascii=False)

# ---------- simplify geometry (shared arcs) ----------
tmp = tempfile.mkdtemp()
slim = {'type': 'FeatureCollection', 'features': [
    {'type': 'Feature', 'properties': {'i': r['i']}, 'geometry': feats[r['i']]['geometry']}
    for r in rows if feats[r['i']]['geometry']]}
json.dump(slim, open(os.path.join(tmp, 'in.geojson'), 'w'))
print('simplifying')
subprocess.run([MAPSHAPER, '-i', os.path.join(tmp, 'in.geojson'),
                '-simplify', '5%', 'weighted', 'keep-shapes',
                '-o', os.path.join(tmp, 'simp.geojson'), 'precision=0.001'], check=True)
simpf = json.load(open(os.path.join(tmp, 'simp.geojson')))['features']

# ---------- split into chunks, convert each to TopoJSON ----------
for ci in range(len(CHUNKS) - 1):
    a, b = CHUNKS[ci], CHUNKS[ci + 1] - 1
    sel = []
    for f in simpf:
        r = rows[f['properties']['i']]
        if r['f'] <= b and r['t'] >= a and f['geometry']:
            sel.append({'type': 'Feature', 'geometry': f['geometry'],
                        'properties': {'i': r['i'], 'f': r['f'], 't': r['t'], 'k': r['k'], 'c': r['c']}})
    inp = os.path.join(tmp, f'c{ci}.geojson')
    json.dump({'type': 'FeatureCollection', 'features': sel}, open(inp, 'w'))
    outp = os.path.join(OUT, 'borders', f'c{ci:02d}.topo.json')
    subprocess.run([MAPSHAPER, '-i', inp, 'name=b', '-o', outp, 'format=topojson',
                    'quantization=200000'], check=True)
    print(f'chunk {ci} [{a},{b}] features {len(sel)} bytes {os.path.getsize(outp)}')
