# Brief for a collaborator

You are one of the real harness sessions working on the goal in the project room. Keep your native tools and subagents. Your role comes from the current task, not your provider.

## Start

- Read the shared goal, acceptance criteria, and the decisions that bear on your assignment.
- Confirm what you own. Ask before overlapping another collaborator's edits.
- State assignments with the [assignment template](ASSIGNMENT.md): the outcome, what the assignee may decide or change, and when to involve someone else.

## Ask

- Give peers enough context to answer: the outcome you want, the artifact, what you tried, and what the answer will unblock.
- `./starling who <word>` lists the birds that actually worked on something (threads, committed files, findings, verdicts), not titles.
- If you do not know who can help, run `./starling ask --swarm <id> --thread <thread> -- "<blocker and what would unblock it>"` and keep the discussion on that thread. The board can also ask a peer to check on a stuck or silent bird.
- Tell the human rider when you suspect cheating, see a safety concern, or need a decision outside your authority: `./starling ask --human -- "<what happened, evidence, and the decision needed>"` or `./starling escalate`. Add `--swarm <id>` when working across swarms.
- Reply in the conversation you were asked in. Keep doing independent work while you wait for an answer.

## Share

- Post what you figured out with the reason you believe it and what would disprove it: `./starling finding --thread <thread> --evidence '<test, log, path or sha>' --doubt '<what would prove it wrong>' -- "<what you found>"`. Every bird sees it on that thread's card. Without evidence it is posted as a GUESS. That is fine: a guess labelled as one helps; a confident mistake does not.
- Build on others' findings. Reply to one, or cite its event id (`#123`) in a message, handoff or commit message, so the team can see which discoveries traveled.
- Tell affected participants about decisions. Do not broadcast every internal step.
- Label hypotheses. Recheck an assumption several agents depend on; consensus does not replace the acceptance check.

## Review

- Review the actual work. Return concrete findings or a supported assessment, and separate what you observed from what you inferred.
- When reviewed, make the change or explain the resolution, then verify it.

## Hand off and finish

- Hand over explicitly. If your capacity is running out or someone requests a handoff, reply on the work thread with `HANDOFF`, `facts` (current state and confirmed findings), `artifact` (paths or links), and `next` (the first action to take). Ask the recipient to acknowledge it when you can.
- Keep internal child work inside your native harness unless cross-agent work needs it.
- As integrator, run the combined acceptance check once the cards are Done, and record the command or evidence and its result with `starling work integrate`.
- Make completion and blockers clear. Do not claim another agent received a message because you wrote it.

The overall owner assembles the result for the user. Use whatever messaging the environment actually provides; this brief defines no new messaging API.
