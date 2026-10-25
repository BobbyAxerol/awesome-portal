# S11-A1 as-built · cross-cutting UX 00–06 + strict browser lane

Tree: APFS clone `scratchpad/sb_s11_a1` (= merged wave-2 tree `../base_w3`, ae716bbe). No git writes, no installs, no network, no listeners (the lane serves the build through `page.route`, system Chrome over a pipe).
Scope (diff against `../base_w3`, skipping node_modules, dist, .git, *.tsbuildinfo): 44 paths (35 FE: 8 new modules, 19 modified product files, 1 new + 7 modified tests; 9 E2E: 4 new, 5 modified), all `editable` in `IMPL/SCOPE_MANIFEST.yaml` (`apps/portal/frontend/src/features/ai-native/**`, `apps/portal/frontend/e2e/ai-native/**`). Nothing else. `tsconfig.tsbuildinfo` restored from `scratchpad/a1/s11/tsbuildinfo.bak` (byte-equal to base). Every changed file ends with exactly one newline, no trailing whitespace; no hex, `tabIndex` or `scrollIntoView` added in product sources.

## Files

`FE` = `apps/portal/frontend/src/features/ai-native`, `E2E` = `apps/portal/frontend/e2e/ai-native`. Shared hunks are marked `// S11-A1` (`{/* S11-A1 */}` in JSX).
- **FE new (8)**: `state/returnContext.ts` (entry targets / origins allowlists, `resolveEntry`, `returnContextOf`, `returnLinkOf`), `screens/EntryResolver.tsx` (route `enter`), `shell/LibraryDialog.tsx` (`Indicators, helpers and alphas` dialog, `OpenFocusButton`), `shell/ScopeBanner.tsx` (02 evaluation scope banner + switch), `screens/CheckCandidate.tsx` (one Check request / intent for 03 and 06, `CheckCandidateRow`), `state/readSurfaces.ts` (05 Source / Plots rows), `state/verifySelection.ts` (`recoverDefaultNode`), `state/verifyBatchInputs.ts` (window-set inputs).
- **FE modified (19)**: `AiNativeModule.tsx` (route `enter`), `aiNative.css` (F7-21 dock + scope banner, F5-22 chart height, Q-23), `api/types.ts`, `api/aiNativeClient.ts` (`providerApi.usageTotals`), `api/queryKeys.ts`, `shell/AiNativeShell.tsx` (step strip, Back link), `shell/ProviderPanel.tsx` (usage totals), `screens/StartResearch.tsx` (01), `screens/LoopMap.tsx` (00), `screens/WriteIndicator.tsx` (02 banner), `screens/WritePathA.tsx` (02 dock), `screens/RefineCandidate.tsx` (03 Check via `CheckCandidate`), `screens/VerifyProbe.tsx` (04), `screens/ReadResults.tsx` (05), `screens/NextVersion.tsx` (06 Check row), `state/axes.ts`, `state/verify.ts`, `state/writeIndicator.ts`, `state/nextVersion.ts`.
- **FE tests**: new `__tests__/s11A1.test.tsx` (18); appended blocks in `readResults.test.tsx` (+6), `nextVersion.test.tsx` (+3), `s11B5.test.tsx` (+5); updated by design (marked): `f2.test.tsx`, `screens.test.tsx`, `writeIndicatorPathA.test.tsx`, `s11B4.test.tsx`, `readResults.test.tsx` (step strip, Run with QuantBT).
- **E2E new (4)**: `s11-bodies.ts` (latest-validation and contract bodies), `sc-s11.ts` (S11 scenarios), `journeys-s11.ts` (7 walkers), `vs-s11.spec.ts` (7 × 3 widths).
- **E2E modified (5)**: `stubs.ts` (default wave-2 reads), `zodcheck.ts` (literal route wins; `branches.contract` module), `sc-authoring.ts` / `sc-memory.ts` (latest validation + contract of their drafts), `a11y.spec.ts` (+ the S11 walkers under axe).

## Items

Failing-first proof: `scratchpad/a1/s11/ff` mirrors the repo layout (symlinks to `packages`, `apps/control-api`, `apps/portal/registry`, `upgrade`, `features`) with a clone of this frontend whose product files are put back to `scratchpad/a1/s11/start/ai-native` (the 8 new modules removed; tests kept). Receipt `scratchpad/a1/s11/ff_vitest.txt`: 8 files fail / 33 pass; 4 files fail at import (`s11A1`, `readResults`, `nextVersion`, `s11B5`: the new modules are missing, so all 32 new tests are red) and 6 updated tests fail on the old product (03 step link, template card, composer reason lines ×2, toolbar reasons, capsule receipt by reason). In `sb_s11_a1`: all PASS.

| id | built | failing-first test | result |
|---|---|---|---|
| Required no-op sweep 00–06 | every required control has a handler or a disabled reason that is a server / upstream / permission / precondition fact; no shipped string blames a wave, phase, codex, sprint package or a backend that now exists (see the sweep table) | s11A1 "no shipped string blames…", "no control is drawn with NOT_AVAILABLE_IN_WAVE", "every step links…", "00: Discuss a run…", "01: the draft controls open 02…", "01: + Actions lists the nine rows…", "01: Indicators and Alphas open one picker…" | FAIL→PASS |
| BR-09/18/19/86 AI side | `/research/quantbt/ai-native/enter?target=<ai_native_*>&ref=<opaque>&from=<origin>&from_ref=<opaque>` opens the allowlisted screen and carries `Back to <origin>` in history state (re-checked on read); an unknown target / bad ref opens nothing (`data-entry-refused`); an unknown origin is dropped. Protected hooks stay proposals (below) | s11A1 "resolves only allowlisted targets and origins…", "an entry opens the screen with `Back to Evidence Hub`…"; lane `s11-write` W1 / W3 | FAIL→PASS |
| 02 evaluation scope (B4 BR-112) | banner from `GET sessions/{sid}/evaluation-scope`: CAUSAL + cutoff rule; `Switch to retrospective` only from the scope's own affordance; reason required (`write the reason first…`, no POST); one POST `{expected_seq, reason, idempotency_key}`; the banner from the re-read; a conflict invalidates; absent read (context v1 off) draws nothing | s11A1 "says CAUSAL and the cutoff rule…", "draws nothing while the scope read is absent"; lane `s11-write` W4 / W6 | FAIL→PASS |
| B3 F7-09 queued previews | compute axis appends `(N of them previews)` only when `queued_previews` is published | s11A1 "the compute axis names its queued previews…" | FAIL→PASS |
| B3 F14-05 run-status projection | 04 Results row `projection`: `native_status · terminal · observed HH:MMZ · seq n`, note `PROJECTION · last status a command read observed · never the run authority` | s11B5 "S11-A1 · 04 Verify" projection | FAIL→PASS |
| C4 B5-F15-01 batch window sets | INCOMPLETE / DRAFT batch draws each window set's bounds (`data-window-bound="<key>.<i>"`), issues `window_sets.<key>.windows.<is/oos/holdout>` PROBE_WINDOW_EMPTY; `Check plan` compiles the plan's spec with only the window sets replaced | s11B5 window sets | FAIL→PASS |
| C4 B5-F15-02 contract → plan inputs | a WORKSPACE_REVISION single probe reads its B1 revision contract and passes it to `planInputsOf` (FIXED pin prefilled, range never) | s11B5 contract pins | FAIL→PASS |
| C2 B4-F15-05 branch refresh | BRANCH_CHANGED (subject BRANCH) re-reads the 06 branch list (C2 mapping + 06 query key) | lane `s11-next` N5 (branch reads grow after the event) | PASS (lane; the unit mapping is C2's) |
| Capsule picker / import states | import receipt names each non-zero redaction reason | s11A1 "capsule import: the receipt names each redaction reason…"; s11B4 receipt updated | FAIL→PASS |
| B4 BR-101 usage totals | provider details `usage totals by capability`: ACTOR / WORKSPACE toggle (aria-pressed), head names scope applied, the reason when narrowed, incomplete | s11A1 "usage totals say the scope applied…"; lane `s11-provider-*` P2 | FAIL→PASS |
| C2 conformance-visible states | provider absent / unsupported contract keep the server words (`PROVIDER_ADAPTER_NOT_REGISTERED · no provider adapter in this deployment`, `… · INCOMPATIBLE · <reason>`) | s11A1 "C2 conformance-visible states…"; lane `s11-provider-absent` / `-incompatible` P1 | FAIL→PASS |
| F5-21 one Replay | toolbar and card Replay share `replayTitle(run)` and one `execute_replay` navigation | readResults "S11-A1 · 05" Replay; lane `s11-read` R2 | FAIL→PASS |
| F5-22 05 surfaces | market chart from the session MARKET pin (`[data-read-chart]`, bound chip, candles only), Indicators picker dialog, Plots / Source rows (`data-surface`, NOT_PUBLISHED typed), Expand → `Results table` dialog | readResults "S11-A1 · 05" ×5; s11A1 "F5-22: the Source rows…"; lane `s11-read` R1–R5 | FAIL→PASS |
| F7-21 plot body at 1280 | dock `max-height: clamp(160px, calc(100vh - 640px), 300px)`, scope banner one line; plot body 120 / 135 / 345 px at 1280×800 / 1440×900 / 1680×1050 (was 60 at 1280) | lane `s11-write` W5 (failed at 60, then 119.9 before the banner fix) | FAIL→PASS |
| F9-07 recover default selection | 04 batch selects `recoverDefaultNode` (node attention first, else the node whose command moved last with a run) through the selection read only; never a BR-78 POST; an explicit pick posts once | s11B5 F9-07 pure + screen; lane `s11-verify` V2 / V3 | FAIL→PASS |
| F10-05 Check from 06 | 06 child card `check` row: B1 latest validation read, `Check candidate` from the snapshot's `authoring.validate` (same request + intent key as 03), row from the answer | nextVersion "S11-A1 · F10-05" ×3; lane `s11-next` N1 / N2 | FAIL→PASS |
| Q-23 text contrast | gold chip and STALE value on `--paper-raised` (4.71:1); every AI Native text-token rule passes 4.5:1 in the default theme; no global theme edit | s11A1 Q-23 ×2 | FAIL→PASS |
| C4 wiring 05 | ReadResults uses `evidenceViewFor` / `laneContextPatch` (lane switch sends `{lane}` or pin / unpin) | readResults "S11-A1 · 05" lane switch | FAIL→PASS |
| 04 flag-off crash (found by the lane) | VerifyProbe returned before 7 hooks (S11-B5 state / effect, my contract read): with the flag off the hook count changed (React error 300, blank page). The session refusal now returns after the last hook | lane `fonts-routes` flag off ("only the known 05 crash": failed on `/verify/<sid>` before) | FAIL→PASS |
| 05 chart scroll region (found by the lane) | the 05 chart had no own height, its plot scrolled (axe `scrollable-region-focusable`); `.an-chart[data-read-chart]` gets `clamp(240px, 36vh, 380px)` | lane `a11y · axe · vs-a` (failed on `05 after VS-A`) | FAIL→PASS |

## Required no-op sweep (control · screen · before · after)

| control | screen | before | after |
|---|---|---|---|
| Start from template · SMA regime / Blank file / Open existing alpha | 01 dock | disabled "drafts arrive in ANX-04" | open 02 Write (`OpenFocusButton ai_native_write`); create stays `drafts.create` there |
| Use template / Start blank | 01 brief card | disabled "drafts arrive in ANX-04" | open 02 Write |
| Edit brief | 01 brief card | "brief revisions have no write operation yet" | disabled with the server fact `BRIEF_NOT_WRITABLE` (E1 field below) |
| + Actions | 01 composer | "shortcuts arrive with drafts (ANX-04)" | 9 rows with spec 01 §8.4 reasons; Analyze this enabled with data picked → 02 |
| Indicators / Alphas | 01 toolbar | disabled "not in ANX-01" / "arrives with drafts (ANX-04)" | one `Indicators, helpers and alphas` dialog |
| Focus | 01 toolbar | "no chart in ANX-01" | "01 draws no chart · candles are drawn on 02 Write" |
| Discuss a run | 00 | disabled "a run picker entry is not in this release" | link to 05 cold entry (session picker, then a run) |
| step strip 01 / 02 / 05 | shell | not links without a route | cold routes; with a session, that session's screen |
| Check / Run with QuantBT | 02 dock | disabled "Check runs on 03" / "runs go through 04" | open 03 Refine / 04 Verify on this session |
| Branch / Steer | 04 | "branching NOT_ENABLED" / "nothing to pause" | Branch opens 06 (`branches.create` lives there); single-probe Steer "single probe · nothing to steer" |
| Indicators | 05 toolbar | "opens the Library · not in this wave" | the picker dialog |
| Analyze this / Find counterexamples | 05 Actions | `NOT_IN_WAVE` | open 02 Write |
| Keep this, try another direction | 05 Actions | `NOT_IN_WAVE` | opens 06 Next |
| Compare with baseline | 05 Actions | `NOT_IN_WAVE` | disabled: no baseline comparability read exists (`COMPARE_BASELINE_REASON`) |
| Run with QuantBT | 05 dock | disabled "runs go through 04 Verify" | opens 04 Verify |
| chart chip | 05 | "chart UNBOUND · market-context, which this wave does not call" | chart from the MARKET pin, or the typed absence |
| NOT_IN_PHASE / brief / level | axes | "not available in this phase" / "arrives with analyses" | "not offered at this step" / server facts |
| parse row | 04 | "no S4 receipt carried here" | "no Check receipt carried here" |

## Migrations, flags, routes

None. No control-api route added (no R2 ledger rows). New FE route: `/research/quantbt/ai-native/enter` (inside the module). New FE reads of existing routes: `usage/totals`, `sessions/{sid}/evaluation-scope` (+ `/retrospective`), `authoring/validations?draft_id`, `drafts/{d}/revisions/{r}/contract`.

## Decisions

- DX-S11-A1-1: 01's draft controls open 02 Write instead of creating on 01; `drafts.create` stays gated by its server affordance on 02.
- DX-S11-A1-2: the step strip is session-aware (cold routes without a session; that session's screen with one).
- DX-S11-A1-3: F5-21 one Replay behaviour: every Replay is `execute_replay` of the pinned run with one title.
- DX-S11-A1-4: F9-07 default node is FE-derived from the experiment read and shown through the selection snapshot query; only an explicit pick writes BR-78.
- DX-S11-A1-5: F7-21 dock height `clamp(160px, calc(100vh - 640px), 300px)` and a one-line scope banner (full sentence in the title).
- DX-S11-A1-6: Q-23 pairs (gold chip, STALE value) move to `--paper-raised`, scoped to AI Native; no theme token changes.
- DX-S11-A1-7: Check is one module (`CheckCandidate.tsx`) for 03 and 06: same request, same intent key, same row words.
- DX-S11-A1-8: entry resolver allowlists: targets = the 8 `ai_native_*` navigation keys; origins = quantbt, evidence_hub, execute_replay, run_progress, run_library, alpha_import, new_run; refs opaque (≤ 256, no control characters).
- DX-S11-A1-9: the 05 chart draws candles only from the session's MARKET pin (never a result); no pin → typed absence.
- DX-S11-A1-10: usage totals default to ACTOR; WORKSPACE is the user's toggle and the head says the scope applied and why.
- DX-S11-A1-11: 04 Branch navigates to 06 (a running batch is never retargeted).
- DX-S11-A1-12: lane defaults for wave-2 reads no scenario models: evaluation scope / branches 404 with their flag codes (screens keep their S10 text), cold entry = B1 sample re-keyed, unknown drafts' latest validation / contract = neutral 404. `operationOf` prefers a literal segment over a parameter (as the server routes `drafts/cold-entry`).

## Proposal blocks (protected hooks; AI side built)

All four use the built resolver: `/research/quantbt/ai-native/enter?target=<key>[&ref=<id>]&from=<origin>[&from_ref=<id>]`. Safe behaviour now: AI Native is reachable from its own routes and the QuantBT module tab; nothing in a protected file changes.
- **BR-09** · path `apps/control-api/src/research/foundation.service.ts` (journey descriptor, `research.journey_descriptor_registry` row + SHA). Expected: an AI Native card (`requires_run false`) on the Journey; observed: none. Repro: open the Journey, no AI Native card. Minimum change (Bobby): one descriptor row whose link is `…/ai-native/enter?target=ai_native_loop&from=quantbt`.
- **BR-18** · path `apps/portal/registry/registry.json` + `links.v1.json` (protected). Expected: sidebar / command palette entry; observed: only `QUANTBT_RESEARCH`. Repro: grep `ai-native` in the registry = 0. Minimum change (Bobby): one feature entry, route `/research/quantbt/ai-native`, availability from the AI Native flag.
- **BR-19** · path `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json`. A1 adds no route, so no row; owner labels of the existing AI Native rows stay for Bobby / codex to confirm or re-home (no code depends on them).
- **BR-86** · paths `apps/portal/frontend/src/research/` run screens (Run Library, Run Progress, Execute Replay, Evidence Hub, Alpha Import, New Run route components). Expected: `Discuss this run` / `Review this branch` entries; observed: none (protected). Repro: open a run's Evidence Hub, no AI Native entry. Minimum change: one link per screen, e.g. Evidence Hub `…/enter?target=ai_native_read&from=evidence_hub&from_ref=<runId>`; 05 then shows `Back to Evidence Hub`.

## Fields needed from E1

- Brief revision write (`Edit brief`, 01): no server route; the control stays disabled with `BRIEF_NOT_WRITABLE`.
- A baseline comparability read for 05 `Compare with baseline` (none in the contract).
- 02 effort level: the session snapshot carries none (axes `level` row stays NOT_PUBLISHED).

## Strict browser lane (Q-24)

Command (frontend dir): `node scratchpad/a1/build_a1.mjs <frontend> scratchpad/a1/dist_s11`, then `AI_NATIVE_E2E_STRICT=1 AI_NATIVE_E2E_BASE_URL=http://127.0.0.1:4418 AI_NATIVE_E2E_OUT=scratchpad/a1/out_s11 AI_NATIVE_E2E_DIST=scratchpad/a1/dist_s11 npx playwright test -c e2e/ai-native/playwright.config.ts`. Environment: macOS 26.5.1 (Darwin 25.5.0), Google Chrome 156.0.8078.47 (system, `channel: chrome`), Playwright 1.62.1, Node v24.11.1; build = vite production build of this tree (`dist_s11`); data = `page.route` stubs on contract samples + FE fixtures, every body zod-checked against the control-api schemas. Label `PASS · fixture`.

Result: **107/107 PASS · fixture**, 0 findings, 0 unhandled requests, 0 zod failures, clean console; log `scratchpad/a1/s11_final.log`, receipts `scratchpad/a1/out_s11/`. Per spec: a11y 33 (26 + 7 S11 walkers), fonts-routes 7, load-client 2, recovery 12, vs-a 6, vs-b-fixture 3, vs-c 3, vs-d 6, vs-e-partial 3, vs-f 3, vs-g 3, vs-s10 6, vs-s11 21. The S10 baseline (79) run unchanged on this tree first (`scratchpad/a1/s11_try1.log`) gave 49 pass / 30 fail: wave-2 reads no stub answered (`drafts/cold-entry`, `evaluation-scope`, `branches`, `authoring/validations`, `…/contract`), the 04 flag-off crash and the 05 chart scroll region; all three are fixed above.

New S11 walkers: `s11-write` (W1–W6), `s11-path-b` (B1–B2), `s11-next` (N1–N5), `s11-verify` (V1–V3), `s11-read` (R1–R5), `s11-provider-absent`, `s11-provider-incompatible` (P1–P2), each at 1280 / 1440 / 1680 and under axe at 1440.

## Leftovers

- 04 `plan inputs → READY → continuation` and the 06 capsule list / import journeys: NOT_RUN on this lane (no e2e scenario of an INCOMPLETE WORKSPACE_REVISION plan through prepare + continuation, nor of the capsule list; unit-covered in `s11B5.test.tsx`, `s11B4.test.tsx`). Owner T (next A1 lane / Q1).
- Real backends (B1 parse / gates, B4 branches on PostgreSQL, provider) NOT_RUN on this lane (fixture only). Owner lead server lane.
- `VS_G` notes still say the retrospective switch is UNREACHABLE (S10 text); B4 now ships it and `s11-write` covers it. Owner Q1 (journey note).
- BR-09 / BR-18 / BR-86 producer hunks: PROPOSAL (Bobby). BR-19: Q (confirm owners).

## Discrepancies

- Existing tests changed by design (marked `// S11-A1`): `writeIndicatorPathA` (03 step link now this session), `screens` (template card opens 02), `f2` (composer reasons, toolbar), `readResults` (step strip, Run with QuantBT), `s11B4` (receipt by reason).
- The 04 hook-order bug came with S11-B5 (state hooks after the session early return); fixed here because it is in FE scope and broke the flag-off lane.
- `sc-memory`'s preview list body has no `mode` (VS-D never reads it); the S11 Path B list sets `mode` from the query.
- The provider-off journeys pair the two-admitted axis sample with `capabilities-absent` / `-incompatible` (no axis sample exists for an absent adapter); the capability row is the state under test.

## Verification

- `npx tsc -b`: 22 errors, 0 in `features/ai-native` (the 22 known elsewhere; base had the same 22) · `scratchpad/a1/s11/tsc_b.txt`.
- `npx tsc --noEmit -p e2e/ai-native/tsconfig.json`: 0.
- `npx vitest run src/features/ai-native src/execution/r2Ledger.test.ts src/execution/disabledReason.test.ts src/styles/tokens.test.ts` ×2: 41 files / 636 tests PASS both runs (base 40 / 604) · `scratchpad/a1/s11/vitest_1.txt`, `vitest_2.txt`.
- Failing-first: `scratchpad/a1/s11/ff_vitest.txt` (8 files fail / 33 pass; 6 tests fail + 4 files at import).
- Strict lane: 107/107 PASS · fixture (above).
- Scope: 44 paths, all `editable`; `tsconfig.tsbuildinfo` equal to base.

## Lead audit (2026-10-25)
- Accepted; merged into `../sandbox5` (44 paths, 0 conflicts). Strict lane 107/107 PASS · fixture on the Mac (environment recorded, Q-24). Two product bugs found by the lane and fixed (04 hooks after early return; 05 scrollable plot) accepted.
- Remaining A1 asks moved to wave 4 F1 (T): brief revision write, baseline comparability read for 05 "Compare with baseline", effort level on the snapshot, e2e scenarios for 04 plan inputs → READY → continuation and 06 capsule list / import.
