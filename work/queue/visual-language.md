# Starling stage: visual language spec (items 7, 17, 18, 20, 22)

Owner: @hone (design). Builder: @movu (ui/ only; replaced @loki, lead #9941). Data: @kazu (capacity, modelTier; replaced @bali), @guru (ticks/firsts/lastStepAt/stalls). Status: SPEC v1, design only, no code.
Mock: `work/queue/visual/sled-mock.png`. It's a hand-drawn composition with placeholder data, not a render.
**Build with the real birds (lead ACCEPT #9998):** the mock's flat shapes show composition only. Every pose and mark here is applied to the existing `drawBird` illustrations (variant, flap, tilt, expression, lead crown); don't copy the mock's drawing.

Founder asks, verbatim:
- (7) "visual language like ticks, that makes it very clear what each bird is doing at each time without overloading human, and yet showing how agents do new things"
- (17) "tiny idle animations"
- (18) legend "could be in the bottom on hover (expand to text)"
- (20) "for each bird remaining weekly limits (like capacity of a bird to do work, food perhaps)"
- (22) "the bigger current model … make bird stronger/bigger"
- Plus the **sled of starlings**: birds in harness pull the founder's sled through the sky. The lead bird is at the front, every bird is on one gangline (the board), and the human rides and steers.

## 0. Rules that keep it from overloading the human
1. **One glyph per bird, ever.** A bird's state is its pose and motion. At most one extra mark (tick trail, ring or check) is added. Text appears only on hover or tap.
2. **Amber means "the human is needed", and only that.** No other state uses amber (`--amber` in the stage tokens), so a glance answers "do I need to act?"
3. **Motion is information.** Wings beat only while a bird is doing work. Ticks appear only when a real step happened. A still stage means nothing is happening; it must never look busy while idle.
4. **Motion budget:** at most ~1 non-breathing micro-motion starts per second across the whole flock (desynchronised), and none under `prefers-reduced-motion`.
5. **Never invent data.** Unknown food or size renders as hollow/neutral, never as a guess (stage-truth rule, item 15).

## 1. Composition: the sled (replaces "birds standing on a wire")
- Today's wire under the board becomes the **gangline**, a single line from the **sled** (bottom-left) rising to the **lead bird** (front, right). Minimal layout change: the board panel stays where it is.
- **The sled** carries the rider (the human, a small neutral figure) and the **goal banner** (today's goal pill: goal text + real session time, item 16 data).
- **Birds fly in harness**, each tethered to the gangline by a short **tugline**. The lead flies at the front tip with the crown. Workers sit above the line and support birds below it, alternating so tuglines never cross. Order along the line is stable (spawn order), so a bird doesn't jump around.
- **Messages are beads on the gangline.** A board post (`ask` / `handoff` / `dispatch`) travels as a small bead from sender to receiver along the line, then the receiver reacts. This makes "the board is the gangline" literal and shows coordination without text.
- **Fledglings (native subagents)** are tiny birds on a short tether beside their parent (the existing `children`). They appear while they run and fly off when done.
- **Responsive:** on narrow or vertical screens the gangline runs bottom to top (sled at the bottom, lead at the top), with the same rules.

## 2. The state vocabulary (7 states → one pose + at most one mark)

| # | State (derived as in `computeBirdBadge` today) | Pose / motion | One mark | Hover text |
|---|---|---|---|---|
| 1 | **Working**: `active`/`launching` or an active child, not blocked | wings beat in harness, line taut | **tick trail**: one short dash per real tool step, streaming behind the bird and fading in 6 s. Rate = activity rate. | "Working · editing code · 2m" (tool from `inferToolGlyph`) |
| 2 | **Asks you**: `blocked` or card `waitingOn: input` | turns its head back toward the rider; slow wing hold | **amber ring**, breathing (the only amber on stage) | the open question, verbatim |
| 3 | **Reviewing**: reviewer on a card in Review | glides, head toward the board | **dotted gaze line** to the exact card it judges | "Reviewing <card> for <owner>" |
| 4 | **Needs rework**: card `waitingOn: rework`, not running | drops back half a slot; line slack | small **↺ notch** on the tugline | "Changes requested by <reviewer>" |
| 5 | **Gliding / listening**: `listening`, no card | still wings, idle life only (§5) | none | "Listening · ready for work" |
| 6 | **Done / standby**: owns/judged done cards, not running | wings tucked, 70 % opacity | small **✓** at the collar | "✓ 3 done · standing by" |
| 7 | **Grounded**: stalled, `error`, or out of food | lands on the sled rail (leaves the line), grey, eyes half shut | red **×** only for `error`; none for out-of-food (the empty seeds say it) | "Out of weekly limit · back Mon 08:00" / the error |

`launching` isn't a separate state: the bird flies in from off-screen and clips onto its slot (one 900 ms move).
`inactive` birds aren't drawn on the line. They stay in the Inspector (item 14 decides how stalled ones surface).

### "Ticks", precisely (item 7's word)
- A tick = one completed real step (a tool call, a commit, a message posted), from snapshot activity. Not a timer. Not decoration.
- Ticks are monochrome ink. On hover, the last 10 ticks expand into a mini timeline: "edit · test · edit · post" with times. This follows Retool's agent monitor: a run-by-run tick strip plus an activity list.
- No ticks for N seconds while `active` → the trail simply empties. That is the honest "fast but long-running / maybe stuck" signal (item 6). When the bird appears in `stage.stalls` (guru: open work, no real step for over 15 min), it gets a faint grey ring and "no step for 17m" on hover (age from `since`). Guru owns the truth of "stalled"; the UI never computes its own threshold. Fledglings in `stage.stalls` get the same ring on their tether.

## 3. How new behaviour is shown ("how agents do new things")
- **Firsts get a spark.** The first time in this swarm that any bird does a kind of action it hasn't done before shows a one-time comet streak from that bird plus a chip, "NEW · first handoff". Action kinds: handoff, ask, judge, spawn of a fledgling, redelegate, a new tool kind, first commit. The chip fades in 3 s and is logged as a dot on the replay timeline ("firsts" lane).
- **Repeats are quiet.** The 2nd+ handoff is just a bead on the gangline. So novelty stays visible and routine stays calm.
- **New birds** fly in. **New fledglings** pop out of the parent with a tiny tether.

## 4. Food = remaining weekly limit (item 20)
- **5 seeds** under each bird; each seed = 20 % of that harness account's weekly limit.
  - Full seeds = remaining. Hollow = used.
  - At ≤ 1 seed, the seeds turn amber. This is the one permitted non-human amber, because it predicts a human action (top up / switch).
  - At 0, the bird is grounded (state 7).
- **Unknown = all 5 hollow and dashed**, hover "limit not reported by <provider>". Never estimate.
- **Reads `capacity` (agreed contract):** seeds = `weeklyRemainingPct`.
  - `weeklyRemainingPct: null` → hollow seeds.
  - A quota error with a null weekly number → the bird is **grounded** with "quota reached · back <resetsAt>", and the seeds stay hollow (unknown), because the exhausted window may not be the weekly one.
  - An explicit `0` → empty seeds + grounded.
- **Hover:** "Codex · 62 % of weekly limit left · resets Mon 09:00 · from `codex /status`, 3 min ago" (source and freshness, item 15 rule).
- Pattern refs: Duolingo energy bar with a lightning cap, Finch "MAX" energy, Relevance AI "169 remaining /200 · resets in 22 days". We keep the "resets in" phrasing.
- Item 23 (Antigravity "Individual quota reached") lands here: that error grounds the bird with "back <refresh time from the error>".

## 5. Tiny idle animations (item 17)
Per bird, desynchronised by a seeded phase:
- breathing: body scale ±1.5 % over 4 s (always, also in states 5-6)
- blink: every 3-7 s
- head turn toward the nearest bead or card: every 8-14 s
- feather ruffle: one 300 ms shiver every 20-40 s, gliding birds only
- **Working birds don't get idle motions.** Their wingbeat is the signal.
- `prefers-reduced-motion`: breathing and blink off. States still read from pose and marks.

## 6. Size = model capacity (item 22)
- **Tier source (lead #9941):** `agents[i].modelTier` from @kazu. Until it lands, use one ui/ lookup table on `agents[i].model` (not scattered name checks), then fall back to tier 2.
  - Directional, per the founder: GPT Astra > Sol; Claude Opus > Sonnet > Haiku; Gemini Pro > Flash. The lookup lives with the data owner.
- Scale is 0.85 / 1.0 / 1.2, plus "stronger": tier 3 gets a fuller chest and a wider wing (shape, not just size).
- Capped at 1.2 so a big bird never hides a neighbour.
- Unknown model → tier 2, with no hover claim about size.
- **Effort is not drawn** (`effort: high` stays in the Inspector) to avoid overload.

## 7. Legend at the bottom, on hover (item 18)
- **Collapsed:** a small bottom-centre pill with the three provider bird icons (Antigravity / Codex / Claude, by colour). It replaces today's top-left legend.
- **Hover or tap expands upward** into a card with the provider names (clicking filters, as today) plus the 7-state key as mini birds, the seed key and the "NEW" key.
- Collapses again on mouse-out after 600 ms.
- Ref: Slack's presence dot + status line; Clubhouse's speaker ring and raised-hand corner badge (one badge per avatar).

## 8. Data the stage needs (#queue-contract: ALL AGREED, capacity #9659, ticks/firsts/lastStepAt/stalls guru #9797)
Proposed additive snapshot fields on each `model.agents[]` entry. All optional: absent means unknown, and unknown draws neutral.
```
capacity:  { state, weeklyRemainingPct: 0-100 | null, resetsAt: ISO, source }   // AGREED (#9659/#9755, lead #9941), @kazu; on stage.agents[] and model.agents[]
modelTier: 1 | 2 | 3   // @kazu (lead #9941). UI order: agents[i].modelTier if present, else its one ui/ lookup on agents[i].model, else tier 2
ticks:     [{ id: <event cursor>, at: ISO, kind: "edit"|"search"|"test"|"post"|"commit"|"tool", label?: string }]        // last 20, @guru
firsts:    [{ id: <event cursor>, at: ISO, kind: "handoff"|"ask"|"judge"|"spawn"|"redelegate"|"tool:<k>"|"commit" }]    // swarm-scoped, @guru
lastStepAt: ISO                                                                                      // hover age; stall ring comes from stage.stalls (>15 min, guru #9797)
// ticks/firsts on stage.agents[] (same place as capacity); `id` = the bus event cursor, so the UI dedupes across polls and replay (loki #9760)
```
Existing fields used as-is: `state`, `stateDetail`, `children`, `task`, `model`, `variant`, `isLead`, card `waitingOn`, `reviewerId`.

## 9. Build order for @movu (visible wins first)
1. **Legend to the bottom + hover** (item 18). Small, isolated, immediately visible.
2. **Idle life + state poses 1-7** (items 17, 7) on existing fields. Ticks can start from today's `liveActivity` changes.
3. **Sled + gangline + tuglines + beads** (the founder's metaphor).
4. **Size by model tier** (item 22): `modelTier` (kazu), else the ui/ lookup on `model`, else tier 2.
5. **Food seeds** (item 20) from `capacity`. Hollow until it's reported.
6. **"NEW · first" sparks** when `firsts` lands.

Acceptance per step: a screenshot of the live stage at http://127.0.0.1:4399/?swarm=queue with each visible state labelled. Also a reduced-motion screenshot. The mmof swarm stays untouched.

## References (Mobbin, looked at)
- Retool, agent monitor (activity tick strip + live activity list): https://mobbin.com/screens/d9f3ed40-e382-4c63-af08-339c03cc1d6f
- Plain, agent activity (status glyph chips with counts): https://mobbin.com/screens/9f3d27b2-3693-4517-83f3-98ff87ecb18a
- WRITER, agents list (one quiet status dot + word): https://mobbin.com/screens/fd978568-0160-46f5-9166-74d0f87c726a
- Relevance AI, credits "remaining · resets in": https://mobbin.com/screens/36c4bd61-4928-4a37-a6c3-8438608507bc
- Duolingo, energy bar with cap: https://mobbin.com/screens/755e4280-a36a-4b17-899b-0e8f5a644074
- Finch, character energy "MAX": https://mobbin.com/screens/80222488-59dd-476c-be09-49888f76e3cd
- Abode, pet with mood/food meters + idle hover: https://mobbin.com/screens/d450f05c-bebb-4852-a443-c8f62468ff03
- Clubhouse, speaker ring + raised-hand badge on avatars: https://mobbin.com/screens/991fb0c8-deb2-4e7c-8c0b-96a1bcd681a8
- Slack, presence dot + status line: https://mobbin.com/screens/e868ae3a-1645-415b-88f2-38b9b748a1aa
