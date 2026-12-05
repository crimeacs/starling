# First-run handover addendum

## Exact source pin matters

The reviewed base is hcom commit `47e6d9f94618e695f2e6125c2fe1553149dd62eb`. That commit already fixes Antigravity's colored mode hint being mistaken for a draft. The published `v0.7.31` tag lacks the fix, although both sources declare version `0.7.31`. Do not reapply the upstream readiness fix to this pin, and do not use a version string as proof that an installed binary contains it.

The checked release parser blob is `ed3228b5c976bbe8dc6951718969028d884aa2b5`. Its source lacks `is_antigravity_mode_hint` and the colored-mode-hint regression test. This is a source comparison; the old release binary was not run against a live Antigravity session.

## Local cmux fix

The local change in `hcom_work/src/terminal.rs` quotes the script path only in the built-in cmux `--command` value `bash {script}`. cmux reparses that value in an interactive shell. An unquoted script path containing spaces, apostrophes, or shell metacharacters therefore does not reliably identify the intended script.

The baseline failure is source-derived: the old substitution and cmux's documented shell contract were inspected, but the old binary was not run through cmux. The two passing tests below exercise the actual patched Rust function and a shell parser. This is not a complete before/after Mac launch demonstration.

The patch uses the existing POSIX shell quoting helper. It leaves normal argv values, Terminal.app script paths, working directories, non-cmux commands, and custom command templates unchanged. It recognizes both `cmux` and an absolute path whose final component is `cmux`.

Two new Rust regression tests passed in the locally rebuilt test binary. One verifies the narrow substitution boundary. The second runs the generated command through an actual shell argument parser with eight path cases, including spaces, apostrophes, `$HOME`, command substitution, backticks, separators, and glob characters. It captures arguments without launching any agent or script.

## Verification performed

| Check | Result | Scope |
| --- | --- | --- |
| Static preflight fixtures | 8 passed | Fake agent executables, no fixture mutation, no secret sentinel output, version/hash limits, protected path components including `.omp` |
| Shell syntax | `bash -n` passed | Local Bash syntax validation; no Mac shell runtime |
| Upstream Antigravity screen tests | 17 passed | Unmodified upstream tests from the reviewed pin, against the local rebuilt binary |
| New cmux substitution tests | 2 passed | Real shell argument parsing on Linux; no cmux UI launch |

The compiled tests were selected by their discovered names:

```sh
target/debug/deps/hcom-7a1dae16903ef405 pty::screen::tests::antigravity --test-threads=1
target/debug/deps/hcom-7a1dae16903ef405 terminal::tests::test_substitute_cmux --test-threads=1
```

The test binary path is local build output and will differ on another machine. These results establish the parser behavior and quoting logic. They do not establish Mac terminal automation, provider authentication, message receipt, or M1 capacity.

## Run the passive check on the Mac

From the terminal session intended for launch:

```sh
bash preflight.sh
```

Optionally add `--source /path/to/reviewed/hcom-checkout`. That reads the checkout's Cargo metadata and readiness-parser source but does not prove the installed executable was built from it. A reviewed per-platform entrypoint fingerprint can be supplied with `--expected-hcom-sha256`; a wrapper's fingerprint does not identify its downstream native binary.

The check does not execute hcom or any model provider. It inspects only static metadata, prints a TSV report, and makes no configuration changes. Its completion value is deliberately `static_inspection_complete`, not a launch-readiness pass. It includes `.omp` in the protected hcom state directories and warns about `HCOM_DEV_ROOT` without reading a saved database override. The output describes user credentials/config contents separately from the optional source inspection.

## Verified installed-file paths

The preflight matches the reviewed source's default locations. These are discovery candidates, not proof of the user's local installation layout.

| Item | Source-backed location |
| --- | --- |
| hcom's Antigravity hooks | `~/.gemini/config/hooks.json`; with nonempty `GEMINI_CLI_HOME`, `$GEMINI_CLI_HOME/.gemini/config/hooks.json` |
| Powerpack's CLI renderer candidate | `~/.gemini/antigravity-cli/builtin/plugins/swarm/sidecars/swarm_board/` |
| Powerpack's app renderer candidate | `~/.gemini/antigravity/builtin/plugins/swarm/sidecars/swarm_board/` |

Powerpack checks for `main.mjs`, `index.html`, and `app.js` in each renderer candidate. The preflight uses the same three presence checks and does not start them. Powerpack's inspected loader also deliberately removes `ANTIGRAVITY_EXECUTABLE_DATA_DIR` before starting the renderer; custom data profiles should not be assumed visible. The hcom resolver reads `GEMINI_CLI_HOME`, while the preflight flags `GEMINI_HOME` and `ANTIGRAVITY_EXECUTABLE_DATA_DIR` for local verification instead of guessing that they are equivalent overrides.

Before scaling, the remaining live gate is one real outer session per provider: verify a message is received and acted on, then verify native-child ownership and cleanup. Renderer asset presence does not establish a mixed hcom projection into Google's original Swarm board.

## Sources

- [Reviewed hcom commit and upstream readiness fix](https://github.com/aannoo/hcom/commit/47e6d9f94618e695f2e6125c2fe1553149dd62eb)
- [Released parser](https://github.com/aannoo/hcom/blob/v0.7.31/src/pty/screen.rs)
- [Pinned protected-directory list](https://github.com/aannoo/hcom/blob/47e6d9f94618e695f2e6125c2fe1553149dd62eb/src/paths.rs)
- [Pinned terminal substitution](https://github.com/aannoo/hcom/blob/47e6d9f94618e695f2e6125c2fe1553149dd62eb/src/terminal.rs)
- [cmux command contract](https://github.com/manaflow-ai/cmux/blob/main/docs/cli-contract.md)
- [Pinned hcom config-root resolver](https://github.com/aannoo/hcom/blob/47e6d9f94618e695f2e6125c2fe1553149dd62eb/src/runtime_env.rs)
- [Pinned hcom Antigravity hooks](https://github.com/aannoo/hcom/blob/47e6d9f94618e695f2e6125c2fe1553149dd62eb/src/hooks/antigravity.rs)
- [Powerpack renderer discovery and launch](https://github.com/vecyang1/paseo-powerpack/blob/main/server/swarm-workflow-handlers.ts), inspected Git blob `2fdfd0390f7105d5e3d8db2e86776a4efb1121fe`.

