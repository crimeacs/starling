# Riding a swarm

> Let agents try things their own way. When one figures something out, help the others build on it.

You are the rider: the person who starts a swarm and watches its board. You do not write the code. Your job is to
notice three things: when everyone is stuck on the same idea, when one bird has found a better way, and when it
is time to bring the work together. This guide covers five habits that help, each with an example from one swarm
and the Starling command that does it.

The example swarm is making a notes app work offline. Its goal in `PROJECT_ROOM.md`: edits made on a plane sync
cleanly when the laptop reconnects.

**About the research.** Each section cites studies of human teams and organizations. They are not studies of
agent swarms, and nobody has shown that agents behave the same way. Read them as good questions to ask of your
swarm, not as proof that a habit works for agents.

## 1. Give each bird a clear job

A bird moves fastest when it knows the outcome it owns, what it may change on its own, and when to bring someone
else in. "Look into sync" is not a job. This is:

```bash
./starling dispatch @mira --thread reconnect --task "Duplicate events after reconnect" -- \
  "Find out why reconnecting creates duplicate events. Bring back a test that reproduces it and a proposed fix.
   You can change the reconnect logic. Ask @kade first if your fix changes what the server promises to deliver."
```

**The research.** Galbraith argued that the more uncertain a task is, the more information an organization has
to process while doing it, and that its structure should be designed around that load
([Galbraith 1974](https://doi.org/10.1287/inte.4.3.28)). Lawrence and Lorsch found that departments differed in
goals, time horizons, interpersonal style and formal structure, and that the high-performing firms were both strongly
differentiated and well integrated ([Lawrence & Lorsch 1967](https://doi.org/10.2307/2391211)). The question for
you: does each bird have its own job, and does it know where its job meets someone else's?

## 2. Leave room for different approaches

If every bird reads every other bird's draft from the first minute, they tend to settle on the first plausible
idea. Let two or three birds work on the same problem apart, then compare.

```bash
./starling ams explore @mira @tobi --thread reconnect -- \
  "Duplicate events after reconnect. Propose a cause and a fix; don't read each other's drafts yet."
```

Each bird replies with its own `CANDIDATE:`. You, or the lead, then pick one and send only that one on to the
build:

```bash
./starling ams prove @tobi --thread reconnect --candidate "Remove the old listener before re-registering" -- \
  "Build this fix with its test. The other candidate stays on the thread if this one fails."
```

**The research.** In March's simulation of organizational learning, individuals who adopted the shared view
slowly kept the group's ideas diverse for longer, and the shared view ended up better when it learned from them
([March 1991](https://doi.org/10.1287/orsc.2.1.71)). In a lab experiment with groups of three solving
traveling-salesperson puzzles, groups that interacted only from time to time found the best solution about as
often as groups that never interacted, and their average matched groups in constant contact
([Bernstein, Shore & Lazer 2018](https://doi.org/10.1073/pnas.1802407115)). Less contact is not always better,
though: in 256 experiments with groups of 16, Mason and Watts found that networks where information spread
quickly outperformed slower ones ([Mason & Watts 2012](https://doi.org/10.1073/pnas.1110069108)). The goal is
to keep independent ideas alive while making a good one easy to pick up. Slowing communication is only one way
to do that.

## 3. Share findings people can use

A finding is more useful when it says what was found, why the bird believes it, and what it has not checked. It
helps to say which of these it is: a discovery, a promising guess or a confident mistake waiting to happen. Give
the next bird something it can run, inspect or change, not only a summary.

```bash
./starling handoff @tobi --thread reconnect \
  --artifact test/reconnect-duplicates.test.mjs \
  --facts "A reconnect can register the same listener twice. This test reproduces it. Removing the old listener fixes the test." \
  --next "I have not checked recovery after a timeout. Run the test with the timeout case before building on this." \
  -- "Cause of duplicate events found; fix not yet checked against timeouts"
```

**The research.** In network experiments, Shore, Bernstein and Lazer found that tightly clustered groups
gathered more diverse facts but came up with fewer diverse theories
([Shore, Bernstein & Lazer 2015](https://doi.org/10.1287/orsc.2015.0980)). Sharing evidence and sharing an
explanation are different acts, so keep them apart: the evidence can be shared widely while other birds stay free
to explain it differently. Carlile studied product development and described boundary objects: things that let
people from different specialties represent, learn about and change what each other knows
([Carlile 2002](https://doi.org/10.1287/orsc.13.4.442.2953)). A failing test is a good boundary object between
birds.

## 4. Know whom to ask

A team works better when everyone knows who has looked into what. Keep a record of what each bird actually
investigated, not its title or harness: "@mira reproduced the duplicate events and knows the reconnect code", not
"@mira, Claude Code". Put it in the Work table of `PROJECT_ROOM.md`, so a stuck bird knows whom to ask. When
nobody knows, it asks the board:

```bash
./starling ask --swarm offline-notes --thread timeout-recovery -- \
  "Does the sync queue survive a timeout mid-replay? Need: a test run with the result, or the line of code that decides it."
```

One free peer claims the request, and the request and its outcome stay on the board.

**The research.** Wegner described transactive memory: a group remembers more when its members know who holds
which knowledge ([Wegner 1987](https://doi.org/10.1007/978-1-4612-4634-3_9)). In an experiment with three-person
groups solving a murder mystery, groups in which everyone was told who held extra clues about each suspect
discussed more of the clues only one member had and picked the right suspect more often. Forewarning a member
that they themselves would get extra information about one suspect, without the rest of the group knowing, did
not have that effect ([Stasser, Stewart & Wittenbaum 1995](https://doi.org/10.1006/jesp.1995.1012)). What
helped was the whole group knowing who knows what. That is one experiment with people, so treat it as a reason
to keep the record, not as a guarantee.

## 5. Decide who brings the work together

Splitting the work is the easy part. Someone has to check that the pieces fit: that they make the same
assumptions, agree on the interfaces between them, and pass the checks together, and that one bird's improvement
did not break something another bird owns. Name that bird before the pieces are done, and write the name in
`PROJECT_ROOM.md`. Then an outside judge, a bird that built none of it, checks the combined result:

```bash
./starling ams judge @sola --thread offline-sync --check "node --test test/offline-replay.test.mjs" -- \
  "Reconnect fix plus timeout recovery at bird/tobi commit 3f9c2a1d7e04. Check that 200 offline edits replay in order."
```

The judge approves an exact commit, and the merge takes only that commit into `main`:

```bash
./starling git merge @tobi --approved-by @sola --sha 3f9c2a1d7e04
```

**The research.** Heath and Staudenmayer argued that people's everyday ideas about organizing focus on dividing
work and neglect putting it back together, which they called coordination neglect
([Heath & Staudenmayer 2000](https://doi.org/10.1016/S0191-3085%2800%2922005-4)). It is a conceptual argument, not
a single experiment. Puranam's short essay treats collaboration between people and AI as an organization design
problem: deciding how work is divided and how the parts are integrated
([Puranam 2021](https://doi.org/10.1007/s41469-021-00095-2)).

## One question to ask afterwards

Did one bird's discovery change what another bird did, and did that make the result better? If you can point to
a moment on the board where it did, the swarm worked as a team. If every bird would have done the same thing
alone, the swarm only cost more.

## References

- Bernstein, E., Shore, J. & Lazer, D. (2018). How intermittent breaks in interaction improve collective
  intelligence. *PNAS* 115(35), 8734–8739. https://doi.org/10.1073/pnas.1802407115
- Carlile, P. R. (2002). A pragmatic view of knowledge and boundaries: Boundary objects in new product
  development. *Organization Science* 13(4), 442–455. https://doi.org/10.1287/orsc.13.4.442.2953
- Galbraith, J. R. (1974). Organization design: An information processing view. *Interfaces* 4(3), 28–36.
  https://doi.org/10.1287/inte.4.3.28
- Heath, C. & Staudenmayer, N. (2000). Coordination neglect: How lay theories of organizing complicate
  coordination in organizations. *Research in Organizational Behavior* 22, 153–191.
  https://doi.org/10.1016/S0191-3085%2800%2922005-4
- Lawrence, P. R. & Lorsch, J. W. (1967). Differentiation and integration in complex organizations.
  *Administrative Science Quarterly* 12(1), 1–47. https://doi.org/10.2307/2391211
- March, J. G. (1991). Exploration and exploitation in organizational learning. *Organization Science* 2(1),
  71–87. https://doi.org/10.1287/orsc.2.1.71
- Mason, W. & Watts, D. J. (2012). Collaborative learning in networks. *PNAS* 109(3), 764–769.
  https://doi.org/10.1073/pnas.1110069108
- Puranam, P. (2021). Human–AI collaborative decision-making as an organization design problem. *Journal of
  Organization Design* 10(2), 75–80. https://doi.org/10.1007/s41469-021-00095-2
- Shore, J., Bernstein, E. & Lazer, D. (2015). Facts and figuring: An experimental investigation of network
  structure and performance in information and solution spaces. *Organization Science* 26(5), 1432–1446.
  https://doi.org/10.1287/orsc.2015.0980
- Stasser, G., Stewart, D. D. & Wittenbaum, G. M. (1995). Expert roles and information exchange during
  discussion: The importance of knowing who knows what. *Journal of Experimental Social Psychology* 31(3),
  244–265. https://doi.org/10.1006/jesp.1995.1012
- Wegner, D. M. (1987). Transactive memory: A contemporary analysis of the group mind. In B. Mullen &
  G. R. Goethals (Eds.), *Theories of Group Behavior* (pp. 185–208). Springer.
  https://doi.org/10.1007/978-1-4612-4634-3_9
