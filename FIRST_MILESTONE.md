# First milestone: one goal, three real collaborators

This is the next build target. It has not been executed.

## A. Inspect the actual environment

Read existing project instructions. Identify the selected repository, macOS/chip/RAM, installed `claude`, `codex`, `agy`, and any `hcom` installation. Start with `bash validation/preflight/preflight.sh`; it does not execute these tools. Use existing authentication without collecting credential contents. Follow `validation/README.md` for the pinned source and patch. The 0.7.31 version label alone is insufficient; ordinary hcom help/version execution may also enter update-check logic.

Use the same deliberately selected hcom state directory for the three participants. Keep it outside protected tool directories and outside an unrelated project; do not inadvertently give each worktree a different room. Inspect existing overrides before launch. The first hcom/agy launch can modify persistent Antigravity hooks; preserve the prior configuration and check coexistence as part of the real trial.

If no project has been selected, use an isolated small fixture for the communication proof rather than modifying an unrelated repository. Keep any chosen example and its synthetic nature explicit.

The hcom README's basic launch forms are `hcom claude`, `hcom codex`, and `hcom agy`. Verify current help and local behavior before building around them. The handover does not contain an installer or invoke these commands automatically.

## B. Prove one exchange first

Have one real harness ask a second a specific question about the selected task, supplying the relevant file/test/context. Have the recipient reply through the same communication layer. Verify the reply actually reaches the sender and affects its next action.

Resolve any delivery problem here before adding a UI adapter or additional workers.

## C. Complete the three-harness loop

Use one bounded bug or feature with an observable acceptance test established before collaboration begins. Example assignments are flexible:

1. The owner states the goal and asks a peer to reproduce a failure or examine an assumption.
2. The peer returns evidence and can ask a clarification; the owner answers it.
3. An agent implements a proposed change with clear ownership of the edited files.
4. The third harness reviews the actual result, checking an edge case or acceptance criterion.
5. The owner addresses the finding/question, or explains a supported resolution.
6. The relevant check runs, and the owner returns a coherent result to the user.

Include one discoverable help request if the right collaborator is not known in advance; do not build a new board solely for this check. An existing room message plus an explicit claim/reply is sufficient. Keep detailed exchanges targeted. A shared belief needs evidence before it becomes a decision; agreement among agents is not an acceptance test.

Permit the agents to use their native children. Include a small native-child check for each harness; record any capability or delivery problem rather than disabling the feature to obtain a pass. A native child does not have to become a separately addressable hcom member. Codex deliberately excludes its internal child hooks, and Claude's hcom child records attach to the root. Capture the actual agy root/child hook identities: a fixture proved that a second conversation under the same process binding can rebind the root, but real child inheritance has not been established. Do not break legitimate /clear behavior with an unproven blanket fix.

## D. Connect the existing Swarm pane

Read [ui/README.md](ui/README.md) and inspect [ui/demo.html](ui/demo.html), [ui/starling.mjs](ui/starling.mjs), and [ui/swarm-ui.mjs](ui/swarm-ui.mjs). The current direction uses simpler characters drawn in code, superseding the earlier raster/GIF assets. This is a presentation reference with simulated data, not a live provider integration or a shipped replacement pane.

Inspect available installed assets/integration surfaces and the Powerpack reference. Attempt the smallest mapping from the three real participants and their conversations to the pane. Keep actual agent/session identities stable and native data untouched.

Keep terminal-style density: a small starling, stable name, and explicit text state for each outer agent. Selecting it opens the task, request/reply, and review details. Show observed native children in a collapsible group under their owning harness, and keep unavailable observations explicit. Make the actual native session, Stop, and approval controls reachable when connected; the demo must not imply that a visual control already operates a real agent. Idle animation remains cosmetic. Use no scenery, world, or metaverse, and add no scheduler for this presentation.

Read the event journal for display; never run consumptive `listen` against each native agent's inbox. Use one follower and a UI-owned cursor. `validation/messaging/findings.md` documents the tested commands, JSON send receipts, reset marker, and retry ambiguity.

Exact original renderer reuse is still preferred. Verify how its real surfaces can accept the presentation and data; do not assume an arbitrary character or asset API exists. If it cannot accept the needed projection without a substantial change, preserve the working conversation proof and document the exact interface gap. A replacement dashboard is not the default next step.

## Acceptance criteria

- All three participants are actual requested harnesses.
- At least one help request, follow-up/reply, and artifact-based review happen through the collaboration channel.
- A peer's contribution changes or substantiates the owner's next action; the exchange is not merely ceremonial status reporting.
- The user does not copy messages or repeatedly re-explain context.
- Task ownership and current blockers are understandable.
- Native child spawning works in each harness through the chosen integration. If a child workflow is blocked or broken, report the collaboration proof as partial and identify the blocker; do not disable native children to obtain a pass.
- The UI shows real evidence if connected; otherwise the specific reuse blocker is stated.
- The compact UI preserves stable selection, explicit text state, native-child grouping where observed, and access to real native controls. Its simulated preview and cosmetic animation are clearly distinguished from live behavior.
- Results distinguish executed behavior, source/documentation claims, and untested assumptions.

## Short evidence record

Record versions, the selected task, real participant identities, a small conversation excerpt or event references, the reviewed artifact/diff, the owner's resolution, and the verification result. Redact secrets. Report findings honestly, including a review that found no issue.

The milestone succeeds through useful collaboration. It makes no claim about 50-way concurrency or low-end Mac capacity. Increase scale only after the loop works.
