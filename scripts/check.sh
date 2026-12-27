#!/usr/bin/env bash
# Free checks: these run on your computer and use no Claude tokens.
# Usage: bash scripts/check.sh [quick|full]     Settings: scripts/check.conf
# Installs nothing. PASS = ran and fine, FAIL = fix it, WARN = look at it, SKIP = NOT checked.
set -u
cd "$(dirname "$0")/.." || exit 1
mode="${1:-quick}"
case "$mode" in quick|full) ;; *) echo "Usage: bash scripts/check.sh [quick|full]"; exit 2;; esac

IGNORE=""; JOBS=4; NO_BUILD_OUTPUT=""; EXTRA_QUICK=""; EXTRA_FULL=""
[ -f scripts/check.conf ] && . scripts/check.conf
case "$JOBS" in ''|*[!0-9]*|0) JOBS=1;; esac

root="$PWD"; out="$root/reports/check"; tmp="$out/results"; run="$(date +%s)-$$"
mkdir -p "$tmp"
trap 'kill $(jobs -p) 2>/dev/null; echo "Stopped."; exit 130' INT TERM
n=0
has() { command -v "$1" >/dev/null 2>&1; }
next() { n=$((n+1)); res="$tmp/$run-$(printf %04d "$n")"; }
note() { next; echo "$1 $2: $3" > "$res"; }   # status, label, reason
name_of() { local d="${1#./}"; if [ "$d" = . ]; then echo root; else echo "$d" | tr '/ ' '--'; fi; }
tail_log() { tail -n 12 "$1" | cut -c1-220 | sed 's/^/    /'; }
slot() { while [ "$(jobs -rp | wc -l)" -ge "$JOBS" ]; do sleep 0.2; done; }

one() { # result file, label, folder, command...
  local res="$1" label="$2" dir="$3" log="$out/$2.log"; shift 3
  if (cd "$dir" && CI=1 "$@") > "$log" 2>&1 < /dev/null; then echo "PASS $label" > "$res"
  else { echo "FAIL $label (full log: reports/check/$label.log)"; tail_log "$log"; } > "$res"; fi
}
check() { slot; next; one "$res" "$@" & }

build() { # label, folder, file pattern ("" = any), command...
  local label="$1" dir="$2" pattern="$3" made mark="$tmp/build-started"; shift 3
  next; touch "$mark"; sleep 1
  export TURBO_FORCE=true NX_SKIP_NX_CACHE=true
  one "$res" "$label" "$dir" "$@"
  grep -q '^PASS' "$res" || return
  case " $NO_BUILD_OUTPUT " in *" ${dir#./} "*) return;; esac
  made="$(find "$dir" \( -name node_modules -o -name .git -o -name reports -o -name cache -o -name .cache -o -name .turbo -o -name .vite -o -name .gradle \) -prune \
    -o -type f -size +0 -name "${pattern:-*}" ! -name '*.log' ! -name '*.tsbuildinfo' -newer "$mark" -print 2>/dev/null | head -n 1)"
  if [ -n "$made" ]; then echo "PASS $label (made ${made#./})" > "$res"
  else echo "FAIL $label: the build said it worked but created no new ${pattern:-file}. If that is expected, add the folder to NO_BUILD_OUTPUT in scripts/check.conf" > "$res"; fi
}

dependencies() { # result file, label, folder, package manager
  local res="$1" label="$2" dir="$3" pm="$4" a="$tmp/$2-users.json" b="$tmp/$2-all.json" lines
  case "$pm" in
    npm) (cd "$dir" && npm audit --omit=dev --json > "$a" 2>/dev/null; cd "$root/$dir" && npm audit --json > "$b" 2>/dev/null);;
    pnpm) (cd "$dir" && pnpm audit --prod --json > "$a" 2>/dev/null; cd "$root/$dir" && pnpm audit --json > "$b" 2>/dev/null);;
    *) echo "SKIP $label-dependencies: the automatic check supports npm and pnpm; run your $pm audit command" > "$res"; return;;
  esac < /dev/null
  if ! lines="$(node "$root/scripts/check-helper.mjs" audit "$a" "$b")"; then
    echo "SKIP $label-dependencies: could not get the vulnerability list (offline?)" > "$res"; return; fi
  echo "$lines" | { IFS='|' read -r s1 l1; IFS='|' read -r s2 l2
    echo "$s1 $label-dependencies that reach users${l1:+: $l1}"
    echo "$s2 $label-dependencies, tools only${l2:+: $l2}"; } > "$res"
}

scan() { # result file, label, exit code that means "problem found", command...
  local res="$1" label="$2" bad="$3" log="$out/$2.log" code; shift 3
  "$@" > "$log" 2>&1 < /dev/null; code=$?
  if [ "$code" = 0 ]; then echo "PASS $label" > "$res"
  elif [ "$code" = "$bad" ]; then { echo "FAIL $label (full log: reports/check/$label.log)"; tail_log "$log"; } > "$res"
  else { echo "SKIP $label: the tool could not run (reports/check/$label.log)"; tail -n 3 "$log" | cut -c1-220 | sed 's/^/    /'; } > "$res"; fi
}

find_projects() { # file names... -> folders, leaving out ignored ones
  local name f d skip i
  for name in "$@"; do
    find . -maxdepth 5 \( -name node_modules -o -name .git -o -name reports -o -name build -o -name dist -o -name .venv -o -name venv -o -name vendor -o -name target \) -prune -o -type f -name "$name" -print
  done | while IFS= read -r f; do
    d="$(dirname "$f")"; skip=""
    for i in $IGNORE; do i="${i#./}"; i="${i%/}"; case "$d/" in "./$i/"*|*/"$i"/*) skip=1;; esac; done
    [ -z "$skip" ] && echo "$d"
  done | sort -u
}
trim() { echo "$1" | sed 's/^ *//;s/ *$//'; }
run_extra() {
  local l d c
  while IFS='|' read -r l d c <&3; do
    [ -n "$(trim "$l")" ] && check "$(trim "$l" | tr '/ ' '--')" "$(trim "$d")" bash -c "$c"
  done 3<<< "$1"
}

echo "Running $mode checks..." >&2

# --- Independent checks, several at once ---
plan="$tmp/plan"; : > "$plan"
if has node; then node scripts/check-helper.mjs plan "$IGNORE" > "$plan" || note SKIP javascript "could not read the project layout"
elif [ -n "$(find_projects package.json)" ]; then note SKIP javascript "node is not installed"; fi

while IFS='|' read -r kind label a b c <&3; do
  case "$kind" in
    NOTE|SKIP) note "$kind" "$label" "$a";;
    CHECK) if has "$b"; then check "$label" "$a" "$b" run "$c"; else note SKIP "$label" "$b is not installed"; fi;;
    AUDIT) if [ "$mode" = full ]; then slot; next; dependencies "$res" "$label" "$a" "$b" & fi;;
  esac
done 3< "$plan"

while IFS= read -r d <&3; do
  l="$(name_of "$d")-python"; bin=""
  for v in .venv venv; do [ -d "$root/$d/$v/bin" ] && bin="$root/$d/$v/bin/"; [ -d "$root/$d/$v/Scripts" ] && bin="$root/$d/$v/Scripts/"; done
  tool() { if has "$bin$1"; then echo "$bin$1"; elif has "$1"; then echo "$1"; fi; }
  ruff="$(tool ruff)"; pytest="$(tool pytest)"
  if [ -n "$ruff" ]; then check "$l-lint" "$d" "$ruff" check .; else note SKIP "$l-lint" "ruff is not installed"; fi
  if ! find "$d" \( -name node_modules -o -name .venv -o -name venv \) -prune -o \( -name 'test_*.py' -o -name '*_test.py' \) -print | grep -q .; then note SKIP "$l-test" "no tests found"
  elif [ -n "$pytest" ]; then check "$l-test" "$d" "$pytest" -q; else note SKIP "$l-test" "pytest is not installed"; fi
done 3< <(find_projects pyproject.toml requirements.txt setup.py)
while IFS= read -r d <&3; do l="$(name_of "$d")-go"
  if has go; then check "$l-vet" "$d" go vet ./...; check "$l-test" "$d" go test ./...; else note SKIP "$l" "go is not installed"; fi
done 3< <(find_projects go.mod)
while IFS= read -r d <&3; do l="$(name_of "$d")-flutter"
  if ! has flutter; then note SKIP "$l" "flutter is not installed"; continue; fi
  check "$l-analyze" "$d" flutter analyze
  if [ -d "$d/test" ]; then check "$l-test" "$d" flutter test; else note SKIP "$l-test" "no tests found"; fi
done 3< <(find_projects pubspec.yaml)

run_extra "$EXTRA_QUICK"
[ "$mode" = full ] && run_extra "$EXTRA_FULL"

if [ "$mode" = full ]; then
  if ! has gitleaks; then note SKIP secrets "gitleaks is not installed (see README-START-HERE.md)"
  elif git rev-parse HEAD >/dev/null 2>&1; then
    slot; next; scan "$res" secrets-in-git-history 9 gitleaks git . --redact --verbose --no-banner --exit-code 9 &
    slot; next; scan "$res" secrets-not-committed-yet 9 gitleaks git . --pre-commit --redact --verbose --no-banner --exit-code 9 &
  else slot; next; scan "$res" secrets 9 gitleaks dir . --redact --verbose --no-banner --exit-code 9 & fi
  if ! has semgrep; then note SKIP risky-code "semgrep is not installed (see README-START-HERE.md)"
  else
    set -- semgrep scan --config p/default --metrics=off --error --quiet --exclude reports
    for i in $IGNORE; do set -- "$@" --exclude "${i%/}"; done
    slot; next; scan "$res" risky-code 1 "$@" . &
  fi
fi
wait

# --- Builds, one after another, because one can need another's files ---
if [ "$mode" = full ]; then
  while IFS='|' read -r kind label a b c <&3; do
    [ "$kind" = BUILD ] || continue
    if has "$b"; then build "$label" "$a" "" "$b" run "$c"; else note SKIP "$label" "$b is not installed"; fi
  done 3< "$plan"
  while IFS= read -r d <&3; do
    l="$(name_of "$d")"; next; one "$res" "$l-gradle-lint" "$d" bash ./gradlew lint --console=plain
    # Move old packages aside, so an old one can never pass as new.
    old="$root/reports/previous-android/$l"
    find "$d" -path '*/build/outputs/*' -type f \( -name '*.apk' -o -name '*.aab' \) 2>/dev/null | grep -i release | while IFS= read -r f; do mkdir -p "$old" && mv -f "$f" "$old/"; done
    build "$l-gradle-release" "$d" "*.apk" bash ./gradlew assembleRelease --console=plain
  done 3< <(find_projects gradlew)
else
  while IFS= read -r d <&3; do note SKIP "$(name_of "$d")-gradle" "runs in full mode"; done 3< <(find_projects gradlew)
  while IFS='|' read -r kind label _ <&3; do [ "$kind" = BUILD ] && note SKIP "$label" "runs in full mode"; done 3< "$plan"
fi

# --- Summary ---
commit="$(git rev-parse --short HEAD 2>/dev/null || echo 'no commit')"; [ -n "$(git status --porcelain 2>/dev/null)" ] && commit="$commit+"
all="$tmp/all"; : > "$all"; for f in "$tmp/$run"-*; do [ -f "$f" ] && cat "$f" >> "$all"; done
count() { grep -c "^$1 " "$all"; }
{
  echo "Checks ($mode) $(date '+%F %H:%M') at $commit"
  [ -n "$IGNORE" ] && echo "Left out: $IGNORE (still scanned for secrets)"
  for s in FAIL WARN SKIP PASS NOTE; do awk -v s="$s" '/^(FAIL|WARN|SKIP|PASS|NOTE) /{p=($1==s)} p' "$all"; done
  echo "TOTAL: $(count FAIL) failed, $(count WARN) to look at, $(count SKIP) not checked, $(count PASS) passed"
} > "$out/summary.txt"
cat "$out/summary.txt"
failed="$(count FAIL)"; passed="$(count PASS)"
# Clean up this script's own small result files. Fixed path, inside the project only.
rm -rf reports/check/results
[ "$failed" = 0 ] && [ "$passed" != 0 ]
