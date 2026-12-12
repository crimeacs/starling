# What changed on larger instances?

**Merging won on eight of ten larger public instances compared to picking a single winner.** It saved 0.132% of distance on average, ranging from a loss of 0.105% to a gain of 0.429%. The split against a portfolio designed in one Codex session was five wins and five losses.

| Comparator | Mean distance saved by merging | Wins / ties / losses | CPU seconds |
|---|---:|---:|---:|
| Share the best whole plan | +0.1317% | 8 / 0 / 2 | 157.95 |
| Merge only from plans at least as good as the starting plan of each block | +0.1175% | 8 / 0 / 2 | 157.88 |
| Mixed sequential | +0.0508% | 6 / 0 / 4 | 158.77 |
| Single-session Codex policies, sequential | +0.0512% | 5 / 0 / 5 | 150.88 |

Merging used 159.11 CPU seconds. Every arm generated 384 proposals per trial. Each model designed numeric schedules ahead of time. A compiled solver ran all proposals. Changing to the single-session comparison changes both policies and coordination.

The [protocol](PROTOCOL.md) covers all ten X instances with dimension 400–499 in [CVRPLIB](https://galgos.inf.puc-rio.br/cvrplib/en/cvrp/instances). The sample includes every optimality status. Wins use the mean percentage effect for each instance across three seeds. This fixed group is small. [All case effects and costs](summary.json) and [150 final plans](trials.jsonl) are included. This descriptive analysis has no bearing on the decision rule in the [separate synthetic replication](../confirmation/README.md).

## Reproduce

Run from this directory. Use Python 3.11 for exact reproduction. The frozen script checks even floating-point CPU totals for exact equality. Python 3.12 and later can sum floats differently. We confirmed a false mismatch in 3.14 with identical routes and scores. The first invocation downloads only the ten pinned DIMACS files. Reuse the directory for offline checks. The last command needs C++17.

```sh
set -eu
run=$(mktemp -d)
python3.11 -B scale.py verify "$run/data" .
python3.11 -B scale.py run "$run/data" "$run/fresh"
```

A rerun has new timings. Compare distances and feasibility, allowing for compiler and platform differences.
