"""Check that every trail in data/index.json has a matching, sane data file. Needs only Python."""
import json, os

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
for r in index:
    k = r['key']
    if k not in files:
        continue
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
