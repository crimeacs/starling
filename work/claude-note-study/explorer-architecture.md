# Explorer Slice A: claude-note codebase, vault and installer audit

Audited 2026-12-06 by claudenote-zere. Revised after cnjudge review #25008 (non-interactive installer, 54 modules, 14 hooks, 172 MiB). Read alone; I did not read explorer-telemetry.md or explorer-ams-design.md.
All numbers were measured on this machine with find, du, stat and grep. Sensitive files are named, never quoted.

## 1. claude-note (the tool), `~/Documents/claude-note`

- **Version 2.2.0**, HEAD `39e7b9c` (Antigravity lifecycle hooks). It is installed from this checkout, which is clean
  (`~/.local/share/claude-note/installed-from.json`: source git, dirty false, installed 2026-12-04).
- **Python >= 3.11 using only the standard library** (`dependencies = []`). Built with hatchling. The entry point is
  `claude_note.entry:main`. 54 `.py` modules in `src/claude_note`, about 24.0k lines of Python. Also two Node files:
  `recall_server.mjs` and `index_proof.mjs`.
- **Tests and experiments:** 64 Python unittest files plus 3 `.test.mjs` and 3 experiment folders
  (proof_pilot, learning_curve, learning_loop).
- **Two-stage CLI.** `entry.py` answers some commands before importing `cli`, because `config` exits when no vault is
  set up:
  - Answered before `cli` loads (they must never fail or be slow): `hook {recall,sentinel,antigravity}`, `recall`,
    `refresh`, `doctor`, `eval …` (run, probes, live, answers, report, nightly, tasks, agent-tasks, dashboard),
    `claim`, `index-refresh {begin,finish,reconcile}`.
  - Main CLI: `enqueue`, `worker`, `drain`, `status`, `update`, `resynth`, `index`, `clean`, `import`, `push`,
    `install-codex-hooks`, `install-claude-hooks`, `install-antigravity-hooks`, `remember`, `setup`, `ingest`.
  - That makes 23 top-level subcommands.
- **How a session flows:** a hook enqueues the event. The launchd worker debounces it and calls the synthesizer,
  which shells out to the `claude` CLI with model `claude-sonnet-5-5` in `route` mode. The synthesizer writes typed
  notes through a note router and writes mutations and provenance. `qmd` then indexes the notes. The recall hook
  injects the top hits on every prompt, and the sentinel hook watches Bash failures.

### Hook surfaces (as installed now)

| Harness | File | Events → command |
|---|---|---|
| Claude Code | `~/.claude/settings.json` | PostToolUse, UserPromptSubmit and Stop → `claude-note enqueue` (guarded by `CLAUDE_CODE_HOOKS_ENABLED`); UserPromptSubmit → `hook recall`; PostToolUse[Bash] and PostToolUseFailure[Bash] → `hook sentinel` |
| Codex | `~/.codex/hooks.json` | 3× `enqueue`, 1× `hook recall` |
| Antigravity | `~/.gemini/config/plugins/claude-note/` (plugin.json, hooks.json, rules/, skills/) | PreInvocation, PostToolUse[*], PostInvocation and Stop → `hook antigravity` |

All hooks call the absolute path `/Users/anovosel/.local/bin/claude-note`, so they are tied to this machine.
That gives **3 harness surfaces, 14 hook registrations (6+4+4) and 5 launchd agents** (`com.claude-note.{worker,push,
recall-server,vault-doctor,eval-nightly}`), plus `com.foresyn.qmd-update`.

### External runtime dependencies

| Dependency | Role | Required? | Here |
|---|---|---|---|
| Python >= 3.11 | runtime | yes | 3.14.6 |
| uv | installer (`uv tool install`) | yes for install.sh | 0.9.10 |
| git | installer clone and update | yes | 2.39.5 |
| qmd (Bun/Node TypeScript CLI) | BM25 and vector index, recall | "optional", but recall, refresh and doctor depend on it | 2.8.3 |
| Bun or Node | qmd launcher, `recall_server.mjs` | yes if qmd is used | bun 1.3.8 / node 24.4.1 |
| SQLite (qmd index plus embeddings) | `~/.cache/qmd/index.sqlite` 897 MB plus **2.1 GB GGUF models** | with qmd | 3.0 GB in total |
| `claude` CLI (and `codex`) | synthesis, probes, answer A/B | yes for synthesis | 2.1.337 |
| launchd or systemd --user | worker and timers | yes for the background loop | 5 plists |

`~/.local/share/claude-note` (transcripts, recall.jsonl, evals) takes another **488 MB**.

### Config, `~/.config/claude-note/config.toml`

- Hard-coded `vault_root`, synthesis `route` mode with a dated quota `resume_after`, and `[recall] engine=auto` with
  `memory_collections=["agentmem"]`.
- **Twelve `[[egress.rules]]` that name Foresyn/Sweat project paths**, plus private and `.private` restrict rules.
- This config is a record of one person's policy. It is not a template.

### Installers

**The supported path never prompts.** `scripts/install-from-checkout.sh --non-interactive --vault … --author … --claude-hooks --codex-hooks --antigravity-hooks [--install-uv]` is what the README recommends (README L15-22). It writes config.toml and the vault if they are missing, installs and starts the worker LaunchAgent, closes stdin, and contains 0 `read` calls. That makes it usable for unattended device setup today.

**Legacy `claude-note/install.sh` (8 steps).**

1. Checks requirements: uv (it offers `curl | sh` and asks), git, qmd (asks "continue without?").
2. Asks for the vault path, and whether to create the folder.
3. Runs `uv tool install` from the checkout or from a temporary clone.
4. Copies templates (asks).
5. Writes config.toml.
6. Creates the vault structure.
7. Sets up the launchd or systemd worker.
8. Installs the skills.

It then prints hook JSON to paste by hand. It has 6 interactive `read -p` prompts (L81, 126, 146, 159, 170, 240), but they are only in this legacy script. It writes 1 plist (the worker). The other 4 come from `claude-note setup` and the eval/push code.

## 2. The vault, `~/Documents/claude-notes`

| Metric | Value |
|---|---|
| Root `*.md` notes | **3,462** |
| All `*.md` (subfolders included) | 5,414 (qmd `notes` collection: 5,407) |
| All files | **91,568** |
| Apparent size (sum of st_size) | **21,795,029,914 B** (21.8 GB) |
| On disk (`du -sk`) | 13,731,188 KiB ≈ 13.1 GiB (APFS clones and sparse files) |
| Git repo? | **No**, so there is no history and no sync |

**Layout**
- `sessions/`: 1,645 files, 9.2 MB
- `research/`: 517 files, 111 MB
- `careers/`: 187 files
- `claims/`: 134 files
- `internal/`: 46 files
- `literature/`: 42 files
- `meetings/`: 4 files
- `templates/`: 6 files
- `gotchas/`: 1 file
- `.obsidian/`: 6 files

**`.claude-note/` runtime: 85,518 files and 13 GB, 93% of all files and almost all of the bytes**
- `state/`: 46,031 files, 9.7 GB
- `mutations/`: 36,135 files, 1.0 GB
- `queue/`: 882 files, 2.1 GB
- `provenance/`: 2,427 files
- `logs/`: 43 files, 85 MB

The curated knowledge (root notes plus subfolders) is about 172 MiB (98.7% of disk use is `.claude-note/`). The rest is machine state that lives inside the
vault.

**Note types (root, `type:` frontmatter)**

| Type | Count |
|---|---|
| gotcha | 1,548 |
| pattern | 820 |
| reference | 314 |
| decision | 277 |
| log | 159 |
| project | 153 |
| source | 38 |
| feedback | 24 |
| meta | 6 |
| literature | 1 |

- Every root note has frontmatter.
- Quoted and unquoted forms are mixed (`"pattern"` and `pattern`). That is a normalisation gap.

### Private or company-specific content: leak risk is TRUE

Number of root notes that mention each term:

| Term | Notes |
|---|---|
| sweat | 2,130 |
| foresyn | 1,033 |
| regtime | 498 |
| kalshi | 335 |
| hightouch | 35 |
| salv | 6 |

Sample filenames (titles only):
- `decision-sweat-ai-skipify-engagement-entity-2026-10.md`
- `corporate-mac-mdm-sweat-assistant-control-2026-10.md`
- `behavior-register-for-tdd-regtime-phase-3-2026-11-01.md`
- `brti-feed-autoresearch-kalshi-trading-2026-12-04.md`
- `agentic-trading-safety-pattern.md`
- `agent-org-boundaries-foresyn.md`

There are also `careers/` (personal) and `research/cloud9-*` (client).

**These 5 files match credential-shaped regexes** (contents not opened and not copied; they need review):
- `skipify-ella-comprehensive-ingestion-2026-06.md`
- `decision-no-jev-claude-note-secret-scanning-2026-09.md`
- `braintrust-integration.md`
- `sessions/claude-session-2026-06-29-skipify-ella-eval-alignment.md`
- `sessions/claude-session-2026-06-25-278f926a.md`

Recall reaches far beyond this vault. qmd indexes 7 collections:
- notes: 5,407
- **foresyn: 14,262**
- agentmem: 410
- hightouch: 134
- agentrules: 11
- codexrules: 1
- a canary

So any agent on this machine gets company memory injected on every prompt, **including Starling birds working on
the public Starling repo** (this session's own prompt hook does exactly that).

## 3. Starling installer, `starling/install.sh` (330 lines) and README

**What it does today**
1. Checks for Node >= 22.13 (and that `node:sqlite` really loads), git >= 2.38 with an identity set, and claude
   and/or codex.
2. Gets hcom: it downloads a prebuilt binary over curl and checks it against SHA256SUMS, or builds it with
   `cargo` (pinned commit plus `install/hcom-starling.patch`), or takes `--hcom-bin`.
3. Writes `runtime/` links and `hcom-env.sh`.
4. Adds optional per-user links.
5. Runs `./starling verify`.

There are no npm dependencies and no interactive prompts.

**Starling has no coupling to claude-note or qmd.** The only match is a regex in `bridge/token-usage.mjs` that labels
`qmd search` calls as reading.

### (a) A new third-party user

- Friction: clone, then Node 22.13+, git 2.38 plus user.name/email, a harness logged in, then `./install.sh` and
  `./starling doctor`. That is about 5 steps, and none of them needs Python.
- Adding claude-note as it stands would add:
  - Python 3.11+
  - uv (`curl | sh`)
  - Bun plus qmd
  - a 2.1 GB model download
  - config.toml (author, egress rules)
  - a `claude` CLI spend path for synthesis
  - 5 launchd agents
  - writes to 3 global hook files
- That is **about 8 more steps**, all of which can be run unattended through `install-from-checkout.sh --non-interactive`. Prompts are not the cost. The cost is the dependency stack and the global hooks. It would break the "zero npm, nothing global" promise and turn Starling into an
  installer of global hooks that inject into every session the user starts, not only Starling's.

### (b) The founder's own new devices and agents

- The founder needs the opposite: the same memory everywhere.
- Today that means reproducing by hand:
  - uv tool install
  - config.toml with its egress rules
  - the hook paths
  - 5 plists (all of this is scriptable with `install-from-checkout.sh --non-interactive` plus `claude-note setup`; what is missing is the private config template and the vault sync)
  - the qmd collections, including the foresyn vault
  - a vault that is **not in git** and is 13 GB, mostly regenerable runtime state
- There is no sync story. Copying the vault would copy 9.7 GB of `state/` and the credential-shaped files.

## 4. Devil's advocacy

- **My first thesis:** "Make claude-note Starling's built-in memory: install.sh installs it, so every bird recalls
  and remembers."
- **The case against it:**
  1. It turns a zero-dependency Node tool into Python plus uv plus Bun plus a 3 GB model stack.
  2. claude-note's hooks are global. They capture and inject into every Claude, Codex and Antigravity session on the
     machine, not only the birds. For a third party that is a privacy surprise. For the founder, birds working on
     the *public* Starling repo already get Sweat and Foresyn notes injected, which leaks into public work.
  3. The vault and config are personal records (egress rules, quota dates, company names), not shippable defaults.
  4. Synthesis spends on the `claude` subscription without the user seeing it.
- **What still holds up:** the swarm needs shared, durable lessons, because "when one figures something out, help the
  others build on it" is the core line. And claude-note's `recall` / `remember` / `doctor` surface is already a clean,
  harness-neutral contract.
- **Conclusion:** integrate through the contract. Do not bundle claude-note.

## 5. Verdict and plan

**CANDIDATE: Starling defines a small memory-adapter contract and treats claude-note as one optional provider. It
does not bundle it.**

1. Add `./starling memory {recall,remember,status}`, which runs `$STARLING_MEMORY_CMD` (default: `claude-note` if it
   is on PATH, otherwise a no-op). Birds get recall scoped by a **per-swarm collection allow-list** written in
   `runtime/` (for example only `starling-<repo>` plus `agentmem`). It is never "every collection".
2. A new bird runs with a recall filter, or under `CLAUDE_CODE_HOOKS_ENABLED=false`. Note that this setting turns off both recall and sentinel (recall.py:1600, sentinel.py:303), not only recall, so global claude-note hooks do
   not inject company memory into public-repo birds. `./starling doctor` reports which memory provider and which
   collections are active.
3. The third-party install stays as it is (about 6 steps, no Python). The README gets an optional "Add memory"
   section: clone claude-note, run `scripts/install-from-checkout.sh --non-interactive --vault … --author … --claude-hooks`,
   then `claude-note setup`. Nothing new is needed in claude-note; the non-interactive path already exists.
4. For the founder's devices, a private bootstrap outside the public repo:
   - pins the claude-note commit
   - renders config.toml from a template plus secrets
   - runs `install-{claude,codex,antigravity}-hooks`
   - syncs only the curated Markdown (about 172 MiB: root, sessions, research…) through a private git remote
   - **excludes `.claude-note/` (13 GB, rebuildable)**, then runs `claude-note refresh && claude-note doctor`
5. Clean-up that comes before any sync: move `.claude-note/state|queue|mutations` out of the vault into
   `~/.local/share/claude-note`, review the 5 credential-shaped files, and normalise the quoted `type:` values.

**Fallback:** a Starling-native minimal memory. Per-repo `.starling/memory/*.md` (typed frontmatter, the same schema)
indexed with `node:sqlite` FTS5, which Starling already requires. This keeps zero new dependencies and has no
global hooks. claude-note can import or export the same Markdown later. It costs some semantic recall in exchange for
one install path that is the same for everyone.
