"""Minimal TopoJSON reader for the border chunks (quantized, delta-encoded arcs).

features(path) -> list of (properties, shapely geometry)
"""
import json
from shapely.geometry import Polygon, MultiPolygon


def _arcs(t):
    tr = t.get('transform')
    out = []
    for arc in t['arcs']:
        pts, x, y = [], 0, 0
        for p in arc:
            if tr:
                x += p[0]; y += p[1]
                pts.append((x * tr['scale'][0] + tr['translate'][0], y * tr['scale'][1] + tr['translate'][1]))
            else:
                pts.append((p[0], p[1]))
        out.append(pts)
    return out


def _ring(arcs, idx):
    pts = []
    for i in idx:
        a = arcs[i] if i >= 0 else arcs[~i][::-1]
        pts.extend(a if not pts else a[1:])
    return pts


def _geom(arcs, g):
    if g['type'] == 'Polygon':
        rings = [_ring(arcs, r) for r in g['arcs']]
        polys = [Polygon(rings[0], rings[1:])]
    elif g['type'] == 'MultiPolygon':
        polys = []
        for poly in g['arcs']:
            rings = [_ring(arcs, r) for r in poly]
            polys.append(Polygon(rings[0], rings[1:]))
    else:
        return None
    polys = [p if p.is_valid else p.buffer(0) for p in polys if len(p.exterior.coords) >= 4]
    if not polys:
        return None
    return polys[0] if len(polys) == 1 else MultiPolygon([q for p in polys for q in (p.geoms if p.geom_type == 'MultiPolygon' else [p])])


def features(path):
    t = json.load(open(path))
    arcs = _arcs(t)
    obj = t['objects'][next(iter(t['objects']))]
    out = []
    for g in obj['geometries']:
        geom = _geom(arcs, g)
        if geom is not None and not geom.is_empty:
            out.append((g.get('properties', {}), geom))
    return out
