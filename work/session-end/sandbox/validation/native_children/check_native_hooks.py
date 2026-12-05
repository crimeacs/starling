#!/usr/bin/env python3
"""Exercise a real hcom binary's hook handlers with isolated, synthetic payloads.

This never runs a model CLI. Payload-level findings are not proof that a given
provider emits that payload or inherits those environment variables on a Mac.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile
import time
import unittest

BINARY = None


class Fixture:
    def __init__(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="hook-fixture-", dir=Path(__file__).parent)
        self.root = Path(self.tmp.name)
        for part in ("home", "tmp"):
            (self.root / part).mkdir()
        self.env = {
            "PATH": "/usr/bin:/bin", "HOME": str(self.root / "home"),
            "HCOM_DIR": str(self.root / "state"), "HCOM_UPDATE_VERIFY": "1",
            "TMPDIR": str(self.root / "tmp"), "NO_COLOR": "1", "CI": "1",
        }
        self.run("start")
        self.db = sqlite3.connect(self.root / "state" / "hcom.db", timeout=10)
        self.db.row_factory = sqlite3.Row

    def run(self, *args, extra_env=None, payload=None):
        result = subprocess.run(
            [BINARY, *args], cwd=self.root,
            env={**self.env, **(extra_env or {})},
            input=json.dumps(payload) if payload is not None else "",
            text=True, capture_output=True, timeout=15,
        )
        return result

    def make_root(self, name, tool):
        session, process = "session-" + name, "process-" + name
        now = time.time()
        self.db.execute(
            "INSERT INTO instances(name,session_id,created_at,tool,status,status_context,name_announced,directory,last_seen,last_stop) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (name, session, now, tool, "active", "sentinel", 1, str(self.root), int(now), int(now)),
        )
        self.db.execute("INSERT INTO session_bindings VALUES(?,?,?)", (session, name, now))
        self.db.execute("INSERT INTO process_bindings VALUES(?,?,?,?)", (process, session, name, now))
        if tool == "claude":
            # Mirror the trusted SessionStart lineage cache used by real launches.
            self.db.execute("INSERT INTO kv(key,value) VALUES(?,?)", ("claude_lineage_validated:" + session, name))
        self.db.commit()
        return session, process

    def hook(self, command, tool, process, payload):
        return self.run(command, extra_env={"HCOM_TOOL": tool, "HCOM_PROCESS_ID": process, "HCOM_PTY_MODE": "1"}, payload=payload)

    def row(self, name):
        row = self.db.execute("SELECT * FROM instances WHERE name=?", (name,)).fetchone()
        return dict(row) if row is not None else None

    def children(self):
        return [dict(row) for row in self.db.execute("SELECT name,agent_id,parent_name,parent_session_id,status FROM instances WHERE agent_id IS NOT NULL")]

    def close(self):
        self.db.close()
        self.tmp.cleanup()


class HookTests(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()
        self.addCleanup(self.f.close)

    def test_claude_child_start_and_native_agent_tool_preserve_root(self):
        f = self.f
        session, process = f.make_root("claude_root", "claude")
        payload = {"session_id": session, "agent_id": "child-a", "agent_type": "Explore", "hook_event_name": "SubagentStart"}
        result = f.hook("subagent-start", "claude", process, payload)
        self.assertEqual(result.returncode, 0, result.stderr)
        rows = f.children()
        self.assertEqual(len(rows), 1, result.stdout)
        self.assertEqual(rows[0]["parent_name"], "claude_root")
        self.assertEqual(f.row("claude_root")["status_context"], "sentinel")
        result = f.hook("pre", "claude", process, {**payload, "hook_event_name": "PreToolUse", "tool_name": "Agent", "tool_input": {"prompt": "research", "subagent_type": "Explore"}, "tool_use_id": "child-spawn"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "", "native Agent tool must not be replaced or denied")
        self.assertEqual(f.row("claude_root")["status_context"], "sentinel")

    def test_claude_unknown_child_ordinary_tool_is_unchanged(self):
        f = self.f
        session, process = f.make_root("claude_root", "claude")
        payload = {"session_id": session, "agent_id": "unknown-child", "hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": {"command": "printf hello"}, "tool_use_id": "ordinary"}
        result = f.hook("pre", "claude", process, payload)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertEqual(f.row("claude_root")["status_context"], "sentinel")

    def test_claude_repeated_agent_id_cannot_reparent_existing_child(self):
        """Safety case: two root sessions report the same provider-local child ID.

        Does not claim the current Claude runtime emits duplicate IDs in practice.
        """
        f = self.f
        session_a, process_a = f.make_root("root_a", "claude")
        session_b, process_b = f.make_root("root_b", "claude")
        def spawn(session, process):
            return f.hook("subagent-start", "claude", process, {"session_id": session, "agent_id": "shared-child-id", "agent_type": "Explore", "hook_event_name": "SubagentStart"})
        self.assertEqual(spawn(session_a, process_a).returncode, 0)
        before = f.children()
        self.assertEqual(len(before), 1)
        self.assertEqual(spawn(session_b, process_b).returncode, 0)
        after = f.row(before[0]["name"])
        self.assertEqual(after["parent_name"], "root_a", "same agent_id in another root silently stole the existing child's identity")
        self.assertEqual(after["parent_session_id"], session_a)

    def test_claude_foreign_child_hcom_is_denied_before_actor_selection(self):
        f = self.f
        session_a, process_a = f.make_root("root_a", "claude")
        session_b, process_b = f.make_root("root_b", "claude")
        child = {"agent_id": "shared-child-id", "agent_type": "Explore"}
        f.hook("subagent-start", "claude", process_a, {**child, "session_id": session_a})
        self.assertEqual(len(f.children()), 1)
        result = f.hook("pre", "claude", process_b, {
            **child, "session_id": session_b, "tool_name": "Bash",
            "tool_input": {"command": "hcom send @someone -- hello"}, "tool_use_id": "foreign-command",
        })
        self.assertEqual(result.returncode, 0, result.stderr)
        output = json.loads(result.stdout)
        self.assertEqual(output["hookSpecificOutput"].get("permissionDecision"), "deny",
                         "foreign session reached another root's child handling instead of being denied")

    def test_claude_foreign_subagent_stop_cannot_remove_another_roots_child(self):
        f = self.f
        session_a, process_a = f.make_root("root_a", "claude")
        session_b, process_b = f.make_root("root_b", "claude")
        child = {"agent_id": "shared-child-id", "agent_type": "Explore"}
        f.hook("subagent-start", "claude", process_a, {**child, "session_id": session_a})
        name = f.children()[0]["name"]
        result = f.hook("subagent-stop", "claude", process_b, {**child, "session_id": session_b})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIsNotNone(f.row(name), "foreign session's SubagentStop deleted the first root's child")


def probe_antigravity():
    """Observe ambiguity, not assert a rule that would break legitimate /clear.

    If a native child emits a different conversationId with the same process
    environment, this measured behavior would change the outer identity. Whether
    native children actually do that is deliberately not inferred here.
    """
    f = Fixture()
    try:
        session, process = f.make_root("agy_root", "antigravity")
        result = f.hook("gemini-sessionstart", "antigravity", process, {
            "conversationId": "synthetic-alternate-conversation", "hookEventName": "PreInvocation",
            "workspacePaths": [str(f.root)], "cwd": str(f.root), "invocationNum": 0,
        })
        if result.returncode:
            raise RuntimeError(result.stderr)
        after = f.row("agy_root")["session_id"]
        print(json.dumps({
            "probe": "antigravity_same_process_alternate_conversation",
            "binary": BINARY,
            "fixture_only": True,
            "native_child_hook_inheritance_verified": False,
            "session_before": session,
            "session_after": after,
            "same_process_rebind_observed": after != session,
            "interpretation": "Potential child identity ambiguity; legitimate native session switches may require this behavior. Capture real root/child hook payloads before choosing a fix.",
        }, indent=2))
    finally:
        f.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", required=True)
    parser.add_argument("--probe-antigravity", action="store_true", help="Report the conditional alternate-conversation observation instead of running regression tests")
    args, rest = parser.parse_known_args()
    BINARY = str(Path(args.binary).resolve())
    if args.probe_antigravity:
        probe_antigravity()
    else:
        unittest.main(argv=[__file__, *rest], verbosity=2)
