# S11-E1 as-built · backend leftovers of waves 1 / 2 (C1, C2, C3, B5 / C4, B2) — wave 3

```text
tree:     SCR/sb_s11_e1 (copy of base_w3 = ae716bbe) · no git write · no install · no network · no listener · nothing started
evidence: SCR/e1work/ (baseline_vitest.txt, ff_1_modules_missing.txt, ff_2_hunks_absent.txt, v_*.txt, name_status.txt, scope.txt,
          openapi.before.json, harness.before.ts, scenarios.before.ts, RAG_COVERAGE_REPORT.c1.md)
docs:     SCR/impl/s11_docs/gen_coverage_report.py (corrected generator) · SCR/impl/s11_docs/RAG_COVERAGE_REPORT.md (its output, --check OK)
```

## Files (44: 9 A · 35 M · 0 D), all `editable` (scope guard PASS)

- control-api src (A): `AN/context/evidence-cache-reader.ts` 163, `AN/context/context-items.ts` 88, `AN/metrics/db-writes.ts` 64,
  `AN/metrics/ops-metrics.contract.ts` 82, `AN/metrics/ops-metrics.read.ts` 42, `AN/metrics/ops-metrics.controller.ts` 31.
- control-api src (M), every hunk marked `// S11-E1`:
  - evidence cache: `context/evidence-reader.ts` (+4, optional `cache` facts), `gateway/tools.ts` (+11), `gateway/agent-gateway.ts` (+3), `ai-native.module.ts` (+13/−4: binding, controller, read service).
  - context items: `context/context-planner.ts` (+12), `context/compiler.ts` (+6/−1), `context/context-ledger.ts` (+11/−2), `provider/materialize/render.ts` (+3/−1), `message.service.ts` (+4).
  - db_write_rate: `metrics/ops-metrics.ts` (+64/−9), `context/unit-of-work.ts` (+7/−1), 7 repositories (`session`, `analysis`, `memory`, `experiments`, `drafts`, `authoring`, `profile`: +5/−1 each), 3 composites (`context`, `provider` ×2, `capsules`: the store argument).
  - conformance DB lane: `provider/conformance/harness.ts` (+111/−24), `provider/conformance/scenarios.ts` (+67/−56).
  - leftovers: `experiments/continuation.logic.ts` (+4/−3), `memory/reviews.service.ts` (+13/−1).
- Tests (A): `test/ai-native-s11-e1.spec.ts` (22), `test/ai-native-s11-e1-journeys.spec.ts` (1), `test/ai-native-s11-e1.db.spec.ts` (2, skipped without `TEST_DATABASE_URL`).
- Tests (M, marked): `ai-native-flag-off.spec.ts` (GATE_CHAINS row, route totals 94 → 95, appended describe ×2), `ai-native-flag-off.db.spec.ts` (totals 94 → 95), `ai-native-session.contract.spec.ts` (import, op list, 2 samples), `ai-native-s11-c3-boots.spec.ts` (evidence binding with context v1 on), `ai-native-s11-c3-metrics.spec.ts` (db_write_rate NOT_OBSERVED), `ai-native-s11-c4-continuation.spec.ts` (STOPPED names its START), `ai-native-journeys/cell.ts` + `journeys.harness.ts` (context v1 variant).
- Contracts (M): `openapi/ai-native-session.openapi.json` (hand patch via a JSON load / `json.dumps(indent=2, ensure_ascii=True)` that round-trips the file byte for byte, then `s7b1/tools/post_patch.py`; +393/−0 in 2 contiguous hunks: path `/api/v1/quantbt/ai-native/ops/metrics` appended to `paths`, components `AiNativeOpsMetricsRead`, `AiNativeOpsMetricsAccess`, `AiNativeOpsMetrics`, `AiNativeOpsMeasureState`, `AiNativeOpsSeries`, `AiNativeOpsCounter` appended to `schemas`; sha256-16 `8eaeee346c8667f7`), `ai-native/experiments/samples/continuation/continuation-stop-stopped.json` (one id: the START's; sha256-16 `61e264d8e83e04d4`). d.ts / snapshot NOT regenerated (the FE does not consume the new route; lead regenerates).
- Docs: `s11_docs/gen_coverage_report.py` (434 lines, sha256-16 `e0905752dbe36218`), `s11_docs/RAG_COVERAGE_REPORT.md` (526 lines, sha256-16 `f6f39b6f647977a8`, replaces C1's output; ends with one newline).

## Items

Failing-first: `ff_1_modules_missing.txt` (both new specs fail: modules missing / `variant` undefined); `ff_2_hunks_absent.txt` (new modules present, existing-file hunks absent: 8 of 22 S11-E1 tests FAIL — tool facts, attachments ×2, runAiNativeUnit, session repository, repository scan, STOPPED continuation, review fallback — the 14 passing cover the pure new modules).

| id | what was built | failing-first test | result |
|---|---|---|---|
| C1 · evidence cache wired (A: §4.5) | `CachedEvidenceReader` decorates the bound reader (`evidenceReaderFor`, module binding) under `FEATURE_AI_NATIVE_CONTEXT_V1` with a REAL reader; key (workspace, actor, run, last observed revision, scope mode, cutoff); stores only COMPLETE hubs with a revision; membership re-checked before reuse (refusal evicts, read goes live); causal task without a cutoff stays live (`BYPASS`), with a cutoff an entry past it / unknown end refused; any live read seeing a new revision drops every entry of the run; TTL 600 s on the process monotonic clock; reads without facts (memory ports, ref access, snapshot) bypass. Tool path passes `cache` facts; the gateway hands the plan's recorded `evaluation_scope` to the tool context | s11-e1 › evidence cache ×10 (tool facts FAIL on base) · c3-boots binding row | PASS |
| C1 · context item path (A: §4.4) | `context-items.ts`: attachments of a send → ATTACHMENT items (ids only, dedupe, ≤ 8, `pinned` flag) through `causalAdmission`; NOTE / SCREENSHOT / SUMMARY with a data time admitted only within the cutoff (unknown → excluded); trust always UNTRUSTED_DATA. Planner records `context_items` with the plan, compiler puts them in the current task block, `render.ts` re-renders the same digest, ledger: current-task cutoff IDS_ONLY / SCOPE_RULE + ITEM exclusions; retry keeps them (`attachmentsOfPlan`); context v1 off: unchanged (the field was accepted and dropped before, still is) | s11-e1 › context items ×4 (send / retry FAIL on base) | PASS |
| C1 · F5-07 coverage generator | corrected `gen_coverage_report.py`: tool map, typed states, group tools and code-measured reachable shares from `packages/contracts/ai-native/evals/rag-coverage.v1.json` (`--registry`, else walk up; exit 2 if absent); §3.1 names a tool or a typed state per operation; one final newline | run: "read operations without a tool or a typed state 0" (C1's report listed 14 without an S2 tool) · `--check` OK | DONE |
| C3 · metrics read route | `GET /api/v1/quantbt/ai-native/ops/metrics` (`aiNativeOpsMetricsGetV1`): FEATURE_AI_NATIVE gate → session → existing Portal ADMIN role decided in the controller (boolean into the read service); non-admin `access NOT_PERMITTED`, `metrics: null`; typed absence (NOT_OBSERVED `count: null`, counter `rate_milli_per_s: null` + `WINDOW_TOO_SHORT`); ETag `"aiops_<32 hex>"`, `private, no-cache`, 304 | s11-e1 › read (module missing on base) · contract spec samples · flag-off matrix + appended row | PASS |
| C3 · `db_write_rate` | counter of committed write statements per store (`countWriteStatements` proxy on the tx client; `recordCommittedWrites` after COMMIT; rollback records nothing) in all 10 AI Native stores; registry `countWrites` + snapshot `counters` (writes, window_ms, `rate_milli_per_s` integer); `observe("db_write_rate")` still refused | s11-e1 › counter ×5 · db spec (rollback, per-store counts) | PASS · DB NOT_RUN (Mac) |
| C3 · journey C with context v1 | cell `contextV1` option composes `AiNativeContextPlanner` on the memory stores (+ profile store); journey C sends C1 / C4 with `analysis.request` / `experiment.request`; report `variant: CONTEXT_V1`, `context_v1: { attempts 3, v1_plans 3, task_kinds [ANALYSIS, CHAT, EXPERIMENT] }`; C1–C4 PASS, C5 / C6 BLOCKED Q_ACCESS | s11-e1-journeys (FAIL on base: `variant` undefined) | PASS |
| C2 · conformance on the repositories | harness over a backend (`conformanceHarnessWith`, `ConformanceBackend`, `view()`); memory backend = the S11-C2 wiring; scenarios read every persisted fact through `view()`; `runProviderSmoke({ harness })`; DB spec: repository backend (fresh workspace + actor per harness, SQL view filtered by workspace, membership DELETE as S14's world action) runs all 18 scenarios, expects 18 PASS with the memory labels | s11-c2 spec 43/43 unchanged on the refactor · db spec written | PASS (memory) · DB NOT_RUN (Mac) |
| B5 / C4 · STOPPED continuation id | `continuationOf` names the continuation by its START row (STOP is an event of it); stop sample id corrected; C4 assertion flipped (marked) | s11-e1 › STOPPED (FAIL on base) | PASS |
| B2 · review fallback catalog | `reviewFallbackTools(mode, config)` = `toolsForConfig(…, "REVIEW")` (no analysis tools while ANALYSIS is "false"); no config keeps `toolsForMode` | s11-e1 › review fallback (FAIL on base) | PASS |
| A1 read fields | no S11-A1 as-built existed when E1 ran; FE scan: the remaining "not published" placeholders are upstream (`core.native_execution`, units F5-18/19), provider-native (capability / policy revision) or not AI Native data (compute ladder `level`) — nothing the backend can publish from AI Native data | n/a | NOT_APPLICABLE (none found) |

## Verification (Mac, 2026-10-25, `apps/control-api`)

- `npm run build` exit 0; `npx tsc --noEmit -p tsconfig.build.json` exit 0; `npx tsc --noEmit -p tsconfig.json` 319 errors (C3 recorded 319 at base_w2), 0 in any S11-E1 file.
- `npx vitest run test/ai-native`: 80 files (1 failed, 53 passed, 26 skipped); 1 228 tests (1 failed, 1 094 passed, 132 skipped, 1 todo). Delta vs baseline: +3 files, +25 passed (22 s11-e1, 1 journeys, 2 flag-off rows), +2 skipped (db spec), same single failure.
- Baseline at ae716bbe (`baseline_vitest.txt`): 77 files (1 failed, 51 passed, 25 skipped); 1 201 tests (1 failed, 1 069 passed, 130 skipped, 1 todo). The one failure is pre-existing and outside E1: `ai-native-rag-eval.spec.ts` expects mapping 0.4.0 in `upgrade/ai_native_loop/implementation/quantbt_rag_field_manifest.json`, which is still 0.3.0 in this tree (C1 leftover: the lead copies the 0.4.0 manifest into the mirror).
- New: s11-e1 22/22, s11-e1-journeys 1/1, s11-e1.db 2 skipped. Changed: flag-off (+2 appended rows), contract spec, c2 43/43, c3-boots, c3-metrics, c4-continuation all pass.
- contracts `npm test`: 77 files, 1 147 passed.
- Smoke runner (built dist, offline): `node dist/ai-native/provider/conformance/smoke.cli.js` → `totals: PASS 18 · FAIL 0 · NOT_RUN 0` after the harness refactor.
- Frontend: not touched (NOT_APPLICABLE; the d.ts was not regenerated, no FE type changes). Python worker: not touched.
- Scope: `python3 -I IMPL/scope_check.py --manifest IMPL/SCOPE_MANIFEST.yaml --diff e1work/name_status.txt --root sb_s11_e1` → rows=44 failed=0 PASS (all `editable`). Whitespace / final-newline scan: 44/44 clean, docs included.

## Migrations · flags · routes · error codes

- Migrations: none (165 left unused).
- Flags: none new. Evidence cache and context items ride `FEATURE_AI_NATIVE_CONTEXT_V1`; the ops read rides `FEATURE_AI_NATIVE` + the existing ADMIN role; the write counter runs wherever a repository writes (flag off: no AI Native write, no count — flag-off row).
- Routes added (R2 ledger, lead appends): `{"route": "GET /api/v1/quantbt/ai-native/ops/metrics", "controller": "ai-native/metrics/ops-metrics.controller.ts", "interaction_class": "INTERACTION_READ", "consumer": "FRONTEND", "unused_capability": true, "evidence": "S11-E1 (AI Native, FEATURE_AI_NATIVE off by default): scope-only in-process operations metrics read (BR-108); values for the existing Portal ADMIN role only, NOT_PERMITTED otherwise; no screen consumes it yet.", "owner": "claude", "test_owner": "claude"}`.
- Error codes: none new (a non-admin read is a typed 200 `NOT_PERMITTED`, so the FE refusal table is untouched).
- New contract files for the snapshot: none new; drifted for the lead's regeneration: `openapi/ai-native-session.openapi.json`, `ai-native/experiments/samples/continuation/continuation-stop-stopped.json`.

## Decisions (DX-S11-E1-n)

1. The evidence cache wraps the token, not the tool: only reads that carry `cache` facts may reuse, so memory ports, ref access and the snapshot stay live without a second binding.
2. Reuse needs a revision observed by a live read (no conditional upstream read exists); a new revision seen by any live read, any actor, invalidates the run. Only COMPLETE hubs with a revision are stored (the revision pins immutable vectors).
3. An evidence read carries no cutoff in V1 (no binding on the tool path), so a causal task's evidence read is always live (fail closed); the cutoff path of the cache is exercised by unit tests with an explicit cutoff.
4. Cache age and counter windows use the process monotonic clock, never the injected `AiNativeClock` (C3 lesson: an extra clock read moves benchmark bytes).
5. Attachments are refs (ids only) and ride the current task block like the UI selection; file content stays out of V1 (the ATTACHMENTS egress class stays DENIED). Reads of an attached ref still go through the pin-gated tools; `pinned` tells the model whether a read can succeed.
6. `db_write_rate` counts committed write statements (INSERT / UPDATE / DELETE / MERGE, or a WITH body running one), per store; a SELECT of a writing function is not counted (none on the request path).
7. The rate is published as `rate_milli_per_s` (integer writes per second × 1 000): the contract spec forbids float fields.
8. The metrics read answers a non-admin with a typed 200 `NOT_PERMITTED` and no values instead of a new 403 code (no FE refusal-table change, BR-101 pattern).
9. The conformance harness keeps its memory-typed return for the S11-C2 spec; scenarios see only `ScenarioHarness` (a Pick) and read persisted facts through `view()`.
10. Each DB-lane harness gets its own workspace and actor so 18 scenarios share one database without sharing state (S11 lesson 3).

## Proposal blocks

None (no protected producer is touched or needed).

## Leftovers

| item | owner |
|---|---|
| Run `ai-native-s11-e1.db.spec.ts` (18 scenarios on the repositories + write counter rollback) and the flag-off DB spec (route total 95) on the server test DB | T (lead, server lane) |
| R2 ledger row above; d.ts + contracts snapshot regeneration (openapi + stop sample drift) | T (lead) |
| Copy `s11_docs/gen_coverage_report.py` to `IMPL/tools/` and the mirror, regenerate `RAG_COVERAGE_REPORT.md` there; copy the 0.4.0 manifest into the mirror (fixes the pre-existing rag-eval failure) | T (lead) |
| A screen for the ops metrics read (none asked; `unused_capability: true`) | T (A-lane, optional) |
| A cutoff carried by evidence reads (a binding on the tool path) so causal reads can reuse | T, later (needs a product decision on which binding bounds an evidence read) |
| Live executors B4 / B6–B8, real-cell rows, BR-110 drill | Q-ACCESS (unchanged) |

## Discrepancies

1. The brief says the coverage generator is docs tooling; the corrected generator is written to `s11_docs/` only. Its output replaces C1's `RAG_COVERAGE_REPORT.md` in `s11_docs/` (C1's copy kept as `e1work/RAG_COVERAGE_REPORT.c1.md`).
2. `ai-native-s11-c3-metrics.spec.ts`, `ai-native-s11-c3-boots.spec.ts` and `ai-native-s11-c4-continuation.spec.ts` change existing expectations (marked hunks), because the DB write rate is instrumented, the evidence binding is cached with context v1 on, and the STOPPED continuation id is corrected by design.
3. `ai-native.module.ts` keeps an unused `FixtureEvidenceReader` import (the binding moved into `evidenceReaderFor`); the build has no unused-import rule and the shared line was left untouched.
4. The C2 smoke CLI and memory lane are unchanged in behaviour (18 PASS); the DB lane expects the same labels and is unproven until the server run.

## Lead audit (2026-10-25)
- Accepted; merged into `../sandbox5` (44 paths, 0 conflicts). Evidence cache only on REAL reads with context v1, membership re-checked before reuse, causal reads always live; attachments as refs under the causal rule; metrics read ADMIN-only with typed absence; conformance on PostgreSQL stores. Ledger + 1 row (348, unused_capability true). Generator copied to IMPL `tools/gen_coverage_report.py`.
