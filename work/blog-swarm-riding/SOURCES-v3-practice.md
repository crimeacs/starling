# SOURCES v3 — practitioner cases, verified (muse, 2026-12-06)

Scope: "Practitioner cases" in `founder-notes-v3.md`, and the EOS / Paseo / Vercel Board / sessionpipe lines in `README.md`
("Related projects", lines 197–219).

Method:
- **X posts:** x.com refuses direct reads, so each post's full text was pulled from two public mirrors of the same post: Twitter's
  syndication endpoint (`cdn.syndication.twimg.com/tweet-result`), which truncates long posts, and the fxtwitter API
  (`api.fxtwitter.com/status/<id>`), which returns the full long-form text. Both agree on author, date and the opening text. Short links were
  expanded with `curl -w %{redirect_url}`.
- **Websites:** spacesheep.dev read directly. The EOS repo README and `docs/FAQ.md` were read at HEAD `806064b` (pushed
  2026-12-06). The EOS write-up on novaspivack.com was read in full by a separate fetcher; my own curl got a Cloudflare block.

Status key: **VERIFIED** = full text read, and the claim and wording match · **CORRECTED** = the source exists but the lead needs changing ·
**UNVERIFIED-DIRECTLY** = not found in any readable public source; cut it or soften it as stated · **RECOVERED** = previously marked lost, now read.

## Summary

| # | Item | Status |
|---|---|---|
| 1 | Orrow (Jacob, @jsnnsa): counts, process, quote | VERIFIED |
| 2a | Makarov launch: "355 hours of reading" | VERIFIED (wording: "this week", his own account) |
| 2b | Spacesheep: shared spaces people inspect, comment on, revise with agents | VERIFIED (site) |
| 2c | "comments to **Codex**" | CORRECTED → the comment goes to "@spacesheep", and the product works with any agent |
| 2d | Spacesheep Kanban + orchestrator reviewing to Done | VERIFIED, but the source is a sponsored YouTube Short by James Briggs, not a @spacesheepdev post |
| 2e | Sheep Town agents developing abbreviations | UNVERIFIED-DIRECTLY — cut |
| 2f | Packaging orchestration approaches as skills / boards side by side | UNVERIFIED-DIRECTLY — cut |
| 3a | EOS announcement + repo: cards, dependencies, ownership, acceptance, decisions, evidence | VERIFIED |
| 3b | "atomic claiming on one machine" | CORRECTED (one machine, plus eventual sync across machines) |
| 3c | "flags evidence when referenced files change" | VERIFIED |
| 3d | "recommends worktrees" | CORRECTED → a tip in the FAQ, not a requirement |
| 3e | Caveat "a claim does not lock files" | CORRECTED wording (claims reserve declared paths against other claims) |
| 4 | Nova Spivack X post 2129264332483776961 | **RECOVERED** — publicly readable; full text below |
| 5 | README "Related projects" (EOS, Paseo, Vercel Board, sessionpipe) | EOS line VERIFIED against the repo; others not rechecked (out of scope for the blog; sessionpipe is not blog material) |

**Totals: VERIFIED 6 · CORRECTED 4 · UNVERIFIED-DIRECTLY 2 · RECOVERED 1** (row 5 not counted).

---

## 1. Orrow — Jacob (@jsnnsa) — VERIFIED

- **Source:** jacob (@jsnnsa), X, 2026-12-04 21:00 UTC. https://x.com/jsnnsa/status/2128957518655180985 (long-form post with a trailer
  video; about 1.27M views and 7.1k likes when read).
- **Checked against the full text:**
  - "in one week, over 1,600 Fable 5.2 agents built it." ✔ He gives no figure for how many ran at once; the 1,600 is cumulative.
  - "from there it was 18 workflows, the biggest with 281 agents, and me walking around." ✔ Note the order: the 18 workflows came
    *after* the lore-and-map reset, not before it.
  - First version: "that first version was mostly a look. the places didn't add up to anything yet." He told the agents "we can do much
    better than a world of dioramas". ✔ (supports "individually interesting, not a coherent world")
  - Stopped: "i stopped the few agents that were still working". Then he "asked what single world could hold all of them, and which ones we
    needed to cut or change in a big way" and "asked who lives here". ✔
  - "we wrote the lore down, drew the whole map, moved what didn't fit, and then built outward for days". ✔
  - Quote, exact: **"you can't get that from more agents. it's taste, said out loud, over and over."** ✔ (lower case in the original)
- **Useful detail the notes missed:** the turning point was an integration pass. Each room had been built by its own agent. Claude "went back
  through every room first, and came back with this: 'they've all been telling one story already.'" He also reports 302 messages sent and
  169,000 lines of code.
- **Blog may say:** "Jacob, who built the game world Orrow with more than 1,600 agents over a week, says the first version was 'mostly a
  look': beautiful places that didn't add up to a world. He stopped the agents, worked out who lived there, wrote the lore, drew a map, moved
  what didn't fit, and only then let them build outward. His summary of what more agents can't supply: 'it's taste, said out loud, over and over.'"
- **Limits:** one builder's own account in a launch post, not an evaluation. Agent and workflow counts are his. "Fable 5.2 agents" means
  Claude agents. Don't present it as evidence that more agents scale.

## 2. Spacesheep — Michael Makarov

### 2a. Launch post — VERIFIED
- **Source:** Michael Makarov (@micmakarov), X, 2026-10-21 20:38 UTC. https://x.com/micmakarov/status/2113007033872167322. Full text:
  > My agents sent me 355 hours of reading this week. I can't read that fast.
  > We're launching Spacesheep (YC F26) to fix that: agents' work lands in a space your team can actually understand and work on together.
  > Try it: tell any agent "share this to spacesheep.dev"
- **Wording:** "355 hours of reading **this week**". He doesn't say how it was counted. It is a founder's launch hook for his own product.
  Note that the product site uses a different, illustrative figure ("26 hours of prose to read in one week, up from 3 in July"). Don't mix the two.
- **Blog may say:** "Michael Makarov opened his Spacesheep launch with 'My agents sent me 355 hours of reading this week. I can't read that fast.'"
  If the number is cited, attribute it as his own count, without method.

### 2b. Shared, inspectable spaces — VERIFIED (spacesheep.dev, read 2026-12-06)
- "Your AI makes the space; your team reads it, comments on it and builds on it."
- "Comment on the exact line. Write @spacesheep and the AI fixes the space while everyone watches." Every edit is versioned ("version 7").
- On form: "Information can take many more shapes than a page", with examples of documents, dashboards, mockups, apps and charts. "The answer
  first, the number big, the trend as a chart."
- The note's "output shape matters (diagram, working example, comparison)" is **our** paraphrase. The site shows a side-by-side design review
  ("two takes on the forecast screen") but never says "comparison" as a principle. Present it as our takeaway.

### 2c. "comments to Codex" — CORRECTED
- Neither the post nor the site mentions Codex. Comments go to "@spacesheep" or "the AI", and the launch says "tell any agent". Write
  "comment, and the agent revises it". Don't name Codex.

### 2d. Kanban + reviewing orchestrator — VERIFIED (but not from @spacesheepdev)
- **Source actually found:** James Briggs, YouTube Short "My AI agents manage their own Kanban board", 2026-11-13.
  https://www.youtube.com/shorts/OlCV3k82EpE. Its description: "My agents track their own work on a Kanban board in a Spacesheep space,
  and an orchestrator agent reviews every card before it moves to Done … moves it to Done only once it passes (or sends it back to In progress)."
  The description carries a Spacesheep referral link ("3 months pro free"), so it is **promotional**.
- @spacesheepdev exists (X profile "spacesheep", 49 posts), but its timeline could not be read: syndication was rate-limited and the
  fxtwitter timeline returned 404. No @spacesheepdev post with this content was confirmed.
- **Blog may say:** "One demo shows agents working a Kanban board in a Spacesheep space, with an orchestrator agent that reviews each card
  before it can move to Done." Call it a demo, not an evaluation. Credit the video or "a Spacesheep demo", not @spacesheepdev.

### 2e. Sheep Town abbreviations — UNVERIFIED-DIRECTLY → cut
- No readable public source mentions "Sheep Town" or agents developing shorthand, across web search, the site and the profile. Cut it, and
  cut "When agents work together for a while, they may develop habits of their own" **as a Spacesheep attribution**. The sentence can stay as
  the author's own speculation with no source.

### 2f. Orchestration-as-skills / boards side by side — UNVERIFIED-DIRECTLY → cut
- Not found in any readable public source. Even in the founder's notes it is "a proposal, no results". Drop it.

## 3. EOS — Nova Spivack

- **Sources:**
  - Write-up: "Introducing EOS: A Git-Native Operating System for AI Agents, Swarms, and Humans", Nova Spivack, posted 2026-12-05.
    https://www.novaspivack.com/technology/introducing-eos-epic-operating-system
  - Repo: https://github.com/novaspivack/eos (AGPL-3.0, created 2026-11-24, about 110 stars, under very active development: pushed 2026-12-06).
    README and `docs/FAQ.md` read at `806064b`.
  - The X post (#4) links to both.
- **3a. What it stores — VERIFIED.**
  - Plain Markdown/YAML in the repo ("Zero database").
  - Epics, each with a charter, dependency graph and an **append-only `_eos/DECISIONS.md`**, checked against git HEAD.
  - One card file per task holding `status`, `depends_on`, `owns_paths`, `agent`, `claim_epoch`, history, comments and
    **hash-bound evidence**.
  - The FAQ says each card specifies "checkable `## Acceptance` criteria". The write-up doesn't list acceptance as a field, so cite the repo for it.
  - "Ownership" = the claiming `agent` plus the `owns_paths` it declares.
- **3b. Claiming — CORRECTED.**
  - On one machine: atomic, using advisory POSIX `flock`, crash-safe writes and a `claim_epoch` compare-and-swap. A second claim on the
    same card or on overlapping `owns_paths` "fail[s] closed". This holds across `git worktree`s that share one `.eos-board/`.
  - Across machines (multi-user mode, synced over git refs), the FAQ's "Honest boundary": "locking is asynchronous/eventual — offline
    duplicate claims are detected and surfaced deterministically on the next sync".
  - Safe wording: "atomic on one machine; across machines, conflicts are caught at the next sync."
- **3c. Stale evidence — VERIFIED.** "Evidence paths are bound by SHA-256 content hashes so `epic.py stale --strict` catches drift
  whenever a verified source file is edited later" (write-up). The FAQ (#21) says the same.
- **3d. Worktrees — CORRECTED.** Not required, and not mentioned in the write-up. The FAQ offers it as a tip: "if two swarms edit code
  simultaneously on one machine, give their cards disjoint `owns_paths` or run them in isolated `git worktree`s".
- **3e. Caveats.**
  - "A claim does not lock files": refine the wording. EOS's own docs say `owns_paths` "lock files on `.eos-board/`", but this is a
    reservation checked when someone else tries to claim. Nothing describes stopping an agent or a person from simply editing those files
    (the lock is advisory `flock`). Safe: **"a claim reserves the files it names against other claims; it doesn't stop anyone from editing them."**
  - "Unchanged evidence is not necessarily correct": our reasoning, and sound. The hash shows the evidence file hasn't changed since it was
    recorded, not that it was ever right. Present it as ours.
- **Blog may say:** "Nova Spivack's open-source EOS keeps a project's memory as files in the repo: a card per task with its dependencies,
  owner and evidence, plus a decision log that can only be appended to. When a file behind a piece of evidence changes, EOS flags the evidence
  as stale."
- **Limits / tone:** both the post and the write-up are launch marketing, with claims like "zero amnesia or collisions", "I hit every wall there is.
  And I found the solution" and "more 10 million lines of code". Don't repeat any of these as fact. The formal-verification and benchmark numbers
  cover specific models and a synthetic demo (16 epics, 152 cards), not real projects.

## 4. Nova Spivack's X post — RECOVERED

- https://x.com/novaspivack/status/2129264332483776961, Nova Spivack, 2026-12-05 17:19 UTC (about 43k views and 390 likes when read). It is publicly
  readable through the syndication and fxtwitter mirrors, so the earlier "NOT recovered — attribute nothing" rule can be lifted.
- **Content:** the EOS launch announcement. It links the GitHub repo and the write-up above (both short links expanded and confirmed).
  - Opening: "AI coding agents don't fail at code anymore. They fail at coordination. Especially on large projects!"
  - It lists "five walls": **context rot, status drift, phantom "done" claims, multi-agent collisions, SaaS lock-in**.
  - Then the features: claim/release with flock, claimed-card immutability, `validate --strict` with hash-bound evidence, a local dashboard,
    and an optional theory module.
- **Safe to attribute:** the "five walls" framing, quoted as his. Example: "Spivack names the problems he kept hitting: context rot, status
  drift, phantom 'done' claims, multi-agent collisions and lock-in." The post and the write-up say the same things, so either can be cited.
- **Do not attribute:** anything beyond its text. Don't present the "zero collisions" or "found the solution" claims as fact.

## 5. README "Related projects" (lines 197–219)

- **EOS line:** consistent with the repo ("a Git-native operating system for AI coding agents and humans", Markdown/YAML memory, claims,
  threaded messages, local dashboard, AGPL-3.0). "EOS does not run the agents" matches the repo: agents run in their own tools and
  claim cards.
- **Paseo, Vercel Board, sessionpipe:** not rechecked here. They are product comparisons in the README, not blog sources, and sessionpipe is
  explicitly not blog material.

---

## Notes for the writer

- The three practitioner takeaways still hold, with sources:
  - "keep the work coherent": Orrow, verified.
  - "make progress understandable": Spacesheep launch and site, verified.
  - "preserve what the team learns": EOS repo and write-up, verified.
- Orrow's turning point was an **integration pass** (one agent re-reading every room and finding the shared story). That fits section 6,
  "Decide who brings the work together", better than a generic "taste" point.
- Cut: Sheep Town, orchestration-as-skills, "comments to Codex", and any @spacesheepdev attribution.
- PROJECT_ROOM.md line 123 ("Nova Spivack's linked X post was not recovered") is now out of date. The lead should update it.
