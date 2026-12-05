# Primary references

Research date: December 3, 2026. Recheck current interfaces only when implementing against them. These links document candidates; none proves compatibility with the user's installed versions.

The current hcom execution evidence is pinned to commit [`47e6d9f94618e695f2e6125c2fe1553149dd62eb`](https://github.com/aannoo/hcom/commit/47e6d9f94618e695f2e6125c2fe1553149dd62eb) plus the local patch in `validation/`. Read `CHANGES_AND_EVIDENCE.md` for before/after checks and precise limitations. Main-branch links below are discovery references, not immutable build identities.

## Start here

1. **hcom — cross-harness communication candidate**  
   https://github.com/aannoo/hcom/blob/main/README.md  
   Its supported-tools table lists automatic delivery for Claude Code, Codex, and Antigravity CLI. Actual hcom CLI messaging and hook fixtures have now been exercised on Linux; live native-child preservation on the user's Mac remains untested.

2. **Powerpack — installed Swarm renderer reuse lead**  
   https://github.com/vecyang1/paseo-powerpack/blob/main/server/swarm-workflow-handlers.ts  
   Inspected Git blob: `2fdfd0390f7105d5e3d8db2e86776a4efb1121fe`. Locates/proxies the installed renderer and reads native swarm data. Existing sidecar send/start stubs are read-only; mixed roster/control needs an adapter. The archived reader probes are against this bridge, not Google's iframe API.

## Consult only if needed

3. **Paseo plugin API**  
   https://github.com/getpaseo/paseo/blob/main/public-docs/plugins/reference.md  
   https://github.com/getpaseo/paseo/blob/main/packages/client/src/index.ts  
   https://github.com/getpaseo/paseo/blob/main/packages/client/src/daemon-client-core.ts  
   Possible host API if the renderer route requires it. Previously verified creation, send/steer requests, permissions, observation, and a public foreground-Stop gap. Choosing Paseo is optional.

4. **Native background-task observations**  
   https://code.claude.com/docs/en/agent-sdk/typescript  
   Version-dependent task snapshots/reconciliation. Useful only if a live integration problem requires deeper lifecycle handling.

5. **Official runtime integration reference**  
   https://learn.chatgpt.com/docs/app-server  
   Codex's native integration reference. Existing communication/host adapters should be tried before implementing another one.

6. **Antigravity terms**  
   https://antigravity.google/terms/  
   Current canonical terms inspected during research permit wrapping the unmodified harness through supported interfaces. They do not establish redistribution rights for Google renderer assets. Keep authentication with the official runtime.

More source provenance, including file blob identities and version caveats, is preserved in the optional earlier research archive.

## New collaboration evidence

- [User-supplied Lex Fridman episode](https://podcasts.apple.com/us/podcast/lex-fridman-podcast/id1434243584?i=1000805143809) and [official transcript](https://lexfridman.com/daniel-kokotajlo-transcript/). The relevant first chapter discusses emergent help requests, coordination, handoffs, and mistaken shared assumptions.
- [METR's underlying incident investigation](https://metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/).
- [METR's controlled swarm experiments, Appendix J](https://metr.org/blog/2026-11-20-q4-2026-capability-update/). Mixed, configuration-sensitive results; the package's design inferences are separated from those observations in `COLLABORATION_LESSONS.md`.
- [cmux CLI contract](https://github.com/manaflow-ai/cmux/blob/main/docs/cli-contract.md), used to verify that its command string crosses a shell-parsing boundary.
- [Official Antigravity hooks](https://antigravity.google/docs/hooks/) and [subagents](https://antigravity.google/docs/subagents). They do not establish actual native-child hook inheritance for this Mac trial.
