# Routing experiment, 2026-12-12

Can route exchange beat the best of four independent workers and a single Codex-designed search? Use every X instance of dimension 200–299 marked optimal in the CVRPLIB table (21 of 22). Exclude X-n280-k17, marked unproven. Run seeds 17, 43 and 97. X-n242-k48 is the engineering smoke test for timing and validity. Also report results excluding it. Never fetch reference tours. No tuning after seeing comparative performance.

Generate policies once through Starling before evaluation, without benchmark inputs or feedback. One Sol high session designs four policies for the single-model controls. Two separate Sol high sessions and two Opus 5.5 high sessions design one specialized policy each. Policies are numeric schedules for a shared C++ solver. Report offline design usage separately. No inference about equal training, equal tokens or unrestricted autonomous coding agents.

Each arm gets 384 complete proposal evaluations per trial. Three rounds, four lanes, 32 locally optimized solutions each. Use the same feasibility checks, rounded distances, local search, route recombination and total per-round allowance for integer optimization. Meter the full search, archive and recombination CPU and wall time. No parallel advantage within trials. Proposal counts are distinct from CPU and money. If exchange uses more CPU, include a stronger private-search control with extra proposals.

1. Solo uses the one-session portfolio serially. Each lane can build on the best complete solution already found. Recombine after each round.
2. Homogeneous gives that same Codex portfolio the same exchange protocol as the mixed arm.
3. Independent runs the four mixed designs in isolation. Each lane gets a private archive, solver allowance and incumbent. Take the best complete result.
4. Pooled reuses independent's exact proposal histories. Replace only the last four private recombinations with one pooled recombination. Preserve all pre-merge candidates.
5. Exchange pools all routes and broadcasts the validated incumbent between rounds. First-round proposals must match independent exactly.

Primary metric is mean percentage gap above the published optimum, 100 × (cost / optimum − 1), paired by instance and seed. Primary contrast is exchange vs independent. Show cost changes too. Gap closed is one minus the ratio of mean gaps. Cluster by instance with a paired 95% bootstrap interval. Report wins, ties and losses over the 21 instance means. A strong result requires at least 30% gap closure vs independent with positive lower confidence bound and lower mean gap than solo. Pooled tests whether feedback adds to a final merge. Homogeneous separates the exchange mechanism from portfolio choice. No post-hoc best-of-arm selection. Invalid routes or scores below optimum fail verification.

Secondary target for X-n242-k48 is within 0.5% of 82,751. Publish routes, checks, policies, timings and negative findings. Origin means a worker proposed the route in either orientation. Copies of broadcast routes are possible. Provenance does not establish causal necessity.
