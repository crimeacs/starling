# Actual hcom hook checks: bounded results

Tested December 3, 2026, in Linux with an isolated hcom database and synthetic
hook payloads. No model CLI or paid inference ran. These checks do not establish
that any provider emits a particular child payload on a Mac.

Source baseline: `aannoo/hcom` commit
`47e6d9f94618e695f2e6125c2fe1553149dd62eb`. Both that source and the downloaded
older release identify as `0.7.31`; the version string alone does not identify
the tested code. The final combined debug binary also contains the separate
inbox acknowledgment fixes in `src/cli_context.rs` and `src/hooks/common.rs`,
plus the cmux command-quoting fix in `src/terminal.rs`.

## Implemented: reject a child ID already owned by a different Claude root

The real release binary and a compiled prepatch HEAD binary exhibited three
behaviors with two valid roots reporting the same child `agent_id`:

1. `SubagentStart` silently transferred the existing child's hcom ownership.
2. A foreign `PreToolUse` reached the existing child's status/token handling.
   The token was issued against the wrong session and downstream validation
   would reject it; a usable foreign token was **not** demonstrated.
3. The foreign `SubagentStop` deleted the first root's child from hcom.

The narrow patch in `src/instance_names.rs` and `src/hooks/claude.rs` checks root
session ownership before these operations. It preserves same-session resume and
parent-name rebinds. Three CLI regressions failed before the patch and passed
afterward. Two ordinary child/tool controls also pass.

This is a **conditional namespace collision defense**, not an observed natural
collision in current Claude Code. The database still enforces a globally unique
child ID: the second colliding child cannot participate in hcom until the
conflict is resolved. Its ordinary native tools remain permitted by these hooks.

## Executed checks

| Check | Result | What it establishes |
|---|---|---|
| Real hcom CLI hook fixtures | 5 passed after patch; 3 collision cases failed before | The actual hook dispatcher applies the bounded ownership guards |
| Claude hooks and allocator Rust suites | 96 + 11 passed | Includes same-session resume, name rebind, native Agent handling, ordinary shell preservation, and the 3 added regressions |
| Codex child guard and caller-hook merge | 2 passed | Synthetic native child hooks leave the outer instance untouched; user hook entries survive merging |
| Antigravity hook-group coexistence | 1 passed | Other configured hook groups survive hcom setup in a temporary configuration |
| Actual Claude plugin JS source and upstream tests | 16 passed | Plugin polling/session-switch logic under upstream's **mock host API**, with Node assertions replacing its unavailable test-library import |

The total is 110 distinct Rust tests, 5 external CLI fixtures, and 16 mocked-host
plugin tests. These are not 131 live provider integration tests.

`patched_results.json` records the final combined binary hash and the five CLI
fixture results. Other workstream checks are reported separately; their counts
are not included in the 110 Rust tests above.

Preserved evidence:

- `baseline_release_results.json`: exact command, binary hash, complete output;
  three expected regression failures and two passing controls on the older
  upstream release. The same failures were also observed against a compiled
  prepatch pinned HEAD during this investigation; no hash was recorded for that
  intermediate executable, so the release log is not mislabeled as HEAD.
- `rust_results.json`: complete output for the five filtered runs totaling 110
  Rust tests, with the test executable hash.
- `claude_plugin_results.json`: all 16 upstream plugin test results and the
  explicit mocked-host boundary.
- `antigravity_probe_results.json`: complete output from the separate unresolved
  conversation-rebind observation; it is not a native-child pass/fail test.
- `baseline_regressions_only.patch`: only the three new Rust test functions,
  without the production fix. Apply it to a separate clean checkout at the pin
  to reproduce two failing source regressions and one passing same-session
  rename control. Its applicability was checked against the pinned Git index.

Run the external checks with a compiled checkout:

```sh
python check_native_hooks.py --binary /path/to/hcom/target/debug/hcom
node run_claude_mod_tests.mjs /path/to/hcom
```

For the source-level baseline reproduction, apply only the tests patch to that
separate clean checkout, then run these exact filters there:

```sh
cargo test --locked --bin hcom hooks::claude::tests::test_foreign_root_cannot_route_or_stop_same_id_child -- --exact
cargo test --locked --bin hcom instance_names::subagent_alloc_tests::allocate_rejects_live_agent_id_owned_by_another_root_session -- --exact
cargo test --locked --bin hcom instance_names::subagent_alloc_tests::allocate_live_child_allows_parent_name_rebind_in_same_session -- --exact
```

The first two are expected to fail before the production patch. The third is
the compatibility control. The external CLI driver separately covers all three
behavioral failure traces.

## Unresolved: actual Antigravity child hook provenance

The separate observation probe confirms that a different `conversationId` with
the same `HCOM_PROCESS_ID` rebinds the existing hcom participant to the new
conversation. Native `/clear` or session switching may need this behavior, so a
blanket rejection would be an unjustified fix.

```sh
python check_native_hooks.py --binary /path/to/hcom/target/debug/hcom --probe-antigravity
```

The probe reports `same_process_rebind_observed: true` and explicitly reports
`native_child_hook_inheritance_verified: false`. If actual native children emit
these hooks with the same process environment, the outer identity is ambiguous.
Capture one real root/child hook trace on the Mac before deciding how to route
it. The published [Antigravity hook contract](https://antigravity.google/docs/hooks/)
documents the active `conversationId` but no parent/child discriminator; the
published [subagent documentation](https://antigravity.google/docs/subagents)
does not establish child hook inheritance.

## Compatibility boundaries for the first live collaboration

Claude hcom child rows intentionally attach to the root; hcom does not reconstruct
the full nested native tree. Activated Claude children can be kept alive by
`SubagentStop` while waiting for messages (default child wait: 30 seconds);
unaddressed dormant children stop immediately. Codex hooks deliberately ignore
native child actors rather than registering each one as an independent hcom
participant. Neither is evidence that native child capabilities are disabled.

The next meaningful check remains one real Claude Code, one Codex, and one `agy`
session exchanging a useful request/reply/review while each successfully uses a
native child. This package makes that trial easier to diagnose; it does not
replace it or certify 20–50 sessions, macOS compatibility, or memory usage.
