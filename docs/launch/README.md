# Launch kit (drafts)

**Nothing here has been posted.** A maintainer edits and posts these by hand, if and when they choose. A bird never
posts them.

| File | What |
|---|---|
| [show-hn.md](show-hn.md) | Show HN title and text |
| [x-thread.md](x-thread.md) | X thread, 7 posts |
| [demo-script.md](demo-script.md) | 60-second demo video script, shot by shot |
| [share-list.md](share-list.md) | 10 places and people to share with, and why |
| [good-first-issues.md](good-first-issues.md) | Issues to file for new contributors |
| [repo-metadata.md](repo-metadata.md) | The repository's description and topics |
| [release-notes-v0.1.2.md](release-notes-v0.1.2.md) | Release notes for v0.1.2, with what was not verified |
| [release-notes-v0.1.0.md](release-notes-v0.1.0.md) | Release notes for v0.1.0, as published |

Before posting, check each draft against that day's README:

- `./starling demo` works from a fresh clone.
- The first sentence about Starling is the README's: "Starling lets you run several coding agents on one goal,
  working together. We call that swarm riding." You run the agents; Starling is not the one that runs them.
- Every mention of the demo says it replays a synthetic, scripted swarm. The social preview is labelled
  "Scripted demo replay".
- Starling's own numbers are the Commit0 pilot's, as [the results](../benchmark-results.md) give them: one run
  per setup, no win for the swarm, about four times the solo session's tokens and time, and a comparison that
  is not fair yet. Every other number is AMS's or METR's, labelled as theirs, with its own setting. Nothing
  says AMS's phases "measured best".
- The release notes say what was not verified, and each line there is still true that day. A line marked
  "not merged yet" is either merged and unmarked, or gone.
- The help-board story matches [METR's report](https://metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/):
  the agents were meant to be isolated, the board was unsanctioned, and Lex Fridman tells the folder story on #506.
- The repo at https://github.com/crimeacs/starling is public, private vulnerability reporting is on
  (Security > Private vulnerability reporting), and every link in these drafts opens. Until then, the
  `security/advisories/new` links in SECURITY.md, the code of conduct and the bug template return 404.
- A tagged release has matching, verifiable hcom binaries for the advertised macOS and Linux targets.
