# Candidate (lozi): outline for "Swarm Riding for Dummies"

## 1. Thesis

**A swarm is not more agents, it is separation: contexts that explore apart, one team that builds, and a judge
who never wrote a line. Start with three birds, add one only when a check says you need it, and here is the
exact ride that produced this post.**

Why: the commenters found half of it (Q15 split code/tests/review; Q11 says 2-3 clear roles beat 20). The post
agrees, then shows what they miss (phases, outside judge, check first) with real commands. This post's own swarm
is the running example, failures included. Link `docs/blog/agentic-swarms.md` once; do not repeat it.

## 2. Outline (every Q mapped)

1. Opener: "depends on the fabric" (Q7) - the fabric is the check.
2. Why bother: 1 Claude vs 5 (Q1, Q9, Q14, Q15) - clean contexts, independent drafts, review by a non-author.
3. Topology is phases, not an org chart (Q3, Q10b) - persistent peers vs spawned subagents.
4. The wire (Q10a, Q10c) - hcom + `dispatch`/`wait`/`ask`/`handoff` + the board.
5. Riding from Antigravity (Q2) - concrete flow and what broke this run.
6. Guardrails against x100 garbage (Q8).
7. Tokens (Q4, Q11, Q13) - where the overhead goes; three quotas instead of one.
8. Cheap and dumb models (Q6, Q12, Q13).
9. Sit down and ride: the repo (Q5, Q16).
10. When NOT to use a swarm.
11. Coverage table: what you asked (Q1-Q16).

## 3. Strongest concrete answers (drafts)

**Q14/Q15, "what's the difference between 1 Claude and 5?"** One agent grades its own homework with the same
context that made the mistake. Here three explorers drafted outlines apart, the lead picked one,
and @taro, who wrote nothing, judges. The difference is not five times the typing; the checker was not in the room. Kick it off with
`./starling ams explore @lozi @luvo @vuni --thread blog-explore -- "<brief>"`.

**Q3/Q10b, topology and persistent vs spawned.** Do not ask a model to invent a topology; it will draw a boss
and subordinates (Q3 saw this from Gemini 4 Hydrogen). Fix the topology by phase in the tool:
`./starling ams prove @writer --candidate "<winner>"` passes only the winner, and `./starling ams judge @taro`
is refused if the judge contributed to the thread. Persistent birds (own harness, branch, context) hold roles
needing memory and accountability: writer, judge. Native subagents (Agent tool, `spawn_agent`,
`invoke_subagent`) do disposable fan-out.

**Q2, riding from Antigravity.** Open Antigravity in the Starling folder and ask "use /starling-swarm to ...";
it becomes lead and runs `./starling up --task "..."`. It blocks on `./starling wait --from luvo,vuni --thread
blog-explore --timeout 90` as an async command and wakes when a peer answers, no polling. Antigravity birds run only inside Google's own app (`./starling spawn antigravity --model flash`).
Honest note from this run: flash hit a 429 with ~64h to reset, so this swarm had no flash birds, and `--name`
was not honoured at spawn. The lead routed around both with `./starling status`.

**Q8, stopping x100 garbage.** Write the check before anyone works: here `check.mjs` fails the post if a quoted
`./starling` subcommand does not exist. That check is itself a regex, so it is only the floor:
above it sits an outside judge, tested with one planted false claim (`planted.md`). The film swarm's judge
returned REJECT for audio gaps before accepting. For code:
`./starling git merge @bird --approved-by @judge --sha <reviewed sha>` refuses self-approval and any commit
made after review.

**Q6/Q12/Q13, cheap models and "thousands of Lunas".** `./starling models --task "..."` maps fast models
(Luna, Haiku, flash) to high-volume, simple, repeatable slices and keeps frontier advisors (Fable, Astra) out of
the worker pool. Give a cheap bird a narrow slice with an executable check, queued via
`./starling work add --swarm <id> -- "<scope + check>"`. AMS's groupthink jump (11% -> 33% same wrong answer)
was measured on teams of small models reading each other: dumb agents talking more spread errors faster.
A stuck bird does not loop: after 2 rejections, `./starling ams redelegate` hands the slice to another harness.
Starling drives Claude Code, Codex and Antigravity only; we have no measurement for qwen or DeepSeek and say so.

## 4. When NOT to use a swarm

If the task fits in one context and you can check it yourself in a minute, use one agent; a swarm spends
tokens on briefs, replies and a judge re-reading everything. Q11 is right that 10 negotiating agents cost more
than the work, so Starling has no free-for-all chat: one slice, one owned file, one check per bird. Do not add birds when the check is missing (METR: self-invented success checks spread
wrong assumptions; size alone did not help). Do add a second harness when one quota runs dry (Q4): a quota
failure grounds that bird and its claimed work returns to the queue for another provider. We have not yet
measured Starling against one agent at equal budget; `docs/benchmark-plan.md` is that test, and we will say so.

## 5. Devil's advocacy against my own angle

The strongest objection: **a blog post is a weak demo.** METR found swarms help on decomposable, *verifiable*
tasks, and prose is neither. Q4's reader has a +20k/-5k math diff; seeing six frontier agents write 2,500 words
proves cost, not value, and "start with three" undersells the AMS result. Mitigation: the meta example is a thread,
not the proof; lead with AMS/METR and a code example (reviewed-sha merge). Publish this run's real tokens if
measurable, else say they were not measured.

**Fallback:** a straight FAQ, 16 questions in 8 clusters, each under 150 words with one command. Less story,
surest coverage, easiest to skim.

## Notes for the lead (verified against `check.mjs`)

- `./starling doctor` is real but missing from `check.mjs`'s known set: add it, or don't quote it.
- `check.mjs` bans the literal strings for wrapping Antigravity in hcom; a sentence like "never run hcom agy"
  would fail it. Phrase the rule without the command.
- README's clone line is `<repo-url>`: Q16 needs the real public URL, or an honest "not public yet".
