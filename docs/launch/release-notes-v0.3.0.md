# Starling v0.3.0

Starling now chooses a worker count when you launch a swarm from the terminal or the board. A goal such as
“review 8 reports in parallel” requests eight workers. A goal with no clear split starts with two until
the lead breaks it into independent assignments.

- Once the lead has queued the ready work, `starling up --ready queue --antigravity 0` in the swarm folder
  reads the live work queue and adds missing workers. For a planned wave, use `--ready N` with its total
  number of ready assignments. The lead can repeat this as dependencies finish.
- Automatic sizing spreads work across eligible Claude Code and Codex providers and targets a maximum of
  24 workers besides the lead. The existing provider flags let the operator set exact counts. An optional
  Antigravity peer is separate. Codex starts large flocks in batches of up to ten.
- Starling counts existing workers before launching more and checks which swarm owns them. Workers started by `up` in the home swarm
  get the tag the scheduler uses to deliver queued work. On upgrade, existing untagged home workers
  can finish their direct assignments. Automatic queue sizing can start tagged workers beside them.

The estimator uses the wording of the goal and the work the lead has made ready. A larger flock requires
independent assignments to put its workers to use. Throughput and cost depend on the workload and were
not benchmarked for this release.
