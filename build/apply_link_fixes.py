#!/usr/bin/env python3
"""Apply build/link_fixes.json to data/polities.json in place (borders.py applies it when it rebuilds)."""
import json, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def load():
    return {k: v for k, v in json.load(open(os.path.join(ROOT, 'build/link_fixes.json'), encoding='utf-8')).items() if not k.startswith('_')}

def apply(names):
    fixes, done = load(), 0
    for e in names:
        f = fixes.get(e[0])
        if f and (e[2] != f[0] or e[1] != f[1]): e[2], e[1] = f[0], f[1]; done += 1
    return done

if __name__ == '__main__':
    p = os.path.join(ROOT, 'data/polities.json')
    P = json.load(open(p, encoding='utf-8'))
    n = apply(P['names'])
    if n:
        json.dump(P, open(p, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(n, 'links corrected')
