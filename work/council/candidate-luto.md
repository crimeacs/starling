# CANDIDATE (luto): blind cross-review between explore and prove

Written apart, without reading @nase's work. Source read: every file of karpathy/llm-council at
`/tmp/luto-llm-council` (shallow clone, 2026-12-05): README, CLAUDE.md, `backend/*.py`, `frontend/src/**`
(JSX, CSS, api.js), config files. Starling read: `README.md`, `.claude/skills/starling-swarm/SKILL.md`,
`starling` (`cmdAms`, `collectThreadContributors`, `pickRedelegateTarget`), `adapter/ams.mjs` (signal
parser), `bridge/orchestration.mjs`.

**CANDIDATE:** add `./starling ams review`, a blind cross-review step between `ams explore` and `ams prove`.
It collects the `CANDIDATE:` texts from a thread and strips who wrote them. Each reviewer gets them under
shuffled labels and checks claims first, then ranks. Starling parses the ranking strictly, averages it, and
the lead records the decision against that average. Keep `ams judge` as the correctness gate.
Measure it on a planted-mistake set against the current flow (lead picks from named candidates).

**Fallback:** a blind twin for `ams judge`. The judge gets the submission and a copy with one planted defect,
as Response A and B in random order. If the judge cannot say which one is broken, its ACCEPT is not counted.

---

## 1. What llm-council does

The README calls it "99% vibe coded as a fun Saturday hack" and says it will not be maintained
(`README.md:15`). There are about 330 lines of Python orchestration and no tests. Read it for its ideas.
The code is not something to copy.

### Stages

| Stage | What happens | Where |
|---|---|---|
| 1. First opinions | The user query goes alone to every council model in parallel. A model that fails is dropped. | `backend/council.py:8-32`, `backend/openrouter.py:56-79` (`asyncio.gather`), `openrouter.py:51-53` (returns `None` on any exception) |
| 2. Peer review | Every model gets all Stage-1 answers as "Response A, B, C…", writes a critique of each, and ends with `FINAL RANKING:` | `council.py:35-112` |
| Aggregate | Average rank position per model across all reviewers ("Street Cred") | `council.py:211-255` |
| 3. Chairman | One chairman model gets every answer and every review and writes the final answer | `council.py:115-174` |

### Model diversity
There are four vendors (OpenAI, Google, Anthropic, xAI) through OpenRouter (`backend/config.py:12-17`).
The chairman is Gemini, which is also a council member (`config.py:20`). Title generation uses a cheap
separate model (`council.py:258-293`).

### Anonymisation, and its limits
- Labels are `chr(65+i)` in Stage-1 order (`council.py:50-56`). **The order is never shuffled**, so the same
  model is always "Response A". That leaves position bias in place.
- **Reviewers rank their own answer too.** `responses_text` covers every Stage-1 result (`council.py:59-62`),
  while the README says each model sees "the responses of the other LLMs" (`README.md:10`). Self-preference is
  not controlled and not measured.
- **Anonymisation stops at Stage 2.** The chairman gets real model names next to every answer and every review
  (`council.py:132-140`: `"Model: {result['model']}"`). Brand bias returns at the point where the decision is
  made.
- The UI puts names back on the client side only, for readability, and says so (`frontend/src/components/Stage2.jsx:5-15, 29-32`).

### The review prompt (`council.py:64-93`)
"evaluate each response individually … what it does well and what it does poorly", then a strict format with
a worked example. The prompt names **no criteria**. The README says "accuracy and insight" (`README.md:10`),
but the prompt never asks for accuracy, and reviewers are not asked to check any claim.

### Ranking parse (`council.py:177-208`)
1. Split on `FINAL RANKING:` and regex `\d+\.\s*Response [A-Z]`.
2. Fallback 1: any `Response [A-Z]` after the header.
3. Fallback 2: **any `Response [A-Z]` anywhere in the text, in order of mention** (`council.py:206-208`). A
   reviewer that never gives a ranking still gets one, taken from the order it discussed the answers. There is
   no dedupe, no completeness check, and nothing flags a failed parse.

### Aggregate (`council.py:211-255`)
Mean position per model, rounded to 2 decimals, with `rankings_count` (votes). Partial rankings count. The
function parses the raw text again instead of reusing `parsed_ranking` (`council.py:234`). **The aggregate is
never passed to the chairman.** It goes to the UI only (`council.py:319-333`, `main.py:158-159`). The chairman
gets raw review text (`council.py:137-140`).

### Chairman prompt (`council.py:142-157`)
"synthesize … single, comprehensive, accurate answer … consider … peer rankings … patterns of agreement or
disagreement". If the chairman call fails, the user gets a fixed error string (`council.py:164-169`).

### Transport and storage
- Streaming SSE with one event per stage: `stage1_start/complete`, `stage2_*` with metadata, `stage3_*`,
  `title_complete`, `complete` (`backend/main.py:126-194`). There is a non-streaming endpoint as well
  (`main.py:82-123`).
- Conversations are JSON files (`backend/storage.py`). `label_to_model` and the aggregate are **not stored**
  (`CLAUDE.md:41`), so a reloaded conversation loses the de-anonymisation and the street-cred table.
- Each message runs on its own query with no history (`council.py:18`), and the input box is shown only for
  the first message (`frontend/src/components/ChatInterface.jsx:123`). In practice it is single-turn.

### UI (`frontend/src/components/`)
- `Stage1.jsx`: one tab per model with the full answer.
- `Stage2.jsx`: one tab per reviewer with the raw critique, names put back in bold. Under each critique an
  **"Extracted Ranking"** list shows what the parser read (`Stage2.jsx:56-70`), so the user can check the
  parse. Below that, an aggregate table shows average rank and vote count (`Stage2.jsx:73-96`).
- `Stage3.jsx`: the chairman's answer, tinted green.
- `App.jsx:93-171`: a spinner for each stage that is still running, filled in as SSE events arrive.

## 2. What to adopt: 4 practices

Where Starling stands today (read from the code):
- `ams explore` sends one dispatch per explorer, and the prompt asks for independence (`starling`, `cmdAms`
  explore branch). Nothing enforces it. Replies land **named** on a shared thread.
- The lead then reads the named candidates and picks one. **No tool compares candidates.** The
  PROJECT_ROOM says "Lead picks/merges candidates".
- `ams judge` is **absolute, single-submission** grading by an outside judge. Separation is enforced
  (`collectThreadContributors`). The judge must run a counterfactual and give a strict `VERDICT:`.
  `adapter/ams.mjs:readVerdict` already parses verdicts and fails closed.
- Judges do reject: in `runtime/hcom-state/hcom.db` I count about 68 ACCEPT and 64 REJECT messages, excluding
  dispatch templates. A rough count only. The judge is not a rubber stamp, so **I am not proposing to replace
  it.**

### P1. Blind cross-review of candidates (Stage 2), new `./starling ams review`
**Change.** A new branch in `cmdAms` (`starling`) plus a pure module `adapter/council.mjs`:
- `./starling ams review @r1 @r2 [@outside] --thread <explore-thread> [--check "<finished-means>"]`
- It collects the latest `CANDIDATE:` per author on the thread (`parseAmsSignal` already extracts them), plus
  any `--artifact` file each one names.
- **Blinding**: removes handles, `@mentions`, `candidate-<name>.md` paths, harness and model names, and commit
  shas tied to the author. Every reviewer gets its **own random permutation** under fresh labels. llm-council
  never shuffles, so this fixes its position bias.
- Prompt: (a) **check claims first**. For each response, list up to 5 factual claims you checked
  (file:line, command, output) and mark each `HOLDS` or `FALSE`. (b) Name the decisive weakness against the
  room's "Finished means". (c) End with `FINAL RANKING:` in llm-council's strict format.
- Reviewers can include the explorers themselves. Their own candidate stays in the set, which lets us
  **measure** self-preference instead of hiding it. At least one reviewer must come from a different harness
  than the author it reviews.

**Parse, fail closed.** The ranking must be a complete permutation of the labels with no duplicates.
Otherwise the review is `UNPARSED` and does not count. There is no "any mention" fallback like
`council.py:206-208`.

**Aggregate.** Mean rank with vote count, as in llm-council. Also report the **FALSE-claim count per
candidate** and a **self-rank flag**. All of it is written to `runtime/council/<thread>.json` with the label
mapping, which fixes llm-council's unstored metadata.

**Overlap.** `ams explore` already decouples exploration. This adds what Starling lacks: a comparison between
candidates by agents other than the lead, without names.

### P2. The lead's decision as a recorded chairman step (Stage 3), kept separate from pruning
**Change.** `ams prove` gets `--from-review <thread>`. The lead's `Committed Candidate` must cite the
aggregate, e.g. `CHOSEN: B (mean rank 1.3, 0 FALSE)`. If the lead goes against the panel, the prove
dispatch must carry `OVERRIDE: <reason>`. Otherwise the CLI refuses, the same way `ams judge` refuses on
contributor overlap.

The chairman, meaning the lead, sees labels plus the aggregate when it decides. Names are revealed only after
the choice is written down. That fixes llm-council's mistake of de-anonymising at the decision
(`council.py:133`).

**Overlap.** AMS "commit and prune" stays. The chairman reads everything, as in llm-council
(`council.py:142-157`), but builders still get only the pruned winner. The synthesis happens at selection,
not in the build brief. Merging two candidates is allowed when the lead names which parts come from which
label.

### P3. Stage UI: candidates, reviews, decision, with the parse shown beside the raw text
**Change.** The Inspector for an explore thread gets three tabs, modelled on `Stage1/2/3.jsx`:
1. Candidates (blinded labels, then names after the decision).
2. Reviews: raw text with **"Parsed as: 1. B 2. A 3. C"** under it (`Stage2.jsx:56-70`), `UNPARSED` shown
   in red, and HOLDS/FALSE claim chips.
3. Decision: the aggregate table, the lead's CHOSEN line or OVERRIDE, and the reveal.

The data comes from `runtime/council/<thread>.json` through the bridge snapshot (`stage.council`), the same
path `ams` health already takes. Starling already guards verdict parsing well (`readVerdict`, `authoredLines`).
What it lacks is *showing* the parse next to the raw text, which is llm-council's strongest small idea.

### P4. Quorum instead of blocking (graceful degradation, `openrouter.py:51-53`, `council.py:26`)
**Change.** `ams review --quorum 2 --timeout 600` closes when the quorum replies or the time runs out, and
lists the missing reviewers in the record. Starling already has `./starling wait --from … --timeout`, so this
is small. **Unlike llm-council, a missing reviewer is shown, never dropped silently.**

## 3. How we measure the gain (before any claim)

We follow `grounded-evidence` rule 2b: ground truth comes from outside the thing measured, is written down
before any run, there are negative probes, and we compare against the free alternative.

**Set.** 12 small Starling tasks with a known answer (a short question about this repo's code, an audit of one
module, or "which of these patches fixes bug X"). Each task gets 3 candidates. Each candidate has 0 or 1
planted mistake (a wrong file:line, a false "test passes", an invented flag, an off-by-one in a patch). We
also add **one decoy per task that answers a different question**. It must come last. The answer key
(clean candidate and planted mistakes) is committed before any run, as the token-rule work did with
`0e128b5`.

**Arms.**
- (A) **Today**: the lead sees the named candidates (realistic names and harness tags) and picks one.
- (B) **P1+P2**: blinded, shuffled cross-review, then the lead picks with the aggregate.
- (C) **Free alternative**: one reviewer, blinded, no ranking, asked only "which has errors?". This tells us
  whether ranking and multiple reviewers pay for themselves.

**Metrics** (with counts, never a Likert score):
1. **Planted-mistake catch rate**: planted mistakes named as FALSE, over planted mistakes. This is the
   headline number.
2. **Selection accuracy**: the chosen candidate is the clean one (12 tasks, exact binomial CI reported).
3. **Decoy-last rate**: a probe of whether the reviewers are paying attention. If the decoy is not last in
   ≥ 90% of cases, the review is broken. Stop.
4. **Position bias**: rate of rank-1 = first label shown, against 1/3.
5. **Self-preference**: rate of ranking your own candidate first, against the rate others rank it first.
6. **Blinding leak**: after ranking, ask each reviewer to guess the author's harness. Accuracy well above
   chance means the blinding needs more work.
7. **Cost**: wall time and turns per arm, from the hcom events and the token data in `bridge/token-usage.mjs`.

**Bar to adopt.** B beats A on metric 1 by ≥ 20 points, and B beats C, or C is adopted instead. All of it runs
on subscription harness sessions: no metered API and no marketing spend. About 36 reviewer turns per arm.

## 4. What not to adopt, and why

- **Peer ranking as the correctness gate.** A ranking is relative. When every candidate is wrong, one of them
  still ranks #1. `ams judge` with a counterfactual stays the only path to ACCEPT and merge.
- **The "any mention" parse fallback** (`council.py:206-208`). It invents rankings out of prose. Fail closed.
- **De-anonymising for the chairman** (`council.py:133,138`) and **a chairman that is also a candidate's author**
  (`config.py:20`). If the lead wrote a candidate, a different bird is chairman.
- **A "Street Cred" leaderboard across tasks** (`Stage2.jsx:75`). Mean ranks over different set sizes and
  different tasks are not comparable. A per-model reputation would bring back exactly the brand bias that
  blinding removes. Keep aggregates per thread.
- **OpenRouter or direct API calls.** Starling's value is real harness sessions with tools that can *check*
  claims. A text-only council cannot run `grep` and would bring back metered spend. The OpenAI keys are dead
  anyway (see `bulk-llm-via-claude-p.md`).
- **A full-context broadcast to builders.** llm-council's chairman gets everything (`council.py:142-150`). In
  Starling that would break AMS pruning for the prove team. The chairman reads everything. Builders get the
  winner.
- **A criteria-free review prompt** (`council.py:73`). Reviews in Starling are tied to PROJECT_ROOM
  "Finished means" and to checked claims.

## 5. Challenging my own first idea

My first idea was to **"port llm-council's anonymised ranking into Starling"**. Here are the problems with it.

1. **With 2 explorers, ranking carries almost no information.** That is Starling's usual case (this room has
   two). Each reviewer ranks 2 items, one of them its own. *Fix:* claims come first and ranking second. The
   FALSE-claim count works at N=2. Add one outside reviewer so no review depends on self-rank alone. Metric 5
   tells us whether self-ranks must be dropped.
2. **Blinding in Starling leaks.** Candidates sit in `candidate-<name>.md`, commits carry authors, and
   Codex and Claude prose differ in style. *Fix:* strip paths and shas, then measure the leak (metric 6)
   instead of assuming the blinding works. If the leak is high, the part that still pays is the shuffle
   (position bias), not the anonymity.
3. **The ranking may add nothing over a single blinded fault-finder.** Arm C exists to test exactly that. If
   C ties B, ship C: it is cheaper.
4. **More ceremony slows the swarm.** METR (cited in Starling's README) saw swarms lose on some tasks.
   `ams review` is opt-in and runs only when there are ≥ 2 candidates. The quorum and timeout cap the delay.

The thesis survives in narrower form: **claim-checking blind cross-review, with ranking secondary, and an
explicit lead decision**. The fallback below is the smallest version that still tests the core question:
does blinding plus comparison catch mistakes that absolute, named review misses?

## Fallback: a blind twin for `ams judge`

Add `ams judge --twin`. Starling makes a copy of the submission with one planted defect (from a small mutation
list: flip a test assertion, change a cited line number, delete a guard). The judge gets the real and the twin
as Response A and B, in random order, with no names. The judge must still return `VERDICT:` for the real one,
plus `TWIN: <A|B> — <the defect>`. **An ACCEPT counts only if the twin was found.** It reuses `readVerdict`, adds
one parser line, and needs no new phase.

Measure: twin-detection rate per judge and per harness, and the rate of ACCEPT verdicts that a correct twin
detection would have blocked. It also gives Starling a standing calibration of its judges for free, which is
`grounded-evidence` rule 2(c) applied to the judge.
