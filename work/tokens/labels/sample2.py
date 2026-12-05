import json, glob, os, random, re, sys
S='/private/tmp/claude-503/s/826210485450/scratchpad'
ME='63bd28d2-dd37-4890-b001-8dc83ee787f4'
rows=[json.loads(l) for l in open(S+'/blind.jsonl')]
old=[json.loads(l) for l in open('/Users/anovosel/Documents/starling/work/tokens/labels/hand-labels.jsonl')]
old_ids={o['turnId'].split(':')[-1] for o in old if o['harness']=='claude'}
old_ts={o['ts'][:19] for o in old}
pool=[r for r in rows if r['sessionId']!=ME and r['turnId'].split(':')[-1] not in old_ids and r['ts'][:19] not in old_ts and r.get('tools') is not None]
def short(x,n=700):
    s=x if isinstance(x,str) else json.dumps(x); return ' '.join(s.split())[:n]
cfiles=glob.glob(os.path.expanduser('~/.claude/projects/*/*.jsonl'))+glob.glob(os.path.expanduser('~/.claude/projects/*/*/subagents/*.jsonl'))
xfiles=glob.glob(os.path.expanduser('~/.codex/sessions/2026/12/*/*.jsonl'))
def claude_summary(r):
    sid=r['sessionId'].split('/')[0]; mid=r['turnId'].split(':')[-1]
    agent=r['sessionId'].split('/')[1] if '/' in r['sessionId'] else None
    fs=[f for f in cfiles if (agent and f.endswith(f'agent-{agent}.jsonl') and sid in f) or (not agent and f.endswith(sid+'.jsonl'))]
    parts=[]
    for f in fs:
        for line in open(f,errors='ignore'):
            if mid not in line: continue
            d=json.loads(line); m=d.get('message') or {}
            if m.get('id')!=mid: continue
            for c in m.get('content') or []:
                if c.get('type')=='tool_use': parts.append(f"TOOL {c['name']}: {short(c.get('input'))}")
                elif c.get('type')=='text' and c['text'].strip(): parts.append('TEXT: '+short(c['text']))
                elif c.get('type')=='thinking': parts.append('THINKING')
    return ' | '.join(parts)
def codex_summary(r):
    sid=r['sessionId']; rid=r['turnId'].split(':')[-1]
    f=next((f for f in xfiles if sid in os.path.basename(f)),None)
    if not f: return ''
    parts=[]
    for line in open(f,errors='ignore'):
        d=json.loads(line); p=d.get('payload') or {}
        if d.get('type')=='token_usage_record' or p.get('type')=='token_usage_record':
            if rid in line: return ' | '.join(parts)
            parts=[]; continue
        if d.get('type')=='response_item':
            if p.get('type') in ('function_call','custom_tool_call','local_shell_call'):
                parts.append(f"TOOL {p.get('name','shell')}: {short(p.get('arguments') or p.get('input') or p.get('action'))}")
            elif p.get('type')=='message' and p.get('role')=='assistant':
                t=' '.join(c.get('text','') for c in p.get('content',[]) if isinstance(c,dict))
                if t.strip(): parts.append('TEXT: '+short(t))
            elif p.get('type')=='reasoning': parts.append('REASONING')
        if d.get('type')=='compacted' or p.get('type')=='context_compacted': parts.append('COMPACTION')
    return ''
random.seed(20261205)
cl=[r for r in pool if r['harness']=='claude']; cx=[r for r in pool if r['harness']=='codex']
out=[]
for group,n,fn in ((cl,24,claude_summary),(cx,16,codex_summary)):
    random.shuffle(group); k=0
    for r in group:
        s=fn(r)
        if not s: continue
        out.append({'turnId':r['turnId'],'harness':r['harness'],'agent':r['agent'],'child':r['child'],'ts':r['ts'],'tokens':r['tokens'],'summary':re.sub(r'gAAAA\S+','<encrypted>',s)[:900]})
        k+=1
        if k==n: break
random.shuffle(out)
for i,o in enumerate(out): o['i']=i
json.dump(out,open(S+'/sample2.json','w'),indent=1)
print(len(pool), len(out))
