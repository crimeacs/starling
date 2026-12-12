# De-risking sprint: what now has evidence

> **Archived prototype results.** For current checks, see [CONTRIBUTING.md](CONTRIBUTING.md#focused-checks).

Updated December 3, 2026. **The communication candidate now has actual source fixes and reproducible checks. The three-provider Mac product is still the next milestone.**

## Native character UI added to this revision

The user's latest visual direction is implemented as original code-drawn starlings and a compact presentation component in [ui/](ui/README.md). The self-contained demo has 3, 24, and 50 simulated outer-agent rows. SVG and Canvas share one primitive definition; the runtime needs no raster assets or animation loop. Current status remains explicit text, native children may be unknown, and simulated sends are clearly identified.

Review corrected focus/scroll loss during updates, viewport-based layout clipping in narrow embedded panes, deferred session actions after panel destruction, malformed-record handling, and eye geometry during a blink. Focused validation is in [ui/validate-ui.mjs](ui/validate-ui.mjs), with its executed result in [ui/validation-results.json](ui/validation-results.json). Controller checks use a minimal mock host; they do not establish browser layout or accessibility behavior. Actual browser, Antigravity, macOS, and provider integration remain pending. Existing hcom code and its recorded results were preserved.

## Four bounded fixes

All local modifications are combined in `validation/hcom-fixes.patch`, based on hcom commit `47e6d9f94618e695f2e6125c2fe1553149dd62eb`. They have not been submitted upstream or released.

| Area | Observed problem | Change and evidence |
|---|---|---|
| CLI inbox acknowledgement | An old receive operation could mark a replacement participant's inbox read. In the official Linux release reproduction, its cursor moved from 1 to 52. | Capture the participant incarnation before reading, then conditionally acknowledge that incarnation after output succeeds. Same six CLI checks: release 5 pass / 1 expected failure; patched 6 pass. |
| Automatic hook acknowledgement | The hook path read the inbox before capturing its incarnation. A deterministic replacement between those steps consumed a resumed inbox. | Carry the original incarnation into the acknowledgement. Actual Rust baseline regression fails with 0 unread instead of 1; the patched common-hook group passes all 41 tests. |
| Claude child ownership | Two fixture roots reporting the same child ID could transfer or delete the first root's hcom child record. | Scope allocation, routing, and stop handling to the root session. Three failing collision fixtures now pass; two ordinary controls also pass. This is conditional defensive handling, not a naturally observed provider collision. |
| cmux launch path | The built-in command inserted a script path into reparsed shell text without quoting. | Quote only that built-in shell-command slot. Two new Rust tests pass, including real shell parsing of paths with spaces, apostrophes, and metacharacters. Baseline failure is source-derived; no actual cmux/Mac launch was performed. |

The messaging changes fence cursor/announcement acknowledgement. They do not make every lifecycle/status update atomic, retract output already written to an old process, or provide exactly-once processing. The existing `created_at` incarnation convention remains an upstream assumption. The Claude change rejects a second colliding hcom child; it does not change the global unique-ID schema or disable the child's ordinary native tools. The foreign actor token seen in the prepatch fixture would have been rejected downstream; usable foreign authority was not demonstrated.

## Existing upstream fix that must not be lost

The pinned Nov 28 source already contains an Antigravity readiness fix: a colored idle mode hint could otherwise be mistaken for a user draft, preventing message injection. All 17 relevant screen tests passed. **The older Oct 21 release and this newer source both identify as 0.7.31.** Checking only `hcom --version` cannot establish that the fix is present. The readiness change is already in the base; do not apply it twice.

## Executed checks

| Check | Observed result | Scope |
|---|---:|---|
| Messaging CLI regression driver | 6/6 pass on final combined binary | Real hcom executable and disposable SQLite state |
| Native-hook CLI driver | 5/5 pass on final combined binary | Real hcom hook dispatcher, synthetic provider payloads |
| UI event-follower probe | 4 checks pass | Actual follower, inbox preservation, saved-cursor restart, no old-event replay; database reset untested |
| Bounded routing exercise | 50 identities, 150 sends, all 50 inboxes matched | At most 8 concurrent CLI commands; zero coding agents or native descendants |
| Inline acknowledgement Rust tests | 2/2 pass | Added regressions |
| Common hook Rust group | 41/41 pass | Automatic delivery and related existing behavior |
| Native-child/coexistence Rust groups | 110 pass | 96 Claude hooks, 11 allocation, 2 Codex/merge, 1 Antigravity coexistence |
| Antigravity screen Rust group | 17/17 pass | Upstream readiness fix and controls |
| cmux Rust tests | 2/2 pass | Substitution boundary and actual shell parsing |
| Existing send-delivery integration target | 23/23 pass | Neighboring upstream messaging behavior |
| Claude plugin JavaScript tests | 16/16 pass | Actual upstream tests using its mock host API |
| Passive preflight fixtures | 8/8 pass | No agent execution, no fixture writes, no secret output, path/version controls |

These are focused checks, not a claim that the entire upstream suite passed. The 50-identity exercise ran earlier in the sprint on the patched messaging build; the six messaging and five hook fixtures were rerun on the final combined build. Exact commands, scopes, and raw results are in `validation/`.

## Decisions that avoid integration mistakes

- **Observe the journal, not native inboxes.** A UI that calls `listen` as each agent can consume messages intended for that agent. Use one unbound event follower and a UI-owned cursor. Its 250 ms polling is already implemented upstream.
- **Keep receipts and reconcile uncertain sends.** An outgoing event can persist before a command fails while printing incoming messages. A nonzero exit does not prove nothing was sent. Delivery, acknowledgement, and action are separate facts.
- **Name controls by their actual behavior.** `hcom stop` disconnects interactive participation but can terminate headless sessions. It is not a uniform native-turn interrupt. See `UI_INTEGRATION.md`.
- **Preserve first-run configuration.** Antigravity hooks can be installed persistently on first launch. The passive preflight identifies paths and overrides without reading credentials or modifying configuration.
- **Start with one of each harness.** hcom limits one agy launch command to ten agents; that is not a global fleet limit or a reason to prematurely build a scheduler.

## What still requires the actual Mac

1. A useful live request/reply/review across genuine Claude Code, Codex, and agy sessions.
2. Native child execution in each harness. In particular, capture real agy child hook provenance before changing its session-binding behavior; the observed alternate-conversation rebind might be legitimate `/clear` behavior.
3. Mixed-session projection and correct actions in the installed Swarm renderer. Asset presence alone does not establish an integration API.
4. macOS terminal behavior and capacity with real busy roots and their children. No M1 memory, throughput, or 20–50-agent concurrency claim is supported yet.

The updated collaboration brief also incorporates the supplied podcast and controlled swarm research: discoverable help requests, flexible task ownership, compact handoffs, explicit evidence, and acceptance checks established before agents begin. That changes how the three-agent trial works without adding a new orchestration platform.
