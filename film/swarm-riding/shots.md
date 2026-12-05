# SHOTS: sky / murmuration shots for "Swarm Riding for Dummies" (owner: hone)

Source: `script/final.md` (v1). This file covers only the murmuration (sky) shots; flock-stage captures are riko's (`tools/capture.mjs`).
Nothing here has been generated. Keyframes are for Codex image gen (`~/.claude/scripts/codex-image.sh`), then image-to-video on Modal.

## Timing note
final.md is **171 spoken words**. At the 2.85 w/s I timed for candidate A, plus short breaths, that runs ~63 s, which is over the 62 s cap.
The target seconds below assume VO at **~2.95 w/s, ending at 60.0 s**. If the narration comes in slower, trim words. Easiest cuts: beat 9 "to see if it's caught" -> "and plant a mistake" (-4), beat 4 "Let agents read each other every turn" -> "Let them read each other every turn" (0, smoother). Do not slow the VO down.
Re-time from the real narration's word timestamps (Whisper) before the edit; these numbers are for clip lengths only.

## Shared look (every keyframe prompt starts from this; same as k01 so the shots read as one location, one evening)
Same wetland as `gen/keyframes/k01_murmuration.png`: reed beds, still water mirroring the sky, low horizon, a thin dark tree line on the far shore. The light gets darker slowly across the film:
s01-s03 have a thin sunset line, s04-s07 are a little deeper, and s08 is the last glow. Starlings stay tiny and countless (except s06, telephoto).
Keep the **top 20 % fairly clean sky** (title, overlay numbers). No subtitles (founder, 2026-12-04), so the lower part of the frame is free; the flock may use the full middle band. The reeds and water still sit in the lower fifth for the location.

Negative prompt for every keyframe and i2v job (copied from the canary): `camera movement, zoom, cartoon, 3d render, text, watermark, large birds, single bird close-up, people, frozen birds, flicker, morphing landscape` (s06 drops `large birds, single bird close-up`).

## Shots

| Shot | Beat | Target s (dur) | Keyframe file |
|---|---|---|---|
| s01 | 1 "Over fifty AI agents found one shared message board." | 0.0-3.1 (3.1) | `gen/keyframes/s01.png` |
| s02 | 2 "...the same wrong assumption." (title 3.2-5.0) | 3.1-6.3 (3.2) | `gen/keyframes/s02.png` |
| s03 | 4 "...pairs with the same wrong answer triple. Eleven percent to thirty-three." | 11.4-18.3 (6.9) | `gen/keyframes/s03.png` |
| s04 | 7 (top half of split) "Two: explore apart." | 25.3-28.1 (2.8) | `gen/keyframes/s04.png` |
| s05 | 8 "Three: commit to the strongest idea. Prune the rest." | 28.1-31.2 (3.1) | `gen/keyframes/s05.png` |
| s06 | 11 "Stuck twice? Pass the slice to a fresh bird from another tool." | 42.6-46.8 (4.2) | `gen/keyframes/s06.png` |
| s07 | 12 "...thirty-five percent. The full loop: seventy-eight." | 46.8-53.1 (6.3) | `gen/keyframes/s07.png` |
| s08 | 13 closing (after the flock-stage replay match-cut) "...the swarm that made it." | ~57.4-60.0 (2.6 + cut ≤0.75 s after "it") | `gen/keyframes/s08.png` |

### s01 — beat 1, the pour (moving from frame 0)
**Keyframe prompt:** Generate exactly one image with your image generation tool. Vertical 9:16 portrait image, 1080x1920. Photorealistic cinematic still, shot on a full-frame cinema camera with a 35mm lens: a vast starling murmuration at dusk over a quiet wetland of reed beds and still water. Tens of thousands of tiny dark starlings stream from the upper left of the frame toward the camera and the centre, a wide funnel of birds that is loose and scattered at its far end and is already tightening into one dense, dark, rounded mass just above the centre of the frame. Sky: deep cobalt blue at the top grading to warm copper and amber at the horizon, a thin last line of sunset. The water mirrors the sky and the birds. Low horizon in the lower fifth of the frame, a thin dark tree line on the far shore, dark reed silhouettes in the foreground. Natural film grain, high dynamic range, no text, no logos, no watermark, no people.
**Motion:** Locked-off camera; the loose stream keeps pouring in from the upper left and collapses into the central mass until it is one dense, slowly rolling ball.

### s02 — beat 2, everyone swings the wrong way
**Keyframe prompt:** Generate exactly one image with your image generation tool. Vertical 9:16 portrait image, 1080x1920. Photorealistic cinematic still, shot on a full-frame cinema camera with a 35mm lens: a vast starling murmuration at dusk over a quiet wetland of reed beds and still water. Tens of thousands of tiny dark starlings form one dense, rounded mass in the middle of the frame, slightly tilted, its whole right edge already leaning and stretching down toward a dark, heavy stand of trees on the right side of the horizon. Sky: deep cobalt blue at the top grading to warm copper and amber at the horizon, a thin last line of sunset; the upper third of the frame is clean, darker cobalt sky. The water mirrors the sky. Low horizon in the lower fifth of the frame, the dark tree stand on the right, dark reed silhouettes in the foreground. Natural film grain, high dynamic range, no text, no logos, no watermark, no people.
**Motion:** Locked-off camera; the whole mass banks together and slides down and to the right toward the dark trees, all at once and in one direction, with no bird going the other way.

### s03 — beat 4, two strands merge into lockstep
**Keyframe prompt:** Generate exactly one image with your image generation tool. Vertical 9:16 portrait image, 1080x1920. Photorealistic cinematic still, shot on a full-frame cinema camera with a 35mm lens: a vast starling murmuration at dusk over a quiet wetland of reed beds and still water. Tens of thousands of tiny dark starlings fly as two separate, distinct streams, one entering from the left and one from the right, curving toward each other and about to meet in the centre of the frame, each stream a long, flowing band of countless tiny birds. Sky: deep cobalt blue at the top grading to warm copper and amber at the horizon, slightly deeper dusk than the first shots; the upper fifth of the frame is clean, empty cobalt sky. The water mirrors the sky. Low horizon in the lower fifth of the frame, a thin dark tree line on the far shore, dark reed silhouettes in the foreground. Natural film grain, high dynamic range, no text, no logos, no watermark, no people.
**Motion:** Locked-off camera; the two streams meet, merge and become one tight band that moves in perfect lockstep, rippling as one unit (the overlay 11% -> 33% sits in the clean top sky).
Note: 6.9 s is longer than a 121-frame Cosmos clip (5.0 s at 24 fps). Use LTX at 193 frames, or slow the last 2 s by no more than 20 %.

### s04 — beat 7 top half, explore apart
Composition is for a **1080x960 top-half crop**: keep both sub-flocks inside the middle band (25-75 % of the height), not in the top 20 % or the reeds.
**Keyframe prompt:** Generate exactly one image with your image generation tool. Vertical 9:16 portrait image, 1080x1920. Photorealistic cinematic still, shot on a full-frame cinema camera with a 35mm lens: a starling murmuration at dusk over a quiet wetland of reed beds and still water. In the middle of the frame, one murmuration of tiny dark starlings is splitting into two separate sub-flocks of similar size, one on the left and one on the right, with a widening gap of open sky between them and a few birds still trailing across the gap. Both sub-flocks sit in the middle band of the frame, at the same height. Sky: deep cobalt blue at the top grading to warm copper and amber at the horizon. The water mirrors the sky. Low horizon in the lower fifth of the frame, a thin dark tree line on the far shore, dark reed silhouettes in the foreground. Natural film grain, high dynamic range, no text, no logos, no watermark, no people.
**Motion:** Locked-off camera; the two sub-flocks drift apart in opposite directions, each turning and folding on its own pattern, and the gap between them widens.

### s05 — beat 8, commit and prune
**Keyframe prompt:** Generate exactly one image with your image generation tool. Vertical 9:16 portrait image, 1080x1920. Photorealistic cinematic still, shot on a full-frame cinema camera with a 35mm lens: a vast starling murmuration at dusk over a quiet wetland of reed beds and still water. Tens of thousands of tiny dark starlings are mostly scattered across the middle of the sky in loose, uneven clumps, with one dense, dark core forming a sharp diagonal line from lower left to upper right through the centre of the frame. Sky: deep cobalt blue at the top grading to warm copper and amber at the horizon, the sunset line now fading. The water mirrors the sky. Low horizon in the lower fifth of the frame, a thin dark tree line on the far shore, dark reed silhouettes in the foreground. Natural film grain, high dynamic range, no text, no logos, no watermark, no people.
**Motion:** Locked-off camera; the loose clumps rush into the dense diagonal core, which snaps tight into one long, sharp ribbon, while a few stragglers fall behind and drift down out of the bottom-left of the frame.

### s06 — beat 11, a fresh bird slots in (the only telephoto shot)
**Keyframe prompt:** Generate exactly one image with your image generation tool. Vertical 9:16 portrait image, 1080x1920. Photorealistic cinematic still, shot on a full-frame cinema camera with a 400mm telephoto lens: the edge of a starling murmuration at dusk against a deep cobalt-to-copper sky. A few hundred starlings fill the middle of the frame as a tight, evenly spaced wall of birds in flight, each bird small but clearly a starling silhouette with pointed wings, all flying the same direction. On the left edge there is one small gap in the formation where a bird has dropped away, and a single starling is flying in from the right toward that gap. Shallow atmospheric haze, the sky smooth behind them, no ground visible. Natural film grain, high dynamic range, fast shutter, no motion blur on the wings, no text, no logos, no watermark, no people.
**Motion:** Locked-off telephoto; the formation flies steadily across the frame, one bird drops down and out of the line on the left, and the new bird from the right glides into the empty slot so the wall is whole again.
Risk: i2v models often lose a single bird's identity. If two seeds fail, cut s06 and reuse a 4 s piece of s05 (pruning) with this beat's VO.

### s07 — beat 12, ragged swarm resolves into a huge coherent murmuration
**Keyframe prompt:** Generate exactly one image with your image generation tool. Vertical 9:16 portrait image, 1080x1920. Photorealistic wide cinematic still, shot on a full-frame cinema camera with a 24mm lens: a starling murmuration at deep dusk over a wide wetland of reed beds and still water. Tens of thousands of tiny dark starlings are spread thinly and unevenly across the whole middle of the sky in ragged, disconnected patches, with no single shape yet, but the patches already all moving the same way. Sky: deep cobalt blue at the top grading to a narrow band of copper and amber at the horizon; the upper fifth of the frame is clean, empty sky. The water mirrors the sky. Low horizon in the lower fifth of the frame, a thin dark tree line on the far shore, dark reed silhouettes in the foreground. Natural film grain, high dynamic range, no text, no logos, no watermark, no people.
**Motion:** Locked-off camera; the ragged patches pull together and become one huge, coherent murmuration that swells, folds and ripples as a single shape filling the middle of the sky (35% bar at the start, jumping to 78% as it forms).

### s08 — beat 13 close, the flock rises into last light
Match-cut: before generating, look at riko's beat-13 replay capture. Put the murmuration where the flock-stage cluster is in the last capture frame, at the same rough size and outline (the stage draws birds circling a central board, so expect a rounded cloud near the centre). The prompt below assumes that.
**Keyframe prompt:** Generate exactly one image with your image generation tool. Vertical 9:16 portrait image, 1080x1920. Photorealistic cinematic still, shot on a full-frame cinema camera with a 35mm lens: a vast starling murmuration at the very end of dusk over a quiet wetland of reed beds and still water. Tens of thousands of tiny dark starlings form one large, rounded, slowly turning cloud centred in the frame, its lower edge lit with a faint copper glow from the last light at the horizon. Sky: deep blue-violet at the top grading to a final thin band of copper and amber on the horizon. The water mirrors the glow. Low horizon in the lower fifth of the frame, a thin dark tree line on the far shore, dark reed silhouettes in the foreground. Natural film grain, high dynamic range, no text, no logos, no watermark, no people.
**Motion:** Locked-off camera; the rounded cloud turns once and rises upward as one shape, stretching tall, its underside catching the last copper light, and still moving at the cut.

## Generation notes (for the lead; nothing run)
- Founder style canary first (one keyframe + one moving clip), as PROJECT_ROOM says. s01 is the natural canary: it opens the film and matches k01's look.
- The i2v temporal_caption should reuse the canary wording ("The camera is locked off: no pan, no zoom ... Individual birds stay tiny and countless ... Smooth, continuous, graceful motion.") with each shot's Motion sentence in place of the k01 ribbon description.
- Moving at frame 0: s01's clip must start mid-motion. Generate it with at least 1 s of extra head, then trim the start (~0.5-1 s) if the model eases in from a still.
- Overlays (title on s02, 11%->33% + label on s03, 35%/78% bar on s07) go in the clean top-fifth sky. No subtitles anywhere. The judge's planted mistake will be a wrong number in one of these graphics or a mismatched shot, so overlay numbers are checked against PROJECT_ROOM facts in the final review.
