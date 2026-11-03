#!/usr/bin/env bash
# Targeted stability runs of the F76 burst (S12-A3 W3E, A3 §9.2): `QE-P30d-library-next-page` n times in a row
# on the running cell, the same workload every run (the spec's own max(202, P30D_BURST, earlier receipts)), a
# fresh tag per run (P30D_RUN_TAG). Every run's receipt, shareable copy, Playwright log and JSON report are kept
# under receipts/<commit12>/stability/<stamp>/run-<i>/, failures included, before the next run overwrites them.
#
#   bash stability_burst.sh <n>          from anywhere; Playwright runs from apps/portal/frontend
#
# It only runs the spec: it never calls cell.sh, docker or compose, never resets a volume, never restarts or
# reconfigures a service, opens no port and reads no credential (the spec signs in through cell.ts as usual).
# Env passed through to the spec: P30D_BURST (raises the workload, never lowers it), P30D_SETUP_PARALLEL (4 as
# the closing; another value is written into each receipt's limitation), AI_NATIVE_CELL_ORIGIN, AI_NATIVE_CELL_HOME.
# Exit status: 0 when every run passed, 1 otherwise, 2 on bad usage.
set -uo pipefail

n="${1:-}"
[[ "$n" =~ ^[1-9][0-9]*$ ]] || { echo "usage: stability_burst.sh <n>   (n >= 1 runs in a row)" >&2; exit 2; }

CELL="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONTEND="$(cd "$CELL/../../../../apps/portal/frontend" && pwd)"
HOME_DIR="${AI_NATIVE_CELL_HOME:-$HOME/.config/ai-native-cell}"
TEST_ID="QE-P30d-library-next-page"
SPEC="e2e/ai-native/real/qe-p30d-library-page.real-spec.ts"
CONFIG="e2e/ai-native/real/playwright.real.config.ts"

[[ -f "$HOME_DIR/cell-identity.json" ]] || { echo "stability_burst: no cell identity in $HOME_DIR (cell.sh identity)" >&2; exit 2; }
commit12="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["git_commit"][:12])' "$HOME_DIR/cell-identity.json")"
receipts="$HOME_DIR/receipts/$commit12"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
tag_stamp="$(echo "$stamp" | tr '[:upper:]' '[:lower:]')"
out="$receipts/stability/$stamp"
umask 077
mkdir -p "$out" && chmod 700 "$HOME_DIR/receipts" "$receipts" "$receipts/stability" "$out" 2>/dev/null

# One line from a kept receipt: status, workload, and the burst's read classes (records from the first write on).
summarize() {
  python3 -I - "$1" <<'PY'
import json, sys
body = json.load(open(sys.argv[1]))
burst = body.get("burst") or {}
start = burst.get("started_ms") or 0
def classes(kind):
    counts = {}
    for record in burst.get("request_lifecycle", []):
        if record.get("kind") == kind and record.get("started_ms", 0) >= start and start:
            counts[record["class"]] = counts.get(record["class"], 0) + 1
    return counts
def words(counts):
    return " ".join(f"{name}={value}" for name, value in sorted(counts.items())) or "none"
events = [event for event in burst.get("stream_events", []) if event.get("received_ms", 0) >= start and start]
print(f"{body.get('status')} · workload {burst.get('workload')} · acked {len(burst.get('acknowledged', []))} · "
      f"stream events {len(events)} · quiet {'yes' if burst.get('quiet_reached') else 'no'} · "
      f"snapshot [{words(classes('snapshot'))}] · list [{words(classes('list'))}] · page streams {sum(classes('events').values())}")
PY
}

# "<path> <mtime_ns> <size>" per existing file, so a rewrite within the same second still counts as a new write.
stamp_of() {
  python3 -I -c 'import os, sys
for path in sys.argv[1:]:
    if os.path.exists(path):
        st = os.stat(path); print(f"{path} {st.st_mtime_ns} {st.st_size}")' "$@"
}

lines=()
passed=0
streak=0
best=0
cd "$FRONTEND" || exit 2
for ((i = 1; i <= n; i++)); do
  run="$out/run-$i"
  mkdir -p "$run"
  kept="$receipts/$TEST_ID.json $receipts/$TEST_ID.shareable.json $HOME_DIR/receipts/playwright-real-report.json"
  # shellcheck disable=SC2086
  before="$(stamp_of $kept)"
  attempts_before="$(ls "$receipts/attempts" 2>/dev/null | sort)"
  P30D_RUN_TAG="s${tag_stamp}r${i}-" npx playwright test -c "$CONFIG" "$SPEC" > "$run/playwright.log" 2>&1
  rc=$?
  # A file this run wrote (new, or a newer write than before it) is kept; one it did not write is not passed off as its own.
  for file in $kept; do
    [[ -f "$file" ]] || continue
    [[ "$(stamp_of "$file")" == "$(grep -F "$file " <<< "$before")" ]] || cp -p "$file" "$run/"
  done
  comm -13 <(echo "$attempts_before") <(ls "$receipts/attempts" 2>/dev/null | sort) > "$run/attempt-folders.txt"
  if [[ -f "$run/$TEST_ID.json" ]]; then
    line="$(summarize "$run/$TEST_ID.json" 2>/dev/null || echo "receipt unreadable")"
  else
    line="no receipt written this run (see playwright.log)"
  fi
  if [[ $rc -eq 0 ]]; then
    passed=$((passed + 1))
    streak=$((streak + 1))
  else
    streak=0
  fi
  (( streak > best )) && best=$streak
  entry="run $i/$n · rc $rc · $line · $run"
  lines+=("$entry")
  echo "$entry"
done

summary="summary · $passed of $n passed · longest run of passes in a row $best · three in a row at this workload: $([[ $best -ge 3 ]] && echo yes || echo no) · kept in $out"
echo "$summary"
printf '%s\n' "${lines[@]}" "$summary" > "$out/summary.txt"
[[ $passed -eq $n ]]
