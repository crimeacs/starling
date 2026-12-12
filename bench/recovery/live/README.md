# Two incomplete outputs passed together

On six Python programs, two runs of the recovery CLI each missed a few checks. Recombining their saved files with the complete verifier passed **5,483/5,483** in either order. The two assembled trees differ. This is an engineering demonstration with a comparison selected after observing the two failures.

| Run | Checks passed | Model calls | Elapsed |
|---|---:|---:|---:|
| Starter | 5,296 | 0 | |
| Codex then Codex | 5,479 | 2 | 102.1 s |
| Claude then Codex | 5,480 | 2 | 146.3 s |
| Whole submissions, Codex run first | 5,479 | 0 extra | 2.4 s |
| Whole submissions, Claude run first | 5,480 | 0 extra | 2.5 s |
| File salvage, Codex run first | 5,483 | 0 extra | 2.7 s |
| File salvage, Claude run first | 5,483 | 0 extra | 3.2 s |

## What happened

The [live protocol](PROTOCOL.md) covered both two-call runs. It used the same six starters and public specifications, with the full original sandboxed verifier. Task IDs were 91, 99, 116, 122, 124 and 141. Among the [previous trial](../README.md) submissions from fresh Codex and Claude, a task qualified when either had a graded failure. We started from the worse graded file, breaking ties toward Codex. The models saw failed check names, with no test inputs from the grader.

Codex (GPT-6.2 Sol high) gained 168 then 15 checks. Claude (Opus 5.5 high) gained 168 but lost one. Starling rejected that whole tree, tried only files 99, 116 and 122, verified all 167 gains with no losses, then handed those files to Codex. It gained another 17.

After seeing the remaining misses fall on distinct files, we tried the four local comparisons in the table. In Codex-first order the only retained replacement was 141 from the Codex handoff. All six final files came from Codex. In reverse order the retained replacements were 91 and 124. The result kept all three Claude files, plus 141 from the handoff. The same checks determined acceptance and the final score. Each file is an independent exercise. No additional task, unseen-test or provider-level inference follows. The [larger replay with reserved tests](../composition/README.md) shows a serious limit to this approach. The reference quirks listed in the original study apply.

## Replay the four local decisions

From the checkout, run the following with Node 22.13 or newer.

```sh
node bench/recovery/live/replay.mjs
```

The script runs the production CLI on SHA-256 file identifiers with the [recorded grades](grades.json). Each file's failed indices refer to base cases followed by extra cases in their original order. The public replay checks the selection logic and final file fingerprints. It does not execute the original Python answers or independently authenticate those grades. The measured runs used the actual source and sandbox, including a new evaluation of each recombination. The ledger omits source answers, session identifiers and machine paths. [Use your own proposals](../../../docs/recovery.md#combine-saved-proposals).
