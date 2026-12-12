"""Resolve only pinned problem data. Never fetch tours."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import sys
from urllib.request import urlopen

SOURCE = 'https://raw.githubusercontent.com/laser-ufpb/CVRPController/358050d5695175dc950a6f89454a6f4d5e9e0878/InstancesRounded/'
HERE = Path(__file__).parent
target = Path(sys.argv[1])
target.mkdir(exist_ok=True, parents=True)
frozen = {}
for name in ('instances', 'heldout'):
    frozen.update(json.loads((HERE / (name+'.json')).read_text()))


def fetch(key):
    path = target / (key+'.vrp')
    if path.exists():
        data = path.read_bytes()
    else:
        with urlopen(SOURCE + path.name, timeout=30) as response:
            data = response.read(1024*1024)
    if hashlib.sha256(data).hexdigest() != frozen[key]['sha256']:
        raise ValueError('Unexpected bytes for ' + key)
    if not path.exists():
        with path.open('xb') as dest:
            dest.write(data)


with ThreadPoolExecutor(4) as executor:
    list(executor.map(fetch, frozen))
print('Verified',len(frozen),'pinned problem inputs')
