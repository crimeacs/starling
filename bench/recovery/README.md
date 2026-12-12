# Which repairs benefit from switching models?

**Fresh Codex solved the most problems on the first pass. Claude returned both batches fastest.** The largest observed gain came from sending just the four remaining failures back for a focused repair. The [recovery command](../../docs/recovery.md) solved them with Codex alone and also recovered from a Claude regression by switching to Codex.

Later experiments examined [combining two saved repairs](live/README.md) and [the cost of relying on incomplete tests](composition/README.md).

## First pass on 50 archived failures

Each arm received the same two blocks of 25 Python programs, public specifications and repair instructions. All 50 original submissions failed at least one check. We reproduced 12,237 failures across 36,893 named checks. All reference controls passed. The [frozen protocol](PROTOCOL.md) set full solves as the primary outcome.

| Repair arm | Solved | Improved | Stalled | Regressed | Ungradable | Batch seconds | Output tokens | USD per solve |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Resume Codex diagnosis | 45 | 1 | 1 | 2 | 1 | 154.5 | 10,618 | unknown |
| Fresh Codex | 46 | 1 | 1 | 2 | 0 | 232.8 | 11,337 | unknown |
| Switch to Claude | 44 | 0 | 1 | 4 | 1 | 109.9 | 10,802 | 0.0203 |

- **Overlap matters.** All three solved the same 43 problems. Both Codex arms also solved 122 and 124. Only fresh Codex solved 39. Only Claude solved 116. All missed 91, 99 and 141. The 47 unique solves across the arms are an upper bound from hindsight.
- **Speed and accuracy differ.** Claude used 53% less batch time than fresh Codex and solved two fewer problems. The two Codex arms each lost 16 previously passing checks. Claude lost 171. Of those, 150 came from task 122, where counting characters treated a minus sign as a digit. Both Claude and resumed Codex exceeded the sandbox CPU limit on 39, which counted as unsolved. A separate repeat under load also timed out on Claude's 109. The original and the final frozen run both graded 109 successfully.
- **Costs are partial.** The Claude CLI reported $0.8913 in total for the repair calls. Codex supplied usage without a dollar price. No cost comparison follows from this. The two read-only Codex diagnoses took a further 70.6 seconds and 3,204 output tokens. The table sums each arm's two response times, excluding the diagnoses, verification and idle time. The per-solve durations in [results.json](results.json) are amortized batch throughput.

These are [archived ChatGPT submissions](https://github.com/evalplus/evalplus/releases/tag/v0.1.0) graded on [HumanEval+ v0.1.10](https://github.com/evalplus/humanevalplus_release/releases/tag/v0.1.10). Twenty-one passed every base case and failed extras. The other 29 passed some base cases. We used GPT-6.2 Sol high to diagnose each block. Only the continued arm resumed that live session. The other arms used fresh Sol high and Opus 5.5 high sessions via Starling's worker adapter. No one resumed the historical author's session. This compares three fixed assignments, with no automatic switching within the first pass.

On the 21 programs that already passed the base cases, both Codex arms solved 19 and Claude solved 17. On the other 29, fresh Codex and Claude each solved 27, and resumed Codex solved 26. These small subsets provide little support for routing by difficulty alone.

The scorer checks the frozen input hashes, session continuity, different fresh sessions, prompts, response bytes, submitted files, baseline cases and graded source hashes. The two batches per arm are correlated. This is a small exploratory trial on a shared machine, with public exercises, unequal context and compute, and possible familiarity with the answers. Scores use the pinned reference functions and exact Python equality. They do not establish a general ranking or an official leaderboard result.

## Separate live recovery on the four unsolved fresh Codex files

The follow-up started from **all** graded failures of fresh Codex, IDs 91, 141, 99 and 116. The starting set passed 3,456/3,477 checks. A single recovery plan named the four files, public specifications and failing check IDs. Workers received no test arguments or expected answers from the verifier. This follow-up used extra time and failure feedback after the primary comparison. No first-pass score was changed.

| First worker | First proposal | Automatic handoff | Final | Seconds to verified |
|---|---|---|---:|---:|
| Codex | Gained 21, lost 0 | None needed | 3,477/3,477 | 50.5 |
| Claude | Gained 21, lost 1 | Rejected the patch and gave Codex the retained files | 3,477/3,477 | 81.6 |

The rejected Claude revision broke a previously passing case on 91. The next worker started from the original hash, fixed all 21 cases and lost none. Each final set of 46 unchanged programs plus its four repairs passed a separate full replay of all 36,893 checks. These are two distinct 50/50 follow-up results. [Inspect both receipts](followup-results.json).

**Check the oracle before trusting a perfect score.** Task 141 specifies an ASCII initial letter but the reference accepts accented letters. The reference for 99 loses precision on large decimal inputs. The negative example for 116 contradicts the reference ordering, and 91 handles a standalone “I” differently from “I” followed by a space. A worker can match these quirks while departing from the written requirements. An operator should resolve such conflicts in the checks before using the result.

## Reproduce locally

The grader requires macOS, sandbox-exec and the python.org Python 3.11 framework. It uses a read-restricted child with no network or file writes, a two-second CPU limit and a 2.8-second wall limit per task. Only use it for this corpus. It runs the candidate and reference in the same child and is unsuitable for hostile submissions. Use a clean environment with logged-in Codex and Claude CLIs. The model loops below consume quota. Keep the same Codex home for diagnosis and continuation. Use a new run directory for each experiment.

```sh
set -eu
bench=bench/recovery
data=runtime/recovery-data
run=runtime/replay
mkdir -p "$data"
curl -fL https://github.com/evalplus/evalplus/releases/download/v0.1.0/chatgpt_temp_0.8.zip -o "$data/alt.zip"
curl -fL https://github.com/evalplus/humanevalplus_release/releases/download/v0.1.10/HumanEvalPlus.jsonl.gz -o "$data/plus.gz"
python3 -B "$bench/prepare.py" "$data" "$run"
shasum -a 256 "$bench/PROTOCOL.md" "$bench/cohort.json" "$bench/trial.mjs" "$bench/prepare.py" "$bench/grade.py" "$run/packet.json" > "$run/freeze.sha256"
python3 -B "$bench/grade.py" "$data" "$run" baseline
for arm in triage continue fresh switch
do
  for block in 0 1
  do
    node "$bench/trial.mjs" "$run" "$arm" "$block"
  done
done
for arm in continue fresh switch
do
  python3 -B "$bench/grade.py" "$data" "$run" "$arm"
done
node "$bench/score.mjs" "$run" > "$run/results.json"
```

The current Codex adapter also disables user configuration, rules, hooks and the shell tool, and rejects tool events. These restrictions were added after the original first-pass calls, which used an isolated Codex home. The first pass froze the files listed in the command, including the grader. A subsequent style change to the grader was reverted to the frozen bytes before the final uniform replay.

To try the follow-up on a new run, prepare the remaining failures and inspect the plan. The general recovery limits apply, including 32 files and 10,000 checks. For the alternate order, change only `first` from `codex` to `claude` and rerun on the unchanged inputs. The program never writes back to them.

```sh
python3 -B "$bench/followup.py" "$data" "$run"
./starling recover "$run/followup/plan.json" --check
./starling recover "$run/followup/plan.json" --json
```

Run the local checks without any model calls.

```sh
node --test bench/recovery/score.test.mjs bridge/recovery-policy.test.mjs validation/recovery.test.mjs
python3 -B bench/recovery/grade.test.py
```

## Separate repository benchmark

[verified50.json](verified50.json) freezes 50 applied but unresolved GPT-5.2-Codex patches from a [pinned SWE-bench Verified experiment](https://github.com/SWE-bench/experiments/blob/a3e196eff25666f7fe6364918d2553420ec77520/evaluation/verified/20260219_mini-v2.0.0_gpt-5-2-codex/metadata.yaml). They span seven repositories, 109 failed target checks and 42 regressions. Each entry links its public trajectory, report and patch. Selection uses a fixed hash order over eligible issues.

Run `python3 -B bench/recovery/verified50.py --check` to recheck the public metadata and patch hashes online. This cohort has no new repair scores. Replaying it requires pinned project environments and the official per-issue tests. Historical trajectories provide context, without access to the original live sessions. Keep this cohort separate from the exercise trial.
