# COUNTERFACTUAL: plant one wrong number at a time in a COPY of docs/benchmark-stage1-results.json and see
# whether bench/verify_stage1.py::verify_report_integrity rejects it. Ground truth = my own independent re-score.
import json, sys, copy, importlib.util
ROOT="/Users/anovosel/Documents/starling"
spec=importlib.util.spec_from_file_location("vs",ROOT+"/bench/verify_stage1.py"); vs=importlib.util.module_from_spec(spec); sys.dont_write_bytecode=True; spec.loader.exec_module(vs)
doc=json.load(open(ROOT+"/docs/benchmark-stage1-results.json"))
# independent truth from my re-score outputs
truth={"arms":{}}
for arm in ("arm-x","arm-y","arm-z"):
    p=t=0; libs={}
    for lib in ("voluptuous","tinydb"):
        r=json.load(open(f"rescore/{arm}-{lib}.json")); libs[lib]=r; p+=r["passed"]; t+=r["reference_passing_cases"]
    truth["arms"][arm]={"combinedPassed":p,"combinedTotal":t,"libraries":libs}
print("independent truth:",{a:(v["combinedPassed"],v["combinedTotal"]) for a,v in truth["arms"].items()})
def run(label, mutate):
    c=copy.deepcopy(doc); mutate(c)
    try:
        vs.verify_report_integrity(c, truth); print(f"NOT CAUGHT  {label}")
    except AssertionError as e:
        print(f"CAUGHT      {label}  -> {e}")
    except Exception as e:
        print(f"ERROR       {label}  -> {type(e).__name__}: {e}")
run("0. unmodified copy (must pass)", lambda c: None)
run("1. arm-x combinedPassed 347 -> 348", lambda c: c["arms"]["arm-x"].__setitem__("combinedPassed",348))
run("2. arm-z combinedPassed 349 -> 348", lambda c: c["arms"]["arm-z"].__setitem__("combinedPassed",348))
run("3. arm-x libraries.voluptuous.passed 146 -> 147 (combined untouched)", lambda c: c["arms"]["arm-x"]["libraries"]["voluptuous"].__setitem__("passed",147))
run("4. arm-x combinedScore 0.9943 -> 1.0", lambda c: c["arms"]["arm-x"].__setitem__("combinedScore",1.0))
run("5. arm-z billableEquivalentTokens 671787 -> 371787", lambda c: c["arms"]["arm-z"].__setitem__("billableEquivalentTokens",371787))
run("6. arm-z totalTokensIncludingCache 11252373 -> 7534884 (the value printed in the .md)", lambda c: c["arms"]["arm-z"].__setitem__("totalTokensIncludingCache",7534884))
run("7. arm-y totalSubagentCalls 2 -> 1", lambda c: c["arms"]["arm-y"].__setitem__("totalSubagentCalls",1))
run("8. arm-x leaks planted", lambda c: c["arms"]["arm-x"].__setitem__("leaks",["x.jsonl:Bash:.cache/starling-bench"]))
run("9. arm-z combinedTotal 349 -> 350", lambda c: c["arms"]["arm-z"].__setitem__("combinedTotal",350))
# how the script itself calls it in main(): report compared with itself
c=copy.deepcopy(doc); c["arms"]["arm-x"]["combinedPassed"]=348
try: vs.verify_report_integrity(c,c); print("NOT CAUGHT  10. planted 348 when verified the way main() does it: verify_report_integrity(report, report)")
except AssertionError as e: print("CAUGHT 10",e)
print("activeTaskWallClockSeconds present in committed JSON:", all("activeTaskWallClockSeconds" in v for v in doc["arms"].values()))
