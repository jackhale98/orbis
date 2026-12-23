# Orbis

A fast, phone-first historical atlas. Spin a globe, drag the timeline from 3400 BC to 2024, and watch borders change — with **wars, battles, treaties and alliances drawn as lines between the countries involved**.

**Live:** https://jackhale98.github.io/orbis/ (installable as an app, works offline)

## Using it
- **Drag the timeline**, tap ‹ › (hold to speed up), swipe sideways on the year, or tap the year to type one.
- **Tap a country** to see who it was at war with, its alliances and nearby treaties. Tap a territory twice to jump to its empire.
- **Tap a red war line** to follow that war: participants light up and battles appear as you scrub through it.
- **Tap the summary under the year** ("3 wars · 2 treaties") to open *The world in…*: ongoing wars, battles, treaties, alliances and key events (revolutions, epidemics, disasters, expeditions), with filter chips that also filter the globe. Tap any country chip to jump to it.
- **Dice button** takes you to a random war, battle, event or empire.
- **Geography**: seas, mountain ranges, deserts, basins, plateaus, peaks, rivers and lakes are labelled (toggle in Layers).
- **Map style** (Layers): *Plain*, *Relief* (Natural Earth II, a painted physical map) or *Satellite* (NASA Blue Marble); country colours become tints over imagery.
- **Months**: when a year has dated battles, treaties or events, a month rail appears down the left of the globe — tap or slide along it to see that month's fighting (earlier months fade). At ¼× and ⅒× playback steps month by month. About 81% of battles have a month (95% after 1800, 19% before AD 1000).
- **Back**: moving from a war to a country or battle adds a "‹ Back" link to the sheet.
- **Cities & ancient places** (Layers): cities sized by their population that year — tap for a population chart; Pleiades ancient places appear as you zoom in.
- **Tap geography** (seas, ranges, deserts, peaks, rivers, lakes) for its Wikipedia summary and who held it that year.
- **Playback**: the speed button next to play goes from ⅒× to 4×. **Hold still on the timeline** to switch to fine mode and move one year at a time.
- **Search** states, wars, battles, treaties, events, alliances, rulers, cities and ancient places. Words can come in any order and without punctuation ("battle hastings", "world war 2"); typing a year offers to go there.
- **Share this view** at the end of any entry copies a link to it. The address always holds the whole view: `#y=1942&at=lon,lat,zoom&open=war:Q362`.
- **On a wide screen** (or a phone on its side) entries open in a panel down the left, and pointing at anything on the map names it.
- **Keyboard:** ← → one year (with Shift, ten), Page Up / Page Down a century, Space plays, G types a year, / searches, R is random, W A S D and + − move the map, Esc closes.

## How it's fast
- No map server or build step at runtime: static files on GitHub Pages, MapLibre GL in globe mode.
- Borders are pre-simplified TopoJSON split into 26 eras (~40–220 KB gzipped each). Changing the year only changes a filter on data already on the GPU side; neighbouring eras are pre-loaded in the background.
- A service worker caches everything after the first visit, so it opens instantly and works offline.
- The data files refer to each other by position, so each is requested by a hash of its contents (`build/data_versions.py`, run at deploy). Two versions can't be mixed, and unchanged files aren't downloaded again.

## Data
| What | Source | Licence |
|---|---|---|
| Borders 3400 BC–2024 | [Cliopatria](https://github.com/Seshat-Global-History-Databank/cliopatria), Seshat Global History Databank | CC BY 4.0 (simplified and split by era here) |
| Peoples & cultural regions where no state is mapped (dashed) | [historical-basemaps](https://github.com/aourednik/historical-basemaps) by André Ourednik — used only to fill gaps | GPL-3.0 |
| City populations 2250 BC–1975 (1,588 cities) | Tertius Chandler (1987), geocoded by [Reba, Reitsma & Seto 2016](https://doi.org/10.6084/m9.figshare.2059494) | CC BY 4.0 |
| Ancient places (13,000 settlements, forts, ports, sanctuaries) | [Pleiades](https://pleiades.stoa.org) | CC BY |
| Wars, battles, treaties | [Wikidata](https://www.wikidata.org) | CC0 |
| Coastlines, lakes, rivers, seas, ranges, deserts, peaks; Relief map | [Natural Earth](https://www.naturalearthdata.com) | Public domain |
| Satellite map | NASA Blue Marble Next Generation (topography & bathymetry) | Public domain |
| Map engine | [MapLibre GL JS](https://maplibre.org) | BSD-3 |
| Label font | Open Sans via [openmaptiles/fonts](https://github.com/openmaptiles/fonts) | OFL / Apache 2.0 |
| Text face | Libre Caslon Text (Pablo Impallari) via Fontsource | OFL |

Because the gap-filling data is GPL-3.0, the combined `data/` folder is distributed under GPL-3.0.

Historic borders are approximate (more so the further back you go), and event coverage is only as good as Wikidata.

## Adding sources
Better data for a particular period or region can be layered on top: list it in `build/sources.json` with a priority, year window and region, and it replaces Cliopatria only there. Extra wars, battles, treaties and events go in `sources/events/*.json`. See [build/SOURCES.md](build/SOURCES.md).

## Rebuilding data
- **Events:** the *Build event data from Wikidata* workflow runs monthly (or run it by hand from the Actions tab). It writes `data/events.json` and redeploys.
- **Rulers and capitals:** the *rulers* workflow runs `build/rulers.py`. Mistakes in Wikidata that can't wait for a fix there are corrected in `build/ruler_fixes.json`.
- **Checks:** `python3 build/check_data.py` looks for impossible dates, broken references and big losses. The workflows run it before committing or publishing data, so a failed query can't replace good data.
- **Borders:** `python3 build/borders.py` (reads `build/sources.json`; needs `shapely` and `mapshaper`), then commit `data/`.
- **Geography:** `python3 build/geography.py`.
- **Imagery:** the *Build imagery tiles* workflow cuts WebP tiles (`build/imagery.py`) and publishes them to the `tiles` branch, which is merged in at deploy time so `main` stays small.

## Tests
`node tests/app.mjs` opens the app in Chromium (needs [Playwright](https://playwright.dev)) and checks what a visitor would notice; add names to run only some, e.g. `node tests/app.mjs search sw`. The *Tests* workflow runs them on every push.

## Downloading the data

Every deploy builds tidy downloads from the app's data (`build/downloads.py`, run by the Pages workflow): CSV tables for polities, wars, battles, treaties, events, rulers, capitals, succession and city populations, GeoJSON for borders, peoples and Roman roads, a README describing every column and licence, and one zip with everything. They're listed in the app under ⓘ → *Download the data*, and live at `/downloads/` on the site (`downloads/manifest.json` lists them). Files that come from sources with different licences are kept apart.
