# Outline v3: Swarm Riding for Dummies

Owner: @lozi. Status: outline only; the post waits for the verified `SOURCES-v3-academic.md` and
`SOURCES-v3-practice.md`. Every study below is a **LEAD** until those files confirm it. Anything they do not confirm is
cut, not softened. Nothing may be attributed to Nova Spivack's X post. Sessionpipe is not in the post.

**Through-line.** Let agents try things their own way. When one figures something out, help the others build on it.
That is managing a team, and management research already knows the questions. Each section below is one of those
questions, the evidence for it, and the Starling mechanism that does it. Swarm research (AMS, METR) supplies the
evidence and the limits. Orrow, Spacesheep and EOS are case accounts, not proof.

**Budget:** about 3,000 words of prose (check: 1,800-3,200). Roughly 250 per section, 350 for the rider, 300 for
Starling, 150 for when one agent is enough.

## Opening (no heading)
- **Point:** open with the core line, then "That sounds like managing a team, because it is." Then the founder's frame:
  give people useful work, let them decide, help them exchange what they learn, make the contributions fit. AI makes a
  new participant cheap to create. It does not tell you what that participant should do, what it needs to know, or
  how its work helps anyone else. Define *swarm* and *bird* in one sentence each. One agent drifts on a big job: give
  it company that does not share its blind spot.
- **Backs it:** AMS (verified in v2): same model, 35% for independent agents vs 78% for the phased system.
  Organisation, not headcount. Lawrence & Lorsch (LEAD): differentiation plus integration as the frame.
- **Starling:** none yet; promise the mapping at the end.
- **Answers:** why at all, what it is, one Claude vs five, clean context (Q1, Q9, Q14, Q15). "It depends" (Q7)
  becomes: it depends on how you manage it.

## Give each agent a clear job
- **Point:** a clear outcome, room to decide how, and a clear reason to involve someone else. Routing every exception
  upward overloads the lead, which is the boss-and-subordinate trap models fall into when asked to design a team.
- **Backs it:** Galbraith, the information-processing view (LEAD): make the work self-contained, or add coordination
  capacity. The founder's reconnect assignment is the example, labelled an engineering application and not a tested
  best prompt.
- **Starling:** `./starling dispatch --task` attaches `templates/ASSIGNMENT.md` (Outcome / What you may decide or
  change / When to involve someone else). `spawn --worktree` gives each bird its own branch. Persistent peers own
  roles; native subagents do disposable fan-out.
- **Answers:** topology beyond boss and subordinate (Q3), peers vs spawned subagents (Q10b), clear roles over a crowd
  (Q11).

## Leave room for different approaches
- **Point:** work separately long enough to have something different to contribute, then compare notes. Refining the
  current approach crowds out the search for a better one.
- **Backs it:** March, exploration vs exploitation (LEAD). Bernstein, Shore & Lazer, intermittent contact (LEAD; narrow
  task, three-person groups). The correction from Mason & Watts (LEAD): efficient networks won in their setting, so
  slowing communication is one lever and sometimes a poor one. AMS, verified: reading a peer every turn raised
  shared wrong answers from 11% to 33%. METR, verified: swarms "tend towards overcommunication".
- **Starling:** `./starling ams explore` (each explorer drafts apart and argues against its own first idea).
- **Answers:** topology (Q3), coordination cost (Q11), a thousand Lunas in a loop vs one longer think (Q13).

## Share findings people can use
- **Point:** sharing evidence and sharing a conclusion are different acts. Share what you found, show why you believe
  it, and leave room for another explanation. Tell a discovery from a promising guess from a confident mistake. A good
  handoff gives the next agent something to inspect, test or change.
- **Backs it:** Shore, Bernstein & Lazer, "Facts and Figuring" (LEAD): clustered networks gathered more varied facts
  but fewer varied theories. Carlile, shared objects across specialists (LEAD). The founder's reconnect handoff is the
  example.
- **Starling:** `./starling finding --evidence "<test/log/sha>" --doubt "<what would disprove it>"`. Without evidence
  it is posted as a GUESS: the label follows the evidence, not the author's confidence. `./starling handoff --facts
  --next --artifact`.
- **Answers:** what framework they talk on (Q10a), and the evidence half of stopping garbage at scale (Q8).

## Know whom to ask
- **Point:** people need to know who knows what. A record of actual work ("checked the three places this interface
  is used") beats a title ("architect").
- **Backs it:** transactive memory, the mystery-clue experiment (LEAD): knowing who held which clues helped, and
  telling individuals privately did not.
- **Starling:** `./starling who <word>` ranks birds by what they did in the journal and in git, not by titles.
  `./starling ask` posts an open request any bird can claim. `./starling status` and the board show who is working on
  what. `./starling escalate` raises a rider alert.
- **Answers:** how to communicate with the swarm (Q10a, Q10c).

## Decide who brings the work together
- **Point:** whenever you divide work, decide who puts it back together. The integrator asks four things. Are the
  assumptions compatible? Is the interface agreed? Does the combined result pass the checks? Did a local improvement
  break something elsewhere? Sometimes integrate before adding more parallel work.
- **Backs it:** Heath & Staudenmayer, coordination neglect (LEAD; a conceptual chapter). Lawrence & Lorsch
  integration (LEAD). Verified: AMS counterfactuals cut undetected wrong edits from 52.5% to 27.5% (toy, 40 edits);
  METR found self-invented success checks spread wrong assumptions.
- **Starling:** `./starling up --integrator @handle`. `./starling work integrate -- "<combined check + result>"`
  records the combined check, and the goal is not complete without it. `ams prove` sends one candidate and
  `ams judge` refuses contributors. `git merge --approved-by --sha` merges only reviewed bytes. Two strikes leads to
  `ams redelegate`. The check is written first and the judge is tested with a planted mistake.
- **Answers:** guardrails against x100 garbage and regex hacks (Q8), topology (Q3).

## The rider's job
- **Point:** walk through three agents on one production bug: retries, database, client reconnect. They share the
  goal and the evidence but start with no shared diagnosis. The database bird shows writes are idempotent, which rules
  out a class of causes. The client bird produces a test showing duplicate delivery. The retry bird finds the trigger
  conditions. Then someone combines the evidence, chooses the fix and checks it against the original symptom. The
  rider decided what to investigate separately, what to share and when to converge. That is a management contribution
  with zero lines of code. The human's job: notice when everyone is stuck on one idea, when someone has found a better
  way, and when to bring the work together.
- **Evaluation question:** *Did one agent's discovery change what another agent did, and did that improve the
  result?*
- **Backs it:** founder example (illustrative, labelled as such).
- **Starling:** `./starling end` reports which findings traveled, meaning another bird replied to or cited them, and
  which stayed guesses. That measures the first half of the question only. The second half is the judge and the
  acceptance check. Say so plainly.
- **Answers:** how to steer (Q2, the general part).

## Keep it coherent, visible and remembered
- **Point:** three extra jobs once a swarm runs for days. Keep the work coherent: give agents room to make things,
  and keep looking at what they make together. Make progress understandable: it should be easy to see what the swarm
  has figured out, inspect the evidence, spot a contradiction and comment on the exact thing. Preserve what the team
  learns, so the next agent knows what was tried.
- **Backs it:** case accounts, if verified. Orrow: reported counts, stopped to rebuild lore and a map, "it's taste,
  said out loud, over and over". Spacesheep: reading volume is his own account, the method is unexplained, and
  shared inspectable spaces. EOS (the announcement and repo only): git-versioned cards, claims, evidence flags, with
  its own caveats (a claim does not lock files). Optional line: agents may develop habits of their own, so check which
  habits help.
- **Starling:** the board (visible). `PROJECT_ROOM.md`, the git-flight receipts and the journal (remembered). The v2
  run, briefly: the host restarted and replacement birds picked up because the state lived in files.
- **Answers:** none directly; supports Q2 and Q8.

## What it costs, and which models
- **Point:** independence costs tokens. Spend them where a discovery can travel and be checked. Raise effort before
  adding birds. A second harness is a second budget. Cheap models do narrow, checked slices. A strong model decides,
  and something other than a cheap model judges. The baseline is a solo run at equal total tokens.
- **Backs it:** METR (verified): mixed results against equal-token attempts, and size alone did not help. AMS
  groupthink was measured on small open models. No numbers for qwen or DeepSeek.
- **Starling:** `./starling models --task`, `./starling work add`, quota grounding, `./starling wait` (no polling).
- **Answers:** token burn on a weekly limit (Q4), cheap models (Q6, Q12), coordination cost (Q11), efficiency (Q13).

## How to do it in Starling
- **Point:** a compact table mapping each principle to its command, then the verified first ride (from v2) and a
  three-line Antigravity lead note. The repo is not public yet; use `<repo-url>`.

  | Principle | Command |
  |---|---|
  | Give each agent a clear job | `dispatch --task` (assignment template), `spawn --worktree` |
  | Leave room for different approaches | `ams explore` |
  | Share findings people can use | `finding --evidence --doubt`, `handoff --facts --next` |
  | Know whom to ask | `who`, `ask`, `status`, `board` |
  | Bring the work together | `up --integrator`, `work integrate`, `ams prove`/`judge`, `git merge --approved-by --sha` |

- **Answers:** ready-made harness and git repo (Q5, Q16), Antigravity specifics (Q2).

## What transfers and what needs testing
- **Point:** management research supplies the questions: how to divide work, who decides what, what each needs to
  know, how discoveries become usable, who integrates. It does not supply a cadence or a team size for mixed-harness
  swarms. Research on task dependency and information flow transfers. Motivation, status and fear need separate
  justification. For an agent, "learning from another" means revising a plan or using a new test, not retraining.
- **Backs it:** Puranam (LEAD; a conceptual framework). METR's mixed results. Our benchmark plan, with no result
  yet.

## When one agent is enough
- **Point:** use one agent when the task fits one context and has a fast decisive check, when no check exists, or
  when the problem is serial. Start with two birds, a builder and a reviewer. Add an explorer when two approaches
  survive. Add more birds only when work is accepted and the queue is still full.
- **Answers:** Q11, Q13.

## Sources
Only entries confirmed in `SOURCES-v3-*.md`, plus the v2 verified set (AMS, METR Appendix J, repo docs).

## Notes for the lead (verified in `./starling` source today)
- **The CLI changed since v2.** Usage is now `./starling --help`. New and real: `finding`, `who`, `escalate`, `goal`,
  `ask --human`, `up --integrator`, `work integrate`. `check.mjs`'s known set still lacks `finding`, `who`,
  `escalate`, `goal`, `demo` and `down`. Add the ones the post will quote before I write, or the check fails.
- **The `end` discoveries report** counts a finding as traveled when another bird replied to it or cited its event
  id. That proxy is honest for "changed what another did", and silent on "improved the result".
- **Coverage:** every Q1-Q16 is mapped above. `coverage.md` is rewritten after the post, against the final headings.
