# Guide for AI models and new contributors

Longshank is a static website of long-trail elevation profiles. No build step, framework or server. The one dependency, Leaflet, is in `vendor/` and loads when the map is first opened.
Read this file, then open only the file your task needs.

## Where things are
| Path | What it is | Read it when |
|---|---|---|
| `index.html` | Page text, styles, controls | Changing wording, layout or colours |
| `app.js` | All behaviour | Changing charts, sliders or file import |
| `map.js` | Trail lines, KMZ export, map tab | Changing the map or the export |
| `data/index.json` | Trail list, one per line | Renaming, regrouping or reordering trails |
| `data/<key>.json` | One trail's numbers | Rarely. Up to 540 KB: never print one whole |
| `lines/<key>.json` | One trail's line, encoded. Up to 554 KB | Never open. Generated |
| `dem/g<col>_<row>.json` | US elevation grid, 43 MB in all | Never open. Generated |
| `tools/add_trail.py` | Adds or replaces a built-in trail | Adding trails |
| `tools/linecode.py` | Simplifies and encodes lines | Changing the line format |
| `tests/check_data.py` | Checks the data files | After any data change |
| `tools/original_build/` | Scripts that made the first 26 trails | Reference only. They need source downloads that aren't in this repo |

## app.js, top to bottom
1. `load`, `pick`, `set`: fetch a trail and change the state `S` (`k` trail, `a` start mile, `L` length, `days`, `rev` reversed, `solid` stronger water only)
2. `draw`: draws everything from `S`. Every change goes through `set`, which calls `draw`
3. `tab`, `save`: switch between profile and map; export the KMZ
4. `find`: least climbing, or shortest dry gap
5. Routes people add: `unzip`, `parse`, `join`, `tiles` (online heights), `grid` (heights from `dem/`), `cumup`, `make`, `open`
6. `boot`: loads the list and wires up the controls

## Data format
- Units: miles and feet.
- `z`: elevation every 0.1 mile. `up`: cumulative climb at the same points, ignoring bumps under 10 ft. Descent = climb minus net elevation change.
- `w`: water, `[mile, name, class]`. Classes: `a` listed, dependable; `b` listed, doubtful; `c` modelled stream; `d` modelled small stream.
- `places`: labels, `[mile, name]`.
- In `index.json`: `low` = 1 where climb reads low; `nowater` = `[from, to]` miles with no water list; `best` = the 135 miles with the least climbing.
- `lines/`: `g` = list of pieces; a new piece starts where the source has a gap. Each piece is Google polyline coding with three values per point: longitude, latitude (1e-5 degree) and trail mile (0.001). Routes people add keep the same `g` in the browser.
- `dem/`: 1-degree cells keyed `lon_lat` (south-west corner). Each is `[n, base64]` of zlib-compressed, delta-coded 16-bit heights in 2 m units. `grid_heights` in `tools/add_trail.py` is the clearest decoder.

## Rules
- `cumup` and `join` exist in both `app.js` and `tools/add_trail.py`. Change both or neither. The same goes for `encode` and `simplify` in `map.js` and `tools/linecode.py`.
- Text from files people add is untrusted: pass it through `esc()` before it reaches HTML.
- People's files must never leave their browser.
- Never present modelled streams as confirmed water.
- Credit every new data source in `README.md` and in the trail's `src`. Don't add tracks that are sold or marked not for redistribution.
- Python style: configuration block at the top, no argparse, forward slashes, runs in Spyder.

## Before you commit
1. `python tests/check_data.py`
2. `python -m http.server`, open the page, switch trails, drag the window, open the map in topo and satellite, export a KMZ, add a KMZ, and check it at phone width.

3. If you changed `app.js` or `map.js`, raise the `?v=` number on both script tags in `index.html`. Otherwise browsers can pair the new page with an old cached script.

Pushing to `main` updates the live site.
