"""Replay just the merge arm with a single extra eligibility check.

This exploratory analysis was added after seeing preliminary follow-up results.
Forbid improvements from any proposal more expensive than the incumbent, keeping
ties. Future blocks work from that counterfactual's own retained plan.
"""
import concurrent.futures
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
manifest = json.loads((HERE / 'heldout.json').read_text())
policies = json.loads((HERE / 'policies.json').read_text())
data, out = map(Path, sys.argv[1:3])
out.mkdir()
frozen = (HERE / 'cadence.cpp').read_bytes()
if hashlib.sha256(frozen).hexdigest() != '0c3be4b8f44b8058191fa9e230ec2845d2db48b07f7dec1ec6d5e27eac434b0f':
    raise ValueError('Expected the frozen cadence solver')
source = frozen.decode()
guard = 'if (merge) exchange.collect(trial, cost, lane);'
if source.count(guard) != 1:
    raise ValueError('Missing guard')
source = source.replace(guard, 'if (merge && cost <= parent.cost) exchange.collect(trial, cost, lane);')
# Omit the three unaffected calls and output just the modified merge solution.
start = source.rindex('        std::cout << "{')
end = source.index('    } catch', start)
source = source[:start] + '        print(run(g, policies, seed, Mode::Merge), true);\n' + source[end:]


def job(key):
    name, seed = key
    raw = (data / (name+'.vrp')).read_bytes()
    if hashlib.sha256(raw).hexdigest() != manifest[name]['sha256']:
        raise ValueError('Wrong instance')
    lines = [s.strip() for s in raw.decode().splitlines() if s.strip()]
    k = lines.index('NODE_COORD_SECTION')
    meta = dict(tuple(v.strip() for v in s.split(':',1)) for s in lines[:k])
    n = int(meta['DIMENSION'])
    j = lines.index('DEMAND_SECTION')
    values = [n,meta['CAPACITY']]
    for i in range(1,n+1):
        values.extend(lines[k+i].split()[1:])
        values.append(lines[j+i].split()[1])
    values.append(seed)
    for phase in range(3):
        for lane in 'ABCD':
            values.extend(policies[lane]['lanes'][0][phase])
    answer = subprocess.check_output([binary],input=' '.join(map(str,values))+'\n',text=True,timeout=300)
    record = dict(instance=name,seed=seed,optimum=manifest[name]['optimum'],arm=json.loads(answer))
    (out / f'{name}-{seed}.json').write_text(json.dumps(record,separators=(',',':'))+'\n')
    return key


with tempfile.TemporaryDirectory() as tmp:
    binary = Path(tmp) / 'ablation'
    subprocess.run(['c++','-std=c++17','-O3','-I',str(HERE),'-x','c++','-','-o',str(binary)],
                   input=source,text=True,check=True)
    tasks = [(name,seed) for name in manifest for seed in (17,43,97)]
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        for name,seed in pool.map(job,tasks):
            print(name,seed,flush=True)
