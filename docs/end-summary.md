# The ended board

When a swarm ends, its board shows four lines in place of the cards. They are written for a person who was not
there, in the order a client reads a one-page answer.

| Line | What it says |
|---|---|
| Conclusion | The answer to the goal: what was delivered, its state, and who accepted it. Never a count of cards. |
| What it means | What you can do with it now, with a caveat only when the caveat changes what you do. |
| Why it holds | At most three findings: what was accepted and by whom, what was tried and dropped, what is unverified. |
| Do next | A decision for you, with the option Starling or the author recommends. Or "Nothing: it is done." |

Under line one is the delivered file's path. Click it to copy it. The page cannot open a local file for you.

"More" shows every citation, what the swarm cost, and the cards that were not verified. "Cards" shows the board.

On a narrow screen the card grows to the height of its four lines, past the board's frame, so nothing is cut and
"Do next" needs no scroll inside the card. The path shows as "…/" and the file's name, and a long name breaks
after "/" or "_", not inside a word. A click still copies the whole path, and "More" shows it.

## Where the answer comes from

Starling reads the answer from the journal, not from the count of cards. A swarm that rebuilds one slide nine
times ends with ten cards, and "8 of 10 verified" does not say whether there is a slide.

- The delivery is the last `CANDIDATE:` message that names the goal's file. If none names it, Starling takes the
  last one that names a file of the same kind (a `.pptx` for a goal that asks for one).
- Its state is the last `VERDICT:` on it from another bird, sent after it, on the same thread or as a reply to
  the candidate. When both messages give a sha256, they must share one.
- A verdict whose own line names another version ("ACCEPT: v1 is fine") is about that version, unless it gives
  the hash of this one.
- The card of the judged version is judged by that verdict, whichever card the board filed it under. The
  summary does not count it as unverified. The count in the board's head is the board's own and does not change.
- A goal that names no file has no file on the card. Starling then says what the board shows.

The board is headed "Finished" when that file was accepted and no card was worked on after the verdict. The
swarm's tab and the bar under the stage then say "Finished" too, without the count. Cards
left open from before the verdict are listed under "More" as earlier work. In every other case the board is
headed "Ended", and the number of cards that were not verified stays at the top of the summary.

When a card was worked on after the accept, line one does not say "Finished". It reads "Accepted by @judge: the
intro slide (IntroSlide.pptx, version 9b); later work on it was not judged.", and line two tells you to check
the file before you use it, because it may no longer be the accepted one.

## Who writes it

Starling writes the four lines itself the moment the swarm ends, from the journal and the board, with no model
call. The badge reads "From the board". A bird's summary replaces them:

- `./starling end` asks the lead or the integrator. A lead that runs `end` itself gets the request in that
  command's output; this is how an Antigravity lead is asked. Otherwise the request goes by message.
- If neither can be asked, Starling asks the listening bird with the most verified cards.
- A swarm the bridge ended because every bird had stopped has nobody to ask. Any bird of the swarm can still
  write the summary: `./starling summary --swarm <id> --template` prints the request.

The request gives the structure above, a good and a bad example, the board's facts, and the delivery Starling
found. The bird answers with `./starling summary --swarm <id> --conclusion … --means … --why … --next …` and
cites its evidence with `--evidence verdict:#<event>`, `test:#<event>`, `commit:<sha>` or `card:<id>`.

Starling checks every citation against the journal and git. It refuses a summary when:

- line one is a count, in figures or in the common words: "8 of 10 cards were verified", "most of the cards",
  "eight of ten cards", "all but two cards", "8/10 verified", "80% of the board is verified", "four fifths of
  the board". A figure about the thing itself ("30% smaller") is not a count,
- line one does not name the delivered file, when the journal or the goal names one,
- line one names a card id, a hash or an event number in place of the thing,
- a sentence is cut off, runs past 140 characters, or says "and 7 more".

A citation that does not resolve, or a count that differs from the board, marks the summary "Unverified".

## Birds the swarm does not list

A lead can hand a card to a bird of another swarm. That bird is tied to the goal when it wrote on the thread
of one of the board's cards between the goal's start and the swarm's end. Its messages on those threads are
part of the goal, its reports and commits can be cited, and its merges into main in that window are counted.
It may write the summary. It cannot be the outside check of it, because it worked on the goal.

## Known limits

- Two swarms that use the same thread name in the same hours see each other's messages on that thread.
- A card with no thread ties nobody, so work handed over without a card thread is not counted.
- A tied bird's merge into main inside the goal's window is counted even if it was made for its own swarm.
- For a goal that names no file, only a bird-written summary can name what was delivered.
- The count rule knows figures and the common words, not every wording: "eight of the ten were verified", with
  no "cards" or "board" in it, is taken.
- The count rule can refuse a good line: "all 17/17 render checks pass" and "done at 100% of the brief" read as
  counts of the board. The refusal quotes the words, and the count belongs in "Why it holds".
- Only the line that states the verdict is read for a version. "I have not opened v2" on the next line is not.
- A card of other work on the candidate's thread, last touched between the candidate and the verdict, is treated
  as judged by that verdict.
- A verdict line that names no version and gives no hash counts for the last version posted before it on the
  thread. Starling cannot tell which version the judge opened.
- A verdict line that mentions an earlier version before the one it judges ("unlike v9, v9b opens") is read as
  being about the earlier one when it gives no hash. The card then says nobody judged the last version.
- The path under line one is where Starling found the file, in the swarm's folder or the checkout. A file that
  is moved later is not followed.
