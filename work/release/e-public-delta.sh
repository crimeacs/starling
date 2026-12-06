set -e
SRC=/Users/anovosel/Documents/starling
# Builds a candidate copy of the public checkout with the changes on main between $B and $R. Pushes nothing.
P=$(cat ~/.starling-publish-dir)/public
S=${S:?set S to a scratch dir}; C=$S/pubcand; B=${B:?main commit the public repo was last synced from}; R=${R:-main}
[ -e "$C" ] && { echo "$C exists"; exit 1; }
cp -R "$P" "$C"; (cd "$C" && git update-index -q --refresh)
cd "$SRC"
git -C "$P" ls-files > $S/pubfiles
EX="validation/cli-regressions.test.mjs validation/global-install.test.mjs bridge/spawn-official-antigravity.mjs .gitignore validation/v2-acceptance.test.mjs"
grep -v -x -F -f <(echo $EX | tr " " "\n") $S/pubfiles > $S/pubfiles.plain
git diff --binary $B $R -- $(cat $S/pubfiles.plain) > $S/pub-plain.patch
(cd "$C" && git apply --index $S/pub-plain.patch && echo plain-applied)
for f in $EX; do git diff $B $R -- "$f" > $S/one.patch; [ -s $S/one.patch ] || { echo "unchanged $f"; continue; }
  if [ "$f" = validation/global-install.test.mjs ]; then sed -i "" "s/'starling', 'start-swarm.sh', 'install.sh'/'starling', 'install.sh'/" $S/one.patch; fi
  (cd "$C" && git apply --index $S/one.patch && echo "ok $f" || echo "FAIL $f"); done
for f in $(git diff --name-status $B $R | awk '$1=="A"{print $2}' | grep -v -E "^(work|film|background|research|docs/retrospectives)/|^validation/(messaging|native_children|preflight)/"); do mkdir -p "$C/$(dirname $f)"; git show $R:$f > "$C/$f"; done
echo "== deleted on main but in public:"; git diff --name-status $B $R -- $(cat $S/pubfiles) | grep "^D" || true
cd "$C"; git add -A; git diff --cached --stat | tail -1
echo "== private"; git grep --cached -I -n -i -E "anovosel|foresyn|sweat ?ai|novoselov|yandex\.ru" | cut -c1-170 | head || true
git grep --cached -I -n -w -i arsh | head -3 || true
echo "== home paths"; git grep --cached -I -n -E "/Users/[A-Za-z0-9._-]+/|/home/[a-z][a-z0-9_-]+/" -- . ":!*.test.mjs" | cut -c1-170 | head || true
echo "== secrets"; git grep --cached -I -n -E "sk-(ant|proj)-[A-Za-z0-9_-]{20,}|github_pat_|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|PRIVATE KEY-----" | head -3 || true
echo "== emails"; git grep --cached -I -h -o -E "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}" | sort | uniq -c | sort -rn | head -12
