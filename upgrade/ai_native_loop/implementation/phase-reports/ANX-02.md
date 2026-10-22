# Phase report ANX-02 · V11 §18.1 template · S2 wave 1

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · 2026-10-23 · written by package S2-PD from the three package reports (S2-B1, S2-B2, S2-D1) and the lead's audit. Wave 1 only: the research readers, receipts, lexical index and evaluation cases. Nothing ran against a real QuantBT run, a real provider or a browser. Lane results below are the lead's reruns after the dedupe of DX-78 on the Mac sandbox. Locators: `S2W1:` = branch tree after `patches/s2w1-over-bb6d3165.patch`; aliases `BE/` = `apps/control-api/src/ai-native/`, `BT/` = `apps/control-api/test/`, `IMPL:` = `upgrade/ai_native_loop/implementation/` (Mac mirror `tmp/ai-native-impl/`).

**Phase / title:**
ANX-02 · full-surface structured RAG, wave 1 · readers for the twelve V11 §12.6 groups, `ReadReceipt`, tool registry, lexical discovery index, manifest evaluation cases and the generated coverage report · V11 §12.1, §12.5–§12.8, §12.12, §15.1 row ANX-02; design authority `S2_COMMON.md` DX-69…DX-76 and `IMPL:API_AND_TOOL.md` §13.

**Base approved SHA / current branch / HEAD SHA:**
- Base approved SHA: 7818d5631e0da37563bca5715fd46d40b66ef1de (primus-origin/docs/research-loop-plan; BR-00 ANSWERED).
- Current branch: `feat/ai-native/anx-00-01-thanhvuong`, pushed head `bb6d3165` before this wave.
- HEAD SHA after this wave: `d309ef36` (commits `fa42f8b7`, `2122d938`, `9378d068`, `de2db853`, `d309ef36` over `bb6d3165`; scope guard over the range 52 rows PASS; SHAs recorded by a follow-up docs commit). The patch `patches/s2w1-over-bb6d3165.patch` (sha256-16 `a54b6c232494c0e0`, 37 `diff` headers) applies clean on `bb6d3165` (`git apply --check -p1`); `commit_plan_s2.py` lands it as 5 commits on the server (`IMPL:COMMIT_PLAN.md` "S2 wave 1"); push after the server lanes.

**HiFi/spec version / upstream contract snapshot / bridge version:**
- Hi-fi v5.0-P4 unchanged; screen 05 Read results is not drawn in wave 1 (DX-74, wave 2 S2-A1).
- Upstream contract snapshot: `7818d563` research contracts and services, read-only import, unchanged.
- AI Native contract: `packages/contracts/openapi/ai-native-session.openapi.json`, operations unchanged (eleven); new components `ReadGroup`, `ReadLane`, `ReadLaneState`, `AiNativeReadReceipt`, `AiNativeToolCard`; `ToolCallCompletedPayload.card` → `AiNativeToolCard`; regenerated d.ts and `contracts-snapshot.json`.
- Bridge version: `1.0.0-proposed`, unchanged.

**Scope: allowed files, wiring exceptions, protected files changed = 0:**

| Class | Files | Lines from the patch |
|---|---|---|
| New readers `BE/context/readers/*.ts` | 15: `receipt`, `alpha`, `capabilities`, `run-spec`, `run-library`, `evidence`, `split`, `paging`, `search`, `freeze`, `replay`, `series`, `compare-lineage`, `reports`, `lexical-index` | +3 212 |
| New gateway files `BE/gateway/` | 5: `tool-registry`, `read-tools-1.args`, `read-tools-1`, `read-tools-2.args`, `read-tools-2` | +1 345 |
| New migration | `apps/control-api/migrations/1723680000101_ai-native-rag-v1.sql` | +95 |
| New specs `BT/` | 4: `ai-native-readers-1`, `ai-native-readers-2`, `ai-native-rag.db`, `ai-native-rag-eval` | +1 770 |
| Shared ai-native files, additive | 6: `ai-native.module.ts`, `gateway/agent-gateway.ts`, `gateway/policy.ts`, `gateway/tools.ts`, `ids.ts`, `session.contract.ts` | +368 −15 |
| Specs changed | 2: `ai-native-gateway.spec.ts` (catalog test slices the first two tools; card narrowed by kind), `ai-native-session.contract.spec.ts` (receipt samples, 3 enums, 7 rejections) | +29 −3 |
| Wiring exception | `apps/control-api/src/config.ts`, comment only (DX-75), approved `additive_wiring` | +3 |
| Contracts | `openapi/ai-native-session.openapi.json`, `generated/ai-native-session.d.ts`, `contracts-snapshot.json` (approved `additive_wiring`) | +218 −6 |

- Total 37 files: 25 new, 12 modified. Outside the patch the docs copy carries `IMPL:quantbt_rag_field_manifest.json` 0.3.0, `IMPL:RAG_COVERAGE_REPORT.md`, `IMPL:tools/gen_coverage_report.py` and `IMPL:tools/build_manifest.py` (+59 lines, `--keep-evaluation-cases`).
- Scope guard (lead): `scope_check.py` with `SCOPE_MANIFEST.yaml` and `approved_hunks` over the 37 rows → rows=37 failed=0 PASS.
- Protected files changed = 0: no row in `protected_shared`, `bobby_owned_provider` or `read_only`; `src/research/**` imported and called only.
- No frontend change in wave 1.

**Goal and acceptance IDs:**
Exit gate V11 §15.1 ANX-02: real evidence readout + field mapping, coverage and evals; pending never becomes fact; data beyond core KPIs is retrievable. Wave 1 delivers the mapping, coverage, evals and every reader on stubbed services and fixtures; the real readout stays NOT_RUN (BR-04). Per-id rows in `IMPL:ACCEPTANCE_UPDATE_ANX02.md`:

| Id | Wave 1 result |
|---|---|
| HF-V11-02 field inventory | PASS at catalog level · manifest 0.3.0, 12 370 schema paths classified 100 %, every group reachable by at least one tool |
| HF-V11-03 data beyond core KPIs | PASS on stubs and fixtures · search, freeze, replay, series, compare, lineage, report and release-candidate readers; real read NOT_RUN |
| HF-V11-04 multi-page history | PASS · `list_runs` two pages `complete=false` then `true`; B2 pagers never complete before the last page |
| HF-V11-05 failed / absent data | PASS · lane refusal kept as `lane_state`, `NOT_APPLICABLE` and `NOT_RETAINED_TERMINAL` typed, report 409 pending absence |
| HF-V11-06 new field semantics | PARTIAL · values verbatim, PSP fields not concluded (GAP-A2-01); no semantics review ran |
| HF-V11-07 optional field absent on old runs | PASS · typed absences carried; FIXTURE groups without a fixture answer `NOT_AVAILABLE_IN_FIXTURE` |
| HF-V11-08 compare across sources | PARTIAL · `read_compare` and the BQ-1 / BQ-5 cases; the model-side conclusion rule is not exercised without a provider |
| HF-V11-09 decimals and sampling | PASS · decimal strings verbatim, `ai_native_sampled` flag, never resampled |
| HF-V11-11 compaction with holdout | NOT_IN_WAVE1 beyond 3 RETRIEVAL cases; exposure ledger is wave 2 (S2-B3) |
| HF-V11-12 actor / workspace change | PASS in memory · membership re-check per read, no cross-workspace index leak; DB half NOT_RUN |
| HF-V11-13 runtime contract versus imported | PARTIAL · journey read, atlas NOT_AVAILABLE_IN_PROCESS (BR-20) |
| HF-V11-19 index invalidation | PASS in memory · fingerprint rebuild, `LEXICAL_INDEX_STALE`; DB half NOT_RUN |

**Implemented FE:**
None in wave 1. The `card` union is backward compatible: the frontend still narrows `card.kind === "EVIDENCE"` and the ai-native lane stays green (147 tests). Screen 05 Read results is wave 2 (S2-A1).

**Implemented AI Native BE:**
- Receipt contract and card union: `AiNativeReadReceiptSchema`, 13 read groups, lanes, lane states, `AiNativeToolCardSchema` in `BE/session.contract.ts`; openapi components; `complete` refused with a continuation or a cut (DX-70).
- Tool registry: lazy `name → { pin, execute }`, pin scopes WORKSPACE / RUN / ALPHA, bounded writers, readers resolved per call through `ModuleRef` (DX-S2-B1-2) · `BE/gateway/tool-registry.ts`.
- Sixteen QuantBT read tools beside the ANX-01 `research.read_session_context`: `research.read_evidence` extended (sections `metrics`, `oos_performance`, `claims`) plus fifteen new: `read_alpha`, `read_capabilities`, `read_run_spec`, `list_runs`, `read_evidence_bundle`, `read_split`, `read_search`, `read_freeze`, `read_replay`, `read_series`, `read_compare`, `read_lineage`, `read_report`, `read_release_candidate`, `search_lexical` · catalog `IMPL:API_AND_TOOL.md` §13.1.
- Readers: one per group, REAL + FIXTURE bound by `fixtureOrReal` under `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` (DX-72, DX-75); membership before every read; C06 wrapper (GAP-A2-14); continuation tokens bound to tool + ref + view (DX-S2-B2-1).
- Error mapping: `READ_NOT_READABLE`, `READ_LANE_CONFLICT` with the receipt persisted on the FAILED call, `READ_UNAVAILABLE`, `READ_CONTINUATION_INVALID`, `TOOL_EXECUTION_FAILED`; DENIED `TOOL_REF_NOT_PINNED`.
- Lexical index: migration 101, two append-only tables, in-memory and PostgreSQL stores, fingerprint invalidation, per-workspace ACL · `IMPL:API_AND_TOOL.md` §13.3.
- Evaluation: manifest `evaluation_cases` (52), `BT/ai-native-rag-eval.spec.ts`, `RAG_COVERAGE_REPORT.md` generated by `tools/gen_coverage_report.py` (DX-73).

**Reused existing components/services (Reuse report):**

| Reused | From | Used for |
|---|---|---|
| `ResearchEvidenceService.hub` / `bundle` / `series` | `7818d563:apps/control-api/src/research/evidence.service.ts` | `read_evidence`, `read_evidence_bundle`, `read_series` |
| `ResearchCurrentSourceService.evidence` / `evidenceSeries` / `split` / `search` / `freeze` / `whatIfBasis` / `replay` / `replayTransitions` / `replayChildAudit` | `research/current-source.service.ts` | current-source lane of six tools |
| `ResearchSplitService.detail`, `ResearchSearchService.detail`, `ResearchFreezeService.detail` (never `verify`), `ResearchReplayService.detail` | `research/split.service.ts`, `search.service.ts`, `freeze.service.ts`, `replay.service.ts` | historical lane reads |
| `ResearchWindowExecutionService.read` | `research/window-execution.service.ts` | window views of `read_replay` |
| `ResearchCompareService.detail`, `ResearchLineageService` | `research/compare.service.ts`, `lineage.service.ts` | `read_compare`, `read_lineage` |
| `ResearchRunLibraryService.list` + `ResearchRunLibraryQuerySchema` | `research/run-library.service.ts`, `run-library.contract.ts` | `list_runs`, lexical REAL source |
| `ResearchProgressService.requestedSpec`, `ResearchFoundationService.journey` | `research/progress.service.ts`, `foundation.service.ts` | `read_run_spec`, `read_capabilities` |
| `ResearchReportService.read`, `ResearchReleaseCandidateService.detail` / `pack` | `research/report.service.ts`, `release-candidate.service.ts` | `read_report` (DX-77), `read_release_candidate` |
| Upstream zod schemas (evidence, current-source, split, run library, series kinds) | `research/*.contract.ts` | payload validation, argument enums |
| `WorkspacesRepository.isMember` | `repos/workspaces` | membership re-check per read (DX-68 pattern) |
| Contracts fixtures `research-*.valid.json` | `packages/contracts/fixtures/` | FIXTURE readers; no new fixture added |
| S1b pattern: catalog row in `policy.ts` + strict args + pin gate + `ToolRefusal` DENIED + card on `tool.call.completed` + `fixtureOrReal`-style source selection + neutral 404/403 | `BE/gateway/tools.ts`, `BE/context/evidence-reader.ts` (NA-05) | every S2 tool; `ToolReadFailure` extends the S1b failure path with a receipt |
| Migration 100 append-only guard style and grants | `migrations/1723680000100_ai-native-session-v1.sql` | migration 101 |
| DB spec harness | `BT/ai-native-session.db.spec.ts` | `BT/ai-native-rag.db.spec.ts` |

Not reused, with reason: `ResearchAlphaImportService.list/listPage`, `ResearchProgressService.read`, `ResearchFoundationService.atlas`, `ResearchFinalAuditService.read` need a `PortalUser` (BR-20); `WhatIfBasis` has no zod, mirrored locally (BR-22).

**Tests: command, PASS/FAIL/NOT_RUN/NOT_APPLICABLE, evidence refs:**

Case counts from the files: `ai-native-readers-1.spec.ts` 22, `ai-native-readers-2.spec.ts` 38, `ai-native-rag.db.spec.ts` 4, `ai-native-rag-eval.spec.ts` 4 literal + 52 generated = 56 at run time.

| Check | Command | Result | Evidence |
|---|---|---|---|
| control-api build | `cd apps/control-api && npm run build` | PASS · exit 0 (lead rerun after DX-78) | sandbox2 |
| control-api typecheck | `npx tsc --noEmit -p tsconfig.build.json` | PASS · exit 0 (packages) | B1, B2 reports |
| control-api full tsconfig | `npx tsc -p tsconfig.json` | 321 errors, none in `src/ai-native` or the ai-native specs; pre-existing | B1 report |
| control-api ai-native lane | `npx vitest run test/ai-native-*.spec.ts` | PASS · 7 files passed + 2 skipped, 203 passed / 10 skipped | the 10 skipped are `ai-native-session.db.spec.ts` (6) and `ai-native-rag.db.spec.ts` (4) without `TEST_DATABASE_URL` |
| AppModule wiring | the three specs that call `AppModule.register` | PASS · 89 | B2 report; a throwaway Nest DI check resolved every B2 token in REAL and FIXTURE modes |
| contracts | `cd packages/contracts && npm run generate && npx vitest run` | PASS · 77 files, 1 147 tests | lead rerun |
| contracts snapshot | `python3 -I tooling/snapshot.py --check` | PASS · matches 516 tracked files | lead rerun |
| bridge fixtures | `tools/validate_bridge_fixtures.py` | PASS · 20 fixtures, 9 / 9 negative probes rejected | B1 report |
| frontend ai-native + r2Ledger | `cd apps/portal/frontend && npx vitest run src/features/ai-native src/execution/r2Ledger.test.ts` | PASS · 12 files, 147 tests | lead rerun |
| frontend typecheck | `npx tsc -b` | 20 errors, all pre-existing Mac casing errors, none in ai-native | B1 report |
| evaluation spec | `npx vitest run test/ai-native-rag-eval.spec.ts` | PASS · 56 (first run 1 failed / 55 passed naming the 9 B2 readers before they landed) | D1 report |
| coverage report | `python3 -I tools/gen_coverage_report.py --check` | PASS · `Check OK`, exit 0; manifest sha256-16 `3bfccbd0f7369fc1`, report 526 lines | S2-PD rerun on the Mac mirror |
| static scan | grep over the change set | PASS · no TradingView / Pine / QuantView, no `it.todo` / `.skip` / `.only` (only `describe.skipIf` for DB specs), no `console.log`, no hex colour, no FE formatting; `Number()` only on PostgreSQL bigint columns and a fold argument | lead |
| scope guard | `scope_check.py` over the 37 rows | PASS · rows=37 failed=0 | lead |
| migration 101 on PostgreSQL | `TEST_DATABASE_URL=… npx vitest run test/ai-native-*.spec.ts` on the server test cell (127.0.0.1:55432, disposable database per run) | PASS · 9 files, 213 passed / 0 skipped (the 4 `rag.db` tests and the 6 ANX-01 DB tests ran); first run failed one `rag.db` test because its clock sat inside the once-a-minute rebuild throttle of the previous test's build, fixed in the spec (DX-79) | was NOT_RUN · server cell after the docs land; the lead fills this row | `BT/ai-native-rag.db.spec.ts` |
| live Nest boot | start control-api with the flags on | NOT_RUN | none |
| real QuantBT read through the readers | a REAL session on a dev cell | NOT_RUN · no dev cell with a readable run (BR-04) | `IMPL:INTEGRATION_GAPS.md` BR-04 |
| retrieval and prompt coverage | real receipts | NOT_RUN · `RAG_COVERAGE_REPORT.md` §6 prints NOT_RUN | |
| browser | screen 05 | NOT_APPLICABLE in wave 1 · PV6 in wave 2 | |

**Real vs fixture: provider / QuantBT / data / browser:**
- Provider: FIXTURE bridge, unchanged.
- QuantBT: REAL readers implemented and unit-tested against stubbed upstream services; FIXTURE readers serve validated contracts fixtures labelled FIXTURE. No real run read (BR-04).
- Data: contracts fixtures only; groups without a validating fixture answer `FIXTURE_NOT_PUBLISHED` (B1) or `NOT_AVAILABLE_IN_FIXTURE` (B2), never an invented value (BR-25).
- Browser: none.

**Resource measurements and limits:**
Measurements NOT_RUN. Limits in code: tool content ≤ 8 192 characters (`REGISTRY_MAXIMUM_INLINE_CHARS`); continuation ≤ 2 048 characters (`MAXIMUM_CONTINUATION_CHARS`); `list_runs` 10 rows default, 50 max; B2 row limit default 25, max 200, series default 100, lineage max 128; upstream pages 100 / 200 / 64 by replay view, 200 search trials; lexical build ≤ 5 000 entries from ≤ 100 pages × 50 rows, ≤ 500 observed terms, rebuild ≥ 60 s apart, build age ≤ 15 min, ≤ 50 hits; `filter_catalog` inline ≤ 1 500 characters.

**RAG field/retrieval coverage; unsupported fields and Bobby gap refs:**
Catalog level from `IMPL:RAG_COVERAGE_REPORT.md` (manifest 0.3.0, sha256-16 `3bfccbd0f7369fc1`): 12 378 fields, 12 370 schema paths classified 100 %, 8 placeholders, 146 unresolved items; reachable share by an S2 tool per group from 3.7 % (`data_requested_spec`) and 5.1 % (`runtime_capabilities`) up to 99.4 % (`search_trials`); no group unreachable. 52 evaluation cases: 23 DETERMINISTIC, 29 RETRIEVAL; HF-V11 ids 02, 03, 04, 05, 06, 07, 08, 09, 11, 12, 13, 19 covered; business questions BQ-1…BQ-5 of V11 §12.8 each with a must-not-conclude note. Uncovered read operations: 21 in the generated report, 20 in code after the map correction of BR-27. Gaps: BR-20…BR-27, GAP-A2-19, GAP-A2-20 (`IMPL:QUANTBT_RAG_DATA_COVERAGE.md` §4).

**Instruction/skill/context-layout versions; invalidation/compaction tests:**
Unchanged from ANX-01 (`core-policy@0.1.0`, `ai_native.prompt_layout.v0`). New invalidation behaviour is the lexical index only (§13.3); compaction NOT_IN_WAVE1.

**API usage/cache telemetry: simulated vs real, cold/warm, total cost per valid task:**
NOT_APPLICABLE in wave 1 · no model call depends on the new tools outside fixtures.

**Quality/grounding before vs after optimization; pricing/mapping refs:**
NOT_RUN · the research-quality layer and retrieval coverage need real receipts.

**Security/ACL/egress checks:**
- Membership re-checked before every reader call and before the lexical build and search · `ai-native-readers-1.spec.ts::a revoked member reads nothing and is answered like a missing resource`, `ai-native-readers-2.spec.ts::re-checks membership before reading: a revoked member reads nothing`, `::checks membership before the build and before the search; a non-member probes nothing` PASS.
- 404 and 403 read the same · `::404 and 403 share READ_NOT_READABLE and one neutral message; …` PASS.
- Pin gate before any read · `::refuses run- and alpha-scoped tools before any reader runs; workspace tools need no pin`, `::refuses a compare pair unless both runs are pinned RUN refs` PASS.
- No cross-workspace index leak · `::never leaks entries across workspaces sharing one store` PASS; DB spec `::refuses an entry that names another workspace than its build` NOT_RUN.
- No write path: no `verify`, `materialize`, `export`, `patchDraft`, `seal`, `parse`, `gates`, `register`, `activate` is called by the AI side; the one upstream-internal write is DX-77 (BR-21).
- Runtime role on the index tables: SELECT and INSERT only; UPDATE and DELETE refused by triggers · DB spec NOT_RUN.
- No egress: in-process calls only.

**Compatibility changes received from Bobby:**
None.

**Open issues: owner, action blocked, safe behavior, independent work:**

| Id | Issue | Owner | Blocked | Safe behaviour | Independent work |
|---|---|---|---|---|---|
| OI-S2-01 | migration 101 DB spec never ran | CLOSED 2026-10-23: ran on the server cell, 4/4 pass after the DX-79 clock fix | DB evidence HF-V11-12 / 19 | in-memory store tests | closed |
| OI-S2-02 | PortalUser-only reads | Q, BR-20 | alpha, atlas, progress, methodology claims, final audit | `NOT_AVAILABLE_IN_PROCESS` | none |
| OI-S2-03 | report read side effect | Q, BR-21 | pure read | parity with the Portal GET, documented | catalog wording, see §13.1 open note |
| OI-S2-04 | generator tool map off by three | T, BR-27 / F5-07 | exact uncovered count | report says `[SUY RA]` | align `TOOL_OPERATIONS` |
| OI-S2-05 | commit 2 of `commit_plan_s2.py` may not compile alone | T (lead) | per-commit build | build checked on the final commit | see `IMPL:COMMIT_PLAN.md` "S2 wave 1" note |
| OI-S2-06 | real readout | Q, BR-04 | ANX-02 exit gate | FIXTURE label | wave 2 |

**Technical debt: none within exited scope, or explicit exception pending:**
Exception pending: OI-S2-01, OI-S2-04, OI-S2-05; window `ANALYTICS` view and persisted observed index terms (F5-01, F5-02).

**Dev build URL/ref and isolated environment:**
No dev build URL. Mac sandbox2 at `bb6d3165` + the S2 change set; server workspace after the commits.

**Rollback procedure and tested result:**
`FEATURE_AI_NATIVE=false` keeps every route at `404 AI_NATIVE_NOT_ENABLED` (unchanged from ANX-01). The new tools exist only in the catalog; a FIXTURE session is chosen by `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE`. Migration 101 is additive with no FK into `research.*`; the tables can stay. Tested: flag-off route test still PASS in the lane; DB rollback NOT_RUN.

**Decisions index:**
DX-69…DX-78 (lead), DX-S2-B1-1…10, DX-S2-B2-1…15, DX-S2-D1-1…6 in `IMPL:ANX-00_DECISIONS.md`. Gaps BR-20…BR-27 in `IMPL:INTEGRATION_GAPS.md`.

**Next phase / handoff artifacts (wave 2):**
- S2-B3: profile, observation, assessment and decision records + exposure ledger (migration 102; `POST /observations`, `/assessments`, `/decisions`, `GET /profiles/{alpha_id}`).
- S2-A1: screen 05 Read results (dock, lane select, C06 cells, readout, Details drawer; fixture views historical / available / current-source / agent / recover) reading the receipts of this wave.
- F fixes and PV6 browser round; then the real readout once BR-04 grants a cell.
- Handoff: `IMPL:API_AND_TOOL.md` §13, `IMPL:ACCEPTANCE_UPDATE_ANX02.md`, `IMPL:F5_TODO.md`, `IMPL:RAG_COVERAGE_REPORT.md`.
