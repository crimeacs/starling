# Can two losing plans beat every winner?

**Yes, when they improve different parts of the same plan.** On a 312-customer routing instance, two full proposals both lost. Their compatible changes together beat all 32 complete proposals. Across 32 held-out instances, combining changes beat winner selection on 24, at almost identical CPU cost. It performed about as well as a strong sequential search.

[Reproduce the tables and interactive maps](REPRODUCE.md) · [Machine-readable results](summary.json) · [Example with every proposal](evidence/example.json)

## What survived further testing?

**The selected example has an exact proof. The broader advantage remains uncertain.** A [new synthetic replication](confirmation/README.md) with 120 cases and 1,800 verified plans estimated a 0.017% distance saving versus winner selection. Its 95% interval crossed zero. On [ten larger public cases](scale/README.md), merging saved 0.132% on average, winning eight of ten against sharing a winner and five of ten against a single-session Codex portfolio.

[Check all 512 subsets](exhaustive.mjs) in the example below. Only 28 are compatible. The best splice is unique, costing 95,884. Forbid B8 and the minimum becomes 95,890. Forbid C2 and it becomes 95,914. Forbid every losing proposal and it becomes 95,920. These are exact optima over the recorded positive components at one search step. A single change from C2 already beats the best full plan. Neither the example nor the replication establishes a need for multiple model families.

Software has a different constraint. Changed files can interact. [Starling recovery](../../docs/recovery.md#combine-saved-proposals) now takes an optional set of saved proposals and checks each proposed combination with the user's verifier. [Two incomplete repair runs](../recovery/live/README.md) passed 5,483 checks in combination. On [50 exercises with reserved tests](../recovery/composition/README.md), strict file selection trailed unconditionally accepting fresh Codex.

## The case you can check

On X-n313-k71, seed 17, block three, the retained plan cost 96,192. The best new plan cost 96,068. Two other plans had these properties.

| Search policy | Full plan | Change vs starting plan | Saving inside one region |
|---|---:|---:|---:|
| C, designed by Claude | 96,777 | 585 worse | 243 |
| B, designed by Codex | 96,298 | 106 worse | 65 |

The two changes covered disjoint groups of 67 customers in total. Replacing only those routes gave **96,192 − 243 − 65 = 95,884**, beating the best full proposal by **184**. The [independent checker](example.mjs) scores every submitted plan, finds the exact routes in the two losing proposals, checks the original routes and reconstructs the full result. This block was selected after seeing outcomes for illustration. Its margin describes one decision in the search.

## Follow-up on 32 untouched instances

The [follow-up protocol](FOLLOWUP.md) used the same four search strategies in all treatments. Each had 384 proposals per trial, 12 blocks, three seeds per instance. All ran on a single thread per treatment. The objective was minimum total rounded distance. Lower gaps are better.

| Coordination rule | Mean gap above optimum | Total CPU seconds | Exact optima in 96 trials |
|---|---:|---:|---:|
| Four private searches, take best | 0.891% | 150.6 | 1 |
| Share one winner each block | 0.790% | 151.7 | 2 |
| Merge disjoint improvements | **0.722%** | 150.0 | 3 |
| Pass each improvement immediately in sequence | 0.719% | 148.5 | 1 |

**Primary comparison.** Merging closed 8.58% of the remaining gap versus sharing only the winner. The paired 95% bootstrap interval was 2.99% to 14.39%. The sign test over 24 instance wins and 8 losses gave p = 0.0070. Mean distance savings were **0.067%**. Relative to four independent searches, merging closed 18.97% of the gap (25 wins, 7 losses). Sequential search had a slightly lower mean gap than merging, with the interval for relative gap closure spanning −9.49% to +7.98%.

**Where the gains came from.** In 328 of 1,056 eligible blocks, a combination beat both the incumbent and every full proposal. Of those 328 combinations, 245 included a change from a proposal worse than the incumbent and 103 drew from both policy families. Those counts overlap. The 245 cases occurred across 79 of 96 trials and 31 of 32 instances. The worker credited is the first selected source when identical improvements occur. These counts establish participation, without proving that each source was necessary.

**What if we discard every losing plan?** A later exploratory replay changed only that admission rule. Mean gap rose to 0.766%, compared with 0.722% for unrestricted merging. Unrestricted merging won on 16 instances, tied on two and lost on 14. The sign test gave p = 0.856. The average effect was uneven, so the claim about merging versus winner selection is better supported than a claim that losing proposals alone explain the gain.

## How the merger works

Connect every old route to every proposed route sharing a customer. Each connected group covers the same customer set before and after the change. Its change in distance is independently measurable. Keep groups with positive savings, then greedily take compatible groups in decreasing order of savings. Verify the entire candidate, retaining the best of the old plan, the best complete proposal and the merge.

This uses structural properties of the problem. Every customer must be served once, each route individually satisfies capacity and total distance is additive. Extra constraints such as a hard fleet limit or coupled arrival windows would need their own checks. In software, the corresponding experiment would combine edits only after checking for interaction effects and rerunning the complete verifier.

## The original study missed its target

The [first protocol](PROTOCOL.md) used the complete 21-instance proven-optimal cohort with dimensions 200–299. Each method received 384 proposals per trial. We retained all results. The first method of sharing used a route archive, an LP relaxation and bounded exact-cover search. Each round had a total ceiling of 4,096 search nodes, split four ways for private archives. Whole routes frequently failed to fit together across independent solutions.

| Search | Mean gap above optimum | Total CPU seconds |
|---|---:|---:|
| Serial portfolio designed by one Codex session | **1.137%** | 129.0 |
| Same Codex portfolio with round-based sharing | 1.205% | 136.4 |
| Mixed policies in isolation | 1.363% | 145.9 |
| Mixed policies with one final pooling step | 1.360% | 144.9 |
| Mixed policies with repeated exchange | 1.290% | 142.2 |
| Extra control with 768 private proposals | 1.085% | 262.1 |

Repeated exchange closed 5.36% of the gap versus private search. Its 95% interval spanned −0.96% to 11.17%. Removing the engineering case gave 5.53%. Exchange missed the 30% target and trailed the single-session portfolio. On the engineering case X-n242-k48, all three exchange runs missed the secondary 0.5% target. This result motivated changing the unit of exchange and testing on different instances. The two cohorts differ in difficulty and search schedule.

## Scope and sources

Starling used GPT-6.2 Sol high and Claude Opus 5.5 high to design numeric search schedules once, before the runs. Each worker in the benchmark executes a schedule through the same local search engine. The study measures how proposed solutions are coordinated. It does not establish superiority to an unrestricted coding agent, a benefit from model diversity itself or a new best routing solution. This is a standalone research harness. The recovery command applies a related rule to whole files with a separate verifier.

The [CVRPLIB table](https://galgos.inf.puc-rio.br/cvrplib/en/cvrp/instances) supplies proven optima. [DIMACS](https://dimacs.rutgers.edu/programs/implementation-challenges/vehicle-routing/implementation-challenge-vehicle-routing/capacitated-vrp/) supplies the distance convention and unlimited fleet formulation. Inputs come from its [controller repository](https://github.com/laser-ufpb/CVRPController/tree/358050d5695175dc950a6f89454a6f4d5e9e0878/InstancesRounded). The study draws on established ideas in [local search with set partitioning](https://doi.org/10.1007/s12532-022-00224-2) and [partition crossover](https://pubmed.ncbi.nlm.nih.gov/30900928/). The contribution here is the controlled comparison and replayable evidence about which parts of losing proposals were used.
