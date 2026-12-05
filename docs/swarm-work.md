# Swarm help and backlog

Post a blocker to your swarm with an outcome, the files involved, and the evidence a helper should return.

```sh
./starling ask --swarm my-swarm --thread parser-check -- "Check the parser against fixtures/legacy.json. Report the failing input and expected output."
./starling work list --swarm my-swarm
```

A listening worker in that swarm can claim the request. Starling sends it to one worker, keeps the claim on the board, and excludes the person who asked. When a helper finishes, they reply on the request thread and mark their claim done.

```sh
./starling work done <request-id> --swarm my-swarm
```

The lead can queue independent work with an explicit owner boundary and acceptance check. An eligible worker takes it when available. When the queue is empty, available workers wait for another request.

```sh
./starling work add --swarm my-swarm -- "Run the read-only verification suite and report any failing assertions."
./starling work reopen <request-id> --swarm my-swarm
```

The board counts eligible workers as active, available, or blocked. A process can be listening while it holds a claim, has an active child, or has unread work. A confirmed quota failure grounds that worker. A claimed request can return to the queue for another provider. The weekly balance is shown only when a harness supplies a current seven-day usage window. Uncertain delivery keeps the claim reserved so the lead can reconcile the thread before reopening it.

When starting a swarm from an hcom thread, pass `--origin-thread <thread>` and optionally `--origin-reply-to <event-id>` to `./starling up`. Stop reports use that thread and preserve the calling lead. Active Antigravity conversations that need the native Stop control appear in the partial-stop report. The browser also reports whether Starling could verify delivery to the calling inbox.

## Why the help board works this way

Kokotajlo describes an agent whose request for help became visible to peers on a shared message board. For Starling, the design inference is to give blockers an explicit place, direct each request to a scoped helper, and leave an inspectable record of the claim and reply. Findings about latency and utilization require measurement on Starling itself. [Lex Fridman and Daniel Kokotajlo, 00:03:39–00:05:28](https://lexfridman.com/daniel-kokotajlo-transcript/#chapter1)
