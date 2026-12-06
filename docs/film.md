# Swarm Riding for Dummies (58 s)

<img src="assets/film-poster.jpg" width="300" alt="Film poster: the Starling board with the first command card">

<!-- RELEASE: attach film/swarm-riding/out/final-web.mp4 here (drag into the GitHub editor, or a release asset)
     final.mp4 sha256 db6950b5212f7ba5db09ebc94999a87783dc0d9915261b45cfffb3b7c5889bc7 -->
*Video link goes here at release.*

A practical guide to riding an AI agent swarm, in six steps, each shown with the real Starling command and
the real board doing it:

1. **Start it.** `./starling up --task "Make a 60-second film"`: every agent appears on the board.
2. **Write the goal and what "finished" means** (`PROJECT_ROOM.md`). Agents that invent their own test spread
   wrong assumptions ([METR, Nov 2026, Appendix J](https://metr.org/blog/2026-11-20-q4-2026-capability-update/)).
3. **Explore apart.** `./starling ams explore @hone @riko`: copying a peer every turn tripled matching wrong
   answers, 11% to 33% of agent pairs ([AMS](https://agent-sciences.org/blog/ams/)).
4. **Pick the winner and build it.** `./starling ams prove`: the builders get the winner only, not the noise.
5. **An outside judge checks it, and you plant one mistake in a copy.** `./starling ams judge`: if the
   planted mistake is not caught, the check is broken. On the 23 hardest ArXivMath research problems, steps 3
   to 5 took a swarm from 35% to 78% (AMS).
6. **Stuck? Ask the board out loud.** `./starling ask`: anyone free can pick it up.

The film was made this way, by a Starling swarm (Claude Code and Codex birds, an outside judge). The judge
was shown two cuts, one with a planted wrong number (87% instead of 78%), caught it, and accepted the final cut. Script, review notes and
build tools: `film/swarm-riding/`.
