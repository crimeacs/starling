import json,glob,os,re,collections
H=os.path.expanduser
# header variants
hv=collections.Counter(); sv=collections.Counter(); cctypes=collections.Counter(); cxtypes=collections.Counter()
for f in glob.glob(H('~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl')):
    for l in open(f,errors='ignore'):
        if 'claude-note' not in l: continue
        try:d=json.loads(l)
        except: continue
        c=d.get('content') or ''
        if not isinstance(c,str): c=json.dumps(c)
        for m in re.finditer(r'injected by a (\w+) hook:\n(claude-note \w+:[^\n]{0,60})',c): hv[('agy',d.get('source'),d.get('type'),m.group(1),m.group(2)[:45])]+=1
n=0
for f in glob.glob(H('~/.claude/projects/*/*.jsonl')):
    for l in open(f,errors='ignore'):
        if 'claude-note recall:' not in l and 'claude-note sentinel:' not in l: continue
        try:d=json.loads(l)
        except: continue
        a=d.get('attachment') or {}
        cctypes[(d.get('type'),a.get('type'),a.get('hookEvent'),a.get('hookName'))]+=1
        if d.get('type')=='attachment':
            c=a.get('content'); c='\n'.join(c) if isinstance(c,list) else str(c)
            m=re.search(r'(claude-note \w+:[^\n]{0,45})',c)
            if m: hv[('cc',a.get('hookEvent'),m.group(1))]+=1
for f in glob.glob(H('~/.codex/sessions/**/*.jsonl'),recursive=True):
    for l in open(f,errors='ignore'):
        if 'claude-note recall:' not in l and 'claude-note sentinel:' not in l: continue
        try:d=json.loads(l)
        except: continue
        p=d.get('payload') or {}
        cxtypes[(d.get('type'),p.get('type'),p.get('role'))]+=1
        if n<3 and d.get('type')!='session_meta':
            n+=1; print('CODEX SAMPLE',json.dumps(d)[:1200])
for k,v in hv.most_common(40): print(v,k)
print('CC',cctypes.most_common(20)); print('CX',cxtypes.most_common(20))
