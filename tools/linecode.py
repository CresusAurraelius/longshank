"""Simplify and encode trail lines for lines/<key>.json. Used by add_trail.py. Needs numpy."""
import numpy as np


def simplify(p, metres=3):
    """Indices of the points to keep, so no dropped point is more than `metres` off the line (Douglas-Peucker)."""
    x = p[:, 0] * np.cos(np.radians(p[:, 1].mean())) * 111320
    y = p[:, 1] * 110570
    keep = np.zeros(len(p), bool)
    keep[[0, -1]] = True
    stack = [(i, min(i + 2000, len(p) - 1)) for i in range(0, len(p) - 1, 2000)]
    for i, _ in stack:
        keep[i] = True
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        dx, dy = x[b] - x[a], y[b] - y[a]
        ex, ey = x[a+1:b] - x[a], y[a+1:b] - y[a]
        t = np.clip((ex*dx + ey*dy) / max(dx*dx + dy*dy, 1e-9), 0, 1)
        d = np.hypot(ex - t*dx, ey - t*dy)
        i = int(d.argmax())
        if d[i] > metres:
            i += a + 1
            keep[i] = True
            stack += [(a, i), (i, b)]
    return np.where(keep)[0]


def encode(p):
    """Rows of (lon, lat, trail mile) to text: Google polyline coding with three values per point (1e-5 deg, 1e-5 deg, 0.001 mi)."""
    q = np.round(np.asarray(p) * [1e5, 1e5, 1e3]).astype(int)
    out = []
    for v in np.diff(q, axis=0, prepend=np.zeros((1, 3), int)).ravel().tolist():
        v = ~(v << 1) if v < 0 else v << 1
        while v >= 32:
            out.append(chr((32 | (v & 31)) + 63))
            v >>= 5
        out.append(chr(v + 63))
    return ''.join(out)
