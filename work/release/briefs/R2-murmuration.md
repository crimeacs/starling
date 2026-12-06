# R2: the murmuration button turns the effect off for good

Founder, 2026-12-06: "murmuration icon should turn off this effect for good".

Today the top-right button `#trigger-murmuration` (ui/cockpit-client.mjs ~646 and ~1061-1067, key M) only previews a
figure; the figures fly on their own on state changes (ui/flock-stage.mjs syncMurmuration/startMurmuration ~2535-2700) and a
faint flock always drifts behind the stage (buildMurmuration ~713, drawn ~2709). There is no way to switch it off.

## Build
- The button becomes an on/off switch for the whole effect: off means no automatic figures AND no background flock marks,
  a figure in flight ends at once, and it stays off across reloads, tabs and swarms (localStorage; default on).
  It must also hold in `./starling demo` and ui/demo.html.
- The button shows its state (aria-pressed, a struck/dimmed icon when off) and its title says what a click does
  ("Murmuration off. Click to turn on" / "... on. Click to turn off"). M toggles too. Remove the preview-only behaviour
  unless you keep it somewhere that cannot be mistaken for the switch.
- Respect prefers-reduced-motion as it does today.
- Tests: extend the existing stage/cockpit tests (find them with `grep -rl murmur ui validation bridge`): off stops
  startMurmuration and draws no flock; the setting survives a new stage; COUNTERFACTUAL: test fails on main's code.
- Judge it from the rendered page, not the code: open `./starling demo` (it prints a URL; use another port with
  STARLING_PORT if 4399 is taken, never stop the bridge on 4399), take a screenshot with it on and one with it off
  (Playwright: PLAYWRIGHT_MODULE=/Users/anovosel/.claude/plugins/marketplaces/playwright-skill/skills/playwright-skill/node_modules/playwright/index.mjs),
  look at both, and give their paths.

## Rules
Own branch. Commit only your paths, "item R2: ...". ui/demo.html is generated: rebuild it the way ui/README.md says.
Do not touch docs/*.md or README.md. Reply with sha, screenshots, test output.
