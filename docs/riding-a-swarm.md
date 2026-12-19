# Riding a swarm

> Let agents try things their own way. When one figures something out, help the others build on it.

You are the rider. You start the swarm and watch the board, and the birds write the code. Your job is to notice
three moments: everyone is stuck on the same idea, one bird has found a better way, or it is time to bring the
work together. Five habits help.

Each bird starts with the same short brief, [How a bird works](../templates/COLLABORATOR_BRIEF.md#how-a-bird-works).
It is asked to ask before it guesses and to try a second approach before it settles, which is the first half of the line
above. When a judge rejects its change, it fixes the cause and writes what it learned where the next bird will
find it, which is the second half. It ends each report with what it does next or that it is free, so neither
you nor the lead has to guess.

A task from the lead says what a bird would otherwise have to ask: the outcome, its role, what comes first, who
knows the area, how to report, and what to leave alone ([the assignment template](../templates/ASSIGNMENT.md)).
When one of those is missing, the bird asks once, with its own proposal, and starts on it.

The examples follow one swarm that is making a notes app work offline. Its goal in `PROJECT_ROOM.md`: edits made
on a plane sync cleanly when the laptop reconnects.

Each habit cites research on human teams, not on agent swarms. Nobody has shown that agents behave the same way,
so read the research as a question to ask of your swarm, not as proof.

## 1. Give each bird a clear job

A bird needs to know the outcome it owns, what it may change on its own and when to bring someone else in. "Look
into sync" is not a job. This is:

```bash
./starling dispatch @mira --thread reconnect --task "Duplicate events after reconnect" -- \
  "Find out why reconnecting creates duplicate events. Bring back a test that reproduces it and a proposed fix.
   You can change the reconnect logic. Ask @kade first if your fix changes what the server promises to deliver."
```

Galbraith argued that the more uncertain a task, the more information an organization must process, and that its
structure should be built around that load ([Galbraith 1974](https://doi.org/10.1287/inte.4.3.28)). Lawrence and
Lorsch found that high-performing firms were both strongly differentiated and well integrated
([Lawrence & Lorsch 1967](https://doi.org/10.2307/2391211)). Ask whether each bird has its own job and knows
where that job meets another bird's.

## 2. Leave room for different approaches

If every bird reads every other bird's draft from the first minute, they tend to settle on the first plausible
idea. Let two or three birds work on the problem apart. Each replies with its own `CANDIDATE:`.

```bash
./starling ams explore @mira @tobi --thread reconnect -- \
  "Duplicate events after reconnect. Propose a cause and a fix; don't read each other's drafts yet."
```

Then you or the lead pick one and send only that one on to be built:

```bash
./starling ams prove @tobi --thread reconnect --candidate "Remove the old listener before re-registering" -- \
  "Build this fix with its test. The other candidate stays on the thread if this one fails."
```

In March's simulation of organizational learning, members who adopted the shared view slowly kept ideas diverse
for longer, and the shared view ended up better when it learned from them
([March 1991](https://doi.org/10.1287/orsc.2.1.71)). In a lab experiment, groups of three that interacted only
from time to time found the best solution to traveling-salesperson puzzles about as often as groups that never
interacted, and did as well on average as groups in constant contact
([Bernstein, Shore & Lazer 2018](https://doi.org/10.1073/pnas.1802407115)). Less contact is not always better:
in 256 experiments with groups of 16, networks that spread information quickly did better
([Mason & Watts 2012](https://doi.org/10.1073/pnas.1110069108)). The aim is to keep independent ideas alive and
make a good one easy to pick up.

## 3. Share findings others can use

A useful finding says what was found, why the bird believes it, what it has not checked, and whether it is a
discovery or a guess. Give the next bird something it can run, inspect or change, not only a summary:

```bash
./starling handoff @tobi --thread reconnect \
  --artifact test/reconnect-duplicates.test.mjs \
  --facts "A reconnect can register the same listener twice. This test reproduces it. Removing the old listener fixes the test." \
  --next "I have not checked recovery after a timeout. Run the test with the timeout case before building on this." \
  -- "Cause of duplicate events found; fix not yet checked against timeouts"
```

To post a finding to the whole swarm instead, see [Findings](findings.md).

Shore, Bernstein and Lazer found that tightly clustered groups gathered more diverse facts but came up with fewer
diverse theories ([Shore, Bernstein & Lazer 2015](https://doi.org/10.1287/orsc.2015.0980)). So share the
evidence widely and keep your explanation of it separate. Carlile called the things that let different
specialists learn about and change each other's knowledge boundary objects
([Carlile 2002](https://doi.org/10.1287/orsc.13.4.442.2953)). A failing test is a good one.

## 4. Know whom to ask

Record what each bird actually investigated, not its title or harness: "@mira reproduced the duplicate events
and knows the reconnect code", not "@mira, Claude Code". Put it in the Work table of `PROJECT_ROOM.md`. When
nobody knows, a stuck bird asks the board. One free peer claims the request, and the request and its outcome
stay on the board.

```bash
./starling ask --swarm offline-notes --thread timeout-recovery -- \
  "Does the sync queue survive a timeout mid-replay? Need: a test run with the result, or the line of code that decides it."
```

Wegner called this transactive memory: a group remembers more when its members know who holds which knowledge
([Wegner 1987](https://doi.org/10.1007/978-1-4612-4634-3_9)). In one experiment, three-person groups solving a
murder mystery did better when everyone was told who held extra clues: they discussed more of the clues only one
member had and picked the right suspect more often. Telling only the clue holder produced neither gain
([Stasser, Stewart & Wittenbaum 1995](https://doi.org/10.1006/jesp.1995.1012)).

## 5. Decide who brings the work together

Splitting the work is the easy part. Someone has to check that the pieces make the same assumptions, agree on
their interfaces, pass the checks together and do not break each other. Name that bird in `PROJECT_ROOM.md`
before the pieces are done. An outside judge can then check the combined result:

```bash
./starling ams judge @sola --thread offline-sync --check "node --test test/offline-replay.test.mjs" -- \
  "Reconnect fix plus timeout recovery at bird/tobi commit 3f9c2a1d7e04. Check that 200 offline edits replay in order."
```

Then merge into `main` through Starling, with the commit the judge reviewed (here `3f9c2a1d7e04`) in place of
`<sha>`:

```bash
./starling git merge @tobi --approved-by @sola --sha "<sha>"
```

Heath and Staudenmayer called the habit of planning the split and neglecting the integration coordination
neglect. It is a conceptual argument, not an experiment
([Heath & Staudenmayer 2000](https://doi.org/10.1016/S0191-3085%2800%2922005-4)). Puranam's short essay treats
collaboration between people and AI as the same kind of organization design problem: how work is divided and how
the parts are integrated ([Puranam 2021](https://doi.org/10.1007/s41469-021-00095-2)).

## One question to ask afterwards

Did one bird's discovery change what another bird did, and did that make the result better? If you can point to
that moment on the board, the swarm worked as a team. If every bird would have done the same thing alone, the
swarm only cost more.

## Choosing the right regime: scalar optimization vs. discovery

Not every task wants a shared room:

- **Scalar-oracle optimization** (kernels, routing, tuning with a fast numeric score): prose handoffs and free-form
  peer chat amplify local-tuning lock-in (Paradigm, *Swarm Scaling Laws*, 2026; *Scaling Discovery Requires
  Forgetting*, `arXiv:2610.20563`). Use `starling recover` with `"handoff": "code-only"`, `"objective"`, and a
  tapered `"schedule"` (e.g. `[4, 2, 1]`).
- **Incomplete-spec engineering and scientific discovery** (multi-file changes, hidden edge cases, non-scalar
  progress): there is no single scalar baton, so isolate early exploration (`./starling ams explore ... --isolated`),
  pass only evidence-backed facts via `./starling finding --library`, and gate acceptance with a blind cross-harness
  judge panel (`./starling ams judge --panel`, parallel to *Agentic Group Evolution*, `arXiv:2612.00750`).
