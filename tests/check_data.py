"""Check that every trail in data/index.json has matching, sane data and line files. Needs only Python."""
import json, math, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
load = lambda p: json.load(open(os.path.join(ROOT, 'data', p), encoding='utf-8'))
index, problems = load('index.json'), []


def check(ok, text):
    if not ok:
        problems.append(text)


keys = [r['key'] for r in index]
check(len(keys) == len(set(keys)), 'duplicate keys in index.json')
files = {f[:-5] for f in os.listdir(os.path.join(ROOT, 'data')) if f.endswith('.json')} - {'index'}
check(files == set(keys), f'index and files differ: {files ^ set(keys)}')
lined = {f[:-5] for f in os.listdir(os.path.join(ROOT, 'lines')) if f.endswith('.json')}
check(lined == set(keys), f'index and lines differ: {lined ^ set(keys)}')


def decode(text):
    out, v, i = [], [0, 0, 0], 0
    while i < len(text):
        for k in range(3):
            n = s = 0
            while True:
                c = ord(text[i]) - 63
                i += 1
                n |= (c & 31) << s
                s += 5
                if c < 32:
                    break
            v[k] += ~(n >> 1) if n & 1 else n >> 1
        out.append((v[0] / 1e5, v[1] / 1e5, v[2] / 1e3))
    return out


def miles(a, b):
    k = math.radians(1)
    h = math.sin((b[1]-a[1])*k/2)**2 + math.cos(a[1]*k)*math.cos(b[1]*k)*math.sin((b[0]-a[0])*k/2)**2
    return 7917.51 * math.asin(math.sqrt(h))


for r in index:
    k = r['key']
    if k not in files:
        continue
    if k in lined:
        g = [decode(q) for q in json.load(open(os.path.join(ROOT, 'lines', k + '.json'), encoding='utf-8'))['g']]
        flat = [q for piece in g for q in piece]
        long = sum(miles(a, b) for piece in g for a, b in zip(piece, piece[1:]))
        check(all(b[2] >= a[2] for a, b in zip(flat, flat[1:])), f'{k}: line miles go backwards')
        check(flat[0][2] < 0.1 and abs(flat[-1][2] - r['len']) < 0.3, f'{k}: line covers miles {flat[0][2]} to {flat[-1][2]}')
        check(abs(long / r['len'] - 1) < (0.12 if k == 'net' else 0.03), f'{k}: line measures {long:.1f} of {r["len"]} miles')
    d = load(k + '.json')
    n = len(d['z'])
    check(d['key'] == k, f'{k}: key mismatch')
    check(len(d['up']) == n, f'{k}: z and up differ in length')
    check(abs((n - 1) / 10 - r['len']) <= 0.2, f'{k}: length {r["len"]} but {n} samples')
    check(all(b >= a for a, b in zip(d['up'], d['up'][1:])), f'{k}: climb goes down')
    check(-300 < min(d['z']) and max(d['z']) < 20000, f'{k}: elevation out of range')
    check(max(abs(a - b) for a, b in zip(d['z'], d['z'][1:])) < 1500, f'{k}: elevation spike')
    check(d['w'] == sorted(d['w'], key=lambda w: w[0]), f'{k}: water out of order')
    check(all(0 <= w[0] <= r['len'] + 0.2 and w[2] in 'abcd' for w in d['w']), f'{k}: bad water mark')
    check(all(0 <= p[0] <= r['len'] + 0.2 for p in d['places']), f'{k}: place off the trail')
    check(r['water'] == len(d['w']), f'{k}: water count')
print('\n'.join(problems) if problems else f'OK: {len(index)} trails')
raise SystemExit(bool(problems))
