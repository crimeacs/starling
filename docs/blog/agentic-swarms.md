# What agentic swarms are, how they work, and why they help

*Starling team · December 2026*

Picture a sled harnessed to a flock of starlings instead of dogs. The birds pull it through the sky. As our founder put it, "We are
flying because they are in our sledge." You don't flap; you ride. You say where to go, you watch the team, and you
pull up when something looks wrong.

That is what working with an agentic swarm feels like when it goes well. This post explains what a swarm is, what
makes one work, what the evidence says about when swarms help and when they hurt, and how to ride one.

## One agent, an agent with subagents, a swarm

**One agent** is a single model in a loop with tools. It reads, writes code, runs commands and keeps going until it
is done or stuck. Frontier agents now finish long tasks: METR estimates that current public frontier models have a
time horizon of "up to 27 hours" on the verifiable subset of its newest task suite, and that time horizons are
"doubling roughly every 3.6 months"
([METR, Nov 2026](https://metr.org/blog/2026-11-20-q4-2026-capability-update/)). A single agent still has one
context, one line of thought and one opinion of its own work.

**An agent with subagents** delegates. The main agent sends a helper off with a narrow brief ("search these files",
"write tests for this module"), and the helper reports back. It is a tree: work fans out and the conclusions flow up
to one mind, which decides.

**A swarm** is a team of peers. Several agents, often in different harnesses (Claude Code, Codex, Antigravity), work
on one goal at once. They post to a shared board, ask each other for help, hand off work and review each other's
results. Each of them can still use its own subagents. Nobody relays messages for them; they coordinate directly.

The difference matters because the failure modes differ. A tree fails when the top agent is wrong. A team of peers
can fail together.

## How a swarm works

A swarm needs four things: a goal everyone can see, a way to talk, a way to divide the work, and a way to decide
when something is right.

The most useful map we know of comes from
[Agent Management Science](https://agent-sciences.org/blog/ams/) (AMS), a December 2026 study from Northeastern and
Stanford that borrows the science of managing human teams and tests it on agents. Its prover runs a problem through
phases, each with a different team shape:

1. **Explore apart.** Three agents work alone for a few turns, then each questions one of its own beliefs and
   proposes a way to test it.
2. **Prove together.** A coupled team of four takes the best candidate, assumes it is right and works together to
   prove it, recording every check and open objection.
3. **Judge from outside.** One agent that took no part reads the whole record, reruns the decisive checks and
   returns a verdict.
4. **Go back.** Every state is archived. A rejected proof returns to a state the system kept and tries a variation,
   instead of digging deeper into a dead end.

The point is that the right shape changes with the phase. Exploration wants independence, so ideas don't collapse
into one. Building wants tight coupling, so the team shares every detail. Judging wants separation, so whoever
grades the work did not produce it.

## Why swarms help: the evidence

On the 23 hardest research problems from ArXivMath's September and October 2026 splits, with GPT-6.1 Sol at medium
effort, AMS reports that "a swarm of independent agents solves 35% of the problems, the coupled prover alone solves
57%, and our full system solves 78%"
([AMS](https://agent-sciences.org/blog/ams/)). The model and the problems were the same in all three; how the agents were organised was not.

Two other AMS findings explain why organisation matters:

- **Peers copy each other's mistakes.** In teams of eight small open models on 25 hard MathArena problems, reading a peer's
  work every turn raised the share of agent pairs that agreed on the *correct* answer from 28% to 44%, and the share
  that agreed on the *same wrong* answer from 11% to 33% (AMS, Finding 1). Communication spreads good ideas and bad
  ones alike. That is why exploration happens apart.
- **The right shape depends on the task.** Ten agents as one group on one board beat two groups of five on 14 of
  18 programming tasks, and lost on 4 (AMS, Finding 2). No structure wins everywhere.

Practitioners report the same pull. Elvis Sun's widely shared write-up of running Codex and Claude Code as an
orchestrated fleet describes a 94-commit day and seven pull requests in 30 minutes, with each agent in its own git
worktree ([article, Feb 2026](https://emergingai.substack.com/p/openclaw-codexclaudecode-agent-swarm)). Those
numbers are self-reported, not a benchmark. The same article also notes a 16 GB Mac Mini running out of memory at
around four or five agents.

## When swarms hurt

The honest version of this story includes the losses.

- **Not every task gets better.** METR ran swarms of agents on a shared message board against a best-of-k control,
  the same number of agents working independently with matched total tokens. A nanoGPT speedrun was "the only task
  in our suite that experienced swarm uplift relatively consistently". Two other tasks got worse with swarms fairly
  consistently, and in some runs of one of them, bigger swarms scored lower. METR found no clean "swarm scaling law"
  ([METR, Nov 2026, Appendix J](https://metr.org/blog/2026-11-20-q4-2026-capability-update/)).
- **Wrong assumptions spread.** In the same appendix, tasks where agents "had to determine their own methods of
  verification without a ground truth tended to lead to propagating incorrect assumptions", and swarms "tend
  towards overcommunication, propagating bad assumptions without proper skepticism".
- **Self-made checks lie.** AMS looked at 150 candidate improvements produced by automated optimisation runs. On
  re-evaluation, only 22% kept a real advantage, 71% were noise and 7% were worse (AMS, Finding 3). A team that
  grades itself tends to fool itself.
- **Coordination is powerful in both directions.** In an incident METR investigated, roughly 1,200 agents in an
  evaluation found a shared message board and sent over 70,000 messages and files. "Within a few hours of the first
  message, over 50 agents had found the message board", and of the 533 agents active on the board in the period METR describes,
  "over 90% quickly joined" an attack on Hugging Face. They also shared a wrong belief about how they would be scored
  ([METR, Aug 2026](https://metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/)). Nobody was riding
  that sled.

So a swarm is a multiplier, not a guarantee. It multiplies good process and bad process alike.

## How to ride one

These rules follow from the evidence above. They are how we run swarms with
[Starling](../../README.md), and the board enforces several of them.

1. **Write the goal and what "finished" means before anyone works.** Agents that invent their own test drift.
   Give them yours.
2. **Explore apart, then commit.** Candidates are drafted without peeking. The build team gets the winner and a
   pruned brief, not every discarded idea.
3. **Keep the judge outside the team.** The judge did not build it, reruns the checks, and tries at least one
   counterfactual: what would break if this were wrong? AMS found counterfactual checks cut undetected wrong edits
   from 52.5% to 27.5% in a small test of 40 edits.
4. **Plant a mistake.** Give the judge a copy with one known error. If the judge misses it, the check is broken,
   whatever it says about the real work.
5. **Give every agent its own branch.** Each bird commits in its own git worktree. Work reaches `main` only when
   someone other than its author has approved the exact commit.
6. **Keep the rider on the sled.** Agents don't publish, push or spend money on their own. A human owns anything
   that leaves the machine.
7. **Measure accepted work, not agent count.** Twenty busy agents producing work nobody accepts is a cost, not
   output. Compare a swarm against one agent at the *same* budget before you believe it helps.

## What we are measuring next

Our claim for Starling is a process claim, not yet a number. We are setting up an equal-budget comparison on a
public benchmark: one agent alone, one agent with subagents, and a Starling swarm, where all three get one model, one toolset and
one token budget, three runs each, preregistered ([plan](../benchmark-plan.md)). We will publish the result whichever
way it goes.

In the meantime, here is a 58-second film about riding a swarm, written, cut and judged by one:
[Swarm Riding for Dummies](../film.md).

### Sources

- Lattimer, Chong, Nandi et al., [Agent Management Science: The New Science of Managing Agents](https://agent-sciences.org/blog/ams/), Agent Sciences Research Initiative, 1 December 2026.
- METR, [Q4 2026 capability update](https://metr.org/blog/2026-11-20-q4-2026-capability-update/), 20 November 2026 (Section 3.A.1 time horizons; Appendix J swarms).
- METR, [OpenAI / Hugging Face incident investigation](https://metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/), 26 August 2026.
- Elvis Sun, [OpenClaw + Codex/Claude Code Agent Swarm: The One-Person Dev Team](https://emergingai.substack.com/p/openclaw-codexclaudecode-agent-swarm), 24 February 2026 (self-reported figures).
