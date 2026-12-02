#!/usr/bin/env python3
"""Cut world imagery into Web Mercator tiles (WebP, 512px) for the Orbis base map.

Usage: python3 build/imagery.py OUT_DIR [--only sat|relief] [--src-sat FILE] [--src-relief FILE]
Needs: numpy, pillow. Downloads sources when no --src-* file is given (runs in GitHub Actions).

Styles
  sat     NASA Blue Marble Next Generation, topography + bathymetry, July 2004 (public domain)
  relief  Natural Earth II with shaded relief and water (public domain)
Writes OUT_DIR/<style>/{z}/{x}/{y}.webp and OUT_DIR/meta.json.
"""
import io, json, math, os, sys, urllib.request, zipfile
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
T = 512  # tile size

STYLES = {
    'sat': {
        'title': 'NASA Blue Marble (topography & bathymetry)', 'license': 'Public domain', 'maxzoom': 5,
        'urls': ['https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/july/world.topo.bathy.200407.3x21600x10800.jpg',
                 'https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/july/world.topo.bathy.200407.3x5400x2700.jpg'],
        'quality': 80,
    },
    'relief': {
        'title': 'Natural Earth II with shaded relief and water', 'license': 'Public domain', 'maxzoom': 5,
        'urls': ['https://naciscdn.org/naturalearth/10m/raster/NE2_HR_LC_SR_W.zip',
                 'https://naciscdn.org/naturalearth/50m/raster/NE2_50M_SR_W.zip'],
        'quality': 82,
    },
}


def fetch(urls, cache='build/cache'):
    os.makedirs(cache, exist_ok=True)
    for u in urls:
        local = os.path.join(cache, u.rsplit('/', 1)[-1])
        try:
            if not os.path.exists(local):
                print('downloading', u, flush=True)
                req = urllib.request.Request(u, headers={'User-Agent': 'OrbisAtlasBuilder/1.0'})
                with urllib.request.urlopen(req, timeout=600) as r, open(local + '.part', 'wb') as f:
                    while chunk := r.read(1 << 20):
                        f.write(chunk)
                os.rename(local + '.part', local)
            return local
        except Exception as e:
            print('  failed:', e, flush=True)
    raise SystemExit('no source could be downloaded')


def open_image(path):
    if path.endswith('.zip'):
        with zipfile.ZipFile(path) as z:
            name = next(n for n in z.namelist() if n.lower().endswith(('.tif', '.tiff', '.jpg', '.png')) and not n.startswith('__'))
            return Image.open(io.BytesIO(z.read(name))).convert('RGB')
    return Image.open(path).convert('RGB')


def tiles(img, out, maxzoom, quality):
    """Equirectangular (lon -180..180, lat 90..-90) -> XYZ Web Mercator tiles."""
    W0, H0 = img.size
    count = 0
    for z in range(maxzoom + 1):
        n = 1 << z
        # Downsample once per zoom so low zooms are smooth (no aliasing), keep ~2x headroom.
        tw = min(W0, 2 * n * T)
        src = img if tw == W0 else img.resize((tw, tw // 2), Image.BOX)
        A = np.asarray(src, dtype=np.float32)
        H, W = A.shape[:2]
        ii = (np.arange(T) + 0.5) / T
        for ty in range(n):
            Y = (ty + ii) / n
            lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * Y))))
            r = np.clip((90 - lat) / 180 * H - 0.5, 0, H - 1.001)
            r0 = r.astype(np.int32); fr = (r - r0)[:, None, None]
            for tx in range(n):
                X = (tx + ii) / n
                c = np.clip(X * W - 0.5, 0, W - 1.001)
                c0 = c.astype(np.int32); fc = (c - c0)[None, :, None]
                a = A[r0][:, c0]; b = A[r0][:, c0 + 1]; cc = A[r0 + 1][:, c0]; d = A[r0 + 1][:, c0 + 1]
                px = (a * (1 - fc) + b * fc) * (1 - fr) + (cc * (1 - fc) + d * fc) * fr
                os.makedirs(f'{out}/{z}/{tx}', exist_ok=True)
                Image.fromarray(px.clip(0, 255).astype(np.uint8)).save(f'{out}/{z}/{tx}/{ty}.webp', 'WEBP', quality=quality, method=5)
                count += 1
        print(f'  z{z}: {n * n} tiles', flush=True)
    return count


def main():
    out = sys.argv[1]
    args = sys.argv[2:]
    only = args[args.index('--only') + 1] if '--only' in args else None
    meta = {}
    if os.path.exists(f'{out}/meta.json'):
        meta = json.load(open(f'{out}/meta.json'))
    for key, st in STYLES.items():
        if only and key != only:
            continue
        flag = f'--src-{key}'
        path = args[args.index(flag) + 1] if flag in args else fetch(st['urls'])
        print(key, 'from', path, flush=True)
        img = open_image(path)
        maxz = st['maxzoom']
        # don't invent detail the source doesn't have
        while maxz > 0 and (1 << maxz) * T > img.size[0] * 1.6:
            maxz -= 1
        n = tiles(img, f'{out}/{key}', maxz, st['quality'])
        meta[key] = {'title': st['title'], 'license': st['license'], 'maxzoom': maxz, 'tileSize': T, 'tiles': n, 'source': os.path.basename(path)}
    json.dump(meta, open(f'{out}/meta.json', 'w'), indent=1)
    print(json.dumps(meta, indent=1))


if __name__ == '__main__':
    main()
