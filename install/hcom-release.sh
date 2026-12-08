#!/usr/bin/env bash
# Shared by install.sh and the tag workflow. ROOT points to the Starling checkout.
HCOM_REPO="https://github.com/aannoo/hcom.git"
HCOM_COMMIT="47e6d9f94618e695f2e6125c2fe1553149dd62eb" # hcom 0.7.31, MIT
PATCH="$ROOT/install/hcom-starling.patch"

hcom_sha256() {
  "${NODE:-node}" -e '
    const fs = require("node:fs");
    const crypto = require("node:crypto");
    console.log(crypto.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex"));
  ' "$1"
}

hcom_asset_name() {
  local platform arch patch_sha
  case "$(uname -s)" in
    Darwin) platform=darwin ;;
    Linux) platform=linux ;;
    *) return 1 ;;
  esac
  case "$(uname -m)" in
    arm64|aarch64) arch=arm64 ;;
    x86_64|amd64) arch=x86_64 ;;
    *) return 1 ;;
  esac
  patch_sha="$(hcom_sha256 "$PATCH")" || return 1
  printf 'hcom-%s-%s-%s-%s.tar.gz\n' "$platform" "$arch" "$HCOM_COMMIT" "$patch_sha"
}

hcom_release_base() {
  local remote repo tag
  if [[ -n "${STARLING_RELEASE_URL:-}" ]]; then
    printf '%s\n' "${STARLING_RELEASE_URL%/}"
    return
  fi
  if [[ -e "$ROOT/.git" ]] && remote="$(git -C "$ROOT" remote get-url origin 2>/dev/null)"; then
    case "$remote" in
      https://github.com/*) repo="${remote#https://github.com/}" ;;
      git@github.com:*) repo="${remote#git@github.com:}" ;;
      ssh://git@github.com/*) repo="${remote#ssh://git@github.com/}" ;;
      *) return 1 ;;
    esac
    repo="${repo%/}"
    repo="${repo%.git}"
  else
    repo="${STARLING_DEFAULT_REPO-crimeacs/starling}"
  fi
  [[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || return 1
  tag=""
  if [[ -e "$ROOT/.git" ]]; then
    tag="$(git -C "$ROOT" tag --points-at HEAD --list 'v[0-9]*' --sort=-version:refname 2>/dev/null | sed -n '1p')" || tag=""
  fi
  if [[ "$tag" =~ ^v[0-9][A-Za-z0-9._-]*$ ]]; then
    printf 'https://github.com/%s/releases/download/%s\n' "$repo" "$tag"
  else
    printf 'https://github.com/%s/releases/latest/download\n' "$repo"
  fi
}
