#!/usr/bin/env python3
"""Wikipedia summaries for everything on the map, for offline reading.

    python3 build/summaries.py <out_dir>

Runs in GitHub Actions (needs Wikidata and Wikipedia). Collects the Wikidata ids of the
polities, wars, battles, treaties, events, rulers and capitals, looks up their English
Wikipedia articles and saves each article's short description, opening paragraph and
thumbnail address. Output is split into shards by id so the app only loads the part it needs:
  <out>/s00.json … s63.json   {qid: [title, description, extract, thumbnail url]}
  <out>/meta.json             {"shards": 64, "count": n, "bytes": n, "built": date}
Text: Wikipedia contributors, CC BY-SA 4.0. The app links every summary to its article.
"""
import json, os, re, sys, time, urllib.request, urllib.parse, datetime
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '_summaries')
SHARDS = 64
UA = 'OrbisAtlasBuilder/1.0 (https://github.com/jackhale98/orbis; offline summaries)'
MAXLEN = 900
T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:6.0f}s]', *a, flush=True)


def get(url, params, tries=6):
    q = urllib.parse.urlencode({**params, 'format': 'json', 'formatversion': 2, 'maxlag': 5})
    for k in range(tries):
        try:
            req = urllib.request.Request(url + '?' + q, headers={'User-Agent': UA, 'Accept-Encoding': 'identity'})
            with urllib.request.urlopen(req, timeout=120) as r:
                d = json.load(r)
            if 'error' in d:
                if d['error'].get('code') == 'maxlag':
                    time.sleep(5 * (k + 1)); continue
                raise RuntimeError(d['error'])
            return d
        except Exception as e:
            time.sleep(4 * (k + 1))
            if k == tries - 1:
                log('  giving up on a batch:', e)
    return {}


# ---------- ids ----------
load = lambda *p: json.load(open(os.path.join(ROOT, 'data', *p), encoding='utf-8'))
ids = set()
P = load('polities.json')
ids |= {n[2] for n in P['names'] if n[2]}
E = load('events.json')
for k in ('actors', 'wars', 'battles', 'treaties', 'events'):
    ids |= {x[0] for x in E[k] if isinstance(x[0], str) and x[0].startswith('Q')}
if os.path.exists(os.path.join(ROOT, 'data', 'rulers.json')):
    R = load('rulers.json')
    ids |= {r[1] for lst in R['p'].values() for r in lst}
if os.path.exists(os.path.join(ROOT, 'data', 'capitals.json')):
    ids |= {c[6] for c in load('capitals.json')['c'] if len(c) > 6 and c[6]}
ids = sorted(i for i in ids if re.fullmatch(r'Q\d+', i))
log(len(ids), 'Wikidata ids')

# ---------- ids -> English Wikipedia titles ----------
def titles_for(batch):
    d = get('https://www.wikidata.org/w/api.php', {'action': 'wbgetentities', 'ids': '|'.join(batch), 'props': 'sitelinks', 'sitefilter': 'enwiki'})
    out = {}
    for q, ent in (d.get('entities') or {}).items():
        t = ((ent.get('sitelinks') or {}).get('enwiki') or {}).get('title')
        if t:
            out[q] = t
    return out


title = {}
with ThreadPoolExecutor(4) as ex:
    for res in ex.map(titles_for, [ids[i:i + 50] for i in range(0, len(ids), 50)]):
        title.update(res)
log(len(title), 'have an English article')

# ---------- titles -> description, opening paragraph, thumbnail ----------
def first_par(text):
    text = (text or '').strip()
    if not text:
        return ''
    par = text.split('\n')[0].strip()
    if len(par) < 200 and '\n' in text:          # very short first paragraph: add the next
        par = (par + ' ' + text.split('\n')[1].strip()).strip()
    if len(par) > MAXLEN:
        cut = par[:MAXLEN]
        m = max(cut.rfind('. '), cut.rfind('.) '))
        par = cut[:m + 1] if m > 200 else cut.rsplit(' ', 1)[0] + '…'
    return par


def summaries_for(batch):
    out = {}
    params = {'action': 'query', 'prop': 'extracts|pageimages|pageprops', 'exintro': 1, 'explaintext': 1, 'exlimit': 20,
              'piprop': 'thumbnail', 'pithumbsize': 320, 'pilimit': 20, 'ppprop': 'wikibase-shortdesc', 'redirects': 1,
              'titles': '|'.join(batch)}
    cont = {}
    for _ in range(6):
        d = get('https://en.wikipedia.org/w/api.php', {**params, **cont})
        q = d.get('query') or {}
        norm = {x['from']: x['to'] for x in q.get('normalized', []) + q.get('redirects', [])}
        for p in q.get('pages', []):
            if p.get('missing'):
                continue
            o = out.setdefault(p['title'], ['', '', ''])
            if p.get('extract'):
                o[1] = first_par(p['extract'])
            if (p.get('pageprops') or {}).get('wikibase-shortdesc'):
                o[0] = p['pageprops']['wikibase-shortdesc']
            if (p.get('thumbnail') or {}).get('source'):
                o[2] = p['thumbnail']['source']
        for a, b in norm.items():
            out.setdefault('#' + a, b)          # remember how a requested title resolved
        if 'continue' in d:
            cont = {k: v for k, v in d['continue'].items()}
        else:
            break
    return out


tl = sorted(set(title.values()))
found = {}
with ThreadPoolExecutor(4) as ex:
    for k, res in enumerate(ex.map(summaries_for, [tl[i:i + 20] for i in range(0, len(tl), 20)])):
        found.update(res)
        if k % 200 == 0:
            log(f'  {k * 20} / {len(tl)} articles')


def resolve(t):
    seen = 0
    while '#' + t in found and seen < 3:
        t = found['#' + t]; seen += 1
    return t


shards = [dict() for _ in range(SHARDS)]
n = 0
for q, t in title.items():
    t2 = resolve(t)
    s = found.get(t2)
    if not s or not s[1]:
        continue
    shards[int(q[1:]) % SHARDS][q] = [t2, s[0], s[1], s[2]]
    n += 1
os.makedirs(OUT, exist_ok=True)
total = 0
for i, sh in enumerate(shards):
    path = os.path.join(OUT, f's{i:02d}.json')
    json.dump(sh, open(path, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    total += os.path.getsize(path)
json.dump({'shards': SHARDS, 'count': n, 'bytes': total, 'built': datetime.date.today().isoformat(),
           'licence': 'Text from Wikipedia, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/)'},
          open(os.path.join(OUT, 'meta.json'), 'w'))
log(n, 'summaries,', total, 'bytes')
for q in ('Q70972', 'Q2277', 'Q361'):
    s = shards[int(q[1:]) % SHARDS].get(q)
    print(q, s[:3] if s else None)
