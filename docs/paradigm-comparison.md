# Starling v0.4.0/v0.4.1 vs Paradigm *Swarm Scaling Laws* (Anthropic VLIW Challenge)

**Bottom line:** On the exact same Anthropic Original Performance Take-Home (`problem.py` commit `5452f74`, starter `147,734` cycles, 16-seed host-isolated oracle), a cross-provider Starling swarm (`Claude Opus 5.5` + `Antigravity Gemini 4 Neon`) climbed from our E2 8-leg taper seed (**964 cycles**) to **882 cycles** (`167.50×` speedup, `129` verified milestones) — beating Paradigm SL03's Architecture A ceiling (**898** @ \$279) by **16 cycles** and finishing **3 cycles** behind Paradigm SL03's \$471 Architecture B milestone (**879**, later **877**), while empirically validating Paradigm's core thesis that **clean-reset `code-only` amnesia breaks prose lock-in**.

![Starling v0.4.0/v0.4.1 vs Paradigm SL03 on Anthropic VLIW Challenge](assets/paradigm-vliw-climb.png)

*(Machine-readable, anti-spoiler dataset: [bench/paradigm-vliw-climb/results.json](../bench/paradigm-vliw-climb/results.json) · Reproducible plot script: [bench/paradigm-vliw-climb/plot_comparison.py](../bench/paradigm-vliw-climb/plot_comparison.py). No candidate `perf_takehome.py` source code is committed or quoted.)*

---

## 1. Direct Comparison Against Paradigm SL03 (*Swarm Scaling Laws*)

| Dimension | Paradigm `nanoclimb` (Run SL03) | Starling v0.4.0 / v0.4.1 (`paradigm-855`) |
| :--- | :--- | :--- |
| **Benchmark & Oracle** | Anthropic VLIW Take-Home (`147,734` starter, `5452f74`) | **Identical** (`5452f74`, `score_perf_takehome.py`, 16 fresh seeds + `submission_tests.py` + tamper scan) |
| **Models / Providers** | Single-provider (`Claude Opus 5.5`) | **Cross-provider** (`Claude Opus 5.5` + `Antigravity Gemini 4 Neon`; Codex out of capacity) |
| **Starting Point** | `147,734` starter | `964` cycles (from Starling v0.4.0 E2 `arm-c-taper` `[4,2,1,1]` off `147,734`) · *Clean-slate 1-leg control: `147,734 → 1,013`* |
| **Arch A Ceiling** | **898** cycles (@ \$279, then 6 stalled legs / \$112) | **964** baseline (`940` LP floor) — escaped immediately via backtrack |
| **Architectural Backtrack** | `898 → 1,077` (`+179` worse) → `879` (**877** final) | `964 → 1,005` (`+41` worse, floor `948 → 890`) → `908 → 900 → 891 → 888 → 887 → 885 → 884` |
| **Plateau Escape** | Automated qualitative plateau-referee + `code-only` reset | Live chat plateaued at **884**; 1 clean-reset `code-only` amnesia leg broke **884 → 882** by refuting a "ruled-out" chat claim |
| **Final Verified Best** | **877 cycles** (`879` @ \$471, 90 milestones) | **882 cycles** (`167.50×`, 129 milestones, `sha256: f7abb67fcd17...`) |
| **Paradigm #1 Gap (`<855`)** | `+22` cycles above `855` (`@Actaru5`) | `+27` cycles above `855` (`163` pool ops above `6,405` budget) |
| **Independent Judging** | Automated oracle | Automated 16-seed oracle **+** 5 independent outside-judge `ACCEPT` verdicts with live counterfactual mutants (`908, 900, 887, 886, 885`) |

> [!IMPORTANT]
> **Comparability Caveats (Disclosed Upfront):**
> 1. **Two-stage lineage:** `paradigm-855` began from Starling's E2 8-leg tapered relay output (`964`), not cold from `147,734`. Our single-leg cold control (`amnesia-backtrack-neon`) reached `1,013` cycles (`145.84×`) in one leg.
> 2. **Human/Lead steering vs unattended loop:** Stage 2 (`964 → 884`) used a live Antigravity Lead with interactive user feedback; Stage 3 (`884 → 882`) used an unassisted `code-only` amnesia leg (now codified in `detectOptimizationPlateau()` in `v0.4.1`).
> 3. **Cost accounting:** Paradigm SL03 reported API USD (`$471`); Starling ran on local harness subscriptions (`51.9M` journal tokens logged across the Claude Opus 5.5 workers in `paradigm-855`, plus Antigravity subagent turns), so dollar spend is not directly comparable.

---

## 2. Three Empirical Findings Confirmed Live

1. **Cross-provider diversity wins both speed and final score:** Claude Opus 5.5 invented the major structural breakthroughs (`@harrier` subtree pair-blocks `964 → 1,005 → 904`, `@peregrine` predicated-store child pick `900 → 891 → 887`, `@merlin` `specpair` `891 → 888`), while Antigravity Gemini 4 Neon (`@agy-sched`, `@agy-hash`, `amnesia-polish-neon`) pushed packing and algebraic density past every Claude ceiling (`887 → 885 → 884 → 882`) — and did **not** trigger the false-positive safety classifier that halted 5 Claude sessions mid-flight.
2. **Clean-reset `code-only` amnesia directly refuted prose lock-in ("Handoff Poisoning"):** During live chat, `@agy-hash` explicitly ruled out `STRIDE=3` because `scale = -4/3` is non-integer, and 4 workers converged that `~884` was the practical ceiling. The **first** clean-reset `code-only` amnesia leg (`amnesia-polish-neon`, given zero chat history) immediately recognized that `3` is invertible mod $2^{32}$ (`(-4 * pow(3, -1, 2**32)) % 2**32 = 0x55555554`), cutting `vbroadcast` (`43 → 38`), `const` (`15 → 13`), scalar ALU (`148 → 123`), and init `vstore` (`116 → 95`) to drop **`884 → 882`** (`veq` floor `877.80 → 875.78`).
3. **Why `<855` remains open (exact roofline):** Across 4 independent audits (including `@merlin`'s exhaustive 3,931-function full-ISA search over `1`- and `2`-op expressions), `myhash` (10 ops) + `node_xor` (1) + `val & 1` (14 rounds) + final `^C5` = **6,112 v-eq (`815.0` cycles)**. At `T = 854` (`6,405` pool ops), only `293` ops remain for all addressing, selects, and prologue (`882` spends `456` — a `163`-op gap).

---

## 3. What Starling Needs Next to Push Through `<855` (`v0.5.0` Blueprint)

1. **Floor-gated stepping stones (not blind MAP-Elites):** Protect a worse-scoring backtrack for 5–10 dedicated legs **if and only if** its measured op-count floor (`max(veq/7.5, load/2, store/2, flow)`) strictly beats the incumbent's floor (as `@harrier`'s `1,005` did when its floor dropped `948 → 890`).
2. **Two asymmetric amnesia leg types:** Pair **Exploit legs** (`code-only` off `882` → `875`) with **Zero-code Synthesis legs** given *only* `problem.py` + hard component op budgets (`pool <= 6,405`, no scheduling until the graph op count clears the budget) to escape *code* lock-in as well as prose lock-in.
3. **Persistent problem-generic toolbelt:** Wipe prose across resets, but persist generic verification/search tools (fast 16-seed oracle, exact roofline profiler, C++/Z3 multi-stage superoptimizer) while keeping architecture-specific schedulers isolated to Exploit legs.
4. **Automatic cross-provider rerouting on classifier stops** + **native Nanoclimb frontier plot inside `:4399`**.
