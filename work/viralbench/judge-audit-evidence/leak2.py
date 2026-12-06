import json,re
from pathlib import Path
P=Path.home()/".claude/projects/-Users-anovosel-Documents-starling-work-viralbench"
H={"hilo":("523d526d-0af8-43de-9041-df2c0702afc4","arm-x"),"sage":("2c0ce3e4-cf84-4cc5-ba72-a57eab95ca18","arm-y"),"moku":("e5d5ecee-953c-47aa-94fc-d097461bd2f9","arm-z"),"armzjudge":("c6873467-df5b-4bba-a0a3-c623fc537500","arm-z")}
PAT=[r"site-packages/(voluptuous|tinydb)",r"starling-bench",r"(voluptuous|tinydb)-(reference|base)",r"test_humanize_error|test_fragment|test_regex|test_query_cache|test_lru_cache|test_caching|test_in_schema|test_remove\b|test_exact_sequence|test_number_validation|test_schema_extend",r"alecthomas|msiemens",r"Successfully installed|Requirement already satisfied|Collecting "]
def text_of(c):
    if isinstance(c,str): return c
    if isinstance(c,list):
        return "\n".join(text_of(x.get("text") or x.get("content") or "") if isinstance(x,dict) else str(x) for x in c)
    return ""
for h,(sid,arm) in H.items():
    files=[P/f"{sid}.jsonl"]+sorted((P/sid/"subagents").glob("*.jsonl"))
    print("=====",h)
    for f in files:
        for l in open(f,errors="replace"):
            try:r=json.loads(l)
            except Exception: continue
            m=r.get("message") or {}
            c=m.get("content") if isinstance(m,dict) else None
            if not isinstance(c,list): continue
            for it in c:
                if not isinstance(it,dict) or it.get("type")!="tool_result": continue
                s=text_of(it.get("content"))
                for other in ("arm-x","arm-y","arm-z"):
                    if other!=arm and ("arms/"+other) in s:
                        i=s.find("arms/"+other); print("  RESULT cross-arm",other,r.get("timestamp"),f.name[:14],"|",s[max(0,i-100):i+120].replace("\n"," "))
                for p in PAT:
                    mm=re.search(p,s)
                    if mm: print("  RESULT",p[:40],r.get("timestamp"),f.name[:14],"|",s[max(0,mm.start()-120):mm.end()+160].replace("\n"," "))
