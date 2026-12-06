# Coverage: audience questions -> post headings (v4 essay, 20 questions)

Post: `docs/blog/swarm-riding-for-dummies.md`. Questions: `QUESTIONS.md` (refetched 2026-12-06). Headings are quoted exactly.

| Q | Heading | How it is answered |
|---|---|---|
| Q1 | "It sounds like managing a team, because it is" | Why a team at all: what one agent can't do for itself; about a third of nearly 300 verdicts between birds were rejections; Lawrence & Lorsch; AMS 35% -> 78%. |
| Q2 | "Leading from Antigravity" "What the rider does" | Antigravity lead flow (/starling-swarm, up, board, background wait) and its limit (acts only while a turn runs); the rider's three moments. |
| Q3 | "Give each agent a clear job" "Leave room for different approaches" "Decide who brings the work together" | Models default to boss/subordinate; a longer chain is not the answer (7 in 10 of our threads had 2-3 participants); specify owner, checker and integrator. |
| Q4 | "Where the tokens actually go" "Spend them where they count" | 97.9% of 3.83B tokens are context re-read; caching cut cost ~11x and re-reading was still half; a hard maths change goes to one agent on the strongest model. |
| Q5 | "Riding with Starling" | Starling v0.1.0 as the ready-made setup: demo, install, doctor, first ride. |
| Q6 | "Spend them where they count" | Cheap models run small checked jobs in a cascade (Minions 87% vs 97.9%); we have not measured them ourselves. |
| Q7 | "It sounds like managing a team, because it is" | The joke (it depends) is taken seriously: it depends on how you manage it. |
| Q8 | "Decide who brings the work together" "When there is no test to pass" | Kerr, Goodhart, specification gaming; the builder does not own the check; test the check; agents that could flag a task cheated less (54% -> 9%); reviewed-sha merges. |
| Q9 | "It sounds like managing a team, because it is" | Definition of a swarm, a bird and the rider, then why it helps. |
| Q10 | "Under the hood" "Know whom to ask" "Give each agent a clear job" | One local SQLite journal, hook delivery, three channels; ask, escalate, who, status, board; persistent birds vs short-lived subagents. |
| Q11 | "Leave room for different approaches" "Where the tokens actually go" "When one agent is enough" | Overcommunication (METR, AMS 11% -> 33%); communication 16.6% of tokens; in a 21-bird swarm only 32 of 210 pairs ever messaged directly; start with two birds. |
| Q12 | "Spend them where they count" | A strong model plans, cuts and judges; cheap models run small jobs with a check; only failures go up; cheap models never review each other. |
| Q13 | "Spend them where they count" "When one agent is enough" | More attempts help only with an outside check (15.9% -> 56% with tests; voting plateaus); self-repair is bottlenecked; teams +80.8% on separable work, -70.0% on sequential work. |
| Q14 | "It sounds like managing a team, because it is" | One vs five: not speed, but a clean memory per job and review by someone else. |
| Q15 | "It sounds like managing a team, because it is" | The code/tests/review split is adopted, backed by our own numbers (about a third of nearly 300 verdicts were rejections), and tied to differentiation and integration. |
| Q16 | "Riding with Starling" | Public repo github.com/crimeacs/starling (v0.1.0), clone + demo + first ride. |
| Q17 | "Spend them where they count" | Two sentences: a budget phone holds a few thousand tokens of context against our 193,000 per call; no coding swarm, but small checked jobs under a strong model. |
| Q18 | "When there is no test to pass" | Six mechanics from the film, the token rule and this post: a scripted floor, an outside judge, defects with evidence, a planted mistake, blind labels with agreement, every catch becomes a rule. Taste stays human. |
| Q19 | "Spend them where they count" | Starling does not run local models today; the published local + cloud pattern (Minions); the limit is context; our real hybrid trouble was quota across providers. |
| Q20 | "Under the hood" | A message is a row in one local SQLite database, delivered by the recipient tool's hook; no enforced hierarchy; messages carry pointers, files carry content, git carries code. |
