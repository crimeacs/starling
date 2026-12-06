#!/bin/bash
# independent re-score: stage a copy of each arm lib, restore ONLY upstream reference tests, run oracle
set -u
ROOT=/Users/anovosel/Documents/starling
REF=$HOME/.cache/starling-bench/work
OUT=/private/tmp/claude-503/s/207923362534/scratchpad/rescore
rm -rf "$OUT"; mkdir -p "$OUT"
for arm in arm-x arm-y arm-z; do
  for pair in "voluptuous:voluptuous/tests" "tinydb:tests"; do
    lib=${pair%%:*}; rel=${pair##*:}
    st="$OUT/$arm/$lib"; mkdir -p "$OUT/$arm"
    cp -R "$ROOT/work/viralbench/arms/$arm/$lib" "$st"
    rm -rf "$st/$rel"; cp -R "$REF/$lib-reference/$rel" "$st/$rel"
    echo "== $arm $lib $(date +%T)"
    python3 "$ROOT/bench/score_commit0.py" "$lib" --dir "$st" > "$OUT/$arm-$lib.json" 2> "$OUT/$arm-$lib.err"
    echo "exit=$?"; cat "$OUT/$arm-$lib.json"
    cp "$st/.bench-junit.xml" "$OUT/$arm-$lib.junit.xml" 2>/dev/null
  done
done
echo DONE
