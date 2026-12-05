# Rough-cut review: out/dryrun.mp4 (hone, 2026-12-04)

How I checked: I pulled frames from the rendered file at every beat boundary and every 0.1-0.2 s around each graphic (`review/sheet0-3.png`, `review/frames/`). I took word times from `film/audio/vo_alignment.json` and beat times from `beat_times.json`. Loudness comes from ffmpeg ebur128 on the file. To measure the voice-to-music ratio, I re-rendered the ducked music stem with the exact sidechain chain from assemble.py.
Sky shots are placeholder canaries; I ignored their content.

## Verdict: close. 3 must-fix, 4 should-fix

| Check | Result |
|---|---|
| Container | 1080x1920, 30 fps, H.264 + AAC 48 kHz, 61.79 s. PASS (inside 55-62 s, with only 0.2 s of headroom) |
| Loudness | I = **-14.1 LUFS**, true peak -1.4 dBTP, LRA 3.2. PASS |
| Cut after last word | "tool" ends at 61.20 s, file ends at 61.79 s, so 0.59 s. PASS (≤0.75) |
| Motion at frame 0 | Placeholder sky; it moves between 0.0 and 0.5 s. Re-check with the chosen m01 |
| Title | Fades in 3.2-3.6 s, fully readable about 3.6-4.8 s, gone by 5.1 s. PASS. The subtitle "for dummies" is too small: about 9 px tall at 360 px width. Should-fix: make it at least 2x larger |
| 11% → 33% | Was: counts 15.0→16.2 s and lands on 33% about 0.26 s before "shared" (16.46). Fades out 17.8-18.0, which is mid-"triple" (17.50-18.22). **Fixed** in GFX: `pairs.off 0.0 → 0.35`. Now 33% lands about 16.55 s, on "wrong answers". It holds through "triple" and has faded by about 18.35 s, before the c05 cut at 18.45 s. Arithmetic shift only; verify on the next render |
| 35% → 78% | **MUST-FIX.** 35% shows from about 47.7 s, and the count runs 53.1→53.8 s, so 78% is on screen **1.4 s before "seventy-eight" (55.18 s)**. The label flip to "no plan → with the rules" at about 53.6 s does hit "With these rules" (53.66), and that part is good. It can't be fixed with the GFX offset: a +1.4 s shift pushes the fade-out (now 56.2 s) about 1.1 s over the c13 capture (b13 starts 56.56). Fix in `solve.mov` (tools/gfx, riko): keep the label flip at +5.95 s, but start the count at +7.0 s and land 78% at +7.5 s (that's 55.17 s with the current offset 0.2). Then hold and fade by +8.6 s |
| c05 slowed x1.10 | One repeated frame every 11 frames (12 dups in 144 frames). Not visible on the near-static HUD at phone size. PASS |
| c09 slowed x1.05 | 16 dups in 162 frames, also not visible. But the picture is effectively a **still for 5.5 s** (33.8-39.3: frames at 35.5, 37.5 and 38.8 are identical). See must-fix 2 |
| Music under voice | Voice sits a median **16.8 dB above the ducked music** during speech. PASS. Pumping: in every pause the music rises about 15 dB within 0.25 s (release 350 ms). It's loudest in the 54.5-56.3 s gap, where the music sits only about 2 dB under the voice at the onset of "seventy-eight" (55.0-55.25). Should-fix (audio chain, not my slice): music `volume 0.55 → 0.45` and `release 350 → 600`, or a gentler ratio of about 4 with a lower base level, so the key number isn't masked |

## Picture on each line (rendered frames)
| Beat | VO | Picture in the cut | OK? |
|---|---|---|---|
| b01-b02 | Over fifty… / referee… | sky m01, m02 + title | placeholder |
| b03 | That's a swarm… | c03: flock stage, 64 %, three birds, HUD | yes |
| b04 | Copy each other… triple | sky m04 + 11→33 | yes (after fix) |
| b05 | You can't steer… five rules | c05: **same framing as c03** (64 %, same HUD, same birds) | **should-fix**: looks like a repeat. Make c05 a push-in on the top legend (Antigravity / Codex / Claude), per final.md |
| b06 | One: one goal and a test for done | c06: goal popover opens about 24.0 s (0.6 s in), checklist readable, including "6. An outside judge… catches a planted mistake" | yes |
| b07 | Two: explore apart | m07 sky, then c07 at about 28.3 s: the inspector with one Claude Code candidate message | ok. It shows one candidate, not two apart. If riko can, show hone and riko candidates both on the board. The message text shows "candidate-Claude Code.md" (a renamed path), which is too small to read anyway |
| b08 | Three: commit… | m08 sky | placeholder |
| b09 | Four: outside judge… plant a mistake it must catch | c09 **preview**: Antigravity inspector "Outside judge: script cold read", static | **MUST-FIX**: it needs `captures/final/b09-judge.mp4` showing the judge's message that catches the planted wrong number or shot, with motion (scroll or expand into the finding). assemble.py picks up the file automatically once it exists. Until then, beat 9 and the ending aren't true yet |
| b10 | Five: use the board to ask for help | c10: Codex "I need help with beat 6…" request on the board | yes, a good match |
| b11-b12 | Stuck twice… / 35 → 78 | sky m11, m12 + solve gfx | 78 timing must-fix (above) |
| b13 | You've been watching the swarm that made this film… | c13 replay (Replay 01/18 → 04/18, birds moving) 56.6-about 59.7, then m13 sky | yes. "made this film" (58.0-58.9) sits on the replay, which is right. Match-cut: compose m13 on the replay's final frame (birds low-centre, about 70 % down) |

## Must-fix list
1. **solve.mov**: move the 35→78 count so 78% lands on "seventy-eight" at 55.18 s (riko, tools/gfx).
2. **c09**: a real judge capture showing the planted mistake caught, with motion. Not a 5.5 s still.
3. **Narration facts**: two claims aren't in PROJECT_ROOM's verified list.
   - "they all believed a **referee was watching. None was. Nobody checked.**" The source only says they "shared a wrong assumption about how they would be scored". "None was" and "nobody checked" are new factual claims.
   - "Starling, our **open-source** tool". No source in PROJECT_ROOM.

   Either add sources to PROJECT_ROOM, or revert line 2 to "they all bought the same wrong assumption about how they'd be scored." The acceptance check says every factual sentence must map to a fact in that file. The judge should get this as a probe target.

## Should-fix
- c05 should be visibly different from c03 (legend push-in).
- "for dummies" subtitle about 2x larger.
- Music pumping in pauses; music only about 2 dB under the voice at "seventy-eight".
- Length is 61.79 s against the 62 s cap. Any added tail or a slower VO retake breaks it.

## Changed by me
- `tools/assemble.py` GFX: `"pairs": {"beat": "b04", "off": 0.35}` (was 0.0). Nothing else touched.
