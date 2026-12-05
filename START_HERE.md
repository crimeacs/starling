# Handover to Antigravity

**Current direction: make collaboration excellent; keep the implementation small.**

Updated December 3, 2026 after a focused de-risking sprint and UI refinement. This package contains the build brief, actual hcom source fixes, reproductions, a read-only Mac preflight, and a code-drawn UI reference. It is not a working extension or a validated Mac deployment.

## The goal

Build a useful swarm of **real Claude Code, Codex, and Antigravity (`agy`) sessions** on a Mac. Each harness remains free to use its native subagents. Prefer reusing the **existing Antigravity Swarm UI** rather than reproducing it from screenshots. The eventual target is **20–50 outer agents**, with an accessible **M1+** experience.

The user asked for a simpler implementation and simpler starlings drawn directly in code. Focus on agents asking for help, sharing context, reviewing actual work, resolving findings, and handing off responsibility without the user relaying messages.

## Read in this order

1. [CHANGES_AND_EVIDENCE.md](CHANGES_AND_EVIDENCE.md) — fixes, executed checks, and remaining live gates.
2. [HANDOVER.md](HANDOVER.md) — requirements and the small collaboration design.
3. [FIRST_MILESTONE.md](FIRST_MILESTONE.md) — the next real demonstration and its acceptance criteria.

For the UI work, read [ui/README.md](ui/README.md) and inspect [ui/demo.html](ui/demo.html). [ui/starling.mjs](ui/starling.mjs) draws the compact characters; [ui/swarm-ui.mjs](ui/swarm-ui.mjs) supplies the presentation reference. The demo uses simulated data and has no live Mac or provider integration.

[COLLABORATION_LESSONS.md](COLLABORATION_LESSONS.md) incorporates the supplied podcast and its underlying swarm research. Consult [SOURCES.md](SOURCES.md) and [validation/README.md](validation/README.md) for provenance and reproduction.

Use [templates/PROJECT_ROOM.md](templates/PROJECT_ROOM.md) and [templates/COLLABORATOR_BRIEF.md](templates/COLLABORATOR_BRIEF.md) only if existing tools do not already provide an equivalent shared brief.

**Do not begin by reading every archived research file or rebuilding its coordinator model.** The material in `background/` preserves evidence; it is not the implementation specification. Its earlier Paseo-first architecture is superseded by the collaboration-first direction.

## First action

Inspect the actual local environment and repository. Run `bash validation/preflight/preflight.sh` from the intended launch terminal; it invokes no agent binaries and changes no configuration. Resolve the tested hcom revision and fixes using `validation/README.md`. Then attempt one real cross-harness request and reply and develop that into `FIRST_MILESTONE.md`.

`hcom` is the current communication candidate because it supports the three requested harnesses and its actual Linux messaging paths have now been exercised. It has not been tested against the user's installations. **The old release and newer source both report 0.7.31; the version label alone does not identify the code.** Use the pinned commit plus included patch, or verify an upstream equivalent. Use an existing working equivalent if local evidence makes it simpler; record the reason.

## Current UI direction

Use terminal-style density: a small code-drawn starling per outer agent, a stable label, and explicit text state. Selection opens the task, request/reply, and review details. Observed native children are collapsible under their owning harness; preserve unknowns where the integration cannot observe them. Keep actual native session, Stop, and approval controls reachable when connected. Idle animation is cosmetic.

The code-drawn characters supersede the earlier raster/GIF asset direction. Keep the presentation compact, with no scenery, world, or metaverse. It introduces no scheduler. **Exact original Swarm-pane reuse remains preferred:** inspect real extension surfaces before wiring this reference into it. The demo does not establish a custom-avatar API or ship a replacement pane.

## Ready-to-paste kickoff

The file [ANTIGRAVITY_PROMPT.txt](ANTIGRAVITY_PROMPT.txt) is the receiving agent's kickoff prompt. Extract the archive into a project folder, open that folder in Antigravity, and paste that file's contents.

## Current implementation status

- Product direction and first milestone: specified.
- hcom messaging: actual Linux CLI tests, a 50-identity/150-message routing exercise, and focused source tests executed; no live provider exchange yet.
- hcom fixes: local source patch and reproducible checks included; no upstream PR or public release.
- Mac preflight: provided and fixture-tested on Linux; Mac execution remains pending.
- Compact starling UI: code-drawn presentation reference with simulated data; no live session controls or provider connection claimed.
- Exact Swarm renderer reuse: prior source evidence exists; mixed-harness projection and controls are unimplemented.
- Real extension/app: not built.
- M1 capacity: unmeasured.
- Earlier Linux source probes and synthetic coordination tests: included as optional background, with their original limitations.
