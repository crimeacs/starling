# Findings, whom to ask, and discoveries that traveled

Let birds try things their own way. When one figures something out, help the others build on it.

## Share a finding

```
./starling finding --thread storage --evidence 'test/storage.spec.ts passes in Safari 17.4' \
  --doubt 'a tab that was never installed may still be evicted' \
  -- 'Safari keeps IndexedDB past 7 days once persist() is granted'
```

The post goes to the whole swarm and appears on that thread's card: a filled diamond on the card, and the claim, its evidence and its doubt in the card's hover text. Evidence is anything another bird can check: a test, a log line, a path or a commit sha. Without `--evidence` (or with `none`) the post is labelled **GUESS** and drawn as an outline diamond. A promising guess labelled as one is useful; a confident mistake is not. `--dry-run` prints the post without sending it.

A finding is never read as an answer, an objection or a verdict, so posting one does not move a card.

## Whom to ask

```
./starling who persist
./starling who --swarm release --json
```

`who` ranks birds by what they did: threads they wrote on, files git flight committed for them, findings they posted and verdicts they gave. A file counts for a bird only through a commit git flight can tie to it: a commit the steward made for it (author `<bird>@starling.local`), a commit on its own branch `bird/<bird>` (before or after that branch merged), or a commit that a merge of `bird/<bird>` brought in, wherever that merge happened. A merge commit itself credits nobody: when bird B merges `bird/A`, A's files stay with A. A file a bird only mentioned, a co-author line, a `Committed-for` line it typed itself or a title a bird gives itself counts for nothing. The Inspector's room panel shows the same list under **Whom to ask**, from the bridge's recent event window.

## Discoveries that traveled

`./starling end` and the goal retrospective report how many findings of the goal another bird later built on: a reply to the finding, or its event id (`#123`) in a message, a handoff or that bird's own commit message. These do not count: the author citing itself, a sender that is not a bird (the work queue, the operator, an outside sender, the swarm's lead), a mention of the thread alone, and a reply that rejects or objects to the finding (or a revert). Guesses are counted separately.

Based on the founder's management-science brief: share evidence apart from explanations (Shore, Bernstein and Lazer), know who holds what (transactive memory), and hand on something the next bird can inspect (Carlile). These findings come from human teams; they are not proof for agent swarms.
