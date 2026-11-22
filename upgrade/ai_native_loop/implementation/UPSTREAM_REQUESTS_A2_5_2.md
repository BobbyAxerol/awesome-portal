# UPSTREAM_REQUESTS_A2_5_2 · open upstream requests in the A2 §5.2 form (QE-T107)

```text
status:      PROPOSED · written 2026-10-29 (S12-P11, docs only); nothing here has been sent
requirement: A2 §5.1 (categories), §5.2 (minimum content of a request), §5.3 (command safety), §16.4; QE-T107
code head:   45b95065aeeb4f4b9f89ff7033dcb55e3513c038 (S12-P10). Every file:line was read on the docs head 062fcc1c6531e8027e689bf14017d50388e2902f,
             whose code equals 45b95065 (only the J06 real spec and docs differ). Producer paths (apps/control-api/src/research/**,
             apps/portal/backend/**) are byte-identical to the approved base 7818d5631e0da37563bca5715fd46d40b66ef1de (QUANTBT_E2E_READINESS.md B1)
cell:        ai-native-cell on primus-research, port 18490, rootless Docker, PORTAL_ENV=local, AUTH_MODE=dev, provider slot TEST_ADAPTER;
             images control-api sha256:0f7e4be9b5ea…, portal-api / quant-worker-py sha256:45ddd0e66313…, portal-web sha256:d8f523ea2323…
             (full ids in REAL_BROWSER_E2E_REPORT.md); last migration 1723680000180; quantbt-engine 1.1.1 + native 0.4.2; data snapshot manifest
             sha256-16 1f16db3544a9fb59; flags as read on 2026-10-29 in QUANTBT_E2E_READINESS.md Part I (legend)
contracts:   packages/contracts/contracts-snapshot.json sha256-16 7f3b795b19edd788; the 23 research openapi files are unchanged since 7818d563
receipts:    test_id + sha256-16 from REAL_BROWSER_E2E_REPORT.md (45b95065 cell). Three older receipts of earlier cell builds are cited where the
             45b95065 run did not record the fact; their sha256-16 was computed on the server from the same receipt home
             (~/.config/ai-native-cell/receipts/<commit12>/, owner-only, never in Git)
repro:       unit / DB commands were not rerun by this docs pass; the last lane on 45b95065 is "control-api AI Native + test DB 1 552 passed ·
             17 skipped · 1 todo" (phase-reports/S12_P10.md §5). Cell repros follow HANDOFF_TO_BOBBY_PRE_PROVIDER.md §0.2
```

> **Superseded owner column (S12-A3, DX-443, 2026-11-03).** Bobby's A3 closeout reassigns the implementation of every request
> below to thanhvuong (A3 §3.2, §4): U-R1…U-R7, B1…B4, P29-R6, C1…C6, F41, Resume summary. The requests stay as written, as the
> record of what was asked and why; each row's closure is recorded in `S12_FINAL_SCOPE_AND_IMPACT.md` and the A3 phase report,
> not by editing the text here. Only the native provider integration (A3 §14.1) stays with Bobby.


Paths: `CA/` = `apps/control-api/src/research/` (protected producer), `AN/` = `apps/control-api/src/ai-native/`, `PY/` = `apps/portal/backend/src/portal_api/`, `MIG/` = `apps/control-api/migrations/`, `CT/` = `packages/contracts/`, `FE/` = `apps/portal/frontend/src/`, `CELL/` = `upgrade/ai_native_loop/implementation/cell/`. Owner words follow `QUANTBT_E2E_READINESS.md` Part II: Bobby is the protected-producer owner unless he names another; routing of contract questions goes through codex (backend authority, CLAUDE.md §5).

This file replaces, for sending, the R1–R7 tables of `QUANTBT_E2E_READINESS.md` Part II (written at adaa3b42 with no cell) and the F12 / F10 request texts in `phase-reports/S12_P7_P8.md` §6 and `ANX-00_DECISIONS.md` DX-342 / DX-344. Those stay as the record.

## Summary

| # | Request | BR / F ids | A2 §5.1 category | Owner | Core action or test it blocks | Evidence (receipt sha256-16) | Interim safety in place |
|---|---|---|---|---|---|---|---|
| R1 | Reconcile a run by command identity after the preflight TTL | BR-14, BR-63, BR-67 | PRODUCER_SAFETY_GAP (reconcile half only) | Bobby | A2 §5.3 bullet 3 past 600 s; QE-J10 "crash, then more than the TTL" | J10 `0b832ce02c5813ab` (inside the TTL only) | reconcile answers UNKNOWN + Open Run Library; never a new intent |
| R2 | Side-effect-free stored report read (`readStored`) | BR-21 | PRODUCER_SAFETY_GAP (narrow) | Bobby | agent `research.read_report` on REAL readers | J07 `a63375729c264f75` (report tool not reached), J01on `051ff9ffea615d58` (manual stored read) | typed `REPORT_READ_HAS_SIDE_EFFECT` refusal |
| R3 | Scope-only source text of a registered version | BR-11 (external half) | PRODUCER_DATA_GAP | Bobby | agent source read on 02 / 03 for versions registered outside AI Native | J07 `a63375729c264f75` (alpha tool SUCCEEDED; payload not in the receipt; the absence is shown by code and unit test) | typed `SOURCE_READ_NOT_PUBLISHED` |
| R4 | Shared occupancy read + charge AI analysis to the same slots | BR-12, BR-74 | PRODUCER_DATA_GAP | Bobby | A2 §14.3 shared accounting; UXB-T088…T092 shared part | J06@8d3a4586 `47fa6db3161c3bd7` (AI pacing 409), J02 `f843bba7ae0b3ffd` (governor) | AI-only pacing (1 active AI run per actor) and analysis governor |
| R5 | Readable bars on the cell: venue grant or bounded DATASET bars | BR-17, BR-39, F6-07 | CONFIG_OR_ACCESS (venue half) + PRODUCER_DATA_GAP (dataset half) | Bobby | J02 CANDLE half, J03 preview / target check, J09 causal cutoff, QE-T045 chart on bars, counterexamples | J02 `f843bba7ae0b3ffd` (`422 MARKET_BINDING_NOT_RESOLVABLE`) | no synthesized bars; typed 422 |
| R6 | Bound-helper call in the restricted loader | BR-51, F7-02 | PRODUCER_DATA_GAP | Bobby | 02 helper layers (Study from alpha) | none (no receipt; no test names the refusal) | typed `BINDING_HELPER_NOT_SUPPORTED` |
| R7 | Entry hooks into AI Native (Journey, Feature Registry, run screens) + ledger flip | BR-09, BR-18, BR-86, F7-16 | PRODUCER_DATA_GAP (protected nav hooks) | Bobby | final connected-UX acceptance (QE-J08 Pass line) | J08 `f99576c8686decad` (direct entry works) | AI Native's own routes, QuantBT subnav entry |
| F12 | Worker keeps a run alive across a short control-api outage | F12 (DX-344) | OPTIONAL_ENHANCEMENT for this qualification; a Research worker resilience defect outside it | Research worker owner (Bobby or named) | none since DX-344; an env-flag toggle or a control-api deploy still drops an executing run | J12@e2ef9889 `992aa8ad7d520077`; cell worker log; J12 `a6507cdb3a78b3ff` (no-restart path) | runtime off switch (no restart); runbook drains before an env toggle |
| F10a | Example template: fixed `notional` 1000 → weight 1 | F10 (DX-342) | OPTIONAL_ENHANCEMENT (docs); correctness risk on the template path | owner of `upgrade/ai_native_loop/examples/` (Bobby or named) | none (real specs size by weight 1) | J06@8d3a4586 `47fa6db3161c3bd7` (flat), J06 `e6eb0ad7860e51a2` (weight 1) | test-only rewrite `unitWeight` |
| F10b | Publish the unit of `signal_notional`; type an all-refused run | F10 (DX-342) | PRODUCER_DATA_GAP (non-blocking) | Research owner (Bobby or named) | none | J06@8d3a4586 `47fa6db3161c3bd7` | Hub readiness PARTIAL on a flat run |
| C1 | Record refs on the profiles.read READ_RECEIPT | DX-362 (QE-T063) | OPTIONAL_ENHANCEMENT (contract field; visibility) | codex (AI Native contract) | none: QE-T063 is graded on the profile revision and the record count | QE-P12-retrieval-prior-evidence (S12-P12 run, `phase-reports/S12_P12.md` §2) | the card shows the profile revision and, since DX-362, the record count |
| C2 | Bounded readiness answer that names its dependency | DX-368 (QE-T103, F18) | PLATFORM_DEFECT (operations proof) | codex (control-api platform) | QE-T103 health-dependency clause (FAIL) | `cell/ops_check.sh --db-pause` / `--db-stop` on `a4d0f0fc` (`receipts/ops-check/a4d0f0fc29b0-db-pause.txt`, `-db-stop.txt`) | the compose healthcheck times out on its own; status 503 already follows a stopped database |
| C3 | New Run lists every registry page | DX-374 (S12-P14 closing run) | PLATFORM_DEFECT (Research frontend; a built-in alpha disappears from New Run once a workspace holds more than 200 registered versions) | Research frontend owner (Bobby or named) | QE-J01 / QE-P12-concurrent-manual / QE-P14-research-smoke on a cell whose registry passed one page (they PASS on a cell under one page) | 9c4d2dcd closing run: `qe-p12-concurrent-manual`, `qe-j01` OFF, smoke OFF FAIL; trace `GET /research/alphas` 200 entries, `next_cursor` set, no `delta-rsi-polynomial-alpha` | none in product; the cell is reset to fresh volumes for the closing run (`phase-reports/S12_P14.md`) |
| C4 | Additive Evidence Hub fields without blanking the consumer | DX-375 (QE-T093, F27) | OPTIONAL_ENHANCEMENT (compatibility) | Research contract owner via codex | none now; a later additive Research release would blank AI Native's evidence reads until a rebuild | `QE-P15-additive` `e31e7b0ba59847fd` | fail closed: READ_UNAVAILABLE, typed; pacing keeps an unknown status's slot held |
| C5 | A page that says a module failed | DX-391 (F30) | OPTIONAL_ENHANCEMENT (resilience) | Portal shell owner, Research frontend | none now; a person on a brief network change sees a blank page |
| C6 | Field rows for `read_alpha` and `read_run_spec` | DX-441, F71 | OPTIONAL_ENHANCEMENT (coverage) | Research contract owner via codex | none now; runtime field counts of two groups | `RAG_COVERAGE_REPORT.md` §10.3 | the tools still answer, the counts read 0 and the report says why |

Not requested: BR-20 (agent-path reads that take a PortalUser) is UNVERIFIED and stays with thanhvuong until the actor-resolver decision; the formula.v1 function list (`S12_P7_P8.md` §6, optional, impact none) is a codex question, not a protected-producer request.

---

## R1 · BR-14 + BR-63 (+ BR-67) · reconcile lookup by command identity

| Field | Content |
|---|---|
| Category · owner | PRODUCER_SAFETY_GAP, reconcile half only (the atomic bind exists) · Bobby (producer) |
| Head · cell · contract | as in the header; public operation `POST /api/v1/research/runs` (`researchRunCreateV1`, `CT/openapi/research-run-create.openapi.json`) |
| Protected path | `CA/run-create.service.ts:87-99` (`admission.require` before any replay lookup), `:106-113` (command digest includes `preflight_token`), `:529-533` (error mapping); `CA/run-admission.service.ts:130` (`assertPreflightManifestFresh`); `CA/repository.ts:2360-2375` → `loadPreflightManifest` `:2352-2353` (`RESEARCH_PREFLIGHT_EXPIRED`); bind `CA/repository.ts:1790` (`ON CONFLICT (workspace_id, client_intent_id) DO NOTHING`), `:1893-1908` (`FOR UPDATE`, payload conflict) |
| Minimum hunk (where) | `CA/run-create.service.ts` between `:86` and `:89`: an already-bound intent is looked up before the freshness check. The data a replay needs survives expiry: manifest cleanup keeps any manifest a producer row pins (`CA/repository.ts:2385-2395`) |
| Expected | A2 §5.3 bullet 3: after a crash or timeout, at any time, the caller can learn the run bound to `(workspace_id, client_intent_id)` or a typed "not bound" |
| Observed | Inside the preflight TTL (600 s default) a same-intent replay returns the same 202 with `replayed: true`. After it, the replay reaches `loadPreflightManifest` first and gets `RESEARCH_PREFLIGHT_EXPIRED`, mapped to public `409 RESEARCH_RUN_PREFLIGHT_STALE` (`CA/run-create.service.ts:529-531`); the bind is never reached. A fresh preflight with the same intent changes the digest and gets `RESEARCH_IDEMPOTENCY_PAYLOAD_CONFLICT` (`CA/repository.ts:1906-1908`), returned as `409 RESEARCH_RUN_CREATE_INVALID` (`CA/run-create.service.ts:532-533`, the same code as a schema error) with no run id. No double create is possible |
| Repro (redacted) | `cd apps/control-api && npx vitest run test/ai-native-s11-b5.spec.ts -t "stranded"` (F8-10 rows: 503 / 502 / crash / timeout past the window → stranded once, never re-created); `npx vitest run test/ai-native-dispatch.spec.ts` (`:425`, `:483` assert reconcile `UNKNOWN · LOOKUP_UNAVAILABLE_BR14`) |
| Receipts / logs | J10 `0b832ce02c5813ab`: restart right after Approve & run → 04 reads the run id, the Run Library holds exactly one run of the alpha (inside the TTL). No cell receipt of the past-TTL case: it needs a crash held past 600 s, which no spec drives |
| Core action / test blocked | 04 reconcile after the TTL (QE-J10 variant); A2 §5.3 bullet 3. Dispatch itself is not blocked |
| Existing interface tried | Same-intent re-POST inside the TTL (works); Run Library has no intent filter (`CA/run-library.contract.ts:31-48`); since S12-P2B the consumer lists the newest runs of the alpha as candidates (`AN/experiments/dispatch/reconcile.service.ts:324-325`), shown but never linked; deriving `rrun_` from the private `stableId` is refused (port Q-03) |
| Minimum producer change | Either (a) the replay branch for an intent that already has a `research.run_producers` row runs before `assertPreflightManifestFresh`, or (b) an owner- and scope-bound `GET /api/v1/research/runs?client_intent_id=` answering `{run_id, dispatch_state}` or `404 NOT_BOUND`. Optional (BR-67): keep `RESEARCH_IDEMPOTENCY_PAYLOAD_CONFLICT` as the 409 code |
| Consumer ready | port `AiNativeRunCommandLookup.byClientIntent` (`AN/experiments/dispatch/run-admission.port.ts:144-146`), token `AI_NATIVE_RUN_COMMAND_LOOKUP` bound to `UnavailableCommandLookup` (`AN/ai-native.module.ts:494`; class `run-admission.port.ts:148-153`); only the binding changes |
| Interim safety | Reconcile answers UNKNOWN with an Open Run Library link (`AN/experiments/dispatch/reconcile.service.ts:253`); a re-submit with a new intent never happens |
| Continues | Real dispatch, approval, batch, readout (J04 `b8c3d50821d08716`, J06 `e6eb0ad7860e51a2`, J10) |
| Missing | a cell receipt of the past-TTL case (see Receipts) |

## R2 · BR-21 · side-effect-free stored report read

| Field | Content |
|---|---|
| Category · owner | PRODUCER_SAFETY_GAP (narrow: one read tool) · Bobby |
| Head · cell · contract | as in the header; public operation `GET /api/v1/quantbt/runs/{run_id}/report` (`researchReportDetailGetV1`, `CA/report.controller.ts:38`) |
| Protected path | `CA/report.service.ts:382-415` (`read`: `claimMissingWfo` `:395`, `materialize` `:398`, `markRepairOutcome` `:399`, `:405`), `:431-450` (`nativeReportAbsence`: claim + materialize for native profiles with no flag) |
| Minimum hunk (where) | a new method next to `read` in `CA/report.service.ts` (after `:415`); `read` itself unchanged |
| Expected | A read tool never writes |
| Observed | A read of a run without a stored report may claim and materialize a repair. The cell has `FEATURE_RESEARCH_CURRENT_SOURCE` ON, so the repair branch at `:394-414` is live there; native profiles repair regardless of that flag (`:431-450`), so no config makes the read side-effect free |
| Repro (redacted) | `cd apps/control-api && npx vitest run test/ai-native-s11-k2.spec.ts -t "read_report"` (describe `:68`; `:69` gateway refusal, `:79` executor refusal); `npx vitest run test/ai-native-readers-2.spec.ts -t "REAL report"` (`:518`, `:530`) |
| Receipts / logs | J07 `a63375729c264f75`: the agent's `read_more` report call was `DENIED TOOL_NOT_IN_TASK_SUBSET` (a task-subset refusal, not this one). J01on `051ff9ffea615d58` / J01off `2b5735708bfc5958`: the manual Report screen read a stored report (`GET …/report` 200) |
| Core action / test blocked | Agent `research.read_report` where REAL readers are bound (the cell). Hub, Search, Freeze, Split and Replay reads are unaffected (A2 §5.2) |
| Existing interface tried | FIXTURE reader (dev only); the person opens the Report screen |
| Minimum producer change | `readStored(scope, runId)`: the stored report, or a typed absence, with no claim, materialize or repair-outcome write |
| Consumer ready | swap the reader binding (`AN/context/readers/reports.ts:142`) and drop the entry in `SIDE_EFFECT_READ_TOOLS` (`AN/gateway/side-effect-reads.ts:32-34`) |
| Interim safety | gateway and executor refuse the tool with `REPORT_READ_HAS_SIDE_EFFECT` (`AN/gateway/side-effect-reads.ts:40-45`) |
| Continues | every other read tool |
| Missing | a cell receipt of the side effect itself: driving it would write a report on the cell, so it was not done; the evidence is code + unit tests |

## R3 · BR-11 (external half) · scope-only source text of a registered version

| Field | Content |
|---|---|
| Category · owner | PRODUCER_DATA_GAP · Bobby |
| Head · cell · contract | as in the header; `CT/openapi/research-alpha-import.openapi.json:125` (`ResearchAlphaSourceV1` → `SourceResponse`, described as "a read-only mirror, not source bytes") |
| Protected path | `CA/alpha-import.service.ts` (operations `parse` `:63`, `gates` `:109`, `register` `:150`, `activate` `:213`, `listPage` `:248`; none returns source text) |
| Minimum hunk (where) | one server-only method in `CA/alpha-import.service.ts`; no browser route |
| Expected | the server-side agent reads the source text of one registered version for a member actor, bounded in bytes |
| Observed | no operation returns it for a version registered outside AI Native; since S12-P30 the REAL alpha reader reads the registry as the session owner and still answers `source: NOT_PUBLISHED · SOURCE_READ_NOT_PUBLISHED` for that text (DX-431, DX-432) |
| Repro (redacted) | `cd apps/control-api && npx vitest run test/ai-native-readers-1.spec.ts -t "read_alpha"` (`:327`: membership re-checked, `NOT_AVAILABLE_IN_PROCESS`, source never published) |
| Receipts / logs | J07 `a63375729c264f75`: the agent's alpha tool answered SUCCEEDED and wrote an exposure row `researchAlphaRegistryListV1`; the receipt does not carry the payload, so the typed absence is shown by code, not by the receipt |
| Core action / test blocked | agent source read on 02 / 03 for versions registered outside AI Native |
| Existing interface tried | for versions registered through AI Native, the source can be served from the AN draft revision when its digest equals the registry `source_digest` (thanhvuong half, not built yet: HANDOFF §0.3) |
| Minimum producer change | `sourceText(scope, alphaVersionId)` with a byte bound, returning text + digest; server-only |
| Consumer ready | worker parse path; only an AST / summary goes to the browser |
| Interim safety | typed `SOURCE_READ_NOT_PUBLISHED` |
| Continues | every AN-drafted source |
| Missing | a receipt field that records the alpha tool's payload (the receipts keep outcomes and exposure rows only) |

## R4 · BR-12 + BR-74 · shared occupancy read and capacity hook (A2 §14.3)

| Field | Content |
|---|---|
| Category · owner | PRODUCER_DATA_GAP · Bobby |
| Head · cell · contract | as in the header; none of the 63 operations of the 23 research contracts is an occupancy or queue read (RAG_COVERAGE_REPORT.md, 2026-10-29 section) |
| Protected path | `MIG/1723680000039_research-durable-scheduler.sql:61-67` (`research.scheduler_fairness`); job claim `CA/repository.ts:2896`, `:2963-2968`; `CA/utility-verify-admission.service.ts` |
| Minimum hunk (where) | one scope-only read next to the scheduler repository, and one admission entry that AI Native analysis can call to reserve a slot |
| Expected | one authority counts manual and AI heavy work; AI Native reads occupancy instead of keeping its own count |
| Observed | AI QuantBT runs pass the same Research admission (shared); AI analysis jobs are counted only by `AN/analysis/governor.service.ts:1-30`; AI batch pacing is a second, AI-only limiter (`AN/experiments/dispatch/pacing.service.ts:1-30`, `config.ts:302`) |
| Repro (redacted) | `cd apps/control-api && npx vitest run test/ai-native-batch-faults.spec.ts` (`:530` is the `it.todo` for the shared part) |
| Receipts / logs | J06 on the 8d3a4586 cell `47fa6db3161c3bd7`: `409 DISPATCH_PACING_ACTIVE` on 04 while a node's run was active (the 45b95065 rerun, `e6eb0ad7860e51a2`, did not hit it). J02 `f843bba7ae0b3ffd`: an analysis takes and releases a governor reservation. The alpha-import source cap `503 RESEARCH_ADMISSION_SATURATED` was observed in reruns (F5) with no receipt |
| Core action / test blocked | A2 §14.3 aggregate accounting; UXB-T088…T092 shared rows; the J06 Pass-line item "concurrent manual job" |
| Existing interface tried | AI runs already use Research admission; a static RAM / slot split on the own cell (interim) |
| Minimum producer change | scope-only `GET research/admission/occupancy` (counts per queue class, own queue position, memory reserved) plus a hook that charges AI Native analysis reservations to the same slots |
| Consumer ready | the AI governor's fair-share and backpressure path (S11-C4, `AN/analysis/governor.service.ts`) |
| Interim safety | 1 active AI run per actor (`AI_NATIVE_BATCH_MAX_ACTIVE` default 1, `config.ts:302`), `AI_NATIVE_ANALYSIS_MAX_ACTIVE` default 1 (`config.ts:238`) |
| Continues | all analysis and runs on the cell under the static envelope |
| Missing | a cell receipt of a manual and an AI job contending for the same slot |

## R5 · BR-17 + BR-39 (F6-07) · readable bars on the cell

| Field | Content |
|---|---|
| Category · owner | CONFIG_OR_ACCESS for the venue half (a grant), PRODUCER_DATA_GAP for the dataset half · Bobby (both) |
| Head · cell · contract | as in the header; cell flag `FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES` OFF (no venue egress), fixture bars not used (DX-339, A2 §6.4) |
| Protected path | dataset half: `CA/dataset-index.controller.ts:187` (`bar-metadata`: counts, range, revision; no OHLCV); `PY/api/routes_data.py:10-21` (`research-hmd-ohlcv` snapshots are deliberately opaque to the browser data routes). Venue half: `apps/control-api/src/execution/market-candles.service.ts:255-256` (flag gate), `config.ts:464` |
| Minimum hunk (where) | dataset half: one scope-only read beside `CA/dataset-index.controller.ts:187`; venue half: no code, the flag plus an egress grant for the cell |
| Expected | bounded real bars for dataset, symbol, timeframe and range, never inside a sealed holdout (A2 §4.2 Data: "metadata does not replace OHLCV") |
| Observed | the AI market-context resolve has no readable source on the cell: FIXTURE and VENUE contexts answer `422 MARKET_BINDING_NOT_RESOLVABLE`; the agent path refuses DATASET bindings in process (`AN/analysis/market-context.service.ts:75`, `:81`) |
| Repro (redacted) | cell: `npx playwright test -c e2e/ai-native/real/playwright.real.config.ts qe-j02-cold-analysis.real-spec.ts`; unit: `cd apps/control-api && npx vitest run test/ai-native-analysis.spec.ts -t "refuses DATASET in process"` (`:875`) |
| Receipts / logs | J02 `f843bba7ae0b3ffd`: `POST /api/v1/quantbt/ai-native/market-context/resolve` → 422 `MARKET_BINDING_NOT_RESOLVABLE` (network log and assertion) |
| Core action / test blocked | J02 CANDLE half (analysis, its plot, counterexamples), J03 preview and target check, J09 causal cutoff refusal, QE-T045 chart pan / zoom / timeframe on bars (unit-tested only, DX-347) |
| Existing interface tried | public `GET /api/v1/data/snapshots/{id}/series` serves only non-opaque families; bar-metadata (no values) |
| Minimum producer change | dataset half: a scope-only bounded bars read (at most the analysis bar cap) that refuses sealed ranges, or a worker-side reader a job can name. Venue half: `FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES=true` and the egress policy for the dev cell; this gives venue klines, not the dataset revision a run uses, and the report must say so |
| Consumer ready | DATASET binding metadata path; VENUE / FIXTURE bar path (`AN/ai-native.module.ts:390`, `AN/analysis/analysis.ports.ts:6-7`) |
| Interim safety | no synthesized bars; typed 422 |
| Continues | formula analyses (J02 FORMULA half), every run path |
| Missing | — |

## R6 · BR-51 (F7-02) · bound-helper call in the restricted loader

| Field | Content |
|---|---|
| Category · owner | PRODUCER_DATA_GAP · Bobby |
| Head · cell · contract | as in the header |
| Protected path | `PY/workers/research_child.py:998` (`_load_imported_entrypoint`: compiles one restricted function and returns the entrypoint only) |
| Minimum hunk (where) | `PY/workers/research_child.py` next to `:998`: a stdlib-only call of one declared helper |
| Expected | a declared helper of the source can be called with arguments and a bar slice, so 02 can plot a helper layer (Study from alpha) |
| Observed | only the entrypoint's `signal_notional` can be plotted; a helper layer is refused `422 BINDING_HELPER_NOT_SUPPORTED` (`AN/drafts/drafts.logic.ts:134-141`) |
| Repro (redacted) | none in the tree: no test in `apps/control-api/test` or `FE/features/ai-native/__tests__` names `BINDING_HELPER_NOT_SUPPORTED` (grep = 0). A direct call of `normalizeBinding` with a helper layer reproduces it |
| Receipts / logs | none (no listed receipt draws a helper layer) |
| Core action / test blocked | 02 helper layers only |
| Existing interface tried | a worker-side re-implementation would be a source copy around the restricted loader (forbidden, A2 §2.4) |
| Minimum producer change | a stdlib-only bound-helper call in the loader under the same restrictions |
| Consumer ready | the typed absence layer (`NOT_COMPUTED`) |
| Interim safety | typed refusal; the layer is never dropped silently |
| Continues | every other chart layer |
| Missing | a repro test (thanhvuong: add a failing-first test for the refusal before sending) and a receipt; both are consumer-side work |

## R7 · BR-09 + BR-18 + BR-86 (+ F7-16) · entry hooks into AI Native

| Field | Content |
|---|---|
| Category · owner | PRODUCER_DATA_GAP (protected navigation hooks) · Bobby |
| Head · cell · contract | as in the header |
| Protected path | Journey: `CA/journey.descriptor.v5.ts:11` (revision 5) + SHA check `CA/foundation.service.ts:45` + an append-only descriptor migration row. Feature Registry: `apps/portal/registry/registry.json`, `apps/portal/registry/links.v1.json` (0 `ai-native` hits at 45b95065). Run screens: `FE/research/**` (0 `ai-native/enter` links). Scope ledger (F7-16): `upgrade/ai_native_loop/implementation/scope/SCOPE_MANIFEST.yaml` (append-only) |
| Minimum hunk (where) | one descriptor row; one registry feature entry gated by the AI Native flag; one link per run screen (Run Library, Run Progress, Execute Replay, Evidence Hub, Alpha Import, New Run), e.g. Evidence Hub `…/enter?target=ai_native_read&from=evidence_hub&from_ref=<runId>` |
| Expected | entry into `/research/quantbt/ai-native/enter?target=…&from=…` from the Journey, the Feature Registry and the run screens; the shell renders navigation from the registry (CLAUDE.md §2 U03) |
| Observed | none of the three exists; AI Native is mounted by the hard-coded nested route in `FE/features/quantbt/QuantBTModule.tsx:80`, `:256`, `:446` |
| Repro (redacted) | `cd apps/portal/frontend && npx vitest run src/features/ai-native/__tests__/s11A1.test.tsx` (resolver); `grep -c ai-native apps/portal/registry/registry.json apps/portal/registry/links.v1.json` → 0 / 0 |
| Receipts / logs | J08 `f99576c8686decad`: `/enter?target=ai_native_read&from=evidence_hub` → 05 with Back to Evidence Hub; browser Back / Forward restore 05 |
| Core action / test blocked | final connected-UX acceptance only (QE-J08 Pass line NOT MET on this item). Direct-route tests proceed (A2 §5.2) |
| Existing interface tried | the QuantBT subnav entry (approved additive hunk, `QuantBTSubnav.tsx` +2) |
| Minimum producer change | as in "Minimum hunk"; plus, for F7-16, approval to flip the R2 ledger `unused_capability` rows beyond the append-only rule (non-blocking) |
| Consumer ready | the allowlisted entry resolver (`FE/features/ai-native/AiNativeModule.tsx:187`) with `Back to <origin>` |
| Interim safety | AI Native is reachable from its own routes and the subnav |
| Continues | everything |
| Missing | — |

## F12 · the QuantBT worker aborts a run when control-api is briefly unreachable

| Field | Content |
|---|---|
| Category · owner | OPTIONAL_ENHANCEMENT for this qualification (no core action blocked since DX-344); outside it, a Research worker resilience defect whose priority the owner sets · research worker owner (Bobby or the owner he names) |
| Head · cell · contract | as in the header; internal ingress `/internal/research/progress/*` (`CA/progress-ingress.controller.ts:36-300`) |
| Protected path | `PY/services/research_retained_receipt.py:362-386` (`_post`: a `URLError` / timeout / `OSError` raises `ResearchRetainedReceiptError("P05 private authority is unavailable")`, no retry), called from `retain` at `:152` (`reserve`), `:315` (`seal`), `:339`; worker caller `PY/workers/durable_worker.py:626-627` through `_joined_retention_thread` (frame at `:112`); start-acknowledgement wait `:443-449`. For comparison the progress relay already defers: `PY/services/research_progress_relay.py:114-115` ("false means retry later") |
| Minimum hunk (where) | `PY/services/research_retained_receipt.py:385-386` (the connection-error branch of `_post`); HTTP refusals are already told apart at `:379-384` and should stay terminal |
| Expected | a control-api restart (flag toggle, deploy) of a few seconds does not lose an executing run: the retained-receipt post retries with a bound, or the attempt resumes |
| Observed | the attempt aborts on the refused post; Research fails the run after its lease; it is not resubmitted |
| Repro (redacted) | dev cell only: admit a probe through 04; while its run is RUNNING, `bash $CELL/cell.sh compose restart control-api` (or the env toggle J01 OFF uses); then read the run's progress and `docker logs <cell>-quant-worker-py-1` |
| Receipts / logs | J12 on the e2ef9889 cell `992aa8ad7d520077` (`blocked_by` F12): after the env-flag recreate of control-api, the admitted run reached FAILED under the Research owner. The 45b95065 cell's quant-worker-py log (read-only `docker logs`, 2026-10-29) holds six tracebacks between 2026-10-28T21:22:18Z and 2026-10-29T06:46:09Z with the chain `durable_worker.py:626 _handle_job` → `:112 _joined_retention_thread` → `research_retained_receipt.py:152 retain` → `:386 _post` → `ResearchRetainedReceiptError: P05 private authority is unavailable`, caused by `URLError [Errno 111] Connection refused`. The traceback lines carry no run id, so each cannot be matched to a run from the log alone |
| Core action / test blocked | none in the AI Native scope: the runtime off switch needs no restart, and J12 `a6507cdb3a78b3ff` shows the admitted run COMPLETED while AI Native was off (DX-344). What remains: any env-flag toggle or control-api deploy drops an executing run (manual or AI) |
| Existing interface tried | AI Native side: the no-restart switch `AI_NATIVE_RUNTIME_OFF_FILE` (`config.ts:380-382`, `AN/runtime-switch.ts`); the runbook drains in-flight runs before an env toggle |
| Minimum producer change | a bounded retry with backoff for connection-refused / timeout in `_post`, keyed by the existing reservation identity; or persist the pending post and resume the attempt. Whether control-api's `reserve` / `seal` ingress is idempotent for a repeated post is for the owner to confirm (not checked here) |
| Consumer ready | n/a (AI Native does not call this ingress) |
| Interim safety | runtime off switch; drain before an env toggle (HANDOFF §0.2) |
| Continues | everything; the issue only shows on a control-api restart |
| Missing | a receipt on the 45b95065 cell (its J12 uses the runtime switch by design, so it cannot show F12); the run ids behind the six log tracebacks |
| S12-P11 observation | on the `d2929169` cell (2026-10-29), J10 restarted control-api while its run `rrun_e28ef19e4b5eab2fcb3968d083d88d90` started: the worker logged `ResearchRetainedReceiptError("P05 start lease was not acknowledged")` (`PY/workers/durable_worker.py:449`, 11:39:29Z), the attempt went LEASE_EXPIRED (lease 11:40:44Z, swept 11:45:13Z), the job sat in RETRY_WAIT and the run reached FAILED at about 11:51Z. Meanwhile AI Native pacing deferred the same actor's next dispatches (`PACING_RUN_ACTIVE`, the run still RUNNING to the pacing read), so QF-04-15 and J12 timed out behind it and passed when rerun (DX-358). The start-acknowledgement path is one more place of the same class as `_post` |

## F10a · example template: the fixed `notional` asks for 1 000 × the allocation

| Field | Content |
|---|---|
| Category · owner | OPTIONAL_ENHANCEMENT (docs; no core action blocked). It is a correctness risk on 02 "Start from template": a person who keeps the default gets a COMPLETED run with flat equity · owner of `upgrade/ai_native_loop/examples/` (protected docs path, CLAUDE.md hard rule 1; Bobby or the owner he names) |
| Head · cell · contract | as in the header; p17 profile `p17.imported-signal-notional.v1` |
| Protected path | `upgrade/ai_native_loop/examples/sma_regime_example.py:15` (`"notional": {"kind": "fixed", "value": 1000}`), used at `:40` and returned as `signal_notional = ±notional` at `:46-49`. AI Native ships a byte-identical copy, `packages/contracts/ai-native/templates/sma_regime_example.py` (`cmp` = same bytes), pinned to the upstream example (DX-342) |
| Minimum hunk (where) | `sma_regime_example.py:15`: value `1`, or rename the parameter to `weight` with a one-line comment on the unit; the AI Native copy follows (thanhvuong, after the upstream change) |
| Expected | the example's default sizes within the p17 route: target notional = weight × `alloc_per_trade` 2 000 USD on 20 000 capital, leverage 3 (`PY/workers/research_child.py:1149-1152`) |
| Observed | 1 000 asks for 2 000 000 USD of target notional; DX-342's read-only replay of the J06 pins on the cell's BTCUSDT 1h bars: exposed on 1 198 of 1 560 bars, 1 trade, final equity exactly 20 000; with weight 1, 54 trades, 20 288.8 (the replay is recorded in DX-342, not in a receipt) |
| Repro (redacted) | cell: run QE-J06 with `unitWeight` removed from the draft step (`apps/portal/frontend/e2e/ai-native/real/cell.ts:170-179`) |
| Receipts / logs | J06 on the 8d3a4586 cell `47fa6db3161c3bd7` (template default): baseline COMPLETED, Hub readiness PARTIAL, `INITIAL_EQUITY 20000 · FINAL_EQUITY 20000 · NET_RETURN_FRACTION 0`, exact reuse `REUSE_RUN_NOT_COMPLETED`. J06 on 45b95065 `e6eb0ad7860e51a2` (weight 1): readiness COMPLETE, equity 19 521 → 19 302, exact reuse VERIFIED |
| Core action / test blocked | none (the real specs size by weight 1) |
| Existing interface tried | the person edits the parameter in 02 / 03 before Check |
| Minimum producer change | as in "Minimum hunk" |
| Consumer ready | the 02 template path reads the shipped copy; `unitWeight` (test-only) stops being needed |
| Interim safety | none in the product beyond Hub readiness PARTIAL on the flat run; no UI warning about sizing was checked in this pass |
| Continues | everything |
| Missing | — |

## F10b · Research: publish the unit of `signal_notional` and type an all-refused run

| Field | Content |
|---|---|
| Category · owner | PRODUCER_DATA_GAP (non-blocking) · Research owner (Bobby or the owner he names); routing through codex for the contract text |
| Head · cell · contract | as in the header; p17 profile `CA/imported-alpha.profile.ts:14-30` (no unit field); import / runtime contract `upgrade/STRATEGY_IMPORT_AND_RUNTIME_CONTRACT.md:66-67` ("`signal_notional` → signal column + sizing/cost", no unit) |
| Protected path | `PY/workers/research_child.py:1141-1144` (output accepted as `{schema_version, signal_notional}` only), `:1149-1152` (`signal_notional_endpoint(initial_capital=20_000, leverage=3, alloc_per_trade=2_000)`); the engine-side weight reading (`quantbt/sizing/modes.py`, `scale_signal_notional`) is DX-342's reading of the installed quantbt-engine 1.1.1, which is not in the repo |
| Minimum hunk (where) | one field or sentence in the p17 profile descriptor and in `STRATEGY_IMPORT_AND_RUNTIME_CONTRACT.md` §3; optionally a refused-order count or terminal reason in the run's evidence |
| Expected | (1) the unit is published: `signal_notional` is a weight, target notional = weight × `alloc_per_trade`; (2) a run whose orders are all refused is typed as such, not COMPLETED with flat equity |
| Observed | neither: the unit is not in the profile or the contract, and the template run above completed flat with Hub readiness PARTIAL |
| Repro (redacted) | as F10a |
| Receipts / logs | J06@8d3a4586 `47fa6db3161c3bd7` (as F10a). The earlier Research request ("confirm whether the imported adapter applies signal_notional", `S12_P7_P8.md` §6) is answered by DX-342 and replaced by this one |
| Core action / test blocked | none |
| Existing interface tried | AI Native drafts and specs size by weight 1 (DX-342) |
| Minimum producer change | as in "Minimum hunk" |
| Consumer ready | AI Native shows Hub readiness and typed absences as published; a published unit would be shown beside the parameter |
| Interim safety | Hub readiness PARTIAL marks the flat run as incomplete evidence |
| Continues | everything |
| Missing | whether the engine records refused orders anywhere a Research read could publish (not checked) |

## C1 · codex: record refs on the profiles.read READ_RECEIPT (QE-T063)

| Field | Content |
|---|---|
| Category · owner | OPTIONAL_ENHANCEMENT (a contract field for visibility; no core action blocked) · codex (AI Native contract authority) |
| Head · cell · contract | as in the header; `CA/ai-native/session.contract.ts` READ_RECEIPT (`AiNativeReadReceiptSchema`: operation, group, source kind, ref, completeness, `row_count`, `indirect_evidence`; no list of record refs) |
| Protected path | none: AI Native's own contract, routed through codex because it changes the public receipt schema and the generated types |
| Minimum hunk (where) | an optional, bounded `record_refs` (record id + kind, at most a page) on the READ_RECEIPT of `aiNativeProfileGetV1`, written by `memory.tools.ts` `readProfile` and by `research.diagnose` for the records its packs cite; the receipt card draws them as links to 05 |
| Expected | the person can see which decisions, assessments and observations the agent read, not only how many |
| Observed | the card names the profile revision and (DX-362) the record count; the ids appear nowhere the person can read |
| Repro (redacted) | 05 Save lesson (observation + assessment) and a DEPRIORITIZE decision on alpha A; new session pinned to A; `scenario:read_more` → profiles.read card: revision + count, no ids |
| Receipts / logs | QE-P12-retrieval-prior-evidence (S12-P12 run) |
| Core action / test blocked | none |
| Existing interface tried | the receipt `ref` (alpha + revision) and `row_count`; the tool summary (not drawn on the card: a hi-fi decision, recorded in DX-362) |
| Minimum producer change | as in "Minimum hunk" |
| Consumer ready | `ReceiptCard.tsx` already draws `rows`; a refs list needs one more Kv row |
| Interim safety | the revision on the card equals GET /profiles, so the person can open 05 at that revision |
| Continues | everything |
| Missing | — |

## C2 · codex: a bounded `/api/control/readyz` that names its dependency (QE-T103)

```text
Backend request
- Endpoint/field cần: GET /api/control/readyz (apps/control-api/src/health/health.controller.ts) answers within a bound
  (the pool query with a statement / connect timeout no longer than the probe interval, e.g. 2–3 s), and its 503 body
  reaches the client as the controller writes it: {"status":"not_ready","dependencies":{"postgres":"unavailable"}}.
- Lý do UI / ops: A2 QE-T103 asks for proof that health follows its dependency. On the cell the database paused (stalled)
  leaves readyz unanswered after 20 s; stopped, it answers 503 within 5 s but the global error filter rewrites the body to
  {"error":{"code":"REQUEST_REJECTED","message":"Invalid request."},"request_id":"unknown"}: a 503 that says "invalid
  request" and names no dependency.
- Ảnh hưởng hiện tại: QE-T103 FAIL for this clause (retention, ACL, metrics parts PASS); no AI Native route affected.
- Đề xuất schema: none new; keep the controller's object for ServiceUnavailableException from /api/control/readyz (or
  exempt the health controller from the filter) and add the bound. Re-check: bash cell/ops_check.sh --db-pause, --db-stop.
```

| Field | Content |
|---|---|
| Category · owner | PLATFORM_DEFECT (operations proof; no AI Native action blocked) · codex (control-api platform, outside this branch's scope guard) |
| Head · cell · contract | `a4d0f0fc` on the cell; `health.controller.ts` `ready()` runs `pool.query("SELECT 1")` with no timeout; the app-wide error filter reshapes the 503 |
| Protected path | outside the AI Native scope manifest (control-api platform) |
| Expected | 503 within the bound naming `postgres: unavailable` while the database is stopped or stalled; 200 `ready` after |
| Observed | stalled: no answer within 20 s; stopped: 503 in 5 s with `REQUEST_REJECTED` "Invalid request.", request_id `unknown`; 200 `ready` again once the database is back |
| Repro (redacted) | on the cell: `bash cell/ops_check.sh --db-pause` (docker pause of the cell PostgreSQL for the probe) and `--db-stop` (docker stop / start) |
| Receipts / logs | `receipts/ops-check/a4d0f0fc29b0-db-pause.txt`, `a4d0f0fc29b0-db-stop.txt` (owner-only, cell home) |
| Core action / test blocked | QE-T103 health-dependency clause |
| Interim safety | the compose healthcheck has its own timeout, so a stalled database still marks control-api unhealthy; nothing in AI Native reads readyz |
| Continues | everything |

## C3 · Research frontend: New Run lists every registry page (DX-374)

```text
Frontend request (Research, outside this branch's scope guard)
- Where: FE/research/NewRunRoute.tsx (registry read, line 229 on 9c4d2dcd) and FE/research/alphaImportClient.ts (alphaImportApi).
- Why: New Run reads only the first page of GET /api/v1/research/alphas (200 rows, newest first) and never follows next_cursor.
  Once a workspace holds more than 200 registered versions, older ones, the built-in delta-rsi-polynomial-alpha first, are not
  offered in the Alpha list (the select reads "No registry entry is available for the bound declaration" until the page lands,
  then has no such option). Alpha Import already pages (useAlphaImport "load more"); New Run needs the whole list for its select.
- Effect now: on the cell after three days of real lanes (232 versions in the admin's workspace) qe-p12-concurrent-manual,
  qe-j01 (flag OFF) and the research smoke OFF failed at the Alpha select; no AI Native route is affected.
- Proposal (only a proposal): alphaImportApi.registryAll(workspaceId, maxPages = 25) follows the served next_cursor verbatim until
  it is null; NewRunRoute uses it and declares the list unavailable past the bound instead of calling it complete.
```

| Field | Content |
|---|---|
| Category · owner | PLATFORM_DEFECT (Research frontend) · Research frontend owner (Bobby or named); `apps/portal/frontend/src/research/**` is `read_only` in the AI Native scope manifest, so the fix is not committed on this branch |
| Head · cell · contract | 9c4d2dcd on the cell; registry contract unchanged (`RegistryListResponse.next_cursor` already served) |
| Minimum hunk (where) | `alphaImportClient.ts`: `registryAll(workspaceId?, maxPages = 25)` loops `registry(workspaceId, undefined, cursor)` and returns `{ entries, complete }`; `NewRunRoute.tsx` line 229: `.registryAll(workspaceId)`, `setRegistry(response.entries)`, `declaredUnavailable: response.complete ? [] : ["registry pages past the first 25"]`. Written and tested during S12-P14 (unit test: page-2 alpha listed, cursor sent back verbatim, bound reports incomplete; `newRun.test.tsx` + `newRun.f1.test.tsx` unchanged and passing, 118 tests), then withdrawn by the scope guard (`read_only path`, 3 rows) |
| Expected | the Alpha list offers every version the registry serves for the workspace, whatever its size |
| Observed | 200 entries, `next_cursor` set, the built-in alpha absent; New Run setup cannot bind it |
| Repro (redacted) | register more than 200 versions in one workspace (the real lanes do this over time), open `/research/quantbt/runs/new`, pick Alpha |
| Receipts / logs | 9c4d2dcd closing run: `qe-p12-concurrent-manual`, `qe-j01` OFF, QE-P14-research-smoke OFF (trace of the first: the registry response above) |
| Core action / test blocked | New Run of the built-in alpha in a large workspace |
| Interim safety | none in product; the closing run is repeated on fresh cell volumes; the defect stays listed until the owner lands the hunk |
| Continues | every other New Run path; Alpha Import lists every page with "load more" |

## C4 · Research / codex: additive Evidence Hub fields without blanking the consumer (DX-375, F27)

```text
Backend request (Research contract, outside this branch's scope guard) — @codex
- Endpoint/field: GET /api/v1/quantbt/runs/{run}/evidence, validated in process by ResearchEvidenceHubResponseSchema
  (CA/evidence.contract.ts), which AI Native's evidence reader imports.
- Why: the schema is strict. One additive field (root, metric or availability) gives `unrecognized_keys`, one new metric
  availability or hub readiness value gives `invalid_enum_value`; the reader then answers READ_UNAVAILABLE for the whole hub.
  Nothing is misread (fail closed), but a later additive Research release would blank every AI Native evidence read until
  AI Native is rebuilt against it.
- Effect now: none on the cell (producer and consumer are the same build). Proven with edited copies of a real hub body in
  qe-p15-additive (control-api dist in the cell container).
- Proposal (only a proposal; codex decides): either a consumer read schema that strips unknown keys (passthrough of the
  documented fields) and maps an unknown state to a typed UNKNOWN_STATE cell, or a versioned additive rule on the hub
  (schema_version bump for any new enum value).
```

| Field | Content |
|---|---|
| Category · owner | OPTIONAL_ENHANCEMENT (compatibility) · Research contract owner via codex; `CA/**` is protected |
| Head · cell · contract | f73fdb09 on the cell; `research.evidence-hub` contract unchanged |
| Minimum hunk (where) | none proposed on this branch; the consumer side would only follow the producer's rule |
| Expected | an additive producer field leaves the C06 projection unchanged; an unknown state is carried typed, never read as a known one |
| Observed | additive key → `unrecognized_keys metrics.0.availability`; unknown metric state / readiness → `invalid_enum_value`; READ_UNAVAILABLE |
| Repro | `qe-p15-additive.real-spec.ts` on the cell |
| Receipts / logs | `QE-P15-additive` `e31e7b0ba59847fd` (f73fdb09 cell) |
| Core action / test blocked | none now; future additive Research releases |
| Interim safety | fail closed (READ_UNAVAILABLE, typed); pacing carries an unknown run status verbatim and keeps the slot held |
| Continues | every evidence read on the same build |

---

## C5 · Portal shell: a page that says a module failed (DX-391, F30)

| Field | Content |
|---|---|
| Category · owner | OPTIONAL_ENHANCEMENT (resilience) · Portal shell owner, Research frontend |
| Evidence | `net::ERR_NETWORK_CHANGED` on the cell: two entry assets of `/research/quantbt/ai-native/start` (QE-J12 first attempt on `f774c35f`) and the lazy `ExecuteRoute` chunk after Replay (`qe-p19d-read-nav` first attempt on `86450f04`, `Failed to fetch dynamically imported module`). Each left a blank page for 20–60 s with nothing said |
| Cause | `apps/portal/frontend/src` has no `ErrorBoundary` and no route `errorElement`; a static import that fails stops the entry script before React mounts |
| Minimum change | a boundary around the routes of `app/PortalRoutes.tsx` for lazy chunks; a small inline fallback in `index.html` for the entry script. Both sit outside AI Native scope, so nothing was changed here |
| Expected | the page says a module could not be loaded and offers a reload |

## C6 · Research contract: field rows for `research.read_alpha` and `research.read_run_spec` (DX-441, F71)

| Field | Content |
|---|---|
| Category · owner | OPTIONAL_ENHANCEMENT (coverage) · Research contract owner via codex |
| Evidence | `RAG_COVERAGE_REPORT.md` §10.3: `research.read_alpha` 0 manifest paths, 127 returned; `research.read_run_spec` 11 manifest paths, 66 returned |
| Cause | `quantbt_rag_field_manifest.json` holds only error rows and `$` for `researchAlphaRegistryListV1`, and no rows under `$.requested_spec.*`, because the published schema leaves them opaque |
| Minimum change | publish the response fields of the alpha registry and the requested spec in the contract, then regenerate the manifest |
| Expected | runtime field counts for `alpha_source_version` and `data_requested_spec` read what the tools return |
