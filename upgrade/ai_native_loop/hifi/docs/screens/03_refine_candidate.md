# SPEC 03 · Refine Candidate — current definition (v5.0)

| Item | Value |
|---|---|
| Status | SPECIFIED (guide v1.1) · MOCKED (hi-fi v5.0 P2; v4.5 html sha256 `04310e77002206b5` at 839d7da) · IMPLEMENTED: none · QUALIFIED: none |
| Baseline | guide v1.1 `AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` sha256 `be754e69b7a53935` §6.4; guide V1 (B02) §3.1, §4.3, §7.3, §13.4, §19.5, §20.1; v4.5 pack commit `839d7da` |
| Owners | Bobby (owner), codex (backend authority), Claude Fable (frontend / UIUX), opencode (contract bridge) · **V1.1, supersedes the P4 list:** Bobby: owner, provider bridge, QuantBT; thanhvuong: AI Native FE and domain BE; V11 §2.1 |
| Contract refs | guide §6.4, §5, §7.1–§7.2, §11.2 families authoring, proposals, drafts, previews, experiments, assessments, sessions, navigation; §11.4–§11.6, §12.4, §14.1–§14.3, §15.5–§15.6, §17.4, §17.6, §18.1, §20; §27 C01 (SourceRef, RuntimeBinding), C08 (retry classes); AN-BE-01, 05, 07, 09, 10 and the `AN-BE-NEW (codex to number)` experiment compiler, resource governor, exposure ledger, tools envelope (03_BACKEND_DEPENDENCIES.md §1) · **V1.1:** owners per OWNERSHIP_AND_GAPS §3 |
| Route / target key | `/research/quantbt/ai-native/refine` · `ai_native_refine`, card `ai-native-refine`, `requires_alpha false`, `requires_run false` (mounting proposal, 04_PORTAL_WIRING.md §2; not deployed) |
| Loops | L3 Author (validation), handing to L4 Experiment (guide §3.1); L7 Recover for TTL, gate and comparability failures |

## 1. User goal and non-goals

**Goal.** Make sure a candidate meets the contract and keeps the mechanism it was given, before any economic compute (guide §6.4). Flow: open the semantic / code diff → edit through proposals → pick the runtime pack → local syntax check (advisory) → native Parse and Gates (authoritative) → E2 tests when needed → “Check candidate” then “Review registration / Prepare experiment”. Running example: candidate `dr_0002 · 1.1.0` (own gate window `vol_len`), the E2 parity at `vol_len = slow` (guide §15.6), and the blocked user edit `dr_0003` (`import math`).

**Register path (RV45-04, I12).** A valid, unregistered source can be registered as `DRAFT` right after gates and permission pass; no evidence comes first. Bytes the registry already holds resolve to that canonical version; `digest-unique` is not forced to pass again.

**Non-goals.** No performance evidence as a prerequisite; no reuse of a test receipt for new bytes; no run, no PnL, no approval (04); no local check shown as gate success (never `7/7` from a local pass, UXB-T016); no route or logic change to get around the analyzer; no activation; registered bytes stay immutable.

## 2. Entry points and minimum context per action

| Entry | Comes from | Minimum context (guide §4.3) | When missing |
|---|---|---|---|
| Candidate checkpoint | 02 `Next: check the candidate → 03 Refine`, strip `03 Refine`, card `ai-native-refine` | source `WORKSPACE_REVISION` (exact accepted revision + full digest) | — |
| Registered version, to branch | picker row `sma-regime-example · 1.0.0 · example · registered · read-only` (`opens a child draft`) | source `REGISTERED_ALPHA_VERSION`, read-only | edits open a child draft (UXB-T020) |
| No source | route, card | actor, intent | inline picker / Create candidate; chat stays usable (UXB-T005). Mock ABSENT |

| Action (guide §11.4) | Blocks when missing | Never required |
|---|---|---|
| `authoring.validate` (Check candidate) | exact source bytes, runtime pack; data refs for behavioural E2 tests | run evidence |
| `preview.request` (E2 parity, previews) | source revision, pins, loader, data, warmup, Plot Binding refs | canonical run |
| `alpha.register_draft` | Import prerequisites (gates pass on these bytes), registry permission, free semver | Sharpe / PF, publish evidence |
| `experiments.prepare` | intent + refs enough for a partial plan | preflight with TTL |

## 3. Current behavior: primary and alternate paths

Brackets name the fixture view (section 8.3). v5.0 P2 drew every accepted P2 item; what still diverges says why.

**Primary path (guide §6.4)**

1. **Open the diff.** Mock [`clean`]: banner `dr_0001 → dr_0002 · +5 −3 lines · 1.0.0 → 1.1.0`, 8 lines; baseline dotted, candidate dashed; card `Checkpoint` `dr_0002 · 1.1.0 · workspace draft` `APPLIED` (`from` `pp_0001 · applied on 02`), ledger `changes · 1 applied · checkpoint · dr_0002 · from 02`. MATCHES (semantic diff ABSENT). v5.0 P2: drawn.
2. **Edit through proposals.** Mock [`problems`]: card `Drop import math`, `Apply fix` (no handler). MATCHES in shape.
3. **Pick the runtime pack** (alpha schema, analyzer / loader pack, engine release; recipe stays for 04). Mock: dock `runtime pack · alpha-source v1 · analyzer current · loader current`, Context `pack`, drawer `engine` `runtime pack · …`. v5.0 P2: drawn (one pack, no picker; values are placeholders for the Atlas pack refs).
4. **Local syntax check, advisory.** Mock: dashed chip `local syntax · ok · advisory` beside the gate line; in [`problems`] it stays `ok` while gate 2 fails (UXB-T016). v5.0 P2: drawn.
5. **Native Parse + Gates (authoritative).** `Check candidate` → `/import/parse` + `/import/gates` on the exact bytes; labels, order and count from the receipt (`research.alpha-import-gates.v1`), fail-closed. Mock: fixture receipts `gr_0004` (`dr_0002`, `src_7c41e9a0`, expires `14:32Z`, 7 PASS) and `gr_0005` (`dr_0003`, PASS · FAIL · 5 SKIPPED); chips, gate line, CTA reason, Problems and the fix card read the failure stage from the receipt; before a check one chip `NOT_RUN` (no receipt). v5.0 P2: drawn.
6. **E2 tests when needed** (§15.5: grammar, envelope, prefix invariance, warmup / reset, alignment, refactor parity, negative); each receipt names tested scope, pack version, tolerance, what is not covered. For `vol_len`: parity at `vol_len = slow` first. Mock [`agent`]: `Test this claim` runs the parity here → card `E2 parity` `vt_0001` `PASS` (scope, compared `<n> bars · target notional · 0 differ`, tolerance `exact · bar for bar`, not covered). v5.0 P2: drawn (VS-B).
7. **“Review registration / Prepare experiment”.** The CTA reflects the missing step; opening the Diff tab is not a gate. Mock: `Check candidate` → `Review registration` (opens a `Registration` card: bytes, version, gates, parity, `none required for a DRAFT`, `Register DRAFT` / `Cancel`) → [`registered`] `Prepare experiment` (to 04). `Run with QuantBT` retired. v5.0 P2: drawn.

**Alternate paths**

| Path | Required (guide) | Mock |
|---|---|---|
| Gate failure | fail-closed, typed reasons, candidate kept | [`problems`] `gr_0005 · dr_0003 · 1 PASS · 1 FAIL · 5 SKIPPED · all_pass false`, `QUARANTINED_ENTRYPOINT`, last-good `stale`, `Fix problems` disabled with inline reason. MATCHES |
| Problems panel | grouped parse / contract / output / behaviour; reason code, span, cause, fix proposal | flat rows `FAIL` / `WARNING`, line marker, fix card. Partial: grouping ABSENT |
| Version warning | native semver conflict reasons kept (UXB-T024); drafts reserve no semver | `line 6 · version 1.1.0 · semver · registry reason · not a gate` (title `placeholder · native semver reason from the registry · drafts reserve no version`). Placeholder until codex words it (VD-V50-03-6, CODEX) · **V1.1:** VD-V50-03-6 Bobby producer reasons; T renders |
| Plot binding lost | rebind, never guessed (§18.1) | `BINDING_LOST`, `rebind, not guessed`. MATCHES |
| Source changed after preview | old receipts stale; nothing reused for new bytes (§5.4) | [`recover`] `source changed`; [`agent`] `context stale` → `validating source` → `preview reused` when the digest matches (§19.5). MATCHES |
| Comparability confounded | difference list, no causal ranking; next = inspect or prepare a matched plan (§20) | [`recover`] `CONFOUNDED`, `differs` / `same` / `confounded by`; `Align and re-check` = `experiments.prepare` matched plan, existing runs never re-pinned, compute approved on 04. MATCHES |
| Registered DRAFT | `alpha_version_id` + Import receipt; editor read-only | [`registered`] `av_sma_regime_example_1_1_0 · DRAFT · read-only`, card `Registration`, banner `read-only · registered bytes · edits open a child draft`. MATCHES |
| Bytes already registered | resolve the canonical version; report “structural validation passed; registry already contains these bytes”, distinct from new-import success | ABSENT (VD-V50-03-9 second view, not drawn) |

## 4. State transitions and shared projection selectors

| Axis (guide §5.1) | Values here | Mock |
|---|---|---|
| Draft validation | `NOT_CHECKED` → `CHECKING` → `PASS` / `FAIL` → `STALE` | `not checked · gates NOT_RUN · no receipt for the dr_0002 bytes`, `PENDING_CHECK`; in-screen PASS (`gr_0004`); `problems` FAIL (`gr_0005`); `CHECKING`, stale PASS ABSENT |
| Native gate state (raw, kept beside) | per gate `NOT_RUN`, `PASS`, `FAIL`, `SKIPPED` | glyphs `○ ✓ ✗ –`; `SKIPPED (fail-closed)`. MATCHES (VD-F03-1) |
| Proposal | `PROPOSED` → `ACCEPTED` / `REJECTED` / `STALE` | `proposed`, `applied`; `source edited while proposal pending · re-check required` |
| Registration (registry authority) | `NOT_REGISTERED` → `DRAFT` with `alpha_version_id` | review card `NOT_REGISTERED` → [`registered`] `av_sma_regime_example_1_1_0` `DRAFT` |
| Hypothesis / assessment | `review_status=PROPOSED`, evidence `PENDING` (§17.4) | `hy_0003` `PROPOSED`, `tested_by · NOT_RUN` |
| Comparability | compiler code + difference list | `CONFOUNDED` |
| Task | `IDLE`, `RUNNING`, `WAITING_INPUT`, `COMPLETED` | Activity labels of guide V1 §19.3 |
| Evidence readiness | `UNBOUND` (no run selected) | `UNBOUND` (Context `run`, inspector `execution`, `@run`, Inputs `selected by QuantBT UNBOUND`, Library runs); chip `@window · UNBOUND · no run selected · no windows`. MATCHES |

**Selected scope** = one snapshot per `session_id + view_context_id`: candidate revision, gate receipt, selected gate, proposal, hypothesis, `snapshot_revision`. Header chip, CTA, gate line, Problems, Console, card status and last Activity row read it (RV45-01, I10). v5.0 P2: the chip is the label of the last Activity row (`waiting for input`, `awaiting approval` only for Register DRAFT, `fix proposed` (Proposal axis) for Apply fix, `review ready`, `registered`); tones by axis.

**Invalidation (§5.4).** New bytes → parse / gate / E2 receipts and previews of the old bytes `STALE` at once; diagnostics of the old revision stay readable; receipts never carry to new bytes. Preview pins only (drag) → preview stale, no new version (§14.3). A declaration change → new digest and a new semver before registration. Colour / pane → scene revision only.

**State in words (§5.5).**
- “Parse and gates ran on `dr_0002` bytes `<digest>`; 7 gates passed (receipt `<id>`, expires `<time>`). Next: review registration or prepare an experiment.” (mock gate line `gr_0004 · dr_0002 bytes sha256:7c41e9a0… · 7 PASS · all_pass true · expires 14:32Z · gate 7 heuristic` MATCHES)
- “Gate 2 failed on `dr_0003`; gates 3–7 were skipped. The last good preview is from `dr_0002`. Next: apply the fix, then check again.” (mock [`problems`] MATCHES)

## 5. Actions: effect, prerequisites, approval, receipt, retry

Dispatch by `action_id` (§5.3); retry classes per §27.9; disabled reasons inline (header CTA line, Actions rows, Activity controls; v5.0 P2); dock toolbar keeps `title` (chart-shell chrome).

| Label | action_id | effect_class | Prerequisites | Approval | Receipt | retry_class | Disabled reason |
|---|---|---|---|---|---|---|---|
| `Check candidate` (header), `Check` (dock); `Fix problems` when blocked | `authoring.validate` | PREVIEW_CANDIDATE (bounded, no source write) | accepted revision bytes, runtime pack; parse quota (TTL 600 s, 8 active sources per actor [BASELINE]) | none | parse receipt (`source_file_ref`, `source_digest`, `expires_at_utc_ms`), gate receipt (`gate_receipt_id`, ordered gates, `all_pass`), E2 receipts | IDEMPOTENT_COMMAND_RETRY; TTL expired → re-parse same bytes | `gate <n> FAIL · apply the fix, then re-check`; header `gate <n> FAIL · import math line 3` (`<n>` from the receipt); `already checked · gr_0004 on these bytes` |
| `Review registration` → card `Register DRAFT` / `Cancel` | `alpha.register_draft` via `POST /authoring/registrations` | REGISTER_DRAFT | gates pass on these bytes, registry permission, semver free | explicit user action, registration scope | canonical Import receipt, `alpha_version_id` | IDEMPOTENT_COMMAND_RETRY (same command, same receipt) | header while the card is open `confirm Register DRAFT in the card`; native `409 RESEARCH_ALPHA_IMPORT_GATES_REQUIRED`; semver reasons; bytes already registered → canonical version |
| `Prepare experiment` (header and card in `registered`), `Quick QuantBT probe`, `Compare with baseline` | `experiments.prepare` | PREPARE_EXPERIMENT | intent + refs; plan may be `INCOMPLETE` | approve on 04 | draft plan, no preflight | IDEMPOTENT_COMMAND_RETRY | `disabled · no baseline run yet`; `disabled · not comparable · align the binding first`; `disabled · align the binding first · then the comparability check re-runs` |
| `Apply` / `Apply fix` | `proposal.apply` | APPLY_WORKSPACE | base revision, payload digest | the click | new checkpoint | IDEMPOTENT_COMMAND_RETRY; 409 → USER_INPUT_REQUIRED | — (mock: no handler) |
| `Reject` | `proposal.reject` | PROPOSE_CHANGE | proposal revision | none | rejected proposal | IDEMPOTENT_COMMAND_RETRY | — |
| `Update chart` | `preview.request` (current binding) | PREVIEW_CANDIDATE | accepted revision + binding | none | preview receipt | IDEMPOTENT_COMMAND_RETRY | `candidate preview already on chart`; `dr_0003 NOT_EVALUATED · chart keeps last-good dr_0002` |
| E2 parity (`Test this claim` on `hy_0003`) | `authoring.validate` E2 suite / `preview.request` | PREVIEW_CANDIDATE | baseline + candidate with `vol_len = slow`, same data, warmup, loader | none | parity receipt `vt_0001` (scope, tolerance, not covered) | IDEMPOTENT_COMMAND_RETRY | — |
| `Find counterexamples`, `Analyze this` | `market.find_episodes`, `analysis.execute` | ANALYZE_BOUNDED | predicate, scope, data | allowance | selection + coverage | IDEMPOTENT_COMMAND_RETRY | `disabled · not comparable · align the binding first` |
| `Align and re-check` | `experiments.prepare` (matched plan) | PREPARE_EXPERIMENT | difference list, chosen alignment | approve on 04 | plan revision | RECOMPILE_REQUIRED on change | — |
| `Ask a smaller question` | `conversation.send` | CHAT | — | none | turn | IDEMPOTENT_COMMAND_RETRY | — |
| `Save lesson` | `POST /observations` (title names `research.record_finding`) | PROPOSE_CHANGE | refs + scope | none | observation candidate | IDEMPOTENT_COMMAND_RETRY | — |
| `Keep this, try another direction`, `Run this batch`, `Send to full verification` | branch · `experiments.approve` · `navigation.resolve` | — · APPROVE/DISPATCH · READ | invariant · plan · registered version | — | — | — | `nothing kept` · `no plan yet` · `needs a registered version` (enabled in `registered`) |
| `Stop agent` `Pause` `Steer` `Resume` `Branch` | `POST /tasks/{tid}/control` | task control | task id | none | control receipt | IDEMPOTENT_COMMAND_RETRY | inline `Pause · no experiment yet · Steer · no experiment yet`; basic `agent idle · nothing to resume` |
| gate chip `1`…`7`, `Review changes`, `Details ›`, `Receipts ›`, `open ›`, `Expand` | view, read-only | READ_AUTHORIZED | — | — | — | READ_RETRY | `superseded · source changed · the preview ran on the old bytes` |
| `Open Alpha Import` | `navigation.resolve` (`alpha_import`) | READ | ACL | none | target | READ_RETRY | — |

Header CTA and dock `Check` share one mutation (§5.3). The header CTA follows the missing step: `Check candidate` → `Review registration` (unregistered) → `Prepare experiment` (registered or bytes already held).

## 6. Data fields: authority, schema, absence, freshness, units

| Field | Authority (§2.2) | Schema | Absence | Freshness | Unit / mono |
|---|---|---|---|---|---|
| identity line (`workspace draft`, `BLOCKED · gate <n>`, `av_… · DRAFT · read-only`) | workspace artifact, gate receipt, registry | `SourceRef` WORKSPACE_REVISION / REGISTERED_ALPHA_VERSION (C01) | — | revision + receipt | mono |
| gate chips, gate line | Import facade `/import/gates` [BASELINE] | `research.alpha-import-gates.v1`: ordered gates, `all_pass`, `gate_receipt_id` | no receipt: one `NOT_RUN` chip; per gate `SKIPPED` | receipt time, source digest | fixture receipts `gr_0004`, `gr_0005`; glyph + `aria-label` text |
| parse result | `/import/parse` [BASELINE] | `research.alpha-source.v1`: `source_file_ref`, `source_digest`, `parse_ok`, `expires_at_utc_ms` | `NOT_PARSED` | TTL | mono |
| Problems rows | parse / gate / analyzer reasons | reason code, span, cause, fix proposal ref | `PENDING_CHECK` | receipt | native codes kept (`QUARANTINED_ENTRYPOINT`, `409 RESEARCH_ALPHA_IMPORT_GATES_REQUIRED`) |
| validation binding (drawer) | validation service | source digest, analysis digest, analyzer / loader / runtime pack, test suite version, inputs / cutoff, receipt times (§6.4) | `NOT_RESOLVED` | per receipt | mock: digest, data, cutoff, clock, runtime pack; suite version and receipt times ABSENT |
| runtime pack | Atlas authoring pack [BASELINE] | alpha schema, analyzer / loader pack refs | — | pack revision | `alpha-source v1 · analyzer current · loader current` (placeholder refs) |
| diff, Inputs | workspace artifact; `parameter_space` [BASELINE] | revision pair; declared space vs preview pins | `NOT_APPLICABLE`, `NOT_EVALUATED`; `selected by QuantBT UNBOUND` | revision | mono; `example pins · not tuned` |
| previews (baseline dotted, candidate dashed, last-good stale) | preview receipts (AN-BE-01) | layer fields (§18.1) | `NOT_EVALUATED` | request revision | target notional, never a fill |
| Plot Binding | AN-BE-07 | binding (§18.1) | `BINDING_LOST` | scene revision | mono |
| `hy_0003` rows | research memory (AN-BE-10) | hypothesis + rivals + cheapest test; assessment `PENDING` | `tested_by · NOT_RUN` | hypothesis revision | mono rows |
| comparability rows | experiment compiler (`AN-BE-NEW`) | comparability status + the five lists of §12.4 `same_axes`, `intended_differences`, `uncontrolled_differences`, `missing_axes`, `interpretation_limits` (the html draws `same` / `differs` / `confounded by`; `missing_axes` and `interpretation_limits` ABSENT) | — | compile revision | `notional 1.0 vs 1.5` = run sizing, not the alpha parameter |
| Context `level` `compute` `model` `exposure` | task, governor, exposure ledger | budget read model; exposure per unit (§17.6) | `EXPOSURE_REQUIRES_REVIEW` ([`recover`]) | snapshot | `… · holdout not read · per evaluation unit` |
| receipts / audit (drawer) | preview service, research memory, task service | receipt + lane; tools called | stale receipt kept, link disabled | per receipt | titles `authoring.validate`, `context.update`, `preview.request` |

## 7. Backend calls and events

| Step | Call | Consumed | AN-BE | Owner V1.1 |
|---|---|---|---|---|
| Load | `[UPGRADE] GET /sessions/{sid}/snapshot`, `GET /sessions/{sid}/events` | scope, `available_actions[]` | 09 | T |
| Navigation | `[BASELINE] GET /api/v1/research/journey`, `GET /api/v1/portal/registry`; `[UPGRADE] POST /navigation/resolve` | target, `return_context_ref` | — | T (+Q) |
| Picker | `[BASELINE] GET /api/v1/research/alphas?workspace_id=…`; `GET /api/v1/research/runs/version-options` | registered versions | 09 | T (+Q) |
| Runtime pack | `[BASELINE] GET /api/v1/research/quantbt/atlas` | authoring / capability pack (not admission) | — | T (+Q) |
| Check | `[UPGRADE] POST /authoring/validations` → `[BASELINE] POST /api/v1/research/alphas/import/parse`, `POST /api/v1/research/alphas/import/gates` | parse + gate receipts, E2 receipts | 01, 09 | T (+Q) |
| Register | `[UPGRADE] POST /authoring/registrations` → `[BASELINE] POST /api/v1/research/alphas/import/register` | canonical receipt / version, or existing version | — (Import facade) | T (+Q) |
| Previews, parity | `[UPGRADE] POST /previews` | preview refs | 01, 07 | T |
| Proposals | `[UPGRADE] POST /proposals/{pid}/apply`, `POST /proposals/{pid}/reject`, `POST /drafts/{did}/revisions` | checkpoint | 09 | T |
| Hypothesis | `[UPGRADE] POST /assessments`; `GET /profiles/{alpha_id}` (retrieval) | hypothesis, profile + findings | 10 | T |
| Comparability, prepare | `[UPGRADE] POST /experiments`, `POST /experiments/{eid}/plans`; `[BASELINE] GET /api/v1/research/runs/{id}/requested-spec` (baseline binding) | difference list, draft plan | `AN-BE-NEW` compiler, 02 | T (+Q) |

## 8. Frontend presentation contract and creative freedom

### 8.1 Fixed semantics

- Gate labels, order and count from the adapter; fail-closed; `SKIPPED` never summarised as passed; gate 7 is a heuristic, never a no-leakage certificate (§15.5); a WARNING is never an extra gate.
- Local advisory and native authoritative results look different and say so; `7/7` only from a native receipt on these bytes.
- `DRAFT` only with an `alpha_version_id`; before that “Workspace draft / Candidate / Not registered” (§4.1).
- Baseline and candidate previews distinguishable without colour; target previews dashed or dotted, never a fill; `Preview — not a QuantBT result`.
- No PnL, Sharpe or trade count; no `CONFOUNDED` pair compared.
- Binding lost is rebound by the user, never guessed. Typed absence never 0 / `-` / N/A.

- v5.0 P3 (UXB-T015): header wraps below ~1440 (CTA, composer kept); chart toolbar scrolls below ~630 px.

### 8.2 Free for the designer (§18.2)

Diff layout (split, unified, semantic), gate chip form, Problems grouping style, chart split, legend, Details placement, Expand form, palette within Portal tokens. Hi-fi word counts are measurements, not caps (§8.4).

### 8.3 Fixture views (`candidate` prop, default `clean`)

Header label `fixture:` (title `fixture views of this screen · not product states`); fixture views, not business states.

| Fixture view | State axes illustrated |
|---|---|
| `clean` | checkpoint `dr_0002` applied on 02; validation `NOT_CHECKED`; no gate receipt; local advisory ok |
| in-screen `checked` (after `Check candidate`) | validation `PASS`, receipt `gr_0004`; then `Review registration` → card, Approval pending |
| `problems` | validation `FAIL` (gate 2), gates 3–7 `SKIPPED`; proposal (fix) `PROPOSED`; preview stale last-good; binding lost |
| `agent` | hypothesis `PROPOSED`; source re-validated, preview reused; in-screen E2 parity `vt_0001` |
| `recover` | source changed (old receipts stale); comparability `CONFOUNDED`; matched plan; L7 |
| `registered` (v5.0 P2) | Registration `DRAFT` (`av_sma_regime_example_1_1_0`, Import receipt); gates `gr_0004`; parity `vt_0001`; editor read-only; next `Prepare experiment` |

Still missing: bytes already registered; no source; parse TTL expired.

### 8.4 Copy inventory — VERBATIM strings of the v5.0 P2 html

Html-unescaped; `<…>` = value composed by the script; `REG` = `av_sma_regime_example_1_1_0`. Every group MATCHES unless marked.

**Header** — MATCHES
- `Loop Map` · `Refine candidate` · strip `01 Start` `02 Write` `03 Refine` `04 Verify` `05 Read` `06 Next`
- chip = label of the last Activity row: `waiting for input` · `awaiting approval` · `fix proposed` (`problems`) · `review ready` · `registered`
- CTA `Check candidate` (`authoring.validate · parse + gates on the dr_0002 bytes · no source write`) · `Review registration` (`alpha.register_draft · review, then register the dr_0002 bytes as DRAFT · gates passed (gr_0004) · no evidence needed`) · `Prepare experiment` (`experiments.prepare · draft plan for REG · you approve compute on 04`) · `Fix problems`; inline reasons `gate 2 FAIL · import math line 3`, `confirm Register DRAFT in the card`
- `fixture:` (title `fixture views of this screen · not product states`) `clean` `problems` `agent` `recover` `registered` · `route signal_notional · 1h · admitted` (`capability view lives in 00 Loop Map`)
- identity (composed) `sma-regime-example · <dr_0002|dr_0003> · 1.1.0 · <workspace draft|BLOCKED · gate 2> · crypto-binance-1m · BTCUSDT 1h · pins fast 12 · slow 48 · gate 0.006 · notional 1000 · vol_len 24 · example pins · not tuned`; `sma-regime-example · 1.1.0 · REG · DRAFT · read-only · from dr_0002 · crypto-binance-1m · BTCUSDT 1h · example pins · not tuned` · `switch alpha · opens the workspace picker · this conversation stays with this workspace`
- picker `<head> · <workspace draft|BLOCKED|DRAFT · REG>` · `this workspace` · `sma-regime-example · 1.0.0 · example · registered · read-only` · `opens a child draft` (`the template dr_0001 was loaded from this example`) · `delta-rsi-polynomial-alpha · built-in · not editable in this loop` · `built-in` (`built-in alphas run in Backtest Loop only`) · `switching opens another workspace · drafts, preview and conversation stay with their alpha` · `Open Alpha Import` (`/research/quantbt/alpha-import`)

**Left panel, inspector** — MATCHES
- `Layers` `Tools` · `Market` `Study` `Sketch` `Target preview` `QuantBT` `Alpha` · `none` · `candles` `dataset · fixture` (`dataset · BTCUSDT 1h candles · fixture bars · synthetic`) · chips `BTCUSDT` (`BTCUSDT · this workspace`) `ETHUSDT` `SOLUSDT` (`built-in only · no receipt`) `1h` (`1h · this workspace`) `4h` `1d` (`resampled from 1m · published`)
- `SMA fast 12` `SMA slow 48` `source` · `mean_abs_return 24` `source · pane 2` / `source · stale · binding lost` · `dr_0003` `source · NOT_EVALUATED` · `signal_notional` `alpha · baseline` `alpha · candidate` `alpha · dr_0002` · group chip `stale` · `workspace draft` / `BLOCKED` / `DRAFT` · `Switch`
- titles `source · Indicators.sma · dr_0001 + dr_0002 · current` · `source · Indicators.mean_abs_return · dr_0003 · binding lost · not guessed` · `source · dr_0003 · NOT_EVALUATED · gate 2 FAIL`
- Tools `Library` `from source · 2 helpers` · `Indicators.sma` `on chart · price` · `Indicators.mean_abs_return` `candidate · pane 2` / `binding lost` · `portal library` `NOT_AVAILABLE` (`helpers come from the alpha source`) · `Browse library` · `sketch tools · drawing rail` (`author user · never engine data`)
- `Bar inspector` · `pinned` / `preview` / `stale` · `hover a bar` · `warmup` · `base <n> · cand <n>` · `<n> · dr_0002` · `v <n> · fixture` · trace `NOT_PUBLISHED` · execution `UNBOUND`

**Chart shell** — MATCHES
- toolbar, Symbol popover, TF menu, rail, legend, series, range bar: unchanged since v4.5, verbatim in the `839d7da` spec §8.4
- Library dialog: as v4.5 (`839d7da` spec); runs `UNBOUND · no run selected`; note `helpers are found by parsing the alpha source · plot binding is workspace metadata` DIVERGES (discovery does not bind; no VD-V50 id)

**Dock** — MATCHES
- `Alpha Editor — Python` · `Source` `Inputs` `Problems` / `Problems · 2` `Plots` `Console` · `gates`
- gate chips from the receipt `<k><✓|✗|–>`, titles `gate <k> · <name> · <state> · receipt <gr_id>`, `aria-label` `gate <k> <name> <state>`; names in the fixture receipts `contract-complete` `entrypoint-importable` `digest-unique` `parameter-space-sane` `determinism-declared` `data-contract-known` `no-lookahead-static-scan`; `SKIPPED (fail-closed)`; no receipt: one chip `NOT_RUN` (`no gate receipt for the dr_0002 bytes · names, order and count come from the receipt`)
- local chip `local syntax · ok · advisory` (`browser syntax check · advisory only · never counted as a gate · native gates come from the receipt` / `… · import math is valid Python · advisory only · the native gates decide (gate 2 FAIL)`)
- gate line `not checked · gates NOT_RUN · no receipt for the dr_0002 bytes` · `gr_0005 · dr_0003 · 1 PASS · 1 FAIL · 5 SKIPPED · all_pass false` · `gr_0004 · dr_0002 bytes sha256:7c41e9a0… · 7 PASS · all_pass true · expires 14:32Z · gate 7 heuristic` · selected `gate <k> · <name> · <state>` + `restricted loader: Import is not allowed (line 3) · QUARANTINED_ENTRYPOINT` / `heuristic, not a causality certificate` + ` · <gr_id>`
- toolbar `Check` (`authoring.validate · parse + gates on the dr_0002 bytes`, `already checked · gr_0004 on these bytes`, `registered bytes · checked by gr_0004 · read-only`, `gate 2 FAIL · apply the fix, then re-check`) · `Update chart` (`candidate preview already on chart`, `dr_0003 NOT_EVALUATED · chart keeps last-good dr_0002`) · `Review changes` (`opens the dr_0001 → dr_0002 diff in Source`, `opens dr_0003 in Source · line 3 marked`) · `runtime pack · alpha-source v1 · analyzer current · loader current` (`runtime pack · selected on 03 · alpha schema research.alpha-source.v1 · analyzer and loader packs current · the recipe and engine build resolve on 04`)
- Source `dr_0001 → dr_0002 · +<5> −<3> lines · 1.0.0 → 1.1.0` (+ ` · read-only · registered bytes · edits open a child draft` in `registered`) · diff glyph `−` · `dr_0003` lines 1–12 with `●` on `import math`
- Inputs `parameter` `grid` `baseline` `candidate` `run pin` / `dr_0002 last-good` `dr_0003` · `new` · `int_range 5–20 step 1` `int_range 24–80 step 2` `float_range 0.002–0.02 step 0.002` `fixed 1000` · `NOT_APPLICABLE` `NOT_EVALUATED` `fixed` · `gate 0.006 → 0.008 · from chart drag · step 0.002 · not applied` · `example pins · not tuned` · `selected by QuantBT UNBOUND` (`nothing selected · no run bound`)
- Problems `PENDING_CHECK` `Check has not run on dr_0002` · `FAIL` `gate 2 · line 3 · import math` · `import math` · `gates 3–7 SKIPPED (fail-closed) · register blocked → 409 RESEARCH_ALPHA_IMPORT_GATES_REQUIRED` · `PASS` `no problems · gr_0004 · 7 PASS on the dr_0002 bytes` · `WARNING` `line <6> · version 1.1.0 · semver · registry reason · not a gate` (`placeholder · native semver reason from the registry · drafts reserve no version`) + `proposed`
- Plots `binding is workspace metadata · source file unchanged` · `sma_fast` `sma_slow` `vol_gate` `signal_notional` · `Indicators.sma(close[:-1], fast) · price · quote` · `Indicators.sma(close[:-1], slow) · price · quote` · `Indicators.mean_abs_return(close[:-1], vol_len) · pane 2 · ratio` · `Indicators.mean_abs_return · pane 2 · helper renamed in dr_0003 · rebind, not guessed` · `entrypoint output · pane 3 · notional` · `bound` `candidate` `step` `stale` `stale · dr_0002` `BINDING_LOST`
- Console `published log only · source has no IO` · `preview · fixture <600> bars · warmup 96 · dr_0001 + dr_0002 · ok` · `parse · dr_0002 · NOT_RUN` · `parse · dr_0002 · src_7c41e9a0 · ok · expires 14:32Z` · `gates · NOT_RUN` · `gates · gr_0004 · 7 PASS` · `E2 parity · vt_0001 · <504> bars · 0 differ` · `register · REG · DRAFT · Import receipt` · `parse · dr_0003 · src_dr0003 · ok` · `gates · gr_0005 · dr_0003 · 1 PASS · 1 FAIL · 5 SKIPPED` · `preview · dr_0003 NOT_EVALUATED · last-good dr_0002 kept` · `plot binding · 1 lost · not guessed` · `run log · NOT_RUN · runs go through 04 Verify`

**Agent column** — MATCHES
- `Conversation` `Activity` `Context` · badge `<n>` · `Expand conversation · long-form answers, code and tables`
- `clean`: `agent · build` `14:21Z` `Candidate dr_0002 · 1.1.0 is the checkpoint applied on 02. It gives the volatility gate its own window, vol_len; SMA logic, close[:-1] and notional stay untouched.` · `Checkpoint` `dr_0002 · 1.1.0 · workspace draft` `APPLIED` · `from` `pp_0001 · applied on 02` · `adds` `vol_len` · `grid` `int_range 24–80 step 2` · `pin` `24 · example` · `preview` `ready on chart` · `gates` `NOT_RUN · Check candidate` / `gr_0004 · 7 PASS` · `Review changes`
- review card (after `Review registration`): `14:23Z` `Registration review for the dr_0002 bytes. Gates passed on these exact bytes and a DRAFT needs no evidence. Register only if this is the version you want.` · `Registration` `sma-regime-example · 1.1.0` `NOT_REGISTERED` · `bytes` `dr_0002 · sha256:7c41e9a0…` · `version` `1.1.0 · declared in the source` · `gates` `gr_0004 · 7 PASS · expires 14:32Z` · `parity` `vt_0001 · PASS · vol_len = slow` / `NOT_RUN · optional for a DRAFT` · `evidence` `none required for a DRAFT` · `scope` `registration only · no run, no activation` · `Register DRAFT` (`alpha.register_draft · same Import facade, gates and permissions · a repeated command returns the same receipt`) · `Cancel` (`closes the review · nothing registered`)
- `registered`: `14:24Z` `Registered REG · DRAFT from the dr_0002 bytes. No evidence was needed; the registered bytes are read-only from here. Next: prepare an experiment; compute is approved on 04.` · `Registration` `REG` `DRAFT` · `version` `1.1.0 · registered` · `from` `dr_0002 · sha256:7c41e9a0…` · `gates` `gr_0004 · 7 PASS` · `parity` `vt_0001 · PASS · vol_len = slow` · `receipt` `Import receipt · replayed false` · `evidence` `none required for a DRAFT` · `activation` `not on this screen` · `Prepare experiment` · `Branch to edit` (`opens a child draft · registered bytes stay immutable`)
- `problems`: `14:23Z` `Gate 2 failed (receipt gr_0005): line 3 imports math, and the restricted grammar allows no imports. Apply the fix below, then check again.` · `Drop import math` · `gate` `2 entrypoint-importable · FAIL` · `fix` `remove line 3 import · math.sqrt(x) → x ** 0.5` · `Apply fix` · `source edited while proposal pending · re-check required`
- ledger `changes · 1 applied · 1 proposed · checkpoint · dr_0003 · your edit` · `changes · 1 applied · checkpoint · dr_0002 · from 02` · `… · checkpoint · dr_0002 · registered as REG`
- `agent`: `you` `14:12Z` `The vol gate reacts too slowly in the first drawdown. Test that.` · `Three explanations fit the chart. I rank them by how cheap they are to separate on this binding.` · `Hypothesis test` `hy_0003` `PROPOSED` · `claim` `gate opens late because its window = slow (48) lags the move` · `rival 1` `gate is fine · entry filter is the slow part` · `rival 2` `the drawdown is a regime the alpha never handles` · `cheapest test` `parity check here at vol_len = slow, then vol_len 24 · same inputs` · `level` `E2 · semantics check` · `authority` `Target preview` · `cost` `1 preview · 0 new runs` · `Test this claim` (`runs the E2 parity check on this screen · vol_len = slow against dr_0001 · preview lane · nothing goes to QuantBT`) · `Find counterexamples` (`episodes where the claim fails · selection policy published · market.find_episodes`) · `14:14Z` chip `context stale` (`context stale · pinned source ref changed since the last preview · nothing runs until the bytes are re-validated`) `Context check: the pinned source ref changed since the last preview. I will re-validate the bytes before any plan.` · `14:16Z` `Source re-validated · bytes unchanged, same digest as the binding · preview reused. The parity check can run here.` · parity `14:17Z` `Parity check ran here: with vol_len pinned to slow, the candidate reproduces the baseline target bar for bar on the same inputs, warmup and loader.` · `E2 parity` `vt_0001` `PASS` · `scope` `dr_0001 vs dr_0002 at vol_len = slow (48) · fixture #96 → #599 · BTCUSDT 1h` · `compared` `<504> bars · target notional · 0 differ` · `tolerance` `exact · bar for bar` · `inputs` `same loader · warmup 96 · same pins` · `not covered` `vol_len 24 behaviour · other symbols and clocks · the live loader` · `lane` `preview lane · not a QuantBT result`
- `recover`: `Compare the candidate with the baseline run.` · `14:13Z` chip `source changed` (`source changed · preview on the old bytes ran · nothing on the new bytes · re-validate, then re-preview`) `The pinned source changed after the last preview; the last preview receipt is for the old bytes. Nothing ran on the new bytes. I re-validate before anything else.` · `14:15Z` chip `not comparable` (`not comparable · binding check ran · no comparison, no run · align the data snapshot, or ask a smaller question`) `Binding check ran. No comparison was made and nothing was run.` · `comparability` `CONFOUNDED` (`comparability code from the experiment compiler`) · `differs` `data snapshot ds_2024q3 vs ds_2024q4 · sizing notional 1.0 vs 1.5` (`published difference list · sizing = run binding scale, not the alpha parameter notional 1000`) · `same` `engine release · execution contract · fee profile` · `confounded by` `sizing changed with the source` · `next` `matched plan · same snapshot and sizing · compute approved on 04` · `Align and re-check` (`experiments.prepare · matched plan: baseline and candidate on ds_2024q4 with sizing 1.0 · existing runs never re-pinned · compute approved on 04`) · `Ask a smaller question` (`narrows the claim to the gate only`) · `14:16Z` `A metric gap between these two would not show the source change caused it. I will not read the baseline metrics until the binding matches.`
- Next `Next: check the candidate, then review registration` · `Next: review registration, then prepare an experiment` · `Next: confirm Register DRAFT in the card` · `Next: prepare an experiment → 04 Verify` · `Next: Apply fix, re-check` · `Next: run the parity check here, then check the candidate` · `Next: prepare the matched plan → approve on 04 Verify`
- Activity `earlier` `then` `now` · `fetching context` `dr_0002 checkpoint · pinned brief · pins` / `dr_0003 · your edits · line 3 · helper rename` / `retrieval · profile + 2 findings · 0.3 s` / `baseline run binding · 0.2 s` · `composing proposal` `Source change · Drop import math` · `computing preview` `baseline dr_0001 + candidate dr_0002` / `last-good · stale · from dr_0002` · `blocked by contract` `gate 2 · restricted loader: Import is not allowed (line 3)` · `validating source` `local syntax · ok · advisory · not a gate` / `parse src_7c41e9a0 · gates gr_0004 · 7 PASS` / `E2 parity · vt_0001 · 0 of <504> bars differ` / `digest match · 0.2 s` / `changed since preview · re-validated 14:13Z` · `waiting for input` `Check candidate` / `Review registration` · `awaiting approval` `Register DRAFT · registration scope` · `fix proposed` `Apply fix, then re-check` (after `blocked by contract`) · `registered` `REG · DRAFT` · `context stale` `re-validated` · `review ready` `hy_0003` / `vt_0001 · parity PASS` / `hy_0003 · not comparable`
- controls `Stop agent` `Pause` `Steer` `Resume` `Branch`, titles, `cancel run · NOT_AVAILABLE · Run Progress only`, `Receipts ›`: unchanged since v4.5, verbatim in the `839d7da` spec §8.4; new inline `Pause · no experiment yet · Steer · no experiment yet` (`recover`: `Pause · no experiment yet`) · `agent idle · nothing to resume`
- Context `brief` `pinned` · `source` `dr_0002 · 1.1.0 · sha256:7c41e9a0…` / `dr_0003 · 1.1.0 · sha256 NOT_PUBLISHED` / `dr_0002 · 1.1.0 · new bytes · sha256 NOT_PUBLISHED` / `REG · DRAFT · sha256:7c41e9a0…` · `run` `UNBOUND` (`nothing selected · no run bound`) · `pack` `alpha-source v1 · analyzer current · loader current` · `exposure` `preview only · fixture range read · holdout not read · per evaluation unit` / `baseline binding read · metrics not read · EXPOSURE_REQUIRES_REVIEW` (`exposure ledger · per evaluation unit · the baseline run's windows are not resolved here`) · other rows and titles unchanged since v4.5, verbatim in the `839d7da` spec §8.4
- chips `@chart` `@source` `@indicator` `@selected-range` `@hypothesis` with their titles: unchanged since v4.5, verbatim in the `839d7da` spec §8.4; `@run` (`@run · UNBOUND · nothing selected`) · `@window` (`@window · UNBOUND · no run selected · no windows`)
- popover: unchanged since v4.5, verbatim in the `839d7da` spec §8.4
- composer (agent column and Expand, one draft text; textarea name `Message`) `Ask about the chart, or describe a change to the draft…` · `Ask` `Build` · `Build does not run QuantBT by itself` · `Stop` (no title, VD-E6) · `Send` · `Actions · shortcuts for the conversation`
- Actions `Actions` · `shortcuts · the agent also understands plain requests` · nine rows as in the `839d7da` spec §8.4, one renamed: `Analyze this` (VD-V50-01-6; title keeps `analysis.execute`) · inline reasons (row text) `no baseline run yet` · `nothing kept` · `no plan yet` · `needs a registered version` (`registered`: `opens New Run with inherited context · you review the protocol · navigation.resolve`) · `recover` `not comparable · align the binding first` · `align the binding first · then the comparability check re-runs`

**Overlays** — MATCHES
- Expand `Conversation · expanded` · `Esc` · `×` (`close`) · `hy_0003` long text and table: unchanged since v4.5, verbatim in the `839d7da` spec §8.4 · `recover` `Two fields differ and they changed together, so a metric gap could come from the data snapshot, the sizing, or the gate. A matched plan runs the baseline and the candidate on the same snapshot ds_2024q4 and the same sizing 1.0, so the gate is the only difference; the existing runs stay as they are. You approve that compute on 04, where one E3 probe can answer.` + difference table unchanged since v4.5 · composer at the bottom + `Back to layout` (`closes the expanded view · draft text kept`)
- Details drawer: unchanged since v4.5, verbatim in the `839d7da` spec §8.4, except `alpha` `sma-regime-example · dr_0002 · 1.1.0 · workspace draft` · `engine` `runtime pack · alpha-source v1 · analyzer current · loader current` (`selected on 03 · the recipe and engine build resolve on 04 Verify`) · `parity` `vt_0001 · preview lane` (`E2 parity · vol_len = slow vs dr_0001 · fixture bars · exact`; `opens the parity receipt read-only · preview lane`) · titles `context.update · …`, `authoring.validate · …`, `preview.request · …`

**Footer** — MATCHES: `Preview — not a QuantBT result · FIXTURE BARS · synthetic · not crypto-binance-1m` · `source basis → docs/screens/03_refine_candidate.md`

Accessible names (not on-screen): the v4.4 `aria-label` set plus gate chips (`gate <k> <name> <state>`, `gates not run · no receipt`), the Expand composer `Actions` and the textarea `Message`.

### 8.5 Accessibility

v4.3 facts (AUDIT-v43, 1680 × 1000): landmarks banner / navigation / main; three `aria-modal` dialogs; focus to `Close` on open, Tab trapped, `Esc` returns focus; Activity (`activityRows`) in `aria-live="polite"`; gate chips are buttons; 0 unnamed buttons; reduced motion. Guide §8.5 adds: 1280 / 1440 / 1680 px with real fonts, zoom and keyboard (RV45-09, UXB-T015). v5.0 P2: gate chips carry an `aria-label` text equivalent and the gate line spells the counts; disabled reasons are visible text (dock toolbar keeps `title`); meaningful text uses ink-soft `#4e5a6e` (`#939db0` only on separators, placeholders, disabled strokes; token VD-V43-X-1 with Bobby). Open: composer `Stop` name (VD-E6).

## 9. Errors, recovery, cold entry, post-success

| Situation (guide §20, §6.4) | Ran | Did not | Next valid action | Mock |
|---|---|---|---|---|
| parse receipt TTL expired | earlier parse | gates on expired ref | re-parse the same bytes within quota; draft kept | ABSENT |
| gate failure | parse, gates up to the failure | later gates (`SKIPPED`), register | apply the fix, check again; candidate kept | [`problems`] MATCHES |
| grammar / route not admitted | parse | gates / register | keep design candidate; no bypass | ABSENT |
| semver conflict | gates | register | bump version in source (new digest) | placeholder `semver · registry reason` (CODEX wording) · **V1.1:** VD-V50-03-6 Bobby producer reasons; T renders |
| duplicate click Check / Register | one command | second receipt | same receipt (bytes already registered: section 3) | copy only (`a repeated command returns the same receipt`, `replayed false`) |
| source changed after preview / check | old receipts | anything on new bytes | re-validate, re-preview | [`recover`], [`agent`] MATCHES |
| comparability confounded | binding check | comparison, run | inspect difference, prepare matched plan, or narrow the question | [`recover`] MATCHES |
| binding lost; preview failed | parse; request | rebind; new layer | user rebinds; last-good `stale` | [`problems`] MATCHES |
| login expired; ACL revoked; stale deep link | — | new action | re-auth then reconcile; access-changed; choose valid context | ABSENT |

**Cold entry:** no source → picker / Create candidate, chat usable; registered version → read-only, branch on edit (section 2). ABSENT.

**Post-success:** gates PASS on exact bytes (+ E2 parity receipt) → CTA “Review registration”; after `alpha.register_draft` → `av_*` `DRAFT`, then “Prepare experiment” and 04 directly, no re-pin (UXB-T007). Bytes already held → canonical version, “Prepare experiment”. Mock: `gr_0004` → review card → [`registered`] MATCHES; bytes already held ABSENT.

## 10. Integration handoff and return context

- **Resolver (§8.3):** `workspace_id`, `target_key` `ai_native_refine`, `session_id`, `view_context_id`, `source_ref`, `return_target_key`; no code or prompt in the URL.
- **Entry:** exact accepted revision from 02 (or a registered version to branch); never source edited but unsaved.
- **Exit to 04:** registration lives on 03; 04 shows the registered version as a resolved binding. Hand-off: registered `alpha_version_id` with its Import receipt, or the exact draft + validation receipts for an `INCOMPLETE` plan; never gate receipts of other bytes (§3.2 Author → Experiment).
- **Alpha Import:** `Open Alpha Import` → `alpha_import` (`/research/quantbt/alpha-import`); registration on 03 goes through the same Import facade and keeps its gates and permissions (I12); no on-screen link yet (VD-F03-4).
- **Return:** `return_context_ref`; Back restores diff tab, selected gate, Problems and unsent composer text; dispatches nothing (UXB-T011).

## 11. Acceptance IDs and evidence requirements

Guide rows (§6 acceptance, §22–§23).

| Id | Guide | Scenario | Required result | Status | Mock | Evidence | Runtime |
|---|---|---|---|---|---|---|---|
| 03-A01 | §6.4 acc. 4 | candidate edits a kept definition | preserved defs / invariants checked | SPECIFIED | ABSENT | validation receipt | NOT_RUN |
| 03-A02 | §6.4 acc. 5 | no run created | no PnL anywhere | SPECIFIED | MATCHES | browser scan | NOT_RUN |
| 03-A03 | UXB-T005 · §23.2 | direct entry, no draft | inline create / picker | SPECIFIED | ABSENT | browser | NOT_RUN |
| 03-A04 | UXB-T007 · §23.2 | register, continue research | 04 directly, no re-pin | SPECIFIED | MATCHES (`Prepare experiment`) | browser + receipts | NOT_RUN |
| 03-A05 | UXB-T009 · §23.2 | switch alpha, late response | B never shows A | SPECIFIED | ABSENT | fault injection | NOT_RUN |
| 03-A06 | UXB-T011 · §23.2 | handoff to 04 + Back | diff tab, gate, composer kept | SPECIFIED | ABSENT | browser | NOT_RUN |
| 03-A07 | UXB-T013 · §23.2 | same selected scope | header / chat / Activity agree | SPECIFIED | MATCHES | fixture snapshot | NOT_RUN |
| 03-A08 | UXB-T015 · §23.2 | 1280 / 1440 / 1680, keyboard, contrast | CTA / composer kept | SPECIFIED | partial (contrast, inline reasons, Expand composer; sizes unmeasured) | browser | NOT_RUN |
| 03-A09 | UXB-T016 · §23.3 | local pass, native gates not run | no 7/7 shown | SPECIFIED | MATCHES (`local syntax · ok · advisory` + `NOT_RUN`) | fixture + browser | NOT_RUN |
| 03-A10 | UXB-T018 · §23.3 | proposal base conflict | CAS reject | SPECIFIED | ABSENT | Postgres | NOT_RUN |
| 03-A11 | UXB-T020 · §23.3 · §6.4 acc. 3 | edit registered version | read-only / branch | SPECIFIED | MATCHES | browser | NOT_RUN |
| 03-A12 | UXB-T021 · §23.3 · §6.4 acc. 2 | new bytes, old receipt | stale by dependency | SPECIFIED | MATCHES (`recover`) | fixture | NOT_RUN |
| 03-A13 | UXB-T022 · §23.3 | exact bytes registered | canonical version, no digest-unique pass | SPECIFIED | ABSENT | real Import | NOT_RUN |
| 03-A14 | UXB-T023 · §23.3 · §6.4 acc. 1 | register before evidence | allowed through gates / permission | SPECIFIED | MATCHES (`none required for a DRAFT`) | real Import | NOT_RUN |
| 03-A15 | UXB-T024 · §23.3 · §6.4 acc. 3 | semver conflict / duplicate source | native reasons; no invented `av_*` | SPECIFIED | partial (placeholder reason, CODEX) | real Import · **V1.1:** VD-V50-03-6 Bobby producer reasons; T renders | NOT_RUN |
| 03-A16 | UXB-T025 · §23.3 | parse TTL expired | re-parse within quota; draft kept | SPECIFIED | ABSENT | real Import | NOT_RUN |
| 03-A17 | UXB-T026 · §23.3 | `plots` in output v1 | rejection shown | SPECIFIED | ABSENT | real analyzer | NOT_RUN |
| 03-A18 | UXB-T029 · §23.3 | unknown fields / invalid unions | strict reject, no side effect | SPECIFIED | ABSENT | contract | NOT_RUN |
| 03-A19 | UXB-T036 · §23.4 | pair differs outside design | `CONFOUNDED` + difference list | SPECIFIED | MATCHES (`recover`) | fixture | NOT_RUN |
| 03-A20 | UXB-T077 / T078 · §23.6 | prefix perturbation; HTF / timezone | invariant; no leakage | SPECIFIED | ABSENT | real loader | NOT_RUN |
| 03-A21 | UXB-T082 · §23.7 | `close` vs `close[:-1]` binding | correct slice | SPECIFIED | MATCHES in copy (Plots) | real preview | NOT_RUN |
| 03-A22 | VS-B · §22.2 | `vol_len` candidate → E2 parity at `vol_len = slow` → Register DRAFT | exact .py + digest; parse / gate / register receipts; parity receipt with scope | SPECIFIED | MATCHES (`gr_0004`, `vt_0001`, `REG`) | real Import + loader | NOT_RUN |

Pack rows (re-numbered; old id in brackets). Evidence = built-in browser 1680 × 1000, console 0 errors, AUDIT of that version.

| Id | Scenario | Required result | Status | Mock | Evidence | Runtime |
|---|---|---|---|---|---|---|
| 03-T01 (T01) | load | `clean`; CTA `Check candidate`; identity unclipped; banner `+5 −3 lines · 1.0.0 → 1.1.0` | MOCKED | MATCHES | v2 | NOT_RUN |
| 03-T02 (T02) | read diff | the 5 story edits, 8 lines | MOCKED | MATCHES | v2 | NOT_RUN |
| 03-T03 (T03) | Inputs | `vol_len` `new`, baseline `NOT_APPLICABLE`; `selected by QuantBT UNBOUND` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T04 (T04) | Problems | `PENDING_CHECK · Check has not run on dr_0002` | MOCKED | MATCHES | v2 | NOT_RUN |
| 03-T05 (T05) | gate chip 7 | no receipt: one `NOT_RUN` chip; after Check `gate 7 · no-lookahead-static-scan · PASS · heuristic, not a causality certificate · gr_0004` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T06 (T06) | `Check candidate` | `1✓…7✓`; `gr_0004 · … · 7 PASS · all_pass true · expires 14:32Z`; CTA `Review registration` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T07 (T07) | hover chart | inspector updates; `base n · cand n` | MOCKED | MATCHES | v2 | NOT_RUN |
| 03-T08 (T08) | `problems` | `dr_0003 · BLOCKED · gate 2`; `Fix problems` disabled; gate 2 selected; baseline hidden; `stale · from dr_0002` | MOCKED | MATCHES | v2 | NOT_RUN |
| 03-T09…T12 | `problems` Source / Inputs (`dr_0003` lines 1–12, line 3 marked, `NOT_EVALUATED`); back to `clean`; text scan (no performance words, evidence labels, `AN-BE-`); `scrollWidth` 1680 | as 8.4 | MOCKED | MATCHES | v2 | NOT_RUN |
| 03-T13 (T13) | agent tabs | ledger rows; `source edited while proposal pending · re-check required`; `blocked by contract` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T14 (T14) | dock toolbar | `clean` Check on; `checked` Check off; `problems` Check off; no Run button; runtime pack label | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T15…T19 | Inputs / Plots / Console; picker 3 rows + footer; Tools, Layers; teal / grey chips; `problems` `BINDING_LOST` | as 8.4 | MOCKED | MATCHES | v3.1 / v3.2 | NOT_RUN |
| 03-T20 (T20) | `agent` | `clean` base; 4 messages; `hy_0003` 7 rows; chip `review ready` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T21 (T21) | `agent` Activity, Context | `Pause` `Steer` disabled + inline reason; exposure per evaluation unit | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T22 (T22) | `+`, `@source`, `Esc` | 5 enabled, 4 disabled with visible reasons (`needs a registered version`) | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T23 (T23) | `Expand`; close 3 ways | long text + 3-row table; composer + `Back to layout` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T24…T27 | `+` / `Expand` elsewhere; `recover` 4 messages and `CONFOUNDED`; `@hypothesis` 4 rows; `recover` Actions (`not comparable · align the binding first`) | as 8.4 | MOCKED | MATCHES | v4.0 / v4.1 / v4.4 | NOT_RUN |
| 03-T28 (T28) | `recover` Expand | long text (matched plan) + 5-row table | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T29 (T29) | `agent` vs v4.0 | adds `@hypothesis` only | MOCKED | MATCHES | v4.1 | NOT_RUN |
| 03-T30 (T30) | `agent` `Details ›` | `data`, `cutoff` `NOT_RESOLVED`; `engine` runtime pack; 2 receipt rows (+ parity) | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T31…T35 | `recover` Receipts (`superseded · …`, `ds_2024q4 · BTCUSDT 1h · candidate`); Esc order; retrieval row; no drawer entry in `clean` / `problems`; focus, trap, live Activity, 0 unnamed | as 8.4 | MOCKED | MATCHES | v4.2 / v4.3 | NOT_RUN |
| 03-T36 (T36) | v4.4 strings | align title and Expand agree (matched plan); `new bytes · sha256 NOT_PUBLISHED`; `problems` `14:23Z` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T37 | `agent` → `Test this claim` | card `E2 parity` `vt_0001` `PASS`, `0 differ`; drawer `parity` row | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T38 | `clean` → Check → `Review registration` → `Register DRAFT` | review card, chip `awaiting approval`, then `registered` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T39 | `registered` | `REG · DRAFT · read-only`; banner read-only; CTA `Prepare experiment`; chip `registered` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T40 | every view | `fixture:` label; chip = last Activity row; local advisory chip; `@window`; no `NOT_PUBLISHED` for a missing run | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T41 | URL `#<view>` | `#<view>` fragment opens that fixture view; unknown values fall back to the prop | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 03-T42 | §23.7 UXB-T099 imported SMA real E2E (P3 mapping) | real importer receipts | SPECIFIED | NOT_APPLICABLE_HIFI (fixture receipts) | real Import (codex, QA) · **V1.1:** T runs, Bobby accepts | NOT_RUN |

## 12. Changelog and superseded rules (non-normative)

Full pre-v5.0 text: git commit `839d7da`, `docs/screens/03_refine_candidate.md` and `docs/flows/F03_refine_candidate.md`.

- Versions v1–v4.5 in git; v5.0: twelve sections, F03 merged, guide §6.4. Measured closed words (not caps): `agent` 526, `recover` 520 (v4.4).
- v5.0 P2 (2026-10-16): drawn VD-V50-03-1 … 03-7, 03-9 (`registered` only), 03-10, 03-11, RV45-04, X-1 … X-5, X-7 … X-10, `fixture:` (00-3); `#939db0` 48 → 9 lines. Removed: `demo:`; `CANDIDATE` / `CANDIDATE · 7/7`; `Run with QuantBT` (header, dock, 3 titles, Activity, Next); `parse + 7 gates on dr_0002` (+ `· already 7/7`); `not checked · 7 gates NOT_RUN`; `7 of 7 PASS · all_pass true · gate 7 heuristic`; `no problems · 7 of 7 PASS on dr_0002`; `gates · dr_0002 · 7/7 PASS`; `version 1.1.0 already used by dr_0002 — bump before register · not a gate`; the `clean` proposal card (`Source change` `vol_len · own gate window`, `Apply`, `Reject`) and `checkpoint · dr_0001 · undo available`; `creates the experiment plan on the next screen · nothing runs yet`; `The plan can be built.`; `pins ds_2024q4 on the baseline …`, `Aligning the baseline …`, `align snapshot and notional · then E3 probe on one window`; all `→ 04 Verify` Next lines except two; `@fold · fixed window · no folds`; `@run · NOT_PUBLISHED · no run bound`; `selected by QuantBT NOT_PUBLISHED`; `preview only · holdout untouched`; drawer `engine` `NOT_RESOLVED`; `Analyse with code` (2 rows); `problems` chip `awaiting approval` (now `fix proposed`, Proposal axis, coordinator decision; `awaiting approval` stays Approval-only, VD-V50-X-3); `authoring.validate_candidate`, `research.resolve_context`, `workspace preview` titles; `disabled · no evidence`; `§7.3`.
- v5.0 P4 follow-up 4 (2026-10-16): guide double-check closure: §6 comparability lists of §12.4, VD-V50-03-10 (03_BE §4.11).
- v5.0 P4 follow-up 3 (2026-10-16): chart `localization.locale` `en-US`.
- v5.0 P3 (2026-10-16): §8.1 responsive fixes; `comparability` → `CONFOUNDED` (guide §12.4; A-10); see `docs/05_ACCEPTANCE.md`.
- Still open: bytes-already-registered and parse-TTL views (VD-V50-03-9 rest), no-source cold entry, Problems grouping, semantic diff, suite version / receipt times in the drawer, semver wording (03-6 CODEX), `Stop` name (VD-E6).
  - V1.1: no-source cold entry is REQUIRED_BY_V11 §16.3.
- 2026-10-22 · V1.1 ownership update (thanhvuong) · owner remap; §3 current behaviour wins over this changelog.

**Decisions touching this screen** (from `03_BACKEND_DEPENDENCIES.md` §4)

| id | decided | status |
|---|---|---|
| `VD-V50-03-1` … `03-5`, `03-7`, `03-9` (`registered`), `03-10`, `03-11`; `VD-V50-X-1` … `X-5`, `X-7` … `X-10`; `VD-V50-00-3` (label) | guide v1.1 adoption on 03 | drawn v5.0 P2 |
| `VD-V50-03-6` | semver wording | CODEX; placeholder drawn v5.0 P2 · **V1.1:** Q (+T): Bobby producer reasons; T renders |
| `VD-V50-X-6` | word counts are measurements | accepted |
| `VD-V50-01-6` | `Analyze this` on 01–06 | drawn v5.0 P2 |
| `OD-3`, `OD-4`, `VD-V31-X-1`, `VD-V32-X-1`, `VD-V40-X-2` | no helper set in grammar; preview location; `Focus`; alpha switch; `E0 … E5` | open (OWNER) |
| `VD-E5`, `VD-V40-03-4` | chip tones for one label | superseded by X-3 tones (v5.0 P2) |
| `VD-E6`, `VD-F03-4` | `Stop` title; `alpha_import` link | open |
| `VD-F03-1`, `VD-F03-2` | per-gate `NOT_RUN`; adapter gate labels | resolved v5.0 P2 (receipt-driven chips) |
| `VD-03-1` | `BLOCKED · gate 2` kept; `CANDIDATE · 7/7` | `BLOCKED` kept (gate from the receipt); 7/7 superseded |
| `VD-B3`, `VD-B7`, `VD-V31-03-2` | failure fixed at gate 2; `Run with QuantBT` after 7/7 | superseded by VD-V50-03-1 / 03-2 |
| `VD-V43-X-1`, `VD-V43-X-2`, `VD-V43-X-3` | mute token, tablet, headings | open (OWNER); X-10 drawn |
| `VD-V33-X-1`, `VD-V40-03-3`, `VD-V40-X-1`, `VD-V41-X-1`, `VD-V42-X-1` | word caps | closed: measurement only (X-6) |
| `VD-E1`, `VD-03-2…4`, `VD-V31-03-1/3…6`, `VD-B1`, `VD-B2`, `VD-B4…6`, `VD-F03-3`, `VD-V32-03-*`, `VD-V33-03-*`, `VD-V33-X-2`, `VD-V35-X-1`, `VD-V40-03-1/2`, `VD-V41-03-1/3/8`, `VD-V42-03-1…4`, `VD-V42-05-7`, `VD-V43-X-4/5`, `VD-V44-X-2/3`, `VD-V44-03-1` | earlier pack decisions (rows in the `839d7da` spec) | accepted / resolved v1–v4.4 |
