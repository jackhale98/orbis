# Orbis

A fast, phone-first historical atlas. Spin a globe, drag the timeline from 3400 BC to 2024, and watch borders change — with **wars, battles, treaties and alliances drawn as lines between the countries involved**.

**Live:** https://jackhale98.github.io/orbis/ (installable as an app, works offline)

## Using it
- **Drag the timeline**, tap ‹ › (hold to speed up), swipe sideways on the year, or tap the year to type one.
- **Tap a country** to see who it was at war with, its alliances and nearby treaties. Tap a territory twice to jump to its empire.
- **Tap a red war line** to follow that war: participants light up and battles appear as you scrub through it.
- **Tap the summary under the year** ("3 wars · 2 treaties") for everything happening that year.
- **Search** empires, wars, battles and treaties.

## How it's fast
- No map server or build step at runtime: static files on GitHub Pages, MapLibre GL in globe mode.
- Borders are pre-simplified TopoJSON split into 13 eras (~40–190 KB gzipped each). Changing the year only changes a filter on data already on the GPU side; neighbouring eras are pre-loaded in the background.
- A service worker caches everything after the first visit, so it opens instantly and works offline.

## Data
| What | Source | Licence |
|---|---|---|
| Borders 3400 BC–2024 | [Cliopatria](https://github.com/Seshat-Global-History-Databank/cliopatria), Seshat Global History Databank | CC BY 4.0 (simplified and split by era here) |
| Wars, battles, treaties | [Wikidata](https://www.wikidata.org) | CC0 |
| Coastlines, lakes, rivers | [Natural Earth](https://www.naturalearthdata.com) | Public domain |
| Map engine | [MapLibre GL JS](https://maplibre.org) | BSD-3 |
| Label font | Open Sans via [openmaptiles/fonts](https://github.com/openmaptiles/fonts) | OFL / Apache 2.0 |

Historic borders are approximate (more so the further back you go), and event coverage is only as good as Wikidata.

## Rebuilding data
- **Events:** the *Build event data from Wikidata* workflow runs monthly (or run it by hand from the Actions tab). It writes `data/events.json` and redeploys.
- **Borders:** `python3 build/borders.py cliopatria.geojson` (needs `shapely` and `mapshaper`), then commit `data/`.
