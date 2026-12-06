import json,collections,os,statistics as st
C=collections.Counter
rows=[json.loads(l) for l in open(os.path.expanduser('~/.local/share/claude-note/recall.jsonl'))]
print(len(rows),rows[0]['t'],rows[-1]['t'])
print('kind/status',C((r['kind'],r['status']) for r in rows))
print('engine',C(r['engine'] for r in rows),'deadline_exhausted',sum(r.get('deadline_exhausted') for r in rows),'reranked',sum(r.get('reranked') for r in rows))
print('reasons',C(r['reason'][:70] for r in rows if r['reason']).most_common(12))
def q(v):
    v=sorted(v); return dict(n=len(v),p50=v[len(v)//2],p90=v[int(len(v)*.9)],p95=v[int(len(v)*.95)],max=v[-1],mean=round(st.mean(v)))
act=[r for r in rows if r['status']!='skipped']
print('ms all non-skipped',q([r['ms'] for r in act]))
for k in ('prompt','failure'): print(k,q([r['ms'] for r in act if r['kind']==k]))
print('by status',{s:q([r['ms'] for r in act if r['status']==s]) for s in set(r['status'] for r in act)})
print('outcomes',C(c['outcome'] for r in rows for c in r['server_calls']))
print('with session',sum(1 for r in rows if r.get('session')))
sr=[r for r in rows if 'starling' in (r.get('transcript') or '').lower()]
print('starling-attributed',len(sr))
for r in sr: print('Q:',r['q'][:110],'\n   ',[h.replace('qmd://','')[:75] for h in r['hits']])
