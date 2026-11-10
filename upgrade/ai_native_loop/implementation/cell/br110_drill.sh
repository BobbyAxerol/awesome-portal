#!/usr/bin/env bash
# BR-110 drill on the AI Native cell (QE-J12): dump the ai_native schema of the cell DB, restore it into a disposable DB in the same cell
# PostgreSQL, prove the copy matches, drop it. Counts only; no row content leaves the container. Never touches a live or shared DB.
# Versioned in A4-E from the host copy the A3 closings ran (/tmp/br110_drill.sh): same steps, cell.sh and the cell home now
# resolved from this directory and $AI_NATIVE_CELL_HOME instead of a path under one home.
#   bash br110_drill.sh <out-dir>     (closing_run.sh passes $AI_NATIVE_CELL_HOME/receipts/br110-<commit12>)
set -euo pipefail
C="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/cell.sh"
CELL_HOME="${AI_NATIVE_CELL_HOME:-$HOME/.config/ai-native-cell}"
OUT="${1:?out dir}"
mkdir -p "$OUT"; chmod 700 "$OUT"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
DRILL="ai_native_drill_${TS,,}"
pg() { bash "$C" compose exec -T portal-postgres "$@"; }
q() { pg psql -U portal -d "$1" -v ON_ERROR_STOP=1 -At -c "$2"; }
t() { date +%s.%N; }

COUNTS="SELECT string_agg(format('SELECT %L AS t, count(*) AS n FROM ai_native.%I', tablename, tablename), ' UNION ALL ' ORDER BY tablename) FROM pg_tables WHERE schemaname = 'ai_native'"
# counts DB [snapshot]: with a snapshot id the counts read exactly what pg_dump --snapshot dumps (the cell keeps writing, e.g. the batch runner).
counts() { local sql set=""; sql="$(q "$1" "$COUNTS")"; [[ -n "${2:-}" ]] && set="SET TRANSACTION SNAPSHOT '$2';"; q "$1" "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; $set $sql ORDER BY 1; COMMIT;" | grep -v -E '^(BEGIN|COMMIT|SET)$'; }
CONTENT="SELECT string_agg(format('SELECT %L AS t, md5(coalesce(string_agg(md5(x::text), %L ORDER BY md5(x::text)), %L)) AS h FROM ai_native.%I x', tablename, '', '', tablename), ' UNION ALL ' ORDER BY tablename) FROM pg_tables WHERE schemaname = 'ai_native'"
# content DB [snapshot]: one md5 per table over the sorted md5 of every row (row text never leaves the container).
content() { local sql set=""; sql="$(q "$1" "$CONTENT")"; [[ -n "${2:-}" ]] && set="SET TRANSACTION SNAPSHOT '$2';"; q "$1" "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; $set $sql ORDER BY 1; COMMIT;" | grep -v -E '^(BEGIN|COMMIT|SET)$'; }
artifacts() { q "$1" "SELECT 'inline=' || count(*) FILTER (WHERE inline_rows IS NOT NULL) || ' storage_refs=' || count(*) FILTER (WHERE storage_ref IS NOT NULL) || ' total=' || count(*) FROM ai_native.artifact_manifests"; }
facts() {
  echo "tables=$(q "$1" "SELECT count(*) FROM pg_tables WHERE schemaname = 'ai_native'")"
  echo "functions=$(q "$1" "SELECT count(*) FROM pg_proc WHERE pronamespace = 'ai_native'::regnamespace")"
  echo "triggers=$(q "$1" "SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = 'ai_native'::regnamespace AND NOT t.tgisinternal")"
  echo "unvalidated_constraints=$(q "$1" "SELECT count(*) FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace AND NOT convalidated")"
}

s0=$(t)
# One exported snapshot, held open by a sleeping session, is what both the counts and the dump read.
pg sh -c "mkdir -p /tmp/drill && chmod 700 /tmp/drill && (printf 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\\nSELECT pg_export_snapshot();\\nSELECT pg_sleep(900);\\n' | PGAPPNAME=br110_snapshot setsid psql -U portal -d portal_control -At > /tmp/drill/snap 2>&1 &)"
snap=""; for _ in $(seq 1 50); do snap=$(pg sh -c "grep -E '^[0-9A-F]+-[0-9A-F]+-[0-9]+$' /tmp/drill/snap || true"); [[ -n "$snap" ]] && break; sleep 0.2; done
[[ -n "$snap" ]] || { echo "no exported snapshot" >&2; exit 1; }
counts portal_control "$snap" > "$OUT/before.counts"
content portal_control "$snap" > "$OUT/before.content"
facts portal_control > "$OUT/before.facts"
q portal_control "SELECT name FROM pgmigrations WHERE name LIKE '%ai-native%' ORDER BY run_on" > "$OUT/migrations.txt"
s1=$(t)
pg sh -c "pg_dump -U portal -d portal_control --snapshot=$snap -n ai_native -Fc --no-owner -f /tmp/drill/ai_native.dump \
  && pg_dump -U portal -d portal_control --snapshot=$snap -t public.workspaces -t public.portal_users -t public.workspace_members -Fc --no-owner -f /tmp/drill/public_refs.dump"
q portal_control "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'br110_snapshot'" >/dev/null
table_data=$(pg sh -c "pg_restore -l /tmp/drill/ai_native.dump | grep -c 'TABLE DATA'")
dump_sha=$(pg sh -c "sha256sum /tmp/drill/ai_native.dump | cut -c1-64")
dump_bytes=$(pg sh -c "stat -c %s /tmp/drill/ai_native.dump")
s2=$(t)
pg createdb -U portal "$DRILL"
# A4 integrated acceptance F-G4-01: a table-only dump carries the TRIGGER entries of its tables but not the functions they call
# (B's migration 153 put public.portal_guard_native_current_authority() on public.portal_users), so the TOC is filtered: the three
# reference tables and their rows restore, their triggers do not (the drill DB holds no authority rows to guard). Counted in the summary.
pg sh -c "pg_restore -l /tmp/drill/public_refs.dump > /tmp/drill/public_refs.toc && grep -v ' TRIGGER ' /tmp/drill/public_refs.toc > /tmp/drill/public_refs.list"
public_refs_triggers_skipped=$(pg sh -c "grep -c ' TRIGGER ' /tmp/drill/public_refs.toc || true")
pg pg_restore -U portal -d "$DRILL" --no-owner --exit-on-error -L /tmp/drill/public_refs.list /tmp/drill/public_refs.dump
q "$DRILL" "DO \$\$ BEGIN CREATE ROLE portal_research_runtime NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END \$\$;" >/dev/null
pg pg_restore -U portal -d "$DRILL" --no-owner --disable-triggers --exit-on-error /tmp/drill/ai_native.dump
s3=$(t)
counts "$DRILL" > "$OUT/after.counts"
content "$DRILL" > "$OUT/after.content"
diff_content=$(diff "$OUT/before.content" "$OUT/after.content" | grep -c '^[<>]' || true)
artifacts_restored=$(artifacts "$DRILL")
facts "$DRILL" > "$OUT/after.facts"
diff_rows=$(diff "$OUT/before.counts" "$OUT/after.counts" | grep -c '^[<>]' || true)
diff_facts=$(diff "$OUT/before.facts" "$OUT/after.facts" | grep -c '^[<>]' || true)
# Append-only still bites on the copy: a no-row UPDATE passes, an UPDATE of a real row is refused by the trigger (rolled back either way).
probe_table=$(q "$DRILL" "SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = 'ai_native'::regnamespace AND NOT t.tgisinternal AND (t.tgtype & 16) = 16 AND c.reltuples > 0 ORDER BY c.relname LIMIT 1")
[[ -n "$probe_table" ]] || probe_table=$(q "$DRILL" "SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = 'ai_native'::regnamespace AND NOT t.tgisinternal AND (t.tgtype & 16) = 16 ORDER BY c.relname LIMIT 1")
probe_col=$(q "$DRILL" "SELECT attname FROM pg_attribute WHERE attrelid = 'ai_native.$probe_table'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum LIMIT 1")
noop=$(q "$DRILL" "BEGIN; UPDATE ai_native.$probe_table SET $probe_col = $probe_col WHERE false; ROLLBACK;" 2>&1 | tr '\n' ' ')
rows_in_probe=$(q "$DRILL" "SELECT count(*) FROM ai_native.$probe_table")
if [[ "$rows_in_probe" -gt 0 ]]; then
  real=$(q "$DRILL" "BEGIN; UPDATE ai_native.$probe_table SET $probe_col = $probe_col WHERE ctid = (SELECT ctid FROM ai_native.$probe_table LIMIT 1); ROLLBACK;" 2>&1 | tr '\n' ' ' | cut -c1-160 || true)
else
  real="no row in $probe_table"
fi
# Step 4.4 (S12-P13): the control-api repository reads the copy; staged artifact bytes on the volume vs the restored manifest.
read_check=$(docker exec -i -e DRILL_DB="$DRILL" ai-native-cell-control-api-1 node - < "$(dirname "$C")/restore_read_check.cjs" || true)
printf "%s\n" "$read_check" > "$OUT/read_check.txt"
s4=$(t)
pg dropdb -U portal "$DRILL"
pg sh -c "rm -rf /tmp/drill"
gone=$(q portal_control "SELECT count(*) FROM pg_database WHERE datname = '$DRILL'")
s5=$(t)
cat > "$OUT/summary.txt" <<SUM
cell_commit=$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["git_commit"])' "$CELL_HOME/cell-identity.json")
drill_db=$DRILL
artifact_manifests_source=$(sed -n "s/^artifact_manifests|//p" "$OUT/before.counts") artifact_manifests_restored=$(sed -n "s/^artifact_manifests|//p" "$OUT/after.counts")
artifact_manifests_restored_storage="$artifacts_restored" artifact_bytes_checked=$(grep -c "^MATCH" "$OUT/read_check.txt" || true)_staged_match_$(grep -c "^MISMATCH" "$OUT/read_check.txt" || true)_mismatch api_read_after_restore=$(sed -n "s/^restore_read_check=//p" "$OUT/read_check.txt") counts_and_dump_snapshot=$snap
source_tables=$(sed -n 's/tables=//p' "$OUT/before.facts") restored_tables=$(sed -n 's/tables=//p' "$OUT/after.facts")
dump_table_data_entries=$table_data dump_sha256=$dump_sha dump_bytes=$dump_bytes public_refs_triggers_skipped=$public_refs_triggers_skipped
row_count_diff_lines=$diff_rows facts_diff_lines=$diff_facts content_diff_lines=$diff_content content_tables=$(wc -l < "$OUT/after.content") total_rows_source=$(awk -F'|' '{s+=$2} END {print s}' "$OUT/before.counts")
facts_source=$(tr '\n' ' ' < "$OUT/before.facts")
facts_restored=$(tr '\n' ' ' < "$OUT/after.facts")
ai_native_migrations=$(wc -l < "$OUT/migrations.txt")
append_only_probe=$probe_table noop_update="$noop" real_row_update="$real"
drill_db_dropped=$([[ "$gone" == 0 ]] && echo yes || echo no) dump_files_deleted=yes
seconds snapshot=$(echo "$s1-$s0" | bc) dump=$(echo "$s2-$s1" | bc) restore=$(echo "$s3-$s2" | bc) verify=$(echo "$s4-$s3" | bc) cleanup=$(echo "$s5-$s4" | bc)
SUM
cat "$OUT/summary.txt"
