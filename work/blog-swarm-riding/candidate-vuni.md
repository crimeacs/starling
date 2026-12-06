# Candidate Vuni — Swarm Riding for Dummies

**Thesis / angle:** A swarm is useful when it buys independent judgment and parallel, bounded work—not merely more copies of one model; ride it in phases: define the finish line, explore separately, build together, then have an outsider test the result.

## Outline: answer all sixteen questions

1. **What a swarm is, and what it is for (Q1, Q9, Q14, Q15).** Define swarm vs one agent vs spawned subagents; explain separate contexts, parallel work, cross-review, and the cases where one capable agent is enough. Starling makes real Claude Code, Codex, and Antigravity sessions peers, with a shared board and direct handoffs.
2. **How to steer in Antigravity (Q2, Q10c).** User starts the swarm in Starling; the invoking harness is lead. Set goal and acceptance criteria, open board, dispatch bounded slices, inspect status, wait for replies, decide what is done. Clarify Antigravity’s official-app-only constraint.
3. **Topology and communication (Q3, Q10a, Q10b).** Explain lead-with-peers, peer-to-peer requests/handoffs, persistent harness sessions alongside each harness’s optional native subagents; topology changes by phase, not a fixed chain. Show shared hcom journal/board, targeted dispatch, open ask, handoff, reactive wait.
4. **Cost, models, and task fit (Q4, Q6, Q11, Q12, Q13).** Budget coordination as work; use 2–3 agents for a bounded hard task, more only for independently testable slices. Assign cheap models repeatable, verifiable subwork and keep stronger model/lead on decomposition and judgment; test equal-budget outcomes.
5. **Guardrails and failure modes (Q8).** Checklist before work, independent exploration, tests grounded in user goal, external judge, counterfactuals, stop/redelegate after repeated rejection. No regex patching by default; require evidence and review.
6. **Get started (Q5, Q16).** Clone/install, doctor, launch small scoped task, board, status, isolated worktrees and reviewed merge. Link to repo; explain alpha/platform prerequisites.
7. **Color (Q7).** Nod to “fabric/details,” then return to concrete choices.

## Draft answers (strongest four)

**Why five instead of one? (Q1/Q9/Q14/Q15)** A swarm can give you separate contexts for code, tests, and review, and let independent people notice different failure modes. That is a real advantage over one agent when the work can be split and checked; speed is only one possible benefit. It also costs more and can make the same mistake together, so a solo run remains the right baseline.

**How should I shape it? (Q3/Q10)** Don’t begin by drawing a long chain. Starling’s loop changes shape: run `./starling ams explore @nida @zeno --thread <slice> -- "<problem>"` independently, then `./starling ams prove @mako --thread <slice> --candidate "<winning design>" --artifact "<path>" -- "<build brief>"`, then give the artifact to an uninvolved judge with `./starling ams judge @zeno --thread <slice> --artifact "<path>" --check "<test + counterfactual>" -- "<submission>"`. The team needs a shared goal and check, not a preordained reporting chain.

**How do I communicate and steer? (Q2/Q10a/Q10c)** From the Starling checkout, `./starling up --swarm <slug> --label "<title>" --goal "<finished means>" --dir /path/to/repo` creates a swarm; `./starling board --swarm <slug>` opens its board and `./starling status --swarm <slug>` shows work and models. Route a bounded slice with `./starling dispatch @<handle> --thread <slice> --task "<task>" --artifact "<path>" -- "<context + acceptance check>"`, and use `./starling wait --from <handle> --thread <slice> --timeout 90` to wait for a reply. Starling’s repo says Antigravity runs only in Google’s official app; it is not wrapped in a terminal.

**Is there a ready-made harness? (Q5/Q16)** Starling is the repo to try: `git clone <repo-url> starling && cd starling`, then `./install.sh`, `./starling doctor`, and `./starling up --task "Add dark mode"`; `./starling board` shows the live board. For your own code, point `./starling up --swarm darkmode --dir ~/code/myapp --label "Dark mode" --goal "Persisted, tested toggle"` at it. Readiness has limits: macOS/Linux, Node 22.5+, git 2.38+, one logged-in harness, Rust for install; Linux is untested and Windows unsupported.

## When not to use a swarm (Q11/Q13)

Use one agent when the task is small, tightly coupled, or has no independent way to check progress. Every extra agent consumes tokens in its own context and creates messages, integration, and review work; ten agents negotiating can cost more than the task, and thousands of cheap agents can circle without escaping a bad premise. Start with two or three sharply scoped roles, set a budget, compare against one agent at equal total tokens, and stop when coordination exceeds accepted work. METR’s November 2026 Appendix J found mixed results against equal-token independent attempts; team size alone did not predict success.

## Devil’s advocacy

My angle could overstate the value of process: clean contexts and an outsider do not guarantee independent thinking or a correct test, and “phase-based” can become ceremony that burns tokens before a capable solo agent gets started. AMS results on 23 hard math problems are not a general promise for coding or everyday tasks; the post must describe Starling’s workflow as a practical hypothesis, not proven product uplift, and give readers a simple equal-budget solo comparison.
