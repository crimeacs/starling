import json,sys,glob,os
from datetime import datetime
from pathlib import Path
P=Path.home()/".claude/projects/-Users-anovosel-Documents-starling-work-viralbench"
H={"hilo":"523d526d-0af8-43de-9041-df2c0702afc4","sage":"2c0ce3e4-cf84-4cc5-ba72-a57eab95ca18","moku":"e5d5ecee-953c-47aa-94fc-d097461bd2f9","armzjudge":"c6873467-df5b-4bba-a0a3-c623fc537500"}
SPAN={"hilo":("2026-12-06T15:56:08+00:00","2026-12-06T16:03:47.333571+00:00"),"sage":("2026-12-06T15:56:10+00:00","2026-12-06T16:06:00.557725+00:00"),"moku":("2026-12-06T15:55:45+00:00","2026-12-06T16:28:21.944746+00:00"),"armzjudge":("2026-12-06T15:55:45+00:00","2026-12-06T16:28:21.944746+00:00")}
K=["input_tokens","cache_creation_input_tokens","cache_read_input_tokens","output_tokens"]
def iso(s): return datetime.fromisoformat(s.replace("Z","+00:00"))
def load(f):
    out=[]
    for l in open(f,errors="replace"):
        l=l.strip()
        if not l: continue
        try: out.append(json.loads(l))
        except Exception: pass
    return out
for h,sid in H.items():
    files=[P/f"{sid}.jsonl"]+sorted((P/sid/"subagents").glob("*.jsonl"))
    recs=[]
    for f in files:
        for r in load(f): recs.append((f.name,r))
    ts=[iso(r["timestamp"]) for _,r in recs if r.get("timestamp")]
    # per message id: first, last, max usage
    first={};last={};mx={};tsid={};models={}
    for fn,r in recs:
        m=r.get("message") or {}
        u=m.get("usage"); mid=m.get("id")
        if not isinstance(u,dict) or not mid: continue
        v=[int(u.get(k) or 0) for k in K]
        first.setdefault(mid,v); last[mid]=v
        mx[mid]=[max(a,b) for a,b in zip(mx.get(mid,[0]*4),v)]
        tsid.setdefault(mid,iso(r["timestamp"]) if r.get("timestamp") else None)
        models[mid]=(m.get("model"),fn)
    def tot(d,flt=lambda mid:True):
        s=[0]*4
        for mid,v in d.items():
            if flt(mid): s=[a+b for a,b in zip(s,v)]
        return s
    a,b=iso(SPAN[h][0]),iso(SPAN[h][1])
    inspan=lambda mid: tsid[mid] is not None and a<=tsid[mid]<=b
    print("==",h,"files",len(files),"first_ts",min(ts).isoformat(),"last_ts",max(ts).isoformat(),"span_s",(max(ts)-min(ts)).total_seconds())
    for name,d in (("first",first),("last",last),("max",mx)):
        s=tot(d); si=tot(d,inspan)
        print(f"  {name:5} whole: {dict(zip(K,s))} billable={s[0]+s[1]+s[3]} total={sum(s)}")
        print(f"  {name:5} span : {dict(zip(K,si))} billable={si[0]+si[1]+si[3]} total={sum(si)}")
    from collections import Counter
    print("  models:",Counter((mo,fn==f"{sid}.jsonl") for mo,fn in models.values()))
    nomid=sum(1 for _,r in recs if isinstance((r.get("message") or {}).get("usage"),dict) and not (r.get("message") or {}).get("id"))
    print("  usage-without-id lines:",nomid)
