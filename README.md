# Longshank

Slide a window along 27 long trails to see the climb, the daily splits and, where it's known, the water.
See the stretch on a topo or satellite map, and export it as a KMZ line for Google Earth, CalTopo or similar.
Or add your own KMZ, KML or GPX and get the same sliders.

**Site: https://cresusaurraelius.github.io/longshank/**

## Publishing
It's a static site with no build step. In [Settings → Pages](https://github.com/CresusAurraelius/longshank/settings/pages),
select **Deploy from a branch**, choose **main** and **/ (root)**, and save. After that, every push to `main` updates the site.

To run it locally: `python -m http.server`, then open http://localhost:8000. Opening `index.html` directly won't work.

## Adding a built-in trail
Fill in the configuration at the top of `tools/add_trail.py`, run it, run `python tests/check_data.py`, then commit.

Link straight to a trail with its key: `/longshank/#pct`, `/longshank/#azt`.

## Accuracy
For planning, not navigation. Lines and water data are several years old in places, and closures aren't shown.
Modelled streams come from terrain, not field reports. Climb reads low on trails marked `low` in `data/index.json`.
Lines are simplified to within 3 m of the source. The New England Trail's source is spaced points, so its line cuts corners and measures 11% short.

## Route Finder

Run [tools/run_longshank.py](tools/run_longshank.py) in Spyder with F5, or use the local server above. Choose **Route Finder** in a current browser. San Pedro Parks in New Mexico opens with a sample loop. No Python packages are required to view a pack. The map requests USGS tiles. Select **Lines only** to hide the basemap.

1. Use **Open .lsdb** to select a local `FourCorners.lsdb` for Arizona, Colorado, New Mexico and Utah. Select it again after reloading the page. Your file stays on your computer. The browser reads only nearby compressed tiles.
2. Choose a place or enter latitude, longitude. After panning or zooming, click **Load map area**. Fit your intended hike in the view first. The demo uses a fixed area at startup. One load covers up to 8° per side and 1.1 million vertices. Past 1.25°, bends under about 8 m are dropped from the drawn line (mileage is unaffected), and roads load only if the track & road limit is above zero. **Skip city paths** hides unnamed or paved paths in dense blocks beside streets.
3. Pick OpenStreetMap or Forest Service. **Inspect** shows a line's source attributes. The two routing networks stay separate to avoid counting duplicate alignments as loops. OSM requires shared node IDs. Forest Service lines must share coordinates rounded to a millionth of a degree. A crossing alone doesn't make a junction.
4. Click **Start** and then the map. Pins snap to the nearest eligible vertex within a quarter mile, or about 12 screen pixels when zoomed out. Optionally click **Objective** to drop a target pin anywhere (including off-trail) — the finder connects from the nearest reachable trail by straight line and continues on a loop (Loop mode) or ends at the objective / continues to Pickup (Thru mode). **Loop** allows a shared approach up to the slider limit and at most one fifth of total length each way. Set it to zero for a pure circuit. **Thru** accepts an optional Pickup pin or suggests ends near roads. Confirm a legal, drivable pickup yourself.
5. Set the mileage range (sliders or typed overrides up to 2,000 mi), **Track & road limit**, and optional **Trailless connector** (0–10 mi straight-line bushwhack links, drawn as dashed orange lines). Zero keeps the search on mapped trails. Small 12 m gaps are off by default; red markers and separate GPX segments flag those guesses.
6. Choose **Find routes**. Suggested routes appear in the scrollable panel beside the map, and ranking sliders reorder candidates instantly. Select a route, then use the color menu below the map to see remoteness or trail quality. Save GPX, or send a gap-free route to **Profile** for elevation, daily splits and KMZ export. Finder routes have no water inventory.

### Reading the results

- **Remoteness** is the length-weighted mean straight-line distance to mapped vehicle corridors. A roughly 100 m grid includes ordinary roads, tracks, closed Forest Service roads and some motorized paths. Distance saturates at 5 mi. Border effects, missing roads and old alignments affect this estimate.
- **Trail quality** uses OSM trail visibility, smoothness and hiking difficulty. Forest Service development classes 1, 2 and 3–5 supply rough, intermediate and more developed estimates. OSM trail vertices without tags can borrow a class within about 31 m, including from a parallel trail. Unknowns and road miles are neutral. Coverage is the fraction of route mileage with estimates. Neither source reports live tread or recent maintenance.
- **Distance from start** rewards maximum radius for loops and endpoint separation for thrus. **New terrain** rewards enclosed area and discounts repeated approaches, close returns and indirect traverses. Length and low road mileage also help. **Rounder loop** moves the ranking toward a circle (4π × area ÷ length²), or a straight line for thrus. The search first follows circles of several sizes through the start, then explores up to 85,000 states or 2,500 candidates, limits path depth and presents up to six distinct choices. A better path can exist outside this sample.
- Verify access, restrictions, trail condition, water and junctions before traveling. Exclusions cover some tagged restrictions and omit some usable trails. A mapped line does not establish public access. Road proximity is independent of road status.

### Rebuild the database

Use a 64-bit Python environment with several GB of available memory and at least 6 GB of free disk. In the same environment as Spyder, install the builder dependencies with:

```sh
python -m pip install "osmium>=4" "shapely>=2" "pyshp>=3" numpy scipy pillow
```

Run [tools/build_atlas.py](tools/build_atlas.py) with F5 or `python tools/build_atlas.py`. Paths are at the top. The script downloads missing files into `../west/`, uses `../atlas/` for temporary data and writes `../atlas/FourCorners.lsdb` plus the small `finder-demo.lsdb` in the site. Set `REFRESH = True` to replace previous inputs. Use a trusted local work directory for the intermediate Python caches. The full file is excluded from Git. Its first build was about 252 MB. The sample and full pack use the same reader.

With Node 22+, run `node tests/check_finder.cjs`. Set the environment variable `LONGSHANK_ATLAS` to the full pack path to test all four states too. The file has an LS01 signature, a little-endian 32-bit JSON header length, a UTF-8 tile index and individually gzipped JSON arrays. See `package` and `unpack` for the record format.

### Coverage and attribution

- © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), via [Geofabrik state extracts](https://download.geofabrik.de/north-america/us.html). The sample and full derived databases are available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The builder keeps mapped paths, footways (including urban sidewalks), steps, bridleways, cycleways, tracks, selected unpaved roads and likely forest roads identified by name or reference. A track can be wider or narrower than two wheel ruts.
- USDA Forest Service [TrailNFS](https://data.fs.usda.gov/geodata/edw/edw_resources/shp/S_USA.TrailNFS_Publish.zip) terrestrial trails and [RoadCore](https://data.fs.usda.gov/geodata/edw/edw_resources/shp/S_USA.RoadCore_FS.zip) road inventories. A buffered state boundary uses [US Census county polygons distributed by Plotly](https://github.com/plotly/datasets/blob/master/geojson-counties-fips.json).
- The source inventories overlap. Counts in the full header refer to OSM ways and agency line parts, not unique hikes. The two sources miss some trails, roads, changes and closures. The CDT is included wherever the underlying segments are mapped and eligible. A designated route's road walks may interrupt trail-only searches.

## Sources and terms
Each dataset keeps its owner's terms. Check them before any commercial use.

| Data | Source |
|---|---|
| Elevation | Copernicus DEM GLO-90, © DLR/ESA. Added routes: Terrain Tiles on AWS (Mapzen; USGS 3DEP, SRTM, GMTED2010 and others) |
| Maps | US: USGS The National Map. Elsewhere: OpenTopoMap (CC-BY-SA, © OpenStreetMap contributors) and Esri World Imagery. Drawn with Leaflet (BSD-2, in `vendor/`) |
| Appalachian Trail | ATC centerline, 2014; heights via the SectionsHiked project |
| Pacific Crest Trail | PCTA centerline; water from Halfmile project waypoints, 2016 |
| Continental Divide Trail | CDT Coalition, 2016; New Mexico water from the hikers' report, 2014–15; other water modelled |
| Santa Fe to Taos | CalTopo export, with a gap filled from US Forest Service trail data; water modelled |
| Colorado Trail | COTREX; water modelled |
| Arizona Trail | Tracks via the SectionsHiked project; water from the Arizona Trail Association databook, 2023 |
| Other National Scenic Trails | Agency and association data via the SectionsHiked project |
| John Muir Trail | JMT Planner project; water from Halfmile |
| Long Trail, Pinhoti Trail | H. Snetzer, CC BY-SA 4.0 |
| Superior Hiking Trail | Lake County, MN and partners, via the North Country Trail viewer project |
| Finger Lakes Trail | © OpenStreetMap contributors, ODbL |
| Routes outside the US | Disha trail data, © OpenStreetMap contributors, ODbL |

Not affiliated with any trail association.
