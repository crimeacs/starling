"""Run with python3 bench/route-exchange/search.test.py [path-to-compiled-worker]."""

import itertools
import json
import math
from pathlib import Path
import random
import subprocess
import sys
import tempfile
import unittest


worker = Path(sys.argv.pop(1)).resolve() if len(sys.argv) > 1 else None


def instance(points, capacity):
    return f"{len(points)} {capacity}\n" + "".join(
        f"{x} {y} {q}\n" for x, y, q in points
    )


def request(seed, strategy, destroy, plan=()):
    rows = "".join(f"{len(r)} " + " ".join(map(str, r)) + "\n" for r in plan)
    return (f"{seed} 5 {strategy} {destroy} "
            f"{0.05 if seed % 2 else 0.45} {1 + (seed % 3)} "
            f"{0.0 if seed % 2 else 0.3} {0.0 if seed % 2 else 0.08} 2 {len(plan)}\n"
            + rows)


class SearchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        cls.exe = worker or Path(cls.temp.name) / "worker"
        if not worker:
            subprocess.run(["c++", "-std=c++17", "-O3", str(Path(__file__).with_name("search.cpp")),
                            "-o", str(cls.exe)], check=True)

    def solve(self, data):
        result = subprocess.run([self.exe], input=data, capture_output=True, timeout=15, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return [json.loads(line) for line in result.stdout.splitlines()]

    def verify(self, plans, points, capacity):
        # Check every 2-opt reversal, single relocation and cross-route swap
        # independently of the worker's incremental cost calculations.
        dist = [[int(math.dist(a[:2], b[:2]) + 0.5) for a in points] for b in points]

        def cost(route):
            return sum(dist[u][v] for u, v in zip([0] + route, route + [0]))

        def feasible(route):
            return sum(points[v][2] for v in route) <= capacity

        for plan in plans:
            self.assertEqual(sorted(itertools.chain.from_iterable(plan)), list(range(1, len(points))))
            for a in plan:
                self.assertTrue(a and feasible(a))
                base = cost(a)
                for i, x in enumerate(a):
                    for k in range(i + 2, len(a) + 1):
                        self.assertLessEqual(base, cost(a[:i] + a[i:k][::-1] + a[k:]))
                    short = a[:i] + a[i + 1:]
                    for b in plan:
                        dest = short if b is a else b
                        old = base if b is a else cost(b) + base - cost(short)
                        if feasible(dest + [x]):
                            for j in range(len(dest) + 1):
                                self.assertLessEqual(old, cost(dest[:j] + [x] + dest[j:]))
                        if b is not a:
                            for j, y in enumerate(b):
                                u, v = a[:i] + [y] + a[i+1:], b[:j] + [x] + b[j+1:]
                                if feasible(u) and feasible(v):
                                    self.assertLessEqual(base + cost(b), cost(u) + cost(v))

    def test_requests_reseed_and_reuse_incumbent(self):
        rnd = random.Random(91)
        points = [(0, 0, 0)] + [(rnd.randrange(40), rnd.randrange(40), rnd.randrange(1, 6))
                                for _ in range(12)]
        data = instance(points, 9)
        first = request(2147483647, 0, 0)
        p = self.solve(data + first)
        batch = "".join(request(i + 1, i % 4, i % 5, p[0] if i >= 20 else ()) for i in range(40))
        plans = self.solve(data + batch + first)
        self.assertEqual(len(plans), 205)
        self.assertEqual(plans[-5:], p)
        self.verify(plans, points, 9)

    def test_corner_cases_terminate(self):
        for points, capacity in [
            ([(0, 0, 0), (0, 0, 1)], 1),
            ([(0, 0, 0)] + [(0, 0, 1)] * 9, 1),
            ([(0, 0, 0)] + [(i, i, 0) for i in range(7)], 2),
        ]:
            plans = self.solve(instance(points, capacity) +
                               "".join(request(i + 1, i % 4, i % 5) for i in range(20)))
            self.assertEqual(len(plans), 100)
            self.verify(plans, points, capacity)

    def test_rejects_invalid_input(self):
        data = instance([(0, 0, 0), (1, 1, 1), (2, 2, 1)], 1)
        for plan in ([[1, 2]], [[1], [1]], [[1]], [[0], [2]], [[3], [1]]):
            result = subprocess.run([self.exe], input=data + request(1, 0, 0, plan),
                                    capture_output=True, timeout=5, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main()
