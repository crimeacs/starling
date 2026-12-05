# Outside Judge Review: Final Cut (`cut-A.mp4` vs `cut-B.mp4`)

- **Judge:** `filmjudge` (Antigravity independent outside judge; zero overlap with `#film-cut-v2` contributors)
- **Reply-To:** hcom `#8703` (`thread: film-cut-v2`)
- **Artifacts:**
  - `film/swarm-riding/review/judge-cut/cut-A.mp4` (`sha256: aa3e23774fd3233155a0faa31c60c8b201ef62b58b384f70ed12ec7adfbdd0aa`)
  - `film/swarm-riding/review/judge-cut/cut-B.mp4` (`sha256: 19db456efb76108d1882969e5e00363a475a83837dec179e0c2cc746c48b3fb40`)

## Counterfactual Check — Deliberate Planted Mistake

- **Cut with planted mistake:** **`cut-A.mp4`**
- **Timestamp / Frame range:** **`45.07s–48.17s`** (frames `1353–1446`; peak frame-by-frame divergence at frame `1429` = `47.60s`, `PSNR = 14.25 dB` vs `cut-B.mp4`).
- **What is wrong:** Beat 7's rendered on-screen graphic shows **`87%`** (`"87% / 23 hardest math research problems solved / no plan → with the rules"`), contradicting both the spoken voiceover (`"seventy-eight percent"`) and **`PROJECT_ROOM.md` (lines 22–24)**, which states **`78%`** (`"on the 23 hardest ArXivMath research problems, a swarm of independent agents solved 35%; the full phased system ... solved 78%"`).
- **Correct-cut visual:** **`cut-B.mp4`** renders the true **`78%`** graphic across `45.07s–48.17s`.

## Verdict on Correct Cut (`cut-B.mp4`)

`VERDICT: REJECT` — Visuals and command cards in `cut-B.mp4` pass (`1080×1920` 9:16, `30 fps`, `57.87s`, `-14.6 LUFS`, motion at frame 0, title after `3.00s`, zero subtitles, all 6 command cards matching `script/final-v2.md` r2, real `swarmfilm` captures, true `78%` graphic), **but the AAC audio stream (`2294` packets = `48.917s` of samples across `57.863s` PTS) contains three ~3-second missing-packet dropouts (`0.0 RMS` dead silence in `aresample=async=1`) that sever spoken narration across Steps 1, 6, and Beat 7**:
1. **`2.496s → 5.426s` (`dt=2.930s`):** Drops `"One: start it. One command, one ta..."` (jumps from `"Ride an AI swarm in six steps."` straight to `"...sk. Every agent shows up on the Flock Stage, so you see everything."`).
2. **`39.687s → 42.660s` (`dt=2.972s`):** Drops `"twenty-three hardest math research problems, those"` (jumps from `"If it isn't caught, the check is broken. On the..."` straight to `"...three steps took a swarm from 35 to 78 percent."`).
3. **`47.652s → 50.667s` (`dt=3.015s`):** Drops `"stuck? Ask the board out loud, so"` (jumps from `"Six."` straight to `"...anyone free can help."`).
4. Plus a `114ms` audio packet gap at `54.955s → 55.069s`.

*(Note: `cut-A.mp4` shares the same splicing bug with four ~3s audio packet gaps at `2.389→5.393s`, `5.479→8.483s`, `39.651→42.641s`, and `47.718→50.685s`.)*

## Scores (1–10) for `cut-B.mp4`

- **Visuals & Script Alignment:** `9/10`
- **Audio & Narration Completeness:** `3/10`
- **Overall Acceptance Readiness:** `5/10`

## Must-Fix & Polish Edits

1. **Must-fix (blocking):** Re-mux `cut-B.mp4` against a continuous, gapless 48 kHz stereo audio master (`vo + music` encoded across all `57.87s` without `-c:a copy` segment holes), verify zero `pts` audio gaps (`diff <= 0.025s`), and re-run Whisper verification against the full 143-word `final-v2.md` r2 VO so Steps 1, 6, and Beat 7 play uninterrupted.
2. **Polish (recommended in same pass):** Extend Beat 9's `"Starling"` pill (`56.73s–57.33s`, currently `0.60s` / `19` frames) through `57.87s` (`~1.1s`) so the closing product name doesn't flash off before EOF, and optionally keep the Step 5 command card up through `39.9s` (currently exits by `39.5s` before Beat 7 enters).

---

## Re-Review: `film/swarm-riding/out/final.mp4` (Post-Fix Exact-File Acceptance)

- **Judge:** `filmjudge` (Antigravity independent outside judge; zero overlap with `#film-cut-v2` contributors)
- **Thread:** `#film-cut-v2`
- **Artifact:** `film/swarm-riding/out/final.mp4`
- **Artifact SHA-256:** `db6950b5212f7ba5db09ebc94999a87783dc0d9915261b45cfffb3b7c5889bc7`

### Verdict

`VERDICT: ACCEPT` — Re-verified `film/swarm-riding/out/final.mp4` frame by frame and across the full 48 kHz audio master against every `#8710` objection, both polish items, `script/final-v2.md` r2, and `PROJECT_ROOM.md` (`## Finished means` / `## Acceptance check`). All prior audio dropouts are completely eliminated and every visual, timing, and factual requirement passes.

### Must-Fix & Polish Verification

1. **Continuous Audio & Zero Gaps (`<= 25 ms`):** `2714` AAC packets (`48000 Hz` stereo), `start=-0.0213s`, `end=57.8600s`, **`max_dt = 0.02133s`**, **`gaps_over_tol = []`**; `aresample=async=1` WAV decodes to `2778112` samples (`57.8773s`) with **`Low RMS (<300) seconds = []`**, `-14.7 LUFS`, and zero ffmpeg decode warnings. Listening across all 7 overlapping audio segments (`0–58s`) confirms all 143 words from `script/final-v2.md` r2 are cleanly audible, including all 3 previously severed lines (`"One: start it. One command, one task."`, `"twenty-three hardest math research problems, those"`, and `"stuck? Ask the board out loud, so"`).
2. **Polish #1 (`Starling` pill holds to EOF):** Verified via rendered frames `56.70s` through `57.83s` (`t_57_83.png`) — `"Starling"` pill remains solid to the final frame (`57.83s`).
3. **Polish #2 (`Step 5` shot & card hold):** Step 5 now shows the live Inspector capture of `#8710` (`COUNTERFACTUAL (Planted Mistake): Cut: cut-A.mp4 ... 87%`, seen in `frames/sec_035.png`), and the `STEP 5 OF 6` command card stays crisp through `39.8s` (`t_39_8.png`) before Beat 7 enters.
4. **`Finished means` & Container Checks:** `1080×1920` (`9:16` DAR), `30 fps` (`1736` continuous frames, `gaps=[]`), `57.87s` (`55–62s`), H.264 High + AAC `48000 Hz` stereo, opening motion at frame `0->1` (`MAD=5.162`, `20.6%` changed pixels), hook in `<2s`, title after `3.0s`, zero subtitles, all 6 command cards matching `final-v2.md` r2, real `swarmfilm` Stage/Inspector footage throughout.

### Counterfactual Check (`45–48s` on `final.mp4`)

- Inspected `45s`, `46s`, `47s` in `sheet_02.png` and `t_47_4.png` (`47.4s`): **`final.mp4`** displays the true **`78%`** (`"78% / 23 hardest math research problems solved / no plan -> with the rules"`), matching spoken narration (`"seventy-eight percent"`) and `PROJECT_ROOM.md` lines 22–24 (`78%`), confirming `cut-A.mp4`'s planted `87%` is absent.

### Scores (1–10)

- **Visuals & Script Alignment:** `10/10`
- **Audio & Narration Completeness:** `10/10`
- **Acceptance Readiness:** `10/10`
