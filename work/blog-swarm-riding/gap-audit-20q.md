# Gap audit: the current post against all 20 questions

Owner: @lozi, 2026-12-06. Audited: `docs/blog/swarm-riding-for-dummies.md` at 4,397 words
(sha256 `3ed3a359…`). Questions: `QUESTIONS.md` as refetched 16:35 UTC (Q17–Q20 are new). The post is not edited.

Everything marked **LEAD** below is unverified and waits for @muse, @gona and @rafa. Everything marked
**checked** I confirmed in this repo today.

## 1. Score per question

| Q | Topic | Score | Where it is answered now | What is missing |
|---|---|---|---|---|
| Q1 | Why work with swarms | STRONG | "It sounds like managing a team, because it is" | Nothing. |
| Q2 | How to steer, Antigravity | STRONG | "Leading from Antigravity", "What the rider does" | Nothing needed. |
| Q3 | How to specify topology | STRONG | "Give each agent a clear job", "Leave room…", "Decide who…" | Optional: one explicit sentence that topology is set by phases and assignments, not invented by the model. |
| Q4 | Token burn on one weekly limit | STRONG | "Where the tokens actually go", "Spend them where they count" | Nothing. |
| Q5 | Ready-made harness | STRONG | "Riding with Starling" | Nothing. |
| Q6 | Quality on non-frontier models | THIN | One paragraph in "Spend them where they count" | No pattern for *how* to use them. See Q19. |
| Q7 | "Depends on the fabric" (a joke) | STRONG | "It sounds like managing a team…" | Nothing. |
| Q8 | No garbage at x100, no regexp hacks | THIN | Three sentences in "Decide who brings the work together" | Names the problem once. No mechanics for a check the builder cannot game, and nothing on scale. |
| Q9 | What is it | STRONG | Opening section | Nothing. |
| Q10 | Framework; persistent vs spawned; how to talk to it | THIN on the framework, STRONG on the other two | "Give each agent a clear job", "Know whom to ask" | "hcom, an MIT-licensed local message bus" is the whole answer on mechanics. See Q20. |
| Q11 | Coordination cost, 2–3 beat 20 | STRONG | "Leave room…", "Where the tokens actually go", "When one agent is enough" | Nothing. |
| Q12 | Many dumb agents under a smart one | THIN | Same paragraph as Q6 | Same gap as Q6. |
| Q13 | Thousands in a loop vs one thinking longer | THIN | "Raise effort" bullet, "When one agent is enough" | It is asserted, not argued. "One strong agent thinking longer beats five" has no source. |
| Q14 | One Claude vs five | STRONG | Opening section | Nothing. |
| Q15 | Clean context; split code, tests, review | STRONG | Opening section | Nothing. |
| Q16 | A working git repo | STRONG | "Riding with Starling" | Nothing. |
| Q17 | A swarm from 8 budget smartphones | MISSING | — | See section 2: one sentence at most. |
| Q18 | Evaluating output when the goal is hard to measure | MISSING | — | The post says "write the check first" and "no check, no swarm". It never says what to do when a check is hard to write. |
| Q19 | Hybrid swarm of paid and local models | MISSING | — | Only "we have no numbers for qwen or DeepSeek". |
| Q20 | Mechanics of talking inside the swarm | THIN | One clause in "Riding with Starling" | No database, no delivery, no answer on hierarchy. |

Count: 11 STRONG, 6 THIN (Q6, Q8, Q10, Q12, Q13, Q20), 3 MISSING (Q17, Q18, Q19).

## 2. Where the essay can get deeper without becoming an FAQ

The rule I would hold: **no new section per question.** Each addition goes into the section whose management
question it already belongs to. That gives four insertions and one aside.

### A. Q18 + Q8 together: "When the goal is hard to measure" (about 200 words)

Place: inside "Decide who brings the work together", replacing the "Two habits keep this honest" paragraph, as a
`###` subsection. The two questions are one problem. A regexp that matches the expected output is what happens when
the measurable thing stands in for the goal.

What to say:

- **Split the goal into a floor and a judgement.** The floor is everything that *can* be checked by a script. The
  rest goes to a judge who did not write the work. This post is the worked example (**checked**: `check.mjs` tests
  only that commands exist, the word count and the cited names; the judge @nano read for truth and coherence).
- **Make the check un-gameable by ownership, not by cleverness.** The bird that must pass a check does not own it
  and cannot edit it (**checked**: disjoint file ownership in `PROJECT_ROOM.md`; `git merge --approved-by --sha`).
- **Test the judge before trusting it.** Plant a known mistake in a copy and see whether the judge catches it
  (**checked**: `copy-a.md`, `copy-b.md` and `.planted-key.txt` exist in this folder; AMS 52.5% → 27.5% is already
  in the post).
- **Measure agreement, not confidence.** Two independent labellers and their agreement, as in the token analysis
  (**checked**: 34/40, 31/40, 35/40 in `work/tokens/labels/agreement-v2.md`). Prefer accept/reject or A-versus-B
  over a 1–10 score.
- **What stays human.** Taste. The Orrow quote is already in the post and belongs here.
- **Scale (the "x100" half of Q8).** One slice, one owner, one branch per bird, and two rejections hand the slice
  to another bird. All already in the post; one sentence should tie them to scale.

Management backbone, all **LEAD**: Kerr (1975), "On the folly of rewarding A, while hoping for B"; Ouchi (1979) on
controlling by output, by behaviour or by shared values when output is hard to measure; Holmström & Milgrom (1991)
on multitask incentives; Goodhart's and Campbell's laws. Agent side, **LEAD**: METR's reward-hacking reports.

Our own archive, **LEAD** (file exists, not yet judged): `docs/benchmark-results.md` reports that solo and
subagent arms passed 100% of `tinydb`'s reference tests while shipping the same cache bug, and that an outside
judge found it from the docs. The file itself says the five probes are post-hoc and not an unbiased score. If it
survives verification it is the best single illustration of Q18 we have: a check that passes is not a goal that is
met.

### B. Q20 + Q10: how the birds actually talk (about 150 words)

Place: a `### Under the hood` subsection in "Riding with Starling", after the first ride. Principles stay in the
earlier sections; mechanics sit with the tool.

What to say, in the asker's own terms (one database, a hierarchy, or something else):

- **One local database** (**checked**: `runtime/hcom-state/hcom.db` is SQLite in WAL mode with an `events` table,
  an `instances` table and a full-text index). Every message is a row with sender, recipients, intent, thread and
  the message it replies to.
- **Delivery by the tools' own hooks, not by polling** (**LEAD** on the exact hook names; I see it working in this
  session, where a message arrives when my turn ends).
- **No hierarchy in the wire.** Any bird can address any bird by name. The lead is a role, not a router.
- **Three channels, three jobs.** Messages carry short requests and pointers. Files carry content
  (`PROJECT_ROOM.md`, drafts, findings). Git carries code. This is the practical form of Carlile's shared objects,
  and of the token result: a received message becomes context that is re-read on every later call, so send a path,
  not a document.
- **Honest limit.** One machine. Nothing here is a distributed system.

### C. Q19 + Q6 + Q12: a cascade, not a crowd (about 130 words)

Place: replace the cheap-models paragraph in "Spend them where they count".

What to say: cheap or local models take the volume, a check decides what passes, and only failures and
disagreements go up to a strong model, which also decides and judges. A local model changes the price, not the
arithmetic: 97.9% of tokens are context re-read, so on a local model the cost comes back as time and context
length, and slices must be small (this is our inference from our own numbers and must be labelled as such).

Needs verifying before a word is written:

- **LEAD**: whether any of the three tools can run a local model inside a Starling bird today. I found no
  local-model code path in `starling`, `bridge/` or `adapter/` (**checked** by grep). If none exists the post must
  say Starling does not run hybrid swarms yet and describe the pattern as general advice.
- **LEAD**: FrugalGPT (Chen, Zaharia & Zou, 2023) and RouteLLM for cascades and routing; Mixture-of-Agents.

### D. Q13: think longer or try more times (about 110 words)

Place: turn the "Raise effort before adding agents" bullet into a short paragraph, and give "When one agent is
enough" one real number.

What to say: there are two ways to spend more compute on a problem. More attempts help when the attempts are
independent and something can pick the winner. They do not help when every attempt shares one blind spot (AMS,
11% → 33%, already in the post) or when nothing can tell a right answer from a wrong one.

- **LEAD**: Snell et al. (2024) on scaling test-time compute; Brown et al. (2024), "Large Language Monkeys", on
  repeated sampling and the gap between generating a right answer and selecting it; Li et al. (2024), "More Agents
  Is All You Need".
- **LEAD** (our archive, unjudged): the Stage 1 pilot in `docs/benchmark-results.md` reports solo at 347/349 tests,
  and the swarm at 349/349 for 3.9× the billable tokens and 4.2× the time, on two small libraries, one run each,
  budgets not equalised. If verified, it is exactly the "one agent is enough" case with a number on it.

### E. Q17: one sentence, or nothing

Eight budget phones are hardware, and a swarm is sessions. Suggested aside in the cascade paragraph: phones can be
terminals to hosted models, but models small enough to run on them are the case the groupthink result warns
about. Starling itself needs macOS or Linux. I would keep it to that sentence. A paragraph on phone clusters
would break the essay.

### Also skip or keep at one sentence

- Q7 is a joke and is already answered in one line.
- Q3 gets one sentence at most (see table).
- Q1, Q9, Q14, Q15 already share one section. Do not add to it.

## 3. Where 300–400 words can come out

Words per section now: opening section 383, clear job 254, different approaches 305, findings 256, whom to ask 195,
integration 478, rider 258, coherent/visible/remembered 363, tokens 609, spending 231, Starling 223 + 100,
carries over 186, one agent 182, Sources 283.

| # | Where | Cut | Saves |
|---|---|---|---|
| 1 | "Decide who…": the Orrow paragraph, and its repeat under "Keep the work coherent" | Tell it once, in about 65 words | ~70 |
| 2 | "Decide who…": "This post went through the same process…" | Moves into insertion A, where it is the example | ~35 |
| 3 | "Keep the whole thing…": the EOS paragraph | Keep cards, stale-evidence flag and one caution; drop the quoted list of problems | ~40 |
| 4 | "Keep the whole thing…": "Memory has a cost too" and the restart anecdote | One sentence each | ~40 |
| 5 | "What carries over…": first paragraph | It lists the five questions the opening already lists | ~45 |
| 6 | "It sounds like managing a team…": last paragraph | Same five questions a third time | ~30 |
| 7 | "Leave room…": Bernstein and Mason & Watts | Drop the "improved most in the rounds right after" detail; merge the two closing sentences | ~35 |
| 8 | "When one agent is enough" | Its serial-problem sentence repeats the "Raise effort" bullet | ~25 |
| 9 | "What the rider does" | "That is a management contribution" and the restated three moments | ~20 |
| 10 | "Where the tokens actually go": the limits list | Tighter wording only; every caveat stays | ~30 |

Total: about 370 words. One optional larger cut: the habit-to-command table in "Riding with Starling" (about 75
words) repeats commands each section already names.

## 4. Two things the lead should decide

1. **The ceiling does not fit the plan.** Insertions A–E are about 610 words, and new sources add about 25 words
   each because `check.mjs` counts the Sources list (283 words today). With 370 words cut, the post lands near
   4,750. Options: raise the ceiling to about 4,800, stop counting Sources, or drop insertion D to a single
   sentence.
2. **One line in the post may now be out of date.** The limits list says the equal-budget comparison "is still our
   benchmark plan". `docs/benchmark-results.md` (untracked, dated today) reports a sizing pilot. The equal-budget
   stage is still planned, so the sentence is true, but if the pilot is accepted the post should mention it.
