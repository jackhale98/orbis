#!/usr/bin/env python3
"""Write data-versions.js for an assembled site: python3 build/data_versions.py <site_dir>

The data files refer to each other by position (a border shape carries the index of its row in
polities.json), so files from two different builds must never be mixed. Every data file is
therefore requested as "<path>?v=<hash of its contents>", and the service worker checks that what
it got matches. A file that hasn't changed keeps its hash, so nobody downloads it again.
"""
import hashlib, json, os, sys

site = sys.argv[1]
out = {}
for folder, _, files in [x for top in ('data', 'summaries') for x in os.walk(os.path.join(site, top))]:
    for f in files:
        if f.endswith('.json') and not (f == 'meta.json' and folder.endswith('summaries')):
            p = os.path.join(folder, f)
            out[os.path.relpath(p, site).replace(os.sep, '/')] = hashlib.sha256(open(p, 'rb').read()).hexdigest()[:12]
open(os.path.join(site, 'data-versions.js'), 'w').write(
    '// Written by build/data_versions.py\nself.ORBIS_DATA = ' + json.dumps(dict(sorted(out.items())), indent=0) + ';\n')
print('data-versions.js:', len(out), 'files')
