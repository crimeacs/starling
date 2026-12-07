# R16: the questions a bird asks, and the answers a lead gives first

Founder, 2026-12-07 00:50Z, with two slides of example questions a new team member asks a manager or peers, and a
note to bring your own first draft when asking: "lets integrate this too".

As with R15: the slides are the founder's reference. Do not copy their sentences or name their source in the repo.
Turn them into what a bird asks and what a lead answers, in Starling's words and mechanics.

What the slides teach, as behaviour
1. Ask with a proposal, not empty-handed: "I would do x, then y. Agree, or how would you do it?" One message,
   then start on your proposal unless told otherwise within the task's terms. (Their "bring your draft".)
2. At the start of a task, a bird should know, or ask once, in one message:
   - Outcome: what is expected at the end of this slice, and by when.
   - Role: what am I here (builder, explorer, judge, helper), and what should I NOT do.
   - Priority: of the things I hold, which first; what can wait.
   - Who knows: which bird or file to ask about this area (`./starling who`).
   - Report: how the asker wants the result (sha, path, render, what to check).
   - Other milestones I should know of (a release cut, a judge waiting).
3. When free or under-used: say so and offer ("I have capacity; I can take X" / "where can I help more"), and
   ask to watch or shadow a thread to learn an area.
4. When overloaded: say which tasks you hold and ask which is first and which can wait, instead of doing all
   badly or going silent.
5. Notes and handover: ask (or follow the stated format) where the notes go: the room, the thread, a file.

The better half of this is the lead's side: most of these questions should never need asking, because the
dispatch answers them. So:
A. templates/ASSIGNMENT.md and the `./starling dispatch` path: the assignment carries Outcome, Role, Priority,
   Ask (who knows), Report-as, and Not-yours. Look at what dispatch already has (--task, --artifact, the message)
   and add the least: e.g. optional flags or a checked template so a lead writing a dispatch sees the five slots,
   and a dispatch that leaves Outcome empty prints one line of advice (not a refusal).
B. "How a bird works" (templates/COLLABORATOR_BRIEF.md, the injected lines): at most two lines added or two
   existing lines sharpened, staying within the test's 12 lines / 1,300 characters: (i) if the assignment does
   not say the outcome, your role or what comes first, ask once, with your proposal; (ii) when overloaded, say
   what you hold and ask what is first. Line 11 already covers free birds; sharpen it to say "say you are free
   and what you could take".
C. The lead's skill block (.agents/skills/starling-swarm/SKILL.md, your R15 block; the other session's edits are
   elsewhere in the file): answer these in the dispatch; when a bird asks with a proposal, answer yes/no/change
   in the same turn.
D. docs/riding-a-swarm.md: two sentences for the rider at most.
Checkable: on today's journal, what share of the lead's task dispatches state an outcome and a report format?
Count it (script under work/release/evidence/R16/), so we know the baseline before the template changes it.
CANDIDATE first on thread release-values (short: the lines, the flags or template, the baseline number).
Then build on bird/osprey after merging main; ibis or the review queue's judge checks it.
