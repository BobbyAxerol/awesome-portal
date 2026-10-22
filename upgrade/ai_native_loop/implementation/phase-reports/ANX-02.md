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
| New migration | `apps/control-api/migrations/1723680000101_ai-native-rag-v1.sql` (renamed to 145/146/147 on 2026-10-23, DX-87) | +95 |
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
| migration 146 (was 101) on PostgreSQL | `TEST_DATABASE_URL=… npx vitest run test/ai-native-*.spec.ts` on the server test cell (127.0.0.1:55432, disposable database per run) | PASS · 9 files, 213 passed / 0 skipped (the 4 `rag.db` tests and the 6 ANX-01 DB tests ran); the first run failed one `rag.db` test because its clock sat inside the once-a-minute rebuild throttle of the previous test's build, fixed in the spec (DX-79) | lead, server run 2026-10-23 |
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


---

# Phase report ANX-02 · Wave 2 · profile records, exposure ledger, screen 05 Read results

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · 2026-10-23 · written by package S2-PD2 from the S2-B3 and S2-A1 reports and the lead's facts. Nothing ran against a real QuantBT run, a real provider, a shared database or a browser. Lane results are the lead's reruns on the Mac after the merge and the DX-87 rename. (amended 2026-10-23, PV6) Package S2-PD3 closes the wave from the lead's facts: the server DB lane ran on a disposable database of the server test cell, the PV6 browser round ran in headless Chrome over a stub API that replays the fixtures, and the F-02, F-03 and BR-35 fixes are in the change set. Still nothing ran against a real QuantBT run, a real provider or a shared database; `PV6:` = `tmp/shots/s2w2/` on the Mac, not committed. Locators: `S2W2:` = branch tree after `patches/s2w2-over-ae463ed0.patch`; `BE/`, `BT/`, `IMPL:` as in wave 1; `FE/` = `apps/portal/frontend/src/features/ai-native/`, `FT/` = `FE/__tests__/`. Profile and exposure rules cite guide v1.1 §17.3–§17.6 (`GUIDE11`).

**Phase / title:**
ANX-02 · wave 2 · Alpha Research Profile records (observation, assessment, decision) with expected-revision acceptance and merge view, exposure ledger written at delivery, screen 05 Read results on the wave 1 receipts, migration renumbering · GUIDE11 §17.3–§17.6; spec `hifi/docs/screens/05_read_results.md` §5, §6, §8.3, §8.4, §9, §11; design authority `S2_W2_COMMON.md` DX-80…DX-86 and `IMPL:API_AND_TOOL.md` §14, §15.

**Base approved SHA / current branch / HEAD SHA:**
- Base approved SHA: 7818d5631e0da37563bca5715fd46d40b66ef1de (BR-00 ANSWERED).
- Current branch: `feat/ai-native/anx-00-01-thanhvuong`, head `ae463ed0` before this wave (S2 wave 1 pushed).
- HEAD SHA after this wave: `f78ab7d3` (commits `ea9700be`, `89476e3e`, `6b14217b`, `987eef82`, `73d1dc7c`, `f78ab7d3` over `ae463ed0`; scope guard over the range 64 rows PASS; SHAs recorded by a follow-up docs commit). `patches/s2w2-over-ae463ed0.patch` (sha256-16 `a534d626750d142d`, 53 `diff` headers (amended 2026-10-23, PV6)) applies clean on `ae463ed0` (`git apply --check -p1` on a clean `ae463ed0` worktree, S2-PD3); `commit_plan_s2w2.py` lands it as 6 commits (`IMPL:COMMIT_PLAN.md` "S2 wave 2"); SHAs recorded by a follow-up docs commit.

**HiFi/spec version / upstream contract snapshot / bridge version:**
- Hi-fi v5.0-P4 unchanged; screen 05 drawn from `hifi/AI Native 05 Read Results.dc.html` layout and spec 05 §8.4 copy; no hi-fi JS lifted.
- Upstream contract snapshot: `7818d563` research contracts and services, read-only import, unchanged; the browser reuses `research/evidenceClient.ts`, `progressClient.ts`, `researchRefusal.ts`, `retainedLane.ts` read-only.
- AI Native contract: `ai-native-session.openapi.json` gains six operations (eleven → seventeen in `ai-native-session.contract.spec.ts`) and the components of `IMPL:API_AND_TOOL.md` §14.3; regenerated d.ts; `contracts-snapshot.json` two ai-native digests.
- Bridge version: `1.0.0-proposed`, unchanged.

**Scope: allowed files, wiring exceptions, protected files changed = 0:**

| Class | Files | Lines from the patch |
|---|---|---|
| Migration rename (DX-87) | 2 deleted `1723680000100_ai-native-session-v1.sql`, `1723680000101_ai-native-rag-v1.sql`; 2 added `…145_ai-native-session-v1.sql`, `…146_ai-native-rag-v1.sql` | −354 / +354 |
| New migration | `1723680000147_ai-native-profile-v1.sql` | +171 |
| New BE `BE/profile/` | 5: `profile.repository`, `profile.service`, `exposure.service`, `profile.controller`, `profile.memory-store` | +1 458 |
| Shared ai-native BE, additive | 9: `session.contract.ts` (+306), `session.repository.ts` (+50 −1), `session.store.ts` (+36), `session.memory-store.ts` (+18 −1), `ai-native.module.ts` (+12 −2), `gateway/agent-gateway.ts` (+5 −1), `ai-native.error.ts` (+3 −1), `ids.ts` (+3 −1), `context/readers/lexical-index.ts` (+2 −2, comment) | +435 −9 |
| New BE specs | 2: `ai-native-profile.spec.ts` (735, 26 tests), `ai-native-profile.db.spec.ts` (267, 6 tests) | +1 002 |
| Changed BE specs | 3: `ai-native-session.contract.spec.ts` (+7, operationIds 11 → 17), `ai-native-rag.db.spec.ts` and `ai-native-session.db.spec.ts` (comment references) | +12 −5 |
| New FE | 8: `screens/ReadResults.tsx` (1 198), `screens/ReceiptCard.tsx` (64), `screens/ProfileRecords.tsx` (159), `shell/Drawer.tsx` (77), `state/readResults.ts` (414), `state/researchEvidence.ts` (209), `state/useRunEvidence.ts` (131), `FT/readResults.test.tsx` (504, 22 tests) | +2 756 |
| Changed FE, additive | 14: `api/types.ts`, `api/aiNativeClient.ts`, `api/queryKeys.ts`, `api/aiNativeRefusal.ts`, `routes.ts`, `AiNativeModule.tsx`, `shell/AiNativeShell.tsx`, `state/conversation.ts`, `state/ConversationStore.tsx`, `state/ViewStateStore.tsx`, `screens/StartResearch.tsx` (exports for 05), `aiNative.css` (+173, tokens only), `FT/fixtures.ts` (+409), `FT/refusal.test.ts` | +887 −49 |
| Contracts | `openapi/ai-native-session.openapi.json` (+1 636 −1), `generated/ai-native-session.d.ts` (+591 −1), `contracts-snapshot.json` (+2 −2), approved `additive_wiring` | +2 229 −4 |
| Wiring exception | `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json`, six rows, `route_count` 264 → 270 (DX-57 pattern) | +61 −1 |
| After F-02, F-03, BR-35 (amended 2026-10-23, PV6) | 3 more modified FE files: `state/axes.ts` (+4 −2, `ActivityRow.type`), `FT/conversation.test.ts` and `FT/screens.test.tsx` (+1 −1 each, `client_message_id` ≥ 8 characters); grown in place: `ai-native-profile.spec.ts` 876 lines / 29 tests, `FT/readResults.test.tsx` 644 lines / 27 tests, `screens/ReadResults.tsx` 1 278, `aiNative.css` +207, `FT/fixtures.ts` +442 −3, `shell/AiNativeShell.tsx` +50 −19, `state/researchEvidence.ts` 217 | from `git apply --numstat -p1` |

- Total 53 files (amended 2026-10-23, PV6): 18 new, 2 deleted, 33 modified; +9 822 −431 lines including the rename pair (`git apply --numstat -p1`).
- Scope guard (lead) on the final change set (amended 2026-10-23, PV6): 53 rows, 0 FAIL, the gitignored `tsconfig.tsbuildinfo` excluded; ledger json and config as approved `additive_wiring`; the two deleted old migration names and the three new ones are editable.
- Protected files changed = 0; `src/research/**` on both sides imported and called only; `app.module.ts` and `QuantBTModule.tsx` untouched.

**Goal and acceptance IDs:**
Wave 2 closes the ANX-02 profile and decision model (GUIDE11 §17.3–§17.5), the exposure ledger at delivery (§17.6) and the screen 05 readout on fixtures. (amended 2026-10-23, PV6) The PV6 browser round over the stub API has run; the real readout, the navigation clicks, Back and zoom / contrast stay NOT_RUN. Per-id rows in `IMPL:ACCEPTANCE_UPDATE_ANX02.md` "Wave 2":

| Id | Wave 2 result |
|---|---|
| 05-A02 unsourced numbers blocked | PASS on fixtures, stubs and in the browser over the stub (amended 2026-10-23, PV6) · FE inline block with no request, server 422, BR-35 POST 201 with the browser-composed `evidence_ref` |
| 05-A03, 05-A15 pending evidence and assessments | PASS on fixtures, stubs and browser (amended 2026-10-23, PV6) · readout `PENDING`, assessment guard 422 |
| 05-A11 terminal run, evidence pending | PASS on fixtures and browser (amended 2026-10-23, PV6) · CTA disabled with its reason |
| 05-A12 lanes not merged | PASS on fixtures and browser (amended 2026-10-23, PV6) · one PATCH per lane change, 409 row with `details.lane_state`; revision-mismatch half ABSENT |
| 05-A01 fixed windows, no fold claim | PASS on fixtures and browser (amended 2026-10-23, PV6) · wording verbatim per VISUAL_DECISION V2 (DX-89) |
| 05-A05, 05-A09, 05-A10, 05-A13, 05-A14, 05-A16 | PARTIAL on fixtures and browser (amended 2026-10-23, PV6) · A09: 1280 / 1440 / 1680 and keyboard PASS, zoom and contrast NOT_RUN |
| 05-A07, 05-A19 | PARTIAL / NOT_RUN (amended 2026-10-23, PV6) · navigation clicks `Open in Evidence Hub`, `Open replay`, `Send to full verification` and Back restoring scope not driven in PV6 |
| 05-A04, 05-A06, 05-A17 | ABSENT (amended 2026-10-23, PV6) · not drawn or not built |
| 05-A08 | OPEN (amended 2026-10-23, PV6) · pinned label not asserted; reload rebuilds identical state in PV6 |
| 05-A18, 05-A20 | NOT_RUN real run · NOT_IN_WAVE2 (amended 2026-10-23, PV6) |
| HF-V11-05, 09, 11, 12, 17, 30 | PARTIAL, HF-V11-09 and 30 IMPLEMENTED · DB rows PASS on the server cell (amended 2026-10-23, PV6); see the acceptance file |

**Implemented FE:**
- Routes `/research/quantbt/ai-native/read-results` (cold entry: session picker, evidence `UNBOUND`, composer whose first Send moves to the session route) and `/read-results/:sessionId` (DX-S2-A1-1) · `FE/routes.ts`, `FE/AiNativeModule.tsx`.
- Screen 05: dock `QuantBT Results` with lane select and window chip, C06 cells read from the Research Hub under the user's own access (DX-82, `IMPL:API_AND_TOOL.md` §15), readout, comparability and review rows, Context exposure rows, Details and Receipts drawers, `LessonForm`, `ActionsList`, `SessionPicker` · `FE/screens/ReadResults.tsx`, `ReceiptCard.tsx`, `ProfileRecords.tsx`, `FE/shell/Drawer.tsx`.
- Selectors: lane pin, readiness per run and lane (`UNBOUND`, `NOT_READ`, `PENDING`, `ABSENT`, `PARTIAL`, `AVAILABLE`, `UNAVAILABLE_IN_LANE`), result rows, `buildLesson` guard, exposure summary, dock status text · `FE/state/readResults.ts`, `researchEvidence.ts`, `useRunEvidence.ts`.
- Client: `profile`, `createObservation`, `exposures`; query keys scoped by actor and workspace; seven refusal codes in the exhaustive map, profile conflicts → `stale` (DX-S2-A1-8).
- Actions as spec 05 §5 with verbatim disabled reasons: `ACTION_TRACEABILITY.md` §8.
- (amended 2026-10-23, PV6) F-02 fixture ids: every FE fixture id follows the contract grammar (`aiNativeId` prefix + 20 base32, `session.contract.ts:23-25`, `:31-39`, `:1058-1062`; `client_message_id` ≥ 8 characters, `:44-45`): deterministic ids such as `obs_aaaaaaaaaaaaaaaaaab3`, a base32 `event_id` builder, `client_message_id` `cm-read-NNNN`; guard test `readResults.test.tsx::05 fixture ids follow the contract grammar`; short ids fixed in `conversation.test.ts` and `screens.test.tsx` (DX-88).
- (amended 2026-10-23, PV6) F-03 browser-round fixes: dock cells with a flexible key ≤ 150 px, the value `PRESENT · 1.23 RATIO` on one line, the `evidence_ref` on its own mono line with ellipsis and `title`, one column under about 640 px (BUG-1); a `role=status` line under `[data-results-head]` reading `lane: <lane> · <readiness>`, empty after reload (BUG-2); composer chips as `<button type="button">` on 01 and 05 (BUG-3, spec 05 §8.5, VD-V43-X-5); agent fixture pending with recover exercising the upgrade (PV6 D2); shell `dockLead` prop so the 05 dock is exactly `QuantBT Results / Source / Plots / Console` (PV6 D5); Details drawer binding rows source / data / clock / exposure and an `audit` section from Activity (PV6 D4, `ActivityRow.type` in `state/axes.ts`). Tests in `readResults.test.tsx` "05 browser-round fixes" (4).

**Implemented AI Native BE:**
- Six routes, guards and error codes · `IMPL:API_AND_TOOL.md` §14.1, §14.2.
- Append-only records, expected-revision acceptance, merge view, supersede by a new state row, one retry of a concurrent write · §14.4.
- Exposure hook in `AgentGateway.commit()` in the same transaction as the persisted event; conservative policy · §14.5.
- Migration 147: four append-only tables, one target-guard function, SELECT and INSERT for the runtime role · §14.6.
- Migration renumbering 100/101 → 145/146 and the new file at 147 (DX-87, BR-28).

**Reused existing components/services (Reuse report):**

| Reused | From | Used for |
|---|---|---|
| `AiNativeShell` (optional `screenId`, `headerCta`, `dockTabs`, `initialDockTab`, `overlay`; `trapTab` / `FOCUSABLE` exported) | `FE/shell/AiNativeShell.tsx` | 05 frame, Drawer focus pattern shared with Expand |
| `ActionButton`, `AbsentAction`, `ActionRow`, `actionState` | `FE` actions | every 05 action row |
| `StateNotice`, `ReloadNotice`, `NeutralUnavailable` | `FE` shell | loading, refused, flag off |
| `EvidenceCard`, `evidenceSourceLabel`, `timestampText` | S1b `FE` | evidence card and source chip |
| `ChooseRunCard`, `pinnedRunOf`, `runPinPatch` | S1b `FE` | run pin on cold sessions |
| `Composer`, `TurnMessage`, `Kv`, `LayerGroup`, `LayerRow`, `ToolbarAbsent`, `ModelUsage` | `FE/screens/StartResearch.tsx` (exported, 01 unchanged) | 05 composer, Activity, layers, dock toolbar |
| dispatcher, navigation allowlist, projection fold, refusal mapper, `useSessionList`, `headerActivity`, `failureLabel`, `reasonText`, `usageLine` | ANX-01 `FE` | navigation, Activity, header chip |
| `evidenceApi.hub`, `evidenceApi.currentSource`, `NOT_MODIFIED`, types | `research/evidenceClient.ts` (read-only) | C06 cells |
| `ResearchLaneConflictError`, `toResearchRefusal` | `research/researchRefusal.ts` (read-only) | 409 lane state as data |
| `progressApi.requestedSpec`, `RunRequestedSpec`; `walkForwardOf`, `WalkForwardWindow` | `research/progressClient.ts`, `retainedLane.ts` (read-only) | window chip |
| `runScreenPath`, `iso`, `ResearchPanel` | `research/*` (read-only) | `new_run` target, timestamps |
| Session guards, module-local error filter, CSRF check pattern | `BE/session.controller.ts` | `AiNativeProfileController` |
| `command_receipts`, `audit_log`, `prevent_append_only_mutation()` | migration 145 | idempotency, audit, append-only guards |
| `WorkspacesRepository.isMember` | `repos/workspaces` | membership inside the transaction |

Added (amended 2026-10-23, PV6): `AiNativeShell` optional `dockLead` prop instead of a second shell; `ActivityRow.type` in `state/axes.ts` for the Details audit; the PV6 stub and driver stay in the scratchpad and are not product code.

New, with reason: `Drawer` (Details and Receipts drawers need a modal dialog), `ReceiptCard`, `ProfileRecords`, `readResults` selectors, `LessonForm`. Not reused: `useEvidence` and `useRunIdentity` (component-state copy, module map keyed without the actor; DX-S2-A1-9). No axe in vitest (only `@axe-core/playwright`), so accessibility tests use testing-library roles.

**Tests: command, PASS/FAIL/NOT_RUN/NOT_APPLICABLE, evidence refs:**

Case counts from the files: `ai-native-profile.spec.ts` 26, `ai-native-profile.db.spec.ts` 6, `FT/readResults.test.tsx` 22. (amended 2026-10-23, PV6) Final tree: `ai-native-profile.spec.ts` 29 (BR-35 describe adds 3), `ai-native-profile.db.spec.ts` 6, `FT/readResults.test.tsx` 27 (F-02 guard 1, F-03 fixes 4).

| Check | Command | Result | Evidence |
|---|---|---|---|
| control-api build | `cd apps/control-api && npm run build` | PASS · exit 0 | lead, Mac after merge |
| control-api ai-native lane | `npx vitest run test/ai-native-*.spec.ts` | PASS · 8 files passed + 3 skipped, 232 passed / 16 skipped (amended 2026-10-23, PV6); 229 before the BR-35 cases | the 16 skipped are `ai-native-session.db` (6), `ai-native-rag.db` (4), `ai-native-profile.db` (6) without `TEST_DATABASE_URL` |
| control-api full typecheck | `npx tsc -p tsconfig.json` | 317 errors, pre-existing, 0 in ai-native | B3 report |
| contracts | `cd packages/contracts && npm run generate && npx vitest run` | PASS · 1 147 tests | lead |
| contracts snapshot | `python3 -I tooling/snapshot.py --check` | PASS · matches 516 tracked files | lead |
| frontend ai-native + r2Ledger | `cd apps/portal/frontend && npx vitest run src/features/ai-native src/execution/r2Ledger.test.ts` | PASS · 13 files, 175 tests (amended 2026-10-23, PV6); 170 before F-02 / F-03 | lead, Mac and server on the final tree |
| frontend typecheck | `npx tsc -b` | 22 errors, all `src/research` casing baseline, 0 in ai-native | A1 report |
| frontend build | `npm run build` | NOT_RUN · blocked by the Mac casing baseline | A1 report |
| frontend typecheck, server (amended 2026-10-23, PV6) | `npx tsc -b` | 8 errors, pre-existing axe-core type errors in research tests, server baseline; 0 in ai-native | lead, server |
| frontend build, server (amended 2026-10-23, PV6) | `npm run build`; then `npx vite build --outDir /tmp/s2w2-dist` | `npm run build` stops at the `tsc -b` baseline above; `vite build` PASS, `AiNativeModule` chunk present; this dist served PV6 | lead, server |
| contracts, server (amended 2026-10-23, PV6) | `npm run generate && npx vitest run`; `snapshot.py --check` | PASS · 1 147 tests; snapshot matches 516 files | lead, server |
| static scan | grep over the change set | PASS · no banned names, no skipped tests, no `console.log`, no FE number formatting, hex colour, `tabindex` or `scrollIntoView`, `localStorage` only in `ViewStateStore`, no optimistic states, story ids only in comments | lead |
| scope guard | `scope_check.py` over the change set | PASS · 53 rows, 0 FAIL (amended 2026-10-23, PV6), `tsconfig.tsbuildinfo` excluded as gitignored | lead |
| migrations 145–147 on PostgreSQL | `TEST_DATABASE_URL=… npx vitest run test/ai-native-*.spec.ts` on the server test cell, disposable database | PASS (amended 2026-10-23, PV6) · 11 files, 245 passed, 0 skipped; migrations 145–147 applied in order on the disposable database | `BT/ai-native-profile.db.spec.ts` 6, `ai-native-rag.db` 4, `ai-native-session.db` 6, all ran |
| PV6 browser round on screen 05 | headless Chrome over a stub API replaying the five fixture sets, 1280 / 1440 / 1680, hi-fi beside | PASS (amended 2026-10-23, PV6) · round 1 BLOCKED by a stale dist, round 2 all functional steps PASS with 3 BUGs, round 3 confirms the F-03 fixes | `PV6:` 185 + 58 shots; `findings5.r2.json` sha256-16 `5a67c0fe83f6fe65`, `findings5.r3.json` `1ee59a660662e4d9`; section "PV6 browser round" below |
| BR-35 server case (amended 2026-10-23, PV6) | `npx vitest run test/ai-native-profile.spec.ts` | PASS · describe `S2-B3 · BR-35 screen 05 Save lesson with a browser-composed evidence_ref`, 3 tests | `BT/ai-native-profile.spec.ts:829` |
| F-02 fixture id guard (amended 2026-10-23, PV6) | `npx vitest run src/features/ai-native` | PASS · `readResults.test.tsx::05 fixture ids follow the contract grammar` | `FT/readResults.test.tsx:541` |
| live Nest boot | control-api with the flags on | NOT_RUN | F5-13 |
| real QuantBT readout | REAL session on a dev cell | NOT_RUN · BR-04 | |

**Real vs fixture: provider / QuantBT / data / browser:**
- Provider: FIXTURE bridge, unchanged.
- QuantBT: no real run; the browser reads in the FE tests are mocked per fixture view (`FT/fixtures.ts`).
- Data: five FE fixture sets historical, available, current-source, agent, recover (DX-84); BE stubs and in-memory stores; (amended 2026-10-23, PV6) the PostgreSQL store ran only in the DB specs on a disposable database of the server test cell.
- Browser (amended 2026-10-23, PV6): PV6 in headless Chrome over `stub5` on 127.0.0.1:4418; API stub bodies validated against the zod contract, 102 / 102; Research bodies served verbatim from the FE fixtures, not zod-checked. No real backend.

**PV6 browser round on screen 05 (amended 2026-10-23, PV6):**

Note (lead, amended 2026-10-23): the 503 answers logged for the available view's Evidence Hub read are the stub's deliberate refusal (`x-stub-hub: refuse`) used by the uncited Save lesson check; the 409 answers in the current-source view are the fixture's lane conflict. Neither is a product failure.
- Set-up: package Opus, `stub5` / `drive5` on 127.0.0.1:4418, headless Chrome CDP 9336, dist built on the Linux server; API stub bodies validated against the zod contract through Node type stripping, 102 / 102; Research bodies served verbatim from the FE fixtures, not zod-checked. Evidence lives in `PV6:` with names `<scenario>-<width>-<step>.png`, round 3 with `-r3-`; only digests sit in docs (DX-90): `findings5.r2.json` sha256-16 `5a67c0fe83f6fe65`, `findings5.r3.json` sha256-16 `1ee59a660662e4d9`.
- Round 1: BLOCKED by a stale dist left from 2026-09-28.
- Round 2, rebuilt dist, 185 shots: every functional step PASS at 1280 / 1440 / 1680 in the five views: cold entry and session picker (`r05_*-01cold-picker`); dock cells (`02dock`); readout and record cards (`03readout`, `03b-records`); Context exposure rows (`04context`); Details and Receipts drawers with `role=dialog`, `aria-modal`, focus to Close, Tab kept inside, Esc returning focus (`05details`, `06receipts`); Actions popover with every disabled reason as visible text through `aria-describedby` (`07actions`); lane change through one PATCH `{"expected_revision":1,"pin":[{"ref_kind":"UI_SELECTION","ref":"lane:CURRENT_SOURCE"}]}` and `unpin` for `Read historical lane` (`08lane`, `r05_current_source-*-08read-historical`); Save lesson POST 201 with the browser-composed `evidence_ref` and the status `Lesson saved as obs_…`, an uncited value blocked with no request (`r05_available-*-09lesson-form`, `09lesson-saved`, `10lesson-unsourced`); the current-source 409 row with `details.lane_state` (`r05_current_source-*-09conflict`); Stop agent `{"control":"STOP","idempotency_key":…}` applied (`r05_agent-*-09stop`); `Retry review` disabled with its reason and a decision card without accept (`r05_recover-*-09recover`, `09b-decision`); reload rebuilds identical state (`11reload`); regressions `flag_off`, `landing`, `evidence_fixture` PASS; hi-fi beside in `hifi05-*`.
- Accessibility counts of round 2: 0 unnamed buttons or selects, 0 `tabindex`, 0 disabled buttons without a visible reason, landmarks header, main, footer, nav and aside present.
- Round 2 BUGs, fixed by A1 as F-03 and confirmed in round 3 with 58 more shots: BUG-1 dock cells collapsed to one letter per line at 1280 because of a fixed 150 key width in a two-column grid (`r05_*-<w>-r3-02dock`); BUG-2 no live region on a lane change (`r05_*-<w>-r3-08lane`, `r05_current_source-1440-r3-08lane-into409` reading `lane: current-source · UNAVAILABLE_IN_LANE · 409`, empty after reload in `r3-11reload`); BUG-3 composer chips were `<span>`. PV6 discrepancies fixed in the same pass: D2, D4 (`r05_agent-*-r3-05details-audit`, `r05_recover-*-r3-05details-audit`), D5.
- Stub-side findings, not product: the stub reused ETags across scenarios, fixed in `stub5`; Google Fonts are blocked in headless Chrome, so hi-fi shots use fallback fonts.
- Not driven: the navigation clicks `Open in Evidence Hub`, `Open replay`, `Send to full verification`; Back restoring scope (05-A07); zoom and contrast (05-A09).

**F-02, F-03 and BR-35 closure (amended 2026-10-23, PV6):**

| Id | What was wrong | Fix | Evidence | Status |
|---|---|---|---|---|
| F-02 | FE fixture ids broke the contract id grammar (`aiNativeId` prefix + 20 base32, `session.contract.ts:23-25`, `:31-39`, `:1058-1062`) and short `client_message_id`s broke `:44-45` | deterministic ids such as `obs_aaaaaaaaaaaaaaaaaab3`, base32 `event_id` builder, `cm-read-NNNN`; `conversation.test.ts` and `screens.test.tsx` fixed; the NA-05 `evidenceCard` fixture revision / etag stay below the contract regexes with a comment because wave 1 tests assert them | `FT/readResults.test.tsx:541`; `FT/fixtures.ts:180-184` | CLOSED · residual F5-35 · DX-88 |
| F-03 | PV6 round 2 BUG-1, BUG-2, BUG-3 and discrepancies D2, D4, D5 | see "Implemented FE" | `FT/readResults.test.tsx` "05 browser-round fixes" (4); PV6 round 3 shots | CLOSED |
| BR-35 | no server spec posted the browser-composed `evidence_ref` | describe `S2-B3 · BR-35 screen 05 Save lesson with a browser-composed evidence_ref`: zod and OpenAPI accept `#HISTORICAL`, `#CURRENT_SOURCE` and `@UNREVISIONED#HISTORICAL/oos_performance/…`; a POST built from the FE `available` fixture answers 201 with value and `evidence_ref` verbatim; the same POST with `receipt_read_at_utc_ms: null` answers 422 `OBSERVATION_VALUE_UNSOURCED` and stores nothing. Refs may omit `lane`; the `available` fixture receipt now carries `lane: "HISTORICAL"` | `BT/ai-native-profile.spec.ts:829` | RESOLVED by test · residual F5-36: the rule is `session.contract.ts:1090` `z.string().min(1).max(200)`, no grammar check |

**Resource measurements and limits:**
Measurements NOT_RUN. Limits in code: record body ≤ 262 144 bytes; exposure `ref` ≤ 2 048 bytes; profile lists and exposure pages ≤ 50 items; `refs` 1–16; `observation_ids` 1–32; `assessment_ids` 0–16; `rivals` 0–8; Save lesson cites ≤ 16 receipts; `evidence_ref` ≤ 200 characters.

**RAG field/retrieval coverage; unsupported fields and Bobby gap refs:**
Unchanged from wave 1 (`IMPL:RAG_COVERAGE_REPORT.md`, manifest 0.3.0). New gaps BR-28…BR-35.

**Instruction/skill/context-layout versions; invalidation/compaction tests:**
Unchanged (`core-policy@0.1.0`, `ai_native.prompt_layout.v0`); compaction not in this wave; exposures of the PROMPT and SUMMARY channels absent (BR-30).

**API usage/cache telemetry: simulated vs real, cold/warm, total cost per valid task:**
NOT_APPLICABLE · no model call added.

**Quality/grounding before vs after optimization; pricing/mapping refs:**
NOT_RUN.

**Security/ACL/egress checks:**
- One neutral 404 for missing, foreign and denied · `ai-native-profile.spec.ts::answers AI_NATIVE_NOT_READABLE 404 with the one neutral message` PASS.
- Flag off and no session · `::answers 404 AI_NATIVE_NOT_ENABLED when the flag is off and 401 without a Portal session when it is on` PASS.
- Exposures only for the owner · `::writes one EXPOSED row for a complete receipt and reads it back through the exposure service only for the owner`, `::lists only the actor's own exposures that name this alpha or a run its records cite` PASS.
- Workspaces apart, append-only, runtime grants · DB spec `keeps workspaces apart …`, `round-trips records through the runtime role … refuses UPDATE / DELETE`, `applies migration 147 with append-only and target guards and SELECT/INSERT-only runtime grants` PASS on the server test cell (amended 2026-10-23, PV6).
- Ref access is still admit-all (BR-29); read time of a ref not checked against the event log (BR-32).
- Browser reads use the user's own Portal session; keys include actor and workspace; nothing cached across actors.
- No egress.

**Compatibility changes received from Bobby:**
None. Residual note for Bobby: keep migrations 145–147 free upstream (BR-28).

**Discrepancies versus hi-fi (evidence from the S2-A1 report and the code; screenshots come with PV6):**

(amended 2026-10-23, PV6) Follow-up cells now say FIXED, VISUAL_DECISION accepted by the lead (DX-89) or DISCREPANCY_VS_HIFI kept; rows D-12…D-21 add the PV6 findings, whose own labels D1…D6 and V1…V5 are kept in brackets. Shots under `PV6:`.

| # | Hi-fi | Product | Evidence | Follow-up |
|---|---|---|---|---|
| D-01 | units `regimes` / `fraction` / `ratio` | units as the Hub publishes them, `COUNT` / `FRACTION` / `RATIO` | `FE/state/researchEvidence.ts:75` `unit: metric.unit` | F5-14 · VISUAL_DECISION V2 accepted (amended 2026-10-23, PV6) |
| D-02 | `NOT_APPLICABLE · fixed windows` | native reason `NOT_APPLICABLE · P11_FIXED_WINDOWS_NO_FOLDS` | `researchEvidence.ts:90` | F5-15 · VISUAL_DECISION V2 accepted (amended 2026-10-23, PV6) |
| D-03 | `window: fixed · 2024-02-01 → 2024-03-31` | requested-spec start → `end_exclusive` raw ISO with `exclusive` | `FE/screens/ReadResults.tsx:908` | F5-16 · VISUAL_DECISION V2 accepted (amended 2026-10-23, PV6) |
| D-04 | run status `sealed` | native `durable_status`, `READY` | `ReadResults.tsx:172` | F5-17 · VISUAL_DECISION V2 accepted, dock status native `READY` (amended 2026-10-23, PV6) |
| D-05 | notional unit and fill timing as facts | both `not measured · inferred` | `researchEvidence.ts:169-170` | F5-18 · wording VISUAL_DECISION V2 accepted; real values still need a reader (amended 2026-10-23, PV6) |
| D-06 | current-source lane cells | only `max_drawdown_fraction` has a value; the passport carries no `sharpe` or `TRADE_COUNT`; unit `FRACTION` from the field name | `researchEvidence.ts:197` | F5-19 · DISCREPANCY_VS_HIFI kept (amended 2026-10-23, PV6) |
| D-07 | CTA `Send to full verification` enabled on a pending readout (html ~905, §8.4 line 198) | disabled while evidence is pending, spec §5 line 104 wins | `ReadResults.tsx:103` `VERIFY_PENDING_REASON` | F5-24, record only · kept (amended 2026-10-23, PV6) |
| D-08 | readout chip `proposed` | source chip `REAL` / `FIXTURE` | `ReadResults.tsx:511-514` | F5-20 · DISCREPANCY_VS_HIFI kept (amended 2026-10-23, PV6) |
| D-09 | `Replay` and `Open replay` distinct | both open Execute Replay (VD-F05-3) | `ReadResults.tsx:272` | F5-21 · kept, codex (amended 2026-10-23, PV6) |
| D-10 | chart, picker popovers, Plots, Source, Expand table | not drawn | A1 report | F5-22 · chart area: VISUAL_DECISION V1 accepted, the Choose run card stays and the chart is UNBOUND; the rest kept (amended 2026-10-23, PV6) |
| D-11 | composer chips `@chart` `@source` `@indicator` `@selected-range` | absent | A1 report | F5-23 · kept; the existing chips are buttons since BUG-3 (amended 2026-10-23, PV6) |
| D-12 [PV6 D1] | header chips `waiting for evidence`, `review ready`, `blocked by contract` | the session activity chip, `fetching context`, `waiting for input`; no review service in this wave | `r05_*-<w>-03readout` beside `hifi05-*` | DISCREPANCY_VS_HIFI kept · F5-27 (amended 2026-10-23, PV6) |
| D-13 [PV6 D2] | agent view PENDING, spec §8.3 | was AVAILABLE because the fixture used the PRESENT Hub read | `r05_agent-*-02dock`, round 3 `r05_agent-*-r3-02dock` | FIXED by F-03: agent fixture pending, recover exercises the upgrade (amended 2026-10-23, PV6) |
| D-14 [PV6 D3] | readout rows question / ran / keep / limits / rivals / next | receipt-derived rows scope / evidence / sourced / pair / review / assessment / exposure; needs the review service | `r05_*-<w>-03readout` | DISCREPANCY_VS_HIFI kept · F5-27 (amended 2026-10-23, PV6) |
| D-15 [PV6 D4] | Details drawer with binding rows and an audit | lacked both | `r05_agent-*-r3-05details-audit`, `r05_recover-*-r3-05details-audit` | FIXED by F-03: rows source pinned ALPHA_VERSION / DRAFT / ALPHA, data Hub `core.data`, clock requested-spec window, exposure count + policy summary; `audit` from Activity with tools and receipt `operation_id`, approvals, transitions, model turns + usage (amended 2026-10-23, PV6) |
| D-16 [PV6 D5] | 05 dock `QuantBT Results / Source / Plots / Console` | an extra `Alpha Editor — Python` label in front | `r05_*-<w>-r3-02dock` | FIXED by F-03: shell `dockLead` prop (amended 2026-10-23, PV6) |
| D-17 [PV6 D6] | short refs | long verbatim refs | `r05_*-<w>-r3-02dock` | DISCREPANCY_VS_HIFI kept; the ref now sits on its own mono line with ellipsis and `title` (amended 2026-10-23, PV6) |
| D-18 [PV6 V3] | Save lesson on a readable lane | stays enabled on the current-source lane whose only receipt is the 409 absence; a typed absence is citable, V11 §17.4 observation = assertion + typed value or absence | `r05_current_source-*-03readout` | VISUAL_DECISION V3 accepted · DX-89 (amended 2026-10-23, PV6) |
| D-19 [PV6 V4] | Actions reasons as hi-fi copy | `NOT_AVAILABLE_IN_WAVE · …` per DX-86 | `r05_*-<w>-07actions` | VISUAL_DECISION V4 accepted · DX-89 (amended 2026-10-23, PV6) |
| D-20 [PV6 V5] | Details only in agent and recover, 05-T11 | Details opens in every view | `r05_*-<w>-05details` | VISUAL_DECISION V5 accepted · DX-89 (amended 2026-10-23, PV6) |
| D-21 [PV6 nit] | dock fits its width | at 1280 the dock status and the `window: fixed · … exclusive` chip clip at the dock's right edge | `r05_recover-1280-r3-02dock.png` | OPEN visual nit · F5-34 (amended 2026-10-23, PV6) |

The S2-A1 report lists eleven items; the lead's brief counted nine. All eleven are listed. (amended 2026-10-23, PV6) PV6 adds D-12…D-21: 3 FIXED, 4 kept, 3 VISUAL_DECISIONs accepted, 1 open nit; V1 and V2 sit on D-10 and D-01…D-05.

**Open issues: owner, action blocked, safe behavior, independent work:**

| Id | Issue | Owner | Blocked | Safe behaviour | Independent work |
|---|---|---|---|---|---|
| OI-S2-07 | server DB lane never ran: migrations 145–147 and `ai-native-profile.db` (6) | T (lead) | CLOSED (amended 2026-10-23, PV6): 11 files, 245 passed, 0 skipped on the server test cell | none needed | F5-32 DONE |
| OI-S2-08 | PV6 browser round | T | CLOSED (amended 2026-10-23, PV6): rounds 2 and 3 PASS; navigation clicks, Back, zoom and contrast still NOT_RUN | fixture tests with testing-library roles | F5-11 DONE; F5-34 |
| OI-S2-09 | ref access admit-all | T, BR-29 | ACL on non-pinned refs | membership first, pinned refs | F5-29 |
| OI-S2-10 | exposure ledger TOOL only, §17.6 fields missing | T, BR-30, BR-31 | holdout bookkeeping, HF-V11-11 | conservative policy, no untouched label | F5-25 |
| OI-S2-11 | unverified receipt read time | T, BR-32 | strict 05-A02 | browser cites rendered receipts only | F5-28 |
| OI-S2-12 | no agent write, retract or tombstone | T, BR-33 | ANX-07 memory lifecycle | user records only | F5-26 |
| OI-S2-13 | screen inputs not published: axes constants, lane field, C06 on receipts, Hub deep link | T + Q, BR-34 | 05-A07, readiness chip | browser Hub read, UI_SELECTION lane pin | F5-30 |
| OI-S2-14 | FE-composed `evidence_ref` never posted in a server spec | T, BR-35 | CLOSED by test (amended 2026-10-23, PV6); residual: no server grammar check | zod 1–200 characters | F5-31 DONE; F5-36 |
| OI-S2-15 | comment residue of the rename in migrations 146 and 147 | T | none | comments only | F5-33 |
| OI-S2-15 (closure) | migration header residue | CLOSED 2026-10-23: the lead renamed the numbers in the 146/147 headers before the commits | — | — | — |
| OI-S2-16 | commit 1 of `commit_plan_s2w2.py` takes all of `session.memory-store.ts`, which also carries the exposure store methods of commit 3 | T (lead) | CLOSED (amended 2026-10-23, PV6): commit 1 globs no longer name it, it lands in commit 3 | the lanes run on the wave head (F5-06 rule) | see `IMPL:COMMIT_PLAN.md` "S2 wave 2" |
| OI-S2-17 (amended 2026-10-23, PV6) | at 1280 the dock status and the window chip clip at the dock's right edge | T | none | values stay in the DOM and in `title` | F5-34 |
| OI-S2-18 (amended 2026-10-23, PV6) | NA-05 `evidenceCard` fixture revision and etag stay below the contract regexes | T | a contract-valid fixture for the wave 1 assertions | comment in `FT/fixtures.ts:180` | F5-35 |
| OI-S2-19 (amended 2026-10-23, PV6) | `evidence_ref` has no server grammar check, only `z.string().min(1).max(200)` at `session.contract.ts:1090` | T, AI Native backend owner | strict ref shape on `POST observations` | the ref must still resolve; BR-29, BR-32 | F5-36 |

**Technical debt: none within exited scope, or explicit exception pending:**
Exception pending: OI-S2-07, OI-S2-08 (OI-S2-15 closed 2026-10-23, header residue fixed by the lead); the eleven hi-fi discrepancies (F5-14…F5-24); `Retry review` and `experiments.prepare` (DX-86, F5-27). (amended 2026-10-23, PV6) OI-S2-07, OI-S2-08, OI-S2-14 and OI-S2-16 closed; pending now: OI-S2-15, OI-S2-17…19, the kept discrepancies D-06…D-11, D-12, D-14, D-17, and F5-27.

**Dev build URL/ref and isolated environment:**
No dev build URL. Mac sandbox2 at `ae463ed0` + the wave 2 change set; server workspace after the commits.

**Rollback procedure and tested result:**
`FEATURE_AI_NATIVE=false` keeps every route, the six new ones included, at `404 AI_NATIVE_NOT_ENABLED` (route test PASS). Migration 147 is additive and keeps its tables on down; no FK into `research.*`. (amended 2026-10-23, PV6) Up of 145–147 ran on a disposable database of the server test cell. The rename of 100/101 to 145/146 only matters on a database that ran the old names, which none outside disposable test databases did. DB rollback NOT_RUN.

**Decisions index:**
DX-80…DX-87 (lead), DX-S2-B3-1…15, DX-S2-A1-1…9 in `IMPL:ANX-00_DECISIONS.md`. Gaps BR-28 (RESOLVED) and BR-29…BR-35 in `IMPL:INTEGRATION_GAPS.md`. Follow-ups F5-14…F5-33 in `IMPL:F5_TODO.md`. (amended 2026-10-23, PV6) DX-88 fixture ids, DX-89 VISUAL_DECISIONs V1…V5, DX-90 PV6 evidence location; BR-35 RESOLVED by test; F5-34…F5-36.

**Next phase / handoff artifacts (wave 3):**
- (amended 2026-10-23, PV6) Done in wave 2: PV6 rounds 2 and 3 with the F-03 fixes (F5-11), the server DB lane (F5-32), the BR-35 spec case (F5-31).
- Live Nest boot (F5-13); browser drive of the navigation clicks, Back restoring scope, zoom and contrast.
- F fixes from this report: F5-19, F5-20, F5-34, F5-35, F5-36, BR-29 resolver, comment residue (F5-33).
- S3 as planned in `tmp/ai-native-v11-plan-v2.md`; the real readout once BR-04 grants a cell.
- Handoff: `IMPL:API_AND_TOOL.md` §14, §15, `IMPL:ACCEPTANCE_UPDATE_ANX02.md` "Wave 2", `IMPL:ACTION_TRACEABILITY.md` §8, `IMPL:F5_TODO.md`.
