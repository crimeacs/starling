import json,glob,os,re,collections,time,datetime as dt
H=os.path.expanduser; C=collections.Counter
d=H('~/.local/share/claude-note/index-refresh'); recs=[]
for f in glob.glob(d+'/*.json'):
    if f.endswith('.intent.json'): continue
    try: j=json.load(open(f)); raw=json.dumps(j)
    except: continue
    def ts(v):
        try: return dt.datetime.fromisoformat(str(v).replace('Z','+00:00')).timestamp() if isinstance(v,str) else float(v)
        except: return None
    a,b=ts(j.get('created_at')),ts(j.get('completed_at'))
    recs.append((a,b,'proof_revision_mismatch' in raw,j.get('lexical_ok'),j.get('vector_ok'),str(j.get('warning'))[:80]))
recs=[r for r in recs if r[0]]; recs.sort()
print('refresh records',len(recs),'first',time.strftime('%F',time.localtime(recs[0][0])),'lexical_ok',C(r[3] for r in recs),'vector_ok',C(r[4] for r in recs))
print('warnings',C(r[5] for r in recs).most_common(5))
dur=sorted(b-a for a,b,*_ in recs if b); print('refresh duration s p50',round(dur[len(dur)//2],1),'p95',round(dur[int(len(dur)*.95)],1),'max',round(dur[-1],1))
import bisect
st=[r[0] for r in recs]
def overl(i):
    a,b=recs[i][0],recs[i][1] or recs[i][0]+10
    lo=bisect.bisect_left(st,a-30); hi=bisect.bisect_right(st,b)
    return sum(1 for k in range(lo,hi) if k!=i and (recs[k][1] or recs[k][0]+10)>=a and recs[k][0]<=b)
g={True:[0,0],False:[0,0]}
for i,r in enumerate(recs):
    o=overl(i)>0; g[o][0]+=1; g[o][1]+=r[2]
print('mismatch rate when overlapping another refresh',g[True],round(g[True][1]/max(g[True][0],1),3),'| solo',g[False],round(g[False][1]/max(g[False][0],1),3))
# agy real surfaces + manual commands
n1=0;man=C();rem=C()
for h,pat in (('agy','~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl'),('cc','~/.claude/projects/*starling*/*.jsonl'),('codex','~/.codex/sessions/**/*.jsonl')):
    for f in glob.glob(H(pat),recursive=True):
        raw=open(f,errors='ignore').read()
        if 'Index freshness: proof_revision_mismatch' in raw: n1+=1; man[h+'_mismatch_surfaced_files']+=1
        if h!='cc' and '/Documents/starling' not in raw[:8000]: continue
        raw2='\n'.join(l for l in raw.split('\n') if 'api-request-blob' not in l[:80])
        man[h+'_manual_recall_cmds']+=len(re.findall(r'claude-note recall \\+"(?!<)',raw2)); rem[h]+=len(re.findall(r'claude-note remember --type',raw2)); man[h+'_qmd_cmds']+=len(re.findall(r'qmd (?:v?search|query|get) ',raw2))
print(dict(man),'remember mentions',dict(rem))
N='/Users/anovosel/Documents/claude-notes/.claude-note'
lag=[]
for q in sorted(glob.glob(N+'/queue/2026-*.jsonl')):
    b=os.path.basename(q)[:-6]; sz=os.path.getsize(q); o=N+'/state/queue-offsets/'+b+'.json'
    off=json.load(open(o))['offset'] if os.path.exists(o) else 0
    if sz>off: lag.append((b,sz-off,sz))
print('daily queue files lagging',len(lag),'of',len(glob.glob(N+'/queue/2026-*.jsonl')),lag[-5:], 'import files',len(glob.glob(N+'/queue/import-*.jsonl')))
log=open(N+'/logs/worker-2026-12-06.log',errors='ignore').read()
print('worker 12-06: wrote',log.count('Wrote note'),'deferred',log.count('deferred without acknowledgement'),'rss_limit',log.count('rss_limit'),'incompatible',log.count('Incompatible session state'))
