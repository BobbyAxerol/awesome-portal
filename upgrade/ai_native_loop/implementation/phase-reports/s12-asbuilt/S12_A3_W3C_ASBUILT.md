# W3C as-built · real specs for rows A3 already built (specs only)

Clone `SP/w3c` from `SP/a3base3` at 26b2b994. One local commit, `f4eb90e8`, not pushed. The clone has no installed hooks: `.git/hooks` holds only samples and `core.hooksPath` is unset. Nothing was committed with hooks disabled.

Patch `SP/a3/W3C.patch` = `git diff --binary 26b2b994`, sha256 `5dac35db5024d718…`. `git -C SP/a3base3 apply --check` passes cleanly.

Logs: `SP/a3/W3C_logs/tsc_e2e_w3c.log`.

The work is specs only. No product code, no contract, no migration, no flag. The dev cell was not touched: no reads, no HTTP, no SSH into its containers. None of the specs were run. The lead runs them in the closing.

## 1. Files changed (all under `apps/portal/frontend/e2e/ai-native/real/`; nothing outside AI Native)

| File | Rows | What changed |
|---|---|---|
| `qe-a3a-dataset-bars.real-spec.ts` | QF-SH-27, QF-02-16 | `QE-A3A-chart-pan` extended. `QE-A3A-region-counterexamples` extended. New helpers `barsByT`, `inspected`, `priceHit`, `plot`, `shownText`. |
| `qe-p19a-start.real-spec.ts` | QF-01-12 | `QE-P19A-counterexamples` rewritten. The stale `blocked_by: R5` is removed. New const `BARS`. |
| `qe-p19b-analysis-card.real-spec.ts` | QF-02-12 | New test `QE-P19B-analysis-candle-kinds`. The old test's `blocked_by: R5` is dropped, and its limitation now points to the new test. |
| `qe-a3i-pins-chips.real-spec.ts` | QF-01-05 | New test `QE-A3I-pin-dataset`. Header updated. |
| `qe-p19c-register-stage.real-spec.ts` | QF-04-06 | Header and limitation only. The stale "04 has no inline register button" text is gone and now points to `QE-A3I-stage-register`. Assertions are unchanged. |
| `qe-p19c-branch-check.real-spec.ts` | QF-03-14, QF-03-15 | Comments and limitation only. The R5 wording is replaced by "no market pin and no episode analysis"; this test is the negative half. Assertions are unchanged. |
| `qe-p19b-market-context.real-spec.ts` | (pointer) | Comment above the skipped `QE-P19B-r5-absence` only. It now names `QE-W3C-preview-02` and `QE-P19B-analysis-candle-kinds`. |
| `qe-w3c-preview-02.real-spec.ts` (new) | QF-02-05, QF-02-06, QF-02-08 | `QE-W3C-preview-02` |
| `qe-w3c-refine-03.real-spec.ts` (new) | QF-03-14, QF-03-15 | `QE-W3C-parity-03`, `QE-W3C-counterexamples-03` |

I did not touch `qe-p19b-gateway-tools`, `qe-p19e-bars-tools`, `qe-a3b-helper-preview` or `qe-p20b-nav-lane`.

## 2. Per row: the spec and test that prove it

Every receipt names its QF row(s) in `mapped_requirement_ids`. Every check compares the screen with the server's own read. There is no `route.fulfill`, HAR or injected response anywhere.

### QF-SH-27: chart pan, zoom, Go to date, % / log, Switch timeframe — written

- **Test:** `QE-A3A-chart-pan`. Receipt ids: QE-T045, QF-02-11, QF-SH-27.
- **What it checks:**
  - It clicks `all bars` first, because a saved `chart_view` preference may open the chart zoomed. The count in `all N bars` must equal the number of bars from walking GET bars.
  - **Wheel zoom:** two notches; Ctrl is held when `data-chart-fit=scroll`. The view shows `bars a–b of N`.
  - **Shift-drag pan** on the price pane: `data-visible-from` moves earlier, the width stays the same, and no range is selected.
  - **Go to date:** set to the UTC time of the 41st bar. The cursor lands on that bar, inside the visible window.
  - **% and log:** the pane's `high … · low …` text and the cursor bar are unchanged. The test switches back to `price` afterwards.
  - After each step, the bar inspector's `ohlc` and `volume` are compared with GET bars at that timestamp.
  - **Switch timeframe 1h → 4h:**
    - the POST resolve body asks for the same dataset, symbol and UTC range at 4h;
    - the PATCH context pins the new MARKET and unpins the old one, and the snapshot pins only the new one;
    - GET `market-context/{4h}` says timeframe 4h, with the same `snapshot.digest` (source revision) as the 1h binding;
    - a 4h bar's OHLCV equals GET bars of the 4h binding;
    - after `page.reload()` the chart is still 4h.
- **Not in this test:** the 01 RANGE presets, which stay in `QE-P19D-chart-absence`.

### QF-01-12: Find counterexamples on 01 Actions — written

- **Test:** `QE-P19A-counterexamples` (rewritten).
- **Negative half (kept):**
  - before a session, the row is disabled with its reason;
  - in a session, the snapshot row is disabled with `AI_NATIVE_REASON_NO_EPISODE_ANALYSIS`;
  - after `scenario:analysis_formula`, the row is still disabled.
- **Positive half (new):**
  - The person resolves a DATASET context on 02's Data context card. The `snapshot.digest` must be a sha256.
  - Setup through the API, labelled: one session episode scan.
  - On 01, the snapshot row becomes enabled, with its target equal to the scan.
  - Clicking Actions › Find counterexamples sends GET `analyses/{scan}`, then POST episodes with op `<`, `counter_of_analysis_id`, the same binding and `NON_OVERLAPPING_FIRST_WINS`.
  - `[data-counter-note]` shows exactly the answer's id and counts.
  - GET `analyses/{counter}` is SUCCEEDED, with the same counts and range.
  - The same scan without a session (not persisted) returns the same events.
  - No bar is shared with the original scan.
  - After a reload, GET `analyses?session_id` lists both scans, and the snapshot row now names the counter scan.

### QF-03-15: Find counterexamples on 03 — written

- **Test:** `QE-W3C-counterexamples-03` (new file).
- **Flow:**
  - The DATASET context is resolved on 02 by the person.
  - Setup through the API: an episode scan with `<=` 0.008.
  - On 03, clicking Actions › Find counterexamples sends GET `analyses/{scan}`, then POST episodes with `>` and `counter_of`. The note is checked.
  - GET analyses is checked, and so is the same scan without a session.
  - A reload then re-reads the server.
- The negative half (no market pin) stays in `QE-P19C-branch-check`.

### QF-02-05, QF-02-06, QF-02-08: preview, stale / last-good, Rectangle and Ask this range — written

- **Test:** `QE-W3C-preview-02` (new file).
- **Setup, all by the person on 02:**
  - Build mode and Send;
  - Start from template;
  - a source with fixed parameters saved from the editor, so that Update chart has every pin (BR-60);
  - the Data context card resolves DATASET 1h for one week.
- **QF-02-05 (Update chart):**
  - The click sends GET `…/revisions/{rev1}/contract`, then POST previews **202**: TARGET on rev1, with the pinned binding.
  - GET `previews/{id}` is SUCCEEDED, with a CANDIDATE series in READY state.
  - The legend's candidate layer is CURRENT, and its title names the preview id.
  - At two VALUE bars reached with Go to date, the inspector's candidate row prints exactly the CANDIDATE value that GET previews holds.
- **QF-02-06 (stale / last-good):**
  - Saving a new revision rev2 from the editor makes GET `drafts/{d}/previews` return `current_preview_id` null, and `previews/{pv1}.current` false.
  - The candidate layer reads `data-display-status=STALE`, with the `STALE` legend badge and the pane badge `stale · pv1 ran on rev1 · head is rev2`.
  - The same holds after `page.reload()`.
  - A second Update chart gives 202 on rev2. While it runs, the layer only ever reads RUNNING_LAST_GOOD, CURRENT or STALE. After that it is CURRENT on pv2, which equals `current_preview_id`, and there is no stale badge.
- **QF-02-08 (Rectangle, Ask this range):**
  - Rectangle is clicked (`aria-pressed`), then a mouse drag goes from one bar to another on the price pane.
  - The chip reads "not pinned".
  - Ask this range sends a PATCH that pins exactly `UI_SELECTION range:<binding>:<t_from>:<t_to+1h>`. Both times are the hovered bars' open times, read from the inspector.
  - The snapshot holds the pin.
  - GET `market-context/{binding}` has a non-null sha256 `snapshot.digest`.
  - After a reload, the chip is pinned and counts the GET bars inside the range.

### QF-02-12: Analyze this form → CANDLE_FEATURES, EPISODES, EVENT_STUDY on DATASET — written

- **Test:** `QE-P19B-analysis-candle-kinds` (new, in `qe-p19b-analysis-card`).
- **Flow:**
  - The DATASET context is resolved on the Data context card.
  - For each of the three kinds, the person runs Actions › Analyze this. Each POST analyses returns 202, with the binding and the parameters the form built.
  - Each card is compared with GET `analyses/{id}`: status chip SUCCEEDED, question, the selection row's snapshot, `N bars scanned` from the last attempt's coverage, and the `episodes` counts row when there is an `episode_set`. Each analysis must have at least one artifact.
  - The same checks repeat after `page.reload()`, and GET `analyses?session_id` lists all three.
- FORMULA stays in `QE-P19B-analysis-card`.

### QF-02-16: Find counterexamples on the card and in Actions (UI) — written

- **Test:** `QE-A3A-region-counterexamples` (extended).
- **Flow:**
  - The existing API scans are kept.
  - The region card's `Find counterexamples` (AnalysisCard) is clicked. It sends POST episodes with `<`, `counter_of` = the region scan, and the region's `cursor_from` and `max_bars`.
  - Then 02 Actions › Find counterexamples is clicked. The snapshot row names the newest finished scan, which is the card's scan, so the click sends `>=` with `counter_of` = that scan.
  - Each click is compared with GET `analyses/{id}` (status, counts, range, event times) and with the same scan without a session (counts and the `t` and `feature_value` of each event).
  - After a reload, both cards read SUCCEEDED, and GET `analyses?session_id` lists all four scans.

### QF-03-14: Test parity on 03 — written

- **Test:** `QE-W3C-parity-03` (new file).
- **Setup on 02, by the person:**
  - draft parent rev1 = the fixed source;
  - head rev2 = the same source with a leading comment line, which GET drafts confirms as the parent / head pair;
  - DATASET resolved;
  - Update chart gives a target preview, SUCCEEDED.
- **On 03:**
  - The checkpoint card's Test parity is enabled.
  - The click sends POST previews **202** with `mode REFACTOR_PARITY`: target head, `baseline_revision_id` = the parent, the pinned binding, and pins / baseline_pins / window equal to the target preview's.
  - GET `previews/{id}` is SUCCEEDED, mode REFACTOR_PARITY, with `e2` non-null, `compared_bars` > 0 and `differing_bars` = 0. This is a comment-only refactor.
  - The `[data-refine-card='parity']` card prints the preview id, PASS, `N bars · target notional · 0 differ` and the scope.
  - The same holds after a reload, and GET `drafts/{d}/previews?mode=REFACTOR_PARITY` lists it.

### QF-01-05: generic Pin to session with a non-DRAFT ref — written

- **Test:** `QE-A3I-pin-dataset` (new, in `qe-a3i-pins-chips`).
- **Flow:**
  - On 01, the person's dataset pick in a session pins DATASET.
  - A second window of the same session clicks Unpin DATASET in its Context tab.
  - In the first window, the Context tab lists `can pin › DATASET` with the title "the data picked in this view".
  - Its Pin to session sends exactly `{ expected_revision, pin: [DATASET] }`, and the snapshot pins DATASET.
  - The pin is read back after a reload.
  - Unpin sends `unpin [DATASET]`. The pin is gone, both in the snapshot and after a reload.
- **Why DATASET and not RUN:** on the cell, a RUN is offered under `can pin` only from an experiment run's run axis. Using one would mean creating a run, or editing another spec's session. The RUN half stays UI_FIXTURE, as written in the header.

### QF-04-06: inline register DRAFT on 04 — stale text removed

- `QE-A3I-stage-register` asserts the inline step: one confirmation, one POST registrations, no plan, approval or experiment, and a disabled second click after a reload.
- In `QE-P19C-register-stage`, I changed only the header and the limitation, which still said "04 has no inline register button". All its assertions are kept.
- The stage-detail text it checks (`… · workspace draft · Review registration on 03`) is still produced by `state/verify.ts:742` at 26b2b994.

## 3. Rows that turned out to need code

None. Every row was reachable with the code at 26b2b994. No row needed code, so no row was stopped.

## 4. Typecheck

- **Where:** primus-research, in my own dir `~/a3lanes/w3c_tc`, copying the forktc approach:
  - `apps/portal/frontend` and `packages/contracts` are rsynced from my clone without `node_modules`;
  - `node_modules` is a symlink, as forktc uses;
  - `tsconfig.w3c.json` extends the frontend tsconfig, with `types: ["node"]` and `typeRoots` from control-api `@types`.
- **Command:** `tsc -p tsconfig.w3c.json` (tsc 5.9.3).
- **Result:** exit 0 over every touched spec plus `cell.ts`: the 9 specs in §1 and `cell.ts`.
- I first checked that this setup reports an error: a probe file with a type error failed with TS2322. The probe was removed afterwards.

## 5. Proposed DX rows

- `DX-A3W3C-1`: retire `QE-P19B-r5-absence` once `QE-W3C-preview-02`, `QE-P19B-analysis-candle-kinds` and `QE-A3A-region-counterexamples` pass in the closing. Its comment now names them.
- `DX-A3W3C-2`: QF-01-05's non-DRAFT proof on the cell is DATASET, through the "second window unpinned it" path. RUN through `can pin` stays UI_FIXTURE, because a run axis needs an experiment run.

## 6. Limits and risks for the closing

These are not blockers, but each one could cause a FAIL that is not a product defect.

- **Analysis allowance.** The default session allowance is 5 analyses and 300 s CPU (`governor.service.ts:13`).
  - `QE-A3A-region-counterexamples` now makes 4 analyses, `QE-P19A-counterexamples` 3, and `QE-P19B-analysis-candle-kinds` 3.
  - If cell-admin's saved analysis budget (QE-P30E) raises the per-job CPU estimate, a later scan may ask for approval instead of running.
- **RUNNING_LAST_GOOD (QF-02-06) may not be observed.** It is recorded only when the 500 ms poll sees it, because a fast worker can finish first. The test asserts only that no state other than RUNNING_LAST_GOOD, CURRENT or STALE appears in between.
- **Wheel zoom (QF-SH-27)** relies on Ctrl+wheel when the panes scroll (`data-chart-fit=scroll`), as the gesture note says. Under plain headless Chromium the plot may not scroll, and then the plain wheel is used.
- **QF-02-08 ref format.** The pinned range is the `UI_SELECTION range:` ref; the brief calls it a "RANGE pin". The ref carries the binding but no bar index. The snapshot digest is read from the binding, as the brief asks.

## 7. Noticed elsewhere

- Nothing wrong found. `qe-p19c-register-stage` still asserts that the `Register on 03` link's title contains "nothing is registered here", and that text still holds at 26b2b994 (`REGISTER_ON_03_TITLE` in `state/verify.ts:171`).

## Reuse report

- **Reused:** the cell helpers `observe`, `signedIn`, `writeReceipt`, `unitWeight` and `csrf`.
- **Copied (the pattern each spec file already uses):**
  - the Data context resolve flow from `qe-a3a`;
  - the fixed-parameter source and the Start from template / Save flow from `qe-p19b-fe-fixes` and `qe-p19c-branch-check`;
  - the preview polling from `qe-a3b-helper-preview`.
- **New helpers:** none in `cell.ts`. The chart-reading helpers live in the two spec files that use them.
