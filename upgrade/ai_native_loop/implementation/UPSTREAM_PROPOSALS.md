# AI Native Loop · upstream proposals (S11, consolidated by S11-C4)

Status: PROPOSAL. Nothing in this file changes a protected producer. Each
block follows A: §7.2 and lists: exact producer path · expected vs observed ·
minimal reproduction · minimum producer change · consumer already done ·
safe behaviour now, plus (S11-D3, A: §7.2) a `Request facts` line: full
head, contract version, affected action / test, receipt, implementation
owner and permission needed. Paths were checked on the S11 tree (wave 1
merged, 4fd147ee) and re-read at the wave-5 head; full head `322f13085b1aa6bb37368382c086c061f2966936`
(code `322f13085b1aa6bb37368382c086c061f2966936`), contracts snapshot
`packages/contracts/contracts-snapshot.json` (658 tracked files).
`RS/` = `apps/control-api/src/research/`, `AN/` = `apps/control-api/src/ai-native/`,
`FE/` = `apps/portal/frontend/src/features/ai-native/`. Owners: Bobby (Q,
Research / QuantBT producers; P, provider bridge). No block is codex-owned
after DX-299: AI Native backend contracts are thanhvuong's (T).

Sources: S11-C4 blocks (§1), consolidated wave-1 blocks: S11-B1 (§2), S11-B3
(§3), S11-B4 (§4), S11-B5 (§5); S11-A1 (§6) and S11-C2 (§7) appended at
CL-08; S11-K3 (§8) appended by S11-D3. S11-B2, K1, K2 (BR-21 text only), F2,
K4 had no new block. Blocks from §2–§7 are kept as their packages wrote them;
S11-D3 expanded the §5 one-liners to the full format and added the
`Request facts` lines.

## 1 · S11-C4 blocks

### BR-11 · authorized source read for the agent (G1)
- Path: `packages/contracts/schemas/research-alpha-import.v1.schema.json` `$defs/SourceResponse` (`source_file_ref`, `source_digest`, `analysis_digest`, `parse_ok`, `expires_at_utc_ms`, `mirror`, `schema_version`), `RS/alpha-import.service.ts` (source read needs a `PortalUser`).
- Expected vs observed: the agent path should read a registered version's source text server-side for one actor. Observed: no research operation returns source text; the source read is user-only.
- Reproduction: `python3 -c` over the schema: `SourceResponse` has no text key (checked 2026-10-25).
- Minimum producer change: a scope-only `sourceText(scope, alphaVersionId)` service entry (server-side only, never a browser route), bounded bytes, returning text + digest.
- Consumer done: worker-side static parse of workspace drafts (S4/S11-B1 contract read); browser gets AST and summaries only.
- Safe now: registered-version source is a typed absence on the agent path; the person opens the version in Research.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research-alpha-import.v1.schema.json` (snapshot) · affected action: agent source read on 02 / 03 (registered version) · test `ai-native-s11-b1.spec.ts` contract read · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-12 / BR-74 / F9-06 · shared manual + AI governor (AI side done in S11-C4)
- Path: `apps/control-api/migrations/1723680000039_research-durable-scheduler.sql:61` (`research.scheduler_fairness`), `RS/utility-verify-admission.service.ts`; no research read of slot occupancy, queue position or `WAITING_RESOURCE` (grep over `packages/contracts/openapi/research-*.json` = 0).
- Expected vs observed: one admission authority counting manual and AI heavy jobs, with a read of occupancy, queue position (ACL-filtered holder) and memory reservation. Observed: only the AI Native governor counts AI jobs; manual research jobs are invisible to it.
- Reproduction: `apps/control-api/test/ai-native-batch-faults.spec.ts` `it.todo` (shared part, `// S11-C4 (F9-06)`); the AI-side rows pass in `apps/control-api/test/ai-native-s11-c4-governor.spec.ts`.
- Minimum producer change: a scope-only `GET research/admission/occupancy` (counts, own queue position, memory reserved) and an admission hook that charges AI Native reservations to the same slots.
- Consumer done (S11-C4): AI-side fair share in `AN/analysis/governor.service.ts` (round robin by person over active + earlier waiting, least recently served tie-break, migration 166 index), backpressure at 8 waiting per person (503 `ANALYSIS_RESOURCE_UNAVAILABLE`, nothing queued), queue position from the AI governor only, UXB-T088…T092 AI side real tests.
- Safe now: the AI queue position names AI Native jobs only; research run pacing stays 1 active AI run per actor; manual jobs are unaffected.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research-*.openapi.json` (no occupancy read) · affected action: analysis admission / queue position (02, 04) · test `ai-native-s11-c4-governor.spec.ts`, `ai-native-batch-faults.spec.ts` `it.todo` · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-15 · journey resolver
- Path: `RS/journey.descriptor.v5.ts:11` (descriptor revision 5, `requires_alpha` since v4); no `navigation/resolve` in `RS/**` or `packages/contracts/openapi/research-*.json` (grep = 0).
- Expected vs observed: the mismatch half is closed upstream; a server resolver with `return_context` does not exist.
- Reproduction: `grep -rn "navigation/resolve" apps/control-api/src/research packages/contracts/openapi` → nothing.
- Minimum producer change: none required for V1. Optional: a server resolver only if Research wants one for its own screens.
- Consumer done: `navigation.resolve` is an allowlisted client-side action (`AN/gateway/policy.ts:791`, FE `routes.ts`), resolving to existing routes only.
- Safe now: unresolvable targets are disabled with a reason; no route is invented.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `RS/journey.descriptor.v5.ts` revision 5 · affected action: `navigation.resolve` (00–06) · test `s11A1.test.tsx` resolver · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-16 · OpenAPI drift on protected writes
- Path: `RS/report.controller.ts:52`, `RS/release-candidate.controller.ts:57`, `:76`, `RS/final-audit.controller.ts:35`, `RS/run-setup.controller.ts:54`.
- Expected vs observed: every protected write documented with the `x-portal-csrf` header. Observed on this tree: all five are documented with the header (`researchReportExportCreateV1`, `researchReleaseCandidateDraftPatchV1`, `researchReleaseCandidateLocalSealCreateV1`, `researchLinkedFinalAuditCreateV1`, `researchRunWindowSuggestionPostV1`).
- Reproduction: scan of `packages/contracts/openapi/research-*.json` (S11-C4, 2026-10-25): 5/5 declare the CSRF header.
- Minimum producer change: none; propose marking BR-16 CLOSED_UPSTREAM after Bobby confirms.
- Consumer done: the code header on every write; AI Native performs none of these writes.
- Safe now: unchanged.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `packages/contracts/openapi/research-*.json` (5 writes) · affected action: none (AI Native performs none of these writes) · test: the S11-C4 scan · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-17 · bar values for research datasets
- Path: `packages/contracts/openapi/research-dataset-index.openapi.json` `BarMetadata.bars` (integer count or null); `RS/dataset-index.controller.ts` (catalog-v2, symbols, bar-metadata).
- Expected vs observed: a bounded bar-values read; observed metadata and counts only.
- Reproduction: `market.resolve_context` with `source_kind DATASET` → 422 `MARKET_BINDING_NOT_RESOLVABLE` (`AN/analysis/market-context.service.ts:75`, `:81`).
- Minimum producer change: same as BR-39 below (one read serves both).
- Consumer done: VENUE / FIXTURE bars; DATASET bindings carry metadata.
- Safe now: no dataset bar is ever synthesised.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research-dataset-index.openapi.json` `BarMetadata` · affected action: `market.resolve_context` DATASET (02) · test `ai-native-analysis*.spec.ts` DATASET refusal · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-20 · scope-only research reads (no PortalUser)
- Path: `RS/progress.service.ts:362` `read(user, scope, runId)`; `RS/alpha-import.service.ts:240`, `:248` `list` / `listPage(user, …)`; `RS/foundation.service.ts:69` `atlas(user, query)`; `RS/evidence.service.ts:391` `hub(scope, runId, signal, user?)` (methodology `claims[]` only with a user); `RS/final-audit.service.ts:57` `read(user, scope, runId)`.
- Expected vs observed: scope-only variants like `requestedSpec(scope, runId)`; observed user-only signatures.
- Reproduction: `apps/control-api/test/ai-native-readers-1.spec.ts` "read_alpha … NOT_AVAILABLE_IN_PROCESS without fabricating a user (BR-20)".
- Minimum producer change: a scope-only method per read (preferred), or an approved server-side resolver from a member-checked actor id to the read's user facts.
- Consumer done: readers re-check membership and answer a typed absence; no PortalUser leaves a request.
- Safe now: `NOT_AVAILABLE_IN_PROCESS`, `complete=false`.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract research services (TypeScript signatures, no OpenAPI change) · affected action: `research.read_alpha`, progress / atlas / hub reads · test `ai-native-readers-1.spec.ts` BR-20 · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-21 · report read without repair
- Path: `RS/report.service.ts:382` `read(scope, runId)`; `:395` `claimMissingWfo` then materialise.
- Expected vs observed: a read that never claims or materialises; observed a bounded local repair on read (same side effect as the Portal GET, DX-77).
- Reproduction: `research.read_report` on a SUCCEEDED profile-bound WFO run with no stored report while `FEATURE_RESEARCH_CURRENT_SOURCE=true`.
- Minimum producer change: `readStored(scope, runId)` returning the stored report or its typed absence.
- Consumer done (S11-K2): `research.read_report` is refused typed `REPORT_READ_HAS_SIDE_EFFECT` at the gateway and in the executor wherever the REAL report reader is bound (`FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` not "true"), dropped from offered catalogs when the deployment names the REAL binding, and shown in the RAG coverage as `PROTECTED_PRODUCER`.
- Safe now: no agent read can trigger the local WFO report repair; the tool is offered only with the side-effect-free FIXTURE reader (dev); the person opens the report in Research. Lifted when `readStored(scope, runId)` exists (then the reader switches to it and the refusal entry is removed).
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research-report*.openapi.json` / `RS/report.service.ts` · affected action: `research.read_report` (refused where the REAL reader is bound) · test `ai-native-s11-k2.spec.ts` read_report ×4, `ai-native-readers-2.spec.ts` REAL rows · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-22 · WhatIfBasis zod export
- Path: `RS/whatif.service.ts:57` `interface WhatIfBasis` (TypeScript only); grep `WhatIfBasisSchema` over `RS/` = 0.
- Expected vs observed: an exported zod schema; observed an AI-side mirror (`AN/context/readers/freeze.ts`).
- Reproduction: `grep -rn WhatIfBasisSchema apps/control-api/src/research` → 0; fixture index entry `what-if-basis` (proof NONE) in `packages/contracts/ai-native/fixtures/consumer-fixtures.manifest.json`.
- Minimum producer change: export `WhatIfBasisSchema` (and a `research-what-if-basis.valid.json` fixture).
- Consumer done: mirror validation.
- Safe now: drift → `READ_UNAVAILABLE`; FIXTURE → `NOT_AVAILABLE_IN_FIXTURE`.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `RS/whatif.service.ts` (no zod export) · affected action: freeze / what-if reads (05) · test `ai-native-readers-*.spec.ts` freeze mirror · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-23 · Run Library content revision
- Path: `RS/run-library.service.ts:510` `as_of_utc_ms = page.asOfUtcMs` (transaction clock); `researchRunLibraryListV1` has no revision or ETag.
- Expected vs observed: a content revision or weak ETag per page; observed a clock that changes on every read.
- Reproduction: two reads of an unchanged library give different `as_of_utc_ms`.
- Minimum producer change: `revision` (or ETag) on the list response.
- Consumer done: AI-side fingerprint of the first page (DX-S2-B2-4).
- Safe now: rebuild at most once a minute; `LEXICAL_INDEX_STALE complete=false` in between.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `researchRunLibraryListV1` (no revision / ETag) · affected action: lexical index rebuild · test `ai-native-rag*.spec.ts` lexical · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-25 / F5-04, BR-69 / F8-07, BR-77 · canonical producer fixtures still missing
- Path: `packages/contracts/fixtures/research-*.valid.json` (producer-owned).
- Expected vs observed: one validating fixture per FIXTURE read. Observed after the S11-C4 scan: AVAILABLE and now served (sha256-pinned, verbatim, `FIXTURE`): window analytics (`research-window-execution.holdout.synthetic.valid.json`), window observations (`research-window-execution.active-levels.synthetic.valid.json`), release-candidate pack of its own run only (`research-release-candidate.consumer.fixtures.json#/pack`, run `run-p21-audit`). NOT_PUBLISHED (scan-proven): historical search, historical freeze, what-if basis, evidence series, window native execution rows, window compare, progress console, run sparkline, run library page, run requested spec, historical split, current-source evidence, admitting preflight (BR-69), run-create response (BR-69), full progress read (BR-69), COMPLETED progress with SEALED evidence (BR-77), cancel answer (BR-77).
- Reproduction: `apps/control-api/test/ai-native-s11-c4.spec.ts` describe "F5-04 / BR-25 / BR-69 / BR-77 consumer fixtures with provenance"; index `packages/contracts/ai-native/fixtures/consumer-fixtures.manifest.json`.
- Minimum producer change: publish the NOT_PUBLISHED fixtures with the contracts (each accepted by its zod / OpenAPI component); a digest-sealed RC pack fixture per FIXTURE run id if Research wants other runs served.
- Consumer done: index with provenance (source, sha256, contract component, date, `FIXTURE`), readers serve exactly the AVAILABLE entries, live comparison test (runs when `AI_NATIVE_LIVE_CELL_URL` is set, else NOT_RUN).
- Safe now: `NOT_AVAILABLE_IN_FIXTURE`; the FIXTURE runtime ends `FAILED_BEFORE_ADMISSION`; FIXTURE reuse `NOT_VERIFIED_FIXTURE`; cancel disabled.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `packages/contracts/fixtures/research-*.valid.json` · affected action: FIXTURE readers (05, 06) · test `ai-native-s11-c4.spec.ts` consumer fixtures · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-34 (Q half) · run-bound Evidence Hub deep link
- Path: Research Evidence route (`/research/quantbt/runs/{run}/evidence`) takes no lane, revision or cursor.
- Expected vs observed: a link that lands on the run, lane and revision the AI read; observed the run's Evidence route only.
- Reproduction: `FE/__tests__/readResults.test.tsx` "opens the Evidence Hub and replay through the allowlisted resolver, header and card alike".
- Minimum producer change: optional query `lane` and `revision` on the Evidence route (VD-F05-1).
- Consumer done (S11-C4, T half): the snapshot evidence axis derives from persisted receipts (`selected.run_ref / lane / revision`, `axes.evidence_detail`), `lane` on the context patch.
- Safe now: the CTA opens the run's Evidence route; the revision is shown beside it.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract Research Evidence route (no lane / revision query) · affected action: 05 Open Evidence Hub · test `readResults.test.tsx` resolver · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-39 / F6-07 · bounded dataset bars read
- Path: `AN/analysis/market-context.service.ts:9-12` (metadata only), `:75`, `:81` (agent path refused); `AN/ai-native.module.ts` `AI_NATIVE_DATASET_METADATA → ResearchDatasetIndexClient`.
- Expected vs observed: bounded bars for symbol, timeframe and range; observed metadata only, and only with a PortalUser.
- Reproduction: `market.resolve_context` with `source_kind DATASET` → 422 `MARKET_BINDING_NOT_RESOLVABLE`.
- Minimum producer change: a scope-only bounded bars read (≤ the analysis bar cap), or a worker-side dataset reader the job can name.
- Consumer done: DATASET binding metadata on user routes; VENUE / FIXTURE bars.
- Safe now: DATASET analysis is refused with a typed reason.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research-dataset-index.openapi.json` · affected action: DATASET analysis (02) · test DATASET refusal (422) · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-50 / F7-01 · stdlib-only public loader
- Path: `apps/portal/backend/src/portal_api/workers/research_child.py:998` `_load_imported_entrypoint` (imports the `portal_api.services` package `__init__`: pydantic v2 + jsonschema).
- Expected vs observed: a dependency-free loader module the preview sandbox can call; observed the loader lives behind the services package import.
- Reproduction: phase report ANX-04; previews of single-function sources answer `PREVIEW_LOADER_UNAVAILABLE` without `AI_NATIVE_PREVIEW_PYTHON`.
- Minimum producer change: move the loader and its bounds into a stdlib-only module re-exported by `research_child.py`.
- Consumer done: DEFINITION_FILE previews; runtime named by `AI_NATIVE_PREVIEW_PYTHON` (DX-120).
- Safe now: `PREVIEW_LOADER_UNAVAILABLE` typed.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research_child.py` loader (Python, no contract file) · affected action: 03 preview of single-function sources · test preview worker `PREVIEW_LOADER_UNAVAILABLE` · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-51 · helper binding (see also §2)
- Path: `apps/portal/backend/src/portal_api/workers/research_child.py:998` returns only the entrypoint.
- Expected vs observed: call a bound helper with declared arguments / slice (G:1105 Study from alpha); observed entrypoint only.
- Reproduction: helper layers answer `NOT_COMPUTED BINDING_HELPER_NOT_SUPPORTED`.
- Minimum producer change: a bound-helper call in the loader (declared name, arguments, bar slice), stdlib only.
- Consumer done: helper layers drawn as typed absence.
- Safe now: `BINDING_HELPER_NOT_SUPPORTED`.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research_child.py` loader · affected action: helper layers (02 chart) · test `BINDING_HELPER_NOT_SUPPORTED` rows · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-52 · agent Check / Register (see also §2)
- Path: `RS/alpha-import.service.ts:63` `parse(user, …)`, `:109` `gates(user, …)`, `:151`, `:214`, `:241`, `:249` (all take a PortalUser).
- Expected vs observed: scope-only parse / gates and scope-only reads of the digest claim and version list; observed user-only entries.
- Reproduction: gateway read prerequisites `performed_by USER` (S11-B1).
- Minimum producer change: scope-only service entries with the same audit.
- Consumer done: the agent offers the action; the person performs it.
- Safe now: Check candidate and Register stay user actions.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `RS/alpha-import.service.ts` (user-only entries) · affected action: agent Check / Register (03, 06) · test `ai-native-s11-b1.spec.ts` prerequisites · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-57 / F7-06 · registered version analysis digest
- Path: `RS/alpha-import.service.ts` (digest claim read is user-only).
- Expected vs observed: a scope-only read of a registered version's analysis digest; observed none.
- Reproduction: authoring shows the short Q-08 form always (DX-S4-B2-3).
- Minimum producer change: scope-only `analysisDigest(scope, alphaVersionId)`.
- Consumer done: digest equality is checked where the AI side holds both digests.
- Safe now: `registry already contains these bytes` (short form).
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `RS/alpha-import.service.ts` · affected action: 03 Register short form · test authoring Q-08 rows · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-81 · evidence-ready signal
- Path: `RS/progress.service.ts:495` (`sealed` computed inside the user read); no scope-only event or read.
- Expected vs observed: a scope-only evidence-ready read or event so a review can start without a held PortalUser; observed none.
- Reproduction: reviews start only from the person's request (S7).
- Minimum producer change: a scope-only `evidenceReadiness(scope, runId)` or an outbox event on SEALED.
- Consumer done (S11-C4): the snapshot evidence axis reflects the newest persisted read of the selected run and lane.
- Safe now: reviews only on the person's request once a session read reports AVAILABLE.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `RS/progress.service.ts` · affected action: review start (05) · test `ai-native-reviews.spec.ts` · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-87 · Hub read of a stated revision
- Path: `RS/evidence.service.ts:391` `hub(scope, runId, …)` reads the current row only.
- Expected vs observed: a read of a named evidence revision (or revision history); observed current only.
- Reproduction: S7 finding check of a moved revision → `FINDING_REVISION_STALE`.
- Minimum producer change: optional `revision` argument answering the sealed revision or a typed `REVISION_NOT_RETAINED`.
- Consumer done: stale detection by revision.
- Safe now: `FINDING_REVISION_STALE`.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `RS/evidence.service.ts` hub read · affected action: finding check (05) · test `FINDING_REVISION_STALE` rows · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### BR-113 · progress console / window compare schemas (closed consumer-side)
- Path: `RS/progress.service.ts` `ResearchProgressConsoleResponse` (TypeScript only); window compare built inline in `RS/window-execution.service.ts`.
- Observed: the public contracts publish both (`research-progress.openapi.json` ConsolePage / ConsoleLine, `research-window-execution.openapi.json` WindowCompare).
- Consumer done (S11-C4): `AN/context/readers/public-shapes.ts` strict schemas agreeing key for key with the OpenAPI components (`ai-native-s11-c4.spec.ts` "BR-113"); a body that breaks the contract is a typed absence.
- Minimum producer change (optional): export the zod schemas; the readers switch and `public-shapes.ts` is deleted.
- Safe now: closed for V1.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research-progress.openapi.json`, `research-window-execution.openapi.json` · affected action: progress console / window compare reads · test `ai-native-s11-c4.spec.ts` BR-113 (closed consumer-side) · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

### F5-18 / F5-19 · units the producers do not publish
- Path: `packages/contracts/openapi/research-evidence.openapi.json` `EvidenceHub.core.native_execution` (`position_unit` CONTRACT_QUANTITY, `target_notional` "2000", `clock`, `execution_route`) — optional block, no currency for the target notional; `research-current-source.openapi.json` `Evidence.passport.max_drawdown_fraction` and `summary_analytics_v2.metrics.*` (no `unit`).
- Expected vs observed: each value with a published unit; observed the target notional's currency and every current-source unit missing.
- Reproduction: `FE/__tests__/s11C4ReadInputs.test.ts` "F5-18" / "F5-19".
- Minimum producer change: `target_notional_currency` on `native_execution`; `unit` beside each passport / v2 analytics value (FRACTION / RATIO / COUNT / DAYS as the Hub `Metric.unit` enum).
- Consumer done (S11-C4): notional unit and fill timing shown verbatim from `core.native_execution` when published; current-source values shown with `unit not published` and not citable (no invented FRACTION).
- Safe now: absent block → `not measured · inferred` naming the missing field.
- Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research-evidence.openapi.json`, `research-current-source.openapi.json` · affected action: 05 units · test `s11C4ReadInputs.test.ts` F5-18 / F5-19 · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.

## 2 · S11-B1 blocks

- **BR-62 (F7-18) analyser span**
  - Path: `apps/portal/backend/src/portal_api/services/research_alpha_analyzer.py` (gate rows) and `RS/alpha-import.contract.ts` `ResearchAlphaImportGateRow`.
  - Expected vs observed: a FAIL gate row should carry a structured span. Observed: the line appears only inside `message` (e.g. "restricted loader: Import is not allowed (line 3)").
  - Reproduction: a FAIL at gate 2 → `upstream_gates.gates[1]` has no line field.
  - Minimum change: an optional `span: {start_line, end_line} | null` on the gate row, from the AST node's `lineno` / `end_lineno`, passed through unchanged by `alpha-import.service.ts`.
  - Consumer done / safe now: AI-side spans labelled `AI_NATIVE_PARSE`; the upstream message shown verbatim.
  - Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `RS/alpha-import.contract.ts` `ResearchAlphaImportGateRow` · affected action: 03 Problems lines · test `s11B1.test.tsx` spans · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.
- **BR-52 (F7-03) agent Check / Register** — merged into §1 BR-52.
- **BR-51 (F7-02) helper binding** — merged into §1 BR-51.

## 3 · S11-B3 blocks (nothing applied; safe behaviour now in each)

- **P1 BR-36 compose** (`compose.yaml` / `deploy/compose.production.yaml`): add service `ai-native-worker` (image P2, user 65534, `network_mode: none`, `read_only: true`, `pids_limit: 64`, `mem_limit: 1g`, volume `${AI_NATIVE_ARTIFACT_ROOT}` rw shared with control-api, command `python3 -I -B transport_worker.py --root /artifacts`); control-api gets the same volume and `AI_NATIVE_ARTIFACT_ROOT=/artifacts`. Now: no worker heartbeat → transport unavailable → 503 typed. Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · affected action: analysis / preview start with `FILE_STAGING` · test `ai-native-s11-b3.spec.ts` BR-36 · implementation owner: Bobby (deploy / producer), consumer done by thanhvuong · permission needed: approval to edit deploy files or a protected producer.
- **P2 BR-47 image** (`deploy/images/ai-native-worker.Dockerfile`, new): `python:3.12-slim`, `COPY apps/portal/backend/src/portal_api/ai_native /worker`, `RUN python3 -I -B /worker/package_check.py`, `USER 65534`, no pip install. Now: none built. Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · affected action: worker deployment · test `package_check.py` in `runtime_worker/` · implementation owner: Bobby (deploy / producer), consumer done by thanhvuong · permission needed: approval to edit deploy files or a protected producer.
- **P3 BR-38 / BR-46 container profile**: seccomp default, `cap_drop: [ALL]`, `no-new-privileges`, cgroup memory / pids, run `runtime_worker` negative tests inside the image as the acceptance. Now: NOT_PROVEN, enforcement keys report host truth. Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · affected action: worker / preview isolation · test `runtime_worker/test_ai_native_runtime_sandbox.py` · implementation owner: Bobby (deploy / producer), consumer done by thanhvuong · permission needed: approval to edit deploy files or a protected producer.
- **P4 BR-54** (`deploy/images/control-api.Dockerfile`): `COPY packages/contracts/ai-native/templates …` next to the contracts copy. Now: TEMPLATE origin 503, override `AI_NATIVE_DRAFT_TEMPLATE_DIR`. Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · affected action: 02 TEMPLATE origin · test drafts template rows · implementation owner: Bobby (deploy / producer), consumer done by thanhvuong · permission needed: approval to edit deploy files or a protected producer.
- **P5 BR-37 worker → control-api ingress**: not needed for the file transport (results ingested in-process from the shared root); keep only for a remote worker without the shared volume (flag-gated, signed principal, ≤ 1 000 000 bytes, loopback). Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · affected action: remote worker only · test none needed for the file transport · implementation owner: Bobby (deploy / producer), consumer done by thanhvuong · permission needed: approval to edit deploy files or a protected producer.
- **P6 BR-80 / BR-89 producer**: a scope-only native run status read or status-change event from QuantBT so the projection is fed without a user read and EXECUTION can read OK. Now: projection only from reads; EXECUTION NOT_EVALUATED typed. Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · affected action: 04 run-status row, EXECUTION diagnosis · test `ai-native-s11-b3.spec.ts` F14-05 · implementation owner: Bobby (deploy / producer), consumer done by thanhvuong · permission needed: approval to edit deploy files or a protected producer.

## 4 · S11-B4 block

- **BR-117 · provider capsule export transport** (P, owner Bobby)
  - Path: `AN/provider/*` bridge consumer, which has no export operation.
  - Expected: a PROVIDER capsule target is delivered to an admitted connection once its egress rule and consent allow it. Observed: `capsules.service.ts refuseEgress` stops at `PROVIDER_EXPORT_TRANSPORT_ABSENT` even when the rule is ALLOWED.
  - Reproduction: `ai-native-s11-b4.spec.ts`, test "BR-83 egress", last gate.
  - Minimum producer change: a bridge operation `exportCapsule(binding, manifest_ref, classes)` returning a receipt id; the service calls it in place of the last refusal.
  - Safe now: refused with a typed gate; nothing leaves the workspace.
  - Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract bridge `1.0.0-proposed` / candidate `1.1.0-proposed` (no export operation in either) · affected action: capsule export to a PROVIDER target (06) · test `ai-native-s11-b4.spec.ts` BR-83 egress · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (provider adapter) · permission needed: provider-native change.

## 5 · S11-B5 blocks

- **BR-14 / BR-63 (command lookup by intent)**
  - Path: `RS/run-create.service.ts:89`, `:446-449` (admission before the replay lookup); `research.command_dedup` is unused.
  - Expected vs observed: a read of the run by `(workspace, client_intent_id)` at any time; observed a same-intent re-POST works only inside the 600 s preflight.
  - Reproduction: s11-b5 "503 TRANSPORT_UNKNOWN … stored once"; after the window, reconcile answers UNKNOWN.
  - Minimum producer change: `GET research/runs?client_intent_id=` (owner-scoped) answering the run id or 404, or a lookup step before admission.
  - Safe now: the stranded row, then reconcile UNKNOWN `LOOKUP_UNAVAILABLE_BR14` with an Open Run Library link; never a re-submit.
  - Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research-run*.openapi.json` (no lookup by intent) · affected action: dispatch / reconcile (04) · test `ai-native-s11-b5.spec.ts` F8-10 stranded · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.
- **BR-75 (permit at admission) + server-side continuation**
  - Path: `RS/run-admission.service.ts` checks no AI approval.
  - Expected vs observed: the authority checks approval id, expiry and revocation at its commit boundary; observed only the D3 gate under our locks.
  - Reproduction: T055 crash windows (S6-B2).
  - Minimum producer change: an optional `permit {approval_id, expires_at_utc_ms, digest}` checked in the run-create transaction; with BR-64 a server loop could continue the batch.
  - Safe now: D3 gate plus the page-driven continuation (DX-S11-B5-1).
  - Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract research run-create transaction (no permit) · affected action: approve / continuation (04) · test `ai-native-s11-q1.spec.ts` CA-13 / CA-14 · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.
- **BR-64 / F8-11 (agent-path reads without a PortalUser)**
  - Path: `RS/run-setup.controller.ts` setup options, `RS/run-library.service.ts` catalog, `RS/progress.service.ts:362` `read(user, scope, runId)` (all need a `PortalUser`).
  - Expected vs observed: the agent path reads setup options, catalog and progress by actor ids; observed user-only reads.
  - Reproduction: an agent EXPERIMENT plan needs the person to compile (`ai-native-s11-b5.spec.ts` BR-71 rows show the model-free path).
  - Minimum producer change: actor-scoped service entries (workspace, actor) for the three reads.
  - Consumer done: the agent writes DRAFT plans only; BR-71 gives the person a model-free READY path; a server-side continuation would also need it (BR-75).
  - Safe now: DRAFT plans only; the person compiles.
  - Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research-run-setup*.openapi.json`, `research-progress.openapi.json` (snapshot) · affected action: `experiments.prepare` by the agent, server-side continuation · test `ai-native-s11-b5.spec.ts` · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.
- **BR-65 / F8-12 (setup options / window suggestions as a service)**
  - Path: controller-private composition in `RS/run-setup.controller.ts:54` (`researchRunWindowSuggestionPostV1`).
  - Expected vs observed: a service the AI compiler can call; observed the composition lives in the controller.
  - Reproduction: the AI compiler mirrors the composition behind parity tests; 04 shows no suggested window.
  - Minimum producer change: export the composition as a service (no route change).
  - Consumer done: compiler mirror with parity tests.
  - Safe now: no window is suggested on 04; the person types windows (BR-71).
  - Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research-run-setup*.openapi.json` (unchanged) · affected action: 04 window suggestions · test compiler parity rows · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.
- **BR-67 / F8-13 (distinct intent-conflict code)**
  - Path: `RS/run-create.service.ts` + `classify.ts` (`RESEARCH_IDEMPOTENCY_PAYLOAD_CONFLICT` collapses into 409 `RESEARCH_RUN_CREATE_INVALID`).
  - Expected vs observed: the native conflict code reaches the caller; observed it is collapsed.
  - Reproduction: a same-intent re-POST with a different payload answers `RESEARCH_RUN_CREATE_INVALID`.
  - Minimum producer change: keep the native code in the 409 body.
  - Consumer done: OUTCOME_UNKNOWN and reconcile first; messages are never parsed.
  - Safe now: OUTCOME_UNKNOWN, reconcile first.
  - Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `research-run-create*.openapi.json` error codes · affected action: approve / dispatch (04) · test `ai-native-experiments-faults.spec.ts` · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.
- **BR-70 / F8-08 (AbortSignal on run create)**
  - Path: `RS/run-create.service.ts:89` `create(…)` takes no signal.
  - Expected vs observed: a create cancelled with the caller's timeout; observed a create in flight keeps its user reference after our timeout.
  - Reproduction: S11-B5 timeout row: after the timeout nothing is stored or started on our side; a late answer links only with the same token.
  - Minimum producer change: `create(…, { signal })`.
  - Consumer done: the timeout row and late-answer linking (same token).
  - Safe now: nothing stored or started after the timeout.
  - Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract research run-create service signature · affected action: dispatch (04) · test `ai-native-s11-b5.spec.ts` timeout row · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.
- **BR-13 (admission scope)**
  - Path: `RS/run-admission.service.ts:161-163` (imported versions admit only through p17 with `FEATURE_RESEARCH_IMPORTED_EXECUTION`, ADMIN required).
  - Expected vs observed: admission for the AI Native workspace's imported versions under the person's own role; observed p17 + ADMIN only.
  - Reproduction: START or approve without the flags → typed `ADMISSION_NOT_OPEN` / `DISPATCH_DEPENDENCY_REQUIRED`.
  - Minimum producer change: an admission scope beyond p17 if Research wants it (Bobby decides).
  - Consumer done: typed refusals; START checks the same flags.
  - Safe now: typed `ADMISSION_NOT_OPEN` / `DISPATCH_DEPENDENCY_REQUIRED`.
  - Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract research admission (p17 profile) · affected action: approve, continuation START (04) · test `ai-native-s11-b5.spec.ts` dependency flags · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.
- **BR-72 / BR-73 (authority-confirmed reuse; lookup by spec digest)**
  - Path: `RS/run-create.service.ts` (no reuse read), no workspace lookup by requested-spec digest.
  - Expected vs observed: a reuse read confirming digests, snapshot, engine and readiness, and a lookup by requested-spec digest; observed none.
  - Reproduction: a declared reuse node reads `snapshot not re-resolved`; the continuation never dispatches a REUSE or CARRIED node (`ai-native-s11-b5.spec.ts`).
  - Minimum producer change: the reuse read and the digest lookup (scope-only).
  - Consumer done: declared reuse labelled; continuation skips REUSE / CARRIED nodes.
  - Safe now: declared reuse labelled `snapshot not re-resolved`.
  - Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract research run reads (snapshot) · affected action: batch reuse (04) · test `ai-native-batch.spec.ts:669`, `ai-native-s11-b5.spec.ts` · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (Research / QuantBT producer), consumer done by thanhvuong · permission needed: approval to edit a protected producer.
- **B5 discrepancy (S11-C4 finding, not a producer change)**: a STOPPED continuation receipt's `continuation_id` named the STOP row; resolved by S11-E1 (receipts name the START row, F15-12).

## 6 · S11-A1 blocks (protected entry hooks; AI Native side built)

All four use the built resolver: `/research/quantbt/ai-native/enter?target=<key>[&ref=<id>]&from=<origin>[&from_ref=<id>]`. Safe behaviour now: AI Native is reachable from its own routes and the QuantBT module tab; nothing in a protected file changes.
- **BR-09** · path `apps/control-api/src/research/foundation.service.ts` (journey descriptor, `research.journey_descriptor_registry` row + SHA). Expected: an AI Native card (`requires_run false`) on the Journey; observed: none. Repro: open the Journey, no AI Native card. Minimum change (Bobby): one descriptor row whose link is `…/ai-native/enter?target=ai_native_loop&from=quantbt`. Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · affected action: Journey card → AI Native entry · test `s11A1.test.tsx` resolver · implementation owner: Bobby (protected Research / registry files) · permission needed: approval to edit a protected file.
- **BR-18** · path `apps/portal/registry/registry.json` + `links.v1.json` (protected). Expected: sidebar / command palette entry; observed: only `QUANTBT_RESEARCH`. Repro: grep `ai-native` in the registry = 0. Minimum change (Bobby): one feature entry, route `/research/quantbt/ai-native`, availability from the AI Native flag. Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · affected action: sidebar / command palette entry · test registry grep · implementation owner: Bobby (protected Research / registry files) · permission needed: approval to edit a protected file.
- **BR-19** · path `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json`. A1 adds no route, so no row; owner labels (`claude`) of the 98 AI Native rows (351 rows, 17 added by S11) stay for Bobby to confirm or re-home (no code depends on them). Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · affected action: none (labels only) · test `r2Ledger.test.ts` · implementation owner: Bobby (protected Research / registry files) · permission needed: approval to edit a protected file.
- **BR-86** · paths `apps/portal/frontend/src/research/` run screens (Run Library, Run Progress, Execute Replay, Evidence Hub, Alpha Import, New Run route components). Expected: `Discuss this run` / `Review this branch` entries; observed: none (protected). Repro: open a run's Evidence Hub, no AI Native entry. Minimum change: one link per screen, e.g. Evidence Hub `…/enter?target=ai_native_read&from=evidence_hub&from_ref=<runId>`; 05 then shows `Back to Evidence Hub`. Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · affected action: run screens → 05 / 06 entry · test `s11A1.test.tsx` origins · implementation owner: Bobby (protected Research / registry files) · permission needed: approval to edit a protected file.

## 7 · S11-C2 blocks (provider contract and platform)

- **PB-C2-1 (CI-13b, BR-118, owner P = Bobby)**: the pull refusal → bridge error table. Location: `PROVIDER_BRIDGE_CONTRACT_V1.md` and `AN/bridge/contract.ts` (read-only for T). Expected: the contract names the error an adapter ends the turn with after a refused pull. Observed: it is unspecified. Minimal change: add the 5-row table of kit §5 to the contract. Safe now: the consumer helper `materializeRefusalToBridgeError`, with every row `NONE_DISPATCHED`. S11-K3 wrote the table as clause K11-03 of the candidate (§8). Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract bridge `1.0.0-proposed` → candidate `1.1.0-proposed` · affected action: content pull refusal in a real adapter · test `ai-native-s11-c2.spec.ts`, `ai-native-s11-k3-bridge.spec.ts` · implementation owner: Bobby (provider) · permission needed: provider contract acceptance.
- **PB-C2-2 (CI-14 / BR-103, owner P)**: Bobby's `AI_NATIVE_PROVIDER_ADAPTERS` may add `{ provide: AI_NATIVE_CONNECTION_RESOLVER, useClass: <resolver> }`. Safe now: unbound → `"default"`. Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract candidate K11 resolver clause (CI-14) · affected action: capability read before a binding · test `ai-native-s11-c2.spec.ts` resolver · implementation owner: Bobby (adapter) · permission needed: none beyond the adapter registration.
- **PB-C2-3 (BR-100 platform half, owner Bobby, platform auth)**: a platform identity change or logout signal should call `AiNativeCapabilityService.invalidatePersisted(scope, "IDENTITY_CHANGED")`. Safe now: the server-detected actor mismatch plus `AUTH_REVOKED`. Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract platform auth (no AI Native contract change) · affected action: capability cache on logout · test `ai-native-s11-c2.spec.ts` identity change · implementation owner: Bobby (platform auth) · permission needed: approval to edit the protected auth module.

## 8 · S11-K3 block (provider contract candidate)

- **PB-K3-1 (BR-96 / BR-118, owner P = Bobby)**
  - Path: `PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` (this directory), fixtures `packages/contracts/ai-native/bridge/fixtures/transcript_{provider_unavailable,context_too_large,capability_unsupported,auth_revoked,pull_refused}.json`, validator `tools/validate_bridge_fixtures.py`; `AN/bridge/contract.ts` `BRIDGE_CONTRACT_VERSION` (protected, P).
  - Expected vs observed: an accepted bridge contract that names the CI-12 errors, the pull refusal mapping, the resolvers and the `budget_ref` meaning; observed `1.0.0-proposed` with these open.
  - Reproduction: `python3 -I tools/validate_bridge_fixtures.py packages/contracts/ai-native/bridge` → `PASS (0 failure(s), 25 fixture(s))`; `ai-native-s11-k3-bridge.spec.ts` (12).
  - Minimum producer change: accept, amend or refuse the candidate (its §5 checklist); on acceptance bump `BRIDGE_CONTRACT_VERSION` in Bobby's PR.
  - Consumer done: K11-01…K11-05 enforced already; the candidate labelled PROPOSED everywhere.
  - Safe now: the consumer behaves as the candidate says; nothing claims acceptance.
  - Request facts: head `322f13085b1aa6bb37368382c086c061f2966936` · contract `1.0.0-proposed` → `1.1.0-proposed` (schemas unchanged) · affected action: every provider turn · test `ai-native-s11-k3-bridge.spec.ts`, `ai-native-s11-k3-live.spec.ts` · receipt: the cited test in the lane receipts `evidence/lanes/s11-final/` · implementation owner: Bobby (provider) · permission needed: provider contract acceptance.
