#!/usr/bin/env python3
"""50 real hcom adhoc identities; no coding agents and no capacity benchmark."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import check_messaging as checks


def campaign(binary, roots=50, messages_per_root=3, workers=8):
    checks.BINARY = str(Path(binary).resolve())
    h = checks.Fixture()
    try:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            names = [h.sender, h.receiver] + list(pool.map(lambda _: h.start(), range(roots - 2)))
            assert len(set(names)) == roots, "concurrent registrations collided"
            plans = [(name, index) for index in range(messages_per_root) for name in names]

            def send(plan):
                name, index = plan
                text = f"route/{name}/{index}"
                thread = f"lane-{name}"
                result = h.run("send", "--from", "fixture-controller", "--json", "--thread", thread, "@" + name, "--", text)
                assert result.returncode == 0, result.stderr
                receipt = json.loads(result.stdout)
                assert receipt["delivered_to"] == [name], receipt
                return name, receipt["event_id"], text, thread

            sent = list(pool.map(send, plans))
            ids = [event for _, event, _, _ in sent]
            assert len(ids) == len(set(ids)) == roots * messages_per_root
            expected = {
                name: {(event, text, thread) for recipient, event, text, thread in sent if recipient == name}
                for name in names
            }

            def receive(name):
                result = h.run("listen", "--name", name, "--json", "--timeout", "0")
                assert result.returncode == 0, result.stderr
                messages = [json.loads(line) for line in result.stdout.splitlines()]
                assert len(messages) == messages_per_root, (name, messages)
                actual = {(m["event_id"], m["text"], m["thread"]) for m in messages}
                assert actual == expected[name], (name, actual, expected[name])
                assert all(m["reply_id"] == str(m["event_id"]) for m in messages)
                return name

            received = list(pool.map(receive, names))
        for name in names:
            cursor = h.db.execute("SELECT last_event_id FROM instances WHERE name=?", (name,)).fetchone()[0]
            assert cursor == max(event for event, _, _ in expected[name])
        return {
            "successful": True,
            "binary": checks.BINARY,
            "registered_adhoc_identities": len(names),
            "coding_agent_processes": 0,
            "native_descendants": 0,
            "messages_sent": len(sent),
            "distinct_durable_event_ids": len(set(ids)),
            "inboxes_with_exact_recipient_thread_and_reply_id_match": len(received),
            "max_concurrent_cli_commands": workers,
            "scope": "Real Linux hcom CLI and SQLite routing; no provider runtime, model calls, throughput result, or Mac capacity claim.",
            "checks": ["concurrent unique registration", "exact recipient receipt", "unique durable event IDs", "exact inbox ownership", "thread association", "reply ID association", "cursor at last received event"],
        }
    finally:
        h.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    result = campaign(args.binary)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))
