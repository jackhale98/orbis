#!/usr/bin/env python3
"""Rulers, capitals and recorded predecessor/successor states for mapped polities, from Wikidata (CC0).

Runs in GitHub Actions (needs open internet). Reads data/polities.json (for the Wikidata
ids and year spans of the mapped polities) and writes:
  data/rulers.json    {"t": [titles], "p": {qid: [[name, personQid, from, to, title(, 1)], ...]},
                       (a sixth value of 1 = still in office: no end recorded, "to" is the map's last year)
                       "s": {qid: [[replaces...], [replaced by...]]}}
  data/capitals.json  {"c": [[name, lon, lat, from, to, stateQid, capitalQid, polity name index], ...]}

Rulers come from the office a state names as its head of state (P1906, e.g. "King of France")
and everyone who held it (P39, with start/end dates), plus direct head-of-state statements
(P35). Capitals come from P36 with their start/end qualifiers; undated capitals fill the years
the dated ones don't cover. Everything is clipped to the years the polity is on the map.
"""
import json, os, re, sys, time, urllib.request, urllib.parse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EP = 'https://query.wikidata.org/sparql'
UA = 'OrbisAtlasBuilder/1.0 (https://github.com/jackhale98/orbis)'
WORKERS, BATCH = 4, 200
MAX_HOLDERS = 600            # offices with more holders than this are generic ("monarch"), skipped
T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:6.0f}s]', *a, flush=True)


class QueryFailed(Exception):
    pass


def sparql(q, tries=5):
    data = urllib.parse.urlencode({'query': q, 'format': 'json'}).encode()
    for k in range(tries):
        try:
            req = urllib.request.Request(EP, data=data, headers={
                'User-Agent': UA, 'Accept': 'application/sparql-results+json',
                'Content-Type': 'application/x-www-form-urlencoded'})
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.load(r)['results']['bindings']
        except Exception as e:
            wait = 10 * (k + 1)
            print(f'  query failed ({e}); retry in {wait}s', flush=True)
            time.sleep(wait)
    raise QueryFailed('query failed repeatedly')


def run_all(qs):
    with ThreadPoolExecutor(WORKERS) as ex:
        return list(ex.map(sparql, qs))


def batches(ids, n=BATCH):
    ids = sorted(ids)
    for i in range(0, len(ids), n):
        yield ' '.join('wd:' + x for x in ids[i:i + n])


def qid(uri):
    return uri.rsplit('/', 1)[-1]


def year(v):
    m = re.match(r'^(-?)(\d+)-', v or '')
    if not m:
        return None
    y = int(m.group(2)) * (-1 if m.group(1) else 1)
    return y - 1 if y <= 0 else y


def point(v):
    m = re.match(r'Point\(([-\d.eE]+) ([-\d.eE]+)\)', v or '')
    return (round(float(m.group(1)), 3), round(float(m.group(2)), 3)) if m else None


def val(b, k):
    return b[k]['value'] if k in b else None


def by_state(template, ids, n=BATCH, soft=False):
    """Run a per-state query in batches. soft: a batch that keeps timing out is skipped."""
    def one(q):
        try:
            return sparql(q, tries=3 if soft else 5)
        except QueryFailed:
            if not soft:
                raise SystemExit('query failed repeatedly')
            log('  a batch timed out and was skipped')
            return []
    with ThreadPoolExecutor(WORKERS) as ex:
        res = list(ex.map(one, [template.replace('VALS', v) for v in batches(ids, n)]))
    return [b for x in res for b in x]


# Names: Wikidata keeps many people's names only as the language-neutral ("mul") label, so every query
# below falls back to that when there is no English one.
# "is a kind of head of state": up to four subclass steps from the office (king of X -> king -> monarch -> head of state)
HOS = '(wdt:P31|wdt:P279)/wdt:P279?/wdt:P279?/wdt:P279? wd:Q48352'


# ---------- mapped polities ----------
P = json.load(open(os.path.join(ROOT, 'data', 'polities.json')))
span = {}
for r in P['rows']:
    q = P['names'][r[0]][2]
    if not q or r[3] == 2:
        continue
    s = span.setdefault(q, [r[1], r[2]])
    s[0] = min(s[0], r[1]); s[1] = max(s[1], r[2])
ids = sorted(span)
log(len(ids), 'polities with Wikidata ids')
# Separate periods on the map (gaps over a century): a name can cover two different states,
# e.g. the medieval and the modern Principality of Serbia. Capitals stay inside one period.
_iv = defaultdict(list)
for r_ in P['rows']:
    q_ = P['names'][r_[0]][2]
    if q_ and r_[3] != 2:
        _iv[q_].append((r_[1], r_[2]))
segs = {}
for q_, iv in _iv.items():
    out_ = []
    for f_, t_ in sorted(iv):
        if out_ and f_ - out_[-1][1] <= 100:
            out_[-1][1] = max(out_[-1][1], t_)
        else:
            out_.append([f_, t_])
    segs[q_] = out_

# ---------- capitals ----------
log('capitals…')
caps = defaultdict(list)
for b in by_state('''SELECT ?s ?c ?cl ?co ?st ?en ?rk WHERE {
  VALUES ?s { VALS }
  ?s p:P36 ?x . ?x ps:P36 ?c ; wikibase:rank ?rk . FILTER(?rk != wikibase:DeprecatedRank)
  OPTIONAL { ?x pq:P580 ?st } OPTIONAL { ?x pq:P582 ?en }
  OPTIONAL { ?c wdt:P625 ?co }
  OPTIONAL { ?c rdfs:label ?clE . FILTER(LANG(?clE) = "en") } OPTIONAL { ?c rdfs:label ?clM . FILTER(LANG(?clM) = "mul") } BIND(COALESCE(?clE, ?clM) AS ?cl)
}''', ids):
    s, co, nm = qid(b['s']['value']), point(val(b, 'co')), val(b, 'cl')
    if not co or not nm:
        continue
    caps[s].append(dict(n=nm, c=co, q=qid(b['c']['value']), f=year(val(b, 'st')), t=year(val(b, 'en')),
                        pref=val(b, 'rk', ).endswith('PreferredRank')))
log(sum(map(len, caps.values())), 'capital statements for', len(caps), 'states')


def resolve_caps(s, lst):
    # undated capitals belong to the state's main (longest) period on the map
    lo, hi = max(segs.get(s) or [span[s]], key=lambda g: g[1] - g[0])
    # one entry per (capital, start)
    seen, uniq = set(), []
    for c in lst:
        k = (c['q'], c['f'], c['t'])
        if k not in seen:
            seen.add(k); uniq.append(c)
    dated = sorted([c for c in uniq if c['f'] is not None or c['t'] is not None], key=lambda c: c['f'] if c['f'] is not None else c['t'])
    out = []
    for i, c in enumerate(dated):
        f = c['f'] if c['f'] is not None else lo
        t = c['t']
        if t is None:
            nxt = next((d['f'] for d in dated[i + 1:] if d['f'] is not None and d['f'] > f), None)
            t = nxt - 1 if nxt is not None else hi
        out.append([c['n'], c['c'][0], c['c'][1], f, t, c['q']])
    undated = [c for c in uniq if c['f'] is None and c['t'] is None]
    if undated:
        pref = [c for c in undated if c['pref']] or undated
        pref = pref[:2]
        # fill the parts of the span that the dated capitals leave open
        cover = sorted((max(lo, o[3]), min(hi, o[4])) for o in out)
        gaps, cur = [], lo
        for a, b in cover:
            if a > cur:
                gaps.append((cur, a - 1))
            cur = max(cur, b + 1)
        if cur <= hi:
            gaps.append((cur, hi))
        for a, b in gaps:
            if b - a < 5 and out:
                continue
            for c in pref:
                out.append([c['n'], c['c'][0], c['c'][1], a, b, c['q']])
    res = []
    for o in out:
      for g0, g1 in segs.get(s) or [span[s]]:     # keep each capital inside a period on the map
        f, t = max(g0, o[3]), min(g1, o[4])
        if f <= t:
            res.append([o[0], o[1], o[2], f, t, s, o[5]])
    return res


def merge_same_place(lst):
    """Two items for one city (e.g. "Rome" and "ancient Rome") with overlapping years -> one."""
    out = []
    for c in sorted(lst, key=lambda c: (c[3], c[0][:1].islower())):
        o = next((o for o in out if abs(o[1] - c[1]) < 0.15 and abs(o[2] - c[2]) < 0.15 and c[3] <= o[4] + 1 and c[4] >= o[3] - 1), None)
        if o:
            o[3], o[4] = min(o[3], c[3]), max(o[4], c[4])
            if o[0][:1].islower() and not c[0][:1].islower():
                o[0], o[6] = c[0], c[6]
        else:
            out.append(list(c))
    return out


capitals = []
for s, lst in caps.items():
    capitals.extend(merge_same_place(resolve_caps(s, lst)))
log(len(capitals), 'capital periods')


# ---------- keep each capital to the years its state actually holds it on the map ----------
# Wikidata often lists a state's capitals with no dates, and several mapped polities can share
# one Wikidata entry (Northern and Southern Song are both "Song dynasty"). So: for every polity
# with that id, a capital counts only in years when the polity's own territory covers it; and
# when a polity has more than one capital left, one that is the ONLY capital of a sibling
# polity goes to that sibling (Lin'an to the Southern Song, Bianliang to the Northern).
def by_territory(capitals):
    import glob
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import topo
    from shapely.geometry import Point
    geom = {}
    for path in sorted(glob.glob(os.path.join(ROOT, 'data', 'borders', 'c*.topo.json'))):
        for props, g in topo.features(path):
            geom.setdefault(props['i'], g)
    rows_of = defaultdict(list)                       # name index -> row indices
    for i, r_ in enumerate(P['rows']):
        if r_[3] != 2 and i in geom:
            rows_of[r_[0]].append(i)
    names_of = defaultdict(list)
    for n_, nm_ in enumerate(P['names']):
        if nm_[2] and rows_of.get(n_):
            names_of[nm_[2]].append(n_)
    out = []
    for c in capitals:
        name, lon, lat, f, t, s, cq = c
        pt = Point(lon, lat).buffer(0.3)
        for n_ in names_of.get(s, []):
            yrs = []
            for i in rows_of[n_]:
                r_ = P['rows'][i]
                a, b = max(f, r_[1]), min(t, r_[2])
                if a <= b and geom[i].intersects(pt):
                    yrs.append((a, b))
            merged = []
            for a, b in sorted(yrs):
                if merged and a <= merged[-1][1] + 6:
                    merged[-1][1] = max(merged[-1][1], b)
                else:
                    merged.append([a, b])
            for a, b in merged:
                out.append([name, lon, lat, a, b, s, cq, n_])
    # sibling rule
    by_name = defaultdict(list)
    for o in out:
        by_name[o[7]].append(o)
    sole = defaultdict(set)                            # qid -> capitals that are some sibling's only one
    for n_, lst in by_name.items():
        if len({o[6] for o in lst}) == 1:
            sole[P['names'][n_][2]].add(lst[0][6])
    keep = []
    for n_, lst in by_name.items():
        caps_here = {o[6] for o in lst}
        if len(caps_here) > 1:
            q_ = P['names'][n_][2]
            mine_only = {cq for cq in caps_here if cq not in sole[q_]}
            if mine_only:                              # give siblings' sole capitals back to them
                lst = [o for o in lst if o[6] in mine_only]
        keep.extend(lst)
    log(len(capitals), 'capital periods ->', len(keep), 'after checking territory')
    return keep


try:
    capitals = by_territory(capitals)
except Exception as e:                                  # never lose capitals over this step
    log('territory check skipped:', e)

# ---------- heads of state ----------
FIX = json.load(open(os.path.join(ROOT, 'build', 'ruler_fixes.json'), encoding='utf-8'))
# entries under which Wikidata keeps the later rulers of a state the map ties to an older entry
also = FIX['continued_as']
map_ids = ids
ids = sorted(set(ids) | set(also.values()))
log('offices…')
offices = defaultdict(set)      # office -> states
office_label = {}
for b in by_state('''SELECT ?s ?o ?ol WHERE {
  VALUES ?s { VALS }
  ?s wdt:P1906 ?o .
  OPTIONAL { ?o rdfs:label ?olE . FILTER(LANG(?olE) = "en") } OPTIONAL { ?o rdfs:label ?olM . FILTER(LANG(?olM) = "mul") } BIND(COALESCE(?olE, ?olM) AS ?ol)
}''', ids):
    o = qid(b['o']['value'])
    offices[o].add(qid(b['s']['value']))
    office_label[o] = val(b, 'ol') or ''
log(len(offices), 'offices named by the states')
# Offices that say which state they belong to (P1001) and are a kind of head of state.
for b in by_state('''SELECT ?s ?o ?ol WHERE {
  VALUES ?s { VALS }
  ?o wdt:P1001 ?s . ?o HOS .
  OPTIONAL { ?o rdfs:label ?olE . FILTER(LANG(?olE) = "en") } OPTIONAL { ?o rdfs:label ?olM . FILTER(LANG(?olM) = "mul") } BIND(COALESCE(?olE, ?olM) AS ?ol)
}'''.replace('HOS', HOS), ids, 50, soft=True):
    o = qid(b['o']['value'])
    offices[o].add(qid(b['s']['value']))
    office_label.setdefault(o, val(b, 'ol') or '')
log(len(offices), 'offices incl. those with a jurisdiction')
office_label.update(FIX['office_labels'])

counts = {}
for res in run_all([f'SELECT ?o (COUNT(DISTINCT ?h) AS ?n) WHERE {{ VALUES ?o {{ {v} }} ?h p:P39/ps:P39 ?o }} GROUP BY ?o'
                    for v in batches(offices, 100)]):
    for b in res:
        counts[qid(b['o']['value'])] = int(b['n']['value'])
generic = {o for o in offices if counts.get(o, 0) > MAX_HOLDERS or len(offices[o]) > 6}
log('generic offices skipped:', [(o, office_label.get(o), counts.get(o)) for o in generic])
use = [o for o in offices if o not in generic and counts.get(o, 0) > 0]

reigns = defaultdict(list)       # state -> [dict]
for res in run_all([f'''SELECT ?o ?h ?hl ?st ?en WHERE {{
  VALUES ?o {{ {v} }}
  ?h p:P39 ?x . ?x ps:P39 ?o . ?h wdt:P31 wd:Q5 .
  OPTIONAL {{ ?x pq:P580 ?st }} OPTIONAL {{ ?x pq:P582 ?en }}
  OPTIONAL {{ ?h rdfs:label ?hlE . FILTER(LANG(?hlE) = "en") }} OPTIONAL {{ ?h rdfs:label ?hlM . FILTER(LANG(?hlM) = "mul") }} BIND(COALESCE(?hlE, ?hlM) AS ?hl)
}}''' for v in batches(use, 40)]):
    for b in res:
        o, nm = qid(b['o']['value']), val(b, 'hl')
        f, t = year(val(b, 'st')), year(val(b, 'en'))
        if not nm or (f is None and t is None):
            continue
        for s in offices[o]:
            reigns[s].append(dict(n=nm, q=qid(b['h']['value']), f=f, t=t, title=office_label.get(o, '')))

log('direct heads of state…')
for b in by_state('''SELECT ?s ?h ?hl ?st ?en WHERE {
  VALUES ?s { VALS }
  ?s p:P35 ?x . ?x ps:P35 ?h . ?h wdt:P31 wd:Q5 .
  OPTIONAL { ?x pq:P580 ?st } OPTIONAL { ?x pq:P582 ?en }
  OPTIONAL { ?h rdfs:label ?hlE . FILTER(LANG(?hlE) = "en") } OPTIONAL { ?h rdfs:label ?hlM . FILTER(LANG(?hlM) = "mul") } BIND(COALESCE(?hlE, ?hlM) AS ?hl)
}''', ids):
    s, nm = qid(b['s']['value']), val(b, 'hl')
    f, t = year(val(b, 'st')), year(val(b, 'en'))
    if not nm or (f is None and t is None):
        continue
    title = next((office_label[o] for o in offices if s in offices[o] and o not in generic), '')
    reigns[s].append(dict(n=nm, q=qid(b['h']['value']), f=f, t=t, title=title))

log('generic titles held "of" a state…')
# e.g. "position held: king — of: Kingdom of Navarre" (older modelling, still common)
for b in by_state('''SELECT DISTINCT ?s ?h ?hl ?st ?en ?ol WHERE {
  VALUES ?s { VALS }
  { ?x pq:P642 ?s } UNION { ?x pq:P1001 ?s }
  ?h p:P39 ?x . ?x ps:P39 ?o . ?h wdt:P31 wd:Q5 .
  ?o HOS .
  OPTIONAL { ?x pq:P580 ?st } OPTIONAL { ?x pq:P582 ?en }
  OPTIONAL { ?h rdfs:label ?hlE . FILTER(LANG(?hlE) = "en") } OPTIONAL { ?h rdfs:label ?hlM . FILTER(LANG(?hlM) = "mul") } BIND(COALESCE(?hlE, ?hlM) AS ?hl)
  OPTIONAL { ?o rdfs:label ?olE . FILTER(LANG(?olE) = "en") } OPTIONAL { ?o rdfs:label ?olM . FILTER(LANG(?olM) = "mul") } BIND(COALESCE(?olE, ?olM) AS ?ol)
}'''.replace('HOS', HOS), ids, 50, soft=True):
    s, nm = qid(b['s']['value']), val(b, 'hl')
    f, t = year(val(b, 'st')), year(val(b, 'en'))
    if not nm or (f is None and t is None):
        continue
    reigns[s].append(dict(n=nm, q=qid(b['h']['value']), f=f, t=t, title=(val(b, 'ol') or '').capitalize()))

# Reigns with no recorded end: the holder's death bounds them, and one with neither an end, a
# successor nor a death, in a state that is still on the map, is the present head of state.
log('deaths of holders with no recorded end…')
open_ids = {r['q'] for lst in reigns.values() for r in lst if r['t'] is None}
died = {}
for b in by_state('''SELECT ?s ?d WHERE { VALUES ?s { VALS } ?s wdt:P570 ?d . }''', open_ids):
    y_ = year(val(b, 'd'))
    if y_ is not None:
        q_ = qid(b['s']['value'])
        died[q_] = max(y_, died.get(q_, y_))
log(len(open_ids), 'holders with no recorded end,', len(died), 'of them dead')
LAST = P['chunks'][-1] - 1     # the last year on the map

skip_title = re.compile(FIX['not_offices'], re.I)
for s in reigns:
    reigns[s] = [r for r in reigns[s] if r['q'] not in FIX['not_rulers'] and not skip_title.search(r['title'] or '')]
for s, a in also.items():
    reigns[s] = reigns[s] + reigns.get(a, [])
reigns = {s: lst for s, lst in reigns.items() if s in span}
ids = map_ids

titles, tix = [], {}
def title_id(t):
    if t not in tix:
        tix[t] = len(titles); titles.append(t)
    return tix[t]

rulers = {}
bad = []
for s, lst in reigns.items():
    lo, hi = span[s]
    # merge duplicates (same person, same start) from P39 and P35
    m = {}
    for r in lst:
        k = (r['q'], r['f'] if r['f'] is not None else r['t'])
        if k in m:
            o = m[k]
            # acting for a few months and then in office with no recorded end: still open
            short = [x['t'] for x in (o, r) if x['t'] is not None]
            if len(short) == 1 and r['f'] is not None and short[0] <= r['f']:
                o['t'] = None
            else:
                o['t'] = max((x for x in (o['t'], r['t']) if x is not None), default=None)   # acting, then elected, in one year
            o['f'] = o['f'] if o['f'] is not None else r['f']
            o['title'] = o['title'] or r['title']
        else:
            m[k] = dict(r)
    lst = sorted(m.values(), key=lambda r: (r['f'] if r['f'] is not None else r['t']))
    out = []
    for i, r in enumerate(lst):
        f, t = r['f'], r['t']
        guessed = False
        now = False
        if t is None:
            nxt = next((x['f'] for x in lst[i + 1:] if x['f'] is not None and x['f'] > f), None)
            dead = died.get(r['q'])
            ends = [e for e in (nxt, dead) if e is not None and e >= f]
            if ends:
                t = min(ends)
                guessed = True
            elif nxt is None and dead is None and hi >= LAST and f >= LAST - 80:
                t, now = max(f, LAST), True
            else:
                t = f
        if f is None:
            prv = next((x['t'] for x in reversed(lst[:i]) if x['t'] is not None and x['t'] < t), None)
            f = prv if prv is not None else t
            guessed = guessed or prv is not None
        if t < lo - 1 or f > hi + 1 or f > LAST or t < f:
            continue
        # implausible reigns: a filled-in end that runs on for decades is dropped back to the one
        # recorded date; recorded dates over 90 years apart are an error in the source
        # (e.g. "Oshin, 1308–1991"), so the reign is left out. Louis XIV (72 years) and Sobhuza II (83) stay.
        if t - f > 60 and guessed:
            if r['f'] is not None: t = f
            else: f = t
        if t - f > 90:
            bad.append((s, r['n'], f, t))
            continue
        out.append([r['n'], r['q'], f, t, title_id(r['title'])] + ([1] if now else []))
    # the same reign recorded twice (once with only its end, or under two entries for the state)
    out.sort(key=lambda r: (r[2], r[3]))
    out = [r for i, r in enumerate(out) if not any(x[1:4] == r[1:4] for x in out[:i])]
    if out:
        rulers[s] = out
log(sum(map(len, rulers.values())), 'reigns for', len(rulers), 'states;', len(bad), 'implausible reigns left out:', bad[:12])

# ---------- recorded predecessors / successors ----------
log('succession…')
known = set(ids)
succ = defaultdict(lambda: [set(), set()])
for b in by_state('''SELECT ?s ?p ?o WHERE {
  VALUES ?s { VALS }
  VALUES ?p { wdt:P1365 wdt:P1366 wdt:P155 wdt:P156 }
  ?s ?p ?o .
}''', ids):
    s, p, o = qid(b['s']['value']), qid(b['p']['value']), qid(b['o']['value'])
    if o not in known or o == s:
        continue
    succ[s][0 if p in ('P1365', 'P155') else 1].add(o)
log(len(succ), 'states with recorded predecessors or successors')

# ---------- the dates historians give (inception / dissolution) ----------
log('founding and end dates…')
dates = {}
for b in by_state('''SELECT ?s ?st ?en WHERE {
  VALUES ?s { VALS }
  OPTIONAL { ?s wdt:P571 ?st } OPTIONAL { ?s wdt:P576 ?en }
}''', ids, soft=True):
    s = qid(b['s']['value']); f, t = year(val(b, 'st')), year(val(b, 'en'))
    d = dates.setdefault(s, [None, None])
    if f is not None: d[0] = f if d[0] is None else min(d[0], f)
    if t is not None: d[1] = t if d[1] is None else max(d[1], t)
dates = {k: v for k, v in dates.items() if v[0] is not None or v[1] is not None}
log(len(dates), 'states with recorded dates')

json.dump({'d': dates, 't': titles, 'p': rulers, 's': {k: [sorted(v[0]), sorted(v[1])] for k, v in succ.items()}},
          open(os.path.join(ROOT, 'data', 'rulers.json'), 'w'), separators=(',', ':'), ensure_ascii=False)
json.dump({'c': sorted(capitals, key=lambda c: (c[5], c[3]))},
          open(os.path.join(ROOT, 'data', 'capitals.json'), 'w'), separators=(',', ':'), ensure_ascii=False)
for f in ('rulers.json', 'capitals.json'):
    log(f, os.path.getsize(os.path.join(ROOT, 'data', f)), 'bytes')
# spot checks
print('Song capitals:', [c for c in capitals if c[5] == 'Q7462'])
for q, n in (('Q70972', 'Kingdom of France'), ('Q2277', 'Roman Empire'), ('Q12544', 'Byzantine Empire'), ('Q12560', 'Ottoman Empire')):
    print(n, (rulers.get(q) or [])[:4], [c for c in capitals if c[5] == q][:3])
