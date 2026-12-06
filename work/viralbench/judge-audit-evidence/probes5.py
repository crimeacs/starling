# Independent re-implementation of the 5 post-hoc probes in docs/benchmark-results.md section 3.
# usage: python3 -B probes5.py <voluptuous_root> <tinydb_root>
import sys, re, json
sys.dont_write_bytecode = True
vol, tiny = sys.argv[1], sys.argv[2]
sys.path.insert(0, vol); sys.path.insert(0, tiny)
import voluptuous, tinydb
assert voluptuous.__file__.startswith(vol), voluptuous.__file__
assert tinydb.__file__.startswith(tiny), tinydb.__file__
from tinydb import TinyDB, Query, where
from tinydb.storages import MemoryStorage
from voluptuous import Schema, Invalid, MultipleInvalid, Coerce, Remove, Match
res = {}
def probe(name, fn):
    try:
        ok, detail = fn()
    except Exception as e:
        ok, detail = False, f"EXC {type(e).__name__}: {e}"
    res[name] = [bool(ok), str(detail)[:150]]

def p1():
    db = TinyDB(storage=MemoryStorage)
    db.insert({'a': {'x': 1}}); db.insert({'b': {'x': 1}})
    ra = db.search(Query().a.fragment({'x': 1})); rb = db.search(Query().b.fragment({'x': 1}))
    return (ra == [{'a': {'x': 1}}] and rb == [{'b': {'x': 1}}]), f"a={ra} b={rb}"
def p2():
    db = TinyDB(storage=MemoryStorage); db.insert({'name': 'John'})
    r1 = db.search(where('name').matches('john')); r2 = db.search(where('name').matches('john', flags=re.IGNORECASE))
    return (r1 == [] and r2 == [{'name': 'John'}]), f"cs={r1} ic={r2}"
def p3():
    def as_int(v):
        try: int(v)
        except ValueError: raise Invalid('expecting a number')
        return v
    try:
        Schema({as_int: str})({'1': 'one', 'two': '2'})
        return False, "no error raised"
    except MultipleInvalid as e:
        return ('expecting a number' in str(e)), str(e)
def p4():
    try:
        Schema(Coerce(lambda v: int(v)))('x')
        return False, "no error raised"
    except Invalid as e:
        return True, f"{type(e).__name__}: {e}"
def p5():
    try:
        Schema({Remove(Match('^x_')): int, 'a': int})({'a': 1, 'y_1': 2})
        return False, "no error raised"
    except MultipleInvalid as e:
        return ('extra keys not allowed' in str(e)), str(e)
for n, f in (("1 tinydb fragment a vs b (default cache)", p1), ("2 tinydb matches flags after cs miss", p2), ("3 vol callable key validator msg (#479)", p3), ("4 vol Coerce(lambda) -> Invalid (#488)", p4), ("5 vol Remove(Match) non-matching key = extra", p5)):
    probe(n, f)
print(json.dumps(res, indent=1)); print("PASSED", sum(1 for v in res.values() if v[0]), "/ 5")
