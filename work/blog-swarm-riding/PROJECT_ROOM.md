# PROJECT ROOM: "Swarm Riding for Dummies" — blog post (swarm `swarmblog`)

Lead: Antigravity (the session the founder is talking to). Created 2026-12-05.

## Goal
Write the blog post 'Swarm Riding for Dummies' (docs/blog/swarm-riding-for-dummies.md) answering the 16 audience questions from https://t.me/nn_for_science/2756, grounded in how Starling actually works, plus a Russian Telegram teaser.

Detail: the post answers what readers of
@nn_for_science actually asked (https://t.me/nn_for_science/2756, 16 comments, fetched live with
`chappe comments read`, see `QUESTIONS.md`). It must show how to ride a swarm *the way we do with
Starling*, with real commands, and be honest about cost and failure modes.

Deliverables:
1. `docs/blog/swarm-riding-for-dummies.md` — English blog post, ~1800-2800 words.
2. `work/blog-swarm-riding/telegram-ru.md` — Russian Telegram teaser (<= 1000 chars) for @nn_for_science
   linking to the post.

## Audience questions to cover (cluster, every Q must map to a section)
- **Why at all / what is it** (Q1, Q9, Q14, Q15): 1 Claude vs 5? Clean context, cross-review.
- **How to steer, on Antigravity** (Q2, Q10c): concrete Antigravity + Starling flow.
- **Topology** (Q3, Q10b): beyond boss<->subordinate; persistent peers vs spawned subagents; AMS phases.
- **Framework for communication** (Q10a): hcom journal / shared board / dispatch / wait.
- **Tokens & cost** (Q4, Q11, Q13): coordination overhead, when 2-3 agents beat 20, budget rules.
- **Cheap/dumb models** (Q6, Q12, Q13): Sol/Opus leading Luna/Haiku/flash/qwen; where it works, where not.
- **Guardrails** (Q8): stop "x100 garbage" and regex hacks: acceptance tests, judge, counterfactuals, 2-strike.
- **Ready-made harness / git repo** (Q5, Q16): Starling install + first ride walkthrough.
- Q7 is a joke ("depends on the fabric") — may be used as color, not a section.

## Facts the post MAY use (anything else needs a source or a real repo file)
- AMS (https://agent-sciences.org/blog/ams/): 23 hardest ArXivMath problems: independent swarm 35% -> full
  phased system (explore apart, coupled build, independent judge) 78%.
- AMS: reading a peer every turn raised same-WRONG-answer agent pairs 11% -> 33% (groupthink).
- AMS: counterfactual checks cut undetected wrong edits 52.5% -> 27.5% (toy, 40 edits). Counterfactuals
  only, NOT a judge.
- METR Nov 2026 (Appendix J): swarms beat equal-token independent attempts on some tasks, hurt on others;
  self-invented success checks spread wrong assumptions; size alone did not help.
- Starling behaviour: only what is in this repo (README.md, .agents/skills/starling-swarm/SKILL.md,
  docs/swarm-work.md, docs/git-flight.md, COLLABORATION_LESSONS.md, docs/blog/agentic-swarms.md,
  film/swarm-riding/PROJECT_ROOM.md). Commands quoted must exist in `./starling`.
- Meta fact: this post itself was written by a Starling swarm (this room is the evidence).
- NOT allowed: invented benchmark numbers, invented quotes, bird-science numbers.

## Acceptance check (executable before "done")
1. `node work/blog-swarm-riding/check.mjs` exits 0: file exists, title line is
   `# Swarm Riding for Dummies`, 1800-3200 words, each of Q1-Q16 is referenced in the coverage table
   at the end, every `./starling <cmd>` quoted is a real subcommand.
2. Outside judge (zero authorship overlap) returns `VERDICT: ACCEPT`, including a counterfactual probe:
   the lead plants one false claim in a copy; the judge must catch it.
3. `./starling verify` exits 0.

## Models
(spawn assigned hcom handles; `--name` was not honoured)
- @lozi — Claude Code Opus 5.5 (explorer A; writer if picked)
- @luvo — Codex Sol (explorer B; writer if picked)
- @vuni — Codex Sol (explorer C)
- @peru — Claude Code Opus 5.5 (Russian Telegram teaser; 2-strike fallback writer)
- @taro — Claude Code Opus 5.5 high (outside judge, never writes, never explores)
- Antigravity flash is out of quota (429, resets in ~64h) — no flash birds this run.

## File ownership (disjoint)
- @lozi: `candidate-lozi.md`; @luvo: `candidate-luvo.md`; @vuni: `candidate-vuni.md` (all in work/blog-swarm-riding/)
- writer (winner): `docs/blog/swarm-riding-for-dummies.md`
- @peru: `work/blog-swarm-riding/telegram-ru.md`
- @taro: `work/blog-swarm-riding/judge.md`
- lead: `PROJECT_ROOM.md`, `QUESTIONS.md`, `check.mjs`, `planted.md`

## Work
| Task | Owner | State | Artifact |
|---|---|---|---|
| Fetch audience questions via chappe | lead | done #11833: 16/16 comments, coverage complete | work/blog-swarm-riding/QUESTIONS.md |
| Brief + acceptance check script (v1–v3) | lead | done #26552: judge re-ran check.mjs, exit 0 | work/blog-swarm-riding/check.mjs |
| Explorer A/B/C: independent outlines | @lozi, @luvo, @vuni | done #11939: drafted apart (#11883, #11907, #11939) | work/blog-swarm-riding/candidate-lozi.md |
| Draft v1 & v2 standalone essay | @lozi | superseded #24957: v1 (#12145) & v2 (#12254) superseded by v3 | work/blog-swarm-riding/post-v2-essay.md |
| Verify academic sources (v3) | @muse | done #20302: 8 verified, 2 narrowed | work/blog-swarm-riding/SOURCES-v3-academic.md |
| Verify practitioner cases (v3) | @muse | done #24997: 6 verified, 4 corrected, 2 cut, Nova X post recovered (#24511) | work/blog-swarm-riding/SOURCES-v3-practice.md |
| Outline v3 (management science backbone) | @lozi | done #20239 | work/blog-swarm-riding/outline-v3.md |
| Fix retro Codex-quota fallback to Claude | @muse | done #27260: 6454c4f2 + 57c591ec accepted by @nano (event ), merged into main | bridge/swarm-retro.mjs |
| Multi-day swarm token-spend analysis | @muse | done #26586: 19 tags, 81 birds + 71 subagents, 3.83B tokens (#26214) | work/blog-swarm-riding/TOKEN-ANALYSIS.md |
| Write v3 essay + empirical token section | @lozi | done #26552: judge ACCEPT on management science + token telemetry, 4397 words | docs/blog/swarm-riding-for-dummies.md |
| Coverage map for Q1–Q16 (outside post) | @lozi | done #26552: check.mjs pass | work/blog-swarm-riding/coverage.md |
| Teaser v3 (Russian Telegram post) | @muse | done #26304: 937 chars, judge ACCEPT (event 26508) | work/blog-swarm-riding/telegram-ru.md |
| Planted-mistake counterfactual probes (all rounds) | lead | done #26552: judge caught all planted claims via cmp | work/blog-swarm-riding/copy-a.md |
| Independent outside judge (all rounds) | @nano | done #26552: post ACCEPT (#26552), teaser ACCEPT (#26508), retro fix ACCEPT (#25744) | work/blog-swarm-riding/judge.md |
| Refresh audience questions via chappe (Q1–Q20) | lead | done #27389: 20 comments fetched (4 new: Q17–Q20) | work/blog-swarm-riding/QUESTIONS.md |
| Deep research cluster 1: architecture, topology & comms mechanics (Q1–3,5,9,10,14–16,20) | @muse | done #27907: 10 papers + 27,754 journal events | work/blog-swarm-riding/research-1-architecture-comms.md |
| Deep research cluster 2: token scaling, cheap/hybrid local LLMs & 8 phones (Q4,6,11–13,17,19) | @gona | done #28045: 21 papers + repo/edge math | work/blog-swarm-riding/research-2-models-hardware-cost.md |
| Deep research cluster 3: anti-regexp gaming & evaluating hard-to-measure goals (Q7,8,18) | @rafa | done #28053: 44 arXiv/23 DOIs checked + film/kappa/essay evidence | work/blog-swarm-riding/research-3-quality-unmeasurable-goals.md |
| Audit current essay vs Q1–Q20 & plan natural synthesis | @lozi | done #27739: 4 insertions + 10 cuts planned | work/blog-swarm-riding/gap-audit-20q.md |
| Synthesize deep research naturally into blog post + coverage.md | @lozi | done #28667: v4 accepted after 1 recount polish (#28632), 4676 prose words | docs/blog/swarm-riding-for-dummies.md |
| Outside judge + counterfactual on research-enriched essay & teaser | @nano | done #28667: ACCEPT, all 9 arXiv + Kerr + archive recounts + counterfactuals verified | work/blog-swarm-riding/judge.md |
| Explore hard benchmarks for stark solo-vs-swarm gap | @muse, @gona, @rafa | done #29121: explored apart (#28987, #29023, #29121); selected Anthropic perf take-home | work/hardbench/explore-rafa.md |
| Pre-register zero-hint hard benchmark & oracle | lead | done #29121: PROTOCOL.md frozen + score_perf_takehome.py baseline & tamper verified | work/hardbench/PROTOCOL.md |
| Run Arm x (Solo ×3), Arm y (Subagents), Arm z (Starling Swarm) | swarm | in progress | work/hardbench/STAGE2-REPORT.md |
| Independent zero-arm audit + counterfactual on hard benchmark | @nano | todo | work/hardbench/audit.md |
| Update repo benchmark docs + weave Stage 1 & 2 into blog post | @lozi | todo | docs/blog/swarm-riding-for-dummies.md |


## Decision (lead, 2026-12-05 09:13)
Winner: **candidate-lozi.md** (thesis: a swarm is separation, not headcount; start with 3, add a bird only when a
check says so; this post's own ride, failures included, is the running example). Grafts:
- from luvo: a concrete "first ride" block (`up --claude 1 --codex 1 --antigravity 0`, `dispatch --wait`, `git
  review` / `git merge --approved-by --sha`), and the line "a check that passes on the broken copy has failed as a check".
- from vuni: honest prerequisites (macOS/Linux, Node 22.5+, git 2.38+, a logged-in harness; Windows unsupported)
  and the "solo run at equal total tokens is the baseline" rule.
- Repo is NOT public yet (no git remote; release swarm still preparing it). Q16: say so honestly, use `<repo-url>`.
- Do not mention the literal Antigravity-in-hcom command strings (check.mjs bans them); phrase as "Antigravity birds run only in Google's official app".

## Incident (09:27)
Host restart stopped every bird and the bridge. Lead restored PATH, restarted the bridge (`up --restart-bridge`),
resumed @lozi with context. @peru and @taro did not resume: replaced by fresh birds @zero (Codex Sol, teaser) and
@nano (Claude Opus 5.5 high, outside judge; zero authorship overlap).


## Founder direction v2 (2026-12-05 09:45)
"I want a blog post that is coherent and self-sufficient and doesn't literally quote questions, but rather answers them naturally."
So: the post is a standalone essay for someone who never saw the Telegram thread. No quoted or paraphrased-as-quote
comments, no Q-numbers, no "readers asked", no coverage table. Every question is still answered, woven into a
natural argument with its own flow. v1 (FAQ form) is kept at work/blog-swarm-riding/post-v1-faq.md as raw material.
Acceptance: check.mjs v2 (enforces the above + coverage.md mapping Q1-Q16 to real headings) and judge ACCEPT.

## Founder direction v3 (2026-12-05 22:50)
Full notes: `founder-notes-v3.md` (verbatim). Core line, marked key by the founder:
**"Let agents try things their own way. When one figures something out, help the others build on it."**
Human language. Management science is the backbone (Lawrence & Lorsch, March, Galbraith, Bernstein/Shore/Lazer,
Mason & Watts, Facts and Figuring, transactive memory, Carlile, Heath & Staudenmayer, Puranam); swarm research
(AMS, METR) supplies evidence and limits; practitioner cases (Orrow, Spacesheep, EOS) as case accounts.
Every study claim must be verified in SOURCES-v3-*.md before the post may use it. Nova Spivack's linked X post (2129264332483776961) WAS recovered and verified by @muse (#24511, see SOURCES-v3-practice.md #4). Sessionpipe is a product decision, not blog material.
v2 essay kept at post-v2-essay.md; Starling commands/facts verified there remain usable.


## Repo update (2026-12-06 09:27 — read existing posts & v0.1.0 release!)
1. **Starling v0.1.0 IS NOW PUBLIC** at `https://github.com/crimeacs/starling` (`README.md`, `docs/launch/release-notes-v0.1.0.md`). Do NOT say "the repository is not public yet" or `<repo-url>`! Quote the real URL, `./starling demo` (scripted demo replay, no logins), `Node 22.13+`, `git 2.38+`, and `./install.sh` (downloads checksum-verified hcom binary on macOS/Linux, falling back to Rust cargo build).
2. **Existing docs/posts read so v3 complements rather than repeats verbatim:**
   - `docs/blog/agentic-swarms.md` & `work/blog-agentic-swarms/post.md`: cover basic definitions, Anthropic's 90.2% / 15x tokens / 80% BrowseComp variance, Cemri et al. 14 failure modes, OpenAI Swarm/Agents SDK, METR July 2026 `zzHELP_...` folder story (also in `README.md` "Why there is a help board").
   - `docs/riding-a-swarm.md`: 168-line concise reference doc for the 5 habits using the offline-notes example. Our blog post `docs/blog/swarm-riding-for-dummies.md` is the full flagship essay: richer narrative, practitioner cases (Orrow, Spacesheep, EOS), worked three-agent production bug story, honest limits/costs/cheap models, answers to all 16 audience questions woven naturally, and concrete Starling v0.1.0 walkthrough (including `finding --evidence --doubt`, `who`, `ask --human` / `escalate`, and `end` discoveries-that-traveled from `docs/findings.md`). Avoid copying `docs/riding-a-swarm.md` sentences verbatim.

## Lead decisions for v4 synthesis (2026-12-06 12:04)
1. **Authorized sources:** Every Level-A / VERIFIED source and own-archive calculation in `research-1-architecture-comms.md` (@muse), `research-2-models-hardware-cost.md` (@gona), and `research-3-quality-unmeasurable-goals.md` (@rafa) is authorized for the post, subject to all caveats & corrections stated in those three files!
2. **Mandatory fixes caught by the researchers:**
   - Fix l.156–158 AMS counterfactual wording (@rafa catch #3): AMS's `52.5% -> 27.5%` counterfactuals tested the *edit* (flipping one fact on a labelled receipt to tell the edit apart from a plausible alternative), NOT planting a mistake for a judge! Keep both ideas distinct.
   - Replace the unconditional Q13 claim ("one strong agent thinking longer beats five... a thousand cheap agents won't escape a loop") with the verified conditional picture (@gona Q13: Brown et al. 2024 Large Language Monkeys `15.9% -> 56%` at 250 samples WITH unit tests vs plateauing after ~100 votes without a verifier; Olausson et al. 2023 self-repair bottlenecked by self-feedback; Snell et al. 2024 & Kim et al. 2025 `+80.8%` decomposable vs `-70.0%` sequential).
   - Do NOT quote `docs/benchmark-results.md` (uncommitted and rejected by `@vbjudge` on two columns!). Keep `"still our benchmark plan"`.
   - Do NOT quote `<5 ms /api/wait` (`@muse` warning #1; if citing local SQLite WAL speed, use only what `@muse` verified or omit raw ms).
   - Do NOT say `87%` catch rate for the film (`@rafa` catch #1: `87%` was the single planted wrong graphic for `78%`, caught 1/1).
   - For self-preference bias, cite Panickssery et al. 2024 / Wataoka et al. 2024, NOT Zheng et al. MT-Bench (which only established position & verbosity bias).
3. **Word budget & check.mjs:** `check.mjs` now counts prose ONLY (excluding `## Sources` and fenced code blocks) with a `2200..4700` ceiling (currently ~4,114 prose words before cuts!). Apply your ~370-word tightening cuts from `gap-audit-20q.md` §3 so the four natural insertions (`### When there is no test to pass` for Q18+Q8; `### Under the hood` for Q20+Q10; hybrid/local cascade + 1–2 sentence Q17 reality check for Q19+Q6+Q12+Q17, stating plainly Starling does not run local models today; and conditional test-time compute for Q13 + sparse pair communication `32/210` in `mmofstrat` + `37%` REJECT rate `107/288` verdicts) keep the post lean, vivid, and around ~4,200–4,500 prose words!
