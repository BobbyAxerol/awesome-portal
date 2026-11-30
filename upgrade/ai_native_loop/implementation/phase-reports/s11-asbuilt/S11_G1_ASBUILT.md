# S11-G1 as-built · F15-21 journeys harness on the PostgreSQL repositories (DB lane)

```text
tree:     SCR/sb_s11_g1 (APFS copy of the merged S11 tree) · no git write · no install · no network · no listener · nothing started
evidence: SCR/g1work/ (cell.ts + journeys.harness.ts = before; cell.after.ts / harness.after.ts; cell.diff, harness.diff;
          baseline_vitest.txt, v_build.txt, v_tsc_build.txt, v_tsc_all.txt, v_tsc_spec.txt, ff_spec_on_base.txt, v_vitest.txt,
          v_journeys.txt, tsconfig.spec.json, name_status.txt, scope.txt)
```

## Files (3: 1 A · 2 M · 0 D), all `editable` (scope guard PASS), all under `apps/control-api/test/`

| path | change |
|---|---|
| `ai-native-journeys/cell.ts` | M +143/−34. Every hunk is marked `// S11-G1`. New option `database?: Pool` selects the store family; without it the S11-C3 / S11-E1 memory cell is unchanged. On the POSTGRES lane: real repositories, actors seeded, memory-store fields refuse reads (Proxy). New `storeFamily`, `persisted` (the facts journeys check) and `*Port` fields. |
| `ai-native-journeys/journeys.harness.ts` | M +38/−18. Every hunk is marked. Changes: `RunJourneysOptions.database`; a fresh actor and workspace per DB run; lane `IN_PROCESS_TEST_DB`; `TEST_DB_NOTE` appended to `doubles`; `test_db.workspace_id` in the report; checks A5, C1, C2 and C4 plus the context-v1 tally read through `cell.persisted`; `pin()` memory glue only on MEMORY. |
| `ai-native-s11-g1-journeys.db.spec.ts` | A 157: 2 tests. Skipped without `TEST_DATABASE_URL` or Python ≥ 3.10. |

`src/**` untouched. Protected areas untouched: `AN/bridge/**`, research, strategy, `portal_api` (incl. WK).

## Items

| id | what was built | failing-first test | result |
|---|---|---|---|
| F15-21 · store family | **Default (no `database`):** the cell is unchanged. The memory stores are the service ports (the very same objects); memberships and `registerSession` glue are as before. **`database` set:** `AiNativeSessionRepository`, `AiNativeAnalysisRepository`, `AiNativeDraftsRepository`, `AiNativeExperimentsRepository` on the pool. With context v1, `AiNativeContextRepository` (session, profile, experiments repositories). Actors are seeded into `portal_users` / `workspaces` / `workspace_members` (`ON CONFLICT DO NOTHING`). `registerSession` is a no-op: the repositories read `ai_native.sessions` + context. The memory-store fields throw on any read, so no check can pass on empty memory state. | `ff_spec_on_base.txt`: the new spec does not type-check against the base harness (`database` not in `RunJourneysOptions` ×2, `test_db` not in `JourneysReport` ×2) | FAIL→PASS (types) |
| F15-21 · persisted facts | `CellPersisted` (all async, all scoped by workspace): `experimentCounts`, `approvalsDigest`, `planRevisions`, `analysisOrigin`, `attemptPlans`. **Memory:** reads the same state the harness read before, with the same predicates (`approvalsDigest` = `JSON.stringify(state.approvals)`, as before). **SQL:** every query filtered by the run's workspace, casts `::text`; approvals as `to_jsonb(a)::text` ordered by id, so a changed row is caught too. | memory lane: c3-journeys 2/2 and e1-journeys 1/1 unchanged (`v_journeys.txt`) | PASS (memory) |
| F15-21 · DB spec, test 1 | Journeys A / B / C (ANX-01 variant) on the repositories, lane `IN_PROCESS_TEST_DB`, with the same step expectations as the memory spec: A 5 PASS (A1 `PASS · fixture`), B1 PASS + B2–B8 BLOCKED Q_ACCESS with smoke ids, C1–C4 PASS (`PASS · test adapter`) + C5 / C6 BLOCKED. SQL cross-checks in the run's workspace: 3 sessions; analyses all FIXTURE (1 USER first, ≥ 1 AGENT); the A2 attempt runner WORKER; A2 artifact manifests all READY with a sha256 digest; drafts `[ANALYSIS, TEMPLATE, TEMPLATE]`; plan revisions all AGENT DRAFT; 0 approvals and 0 commands. | n/a (new lane) | NOT_RUN (Mac, no PostgreSQL) · lead runs it on the server |
| F15-21 · DB spec, test 2 | Journey C with the context v1 planner on `AiNativeContextRepository`: C1–C4 PASS, C5 / C6 BLOCKED. `context_v1 = { attempts 3, v1_plans 3, task_kinds [ANALYSIS, CHAT, EXPERIMENT] }`, as on memory. SQL: 3 attempts with a `context_plan` in the workspace. | n/a | NOT_RUN (Mac) · lead |
| Journey B on DB | Stays as on memory: B1 in process, every live step BLOCKED Q_ACCESS. There is no scripted run, so nothing is fabricated. | — | as memory |

## Migrations · flags · routes · error codes

None. 165 is still free; next is 167+. No new flag. No route, so no R2 ledger row. No error code. openapi is untouched.

## Decisions (DX-S11-G1-n)

1. **Store selection.** One optional `database?: Pool` on `CellOptions` / `RunJourneysOptions` selects the family. There is no second cell module and no env read inside the harness; the spec owns the pool and the database lifecycle.
2. **Memory fields on the DB lane.** They are a throwing Proxy, not fresh empty memory stores. An empty store would let "0 experiments" or "no approval" pass vacuously; the Proxy makes any stray memory read FAIL loudly.
3. **Persisted facts.** They go through `cell.persisted` on both lanes. The memory implementation keeps the exact prior predicates; the SQL one scopes to the run's workspace. The memory checks were reworded to call it; the behaviour is unchanged (memory specs pass, counts identical).
4. **Fresh workspace per DB run.** Each DB run gets a fresh actor + workspace (`usr_g1_<8 hex>` / `ws_g1_<8 hex>`). Both tests share one database per file (S11 lesson 3), and per-workspace scoping gives each run the fresh-state semantics a memory cell has.
5. **Seeded role.** Seeded users get `portal_users.role = 'USER'`, the pattern of the E1 / context DB specs. The HTTP role (ADMIN) comes from the identity double behind the real SessionGuard, as on memory.
6. **Pool and timeouts.** The app pool comes from `buildPool` (finite connection timeout, as F1). The admin pool for CREATE / DROP DATABASE has `connectionTimeoutMillis: 5_000`. Migrations run through the existing `migrateTestDatabase`, and the database is dropped `WITH (FORCE)`.
7. **Python gate.** The spec is gated on Python ≥ 3.10, like the memory journeys spec, because journey A runs the real worker through `LocalSubprocessRunner`. The skip reason is in the describe title.
8. **Labels.** The labels are unchanged: `PASS · fixture` (FIXTURE bars) and `PASS · test adapter` (scripted model events). The report adds a `doubles` note that the stores are the real repositories. Nothing claims a QuantBT run or a provider answer.

## Proposal blocks

None.

## Leftovers

| item | owner |
|---|---|
| Run `test/ai-native-s11-g1-journeys.db.spec.ts` on the server test DB (both tests; command below) | T (lead, server lane) |
| If the DB run exposes a repository / service defect (vs memory): failing-first + fix in `src/**` | T (next package) |
| Journey B live steps, C5 / C6 (cell responses) | Q-ACCESS (unchanged) |

## Discrepancies

1. The DB lane is unproven until the server run. Every DB row is NOT_RUN on the Mac; nothing is flipped to PASS.
2. `npx tsc --noEmit -p tsconfig.json` gives 319 errors, the count C3 and E1 recorded. There are 0 in the S11-G1 files.
   - A spec-only tsconfig (`g1work/tsconfig.spec.json`, files = the new spec) shows 1 error, in `test/harness.ts`: `node-pg-migrate` types are not found under `moduleResolution: node`.
   - That error is pre-existing and one of the 319. The package is present in node_modules, and the other DB specs import the same helper.
3. The baseline vitest run (`baseline_vitest.txt`) overlapped my first cell edit in time. Its totals equal the F1 as-built figures exactly (84 files, 1256 tests, 1115 passed), so I take it as the tree's baseline.

## Verification (Mac, 2026-10-25, `apps/control-api`)

- `npm run build` exit 0. `npx tsc --noEmit -p tsconfig.build.json` exit 0.
- `npx tsc --noEmit -p tsconfig.json`: 319 errors (unchanged), 0 in `test/ai-native-journeys/**` or the new spec. Spec-only check: 0 errors in the spec (1 pre-existing in `test/harness.ts`).
- `npx vitest run test/ai-native`:
  - **85 files: 1 failed, 55 passed, 29 skipped. 1258 tests: 1 failed, 1115 passed, 141 skipped, 1 todo.**
  - Baseline: 84 files (1 failed, 55 passed, 28 skipped); 1256 tests (1 failed, 1115 passed, 139 skipped, 1 todo).
  - Delta: +1 file and +2 tests, both skipped (the new DB spec). Same single pre-existing failure: `ai-native-rag-eval.spec.ts` expects mapping 0.4.0 in the mirror manifest (E1 leftover, lead).
- Journeys and boots, verbose (`v_journeys.txt`): c3-boots 6/6, c3-journeys 2/2 (A 5/0/0, B 1/0/7, C 4/0/2), e1-journeys 1/1 (CONTEXT_V1, 3 / 3 plans), g1 DB spec 2 skipped.
- Scope: `scope_check.py --diff g1work/name_status.txt --root sb_s11_g1`: rows=3, failed=0, PASS.
- Whitespace / final newline: 3/3 clean, each ending with exactly one `\n`.

## Server command (lead)

```bash
cd apps/control-api && TEST_DATABASE_URL=<server test DB url, e.g. postgres://…/portal_test> npx vitest run test/ai-native-s11-g1-journeys.db.spec.ts --reporter=verbose
```

## Lead audit (CL-08, 2026-10-25)

- Merged into `../sandbox5` (three files, byte copies) and synced to the server workspace.
- Server DB lane (`TEST_DATABASE_URL` on 127.0.0.1:55432, fresh database per file): first run 1 failed / 1 passed. The failing assertion read `ai_native.analysis_attempts` as one row per attempt; that table is an append-only status log (QUEUED, RUNNING, SUCCEEDED rows of the same `attempt_id`). Test-side fix by the lead: one distinct attempt, runner WORKER, statuses `QUEUED → RUNNING → SUCCEEDED` in `seq` order. Not a product defect. Rerun: 2 / 2 PASS (journeys A 5 / 0 / 0, B 1 / 0 / 7, C 4 / 0 / 2 on the repositories; context v1 variant C1–C4).
- Memory specs unchanged on the server: `ai-native-s11-c3-journeys` 2 / 2, `ai-native-s11-e1-journeys` 1 / 1, `ai-native-s11-c3-boots` 6 / 6.
- F15-21 closed.
