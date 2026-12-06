# R8: help that gets taken, gladly

Founder, 2026-12-06 (screenshot of swarm `bainintro`: card "Help · @demo", To do, "@demo is blocked for 30m (stuck).
Open card: [starling-work:9d2d603c-1402-4f6f.... Check the blocker and report what would let the bird resume",
"Owner: Unclaimed · Waiting on reply", banner "@demo is blocked for 34m"; a second card whose face reads
"[starling-work:9d2d603c-..."): "help is not working as intended, i want enthusiastic agents that are happy to spin up
a subagent or jump on it themselves to help".

## What is wrong (verify each, then fix)
1. Nobody took it for 30+ minutes. planAssignments (bridge/swarm-work.mjs) offers a help item only to a bird that is
   `listening`, holds no claim, has no busy child and has capacity. In that swarm the Codex bird was out of capacity, the
   Antigravity peer was not reachable (relay failures: R7, in flight on bird/dipper) and the lead is never a worker. So a
   help request can wait forever while the lead and busy birds could have spared a subagent.
2. The request reads like a ticket ("Check the blocker and report what would let the bird resume"), invites a report
   rather than a rescue, and quotes a raw control tag as the card title ("Open card: [starling-work:9d2d…"). The second
   card's face is the raw tag too: cardGist (commit 91956bf) was meant to stop that; find the path that still shows it
   (a queue item whose delivery message became its own board card with the tag as title).
3. "Waiting on reply" with no owner: the card does not say who was asked or who could help.

## Build
- Who can help: every live bird with capacity, the lead included, in this order: a free bird; then a busy bird, asked
  to spare a native subagent (Claude Code Agent/Task, Codex spawn_agent, Antigravity invoke_subagent) without dropping
  its own work; then the lead. If one declines or is silent for a short window (pick it, minutes not tens of minutes),
  the next is asked; never two at once on the same item, never the bird that asked. When nobody at all can help
  (everyone out of capacity or unreachable) it becomes a Rider card that says exactly that.
- The ask itself, written for a colleague: who is stuck, on what (the card's real title and the original assignment),
  since when, what is already known (the stuck bird's last message, its harness state: e.g. "waiting on a permission
  prompt for <tool>", "out of Codex capacity until …", "silent since …"), and what done looks like: get the work
  moving. Unblock the bird if you can; otherwise take the task and finish it, or put a subagent on it now. Say in one
  line what you are doing so the board shows it. Plain, warm, short; no checklist, no bureaucratic tone, no emoji.
- The helping bird's guidance: templates/COLLABORATOR_BRIEF.md and the starling-swarm skill tell birds how to behave.
  Add the norm there (a peer's help request comes before polishing your own work; spin up a subagent rather than
  refuse; say what you took) in two or three sentences. templates/*.md were just copy-edited: match that voice.
  .agents/skills/starling-swarm/SKILL.md has someone else's uncommitted edits in the root checkout around lines
  85-88; keep your change small and away from those lines.
- Board: the help card shows who has it ("@x is on it · subagent" / "asked @x · 2m") instead of "Unclaimed · Waiting on
  reply", and never a raw [starling-work:…] tag anywhere (title, body, tooltip).
- Tests + COUNTERFACTUAL for each rule; fixtures for: all peers busy -> a busy bird is asked for a subagent; silence
  -> next bird; lead asked last; nobody -> Rider card; no raw tag in any card text.

## Rules
Own branch, "item R8: ...". This overlaps planAssignments, which pipit (R4, bird/pipit, being fixed after a REJECT) is
changing: help and takeover go before reviews there. Base on main after R4 and R7 merge; I will tell you. Until then
read, reproduce on the live snapshot (read-only: curl -s 'http://127.0.0.1:4399/api/snapshot'), and send me
CANDIDATE: your plan. Never stop the bridge on 4399; never message real birds in other swarms as a test.
