# R5: an icon for the starling-swarm skill

Founder, 2026-12-06 (screenshot of Antigravity's slash menu: built-in `swarm` and `schedule` have icons, `starling-swarm`
shows the generic code-brackets glyph): "can we also have an icon that is displayed at least in antigravity and
preferably in all agents?"

## Find out, then build
1. Research, with sources, how each harness picks the icon for a skill / slash command, and whether a user or repo skill
   can set one: Antigravity (start with its own docs at https://antigravity.google/docs and the app's bundled skill
   definitions on this machine: look at how the built-in `swarm` and `schedule` entries declare their icon; read only,
   never modify or kill the app or its language server), Claude Code (skills, plugins, slash menu), Codex (skills,
   prompts). Use `npx ctx7@latest library <name> "<question>"` then `docs` for library docs (max 3 commands per
   question). State for each: supported / not supported / supported only through X, with the evidence.
2. Where it is supported, add the icon: Starling's bird mark (reuse the existing art: grep ui/ for the bird SVG and
   docs/assets for the social preview; do not draw a new logo), in the format and size that harness needs, wired in
   .agents/skills/starling-swarm/ and installed by install.sh's skill-link step if a file must sit beside SKILL.md.
   NOTE: the root checkout has someone else's uncommitted edits to .agents/skills/starling-swarm/SKILL.md. Work in
   your own worktree, change as few lines of SKILL.md as possible (frontmatter only), and tell me exactly which.
3. Verify from a rendered screenshot where you can (Claude Code / Codex menus if they show icons). For Antigravity you
   cannot drive the app: give me the exact steps to see it and what I should see.
4. Tests: validation/global-install.test.mjs covers the skill install; extend it if you add a file.

## Rules
Own branch, commit only your paths, "item R5: ...". Do not touch docs/*.md or README.md. If no harness lets a
third-party skill set an icon, say so plainly with the evidence and propose the nearest thing (e.g. an emoji-free
name/description change is NOT wanted). Reply with findings, sha, and what the founder must do to see it.
