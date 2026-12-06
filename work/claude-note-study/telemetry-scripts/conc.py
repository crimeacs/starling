import json,glob,os,re,collections,time
H=os.path.expanduser; C=collections.Counter
# index-refresh
d=H('~/.local/share/claude-note/index-refresh'); c=C(); days=C(); ex=[]; keys=C(); errs=C()
for f in glob.glob(d+'/*.json'):
    if f.endswith('.intent.json'): continue
    try: raw=open(f).read()
    except: continue
    try: j=json.loads(raw)
    except: c['unparseable']+=1; continue
    keys.update(j.keys() if isinstance(j,dict) else [])
    st=j.get('status') or j.get('state') or j.get('outcome'); c[str(st)]+=1
    if 'proof_revision_mismatch' in raw:
        c['HAS_proof_revision_mismatch']+=1
        days[time.strftime('%m-%d',time.localtime(os.path.getmtime(f)))]+=1
        if len(ex)<2: ex.append(raw[:900])
    for m in re.finditer(r'"(?:error|reason|failure|code)"\s*:\s*"([^"]{3,80})"',raw): errs[m.group(1)]+=1
print('index-refresh files',sum(c.values())-c['HAS_proof_revision_mismatch'],dict(c)); print('keys',keys.most_common(25)); print('errs',errs.most_common(15)); print('mismatch by day',sorted(days.items())[-12:])
for e in ex: print('EX',e)
# transcripts context
pat=re.compile(r'.{160}proof_revision_mismatch.{200}',re.S); pat2=re.compile(r'.{200}Could not run qmd update.{300}',re.S)
n=0
for f in glob.glob(H('~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl')):
    raw=open(f,errors='ignore').read()
    k=raw.count('proof_revision_mismatch')
    if k:
        m=re.search(r'in workspace (/Users/anovosel/[^\s.\n]+)',raw[:6000]); 
        print('AGY',f.split('/')[-4][:8],k,m.group(1)[-30:] if m else '?',time.strftime('%m-%d',time.localtime(os.path.getmtime(f))))
        if n<3: n+=1; print('   CTX',pat.search(raw).group(0).replace('\\n',' ')[:420] if pat.search(raw) else '')
    m=pat2.search(raw)
    if m: print('QMDUPD',m.group(0).replace('\\n',' ')[:600])
# queue backlog
N='/Users/anovosel/Documents/claude-notes/.claude-note'
back=0;tot=0;lag=[]
for q in sorted(glob.glob(N+'/queue/*.jsonl')):
    b=os.path.basename(q)[:-6]; sz=os.path.getsize(q); o=N+'/state/queue-offsets/'+b+'.json'
    off=json.load(open(o))['offset'] if os.path.exists(o) else 0
    tot+=sz; back+=max(sz-off,0)
    if sz-off>0: lag.append((b,sz-off,sz))
print('queue bytes',tot,'unconsumed',back,'files lagging',len(lag),lag[-6:])
