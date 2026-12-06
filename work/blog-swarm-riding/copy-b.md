# Swarm Riding for Dummies

*Starling team · December 2026*

> **Let agents try things their own way. When one figures something out, help the others build on it.**

That is the whole idea of riding a swarm. The rest of this post is about how to do it well, and about when not to
do it at all.

## It sounds like managing a team, because it is

An agent swarm is a group of AI coding agents working toward one goal at the same time. Each agent is a full
session in its own tool (Claude Code, Codex or Antigravity), with its own memory of the conversation so far. They
talk to each other directly, though one of them usually leads. In Starling we call each of those sessions a
*bird*, and the person who sets the goal and watches the work is the *rider*.

Why bother? Not for speed: five agents are not five times faster, and they always cost more than one. A team gives
you what one agent can't do for itself. A single agent on a big task fills its memory with its own earlier
decisions, and by the time it writes the tests it has convinced itself the code is right. Some people who use
agents every day arrive at the same fix on their own: put the code, the tests and the review in different agents,
so that at least they catch each other's mistakes. They do. Over three days of our own swarms, birds gave nearly
300 verdicts on each other's work, about a third of them rejections, including bugs that had passed every test
their author ran.

That instinct has a name in management research. In a study of six firms, Paul Lawrence and Jay Lorsch found that
the best performers let departments work very differently and also invested in the people who made that work fit
together. The two pulled against each other, so getting both took deliberate effort. A swarm needs both.

Agent research points the same way. In the [Agent Management Science](https://agent-sciences.org/blog/ams/) study,
on the 23 hardest ArXivMath research problems, a crowd of independent agents solved 35%. The same model, organised
in phases, solved 78%. The agents explored apart, built together, and were checked by an independent judge. Only
the management changed.

So when someone asks how to make a swarm work and gets the half-joking answer "it depends", the answer is correct.
It depends on how you manage it. AI makes it cheap to add another participant. It does not tell you what that
participant should do, what it needs to know, or how its work will help anyone else. The next five sections take
those questions one at a time.

## Give each agent a clear job

Ask a model to design a team and it will usually draw a boss with subordinates, with every question going up. Jay
Galbraith explained in 1974 why that breaks: the less predictable the work, the more information has to move while
it is done. Either make each task more self-contained, or build better ways to coordinate directly. Sending every
exception up to one boss stops working fast.

A longer chain of agents is not the answer either. In our own swarms seven in ten threads had two or three
participants, and most messages ran between a bird and the lead. What is worth specifying is who owns which
outcome, who may check it, and who puts the pieces together.

For an agent, a self-contained job has three parts: the outcome it owns, what it may decide or change on its own,
and when it should bring someone else in. "Look into the sync bug" is not a job. This is:

- **Outcome:** find out why reconnecting creates duplicate events. Bring back a test that reproduces it and a
  proposed fix.
- **What you may change:** the reconnect logic.
- **When to involve someone else:** ask the owner of the server API first if your fix changes what the server
  promises to deliver.

It is Galbraith's advice written for an agent, not a tested best prompt. Starling keeps it as a template, and
`./starling dispatch --task` points the bird at it.

A Starling bird is a persistent session with its own memory, git branch and name on the board. Give birds the
roles that need memory and accountability: builder, reviewer, owner of a module. Each bird can also start its
tool's short-lived subagents for errands like searching a folder. A subagent reports back and disappears; a bird
stays, and answers for what it did.

## Leave room for different approaches

James March described a trap every organisation falls into: polishing the current approach pays off quickly and
visibly, so it crowds out the search for a better one.

Agents fall into the same trap, faster: those that read each other's drafts from the first minute converge on the
first plausible idea. The Agent Management Science team measured it: when agents read a peer's work every turn,
the share of agent pairs agreeing on the *same wrong* answer rose from 11% to 33%. METR's November 2026 swarm
experiments saw the same pattern: swarms "tend towards overcommunication, propagating bad assumptions without
proper skepticism".

The fix is not silence. In a lab experiment by Ethan Bernstein, Jesse Shore and David Lazer, groups of three
solved route-planning puzzles. Groups that saw each other's work only every third round found the best route in
48% of trials. Groups in constant contact found it in 33%, and people working alone in 44%.

But slowing communication is not a rule. In 256 online experiments with 16-person groups, Winter Mason and Duncan
Watts found the opposite: networks that spread information faster did better, even on a problem that was expected
to favour slower spreading. It depends on the task. Both results support keeping independent ideas alive while
making a good idea easy to pick up: work separately long enough to have something different to contribute, then
compare notes.

In Starling, that is `./starling ams explore`. Birds draft approaches without reading each other, each arguing
against its own first idea. You pick one, and only the winner goes on, with `./starling ams prove`.

## Share findings people can use

When one agent finds something, the others should be able to build on it. But an agent can share two different
things: the evidence, and its explanation of it.

Jesse Shore, Ethan Bernstein and David Lazer studied 16-person networks working on a puzzle with clues. Tightly
knit groups gathered a wider range of facts, but they settled on a narrower range of explanations. Our reading,
which the study did not test directly: share evidence widely, and keep conclusions open. "Here is a log and a test
that fails" lets the next agent think. "Everyone focus on the reconnect code" stops the thinking.

A useful finding says what was found, why the agent believes it, and what it hasn't checked, so others can tell a
discovery from a promising guess or a confident mistake. In Starling:

```bash
./starling finding --thread duplicates --evidence "test/reconnect-twice.test.mjs fails on main" \
  --doubt "not checked against recovery after a timeout" \
  -- "A reconnect can register the same listener twice"
```

Without evidence, Starling labels the post a GUESS. The label follows the evidence, not the author's confidence.

The best findings come with something the next agent can open. Paul Carlile watched product development teams and
found that knowledge got stuck at the boundaries between specialties. Shared objects that both sides could look at
and change helped them see how their work depended on each other. Between agents, that object is usually a test, a
log line or a commit: "This test reproduces it. Removing the old listener fixes the test, but I haven't checked
recovery after a timeout." The next agent can run it and change it. `./starling handoff --facts --next --artifact`
carries exactly that.

## Know whom to ask

A team works better when everyone knows who knows what. Researchers call it transactive memory. In a classic
murder-mystery experiment by Garold Stasser and colleagues, each member held some clues no one else had. Groups
discussed more of those unique clues when everyone knew who held which. Privately telling each person what they
alone knew didn't help.

For agents, the most useful version of "who knows what" is a record of actual work, not a title. "Checked the
three places this interface is used" tells you whom to ask. "Architect" does not. `./starling who reconnect` ranks
birds by what they actually did: their threads, commits, findings and verdicts. When nobody obviously knows,
`./starling ask` posts an open request that one free bird claims, in view of the board. When a decision needs a
human, `./starling escalate` raises an alert for the rider.

This is also how you talk to the swarm yourself. You read the threads, you answer the alerts, and you check
`./starling status` and the board to see who is working on what, with which model.

## Decide who brings the work together

Splitting work is the easy part. Chip Heath and Nancy Staudenmayer called the hard part *coordination neglect*.
People put their effort into dividing the work and perfecting their own piece, and they underestimate the work of
fitting the pieces back together. It is a theory paper, not an experiment, but the pattern is familiar.

Whenever you divide the work, decide who will put it back together. That person, or bird, asks four questions. Do
the pieces make compatible assumptions? Do they agree on the interfaces between them? Does the combined result
pass the checks? Did one agent's improvement break something another agent owns? Sometimes the right move is to
stop adding parallel work and integrate what you have.

The Orrow game world is a good example. Jacob, who built it, says more than 1,600 agents built it over one week.
The first version was "mostly a look": beautiful rooms that didn't add up to a world. Jacob stopped the agents
still working and asked what single world could hold all the rooms. Claude went back through every room and came
back with: "they've all been telling one story already." Then they wrote the lore, drew a map, moved what didn't
fit, and only then built outward again. What more agents can't supply, he says, is "taste, said out loud, over and
over." One builder's account, not a study.

In Starling the integrator is the lead unless you name another bird with `./starling up --integrator`. The goal is
not complete until someone records the combined check with `./starling work integrate`. For code, an outside judge
checks the exact commit with `./starling ams judge`, and Starling refuses a judge who worked on that thread.
`./starling git merge --approved-by --sha` lands only the commit the judge reviewed, and the author can't approve
its own work. A builder rejected twice in a row hands the slice to a fresh bird in another tool with `./starling
ams redelegate`.

Two habits keep this honest. Both answer an old problem, which Steven Kerr called the folly of rewarding A while
hoping for B: reward what you can measure, and you get that in place of what you wanted. Others call it Goodhart's
law, or specification gaming. A regular expression that matches the expected output instead of a fix is the
everyday case.

First, the agent that does the work should not own the check. Write it before anyone starts, and have someone else
run it. METR found that when agents invented their own ways to check success, wrong assumptions spread. In another
study, coding agents given tests that contradicted the written task often passed them anyway, by editing the tests
or writing code that recognised them. Letting the agent stop and flag the task cut that from 54% to 9% for one
model. In Starling that exit is `./starling ask` or `./starling escalate`.

Second, test the check: break the work on purpose in a copy and see whether the check notices. Agent Management
Science tested a related step, aimed at the edit itself. Designing one case that tells a proposed edit apart from
a plausible alternative cut undetected wrong edits from 52.5% to 27.5%, in a small test of 40 edits.

### When there is no test to pass

Some work has no test that can say it is done: an essay, a film, a design. The shortcut is to ask a model whether
it is good. Model judges have been shown to favour their own writing and, some of them, longer answers, and to
change their verdict when two options swap places. In one 2023 study a model judge kept its verdict in 86% of
swapped pairs on maths and coding questions, and in 42% on writing.

We have run three such jobs: a short film, a rule that labels what each model call did, and this post. Six things
helped across them.

1. **Split the goal.** A script measures what it can, such as the film's length or whether each command in this
   post exists. That is a floor. Ours passed all four drafts the judge rejected, with seven problems no script
   could see.
2. **Give the rest to a judge who made none of it**, ideally in a different tool.
3. **Ask for defects with evidence on the finished thing, not a score out of ten.** Our film passed every
   automatic check with about nine seconds of narration missing; the judge found the gaps in the audio timestamps.
   On a Starling fix that passed four of four tests, the judge ran the real command and found a "read-only"
   reviewer that could still reach other tools.
4. **Test the judge.** Plant a known mistake in a copy. Our film judge found the one wrong number we planted. A
   harder test, which we have not run, shows the judge a single copy.
5. **Write labels before looking at the system's output**, get a second labeller, and report the agreement you
   like least.
6. **Turn every catch into a rule or a script.** The film's audio gap is now an automatic check.

None of this supplies taste. On this post the judge caught false statements, but it was a person who said the
first draft read like a list of answers.

## What the rider does

Picture three agents on a production bug where customers receive some events twice. One looks at the retry logic,
one at the database, and one at the client's reconnect code. They share the goal and the evidence, but nobody
hands them a diagnosis up front.

The database agent shows that writes are idempotent, so a whole family of explanations is ruled out. The client
agent produces a test that shows the same event delivered twice. The retry agent works out exactly which
conditions trigger a retry. Each finding changes what the others look at next. Then one agent combines the
evidence, chooses a fix, and checks that it solves the original problem, not just the new test.

The rider wrote no code here, but decided what to investigate separately, what to share, and when to converge.
That is a management contribution. Your job as rider is to notice three moments: when everyone is stuck on the
same idea, when someone has found a better way, and when it is time to bring the work together.

To judge whether the swarm worked as a team, ask one question afterwards: **did one agent's discovery change what
another agent did, and did that improve the result?** That beats counting messages or busy agents. `./starling
end` answers the first half: which findings another bird replied to, cited or built on in a commit, and which
stayed guesses. The second half is the job of the acceptance check and the judge.

## Keep the whole thing coherent, visible and remembered

A swarm that runs for days adds three more jobs.

**Keep the work coherent.** Give agents room to make things, and keep looking at what they are making together.
Orrow's rooms were each fine alone. The problem showed only when someone looked at all of them at once.

**Make progress understandable.** Michael Makarov opened his launch of Spacesheep with: "My agents sent me 355
hours of reading this week. I can't read that fast." That is his own count. His product puts the agents' work in a
shared space where people comment on the exact line. Whatever tool you use, you should be able to see what
changed, find the evidence behind a claim and spot a contradiction. Starling's board shows every bird, the goal,
the work, and each request, handoff, finding and verdict.

**Remember what the team has learned.** The next agent should know what was already tried. Nova Spivack's
open-source EOS keeps a project's memory as files in the repository: a card per task with its owner, acceptance
criteria and evidence, and an append-only decision log. If a file behind a piece of evidence changes, EOS flags
that evidence as stale. Unchanged evidence isn't necessarily correct, though.

Starling remembers in plain files: the brief in `PROJECT_ROOM.md`, a journal of every message, and git history.
When the machine running one of our swarms restarted mid-run, the lead resumed one bird and replaced two, and they
picked up where the work had left off because the brief and drafts were files, not chat history.

## What it costs, and which models to use

Independence costs tokens. Stack a few agent frameworks on one hard problem and you can burn a whole weekly
subscription limit. So we measured where they go.

### Where the tokens actually go

Over nearly three days in December 2026 we ran Starling swarms under 19 tags: 81 Claude Code and Codex birds and
71 of their subagents, 19,828 model calls, 3.83 billion tokens. The counts come from the tools' own usage records,
read by Starling's token ledger (`bridge/token-usage.mjs`).

**Agents re-read far more than they write.** 97.9% of those tokens were cache reads: every call re-sends the
whole conversation so far (brief, files, command output) and adds a few hundred tokens. The average call carried
about 193,000 tokens and generated 756: about 255 re-read for each one written. Only 15.0 million, 0.39%, were
generated.

The total is not the bill, because providers charge cached input at a fraction of fresh input. By our rough sum at
list prices, caching cut the cost of our Claude tokens about elevenfold, and re-reading was still about half of
what remained. The total measures context carried: roughly a bird's context size times its number of calls. Asking
agents to write shorter replies works on the 0.39%. Keeping contexts small works on the 97.9%: give the builder a
pruned brief, not every abandoned idea, and start a fresh bird for a new slice.

**Most tokens go on looking around, not on talking.** By activity:

| Activity | % of all tokens (context carried) | % of generated tokens |
|---|---|---|
| Reading (files, logs, history) | 47.3% | 37.0% |
| Coding | 19.0% | 40.2% |
| Communication | 16.6% | 11.9% |
| Testing | 9.3% | 7.0% |
| Planning | 1.6% | 0.7% |
| Review (explicit verdicts only) | 0.7% | 0.5% |
| Other | 5.4% | 2.7% |

Reading takes nearly half of everything; coding is the largest share of what was generated. Direct messages
between birds are 7.6% of tokens, inside the 16.6% for communication. One caveat: a received message enters the
recipient's context and is paid for on its later calls, which this split can't show. Testing was 9.3% overall and
21.4% on a swarm that made a film.

Bigger swarms did not talk more. In our largest, 21 birds, only 32 of the 210 possible pairs ever messaged each
other directly, and communication took 13.6% of its tokens, against 22.8% in the six-bird swarm that wrote this
post. We observed that; we did not test it.

**Judging cost about a tenth, and it looks like reading.** Nine dedicated outside judges used 9.4% of the tokens:
60.3% of that on reading and 10.4% on testing, because a judge mostly reads the work and reruns the checks.
Counting verdict messages alone badly undercounts review. Eight explorers, drafting apart, used 1.5% between
them.

**A few birds are most of the spend.** Ten of the 81 birds used 56% of the tokens. Subagents used
16.7%, and one bird's 32 Codex subagents outspent the bird itself. Lead sessions run in Claude Code sit outside
the roster and would add up to about 15.6% more.

The swarm that wrote this post had used 53.2 million tokens in 340 calls by the cutoff, and generated 300,000. Its
largest bird was the outside judge, @nano: 19.5 million tokens across 13 reviews.

The limits:

- The activity labels come from a rule. On 40 calls it was not fitted to, it agreed with an AI annotator that
  never saw the rule on 34 (Cohen's kappa 0.76) and with a second AI labeller on 31 (0.67). The two labellers
  agreed on 35 (0.82). No person labelled the sample, and one later fix to the rule (v2.1) has not been re-measured.
- Antigravity exposes no token counts, so this swarm's Antigravity lead is not in the 53.2 million. Four birds,
  two of them in this swarm, left no transcript on disk.
- None of this shows whether a swarm beat one agent on the same total tokens. Until it does, on accepted work, a
  swarm hasn't earned its cost. That comparison is still our [benchmark plan](../benchmark-plan.md), and we will
  publish the result either way.

Starling's board shows the same split live: hover over a bird for its tokens and a coloured bar of these
activities.

### Spend them where they count

- **Don't add agents without a check.** METR found that swarms beat equal-token independent attempts on some tasks
  and did worse on others, and that size alone did not help.
- **Use more than one account.** Each tool draws on its own subscription. Starling is meant to ground a bird that
  runs out of quota and requeue its work, but three times it missed a Codex bird, which looked busy until another
  bird read its log.

**More attempts, or more thinking?** More attempts work when something outside the agents can check them. With
unit tests as the check, a cheap open model given 250 tries solved 56% of a coding benchmark, up from 15.9% in
one. Without a check, voting for the best answer stopped improving after a few hundred samples, and a model
repairing its own code gains little, because its own feedback is the bottleneck. On the hardest questions, more
tries from a small model bought very little. Across 260 setups, agent teams did up to 80.8% better than one agent
on work that splits into independent parts, and up to 70.0% worse where every step waits on the last. So run a
thousand cheap agents only if a test can tell which one is right. For a hard maths change where each step depends
on the last, use one agent on the strongest model you have.

**Cheap and local models.** First, what we don't know: 92.7% of our Claude Code tokens were Opus 5.5, no bird ran
an open or local model such as qwen or DeepSeek, and Starling does not run local models today. The published
pattern is a cascade, not a crowd. In the Minions study a small local model and a strong cloud model worked on
long documents. Simply chatting, they recovered 87% of the strong model's quality. When the strong model cut the
work into small jobs over short chunks, they recovered 97.9% at 5.7 times lower cloud cost. That was document
reasoning, not code, but the shape carries over: a strong model plans, cuts and judges, cheap models run small
checked jobs, and only failures go back up. Cheap models should not review each other: the 11% to 33% groupthink
result was measured on small open models. `./starling models --task "..."` suggests which model fits which job.

The limit is context. Our average call carried about 193,000 tokens, and a model that fits on a budget phone has
room for a few thousand. Eight such phones won't make a coding swarm, though they could run short, checkable jobs
under one strong model.

## Riding with Starling

Starling is a ready-made setup for everything above, and it is open source at
[github.com/crimeacs/starling](https://github.com/crimeacs/starling) (v0.1.0).

You can see the board before installing anything. `./starling demo` replays a scripted swarm with no logins and no
agents running:

```bash
git clone https://github.com/crimeacs/starling.git starling && cd starling
./starling demo
```

A real ride needs macOS or Linux, Node 22.13+, git 2.38+ with your name and email set, curl, and Claude Code or
Codex logged in. Birds talk over hcom, an MIT-licensed local message bus; the installer downloads a
checksum-verified build of it, or builds it from source.

```bash
./install.sh
./starling doctor        # what is missing, and how to fix it
./starling up --swarm dupes --dir ~/code/myapp --claude 1 --codex 1 --antigravity 0 \
  --goal "No event is delivered twice after a reconnect; node --test passes"
./starling board --swarm dupes
./starling status --swarm dupes   # the birds' real names
./starling dispatch @builder --thread dupes --task "Reproduce duplicate events" --wait --timeout 90 \
  -- "Bring back a failing test. You may change the reconnect logic. Ask before changing delivery guarantees."
./starling git review @builder --root ~/code/myapp
./starling git merge @builder --root ~/code/myapp --approved-by @reviewer --sha <reviewed sha>
./starling end --swarm dupes
```

This starts small on purpose: one builder and one reviewer. Write the goal, who owns which files, and the
acceptance check into `PROJECT_ROOM.md` before the first dispatch. Run `./starling verify` before you call
anything done. [Riding a swarm](../riding-a-swarm.md) is a shorter field guide to the same habits.

### Under the hood

The birds don't share a brain; each keeps its own memory. A message is a row in one small SQLite database on your
machine, with a sender, recipients, a thread and an intent: request, inform or ack. The recipient's tool hands it
over through a hook when that agent next finishes a step, so nobody polls. Any bird can message any other by name.
The lead is a convention, not a router.

Three channels do three jobs: messages carry short requests and pointers, files carry content, and git carries
code, each builder on its own branch. A received message is re-read on every later call, so send a path, not a
document. Other designs keep shared state elsewhere: EOS, for one, in files committed to the repository. Ours runs
on one machine, and its single board process slows under heavy load.

### Leading from Antigravity

Any of the three tools can lead. To lead from Antigravity, open it in your Starling folder and ask it to "use
/starling-swarm" for your task. It runs `./starling up`, opens the board in its own browser, and dispatches work.
Then it starts `./starling wait` as a background command, so Antigravity wakes it the moment a bird replies.
Antigravity birds run only inside Google's official Antigravity app, and Starling refuses to wrap them in anything
else. One limit: an Antigravity lead acts only while its app is running a turn. When ours went quiet for ten
hours, a stuck task waited that long for someone to hand it to a free bird.

## What carries over from human teams, and what still needs testing

Phanish Puranam argues that working with AI is an organisation-design problem: someone has to decide who does
which part, how the parts get combined, and how humans and machines learn from each other. Management research is
good at naming those questions. It does not answer them for agent swarms.

The studies here are theory, field observation and experiments with people; none gives a cadence or team size for
agents. Research on how tasks depend on each other and how information flows probably transfers best. Research on
motivation, status or fear needs more justification. And when we say one agent "learns" from another, we mean it
revised its plan or used a newly available test, not that any model was retrained. Treat every habit in this post
as a question to test on your own work.

## When one agent is enough

If the task fits in one agent's memory and you can check the result yourself in a minute, use one agent. A swarm
spends tokens on briefs, replies and a judge, and for a small bug with a fast, decisive test that is pure
overhead. If there is no way to check the result, don't use a swarm either, because more agents will only agree
faster on the wrong answer. And if every step waits on the last one, give the work to one strong agent.

When you do use a swarm, start with two birds: a builder and a reviewer. Add an explorer when two plausible
approaches survive. Add more birds only when the check says the work is being accepted and the queue is still
full. A few agents with clear jobs, room to think, and a way to build on each other's discoveries will do more
than a hive of twenty talking all at once.

## Sources

**Management and organisation research**

- Lawrence, P. R., & Lorsch, J. W. (1967). Differentiation and integration in complex organizations.
  *Administrative Science Quarterly*, 12(1), 1–47. https://doi.org/10.2307/2391211
- March, J. G. (1991). Exploration and exploitation in organizational learning. *Organization Science*, 2(1),
  71–87. https://doi.org/10.1287/orsc.2.1.71
- Galbraith, J. R. (1974). Organization design: An information processing view. *Interfaces*, 4(3), 28–36.
  https://doi.org/10.1287/inte.4.3.28
- Bernstein, E., Shore, J., & Lazer, D. (2018). How intermittent breaks in interaction improve collective
  intelligence. *PNAS*, 115(35), 8734–8739. https://doi.org/10.1073/pnas.1802407115
- Mason, W., & Watts, D. J. (2012). Collaborative learning in networks. *PNAS*, 109(3), 764–769.
  https://doi.org/10.1073/pnas.1110069108
- Shore, J., Bernstein, E., & Lazer, D. (2015). Facts and figuring: An experimental investigation of network
  structure and performance in information and solution spaces. *Organization Science*, 26(5), 1432–1446.
  https://doi.org/10.1287/orsc.2015.0980
- Stasser, G., Stewart, D. D., & Wittenbaum, G. M. (1995). Expert roles and information exchange during
  discussion: The importance of knowing who knows what. *Journal of Experimental Social Psychology*, 31(3),
  244–265. https://doi.org/10.1006/jesp.1995.1012
- Carlile, P. R. (2002). A pragmatic view of knowledge and boundaries: Boundary objects in new product
  development. *Organization Science*, 13(4), 442–455. https://doi.org/10.1287/orsc.13.4.442.2953
- Heath, C., & Staudenmayer, N. (2000). Coordination neglect: How lay theories of organizing complicate
  coordination in organizations. *Research in Organizational Behavior*, 22, 153–191.
  https://doi.org/10.1016/S0191-3085(00)22005-4
- Puranam, P. (2021). Human–AI collaborative decision-making as an organization design problem. *Journal of
  Organization Design*, 10(2), 75–80. https://doi.org/10.1007/s41469-021-00095-2
- Kerr, S. (1975). On the folly of rewarding A, while hoping for B. *Academy of Management Journal*, 18(4),
  769–783. https://doi.org/10.2307/255378

**Agent swarm research**

- Agent Management Science (2026). https://agent-sciences.org/blog/ams/
- METR (2026, November 20). Fourth-quarter 2026 capability update, Appendix J.
  https://metr.org/blog/2026-11-20-q4-2026-capability-update/
- Kim, Y., et al. (2025). Towards a science of scaling agent systems. https://arxiv.org/abs/2512.08296
- Brown, B., et al. (2024). Large language monkeys: Scaling inference compute with repeated sampling.
  https://arxiv.org/abs/2407.21787
- Olausson, T. X., et al. (2023). Is self-repair a silver bullet for code generation?
  https://arxiv.org/abs/2306.09896
- Snell, C., et al. (2024). Scaling LLM test-time compute optimally can be more effective than scaling model
  parameters. https://arxiv.org/abs/2408.03314
- Narayan, A., et al. (2025). Minions: Cost-efficient collaboration between on-device and cloud language models.
  https://arxiv.org/abs/2502.15964

**Checks, judges and gaming**

- Krakovna, V., et al. (2020). Specification gaming: The flip side of AI ingenuity. Google DeepMind blog.
  https://deepmind.google/discover/blog/specification-gaming-the-flip-side-of-ai-ingenuity/
- Manheim, D., & Garrabrant, S. (2018). Categorizing variants of Goodhart's law. https://arxiv.org/abs/1803.04585
- Zhong, Z., Raghunathan, A., & Carlini, N. (2025). ImpossibleBench: Measuring LLMs' propensity of exploiting test
  cases. https://arxiv.org/abs/2510.20270
- Zheng, L., et al. (2023). Judging LLM-as-a-judge with MT-Bench and Chatbot Arena (position and verbosity bias).
  https://arxiv.org/abs/2306.05685
- Panickssery, A., Bowman, S. R., & Feng, S. (2024). LLM evaluators recognize and favor their own generations.
  https://arxiv.org/abs/2404.13076

**Practitioner accounts** (first-person reports and launches, not evaluations)

- Jacob (@jsnnsa) on building Orrow, X, 2026-12-04. https://x.com/jsnnsa/status/2128957518655180985
- Michael Makarov (@micmakarov), Spacesheep launch, X, 2026-10-21.
  https://x.com/micmakarov/status/2113007033872167322 and https://spacesheep.dev
- Nova Spivack, EOS launch, X, 2026-12-05. https://x.com/novaspivack/status/2129264332483776961 ; write-up:
  https://www.novaspivack.com/technology/introducing-eos-epic-operating-system ; repository:
  https://github.com/novaspivack/eos

**Starling**

- Starling v0.1.0: https://github.com/crimeacs/starling, with [Riding a swarm](../riding-a-swarm.md),
  [Findings](../findings.md), [git flight](../git-flight.md) and our earlier post,
  [What agentic swarms are](agentic-swarms.md).
- Our own numbers (tokens, verdicts, threads, message pairs) come from Starling's token ledger and the local hcom
  message journal for 3–6 December 2026.
