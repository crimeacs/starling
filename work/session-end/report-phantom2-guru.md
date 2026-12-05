# Phantom cards, round 2 (@guru), reply to #9337

## 1. Uncapped boards: every non-done card the replay builds, before the 10-card cap

The boards were built with the bridge's own `distillBoardCards` on the live journal window, with the cap set to 500.
- **Before this round** (`/private/tmp/claude-503/s/082870633354/scratchpad/h/sf-uncapped.json`): swarmfilm had 17 non-done cards and mmof had 10. Their classes are listed below.
- **After this round:** `work/session-end/evidence/phantom2-uncapped-{swarmfilm,mmof}.json`.

### swarmfilm: 17 non-done before, 15 after

| Card | Class | Status after |
|---|---|---|
| work "Live Bridge" (row "Fix Starling: lead identity…", artifact `starling, bridge/live-starling-server.mjs`) | **Class 5a, false parent.** Explore request #8083 mentions `./starling up …`, a CLI command that the path extractor reads as the artifact `starling`. #8083 landed on this row, and candidate #8139 followed it as a reply. The title is correct: it comes from the row's artifact. | Fixed. The row is plain unverified Review again (State "done", no #event). |
| post-7868 and post-7850, narration v3/v2 judge requests | **Class 5b, numbered verdict.** The verdicts are written `(4) VERDICT: ACCEPT — …` (#7862, #7881). The parser did not strip a `(4)` list marker, so neither counted. | Fixed: each is closed by its own ACCEPT, then merged into the citing Work row. |
| post-8080, explore request with candidates #8128/#8139 | **Class 5c, open round.** The explore candidate never retired after the round's judge ACCEPT #8375. | Fixed: merged into the Work row that cites #8375 ("Script v2 outside judge"). |
| post-7780, v1 prove dispatch (`script/final.md` + shots, delivered #7809/#7875) | Real, never accepted. v2 replaced it on another thread with no link. | **Open, real.** The lead closes it with an ACCEPT, or with `SUPERSEDED: v1 replaced by v2 (#8375)` on #film-build. |
| work "Planted Work" (⇄, riko → hone #7995) | Real. The row says "done" but cites no event. | Open, unverified. |
| 12 work rows: Vo ×2, Sky Clip, Deliver Telegram, Graphics, Music, S01-S08, Flock Stage, Audio Dropouts, Disk Cleanup, Starling Work, Live Bridge | Real. Each row says "done" but cites no #event. | Open, unverified. |
| work "Final Captures" (b09/b13) | Real: the room marks it **blocked**. | Open. |

**Result:** swarmfilm's uncapped board has **0 open message cards except #7780**. Everything else is real unverified work, either "done" without a receipt or blocked.

### mmof: 10 non-done before, 9 after (birds, processes and trading untouched)

| Card | Class | Status |
|---|---|---|
| post-4720, 4440, 4750 (wave7b-brti-wx-prove) | Class 5, round closed: judge ACCEPT #4773 on wave7b-brti-wx-judge. | **Fixed:** merged into the accepted judge card. |
| post-4305, 4307 (explore: wave7a-catalog, wave7b-exec) | Their round continued on **differently named threads** (tsa-prove / brti-wx-prove), and no message cites #4424/#4426. | Open, by design. Retiring them would need a guess. Round 1 retired them as "answered"; lipe's newer-round contract (explore stays open until its round closes) correctly undoes that. |
| post-2316, 2942, 2862 (wave3b), 2462 (wave3a), 2294, 2011 (handoffs) | **Vocabulary.** mmof reviewers write `VERDICT: GO` / `NO-GO` / `APPROVED`, sometimes mid-line (#2307, #3116), never `VERDICT: ACCEPT`. | Open. **Lead decision needed:** should `VERDICT: GO` count as ACCEPT? I did not change the protocol. |
| post-3740, read-only tape check | The answer #3781 is a `Verdict: NO-GO` research conclusion, read as a finding. | Open (same vocabulary question). |

## 2. Fix report

- **`./starling verify`: PASS 13/13** (`evidence/verify-phantom3.txt`). Deployed on bridge pid 72509; v2-acceptance re-run against the new bridge: STARLING_V2_ACCEPTANCE_OK.
- **Live (capped) results:**
  - swarmfilm: 99%, 9/10 done; the only non-done card is "Planted Work", an unverified row; complete=false.
  - mmof: 81%, 4/10 done (was 69% → 72%).
  - swarmend: 80%.

### Changes

**`adapter/visual-beats.mjs`**
- **Proposal guard (5a):** an explore request or a CANDIDATE that merely mentions a path, with no `[artifact: …]`, never attaches to that artifact's card.
- **Round closure (5c, `closeAcceptedRounds`):** an independent ACCEPT of a *round card*, or the done Work row it merged into, closes its AMS round. The round is the thread with any `-explore`/`-prove`/`-judge`/`-build`/`-review`/`-exec`/`-fix` suffix removed. Every round card (explore/prove/judge request or candidate) that has been quiet since before the ACCEPT merges into the accepted card. Never Done. It stays open in each of these cases:
  - an ordinary request on the thread (#7820/#9330 does not close #7780);
  - a different `[task:]`;
  - a review invitation, or work slice, whose explicit artifacts are disjoint (lipe's counterfactual);
  - activity after the ACCEPT;
  - a REJECT;
  - another round.
- **Duplicate:** a message card the replay accepted merges into the one Work row that cites the same acceptance. The row is the single completed card.
- **Round requests:** explore/prove/judge requests are no longer retired as "answered" by a candidate or report; they close with their round. A requester's own re-issue on the same card continues the round (#7868 → #7879 → #7881).
- **Handoffs:** a HANDOFF is accepted by its recipient (the reviewer), not by a bystander.

**`adapter/ams.mjs`**
- **Numbered verdict (5b):** `(4) VERDICT: ACCEPT — …` is a verdict line.

### Tests
- `adapter/phantom-cards.test.mjs`: groups 9-14 are new, each with negative controls.
- lipe's `validation/swarm-end.test.mjs`: 2 new tests, applied from `patches/lipe-phantom-round-tests.patch` after I read it; 4/4 pass.
- **Mutation check:** each rule was disabled in turn; all 14 mutants were killed:
  - the proposal guard;
  - round closure;
  - activity after the ACCEPT;
  - round cards only;
  - round ACCEPT only;
  - merge-triggered closure;
  - the handoff reviewer;
  - the requester re-issue chain;
  - round requests not "answered";
  - the done-duplicate merge;
  - the slice task scope;
  - the routed-elsewhere guard;
  - the delivered-work guard;
  - the agent-row rule.

## 3. Asks

1. **#7780:** if v2 replaced the v1 script, send `SUPERSEDED: v1 script/final.md replaced by v2 (#8375)` on #film-build, or an ACCEPT if v1 was really accepted. That leaves swarmfilm with no open message card.
2. **The 13 rows marked done without a #event, and the blocked b09/b13 row:** cite the receipt event in each State, or mark the row superseded. These are what keep swarmfilm below 100% and the completion hint off. That rule is deliberate: a row is verified only with evidence.
3. **mmof:** decide whether `VERDICT: GO` / `NO-GO` should be accepted as ACCEPT/REJECT. That one decision would close 5-7 of mmof's remaining open cards.
