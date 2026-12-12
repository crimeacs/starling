# Did merging reduce travel distance in a fresh synthetic replication?

**The replication did not confirm a reduction in mean distance.** Merging saved an estimated 0.0170% versus sharing the best complete plan. The paired 95% interval ran from a 0.0020% increase to a 0.0355% saving. The two-sided bootstrap test gave p = 0.0791.

Merging won on more cases than it lost. The descriptive sign test gives p = 0.0059. That test counts directions and ignores the sizes of wins and losses. The prespecified decision concerns mean savings. The first test missed its threshold, so the comparison with filtered merging remains descriptive.

| Comparator | Mean distance saved by merging | Paired 95% interval | Wins / ties / losses | Comparator CPU |
|---|---:|---:|---:|---:|
| Share the best complete plan | +0.0170% | −0.0020% to +0.0355% | 71 / 8 / 41 | 98.40 s |
| Merge only from plans no worse than the incumbent | +0.0104% | −0.0160% to +0.0325% | 64 / 16 / 40 | 98.42 s |
| Share improvements sequentially | −0.0028% | −0.0385% to +0.0293% | 66 / 2 / 52 | 97.55 s |
| Single-session Codex policies, sequential | +0.0587% | +0.0178% to +0.1008% | 74 / 3 / 43 | 98.45 s |

Unrestricted merging used 98.41 CPU seconds. Positive percentages favor unrestricted merging. Each trial's saving is relative to its own comparator cost, averaged equally over seeds and cases. Raw distance totals weight longer trips more heavily and can give a different ordering. Both sequential comparisons are exploratory. The last comparison changes both search policy and coordination.

## What the experiment measures

We compared five ways to coordinate a fixed local search on 120 new synthetic capacitated vehicle-routing problems. Four use the same search policies. The fifth runs a different set of four policies designed in one Codex session. No language model runs inside the search. Unrestricted merging can use parts of a proposal whose total cost exceeds the current best. Filtered merging excludes those parts and keeps proposals tied with the current best eligible.

The [protocol](PROTOCOL.md) fixes the generator, all seeds, decision rule, sample size and scope. Every arm evaluates 384 proposals per trial, for 138,240 proposals per arm. The three seeds for each case stay together in the analysis. Results concern the stated distribution of 100- and 140-customer problems. The optimum on each instance is unknown. The experiment measures changes in actual travel distance. It does not establish a benefit from model diversity or a general advantage over sequential optimization.

## Audit the evidence offline

Use Python 3.11 or newer for the frozen analysis. Use Node 22.13 or newer for a separate implementation of the distance and feasibility checks. Both use only their standard libraries. Run these commands from this directory.

```sh
set -eu
shasum -a 256 -c freeze.sha256
shasum -a 256 -c evidence.sha256
python3 -B -m unittest test_study
python3 -B verify.py .
node audit.mjs
```

[The trial archive](trials.jsonl) records one case and seed per line. It includes all final routes, costs, initial proposal fingerprints, retained cost histories, timings, proposal counts and solver diagnostics. [The case manifest](cases.jsonl) pins the generator keys, solver seeds and SHA-256 hashes of capacities and coordinates with demands. The Python verification regenerates each instance and recomputes [the complete summary](summary.json), including confidence intervals. The independent Node check reuses generated inputs and scores all 1,800 final plans with [a separate verifier](../verify.mjs). It also checks paired estimates, win counts, totals and all bootstrap intervals and p-values, using the same Python pseudorandom sequence and a separate variance calculation in JavaScript. The Node check and unit tests were added as quality checks after the design freeze.

To rerun all solvers, use a C++17 compiler. Output goes to a new directory.

```sh
out=$(mktemp -d)
python3 -B study.py run "$out/replication" 4
python3 -B verify.py "$out/replication"
node audit.mjs "$out/replication"
```

The C++ driver was built with Apple Clang 17 on arm64. The runner builds a temporary variant of the frozen C++ driver. It selects one treatment per process and adds the filtered eligibility check. Search logic stays fixed. CPU totals sum time in the solver loops. Per-process wall times overlap across four concurrent jobs and include launch, input and output. Costs can vary between toolchains when floating-point arithmetic or tied choices differ. Timings depend on system load. Floating-point sums can differ slightly across Python releases.

**Replay correction.** The original standalone verify command in the frozen script compared its Python seed tuple directly to the JSON seed list, triggering a false mismatch. The separate post-run [verification wrapper](verify.py) calls the unchanged analysis, normalizes JSON types and permits floating-point rounding differences. The frozen analysis and archived scores are unchanged.

The [freeze manifest](freeze.sha256) had SHA-256 `31b7e5241b84311077fe667e1ccfbafef1dbbc0c97536c7618c7c2d50d7c93e0` at 2026-12-12 17:56:45 UTC according to the local clock. This is a local precommitment without an independent timestamp.
