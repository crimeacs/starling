import json,collections,os,statistics as st,random
D=json.load(open('inj.json')); inj=D['inj']
C=collections.Counter
print('ts range',{h:(min(x['ts'] for x in inj if x['h']==h and x['ts'])[:10],max(x['ts'] for x in inj if x['h']==h and x['ts'])[:10]) for h in ('agy','cc','codex')})
print('by session project',C((x['h'],x['kind'],x['sp']) for x in inj))
R=[x for x in inj if x['kind']=='recall']; S=[x for x in inj if x['kind']=='sentinel']
SR=[x for x in R if x['sp']=='starling']; SS=[x for x in S if x['sp']=='starling']
def leak(xs,label):
    ents=[n for x in xs for n in x['np']]
    c=C(ents); tot=len(ents)
    on=c['starling']; neu=c['generic']+c['rules']; off=tot-on-neu
    zero=sum(1 for x in xs if x['entries'] and 'starling' not in x['np'])
    anyoff=sum(1 for x in xs if any(n not in('starling','generic','rules') for n in x['np']))
    empty=sum(1 for x in xs if not x['entries'])
    print(label,'inj',len(xs),'entries',tot,'on',on,'neutral',neu,'off',off,'offrate',round(off/max(tot,1),3),'inj_with_zero_starling',zero,'inj_any_off',anyoff,'empty',empty)
    print('   ',c.most_common(14))
    return dict(injections=len(xs),entries=tot,onTopic=on,neutral=neu,offTopic=off,offRate=round(off/max(tot,1),4),injectionsZeroOnTopic=zero,injectionsAnyOffTopic=anyoff,noEntries=empty,byProject=dict(c))
out={}
out['recallStarling']=leak(SR,'RECALL starling sessions')
for h in ('agy','cc','codex'): out['recallStarling_'+h]=leak([x for x in SR if x['h']==h],'  '+h)
out['sentinelStarling']=leak(SS,'SENTINEL starling sessions')
# bytes
def b(xs): 
    v=sorted(x['bytes'] for x in xs)
    return dict(n=len(v),total=sum(v),mean=round(st.mean(v)),p50=v[len(v)//2],p95=v[int(len(v)*.95)],max=v[-1]) if v else {}
out['bytesRecall']=b(R); out['bytesSentinel']=b(S); print('bytes',out['bytesRecall'],out['bytesSentinel'])
per=collections.defaultdict(int); cnt=collections.defaultdict(int)
for x in inj: per[x['f']]+=x['bytes']; cnt[x['f']]+=1
v=sorted(per.values()); out['bytesPerSession']=dict(sessions=len(v),mean=round(st.mean(v)),p50=v[len(v)//2],p95=v[int(len(v)*.95)],max=v[-1],total=sum(v))
print('per session',out['bytesPerSession'],'max inj/session',max(cnt.values()))
# sentinel FP
def fp(xs,label):
    c=C(x['benign'] or 'real_or_unclassified' for x in xs)
    notes=sum(1 for x in xs if x['entries']); 
    rel=sum(1 for x in xs if x['sp'] in x['np'])
    print(label,len(xs),dict(c),'with_notes',notes,'with_on_project_note',rel,'fclass',C(x['fclass'] for x in xs).most_common(8))
    return dict(n=len(xs),benign=dict(c),benignRate=round(1-c['real_or_unclassified']/max(len(xs),1),4),withNotes=notes,withOnProjectNote=rel,failureClass=dict(C(x['fclass'] for x in xs)))
out['sentinelAll']=fp(S,'SENT all'); out['sentinelStarlingFP']=fp(SS,'SENT starling')
for h in ('agy','cc'): out['sentinel_'+h]=fp([x for x in S if x['h']==h],' '+h)
# agy sentinel dup: PreInvocation redeliveries
ag=[x for x in S if x['h']=='agy']
pre=[x for x in ag if x['stage']=='PreInvocation']; post={(x['f'],x['err']) for x in ag if x['stage']=='PostInvocation'}
print('agy pre-stage sentinel that duplicate a post one',sum(1 for x in pre if (x['f'],x['err']) in post),len(pre))
out['agySentinelPreStage']=dict(n=len(pre),duplicatesOfPost=sum(1 for x in pre if (x['f'],x['err']) in post))
print('agy exit codes',C(x['code'] for x in ag))
# opened
def op(xs,label):
    n=sum(1 for x in xs if x['opened']); e=sum(len(x['entries']) for x in xs); eo=sum(len(set(x['opened'])) for x in xs)
    print(label,'inj',len(xs),'inj_with_open',n,'entries',e,'entries_opened',eo)
    return dict(injections=len(xs),injectionsWithOpenedNote=n,entries=e,entriesOpened=eo)
out['openRecallAll']=op(R,'OPEN recall all'); out['openRecallStarling']=op(SR,'OPEN recall starling'); out['openSentinelAll']=op(S,'OPEN sentinel all'); out['openSentinelStarling']=op(SS,'OPEN sentinel starling')
tit={p:t for x in inj for t,p in x['entries']}
oc=C(p for x in SR+SS for p in set(x['opened']))
print('opened in starling:'); 
for p,n in oc.most_common(40): print('  ',n,tit[p],'|',p.replace('/Users/anovosel/',''))
out['openedNotesStarling']=[dict(n=n,title=tit[p],path=p) for p,n in oc.most_common(40)]
json.dump(out,open('an.json','w'),indent=1)
# samples for hand check
random.seed(7)
print('--- OFFTOPIC SAMPLE (starling recall)')
offs=[(x,t,p,n) for x in SR for (t,p),n in zip(x['entries'],x['np']) if n not in('starling','generic','rules')]
for x,t,p,n in random.sample(offs,min(25,len(offs))): print(n,'|',t[:70],'|',p.replace('/Users/anovosel/','')[-90:])
print('--- GENERIC SAMPLE'); gs=[(t,p) for x in SR for (t,p),n in zip(x['entries'],x['np']) if n=='generic']
for t,p in random.sample(gs,min(25,len(gs))): print(t[:80],'|',os.path.basename(p))
print('--- SENTINEL unclassified sample'); us=[x for x in S if not x['benign']]
for x in random.sample(us,20): print(x['h'],x['sp'],'|',x['err'][:110].replace('\n',' '),'|| CMD',x['cmd'][:110].replace('\n',' '),'|| NOTES',[os.path.basename(p)[:40] for _,p in x['entries']])
print('--- SENTINEL benign sample'); bs=[x for x in S if x['benign']]
for x in random.sample(bs,20): print(x['h'],x['benign'],'|',x['err'][:60].replace('\n',' '),'|| CMD',x['cmd'][:130].replace('\n',' '),'|| NOTES',[os.path.basename(p)[:40] for _,p in x['entries']])
