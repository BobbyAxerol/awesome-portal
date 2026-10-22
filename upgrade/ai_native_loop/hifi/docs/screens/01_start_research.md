# SPEC 01 · Start Research — current definition (v5.0)

| Item | Value |
|---|---|
| Status | SPECIFIED (guide v1.1) · CONTRACT_DEFINED for Send with a data-only context (guide §27.3 C02) · MOCKED (hi-fi v5.0 P2; v4.5 html sha256 `1c5a6335cc4f5359` at `839d7da`) · IMPLEMENTED: none · QUALIFIED: none |
| Baseline | guide v1.1 `AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` sha256 `be754e69b7a53935` §6.2; guide V1 (B02) §1.1–1.3, §3.1–3.2, §4.1–4.2, §8.4, §19.1–19.5; v4.5 pack commit `839d7da` |
| Owners | Bobby (owner), codex (backend authority), Claude Fable (frontend / UIUX), opencode (contract bridge) · **V1.1, supersedes the P4 list:** Bobby: owner, provider bridge, QuantBT; thanhvuong: AI Native FE and domain BE; V11 §2.1 |
| Contract refs | guide §6.2, §5.1–5.5, §7.1–7.3 (`conversation.send`, `context.update`, `analysis.execute`, `market.find_episodes`, `navigation.resolve`), §11.2 families (sessions, messages, context, task control, drafts, analyses, market-context, profiles, navigation), §11.4, §15.1–15.3, §16.1, §16.5, §21.2; §27 C01 (`SourceRef`, `Bound<T>`, `DataBinding`) and C02; AN-BE-03, AN-BE-05, AN-BE-06, AN-BE-09, AN-BE-10 (`03_BACKEND_DEPENDENCIES.md` §1) · **V1.1:** owners per OWNERSHIP_AND_GAPS §3 |
| Route / target key | `/research/quantbt/ai-native/start` · `ai_native_start` (mounting proposal, `04_PORTAL_WIRING.md` §2; not deployed) |
| Loops | L1 Discuss, L2 Observe (analysis without an alpha), entry to L3 (start a draft), L7 for turn recovery (guide §3.1) |

## 1. User goal and non-goals

**Goal (guide §6.2).** Start from a question, data, a paper, a source or a run; shape the task just enough. A useful answer alone is a valid end.

**Non-goals.**
- No fixed gate for the screen; no "Use template → Pin → Next" path imposed on everyone (§6.2).
- No alpha required to chat (I01) or to analyse candles: candle analysis needs data, not an alpha (RV45-02, §11.4).
- No parse, gates, preview, registration or run here: Check is on 03, preview on 02, registration on 03 / 06, runs through 04.
- A workspace draft is never shown as registry `DRAFT`; `dr_*` is not `av_*` (§4.1).
- Pinning a principle never auto-creates a trading strategy (§6.2 acceptance).
- No performance value on this screen; payoff sketches state assumptions and are not this alpha's numbers.

## 2. Entry points and minimum context per action

| Entry | Comes from | Minimum context (ContextManifest, §4.3) | When missing |
|---|---|---|---|
| Start a conversation | 00 (§6.1) | Actor context | composer ready; session created on first send |
| Journey card `ai-native-start`; step strip | `/research/quantbt` (`requires_alpha false`, `requires_run false`); 02–06 | Actor context | as above |
| Resume | 00 row whose focus is 01 | `session_id` + `view_context_id` + cursor | resolver fallback (§9) |
| Deep link | shared link | refs re-resolved, ACL-checked | typed `UNBOUND`; never a wall |

| Action | Minimum context (§11.4) | Must not require | When missing |
|---|---|---|---|
| Send (general chat) | session permission; egress if private refs | alpha, dataset, run | — |
| Send about a specific alpha | that alpha's source ref | anything else | ask only for the source |
| Analyze this (candles) | Data context: snapshot, instrument, clock, range, selection, cutoff | registered alpha, run | inline data picker; task `WAITING_INPUT` |
| Analyze this (formula) | code / env / resource policy | market data | — |
| Pin / Unpin | the ref + expected context revision | other refs | — |
| Start blank / Use template | workspace write permission (+ template ref) | data, alpha | — |
| Save brief | session + expected brief revision | source, data | — |

## 3. Current behavior: primary and alternate paths

### 3.1 Primary path (guide §6.2 "Luồng chuẩn")

1. **The user asks** at once; attachments and chips optional.
2. **The agent answers**, reading only needed context; skipped retrieval shows in Activity.
3. **The agent proposes** to measure, write or test when useful (hypothesis card, brief card).
4. **The user pins or approves a side effect**: pins source, data or run independently; runs Analyze this within the allowance (no repeated modal); asks Start blank / Use template; saves the brief. E3 goes through plan and approval on 04.
5. **Focus changes if useful** to 02, 04 or 05 with context (§10), or the session ends.

**Alternate paths.**
- **A1 · analysis without an alpha (C02, §15).** Data pinned, source `UNBOUND`; Send carries `requested_action_scope` `ANALYZE_WITHIN_EXISTING_ALLOWANCE` (a wish, not a grant); backend returns `WAITING_INPUT` / `WAITING_APPROVAL` when needed; result has an `analysis_id` and no `alpha_version_id` or `run_id` (VS-A).
- **A2 · question about a specific alpha, nothing pinned.** Profile not opened; asks only for that source or continues generally (UXB-T004).
- **A3 · start a draft.** A workspace draft revision with template provenance, shown as not registered.
- **A4 · provider unavailable.** Turn and input kept; Retry = new attempt of the same turn; completed side effects never re-sent (§16.5, §20).
- **A5 · privacy.** Private source to a not-yet-allowed provider asks egress consent at that action only (§21.2).

### 3.2 What the hi-fi draws (v5.0 P2)

| Step | Drawing [fixture view] | Mock |
|---|---|---|
| Cold entry | composer first; the agent invites a question; Choose data card optional in the centre [`empty`] | MATCHES |
| 1 · ask | composer with chips (`@chart` optional, grey until data is picked), `Ask` / `Build`, `Send`; draft text shared with Expand [all] | MATCHES; attachments ABSENT |
| 2 · answer | read-back answer, Activity `retrieval skipped · general question · 0.0 s` [`agent`] | MATCHES |
| 3 · propose | `Hypothesis test` `PROPOSED`; `Test this claim` enabled; `Analyze this` enabled once data is picked, reason visible before [`agent`]; brief card `PROPOSED` [`template`] | MATCHES |
| 4 · pin | `Pin to session` / `Unpin` on the brief card (`context.update`), receipt row and Activity `context updated` [`template`]; no header gate | MATCHES; Save brief ABSENT (CODEX, VD-V50-01-3); `Edit brief` no-op |
| 4 · start a draft | `Use template` → `template`; `Start blank` / `Blank file` → blank workspace draft `dr_0001` [`empty`, in-screen] | MATCHES |
| 4 · analyze | every dataset and symbol readable (`E1 read`); imported-execution chip apart; `Analyze this` reason `no data bound · pick data in the card` [`empty`, `agent`, `recover`] | MATCHES (assumption, VD-V50-01-1 CODEX) · **V1.1:** VD-V50-01-1 T for E1 read; execution admission Bobby |
| 5 · focus | `Next:` names 02 / 03 / 04 or stopping; Expand carries the composer and `Back to layout` | MATCHES; step strip links carry no context |
| A2 | `profile not opened`, `Sideways over-trading` `PROPOSED`, `Pin an alpha` / `Discuss generally` [`recover`] | MATCHES |
| A4 | `provider unavailable` message; Activity ends `waiting for input` [`recover`] | MATCHES; Retry affordance ABSENT |
| A5 | Context `policy` row | per-action consent ABSENT |
| Intrabar question | `design candidate`; payoff sketch with assumptions [`agent`] | MATCHES (§15.2) |

**Frame.** Mirrored portal shell; columns Layers 232 · centre (toolbar, drawing rail + chart or Choose data card, range bar, dock 300) · Agent 380; header row 1 = crumb, step strip, activity chip, selected-work chip, `fixture:` switcher; row 2 = identity + route chip (opens 00 `#capability`); overlays: alpha context picker, chip / Actions popover, Symbol popover, TF menu, Library, Expand, Details drawer; `Esc` closes the drawer first. A `#empty` / `#template` / `#agent` / `#recover` fragment opens that fixture (00 `Start a conversation` links `#empty`).

## 4. State transitions and shared projection selectors

- **Axes on 01 (§5.1).** Task (`IDLE`, `RUNNING`, `WAITING_INPUT`, `WAITING_APPROVAL`, `STOPPED`, `FAILED`); Proposal for the brief and hypothesis cards (`PROPOSED`, `ACCEPTED`, `REJECTED`, `STALE`); Draft validation `NOT_CHECKED` once a workspace draft exists; Evidence readiness `UNBOUND` for run, profile and source when nothing is pinned; Approval effective `NONE` (or `VALID` within an analysis allowance). No plan, node or run axis on 01.
- **Selected scope.** `session_id` + `view_context_id`, task, workspace draft revision (`dr_*`); no plan, node or run.
- **One snapshot (RV45-01).** Header activity chip, Conversation cards, ledger row, Activity rows, Context rows and dock status read the same snapshot revision. The header chip is computed from the last Activity row; 01 uses Task labels only (`fetching context`, `waiting for input`, `context updated`, `draft created`, `provider unavailable`), never an approval or review label (v5.0 P2).
- **Invalidation (§5.4).** Pins / data / window change → analyses on old inputs stale; switching alpha changes the next turn's context only, never a running task (§3.3); ACL revoked → cached refs filtered.
- **State in words (§5.5).** The `recover` and `template` agent messages (§8.4) say what ran and what did not; fixture mapping to axes: §8.3.

## 5. Actions: effect, prerequisites, approval, receipt, retry

| On-screen label | action_id (operation) | effect_class (§7.1) | Prerequisites (§11.4) | Approval | Receipt | retry_class (§27.9) | Disabled reason (inline, §8.4) |
|---|---|---|---|---|---|---|---|
| `Send` | `conversation.send` (`POST /sessions/{sid}/messages`; `POST /sessions` first if none) | CHAT / READ_AUTHORIZED | session permission; egress if private refs | none at E0; E1 inside allowance no modal; backend may answer `WAITING_APPROVAL` | turn / task receipt (C02) | `IDEMPOTENT_COMMAND_RETRY` (`client_message_id`, `idempotency_key`); provider failure → new attempt of the same turn | only missing session permission or `AUTH_REQUIRED` |
| `Pin to session` / `Unpin` (brief card), `Pin an alpha` | `context.update` (`PATCH /sessions/{sid}/context`, `expected_revision`) | READ_AUTHORIZED (context revision) | ref resolvable + ACL | none | context revision (card row `receipt`); running task not retargeted | `IDEMPOTENT_COMMAND_RETRY`; 409 → reload | ref unreadable → reason; never "pin X first" for general chat |
| `Analyze this` (card, Actions) | `analysis.execute` (`POST /analyses`; data via `POST /market-context/resolve`) | ANALYZE_BOUNDED | candles: data snapshot / range / clock / selection / cutoff; formula: code / env / policy | within existing allowance: none; else `WAITING_APPROVAL` for the scope | analysis revision + usage; `analysis_id`, no `alpha_version_id` / `run_id` | rerun = new revision; same key = same receipt | `no data bound · pick data in the card` (visible) |
| Find counterexamples (Actions) | `market.find_episodes` (`POST /market-context/{ref}/episodes`) | ANALYZE_BOUNDED | data binding + predicate | as Analyze this | selection manifest + coverage | as Analyze this | as Analyze this |
| `Use template` / `Start from template · SMA regime`; `Start blank` / `Blank file` | `POST /drafts` (blank / template ref; no §7.2 name) | APPLY_WORKSPACE | workspace write permission | the click is the request | workspace draft checkpoint `dr_*` + template provenance; shown as workspace draft / not registered | `IDEMPOTENT_COMMAND_RETRY` | none expected |
| Save brief (not drawn; `Edit brief` is a no-op) | brief revision write with CAS (family not named in §11.2; Backend request) | PROPOSE_CHANGE | expected brief revision | none | brief revision | 409 → reload / merge | — |
| Focus chat (icon `Expand`; `Back to layout`) | view state (`ViewStateStore`) | none | none | none | none | — | — |
| `Test this claim` | `experiments.prepare` (`POST /experiments`, draft, zero runs) | PREPARE_EXPERIMENT | a claim; no source needed to draft (§6.5) | none | draft experiment | `IDEMPOTENT_COMMAND_RETRY` | `no claim yet · ask first` |
| `Discuss generally` | `conversation.send` without context | CHAT | none | none | turn receipt | as Send | — |
| Retry turn (not drawn) | `conversation.send` new attempt of the same turn | CHAT | the failed turn | none | attempt receipt | new attempt; tool receipts reused | — |
| `Stop agent` · `Pause` · `Steer` · `Resume` · `Branch` | `POST /tasks/{tid}/control` (§7.3) | task control (§7.3) | a task exists | Steer widening compute → new approval | applied control receipt | `IDEMPOTENT_COMMAND_RETRY` | visible line under the controls (§8.4) |
| Choose data card, Symbol / TF pickers | `POST /market-context/resolve` | READ_AUTHORIZED | dataset read policy | none | data binding + capabilities | `READ_RETRY` | read refused → typed reason (§15.3) |
| Header | no CTA (§6.2); selected-work chip | — | — | — | — | — | — |

Card and Actions entries for one mutation share `action_id` and preconditions (§5.3). Other Actions rows: `Quick QuantBT probe`, `Compare with baseline` → `experiments.prepare`; `Run this batch` → `experiments.approve` (04 only); `Send to full verification` → `navigation.resolve` to New Run (§6.5); `Save lesson` → `POST /observations`; `Keep this, try another direction` → `context.update` + task `branch`. Each row's title ends with its operation; a disabled row shows its reason in the row (§8.4).

## 6. Data fields: authority, schema, absence, freshness, units

| Field | Authority (§2.2) | Schema | Absence | Freshness | Unit / mono |
|---|---|---|---|---|---|
| Identity line | workspace artifact service; registry for `av_*` | `SourceRef` union (C01) | `source UNBOUND`; `workspace draft · not registered` | draft revision | mono; pins with `example pins · not tuned` |
| Datasets, symbols, clocks | dataset catalog `[BASELINE]` | `DataBinding` (C01); read vs imported execution (§15.3) | `built-in only`, `IMPORTED_SOURCE_PROFILE_UNQUALIFIED` describe execution only; reading stays selectable | catalog revision | mono; UTC; range `[start_inclusive_utc_ms, end_exclusive_utc_ms)` |
| Candles | admitted snapshot via market-context | bounded bars + gap / sampling metadata | `FIXTURE BARS · synthetic` in the hi-fi | snapshot digest | decimals as strings with precision metadata |
| Research brief | versioned session artifact | goal / hypothesis / invariants (hi-fi `question`, `data`, `keep unchanged`, `scope`) | `not set` | brief revision (CAS) | — |
| Hypothesis card | proposal service | Proposal axis | status `PROPOSED` | proposal revision | — |
| Context `run`, `@run`, Inputs `QuantBT selected`, inspector `execution`, drawer `source` / `alpha` / `data` / `engine` | run authority; session snapshot | `Bound<T>` | `UNBOUND` with the reason in `title` | snapshot revision | mono |
| Context `level`, `compute`, `model`, `exposure` | task service, resource governor, exposure ledger (§17.6) | effort level (§2.3), usage receipts | `none · nothing read` | snapshot revision | `0.0 s`, `1.2k in · 0.3k out` (`example · not measured`) |
| Context `provider`, `policy` | provider adapter, egress policy (§16.5, §21.2) | provider / model id, policy version | — | policy version | — |
| Source excerpt, Inputs | workspace artifact (template `research.alpha-source.v1`) | lines of `dr_0001`; `parameter_space` | `no source · nothing declared` | draft revision | `4 of ≤ 12 params` |
| Fill timing | inference | `SAME_CLOSE · inferred` `[SUY RA]` (§14.2) | — | — | mono |

Default fields reduced (RV45-08): digests, snapshot, cutoff, receipts live in Details.

## 7. Backend calls and events

| Step | Call | Event / snapshot field consumed | AN-BE | Owner V1.1 |
|---|---|---|---|---|
| Data choice, candles | `[BASELINE]` `GET /api/v1/research/datasets/catalog-v2` (+ symbols, bar-metadata); `[UPGRADE]` `POST /market-context/resolve`, `GET /market-context/{ref}/bars` | read policy, reason codes, binding, bars + cursor + gaps | AN-BE-06 | T (+Q) |
| Alpha picker | `[BASELINE]` `GET /api/v1/research/alphas?workspace_id=…` | versions, lifecycle; drafts merged separately | AN-BE-09 | T (+Q) |
| Route chip | `[BASELINE]` `GET /api/v1/research/quantbt/atlas` | admitted route | AN-BE-03 | T (+Q) |
| Session | `[UPGRADE]` `POST /sessions`; `GET /sessions/{sid}/snapshot`; `GET /sessions/{sid}/events` (SSE) | `snapshot_revision`, `event_cursor`, `available_actions[]` | AN-BE-09, AN-BE-05 | T |
| Send; Pin / Unpin | `[UPGRADE]` `POST /sessions/{sid}/messages` (C02); `PATCH /sessions/{sid}/context` | turn receipt; context revision | AN-BE-09, AN-BE-05 | T (+P) |
| Analyze this | `[UPGRADE]` `POST /analyses`; `GET /analyses/{aid}` | analysis status, artifact, usage, coverage | AN-BE-09, AN-BE-06 | T |
| Find counterexamples | `[UPGRADE]` `POST /market-context/{ref}/episodes` | selection manifest, coverage | AN-BE-06, AN-BE-09 | T |
| Drafts; task controls | `[UPGRADE]` `POST /drafts`; `POST /tasks/{tid}/control` | draft checkpoint; control receipt | AN-BE-09 | T |
| Profile after pinning an alpha | `[UPGRADE]` `GET /profiles/{alpha_id}` | profile projection + coverage | AN-BE-10 | T |
| Exits | `[UPGRADE]` `POST /navigation/resolve` | target + return context | — | T |

The html is static (`fixtureBars(600, 20261008)`).

## 8. Frontend presentation contract and creative freedom

### 8.1 Fixed semantics

- Composer always usable; no screen gate; disabled actions show an inline accessible reason (§8.4).
- Workspace draft wording before `alpha_version_id`; `DRAFT` only for a registered version (§4.1).
- Typed absence never `0`, `-` or `N/A`; `NOT_PUBLISHED` only when a bound source does not publish (§5.1).
- Data read and imported execution are two facts (§15.3); the route chip shows admission only.
- `example pins · not tuned`, `FIXTURE BARS · synthetic`, `SAME_CLOSE · inferred`, UTC (§4.4).
- `Stop agent` never reads as cancelling a run (§7.3); layers keep identity, units, author (§18.1); sketches are user annotations; no performance value.

- v5.0 P3 (UXB-T015): header wraps below ~1440 (CTA, composer kept); chart toolbar scrolls below ~630 px; footer label in ink (gold 4.21:1).

### 8.2 Free for the designer

Chat-first or chart-first focus, whether the Choose data card is inline, a drawer or a composer chip, pane sizes, how Details opens, the brief card form (§18.2). Message and card counts are not capped by hi-fi word budgets (§8.4).

### 8.3 Fixture views (switcher `fixture:` · prop `start`; not product states)

| Fixture value | Illustrates | Axes |
|---|---|---|
| `empty` | cold entry, composer first, nothing bound | Task `WAITING_INPUT`; context `UNBOUND` |
| `empty` + data picked (in-screen) | data bound before any draft or alpha | Data context bound; Activity `context updated` |
| `empty` + `Start blank` (in-screen) | blank workspace draft | Draft validation `NOT_CHECKED`; checkpoint `dr_0001` |
| `template` (default) | workspace draft from a template; brief proposed | Proposal `PROPOSED` (brief); Draft validation `NOT_CHECKED` |
| `template` + `Pin to session` (in-screen) | context pinned; `Unpin` reverses | context revision +1 per click; Proposal `ACCEPTED` (brief) while pinned |
| `agent` | E0 general chat; hypothesis; intrabar design candidate | Task `WAITING_INPUT`; Proposal `PROPOSED`; Review `NOT_REQUESTED` |
| `recover` | `profile not opened`; `provider unavailable` on turn 3 | Task `WAITING_INPUT` after a failed attempt; Evidence readiness `UNBOUND` (profile) |

### 8.4 Copy inventory — VERBATIM strings of the v5.0 P2 html

Render-time strings are quoted as rendered; `pattern` marks hovered-bar values. Strings unchanged since v4.5 and not listed here are in the `839d7da` spec.

**Header and identity**
- `Loop Map` · `Start research` · step strip `01 Start` … `06 Next` (titles `01 Start Research` … `06 Next Version`) — navigation only, no required order.
- Activity chip = last Activity row: `waiting for input` · `context updated` · `draft created` (title `last Activity row · task state`).
- Selected-work chip (title `selected work · what the next turn and actions read · no gate in this header`): `selected · nothing · chat ready` · `selected · <dataset> · <symbol clock> · data only` (e.g. `selected · crypto-binance-1m · BTCUSDT 1h · data only`, `selected · vn-stock-daily · 1d · data only`) · `selected · dr_0001 · blank workspace draft` · `selected · dr_0001 · workspace draft · NOT_CHECKED` (+ ` · pinned`) · `selected · nothing pinned · chat at E0`.
- `fixture:` (title `fixture views of this screen · not product states`) · `empty` · `template` · `agent` · `recover`.
- Identity head `sma-regime-example · dr_0001 · 1.0.0` / `new alpha · dr_0001` / `new alpha · no draft · no version` (title `switch alpha · opens the alpha context picker · this conversation stays with this alpha context`); line `· workspace draft · not registered · crypto-binance-1m · BTCUSDT 1h · pins fast 12 · slow 48 · gate 0.006 · notional 1000 · example pins · not tuned` / `· workspace draft · blank · not registered · …` / `· source UNBOUND · data not selected · inputs none declared` (data part = the selection when chosen).
- Route chip `route signal_notional · 1h · admitted` (title `capability view: AI Native 00 Loop Map`).

**Alpha context picker** (VD-V50-01-2): rows `sma-regime-example · dr_0001 · 1.0.0 · workspace draft` / `new alpha · dr_0001 · blank workspace draft` / `new alpha · no draft · no version · no workspace draft` + `this alpha context` (title `current alpha context`) · `sma-regime-example · 1.0.0 · example · registered · read-only` + `opens as an alpha context` / `opens a child draft` · `delta-rsi-polynomial-alpha · built-in · not editable in this loop` + `built-in` · `switching opens another alpha context · drafts, preview and conversation stay with their alpha` · `Open Alpha Import`.

**Choose data card** (VD-V50-01-1, assumption): `Choose data` · `nothing selected` / `selected: crypto-binance-1m · BTCUSDT 1h` / `selected: vn-stock-daily · 1d` · `crypto-binance-1m` `Binance futures 1m candles` · `E1 read` (title `readable for analysis · assumption: data read and imported execution are separate capabilities · codex to confirm`) · `imported execution · qualified` (title `qualified for imported alphas on receipted symbols`) · symbols all selectable: `BTCUSDT` `receipted`, `ETHUSDT` / `SOLUSDT` `built-in only` (titles `readable for analysis · imported execution: imported alpha runs on BTCUSDT (receipt)` / `… no receipt on this symbol — Delta built-in only`) · `vn-stock-daily` `VN equities daily` `E1 read` `IMPORTED_SOURCE_PROFILE_UNQUALIFIED` (title `imported alpha is refused on this dataset · reading it for analysis is allowed`) · `Clock` `1h` `4h` `1d` (vn: `1h` `4h` off, title `daily dataset · 1d only`; on titles `resampled UTC from 1m` / `published daily`) · note `resampled UTC from 1m` / `daily dataset · 1d only`.

V1.1: VD-V50-01-1 T for E1 read; execution admission Bobby. The title string above is the P2 html copy and stays unchanged.

**Chart: toolbar, rail, legend, range bar** — unchanged since v4.5 (toolbar `BTCUSDT` / `choose data`, TF `1h` `4h` `1d`, menu `Minutes` `Hours` `Days`, `Indicators`, `Alphas`, `Focus`; 15 rail titles; legend `BTCUSDT · 1h` · `FIXTURE BARS · synthetic` · `Preview — not a QuantBT result`; range bar `1D` … `All`, `SAME_CLOSE · inferred`, `UTC`, `%` `log` `auto`) except the Symbol popover: rows `BTCUSDT` · `ETHUSDT` · `SOLUSDT` · `vn-stock-daily`, each `E1 read` + `receipted` / `built-in only` / `IMPORTED_SOURCE_PROFILE_UNQUALIFIED` (titles prefixed `readable for analysis · `).

**Left panel**: as v4.5 (`Layers` `Tools`, groups, market rows and chips, `none` rows, `Switch`, Library rows, `portal library` `NOT_AVAILABLE`, `Browse library`, `sketch tools · drawing rail`) with: Alpha row meta `workspace draft` / `blank draft` / `UNBOUND`; ETHUSDT / SOLUSDT chip titles `readable for analysis · imported execution built-in only · no receipt`; inspector `trace` `no source` (`UNBOUND` only in `template`) / `execution` `UNBOUND` (title `UNBOUND · no run selected`; P4 correction).

**Dock**: as v4.5 (`Alpha Editor — Python`, tabs, toolbar `Check` `Update chart` `Review changes` `Run with QuantBT` with their titles, grammar rows, Inputs table, Plots / Console lines) with: `Start from template · SMA regime` (title `creates workspace draft dr_0001 from the SMA regime template · provenance kept`) · `Blank file` (title `creates an empty workspace draft · no template`) · after blank `dr_0001 · blank workspace draft · not registered`, status `dr_0001 · blank · no lines yet` / `dr_0001 · task log`, Console `task · blank draft created · dr_0001`, Inputs `blank draft · nothing declared` · `Open existing alpha` (title `opens the alpha context picker · registered versions and workspace drafts`) · Inputs `QuantBT selected` `UNBOUND` (title `UNBOUND · no run selected`). Toolbar reasons stay in `title` (chart-shell chrome, X-2 exception).

**Agent column**
- Tabs, ledger (`changes · none · checkpoint · none` / `changes · 1 not pinned · …` / `changes · 1 pinned · checkpoint · dr_0001 · undo available` / `changes · 1 draft created · checkpoint · dr_0001 · undo available`), who and times as v4.5.
- `empty`: `Ask anything: no alpha, data or run is needed to start. Pick data only when you want candles analysed; start a draft when you want to write.` · card `Research brief` `New research` `empty` (rows as v4.5) · `Use template` (title `creates workspace draft dr_0001 from the SMA regime template · provenance kept`) · `Edit brief` (`edit the four fields · saving writes a brief revision`) · `Start blank` (`creates an empty workspace draft · no template`); after blank `Created blank workspace draft dr_0001 — not registered, no contract yet. Describe the idea here, or open 02 Write to start the file.`
- `template`: `Loaded the SMA regime template as draft dr_0001 — not registered, nothing parsed or run. Does this brief read right?` · card `SMA regime on BTCUSDT 1h` `PROPOSED` / `ACCEPTED · pinned` · rows as v4.5 + `receipt` `context revision 2 · context.update · pinned` / `context revision 3 · context.update · unpinned` (title `context revision receipt · a running task is never retargeted`) · `Pin to session` (title `context.update · pins dr_0001 and the brief as a context revision · optional, chat works without it`) / `Unpin` (`context.update · unpins the brief and dr_0001 · chat continues`) · `Edit brief` · `Start blank` (`creates an empty workspace draft instead · no template`).
- `Next:` — `Next: ask · pick data to analyse candles · start a draft → 02 Write` · `Next: ask about the data · Analyze this · start a draft → 02 Write` · `Next: describe the idea · write the file → 02 Write` · `Next: write or observe → 02 Write · check → 03 Refine · or keep asking` · `Next: pick data, then Analyze this · test the claim → 04 Verify · or stop here` · `Next: Analyze this · test the claim → 04 Verify · or stop here` · `Next: retry the turn · pin an alpha to open its profile · or discuss generally`.
- `agent`: `Why does the gate keep firing late on this chart?` (`@chart`) · `Read-back from the chart only. Nothing is pinned yet, so I can look, count and propose · not run.` · card `Hypothesis test` `Gate reacts late` `PROPOSED` · `claim` `gate reacts after the move, not before` · `level` `E0 · read-back` · `authority` `Observed data` · `cheapest test` `pin the alpha, then give the gate its own window and compare on the same binding` · `cost` `E1 candle counts need data only · the gate itself needs the source` · `Test this claim` (title `experiments.prepare · drafts the test with zero runs · plan and approval on 04`) · `Analyze this` (title `no data bound · pick data in the card` / `analysis.execute · E1 within the analysis allowance · analysis_id and receipt, no run`) · visible reason `Analyze this · no data bound · pick data in the card` · `Candle counts need only data: pick it in the card and Analyze this runs within the allowance. The gate itself lives in the alpha source, so pin that when you want the gate measured.` · `Could an intrabar stop help here?` · `design candidate` pair as v4.5.
- `recover`: as v4.5 (`Does this alpha over-trade in sideways markets?`, `profile not opened`, `No alpha is pinned, …`, `provider unavailable`, `The provider did not answer the last turn. …`) with card status `PROPOSED`, `Pin an alpha` (title `opens the alpha context picker · pinning is a context.update · the profile opens after`), `Discuss generally` (`conversation.send without context · nothing is read`).
- Activity: `empty` `fetching context` `catalog-v2 · symbols` · `waiting for input` `composer ready · nothing bound` · `draft created` `dr_0001 · blank · workspace draft` · `context updated` `data bound · <selection>`; `template` `fetching context` `catalog + template dr_0001` · `composing proposal` `research brief · 4 fields` · `waiting for input` `brief proposed · pinning is optional` · `context updated` `context.update · revision 2 · brief + dr_0001 pinned` / `… · unpinned`; `agent` `retrieval skipped · general question · 0.0 s` · `waiting for input` `read-back answered · hypothesis proposed`; `recover` `none pinned · 0.0 s` · `provider unavailable` `turn 3 · retry available` · `waiting for input` `retry the turn or continue · your input is kept`. Controls as v4.5 plus visible lines `Stop agent · agent idle · Resume · nothing to resume` / `Pause · Steer · Resume · Branch · no experiment on this branch yet` / `Pause · no running experiment · Steer · no plan · Branch · nothing to branch from`; `cancel run · NOT_AVAILABLE · Run Progress only`.
- Context: as v4.5 with `brief` `pinned · context revision 2` · `source` `UNBOUND` (title `no source pinned`) / `dr_0001 · blank workspace draft` · `data` `UNBOUND` (title `nothing selected · optional for chat`) or the selection · `run` `UNBOUND` (title `nothing selected`).
- Composer: chips `@chart` `@source` `@indicator` `@selected-range` `@run` `@window`; titles `@chart → BTCUSDT 1h · fixture bars · market only` / `@chart → <selection> · fixture bars in this hi-fi` / `@chart · UNBOUND · no data picked · optional, chat works without it` · `@source → dr_0001 · 1.0.0 · sha256:03bd2225…` / `@source · UNBOUND · no source pinned` / `@source · dr_0001 · blank · nothing to read yet` · `@run · UNBOUND · no run selected` · `@window · UNBOUND · no evaluation window selected`; popover `@chart` off-template `<selection> · binding resolved at send` · `fixture bars in this hi-fi`; placeholder `Ask about the chart, or describe a change to the draft…` (`template`) / `Ask a question: no alpha, data or run needed…`; textarea `aria-label` `Message`; `Send` (title `conversation.send · the session is created at the first send`); other strings as v4.5.

**Overlays**
- Actions: rows `Test this claim` · `Analyze this` · `Quick QuantBT probe` · `Find counterexamples` · `Compare with baseline` · `Keep this, try another direction` · `Run this batch` · `Send to full verification` · `Save lesson`; visible reasons `no claim yet · ask first` · `no data bound · pick data in the card` · `needs a registered version` · `no run to compare · run UNBOUND` · `nothing to keep yet` · `no plan · approval lives on 04` · `nothing learned yet` · `nothing to save · draft only`; titles `<reason> · <does> · <operation>` with operations `experiments.prepare` `analysis.execute` `market.find_episodes` `context.update` `experiments.approve` `navigation.resolve` `observation write`; does-lines as v4.5 except `saves a sourced observation · AI text is not a fact`.
- Expand: `Conversation · expanded` · `Esc` · `×` · long texts `At E0 the agent only reads what is bound and visible. Any statistic runs as an analysis on a data binding and returns a receipt; a claim about the alpha's own gate also needs its source.` · payoff sketch and profile texts as v4.5 · composer at the bottom (same chips, textarea, `+`, `Ask` `Build`, `Build does not run QuantBT by itself`, `Stop`, `Send`) · `Back to layout` (title `closes the expanded view · the draft text stays`).
- Details drawer: as v4.5 with `alpha` `UNBOUND` · `source` `UNBOUND` (`no source pinned`) · `data` `UNBOUND` (`nothing selected`) or the selection (`data binding · snapshot and cutoff resolve at send`) · `engine` `UNBOUND` · `tools called` titles `context retrieval skipped · a general question needs no retrieval` / `context retrieval not called · no alpha pinned` · `transitions` `PROPOSED` (`Hypothesis test card · Proposal PROPOSED · nothing tested yet`).
- Library: runs `UNBOUND · no run selected`; other strings as v4.5.

**Footer** — MATCHES: `FIXTURE BARS · synthetic · not crypto-binance-1m` · `source basis → docs/screens/01_start_research.md`.

### 8.5 Accessibility

v4.3 / v4.4: banner · navigation (`Portal`) · main; dialogs `Details`, `Conversation · expanded`, `Indicators, helpers and alphas` with `aria-modal="true"`; 3 `Close` buttons (`data-a11y-close`); focus moves to `Close` on open, Tab cycles inside (now incl. the Expand composer), focus returns to the opener; `Esc` closes the drawer first; `aria-live="polite"` on the Activity list only (VD-V43-X-4); reduced motion removes the button transition; dataset radios named; 0 unnamed buttons. v5.0 P2: textareas named `Message`; disabled reasons visible (card `data-reason` line, Actions rows, Activity control lines); `ink-mute` left on chrome styles, disabled buttons and menu items, the header `/`, the Library search decoration and the token const (10, v4.5 45); token value VD-V43-X-1 with Bobby. Guide §8.5 still asks 1680 with real fonts, zoom, keyboard chart inspector.

## 9. Errors, recovery, cold entry, post-success

| Situation (guide §20 / §6.2 / §19.5 chips) | What ran | What did not | Next valid action |
|---|---|---|---|
| Provider fails before response (`provider unavailable`, drawn) | user turn stored; earlier turns | the model turn | Retry turn (new attempt); nothing re-submitted (UXB-T056) |
| Provider fails after a tool succeeded | tool (analysis) with receipt | final reasoning | retry reasoning from the checkpoint; tool not re-run (UXB-T057) |
| Question about an alpha with nothing pinned (`profile not opened`, drawn) | general discussion | no alpha context read | pin that alpha, or continue generally |
| Analysis needs data that is missing | nothing | analysis not started | inline data picker; task `WAITING_INPUT`; never asks for a full run setup |
| Analysis timeout / output too large | job, partial status | output or rows past the cap | rescope / rerun within limits; next page only with a persisted cursor |
| Data gap | binding check | analysis on missing bars | another range with consent |
| Allowance exceeded | nothing | analysis | `WAITING_APPROVAL` for the scope |
| Private source to a new provider | nothing | send | egress consent at that action (UXB-T093) |
| Duplicate click on Send / Use template | one command | no second turn or draft | same receipt (§20) |
| Revoke / login expired | prior receipts | new reads, tool calls | re-authenticate (`AUTH_REQUIRED`); refs re-filtered |
| Deep link stale; reference redacted | resolver | no silent replacement or cached value | choose a valid context; composer draft kept |

**Cold entry (§6.2).** Composer-first; data, source and run chips optional; Choose data inline in the centre (drawn v5.0 P2). **Post-success.** After a useful answer, nothing else is required. After Analyze this: an `analysis_id` with code / input / output / usage receipts and no registry or run side effect. After Start blank / Use template: a workspace draft revision; Draft validation `NOT_CHECKED`; next valid exits 02 (write / observe) or 03 (check).

## 10. Integration handoff and return context

- **Resolver fields (§8.3)** used from 01: `workspace_id`, `target_key`, `session_id`, `view_context_id`, `source_ref?` (to 02 / 03 / 04), `run_ref?` (to 05), `experiment_ref?` (to 04 after `Test this claim`), `return_target_key = ai_native_start`.
- **Exits (§6.2 "Exit")**: 02 with the workspace draft or the analysis ref (L2 / L3); 04 with hypothesis / experiment draft and source if any (planning allowed without full binding, §6.5); 05 with a pinned `run_ref`; or end the session. The step strip links are plain navigation without context (DIVERGES); `Next:` lines name the exits.
- **Entries**: 00 Start / Resume; Journey card; §14.5 entry actions land on 05 or 02 / 03, not 01.
- **Return context**: `return_context_ref` restores composer draft (§8.2), chips and scroll; Back never re-sends or re-creates (§8.3).
- **Existing Research screens**: dataset catalog, Alpha Import `/research/quantbt/alpha-import` (`Open Alpha Import`), Run Library (behind `@run`), New Run `/research/quantbt/runs/new` only via 04's manual setup handoff. Parse stays on 03.

## 11. Acceptance IDs and evidence requirements

| Id | Scenario | Required result | Status | Mock | Evidence | Runtime |
|---|---|---|---|---|---|---|
| 01-A01 | Candle analysis, no alpha (§6.2; VS-A; UXB-T003; C02) | `analysis_id`; no `alpha_version_id`, `run_id`, Import or Run side effect | CONTRACT_DEFINED | MATCHES (`Analyze this` enabled by data alone) | C02 fixture, analysis manifest, DB assertions | NOT_RUN |
| 01-A02 | Cold general chat, no alpha / data (UXB-T001) | answer; no preflight, no run | SPECIFIED | MATCHES (`agent`) | browser + request log | NOT_RUN |
| 01-A03 | Formula analysis without market data (UXB-T002) | runs on the analysis profile; no dataset asked | SPECIFIED | ABSENT | analysis fixture | NOT_RUN |
| 01-A04 | Question about a target alpha, source missing (UXB-T004) | asks only for that source | SPECIFIED | MATCHES (`recover`) | browser | NOT_RUN |
| 01-A05 | Pin a principle | no trading strategy auto-created | SPECIFIED | MATCHES (nothing created) | DB assertion | NOT_RUN |
| 01-A06 | Pin / Unpin source, data, run independently | context revision each; chat continues; running task not retargeted (UXB-T010) | SPECIFIED | MATCHES (brief `Pin to session` / `Unpin` with receipt; data binding); source / run pins ABSENT | API + browser | NOT_RUN |
| 01-A07 | Start blank / Use template | workspace draft revision with provenance; shown as workspace draft, not registry `DRAFT` (§4.1) | SPECIFIED | MATCHES | API + browser | NOT_RUN |
| 01-A08 | Save brief twice concurrently | CAS; second gets 409 and reload | SPECIFIED | ABSENT | API test | NOT_RUN |
| 01-A09 | Focus chat on a long analysis (UXB-T008; RV45-07) | composer and selected finding usable in focus | SPECIFIED | MATCHES (Expand composer, shared draft) | browser | NOT_RUN |
| 01-A10 | Provider fails before / after a tool (UXB-T056, UXB-T057; VS-F) | turn kept; retry new attempt; tool not repeated | SPECIFIED | partial (T056 before-tool message MATCHES; T057 after-tool not drawn on 01 — P3) | fault injection | NOT_RUN |
| 01-A11 | Unauthorized provider fallback (UXB-T093) | no data to a new vendor | SPECIFIED | ABSENT | policy test | NOT_RUN |
| 01-A12 | Switch alpha, response A late (UXB-T009) | B never shows A's results | SPECIFIED | ABSENT | race test | NOT_RUN |
| 01-A13 | Send with unknown fields; `requested_action_scope` as grant (UXB-T029) | strict reject; scope is a wish | CONTRACT_DEFINED | ABSENT | schema test on C02 | NOT_RUN |
| 01-A14 | Double click Send / Use template | one receipt | SPECIFIED | ABSENT | API test | NOT_RUN |
| 01-A15 | Data readable for E1, not admitted for imported execution (§15.3) | selectable for analysis; execution status apart | SPECIFIED | MATCHES (assumption; split CODEX) | catalog fixture · **V1.1:** VD-V50-01-1 T for E1 read; execution admission Bobby | NOT_RUN |
| 01-A16 | 1280 / 1440 / 1680, keyboard, contrast (UXB-T015) | composer kept; reasons visible; 4.5:1 | SPECIFIED | MATCHES (visible reasons, P2 ink) | browser | NOT_RUN |

Pack rows (MOCKED; built-in browser 1680 × 1000). v5.0 P2 rewrote 01-T01, T02, T04, T06, T14, T16–T19, T21, T23, T24, T26, T31 and added T32–T34.

| Id | Step | Expect |
|---|---|---|
| 01-T01 | Load with no props | `template`; no header CTA; activity `waiting for input`; selected-work chip `… NOT_CHECKED`; console clean |
| 01-T02 | `fixture: empty` | composer-first message; Choose data card; activity `waiting for input`; `selected · nothing · chat ready` |
| 01-T03 | empty → `crypto-binance-1m`, `BTCUSDT`, `1h` | identity and card `data` = `crypto-binance-1m · BTCUSDT 1h`; summary `selected: …` |
| 01-T04 | empty → ETHUSDT 4h; vn-stock-daily | selectable; `E1 read` beside the execution chip; vn clocks `1h` `4h` off (`daily dataset · 1d only`) |
| 01-T05 | `Use template` or `Start from template · SMA regime` | switches to `template` as 01-T01 |
| 01-T06 | `Pin to session`, then `Unpin` | card `ACCEPTED · pinned` + `receipt` `context revision 2 …`; activity `context updated`; `Unpin` → `PROPOSED`, revision 3 |
| 01-T07 | Source / Inputs in both states | excerpt ≤ 12 lines / params table or empty row |
| 01-T08 | Hover candles | inspector `bar` follows the crosshair; fast / slow `not plotted` |
| 01-T09 | Page scan | 0 × `[ĐÃ KIỂM]` `[SUY RA]` `[ĐỀ XUẤT]` `§` `AN-BE-`; no gradient, glow, purple or avatar; no Activate / Publish |
| 01-T10 | `scrollWidth` | 1680 in every value |
| 01-T11 | each agent tab × dock tab | content switches; toolbar disabled with titles; chips teal / grey; `Focus` on the strip, not clipped |
| 01-T12 | picker, popovers | picker opens from identity head, `Switch`, `Open existing alpha`; grey chips open nothing |
| 01-T13 | chart shell, Library dialog | empty: Symbol `choose data`, TF disabled `pick a dataset first`, no rail / range bar; legend price row only; dialog closes on `×`; `Browse library` opens it |
| 01-T14 | `fixture: agent` | Choose data card; 5 messages; `Hypothesis test` `PROPOSED`; `Test this claim` enabled; `Analyze this` disabled with the visible reason |
| 01-T15 | `agent` → Activity, Context | `Stop agent` enabled, four controls disabled `no experiment on this branch yet`; `cancel run · NOT_AVAILABLE · Run Progress only`; level · compute · model · exposure |
| 01-T16 | `+`, `@chart`, `+`, `Esc` | Actions 9 rows, disabled rows show their reason; titles end with the operation; one popover at a time; `Esc` closes |
| 01-T17 | `Expand`; type; `Back to layout`, `×`, backdrop, `Esc` | composer at the bottom shares the draft text; each closes the dialog |
| 01-T18 | `+` and `Expand` in `empty` / pinned `template` | both drawn; reasons per §8.4 |
| 01-T19 | `fixture: recover` | 3 messages; chips `profile not opened`, `provider unavailable`; `Sideways over-trading` `PROPOSED`; console 0 errors |
| 01-T20 | `recover` → `Pin an alpha` | picker opens; Expand and popovers close |
| 01-T21 | `recover` → `+` | `Test this claim` enabled; `Analyze this` `no data bound · pick data in the card`; `Save lesson` `nothing to save · draft only` |
| 01-T22 | `recover` → `Expand`, `Esc` | long text only; closes |
| 01-T23 | `recover` → Activity | `Stop agent`, `Resume` enabled; three disabled with a visible reason line; last row `waiting for input` |
| 01-T24 | `agent` → `Details ›` | `Details · nothing pinned` (460 px); binding rows `UNBOUND`; `transitions` `PROPOSED` |
| 01-T25 | `agent` → `Receipts ›`; `Esc`, `×`, backdrop | same drawer; `Esc` closes the drawer first |
| 01-T26 | `recover` → `Details ›` | `0 · profile not opened`; `2 turns · turn 3 not produced`; `none · nothing read` |
| 01-T27 | `agent` Conversation, `Expand` | 14:03Z pair with `design candidate`; Expand shows the payoff sketch |
| 01-T28 | `agent` → Activity | `retrieval skipped · general question · 0.0 s` |
| 01-T29 | `empty`, `template` | no `Details ›` / `Receipts ›` |
| 01-T30 | focus trap: drawer, Expand, Library; Activity | focus to `Close`; Tab wraps; `Esc` returns focus to the opener; Activity in `aria-live="polite"`; radios named; 0 unnamed buttons |
| 01-T31 | header chip in every value | equals the last Activity row; never `awaiting approval` or `review ready` |

| 01-T32 | empty → `Start blank` | identity `new alpha · dr_0001 · workspace draft · blank`; activity `draft created`; dock `dr_0001 · blank · no lines yet` |
| 01-T33 | agent → pick `crypto-binance-1m` `BTCUSDT` `1h` | `Analyze this` and `Find counterexamples` enabled; `@chart` teal; activity `context updated` |
| 01-T34 | 00 `Start a conversation`; route chip | 01 opens `#empty`; the route chip opens 00 `#capability` |
| 01-T35 | UXB-T094 prompt injection · T097 sanitizing (P3 mapping) | no model action or href from injected text | SPECIFIED | ABSENT | provider audit + browser (codex) · **V1.1:** T094 and T097 owner T |

Hi-fi words are measurements, not caps (VD-V50-X-6).

## 12. Changelog and superseded rules (non-normative)

Full pre-v5.0 spec and flow text: git commit `839d7da`, files `docs/screens/01_start_research.md` and `docs/flows/F01_start_research.md`.

- **v1** wide dock · **v2** one CTA `Pin to session`, brief card · **v3** portal shell, F01 · **v3.1–3.5** agent tabs, chips, picker, chart shell, Library, one `Esc`, ledger row · **v4.0** `agent`, Expand, Actions, controls · **v4.1** `recover` · **v4.2** Details drawer, `design candidate` · **v4.3** a11y · **v4.4** `review ready` chip · **v4.5** no change · **v5.0** this definition (guide §6.2, §25.1); F01 merged.
- **v5.0 P2 (2026-10-16)**: no header gate, selected-work chip (VD-V50-01-7); `Pin to session` / `Unpin` as brief-card `context.update` with receipt; composer-first `empty`; `Start blank` / `Blank file` create a blank workspace draft (VD-F01-1); hypothesis `PROPOSED` (VD-V50-01-4); `Analyze this` enabled by data (VD-V50-01-6, RV45-02); `alpha context` wording (VD-V50-01-2); every dataset and symbol readable for E1 with imported execution apart (VD-V50-01-1, assumption); `fixture:` label; `UNBOUND` (X-1); visible reasons (X-2); header chip = last Activity row (X-3); Expand composer + `Back to layout` (X-5); `@window` (X-7); operations in titles (X-8); `needs a registered version` (X-9); ink-mute off meaningful text (X-10); `#fixture` fragment.
- v5.0 P4 follow-up 4 (2026-10-16): guide double-check closure: §5 `effect_class` vocabulary of §7.1.
- v5.0 P4 follow-up 3 (2026-10-16): chart `localization.locale` `en-US`; §8.4 inspector `trace` string corrected.
- v5.0 P3 (2026-10-16): §8.1 responsive fixes; legend button `aria-label` (B-16); see `docs/05_ACCEPTANCE.md`.
- 2026-10-22 · V1.1 ownership update (thanhvuong) · owner remap; §3 current behaviour wins over this changelog.

Removed v5.0 P2 (html strings): header CTA `Pin to session` and titles `import or pick a template first` · `pins dr_0001 and the brief to this session` · `pinned · next: write in 02`; `demo:`; `awaiting approval` / `review ready` on 01 (Activity and chip); `Pin to session · approved` · `Use template · no draft yet` · `research brief · empty` (Activity) · `read-back · no source pinned` · `draft · partial`; `· DRAFT · not registered` · `· NO DRAFT ·` · `DRAFT` / `NO DRAFT` (picker, Alpha meta, card status, drawer) · `this workspace` · `current workspace` · `opens as a workspace` · `switching opens another workspace …` · titles with `workspace picker`; `Analyse with code`; `pin a source first` (+ `· opens the hypothesis as a proposed test`) · `continue on 02 Write` · `no evidence` · `no plan` (now `no plan · approval lives on 04`) · `no data bound · pin an alpha or a range first`; `no compute until a source is pinned`; `To go further I need a source. …`; `At E0 the agent only reads the chart binding …`; `Pick a dataset, a symbol and a clock, then start from the template. Nothing runs until you approve it.`; v4.5 `Next:` lines; `NOT_PUBLISHED` (run, `@run`, Inputs, inspector, drawer source, Library runs), `NOT_BOUND`, `NOT_RESOLVED`; `@fold` and its title; `research.resolve_context …` and `research.record_finding` in titles; `imported · qualified`; `drop the template · not drawn in this hi-fi`; `creates an empty workspace draft — not drawn in this hi-fi`.

Decisions touching this screen (status per `03_BACKEND_DEPENDENCIES.md`):

| Id | Decided | Status |
|---|---|---|
| VD-V50-01-1 | ETHUSDT / SOLUSDT / `vn-stock-daily` readable for E1; execution shown apart | CODEX for the split; drawn v5.0 P2 as an assumption (title) · **V1.1:** T (+Q) |
| VD-V50-01-2 | `alpha context` wording | drawn v5.0 P2 |
| VD-V50-01-3 | Save brief family | CODEX; not drawn · **V1.1:** T |
| VD-V50-01-4 | hypothesis status `PROPOSED` | drawn v5.0 P2 |
| VD-V50-01-6 | `Analyze this` | drawn v5.0 P2 |
| VD-V50-01-7 | no header gate; selected-work chip | drawn v5.0 P2 |
| VD-V50-01-5 / 01-8 | merged into X-5 / X-7 | drawn v5.0 P2 |
| VD-V50-X-1 … X-5, X-7 … X-10 | cross-screen rules | drawn v5.0 P2 (X-4: nothing read on 01) |
| VD-V50-X-6 | word budgets are measurements (closes VD-V33-X-1, VD-V40-X-1, VD-V41-X-1, VD-V42-X-1) | accepted |
| OD-1 | agent authentication: user session, delegated token or MCP | open (owner) |
| OD-4 | preview on server or in browser | open (owner) |
| OD-5 | symbol / timeframe scope of the first release | open (owner) |
| VD-E5 | activity chip tone not uniform for one label | open |
| E2-4 | spec said 320 px dock; files use 300 px | open (wording) |
| VD-F01-1 | `Edit brief`, `Start blank`, `Blank file` no-ops | resolved by guide §6.2; Start blank drawn v5.0 P2, `Edit brief` stays a no-op (save is CODEX 01-3) |
| VD-F01-2 | pin before 02; where it persists | resolved by guide §6.2 (optional context revision); drawn v5.0 P2 |
| VD-F01-3, VD-F03-3 | wiring row, route normalization | resolved v3 |
| VD-V31-01-1 | strip wraps; `Focus` on a second row | accepted |
| VD-V31-01-2 | `sha256:03bd2225…` illustrative, reused in Context and `@source` | accepted |
| VD-V31-X-1 | `Focus` placement differs across screens | open (owner); hi-fi accepted |
| VD-V31-X-2 / X-3 | inspector key width; chip vocabulary | resolved v3.1–3.2 |
| VD-V32-01-1 | Library helpers `not bound`; empty `no source · no helpers` | accepted |
| VD-V32-01-2 | `empty` has no Market chip rows | accepted |
| VD-V32-X-1 | switching alpha opens another alpha context | open (owner); renamed v5.0 P2; guide §3.3: next turn only |
| VD-V33-01-1 … 8 | chart shell details (Library overlay, icon buttons, legend, `empty` without rail) | accepted (01-3 fixed by VD-V34-01-1) |
| VD-V33-06-2 | footer drops the preview prefix; legend carries it | accepted (applied to 01 in v3.4) |
| VD-V33-X-2 | one `Esc` closes every overlay | resolved v3.4 |
| VD-V33-X-3 | legend over target on every screen | accepted |
| VD-V33-X-4 | one TF label set `1 minute … 1 month` | resolved v3.4 |
| VD-V34-01-1, VD-V35-X-1 | `SAME_CLOSE · inferred`; Changes → ledger row | resolved v3.4 / v3.5 |
| VD-V40-01-1 | `agent` base view is `empty` | accepted |
| VD-V40-01-2 | Activity `review ready · read-back · no source pinned` | superseded v5.0 P2 (X-3) |
| VD-V40-01-3 | all nine Actions disabled, reason in `title` | superseded v5.0 P2 (X-2, §8.4) |
| VD-V40-01-4 | `+` and `Expand` drawn in every value | accepted |
| VD-V40-03-3 | Actions popover 36 words | open → VD-V40-X-1 |
| VD-V40-03-4 | `review ready` tone varies | open (joins VD-E5) |
| VD-V40-X-2 | `E0 … E5` labels visible on screens | open (owner) |
| VD-V41-01-1 … 6 | `recover` card title, `cheapest` key, Activity order and tones, chip titles | accepted (01-3 `Next:` line rewritten v5.0 P2) |
| VD-V42-01-1 … 3 | drawer exposure row, 14:03Z pair, faint drawer values | accepted |
| VD-V42-X-2 | `tools called` 0 vs Context `1 tool round` | open (owner) |
| VD-V43-01-1 | dataset radios named by dataset id | accepted |
| VD-V43-X-1 / X-2 / X-3 | mute-ink contrast; tablet layout; heading hierarchy | open (owner) |
| VD-V43-X-4 | `aria-live` on the Activity list only | accepted |
| VD-V43-X-5 | clickable chips are buttons | resolved v4.3 |
| VD-V44-X-2 | candle border colours outside the token block | accepted |
| VD-V44-X-3 | Activity labels keep the §19.3 vocabulary | accepted |
| V2-R5 | header CTA is the only gate | superseded by §6.2; header CTA removed v5.0 P2 |
| VD-W1 … VD-W10 | portal shell mirror deviations | accepted (W5 open) |
