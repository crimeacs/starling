# Lead decision (2026-12-04): committed candidate

Base: candidate-guru.md (explicit journaled end + settleBoard). Merged from candidate-lipe.md: a durable end record tied to
the goal epoch (survives bridge restart and roster cleanup; non-default swarm must not vanish once ended), the same final
board in SSE snapshots AND offline `./starling status`, replay frames keep their historical board.

Spec:
1. `./starling end --swarm <id> [--reason "..."]`: idempotent; journals a SWARM-END event and writes runtime/swarm-ends.json
   (swarm, goal-epoch/run id, end time, source=operator|auto, event fence, final board). Leaves every process untouched;
   its receipt lists members still active/unknown.
2. settleBoard on end: Done only if verified; Review/Doing -> "Closed · unverified"; Todo -> "Closed · not started";
   AMS phase 'ended' (no Backtrack); headline "Ended", % = verified share on a settled bar.
3. Auto-end (secondary): only when every enrolled member's CURRENT incarnation has a matching terminal event. Never while
   any bird is listening/active. mmof today must NOT auto-end (kiri, sora listening).
4. Tests: fixture shaped like mmof (counterfactual: one member still listening -> stays open); explicit end -> settled;
   restart/roster-removal -> still Ended; ./starling verify.
Out of scope (follow-up): guru root cause 6 (status reports classified as findings / accepts on sibling cards), 7.
