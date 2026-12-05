# v2 candidate (hone): "Swarm Riding for Dummies", a practical guide

Written alone. I did not read riko's v2 draft.
Commands are copied from the real CLI usage in `starling` (source lines 1637-1643, 1949) and its `--help`:
`up --task`, `ams explore @a @b --thread`, `ams prove --candidate`, `ams judge @judge --check`, `ask`, `ams redelegate`.

**Thesis.** A seven-step recipe. Every step is one spoken verb, and the matching on-screen command card carries the exact syntax. The picture is the real Flock Stage of this swarm doing that step. The VO never reads a command aloud.
The why is one clause, backed by a verified number in only two places: explore apart (11% -> 33%) and explore + prove + judge (35% -> 78%).
The sky is connective picture: it opens the film, then returns three times and at the close.

**Length:** 148 spoken words, [WHERE] counted as one. About 58-60 s at 2.5 words/s.
That's slower than v1 on purpose: each card needs about 1.5 s to be read.
**Cards:** short monospace text in the top fifth, on a dark pill. They're graphics, not subtitles: they never repeat the VO word for word.

## Beats

| # | Time (s) | VO (exact) | On-screen command card | Capture needed (swarmfilm, exact view/state) | Sky shot |
|---|---|---|---|---|---|
| 1 | 0.0-2.4 | Ride an AI swarm in seven steps. | none (title SWARM RIDING FOR DUMMIES fades in 2.6-4.4 over beat 2) | none | **s01** pour/fold, moving at frame 0 |
| 2 | 2.4-9.6 | One: start it, one command, one task. Every agent appears on the Flock Stage, so you see everything. | `./starling up --task "Make a 60-second film"` then `127.0.0.1:4399` | **C1 stage-up**: the stage with the swarmfilm flock appearing. Birds fade or fly in, then the top legend (Antigravity · Codex · Claude) and the goal pill. If a true "arrival" can't be recorded, use Replay 01/18 of swarmfilm, where the first birds join | none |
| 3 | 9.6-16.2 | Two: write the goal, and what finished means. Agents that invent their own test spread wrong assumptions. | `PROJECT_ROOM.md` → `## Goal` · `## Finished means` | **C2 goal**: click the goal pill, the popover opens, and a slow hold on the six "Finished means" lines (One minute… / Moving from frame one… / … / An outside judge accepts it, and catches a planted mistake) | none |
| 4 | 16.2-22.6 | Three: explore apart. Two agents draft alone, no peeking. Copying each turn tripled matching wrong answers. | `./starling ams explore @hone @riko --thread film-script` · graphic `11% → 33%` | **C3 explore**: two drafting birds (hone = Claude Code, riko = Codex) with separate cards (Script / candidate) and no line between them. Ideally the inspector Activity tab shows two separate "ams explore" dispatches on #film-script-v2 | **s04** two sub-flocks peel apart (top half, split screen) |
| 5 | 22.6-28.8 | Four: pick the winner and prove it. The builders get the winner only, not the noise. | `./starling ams prove @hone @riko --candidate "script/final.md"` | **C4 prove**: inspector on the "[phase: prove] … Committed Candidate: script/final.md" message (#film-build), expanded so the "Committed Candidate" line is readable | **s05** scattered clumps snap into one ribbon (0.0-1.5 s of the beat, before the capture) |
| 6 | 28.8-36.0 | Five: an outside judge checks it, and you plant one mistake. If it isn't caught, the check is broken. | `./starling ams judge @filmjudge --check "<your test>"` · `+ one planted mistake` | **C5 judge**: inspector on the Antigravity judge (filmjudge), scrolling to its verdict: "COUNTERFACTUAL: …" with the planted wrong number/shot caught, then ACCEPT. Must be the real message, with motion (scroll or expand), not a still | none |
| 7 | 36.0-42.4 | On the hardest math research problems, those three steps took a swarm from thirty-five to seventy-eight percent. | graphic `35% → 78%` (land 78 on "seventy-eight") | none | **s07** ragged flock resolves into one huge murmuration |
| 8 | 42.4-46.8 | Six: stuck? Ask the board, out loud, so anyone free can help. | `./starling ask -- "Need help with beat 6"` | **C6 ask**: a real `ask` on swarmfilm appearing on the board (peek card or new message pops on a bird), then a reply from another bird. The existing c10 (Codex "I need help with beat 6…") works if it shows the reply arriving | none |
| 9 | 46.8-51.0 | Seven: failed twice? Redelegate to an agent from another lab. | `./starling ams redelegate --thread <slice>` | **C7 redelegate**: a slice card moves from one harness's bird to a bird of a different harness (e.g. Codex → Claude Code). Only if it really happened on swarmfilm; otherwise see the fallback note below | **s06** one bird drops out, a fresh one slots in (first 1.5 s) |
| 10 | 51.0-58.5 | This film was made this way, by the swarm on your screen. Get Starling at [WHERE]. | `[WHERE]` (lead fills in the real link) | **C8 replay**: Flock Stage Replay of swarmfilm scrubbing 01/18 → 18/18 fast, birds moving, the progress % climbing; then match-cut to the sky | **s08** flock rises into last light (last 2-3 s, cut ≤0.75 s after the last word) |

Word count (script-checked, splitting on spaces): 7 + 18 + 17 + 16 + 16 + 19 + 17 + 12 + 10 + 16 = **148**, with [WHERE] counted as one word. A real link of 2-3 spoken words lands at 149-150, at the 150 cap (if longer, use the fallback line below).

## Why each fact is allowed
- Beat 3: METR Nov 2026, App. J: "when agents had to invent their own way to check success, wrong assumptions spread." Used as the reason for step two.
- Beat 4: AMS: same-wrong-answer agent pairs went from 11% to 33% when agents read a peer's work every turn. "Tripled matching wrong answers" is that number, used as the reason for step three.
- Beat 7: AMS, 23 hardest ArXivMath problems: independent swarm 35%, phased system 78%. The phased system is exactly explore apart + coupled build + independent judge, i.e. steps three to five, so "those three steps" is accurate.
- Not used: "open-source", the referee line, 52.5 -> 27.5, METR 50+ agents. Beat 6 makes no numeric claim.
- **[WHERE] is a blocker**: I found no public repo or URL in the Starling folder (no git remote, nothing in START_HERE). The lead must supply a real place; I won't invent one. If none exists yet, change the last sentence to "Starling is the tool on your screen." (8 words).

## Devil's advocacy (against my first idea)
- **My first idea**: speak each command aloud, "dot-slash starling ams explore at hone at riko". **Rejected**: it's unlistenable, no one remembers spoken syntax, and it burns about 6 words per step. Instead the VO says the one verb that is also the card's keyword (start / goal / explore / prove / judge / ask / redelegate), and the card carries the exact syntax. A viewer can pause on any card and type it.
- **Second challenge**: are seven steps in 60 s too dense to "be able to do it"? Partly yes. Mitigations: each step is ≤19 words with one verb, the numbering is spoken, and the cards give a pause-and-copy point. **Option for the lead**: hold a 1.5 s cheat-sheet card (all seven commands) over the s08 sky under the last sentence. It's the most practical thing in the film, but it's close to an end card.
- **Third challenge**: step 7 (redelegate) may not have actually happened on swarmfilm. If no real capture exists, either run a genuine 2-strike redelegation on a small real slice, or merge it into step six: "Six: stuck? Ask the board. Stuck twice? Hand it to another lab's agent." (–4 words) over the ask capture. Don't stage it.
- **Hooks I rejected**: "Here's how to run fifty AI agents without them all going wrong together" (a scare, not a promise, and we show four agents, not fifty). "What is an AI swarm?" (a definition, not a promise).

## Fallback alternative (distinct)
**"How this film got made", a past-tense case study.** Same seven steps, but narrated as what we did, in order, with real timestamps:
"At 4 pm we typed one command. Then we wrote what finished means…"
It's more concrete and more provably true, but it's less of a "you can do this" recipe. The viewer has to translate "we" into "you".

## Captures riko would need (captures/v3/, 1080x1920, swarmfilm, post-fix labels)
1. **C1 stage-up**: the flock appearing after `./starling up`, ending on the top legend + goal pill. Fallback: Replay 01/18.
2. **C2 goal**: the goal pill clicked → popover → slow hold on the six Finished-means lines.
3. **C3 explore**: hone and riko birds drafting apart; inspector Activity showing two separate explore dispatches on #film-script-v2.
4. **C4 prove**: inspector expanded on the "[phase: prove] … Committed Candidate: script/final.md" message.
5. **C5 judge**: filmjudge inspector scrolling to the real COUNTERFACTUAL line catching the planted mistake, then ACCEPT. Blocked until the judge has run on the planted copy.
6. **C6 ask**: a real `ask` appearing on the board and a reply from another bird (c10 can be reused if it includes the reply).
7. **C7 redelegate**: a slice moving to a bird of another harness. Only if real; otherwise drop and merge into C6.
8. **C8 replay**: swarmfilm Replay scrubbing 01/18 → 18/18 with birds moving (about 4 s), ending on the frame used for the s08 match-cut.

All captures: no UI changes. Keep the top fifth free for the command cards. Each needs ≥6 s of usable motion so nothing gets slowed more than 1.1x.

CANDIDATE: A seven-step recipe: each step is one spoken verb, the exact Starling command on a card, the real swarmfilm Flock Stage doing it, and a one-clause why (two verified numbers), closing on "this film was made this way" over the replay.
