#!/usr/bin/env python3
"""Ancient places from the Pleiades gazetteer (CC BY) -> data/places/pleiades.json

Usage: python3 build/places.py PATH_TO/pleiades.datasets/data/gis
       (clone https://github.com/isawnyu/pleiades.datasets — the data/gis folder is enough)

Keeps precisely-located settlements, forts, ports and sanctuaries that have a date range,
ranked by how much Pleiades knows about them (names + connections) so the app can show the
best-known places first when zoomed out.
"""
import csv, json, os, sys
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = sys.argv[1]
csv.field_size_limit(10 ** 9)


def rows(name):
    with open(os.path.join(src, name), encoding='utf-8-sig') as f:
        yield from csv.DictReader(f)


KEEP = {  # Pleiades place type -> our short code
    'settlement': 's', 'urban': 's', 'polis': 's', 'city': 's', 'township': 's', 'village': 'v',
    'fort': 'f', 'fortress': 'f', 'castellum': 'f', 'fortified-settlement': 'f',
    'port': 'p', 'harbor': 'p', 'anchorage': 'p',
    'temple': 't', 'temple-2': 't', 'sanctuary': 't', 'oracle': 't', 'monastery': 't',
    'oasis': 'o',
}
PRIORITY = 'sfptov'  # if a place has several types, the first in this order wins

types = defaultdict(set)
for r in rows('places_place_types.csv'):
    if r['place_type'] in KEEP:
        types[r['place_id']].add(KEEP[r['place_type']])

span = {}
for r in rows('location_points.csv'):
    a, b = r.get('year_after_which'), r.get('year_before_which')
    if not a or not b:
        continue
    a, b = int(float(a)), int(float(b))
    lo, hi = span.get(r['place_id'], (a, b))
    span[r['place_id']] = (min(lo, a), max(hi, b))

score = defaultdict(int)
for r in rows('names.csv'):
    score[r['place_id']] += 1
for r in rows('connections.csv'):
    for k in ('place_id', 'connects_to', 'source', 'target'):
        v = r.get(k, '')
        if v:
            score[v.rsplit('/', 1)[-1]] += 1

out = []
for r in rows('places.csv'):
    pid = r['id']
    if pid not in types or r['location_precision'] != 'precise' or pid not in span:
        continue
    try:
        lat, lon = float(r['representative_latitude']), float(r['representative_longitude'])
    except ValueError:
        continue
    code = next(c for c in PRIORITY if c in types[pid])
    a, b = span[pid]
    out.append([r['title'].strip(), round(lon, 3), round(lat, 3), a, b, code, score[pid], int(pid)])

# Tier by rank: 0 = shown from far out, 1 = regional zoom, 2 = close zoom.
out.sort(key=lambda x: -x[6])
for i, x in enumerate(out):
    x[6] = 0 if i < 400 else 1 if i < 3000 else 2
os.makedirs(os.path.join(ROOT, 'data', 'places'), exist_ok=True)
dst = os.path.join(ROOT, 'data', 'places', 'pleiades.json')
json.dump({'source': 'Pleiades gazetteer of ancient places (CC BY) — https://pleiades.stoa.org',
           'fields': ['name', 'lon', 'lat', 'from', 'to', 'type s/v/f/p/t/o', 'tier 0-2', 'pleiades id'],
           'places': out}, open(dst, 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(out), 'places ->', dst, os.path.getsize(dst), 'bytes')
