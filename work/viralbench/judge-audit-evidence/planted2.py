# Round 2 COUNTERFACTUAL: plant one wrong number at a time (a) in a copy of the committed JSON, with my own
# independent re-score + own token parser + hcom-event spans as ground truth, and (b) in a copy of results.md.
import json, sys, copy, importlib.util
ROOT="/Users/anovosel/Documents/starling"
sys.dont_write_bytecode=True
spec=importlib.util.spec_from_file_location("vs",ROOT+"/bench/verify_stage1.py"); vs=importlib.util.module_from_spec(spec); spec.loader.exec_module(vs)
doc=json.load(open(ROOT+"/docs/benchmark-stage1-results.json")); md=open(ROOT+"/docs/benchmark-results.md").read()
# independent truth (not the committed JSON): re-score outputs from round 1, tok.py totals, hcom event spans
TOK={"arm-x":(172642,1972764),"arm-y":(437811,4318660),"arm-z":(671787,11252373)}
SPAN={"arm-x":458.8,"arm-y":591.3,"arm-z":1955.4}; SUB={"arm-x":0,"arm-y":2,"arm-z":0}
truth={"arms":{}}
for arm in TOK:
    p=t=0; libs={}
    for lib in ("voluptuous","tinydb"):
        r=json.load(open(f"rescore/{arm}-{lib}.json")); libs[lib]=r; p+=r["passed"]; t+=r["reference_passing_cases"]
    truth["arms"][arm]={"combinedPassed":p,"combinedTotal":t,"combinedScore":round(p/t,4),"libraries":libs,"totalSubagentCalls":SUB[arm],
        "billableEquivalentTokens":TOK[arm][0],"totalTokensIncludingCache":TOK[arm][1],"activeTaskWallClockSeconds":SPAN[arm],"leaks":[]}
def run(label, mutate=None, mdmut=None, expect_caught=True):
    c=copy.deepcopy(doc); m=md
    if mutate: mutate(c)
    if mdmut:
        m2=mdmut(m); assert m2!=m, "md mutation did not apply: "+label; m=m2
    try:
        vs.verify_report_integrity(c, truth, m); r="NOT CAUGHT"
    except AssertionError as e: r="CAUGHT    "
    print(f"{r}  {label}")
print("== A. committed JSON + results.md unmodified, against my independent truth")
run("0. unmodified (must pass)")
print("== B. one planted number in a copy of the JSON")
A=lambda arm: (lambda c: c["arms"][arm])
run("1. arm-x combinedPassed 347->348", lambda c: c["arms"]["arm-x"].__setitem__("combinedPassed",348))
run("2. arm-x voluptuous.passed 146->147", lambda c: c["arms"]["arm-x"]["libraries"]["voluptuous"].__setitem__("passed",147))
run("3. arm-z tinydb.reference_passing_cases 201->200", lambda c: c["arms"]["arm-z"]["libraries"]["tinydb"].__setitem__("reference_passing_cases",200))
run("4. arm-x combinedScore 0.9943->1.0", lambda c: c["arms"]["arm-x"].__setitem__("combinedScore",1.0))
run("5. arm-z billable 671787->371787", lambda c: c["arms"]["arm-z"].__setitem__("billableEquivalentTokens",371787))
run("6. arm-z total 11252373->7534884", lambda c: c["arms"]["arm-z"].__setitem__("totalTokensIncludingCache",7534884))
run("7. arm-y wall 591.3->590.6", lambda c: c["arms"]["arm-y"].__setitem__("activeTaskWallClockSeconds",590.6))
run("8. arm-y subagents 2->1", lambda c: c["arms"]["arm-y"].__setitem__("totalSubagentCalls",1))
run("9. arm-x leak planted", lambda c: c["arms"]["arm-x"].__setitem__("leaks",["x.jsonl:Bash:.cache/starling-bench"]))
run("10. moku transcript usage.output_tokens 84901->4901 (per-handle detail)", lambda c: c["arms"]["arm-z"]["transcripts"][0]["usage"].__setitem__("output_tokens",4901))
print("== C. one planted number in a copy of results.md (JSON untouched)")
R=lambda a,b,n=1: (lambda m: m.replace(a,b,n))
run("11. z total tokens 11,252,373 -> 7,534,884", mdmut=R("11,252,373","7,534,884"))
run("12. x billable 172,642 -> 172,643", mdmut=R("172,642","172,643"))
run("13. x combined 347 / 349 -> 348 / 349", mdmut=R("347 / 349","348 / 349"))
run("14. y wall 591.3s -> 590.0s", mdmut=R("591.3s","590.0s"))
run("15. x voluptuous table cell 146 / 148 -> 148 / 148 (first occurrence = table)", mdmut=R("`146 / 148` (`98.65%`)","`148 / 148` (`100.0%`)"))
run("16. z tinydb table cell 201 / 201 -> 200 / 201 (row z only)", mdmut=lambda m: m.replace("`201 / 201` (`100.0%`) | **`349 / 349` (`100.0%`)** | `671,787`","`200 / 201` (`99.5%`) | **`349 / 349` (`100.0%`)** | `671,787`"))
run("17. y total-token ratio 2.2x -> 1.7x", mdmut=R("`4,318,660` (`2.2×`)","`4,318,660` (`1.7×`)"))
run("18. z wall ratio 4.3x -> 4.2x", mdmut=R("`1,955.4s`, `4.3×`","`1,955.4s`, `4.2×`"))
run("19. y minutes 9.9 min -> 9.8 min", mdmut=R("`9.9 min`","`9.8 min`"))
run("20. x percentage 99.43% -> 99.71% (first occurrence)", mdmut=R("`99.43%`","`99.71%`"))
run("21. missed-test names test_key1 -> test_humanize_error", mdmut=R("`test_key1` and `test_key2`","`test_humanize_error`"))
run("22. probe table: upstream total 1 / 5 -> 5 / 5", mdmut=R("| **`1 / 5` (`20%`)** | **`1 / 5` (`20%`)** | **`1 / 5` (`20%`)** | **`5 / 5`","| **`5 / 5` (`100%`)** | **`1 / 5` (`20%`)** | **`1 / 5` (`20%`)** | **`5 / 5`"))
print("== D. how main() verifies a fresh report")
c=copy.deepcopy(doc); c["arms"]["arm-x"]["combinedPassed"]=348
try: vs.verify_report_integrity(c,c); print("NOT CAUGHT  23. verify_report_integrity(report, report) with a planted 348 (still how main() calls it, no md)")
except AssertionError: print("CAUGHT 23")
