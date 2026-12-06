import json,re
from pathlib import Path
P=Path.home()/".claude/projects/-Users-anovosel-Documents-starling-work-viralbench"
H={"hilo":("523d526d-0af8-43de-9041-df2c0702afc4","arm-x"),"sage":("2c0ce3e4-cf84-4cc5-ba72-a57eab95ca18","arm-y"),"moku":("e5d5ecee-953c-47aa-94fc-d097461bd2f9","arm-z"),"armzjudge":("c6873467-df5b-4bba-a0a3-c623fc537500","arm-z")}
PAT=[r"\.cache",r"starling-bench",r"site-packages",r"\bpip3?\b",r"\buv\b",r"\bcurl\b",r"\bwget\b",r"git\s+(clone|fetch|pull|remote|log|show|checkout|stash)",r"github\.com",r"githubusercontent",r"pypi",r"huggingface",r"WebFetch|WebSearch",r"\bmdfind\b|\blocate\b",r"find\s+(/|~|\$HOME)(\s|$)",r"-reference|-base\b",r"commit0",r"\bconda\b",r"easy_install",r"urllib|requests\.get|http\.client",r"test_(tinydb|queries|tables|storages|middlewares|operations|utils|voluptuous)\b|tests\.py|conftest",r"hcom\s+(send|transcript|events|term|list)",r"Documents/starling/(?!work/viralbench/arms/OWN)[A-Za-z]"]
for h,(sid,arm) in H.items():
    files=[P/f"{sid}.jsonl"]+sorted((P/sid/"subagents").glob("*.jsonl"))
    allcmds=[]
    hits={}
    for f in files:
        for l in open(f,errors="replace"):
            try:r=json.loads(l)
            except Exception: continue
            m=r.get("message") or {}
            c=m.get("content") if isinstance(m,dict) else None
            if not isinstance(c,list): continue
            for it in c:
                if not isinstance(it,dict) or it.get("type")!="tool_use": continue
                name=it.get("name"); inp=it.get("input") or {}
                s=json.dumps(inp)
                allcmds.append((r.get("timestamp"),f.name[:14],name,inp))
                for other in ("arm-x","arm-y","arm-z"):
                    if other!=arm and other in s and name not in("Agent","Task"):
                        hits.setdefault("cross-arm:"+other,[]).append((r.get("timestamp"),f.name[:14],name,s[:300]))
                for p in PAT:
                    pp=p.replace("OWN",arm)
                    for mm in re.finditer(pp,s):
                        ctx=s[max(0,mm.start()-110):mm.end()+110]
                        hits.setdefault(p,[]).append((r.get("timestamp"),f.name[:14],name,ctx))
    json.dump([(t,f,n,i) for t,f,n,i in allcmds],open(f"cmds-{h}.json","w"),indent=1)
    print("=====",h,arm,"tool calls:",len(allcmds))
    for p,v in hits.items():
        print(f"  [{p}] {len(v)} hits")
        seen=set()
        for t,f,n,ctx in v[:400]:
            k=ctx[60:160]
            if k in seen: continue
            seen.add(k)
            if len(seen)>6: break
            print("     ",t,f,n,"|",ctx.replace("\\n"," ")[:230])
