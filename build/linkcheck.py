#!/usr/bin/env python3
"""Find states whose Wikidata link may point at a different state of the same name.

A link is a suspect when the dates Wikidata gives (inception P571 / dissolution P576) barely
overlap the years the map shows the state. For each suspect it fetches the linked entity's
label, description, types and dates, plus other Wikidata entities with the same name, so
each one can be judged by hand. Writes build/cache/linkcheck.json (and a readable .txt).
"""
import json, os, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = json.load(open(os.path.join(ROOT, 'data/polities.json')))
R = json.load(open(os.path.join(ROOT, 'data/rulers.json')))
UA = {'User-Agent': 'Orbis historical atlas link check (https://github.com/jackhale98/orbis)'}
API = 'https://www.wikidata.org/w/api.php'

def get(params):
    for k in range(5):
        try:
            u = API + '?' + urllib.parse.urlencode({**params, 'format': 'json'})
            return json.load(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60))
        except Exception as e:
            time.sleep(3 * (k + 1)); err = e
    raise err

years = {}
for r in P['rows']:
    if r[3] in (2, 3): continue
    years.setdefault(r[0], set()).update(range(r[1], r[2] + 1))

sus = []
for n, nm in enumerate(P['names']):
    q = nm[2]
    if not q or n not in years or q not in R['d']: continue
    f, t = R['d'][q]
    ys = years[n]; a, b = min(ys), max(ys)
    if f is None and t is None: continue
    lo, hi = (f if f is not None else -10**6), (t if t is not None else 10**6)
    inside = sum(1 for y in ys if lo <= y <= hi)
    wd_len = (hi - lo + 1) if (f is not None and t is not None) else None
    shorter = min(len(ys), wd_len) if wd_len else len(ys)
    # only open-ended Wikidata dates: suspect when the whole map span lies outside them
    if inside < 0.25 * shorter and (min(abs(a - (t if t is not None else a)), 10**6) > 0):
        gap = max((lo - b) if lo > b else 0, (a - hi) if a > hi else 0)
        sus.append(dict(n=n, name=nm[0], wiki=nm[1], qid=q, map=[a, b], wd=[f, t], inside=inside, gap=gap))
print(len(sus), 'suspects')

def claims_years(ent, prop):
    out = []
    for c in ent.get('claims', {}).get(prop, []):
        v = c.get('mainsnak', {}).get('datavalue', {}).get('value')
        if isinstance(v, dict) and 'time' in v:
            s = v['time']; neg = s.startswith('-'); y = int(s[1:].split('-')[0]); out.append(-y if neg else y)
    return out

def entities(ids):
    out = {}
    for i in range(0, len(ids), 50):
        d = get({'action': 'wbgetentities', 'ids': '|'.join(ids[i:i + 50]), 'props': 'labels|descriptions|claims|sitelinks', 'languages': 'en', 'sitefilter': 'enwiki'})
        out.update(d.get('entities', {}))
        time.sleep(0.3)
    return out

def summary(e):
    p31 = [c['mainsnak'].get('datavalue', {}).get('value', {}).get('id') for c in e.get('claims', {}).get('P31', [])]
    return dict(label=e.get('labels', {}).get('en', {}).get('value'), desc=e.get('descriptions', {}).get('en', {}).get('value'),
                enwiki=(e.get('sitelinks', {}).get('enwiki') or {}).get('title'), p31=[x for x in p31 if x],
                inception=claims_years(e, 'P571'), dissolved=claims_years(e, 'P576'),
                start=claims_years(e, 'P580'), end=claims_years(e, 'P582'))

ents = entities([s['qid'] for s in sus])
alt_ids = {}
for s in sus:
    s['linked'] = summary(ents.get(s['qid'], {}))
    d = get({'action': 'wbsearchentities', 'search': s['name'], 'language': 'en', 'limit': 8, 'type': 'item'})
    alt_ids[s['qid']] = [x['id'] for x in d.get('search', []) if x['id'] != s['qid']]
    time.sleep(0.2)
alts = entities(sorted({a for v in alt_ids.values() for a in v}))
types = set()
for s in sus:
    s['others'] = [dict(qid=a, **summary(alts.get(a, {}))) for a in alt_ids[s['qid']]]
    types.update(s['linked']['p31']); [types.update(o['p31']) for o in s['others']]
tl = entities(sorted(types))
tname = {k: v.get('labels', {}).get('en', {}).get('value', k) for k, v in tl.items()}
for s in sus:
    s['linked']['p31'] = [tname.get(x, x) for x in s['linked']['p31']]
    for o in s['others']: o['p31'] = [tname.get(x, x) for x in o['p31']]

# every linked state: what Wikidata says the item is, to catch links to a modern region, a city,
# a river or a people (these often have no dates, so the date test above misses them)
allq = sorted({nm[2] for n, nm in enumerate(P['names']) if nm[2] and n in years})
alle = entities(allq)
kinds = {q: summary(e) for q, e in alle.items()}
tl2 = entities(sorted({t for k in kinds.values() for t in k['p31']} - set(tname)))
tname.update({k: v.get('labels', {}).get('en', {}).get('value', k) for k, v in tl2.items()})
for k in kinds.values(): k['p31'] = [tname.get(x, x) for x in k['p31']]
os.makedirs(os.path.join(ROOT, 'build/cache'), exist_ok=True)
json.dump({nm[2]: dict(name=nm[0], wiki=nm[1], map=[min(years[n]), max(years[n])], **kinds.get(nm[2], {}))
           for n, nm in enumerate(P['names']) if nm[2] and n in years}, open(os.path.join(ROOT, 'build/cache/linkcheck_all.json'), 'w'), ensure_ascii=False, indent=0)
json.dump(sus, open(os.path.join(ROOT, 'build/cache/linkcheck.json'), 'w'), ensure_ascii=False, indent=1)
with open(os.path.join(ROOT, 'build/cache/linkcheck.txt'), 'w') as fh:
    for s in sorted(sus, key=lambda s: -s['gap']):
        L = s['linked']
        fh.write(f"\n## {s['name']}  map {s['map'][0]}..{s['map'][1]}  linked {s['qid']} wd {s['wd']}  gap {s['gap']}\n")
        fh.write(f"   source wiki: {s['wiki']}\n   linked: {L['label']} | {L['desc']} | enwiki={L['enwiki']} | {', '.join(L['p31'])} | inc {L['inception']} dis {L['dissolved']} start {L['start']} end {L['end']}\n")
        for o in s['others']:
            if o['label']:
                fh.write(f"   other {o['qid']}: {o['label']} | {o['desc']} | enwiki={o['enwiki']} | {', '.join(o['p31'][:3])} | inc {o['inception']} dis {o['dissolved']} start {o['start']} end {o['end']}\n")
# candidate replacements for links judged wrong by hand (build/link_queries.json: name -> searches)
qf = os.path.join(ROOT, 'build/link_queries.json')
if os.path.exists(qf):
    Q = json.load(open(qf)); found = {}
    for name, searches in Q.items():
        ids = []
        for term in searches:
            d = get({'action': 'wbsearchentities', 'search': term, 'language': 'en', 'limit': 6, 'type': 'item'})
            ids += [x['id'] for x in d.get('search', []) if x['id'] not in ids]
            time.sleep(0.2)
        found[name] = ids
    E2 = entities(sorted({i for v in found.values() for i in v}))
    tl3 = entities(sorted({t for e in E2.values() for t in summary(e)['p31']} - set(tname)))
    tname.update({k: v.get('labels', {}).get('en', {}).get('value', k) for k, v in tl3.items()})
    nmap = {nm[0]: (n, nm) for n, nm in enumerate(P['names'])}
    with open(os.path.join(ROOT, 'build/cache/linkfind.txt'), 'w') as fh:
        for name, ids in found.items():
            n, nm = nmap.get(name, (None, [name, '', '']))
            span = [min(years[n]), max(years[n])] if n in years else None
            fh.write(f"\n## {name}  map {span}  now {nm[2]} ({nm[1]})\n")
            for i in ids:
                sm = summary(E2.get(i, {}))
                fh.write(f"   {i}: {sm['label']} | {sm['desc']} | enwiki={sm['enwiki']} | {', '.join(tname.get(t, t) for t in sm['p31'][:4])} | inc {sm['inception']} dis {sm['dissolved']} start {sm['start']} end {sm['end']}\n")
print('written')
