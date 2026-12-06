# Swarm Riding for Dummies

*Starling team · December 2026*

An agent swarm is a team of AI coding agents working on one goal at the same time. Each agent is a full
session in its own harness (Claude Code, Codex or Antigravity), with its own context, and they talk to each
other directly instead of only through one boss, though one of them usually leads. In Starling we call each of those sessions a *bird*, and the human
who sets the goal and decides when the work is finished rides the swarm.

The usual pitch for swarms is headcount: more agents, more work, faster. This essay argues the opposite. **A
swarm is worth running for its separation, not its size.** Agents explore in separate contexts, one small team
builds, and a judge who never wrote a line decides. Start with two birds, a builder and a reviewer, and add one only when a check
says you need it. Every later section, from topology to tokens to cheap models, follows from that one idea.

Our earlier post, [What agentic swarms are](agentic-swarms.md), covers the background and the research. This
one is about how to actually ride one.

## Separation, not headcount

Why work with several agents when one Claude can do the whole task? Not for speed. Five agents are not five
times faster, and they always cost more tokens than one. What you are buying is something one agent cannot do
to itself.

One agent on a big task drifts. Its context fills with its own earlier decisions, and by the time it writes the
tests it has spent hours convincing itself the code is right. Some people who run agents seriously arrive at the same
fix on their own: put code, tests and review in different agents, so that at least they catch each other's
mistakes. That instinct is correct, and it generalises into three things a swarm gives you:

1. **A clean context per job.** The agent writing tests did not write the code.
2. **Independent drafts.** Two agents that never saw each other's work do not share each other's blind spot.
3. **Review by a non-author.** The checker was not in the room when the mistake was made.

The research says organisation matters more than numbers. In
[Agent Management Science](https://agent-sciences.org/blog/ams/) (AMS), on the 23 hardest ArXivMath research
problems, a swarm of independent agents solved 35%. A phased system, where agents explore apart, build
together and are judged independently, solved 78%. Same model, same problems. Only the organisation changed.

That also settles the half-joking answer anyone gets when they ask how to make a swarm work: it depends. It
does. It depends on the check. Before any bird starts, someone has to write down what "finished" means in a
form that can be run. A swarm with a good check multiplies good work. A swarm without one multiplies whatever
the first confident agent believed.

## Shape the swarm by phase, not by org chart

If separation is the point, the next question is how to arrange the agents. Ask a model to design the topology
and it will almost always draw a boss with subordinates, sometimes a chain of two or three. That is what its
training data is full of. Do not let the model invent the shape. Put the shape in the tool, and let it change
with the phase of the work, the way AMS does:

1. **Explore apart.** Each explorer works alone and argues against its own first idea before proposing a
   candidate. AMS measured why this matters: when agents read a peer's work every turn, the share of agent
   pairs agreeing on the *same wrong* answer rose from 11% to 33%. Talking spreads bad ideas as well as good
   ones.
2. **Build together.** Only the winning candidate and a pruned brief go to the build team. The discarded ideas
   stay behind.
3. **Judge from outside.** The judge has no stake in the work and did not take part in it.
4. **Re-delegate after two strikes.** A builder rejected twice in a row hands the slice to a fresh bird in a
   different harness, instead of trying a third time.

Starling enforces the parts that are easy to cheat on. `./starling ams prove` sends the builder one
`--candidate`. `./starling ams judge` refuses a judge who contributed to the thread, and, while another peer is
available, it blocks a third round for an executor with two consecutive rejections until you run
`./starling ams redelegate`.

```bash
./starling ams explore @ana @ben @cy --thread design -- "<problem + acceptance check>"
./starling ams prove @builder --thread design --candidate "<winning approach>" -- "<pruned brief>"
./starling ams judge @judge --thread design --artifact <path> --check "<test + counterfactual>" -- "<submission>"
./starling ams redelegate --thread design -- "<context + the judge's objection>"
```

This essay was produced that way. Three explorers on two different harnesses drafted outlines without reading
each other. The lead picked one and grafted two good ideas from the others. One bird wrote, and a bird that
wrote nothing judged. The judge rejected the first draft because it credited a finding to the wrong source.
That rejection is the system working, not failing.

### Persistent peers and disposable subagents

There are two ways to get more than one agent, and they are good at different things. A Starling bird is a
persistent session in its own harness, with its own context, its own git branch and a name on the board. Give
persistent birds the roles that need memory and accountability: the writer, the judge, the owner of a module.

Each bird can also use its harness's native subagents (Claude Code's Agent tool, Codex's `spawn_agent`,
Antigravity's `invoke_subagent`) for disposable fan-out: search these files, list every caller of this
function. A subagent reports back and disappears. A peer stays, and is answerable for what it did. A good swarm
uses both: a few persistent peers, each free to spawn short-lived helpers.

## How the birds talk

Peers need a way to talk that does not turn into a meeting. Starling's birds use
[hcom](https://github.com/aannoo/hcom), an MIT-licensed local message bus for coding agents. A bridge reads
hcom's event log and turns it into a live board in your browser. Everything stays on your machine. On top of the
bus there are four verbs:

```bash
./starling dispatch @builder --thread parser --task "fix" --artifact src/parser.js -- "<brief + check>"
./starling wait --from builder,tester --thread parser --timeout 90
./starling ask --thread parser -- "Who can check the parser against fixtures/legacy.json?"
./starling handoff @tester --thread parser --artifact src/parser.js --facts "<verified facts>" --next "<next step>" -- "<summary>"
```

`dispatch` gives a named bird a slice. `wait` blocks until the reply arrives, so nobody burns tokens polling.
`ask` posts an open request that any available bird can claim. `handoff` passes work on with the facts and the
next step attached, so the receiver does not start from zero.

You talk to the swarm the same way. You set the goal, you read the threads, and you say when something is
finished. `./starling status` shows who is working, on what, with which model. `./starling board` opens the
board.

One rule does most of the work here: **no free-for-all chat.** Each bird gets one slice, one set of files it
owns and one check. A room of agents negotiating freely can spend more on agreeing than on the task: METR observed
that swarms "tend towards overcommunication, propagating bad assumptions without proper skepticism". The fix
is not fewer messages for their own sake. It is messages that have an owner and a purpose.

## Leading from Antigravity

Any of the three harnesses can lead. The lead for this essay ran in Antigravity, so here is that flow:

1. Open Antigravity in your Starling checkout and ask it to *"use /starling-swarm"* for your task. The session
   you ask from becomes the lead.
2. The lead runs `./starling up` with the task. Starling records it as lead and brings up peer birds in Claude
   Code and Codex.
3. The lead opens the board in Antigravity's own browser. `./starling board --swarm <id> --url` gives it the
   address.
4. It dispatches slices, then launches `./starling wait ...` as an async command. Antigravity wakes the lead
   the moment a peer replies, with no timer and no polling.

Antigravity birds run only inside Google's official Antigravity app; Starling refuses to wrap them in a
third-party terminal. To add one as a worker, spawn it and then read its real handle from `./starling status`:

```bash
./starling spawn antigravity --model flash --name <handle>
```

The real handle matters because things go wrong, and they did on this run. Antigravity flash was out of quota
(HTTP 429, about 64 hours until the reset), so the swarm ran without flash birds. The names requested at spawn
were not honoured, so the lead read the real handles from `./starling status`. Then the host restarted and
every bird stopped, along with the bridge behind the board. The lead restarted the bridge and resumed the
writer with its context. The original judge and teaser writer did not come back and were replaced by fresh
birds.

The newcomers could pick up because the brief, the ownership table and the candidates were files, not chat
history. A swarm whose state lives only in conversations dies with its processes. Write the goal, the owners and
the acceptance check into a file such as `PROJECT_ROOM.md` before anyone starts.

## Keeping it honest

A swarm multiplies whatever process you give it. Without guardrails, that means a hundred agents producing
nonsense at scale, or agents that pass every test by pattern-matching their way around it. Four guardrails
keep the multiplier pointed the right way.

**Write the check before anyone works.** For this essay the lead wrote a script first. It fails the post if
the title is wrong, if the length is out of range, or if any quoted `./starling` command does not exist. METR's
November 2026 swarm experiments (Appendix J) found that when agents had to invent their own success checks,
wrong assumptions spread. Do not let the team define "done".

**Treat the check as the floor, not the bar.** That script is itself a pile of regular expressions. It catches
dumb failures and cannot tell good prose from bad. So above it sits an outside judge.

**Test the judge with a planted mistake.** The lead plants one false claim in a copy of the work and gives the
judge both copies. If the judge accepts the broken copy, the judging is broken, whatever it says about the real
work. A check that passes on the broken copy has failed as a check. This is the counterfactual idea from AMS: in
a small toy test of 40 edits, counterfactual checks cut undetected wrong edits from 52.5% to 27.5%. Judges do
reject. The judge on our earlier film project returned REJECT for audio gaps before it accepted a later cut.

**Merge reviewed bytes only.** For code, every bird works on its own git branch in its own worktree, and nothing
reaches `main` without an approver who is not the author:

```bash
./starling git review @builder
./starling git merge @builder --approved-by @judge --sha <reviewed sha>
```

The merge is refused if the approver is the bird itself, or if the bird committed again after review. The judge
approves a commit, not a description of one. Details are in [git-flight](../git-flight.md).

## What it costs

Separation is not free, and the bill is real. Stack a few agent frameworks for review and fixes and you can burn
a whole weekly subscription limit on one small but hard maths change. The overhead goes to four places: briefs,
replies, a judge rereading everything, and retries. You cannot make it zero. You can stop paying for things that
add nothing:

- **Do not add birds without a check.** METR found swarms beat equal-token independent attempts on some tasks
  and hurt on others, and that size alone did not help.
- **Wait, don't poll.** `./starling wait` blocks until a reply arrives.
- **Prune between phases.** The builder gets the winner, not every abandoned idea.
- **Raise effort before adding birds.** On a hard serial problem, one strong agent at higher reasoning effort is
  often a better buy than five agents rereading the same context and waiting on the same decision. A thousand
  agents going in circles do not escape a loop that one agent thinking longer might.
- **Use more than one account.** Each harness draws on its own subscription. When a bird hits a confirmed quota
  failure, Starling grounds it, and its claimed work can return to the queue for a bird from another provider.
  The board shows a weekly balance when the harness reports a current seven-day window.

So for a hard maths change on a single weekly limit, do not spread the work across a swarm on that account.
Every extra agent draws on the same limit and rereads the same context. Give the serial reasoning to one strong
agent at higher effort, and spend swarm tokens only on slices with their own check: running the tests,
reviewing the diff, reproducing a failure. A second harness is a second budget.

The baseline is a solo run at equal total tokens. Until a swarm beats that on accepted work, it has not earned
its cost. We have not finished that measurement for Starling ourselves; [the benchmark plan](../benchmark-plan.md)
is how we will run it, and we will publish the result either way. We did not measure what this essay cost in
tokens, so we will not guess a number.

### Where cheap models fit

The obvious way to cut cost is cheaper models: a frontier model directing a crowd of small or free ones. That
works for narrow, repeatable slices with a check the cheap model can run: generate fixture rows, check each file
against a rule, rerun a test suite and report the failures. It fails on open questions with no ground truth,
and it fails worst when the cheap models talk to each other. The AMS groupthink result (11% to 33% shared wrong
answers) was measured on teams of small open models reading each other every turn.

So the division of labour is: a strong model decides, cheap models execute narrow slices, and something other
than a cheap model judges. Starling will tell you which model fits which job:

```bash
./starling models --task "generate CSV fixture rows"
./starling work add --swarm <id> -- "Generate 20 fixture rows for quoted commas. Check: node --test test/csv.test.mjs"
```

`./starling models` reads each harness's local catalog. It maps fast models (Codex Luna, Claude Haiku,
Antigravity flash) to high-volume simple work, and it keeps frontier advisors (Fable, Astra) out of the worker
pool. `./starling work add` queues a bounded slice that any eligible bird can claim.

A crowd of cheap agents going in circles is a real failure mode, and adding more of them does not fix it. More
birds do not escape a bad premise; they share it. That is what the two-strike rule is for: after two rejections
the slice moves to a different harness, not to another copy of the same model. Starling drives Claude Code,
Codex and Antigravity. We have not measured open models such as qwen or DeepSeek inside it, so we have no
number to give for them.

## Your first ride

Starling is a ready-made harness for all of the above. Honest status first: **the repository is not public
yet.** A separate swarm is preparing the release. Below, `<repo-url>` stands for the address it will have.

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

`--antigravity 0` adds no Antigravity workers; the session you start from still leads. The `git` commands take
`--root` when the swarm works in a repo other than the Starling checkout. Before the first dispatch, write the
owner, the allowed paths and the acceptance command into `PROJECT_ROOM.md`. Run `./starling verify` before you
call anything done.

## When one agent is enough

Everything above argues for separation, which also tells you when not to bother. If the task fits in one context
and you can check the result yourself in a minute, use one agent. A swarm spends tokens on briefs, replies and a
judge who rereads everything. For a localised bug with a fast, decisive test, that is pure overhead.

Do not use a swarm when there is no check. Without a runnable definition of "done", more agents just agree
faster on the wrong thing. Do not use one for a hard serial problem where every step waits on the last; give one
strong agent more budget instead. METR found that size alone did not help, so there is no reason to start with a
hive of twenty. Begin with two birds with clear roles: a builder and a reviewer. That is not an argument against swarms; it is
what a well-shaped swarm looks like.

Use a swarm when the work splits into slices that can each be checked, when an independent review is worth
paying for, or when one account's quota will not cover the job. Start with a builder and a reviewer. Add an
explorer when two plausible approaches survive. Add more birds only when the check says the work is accepted and
the queue is still full.

The strongest objection to this essay is that an essay is a weak demo. METR found swarms beat equal-token
independent attempts on some tasks and hurt on others, and prose is hard to check. A handful of agents writing a
few thousand words proves the cost more clearly than the value. We agree. The making-of is here to show the
mechanics, not to prove the case. The evidence that organisation matters is AMS's, on maths problems with right
answers. For your own work, pick a task with a test, run it solo and as a swarm at the same token budget, and
believe whichever gets more work accepted.
