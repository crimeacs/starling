---
name: starling-swarm
description: Lead a cross-harness Starling swarm from whichever interface the user is requesting in (Claude Code, Codex, Antigravity, or CLI), coordinating all available Claude Code, Codex, and Antigravity peers plus each harness's native subagents. Activate whenever the user asks to run or lead a multi-agent / cross-harness swarm.
metadata:
  logo: assets/starling.svg
---

# Starling Swarm (Whoever You Request With Leads)

Whichever harness or CLI the user invokes (`Claude Code`, `Codex`, `Antigravity`, or `./starling` in `Ghostty`/terminal) is automatically promoted to **`👑 LEAD`** on the live Starling Flock Stage (`http://127.0.0.1:4399/`), with the other harnesses participating as peers.

## Where to Run (read this first)
The user is usually in a repo of their own, not in the Starling checkout. Every `./starling` in this file is the Starling CLI:
- **In the user's repo, run `starling`.** The installer links it at `~/.local/bin/starling`; if the shell does not find `starling`, use that path. If it is not there either, Starling is not installed: ask the user to clone `https://github.com/crimeacs/starling` and run `./install.sh` in it. (`./starling` works only inside the Starling checkout.)
- **Start the swarm from the user's repo with no `--swarm` and no `--dir`:** `starling up --goal "<goal>" --antigravity 0`. Run there, `up` takes that folder as the swarm's directory, names the swarm after the folder (`~/code/myapp` gives `myapp`) and prints both. To choose the name, pass the folder too: `starling up --swarm <name> --dir . --goal "<goal>"`. `--swarm` without `--dir` puts a new swarm on the Starling checkout, not on the folder you are in.
- `up` starts the board and estimates the Claude Code and Codex workers from the parallel work in the goal. A goal with no clear split starts with two workers. Use the rider's explicit `--claude N` and `--codex N` when supplied. Automatic sizing targets up to 24 workers plus the lead and prints how many are already present.
- After you split an automatically staffed goal, size it again for the first wave. Count the slices that can run now, including reviews that already have an artifact. Give each worker a distinct deliverable and check. From the swarm folder, run `starling up --swarm <id> --ready N --antigravity 0` for that many Claude Code and Codex workers. For work already queued with `work add`, use `--ready queue`. Recheck when dependencies clear. Respect the rider’s fixed counts or lower limits throughout. Confirm participation from delivered assignments and replies.
- **Folder inference works across commands:** run inside a swarm's folder (or a subdirectory of it), every swarm command reads that swarm without `--swarm`; outside it they act on the home swarm, or pass `--swarm <name>`. `dispatch` also accepts `--swarm <name>` and checks that `@<bird>` belongs to that swarm.
- **A bird's handle** is the name under the bird on the board, shown as `@handle` in `starling status`, and the part after `/` in `agents[].id` of `starling status --swarm <name> --json`.
- **Tell the user what `up` leaves in their repo:** a `PROJECT_ROOM.md`, and birds that edit the working tree on the current branch unless you spawn them with `--worktree`.
- **`./runtime/hcom-env.sh` is in the Starling folder, not in the user's repo.** Where this file says `./runtime/hcom-env.sh hcom …`, run it from there: `STARLING_HOME="$(dirname "$(readlink ~/.local/bin/starling)")"`, then `"$STARLING_HOME/runtime/hcom-env.sh" hcom …`. Without that link (an install with `--no-link`), it is the folder the user cloned.
- **On Windows there is no `hcom-env.sh` and no link.** `%USERPROFILE%\.local\bin\starling.cmd` (`~/.local/bin/starling.cmd`) is a small command shim that names the Starling folder (read it to find the folder). Where this file says `./runtime/hcom-env.sh hcom …`, run `node "<Starling folder>/bridge/hcom-env.mjs" hcom …`; it works in PowerShell, cmd, and Git Bash. The installer there is `install.ps1`.
- **Folder trust (`--trust`):** When the user explicitly asks to start a swarm in their active authorized workspace, pass `--trust` to `starling up` / `starling spawn claude` directly so headless Claude workers launch immediately without stopping to ask the user to type `"use --trust"`. Only pause and ask before passing `--trust` if spawning into an unfamiliar external directory outside the user's active workspace (trust lets a folder's own settings and hooks run commands).
- **`--antigravity 0` unless the user asked for an Antigravity peer.** Without it, `up` opens a new conversation in the user's Antigravity app whenever the app is running and the bridge has found it.

## 0. First Visible Action: Open the Swarm Board for the Rider
The rider expects to watch the swarm, not read about it. Right after `./starling up` (section 3) and before dispatching any work, open the swarm's board and leave it open:
1. Get the URL: `./starling board --swarm <slug> --url` (`starling` for the home swarm), e.g. `http://127.0.0.1:4399/?swarm=myapp`.
2. Open it where the rider is looking:
   - **Antigravity:** delegate to the native `browser` subagent with the task "open <URL> in a foreground tab and leave it open" (Model `flash`). This opens the board in Antigravity's side pane. Do not use `open`/`curl` in the shell instead.
   - **Codex:** the built-in browser when available, otherwise `./starling board --swarm <slug>` (system browser).
   - **Claude Code:** the connected Chrome tool when available, otherwise `./starling board --swarm <slug>` (system browser).
3. Put the clickable board link in your first reply as well, in case the pane could not open.

## 1. Mandatory Safety & ToS Rules
- **Antigravity runs ONLY inside Google's official Antigravity harness** (`Antigravity.app` / `invoke_subagent` / official `ConversationService`).
- **NEVER** run `hcom agy` or `hcom antigravity` (hard-blocked with exit `2` in `./runtime/hcom-env.sh`).
- **NEVER** call `hcom listen --name <peer>` on another agent's inbox; observe progress exclusively via `./starling status`, `http://127.0.0.1:4399/api/snapshot`, or `./runtime/hcom-env.sh hcom events --full --last 20` (from the Starling folder: see Where to Run).

## 2. ALWAYS Research Official Model Roles & Local Catalog Properties First (`./starling models`)
**NEVER guess model names from training data, and NEVER spawn frontier advisor models (`astra` / `fable`) as swarm workers!**

Before spawning workers or dispatching subagents, **always run**:
```bash
./starling models --task "<your task or goal>"
```
This inspects each harness's live local model catalog on disk (`priority`, `context_window`, `additional_speed_tiers`, `notice.banner_id` subscription drawdown warnings, and `effort_options` recommended badges) and maps every model to its **official intended role**:

Then check capacity. `./starling status` ends with a `Capacity:` line for each harness account on this machine that is out of capacity, with the time it resets (`./starling models` and `./starling doctor` show the same). Until that time, do not spawn a bird on that harness and do not dispatch new work to its birds: `./starling spawn`, `./starling up --<harness> N` and `./starling dispatch` refuse in one line that names what to use instead. `--force` overrides the refusal, for when you know the record is wrong.

| Harness | Workhorse (Default for Workers & Judges) | Fast / Scoped Workers & Subagents | Frontier Advisor (NEVER Auto-Spawn as Worker!) |
| :--- | :--- | :--- | :--- |
| **OpenAI Codex** | **`gpt-6.2-sol` (`Sol`)** — Priority #1, `500K` context, `fast`/`ultrafast` speed tiers. Primary workhorse for coding, refactoring, tests & multi-source analysis (scale `reasoning_effort` `medium -> high -> xhigh` on `Sol` for hard tasks!). | **`gpt-6.1-terra`** (visual & computer use) · **`gpt-6-luna`** (`Luna`, high-volume simple repeatable tasks). | **`gpt-6.2-astra` (`Astra`)** — `272K` context, heavy credit draw. Reserved strictly for explicit human/advisor escalation, **never** swarm workers. |
| **Anthropic Claude Code** | **`claude-opus-5-5` (`Opus 5.5`)** — Default daily-driver workhorse (`1M` context, `medium` recommended effort, `high` for deep audits, zero drawdown banner). | **`claude-sonnet-5-5`** (fast well-scoped coding) · **`claude-haiku-5-5`** (high-volume micro-agents). | **`claude-fable-5-2` (`Fable 5.2`)** — Carries `model_usage_banner_subscription` (*draws down usage much faster than Opus*). Advisor/Orchestrator only. |
| **Google Antigravity** | **`pro` (`gemini-4-neon`)** — Balanced Pro frontier workhorse for complex engineering & refactoring (`1M` unified context). | **`flash` (`gemini-4-hydrogen`)** — Rapid everyday execution workhorse for subagents & `browser` verification · **`flash_lite`** (low-latency routing). | **`gemini-4-carbon` (`Carbon`)** — Deliberate Ultra frontier brain for top-level Lead orchestration. |

### Controlling Models Across All 3 Harnesses & Subagents
1. **Bringing up or scaling outer collaborators (`./starling up` & `./starling spawn`):**
   - Auto-select best discovered models for the task:
     ```bash
     ./starling up --task "<goal>"
     ./starling spawn <claude|codex|antigravity> --model auto --task "<slice description>"
     ```
   - Pin explicit discovered models & reasoning effort:
     ```bash
     ./starling spawn claude --model <discovered-claude-id> --effort <low|medium|high|xhigh|max>
     ./starling spawn codex  --model <discovered-codex-slug> --effort <low|medium|high|xhigh|max|ultra>
     ./starling spawn antigravity --model <pro|flash|flash_lite> --name <handle>
     ```
   - Switching models mid-session in an interactive TUI (`--ghostty`): `/model <id>` inside Claude Code, or `/model <slug> --reasoning=<low|medium|high|xhigh>` inside Codex (e.g. `/model gpt-6.2-sol --reasoning=high`). In headless sessions, spawn a fresh worker with `./starling spawn ... --model <id>` (and stop any superseded worker cleanly).
2. **Controlling Native Subagent Models Inside Each Harness:**
   - **Claude Code (`Agent` / `Task` tool):** Pass `model: "<opus|sonnet|haiku|discovered-id>"` matched to sub-task complexity.
   - **Codex (`spawn_agent` tool):** Pass `model: "<discovered-codex-slug>"` and `reasoning_effort: "<low..ultra>"` (instruct Codex workers in your dispatch prompt which subagent model/effort fits their slice).
   - **Antigravity (`invoke_subagent` tool):** Pass `Model: "pro"` for complex audits/architecture, `"flash"` for fast coding & `browser` verification, `"flash_lite"` for high-volume trivial lookups, or `"inherit"`.

## 3. Claim Leadership & Ensure Peer Harnesses Are Up (Single or Parallel Swarms!)
Run from your Starling checkout (the folder that holds `./starling`; clone it and run `./install.sh` first if it is missing):
```bash
# The home swarm, working in the Starling checkout itself:
./starling up --task "<goal>"

# Additional parallel swarm session (creates its own isolated Flock, Kanban Board, Lead & Goal Subtab!):
./starling up --swarm <slug> --label "<Short Tab Title>" --goal "<Full North-Star Goal>" --dir /path/to/repo
```
- `./starling up` automatically detects the calling harness (`ANTIGRAVITY_CONVERSATION_ID`, `CLAUDECODE`, `CODEX_THREAD_ID`/`CODEX_SANDBOX`, `HCOM_PROCESS_ID`, or `CLI`), records you as `👑 LEAD` of that swarm without clobbering other running swarms, and renders dedicated session subtabs (`?swarm=<slug>`) on `http://127.0.0.1:4399/`.
- Inspect all parallel swarms via `./starling status` or a specific swarm via `./starling status --swarm <slug>`.
- On every interactive invocation of this skill, open the selected swarm board right after `up` (see section 0). Get its URL from `./starling board --swarm <slug> --url` (use `starling` for the home swarm). Leave the page open for the rider.
  - **Antigravity App:** Invoke the native `browser` subagent to open the board in a foreground tab. On supported personal accounts this opens the built-in side panel. Include a clickable board link when the browser subagent uses Chrome. [Antigravity browser command](https://antigravity.google/docs/commands/browser)
  - **Codex:** Open the URL in the built-in browser when available. In the terminal run `./starling board --swarm <slug>` to open the system browser. [Codex built-in browser](https://developers.openai.com/blog/build-a-game-with-retro-handheld-codex)
  - **Claude Code:** Use the connected Chrome tool when available. Otherwise run `./starling board --swarm <slug>` to open the system browser. Include a clickable URL if the shell cannot start a browser. [Claude Code with Chrome](https://code.claude.com/docs/en/chrome)

## 4. Orchestrate the Collaboration Loop (You = Lead)
1. **Shared Brief & Pre-Run Acceptance Check (`PROJECT_ROOM.md`):**
   - Record the goal, selected per-agent models, disjoint file ownership, and an executable acceptance check in `PROJECT_ROOM.md` *before* workers edit code.
   - **How birds are asked to work:** every bird Starling spawns starts with "How a bird works" from [`templates/COLLABORATOR_BRIEF.md`](../../../templates/COLLABORATOR_BRIEF.md). Your part:
     - Ask for a second approach before you choose one: `./starling ams explore`, then read every `CANDIDATE:`.
     - When a bird reports its own mistake, thank it in one line and act on the report. A bird that is blamed for reporting stops reporting.
     - Answer each finished report in the same turn: the next slice, or "you are free". A report ends with `NEXT:`; read that line first. Keep `./starling work add` ahead of the birds.
     - When a bird proposes a larger fix, answer yes, no or later, with the reason.
     - Say in each task what a bird would otherwise have to ask, as labelled lines: `Outcome:`, `Role:`, `First:`, `Ask:`, `Report as:`, `Not yours:` ([`templates/ASSIGNMENT.md`](../../../templates/ASSIGNMENT.md)). `./starling dispatch` sends a task with no `Outcome:` line and prints one line of advice.
     - A bird that finds one of those missing asks once, with its proposal, and starts on it. Answer yes, no or the change in the same turn; if you say nothing, it goes on as proposed.
2. **Dispatch Targeted Work, Multi-Target Fan-Out, Reactive `./starling wait`, Open Help Requests & Handoffs:**
   - Inspect live handles and verified active models via `./starling status` (`~25ms` fast path).
   - Dispatch targeted slices (supports single OR multi-target atomic fan-out, plus `--wait` for zero-polling reply wakeup!):
     ```bash
     ./starling dispatch @<handle> [@<handle2> ...] --thread <slice> --task "<task>" --artifact "<path>" -- "Outcome: <what is true at the end, by when>
     Role: <builder|explorer|judge|helper>
     Report as: <sha, path or render>
     <context + acceptance check>"
     ```
   - **NEVER blind-poll in a loop** — block reactively (`<5ms` SQLite WAL + in-memory wakeup!) until peers reply:
     ```bash
     ./starling wait --after <event_id> --from <handle1,handle2> --thread <slice> --timeout 1800
     ./starling wait --after <event_id> --from <handle1,handle2> --all --timeout 1800   # until EVERY listed bird has replied
     ```
     `--timeout` is honoured in full (the CLI chains 120 s bridge polls), so give the slice its real horizon, not 90 s.
     *(In Antigravity, launch `./starling wait ...` via `run_command` with `WaitMsBeforeAsync: 5000` and `NotificationTimeoutSeconds` set to the timeout + 10. It exits the moment a peer replies and wakes you up.)*
    - **Keep every bird busy: the lead must never be the bottleneck.** A bird that has replied sits `listening` until you act, and your own turn can end or be interrupted at any time. So:
      - Arm a `./starling wait` for every outstanding slice before ending your turn, every time. A turn that ends with work out and no wait armed leaves the swarm idle until the human pokes you.
      - Read each reply and give that bird its next slice in the same turn. Do not hold decisions until everyone is done when one bird is already free.
      - Dispatch slices that do not depend on each other at the same time (e.g. a source check in parallel with drafting, fixes prepared while the judge reads), and queue follow-ups with `./starling work add` so a free bird can pull them without you.
      - Spawn the outside judge while work is still in flight, so judging starts the moment a candidate lands.
      - **Maximize utilization (`0` idle workers while open work exists):** Pre-populate the work queue (`./starling work add --swarm <slug> -- "<next bounded slice + check>"`) so free workers pull work immediately without waiting on your turn. The Starling bridge (`reconcileBoardUtilization`) also automatically assigns idle `listening` workers to unclaimed `To do` cards (`>= 45s`), unanswered `OPEN HELP REQUEST`s (`>= 45s`), unreviewed `Review` cards as non-contributor outside Judges (`>= 45s`, preferring cross-provider diversity), and paused `Doing` owners (`>= 2m`). Once all work is verified, run `./starling end --swarm <slug>` promptly so workers never sit idle after completion.
   - Broadcast an **Open Help Request** when any available collaborator can claim it:
     ```bash
     ./starling ask --thread <slice> -- "<what help is needed>"
     ```
     A bird that is stuck or goes silent gets one help card opened for it automatically. Starling asks one bird at a time: a free bird first, then a busy bird for a native subagent, then you, the lead. You do not need to watch for stalls by hand ([docs/help-board.md](../../../docs/help-board.md)).
     When a help request reaches you or a bird you lead, it comes before polishing other work: take it, or put a subagent on it rather than refuse, and say in one line on the request's own thread (its message names it) what you took. A bird that cannot says so at once, and the next is asked.
   - **Help Board is Agent-to-Agent (`Peer <-> Peer` & `Worker -> @Lead`) — Never Park Human Decisions on the Board:**
     - Humans do **NOT** monitor or decide items on the Help Board while a swarm is running.
     - **Workers:** When a task is genuinely impossible within intended scope, involves suspected evaluator tampering, or needs a decision above worker scope, escalate to the **Swarm Lead** (`./starling escalate` delivers directly to `@<lead>`'s inbox and closes via `./starling work done <id> --swarm <slug> --as <lead>`):
       ```bash
       ./starling escalate --swarm <slug> -- "<what happened, evidence, decision needed from @lead>"
       ./starling escalate --impossible --swarm <slug> -- "<why impossible within intended scope>"
       ./starling escalate --whistleblow --swarm <slug> -- "<suspected evaluator tampering or shortcut>"
       ```
     - **You (Swarm Lead):** **NEVER** call `./starling escalate` or `./starling ask --human` to ask the human a question on the board! Resolve operational decisions autonomously within goal rails and dispatch workers directly; if genuine user authorization is strictly required, ask the user directly in **your own native main chat thread** (`ask_question` / main conversation where the swarm was started).
   - When a bird's capacity runs out it is asked for a `HANDOFF` with facts, artifact and next, and its claimed work is re-queued to a live peer.
   - Hand off work cleanly:
     ```bash
     ./starling handoff @<handle> --thread <slice> --artifact "<path>" --facts "<verified facts>" --next "<next step>" -- "<summary>"
     ```
   - Queue independent, bounded work via `./starling work add --swarm <slug> -- "<scope and acceptance check>"`. Helpers reply with evidence before running `./starling work done <id> --swarm <slug>`.
   - Preserve the calling hcom thread via `./starling up --origin-thread <thread> --origin-reply-to <event-id>` when those values are available.
   - Benchmark live communication speed at any time via `./starling bench`.
3. **Agent Management Science (AMS) Phased Organization (`https://agent-sciences.org/blog/ams/`):**
   Match organizational structure to the phase of problem-solving (2.2× gain on hard research problems):
   - **Phase 1 — Decoupled Exploration + Devil's Advocacy (`./starling ams explore`):** Continuous peer reading triples shared wrong answers (`11% -> 33%` groupthink). Fan out isolated explorers so each challenges its own initial assumption and proposes a `CANDIDATE:` *before* seeing peers' drafts:
     ```bash
     ./starling ams explore @nida @zeno --thread <slice> -- "<problem>"
     ```
   - **Phase 2 — Coupled Execution (`./starling ams prove` — Commit & Prune Context):** Pass ONLY the winning candidate + pruned brief (never discarded exploration noise) to the build/proof team:
     ```bash
     ./starling ams prove @mako --thread <slice> --candidate "<winning design>" --artifact "<path>" -- "<build brief>"
     ```
   - **Phase 3 — Independent Outside Judge + Counterfactual Verification (`./starling ams judge`):** Keep evaluation strictly separate from generation (`@judge` must have zero overlap with `--thread` contributors; CLI enforces this automatically!) and pair happy-path tests with **counterfactual probes** (`COUNTERFACTUAL:`, cutting undetected wrong edits `52.5% -> 27.5%`):
     ```bash
     ./starling ams judge @zeno --thread <slice> --artifact "<path>" --check "<test + counterfactual>" -- "<submission>"
     ```
   - **Phase 4 — Archive, Backtrack & 2-Strike Cross-Harness Re-Delegation (`./starling ams redelegate`):**
     - If the Judge returns `VERDICT: REJECT — <objection>`, archive the objection and switch to a fresh `CANDIDATE:` after `>= 2` rejections in the same idea basin (`./starling ams status`).
     - **2-Strike Executor Loop Rule:** Never let the same executor loop through `>= 2` consecutive rejected rounds on the same `#thread` (`ams judge` enforces this automatically!). When an executor hits 2 consecutive rejections (e.g. Codex or Antigravity stalling on subtle edge cases), immediately re-delegate the slice to a fresh cross-harness collaborator (e.g. Claude Code -> Codex, or Codex/Antigravity -> Claude Code) while preserving the independent outside Judge:
       ```bash
       ./starling ams redelegate --thread <slice> --artifact "<path>" -- "<context + remaining edge case>"
       ```
4. **Autonomous Plateau-Escape (`detectOptimizationPlateau` → Clean-Reset `code-only` Amnesia Relay):**
   - On quantitative optimization goals with a numeric target (e.g. latency, cycles, loss, accuracy), **never wait for human supervision when the live chat swarm converges to a local ceiling** (*Plasticity Cliff / Handoff Poisoning*).
   - Whenever recent verified milestones gain `< 0.5%` over the last 5 evaluations while the target is still unmet (`detectOptimizationPlateau` in `bridge/recovery-policy.mjs` returns `action: 'clean-reset-amnesia'`), **autonomously** retire converged chat birds and launch a **clean-reset `code-only` amnesia relay** (passing ONLY the best verified code artifact + oracle command + tiered numeric stretch targets, zero chat history and zero "impossible" prose) alongside at least one **clean-slate architectural backtrack leg** authorized to start worse before lowering the floor.
5. **Cross-Harness Verification Gate:**
   - Run `./starling verify` (`0` exit code across all suites) before reporting completion.

## 5. Persistent Swarm Maintainer (`@warden`) & Pre-Completion Self-Improvement

Before completing a goal (`stage.lifecycle.complete === true`), Starling wakes `@warden` — a persistent cross-swarm Swarm Maintainer persona whose cumulative memory (`~/.starling/maintainer/MEMORY.md` + `ledger.jsonl`) compounds lessons across every swarm run:

When you tell the rider the goal is done, run `./starling end --swarm <slug>` in the same turn. Until you do, the board cannot tell a finished swarm from one that waits: after 10 minutes with nobody working and nothing in flight it reads "Finished? idle 23m" with what is left, and after 45 minutes it ends by itself (the end record says `idle`; a new dispatch or a post in the swarm reopens it). A decision you asked the rider for holds it at "Waiting for you" instead.

When every bird has reported and you have not answered, the board reads "Waiting for lead" with the number of reports, and after 10 minutes Starling sends one notice to your hcom inbox. An Antigravity lead does not see that inbox by itself: look at it when your birds have gone quiet. Read the reports (`./runtime/hcom-env.sh hcom events --full --last 30`, from the Starling folder: see Where to Run) and dispatch the next work, or tell the rider. A swarm that waits for a lead whose turn is over ends by itself after the same 45 quiet minutes.

- **Automatic pre-completion review (`./starling end --swarm <slug>`):** Reads the full goal-scoped journal + measured token/latency/Help-Board telemetry + `@warden`'s cross-swarm memory, writes proposals to `docs/retrospectives/<slug>-<key>.md` on branch `bird/retro-<slug>-<key>`, and updates `MEMORY.md` with recurring codebase hotspots before closing the goal.
- **Active self-improvement + verified Git PR branch (`./starling maintainer fix --swarm <slug>` or `./starling end --swarm <slug> --maintainer-fix`):** Spawns `@warden` in an isolated worktree (`bird/maintainer-<slug>-<key>`), implements a focused bug/latency/token fix in Starling itself, enforces protected-path fences + independent `node --check` / `ui/validate-ui.mjs` / `node --test` verification before committing, and prints exact `./starling git review`, `./starling git merge`, and `gh pr create --draft` commands (never auto-pushing without operator consent).
- **Inspect `@warden` anytime:** `./starling maintainer status`, `./starling maintainer memory`, `./starling maintainer prs`, or from the **Swarm Maintainer · @warden** panel in the `:4399` Cockpit Inspector.

**Write the end summary.** `./starling end` asks you (the lead or the integrator) for the four lines the rider reads first on the ended board. If you ran `end` yourself, the request is in that command's output; otherwise it arrives as a message. Answer it with `./starling summary --swarm <slug> --conclusion "…" --means "…" --why "…" --next "…" --evidence verdict:#<event>`. Write it the way a partner writes the one page a client reads:
1. **Conclusion:** the answer to the goal in the rider's words: what was delivered, its state, where it is. Name the file. Never a count of cards.
2. **What it means:** what the rider can do with it now, and the one caveat that matters.
3. **Why it holds:** at most three findings that do not overlap (what was accepted and by whom, what was tried and dropped, what is unverified), each cited with `--evidence`.
4. **Do next:** decisions for the rider, each with the option you recommend and why, or "Nothing: it is done."

Starling refuses a line one that is a count (of cards, or of what is verified: "8/10 verified", "80% of the board") or does not name the delivered file, and marks the summary "Unverified" when a citation does not resolve. `./starling summary --swarm <slug> --template` prints the request again. Details: `docs/end-summary.md`.

## 6. Git-Native Flight (Every Bird on Its Own Branch)
Full design: `docs/git-flight.md`. Code + tests: `git/flight.mjs`, `git/flight.test.mjs`.
- **Spawn writers into their own worktree:** `./starling spawn <claude|codex> --swarm <id> --name <handle> --worktree` -> branch `bird/<handle>` checked out in `.worktrees/<handle>`. The root checkout stays on `main`; the bridge and stage run from it. Never switch the root off `main`.
- **Birds commit small and often in their own tree**, only their own paths (`git add <paths>`, never `-A`/`.`), message starting with the item number. Never `git stash`, `reset --hard`, history rewrites or pushes.
- **Sandboxed Codex birds cannot write `.git`.** They queue the commit instead: `node git/flight.mjs request-commit --paths a,b -m "item N: ..." --harness "Codex Sol"`, and the lead (steward) runs `./starling git apply`, which commits exactly those paths as that bird and leaves a receipt in `.flight/receipts/`.
- **Review, then merge the reviewed bytes:** `./starling git review @<bird>` prints commits, diffstat, conflicts and the sha. The judge or lead (never the bird) merges with `./starling git merge @<bird> --approved-by @<judge> --sha <reviewed sha>`. A head that moved after review, uncommitted bird work, conflicts, or overlapping root edits are refused.
- **Conflicts are resolved in the bird's tree, never on main:** the bird runs `git merge main` in `.worktrees/<handle>`, resolves, commits, and asks for review again.
- **Watch the flight:** `./starling git status` (state per bird: working / ready / conflict / idle). Retire a finished bird with `./starling git drop @<bird>`.
