# S12 P4B as-built · frontend consumers of the P2A / P2B contracts

| Item | Value |
|---|---|
| sandbox | agent sandbox on the P2A + P2B + P3 + P4A merge, merged by the lead (see `../S12_P2_P4.md`) |
| scope | `apps/portal/frontend/src/features/ai-native/**` (incl. tests), the 8 closed rows of `upgrade/ai_native_loop/implementation/FEATURE_ACTION_TEST_MATRIX.json`, `unused_capability` + evidence of the 5 new routes in `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json`. No backend, contract, openapi, d.ts, migration, e2e, protected-file or tsconfig edit. |
| lane | Every test is the **UI_FIXTURE / unit lane** (fetch stubs, jsdom). No real-lane run; every matrix row keeps `status: NOT_RUN`. |
| diff | 41 files: 34 modified (+786 / −157) and 7 new (1 586 lines). |
| lead note applied | The lead's exact `CODES` lines for `AI_NATIVE_PREFERENCES_INVALID` / `AI_NATIVE_PREFERENCES_REVISION_CONFLICT` / `AI_NATIVE_PREFERENCE_OUT_OF_LIMIT` (`// S12-P2B (QF-BE-12) …`) are in `api/aiNativeRefusal.ts` right after `// end S11-F2`, byte for byte. |

## 1. Files changed

Paths are relative to `apps/portal/frontend/src/features/ai-native/`.

### New

| File | Purpose |
|---|---|
| `state/taskControls.ts` | Pure rules for PAUSE / RESUME / STEER: the states each control accepts (P2A table), `taskControlPrecondition`, `controlAnswerLine` (applied → server task state; `applied:false` → reason code verbatim + words for the 5 P2A codes and BRANCH's 2; an unknown code is shown bare), `STEER_NOTE_MAX = 2000`, `steerNoteIssue`, and the cancel copy (`CANCEL_QUESTION_*`, `CANCELLED_LABEL`). |
| `screens/TaskControls.tsx` | `useTaskControls()`: the Pause / Steer / Resume `RowControl`s for every Activity tab plus the Steer note form (label, `maxLength 2000`, counter, Send gated by note + row, Ctrl/Cmd+Enter, note cleared only on an applied answer). Gate: the server's `tasks.control` row speaks first (absent → PRECONDITION "not offered", disabled → its typed reason kind); with the row enabled, the task axis says which control applies. |
| `state/loopSummary.ts` | `useLoopSummary` (ETag revalidated read, schema checked), `loopCount` (null → `not counted · <reason_code>` from `absent`, else `not published`; never 0), `loopSummaryEmpty`. |
| `state/verifyRunner.ts` | `useRunnerStatus` (ETag, polled while consent ACTIVE and not DONE), `pageDriver` (RUNNER / PAGE / WAIT / NONE), `runnerChips`, `runnerLastStepLine`, fallback / runner copy. |
| `state/preferences.tsx` | `PreferencesProvider` (one GET per module mount under `["ai-native", actor, "@user", "preferences"]`; keyed save with CAS on `expected_seq`, one idempotency key per intent reused on a transport retry; 409 conflict → re-read and hand back the new head; 422 → `field_path` + `limit` from the typed details), `consumeLanding`, `rangeStartIndex`, `EMPTY_PREFERENCE_VALUES`, `NOT_APPLIED_FIELDS`, `PREFERENCE_PROFILE_ADMITTED`. |
| `shell/PreferencesDialog.tsx` | `SettingsButton` + `PreferencesDialog` (module `Drawer`): every contract field (`not set` for null), budget inputs with today's limit, `in use` (= `budget_effective`) and `clamped to today's limit`; model profile state + reason; `grants NONE`; an "applied in this version" section listing what is saved but not applied; Save → server revision; typed outcomes. |
| `__tests__/s12P4b.test.tsx` | 28 tests (see §4). |

### Edited

| File | Purpose |
|---|---|
| `api/types.ts` | Aliases: `InteractionCancelRequest/Result`, `AiNativeLoopSummary(+Part)`, `AiNativeBatchRunnerStatus`, `AiNativeUserPreferences`, `…Values`, `…SaveRequest/Result`. |
| `api/aiNativeClient.ts` | `aiNativeApi.cancelInteraction` (CSRF write), `aiNativeApi.loopSummary` (revalidatable read), `preferencesApi.get/save` (memory error path → typed details), `UnexpectedDocumentError` + `expectSchema` (a body with another `schema_version` is refused, never drawn). |
| `api/experimentsClient.ts` | `experimentsApi.runnerStatus` (revalidatable read). |
| `api/queryKeys.ts` | `loopSummary`, `runnerStatus`, `preferences` keys; `USER_SCOPE` sentinel (preferences are per user). |
| `api/aiNativeRefusal.ts` | The lead's 3 `CODES` lines; `S12_P4B_COPY` + `CODE_COPY` sentences for the 3 codes. (This also fixes the merged tree's FE tsc error.) |
| `state/ConversationStore.tsx` | `control(kind, note?)` (STEER note), `controlPending` (busy only, nothing optimistic), `controlNote` via `controlAnswerLine`; `cancelInteraction` (gated by the card's reply affordance, one per card, key per intent, CSRF; adopts the server's CANCELLED row; typed refusal per card; conflict → snapshot re-read), `cancelRefusal`, `cancelPending`. |
| `screens/StartResearch.tsx`, `WriteIndicator.tsx`, `RefineCandidate.tsx`, `VerifyProbe.tsx` (single probe), `ReadResults.tsx`, `NextVersion.tsx` | Pause / Steer / Resume replaced by `useTaskControls().rows` + the Steer form under the controls row; `TASK_CONTROL_PENDING` and every `NOT_BUILT` removed; `InteractionCard` call sites → `SessionInteractionCard` (reply + cancel). 04 batch keeps its own experiments.pause_dispatch / resume_dispatch / steer rows. |
| `screens/InteractionCard.tsx` | CANCELLED closed reason (`cancelled · no answer recorded · the task stopped · <iso>`); `Cancel question` (same reply affordance) → `CancelConfirm` (second step, the task stops) → one request; `CancelRefusalLine` (code verbatim + the screen's words); `SessionInteractionCard`. |
| `screens/AnalysisCard.tsx` | `ApprovalCard` gets the same cancel (row control typed with `blocked(reason, kind)`; a cancel grants no analysis). |
| `screens/LoopMap.tsx` | `LoopSummaryCard` ("Your work": sessions, running jobs, approvals, attention; loading / empty / unavailable / denied each its own `data-loop-state`); Settings in the head; landing preference applied once per entry. |
| `screens/VerifyProbe.tsx` (batch) | Runner status read + chips (`data-runner-status`, `data-runner-driver`), last step, copy; the page continuation drives only when `pageDriver === "PAGE"`; runner key invalidated after START/STOP, refetched after each page step. |
| `shell/AiNativeShell.tsx` | `SettingsButton` in header row 1. |
| `shell/ProviderPanel.tsx` | Model-profile pre-fill in `ProviderSwitch` (once; only when no profile is bound, the preference state is ADMITTED and this capability read lists it; Confirm still sends the switch); otherwise a note with state + reason, never pre-selected. |
| `chart/SvgChartRenderer.tsx` | `chart_view.price_scale` / `default_range` set the initial market scale and window once (LOG falls back to price with `LOG_NEEDS_POSITIVE` when not applicable); any view-bar click marks the view as the reader's; `data-chart-preference` note. |
| `AiNativeModule.tsx` | `PreferencesProvider` around the module; `ContextPanelPreference` (applies `layout.context_panel` once per mount). |
| `state/axes.ts` | Activity words for `interaction.answered` CANCELLED. |
| `aiNative.css` | `.an-loop-counts/-group/-count`, `.an-runner-status` (tokens only, responsive rule shared with `.an-capability`). |
| Tests updated on purpose | `f2` (one reason line now `Pause · Steer · Resume · tasks.control not offered for this task`, kind PRECONDITION), `readResults`, `s12P4a02/03/04/05/06` (Pause is `tasks.control`, never NOT_BUILT), `s12P4aShell` (guard: no `NOT_BUILT` exception left), `refusal` (code count 171 → 174), `screens` (00 failure test scoped to the Resume card: the counts card is its own typed state), `provider` (+2 pre-fill tests, `GET preferences` stub). |

### Outside ai-native

| File | Purpose |
|---|---|
| `upgrade/ai_native_loop/implementation/FEATURE_ACTION_TEST_MATRIX.json` | 8 rows updated (indent 1, non-ASCII kept, 236 rows, ids unique). |
| `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json` | The 5 new routes: `unused_capability` true → false and the "consumer is pending" sentence replaced by the consumer; nothing else. All 5 are consumed. |

## 2. Matrix rows closed

All `status: NOT_RUN` (real lanes not run); classification `OK_UNIT_ONLY`; `fe_test_gap: false`; refs `path:line :: title [UI_FIXTURE lane]`; a `S12-P4B:` notes suffix.

| feature_id | FE locator | refs added (s12P4b.test.tsx unless named) |
|---|---|---|
| QF-00-07 Loop Map counts | `screens/LoopMap.tsx` LoopSummaryCard · `state/loopSummary.ts` | :239 pure counts, :271 schema guard, :474 counts + absent part, :492 empty / unavailable / denied, :509 If-None-Match |
| QF-SH-06 Pause | `screens/TaskControls.tsx` on 01–06 | :224 rules, :299 one PAUSE, nothing before the answer, :327 applied:false verbatim, :376 row absent / disabled, :276 NOT_BUILT guard |
| QF-SH-07 Steer (fe_test_gap closed) | `screens/TaskControls.tsx` Steer form | :224, :347 note form / limit / Ctrl+Enter / refusal keeps note / applied clears, :376 |
| QF-SH-08 Resume | `screens/TaskControls.tsx` | :224, :299 (Resume after the re-read), :335 PAUSED only + TASK_NOT_PAUSED, :376 |
| QF-SH-13 cancel | `screens/InteractionCard.tsx`, `AnalysisCard.tsx` ApprovalCard, `ConversationStore.cancelInteraction` | :409 confirm → one cancel → server CANCELLED row, :436 409 EXPIRED typed + re-read + key reused after transport failure, :459 disabled reply row |
| QF-04-14 runner status | `screens/VerifyProbe.tsx` · `state/verifyRunner.ts` | :248 driver rule, :576 BACKEND_RUNNER chips, page sends nothing, :594 PAGE_FALLBACK steps with the shared key, :603 refused read → typed + page fallback |
| QF-BE-12 preferences | `shell/PreferencesDialog.tsx`, `state/preferences.tsx`, chart, ProviderPanel, module | :257, :266, :632 Settings + save, :667 CAS conflict, :688 422 limit, :702 refused read, :712 landing, :722 context panel, :729 chart view; `provider.test.tsx:473` pre-fill ADMITTED, `:485` NOT_ADMITTED |
| QF-GW-41 runtime packs | none (no FE surface) | `research/versionOptions.full06.test.tsx:44`, `s12P4a04.test.tsx:323` (bound New Run hand-off) |

Matrix totals after P4B: OK_UNIT_ONLY 229, REMOVED_BY_DECISION 3, MISSING_IMPLEMENTATION 2, NO_OP 1, UNMAPPED 1. Open rows: QF-00-08 (protected hook), QF-02-25 (BR-51 helpers, BE), QF-06-10 (native provider excluded), QF-BE-01 (ops metrics, not FE).

Item 6 (P2B §5): `version-options` (GET) and `window-suggestions` (POST, CSRF) stay browser calls of Research New Run (`src/research/setupClient.ts`, used by `NewRun.tsx`; tests `research/versionOptions.full06.test.tsx`, `research/newRun.s02linked.test.tsx`). AI Native reaches them through the bound New Run hand-off of P4A (`s12P4a04.test.tsx:314/323`). 04's own Check plan uses the P2B server-side setup-options producer. Nothing to build in FE.

## 3. Decisions (proposed DX rows; thanhvuong owns per A2 §2.1)

| DX (proposed) | Row(s) | Decision |
|---|---|---|
| DX-P4B-01 | QF-SH-06/07/08 | One shared `useTaskControls()` for every Activity tab (01, 02, 03, 04 single probe, 05, 06). The `tasks.control` row decides first (absent → PRECONDITION "not offered for this task", disabled → its typed kind); with the row enabled, the snapshot's task axis gates each control (PAUSE RUNNING, RESUME PAUSED, STEER RUNNING/PAUSED/WAITING_INPUT). The server still re-checks; a stale snapshot gets the server's `applied:false` reason, shown verbatim. Nothing changes on screen before the answer; the controls are only `aria-busy`. |
| DX-P4B-02 | QF-SH-07 | Steer is a note form under the controls (textarea, maxLength 2000, trimmed, required, counter); the note lives only in the form and is cleared only by an applied answer. STEER sends no other field. |
| DX-P4B-03 | QF-SH-13 | Cancel is offered on question and approval cards, gated by the card's `interactions.reply` row (no new action id, P2A DX-8), with a confirm step (the task stops). The request goes from the conversation store (`aiNativeApi.cancelInteraction`, CSRF, `{revision, idempotency_key}`), not the dispatcher allowlist (no ActionId for it); one per card, one key per (card, revision) reused on a transport failure, dropped on a typed answer. 409 EXPIRED / SUPERSEDED → typed line on the card + snapshot re-read. |
| DX-P4B-04 | QF-04-14 | The page continuation drives only when the runner status answered `PAGE_FALLBACK`, or the runner read was refused / unreadable (typed, shown, S11-B5 fallback); `BACKEND_RUNNER` → never; while the read is in flight → wait. Both drivers share the key `continue:<cid>:<node>`, so a race (e.g. a refused read while a runner is present) replays rather than double-creates. |
| DX-P4B-05 | QF-BE-12 | Applied: `chart_view.price_scale` + `default_range` (the chart's initial display, once per chart mount, reader clicks win), `layout.landing` (LAST_SESSION opens the newest readable session once, only when the module mount began at the Loop Map), `layout.context_panel` (agent column Context tab at module mount), `model_profile_ref` (provider-switch pre-fill only when ADMITTED and listed). Saved but not applied: `layout.details_drawer` (auto-opening a modal steals focus), `chart_view.volume_pane` (no volume pane), `budget_defaults` (no form pre-fill yet), `display.*` (Portal shell owns display). The dialog lists these. |
| DX-P4B-06 | QF-BE-12 | A CAS conflict resets the form to the re-read head and says so ("your unsaved choices were not applied"); the reader re-applies. No silent overwrite, no auto-merge. |
| DX-P4B-07 | QF-00-07, QF-04-14, QF-BE-12 | New reads check `schema_version`; a body of another shape is refused as unreadable (`UnexpectedDocumentError`), never drawn. |
| DX-P4B-08 | QF-00-07 | "Your work" card: a null part reads `not counted · <reason_code>` from `absent`, a null with no `absent` entry reads `not published`; published zeros everywhere = typed empty; the Loop Map's Settings button sits in its head. |

## 4. Tests run (sandbox, macOS)

- **Type check** `npx tsc --noEmit -p tsconfig.json`: 118 errors total = 96 `features/roadmap-task-board` (no node_modules for that frontend in the sandbox) + 22 `src/research/*` TS1149 macOS casing. **0 in ai-native.** Baseline before P4B: 119 (the extra one was ai-native `aiNativeRefusal.ts` missing the 3 P2B codes; fixed).
- **AI Native vitest** `npx vitest run src/features/ai-native`: **48 files passed, 1 skipped; 739 passed, 16 skipped, 0 failed** (two consecutive runs). Baseline before P4B: 47 passed / 1 skipped files, 709 passed / 16 skipped. +30 tests (28 in `s12P4b.test.tsx`, 2 in `provider.test.tsx`). The 16 skips are the contract-parity tests (no control-api node_modules in the sandbox).
- `npx vitest run src/execution/disabledReason.test.ts`: 2 passed.
- **r2Ledger** `npx vitest run src/execution/r2Ledger.test.ts`: **1 file, 22 passed.**
- **Failing-first:** the modified product files were swapped for their HEAD copies (new files kept), the new tests run, then restored (32 modified files back): **26 failed / 4 passed** — the 4 passing are pure tests of the new pure modules (task-control rules, loop counts, driver, range index).
- `npx tsc -p e2e/ai-native/tsconfig.json --noEmit`: 152 errors, all in `apps/control-api/src/**` contract files (no control-api node_modules in this sandbox); no e2e file was edited and none references the removed constant.
- Not run: control-api / contracts (no change), e2e (no browsers), anything real-lane.

## 5. NOT_DONE

| Item | Reason |
|---|---|
| Real / E2E lanes for all 8 rows | UI_FIXTURE only; status stays NOT_RUN. |
| `layout.details_drawer`, `chart_view.volume_pane`, `budget_defaults` pre-fill, `display.*` | Saved and shown, not applied (DX-P4B-05); no consumer surface in this version. |
| Model-profile pre-fill on a session with a bound profile | By design not pre-filled (the bound profile is the session's); only an unbound session pre-fills. |
| A dedicated `interactions.cancel` dispatcher allowlist entry | The contract has no ActionId for it (P2A DX-8); the store path carries the same key / CSRF / lock rules. |
| a11y in a real browser | Focus order of the Steer form, Settings drawer and cancel confirm at 1280/1440/1680; jsdom covers labels, `aria-describedby`, `aria-busy`, roles, the module Drawer's trap. |
| e2e fixture specs for P4B surfaces | Not written (allowed but optional); browsers not installed. |

## 6. Backend requests

None blocking. Observations for codex / P2 owners (no change needed for P4B):
- The `tasks.control` affordance is one row for all controls; the FE gates per control from the task axis. A per-control `required_inputs` / allowed-controls list on the row would let the server state it directly (optional).
- A cancel `ActionId` (or a `cancel_allowed` flag on the reply row) would let the dispatcher allowlist carry cancel like other writes (optional).
