"""Synthetic smoke test. Run with python3 cadence.test.py PATH_TO_CADENCE."""
import json
import math
import random
import subprocess
import sys

rng = random.Random(17)
points = [(0, 0, 0)] + [(rng.randrange(200), rng.randrange(200), rng.randrange(1, 8))
                         for _ in range(52)]
data = f"{len(points)} 17\n" + "".join(f"{x} {y} {d}\n" for x, y, d in points)
data += "43\n" + "".join(f"{i % 4} {i % 5} 0.24 {1 + i % 3} 0.12 0.01 {1 + i % 8}\n"
                          for i in range(12))


def cost(routes):
    return sum(int(math.dist(points[a][:2], points[b][:2]) + .5)
               for r in routes for a, b in zip([0] + r, r + [0]))


def run():
    line = subprocess.check_output([sys.argv[1]], input=data, text=True, timeout=30)
    assert len(line.splitlines()) == 1
    results = json.loads(line)
    assert set(results) == {"private", "serial", "winner", "merge"}
    assert len({v["firstDigest"] for v in results.values()}) == 1
    assert len({v["firstCost"] for v in results.values()}) == 1
    for mode, result in results.items():
        assert result.pop("cpuMs") >= 0
        assert result["proposals"] == 384
        history = result["history"]
        assert len(history) == 12 and history == sorted(history, reverse=True)
        routes = result["routes"]
        assert sorted(x for r in routes for x in r) == list(range(1, len(points)))
        assert all(sum(points[x][2] for x in r) <= 17 for r in routes)
        assert sorted(min(r, r[::-1]) for r in routes) == routes
        assert history[0] == result["firstCost"]
        assert history[-1] == result["cost"] == cost(routes)
        assert max(result["mixedSplices"], result["losingSplices"]) <= result["splices"]
        if mode != "merge":
            assert not result["splices"]
            continue
        w = result["witness"]
        assert bool(w) == bool(result["splices"])
        if w:
            assert history[w["block"]-2] == w["original"]
            assert history[w["block"]-1] == w["cost"] < w["bestComplete"] <= w["original"]
            assert sum(c["saving"] for c in w["components"]) == w["original"] - w["cost"]
            assert bool(result["losingSplices"]) == any(
                c["parentCost"] > w["original"] for c in w["components"])
            seen = set()
            for c in w["components"]:
                before = sorted(x for r in c["before"] for x in r)
                assert before == sorted(x for r in c["after"] for x in r)
                assert not seen.intersection(before)
                seen.update(before)
                assert cost(c["before"]) - cost(c["after"]) == c["saving"] > 0
    return results


assert run() == run()
print("Determinism, first-block parity, counts, feasibility and scores verified.")
