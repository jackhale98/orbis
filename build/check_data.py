#!/usr/bin/env python3
"""Sanity checks on data/ before it is committed or published. Exits with 1 if anything is wrong.

  python3 build/check_data.py                 check the files
  python3 build/check_data.py --against REF   also compare sizes with the data at a git ref, so a
                                              build that lost a big part of its input is stopped
"""
import json, os, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIN_Y, MAX_Y = -3400, 2024
problems, notes = [], []


def load(p):
    try:
        return json.load(open(os.path.join(ROOT, p), encoding='utf-8'))
    except Exception as e:
        problems.append(f'{p}: {e}')
        return None


def need(ok, text):
    if not ok:
        problems.append(text)


def some(bad, what):
    if bad:
        problems.append(f'{len(bad)} {what}, e.g. {bad[:3]}')


def lonlat(x, y):
    return x is None and y is None or (isinstance(x, (int, float)) and isinstance(y, (int, float)) and -180 <= x <= 180 and -90 <= y <= 90)


P = load('data/polities.json')
if P:
    names, rows, chunks = P['names'], P['rows'], P['chunks']
    need(chunks == sorted(chunks) and chunks[0] == MIN_Y and chunks[-1] == MAX_Y + 1, f'polities: eras run {chunks[0]}..{chunks[-1]}, expected {MIN_Y}..{MAX_Y + 1}')
    some([r[:3] for r in rows if not (0 <= r[0] < len(names) and MIN_Y <= r[1] <= r[2] <= MAX_Y)], 'polity rows with a bad name or years')
    some([r[:3] for r in rows if not lonlat(r[5], r[6])], 'polity rows off the globe')
    # every shape belongs to a row that is on the map in that era
    for c in range(len(chunks) - 1):
        t = load(f'data/borders/c{c:02d}.topo.json')
        if not t:
            continue
        ids = [g['properties']['i'] for o in t['objects'].values() for g in o['geometries']]
        need(ids, f'era {c}: no shapes')
        some([i for i in ids if not (0 <= i < len(rows) and rows[i][1] < chunks[c + 1] and rows[i][2] >= chunks[c])], f'shapes in era {c} that don\'t match polities.json (built from different versions?)')

E = load('data/events.json')
if E:
    n = len(E['actors'])
    some([a for a in E['actors'] if not lonlat(a[2], a[3])], 'actors off the globe')
    kinds = {'wars': (2, 3, 5, 6, 7), 'battles': (2, 2, 3, 4, 7), 'treaties': (2, 2, 3, 4, 6), 'events': (2, 3, 4, 5, 7)}
    for k, (f, t, x, y, who) in kinds.items():
        L = E[k]
        some([w[:4] for w in L if not (MIN_Y <= w[f] <= MAX_Y and w[f] <= w[t] and w[f] and w[t])], f'{k} with bad years')
        some([w[:4] for w in L if not lonlat(w[x], w[y])], f'{k} off the globe')
        some([w[:2] for w in L if any(not 0 <= a < n for a in w[who])], f'{k} with unknown participants')
        need([w[f] for w in L] == sorted(w[f] for w in L), f'{k} are not in order of year (the app relies on it)')
        need(len({w[0] for w in L}) == len(L), f'{k}: the same id twice')
    some([b[:2] for b in E['battles'] if not -1 <= b[5] < len(E['wars'])], 'battles of unknown wars')
    going = [w for w in E['wars'] if len(w) > 9 and w[9] == 1]
    some([w[1] for w in going if w[3] < MAX_Y], 'wars still going on that end before the map does')
    need(5 <= len(going) <= 150, f'{len(going)} wars marked as still going on')
    for kind in ('revolution', 'disaster', 'epidemic', 'exploration', 'event'):
        need(any(e[8] == kind for e in E['events']), f'no key events of kind "{kind}"')

R = load('data/rulers.json')
if R and P:
    some([(q, r) for q, l in R['p'].items() for r in l if not (r[2] <= r[3] and 0 <= r[4] < len(R['t']))], 'reigns with bad years or titles')
    today = {names[r[0]][2] for r in rows if r[3] == 0 and r[2] >= MAX_Y} & set(R['p'])
    covered = [q for q in today if any(r[2] <= MAX_Y <= r[3] for r in R['p'][q])]
    notes.append(f'{len(covered)} of {len(today)} present-day states have a ruler in {MAX_Y}')
    need(len(covered) >= 0.85 * len(today), f'only {len(covered)} of {len(today)} present-day states have a ruler in {MAX_Y}')

C = load('data/capitals.json')
if C and P:
    some([c for c in C['c'] if not (c[3] <= c[4] and lonlat(c[1], c[2]) and (c[7] is None or 0 <= c[7] < len(names)))], 'bad capitals')
L = load('data/lineage.json')
if L and P:
    for k in ('b', 'a', 'l'):
        some([n_ for n_, l in L[k].items() if int(n_) >= len(names) or any(e[0] >= len(names) for e in l)], f'lineage "{k}" entries with unknown states')
for f, key in (('data/places/cities.json', 'cities'), ('data/places/pleiades.json', 'places')):
    d = load(f)
    if d:
        some([x[:3] for x in d[key] if not lonlat(x[1], x[2])], f'{key} off the globe')

if '--against' in sys.argv:
    ref = sys.argv[sys.argv.index('--against') + 1]

    def old(p):
        r = subprocess.run(['git', '-C', ROOT, 'show', f'{ref}:{p}'], capture_output=True)
        return json.loads(r.stdout) if r.returncode == 0 else None
    sizes = lambda e, r: {**({k: len(e[k]) for k in ('wars', 'battles', 'treaties', 'events', 'actors')} if e else {}), **({'reigns': sum(map(len, r['p'].values()))} if r else {})}
    before, now = sizes(old('data/events.json'), old('data/rulers.json')), sizes(E, R)
    for k, b in before.items():
        notes.append(f'{k}: {b} -> {now.get(k)}')
        need(now.get(k, 0) >= 0.9 * b, f'{k} fell from {b} to {now.get(k)}: did a query fail?')

print('\n'.join(notes))
if problems:
    print('\nPROBLEMS\n' + '\n'.join('- ' + p for p in problems))
    sys.exit(1)
print('data ok')
