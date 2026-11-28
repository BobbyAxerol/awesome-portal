# INTEGRATED_ACCEPTANCE_RECEIPT — A4 integrated consumer QA at C (thanhvuong, 2026-11-09)

## 1. Identities
| | sha | tree | parents |
|---|---|---|---|
| **C** (Bobby's final source acceptance) | `f50ffde76530edd6497ac551e969ac7d03cde805` | `e017f4b4bb749568ea4ee174d52ebd2157cc09b9` | B `5c8533b3` + T `6770905c` |
| **C_QA code tip** (last product/test commit of this campaign; after pkt08 `38f3902e` cell/ harness and pkt09 `9dc29d63` spec adaptations the tested C_QA is `9dc29d63b1fff63a7263897d239631a6e803335d`, tree `370c7a32438205e16de7940942a27d58871e78d3`) | `f59ebf4ec2b75208b5a943b178c3cc3fb3c93eb3` | `7bdb97c53f03bd3ae56b663fe8e6cd75b9a8ca05` | `72c97fb4e4150a14e99a693f01e33e04fe43acda` |
| C_QA dossier tip | the docs-only packet that adds this file (sha in DELIVERY.md / `git log`); it changes no file under `apps/` | — | `f59ebf4e` |
| IQ0 checkpoint (T0 of this campaign) | `3f1bb2969161cddcc834a03c6e766f586382e2a0` | `b2cf1e293c41ccdbedaaf67a4e9405bc66e35078` | C |

Branch `feat/ai-native/a4-integrated-acceptance-thanhvuong` on `primus-origin`, nine commits from C (DELIVERY.md). `git diff --shortstat C..f59ebf4e -- apps`: 13 files, +844 −75; every file under `apps/portal/frontend/{src/features/ai-native,e2e/ai-native}`; `scope_check.py` vs C PASS on every packet (rows 12 / 16 / 17, 0 failed); `snapshot.py --check` 892 OK.

## 2. Fixes — hi-fi → component → contract / field → state → assertion
### ANPI-A4-UI-01 · Choose Data symbol cards (01 Start Research) — `7cbc48e2`
| hi-fi | component | contract / field | state | assertion |
|---|---|---|---|---|
| `hifi/AI Native 01 Start Research.dc.html` · Choose data card (dataset rows: heading · status chips · symbol chips) | `screens/ChooseDataCard.tsx` (`[data-choose-data]`, `.an-dataset-main`, `.an-dataset-status`, `.an-dataset-symbols`, `.an-symbol`) + `aiNative.css` | `GET /api/v1/data/datasets` rows → `dataset_id`, `status`, `symbols[]` (no new field) | ok · partial (declared unavailable) · empty | `anpi-a4-ui-01-choose-data.spec.ts`: at 390/660/1280/1440/1680 every symbol chip is one line (height ≤ 1.6 em), status chips ≥ 120 px wide, no horizontal overflow, axe []; 0 writes |
Before (C): at 390 px the three status chips were ~80 px wide and `BTCUSDT` drew one glyph per line (7 lines × 108 px) — `evidence/ui01_before_390_pane.jpg` in the pack; the spec fails on the pre-repair tree at 390 px. After: PASS 5/5 widths. Numstat: `ChooseDataCard.tsx` +29 −23, `aiNative.css` (shared with UI-02) part of +126.

### ANPI-P7-UI-02 · bounded registered-version list (01 `Open existing alpha`, 02 `Pick a source`) — `7f208bea`
| hi-fi | component | contract / field | state | assertion |
|---|---|---|---|---|
| `01 Start Research.dc.html` source picker · `02 Write Indicator.dc.html` Pick a source (registered · read-only rows) | new `screens/RegisteredVersionList.tsx` (filter · 50 at a time · `Show more` · `Next page` · count line · `overflow-y:auto`, max 40 vh / 362 px) used by `StartResearch.tsx` and `WritePathA.tsx` | `GET authoring/sources` → `registered.entries[]` (`alpha_version_id`, `lifecycle_state`), `total`, `next_cursor` (server page of 200); `400 AI_NATIVE_CURSOR_INVALID` on a bad cursor | loaded page · more pages · filter miss · empty | `anpi-p7-ui-02-source-picker.spec.ts`: populations 201 and 500 at 5 widths — loaded 200 / shown 50, count line, box scrolls (scrollHeight > client), `Show more` → 100 with no new GET, filter `alpha-19` → 10 rows + miss text, Tab stays in the list, overflow ≤ 1, axe []; `Next page` → 400 loaded shown at once (1680); 0 writes. Unit `__tests__/a4Ui02SourcePicker.test.tsx` 2/2 |
Before (C): both pickers mapped `sources.registered.entries` straight into the DOM (every entry of the first page, no cap, no filter, no count). After: PASS 10/10. Numstat: `RegisteredVersionList.tsx` +156, `StartResearch.tsx` +21 −20, `WritePathA.tsx` +30 −29, `aiNative.css` (shared) +126, test +144, spec +133, `stubs.ts` +20 −1, `world.ts` +3 −1.

### Spec adaptations at C (no product change) — `10478099`
| finding | spec | change | proof |
|---|---|---|---|
| F-G2-01 compact panes (< 1024 px, B's P7 shell: `nav[aria-label="Workspace panes"]`) | `a11y.spec.ts` zoom 200 % (+11 −1) · `real/qe-w5-walkthrough-recheck.real-spec.ts` #26 at 390 px (+7) | reveal the Agent / Workspace pane before the composer / CTA, record `compact_panes` in the receipt | zoom 6/6 PASS (Mac); the server lane ran the C tree, so its `qe-w5` row is the pre-fix FAIL (IQ1_FINDINGS); R-11 asks Bobby whether the compact shell is the intended design at 200 % zoom |

### F30 consumer proof — `72c97fb4`
`anpi-a4-f30-module-boundary.spec.ts` (+61): `AiNativeModule` chunk aborted → `[data-module-error="chunk"]` alert "This module could not be loaded … nothing was sent or changed", banner + skip link present, 0 writes; unroute → Retry → `[data-screen="00 Loop Map"]`; path change → 01 renders. PASS 1/1. F30 = REPAIRED_AT_C_VERIFIED_CONSUMER.

## 3. Gates actually run at C (TEST_RESULTS.json, 17 gates)
| Gate | Result | Reading |
|---|---|---|
| lanes on cleanC @C (6) | 4 SAME_AS_BASELINE; fe_vitest NEW ×2; control_api_db NEW | flaky research pair (3/3 isolated, R-10); migration order on the shared lane DB (R-09); the fresh cell migrates to head 205 |
| closing_run dry-run | 192 specs in plan | 121 no-compute + 69 compute (+ a3f, 2 new) |
| unit ai-native | 1374/1374 | lead tree |
| fixture lane (Mac) | 140/150 | F-G2-01 (fixed), F-G2-02 (env) |
| fixture UI-01 / UI-02 / F30 | 5/5 · 10/10 · 1/1 | — |
| real_e2e no-compute | 104 PASS / 14 FAIL of 118 | 11 precondition (runs absent, R-01), 3 F-G1-05 (R-13); 8 flag slots, 3 restart_tail, 2 new, head: all PASS |
| a3f (F25/C3) | FAIL | pagination half verified; built-in absent from the registry on a 0-run cell |
| ops_fault | 5 PASS / 1 FAIL → br110 PASS on rerun | br110 FAIL at C on 2026-11-09 (F-G4-01); rerun 2026-11-10 with the pkt08 drill on a fresh C cell: rc=0, 77/77 tables, counts/facts/content diff 0, 3 public-ref TRIGGER entries skipped (R-15 closed) |
| visual (pinned image) | 131/131 | 0 snapshot mismatches |
| **full closing on C_QA 6017780d** (R-01 granted via Vuong 2026-11-10) | 183/192 | 9 FAIL = two C-only causes: B's CITED_READ_RESULT envelope (8 specs, F-G8-02 = the F-G1-05 cause) and B's schema-feedback sentence case (p13a, F-G8-01); br110 PASS 31 648 rows diff 0; ops/leak/runbook PASS; lanes fast PASS, db_worker FAIL (R-09) |
| full closing on C_QA 9dc29d63, attempt 1 / 2 | killed at 75/192 (0 FAIL) / 189/192 | host reboot 14:11Z (F-G9-02) / host saturation 18:30–19:00Z by other users' processes (F-G9-01); br110 PASS 32 364 rows |
| **full closing on C_QA 9dc29d63, attempt 3** | **192/192 PASS, 0 retries (closing `9dc29d63b1ff-20261110T191224Z`, 19:12–22:42Z, host load 1.4–5.5); br110 PASS 77/77 tables, 32 367 rows, diff 0; ops_check ×3, leak_scan none, runbook 0/0/0; lanes fast PASS, db_worker FAIL (R-09, one suite); visual_shared lane `…T224256Z` PASS |
| manifest C_QA | check PASS | CLOSING_MANIFEST_CQA.json: receipts 600 (590 PASS, 10 BLOCKED = provider/native rows), 86 admitted runs listed, status PARTIAL (lanes db_worker, PR open) |

## 4. Residual decisions (RESIDUAL_REGISTER.json, 32 rows)
Closed or verified at C by the consumer: F30, F85 (plot ≥ 110 px at 5 widths), F84 (no `tabindex`, Tab order, zoom after the pane step, snapshots unchanged), F69 (under the envelope), F70 (nothing to classify), ANPI-A4-UI-01, ANPI-P7-UI-02 (owner review pending, R-08). Blocked on the compute envelope: F25/C3 built-in half, F41, F12 flag_off pair, QE-P29C, AR-1/AR-2 rows. New at C: F-G2-03 (case-only pair, R-12), F-G1-05 (read_alpha / registry rows, R-13, undetermined), F-G1-06 (harness, resolved, R-14), F-G4-01 (BR-110 restore, R-15). Half-closed: F56, F57. Everything else unchanged with its request named.

## 5. Status
**PARTIAL_ACCEPTANCE_WITH_NAMED_EXTERNAL_BLOCKERS.** With the compute envelope Bobby granted through Vuong (2026-11-10) the full closing on C_QA `9dc29d63` passed 192/192 on the first attempt of a quiet host, br110/ops/leak/runbook PASS, visual_shared PASS, and the new manifest checks PASS. The campaign still does not call C_QA accepted because (a) the shared lane DB refuses the C migration set, so `lanes=PASS` is unreachable from the contributor account (R-09, one suite, 3 805 other tests PASS), and (b) the Draft PR is not yet opened (target decided: `chore/ai-native/a4-integrated-baseline-20261109`; Vuong opens it, R-03). The grant itself is verbal (relayed), recorded in R-01 and RUN_IDENTITY.json; Bobby confirms it at review. The BR-110 restore failure (F-G4-01) was a harness defect of the drill against B's migration 153 and is repaired in pkt08 (drill PASS on a fresh C cell, 2026-11-10); R-14/R-15 are closed by the consumer inside the editable `cell/` scope. None of (a)–(c) is a defect in the campaign's own commits.
