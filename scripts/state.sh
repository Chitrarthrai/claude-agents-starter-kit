#!/usr/bin/env bash
# Small facts for the audit commands, so Claude does not spend tokens on git.
# bash scripts/state.sh                 date, commit (+ = uncommitted changes), fingerprint
# bash scripts/state.sh changes         files changed but not committed
# bash scripts/state.sh since <commit>  files changed since that commit
set -u
cd "$(dirname "$0")/.." || exit 1
if ! git rev-parse HEAD >/dev/null 2>&1; then
  case "${1:-}" in changes|since) echo "No git history: treat every file as changed."; exit 1;; esac
  echo "date=$(date +%F) commit=none fingerprint=none"; exit 0
fi
changes() { { git diff --name-only HEAD; git ls-files -o --exclude-standard; } | sort -u; }
case "${1:-}" in
  "") dirty=""; [ -n "$(changes)" ] && dirty="+"
      fp="$({ git diff HEAD; git ls-files -o --exclude-standard | while IFS= read -r f; do [ -f "$f" ] && git hash-object -- "$f" && echo "$f"; done; } | git hash-object --stdin | cut -c1-12)"
      echo "date=$(date +%F) commit=$(git rev-parse --short HEAD)$dirty fingerprint=$fp";;
  changes) changes;;
  since) c="${2:-}"; c="${c%+}"
      if [ -z "$c" ] || ! git rev-parse --verify --quiet "$c^{commit}" >/dev/null; then echo "Commit '${c}' not found: treat every file as changed."; exit 1; fi
      { git diff --name-only "$c"; git ls-files -o --exclude-standard; } | sort -u;;
  *) echo "Usage: bash scripts/state.sh [changes | since <commit>]"; exit 2;;
esac
