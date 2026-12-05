# Swarm Riding for Dummies

60-second vertical 9:16 film. Live Flock Stage from frame zero. Use short command cards. The cards show example commands for a film task. Viewers run them from the Starling directory with their own agent handles, thread, and file paths.

| Beat | Exact VO | On-screen command card | Capture needed | Sky shot |
| --- | --- | --- | --- | --- |
| 1 · 00.0–01.8 | Run your first AI swarm. | — | Open on the live `swarmfilm` board in motion, with the named birds and a real task visible. | — |
| 2 · 01.8–11.0 | Write one goal and a “Finished means” checklist. Start Starling and open Flock Stage. The checklist tells everyone what passes. | `PROJECT_ROOM.md` · `## Goal` · `## Finished means`<br>`./starling up --task "Cut a short film"` | Open the Goal pill to show the one-minute brief and real checklist. Place the film title over the moving stage from 3.2–5.0 seconds, then show the launch command. | — |
| 3 · 11.0–17.7 | Send two agents the same brief with Explore. Their separate proposals give you a real choice. | `./starling ams explore @hone @riko --thread cut -- "Pitch a film"` | In Inspector → Activity, cut between the two independently submitted `CANDIDATE:` messages, with Claude Code and Codex visible. Use the v2 script thread in the recording. | — |
| 4 · 17.7–25.0 | Pick one. Run Prove and send just that plan. Watch the team build it together so work stays focused. | `./starling ams prove @hone @riko --thread cut --candidate "Board-first guide" -- "Build the cut"` | Replay or Inspector on the lead's real Prove dispatch. Show the chosen candidate name, then the film tasks moving into Doing. Update the example candidate name to the actual winner for the final card. | — |
| 5 · 25.0–36.4 | Run Judge with someone outside the build. Give them a clean copy and one with a hidden mistake. Their verdict shows whether the check catches it. | `./starling ams judge @filmjudge --thread cut --artifact out/dryrun.mp4 --check "Audit both cuts against Finished means" -- "Review this cut and out/planted.mp4"` | In Inspector → Antigravity, expand the actual film-cut finding where the judge catches the planted mistake. Land on the verdict. | — |
| 6 · 36.4–46.3 | Use Ask when blocked. The request goes on the board, so anyone can help. Hand off with the facts and the next step. | `./starling ask --thread cut -- "Need the goal checklist"`<br>`./starling handoff @riko --thread cut --facts "Checklist restored" --next "Record the goal" -- "Goal shot"` | In Inspector → Activity, show Codex asking for the missing checklist and the observed response confirming its restoration. If a real structured handoff is available, cut to its facts and next step on the recipient's bird. | — |
| 7 · 46.3–54.7 | Stuck twice? Redelegate to a fresh agent using a different tool. Watch the owner change so the work can move. | `./starling ams redelegate @hone --thread cut -- "Take over the blocked shot"` | Replay the blocked slice and its real reassignment between agents from different tools. If this swarm has no such event, show the real handoff evidence from the previous beat and leave the redelegation card as an instruction. | — |
| 8 · 54.7–60.0 | This film was made this way. Get Starling from the link in the description. | `Get Starling · Link in description` | Play the later `swarmfilm` replay through judging and production, then match-cut while the stage is moving. | Rising dusk flock for the last two seconds. Cut within 0.75 seconds of the final word. |

## Captures to record

1. Live board opener with the film task and named harness birds.
2. Goal pill opening with the full `Finished means` checklist.
3. Inspector Activity on the two separate v2 candidate submissions.
4. Prove dispatch on the winning v2 candidate and the corresponding build tasks in Doing.
5. Antigravity Inspector on the recorded finding in the planted film cut, once it arrives.
6. Codex help request and response about the missing checklist. Capture a structured handoff if one occurs.
7. Replay of the actual cross-tool owner change if a two-strike redelegation occurs.
8. Closing replay through the latest recorded production and judging events.

The release description needs the lead-approved Starling distribution link. Use the same install directory as the command examples.

I first considered opening on a terminal typing the whole launch command. That would spend the hook asking a newcomer to read flags before seeing what the tool does. The live board gives them the result first, and each command appears alongside the corresponding state.

**Fallback**  
Teach from the same Goal popover throughout. Start with one concrete test from the checklist and return to the board after each command to show how the test moves from a draft requirement to a verified result.

CANDIDATE: Run a Starling swarm by showing each command alongside the real board state it produces as this film moves from goal to judged cut.
