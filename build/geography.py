#!/usr/bin/env python3
"""Build physical-geography layers from Natural Earth (public domain).

Usage: python3 build/geography.py   (downloads from the natural-earth-vector repo on GitHub)
Needs: shapely, mapshaper (MAPSHAPER env var or on PATH).

Writes data/base/land.json, lakes.json, rivers.json (shapes) and geo.json (named
regions — ranges, deserts, basins, plateaus, deltas… — seas, peaks and label points).
"""
import json, os, subprocess, tempfile, urllib.request
from shapely.geometry import shape, mapping
from shapely.ops import polylabel

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'base')
MAPSHAPER = os.environ.get('MAPSHAPER', 'mapshaper')
NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/{}.geojson'
tmp = tempfile.mkdtemp()


def get(name):
    p = os.path.join(tmp, name + '.geojson')
    if not os.path.exists(p):
        urllib.request.urlretrieve(NE.format(name), p)
    return p


def ms(*args):
    subprocess.run([MAPSHAPER, *args], check=True)


os.makedirs(OUT, exist_ok=True)
q = 'quantization=100000'
ms('-i', get('ne_50m_land'), '-simplify', '25%', 'keep-shapes', '-o', f'{OUT}/land.json', 'format=topojson', q)
ms('-i', get('ne_50m_lakes'), '-filter', 'scalerank<=3', '-filter-fields', 'name,scalerank,wikidataid', '-simplify', '30%',
   '-o', f'{OUT}/lakes.json', 'format=topojson', q)
ms('-i', get('ne_50m_rivers_lake_centerlines'), '-filter', 'scalerank<=5', '-filter-fields', 'name,scalerank',
   '-simplify', '30%', '-o', f'{OUT}/rivers.json', 'format=topojson', q)

# Named physical regions: a faint tint for some classes, and a label point for all.
REGION = {'Range/mtn': 'range', 'Desert': 'desert', 'Basin': 'basin', 'Plateau': 'plateau', 'Plain': 'plain',
          'Delta': 'delta', 'Valley': 'valley', 'Lowland': 'plain', 'Tundra': 'tundra', 'Wetlands': 'wetland',
          'Depression': 'basin', 'Pen/cape': 'peninsula', 'Geoarea': 'region', 'Isthmus': 'isthmus'}
TINT = {'range', 'desert', 'basin', 'plateau', 'delta', 'wetland', 'tundra'}
polys, points = [], []
for f in json.load(open(get('ne_50m_geography_regions_polys')))['features']:
    p = f['properties']; cls = REGION.get(p['FEATURECLA'])
    if not cls or not f['geometry']:
        continue
    g = shape(f['geometry']).buffer(0)
    part = max(g.geoms, key=lambda x: x.area) if g.geom_type == 'MultiPolygon' else g
    lp = polylabel(part, tolerance=0.05)
    rank = int(p.get('SCALERANK') or 5)
    points.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [round(lp.x, 2), round(lp.y, 2)]},
                   'properties': {'n': p.get('NAME_EN') or p['NAME'], 'c': cls, 'r': rank, 'q': p.get('WIKIDATAID') or ''}})
    if cls in TINT:
        polys.append({'type': 'Feature', 'geometry': mapping(g.simplify(0.08, preserve_topology=True)), 'properties': {'c': cls}})
for f in json.load(open(get('ne_50m_geography_marine_polys')))['features']:
    p = f['properties']
    if p['featurecla'] not in ('sea', 'gulf', 'bay', 'strait', 'ocean', 'channel', 'sound'):
        continue
    g = shape(f['geometry']).buffer(0)
    part = max(g.geoms, key=lambda x: x.area) if g.geom_type == 'MultiPolygon' else g
    lp = polylabel(part, tolerance=0.05)
    points.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [round(lp.x, 2), round(lp.y, 2)]},
                   'properties': {'n': p.get('name_en') or p['name'], 'c': 'ocean' if p['featurecla'] == 'ocean' else 'sea',
                                  'r': int(p.get('scalerank') or 5), 'q': p.get('wikidataid') or ''}})
for f in json.load(open(get('ne_10m_geography_regions_elevation_points')))['features']:
    p = f['properties']
    if p['featurecla'] not in ('mountain', 'depression', 'pass') or int(p['scalerank']) > 4:
        continue
    el = p.get('elevation')
    points.append({'type': 'Feature', 'geometry': f['geometry'],
                   'properties': {'n': p.get('name_en') or p['name'], 'c': 'peak' if p['featurecla'] != 'depression' else 'low',
                                  'r': int(p['scalerank']) + 2, 'e': int(el) if el not in (None, '') else None, 'q': p.get('wikidataid') or ''}})

json.dump({'type': 'FeatureCollection', 'features': polys}, open(f'{tmp}/tint.geojson', 'w'))
ms('-i', f'{tmp}/tint.geojson', '-o', f'{tmp}/tint.topo.json', 'format=topojson', q)
geo = {'tint': json.load(open(f'{tmp}/tint.topo.json')), 'labels': {'type': 'FeatureCollection', 'features': points}}
json.dump(geo, open(f'{OUT}/geo.json', 'w'), separators=(',', ':'), ensure_ascii=False)
print('geo:', len(polys), 'tinted regions,', len(points), 'labels,', os.path.getsize(f'{OUT}/geo.json'), 'bytes')
