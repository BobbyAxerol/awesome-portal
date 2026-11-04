# BACKUP_RESTORE_DRILL_BR110 · ai_native schema backup / restore drill runbook (S11-C3)

```text
status:     RUN on the AI Native cell 2026-10-29 (S12 P8 / P9 / P10 / P11 / P12 / P13, §7) · drill PASS with step 4.4 (P13) · originally PROPOSED · NOT_RUN · Q-ACCESS (pg_dump / pg_restore / psql absent on the server; no cell DB granted) · S11-C3 (2026-10-25) · counts recounted statically by S11-D3 at migration 170
authority:  IMPL INTEGRATION_GAPS BR-110 ; A: §7.1 vận hành ; S9-D1 runbook
schema:     ai_native · 69 tables · 25 functions (all schema-qualified ai_native.*) · 116 triggers = 54 BEFORE INSERT guards + 57 BEFORE UPDATE OR DELETE append-only
            + 2 BEFORE UPDATE (reservation release, command lease) + 3 BEFORE DELETE (no-delete guards)
            (static count of CREATE TABLE / FUNCTION / TRIGGER in the up sections of apps/control-api/migrations/*ai-native*.sql, 24 files 145…170, 165 and 168 unused;
            S11-C3 counted 67 / 21 / 105 at 162 and left out the 5 single-event triggers, which the step 1 query counts; since 162: 163 +1 function, 164 +1 table +1 trigger,
            167 +1 table +1 function +2 triggers, 169 none, 170 +2 functions +3 triggers)
outside:    55 FKs → public.workspaces, 1 FK → public.portal_users ; 33 GRANT … TO portal_research_runtime (169 adds a column UPDATE grant) ; no CREATE EXTENSION
```

This is a drill: dump the schema, restore it into a **disposable** database, and prove the copy matches. It never restores over a live database. A real disaster restore is a separate, owner-approved procedure.

## 0. Preconditions (each one is a Q-ACCESS item until granted)

1. **Client tools.** `pg_dump`, `pg_restore` and `psql` at the server's major version (`SELECT version();`). Check with `pg_dump --version`.
2. **Read role for the source.** It must be able to read every ai_native table. Dumping RLS tables needs a role with `BYPASSRLS` or ownership; without it, `pg_dump` fails rather than dumping a partial copy. The DSN comes from the operator's environment (`$SRC_DSN`) and is never written to a file or pasted into a ticket.
3. **Disposable target database.** `$DRILL_DSN`, with a superuser available for the restore step.
4. **Disk** for one custom-format dump (`-Fc`, compressed).

## 1. Snapshot facts before the dump (source, read only)

```sql
-- one row per table: exact row counts. On a source that is still being written, a separate transaction does not match the dump
-- (S12: the batch runner added a row in between). Hold one session open with BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
-- SELECT pg_export_snapshot(); and run these counts after SET TRANSACTION SNAPSHOT '<id>', then pass --snapshot=<id> to both pg_dump calls.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT format('SELECT %L AS t, count(*) FROM ai_native.%I', tablename, tablename) FROM pg_tables WHERE schemaname = 'ai_native' ORDER BY 1 \gexec
COMMIT;
SELECT count(*) FROM pg_tables WHERE schemaname = 'ai_native';                                   -- expect 69
SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'ai_native' AND NOT t.tgisinternal;                                           -- expect 116 (static count; confirm on the drill DB)
SELECT name, run_on FROM pgmigrations WHERE name LIKE '%ai-native%' ORDER BY run_on;             -- node-pg-migrate ledger
```

Save the output as `before.txt`. It holds counts only, no row content.

## 2. Dump

```bash
pg_dump "$SRC_DSN" -n ai_native -Fc --no-owner --no-privileges -f ai_native_$(date -u +%Y%m%dT%H%M%SZ).dump
pg_restore -l ai_native_*.dump | grep -c 'TABLE DATA'                                            # expect 69
sha256sum ai_native_*.dump > ai_native.dump.sha256
```

- `-n ai_native` dumps the schema, its 25 functions, triggers, policies and data. It does **not** dump `public.workspaces`, `public.portal_users` or the `pgmigrations` ledger rows.
- Ownership and grants are left out on purpose: the drill target re-grants them in step 4.
- The dump contains workspace data (messages, drafts, receipts). Treat it as secret: keep it on the operator host, encrypt it at rest, and delete it after the drill.

## 3. Restore into the disposable target

The 56 cross-schema FKs need their referenced rows. Run the steps in this order:

```bash
# 3a. the referenced public tables (structure + the rows the FKs point at), from the same source
pg_dump "$SRC_DSN" -t public.workspaces -t public.portal_users -Fc --no-owner --no-privileges -f public_refs.dump
pg_restore -d "$DRILL_DSN" --no-owner --no-privileges public_refs.dump
# 3b. the role the grants name (if the drill keeps privileges; otherwise skip)
psql "$DRILL_DSN" -c "DO \$\$ BEGIN CREATE ROLE portal_research_runtime NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END \$\$;"
# 3c. the schema; triggers off while data loads (append-only / guard triggers would refuse COPY-time checks), superuser only
pg_restore -d "$DRILL_DSN" --no-owner --no-privileges --disable-triggers --exit-on-error ai_native_*.dump
```

- **Why `--disable-triggers`:** the 54 BEFORE INSERT guards check cross-row invariants at insert time, and the restore order is not the order the application wrote in.
- It needs a superuser. Without one, the restore fails loudly (`--exit-on-error`); it never half-loads.
- Triggers are re-enabled when the restore finishes.

## 4. Verify (target)

1. Repeat the step 1 queries on `$DRILL_DSN` and save `after.txt`. `diff before.txt after.txt` must be empty, apart from the `pgmigrations` rows, which are not dumped.
2. Constraints hold:
   ```sql
   SELECT conname FROM pg_constraint WHERE connamespace = 'ai_native'::regnamespace AND NOT convalidated;   -- expect none
   ```
3. Append-only still bites: on one table, an `UPDATE … WHERE false` must succeed (0 rows), and an `UPDATE` of a real row must raise the trigger error. Use a throwaway transaction and roll back.
4. Read check: point a control-api at the drill DB (no traffic, flag `FEATURE_AI_NATIVE=true`) and `GET` one session snapshot and one analysis receipt. Their ETags must equal the source's, because digests are content-derived. This step needs a cell (Q-ACCESS).
5. Drop the drill database and delete the dump files. Record the dump sha256, the counts diff and the time each step took.

## 5. What is not covered

- **Artifacts.** Bytes under `AI_NATIVE_ARTIFACT_ROOT` are files, not rows. Back them up with the volume backup. The manifest rows hold their digests, so a restore can be verified with `sha256sum` against `ai_native.artifact_manifests`.
- **Point-in-time recovery** (WAL archiving) belongs to the platform owner, not this drill.
- **Restoring over a live database** is not covered at all.

## 6. Status

- 2026-10-29: superseded by §7 (the drill ran on the cell). The lines below are the S11 status, kept as written.

- NOT_RUN. No pg client tools are on the server, and no cell database is granted to this lane.
- Owner: Q-ACCESS (Bobby / platform) for tools and a disposable DB.
- After the first run, record the drill evidence under BR-110 and flip the row.

## 7. Drill run on the AI Native cell (S12, 2026-10-29)

Run inside the cell PostgreSQL 16.15 (container `portal-postgres`, superuser of the cell only), source `portal_control`, target a disposable `ai_native_drill_<UTC>` database in the same instance, dropped at the end. Script kept outside the branch (scratchpad `j12/br110_drill.sh`); since S12-P13 it calls the branch's `cell/restore_read_check.cjs` for step 4.4; receipt `receipts/br110-<commit12>/summary.txt` (`receipts/br110/summary.txt` before P13) in the owner-only cell home (sha256-16 in `REAL_BROWSER_E2E_REPORT.md`).

| Step | Result on the final cell (`6f305579`, fresh volumes, migration 181; P31 run, receipt sha256-16 `1d7c4039391d44ca`; the receipt records the cell commit, the manifest counts and the exported snapshot id) |
|---|---|
| 1 facts before | 73 tables · 28 functions · 122 triggers · 0 unvalidated constraints · 29 022 rows on fresh volumes (earlier runs: 24 488 on `f4f7414c` fresh volumes, 24 026 on `42a02433` fresh volumes, 23 884 on `d589c47b` fresh volumes, 23 774 on `85f2ef50` fresh volumes, 22 961 on `b21dcbaa` fresh volumes, 22 397 on `5737e240` fresh volumes, 19 190 on `86450f04` fresh volumes, 9 938 on `267c4869` fresh volumes, 9 326 on `3c47b140` fresh volumes, 9 119 on `f73fdb09` fresh volumes, 7 261 on `9e9b66fc` fresh volumes, 11 219 on `247c5f18`, 14 127 on `fa03cb8b`, 16 235 on `8d3a4586`, 18 480 on `e2ef9889`, 20 613 on `45b95065`, 32 498 on `d2929169`, 37 318 on `d1113d4a`, 45 686 on `5efe9df5`, 60 749 on `a4d0f0fc`, all on the volumes that grew from S12-P5); 27 ai-native migrations in `pgmigrations` |
| 2 dump | `-n ai_native -Fc --no-owner --snapshot=<id>` (privileges kept since P13, so the runtime role can read the copy in step 4.4; `--no-privileges` before) (the same exported snapshot the step-1 counts read); 73 TABLE DATA entries; sha256 recorded; public refs (`workspaces`, `portal_users`, and since P13 `workspace_members` for the membership check) dumped separately |
| 3 restore | public refs, then `portal_research_runtime` role, then the schema with `--disable-triggers --exit-on-error` |
| 4.1 counts / facts diff | 0 / 0. The first second-recheck attempt read the counts and the dump in two transactions and found 1 table off by one row (`batch_runner_instances` 40 → 41: the cell's runner registered between them). The script now exports one snapshot that both read; the rerun on the same cell gave 0 / 0, and so did the P10 runs on `e2ef9889` and `45b95065` the P11 runs on `d2929169` and `d1113d4a`, the P12 run on `5efe9df5`, the P13 run on `a4d0f0fc` and the P14 run on `9e9b66fc`. Since P11 the script also diffs the content: the md5 of every row of each of the 73 tables, source vs restored, read from the same snapshot → `content_diff_lines=0` |
| 4.2 constraints | 0 not validated |
| 4.3 append-only | `UPDATE … WHERE false` → UPDATE 0; a real-row UPDATE on `ai_native.analyses` → `ai_native.analyses is append-only` (rolled back) |
| 4.4 control-api read check | PASS (S12-P13, DX-367): `cell/restore_read_check.cjs`, piped into the cell's control-api container with `DRILL_DB`, opens the control-api analysis repository (built `dist` code, `withActor` REPEATABLE READ READ ONLY transactions under the runtime role, the same membership gate as the HTTP handlers) on the drill DB; for each restored manifest with a storage ref it reads the analysis, the artifact list and the artifact, then the file on the artifact volume: 4 / 4 `MATCH` on `9e9b66fc` (5 / 5 on `a4d0f0fc`) (sha256 = manifest digest, bytes = `size_bytes`, 8 192 records = `rows_count`, every record parses as JSON); a non-member read refused. The HTTP layer (cookie, CSRF, rate limits) is not involved |
| 4.5 cleanup | drill DB dropped, dump files deleted |
| Artifacts | 42 `artifact_manifests` rows on `6f305579` fresh volumes, 37 inline, 11 with a storage ref (the two counts overlap), 11 staged artifacts MATCH their bytes, 0 mismatch (15 on `9e9b66fc` fresh volumes, 68 on `a4d0f0fc`, 34 on `5efe9df5`, 17 on `d1113d4a`, 9 on `45b95065`, 7 on `8d3a4586`): on `9e9b66fc` 10 inline, 4 with a storage ref, the rest NOT_PERSISTED (`artifact_manifests_restored_storage="inline=10 storage_refs=4 total=15"`). Inline content and the storage-ref rows are inside the content diff; the staged files' bytes on the volume are compared in step 4.4 (`artifact_bytes_checked=4_staged_match_0_mismatch`, `api_read_after_restore=PASS`). QE-T102 is PASS |

The header counts (69 / 25 / 116, static at migration 170) are older than the live schema; the live counts above are the ones measured.

## Closing-3 run (S12-A3, 2026-11-04)

On `1f39275e` fresh volumes (migration 1723680000204): row / facts / content diff 0 over 76 tables, 31 654 rows; ops_check PASS ×3; leak scan none. Receipt under `receipts/1f39275e0912/` (the closing runner `/tmp/cellrun_a3w3.sh` on the host, DX-477).

## Closing-4 run (S12-A3, 2026-11-04; the run CLOSING_MANIFEST.json pins)

On `74e99572` fresh volumes (migration 1723680000204): row / facts / content diff 0 over 76 tables, 32 258 rows; facts tables 76 · functions 30 · triggers 126 on both sides (`receipts/br110-74e9957297d0/summary.txt`, sha256-16 `7d97fdcc6bceaec1`); ops_check PASS ×3 (`ops-check/74e9957297d0.txt` `2d1ccbf6cc0651f5`, `.db-pause.txt` `b1186997f43df886`, `.db-stop.txt` `8a3a8deb70de080b`: readyz 503 naming postgres within 2.3 s, ready after the fault); leak scan none (`leak-scan/74e9957297d0.txt` `a5b65494befa9dc2`). The closing runner `/tmp/cellrun_a3w4.sh` on the host (DX-479).
