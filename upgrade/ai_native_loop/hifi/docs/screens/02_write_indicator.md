# SPEC 02 · Write Indicator — current definition (v5.0)

| Item | Value |
|---|---|
| Status | SPECIFIED (guide v1.1) · MOCKED (hi-fi v5.0 P2; v4.5 html sha256 `5c45effa56815e74` at 839d7da) · IMPLEMENTED: none · QUALIFIED: none |
| Baseline | guide v1.1 `AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` sha256 `be754e69b7a53935` §6.3; guide V1 (B02) §5.1, §5.4, §6.1–§6.5, §19.5, §20.2; v4.5 pack commit `839d7da` |
| Owners | Bobby (owner), codex (backend authority), Claude Fable (frontend / UIUX), opencode (contract bridge) · **V1.1, supersedes the P4 list:** Bobby: owner, provider bridge, QuantBT; thanhvuong: AI Native FE and domain BE; V11 §2.1 |
| Contract refs | guide §6.3, §5, §7.1–§7.3, §11.2 families sessions, drafts, proposals, previews, analyses, market-context, navigation; §11.4, §15.1–§15.7, §18.1–§18.4, §20; §27 C01 (SourceRef, DataBinding), C02 (analysis question with no alpha), C08 (retry classes); AN-BE-01, 05, 06, 07, 09 and the `AN-BE-NEW (codex to number)` resource governor, exposure ledger, tools envelope (03_BACKEND_DEPENDENCIES.md §1) · **V1.1:** owners per OWNERSHIP_AND_GAPS §3 |
| Route / target key | `/research/quantbt/ai-native/write` · `ai_native_write`, card `ai-native-write`, `requires_alpha false`, `requires_run false` (mounting proposal, 04_PORTAL_WIRING.md §2; not deployed) |
| Loops | L2 Observe, L3 Author (guide §3.1); entered from L1; L7 Recover for analysis / preview failures |

## 1. User goal and non-goals

**Goal.** Explore data and build an indicator or source in one workspace, seeing every proposal and every drawn output with its source (guide §6.3). Two first-class paths:

- **Source (L3, E2):** Ask explains → Build proposes on an exact base → review diff and plots → Apply writes one atomic checkpoint (source + Plot Binding refs) → preview runs on the accepted revision. Example: the volatility gate gets its own window `vol_len` (`dr_0001 · 1.0.0` → `dr_0002 · 1.1.0`), SMA logic, `notional` and `close[:-1]` kept.
- **Analysis (L2, E1):** data and range → question → bounded E1 job → artifact (summary, code, table, plot) → optional hypothesis or authoring proposal. No alpha, no registry entry, no `signal_notional` needed (RV45-02, I01, guide §15.7). Examples `an_0007`, `an_0008`.

**Non-goals.** No gates or registration (03, so no `/import/parse` call here); no plan, approval or run (04); no performance statement; no edit of registered bytes (I05); no screenshot as data (§15.3); no executable chart payload (§18.3). A standalone study is an “Exploratory study” artifact, not an input of `load_research_alpha_definition` (§15.7); the drawer row `authority · Exploratory analysis` names the E1 authority of the ladder, not the artifact kind.

## 2. Entry points and minimum context per action

| Entry | Comes from | Minimum context (guide §4.3) | When missing |
|---|---|---|---|
| Cold entry / blank study | 00 card `ai-native-write`, strip `02 Write`, route | actor, research intent; source and data `UNBOUND` | inline: blank study, template, import, pick source, continue analysis; chat usable (UXB-T005). Mock [`study`] (v5.0 P2) |
| Template / workspace draft | screen 01 handoff | source `WORKSPACE_REVISION` (`draft_id`, revision, full digest) | source picker; chat and analysis still usable |
| Registered source, read-only | picker row `sma-regime-example · 1.0.0 · example · registered · read-only` (`opens a child draft`); Alpha Source “Suggest a controlled change” (guide §14.5, not drawn) | source `REGISTERED_ALPHA_VERSION`, read-only | edits open a child draft (UXB-T020) |
| Selected candle analysis | chat, 01, 05 | data snapshot, instrument, venue, clock, range, cutoff; source may stay `UNBOUND` | `market-context/resolve` picker; never asks for an alpha (UXB-T003) |

| Action (guide §11.4) | Blocks when missing | Never required |
|---|---|---|
| `conversation.send` | session permission; egress for private refs | alpha, dataset |
| `analysis.execute` formula | code, env image, resource policy | market data |
| `analysis.execute` candles / `market.find_episodes` | snapshot, range, clock, selection, cutoff | registered alpha |
| `preview.request` | source revision or proposal digest, pins, loader, data, warmup, Plot Binding refs | canonical run, evidence |
| `proposal.apply` | expected base revision, payload digest, Plot Binding digest | gates, registration |
| `draft.restore` | prior revision ref, expected head | — |

## 3. Current behavior: primary and alternate paths

Brackets name the fixture view (section 8.3). v5.0 P2 drew every accepted P2 item; what still diverges says why.

**Path A · source (guide §6.3)**

1. **Ask explains**, never edits. Mock [`ask-region`]: card `Chart change`, `Yes · switch to Build`. MATCHES.
2. **Build proposes on an exact base** (`base_revision` `dr_0001`, payload digest, Plot Binding patch). Mock [`proposal`]: `Source change` · `Own window for the gate` · `PROPOSED`, row `proposal` `pp_0001 · base dr_0001 · payload sha256:5e1f…`; identity `dr_0001 · 1.0.0 · workspace draft · pp_0001`. v5.0 P2: drawn (`dr_0002` only from the apply receipt).
3. **Preview proposal** in the imported-alpha sandbox under the proposal digest. Mock: dotted candidate, legend chip `pv_0001 · proposal digest`. MATCHES.
4. **Review diff and plots.** Mock: `Review diff` / `Review changes` → Source (8 lines, LCS, context 0); Plots tab. MATCHES; Plot Binding fields partial (section 6).
5. **Apply** = `proposal.apply`, CAS on the base, source and plot refs in one commit, no register (I06). Mock [`proposal` → `applied`]: `Apply change`; card rows `checkpoint` `dr_0002 · 1.1.0 · from the apply receipt`, `gates` `not run · Check in 03`. MATCHES.
6. **Preview on the accepted revision**; the layer swaps only if the request is still current (§20). Mock (in-screen step after Apply): legend `pv_0002 running · showing pv_0001`, chart keeps the dotted last good layer, chip `computing preview`; dock `Update chart` issues `pv_0003`, the late `pv_0002` response is dropped (`pv_0003 · current · pv_0002 response dropped`). Loading [`applied`] shows `pv_0002 · dr_0002 · current`. v5.0 P2: drawn.
7. **Continue** to 03 with the exact revision (section 10).

**Path B · analysis (guide §6.3, E1).** Data and range (`market-context/resolve`) → question (C02: `requested_action_scope` is a wish, not a grant) → `analysis.execute` / `market.find_episodes` inside the allowance, else `WAITING_APPROVAL` → artifact card, code / tables / plot in Expand → optional hypothesis. Mock [`study`] `an_0006` with source `UNBOUND` (no alpha, cold-entry panel, RV45-02); [`agent`] `an_0007` (drawer `alpha` `… · dr_0001 · not required`); [`recover`] timeout → rescope → truncation, `an_0008`. MATCHES. v5.0 P2: selection = UTC range + snapshot (alias `#456 → #551` only in titles); exposure per evaluation unit.

**Alternate paths**

| Path | Required (guide) | Mock |
|---|---|---|
| Ask this range | stable refs `[start_inclusive_utc_ms, end_exclusive_utc_ms)` + snapshot + scene revision | [`ask-region`] `[2024-02-20T00:00Z, 2024-02-24T00:00Z)` + snapshot `fixture-600 · seed 20261008`; `#456 → #551` alias. MATCHES |
| “Plot this helper” | binding declares call-site, args, slice, pins, unit, timestamp rule, pane; validate → E2 series → patch | no action; Library note `helpers are found by parsing the alpha source · plot binding is workspace metadata`. ABSENT (no VD-V50 id) |
| Update chart | refresh the current binding only | `preview.request`, enabled only while `pv_0002` runs; never applies. MATCHES |
| Reject | proposal `REJECTED`, accepted source untouched | `Reject` (`keeps dr_0001 unchanged`), no handler (VD-F02-2). MATCHES in copy |
| Undo | new restore checkpoint `dr_0005`; history kept | `Undo to dr_0001` → `dr_0005 · 1.0.0 · workspace draft · restored`, message `Restored: new checkpoint dr_0005 …`, ledger `1 applied · 1 restored`. MATCHES |
| “Rerun analysis” | new attempt, old artifact kept, same binding | `Rerun · same binding`, no handler. MATCHES |
| Next page | cursor only on persisted rows | `Next page`, disabled `no cursor · every match is already returned`. MATCHES |
| Why no signal | source ≠ trace ≠ execution | chip `source explanation`. MATCHES |

## 4. State transitions and shared projection selectors

| Axis (guide §5.1) | Values here | Mock |
|---|---|---|
| Proposal | `PROPOSED` → `ACCEPTED` / `REJECTED` / `STALE` / `SUPERSEDED` | `PROPOSED` (`pp_0001`), `APPLIED` (= `ACCEPTED`); stale / superseded ABSENT |
| Draft validation | `NOT_CHECKED`, `STALE` | `not run · Check in 03`; checking / pass / fail live on 03 |
| Task | `IDLE`, `RUNNING`, `WAITING_INPUT`, `WAITING_APPROVAL`, `COMPLETED`, `FAILED` | Activity labels of guide V1 §19.3 |
| Analysis attempt | status + terminal reason (§15.2) | drawer `transitions` rows |
| Preview layer | current · stale (last-good) · failed (§18.1 display status) | current; running with last good (`pv_0002` / `pv_0001`); failed ABSENT |
| Evidence readiness | `UNBOUND` (no run selected) | `UNBOUND` (Context `run`, inspector `execution`, `@run`, Library runs); `NOT_PUBLISHED` only for the trace. MATCHES |

**Selected scope** = one snapshot per `session_id + view_context_id` (§5.2): source revision, proposal, analysis, range ref, `snapshot_revision`. Header chip, CTA, card status, last Activity row, Context `source`, dock status and legend read it (RV45-01, I10). v5.0 P2: the header chip is computed as the label of the last Activity row in every view; tones by axis (Task grey / teal, Approval gold / teal, Review gold / green).

**Invalidation (§5.4).** Source bytes → old previews / validations and proposals on the old base `STALE`, still readable. Pins / data / window → dependent previews `STALE`. Colour / pane → scene revision only (UXB-T033). ACL revoked → reads and cached refs filtered.

**State in words (§5.5).**
- “Proposal on `dr_0001` waits for review. Its preview ran on fixture bars. Next: review the diff, then Apply or Reject.”
- “Applied as `dr_0002`; its preview is still running, the chart keeps the last good layer. Nothing is checked or run.” (mock last sentence MATCHES)

## 5. Actions: effect, prerequisites, approval, receipt, retry

Dispatch by `action_id` (§5.3); retry classes per §27.9; disabled reasons inline (header CTA line, Actions rows, card footer, Activity controls; v5.0 P2). Exception: dock and chart toolbar buttons keep the reason in `title` (chart-shell chrome).

| Label | action_id | effect_class | Prerequisites | Approval | Receipt | retry_class | Disabled reason |
|---|---|---|---|---|---|---|---|
| `Send` | `conversation.send` | CHAT | egress | none | turn / task | IDEMPOTENT_COMMAND_RETRY | — |
| chips `@chart` `@source` `@indicator` `@selected-range` | `context.update` on Send | READ_AUTHORIZED | resolvable refs | none | context revision | IDEMPOTENT_COMMAND_RETRY | grey chips `@run · UNBOUND · nothing selected`, `@window · UNBOUND · no run selected · no windows` |
| `Analyze this` | `analysis.execute` | ANALYZE_BOUNDED | code, env, resource; data for candles | allowance, else `WAITING_APPROVAL` | analysis revision + usage | IDEMPOTENT_COMMAND_RETRY | `RESOURCE_UNAVAILABLE` · queue or rescope |
| `Find counterexamples` | `market.find_episodes` | ANALYZE_BOUNDED | predicate, scope, data | as above | selection manifest + coverage | IDEMPOTENT_COMMAND_RETRY | — |
| `Rerun · same binding` | `analysis.execute` (new attempt) | ANALYZE_BOUNDED | prior `analysis_id`, same binding | as above | new revision, old kept | IDEMPOTENT_COMMAND_RETRY | — |
| `Next page` | `GET /analyses/{aid}` cursor | READ_AUTHORIZED | persisted cursor | none | — | READ_RETRY | `NO_CURSOR` · `no cursor · every match is already returned` |
| Ask this range (rail `Rectangle`) | `context.update` | READ_AUTHORIZED | stable range refs | none | view context revision | IDEMPOTENT_COMMAND_RETRY | — |
| “Plot this helper” (ABSENT) | `preview.request` + Plot Binding | PREVIEW_CANDIDATE | call-site, args, slice, pins, unit, alignment | none | preview receipt + patch | IDEMPOTENT_COMMAND_RETRY | `BINDING_INCOMPLETE` · names the field |
| preview of a proposal | `preview.request` (proposal digest) | PREVIEW_CANDIDATE | digest, pins, data, loader, warmup | none | preview receipt | IDEMPOTENT_COMMAND_RETRY | — |
| `Apply change` (header; card in `example`) | `proposal.apply` | APPLY_WORKSPACE | base revision, payload digest, binding digest; Build or explicit consent | the click | checkpoint + plot patch | IDEMPOTENT_COMMAND_RETRY; 409 → USER_INPUT_REQUIRED | `ALREADY_APPLIED` · `applied · next: check in 03`; `ANSWER_PENDING` · `answer pending`; `NO_PROPOSAL` · `nothing to apply · analysis only`; `restored · nothing to apply` |
| `Update chart` | `preview.request` (current binding) | PREVIEW_CANDIDATE | accepted revision + binding | none | preview receipt; latest request wins | IDEMPOTENT_COMMAND_RETRY | `CHART_CURRENT` · `chart already shows dr_0002` / `dr_0005` / `pv_0001`; `ASK_MODE` · `Ask never edits · switch to Build`; `no source · nothing bound to redraw` |
| `Reject` | `proposal.reject` | PROPOSE_CHANGE | proposal revision | none | rejected proposal | IDEMPOTENT_COMMAND_RETRY | — |
| `Undo to dr_0001` | `draft.restore` | APPLY_WORKSPACE | prior ref, expected head | the click | restore checkpoint `dr_0005` | IDEMPOTENT_COMMAND_RETRY; 409 → USER_INPUT_REQUIRED | `restored · dr_0005` |
| `Test this claim` | `conversation.send` (hypothesis) | PROPOSE_CHANGE | artifact refs | none | turn | IDEMPOTENT_COMMAND_RETRY | — |
| `Save lesson` | `POST /observations` (title names `research.record_finding`) | PROPOSE_CHANGE | refs + scope | none | observation candidate | IDEMPOTENT_COMMAND_RETRY | — |
| `Quick QuantBT probe` | `experiments.prepare` | PREPARE_EXPERIMENT | intent + refs; partial plan allowed | approve on 04 | draft plan, no preflight | IDEMPOTENT_COMMAND_RETRY | `SOURCE_UNBOUND · no run source bound · registration lives on 03`; [`study`] `SOURCE_UNBOUND · no source pinned` |
| `Compare with baseline` · `Keep this, try another direction` · `Run this batch` · `Send to full verification` | `experiments.prepare` · branch · `experiments.approve` · `navigation.resolve` | PREPARE_EXPERIMENT · — · APPROVE/DISPATCH · READ | baseline run · invariant · plan · registered version | — | — | — | `no baseline run` · `nothing kept yet` · `no plan` · `needs a registered version` |
| `Stop agent` `Pause` `Steer` `Resume` `Branch` | `POST /tasks/{tid}/control` | task control | task id | none | control receipt | IDEMPOTENT_COMMAND_RETRY | inline `Pause · no experiment · Steer · no experiment · nothing to steer`; basic `agent idle · nothing to resume` |
| `Details ›` `Receipts ›` `open ›` `Open code` `Review diff` | view, read-only | READ_AUTHORIZED | — | — | — | READ_RETRY | `not persisted · timed out` |
| `Open Alpha Import`, cold-entry `Import source` | `navigation.resolve` (`alpha_import`) | READ | ACL | none | target | READ_RETRY | — |
| cold entry `Blank study` `Start from template` `Pick a source` `Continue analysis` | draft create · picker · view | APPLY_WORKSPACE (create) · READ | actor, intent | the click | new draft revision | IDEMPOTENT_COMMAND_RETRY | — (mock: no handler except `Pick a source`) |

Header and `example` card `Apply change` share one mutation (§5.3). `Update chart` never shares it; a merged control must state both effects and take the source-write approval (§6.3).

## 6. Data fields: authority, schema, absence, freshness, units

| Field | Authority (§2.2) | Schema | Absence | Freshness | Unit / mono |
|---|---|---|---|---|---|
| identity line (composed, section 8.4) | workspace artifact service; dataset catalog | `SourceRef` WORKSPACE_REVISION (C01) | `source UNBOUND` [`study`] | revision, `snapshot_revision` | mono |
| proposal card `Source change` | artifact / decision service | base refs + payload digest | — | proposal revision | mono rows |
| diff, Inputs | workspace artifact; `parameter_space` [BASELINE] | revision pair; preview pins (§14.3) | `NOT_APPLICABLE` | revision | mono; `example pins · not tuned` |
| Plot Binding (Plots tab) | AN-BE-07, outside source v1 | `ChartScene/Patch`: call-site, args, slice, pins, timestamp rule, pane, unit | `BINDING_INCOMPLETE` | scene revision | mock lacks timestamp rule / alignment: DIVERGES |
| study / target layers | preview receipt (AN-BE-01) | `layer_id`, kind, source ref, data binding, input digest, units, alignment, resolution, display status, author | `not computed`, `warmup · not evaluated` | preview request | target notional, never a fill |
| bars, selected range | snapshot (AN-BE-06) | `DataBinding` (C01) | `FIXTURE BARS · synthetic` | snapshot ref `fixture-600 · seed 20261008` | UTC range; `#` index = alias |
| inspector `trace` / `execution` | trace artifact / none | — | `NOT_PUBLISHED` / `UNBOUND` | — | mono |
| analysis card rows | analysis artifact (AN-BE-09 jobs, AN-BE-06) | `AnalysisSpec` + output (§15.2); episode set (§15.4) | partial / failure unions; `NOT_PERSISTED` | `analysis_id` + attempt | counts from the artifact |
| `estimate` / `usage` | resource governor / usage receipt | estimate ≠ actual (§19.4) | — | before / after run | `s cpu`, `MiB` |
| `code` row | analysis provenance | code digest, image + lock, cutoff | `NOT_RESOLVED` | per attempt | mono |
| event study | analysis artifact | §15.4 return set | forward return `synthetic · not shown` (VD-V42-02-1); censored excluded, never 0 | per attempt | horizon in bars |
| Context `level` `compute` `model` `exposure` | task, governor, exposure ledger | budget read model; exposure per unit (§17.6) | `EXPOSURE_REQUIRES_REVIEW` | snapshot | `… · holdout not read · per evaluation unit` |
| drawer binding / receipts / audit | AN-BE-05, AN-BE-01, AN-BE-09 | ContextManifest; receipt + lane; tools called | `NOT_RESOLVED`, `NOT_PERSISTED` | snapshot | mono |

Decimals stay strings with units; large ids never JS numbers (§4.4). Counts on 02 are fixture arithmetic.

## 7. Backend calls and events

| Step | Call | Consumed | AN-BE | Owner V1.1 |
|---|---|---|---|---|
| Load | `[UPGRADE] GET /sessions/{sid}/snapshot`, `GET /sessions/{sid}/events` (SSE) | `snapshot_revision`, scope, `available_actions[]` | 09 | T |
| Navigation | `[BASELINE] GET /api/v1/research/journey`, `GET /api/v1/portal/registry`; `[UPGRADE] POST /navigation/resolve` | target, `return_context_ref` | — | T (+Q) |
| Picker | `[BASELINE] GET /api/v1/research/alphas?workspace_id=…` + workspace drafts | picker rows | 09 | T (+Q) |
| Data | `[BASELINE] GET /api/v1/research/datasets/catalog-v2` (+ symbols, bar-metadata); `[UPGRADE] POST /market-context/resolve`, `GET /market-context/{ref}/bars` | binding, gaps, sampling | 06 | T (+Q) |
| Runtime knowledge | `[BASELINE] GET /api/v1/research/quantbt/atlas` | authoring pack, not admission | — | T (+Q) |
| Turn | `[UPGRADE] POST /sessions/{sid}/messages` (C02) | turn / task receipt, stream | 05, 09 | T (+P) |
| Draft | `[UPGRADE] POST /drafts`, `POST /drafts/{did}/revisions` | immutable revision | 09 | T |
| Preview | `[UPGRADE] POST /previews` | preview refs | 01, 07 | T |
| Apply / Reject / Undo | `[UPGRADE] POST /proposals/{pid}/apply`, `POST /proposals/{pid}/reject`, `POST /drafts/{did}/restore` | checkpoint + patch | 09, 07 | T |
| Analysis | `[UPGRADE] POST /analyses`, `GET /analyses/{aid}`, `POST /market-context/{ref}/episodes` | status, artifact, usage, coverage, cursor | 09, 06, 01 | T |
| Observation | `[UPGRADE] POST /observations` | candidate | 10 | T |
| Task control | `[UPGRADE] POST /tasks/{tid}/control` | effective scope | 09 | T |

## 8. Frontend presentation contract and creative freedom

### 8.1 Fixed semantics

- Layer identity per §18.1; `Preview — not a QuantBT result` on every preview; target pane `signal_notional — target preview`, never fill or position, no markers (I04).
- Plot Binding outside source v1; AST discovery never picks `close` vs `close[:-1]` or seed / reset; no `plot()`, `PLOTS` or `plots` output in v1 (§14.2).
- Trace only from a trace artifact; agent reading labelled interpretation (`source explanation`).
- Typed allowlisted chart patches; no agent JavaScript; drawings keep `created_at` / `known_at` (§18.3).
- Warmup / gaps shown as absence; downsampling keeps flags and timestamps; coarse markers keep canonical time (§18.4).
- Typed absence never 0, `-` or N/A (I13); `example pins · not tuned` stays visible; `dr_*` never shown as registry `DRAFT`.
- Proposal, preview and validation are separate labels, never colour alone (§8.5).

- v5.0 P3 (UXB-T015): header wraps below ~1440 (CTA, composer kept); chart toolbar scrolls below ~630 px; footer label in ink (gold 4.21:1).

### 8.2 Free for the designer (§18.2)

Panes, overlay vs pane, chart size, chart-first or chat-first focus, legend, source↔layer linking, brush, inspector, Details and Expand form, palette within Portal tokens. Counts are measurements (X-6). Merged Apply + Update chart only under the section 5 rule.

### 8.3 Fixture views (`moment` prop, default `applied`)

Header label `fixture:` (title `fixture views of this screen · not product states`); fixture views, not business states.

| Fixture view | State axes illustrated |
|---|---|
| `proposal` | Proposal `PROPOSED` (`pp_0001` on `dr_0001`); preview `pv_0001`; Approval pending; validation `NOT_CHECKED` |
| `applied` | Proposal `ACCEPTED`; checkpoint `dr_0002`; preview `pv_0002` current. In-screen steps: Apply from `proposal` / `example` → preview running with last good; `Update chart` → `pv_0003` wins; `Undo` → restore `dr_0005` |
| `ask-region` | Task `WAITING_INPUT`; selected range (UTC + snapshot); Ask mode |
| `example` | `PROPOSED` → `ACCEPTED` → running → restore in one thread |
| `agent` | analysis `REVIEW_READY` (E1 `an_0007`); selection, coverage, exposure |
| `recover` | timed-out attempt (no artifact) + truncated attempt `an_0008`; L7; estimate vs usage |
| `study` (v5.0 P2) | source `UNBOUND`, cold entry; analysis `REVIEW_READY` (E1 `an_0006`); market-only chart; Review axis `review ready` |

Still missing: proposal `STALE`; preview failure with last-good layer.

### 8.4 Copy inventory — VERBATIM strings of the v5.0 P2 html

Html-unescaped; `<…>` = value composed by the script; `SEL` = `02-20 00:00Z → 02-24 00:00Z`, `RANGE` = `[2024-02-20T00:00Z, 2024-02-24T00:00Z)`. Every group MATCHES unless marked.

**Header** — MATCHES
- `Loop Map` · `Write indicator` · `Ask about a range` · strip `<n> <label>`: `01 Start` `02 Write` `03 Refine` `04 Verify` `05 Read` `06 Next`
- chip = label of the last Activity row: `awaiting approval` · `preview ready` · `computing preview` · `waiting for input` · `review ready`
- CTA `Apply change`; title `proposal.apply · pp_0001 on base dr_0001 · one checkpoint for source and plot refs · not registered`; inline reason while disabled `applied · next: check in 03` · `answer pending` · `nothing to apply · analysis only` · `restored · nothing to apply`
- `fixture:` (title `fixture views of this screen · not product states`) `proposal` `applied` `ask-region` `example` `agent` `recover` `study` · `route signal_notional · 1h · admitted` (title `capability view: AI Native 00 Loop Map`)
- identity (composed): `sma-regime-example · dr_0002 · 1.1.0 · workspace draft · crypto-binance-1m · BTCUSDT 1h · pins fast 12 · slow 48 · gate 0.006 · notional 1000 · vol_len 24 · example pins · not tuned`; `… dr_0001 · 1.0.0 · workspace draft · pp_0001 · …` (proposal); `… dr_0001 · 1.0.0 · workspace draft · …` (ask views); `… dr_0005 · 1.0.0 · workspace draft · restored · …`; `source UNBOUND · crypto-binance-1m · BTCUSDT 1h · fixture bars · no source needed for analysis`
- `switch alpha · opens the workspace picker · this conversation stays with this workspace`
- picker: `this workspace` (title `current workspace`) · `no source pinned · this conversation keeps its analysis` · the two other rows, footer and `Open Alpha Import`: unchanged since v4.5, verbatim in the `839d7da` spec §8.4

**Left panel, inspector** — MATCHES
- `Layers` `Tools` · `Market` `Study` `Target preview` `QuantBT` `Alpha` · `workspace draft` · `none` `source UNBOUND` (`no source pinned · pick or create one`) · `UNBOUND · no source` · `BTCUSDT 1h candles` `dataset · fixture` (title `dataset · price · fixture bars · current`) · chips `BTCUSDT` (`receipted · imported alpha runs here`) `ETHUSDT` `SOLUSDT` (`built-in only · no receipt`) `1h` (`current clock`) `4h` `1d` (`resampled from 1m · published`)
- Study / Target / QuantBT rows (`SMA fast (12)` … `run · NOT_APPLICABLE`): unchanged since v4.5, verbatim in the `839d7da` spec §8.4
- Tools: unchanged since v4.5, verbatim in the `839d7da` spec §8.4; plus `no source · no helpers` and, in [`study`], only `portal library` `NOT_AVAILABLE`
- `Bar inspector` · `preview` / `pinned · preview` / `bars only` · `bar` `ohlc` `volume` `fast` `slow` `target` `trace` `execution` · `warmup · not evaluated` · `<n> · gate open` / `<n> · gate closed` · `v <n> · fixture` · trace `NOT_PUBLISHED` · execution `UNBOUND` (`nothing selected · no run bound · a preview is not a fill`) · `UNBOUND · no source`

**Chart shell** — MATCHES (shared code with 01)
- toolbar: as `01_start_research.md` §8.4, plus `Undo · selected range sketch` · `Redo · nothing to redo`
- Symbol popover, TF menu (`1 minute` … `1 month`), rail titles: shared chart-shell strings, as `01_start_research.md` §8.4 (full lists in the `839d7da` spec).
- legend: as 01 §8.4, plus `SMA 12` `SMA 48` · `not computed` · `hide` `inputs` `helper doc · Indicators.sma` `remove from chart` · receipt chip `pv_0001 · proposal digest` / `pv_0002 running · showing pv_0001` / `pv_0002 · dr_0002 · current` / `pv_0003 · dr_0002 · current` / `dr_0005 · preview reused` · pane 2 `mean_abs_return · <vol_len 24|slow 48>` + `candidate` · pane 3 `target · <dr_0001|pp_0001|dr_0002|dr_0005> · step`; [`study`] candles only
- series `SMA fast (12)` `SMA slow (48)` `mean_abs_return (vol_len 24)` `mean_abs_return (48)` `signal_notional — target preview` · `gate 0.006` · overlay `@selected-range · SEL · <n> bars`
- range bar: as `01_start_research.md` §8.4.
- Library dialog: as 01 §8.4 and the v4.5 rows (verbatim in the `839d7da` spec §8.4); runs `UNBOUND · no run selected`; `source` `<dr_0001|dr_0002|dr_0005> · <version>`; note `helpers are found by parsing the alpha source · plot binding is workspace metadata` DIVERGES (discovery does not bind; no VD-V50 id)

**Dock** — MATCHES
- `Alpha Editor — Python` · `Source` `Inputs` `Plots` `Console` · `pp_0001 · base dr_0001 · proposed` · `dr_0001 → dr_0002 · <applied|pending>` · `… · applied · restored as dr_0005` · `source UNBOUND · no draft` · `4 plots · <rev>` · `5 of ≤ 12 params` · `<rev> · task log`
- toolbar `Check` (`Check runs on 03 · Refine`) · `Review changes` (`show the diff hunks in Source`, `no source · no changes`) · `Run with QuantBT` (`runs go through 04 Verify`) · `Update chart` (`preview.request · dr_0002 on the current binding · a newer request supersedes pv_0002 · never applies source`; `chart already shows <dr_0002|dr_0005>`, `chart already shows pv_0001 · Apply change writes the source`, `Ask never edits · switch to Build`, `no source · nothing bound to redraw`)
- cold entry [`study`]: `source UNBOUND · no source pinned · chat and analysis work without one` · `Blank study` (`starts an empty workspace draft · provenance kept · nothing registered`) `Start from template` (`creates a workspace draft from sma-regime-example 1.0.0 · provenance kept`) `Pick a source` (`opens the source picker · registered sources open read-only`) `Import source` (`/research/quantbt/alpha-import`) `Continue analysis` (`keeps an_0006 in this focus · no source needed`) · `an E1 analysis needs data only · no alpha, no registry entry, no signal_notional` · `nothing is written until you pick or create a source` · `Inputs · NOT_APPLICABLE · no source pinned` · `plot binding · NOT_APPLICABLE · no source pinned` · `analysis · an_0006 · scratchpad lane · ok` · `preview · UNBOUND · no source`
- diff (candidate source, LCS, context 0) and its removed lines: unchanged since v4.5, verbatim in the `839d7da` spec §8.4
- Inputs `Inputs · from parameter_space` · `example pins · not tuned` · `name` `kind` `range` `dr_0001` `<dr_0002|pp_0001>` · `int_range` `float_range` `fixed` · `5–20 step 1` `24–80 step 2` `0.002–0.02 step 0.002` `value 1000` · `NOT_APPLICABLE`
- Plots (`binding is workspace metadata · source file unchanged`, 4 rows, `bound` `candidate` `step`): unchanged since v4.5, verbatim in the `839d7da` spec §8.4
- Console `published log only · source has no IO` · `preview · <pv_0001 · proposal digest|pv_0002 · dr_0002|dr_0001> · fixture <n> bars · warmup 96 · ok` · `preview · pv_0002 · dr_0002 · running · last good pv_0001 kept` · `preview · pv_0003 · dr_0002 · fixture <n> bars · ok · pv_0002 response dropped` · `preview · dr_0005 · same digest as dr_0001 · reused` · `task · Source change proposed · pp_0001 on dr_0001` · `task · Source change applied · checkpoint dr_0002` · `task · restore · checkpoint dr_0005 · history kept` · `task · Chart change offered · dr_0001` · `parse · NOT_RUN · Check runs on 03` · `gates · NOT_RUN`

**Agent column** — MATCHES
- `Conversation` `Activity` `Context` · `Expand conversation · long-form answers, code and tables`
- `you` `14:04Z` `Give the volatility gate its own window instead of reusing slow.` · `agent · build` `Proposal pp_0001 on dr_0001: vol_len feeds mean_abs_return, 1.0.0 → 1.1.0; preview dotted.` · `Applied: checkpoint dr_0002 · 1.1.0 · workspace draft. Nothing is checked or run yet.` · `Applied: checkpoint dr_0002 · 1.1.0. Its preview is still running; the chart keeps the last good layer. Nothing is checked or run.` · `14:07Z` `Restored: new checkpoint dr_0005 with the dr_0001 bytes. dr_0002, pp_0001 and their previews stay in history; nothing is deleted.`
- card `Source change` `Own window for the gate` `PROPOSED` / `APPLIED` · `proposal` `pp_0001 · base dr_0001 · payload sha256:5e1f…` (`proposal id and payload digest · applies only while dr_0001 is the head (CAS)`) · `adds` `vol_len · int_range 24–80 step 2` · `keeps` `SMA logic · notional 1000 · close[:-1]` · `preview` `pv_0001 · dotted · fixture bars` / `pv_0002 running · chart keeps pv_0001` / `pv_0002 · solid · fixture bars` / `pv_0003 · solid · fixture bars` / `dr_0005 · preview reused` (`preview receipt · fixture bars · not a QuantBT result`) · `gates` `not run · Check in 03` · `pane` `2 · candidate` · `source` `Indicators.mean_abs_return · pp_0001` · `checkpoint` `dr_0002 · 1.1.0 · from the apply receipt` / `dr_0002 · then restore dr_0005`
- `Review diff` (`show the diff hunks in Source`) · `Reject` (`keeps dr_0001 unchanged`) · `Undo to dr_0001` (`draft.restore · new checkpoint dr_0005 with the dr_0001 bytes · runs and receipts are never deleted`), then inline `restored · dr_0005` · `example` `Apply change` (`proposal.apply · pp_0001 on base dr_0001 · checkpoint kept for undo`)
- `ask-region`: `14:06Z` chip `@selected-range SEL` (title `@selected-range → RANGE · <n> bars · snapshot fixture-600 · seed 20261008 · alias #456 → #551 · display only · dr_0001`) · `Why does the target stay 0 in this range?` · `agent · ask` `mean_abs_return(48) stays below gate 0.006 on <below> of <n> bars, so the target holds at 0. Shade those bars?` · `Chart change` `Shade gate-closed bars` `awaiting answer` · `Sketch shading · RANGE` · `unchanged · dr_0001` · `basis` `fixture preview` · `condition trace` `NOT_PUBLISHED` · `Yes · switch to Build` (`Ask never edits — the shading is drawn only in Build`) · `No` (`keep the chart as is`)
- `example`: `14:03Z` `mean_abs_return(48) sits below gate 0.006 on <below> of <n> bars, so the target holds at 0. Ask never edits; switch to Build for a change.`
- `study` (v5.0 P2): `13:52Z` `How often do hourly bars range more than 1.5 % high to low here, and do they cluster?` · `No source is pinned and none is needed: this reads the bars only. I count on the fixture data, then check how close the matches sit.` · `Analysis artifact` `an_0006` `REVIEW_READY` · `question` `hourly bars with range ≥ 1.5 % of the open · do they cluster` · `definition` `(high − low) / open ≥ 1.5 % · cluster = another within 3 bars · known at bar close` · `coverage` `<n> of <n> fixture bars · <ts> → <ts>` · `episodes` `<n> of <n> fixture bars` · `clustered` `<n> of <n> within 3 bars of another` · `source` `UNBOUND · not needed for E1` · `usage` `0.2 s cpu · 38 MiB · receipt an_0006` · `Open code` · `Draft a source from this` (`Build proposes a new workspace draft · nothing is written until you apply`) · `13:53Z` `This is exploratory, not evidence. To build an indicator from it, pick a source or start a blank draft in the editor; nothing is registered.` · Expand `The range is known when the bar closes. …`, 3-line code, table `ts` `range / open` `within 3 bars of another`
- `agent` (`an_0007` card, 9 rows, `Find counterexamples`, `Open code`, 14:07Z): unchanged since v4.5, verbatim in the `839d7da` spec §8.4; chips `@chart` `@selected-range`
- `agent` 14:08Z (`source explanation`, three answers): unchanged since v4.5, verbatim in the `839d7da` spec §8.4
- `recover` (timed out, rescope, `an_0008` 8 rows, `Rerun · same binding`, `Next page`, 14:07Z): unchanged since v4.5, verbatim in the `839d7da` spec §8.4; plus inline `no cursor · every match is already returned` when no cursor
- Next: `Next: apply the change → 03 Refine` · `Next: check the candidate → 03 Refine` · `Next: build again, or check dr_0005 → 03 Refine` · `Next: answer, then apply → 03 Refine` · `Next: test the claim → 03 Refine` · `Next: page the rest or test a claim → 03 Refine` · `Next: test the claim, or pick a source to build`
- ledger `changes · <n> <status> · checkpoint · <none|dr_0002 · undo available|dr_0005 · restore of dr_0001 · history kept>`
- Activity: `fetching context` `@source dr_0001 · user ask` · `composing proposal` `Source change · pp_0001 on base dr_0001` · `computing preview` `pv_0001 · proposal digest · fixture bars` · `awaiting approval` `Apply change · pp_0001` · `approved` `Apply change · pp_0001 · checkpoint dr_0002` · `computing preview` `pv_0002 · dr_0002 · <accepted revision|request current · chart keeps pv_0001>` / `pv_0003 · Update chart · supersedes pv_0002` · `preview ready` `pv_0002 · dr_0002 · current` / `pv_0003 · current · pv_0002 response dropped` · `approved` `Undo · draft.restore · checkpoint dr_0005` · `preview ready` `dr_0005 · same digest as dr_0001 · reused` · `waiting for input` `Yes · switch to Build, or No` · `@selected-range RANGE · dr_0001` · `data binding · BTCUSDT 1h · fixture bars · source UNBOUND` · `wide bars · 0.2 s cpu · 38 MiB` · `an_0006` · `dr_0001 · fixture bars · ok` · `condition trace · NOT_PUBLISHED` · `Chart change · Shade gate-closed bars` · `selected range · 0.1 s` · `computing statistics` `episodes · 0.4 s cpu · 61 MiB` · `scan · wall limit 60 s · timed out` (`sandbox wall limit · example · not measured`) · `rescoped · 0.6 s cpu · 74 MiB · receipt an_0008` · `an_0008 · <truncated>`
- controls `Stop agent` `Pause` `Steer` `Resume` `Branch` with their titles, `cancel run · NOT_AVAILABLE · Run Progress only`, `Receipts ›`: unchanged since v4.5, verbatim in the `839d7da` spec §8.4; new inline `Pause · no experiment · Steer · no experiment · nothing to steer` (`recover`: `no running experiment`) · `agent idle · nothing to resume`
- Context `brief` `pinned` / `not pinned` · `source` `dr_0001 · 1.0.0 · sha256:03bd2225…` (+ ` · pp_0001 proposed`) / `dr_0002 · 1.1.0 · sha256:7c41e9a0…` / `dr_0005 · 1.0.0 · sha256:03bd2225… · restore of dr_0001` / `UNBOUND` · `inputs` … / `NOT_APPLICABLE · no source` · `data` `crypto-binance-1m · BTCUSDT 1h · fixture bars in this hi-fi` · `inputs` `pins fast 12 · slow 48 · gate 0.006 · notional 1000<, vol_len 24> · example · not tuned` · `chips` · `provider` `claude · server-side adapter · key never in prompt` · `policy` `private source stays on admitted providers · swap keeps the research` · `E1 · exploratory analysis` · `0 of 1 heavy · 0 new runs · <0.4|0.6|0.2> s cpu used` · `3.1k in · 0.9k out · 2 tool rounds` / `2.4k in · 0.8k out · 3 tool rounds` / `1.6k in · 0.5k out · 2 tool rounds` · titles `compute ladder · same level as the card` `compute budget · example · not measured` `model budget · example · not measured` `exposure ledger · what this branch has read` · `Details ›` (`binding details · hashes, cutoff, snapshot, receipts, tools called`) · `run` `UNBOUND` (`nothing selected · no run bound`) · `exposure` `retrospective · fixture range read · holdout not read · per evaluation unit`
- chips `@chart` `@source` `@indicator` `@selected-range` / `@selected-range SEL` `@run` `@window` · `@chart → BTCUSDT 1h · 3 panes · fixture bars` · `@chart → BTCUSDT 1h · bars #330 → #604 · fixture bars` · `@chart → BTCUSDT 1h · candles only · fixture bars` · `@source → <ref>` · `@source · UNBOUND · no source pinned` · `@indicator → mean_abs_return(known, <vol_len|slow>) · pane 2` · `@indicator · UNBOUND · no source, no helpers` · `@selected-range · no selection` · `@run · UNBOUND · nothing selected` · `@window · UNBOUND · no run selected · no windows`
- popover `BTCUSDT 1h · viewport bars #0 to #599 · <3 panes|candles only>` / `BTCUSDT 1h · viewport bars #330 to #604 · 3 panes` · `fixture bars · synthetic` · `whole file · <n> lines` · `pp_0001 proposed · enters context once applied` · `pane 2 · bound` · `pane 2 · candidate` · `RANGE · <n> bars` `snapshot fixture-600 · seed 20261008` `alias #456 → #551 · display only` `dr_0001 · fixture preview` · `pinned only when you send · hover never rewrites chat`
- composer (agent column and Expand, one draft text; textarea name `Message`) `Ask about the chart, or describe a change to the draft…` · `Ask` `Build` · `Build does not run QuantBT by itself` · `Stop` (`Stops the agent task. Stopping the agent does not cancel a QuantBT run.`) · `Send` · `Actions · shortcuts for the conversation`
- Actions `Actions` · `shortcuts · the agent also understands plain requests` · nine rows as in the `839d7da` spec §8.4, one renamed: `Analyze this` (VD-V50-01-6), title ends `analysis.execute` (title of a disabled row = reason · does) · inline reasons `SOURCE_UNBOUND · no run source bound · registration lives on 03` / `SOURCE_UNBOUND · no source pinned` · `no baseline run` `nothing kept yet` `no plan` `needs a registered version`

**Overlays** — MATCHES
- Expand `Conversation · expanded` · `Esc` · `×` (`close`) · long texts of `an_0007`, 14:08Z and `an_0008`: unchanged since v4.5, verbatim in the `839d7da` spec §8.4 · composer at the bottom (as the agent column) + `Back to layout` (`closes the expanded view · draft text kept`)
- code (`an_0007`, 11 lines): unchanged since v4.5, verbatim in the `839d7da` spec §8.4
- tables (`an_0007` matches, `an_0008` page, context pack, event study `synthetic · not shown`, plot captions): unchanged since v4.5, verbatim in the `839d7da` spec §8.4; context-pack `detail` row changed (Agent column above)
- Details drawer `Details · <dr_0001 · BTCUSDT 1h|source UNBOUND · BTCUSDT 1h>` · `binding` `receipts` `audit` · `alpha` `sma-regime-example · dr_0001 · not required` (`workspace draft pinned by you · not required for an E1 analysis`) / `UNBOUND` (`no source pinned · an E1 analysis needs data only`) · `draft · version · source digest` · `crypto-binance-1m · BTCUSDT 1h · fixture #0 → #<599>` (`fixture bars in this hi-fi · not crypto-binance-1m data`) · `snapshot` `fixture-600 · seed 20261008` (`fixture snapshot ref · synthetic bars · not a crypto-binance-1m snapshot`) · `cutoff` (`no information cutoff recorded for <an_0007|an_0006>`) / `14:05Z · an_0008` (`information cutoff of the an_0008 rerun`) · `clock` `UTC-naive · bar close · no offset applied` (`crypto convention · timestamps never shifted for display`) · `engine` `py311-analysis-2 · scratchpad` (`analysis image · scratchpad runtime · not the QuantBT engine`) · `an_0007 · scratchpad lane` (`Analysis artifact · REVIEW_READY`) / `an_0006 · scratchpad lane` (`… · source UNBOUND`) / `an_0008 · scratchpad lane` (`Analysis artifact · REVIEW_READY · rescoped rerun`) · `timed out` `year scan · NOT_PERSISTED` (`analysis timed out · no output produced · no artifact id`) · `open ›` (`opens the analysis receipt read-only · scratchpad lane · never an evidence lane`, `not persisted · timed out`) · `tools called` `1 · resolve context · ok · 0.1 s` · `2 · find episodes · ok · predicate + coverage` · `3 · execute analysis · ok · 0.4 s cpu` · `1 · execute analysis · timed out · 60 s` · `2 · read window · ok · fixture range` · `3 · execute analysis · ok · 0.6 s cpu` · `2 · execute analysis · ok · 0.2 s cpu` · titles `context.update · …` `market.find_episodes · …` `analysis.execute · …` · `exposure` as Context · `approvals` `none · analysis within quota` (`E1 analysis runs inside the scratchpad quota · no approval needed`) · `transitions` · `model turns` `<3|2> turns`

**Footer** — MATCHES: `FIXTURE BARS · synthetic · not crypto-binance-1m` · `source basis → docs/screens/02_write_indicator.md`

Accessible names (not on-screen): the v4.4 `aria-label` set plus the Expand composer copies (`Actions`) and the textarea name `Message`.

### 8.5 Accessibility

v4.3 facts (AUDIT-v43, 1680 × 1000): banner / navigation / main landmarks; three `aria-modal` dialogs; focus to `Close` on open, Tab trapped, `Esc` returns focus; Activity in `aria-live="polite"`; Expand grids `role="group"`, plot `role="img"` (VD-V43-02-1); reduced motion; 0 unnamed buttons. Guide §8.5 adds: test 1280 / 1440 / 1680 px with real fonts, zoom and keyboard (RV45-09, UXB-T015); keep CTA and composer when narrow; disabled reasons visible as text (v5.0 P2; dock / chart toolbar keep `title`); chart text alternative and keyboard inspector ABSENT. Meaningful text at 4.5:1: since v5.0 P2 typed absences, captions, keys and grey chips use ink-soft `#4e5a6e`; `#939db0` stays on separators, placeholders and disabled strokes (token VD-V43-X-1 with Bobby).

## 9. Errors, recovery, cold entry, post-success

| Situation (guide §20, §6.3) | Ran | Did not | Next valid action | Mock |
|---|---|---|---|---|
| source changed while proposal pending | the edit | apply (CAS reject) | 3-way diff or regenerate; no overwrite | ABSENT |
| older preview response after a newer request | both | old one becoming current | none; no jump back | in-screen: `pv_0003 · current · pv_0002 response dropped`. MATCHES |
| preview failed after Apply persisted | Apply | preview | retry preview; Apply not reported failed (UXB-T017) | ABSENT (running moment drawn, failure not) |
| preview failure, current revision | request | new layer | last-good layer with stale badge | ABSENT (03 draws it) |
| duplicate Apply click | one command | second checkpoint | same receipt | not drawn |
| analysis wall / CPU timeout | sandbox start | output | rescope or rerun within limits | `analysis timed out` MATCHES |
| output too large | full scan | rows past cap | `Next page` on persisted cursor | `output truncated` MATCHES |
| data gap / short history | resolve | silent fill | other range with consent | ABSENT |
| resource unavailable | queue check | job | wait with position or rescope | ABSENT |
| provider fails before / after a tool | turn / tool receipt kept | reply | retry conversation; no repeated tool | ABSENT (01 draws it) |
| login expired; ACL revoked; ref redacted; stale deep link | — | new action / read | re-auth then reconcile; access-changed; tombstone; choose valid context | ABSENT |

**Cold entry:** chat usable; no source → Path B available, Path A offers create / pick (section 2). Mock [`study`]: dock panel `Blank study` · `Start from template` · `Pick a source` · `Import source` · `Continue analysis`. MATCHES.

**Post-success:** source path → proposal `ACCEPTED`, `dr_0002` (apply receipt), preview `pv_0002` current, CTA `applied · next: check in 03`, Next to 03. Analysis path → artifact `REVIEW_READY`, kept on reload (VS-F), next `Test this claim` / `Save lesson` / new question in the same focus.

## 10. Integration handoff and return context

- **Resolver (§8.3):** `workspace_id`, `target_key` `ai_native_write`, `session_id`, `view_context_id`, `source_ref`, `return_target_key`; no code, prompt or data in the URL; mock query params are not a contract.
- **Entry (§14.5):** Alpha Source “Suggest a controlled change” lands on 06 (`04_PORTAL_WIRING.md` §8.4) and reaches 02 only through the child draft it creates → registered source ref, span, invariants, read-only parent. Run Library / Evidence / Compare land on 05, Lineage on 06.
- **Exit to 03:** exact accepted revision (`WORKSPACE_REVISION` + digest), Plot Binding revision, motivating analysis refs (§3.2); never unsaved source.
- **Exit to Alpha Import:** `Open Alpha Import` → `alpha_import` via the resolver.
- **Return:** `return_context_ref`; Back restores source, editor tab, selected range, analysis and unsent composer text; dispatches nothing (UXB-T011). Unsaved buffer is local with an indicator (§8.2).
- Navigation availability ≠ execution availability: card `AVAILABLE` for cold entry.

## 11. Acceptance IDs and evidence requirements

Guide rows (§6 acceptance, §22–§23).

| Id | Guide | Scenario | Required result | Status | Mock | Evidence | Runtime |
|---|---|---|---|---|---|---|---|
| 02-A01 | §6.3 acc. 1 | same source, data, pins, alignment | equivalent target | SPECIFIED | MATCHES (fixture port) | real preview vs engine | NOT_RUN |
| 02-A02 | §6.3 acc. 5 | agent cites an analysis | artifact numbers, never model-computed | SPECIFIED | MATCHES in copy | artifact refs in response audit | NOT_RUN |
| 02-A03 | UXB-T001 · §23.2 | cold chat, no alpha / data | answers; no preflight / run | SPECIFIED | ABSENT (`study` binds data) | browser | NOT_RUN |
| 02-A04 | UXB-T002 · §23.2 | E1 formula, no data | analysis profile only | SPECIFIED | ABSENT | fixture + browser | NOT_RUN |
| 02-A05 | UXB-T003 · §23.2 · §6.3 acc. 4 | E1 candles, no alpha | binding + receipt; no registry effect | CONTRACT_DEFINED (C02) | MATCHES (`study`) | fixture, DB assertions | NOT_RUN |
| 02-A06 | UXB-T004 · §23.2 | target question, no source | asks only for the missing source | SPECIFIED | ABSENT | fixture | NOT_RUN |
| 02-A07 | UXB-T005 · §23.2 | direct entry, no draft | inline create / picker; chat usable | SPECIFIED | MATCHES (`study`) | browser | NOT_RUN |
| 02-A08 | UXB-T008 · §23.2 | focus chat, long analysis | composer usable in focus | SPECIFIED | MATCHES | browser | NOT_RUN |
| 02-A09 | UXB-T009 · §23.2 | switch alpha, late response | B never shows A | SPECIFIED | ABSENT | fault injection | NOT_RUN |
| 02-A10 | UXB-T011 · §23.2 | handoff + Back | context and composer kept | SPECIFIED | ABSENT | browser | NOT_RUN |
| 02-A11 | UXB-T013 · §23.2 | same selected scope | header / chat / Activity agree | SPECIFIED | MATCHES | fixture snapshot | NOT_RUN |
| 02-A12 | UXB-T015 · §23.2 | 1280 / 1440 / 1680, keyboard, contrast | CTA / composer kept | SPECIFIED | partial (contrast, inline reasons; sizes unmeasured) | browser | NOT_RUN |
| 02-A13 | UXB-T017 · §23.3 | Apply source + binding | atomic; preview failure no rollback | SPECIFIED | partial (receipt, running moment; failure ABSENT) | Postgres + browser | NOT_RUN |
| 02-A14 | UXB-T018 · §23.3 | base conflict | CAS reject | SPECIFIED | ABSENT | Postgres | NOT_RUN |
| 02-A15 | UXB-T019 · §23.3 | Undo | new checkpoint, history kept | SPECIFIED | MATCHES (`dr_0005`) | fixture | NOT_RUN |
| 02-A16 | UXB-T020 · §23.3 | edit registered version | read-only / branch | SPECIFIED | MATCHES | browser | NOT_RUN |
| 02-A17 | UXB-T021 · §23.3 | old receipt after source change | stale by dependency | SPECIFIED | ABSENT | fixture | NOT_RUN |
| 02-A18 | UXB-T026 · §23.3 | `plots` in output v1 | rejection shown | SPECIFIED | ABSENT | real analyzer | NOT_RUN |
| 02-A19 | UXB-T027–T030 · §23.3 | artifact crash; unknown fields; large ids, decimals | no READY on missing file; strict reject; 0 ≠ absence | SPECIFIED | ABSENT | fault injection, contract tests | NOT_RUN |
| 02-A20 | UXB-T033 · §23.4 · §6.3 acc. 2 | colour / pane change | digest unchanged | SPECIFIED | ABSENT | contract | NOT_RUN |
| 02-A21 | UXB-T077 / T078 · §23.6 | prefix perturbation; HTF / timezone | invariant; no leakage | SPECIFIED | ABSENT | real loader | NOT_RUN |
| 02-A22 | UXB-T079 · §23.6 | overlapping / censored events | counts per method | SPECIFIED | MATCHES | fixture + real data | NOT_RUN |
| 02-A23 | UXB-T081 / T082 · §23.7 · §6.3 acc. 3 | pan overlap; `close` vs `close[:-1]` | same semantics; right slice | SPECIFIED | DIVERGES | real preview | NOT_RUN |
| 02-A24 | UXB-T083–T085 · §23.7 | marker time; threshold drag; executable patch | kept; no write; reject | SPECIFIED | ABSENT | contract + browser | NOT_RUN |
| 02-A25 | UXB-T086 / T087 · §23.7 | sandbox egress / limits | blocked; typed failure | SPECIFIED | MATCHES in copy | real sandbox | NOT_RUN |
| 02-A26 | VS-A · §22.1 · §6.3 acc. 4 | no alpha → analysis → hypothesis | artifact with selection, coverage, code, env, usage; no Import / run | CONTRACT_DEFINED (C02) | MATCHES (`study`) | real data, DB assertions, memory | NOT_RUN |
| 02-A27 | VS-F · §22.6 | provider fails after tool | artifacts kept; no new compute | SPECIFIED | ABSENT | fault injection | NOT_RUN |

Pack rows (re-numbered; old id in brackets). Evidence = built-in browser 1680 × 1000, console 0 errors, AUDIT of that version; word counts moved to section 12.

| Id | Scenario | Required result | Status | Mock | Evidence | Runtime |
|---|---|---|---|---|---|---|
| 02-T01 (T01) | load, no props | `applied`; solid candidate; CTA `applied · next: check in 03` | MOCKED | MATCHES | v3 | NOT_RUN |
| 02-T02 (T02) | `proposal` | dotted; `PROPOSED`; CTA enabled; `awaiting approval` | MOCKED | MATCHES | v3 | NOT_RUN |
| 02-T03 (T03) | proposal → `Apply change` | `applied`, `pv_0002` running, chart keeps `pv_0001` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T04 (T04) | `Review diff` | Source, 8 lines | MOCKED | MATCHES | v3 | NOT_RUN |
| 02-T05 (T05) | Inputs, every view | 5 rows; `NOT_APPLICABLE`; `example pins · not tuned` | MOCKED | MATCHES | v3 | NOT_RUN |
| 02-T06 (T06) | `ask-region` | range 330–604; overlay `SEL`; pinned `#500`; inset old line 44; `answer pending` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T07…T10 | ask-region answer count; page scan (no evidence labels, no `AN-BE-`, no Activate / Publish); `scrollWidth` 1680; agent / dock tabs | as 8.4 | MOCKED | MATCHES | v3–v3.1 | NOT_RUN |
| 02-T11 (T11) | picker, popovers, Layers / Tools | rows as 8.4; `Update chart` only while `pv_0002` runs | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T12 (T12) | chart shell, Library | one-line toolbar; no legend overlap; Rectangle + Undo in ask-region; `×` closes | MOCKED | MATCHES | v3.3 | NOT_RUN |
| 02-T13 (T13) | `agent` | `an_0007` `REVIEW_READY`, 9 rows; drawer `not required` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T14 (T14) | `agent` Activity, Context | controls + inline reasons; exposure per evaluation unit | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T15 (T15) | `+`, `@chart`, `Esc` | 4 enabled, 5 disabled with visible reasons | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T16 (T16) | `Open code` / `Expand`; close 3 ways | long text, code, table; composer + `Back to layout` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T17 (T17) | `+` / `Expand` elsewhere | drawn; same Actions | MOCKED | MATCHES | v4.0 | NOT_RUN |
| 02-T18…T22 | `recover`: messages, grey chips with four-part titles, `an_0008` 8 rows, `estimate` / `usage` / `code` titles, Rerun / `Next page`, Expand, Activity (timed out, rescoped, truncated) | as 8.4 | MOCKED | MATCHES | v4.1 | NOT_RUN |
| 02-T23…T29 | `agent` / `recover` Details and Receipts: drawer rows, `open ›` to Expand, disabled `year scan · NOT_PERSISTED`, Esc order, Expand context pack / event study / plot, 5 messages, no drawer entry elsewhere | as 8.4 | MOCKED | MATCHES | v4.2 / v4.4 | NOT_RUN |
| 02-T30 (T30) | focus, a11y tree | focus / trap / return; 2 groups, 1 img; live Activity; 0 unnamed | MOCKED | MATCHES | v4.3 | NOT_RUN |
| 02-T31 (T31) | v4.4 strings | as 8.4; `example` chip without overlay (VD-V44-02-1) | MOCKED | MATCHES | v4.4 | NOT_RUN |
| 02-T32 | `study` | `source UNBOUND`, candles only, cold panel 5 buttons, `an_0006`, chip `review ready` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T33 | `proposal` → Apply → `Update chart` | `pv_0003 · current · pv_0002 response dropped`; chip `preview ready` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T34 | `applied` → `Undo to dr_0001` | `dr_0005 · 1.0.0 · workspace draft · restored`; baseline chart; `restored · dr_0005` | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T35 | every view | `fixture:` label; chip = last Activity row; disabled reasons visible; no `NOT_PUBLISHED` for a missing run | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T36 | URL `#<view>` | `#<view>` fragment opens that fixture view; unknown values fall back to the prop | MOCKED | MATCHES | v5.0 P2 | NOT_RUN |
| 02-T37 | §23.7 UXB-T094 injection · T097 artifact sanitizing (P3 mapping) | no patch or href from model text | SPECIFIED | ABSENT | sandbox + browser (codex) · **V1.1:** T094 and T097 owner T | NOT_RUN |

## 12. Changelog and superseded rules (non-normative)

Full pre-v5.0 text: git commit `839d7da`, `docs/screens/02_write_indicator.md` and `docs/flows/F02_write_indicator.md`.

- v5.0: twelve sections, F02 merged, guide §6.3.
- v5.0 P2 (2026-10-16): drawn VD-V50-02-1 … 02-7, X-1 … X-5, X-7 … X-10, `fixture:` (00-3); `#939db0` 44 → 10 lines. Removed: `demo:`; identity `PROPOSAL` / `CANDIDATE` / `ASK`; `writes dr_0002 · 1.1.0 …`; `same as Apply change · …`; `Applied as candidate dr_0002 · 1.1.0. …`; `Source change · diff dr_0001 → dr_0002`; `restores the workspace; …`; `@fold · …`; `@run · NOT_PUBLISHED · …`; `@selected-range #456 → #551`; `needs a checked candidate · gates run on 03`; `no evidence`; `holdout untouched`; drawer `snapshot` `NOT_RESOLVED`; `Analyse with code`; `research.resolve_context`, `market.read_window`; `§5.4`.
- v5.0 P4 follow-up 4 (2026-10-16): guide double-check closure: §1 authority vs artifact-kind note, §10 entry action lands on 06, VD-V50-02-8 (03_BE §4.11).
- v5.0 P4 follow-up 3 (2026-10-16): chart `localization.locale` `en-US` (axis labels no longer follow the browser locale).
- v5.0 P3 (2026-10-16): §8.1 responsive fixes; legend button `aria-label` (B-16); see `docs/05_ACCEPTANCE.md`.
- Still open: Plot Binding timestamp rule / alignment and “Plot this helper” (no VD-V50 id); Library discovery note; §8.3 gaps; 3-way diff; VD-F02-2 remainder.
- 2026-10-22 · V1.1 ownership update (thanhvuong) · owner remap; §3 current behaviour wins over this changelog.

**Decisions touching this screen** (from `03_BACKEND_DEPENDENCIES.md` §4)

| id | decided | status |
|---|---|---|
| `VD-V50-02-1` … `VD-V50-02-7`; `VD-V50-X-1` … `X-5`, `X-7` … `X-10`; `VD-V50-00-3` (label) | guide v1.1 adoption on 02 | drawn v5.0 P2 |
| `VD-V50-X-6` | word counts are measurements | accepted |
| `VD-V50-01-6` | `Analyze this` on 01–06 | drawn v5.0 P2 |
| `OD-1`, `OD-4`, `VD-V32-X-1`, `VD-V40-X-2` | agent in user session; preview location; alpha switch; `E0 … E5` visibility | open (OWNER) |
| `VD-E5`, `VD-V40-03-4` | chip tones for one label | superseded by X-3 tones (v5.0 P2) |
| `VD-F02-1` | no pinned draft | resolved v5.0; drawn `study` |
| `VD-F02-2` | `Reject`, `Yes · switch to Build`, `No` are no-ops | partly resolved: `Undo` drawn v5.0 P2; three no-ops open |
| `VD-V31-02-5`, `VD-V40-02-2` | Update chart = Apply; probe reason | superseded by VD-V50-02-1 / 02-7 |
| `VD-V31-02-4` | `@fold` chip | superseded by X-7 (`@window`) |
| `VD-V42-02-9` | drawer `snapshot` `NOT_RESOLVED` | superseded by 02-3 (fixture snapshot ref) |
| `VD-V42-02-1`, `VD-V44-02-1` | forward returns `synthetic · not shown`; `example` pins an undrawn range | open (OWNER) |
| `VD-V43-X-1`, `VD-V43-X-2`, `VD-V43-X-3` | mute token, tablet, headings | open (OWNER); X-10 drawn |
| `VD-V33-X-1`, `VD-V36-02-1`, `VD-V40-02-3`, `VD-V41-02-6`, `VD-V40-03-3`, `VD-V40-X-1`, `VD-V41-X-1`, `VD-V42-X-1` | word caps | closed: measurement only (X-6) |
| `VD-F02-3`, `VD-F03-3`, `VD-V31-*`, `VD-V32-02-*`, `VD-V33-02-*`, `VD-V35-X-1`, `VD-V40-02-1/4/5/6`, `VD-V41-02-1…5`, `VD-V42-02-2…10`, `VD-V43-02-1`, `VD-V43-X-4/5`, `VD-V44-X-2/3`, `VD-V44-02-2` | earlier pack decisions (rows in the `839d7da` spec) | accepted / resolved v3.0–v4.4 |
