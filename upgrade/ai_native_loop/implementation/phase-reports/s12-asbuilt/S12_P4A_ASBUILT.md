# S12 P4A as-built · frontend 00–06: missing controls, no-ops, unmapped tests, defects

| Item | Value |
|---|---|
| sandbox | agent sandbox at `b9e6b650`, merged by the lead (see `../S12_P2_P4.md`) |
| scope | `apps/portal/frontend/src/features/ai-native/**` + the closed rows of `upgrade/ai_native_loop/implementation/FEATURE_ACTION_TEST_MATRIX.json`. No backend, contract, migration, e2e, protected-file, tsconfig or Dockerfile edit. |
| lane | Every test below is the **UI_FIXTURE / unit lane** (fetch stubs, jsdom). No real-lane run; every matrix row still has `status: NOT_RUN`. |
| how | Lead built the shared infra and 00/01/shell/chart/auth; three forks did 02+03, 04 and 05+06 on disjoint files; lead merged their shared requests (`research_compare` target, `ai_native_read` return origin). |
| diff | 47 files changed, +2728 / −875 lines, plus 10 new files, 1 deleted (`screens/MarketPane.tsx`). |

## 1. Files changed

Paths are relative to `apps/portal/frontend/src/features/ai-native/`.

### Shared infrastructure (lead)

| File | Purpose |
|---|---|
| `state/disabledReason.ts` | Adds `DisabledKind` (`NOT_BUILT` · `NOT_PERMITTED` · `NOT_ENABLED` · `UPSTREAM` · `SOURCE_INVALID` · `PRECONDITION`), a kind for every closed `ActionReasonCode`, `reasonKindOf()` and `NOT_BUILT_PREFIX` (A2 §2.1, two columns). |
| `shell/ActionButton.tsx` | Adds `ActionState.kind` and `blocked(reason, kind)`. `actionState()` gives kinds: an absent affordance is `NOT_ENABLED`, a local block is `PRECONDITION`, a server code maps to its kind. `AbsentAction` requires `kind`. Reasons render `data-reason-kind`, and a NOT_BUILT reason reads "not built yet · …". `ActionRow` groups the reason line by reason and kind. |
| `state/navigation.ts` (new) | `useResolveNavigation()`, `navigationAffordance()` (matched by `navigation_target.target_key`), `navigationState()` and `navigationRefusal()`. Every in-module navigation goes through `navigation.resolve`. |
| `api/actionDispatcher.ts` | `navigation.resolve` now carries history `state`, the New Run `binding` and the Compare `pair`. A row published for another target is rejected (`ACTION_MISMATCH`). |
| `routes.ts` | Adds `NewRunBinding`: `new_run` opens New Run's own `?alpha=&av=` prefill (closes VD-F04-1). Adds `ComparePair` with the `research_compare` target (Research `compareHref`, pair mode) and the `ai_native_capability` target. |
| `state/returnContext.ts` | Adds the `ai_native_read` origin ("Back to 05 Read"). |
| `shell/LibraryDialog.tsx` | `OpenFocusButton` goes through `navigation.resolve` and takes `state`. New `ResolveLink`: a real href from the allowlist, with a plain click going through `navigation.resolve`. `LibraryButton` gets `content`/`className` so it can serve as the identity-bar opener. |
| `shell/AiNativeShell.tsx` | The identity bar is now a button that opens the source picker (QF-SH-23). Loop Map and step links use `ResolveLink`. |
| `state/WorkspaceStore.tsx` | One view context per tab and session, kept in sessionStorage and adopted from Resume state (QF-00-05). Adds `pendingRunRef` (QF-00-03) and `useOptionalWorkspace()`. |
| `state/ConversationStore.tsx` | `rejectedRefusal()`: a locally rejected send, control or mode switch is shown, never dropped. Mode is no longer optimistic (`modePending`). The STOP/RESUME task id falls back to the row's `target_ref`, with a visible "not sent" note. Adds composer `attachments` (≤8 refs). |
| `AiNativeModule.tsx` | Session end (401 or logout via `onSessionEnded`) removes the `["ai-native"]` queries, clears `ai-native:*` sessionStorage and renders a typed "session expired" panel with Sign in again. A different actor in the same tab clears only the previous actor's state. |
| `chart/SvgChartRenderer.tsx`, `chart/chart.css` | Display-only view bar: zoom in/out, earlier/later, all bars, Go to date (UTC) and price/%/log placement for the market pane only; printed values stay verbatim (QF-SH-27). |
| `aiNative.css` | Rules for the attach row, inline forms and the identity button (tokens only). |

### 00 / 01 / shared cards (lead)

| File | Purpose |
|---|---|
| `screens/LoopMap.tsx` | Start, 05 Read, 01 Start and Resume are `ResolveLink`s; Resume carries `view_context_id`. Discuss a run opens a run picker (`ChooseRunCard`, server ACL list) and hands `discuss_run_ref` to 01. Coverage comes from the server's `coverage` field. |
| `screens/ChooseRunCard.tsx` | `pinLabel` prop ("Discuss" on 00). |
| `screens/StartResearch.tsx` | The 01 data pick is non-optimistic, with a visible refusal. Unpin per pinned ref in Context. The `choose data` button focuses the data card. A discuss-run banner with Clear. Analyze this opens the formula form. Test this claim routes to 02; the dock tools route to 03/02/02/04. Focus is removed, and so is the drawing-rail text. Composer: Cmd/Ctrl+Enter follows Send's state, attach chips, mode buttons show `aria-busy`, and the dead disabled `+` is removed. Activity: Branch routes to 06; Pause/Steer are `blocked(TASK_CONTROL_PENDING,"NOT_BUILT")` (P4B). Send to full verification goes to New Run, bound. `ToolbarAbsent` requires `kind`. |
| `screens/FormulaAnalyze.tsx` (new) | 01 FORMULA analysis form (`buildSpec`, binding null): one `POST analyses` with an idempotency key per input; shows the server's id and status, then "Read it on 02 Write". |
| `screens/EvidenceCard.tsx` | Open evidence is a `ResolveLink` (`evidence_hub`, built from `card.run_id`), never `card.open_path` (QF-SH-38). |
| `screens/BriefCard.tsx`, `screens/CheckCandidate.tsx`, `shell/ScopeBanner.tsx` | `AbsentAction` kinds taken from the affordance state. |
| `screens/MarketPane.tsx` | Deleted (dead code; nothing imported it). |

### 02 / 03 (fork)

| File | Purpose |
|---|---|
| `screens/WritePathA.tsx` | Each write reads its own affordance (`writeState`); absent means disabled with NOT_ENABLED. Dock Check carries `RefineEntryState` through `OpenFocusButton`. |
| `screens/WriteIndicator.tsx` | Indicators and Snapshot removed. Composer rows route to 05/06/04/New Run (bound). Import source reads only the `alpha_import` row. The Next line and Quick probe go through `navigation.resolve`. Activity controls follow the 01 pattern. |
| `screens/SourceEditor.tsx` | `branchBlockedReason` prop. |
| `state/drafts.ts` | `pathAView`: an absent `proposal.apply` / `preview.request` means disabled. |
| `state/refine.ts` | CTA `FIX`, `smallerQuestion`, the version-conflict and bytes-moved codes, and next-action copy. |
| `screens/RefineCandidate.tsx` | Fix problems is a real send to Build, with `data-action-id` fixed. Apply fix / Reject added. Recover card with Align and re-check and Ask a smaller question. Next actions for semver conflict and digest mismatch. Register, Branch to edit and Test parity are gated by their affordances. Update chart routes to 02; Indicators removed. New Run is bound. |

### 04 (fork)

| File | Purpose |
|---|---|
| `screens/VerifyProbe.tsx` | `NavButton` through `navigation.resolve` for every 04 link. Dock Run with QuantBT uses the same handler as Approve & run. Check plan and cold Prepare are gated by their rows. PLAN_HEAD_CONFLICT banner with Reload plan. Register on 03 routes with the revision. Branch goes through resolve. Selection in-flight lock with latest-wins. The batch Activity copy is fixed. Composer Actions reworked. |
| `state/verify.ts` | New copy: Review setup / full verification are bound (VD-F04-1), plus plan-head and dock strings. |

### 05 / 06 (fork)

| File | Purpose |
|---|---|
| `screens/ReadResults.tsx` | All navigation goes through resolve, gated by the row for that target only. Metric "open ›" carries a return context. Run Library and Lineage buttons. Compare picker. Open Run Progress. Dock routes. Snapshot removed. Lesson and decision gates. Activity kinds. |
| `screens/NextVersion.tsx`, `state/nextVersion.ts` | drafts.create gate. Composer rows run or route. New Run bound. Keep and Branch copy say what the handler does. Indicators uses the shared picker. Capsule "Newer" (backward). Hand-offs go through resolve. |

### Tests

| File | Purpose |
|---|---|
| `__tests__/controlApiContracts.ts` (new) | Portal-web image fix: control-api schemas load through `import.meta.glob` (a transform-time pattern, not a module reference), typed by a local `SchemaModule`. |
| `__tests__/writeContract.test.ts`, `__tests__/refineContract.test.ts` | Use the loader; there is no static or `typeof import()` reference to control-api any more. |
| New suites | `__tests__/s12P4a01.test.tsx` (23), `s12P4aShell.test.tsx` (16), `s12P4a02.test.tsx` (13), `s12P4a03.test.tsx` (14), `s12P4a04.test.tsx` (13), `s12P4a05.test.tsx` (13), `s12P4a06.test.tsx` (10). |
| Existing tests updated where behaviour changed on purpose | actionButton, f2, readResults, refineCandidate (stale title renamed), s11A1, s11B1, s11F2, screens, verifyBatch, verifyProbe, writeIndicator, writeIndicatorPathA. |

## 2. Matrix rows closed

72 rows were updated in the sandbox `FEATURE_ACTION_TEST_MATRIX.json`. For each one: `classification`, `blocker_category`, `fe_test_gap=false`, new `fixture_or_unit_refs` (`path:line :: title [UI_FIXTURE lane]`) and a `notes` suffix. `status` stays `NOT_RUN`. The file still loads as valid JSON.

| Class at P1 | Rows → new class |
|---|---|
| MISSING_IMPLEMENTATION (19) | QF-00-03, SH-17, SH-23, SH-27, 01-02, 01-05, 01-09, 01-14, 03-06, 03-07, 03-13, 03-16, 03-17, 04-05, 04-06, 04-19, 05-13, 05-14 → OK_UNIT_ONLY. SH-28 → REMOVED_BY_DECISION. |
| NO_OP (12) | 03-12, 05-05, 01-11, 02-30, 03-19, 04-22, 05-20, 05-21, 06-16, SH-09 → OK_UNIT_ONLY. 01-15 and 03-20 → REMOVED_BY_DECISION. |
| UNMAPPED (13) | 00-04, 00-10, SH-03, SH-15, 01-03, 01-08, 02-02, 02-09, 02-22, 02-23, 04-24, 06-14, 06-15 → OK_UNIT_ONLY. |
| FE test gaps (OK_UNIT_ONLY) | 00-06, 02-11, 04-01, SH-07 left open (P4B), 06-10 left open (provider). |
| Defect rows (already OK_UNIT_ONLY; refs and notes added) | 00-01, 00-05, SH-04, SH-05, SH-38, 01-01, 02-01, 02-04, 02-05, 02-07, 02-19, 03-04, 03-09, 03-14, 03-18, 04-02, 04-11, 04-18, 04-21, 05-06, 05-07, 05-22, 06-03, 06-11, 06-13. |

Matrix totals after P4A: OK_UNIT_ONLY 221, REMOVED_BY_DECISION 3, MISSING_IMPLEMENTATION 5, NO_OP 4, UNMAPPED 1. Of the 13 rows not closed, 10 are below, and they are exactly the rows the brief excluded or that need a backend:

| Row | Why it stays open |
|---|---|
| QF-00-07 | CONTRACT_MISSING (P4B) |
| QF-00-08 | PROTECTED_HOOK_NOT_MOUNTED |
| QF-SH-06, QF-SH-07, QF-SH-08 | Task Pause / Steer / Resume (P4B contract) |
| QF-SH-13 | Interaction cancel (P4B) |
| QF-02-25 | BR-51 helpers (BE_MISSING) |
| QF-04-14 | Runner projection (P4B) |
| QF-06-10 | NATIVE_PROVIDER_EXCLUDED |
| QF-BE-01 | Backend ops metrics; not FE scope |

## 3. Decisions (proposed DX rows, thanhvuong owns per A2 §2.1)

| DX (proposed) | Row(s) | Decision |
|---|---|---|
| DX-P4A-01 | all | Disabled reasons carry a kind. `NOT_BUILT` is AI-Native work still to do; `NOT_PERMITTED / NOT_ENABLED / UPSTREAM / SOURCE_INVALID / PRECONDITION` are typed rules. An absent affordance is `NOT_ENABLED`, never enabled. A source guard allows `NOT_BUILT` only on the P4B task controls Pause / Steer (`TASK_CONTROL_PENDING`). `PRECONDITION` is added as the typed kind for reachable session states (no session yet, nothing to resume, in flight). |
| DX-P4A-02 | all navigations | Every in-module navigation goes through `navigation.resolve`. The server row is matched by `navigation_target.target_key`; a target with no published row opens through the local allowlist alone. Links stay real `<a href>` (`ResolveLink`) so open-in-new-tab works. Two exceptions remain: the session route move after the first Send (ConversationStore), and the shell's `Back to <origin>` (already allowlisted by `returnLinkOf`). |
| DX-P4A-03 | QF-00-03 | Discuss a run on 00 = a picker over the server's ACL-filtered Run Library list → 01 with `discuss_run_ref` in history state → the first Send's `initial_context` RUN ref (the server checks it). No run is ever preselected. The 05 cold entry stays one click away. |
| DX-P4A-04 | QF-00-05 | The view context is per tab and session (sessionStorage `ai-native:view:<actor>:<session>`), so a reload or Resume reuses the persisted 04 selection. A second tab still gets its own. |
| DX-P4A-05 | QF-SH-17 | Attachments are the session's own pinned refs only (ATTACHABLE_KINDS, ≤8), sent as `attachments`. File/OCR attachments are typed `NOT_ENABLED`: there is no core contract. |
| DX-P4A-06 | QF-SH-27 | The view controls are display-only: zoom, pan buttons, Go to date in UTC, and price/%/log placement for the market pane (a formula pane keeps its scale; printed values stay verbatim). The 01 RANGE presets remain the `context.update` contract. Drag/wheel pan and a timeframe switch on the chart are not built (01's CLOCK pin is the timeframe). |
| DX-P4A-07 | QF-SH-28 | The drawing rail is removed: no context or selection contract carries a sketch. A range selection is the existing chart brush. |
| DX-P4A-08 | QF-01-09 | Analyze this on 01 with a session = a FORMULA analysis form (no data needed). Before a session, picked data opens 02 for candles; with neither, it is disabled with a precondition. |
| DX-P4A-09 | QF-SH-09 | Activity Branch on 01–05 opens 06 through `navigation.resolve`; branches.create runs there. |
| DX-P4A-10 | QF-01-11 | Test this claim on 01 opens 02 on the session; a disabled server `experiments.prepare` row keeps its reason. |
| DX-P4A-11 | QF-01-14 | The 01 dock tools route: Check → 03, Update chart / Review changes → 02, Run with QuantBT → 04. |
| DX-P4A-12 | QF-01-15 | Focus is removed on 01 (no chart there). |
| DX-P4A-13 | QF-02-30, QF-03-20 | Indicators (BR-51) and Snapshot are removed from the 02/03 toolbars. The composer rows route with the binding. |
| DX-P4A-14 | QF-03-12 | Fix problems = one `conversation.send` to Build with the DRAFT ref, gated by Send. |
| DX-P4A-15 | QF-03-16 | Align and re-check = re-read the head, then `authoring.validate`. 03 has no registered version to prepare. |
| DX-P4A-16 | QF-03-19 | Update chart on 03 opens 02, unless the head preview is already drawn. |
| DX-P4A-17 | QF-04-06 | 04 does not register inline (that needs 03's Check plus exact-bytes confirmation). It routes to 03 with `RefineEntryState`. |
| DX-P4A-18 | QF-04-18 | The selection POST gets an in-flight lock with latest-wins. A real idempotency key needs a contract field (P4B / backend). |
| DX-P4A-19 | QF-04-22 | Quick probe is removed on 04 (the plan is the probe). Counterexamples is real. Send to full verification goes to New Run, bound. The batch Steer is `experiments.steer`. |
| DX-P4A-20 | QF-05-05 | Open in Compare = a second-run picker, then the Research Compare pair route (`research_compare`). No local effect sizes. |
| DX-P4A-21 | QF-05-20 | Cancel run on 05 opens Run Progress (`run_progress`), where cancel lives. |
| DX-P4A-22 | QF-05-21 | 05 dock: Check → 03, Update chart / Review changes → 02, Snapshot removed. Legend hide/show and the brush band are presentation only. |
| DX-P4A-23 | QF-06-15, QF-06-13 | The Keep / Branch copy states exactly what the handlers do. Send to full verification on 06 goes to New Run, bound, instead of prepare. |
| DX-P4A-24 | QF-06-16 | Each 06 composer row runs or routes with the session; Indicators uses the shared picker. |
| DX-P4A-25 | auth | A session end (401 / logout) drops every AI Native query and tab copy and shows a typed state. Re-login is the Portal AuthGate path (Sign in again = reload). |
| DX-P4A-26 | image build | Parity tests load control-api schemas only through `import.meta.glob`, so the frontend can be type-checked without control-api. |

## 4. Tests run (sandbox, macOS)

- **Frontend type check:** `npx tsc --noEmit -p tsconfig.json` shows 22 errors, all of them `src/research/*` TS1149 file-name casing (macOS only; the same 22 as baseline). There are 0 errors in ai-native.
- **AI Native suite:** `npx vitest run src/features/ai-native src/execution/disabledReason.test.ts` gives **49 files, 727 passed, 0 failed, 0 skipped**.
  - Baseline at P1 HEAD: 40 files, 607 passed, 16 skipped. The 16 skips were the contract-parity tests: control-api had no `node_modules` then, so they ran unskipped only after `npm ci` in control-api.
- **e2e type check:** `npx tsc -p e2e/ai-native/tsconfig.json --noEmit` has 0 errors. The e2e specs were not run: Playwright browsers are not installed in the sandbox, and installing them is outside the allowed paths.
- **Full frontend vitest:** see §6.
- **Portal-web image build check (coordinator item):**
  - a one-off sandbox script copies only what `deploy/images/portal-web.Dockerfile` copies (frontend, roadmap frontend, `packages/contracts/{generated,fixtures}`; no `apps/control-api`) into a scratch directory and runs `tsc -b` there.
  - With P4A: **0 TS2307**; the 22 remaining errors are the macOS casing ones.
  - Same layout with the two HEAD test files put back: **8 TS2307** (writeContract 15/18/105/106/110/111, refineContract 19/22), which reproduces the image failure.
  - `grep -rn "control-api/src" apps/portal/frontend/src --include='*.ts' --include='*.tsx'`: in ai-native, only comments and the glob pattern string remain, with no `import`/`from` of control-api. The `src/execution/*` hits are `readFileSync` path strings, not module references, and are outside P4A scope.
  - `s12P4aShell.test.tsx` "no static or type import of control-api source under the frontend src" enforces this.
- **Not run:** control-api and contracts tests (no backend or contract change). Nothing real-lane.

## 5. NOT_DONE (with reason)

| Item | Reason |
|---|---|
| QF-00-07, QF-SH-06/07/08, QF-SH-13, QF-04-14, user preferences | Excluded by the brief (P4B, needs new server contracts). Pause/Steer are typed NOT_BUILT and allowlisted. Resume stays PRECONDITION. |
| QF-00-08 | Protected Journey/Registry hook not mounted (Bobby). |
| QF-02-25 / BR-51 helpers | BE_MISSING. Helper NOT_COMPUTED stays visible in Layers/Plots; the toolbar decorations are removed. |
| QF-06-10, QF-06-09 | Provider export excluded (native provider). 06-09 was not in the item list. |
| QF-04-18 true idempotency key | The selection request schema is strict, so a key needs a contract field. The in-flight lock is done. |
| QF-SH-27 drag/wheel pan and chart timeframe switch | Not built; the button pan and the CLOCK pin cover the behaviour. |
| 05 readout-card findings clickable | Only the results-grid metrics open their source (QF-05-13 partial on findings). |
| 03 cold-entry picker child | "opens a child draft" is not gated by drafts.create: there is no cold-entry read to gate it. |
| Test order | The P4A tests were written alongside each change in this package, not committed failing first; they fail against P1 HEAD by construction (new controls, attributes and guards). |
| a11y needing a real browser (P5+) | Real Tab/Shift-Tab order and focus visibility at 1280×900, 1440×900 and 1680×1000. Pane collapse/scroll keeping CTA, composer, close and retry reachable. Contrast with real tokens. Axe on the new controls (attach row, view bar, identity button, discuss picker, formula form). Reduced motion at runtime. Live regions not stealing focus during streaming. The expanded-conversation follow-up. jsdom covers: labels, `aria-describedby` reasons, `data-reason-kind`, no tabindex / scrollIntoView / raw hex, the reduced-motion rule present, and dialog focus (existing CA-23 tests). |

## 6. Full frontend vitest

`npx vitest run` over all of `apps/portal/frontend`: 516 files, of which 498 passed and 18 failed; 28107 tests passed, 263 failed, 2 expected-fail, 3 skipped. The log stayed in the sandbox. None of the 18 failing files imports ai-native, and P4A touched no file outside `src/features/ai-native/**`.

Control run: the same 18 files at pristine P1 HEAD, unpacked with `git archive HEAD` into a scratch directory with the same node_modules. 17 of the 18 failed there as well. These are the macOS-only `src/research/DataDeclaration.ts` vs `dataDeclaration.ts` casing collision (the same issue as the 22 TS1149 errors) and `execution/realtimeProducerConsumer`.

The 18th file, `research/engineAtlas.f3.test.tsx`, passes 10/10 when run alone in the sandbox. It failed only under full-suite load, a timing flake rather than a regression.

The lead should re-run on Linux to confirm.
