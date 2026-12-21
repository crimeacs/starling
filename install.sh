#!/usr/bin/env bash
# Starling installer: makes a fresh clone runnable. Idempotent and non-interactive (never prompts).
#
#   ./install.sh                  check tools, install patched hcom, link harnesses, write runtime/, then run a
#                                 smoke check (a few seconds) and ./starling doctor
#   ./install.sh --verify         also run the full test suite (./starling verify), printing each suite as it
#                                 finishes; it took 12 to 16 minutes on a busy laptop
#   ./install.sh --hcom-bin PATH  use an existing hcom binary without downloading or building one
#   ./install.sh --rebuild-hcom   rebuild hcom-swarm/ from the pinned commit + the current patch
#                                 (after a Starling update changed install/hcom-starling.patch)
#   ./install.sh --no-link        skip the ~/.local/bin/starling link
#   ./install.sh --no-skill       skip the per-user starling-swarm skill links
#   ./install.sh --no-verify      skip the smoke check and the test suite
#   ./install.sh --dry-run        print what would happen, change nothing
#
# Needs: macOS or Linux, Node >= 22.13 (built-in node:sqlite), git >= 2.38, and at least one harness (Claude Code `claude` or
# Codex `codex`). Matching release binaries need curl; the source fallback needs Rust (`cargo`).
# STARLING_RELEASE_URL may override the base URL of the release's assets (including SHA256SUMS).
# Antigravity is optional and only ever runs inside Google's official app (never wrapped by hcom).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd -P)"
HCOM_SRC="$ROOT/hcom-swarm"
# shellcheck source=install/hcom-release.sh
source "$ROOT/install/hcom-release.sh"

DRY=0; VERIFY=smoke; HCOM_BIN=""; REBUILD=0; LINK_CLI=1; LINK_SKILL=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --verify) VERIFY=full ;;
    --no-verify) VERIFY=none ;;
    --no-link) LINK_CLI=0 ;;
    --no-skill) LINK_SKILL=0 ;;
    --hcom-bin)
      [[ -n "${2:-}" ]] || { echo "--hcom-bin needs a path" >&2; exit 2; }
      HCOM_BIN="$2"; shift ;;
    --rebuild-hcom) REBUILD=1 ;;
    -h|--help) sed -n '/^# /s/^# //p; /^set -euo pipefail/q' "$0"; exit 0 ;;
    *) echo "unknown flag: $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done

export GIT_TERMINAL_PROMPT=0 GIT_EDITOR=true
say()  { printf '  %s\n' "$*"; }
ok()   { printf '  \033[32mok\033[0m   %s\n' "$*"; }
warn() { printf '  \033[33mwarn\033[0m %s\n' "$*"; }
die()  { printf '  \033[31mfail\033[0m %s\n' "$*" >&2; exit 1; }
run()  { if [[ $DRY == 1 ]]; then say "would run: $*"; else "$@"; fi; }

ver_ge() { # ver_ge 2.39.5 2.38  -> true if $1 >= $2
  [[ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -1)" == "$2" ]]
}

echo "Starling install in $ROOT"

# Look tools up on the user's PATH without any Starling runtime/bin (a shell started by a swarm has one),
# so links point at the stable launcher (e.g. ~/.local/bin/claude), not into another checkout.
PATH="$(printf '%s' "$PATH" | tr ':' '\n' | grep -v '/runtime/bin/\{0,1\}$' | paste -sd: -)"

# 1. Tools ---------------------------------------------------------------------------------------
NODE="$(command -v node || true)"
[[ -n "$NODE" ]] || die "Node.js not found. Install Node >= 22.13 (https://nodejs.org, 'brew install node' or 'nvm install 22')."
NODE_V="$("$NODE" -p 'process.versions.node')"
# node:sqlite loads without a flag from 22.13 (not in 22.12, nor in 23.0-23.3), so ask Node itself too.
if ! ver_ge "$NODE_V" 22.13 || ! "$NODE" -e "process.exit(process.getBuiltinModule?.('node:sqlite')?.DatabaseSync ? 0 : 1)" 2>/dev/null; then
  die "Node $NODE_V has no built-in node:sqlite; Starling needs Node >= 22.13 (22 LTS or 24+). Try 'nvm install 22' or https://nodejs.org."
fi
# Resolve version-manager shims (nodenv/asdf/volta) to the real binary so runtime/bin/node never loops.
NODE_REAL="$("$NODE" -p 'process.execPath' 2>/dev/null || true)"
if [[ -n "$NODE_REAL" && -x "$NODE_REAL" ]]; then
  NODE="$NODE_REAL"
elif command -v realpath >/dev/null 2>&1; then
  NODE="$(realpath "$NODE" 2>/dev/null || printf '%s' "$NODE")"
fi
case "$NODE" in
  */.nodenv/shims/*|*/.asdf/shims/*|*/.volta/bin/*)
    die "Refusing to link runtime/bin/node to version-manager shim ($NODE). Put a real node binary on PATH and rerun." ;;
esac
ok "node $NODE_V ($NODE)"

command -v git >/dev/null || die "git not found."
GIT_V="$(git --version | awk '{print $3}')"
ver_ge "$GIT_V" 2.38 || die "git $GIT_V is too old; bird worktree merges need >= 2.38 (merge-tree --write-tree)."
ok "git $GIT_V"
if ! git -C "$ROOT" var GIT_AUTHOR_IDENT >/dev/null 2>&1 || ! git -C "$ROOT" var GIT_COMMITTER_IDENT >/dev/null 2>&1; then
  warn 'Git author or committer identity is incomplete. Before merging bird branches, run:'
  say 'git config --global user.name "Your Name"'
  say 'git config --global user.email "you@example.com"'
fi

CLAUDE="$(command -v claude || true)"
CODEX="$(command -v codex || true)"
[[ -z "$CODEX" && -x /Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex ]] \
  && CODEX=/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex
[[ -n "$CLAUDE" ]] && ok "Claude Code: $CLAUDE" || warn "Claude Code not found (npm i -g @anthropic-ai/claude-code)"
[[ -n "$CODEX" ]] && ok "Codex: $CODEX" || warn "Codex not found (npm i -g @openai/codex)"
[[ -n "$CLAUDE" || -n "$CODEX" ]] || die "Install at least one harness (Claude Code or Codex) and log in to it first. Just want to see it? ./starling demo needs only Node."
AGENTAPI="${ANTIGRAVITY_AGENTAPI_EXE:-$HOME/.gemini/antigravity/bin/agentapi}"
[[ -x "$AGENTAPI" ]] && ok "Antigravity agentapi: $AGENTAPI (runs inside the official app only)" \
  || say "Antigravity not found (optional)"

# 2. hcom (the message bus between birds) --------------------------------------------------------
# Probe an hcom binary without reading or touching $HOME/.hcom.
hcom_probe() {
  local bin="$1" tmp_root="${TMPDIR:-/tmp}" tmp rc=0
  shift
  tmp="$(mktemp -d "${tmp_root%/}/starling-hcom-verify.XXXXXX")" || return 1
  HCOM_DIR="$tmp" HCOM_UPDATE_VERIFY=0 "$bin" "$@" || rc=$?
  rm -rf -- "$tmp"
  return "$rc"
}

fetch_prebuilt_hcom() (
  local base="$1" asset="$2" dest="$3" tmp expected actual
  local -a curl_flags=(--disable --fail --silent --show-error --location --connect-timeout 5 --max-time 45
    --max-filesize 67108864 --proto '=https,http,file' --proto-redir '=https,http')
  mkdir -p "$(dirname "$dest")" || return 1
  tmp="$(mktemp -d "$(dirname "$dest")/.download.XXXXXX")" || return 1
  trap 'rm -rf -- "$tmp"' EXIT
  if ! curl "${curl_flags[@]}" --output "$tmp/SHA256SUMS" -- "$base/SHA256SUMS"; then
    warn "prebuilt hcom checksums unavailable"
    return 1
  fi
  expected="$(awk -v asset="$asset" '{ sub(/\r$/, ""); if ($2 == asset || $2 == "*" asset) print tolower($1) }' "$tmp/SHA256SUMS")"
  if [[ ! "$expected" =~ ^[0-9a-f]{64}$ ]]; then
    warn "no unique checksum for matching prebuilt hcom ($asset)"
    return 1
  fi
  if ! curl "${curl_flags[@]}" --output "$tmp/archive.tar.gz" -- "$base/$asset"; then
    warn "matching prebuilt hcom download failed"
    return 1
  fi
  actual="$(hcom_sha256 "$tmp/archive.tar.gz")" || return 1
  if [[ "$actual" != "$expected" ]]; then
    warn "prebuilt hcom checksum mismatch; refusing the archive"
    return 1
  fi
  # Stream one fixed member to a new file. Archive paths, link targets and modes stay unused.
  if ! tar -xOzf "$tmp/archive.tar.gz" hcom > "$tmp/hcom" || ! chmod 755 "$tmp/hcom" \
    || ! HCOM_DIR="$tmp/hcom-verify" HCOM_UPDATE_VERIFY=0 "$tmp/hcom" --version >/dev/null; then
    warn "prebuilt hcom cannot run on this machine"
    return 1
  fi
  mv -f "$tmp/hcom" "$dest"
)

select_prebuilt_hcom() {
  local asset base dest
  asset="$(hcom_asset_name)" || { warn "no prebuilt hcom for this platform"; return 1; }
  dest="$ROOT/runtime/hcom-prebuilt/${asset%.tar.gz}/hcom"
  if [[ -x "$dest" ]] && hcom_probe "$dest" --version >/dev/null 2>&1; then
    HCOM_BIN="$dest"
    ok "using cached prebuilt hcom: $asset"
    return
  fi
  base="$(hcom_release_base)" || { warn "no GitHub release source for origin; set STARLING_RELEASE_URL to use a mirror"; return 1; }
  command -v curl >/dev/null || { warn "curl is unavailable for the prebuilt download"; return 1; }
  if [[ $DRY == 1 ]]; then
    say "would download and verify $base/$asset, or build hcom with Cargo if unavailable"
  else
    say "looking for prebuilt hcom: $asset"
    fetch_prebuilt_hcom "$base" "$asset" "$dest" || return 1
    ok "downloaded and verified prebuilt hcom: $asset"
  fi
  HCOM_BIN="$dest"
}

if [[ -n "$HCOM_BIN" ]]; then
  [[ -x "$HCOM_BIN" ]] || die "--hcom-bin $HCOM_BIN is not an executable"
  HCOM_BIN="$(cd "$(dirname "$HCOM_BIN")" && pwd)/$(basename "$HCOM_BIN")"
  warn "using your hcom at $HCOM_BIN; Starling is tested with hcom $HCOM_COMMIT + install/hcom-starling.patch"
elif [[ $REBUILD == 0 && -x "$HCOM_SRC/target/release/hcom" ]]; then
  HCOM_BIN="$HCOM_SRC/target/release/hcom"
  ok "hcom already built: $HCOM_BIN ($(hcom_probe "$HCOM_BIN" --version 2>/dev/null || echo '?'))"
  # The patch adds `--instance-name` (spawn --name); an hcom without it was built from an older patch.
  hcom_probe "$HCOM_BIN" claude --help 2>/dev/null | grep -q -- '--instance-name' \
    || warn "this hcom was built from an older install/hcom-starling.patch; rerun ./install.sh --rebuild-hcom"
elif [[ $REBUILD == 0 ]] && select_prebuilt_hcom; then
  :
else
  if [[ $REBUILD == 1 ]]; then
    say "--rebuild-hcom selected; building from source"
  else
    say "falling back to the hcom source build"
  fi
  if ! command -v cargo >/dev/null 2>&1; then
    die "Building hcom needs Rust: https://rustup.rs (or pass --hcom-bin PATH)."
  fi
  if ! cargo --version >/dev/null 2>&1; then
    cargo_err="$(cargo --version 2>&1 || true)"
    cargo_err="${cargo_err%%$'\n'*}"
    if [[ "$cargo_err" == *rustup* ]]; then
      die "cargo is present but no Rust toolchain is configured ($cargo_err). Run 'rustup default stable' (or pass --hcom-bin PATH)."
    fi
    die "cargo is present but cannot run${cargo_err:+ ($cargo_err)}. Fix your Rust toolchain (https://rustup.rs) or pass --hcom-bin PATH."
  fi
  fresh_hcom_clone=0
  if [[ ! -d "$HCOM_SRC/.git" ]]; then
    fresh_hcom_clone=1
    run git clone --quiet "$HCOM_REPO" "$HCOM_SRC"
  fi
  if [[ $REBUILD == 1 && -d "$HCOM_SRC/.git" ]]; then
    # hcom-swarm/ is the installer's own build tree: drop the old patch, then apply the current one.
    say "resetting $HCOM_SRC to $HCOM_COMMIT before applying the current patch"
    run git -C "$HCOM_SRC" -c advice.detachedHead=false checkout --quiet --force "$HCOM_COMMIT"
  fi
  run git -C "$HCOM_SRC" -c advice.detachedHead=false checkout --quiet "$HCOM_COMMIT"
  if [[ $DRY == 1 ]] || git -C "$HCOM_SRC" apply --check "$PATCH" 2>/dev/null; then
    run git -C "$HCOM_SRC" apply "$PATCH"
  elif git -C "$HCOM_SRC" apply --reverse --check "$PATCH" 2>/dev/null; then
    ok "Starling patch already applied to hcom"
  else
    die "install/hcom-starling.patch does not apply to $HCOM_SRC; move that folder aside and rerun."
  fi
  say "building hcom (cargo build --release, a few minutes the first time)"
  if ! run cargo build --release --locked --quiet --manifest-path "$HCOM_SRC/Cargo.toml"; then
    if [[ $fresh_hcom_clone == 1 ]]; then
      die "cargo build failed on freshly cloned $HCOM_SRC. Check your Rust toolchain ('rustup default stable' / compiler tools), remove $HCOM_SRC to retry prebuilt download, or pass --hcom-bin PATH."
    fi
    die "cargo build failed in $HCOM_SRC. Check your Rust toolchain and rerun ./install.sh --rebuild-hcom, or pass --hcom-bin PATH."
  fi
  HCOM_BIN="$HCOM_SRC/target/release/hcom"
  ok "built $HCOM_BIN"
fi

# 3. runtime/: tool links + the clean hcom wrapper (git-ignored, machine-specific) ----------------
run mkdir -p "$ROOT/runtime/bin" "$ROOT/runtime/hcom-state"
link() { [[ -n "$2" ]] && run ln -sfn "$2" "$ROOT/runtime/bin/$1"; return 0; }
link node "$NODE"; link hcom "$HCOM_BIN"; link claude "$CLAUDE"; link codex "$CODEX"

ENV_SH="$ROOT/runtime/hcom-env.sh"
if [[ $DRY == 1 ]]; then
  say "would write $ENV_SH"
else
  cat > "$ENV_SH" <<EOF
#!/usr/bin/env bash
# Generated by install.sh: clean environment wrapper for hcom launches and controller commands.
# HARD ANTIGRAVITY TOS GUARD: never wrap Antigravity (agy / antigravity) in hcom's PTY runner or hooks.
set -euo pipefail
if [[ "\${1:-}" == "hcom" || "\${1:-}" == */hcom ]]; then
  prev=""
  for arg in "\${@:2}"; do
    [[ "\$arg" == "--" ]] && break
    case "\$arg" in
      [aA][gG][yY]|[aA][nN][tT][iI][gG][rR][aA][vV][iI][tT][yY])
        if [[ "\$prev" != "--name" && "\$prev" != "--as" && "\$prev" != "--tag" && "\$prev" != "--thread" ]]; then
          echo "ERROR [ToS Guard]: Refusing to wrap or hook Antigravity ('\$arg') via third-party hcom launcher/hooks." >&2
          echo "Run Antigravity sessions exclusively inside the official Google Antigravity harness." >&2
          exit 2
        fi ;;
    esac
    prev="\$arg"
  done
fi
exec env \\
  -u ANTIGRAVITY_AGENT -u ANTIGRAVITY_AGENTAPI_EXE -u ANTIGRAVITY_APP_DATA_DIR -u ANTIGRAVITY_CONVERSATION_ID \\
  -u ANTIGRAVITY_CSRF_TOKEN -u ANTIGRAVITY_LS_ADDRESS -u ANTIGRAVITY_LS_VERSION -u ANTIGRAVITY_PROJECT_ID \\
  -u ANTIGRAVITY_SOURCE_METADATA -u ANTIGRAVITY_TRAJECTORY_ID \\
  -u HCOM_PROCESS_ID -u HCOM_INSTANCE_NAME -u HCOM_LAUNCHED -u HCOM_PTY_MODE \\
  PATH="$ROOT/runtime/bin:\$PATH" \\
  TERM="xterm-256color" \\
  HCOM_DIR="$ROOT/runtime/hcom-state" \\
  HCOM_UPDATE_VERIFY="0" \\
  "\$@"
EOF
  chmod +x "$ENV_SH"
  ok "wrote $ENV_SH"
fi
run chmod +x "$ROOT/starling"

# 4. Optional per-user links ----------------------------------------------------------------------
user_link() {
  local target="$1" destination="$2"
  if [[ -L "$destination" && "$(readlink "$destination")" == "$target" ]]; then
    ok "already linked: $destination"
    return 0
  fi
  if [[ -e "$destination" || -L "$destination" ]]; then
    warn "leaving existing entry at $destination"
    return 1
  fi
  if [[ $DRY == 1 ]]; then
    say "would link $destination -> $target"
    return 0
  fi
  # symlinkSync fails if anything claims the destination, including a directory.
  if mkdir -p "$(dirname "$destination")" && "$NODE" -e '
    try { require("node:fs").symlinkSync(process.argv[1], process.argv[2]); }
    catch (error) { console.error(error.message); process.exit(1); }
  ' "$target" "$destination"; then
    ok "linked $destination -> $target"
  else
    warn "could not link $destination"
    return 1
  fi
}

if [[ $LINK_CLI == 1 ]] && user_link "$ROOT/starling" "$HOME/.local/bin/starling"; then
  case ":$PATH:" in
    *":$HOME/.local/bin:"*|*":$HOME/.local/bin/:"*) ;;
    *) say 'Add this to your shell startup file to run starling from any directory:'
       say 'export PATH="$HOME/.local/bin:$PATH"' ;;
  esac
fi

# Removes a link an older install made, and only one that points at this checkout: a file, a folder or a link
# to anywhere else is somebody else's and stays.
old_link() {
  local target="$1" destination="$2"
  [[ -L "$destination" && "$(readlink "$destination")" == "$target" ]] || return 0
  if [[ $DRY == 1 ]]; then
    say "would remove $destination (an older install's link that nothing reads)"
  elif rm -- "$destination"; then
    ok "removed $destination (an older install's link that nothing reads)"
  else
    warn "could not remove $destination"
  fi
  return 0
}

if [[ $LINK_SKILL == 1 ]]; then
  skill="$ROOT/.agents/skills/starling-swarm"
  if [[ -f "$skill/SKILL.md" ]]; then
    user_link "$skill" "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/starling-swarm" || true
    user_link "$skill" "${CODEX_HOME:-$HOME/.codex}/skills/starling-swarm" || true
    user_link "$skill" "$HOME/.agents/skills/starling-swarm" || true
    # Antigravity finds a user's skills in ~/.agents/skills, the link above (seen from inside the app, R17).
    # Installs up to v0.1.1 also linked ~/.gemini/config/skills, which the app does not read.
    old_link "$skill" "$HOME/.gemini/config/skills/starling-swarm"
  else
    warn "starling-swarm skill missing at $skill"
  fi
fi

# 5. Prove it ------------------------------------------------------------------------------------
if [[ $DRY == 0 ]]; then
  "$ROOT/runtime/hcom-env.sh" hcom --version >/dev/null || die "hcom does not run through runtime/hcom-env.sh"
  ok "hcom runs: $("$ROOT/runtime/hcom-env.sh" hcom --version)"
  verify_failed=""
  if [[ $VERIFY != none ]]; then
    # A few seconds, with no test suite: hcom answers through the wrapper, and the board serves the demo swarm.
    (cd "$ROOT" && "$NODE" ./starling verify --smoke) \
      || die "The smoke check failed (above). Run ./starling doctor, fix what it reports, then rerun ./install.sh."
    if [[ $VERIFY == smoke ]]; then say "The full test suite is optional: ./install.sh --verify"; fi
  fi
  if [[ $VERIFY == full ]]; then
    say "running the full test suite (./starling verify). Each suite is printed as it finishes."
    say "It took 12 to 16 minutes on a busy laptop; Ctrl-C stops it and leaves Starling installed."
    (cd "$ROOT" && "$NODE" ./starling verify 2>&1) | tee "$ROOT/runtime/install-verify.log" || verify_failed=1
  fi
  doctor_report="$("$NODE" "$ROOT/starling" doctor --json)" || true
  doctor_status=0
  "$NODE" --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { join } from "node:path";
    import { pathToFileURL } from "node:url";
    const root = process.argv[1];
    const { formatDoctor } = await import(pathToFileURL(join(root, "bridge", "doctor.mjs")).href);
    const { checks } = JSON.parse(readFileSync(0, "utf8"));
    console.log(`Starling doctor (${root})\n${formatDoctor(checks)}`);
    const failures = checks.filter(check => check.level === "fail").length;
    if (failures) {
      const problems = failures === 1 ? "problem" : "problems";
      console.log(`\nInstalled. Fix the ${failures} ${problems} above before up/spawn. ./starling demo works now.`);
      process.exitCode = 2;
    }
  ' "$ROOT" <<< "$doctor_report" || doctor_status=$?
  if [[ -n "$verify_failed" ]]; then
    # ./starling verify ends with "FAIL: 49/50 suites passed (a, b failed)."
    failed="$(sed -n 's/^FAIL: .*suites passed (\(.*\) failed)\.$/\1/p' "$ROOT/runtime/install-verify.log" | tail -1)"
    count="$(printf '%s\n' "$failed" | awk -F', ' '{ print NF }')"
    if [[ "$count" == 1 ]]; then suites="1 test suite failed: $failed"
    elif [[ -n "$failed" ]]; then suites="$count test suites failed: $failed"
    else suites="The test suite did not finish"; fi
    printf '\n  \033[31mfail\033[0m %s (log: runtime/install-verify.log).\n' "$suites" >&2
    say "Starling is installed and its smoke check passed. A busy machine can fail a suite on timing alone." >&2
    if [[ -n "$failed" ]]; then say "Rerun one by itself:  node ${failed%%,*}" >&2; fi
    exit 1
  fi
  if [[ $doctor_status == 2 ]]; then exit 0; fi
  [[ $doctor_status == 0 ]] || die 'Doctor could not finish. Run ./starling doctor before up/spawn.'
fi

cat <<EOF

Ready. Next:
  cd "$ROOT"
  ./starling up --task "<what you want the swarm to do>"     # you lead; peers join
  ./starling board                                           # open the stage (http://127.0.0.1:${STARLING_PORT:-4399})
  ./starling demo                                            # just looking? a scripted swarm on the same stage, no harness needed
EOF
