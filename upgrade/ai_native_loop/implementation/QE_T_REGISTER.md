# AI Native · QE-T register (A2 §17, §16.2)

```text
status:     register · 108 rows · PASS 42 · BLOCKED 13 · NOT_RUN 53 · FAIL 0 · NOT_APPLICABLE 0 · hand-off status after P9: IN_SCOPE_WORK_REMAINS (A2 §16.4)
tested:     247c5f184dbd5e317342b80bf5a13d785db44438 (images: REAL_BROWSER_E2E_REPORT.md §Images); later commits are docs + the J06 spec wait
cell:       ai-native-cell on primus-research (DX-319, DX-328), last migration 1723680000180
provider:   TEST_ADAPTER (server-side scripted adapter, DX-325); no native provider, QE-P not run
authority:  A2 §17 (QE-T001…T108), §16.2 (receipt, status words), §16.3, §16.4, §15.1, §15.3; DX-322 (lane accounting)
date:       2026-10-29
```

One row per A2 §17 test id. Lane letters are A2's: `I` inventory/contract, `D` real domain/DB, `W` real worker, `B` real browser, `Q` real QuantBT, `A` scripted model through the real gateway, `F` fault/negative, `O` operations. A row is PASS only when every lane it names has evidence of that kind. B / Q / W / A need a receipt of the real cell, cited as `test_id` + sha256-16 from `REAL_BROWSER_E2E_REPORT.md`. I / D / F / O may rest on a named unit, DB or contract test (`file:line`, paths under `apps/control-api/test/` unless given) or the BR-110 scripted drill. Fixture and unit evidence never stands in for a real lane (DX-322). When only part of a row is proven, the row is BLOCKED (owner · category) or NOT_RUN, and the evidence cell says what is proven. No row is NOT_APPLICABLE: modes 4 / 5 and walk-forward are outside the AI Native contract (fixed profile p17), but no §17 row asks only for them. Receipts live owner-only in the cell home (`receipts/247c5f184dbd/<test_id>.json`), never in Git.

Receipt short names used below: `T003` = `QE-T003-admin-shell` `b1292de695768a36` · `T004r` = `QE-T004-researcher-negatives` `d351c6f97ca29dc1` · `T004o` = `QE-T004-outsider-session` `878fef2fe012792f` · `J01on` = `QE-J01-manual-delta-ai-native-ON` `7f29fadc116ca9d2` · `J01off` = `QE-J01-manual-delta-ai-native-OFF` `b8d34ecf22c99b42` · `J02` `a0c52935447896ee` · `J03` `b68192743084cd63` · `J04` `024199084558ab90` · `J05` `e33fe8ff2c9cd4df` · `J06` `8c7833292530382d` · `J07` `550a38072bf4e87f` · `J08` `aa924cf0d4564133` · `J09` `ff2420631625deaf` · `J10` `f26a8f3c83d37094` · `J11` `a290caebb6aecc19` · `J12` `a7b4ccb313813922` · `BR110` = `BR-110-drill` `e3ae1c5a0ac06950` (all PASS, commit `247c5f184dbd`).

## 17.1 Branch, runtime and QuantBT base

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T001 | Full HEAD, build and policy pinned to the running tree | I | PASS | cell built by `cell.sh export <sha>` (`.cell-commit`); receipts bind `tested_head_sha` + image ids (`e2e/ai-native/real/cell.ts` writeReceipt); `J01on` `7f29fadc116ca9d2` maps QE-T001 |
| QE-T002 | Producer code, registration and contracts inventoried from source | I | PASS | `QUANTBT_E2E_READINESS.md` Part I (14 groups, file:line); producer byte-identical to base (B1); `J01on` `7f29fadc116ca9d2` maps QE-T002 |
| QE-T003 | Effective core flags with reasons per actor | I+D+B | PASS | `T003` `b1292de695768a36`; `T004r` `d351c6f97ca29dc1` (ACTOR scope, ops NOT_PERMITTED); J12 flag-off reason; effective set `cell/cell.sh:76-117` + `adapter test` |
| QE-T004 | ADMIN, researcher and outsider auth, CSRF, workspace | D+B+F | PASS | `T004r` `d351c6f97ca29dc1`; `T004o` `878fef2fe012792f` (outsider 404); `J09` `ff2420631625deaf`; writes carry `x-portal-csrf` + Origin |
| QE-T005 | Real dataset bars: snapshot, timeframe, gaps, bounded read | D+Q+B | BLOCKED | protected producer (Bobby) · R5 BR-17/BR-39: no readable bars on the cell (J02 CANDLE `422 MARKET_BINDING_NOT_RESOLVABLE`) |
| QE-T006 | Engine, release, recipe, schema at runtime match the binding | I+Q | NOT_RUN | profile read back in J01 (`p04.fixed-qualification.v1`) and J04 (p17); engine release + recipe digest at runtime in no receipt (`engine_release_ref` not written); run: record them from requested spec / Hub core digests |
| QE-T007 | Manual Delta baseline output → storage/API → UI, kernel untouched | Q+B | PASS | `J01on` `7f29fadc116ca9d2`, `J01off` `b8d34ecf22c99b42` (Hub 8 tiles, report 6 values = API); protected paths 0 changed (`S12_P2_P4.md` §3) |
| QE-T008 | Imported source native parse, gates, register DRAFT first | Q+B | PASS | `J03` `b68192743084cd63`: gate 4 FAIL (5–7 SKIPPED), fix → PASS receipt, Register DRAFT, no evidence asked |
| QE-T009 | AI Native fixed probe through the manual path, no model | D+Q+B | PASS | `J04` `024199084558ab90`, `rrun_ff6c9fe00624b5b7e2a2614bae92a309` |
| QE-T010 | Worker takes job with right recipe/source/data; terminal status | Q+W | PASS | `J01on` `7f29fadc116ca9d2`, `J04` `024199084558ab90` (binding = J03 version, COMPLETED, evidence PARTIAL) |
| QE-T011 | Available evidence opens; request/spec/source refs match | Q+B | PASS | `J04` `024199084558ab90` (C06 cells, 6 Hub tiles = `GET /evidence`); `J07` `550a38072bf4e87f` (requested spec) |
| QE-T012 | Admitted search opens Split/Search/Freeze; mode claims true | Q+B | NOT_RUN | mode claims PASS in `J07` `550a38072bf4e87f`; agent search read `FAILED READ_UNAVAILABLE` on the 1-trial p17 runs; Research Split/Search/Freeze screens not opened; run: open them from a J07 run |

## 17.2 Data, analysis, source and preview

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T013 | Formula analysis without alpha or market data, real artifact | D+W+B | PASS | `J02` `a0c52935447896ee`: 202 QUEUED → SUCCEEDED on the python worker, TABLE artifact READY · sha256 |
| QE-T014 | Candle analysis on a real snapshot and real worker | D+W+B | BLOCKED | protected producer (Bobby) · R5 BR-17/BR-39: FIXTURE / VENUE `422 MARKET_BINDING_NOT_RESOLVABLE` (J02 CANDLE half) |
| QE-T015 | Episodes/counterexamples: selection, overlap, censoring, paging | D+W+B | BLOCKED | protected producer (Bobby) · R5: needs an episode analysis on bars; J02 shows Find counterexamples disabled with its typed reason |
| QE-T016 | Analysis → draft keeps origin, provenance and ACL | D+B | PASS | `J02` `a0c52935447896ee`: origin ANALYSIS, scaffold cites the analysis, reload keeps bytes; others `404 DRAFT_NOT_READABLE` |
| QE-T017 | Cold Import source with no prior session, valid user only | D+B | NOT_RUN | J03 used Start from template (QF-02-19); cold Import (QF-02-20) not driven on the cell; run: J03 variant through Import source |
| QE-T018 | Version label parsed from the right revision | D+B | PASS | `J03` `b68192743084cd63` (Register under the declared version, reload, semver 409); `ai-native-s11-b1.spec.ts:297`, `:366` (parse state, no fake metadata) |
| QE-T019 | Fixed/default/suggested/user pins distinct; none sent empty | D+Q+B | NOT_RUN | `J04` `024199084558ab90` proves range pins asked and started empty; 03 Inputs provenance (QF-03-11) not driven |
| QE-T020 | Proposal Apply atomic (CAS); Reject no mutation; Undo revision | D+B+F | NOT_RUN | Apply PASS in `J05` `e33fe8ff2c9cd4df`; Reject (QF-02-02) and Undo (QF-02-04) not driven; stale Apply unit `ai-native-s12-p3.db.spec.ts` |
| QE-T021 | Preview same loader; overlap bars stable across pan/warmup | W+Q+B | BLOCKED | protected producer (Bobby) · R5: preview needs a market pin with readable bars |
| QE-T022 | Validation FAIL/EXPIRED re-read after reload; no old receipt | D+Q+B | NOT_RUN | J03: FAIL then new revision PASS with its own receipt; FAIL/EXPIRED after reload (QF-03-02) not driven; unit `ai-native-s11-b1.spec.ts:413` |
| QE-T023 | Duplicate source, semver, stale TTL refused; no twin version | Q+B+F | PASS | `J03` `b68192743084cd63` (replay same version; `409 RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT`); `ai-native-authoring.spec.ts:618`, `:718` (expired check refused) |
| QE-T024 | Registered source immutable; child inherits no metrics | D+Q+B | PASS | `J08` `aa924cf0d4564133` (child REGISTERED_VERSION, no run/evidence, Check PASS, new version, parent unchanged); `J04` 06 child |

## 17.3 Plan, approval, admission and batch

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T025 | Human-only plan inputs reach READY without model | D+B | PASS | `J04` `024199084558ab90`: inputs typed by hand → `READY_TO_APPROVE` |
| QE-T026 | Plan shows runtime, data, cost, pins before approval | D+B | PASS | `J04` `024199084558ab90` (data, bounds, seed, pins asked); `J06` `8c7833292530382d` (budget new_runs 4 · reused 0; `409 DISPATCH_PACING_ACTIVE` keeps the plan) |
| QE-T027 | Source/window/cost change stales grant; colour does not | D+B+F | NOT_RUN | browser shows only approval expiry (J06) and `409 PLAN_DIGEST_MISMATCH` (J09); edit after approval not driven; unit `ai-native-experiments.spec.ts` PLAN_HEAD_CONFLICT |
| QE-T028 | Question answer and suggestion click grant no dispatch | A+D+B | NOT_RUN | question half PASS in `J05` `e33fe8ff2c9cd4df` (no approval POST); suggestion click (QF-SH-15) only `ai-native-s12-p3-groups.spec.ts:299` |
| QE-T029 | Intent 202 apart from canonical run; one state projection | D+Q+B | PASS | `J04` `024199084558ab90`: approve 202, one run admitted, reload keeps it, RUNNING → PENDING_RUN_EVIDENCE → COMPLETED |
| QE-T030 | Same key one effect; other payload conflicts | D+Q+F | PASS | one run per key: `J10` `f26a8f3c83d37094` (restart at approve), `J06` `8c7833292530382d`; `ai-native-experiments-faults.spec.ts:301` (F2 other body → 409, zero runs) |
| QE-T031 | Double click, two tabs, concurrent dispatch: one run | D+Q+B+F | PASS | `J06` `8c7833292530382d` (double click = one node), `J10` `f26a8f3c83d37094`; `ai-native-experiments-faults.spec.ts:325` (F3); `ai-native-s12-p2a-runner.spec.ts:296` |
| QE-T032 | Timeout after send → UNKNOWN → reconcile, no blind retry | D+Q+F | BLOCKED | protected producer (Bobby) · R1 BR-14/BR-63: no lookup by command identity after the preflight TTL; consumer answers UNKNOWN (`ai-native-dispatch.spec.ts` timeout → OUTCOME_UNKNOWN) |
| QE-T033 | Exact reuse with full binding; near match needs review | D+Q+B | BLOCKED | Research owner · F10 p17 flat equity (Hub PARTIAL → `REUSE_RUN_NOT_COMPLETED`); near match `REUSE_NOT_EXACT` PASS in `J06` `8c7833292530382d` |
| QE-T034 | Batch counts reused/admitted/not started from server | D+Q+B | PASS | `J06` `8c7833292530382d`: new 4 · reused 0, admitted 0 → 4, backend planned 4 · admitted 4, rev 2 for the node not started |
| QE-T035 | Expiry/steer/revoke touch remaining work only | D+Q+B+F | NOT_RUN | expiry PASS in `J06` `8c7833292530382d` (admitted node kept); steer (QF-04-10) and revoke (QF-04-12) not driven on the cell; unit `ai-native-s12-p3-groups.spec.ts:561` |
| QE-T036 | Background continuation after tab close/runner restart | D+Q+B+F | NOT_RUN | durable runner unit `ai-native-s12-p2a-runner.spec.ts`; J06 drives per click; tab close with BACKEND_RUNNER (QF-04-13/14) not driven |

## 17.4 UI/UX, chart and navigation

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T037 | 00 cold/resume/attention counts; Discuss a run with ACL | D+B | NOT_RUN | Discuss a run PASS in `J08` `aa924cf0d4564133`; server counts on 00 (QF-00-07) not asserted; walk-through #24 "needs action 0" |
| QE-T038 | 01 chat, brief, pin, Ask/Build; composer draft kept | D+A+B | NOT_RUN | cold Send in `J02` `a0c52935447896ee`; brief (QF-01-06) and composer draft (QF-SH-19) not driven; walk-through #22 |
| QE-T039 | 02 study/plots/analysis/import/selection tools with saved state | D+W+B | BLOCKED | protected producer (Bobby) · R5: plots and selection need bars; analysis + save PASS in `J02`, `J03`; Import (QF-02-20) NOT_RUN |
| QE-T040 | 03 Check/Inputs/Problems/Register next step and receipt | Q+B | NOT_RUN | Check + Register in `J03` `b68192743084cd63`, Problems › Proposed fix in `J05` `e33fe8ff2c9cd4df`; Inputs tab not driven |
| QE-T041 | 04 plan/batch/node/remaining work with budget and reasons | D+Q+B | PASS | `J04` `024199084558ab90`, `J06` `8c7833292530382d` (counts, EXPIRED, Review remaining work, disabled "probe allowance used…"); Pause dispatch hidden after full admission (recorded) |
| QE-T042 | 05 real data, series, units, absence; Compare not faked | Q+B | NOT_RUN | C06 cells and typed absences in `J04`; Compare hand-off in `J07` `550a38072bf4e87f`; sampled series on 05 not asserted |
| QE-T043 | 06 branch/decision/capsule/source-only; child cursor apart | D+B | NOT_RUN | Branch in `J11` `a290caebb6aecc19`, Accept decision in `J08`; capsule (QF-06-12) and never-run source child (QF-06-03) not driven |
| QE-T044 | Open from Run Library/Hub/Compare/Lineage, Back keeps context | D+Q+B | BLOCKED | protected hook (Bobby) · R7 BR-09/BR-18/BR-86 entry hooks; direct `/enter?…from=evidence_hub` + Back PASS in `J08` `aa924cf0d4564133` |
| QE-T045 | Pan/zoom/TF/layers/inspector keep time, unit, source | W+Q+B | BLOCKED | protected producer (Bobby) · R5: chart needs readable bars |
| QE-T046 | 1280/1440/1680 actions, composer, close, retry reachable | B | NOT_RUN | real walk-through only 1440×900 and 390×844 (persona, no receipt); 3-width checks are UI_FIXTURE (`e2e/ai-native/a11y.spec.ts`) |
| QE-T047 | Keyboard, focus, dialogs, labels, live region, contrast | B | NOT_RUN | fixture lane only (`e2e/ai-native/a11y.spec.ts`); axe-core absent on the server; walk-through #21 |
| QE-T048 | Every required action has a positive browser test | I+B | NOT_RUN | 54 / 236 matrix rows at real PASS (+3 partial) (`FEATURE_ACTION_TEST_MATRIX.json`) |

## 17.5 Agent event/action integration

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T049 | Test adapter on the provider boundary, domain tools unchanged | A+D | PASS | `J05` `e33fe8ff2c9cd4df` (TEST_ADAPTER through the cell gateway); `ai-native-s12-p3-adapter.spec.ts:310` (no store/service import) |
| QE-T050 | Text chunks → completed/failed persisted; refresh no new turn | A+D+B | PASS | `J02` `a0c52935447896ee`; `J10` `f26a8f3c83d37094` (reconnect "nothing is replayed", second tab live, `once_then_fail` typed + Retry) |
| QE-T051 | Lineage/run/Search/Freeze tools read via gateway ACL | A+Q+B | NOT_RUN | lineage, freeze, requested spec REAL in `J05` `e33fe8ff2c9cd4df`; search read `FAILED READ_UNAVAILABLE` in `J07` |
| QE-T052 | research.diagnose from a real task; guidance matches schema | A+D | NOT_RUN | unit only: `ai-native-s12-p2b-packs.spec.ts:161`, `ai-native-s11-k1.spec.ts` (QE-T052 flow); diagnose not scripted on the cell (QF-GW-19) |
| QE-T053 | Question → reply → same task; no compute approval | A+D+B | PASS | `J05` `e33fe8ff2c9cd4df`; `J10` `f26a8f3c83d37094` (restart: same card, CONTEXT_ONLY, nothing started) |
| QE-T054 | Expired/cancelled/late reply refused; reply control gone | A+D+B+F | PASS | `J09` `ff2420631625deaf` (late `404 AI_NATIVE_INTERACTION_NOT_FOUND`, card gone); `ai-native-s12-p3-groups.spec.ts:246`; `ai-native-s12-p2a-controls.spec.ts:340`, `:383` |
| QE-T055 | Agent proposal → Apply/Reject/native Check as manual | A+D+Q+B | NOT_RUN | Apply PASS in `J05` `e33fe8ff2c9cd4df`; Reject and native Check after the agent's Apply not driven |
| QE-T056 | Agent experiment waits for approval, then the approved run | A+D+Q+B | PASS | `J05` `e33fe8ff2c9cd4df`: DRAFT plan, agent approve DENIED, person approves → one run on the registered version |
| QE-T057 | Bad/unknown/injection/oversize tool calls stopped at gateway | A+D+F | NOT_RUN | unit only: `ai-native-s12-p3-groups.spec.ts` err_* (14); the cell ran `err_repeated_ids` (J05) and a subset denial (J07), none of the four asked |
| QE-T058 | Retry after receipt repeats no side effect | A+D+Q+F | PASS | `J10` `f26a8f3c83d37094` (proposals 1 before/after; one run after restart); `J05` (err_repeated_ids); `ai-native-s12-p3.db.spec.ts:79` |
| QE-T059 | Provider-test unavailable / review error recover, no rerun | A+D+B+F | BLOCKED | cell · no select hook for `review_model_error` (browser review failure → retry, J11); provider unavailable + Retry PASS in `J10`; unit `ai-native-s12-p3-groups.spec.ts:581` |
| QE-T060 | Provider kit smoke/config/fixtures; native checks NOT_RUN | I+A+D | PASS | `ai-native-s12-p3-kit.spec.ts:62`, `:139`; cell switch `cell.sh adapter test`, used by `J05` `e33fe8ff2c9cd4df`; native auth/model NOT_RUN (QE-P) |

## 17.6 RAG, context and cost

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T061 | Field manifest vs actual contracts and data groups | I+D+Q | NOT_RUN | `quantbt_rag_field_manifest.json`, `RAG_COVERAGE_REPORT.md` are catalog counts (runtime NOT_RUN); no cell comparison |
| QE-T062 | Retrieval right run/source/lane/revision/units; full paging | D+Q | NOT_RUN | typed outcomes per read in `J07` `550a38072bf4e87f` (`read_more` page by page); correctness vs expected values not asserted |
| QE-T063 | Failed runs, contrary evidence, prior decisions retrieved | D+Q | NOT_RUN | J11 pins a FAILED run and keeps it in the checkpoint; retrieval of it not asserted; unit `ai-native-s11-k1.spec.ts` diagnose |
| QE-T064 | Comparability splits intended diff from confounders | D+Q | NOT_RUN | unit `ai-native-s11-f1.spec.ts` only; QF-05-11 not driven |
| QE-T065 | Instruction/skill pack version, digest, runtime mapping | I+D | PASS | `ai-native-s12-p2b-packs.spec.ts:57`, `:89`; `packages/contracts/ai-native/evals/packs-manifest.v1.json` |
| QE-T066 | Imported vs built-in never use the wrong runtime pack | I+D+Q | NOT_RUN | unit `ai-native-s12-p2b-packs.spec.ts:122`; pack selection on a cell run not asserted |
| QE-T067 | Causal cutoff refuses future via data, notes, attachments, summary | D+F | PASS | `ai-native-s11-b4.spec.ts:307`, `:337` (bars); `ai-native-s11-e1.spec.ts:257` (notes, attachments), `:170`; `ai-native-s11-k1.spec.ts:538` (text without data time) |
| QE-T068 | Retrospective/branch/capsule/compaction keep exposure | D+B+F | NOT_RUN | RETROSPECTIVE in `J09`, compaction 8 → 44 and branch 50 rows in `J11` `a290caebb6aecc19`; capsule not driven |
| QE-T069 | Long multi-checkpoint context keeps deps and budget ledger | A+D | NOT_RUN | `J11` wrote one checkpoint (9 turns); multi-checkpoint test not built (DX-317) |
| QE-T070 | Caches recheck ACL/revision/retention; no cross-user leak | D+Q+F | NOT_RUN | unit `ai-native-s11-e1.spec.ts:119`, `:130`, `:138`; no cache assertion on the cell |
| QE-T071 | Stable prefix, serialization, invalidation; usage dedupe/UNKNOWN | I+D+A | PASS | `ai-native-s11-c1.spec.ts:544`, `ai-native-gateway.spec.ts:631`, `ai-native-context.spec.ts:335`; usage on the cell `J11` `a290caebb6aecc19` (FINAL once, UNKNOWN null) |
| QE-T072 | Quality/cost harness runs; scripted vs native apart | I+D+A | NOT_RUN | in-process only: `ai-native-benchmark.spec.ts`, `ai-native-rag-eval.spec.ts`, `COST_AND_RAG_BENCHMARK.md`; not run against the cell gateway |

## 17.7 Security, worker and resources

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T073 | Revoke enforced on every path incl. retry, SSE, artifacts | D+B+F | NOT_RUN | SSE end, late reply, next message in `J09` `ff2420631625deaf`; `T004o` `878fef2fe012792f`; legacy / artifact paths untested |
| QE-T074 | Researcher sees nothing outside scope | D+B+F | PASS | `T004r` `d351c6f97ca29dc1` (maps QE-T074); `J09` `ff2420631625deaf` (404 with no id or count, usage ACTOR) |
| QE-T075 | Capsule import trust, redaction, ownership | D+B+F | NOT_RUN | unit `ai-native-s11-k3.spec.ts`; QF-06-12 not driven on the cell |
| QE-T076 | Provider OFF no egress; TEST_ADAPTER never widens policy | A+D+F | PASS | `ai-native-s12-p3-kit.spec.ts:109`, `:118`; `ai-native-s12-p3-adapter.spec.ts:60`; cell TEST_ADAPTER with empty egress (`J05` `e33fe8ff2c9cd4df`) |
| QE-T077 | Negative sandbox on the target OS | W+F | NOT_RUN | no negative sandbox test on the cell; analysis runs in control-api (LOCAL_RUNNER); AppArmor absent (rootless), isolation NOT_PROVEN (`cell/README.md`) |
| QE-T078 | CPU/RAM/wall/PID/fd/disk/output limits enforced | W+O | BLOCKED | platform · rootless Docker delegates only memory + pids cgroups (CPU NOT_ENFORCED, DX-328) |
| QE-T079 | Worker image mismatch rejected; output digests match | W+D+F | NOT_RUN | unit `ai-native-s11-k4.spec.ts:182`; J02 card shows code digest + artifact sha256; mismatch not injected on the cell |
| QE-T080 | Artifact finalize/crash/cleanup keeps outputs and perms | W+D+F | NOT_RUN | F6 volume owner fixed (DX-331); crash at finalize not injected; unit `ai-native-analysis.spec.ts` |
| QE-T081 | Durable cancel on right attempt; stale workers fenced | W+D+F | NOT_RUN | unit `ai-native-analysis.spec.ts` (fenced, terminal-once); analysis cancel (QF-02-14) not driven |
| QE-T082 | Manual and AI share one capacity | Q+D+O | BLOCKED | protected producer (Bobby) · R4 BR-12/BR-74: no shared occupancy read / capacity hook |
| QE-T083 | Load within an approved envelope, fairness measured | Q+W+O | NOT_RUN | load lane not run (`S12_P7_P8.md` §4); only J06, J11, F5 volume evidence |
| QE-T084 | No secret in logs, traces or shared artifacts | I+D+B+F | NOT_RUN | unit `ai-native-s11-k2-devcell.spec.ts` ("no token is printed"); receipts mode 600; no scan of cell logs / traces |

## 17.8 Recovery, compatibility and regression

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T085 | SSE drop/reconnect/out-of-order: no loss or duplicates | D+B+F | PASS | `J10` `f26a8f3c83d37094` (offline + restart, cursor resume, second tab); `apps/portal/frontend/src/features/ai-native/__tests__/eventStream.test.tsx:72`, `:81` |
| QE-T086 | Late response after alpha/user switch mixes nothing | A+D+B+F | NOT_RUN | user revoke ends the stream in `J09`; alpha switch (QF-SH-24) not driven; unit `ai-native-s11-c1.spec.ts`, `ai-native-s11-c2.spec.ts` |
| QE-T087 | API/worker restart in queued/running/WAITING_USER restores | D+W+B+F | NOT_RUN | WAITING_USER + after-approve restart in `J10`; running run lost then failed by Research (F12, `J12`); queued and worker-side restart not driven |
| QE-T088 | Run done / evidence pending / review pending recover | D+Q+B | NOT_RUN | run and evidence stages apart in `J04`; review-pending recovery (QF-05-24) not driven; review retry BLOCKED (no select hook) |
| QE-T089 | Hub/series revision mismatch refused; lanes not merged | Q+B+F | NOT_RUN | unit only: `ai-native-s12-p2b-consumer.spec.ts`, `ai-native-context.spec.ts` (fault matrix row UNIT) |
| QE-T090 | Read-only report never materializes; refusal blocks no reader | D+Q+F | NOT_RUN | unit `ai-native-readers-2.spec.ts`, `ai-native-s11-k2.spec.ts` (read_report refused); report read outcome on the cell not itemized |
| QE-T091 | Flag-off blocks new work, keeps data; re-enable restores | D+Q+B | PASS | `J12` `a7b4ccb313813922`; `J01off` `b8d34ecf22c99b42` |
| QE-T092 | Upgrade from prior state and fresh install; no protected table | I+D | PASS | `ai-native-upgrade.db.spec.ts:321` (fresh), `:353` (154 → latest), ran on the server test DB (`S12_P2_P4.md` §3); migrations `*_ai-native-*.sql` only |
| QE-T093 | Additive fields / unknown states not misread | I+D+Q | NOT_RUN | unit `__tests__/unknownEnum.test.tsx`, `ai-native-session.contract.spec.ts`; no cell producer delta |
| QE-T094 | Manual Research smoke/Delta, AI flags OFF and ON, no regression | Q+B | PASS | `J01on` `7f29fadc116ca9d2` = `J01off` `b8d34ecf22c99b42` (same tiles and values; module 200 / 404) |
| QE-T095 | Execution V1/V2 untouched; no live runtime action | I | PASS | protected paths 0 changed (`S12_P2_P4.md` §3); guard 1 247 rows, 14 FAIL all read_only / protected_shared (`S12_P7_P8.md` §2) |
| QE-T096 | Full-suite failures compared baseline vs candidate, same env | I+D+O | NOT_RUN | compared at the P2–P4 merge (`S12_P2_P4.md` §3: 65 = 65 files); not repeated on 247c5f18 / final HEAD (P9) |

## 17.9 Evidence, operations and hand-off

| QE-T | Title | Lane | Status | Evidence |
|---|---|---|---|---|
| QE-T097 | Served build and network traces prove no mocked API | B+Q | PASS | `T003` `b1292de695768a36` (maps QE-T097); every receipt carries its network log; `J01on` `7f29fadc116ca9d2`; portal-web image id in the report; no `route.fulfill` / HAR |
| QE-T098 | Lanes kept apart, never summed | I | PASS | DX-322, DX-306; receipts labelled BROWSER_DOMAIN_REAL / BROWSER_QUANTBT_REAL; matrix keeps `fixture_or_unit_refs` apart |
| QE-T099 | Tested HEAD/build and affected reruns match final candidate | I | NOT_RUN | tested 247c5f18; later commits (docs, J06 spec) not rerun; P9 |
| QE-T100 | Every skip/todo/flaky/blocked/N/A has reason and owner | I | NOT_RUN | 17 skipped + 1 todo (control-api) not inventoried with owners; P9 |
| QE-T101 | Scope guard with policy; DX-298 and each expected FAIL reviewed | I | BLOCKED | Bobby · protected-scope review of DX-298 pending (`REAL_E2E_BASELINE_RECEIPT.md` §6); 14 FAIL reviewed by class only (`S11_CL01_BASELINE.md` §3) |
| QE-T102 | Backup/restore into a disposable DB with artifact refs | D+O | PASS | `BR110` `e3ae1c5a0ac06950`: 73 tables, 6 552 rows, facts diff 0, append-only kept, 3 inline manifests; step 4.4 API read not run |
| QE-T103 | Retention dry-run, cleanup, metrics, log ACL, health proof | D+W+O | NOT_RUN | ops metrics NOT_PERMITTED for a USER in `T004r`; metrics in-process (`OPS_METRICS_BR108.md`); retention dry-run not run on the cell |
| QE-T104 | Runbook commands right cwd/deps/rights, no personal path | I+O | NOT_RUN | no runbook check recorded; `cell/README.md` assumes thanhvuong's home checkout |
| QE-T105 | Actual Draft PR number/URL, base/head, no merge | I | NOT_RUN | PR not opened (no `gh`); Vuong opens it from the compare page |
| QE-T106 | Every 00–06 spec/action/tool mapped; core positive paths | I+B | NOT_RUN | mapping complete (236 rows); real positive PASS 57 / 236 |
| QE-T107 | Upstream gaps with minimum repro and category | I | PASS | `QUANTBT_E2E_READINESS.md` Part II (81 rows, six A2 §5.1 categories, R1–R7 in §5.2 form); `S12_P7_P8.md` §6 (F10, F12) |
| QE-T108 | Hand-off status true; only native provider left apart | I | NOT_RUN | status written as IN_SCOPE_WORK_REMAINS (`HANDOFF_TO_BOBBY_PRE_PROVIDER.md` §0), true to this register; "only the native provider left" does not hold yet (53 NOT_RUN, external blocks) |

## Totals

| Group | PASS | FAIL | BLOCKED | NOT_RUN | NOT_APPLICABLE | Rows |
|---|---|---|---|---|---|---|
| 17.1 Branch, runtime, QuantBT base | 9 | 0 | 1 | 2 | 0 | 12 |
| 17.2 Data, analysis, source, preview | 5 | 0 | 3 | 4 | 0 | 12 |
| 17.3 Plan, approval, admission, batch | 6 | 0 | 2 | 4 | 0 | 12 |
| 17.4 UI/UX, chart, navigation | 1 | 0 | 3 | 8 | 0 | 12 |
| 17.5 Agent event/action | 7 | 0 | 1 | 4 | 0 | 12 |
| 17.6 RAG, context, cost | 3 | 0 | 0 | 9 | 0 | 12 |
| 17.7 Security, worker, resources | 2 | 0 | 2 | 8 | 0 | 12 |
| 17.8 Recovery, compatibility, regression | 5 | 0 | 0 | 7 | 0 | 12 |
| 17.9 Evidence, operations, hand-off | 4 | 0 | 1 | 7 | 0 | 12 |
| **Total** | **42** | **0** | **13** | **53** | **0** | **108** |

| Blocker (owner · category) | Rows |
|---|---|
| protected producer (Bobby) · R5 BR-17/BR-39 no readable bars on the cell | QE-T005, T014, T015, T021, T039, T045 |
| protected producer (Bobby) · R1 BR-14/BR-63 reconcile lookup | QE-T032 |
| protected producer (Bobby) · R4 BR-12/BR-74 shared capacity | QE-T082 |
| protected hook (Bobby) · R7 BR-09/BR-18/BR-86 | QE-T044 |
| Bobby · DX-298 protected-scope review | QE-T101 |
| Research owner · F10 p17 flat equity | QE-T033 |
| cell · no select hook for review_model_error | QE-T059 |
| platform · rootless cgroups (CPU not delegated) | QE-T078 |

A2 §16.4: the 53 NOT_RUN rows include real-browser, real-worker and real-QuantBT requirements, so this register does not support `DOMAIN_READY_PROVIDER_PENDING`. Many NOT_RUN rows are in-scope work (Reject / Undo, cold Import, Inputs tab, capsule, steer / revoke, a11y at three widths, P9 reruns), which is the `IN_SCOPE_WORK_REMAINS` criterion. The last reported status is `MODULES_READY_WITH_EXTERNAL_BLOCKERS`; P9 sets the final status.
