# Demo GIF plan (README hero)

The film (58 s, 9:16, narrated) is for social. The README needs a **silent, 16:9, ≤ 12 s loop** that shows in
the first screen of GitHub what no screenshot can: several real agents moving work forward on one board.

## References (Mobbin)

- Retool, "Monitor your agents in real time": the live agent activity graph *is* the hero, next to one sentence.
  https://mobbin.com/sites/sections/2e06a5bb-11f9-43b7-81cc-a68027264900
- Retool, numbered step panel ("Step 6 Complete → Step 7") beside the product it changes: the command next to its
  effect. https://mobbin.com/sites/sections/dcbd55be-58cb-4e0e-9b70-cb4d184fa30a
- 1Password Developer Tools, "Watch … in 90 seconds" under the hero: the long video is linked below the fold, not
  autoplayed. https://mobbin.com/sites/sections/84ae4767-03c2-40fd-a88b-d10071d797d8
- Photon (open-source agent framework), "Copy Agent Instruction" button next to Get Started: install by pasting
  one line into your agent. https://mobbin.com/sites/sections/dee236bc-bcf5-4bbf-8796-740f19063182
- Notion Custom Agents, a real message bubble over the product: show one real exchange, not a diagram.
  https://mobbin.com/sites/sections/b4d0464d-8751-475a-b182-dab66b1fb5a3

Applied to Starling: the board is the hero (Retool), each beat pairs a command with what it changes on the board
(Retool steps), the film sits under the poster as "watch in 58 seconds" (1Password), and the quickstart gets a
paste-into-your-agent line (Photon), e.g. *"Clone github.com/…/starling, run ./install.sh, then use /starling-swarm to …"*.

## Shot list (one take, real swarm, no mock data)

| t (s) | Terminal (left 35%) | Board (right 65%) |
|---|---|---|
| 0.0–2.0 | `./starling up --task "Add dark mode"` typed | birds land on the gangline one by one, crown on the lead |
| 2.0–5.0 | `./starling ams explore @a @b` | two birds work apart; two CANDIDATE cards appear |
| 5.0–8.0 | `./starling ams judge @c` | the judge bird lights up, the card moves to Review, then Done with ACCEPT |
| 8.0–10.5 | `./starling git status`: `@a ready +3/-0` | kanban column fills; goal "finished means" ticks 3/3 |
| 10.5–12.0 | (hold) | wide board, loop point matches frame 0 |

## Capture recipe

1. A throwaway swarm on a tiny demo repo (`--swarm demo --dir <demo repo>`), so no private work is on screen.
   Before recording, check every visible card, handle and path for personal or client names.
2. Record the real run at 1x with the stage at 1600×900 (Playwright `page.video` or macOS screen capture), then cut
   the dead time between beats; never re-time a beat to look faster than the log says.
3. Terminal: render the typed commands with a recorder (asciinema + agg) at the same timestamps as the run's
   journal events, composited left.
4. Export `docs/assets/demo.gif` ≤ 6 MB at 960 px wide, 12–15 fps (gifski), plus `demo.mp4` for the docs site.
5. Check rendered frames, not code: extract 6 frames from the final GIF and read them before committing.

## Not in the GIF

Numbers (they belong in the README text with sources), music, captions, the murmuration footage (that is the film).
