#!/usr/bin/env python3
"""Build Orbis border data from Cliopatria (Seshat Global History Databank, CC BY 4.0).

Usage: python3 build/borders.py path/to/cliopatria.geojson
Needs: shapely, and mapshaper on PATH (npm i -g mapshaper) or MAPSHAPER env var.

Outputs (under data/):
  polities.json          one row per Cliopatria record + a name table
  borders/cNN.topo.json  simplified geometry split into time chunks (TopoJSON)
"""
import json, os, subprocess, sys, tempfile, math
from collections import defaultdict
from shapely.geometry import shape
from shapely.ops import polylabel
from shapely.strtree import STRtree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data')
MAPSHAPER = os.environ.get('MAPSHAPER', 'mapshaper')

# Era chunks [start, end) — finer where history is denser.
CHUNKS = [-3400, -500, 0, 500, 800, 1000, 1200, 1400, 1550, 1700, 1800, 1870, 1920, 2025]
NCOLORS = 10

src = sys.argv[1]
feats = json.load(open(src))['features']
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

rows = []
geoms = []
for i, f in enumerate(feats):
    p = f['properties']
    kind = 2 if p['Type'] == 'RELATION' else (1 if p['Name'].startswith('(') else 0)
    member = (p.get('MemberOf') or '').split(';')[0].strip()
    group = member if (kind == 0 and member) else p['Name']
    g = shape(f['geometry']) if f['geometry'] else None
    if g is not None and not g.is_valid:
        g = g.buffer(0)
    geoms.append(g)
    rows.append(dict(i=i, name=p['Name'], n=nid(p['Name'], p.get('Wikipedia'), p.get('Wikidata')),
                     f=p['FromYear'], t=p['ToYear'], k=kind, group=group,
                     m=(nid(member, '', '') if member else -1), a=int(p['Area'] or 0),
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
    prow.append([r['n'], r['f'], r['t'], r['k'], r['c'], lp[0], lp[1], r['a'], r['m']] + ([r['comp']] if r['comp'] else []))
json.dump({'chunks': CHUNKS,
           'fields': ['name', 'from', 'to', 'kind', 'color', 'lon', 'lat', 'area', 'member', 'components(relations only)'],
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
