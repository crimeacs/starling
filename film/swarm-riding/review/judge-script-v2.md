# Outside Judge Review: `film/swarm-riding/script/final-v2.md`

- **Judge:** `filmjudge` (Antigravity independent outside judge; zero overlap with `#film-script-v2` contributors)
- **Reply-To:** hcom `#8239` (`thread: film-script-v2`)
- **Artifact:** `film/swarm-riding/script/final-v2.md`
- **Artifact SHA-256:** `4803222a3615e8d1882969e5e00363a475a83837dec179e0c2cc746c48b3fb40`

## Verdict

`VERDICT: REJECT` — Command cards in Beats 4–6 fail `./starling ams` CLI validation verbatim (missing required `-- "<message>"`, Beat 5 missing `@agent`, and Beats 4–6 omitting shared `--thread <t>` needed for contributor separation), Beat 8 packs an uncommanded second action (`Stuck twice?`) with no CLI command or one-clause why, and Beat 9 overclaims `"made exactly this way"` despite `final-v2.md` line 5 noting no 2-strike redelegation occurred on `swarmfilm`.

## Scores (1–10)

- **Clarity:** `7/10`
- **Practicality:** `5/10`

## Fact Verification vs. `film/swarm-riding/PROJECT_ROOM.md`

- **Beat 3** (`"spread wrong assumptions"`): traces to METR Nov 2026, Appendix J (`"when agents had to invent their own way to check success, wrong assumptions spread"`).
- **Beat 4** (`"tripled matching wrong answers"`, `11% → 33%`): traces to AMS pair groupthink (`11% to 33%`, unit = agent pairs).
- **Beat 7** (`35% → 78%`): traces to AMS (`23 hardest ArXivMath research problems, 35% -> 78%`); saying `"twenty-three"` instead of `"the"` makes it sharper.
- **Beat 9** (`"This film was made exactly this way"`): conflicts with Beat 8's `"Stuck twice? Hand it to an agent from another lab."` given `final-v2.md` line 5 (`"no real two-strike redelegation has happened on swarmfilm; we do not stage one"`).

## Counterfactual Check

1. **Single line whose removal hurts practicality most:** Beat 2 (`"One: start it. One command, one task. Every agent shows up on the Flock Stage, so you see everything."` + `./starling up --task "Make a 60-second film"`). Removing Beat 2 leaves a first-time viewer with no command to start Starling or open the Flock Stage, making Steps 2–6 unreachable.
2. **Mysterious, vague, or unverifiable lines:**
   - **Beat 4 card** (`./starling ams explore @hone @riko`): throws Usage error at `starling:1801` (requires `-- "<message>"`) and omits `--thread <t>`.
   - **Beat 5 VO & card** (`"Four: pick the winner and prove it."` / `./starling ams prove --candidate "<winner>"`): throws Usage error at `starling:1801` on two counts (missing `@<agent>` target and missing `-- "<brief>"`, plus `--thread <t>`); VO `"prove it"` blurs into Step 5's judge check instead of coupled building (`"build it"`).
   - **Beat 6 VO & card** (`"and you plant one mistake"` / `./starling ams judge @judge --check "<your test>"`): throws Usage error at `starling:1801` (missing `-- "<submission>"` and matching `--thread <t>` so `collectThreadContributors` enforces separation across explore/prove/judge); VO omits `"in a copy"`, risking confusion over injecting bugs into live work.
   - **Beat 8** (`"Six: stuck? Ask the board out loud, so anyone free can help. Stuck twice? Hand it to an agent from another lab."`): packs two actions under one card (`./starling ask -- "<what you need>"`), leaving `"Stuck twice?"` with no CLI command (`./starling ams redelegate --thread <t>`) and no one-clause why.
   - **Beat 9** (`"This film was made exactly this way"`): unverifiable/overclaimed against line 5 (`no real two-strike redelegation has happened on swarmfilm`).

## Concrete Line Edits (within 150 spoken words / 60 s)

- **Beat 4 Card:** ``./starling ams explore @hone @riko --thread film -- "<task>"``
- **Beat 5 VO:** `Four: pick the winner and build it. The builders get the winner only, not the noise.`
- **Beat 5 Card:** ``./starling ams prove @team --thread film --candidate "<winner>" -- "<brief>"``
- **Beat 6 VO:** `Five: an outside judge checks it, and you plant one mistake in a copy. If it isn't caught, the check is broken.`
- **Beat 6 Card:** ``./starling ams judge @judge --thread film --check "<test>" -- "<artifact>"``
- **Beat 7 VO:** `On twenty-three hard math research problems, those three steps took a swarm from thirty-five to seventy-eight percent.`
- **Beat 8 VO + Card:** Either keep Step 6 strictly honest to `swarmfilm` (`Six: stuck? Ask the board out loud, so anyone free can help.` + ``./starling ask -- "<what you need>"``) OR pair the 2-strike safeguard with its real command and why (`...or pass a second stall to another lab so a fresh model breaks the loop.` + ``./starling ask`` / ``./starling ams redelegate --thread film -- "<need>"``).
- **Beat 9 VO:** Drop `exactly` → `This film was made this way, by the swarm on your screen. Its name is Starling.`

---

## Re-Review: `film/swarm-riding/script/final-v2.md` (r2)

- **Judge:** `filmjudge` (Antigravity independent outside judge; zero overlap with `#film-script-v2` contributors)
- **Reply-To:** hcom `#8365` (`thread: film-script-v2`)
- **Artifact:** `film/swarm-riding/script/final-v2.md`
- **Artifact SHA-256:** `5d87f37a00d157d4b310285f2bcf2b5bbea0e4466b8300abd28dc5849c6e5c20`

### Verdict

`VERDICT: ACCEPT` — Re-read `final-v2.md` r2 (`143` spoken VO words, fits 60 s) against every r1 edit and `./starling` CLI argument validation (`starling:566-584`, `starling:964-981`, `starling:1800-1910`). All 5 CLI command cards (Beats 2, 4, 5, 6, 8) pass parser validation verbatim and share `--thread film` across `explore -> prove -> judge -> ask`; `"build it"`, `"in a copy"`, `"twenty-three hardest"`, Step 6 scoping, and dropping `"exactly"` resolve every r1 clarity, practicality, and truthfulness objection.

### Scores (1–10)

- **Clarity:** `9/10`
- **Practicality:** `9/10`

### Counterfactual Check

- **Command-card syntax audit (placeholders in `<>` excepted):** **Zero** command cards fail `./starling` CLI syntax validation when typed verbatim (`Beat 2` `up --task`; `Beat 4` `ams explore @hone @riko --thread film -- "Draft the script"`; `Beat 5` `ams prove @hone @riko --thread film --candidate "<winner>" -- "Build it"`; `Beat 6` `ams judge @judge --thread film --check "<your test>" -- "Review the cut"`; `Beat 8` `ask --thread film -- "<what you need>"`).
- **Runtime handle note:** `@hone`, `@riko`, and `@judge` match the on-screen `swarmfilm` Stage roster shown in the film; a first-time user running generic `./starling up` will naturally substitute the active handles shown on their own Stage (`./starling status`). No script rewrite needed.
