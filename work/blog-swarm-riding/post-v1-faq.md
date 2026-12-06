# Swarm Riding for Dummies

*Starling team · December 2026*

We asked the readers of [@nn_for_science](https://t.me/nn_for_science/2756) what they wanted to understand
about agent swarms. Sixteen comments came back. One of them was a joke: "depends on the fabric, depends on the
details" (Q7). It is also the most accurate answer in the thread. With swarms, the fabric is the check: what
you decided "finished" means before anyone started. Everything else in this post hangs off that.

Our short answer to the other fifteen: **a swarm is not more agents, it is separation.** Agents explore in
separate contexts, one small team builds, and a judge who never wrote a line decides. Start with three agents.
Add one only when a check tells you that you need it.

This post was itself written by a Starling swarm, and we use that ride as the running example, including the
parts that went wrong. Our earlier post, [What agentic swarms are](agentic-swarms.md), covers the background
and the research. This one is practical.

## Why bother: one Claude or five?

"What is this and why do I need it?" (Q1, Q9). "What is the difference between one Claude doing the task and
five, apart from speed and tokens?" (Q14). A reader answered that one before we could (Q15): one Claude on a
big task drifts, so they split code, tests and review between agents, "so at least they catch each other's
mistakes".

That is most of it. A swarm buys you three things that one agent cannot do to itself:

1. **A clean context per job.** The agent writing tests has not spent two hours convincing itself the code is
   right.
2. **Independent drafts.** Two agents that never saw each other's work do not share each other's blind spot.
3. **Review by a non-author.** The checker was not in the room when the mistake was made.

Speed is not on that list. Five agents are not five times faster, and they always cost more tokens than one.
What you are buying is judgement that one context cannot give itself.

The research says the organisation matters more than the headcount. In
[Agent Management Science](https://agent-sciences.org/blog/ams/) (AMS), on the 23 hardest ArXivMath research
problems, a swarm of independent agents solved 35%. The full phased system solved 78%: explore apart, build
together, judge independently. Same model, same problems. The difference was how the agents were organised.

Here is what that looked like for this post. Three explorers (@lozi on Claude Code Opus 5.5, @luvo and @vuni on
Codex Sol) each drafted an outline without reading the others. The lead, running in Antigravity, picked one and
grafted two good ideas from the losers. (Starling calls each agent session a *bird*.) One bird writes the post. A separate bird, @nano (Claude Code Opus 5.5),
wrote nothing and judges it. @zero (Codex Sol) writes the Russian teaser. The kick-off was one command:

```bash
./starling ams explore @lozi @luvo @vuni --thread blog-explore -- "<brief + questions>"
```

## Topology is phases, not an org chart

"How do you build the topology of a swarm? Gemini 4 Hydrogen can't think of a chain longer than 2-3 agents and
falls back to boss and subordinate" (Q3).

Don't ask a model to invent the topology. Left to itself, almost any model draws a boss with subordinates,
because that is what the training data is full of. Put the topology in the tool instead, and let it change by
phase, the way AMS does:

1. **Explore apart.** Each explorer works alone and argues against its own first idea before proposing a
   candidate. AMS measured why: when agents read a peer's work every turn, the share of agent pairs agreeing on
   the *same wrong* answer rose from 11% to 33%. Talking spreads bad ideas as well as good ones.
2. **Build together.** Only the winning candidate and a pruned brief go to the build team, not the discarded
   ideas.
3. **Judge from outside.** The judge has no stake in the work.
4. **Re-delegate after two strikes.** A builder rejected twice in a row hands the slice to a fresh bird in a
   different harness.

Starling enforces the parts that are easy to cheat on. `./starling ams prove` sends the builder one
`--candidate`. `./starling ams judge` refuses a judge who contributed to the thread, and, while another peer is available,
it blocks a third round for an executor with two consecutive rejections until you run
`./starling ams redelegate`.

```bash
./starling ams prove @writer --thread blog-write --candidate "<winning outline>" -- "<pruned brief>"
./starling ams judge @nano --thread blog-write --artifact docs/blog/post.md --check "<test + counterfactual>" -- "<submission>"
./starling ams redelegate --thread blog-write -- "<context + the judge's objection>"
```

**Persistent peers or spawned subagents?** (Q10b) Use both, for different jobs. A Starling bird is a persistent
session in its own harness (Claude Code, Codex or Antigravity), with its own context, its own git branch and a
name on the board. Give persistent birds the roles that need memory and accountability: the writer, the judge,
the owner of a module. Each bird can still use its harness's native subagents (Claude Code's Agent tool,
Codex's `spawn_agent`, Antigravity's `invoke_subagent`) for disposable fan-out: "search these files", "list
every caller". A subagent reports back and disappears. A peer stays, and is answerable for what it did.

## The wire: how they talk

"Which framework should the communication run on, and how do you talk to the swarm?" (Q10a, Q10c)

Starling's birds talk over [hcom](https://github.com/aannoo/hcom), an MIT-licensed local message bus for coding
agents. A bridge reads hcom's event log and turns it into a live board in your browser. Everything stays on your
machine. On top of the bus there are four verbs:

```bash
./starling dispatch @luvo --thread blog-explore --task "outline" --artifact work/candidate-luvo.md -- "<brief>"
./starling wait --from luvo,vuni --thread blog-explore --timeout 90
./starling ask --thread parser-check -- "Who can check the parser against fixtures/legacy.json?"
./starling handoff @zero --thread blog-write --artifact docs/blog/post.md --facts "<verified facts>" --next "<next step>" -- "<summary>"
```

`dispatch` gives a named bird a slice. `wait` blocks until the reply arrives, so nobody burns tokens polling.
`ask` posts an open request that any available bird can claim. `handoff` passes work on with the facts and the
next step attached, so the receiver does not start from zero.

You talk to the swarm the same way. You are the human at the board: you set the goal, you read the threads, and
you say when something is finished. `./starling status` shows who is working, on what, with which model.
`./starling board` opens the board.

One rule does most of the work: **no free-for-all chat.** Each bird gets one slice, one set of files it owns and
one check. Q11 is right that ten agents negotiating with each other spend more than the task does. The answer
is not fewer messages for their own sake. It is messages with an owner and a purpose.

## Riding from Antigravity

"How do you steer it? Using Antigravity as the example" (Q2).

This post's lead ran in Antigravity, so here is that flow:

1. Open Antigravity in your Starling checkout and ask: *"use /starling-swarm to write the blog post in
   PROJECT_ROOM.md"*. The session you ask from becomes the lead.
2. The lead runs `./starling up` with the task. Starling records it as lead and brings up peer birds in Claude
   Code and Codex.
3. The lead opens the board with Antigravity's own browser. `./starling board --swarm <id> --url` gives it the
   address.
4. It dispatches slices, then launches `./starling wait ...` as an async command. Antigravity wakes the lead the
   moment a peer replies, so there is no timer and no polling.

Antigravity birds run only inside Google's official Antigravity app. Starling refuses to wrap them in a
third-party terminal. To add one as a worker:

```bash
./starling spawn antigravity --model flash --name <handle>
```

Then read the bird's real handle from `./starling status`, for the reason below.

What went wrong on this ride, honestly:

- **Antigravity flash was out of quota** (HTTP 429, about 64 hours until the reset). This swarm had no flash
  birds. The lead used Claude Code and Codex birds instead.
- **`--name` was not honoured at spawn.** We asked for one set of names and got others. The lead read the real
  handles from `./starling status` and wrote them into the project room.
- **The host restarted mid-run and every bird process stopped,** along with the bridge behind the board. The
  lead restarted the bridge and resumed the writer with its context. The original judge and teaser writer did
  not come back, so the lead replaced them with fresh birds, @nano and @zero. The newcomers could pick up
  because the brief, the ownership table and the candidates were files, not chat history.

That last point is worth keeping. A swarm whose state lives only in conversations dies with its processes.
Write the brief, the owners and the acceptance check into a file before anyone starts.

## Guardrails against x100 garbage

"How do you set them up so they don't do nonsense at x100 scale and nail everything down with regexps?" (Q8)

A swarm multiplies whatever process you give it, good or bad. Four guardrails keep the multiplier pointed the
right way.

**1. Write the check before anyone works.** For this post, the lead wrote `check.mjs` first. It fails the post
if the title is wrong, if it is outside 1800-3200 words, if any of Q1-Q16 is missing from the coverage table, or
if any quoted `./starling` command does not exist. METR's November 2026 swarm experiments (Appendix J) found
that when agents had to invent their own success checks, wrong assumptions spread. Do not let the team define
"done".

**2. The check is the floor, not the bar.** Our `check.mjs` is itself a pile of regexps, which is exactly your
complaint. It catches the dumb failures and cannot tell good prose from bad. So above it sits an outside judge.

**3. Test the judge with a planted mistake.** The lead plants one false claim in a copy of the post and gives it
to the judge along with the real one. If the judge accepts the broken copy, the judging is broken, whatever it
says about the real work. A check that passes on the broken copy has failed as a check. This is the
counterfactual idea from AMS: in a small toy test of 40 edits, counterfactual checks cut undetected wrong edits
from 52.5% to 27.5%. Judges do reject. The judge on our earlier film project returned REJECT for audio gaps
before it accepted a later cut.

**4. Merge reviewed bytes only.** For code, every bird works on its own git branch in its own worktree, and
nothing reaches `main` without an approver who is not the author:

```bash
./starling git review @builder
./starling git merge @builder --approved-by @judge --sha <reviewed sha>
```

The merge is refused if the approver is the bird itself, or if the bird committed again after review. The judge
approves a commit, not a description of one. Details are in [git-flight](../git-flight.md).

## Tokens: where they go and when to stop

"EGM + Superpowered + Swarm is a bomb for review and fixes, but it eats tokens like crazy. One weekly limit on a
trial pro is not enough for one small but hard maths task" (Q4). "Ten agents trying to agree spend more than the
task itself; 2-3 agents with clear roles work more reliably than a hive of 20" (Q11). "How do you get efficiency
without wasting tokens?" (Q13)

The overhead goes to four places: briefs, replies, a judge rereading everything, and retries. You cannot make it
zero. You can stop paying for things that add nothing:

- **Do not add birds without a check.** METR found that size alone did not help; some tasks got worse with
  swarms.
- **Wait, don't poll.** `./starling wait` blocks until a reply arrives.
- **Prune between phases.** The builder gets the winner, not every abandoned idea.
- **Raise effort before adding birds.** On a hard serial problem, one strong agent at higher reasoning effort is
  often a better buy than five agents rereading the same context and waiting on the same decision.
- **Use more than one account.** Each harness draws on its own subscription. When a bird hits a confirmed quota
  failure, Starling grounds it and its claimed work can return to the queue for a bird from another provider. The
  board shows a weekly balance when the harness reports a current seven-day window.

For the case in Q4, a hard maths change on a single trial-pro weekly limit: do not spread it across a swarm on
the same account. Every extra agent draws on that one limit and rereads the same context. Give the hard serial
reasoning to one strong agent at higher effort, and spend swarm tokens only on slices with their own check:
running the tests, reviewing the diff, reproducing a failure. If you have a second harness, its account is a
second budget.

The baseline is a solo run at equal total tokens. Until a swarm beats that on accepted work, it has not earned
its cost. We have not finished that measurement for Starling ourselves; [the benchmark plan](../benchmark-plan.md)
is how we will run it, and we will publish the result either way. We did not measure the tokens this post cost,
so we will not guess a number.

## Cheap and dumb models

"Can you get decent quality from non-frontier models, DeepSeek flash or similar?" (Q6) "How do you get value from
lots of dumb agents, say Sol managing free qwen?" (Q12) "You can run thousands of Lunas that go in circles and
never solve the task, or one card that thinks longer and gets out of the loop" (Q13).

Cheap models are good at narrow, repeatable slices with a check they can run: generate fixture rows, check each
file against a rule, rerun a test suite and report the failures. They are bad at open questions with no ground
truth, and they are worst when they talk to each other. The AMS groupthink result (11% to 33% shared wrong
answers) was measured on teams of small open models reading each other every turn.

So: a strong model decides, cheap models execute narrow slices, and something other than a cheap model judges.
Ask Starling which model fits which job:

```bash
./starling models --task "generate CSV fixture rows"
./starling work add --swarm <id> -- "Generate 20 fixture rows for quoted commas. Check: node --test test/csv.test.mjs"
```

`./starling models` reads each harness's local catalog. It maps fast models (Codex Luna, Claude Haiku,
Antigravity flash) to high-volume simple work, and it keeps frontier advisors (Fable, Astra) out of the worker
pool. `./starling work add` queues a bounded slice that any eligible bird can claim.

Thousands of Lunas going in circles is a real failure, and adding more Lunas does not fix it. More birds do not
escape a bad premise; they share it. Starling's answer is the two-strike rule: after two rejections, the slice
moves to a different harness, not to another copy of the same one.

On qwen and DeepSeek: Starling drives Claude Code, Codex and Antigravity. We have not measured qwen or DeepSeek
in it, so we have no number to give you.

## Sit down and ride: the repo

"Is there a ready-made harness so you can just sit down and go?" (Q5) "If there's a working git repo, that would
be great" (Q16).

Starling is that harness. Honest status first: **the repository is not public yet.** A separate swarm is
preparing the release. Below, `<repo-url>` stands for the address it will have.

You need macOS (Linux should work but is untested; Windows is not supported), Node 22.5 or newer, git 2.38 or
newer, and at least one harness you are already logged in to (Claude Code or Codex). Rust is needed once, to
build the message bus.

```bash
git clone <repo-url> starling && cd starling
./install.sh                     # checks tools, builds hcom, runs the tests
./starling doctor                # every missing piece, with its fix
./starling models --task "Fix quoted CSV fields"
```

A first ride on your own repo, with one Claude Code bird and one Codex bird:

```bash
./starling up --swarm csv-ride --dir ~/code/myapp --claude 1 --codex 1 --antigravity 0 \
  --label "CSV fix" --goal "Quoted CSV fields import correctly; node --test passes"
./starling board --swarm csv-ride
./starling status --swarm csv-ride        # read the real handles here
./starling dispatch @builder --thread csv-repro --wait --timeout 90 -- "Reproduce the bug with a failing test. Report expected vs actual."
./starling git review @builder --root ~/code/myapp
./starling git merge @builder --root ~/code/myapp --approved-by @reviewer --sha <reviewed sha>
./starling end --swarm csv-ride
```

`--antigravity 0` adds no Antigravity workers. The session you start from still leads. The `git` commands take
`--root` when the swarm works in a repo other than the Starling checkout. Before the first
dispatch, write the owner, the allowed paths and the acceptance command into `PROJECT_ROOM.md`. Run
`./starling verify` before you call anything done.

## When NOT to use a swarm

If the task fits in one context and you can check the result yourself in a minute, use one agent. A swarm
spends tokens on briefs, replies and a judge who rereads everything. For a localised bug with a fast, decisive
test, that is pure overhead.

Do not use a swarm when there is no check. Without an executable definition of "done", more agents just
agree faster on the wrong thing. Do not use one for a hard serial problem where every step waits on the last.
Give one strong agent more budget instead.

Use a swarm when the work splits into slices that can each be checked, when an independent review is worth
paying for, or when one account's quota will not cover the job. Start with a builder and a reviewer. Add an
explorer when two plausible approaches survive. Add more birds only when the check says the work is accepted
and the queue is still full.

## The strongest objection to this post

A blog post is a weak demo. METR found swarms beat equal-token independent attempts on some tasks and hurt on
others, and that wrong assumptions spread when agents had to invent their own success checks. Prose is hard to
check. Six roles writing a few thousand words proves the cost more than the value.

We agree. The ride is here to show the mechanics: how explorers were kept apart, why the judge is outside, and
what broke. The evidence that organisation matters is AMS's, on maths problems with right answers. For your own
work, pick a task with a test, run it solo and as a swarm at the same token budget, and believe whichever one
gets more work accepted.

## What you asked: coverage

| Question | Short version | Section |
|---|---|---|
| Q1 | Why work with swarms at all? | Why bother: one Claude or five? |
| Q2 | How to steer, on Antigravity? | Riding from Antigravity |
| Q3 | How to build topology beyond boss and subordinate? | Topology is phases, not an org chart |
| Q4 | Token burn, weekly limits | Tokens: where they go and when to stop |
| Q5 | Is there a ready-made harness? | Sit down and ride: the repo |
| Q6 | Decent quality from non-frontier models? | Cheap and dumb models |
| Q7 | "Depends on the fabric" | Opening: the fabric is the check |
| Q8 | Stop x100 nonsense and regexp hacks | Guardrails against x100 garbage |
| Q9 | What is it and why? | Why bother: one Claude or five? |
| Q10 | Comms framework; persistent peers vs subagents; steering | The wire; Topology; Riding from Antigravity |
| Q11 | Coordination cost; 2-3 agents beat 20 | Tokens; The wire; When NOT to use a swarm |
| Q12 | Value from many dumb agents | Cheap and dumb models |
| Q13 | Efficiency; thousands of Lunas vs one long think | Tokens; Cheap and dumb models |
| Q14 | One Claude vs five | Why bother: one Claude or five? |
| Q15 | Clean context; split code, tests, review | Why bother: one Claude or five? |
| Q16 | A working git repo | Sit down and ride: the repo |
