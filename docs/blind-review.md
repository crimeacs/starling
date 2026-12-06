# Blind review and judge panels

Two optional steps for `./starling ams`. In both, the reviewer is not told who wrote the work.

**Status: working and tested, not measured.** Both have their own test suites and pass `./starling verify`.
Neither has been run through the benchmark written for it (`bench/council/`). We do not know whether they catch
more mistakes than a single outside judge, the same number, or fewer, and we make no claim that they do.

## Blind review: choosing among candidates

Use it after `./starling ams explore`, once two or more birds have replied on the thread with a `CANDIDATE:`.

```bash
./starling ams review @sola @kiri --thread cache-design --check "<what finished means>"
./starling ams review status --thread cache-design
./starling ams review decide --thread cache-design -- "CHOSEN: B"
./starling ams prove @tobi --thread cache-build --from-review cache-design -- "<brief>"
```

- Each reviewer is asked separately and sees the candidates as Response A, B, ... in its own random order.
- Author handles are removed. In prose, so are harness and model names, other @mentions and commit ids. Code
  blocks and diffs are left exactly as written.
- A reviewer checks each candidate's factual claims first (`HOLDS` or `FALSE`), then ends with a
  `FINAL RANKING:` list. A ranking Starling cannot read counts as no review. It is shown as unparsed, next to
  the reviewer's own text.
- Every candidate needs at least one reviewer on a different harness from its author. `--force` skips that.
- `review status` shows the mean rank and the claim counts by letter. Authors stay hidden until the lead records
  a decision with `review decide`.
- To choose a candidate the reviewers did not rank first, or to decide before enough reviews are readable
  (`--quorum N`, by default all of them), add a reason: `-- "CHOSEN: A OVERRIDE: <why>"`.
- `ams prove --from-review <thread>` passes on only the chosen candidate.

## Judge panel: more than one outside judge

```bash
./starling ams judge --panel @sola @kiri --thread offline-sync --check "<test command>" -- "<what to check>"
./starling ams panel --thread offline-sync
```

- Each judge gets its own request and does not see the others' verdicts. The authors' names are removed from the
  submission's prose.
- A panel needs at least two judges, none of whom worked on the thread, and at least one on a harness the authors
  do not use. `--force` sends it anyway and the panel is recorded as forced.
- The panel accepts only when every judge replies `VERDICT: ACCEPT`. A missing reply, or one Starling cannot
  read, counts as not accepted.
- `ams panel` prints each judge's own text next to the verdict read from it, so you can see what was parsed.

Both appear in the board's Room tab while a review or a panel exists.

## Known limits

- A reviewer who wrote one of the candidates still votes on it. With a single readable review, that reviewer's
  own candidate can come out first and be recorded as chosen "with the panel". `review status` also prints the
  mean rank without self-votes; the leader is not computed from it.
- "Blind" means names are removed from the text. The thread name and an `--artifact` path are passed on as they
  are, so a path such as `candidate-<handle>.md` can still give the author away. A bird whose handle is a common
  word makes the cleaned text read oddly.
- A bird whose harness Starling cannot tell (an ad-hoc session, a bird that has left the roster) counts as
  unknown, not as another harness. A review or panel that depends on it is refused unless you pass `--force`.
- On the board, a split panel and an accepted one differ only in their caption.
- The tests use recorded messages. We have no record of either command being run against live birds in a real
  swarm.

## The benchmark

`bench/council/` holds 14 real Starling commits as 42 patches: each commit's own diff, and two copies of it with
one planted defect each. The answer key was committed before any run. `node bench/council/key.test.mjs` checks
the patches against the key (add `--history` to rebuild them from git as well). The arms that would compare one judge, a blind judge and a panel
(`bench/council/run.mjs`, `bench/council/review-arms.mjs`) have not been run to completion, which is why there is
no result to report here.
