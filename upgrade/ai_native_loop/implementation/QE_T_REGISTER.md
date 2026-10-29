# AI Native · QE-T register (A2 §17, §16.2)

```text
status:     register · 108 rows · PASS 24 · BLOCKED 6 · NOT_RUN 78 · FAIL 0 · NOT_APPLICABLE 0 · hand-off status after P10: IN_SCOPE_WORK_REMAINS (A2 §16.4)
tested:     45b95065aeeb4f4b9f89ff7033dcb55e3513c038 (S12-P10, DX-339…347; images: REAL_BROWSER_E2E_REPORT.md §Images); after it two J06 spec-only commits (d1ac46d7, afcb7d88, J06 rerun on the same images), then docs only
cell:       ai-native-cell on primus-research (DX-319, DX-328), last migration 1723680000180
provider:   TEST_ADAPTER (server-side scripted adapter, DX-325); no native provider, QE-P not run
authority:  A2 §17 (QE-T001…T108), §16.2 (receipt, status words), §16.3, §16.4, §15.1, §15.3; DX-322 (lane accounting)
date:       2026-10-29
```

One row per A2 §17 test id. Lane letters are A2's: `I` inventory/contract, `D` real domain/DB, `W` real worker, `B` real browser, `Q` real QuantBT, `A` scripted model through the real gateway, `F` fault/negative, `O` operations. A row is PASS only when every lane it names has evidence of that kind. B / Q / W / A need a receipt of the real cell, cited as `test_id` + sha256-16 from `REAL_BROWSER_E2E_REPORT.md`. I / F / O may rest on a named unit or contract test; D needs the DB lane (`TEST_DATABASE_URL` specs) or the cell, never a memory-store unit test alone (second recheck, DX-338) (`file:line`, paths under `apps/control-api/test/` unless given) or the BR-110 scripted drill. Fixture and unit evidence never stands in for a real lane (DX-322). When only part of a row is proven, the row is BLOCKED (owner · category) or NOT_RUN, and the evidence cell says what is proven. No row is NOT_APPLICABLE: modes 4 / 5 and walk-forward are refused by the AI Native experiment contract (fixed profile p17), a consumer gap (A2 §4.4) and an open item, not NOT_APPLICABLE; no §17 row asks only for them. Receipts live owner-only in the cell home (`receipts/45b95065aeeb/<test_id>.json`), never in Git.

Receipt short names used below: `T003` = `QE-T003-admin-shell` `4e4f1bb66283e638` · `T004r` = `QE-T004-researcher-negatives` `4c6f0a2dcb6d3828` · `T004o` = `QE-T004-outsider-session` `faf7717a15612dc2` · `J01on` = `QE-J01-manual-delta-ai-native-ON` `051ff9ffea615d58` · `J01off` = `QE-J01-manual-delta-ai-native-OFF` `2b5735708bfc5958` · `J02` `f843bba7ae0b3ffd` · `J03` `1794b21c66387de5` · `J04` `b8c3d50821d08716` · `J05` `e036d67c14abd2f8` · `J06` `e6eb0ad7860e51a2` · `J07` `a63375729c264f75` · `J08` `f99576c8686decad` · `J09` `b087a94f753ef9fe` · `J10` `0b832ce02c5813ab` · `J11` `cf4d40b3477e1af0` · `J12` `a6507cdb3a78b3ff` · `QF15` = `QF-04-15-run-cancel` `4dd11a5b2d9e2231` · `BR110` = `BR-110-drill` `5ee1c0f13f1d522e` (receipt status PASS, commit `45b95065aeeb`; receipt status is not the A2 journey verdict, see the report's A2 Pass line table).

## 17.1 Branch, runtime and QuantBT base

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T001 | Full HEAD, build and policy pinned to the running tree | I | PASS | cell built by `cell.sh export <sha>` (`.cell-commit`); receipts bind `tested_head_sha` + image ids (`e2e/ai-native/real/cell.ts` writeReceipt); `J01on` `051ff9ffea615d58` maps QE-T001 |
| QE-T002 | Producer code, registration and contracts inventoried from source | I | PASS | `QUANTBT_E2E_READINESS.md` Part I (14 groups, file:line); producer byte-identical to base (B1); `J01on` `051ff9ffea615d58` maps QE-T002 |
| QE-T003 | Effective core flags with reasons per actor | I+D+B | NOT_RUN | ADMIN shell 200 with a main landmark (`T003`), researcher ACTOR scope and ops NOT_PERMITTED (`T004r`), the J12 flag-off reason; the effective core flag set with its reasons is not read back in the browser for each actor (P9 recheck: was PASS, overclaimed); run: read the effective flags per actor on the cell |
| QE-T004 | ADMIN, researcher and outsider auth, CSRF, workspace | D+B+F | NOT_RUN | cross-workspace reads 404 without echo (`T004o`, `J09`) and the researcher's ACTOR scope (`T004r`) were checked through the API (the two T004 receipts have an empty network log); a missing or bad CSRF token / Origin being refused is in no receipt or cited test (second recheck: was PASS); run: send writes without `x-portal-csrf` and with a foreign Origin from the browser context |
| QE-T005 | Real dataset bars: snapshot, timeframe, gaps, bounded read | D+Q+B | NOT_RUN | R5 (no readable bars on the cell: J02 CANDLE `422 MARKET_BINDING_NOT_RESOLVABLE`; fixture / venue candles off by cell config, dataset bars a protected producer) blocks the bounded read; every receipt now carries `data_snapshot_refs` (`hmd:2026-08-14T0847#manifest-sha256:1f16db35…`, DX-340); the bar metadata half (timeframe, timezone, gaps from the published coverage) is not run |
| QE-T006 | Engine, release, recipe, schema at runtime match the binding | I+Q | NOT_RUN | profile read back in J01 (`p04.fixed-qualification.v1`) and J04 (p17); every QuantBT receipt now carries `engine_release_ref` (quantbt-engine 1.1.1, quantbt-native 0.4.2, primus-historical-market-data 0.1.0rc3), read from the cell's installed release (`cell.sh identity`, DX-340), not from the run; the release and recipe digest the run itself reports are not compared; run: read them from the requested spec / Hub core digests |
| QE-T007 | Manual Delta baseline output → storage/API → UI, kernel untouched | Q+B | PASS | `J01on` `051ff9ffea615d58`, `J01off` `2b5735708bfc5958` (Hub 8 tiles, report 6 values = API); protected paths 0 changed (`S12_P2_P4.md` §3) |
| QE-T008 | Imported source native parse, gates, register DRAFT first | Q+B | NOT_RUN | `J03`: a template draft → gate 4 FAIL (5–7 SKIPPED) → fix → PASS receipt → Register DRAFT, no evidence asked; but the source came from Start from template, not Import, and the native parse step is not asserted on its own (second recheck: was PASS); run: J03 through Import source (QE-T017) |
| QE-T009 | AI Native fixed probe through the manual path, no model | D+Q+B | PASS | `J04` `b8c3d50821d08716`, `rrun_91ba1162fc33d07593c15b7782b132a2` |
| QE-T010 | Worker takes job with right recipe/source/data; terminal status | Q+W | NOT_RUN | `J01on`, `J04`: the run binds the right version and reaches a terminal state (J04 COMPLETED, evidence PARTIAL; the J06 baseline Hub readiness COMPLETE); the receipts carry the cell's engine release and data snapshot, but the recipe and release the worker used are not read from the run (see QE-T006) |
| QE-T011 | Available evidence opens; request/spec/source refs match | Q+B | NOT_RUN | `J04`: C06 cells and 6 Hub tiles equal `GET /evidence`; `J07` reads the requested spec; nothing compares the requested spec with the approved manifest, and source refs are not asserted (second recheck: was PASS) |
| QE-T012 | Admitted search opens Split/Search/Freeze; mode claims true | Q+B | NOT_RUN | mode claims PASS in `J07` `a63375729c264f75`; agent search read `FAILED READ_UNAVAILABLE` on the 1-trial p17 runs; Research Split/Search/Freeze screens not opened; run: open them from a J07 run |

## 17.2 Data, analysis, source and preview

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T013 | Formula analysis without alpha or market data, real artifact | D+W+B | PASS | `J02` `f843bba7ae0b3ffd`: 202 QUEUED → SUCCEEDED on the python worker, TABLE artifact READY · sha256 |
| QE-T014 | Candle analysis on a real snapshot and real worker | D+W+B | BLOCKED | R5 (venue candles off by cell config; dataset bars a protected producer, BR-17/BR-39): FIXTURE / VENUE `422 MARKET_BINDING_NOT_RESOLVABLE` (J02 CANDLE half) |
| QE-T015 | Episodes/counterexamples: selection, overlap, censoring, paging | D+W+B | BLOCKED | R5 (no readable bars on the cell): needs an episode analysis on bars; J02 shows Find counterexamples disabled with its typed reason |
| QE-T016 | Analysis → draft keeps origin, provenance and ACL | D+B | PASS | `J02` `f843bba7ae0b3ffd`: origin ANALYSIS, scaffold cites the analysis, reload keeps bytes; others `404 DRAFT_NOT_READABLE` |
| QE-T017 | Cold Import source with no prior session, valid user only | D+B | NOT_RUN | J03 used Start from template (QF-02-19); cold Import (QF-02-20) not driven on the cell; run: J03 variant through Import source |
| QE-T018 | Version label parsed from the right revision | D+B | PASS | `J03` `1794b21c66387de5` (Register under the declared version, reload reads it back); `ai-native-s11-b1.spec.ts:297`, `:366` (parse state, no fake metadata); the semver 409 of J03 went through the API and is not counted here |
| QE-T019 | Fixed/default/suggested/user pins distinct; none sent empty | D+Q+B | NOT_RUN | `J04` `b8c3d50821d08716` proves range pins asked and started empty; 03 Inputs provenance (QF-03-11) not driven |
| QE-T020 | Proposal Apply atomic (CAS); Reject no mutation; Undo revision | D+B+F | NOT_RUN | Apply PASS in `J05` `e036d67c14abd2f8`; Reject (QF-02-02) and Undo (QF-02-04) not driven; stale Apply unit `ai-native-s12-p3.db.spec.ts` |
| QE-T021 | Preview same loader; overlap bars stable across pan/warmup | W+Q+B | BLOCKED | R5 (no readable bars on the cell): preview needs a market pin with readable bars |
| QE-T022 | Validation FAIL/EXPIRED re-read after reload; no old receipt | D+Q+B | NOT_RUN | J03: FAIL then new revision PASS with its own receipt; FAIL/EXPIRED after reload (QF-03-02) not driven; unit `ai-native-s11-b1.spec.ts:413` |
| QE-T023 | Duplicate source, semver, stale TTL refused; no twin version | Q+B+F | NOT_RUN | the duplicate replay and the semver `409 RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT` of `J03` were sent through the API, not the 03 screen; the stale TTL refusal is unit-only (`ai-native-authoring.spec.ts:618`, `:718`) (second recheck: was PASS) |
| QE-T024 | Registered source immutable; child inherits no metrics | D+Q+B | PASS | `J08` `f99576c8686decad` (child REGISTERED_VERSION, no run/evidence, Check PASS, new version, parent unchanged); `J04` 06 child |

## 17.3 Plan, approval, admission and batch

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T025 | Human-only plan inputs reach READY without model | D+B | PASS | `J04` `b8c3d50821d08716`: inputs typed by hand → `READY_TO_APPROVE` |
| QE-T026 | Plan shows runtime, data, cost, pins before approval | D+B | NOT_RUN | data, bounds, seed and pins asked before approval in `J04`; budget new_runs 4 · reused 0 in `J06`; the runtime (engine / recipe) and cost lines of the plan are in no receipt (P9 recheck: was PASS); run: assert them on 04 before Approve |
| QE-T027 | Source/window/cost change stales grant; colour does not | D+B+F | NOT_RUN | browser shows only approval expiry (J06) and `409 PLAN_DIGEST_MISMATCH` (J09); edit after approval not driven; unit `ai-native-experiments.spec.ts` PLAN_HEAD_CONFLICT |
| QE-T028 | Question answer and suggestion click grant no dispatch | A+D+B | NOT_RUN | question half PASS in `J05` `e036d67c14abd2f8` (no approval POST); suggestion click (QF-SH-15) only `ai-native-s12-p3-groups.spec.ts:299` |
| QE-T029 | Intent 202 apart from canonical run; one state projection | D+Q+B | PASS | `J04` `b8c3d50821d08716`: approve 202, one run admitted, reload keeps it, RUNNING → PENDING_RUN_EVIDENCE → COMPLETED |
| QE-T030 | Same key one effect; other payload conflicts | D+Q+F | NOT_RUN | same key → one effect on the cell (`J10` restart at approve, `J06`); the other-payload conflict is unit-only (`ai-native-experiments-faults.spec.ts:301`), and the Q lane needs a cell receipt (second recheck: was PASS) |
| QE-T031 | Double click, two tabs, concurrent dispatch: one run | D+Q+B+F | NOT_RUN | double click = one node in `J06` (each click one dispatch request), restart at approve = one run in `J10`; two tabs and concurrent dispatch were not driven in the browser (P9 recheck: was PASS); unit `ai-native-experiments-faults.spec.ts:325` (F3), `ai-native-s12-p2a-runner.spec.ts:296` |
| QE-T032 | Timeout after send → UNKNOWN → reconcile, no blind retry | D+Q+F | NOT_RUN | R1 (protected producer · BR-14 / BR-63) blocks only the lookup by command identity after the preflight TTL; the thanhvuong half is not run: a transport cut inside the TTL on the cell and its reconcile (the consumer answers UNKNOWN in `ai-native-dispatch.spec.ts`) (second recheck: was BLOCKED) |
| QE-T033 | Exact reuse with full binding; near match needs review | D+Q+B | NOT_RUN | `J06` `e6eb0ad7860e51a2`: a near match answers `REUSE_NOT_EXACT` and the exact-spec reuse of the baseline run (Hub readiness COMPLETE since the drafts size by weight 1, F10 closed by DX-342) answers READY_TO_APPROVE with reused 1; both plans went through the API, the composer declares no reuse, so neither is shown or approved on 04 (B lane not run) |
| QE-T034 | Batch counts reused/admitted/not started from server | D+Q+B | NOT_RUN | `J06`: an exact reuse plan answers budget new 3 · reused 1 (VERIFIED, F10 closed by DX-342) but went through the API and was not approved; the composed 2×2 batch reads new 4 · reused 0, admitted 0 → 4, backend planned 4 · admitted 4, rev 2 for the node not started; reused and skipped counts were never non-zero on 04 or in the backend counts |
| QE-T035 | Expiry/steer/revoke touch remaining work only | D+Q+B+F | NOT_RUN | expiry PASS in `J06` `e6eb0ad7860e51a2` (admitted node kept); steer (QF-04-10) and revoke (QF-04-12) not driven on the cell; unit `ai-native-s12-p3-groups.spec.ts:561` |
| QE-T036 | Background continuation after tab close/runner restart | D+Q+B+F | NOT_RUN | durable runner unit `ai-native-s12-p2a-runner.spec.ts`; J06 drives per click; tab close with BACKEND_RUNNER (QF-04-13/14) not driven |

## 17.4 UI/UX, chart and navigation

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T037 | 00 cold/resume/attention counts; Discuss a run with ACL | D+B | NOT_RUN | Discuss a run PASS in `J08` `f99576c8686decad`; server counts on 00 (QF-00-07) not asserted; walk-through #24 "needs action 0" |
| QE-T038 | 01 chat, brief, pin, Ask/Build; composer draft kept | D+A+B | NOT_RUN | cold Send in `J02` `f843bba7ae0b3ffd`; brief (QF-01-06) and composer draft (QF-SH-19) not driven; walk-through #22 |
| QE-T039 | 02 study/plots/analysis/import/selection tools with saved state | D+W+B | NOT_RUN | R5 blocks plots and selection (no bars); analysis + save in `J02`, `J03`; cold Import (QF-02-20) is thanhvuong's and not run (second recheck: was BLOCKED) |
| QE-T040 | 03 Check/Inputs/Problems/Register next step and receipt | Q+B | NOT_RUN | Check + Register in `J03` `1794b21c66387de5`, Problems › Proposed fix in `J05` `e036d67c14abd2f8`; Inputs tab not driven |
| QE-T041 | 04 plan/batch/node/remaining work with budget and reasons | D+Q+B | NOT_RUN | `J04`, `J06`: the 2×2 batch is typed in 04's batch composer (DX-345) → Check batch plan → Approve batch → Run the rest → counts, EXPIRED, Review remaining work, the disabled "probe allowance used…" header with the server's reason; the reuse plans are still sent through the API (the composer declares no reuse, so a reuse refusal is never shown on 04); the short validity is API-only by design (the UI never sends a validity) |
| QE-T042 | 05 real data, series, units, absence; Compare not faked | Q+B | NOT_RUN | C06 cells and typed absences in `J04`; Compare hand-off in `J07` `a63375729c264f75`; sampled series on 05 not asserted |
| QE-T043 | 06 branch/decision/capsule/source-only; child cursor apart | D+B | NOT_RUN | Branch in `J11` `cf4d40b3477e1af0`, Accept decision in `J08`; capsule (QF-06-12) and never-run source child (QF-06-03) not driven |
| QE-T044 | Open from Run Library/Hub/Compare/Lineage, Back keeps context | D+Q+B | BLOCKED | protected hook (Bobby) · R7 BR-09/BR-18/BR-86 entry hooks; direct `/enter?…from=evidence_hub` + Back PASS in `J08` `f99576c8686decad` |
| QE-T045 | Pan/zoom/TF/layers/inspector keep time, unit, source | W+Q+B | BLOCKED | R5 · fixture / venue candles off by cell config (owner decision) and dataset bars a protected producer (Bobby): no readable bars, so the chart has nothing to pan on the cell; the thanhvuong half is built (DX-347): wheel zoom, Shift-drag pan, `data-visible-from/to`, 02 Switch timeframe through market-context resolve + `context.update`, typed absence on 03–06, unit `apps/portal/frontend/src/features/ai-native/__tests__/s12P10Chart.test.tsx` (P10: was NOT_RUN) |
| QE-T046 | 1280/1440/1680 actions, composer, close, retry reachable | B | NOT_RUN | real walk-through only 1440×900 and 390×844 (persona, no receipt); 3-width checks are UI_FIXTURE (`e2e/ai-native/a11y.spec.ts`) |
| QE-T047 | Keyboard, focus, dialogs, labels, live region, contrast | B | NOT_RUN | fixture lane only (`e2e/ai-native/a11y.spec.ts`); axe-core absent on the server; walk-through #21 |
| QE-T048 | Every required action has a positive browser test | I+B | NOT_RUN | 38 / 236 matrix rows at real PASS (+19 partial) after the P9 recheck (`FEATURE_ACTION_TEST_MATRIX.json`) |

## 17.5 Agent event/action integration

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T049 | Test adapter on the provider boundary, domain tools unchanged | A+D | PASS | `J05` `e036d67c14abd2f8` (TEST_ADAPTER through the cell gateway); `ai-native-s12-p3-adapter.spec.ts:310` (no store/service import) |
| QE-T050 | Text chunks → completed/failed persisted; refresh no new turn | A+D+B | NOT_RUN | `J02`, `J10`: replies arrive live, reconnect says nothing is replayed, a second tab follows, a typed failure + Retry; chunk persistence and "refresh creates no new turn" are not asserted (second recheck: was PASS) |
| QE-T051 | Lineage/run/Search/Freeze tools read via gateway ACL | A+Q+B | NOT_RUN | lineage, freeze, requested spec REAL in `J05` `e036d67c14abd2f8`; search read `FAILED READ_UNAVAILABLE` in `J07` |
| QE-T052 | research.diagnose from a real task; guidance matches schema | A+D | NOT_RUN | unit only: `ai-native-s12-p2b-packs.spec.ts:161`, `ai-native-s11-k1.spec.ts` (QE-T052 flow); diagnose not scripted on the cell (QF-GW-19) |
| QE-T053 | Question → reply → same task; no compute approval | A+D+B | PASS | `J05` `e036d67c14abd2f8`; `J10` `0b832ce02c5813ab` (restart: same card, CONTEXT_ONLY, nothing started) |
| QE-T054 | Expired/cancelled/late reply refused; reply control gone | A+D+B+F | NOT_RUN | `J09`: a late reply after a membership revoke is `404 AI_NATIVE_INTERACTION_NOT_FOUND` (the revoke, not expiry); expired and cancelled replies are unit-only (`ai-native-s12-p3-groups.spec.ts:246`, `ai-native-s12-p2a-controls.spec.ts:340`, `:383`) (second recheck: was PASS) |
| QE-T055 | Agent proposal → Apply/Reject/native Check as manual | A+D+Q+B | NOT_RUN | Apply PASS in `J05` `e036d67c14abd2f8`; Reject and native Check after the agent's Apply not driven |
| QE-T056 | Agent experiment waits for approval, then the approved run | A+D+Q+B | PASS | `J05` `e036d67c14abd2f8`: DRAFT plan, agent approve DENIED, person approves → one run on the registered version |
| QE-T057 | Bad/unknown/injection/oversize tool calls stopped at gateway | A+D+F | NOT_RUN | unit only: `ai-native-s12-p3-groups.spec.ts` err_* (14); the cell ran `err_repeated_ids` (J05) and a subset denial (J07), none of the four asked |
| QE-T058 | Retry after receipt repeats no side effect | A+D+Q+F | PASS | `J10` `0b832ce02c5813ab` (proposals 1 before/after; one run after restart); `J05` (err_repeated_ids); `ai-native-s12-p3.db.spec.ts:79` |
| QE-T059 | Provider-test unavailable / review error recover, no rerun | A+D+B+F | PASS | provider unavailable + Retry in `J10` `0b832ce02c5813ab`; review error in the browser in `J05` `e036d67c14abd2f8`: Request review → FAILED_PROVIDER (scripted `review_model_error`, the cell's select hook, DX-340) → reload → Retry review → READY, runs of the alpha 1 before and 1 after; unit `ai-native-s12-p3-groups.spec.ts:581`, `ai-native-s12-p3-adapter.spec.ts` (hook) (P10: was NOT_RUN) |
| QE-T060 | Provider kit smoke/config/fixtures; native checks NOT_RUN | I+A+D | PASS | `ai-native-s12-p3-kit.spec.ts:62`, `:139`; cell switch `cell.sh adapter test`, used by `J05` `e036d67c14abd2f8`; native auth/model NOT_RUN (QE-P) |

## 17.6 RAG, context and cost

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T061 | Field manifest vs actual contracts and data groups | I+D+Q | NOT_RUN | `quantbt_rag_field_manifest.json`, `RAG_COVERAGE_REPORT.md` are catalog counts (runtime NOT_RUN); no cell comparison |
| QE-T062 | Retrieval right run/source/lane/revision/units; full paging | D+Q | NOT_RUN | typed outcomes per read in `J07` `a63375729c264f75` (`read_more` page by page); correctness vs expected values not asserted |
| QE-T063 | Failed runs, contrary evidence, prior decisions retrieved | D+Q | NOT_RUN | J11 pins a FAILED run and keeps it in the checkpoint; retrieval of it not asserted; unit `ai-native-s11-k1.spec.ts` diagnose |
| QE-T064 | Comparability splits intended diff from confounders | D+Q | NOT_RUN | unit `ai-native-s11-f1.spec.ts` only; QF-05-11 not driven |
| QE-T065 | Instruction/skill pack version, digest, runtime mapping | I+D | NOT_RUN | pack version, digest and runtime mapping in unit tests with memory stores (`ai-native-s12-p2b-packs.spec.ts:57`, `:89`; `packs-manifest.v1.json`); lane D needs the DB lane or the cell (second recheck: was PASS) |
| QE-T066 | Imported vs built-in never use the wrong runtime pack | I+D+Q | NOT_RUN | unit `ai-native-s12-p2b-packs.spec.ts:122`; pack selection on a cell run not asserted |
| QE-T067 | Causal cutoff refuses future via data, notes, attachments, summary | D+F | NOT_RUN | unit tests with memory stores only (`ai-native-s11-b4.spec.ts:307`, `:337`; `ai-native-s11-e1.spec.ts:170`, `:257`; `ai-native-s11-k1.spec.ts:538`); the causal refusal on the cell needs bars (R5, J09) and was not run (second recheck: was PASS) |
| QE-T068 | Retrospective/branch/capsule/compaction keep exposure | D+B+F | NOT_RUN | RETROSPECTIVE in `J09`, compaction 8 → 44 and branch 50 rows in `J11` `cf4d40b3477e1af0`; capsule not driven |
| QE-T069 | Long multi-checkpoint context keeps deps and budget ledger | A+D | NOT_RUN | `J11` wrote one checkpoint (9 turns); multi-checkpoint test not built (DX-317) |
| QE-T070 | Caches recheck ACL/revision/retention; no cross-user leak | D+Q+F | NOT_RUN | unit `ai-native-s11-e1.spec.ts:119`, `:130`, `:138`; no cache assertion on the cell |
| QE-T071 | Stable prefix, serialization, invalidation; usage dedupe/UNKNOWN | I+D+A | NOT_RUN | usage on the cell in `J11` (FINAL once, revisioned max, UNKNOWN null); the stable prefix, serialization and invalidation half is unit-only with memory stores (`ai-native-s11-c1.spec.ts:544`, `ai-native-gateway.spec.ts:631`, `ai-native-context.spec.ts:335`) (second recheck: was PASS) |
| QE-T072 | Quality/cost harness runs; scripted vs native apart | I+D+A | NOT_RUN | in-process only: `ai-native-benchmark.spec.ts`, `ai-native-rag-eval.spec.ts`, `COST_AND_RAG_BENCHMARK.md`; not run against the cell gateway |

## 17.7 Security, worker and resources

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T073 | Revoke enforced on every path incl. retry, SSE, artifacts | D+B+F | NOT_RUN | SSE end, late reply, next message in `J09` `b087a94f753ef9fe`; `T004o` `faf7717a15612dc2`; legacy / artifact paths untested |
| QE-T074 | Researcher sees nothing outside scope | D+B+F | NOT_RUN | `T004r` and `J09`: 404 without id or count, usage ACTOR for a member; these checks are API reads (empty network in T004r, no 404 or usage request in J09's browser log), so the B lane is not proven (second recheck: was PASS) |
| QE-T075 | Capsule import trust, redaction, ownership | D+B+F | NOT_RUN | unit `ai-native-s11-k3.spec.ts`; QF-06-12 not driven on the cell |
| QE-T076 | Provider OFF no egress; TEST_ADAPTER never widens policy | A+D+F | NOT_RUN | unit `ai-native-s12-p3-kit.spec.ts:109`, `:118`, `ai-native-s12-p3-adapter.spec.ts:60` (boot refusals, policy never widened); the cell runs TEST_ADAPTER with an empty egress policy (cell env) but no receipt asserts egress (second recheck: was PASS) |
| QE-T077 | Negative sandbox on the target OS | W+F | NOT_RUN | no negative sandbox test on the cell; analysis runs in control-api (LOCAL_RUNNER); AppArmor absent (rootless), isolation NOT_PROVEN (`cell/README.md`) |
| QE-T078 | CPU/RAM/wall/PID/fd/disk/output limits enforced | W+O | NOT_RUN | platform blocks only CPU (rootless Docker delegates memory + pids cgroups, DX-328); memory, pids, wall, fd, disk and output limits are testable on the cell and not run (second recheck: was BLOCKED) |
| QE-T079 | Worker image mismatch rejected; output digests match | W+D+F | NOT_RUN | unit `ai-native-s11-k4.spec.ts:182`; J02 card shows code digest + artifact sha256; mismatch not injected on the cell |
| QE-T080 | Artifact finalize/crash/cleanup keeps outputs and perms | W+D+F | NOT_RUN | F6 volume owner fixed (DX-331); crash at finalize not injected; unit `ai-native-analysis.spec.ts` |
| QE-T081 | Durable cancel on right attempt; stale workers fenced | W+D+F | NOT_RUN | unit `ai-native-analysis.spec.ts` (fenced, terminal-once); analysis cancel (QF-02-14) not driven |
| QE-T082 | Manual and AI share one capacity | Q+D+O | NOT_RUN | R4 (protected producer · BR-12 / BR-74) blocks the shared occupancy read; the thanhvuong half (the static envelope and an aggregate measurement, readiness Part II BR-12) is not run (second recheck: was BLOCKED) |
| QE-T083 | Load within an approved envelope, fairness measured | Q+W+O | NOT_RUN | load lane not run (`S12_P7_P8.md` §4); only J06, J11, F5 volume evidence |
| QE-T084 | No secret in logs, traces or shared artifacts | I+D+B+F | NOT_RUN | unit `ai-native-s11-k2-devcell.spec.ts` ("no token is printed"); receipts mode 600; no scan of cell logs / traces |

## 17.8 Recovery, compatibility and regression

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T085 | SSE drop/reconnect/out-of-order: no loss or duplicates | D+B+F | PASS | `J10` `0b832ce02c5813ab` (offline + restart, cursor resume, second tab); `apps/portal/frontend/src/features/ai-native/__tests__/eventStream.test.tsx:72`, `:81` |
| QE-T086 | Late response after alpha/user switch mixes nothing | A+D+B+F | NOT_RUN | user revoke ends the stream in `J09`; alpha switch (QF-SH-24) not driven; unit `ai-native-s11-c1.spec.ts`, `ai-native-s11-c2.spec.ts` |
| QE-T087 | API/worker restart in queued/running/WAITING_USER restores | D+W+B+F | NOT_RUN | WAITING_USER + after-approve restart in `J10`; a run admitted before the runtime off switch keeps running and COMPLETES (`J12`, no restart); a running run across a control-api restart is lost and failed by Research (F12, P9 J12 on `8d3a4586`); queued and worker-side restart not driven |
| QE-T088 | Run done / evidence pending / review pending recover | D+Q+B | NOT_RUN | run and evidence stages apart in `J04`; review failure → Retry review → READY without a rerun in `J05`; review-pending recovery across a restart (QF-05-24: Evidence / Replay / Compare usable while a review is pending or failed) not driven |
| QE-T089 | Hub/series revision mismatch refused; lanes not merged | Q+B+F | NOT_RUN | unit only: `ai-native-s12-p2b-consumer.spec.ts`, `ai-native-context.spec.ts` (fault matrix row UNIT) |
| QE-T090 | Read-only report never materializes; refusal blocks no reader | D+Q+F | NOT_RUN | unit `ai-native-readers-2.spec.ts`, `ai-native-s11-k2.spec.ts` (read_report refused); on the cell the J07 `read_more` report read is itemized `DENIED TOOL_NOT_IN_TASK_SUBSET`, so no AI-path report read succeeded |
| QE-T091 | Flag-off blocks new work, keeps data; re-enable restores | D+Q+B | PASS | `J12` `a6507cdb3a78b3ff`: runtime off switch (`AI_NATIVE_RUNTIME_OFF_FILE`, `cell.sh ai-native off`, DX-344) without a control-api restart: module 404, 01 says AI Native is not available, `/research/quantbt` loads, Run Library keeps every run, no AI Native row moves while off, the run admitted before the switch COMPLETES under Research and is not resubmitted; back on: snapshot 200, row counts equal to before, 04 binds the run; unit `ai-native-s12-p10-runtime-off.spec.ts`. The env flag path still restarts control-api and aborts a run in flight (F12, Research request; the runbook drains first) (P10: was FAIL) |
| QE-T092 | Upgrade from prior state and fresh install; no protected table | I+D | PASS | `ai-native-upgrade.db.spec.ts:321` (fresh), `:353` (154 → latest), ran on the server test DB (`S12_P2_P4.md` §3); migrations `*_ai-native-*.sql` only |
| QE-T093 | Additive fields / unknown states not misread | I+D+Q | NOT_RUN | unit `__tests__/unknownEnum.test.tsx`, `ai-native-session.contract.spec.ts`; no cell producer delta |
| QE-T094 | Manual Research smoke/Delta, AI flags OFF and ON, no regression | Q+B | NOT_RUN | `J01on` and `J01off` each match their own run's tiles and report to the API, with the module 200 / 404; the two runs are not compared, and Import, Setup, Progress, Search, Freeze, Replay, Compare and Lineage were not smoke-tested OFF and ON (second recheck: was PASS) |
| QE-T095 | Execution V1/V2 untouched; no live runtime action | I | PASS | protected paths 0 changed (`S12_P2_P4.md` §3); guard over `7818d563...45b95065` 1 258 rows, 14 FAIL all read_only / protected_shared, `config.ts` additive wiring PASS (`S12_P10.md` §5) |
| QE-T096 | Full-suite failures compared baseline vs candidate, same env | I+D+O | NOT_RUN | full no-DB control-api 65 failed files on `45b95065` = 65 at the P2–P4 merge (`S12_P2_P4.md` §3), FE full 4 files outside AI Native (`realtimeProducerConsumer`, `FoldTimeline`, `LinkedWindowCalendar`, `compareDetail`; `compareDetail` passes alone 60 / 60, load-flaky); counts only, the failing file lists were not diffed against the base in the same env; run: list both and diff |

## 17.9 Evidence, operations and hand-off

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T097 | Served build and network traces prove no mocked API | B+Q | PASS | `T003` (maps QE-T097) and every browser receipt carry their network log (the two QE-T004 API-check receipts have an empty log) plus `failed_network_summary`, `console_summary` and a trace per attempt (DX-340); `J01on`; portal-web image id in the report; no `route.fulfill` / HAR / stub in `e2e/ai-native/real/` |
| QE-T098 | Lanes kept apart, never summed | I | PASS | DX-322, DX-306; receipts labelled BROWSER_DOMAIN_REAL / BROWSER_QUANTBT_REAL; matrix keeps `fixture_or_unit_refs` apart |
| QE-T099 | Tested HEAD/build and affected reruns match final candidate | I | PASS | every real spec and the BR-110 drill rerun on the cell built from `45b95065` (the final code head); the J06 spec changed after it in two spec-only commits (`d1ac46d7` combobox locators, `afcb7d88` the exact-reuse path asserted) and J06 was rerun with that spec on the same images; later commits are docs only. Lanes on the final tree in `S12_P10.md` §5 |
| QE-T100 | Every skip/todo/flaky/blocked/N/A has reason and owner | I | PASS | §Skip inventory below covers the 17 skipped tests and 1 todo of the control-api AI Native lane with reason and owner; every real-spec attempt keeps its trace under `attempts/<qualification_id>/` and a receipt lists its failed attempts (`failed_attempt_refs`; J06 lists its two failed composer attempts on `45b95065`, DX-340); earlier flaky runs (P9 J10, second-recheck J09 / BR-110) are named in `S12_P7_P8.md`; every BLOCKED row names its owner; no NOT_APPLICABLE row (P10: was NOT_RUN) |
| QE-T101 | Scope guard with policy; DX-298 and each expected FAIL reviewed | I | BLOCKED | Bobby · protected-scope review of DX-298 pending (`REAL_E2E_BASELINE_RECEIPT.md` §6); 14 FAIL reviewed by class only (`S11_CL01_BASELINE.md` §3) |
| QE-T102 | Backup/restore into a disposable DB with artifact refs | D+O | NOT_RUN | `BR110`: 73 tables, rows, 28 functions, 122 triggers dumped and restored, row-count and facts diff 0, append-only kept; artifact refs were not verified after the restore (manifests counted only, no bytes on the volume checked) and step 4.4 (API read on the restored DB) was not run (second recheck: was PASS) |
| QE-T103 | Retention dry-run, cleanup, metrics, log ACL, health proof | D+W+O | NOT_RUN | ops metrics NOT_PERMITTED for a USER in `T004r`; metrics in-process (`OPS_METRICS_BR108.md`); retention dry-run not run on the cell |
| QE-T104 | Runbook commands right cwd/deps/rights, no personal path | I+O | NOT_RUN | no runbook check recorded; `cell/README.md` assumes thanhvuong's home checkout |
| QE-T105 | Actual Draft PR number/URL, base/head, no merge | I | NOT_RUN | the Draft PR is not opened: no `gh` on the hosts; thanhvuong opens it from the compare page `dev...feat/ai-native/anx-00-01-thanhvuong`; body draft `tmp/ai-native-impl/pr/PR_BODY_S12.md` (local) |
| QE-T106 | Every 00–06 spec/action/tool mapped; core positive paths | I+B | NOT_RUN | mapping complete (236 rows); real positive PASS 38 / 236 (+19 partial) after the P9 recheck |
| QE-T107 | Upstream gaps with minimum repro and category | I | NOT_RUN | `QUANTBT_E2E_READINESS.md` Part II (81 rows, six A2 §5.1 categories) and `S12_P7_P8.md` §6 (F10, F12); the R1–R7 / F10 / F12 requests lack the full §5.2 form (head and cell, protected path, minimum hunk, receipts) (second recheck: was PASS) |
| QE-T108 | Hand-off status true; only native provider left apart | I | NOT_RUN | status written as IN_SCOPE_WORK_REMAINS (`HANDOFF_TO_BOBBY_PRE_PROVIDER.md` §0), true to this register; "only the native provider left" does not hold yet (see the totals: NOT_RUN and external blocks remain) |

## Skip inventory (QE-T100)

Control-api `test/ai-native*` on the server test DB at `45b95065`: 1 552 passed · 17 skipped · 1 todo · 0 failed (`npx vitest run test/ai-native --reporter=json`).

| Test file | Skipped / todo | Why it does not run in the lane | Owner · how to run |
|---|---|---|---|
| `ai-native-batch-faults.spec.ts` | 1 todo: UXB-T088…T092 shared part | Research scheduler admission, heavy-slot occupancy, queue position, shared capacity are a protected producer surface (BR-74, BR-12 = R4) | Bobby · protected producer; QE-T082 BLOCKED |
| `ai-native-bridge-conformance.spec.ts` | 1: provider lane | needs a registered native adapter (`AI_NATIVE_CONFORMANCE_BRIDGE=provider`) | Bobby · QE-P native provider |
| `ai-native-load.db.spec.ts` | 8: MIX / ANALYSIS / PROBE at N = 10, 20 | opt-in load envelope `AI_NATIVE_LOAD_DB_ENVELOPE=BR-111` not approved | Bobby approves the envelope (BR-111) · thanhvuong runs it; QE-T083 NOT_RUN |
| `ai-native-benchmark.spec.ts` | 1: `gen_cost_benchmark.py` idempotence | `AI_NATIVE_IMPL_DIR` defaults to `tmp/ai-native-impl`, absent on the server | thanhvuong · with `AI_NATIVE_IMPL_DIR=<repo>/upgrade/ai_native_loop/implementation` it passes (21 / 21, no file changed, P9) |
| `ai-native-memory.spec.ts`, `ai-native-provider.spec.ts`, `ai-native-s10-b1.spec.ts`, `ai-native-s11-b1.spec.ts`, `ai-native-s11-f1.spec.ts`, `ai-native-s11-k1.spec.ts` | 6: sample writers | write the committed sample files only when asked (`S7_WRITE_SAMPLES=1`, `S8_…`, `S10_B1_…`, `S11_B1_…`, `S11F1_…`, `S11K1_…`); by design not a check | thanhvuong · run when a sample must be regenerated |
| `ai-native-s11-c4.spec.ts` | 1: live comparison on a dev cell | needs `AI_NATIVE_LIVE_CELL_URL` / cookie / workspace / run id | thanhvuong · can run against the cell; NOT_RUN |

## Totals

| Group | PASS | FAIL | BLOCKED | NOT_RUN | NOT_APPLICABLE | Rows |
|---|---|---|---|---|---|---|
| 17.1 Branch, runtime, QuantBT base | 4 | 0 | 0 | 8 | 0 | 12 |
| 17.2 Data, analysis, source, preview | 4 | 0 | 3 | 5 | 0 | 12 |
| 17.3 Plan, approval, admission, batch | 2 | 0 | 0 | 10 | 0 | 12 |
| 17.4 UI/UX, chart, navigation | 0 | 0 | 2 | 10 | 0 | 12 |
| 17.5 Agent event/action | 6 | 0 | 0 | 6 | 0 | 12 |
| 17.6 RAG, context, cost | 0 | 0 | 0 | 12 | 0 | 12 |
| 17.7 Security, worker, resources | 0 | 0 | 0 | 12 | 0 | 12 |
| 17.8 Recovery, compatibility, regression | 4 | 0 | 0 | 8 | 0 | 12 |
| 17.9 Evidence, operations, hand-off | 4 | 0 | 1 | 7 | 0 | 12 |
| **Total** | **24** | **0** | **6** | **78** | **0** | **108** |

| Blocker (owner · category) | Rows |
|---|---|
| R5 · fixture / venue candles off by cell config (owner decision) and dataset bars a protected producer (Bobby) · no readable bars on the cell | QE-T014, T015, T021, T045 |
| protected hook (Bobby) · R7 BR-09/BR-18/BR-86 | QE-T044 |
| Bobby · DX-298 protected-scope review | QE-T101 |

Rows where an external block covers only part and the thanhvuong part is not run are NOT_RUN, with the block named in the evidence: QE-T005 (R5), T032 (R1), T039 (R5), T078 (CPU cgroup, platform), T082 (R4). QE-T045 moved to BLOCKED in P10: its thanhvuong half (pan / zoom / timeframe) is built and unit-tested, only the bars are missing.

No row is FAIL after P10: QE-T091 passes through the runtime off switch (DX-344). F12 (the env-flag restart aborts a run in flight) stays a Research request and a runbook rule.

A2 §16.4: the 78 NOT_RUN rows include real-browser, real-worker and real-QuantBT requirements, so this register does not support `DOMAIN_READY_PROVIDER_PENDING`. Many NOT_RUN rows are in-scope work (Reject / Undo, cold Import, Inputs tab, capsule, steer / revoke, a11y at three widths, reuse from the composer), which is the `IN_SCOPE_WORK_REMAINS` criterion. The S11 status was `MODULES_READY_WITH_EXTERNAL_BLOCKERS`; P9 set `IN_SCOPE_WORK_REMAINS`; the P9 rechecks (DX-337, DX-338) and P10 keep it.
