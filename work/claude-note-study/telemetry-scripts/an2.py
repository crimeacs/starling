import json,collections,os,re,datetime as dt
C=collections.Counter
D=json.load(open('inj.json')); inj=D['inj']
R=[x for x in inj if x['kind']=='recall']; S=[x for x in inj if x['kind']=='sentinel']
COMMON={'MEMORY.md','README.md','SKILL.md','sources.md','AGENTS.md','INDEX.md','protocol.md','thread-notes.md','CLAUDE.md'}
# duplicates
dup=0;tot=0;injdup=0
for x in R:
    b=[os.path.basename(p) for _,p in x['entries']]; t=[re.sub(r'\s*\(\w+\)$','',t) for t,_ in x['entries']]
    d=len(t)-len(set(t)); dup+=d; tot+=len(t); injdup+=d>0
print('recall dup entries',dup,tot,round(dup/tot,3),'inj with dup',injdup,len(R))
# agy exit0 and None
ag=[x for x in S if x['h']=='agy']
for x in ag:
    if x['code']==0: print('EXIT0',x['stage'],x['err'][:120],'| CMD',x['cmd'][:120])
print('agy None by stage',C(x['stage'] for x in ag if x['code'] is None))
for x in [x for x in ag if x['stage']=='PreInvocation'][:6]: print('PRE',x['err'][:100].replace('\n',' '),'| CMD',x['cmd'][:80])
# refined benign
def ben(x):
    e=x['err'].strip(); cmd=x['cmd']
    bare=re.match(r"^['\"]?Exit code \d+['\"]?$",e) is not None
    if re.match(r"^['\"]?Exit code 124",e) or re.search(r'timed out after|Command timed out',e): return 'timeout'
    if re.search(r'AssertionError|ERR_ASSERTION|^.?FAIL|not ok \d|suites passed|tests? failed|_FailedTest',e): return 'test_red'
    if (bare or e in ("'No output from the command.'","'}'")) and re.search(r'\b(grep|rg|diff|pgrep|cmp|which)\b',cmd): return 'nomatch_or_diff'
    if bare: return 'bare_exit_code_no_error_text'
    return None
for x in S: x['b2']=ben(x)
def rep(xs,l):
    c=C(x['b2'] or 'error_text_present' for x in xs); n=len(xs)
    nb=n-c['error_text_present']
    withnotes=[x for x in xs if x['entries']]
    onp=sum(1 for x in withnotes if x['sp'] in x['np'])
    print(l,n,dict(c),'benignRate',round(nb/n,3),'withNotes',len(withnotes),'notesOnSessionProject',onp,'->irrelevantNoteRate',round(1-onp/max(len(withnotes),1),3))
    return dict(n=n,classes=dict(c),benignRate=round(nb/n,4),withNotes=len(withnotes),withOnProjectNote=onp,irrelevantNoteRate=round(1-onp/max(len(withnotes),1),4))
o={}
o['all']=rep(S,'ALL'); o['starling']=rep([x for x in S if x['sp']=='starling'],'STARLING'); o['agy']=rep(ag,'AGY'); o['cc']=rep([x for x in S if x['h']=='cc'],'CC')
# benign AND notes attached (worst case: irrelevant notes on a benign exit)
print('benign with notes',sum(1 for x in S if x['b2'] and x['entries']),'benign no notes',sum(1 for x in S if x['b2'] and not x['entries']))
# opened strict
def strict(x):
    return x  # recompute not possible w/o text; use stored opened minus common basenames unless full path? stored only path list
for kind,xs in (('recall',R),('sentinel',S)):
    for scope in ('all','starling'):
        ys=[x for x in xs if scope=='all' or x['sp']=='starling']
        n=sum(1 for x in ys if any(os.path.basename(p) not in COMMON for p in x['opened']))
        e=sum(len({p for p in x['opened'] if os.path.basename(p) not in COMMON}) for x in ys)
        print('OPEN strict',kind,scope,'inj',len(ys),'with_open',n,'entries',sum(len(x['entries']) for x in ys),'opened',e)
        o[f'open_{kind}_{scope}']=dict(injections=len(ys),withOpen=n,entries=sum(len(x['entries']) for x in ys),entriesOpened=e)
tit={p:t for x in inj for t,p in x['entries']}
print('STARLING opened strict:')
for x in inj:
    if x['sp']=='starling':
        for p in set(x['opened']):
            if os.path.basename(p) not in COMMON: print('  ',x['h'],x['kind'],(x['ts'] or '')[:16],'|',tit[p][:80],'|',os.path.basename(p)[:70],'| in',os.path.basename(x['f'])[:13] if x['h']!='agy' else x['f'].split('/')[-4][:8])
# per-session injection volume starling
per=collections.defaultdict(lambda:[0,0])
for x in inj:
    if x['sp']=='starling': per[x['f']][0]+=x['bytes']; per[x['f']][1]+=1
v=sorted(per.values()); print('starling sessions',len(v),'bytes median',v[len(v)//2],'max',v[-1],'total',sum(a for a,_ in v))
o['starlingSessions']=dict(sessions=len(v),medianBytes=v[len(v)//2][0],maxBytes=v[-1][0],maxInjections=max(b for _,b in v),totalBytes=sum(a for a,_ in v))
json.dump(o,open('an2.json','w'),indent=1)
# concurrency vs deadline in recall.jsonl
rows=[json.loads(l) for l in open(os.path.expanduser('~/.local/share/claude-note/recall.jsonl'))]
T=[dt.datetime.fromisoformat(r['ts'].replace('Z','+00:00')).timestamp() for r in rows]
act=[(t,r) for t,r in zip(T,rows) if r['status']!='skipped']
def conc(t): return sum(1 for u,_ in act if abs(u-t)<=5)-1
g=collections.defaultdict(list)
for t,r in act:
    bad=any(c['outcome']!='response' for c in r['server_calls'])
    g[min(conc(t),3)].append((bad,r['ms']))
for k in sorted(g):
    v=g[k]; ms=sorted(m for _,m in v); print('concurrent_within_5s',k,'n',len(v),'server_fail_rate',round(sum(b for b,_ in v)/len(v),3),'p50ms',ms[len(ms)//2],'max',ms[-1])
print('engine fallback sqlite',sum(1 for _,r in act if r['engine']=='sqlite'),'of',len(act))
