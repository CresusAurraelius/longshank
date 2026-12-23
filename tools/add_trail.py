"""
Add a built-in trail to the site from a GPX, KML or KMZ file.

Fill in the configuration below and run. It writes data/<KEY>.json and lines/<KEY>.json, and updates data/index.json.
Running it again with the same KEY replaces that trail. Afterwards run tests/check_data.py, then commit.

Heights come from the file if it has them, otherwise from the dem/ grid (lower 48 states only).
Waypoints or placemarks named like water sources become water marks.
Needs numpy.
"""
import base64, json, os, re, zipfile, zlib
import xml.etree.ElementTree as ET
import numpy as np
from linecode import encode, simplify

# ---------------- configuration ----------------
IN_FILE   = 'C:/trails/gpx/hayduke.gpx'
KEY       = 'hayduke'                    # short, lowercase, used in the link: #hayduke
NAME      = 'Hayduke Trail'
GROUP     = 'State and regional trails'  # must match a group in data/index.json, or makes a new one
START     = 'Arches National Park, UT'
END       = 'Zion National Park, UT'
SOURCE    = 'Line: where the track came from, and its year.'
PLACES    = []                           # [('Moab', 38.573, -109.55), ...] labels within 4 miles of the trail
REVERSE   = False                        # True = the file runs the other way
USE_GRID  = False                        # True = ignore heights in the file
WATER_MAX_MI = 0.5
WATER_WORDS  = r'water|spring|creek|river|lake|stream|well\b|tank|trough|spigot|faucet|pond|cienega|\brio\b'
NOT_WATER    = r'\bdry\b|no water|trailhead|junction'
# -----------------------------------------------

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))).replace('\\', '/')
FT, STEP, NOISE, WINDOW = 3.28084, 0.0625, 10, 135


def local(e):
    return e.tag.split('}')[-1]


def child(e, name):
    return next(((c.text or '').strip() for c in e if local(c) == name), '')


def coords(text):
    out = []
    for q in text.split():
        v = q.split(',')
        if len(v) > 1:
            out.append((float(v[0]), float(v[1]), float(v[2]) if len(v) > 2 and v[2] else np.nan))
    return out


def read(path):
    if path.lower().endswith('.kmz'):
        with zipfile.ZipFile(path) as z:
            roots = [ET.fromstring(z.read(n)) for n in z.namelist() if n.lower().endswith('.kml')]
    else:
        roots = [ET.parse(path).getroot()]
    lines, points = [], []
    gpx = lambda e: (float(e.get('lon')), float(e.get('lat')), float(child(e, 'ele') or 'nan'))
    for root in roots:
        for e in root.iter():
            t = local(e)
            if t in ('trkseg', 'rte'):
                lines.append([gpx(c) for c in e if local(c) in ('trkpt', 'rtept')])
            elif t == 'wpt':
                points.append((gpx(e), child(e, 'name'), ' '.join(child(e, k) for k in ('name', 'desc', 'cmt', 'type', 'sym'))))
            elif t == 'Placemark':
                for s in e.iter():
                    if local(s) == 'LineString':
                        lines.append(coords(child(s, 'coordinates')))
                    elif local(s) == 'Point':
                        p = coords(child(s, 'coordinates'))
                        if p:
                            points.append((p[0], child(e, 'name'), child(e, 'name') + ' ' + child(e, 'description')))
    return [np.array(x) for x in lines if len(x) > 1], points


def miles(a, b):
    a, b = np.radians(np.asarray(a)[..., :2]), np.radians(np.asarray(b)[..., :2])
    h = np.sin((b[..., 1]-a[..., 1])/2)**2 + np.cos(a[..., 1])*np.cos(b[..., 1])*np.sin((b[..., 0]-a[..., 0])/2)**2
    return 7917.51 * np.arcsin(np.sqrt(h))


def join(lines):
    """Join pieces end to end, nearest ends first. Gaps over 0.3 mile add no miles."""
    rest = sorted(lines, key=len, reverse=True)
    parts = [rest.pop(0)]
    while rest:
        head, tail = parts[0][0], parts[-1][-1]
        d, i, how = min((float(miles(p, q)), i, how) for i, x in enumerate(rest)
                        for how, p, q in ((0, tail, x[0]), (1, tail, x[-1]), (2, head, x[-1]), (3, head, x[0])))
        x = rest.pop(i)
        if d > 0.3:
            print(f'  gap of {d:.1f} miles between pieces')
        x = x[::-1] if how in (1, 3) else x
        parts.append(x) if how < 2 else parts.insert(0, x)
    return parts


def grid_heights(lon, lat):
    blocks, cells, z = {}, {}, np.full(len(lon), np.nan)
    for k, (x, y) in enumerate(zip(lon, lat)):
        lo, la = int(np.floor(x)), int(np.floor(y))
        key = f'{lo}_{la}'
        if key not in cells:
            f = f'{ROOT}/dem/g{(lo+125)//8}_{(49-la)//8}.json'
            if f not in blocks:
                blocks[f] = json.load(open(f)) if os.path.exists(f) else {}
            c = blocks[f].get(key)
            if c:
                n = c[0]
                b = np.frombuffer(zlib.decompress(base64.b64decode(c[1])), 'u1').reshape(2, -1).astype(int)
                d = (b[0] | b[1] << 8).astype('u2').astype('i2').reshape(n, n)
                cells[key] = np.cumsum(np.cumsum(d, 0, dtype='i2'), 1, dtype='i2').astype(float) * 2
            else:
                cells[key] = None
        g = cells[key]
        if g is None:
            continue
        n = len(g)
        u, v = (x - lo) * (n-1), (la + 1 - y) * (n-1)
        i, j = min(n-2, int(u)), min(n-2, int(v))
        a, b = u - i, v - j
        z[k] = (1-b)*((1-a)*g[j, i] + a*g[j, i+1]) + b*((1-a)*g[j+1, i] + a*g[j+1, i+1])
    return z


def cumulative_climb(z):
    turns, state, hi, lo = [0], 0, 0, 0
    for n in range(1, len(z)):
        if state >= 0:
            if z[n] > z[hi]:
                hi = n
            if z[hi] - z[n] > NOISE:
                turns.append(hi); state, lo = -1, n
                continue
        if state <= 0:
            if z[n] < z[lo]:
                lo = n
            if z[n] - z[lo] > NOISE:
                turns.append(lo); state, hi = 1, n
    turns = np.unique(turns + [len(z) - 1])
    d = np.diff(np.interp(np.arange(len(z)), turns, z[turns]), prepend=z[0])
    return np.cumsum(np.maximum(d, 0))


lines, points = read(IN_FILE)
pts, dist, total = [], [], 0.0
for part in join(lines):
    step = miles(part[:-1], part[1:])
    if pts:
        jump = float(miles(pts[-1][-1], part[0]))
        total += jump if jump <= 0.3 else 1e-6
    dist.append(total + np.r_[0, np.cumsum(step)]); pts.append(part); total = dist[-1][-1]
p, d = np.vstack(pts), np.concatenate(dist)
if REVERSE:
    p, d = p[::-1], total - d[::-1]
keep = np.r_[True, np.diff(d) > 0]
p, d = p[keep], d[keep]
s = np.arange(0, d[-1], STEP)
lon, lat = np.interp(s, d, p[:, 0]), np.interp(s, d, p[:, 1])
own = np.isfinite(p[:, 2]).all() and (p[:, 2] != 0).mean() > 0.9 and np.ptp(p[:, 2]) > 3
z = np.interp(s, d, p[:, 2]) if own and not USE_GRID else grid_heights(lon, lat)
bad = ~np.isfinite(z)
if bad.mean() > 0.02:
    raise SystemExit('No heights: this file has none, and the route leaves the lower 48 states.')
z = np.interp(s, s[~bad], z[~bad]) * FT
up = cumulative_climb(z)


jump = np.r_[False, miles(p[:-1], p[1:]) - np.diff(d) > 0.25]
pieces = [np.c_[q[:, :2], q[:, 3]] for q in np.split(np.c_[p, d], np.where(jump)[0]) if len(q) > 1]
pieces = [encode(q[simplify(q)]) for q in pieces]


def nearest(x, y):
    off = np.hypot((lon - x) * np.cos(np.radians(y)), lat - y) * 69.1
    return round(float(s[off.argmin()]), 1), off.min()


water = []
for (x, y, _), name, text in points:
    if re.search(WATER_WORDS, text, re.I) and not re.search(NOT_WATER, text, re.I):
        m, off = nearest(x, y)
        if off <= WATER_MAX_MI:
            water.append([m, (name or 'Water')[:60], 'a'])
water.sort()
places = []
for name, y, x in PLACES:
    m, off = nearest(x, y)
    if off <= 4:
        places.append([m, name])
    else:
        print('  not near the trail, skipped:', name)

m10 = np.arange(0, s[-1] + 1e-9, 0.1)
at = lambda v: [int(q) for q in np.interp(m10, s, v).round()]
length = round(float(m10[-1]), 1)
entry = dict(key=KEY, group=GROUP, name=NAME, start=START, end=END, src=SOURCE, len=length, low=0, water=len(water))
if length >= WINDOW:
    a = np.arange(0, length - WINDOW + 0.01, 0.5)
    e = np.interp(a + WINDOW, s, up) - np.interp(a, s, up)
    i = int(e.argmin())
    entry['best'] = dict(a=float(a[i]), up=round(float(e[i])))
    if water:
        marks = [a[i]] + [w[0] for w in water if a[i] < w[0] < a[i] + WINDOW] + [a[i] + WINDOW]
        entry['best']['gap'] = round(float(np.diff(marks).max()), 1)
with open(f'{ROOT}/data/{KEY}.json', 'w', encoding='utf-8') as f:
    json.dump(dict(key=KEY, z=at(z), up=at(up), w=water, places=sorted(places)), f, ensure_ascii=False, separators=(',', ':'))
with open(f'{ROOT}/lines/{KEY}.json', 'w', encoding='utf-8') as f:
    json.dump(dict(key=KEY, g=pieces), f, separators=(',', ':'))
with open(f'{ROOT}/data/index.json', encoding='utf-8') as f:
    index = [r for r in json.load(f) if r['key'] != KEY]
last = max((i for i, r in enumerate(index) if r['group'] == GROUP), default=len(index) - 1)
index.insert(last + 1, entry)
with open(f'{ROOT}/data/index.json', 'w', encoding='utf-8') as f:
    f.write('[\n' + ',\n'.join(json.dumps(r, ensure_ascii=False) for r in index) + '\n]\n')
print(f'{NAME}: {length} miles, {up[-1]:,.0f} ft of climbing, {len(water)} water sources, heights from {"the file" if own and not USE_GRID else "the grid"}')
