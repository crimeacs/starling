# Reproduce and use the tested changes

This directory contains source patches, disposable test drivers, results, and a passive Mac preflight. It contains no executable hcom build, agent credentials, provider transcripts, or Google renderer assets.

## Provenance

- Repository: https://github.com/aannoo/hcom
- Base commit: `47e6d9f94618e695f2e6125c2fe1553149dd62eb`
- Repository Rust toolchain: `1.99.0`; Cargo dependencies remain locked and unchanged.
- Package/version label: `0.7.31` for both this source and the older published release. The label is not sufficient provenance.
- Baseline official release: `v0.7.31`, published October 21, 2026. Downloaded Linux archive SHA-256: `ba0348fa87d9f56b4e904f249f1a2b4bbd9501d82e4431530660245c09d3f2bc`, matched to the release checksum.
- Execution environment: Linux x86_64, Python 3.12.16, Node 24.22.3. No real Claude Code, Codex, or agy inference session ran.
- Final source/patch/build hashes and patch-application verification: `BUILD_PROVENANCE.json`.

The source patch is a local, unmerged contribution. The included `HCOM_LICENSE.txt` preserves hcom's MIT notice. The upstream Nov 28 Antigravity readiness fix is already part of the base commit.

## 1. Inspect the Mac without changing it

```sh
bash validation/preflight/preflight.sh
```

Run from the intended launch terminal, at the extracted handover root. It prints to stdout, installs nothing, invokes none of the agents, and reads no user credentials, configuration contents, transcripts, or hcom database. `--source /path/to/checkout` optionally reads source metadata. The script has been fixture-tested on Linux; actual macOS commands and installations remain a local check.

## 2. Apply only the combined patch in a new checkout

If current upstream already includes equivalent changes, verify that against the relevant regressions rather than force-applying this patch. For an exact reproduction, use a new checkout, not a reset of the user's existing project:

```sh
(
  set -e
  git clone https://github.com/aannoo/hcom.git hcom-swarm
  cd hcom-swarm
  git checkout --detach 47e6d9f94618e695f2e6125c2fe1553149dd62eb
  git apply --check "/absolute/path/to/handover/validation/hcom-fixes.patch"
  git apply "/absolute/path/to/handover/validation/hcom-fixes.patch"
  cargo fmt --all -- --check
  cargo build --locked
)
```

Replace the handover path before running. The subshell stops on an error: an existing `hcom-swarm` directory causes clone to fail before anything inside it is changed. The surrounding shell's directory is unchanged. Building requires the repository's Rust toolchain and normal dependency access. No global installation is performed by these commands. For a Mac-native production build later, use the same source and normal upstream release-build process; do not use the Linux binary hash as a Mac expected hash.

**Apply `hcom-fixes.patch` once.** Individual patches under `messaging/` document specific fixes; `baseline_regressions_only.patch` and `hook-baseline-regression.patch` intentionally add failing tests to a clean baseline. They are evidence tools, not extra patches to apply on top of the combined fix.

## 3. Run the focused checks

From the patched hcom checkout, the main affected Rust groups are:

```sh
(
  set -e
  cd "/absolute/path/to/hcom-swarm"
  cargo test --locked --bin hcom cli_context::tests::inline_batch_
  cargo test --locked --bin hcom hooks::common::tests -- --test-threads=1
  cargo test --locked --bin hcom hooks::claude::tests -- --test-threads=1
  cargo test --locked --bin hcom instance_names::subagent_alloc_tests
  cargo test --locked --bin hcom terminal::tests::test_substitute_cmux
  cargo test --locked --bin hcom pty::screen::tests::antigravity
  cargo test --locked --test send_delivery
)
```

The additional caller-hook/native-child coexistence filters and the mocked-host JavaScript test command are recorded in `native_children/README.md` and its result files. A full upstream suite run is not claimed or required by this handover.

The external drivers execute the actual hcom binary with disposable state and isolated environment variables. They do not launch model providers:

```sh
python3 -B "/absolute/path/to/handover/validation/messaging/check_messaging.py" \
  --binary "/absolute/path/to/hcom-swarm/target/debug/hcom" \
  --report "/absolute/path/to/new-messaging-results.json"

python3 -B "/absolute/path/to/handover/validation/native_children/check_native_hooks.py" \
  --binary "/absolute/path/to/hcom-swarm/target/debug/hcom"
```

The bounded 50-identity campaign is optional when diagnosing routing scale; it does not start fifty providers:

```sh
python3 -B "/absolute/path/to/handover/validation/messaging/campaign.py" \
  --binary "/absolute/path/to/hcom-swarm/target/debug/hcom" \
  --report "/absolute/path/to/new-campaign-results.json"
```

`messaging/event_observer_probe.py` accepts the same `--binary` and `--report` options and tests a real journal follower, unchanged participant inbox, and restart from a saved cursor. It starts and cleans up only its own hcom observer processes. Its four passing checks are separate from the six messaging regressions; it does not exercise a database reset.

Keep new result files separate from the supplied evidence. The expected failures in baseline reports establish the defects; they are not failed patched gates.

## 4. Move to the real collaboration proof

Return to `FIRST_MILESTONE.md`. Choose the actual locally built hcom entrypoint deliberately and verify environment/saved dev-root overrides so launch does not silently select another build. Preserve existing runtime configuration; the first agy launch can install persistent hooks. Use the same selected room/state for all three participants, with normal authentication and native controls.

The next test is a useful task across three real harnesses and their native children. These isolated checks do not establish Mac terminal behavior, installed provider compatibility, mixed Swarm rendering, or M1 capacity.
