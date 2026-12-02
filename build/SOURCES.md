# Adding data sources

Orbis is built from sources listed in `build/sources.json`. Add a better source
for one period or region and it takes over there, while Cliopatria still fills
in everywhere else.

## Border sources

Each entry in `"borders"` is a GeoJSON file (or a `.zip` containing one), given as a
path in this repo or a URL. Polygons need a name and the years they apply to.

```jsonc
{
  "id": "napoleonic-europe",              // short unique id
  "title": "Atlas of Napoleonic Europe",  // shown in credits
  "license": "CC BY 4.0",                 // check you're allowed to redistribute it
  "homepage": "https://example.org/atlas",
  "path": "sources/borders/napoleonic.geojson",
  "priority": 10,                         // higher wins; Cliopatria is 0
  "from": 1789, "to": 1815,               // optional: the window it controls (default: its own year range)
  "region": "auto",                       // "auto" (where its shapes are), "world", or a path to a GeoJSON outline
  "fields": {                             // map its property names onto ours (defaults shown)
    "name": "Name", "from": "FromYear", "to": "ToYear",
    "wikidata": "Wikidata", "wikipedia": "Wikipedia",
    "type": "Type", "memberOf": "MemberOf", "components": "Components"
  }
}
```

**Snapshot maps** (one file per year, like many historical atlases) list their files
with the years each one stands for:

```jsonc
"files": [
  { "path": "sources/borders/europe_1789.geojson", "from": 1789, "to": 1799 },
  { "path": "sources/borders/europe_1800.geojson", "from": 1800, "to": 1806 }
]
```

**How it combines:** within the source's window, every lower-priority shape is cut by
its region (so neighbouring areas stay intact), and its own shapes are added. Outside
the window nothing changes.

**Link it to the wars:** give polities a `Wikidata` id (e.g. `Q71084` for the French First
Republic). That's how war, battle and treaty participants find the right shape on the map.

**Optional extras** use Cliopatria's conventions: `Type: "RELATION"` for an alliance or
union (with `Components: "A;B"`), a name in parentheses with `MemberOf` on its members
for an empire drawn as an outline over its territories.

Rebuild with `python3 build/borders.py` (needs `shapely` and `mapshaper`), then commit `data/`.

## Event sources

Wikidata is queried by `build/events.py` (monthly in GitHub Actions). To add wars,
battles, treaties or key events from another dataset, drop a JSON file into `sources/events/`:

```jsonc
{
  "id": "my-dataset", "title": "…", "license": "…", "homepage": "…",
  "wars":     [{ "id": "Q12345 or any unique text", "title": "Wikipedia title", "start": 1618, "end": 1648,
                 "lon": 11.0, "lat": 50.5, "participants": ["Q154741", {"name": "Bohemian rebels", "lon": 14.4, "lat": 50.1}] }],
  "battles":  [{ "title": "…", "year": 1620, "lon": 14.3, "lat": 50.08, "war": "id of a war above or a Wikidata id",
                 "participants": ["Q…"] }],
  "treaties": [{ "title": "…", "year": 1648, "lon": 7.6, "lat": 51.96, "participants": ["Q…", "Q…"] }],
  "events":   [{ "title": "Defenestration of Prague", "year": 1618, "lon": 14.4, "lat": 50.09,
                 "kind": "revolution", "participants": ["Q…"] }]   // kind: revolution | disaster | epidemic | exploration | event
}
```

Participants are Wikidata ids where possible (they then attach to the right country on the
map for that year), or `{name, lon, lat}` for anyone without one. Items whose `id` matches
a Wikidata item already loaded replace it, so you can also correct Wikidata's version.
These files are merged on the next event build.

Every item can also carry `"importance"` (default 25, roughly "number of Wikipedia
languages") which decides what shows first when a year is busy.

## Physical geography

`build/geography.py` rebuilds coastlines, lakes, rivers and the named regions
(mountain ranges, deserts, basins, plateaus, deltas, seas, peaks) from Natural Earth.
These are present-day features — the Aral Sea, coastlines and river courses of the past
aren't modelled yet. A historical-hydrography source could be added the same way as borders.
