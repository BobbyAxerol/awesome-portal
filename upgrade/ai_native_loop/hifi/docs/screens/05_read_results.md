# SPEC 05 · Read Results — current definition (v5.0)

| Item | Value |
|---|---|
| Status | SPECIFIED (guide v1.1) · MOCKED (hi-fi v5.0 P2; v4.5 html sha256 `e9262baf9c366e88` at 839d7da) · IMPLEMENTED: none · QUALIFIED: none |
| Baseline | guide v1.1 `AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` sha256 `be754e69b7a53935` §6.6; guide V1 (B02) §3.3, §9.2, §9.4, §12.2, §19.3, §19.5, §20.1, §20.3; v4.5 pack commit `839d7da` |
| Owners | Bobby (owner), codex (backend authority), Claude Fable (frontend / UIUX), opencode (contract bridge) · **V1.1, supersedes the P4 list:** Bobby: owner, provider bridge, QuantBT; thanhvuong: AI Native FE and domain BE; V11 §2.1 |
| Contract refs | guide §6.6, §5.1–5.5, §7.2, §11.2 (sessions snapshot/events, messages, experiments read, reviews, observations, assessments, decisions, profiles, navigation), §11.5 `EvidenceRef`, §11.6, §12.4–12.5, §14.1, §14.4, §14.5, §17.1–17.4, §27 C05 · C06 · C08; AN-BE-06, AN-BE-08, AN-BE-09, AN-BE-10, AN-BE-01 / AN-BE-07, `AN-BE-NEW (codex to number)` experiment compiler (comparability) · exposure ledger (03_BACKEND_DEPENDENCIES.md §1) · **V1.1:** owners per OWNERSHIP_AND_GAPS §3 |
| Route / target key | `/research/quantbt/ai-native/read` · `ai_native_read` (mounting proposal, 04_PORTAL_WIRING.md §2; not deployed) |
| Loops | L5 Review (primary), L7 Recover; enters from L4 Experiment or existing Research screens, hands off to L6 Iterate (06) and Evidence Hub / Compare / Lineage (guide §3.1) |

## 1. User goal and non-goals

**Goal (guide §6.6).** Answer the research question with evidence, not with a metrics dashboard: what was asked, what ran / was reused / was skipped, what the published evidence says with its source, what to keep, what limits and rival explanations remain, and which next test separates them. Raw evidence stays readable when the model provider fails.

**Non-goals.**
- No claim ranking or upgrade; claims never exceed the source (I13).
- No fold, OOS or WFO claim from fixed windows (RV45-06).
- No recomputation of canonical metrics, equity or trade ledger from sampled series; deltas are `DERIVED_ANALYSIS` with method and refs (§14.4).
- Lanes and revisions are never mixed (§6.6 Evidence panel, UXB-T062 / T063).
- No implicit "latest run of the alpha" (§6.6 Entry).
- Retry review never reruns QuantBT (§6.6, C08).
- Decisions are accepted on 06, not here; this screen proposes observations, assessments and decision drafts (RV45-03).
- No copy of Evidence Hub, Compare or Replay: they open through the resolver.
- The hi-fi shows no performance numbers (pack rule); the product shows published values only through the C06 union.

## 2. Entry points and minimum context per action

| Entry | Comes from | Minimum context (§4.3) | When missing |
|---|---|---|---|
| Discuss this run | Run Library (§14.5), card `ai-native-read` via `/research/quantbt/runs?to=ai_native_read` | run ref, source binding, return context | inline run / experiment picker; never the latest run |
| Experiment finished | 04 `Next:` line, strip `05 Read` | `experiment_ref`, `plan_revision`, selected node | readout of what exists; pending nodes typed |
| Explain this finding | Evidence Hub | metric / claim ref + run / lane / revision + scope | resolver rejects mixed refs |
| Investigate this difference | Compare | both runs, compared fields, comparability context | comparison shown as `INSUFFICIENT_BINDING` until refs resolve |
| Discuss parameter behavior | Search / Freeze | fold / window, selection authority, parameter refs | per-fold selection never shown as a global θ (UXB-T065) |
| Review this branch | Lineage | explicit source / attempt refs, research relation scope | lands on 06 `ai_native_next` (`04_PORTAL_WIRING.md` §8.4); 05 only reads the evidence that branch cites; registry `supersedes` is not a research parent (UXB-T072) |
| E1-only readout | 01 / 02 analysis | `analysis_id` | no canonical run is invented |
| Cold / stale link | strip, breadcrumb, old link | Actor + Research intent | picker; chat usable; evidence readiness `UNBOUND` |

Per-action minimum binding: §5 Prerequisites (`reviews.request` needs authorized evidence / analysis refs and the claim / exposure scope, not a new alpha or compute grant, §11.4).

## 3. Current behavior: primary and alternate paths

**Primary path (guide §6.6 Luồng); hi-fi v5.0 P2 view in brackets; strings in §8.4.**

1. **Resolve selected scope.** Dock line `run_p17_probe_7f2a` + lane select (accessible name `Evidence lane`) + window chip; Context `run`, `lane`, `evidence`; `@run`, `@window` chips. MATCHES. `[recover]` dock reads `Pinned to run run_p17_probe_7f2a · A w1` (UXB-T014; v5.0 P2 drawn).
2. **Load requested-spec + outcome.** Band `QuantBT window · 2024-02-01 → 2024-03-31 UTC · declared`; run `SEALED`. MATCHES. `[recover]` band label follows the window chip: `QuantBT window · w1 · declared · drawn on fixture bars` (VD-V50-05-4, drawn).
3. **Fetch evidence for the exact lane / revision.** `[historical]` cells `PENDING_RUN_EVIDENCE`; `[available]` (new) C06 `PRESENT` shapes; `[current-source]` `409 RESEARCH_CURRENT_SOURCE_CONFLICT` + `PENDING_RETENTION`, band and QuantBT layers hidden. Header chip, Activity, Console and `@run` say readable only in `[available]` / `[recover]` (RV45-01, VD-V50-05-1: drawn).
4. **Comparability.** `[recover]` `pair` `A w2 × B w2 · CONFOUNDED`. MATCHES §12.4. `[agent]` has no comparability row (VD-V42-05-4): ABSENT.
5. **Agent review.** `[agent]` `ex_0001 · outcome summary · not a review` with review `WAITING_EVIDENCE` (VD-V50-05-5, drawn). `[available]` critic pass → `review ready`. `[recover]` `provider unavailable` → review `FAILED_PROVIDER`, `Retry review` with no compute. MATCHES (UXB-T058).
6. **Observation → assessment → decision proposal.** `Save lesson` records `fd_0003` (`tested_by_run`); `fd_0004` keeps `motivated_by_finding fd_0003` and `assessment INCONCLUSIVE · w2 pair confounded · rival 1 open` (no `contradicts` edge without discriminating refs); `[available]` `assessment INCONCLUSIVE · one window, no rival separated`; `@hypothesis` shows `review · PROPOSED` beside the assessment status. MATCHES (RV45-03, §17.4); decision continues on 06.

**Complete readout (§6.6 Readout bắt buộc) against the hi-fi.**

| Readout item | `[agent]` `ex_0001` | `[recover]` `fd_0004` + Expand | `[available]` readout | Mock |
|---|---|---|---|---|
| original question | `question` | ABSENT | `question` | partial |
| scope / selection | `ran`, window chip | `windows`, window chip, pinned dock | `scope` | MATCHES |
| ran / reused / skipped | `ran`, `counts` | table + `counts` `planned 6 · reused 2 · admitted 3 · not started 0 · skipped 1` | `ran` | MATCHES |
| sourced results (C06) | `supports` `PENDING_RUN_EVIDENCE` | dock `PRESENT` cells | `sourced` `TRADE_COUNT <value> regimes · ev_p17_7f2a_r1` | MATCHES |
| strengths to keep | `keep` | ABSENT | `keep` | partial |
| limits / confounders | `undistinguished`, `exposure` | `diagnosis`, `pair`, `failed` | `limits` | MATCHES |
| competing hypotheses | `undistinguished` `rival 1` | `assessment`, `@hypothesis` rivals | `rivals` | MATCHES |
| next test with reason | `next` | final message | `next` | MATCHES |

**Evidence panel distinctions (§6.6).** run still running: ABSENT · terminal run, evidence pending: `PENDING_RUN_EVIDENCE` MATCHES · evidence available: `PRESENT` MATCHES (`[available]`, `[recover]`) · source does not publish the metric: `NOT_PUBLISHED` (`claim_family`, `certification`) MATCHES · not applicable: `NOT_APPLICABLE · fixed windows` (`decay`, `WFO equity`) MATCHES · lane conflict: `409` MATCHES · read permission denied: ABSENT.

**Alternate paths.**
- **B1 · Lane switch**: lane select or `Read historical lane`; the agent never carries the finding across lanes. MATCHES.
- **B2 · Provider outage at review**: evidence stays readable; `Retry review` creates a new review attempt, zero runs. MATCHES.
- **B3 · Skipped node**: `B w1` `SKIPPED · binding failure` `NOT_RUN`, reason kept (§12.7); reuse counted apart: `2 reused · 3 admitted · 1 skipped`, canonical `6 · 2 · 3 · 0 · 1` (§12.5). MATCHES.
- **B4 · E1-only readout**: ABSENT.
- **B5 · New evidence revision**: old review `STALE`, revisions compared explicitly. ABSENT.
- **B6 · Modelled replay**: card `Open replay`, toolbar `Replay`. MATCHES semantics; the two point at different targets (Execute Replay vs `opens Run Progress`): DIVERGES (VD-F05-3).
- **B7 · Compare matched runs**: `Open in Compare` disabled `one run bound · Compare needs two`. MATCHES for one run; DIVERGES `[recover]` where several runs are bound.
- **B8 · Open Search / Freeze / Split**: ABSENT.

## 4. State transitions and shared projection selectors

| Axis (§5.1, §17.4) | Values | Hi-fi today |
|---|---|---|
| Run | native Research status, never re-mapped | `SEALED` |
| Evidence readiness | `UNBOUND` (no run selected) · `PENDING` (run exists, native `PENDING_RUN_EVIDENCE`; never back to `UNBOUND`) · `AVAILABLE` · `PARTIAL` · `UNAVAILABLE_IN_LANE` (`409` + `details.lane_state`) · `SOURCE_CONFLICT` (Hub vs series revision, UXB-T063) | `PENDING` (`[historical]`, `[agent]`), `AVAILABLE` (`[available]`, `[recover]`), `UNAVAILABLE_IN_LANE` (`[current-source]`), stated in Context `evidence`; `UNBOUND`, `PARTIAL`, `SOURCE_CONFLICT` not drawn |
| Review | `NOT_REQUESTED` · `WAITING_EVIDENCE` · `GENERATING` · `READY` · `FAILED_PROVIDER` · `STALE` | `WAITING_EVIDENCE` (`[agent]`), `review ready` (`[available]`), `provider unavailable` (= `FAILED_PROVIDER`) then `review pending` (`[recover]`) |
| Proposal | `PROPOSED` · `ACCEPTED` · `REJECTED` · `STALE` · `SUPERSEDED` | `proposed` on the finding card |
| Assessment | `PENDING` · `INCONCLUSIVE` · `SUPPORTED_IN_SCOPE` · `CONTRADICTED_IN_SCOPE`; AI draft keeps `review_status=PROPOSED` beside `evidence_status` | `INCONCLUSIVE` (`fd_0004`, `[available]`), `PENDING` (`@hypothesis` in `[agent]`) |
| Task (agent) | `RUNNING`, `WAITING_INPUT`, `PAUSED`, `STOPPED`, `COMPLETED`, `FAILED` | five controls; `Pause` disabled `[recover]` |

**Selected scope.** One read model per `session_id + view_context_id`: `run_id`, `lane`, revision (ETag `p13h1_…`), window / fold / selection ref, and for batches `experiment_id`, `plan_revision`, node; plus `snapshot_revision` / `event_cursor`. Header chip (= last Activity row), header CTA, chat cards, Activity, Context, dock Results, window band, Layers `QuantBT`, Console, the `@run` popover and Actions disabled reasons read the same revision (RV45-01; v5.0 P2 drawn). A pinned Results panel says `Pinned to run …` (UXB-T014; `[recover]`).

**Invalidation (§5.4).** Lane or revision change → findings bound to the other lane go stale or open their own scope, original provenance kept; new evidence revision → review `STALE`; ACL revoke → reads and model context filtered, no leak through summaries; colour / pane → chart scene only.

**State readable in words (§5.5).** `[historical]` last Activity row: `run_p17_probe_7f2a sealed · historical lane pending · review waits` (header chip `waiting for evidence`). Never `results available` beside pending cells (pack pitfall kept).

## 5. Actions: effect, prerequisites, approval, receipt, retry

Header CTA, card button and drawer link that open the same target call the same `navigation.resolve` with the same refs (§5.3); no model-made href (§6.6 Actions).

| Label (hi-fi) | action_id (§7.2) | effect_class | Prerequisites | Approval | Receipt | retry_class | Disabled reason_code · inline text |
|---|---|---|---|---|---|---|---|
| header `Open in Evidence Hub`, card `Open in Evidence Hub`, drawer `open ›` on `evidence A w1` / `A w2` / `B w2` | `navigation.resolve` (`evidence_hub`) | READ_AUTHORIZED (navigate) | run + lane + revision authorized | — | target + `return_context_ref` | `READ_RETRY` | lane not published (`evidence pending · lane not published`) |
| card `Open replay`, toolbar `Replay` | `navigation.resolve` (`execute_replay`) | READ_AUTHORIZED (navigate) | run with published modelled events | — | target | `READ_RETRY` | — (toolbar has no handler today) |
| dock `Open in Compare` | `navigation.resolve` (compare) | READ_AUTHORIZED (navigate) | two comparable run refs | — | target + comparability context | `READ_RETRY` | `one run bound · Compare needs two` |
| (absent) Open Search / Freeze / Split | `navigation.resolve` | READ_AUTHORIZED (navigate) | protocol run with those surfaces | — | target | `READ_RETRY` | ABSENT (VD-V50-05-7) |
| (absent) View protected holdout | `evidence.view_protected` (proposal; 03_BE item 33) | READ_AUTHORIZED | one evidence scope + its own exposure consent (§17.7) | per-action consent, never the whole conversation | exposure-ledger entry | `READ_RETRY` | ABSENT (VD-V50-05-8) |
| lane select, `Read historical lane` | view-context change (`context.update`) | none (view state) | lane readable | — | new view context | `READ_RETRY` | current-source `409` typed, no fallback |
| composer `Send` (Explain finding), `@run` / `@fold` / `@hypothesis` / `@experiment` | `conversation.send`, `context.update` | CHAT / READ_AUTHORIZED | evidence refs authorized | — | turn receipt | `IDEMPOTENT_COMMAND_RETRY` | grey chip = not applicable (`@fold · fixed window · no folds`) |
| `Retry review` | `reviews.request` (`POST /reviews`) | ANALYZE_BOUNDED (model attempt, zero runs) | authorized evidence refs + exposure scope | — | new review attempt, zero QuantBT runs (C08) | `IDEMPOTENT_COMMAND_RETRY` (per attempt key) | provider still down → attempt `FAILED_PROVIDER` |
| `Save lesson` (guide: Save observation) | `POST /observations` | PROPOSE_CHANGE | typed value / absence + refs + scope | — | observation candidate | `IDEMPOTENT_COMMAND_RETRY` | unsourced number blocked (§6.6 Acceptance) |
| (absent) assessment draft | `POST /assessments` | PROPOSE_CHANGE | hypothesis, observations, rivals | — | versioned assessment | `IDEMPOTENT_COMMAND_RETRY` | pending evidence → `PENDING` only |
| `Next: open evidence → 06 Next`, strip `06 Next` (Review decision) | `navigation.resolve` (`ai_native_next`) | READ_AUTHORIZED (navigate) | evidence / assessment refs | — | target | `READ_RETRY` | — |
| Actions `Test this claim` · `Quick QuantBT probe` · `Run this batch` (Propose next experiment) | `experiments.prepare` → 04 | PREPARE_EXPERIMENT | refs for a partial plan | approval on 04 | plan revision | `RECOMPILE_REQUIRED` | `claim already tested`, `run sealed · evidence pending` / `probe already run · propose a new test on 04`, `batch finished · evidence pending` / `no batch on this run`, `claim tested`, `no open question`, `batch finished` |
| Actions `Send to full verification` | `navigation.resolve` (New Run pre-bound) | READ_AUTHORIZED (navigate) | evidence published | protocol reviewed by the user | target | `READ_RETRY` | `evidence pending · the run has not published results` (enabled when evidence is available) |
| Actions `Analyze this` · `Find counterexamples` · `Compare with baseline` · `Keep this, try another direction` | `analysis.execute` · `market.find_episodes` · comparability read · `tasks.control` branch | ANALYZE_BOUNDED · READ_AUTHORIZED · task control (§7.3) | per tool (§11.4) | quota | per tool | `READ_RETRY` / `IDEMPOTENT_COMMAND_RETRY` | — |
| `Stop agent` · `Pause` · `Steer` · `Resume` · `Branch` | `tasks.control` | task control (§7.3) | as 04 | — | applied-control receipt | `IDEMPOTENT_COMMAND_RETRY` | `batch finished · no unstarted children to pause`; legacy `agent idle`, `nothing to resume` |
| `cancel run` | `research.cancel_run` | — (Research authority, §7.3; not an agent class) | — | — | — | — | `cancel run · NOT_AVAILABLE · Run Progress only` |
| dock `Check` · `Update chart` · `Review changes` · `Run with QuantBT` | none on this screen | — | — | — | — | — | `sealed evidence · nothing to check`, `sealed evidence · chart changes start in 06 Next`, `sealed evidence is read-only · no pending change`, `runs go through 04 Verify` |
| `Details ›`, `Receipts ›` | none (view state) | none (view state) | — | — | no compute | — | — |

v5.0 P2: Actions and drawer titles name the `action_id` / endpoint of this table (`POST /observations`, `context.update`, `GET /experiments/{eid}`, VD-V50-X-8); dock toolbar buttons and `Open in Compare` keep title-only reasons (chart-shell chrome, X-2 exception). P4 follow-up 4: `effect_class` uses the guide §7.1 vocabulary only (see 04 §5 note); `Send` retries as `IDEMPOTENT_COMMAND_RETRY`.

## 6. Data fields: authority, schema, absence, freshness, units

Every number on a card or cell is a C06 value: `PRESENT` {`metric_id`, `value_decimal` string, `unit`, `evidence_ref`} or `PENDING` / `NOT_PUBLISHED` / `NOT_APPLICABLE` {`metric_id`, `native_reason_code`, `source_ref`}. `PRESENT` with `value_decimal: "0"` is valid; `PENDING` with a value is rejected. Freshness, lane and revision come from the ref, never from the value.

| Field (hi-fi wording) | Authority (§2.2) | Schema | Absence | Freshness | Unit / mono |
|---|---|---|---|---|---|
| `sharpe`, `max_drawdown_fraction` | QuantBT + persisted evidence | `GET /api/v1/quantbt/runs/{id}/evidence` `metrics[]` → C06 | `PENDING_RUN_EVIDENCE` | revision ETag | decimal string + unit; hi-fi `PRESENT · <value> ratio` / `PRESENT · <value> fraction` + ref (placeholder, never a number) |
| `TRADE_COUNT · regimes` | same | C06 | as above | revision | count of position regimes, never fills (UXB-T067); hi-fi `PRESENT · <value> regimes · ev_p17_7f2a_r1` |
| `decay` | `fold_verdicts[].decay` | C06 | fixed window → `NOT_APPLICABLE · fixed windows` with native reason in `title` | revision | — |
| `WFO equity` (v4.5 `equity / folds`) | Hub per-fold series ≤ 192, sampled | series ref | fixed run → `NOT_APPLICABLE · fixed windows` | revision | render only, never recomputed (UXB-T068) |
| `claim_family`, `certification` | evidence `claims` | native claim family | `NOT_PUBLISHED` | revision | never upgraded |
| lane, revision | `read_authority` `PORTAL_PERSISTED_RESEARCH`, ETag `p13h1_…` | `EvidenceRef` (§11.5) | `409 RESEARCH_CURRENT_SOURCE_CONFLICT` + `details.lane_state` ∈ {`PENDING_SOURCE`, `PENDING_RETENTION`, `NOT_RETAINED_LEGACY`, `NOT_RETAINED_TERMINAL`} | ETag | mono |
| window band, window chip | `GET /api/v1/research/runs/{id}/requested-spec` | window ref (not fold) | `UNBOUND` before a run | declaration | UTC bar times |
| `notional unit`, `fill timing` | source basis [SUY RA] | — | `not measured · inferred`, `SAME_CLOSE · inferred` | — | not verified facts (§14.2) |
| readout (`ex_0001`), finding (`fd_0003`, `fd_0004`) | review service / research metadata | Observation (§17.4): assertion + typed value / absence, refs, method, scope | value missing → typed absence | evidence revision | — |
| assessment, relations (`tested_by_run`, `contradicts_hypothesis`, `motivated_by_finding`) | research metadata | Assessment status (§17.4), relation edge with same scope / refs | `PENDING` | profile revision | — |
| review state | review service | §5.1 Review axis | `NOT_REQUESTED` | attempt id | — |
| comparability `CONFOUNDED` | experiment compiler | §12.4 + difference lists | `INSUFFICIENT_BINDING` | plan revision | — |
| derived deltas (none drawn) | AI Native | `DERIVED_ANALYSIS` + method + refs (§14.4) | typed absence | inputs' revisions | labelled derived |
| exposure (`w1 w2 read · holdout not read · per evaluation unit`) | exposure ledger | `exposure_ref` per evaluation unit | `EXPOSURE_REQUIRES_REVIEW` | revision | — |
| usage (`6.2k in · 1.9k out · 5 tool rounds`) | resource governor | usage receipts | — | as_of | all `example · not measured` |

Typed absences on this screen: `PENDING_RUN_EVIDENCE`, `NOT_APPLICABLE`, `NOT_PUBLISHED`, `PENDING_RETENTION`, `NOT_PERSISTED`, `NOT_RESOLVED`, `NOT_RUN`, `not measured · inferred`; never `0`, `-` or `N/A`.

## 7. Backend calls and events

| Step | Call | Event / snapshot field consumed | AN-BE | Owner V1.1 |
|---|---|---|---|---|
| open / resume | `[UPGRADE]` `GET /sessions/{sid}/snapshot`, `GET /sessions/{sid}/events` | `selected` scope, evidence readiness, review state, `available_actions` | 09 | T |
| run picker | `[BASELINE]` `GET /api/v1/quantbt/runs` | exact run refs, stable paging | — | T (+Q) |
| scope + declaration | `[BASELINE]` `GET /api/v1/research/runs/{id}/requested-spec`, `/progress` | window, native status | 08 | T (+Q) |
| evidence | `[BASELINE]` `GET /api/v1/quantbt/runs/{id}/evidence`, `/evidence/series` | `metrics[]`, `claims`, lane, ETag | 08, 10 | T (+Q) |
| batch outcome | `[UPGRADE]` `GET /experiments/{eid}` | node outcomes, counts, comparability | compiler (NEW) | T |
| replay, split / search / freeze | `[BASELINE]` `GET /api/v1/quantbt/runs/{id}/execute/replay`, `/split`, `/search`, `/freeze` | modelled events; fold / window semantics | 08 | T (+Q) |
| lineage, compare | `[BASELINE]` `GET /api/v1/research/alphas/{id}/lineage`, `/compare` | relation scope, compared fields | 10 | T (+Q) |
| review | `[UPGRADE]` `POST /reviews` | review attempt, never an engine run | 09, 10 | T (+P) |
| observation / assessment / decision draft | `[UPGRADE]` `POST /observations`, `POST /assessments`, `POST /decisions`; `GET /profiles/{alpha_id}` | validated records, profile revision | 10 | T |
| chat | `[UPGRADE]` `POST /sessions/{sid}/messages` | turn receipt | 09, 05 | T (+P) |
| navigation | `[UPGRADE]` `POST /navigation/resolve`; `[BASELINE]` `GET /api/v1/research/journey` | target + `return_context_ref` | — | T (+Q) |
| chart | `[UPGRADE]` `GET /market-context/{ref}/bars`, `POST /previews` | bars aligned to the run dataset revision, preview refs | 06, 01, 07 | T |

Retrieval for the agent is structured first (exact run / metric / revision), then relationships, then lexical; top-k is `PARTIAL`, never "all runs" (§17.1–17.2, UXB-T073).

## 8. Frontend presentation contract and creative freedom

### 8.1 Fixed semantics
- One lane per panel; a non-readable lane hides its QuantBT layers with a typed reason, never a silent fallback; switching clears the old lane's pending projections or keeps a labelled pinned panel.
- Every number has a C06 value with a resolvable ref; numbers without source never enter a structured finding.
- `TRADE_COUNT` = position regimes; target preview is never a fill; replay is modelled, not broker state.
- Fixed windows are windows, never folds or OOS; evidence from a reused run is not independent (UXB-T080).
- Observation, assessment and decision are three objects with their own status (RV45-03).
- Review retry is a new attempt on the same evidence, zero runs.
- Disabled actions carry an inline accessible reason (§8.4; v5.0 P2: card buttons, Actions rows, Stop / Resume, Pause).

- v5.0 P3 (UXB-T015): header wraps below ~1440 (CTA, composer kept); chart toolbar scrolls below ~630 px; readout cell wraps.

### 8.2 Free for the designer (§18.2)
Readout layout (card, table, narrative), lane control, band and layer styling (Fund Paper tokens), where Details opens, comparison scrubber, chart-first or chat-first focus.

### 8.3 Fixture views (switcher `fixture:` · tweak `lane`) → state axes

| Value | Illustrates | Axes |
|---|---|---|
| `historical` (default) | sealed run, evidence pending | Run `SEALED` · evidence `PENDING` · review `NOT_REQUESTED` · header `waiting for evidence` |
| `available` (new v5.0 P2) | VS-D readout on published evidence | Run `SEALED` · evidence `AVAILABLE` (C06 `PRESENT`, `<value>` placeholders, no numbers) · review `READY` · assessment `INCONCLUSIVE` · header `review ready` |
| `current-source` | lane conflict | evidence `UNAVAILABLE_IN_LANE` (`409`, `PENDING_RETENTION`) · header `blocked by contract` |
| `agent` | outcome summary after the candidate run | evidence `PENDING` · review `WAITING_EVIDENCE` · header `review pending` |
| `recover` | batch finished, provider failed at review | nodes `REUSED` ×2, `ADMITTED` ×3, `SKIPPED` ×1 · evidence `AVAILABLE` · review `FAILED_PROVIDER` · assessment `INCONCLUSIVE` · dock pinned to A w1 |

Header chip = label of the last Activity row (X-3); the base panels follow the same evidence state (RV45-01).

### 8.4 Copy inventory — VERBATIM strings of the v5.0 P2 html

**Header row 1**: `Loop Map` `Read Results` · steps `01 Start` … `06 Next` · chip `waiting for evidence` / `review ready` / `blocked by contract` / `review pending` · CTA `Open in Evidence Hub` (titles `open the sealed evidence of run_p17_probe_7f2a` / `Evidence Hub reads the historical lane · current-source is 409`) · `fixture:` (title `fixture views of this screen · not product states`) `historical` `available` `current-source` `agent` `recover`.

**Header row 2**: button `sma-regime-example · dr_0002 · 1.1.0` (title `switch alpha · opens the workspace picker · this conversation stays with this workspace`) `· workspace draft · registered av_sma_regime_example_1_1_0 · DRAFT · sealed · crypto-binance-1m · BTCUSDT 1h · pins fast 12 · slow 48 · gate 0.006 · notional 1000 · vol_len 24 · example pins · not tuned` (composed) · chip `route signal_notional · 1h · admitted` (title `capability view lives on the Loop Map`).

**Picker**: `sma-regime-example · dr_0002 · 1.1.0 · workspace draft` `this workspace` (`this conversation stays with this workspace`) `sma-regime-example · 1.0.0 · example · registered · read-only` `opens a child draft` (`the template dr_0001 was loaded from this example`) `delta-rsi-polynomial-alpha · built-in · not editable in this loop` `built-in` (`built-in alphas run in Backtest Loop only`) `switching opens another workspace · drafts, preview and conversation stay with their alpha` `Open Alpha Import`.

**Chart shell and Library dialog** (MATCHES unless marked): shared chart shell strings: identical to 01, see docs/screens/01_start_research.md §8.4. 05-specific: `BTCUSDT · receipted` `ETHUSDT · built-in only` `SOLUSDT · built-in only` `vn-stock-daily · IMPORTED_SOURCE_PROFILE_UNQUALIFIED` (`on chart · fixture bars`, `imported source profile not qualified · not selectable`) `time interval · published clocks only` `indicators, helpers and alphas · opens the Library` `Replay` (`replay run_p17_probe_7f2a · opens Run Progress`; DIVERGES: target differs from `Open replay`) `Snapshot · product only` · legend `BTCUSDT · 1h · fixture` `SMA fast 12 · slow 48` `mean_abs_return · vol_len 24` `target · dr_0002 · step` · band `QuantBT window · 2024-02-01 → 2024-03-31 UTC · declared` / `QuantBT window · w1 · declared · drawn on fixture bars` · range `1 day · 1h bars` `5 days · 1h bars` `1 month · 1h bars` `outside fixture · 1680 bars` `QuantBT · historical` / `QuantBT hidden · 409` (`QuantBT layer · lanes are never combined`) · series `SMA fast (12)` `SMA slow (48)` `mean_abs_return (vol_len 24)` `signal_notional — target preview` · Library `close · Esc` `From source` `Your work` `Indicators.sma(close[:-1], fast / slow)` `Indicators.mean_abs_return(close[:-1], vol_len)` `simple moving average of close[:-1] over fast / slow` `mean absolute bar return of close[:-1] over vol_len` `vol_len 24 · from parameter_space` `pane 2 · gate 0.006 line` `entrypoint · signal_notional` `run_p17_probe_7f2a · historical · SEALED · BTCUSDT 1h` (`run_p17_probe_7f2a · SEALED · revision p13h1_…`).

**Layers / Tools / inspector**: `Layers` `Tools` `Market` `BTCUSDT 1h candles` `dataset · fixture` `on chart` `Study` `1.1.0` `source · both` `source · pane 2` `Sketch` `none` `user · none` `Target preview` `proposed` `signal_notional` `alpha · pane 3` `QuantBT` `proposed` `WFO equity` `run · NOT_APPLICABLE` (title `run_p17_probe_7f2a · NOT_APPLICABLE · fixed windows · the run equity opens in Evidence Hub`) / `run · hidden · 409` `target preview is never a fill` `Alpha` `workspace draft` `Switch` `Library` `from source · 2 helpers` `Browse library` (`opens the Library · helpers, alphas, research runs`) `Indicators.sma` `on chart · price` `on chart · pane 2 · 1.1.0` `portal library` `NOT_AVAILABLE` (`helpers come from the alpha source`) `sketch tools · drawing rail` `Bar inspector` `bar` `ohlc` `volume` `fast` `slow` `target` `trace` `execution` `hover a bar` `not computed` `preview` `NOT_PUBLISHED` `replay · when published` `· fixture`.

**Dock**: `QuantBT Results` `Source` `Plots` `Console` `Open in Compare` (`one run bound · Compare needs two`; DIVERGES in `recover`) toolbar `Check` (`sealed evidence · nothing to check`) `Update chart` (`sealed evidence · chart changes start in 06 Next`) `Review changes` (`sealed evidence is read-only · no pending change`) `Run with QuantBT` (`runs go through 04 Verify`) · first line `run_p17_probe_7f2a` / `Pinned to run run_p17_probe_7f2a · A w1` · select `lane: historical` `lane: current-source · 409 conflict` (`lanes are never combined`, aria-label `Evidence lane`) · `window: fixed · 2024-02-01 → 2024-03-31` / `window: w1 · 2024-07-01 → 2024-09-30` `series ≤ 192 · sampled` · cells `sharpe` `max_drawdown_fraction` `TRADE_COUNT · regimes` `PENDING_RUN_EVIDENCE` / `PRESENT · <value> ratio · ev_p17_7f2a_r1` `PRESENT · <value> fraction · ev_p17_7f2a_r1` `PRESENT · <value> regimes · ev_p17_7f2a_r1` (title `placeholder · no number in the hi-fi`) `decay` `WFO equity` `NOT_APPLICABLE · fixed windows` (titles `native reason · fold verdicts do not apply to fixed windows`, `native reason · no folds on a fixed run · the run equity opens in Evidence Hub`) `claim_family` `certification` `NOT_PUBLISHED` `notional unit` `not measured · inferred` `fill timing` `SAME_CLOSE · inferred` `protocol` `fixed window · no folds` / `fixed windows w1 · w2 · no folds` · current-source `status` `409 RESEARCH_CURRENT_SOURCE_CONFLICT` `details.lane_state` `PENDING_RETENTION` `metrics · claims · series` `not shown for this lane` `historical lane` `readable` · status `sealed · read-only · evidence pending` / `sealed · read-only · evidence available` / `lane not readable` / `Alpha Editor — Python · read-only excerpt` / `bound to dr_0002 · 1.1.0` / `sandbox / task log` · Plots as v4.5 (`binding is workspace metadata · source file unchanged` `sma_fast · sma_slow` `vol_gate` `signal_notional`) · Console `published log only · source has no IO` `parse` `ok` `gates` `7/7 PASS` `preview` `fixture 1680 bars · warmup 96 · ok` `run` `run_p17_probe_7f2a · SEALED` `sealed` `evidence pending · PENDING_RUN_EVIDENCE` / `evidence readable` `lane` `current-source · 409 · not readable`.

**Agent column, `historical` / `current-source`**: `Conversation` `Activity` `Context` `evidence analyst` `15:03Z` `15:05Z` `Check replay first: did a position regime occur?` `current-source is 409 PENDING_RETENTION, not readable yet. Historical stays readable; lanes are never combined.` `Evidence finding` `Probe sealed — units first` `proposed` `run id` `run_p17_probe_7f2a · SEALED` `revision` `p13h1_…` `evidence` `Open replay` `Read historical lane` (`switch to the readable lane`) `agent · critic` `lookahead · close[:-1] only · ok` `overfit · 1 trial · no search · not applicable` `over-claim · finding has no numbers · ok` `changes · 2 applied · 1 approved · 1 proposed · checkpoint · dr_0002 · undo available` (composed) `Next: open evidence → 06 Next`.

**Agent column, `available`** (new): `15:04Z` `Evidence for the historical lane is available at revision p13h1_…. Here is the readout; every value points at its evidence ref.` `Probe readout · historical lane` `proposed` `question` `did the vol_len 24 gate open a position regime on the probe window` `scope` `run_p17_probe_7f2a · p13h1_… · 2024-02-01 → 2024-03-31` `ran` `1 new run · 0 reused · 0 skipped` `sourced` `TRADE_COUNT <value> regimes · ev_p17_7f2a_r1` `keep` `close[:-1] decisions · example pins` `limits` `1 trial · 1 window · no OOS claim · fill timing inferred` `rivals` `rival 1 · entry filter not varied` `next` `vary the entry filter on two fixed windows (04 Verify)` `assessment` `INCONCLUSIVE · one window, no rival separated` `Save lesson` (`records the observation with its evidence ref · no judgement · POST /observations`) `Open in Evidence Hub` · critic `over-claim · values cite ev_p17_7f2a_r1 · ok`.

**Activity and controls**: `Stop agent` `Resume` + inline `agent idle · nothing to resume` · `Pause` `Steer` `Branch` (titles as v4.5) + inline `Pause · batch finished · no unstarted children to pause` (`recover`) `cancel run · NOT_AVAILABLE · Run Progress only` `Receipts ›` · rows `fetching context` `lane historical · revision p13h1_…` `lane current-source` `composing proposal` `Evidence finding · units first · no numbers` `Evidence finding · lanes never combined` `critic checklist · 3 checks` `waiting for evidence` `run_p17_probe_7f2a sealed · historical lane pending · review waits` `blocked by contract` `409 RESEARCH_CURRENT_SOURCE_CONFLICT · PENDING_RETENTION` · `available` `fetching evidence` `metrics · claims · series · revision p13h1_…` `readout · values cite ev_p17_7f2a_r1` `review ready` `critic · 3 checks · readout complete` · `agent` `running QuantBT` `run_p17_probe_7f2a · sealed · 00:04:12 wall · 1 new run` (`example · not measured`) `retrieval · profile + 2 findings · 0.3 s` `results not published · lane historical` `ex_0001 · outcome summary · not a review` `review pending` `ex_0001 · WAITING_EVIDENCE · nothing re-run` · `recover` `3 admitted runs sealed · evidence published · 2 reused · 1 skipped` `provider unavailable` `review turn · retry available` (`review turn not produced · engine evidence persisted · nothing rerun`) `fd_0004 · partial · published lanes only` `critic turn not produced · Retry review · nothing rerun`.

**Context**: `brief` `pinned` `source` `dr_0002 · 1.1.0 · sha256:7c41e9a0…` `data` `crypto-binance-1m · BTCUSDT 1h · fixture bars here` `inputs` `fast 12 · slow 48 · gate 0.006 · vol_len 24 · example pins` `run` `run_p17_probe_7f2a · SEALED` `lane` `historical · PORTAL_PERSISTED_RESEARCH` / `current-source · 409 PENDING_RETENTION` `evidence` `PENDING · PENDING_RUN_EVIDENCE` / `AVAILABLE · revision p13h1_…` / `UNAVAILABLE_IN_LANE · 409` (`evidence readiness of the selected run and lane`) `provider` `policy` `level` `E4 · mini batch` `compute` `1 of 1 heavy · 1 new run · 4 min 12 s run` / `0 of 1 heavy · 2 reused · 3 admitted · 1 skipped` `model` `6.2k in · 1.9k out · 5 tool rounds` / `5.8k in · 1.2k out · 4 tool rounds · 1 failed turn` `exposure` `probe window read once · holdout not read · per evaluation unit` / `w1 w2 read · holdout not read · per evaluation unit` `Details ›`.

**Composer and popovers**: `@chart` `@source` `@indicator` `@selected-range` `@run` `@window` `@hypothesis` `@experiment` · titles `@window → fixed · 2024-02-01 → 2024-03-31` / `@window → w1 · 2024-07-01 → 2024-09-30` `@experiment → pl_0001 · approved 14:26Z on 04` / `@experiment → pl_0002 · 2 reused · 3 admitted · 1 skipped`; `@run` titles as v4.5 · popover `evidence pending · PENDING_RUN_EVIDENCE · numbers never in prompt` / `evidence readable · values by ref · numbers never in prompt` `fixed · 2024-02-01 → 2024-03-31 UTC · declared` `fixed window · no folds · holdout not read` `w1 · 2024-07-01 → 2024-09-30 UTC · read` `w2 · 2024-10-01 → 2024-12-31 UTC · read` `fixed windows · no folds · holdout not read` `review · PROPOSED · assessment PENDING · evidence pending` / `review · PROPOSED · assessment INCONCLUSIVE · pair confounded` `plan · pl_0001 · revision 1` `approval · approved 14:26Z on 04 · used for the batch` `counts · reused 1 · admitted 1 · not started 0 · skipped 0` `plan · pl_0002 · rev 3 · rev 4 remaining work` `approval · rev 4 approved on 04 · you` `counts · planned 6 · reused 2 · admitted 3 · not started 0 · skipped 1` `budget · 4 new runs · 3 used`; other strings as v4.5 · the Expand composer repeats chips, textarea, `Ask` `Build`, `+`, `Stop`, `Send` with the same draft.

**Actions popover** (disabled rows show the reason as text; `title` = `disabled · reason · action_id`): `Test this claim` `claim already tested` / `claim tested` · `Analyze this` (`… · analysis.execute`) · `Quick QuantBT probe` `run sealed · evidence pending` / `probe already run · propose a new test on 04` / `no open question` · `Find counterexamples` (`… · market.find_episodes`) · `Compare with baseline` · `Keep this, try another direction` (`… · tasks.control`) · `Run this batch` `batch finished · evidence pending` / `no batch on this run` / `batch finished` · `Send to full verification` `evidence pending · the run has not published results` / enabled `opens New Run pre-bound · protocol reviewed by you · navigation.resolve` · `Save lesson` (`records fd_0003 with its receipts · no judgement · POST /observations`).

**`agent` conversation**: `you` `What did the batch tell us?` `agent` `Experiment readout` `ex_0001 · outcome summary · not a review` `WAITING_EVIDENCE` `question` `does the vol_len 24 gate beat the baseline on the same binding` `ran` `parity source validation · no run · baseline exact reuse · candidate run_p17_probe_7f2a` `counts` `reused 1 · admitted 1 · not started 0 · skipped 0` `supports` `undistinguished` `rival 1 · entry filter not varied` `keep` `candidate binding · fixed window` `exposure` `probe window read once · holdout not read · per evaluation unit` `next` `cheapest: vary the entry filter on the same batch shape` `Send to full verification` + inline `evidence pending · the run has not published results` `Save lesson` `evidence pending` `review pending` `Second lane: evidence is pending and the critic review is pending. I will not read results that are not published.` `15:08Z` `Lesson saved as fd_0003 · relation tested_by_run → run_p17_probe_7f2a. Nothing on this screen is a verdict.`

**`recover` conversation**: `The batch finished. What holds up?` `The batch finished: 2 reused, 3 admitted and sealed, 1 skipped on a binding failure. The engine evidence is persisted. The review turn failed on the provider, so the readout below is from the published lanes only; nothing was rerun. Next: retry the review, not the runs.` (chips as v4.5) `15:06Z` `fd_0004` `proposed` `finding` `candidate A changed gate timing on w1 · published lane historical` `relation` `motivated_by_finding fd_0003` `assessment` `INCONCLUSIVE · w2 pair confounded · rival 1 open` (`no contradicts edge without discriminating evidence refs`) `diagnosis` `execution OK · comparability OK · cost not varied · selection one-touch · sample 2 windows` `windows` `w1 read · w2 read · holdout not read` `pair` `A w2 × B w2 · CONFOUNDED` `failed` `node B w1 · SKIPPED · binding failure · no evidence` `counts` `planned 6 · reused 2 · admitted 3 · not started 0 · skipped 1` `Retry review` `Open in Evidence Hub` `Reload restored this from receipts and events, not from the chat history. Two runs on two windows do not make an OOS claim; the next cheapest test is the entry filter on the same shape.`

**Expand**: `Conversation · expanded` `Back to layout` (`back to chart, dock and agent column · the draft stays`) `Esc` (`close`) `This is an outcome summary, not a review: the review waits for evidence (WAITING_EVIDENCE). It says what ran, which binding was reused and which rival stays undistinguished. Supports stays PENDING_RUN_EVIDENCE until the run publishes; no line here is a verdict, and nothing is re-run to fill it.` `node` `state` `receipt` `parity` `source validation · no run` `ex_0001 · node 1` `baseline` `exact reuse` `ex_0001 · node 2` `candidate` `results NOT_PUBLISHED` `review` `WAITING_EVIDENCE` · recover long text as v4.5 · `node · window` `REUSED · exact reuse` `ex_0002 · node 1` `ex_0002 · node 2` `A · w1` `A · w2` `B · w2` `B · w1` `COMPLETED` `run_p17_a2_3d9e` `run_p17_b2_51c0` `SKIPPED · binding failure` `NOT_RUN` · composer (above).

**Details drawer**: `Details · run_p17_probe_7f2a · BTCUSDT 1h` `binding` `alpha` `av_sma_regime_example_1_1_0 · DRAFT` (`registered from dr_0002 · 1.1.0 after 7/7 gates`) `source` `data` `cutoff` `NOT_RESOLVED` `clock` `engine` `exposure` (values as Context) · `receipts` as v4.5 · `audit` `tools called` rows as v4.5 (tips `context.update …`, `GET /experiments/{eid} …`, `GET /quantbt/runs/{id}/evidence …`, `POST /observations …`) `approvals` `pl_0001 · approved on 04 · you · digest sha256 7c1e…` / `pl_0002 · rev 3 approved 14:29Z · rev 4 remaining work approved on 04 · you` `transitions` `run SEALED · evidence PENDING · review WAITING_EVIDENCE` / `nodes REUSED 2 · ADMITTED 3 → SEALED · SKIPPED 1` `model turns` `4 turns` `4 turns · 1 failed`.

**Footer**: `Preview — not a QuantBT result · FIXTURE BARS · synthetic · not crypto-binance-1m` `source basis → docs/screens/05_read_results.md` (composed).

### 8.5 Accessibility
v4.3 facts (AUDIT-v43, 1680 × 1000): landmarks banner / navigation `Portal` / main; dialogs `Details`, `Conversation · expanded`, `Indicators, helpers and alphas` with `aria-modal="true"`; three `Close` buttons; focus to `Close` on open, Tab cycles, `Esc` returns focus to the opener (drawer first); Activity in `aria-live="polite"`; reduced motion honoured; `aria-label` ×41 (v5.0 P2: lane select `Evidence lane` (VD-V50-05-3) and `Actions` in the Expand composer); composer chips are buttons (VD-V43-X-5). Accessible names as spec 04 §8.5 (same chrome). Guide §8.5: 1280 / 1440 / 1680 with real fonts, zoom, keyboard; meaningful text ≥ 4.5:1 (large 3:1); lane, pending and stale never told by colour alone (today the `current-source` select is told by red border plus text: MATCHES); chart text alternative and keyboard inspector. `ink-mute` is not used for meaningful text (VD-V50-X-10, v5.0 P2: `#939db0` lines 39 → 10, decoration and disabled controls only; token VD-V43-X-1 with Bobby).

## 9. Errors, recovery, cold entry, post-success

| Situation (§20, §6.6, hi-fi chip) | What ran / what did not | Next valid action |
|---|---|---|
| Evidence pending after a terminal run | run sealed / nothing rerun | bounded poll or event refresh; read requested-spec; no resubmit (UXB-T061) |
| Lane conflict (`409`, `PENDING_RETENTION`) | historical lane readable / current-source not | switch lane explicitly; the finding keeps its refs (UXB-T062) |
| Hub vs series revision differ | — / no merged metric | refetch exact revision or pin coherently (`SOURCE_CONFLICT`, UXB-T063) |
| `provider unavailable` at review | evidence persisted / review turn not produced | read evidence; retry review, zero runs (UXB-T058) |
| `review pending` | readout partial / critic lane open | wait; partial readout stays labelled |
| Skipped node | no run, no evidence for that node / — | read the reason; plan a new test on 04 if wanted |
| Read permission denied, ACL revoked | — / no read, no model context | access changed; no names leak through suggestions |
| Reference redacted or deleted | tombstone / cached value not reused | show redacted source |
| Stale deep link | — / no silent re-selection | choose valid run / lane; return path kept |
| Login expired | — / new actions | re-auth; reviews resume from receipts |

**Cold entry**: picker for run / experiment; evidence `UNBOUND`; chat usable; never the latest run.
**Post-success**: complete readout with C06 values and refs, comparison limits, rivals and the next test; `Save observation` persists an observation; `Review decision` opens 06 with evidence and assessment refs; nothing reruns.

## 10. Integration handoff and return context

- **Resolver (§8.3)**: `workspace_id`, `target_key`, `session_id`, `view_context_id`, `source_ref`, `run_ref`, `experiment_ref`, `evidence_ref` (run + lane + revision + field + window / fold), `return_target_key`; nothing secret or bulky in the URL.
- **Out**: Evidence Hub (`evidence_hub`; today via the `?to=` picker, run-bound deep link VD-F05-1, landing stage VD-F05-2), Execute Replay (`execute_replay`, VD-F05-3), Compare, Search / Freeze / Split, Lineage, New Run (`Send to full verification`), 04 (`ai_native_verify`, propose next experiment), 06 (`ai_native_next` with evidence / assessment refs; VD-F05-5 says `Next:` reads `open evidence`).
- **In**: the §14.5 entries of §2; context refs are resolved, ACL- and egress-checked at tool time; opening chat never sends content to the provider before the user starts.
- **Back** restores run, lane, revision, window and the composer draft (UXB-T011, VS-E); GET navigation creates no task.
- Card `ai-native-read`: V1.1, the card opens cold with an in-screen picker, REQUIRED_BY_V11 §16.3; this closes the VD-V50-X-11 owner question for 05, and the descriptor patch is Bobby's if the file is protected, `04_PORTAL_WIRING.md` §8.5.

## 11. Acceptance IDs and evidence requirements

| Id | Scenario → required result (refs) | Status | Mock | Evidence | Runtime |
|---|---|---|---|---|---|
| 05-A01 | fixed experiments produce no fold / OOS claim (§6.6) | SPECIFIED | MATCHES (`@window`, `NOT_APPLICABLE · fixed windows`) | fixture | NOT_RUN |
| 05-A02 | unsourced numbers blocked from structured findings (§6.6) | CONTRACT_DEFINED (C06) | MATCHES (no numbers) | schema tests | NOT_RUN |
| 05-A03 | pending evidence creates no supports / contradicts (§6.6) | SPECIFIED | MATCHES | fixture | NOT_RUN |
| 05-A04 | reused-run evidence not counted as independent (§6.6) | SPECIFIED | MATCHES (`2 reused · 3 admitted · 1 skipped`) | fixture | NOT_RUN |
| 05-A05 | chat and reading work during provider outage (§6.6) | CONTRACT_DEFINED (C08) | MATCHES | browser | NOT_RUN |
| 05-A06 | focus chat for a long analysis keeps composer and selected finding (UXB-T008) | SPECIFIED | MATCHES (Expand composer) | browser | NOT_RUN |
| 05-A07 | Evidence handoff + Back keeps run / lane / revision + draft (UXB-T011) | SPECIFIED | ABSENT | browser | NOT_RUN |
| 05-A08 | one projection per scope; pinned panel labelled (UXB-T013, T014) | CONTRACT_DEFINED (C05) / SPECIFIED | MATCHES / MATCHES (`[recover]`) | fixture + browser | NOT_RUN |
| 05-A09 | 1280 / 1440 / 1680, keyboard, contrast (UXB-T015) | SPECIFIED | partial | browser | NOT_RUN |
| 05-A10 | review provider failure → evidence usable, retry zero runs (UXB-T058) | CONTRACT_DEFINED (C08) | MATCHES | fixture | NOT_RUN |
| 05-A11 | terminal run, evidence pending → bound, no resubmit (UXB-T061) | CONTRACT_DEFINED (C05) | MATCHES | fixture | NOT_RUN |
| 05-A12 | historical Hub + current-source series rejected; revision mismatch not merged (UXB-T062, T063) | SPECIFIED | MATCHES / ABSENT | fixture | NOT_RUN |
| 05-A13 | fixed p17 windows; per-fold selection not global θ; Mode 5 not independent OOS (UXB-T064–T066) | SPECIFIED | MATCHES / ABSENT / ABSENT | fixture | NOT_RUN |
| 05-A14 | `TRADE_COUNT` not fills; sampled series not used for canonical metrics (UXB-T067, T068) | SPECIFIED | MATCHES | fixture | NOT_RUN |
| 05-A15 | pending assessment not saved as supported / contradicted; deprioritize ≠ rejected (UXB-T069, T070) | SPECIFIED | MATCHES / n.a. (06) | fixture | NOT_RUN |
| 05-A16 | top-k retrieval `PARTIAL`; ACL / cutoff before model (UXB-T073, T074) | SPECIFIED | ABSENT | retrieval tests | NOT_RUN |
| 05-A17 | reused run in two experiments not double-counted (UXB-T080) | SPECIFIED | MATCHES (counts) | fixture | NOT_RUN |
| 05-A18 | complete readout with real evidence (may be INCONCLUSIVE), not all `PENDING_*` (VS-D) | SPECIFIED | MATCHES (`[available]`, placeholders) | real run + browser | NOT_RUN |
| 05-A19 | from Run Library / Hub / Compare to chat and back without losing scope (VS-E) | SPECIFIED | ABSENT | real screens + browser | NOT_RUN |
| 05-A20 | provider fails after tools; retry review, no new run (VS-F) | CONTRACT_DEFINED (C08) | MATCHES | fault injection | NOT_RUN |

Pack rows (regression of the v4.5 mock; status MOCKED; full wording at 839d7da; mock MATCHES unless noted):

| Id | Checks | Mock | Runtime |
|---|---|---|---|
| 05-T01 (T01–T04) | default `historical`, `fixture: available`, `fixture: current-source`, `Read historical lane`, lane select; `#<view>` fragment opens that fixture view | MATCHES | NOT_RUN |
| 05-T02 (T05) | header CTA opens `QuantBT 04 Evidence Flow.dc.html` (404 locally) | MATCHES | NOT_RUN |
| 05-T03 (T06, T07) | band follows pan / zoom; `Source` excerpt | MATCHES | NOT_RUN |
| 05-T04 (T08) | no performance digits in Results | MATCHES | NOT_RUN |
| 05-T05 (T09, T16, T21, T22) | word budgets on `[data-portal-content]` (VD-V33-X-1, VD-V40-X-1, VD-V41-X-1, VD-V42-X-1) | MATCHES | NOT_RUN |
| 05-T06 (T10) | no evidence labels, `§` or `AN-BE-` on screen | MATCHES | NOT_RUN |
| 05-T07 (T11, T12) | console clean, `scrollWidth` 1680 | MATCHES | NOT_RUN |
| 05-T08 (T13–T15, T17–T20) | agent tabs, `blocked by contract`, dock Plots / Console / toolbar, `Open in Compare`, chips, picker, Layers / Tools, critic, Stop / Resume | MATCHES | NOT_RUN |
| 05-T09 (T23–T27) | `agent` readout `WAITING_EVIDENCE`, Activity order, `@window`, Actions, Expand + composer | MATCHES | NOT_RUN |
| 05-T10 (T28–T32) | `recover` chips, `fd_0004` `INCONCLUSIVE`, counts, `Retry review`, pinned dock, band `w1`, popovers, Activity, Expand table | MATCHES | NOT_RUN |
| 05-T11 (T33–T38) | Details drawer, evidence links to the Hub, `Esc`, `pair` row, retrieval row, no drawer in legacy views | MATCHES | NOT_RUN |
| 05-T12 (T39) | focus trap / return, `aria-live`, 0 unnamed buttons | MATCHES | NOT_RUN |
| 05-T13 (T40) | header chip = last Activity row per view, window chip, `ex_0001` matches 04 `pl_0001`, `1680 bars` | MATCHES | NOT_RUN |
| 05-T14 | UXB-T100 built-in Delta-RSI regression (P3 mapping; VS-E; real run + browser, codex / QA); SPECIFIED · **V1.1:** T runs, Bobby accepts | NOT_APPLICABLE_HIFI (real engine → evidence → UI) | NOT_RUN |

## 12. Changelog and superseded rules (non-normative)

Full pre-v5.0 spec and flow text: git commit `839d7da`, files `docs/screens/05_read_results.md` and `docs/flows/F05_read_results.md`.

- v1: Evidence Hub view in the workspace, IS / OOS / HOLDOUT, claims block, execution facts.
- v2: lean header, one CTA `Open in Evidence Hub`, field names + typed absences, lane `409` view; claims, execution facts and second P7 question to docs.
- v3: portal shell, route `/research/quantbt/ai-native/read` via `?to=ai_native_read`; v3.1: agent tabs, chips, dock toolbar, `fold · no folds`, `Open in Compare`; v3.2: picker, Layers / Tools, popovers, critic; v3.3–v3.4: chart shell, band bottom-right, `Esc`; v3.5: ledger row.
- v4.0: `agent` readout `ex_0001`, `fd_0003`; v4.1: `recover` (provider at review, `SKIPPED`, `fd_0004`); v4.2: Details drawer, `pair` `CONFOUNDED`, retrieval row; v4.3: accessibility; v4.4: readout matches 04 `pl_0001`, header and window chips per view.
- v4.5 (839d7da): docs only elsewhere; this html and spec unchanged.
- v5.0: guide v1.1 twelve-section layout; flow F05 merged into §1–3, §5, §10, §11.
- v5.0 P2 (2026-10-16): html follows this spec. Drawn: VD-V50-05-1 (fixture view `available`), 05-2, 05-3, 05-4, 05-5, VD-V50-X-1 … X-5, X-7, X-8, X-10, fixture switcher `fixture:` (VD-V50-00-3), VD-V50-01-6 `Analyze this` (all screens); RV45-01 / 03 / 06, pinned dock in `recover`, reuse counted apart, identity `workspace draft`.
- v5.0 P4 follow-up 4 (2026-10-16): guide double-check closure: §5 `effect_class` vocabulary of §7.1 and two absent rows, §2 `Review this branch` lands on 06, VD-V50-05-7 / 05-8 (03_BE §4.11).
- v5.0 P4 follow-up 3 (2026-10-16): chart `localization.locale` `en-US`; §8.4 Layers `QuantBT` chip `proposed` added.
- v5.0 P3 (2026-10-16): §8.1 responsive fixes; see `docs/05_ACCEPTANCE.md`.
- 2026-10-22 · V1.1 ownership update (thanhvuong) · owner remap; §3 current behaviour wins over this changelog.

**Superseded (v4.5 html X → guide Y), all drawn v5.0 P2:** `results available` / `evidence readable` beside pending cells ⇒ readiness stated once (RV45-01) · only pending views ⇒ `available` with C06 `PRESENT` (VS-D) · `REVIEW_READY` on pending evidence ⇒ `WAITING_EVIDENCE` (§5.1, C05) · `contradicts_hypothesis` on a partial review ⇒ `INCONCLUSIVE` (RV45-03) · `@fold`, `fold schedule`, `candidate fold`, `equity / folds`, `decay` pending ⇒ windows, `NOT_APPLICABLE · fixed windows` (RV45-06) · `Five runs …`, `5 of 6 terminal` ⇒ `2 reused · 3 admitted · 1 skipped` (§12.5) · batch chat beside an unlabelled dock ⇒ `Pinned to run …` (UXB-T014) · Expand ⇒ composer (RV45-07) · `research.record_finding` ⇒ `POST /observations`.

**Strings removed v5.0 P2**: `demo:` · `results available` (chip and rows) `run_p17_probe_7f2a · sealed` `published 15:02Z · 5 of 6 sealed` `5 of 6 terminal · 1 SKIPPED` `ex_0001 · partial · readout without results` `critic lane · engine result kept · nothing re-run` `fd_0004 · partial` `critic lane` (rows) · `REVIEW_READY` (card notes, Expand text) `PENDING_REVIEW` `APPROVED → RUNNING → SEALED → REVIEW_READY` `APPROVED → RUNNING → TERMINAL → EVIDENCE_PUBLISHED → REVIEW_PENDING` · `equity / folds` `fold` `no folds` (cell) · `contradicts_hypothesis rival 1` `status · PROPOSED · rival 1 contradicted by fd_0004` `status · PROPOSED · evidence pending` · `Five runs reached a terminal state; …` `@experiment → pl_0002 · rev 3 · 5 terminal · 1 skipped` `children · 6 · 5 terminal · 1 skipped` `approval · digest sha256 9b2f… · re-approved · batch dispatched` `pl_0002 · rev 3 · re-approved on 04 · you · digest sha256 9b2f…` `children · 4 · 1 validation · 1 exact reuse · 1 run · 1 review` `@experiment → pl_0001 · APPROVED` · `@fold` titles and popovers `candidate fold · read once · one-touch` `w1 · w2 · read once · one-touch` `holdout untouched · never in context` · `one-touch · candidate fold read once · holdout untouched` `one-touch · w1 and w2 read once · holdout untouched` `w1 read · w2 read · holdout untouched` `0 of 1 heavy · 5 runs done · 1 skipped` · `candidate binding · fold schedule` `one-touch on the candidate fold · holdout untouched` `level` / `authority` rows on `ex_0001` / `fd_0004` · `run in progress · results not published yet` `batch already running` · `sealed · read-only` (status) · `research.record_finding` `research.resolve_context` `experiments.read_status` `research.read_evidence` in titles · `Analyse with code` (now `Analyze this`) · `PRESENT · not drawn in the hi-fi` (interim, replaced by `<value>`).

**Decisions touching this screen** (status from 03_BACKEND_DEPENDENCIES.md §3–§4):

Id | Decided | Status
---|---|---
VD-V50-05-1 | mock `AVAILABLE` evidence for VS-D, C06 `PRESENT` with mono placeholders, no Sharpe / PnL | drawn v5.0 P2 (`<value>` placeholder on every `PRESENT` cell, never a number)
VD-V50-05-2 | `decay`, `equity / folds` on fixed windows → `NOT_APPLICABLE`, label without "folds" | drawn v5.0 P2 (`WFO equity`)
VD-V50-05-3 | dock lane select accessible label | drawn v5.0 P2
VD-V50-05-4 | `[recover]` band label follows the window chip | drawn v5.0 P2
VD-V50-05-5 | `ex_0001` on pending evidence → review `WAITING_EVIDENCE` | drawn v5.0 P2
VD-V50-05-6 / VD-V50-X-11 | card `ai-native-read` `requires_run false`, cold entry | OWNER + CODEX · **V1.1:** V11 answers: cold entry REQUIRED_BY_V11 §16.3
VD-V50-X-1, X-2, X-3, X-4, X-5, X-7, X-8, X-10 | cross-screen rules | drawn v5.0 P2
VD-V50-X-9 | `Send to full verification` reason | X-9 not applicable · both screens work on a registered version
VD-V50-X-6 (closes VD-V33-X-1, VD-V40-X-1, VD-V41-X-1, VD-V42-X-1, VD-V40-03-3) | word budgets are measurements | accepted
OD-1 | agent acts in the user session; every gate a user click | OWNER_DECISION
VD-V31-X-1, VD-V32-X-1 | `Focus` placement; alpha switch opens another workspace | OWNER_DECISION
VD-V40-X-2 | `E0 … E5` labels on screens | OWNER_DECISION
VD-V43-X-1, VD-V43-X-2, VD-V43-X-3 | `ink-mute` token; tablet not drawn; span headings | OWNER_DECISION
E2-2, VD-E7 | 00 backlog omits AN-BE ids cited by 05 | open
E2-6 | identity `dr_0002 · 1.1.0 · DRAFT` | drawn v5.0 P2 (`workspace draft` + `av_… · DRAFT`)
VD-C8 / VD-E4 | release-v1.1 links 404 locally | open
VD-E5, VD-V40-03-4 | chip tone differs for one label | addressed on 05 v5.0 P2 (X-3: one tone per label)
VD-F05-1 | CTA targets S04; run-bound deep link needs a new AN-BE | open (codex) · **V1.1:** T (+Q)
VD-F05-2 | Hub landing stage: Summary or Claim | open
VD-F05-3 | `Open replay` targets S08; portal `execute_replay` via picker | open
VD-F05-4 | typed-absence vocabulary | open (codex); narrowed by §11.6 · **V1.1:** T (+Q)
VD-F05-5 | `Next:` says `open evidence` | open (html)
VD-V31-05-3, VD-V31-C-2, VD-V33-04-5, VD-V33-05-6 | toolbar 39 px; Plots units; budgets unhovered | open (budget rows VD-V33-04-5 / 05-6 closed by VD-V50-X-6, measurement only; P4)
VD-V40-05-2, VD-V40-05-4, VD-V41-05-4, VD-V42-05-5, VD-C-7 | probe reason `run in progress`; `@fold` in `agent`; `@fold` lists windows; transitions stop at `REVIEW_READY`; title-only reasons | superseded, drawn v5.0 P2
VD-C1, VD-C2 / VD-C3, VD-E8, VD-F03-3, VD-V33-X-2, VD-V33-X-4, VD-V35-X-1, VD-V42-05-2, VD-V43-X-5 | v2–v4.3 fixes | resolved (wording at 839d7da)
VD-C-1 … VD-C-3, VD-C-6, VD-C6, VD-C7, VD-LC, VD-V31-04-1, VD-V31-C-1 / 3, VD-V31-05-1 / 2 / 4, VD-V32-05-1 … 7, VD-V33-01-1 / 01-7 / 04-8 / 04-9 / 04-12 / 04-13 / X-3, VD-V33-05-1 … 5, VD-V40-05-1 / 3 / 5 / 6 / 7 / 8, VD-V41-05-1 / 2 / 3 / 5 / 6 / 7 / 8, VD-V42-05-1 / 3 / 4 / 6 / 7 / 8 / 9, VD-V43-X-4, VD-V44-X-1 … 4, VD-V44-05-1 / 2 | v3–v4.4 visual decisions | accepted (wording at 839d7da)
