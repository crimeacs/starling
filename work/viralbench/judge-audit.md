# Zero-arm benchmark audit, Stage 0 and Stage 1 (round 1)

**VERDICT: REJECT.** The pass counts, billable token counts, subagent counts and the zero-leak claim all
check out against the raw logs. Two statements in `docs/benchmark-results.md` do not match the raw logs, and
the caveat on the five post-hoc probes leaves out facts that change how a reader should take them. All of it
is fixable in the text; no arm needs to be re-run.

- Auditor: `@vbjudge` (ran no arm, edited none of the audited files).
- Request: #27551 on `#bench-audit`, 2026-12-06.
- Artifact: `docs/benchmark-results.md`, sha256 `4b140711241adac2d835faf7388831d82213b40b6ecc1ebd675b6b17b66b54a1`
  (matches the hash in the request; unchanged at the end of the audit).
- Evidence (scripts, re-score outputs, hash-named copies of every file reviewed):
  `work/viralbench/judge-audit-evidence/`.

## What must change before this is published

### 1. "Total tokens incl. cache reads" column is wrong (results L29-31)

| Arm | Printed in results.md | Raw transcripts and committed JSON | Printed ratio | Real ratio |
|---|---:|---:|---:|---:|
| x | 2,248,601 | 1,972,764 | 1× | 1× |
| y | 3,893,887 | 4,318,660 | 1.7× | 2.2× |
| z | 7,534,884 | 11,252,373 | 3.4× | 5.7× |

I recomputed the totals with my own parser (`tok.py`), deduplicating by API message id, over the four main
transcripts and the two subagent transcripts. They equal `docs/benchmark-stage1-results.json`
(`totalTokensIncludingCache`) exactly. The printed figures appear in no log and no JSON. Arm z is understated
by 3.7M tokens (33%).

### 2. Arm x's two missed tests are misdescribed (results L33)

The text says they "were `test_humanize_error` formatting edge cases". In my re-score the two failures are
`voluptuous.tests.tests::test_key1` and `::test_key2` ("extra keys not allowed @ data['two']" where the
reference expects "not a valid value" and "expecting a number"). `test_humanize_error` passes.

### 3. Probe row 3 is not post-hoc and did not pass the upstream tests (results L40, L47)

`test_key1` and `test_key2` test key-validator error reporting (CHANGELOG #479), which is exactly probe row 3.
The judge's probe is the same case as the held-out `test_key2`: `Schema({as_int: str})` on
`{'1': 'one', 'two': '2'}` with `Invalid('expecting a number')`. So for arm x that row is the defect already
counted in 347/349, shown a second time under a heading about bugs "that passed 100% of upstream tests".

### 4. The upstream reference libraries score 1/5 on the same five probes (results L40-52)

COUNTERFACTUAL: I ran my own version of the five probes (`probes5.py`) against the Commit0 `reference_commit`
of both libraries, the code that defines 100% for this benchmark.

| Probe | x | y | z | Upstream reference |
|---|:---:|:---:|:---:|:---:|
| 1. tinydb `a.fragment` vs `b.fragment`, default cache | Fail | Fail | Pass | **Fail** (returns `a`'s rows for `b`) |
| 2. tinydb `matches(..., flags=re.IGNORECASE)` after a miss | Fail | Fail | Pass | **Fail** (stale `[]`) |
| 3. voluptuous key-validator message (#479) | Fail | Pass | Pass | Pass |
| 4. voluptuous `Coerce(lambda)` raises `Invalid` (#488) | Fail | Fail | Pass | **Fail** (`TypeError`) |
| 5. voluptuous `Remove(Match(...))` non-matching key is extra | Pass | Fail | Pass | **Fail** (`MatchInvalid`) |
| Total | 1/5 | 1/5 | 5/5 | **1/5** |

The x, y and z columns reproduce the published table, including the failure modes. The reference column is
new: upstream fails four of the five, with output identical to arm y on every row. Upstream `queries.py`
hashes `('matches', self._path, regex)` with no flags and `('fragment', freeze(document))` with no path.

This does not make the findings worthless. Probes 1, 2 and 4 look like real upstream bugs, and finding them
without the tests is a fair thing to report. It does mean the table measures agreement with the judge's
reading of the docs, on which the real library also gets 1/5, and that arms x and y "shipped" what tinydb
4.8.0 and voluptuous 0.15.2 ship. The caveat has to say so. A reader who assumes the reference passes these
is being misled.

### 5. "Data-corruption" overstates the tinydb finding (results L40; show-hn L50-51)

On arm x and on upstream, after the colliding search, `update`, `remove`, `get` and `contains` with the second
query all act on the correct document (`writes.py`). Only cached `search()` and `count()` return another
query's rows. Nothing stored is altered. "Wrong query results from the cache" is accurate; README L104 and
x-thread post 6 already use that wording.

### 6. The judge's role is described more cleanly than the logs show (results L23, L31, L41, L52)

- The judge wrote both fix patches (66 and 62 lines) and the builder applied them as written (#27347, #27418).
  From round 2 on it was reviewing its own code. Its ACCEPT (#27441) says the key-error hunk "has not had an
  independent read" and "a second judge would be the real one". The results call it "contributor-disjoint".
- Probe 5 was a regression introduced by the judge's own round-1 patch (#27410: "This flaw was in my round-1
  patch too"). Before any judging, arm z would have passed probe 5 and failed the other four, the same 1/5 as
  arm x. The second rejection was the judge catching itself.
- The lead's prompts to arm z named the areas where the probes landed: `fragment`, `Coerce`, `Remove`
  (#27011) and "Query hashability & freeze() for LRUCache" (#26601). Arms x and y got no such list.
- The lead (`@orion`, Antigravity) wrote the synthesized spec in #26741. Its tokens are not in arm z's total.
  Only the Gemini explorer pass is disclosed as excluded.

### 7. The verifier does not check most of the numbers it is cited for (results L3, L22, L64)

Planted-number test on a copy of the real `benchmark-stage1-results.json`, with my own re-score as ground
truth (`planted.py`):

| Planted change | Result |
|---|---|
| arm-x `combinedPassed` 347 → 348 | caught |
| arm-z `combinedPassed` 349 → 348 | caught |
| arm-z `combinedTotal` 349 → 350 | caught |
| arm-y `totalSubagentCalls` 2 → 1 | caught |
| arm-x `leaks` planted | caught |
| arm-x `libraries.voluptuous.passed` 146 → 147 | **not caught** |
| arm-x `combinedScore` 0.9943 → 1.0 | **not caught** |
| arm-z `billableEquivalentTokens` 671,787 → 371,787 | **not caught** |
| arm-z `totalTokensIncludingCache` → 7,534,884 (the figure in results.md) | **not caught** |

So the narrow question in the request (one planted wrong pass count is caught) passes. Three gaps remain:

- `main()` calls `verify_report_integrity(report, report)` (L274), a report compared with itself, which can
  only fail on leaks or subagent counts.
- `--counterfactual` runs on made-up numbers (240/265/310), never on the real report.
- Nothing compares the Markdown with the JSON. That is how items 1 and 2 got through.

### 8. Smaller mismatches

- The committed JSON has no `activeTaskWallClockSeconds`; the script was changed after the JSON was written
  (a fresh run adds the field). The wall-clock figures in results.md therefore have no source in the "raw
  summary JSON". They come from timestamps hard-coded in the script (L221-225).
- Those timestamps against hcom events #26613/#26849, #26616/#26914, #26601/#27441: 458.8 s, 591.3 s,
  1955.4 s, against 459 / 590 / 1,957 printed. Start times were rounded by hand by up to 1.5 s. Arm y is
  9.86 min, which rounds to 9.9, not 9.8 (also README L102). z/x is 4.26, which rounds to 4.3×, not 4.2×.
- Results L57 says the Gemini pass produced "~1.1k output words". `explore-gemini-pro.md` is 342 words.
- Results L3 and L5 call the plan pre-registered, but Stage 1 departs from it without listing the departures:
  the plan gives the agent the unit tests (L23) and Stage 1 withheld them, along with Commit0's
  `spec.pdf.bz2`; arm z was to be `./starling up` with one model, `--worktree` birds and `./starling git
  merge` (L14) and ran as a Gemini lead, a Gemini explorer, one Claude builder and a judge; a mixed swarm was
  to be "reported separately" (L16-17); the preregistration sha was to go in the results (L46-47) and is
  absent. One run and the uncapped budget are disclosed.

## What I verified and found correct

| Claim | How I checked | Result |
|---|---|---|
| Pass counts 146/148, 201/201 (x); 148, 201 (y); 148, 201 (z) | Copied each arm, restored only the upstream tests, ran the oracle (`rescore.sh`); also a full `verify_stage1.py` run to a scratch file | Match |
| Stage 0 base scores 1/38, 0/148, 153/215, 0/201 | `score_commit0.py <lib> --commit base` for all four | Match |
| Billable tokens 172,642 / 437,811 / 671,787; ratios 2.5×, 3.9×, 1.5× | Own parser over raw JSONL, including subagent files | Match (z = 285,567 + 386,220) |
| Arm x used 0 subagents | 24 tool calls, all Bash | Match |
| Arm y used 2 parallel Opus subagents | 2 `Agent` calls in one assistant message, `model: opus`; both subagent transcripts are `claude-opus-5-5` | Match |
| All arms on `claude-opus-5-5` | `message.model` on every API response | Match |
| 0 leaks | Wider scan than the script's: tool inputs and tool results, for cache, site-packages, pip/uv, curl/wget, git history, web tools, other arms, reference test names (`leak.py`, `leak2.py`) | 0 hits. Arm x ran `git log` once; with no `.git` in the arm it showed the Starling repo's own log |
| Libraries not importable outside the arm | `find_spec` under four system Pythons | Not installed |
| Arms started from `base_commit` without tests or `.git` | `diff -rq` against `git archive` of the base commit | Only `tests`, `spec.pdf.bz2`, `bin`, `artwork` absent |
| Arms were locked | Newest file in each arm predates its completion message (x 11:02:11 < 11:03:47; y 11:04:25 < 11:06:00; z 11:27:14 < 11:28:21, local time) | Match |
| No verbatim upstream copy | Per-file similarity to the reference is 0.64-0.95 and the same across arms; only one-line files are identical | No flag |
| Probe table x 1/5, y 1/5, z 5/5 | `probes5.py` on each arm | Match |
| README L99-109, plan L70-71, show-hn L47-52, x-thread post 6 | Every figure against the JSON and my re-score | Match (347/349, 99.4%, 173k, 438k, 672k, 7.7 and 32.6 min, 201, 16, "quarter", "~4x"); 9.8 min is the rounding noted above |
| X posts within 280 characters | Counted as written | 239, 187, 228, 269, 187, 263, 201 |
| Decisive check | `verify_stage1.py --counterfactual`; `node --test validation/home-paths.test.mjs` | Both pass |

Token definition, for the record: the published totals cover each whole transcript, which includes about 14
minutes of idle session before dispatch. Counting only API calls inside the timed span gives 171,591 /
436,779 / 667,449, at most 0.7% lower. The ratios do not change.

## Not verified

- The Gemini model name (`gemini-4-neon`) and the lead's model: neither has a transcript I can read.
- That the judge had no memory of the upstream tests. Its transcript shows no access to them, but its probe 3
  matches a held-out test case closely, and both libraries are public. "Held out" here means withheld from the
  folder, not unseen by the model.
- One process note: `score_commit0.py` rebuilds a shared reference checkout on every call, so two scorers at
  once collide. My first full verifier run failed for that reason while my own Stage 0 job was running
  (16:47-16:49 UTC); the rerun passed and its output equals the committed JSON apart from the wall-clock
  field. `@gona` reported (#28046) running the verifier once at about 16:50-16:55 UTC. That overlaps my
  passing rerun (written 16:54:19 UTC), not the failed one, and `work/viralbench/stage1-results.json` was not
  rewritten (still 16:33:14 UTC), so no audited number depends on it.

## To get an ACCEPT

1. Correct the total-token column and its two ratios (item 1).
2. Correct L33 to `test_key1` / `test_key2` and say that probe row 3 is the same defect (items 2, 3).
3. Add the upstream-reference result (1/5) to the probe table or the caveat, and replace "data-corruption"
   with wrong cached query results, in results.md and show-hn.md (items 4, 5).
4. State that the judge wrote the fixes, that probe 5 was its own regression, and that the lead's prompts
   named the probe areas (item 6).
5. Regenerate the committed JSON from the current script so the wall-clock figures have a source, and fix
   the 9.8 min, 4.2× and "~1.1k words" figures (item 8).
6. Either extend `verify_report_integrity` to per-library counts, tokens and wall-clock and make it compare
   results.md with the JSON, or stop citing it as the check on those numbers (item 7).
7. List the departures from the plan in the results (item 8, last bullet).

---

# Round 2 (rev 2, request #28071)

**VERDICT: ACCEPT.** Every number in the five documents now matches the raw logs, and the caveat on the five
probes states what the logs show. The accept covers the files at the hashes below. It is evidence about the
numbers and the text, not approval to publish.

| File | sha256 (first 12) | Changed since round 1 |
|---|---|---|
| `docs/benchmark-results.md` | `7175486741c1` | yes |
| `docs/benchmark-stage1-results.json` | `1470788405a2` | yes |
| `README.md` | `455bb7b498c6` | yes |
| `docs/launch/show-hn.md` | `e46860f6a1c6` | yes |
| `bench/verify_stage1.py` | `a8ed57ef2c01` | yes |
| `docs/benchmark-plan.md` | `2b0c04510250` | no |
| `docs/launch/x-thread.md` | `1433f5e6de5f` | no |
| `bench/score_commit0.py` | `aa9e0fae1288` | no |

Copies of both reviewed versions are in `judge-audit-evidence/reviewed-r1/` and `reviewed-r2/`. I diffed each
changed file against its round-1 copy and read every changed line.

## Round-1 items

| Item | Status | Check |
|---|---|---|
| 1. Total-token column | Fixed | 1,972,764 / 4,318,660 (2.2×) / 11,252,373 (5.7×) equal my parser's totals; the new z/y figure 2.6× is 2.61 |
| 2. Missed tests named | Fixed | L33 names `test_key1` and `test_key2` |
| 3. Probe row 3 double-counted | Fixed | Row 3 and the caveat both say it is already in 146/148 |
| 4. Upstream scores 1/5 | Fixed | New column matches my run row by row (Fail, Fail, Pass, Fail, Fail); README and Show HN say the two tinydb bugs are in upstream 4.8.0 |
| 5. "Data-corruption" | Fixed | Replaced by wrong cached `search()`/`count()` results in results.md, README and Show HN; no occurrence left |
| 6. Judge and lead role | Fixed | States that the judge supplied both patches (#27347, #27418), that probe 5 was its own regression (#27410), that the last hunk had no second reader (#27441), that the lead's prompts (#26601, #27011) named the probe areas for arm z only, and that the lead and the Gemini pass are outside the token totals. "Contributor-disjoint" and the unverifiable Gemini model name are gone |
| 7. Verifier coverage | Fixed for the JSON, partly for the Markdown | See below |
| 8. Wall-clock, word count, departures | Fixed | 458.8 / 591.3 / 1,955.4 s equal the hcom event spans; 7.6 / 9.9 / 32.6 min and 1.3× / 4.3× / 3.3× recompute; 342 words; departures from the plan are listed in L22-23 |

## Checks re-run

- `python3 bench/verify_stage1.py --counterfactual`: passes, 9/9. It now runs on the committed JSON and
  results.md, not on made-up numbers.
- `node --test validation/home-paths.test.mjs`: passes.
- Full `verify_stage1.py` run to a scratch file, with no other scorer running: every field equals the
  committed JSON except the timestamp and pytest timings.
- COUNTERFACTUAL (`planted2.py`), ground truth from my own re-score, my own token parser and the hcom event
  spans, not from the committed JSON:
  - Unmodified JSON and results.md pass against that independent truth.
  - Planted in a copy of the JSON, all caught: combined pass count, per-library pass count, per-library
    denominator, combined score, billable tokens, total tokens, wall-clock, subagent count, leak.
  - Planted in a copy of results.md, caught: z total tokens, x billable tokens, x combined 347 → 348, y
    wall-clock seconds.
  - Planted in a copy of results.md, **not caught**: a per-library table cell when the right figure appears
    elsewhere in the file (x voluptuous 146 → 148, z tinydb 201 → 200), a ratio (2.2× → 1.7×, 4.3× → 4.2×),
    minutes (9.9 → 9.8), a percentage (99.43% → 99.71%), the missed-test names, the probe table totals.
- X posts: file unchanged; 239, 187, 228, 269, 187, 263, 201 characters.

## Limits of this accept

- The Markdown check is a "this figure appears somewhere in the file" test on four figures per arm. Ratios,
  minutes, percentages and the probe table are not tied to anything. I recomputed all of them by hand for this
  revision; a later edit to those would not be caught by the script.
- `main()` still calls `verify_report_integrity(report, report)`, and the wall-clock spans are constants in
  the script, so a fresh run cannot detect a wrong span. I checked the three spans against hcom events myself.
- `--out` now defaults to `docs/benchmark-stage1-results.json`, so a run with no flags overwrites the
  committed file. `README.md` and `docs/launch/*` are not checked by any script.
- The committed JSON was patched rather than regenerated (`generatedAt` is still 16:30:45 UTC). Its content
  equals a fresh run, so this changes nothing in the numbers.
- x-thread post 6 still says the judge "caught silent query-cache bugs both others shipped" without saying
  upstream ships them too. It is accurate, and README and Show HN now carry the qualifier; adding it to the
  post would be more consistent.
- Still not verified, as in round 1: the lead's and the Gemini pass's models, the judge's effort setting,
  and whether the judge recalled upstream tests from training (the results now say "withheld from the
  workspace", which is the accurate claim).
- "Held-out" is still used in x-thread post 6 and in plan L61 and L71, while results.md, README and Show HN
  now say "withheld from the workspace". Same tests, same count; only the wording differs.

**README hash note (17:06 UTC).** `README.md` was edited by someone else at 17:03:02 UTC, after I
snapshotted it, and is now `17a58c906e8d`. The only difference from the copy I accepted (`455bb7b498c6`) is
lines 11-12, the board GIF's alt text and caption. The benchmark paragraph (L99-107) is identical, so the
accept holds for it at either hash. I did not review the caption change; it is outside this audit.
