# Council benchmark: planted mistakes from Starling's own history

Built for work/council (llm-council study). Owner: @nase. Shared by `ams judge --panel` (@nase) and `ams review` (@luto).

- `spec.mjs`: 14 real commits (cases). For each, the clean candidate is the commit's own diff, and two plants are
  the same diff with exactly one defect planted in the code it adds. This file is the answer key's source.
- `build.mjs`: writes `variants/<opaque id>.patch` (42 = 14 clean + 28 plants), `cases.json` (task statement, base
  commit, author, tests; no answers) and `answer-key.json` (kind, plant defect file:line and description, split).
- `run.mjs <arm>`: runs one arm over every variant in a history-less snapshot (git archive of the base commit plus
  the variant as an uncommitted diff), so a judge cannot read the shipped commit from git history.
  Arms: `verify` (./starling verify alone), `named-claude` (today's judge prompt, author named), `blind-claude`,
  `blind-codex` (author removed, AUTHOR-GUESS line asked). The panel arm is computed from the two blind arms
  (each judge dispatched apart; unanimous ACCEPT; missing or unparsed = not accepted).
- Split by case (grouping unit): odd case numbers = dev, even = test. Nothing is fit on these numbers; the panel
  rule (unanimous) was fixed before any run.

The answer key was committed before any arm ran. Clean variants are shipped code, not proven bug-free: a clean
variant judged REJECT is adjudicated by hand and reported.

On 2026-12-06 nine patches were scrubbed of text that names one machine or an internal project (`build.mjs`
`scrubPatch`): the section text of two hunk headers, and one leading context line in six hunks. No added or
removed line changed, and the nine `patch_sha256` values in the key were rebuilt. Only canaries and partial runs
existed by then, and none is counted. `node bench/council/key.test.mjs` checks that every patch matches the key
and that the bench carries no such text. With `--history` it also checks that `build.mjs` rebuilds the same
bytes from git history and that each scrubbed patch applies to the same tree as before (slow: a few hundred git
calls). No arm has been run to completion: there is no result yet.
