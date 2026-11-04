# S11-C3 as-built · dev cell manifest + smoke, in-process boots, journeys A / B / C, ops metrics (BR-108), backup / restore runbook (BR-110) — wave 2

```text
tree:     SCR/sb_s11_c3 (copy of base_w2 = 4fd147ee) · no git write · no install · no network · no listener · nothing started
evidence: SCR/c3work/ (ff_*.txt failing-first, v_*.txt verification, smoke_offline.txt, journeys_run.txt, journeys-report.json, scope.txt, ns.z, c3.patch)
docs:     SCR/impl/s11_docs/DEV_CELL_MANIFEST.md · JOURNEYS_REPORT.md · OPS_METRICS_BR108.md · BACKUP_RESTORE_DRILL_BR110.md
```

## Files (17: 10 A · 7 M · 0 D), all under `apps/control-api/`

| path | change |
|---|---|
| `src/ai-native/metrics/ops-metrics.ts` | A 216: registry, measures, `opsMonotonicMs`, helpers |
| `src/ai-native/gateway/agent-gateway.ts` | M +41: TTFT, model latency per step, tool latency (`// S11-C3 (BR-108)`) |
| `src/ai-native/gateway/turn-worker.ts` | M +2: queue wait TURN |
| `src/ai-native/analysis/analysis.ingest.ts` | M +12/-4: queue wait ANALYSIS (`append` now returns the row time), terminal facts |
| `src/ai-native/experiments/dispatch/dispatcher.service.ts` | M +13/-1: run admission delay from the ADMITTED row's `now` |
| `src/ai-native/memory/proposals.service.ts` | M +4/-1: review delay after commit |
| `src/ai-native/ai-native.module.ts` | M +4: provider `AiNativeOpsMetrics` (appended) |
| `test/ai-native-journeys/dev-cell.manifest.json` | A 176 (schema `ai_native.dev_cell_manifest.v1`) |
| `test/ai-native-journeys/dev-cell-smoke.mjs` + `.d.mts` | A 338 + 81 |
| `test/ai-native-journeys/cell.ts` | A 414: in-process cell, real controllers + SessionGuard |
| `test/ai-native-journeys/journeys.harness.ts` | A 438: one runner A / B / C |
| `test/ai-native-s11-c3-{smoke,metrics,boots,journeys}.spec.ts` | A 258 / 269 / 325 / 90 |
| `test/ai-native-flag-off.spec.ts` | M +16: appended describe (DX-300) |

## Items

| id | what was built | failing-first test | result |
|---|---|---|---|
| Manifest + smoke | **Manifest:** services, ports and health from compose / config; 5 research + 15 AI Native flags + 2 must-stay-off; 2 settings; ADMIN identity; p17 imported-alpha binding; journeys `requires`. **Smoke:** typed verdicts READY / MISSING_SERVICE / MISSING_FLAG / MISSING_PERMISSION / NOT_REACHABLE with reason codes. Offline by default; `--probe-network` only to declared hosts (`HOST_NOT_DECLARED` otherwise). Never starts anything; secret presence only | `ff_smoke.txt` (module missing) → smoke spec 13 | FAIL→PASS |
| F5-13 | Whole-AppModule boot with `FEATURE_AI_NATIVE=true`, REAL and FIXTURE bindings resolved (17 reader tokens, lexical store / index, tool readers, RealRunAdmission, LocalSubprocessRunner, ops-metrics provider) | boots spec (2); `ff_all.txt`: spec fails on pre-C3 code (ops-metrics absent) | PASS; the binding rows are characterization (pass on pre-C3 wiring) |
| F6-15 | The real Python worker through the HTTP ingress with a signed worker principal: posted `[200 RUNNING, 200 SUCCEEDED]`, runner WORKER, READY artifacts with digest | boots spec (1) | PASS · characterization |
| F9-04 | Routes 10–15 over HTTP with a real session (SessionGuard, cookie + CSRF + Origin): create / compile (route 4) / approve / dispatch-remaining / pause / resume / revoke / run cancel; 401 / 403 refusals write nothing | boots spec (1) | PASS · characterization |
| Flag-off boot | `FEATURE_AI_NATIVE=false` vs never configured, byte-identical; every mounted AI Native route answered and the registry holds 0 observations | boots spec (1) + flag-off describe (1); `ff_all.txt` flag-off row FAIL on pre-C3 code | FAIL→PASS |
| Journeys A / B / C | One runner. In-process steps run on real services; live steps are BLOCKED Q_ACCESS naming each smoke prerequisite that is not READY, DEPENDENCY after a failed / blocked step, FAIL with route + status on a wrong live answer. Run once: **A 5/0/0, B 1/0/7, C 4/0/2** (PASS/FAIL/BLOCKED) | `ff_journeys.txt` (harness missing) → journeys spec 2 | FAIL→PASS |
| BR-108 | In-process registry: 10 H:1096 measures, `db_write_rate` NOT_INSTRUMENTED, NOT_OBSERVED never 0, bounded series / reservoir, one JSON line via the Nest logger every 256 observations; hooks in 5 services; no extra read of the injected clock | `ff_metrics_1.txt` (module missing), `ff_metrics_hooks.txt` (3 hook tests fail with the registry but no hooks) → metrics spec 8 | FAIL→PASS |
| BR-110 | Runbook `BACKUP_RESTORE_DRILL_BR110.md`: `pg_dump -n ai_native -Fc`, public refs first, `--disable-triggers` as superuser, count diff over 67 tables / 105 triggers, append-only check | n/a (doc) | NOT_RUN · Q-ACCESS (no pg tools, no drill DB) |
| F5-12, F7-10, F8-09, F9-05, F10-08, F14-11 | Kept NOT_RUN; what each lacks is recorded from the smoke (`DEV_CELL_MANIFEST.md` §5) | n/a | NOT_RUN · Q-ACCESS |

## Verification (this tree, Mac, 2026-10-25, `apps/control-api`)

- `npm run build` exit 0. `npx tsc --noEmit -p tsconfig.build.json` exit 0.
- `npx tsc --noEmit -p tsconfig.json`: 319 errors, exactly as base_w2 (319); 0 in S11-C3 files.
- `npx vitest run test/ai-native`: **69 files: 47 passed, 22 skipped. 1095 tests: 975 passed, 119 skipped, 1 todo, 0 failed.** DB specs skip without TEST_DATABASE_URL.
- New specs: smoke 13, metrics 8, boots 6, journeys 2. flag-off 23 (incl. the new row).
- Scope check (`scope_check.py` with patch): 17 rows, 0 failed, PASS. Whitespace / final-newline scan clean, docs included.
- Smoke CLI (offline, exit 2, NOT_READY):
  - READY 3 · MISSING_SERVICE 1 · MISSING_FLAG 23 · MISSING_PERMISSION 1 · NOT_REACHABLE 5
  - journeys A / B / C each BLOCKED by the listed rows

## Migrations · flags · routes · error codes

- **Migrations:** none (165 unused).
- **Flags:** none new.
- **Routes added:** none, so no R2 ledger rows.
- **Error codes:** none new.
- **openapi:** untouched.

## Decisions (DX-S11-C3-n)

1. **Location.** `apps/control-api/scripts/**` is unclassified in SCOPE_MANIFEST (default deny), so manifest + smoke live in `test/ai-native-journeys/**` as the brief's fallback. `src/cli` and package.json are protected, so there is no npm script: run `node test/ai-native-journeys/dev-cell-smoke.mjs`.
2. **HTTP double.** supertest is not installed, so in-process HTTP uses Fastify `app.inject` (the S9-L1 pattern). Nothing listens.
3. **Smoke verdicts.** An absent setting gives MISSING_FLAG `SETTING_ABSENT`. quant-worker-py has no health endpoint, so it is always NOT_REACHABLE `WORKER_HEALTH_NOT_OBSERVABLE` until a run proves it. Offline is the default; network probes are opt-in and restricted to declared hosts.
4. **Registry.** One process singleton bound as a provider. Flush is count-based (no timer); `db_write_rate` NOT_INSTRUMENTED.
5. **Model latency** is measured per bridge step (FIRST / AFTER_TOOLS); TTFT once per fresh turn.
6. **Clock.** Observations never read the injected `AiNativeClock`.
   - Gateway durations use `performance.now()`; row-spanning measures use timestamps the service already holds.
   - Found by the S8-D1 benchmark: an extra clock read changed its committed `fixture_latency_ms`. Fixed; the benchmark passes byte for byte.
7. **Journey C context.** The cell runs C with `FEATURE_AI_NATIVE_CONTEXT_V1=false` (planner not composed; ANX-01 sends without `action_id`).
8. **Live executors.** B4 and B6–B8 are not built; if reached they answer FAIL `LIVE_EXECUTOR_NEEDS_CELL_*`, never PASS.

## Proposal blocks

None.

## Leftovers

| id | owner |
|---|---|
| Live executors B4, B6–B8 (need real cell responses) | T (after Q-ACCESS) |
| Journey C variant with the context-v1 planner composed in the cell | T |
| `db_write_rate` counter in every AI Native repository (F15) | T |
| A metrics read route (needs an R2 ledger row) | T |
| A DB-lane journeys variant (TEST_DATABASE_URL) | T |
| Dev cell: BR-04, BR-66, ADMIN session, workspace, imported alpha id, flags | Q-ACCESS |
| Real-cell rows F5-12, F7-10, F8-09, F9-05, F10-08, F14-11 | Q-ACCESS |
| BR-110 drill run (pg tools + disposable DB) | Q-ACCESS |

## Discrepancies

1. The brief names `apps/control-api/scripts/ai-native/`, but that path is unclassified in SCOPE_MANIFEST, so the fallback directory was used.
2. supertest is absent; `app.inject` was used instead.
3. The F5-13 / F6-15 / F9-04 rows pass on pre-C3 wiring, so they are characterization tests, not FAIL→PASS. Their spec still fails on pre-C3 code only because of the ops-metrics import.
4. The MinIO liveness path in the manifest is marked [SUY RA]: compose uses `mc ready local`.
5. F9-04 uses `BatchScriptedRunAuthority` (the S6 scripted double, which reports runtime REAL) as its run authority. The spec labels it a test double; it never stands for a canonical run.

## Lead audit (2026-10-25)
- Accepted. Nothing is started: smoke takes injected probes, journeys run in process; BLOCKED steps name the missing prerequisite and a live 503 is a FAIL. Benchmark clock fix (performance.now in the gateway) accepted.
- Merged into `../sandbox4` after C2 (2 conflicts: LiveRun fields, flag-off append). Leftovers to wave 3 E1 (T): metrics read route, `db_write_rate` counter, journey C with context v1 on; live executors for B4 / B6–B8 stay Q-ACCESS (they need the cell).
