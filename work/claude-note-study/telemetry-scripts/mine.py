import json,glob,os,re,collections,sys,time
H=os.path.expanduser
REC='claude-note recall: source-linked evidence'
SEN='claude-note sentinel: the last command failed'
ENTRY=re.compile(r'^- (.+?)\s{2}\[(/[^\]]+)\]\s*$',re.M)
def note_project(title,path):
    p=path.lower(); t=(title+' '+os.path.basename(path)).lower()
    m=re.search(r'/\.claude/projects/([^/]+)/memory/',path)
    if m:
        s=m.group(1).lower()
        if 'starling' in s: return 'starling'
        for k in ('foresyn','making-money','hightouch','regtime','salv','petcam','sweat','claude-notes'):
            if k in s: return k
        return 'othermem:'+s[-30:]
    if '/foresyn-vault/' in p: 
        return 'starling' if re.search(r'starling|hcom|swarm',t) else 'foresyn'
    if '/documents/hightouch/' in p: return 'hightouch'
    if '/.claude/rules/' in p or '/.codex/' in p: return 'rules'
    if re.search(r'starling|hcom|swarm|antigravity|agy|murmuration|flock|bird|codex|claude code|claude-code|harness|subagent|worktree|agentapi',t): return 'starling'
    for k,rx in (('foresyn',r'foresyn|sweat|cosmos|ltx|kling|story film|chappe'),('regtime',r'regtime|zoning|mih|far\b'),('salv',r'salv'),('petcam',r'petcam'),('trading',r'kalshi|polymarket|quake|earthquake|mag-|trader|artex|nhl|cfb'),('hightouch',r'hightouch|catering'),('modal',r'modal')):
        if re.search(rx,t): return k
    return 'generic'
def sess_project(cwd):
    c=(cwd or '').lower()
    if '/documents/starling' in c: return 'starling'
    for k in ('foresyn','making-money','hightouch','regtime','salv','petcam','sweat','claude-notes'):
        if k in c: return k
    return 'other'
def parse_entries(text):
    return [(m.group(1).strip(),m.group(2)) for m in ENTRY.finditer(text)]
def benign(cmd,err,code,out=''):
    cmd=cmd or ''; e=err or ''
    if re.search(r"Exit code 124|timed out|timeout",e,re.I): return 'timeout'
    if re.search(r'AssertionError|not ok \d|\d+ failed|# fail [1-9]|FAILED|tests? failed',e+out[:3000]) or (re.search(r'node --test|pytest|unittest|npm test|check\.mjs|\.test\.',cmd) and re.match(r"^'?Exit code",e)): return 'test_red'
    if re.match(r"^['\"]?Exit code 1['\"]?$",e.strip()) and re.search(r'\b(grep|rg|diff|test|\[|pgrep|cmp|which|git diff|ls)\b',cmd): return 'nomatch_exit1'
    if re.match(r"^['\"]?Exit code \d+['\"]?$",e.strip()): return 'bare_exit_code'
    return None
inj=[]   # dicts
stats=collections.Counter()
opened=[]
def finish(harness,f,cwd,events,later_text_fn):
    pass
# ---------- Antigravity
agy=glob.glob(H('~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl'))
stats['agy_transcripts']=len(agy)
for f in agy:
    raw=open(f,errors='ignore').read()
    if 'claude-note' not in raw: continue
    rows=[]
    for l in raw.split('\n'):
        if not l: continue
        try: rows.append(json.loads(l))
        except: pass
    m=re.search(r'in workspace (/Users/anovosel/[^\s.\n]+)',raw[:6000])
    cwd=m.group(1) if m else None
    if not cwd:
        c=collections.Counter(re.findall(r'/Users/anovosel/Documents/([A-Za-z0-9_\-]+)',raw)); cwd='/Users/anovosel/Documents/'+c.most_common(1)[0][0] if c else ''
    texts=[json.dumps(r) for r in rows]
    for i,r in enumerate(rows):
        c=r.get('content')
        if r.get('type')!='SYSTEM_MESSAGE' or not isinstance(c,str): continue
        for m in re.finditer(r'injected by a (\w+) hook:\n(.*?)(?=</SYSTEM_MESSAGE>|\Z)',c,re.S):
            stage,body=m.group(1),m.group(2)
            kind='recall' if body.startswith(REC) else 'sentinel' if body.startswith(SEN) else None
            if not kind: continue
            d=dict(h='agy',f=f,cwd=cwd,sp=sess_project(cwd),kind=kind,stage=stage,bytes=len(body.encode()),entries=parse_entries(body),ts=r.get('created_at'))
            later=' '.join(t for j,t in enumerate(texts[i+1:]) if rows[i+1+j].get('source')=='MODEL' and rows[i+1+j].get('type')=='PLANNER_RESPONSE')
            d['opened']=[p for _,p in d['entries'] if p in later or os.path.basename(p) in later]
            if kind=='sentinel':
                em=re.search(r'failed with: (.*?)\nFailure class: ([^\n(]+)',body,re.S)
                d['err']=em.group(1)[:300] if em else ''; d['fclass']=em.group(2).strip() if em else ''
                cmd='';code=None;out=''
                for j in range(i-1,max(-1,i-8),-1):
                    q=rows[j]
                    if code is None and isinstance(q.get('content'),str):
                        cm=re.search(r'Command exited with code (\d+)',q['content'])
                        if cm: code=int(cm.group(1)); out=q['content']
                    if q.get('tool_calls'):
                        for tc in q['tool_calls']:
                            if tc.get('name')=='run_command': cmd=str(tc.get('args',{}).get('CommandLine',''))
                        if cmd: break
                d['cmd']=cmd[:400]; d['code']=code; d['benign']=benign(cmd,d['err'],code,out)
            inj.append(d)
# ---------- Claude Code
cc=glob.glob(H('~/.claude/projects/*/*.jsonl'))
stats['cc_transcripts']=len(cc)
t0=time.time()
for n,f in enumerate(cc):
    if n%400==0: print('cc',n,len(cc),int(time.time()-t0),'s',file=sys.stderr,flush=True)
    try: raw=open(f,errors='ignore').read()
    except: continue
    if REC not in raw and SEN not in raw: continue
    lines=raw.split('\n'); tools={}; recs=[]; asst=[]
    for i,l in enumerate(lines):
        if not l or 'api-request-blob' in l[:80]: continue
        isatt='"hook_additional_context"' in l and ('claude-note' in l)
        isasst='"tool_use"' in l
        if not (isatt or isasst): continue
        try:d=json.loads(l)
        except: continue
        if d.get('type')=='assistant':
            for b in (d.get('message',{}).get('content') or []):
                if isinstance(b,dict) and b.get('type')=='tool_use':
                    s=json.dumps(b.get('input')); tools[b.get('id')]=s; asst.append((i,s))
        elif d.get('type')=='attachment':
            a=d['attachment']
            if a.get('type')!='hook_additional_context': continue
            c=a.get('content'); body='\n'.join(c) if isinstance(c,list) else str(c)
            kind='recall' if body.startswith(REC) else 'sentinel' if body.startswith(SEN) else None
            if kind: recs.append((i,d,a,body,kind))
    for i,d,a,body,kind in recs:
        cwd=d.get('cwd') or ''
        x=dict(h='cc',f=f,cwd=cwd,sp=sess_project(cwd),kind=kind,stage=a.get('hookEvent'),bytes=len(body.encode()),entries=parse_entries(body),ts=d.get('timestamp'))
        later=' '.join(s for j,s in asst if j>i)
        x['opened']=[p for _,p in x['entries'] if p in later or os.path.basename(p) in later]
        if kind=='sentinel':
            em=re.search(r'failed with: (.*?)\nFailure class: ([^\n(]+)',body,re.S)
            x['err']=em.group(1)[:300] if em else ''; x['fclass']=em.group(2).strip() if em else ''
            cmd=tools.get(a.get('toolUseID'),'')
            try: cmd=json.loads(cmd).get('command',cmd)
            except: pass
            x['cmd']=cmd[:400]; x['code']=None; x['benign']=benign(cmd,x['err'],None)
        inj.append(x)
# ---------- Codex
cx=glob.glob(H('~/.codex/sessions/**/*.jsonl'),recursive=True)
stats['codex_transcripts']=len(cx)
for f in cx:
    raw=open(f,errors='ignore').read()
    cwd='';seen=set();lines=raw.split('\n');calls=[]
    m=re.search(r'"cwd":"([^"]+)"',raw[:5000]); cwd=m.group(1) if m else ''
    if REC not in raw and SEN not in raw: continue
    recs=[]
    for i,l in enumerate(lines):
        if not l: continue
        if 'claude-note' in l and '"developer"' in l:
            try:d=json.loads(l)
            except: continue
            p=d.get('payload',{})
            if p.get('role')!='developer': continue
            for b in p.get('content',[]):
                body=b.get('text','')
                kind='recall' if body.startswith(REC) else 'sentinel' if body.startswith(SEN) else None
                if kind and (p.get('id'),body[:200]) not in seen:
                    seen.add((p.get('id'),body[:200])); recs.append((i,d,body,kind))
        elif '"function_call"' in l or 'local_shell_call' in l or 'custom_tool_call' in l:
            calls.append((i,l[:6000]))
    for i,d,body,kind in recs:
        x=dict(h='codex',f=f,cwd=cwd,sp=sess_project(cwd),kind=kind,stage='developer',bytes=len(body.encode()),entries=parse_entries(body),ts=d.get('timestamp'))
        later=' '.join(s for j,s in calls if j>i)
        x['opened']=[p for _,p in x['entries'] if p in later or os.path.basename(p) in later]
        if kind=='sentinel':
            em=re.search(r'failed with: (.*?)\nFailure class: ([^\n(]+)',body,re.S)
            x['err']=em.group(1)[:300] if em else ''; x['fclass']=em.group(2).strip() if em else ''
            prev=[s for j,s in calls if j<i]; x['cmd']=prev[-1][:400] if prev else ''; x['code']=None; x['benign']=benign(x['cmd'],x['err'],None)
        inj.append(x)
for x in inj:
    x['np']=[note_project(t,p) for t,p in x['entries']]
json.dump(dict(stats=stats,inj=inj),open('inj.json','w'))
print(dict(stats)); c=collections.Counter((x['h'],x['kind'],x['stage']) for x in inj)
for k,v in sorted(c.items()): print(v,k)
print('files with inj',collections.Counter(h for h,f in {(x['h'],x['f']) for x in inj}))
