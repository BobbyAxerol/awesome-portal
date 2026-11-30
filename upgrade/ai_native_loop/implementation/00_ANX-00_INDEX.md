# ANX-00 pre-baseline set — index

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · prepared 2026-10-19 on the Mac mirror from `origin/docs/research-loop-plan` `d3d99f26` (read-only snapshot). Target location on the implementation branch: `upgrade/ai_native_loop/implementation/`. Nothing here was run against a server. Bobby (2026-10-19, via Vuong) delegated every decision except the base SHA and the push to primus-origin.

| File | Package | What it is | Checks run |
|---|---|---|---|
| `START_RECEIPT.md` | Fable | receipt (PENDING), observations, day-N bootstrap | — |
| `INTEGRATION_GAPS.md` | Fable | BR-00…BR-18 with typed fallbacks; §11.5 blocks | — |
| `ANX-00_DECISIONS.md` | Fable | DX-01…DX-22 decisions taken under the delegation | — |
| `RUNTIME_INVENTORY.md`, `INTEGRATION_MATRIX.md` | A1 | 47 operations of 17 research contracts, flags, CSRF, admission, descriptor, GAP-A1-01…13 | 47 operationIds cross-checked with A2 and D: 0 unknown |
| `quantbt_rag_field_manifest.json`, `QUANTBT_RAG_DATA_COVERAGE.md`, `tools/build_manifest.py`, `tools/denominator.py` | A2 | 12 groups, 5 158 schema paths classified (4 047 READY_STRUCTURED, 1 045 PUBLISHED_BUT_SEMANTICS_PENDING, 57 READY_ARTIFACT_READER, 8 NOT_PUBLISHED_IN_SCOPE, 1 DEPRECATED), 42 unresolved with reasons, GAP-A2-01…18 | JSON valid, field_id unique |
| `OWNERSHIP_AND_GAPS.md`, `DOCS_UPDATE_PLAN.md`, `tools/gen_own.py` | B | AN-BE-01…14, 34 backend items, 49 + 49 pack rows re-owned (T 42 / Q 7), §16.1 docs edit plan | counts generated |
| `SCOPE_MANIFEST.yaml`, `scope_check.py`, `test_scope_check.py` | C | allowlist classes, migration/secret rules, guard | 35/35 unit tests PASS; synthetic diff classified as expected |
| `PROVIDER_BRIDGE_CONTRACT_V1.md`, `bridge/*.v1.json`, `bridge/fixtures/*`, `bridge/validate_fixtures.py` | C | ports, envelopes, 8 schemas, 9 transcripts + 6 cache cases + 3 native usage shapes | 19/19 fixtures PASS, 9/9 negative probes rejected |
| `ACTION_TRACEABILITY.md` | D | 40 views, 463 labels → 148 action rows, 83 state carriers, 36 operations, D-01…D-12 | every label placed; 22 upstream ids all in A1 |

Day-N steps: bootstrap (START_RECEIPT), copy this folder to `upgrade/ai_native_loop/implementation/`, set status READY, re-run inventory diff against Bobby's SHA (descriptor revision, flags), commit in this order: pack import (BR-02) → ANX-00 set → docs updates (DOCS_UPDATE_PLAN) → CLAUDE.md.

## ANX-01 (sandbox, pre-baseline) — added 2026-10-20

| File | Package | What it is | Checks run |
|---|---|---|---|
| `API_AND_TOOL.md` (+§11 F2, F3 amendments), `STATE_AND_CONTEXT.md` | Fable, F1–F3, PD | design authority for ANX-01: 11 operations, schema `ai_native`, SSE events, bridge port, context compiler, usage consumer, stores | — |
| `patches/anx01-tracked.patch`, `patches/anx01-untracked.tgz` + `.list` | Fable | the whole ANX-01 work from the sandbox (`origin/docs/research-loop-plan` d3d99f26): 6 wiring files (+23 −3) and the new files; re-applied on Bobby's SHA at day N (`git apply` + untar), never as git history | build/tsc/tests below |
| control-api `src/ai-native/**` (31 files), `migrations/1723680000100_ai-native-session-v1.sql` (renamed to 145/146/147 on 2026-10-23, DX-87), `test/ai-native-*.spec.ts` (4) | P0, PB, F1–F3 | session/task/turn/events/interactions/checkpoints/usage/outbox, gateway + policy, context compiler v0, usage consumer, FixtureBridge, SSE | `npm run build` 0 errors; `tsc` 0; 73 tests pass, 6 DB tests skip without Postgres |
| frontend `src/features/ai-native/**` (22 files + 10 test files), route hunk, subnav link | PA, F1–F3 | shell, 00 Loop Map, 01 Start research, client, stores, SSE resume, dispatcher | `tsc -b` 0; 114 ai-native tests, 270 with the neighbouring suites |
| `packages/contracts/openapi/ai-native-session.openapi.json`, `generated/ai-native-session.d.ts`, `ai-native/bridge/**` | P0, F1–F3 | 11 operations, 110+ schemas, 8 bridge schemas, 19 fixtures | contracts 191 tests; snapshot rewrite pending (F4-02) |
| `tmp/shots/anx01/`, `anx01-r2/`, `anx01-r3/` + `REPORT.md` each | PV, PV2, PV3 | real Chrome over a stub API replaying the fixtures, 1280/1440/1680, hi-fi beside; round 1 found 8 bugs + 15 visual decisions, round 2 confirmed 8/8 fixed + 3 regressions, round 3 confirms N1–N3 | digests inside the reports; PNGs never committed |
| `phase-reports/ANX-00.md`, `phase-reports/ANX-01.md`, `ACCEPTANCE_UPDATE_ANX01.md`, `F4_TODO.md`, `COMMIT_PLAN.md` | PD, Fable | §18.1 reports, acceptance rows for 05_ACC, day-N leftovers, commit order | — |

Decisions taken under Bobby's delegation: `ANX-00_DECISIONS.md` DX-01…DX-54. Gaps for Bobby: `INTEGRATION_GAPS.md` BR-00…BR-18 (only BR-00 blocks).

## ANX-02 S2 wave 1 · added 2026-10-23 · readers, receipts, lexical index, evaluation cases

| File | Package | What it is | Checks run |
|---|---|---|---|
| `patches/s2w1-over-bb6d3165.patch` | Fable (merge of S2-B1, S2-B2, S2-D1) | 37 files over `bb6d3165`: 15 readers, 5 gateway files, migration 101, 4 new specs, 2 specs changed, 6 shared ai-native files additive, `config.ts` comment, 3 contracts files; sha256-16 `a54b6c232494c0e0` | `git apply --check -p1` clean on `bb6d3165`; scope guard 37 rows / 0 FAIL |
| control-api `src/ai-native/context/readers/*.ts`, `gateway/tool-registry.ts`, `gateway/read-tools-{1,2}{,.args}.ts`, `migrations/1723680000101_ai-native-rag-v1.sql` | S2-B1, S2-B2 | one reader per V11 group, `ReadReceipt`, 16 QuantBT read tools, lexical index | build exit 0; ai-native lane 203 passed / 10 skipped |
| `test/ai-native-readers-1.spec.ts`, `ai-native-readers-2.spec.ts`, `ai-native-rag-eval.spec.ts`, `ai-native-rag.db.spec.ts` | S2-B1, S2-B2, S2-D1 | 22 + 38 + 56 tests; DB spec 4 tests | DB spec NOT_RUN until the server cell |
| `quantbt_rag_field_manifest.json` 0.3.0, `RAG_COVERAGE_REPORT.md`, `tools/gen_coverage_report.py`, `tools/build_manifest.py` (`--keep-evaluation-cases`) | S2-D1 | 52 evaluation cases, generated coverage view | `gen_coverage_report.py --check` OK; manifest sha256-16 `3bfccbd0f7369fc1` |
| `phase-reports/ANX-02.md`, `ACCEPTANCE_UPDATE_ANX02.md`, `API_AND_TOOL.md` §13, `QUANTBT_RAG_DATA_COVERAGE.md` §5.5, `ACTION_TRACEABILITY.md` §7, `F5_TODO.md`, `COMMIT_PLAN.md` "S2 wave 1", `commit_plan_s2.py` | S2-PD, Fable | phase report, acceptance rows, tool catalog, coverage receipts, follow-ups, commit order | — |

Decisions: `ANX-00_DECISIONS.md` DX-01…DX-78 plus DX-S1B-*, DX-S2-B1-1…10, DX-S2-B2-1…15, DX-S2-D1-1…6. Gaps for Bobby: `INTEGRATION_GAPS.md` BR-00…BR-27 (BR-20…BR-27 OPEN; none blocks wave 2).

## ANX-02 S2 wave 2 · added 2026-10-23 · profile records, exposure ledger, screen 05, migration renumbering

| File | Package | What it is | Checks run |
|---|---|---|---|
| `patches/s2w2-over-ae463ed0.patch` | Fable (merge of S2-B3, S2-A1, lead rename DX-87) | 53 files over `ae463ed0`: 18 new, 2 deleted, 33 modified; sha256-16 `a534d626750d142d` (amended 2026-10-23, PV6) | applies clean on `ae463ed0`; scope guard 53 rows, 0 FAIL (`tsconfig.tsbuildinfo` excluded as gitignored) (amended 2026-10-23, PV6) |
| control-api `migrations/1723680000145_ai-native-session-v1.sql`, `1723680000146_ai-native-rag-v1.sql` (renamed from 100 / 101), `1723680000147_ai-native-profile-v1.sql` | lead, S2-B3 | BR-28 rename; profile records, decision states, profile revisions, exposure ledger | DB lane PASS on the server test cell: 11 files, 245 passed, 0 skipped (amended 2026-10-23, PV6) |
| control-api `src/ai-native/profile/*.ts` (5), shared ai-native files (9, additive), `test/ai-native-profile.spec.ts`, `ai-native-profile.db.spec.ts` | S2-B3 | six routes, append-only records, expected-revision accept with merge view, exposure hook in the gateway transaction | build exit 0; ai-native lane 232 passed / 16 skipped on the Mac, `ai-native-profile.spec.ts` 29 with the BR-35 case (amended 2026-10-23, PV6) |
| frontend `features/ai-native/screens/ReadResults.tsx`, `ReceiptCard.tsx`, `ProfileRecords.tsx`, `shell/Drawer.tsx`, `state/readResults.ts`, `researchEvidence.ts`, `useRunEvidence.ts`, 14 changed files, `__tests__/readResults.test.tsx` | S2-A1 | screen 05 Read results, five fixture views, Save lesson | ai-native + r2Ledger 13 files, 175 tests (amended 2026-10-23, PV6); `tsc -b` 0 ai-native errors; Mac build NOT_RUN (casing); server `npm run build` stops at 8 pre-existing axe-core type errors, `npx vite build` PASS (amended 2026-10-23, PV6) |
| `packages/contracts/openapi/ai-native-session.openapi.json`, generated d.ts, `contracts-snapshot.json`, R2 capability inventory (+6 rows, 270) | S2-B3 | contracts of §14 | contracts 1 147; snapshot 516 |
| `tmp/shots/s2w2/` (not committed) (amended 2026-10-23, PV6) | PV6, Opus | browser round on screen 05 over a stub API, five fixture views at 1280 / 1440 / 1680, hi-fi beside; round 2 185 shots, round 3 58 shots | `findings5.r2.json` sha256-16 `5a67c0fe83f6fe65`, `findings5.r3.json` `1ee59a660662e4d9`; stub bodies 102 / 102 zod-valid |
| `phase-reports/ANX-02.md` "Wave 2", `ACCEPTANCE_UPDATE_ANX02.md` "Wave 2", `API_AND_TOOL.md` §14, §15, `ACTION_TRACEABILITY.md` §8, `INTEGRATION_GAPS.md` BR-28…BR-35, `ANX-00_DECISIONS.md` DX-80…DX-87 + DX-S2-B3-1…15 + DX-S2-A1-1…9, `F5_TODO.md` F5-14…F5-33, `COMMIT_PLAN.md` "S2 wave 2", `commit_plan_s2w2.py` | S2-PD2, Fable | report, acceptance, contracts, traceability, gaps, decisions, follow-ups, commit order | — |

Decisions: `ANX-00_DECISIONS.md` DX-01…DX-87 plus the package rows. Gaps: `INTEGRATION_GAPS.md` BR-00…BR-35 (BR-28 RESOLVED by rename; BR-29…BR-35 OPEN; none blocks PV6). Not yet run: server DB lane, PV6 browser round. (amended 2026-10-23, PV6) Both ran: server DB lane 245 passed, PV6 rounds 2 and 3 PASS. Decisions now DX-01…DX-90; BR-35 RESOLVED by test, BR-29…BR-34 OPEN; follow-ups F5-34…F5-36 added. Not yet run: live Nest boot, real readout, PV6 navigation clicks, Back, zoom and contrast.

## ANX-03 S3 wave 1 · added 2026-10-23 · market context, analysis jobs, governor, worker (screen 02 Path B is wave 2)

| File | Package | What it is | Checks run |
|---|---|---|---|
| `patches/s3w1-over-f17ab8e4.patch` | Fable (merge of S3-B1, S3-C1, lead fixes DX-100…DX-103) | 90 files over `f17ab8e4`: 67 new, 23 modified, +27 489 −80; sha256-16 `8847db0e6ec90b27` | scope guard 90 rows PASS |
| control-api `src/ai-native/analysis/*.ts` (17), shared ai-native files (13, additive), `migrations/1723680000148_ai-native-analysis-v1.sql`, `config.ts` (8 keys), R2 ledger (+10 rows, 280) | S3-B1 | nine operations, internal ingress, four tools, governor, allowance with approval, outbox, LocalSubprocessRunner | build exit 0; Mac lane 269 passed / 19 skipped; server DB lane 13 files, 288 passed, 0 skipped |
| `test/ai-native-analysis.spec.ts` (37), `ai-native-analysis.db.spec.ts` (3), three specs touched | S3-B1, lead | contract, routes, flags, ingress, runner with the real worker, DB guards | as above; DX-100 on `ai-native-profile.db.spec.ts` |
| `packages/contracts/ai-native/analysis/{job,result}.schema.json` + 9 samples, openapi, d.ts, snapshot | S3-B1 | worker job / result contract; 26 operations in the ai-native openapi | contracts 1 147; snapshot 516 |
| backend `src/portal_api/ai_native/` (`worker.py`, `README.md`, `ai_native_analysis/*`), `tests/ai_native/analysis_worker/` | S3-C1 | stdlib worker: four definitions, limits, artifacts, digests | unittest 83: Mac 3.13 82 + 1 skip, no-numpy 81 + 2, 3.12 81 + 2, 3.9.6 81 + 2; server 3.10.12 82 + 1 skip three runs + no-numpy; `compileall` clean; pytest NOT_RUN (BR-48) |
| frontend `api/aiNativeRefusal.ts`, `__tests__/refusal.test.ts` | S3-B1 | 14 codes on existing kinds | ai-native + r2Ledger 175 |
| `phase-reports/ANX-03.md`, `API_AND_TOOL.md` §16, `INTEGRATION_GAPS.md` BR-36…BR-48, `ANX-00_DECISIONS.md` DX-91…DX-103 + DX-S3-B1-1…18 + DX-S3-C1-1…11, `F6_TODO.md`, `ACTION_TRACEABILITY.md` §9, `COMMIT_PLAN.md` "S3 wave 1", `commit_plan_s3w1.py` | S3-PD1, Fable | report, contracts, gaps, decisions, follow-ups, traceability, commit order | — |

Decisions: `ANX-00_DECISIONS.md` DX-01…DX-103 plus the package rows. Gaps: `INTEGRATION_GAPS.md` BR-00…BR-48 (BR-36…BR-48 OPEN; BR-42 enforcement part resolved by S3-C1). Follow-ups `F6_TODO.md` F6-01…F6-19. Not run: deployment transport, container, runner kill path, browser.

## ANX-03 S3 wave 2 · added 2026-10-23 · analysis read model, screen 02 Write Indicator Path B

| File | Package | What it is | Checks run |
|---|---|---|---|
| `patches/s3w2-over-4010ed90.patch` | Opus 5.5 (merge of S3-B1-F1, S3-A1, A1-F1, F-04, lead fixes DX-107/108 and the round 2 range bar CSS) | 33 files over `4010ed90`: 9 new, 24 modified, +6 517 −32; sha256-16 `aba61486453d1530` | scope guard 33 rows PASS; `git apply --check` clean |
| control-api `session.contract.ts`, `analysis/{analysis.contract, analysis.ingest, analysis.service, local-runner}.ts`, `test/ai-native-analysis.spec.ts` | S3-B1-F1 | enforcement on the attempt, `code.rendered`, `AiNativePlotSpecRow`, runner `-I -B` | server DB lane 292 passed |
| openapi, d.ts, snapshot, `result.schema.json` `$defs.PlotSpecRow` | S3-B1-F1 | additive components | 516 files match; contracts 1 147 |
| frontend `screens/{WriteIndicator, AnalysisCard, MarketPane, MarketResolver}.tsx`, `state/{writeIndicator, useAnalysis}.ts`, `api/analysisClient.ts`, shell/composer changes, tests | S3-A1, A1-F1, F-04 | screen 02 Path B | 15 files 240 passed both machines; tsc 0 ai-native |
| `phase-reports/ANX-03.md` wave 2, `ANX-00_DECISIONS.md` DX-104…DX-110, `INTEGRATION_GAPS.md` BR-49, `F6_TODO.md` F6-17/18 DONE + F6-20/21, `COMMIT_PLAN.md` "S3 wave 2", `commit_plan_s3w2.py`, `ACTION_TRACEABILITY.md` §10 | lead | wave 2 documentation | PV7 rounds 1–3 |

Decisions: DX-01…DX-110 plus the package rows. Gaps: BR-00…BR-49.

## ANX-04 S4 wave 1 · added 2026-10-23 · drafts, previews, authoring, preview sandbox, ChartAdapter

| File | Package | What it is | Checks run |
|---|---|---|---|
| `patches/s4w1-over-5342fed6.patch` | Opus 5.5 (S4-B1 + B1-F1, S4-B2, S4-C1, S4-A3, lead DX-133) | 109 files over `5342fed6`, +57 207 −117; sha256-16 `8fbee17e953dd5c5` | scope guard 109 rows PASS |
| control-api `drafts/**`, `authoring/**`, migrations 149/150, additive shared files | S4-B1, S4-B2 | drafts/CAS/proposals/Undo; previews, Check candidate, Register DRAFT, sources | server DB lane 358 passed |
| backend `portal_api/ai_native/{preview.py, ai_native_preview/**}`, `tests/ai_native/preview_worker/**` | S4-C1 | preview sandbox, exact upstream loader, E2 modes | Ran 52 on python3 / 3.10 |
| frontend `chart/**`, MarketPane geometry, S4 refusal/axes vocabularies | S4-A3, S4-B1 | ChartAdapter + SVG renderer | 257 passed |
| `phase-reports/ANX-04.md`, `ANX-00_DECISIONS.md` DX-111…DX-134, `INTEGRATION_GAPS.md` BR-50…BR-58, `F7_TODO.md`, `COMMIT_PLAN.md` "S4 wave 1", `commit_plan_s4w1.py` | lead | wave 1 documentation | — |

Decisions: DX-01…DX-134 plus the package rows. Gaps: BR-00…BR-58 (BR-55/56 closed in code).

## ANX-04 S4 wave 2 · added 2026-10-23 · screen 02 Path A, screen 03 Refine

| File | Package | What it is | Checks run |
|---|---|---|---|
| `patches/s4w2-over-a8494f10.patch` | Opus 5.5 (S4-A1 + F-05a + F-06, S4-A2 + F-05b, lead DX-138) | 29 frontend files over `a8494f10`, +7 844 −127; sha256-16 `488f3a556182f245` | scope guard 29 rows PASS; 333 tests |
| frontend `screens/{SourceEditor, DiffView, WritePathA, RefineCandidate}.tsx`, `state/{drafts, refine}.ts`, `api/{draftsClient, authoringClient}.ts`, `chart/fit.ts`, shared edits | S4-A1, S4-A2 | screens 02 Path A and 03 Refine | PV8 rounds 1–3 |
| `phase-reports/ANX-04.md` wave 2, `ANX-00_DECISIONS.md` DX-135…DX-138, `INTEGRATION_GAPS.md` BR-59…BR-62, `F7_TODO.md` F7-13…F7-22, `COMMIT_PLAN.md` "S4 wave 2", `commit_plan_s4w2.py` | lead | wave 2 documentation | — |

Decisions: DX-01…DX-138 plus the package rows. Gaps: BR-00…BR-62.


## ANX-05 S5 · added 2026-10-23 · experiments, plans, approval, synchronous dispatch, reconcile, screen 04 Verify

| File | Author | Content | Check |
|---|---|---|---|
| `patches/s5-over-39d139b6.patch` | Opus 5.5 (S5-B1, S5-B2, S5-D1, S5-A1 + A1-F2, lead DX-159…165) | 71 files over `39d139b6`, +18 640 −92; sha256-16 `10c56f83e77a4af5` | scope guard 71 rows PASS |
| control-api `experiments/**`, `experiments/dispatch/**`, migration 151, additive shared files | S5-B1, S5-B2 | experiments/plans/approval, synchronous dispatch, classifier, reconcile, command read | server DB lane 452 passed, 0 skipped |
| `test/ai-native-*` fault matrix and crash windows | S5-D1 | F1–F14, W1–W5 on two pools | server DB lane |
| frontend `screens/VerifyProbe.tsx`, `state/verify.ts`, `api/experimentsClient.ts`, 02/03 entries | S5-A1 | screen 04 Verify | 355 passed; PV9 rounds 1–2 |
| `phase-reports/ANX-05.md`, `ANX-00_DECISIONS.md` DX-139…DX-165, `INTEGRATION_GAPS.md` BR-63…BR-71, `F8_TODO.md`, `COMMIT_PLAN.md` "S5", `commit_plan_s5.py` | lead | S5 documentation | — |

## ANX-06 S6 · added 2026-10-23 · mini batch: compiler, exact reuse, pacing, Run the rest, controls, screen 04 batch

| File | Author | Content | Check |
|---|---|---|---|
| `patches/s6-over-01da24d0.patch` | Opus 5.5 (S6-B1, S6-B2 + B2-F1, S6-A1, lead DX-191…198) | 76 files over `01da24d0`, +19 727 −387; sha256-16 `e8013442d998ba78` | scope guard 76 rows PASS |
| control-api `experiments/**` (batch compiler, logic, read), migration 152, additive shared files | S6-B1 | batch contract, compile, reuse, steer, remaining plan, batch approval, selection | server DB lane 519 passed |
| control-api `experiments/dispatch/**` (pacing, gates, dispatch-remaining, controls, revoke, run-cancel) | S6-B2 | one node per request, pacing, controls, revoke, cancel | VS-C fault matrix PASS |
| frontend `state/verifyBatch.ts`, `screens/VerifyBatch.tsx`, batch mode in `screens/VerifyProbe.tsx` | S6-A1 | screen 04 batch | 372 passed; PV10 round 1 |
| `phase-reports/ANX-06.md`, `ANX-00_DECISIONS.md` DX-166…DX-198, `INTEGRATION_GAPS.md` BR-72…BR-80, `F9_TODO.md`, `COMMIT_PLAN.md` "S6", `commit_plan_s6.py` | lead | S6 documentation | — |

## ANX-07 S7 · added 2026-10-23 · readout / lineage: reviews, decisions, lineage, packs, compaction, capsules, screens 05 / 06

| File | Author | Content | Check |
|---|---|---|---|
| `patches/s7-over-80107131.patch` | Opus 5.5 (S7-B1, S7-B2 + B2-F1, S7-A2, S7-A1 + A-F1, lead DX-226…232) | 112 files over `80107131`, +23 969 −250; sha256-16 `8e8feee65793fe07` | scope guard 112 rows PASS |
| control-api `memory/**`, widened `profile/**` / `drafts/**`, migration 153 | S7-B1 | readout, reviews, decisions, retraction, lineage, child context | server DB lane 598 passed |
| control-api `context/**`, `capsules/**`, migration 154, gateway hunks | S7-B2 | packs, subsets, compaction, cache hints, capsules | policy matrix pinned unchanged |
| frontend S7 mode in `screens/ReadResults.tsx`, `state/readout.ts` | S7-A2 | screen 05 readout / review / lesson / decision card | 420 passed; PV11 |
| frontend `screens/NextVersion.tsx`, `screens/LineageDock.tsx`, `state/nextVersion.ts`, `routes.ts` | S7-A1 | screen 06 Next version | PV11 rounds 1–2 |
| `phase-reports/ANX-07.md`, `ANX-00_DECISIONS.md` DX-199…DX-232, `INTEGRATION_GAPS.md` BR-81…BR-94, `F10_TODO.md`, `COMMIT_PLAN.md` "S7", `commit_plan_s7.py` | lead | S7 documentation | — |

## ANX-08 S8 · added 2026-10-23 · provider consumer: boundary, consent, materializer, usage v2, benchmark, provider UI

| File | Author | Content | Check |
|---|---|---|---|
| `patches/s8-over-a5f1fe97.patch` | Opus 5.5 (S8-B1 + B1-F1, S8-B2, S8-D1 + D1-F1, S8-A1 + A-F1, lead DX-257…263) | 119 files over `a5f1fe97`, +24 933 −94; sha256-16 `a7d6da89f1a4a9a0` | scope guard 119 rows PASS |
| control-api `provider/**`, migration 155, gateway / session hunks | S8-B1 | validating boundary, capability, binding, egress, consent, conformance | server DB lane 779 passed |
| control-api `provider/materialize/**` | S8-B2 | context materializer, zod → JSON Schema | 34 / 34 tools |
| control-api `usage/**`, migration 156, `ai-native/benchmark/*` | S8-D1 | usage facts v2, pricing port, metrics, actor usage, benchmark | fixture lane 19 / 19 |
| frontend `state/provider.ts`, `shell/ProviderPanel.tsx`, Context hunks | S8-A1 | provider row, switch, consent card, Details drawer | 449 passed; PV12 rounds 1–2 |
| `phase-reports/ANX-08.md`, `ANX-00_DECISIONS.md` DX-233…DX-263, `INTEGRATION_GAPS.md` BR-95…BR-106, `F11_TODO.md`, `COST_AND_RAG_BENCHMARK.md`, `tools/gen_cost_benchmark.py`, `COMMIT_PLAN.md` "S8", `commit_plan_s8.py` | lead, S8-D1 | S8 documentation | — |

## ANX-09 S9 · added 2026-10-24 · acceptance: load, regression, flag-off / upgrade, browser lane, F12 fixes, hand-off

| File | Author | Content | Check |
|---|---|---|---|
| `patches/s9-over-7fa9910b.patch` | Opus 5.5 (S9-L1, S9-Q2, S9-A1, S9-F12-B, S9-F12-A, S9-D1, lead DX-285…290) | 75 files over `7fa9910b`, +10488 −104; sha256-16 `156a1f3a9093079f` | scope guard 75 rows PASS |
| control-api `test/ai-native-load.*` | S9-L1 | in-process load harness, profiles, 9 invariants | Mac 24 runs PASS · fixture; test-DB load 8 of 8 on the server (S12-P15, DX-376…378) |
| control-api `test/ai-native-{flag-off,upgrade}*` | S9-Q2 | flag-off / rollback, migration fresh + 154 → 156 | server test DB 19 passed |
| frontend `e2e/ai-native/**`, `__tests__/unknownEnum.test.tsx` | S9-A1 (+ lead DX-286) | Playwright lane, system Chrome over a pipe | strict 71 / 71 |
| control-api `context/reader-ref-access.ts`, `gateway/turn-worker.ts`, profile / contract / error hunks | S9-F12-B | BR-29, BR-32, F5-36, BR-58, F12-L1-01 | server DB lane 848 passed |
| frontend `FE/**` hunks, `state/disabledReason.ts` | S9-F12-A (+ lead DX-287) | 05 hook order, disabled reasons, scroll regions, unknown enums, one Retry, wraps, 502 | server FE 504 ×2; PV13 rounds 1–2 |
| `phase-reports/ANX-09.md`, `ACCEPTANCE_MATRIX.md`, `acceptance/**`, `ACCEPTANCE_AND_RUNBOOK.md`, `COMPATIBILITY_MATRIX.md`, `evidence/**`, `tools/gen_acceptance_matrix.py`, `tools/gen_open_items.py`, `tools/lane_receipts.py`, `ANX-00_DECISIONS.md` DX-264…DX-290, `INTEGRATION_GAPS.md` BR-107…BR-112 + amendments, `F13_TODO.md`, F5 / F6 / F11 amendments, `COMMIT_PLAN.md` "S9", `commit_plan_s9.py` | lead, S9-D1 | S9 documentation and hand-off | generators `--check` 0 |

## S10 closeout · added 2026-10-24 · thanhvuong-owned items after plan v2 (live state, cancel, memory / exposure / profile, worker / samples / reads, frontend)

| File | Author | Content | Check |
|---|---|---|---|
| `patches/s10-over-aa9a9939.patch` | Opus 5.5 (S10-B1, S10-B2, S10-C1, S10-A1, S10-D1, lead DX-298) | S10 delta over `aa9a9939`; sha256-16 `124115081622bc79` | scope guard 156 rows PASS (Mac) |
| control-api `analysis/analysis.events.ts`, `experiments/{experiments.events,view-selection.service,view-selection.controller}.ts`, live-state hunks, migration 157 | S10-B1 | BR-40, BR-68, BR-43, F6-12, F6-14, F9-03, F10-03, BR-78; F8-02…F8-05 pinned | Mac 793 passed (package); server AI Native DB lane 934 passed on the merged tree |
| control-api `profile/**`, `memory/**`, `context/**` hunks, migration 158, `BR-85_BRANCH_PROPOSAL.md` | S10-B2 | BR-30, BR-31, BR-33, BR-84, F10-04, F5-02; BR-85 proposal | Mac 789 passed (package); server AI Native DB lane 934 passed on the merged tree |
| control-api `gateway/read-tools-3*.ts`, `gateway/read-gate.ts`, `context/readers/run-progress.ts`, worker, contracts samples | S10-C1 | BR-42, F9-01, F7-12, BR-26, BR-27, BR-94 | Mac 802 passed (package); workers 94 / 56 OK |
| frontend `FE/state/{live,profileWrites}.ts`, `FE/**` hunks, `e2e/ai-native/{sc-s10.ts,vs-s10.spec.ts}` | S10-A1 | events, cancel, proposals / core, new fields, F13-01…F13-03 and FE follow-ups | FE 546 passed; strict lane 79 / 79 |
| `packages/contracts/tooling/snapshot.py`, `SCOPE_MANIFEST.yaml`, R2 ledger | lead (DX-298) | snapshot 516 → 631; `route_count` 329 → 334 | contracts 1 147 |
| `phase-reports/S10_CLOSEOUT.md`, `INTEGRATION_GAPS.md` BR-113…BR-116 + S10 amendments, `F5…F13_TODO.md` S10 amendments, `F14_TODO.md`, `ANX-00_DECISIONS.md` DX-291…DX-298, `RAG_COVERAGE_REPORT.md`, `COST_AND_RAG_BENCHMARK.md`, `tools/gen_coverage_report.py`, `COMMIT_PLAN.md` "S10", ANX-09 §7 | S10-D1 | S10 documentation | generators `--check` 0 |

## S11 · added 2026-10-25 · addendum V1.1-A1: complete everything except the provider (CL-01…CL-08, waves 1–5)

| File | Author | Content | Check |
|---|---|---|---|
| `HANDOFF_TO_BOBBY_PRE_PROVIDER.md` | S11-D1, lead, S11-D3 | single hand-off entry point (A: §12), status per A: §7.4 | — |
| `phase-reports/S11_CLOSEOUT.md`, `phase-reports/S11_CL01_BASELINE.md`, `phase-reports/S11_REMAP.md` | lead, S11-D1, S11-D3 | per-wave packages, lanes, migrations 159–164, 166, 167, 169, 170, defects, breaches, NOT_RUN rows | server lanes per wave |
| `phase-reports/S11_ACCEPTANCE_CA.md`, `phase-reports/S11_CA23_REGRESSION_PLAN.md`, `phase-reports/S11_CA23_RESULT.md`, `evidence/lanes/s11-ca23/`, `evidence/lanes/s11-final/`, `evidence/browser/s11-final/` | S11-Q1, lead | CA-01…CA-24 register, CA-23 same-environment regression, lane and browser receipts | `S11_CLOSEOUT.md` §3 |
| `F15_TODO.md`, `INTEGRATION_GAPS.md` / `F5…F14_TODO.md` S11 amendments, `ANX-00_DECISIONS.md` DX-299…, DX-S11-<pkg>-n | S11 packages, lead | follow-ups, gap amendments, decisions with rollback | `tools/gen_open_items.py --check` |
| `UPSTREAM_PROPOSALS.md`, `PROVIDER_INTEGRATION_KIT.md`, `PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md`, `tools/validate_bridge_fixtures.py` | S11-C2, C4, A1, K3 | protected-producer proposals, provider kit, bridge contract candidate (PROPOSED) | validator 25 fixtures PASS |
| `QUANTBT_RAG_DATA_COVERAGE.md`, `quantbt_rag_field_manifest.json`, `RAG_COVERAGE_REPORT.md`, `CONTEXT_AND_CACHE_POLICY.md`, `DEV_CELL_MANIFEST.md`, `JOURNEYS_REPORT.md`, `OPS_METRICS_BR108.md`, `BACKUP_RESTORE_DRILL_BR110.md` | S11-C1, C3, E1, K1, K2 | RAG coverage, context / cache policy, dev cell, journeys, ops metrics, backup drill | `tools/gen_coverage_report.py --check` |
| `commit_plan_s11w1.py` … `commit_plan_s11w5.py`, `commit_plan_s11w4b.py`, `commit_plan_s11w5b.py`, `COMMIT_PLAN.md` "S11" | lead | explicit-path commit plans and the S11 SHA table | run on the server |

## S12 · added 2026-10-28 · V1.1-A2 real E2E qualification (P1…P9, gates QE-0…QE-5)

| File | What it holds |
|---|---|
| `phase-reports/S12_PLAN_AND_P1.md` | the nine packages and the P1 (QE-0) result |
| `REAL_E2E_BASELINE_RECEIPT.md` | full branch / base / head / build / upstream / cell / scope at the start of the qualification |
| `QUANTBT_E2E_READINESS.md` | QR-CODE / QR-CONTRACT for the 14 A2 §4.2 groups and the current blocker register (A2 §5.1 categories, requests R1–R7) |
| `FEATURE_ACTIVATION_MATRIX.md` | flags, dependencies, effective capability, actors, proposed cell values |
| `FEATURE_ACTION_TEST_MATRIX.json`, `FEATURE_ACTION_TEST_MATRIX_NOTES.md` | 234 capability rows (A2 §7.2; 236 after S12 P2B added QF-GW-41 and QF-BE-12) and the MISSING / NO_OP / UNMAPPED lists, QE-T001…T108 mapping |
| `phase-reports/S12_P2_P4.md` | P2A / P2B / P3 / P4A / P4B merge, the post-merge integration fixes, lanes, open items (QE-3 code half) |
| `phase-reports/s12-asbuilt/` | as-built notes S12_P2A / P2B / P3 / P4A / P4B and the P2A / P2B contract deltas |
| `AGENT_ACTION_QUALIFICATION.md` | the P3 test adapter's scenarios against the 14 A2 §12.2 groups (CODE / CONTRACT lane only) |
| `cell/` | the self-hosted dev cell (DX-319, DX-328): `cell.sh`, compose overlay, control-api + python Containerfile, identities, seed, Delta probe, runbook |
| `apps/portal/frontend/e2e/ai-native/real/` | the real browser lane (`*.real-spec.ts`, `playwright.real.config.ts`): no `route.fulfill`, receipts bound to the cell identity |
| `phase-reports/S12_P5_P6.md` | the cell (QE-1) and the thin slice QE-J01 / J03 / J04 (QE-2), defects fixed (DX-330), open items |
| `phase-reports/S12_P7_P8.md` | QE-J02 / J05–J12 on the cell (QE-3 / QE-4), clear-flow walk-through, fault matrix, BR-110 drill, defects fixed (DX-331…DX-336), findings F10–F12 and their requests; §9 the P9 end-to-end recheck (DX-337) and §10 the second recheck (DX-338, registers re-graded, receipts rerun on `8d3a4586`) |
| `phase-reports/S12_P10.md` | P10 (DX-339…348): receipt evidence, review retry hook, Cancel run, F10 cause, runtime off switch (F12), batch composer, assessment UI, chart pan / zoom / timeframe; receipts rerun on 45b95065; registers re-graded |
| `phase-reports/S12_P11.md` | P11 (DX-349…358): the W1–W5 real-lane wave (14 spec files), the defects it found, the separate analysis worker and its sandbox probe, trace redaction / leak scan / runbook check, the §11.4 checklist map; receipts on d1113d4a; registers re-graded |
| `phase-reports/S12_P12.md` | P12 (DX-359…363): six real spec files (worker limits, concurrent manual job, retrieval of prior evidence, long source and pacing, runner restart, question expiry), migration 181 (staged artifacts READY), three FE fixes, `cell.sh ttl`; receipts on 5efe9df5; registers re-graded |
| `phase-reports/S12_P13.md` | P13 (DX-364…370): eleven real spec files (effective flags per actor, analysis cancel, worker stop / kill, ops metrics, 02 dock, provider OFF, p13a / p13b / p13c rows), the hard wall kill probe, BR-110 step 4.4, retention / ACL / readiness checks, three FE fixes, `cell.sh adapter off`; receipts on a4d0f0fc; registers re-graded |
| `phase-reports/S12_P14.md` | P14 (DX-371…374): worker result admission, owner-only artifact directories, checkpoint records re-read, `read_history` scenario; six real spec files (worker result, finalize crash, history paging, checkpoint records, manual OFF / ON smoke) and J05 review recovery; New Run registry paging found (Research FE, request C3); closing run on fresh volumes of 9e9b66fc; registers re-graded |
| `phase-reports/S12_P15.md` | P15 (DX-375…381): the race of two approvals of one actor fixed (F28, found by the first run of the DB load lane), load envelope approved under delegation with SLOs fixed before the runs, `read_lanes` scenario, eight real spec files (gateway lanes, report read-only, dispatch 5xx, field manifest, additive fields, load, quality / cost, dataset metadata), closing run on fresh volumes of `f73fdb09` |
| `phase-reports/S12_P16.md` | P16 (DX-382…384): the causal cutoff reaches a real task (F29 fixed, QE-T067 PASS), a session with an UNKNOWN task reads PARTIAL (QE-T071 PASS), J09 meets its Pass line, closing run on `3c47b140` |
| `phase-reports/S12_P17.md` | P17 + P18 (DX-385…387): a DRAFT ref is judged (F19 closed), gateway tools, the entries of 00, the read routes and the task controls on the cell, matrix 104 / 236 real PASS, closing run on `267c4869` |
| `phase-reports/S12_P19.md` | P19 (DX-388…391): attachments judged, the alpha half of F20 closed, defects on 01–06, the rest of the matrix graded independently, 167 / 236 real PASS, closing run on `86450f04` |
| `phase-reports/S12_P20.md` | P20 (DX-392…395): the 34 rows left that the cell can reach, defects on 00–06 and the gateway, F36…F43, 190 / 236 real PASS, closing run on `5737e240` |
| `phase-reports/S12_P22.md` | P22 (DX-396…403): what the short rows lacked, F44…F48, 194 / 236 real PASS, 8 decided, closing run on `b21dcbaa` |
| `phase-reports/S12_P23.md` | P23/P24 (DX-404…409): the kit gaps of QF-GW-38 on the cell, F45, F46, F49, 194 / 236 real PASS, closing run on `85f2ef50` |
| `phase-reports/S12_P25.md` | P25/P27 (DX-410…413): the last gaps of QF-GW-38 on the cell, F52, 194 / 236 real PASS, closing run on `d589c47b` |
| `phase-reports/S12_P28.md` | P28 (DX-415…418): AI Native Loop as its own sidebar entry, the links to QuantBT, the requests that close them, 195 / 236 real PASS, closing run on `42a02433` |
| `phase-reports/S12_P29.md` | P29 (DX-419…426): links from Research into AI Native, Send after a receipt, the last wording, 197 / 236 real PASS, closing run on `f4f7414c` |
| `phase-reports/S12_P30.md` | P30 (DX-427…438): agent readers as the session owner, budget defaults applied, walk-through, cell measures, the snapshot read under a burst, 198 / 236 real PASS, closing run on `a203d826` |
| `phase-reports/S12_A3.md` | A3 final closeout (DX-443…480): waves FC-01, A3-A…I, W2A…E, W3A…C, W3E; four closings on fresh volumes (last 74e99572: 197 / 202 first attempts), walk 00–06, burst 3/3, hand-off §0, independent audit §9 |
| `phase-reports/S12_P31.md` | P31 (DX-439…442): F73 re-read as a browser artefact (F75), F71 items, A 1.7, 198 / 236 real PASS, closing run on `6f305579` |
| `UPSTREAM_REQUESTS_A2_5_2.md` | the open upstream requests R1–R7, F12, F10a / F10b, C1–C6 in the A2 §5.2 form (QE-T107) |
| `REAL_BROWSER_E2E_REPORT.md` | running register of real-lane receipts (commit, images, sha256-16), the A2 Pass line per journey, findings F1–F12, fault matrix, walk-through |
