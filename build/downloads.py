#!/usr/bin/env python3
"""Turn the app's compact data into tidy, documented downloads.

    python3 build/downloads.py <out_dir>        (the Pages workflow writes to _site/downloads)

Writes CSV tables and GeoJSON layers, one zip with everything, a README with every field
and licence, and manifest.json, which the app's "Download the data" list reads.
Years: negative numbers are BC, there is no year 0 (−1 is 1 BC, 1 is AD 1).
Sources with different licences are kept in separate files, so each file has one licence
(except where noted in the README).
"""
import csv, io, json, os, sys, zipfile, glob, datetime
from shapely.geometry import mapping

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import topo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '_site', 'downloads')
os.makedirs(OUT, exist_ok=True)
D = lambda *p: os.path.join(ROOT, 'data', *p)
load = lambda *p: json.load(open(D(*p), encoding='utf-8'))

P = load('polities.json')
E = load('events.json')
names, rows = P['names'], P['rows']
KIND = {0: 'state', 1: 'empire or realm', 2: 'relationship', 3: 'people or region'}
SRC = {i: s for i, s in enumerate(P['sources'])}
LIC = {
    'wikidata': 'CC0 1.0 (Wikidata)',
    'cliopatria': 'CC BY 4.0 — Seshat Global History Databank, Cliopatria',
    'hb': 'GPL-3.0 — André Ourednik, historical-basemaps',
    'mixed_borders': 'CC BY 4.0 (Cliopatria rows) and GPL-3.0 (historical-basemaps rows); see the source column',
    'chandler': 'CC BY 4.0 — Reba, Reitsma & Seto 2016 (Chandler 1987)',
    'pleiades': 'CC BY 3.0 — Pleiades gazetteer',
    'itinere': 'CC BY 4.0 — de Soto, Pažout, Brughmans et al. 2025, Itiner-e',
    'derived': 'Derived from the border data: CC BY 4.0 / GPL-3.0 as for the borders used',
}
files = []          # manifest entries
written = []        # paths to zip


def src_of(r):
    s = r[10] if len(r) > 10 else 0
    return SRC.get(s, {}).get('id', 'cliopatria')


def table(fname, title, desc, licence, group, header, data):
    path = os.path.join(OUT, fname)
    with open(path, 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(header)
        n = 0
        for row in data:
            w.writerow(['' if v is None else v for v in row]); n += 1
    files.append(dict(file=fname, title=title, desc=desc, licence=licence, group=group, rows=n, format='CSV', bytes=os.path.getsize(path)))
    written.append(path)
    print(f'{fname}: {n} rows, {os.path.getsize(path)} bytes')


def geo(fname, title, desc, licence, group, feats, zipped=True):
    raw = json.dumps({'type': 'FeatureCollection', 'features': feats}, separators=(',', ':'), ensure_ascii=False)
    if zipped:
        path = os.path.join(OUT, fname + '.zip')
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            z.writestr(fname, raw)
    else:
        path = os.path.join(OUT, fname)
        open(path, 'w', encoding='utf-8').write(raw)
    files.append(dict(file=os.path.basename(path), title=title, desc=desc, licence=licence, group=group, rows=len(feats),
                      format='GeoJSON' + (' (zipped)' if zipped else ''), bytes=os.path.getsize(path)))
    written.append(path)
    print(f'{os.path.basename(path)}: {len(feats)} features, {os.path.getsize(path)} bytes')


def rnd(o):
    if isinstance(o, (list, tuple)):
        if o and isinstance(o[0], (int, float)):
            return [round(o[0], 3), round(o[1], 3)]
        return [rnd(x) for x in o]
    return o


nm = lambda n: names[n][0] if n is not None and n >= 0 else None

# ---------------- borders ----------------
geom = {}
for path in sorted(glob.glob(D('borders', 'c*.topo.json'))):
    for props, g in topo.features(path):
        geom.setdefault(props['i'], g)
by_src = {'cliopatria': [], 'historical-basemaps': []}
for i, r in enumerate(rows):
    if r[3] == 2 or i not in geom:
        continue
    g = mapping(geom[i])
    by_src.setdefault(src_of(r), []).append({'type': 'Feature', 'properties': {
        'name': names[r[0]][0], 'from': r[1], 'to': r[2], 'kind': KIND[r[3]], 'wikidata': names[r[0]][2] or None,
        'part_of': nm(r[8]) if r[8] is not None and r[8] >= 0 else None, 'area_km2': r[7]},
        'geometry': {'type': g['type'], 'coordinates': rnd(g['coordinates'])}})
geo('borders_cliopatria.geojson', 'Borders of states and empires', 'One shape per state per period of unchanged borders, with its years, Wikidata id and the empire it belonged to. Simplified for the map.',
    LIC['cliopatria'], 'Borders', by_src['cliopatria'])
geo('peoples_historical_basemaps.geojson', 'Peoples and regions', 'Peoples and cultural regions where no state is mapped, from historical-basemaps snapshots.',
    LIC['hb'], 'Borders', by_src['historical-basemaps'])
table('polities.csv', 'Polities', 'Every mapped state, empire, people and relationship with its years, kind, Wikidata id, label point and area.',
      LIC['mixed_borders'], 'Borders',
      ['name', 'from', 'to', 'kind', 'wikidata', 'part_of', 'members', 'label_lon', 'label_lat', 'area_km2', 'source'],
      ([names[r[0]][0], r[1], r[2], KIND[r[3]], names[r[0]][2] or None, nm(r[8]) if r[8] is not None and r[8] >= 0 else None,
        '; '.join(nm(c) for c in (r[9] or []) if c is not None) if isinstance(r[9], list) else None, r[5], r[6], r[7], src_of(r)] for r in rows))

# ---------------- wars, battles, treaties, events (Wikidata) ----------------
A = E['actors']
an = lambda ids: '; '.join(A[a][1] for a in ids)
aq = lambda ids: '; '.join(A[a][0] for a in ids)
mo = lambda m: m or None
W = E['wars']
END = {0: 'recorded', 1: 'still going on', 2: 'no end recorded'}
table('wars.csv', 'Wars', 'Wars with their years, sides and a location (own coordinates, or the centre of their battles).', LIC['wikidata'], 'Conflict',
      ['wikidata', 'title', 'start', 'end', 'end_basis', 'lon', 'lat', 'location_basis', 'participants', 'participant_wikidata', 'wikipedia_languages'],
      ([w[0], w[1], w[2], w[3], END[w[9] if len(w) > 9 else 0], w[5], w[6], {0: 'own coordinates', 1: 'broad location', 2: 'centre of its battles', -1: None}.get(w[8]), an(w[7]), aq(w[7]), w[4]] for w in W))
table('battles.csv', 'Battles and sieges', 'Battles with year, month where known, place, the war they belong to and the sides.', LIC['wikidata'], 'Conflict',
      ['wikidata', 'title', 'year', 'month', 'lon', 'lat', 'war', 'war_wikidata', 'participants', 'participant_wikidata', 'wikipedia_languages'],
      ([b[0], b[1], b[2], mo(b[8]), b[3], b[4], W[b[5]][1] if b[5] >= 0 else None, W[b[5]][0] if b[5] >= 0 else None, an(b[7]), aq(b[7]), b[6]] for b in E['battles']))
table('treaties.csv', 'Treaties', 'Peace treaties, alliances and other agreements with their signatories.', LIC['wikidata'], 'Conflict',
      ['wikidata', 'title', 'year', 'month', 'lon', 'lat', 'parties', 'party_wikidata', 'wikipedia_languages'],
      ([t[0], t[1], t[2], mo(t[7]), t[3], t[4], an(t[6]), aq(t[6]), t[5]] for t in E['treaties']))
table('events.csv', 'Key events', 'Revolutions, disasters, discoveries and other turning points.', LIC['wikidata'], 'Conflict',
      ['wikidata', 'title', 'start', 'end', 'month', 'kind', 'lon', 'lat', 'involved', 'involved_wikidata', 'wikipedia_languages'],
      ([e[0], e[1], e[2], e[3], mo(e[9]), e[8], e[4], e[5], an(e[7]), aq(e[7]), e[6]] for e in E['events']))

# ---------------- rulers, capitals, succession ----------------
qname = {}
for n in names:
    if n[2] and n[2] not in qname:
        qname[n[2]] = n[0]
if os.path.exists(D('rulers.json')):
    R = load('rulers.json')
    table('rulers.csv', 'Rulers', 'Heads of state of each mapped state with their reigns and title.', LIC['wikidata'], 'Government',
          ['state', 'state_wikidata', 'ruler', 'ruler_wikidata', 'from', 'to', 'title', 'still_in_office'],
          ([qname.get(q, q), q, r[0], r[1], r[2], r[3], R['t'][r[4]] if r[4] is not None else None, 'yes' if len(r) > 5 and r[5] else None] for q, lst in R['p'].items() for r in lst))
    table('recorded_succession.csv', 'Recorded predecessors and successors', 'The states each one replaced or was replaced by, as recorded on Wikidata.', LIC['wikidata'], 'Government',
          ['state', 'state_wikidata', 'relation', 'other', 'other_wikidata'],
          ([qname.get(q, q), q, rel, qname.get(o, o), o] for q, (pre, suc) in R['s'].items() for rel, lst in (('replaced', pre), ('replaced by', suc)) for o in lst))
if os.path.exists(D('capitals.json')):
    table('capitals.csv', 'Capitals', 'Capital cities of each state over time, with coordinates.', LIC['wikidata'], 'Government',
          ['state', 'state_wikidata', 'capital', 'capital_wikidata', 'from', 'to', 'lon', 'lat'],
          ([qname.get(c[5], c[5]), c[5], c[0], c[6] if len(c) > 6 else None, c[3], c[4], c[1], c[2]] for c in load('capitals.json')['c']))
if os.path.exists(D('lineage.json')):
    L = load('lineage.json')
    table('territorial_succession.csv', 'Who came before and after', 'For each polity, the ones that held most of its land the year before it appeared and the year after it ended, with the share of its land they covered.',
          LIC['derived'], 'Government', ['polity', 'relation', 'other', 'share_of_land_pct'],
          ([names[int(k)][0], rel, names[m][0], s] for tbl, rel in ((L['b'], 'preceded by'), (L['a'], 'succeeded by')) for k, lst in tbl.items() for m, s in lst))
    table('land_through_time.csv', 'This land through time', 'Everyone who held the heartland (label point) of each polity, in order, with their years and the empire they were part of.',
          LIC['derived'], 'Government', ['polity', 'holder', 'from', 'to', 'holder_part_of'],
          ([names[int(k)][0], names[m][0], f, t, nm(p) if p is not None and p >= 0 else None] for k, lst in L['l'].items() for m, f, t, p in lst))

# ---------------- places ----------------
C = load('places', 'cities.json')
table('city_populations.csv', 'City populations', 'Estimated populations of historic cities, one row per city per year with an estimate.', LIC['chandler'], 'Places',
      ['city', 'lon', 'lat', 'year', 'population'],
      ([c[0], c[1], c[2], c[3][k], c[3][k + 1]] for c in C['cities'] for k in range(0, len(c[3]), 2)))
PL = load('places', 'pleiades.json')
PTYPE = {'s': 'settlement', 'v': 'village', 'f': 'fort', 'p': 'port', 't': 'temple or sanctuary', 'o': 'oasis'}
table('ancient_places.csv', 'Ancient places', 'Ancient settlements, forts, ports and sanctuaries from the Pleiades gazetteer.', LIC['pleiades'], 'Places',
      ['name', 'lon', 'lat', 'from', 'to', 'type', 'pleiades_id', 'pleiades_url'],
      ([p[0], p[1], p[2], p[3], p[4], PTYPE.get(p[5], p[5]), p[7], f'https://pleiades.stoa.org/places/{p[7]}'] for p in PL['places']))
if os.path.exists(D('roads', 'roads.json')):
    RD = load('roads', 'roads.json')
    feats = [{'type': 'Feature', 'geometry': f['geometry'], 'properties': {
        'name': f['properties'].get('n'), 'type': 'main' if f['properties']['t'] == 1 else 'secondary',
        'certainty': {1: 'certain', 2: 'conjectured', 3: 'hypothetical'}[f['properties']['c']],
        'built_under': f['properties'].get('b'), 'roman_from': f['properties']['y'], 'roman_to': f['properties']['e']}} for f in RD['features']]
    geo('roman_roads.geojson', 'Roman roads', 'Roman road network as reconstructed for about AD 150, with certainty and the years Rome held the ground (simplified).',
        LIC['itinere'], 'Places', feats)

# ---------------- README, LICENSES, zip, manifest ----------------
built = datetime.date.today().isoformat()
lines = [f'# Orbis data — built {built}', '',
         'Data behind the Orbis historical atlas (https://jackhale98.github.io/orbis/).',
         'Years: negative numbers are BC and there is no year 0 (−1 = 1 BC, 1 = AD 1). Months run 1–12; blank means unknown.',
         'Lists in a cell are separated by "; ". Shapes are simplified for a fast map: fine for maps and overviews, not for measuring.',
         'Borders are approximate, and more so the further back you go. Conflict data is as complete as Wikidata.', '',
         '## Files', '']
for f in files:
    lines += [f"### {f['file']}", f"{f['title']}: {f['desc']}", f"- Rows: {f['rows']:,} · Format: {f['format']}", f"- Licence: {f['licence']}", '']
lines += ['## Sources and licences', '',
          '- Borders: Cliopatria, Seshat Global History Databank — CC BY 4.0 — https://github.com/Seshat-Global-History-Databank/cliopatria',
          '- Peoples and regions: historical-basemaps by André Ourednik — GPL-3.0 — https://github.com/aourednik/historical-basemaps',
          '- Wars, battles, treaties, events, rulers, capitals: Wikidata — CC0 — https://www.wikidata.org',
          '- City populations: Reba, Reitsma & Seto (2016), Scientific Data 3:160034, from Chandler (1987) — CC BY 4.0 — https://doi.org/10.6084/m9.figshare.2059494.v3',
          '- Ancient places: Pleiades — CC BY 3.0 — https://pleiades.stoa.org',
          '- Roman roads: Itiner-e, de Soto, Pažout, Brughmans et al. (2025) — CC BY 4.0 — https://doi.org/10.5281/zenodo.17122148',
          '', 'If you use these files, credit the sources above. Files that mix sources say so in their licence line.']
readme = os.path.join(OUT, 'README.md')
open(readme, 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
written.append(readme)

allzip = os.path.join(OUT, 'orbis-data.zip')
with zipfile.ZipFile(allzip, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for p in written:
        if p.endswith('.zip'):            # unpack the zipped GeoJSON into the big zip
            with zipfile.ZipFile(p) as inner:
                for n in inner.namelist():
                    z.writestr(n, inner.read(n))
        else:
            z.write(p, os.path.basename(p))
print('orbis-data.zip', os.path.getsize(allzip), 'bytes')
json.dump({'built': built, 'all': {'file': 'orbis-data.zip', 'bytes': os.path.getsize(allzip)}, 'readme': 'README.md', 'files': files},
          open(os.path.join(OUT, 'manifest.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
