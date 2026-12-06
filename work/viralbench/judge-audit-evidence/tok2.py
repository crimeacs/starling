import json
from pathlib import Path
from collections import Counter
P=Path.home()/".claude/projects/-Users-anovosel-Documents-starling-work-viralbench"
H={"hilo":"523d526d-0af8-43de-9041-df2c0702afc4","sage":"2c0ce3e4-cf84-4cc5-ba72-a57eab95ca18","moku":"e5d5ecee-953c-47aa-94fc-d097461bd2f9","armzjudge":"c6873467-df5b-4bba-a0a3-c623fc537500"}
K=["input_tokens","cache_creation_input_tokens","cache_read_input_tokens","output_tokens"]
for h,sid in H.items():
    files=[P/f"{sid}.jsonl"]+sorted((P/sid/"subagents").glob("*.jsonl"))
    for f in files:
        n=0;types=Counter();ids=set();nodedupe=[0]*4;asst=0;tools=Counter()
        for l in open(f,errors="replace"):
            try:r=json.loads(l)
            except Exception: continue
            n+=1;types[r.get("type")]+=1
            m=r.get("message") or {}
            if isinstance(m,dict):
                u=m.get("usage")
                if isinstance(u,dict):
                    asst+=1; ids.add(m.get("id"))
                    nodedupe=[a+int(u.get(k) or 0) for a,k in zip(nodedupe,K)]
                c=m.get("content")
                if isinstance(c,list):
                    for it in c:
                        if isinstance(it,dict) and it.get("type")=="tool_use": tools[it.get("name")]+=1
        print(h,f.name[:40],"lines",n,"bytes",f.stat().st_size,dict(types),"usage_lines",asst,"ids",len(ids),"nodedupe_total",sum(nodedupe),"nodedupe_billable",nodedupe[0]+nodedupe[1]+nodedupe[3])
        print("   tools",dict(tools))
