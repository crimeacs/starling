"""Fixed-policy route exchange. Each process executes one arm at a time."""
import argparse
import concurrent.futures
from dataclasses import dataclass
import hashlib
import json
import math
import os
from pathlib import Path
import random
import resource
import subprocess
import time

for var in ('OPENBLAS_NUM_THREADS', 'MKL_NUM_THREADS', 'OMP_NUM_THREADS', 'VECLIB_MAXIMUM_THREADS'):
    os.environ[var] = '1'

import numpy as np
import highspy

HERE = Path(__file__).resolve().parent
FROZEN = json.loads((HERE / 'instances.json').read_text())
POLICIES = json.loads((HERE / 'policies.json').read_text())
NODES = 4096
SEEDS = (17, 43, 97)
LANES = 'ABCD'


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def clock():
    child = resource.getrusage(resource.RUSAGE_CHILDREN)
    return np.array([time.process_time() + child.ru_utime + child.ru_stime, time.perf_counter()])


def timed(delta):
    return dict(cpuMs=round(delta[0]*1000, 3), wallMs=round(delta[1]*1000, 3))


@dataclass
class Plan:
    cost: int
    routes: tuple


def route_key(route):
    return min(tuple(route), tuple(reversed(route)))


class Problem:
    def __init__(self, filename, binaries):
        raw = filename.read_bytes()
        if sha(raw) != FROZEN[filename.stem]['sha256']:
            raise ValueError('Input checksum mismatch')
        lines = [s.strip() for s in raw.decode().splitlines() if s.strip()]
        k = lines.index('NODE_COORD_SECTION')
        meta = {s.split(':')[0].strip(): s.split(':', 1)[1].strip() for s in lines[:k] if ':' in s}
        n = self.n = int(meta['DIMENSION'])
        self.capacity = int(meta['CAPACITY'])
        coords = [list(map(int, line.split()[1:])) for line in lines[k+1:k+1+n]]
        j = lines.index('DEMAND_SECTION')
        self.demand = [int(line.split()[1]) for line in lines[j+1:j+1+n]]
        self.header = f'{n} {self.capacity}\n' + ''.join(
            f'{x} {y} {d}\n' for (x, y), d in zip(coords, self.demand))
        self.dist = [[int(math.hypot(x-a, y-b)+.5) for x, y in coords] for a, b in coords]
        self.binaries = binaries

    def cost(self, route):
        dist = self.dist
        return dist[0][route[0]] + sum(dist[i][j] for i, j in zip(route, route[1:])) + dist[route[-1]][0]

    def plan(self, rows):
        seen = {0}
        routes = []
        for row in rows:
            r = route_key(row)
            if not r or any(type(i) is not int or not 0 < i < self.n or i in seen for i in r):
                raise ValueError('Invalid route')
            if len(set(r)) != len(r) or sum(self.demand[i] for i in r) > self.capacity:
                raise ValueError('Capacity or duplicate visit')
            seen.update(r)
            routes.append(r)
        if len(seen) != self.n:
            raise ValueError('Missing customers')
        return Plan(sum(map(self.cost, routes)), tuple(sorted(routes)))

    def generate(self, seed, count, settings, incumbent):
        rows = incumbent.routes if incumbent else []
        block = ' '.join(map(str, [seed, count, *settings, len(rows)])) + '\n'
        block += ''.join(' '.join(map(str, [len(r), *r])) + '\n' for r in rows)
        data = subprocess.check_output([self.binaries / 'search'],
                                       input=(self.header + block).encode(), timeout=60)
        plans = [self.plan(json.loads(line)) for line in data.splitlines()]
        if len(plans) != count:
            raise ValueError('Unexpected proposal count')
        return plans, sha(data)

    def combine(self, routes, incumbent, limit):
        # One binary decision per route, with exactly one selected visit per customer.
        # Routes covering the same set are interchangeable. Keep only the cheapest.
        reps = {}
        for r in routes:
            key = tuple(sorted(r))
            pair = self.cost(r), r
            if key not in reps or pair < reps[key]:
                reps[key] = pair
        cols = sorted(reps.values())
        costs = np.array([cost for cost, _ in cols])
        ids, ends = [], [0]
        for _, r in cols:
            ids.extend(r)
            ends.append(len(ids))
        # Extract each vector once. Repeated access to individual pybind elements
        # through the SciPy 1.15 wrapper copies entire arrays on this host.
        model = highspy.HighsLp()
        model.num_col_, model.num_row_ = len(cols), self.n-1
        model.col_cost_ = costs
        model.col_lower_ = np.zeros(len(cols))
        model.col_upper_ = np.full(len(cols), highspy.kHighsInf)
        model.row_lower_ = model.row_upper_ = np.ones(self.n-1)
        model.a_matrix_.format_ = highspy.MatrixFormat.kColwise
        model.a_matrix_.start_ = np.array(ends, dtype=np.int32)
        model.a_matrix_.index_ = np.array(ids, dtype=np.int32)-1
        model.a_matrix_.value_ = np.ones(len(ids))
        solver = highspy.Highs()
        for key, value in [('output_flag', False), ('threads', 1), ('solver', 'simplex')]:
            if solver.setOptionValue(key, value) != highspy.HighsStatus.kOk:
                raise ValueError('Invalid LP option')
        solver.passModel(model)
        solver.run()
        lower = solver.getObjectiveValue()
        if solver.getModelStatus() != highspy.HighsModelStatus.kOptimal or lower > incumbent.cost + .001:
            raise ValueError('Invalid route relaxation')
        solution = solver.getSolution()
        x = np.array(solution.col_value)
        slacks = np.array(solution.col_dual)
        event = dict(columns=len(cols), lower=round(lower, 4), before=incumbent.cost)
        best = incumbent
        if lower <= incumbent.cost - .999:
            if np.all(np.abs(x - x.round()) < 1e-6):
                selected = [cols[i][1] for i in np.flatnonzero(x > .5)]
            else:
                # For any exact cover, cost = LP dual objective + selected reduced costs.
                # Prune columns unable to improve the feasible incumbent by one unit.
                active = np.flatnonzero(slacks <= incumbent.cost - lower - .999)
                payload = [f'{self.n-1} {limit} {incumbent.cost} {lower} {len(active)}']
                for i in active:
                    cost, r = cols[i]
                    payload.append(' '.join(map(str, [cost, x[i], slacks[i], len(r), *r])))
                answer = subprocess.check_output([self.binaries / 'cover'],
                    input=('\n'.join(payload)+'\n').encode(), timeout=60)
                selected = [cols[active[int(i)]][1] for i in answer.split()]
            if selected:
                proposal = self.plan(selected)
                if proposal.cost < best.cost:
                    best = proposal
        event['after'] = best.cost
        return best, event


def better(a, b):
    return b if a is None or b.cost < a.cost else a


def execute(problem, seed, mode, batch=32):
    # Private and final-only pooling intentionally share the exact same generated bytes.
    start = clock()
    private = mode == 'independent'
    serial = mode == 'solo'
    policies = (POLICIES['solo']['lanes'] if mode in ('solo', 'homogeneous')
                else [POLICIES[k]['lanes'][0] for k in LANES])
    owners = {}
    archives = [set() for _ in LANES]
    local = [None]*4
    best = None
    best_raw = None
    hashes, rounds = [], []
    for stage in range(3):
        for i, key in enumerate(LANES):
            source = best if serial else local[i]
            proposals, digest = problem.generate(seed*100 + stage*4 + i, batch,
                                                 policies[i][stage], source)
            hashes.append(digest)
            for p in proposals:
                best_raw = better(best_raw, p)
                local[i] = better(local[i], p)
                best = better(best, p)
                for r in p.routes:
                    archives[i].add(r)
                    owners.setdefault(r, set()).add(key)
        if private and stage == 2:
            before_final = clock() - start
            premerge = best
        log = []
        if private:
            for i in range(4):
                local[i], event = problem.combine(archives[i], local[i], NODES//4)
                best = better(best, local[i])
                log.append(event)
        else:
            best, event = problem.combine(owners, best, NODES)
            local = [best]*4
            log.append(event)
        rounds.append(log)
    elapsed = clock() - start

    def record(plan, duration, history):
        origins = ['+'.join(sorted(owners[r])) for r in plan.routes]
        return dict(cost=plan.cost, routes=plan.routes, origins=origins,
                    firstRoundSha256=sha(''.join(hashes[:4]).encode()),
                    proposalsSha256=sha(''.join(hashes).encode()), proposals=batch*12,
                    bestProposal=best_raw.cost, rounds=history, **timed(duration))

    results = {mode: record(best, elapsed, rounds)}
    if private:
        results[mode]['laneCosts'] = [p.cost for p in local]
        if batch == 32:
            final_start = clock()
            pooled, event = problem.combine(owners, premerge, NODES)
            results['pooled'] = record(pooled, before_final + (clock()-final_start),
                                       rounds[:-1]+[[event]])
    return results


def trial(job):
    name, seed, data, out, bins, extra = job
    problem = Problem(data / (name+'.vrp'), bins)
    modes = ['independent'] if extra else ['solo', 'independent', 'exchange', 'homogeneous']
    random.Random(name + str(seed)).shuffle(modes)
    arms = {}
    for mode in modes:
        arms.update(execute(problem, seed, mode, 64 if extra else 32))
    target = out / f'{name}-{seed}.json'
    if not extra and arms['independent']['firstRoundSha256'] != arms['exchange']['firstRoundSha256']:
        raise ValueError('First rounds do not match')
    optimum = FROZEN[name]['optimum']
    if min(p['cost'] for p in arms.values()) < optimum:
        raise ValueError('Cost below reference')
    result = dict(instance=name, seed=seed, optimum=optimum, arms=arms)
    tmp = target.with_suffix('.tmp')
    tmp.write_text(json.dumps(result, separators=(',', ':'))+'\n')
    tmp.replace(target)
    return name, seed, sum(x['cpuMs'] for k, x in arms.items() if k != 'pooled')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    for field in ('data', 'out', 'bins'):
        parser.add_argument(field, type=Path)
    parser.add_argument('--jobs', type=int, default=4)
    parser.add_argument('--smoke', action='store_true')
    parser.add_argument('--extra-private', action='store_true')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    cells = [(k, s) for k in FROZEN for s in SEEDS]
    if args.smoke:
        cells = [('X-n242-k48', 17)]
    jobs = [(k, s, args.data, args.out, args.bins, args.extra_private) for k, s in cells]
    with concurrent.futures.ProcessPoolExecutor(args.jobs) as ex:
        for i, (key, seed, duration) in enumerate(ex.map(trial, jobs), 1):
            print(f'{i}/{len(jobs)} {key} {seed} {duration:.0f} CPU ms', flush=True)
