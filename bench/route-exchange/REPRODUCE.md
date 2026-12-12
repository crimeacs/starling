# Reproduce the route experiments

Use a fresh output directory. These instructions assume you start in the Starling checkout. The bundled evidence can be audited offline once you have the public input files. No model login is needed for any scoring, visualization or solver run.

## Verify the evidence and open the maps

Use Node 22.13 or later and Python 3.11. The input script downloads 53 checksum-pinned problem descriptions from [the DIMACS controller repository](https://github.com/laser-ufpb/CVRPController/tree/358050d5695175dc950a6f89454a6f4d5e9e0878/InstancesRounded). It never fetches reference tours. Repeated runs reuse validated local inputs.

```sh
set -eu
cd bench/route-exchange
run=$(mktemp -d)
python3 -B inputs.py "$run/data"
shasum -a 256 -c freeze.sha256
shasum -a 256 -c followup.sha256
node exhaustive.mjs "$run/data" > "$run/proof.json"
node exhaustive.test.mjs "$run/data"
node replay.mjs "$run/data" "$run/checked"
cmp summary.json "$run/checked/summary.json"
printf '%s\n' "$run/checked/routes.html" "$run/checked/components.html"
```

Open the HTML files locally. The first shows the route pools, the second shows the changes behind successful merges. Every row in [evidence](evidence) represents one instance and seed, except the example file which holds the 32 complete proposals, incumbent and merged plan for a single block.

The Node evaluator parses the original customer IDs and coordinates, checks the pinned digest and demand constraints, verifies exact customer coverage, and recomputes distance using an integer rounding threshold. It verifies each retained plan, including all 96 filtered controls. The full cohort checks reject missing trials, mismatched common-start digests and invalid plan histories. The selected example additionally requires that every inserted route actually appears in a submitted plan, the old routes match the incumbent, and substitution yields the entire merged solution.

## Run the algorithms again

The study used Apple silicon, C++17 at -O3, Python 3.11, NumPy 2.3.5, HiGHS 1.11.0 and Node 24.4.1. The optional Python dependencies are local to this benchmark. A standard Python environment suffices for the second experiment. Run the blocks below in the same shell as the first one.

```sh
mkdir "$run/bin"
for program in search cover cadence
do
  c++ -std=c++17 -O3 "$program.cpp" -o "$run/bin/$program"
done
node --test verify.test.mjs stats.test.mjs
python3 -B search.test.py "$run/bin/search"
python3 -B cover.test.py "$run/bin/cover"
python3 -B cadence.test.py "$run/bin/cadence"
python3 -m venv "$run/venv"
"$run/venv/bin/python" -m pip install numpy==2.3.5 highspy==1.11.0
"$run/venv/bin/python" -B run.py "$run/data" "$run/results" "$run/bin" --jobs 4
"$run/venv/bin/python" -B run.py "$run/data" "$run/extra" "$run/bin" --jobs 2 --extra-private
node stats.mjs "$run/data" "$run/results"
node stress.mjs "$run/data" "$run/results" "$run/extra"
node visualize.mjs "$run/data" "$run/results" "$run/routes.html"
```

The second experiment uses a different solver schedule and a disjoint set of instances. The ablation script compiles an instrumented copy under a temporary directory. It keeps the search code fixed and adds one guard against components from worse complete plans. The trace script uses the same technique to print the state of the selected block.

```sh
node holdout.mjs "$run/data" "$run/followup" "$run/bin/cadence" 3
python3 -B ablation.py "$run/data" "$run/ablation"
node counterfactual.mjs "$run/data" "$run/followup" "$run/ablation"
node splices.mjs "$run/data" "$run/followup" "$run/components.html"
python3 -B trace.py "$run/data" > "$run/example.json"
cmp evidence/example.json "$run/example.json"
```

Wall and CPU timings vary. Sorting equal-cost candidates, floating-point comparisons and LP ties can vary across toolchains. Only independent rescoring of the archived evidence is expected to reproduce the exact published summary across hosts.

## What a model contributed

[design.mjs](design.mjs) contains the prompts and the numeric schedule validator. Each row gives initialization, removal strategy, fraction removed, insertion regret, noise, temperature and restarts. Initialization is consulted only when a worker has no incumbent. Workers never supply executable code. The common search engine implements savings, sweep, regret insertion and nearest-neighbor starts, repair and randomized local descent including relocate, SWAP*, chain exchanges and two-route edge moves.

The offline design stage used the Starling worker adapter once per session, with high effort. The solo call yielded four schedules in 20.5 seconds and 850 output tokens. The four specialist calls together took 53.6 summed response seconds and 1,965 output tokens across two tokenizers. The two Claude receipts total $0.5181. Codex cost is unknown. Design effort is unequal and excluded from solver timing. Only [policies.json](policies.json) is used in the measured searches. To request a new portfolio separately, run the following optional loop. It consumes quota and will not reproduce the frozen designs.

```sh
for key in solo A B C D
do
  node design.mjs "$run/designs" "$key"
done
```

## Interpretation

- The first protocol was recorded before policy generation. The input table and protocol digests were recorded locally. Solver hashes were added before the scored run. The engineering check used X-n242-k48. A slow SciPy wrapper run was stopped during timing tests. The uniform run uses the native HiGHS interface. The doubled private control was launched before inspecting scores.
- Candidate generation and pooling in the first study run sequentially per trial. CPU covers the controller and its subprocesses, including recombination. The pooled arm reuses the exact private trajectory and is charged its common elapsed work plus its alternate final solve. Jobs for different trials ran concurrently on a shared host. Aggregate times for overlapping arms are counterfactual standalone measurements.
- The follow-up was specified after inspecting early first-study results, before scoring the separate 32-instance set. Its C++ timer covers each treatment's solver loop. Initial plan hashes are 64-bit fingerprints for consistency, not authentication. The exclusion experiment and detailed example were exploratory additions. All protocols and digests are local records, without an external preregistration timestamp.
- Intervals resample whole instances together with their seeds 25,000 times. The sign test compares mean costs per instance and excludes ties. Subgroup and secondary comparisons have no multiple-comparisons adjustment. Neither design estimates the performance of all possible model-generated policies.
