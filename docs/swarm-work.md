# Swarm help and backlog

Any bird can post a blocker to its swarm. Name the outcome you need, the files involved and the evidence the
helper should bring back:

```sh
./starling ask --swarm my-swarm --thread parser-check -- "Check the parser against fixtures/legacy.json. Report the failing input and expected output."
./starling work list --swarm my-swarm
```

Starling sends the request to one listening worker in the swarm, never to the one who asked, and keeps the claim
on the board. The helper replies on the request thread and closes the claim:

```sh
./starling work done <request-id> --swarm my-swarm
```

Stalls, alerts to the rider and capacity handoffs are covered in [Help board](help-board.md).

## Queueing work

The lead can also queue independent work for whoever is free. Give each item an explicit owner boundary and an
acceptance check. The next available eligible worker takes it, and an empty queue leaves workers waiting for the
next request. To send a claimed request back to the queue for another worker, reopen it:

```sh
./starling work add --swarm my-swarm -- "Run the read-only verification suite and report any failing assertions."
./starling work reopen <request-id> --swarm my-swarm
```

## What the board counts

The board counts eligible workers as active, available or blocked. A worker that is listening but holds a claim,
has an active child or has unread work counts as active, not available. A confirmed quota failure grounds the
worker, and the request it had claimed can return to the queue for another provider. If Starling cannot confirm
that a request was delivered, the claim stays reserved until the lead reconciles the thread and reopens it. The
weekly balance appears only when a harness reports a current seven-day usage window.

## Starting a swarm from an hcom thread

Pass `--origin-thread <thread>`, and optionally `--origin-reply-to <event-id>`, to `./starling up`. Stop reports
then go to that thread and keep the calling lead. The partial-stop report lists active Antigravity conversations
that need the native Stop control, and the browser shows whether Starling could verify delivery to the calling
inbox.
