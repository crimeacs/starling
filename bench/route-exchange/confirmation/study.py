"""Frozen synthetic routing replication. Standard library only, Python 3.11."""
import concurrent.futures
import hashlib
import itertools
import json
import math
from pathlib import Path
import random
import re
import statistics
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
SEEDS = (11, 47, 83)
ARMS = ('winner', 'filtered', 'merge', 'serial', 'solo')
DRAWS = 50000


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def compact(value):
    return json.dumps(value, separators=(',', ':'), allow_nan=False)


def cases():
    for layout, n, capacity in itertools.product(('uniform', 'clustered', 'mixed'), (100, 140), (30, 60)):
        for replicate in range(10):
            name = f'{layout}-{n}-{capacity}-{replicate}'
            key = digest(('route-confirmation-20261212-v1/' + name).encode())
            rng = random.Random(int(key, 16))
            uniform = lambda: (rng.randint(0, 1000), rng.randint(0, 1000))
            depot = uniform()
            centers = [(rng.randint(80, 920), rng.randint(80, 920)) for _ in range(5)]
            points = [(*depot, 0)]
            used = {depot}
            for i in range(n):
                while True:
                    if layout == 'uniform' or (layout == 'mixed' and i % 2):
                        pos = uniform()
                    else:
                        x, y = rng.choice(centers)
                        pos = (x + rng.randint(-80, 80), y + rng.randint(-80, 80))
                    if pos not in used:
                        break
                used.add(pos)
                points.append((*pos, rng.randint(1, 9)))
            yield name, key, capacity, points


def manifest():
    return ''.join(compact(dict(case=name, key=key, seeds=SEEDS,
                                sha256=digest(compact([cap, pts]).encode()))) + '\n'
                   for name, key, cap, pts in cases())


def check_freeze():
    for line in (HERE/'freeze.sha256').read_text().splitlines():
        want, name = line.split('  ')
        require(digest((HERE/name).read_bytes()) == want, 'Digest mismatch ' + name)
    require((HERE/'cases.jsonl').read_text() == manifest(), 'Generator drift')


def compile_solver(binary):
    # Retain the original search, validation, timing, and output. Add one admission
    # rule and select just one arm per process. Solo uses Mode::Serial on other rows.
    text = (HERE.parent/'cadence.cpp').read_text()
    for before, after in [
        ('Private, Serial, Winner, Merge }', 'Private, Serial, Winner, Merge, Filtered }'),
        ('block > 0 && mode == Mode::Merge;',
         'block > 0 && (mode == Mode::Merge || mode == Mode::Filtered);'),
        ('if (merge) exchange.collect(trial, cost, lane);',
         'if (merge && (mode != Mode::Filtered || cost <= parent.cost)) exchange.collect(trial, cost, lane);')
    ]:
        require(text.count(before) == 1, 'Unexpected cadence source')
        text = text.replace(before, after)
    start = text.rindex('        std::cout << "{')
    end = text.index('    } catch', start)
    text = text[:start] + """
        std::string arm;
        if (!(std::cin >> arm)) throw std::runtime_error("Missing arm");
        Mode m;
        if (arm == "winner") m = Mode::Winner;
        else if (arm == "merge") m = Mode::Merge;
        else if (arm == "filtered") m = Mode::Filtered;
        else if (arm == "serial" || arm == "solo") m = Mode::Serial;
        else throw std::runtime_error("Invalid arm");
        print(run(g, policies, seed, m));
""" + text[end:]
    subprocess.run(['c++', '-std=c++17', '-O3', '-I', str(HERE.parent), '-x', 'c++',
                    '-', '-o', str(binary)], input=text, text=True, check=True)


def verify_cost(capacity, points, routes):
    """Rescore from original coordinates using integer square roots, separately from C++."""
    require(type(routes) is list and routes, 'No routes')
    todo = set(range(1, len(points)))
    cost = 0
    for route in routes:
        require(type(route) is list and route, 'Empty route')
        pos = 0
        load = 0
        for node in route:
            require(type(node) is int and node in todo, 'Invalid or duplicate customer')
            todo.remove(node)
            load += points[node][2]
        require(load <= capacity, 'Capacity exceeded')
        for node in route + [0]:
            x, y, _ = points[pos]
            u, v, _ = points[node]
            # floor(sqrt(d²)+1/2) = floor((floor(sqrt(4d²))+1)/2)
            cost += (math.isqrt(4*((x-u)**2 + (y-v)**2)) + 1) // 2
            pos = node
    require(not todo, 'Missing customers')
    return cost


def tasks():
    return [(name, cap, pts, seed) for name, _, cap, pts in cases() for seed in SEEDS]


def order(i):
    k = i % len(ARMS)
    return ARMS[k:] + ARMS[:k]


def check(row, i, spec):
    name, cap, pts, seed = spec
    require((row['case'], row['seed']) == (name, seed), 'Wrong trial or order')
    a = row['arms']
    require(tuple(a) == order(i), 'Wrong arms or order')
    for arm, r in a.items():
        require(type(r['cost']) is int and r['cost'] == verify_cost(cap, pts, r['routes']), 'Wrong cost')
        require(r['proposals'] == 384, 'Wrong proposal count')
        require(all(math.isfinite(r[k]) and r[k] > 0 for k in ('cpuMs', 'wallMs')), 'Invalid time')
        require(re.fullmatch('[0-9a-f]{16}', r['firstDigest']), 'Invalid digest')
        h = r['history']
        require(len(h) == 12 and all(type(c) is int for c in h)
                and h == sorted(h, reverse=True)
                and h[0] == r['firstCost'] and h[-1] == r['cost'], 'Invalid history')
        if arm != 'solo':
            require(all(r[k] == a['winner'][k] for k in ('firstDigest', 'firstCost')), 'Unequal start')
        for k in ('splices', 'mixedSplices', 'losingSplices'):
            require(type(r[k]) is int and 0 <= r[k] <= r['splices'] <= 11, 'Invalid splices')
        if arm != 'merge':
            require(r['losingSplices'] == 0, 'Disallowed losing splice')
        if arm not in ('merge', 'filtered'):
            require(not r['splices'], 'Disallowed splice')
        if not r['splices'] and arm in ('merge', 'filtered'):
            require(all(r[k] == a['winner'][k] for k in ('history', 'routes')), 'Unexpected divergence')


def run(folder, jobs):
    require(1 <= jobs <= 4, 'Use one to four jobs')
    folder.mkdir()
    binary = folder/'solver'
    compile_solver(binary)
    p = json.loads((HERE.parent/'policies.json').read_text())
    mixed = [p[key]['lanes'][0] for key in 'ABCD']

    def trial(task):
        i, (name, cap, pts, seed) = task
        header = [len(pts), cap, *itertools.chain.from_iterable(pts), seed]
        result = dict(case=name, seed=seed, arms={})
        for arm in order(i):
            lanes = p['solo']['lanes'] if arm == 'solo' else mixed
            params = [x for phase in range(3) for lane in lanes for x in lane[phase]]
            data = ' '.join(map(str, header + params + [arm])) + '\n'
            start = time.monotonic()
            output = subprocess.check_output([str(binary)], input=data, text=True, timeout=180)
            wall = 1000*(time.monotonic()-start)
            result['arms'][arm] = dict(json.loads(output), wallMs=round(wall, 3))
        check(result, i, task[1])
        return result

    with (folder/'trials.jsonl').open('x') as out, concurrent.futures.ThreadPoolExecutor(jobs) as pool:
        for i, row in enumerate(pool.map(trial, enumerate(tasks())), 1):
            print(compact(row), file=out, flush=True)
            if i % 30 == 0:
                print(i, 'paired trials checked', flush=True)


def estimate(strata):
    # Equal-sized cells. Variance of the equally weighted mean of independent cell means.
    means, variances = [], []
    for cell in strata:
        m = sum(cell)/len(cell)
        means.append(m)
        variances.append(sum((x-m)**2 for x in cell)/(len(cell)*(len(cell)-1)))
    return sum(means)/len(means), math.sqrt(sum(variances))/len(means)


def bootstrap(strata):
    """Two-sided studentized interval and test, resampling whole cases within cell."""
    mean, se = estimate(strata)
    require(se > 0, 'Zero sampling variance')
    rng = random.Random(2026121201)
    pivots = []
    for _ in range(DRAWS):
        m, s = estimate([rng.choices(cell, k=len(cell)) for cell in strata])
        require(s > 0, 'Degenerate resample')
        pivots.append((m-mean)/s)
    pivots.sort()
    lo, hi = pivots[int(.025*DRAWS)-1], pivots[int(.975*DRAWS)]
    t = mean/se
    tail = min(sum(z >= t for z in pivots), sum(z <= t for z in pivots))
    return mean, [mean-hi*se, mean-lo*se], min(1, 2*(1+tail)/(1+DRAWS))


def sign_test(wins, losses):
    n = wins + losses
    return min(1, 2*sum(math.comb(n, i) for i in range(min(wins, losses)+1))/2**n)


def compare(rows, base):
    paired = [(r['arms'][base]['cost'], r['arms']['merge']['cost']) for r in rows]
    deltas = [100*(b-m)/b for b, m in paired]
    case_means = [statistics.mean(deltas[i:i+3]) for i in range(0, len(rows), 3)]
    strata = [case_means[i:i+10] for i in range(0, len(case_means), 10)]
    m, ci, p = bootstrap(strata)
    raw = [sum(b-a for b, a in paired[i:i+3]) for i in range(0, len(rows), 3)]
    wins, losses = sum(x > 0 for x in raw), sum(x < 0 for x in raw)
    return dict(meanSavingPct=m, ci95Pct=ci, bootstrapP=p, wins=wins, ties=len(raw)-wins-losses,
                losses=losses, signP=sign_test(wins, losses), medianCaseSavingPct=statistics.median(case_means),
                geometricSavingPct=-100*math.expm1(statistics.mean(math.log(a/b) for b, a in paired)),
                byLayoutPct={s:statistics.mean(case_means[i*40:(i+1)*40]) for i, s in
                             enumerate(('uniform', 'clustered', 'mixed'))})


def summarize(folder):
    rows = [json.loads(line) for line in (folder/'trials.jsonl').read_text().splitlines()]
    specs = tasks()
    require(len(rows) == len(specs) == 360, 'Incomplete or surplus trials')
    for i, spec in enumerate(specs):
        check(rows[i], i, spec)
    arms = {}
    for arm in ARMS:
        records = [r['arms'][arm] for r in rows]
        arms[arm] = {field:sum(r[field] for r in records)
                     for field in ('cost', 'proposals', 'cpuMs', 'wallMs')}
    vs = {arm:compare(rows, arm) for arm in ARMS if arm != 'merge'}
    gate = True
    for arm in ('winner', 'filtered'):
        v = vs[arm]
        v['tested'] = gate
        gate = gate and v['ci95Pct'][0] > 0 and v['bootstrapP'] < .05
        v['confirmed'] = gate
    return dict(cases=120, seeds=SEEDS, trials=len(rows), verifiedPlans=len(rows)*len(ARMS),
                draws=DRAWS, totals=arms, mergeVs=vs)


if __name__ == '__main__':
    check_freeze()
    command, path, *args = sys.argv[1:]
    folder = Path(path).resolve()
    if command == 'run':
        run(folder, int(args[0]) if args else 4)
        (folder/'summary.json').write_text(json.dumps(summarize(folder), indent=2) + '\n')
    elif command == 'verify':
        actual = summarize(folder)
        require(actual == json.loads((folder/'summary.json').read_text()), 'Summary mismatch')
        print('Verified', actual['verifiedPlans'], 'plans and reproduced all summary values')
    else:
        raise SystemExit('Usage: python3 study.py run NEW_DIR [JOBS] | verify DIR')
