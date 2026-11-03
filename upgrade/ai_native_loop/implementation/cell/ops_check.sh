#!/usr/bin/env bash
# Operations check of the AI Native dev cell (A2 QE-T103; S12-P13). Read-only on the live cell:
#   W  staging retention: retention_probe.py in the worker (dry runs on the live root, --apply only on a /tmp copy);
#   D  lexical retention: ai_native.prune_superseded_lexical_builds dry run as the schema owner inside a rolled-back
#      transaction, and its ACL (no EXECUTE for PUBLIC or the runtime role, which is refused);
#   O  health: control-api /api/control/healthz and /readyz read inside its container (no host port), with the dependency
#      the readiness answer names; log ACL: owner and mode of every cell container log file and of the Docker data root,
#      and the log driver's rotation options.
#   O  readiness dependency (only with --db-pause or --db-stop, a labelled dev-cell fault): the cell's PostgreSQL container is
#      paused (stalled) or stopped; /readyz must answer 503 naming postgres unavailable, with its reason and a request id,
#      within 5 s (the compose healthcheck timeout; A3-E C2 bounds the probe at 2 s), then 200 ready after it.
# Prints `name=value` lines and a last line `ops_check=PASS|FAIL`. No log or row content is printed.
# Usage: bash ops_check.sh [--db-pause|--db-stop]   (from any directory, as the cell owner)
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
C="$HERE/cell.sh"
pg() { bash "$C" compose exec -T portal-postgres psql -U portal -d portal_control -v ON_ERROR_STOP=1 -At "$@"; }
fail=0
check() { echo "$1=$2"; [[ "$2" == PASS* ]] || fail=1; }

probe="$(docker exec -i ai-native-cell-ai-native-worker-1 python3 -I -B - < "$HERE/retention_probe.py" 2>&1)"
printf '%s\n' "$probe" | sed '$d' | python3 -c 'import json,sys; d=json.load(sys.stdin); print("staging_default=" + json.dumps(d["live_default"], separators=(",", ":"))); print("staging_age0_dry_run=" + json.dumps(d["live_age0_dry_run"], separators=(",", ":"))); print("staging_copy_apply=" + json.dumps(d["copy_apply_age0"], separators=(",", ":")))' 2>/dev/null
check staging_retention "$(printf '%s\n' "$probe" | sed -n 's/^retention_probe=//p')"

now_ms="$(date +%s%3N)"
dry="$(pg -c "BEGIN; SELECT coalesce(action, 'NONE') || ':' || count(*) FROM ai_native.prune_superseded_lexical_builds($now_ms, 3600000, 100, false) GROUP BY action; ROLLBACK;" 2>&1 | grep -v -E '^(BEGIN|ROLLBACK)$' | tr '\n' ' ')"
builds="$(pg -c "SELECT count(*) || ' builds / ' || count(DISTINCT workspace_id) || ' workspaces' FROM ai_native.lexical_index_builds" 2>&1)"
echo "lexical_dry_run=${dry:-no candidate} over $builds"
[[ "$dry" != *DELETED* && "$dry" != *ERROR* ]] && check lexical_dry_run_deleted_nothing PASS || check lexical_dry_run_deleted_nothing FAIL
acl="$(pg -c "SELECT has_function_privilege('public', p.oid, 'EXECUTE') || ',' || has_function_privilege('portal_research_runtime', p.oid, 'EXECUTE') FROM pg_proc p WHERE p.proname = 'prune_superseded_lexical_builds' AND p.pronamespace = 'ai_native'::regnamespace")"
runtime="$(pg -c "BEGIN; SET LOCAL ROLE portal_research_runtime; SELECT 1 FROM ai_native.prune_superseded_lexical_builds($now_ms, 3600000, 1, false); ROLLBACK;" 2>&1 | grep -o 'permission denied[^"]*' | head -1)"
echo "lexical_acl=execute public,runtime=$acl · runtime call: ${runtime:-NOT refused}"
[[ "$acl" == "false,false" && "$runtime" == permission\ denied* ]] && check lexical_acl PASS || check lexical_acl FAIL

health="$(docker exec ai-native-cell-control-api-1 wget -qO- http://127.0.0.1:4000/api/control/healthz 2>&1)"
ready="$(docker exec ai-native-cell-control-api-1 wget -qO- http://127.0.0.1:4000/api/control/readyz 2>&1)"
echo "healthz=$(printf '%s' "$health" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["status"], "build_commit=" + str(d.get("build_commit")))' 2>&1)"
echo "readyz=$(printf '%s' "$ready" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["status"], json.dumps(d.get("dependencies"), separators=(",", ":")))' 2>&1)"
[[ "$ready" == *'"postgres":"ready"'* ]] && check readiness_names_postgres PASS || check readiness_names_postgres FAIL

# readyz as control-api answers it inside its container: "<status> <body>" or "no answer" after 20 s (node fetch keeps the 503 body).
readyz() { docker exec ai-native-cell-control-api-1 node -e 'fetch("http://127.0.0.1:4000/api/control/readyz", { signal: AbortSignal.timeout(20000) }).then(async (r) => console.log(r.status, await r.text()), () => console.log("no answer"))' 2>&1; }
db_fault() {  # $1 = pause | stop: a labelled dev-cell fault on the cell PostgreSQL, then readyz while it lasts and after it
  local db t0 t1 down back
  db="$(docker ps -q --filter label=com.docker.compose.project=ai-native-cell --filter label=com.docker.compose.service=portal-postgres)"
  if [[ "$1" == pause ]]; then docker pause "$db" >/dev/null; else docker stop -t 10 "$db" >/dev/null; fi
  t0=$(date +%s.%N); down="$(readyz)"; t1=$(date +%s.%N)
  if [[ "$1" == pause ]]; then docker unpause "$db" >/dev/null; else docker start "$db" >/dev/null; fi
  back=""; for _ in $(seq 1 40); do back="$(readyz)"; [[ "$back" == "200 "*'"postgres":"ready"'* ]] && break; sleep 3; done
  echo "readyz_db_${1}_body=$(printf '%s' "$down" | head -c 300)"
  echo "readyz_db_${1}=$(printf '%s' "$down" | grep -o -E '^(no answer|[0-9]{3})')$(printf '%s' "$down" | grep -o '"postgres":"[a-z_]*"' | sed 's/^/ /') after $(echo "$t1-$t0" | bc) s · after the fault: $(printf '%s' "$back" | grep -o -E '^[0-9]{3}') $(printf '%s' "$back" | grep -o '"postgres":"[a-z_]*"')"
  echo "readyz_db_${1}_reason=$(printf '%s' "$down" | grep -o '"reason":"[A-Z_]*"' | head -1) $(printf '%s' "$down" | grep -o '"request_id":"[A-Za-z0-9_-]*"')"
  [[ "$down" == "503 "*'"postgres":"unavailable"'* && "$down" == *'"reason":"'* && "$down" == *'"request_id":"'* && "$down" != *'REQUEST_REJECTED'*
     && $(echo "$t1-$t0 < 5" | bc) -eq 1 && "$back" == "200 "*'"postgres":"ready"'* ]] && check "readiness_db_${1}" PASS || check "readiness_db_${1}" FAIL
}
case "${1:-}" in --db-pause) db_fault pause ;; --db-stop) db_fault stop ;; esac

root="$(docker info -f '{{.DockerRootDir}}')"
echo "docker_root=$(stat -c '%U %a' "$root") containers_dir=$(stat -c '%U %a' "$root/containers")"
bad=0; n=0; rot=""
for id in $(docker ps -q --filter label=com.docker.compose.project=ai-native-cell); do
  log="$(docker inspect -f '{{.LogPath}}' "$id")"; name="$(docker inspect -f '{{.Name}}' "$id")"
  rot="$rot ${name#/}:$(docker inspect -f '{{.HostConfig.LogConfig.Type}}{{range $k, $v := .HostConfig.LogConfig.Config}},{{$k}}={{$v}}{{end}}' "$id")"
  n=$((n + 1))
  mode="$(stat -c '%U %a' "$log" 2>/dev/null || echo missing)"
  dirmode="$(stat -c '%a' "$(dirname "$log")" 2>/dev/null || echo missing)"
  [[ "$mode" == "$(id -un) "6[04]0 && "$dirmode" == 7[01]0 ]] || { bad=$((bad + 1)); echo "log_file_open=${name#/} $mode dir $dirmode"; }
done
echo "log_files=$n containers, not owner-only: $bad"
echo "log_rotation=$rot"
[[ $n -gt 0 && $bad -eq 0 && "$(stat -c '%a' "$root")" == 7[01]0 ]] && check log_acl PASS || check log_acl FAIL
echo "ops_check=$([[ $fail -eq 0 ]] && echo PASS || echo FAIL)"
exit $fail
