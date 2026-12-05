#!/usr/bin/env bash
# Release D: export this checkout's main as a NEW repository with one clean root commit.
# The working repo (its worktrees, live swarms and full history) is left untouched; the old
# history is archived as a git bundle. Nothing is pushed.
#
#   work/release/d-public-export.sh <out-dir> [--bundle <file>] [--ref main]
#     env STARLING_PUBLIC_AUTHOR="Name <email>"  author/committer of the root commit (required)
#
# Exit 0 only if the export's tree AND history pass the privacy scan.
set -euo pipefail
OUT="${1:-}"; shift || true
REF=main; BUNDLE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --ref) REF="$2"; shift ;;
    --bundle) BUNDLE="$2"; shift ;;
    *) echo "unknown flag $1" >&2; exit 2 ;;
  esac
  shift
done
[[ -n "$OUT" ]] || { echo "usage: $0 <out-dir> [--bundle <file>] [--ref main]" >&2; exit 2; }
[[ -n "${STARLING_PUBLIC_AUTHOR:-}" ]] || { echo "set STARLING_PUBLIC_AUTHOR=\"Name <email>\" (the public identity)" >&2; exit 2; }
[[ "$STARLING_PUBLIC_AUTHOR" =~ ^(.+)\ \<(.+)\>$ ]] || { echo "STARLING_PUBLIC_AUTHOR must look like: Name <email>" >&2; exit 2; }
AUTHOR_NAME="${BASH_REMATCH[1]}"; AUTHOR_EMAIL="${BASH_REMATCH[2]}"
SRC="$(git rev-parse --show-toplevel)"
[[ ! -e "$OUT" ]] || { echo "$OUT exists; refusing to overwrite" >&2; exit 1; }
SHA="$(git -C "$SRC" rev-parse --verify "$REF^{commit}")"

if [[ -n "$BUNDLE" ]]; then
  git -C "$SRC" bundle create "$BUNDLE" --all
  git bundle verify "$BUNDLE" >/dev/null
  echo "history archived: $BUNDLE"
fi

mkdir -p "$OUT"
git -C "$SRC" archive --format=tar "$SHA" | tar -x -C "$OUT"
git -C "$OUT" init -q -b main
git -C "$OUT" add -A
GIT_AUTHOR_NAME="$AUTHOR_NAME" GIT_AUTHOR_EMAIL="$AUTHOR_EMAIL" \
GIT_COMMITTER_NAME="$AUTHOR_NAME" GIT_COMMITTER_EMAIL="$AUTHOR_EMAIL" \
  git -C "$OUT" commit -q -m "Starling: first public release" \
  -m "Exported from a private working repository at ${SHA:0:12}; earlier history is archived privately."
echo "exported $REF ${SHA:0:12} -> $OUT ($(git -C "$OUT" ls-files | wc -l | tr -d ' ') files, 1 commit)"

# Privacy scan: tree, every commit's metadata, and every blob ever reachable (here: one commit).
PRIVATE='anovosel|foresyn|sweat ?ai|novoselov|crimeacs|yandex\.ru'
fail=0
if git -C "$OUT" grep -I -n -i -E "$PRIVATE" HEAD >/tmp/.d-scan.$$ 2>/dev/null; then
  echo "PRIVATE WORDS IN TREE:"; head -40 /tmp/.d-scan.$$; fail=1
fi
if git -C "$OUT" grep -I -n -w -i arsh HEAD >/tmp/.d-scan.$$ 2>/dev/null; then
  echo "PRIVATE NAME (arsh) IN TREE:"; head -20 /tmp/.d-scan.$$; fail=1
fi
if git -C "$OUT" grep -I -n -E '/Users/[A-Za-z0-9._-]+/|/home/[a-z][a-z0-9_-]+/' HEAD -- . ':!*.test.mjs' >/tmp/.d-scan.$$ 2>/dev/null; then
  echo "HOME PATHS IN TREE:"; head -20 /tmp/.d-scan.$$; fail=1
fi
if git -C "$OUT" grep -I -n -E 'sk-(ant|proj)-[A-Za-z0-9_-]{20,}|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----' HEAD >/tmp/.d-scan.$$ 2>/dev/null; then
  echo "SECRET-LIKE STRINGS IN TREE:"; head -20 /tmp/.d-scan.$$; fail=1
fi
if git -C "$OUT" log --format='%an %ae %cn %ce %B' | grep -i -E "$PRIVATE" >/dev/null; then
  echo "PRIVATE WORDS IN COMMIT METADATA"; fail=1
fi
if command -v gitleaks >/dev/null; then
  gitleaks detect --source "$OUT" --no-banner --redact >/dev/null 2>&1 || { echo "gitleaks found secrets"; fail=1; }
fi
rm -f /tmp/.d-scan.$$
[[ $fail == 0 ]] && echo "PRIVACY_SCAN_CLEAN" || { echo "PRIVACY_SCAN_FAILED"; exit 1; }
