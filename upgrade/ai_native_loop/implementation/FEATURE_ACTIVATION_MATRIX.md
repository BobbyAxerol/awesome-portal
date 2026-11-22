# FEATURE_ACTIVATION_MATRIX · flags, capabilities and actors for the core (A2 §2.3, §6.2, §6.3)


```text
author:     P1-C (read-only qualification agent)
head:       adaa3b42fcc8f107c78241710679a827c22c183c (checkout s12)
authority:  A2 §2.1, §2.3, §6.2, §6.3, §13.7 (AI_NATIVE_LOOP_QUANTBT_REAL_E2E_FULL_FEATURE_ACCEPTANCE_V1_1_A2_VI.md)
method:     every flag, setting, guard, refusal code and test title was read from code at HEAD. Nothing was run: no service, no
            test, no network. "UNVERIFIED" = deduced from code, never observed running.
paths:      CFG = apps/control-api/src/config.ts · AN = apps/control-api/src/ai-native · T = apps/control-api/test ·
            FE = apps/portal/frontend/src/features/ai-native · RS = apps/control-api/src/research
```

## 0. Summary

| Item | Count | Source |
|---|---|---|
| AI Native feature flags (`FEATURE_AI_NATIVE*`) | 22, all default `"false"` | CFG:212-370; asserted by T/ai-native-flag-off.spec.ts:304 "lists the 22 flags in config.ts order, every one defaulting to false" |
| AI Native settings (`AI_NATIVE_*`) | 28 | CFG:229-375 |
| Research flags in control-api | 26, all default `"false"` | CFG:88-208 |
| Research flags AI Native depends on | 15 (5 hard + 10 soft reader deps) | §3 below |
| Portal-side producer flags (`PORTAL_FEATURE_RESEARCH_*`) the cell needs | 4 | deploy/compose.research-progress.yaml:92-102 |
| Other flags AI Native needs | 1: `FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES` | CFG:454, an execution-owned flag; only route to real bars for analysis |
| AI Native flags that are REQUIRED_CORE | 16 | §2 |
| NOT_ENABLED_BY_CONTRACT | 2: `FEATURE_AI_NATIVE_PROVIDER_ADAPTER` (native adapter), `FEATURE_AI_NATIVE_RUN_CANCEL` (owner decision, CFG:296-300) | §2 |
| TEST_ONLY / dev-only | 4: `FIXTURE_BRIDGE` (the test-adapter path), `FIXTURE_EVIDENCE`, `FIXTURE_RUNS`, `ANALYSIS_LOCAL_RUNNER` | §2 |
| Required-core actions disabled only because AI Native backend is unwritten | 1 code stub: `tasks.control` RESUME / PAUSE / STEER (AN/message.service.ts:90-95). Plus 3 deploy-wiring gaps that keep core actions dark in a compose cell (D1–D3, §1). | §6 |

`ai-native-flag-off.spec.ts` is the only boot test of the whole matrix: 23 boots, 98 mounted routes (T/ai-native-flag-off.spec.ts:289-443). Inter-flag dependencies are not boot-validated, except the provider pair (CFG:648-653). Every other dependency is a runtime guard chain: 404 before the session guard, or a typed tool refusal.

## 1. Findings that block a real E2E cell (read before §2)

| # | Finding | Evidence | Column (A2 §2.1) |
|---|---|---|---|
| D1 | **No compose path sets any AI Native flag or setting.** `x-control-api-environment` is a closed map (compose.yaml:9-45) with no `FEATURE_AI_NATIVE*` or `AI_NATIVE_*` key, and no `deploy/*.yaml` overlay names one (grep: zero hits in deploy/ and compose.yaml). A compose cell therefore boots with AI Native OFF, whatever the host environment says. | compose.yaml:9-45, :206-226 | BACKEND_NOT_WRITTEN (deploy wiring, AI Native scope per A2 §2.1 "worker packaging/runtime") |
| D2 | **The analysis/preview worker cannot run in the compose control-api image.** The image is node-alpine with no python3 and no `apps/portal/backend/src/portal_api/ai_native` (deploy/images/control-api.Dockerfile:1-29), so `FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER` cannot spawn. The alternative `FileStagingAnalysisTransport` (AN/ai-native.module.ts:382-384) needs `AI_NATIVE_ARTIFACT_ROOT` on a shared rw volume plus a `transport_worker.py` container with a fresh heartbeat (AN/analysis/file-transport.ts:28-31). No such service, volume or image exists: UPSTREAM_PROPOSALS.md §3 P1 BR-36 and P2 BR-47 are "nothing applied". The control-api root fs is also `read_only` (compose.yaml:47-55). | as cited | BACKEND_NOT_WRITTEN (worker packaging). S11 assigned it to Bobby; A2 §2.1 puts worker packaging in thanhvuong's scope. Owner decision UNVERIFIED. |
| D3 | **`packages/contracts` is not in the control-api image.** `FixtureBridge` reads `capabilities.json` from `DEFAULT_FIXTURE_DIR` (AN/bridge/fixture-bridge.ts:56, :98-100). Draft templates read `DEFAULT_TEMPLATE_DIR` (AN/drafts/templates.ts:26). Both resolve 5 levels above `dist/…`, which is `/packages/...` inside `/opt/control-api`, and the Dockerfile copies only `src`→`dist` (control-api.Dockerfile:9, :25). In the image, the TEST_ADAPTER profile (provider capabilities) and the TEMPLATE draft origin would fail (BR-54, UPSTREAM_PROPOSALS.md §3 P4). A checkout-run control-api (`apps/control-api/dist`) resolves to the repo root and works. | as cited; UNVERIFIED at runtime | BACKEND_NOT_WRITTEN (image packaging) |
| D4 | **Real bars for analysis come only from VENUE.** DATASET bindings are metadata only: episodes, analysis and scan are refused 422 `MARKET_BINDING_NOT_RESOLVABLE` (AN/analysis/market-context.service.ts:9-13, :309; AN/analysis/analysis.service.ts:395-397, :905-907). The agent path answers NOT_AVAILABLE_IN_PROCESS for DATASET (market-context.service.ts:191). VENUE needs `FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES=true` (RS-side guard execution/market-candles.service.ts:255-256, CFG:451-454) plus public-venue egress. With `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE=false`, which A2 §6.4 requires for positive E2E, FIXTURE bars are refused (market-context.service.ts:144). | as cited | PERMISSION/SOURCE/UPSTREAM: BR-39 OPEN Q_UPSTREAM_REQUEST (INTEGRATION_GAPS.md:46). The execution flag is protected-owner (A2 §2.4). |
| D5 | **Workspace targeting mismatch.** `sessions` list/create accept `workspace_id` (AN/session.controller.ts:109; AN/session.service.ts:156). Drafts, analysis, capsules and profile always use `request.portalWorkspaceId` (AN/drafts/drafts.controller.ts:253-254), the actor's personal or current-human workspace (src/facade/session.guard.ts:79-81). Analysis refuses when `facts.workspace_id !== actor.workspaceId` (AN/analysis/analysis.service.ts:882-884). A session in a shared dev-cell workspace therefore cannot run analysis (404 `ANALYSIS_NOT_READABLE`). | as cited | BACKEND_NOT_WRITTEN or by-design; UNVERIFIED. Must be decided before the identity matrix (§7). |
| D6 | **Dev-cell membership probe proves nothing.** The manifest probes `GET drafts/cold-entry` "for the workspace" (dev-cell.manifest.json identity.probe). That route reads the caller's own workspace, never `AI_NATIVE_DEV_CELL_WORKSPACE_ID` (drafts.controller.ts:253-254). | as cited | test gap |
| D7 | **Research reader flags are silent soft deps.** AI Native research read tools call the research services in-process. With a reader flag off, the service throws 503 `RESEARCH_*_UNAVAILABLE` (e.g. RS/run-library.service.ts:719, RS/split.service.ts:410, RS/evidence.service.ts:1219), which the reader maps to `AiNativeReadError("UNAVAILABLE")` (AN/context/readers/receipt.ts:107-120). The DEV_CELL_MANIFEST lists none of RUN_LIBRARY / SPLIT / SEARCH / FREEZE / REPLAY / CURRENT_SOURCE / COMPARE / LINEAGE / REPORTS / RELEASE_CANDIDATES. | §3 | PERMISSION/SOURCE/UPSTREAM (config) |

## 2. Matrix A — AI Native feature flags

Every route below sits under `/api/v1/quantbt/ai-native`. Guards run in this order: `AiNativeEnabledGuard` (AN/ai-native-enabled.guard.ts:19), then the family guard, then `SessionGuard` (src/facade/session.guard.ts:57-65), then the service check.

**Common actor rule ("STD")** (applies to every row unless stated):
- Portal session must be ACTIVE (session.guard.ts:57-65); a failure is 401.
- The session must be owner-only and the owner must still be a member (AN/commands.ts:111-118 `ownedSession`); a failure is the neutral 404 `AI_NATIVE_SESSION_NOT_FOUND`.
- Membership is read from `workspace_members` (src/repos/workspaces.ts:89-95).
- Readers re-check membership on every read (AN/context/readers/receipt.ts:124-129).

**Effective capability for the FE ("SNAP")** (applies to every row unless stated):
- Read: `GET sessions/:id/snapshot` (AN/session.controller.ts:123), which returns `axes` + `available_actions[]` (`enabled`, `reason_code`, `reason_detail`) assembled in AN/session.service.ts:256-327.
- The FE reads one affordance per control (FE/shell/ActionButton.tsx:49-52 `actionState`).
- A flag-off 404 maps to refusal kind `NOT_ENABLED` (FE/api/aiNativeRefusal.ts:62-266, `toAiNativeRefusal` :695).
- With the module flag off, the module renders one neutral unavailable panel (FE/AiNativeModule.tsx:88).
- The FE has no flag of its own (no `import.meta.env` in FE). The route is always mounted (apps/portal/frontend/src/features/quantbt/QuantBTModule.tsx:446).

| Flag (CFG:line, default) | Dependencies (enforcing locator) | Effective-capability source | Actor / workspace rule | Allowed when ON (routes · tools) | OFF behaviour (typed code) | Happy-path tests | Off / denied tests | Class | Proposed dev-cell value | Rollback |
|---|---|---|---|---|---|---|---|---|---|---|
| `FEATURE_AI_NATIVE` (:212, false) | none; the root of every other flag | SNAP; 404 on every route when off | STD | session.controller.ts:105-214 (sessions list/create, snapshot, context PATCH, messages, turns retry, tasks control, interactions reply, usage, activity, events SSE); context.controller.ts:29 compactions; profile.controller.ts:126-173 (profiles, observations, assessments, decisions, accept, exposures); ops-metrics.controller.ts:26; turn worker (gateway/turn-worker.ts:48); interaction expiry sweep (gateway/interaction-expiry.ts:120) | 404 `AI_NATIVE_NOT_ENABLED` before the session guard, no DB touch (ai-native-enabled.guard.ts:19) | T/ai-native-routes.spec.ts:63 "requires a Portal session on every route when the flag is on"; T/ai-native-s11-c3-boots.spec.ts:129 "REAL bindings: every reader token…" | T/ai-native-routes.spec.ts:52 "answers 404 AI_NATIVE_NOT_ENABLED on every route when the flag is off"; T/ai-native-flag-off.spec.ts:950, :1033; T/ai-native-s11-c3-boots.spec.ts:167 | REQUIRED_CORE | **ON** | set false and restart: every route 404, nothing deleted; T/ai-native-flag-off.spec.ts:443 proves research/core GETs are byte-identical |
| `FEATURE_AI_NATIVE_FIXTURE_BRIDGE` (:214, false) | `FEATURE_AI_NATIVE` (module.ts:292); boot-refused with `PROVIDER_ADAPTER` (CFG:648-650 `AI_NATIVE_BRIDGE_CONFLICT`) | provider axis in SNAP and `GET provider/capabilities` (provider.controller.ts:59); profile `runtime_label TEST_ADAPTER` from packages/contracts/ai-native/bridge/fixtures/capabilities.json:26,51,55 | STD | binds `FixtureBridge` (module.ts:290-293); send streams a scripted TEST_ADAPTER turn; `fixtureDirective` (message.service.ts:129) | `UnavailableBridge`: every turn fails `PROVIDER_UNAVAILABLE`; manual and save paths unaffected | T/ai-native-gateway.spec.ts:217 "chats without an alpha: plain text streams, completes and is fully typed (HF-V1-04)"; :386 | T/ai-native-gateway.spec.ts:538 "fails typed with PROVIDER_UNAVAILABLE when no bridge is configured"; :941 | TEST_ONLY (the only config path to a test adapter) | **ON** (TEST_ADAPTER lane, no vendor egress; see D3 for the container) | set false: Send fails typed, no data loss |
| `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` (:218, false) | none enforced; governs every research reader (module.ts:599-607 `fixtureOrReal`), the lexical store (:339), the evidence reader (context/evidence-cache-reader.ts:186) and FIXTURE market bars (analysis/market-context.service.ts:144) | `evidence_source` in SNAP (`REAL`/`FIXTURE`, analysis.service.ts:935; context-planner.ts:446) | STD | FIXTURE readers and bars, labelled | REAL readers; a FIXTURE binding is refused `MARKET_BINDING_NOT_RESOLVABLE` ("Fixture bars are not enabled") | T/ai-native-s11-c3-boots.spec.ts:153; T/ai-native-gateway.spec.ts:1268 | T/ai-native-s11-c3-boots.spec.ts:129 (REAL when off); T/ai-native-readers-1.spec.ts:327 | TEST_ONLY | **OFF** (A2 §6.4: positive E2E uses a real snapshot). This deviates from manifest journey A, which needs it ON. | n/a |
| `FEATURE_AI_NATIVE_ANALYSIS` (:224, false) | route chain needs `FEATURE_AI_NATIVE` (analysis.controller.ts:126); service `enabled()` = AI_NATIVE ∧ ANALYSIS (analysis.service.ts:256); ingress (analysis-ingress.controller.ts:50); a runner needs LOCAL_RUNNER or ARTIFACT_ROOT (module.ts:376-386), otherwise create answers 503 | compute axis in SNAP (session.service.ts:267); tool subset (gateway/policy.ts:519-522) | STD; analysis rows owner + workspace (analysis.service.ts:882-893); ingress worker principal ADMIN-typed (analysis-ingress.controller.ts:72-78 `ANALYSIS_INGRESS_FORBIDDEN`) | analysis.controller.ts:138-230 (market-context resolve/read/bars/episodes, analyses CRUD, attempts, cancel, rows); tools `market.resolve_context`, `market.read_bars`, `market.find_episodes`, `analysis.execute` | 404 `AI_NATIVE_ANALYSIS_NOT_ENABLED` (analysis.controller.ts:85); tools `AI_NATIVE_ANALYSIS_NOT_ENABLED` (analysis.tools.ts:76) / gateway `TOOL_NOT_ENABLED` (policy.ts:614-617) | T/ai-native-analysis.spec.ts:498, :853 | T/ai-native-analysis.spec.ts:851; T/ai-native-flag-off.spec.ts:875 | REQUIRED_CORE | **ON** (blocked by D2 + D4 for real input) | false: routes 404; persisted analyses kept |
| `FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER` (:228, false) | effective only with AI_NATIVE ∧ (ANALYSIS ∨ PREVIEW) (module.ts:378-379); `AI_NATIVE_ANALYSIS_PYTHON` + `_WORKER_DIR` (CFG:229-230) | compute axis 503 when no transport | n/a (process) | `LocalSubprocessRunner` (`python3 -I -m ai_native_analysis.run_job`) | file transport if ARTIFACT_ROOT is set, otherwise `UnavailableAnalysisTransport` (503) | T/ai-native-s11-c3-boots.spec.ts:203 (`skipIf(!pythonOk())` :193); T/ai-native-authoring.spec.ts:943 | T/ai-native-analysis.spec.ts:627; T/ai-native-flag-off.spec.ts:779 | TEST_ONLY ("dev / test cells only", CFG:225-227) | **ON only if the control-api runs from a checkout with python ≥ 3.10**; in the compose image it does nothing useful (D2), so prefer the file transport once it is packaged | false: falls back to the file transport or 503 |
| `FEATURE_AI_NATIVE_DRAFTS` (:244, false) | AI_NATIVE (drafts.service.ts:287); draft origin ANALYSIS needs ANALYSIS (drafts.service.ts:395-396); a research-context origin needs READOUT (:390-391) | draft axes + authoring affordances in SNAP (session.service.ts:272-279; authoring/authoring.axis.ts:50) | STD; drafts in `portalWorkspaceId` (drafts.controller.ts:253-254) | drafts.controller.ts:128-241 (drafts CRUD, cold-entry, revisions, contract, restore, proposals apply/reject); tools `draft.read`, `draft.propose_change` | 404 `AI_NATIVE_DRAFTS_NOT_ENABLED` (drafts.controller.ts:88); tool refusal (drafts.tools.ts:53) | T/ai-native-drafts.spec.ts:204, :482 | T/ai-native-drafts.spec.ts:595, :503 | REQUIRED_CORE | **ON** | false: 404; drafts kept |
| `FEATURE_AI_NATIVE_PREVIEW` (:250, false) | DRAFTS (guard authoring.controller.ts:95; service preview.service.ts:177); runner as for ANALYSIS (module.ts:378); `AI_NATIVE_PREVIEW_PYTHON` (CFG:260) | `queued_previews` (governor.service.ts:260); SNAP affordances | STD | authoring.controller.ts:194-213 (previews create/read/list); tool `preview.request` | 404 `AI_NATIVE_PREVIEW_NOT_ENABLED`; tool (authoring.tools.ts:100) | T/ai-native-authoring.spec.ts:412, :450 | T/ai-native-authoring.spec.ts:918; T/ai-native-flag-off.spec.ts:797, :894 | REQUIRED_CORE | **ON** (same runner blocker, D2) | false: 404; editor and history keep working |
| `FEATURE_AI_NATIVE_AUTHORING` (:256, false) | DRAFTS (authoring.controller.ts:108; validation.service.ts:71) | SNAP authoring affordances (register gate authoring.affordances.ts:60-66) | STD; Register DRAFT owner-only (`AI_NATIVE_REASON_PERMISSION`, authoring.affordances.ts:63); upstream activate ADMIN-only (RS alpha-import.service.ts:51-52) | authoring.controller.ts:241-285 (validations, registrations, sources); tool `authoring.read_validation` | 404 `AI_NATIVE_AUTHORING_NOT_ENABLED`; tool (authoring.tools.ts:148) | T/ai-native-authoring.spec.ts:587, :661 | T/ai-native-authoring.spec.ts:918, :841 | REQUIRED_CORE | **ON** | false: 404; registered versions untouched |
| `FEATURE_AI_NATIVE_EXPERIMENTS` (:269, false) | AI_NATIVE (experiments.service.ts:267) | plan / approval / node / run / evidence axes + affordances (session.service.ts:281-291; experiments/experiments.axis.ts) | STD; compile marks the plan INCOMPLETE for a non-ADMIN (compiler.ts:14; upstream ADMIN rule RS/run-admission.service.ts:161-163) | experiments.controller.ts:190-229 (experiments, plans); commands.controller.ts:128-140 (command read, reconcile); tools `experiments.prepare`, `experiments.read` | 404 `AI_NATIVE_EXPERIMENTS_NOT_ENABLED` (experiments.controller.ts:90-92); tool (experiments.tools.ts:68) | T/ai-native-experiments.spec.ts:394, :637 | T/ai-native-experiments.spec.ts:664; T/ai-native-dispatch.spec.ts:749 | REQUIRED_CORE | **ON** | false: 404; command read/reconcile also closed (T/ai-native-flag-off.spec.ts:419) |
| `FEATURE_AI_NATIVE_DISPATCH` (:276, false) | EXPERIMENTS (guard chain experiments.controller.ts:239, commands.controller.ts:152; dispatcher.service.ts:195); in REAL also `FEATURE_RESEARCH_RUN_PRODUCER`, `_IMPORTED_EXECUTION`, `_PROGRESS` (experiments.service.ts:148, :282, :590; dispatcher.service.ts:87, :209; reconcile.service.ts:351) | approval / run axes in SNAP | STD + upstream run create ADMIN (RS/run-admission.service.ts:161-163) → `RESEARCH_RUN_CREATE_FORBIDDEN` → `FAILED_BEFORE_ADMISSION` (dispatch/classify.ts:38) | route 6 approve (experiments.controller.ts:254); route 9 dispatch (commands.controller.ts:162); retry_dispatch, reconcile replay | 404 `AI_NATIVE_DISPATCH_NOT_ENABLED` (experiments.controller.ts:103-105); research flags off → 409 `DISPATCH_DEPENDENCY_REQUIRED`, nothing persisted (experiments.errors.ts:31-34) | T/ai-native-dispatch.spec.ts:314, :821 | T/ai-native-dispatch.spec.ts:478, :589; T/ai-native-experiments.spec.ts:526; T/ai-native-flag-off.spec.ts:419 | REQUIRED_CORE | **ON** (needs the 5 research flags in §3 + the ADMIN identity) | false: approvals 404; admitted runs stay monitored (reads, verify, lookup) |
| `FEATURE_AI_NATIVE_FIXTURE_RUNS` (:280, false) | none enforced; binds `FixtureRunAdmission` (module.ts:462-465); compile labels FIXTURE (compile.service.ts:222); disables cancel (run-cancel.service.ts:78) | `runtime` FIXTURE/REAL (experiments.service.ts:276) | STD | canonical fixture run bodies | `RealRunAdmission` (in-process upstream services) | T/ai-native-dispatch.spec.ts:657; T/ai-native-s11-c3-boots.spec.ts:153 | T/ai-native-batch-dispatch.spec.ts:610 (cancel refused under FIXTURE) | TEST_ONLY | **OFF** (mandatory; manifest `must_stay_off`) | n/a |
| `FEATURE_AI_NATIVE_BATCH` (:295, false) | EXPERIMENTS (experiments.controller.ts:266, batch.controller.ts:106; experiments.service.ts:250); dispatch parts (routes 12 dispatch + continuation) also DISPATCH (batch.controller.ts:72) | batch / continuation axes in SNAP; tool subset policy.ts:529-530 | STD; pacing per actor/workspace (`AI_NATIVE_BATCH_MAX_ACTIVE`) | experiments.controller.ts:276-287 (remaining-plan, steer); batch.controller.ts:83-128 (dispatch remaining, continuation, controls pause/resume, approval revoke); tools `experiments.steer`, `experiments.review_remaining` | 404 `AI_NATIVE_BATCH_NOT_ENABLED` (experiments.controller.ts:116-118); tool (experiments.tools.ts:129) | T/ai-native-batch-dispatch.spec.ts:306; T/ai-native-batch.spec.ts:555 | T/ai-native-flag-off.spec.ts:826; T/ai-native-batch.spec.ts:754 | REQUIRED_CORE (A2 §6.2 "remaining-work controls") | **ON** | false: history readable and reconcilable; no continuation key |
| `FEATURE_AI_NATIVE_RUN_CANCEL` (:300, false) | EXPERIMENTS (guard batch.controller.ts:140; it does **not** require DISPATCH); REAL runtime, FIXTURE_RUNS off and an admission cancel port (run-cancel.service.ts:77-78) | `research.cancel_run` affordance (experiments.axis.ts:269-276) | STD; upstream progress cancel (RS/progress.service.ts:604 via real-run-admission.ts:74-75, :133) | route 15 `commands/:id/cancel-run` (batch.controller.ts:150) | 404 `AI_NATIVE_RUN_CANCEL_NOT_ENABLED` (batch.controller.ts:60-62); S5 copy "cancel run · NOT_AVAILABLE · Run Progress only" | T/ai-native-batch-dispatch.spec.ts:630; T/ai-native-s11-c3-boots.spec.ts:258 | T/ai-native-batch-dispatch.spec.ts:610; T/ai-native-batch.spec.ts:798 | NOT_ENABLED_BY_CONTRACT ("Turning it on is an owner decision", CFG:300) | **OFF** by default. If the owner admits it: ON, and the FE copy on 01/02/03/05/06 must be fixed (§6 R4) | false: 404 + S5 copy |
| `FEATURE_AI_NATIVE_READOUT` (:314, false) | AI_NATIVE (readout.service.ts:69; proposals.service.ts:127; profile.service.ts:378; lineage.service.ts:67); also switches ref access to `ReaderRefAccess` (context/reader-ref-access.ts:118) | review / evidence axes in SNAP (session.service.ts:293-304; memory/memory.axis.ts:76) | STD; profile rows in the actor's workspace (profile.service.ts:397, :519) | readout.controller.ts:28; baseline.controller.ts:29; profile.controller.ts:227-284 (reject, retract, accept record, core entries, core approve, lineage); `PATCH context` lane (session.service.ts:353); tools `observations.propose`, `decisions.propose`, `profiles.read`, `readouts.read` | 404 `AI_NATIVE_READOUT_NOT_ENABLED` (memory.http.ts:67); tools (memory.tools.ts:62); lane patch 400 (T/ai-native-flag-off.spec.ts:1004) | T/ai-native-memory.spec.ts:608, :754 | T/ai-native-memory.spec.ts:393, :868; T/ai-native-flag-off.spec.ts:1004 | REQUIRED_CORE | **ON** | false: the S2 profile body byte for byte; rows kept |
| `FEATURE_AI_NATIVE_REVIEWS` (:319, false) | READOUT (memory.http.ts:78; reviews.service.ts:85; proposals.service.ts:131) | SNAP review affordances (`reviewsOn`, memory.axis.ts:76) | STD; foreign session 404 | reviews.controller.ts:40-49 (Request/Retry review, read); tool `reviews.submit` (needs the bridge: test adapter) | 404 `AI_NATIVE_REVIEWS_NOT_ENABLED`; tool (memory.tools.ts:95) | T/ai-native-reviews.spec.ts:218, :325 | T/ai-native-reviews.spec.ts:276; T/ai-native-memory.spec.ts:393 | REQUIRED_CORE | **ON** | false: 404; reviews kept |
| `FEATURE_AI_NATIVE_CONTEXT_V1` (:323, false) | none enforced (comment CFG:320-322) | send-kind affordances (session.service.ts:256-259), `effort_level` (:312-314); context plan / instruction pack core-policy:0.2.0 (session.service.ts:141-144) | STD | view-selection.controller.ts:63; briefs.controller.ts:39-47; branches.controller.ts:90 evaluation-scope; tools `research.read_run_progress`, `research.diagnose` (+READOUT) (policy.ts:536-537); send kinds analysis/authoring/experiment.request (policy.ts:687-692); evidence cache reader (evidence-cache-reader.ts:187); lexical observed terms (lexical-index.ts:680) | 404 `AI_NATIVE_CONTEXT_V1_NOT_ENABLED` (view-selection.controller.ts:47-48); send kinds 409 `AI_NATIVE_SEND_ACTION_NOT_ENABLED` (message.service.ts:143) with affordance `AI_NATIVE_REASON_FLAG_OFF` (policy.ts:724-727) | T/ai-native-context.spec.ts:213; T/ai-native-reviews.spec.ts:373 | T/ai-native-context.spec.ts:269; T/ai-native-flag-off.spec.ts:577, :1052 | REQUIRED_CORE (Context/RAG group; prerequisite of BRANCHES and of every non-CHAT send kind) | **ON** | false: the ANX-01 plan byte for byte |
| `FEATURE_AI_NATIVE_CAPSULES` (:326, false) | READOUT (guard capsules.controller.ts:48; capsules.service.ts:213) | capsule affordance reason `AI_NATIVE_REASON_FLAG_OFF` "capsules are not enabled" (memory.axis.ts:109) | STD; own sessions; redaction (capsules.service.ts:516-536); external target 409 `CAPSULE_TARGET_NOT_ENABLED` (:228) | capsules.controller.ts:64-91 (exports create/list/selection/read) | 404 `AI_NATIVE_CAPSULES_NOT_ENABLED` | T/ai-native-capsules.spec.ts:122; T/ai-native-s11-b4.spec.ts:553 | T/ai-native-capsules.spec.ts:224, :182, :194 | REQUIRED_CORE (export to the workspace only) | **ON** | false: 404; exports kept |
| `FEATURE_AI_NATIVE_PROVIDER` (:340, false) | AI_NATIVE (module.ts:587); required by PROVIDER_ADAPTER (CFG:651-653) | `GET provider/capabilities` (provider.controller.ts:59; capability.service.ts:164); provider axis + attention in SNAP (session.service.ts:305-310) | STD; capability cache keyed (workspace, actor, egress digest) (capability.service.ts:119, :169-171) | provider.controller.ts:59-101 (capabilities, session provider preference, consents create/revoke/list); ValidatingBridge around the S7 bridge (module.ts:591) | 404 `AI_NATIVE_PROVIDER_NOT_ENABLED` (provider.controller.ts:41); the S7 snapshot byte for byte | T/ai-native-provider.spec.ts:240 "…TEST_ADAPTER admitted, paid / subscription NOT_ENABLED…", :428 | T/ai-native-provider.spec.ts:205, :172; T/ai-native-flag-off.spec.ts:930 | REQUIRED_CORE (consumer: capabilities, consent UI, no-provider state; A2 §2.2 right column) | **ON** with FIXTURE_BRIDGE | false: S7 behaviour |
| `FEATURE_AI_NATIVE_PROVIDER_ADAPTER` (:345, false) | PROVIDER (CFG:651-653 boot refusal); never with FIXTURE_BRIDGE (CFG:648-650); token `AI_NATIVE_PROVIDER_ADAPTER` registered by no production module (module.ts:295 optional) | origin `ADAPTER` / `ADAPTER_NOT_REGISTERED` (module.ts:588-590) | n/a | binds the native adapter (Bobby's PR) | not bound; ON with no adapter = typed `PROVIDER_ADAPTER_NOT_REGISTERED` → `PROVIDER_UNAVAILABLE` | T/ai-native-flag-off.spec.ts:323; T/ai-native-provider.spec.ts:764 | T/ai-native-provider.spec.ts:192; T/ai-native-flag-off.spec.ts:323 | NOT_ENABLED_BY_CONTRACT (native provider, A2 §2.2) | **OFF** (mandatory) | n/a |
| `FEATURE_AI_NATIVE_USAGE_V2` (:348, false) | AI_NATIVE (usage-v2.service.ts:186; session.repository.ts:433; pricing.ts:75) | `GET usage/actor`, `GET usage/totals` (usage.controller.ts:46, :58); FE client aiNativeClient.ts:535-539 | STD; totals WORKSPACE only for Portal ADMIN, otherwise `scope_applied ACTOR` + `WORKSPACE_TOTALS_NOT_PERMITTED` (usage.controller.ts:62; usage-v2.service.ts:218-243) | usage facts rows, cost-or-unknown, actor totals | 404 `AI_NATIVE_USAGE_V2_NOT_ENABLED` (usage.controller.ts:35); the S7 usage read byte for byte | T/ai-native-usage-v2.spec.ts:377, :138 | T/ai-native-usage-v2.spec.ts:91, :431; manifest `negative.workspace_totals_denied` | REQUIRED_CORE (Ops group: usage by permission) | **ON** (pricing path empty ⇒ cost UNKNOWN `PRICING_NOT_CONFIGURED`) | false: S7 usage |
| `FEATURE_AI_NATIVE_BRANCHES` (:366, false) | AI_NATIVE ∧ CONTEXT_V1 (guard branches.controller.ts:41; branches.service.ts:102; message.service.ts:363; exposure.service.ts:374) | branch affordance; `tasks.control BRANCH` answers `BRANCH_USE_BRANCHES_CREATE` (message.service.ts:363-365) | STD; a non-owner member cannot list or switch (T/ai-native-s11-q1.spec.ts:168) | branches.controller.ts:62-72 (create, list); inherited exposure rows (session.contract.ts:2394) | 404 `AI_NATIVE_BRANCHES_NOT_ENABLED`; `tasks.control BRANCH` → `BRANCH_NOT_AVAILABLE` | T/ai-native-s11-b4.spec.ts:420, :505; T/ai-native-s11-k2-branches.spec.ts:98 | T/ai-native-flag-off.spec.ts:917; T/ai-native-s11-q1.spec.ts:168 | REQUIRED_CORE (Branch group) | **ON** | false: 404; exposure reads = the S10 read |
| `FEATURE_AI_NATIVE_CAPSULE_IMPORT` (:370, false) | the CAPSULES gate (CAPSULES ∧ READOUT, capsules.controller.ts:48, :114) then CAPSULE_IMPORT (:106); service `importsEnabled` = enabled() ∧ flag (capsules.service.ts:314) | NextVersion import affordance (FE/screens/NextVersion.tsx:838-863, :1968-1976) | STD; refs re-resolved for the importer; NOT_READABLE when the importer cannot read (T/ai-native-s11-k3.spec.ts:203) | capsules.controller.ts:123-132 (imports create/read) | 404 `AI_NATIVE_CAPSULE_IMPORT_NOT_ENABLED` (capsules.controller.ts:106-107; service :432, :494) | T/ai-native-s11-b4.spec.ts:636; T/ai-native-s11-k3.spec.ts:203 | T/ai-native-s11-b4.spec.ts:666; T/ai-native-flag-off.spec.ts:334 | REQUIRED_CORE (A2 §6.2 Branch/capsule "import/export nội bộ") | **ON** | false: 404; imports kept as untrusted reference data |

Counts (22 total): REQUIRED_CORE = 16 (AI_NATIVE, ANALYSIS, DRAFTS, PREVIEW, AUTHORING, EXPERIMENTS, DISPATCH, BATCH, READOUT, REVIEWS, CONTEXT_V1, CAPSULES, PROVIDER, USAGE_V2, BRANCHES, CAPSULE_IMPORT). TEST_ONLY = 4 (FIXTURE_BRIDGE, FIXTURE_EVIDENCE, FIXTURE_RUNS, ANALYSIS_LOCAL_RUNNER; LOCAL_RUNNER is still the only runner until D2 lands). NOT_ENABLED_BY_CONTRACT = 2 (PROVIDER_ADAPTER, RUN_CANCEL).

## 3. Matrix B — research producer flags AI Native depends on

The boot refusals are the ones in CFG:709-837. "Hard" = AI Native refuses a write without the flag. "Soft" = the AI Native reader answers typed `UNAVAILABLE` (receipt.ts:120).

| Flag (CFG:line) | Boot deps (CFG locator) | AI Native consumer (locator) | Kind | OFF in AI Native | Tests | Proposed cell | Rollback note |
|---|---|---|---|---|---|---|---|
| `FEATURE_RESEARCH_RUN_PRODUCER` (:88) | none | dispatch dependency (experiments.service.ts:148; dispatcher.service.ts:87); upstream run create (RS/run-admission.service.ts:158) | Hard | 409 `DISPATCH_DEPENDENCY_REQUIRED` | T/config.spec.ts:100; T/ai-native-experiments.spec.ts:526 | **ON** (+ `PORTAL_FEATURE_RESEARCH_RUN_PRODUCER` on portal-api/worker, deploy/compose.research-progress.yaml:92; portal main.py:200, workers/durable_worker_main.py:62) | deploy/runbooks/research-p11-progress-dark-and-rollback.md |
| `FEATURE_RESEARCH_PROGRESS` (:98) | RUN_PRODUCER + `INTERNAL_PRINCIPAL_SECRET` (:709-716) | dispatch dependency; `research.read_run_progress` (readers/run-progress.ts → RS/progress.service.ts:1021); pacing reads | Hard | 409 `DISPATCH_DEPENDENCY_REQUIRED`; progress read UNAVAILABLE | T/config.spec.ts:100 | **ON** (+ `PORTAL_FEATURE_RESEARCH_PROGRESS`, :93) | same runbook |
| `FEATURE_RESEARCH_RETAINED_ARTIFACTS` (:101) | PROGRESS (:717-719) | required by IMPORTED_EXECUTION | Hard (indirect) | boot refusal of IMPORTED_EXECUTION | T/research-e17-imported-execution.spec.ts:143; NONE_FOUND standalone boot test for :717 | **ON** (+ `PORTAL_FEATURE_RESEARCH_RETAINED_ARTIFACTS`, :94; durable_worker.py:315-321) | research-p05 runbook (UNVERIFIED name) |
| `FEATURE_RESEARCH_EVIDENCE` (:114) | none | required by IMPORTED_EXECUTION (:764); evidence readers (RS/evidence.service.ts:1219); readout Hub value check; `real-run-admission.ts:38` | Hard + Soft | `RESEARCH_EVIDENCE_UNAVAILABLE` → reader `UNAVAILABLE` | T/config.spec.ts:125, :168 | **ON** | research-p13-evidence-dark-and-rollback.md |
| `FEATURE_RESEARCH_IMPORTED_EXECUTION` (:162) | RUN_PRODUCER, PROGRESS, RETAINED_ARTIFACTS, EVIDENCE, INTERNAL_PRINCIPAL_SECRET (:759-769) | dispatch dependency (experiments.service.ts:148); upstream imported profile p17 (RS/run-admission.service.ts:199) | Hard | 409 `DISPATCH_DEPENDENCY_REQUIRED` | T/research-e17-imported-execution.spec.ts:143, :162 | **ON** (+ `PORTAL_FEATURE_RESEARCH_IMPORTED_EXECUTION`, :102) | n/a |
| `FEATURE_RESEARCH_RUN_LIBRARY` (:109) | none | `research.list_runs` (readers/run-library.ts → RS/run-library.service.ts:719); lexical index (readers/lexical-index.ts) | Soft | `RESEARCH_RUN_LIBRARY_UNAVAILABLE` 503 → `UNAVAILABLE` | T/config.spec.ts:115 | **ON** (needed for the Context/RAG "read tools thật") | config flip |
| `FEATURE_RESEARCH_SPLIT` (:119) | none | `research.read_split` (RS/split.service.ts:410) | Soft | `UNAVAILABLE` | T/config.spec.ts:138 | **ON** | config flip |
| `FEATURE_RESEARCH_SEARCH` (:124) | none | `research.read_search` (RS/search.service.ts:580) | Soft | `UNAVAILABLE` | config.spec (UNVERIFIED title) | **ON** (QE-J07) | config flip |
| `FEATURE_RESEARCH_FREEZE` (:129) | none | `research.read_freeze` (RS/freeze.service.ts:611) | Soft | `UNAVAILABLE` | UNVERIFIED | **ON** | config flip |
| `FEATURE_RESEARCH_REPLAY` (:133) | EVIDENCE (:798-800) | `research.read_replay` (RS/replay.service.ts:116) | Soft | `UNAVAILABLE` | T/config.spec.ts:168 | **ON** | config flip |
| `FEATURE_RESEARCH_CURRENT_SOURCE` (:139) | none | CURRENT_SOURCE lane in the evidence / split / search / freeze / series readers (RS/current-source.service.ts:1917) | Soft | lane `UNAVAILABLE` / `LANE_CONFLICT` | UNVERIFIED | **ON** if the imported-alpha runs produce RS-02 artifacts; otherwise OFF. UNVERIFIED | config flip |
| `FEATURE_RESEARCH_COMPARE` (:197) | RUN_LIBRARY, EVIDENCE, SPLIT (:816-825) | `research.read_compare` (RS/compare.service.ts:1119-1123); REVIEW subset | Soft | `UNAVAILABLE` | T/config.spec.ts:199 | **ON** (QE-J07 / J08) | config flip |
| `FEATURE_RESEARCH_LINEAGE` (:192) | RUN_LIBRARY (:813-815) | `research.read_lineage` (RS/lineage.service.ts:1097-1100) | Soft | `UNAVAILABLE` | UNVERIFIED | **ON** | config flip |
| `FEATURE_RESEARCH_REPORTS` (:185) | EVIDENCE, SPLIT, SEARCH, FREEZE, REPLAY (:801-812) | `research.read_report` (RS/report.service.ts:109) | Soft | `UNAVAILABLE` | T/config.spec.ts:183 | OFF acceptable (not in A2 §6.2 groups). ON if J07 needs reports: UNVERIFIED | config flip |
| `FEATURE_RESEARCH_RELEASE_CANDIDATES` (:202) | REPORTS, LINEAGE (:826-834) | `research.read_release_candidate` (RS/release-candidate.service.ts:873) | Soft | `UNAVAILABLE` | UNVERIFIED | **OFF** (publication chain, outside AI Native core) | n/a |
| Not relevant to AI Native | `FEATURE_RESEARCH_WFO_PROFILE`, `FULL02…06`, `VN_OBSERVED_PROFILE`, `ARTIFACT_BYTE_VERIFY`, `WHATIF`, `PREVIEW_LONG_WFO`, `RELEASE_CANDIDATE_PUBLICATION` (CFG:145-208) | no AI Native import (grep of AN: none) | — | — | — | **OFF** | — |
| `FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES` (:454) | forbidden under the `native_manager_review_v1` / `retained_review_v1` read profiles (CFG:852-878) | VENUE market context (`AI_NATIVE_VENUE_CANDLES` → ExecutionMarketCandlesService, module.ts:366; market-candles.service.ts:255) | Hard for real-input analysis (D4) | `MARKET_CANDLES_FEATURE_DISABLED` → `MARKET_BINDING_NOT_RESOLVABLE` | execution tests (UNVERIFIED titles) | Owner decision (execution flag plus venue egress). Without it, analysis on real bars is BLOCKED (D4). | config flip |

## 4. Matrix C — AI Native settings (CFG:229-375)

| Setting (CFG:line) | Default | Consumer / effect | Proposed dev-cell value |
|---|---|---|---|
| `AI_NATIVE_ANALYSIS_WORKER_DIR` (:229) | `apps/portal/backend/src/portal_api/ai_native` | local runner / package check | default (checkout run); container: the path of the packaged worker (D2) |
| `AI_NATIVE_ANALYSIS_PYTHON` (:230) | `python3` | local runner interpreter | python ≥ 3.10 on PATH (s11-c3-boots `pythonOk`) |
| `AI_NATIVE_ARTIFACT_ROOT` (:233) | `""` | empty → staged artifacts `NOT_PERSISTED` (T/ai-native-analysis.spec.ts:691); non-empty also enables the file transport (module.ts:382-384) | **non-empty**, on a rw volume shared with the worker (manifest setting) |
| `AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES` / `_CPU_MS` (:235-236) | 5 / 300 000 | over → approval interaction | default |
| `AI_NATIVE_ANALYSIS_MAX_ACTIVE` (:238) | 1 | governor | default |
| `AI_NATIVE_PREVIEW_PYTHON` (:260) | `""` | `""` = DEFINITION_FILE loader only; set to the portal backend runtime for RESEARCH_CHILD | portal backend interpreter, if preview must use RESEARCH_CHILD (UNVERIFIED need) |
| `AI_NATIVE_PREVIEW_ALLOWANCE` (:262) | 30 | per-session previews | default |
| `AI_NATIVE_APPROVAL_TTL_MS` (:282) | 1 800 000 | approval bound | default |
| `AI_NATIVE_PROBE_ALLOWANCE` (:284) | 3 | approvals per session | default; raise only per the test plan |
| `AI_NATIVE_DISPATCH_TIMEOUT_MS` / `_LEASE_MS` (:286, :288) | 30 000 / 60 000 | synchronous dispatch wait / lease | default |
| `AI_NATIVE_BATCH_MAX_ACTIVE` / `_MAX_NODES` / `_RUN_BUDGET` (:302-306) | 1 / 9 / 8 | pacing, batch size, session run budget | default (a mini batch fits in 8) |
| `AI_NATIVE_PACING_READ_TIMEOUT_MS` (:308) | 5 000 | progress read bound | default |
| `AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE` / `_EVIDENCE_TIMEOUT_MS` (:328, :330) | 3 / 5 000 | review budget → 409 `REVIEW_BUDGET_EXHAUSTED` | default |
| `AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS` (:332) | 8 | compaction checkpoint | default (QE-J11 may lower it to force compaction) |
| `AI_NATIVE_CAPSULE_MAX_REFS` (:334) | 64 | 422 `CAPSULE_TOO_LARGE` | default |
| `AI_NATIVE_EGRESS_POLICY` (:351) | `""` | `""` = no REAL_PROVIDER admitted; TEST_ADAPTER allowed without a rule (provider/egress.ts:106-126) | **`""`** (native egress OFF, A2 §6.3) |
| `AI_NATIVE_DEFAULT_MODEL_PROFILE` (:353) | `""` | selection order: preference → default → only admitted (T/ai-native-provider.spec.ts:332) | `""` or the TEST_ADAPTER profile id of capabilities.json (UNVERIFIED id) |
| `AI_NATIVE_CAPABILITY_TTL_MS` (:355) | 60 000 | capability cache per (workspace, actor, egress digest) | default |
| `AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS` (:357) | 15 000 | bridge call bound | default |
| `AI_NATIVE_PRICING_SNAPSHOT_PATH` (:359) | `""` | cost UNKNOWN `PRICING_NOT_CONFIGURED` | `""` (pricing is vendor-side, A2 §2.2) |
| `AI_NATIVE_USAGE_ACTOR_WINDOW_MS` (:361) | 31 d | actor usage window | default |
| `AI_NATIVE_CAPSULE_RETENTION_MS` (:372) | 0 | list reports no retention policy; never deletes | default |
| `AI_NATIVE_INTERACTION_TTL_MS` (:375) | 86 400 000 | question card expiry → `AI_NATIVE_INTERACTION_EXPIRED` (T/ai-native-s11-k2.spec.ts:151, :193) | default (QE-J10 may shorten it) |
| `INTERNAL_PRINCIPAL_SECRET` (CFG:64) | compose default `local-dev-principal-secret-…` (compose.yaml:29) | required by research PROGRESS / IMPORTED_EXECUTION; analysis ingress worker principal | present (presence only, never printed) |

## 5. Proposed dev-cell profile (real E2E lane)

```text
# AI Native core (REQUIRED_CORE)
FEATURE_AI_NATIVE=true            FEATURE_AI_NATIVE_ANALYSIS=true      FEATURE_AI_NATIVE_DRAFTS=true
FEATURE_AI_NATIVE_PREVIEW=true    FEATURE_AI_NATIVE_AUTHORING=true     FEATURE_AI_NATIVE_EXPERIMENTS=true
FEATURE_AI_NATIVE_DISPATCH=true   FEATURE_AI_NATIVE_BATCH=true         FEATURE_AI_NATIVE_READOUT=true
FEATURE_AI_NATIVE_REVIEWS=true    FEATURE_AI_NATIVE_CONTEXT_V1=true    FEATURE_AI_NATIVE_CAPSULES=true
FEATURE_AI_NATIVE_PROVIDER=true   FEATURE_AI_NATIVE_USAGE_V2=true      FEATURE_AI_NATIVE_BRANCHES=true
FEATURE_AI_NATIVE_CAPSULE_IMPORT=true
# TEST_ADAPTER mode (the only config path): fixture bridge behind the validating boundary, TEST_ADAPTER profile, no egress
FEATURE_AI_NATIVE_FIXTURE_BRIDGE=true   AI_NATIVE_EGRESS_POLICY=""
# runner: checkout run → LOCAL_RUNNER=true; compose → file transport (needs D2) with LOCAL_RUNNER=false
FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER=true|false   AI_NATIVE_ARTIFACT_ROOT=<shared rw path>
# must stay OFF
FEATURE_AI_NATIVE_FIXTURE_RUNS=false  FEATURE_AI_NATIVE_FIXTURE_EVIDENCE=false  FEATURE_AI_NATIVE_PROVIDER_ADAPTER=false
FEATURE_AI_NATIVE_RUN_CANCEL=false    # owner decision; ON only if admitted (then fix §6 R4 copy)
# research producers (control-api) + PORTAL_FEATURE_RESEARCH_{RUN_PRODUCER,PROGRESS,RETAINED_ARTIFACTS,IMPORTED_EXECUTION}=true on portal-api / quant-worker-py
FEATURE_RESEARCH_RUN_PRODUCER=true FEATURE_RESEARCH_PROGRESS=true FEATURE_RESEARCH_RETAINED_ARTIFACTS=true
FEATURE_RESEARCH_EVIDENCE=true FEATURE_RESEARCH_IMPORTED_EXECUTION=true
FEATURE_RESEARCH_RUN_LIBRARY=true FEATURE_RESEARCH_SPLIT=true FEATURE_RESEARCH_SEARCH=true FEATURE_RESEARCH_FREEZE=true
FEATURE_RESEARCH_REPLAY=true FEATURE_RESEARCH_COMPARE=true FEATURE_RESEARCH_LINEAGE=true
# owner decision for real-input analysis (D4): FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES=true + venue egress, or BR-39
```

Deltas vs DEV_CELL_MANIFEST (dev-cell.manifest.json `flags`):
1. Manifest journey A requires `FIXTURE_EVIDENCE=true`. A2 §6.4 needs it **OFF** for the real lane, so journey A must move to VENUE (D4) or a fixture lane.
2. The manifest omits `BATCH`, `CAPSULES`, `CAPSULE_IMPORT`, `USAGE_V2` (USAGE_V2 appears only on the negative row) and the 7 soft research reader flags (D7). All are needed for the A2 §6.2 groups.
3. The manifest cites IMPORTED_EXECUTION at "config.ts:756-766"; the actual lines are CFG:759-769.
4. The manifest says the FIXTURE_BRIDGE bridge is the "labelled FIXTURE test adapter". That is true only where `packages/contracts` is on disk (D3). `ProviderTestAdapter` (AN/provider/conformance/test-adapter.ts:108) is not bindable by config; it is used only by tests (T/ai-native-s11-c2.spec.ts:33, :81).

## 6. A2 §2.1 two-column split — disabled states of required-core actions

| # | Action | FE disabled code (file:line) | Server code (file:line) | BACKEND_NOT_WRITTEN | PERMISSION / SOURCE / UPSTREAM | Note |
|---|---|---|---|---|---|---|
| R1 | Agent task Resume / Pause / Steer via `tasks.control` | Resume enabled on a PAUSED task: FE/screens/StartResearch.tsx:704-712; FE/screens/WriteIndicator.tsx:990-998; FE/screens/ReadResults.tsx:1326-1334 | `NOT_AVAILABLE_IN_ANX01` → `RESUME_NOT_AVAILABLE` / `PAUSE_NO_DISPATCH_IN_SCOPE` / `STEER_NOT_AVAILABLE`, never applied (AN/message.service.ts:90-95, :360-361); a single affordance for all controls (gateway/policy.ts:822-829) | **YES**: an ANX-01 stub. The batch equivalent `experiments/:id/controls` (batch.controller.ts:117) exists and is wired only on 04 (FE/screens/VerifyProbe.tsx:2013-2020) | — | Fix: implement task-level controls, or rewire the FE to route 13 and hide the stub. Either way the enabled Resume button that always fails is a defect. |
| R2 | Reconcile an OUTCOME_UNKNOWN command after the preflight window | FE/state/verify.ts:85, :651; FE/screens/VerifyProbe.tsx:1442; FE/state/verifyContinuation.ts:29 | `UnavailableCommandLookup` still bound (AN/ai-native.module.ts:467), never rebound; `LOOKUP_UNAVAILABLE_BR14` (reconcile.service.ts:205-206) | — | **UPSTREAM** BR-14 (INTEGRATION_GAPS.md:23) | consumer built |
| R3 | Background batch continuation (page closed) | FE/state/verifyContinuation.ts:8-17 ("continues while this page is open") | AN/experiments/continuation.logic.ts:7-11 (no background executor, Q-02) | — | **UPSTREAM / decision** BR-76 (+BR-14/63/75), INTEGRATION_GAPS.md:83 | must not be called a durable background batch (A2 §1.3) |
| R4 | Cancel run | 04: FE/screens/VerifyProbe.tsx:1053-1061, :2211 follows the server; 01/02/03/05/06 hardcode "cancel run · NOT_AVAILABLE · Run Progress only" (StartResearch.tsx:725, WriteIndicator.tsx:1011, RefineCandidate.tsx:1331, ReadResults.tsx:1347 / :182, NextVersion.tsx:1614 / state/nextVersion.ts:73) | 404 `AI_NATIVE_RUN_CANCEL_NOT_ENABLED`; backend written (experiments.axis.ts:269-276; real-run-admission.ts:74-75) | — | **flag-off by contract** (owner) | FE copy discrepancy when the flag is ON (not a backend gap) |
| R5 | Send with no provider | FE/state/provider.ts:269 | `UnavailableBridge` (module.ts:290-293); `ADAPTER_NOT_REGISTERED` (:588-590) | — | **UPSTREAM** provider BR-10 | the dev cell uses FIXTURE_BRIDGE (D3 caveat) |
| R6 | Send kinds analysis / authoring / experiment.request | `AI_NATIVE_SEND_ACTION_NOT_ENABLED` (FE/api/aiNativeRefusal.ts:234, :507) | policy.ts:687-699, :724-727; message.service.ts:143 | — | **flag-off by contract** (CONTEXT_V1 + family) | |
| R7 | Analysis / preview start | FE/screens/WriteIndicator.tsx:245 | `UnavailableAnalysisTransport` 503 when neither LOCAL_RUNNER nor ARTIFACT_ROOT (module.ts:376-386) | **YES in a compose cell** (D2: no worker image/service/volume) | config in a checkout cell | |
| R8 | Analysis on real bars | MARKET_BINDING copy (FE analysis card) | DATASET 422 (analysis.service.ts:395-397); VENUE flag (market-candles.service.ts:255) | — | **UPSTREAM** BR-39 + execution owner flag (D4) | |
| R9 | Analysis cancel | `ANALYSIS_CANCEL_NOT_AVAILABLE` (FE/api/aiNativeRefusal.ts:238, :509) | analysis.service.ts:763-773 (no runner only) | — | config | both runners cancel (local-runner.ts:147, file-transport.ts:100) |
| R10 | Draft from TEMPLATE | template copy / 503 | AN/drafts/templates.ts:26 (dir absent in the image) | **YES in a compose cell** (D3, BR-54) | — | checkout run OK |
| R11 | Helper layers / "portal library" | "portal library NOT_AVAILABLE": StartResearch.tsx:308, WriteIndicator.tsx:522, VerifyProbe.tsx:1268, ReadResults.tsx:687, NextVersion.tsx:1060, RefineCandidate.tsx:716 | `BINDING_HELPER_NOT_SUPPORTED` (drafts.logic.ts:134-140) | — | **UPSTREAM** BR-51 (UNVERIFIED link) | |
| R12 | Registered-version source text for the agent | `SOURCE_TEXT_ABSENT` (FE/state/readSurfaces.ts:25) | versions registered through AI Native: a verified pointer, text through `draft.read` (DX-432); others `SOURCE_READ_NOT_PUBLISHED` | — | **UPSTREAM** BR-11 for versions registered elsewhere (R3) | S12-P30 |
| R13 | Queue position | `NOT_PUBLISHED · BR-12` (FE/state/verify.ts:95; FE/state/verifyBatch.ts:93) | AI governor only | — | **UPSTREAM** BR-12 | |
| R14 | Plan compile without a config digest | PLAN_INCOMPLETE (FE/state/axes.ts) | `CONFIG_DIGEST_NOT_PUBLISHED` (experiments/compiler.ts:362-363) | — | **UPSTREAM** | |
| R15 | Dispatch with the research flags off | `AI_NATIVE_REASON_DEPENDENCY_REQUIRED` (FE/state/axes.ts) | 409 `DISPATCH_DEPENDENCY_REQUIRED` (experiments.errors.ts:31-34) | — | **config** (§3) | |
| R16 | Plan / dispatch as a non-ADMIN | plan INCOMPLETE reason | compiler.ts:14; RS/run-admission.service.ts:161-163 `RESEARCH_RUN_CREATE_FORBIDDEN` | — | **PERMISSION** (protected upstream policy; must not be widened) | |
| R17 | Workspace usage totals / ops metrics | `WORKSPACE_TOTALS_NOT_PERMITTED` / `NOT_PERMITTED` | usage.controller.ts:62; ops-metrics.controller.ts:28 (metrics/ops-metrics.read.ts:39) | — | **PERMISSION** | |
| R18 | Capsule export to an external or provider target | `AI_NATIVE_REASON_CAPSULE_TARGET_NOT_ENABLED` (FE/state/axes.ts:282) | 409 `CAPSULE_TARGET_NOT_ENABLED` (capsules.service.ts:228); `PROVIDER_EXPORT_TRANSPORT_ABSENT` (BR-117) | — | **NOT_ENABLED_BY_CONTRACT** | future capability |
| R19 | Shared-workspace analysis / drafts / capsules | 404 copy | closed, by design: one workspace binding, the Portal session's (DX-P2B-06, DX-433) | — | — | S12-P30 |
| R20 | Server-stored user preferences (layout, chart view, budget defaults) | Settings | delivered: `preferences/preferences.controller.ts` + migration 180 (S12-P2B); what is applied and what stays declined: DX-343, DX-430 | — | — | S12-P30 |
| R21 | Every `*_NOT_ENABLED` family | FE/api/aiNativeRefusal.ts:62-266 | the guards in §2 | — | **flag-off by contract** | all have routes and FE consumers |

Required-core actions disabled **only** because backend code is unwritten:
- **R1** `tasks.control` RESUME / PAUSE / STEER (code stub).
- **R7 / R10**, but only in a compose/container cell (deploy wiring D2 / D3).
- On the cell this list is empty: R1 delivered (S12-P2A, §11), R7 / R10 solved by the overlay, R19 / R20 closed (S12-P30). It stays true only for a deployment without the overlay.

No other action falls back to an `Unavailable*` / `NotStarted*` stub with its flags ON:
- `NotStartedDispatcher` is rebound at module.ts:469.
- `UnavailablePacing` is rebound at module.ts:479.
- The only stub never rebound is `UnavailableCommandLookup` (module.ts:467, upstream BR-14).

## 7. Identity and negative matrix (A2 §6.3, §13.7)

Identity resolution:
- **Session check** (session.guard.ts:57-65). `auth.service.ts:593-614 sessionFromToken` marks a disabled/archived user or a generation change as REVOKED, and absolute/idle expiry as EXPIRED. Either gives 401.
- **Workspace** = the actor's own workspace (session.guard.ts:79-81).
- **Membership** (repos/workspaces.ts:89-95).
- **Ownership** (commands.ts:111-118).
- **Role checks exist only at:**
  - usage.controller.ts:62
  - ops-metrics.controller.ts:28
  - analysis-ingress.controller.ts:75
  - upstream RS/run-admission.service.ts:161
- `ROLE_NOT_RESEARCHER` is **not** a server code. It exists only in the smoke script (T/ai-native-journeys/dev-cell-smoke.mjs:343).

| Area | Check locator | Refusal code | ADMIN | Researcher (USER), same workspace | User from another workspace | Revoked / expired | Existing tests | Gap |
|---|---|---|---|---|---|---|---|---|
| Routes | family guard → session guard → `ownedSession` (session.controller.ts:91) | 404 `*_NOT_ENABLED`; 401; 404 `AI_NATIVE_SESSION_NOT_FOUND` / `ANALYSIS_NOT_READABLE` / `AI_NATIVE_NOT_READABLE` | own sessions | own sessions; ADMIN's session → 404 | 404 | 401 | T/ai-native-routes.spec.ts:52, :63; T/ai-native-session.db.spec.ts:166; T/ai-native-gateway.spec.ts:650; T/ai-native-s11-q1.spec.ts:168; T/ai-native-s11-q1.db.spec.ts:134; T/ai-native-s11-b1.spec.ts:526 | **no revoked/expired cookie test on any AI Native route**; D5 |
| Tool gateway | membership re-read every step, never cached (gateway/agent-gateway.ts:581, :731, :1055-1072; provider/gateway-hooks.ts:131-145); readers (context/evidence-reader.ts:94; reader-ref-access.ts:63); flag gate `TOOL_NOT_ENABLED` (policy.ts:614-617); subset `TOOL_NOT_IN_TASK_SUBSET` (policy.ts:587-592) | `MEMBERSHIP_REVOKED` (turn cancelled, nothing dispatched), `PROVIDER_ACTOR_MISMATCH`, `EVIDENCE_NOT_READABLE`, `READ_NOT_READABLE` | allowed | own sessions | readers refuse | membership checked, not the Portal session (UNVERIFIED whether a session revoke cancels a running turn) | T/ai-native-s11-b2.spec.ts:395, :407; T/ai-native-s11-c2.spec.ts:146, :164, :222, :286; T/ai-native-s11-c2.db.spec.ts:179; T/ai-native-provider.spec.ts:387, :525, :664; T/ai-native-readers-1.spec.ts:327, :559 | no Portal revoke/expiry during a turn; `AUTH_REVOKED` there is a provider-connection code |
| Artifact download | no byte route; inline rows `analyses/:id/rows` (analysis.controller.ts:230; analysis.service.ts:573-585); capsule export read (capsules.service.ts:303); import read (:495) | 404 `ANALYSIS_NOT_READABLE` / `AI_NATIVE_NOT_READABLE`; 409 `CAPSULE_TARGET_NOT_ENABLED` | own | 404 | 404 | 401 | T/ai-native-capsules.spec.ts:194; T/ai-native-s11-b4.spec.ts:636, :666; T/ai-native-s11-c4-governor.spec.ts:257 | NONE_FOUND: rows route read by another user or workspace |
| SSE + resume | read check before open (session.controller.ts:214-221); `after_seq` / `Last-Event-ID` (:376); 5 s monitor of session lease + read access (:82, :333-345) | `auth.expired` / `AI_NATIVE_SESSION_EXPIRED`; `ai_native.gap`; 404 on open | own | 404 | 404 | `auth.expired` within ≈ 5 s | FE `__tests__/eventStream.test.tsx:119` only | **no server test**; harnesses stub the lease check to true (T/ai-native-load.harness.ts:215; T/ai-native-journeys/cell.ts:201); FE passes no `auth.expired` handler (FE/state/ConversationStore.tsx:275-300) |
| Caches | capability cache key (workspace, actor, egress digest) (capability.service.ts:119, :169-171, :210-234) + shared invalidation (provider.store.ts:70; gateway-hooks.ts:237, :258); evidence cache key (workspace, actor), ACL re-checked (context/evidence-cache-reader.ts:182-188); lexical index per workspace (readers/lexical-index.ts:3-41); FE keys `["ai-native", actor, workspace]` (FE/api/queryKeys.ts:1-32) | `ACL_DENIED`; invalidation `AUTH_REVOKED` / `CAPABILITY_REVISION_CHANGED` / `MEMBERSHIP_REVOKED` / `IDENTITY_CHANGED` | — | shares the workspace run-id index (by design) | different key | FE does not clear on logout (keys are actor-scoped) | T/ai-native-s11-c2.spec.ts:198, :247; T/ai-native-s11-c2.db.spec.ts:162; T/ai-native-s11-e1.spec.ts:119; T/ai-native-provider.spec.ts:818; FE `queryKeys.test.ts:11, :35` | no browser test of logout → user B (A2 §13.7); the evidence cache is not wired into V1 reads (evidence-cache.ts:18-20) |
| Profile / preferences | profile.controller.ts:116, :216; profile.service.ts:397, :519, :873, :994; provider preference/consents provider.controller.ts:59-101 | 404 `AI_NATIVE_NOT_READABLE` | allowed | own workspace's profile | 404 | 401 | T/ai-native-profile.db.spec.ts:192; T/ai-native-ref-access.spec.ts:169; T/ai-native-s11-k1.spec.ts:496 | D5; R20 |
| Capsule export / import | capsules.controller.ts:55, :114; capsules.service.ts:222-224, :252-254, :455-457; redaction :516-536 | 404; 409 `CAPSULE_TARGET_NOT_ENABLED`; 422 `CAPSULE_TOO_LARGE` | own | 404 on ADMIN's session | 404 | 401 | T/ai-native-capsules.spec.ts:194, :212; T/ai-native-s11-b4.spec.ts:636, :666; T/ai-native-s11-k3.spec.ts:203 | D5 |
| Usage | usage.controller.ts:46 (actor), :58-62 (totals ADMIN); usage-v2.service.ts:218-243 (membership) | 200 `scope_applied ACTOR` + `WORKSPACE_TOTALS_NOT_PERMITTED`; non-member 404 | WORKSPACE totals (for a workspace ADMIN belongs to) | ACTOR totals + reason | 404 | 401 | T/ai-native-s11-b4.spec.ts:729; T/ai-native-usage-v2.spec.ts:377; T/ai-native-s11-q1.spec.ts:521; manifest `negative.workspace_totals_denied` | never run on a cell |
| Ops metrics | ops-metrics.controller.ts:20, :28 | 200 `access.state NOT_PERMITTED`, `metrics: null` | values | NOT_PERMITTED | NOT_PERMITTED | 401 | T/ai-native-s11-e1.spec.ts:457; manifest `negative.ops_metrics_admin_only` | — |
| Run create / dispatch | RS/run-admission.service.ts:161-163; compiler.ts:14; dispatch/classify.ts:38; real-run-admission.ts:86-91 | `RESEARCH_RUN_CREATE_FORBIDDEN` → `FAILED_BEFORE_ADMISSION` (allowance refunded) | allowed | plan INCOMPLETE; approve refused before insert | 404 | 401 | T/ai-native-experiments.spec.ts:322; T/ai-native-dispatch.spec.ts:254, :345; T/ai-native-batch.spec.ts:440; manifest `negative.run_create_admin_only` (JOURNEY_ONLY) | upstream policy, must not be widened |

The cell needs four identities. A shared read-only role does not exist in code (UNVERIFIED: there is no policy for one).
1. **ADMIN** (`AI_NATIVE_DEV_CELL_SESSION_TOKEN`).
2. **Researcher USER, member of the same workspace** (`AI_NATIVE_DEV_CELL_RESEARCHER_SESSION_TOKEN`).
3. **USER who is not a member.** This is new: the manifest has no third token key.
4. **A revoked or expired session cookie.** This is new: no key, and no test anywhere.

## 8. S11-reported flags re-verified from code

| S11 claim | Code at HEAD | Verdict |
|---|---|---|
| `FEATURE_AI_NATIVE_BRANCHES` default false | CFG:366 `.default("false")` | CONFIRMED |
| BRANCHES needs FEATURE_AI_NATIVE + CONTEXT_V1 | branches.controller.ts:41 (guard: BRANCHES ∧ CONTEXT_V1); chain :53 includes AiNativeEnabledGuard; branches.service.ts:102; message.service.ts:363; exposure.service.ts:374. Not boot-validated. | CONFIRMED (runtime only) |
| `FEATURE_AI_NATIVE_CAPSULE_IMPORT` default false | CFG:370 | CONFIRMED |
| CAPSULE_IMPORT needs CAPSULES | chain capsules.controller.ts:114 = Enabled → CapsulesEnabled (CAPSULES ∧ **READOUT**, :48) → CapsuleImport (:106); capsules.service.ts:314. The S11 claim omits that READOUT is also required. | CONFIRMED + READOUT |
| CONTEXT_V1 dependencies | none enforced (CFG:320-323); it is itself a dependency of BRANCHES, every non-CHAT send kind (policy.ts:689-691), `research.read_run_progress` and `research.diagnose` (policy.ts:536-537), view-selection, brief, evaluation-scope, effort level | CONFIRMED |
| READOUT dependencies | needs FEATURE_AI_NATIVE (readout.service.ts:69 et al.); required by REVIEWS (memory.http.ts:78), CAPSULES (capsules.controller.ts:48), `research.diagnose` (policy.ts:537) and a research-context draft origin (drafts.service.ts:390) | CONFIRMED (+ the draft-origin dependency) |
| ANALYSIS dependencies | config comment "Off independently of FEATURE_AI_NATIVE" (CFG:220); the routes still need FEATURE_AI_NATIVE (analysis.controller.ts:126) and the service needs both (analysis.service.ts:256). Needs a runner (LOCAL_RUNNER or ARTIFACT_ROOT + worker) or create answers 503. A draft from an ANALYSIS origin needs it (drafts.service.ts:395). The `analysis.request` send kind needs ANALYSIS + CONTEXT_V1. | CONFIRMED + runner and draft-origin deps |

## 9. A2 §6.2 eight groups → flags, positive evidence, open items

| Group | Flags (all ON) | In-process positive tests (examples) | Cell blocker |
|---|---|---|---|
| Sessions/chat/task | AI_NATIVE, PROVIDER, FIXTURE_BRIDGE | T/ai-native-gateway.spec.ts:217, :386 | D1, D3; R1 |
| Context/RAG/profile | CONTEXT_V1, READOUT + research reader flags (§3) | T/ai-native-context.spec.ts:213; T/ai-native-memory.spec.ts:608 | D7; D5 |
| Analysis/preview | ANALYSIS, PREVIEW, runner, ARTIFACT_ROOT | T/ai-native-analysis.spec.ts:861; T/ai-native-s11-c3-boots.spec.ts:203 (skipIf no python) | D2, D4 |
| Authoring | DRAFTS, AUTHORING, PREVIEW | T/ai-native-authoring.spec.ts:587, :661 | D3 (template origin); upstream gates |
| Experiments/batch | EXPERIMENTS, DISPATCH, BATCH + 5 research flags | T/ai-native-dispatch.spec.ts:314; T/ai-native-batch-dispatch.spec.ts:306 | real run only with the ADMIN identity; R2, R3 |
| Readout/review | READOUT, REVIEWS (+ test adapter) | T/ai-native-reviews.spec.ts:218, :325 | evidence flags (§3) |
| Branch/capsule | BRANCHES, CONTEXT_V1, CAPSULES, CAPSULE_IMPORT, READOUT | T/ai-native-s11-b4.spec.ts:420, :636 | D5 |
| Ops/user preferences | USAGE_V2, AI_NATIVE (ops/metrics) | T/ai-native-usage-v2.spec.ts:377; T/ai-native-s11-e1.spec.ts:457 | R20 |

Gaps that apply to every group:
- No test runs a REAL run end to end with `FIXTURE_RUNS=false`; in-process tests use scripted admission (T/ai-native-faults.scripted-admission.ts).
- The real-worker test is skipped without python ≥ 3.10.

## 10. Discrepancies and UNVERIFIED items

Discrepancies:
1. T/ai-native-flag-off.spec.ts:16, :70 and :323 cite "config.ts:634-638" for the adapter refusals. The actual lines are CFG:648-653.
2. dev-cell.manifest.json and DEV_CELL_MANIFEST.md §2 cite "config.ts:756-766" for IMPORTED_EXECUTION. The actual lines are CFG:759-769.
3. The CFG:220 comment ("Off independently of FEATURE_AI_NATIVE") is misleading: the routes need FEATURE_AI_NATIVE (analysis.controller.ts:126).
4. The CFG:296-300 comment "RUN_CANCEL needs EXPERIMENTS" is right. It does not need DISPATCH (batch.controller.ts:140).

UNVERIFIED:
- D3 runtime failure inside the image.
- The TEST_ADAPTER profile id to use for `AI_NATIVE_DEFAULT_MODEL_PROFILE`.
- Whether `CURRENT_SOURCE` / `REPORTS` are needed for J07.
- Whether a Portal session revoke cancels an in-flight turn.
- Whether D5 is by design.
- R20 scope.
- Ownership of D1–D3 (A2 §2.1 vs the S11 owner tags).
- config.spec titles for SEARCH / FREEZE / LINEAGE / CURRENT_SOURCE.

## 11. Effective on the cell (S12 P5–P8, measured 2026-10-29)

Supersedes the P1 code-read rows where they differ: §5 "`FEATURE_AI_NATIVE_PROVIDER_ADAPTER` must stay OFF" (TEST_ADAPTER needs it ON, `cell.sh adapter test`); D2 / D3 (worker and contracts in the control-api image: solved by `cell/control-api-python.Containerfile`); §6 R1 (tasks.control) and R3 (background runner), delivered by S12 P2A.

Read from the owner-only cell env of the cell built from `247c5f18`; the env is unchanged for the reruns on `fa03cb8b` and `8d3a4586`; on `e2ef9889` and `45b95065` `cell.sh flag` sets `FEATURE_AI_NATIVE_RUN_CANCEL=true` and `cell.sh adapter test` adds the review select hook (DX-339, DX-340); the identity file now records every `FEATURE_AI_NATIVE_*` value (flag names and values only; no secret is recorded).

| Group | Effective | Real-lane evidence |
|---|---|---|
| AI Native REQUIRED_CORE (16) | all `true`: AI_NATIVE, ANALYSIS (+ LOCAL_RUNNER), DRAFTS, PREVIEW, AUTHORING, EXPERIMENTS, DISPATCH, BATCH, READOUT, REVIEWS, CONTEXT_V1, CAPSULES, PROVIDER, USAGE_V2, BRANCHES, CAPSULE_IMPORT | J01–J12 (`REAL_BROWSER_E2E_REPORT.md`) |
| Provider slot | `FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true`, `AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER`, `FEATURE_AI_NATIVE_FIXTURE_BRIDGE=false`, empty egress | every agent turn labelled TEST_ADAPTER |
| Fixture data | `FEATURE_AI_NATIVE_FIXTURE_RUNS=false`, `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE=false` (forced by the cell overlay) | no FIXTURE label on any run or card |
| Run cancel | `FEATURE_AI_NATIVE_RUN_CANCEL=true` in the dev cell only (`cell.sh flag`, DX-339); the config default stays false and a deployment's flag stays an owner decision (CFG:296-300) | QF-04-15 REAL PASS: Cancel run on 04 → confirm → 202 → CANCELLED at the research authority |
| Research producers (control-api, 17) | all `true` (run producer, progress, library, evidence, split, search, freeze, current source, retained artifacts, WFO profile, replay, reports, lineage, compare, imported execution, artifact byte verify, what-if) | J01 / J04 / J07 |
| Research producers (portal-api / quant-worker-py, 6) | all `true` (run producer, progress, retained artifacts, WFO profile, imported execution, what-if) | J01 / J04 |
| Market candles | fixture bars and venue candles off; research datasets are metadata only | J02 CANDLE half BLOCKED (R5); the cutoff refusal needs no bar and is proven (QE-P16-causal-cutoff) |

Flag-off was exercised by the runbook path (`FEATURE_AI_NATIVE=false` + recreate control-api): J01 OFF and J12 (module 404, manual Research unchanged, data intact after re-enable; F12 for a run executing at the toggle).

## 12. Rows settled in S12-P30

Settled from code and read-only looks; line numbers cite the tree at S12-P30. The `CFG:` lines above are stale since adaa3b42 (`:717` is now `config.ts:749`). This table supersedes the row it names.

| Row | Corrected text |
|---|---|
| §1 D3, §10 "D3 runtime failure" | Settled by code: `deploy/images/control-api.Dockerfile` copies no `packages/`, and `fixture-bridge.ts:56`, `drafts/templates.ts:26` resolve into it. The failure in the plain image was never observed. Solved in the cell only (`cell/control-api-python.Containerfile`, DX-319); TEMPLATE drafts work there (QE-P19E setup) |
| §10 ownership of D1–D3 | A2 §2.1 puts worker packaging and runtime with thanhvuong, so the cell overlay and worker are thanhvuong's and done (DX-319, DX-357). `compose.yaml`, `deploy/` and images are protected: the deployment hunk is a proposal Bobby applies (A2 §2.4) |
| §4 `:131`, §10 profile id | `profile_test_adapter_a` (`provider-test-adapter/capabilities.ts:215`). The setting can stay `""`: the only admitted profile is chosen (`capability.service.ts:241`; `ai-native-s12-p3-groups.spec.ts` asserts `model_profile_ref`). `cell.sh` does not set it |
| §4 `:120` `AI_NATIVE_PREVIEW_PYTHON` | Not needed: `""` gives DEFINITION_FILE (`preview.service.ts` `loaderPreferred`); `cell.sh` does not set it. RESEARCH_CHILD was never run on the cell |
| §3 `:103`, `:106`, §10 J07 | Neither is needed by J07: `qe-j07-protocol-readout` makes no report or current-source call. Keep `CURRENT_SOURCE` ON for the lane specs (`scenario:read_lanes`, QE-T089). `read_report` stays refused (BR-21) |
| §3 `:109` | `market-candles.spec.ts:76` "is typed unavailable when the flag is off, without calling the venue" |
| §3 `:95` | No "research-p05 runbook" exists. The flag is set by `deploy/compose.research-progress.yaml:21`. Boot refusal `config.ts:749`: still no test of that message |
| §6 R11 `:185` | Link confirmed: `drafts.logic.ts:138` `BINDING_HELPER_NOT_SUPPORTED`, `INTEGRATION_GAPS.md:58` BR-51 |
| §7 `:224`, §10 session revoke | **No.** A Portal session revoke or expiry does not cancel a turn in flight. The gateway re-reads membership only (`agent-gateway.ts:834`, `:1173`, `gateway-hooks.ts:131-145`). The stream ends with `auth.expired` (`session.controller.ts:356`) and new routes answer 401. The turn runs to its end, and a disabled user's turn likewise. Compute still needs a person's click. A2 line 783 says new tool calls stop "per policy": this needs a ruling, DX-436 |
| §7 `:234` | Confirmed: no read-only role. `workspace_members.role` is OWNER / MEMBER on the cell and no policy reads it. The third and fourth identities exist now (`cell-outsider`, `cell-revoked`) |

A member can read a shared workspace in Research (`alpha-import.controller.ts:142-147`, `foundation.controller.ts:65-68`) and cannot open AI Native there (DX-433).
