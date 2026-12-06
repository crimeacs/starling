# R3: a directed hero GIF that says "a swarm of coding agents" in three seconds

Founder, 2026-12-06, on the README hero GIF (a static wide shot of the demo board): "we should approach it with more
skill and art, zoom in, zoom out, show what's important to understand when a person sees starling for the first time,
it must be immediately obvious that this is a way to make a swarm of agents".

## The problem with the current one
It is one locked-off wide shot at 800 px. The cards and birds are too small to read, nothing tells a stranger the birds
are agents (Claude Code, Codex, Antigravity), and nothing directs the eye. A stranger sees a kanban with birds.

## What to make
A 20-30 s loop, directed like a short film, recorded from the real `./starling demo` replay (no mock-ups):
1. Open tight on the goal bar: one goal, readable.
2. Pull back as the birds land on the wire; each is named with its harness (Claude Code, Codex, Antigravity) so
   "bird = agent" is unmistakable. A stranger must get "several different coding agents, one goal" here.
3. Push in on the board as the work splits into cards owned by different birds.
4. Push in on one real exchange: a bird asks for help and a peer answers (the help card / message line).
5. Push in on the outside judge approving before the merge (Review -> Done).
6. Pull back to the whole flock with everything done.
Short captions (5 words or fewer, one at a time, lower third, the page's own font) may name each beat:
e.g. "One goal" / "Claude Code, Codex and Antigravity" / "They split the work" / "They ask each other" /
"An outside judge approves" / "Starling: a swarm of coding agents". Captions and labels must be true of the demo.
No sled metaphor anywhere. Do not add claims or numbers.

## How
- Recorder: work/release/record-board.mjs (deterministic: fakes Date.now in the demo server and advances the page with
  CDP virtual time; pipes frames to ffmpeg -> master.mp4). Run as
  PLAYWRIGHT_MODULE=/Users/anovosel/.claude/plugins/marketplaces/playwright-skill/skills/playwright-skill/node_modules/playwright/index.mjs node work/release/record-board.mjs <outDir> 50 58 1280 800 1.25 1.5
  Extend it (or add work/release/record-hero.mjs) with a camera: a keyframe list (time, target element or rect, zoom,
  easing) applied as a CSS transform on the page root each frame, with ease-in-out moves and holds; record at a device
  scale high enough that a 2-3x push-in is still sharp. Captions/labels are injected by the recorder only; do not change
  the product UI for the film. If the demo script lacks a beat (e.g. no visible help exchange), say so rather than fake it;
  bridge/demo-server.mjs holds the script.
- GIF: 800 px wide, 50 or 25 fps (GIF delays are centiseconds: never 30 fps), Bayer dither:
  ffmpeg -i master.mp4 -vf "scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle"
  Keep it under 8 MB. Also keep the MP4 (for X) outside git: docs/assets/*.mp4 is ignored.
- Disk is tight (about 6 GB free): never write PNG frame sequences; stream to ffmpeg; delete old outputs.
- Design references: the house rule is to pull 5-10 Mobbin references first (ToolSearch
  select:mcp__mobbin__search_sections,mcp__mobbin__search_screens,mcp__mobbin__search_flows; look at the images; cite the
  mobbin_url). If Mobbin says it needs authentication, say so in your reply and continue without it.
- Judge your own work only from rendered frames: extract 8-10 frames at the beats (ffmpeg -ss), open them, and check
  each beat reads at 800 px on both a light and a dark GitHub page. Fix what does not read before replying.

## Deliver
Branch commit "item R3: ..." with the recorder and docs/assets/board.gif only (README caption changes go through the
lead; propose the new caption text in your reply). Reply with the sha, the GIF and MP4 paths, the frame paths you checked,
the storyboard with timings, and what the demo could not show.
