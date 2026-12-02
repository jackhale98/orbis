#!/usr/bin/env python3
"""What came before and after each polity, and who held its land over time.

Run after borders.py (reads data/polities.json and data/borders/*.topo.json; no network).
Writes data/lineage.json:
  {"b": {name: [[name, share], ...]},   predecessors: held most of its land the year before it appeared
   "a": {name: [[name, share], ...]},   successors: held most of its land the year after it ended
   "l": {name: [[name, from, to, realm], ...]}}  everyone whose territory covered its heartland
       (its label point), through all of time; realm = the empire it was part of, or -1
`share` is the percentage of the polity's land that the other one covered.
"""
import json, os, sys, glob
from collections import defaultdict
from shapely.strtree import STRtree
from shapely.geometry import Point

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import topo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = json.load(open(os.path.join(ROOT, 'data', 'polities.json')))
rows, names = P['rows'], P['names']

geom = {}
for path in sorted(glob.glob(os.path.join(ROOT, 'data', 'borders', 'c*.topo.json'))):
    for props, g in topo.features(path):
        geom.setdefault(props['i'], g)
print(len(geom), 'shapes')

# units and peoples only (composites duplicate their members; relations aren't land)
ids = [i for i in geom if rows[i][3] in (0, 3)]
gs = [geom[i] for i in ids]
tree = STRtree(gs)
by_name = defaultdict(list)
for i in ids:
    by_name[rows[i][0]].append(i)


def land_at(n, y):
    """Union-free list of n's shapes active in year y."""
    return [geom[i] for i in by_name[n] if rows[i][1] <= y <= rows[i][2]]


def neighbours_in_time(n, y, area_n, shapes):
    """Other polities active in year y covering the shapes; -> {name: covered area}."""
    cover = defaultdict(float)
    for s in shapes:
        for k in tree.query(s):
            i = ids[k]
            r = rows[i]
            if r[0] == n or not (r[1] <= y <= r[2]):
                continue
            if names[r[0]][0] == names[n][0]:
                continue
            try:
                a = gs[k].intersection(s).area
            except Exception:
                continue
            if a > 0:
                cover[r[0]] += a
    return cover


def ranked(cover, total, other_area):
    out = []
    for m, a in cover.items():
        share = a / total if total else 0
        if share >= 0.08 or (other_area.get(m) and a / other_area[m] >= 0.3):
            out.append([m, round(share * 100)])
    return sorted(out, key=lambda x: -x[1])[:8]


def area_of(m, y):
    return sum(g.area for g in land_at(m, y))


before, after, lineage = {}, {}, {}
for n, lst in by_name.items():
    f = min(rows[i][1] for i in lst); t = max(rows[i][2] for i in lst)
    first = land_at(n, f); last = land_at(n, t)
    a0 = sum(g.area for g in first); a1 = sum(g.area for g in last)
    if a0 > 0:
        cov = neighbours_in_time(n, f - 1, a0, first)
        b = ranked(cov, a0, {m: area_of(m, f - 1) for m in cov})
        if b:
            before[n] = b
    if a1 > 0 and t < 2024:
        cov = neighbours_in_time(n, t + 1, a1, last)
        a = ranked(cov, a1, {m: area_of(m, t + 1) for m in cov})
        if a:
            after[n] = a
    # heartland through time: the label point of its largest shape
    # (the label point that lies inside its own territory for the most years)
    cands = [Point(rows[i][5], rows[i][6]) for i in lst if rows[i][5] is not None]
    if not cands:
        continue
    pt = max(cands, key=lambda p: sum(rows[i][2] - rows[i][1] + 1 for i in lst if geom[i].contains(p)))
    hits = sorted((rows[ids[k]][1], rows[ids[k]][2], rows[ids[k]][0], rows[ids[k]][8]) for k in tree.query(pt) if gs[k].contains(pt))
    seq = []
    for fa, ta, m, mem in hits:
        if seq and seq[-1][0] == m and fa <= seq[-1][2] + 1:
            seq[-1][2] = max(seq[-1][2], ta)
            if mem >= 0 and seq[-1][3] < 0:
                seq[-1][3] = mem
            continue
        # same polity reappearing after a gap, or overlapping claims, get their own line
        seq.append([m, fa, ta, mem])
    seq.sort(key=lambda s: (s[1], s[2]))
    # drop brief flickers (a year or two of occupation between longer holders), then re-merge
    seq = [s for k, s in enumerate(seq) if s[2] - s[1] >= 2 or s[0] == n or k in (0, len(seq) - 1)]
    merged = []
    for s in seq:
        if merged and merged[-1][0] == s[0] and s[1] <= merged[-1][2] + 4:
            merged[-1][2] = max(merged[-1][2], s[2]); continue
        merged.append(s)
    seq = merged
    if len(seq) > 1:
        lineage[n] = seq

out = {'b': {str(k): v for k, v in before.items()}, 'a': {str(k): v for k, v in after.items()},
       'l': {str(k): v for k, v in lineage.items()}}
path = os.path.join(ROOT, 'data', 'lineage.json')
json.dump(out, open(path, 'w'), separators=(',', ':'))
print('before', len(before), 'after', len(after), 'lineages', len(lineage), os.path.getsize(path), 'bytes')


def show(label):
    n = next(i for i, x in enumerate(names) if x[0] == label)
    print(label)
    print('  before:', [(names[m][0], s) for m, s in before.get(n, [])])
    print('  after: ', [(names[m][0], s) for m, s in after.get(n, [])])
    print('  land:  ', [(names[m][0], f, t) for m, f, t, _ in lineage.get(n, [])][:30])


for lab in ('Roman Republic', 'Byzantine Empire', 'Duchy of Aquitaine', 'Kingdom of Romania'):
    try:
        show(lab)
    except StopIteration:
        pass
