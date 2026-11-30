# A4-C as-built · QA-05 (QF-03-16 sizing) and QA-06 (decision lineage)

> Lead note (A4 wave 1, DX-481): this packet's files were integrated by the lead and replayed on the server checkout through the hooks as commit `80bdc732` on `feat/ai-native/anx-00-01-thanhvuong`; the packet-worktree shas named below are the agent's local history, not on the branch. The integrated lane results and the W1 register updates are in DX-481; QA-02 / QA-03 follow-ups in DX-482 and `VISUAL_BASELINES_A4.md`.

Worktree `SP/a4w/C`, branch `a4-C`, base `404d5f0c`, four commits (not pushed):
- `d7a918ac` feat(ai-native): the compiler refuses a FIXED pin at another value
- `4ea3c791` feat(ai-native): the 03 matched plan aligns pins and says why an axis stays
- `09ced0fb` test(ai-native): the real spec QE-A4C-sizing-consistency
- `daa8dbbb` docs(ai-native-loop): DECISION_LINEAGE_A4

Every commit went through the hooks (no `--no-verify`). The file list is in `SP/a4/C_FILES.txt`. Logs are in `SP/a4/C_logs/`.

## 1. QA-05 · the sizing chain (QF-03-16)

The requirement, quoted:
- Hi-fi 03 `recover` (`hifi/docs/screens/03_refine_candidate.md:215`; html `AI Native 03 Refine Candidate.dc.html:1194-1199`) says `differs` `data snapshot ds_2024q3 vs ds_2024q4 · sizing notional 1.0 vs 1.5`, with the title "published difference list · sizing = run binding scale, not the alpha parameter notional 1000". It also says `confounded by` `sizing changed with the source`, and `Align and re-check` "experiments.prepare · matched plan: baseline and candidate on ds_2024q4 with sizing 1.0 · existing runs never re-pinned · compute approved on 04".
- Matrix row QF-03-16 "Align and re-check (matched plan)", spec locator `03/§5 Align and re-check/UXB-T036,03-A19,HF-V11-08`.
- `ACTION_TRACEABILITY.md` 03-recover·8: "`experiments.prepare` (matched plan) · ctx: difference list + chosen alignment · confirm: approval on 04".
- VD-V41-03-4 (`hifi/docs/03_BACKEND_DEPENDENCIES.md:522`): the value pair `1.0 vs 1.5` was accepted.

| Layer | Field | Unit | Source of truth |
|---|---|---|---|
| Template (01 / 02 default `TEMPLATE_ID` = `sma-regime-example@1.1.0`) | `parameter_space.weight = {kind: fixed, value: 1}`; `signal_notional = ±weight` | weight (dimensionless) | `packages/contracts/ai-native/templates/sma_regime_weight.py` |
| Runtime pack, AUTHORING on the imported route | `runtime:imported_signal_notional_v1:1.2.0`: "weight × alloc_per_trade (2 000 USD) … A weight of 1 is 2 000 USD"; margin refusal at ≥ 60 000 USD | USD per unit of weight | `apps/control-api/src/ai-native/context/packs/skills.ts` (A3-C F10 probe) |
| 04 plan inputs | FIXED `weight` drawn read-only and sent as `pins.weight = 1` | weight | `state/verifyInputs.ts` `fixedPinNames`, `planInputsOf`, `probeSpecOfInputs` |
| Plan payload (`GET plans/{id}`) | `requested_spec.parameter_space_overrides` row `{name: weight, kind: pin, value: 1}`; `route_params: {}` | weight | `experiments/compiler.ts` `buildRequestedSpec` |
| Run admission | A FIXED override must equal the declared value, otherwise `ALPHA_PARAMETER_OUTSIDE_DECLARATION`; `imported_parameters.weight` | weight | `research/run-admission.service.ts` `importedUnsupportedReason` |
| p17 child | `context.parameters.weight`; `signal_notional_endpoint(initial_capital=20_000, leverage=3, alloc_per_trade=2_000, fee_rate=0.0005)` | USD notional = weight × 2 000 | `portal_api/workers/research_child.py` `_run_p17_imported_signal_notional` |
| Run evidence | Hub `core.execution_refusals`; `GET quantbt/runs/{id}/windows/observations` `accepted_position`, `candle.close`, `signal_target` | units × USD per unit | Research Hub and window-execution reads |

Result of the trace:
- The pack, the template and the 04 payload already agreed (A3-C). No instruction teaches the old meaning. The retired packs 1.0.0 and 1.1.0 say "the engine sizes, fills and accounts for the notional", but they are never selected and their digests are pinned. No UI text names a currency for sizing.
- **A3-I's recorded discrepancy does not survive the trace.** It said "`sizing` is not alignable because route params are not a probe input" (DX-465). On p17, `route_params` is `{}` on every probe, and the per-trade allocation is fixed by the profile, not by the request. So the hi-fi's "run binding scale" is not an axis that can differ between two p17 runs. Sizing differs only through the source's parameters, which the requested spec carries as pin rows. Pins are a probe input.
  - Alignable through the probe input: a sizing parameter the source declares as a range. The new `pins` group takes the baseline's pin row.
  - Not alignable: a FIXED sizing parameter, which is what the template has. It changes only with the source bytes. The card lists it with that reason when the contract of these bytes is read, and the compiler refuses it otherwise.
  - The route, the account and the allocation stay different, with "set by the route or the engine". The engine release axes get their own reason.
- **Two layers disagreed, and both are fixed:**
  1. The 03 card gave one reason for every non-alignable axis ("not a probe input · set by the route or the engine"), including pin rows, which are probe inputs. Fixed in `state/matchedPlan.ts` and `screens/MatchedPlanCard.tsx`.
  2. The compiler compiled a FIXED pin at another value READY_TO_APPROVE, while run admission refuses it. A plan could be approved and then refused at run time. Fixed in `experiments/compiler.ts`, with the admission's exact code and path. This is not an engine or accounting change: the run request stays the authority, and the compiler now says what admission says.

## 2. Files

| File | Change |
|---|---|
| `apps/control-api/src/ai-native/experiments/compiler.ts` | +4 lines: a FIXED declared parameter pinned at another value → refusal `ALPHA_PARAMETER_OUTSIDE_DECLARATION` at `parameter_space_overrides.<name>` |
| `apps/control-api/test/ai-native-a4c-sizing-consistency.spec.ts` (new) | 3 tests. The pack text, the template declaration, the p17 child's `alloc_per_trade=2_000` and the compiled pin row carry one unit and value. FIXED at 1.5 is refused; a range weight at 1.5 compiles |
| `apps/portal/frontend/src/features/ai-native/state/matchedPlan.ts` | `pins` align group (differing `parameter_space_overrides.*`, intended or uncontrolled); baseline pin rows; `fixedPinsOf` (contract of the same bytes, by revision or by digest); per-axis reasons `ROUTE` / `ENGINE` / `FIXED`; `staysLines`; pins start unchecked unless a pin difference is uncontrolled |
| `apps/portal/frontend/src/features/ai-native/screens/MatchedPlanCard.tsx` | optional `contract` prop; stays drawn one line per reason (`data-stays-reason`); pin words `weight 1 (here 1.5)` |
| `apps/portal/frontend/src/features/ai-native/screens/RefineCandidate.tsx` | passes the head's contract read to the card (1 line) |
| `apps/portal/frontend/src/features/ai-native/__tests__/sizing.consistency.test.ts` (new) | 4 tests: template ↔ pack text ↔ 04 payload; the FIXED weight stays with its reason; a declared weight aligns; drop and refusal cases |
| `apps/portal/frontend/src/features/ai-native/__tests__/a3iMatchedPlan.test.tsx` | +1 render test: the pins group unchecked, `weight 1 (here 1.5)`, route reason, the POST carries weight 1 and the baseline seed. The 4 existing tests are unchanged (the single-reason text is identical) |
| `apps/portal/frontend/e2e/ai-native/real/qe-a4c-sizing-consistency.real-spec.ts` (new) | real spec, §5 |
| `upgrade/ai_native_loop/implementation/DECISION_LINEAGE_A4.md` (new) | QA-06, §6 |

## 3. Tests (red, then green)

- control-api `test/ai-native-a4c-sizing-consistency.spec.ts`, local:
  - red: `C_logs/capi_red.log`, "Tests 1 failed | 2 passed (3)" ("expected 'READY_TO_APPROVE' to be 'INCOMPLETE'")
  - green: `C_logs/capi_green.log`, 3 / 3
  - `test/ai-native-experiments.spec.ts` locally: 33 / 33
- FE `sizing.consistency.test.ts`, with the base `matchedPlan.ts`:
  - red: `C_logs/fe_red.log`, "Tests 2 failed | 2 passed (4)". The two that pass on base prove the agreement A3-C already built.
  - green: 4 / 4
- FE `a3iMatchedPlan.test.tsx`, with the base `matchedPlan.ts`, `MatchedPlanCard.tsx` and `RefineCandidate.tsx`:
  - red: `C_logs/fe_card_red.log`, "Tests 1 failed | 4 passed (5)"
  - green: 5 / 5
- Real spec: typechecks locally (tsconfig including only this spec; no error outside `src/research`).
- Lane `bash ~/a4lanes/lanes.sh C`, see §3.1.

### 3.1 Lane output (server, `~/a4lanes/C`)

`bash ~/a4lanes/lanes.sh C` on the tree with this packet:
- contracts vitest rc 0: **77 files, 1 148 passed**, which is the base count.
- control-api tsc (build config) rc 0.
- control-api DB lane: **2 failed | 3 764 passed | 20 skipped | 1 todo (3 787)**, 1 file failed.
  - Both failures are in `test/ai-native-a3d.db.spec.ts` (F41 quota receipt, U-R1 unknown-outcome resolver). In the full run there were 2 failures. Rerun alone under the lock, F41 passed and U-R1 failed.
  - **Rerun twice with the base `compiler.ts` swapped in: U-R1 fails the same way (1 failed | 2 passed), so it is not this packet.** Its parameter space has no FIXED parameter (`rsi_length` int only), so the new refusal cannot reach it.
  - It is a base or shared-DB failure for the lead. The base list had 3 763 passed. This packet adds +3 (the new spec), and F41 passing makes it 3 764 + 2 failed.
- FE vitest:
  - Full lane: **2 failed | 5 842 passed | 3 skipped (5 847)**; 4 files failed.
  - 2 of the files are base: FoldTimeline and LinkedWindowCalendar fail because axe-core is absent.
  - The other 2 failing tests were `searchQaS06` and `workspaceRoutes` (`src/research`, untouched). In my earlier parallel run they were `compareDetail` and `workspaceRoutes`. All three pass when rerun alone (2 files 30 / 30; 2 files 70 / 70), so they are load flakes.
  - 5 842 + 2 = 5 844 = base 5 839 + 5 new (4 sizing + 1 card).
- FE tsc: 8 errors, the base set (axe-core).
- e2e tsc: 3 errors, the base set (qe-p14-worker-result, qe-p15-load, qe-w5-walkthrough-recheck). The new spec adds none.
- Quick checks: `ai-native-a4c-sizing-consistency.spec.ts` + `ai-native-a3c-runtime-units.spec.ts` 6 / 6 on the server.

The lead's note arrived after the local checks above, which were run on the Mac before the node_modules chain emptied. Every count in this section is from the server lane.

## 4. Proposed matrix values (exact JSON; the lead applies them with the `cols4.py`-style tooling)

Each `notes` value is the row's current notes plus one appended segment. Status, classification and `required_in_core` are unchanged on all 8 rows. Also in `SP/a4/C_matrix_cols.json`.

```json
{
 "QF-SH-28": {
  "missing_clause": "drawing rail (rectangle / trend / fib sketches): removed by decision (DX-P4A-07); a range is selected with the chart brush (QF-SH-26) or 02's Rectangle (QF-02-08), and no sketch is stored",
  "blocker_ref": "DX-P4A-07",
  "notes": "01 shows text only (SR:310); 02 has Rectangle hint toggle only. S12-P4A: drawing rail removed — no context/selection contract carries a sketch; range selection = chart brush (DX-P4A-07). | A4-C lineage (DECISION_LINEAGE_A4.md): optional since the first matrix (b9e6b650), never core; equivalent range path QE-W3A-chart-brush 2039589000bbcba3 and QE-W3C-preview-02 affe19cc2429cbba (QF-02-08); a decision, not a PASS"
 },
 "QF-01-15": {
  "missing_clause": "chart-only focus mode: not built on any screen; removed on 01 by decision (DX-P4A-12), 01 draws no chart; Expand conversation (QF-SH-18) focuses the chat, not the chart",
  "blocker_ref": "DX-P4A-12",
  "notes": "S12-P4A: Focus removed on 01 (01 draws no chart) (DX-P4A-12). | A4-C lineage (DECISION_LINEAGE_A4.md): optional since the first matrix, never core; no equivalent path; StartResearch.tsx:635's comment '02–06 keep their chart focus' has no control behind it (D2); a decision, not a PASS"
 },
 "QF-03-20": {
  "missing_clause": "indicators toolbar on 03: removed by decision (DX-P4A-13); 03 has no Library entry; the Library opens from 01, 05 and 06 (QF-SH-36) and helper plots are bound on 02 (QF-02-25)",
  "blocker_ref": "DX-P4A-13",
  "notes": "S12-P4A: Indicators (BR-51 helpers) removed from 03 toolbar (DX-P4A-13). | A4-C lineage (DECISION_LINEAGE_A4.md): optional since the first matrix, never core; equivalent paths QE-P20A-library ab56a0db348747ab (01, 05, 06) and QE-A3B-helper-preview b73e9f9c4170d7de; a decision, not a PASS"
 },
 "QF-04-06": {
  "missing_clause": null,
  "blocker_ref": null,
  "notes": "Stage chips VIEW_STATE (VerifyProbe.tsx:1352); registration=null passed (VP:1007). S12-P4A: register stage routes to 03 with the exact revision (DX-P4A-17). | S12-P19: partial on the cell (86450f04b575, QE-P19C-register-stage, independent grade): The 04 stage chip, its NOT_REGISTERED state, the revision detail, the Register on 03 link and the compile on registered bytes are driven and compared with the server; the after-state is QE-P19C-register-stage-after; still missing: There is no inline register on 04: the receipt says so and DX-P4A-17 decided it, while ACTION_TRACEABILITY still lists an inline alpha.register_draft step in the stage strip; the actual Register click is on 03. | S12-P22 (DX-400): stays NOT_RUN, decided: no inline register on 04 (DX-P4A-17); Register stays on 03. | S12-A3 closing 4 (74e9957297d0, QE-A3I-stage-register): PASS | A4-C lineage (DECISION_LINEAGE_A4.md): core in every version; DX-400 / DX-P4A-17 superseded by A3-I (DX-455), PASS on QE-A3I-stage-register 84b9e8560e644277 not on a decision; hi-fi stage chip vs product button + dialog (DX-A3I-ra-1); qe-p19c-register-stage's 'no inline register' limitation is stale"
 },
 "QF-03-16": {
  "missing_clause": null,
  "blocker_ref": null,
  "notes": "S12-P4A: Align and re-check = head re-read + authoring.validate (DX-P4A-15). | S12-P19: partial on the cell (86450f04b575, QE-P19C-align-digest, independent grade): Align and re-check is clicked on the recover card, re-reads the moved head and validates exactly those bytes, with the result read back after a reload; still missing: The `(matched plan)` half is absent: ACTION_TRACEABILITY maps this control to experiments.prepare with a chosen alignment and approval on 04, but as built (DX-P4A-15) it is a head re-read plus authoring.validate, and no plan is made. | S12-P22 (DX-400): stays NOT_RUN, decided: Align and re-check stays a head re-read plus authoring.validate (DX-P4A-15); no matched plan. | S12-A3 closing 4 (74e9957297d0, QE-A3I-matched-plan): PASS | A4-C lineage (DECISION_LINEAGE_A4.md): core in every version; DX-400 / DX-P4A-15 superseded by A3-I (DX-455), PASS on QE-A3I-matched-plan f4ddc0c3dfd87915. A4-C sizing trace: p17 route_params is {} and alloc_per_trade is fixed by the profile, so the hi-fi's 'run binding scale' has no axis; sizing is the source's pin row (template weight FIXED 1 = 2 000 USD); the pins group aligns a declared pin on the baseline's row, a FIXED pin stays different with its reason and the compiler refuses it (ALPHA_PARAMETER_OUTSIDE_DECLARATION). Replaces DX-465's 'sizing not alignable (route params)'. QE-A4C-sizing-consistency written for closing 5 (native position read; declared-pin alignment unit only)"
 },
 "QF-06-13": {
  "missing_clause": null,
  "blocker_ref": null,
  "notes": "Copy 'pins carried, re-checked for you' conflicts with 'pins not inherited'; e2e only cancels dialog. S12-P4A: Branch copy states what branches.create copies. | S12 real lane (cell on 45b95065aeeb, QE-J11-long-context): Branch on 06 → child session with inherited exposure rows. | P9 recheck (DX-337): partial, Branch and carried exposure proven; child cursor and pins not inherited not asserted; the receipt stays in happy_path_receipt_ref as partial evidence and the row is NOT_RUN. | S12-P19: partial on the cell (86450f04b575, QE-P19D-branch-scope, independent grade): Branch from the dialog creates a child on 06 with its own cursor and revision, all exposure rows carried, a later pin dropped and the parent's pins unchanged, read back after a reload; still missing: The label's `pins not inherited` is not what runs: the spec expects the child to hold the parent's pins as of the branch turn, as BR-85 designed; only pins made after that turn are dropped, so A2's wording needs an owner ruling. | S12-P22 (DX-400): stays NOT_RUN, decided: a branch inherits pins as of its turn, BR-85's design; A2's wording is what changes. | S12-A3 closing 4 (74e9957297d0, QE-P19D-branch-scope): PASS | A4-C lineage (DECISION_LINEAGE_A4.md): core in every version; behaviour = BR-85 (the branch turn's pins, later pins dropped, exposure carried), PASS on QE-P19D-branch-scope 15ae3f08e01ef123; proposed label: 'Branch session (branches.create) → child 06; own cursor; takes the branch turn's pins, later pins not inherited; exposure carried'"
 },
 "QF-SH-16": {
  "missing_clause": null,
  "blocker_ref": null,
  "notes": "Spec: chips resolve refs via context.update on Send; FE only inserts text; never disabled on 01/04 even when UNBOUND. | S12-P19: partial on the cell (86450f04b575, QE-P19A-chips, independent grade): All six 01 chips were clicked and insert their mention with an UNBOUND reason, one chip per other screen was clicked, and the snapshot proves a Send changes no context; still missing: ACTION_TRACEABILITY and the matrix note specify context.update on Send with resolvable refs; no chip resolves a ref, and only @chart's bound state was shown. | S12-P22 (DX-400): stays NOT_RUN, decided: composer chips stay words; a chip that resolved a ref would be a second pin route. | S12-A3 closing 4 (74e9957297d0, QE-A3I-pins-chips): PASS | A4-C lineage (DECISION_LINEAGE_A4.md): core in every version; DX-400 superseded by A3-I (DX-455), PASS on QE-A3I-pins-chips 3ad7b0c9c688bf9e; a refused chip pin is UI_FIXTURE only"
 },
 "QF-01-05": {
  "missing_clause": null,
  "blocker_ref": null,
  "notes": "No explicit Unpin control; 'Pinned' click is no-op; manifest pinned list read-only. S12-P4A: Context tab lists every pinned ref with Unpin (context.update unpin). | S12-P19: partial on the cell (86450f04b575, QE-P19A-unpin, independent grade): Unpin was clicked for ALPHA, CLOCK, DATASET and RUN refs, each compared with the snapshot revision and read back after reload; still missing: The generic Pin to session half does not exist (the ALPHA pin needed API setup), and the test title's claim about the next turn's context has no assertion. | S12-P22: partial on the cell (b21dcbaa1780, QE-P20B-pin-next-turn, independent grade): Unpin is proven by a person's click for ALPHA, CLOCK, DATASET, DRAFT and RUN, compared with the snapshot, after reloads and in the stored next-turn context. Per-kind pins by click are proven for each of those kinds, and the ALPHA half of the gap is closed by the Library dialog row in QE-P22B-alpha-pin; still missing: The generic Pin to session half stays open: no single control pins any ref. QE-P20B asserts there is none on 01 and 02, and QE-P22B-alpha-pin's limitation says its row is not the hi-fi's generic control, so pinning remains a set of per-kind controls. | S12-P22 (DX-400): stays NOT_RUN, decided: the per-kind pickers are the row: each supplies the ref, and a brief is not a context ref kind. | S12-A3 closing 4 (74e9957297d0, QE-A3I-pin-dataset): PASS | A4-C lineage (DECISION_LINEAGE_A4.md): core in every version; DX-400 superseded by A3-I (DX-455), PASS on QE-A3I-pin-dataset b02800f88d75e3ef and QE-A3I-pins-chips 3ad7b0c9c688bf9e; RUN through Context › can pin is UI_FIXTURE only"
 }
}
```

## 5. Real spec `qe-a4c-sizing-consistency.real-spec.ts`

Test id `QE-A4C-sizing-consistency`, `mapped_requirement_ids: ["QF-03-16"]`, lane BROWSER_QUANTBT_REAL. It was written and compiled, not run: the cell is the lead's, and it runs images without this code.

It asserts:
1. A plan from template 1.1.0 (API setup: draft, Check, registration, experiment with pins incl. `weight: 1`) has `requested_spec.parameter_space_overrides` weight = 1 and `route_params {}`. The person's `Approve & run` click on 04 admits a run whose `GET research/runs/{id}/requested-spec` has the plan's digest and the same weight row.
2. The run is COMPLETED. The Hub `core.execution_refusals` is PUBLISHED with `rejected_orders` "0" and `filled_bars` > 0. On the first OOS observation where the position opens, |accepted_position| × close = |signal_target| × 2 000 within 0.5 %, and |signal_target| is 1. When the window-execution read publishes no OOS observations (or no candle or signal_target), the receipt is written **BLOCKED** with that clause, never PASS.
3. A candidate registered with `weight` FIXED 1.5, compared with that run and seed 8, is CONFOUNDED on `random_seed`, with `parameter_space_overrides.weight` intended and `route_params` in `same_axes`. On 03, with the candidate draft pinned, the card shows `[data-stays-reason=FIXED]` naming the weight, with "fixed by the source's contract · changes only with the source bytes, never through a probe pin". There is no `pins` group. Seed 7 is offered. The click sends seed 7 with weight 1.5 unchanged. The answer no longer lists `random_seed` as uncontrolled and keeps the weight intended. 04 opens with no approval POST, and the head survives a reload.

It needs on the cell: images with this packet (compiler and FE). The FIXED line in step 3 depends on `GET drafts/{id}/revisions/{rev}/contract` returning `source_digest` in the same form as the registered source's digest; `fixedPinsOf` strips a `sha256:` prefix on both sides. A spec needs about 25 minutes (one p17 run).

## 6. QA-06 · lineage

`upgrade/ai_native_loop/implementation/DECISION_LINEAGE_A4.md`, summarised:

| Row | Old requirement → new / equivalent path | Core before → after | Missing clause | Evidence (closing 4, sha256-16, status) |
|---|---|---|---|---|
| QF-SH-28 | drawing rail → removed (DX-P4A-07); range by brush QF-SH-26, Rectangle QF-02-08 | false → false (optional since b9e6b650) | sketches removed; no sketch stored | decision; QE-W3A-chart-brush 2039589000bbcba3 PASS; QE-W3C-preview-02 affe19cc2429cbba PASS |
| QF-01-15 | chart Focus on 01 → removed (DX-P4A-12) | false → false | no chart focus on any screen | decision; no receipt (QE-P19A-expand 20ebe0c412144d1d is chat focus only) |
| QF-03-20 | 03 Indicators → Library → removed (DX-P4A-13); Library on 01/05/06, helpers on 02 | false → false | 03 has no Library entry | decision; QE-P20A-library ab56a0db348747ab PASS; QE-A3B-helper-preview b73e9f9c4170d7de PASS |
| QF-04-06 | inline register on 04 → built by A3-I over DX-400 | true → true | none (hi-fi chip vs button recorded) | QE-A3I-stage-register 84b9e8560e644277 PASS |
| QF-03-16 | matched plan → built by A3-I; A4-C pins + reasons | true → true | none; QE-A4C pending (native position, declared-pin alignment) | QE-A3I-matched-plan f4ddc0c3dfd87915 PASS |
| QF-06-13 | "pins not inherited" → BR-85 turn pins | true → true | label wording | QE-P19D-branch-scope 15ae3f08e01ef123 PASS |
| QF-SH-16 | chips resolve refs → built by A3-I | true → true | refused chip pin UI only | QE-A3I-pins-chips 3ad7b0c9c688bf9e PASS |
| QF-01-05 | generic Pin to session → built by A3-I | true → true | RUN via can pin UI only | QE-A3I-pin-dataset b02800f88d75e3ef PASS; QE-A3I-pins-chips 3ad7b0c9c688bf9e PASS |

Every cited receipt exists in `SP/a3/r4`, and its recomputed digest equals the matrix ref. The quoted assertion lines are in the lineage document. `python3 -I upgrade/ai_native_loop/implementation/tools/closing_manifest.py --refs SP/a3/refs3.json --receipts SP/a3/r4 --check` → rc 0 (`C_logs/closing_manifest_check.log`). The matrix JSON was not edited.

## 7. Discrepancies against the request

- The request expected "`sizing` not alignable (route params)" as possibly the remaining discrepancy. The trace replaces it: sizing is alignable through pins when declared as a range, not alignable when FIXED (now with a typed reason), and the run-binding scale has no axis on p17. The hi-fi's drawing is kept as discrepancy D1 in the lineage document (hi-fi says run binding scale; product shows the source's pin row).
- No pack text was changed, because pack 1.2.0 already states the unit. The pack is selected for AUTHORING only. Comparison and planning tasks on 03 and 04 get no sizing sentence (see §8).
- `StartResearch.tsx:635`'s comment ("02–06 keep their chart focus") is wrong. It was not edited (a comment only, out of the packet's product scope). See D2.

## 8. Open items (missing clause)

- **QE-A4C-sizing-consistency not run.** It needs the lead's closing on images with this packet. Its native half may come back BLOCKED if the p17 run's window-execution companion publishes no OOS observations. Closing 4 has no receipt that reads `windows/observations` for a p17 run, so this is unproven either way.
- **The declared-pin alignment on the cell.** It is unit-only (`a3iMatchedPlan`, `sizing.consistency`). A real spec would need a second template whose weight is a range; none is in the catalog, and adding one is a template-catalog change for the lead.
- **The sizing sentence outside AUTHORING.** If the owner wants the agent told the unit when it plans or compares on 03 / 04 (CHAT / EXPERIMENT tasks), that is a pack-selection change: a new pack version, regenerated `packs-manifest.v1.json` / `pack-evals.v1.json`, and the digests pinned by the S12-P2B specs. It was not done here.
- No scope-manifest need: all changed paths are under `apps/control-api/src/ai-native/**`, `apps/control-api/test/**`, `apps/portal/frontend/src/features/ai-native/**`, `apps/portal/frontend/e2e/ai-native/real/**` and `upgrade/ai_native_loop/implementation/*.md`. No deletions beyond the replaced lines in the diff (compiler +4/−0; matchedPlan +112/−13; MatchedPlanCard +13/−8; RefineCandidate +1/−1).
