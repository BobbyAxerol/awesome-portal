# W2D as-built · full verification gaps after A3-F (A3 §7.1, §7.2, §7.6)

Clone `SP/w2d`, base bb8c18e2. Patch `SP/a3/W2D.patch` (`git diff --binary bb8c18e2`, 39 files, +2463/−60, sha256 `eab3d1b5…`; `git apply --check` passes on `SP/a3base2`). Logs: `SP/a3/W2D_logs/` (`red/`, `green/`, `tools/`). Changes are staged but **not committed**: `.githooks/pre-commit` refuses with "Contributor workspace must have exactly one remote named primus-origin; found: origin". I did not change remotes, so the patch is the deliverable. Migration 1723680000204 is used. No flag added. The contract change is additive (one route, two optional fields, five error codes).

## 1. Files changed

| File | A3 code | Why |
|---|---|---|
| **outside** `apps/portal/frontend/src/research/newRunPrefill.ts` (new) | §7.1–7.2 (W2D-1, W2D-2) | Holds the one prefill order `copy → protocol → recipe → span → done`, plus the pure helpers `linkProtocolOf`, `protocolPatch`, `linkedRecipe` and `walkForwardSpanOf` |
| **outside** `apps/portal/frontend/src/research/NewRunRoute.tsx` | §7.1–7.2 | The racing `?mode=` effect is replaced by one staged effect: each stage starts only after the previous one has landed in the draft. Adds `?protocol=` and `?profile=`. New status lines `[data-linked-protocol-refused]`, `[data-walk-forward-derived]` and `[data-walk-forward-span-needed]` |
| **outside** `apps/portal/frontend/src/research/newRun.w2d.test.tsx` (new) | tests | 7 tests |
| `.../features/ai-native/routes.ts` | §7.1 | `NewRunBinding.protocol`. With a named search, `fullVerificationHref` adds `&protocol=&mode=&schedule=&profile=&step=windows`. Without one it is unchanged (`step=optimization`) |
| `.../features/ai-native/state/fullVerification.ts` | §7.1–7.2 | `verificationTarget` returns the search the person picked, otherwise the first ENABLED advanced profile the server listed. The note says `opens New Run on <profile>` |
| `.../features/ai-native/screens/ReadResults.tsx` | §7.1, §7.6 | Adds the search select `[data-full-verification-profile]` (shown when there is more than one search), the binding protocol, `Record as full verification` (`[data-record-full-verification]`, one POST, refusal shown in its own words) and the `FullVerificationLine` |
| `.../features/ai-native/screens/NextVersion.tsx` | §7.6 | 06 draws the same line, or `full verification · none recorded on experiment <id>` |
| `.../features/ai-native/shell/FullVerificationLine.tsx` (new) | §7.6 | The shared line. The evidence state is written in words, never as a number |
| `.../features/ai-native/api/experimentsClient.ts`, `api/types.ts` | §7.6 | `recordFullVerification` and the four new types (aliases into the generated contract) |
| `.../features/ai-native/api/aiNativeRefusal.ts` | §7.6 | Kind and wording for the five new codes |
| `.../features/ai-native/__tests__/a3w2dFullVerification.test.tsx` (new) | tests | 7 tests |
| `.../__tests__/a3fFullVerification.test.tsx` | intended change | The landing search now carries the first admitted search and `step=windows` |
| `.../__tests__/refusal.test.ts` | intended change | Code count +5 |
| `apps/control-api/src/ai-native/experiments/full-verification.service.ts` (new) | §7.1, §7.6 (W2D-3) | Implements `record()`: link check, then both requested specs, then the Research lineage CLONE_OF check, then one row, then the invalidation |
| `.../experiments/full-verification.logic.ts` (new) | §7.6 | Pure helpers `protocolOf`, `relationIn`, `toFullVerification` and `LINEAGE_PAGES = 4`. Kept apart to avoid an import cycle with `experiments.service.ts` |
| `.../experiments/experiments.contract.ts` | §7.6 | Adds `AiNativeFullVerification`, the record request and receipt, the V1 operation schemas, and the optional `full_verifications` on the detail |
| `.../experiments/experiments.store.ts`, `.memory-store.ts`, `.repository.ts` | §7.6 | `FullVerificationRow`, plus optional tx methods `insertFullVerification?` and `fullVerificationsOfExperiments?` (optional so other packets' fake txs still compile) |
| `.../experiments/experiments.controller.ts` | §7.6 | `POST experiments/:experimentId/full-verifications`. Uses the same gates as routes 1–5, plus CSRF and strict parse. The service is injected as `@Optional` |
| `.../experiments/experiments.axis.ts` | §7.6 | `axes.experiment.full_verification` carries the newest row. Evidence is NOT_OBSERVED at this point |
| `.../experiments/experiments.service.ts` | §7.6 | `get()` adds `full_verifications` (and changes the etag only when rows exist). `readForTool()` returns them |
| `.../experiments/experiments.tools.ts` | §7.6 (RAG) | `experiments.read` gains a `full_verifications` section. It is omitted when empty, so the existing output is byte-identical |
| `.../ai-native/session.service.ts` | §7.6 | With readout on, the verification's evidence state and revision come from persisted cards of (run, recorded lane), via `evidenceScopeOf` (no upstream read) |
| `.../ai-native/session.contract.ts` | §7.6 | `AiNativeFullVerificationIdSchema` (`fvr_`), `AiNativeFullVerificationProtocolSchema`, `AiNativeExperimentFullVerificationAxisSchema`, the axis field, and 5 error codes |
| `.../ai-native/ids.ts` | §7.6 | New `fvr` prefix |
| `.../ai-native/ai-native.module.ts` | §7.6 | Provider `AiNativeFullVerificationService` (2 lines) |
| `apps/control-api/migrations/1723680000204_ai-native-full-verifications-v1.sql` (new) | §7.6 | `ai_native.experiment_full_verifications`: append-only, a target guard (workspace, revision, node and command must belong to the experiment), `UNIQUE(experiment_id, run_id)`, a not-self CHECK, a protocol shape CHECK, SELECT/INSERT only |
| `apps/control-api/test/ai-native-a3w2d-full-verification.spec.ts` (new) | tests | 9 tests |
| `apps/control-api/test/ai-native-a3w2d.db.spec.ts` (new) | tests | 2 DB tests |
| `apps/control-api/test/ai-native-upgrade.db.spec.ts` | COMMON_W2 | Regex accepts `20x`. Adds A3W2D tables, functions and named constraints |
| `apps/control-api/test/ai-native-flag-off.spec.ts`, `ai-native-session.contract.spec.ts` | route pins | Routes 106→107, `FEATURE_AI_NATIVE=false` +1, `EXPERIMENTS=false` +1, operation list +1 |
| **outside** `packages/contracts/openapi/ai-native-session.openapi.json` | §7.6 contract | Additive: route, 6 components, axis and detail fields, 5 enum codes |
| **outside** `packages/contracts/generated/ai-native-session.d.ts` | §7.6 contract | **Patched by hand** in openapi-typescript 7 style. No openapi-typescript install exists on this Mac or in SP |
| **outside** `packages/contracts/contracts-snapshot.json` | §7.6 contract | Two hashes. `tooling/snapshot.py --check` reports "matches all 660 tracked files" |
| `apps/portal/frontend/e2e/ai-native/real/a3f-full-verification-return.real-spec.ts` | item 4 | Selectors updated to what was built (see §4) |
| `apps/portal/frontend/e2e/ai-native/real/a3w2d-experiment-full-verification.real-spec.ts` (new) | item 4 | Proves recording on the experiment |

Shared hot files I touched: `session.contract.ts`, `ai-native.module.ts`, the experiments store/repository/memory store, the openapi document plus the generated d.ts plus the snapshot, `ReadResults.tsx`, `NewRunRoute.tsx`, and the route-count pins. All hunks are marked `A3 W2D`.

## 2. Items

### Item 1 · deterministic prefill, protocol preselected — DONE (code + unit; cell proof pending)
- **Cause.** Before the fix, two independent effects raced at `NewRunRoute.tsx` (base lines 595–611 and 378–384). The `?mode=` effect patched as soon as the Atlas arrived. The `?from=` clone patched when the requested spec arrived, and its copied `protocol/optimizationMode/optimizationSchedule` overwrote the mode. The 05 link also named no protocol at all.
- **Fix: one ordered walk** (`newRunPrefill.ts` `PREFILL_ORDER`), one stage per render:
  1. **copy:** the clone has patched, or it failed.
  2. **protocol:** the link's protocol and an Atlas-checked mode/schedule are placed over the copy.
  3. **recipe:** once setup has answered the copied binding, the ENABLED recipe the link names (by profile id, otherwise by protocol×mode×schedule) is applied with `applyRecipe`, the same function a click uses (trials, seed, frequency, window mode, inner folds).
  4. **span.**
- **Pair not admitted.** The pair is still placed, so the existing `unopenedCombination` keeps Run off. `[data-linked-protocol-refused]` shows `linked protocol advanced × mode_4… · not admitted for this binding · No enabled profile runs … · PROFILE_NOT_OPENED`.
- **05 side.** The link names the first ENABLED advanced profile, or the one picked in `[data-full-verification-profile]`.
- **Tests.** `newRun.w2d.test.tsx`: in the race test the copied spec answers *after* the Atlas; others cover twin selection by profile id and the refused pair. Red against base `NewRunRoute.tsx`: `red/fe_newrun_prefill_red.log` (5/5 render tests fail; the 2 pure tests are new-module tests). Green: `green/fe_newrun_linux.log`.

### Item 2 · span of a copied three-window run — DONE
- **Rule.** `walkForwardSpanOf` sets analysis = IS start → OOS end (exclusive) and first OOS instant = OOS start. The holdout is untouched and is named as outside the analysis.
- **When it derives.** Only if IS ends exactly where OOS starts, the windows are in order, and the span is within the recipe's served `max_span_days` (when one is served). Fields already filled are kept.
- **Otherwise it asks:** `[data-walk-forward-span-needed]`, e.g. "walk-forward span not derived · IS start → OOS end is 14 days, over the recipe's span ≤ 7 days · enter Analysis start, Analysis end exclusive and First OOS instant on Walk-forward". Same for the gap case and for a copy with no windows. It never invents a span.
- **Tests.** Same files as item 1 (2 pure + 3 render).

### Item 3 · the experiment records the full-verification run — DONE (code, unit, DB; cell proof pending)
- **Route.** `POST /api/v1/quantbt/ai-native/experiments/{id}/full-verifications {run_id, parent_run_id, lane, idempotency_key}` → 201, or 200 for a replay or an already-recorded run.
- **What the server checks, in this order:**
  1. The owner and the experiment.
  2. `parent_run_id` is a run linked by a command of the experiment (`linkedRunsOfExperiment`). This gives the revision, node and command.
  3. Both requested specs, read through `AI_NATIVE_RUN_ADMISSION.requestedSpec` (scope-only): same AlphaVersion; protocol, mode, schedule and `execution_profile_id` copied verbatim.
  4. `ResearchLineageService.read`, newest first, at most 4 pages × 128. The run's attempt's `parent_attempt_id` must be the probe run's attempt, with no SIBLING_OF and not REPRODUCE_EXISTING.
- **What reads it.**
  - The snapshot's `axes.experiment.full_verification` carries the newest row. Evidence is NOT_OBSERVED until a receipt of (run, lane) is persisted, then the receipt's state and revision; this is the typed absence while the run runs.
  - The detail read's `full_verifications`.
  - The agent's `experiments.read` section `full_verifications` (RAG).
  - 05 and 06 lines.
- **Recording is a separate act from Pin.** Nothing is optimistic: the line appears only once the snapshot names the run.
- **Tests.**
  - `ai-native-a3w2d-full-verification.spec.ts` 9/9: contract key-for-key, value path, replay/repeat, lineage paging and bound, 10 fault cases each writing nothing, missing readers, axis mapping, agent tool output.
    - Red: `red/be_full_verification_red.log` (sources absent).
  - `ai-native-a3w2d.db.spec.ts` 2/2 on the server: migration shape, a record through the real repository, the detail read, append-only, 23505 on a duplicate, the guard refusing another experiment's command, and the not-self CHECK.
  - FE `a3w2dFullVerification.test.tsx` 7/7: link, target, the 05 select, the POST body (exactly four keys, no PATCH), refusal, axis line, line states.
    - Red: `red/fe_ai_native_w2d_red.log` (modules absent).

### Item 4 · real specs — DONE (written and typechecked, not run)

### Lanes
- **control-api, non-DB ai-native files (95):** 3 failures on the first run. All three were the route/operation pins my new route moves (flag-off ×2, session.contract ×1). After updating them, flag-off + session.contract + experiments = 98/98 and my spec = 9/9 (`green/be_ai_native_lane.log` is the pre-fix full run). I did not re-run all 95 files after the pin update.
- **control-api tsc:** `tsconfig.build.json` clean. `tsconfig.json` (with tests) prints no error in the W2D files; that run was filtered to them, so I did not get a whole-project error count.
- **Server DB, `~/a3lanes/w2d`, flock:** `ai-native-a3w2d.db.spec.ts` + `ai-native-upgrade.db.spec.ts` = 8/8 (`green/be_db_specs.log`).
- **FE `src/features/ai-native` (Mac):** 90 files, 1303/1303 (`green/fe_ai_native_lane.log`).
- **FE `src/research` (Linux server lane, case-sensitive FS):**
  - mine: 2 failed / 3799; base bb8c18e2 on the same machine: 3 failed / 3792.
  - My failing set is a subset of base's: FoldTimeline, LinkedWindowCalendar, dataDeclaration.v2, newRun.test (files), declarationEstimate (1 test), workspaceRoutes (1 test). Base also fails releaseCandidateDetail.
  - Comparison in `green/fe_research_linux_compare.txt`. New Run files run on Linux: `green/fe_newrun_linux.log` 77/77.
- **FE tsc:** 22 errors, the same count as base (casing + axe-core).

## 3. Contract / migration / flags
- **Route:** `aiNativeExperimentFullVerificationRecordV1` (POST, CSRF; 201/200/400/401/403/404/409/422/503).
- **Fields:** `AiNativeExperimentAxis.full_verification?`, `AiNativeExperimentDetail.full_verifications?`.
- **Components:** `AiNativeFullVerificationId`, `…Protocol`, `AiNativeExperimentFullVerificationAxis`, `AiNativeFullVerification`, `…RecordRequest`, `…Receipt`.
- **Error codes:** `FULL_VERIFICATION_RUN_NOT_READABLE` (404), `…_PARENT_NOT_LINKED` (409), `…_NOT_A_CLONE` (409), `…_VERSION_MISMATCH` (409), `…_LINEAGE_NOT_READABLE` (503).
- **Migration:** 1723680000204.
- **New Run query keys:** `protocol`, `profile`; existing `mode`/`schedule` are unchanged.
- **Flags:** none.

## 4. Proposed DX rows, moved rows, real specs
- **DX-A3W2D-1:** New Run fills a linked declaration in one order: copy → protocol → recipe → span. The 05 link names the admitted search (`&protocol=&mode=&schedule=&profile=`, Walk-forward step). A pair the cell does not admit is placed and refused with the native reason. Closes the A3-F §6 race note and A3-F item 2's "protocol not preselected".
- **DX-A3W2D-2:** the span of a copied three-window run is derived as IS start → OOS end exclusive, with first OOS instant = OOS start and the holdout outside. This happens only when IS/OOS are contiguous and within the recipe's `max_span_days`; otherwise the screen asks and gives the reason.
- **DX-A3W2D-3:** the experiment records its full verification. The server reads the link, the specs and the Research CLONE_OF edge first; the record is append-only, one row per (experiment, run). Axis, detail and the agent's `experiments.read` name it, and its evidence comes from persisted receipts only. A3-F's DX-A3F-1 "experiment contract stays p17" is superseded on this point: the experiment now records a non-p17 copy without dispatching it.
- **DX-A3W2D-4:** recording is the person's act from 05 (`Record as full verification`). It is neither Pin nor automatic on return.
- **Moves:** DX-339 / QE-J07 (verification returns to the experiment, not only the session), QE-T012, and A3-F item 2 "Not done" bullets 1–3.
- **`a3f-full-verification-return.real-spec.ts` (updated):**
  - Picks the causal search in 05 (`[data-full-verification-profile] select`) and asserts the URL carries `protocol=advanced&mode=mode_1_decay&schedule=per_fold_causal&profile=<causal>&step=windows`.
  - The recipe arrives selected with no click (`[data-recipe=<causal>][data-selected=true]`).
  - Either the derived span equals the probe's own requested-spec windows (`[data-walk-forward-derived]`), or the span-needed note is shown.
  - It then types the A3-F span in `YYYY-MM-DD` (A3-F typed `…T00:00` into date inputs).
  - A record branch runs only when the session has an experiment that linked the probe. A built-in Delta probe usually has none.
- **`a3w2d-experiment-full-verification.real-spec.ts` (new):**
  - The newest admin experiment with a COMPLETED probe goes 05 → New Run copy (fixed: imported probes admit only p17 on the cell) → preflight → Run (CLONE_OF).
  - Back on 05: Record → 201; a repeat → 200 with the same row.
  - The axis line shows the evidence state; the detail lists the run; 06 draws it.
  - Fault: another run → 409 NOT_A_CLONE or VERSION_MISMATCH, nothing written.
- Both specs typecheck (`tools/tsconfig.w2d-e2e.json`).

## 5. Blocked (exact limits)
- **Cell proof:** needs the wave-2 build deployed and migration 204 applied on the cell (the lead does this). I did not touch the dev cell.
- **Search copy recorded on an experiment:** AI Native experiments dispatch p17 imported probes, and the cell admits no search for imported alphas (`FEATURE_RESEARCH_IMPORTED_EXECUTION`, `FEATURE_RESEARCH_FULL05_PROFILE`, `FEATURE_RESEARCH_WFO_PROFILE` are off; A3-F inventory). On this cell the recorded verification can only be a fixed re-run. The code accepts any protocol the copy declares.
- **Generated d.ts:** written by hand. The lead should run `npm run generate:ai-native-session` where openapi-typescript is installed and diff the result (expect no change), then re-run `snapshot.py`.

## 6. Noticed elsewhere
- **Hooks:** `.githooks/pre-commit` refuses every clone of `SP/a3base2` because the remote is `origin`, not `primus-origin`. A packet clone cannot commit with hooks on.
- **No affordance row:** there is no `available_actions` row for recording; the server checks everything at write time. If a gated button is wanted, the lead could add an `experiments.record_full_verification` affordance.
- **Lane in the record:** 05 sends the lane it currently reads (session lane pin, none = HISTORICAL). For a p10 WFO copy the useful lane is CURRENT_SOURCE, so the person should switch the lane before recording. The lane is stored as recorded and never re-guessed.
- **Lineage bound:** the lineage check reads at most 4 × 128 newest attempts of the Alpha. A probe older than that answers 503 `FULL_VERIFICATION_LINEAGE_NOT_READABLE`, not a false CLONE_OF.
- **Mac casing collision:** the `DataDeclaration.tsx` / `dataDeclaration.ts` collision still breaks every New Run render test on a case-insensitive Mac. I ran those on `~/a3lanes/w2d*` on the server, using `~/awesome-primus-portal/apps/portal/frontend/node_modules` read-only through a symlink. Nothing was run in `~/awesome-primus-portal` itself.
- **Flaky base test:** `releaseCandidateDetail.test.tsx` "S11-F1-26" failed on base and passed on mine.
