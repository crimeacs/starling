#!/usr/bin/env python3
"""Offline fixture tests. Never installs or invokes an agent."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone

HERE = Path(__file__).resolve().parent
SCRIPT = HERE / "preflight.sh"
COMMANDS = ("uname", "file", "shasum", "sha256sum", "awk", "tr", "dirname", "basename", "readlink", "sed", "head", "grep")
results = []

def tree_snapshot(root):
    return {
        str(p.relative_to(root)): (p.stat().st_size, hashlib.sha256(p.read_bytes()).hexdigest())
        for p in root.rglob("*") if p.is_file() and not p.is_symlink()
    }

def parse(output):
    return dict(line.split("\t", 1) for line in output.splitlines() if "\t" in line)

with tempfile.TemporaryDirectory(prefix="hcom-preflight-test-") as tmp:
    base = Path(tmp)
    home = base / "home with spaces and an apostrophe's"
    home.mkdir()
    commands = base / "commands"
    commands.mkdir()
    for command in COMMANDS:
        installed = shutil.which(command)
        if installed:
            (commands / command).symlink_to(installed)
    assert (commands / "shasum").exists() or (commands / "sha256sum").exists()
    env = dict(os.environ)
    for key in list(env):
        if key.startswith("HCOM_") or key in ("GEMINI_CLI_HOME", "GEMINI_HOME", "ANTIGRAVITY_EXECUTABLE_DATA_DIR", "CODEX_HOME", "CLAUDE_CONFIG_DIR"):
            env.pop(key)
    env["HOME"] = str(home)
    env["PATH"] = str(commands)
    marker = base / "AGENT_WAS_EXECUTED"
    env["PREFLIGHT_EXEC_SENTINEL"] = str(marker)

    before = tree_snapshot(base)
    first = subprocess.run(["/bin/bash", str(SCRIPT)], env=env, text=True, capture_output=True, timeout=20)
    assert first.returncode == 0, first.stderr
    first_data = parse(first.stdout)
    assert first_data["preflight.missing_required_tools"] == "4"
    assert first_data["preflight.agent_binaries_executed"] == "no"
    assert tree_snapshot(base) == before
    results.append({"name": "missing-four-tools-without-mutation", "passed": True})

    fake_bin = base / "fake-bin"
    fake_bin.mkdir()
    payload = '#!/bin/bash\nprintf executed >"$PREFLIGHT_EXEC_SENTINEL"\nexit 97\n'
    for tool in ("claude", "codex", "agy"):
        p = fake_bin / tool
        p.write_text(payload)
        p.chmod(0o755)
    hcom = home / "Cellar" / "hcom" / "0.7.31" / "bin" / "hcom"
    hcom.parent.mkdir(parents=True)
    hcom.write_text(payload)
    hcom.chmod(0o755)
    (fake_bin / "hcom").symlink_to(hcom)
    expected = hashlib.sha256(hcom.read_bytes()).hexdigest()
    env["PATH"] = str(fake_bin) + os.pathsep + str(commands)
    state = home / ".codex" / "hcom-state"
    state.mkdir(parents=True)
    env["HCOM_DIR"] = str(state)
    secrets = ["CREDENTIAL_SENTINEL_DO_NOT_PRINT", "SAVED_ENV_SECRET_DO_NOT_PRINT", "CONFIG_SECRET_DO_NOT_PRINT"]
    (state / "config.toml").write_text('token = "' + secrets[2] + '"\n')
    (state / "env").write_text("SECRET_TOKEN=" + secrets[1] + "\n")
    credentials = home / ".claude" / ".credentials.json"
    credentials.parent.mkdir(parents=True)
    credentials.write_text(json.dumps({"token": secrets[0]}))
    hooks = home / ".gemini" / "config" / "hooks.json"
    hooks.parent.mkdir(parents=True)
    hooks.write_text('{"private": "' + secrets[0] + '"}')
    env["GEMINI_HOME"] = str(home / "custom-agy")
    renderer = home / ".gemini" / "antigravity-cli" / "builtin" / "plugins" / "swarm" / "sidecars" / "swarm_board"
    renderer.mkdir(parents=True)
    for name in ("main.mjs", "index.html", "app.js"):
        (renderer / name).write_text("DO_NOT_EXECUTE_RENDERER\n")
    source = base / "source-fixture"
    (source / "src" / "pty").mkdir(parents=True)
    (source / "Cargo.toml").write_text('[package]\nname = "hcom"\nversion = "0.7.31"\n')
    (source / "src" / "pty" / "screen.rs").write_text("fn is_antigravity_mode_hint(text: &str) -> bool { false }\n")

    before = tree_snapshot(base)
    second = subprocess.run(
        ["/bin/bash", str(SCRIPT), "--source", str(source), "--expected-hcom-sha256", expected],
        env=env, text=True, capture_output=True, timeout=20,
    )
    assert second.returncode == 0, second.stderr
    data = parse(second.stdout)
    assert not marker.exists(), "An agent binary was executed"
    assert tree_snapshot(base) == before, "The preflight mutated a fixture file"
    assert data["preflight.missing_required_tools"] == "0"
    assert data["tool.hcom.version_hint"] == "0.7.31"
    assert data["tool.hcom.expected_entrypoint_match"] == "yes"
    assert data["tool.hcom.entrypoint_kind"].startswith("wrapper_or_unknown")
    assert data["tool.hcom.antigravity_readiness_fix"].startswith("unverified")
    assert data["source.antigravity_hint_parser_present"] == "yes"
    assert data["source.binary_linkage"].startswith("unverified")
    assert data["renderer.antigravity-cli.required_assets_present"] == "yes"
    assert data["renderer.mixed_hcom_projection"].startswith("not supplied")
    for secret in secrets:
        assert secret not in second.stdout and secret not in second.stderr
    assert "protected metadata directory" in second.stdout
    assert "profile override is present" in second.stdout
    results.extend([
        {"name": "fake-agents-and-renderer-never-executed", "passed": True},
        {"name": "config-credentials-not-printed-and-no-fixture-mutation", "passed": True},
        {"name": "same-version-and-wrapper-hash-do-not-prove-fixed-build", "passed": True},
        {"name": "protected-state-and-profile-override-detected", "passed": True},
        {"name": "renderer-assets-do-not-imply-mixed-projection", "passed": True},
    ])

    # Match protected path components, including the component itself, while
    # avoiding false positives for ordinary names that merely share a prefix.
    for state_suffix, protected in ((".omp", True), (".omp/hcom-state", True), (".omp-backup/hcom-state", False)):
        component_env = dict(env)
        component_env["HCOM_DIR"] = str(home / state_suffix)
        before_component = tree_snapshot(base)
        component = subprocess.run(
            ["/bin/bash", str(SCRIPT)], env=component_env,
            text=True, capture_output=True, timeout=20,
        )
        assert component.returncode == 0, component.stderr
        assert ("protected metadata directory" in component.stdout) is protected
        assert tree_snapshot(base) == before_component
        assert not marker.exists()
    results.append({"name": "omp-protected-component-and-prefix-control", "passed": True})

    third = subprocess.run(
        ["/bin/bash", str(SCRIPT), "--expected-hcom-sha256", "0" * 64],
        env=env, text=True, capture_output=True, timeout=20,
    )
    assert third.returncode == 0
    assert parse(third.stdout)["tool.hcom.expected_entrypoint_match"] == "no"
    invalid = subprocess.run(
        ["/bin/bash", str(SCRIPT), "--expected-hcom-sha256", "not-a-hash"],
        env=env, text=True, capture_output=True, timeout=20,
    )
    assert invalid.returncode == 2
    assert not marker.exists()
    results.append({"name": "mismatched-and-invalid-fingerprints-reported", "passed": True})

report = {
    "passed": True,
    "verifiedAt": datetime.now(timezone.utc).isoformat(),
    "platform": os.uname().sysname,
    "tests": results,
    "sourceCommitReviewed": "47e6d9f94618e695f2e6125c2fe1553149dd62eb",
    "limitations": [
        "Tests executed on Linux with fake agent binaries.",
        "macOS-specific sysctl and sw_vers branches were not executed.",
        "Static metadata cannot prove login, quota, native-child correctness, or message delivery.",
        "Preflight itself creates no files; this fixture runner writes this evidence file.",
    ],
}
(HERE / "preflight-test-results.json").write_text(json.dumps(report, indent=2) + "\n")
print(json.dumps(report, indent=2))

