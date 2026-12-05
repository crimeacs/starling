#!/usr/bin/env python3
"""Probe real hcom event-follow/resume without consuming a participant inbox.

Uses only disposable SQLite state and owned hcom follower processes. The
receiver is a synthetic Codex-labeled row; no native agent or inference runs.
Database-reset behavior is intentionally outside this execution probe.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import selectors
import subprocess
import time

import check_messaging as checks


def fingerprint(binary):
    with open(binary, "rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def stop_owned(child):
    if child.poll() is None:
        child.terminate()
    try:
        child.communicate(timeout=3)
    except subprocess.TimeoutExpired:
        child.kill()
        child.communicate(timeout=3)


def read_until(child, event_id):
    seen = []
    pending = b""
    deadline = time.monotonic() + 5
    with selectors.DefaultSelector() as selector:
        selector.register(child.stdout, selectors.EVENT_READ)
        while time.monotonic() < deadline:
            ready = selector.select(max(0, deadline - time.monotonic()))
            if not ready:
                break
            data = os.read(child.stdout.fileno(), 65536)
            if not data:
                raise AssertionError(f"event follower closed before event {event_id}")
            pending += data
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                if not line:
                    continue
                event = json.loads(line)
                seen.append(event)
                if event.get("id") == event_id:
                    return seen
    raise AssertionError(f"event {event_id} not observed within five seconds; seen={seen}")


def probe(binary):
    checks.BINARY = str(Path(binary).resolve())
    digest = fingerprint(checks.BINARY)
    h = checks.Fixture()
    children = []
    try:
        h.db.execute("UPDATE instances SET tool='codex' WHERE name=?", (h.receiver,))
        h.db.commit()
        inbox_before = h.cursor()
        start_cursor = h.db.execute("SELECT MAX(id) FROM events").fetchone()[0]

        def follow(after):
            child = subprocess.Popen(
                [checks.BINARY, "events", "--follow", "--full", "--after-id", str(after), "--type", "message"],
                env=h.env, cwd=h.root, stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            )
            children.append(child)
            return child

        def send(text):
            sent = h.run("send", "--from", "observer-probe", "--json", "@" + h.receiver, "--", text)
            assert sent.returncode == 0, sent.stderr
            receipt = json.loads(sent.stdout)
            assert receipt["delivered_to"] == [h.receiver], receipt
            return receipt["event_id"]

        first_follower = follow(start_cursor)
        first_id = send("observer-first")
        first_events = read_until(first_follower, first_id)
        assert first_events[-1]["data"]["text"] == "observer-first"
        assert h.cursor() == inbox_before, "event observation consumed the participant inbox"
        stop_owned(first_follower)

        # The next event arrives while the UI is disconnected. Its durable ID
        # must be replayable from the UI's saved cursor, without replaying old work.
        second_id = send("observer-after-reconnect")
        second_follower = follow(first_id)
        second_events = read_until(second_follower, second_id)
        second_seen = [event["id"] for event in second_events]
        assert all(event_id > first_id for event_id in second_seen), second_seen
        assert first_id not in second_seen, second_seen
        assert second_events[-1]["data"]["text"] == "observer-after-reconnect"
        assert h.cursor() == inbox_before, "restarted observer consumed the participant inbox"
        assert fingerprint(checks.BINARY) == digest, "binary changed during probe"
        return {
            "successful": True,
            "binary": checks.BINARY,
            "binary_sha256": digest,
            "binary_unchanged_during_run": True,
            "command_pattern": "hcom events --follow --full --after-id <saved-id> --type message",
            "inbox_cursor_before": inbox_before,
            "inbox_cursor_after": h.cursor(),
            "initial_ui_cursor": start_cursor,
            "first_event_id": first_id,
            "resumed_ui_cursor": first_id,
            "second_event_id": second_id,
            "first_observed_ids": [event["id"] for event in first_events],
            "after_reconnect_observed_ids": second_seen,
            "checks": ["sent event observed", "inbox cursor unchanged", "disconnected-period event observed after resume", "old event not replayed"],
            "scope": "Actual Linux hcom follower and disposable synthetic Codex-labeled row. No native agent process, inference, Mac execution, or performance claim.",
            "database_reset_tested": False,
        }
    finally:
        for child in children:
            if child.poll() is None:
                stop_owned(child)
        h.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    result = probe(args.binary)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))
