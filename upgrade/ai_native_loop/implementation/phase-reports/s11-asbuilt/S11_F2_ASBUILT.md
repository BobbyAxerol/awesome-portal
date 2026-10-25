# S11-F2 as-built · frontend audit fixes + strict-lane walkers (wave 5)

Tree `../sb_s11_f2` (copy of `../base_w5` = b621d17e). No git write, no install, no network, no listener beyond the strict-lane script (DIST mode: `page.route` only). Scope (diff against `../base_w5`, skipping node_modules, dist, *.tsbuildinfo): 36 paths (`f2work/finish1.txt`), all inside the F2 file list (`FE/**`, `apps/portal/frontend/e2e/ai-native/**`, and for item 1 only: `AN/session.contract.ts`, `AN/session.service.ts`, `AN/analysis/**`, `apps/control-api/test/ai-native-session.contract.spec.ts`, `apps/control-api/test/ai-native-s11-f2.spec.ts`, the openapi hand patch + regenerated d.ts). `tsconfig.tsbuildinfo` restored from base (byte-equal). Every changed file ends with exactly one newline, no trailing whitespace; no hex, `tabIndex` or `scrollIntoView` added in product sources. Shared hunks are marked `// S11-F2`. Question cards not touched (K2).

## Files

- Backend new (A): `AN/analysis/counterexamples.logic.ts` (pure gate, affordance, execution re-check).
- Backend shared (M, marked `// S11-F2`): `AN/session.contract.ts` (ActionId `analysis.find_counterexamples` after `brief.save`; reason codes `AI_NATIVE_REASON_NO_EPISODE_ANALYSIS`, `AI_NATIVE_REASON_NOT_COMPARABLE`; error code `AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED`; optional `counter_of_analysis_id` on `AiNativeEpisodeRequestSchema`), `AN/analysis/analysis.ports.ts` (optional `counterexamples?` on `AiNativeComputeAxisReader`), `AN/analysis/analysis.service.ts` (`counterexamples()` read for the snapshot; re-check in `episodes()`), `AN/session.service.ts` (publishes the row from the compute axis reader; in the snapshot ETag facts only when present).
- Tests (A): `apps/control-api/test/ai-native-s11-f2.spec.ts` (8). (M, marked): `ai-native-session.contract.spec.ts` (action list +1).
- Contracts (JSON hunks, contiguous, 4): `packages/contracts/openapi/ai-native-session.openapi.json` ActionId +1, ActionReasonCode +2, AiNativeErrorCode +1, `AiNativeEpisodeRequest.properties.counter_of_analysis_id` ($ref `AiNativeAnalysisId`); hand patch then `../s7b1/tools/post_patch.py`. `packages/contracts/generated/ai-native-session.d.ts` regenerated with `npm run generate:ai-native-session` (local openapi-typescript 7.13.0) because the FE type-checks against it. Backups: `scratchpad/f2_openapi_before.json`, `scratchpad/f2_dts_before.d.ts`.
- Frontend new (A): `state/counterexamples.ts`, `__tests__/s11F2.test.tsx` (16).
- Frontend (M, marked): `screens/RefineCandidate.tsx`, `screens/StartResearch.tsx`, `screens/WriteIndicator.tsx`, `screens/AnalysisCard.tsx`, `screens/VerifyProbe.tsx`, `screens/CheckCandidate.tsx`, `screens/NextVersion.tsx`, `AiNativeModule.tsx`, `routes.ts`, `state/axes.ts`, `state/verify.ts`, `state/verifyBatch.ts`, `api/aiNativeRefusal.ts`, `chart/SvgChartRenderer.tsx`, `aiNative.css`. Tests changed by design: `refusal.test.ts` (code count +1, copy +2), `axes.test.ts` (+2 reasons), `verifyProbe.test.tsx` (new COUNTS_TITLE); appended S11-F2 blocks: `refineCandidate.test.tsx` (3), `s11B4.test.tsx` (2), `verifyBatch.test.tsx` (1).
- E2E new (A): `sc-s11f2.ts`, `journeys-s11f2.ts`, `vs-s11f2.spec.ts`. (M, marked): `a11y.spec.ts` (+3 walkers in WALKERS, + describe "S11 dialogs" with 4 cases).

## Items

| Item | What was built | Failing-first test | Result |
|---|---|---|---|
| 1 · A 3.4 / CA-10 (03) | Audit verified: `Find counterexamples` / `Send to full verification` were `AbsentAction` with client reasons. No existing action fit a counterexample scan, so a new server action `analysis.find_counterexamples` (ANALYZE_BOUNDED, approval NONE) is published in the snapshot when the analysis flag is on: target = the newest finished negatable EPISODES / EVENT_STUDY analysis of the session (op ≠ `==`, binding present); disabled with `AI_NATIVE_REASON_NO_EPISODE_ANALYSIS` / `NO_MARKET_BINDING` / `NOT_COMPARABLE` (binding ≠ the session's last MARKET pin). Re-checked at execution: an episode scan naming `counter_of_analysis_id` must be exactly the negation on the same binding of an analysis of the same session / workspace, else 409 `AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED` (404 neutral when not readable, 400 without a session); a plain scan is unchanged. FE: 03 row from the affordance (`useCounterexamples`: GET the analysis, one POST episodes with the negated predicate, answer line above the composer); `Send to full verification` = the existing `navigation.resolve` → `new_run` (as 05) once a version is registered | s11-f2 spec ×8 (module / action missing on base) · s11F2.test (POST body, `==`) · refineCandidate.test ×3 | PASS |
| 1 · C-M2 (01) | Audit verified (8 of 9 rows hard-coded). Each 01 Actions row now reads its server action: Test (experiments.prepare), Probe (experiments.prepare + registered source → POST experiments, opens 04), Counter (the new action), Compare (experiments.prepare + pinned run → 05), Keep (drafts.create + DRAFT / ALPHA_VERSION pin → 06), Batch (experiments.dispatch_remaining → 04), Verify (navigation.resolve + registered source → New Run), Lesson (observations.create + run → 05). No row → the fixed typed sentence; disabled → `reasonText(code)`; enabled with a missing input → the precondition. Notes above the composer (the popover closes on pick) | s11F2.test (01 rows ×4) | PASS |
| 2 · A 3.9 | Audit verified. `notStarted` / reused counts are `number | null` through `batchCtaModel`, `batchRunStage`, `reviewRemainingTitle`, `blockedLine`; text via `countedPhrase` → "count not published"; VerifyProbe falls back to the snapshot experiment axis counts before null; `batchView` treats EXPIRED with unknown counts as recover. Every `?? 0` in FE reviewed (kept list below) | s11F2.test (04 texts, batchView, stage) · verifyBatch.test (no counts anywhere → "count not published") | PASS |
| 3 · A 3.10 | COUNTS_TITLE = "canonical counts · compute and reuse nodes only · validation / review nodes not counted"; copy sweep of shipped FE strings for backend / codex / wave / S1x blame: none left (BR ids as typed references kept, A1 convention) | s11F2.test copy sweep · verifyProbe.test | PASS |
| 4 · C-M1 | Audit verified. `checkLine(record, head, read)`: refused read → `NOT_READABLE · <code>` (title names it unknown, Check still asks the server); pending → "reading the latest check…"; empty answer → `NOT_RUN · no check on these bytes`; a record written by this view wins | s11F2.test (checkLine ×3, CheckCandidateRow pending / 503 / empty) | PASS |
| 5 · C-L4 | Audit verified (06 kept the parent's capsule cursor after a branch). The 06 route element is keyed by session id (`next:<sid>`); the branch receipt travels in navigation state so the child announces it once and shows the "branch created" row | s11B4.test (child reads capsules without the parent cursor, receipt carried) | PASS |
| 6 · CA-03 | `s11f2-import`: 02 cold entry → Import source (the cold-entry read's `navigation.resolve`) → `/research/quantbt/alpha-import`, no write; Path B head carries the `draft.analysis-origin` sample's `version_label: null` / `contract_parse NO_CONTRACT` → "no ALPHA_CONTRACT · version not declared" | lane | PASS · fixture |
| 6 · CA-04 | `s11f2-inputs`: 03 Inputs rows from the template contract re-keyed (fixed / default / user / agent apart, `slow` "user · not selected"); 02 Update chart disabled "pins required · slow · no value selected · a range gets no invented default", 0 POST; value chosen elsewhere → reload → one POST previews with `{fast 12, gate 0.003, notional 1000, slow 48}` (never `{}`) | lane | PASS · fixture |
| 6 · CA-05 | `s11f2-check-reload`: Check → FAIL (`validation-latest.fail` re-keyed) → reload → FAIL from `GET authoring/validations?draft_id` (no second POST) → TTL passes → reload → EXPIRED note, Check offered again | lane | PASS · fixture |
| 6 · CA-23 | Focus trap / Esc: vitest (Switch to retrospective, Edit brief, Compare with baseline in s11F2.test; Branch in s11B4.test) and a11y lane (all four: Tab ×24 / Shift+Tab ×6 stay inside, Esc closes, focus on the opener or a control, never `<body>`, no write) | s11F2.test · s11B4.test · a11y | PASS |
| Lane finding | The new 02 walker hit axe `scrollable-region-focusable` on `.an-cs-plot` after a preview request: a pane head that re-wrapped when the preview arrived kept its old measured height, the panes over-fitted and the plot scrolled with no focusable content. The renderer now also observes every pane head (only the plot's own entry sets the plot height) and re-subscribes per scene revision. No tabIndex | s11F2.test (pane heads observed, re-fit) | PASS |

## Migrations, flags, routes

- Migrations: none (168–170 untouched).
- Flags: none new. The action rides FEATURE_AI_NATIVE_ANALYSIS; analysis off → no row, snapshot actions and ETag byte-equal (spec).
- Error codes (1, FE CODES + copy): `AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED`. Reason codes (2): `AI_NATIVE_REASON_NO_EPISODE_ANALYSIS`, `AI_NATIVE_REASON_NOT_COMPARABLE`.
- Routes: none added (the re-check rides `POST market-context/{binding}/episodes`); no ledger rows. Flag-off total unchanged (98).
- Contract files for the snapshot (lead regenerates): drifted `openapi/ai-native-session.openapi.json`, `generated/ai-native-session.d.ts`; no new samples.

## Decisions (DX-S11-F2-n)

1. A counterexample scan is its own server action (`analysis.find_counterexamples`), not a reuse of `analysis.request`: it names one finished analysis whose predicate it negates, so its gate (same session, same binding as the market pin, a single negation) is checked in the snapshot and again at the scan.
2. 03 `Send to full verification` is `navigation.resolve` → `new_run` (the 05 pattern): it opens New Run with nothing carried, enabled only once a version is registered (`NO_REGISTERED_VERSION` otherwise).
3. Action answers render above the composer on 01 / 03 because the Actions popover closes on pick.
4. 06 is keyed by session id; the branch receipt is carried in navigation state (no client cache of the parent's cursor survives).
5. EXPIRED with unknown counts is a recover state, never "0 runs".
6. VerifyProbe uses the snapshot experiment axis counts when the detail has none; still null → "count not published".
7. No EXPIRED validation sample is published; the lane derives it from `validation-latest.fail` (`expired: true`, axis EXPIRED), the server's own derivation (`validationAxisOf`).
8. The chart re-fits on pane-head resize (lane finding above).

## `?? 0` kept (never a published count in text)

chart / scene interval and revision arithmetic; `SvgChartRenderer` height; sort keys (writeIndicator, drafts, verifySelection, VerifyProbe, RefineCandidate, NextVersion; `dispatch_order`); conversation stepIndex; StartResearch baseline sequence; VerifyProbe `expected_seq` sent to the server; autoCount reconcile attempt counters ("n of 3" is a client counter); sessionApprovals comparison; ReadResults intent key; eventStream cursor; actionDispatcher revision; BriefCard `data-brief-seq` (attribute for walkers only).

## Proposal blocks

None.

## Strict browser lane

Command (frontend dir): `node scratchpad/a1/build_a1.mjs <frontend> scratchpad/a1/dist_s11f2` (run with cwd = the frontend: from elsewhere tailwind finds no config and the build fails), then `AI_NATIVE_E2E_STRICT=1 AI_NATIVE_E2E_BASE_URL=http://127.0.0.1:4418 AI_NATIVE_E2E_OUT=scratchpad/a1/out_s11f2 AI_NATIVE_E2E_DIST=scratchpad/a1/dist_s11f2 npx playwright test -c e2e/ai-native/playwright.config.ts`. macOS (Darwin 25.5.0), system Chrome, Node v24.11.1; data = `page.route` stubs on contract samples + FE fixtures, every body zod-checked. Label `PASS · fixture`.

Result: **139/139 PASS · fixture** (11.7 min; base 123): a11y 37 → 44 (+3 S11-F2 walkers, +4 S11 dialog cases), vs-s11f2 9 (3 walkers × 1280 / 1440 / 1680); every journey receipt `zod=n/0 unhandled=0`, no `findings.txt` written. Before the chart fix the new `s11f2-inputs` axe walker failed 5/5 on that one node (DX-8). Log `scratchpad/f2work/strict_lane.txt`, receipts `scratchpad/a1/out_s11f2/`.

## Leftovers

| Item | Owner |
|---|---|
| Contracts snapshot regeneration (openapi, d.ts) | T (lead) |
| 02 per-card `Find counterexamples` (AnalysisCard) still enables locally (predicate negatable + session); it now sends `counter_of_analysis_id`, so the server re-checks that card's analysis (any finished negatable analysis of the session on the pinned market binding is admitted, not only the newest) and the card shows a 409 refusal as before. A per-analysis affordance would need a list-level action shape | T (follow-up, F15) |
| Real backends on the lane (fixture only) | Q-ACCESS / lead server lane |

## Discrepancies

- The e2e worlds around the samples are the FE fixtures (typed by the contract, zod-checked by the stub), as in every earlier walker; the drafted samples are re-keyed to the fixture draft / head.
- r3Snapshot("FAIL") names its own fixture receipt in the disabled Check reason; the served FAIL record is the sample's (`gr_03bd222551`). Cosmetic, not asserted.
- The lane's EXPIRED body is derived (DX-7).
- Behaviour change on 02: a card scan on an analysis whose binding is not the session's market pin was sent before; it is now refused `AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED` (NOT_COMPARABLE), matching hi-fi 03 "not comparable · align the binding first".

## Verification

All logs in `scratchpad/f2work/`.

- control-api `npm run build`: 0 · `npx tsc --noEmit -p tsconfig.build.json`: 0 errors (`api_build.txt`, `api_tsc.txt`).
- `npx vitest run test/ai-native`: 86 files (56 passed, 1 failed, 29 skipped) · 1266 tests (1123 passed, 1 failed, 141 skipped, 1 todo) (`api_vitest_2.txt`). The 1 failure is the known `ai-native-rag-eval` manifest test (pre-existing, unchanged, also on the first run `api_vitest_1.txt`).
- Failing-first, on an APFS clone with the base product + contract sources (23 files restored, the 2 new modules removed; `ff_restored.txt`) and the new / changed tests: control-api `ff_control_api.txt` 8 failed (all 7 s11-f2 tests + the contract action list); frontend `ff_frontend.txt` 7 files fail (s11F2 at import; refineCandidate ×3, s11B4, verifyBatch, refusal, axes, verifyProbe by assertion). For the chart re-fit the failing-first evidence is the strict-lane axe walker (5/5 FAIL on the unfixed renderer, 3/3 PASS after); its vitest sits in s11F2.test, which fails at import on base, so that test alone was not shown failing on base.
- frontend `npx tsc -b`: 22 errors, 0 in `features/ai-native` (the 22 known) · `npx tsc --noEmit -p e2e/ai-native/tsconfig.json`: 0.
- FE lane ×2 (`src/features/ai-native`, `r2Ledger.test.ts`, `disabledReason.test.ts`, `tokens.test.ts`): 43 files / 668 tests, 668 passed both runs (`fe_lane_1.txt`, `fe_lane_2.txt`).
- Strict lane: 139/139 PASS · fixture (base 123).
- `tsconfig.tsbuildinfo` restored from base, `cmp` equal; whitespace / final-newline / hex / tabIndex / scrollIntoView sweep of the 36 changed paths: clean (`finish1.txt`).

## Lead audit (wave 5 merge, 2026-10-25)

- Merged three-way into `../sandbox6` over `../base_w5` (K4 over `../base_w5b`). Conflicts resolved by the lead: `gateway/policy.ts` (K1 catalog + K2 side-effect filter combined), `provider/conformance/harness.ts` and `test/ai-native-flag-off.spec.ts` (K2 / K3 / K1 appends kept), `session.contract.ts`, `aiNativeRefusal.ts`, `refusal.test.ts` (codes 171), openapi by JSON three-way merge (error-code enum union), d.ts regenerated, snapshot 658 (TRACKED entries for the new bridge fixtures, the hypotheses sample and the counterexample-affordance sample, DX-298 scope); K3's bridge validator copied into IMPL `bridge/` and `tools/validate_bridge_fixtures.py` (25 fixtures PASS).
- Mac lanes on the merged tree: control-api `test/ai-native` 1 187 passed (before K4) with only the known clone artefact (rag-eval 0.3.0 mirror); FE 671 (before K4); contracts 1 147; worker OK; strict browser lane 139 / 139 `PASS · fixture` (before K4).
- Server lane (test DB, every DB spec incl. K1 / K2 / K3 / G1 / e1.db S13): control-api 1 324 passed / 17 skipped / 1 todo (before K4), FE 671 ×2, contracts 1 147, snapshot 657, worker OK. Final numbers after K4 in `S11_CLOSEOUT.md`.
- Accepted as written, including the package's corrections of the audit (where it showed the audit claim was partly wrong).
