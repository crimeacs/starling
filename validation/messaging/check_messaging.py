#!/usr/bin/env python3
"""Exercise a real hcom binary using disposable local identities, never agents.

No model CLI, credentials, network service, or user's hcom state is used.
The blocked-stdout test creates an exact interleaving, without timing sleeps.
Run against both the upstream release and a patched checkout; the lifecycle
regression is expected to fail on a vulnerable binary.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import sqlite3
import subprocess
import tempfile
import unittest


BINARY = None


class Fixture:
    def __init__(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="hcom-messaging-")
        self.root = Path(self.tmp.name)
        self.state = self.root / "state"
        self.env = {
            "PATH": "/usr/bin:/bin",
            "HOME": str(self.root / "home"),
            "HCOM_DIR": str(self.state),
            "HCOM_UPDATE_VERIFY": "1",
            "XDG_CONFIG_HOME": str(self.root / "config"),
            "XDG_CACHE_HOME": str(self.root / "cache"),
            "XDG_DATA_HOME": str(self.root / "data"),
            "XDG_STATE_HOME": str(self.root / "xdg-state"),
            "TMPDIR": str(self.root / "tmp"),
            "NO_COLOR": "1", "CI": "1", "LANG": "C.UTF-8",
        }
        for key in ("HOME", "TMPDIR"):
            Path(self.env[key]).mkdir(parents=True)
        self.sender = self.start()
        self.receiver = self.start()
        self.db = sqlite3.connect(self.state / "hcom.db", timeout=10)

    def run(self, *args):
        return subprocess.run(
            [BINARY, *args], env=self.env, cwd=self.root,
            stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=15,
        )

    def start(self):
        result = self.run("start")
        if result.returncode:
            raise RuntimeError(f"start failed: {result.stderr}")
        marker = re.search(r"\[hcom:([^\]]+)\]", result.stdout)
        if not marker:
            raise RuntimeError(f"missing start marker: {result.stdout}")
        return marker.group(1)

    def queue(self, text, **extra):
        data = {"from": self.sender, "text": text, "scope": "mentions",
                "mentions": [self.receiver], "delivered_to": [self.receiver],
                "sender_kind": "instance", "intent": "inform", **extra}
        cur = self.db.execute(
            "INSERT INTO events(timestamp,type,instance,data) VALUES(datetime('now'),'message',?,?)",
            (self.sender, json.dumps(data)),
        )
        self.db.commit()
        return cur.lastrowid

    def cursor(self):
        return self.db.execute("SELECT last_event_id FROM instances WHERE name=?", (self.receiver,)).fetchone()[0]

    def send(self, *extra):
        return self.run("send", "--name", self.receiver, "@" + self.sender, *extra, "--", "reply")

    def blocked_send(self):
        writer, reader = socket.socketpair()
        writer.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 4096)
        reader.settimeout(15)
        child = subprocess.Popen(
            [BINARY, "send", "--name", self.receiver, "@" + self.sender, "--", "reply"],
            env=self.env, cwd=self.root, stdin=subprocess.DEVNULL,
            stdout=writer, stderr=subprocess.PIPE,
        )
        writer.close()
        first = reader.recv(1)
        if not first:
            raise RuntimeError("writer exited before reaching output")
        return child, reader, first

    @staticmethod
    def drain(child, reader, first):
        try:
            chunks = [first]
            while data := reader.recv(65536):
                chunks.append(data)
            child.wait(timeout=15)
            error = child.stderr.read().decode()
            return child.returncode, b"".join(chunks).decode(), error
        finally:
            reader.close()
            if child.poll() is None:
                child.kill()
                child.wait()
            child.stderr.close()

    def close(self):
        self.db.close()
        self.tmp.cleanup()


class MessagingTests(unittest.TestCase):
    def setUp(self):
        self.h = Fixture()
        self.addCleanup(self.h.close)

    def test_delayed_output_cannot_ack_replacement_incarnation(self):
        h = self.h
        before = h.cursor()
        for i in range(51):
            h.queue(f"sentinel-{i:03}-" + "x" * 8192)
        child, reader, first = h.blocked_send()
        self.assertEqual(h.cursor(), before)
        old = h.db.execute("SELECT created_at FROM instances WHERE name=?", (h.receiver,)).fetchone()[0]
        # Match stop/resume's relevant state transition: same identity, new row.
        h.db.execute("DELETE FROM instances WHERE name=?", (h.receiver,))
        h.db.execute("INSERT INTO instances(name,created_at,tool,status,last_event_id) VALUES(?,?,'adhoc','listening',?)", (h.receiver, old + 1, before))
        h.db.commit()
        code, out, error = h.drain(child, reader, first)
        self.assertIn("sentinel-000-", out)
        self.assertEqual(h.cursor(), before, "old output silently acknowledged the resumed participant's inbox")
        self.assertNotEqual(code, 0, "invalid acknowledgement must be surfaced")
        self.assertIn("stopped or replaced", error)

    def test_delayed_output_never_rewinds_newer_reader(self):
        h = self.h
        ids = [h.queue(f"sentinel-{i:03}-" + "x" * 8192) for i in range(51)]
        child, reader, first = h.blocked_send()
        h.db.execute("UPDATE instances SET last_event_id=? WHERE name=?", (ids[-1], h.receiver))
        h.db.commit()
        code, _, error = h.drain(child, reader, first)
        self.assertEqual(code, 0, error)
        self.assertEqual(h.cursor(), ids[-1])

    def test_broken_output_keeps_messages_unread(self):
        h = self.h
        h.queue("must-survive-broken-output")
        before = h.cursor()
        writer, reader = socket.socketpair()
        reader.close()
        try:
            result = subprocess.run(
                [BINARY, "send", "--name", h.receiver, "@" + h.sender, "--", "reply"],
                env=h.env, cwd=h.root, stdin=subprocess.DEVNULL, stdout=writer,
                stderr=subprocess.PIPE, timeout=15,
            )
        finally:
            writer.close()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(h.cursor(), before)
        # A failure while receiving does not undo the outgoing send. A caller
        # must not interpret this nonzero exit as permission to resend blindly.
        sent = h.db.execute(
            "SELECT COUNT(*) FROM events WHERE type='message' AND json_extract(data,'$.from')=? AND json_extract(data,'$.text')='reply'",
            (h.receiver,),
        ).fetchone()[0]
        self.assertEqual(sent, 1)
        self.assertIn("must-survive-broken-output", h.send().stdout)

    def test_capped_batch_does_not_skip_other_senders(self):
        h = self.h
        ids = [h.queue(f"marker-{i:03}-end", **{"from": h.sender if i % 2 else "child-example"}) for i in range(103)]
        outputs = []
        for end in (49, 99, 102):
            result = h.send()
            self.assertEqual(result.returncode, 0, result.stderr)
            outputs.append(result.stdout)
            self.assertEqual(h.cursor(), ids[end])
        all_output = "".join(outputs)
        for i in range(103):
            self.assertEqual(all_output.count(f"marker-{i:03}-end"), 1)

    def test_remote_reply_uses_origin_device_not_colliding_local_id(self):
        h = self.h
        local = h.queue("local", thread="local-thread")
        remote = h.queue("remote", thread="remote-thread", _relay={"id": local, "short": "BOXE", "device": "fixture-device"})
        result = h.send("--json", "--reply-to", f"{local}:BOXE")
        self.assertEqual(result.returncode, 0, result.stderr)
        event_id = json.loads(result.stdout)["event_id"]
        data = json.loads(h.db.execute("SELECT data FROM events WHERE id=?", (event_id,)).fetchone()[0])
        self.assertEqual(data["reply_to_local"], remote)
        self.assertEqual(data["thread"], "remote-thread")
        self.assertEqual(data["reply_to"], f"{local}:BOXE")

    def test_json_send_does_not_consume_inbox_before_explicit_receive(self):
        h = self.h
        incoming = h.queue("ui-inbox-must-stay-unread")
        before = h.cursor()
        # UI observation runs without an agent identity and reads the journal,
        # not the native agent's consumptive listen cursor.
        observed = h.run("events", "--type", "message", "--full", "--last", "10")
        self.assertEqual(observed.returncode, 0, observed.stderr)
        events = [json.loads(line) for line in observed.stdout.splitlines()]
        self.assertTrue(any(event["id"] == incoming for event in events))
        self.assertEqual(h.cursor(), before)
        sent = h.send("--json")
        self.assertEqual(sent.returncode, 0, sent.stderr)
        receipt = json.loads(sent.stdout)
        self.assertEqual(receipt["delivered_to"], [h.sender])
        self.assertIsInstance(receipt["event_id"], int)
        self.assertNotIn("ui-inbox-must-stay-unread", sent.stdout)
        self.assertEqual(h.cursor(), before)
        received = h.run("listen", "--name", h.receiver, "--json", "--timeout", "0")
        self.assertEqual(received.returncode, 0, received.stderr)
        message = json.loads(received.stdout)
        self.assertEqual(message["event_id"], incoming)
        self.assertEqual(message["reply_id"], str(incoming))
        self.assertEqual(message["text"], "ui-inbox-must-stay-unread")
        self.assertEqual(h.cursor(), incoming)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    BINARY = str(Path(args.binary).resolve())
    with open(BINARY, "rb") as binary_file:
        binary_sha256 = hashlib.file_digest(binary_file, "sha256").hexdigest()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(MessagingTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    with open(BINARY, "rb") as binary_file:
        binary_unchanged = binary_sha256 == hashlib.file_digest(binary_file, "sha256").hexdigest()
    failures = {test.id(): detail for test, detail in result.failures + result.errors}
    names = unittest.defaultTestLoader.getTestCaseNames(MessagingTests)
    report = {
        "binary": BINARY, "binary_sha256": binary_sha256,
        "binary_unchanged_during_run": binary_unchanged,
        "tests_run": result.testsRun, "successful": result.wasSuccessful() and binary_unchanged,
        "scope": "Actual hcom CLI, disposable SQLite state, no agent/model processes. Not a Mac benchmark.",
        "checks": [{"name": name, "status": "failed" if f"__main__.MessagingTests.{name}" in failures else "passed"} for name in names],
        "failures": failures,
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2) + "\n")
    raise SystemExit(not report["successful"])
