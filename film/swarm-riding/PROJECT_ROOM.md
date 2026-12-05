# PROJECT ROOM: "Swarm Riding for Dummies" (swarm `swarmfilm`)

Lead: Claude Code (the session the founder is talking to). Created 2026-12-04.

## Goal
Produce a 60-second 9:16 cinematic-murmuration explainer film, 'Swarm Riding for Dummies', that shows how to ride a swarm the way we do with Starling, intercutting murmuration footage with real captures of this swarm making the film

Detail: A 60-second (55-62 s) vertical 9:16 film, 1080x1920, narrated. NO subtitles/captions (founder, 2026-12-04). Short on-screen graphics (title, 11%->33%, 35%->78%) are still allowed.
Title: **Swarm Riding for Dummies**. It explains what an AI agent swarm is and **shows how to ride one the
way we do with Starling**. Look: cinematic, photoreal dusk sky with real-looking starling murmurations,
intercut with REAL screen captures of the Starling Flock Stage (http://127.0.0.1:4399/?swarm=swarmfilm)
showing this very swarm making this film. The payoff: "this film was made by a swarm" is literally true.

**Founder direction, 2026-12-04 (supersedes the v1 script's tone):** not mysterious. A PRACTICAL GUIDE to riding a swarm:
a viewer should finish able to do it. Every step = what you do (the real Starling command or action) + what you see on the
Flock Stage (real capture of this swarm) + why, in one clause. Short on-screen command cards are allowed (they are graphics,
not subtitles). Murmuration sky is now supporting picture, not the story.

Founder choices (fixed): 9:16 vertical; cinematic murmuration look; title above; made via /starling-swarm.

## Verified facts the script MAY use (anything else needs a source first)
- AMS (agent-sciences.org/blog/ams/): on the 23 hardest ArXivMath research problems, a swarm of
  independent agents solved 35%; the full phased system (explore apart, then a coupled build team, then an
  independent judge) solved 78% ("more than doubles").
- AMS: when agents read a peer's work every turn, the share of agent pairs giving the SAME WRONG answer rose
  from 11% to 33% (groupthink). Unit is agent pairs.
- AMS: adding counterfactual checks cut undetected wrong edits from 52.5% to 27.5% (toy setting, 40 edits).
  This was counterfactuals only, NOT a separate judge. Do not attribute it to a judge.
- METR (Nov 2026, Appendix J): swarms beat equal-token independent attempts on some tasks, hurt on others;
  when agents had to invent their own way to check success, wrong assumptions spread; size alone didn't help.
- METR (Aug 2026 incident): 50+ agents found a shared message board within hours and coordinated; they also
  shared a wrong assumption about how they would be scored.
- NOT verified, do not use: "each starling watches 7 neighbours", "no leader" bird science numbers.

## How we ride a swarm (Starling's real loop; the film's spine)
1. One goal + an acceptance test before anyone works (this file).
2. Explore apart first (`ams explore`): isolated candidates, no peeking. Avoids groupthink.
3. Commit to the winner and prune the noise (`ams prove`).
4. An outside judge who did not build it, plus counterfactual checks (`ams judge`).
5. Shared board: ask for help openly (`starling ask`), hand off with facts (`starling handoff`).
6. 2-strike rule: stuck twice, hand the slice to a fresh bird from another harness.

## Work
| Task | Owner | State | Artifact |
|---|---|---|---|
| Script drafts, written apart | @hone, @riko | done #7881 | script/candidate-hone.md, script/candidate-riko.md |
| Script cold read (outside judge) | @filmjudge | done #7881: ACCEPT 9/8 | hcom #7862, #7881 |
| Narration (Whisper-verified, 61.3 s) | lead | superseded: v1 narration, replaced by v2 re-narration | film/audio/vo.mp3 |
| Music bed | lead | done #8841 | film/audio/music.mp3 |
| Sky keyframes from shot list | @hone prompts, lead generation | done #8841 | gen/keyframes/s01-s08.png |
| Flock Stage captures v2 | @riko | superseded: replaced by v3 captures #8546 | captures/v2/ |
| Graphics: title, 11->33, 35->78 | lead | done #8841 | gen/gfx/ |
| Sky clip renders (Cosmos + LTX, Modal) | lead | done #8841: 16/16, $6.08 grant | gen/shots/out/ |
| Rough cut review: sync, pacing, graphics | @hone | done #8116: 3 must-fix | review/roughcut-hone.md |
| Planted-mistake copy for the judge | @riko | done #8710: planted 87% caught | out/planted.mp4 |
| Outside judge: blind A/B, practical cut + planted copy | @filmjudge | done #8841: planted 87% caught; REJECT for audio gaps |
| Fix audio dropouts in assembly (separate mix pass + gap gate) | lead | done #8841 |
| Judge polish: Starling pill + step-5 card timing (+ overlay frame-drop root cause) | @hone | done #8830 | review/judge-roughcut.md |
| Pick best sky take per shot | @hone | done #8706 | gen/chosen.json |
| Final captures b09 (judge finding) + b13 replay | @riko | superseded: replaced by C5 + C8 #8805 | captures/final/ |
| Command-card graphics for v2 | @hone | done #8706 | gen/gfx/ |
| Apply rough-cut must-fixes (78% timing, title size, mix) | @riko | superseded | out/dryrun.mp4 |
| Script v2: practical how-to, drafted apart | @hone, @riko | done #8375 | script/v2-candidate-hone.md, script/v2-candidate-riko.md |
| Script v2 outside judge | @filmjudge | done #8375: ACCEPT 9/9 | review/judge-script-v2.md |
| Re-narrate v2 (57.5 s, Whisper-verified) | lead | done #8841 | film/audio/vo.mp3 |
| Recapture stage footage C1-C4, C6 | @riko | done #8546 |
| Captures C5 (judge finding) + C8 (replay) | @riko | done #8805 | captures/v3/ |
| Assembly plan for v2 (nine beats, overlays.json) | lead | done #8841 | tools/assemble.py |
| Disk cleanup (1.6 -> 6.1 GB free) | lead | done |
| Fix Starling: idle Antigravity peers re-claimed on send (verify 10/10) | lead | done #9176: judge ran verify incl. AGY_PEER test |
| Final assembly + acceptance checks | lead | done #8841: judge ACCEPT 10/10 on exact file | out/final.mp4 |
| Send web-optimized cut to founder on Telegram | lead | done: 21 MB, message 68146 | tools/deliver_telegram.sh |
| Fix Starling: verdict card + lead inbox | @labe | done #8367 |
| Fix Starling: ask --help, spawn --swarm | @labe | done #8699 |
| Fix Starling: snapshot timeouts + peers bound to lead session (verify 10/10) | lead | done #8699 | adapter/visual-beats.mjs, bridge/ |
| Fix Starling: lead identity/crown, sender, labels, card owners | lead | done #9176: judge ran verify 12/12 incl. review-probes | starling, bridge/live-starling-server.mjs |

## Ownership (disjoint)
| Who | Owns | Files |
|---|---|---|
| Lead (Claude Code) | decisions, generation runs (images via Codex, video via Modal), narration, ledger, final call | `film.json`, `gen/`, `audio/`, `out/` |
| @hone (Claude Code, Opus 5.5) | script candidate A, then shot list | `script/candidate-hone.md`, `shots.md` |
| @riko (Codex, Sol high) | script candidate B, then flock-stage screen capture + assembly tooling | `script/candidate-riko.md`, `tools/` , `captures/` |
| Antigravity peer | outside judge for script and final cut (did not write either) | `review/` |

## Finished means
- One minute, vertical 9:16, 1080x1920
- Moving from frame one; hook spoken in 2 seconds
- Every fact traces to a source
- Real Flock Stage footage of this swarm
- No subtitles
- An outside judge accepts it, and catches a planted mistake

## Acceptance check (executable where possible)
- `ffprobe out/final.mp4`: 1080x1920, 30 fps, 55-62 s, H.264 + AAC 48 kHz, loudness near -14 LUFS.
- Every factual sentence in the narration maps to a fact in this file.
- Opening frame has motion from 0.0 s; the hook is spoken within 2 s; no logo/title card in 0-3 s.
- At least 3 shots are real flock-stage captures of `swarmfilm`.
- No subtitles anywhere in the delivery. Narration Whisper-verified against the script.
- An outside judge (did not author) watches the exact file and returns ACCEPT, with one counterfactual
  probe (e.g. a deliberately wrong number in an on-screen graphic, or a mismatched shot, inserted in a copy must be caught).
- Founder approves one keyframe + one moving clip (style canary) BEFORE the full batch is generated.

## After the film
Founder: then execute Antigravity queue items 2-23 one by one (runtime/takeover/antigravity-queue-2026-12-04.md).

## Review and result
Delivered 2026-12-04: out/final.mp4 (sha256 db6950b5...), judge ACCEPT #8841 (10/10/10), planted 87% caught #8710. Web copy out/final-web.mp4 sent to founder on Telegram.
