#!/bin/bash
# Static preflight for hcom + Claude Code + Codex + Antigravity on macOS.
# Compatible with the macOS system Bash 3.2; invokes no agent/hcom binaries.
# Does not read credentials, user config contents, transcripts, or the hcom database.
# Writes only to stdout. Redirect stdout yourself if you want to save a report.
set -u
pf_home=${HOME-}
pf_source=""
pf_expected=""
pf_warnings=0
pf_missing=0

usage() {
  printf '%s\n' 'Usage: bash preflight.sh [--source HCOM_CHECKOUT] [--expected-hcom-sha256 SHA256]'
  printf '%s\n' 'Static inspection only. No installation, model calls, binary launches, or config writes.'
}
while [ "$#" -gt 0 ]; do
  case "$1" in
    --source)
      [ "$#" -ge 2 ] || { usage >&2; exit 2; }
      pf_source=$2; shift 2 ;;
    --expected-hcom-sha256)
      [ "$#" -ge 2 ] || { usage >&2; exit 2; }
      pf_expected=$2; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
if [ -n "$pf_expected" ]; then
  case "$pf_expected" in *[!0-9a-fA-F]*) printf '%s\n' 'Expected SHA256 must be 64 hexadecimal characters.' >&2; exit 2;; esac
  [ "${#pf_expected}" -eq 64 ] || { printf '%s\n' 'Expected SHA256 must be 64 hexadecimal characters.' >&2; exit 2; }
  pf_expected=$(printf '%s' "$pf_expected" | tr 'A-F' 'a-f')
fi

emit() {
  local pf_key=$1 pf_value=$2
  if [ -n "$pf_home" ]; then pf_value=${pf_value//"$pf_home"/\~}; fi
  pf_value=${pf_value//$'\n'/ }
  pf_value=${pf_value//$'\r'/ }
  pf_value=${pf_value//$'\t'/ }
  printf '%s\t%s\n' "$pf_key" "$pf_value"
}
warn() {
  pf_warnings=$((pf_warnings + 1))
  emit "warning.$pf_warnings" "$1"
}
resolve_path() {
  local pf_path=$1 pf_link pf_dir pf_n=0
  case "$pf_path" in /*) ;; *) pf_path="$PWD/$pf_path";; esac
  while [ -L "$pf_path" ] && [ "$pf_n" -lt 40 ]; do
    pf_link=$(readlink "$pf_path") || return 1
    pf_dir=$(cd -P "$(dirname "$pf_path")" 2>/dev/null && pwd) || return 1
    case "$pf_link" in /*) pf_path=$pf_link;; *) pf_path="$pf_dir/$pf_link";; esac
    pf_n=$((pf_n + 1))
  done
  [ "$pf_n" -lt 40 ] || return 1
  pf_dir=$(cd -P "$(dirname "$pf_path")" 2>/dev/null && pwd) || return 1
  printf '%s/%s' "$pf_dir" "$(basename "$pf_path")"
}
sha256_file() {
  local pf_digest=""
  if [ ! -r "$1" ]; then printf '%s' unavailable; return; fi
  if type -P shasum >/dev/null 2>&1; then
    pf_digest=$(shasum -a 256 < "$1" 2>/dev/null | awk '{ print $1 }')
  elif type -P sha256sum >/dev/null 2>&1; then
    pf_digest=$(sha256sum < "$1" 2>/dev/null | awk '{ print $1 }')
  fi
  case "$pf_digest" in *[!0-9a-fA-F]*) pf_digest="";; esac
  if [ "${#pf_digest}" -eq 64 ]; then printf '%s' "$pf_digest"; else printf '%s' unavailable; fi
}
path_presence() {
  local pf_key=$1 pf_path=$2
  emit "$pf_key.path" "$pf_path"
  if [ -e "$pf_path" ]; then emit "$pf_key.exists" yes; else emit "$pf_key.exists" no; fi
  if [ -r "$pf_path" ]; then emit "$pf_key.readable" yes; else emit "$pf_key.readable" no; fi
}
inspect_binary() {
  local pf_tool=$1 pf_path pf_real pf_kind pf_sha pf_hint
  pf_path=$(type -P "$pf_tool" 2>/dev/null || true)
  if [ -z "$pf_path" ]; then
    emit "tool.$pf_tool.present" no
    pf_missing=$((pf_missing + 1))
    return
  fi
  emit "tool.$pf_tool.present" yes
  emit "tool.$pf_tool.path" "$pf_path"
  pf_real=$(resolve_path "$pf_path") || pf_real=$pf_path
  emit "tool.$pf_tool.resolved_path" "$pf_real"
  if type -P file >/dev/null 2>&1; then
    pf_kind=$(file -b "$pf_real" 2>/dev/null || true)
  else
    pf_kind=unavailable
  fi
  emit "tool.$pf_tool.file_type" "$pf_kind"
  pf_hint=unknown
  case "$pf_real" in
    */Cellar/"$pf_tool"/*) pf_hint=$(printf '%s' "$pf_real" | awk -F "/Cellar/$pf_tool/" '{ split($2,a,"/"); print a[1] }');;
  esac
  emit "tool.$pf_tool.version_hint" "$pf_hint"
  emit "tool.$pf_tool.version_hint_source" 'installation path only; binary not executed'
  if [ "$pf_tool" = hcom ]; then
    pf_sha=$(sha256_file "$pf_real")
    emit "tool.hcom.entrypoint_sha256" "$pf_sha"
    case "$pf_kind" in
      *Mach-O*|*ELF*) emit "tool.hcom.entrypoint_kind" native_binary;;
      *) emit "tool.hcom.entrypoint_kind" 'wrapper_or_unknown; fingerprint may not identify the runtime binary';;
    esac
    if [ -n "$pf_expected" ]; then
      if [ "$pf_sha" = "$pf_expected" ]; then
        emit "tool.hcom.expected_entrypoint_match" yes
      else
        emit "tool.hcom.expected_entrypoint_match" no
        warn 'hcom entrypoint does not match the supplied fingerprint. Do not treat this as the reviewed build.'
      fi
    else
      emit "tool.hcom.expected_entrypoint_match" not_provided
    fi
    emit "tool.hcom.antigravity_readiness_fix" 'unverified: version 0.7.31 alone does not identify this fix'
  fi
}

emit preflight.format hcom-static-tsv-v1
emit preflight.agent_binaries_executed no
emit preflight.credentials_or_user_config_contents_read no
emit preflight.global_changes no
pf_os=$(uname -s)
emit host.os "$pf_os"
emit host.process_arch "$(uname -m)"
if [ "$pf_os" = Darwin ]; then
  emit host.macos_version "$(/usr/bin/sw_vers -productVersion)"
  emit host.apple_silicon_available "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || printf unknown)"
  emit host.physical_memory_bytes "$(/usr/sbin/sysctl -n hw.memsize 2>/dev/null || printf unknown)"
  emit host.process_translated "$(/usr/sbin/sysctl -n sysctl.proc_translated 2>/dev/null || printf unknown)"
else
  warn 'Not running on macOS. File and fixture checks work here; Mac launch behavior is untested.'
fi
emit host.open_files_soft_limit "$(ulimit -Sn)"
if [ -t 0 ]; then emit host.stdin_is_terminal yes; else emit host.stdin_is_terminal no; fi
emit host.terminal_program "${TERM_PROGRAM-unknown}"
for pf_tool in hcom claude codex agy; do inspect_binary "$pf_tool"; done

pf_state=${HCOM_DIR:-"$pf_home/.hcom"}
emit hcom.state_path "$pf_state"
case "/$pf_state/" in
  */.git/*|*/.codex/*|*/.claude/*|*/.agents/*|*/.omp/*)
    warn 'HCOM_DIR includes a protected metadata directory. hcom rejects this placement.' ;;
esac
path_presence hcom.config "$pf_state/config.toml"
path_presence hcom.env_file "$pf_state/env"
if [ -e "$pf_state/env" ]; then
  warn 'hcom has a saved env file. Its values are deliberately not read; it may override launch paths.'
fi
if [ -n "${HCOM_DEV_ROOT-}" ]; then
  emit hcom.dev_root_environment_set yes
  warn 'HCOM_DEV_ROOT can re-execute another build; the PATH entrypoint fingerprint alone is insufficient.'
else
  emit hcom.dev_root_environment_set no
fi
emit hcom.persisted_dev_root 'not inspected; no database opened'

pf_gemini="$pf_home/.gemini"
if [ -n "${GEMINI_CLI_HOME-}" ]; then pf_gemini="$GEMINI_CLI_HOME/.gemini"; fi
emit antigravity.hcom_expected_config_root "$pf_gemini"
path_presence antigravity.persistent_hooks "$pf_gemini/config/hooks.json"
emit antigravity.first_launch_behavior 'hcom may install persistent hooks here; the preflight does not'
if [ -n "${GEMINI_HOME-}" ] || [ -n "${ANTIGRAVITY_EXECUTABLE_DATA_DIR-}" ]; then
  warn 'An Antigravity profile override is present. Verify native hook/data paths against hcom; this preflight does not assume the default profile.'
fi
if [ -n "${CODEX_HOME-}" ]; then emit codex.config_override present; else emit codex.config_override absent; fi
if [ -n "${CLAUDE_CONFIG_DIR-}" ]; then emit claude.config_override present; else emit claude.config_override absent; fi

pf_found_renderer=0
for pf_flavor in antigravity-cli antigravity; do
  pf_renderer="$pf_home/.gemini/$pf_flavor/builtin/plugins/swarm/sidecars/swarm_board"
  emit "renderer.$pf_flavor.path" "$pf_renderer"
  if [ -f "$pf_renderer/main.mjs" ] && [ -f "$pf_renderer/index.html" ] && [ -f "$pf_renderer/app.js" ]; then
    emit "renderer.$pf_flavor.required_assets_present" yes
    pf_found_renderer=$((pf_found_renderer + 1))
  else
    emit "renderer.$pf_flavor.required_assets_present" no
  fi
done
emit renderer.assets_executed no
emit renderer.mixed_hcom_projection 'not supplied by hcom or this preflight'
if [ "$pf_found_renderer" -eq 0 ]; then warn 'Original Swarm assets were not found in the two Powerpack default locations.'; fi

if [ -n "$pf_source" ]; then
  emit source.path "$pf_source"
  if [ -r "$pf_source/Cargo.toml" ]; then
    emit source.package_version "$(sed -n 's/^version = "\([^"]*\)".*/\1/p' "$pf_source/Cargo.toml" | head -n 1)"
  fi
  if [ -r "$pf_source/src/pty/screen.rs" ] && grep -q 'fn is_antigravity_mode_hint' "$pf_source/src/pty/screen.rs"; then
    emit source.antigravity_hint_parser_present yes
  else
    emit source.antigravity_hint_parser_present no
  fi
  emit source.binary_linkage 'unverified: source presence does not prove which executable is running'
fi
warn 'The v0.7.31 release predates commit 47e6d9f (2026-11-28), which fixes idle delivery for colored agy mode hints. Both sources label themselves 0.7.31.'
emit handover.first_smoke 'Use one session per provider; verify actual receipt plus a completed task, then native-child ownership.'
emit handover.antigravity_launch_batch_limit '10 per launch command in the reviewed source; not a total fleet capacity claim'
emit handover.unverified 'Authentication, quota, child identity, delivery, permissions, process cleanup, and M1 fleet capacity'
emit preflight.missing_required_tools "$pf_missing"
emit preflight.warning_count "$pf_warnings"
emit preflight.result static_inspection_complete
exit 0

