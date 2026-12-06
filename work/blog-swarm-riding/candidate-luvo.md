# Swarm Riding for Dummies — outline candidate

**Thesis.** Start with one bug and a check you trust, then add a Starling peer where a fresh hypothesis or independent review can earn its share of the token budget.

## Outline

1. **Would you hire a second agent for this bug?** Open with a CSV import that splits a quoted comma into two fields. One strong agent can fix it. Show what changes when a fresh session checks the patch against old imports without inheriting the builder’s assumptions. Define a swarm in the context of that handoff. **Q1, Q9, Q14, Q15.**
2. **Get to the controls from Antigravity.** Give the clone and install steps, using a verified public clone URL when available. Find the actual handles on the live board, then dispatch one task and receive a reply. Show what the rider writes in `PROJECT_ROOM.md` before delegating. **Q2, Q5, Q10c, Q16.**
3. **Change who talks to whom as the job changes.** Show separate exploration, a shared build brief, and a fresh judge. Diagram a persistent peer asking another peer for help directly, alongside a native subagent reporting back to the parent that spawned it. Show one hcom journal entry and how Starling projects it onto the board. **Q3, Q10a, Q10b.**
4. **Make the bad fix fail.** Show the quoted-comma regression, a legacy fixture, a deliberately broken copy, and how the reviewed SHA governs the merge. Explain when to backtrack and reassign. **Q8.**
5. **Spend on the uncertainty.** Start with the one-agent baseline. Price in duplicated reads, messages, retries, and review. Give cheap workers bounded fixture work with a strong lead and a separate judge. **Q4, Q6, Q11, Q12, Q13.**

**Q7** can be a parenthetical nod to the fabric joke in the setup.

## Draft answers

**First ride.** From a Starling checkout, run `./install.sh`, then `./starling doctor` and `./starling models --task "Fix CSV imports"`. In the official Antigravity app, ask the agent in that checkout to run `./starling up --swarm csv-ride --dir /path/to/myapp --claude 1 --codex 1 --antigravity 0 --task "Fix quoted CSV fields"` and open the URL from `./starling board --swarm csv-ride --url` with its native browser. Here `--antigravity 0` adds zero Antigravity workers while the calling session leads. Before dispatch, record the owner, allowed paths, and existing acceptance command in `PROJECT_ROOM.md`.

**Steer one thread.** Replace the example handles with the live handles from `./starling status --swarm csv-ride`, then try `./starling dispatch @peer --thread csv-repro --artifact /path/to/myapp/test/csv.test.mjs --wait --timeout 90 -- "Run the fixture read-only and report expected versus actual fields"`. The reply lands in the hcom journal and appears on the board. For asynchronous dispatch, use `./starling wait --after <event-id> --from peer --thread csv-repro --timeout 90` with the dispatch event ID. If any available peer can help, `./starling ask --swarm csv-ride --thread csv-repro -- "Find one legacy fixture that exercises empty columns"` lets one eligible worker claim it.

**Change the topology.** If the cause is unclear, run `./starling ams explore @one @two --thread csv-fix -- "Propose a cause, then give one input that could disprove it"` and have them work without reading each other. Pick a candidate, give the builder a worktree with `./starling git start @builder --root /path/to/myapp`, and send the chosen approach with `./starling ams prove @builder --thread csv-fix --candidate "Use the existing CSV parser" -- "Work in .worktrees/builder, preserve legacy imports, and submit a commit with fixture results"`. Bring in a judge who took no part in that thread.

**Grade the actual change.** Ask that peer to `./starling ams judge @reviewer --swarm csv-ride --thread csv-fix --check "node --test test/csv.test.mjs" -- "Review the submitted commit in the builder worktree, rerun fixtures there, and confirm naive comma splitting fails in a copy"`. A fixture that passes on the broken copy has failed as a check. After two consecutive rejections for the same executor, pass the objection to a fresh collaborator with `./starling ams redelegate --swarm csv-ride --thread csv-fix -- "Preserve the check and address the recorded objection"`. Inspect `./starling git review @builder --root /path/to/myapp` and merge the independently approved SHA using `./starling git merge @builder --root /path/to/myapp --approved-by @reviewer --sha <reviewed-sha>`.

**Use cheap workers on testable slices.** A Luna or Haiku worker can propose fixture rows and expected fields from a supplied format, while Sol or Opus handles an ambiguous parser decision. Run the proposed rows against known behavior before trusting them. Treat Qwen and DeepSeek as model examples whose harness support must be checked.

**When to stay solo.** Use one strong session for a localized fix with fast, decisive tests. On a hard serial problem, give that session more budget if every worker would reread the same context and wait on the same decision. If an independent check is worth buying, start with a builder and reviewer, and set a total token or spend cap covering retries and review. Compare accepted results at similar total budget.

**Devil’s advocate.** I started with a solo-sized bug, so the full ritual could teach overstaffing. Show the solo path first and add independent exploration only if two plausible causes survive the initial reproduction. The separate review can stand on its own.

**Fallback angle.** Reconstruct the making of this post from its actual workroom once the verdict exists. Follow one audience question from isolated outlines through the winning brief to the planted-error review, with a first-ride sidebar for readers who want to reproduce the workflow.
