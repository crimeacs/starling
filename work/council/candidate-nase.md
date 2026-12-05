# CANDIDATE (nase): what llm-council does, and the parts Starling should adopt

Explorer: @nase (Claude Code, Opus 5.5). Written apart. I did not read @luto's file or messages.
Source: `git clone --depth 1 https://github.com/karpathy/llm-council` into `/tmp/nase-llm-council`. I read every
source file: README, CLAUDE.md, `backend/*.py`, `frontend/src/**/*.jsx`, `api.js`, the CSS, the configs and
`start.sh`. The citations below are `file:line` in that clone. Starling citations are against `main` at `ab5357d`.

**CANDIDATE:** Put llm-council's Stage 2 at Starling's **judge gate**, not at candidate selection. Run
`./starling ams judge --panel` with at least 2 judges from at least 2 harnesses, none of them the author's
harness. Dispatch each judge apart, without the author's name. Each judge must answer in a format the parser
accepts or the answer counts as unparsed. Take a strict aggregate: the panel accepts only when every judge
accepts. Show each judge's raw text next to the verdict extracted from it on the board. Prove the change with a
**planted-mistake benchmark** built from Starling's own git history.
**Fallback:** `./starling ams review`, a blind **pairwise** cross-review of the two CANDIDATEs before
`ams prove`. Each pair is shown in both orders.

---

## 1. What llm-council does (with citations)

**The shape.** It has three stages, run once per question (README.md:9-11, CLAUDE.md:150-163):

| Stage | What happens | Code |
|---|---|---|
| 1. First opinions | The bare user query goes to every council model in parallel. A model that fails is dropped silently. | `council.py:8-32`; parallel via `asyncio.gather` in `openrouter.py:56-79`; a failure returns `None` (`openrouter.py:51-53`) and is skipped (`council.py:26`) |
| 2. Anonymised peer review | The Stage 1 answers are relabelled "Response A, B, C…". Every council model gets all of them, critiques each one, then ranks them under a strict `FINAL RANKING:` block. | labels `council.py:50`; label→model map `:53-56`; prompt `:64-93`; sent to **all** `COUNCIL_MODELS` `:98`; parsed `:105` |
| Aggregate | The mean rank position for each model over all reviewers ("street cred"). | `calculate_aggregate_rankings`, `council.py:211-255` |
| 3. Chairman synthesis | One chairman model gets every answer and every review and writes the final answer. | `council.py:115-174`; prompt `:142-157` |

**Model diversity.** The council is four models from four vendors: `config.py:12-17` (GPT-5.1, Gemini 3 Pro,
Sonnet 4.5, Grok 4). The chairman (`config.py:20`) is Gemini, which is **also a council member**.

**The Stage 2 prompt** (`council.py:64-93`). It asks the model to "evaluate each response individually… what it
does well and what it does poorly", then rank. The format is fixed: a `FINAL RANKING:` line, then
`1. Response C` lines, with no other text in that section, and the prompt gives a worked example. Asking for the
critique *before* the ranking is how the reviewer's reasoning becomes visible.

**Ranking parse** (`council.py:177-208`). It looks for the numbered `Response X` lines after `FINAL RANKING:`.
If none are found, it takes every `Response X` in that section. If the header is missing, it takes every
`Response X` **anywhere in the text** (`:206-208`), so a review that mentions "unlike Response B…" can turn into
a ranking. Labels go up to `[A-Z]` only. The parse does not drop duplicates and does not check that every label
appears.

**Aggregate** (`council.py:228-253`). It reparses each review (`:234`), appends each label's position, and
averages the positions. It has no handling for missing labels or ties, and **self-votes count**: each model ranks
its own answer, because the Stage 2 prompt goes to every member (`:98`). The aggregate is **not given to the
chairman**. Stage 3 receives only the raw review text (`:316-327`).

**How far the anonymity goes.** The labels follow Stage 1 order (`:50`), so they are **not shuffled for each
reviewer**, and every reviewer sees the same answer in slot A (a position-bias risk). Reviewers do see their own
answer. The **chairman sees model names**: `Model: {result['model']}` (`:133`, `:138`). Labels are mapped back to
names only in the client, for display (`Stage2.jsx:5-15`). The label map lives only in the API response. It is
**not saved** (CLAUDE.md:41; `storage.py:130-156` saves only stage1-3).

**The UI shows every stage** (the main thing that makes this design trustworthy):
- Stage 1: one tab per model with its raw answer (`Stage1.jsx:16-32`).
- Stage 2: one tab per reviewer with its raw critique, the labels replaced by **bold** model names, and a note
  that the reviewers saw only labels (`Stage2.jsx:28-32`). Each reviewer's **"Extracted Ranking"** is printed
  under its raw text "so users can validate parsing" (`Stage2.jsx:56-70`, CLAUDE.md:67). The "Aggregate Rankings
  (Street Cred)" panel shows the mean rank and vote count (`Stage2.jsx:73-96`).
- Stage 3: the chairman's answer, tinted green (`Stage3.jsx:10-19`).
- Stages stream in over SSE as each one finishes (`main.py:126-194`, `App.jsx:93-172`), with a spinner for each
  stage (`ChatInterface.jsx:75-106`).

**Other properties.** Failures degrade without stopping the run (CLAUDE.md:101-104). The UI takes one question
per conversation: the input box shows only while the conversation is empty (`ChatInterface.jsx:123`), and
Stage 1 sends only the current query, with no history (`council.py:18`). There are no tests. The README calls it
"99% vibe coded" and says it is unsupported (README.md:13-15).

## 2. What Starling does today in the same place

- **Explore** (`starling:2227-2250`) sends a **separate** request to each explorer, so explorers do not see
  each other. That matches llm-council Stage 1, and goes further: the explorers are tool-using agents in
  different harnesses.
- **Prove** (`starling:2253-2272`): the lead chooses the candidate. No structured comparison is recorded.
- **Judge** (`starling:2275-2331`):
  - It enforces generator/evaluator separation: `collectThreadContributors` at `starling:1919`, refusal at
    `:2277-2286`.
  - It requires a counterfactual and an explicit `VERDICT:` (`:2308-2317`).
  - It has a 2-strike executor-loop guard (`:2287-2306`).
  - Several `@judges` are allowed, but they get **one shared message on one thread** (`runFastSend({targets})`,
    `:2319`). Judges can therefore read each other's verdicts before they answer.
  - Nothing aggregates a panel: a card has one `judgedBy` (`adapter/ams.mjs:1029`).
- **Verdict parse**: `readVerdict` (`adapter/ams.mjs:34-62`) fails closed, which is the right default. A verdict
  it rejects just disappears. The board shows only counts and `judgedBy` (`ui/flock-stage.mjs:3461-3472`).

**What the local journal shows** (`runtime/hcom-state/hcom.db`, 1,061 messages, 2026-12-03 → 2026-12-05; a
2-day window, so these numbers are indicative only):
- **Candidates are scarce.** 17 threads carried a `CANDIDATE:`. **None** had candidates from 3 or more distinct
  birds, 3 had two, and 14 had one. llm-council's N-way ranking would have nothing to rank.
- **Judging is busy.** There were 60 `[phase: judge]` requests, and 92 verdicts parsed on 49 threads.
- **One judge does most of the judging.** @nida (Codex) issued **59 of 92** parsed verdicts (64%). The rest:
  bobo 12, filmjudge 6, zeno 6, claudelead 4, sora 4, kiri 1. The council's main idea, several diverse reviewers,
  is the thing Starling lacks most.
- **Verdicts disappear silently.** **21** messages that start a line with `VERDICT: ACCEPT|REJECT` were parsed
  as no verdict (17 from claudelead, 4 from filmjudge). Example #10147: `VERDICT: ACCEPT item 16 — lead checked
  live…`, refused because of `item 16` before the dash. Some of these refusals may be intended, but nobody can
  see them. Method: `parseAmsSignal` from `adapter/ams.mjs` run over every message containing `VERDICT` that is
  not a judge prompt.
- The lead also issues verdicts: claudelead has 4 parsed and 17 unparsed. That is the "chairman judges too"
  pattern. llm-council has the same flaw (the chairman is a member).

## 3. Practices to adopt (each mapped to a Starling change and a measurement)

### P1. A judge panel that is diverse, dispatched apart, and aggregated strictly (the thesis)
- **From llm-council:** a council of different vendors reviews the answers in parallel and apart (`config.py:12-17`,
  `openrouter.py:56-79`, `council.py:98`).
- **Change:**
  - `starling` `cmdAms judge`: add `--panel N`, default 2. Send to each judge on its own, using the explore loop
    pattern at `starling:2229-2246`, so no judge sees another's verdict before answering.
  - Refuse a panel unless at least one judge's harness differs from the author's. With `--force`, the board marks
    the panel as same-harness.
  - Write a `panel` record (judges, harnesses, request ids) to `runtime/` so the card can tell when every judge
    has answered.
  - `adapter/ams.mjs`: add a `panelVerdict()`. It returns ACCEPT only if every panel judge ACCEPTs. Any REJECT
    with a counterfactual blocks. A missing or unparsed verdict means **not accepted**: the opposite of
    llm-council's quiet degradation.
  - The board card gets a `split` state when judges disagree. A split goes to the lead with both objections.
- **Already in Starling:** contributor exclusion, the counterfactual requirement, cross-harness redelegation.
  Multi-target judge sends exist but are coupled and never aggregated.
- **Expected gain:**
  - Fewer flawed builds accepted, because errors from two different model families are only partly correlated.
  - Less dependence on one judge (nida, 64% today).
  - Cost: one extra judge run per gate. The panel can be used only on cards marked high-risk.
- **Measure (planted-mistake benchmark, built before any run, labels frozen in a commit):**
  - **Material:** 20 bugs that a REJECT found or a fix commit repaired in Starling's history. Each one gives a
    *bad* variant (pre-fix diff) and a *good* variant (post-fix). Add 10 mutation plants (an inverted condition,
    an off-by-one, a deleted guard) in diffs that were accepted, and 10 clean controls.
  - **Ground truth by construction.** Split train/test **by commit**.
  - **Arms:**
    - A: today's single judge, author named, same harness allowed.
    - B: single judge, blind, cross-harness.
    - C: 2-judge panel, all must accept.
    - D: the free alternative, `./starling verify` alone.
  - **Metrics:**
    - Plant catch rate (recall on bad variants).
    - False rejects on good variants and controls.
    - Wall time and tokens for each gate.
    - Cohen's κ between the two panel judges.
  - **Bar:** C catches at least 20 percentage points more plants than A, with at most 5 points more false
    rejects, on the test split. Report the subset where D passes but the plant is present: that is the only
    place a judge adds value.
  - **Check that the judge can fail:** one plainly broken diff must be REJECTed by every arm. If it is not, the
    judge setup is broken and no other number counts.

### P2. Blind submissions, with a check that the blinding works
- **From llm-council:** reviewers see "Response A/B" and never model names (`council.py:49-62`). Names are mapped
  back only for the human (`Stage2.jsx:5-15`).
- **Change:**
  - The `ams judge` prompt (`starling:2308-2317`) stops naming the author. The submission is passed as the
    artifact digest and diff, and a `stripAuthorship()` step removes handles, harness and model names, and
    `candidate-<handle>` paths.
  - Each judge also writes `AUTHOR-GUESS: <harness|unknown>`.
- **Limit:** judges can still run `git log` and read the hcom transcript, so blinding can only be best effort.
  The guess line measures whether it holds.
- **Measure:**
  - Author-guess accuracy against chance. If it is well above chance, report that blinding is for show and drop
    it.
  - On the P1 benchmark, compare ACCEPT rates when the judge's harness is the same as the author's against
    when it differs (self-preference). Blinding stays only if the same-harness gap shrinks.

### P3. Each judge's raw text next to its extracted verdict on the board
- **From llm-council:** "Extracted Ranking" printed under the raw critique so a person can check the parse
  (`Stage2.jsx:56-70`, CLAUDE.md:106-110).
- **Change:**
  - `adapter/ams.mjs` emits `unparsedVerdicts`: messages that start a line with `VERDICT:` but that
    `readVerdict` returns `null` for, each with the reason for the refusal (no separator, a condition, a
    template, a question).
  - `ui/flock-stage.mjs` card review section: for each judge, show the raw verdict line, the extracted
    `{verdict, reason, counterfactual}`, and an amber "verdict not understood" chip when the verdict was
    refused.
  - `./starling ams status` prints the count.
- **Already in Starling:** the strict parser, and the card counts for judges and counterfactuals.
- **Measure:** today **21** verdict-looking messages are refused without anyone seeing them. After the change,
  every one of them must show on the board. A replay test over the journal fixture asserts the count. Goal:
  unseen refusals drop from 21 to 0.

### P4. Blind pairwise review of candidates (the fallback, for threads that have 2 candidates)
- **From llm-council:** Stage 2 asks for a critique of each answer, then a strict ranking block
  (`council.py:64-93`). Starling should fix three of its flaws:
  - Reviewers do not rank their own candidate; llm-council's do (`:98`).
  - The order is shuffled for each reviewer; llm-council's is fixed (`:50`).
  - The parse fails closed instead of grabbing any `Response X` it finds (`:206-208`).
- **Why pairwise:** the journal shows at most 2 candidates per thread, and a forced pairwise choice is the more
  reliable form for an LLM judge.
- **Change:**
  - `./starling ams review --thread t [@outsider…]` collects the thread's CANDIDATEs and relabels them A/B, with
    the label map saved in `runtime/ams-review-<thread>.json`.
  - Each explorer reviews only the *other* candidate. One or two outside birds see both, **in opposite orders**.
  - Required output: a critique of each, a `FATAL: <label> <reason>` line or `FATAL: none`, and
    `PREFER: A|B|TIE`.
  - `ams prove` is shown the tally and the FATAL lines. The lead still decides, but now has to answer them.
  - The board gets a Review panel: one tab per reviewer showing raw text, extracted preference, and the names
    put back.
- **Measure:**
  - Position bias: how often a reviewer's preference flips when the order is swapped.
  - Seed pairs of one good and one planted-bad candidate (from the P1 material, written as design candidates).
    Count how often the bad one is preferred, against the lead choosing alone.

### P5. A judge scorecard (llm-council's "street cred", pointed at judges)
- **From llm-council:** the aggregate mean rank for each model (`council.py:211-255`), and the "Model
  performance analytics over time" item in its own wishlist (CLAUDE.md:140).
- **Change:** `./starling models` and the board show each judge model's catch rate and false-reject rate on the
  P1 benchmark, refreshed as later evidence comes in. Evidence: a card REJECTed after an earlier ACCEPT, or a
  revert. `ams judge --panel` prefers the judges that score best.
- **Measure:** a scorecard is useful only if a judge's catch rate on the train split predicts its rate on the
  test split. Report the rank correlation.

## 4. What not to adopt, and why

- **A chairman who merges the candidates into one final answer** (`council.py:142-157`). AMS phase 2 is
  "commit and prune". Merging two plans produces a hybrid that no one explored or judged. llm-council's chairman
  is also a council member, and it sees model names (`:133`, `:138`, `config.py:20`), which brings back the bias
  that Stage 2 removed. In Starling, the lead names one candidate and must answer the FATAL lines. It never
  merges plans.
- **Mean rank treated as quality** (`:228-253`). It has no ground truth, counts self-votes, ignores missing
  labels, and LLM judges inflate scores. In Starling an aggregate only *flags disagreement*. Tests, a
  counterfactual and the planted-mistake calibration decide.
- **Fixed label order and reviewers ranking their own work** (`:50`, `:98`). These are position-bias and
  self-preference risks. Starling shuffles the order for each reviewer and excludes the author.
- **The loose parse fallback** (`:206-208`). It turns any mention into a vote. Starling's fail-closed
  `readVerdict` is better. Keep it, and make what it refuses visible (P3).
- **Quiet degradation** (CLAUDE.md:101-104). For a gate, a judge that did not answer must not count as an
  ACCEPT.
- **Stage calls through one API** (`openrouter.py`). Starling judges must run tests and probes, which a
  text-only API call cannot do. Paid API traffic also falls under the account's billing rules. Keep using
  harness sessions.
- **An unsaved label map** (CLAUDE.md:41). Starling saves review maps in `runtime/` so each verdict can be
  audited later.
- **One question per conversation, and no tests.** Not applicable to Starling.

## 5. Devil's advocate: the first idea, the challenge, and what changed

- **First idea:** port llm-council as it is, adding `ams review`, an N-way anonymised ranking of the explore
  CANDIDATEs, between explore and prove.
- **The challenge:**
  - The journal shows **no thread with 3 or more candidates** (14 of 17 had one). An N-way ranking has almost
    nothing to rank, and with self-exclusion and 2 candidates each explorer would judge one answer.
  - Meanwhile one judge issued 64% of all verdicts, and 21 verdicts were dropped without anyone seeing.
  - The weak point is the **judge gate**, where it is hit about 30 times a day. Candidate selection is rare.
- **Second challenge, to the thesis itself:** "Two judges just doubles the cost, and errors from the same type of
  model are correlated." Two answers to that:
  - The panel requires different harnesses.
  - The free baseline (`verify` alone) and the single blind judge (arm B) are in the experiment. If B gets most of
    the gain, ship B and not the panel, as the grounded-evidence rule 2(e) requires.
- **What remains a weakness:** blinding can leak through `git log` and transcripts. P2 measures the leak instead
  of assuming blinding works.

## 6. Build order I would propose

1. P3 first. It is cheap, works on the journal fixture, and makes every later number auditable.
2. The P1 benchmark material and frozen labels, committed before any run.
3. P1 panel, then the A/B/C/D runs.
4. P2 blinding: add it to arm B in the same run.
5. P4 only if threads with 2 candidates become common. P5 after P1 has data.

Each change gets its own worktree branch, a test in `./starling verify`, and an outside judge with a
counterfactual.
