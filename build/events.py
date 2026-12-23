#!/usr/bin/env python3
"""Build Orbis interaction data (wars, battles, treaties) from Wikidata (CC0).

Runs in GitHub Actions (needs open internet). Writes data/events.json.
Participants are kept as Wikidata ids; the app links them to Cliopatria
polities (which carry Wikidata ids) for the year being viewed, and falls back
to coordinates in `actors` for anything Cliopatria doesn't map.
"""
import json, os, sys, time, re, urllib.request, urllib.parse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

WORKERS = 4   # Wikidata allows 5 parallel queries per client
T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:6.0f}s]', *a, flush=True)


def run_all(queries):
    """Run independent queries in parallel; results in order."""
    with ThreadPoolExecutor(WORKERS) as ex:
        return list(ex.map(sparql, queries))

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'events.json')
EP = 'https://query.wikidata.org/sparql'
UA = 'OrbisAtlasBuilder/1.0 (https://github.com/jackhale98/orbis)'


def sparql(q, tries=4):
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
    raise SystemExit('query failed repeatedly')


def qid(uri):
    return uri.rsplit('/', 1)[-1]


def year(v):
    """xsd:dateTime from WDQS (astronomical years: 0 = 1 BCE) -> signed year without 0."""
    m = re.match(r'^(-?)(\d+)-', v)
    if not m:
        return None
    y = int(m.group(2)) * (-1 if m.group(1) else 1)
    return y - 1 if y <= 0 else y


def point(v):
    m = re.match(r'Point\(([-\d.eE]+) ([-\d.eE]+)\)', v or '')
    return (round(float(m.group(1)), 3), round(float(m.group(2)), 3)) if m else None


def val(b, k):
    return b[k]['value'] if k in b else None


# Classes: "war" with subclasses; plus a few conflict types that aren't modelled as wars.
WAR_CLASSES = 'wd:Q198 wd:Q8465 wd:Q124734 wd:Q467011 wd:Q831663 wd:Q1323212 wd:Q21994376 wd:Q103495 wd:Q1006311'
BATTLE_CLASSES = 'wd:Q178561 wd:Q188055 wd:Q1261499 wd:Q4688003'
TREATY_CLASSES = 'wd:Q131569 wd:Q625298 wd:Q1964131 wd:Q878249'
# Key historical events (non-war), grouped into the kinds the app can filter by.
# min = minimum Wikipedia sitelinks, so only well-known events make the cut.
EVENT_GROUPS = {
    'revolution': ('wd:Q10931 wd:Q45382 wd:Q1006311', 8),          # revolutions, coups, wars of succession (if not wars)
    'disaster': ('wd:Q7944 wd:Q7692360 wd:Q8065 wd:Q168247', 10),   # earthquakes, eruptions, natural disasters, famines
    'epidemic': ('wd:Q44512 wd:Q12184 wd:Q2723958', 6),             # epidemics, pandemics, plague outbreaks
    'exploration': ('wd:Q2401485 wd:Q170584', 6),                   # expeditions, voyages
    'event': ('wd:Q13418847 wd:Q209715', 10),                       # historical events, coronations
}

BATCH = 250
MIN_Y, MAX_Y = -3400, 2024     # the years the borders cover: anything outside them can't be shown


def ids_of(classes, min_sl=0):
    """Ids of direct instances of each class (one quick query per class, in parallel).
    A single combined query with subclasses times out on Wikidata, so subclasses that
    matter are listed explicitly in the class lists above."""
    flt = f'?x wikibase:sitelinks ?sl . FILTER(?sl >= {min_sl})' if min_sl else ''
    qs = [f'SELECT DISTINCT ?x WHERE {{ ?x wdt:P31 {c} . {flt} }}' for c in classes.split()]
    return sorted({qid(b['x']['value']) for res in run_all(qs) for b in res})


def batches(ids):
    for i in range(0, len(ids), BATCH):
        yield ' '.join('wd:' + x for x in ids[i:i + BATCH])


def items(classes, part_of=False, min_sl=0):
    ids = ids_of(classes, min_sl)
    log(f'  {len(ids)} items')
    out = {}
    qs = []
    for vals in batches(ids):
        qs.append(f'''SELECT ?x ?s1 ?s2 ?s3 ?p1 ?p2 ?e1 ?e2 ?c ?lc ?sl ?lab ?title {"?y" if part_of else ""} WHERE {{
  VALUES ?x {{ {vals} }}
  OPTIONAL {{ ?x wdt:P580 ?s1 }} OPTIONAL {{ ?x wdt:P585 ?s2 }} OPTIONAL {{ ?x wdt:P571 ?s3 }}
  OPTIONAL {{ ?x p:P580/psv:P580/wikibase:timePrecision ?p1 }} OPTIONAL {{ ?x p:P585/psv:P585/wikibase:timePrecision ?p2 }}
  OPTIONAL {{ ?x wdt:P582 ?e1 }} OPTIONAL {{ ?x wdt:P576 ?e2 }}
  OPTIONAL {{ ?x wdt:P625 ?c }}
  OPTIONAL {{ ?x wdt:P276 ?l . ?l wdt:P625 ?lc }}
  OPTIONAL {{ ?x wikibase:sitelinks ?sl }}
  OPTIONAL {{ ?x rdfs:label ?labE . FILTER(LANG(?labE) = "en") }} OPTIONAL {{ ?x rdfs:label ?labM . FILTER(LANG(?labM) = "mul") }} BIND(COALESCE(?labE, ?labM) AS ?lab)
  OPTIONAL {{ ?art schema:about ?x ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?title }}
  {"OPTIONAL { ?x wdt:P361 ?y }" if part_of else ""}
}}''')
    for res in run_all(qs):
        for b in res:
            x = qid(b['x']['value'])
            o = out.setdefault(x, {'id': x, 's': None, 'e': None, 'c': None, 'sl': 0, 'lab': None, 'title': None, 'y': set()})
            for k, pk in (('s1', 'p1'), ('s2', 'p2'), ('s3', None)):
                if val(b, k) and o['s'] is None:
                    o['s'] = year(val(b, k))
                    prec = int(val(b, pk) or 0) if pk else 0
                    o['m'] = int(val(b, k)[-15:-13]) if prec >= 10 and o['s'] > 0 else 0
            if val(b, 's1') or val(b, 's3'):
                o['span'] = True      # has a start (not just a point in time), so it should have an end
            for k in ('e1', 'e2'):
                if val(b, k) and o['e'] is None:
                    o['e'] = year(val(b, k))
            o['c'] = o['c'] or point(val(b, 'c')) or point(val(b, 'lc'))
            o['own'] = o.get('own') or point(val(b, 'c')) is not None
            o['sl'] = max(o['sl'], int(val(b, 'sl') or 0))
            o['lab'] = o['lab'] or val(b, 'lab')
            o['title'] = o['title'] or val(b, 'title')
            if val(b, 'y'):
                o['y'].add(qid(val(b, 'y')))
    return out


def links(ids, pattern):
    """Participants for the given items. `pattern` uses ?x (item) and ?p (participant)."""
    m = defaultdict(set)
    qs = [f'''SELECT DISTINCT ?x ?p WHERE {{
  VALUES ?x {{ {vals} }}
  {pattern}
  FILTER NOT EXISTS {{ ?p wdt:P31 wd:Q5 }}
}}''' for vals in batches(sorted(ids))]
    for res in run_all(qs):
        for b in res:
            m[qid(b['x']['value'])].add(qid(b['p']['value']))
    log(f'  participants for {len(m)} items')
    return m


def previous_events(kind):
    try:
        d = json.load(open(OUT, encoding='utf-8'))
    except Exception:
        return {}, {}
    ev, ep = {}, {}
    for e in d.get('events', []):
        if e[8] == kind:
            ev[e[0]] = {'id': e[0], 's': e[2], 'e': e[3], 'c': (e[4], e[5]), 'sl': e[6], 'lab': e[1], 'title': e[1],
                        'y': set(), 'own': True, 'm': e[9], 'kind': kind}
            ps = {d['actors'][a][0] for a in e[7]}
            if ps:
                ep[e[0]] = ps
    return ev, ep


def fetch():
    log('wars…')
    wars = items(WAR_CLASSES)
    print(' ', len(wars), flush=True)
    wp = links(wars, '{ ?x wdt:P710 ?p } UNION { ?p wdt:P1344 ?x } UNION { ?x wdt:P1478 ?p }')
    print('  participants for', len(wp), flush=True)

    log('battles…')
    battles = items(BATTLE_CLASSES, part_of=True, min_sl=1)
    print(' ', len(battles), flush=True)
    bp = links(battles, '{ ?x wdt:P710 ?p }')

    log('treaties…')
    treaties = items(TREATY_CLASSES)
    print(' ', len(treaties), flush=True)
    tp = links(treaties, '{ ?x wdt:P1891 ?p } UNION { ?x wdt:P710 ?p } UNION { ?x wdt:P3342 ?p }')

    events, ep = {}, {}
    for kind, (classes, min_sl) in EVENT_GROUPS.items():
        log(f'events: {kind}…')
        try:
            got = items(classes, min_sl=min_sl)
            links_ = links([k for k, o in got.items() if o['c']], '{ ?x wdt:P710 ?p }')
        except SystemExit:
            # keep what the last build had for this kind, rather than publishing without it
            old, old_ep = previous_events(kind)
            events.update(old); ep.update(old_ep)
            print(f'  query failed: kept the {len(old)} from the last build', flush=True); continue
        n = 0
        for k, o in got.items():
            if k in wars or k in battles or k in treaties or o['sl'] < min_sl or not o['c']:
                continue
            o['kind'] = kind; events[k] = o; n += 1
            if k in links_:
                ep[k] = links_[k]
        print(' ', n, flush=True)
    return wars, wp, battles, bp, treaties, tp, events, ep


def wiki_text(titles):
    """Short description and opening sentence of English Wikipedia articles: {title: text}."""
    out = {}
    for i in range(0, len(titles), 20):
        q = urllib.parse.urlencode({'action': 'query', 'prop': 'extracts|pageprops', 'exintro': 1, 'explaintext': 1, 'exsentences': 1,
                                    'exlimit': 20, 'ppprop': 'wikibase-shortdesc', 'format': 'json', 'formatversion': 2, 'titles': '|'.join(titles[i:i + 20])})
        for k in range(6):
            try:
                req = urllib.request.Request('https://en.wikipedia.org/w/api.php?' + q, headers={'User-Agent': UA})
                with urllib.request.urlopen(req, timeout=60) as r:
                    for p in json.load(r).get('query', {}).get('pages', []):
                        out[p['title']] = (p.get('pageprops') or {}).get('wikibase-shortdesc', '') + ' | ' + (p.get('extract') or '')
                break
            except Exception as e:
                wait = 10 * 2 ** k
                if getattr(e, 'headers', None) and str(e.headers.get('Retry-After', '')).isdigit():
                    wait = min(300, max(wait, int(e.headers['Retry-After'])))
                print(f'  wikipedia failed ({e}); retry in {wait}s', flush=True); time.sleep(wait)
        time.sleep(1)
    return out


ONGOING_RE = re.compile(r'\bongoing\b|[–-]\s*present\b|\b(to|until) (the )?present\b', re.I)


# going on, though neither Wikidata nor the article's first sentence says so in as many words
ALSO_ONGOING = {'Q1413732', 'Q16960307', 'Q327237', 'Q179275', 'Q2652686'}
# (Kashmir conflict, Allied Democratic Forces insurgency, Kivu conflict, Insurgency in Khyber Pakhtunkhwa, Kachin conflict)


def find_ongoing(wars, battles):
    """Wars with no recorded end that are still being fought. Wikidata doesn't say which those are
    (a missing end date usually just means nobody entered it), so ask Wikipedia: "(2014–present)"
    in the title, or "ongoing" / "–present" in the short description or first sentence."""
    cand = [w for w in wars.values() if w['e'] is None and w['s'] is not None and w['s'] >= 1900 and w.get('span')]
    desc = {qid(b['x']['value']): val(b, 'd') for res in run_all(
        [f'SELECT ?x ?d WHERE {{ VALUES ?x {{ {v} }} ?x schema:description ?d . FILTER(LANG(?d) = "en") }}' for v in batches(sorted(w['id'] for w in cand))]) for b in res}
    text = wiki_text(sorted({w['title'] for w in cand if w['title']}))
    try:       # an article that couldn't be fetched this time keeps what the last build said
        before = {w[0] for w in json.load(open(OUT, encoding='utf-8'))['wars'] if len(w) > 9 and w[9] == 1}
    except Exception:
        before = set()
    out = {w['id'] for w in cand if ONGOING_RE.search(f"{w['title'] or w['lab'] or ''} | {desc.get(w['id'], '')} | {text.get(w['title'], '')}")
           or (w['title'] and w['title'] not in text and w['id'] in before)}
    out |= {i for i in ALSO_ONGOING if i in wars and wars[i]['e'] is None}
    log(f'  {len(cand)} wars since 1900 with no end date, {len(out)} still going on:', sorted(wars[i]['title'] or wars[i]['lab'] or i for i in out))
    return out


def derive(wars, wp, battles, bp, ongoing=frozenset()):
    # Battles that are "part of" a war inherit its participants when they have none.
    for b in battles.values():
        if b['id'] not in bp:
            for y in b['y']:
                if y in wp:
                    bp[b['id']] = set(wp[y]); break

    # Wars without a start year but with dated battles get their span from battles.
    war_battles = defaultdict(list)
    for b in battles.values():
        for y in b['y']:
            if y in wars:
                war_battles[y].append(b)
    for w in wars.values():
        bs = [b['s'] for b in war_battles[w['id']] if b['s'] is not None]
        if w['s'] is None and bs:
            w['s'] = min(bs)
        # no recorded end: 1 = still going on, 2 = simply not recorded (the end is a lower bound)
        w['open'] = 0
        if w['e'] is None:
            w['open'] = 1 if w['id'] in ongoing else 2 if w.get('span') else 0
            if w['open'] == 1:
                w['e'] = MAX_Y
            elif bs:
                w['e'] = max(bs)
        pts = [b['c'] for b in war_battles[w['id']] if b['c']]
        # Prefer the war's own coordinates; otherwise the centre of its battles beats a
        # broad "location" (Wikidata often lists continents, e.g. "Africa" for WWI).
        if not w.get('own') and (w['c'] is None or len(pts) >= 3):
            if pts:
                w['c'] = (round(sum(p[0] for p in pts) / len(pts), 3), round(sum(p[1] for p in pts) / len(pts), 3))
                w['hk'] = 2
        if 'hk' not in w:
            w['hk'] = 0 if w.get('own') else (1 if w['c'] else -1)




def expand_blocs(*maps):
    """Coalitions ("Central Powers", "Allies of World War I") are often the only participants
    Wikidata lists. Add their member states (P527) — the bloc itself stays too. A participant
    counts as a bloc if it has parts but no capital and no coordinates of its own."""
    ids = sorted({p for m in maps for s_ in m.values() for p in s_ if re.match(r'^Q\d+$', p)})
    qs = [f'''SELECT ?p ?m WHERE {{ VALUES ?p {{ {vals} }} ?p wdt:P527 ?m .
      FILTER NOT EXISTS {{ ?p wdt:P36 ?cap }} FILTER NOT EXISTS {{ ?p wdt:P625 ?c }} FILTER NOT EXISTS {{ ?m wdt:P31 wd:Q5 }} }}'''
          for vals in batches(ids)]
    members = defaultdict(set)
    for res in run_all(qs):
        for b in res:
            members[qid(b['p']['value'])].add(qid(b['m']['value']))
    blocs = {k: v for k, v in members.items() if len(v) >= 2}
    n = 0
    for m in maps:
        for k, s_ in m.items():
            add = set().union(*(blocs[p] for p in s_ if p in blocs)) if any(p in blocs for p in s_) else set()
            if add - s_:
                n += 1; s_ |= add
    log(f'  expanded {len(blocs)} coalitions into their members for {n} items')


extra_events, extra_ep = {}, {}


def merge_extras(wars, wp, battles, bp, treaties, tp, actors, folder=os.path.join(ROOT, 'sources', 'events')):
    """Merge hand-made/other datasets (see build/SOURCES.md). Mutates the dicts; returns credits."""
    credits = []
    if not os.path.isdir(folder):
        return credits
    for fn in sorted(os.listdir(folder)):
        if not fn.endswith('.json'):
            continue
        d = json.load(open(os.path.join(folder, fn), encoding='utf-8'))
        sid = d.get('id', fn[:-5])
        credits.append({k: d.get(k, '') for k in ('id', 'title', 'license', 'homepage')})

        def parts(lst):
            out = set()
            for x in lst or []:
                if isinstance(x, str):
                    out.add(x)
                else:
                    aid = 'x:' + x['name']
                    actors.setdefault(aid, {'lab': x['name'], 'c': None, 'cap': None})
                    if x.get('lon') is not None:
                        actors[aid]['c'] = (round(x['lon'], 3), round(x['lat'], 3))
                    out.add(aid)
            return out

        def item(o, kind, k):
            iid = o.get('id') or f"{sid}:{kind}:{k}"
            s0 = o.get('start', o.get('year'))
            e0 = o.get('end', s0)
            c = (round(o['lon'], 3), round(o['lat'], 3)) if o.get('lon') is not None else None
            return iid, {'id': iid, 's': int(s0), 'e': int(e0), 'c': c, 'sl': int(o.get('importance', 25)),
                         'lab': o['title'], 'title': o.get('wikipedia') or o['title'], 'y': set()}

        for k, o in enumerate(d.get('wars', [])):
            iid, it = item(o, 'war', k); wars[iid] = it; wp[iid] = parts(o.get('participants'))
        for k, o in enumerate(d.get('battles', [])):
            iid, it = item(o, 'battle', k)
            if o.get('war'):
                it['y'].add(o['war'])
            battles[iid] = it
            if o.get('participants'):
                bp[iid] = parts(o['participants'])
        for k, o in enumerate(d.get('treaties', [])):
            iid, it = item(o, 'treaty', k); treaties[iid] = it; tp[iid] = parts(o.get('participants'))
        for k, o in enumerate(d.get('events', [])):
            iid, it = item(o, 'event', k); it['kind'] = o.get('kind', 'event'); extra_events[iid] = it
            if o.get('participants'):
                extra_ep[iid] = parts(o['participants'])
        print(f'  merged {fn}: {len(d.get("wars", []))} wars, {len(d.get("battles", []))} battles, {len(d.get("treaties", []))} treaties', flush=True)
    return credits


def fetch_actors(wp, bp, tp, actors, ep=None):
    # ---------- actors: coordinates + labels for every participant ----------
    actors_ids = set()
    for m in (wp, bp, tp, ep or {}):
        for s in m.values():
            actors_ids |= s
    print('actors…', len(actors_ids), flush=True)
    ids = sorted(x for x in actors_ids if re.match(r'^Q\d+$', x))
    # Armies, navies, air forces and other military branches/units fight *for* a country:
    # fold them into that country (P17), so a war shows "Russia" rather than "Russian Navy".
    MIL_RE = re.compile(r'\b(armed forces|army|navy|naval|air force|aerospace|ground forces|marines?|guard|corps|regiment|division|'
                        r'brigade|battalion|fleet|squadron|legion|militia|rocket forces|special forces|troops|military|forces)\b', re.I)
    MIL_K = 'wd:Q176799 wd:Q772547'

    def fold_batch(vals):
        q = f'''SELECT ?x ?c ?lab ?mil WHERE {{ VALUES ?x {{ {vals} }} ?x wdt:P17 ?c .
          FILTER NOT EXISTS {{ ?x wdt:P36 ?cap }}
          OPTIONAL {{ ?x rdfs:label ?labE . FILTER(LANG(?labE) = "en") }} OPTIONAL {{ ?x rdfs:label ?labM . FILTER(LANG(?labM) = "mul") }} BIND(COALESCE(?labE, ?labM) AS ?lab)
          OPTIONAL {{ VALUES ?k {{ {MIL_K} }} ?x wdt:P31/wdt:P279* ?k . BIND(1 AS ?mil) }} }}'''
        try:
            return sparql(q, tries=2)
        except SystemExit:
            return []
    fq = [' '.join('wd:' + x for x in ids[i:i + 100]) for i in range(0, len(ids), 100)]
    fold = {}
    with ThreadPoolExecutor(WORKERS) as ex:
        for res in ex.map(fold_batch, fq):
            for b in res:
                x, c = qid(b['x']['value']), qid(b['c']['value'])
                if x != c and (val(b, 'mil') or MIL_RE.search(val(b, 'lab') or '')):
                    fold[x] = c
    for m in (wp, bp, tp, ep or {}):
        for k in m:
            m[k] = {fold.get(p, p) for p in m[k]}
    ids = sorted(set(ids) - set(fold) | set(fold.values()))
    log(f'  folded {len(fold)} military units/branches into their countries')
    qs = []
    for i in range(0, len(ids), 400):
        chunk = ' '.join('wd:' + x for x in ids[i:i + 400])
        qs.append(f'''SELECT ?x ?lab ?c ?cc ?hc WHERE {{
      VALUES ?x {{ {chunk} }}
      OPTIONAL {{ ?x rdfs:label ?labE . FILTER(LANG(?labE) = "en") }} OPTIONAL {{ ?x rdfs:label ?labM . FILTER(LANG(?labM) = "mul") }} BIND(COALESCE(?labE, ?labM) AS ?lab)
      OPTIONAL {{ ?x wdt:P625 ?c }}
      OPTIONAL {{ ?x wdt:P36 ?cap . ?cap wdt:P625 ?cc }}
      OPTIONAL {{ ?x wdt:P159 ?hq . ?hq wdt:P625 ?hc }}
    }}''')
    # Only keep participants that are political/military actors (Wikidata's "participant"
    # also lists ships, people, assassinations…). Cliopatria polities are always kept.
    KINDS = 'wd:Q7275 wd:Q6256 wd:Q3024240 wd:Q1048835 wd:Q43229 wd:Q176799 wd:Q41710 wd:Q133311'
    try:
        clio = {n[2] for n in json.load(open(os.path.join(ROOT, 'data', 'polities.json')))['names'] if n[2]}
    except Exception:
        clio = set()

    def kind_ok(vals):
        q = f'SELECT DISTINCT ?x WHERE {{ VALUES ?x {{ {vals} }} VALUES ?k {{ {KINDS} }} ?x wdt:P31/wdt:P279* ?k }}'
        try:
            return {qid(b['x']['value']) for b in sparql(q, tries=2)}
        except SystemExit:
            return None  # unknown: keep the whole batch
    kq = [' '.join('wd:' + x for x in ids[i:i + 100]) for i in range(0, len(ids), 100)]
    with ThreadPoolExecutor(WORKERS) as ex:
        oks = list(ex.map(kind_ok, kq))
    allowed = set()
    for vals, ok in zip(kq, oks):
        batch = {v[3:] for v in vals.split()}
        allowed |= batch if ok is None else (ok | (batch & clio))
    log(f'  {len(allowed)} of {len(ids)} participants are states, peoples or organisations')
    for res in run_all(qs):
        for b in res:
            x = qid(b['x']['value'])
            a = actors.setdefault(x, {'lab': None, 'c': None, 'cap': None, 'ok': x in allowed})
            a['lab'] = a['lab'] or val(b, 'lab')
            a['cap'] = a['cap'] or point(val(b, 'cc')) or point(val(b, 'hc'))
            a['c'] = a['c'] or point(val(b, 'c'))



def assemble(wars, wp, battles, bp, treaties, tp, actors, credits, events=None, ep=None):
    # ---------- write compact JSON ----------
    def label(o):
        return o['title'] or o['lab'] or o['id']


    def keep(o):
        # needs a date, and a name (items without an English label would show as "Q123")
        return o['s'] is not None and MIN_Y <= o['s'] <= MAX_Y and not re.match(r'^Q\d+$', label(o))


    actor_list = sorted(actors)
    aidx = {a: i for i, a in enumerate(actor_list)}


    def refs(s):
        return sorted(aidx[p] for p in s if p in aidx and actors[p].get('ok', True))


    war_list = sorted((w for w in wars.values() if keep(w) and len(wp.get(w['id'], ())) >= 1),
                      key=lambda w: w['s'])
    widx = {w['id']: i for i, w in enumerate(war_list)}
    out = {
        'built': time.strftime('%Y-%m-%d'),
        'sources': credits,
        'fields': {
            'actors': ['qid', 'label', 'lon', 'lat'],
            'wars': ['qid', 'title', 'start', 'end', 'sitelinks', 'lon', 'lat', 'actors', 'hub (0 own coords, 1 broad location, 2 battle centre, -1 none)', 'end (0 recorded, 1 still going on, 2 not recorded)'],
            'battles': ['qid', 'title', 'year', 'lon', 'lat', 'war', 'sitelinks', 'actors', 'month (0 unknown)'],
            'treaties': ['qid', 'title', 'year', 'lon', 'lat', 'sitelinks', 'actors', 'month'],
            'events': ['qid', 'title', 'start', 'end', 'lon', 'lat', 'sitelinks', 'actors', 'kind', 'month'],
        },
        'events': [],
        'actors': [],
        'wars': [], 'battles': [], 'treaties': [],
    }
    for a in actor_list:
        o = actors[a]
        c = o['cap'] or o['c'] or (None, None)
        out['actors'].append([a, o['lab'] or a, c[0], c[1]])
    for w in war_list:
        c = w['c'] or (None, None)
        e = w['e'] if (w['e'] is not None and w['e'] >= w['s']) else w['s']
        out['wars'].append([w['id'], label(w), w['s'], e, w['sl'], c[0], c[1], refs(wp.get(w['id'], ())), w.get('hk', -1), w.get('open', 0)])
    for b in sorted((b for b in battles.values() if keep(b) and b['c']), key=lambda b: b['s']):
        war = next((widx[y] for y in b['y'] if y in widx), -1)
        out['battles'].append([b['id'], label(b), b['s'], b['c'][0], b['c'][1], war, b['sl'], refs(bp.get(b['id'], ())), b.get('m', 0)])
    for t in sorted((t for t in treaties.values() if keep(t) and len(tp.get(t['id'], ())) >= 2), key=lambda t: t['s']):
        c = t['c'] or (None, None)
        out['treaties'].append([t['id'], label(t), t['s'], c[0], c[1], t['sl'], refs(tp.get(t['id'], ())), t.get('m', 0)])

    for e in sorted((e for e in (events or {}).values() if keep(e) and e['c']), key=lambda e: e['s']):
        end = e['e'] if (e['e'] is not None and e['s'] <= e['e'] <= e['s'] + 30) else e['s']
        out['events'].append([e['id'], label(e), e['s'], end, e['c'][0], e['c'][1], e['sl'], refs((ep or {}).get(e['id'], ())), e.get('kind', 'event'), e.get('m', 0)])
    # How much month-level dating is there? (decides whether a month view is worth it)
    from collections import Counter
    tot, mon = Counter(), Counter()
    for b in out['battles']:
        era = 'before 1000' if b[2] < 1000 else 'before 1500' if b[2] < 1500 else 'before 1800' if b[2] < 1800 else '1800+'
        tot[era] += 1; mon[era] += 1 if b[8] else 0
    for era in ('before 1000', 'before 1500', 'before 1800', '1800+'):
        if tot[era]:
            log(f'MONTHS battles {era}: {mon[era]}/{tot[era]} = {100 * mon[era] // tot[era]}%')
    log(f"MONTHS battles all: {sum(mon.values())}/{sum(tot.values())}; events {sum(1 for e in out['events'] if e[9])}/{len(out['events'])}; "
        f"treaties {sum(1 for t in out['treaties'] if t[7])}/{len(out['treaties'])}")
    log('HUBS', Counter(w[8] for w in out['wars']))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(out, open(OUT, 'w'), separators=(',', ':'), ensure_ascii=False)
    print('wrote', OUT, os.path.getsize(OUT), 'bytes;',
          len(out['wars']), 'wars', len(out['battles']), 'battles', len(out['treaties']), 'treaties',
          len(out['actors']), 'actors', len(out['events']), 'key events', flush=True)

if __name__ == '__main__':
    wars, wp, battles, bp, treaties, tp, events, ep = fetch()
    actors = {}
    credits = [{'id': 'wikidata', 'title': 'Wikidata', 'license': 'CC0', 'homepage': 'https://www.wikidata.org'}]
    credits += merge_extras(wars, wp, battles, bp, treaties, tp, actors)
    events.update(extra_events); ep.update(extra_ep)
    derive(wars, wp, battles, bp, find_ongoing(wars, battles))
    expand_blocs(wp, bp, tp, ep)
    fetch_actors(wp, bp, tp, actors, ep)
    assemble(wars, wp, battles, bp, treaties, tp, actors, credits, events, ep)
