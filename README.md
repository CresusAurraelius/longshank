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
