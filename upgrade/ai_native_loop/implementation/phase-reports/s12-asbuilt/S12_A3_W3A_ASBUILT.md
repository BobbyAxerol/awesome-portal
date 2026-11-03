# W3A as-built · chart controls and navigation (QF-SH-25, QF-SH-26, QF-05-14, QF-02-25)

Base `26b2b994` (`SP/a3base3`), clone `SP/w3a`. Patch `SP/a3/W3A.patch` = `git diff --binary 26b2b994` (new files staged; 23 files, +1362 / −57; `git apply --check` on a fresh clone of the base: OK; sha256 head `4a89e2423dc8ccbe`). Logs in `SP/a3/W3A_logs/`.

**Not committed.** The repo pre-commit hook (run with hooks on: `git -c core.hooksPath=.githooks commit`) refused: "Contributor workspace must have exactly one remote named primus-origin; found: origin". I may not add or rename remotes, so the work is uncommitted and the patch is the deliverable. I did not try any other way.

Frontend and real specs only: no backend, contract, migration or flag change. The dev cell was not touched.

## 1. Files changed

`OUT` = outside AI Native paths. Each of these needs a scope-manifest entry from the lead.

| File | A3 code / row | Why |
|---|---|---|
| `features/ai-native/screens/VerifyProbe.tsx` | QF-SH-25, QF-SH-26 | 04 legend patches (hide / show / remove; `inputs` ignored because 04 has no Inputs tab). Brush is now state. Left Bar inspector reads `inspectAt` like 03. `@selected-range` chip and a selection line added. Hunks at :80, :1099, :1560, :1693, :2719 |
| `features/ai-native/screens/RefineCandidate.tsx` | QF-SH-26 | 03 brush is now state and draws as a band. `@selected-range` chip and selection line (:405, :996, :1781) |
| `features/ai-native/chart/selectedRange.tsx` (new) | QF-SH-26 | Shared helpers: `shownRange` (the brush if there is one, else the range the session pins), `selectedRangeChip` (resolves to 02's `rangeRef`), `SelectedRangeLine` (`Clear selection` is view state) |
| `features/ai-native/state/pinToSession.ts` | QF-SH-26 | `pinPatch`: a new `UI_SELECTION range:` ref replaces the range the session already pins. This is 02's `rangePinPatch` rule applied on the composer chip path (S12-A3I) |
| `features/ai-native/state/returnContext.ts`, `screens/EntryResolver.tsx` | QF-05-14 | `/enter?target=ai_native_read&ref=<session>&run=<run>` carries the run as `returned_run_ref`. 05 offers it (`Pin <run>`, existing A3 §7.6 UI) and never pins it itself. A cold 05 (no `ref`) still takes no run |
| `features/ai-native/shell/RunEntryLink.tsx` | QF-05-14 (A3-G B1 reuse) | New `target="read"` prop. On the reader's own session it draws `Open in 05 Read` (`data-action="open-ai-native-read"`) to 05 with the run. Every other case is unchanged: Discuss / origin fact / off / other workspace |
| `features/ai-native/state/entryAvailability.ts` | QF-05-14 | `useRunOrigins` with no run ids now settles synchronously. It used to resolve a promise after render, which caused an act() warning in Lineage tests before the read answered |
| `features/ai-native/screens/WritePathA.tsx` | QF-02-25 (U-R6) | Plots dock: `saveHelper` (`drafts.save_revision`: same bytes, binding plus the HELPER layer; refusals verbatim; head conflict refetches). The helper row now says "bound" when a HELPER layer exists. Mounts `PlotHelperForm` (:594 and the Plots dock) |
| `features/ai-native/screens/PlotHelperForm.tsx` (new), `state/plotHelper.ts` (new) | QF-02-25 | The form and its pure rules (see §2.4) |
| `features/ai-native/api/types.ts` | QF-02-25 | One line: export `AiNativePlotBindingInput` (already in the generated d.ts) |
| **OUT** `frontend/src/research/LineageRoute.tsx` | AP-03 / U-R7 · QF-05-14 | One availability read plus one run-origins read over the lineage's primary runs (≤ 50, like a Library page) |
| **OUT** `frontend/src/research/LineageDetail.tsx` | AP-03 / U-R7 · QF-05-14 | Optional `aiNative` prop passed through `LineageScreen` → `Selected`. The selected attempt's run actions (`[data-run-actions]`) draw `RunEntryLink target="read" from="attempt_lineage" fromRef=<alpha>` |
| **OUT** `frontend/src/research/lineageEntry.w3a.test.tsx` (new) | QF-05-14 | Lineage → 05 tests |
| **OUT** `frontend/src/research/lineageDetail.test.tsx`, `lineageDetail.w6b.test.tsx` | QF-05-14 | Their fetch stubs answer the route's AI Native availability read with 404 `AI_NATIVE_NOT_ENABLED` and leave it out of the call lists. This is the same thing A3-G did for the Library tests. Without it, the extra GET consumed their queued answers. Also `resetAiNativeAvailability()` in afterEach |
| `__tests__/w3aChartControls.test.tsx`, `w3aPlotHelper.test.tsx` (new); `s12P4a05.test.tsx` (+1 test) | rows above | failing-first unit tests |
| `e2e/ai-native/real/qe-w3a-chart-controls.real-spec.ts` (new); `qe-a3b-helper-preview.real-spec.ts`, `qe-p20b-nav-lane.real-spec.ts` (changed) | rows above | §4 |

No hot shared file was touched. Not changed: contracts, `ai-native.module.ts`, migrations, snapshot projection, backend.

## 2. Per row

### 2.1 QF-SH-25 (04 legend, Bar inspector): **done (unit). Real spec written.**
- Cause: `VerifyProbe.tsx:1673` (base) passed `onLegendAction: () => undefined`, and the left inspector was a static `hover a bar`.
- Fix: the 03 / 06 handler. Hide / show / remove become `ChartPresentationPatch`es through `applyPresentation`. The left inspector draws `inspectAt(scene, cursor)` rows, so a click (press and release on one bar) or a hover sets the cursor and the rail prints the OHLC verbatim.
- 04 draws only the market layer. The legend offers no `remove from chart` on a market layer (Legend.tsx), so on 04 only hide / show can be clicked. Remove goes through the same handler, but no layer on 04 offers it.
- Red → green: `fe_chart_red.log` (7/7 failed) → `fe_chart_green.log` (7/7).

### 2.2 QF-SH-26 (brush and keyboard range on 03 / 04): **done (unit). Real spec written.**
- Cause: `RefineCandidate.tsx:993` and `VerifyProbe.tsx:1673` (base) passed `onBrush` as a no-op.
- What I followed: the brief's first option, plus the hi-fi composers. They list `@selected-range` on 03 (`hifi/docs/screens/03_refine_candidate.md:220`) and on 04 (`04_verify_with_quantbt.md:222`; 04 also names a `Brush` tool, :237). A2 §9.9 allows brush and linked cursors.
- Behaviour:
  - The brush, by pointer or by `range from / to this bar`, draws the band.
  - It becomes the composer's `@selected-range`, resolving to `UI_SELECTION range:<binding>:<start>:<end>`. That is the ref 02 pins.
  - Nothing is written until a message names the chip. Then the S12-A3I chip path pins it first (`context.update`, then `conversation.send` at the answered revision), replacing an older range pin.
  - A range the session already pins on this binding is drawn as pinned, so a reload shows the server's pin.
  - `Clear selection` is view state.
  - A plain drag on the price pane stays the brush, as before. DX-347 pan stays Shift+drag or a drag on another pane.
- 05 is unchanged. Its brush draws a band, and its `@selected-range` still says "no chart selection on 05" (§6).
- Red → green: in the same logs as 2.1. 4 of the 7 tests are this row: pointer brush plus Send on 04 and on 03, keyboard range on 04, replace on 03. One pure test covers the range pin rule.

### 2.3 QF-05-14 (Lineage → 05): **done (unit). Real spec extended.** The Library half comes with a caveat.
- Cause: `LineageDetail.tsx:1339` (base) links only to 06 (`next-version`). No control opened 05 from Lineage.
- Fix: the Library's own `RunEntryLink` (A3-G B1) on the selected attempt's run actions, with `target="read"`, `from=attempt_lineage` and `fromRef=<alpha>`.
  - On the reader's own session it opens 05 Read on that session, with the run carried as `returned_run_ref`. 05 keeps the session's pinned run and lane, and offers `Pin <run>` if the session pins another one.
  - Back returns to the alpha's lineage.
  - On another member's session, a run with no AI Native session, AI Native off, or another workspace: the Library's words, and no link to 05.
- Placement: I put the entry in the selected-attempt panel's run actions, which is where the other per-attempt links (Evidence, Report, Compare, Clone) live. It is not on every tree row; I chose that to avoid a link per row in a windowed tree of 100+ rows. One origins read covers the lineage's first 50 primary runs.
- Caveat: the **Run Library** entry opens **04 Verify** on the session (A3-G's design, DX-A3G-2). It does not open 05. I did not change that target, because it was A3-G's decision. The real spec clicks it, then reaches 05 with one rail click.
- Red → green: `fe_lineage_red.log` (4 failed) → `fe_lineage_green.log` (19/19 across the two files).

### 2.4 QF-02-25 (helper plots on 02): **partly done.** The control and the save work; the helper is not chosen from a list.
- The control: `Plot helper` in 02 Plots.
  - The person types the helper symbol (`Indicators.sma`, or a module function).
  - Arguments are picked from the revision contract's own inputs: each required column whole or `[:-1]`, and each `parameter_space` name bare, `int()` or `float()`.
  - Also pane (1 over the price, or 3 on its own), layer id (suggested from the symbol; grammar ≤ 25 characters, unique in the binding) and label.
  - `Save helper layer` writes one revision through the existing `POST drafts/{id}/revisions`. The head's bytes are unchanged, every head layer is kept (a default target is added only if the head had none), and the U-R6 HELPER layer is added. No new endpoint.
  - Then `Update chart` previews it, and `chart/scene.ts boundHelperLayer` (A3-B) draws it.
  - A registered head says read-only. The save gate is the existing `drafts.save_revision` affordance. Refusals are shown verbatim.
- Why "partly": the brief asked for a list of "the revision contract's declared helpers". **The contract declares none.** `AiNativeDraftRevisionContract` has no helper field (`packages/contracts/generated/ai-native-session.d.ts:6642-6682`), and nothing else on the FE lists the source's helper calls. Parsing Python in the browser would be a second interpreter, so the symbol is typed by the person. The worker proves the exact call (`PREVIEW_HELPER_NOT_DECLARED` / `…CALL_SITE_MISMATCH`) before any value is drawn.
- Hi-fi: 02 draws no such control (`hifi/docs/03_BACKEND_DEPENDENCIES.md:698`, VD-V50-02-8 ABSENT, "drawn on request"). This is a recorded discrepancy. I took no evidence image: no cell, and no listener allowed.
- Red → green: `fe_plot_helper_red.log` (the 3 UI tests failed; the 2 pure tests were written with the module) → `fe_plot_helper_green.log` (5/5).

### Lanes
- FE AI Native lane (`npx vitest run src/features/ai-native`): **95 files, 1323 passed, 0 failed** (`fe_ai_native_lane.log`).
- FE Research lane (`src/research`): 18 files / 263 tests failed both **at base and after**, same file list (`fe_research_lane_base.log` vs `fe_research_lane_after.log`; the diff is empty). They are the pre-existing macOS case-only `DataDeclaration` / `dataDeclaration` failures (NewRun, coverage, declaration). Nothing new fails, and the new Lineage test passes.
- `src/execution/execution.test.tsx` + `src/app`: 9 files, 473 passed.
- `tsc -p tsconfig.json`: 22 errors, all the same pre-existing `src/research/DataDeclaration` case errors. None in `features/ai-native`, `research/Lineage*` or e2e (`fe_tsc.log`).
- Real specs typecheck: `SP/a3/tsconfig.w3a-e2e.json` → exit 0 (`e2e_tsc.log`).
- Not run: control-api and DB lanes (nothing changed there) and every real spec (the cell is busy; the lead runs them).

## 3. Contract / migrations / flags
None. One FE type re-export (`AiNativePlotBindingInput`). One new entry query behaviour: `run` together with a session `ref` on `target=ai_native_read` → history state `returned_run_ref`. Route allowlists are unchanged.

## 4. Real specs (written and typechecked, not run)
- **`qe-w3a-chart-controls.real-spec.ts`**, lane BROWSER_DOMAIN_REAL.
  - Setup through the API: session, template registered DRAFT, single-probe experiment pinned, DATASET context `crypto-binance-1m` BTCUSDT 1h for 7 days (168 bars), MARKET pinned.
  - `QE-W3A-chart-legend` → `QF-SH-25`. On 04: `hide` gives 0 candles, `show` (aria-pressed) brings them back, there is no `remove from chart` on the market layer, and the snapshot `context.revision` is unchanged. A bar click puts that bar's OHLC in the left inspector, equal to `GET market-context/{ref}/bars`; `clear cursor` empties it.
  - `QE-W3A-chart-brush` → `QF-SH-26`.
    - 04 drag: the band is drawn and the chip `data-chip-refs` equals the range computed from the server's bars. The brush writes nothing. Send with `@selected-range` gives PATCH context then POST messages, and the GET snapshot pins exactly that range. After a reload it is drawn as pinned.
    - Keyboard range on 04 gives the expected range; `Clear selection` returns to the pinned one.
    - 03 drag + Send: the snapshot holds the new range and not the old one.
- **`qe-a3b-helper-preview.real-spec.ts`** now also maps `QF-02-25`. The first binding is made through 02 Plots › Plot helper (helper, two arguments, pane, layer id, label). The spec asserts one POST revisions on the head with the same bytes, and that `GET revisions/{rid}.plot_binding` equals exactly the binding the API setup used to write. Styling and lookalike saves stay API setup. It still needs the A3-A/B DATASET-preview integration that is already on the base, and a rebuilt cell.
- **`qe-p20b-nav-lane.real-spec.ts`**: the old "Open from Run Library = page.goto /enter" block is removed. A new test, `QE-P20B-nav-entries`, maps `QF-05-14` and `QE-T044`:
  - It picks a COMPLETED run whose `run-origins` says AI_NATIVE / OWNER and that is listed on its alpha's research lineage, and uses that run's session. Setup pins RUN through the API. The person sets lane CURRENT_SOURCE.
  - Run Library row `Open in AI Native` (click) → 04 with "Back to Run Library", lane kept on the server; rail 05 Read → run and lane on screen; Back.
  - Lineage `?run=` › `Open in 05 Read` (click) → 05 with "Back to Attempt Lineage", run and lane on screen and on the server, no Pin offered; the same after a reload; the return link goes to the lineage.
  - The first test keeps the "back to" half and the Evidence Hub `from_ref` link.
  - It fails with a clear message if the cell has no such owner-origin run.

## 5. Proposed DX rows (the lead numbers them)
- **DX-A3W3A-1** (QF-SH-25 / 26): 03 and 04 use the 05 / 06 chart handlers. On 03 and 04 a brush is the composer's `@selected-range`: pinned (UI_SELECTION `range:`) only by a Send that names it, one range pin per session (pinPatch now replaces a range like `rangePinPatch`), and a pinned range is drawn after a reload. The 04 left inspector reads the cursor.
- **DX-A3W3A-2** (QF-05-14): the Attempt Lineage selected attempt draws `RunEntryLink target=read` into 05 on the reader's own session. `run` with a session `ref` travels as `returned_run_ref` (an offer, never a pin). The Library entry stays on 04 (A3-G); 05 is reached from there by the rail.
- **DX-A3W3A-3** (QF-02-25, BR-51, VD-V50-02-8): the `Plot helper` form on 02 Plots. The symbol is typed, arguments come from the revision contract, it saves through `drafts.save_revision`, and the worker proves the call. It discloses that hi-fi 02 draws no such control.
- Register moves for the lead, once the real specs pass on a rebuilt cell:
  - QF-SH-25 and QF-SH-26: OK_UNIT_ONLY / EXTERNAL_BLOCKED → candidate PASS (`QE-W3A-chart-*`).
  - QF-05-14: REAL_LANE_PARTIAL → candidate PASS (`QE-P20B-nav-entries`).
  - QF-02-25: MISSING_IMPLEMENTATION → partial (control done; declared-helper list missing; `QE-A3B-helper-preview`).

## 6. Blocked and limits (exact)
- QF-02-25 declared-helper list: the revision contract has no field that lists the entrypoint's helper calls. Adding one means changing `packages/contracts/**` (openapi + d.ts + `contracts-snapshot.json` regen through tooling) and `drafts/contract-parse.ts`. My packet did not name contracts and said "no new endpoint", so I did not do it.
- The Run Library entry target is 04, not 05 (A3-G B1 design). If QF-05-14 must mean "Library → 05 directly", the Library row needs `target="read"` too: one prop in `RunLibrary.tsx:3114`. That is a decision on G's design, so I left it.
- Lineage origins cover the first 50 primary runs (`RUN_ORIGINS_MAX`). A selected attempt beyond that falls back to Discuss.
- No commit (hook remote check, see the top). Real specs not run (the cell is busy).

## 7. Noticed elsewhere
- 05 stores a brush (band) but its composer still says `@selected-range · no chart selection on 05` (`ReadResults.tsx:1774`). With `selectedRangeChip` it could offer the same pin. That is QF-05-21 territory, not mine.
- The 03 Library tools line still says `helpers NOT_COMPUTED · BR-51` (`RefineCandidate.tsx` tools), even when the draft binds a helper (A3-B §6 noted the same on 02, which I fixed in the Plots row only).
- The research lineage tests' queued-answer fetch stubs break with any extra GET from the route. Other route-level reads added later will hit the same thing.

## Reuse report
- Reused:
  - `applyPresentation`, `inspectAt`, `withSelection`, `brushRange` (chart/scene).
  - `Legend` and the renderer's keyboard range buttons.
  - The `rangeRef` / `pinnedRangeOf` grammar from 02 (state/writeIndicator).
  - The S12-A3I `ComposerChip.resolve` → `chipPinPlan` → `context.update` path.
  - `RunEntryLink` with `useAiNativeAvailability` / `useRunOrigins` (A3-G).
  - `returned_run_ref` and 05's existing `Pin <run>` row (A3 §7.6).
  - `draftsApi.saveRevision`, `useIntentKeys`, `refusalLine`, and the `drafts.save_revision` gate (`writeState`).
  - `boundHelperLayer` (A3-B) for drawing.
- New: `chart/selectedRange.tsx` (one chip, one line, shared by 03 and 04), and `PlotHelperForm` + `state/plotHelper.ts`. Tokens only, English copy, mono values, typed reasons.
