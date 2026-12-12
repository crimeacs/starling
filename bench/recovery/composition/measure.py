"""Score private first-pass sources. Writes only hashes, failure indices and timeout flags."""
import gzip
import hashlib
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
BENCH = HERE.parent
sys.path.insert(0, str(BENCH))
from grade import PHASES, expand, pinned, run_worker


def measure(task, source, control=False):
    try:
        failed = run_worker(task, source)
    except (ValueError, subprocess.TimeoutExpired) as exc:
        if control or (isinstance(exc, ValueError) and str(exc) != "sandboxed grading failed (exit -9)"):
            raise
        return {"error": "wall" if isinstance(exc, subprocess.TimeoutExpired) else "killed"}
    checks = expand(task, failed)
    return {"failed": [i for i, c in enumerate(checks) if not c["passed"]]}


def replay(data, run):
    original = json.loads(subprocess.check_output(["node", BENCH / "score.mjs", run]))
    if original != json.loads((BENCH / "results.json").read_text()):
        raise ValueError("First-pass receipts differ from the published trial")
    tasks = {int(t["task_id"].split("/")[1]): t for t in map(
        json.loads, gzip.decompress(pinned(data, "plus.gz")).splitlines())}
    cohort = json.loads((BENCH / "cohort.json").read_text())
    packet = json.loads((run / "packet.json").read_text())
    rows = []
    for row, item, record in zip(cohort, packet, original["tasks"], strict=True):
        task = tasks[row["id"]]
        visible = dict(task, plus_input=task["plus_input"][::4][:192])
        sources = {"baseline": item["code"].encode()}
        for arm in ("fresh", "switch", "continue"):
            sources[arm] = (run / arm / f"{row['id']}.py").read_bytes()
        results = {}
        for arm, source in sources.items():
            sha = hashlib.sha256(source).hexdigest()
            if sha != record[arm]["sha256"]:
                raise ValueError("Source hash mismatch")
            if sha in results:
                continue
            results[sha] = {
                "visible": measure(visible, source, arm == "baseline"),
                "full": measure(task, source, arm == "baseline"),
            }
        for split, tests in (("visible", visible), ("full", task)):
            control = measure(tests, (task["prompt"] + task["canonical_solution"]).encode(), True)
            if control["failed"]:
                raise ValueError("Failing reference control")
            base = row["failed_base"]
            extra = row["failed_extra"]
            if split == "visible":
                extra = [i // 4 for i in extra if i % 4 == 0 and i // 4 < 192]
            expected = base + [row["base_tests"] + i for i in extra]
            if results[row["sha256"]][split]["failed"] != expected:
                raise ValueError("Baseline failures changed")
        del results[row["sha256"]]  # Derive starters directly from the frozen cohort.
        rows.append({"id": row["id"], "scores": results})
    return rows


if __name__ == "__main__":
    rows = replay(*map(Path, sys.argv[1:]))
    print(json.dumps(rows, separators=(",", ":")))
