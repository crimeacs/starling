import sys,re
sys.dont_write_bytecode=True
sys.path.insert(0,sys.argv[1])
from tinydb import TinyDB, Query, where
from tinydb.storages import MemoryStorage
db=TinyDB(storage=MemoryStorage)
db.insert({'a':{'x':1}}); db.insert({'b':{'x':1}})
db.search(Query().a.fragment({'x':1}))
out={}
out['count_b']=db.count(Query().b.fragment({'x':1}))
out['contains_b']=db.contains(Query().b.fragment({'x':1}))
out['get_b']=db.get(Query().b.fragment({'x':1}))
out['update_b_ids']=db.update({'hit':1}, Query().b.fragment({'x':1}))
out['all_after_update']=db.all()
out['remove_b_ids']=db.remove(Query().b.fragment({'x':1}))
out['all_after_remove']=db.all()
print(out)
