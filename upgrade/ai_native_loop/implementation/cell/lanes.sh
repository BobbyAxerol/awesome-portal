#!/usr/bin/env bash
# Fast / db_worker lanes of the AI Native closing (A4 §7.1, §9.3; packet A4-E), compared with a committed baseline as SETS.
#
#   bash lanes.sh <tree-dir> [--out DIR] [--lane fast|db_worker|all] [--baseline FILE] [--write-baseline <full-sha>]
#
# Lanes (the same commands as the A3 / A4 lead lanes; nothing installed, node_modules must already be in the tree):
#   fast       contracts_vitest   packages/contracts      vitest run --no-cache --maxWorkers=2
#              control_api_tsc    apps/control-api        tsc --noEmit -p tsconfig.build.json
#              fe_vitest          apps/portal/frontend    vitest run src/features/ai-native src/research src/app src/portal
#                                                         src/execution/execution.test.tsx
#              fe_tsc             apps/portal/frontend    tsc --noEmit -p tsconfig.json
#              e2e_tsc            apps/portal/frontend    tsc over e2e/ai-native/real/*.ts (a temporary tsconfig, removed after)
#   db_worker  control_api_db     apps/control-api        vitest run test/ai-native test/research test/health test/a3
#                                                         test/control-api-identity, under flock $AI_NATIVE_LANES_DB_LOCK
#                                                         (default /tmp/a4_db.lock) on $TEST_DATABASE_URL (default: the
#                                                         local dev test database of the Portal stack; never printed)
# A failure is a Vitest test FILE or a tsc `file: TSnnnn` pair (cell/lanes_compare.py). The run is compared with
# `cell/lanes_baseline.json` (the failure sets of a full run on the baseline commit) unless --baseline names another file.
# --write-baseline <sha> writes the baseline file from this run instead of comparing (only from a complete run).
#
# Output: DIR (default <tree-dir>/../lanes_out-<stamp>, mode 700) holds each lane's raw log, the Vitest JSON reports,
# lanes_plan.tsv, lanes_result.json and compare.txt.
# Exit codes: 0 same as (or fewer than) the baseline · 1 a new failure or a lane without a result · 2 usage.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
usage() { sed -n '2,24p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit "${1:-2}"; }
die() { echo "lanes: $*" >&2; exit 2; }

tree=""; out=""; lane=all; baseline="$HERE/lanes_baseline.json"; write_sha=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help) usage 0 ;;
    --out) out="${2:?--out DIR}"; shift 2 ;;
    --lane) lane="${2:?--lane fast|db_worker|all}"; shift 2 ;;
    --baseline) baseline="${2:?--baseline FILE}"; shift 2 ;;
    --write-baseline) write_sha="${2:?--write-baseline <full-sha>}"; shift 2 ;;
    -*) die "unknown option $1" ;;
    *) [[ -z "$tree" ]] || die "one tree only"; tree="$1"; shift ;;
  esac
done
[[ -n "$tree" ]] || usage
tree="$(cd "$tree" && pwd)" || die "no such tree"
case "$lane" in fast|db_worker|all) ;; *) die "--lane must be fast, db_worker or all" ;; esac
[[ -n "$write_sha" ]] && { [[ "$write_sha" =~ ^[0-9a-f]{40}$ ]] || die "--write-baseline needs a full 40-hex sha"; [[ "$lane" == all ]] || die "a baseline is written from --lane all"; }
[[ -n "$write_sha" || -f "$baseline" ]] || die "no baseline file $baseline"
for p in packages/contracts apps/control-api apps/portal/frontend features/roadmap-task-board/frontend; do
  [[ -e "$tree/$p/node_modules" ]] || die "$p/node_modules is missing (bootstrap_clean_checkout.sh installs or links it)"
done
tree_sha="$(git -C "$tree" rev-parse HEAD 2>/dev/null || true)"
[[ -n "$out" ]] || out="$(dirname "$tree")/lanes_out-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$out" && chmod 700 "$out"
out="$(cd "$out" && pwd)"
: > "$out/lanes_plan.tsv"
DB_URL="${TEST_DATABASE_URL:-postgres://portal:portal@127.0.0.1:55432/portal_control}"
DB_LOCK="${AI_NATIVE_LANES_DB_LOCK:-/tmp/a4_db.lock}"

# run <name> <kind> <group> <dir> <cmd...>: one lane, its rc and seconds into the plan; output into <out>/<name>.log
run() {
  local name="$1" kind="$2" group="$3" dir="$4" t0 rc; shift 4
  t0=$(date +%s)
  set +e
  (cd "$tree/$dir" && "$@") > "$out/$name.log" 2>&1
  rc=$?
  set -e
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$name" "$kind" "$group" "$dir" "$rc" "$(( $(date +%s) - t0 ))" >> "$out/lanes_plan.tsv"
  echo "$name rc=$rc $(( $(date +%s) - t0 ))s"
}
json() { echo "--reporter=default" "--reporter=json" "--outputFile=$out/$1.json"; }

e2e_cfg=""
cleanup() { [[ -z "$e2e_cfg" ]] || rm -f "$e2e_cfg"; }
trap cleanup EXIT

if [[ "$lane" == fast || "$lane" == all ]]; then
  # shellcheck disable=SC2046
  run contracts_vitest vitest fast packages/contracts timeout 900 ./node_modules/.bin/vitest run --no-cache --maxWorkers=2 $(json contracts_vitest)
  run control_api_tsc tsc fast apps/control-api npx tsc --noEmit -p tsconfig.build.json
  # shellcheck disable=SC2046
  run fe_vitest vitest fast apps/portal/frontend timeout 3600 npx vitest run src/features/ai-native src/research src/app src/portal src/execution/execution.test.tsx $(json fe_vitest)
  run fe_tsc tsc fast apps/portal/frontend npx tsc --noEmit -p tsconfig.json
  e2e_cfg="$tree/apps/portal/frontend/tsconfig.e2e-lanes-$$.json"
  (cd "$tree/apps/portal/frontend" && ls e2e/ai-native/real/*.ts) | python3 -I -c 'import json, sys; print(json.dumps({"extends": "./tsconfig.json", "compilerOptions": {"noEmit": True, "types": ["node"]}, "include": [l.strip() for l in sys.stdin]}))' > "$e2e_cfg"
  run e2e_tsc tsc fast apps/portal/frontend npx tsc -p "$(basename "$e2e_cfg")"
  rm -f "$e2e_cfg"; e2e_cfg=""
fi
if [[ "$lane" == db_worker || "$lane" == all ]]; then
  # shellcheck disable=SC2046
  run control_api_db vitest db_worker apps/control-api flock "$DB_LOCK" env TEST_DATABASE_URL="$DB_URL" timeout 3600 npx vitest run test/ai-native test/research test/health test/a3 test/control-api-identity $(json control_api_db)
fi

python3 -I "$HERE/lanes_compare.py" collect "$out" "$tree" "$tree_sha"
if [[ -n "$write_sha" ]]; then
  # a lane tree copied without .git (e.g. a tar of the commit) carries no head: the sha is then the operator's word
  [[ -z "$tree_sha" || "$tree_sha" == "$write_sha" ]] || die "the tree is at $tree_sha, not $write_sha"
  [[ -n "$tree_sha" ]] || echo "lanes: $tree has no git head; the baseline records $write_sha as given"
  python3 -I "$HERE/lanes_compare.py" baseline "$out/lanes_result.json" "$baseline" "$write_sha"
  exit $?
fi
set +e
python3 -I "$HERE/lanes_compare.py" compare "$out/lanes_result.json" "$baseline" | tee "$out/compare.txt"
rc=${PIPESTATUS[0]}
set -e
exit "$rc"
