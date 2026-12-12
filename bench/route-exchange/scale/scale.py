"""Public size-transfer check. Uses the frozen study engine and verifier."""
import json
from pathlib import Path
import statistics
import sys
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'confirmation'))
import study

URL = 'https://raw.githubusercontent.com/laser-ufpb/CVRPController/358050d5695175dc950a6f89454a6f4d5e9e0878/InstancesRounded/'


def cases(folder):
    manifest = json.loads((HERE / 'manifest.json').read_bytes())
    study.require(len(manifest) == 10, 'Expected all ten inputs')
    for name, expected in manifest.items():
        path = folder / (name + '.vrp')
        raw = path.read_bytes() if path.exists() else urlopen(URL + path.name, timeout=45).read()
        study.require(study.digest(raw) == expected, 'Wrong VRP bytes')
        if not path.exists():
            path.write_bytes(raw)
        lines = [line.strip() for line in raw.decode().splitlines()]
        def field(key):
            return int(next(x for x in lines if x.startswith(key)).split(':')[1])
        n = field('DIMENSION')
        study.require(400 <= n < 500, 'Wrong dimension')
        pos, dem = [lines.index(key) + 1 for key in ('NODE_COORD_SECTION', 'DEMAND_SECTION')]
        pts = []
        for i in range(n):
            j, x, y = map(int, lines[pos+i].split())
            k, q = map(int, lines[dem+i].split())
            study.require(j == k == i + 1, 'Invalid node number')
            pts.append((x, y, q))
        yield name, field('CAPACITY'), pts


def score(output, tasks):
    trials = list(map(json.loads, (output / 'trials.jsonl').read_text().splitlines()))
    study.require(len(trials) == len(tasks) == 30, 'Missing or excess trial')
    for i, row in enumerate(trials):
        study.check(row, i, tasks[i])
    report = dict(plans=len(trials)*len(study.ARMS), effects={}, cpuSeconds={})
    for arm in study.ARMS:
        report['cpuSeconds'][arm] = sum(row['arms'][arm]['cpuMs'] for row in trials)/1000
        if arm == 'merge':
            continue
        cases = {}
        for row in trials:
            control = row['arms'][arm]['cost']
            effect = 100 * (control - row['arms']['merge']['cost']) / control
            cases.setdefault(row['case'], []).append(effect)
        means = {name:statistics.mean(vals) for name, vals in cases.items()}
        report['effects'][arm] = dict(meanPct=statistics.mean(means.values()),
            wins=sum(m>0 for m in means.values()), ties=sum(m==0 for m in means.values()),
            losses=sum(m<0 for m in means.values()), cases=means)
    return report


if __name__ == '__main__':
    action, data, path = sys.argv[1:]
    study.require(action in ('verify', 'run'), 'Use scale.py run|verify DATA_DIR TRIAL_DIR')
    study.check_freeze()
    for line in (HERE/'freeze.sha256').read_text().splitlines():
        expected, filename = line.split('  ')
        study.require(study.digest((HERE/filename).read_bytes()) == expected, 'Changed ' + filename)
    Path(data).mkdir(exist_ok=True, parents=True)
    tasks = [(name, cap, pts, s) for name, cap, pts in cases(Path(data)) for s in study.SEEDS]
    out = Path(path)
    if action == 'run':
        study.tasks = lambda: tasks
        study.run(out, 3)
        (out/'summary.json').write_text(json.dumps(score(out, tasks), indent=2) + '\n')
    report = score(out, tasks)
    study.require(report == json.loads((out/'summary.json').read_bytes()), 'Summary mismatch')
    print('Verified all', report['plans'], 'plans', {k:v['meanPct'] for k,v in report['effects'].items()})
