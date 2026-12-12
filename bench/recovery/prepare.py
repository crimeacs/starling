"""Build a public repair packet from the pinned EvalPlus archives. Never execute submissions here."""
import gzip
import hashlib
import json
from pathlib import Path
import sys
import zipfile


def prepare(data, run):
    for name, expected in [
        ('alt.zip', 'd30c99aae23e4a8ed9e7ca23c4f25735237c8de7f37a5c02272a8f45da7b68f7'),
        ('plus.gz', '272720b90ac375502c8ed23cd791c2a93dfb22a911641a494da74a426c09f101'),
    ]:
        if hashlib.sha256((data / name).read_bytes()).hexdigest() != expected:
            raise ValueError(f'Unexpected archive {name}')
    tasks = {int(x['task_id'].split('/')[-1]): x for x in map(json.loads, gzip.open(data / 'plus.gz'))}
    cohort = Path(__file__).with_name('cohort.json').read_bytes()
    packet = []
    with zipfile.ZipFile(data / 'alt.zip') as samples:
        for row in json.loads(cohort):
            num = row['id']
            path = f"humanEvalPlus/chatgpt_temp_0.8/HumanEval_{num}/{row['sample_index']}.py"
            src = samples.read(path)
            if hashlib.sha256(src).hexdigest() != row['sha256']:
                raise ValueError(f'Changed starter {num}')
            # No reference solutions, test cases, counts or grader feedback.
            packet.append(dict(id=num, spec=tasks[num]['prompt'], code=src.decode()))
    if len(packet) != 50 or len({p['id'] for p in packet}) != 50:
        raise ValueError('Expected exactly 50 distinct tasks')
    run.mkdir(parents=True, mode=0o700)
    (run / 'cohort.json').write_bytes(cohort)
    (run / 'packet.json').write_text(json.dumps(packet))


if __name__ == '__main__':
    prepare(*map(Path, sys.argv[1:]))
