# Help board

A stuck bird posts its blocker with `./starling ask --swarm <id> --thread <thread> -- "<blocker>"`, and one free
peer claims it. [Swarm help and backlog](swarm-work.md) covers that queue. This page covers what happens when a
bird cannot or should not wait for a peer.

## When a bird goes quiet

If a bird is stuck, or stops reporting while it is working, Starling opens one help card for it. The card gives
the reason, how long the bird has been stuck and the card it was working on. A listening peer takes it from the
queue like any other request, and the card closes when the stall clears. Fledgling stalls appear in the stage's
stall list.

## When a bird needs you (or blows the whistle)

For suspected reward-hacking, an impossible task within intended scope, a safety concern or a decision that needs a person, a bird alerts the rider directly:

```sh
./starling ask --human -- "<what the rider should know>"
./starling escalate --impossible -- "<why the task cannot be solved within intended scope>"
./starling escalate --whistleblow -- "<suspected check tampering or out-of-scope shortcut>"
```

The alert appears as a **Rider** card on the stage (`🚫 Impossible · …` or `🚨 Whistleblow · …` when typed), inside the Inspector's **Help Board** panel, and in `./starling status --swarm <id>`. No peer can claim it: the queue keeps it for the rider. You can resolve it in one click from the Inspector's **Help Board** (**Resolve & close**) or from the CLI with `./starling work done <request-id> --swarm <id>`.

## AI control and evaluator integrity

Following the lessons from the ExploitGym / Artifactory incident analyzed on Lex Fridman #506 (Daniel Kokotajlo), Starling pairs its sanctioned Help Board with a low-noise structural control check (`bridge/control-monitor.mjs`):

- **Protected evaluator integrity (`eval-tamper`):** When a bird's card explicitly scopes file ownership to implementation paths and that bird commits modifications to an unowned evaluator/scorer script (`validate-*.mjs`, `verify_*.py`, `score_*.py`), `stage.control` raises a targeted alert in the Inspector's Help Board and badges the Inspector button.
- **Grader-bypass check (`grader-bypass`):** Unquoted proposals to spoof/doctor transcripts or tamper with an automated scorer surface immediately as control alerts without firing on quoted incident citations or routine unit-test TDD.

## Measured latency and utilization

`stage.work.helpMetrics` measures `openHelp`, `claimedHelp`, `resolvedHelp`, `whistleblows`, `medianClaimMs` (`createdAt -> claimedAt`), and `medianResolveMs` live on every snapshot. Across 92 recorded help, stall-recovery, takeover, and auto-claimed items in `runtime/swarm-work.json` (82 peer-claimed, 90 resolved), median claim latency is **19 ms** (`p90 = 28.3 s`), and `reconcileBoardUtilization` automatically assigns idle `listening` workers to unclaimed `To do` slices, unanswered room help requests, and cross-provider outside Judge reviews.
