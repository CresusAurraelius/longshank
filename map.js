// Trail lines, KMZ export and the map tab. Loaded before app.js, which calls TrailMap.*.
// lines/<key>.json: {g:[piece,...]}. Each piece is Google polyline coding with three values per point: lon, lat (1e-5 deg), trail mile (0.001).
const TrailMap = (() => {
  const cache = {};
  const LIMIT = 14;                       // most night labels shown on the map

  // ---------- line coding ----------
  function decode(text) {
    const out = [], v = [0, 0, 0];
    let i = 0;
    while (i < text.length) {
      for (let k = 0; k < 3; k++) {
        let n = 0, s = 0, c;
        do { c = text.charCodeAt(i++) - 63; n |= (c & 31) << s; s += 5; } while (c >= 32);
        v[k] += n & 1 ? ~(n >> 1) : n >> 1;
      }
      out.push([v[0] / 1e5, v[1] / 1e5, v[2] / 1e3]);
    }
    return out;
  }
  function encode(points) {
    const last = [0, 0, 0], scale = [1e5, 1e5, 1e3];
    let out = '';
    for (const p of points) for (let k = 0; k < 3; k++) {
      const q = Math.round(p[k] * scale[k]);
      let n = q - last[k];
      last[k] = q;
      n = n < 0 ? ~(n << 1) : n << 1;
      while (n >= 32) { out += String.fromCharCode((32 | n & 31) + 63); n >>= 5; }
      out += String.fromCharCode(n + 63);
    }
    return out;
  }
  function simplify(p, metres = 3) {      // Douglas-Peucker
    const kx = Math.cos(p[0][1] * Math.PI / 180) * 111320, ky = 110570, keep = new Uint8Array(p.length), stack = [];
    for (let i = 0; i < p.length - 1; i += 2000) { keep[i] = 1; stack.push([i, Math.min(i + 2000, p.length - 1)]); }
    keep[p.length - 1] = 1;
    while (stack.length) {
      const [a, b] = stack.pop(), dx = (p[b][0] - p[a][0]) * kx, dy = (p[b][1] - p[a][1]) * ky, dd = Math.max(dx * dx + dy * dy, 1e-9);
      let far = metres, at = -1;
      for (let i = a + 1; i < b; i++) {
        const ex = (p[i][0] - p[a][0]) * kx, ey = (p[i][1] - p[a][1]) * ky, t = Math.max(0, Math.min(1, (ex * dx + ey * dy) / dd)), d = Math.hypot(ex - t * dx, ey - t * dy);
        if (d > far) { far = d; at = i; }
      }
      if (at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
    }
    return p.filter((_, i) => keep[i]);
  }
  const pack = pieces => pieces.filter(p => p.length > 1).map(p => encode(simplify(p)));

  async function line(r) {                // all pieces of a trail
    if (cache[r.key]) return cache[r.key];
    let g = r.g;
    if (!g && r.mine) throw Error('old');
    if (!g) {
      const q = await fetch(`lines/${r.key}.json`);
      if (!q.ok) throw Error('line');
      g = (await q.json()).g;
    }
    return cache[r.key] = g.map(decode);
  }
  function cut(pieces, a, b) {            // the part between two trail miles, with exact ends
    const out = [], mix = (p, q, m) => { const f = (m - p[2]) / (q[2] - p[2] || 1); return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, m]; };
    for (const p of pieces) {
      if (p.at(-1)[2] <= a || p[0][2] >= b) continue;
      const s = [];
      for (let i = 0; i < p.length; i++) {
        const m = p[i][2];
        if (i && p[i - 1][2] < a && m > a) s.push(mix(p[i - 1], p[i], a));
        if (m >= a && m <= b) s.push(p[i]);
        if (i && p[i - 1][2] < b && m > b) { s.push(mix(p[i - 1], p[i], b)); break; }
      }
      if (s.length > 1) out.push(s);
    }
    return out;
  }
  function spot(pieces, m) {              // [lat, lon] at a trail mile
    for (const p of pieces) {
      if (m > p.at(-1)[2] + 1e-6 && p != pieces.at(-1)) continue;
      let lo = 0, hi = p.length - 1;
      while (hi - lo > 1) { const c = lo + hi >> 1; p[c][2] <= m ? lo = c : hi = c; }
      const f = Math.max(0, Math.min(1, (m - p[lo][2]) / (p[hi][2] - p[lo][2] || 1)));
      return [p[lo][1] + (p[hi][1] - p[lo][1]) * f, p[lo][0] + (p[hi][0] - p[lo][0]) * f];
    }
  }

  // ---------- KMZ export ----------
  function crc(u) {
    let c = -1;
    for (const b of u) { c ^= b; for (let k = 0; k < 8; k++) c = c >>> 1 ^ (c & 1 ? 0xEDB88320 : 0); }
    return ~c >>> 0;
  }
  async function zip(name, text) {
    const raw = new TextEncoder().encode(text), nm = new TextEncoder().encode(name);
    const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const d = new Date, time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, day = d.getFullYear() - 1980 << 9 | d.getMonth() + 1 << 5 | d.getDate();
    const head = [[20, 2], [0x800, 2], [8, 2], [time, 2], [day, 2], [crc(raw), 4], [z.length, 4], [raw.length, 4], [nm.length, 2], [0, 2]];
    const bytes = f => { const o = []; for (const [v, n] of f) for (let i = 0; i < n; i++) o.push(v >>> 8 * i & 255); return new Uint8Array(o); };
    const local = bytes([[0x04034b50, 4], ...head]), central = bytes([[0x02014b50, 4], [20, 2], ...head, [0, 2], [0, 2], [0, 2], [0, 4], [0, 4]]);
    const at = local.length + nm.length + z.length;
    const end = bytes([[0x06054b50, 4], [0, 2], [0, 2], [1, 2], [1, 2], [central.length + nm.length, 4], [at, 4], [0, 2]]);
    return new Blob([local, nm, z, central, nm, end], { type: 'application/vnd.google-earth.kmz' });
  }
  // o: r (trail), a, b (trail miles), rev, title, note, elev(mile) in feet
  async function kmz(o) {
    const xml = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
    let part = cut(await line(o.r), o.a, o.b);
    if (o.rev) part = part.map(p => [...p].reverse()).reverse();
    const body = part.map((p, i) => `<Placemark><name>${xml(o.title)}${part.length > 1 ? `, part ${i + 1}` : ''}</name><description>${xml(o.note)}</description><styleUrl>#s</styleUrl><LineString><tessellate>1</tessellate><coordinates>${p.map(q => `${q[0].toFixed(5)},${q[1].toFixed(5)},${(o.elev(q[2]) / 3.28084).toFixed(1)}`).join(' ')}</coordinates></LineString></Placemark>`).join('');
    return zip('doc.kml', `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(o.title)}</name><Style id="s"><LineStyle><color>ffa0208a</color><width>4</width></LineStyle></Style>${body}</Document></kml>`);
  }

  // ---------- map ----------
  let map, ready, base = 'topo', tile, tileKey, whole, dry, edge, main, pins, wets, tip, now, seen = '', timer, turn = 0;
  function lib() {
    return ready ??= new Promise((ok, no) => {
      const c = document.createElement('link'), s = document.createElement('script');
      c.rel = 'stylesheet'; c.href = 'vendor/leaflet/leaflet.css'; c.onload = () => document.head.append(s);
      s.src = 'vendor/leaflet/leaflet.js'; s.onload = ok;
      c.onerror = s.onerror = () => { ready = null; no(Error('lib')); };
      document.head.append(c);
    });
  }
  function start(el) {
    map = L.map(el, { preferCanvas: true, maxZoom: 18, zoomSnap: .5, worldCopyJump: true }).setView([39, -98], 4);
    map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    L.control.scale().addTo(map);
    const ln = (color, weight, opacity) => L.polyline([], { color, weight, opacity, interactive: false, smoothFactor: 1 }).addTo(map);
    whole = ln('#c2570c', 2.5, .85); dry = ln('#ffe14a', 15, .75); edge = ln('#fff', 7, .95); main = ln('#8a20a0', 4, 1);
    wets = L.layerGroup().addTo(map); pins = L.layerGroup().addTo(map);
    tip = L.tooltip({ direction: 'top', offset: [0, -8], opacity: 1 });
    map.on('mousemove click', probe).on('mouseout', () => tip.remove());
  }
  function setBase() {                    // USGS covers the US. Elsewhere: OpenTopoMap and Esri
    const us = now.us, k = base + us;
    document.querySelectorAll('[data-base]').forEach(b => b.setAttribute('aria-pressed', b.dataset.base == base));
    if (k == tileKey) return;
    tileKey = k; tile?.remove();
    const usgs = n => [`https://basemap.nationalmap.gov/arcgis/rest/services/${n}/MapServer/tile/{z}/{y}/{x}`, 16, 'USGS The National Map'];
    const [url, max, by] = us ? usgs(base == 'topo' ? 'USGSTopo' : 'USGSImageryOnly')
      : base == 'topo' ? ['https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', 17, '© OpenStreetMap contributors, SRTM, © OpenTopoMap (CC-BY-SA)']
      : ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', 18, 'Esri, Maxar, Earthstar Geographics, GIS User Community'];
    tile = L.tileLayer(url, { maxNativeZoom: max, maxZoom: 18, attribution: by }).addTo(map);
  }
  const drop = kind => L.CircleMarker.extend({   // same shapes as the profile's key: circle = listed, triangle = modelled, hollow = weaker
    _updatePath() {
      const c = this._renderer._ctx, { x, y } = this._point, r = this.options.radius;
      if (!this._renderer._drawing || this._empty()) return;
      c.beginPath();
      if (kind == 'a' || kind == 'b') c.arc(x, y, r, 0, 7);
      else { c.moveTo(x - r, y - r + 1); c.lineTo(x + r, y - r + 1); c.lineTo(x, y + r); c.closePath(); }
      c.globalAlpha = 1; c.setLineDash([]);
      c.lineWidth = r < 5 ? 2.6 : 4; c.strokeStyle = '#fff'; c.stroke();
      c.fillStyle = kind == 'a' || kind == 'c' ? '#0069b4' : '#fff'; c.fill();
      c.lineWidth = r < 3 ? 1 : 1.7; c.strokeStyle = '#0069b4'; c.stroke();
    }
  });
  const kinds = {};
  const pin = (at, text, below) => L.marker(at, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'pin' + (below ? ' below' : ''), html: `<span>${text}</span>`, iconSize: [0, 0] }) }).addTo(pins);

  // o: el, r, a, b, rev, days, water (shown sources), gap ([start, length] or null), us, elev(mile), fmt
  async function show(o) {
    const t = ++turn;
    const [p] = await Promise.all([line(o.r), lib()]);
    if (t != turn) return;
    now = { ...o, us: o.r.mine ? (([x, y]) => x > -125 && x < -66.5 && y > 24 && y < 49.5)(p[0][0]) : o.us };
    if (!map) start(o.el);
    map.invalidateSize({ pan: false });
    setBase(); tip.remove();
    const ll = q => q.map(s => s.map(v => [v[1], v[0]])), part = now.part = cut(p, o.a, o.b);
    if (now.r.key != whole.key) { whole.setLatLngs(ll(p)); whole.key = o.r.key; }
    edge.setLatLngs(ll(part)); main.setLatLngs(ll(part));
    dry.setLatLngs(o.gap ? ll(cut(p, o.gap[0], o.gap[0] + o.gap[1])) : []);
    wets.clearLayers(); pins.clearLayers();
    now.wet = o.water.map(w => [spot(p, w[0]), w]);
    const big = now.wet.length > 220 ? 2.4 : now.wet.length > 60 ? 3.6 : 5;
    for (const [at, w] of now.wet) new (kinds[w[2]] ??= drop(w[2]))(at, { radius: big, interactive: false }).addTo(wets);
    const s0 = o.rev ? o.b : o.a, dir = o.rev ? -1 : 1, len = o.b - o.a;
    if (o.days <= LIMIT) for (let i = 1; i < o.days; i++) pin(spot(p, s0 + dir * len * i / o.days), 'Night ' + i);
    pin(spot(p, s0), 'Start'); pin(spot(p, s0 + dir * len), 'End', true);
    const k = [o.r.key, o.a, o.b].join();
    if (k != seen) { clearTimeout(timer); timer = setTimeout(fit, seen ? 250 : 0); seen = k; }
  }
  function fit() { if (map && now) { map.invalidateSize({ pan: false }); const b = main.getBounds(); if (b.isValid()) map.fitBounds(b, { padding: [34, 34], maxZoom: 15, animate: false }); } }
  function probe(e) {                     // mile and elevation under the pointer
    if (!now) return;
    const c = Math.cos(e.latlng.lat * Math.PI / 180), d2 = (la, lo) => ((lo - e.latlng.lng) * c) ** 2 + (la - e.latlng.lat) ** 2;
    let best = null, d = 1e9;
    for (const s of now.part) for (let i = 1; i < s.length; i++) {
      const p = s[i - 1], q = s[i], dx = (q[0] - p[0]) * c, dy = q[1] - p[1], f = Math.max(0, Math.min(1, ((e.latlng.lng - p[0]) * c * dx + (e.latlng.lat - p[1]) * dy) / (dx * dx + dy * dy || 1)));
      const la = p[1] + dy * f, lo = p[0] + (q[0] - p[0]) * f, k = d2(la, lo);
      if (k < d) { d = k; best = [la, lo, p[2] + (q[2] - p[2]) * f]; }
    }
    const px = at => map.latLngToContainerPoint(at).distanceTo(e.containerPoint);
    if (!best || px(best) > (e.type == 'click' ? 30 : 16)) { tip.remove(); return; }
    const m = best[2], along = now.rev ? now.b - m : m - now.a, w = now.wet.map(q => [px(q[0]), q]).sort((x, y) => x[0] - y[0])[0], box = document.createElement('div');
    for (const s of [`${now.fmt(now.elev(m))} ft`, `Mile ${along.toFixed(1)} (trail ${m.toFixed(0)})`, w && w[0] < 12 ? w[1][1][1] : '']) if (s) box.append(Object.assign(document.createElement('div'), { textContent: s }));
    tip.setLatLng(best).setContent(box).addTo(map);
  }
  function setLayer(b) { base = b; if (map) setBase(); }
  return { pack, kmz, show, fit, setLayer, lib };
})();
