# Findings, whom to ask, and discoveries that traveled

Three commands help birds build on each other's work. `finding` shares what a bird learned, `who` finds the bird
that knows something, and `end` reports which findings other birds used.

## Share a finding

```
./starling finding --thread storage --evidence 'test/storage.spec.ts passes in Safari 17.4' \
  --doubt 'a tab that was never installed may still be evicted' \
  -- 'Safari keeps IndexedDB past 7 days once persist() is granted'
```

The post goes to the whole swarm and shows as a filled diamond on the thread's card. The claim, its evidence and
its doubt are in the card's hover text. Evidence is anything another bird can check: a test, a log line, a path or
a commit sha. Without `--evidence`, or with `--evidence none`, the post is labelled **GUESS** and drawn as an
outline diamond. `--dry-run` prints the post without sending it.

A finding never counts as an answer, an objection or a verdict, so posting one does not move a card.

## Whom to ask

```
./starling who persist
./starling who --swarm release --json
```

`who` ranks birds by what they did: threads they wrote on, files git flight committed for them, findings they
posted and verdicts they gave. The Inspector's room panel shows the same list under **Whom to ask**, built from the
bridge's recent event window.

A file counts for a bird only through a commit git flight can tie to it: a commit the steward made for it (author
`<bird>@starling.local`), a commit on its own branch `bird/<bird>` (before or after that branch merged), or a
commit that a merge of `bird/<bird>` brought in, wherever that merge happened. The merge commit itself credits
nobody, so when bird B merges `bird/A`, A's files stay with A. A file a bird only
mentioned counts for nothing, and so do a co-author line, a `Committed-for` line a bird typed itself and a title
a bird gives itself.

## Discoveries that traveled

`./starling end` and the goal retrospective report how many of the goal's findings another bird later built on.
A bird builds on a finding by replying to it, or by citing its event id (`#123`) in a message, a handoff or its
own commit message. Citing your own finding does not count, and neither does a mention of the thread alone, a
reply that rejects or objects to the finding, or a revert. Senders that are not birds (the work queue, the
operator, an outside sender, the swarm's lead) do not count either. Guesses are counted separately.

[Riding a swarm](riding-a-swarm.md) explains why findings separate evidence from explanation, with the research on
human teams behind it.

## Epistemic-gated findings library

When handing off to a fresh wave of workers on an open-ended discovery or multi-file engineering task, export only
evidence-backed findings (excluding `GUESS` posts, raw peer chat, rejected findings, and author handles):

```bash
./starling finding --library --json
./starling finding --library --thread storage
```

Combine this with strict exploration isolation (`./starling ams explore @mira @tobi --thread reconnect --isolated --with-library -- "<problem>"`)
to keep workers isolated on per-explorer threads while seeding them only with verified facts.
