# FEATURE_ACTION_TEST_MATRIX notes · counts, MISSING / NO_OP / UNMAPPED lists and QE-T mapping (A2 §7, §17)


| Item | Value |
|---|---|
| package | P1 (QE-0) · P1-D · read-only |
| HEAD | `adaa3b42fcc8f107c78241710679a827c22c183c` (P1 build); statuses regenerated on `1f39275e091240e2e9bcaa8312d95aad418263d8` (S12-A3 closing 3, DX-477) |
| requirement | A2 §7 (§7.2 fields), §9 (00–06), §12.2, §17 |
| rows | 234 in `FEATURE_ACTION_TEST_MATRIX.json` (schema_version `ai-native.qualification-action.v1-proposed`) |
| runtime | nothing run; no service, network or test executed. `status` is `NOT_RUN` on every row; `happy_path_receipt_ref` null everywhere |
| generator | P1 rows were curated by a one-off script outside the branch; from P2 on `FEATURE_ACTION_TEST_MATRIX.json` is the source of truth and is edited in place (validated by `python3 -c` JSON load + the row checks in P9) |

## 1. How the set was built (A2 §7.1 union)

1. **Spec/hi-fi**: every action row of `implementation/ACTION_TRACEABILITY.md` §2 (40 views, 463 labels, spec §5 tables of 00–06) plus A2 §9 checklist items not drawn in hi-fi.
2. **HEAD contract**: all 47 `AiNativeActionIdSchema` ids (session.contract.ts:276), all 36 `AI_NATIVE_TOOL_CATALOG` tools (gateway/policy.ts:175), all 98 controller routes under `/api/v1/quantbt/ai-native` + `/internal/ai-native/analysis` — each appears in at least one row (checked by script).
3. **Shipped FE controls**: six read-only sub-audits inventoried every button/link/tab/input/shortcut/dialog of `apps/portal/frontend/src/features/ai-native/**` (00+shell, 01+chart, 02, 03, 04, 05, 06) with handler status and unit/e2e refs; locators are in `fe_locator`.
4. **Failure/recovery/permission**: SSE reconnect/gap, conflict reload, flag-off panel, 409/422/503 recovery, TTL expiry, stale plan head, auth/CSRF/workspace guard rows.

Shared controls of 01–06 (composer, Activity task controls, chart, provider panel) are single `AI_NATIVE_SHELL` rows whose `numbered_view_locator` lists every view occurrence; per-screen differences are in `notes`.

### Field conventions

- `action_id`: the real `AiNativeActionId` (several joined by `|` when one control family maps to several ids); `null` when the control dispatches no affordance id (Portal analysis create, pure view state, BE-only reads).
- `tool_ids`: real catalog names. `consumer_operation`: real METHOD + path (or NAV target key). `producer_operation`: upstream Research operationId the AI Native op reads or calls.
- `side_effect_kind`: `PolicyEffectClass` value (`CHAT`, `READ_AUTHORIZED`, `CONTEXT_ONLY`, `TASK_CONTROL`, `ANALYZE_BOUNDED`, `PREVIEW_CANDIDATE`, `PROPOSE_CHANGE`, `APPLY_WORKSPACE`, `REGISTER_DRAFT`, `PREPARE_EXPERIMENT`, `APPROVE_DISPATCH`, `RUN_CONTROL`, `ACCEPT_DECISION`, `EXPORT_NEW_PROVIDER`) or `none (view state)`.
- `feature_flag_ref`: `&`-joined config keys of `apps/control-api/src/config.ts`; **every one defaults to `false`** (config.ts:212-370) — enabling the core set in the dev cell is a separate deliverable (A2 §6.2).
- `allowed_actor_test_refs` / `denied_actor_test_refs`: existing control-api tests (`file:line :: title`) matched by title regex and by a quoted action/tool literal in the test body; denied = titles naming an outsider/peer/non-member/401/403/neutral-404. These are **unit/fixture** evidence, not receipts.
- `fixture_or_unit_refs`: FE unit tests + e2e (tagged `[UI_FIXTURE lane: context.route stubs]` — `e2e/ai-native/stubs.ts:602` fulfils every `/api/**`) + up to 6 BE tests. Journey e2e titles are generated per width and written `<id> at {1280|1440|1680}`.
- `blocker_category` after S12: null on a real PASS row; `REAL_LANE_PARTIAL` when a real receipt proves only part of the row (the row stays NOT_RUN); `EXTERNAL_BLOCKED` when the row's main outcome cannot be reached on this cell, its `notes` naming the cause (the row stays NOT_RUN, DX-390).
- `classification`: `MISSING_IMPLEMENTATION` (spec/A2 item, no code) · `NO_OP` (control exists, handler empty or always disabled; `blocker_category` says `BE_MISSING`, `FE_MISSING`, `BY_DESIGN_ROUTED_ELSEWHERE` or `NATIVE_PROVIDER_EXCLUDED`) · `UNMAPPED` (code exists, no test of that control) · `OK_UNIT_ONLY` (code + unit/fixture tests; every real lane NOT_RUN, `blocker_category` `REAL_LANE_NOT_RUN`).
- `fe_test_gap: true` = UI row whose control has no FE unit or e2e test even if BE tests exist.

## 2. Counts

### 2.1 Per screen × class

| screen | MISSING_IMPLEMENTATION | NO_OP | UNMAPPED | OK_UNIT_ONLY | total |
|---|---|---|---|---|---|
| AI_NATIVE_LOOP_MAP | 3 | 0 | 2 | 5 | 10 |
| AI_NATIVE_START | 4 | 2 | 2 | 7 | 15 |
| AI_NATIVE_WRITE | 1 | 1 | 4 | 27 | 33 |
| AI_NATIVE_REFINE | 5 | 3 | 0 | 13 | 21 |
| AI_NATIVE_VERIFY | 4 | 1 | 1 | 19 | 25 |
| AI_NATIVE_READ | 2 | 3 | 0 | 19 | 24 |
| AI_NATIVE_NEXT | 0 | 2 | 2 | 13 | 17 |
| AI_NATIVE_SHELL | 5 | 4 | 2 | 27 | 38 |
| AI_NATIVE_AGENT_GATEWAY | 0 | 0 | 0 | 40 | 40 |
| AI_NATIVE_BACKEND | 0 | 0 | 1 | 10 | 11 |
| **total** | **24** | **16** | **14** | **180** | **234** |

- required_in_core: 209 rows; of them MISSING 20, NO_OP 7, UNMAPPED 8.
- real-lane status at P1 (superseded by the S12 lines below): happy-path real PASS **0 / 234**; denied/recovery real PASS **0**; every row `NOT_RUN` (A2 §7.3: fixture/unit evidence is reported separately and never counts as real PASS).
- S12 P14 (DX-371…374, 2026-10-30): **71 / 236** rows at real PASS and **24** partial, every receipt (78 browser receipts from 49 real spec files, + the provider-OFF receipt) run on fresh volumes of the cell built from `9e9b66fc` (product = `9c4d2dcd`); the a4d0f0fc receipt refs of the earlier rows are rewritten to their 9e9b66fc reruns. New PASS: QF-05-24 review error does not block Evidence / Replay / Compare (QE-J05-agent-actions, across a control-api restart), QF-GW-12 research.read_series (QE-P14-history-paging). New partial: QF-05-04 Open replay (toolbar only), QF-GW-09 research.read_search (typed failure on a fixed-profile run only). Of the rows required in core, 139 are still NOT_RUN (24 partial).
- S12 P13 (DX-364…370, 2026-10-30, superseded by P14): **69 / 236** rows at real PASS and **22** partial, every receipt (72 browser receipts from 44 real spec files, + the provider-OFF receipt) run on the cell built from `a4d0f0fc`; the 5efe9df5 receipt refs of the earlier rows are rewritten to their a4d0f0fc reruns. New PASS: QF-02-13 Rerun · same binding (after a worker crash mid-job, QE-P13-worker-restart), QF-02-14 Cancel analysis attempt (QE-P13-analysis-cancel), QF-03-02 validation FAIL / EXPIRED after reload (EXPIRED half QE-P13b-03-expired-ttl; was partial), QF-05-11 Compare with baseline (QE-P13b-05-baseline-confounded / -intended), QF-GW-41 runtime packs per profile (QE-P13c-T066-run-packs). New partial: QF-GW-37 gateway error protocol (a tool flag off not driven), QF-SH-32 / QF-SH-33 provider select / consent (refusals only: a positive switch needs a second admitted profile).
- S12 P12 (DX-359…363, 2026-10-29, superseded by P13): **64 / 236** rows at real PASS and **20** partial, every receipt (52 browser receipts from 33 real spec files) run on the cell built from `5efe9df5` (the capsule spec rerun after its spec-only fix, DX-363); the d1113d4a receipt refs of the earlier rows are rewritten to their 5efe9df5 reruns. New PASS: QF-SH-14 question expiry (cell on a 90 s TTL, `cell.sh ttl`), QF-GW-19 research.diagnose and QF-GW-35 profiles.read (QE-P12-retrieval-prior-evidence), QF-BE-09 profile + exposures read (was partial). New partial: QF-04-17 Retry dispatch clicked for a pacing-deferred probe (the 503 retry_after state not shown). QF-04-14 notes the driven runner restart (QE-P12-runner-restart).
- S12 P11 (DX-349…358, 2026-10-29, superseded by P12): **60 / 236** rows at real PASS and **20** partial, every receipt (45 browser receipts from 27 real spec files) run on the cell built from `d1113d4a` with analysis in the separate worker (DX-357); the 45b95065 receipt refs of the earlier rows are rewritten to their d1113d4a reruns. New PASS (26): QF-00-07, QF-01-06, QF-02-02, QF-02-04, QF-02-20, QF-03-04, QF-03-11, QF-03-13, QF-04-07 (reuse declared from the composer, DX-349, renders the INCOMPLETE plan with Approve batch disabled), QF-04-10, QF-04-11, QF-04-12, QF-04-13, QF-04-14, QF-04-23, QF-06-03, QF-06-09, QF-06-12, QF-BE-10, QF-SH-05, QF-SH-10, QF-SH-13, QF-SH-15, QF-SH-19, QF-SH-24, QF-SH-31. New partial: QF-03-02 (EXPIRED not reached), QF-05-09 (Accept not driven), QF-06-11 (paging not driven). Of the 209 rows required in core, 149 are still NOT_RUN.
- S12 P10 (DX-339…347, 2026-10-29, superseded by P11): **34 / 236** rows at real PASS and **24** partial, every receipt rerun on the cell built from `45b95065` (the J06 spec rerun after the two spec-only commits `d1ac46d7`, `afcb7d88`). New PASS: QF-04-15 Cancel run (the cell turns `FEATURE_AI_NATIVE_RUN_CANCEL` on, DX-339) and QF-05-08 Request / Retry review (the cell's select hook, DX-340). The three missing implementations of the second recheck are built: the 04 batch composer (DX-345; QF-04-07 stays partial because reuse is not declared from the composer), the 05 assessment UI (DX-346; QF-BE-11 stays partial, the SUPPORTED / CONTRADICTED guard is unit-only) and pan / zoom / timeframe on 02–06 (DX-347; QF-SH-27 real lane blocked by R5). The second-recheck line below is kept as written and is superseded.
- S12-A3 audit closure (DX-480, 2026-11-04): five columns on every row for A3 §16.5 — `owner`, `lane` (the receipt's lane; NONE without a receipt), `expected_observed_ref` (the receipt and its assertion count: the assertions are the expected → observed pairs, the limitation is in the receipt), `missing_clause` (null on PASS), `blocker_ref` (the DX or A3 clause of the disposition); `classification` of QF-00-08 and QF-02-25 refreshed from MISSING_IMPLEMENTATION to OK_UNIT_ONLY (the A3-G Journey hook and the W3A helper plot control exist and have closing-4 receipts); backend code refs stay per operation (`consumer_operation` / `producer_operation`) and per file in `S12_FINAL_SCOPE_AND_IMPACT.md` §2.
- S12-A3 closing 3 (DX-477 / DX-478, 2026-11-04): **232 / 236** rows at real PASS on closing-4 receipts (every `happy_path_receipt_ref` under `receipts/74e9957297d0/`), 0 PARTIAL, 0 BLOCKED, 3 DECISION_RECORDED (never counted as PASS), 1 NATIVE_PROVIDER_EXCLUDED; core 209 / 209; one execution status per row, the disposition apart in `CLOSING_MANIFEST.json`
- S12 P9 second recheck (DX-338, 2026-10-29, superseded by P10): **32 / 236** rows at real PASS and **25** partial (`REAL_LANE_PARTIAL`, row NOT_RUN); six more rows covered only part of their label (QF-04-07, QF-BE-11, QF-SH-35, QF-SH-11, QF-00-03, QF-SH-29). `classification` is the P1 code classification (how the action is implemented and unit-tested, e.g. `OK_UNIT_ONLY`) and is kept as written; the real-lane result is `status` with its receipt in `happy_path_receipt_ref`, so a PASS row with `OK_UNIT_ONLY` is not a contradiction. Missing implementations found by the real lane (no row of their own yet, open items in the hand-off): the 04 batch composer (QF-04-07 / QF-04-0x steps went through the API), the 05 assessment UI (QF-BE-11 was written as "no UI by design"; the spec asks for it, so it is MISSING), pan by drag / wheel and the timeframe switch on 02–06 (QF-SH-27).
- S12 P9 recheck (DX-337, 2026-10-29, superseded by the second recheck): **38 / 236** rows at real PASS and **19** with partial real evidence, receipts rerun on the cell built from `fa03cb8b` (`REAL_LANE_PARTIAL`, row NOT_RUN): 16 rows the P8 update had at PASS cover only part of their label in the receipt and were downgraded (the missing part is named in each row's notes). The P8 line below is kept as written and is superseded.
- S12 P6–P8 update (2026-10-29, superseded by the P9 recheck): **54 / 236** rows at real PASS (3 more carry partial real evidence, `blocker_category` `REAL_LANE_PARTIAL`; a real PASS row has `blocker_category` null) on the cell built from `247c5f18`, each row carrying its receipt id and sha256-16 (`REAL_BROWSER_E2E_REPORT.md`); the counts above are the P1 inventory snapshot and are kept as written.
- rows with at least one denied-actor unit test: 46; with FE test gap: 28.
- §12.2 agent action groups covered by rows: Analysis 10, Analysis/Authoring/Experiment 1, Authoring 10, Batch 10, Control 7, Diagnose 1, Error protocol 2, Evidence/review 3, Experiment 5, General discussion 2, Memory 16, Question 4, Read context 18, Suggestions 1, Usage 2.

## 3. MISSING_IMPLEMENTATION (spec/A2 item, no code) — QF-00-08 and QF-02-25 left this class at DX-480

Target package: P2 (BE/contract rows `BE_MISSING`/`CONTRACT_MISSING`), P3 (FE rows `FE_MISSING`), `PROTECTED_HOOK_NOT_MOUNTED` → Bobby request.

| feature_id | screen | label | spec / view locator | action_id · consumer | blocker | locator / note |
|---|---|---|---|---|---|---|
| QF-00-03 | LOOP_MAP | Discuss → (per-run discuss, picked run_ref carried, ACL run picker) | 00/§5 Discuss →/00-A08,UXB-T011 · 00/landing/4b | `navigation.resolve` · none — no per-run Discuss control | FE_MISSING | — — A2 §9.2: run picker with ACL carrying context; current path is generic 05 cold entry (no run_ref carried). |
| QF-00-07 | LOOP_MAP | Jobs / approvals / attention counts from server on Loop Map | A2 §9.2; 00/§3 · 00/landing/6 | `—` · GET /api/v1/quantbt/ai-native/sessions (SessionCounts has only turns/tasks_active/interactions_awaiting) | CONTRACT_MISSING | — — packages/contracts/generated/ai-native-session.d.ts SessionCounts lacks jobs/approvals/attention; needs session-list projection fields. |
| QF-00-08 | LOOP_MAP | Back to Journey (protected Journey/Registry entry hook) | A2 §9.2 Back về Journey; 01/§5 breadcrumb · 01/empty/1 | `navigation.resolve` · none — RETURN_ORIGINS has no journey origin (state/returnContext.ts:27-35) | PROTECTED_HOOK_NOT_MOUNTED | — — A2: direct entry testable but UX entry integration stays BLOCKED until Journey/Registry hook mounted. |
| QF-SH-13 | SHELL | Interaction cancel (explicit) | A2 §12.2 Question cancel | `interactions.reply` · none — reply schema has only answers/skipped (session.contract.ts:1517) | CONTRACT_MISSING | — — Decide: cancel = tasks.control STOP of the waiting task, or add a cancel reply; document in contract. |
| QF-SH-17 | SHELL | Attachments / ref input on Send (ACL/trust/cutoff/size) | A2 §9.3 attachments; HF-V11-15 · 01-06 composer (01-empty·15, 02-proposal·15, 03-clean·13, 04-review·14, 05-historical·14, 06-lineage·12 …) | `conversation.send` · POST /api/v1/quantbt/ai-native/sessions/:id/messages {attachments[]} (≤8 refs) | FE_MISSING | — — BE accepts attachments (message.service.ts:175); no FE control sends them. |
| QF-SH-23 | SHELL | Identity bar opens source picker | 01..06/§5 identity bar/UXB-T005,T009,01-T12 · 01-empty·5; 02-proposal·4; 03-clean·4; 04-review·4; 05-historical·4; 06-lineage·4 | `context.update` · none — identity bar is static spans (shell/AiNativeShell.tsx:365-371) | FE_MISSING | — — 02/03/06 have a toolbar 'Switch' picker instead (QF-02-21, QF-03-15, QF-06-03). |
| QF-SH-27 | SHELL | Chart range bar 1D…All, Go to date, % and log scale, pan/zoom/timeframe | 01/§5 range bar/UXB-T081,02-A23; A2 §9.9 · 01-template·8 | `context.update` · PATCH /api/v1/quantbt/ai-native/sessions/:id/context (RANGE preset only) | FE_MISSING | StartResearch.tsx:398-412 — Presets FOUND; Go to date / % / log / pan-zoom NOT_FOUND (A2 §9.9 pan/zoom/TF/Go-to). |
| QF-SH-28 | SHELL | Drawing rail (rectangle/trend/fib sketch) | 01/§5 drawing rail/01-T13,UXB-T083 · 01-template·7 | `—` · none | FE_MISSING | — — 01 shows text only (SR:310); 02 has Rectangle hint toggle only. |
| QF-01-02 | START | 'choose data' toolbar button opens data card | 01/§5 choose data/01-T13 · 01-empty·8; 01-agent·4 | `—` · none | FE_MISSING | — — SR:330 static span. |
| QF-01-05 | START | Generic Pin to session / Unpin (any context ref) | 01/§5 Pin to session / Unpin; A2 §9.3 pin/unpin context · 01-template·11 | `context.update` · PATCH /api/v1/quantbt/ai-native/sessions/:id/context {unpin} | FE_MISSING | — — No explicit Unpin control; 'Pinned' click is no-op; manifest pinned list read-only. |
| QF-01-09 | START | Analyze this (formula analysis without alpha/market data) | 01/§5 Analyze this/UXB-T002,01-A01,01-A03,01-T21; A2 §9.3; QE-T013 · 01-agent·10 | `analysis.request` · POST /api/v1/quantbt/ai-native/analyses (FORMULA kind) | FE_MISSING | StartResearch.tsx:458 (NAV 02 only, disabled without data) — 01 row disabled 'no data bound'; formula analysis without data not reachable from UI on 01 (02 form requires a pinned range). |
| QF-01-14 | START | Dock toolbar Check / Update chart / Review changes / Run with QuantBT on 01 | 01/§5 dock toolbar (all disabled with title reason) · 01-empty·10b | `authoring.validate\|preview.request\|experiments.approve` · none — text 'no draft · nothing to check' (SR:845) | FE_MISSING | — — Spec draws them disabled with reasons; FE omits controls (acceptable if spec amended; record as discrepancy). |
| QF-02-25 | WRITE | Inputs editing / plot helper binding | A2 §9.4 Plot helper/binding/Inputs; BR-51 | `—` · none — Inputs dock read-only; helpers NOT_COMPUTED (BR-51) | BE_MISSING | WritePathA.tsx:687-747 — Helper plots need reviewed helper binding (BR-51 open). |
| QF-03-06 | REFINE | Semver conflict on register (duplicate version label) | A2 §9.5 semver conflict; QE-T023 | `alpha.register_draft` · POST /api/v1/quantbt/ai-native/authoring/registrations → upstream semver refusal | FE_MISSING | — — No dedicated next action; generic refusal banner + Problems row only. |
| QF-03-07 | REFINE | Source digest mismatch (VALIDATION_DIGEST_MISMATCH / REGISTRATION_ACK_MISMATCH) | A2 §9.5 digest mismatch | `alpha.register_draft` · typed REVISION_CONFLICT (api/aiNativeRefusal.ts:126,130) | FE_MISSING | — — PARTIAL: mapped to banner; no head reload / next action. |
| QF-03-13 | REFINE | Apply fix / Reject (problem fix proposal) | 03/§5 Apply fix / Reject/UXB-T017,T018,03-A10 · 03-problems·11 | `proposal.apply\|proposal.reject` · POST /api/v1/quantbt/ai-native/proposals/:id/apply/reject (client exists, never called on 03) | FE_MISSING | — — Next line still says 'Apply fix, re-check' (state/refine.ts:136). |
| QF-03-16 | REFINE | Align and re-check (matched plan) | 03/§5 Align and re-check/UXB-T036,03-A19,HF-V11-08 · 03-recover·8 | `experiments.prepare` · none | FE_MISSING | — |
| QF-03-17 | REFINE | Ask a smaller question | 03/§5 Ask a smaller question · 03-recover·9 | `conversation.send` · none | FE_MISSING | — |
| QF-04-05 | VERIFY | Dock 'Run with QuantBT' (same mutation as Approve & run) | 04/§5 Run with QuantBT trong dock/UXB-T041 · 04-review·9 | `experiments.approve` · none — dockLead null (VerifyProbe.tsx:2275) | FE_MISSING | — |
| QF-04-06 | VERIFY | Inline register DRAFT stage (04 stage strip) | 04/§5 register DRAFT/04-A01,UXB-T023 · 04-review·5 | `alpha.register_draft` · none — stage chip view-only; links to 03 | FE_MISSING | — — Stage chips VIEW_STATE (VerifyProbe.tsx:1352); registration=null passed (VP:1007). |
| QF-04-14 | VERIFY | Durable background continuation runner + consent_state / execution_state / runner_presence projection | A2 §9.6 Batch continuation; QE-T036 | `experiments.start_continuation` · none — no backend runner; single continuation.state | BE_MISSING | — — grep runner_presence\|consent_state\|execution_state = 0 hits in control-api; needs runner under existing grant/actor/quota or a protected delegation blocker. |
| QF-04-19 | VERIFY | Stale plan revision (PLAN_HEAD_CONFLICT) recovery | A2 §9.6 stale revision; QE-T027 | `experiments.prepare` · 409 on compile/approve → generic banner only | FE_MISSING | — — BE CAS exists (409 PLAN_HEAD_CONFLICT); 0 grep hits for PLAN_HEAD_CONFLICT in 04 FE. |
| QF-05-13 | READ | Click finding/metric → source context; Back keeps pane/selection/context | A2 §9.7 click finding; QE-T044 | `navigation.resolve` · none | FE_MISSING | — — Result cells/readout rows have no click handler; returnContext not imported by 05. |
| QF-05-14 | READ | Open from / back to Run Library / Lineage (keeps source/run/lane) | A2 §9.7; QE-T044 | `navigation.resolve` · none on 05 (GET /api/v1/quantbt/ai-native/profiles/:alpha/lineage not called) | FE_MISSING | — |

## 4. NO_OP (control rendered, handler empty or always disabled)

Target package: P3 (FE wiring) / P2 when `BE_MISSING`; `BY_DESIGN_ROUTED_ELSEWHERE` rows need a spec decision (remove control, or route) so QE-T048 'không no-op' holds.

| feature_id | screen | label | spec / view locator | action_id · consumer | blocker | locator / note |
|---|---|---|---|---|---|---|
| QF-SH-06 | SHELL | Task control Pause | 01/§5 Activity controls/01-T15,01-T23; A2 §12.2 Control · 01-empty·12b (+02..06 Activity) | `tasks.control` · POST /api/v1/quantbt/ai-native/tasks/:taskId/control {control:PAUSE} — BE answers applied:false PAUSE_NO_DISPATCH_IN_SCOPE | BE_MISSING | screens/StartResearch.tsx:702 (+02/03/05/06 copies) — FE hard-disabled 'no experiment on this branch yet'; message.service.ts:90 NOT_AVAILABLE_IN_ANX01 (only STOP applies). 04 batch Pause uses experiments.pause_dispatch instead. |
| QF-SH-07 | SHELL | Task control Steer (with note) | 01/§5 Activity controls; A2 §12.2 Control · 01-empty·12b | `tasks.control` · POST /api/v1/quantbt/ai-native/tasks/:taskId/control {control:STEER} — BE STEER_NOT_AVAILABLE | BE_MISSING | screens/StartResearch.tsx:703 — No note input; BE message.service.ts:94 refuses. 04 steer is experiments.steer. |
| QF-SH-08 | SHELL | Task control Resume | 01/§5 Activity controls; A2 §12.2 Control · 01-empty·12b | `tasks.control` · POST /api/v1/quantbt/ai-native/tasks/:taskId/control {control:RESUME} — BE RESUME_NOT_AVAILABLE | BE_MISSING | screens/StartResearch.tsx:704; ReadResults.tsx:1326; WriteIndicator.tsx:990 — FE enables when axes.task==PAUSED, but no path ever pauses a task; BE never applies RESUME. |
| QF-SH-09 | SHELL | Task control Branch (Activity) | 01/§5 Activity controls; A2 §12.2 Control · 01-empty·12b | `tasks.control` · POST /api/v1/quantbt/ai-native/tasks/:taskId/control {control:BRANCH} → BRANCH_USE_BRANCHES_CREATE | BY_DESIGN_ROUTED_ELSEWHERE | StartResearch.tsx:713; WriteIndicator.tsx:999; ReadResults.tsx:1335; RefineCandidate.tsx:1305; VerifyProbe.tsx:1989 (NAV 06) — Hard-disabled on 01/02/03/05; 04 navigates to 06; real branch is branches.create on 06 (QF-06-20). |
| QF-01-11 | START | Test this claim (01) | 01/§5 Test this claim/01-T14,HF-V11-31 · 01-agent·9 | `experiments.prepare` · none (no handler on 01) | BY_DESIGN_ROUTED_ELSEWHERE | StartResearch.tsx:457 — Always disabled 'no claim on 01 · a claim comes from an analysis on 02 or a readout on 05'. |
| QF-01-15 | START | Focus (chart focus mode) toolbar | 01/§5 Focus | `—` · none | BY_DESIGN_ROUTED_ELSEWHERE | StartResearch.tsx:356 |
| QF-02-30 | WRITE | Disabled composer rows: Compare with baseline / Keep this / Run this batch / Send to full verification; Indicators; Snapshot | 02/§5 Actions popover | `—` · none (AbsentAction with local reason) | BY_DESIGN_ROUTED_ELSEWHERE | WriteIndicator.tsx:1134-1137,555,576 — Local hard-coded reasons, not server reasons (A2 §9.1 enabled state from backend). |
| QF-03-12 | REFINE | Fix problems CTA | 03/§5 Fix problems · 03-problems·2 | `authoring.validate` · none (action NONE; data-action-id wrongly 'experiments.prepare') | FE_MISSING | RefineCandidate.tsx:641-642 — Always disabled; onCta has no NONE branch; wrong data-action-id attribute. |
| QF-03-19 | REFINE | Update chart on 03 (preview) | 03/§5 dock toolbar | `preview.request` · none (always disabled: runs on 02) | BY_DESIGN_ROUTED_ELSEWHERE | RefineCandidate.tsx:911 |
| QF-03-20 | REFINE | Indicators toolbar (helper plots) | 03 toolbar; BR-51 | `—` · none | BE_MISSING | RefineCandidate.tsx:747 |
| QF-04-22 | VERIFY | Composer placeholders on 04: Quick probe / Find counterexamples / Send to full verification; Steer (Activity) | 04/§5 actions | `—` · none | BY_DESIGN_ROUTED_ELSEWHERE | VerifyProbe.tsx:2236-2238,2011 |
| QF-05-05 | READ | Open in Compare (two runs) | 05/§5 Open in Compare/HF-V11-08; A2 §9.7 Compare · 05-historical·10 | `navigation.resolve` · none (always disabled 'one run bound · Compare needs two') | FE_MISSING | ReadResults.tsx:791 — No second-run binding path; Compare kept/changed/confounded only inside baseline dialog. |
| QF-05-20 | READ | Cancel run on 05 | 05/§5 cancel run/I09 · 05-historical·7c | `research.cancel_run` · none (note text 'Run Progress only') | BY_DESIGN_ROUTED_ELSEWHERE | ReadResults.tsx:1347 |
| QF-05-21 | READ | Dock toolbar Check/Update chart/Review changes disabled; Snapshot; chart brush/legend | 05/§5 dock toolbar/VS-E E11 | `—` · none | BY_DESIGN_ROUTED_ELSEWHERE | ReadResults.tsx:786,721,749 |
| QF-06-10 | NEXT | Provider capsule export (separate refusal, no transport) | A2 §9.8 provider export riêng | `capsules.prepare_export` · POST /api/v1/quantbt/ai-native/capsules/exports (provider target) → typed refusal | NATIVE_PROVIDER_EXCLUDED | — — FE hard-codes WORKSPACE_DOWNLOAD; provider target not selectable; refusal must not block internal list/import. |
| QF-06-16 | NEXT | Composer placeholders on 06: Analyze this / Quick probe / Find counterexamples / Compare / Run this batch / Save lesson; Indicators | 06 actions | `—` · none | BY_DESIGN_ROUTED_ELSEWHERE | NextVersion.tsx:1740-1747,1084 |

## 5. UNMAPPED (code present, no test of that control)

Target package: P4 (tests).

| feature_id | screen | label | spec / view locator | action_id · consumer | blocker | locator / note |
|---|---|---|---|---|---|---|
| QF-00-04 | LOOP_MAP | Explore capabilities | 00/§5 Explore capabilities/00-A06,00-T20 · 00/landing/5; 00/empty/3 | `—` · GET /api/v1/research/quantbt/atlas; GET /api/v1/research/datasets/catalog-v2 | NO_TEST_MAPPING | screens/LoopMap.tsx:132 — 'Alpha declares' / 'Portal admits' cells are static typed absences (LoopMap.tsx:307-321). |
| QF-00-10 | LOOP_MAP | Read again (sessions list / Engine Atlas) | 00/§9 recover | `—` · GET /api/v1/quantbt/ai-native/sessions; GET /api/v1/research/quantbt/atlas | NO_TEST_MAPPING | screens/LoopMap.tsx:188; :304 |
| QF-SH-03 | SHELL | Cmd/Ctrl+Enter send shortcut | A2 §9.3 focus composer; 01/§5 Send · 01-06 composer (01-empty·15, 02-proposal·15, 03-clean·13, 04-review·14, 05-historical·14, 06-lineage·12 …) | `conversation.send` · POST /api/v1/quantbt/ai-native/sessions/:id/messages | NO_TEST_MAPPING | screens/StartResearch.tsx:994-998 — DEFECT: bypasses Send disabled state; dispatcher 'rejected' dropped silently (ConversationStore.tsx:390-393). |
| QF-SH-15 | SHELL | Suggestion interaction (kind=suggestion) never grants approval | A2 §12.2 Suggestions; QE-T028 | `interactions.reply` · POST /api/v1/quantbt/ai-native/interactions/:id/reply | NO_TEST_MAPPING | screens/InteractionCard.tsx — BE: CA-20 S03 'question is never an approval' covers question kind; no test names the suggestion kind; FE renders it via generic InteractionCard. |
| QF-01-03 | START | Toolbar clock buttons / Clear data | 01/§5 Choose data · 01-empty·9 | `context.update` · PATCH /api/v1/quantbt/ai-native/sessions/:id/context | NO_TEST_MAPPING | StartResearch.tsx:335; ChooseDataCard.tsx:66 |
| QF-01-08 | START | Import source (cold Import) from 01 | 01/§5; A2 §9.3 Blank/template/import · 01-empty·11 | `navigation.resolve` · NAV alpha_import via Library dialog only | NO_TEST_MAPPING | shell/LibraryDialog.tsx:81 — No direct 01 Import control; 02 has Import source (QF-02-17). |
| QF-02-02 | WRITE | Reject proposal | 02/§5 Reject · 02-proposal·12; 02-example·8 | `proposal.reject` · POST /api/v1/quantbt/ai-native/proposals/:id/reject | NO_TEST_MAPPING | screens/WritePathA.tsx:996 — No FE click/POST test; no proposal.reject affordance check. |
| QF-02-09 | WRITE | Clear range | 02/§5 range | `context.update` · PATCH /api/v1/quantbt/ai-native/sessions/:id/context (unpin) | NO_TEST_MAPPING | WriteIndicator.tsx:709 |
| QF-02-22 | WRITE | Cold entry: Continue analysis | 02/§5 Continue analysis/VS-A A8,02-A26 · 02-study·7e | `—` · none | NO_TEST_MAPPING | WriteIndicator.tsx:749 |
| QF-02-23 | WRITE | Check (→03) / Run with QuantBT (→04) dock toolbar | 02/§5 dock toolbar/02-T11 · 02-proposal·10b | `navigation.resolve` · NAV ai_native_refine / ai_native_verify (head revision not carried) | NO_TEST_MAPPING | WritePathA.tsx:774,790 — Spec maps to authoring.validate / experiments.approve; FE navigates only, always enabled. Next line link carries head (pa test). |
| QF-04-24 | VERIFY | Ask follow-up (focus composer) | 04/§5 Ask follow-up · 04-review·12 | `conversation.send` · none (focus) | NO_TEST_MAPPING | VerifyProbe.tsx:1798 |
| QF-06-14 | NEXT | Records accept/retract + core approve on 06 | 06 ProfileRecords | `records.accept\|records.retract\|profile_core.approve` · POST /api/v1/quantbt/ai-native/profile-records/:id/accept/retract; POST /api/v1/quantbt/ai-native/profiles/:alpha/core/approve | NO_TEST_MAPPING | ProfileRecords.tsx (NextVersion.tsx:1473-1491) — Covered on 05 (QF-05-09/10), no 06 tests. |
| QF-06-15 | NEXT | Composer 'Keep this, try another direction' / 'Test this claim' / 'Send to full verification' (06) | 06 actions | `drafts.create\|experiments.prepare` · POST /api/v1/quantbt/ai-native/drafts; POST /api/v1/quantbt/ai-native/experiments | NO_TEST_MAPPING | NextVersion.tsx:1739-1746 — 'Keep this' title promises invariants pinned + unexecuted branch; handler only creates child draft. 'Send to full verification' = prepare (not New Run resolver). |
| QF-BE-01 | BACKEND | Ops metrics | A2 §14.5 Ops; QE-T103 | `—` · GET /api/v1/quantbt/ai-native/ops/metrics | NO_TEST_MAPPING | — |

## 6. FE test gaps inside OK_UNIT_ONLY rows (BE tested, UI control never clicked)

QF-00-06, QF-02-11, QF-04-01

## 7. Defects and discrepancies found while inventorying (not classes; feed P3/P4)

- Cmd/Ctrl+Enter bypasses the Send disabled state; a dispatcher `rejected` outcome is dropped silently (StartResearch.tsx:994; ConversationStore.tsx:390) — QF-SH-03.
- Ask/Build and 01 data/clock/range picks set local state before `context.update`; a rejected update reverts or stays shown without a reason (ConversationStore.tsx:424; StartResearch.tsx:182-199) — QF-SH-04, QF-01-01.
- STOP/RESUME silently no-op when `snapshot.selected.task_id` is null (ConversationStore.tsx:462) — QF-SH-05.
- BE `tasks.control` applies only STOP; PAUSE/RESUME/STEER return `*_NOT_AVAILABLE` (message.service.ts:90-95); FE Resume is enabled on `axes.task==PAUSED`, a state nothing produces — QF-SH-06..08.
- `EvidenceCard.tsx:91` links to the server's `card.open_path` string, against the routes.ts allowlist rule — QF-SH-38.
- Navigations bypassing `navigation.resolve` affordance: Loop Map links, 05 OpenFocusButton rows, 04 Branch, 02 Check/Run with QuantBT — QF-00-01, QF-05-22, QF-SH-09, QF-02-23.
- Writes that skip a published affordance (absent = enabled): 02 Apply/Update chart/Reject/Undo/Save/Blank/Template, 03 Test parity/Branch to edit/Register click, 04 cold Prepare + header Check plan, 06 Create next draft + picker child — rows QF-02-01..07,-19; QF-03-04,-09,-14; QF-04-01,-02; QF-06-03.
- 03 'Fix problems' wrapper carries `data-action-id="experiments.prepare"` (RefineCandidate.tsx:641) — QF-03-12.
- 03 and 04 'Send to full verification' / 'Review setup' do not carry the registered version to New Run (`ref: null`; 'binding not carried · VD-F04-1') — QF-03-18, QF-04-21.
- 00 Resume carries no `view_context_id` (new `view-<uuid>` per mount, WorkspaceStore.tsx:127) — QF-00-05.
- 04 selection POST has no idempotency key / in-flight guard (VerifyProbe.tsx:719-736) — QF-04-18.
- 04 batch without pause/resume rows falls back to probe copy 'single probe · …' (VerifyProbe.tsx:2023) — QF-04-11.
- 05 Actions 'Save lesson' opens nothing while readout not yet read; decision radio enabled when `decisions.create` affordance absent — QF-05-06, QF-05-07.
- 06 'Keep this, try another direction' promises pinned invariants + unexecuted branch but only creates a child draft; Branch copy says 'pins carried' vs A2 'child cursor/pins not inherited' — QF-06-15, QF-06-13.
- 06 Export capsule only reachable from a PROPOSED decision card; capsule pagination forward-only — QF-06-09, QF-06-11.
- `screens/MarketPane.tsx` is dead code (imported nowhere); `MarketResolver` renders on 02 only.
- Stale test title: refineCandidate.test.tsx 'keeps Prepare experiment disabled in this wave with the NOT_AVAILABLE_IN_WAVE reason' while the path is live.
- Sub-audit claim corrected: e2e stubs are installed with `context.route` (BrowserContext), header says page.route — either way UI_FIXTURE lane only (A2 §11.1); no real browser lane exists at HEAD.

## 8. QE-T001…T108 → existing evidence (reuse candidates) vs new tests

> P1 inventory, kept as written. The current status of every QE-T row is `QE_T_REGISTER.md` (S12 P9).

`need`: **NEW** = no evidence in the required lane; **REUSE_PARTIAL** = unit/fixture/process evidence reusable as the contract half (same semantics) — the real lane letters (D/W/B/Q/A/O) still need a run on the final HEAD/cell; **PROCESS** = refresh the named artefact on the final candidate. No row is PASS from this document.

| QE-T | lanes (A2 §17) | need | reuse candidates at adaa3b42 | matrix rows |
|---|---|---|---|---|
| QE-T001 | I | PROCESS | upgrade/ai_native_loop/implementation/START_RECEIPT.md; CA-01 (FAIL: full-range guard 7818d563…5939a3a5) | — |
| QE-T002 | I | PROCESS | upgrade/ai_native_loop/implementation/RUNTIME_INVENTORY.md; apps/control-api/test/ai-native-s11-c3-boots.spec.ts (REAL bindings boot) | QF-GW-* |
| QE-T003 | I+D+B | NEW | apps/control-api/test/ai-native-flag-off.spec.ts (22 flags default false); apps/control-api/test/ai-native-s11-c3-smoke.spec.ts; upgrade/ai_native_loop/implementation/DEV_CELL_MANIFEST.md | QF-SH-31 |
| QE-T004 | D+B+F | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-k2-devcell.spec.ts (researcher negative rows, NOT_RUN offline); apps/control-api/test/ai-native-s11-c3-boots.spec.ts '401/403 CSRF' | QF-BE-10 |
| QE-T005 | D+Q+B | REUSE_PARTIAL | apps/control-api/test/ai-native-analysis.spec.ts 'pages bars … gap'; apps/portal/frontend/e2e/ai-native/vs-a.spec.ts (fixture) | QF-02-10, QF-02-11 |
| QE-T006 | I+Q | PROCESS | upgrade/ai_native_loop/implementation/COMPATIBILITY_MATRIX.md; apps/control-api/test/ai-native-s11-k4.spec.ts (worker version gate) | — |
| QE-T007 | Q+B | NEW | CA-23 (manual regression, fixture half); upgrade/ai_native_loop/implementation/phase-reports/S11_CA23_RESULT.md | — |
| QE-T008 | Q+B | NEW | apps/control-api/test/ai-native-authoring.spec.ts (gates via port, fixture); apps/portal/frontend/e2e/ai-native/vs-b-fixture.spec.ts | QF-03-01, QF-03-04, QF-02-20 |
| QE-T009 | D+Q+B | NEW | CA-12 NOT_RUN (journey B 1/0/7 blocked) | QF-04-02, QF-04-04 |
| QE-T010 | Q+W | NEW | apps/control-api/test/ai-native-s11-c3-boots.spec.ts 'real worker → ingress' (local runner) | QF-BE-02 |
| QE-T011 | Q+B | NEW | apps/portal/frontend/src/features/ai-native/__tests__/readResults.test.tsx 'available · C06 PRESENT verbatim'; apps/control-api/test/ai-native-readers-1.spec.ts | QF-05-01, QF-05-02 |
| QE-T012 | Q+B | NEW | apps/control-api/test/ai-native-readers-1/2.spec.ts read_split/read_search/read_freeze (FIXTURE) | QF-GW-08..10 |
| QE-T013 | D+W+B | REUSE_PARTIAL | apps/control-api/test/ai-native-analysis.spec.ts 'runs a FORMULA job (no binding)'; CA-02 | QF-01-09 (FE missing), QF-02-12 |
| QE-T014 | D+W+B | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-c3-boots.spec.ts 'POST analyses → outbox → real worker'; apps/portal/frontend/e2e/ai-native/vs-a.spec.ts | QF-02-10, QF-02-12 |
| QE-T015 | D+W+B | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-f2.spec.ts; apps/portal/frontend/src/features/ai-native/__tests__/writeIndicator.test.tsx counterexamples | QF-02-16 |
| QE-T016 | D+B | REUSE_PARTIAL | CA-07; apps/control-api/test/ai-native-s11-q1.spec.ts 'CA-07 a peer reads the workspace draft…' | QF-02-18 |
| QE-T017 | D+B | REUSE_PARTIAL | CA-03; apps/control-api/test/ai-native-s11-b1.spec.ts 'offers Import source'; apps/portal/frontend/e2e/ai-native/vs-s11f2.spec.ts s11f2-import | QF-02-20 |
| QE-T018 | D+B | REUSE_PARTIAL | CA-03 (version_label is the revision's own); apps/control-api/test/ai-native-s11-b1.spec.ts | QF-03-04 |
| QE-T019 | D+Q+B | REUSE_PARTIAL | CA-04; apps/control-api/test/ai-native-s11-q1.spec.ts 'CA-04 Q1-D1'; apps/portal/frontend/src/features/ai-native/__tests__/s11B5.test.tsx plan inputs | QF-03-11, QF-04-02 |
| QE-T020 | D+B+F | REUSE_PARTIAL | apps/control-api/test/ai-native-drafts.spec.ts (apply/restore/STALE); apps/portal/frontend/src/features/ai-native/__tests__/writeIndicatorPathA.test.tsx | QF-02-01, QF-02-02, QF-02-04, QF-02-07 |
| QE-T021 | W+Q+B | NEW | apps/control-api/test/ai-native-s11-b3.spec.ts (preview loader); apps/portal/frontend/src/features/ai-native/__tests__/s11LivePreview.test.ts | QF-02-05, QF-02-06 |
| QE-T022 | D+Q+B | REUSE_PARTIAL | CA-05; apps/control-api/test/ai-native-s11-b1.spec.ts 'reads FAIL and EXPIRED again'; apps/portal/frontend/e2e/ai-native/vs-s11f2.spec.ts s11f2-check-reload | QF-03-02 |
| QE-T023 | Q+B+F | NEW | apps/control-api/test/ai-native-authoring.spec.ts 'duplicate click … one reg_' | QF-03-05, QF-03-06 (MISSING) |
| QE-T024 | D+Q+B | REUSE_PARTIAL | apps/portal/frontend/src/features/ai-native/__tests__/nextVersion.test.tsx 'creates a child draft from a never-run source'; apps/portal/frontend/e2e/ai-native/vs-d.spec.ts | QF-06-03, QF-06-04 |
| QE-T025 | D+B | REUSE_PARTIAL | CA-11; apps/control-api/test/ai-native-experiments.spec.ts compile READY | QF-04-01, QF-04-02 |
| QE-T026 | D+B | REUSE_PARTIAL | CA-11; apps/control-api/test/ai-native-experiments.spec.ts | QF-04-03 |
| QE-T027 | D+B+F | REUSE_PARTIAL | apps/control-api/test/ai-native-experiments.spec.ts 'compare-and-sets the plan head … PLAN_HEAD_CONFLICT' | QF-04-19 (FE MISSING) |
| QE-T028 | A+D+B | REUSE_PARTIAL | CA-20 (S03 question never approval); apps/control-api/test/ai-native-gateway.spec.ts 'asks a question … without granting compute (HF-V1-07)' | QF-SH-11, QF-SH-15 |
| QE-T029 | D+Q+B | NEW | apps/portal/frontend/src/features/ai-native/__tests__/verifyProbe.test.tsx 'intent (no run) → poll → running with the 202 run id' | QF-04-04 |
| QE-T030 | D+Q+F | REUSE_PARTIAL | apps/control-api/test/ai-native-experiments-faults.spec.ts 'F2 same idempotency key, other body → 409' | QF-04-23 |
| QE-T031 | D+Q+B+F | REUSE_PARTIAL | apps/control-api/test/ai-native-experiments-faults.spec.ts F3; apps/portal/frontend/src/features/ai-native/__tests__/verifyProbe.test.tsx double click | QF-04-23 |
| QE-T032 | D+Q+F | REUSE_PARTIAL | CA-13; apps/control-api/test/ai-native-dispatch.spec.ts 'anything unlisted is OUTCOME_UNKNOWN, never a retry' | QF-04-16 |
| QE-T033 | D+Q+B | REUSE_PARTIAL | CA-14; apps/control-api/test/ai-native-batch*.spec.ts reuse | QF-04-03 |
| QE-T034 | D+Q+B | REUSE_PARTIAL | CA-14; apps/portal/frontend/src/features/ai-native/__tests__/verifyBatch.test.tsx; apps/portal/frontend/e2e/ai-native/vs-c.spec.ts | QF-04-07, QF-04-08 |
| QE-T035 | D+Q+B+F | REUSE_PARTIAL | apps/control-api/test/ai-native-batch-faults.spec.ts C1…C9; apps/control-api/test/ai-native-s11-q1.spec.ts CA-14 steer | QF-04-10, QF-04-12 |
| QE-T036 | D+Q+B+F | NEW | no background runner (QF-04-14 MISSING); page-driven only | QF-04-13, QF-04-14 |
| QE-T037 | D+B | REUSE_PARTIAL | apps/portal/frontend/src/features/ai-native/__tests__/screens.test.tsx Loop Map; apps/portal/frontend/e2e/ai-native/a11y.spec.ts screen 00 (Tab only) | QF-00-01..07 (QF-00-03, -07 MISSING) |
| QE-T038 | D+A+B | REUSE_PARTIAL | apps/portal/frontend/src/features/ai-native/__tests__/s11F1.test.tsx brief; apps/portal/frontend/src/features/ai-native/__tests__/screens.test.tsx draft; apps/portal/frontend/e2e/ai-native/vs-s11f.spec.ts | QF-01-05 (MISSING), QF-01-06, QF-SH-19 |
| QE-T039 | D+W+B | REUSE_PARTIAL | apps/portal/frontend/src/features/ai-native/__tests__/writeIndicator*.test.tsx; apps/portal/frontend/e2e/ai-native/vs-a.spec.ts | QF-02-* |
| QE-T040 | Q+B | NEW | apps/portal/frontend/src/features/ai-native/__tests__/refineCandidate.test.tsx; apps/portal/frontend/e2e/ai-native/vs-b-fixture.spec.ts | QF-03-* |
| QE-T041 | D+Q+B | NEW | apps/portal/frontend/src/features/ai-native/__tests__/verifyProbe/verifyBatch.test.tsx; apps/portal/frontend/e2e/ai-native/vs-c.spec.ts | QF-04-* |
| QE-T042 | Q+B | NEW | apps/portal/frontend/src/features/ai-native/__tests__/readResults/readout.test.tsx | QF-05-02, QF-05-05 (NO_OP), QF-05-11 |
| QE-T043 | D+B | REUSE_PARTIAL | apps/portal/frontend/src/features/ai-native/__tests__/nextVersion.test.tsx; apps/portal/frontend/src/features/ai-native/__tests__/s11B4.test.tsx; apps/portal/frontend/e2e/ai-native/vs-d.spec.ts | QF-06-* |
| QE-T044 | D+Q+B | NEW | apps/portal/frontend/src/features/ai-native/__tests__/s11A1.test.tsx 'Back to Evidence Hub' | QF-05-13, QF-05-14 (MISSING), QF-00-09 |
| QE-T045 | W+Q+B | NEW | apps/portal/frontend/src/features/ai-native/__tests__/chartAdapter.test.tsx | QF-SH-25..27 |
| QE-T046 | B | REUSE_PARTIAL | apps/portal/frontend/e2e/ai-native/a11y.spec.ts 'zoom 200% · screen *'; CA-10 widths 1280/1440/1680 (fixture) | all UI rows |
| QE-T047 | B | REUSE_PARTIAL | apps/portal/frontend/e2e/ai-native/a11y.spec.ts axe/dialogs; upgrade/ai_native_loop/implementation/evidence/browser/s11-final/a11y-screens.json | all UI rows |
| QE-T048 | I+B | NEW | this matrix: 24 MISSING + 16 NO_OP + 14 UNMAPPED must reach 0 or scoped | all |
| QE-T049 | A+D | REUSE_PARTIAL | CA-20/22; apps/control-api/test/ai-native-bridge-conformance.spec.ts; apps/control-api/test/ai-native-s11-k3-bridge.spec.ts | QF-GW-38 |
| QE-T050 | A+D+B | REUSE_PARTIAL | CA-20; apps/control-api/test/ai-native-gateway.spec.ts chat stream | QF-SH-01, QF-GW-38 |
| QE-T051 | A+Q+B | NEW | apps/control-api/test/ai-native-readers-1/2.spec.ts (FIXTURE/REAL readers in-process) | QF-GW-01..18 |
| QE-T052 | A+D | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-k1.spec.ts; apps/control-api/test/ai-native-s11-k4.spec.ts diagnose guidance | QF-GW-19 |
| QE-T053 | A+D+B | REUSE_PARTIAL | CA-20 S03; apps/control-api/test/ai-native-gateway.spec.ts HF-V1-07 | QF-SH-11 |
| QE-T054 | A+D+B+F | REUSE_PARTIAL | apps/portal/frontend/src/features/ai-native/__tests__/s11K2Expired.test.tsx; apps/control-api/test/ai-native-s11-k2.spec.ts | QF-SH-14, QF-SH-13 (MISSING cancel) |
| QE-T055 | A+D+Q+B | NEW | apps/control-api/test/ai-native-drafts.spec.ts propose_change catalog | QF-GW-25, QF-02-01 |
| QE-T056 | A+D+Q+B | NEW | apps/control-api/test/ai-native-batch.spec.ts / experiments.spec.ts DRAFT plan | QF-GW-28, QF-04-04 |
| QE-T057 | A+D+F | REUSE_PARTIAL | apps/control-api/test/ai-native-gateway.spec.ts; apps/control-api/test/ai-native-tool-schemas.spec.ts; apps/control-api/test/ai-native-bridge-conformance.spec.ts | QF-GW-37 |
| QE-T058 | A+D+Q+F | REUSE_PARTIAL | apps/control-api/test/ai-native-batch-faults.spec.ts W4; apps/control-api/test/ai-native-experiments-faults.spec.ts | QF-GW-40 |
| QE-T059 | A+D+B+F | REUSE_PARTIAL | CA-21; apps/portal/frontend/src/features/ai-native/__tests__/readout.test.tsx FAILED_PROVIDER | QF-05-08, QF-05-24 |
| QE-T060 | I+A+D | REUSE_PARTIAL | CA-22; apps/control-api/test/ai-native-s11-k3-live.spec.ts (live checks NOT_RUN) | QF-GW-38 |
| QE-T061 | I+D+Q | PROCESS | upgrade/ai_native_loop/implementation/quantbt_rag_field_manifest.json; upgrade/ai_native_loop/implementation/RAG_COVERAGE_REPORT.md; CA-16 | — |
| QE-T062 | D+Q | REUSE_PARTIAL | apps/control-api/test/ai-native-rag*.spec.ts; apps/control-api/test/ai-native-readers-1.spec.ts list_runs pages | QF-GW-06 |
| QE-T063 | D+Q | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-k1.spec.ts diagnose (failed/rejected runs) | QF-GW-19 |
| QE-T064 | D+Q | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-f1.spec.ts baseline comparability | QF-05-11 |
| QE-T065 | I+D | REUSE_PARTIAL | CA-17; apps/control-api/test/ai-native-s11-c1.spec.ts loader | — |
| QE-T066 | I+D+Q | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-c1.spec.ts; apps/control-api/test/ai-native-s11-k4.spec.ts | — |
| QE-T067 | D+F | REUSE_PARTIAL | CA-09; apps/control-api/test/ai-native-s11-e1.spec.ts cutoff refusal | QF-SH-37 |
| QE-T068 | D+B+F | REUSE_PARTIAL | CA-09/18; apps/control-api/test/ai-native-s11-q1.spec.ts CA-09 branch scope | QF-06-13, QF-SH-37 |
| QE-T069 | A+D | REUSE_PARTIAL | apps/control-api/test/ai-native-context.spec.ts compaction; apps/control-api/test/ai-native-benchmark.spec.ts | QF-BE-04 |
| QE-T070 | D+Q+F | REUSE_PARTIAL | CA-19; apps/control-api/test/ai-native-s11-e1.spec.ts evidence cache | QF-GW-02 |
| QE-T071 | I+D+A | REUSE_PARTIAL | CA-19; apps/control-api/test/ai-native-usage-v2.spec.ts; apps/control-api/test/ai-native-benchmark.spec.ts 'unknown never 0' | QF-GW-39 |
| QE-T072 | I+D+A | REUSE_PARTIAL | apps/control-api/test/ai-native-benchmark.spec.ts; apps/control-api/test/ai-native-rag-eval.spec.ts; upgrade/ai_native_loop/implementation/COST_AND_RAG_BENCHMARK.md | — |
| QE-T073 | D+B+F | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-k3.spec.ts revoke TTL; apps/control-api/test/ai-native-experiments-faults.spec.ts F12 | QF-BE-10 |
| QE-T074 | D+B+F | REUSE_PARTIAL | apps/control-api/test/ai-native-ref-access.spec.ts; apps/control-api/test/ai-native-s11-c4-governor.spec.ts T092 | QF-BE-10, QF-SH-35 |
| QE-T075 | D+B+F | REUSE_PARTIAL | CA-08; apps/control-api/test/ai-native-s11-k3.spec.ts import NOT_READABLE | QF-06-12 |
| QE-T076 | A+D+F | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-k3.spec.ts EGRESS_POLICY_DENIED; apps/portal/frontend/src/features/ai-native/__tests__/provider.test.tsx | QF-SH-33 |
| QE-T077 | W+F | NEW | CA-15 (fixture); Linux target-OS negative sandbox not run | QF-BE-02 |
| QE-T078 | W+O | NEW | CA-15; Darwin skips are not Linux proof | QF-BE-02 |
| QE-T079 | W+D+F | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-k4.spec.ts WORKER_VERSION_UNSUPPORTED | QF-BE-02 |
| QE-T080 | W+D+F | REUSE_PARTIAL | apps/control-api/test/ai-native-analysis.spec.ts lease/terminal-once | QF-BE-02 |
| QE-T081 | W+D+F | REUSE_PARTIAL | apps/control-api/test/ai-native-analysis.spec.ts 'fenced and terminal-once'; apps/portal/frontend/src/features/ai-native/__tests__/s10Live.test.tsx cancel | QF-02-14 |
| QE-T082 | Q+D+O | NEW | apps/control-api/test/ai-native-s11-c4-governor.spec.ts (AI side only) | — |
| QE-T083 | Q+W+O | NEW | apps/control-api/test/ai-native-load.spec.ts; apps/portal/frontend/e2e/ai-native/load-client.spec.ts (CLIENT_COST_STUB) | — |
| QE-T084 | I+D+B+F | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-k2-devcell.spec.ts 'no token is printed'; apps/portal/frontend/e2e/ai-native/fonts-routes.spec.ts T097 | — |
| QE-T085 | D+B+F | REUSE_PARTIAL | apps/portal/frontend/src/features/ai-native/__tests__/eventStream.test.tsx; apps/control-api/test/ai-native-session*.spec.ts events | QF-SH-29 |
| QE-T086 | A+D+B+F | NEW | apps/control-api/test/ai-native-s11-c2.spec.ts alpha switch (CA-18) | QF-SH-24 |
| QE-T087 | D+W+B+F | NEW | apps/control-api/test/ai-native-gateway.spec.ts 'waits durably' | QF-SH-11, QF-SH-29 |
| QE-T088 | D+Q+B | NEW | apps/portal/frontend/src/features/ai-native/__tests__/readResults.test.tsx recover | QF-05-24 |
| QE-T089 | Q+B+F | REUSE_PARTIAL | apps/portal/frontend/src/features/ai-native/__tests__/readResults.test.tsx 409 lane_state; apps/control-api/test/ai-native-readers-1.spec.ts lane conflict | QF-05-03 |
| QE-T090 | D+Q+F | REUSE_PARTIAL | apps/control-api/test/ai-native-s11-k2.spec.ts (A: 7.3c side-effect reads) | QF-GW-15 |
| QE-T091 | D+Q+B | REUSE_PARTIAL | apps/control-api/test/ai-native-flag-off.spec.ts; apps/portal/frontend/e2e/ai-native/fonts-routes.spec.ts flag off | QF-SH-31 |
| QE-T092 | I+D | REUSE_PARTIAL | apps/control-api/test/ai-native-upgrade.db.spec.ts | — |
| QE-T093 | I+D+Q | REUSE_PARTIAL | apps/portal/frontend/src/features/ai-native/__tests__/unknownEnum.test.tsx; apps/control-api/test/ai-native-session.contract.spec.ts | — |
| QE-T094 | Q+B | NEW | CA-23 fixture half; manual smoke same cell not run | — |
| QE-T095 | I | PROCESS | upgrade/ai_native_loop/implementation/evidence/lanes/R1-kernel-and-protected.mac.json | — |
| QE-T096 | I+D+O | PROCESS | upgrade/ai_native_loop/implementation/phase-reports/S11_CA23_REGRESSION_PLAN.md | — |
| QE-T097 | B+Q | NEW | apps/portal/frontend/e2e/ai-native/stubs.ts proves fixture lane only (context.route); no real lane | all UI rows |
| QE-T098 | I | PROCESS | upgrade/ai_native_loop/implementation/acceptance/acceptance_matrix.v1.json lane labels | — |
| QE-T099 | I | PROCESS | rerun on final candidate | — |
| QE-T100 | I | PROCESS | skip/todo inventory | — |
| QE-T101 | I | PROCESS | upgrade/ai_native_loop/implementation/evidence/lanes/R1-scope-guard.range.mac.json; DX-298 | — |
| QE-T102 | D+O | REUSE_PARTIAL | upgrade/ai_native_loop/implementation/BACKUP_RESTORE_DRILL_BR110.md | — |
| QE-T103 | D+W+O | REUSE_PARTIAL | upgrade/ai_native_loop/implementation/OPS_METRICS_BR108.md; apps/control-api/test/ai-native-s11-c3-metrics.spec.ts | QF-BE-01 |
| QE-T104 | I+O | PROCESS | upgrade/ai_native_loop/implementation/ACCEPTANCE_AND_RUNBOOK.md | — |
| QE-T105 | I | PROCESS | Draft PR not opened (no gh); body in tmp/ai-native-impl/pr/ | — |
| QE-T106 | I+B | NEW | this matrix (P1D) is the mapping; real positive browser paths all NOT_RUN | all |
| QE-T107 | I | PROCESS | upgrade/ai_native_loop/implementation/UPSTREAM_PROPOSALS.md; upgrade/ai_native_loop/implementation/INTEGRATION_GAPS.md | — |
| QE-T108 | I | PROCESS | upgrade/ai_native_loop/implementation/HANDOFF_TO_BOBBY_PRE_PROVIDER.md (MODULES_READY_WITH_EXTERNAL_BLOCKERS at P1; superseded: §0 says IN_SCOPE_WORK_REMAINS since S12 P9) | — |

Totals: NEW 30 · REUSE_PARTIAL 64 · PROCESS 14 (108).

## 9. Limits of this pass

- Test refs are matched by title regex and by a quoted action/tool literal in the test body; they show *where* coverage lives, not that the assertion is sufficient. P4 should confirm each before reuse.
- FE control locators come from six sub-audits (line numbers at HEAD adaa3b42); a row's `fe_locator` names the main occurrence, `notes` the variants.
- `required_in_core` follows A2 §2.3/§9: core = every 00–06 research action, agent action group and recovery path; `false` only for decorative/secondary controls, ops reads and the provider export (native provider excluded per A2 §2.2).
