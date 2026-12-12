"""Reconstruct the complete proposal set behind one published illustration."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
name, seed, block = 'X-n313-k71', 17, 3
raw = (Path(sys.argv[1]) / (name+'.vrp')).read_bytes()
assert hashlib.sha256(raw).hexdigest() == json.loads((here/'heldout.json').read_text())[name]['sha256']
lines = [s.strip() for s in raw.decode().splitlines() if s.strip()]
k, j = lines.index('NODE_COORD_SECTION'), lines.index('DEMAND_SECTION')
meta = dict(tuple(v.strip() for v in s.split(':',1)) for s in lines[:k])
n = int(meta['DIMENSION'])
values = [n,meta['CAPACITY']]
for i in range(1,n+1):
    values.extend(lines[k+i].split()[1:])
    values.append(lines[j+i].split()[1])
values.append(seed)
policies = json.loads((here/'policies.json').read_text())
for phase in range(3):
    for lane in 'ABCD':
        values.extend(policies[lane]['lanes'][0][phase])

frozen = (here/'cadence.cpp').read_bytes()
assert hashlib.sha256(frozen).hexdigest() == '0c3be4b8f44b8058191fa9e230ec2845d2db48b07f7dec1ec6d5e27eac434b0f'
src = frozen.decode()
# Tap the immutable parent, every raw proposal and the retained result of this block.
src = src.replace('const Solution parent = out.best;', '''
        const Solution parent = out.best;
        bool capture = mode == Mode::Merge && block == 2;
        if (capture) Search::emit(parent.routes);''')
src = src.replace('++out.proposals;', '++out.proposals; if (capture) Search::emit(trial);')
src = src.replace('if (merge) exchange.apply(out);', '''
        if (merge) exchange.apply(out);
        if (capture) { Search::emit(out.best.routes); return out; }''')
src = src[:src.rindex('        std::cout << "{')] + '''
        run(g, policies, seed, Mode::Merge);
    } catch (const std::exception& e) { std::cerr << e.what(); return 1; }
}
'''
with tempfile.TemporaryDirectory() as tmp:
    exe = Path(tmp) / 'trace'
    subprocess.run(['c++','-std=c++17','-O3','-I',str(here),'-x','c++','-','-o',str(exe)],
                   input=src,text=True,check=True)
    text = subprocess.check_output([exe],input=' '.join(map(str,values))+'\n',text=True,timeout=120)
plans = list(map(json.loads,text.splitlines()))
assert len(plans)==34
print(json.dumps(dict(instance=name,seed=seed,block=block,original=plans[0],
                      proposals=plans[1:33],merged=plans[-1]),separators=(',',':')))
