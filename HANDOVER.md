# Collaboration-first build brief

> **Archived prototype brief.** For current development, start with [AGENTS.md](AGENTS.md).

## 1. What the user asked for

The user enjoyed Antigravity's Swarm UI and wants a larger swarm combining actual Claude Code, Codex, and Antigravity sessions on their Mac. Each outer harness must retain its own native subagents. They prefer reusing the existing pane to avoid mistakes in replication, and are open to a branch if needed.

Confirmed goals:

- **Three genuine harnesses:** Claude Code, Codex, and Antigravity (`agy`).
- **Native freedom:** each can plan, invoke tools, and create its own native children.
- **20–50 outer agents:** the desired eventual scale.
- **M1+ accessibility:** straightforward setup and modest local overhead.
- **UI reuse preferred:** inspect the installed Antigravity Swarm implementation and existing bridges before designing a new pane.
- **Excellent collaboration:** the latest instruction takes priority over the earlier infrastructure-heavy proposals.

An 8 GB M1 was proposed as a useful low-end validation target. It is not a statement of the user's hardware. Fifty simultaneously busy roots with descendants on that machine remains unproven; do not quietly substitute fifty saved sessions for that requirement.

## 2. The product behavior

The product is a shared project room with a clear goal and understandable responsibility. It lets an agent find a relevant collaborator, ask for help, negotiate boundaries, challenge an actual artifact, and hand off work with context.

### Shared brief

Keep the goal, constraints, acceptance criteria, current task owners, and accepted decisions easy to find. Link detailed evidence rather than repeatedly copying complete transcripts. New collaborators should receive enough context to contribute immediately.

### Ownership

One agent is accountable for assembling the overall outcome. Individual tasks have one current owner. Peers may discover and claim useful work, ask each other for help, use native children, or transfer ownership when the recipient accepts. The overall owner need not relay every exchange. Roles are task-specific; no provider is permanently assigned to planning, coding, or review.

### Conversation

Requests identify the desired outcome, relevant artifact/context, and what is blocking the sender. Address a known collaborator directly; otherwise post an open help request that a peer can claim. Replies can ask clarifying questions. Keep a conversation attached to the work it concerns. Publish decisions to affected collaborators; detailed exchanges can stay with their participants. Label observations, hypotheses, and accepted decisions distinctly so repetition cannot silently promote an assumption into fact.

### Review and resolution

Reviewers inspect an actual diff, test, or artifact. The owner fixes a finding or explains its resolution against evidence. Verification completes the loop. A reviewer may find no defect; do not manufacture one to make the demo look collaborative.

### Native children

Each outer agent retains its normal native workflow. The room does not need to centrally plan every descendant. Do not flatten children into independently scheduled outer agents merely to populate the UI, and do not disable them to simplify the integration.

## 3. Current working recommendation

**Use hcom as the first communication candidate.** Its actual CLI and source paths were exercised on Linux during the de-risking sprint, yielding local fixes and regression checks. The three genuine harnesses have not yet collaborated on the user's machine. See `CHANGES_AND_EVIDENCE.md` and `validation/README.md`; the old release and newer source share the 0.7.31 version label, so use revision provenance rather than the label.

The intended composition is small:

1. Genuine installed harnesses, with their existing authentication and native tools.
2. Existing cross-harness discovery and messaging, initially evaluated through hcom.
3. A concise shared project brief and artifact references.
4. The reused Swarm pane, connected by the smallest necessary adapter.

Prefer existing facilities for persistence and session control. Keep one owner of each real session. If a UI host is introduced later, verify how it attaches to or owns those sessions rather than stacking two competing launch/control mechanisms.

This is a working recommendation, not a claim that the user selected hcom or that hcom and Google's renderer already integrate.

## 4. UI requirement

The pane should answer: Who owns this? Who is helping? What question blocks progress? What changed? What is ready for the user?

The current visual reference is [ui/demo.html](ui/demo.html), with source and integration instructions in [ui/README.md](ui/README.md). It uses original code-drawn starlings: up to eight primitives on a 32-unit grid, rendered by SVG or Canvas 2D. This supersedes the earlier raster/GIF assets. Use small characters in compact rows with stable names, harness labels, and explicit text state; keep tasks, conversation, review resolution, and reported native children in the selected detail. No scenery or shared world is required.

The reference is an offline, simulated component with captured-identity action callbacks. Its 3/24/50-row examples exercise presentation only. Adapt its character and interaction decisions to verified surfaces in the existing pane; the reference does not establish an Antigravity avatar API or implement a live provider adapter. Narrow embedding stacks by container width. See [ui/INTEGRATION.md](ui/INTEGRATION.md) for the boundary between this presentation model and hcom records.

A relationship between agents should open the actual request, discussion, and outcome. Task grouping matters more than displaying every message to every participant. Native descendants can remain expandable under their harness.

Use an unbound controller to observe hcom's event journal, with one follower and a separate UI cursor. Do not consume native-agent inboxes to populate the pane. Keep JSON send receipts; a failed command does not necessarily mean its outgoing event was not committed. Display delivery, acknowledgement, and completed work as different facts.

Earlier source work found Powerpack code that locates and proxies Google's installed Swarm renderer. That establishes a reuse lead, not a ready-made mixed roster. Its current bridge reads Google-native records and rejects its sidecar send/start operations as read-only.

Project mixed-session data separately. Preserve existing native swarm data. No Google renderer assets are included in this package, and no redistribution grant was established. Local discovery of a user's installed assets and bundling those assets into a public installer are separate questions.

Paseo is an optional integration host because an existing bridge targets it. It is not required for the first communication experiment. Its plugin-facing API was previously verified for creation, messages, steering requests, permissions, and observation; standalone foreground Stop was absent from the inspected public handle although a lower-level cancellation method exists. Recheck current versions only if this route becomes necessary.

## 5. What to keep small

Reuse before adding infrastructure. The first milestone does not require a new global scheduler, generalized event framework, billing dashboard, standalone provider adapters, or a comprehensive descendant lifecycle engine. The archived SQLite model is a research fixture, not starter production code.

Essential behavior still matters: messages must reach the intended collaborator; ownership must be understandable; quiet output must not be presented as completion; existing native Stop/approval controls must remain available. Add more machinery when a concrete observed failure demands it.

The eventual 20–50-agent UI should group work and keep conversations targeted. M1 operation should use bounded visible history and load detail when needed. Actual concurrent capacity is a later measurement, not a reason to delay proving useful collaboration.

## 6. Current evidence and unknowns

| Item | Status |
|---|---|
| hcom messaging | Actual CLI checks and 50-identity/150-message routing exercise passed after a local inbox fix; no live provider exchange. |
| hcom native hook handling | Focused Rust tests and synthetic hook payloads executed; conditional Claude child-ID protection added. Real provider child emission remains a live gate. |
| cmux launch quoting | Narrow local fix and real shell-parser checks; cmux/macOS runtime untested. |
| Antigravity idle readiness | Upstream Nov 28 fix present at pinned HEAD; 17 relevant tests passed. Older same-version release lacks it. |
| Exact installed Swarm renderer can be bridged | Existing Powerpack source demonstrates a reuse approach. |
| Mixed-harness roster and action routing in that renderer | Not implemented or validated. |
| Native starling characters and compact UI component | Source and self-contained offline demo included; live adapter and browser/Mac validation pending. |
| Existing adapters expose various lifecycle operations | Source-reviewed, provider/version-specific. |
| All three native child workflows survive the chosen communication setup | Needs a real local test. |
| Three-agent collaborative task | Not run yet. |
| 20–50 real agents on an M1 | Not measured. |
| Earlier source probes and synthetic tests | Executed on Linux; included separately as background. |

An isolated upstream hcom checkout was built and modified on Linux. The package includes its source patch and reproduction files, not a prebuilt executable or the entire checkout. No real provider inference, Mac inspection, user-runtime installation, sign-in, public release, or upstream contribution was performed. Test state was disposable; this package starts no services by itself.

## 7. What the next agent should return

Deliver a working small collaboration, with its launch/reproduction instructions and evidence. Show the actual request/reply, ensuing action, reviewed artifact, and resolution. State native-child behavior and the UI integration status separately. If blocked, identify the concrete missing capability and smallest useful next change; preserve the part that already works.
