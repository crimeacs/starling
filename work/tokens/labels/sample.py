import json, glob, os, random
random.seed(7)
ME = '63bd28d2-dd37-4890-b001-8dc83ee787f4'
def short(x, n=700):
    s = x if isinstance(x, str) else json.dumps(x)
    return ' '.join(s.split())[:n]
claude = []
for f in glob.glob(os.path.expanduser('~/.claude/projects/-Users-anovosel-Documents-starling*/*.jsonl')):
    if ME in f: continue
    for line in open(f, errors='ignore'):
        try: d = json.loads(line)
        except Exception: continue
        m = d.get('message') or {}
        if d.get('type') != 'assistant' or not m.get('usage') or not isinstance(m.get('content'), list): continue
        parts = []
        for c in m['content']:
            if c.get('type') == 'tool_use': parts.append(f"TOOL {c['name']}: {short(c.get('input'))}")
            elif c.get('type') == 'text' and c['text'].strip(): parts.append('TEXT: ' + short(c['text']))
        if not parts: continue
        u = m['usage']; tok = sum(u.get(k, 0) or 0 for k in ('input_tokens', 'output_tokens', 'cache_creation_input_tokens'))
        claude.append({'turnId': f"claude:{os.path.basename(f)[:8]}:{m.get('id')}", 'harness': 'claude', 'ts': d.get('timestamp'), 'tokens': tok, 'summary': ' | '.join(parts)})
# de-dup message ids (streamed chunks share an id): keep the first with content
# Claude Code writes one line per content block; blocks of one API response share a message id: merge them
byid={}; cl=[]
for t in claude:
    if t['turnId'] in byid: byid[t['turnId']]['summary'] += ' | ' + t['summary']; continue
    byid[t['turnId']]=t; cl.append(t)
codex = []
for f in glob.glob(os.path.expanduser('~/.codex/sessions/2026/12/*/*.jsonl')):
    lines=[json.loads(l) for l in open(f, errors='ignore') if l.strip()]
    meta = next((l for l in lines if l.get('type')=='session_meta'), {})
    if 'starling' not in json.dumps(meta.get('payload',{}).get('cwd','')): continue
    parts=[]; n=0
    for d in lines:
        p = d.get('payload') or {}
        if d.get('type')=='response_item' and p.get('type') in ('function_call','custom_tool_call','local_shell_call'):
            parts.append(f"TOOL {p.get('name','shell')}: {short(p.get('arguments') or p.get('input') or p.get('action'))}")
        elif d.get('type')=='response_item' and p.get('type')=='message' and p.get('role')=='assistant':
            txt=' '.join(c.get('text','') for c in p.get('content',[]) if isinstance(c,dict))
            if txt.strip(): parts.append('TEXT: '+short(txt))
        elif p.get('type')=='token_count':
            info=(p.get('info') or {}).get('last_token_usage') or {}
            if parts:
                codex.append({'turnId': f"codex:{os.path.basename(f)[-41:-6]}:{d.get('ordinal', n)}", 'harness':'codex','ts':d.get('timestamp'),'tokens':info.get('total_tokens'),'summary':' | '.join(parts)[:900]})
            parts=[]; n+=1
s = random.sample(cl, 24) + random.sample(codex, 16)
random.shuffle(s)
json.dump(s, open('/private/tmp/claude-503/s/826210485450/scratchpad/sample.json','w'), indent=1)
print(len(cl), len(codex))
for i,t in enumerate(s): print(f"[{i:02}] {t['harness']} {t['tokens']}: {t['summary'][:400]}")
