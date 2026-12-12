"""Make a local recovery plan for every graded, unsolved fresh Codex repair.

Follow-up only. Reuse the archived trial's sandbox and keep test inputs and
expected answers out of the model prompts. Never run candidate Python here.
"""
import gzip
import hashlib
import json
from pathlib import Path
import sys

from grade import expand, pinned, run_worker


def problems(dataset):
    data = gzip.decompress(pinned(dataset, 'plus.gz'))
    return {int(t['task_id'].split('/')[1]): t for t in map(json.loads, data.splitlines())}


def prepare(dataset, run):
    tasks = problems(dataset)
    scores = json.loads((run / 'fresh-scores.json').read_text())
    folder = run / 'followup'
    folder.mkdir(mode=0o700)
    files, specs = [], {}
    for key, grade in scores.items():
        if not grade['checks'] or all(c['passed'] for c in grade['checks']):
            continue
        name = f'{int(key)}.py'
        source = (run / 'fresh' / name).read_bytes()
        if hashlib.sha256(source).hexdigest() != grade['sha256']:
            raise ValueError('graded bytes changed')
        (folder / name).write_bytes(source)
        files.append(name)
        specs[name] = tasks[int(key)]['prompt']
    if not files:
        raise ValueError('no eligible failures')
    (folder / 'tasks.json').write_text(json.dumps(specs, indent=2))
    plan = dict(files=files, spec='tasks.json', category='python-repair', first='codex', attempts=3,
                verify=[sys.executable, '-B', str(Path(__file__).resolve()), str(dataset.resolve()),
                        '--check', *files])
    (folder / 'plan.json').write_text(json.dumps(plan, indent=2))
    print(folder / 'plan.json')


def verify(dataset, files, candidate):
    tasks = problems(dataset)
    checks = []
    for name in files:
        task = tasks[int(Path(name).stem)]
        failures = run_worker(task, (candidate / name).read_bytes())
        for check in expand(task, failures):
            checks.append(dict(id=name + '/' + check['id'], passed=check['passed']))
    print(json.dumps(dict(checks=checks)))


if __name__ == '__main__':
    if sys.argv[2] == '--check':
        verify(Path(sys.argv[1]), sys.argv[3:-1], Path(sys.argv[-1]))
    else:
        prepare(Path(sys.argv[1]), Path(sys.argv[2]))
