# Read-only Mac preflight

Run `bash preflight.sh` from the same Terminal session intended for the first hcom launch. It uses the macOS system Bash 3.2 and standard OS commands; it installs nothing and invokes none of `hcom`, `claude`, `codex` or `agy`. Its only output is a tab-separated report on stdout.

To retain it, explicitly redirect stdout:

```sh
bash preflight.sh > preflight-report.tsv
```

Optional flags:

- `--source /path/to/hcom-checkout`: reads only the checkout's Cargo version field and Antigravity readiness-parser presence. It does not build or execute it.
- `--expected-hcom-sha256 <reviewed-hash>`: compares the resolved hcom entrypoint with a hash independently obtained for the intended platform/build. A wrapper hash does not identify its native payload. No hash is fetched from the network.

## What this catches

Missing PATH executables, symlink targets, native architecture versus wrappers, Apple Silicon/Rosetta host metadata, physical RAM and file-descriptor limits, hcom state placement under protected directories, saved configuration or environment overrides that need review, hcom's expected persistent Antigravity hook path, and absence of the original Swarm renderer assets at Powerpack's two default locations.

It reads no credential files, user configuration contents, transcripts, or hcom database. In particular, saved hcom environment and dev-root overrides are marked uninspected. With `--source`, it reads only the specified checkout metadata and parser source as described above. It does not execute an updater or trigger model inference. The script itself creates no files.

## Important first-run traps

1. The published hcom v0.7.31 source predates the 2026-11-28 readiness fix at commit `47e6d9f94618e695f2e6125c2fe1553149dd62eb`. Both use the version label 0.7.31. A version string is therefore insufficient proof that an installed binary contains the fix. Since agy 1.5.16 its default mode hint can otherwise look like a user draft and block idle delivery. This script never infers the fix from a version string.
2. An ordinary `hcom --version` or `hcom --help` can consult update logic. That is why the default preflight does not launch hcom. The reviewed source offers `HCOM_UPDATE_VERIFY` as an internal suppression guard, but this script does not rely on a potentially different installed build honoring it.
3. Antigravity still uses persistent hooks. The reviewed launcher may write `~/.gemini/config/hooks.json` on first launch; with nonempty `GEMINI_CLI_HOME`, it uses `$GEMINI_CLI_HOME/.gemini/config/hooks.json`. An existing `GEMINI_HOME` or data-root override requires verification. Existence of a hooks file does not prove that hcom's hooks are present or correct.
4. The reviewed Antigravity integration limits one launch command to ten agents. This is not a demonstrated fleet limit; start with one agent from each provider.
5. hcom identities and messages do not automatically become members of Google's original Swarm board. Renderer-file presence proves availability of assets only.

## Scope and test evidence

This preflight is a static handover aid, not a readiness certificate. Version hints are extracted only from Homebrew installation paths and optional source metadata. Unknowns remain unknown. Authentication, provider features, native children, actual message delivery, terminal automation permission, quota and M1 fleet capacity still need the controlled first smoke run.

`test_preflight.py` uses temporary fake executables that fail visibly if launched, protected state paths including `.omp`, secret-like sentinels in configuration files, renderer placeholders, and a source fixture. It verifies component matching against an ordinary `.omp-backup` control, that required missing tools are reported, that fake agents are never executed, that secrets are not printed, and that installed/source version labels cannot become a readiness pass. Run it with an already installed Python 3; Python is not needed to run the preflight itself. The tests are executed in Linux here, so macOS-only commands remain unexecuted.

## Primary sources

- [Pinned hcom readiness fix](https://github.com/aannoo/hcom/commit/47e6d9f94618e695f2e6125c2fe1553149dd62eb)
- [Released screen parser](https://github.com/aannoo/hcom/blob/v0.7.31/src/pty/screen.rs)
- [Pinned router](https://github.com/aannoo/hcom/blob/47e6d9f94618e695f2e6125c2fe1553149dd62eb/src/router.rs)
- [Pinned launcher](https://github.com/aannoo/hcom/blob/47e6d9f94618e695f2e6125c2fe1553149dd62eb/src/launcher.rs)
- [Pinned Antigravity integration](https://github.com/aannoo/hcom/blob/47e6d9f94618e695f2e6125c2fe1553149dd62eb/src/integration_spec.rs)
- [Powerpack renderer discovery](https://github.com/vecyang1/paseo-powerpack/blob/main/server/swarm-workflow-handlers.ts)

