# A3-F as-built · full verification beyond p17, C3 registry pagination (A3 §7.1–7.3, §7.5, §7.6)

Clone `SP/a3f`, base 9d618e51, one local commit `8d1bf42d` (not pushed). Patch: `SP/a3/F.patch` (`git diff --binary 9d618e51`, 21 files, +1148/−31; `git apply --check` passes on `SP/a3base`). Logs: `SP/a3/F_logs/` (`red/`, `green/`, `inv/` raw cell answers, `tools/`). No migration (1723680000197 not used), no contract change, no flag change, no backend source change.

## 1. Files changed

| File | A3 code | Why |
|---|---|---|
| `apps/portal/frontend/src/features/ai-native/routes.ts` | DX-339 / §7.1 | `NewRunBinding.from_run_id`; `fullVerificationHref` = `?alpha=&av=` (+ `&from=<run>&step=optimization` from a run) |
| `.../features/ai-native/state/fullVerification.ts` (new) | §7.1–7.2 | reads the run's requested spec → `GET research/runs/setup-options` for its binding; ENABLED `advanced` profiles = search, fixed = the rest, DISABLED mode×schedule pairs with their code; one note line, never says "OOS" |
| `.../features/ai-native/state/returnContext.ts` | §7.6 / AP-03 | `returnLinkWithRun` (run handed back as history state `returned_run_ref`, AI Native origins only, opaque id) and `returnedRunOf` |
| `.../features/ai-native/shell/ReturnLink.tsx` (new) | §7.6 / AP-03 | one `Back to <focus>` link for Research screens (was local to Evidence Flow); on a run screen it carries the run |
| `.../features/ai-native/screens/ReadResults.tsx` | DX-339 / §7.6 | binding names the run read; offer note under the button; `back from Research with run X · Pin X` (existing `pinRun` → `context.update`) |
| `.../features/ai-native/state/verify.ts` | DX-339 | title says what the copy carries and that the protocol is chosen in New Run |
| `.../features/ai-native/__tests__/a3fFullVerification.test.tsx` (new) | tests | 9 tests |
| `.../features/ai-native/__tests__/s12P22aRead.test.tsx` | tests | QF-05-16 expectation now includes `&from=<run>&step=optimization` (intended change) |
| **outside ai-native** `apps/portal/frontend/src/research/alphaImportClient.ts` | C3 | `registryAll(workspaceId, maxPages = 25)`: follows `next_cursor` verbatim, one row per `alpha_version_id`, `complete:false` at the bound, a failed page fails the read (the S12-P14 `dx374.patch` hunk, re-applied and extended with de-duplication) |
| **outside** `.../research/NewRunRoute.tsx` | C3 + §7.6 (AP-03) | uses `registryAll`; partial note; `[data-linked-version-missing]` for an `?alpha=&av=` the workspace does not serve, `[data-selected-version-missing]` for a copied/restored draft version not served; draws `AiNativeReturnLink`; step history entries keep `location.state` (they dropped the return context); create → Progress carries `return_context` |
| **outside** `.../research/RunProgressRoute.tsx` | §7.6 (AP-03) | draws `AiNativeReturnLink runId` (hands the run back) |
| **outside** `.../research/EvidenceFlowRoute.tsx` | §7.6 (AP-03) | local `ReturnLink` replaced by the shared one with `runId` |
| **outside** `.../research/aiNativeReverseLinks.test.tsx` | AP-03 test pin | the Hub link title from an AI Native focus is now `returnLinkWithRun(...)`.title |
| **outside** `.../research/newRun.c3.test.tsx` (new) | C3 tests | 9 tests, 202 versions (201 imported + built-in on page 2) |
| `apps/control-api/test/ai-native-a3f-per-fold-readers.spec.ts` (new) + `test/fixtures/a3f/*.json` (4 cell bodies) | §7.6 | agent `research.read_search` / `read_freeze` keep per-fold scope; global WFO keeps its retrospective claim |
| `apps/portal/frontend/e2e/ai-native/real/a3f-full-verification-return.real-spec.ts` (new) | real spec | see §4 |
| `apps/portal/frontend/e2e/ai-native/real/a3f-new-run-registry-pages.real-spec.ts` (new) | real spec | see §4 |

Shared hot files: none of contracts, `ai-native.module.ts`, migrations, snapshot projection. `ReadResults.tsx`, `NewRunRoute.tsx`, `returnContext.ts` are likely touched by other packets (AP-03 / B packets): hunks are small and commented `A3 §7.x`.

## 2. Items

### Item 1 · inventory on the cell — DONE (read + 5 preflights + 1 run, public API as cell-admin)
Engine release `er_quantbt_111`, quantbt-engine 1.1.1 installed = expected, quantbt-native 0.4.2 installed = expected, `verified: true`, atlas manifest revision 7, config digest `69c9431e…2220`; historical `er_quantbt_108` (1.0.8) retained. Routes: `signal_notional` P04_BASELINE_ONLY with recipes enabled; `pct_equity` baseline but no recipe opened; the other 12 NOT_ADMITTED / DEFERRED (atlas reasons in `inv/atlas.json`). Registry: 50 versions in the admin workspace (49 DRAFT, built-in ACTIVE), fresh volumes.

What is admitted (setup-options for BTCUSDT · 1h · crypto-binance-1m, `inv/setup_*.json`):

| Binding | ENABLED profiles | Mode × schedule |
|---|---|---|
| built-in Delta | p04.fixed-qualification.v1 (1 trial); p10.delta-signal-notional-wfo.v1 / .v2 (advanced, 3 trials, ≤92 d, 2–16 folds); p10.delta-signal-notional-causal-inner.v1 (advanced, 3 trials per outer fold, max 48) | Mode 1 · global; Mode 1 · per_fold_causal |
| imported (demo-az-sma-1103) | p17.imported-signal-notional.v1 only | Mode 1 · global (fixed) |

Not admitted on this cell, with native evidence (not the p17 consumer limit):
- Mode 4 · per_fold_causal (Delta): preflight gates PASS incl. `mode_schedule_admitted` ("valid pair in this release"), then `execution_admission FAIL` → `RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE` "The Delta walk-forward profile executes only mode_1_decay with the global schedule." (`inv/pfr_mode4causal_noinner.json`). With `inner` set: `RESEARCH_PREFLIGHT_TOPOLOGY_INVALID` (inner folds only for mode_1 per_fold_causal).
- Mode 5 · global (Delta): same `RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE` (`inv/pfr_mode5.json`).
- Imported alpha, advanced WFO: `RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE` "No exact imported search recipe matches this request." (`inv/pfr_imported_wfo.json`).
- setup-options `engine_options.optimization_pairs`: mode_1 per_fold_decay, mode_2/3/4/5 pairs `PROFILE_NOT_OPENED`.
- The code at HEAD carries PRODUCT_RUN_QUALIFIED recipes for all of these (`apps/portal/registry/research-execution-recipes.v1.json`: Delta Mode 4/5 need `FEATURE_RESEARCH_FULL03_PROFILE` + `FEATURE_RESEARCH_FULL04_PROFILE`; imported search needs `FEATURE_RESEARCH_IMPORTED_EXECUTION` + `FEATURE_RESEARCH_FULL05_PROFILE` + `FEATURE_RESEARCH_WFO_PROFILE`). PROFILE_NOT_OPENED is consistent with those flags off on the cell; I did not read the cell env.

Native search publishing Split/Search/Freeze beyond the fixed probe:
- Reused (A3 §0.4): `rrun_787ef3bcd29988b448a86d2f15f5b920` (S12 lane, p10 wfo.v1, Mode 1 global, 2 folds × 3 trials). Historical lane NOT_PUBLISHED / NOT_APPLICABLE (`P16_DELTA_WFO_PROFILE_USES_RETAINED_CURRENT_SOURCE_FREEZE`); current-source Split/Search/Freeze AVAILABLE; claim `retrospective_global_calibration`, `oos_used_for_selection: true`.
- Created (one small run): `rrun_1706551e567797c43768de3842dfc32a`, p10 causal-inner, Mode 1 · per_fold_causal, 2026-06-01→07-15 split 07-01 weekly expanding, inner 14D rolling min 2, 3 trials per fold (6 evaluations, COMPLETED in ~12 s). Current-source Split (2 folds, inner 7) / Search (`n_studies 2`, per-fold ledger, selection `LAST_FOLD_DEPLOYMENT` fold 1, `STUDY_LOCAL` ordinal) / Freeze (`selection_scope PER_FOLD`, `strict_nested_fold_local_retraining`, `oos_used_for_selection: false`). Claims ISSUED by the sealed QuantBT claim, not by Portal.

### Item 2 · Send to full verification from 05 — PARTLY (code + unit lanes done; cell proof pending the closing)
Path: 05 reads `setup-options` for the run's own binding and prints the admitted search profiles and the pairs nothing opens (`state/fullVerification.ts`), then `navigation.resolve new_run` opens New Run with `?alpha=&av=&from=<run>&step=optimization`. New Run's existing `?from=` clone binds dataset/symbol/timeframe/windows/route/pins and submits `lineage: CLONE_OF <run>`; the person picks the native recipe on Windows/Optimization, preflights and runs in New Run. No second optimizer/WFO UI; AI Native experiments stay p17 (the experiment contract was not widened).
- Before: `routes.ts:140` built only `?alpha=&av=`; 05 said nothing about what is admitted.
- Tests: `a3fFullVerification.test.tsx` (link encoding; offer from canonical fixture + typed advanced variant; unread setup answer said; button lands on New Run with return context, zero non-GET). Red: `red/fv_red.log` (new modules absent; QF-05-16 expectation and reverse-link title fail on base).
- Not done: the experiment axis does not record the full-verification run (only the session pins it, item 3). Protocol is not pre-selected by URL (New Run's `?mode=` patch races the `?from=` clone; I did not change that). A copied three-window run has no walk-forward span, so the person types it (the real spec does).
- Imported alphas on this cell: only p17 is admitted, so the button opens New Run with the copy and the note says "no search profile admitted for this version · fixed only: p17…". That is the cell's admission (item 1), not code.

### Item 3 · return path — DONE in code (cell proof pending)
New Run step entries keep `location.state` (`NewRunRoute.tsx` writeStep; they dropped it, so the return context died on the first step change) and create → Progress carries `return_context`. Run Progress and Evidence Hub draw `← Back to 05 Read · with <run>` (`returned_run_ref` in history state, AI Native origins only). 05 shows `back from Research with run X · not pinned in this session yet` and `Pin X` = one `context.update` (pin X, unpin the previous RUN); the server checks access then. Session, branch, lane and the session's selected window are the session's own server state and are untouched by the round trip.
- Tests: `a3fFullVerification.test.tsx` (helpers refuse Research origins and non-opaque ids; Progress link carries only the run; 05 offers, does not PATCH until Pin, then PATCHes pin/unpin exactly; New Run keeps `Back to 05 Read` across a step change). Red for the step state: `red/newrun_state_red.log` (state dropped → link gone).
- RAG/readers: `research.read_search` / `read_freeze` already read a pinned run's current-source Search/Freeze verbatim. `ai-native-a3f-per-fold-readers.spec.ts` pins it with the cell bodies: per-fold selection, scope, study-local ordinal and every trial's fold reach the model; the global WFO keeps `oos_used_for_selection: true`. No code change needed (green on first run; it documents behaviour, no red exists).
- Not done: Run Progress → Evidence Hub links inside Research do not carry the state (Progress itself has the way back).

### Item 4 · C3 New Run reads every registry page — DONE (code + unit; cell 202+ proof pending)
`registryAll` re-applied from `SP/p14/dx374.patch` and extended: de-duplication by `alpha_version_id` (first position kept), bound 25 pages × 200 = 5 000 said as partial (`[data-registry-partial]` on the Context step, `partial` state on the declaration panel), failed page → whole read refused. Version losing access: `?alpha=&av=` not served → `[data-linked-version-missing]`, nothing bound; copied or restored draft version not served → `[data-selected-version-missing]` with the id kept visible.
- Tests: `newRun.c3.test.tsx` 9/9 (202 versions: two pages, cursor sent back verbatim, built-in once from page 2, boundary prefill by exact id, bound → partial and never `limit`, repeated row listed once, failed page refused, linked version gone, copied version gone). Red: `red/c3_red.log` (8/8 failed on base), `red/c3_copied_red.log`.

### Lanes run
- FE `src/features/ai-native`: 76 files, 1210 passed, 0 failed.
- FE `src/research`: 3994 tests, 3736 passed, 258 failed; base 9d618e51 on the same Mac: 3985 tests, 258 failed. The failing set is identical (`diff` of names, `F_logs/base_fail.txt` = `mine_fail.txt`): `DataDeclaration.tsx` vs `dataDeclaration.ts` collide on the case-insensitive APFS volume ("Element type is invalid … DataStep"). They render New Run, so a Linux lane must run them before merge.
- FE `tsc -p tsconfig.json`: 22 errors = base 22 (same casing errors + axe-core); the two real specs typecheck (ad hoc config in `F_logs/tools/`).
- control-api: `ai-native-a3f-per-fold-readers.spec.ts` + `ai-native-readers-2.spec.ts` 44/44; `tsc -p tsconfig.build.json` clean. No DB spec needed (no backend source change).
- Note: `SP/s12w2/apps/control-api/node_modules` is damaged (e.g. `zod/package.json`, `@nestjs/common/package.json` missing); I linked `SP/p30be/apps/control-api/node_modules` as `SP/a3a` does.

## 3. Contract / migration / flags
None. Reads used: existing `GET research/runs/{id}/requested-spec`, `GET research/runs/setup-options`, `PATCH ai-native/sessions/{id}/context`. History-state keys added: `returned_run_ref` (alongside the existing `return_context`).

## 4. Proposed DX rows, rows moved, real specs
- DX-A3F-1: `Send to full verification` from 05 opens New Run with the version and `?from=<run>&step=optimization`, after reading setup-options for the run's binding; the protocol is chosen in New Run (no second optimizer/WFO UI); the run is CLONE_OF the probe. Supersedes the p17-only part of DX-339 for the 05 entry; the AI Native experiment contract stays p17.
- DX-A3F-2: a Research run screen opened from an AI Native focus hands its run back as history state; 05 offers `Pin`, never pins by itself.
- DX-A3F-3: C3 bound = 25 registry pages, partial said; one row per version; a linked/copied version not served is said, not bound.
- DX-A3F-4: inventory of er_quantbt_111 on the cell (item 1); Mode 4 / Mode 5 / imported search are code-qualified recipes that the cell does not open (`PROFILE_NOT_OPENED`, `RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE`); QE-J07 `blocked_by` should cite this row instead of "consumer gap" for those modes.
- Moves: DX-339 / QE-J07 (Mode 1 per-fold causal and WFO through full verification), QE-T012 (an executed search opens Split/Search/Freeze; it was the fixed profile only), DX-374 / C3 / FC-04a (UPSTREAM_REQUESTS_A2_5_2 §C3), the closing failures `qe-p12-concurrent-manual`, `qe-j01` OFF and `QE-P14-research-smoke` at the Alpha select on large workspaces.
- Real specs for the closing (written, not run against this build):
  - `a3f-full-verification-return.real-spec.ts`: 05 offer = setup-options ENABLED advanced profiles; New Run URL + history `return_context`; per-fold causal recipe → preflight `may_create_run` → POST runs with `CLONE_OF <probe>`; Progress `Back to 05 Read · with <run>`; 05 offers, snapshot unchanged until Pin, then pins the new run; current-source Split/Search/Freeze AVAILABLE with PER_FOLD and `oos_used_for_selection:false`; agent `read_search` CURRENT_SOURCE receipt of that run. It types the walk-forward span and inner fields by their New Run labels (`Analysis start`, `Analysis end exclusive`, `First OOS instant`, `Inner window mode`, `Inner train width`, `Minimum inner folds`); adjust if those inputs need another format.
  - `a3f-new-run-registry-pages.real-spec.ts`: brings the admin workspace to ≥202 versions by parse → gates → register (~150 imports on a fresh cell, tens of minutes, nothing activated or run), then New Run asks every page once, built-in once, boundary `?av=` binds, reload keeps it, a researcher-workspace version linked by id is said and not bound.

## 5. Blocked (exact limits)
- Mode 4 (global, per_fold_causal), Mode 5 and imported-alpha search cannot run on the cell: they need the cell flags `FEATURE_RESEARCH_FULL03_PROFILE`, `FEATURE_RESEARCH_FULL04_PROFILE` (Delta) and `FEATURE_RESEARCH_FULL05_PROFILE` + `FEATURE_RESEARCH_IMPORTED_EXECUTION` + `FEATURE_RESEARCH_WFO_PROFILE` (imported) set by the lead (`cell.sh flag …`, as for `FEATURE_AI_NATIVE_RUN_CANCEL`). I may not change cell flags. With them on, the same 05 path offers them (the note lists every ENABLED advanced profile) and no code change is expected; a run of each is a few trials.
- Cell proof of items 2–4 needs the A3 build deployed on the cell (lead).

## 6. Noticed elsewhere
- `SP/s12w2/apps/control-api/node_modules` is incomplete; COMMON points packets at it.
- New Run's `?mode=&schedule=` patch and the `?from=` clone patch race (both async, last write wins); a link that wants both is not deterministic.
- 258 research FE tests cannot pass on a case-insensitive Mac checkout (`DataDeclaration.tsx` / `dataDeclaration.ts`); the macOS lane numbers in earlier reports should name that.
- The dev-cell admin session expired mid-packet (re-signed via the proxy); something revokes cell-admin sessions while packets run.
- Cell resources I created: one run `rrun_1706551e567797c43768de3842dfc32a`, four preflights (unbound, 600 s TTL; a fifth was refused at topology). The local tunnel 18489 was already held by PID 44362 (not mine); I left it.
