#!/usr/bin/env bash
# Operations check of the AI Native dev cell (A2 QE-T103; S12-P13). Read-only on the live cell:
#   W  staging retention: retention_probe.py in the worker (dry runs on the live root, --apply only on a /tmp copy);
#   D  lexical retention: ai_native.prune_superseded_lexical_builds dry run as the schema owner inside a rolled-back
#      transaction, and its ACL (no EXECUTE for PUBLIC or the runtime role, which is refused);
#   O  health: control-api /api/control/healthz and /readyz read inside its container (no host port), with the dependency
#      the readiness answer names; log ACL: owner and mode of every cell container log file and of the Docker data root,
#      and the log driver's rotation options.
#   O  readiness dependency (only with --db-pause, a labelled dev-cell fault): the cell's PostgreSQL container is paused for
#      a few seconds; /readyz must answer 503 naming postgres unavailable, then ready again after the unpause.
# Prints `name=value` lines and a last line `ops_check=PASS|FAIL`. No log or row content is printed.
# Usage: bash ops_check.sh [--db-pause]   (from any directory, as the cell owner)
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

if [[ "${1:-}" == "--db-pause" ]]; then
  db="$(docker ps -q --filter label=com.docker.compose.project=ai-native-cell --filter label=com.docker.compose.service=portal-postgres)"
  docker pause "$db" >/dev/null
  down="$(timeout 20 docker exec ai-native-cell-control-api-1 wget -S -qO- http://127.0.0.1:4000/api/control/readyz 2>&1 | grep -o -E 'HTTP/1.1 [0-9]+|"postgres":"[a-z_]+"' | tr '\n' ' ')"
  docker unpause "$db" >/dev/null
  back=""; for _ in $(seq 1 30); do back="$(docker exec ai-native-cell-control-api-1 wget -qO- http://127.0.0.1:4000/api/control/readyz 2>/dev/null)"; [[ "$back" == *'"postgres":"ready"'* ]] && break; sleep 2; done
  echo "readyz_db_paused=${down:-no answer} · after unpause: $(printf '%s' "$back" | grep -o '"postgres":"[a-z_]*"')"
  [[ "$down" == *503* && "$down" == *'"postgres":"unavailable"'* && "$back" == *'"postgres":"ready"'* ]] && check readiness_follows_postgres PASS || check readiness_follows_postgres FAIL
fi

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
