# S12 P2B as-built · consumer gaps, BR-14 consumer half, runtime packs, diagnose, preferences, workspace binding, DATASET

Agent sandbox at `b9e6b650`, merged by the lead (see `../S12_P2_P4.md`).
Contract delta for FE: `S12_P2B_CONTRACT_DELTA.md` (draft 2 = as-built; this note wins on any difference).

## 1. Files changed (all under allowed paths)

### Backend `apps/control-api/src/ai-native/**`
| File | Purpose |
|---|---|
| `preferences/preferences.contract.ts` (new) | zod for A2 §13.7 preferences: values (layout / chart_view / model_profile_ref / budget_defaults / display), read shape (`grants: "NONE"`, model_profile state, budget limits/effective/clamped), save request/result, Get/Save V1 Request/Response aliases, budget ceilings |
| `preferences/preferences.store.ts` (new) | store port, memory fake, PG repository on `ai_native.user_preference_revisions` (append → APPENDED / SEQ_TAKEN / KEY_TAKEN) |
| `preferences/preferences.service.ts` (new) | read / keyed save; CAS on `expected_seq`; idempotent replay; 422 out of limit; model profile save only if the capability read admits it now (409 `PROVIDER_PROFILE_NOT_ADMITTED`); read uses `lastRead` (no bridge call); ETag folds the user id in |
| `preferences/preferences.controller.ts` (new) | `GET preferences`, `POST preferences/revisions` (module gate, session, Origin+CSRF on write, `private, no-store`, 304) |
| `experiments/run-setup.producer.ts` (new) | BR-64/BR-65: calls the mounted `ResearchRunSetupController.options` in process (ModuleRef, strict:false) with the request's user + bound workspace, header-only reply |
| `ai-native.module.ts` | binds preferences controller/service/repository and `AI_NATIVE_RUN_SETUP_PRODUCER` |
| `session.contract.ts` | appended error codes `AI_NATIVE_PREFERENCES_INVALID`, `AI_NATIVE_PREFERENCES_REVISION_CONFLICT`, `AI_NATIVE_PREFERENCE_OUT_OF_LIMIT` |
| `memory/memory.contract.ts` | error details `current_preferences_seq`, `limit` |
| `ids.ts` | id prefix `upr` |
| `session.service.ts`, `session.controller.ts` | P1-C D5: `boundWorkspaceId()` — create/list bind to the Portal session workspace; naming another is the neutral 404 |
| `experiments/dispatch/run-admission.port.ts` | optional scope-only `runStatuses` (Run Library ids ≤ 50), `runsOfAlpha`, `hubCore`; `RunLibraryStatusFact`, `HubCoreFacts` |
| `experiments/dispatch/real-run-admission.ts` | real bindings of the three reads (`ResearchRunLibraryService.list` parsed with the route's `ResearchRunLibraryQuerySchema`; `ResearchEvidenceService.hub` core verbatim); `runLibraryFacts()` |
| `experiments/dispatch/pacing.service.ts` | BR-80: one Run Library ids poll for ADMITTED runs (durable rows only) before the per-run progress fallback |
| `experiments/dispatch/reconcile.service.ts` | BR-14 consumer half: `replayAmbiguityOf()` (STALE → `PREFLIGHT_STALE_AFTER_TTL`, collapsed 409 → `INTENT_CONFLICT_COLLAPSED`, both UNKNOWN); post-TTL `unprovenCandidates()` (one alpha page + requested spec, never linked, never created) |
| `experiments/dispatch/command-read.service.ts` | `toReconcile` carries `candidate_run_ids`; `candidateRunIdsOf()` |
| `experiments/experiments.contract.ts` | optional `AiNativeReconcileReceipt.candidate_run_ids` (≤ 8); optional `AiNativeReuseVerification.native.authority` |
| `experiments/compile.service.ts` | BR-72 authority reuse (Run Library COMPLETED + Hub digest equal + COMPLETE + AVAILABLE, snapshot NOT_RE_RESOLVED); setup options via the producer (mirror + catalog read only as fallback when unbound) |
| `memory/readout.logic.ts` | BR-89/BR-81 `withNativeRunFacts()` (EXECUTION ISSUE/OK/IN_PROGRESS from Run Library; EVIDENCE basis `EVIDENCE_READY_AT_AUTHORITY`) |
| `memory/readout.service.ts` | reads the facts after the unit (scope-only, bounded by `AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS`), ETag recomputed |
| `context/packs/skills.ts` | imported runtime pack 1.1.0 rebuilt from the p17 recipe (module-load consistency check); 1.0.0 retired (digest kept, NOT_AUTO_SELECTED); readout_reviewer 1.1.0 with research.diagnose guidance generated from `ResearchDiagnoseArgumentsSchema` (drift throws at load); 1.0.0 retired |
| `context/packs/registry.ts` | RUNTIME_PACKS [imported 1.0.0 retired, builtin, imported 1.1.0]; retired readout_reviewer; S12 eval refs |
| `context/packs/select.ts` | `runtimeRouteOfProfile()`, `runtimePackForProfile()` (p17 → imported, P04 Delta → builtin, FULL-03 → none) |

### Migration
`apps/control-api/migrations/1723680000180_ai-native-user-preferences-v1.sql` (new): `ai_native.user_preference_revisions`, gapless-per-user guard (23505), append-only trigger, no grant keys in values, SELECT/INSERT to `portal_research_runtime`. ai_native schema only.

### Contracts `packages/contracts/**`
`openapi/ai-native-session.openapi.json` (2 paths, 4 components, error codes, memory error details, `candidate_run_ids`, `native.authority`; hand-patched by two one-off sandbox scripts, not committed), `generated/ai-native-session.d.ts` (regenerated with `npm run generate:ai-native-session`), `ai-native/evals/pack-evals.v1.json` (PE-S05 → imported 1.1.0, PE-S09 → readout_reviewer 1.1.0, `shared_route_terms`), `ai-native/evals/packs-manifest.v1.json` (regenerated by the context spec writer).
**Not updated: `contracts-snapshot.json`** — `snapshot.py --check` reports drift on exactly those 4 files; P2A edits the same openapi/d.ts, so the lead must run `python3 packages/contracts/tooling/snapshot.py` once after merging both.

### Tests `apps/control-api/test/**`
New: `ai-native-s12-p2b-preferences.spec.ts` (11), `ai-native-s12-p2b-packs.spec.ts` (7), `ai-native-s12-p2b-consumer.spec.ts` (20).
Updated: `ai-native-gateway.spec.ts` (named foreign workspace → 404), `ai-native-context.spec.ts` (pack registry 1.1.0 entries/counts), `ai-native-s11-c1.spec.ts` (route isolation over 3 runtime packs), `ai-native-s11-k4.spec.ts` (diagnose pack refs), `ai-native-s11-k1.spec.ts` (+ QE-T052 EXPERIMENT gateway flow / REVIEW plan), `ai-native-flag-off.spec.ts` + `.db.spec.ts` (preferences gate chain, 98 → 100 routes), `ai-native-session.contract.spec.ts` (+2 operationIds, preferences zod module in the export scan).

### Matrix
`upgrade/ai_native_loop/implementation/FEATURE_ACTION_TEST_MATRIX.json` (valid JSON, 236 rows, ids unique).

## 2. Matrix rows (status stays NOT_RUN; real lanes not run)
| feature_id | class | refs added |
|---|---|---|
| QF-04-16 Reconcile / UNKNOWN | OK_UNIT_ONLY | consumer spec: ambiguity unit, STALE/collapsed replay ×2, post-TTL candidates, NOT_READABLE page, receipt candidates |
| QF-04-07 / QF-04-08 pacing | OK_UNIT_ONLY | consumer spec: Run Library poll defers/releases, legacy/missing/refused → progress fallback |
| QF-04-02 plan inputs (setup options) | OK_UNIT_ONLY | consumer spec: producer hand-off, compile uses producer (no mirror/catalog), booted binding |
| QF-04-03 plan review (reuse) | OK_UNIT_ONLY | consumer spec: VERIFIED / NOT_EXACT / NOT_COMPLETED / NOT_READABLE, legacy path |
| QF-05-12 readout | OK_UNIT_ONLY | consumer spec: EXECUTION/EVIDENCE refinement, route read + ETag, no-port/FIXTURE/no-run |
| QF-GW-19 research.diagnose (QE-T052) | OK_UNIT_ONLY | k1 EXPERIMENT gateway flow; packs spec guidance-matches-schema; retired readout_reviewer |
| QF-BE-10 workspace guard (P1-C D5) | OK_UNIT_ONLY | preferences spec ×2 (create/list, controller list); gateway spec |
| QF-02-10 market context (QE-T014/BR-39) | OK_UNIT_ONLY | consumer spec: DATASET reads no bar, never calls venue |
| **QF-BE-12 (new)** user preferences | OK_UNIT_ONLY, fe_test_gap true | 9 preferences spec tests |
| **QF-GW-41 (new)** runtime packs per profile (QE-T065/T066) | OK_UNIT_ONLY | 5 packs spec tests |

## 3. Decisions (proposed DX)
- **DX-P2B-02** BR-14 consumer: a replay answered `RESEARCH_RUN_PREFLIGHT_STALE` (ordinal ≥ 2) or the collapsed 409 `RESEARCH_RUN_CREATE_INVALID` is UNKNOWN `PREFLIGHT_STALE_AFTER_TTL` / `INTENT_CONFLICT_COLLAPSED` (native code in refs); after the TTL the reconcile lists unproven candidates (alpha page ≤ 50, created ≥ first send − 60 s, same AlphaVersion, not linked in this experiment, requested spec matches; newest 8) and never links or creates. Reason stays `LOOKUP_UNAVAILABLE_BR14` (the producer lookup half is still R-owned).
- **DX-P2B-03** setup options come from the Research route's own handler in process (ModuleRef); the S5 mirror remains only for hosts without the producer. `window-suggestions` (CSRF write) and `version-options` stay browser calls (B4, FE P4).
- **DX-P2B-04** REVIEW gets readout_reviewer 1.1.0 naming research.diagnose with guidance generated from the schema; 1.0.0 retired, never auto-selected.
- **DX-P2B-05** preferences are per user (not workspace), full replacement under CAS, never a grant, never widen a limit; the model profile is only a browser pre-fill re-checked by the session preference route.
- **DX-P2B-06** the session workspace is the Portal session's; a request naming another workspace (even one the actor belongs to) is the neutral 404 `AI_NATIVE_SESSION_NOT_FOUND`, nothing written.
- **DX-P2B-07** exact reuse is confirmed scope-only by Run Library COMPLETED + Hub core (digest equal, COMPLETE, AVAILABLE); no preflight/manifest is created for a reuse, so `snapshot: NOT_RE_RESOLVED` is stated.
- **DX-P2B-08** runtime packs resolve by execution profile through the recipe table: p17 → imported 1.1.0, P04 Delta → builtin, FULL-03 → no pack (never a borrowed one), unknown profile → refused.
- **DX-P2B-09** readout facts are read outside the store unit, bounded by `AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS` (default 5 s); a partial read never turns EXECUTION OK; evidence ready at the authority changes the basis only.

## 4. Tests run
- `npx vitest run test/ai-native` (control-api, no DB): **68 files passed, 33 skipped (DB/live); 1238 passed, 155 skipped, 1 todo, 0 failed** (baseline before P2B: 65 / 33 files, 1199 passed / 155 skipped / 1 todo). +39 tests.
- New P2B specs alone: 3 files, 38 passed.
- Failing-first: a temporary copy with base `src` (removed after the run; new tests only): consumer spec 16 failed / 3 passed (the 3 are regression guards: progress fallback, no-port readout, producer hand-off on a copied new file); packs spec 7 / 7 failed; preferences spec 11 / 11 failed; k1 QE-T052, gateway workspace test, flag-off ×2 and contract spec failed. 22 failed in the non-consumer set + 16 consumer.
- `npx tsc --noEmit`: 319 errors total = baseline 319, **0 in src**, 0 in the new specs (remaining are pre-existing test files).
- `packages/contracts npm test`: 77 files, 1147 passed. `snapshot.py --check`: drift on the 4 contract files (lead regenerates after merge, see §1).
- DB specs (`*.db.spec.ts`, incl. migration 180 and the preferences repository) **NOT_RUN** (no `TEST_DATABASE_URL`). FE not touched.

## 5. NOT_DONE
- **F15-18** journey B live executors: needs the self-hosted cell and a real run (P5/P6).
- **Alpha list / atlas agent readers** (`NOT_AVAILABLE_IN_PROCESS`): no scope-only alpha list or atlas read exists; both need a PortalUser (BR-20 UNVERIFIED) and an actor-bound resolver would touch platform auth — kept as the typed absence.
- **DATASET analysis bars (QE-T014 / BR-39)**: no safe dataset bar read exists in control-api (dataset-index client is metadata/estimate/suggest only; portal-api `/api/v1/data/snapshots/{id}/series` serves non-opaque Data Catalog families, `research-hmd-ohlcv` is deliberately opaque and is not the run's dataset revision). Typed refusal kept; test proves venue klines never substitute. Minimal R5 request: *a scope-only, read-only `GET` of OHLCV bars for one (dataset_id, dataset revision, symbol, timeframe, [start,end)) page (≤ 8 192 bars, cursor), returning the revision digest, in process to control-api; no new data family.*
- **version-options / window-suggestions** in-process consumers: left to the browser (FE P4).
- Progress events / console for readout: not needed by the readout (Run Library status + Hub availability cover EXECUTION/EVIDENCE); console view already consumed (CONSOLE view).
- `contracts-snapshot.json` regeneration: lead, after the P2A merge.
- Merge notes: `ai-native.module.ts`, `session.contract.ts` (error code list), `ai-native-session.openapi.json` / `.d.ts`, `ai-native-flag-off*.spec.ts` route counts and `ai-native-session.contract.spec.ts` operation list are also edited by P2A — merge by appending both blocks, then re-run `npm run generate:ai-native-session` and adjust the route count (100 + P2A's).
