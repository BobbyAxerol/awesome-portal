# SPEC 04 · Verify with QuantBT — current definition (v5.0)

| Item | Value |
|---|---|
| Status | SPECIFIED (guide v1.1) · MOCKED (hi-fi v5.0 P2; v4.5 html sha256 `f0983fcf8847d549` at 839d7da) · IMPLEMENTED: none · QUALIFIED: none |
| Baseline | guide v1.1 `AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` sha256 `be754e69b7a53935` §6.5; guide V1 (B02) §7.2, §7.3, §8.2, §13, §19.3–19.5, §20.1, §20.3; v4.5 pack commit `839d7da` |
| Owners | Bobby (owner), codex (backend authority), Claude Fable (frontend / UIUX), opencode (contract bridge) · **V1.1, supersedes the P4 list:** Bobby: owner, provider bridge, QuantBT; thanhvuong: AI Native FE and domain BE; V11 §2.1 |
| Contract refs | guide §6.5, §5.1–5.5, §7.1–7.3, §11.2 (sessions snapshot/events, messages, tasks control, authoring registrations, experiments, plans, approvals, remaining-plan, commands, navigation), §11.4, §12, §13, §14.1, §14.6, §27 C03 · C04 · C05 · C08; AN-BE-02, AN-BE-05, AN-BE-09, AN-BE-01 / AN-BE-07 (chart preview), `AN-BE-NEW (codex to number)` experiment compiler · resource governor · exposure ledger · tools envelope (03_BACKEND_DEPENDENCIES.md §1) · **V1.1:** owners per OWNERSHIP_AND_GAPS §3 |
| Route / target key | `/research/quantbt/ai-native/verify` · `ai_native_verify` (mounting proposal, 04_PORTAL_WIRING.md §2; not deployed) |
| Loops | L4 Experiment (primary), L7 Recover; enters from L3 Author, hands off to L5 Review (guide §3.1) |

## 1. User goal and non-goals

**Goal (guide §6.5).** Turn a hypothesis into a clear, permitted test run through Research authority without re-declaring it: one finite plan, one approval, a readable summary of reused / new / not-started work, and safe recovery when submit, quota, expiry or resources fail.

**Non-goals.**
- No second New Run, no second admission path: AI and manual runs use the same Research admission and queue (§13.6).
- Opening the screen, Details or history never creates a preflight, task or run (§8.2, §13.5).
- No worker-slot booking at approval; approval binds an exact manifest, not a slot (RV45-05, UXB-T032).
- No automatic new experiment; delegated research stays `NOT_ENABLED` (§13.1).
- No cancel unless the Research authority publishes a cancellation contract; `Stop agent` never cancels compute (§7.3).
- No performance numbers; evidence is read on 05.
- No activate / publish / export (§7.1).
- Fixed windows are never shown as folds (RV45-06).

## 2. Entry points and minimum context per action

The screen opens on any entry; only dispatch needs complete binding (§6.5 Entry, §11.4).

| Entry | Comes from | Minimum context (ContextManifest, §4.3) | When missing |
|---|---|---|---|
| Prepare experiment from a validated candidate | 03 (step strip `03 Refine`, 03 header `Run with QuantBT`) | Source (draft revision + digest or registered version), Runtime (engine release, route, recipe), Data (snapshot + range), Parameter (pins), Research intent | Plan `INCOMPLETE` listing missing inputs; register step inline; chat usable |
| Post-register next experiment | 06 `Prepare next experiment` (UXB-T007) | registered `alpha_version_id`, parent refs, invariants | none expected; no re-pin, no re-write |
| Journey card / strip, cold | card `ai-native-verify`, strip `04 Verify`, breadcrumb | Actor + Research intent only | inline source picker; dispatch disabled `DEPENDENCY_REQUIRED` (VD-F04-5, §12) |
| Clone of a requested-spec | Run Library, Run Progress, Compare via chat | run ref, requested-spec, return context | read failure → typed absence, no guessed fields |
| Resume | 00 `Resume`, refresh | `session_id` + `view_context_id`, experiment, plan revision, node | expired cursor → new snapshot (§10.5) |
| Return from manual New Run | New Run handoff (§13.6) | `return_context_ref` + command / manifest receipt | run linked by receipt only, never by nearest timestamp |
| Stale deep link | any | resolver re-check | choose valid context; return path kept (§20) |

Per-action minimum binding: §5 Prerequisites (§11.4).

## 3. Current behavior: primary and alternate paths

**Primary path (guide §6.5 Luồng); hi-fi v5.0 P2 view in brackets; strings in §8.4.**

1. **Resolve question, baseline / candidate, source, runtime, data, comparison target.** Card row `testing` on every plan card; identity `dr_0002 · 1.1.0 · workspace draft · registered av_sma_regime_example_1_1_0 · DRAFT`. v5.0 P2: drawn.
2. **Plan draft with missing inputs, confounders, dependencies, budget.** `#1 probe p17` `[review]`, `pl_0001 · rev 1` `[agent]`, `pl_0002 · rev 1` `INCOMPLETE` → `rev 2` `[recover]`. v5.0 P2: drawn.
3. **Register through Import with consent; the receipt is the binding.** Stage chip `register DRAFT` with the `av_sma_regime_example_1_1_0` receipt. MATCHES (RV45-04).
4. **Compile an immutable executable plan; find authorized exact reuse.** `READY_TO_APPROVE` only when snapshot, runtime, recipe and cutoff are resolved (§12.1, §12.3, C03). rev 1 lists `resolve:` refs + `cutoff NOT_RESOLVED`, `Approve batch` disabled `PLAN_INCOMPLETE`; drawer `data` / `cutoff` / `engine` resolved on approved plans. v5.0 P2: drawn (RV45-05).
5. **Summary before approval.** Card rows `testing` · `keeps` · `changes` · `will run` · `counts` (+ `budget`, `approval`); digests in Details and Expand (RV45-08). v5.0 P2: drawn.
6. **Approve the manifest; the scheduler gets a dispatch intent.** `Approve & run` `[review]` → click-reached view `intent`: `202 · dispatch intent · not a run`, run `UNBOUND`, header chip `approved`; `[running]` shows admission. v5.0 P2: drawn (C04, C08).
7. **JIT preflight → canonical admission → receipts → progress.** No preflight before approval: `[review]` / `intent` / `[agent]` read `preflight · JIT` / `NOT_CREATED`; `pf_a1b2c3` appears at dispatch in `[running]` / `[recover]`; `[quota]` is the JIT refusal after approval. MATCHES §13.5.
8. **Evidence arrives → 05 or chat; never an automatic new experiment.** `Next: wait for evidence → 05 Read`. MATCHES.

**Alternate paths.**
- **A1 · Single probe (E3)**: `[review]` → `intent` → `[running]`.
- **A2 · Approved batch waiting for a worker (E4)**: `[agent]`: `approval approved 14:26Z` and `effective VALID until 14:55Z`, `nothing has been submitted`, dock `run_id UNBOUND`, counts `2 · 1 · 0 · 1 · 0`. MATCHES UXB-T032.
- **A3 · Six nodes, unknown submit, expiry (VS-C, C03 / C05)**: `[recover]`. v5.0 P2 renumbering (VD-V50-04-5): node 1–2 `baseline` w1 / w2 `REUSE_RUN`, 3 `A w1`, 4 `A w2`, 5 `B w1`, 6 `B w2` `NEW_QUANTBT_RUN`; hi-fi `A` = fixture `candidate_a`, `B` = fixture `candidate_c` (v4.5 node 5 was `B w2`, 6 `B w1`); run id `run_p17_probe_7f2a` = fixture `fixture_run_a_w1`.

| C05 field | C05 value | Hi-fi `[recover]` v5.0 P2 | Mock |
|---|---|---|---|
| plan | 6 nodes, 2 `REUSE_RUN`, 4 `NEW_QUANTBT_RUN`, `FIXED_WINDOW_BATCH`, `fold_refs: []` | rev 2 card, Expand table and plan JSON | MATCHES |
| unknown submit | reconcile, node `ADMITTED` | `submit outcome unknown` → `Reconciled: A on w1 was admitted …` | MATCHES §13.4 |
| selected node | `fixture_candidate_a_w1` `ADMITTED`, run `BOUND` `RUNNING` | chat, Context, dock (`selected A w1 · node 3 of 6`), stage `run admitted`, Layers `running` | MATCHES (RV45-01) |
| evidence / review | `PENDING` / `WAITING_EVIDENCE` | dock `evidence PENDING_RUN_EVIDENCE · review WAITING_EVIDENCE` | MATCHES |
| approval | `APPROVED` / `EXPIRED` | rows `approval approved 14:29Z`, `effective EXPIRED 14:34Z`; drawer same | MATCHES |
| counts | `6 · 2 · 1 · 3 · 0` | `planned 6 · reused 2 · admitted 1 · not started 3 · skipped 0` (card, dock, popover) | MATCHES (§12.7) |
| task | `WAITING_APPROVAL` `REMAINING_SCOPE_APPROVAL_EXPIRED` | last Activity row → header chip `awaiting approval` | MATCHES |
| `experiments.review_remaining` | enabled, `NEW_APPROVAL_BEFORE_DISPATCH` | header + card `Review remaining work` (new revision, new approval) | MATCHES (label, VD-V50-04-2) |
| `experiments.dispatch_remaining` | disabled `APPROVAL_EXPIRED` | `Run the rest` disabled, inline `APPROVAL_EXPIRED` | MATCHES |
| `research.cancel_run` | disabled | `cancel run · NOT_AVAILABLE · Run Progress only` | MATCHES |
| `navigation.open_progress` | enabled | drawer `A w1` `open ›` | MATCHES |

- **A4 · Quota**: `[quota]` approved, then JIT `503`, `retry_after_seconds`, `no automatic retry`; `[recover]` one retry, no loop. MATCHES §13.5.
- **A5 · Manual setup handoff**: `Review setup` opens New Run pre-bound; return links by receipt (§13.6). Hi-fi links S02, no return context. DIVERGES (VD-F04-1).
- **A6 · Rescope**: `Cheapest check only` / `first` make a new revision with its own digest and a new approval (titles say so). MATCHES.
- **A7 · Reuse unavailable / node failure**: stop policy `PAUSE_FOR_REVIEW` in the rev 2 plan JSON; no view draws the event. ABSENT.
- **A8 · Runtime mismatch**: recompile; rev 1 `INCOMPLETE` → rev 2. MATCHES.

## 4. State transitions and shared projection selectors

**Axes on this screen (guide §5.1)**: Task · Plan · Approval effective · Node · Run (native Research status, never re-mapped) · Evidence readiness and Review of the selected node · Draft validation (receipt from 03) · Proposal (the Experiment card).

| Axis | Values used here | Hi-fi today |
|---|---|---|
| Plan | `DRAFT` → `INCOMPLETE` / `READY_TO_APPROVE` → `SUPERSEDED` / `CLOSED` | `DRAFT` (chip), `INCOMPLETE` (rev 1), `READY_TO_APPROVE` (rev 2, row `plan` on approved cards) |
| Approval effective | `NONE`, `VALID`, `EXPIRED`, `REVOKED`, `SCOPE_MISMATCH`, `AUTH_REQUIRED`; history separate | rows `approval` (record) + `effective` (`VALID until 14:55Z` / `EXPIRED 14:34Z`) |
| Node | `PLANNED`, `READY`, `WAITING_RESOURCE`, `DISPATCHING`, `OUTCOME_UNKNOWN`, `ADMITTED`, `REUSED`, `SKIPPED`, `FAILED_BEFORE_ADMISSION` | drawer `DISPATCHING → OUTCOME_UNKNOWN → ADMITTED`; Expand `REUSE_RUN` / `NEW_QUANTBT_RUN` |
| Task | `WAITING_APPROVAL`, `WAITING_RESOURCE`, `RUNNING`, `PAUSED`, `STOPPED`, `COMPLETED`, `FAILED` | `RUNNING → WAITING_APPROVAL → WAITING_RESOURCE` |
| Evidence / Review (selected node) | `PENDING` + native `PENDING_RUN_EVIDENCE` / `WAITING_EVIDENCE` | both in `[recover]`; `UNBOUND` before a run |

**Selected scope.** One read model per `session_id + view_context_id` (C05 `fixture_view_verify`): `experiment_id`, `plan_revision`, selected `node_id`, `source_ref`, `lane`, and `snapshot_revision` / `event_cursor` (§5.2). Header chip (= last Activity row), header CTA, chat cards, Activity, Context, stage chips, Layers `QuantBT` group and the dock Results read the same snapshot revision (RV45-01, I10; v5.0 P2 drawn). A Results panel pinned to another run says so (`Pinned to run …`, UXB-T014): no pinned state on 04 (ABSENT; drawn on 05).

**Canonical counts** `planned_nodes · reused_nodes · admitted_new_runs · not_started_nodes · skipped_nodes`: reused and new runs are separate; running / completed are sub-groups of admitted and are never added to the total (§6.5, §12.7). C03 before dispatch: `6 · 2 · 0 · 4 · 0` (rev 2); C05 after reconcile: `6 · 2 · 1 · 3 · 0` (rev 3); `[agent]` `2 · 1 · 0 · 1 · 0` counts compute + reuse nodes only (VD-V50-04-1 CODEX assumption, in `title`); single probe `1 · 0 · 0 · 1 · 0` / `1 · 0 · 1 · 0 · 0`. Format `planned 6 · reused 2 · admitted 1 · not started 3 · skipped 0`.

V1.1: VD-V50-04-1, counts for non-run nodes, T closes; V11 §8.1 Experiment domain.

**Invalidation (§5.4)**: source bytes, pins, data or window → plan revision and comparability stale, old runs untouched; runtime / recipe / cost → execution digest stale; colour / pane → chart scene only (UXB-T033); grant expiry or revoke → blocks undispatched nodes only, admitted runs keep running (UXB-T046); ACL revoke → reads filtered.

**State readable in words (§5.5).** Each working card says what it does, what happened, what is next; C05 reads “Run A/w1 is running; 3 runs have not started and need re-approval”, never “no run” beside an admitted run, never one `Ready` for two meanings.

## 5. Actions: effect, prerequisites, approval, receipt, retry

Buttons for one operation call one mutation with the same preconditions, dispatched by `action_id`, never by label (§5.3). Reason codes outside C05 are proposals for codex.

V1.1: action ids and AI Native reason codes beyond C05 are T closes, VD-V50-04-2 and VD-V50-04-4; native QuantBT codes pass through unchanged, V11 §8.2.

| Label (hi-fi) | action_id (§7.2) | effect_class | Prerequisites (§11.4) | Approval | Receipt | retry_class | Disabled reason_code · inline text |
|---|---|---|---|---|---|---|---|
| `Send`, `Ask follow-up` | `conversation.send` | CHAT | session, egress | — | turn / task | `IDEMPOTENT_COMMAND_RETRY` | provider down → input kept |
| composer chips (pinned on send) | `context.update` | READ_AUTHORIZED (context) | ref authorized | — | context revision; running task not retargeted | `READ_RETRY` | grey chip = not applicable |
| `register DRAFT` (inline step 3) | `alpha.register_draft` | REGISTER_DRAFT | Import gates + permission, no evidence | consent | Import receipt / version | `IDEMPOTENT_COMMAND_RETRY` | gates not passed → 03 |
| plan card | `experiments.prepare` | PREPARE_EXPERIMENT | intent + partial refs | — | plan revision, zero runs, no preflight | `RECOMPILE_REQUIRED` | `PLAN_INCOMPLETE` (proposed) · missing inputs |
| `Approve & run`, `Approve batch`, dock `Run with QuantBT`, Actions `Run this batch` | `experiments.approve` | APPROVE/DISPATCH | complete manifest, aggregate limits, `READY_TO_APPROVE` | user, once per finite plan | approval + dispatch-intent receipt `202 · dispatch intent · not a run` (C04, C08) | `IDEMPOTENT_COMMAND_RETRY` | `APPROVAL_VALID` (proposed) · `approved 14:26Z · nothing to approve again`; `PLAN_INCOMPLETE · resolve runtime, snapshot, cutoff` |
| `Cheapest check only` / `first` | `experiments.prepare` (Steer) | PREPARE_EXPERIMENT | unexecuted nodes | new approval if compute scope changes | new revision + digest | `RECOMPILE_REQUIRED` | — |
| `Review remaining work` (header + card) | `experiments.review_remaining` (C05; §7.2 `experiments.prepare_remaining`; naming VD-V50-04-2 CODEX) | PREPARE_EXPERIMENT | nodes without intent or confirmed not accepted | `NEW_APPROVAL_BEFORE_DISPATCH` | remaining-plan revision; unknown / admitted keys unchanged | `REAUTHORIZE_REQUIRED` | — · **V1.1:** action id chosen by thanhvuong, VD-V50-04-2 T closes |
| `Run the rest` | `experiments.dispatch_remaining` (C05) | APPROVE/DISPATCH (remaining nodes) | valid permit on the remaining revision | the new approval | intents for not-started nodes only | `REAUTHORIZE_REQUIRED` | `APPROVAL_EXPIRED` (inline) |
| automatic after timeout (no button) | `commands.reconcile` | READ_AUTHORIZED (lookup, no new intent) | `command_ref` | — | canonical lookup, never a new intent | `RECONCILE_FIRST` | lookup unavailable → `OUTCOME_UNKNOWN` |
| `Review setup` | `navigation.resolve` (`new_run`) | READ_AUTHORIZED (navigate) | resolver + ACL | — | target + `return_context_ref` | `READ_RETRY` | — |
| drawer `open ›` | `navigation.open_progress` (C05) | READ_AUTHORIZED (navigate) | receipt exists | — | Run Progress target | `READ_RETRY` | not persisted (row value + title) |
| `Read past evidence` | `navigation.resolve` | READ_AUTHORIZED (navigate) | read ACL | — | — | `READ_RETRY` | — (history uses no quota) |
| `Stop agent` · `Pause` · `Steer` · `Resume` · `Branch`, Actions `Keep this, try another direction` | `tasks.control` | task control (§7.3) | pause needs ack; resume re-checks ACL, expiry, budget, unknowns; branch never clones a grant | steer widening compute → new approval | applied-control receipt | `IDEMPOTENT_COMMAND_RETRY` | `agent idle`, `nothing to resume` |
| `cancel run` | `research.cancel_run` | — (Research authority, §7.3; not an agent class) | cancellation contract | — | — | — | `CANCEL_CAPABILITY_NOT_AVAILABLE` |
| `Details ›`, `Receipts ›` | none (view state) | none (view state) | — | — | no manifest, no compute (§8.2) | — | — |
| Actions `Analyze this` · `Compare with baseline` · `Save lesson` | `analysis.execute` · comparability read · `POST /observations` | ANALYZE_BOUNDED · READ_AUTHORIZED · PROPOSE_CHANGE | per tool (§11.4) | quota | analysis revision · report · observation candidate | `READ_RETRY` / `IDEMPOTENT_COMMAND_RETRY` | — |
| Actions `Test this claim` · `Quick QuantBT probe` · `Find counterexamples` · `Send to full verification` | `experiments.prepare` · `market.find_episodes` · `navigation.resolve` | per tool | per tool | per tool | per tool | per tool | disabled titles in §8.4 |

v5.0 P2: Actions and drawer titles name the `action_id` of this table (VD-V50-X-8); dock toolbar buttons keep title-only reasons (chart-shell chrome, X-2 exception). P4 follow-up 4: the `effect_class` column uses the guide §7.1 vocabulary only (`PREPARE_ONLY` → `PREPARE_EXPERIMENT`, `APPROVE_DISPATCH` / `COMPUTE` → `APPROVE/DISPATCH`, `READ_NAVIGATE` / `CONTEXT` / `RECONCILE` → `READ_AUTHORIZED`, `WRITE_METADATA` → `PROPOSE_CHANGE`, `VIEW` → none); task control and run control are §7.3, not §7.1 classes; `Send` retries as `IDEMPOTENT_COMMAND_RETRY` like 01.

## 6. Data fields: authority, schema, absence, freshness, units

| Field (hi-fi wording) | Authority (§2.2) | Schema | Absence | Freshness | Unit / mono |
|---|---|---|---|---|---|
| identity row 2 | registry / workspace artifact service | `SourceRef` `REGISTERED_ALPHA_VERSION` (§11.5) | `NOT_REGISTERED` → register step | version + digest | mono; `dr_0002 · 1.1.0 · workspace draft · registered av_… · DRAFT` (§4.1) |
| stage receipts (`src_…`, `gr_…`, `av_sma_regime_example_1_1_0`) | Import | native receipts | `NOT_CHECKED` per gate | receipt time, digest | mono |
| preflight `pf_a1b2c3` · `3 of 8 active` · `TTL 10 min` · `8/actor` | Research admission (JIT at dispatch) | native manifest; `503 RESEARCH_PREFLIGHT_UNAVAILABLE`, `details.gate`, `retry_after_seconds` | `NOT_CREATED` before dispatch | TTL | seconds, integer |
| plan (`pl_0001`, `pl_0002`) | experiment compiler | C03 (`plan_revision`, `compilation_status`, `protocol` `FIXED_WINDOW_BATCH`, `fold_refs: []`, `nodes[]`, digests, `stop_policy`, `budget`) | unresolved ref → `INCOMPLETE` | revision, digest | digests in Details |
| comparability | compiler | §12.4 status + difference lists | `INSUFFICIENT_BINDING` blocks approve | plan revision | — |
| approval `approved 14:26Z` + effective `VALID until 14:55Z` | policy / permit service | C04; C05 `historical_status`, `effective_status`, `expires_at_utc_ms` | `NONE` | server time | UTC ms, shown in user timezone |
| counts | orchestrator projection | C05 `counts` (five keys) | `0` is a published count, never a fallback | `snapshot_revision` | integer |
| selected node / run / evidence / review | orchestrator, Research run, evidence projection | C05 `selected_node` | `UNBOUND` before a run, `PENDING_RUN_EVIDENCE` after (§5.1) | `observed_at_utc_ms` | mono |
| `available_actions[]` | snapshot (computed from authorities) | §5.3 `ActionAffordance` | `enabled: false` + `reason_code` | `context_revision` | — |
| budget / usage | resource governor | C03 `budget` + usage receipts | estimate ≠ receipt | as_of | seconds, bytes; all `example · not measured` |
| exposure (`w1 w2 read · holdout not read · per evaluation unit`) | exposure ledger | `exposure_ref` per evaluation unit | `EXPOSURE_REQUIRES_REVIEW` | revision | — |
| chart layers (study, `signal_notional — target preview`) | AN-BE-01 / 07 preview | §18.1 layer | `not computed` (warmup) | scene revision | `Preview — not a QuantBT result` |
| `fill timing` `SAME_CLOSE · inferred` | source basis [SUY RA] | — | `inferred` chip | — | not a verified fact (§14.2) |

Typed absences on this screen: `UNBOUND` (nothing selected), `NOT_CREATED`, `NOT_RESOLVED`, `NOT_PUBLISHED`, `PENDING_RUN_EVIDENCE`, `NOT_AVAILABLE`, `NOT_GRANTED`, `NOT_ENABLED`, `not computed`; never `0`, `-` or `N/A`.

## 7. Backend calls and events

| Step | Call | Event / snapshot field consumed | AN-BE | Owner V1.1 |
|---|---|---|---|---|
| open / resume | `[UPGRADE]` `GET /sessions/{sid}/snapshot` + `GET /sessions/{sid}/events` (SSE, `Last-Event-ID`) | `snapshot_revision`, `event_cursor`, `selected`, `available_actions` | 09, 05 | T |
| navigation | `[BASELINE]` `GET /api/v1/research/journey`, `GET /api/v1/portal/registry`; `[UPGRADE]` `POST /navigation/resolve` | target + `return_context_ref` | — | T (+Q) |
| options | `[BASELINE]` `GET /api/v1/research/runs/version-options`, `/setup-options`, `POST /api/v1/research/runs/window-suggestions` | requested-spec inputs | 02 | T (+Q) |
| register | `[BASELINE]` `POST /api/v1/research/alphas/import/parse`, `/gates`, `/register` via `[UPGRADE]` `POST /authoring/registrations` | Import receipt, version | 02 | T (+Q) |
| prepare / compile | `[UPGRADE]` `POST /experiments`, `POST /experiments/{eid}/plans` | plan revision, `compilation_status`, comparability | compiler (NEW) | T |
| approve | `[UPGRADE]` `POST /experiments/{eid}/approvals` (C04) | approval + intent receipt; `202` is not admission (§11.3) | compiler, 09 | T |
| dispatch (server dispatcher, not the browser) | `[BASELINE]` `POST /api/v1/research/preflights` (JIT), `POST /api/v1/research/runs` with command key and permit (§13.2–13.3) | canonical run receipt or typed rejection | 02; dependency §14.6 | T (+Q) |
| reconcile | `[UPGRADE]` `GET /commands/{cid}`, `POST /commands/{cid}/reconcile` | `FOUND` / `PROCESSING` / `TERMINAL_REJECTED` / `CONFIRMED_NOT_ACCEPTED` / `UNKNOWN` (§13.4) | 02 | T (+Q) |
| remaining work | `[UPGRADE]` `POST /experiments/{eid}/remaining-plan` | new revision for unadmitted nodes | compiler, 09 | T |
| experiment read | `[UPGRADE]` `GET /experiments/{eid}` | outcomes, receipts, counts | compiler | T |
| progress | `[BASELINE]` `GET /api/v1/research/runs/{id}/progress`, `/events`, `/console`, `/requested-spec` | `upstream_revision`, `observed_at` (§10.5) | 08 | T (+Q) |
| task controls, messages | `[UPGRADE]` `POST /tasks/{tid}/control`, `POST /sessions/{sid}/messages` | control / turn receipts | 09, 05 | T (+P) |
| chart preview | `[UPGRADE]` `POST /previews` | preview refs, scene revision | 01, 07 | T |
| cancel | none (`NOT_ENABLED`) | — | — | Q, NOT_ENABLED |

Compute gates (§14.6): authorized source read (G1), run-authority command dedupe + lookup, aggregate resource admission, context-aware navigation, exact-binding evidence read; missing → that action is `NOT_ENABLED` / `DEPENDENCY_REQUIRED`, chat / read / analysis stay usable.

## 8. Frontend presentation contract and creative freedom

### 8.1 Fixed semantics
- One header primary per selected scope from `available_actions[]`, same mutation from header, card and dock (§5).
- Plan state, approval history and effective approval as three labelled facts; canonical counts as in §4.
- No optimistic `APPROVED` / `ADMITTED`; pending commands lock the button, backend idempotency still applies (§8.4).
- Disabled actions carry an inline accessible reason, not only a `title` (v5.0 P2: header CTA, card buttons, Actions rows, Stop / Resume; dock toolbar keeps `title`).
- Typed absence never `0` / `-` / `N/A`; decimals as strings with unit; UTC ms timestamps (§4.4).
- `Stop agent`, `Pause`, revoke and cancel stay separate (§7.3); fixed windows are never folds (RV45-06).
- Chart layers keep `Preview — not a QuantBT result`; a target preview is never an order or fill (§18.1).

- v5.0 P3 (UXB-T015): header wraps below ~1440 (CTA, composer kept); chart toolbar scrolls below ~630 px; footer label in ink (gold 4.21:1).

### 8.2 Free for the designer (§18.2)
Card layout, count presentation, where Details opens, chart panes and palette (Fund Paper tokens), chart- or chat-first focus, the remaining-work label, the Expand layout.

### 8.3 Fixture views (switcher `fixture:` · tweak `phase`) → state axes

| Value | Illustrates | Axes |
|---|---|---|
| `review` (default) | single probe ready to approve | Plan `READY_TO_APPROVE` · Approval `NONE` · Node `READY` · run / evidence `UNBOUND` · preflight `NOT_CREATED` |
| `intent` (switcher, or click `Approve & run` in `review`) | approval recorded, no run | Approval `VALID` · receipt `202 · dispatch intent` · Node `DISPATCHING` · run `UNBOUND` · Task `RUNNING` |
| `running` | probe admitted | Approval `VALID` · Node `ADMITTED` · run `RUNNING` · evidence `PENDING` · Task `RUNNING` |
| `quota` | JIT preflight refused after approval | Approval `VALID` · Node `READY` · native `503` · run `UNBOUND` |
| `agent` | approved batch waiting for a worker | Approval `VALID` · Node `WAITING_RESOURCE` · Task `WAITING_RESOURCE` · counts `2 · 1 · 0 · 1 · 0` |
| `recover` | unknown submit reconciled, remaining approval expired | C05 (§3 A3) |

Header chip = label of the last Activity row (X-3).

### 8.4 Copy inventory — VERBATIM strings of the v5.0 P2 html

**Header row 1**: `Loop Map` `Verify with QuantBT` · steps `01 Start` … `06 Next` · chip (last Activity row) `awaiting approval` / `approved` / `running QuantBT` / `quota limited` / `waiting for resource` · CTA `Approve & run` (title `approve Experiment #1 · probe p17 · 1 trial · returns a dispatch intent, not a run`; disabled inline, under the button, `approved · 202 intent · not a run` / `approved · run admitted` / `approved · JIT 503 · retry after TTL`) · `Batch approved` (inline `approved 14:26Z · VALID until 14:55Z`) · `Review remaining work` (title `new plan revision for the 3 not-started runs · asks a new approval · reused and admitted nodes keep their keys`) · `fixture:` (title `fixture views of this screen · not product states`) `review` `intent` `running` `quota` `agent` `recover`.

**Header row 2**: button `sma-regime-example · dr_0002 · 1.1.0` (title `switch alpha · opens the workspace picker · this conversation stays with this workspace`) `· workspace draft · registered av_sma_regime_example_1_1_0 · DRAFT · crypto-binance-1m · BTCUSDT 1h · pins fast 12 · slow 48 · gate 0.006 · notional 1000 · vol_len 24 · example pins · not tuned` (composed) · chip `route signal_notional · 1h · admitted` (title `capability view lives on the Loop Map`).

**Picker**: `sma-regime-example · dr_0002 · 1.1.0 · workspace draft` `this workspace` (title `this conversation stays with this workspace`) `sma-regime-example · 1.0.0 · example · registered · read-only` `opens a child draft` (title `the template dr_0001 was loaded from this example`) `delta-rsi-polynomial-alpha · built-in · not editable in this loop` `built-in` (title `built-in alphas run in Backtest Loop only`) `switching opens another workspace · drafts, preview and conversation stay with their alpha` `Open Alpha Import`.

**Stage chips and detail line**: `parse ✓` `gates 7/7` `register DRAFT` `options` `preflight · JIT` / `preflight 3/8` / `preflight 503` `run` / `run · intent` / `run · queued` / `run admitted` / `run blocked`; titles `POST /research/alphas/import/parse` `POST /research/alphas/import/gates` `POST /research/alphas/import/register` `GET /research/runs/version-options · GET /research/runs/setup-options` `POST /research/preflights` `POST /research/runs`; details `parse · source_file_ref src_… · TTL 600 s` `gates · 7/7 PASS · gate_receipt_id gr_…` `register · av_sma_regime_example_1_1_0 · DRAFT · replayed: false` `options · version-options / setup-options loaded` `preflight · not created · the dispatcher takes it at dispatch, after approval` `preflight · JIT at dispatch · pf_a1b2c3 · 3 of 8 active · TTL 10 min` `preflight · JIT at dispatch · 503 · 8 of 8 manifests active` `run · awaiting your approval` `run · 202 · dispatch intent · not a run · admission next` `run · approved · waiting for a worker · nothing submitted` `run · run_p17_probe_7f2a admitted · sealing next` `run · A w1 admitted as run_p17_probe_7f2a after reconcile · 3 not started` `run · not attempted — preflight refused`.

**Chart shell and Library dialog** (MATCHES): shared chart shell strings: identical to 01, see docs/screens/01_start_research.md §8.4. 04-specific: `BTCUSDT · receipted` `ETHUSDT · built-in only` `SOLUSDT · built-in only` `vn-stock-daily · IMPORTED_SOURCE_PROFILE_UNQUALIFIED` (`on chart · fixture bars`, `imported source profile not qualified · not selectable`) `time interval · published clocks only` `indicators, helpers and alphas · opens the Library` `Replay` (`replay · when a run is published`) `Snapshot · product only` · legend `BTCUSDT · 1h · fixture` `SMA fast 12 · slow 48` `mean_abs_return · vol_len 24` `target · dr_0002 · step` · range `1 day · 1h bars` `5 days · 1h bars` `1 month · 1h bars · the fixture holds 25 days` · series `SMA fast (12)` `SMA slow (48)` `mean_abs_return (vol_len 24)` `signal_notional — target preview` · Library `close · Esc` `From source` `Your work` `Indicators.sma(close[:-1], fast / slow)` `Indicators.mean_abs_return(close[:-1], vol_len)` `simple moving average of close[:-1] over fast / slow` `mean absolute bar return of close[:-1] over vol_len` `vol_len 24 · from parameter_space` `pane 2 · gate 0.006 line` `entrypoint · signal_notional` `run_p17_probe_7f2a · BTCUSDT 1h` `RUNNING · progress via Run Progress` `UNBOUND · awaiting your approval` `UNBOUND · nothing submitted yet` `UNBOUND · no run created` (title `no run selected`).

**Layers / Tools / inspector**: `Layers` `Tools` `Market` `BTCUSDT 1h candles` `dataset · fixture` `on chart` `Study` `1.1.0` `source · both` `source · pane 2` `Sketch` `none` `user · none` `Target preview` `proposed` `signal_notional` `alpha · pane 3` `QuantBT` `NO RUN` / `running` `equity · replay` `run · UNBOUND` / `run · PENDING_RUN_EVIDENCE` `Alpha` `workspace draft` `Switch` `Library` `from source · 2 helpers` `Browse library` `Indicators.sma` `on chart · price` `on chart · pane 2` `portal library` `NOT_AVAILABLE` `sketch tools · drawing rail` `Bar inspector` `bar` `ohlc` `volume` `fast` `slow` `target` `trace` `execution` `hover a bar` `not computed` `preview` `NOT_PUBLISHED` `UNBOUND` (title `no run selected`) `· fixture`.

**Dock**: `QuantBT Results` `Source` `Plots` `Console` · toolbar (title-only reasons) `Check` (`checked in 03 Refine · gates 7/7 · registered DRAFT`) `Update chart` `Review changes` `Run with QuantBT` (`same as Approve & run · Experiment #1 · probe p17` / `batch approved · pl_0001 · nothing to approve again` / `APPROVAL_EXPIRED · review remaining work first`) · Results `preflight` `NOT_CREATED` `JIT at dispatch, after approval` `run_id` `UNBOUND` `awaiting your approval` `progress` `no run admitted` `evidence` `no run bound` · `approval` `202 · dispatch intent` `not a run · admission comes later` `JIT by the dispatcher` `admission pending` · `run_p17_probe_7f2a` `RUNNING · illustrative id` `stage` `engine er_quantbt_111` `sealing next` `PENDING_RUN_EVIDENCE` `readable after seal` `cancel run` `NOT_AVAILABLE` `Stop agent does not cancel the run` · `503 RESEARCH_PREFLIGHT_UNAVAILABLE` `JIT at dispatch · TTL 10 min · 8/actor` `details.gate` `preflight_manifest_quota` `retry_after_seconds` `412` `no automatic retry` `no run created` · `approved 14:26Z` `record · one per batch` `effective` `VALID until 14:55Z` `authorization · undispatched nodes` `counts` `planned 2 · reused 1 · admitted 0 · not started 1 · skipped 0` `waiting for resource · nothing submitted` · `selected` `A w1 · node 3 of 6` `pl_0002 rev 3` `review WAITING_EVIDENCE` `planned 6 · reused 2 · admitted 1 · not started 3 · skipped 0` `approved 14:29Z · EXPIRED 14:34Z` `3 not started are blocked` · `fill timing` `SAME_CLOSE · inferred` · status `nothing runs until you approve` / `approved · not a run yet` / `approved · waiting for a worker` / `published fields only` / `no run created` / editor, Plots, Console as v4.5 · Console `preflight` `NOT_CREATED · JIT at dispatch` / `JIT · pf_a1b2c3 · 3 of 8 active` / `JIT · 503 · preflight_manifest_quota` `run log` `UNBOUND · no run admitted` / `UNBOUND · no run created` / `NOT_PUBLISHED · progress via Run Progress`.

**Agent column, single probe**: `agent · build` `1.1.0 is registered as av_sma_regime_example_1_1_0 · DRAFT after 7/7 gates. Run this probe first and keep the search for its own approval?` `Approved: 202, a dispatch intent, not a run. The dispatcher takes a preflight just in time, then admission; a run shows here only with its receipt.` `Run admitted. Evidence is readable after sealing; nothing to report yet.` `Approved, but at dispatch the preflight was refused: 8 of 8 manifests active. No automatic retry; reading history does not use quota.` `Experiment` `#1 probe p17` / `#1 probe p17 · approved 14:31Z` / `· approved 14:25Z` `proposed` / `approved` `testing` `does the vol_len 24 gate open a position regime on the probe window` `keeps` `fast 12 · slow 48 · gate 0.006 · window 2024-02-01 → 2024-03-31 UTC` `changes` `vol_len 24 · own window for the gate · example pins · not tuned` `will run` `1 new run · p17 fixed · 1 trial · CPU 120 s` `counts` `planned 1 · reused 0 · admitted 0 · not started 1 · skipped 0` (title `canonical counts · compute and reuse nodes only until the backend rules on validation / review nodes`) `Review setup` `Ask follow-up` `Stop agent` `Read past evidence` · ledger `changes · 1 applied · 1 proposed · …` / `· 1 approved · …` (composed) · `Next: approve → 05 Read` / `Next: wait for admission → 05 Read` / `Next: wait for evidence → 05 Read` / `Next: retry after TTL → 04 Verify` / `Next: wait for a worker → 05 Read` / `Next: Review remaining work → new approval → 05 Read`.

**Activity and controls**: `Stop agent` `Resume` + inline `agent idle · nothing to resume` / `nothing to resume` · `Pause` `Steer` `Branch` (titles as v4.5) `cancel run · NOT_AVAILABLE · Run Progress only` `Receipts ›` · rows `fetching context` `composing proposal` `awaiting approval` `Approve & run · nothing dispatched before approval` `approved` `Experiment #1 · 202 · dispatch intent · not a run` (`· admission next`) `running QuantBT` `run_p17_probe_7f2a · JIT preflight pf_a1b2c3 · Stop agent does not cancel the run` `quota limited` `JIT preflight · 8 of 8 manifests · no automatic retry` `run binding · 0.1 s` `pl_0001 · 202 · dispatch intent · not a run · VALID until 14:55Z` `waiting for resource` `1 ahead · 9 min · nothing submitted` · `[recover]` `pl_0002 rev 1 · INCOMPLETE · recipe, snapshot, cutoff unresolved` `pl_0002 rev 2 · READY_TO_APPROVE` `rev 3 cheapest first · 202 · dispatch intent · not a run` `JIT preflight · 8 of 8 · TTL 10 min` `submit outcome unknown` `request sent 14:32Z · reconciling` `A w1 · run_p17_probe_7f2a · admitted 14:35Z` `3 not started · approval expired 14:34Z · review remaining work`.

**Context**: as v4.5 except `run` `UNBOUND` (title `nothing selected · no run yet`) / `run_p17_probe_7f2a · RUNNING` / `run_p17_probe_7f2a · A w1 · RUNNING · PENDING_RUN_EVIDENCE` · `compute` `1 of 1 heavy · 2 reused · 1 admitted · 3 not started` · `exposure` `probe window: baseline read, candidate not read · holdout not read · per evaluation unit` / `w1 w2 read · holdout not read · per evaluation unit`.

**Composer and popovers**: `@chart` `@source` `@indicator` `@selected-range` `@run` `@window` `@experiment` · titles `@run · UNBOUND · no run selected` / `@run → run_p17_probe_7f2a · RUNNING · PENDING_RUN_EVIDENCE` / `@run → run_p17_probe_7f2a · A w1 · RUNNING · PENDING_RUN_EVIDENCE` `@window → probe · 2024-02-01 → 2024-03-31 UTC` / `@window → w1 · 2024-07-01 → 2024-09-30` `@experiment → pl_0001 · approved 14:26Z · VALID · waiting for resource` / `@experiment → pl_0002 · rev 3 · approval EXPIRED · 3 not started` · popover `probe · 2024-02-01 → 2024-03-31 UTC` `fixed window · no folds` `w1 · 2024-07-01 → 2024-09-30 UTC` `w2 · 2024-10-01 → 2024-12-31 UTC` `fixed windows · no folds` `plan · pl_0001 · revision 1` `approval · approved 14:26Z · effective VALID until 14:55Z` `counts · planned 2 · reused 1 · admitted 0 · not started 1 · skipped 0` `budget · 1 new run` `plan · pl_0002 · revision 3` `approval · approved 14:29Z · effective EXPIRED 14:34Z` `counts · planned 6 · reused 2 · admitted 1 · not started 3 · skipped 0` `budget · 4 new runs` `run_p17_probe_7f2a · A w1 · admitted · cheapest check`; other strings as v4.5 · the Expand composer repeats chips, textarea, `Ask` `Build`, `+`, `Stop`, `Send` with the same draft.

**Actions popover** (disabled rows show the reason as text, `title` = `disabled · reason · action_id`): `Test this claim` `claim already in the plan` · `Analyze this` (`… · analysis.execute`) · `Quick QuantBT probe` `covered by Experiment #1` / `covered by the batch` / `probe already admitted` · `Find counterexamples` `after the run` · `Compare with baseline` · `Keep this, try another direction` (`… · tasks.control`) · `Run this batch` (`same as Approve & run · experiments.approve`) / `already approved` / `batch approved 14:26Z · waiting for resource` / `APPROVAL_EXPIRED · review remaining work first` · `Send to full verification` `no evidence yet` / `batch not finished` · `Save lesson` (`… · POST /observations`).

**`agent` conversation**: `Run the three filters as one batch. Keep the baseline.` (`@run · UNBOUND · nothing selected · the plan resolves the binding`) `Compiled a matched fixed batch …` (v4.5) `Experiment plan` `pl_0001 · rev 1` `testing` `does the vol_len 24 gate beat the baseline on the same binding` `keeps` `baseline · exact reuse · same binding · no new run` `changes` `candidate vol_len 24 · probe p17` `will run` `1 new run · parity check and review use no run` `counts` `comparability` `COMPARABLE_FOR_QUESTION` `plan` `READY_TO_APPROVE · refs resolved` `approval` `approved 14:26Z` `effective` `VALID until 14:55Z` `Batch approved` + inline `approved 14:26Z · nothing to approve again` `Cheapest check only` (`runs the parity node only · the rest waits · a new revision asks a new approval`) `Budget summary` `approval VALID` `compute` `model` `queue` `preflight` `NOT_CREATED · JIT at dispatch` `Still waiting for a worker. …` (v4.5).

**`recover` conversation**: `Three filters, two windows. Cheapest check first, then the rest.` `rev 1 cannot be approved yet: the recipe binding, the data snapshot and the cutoff are not resolved.` `pl_0002 · rev 1` `INCOMPLETE` `runtime` `resolve:engine-route-recipe-binding` `data` `resolve:immutable-data-binding` `cutoff` `NOT_RESOLVED` `Approve batch` + inline `PLAN_INCOMPLETE · resolve runtime, snapshot, cutoff` · `pl_0002 · rev 2` `READY_TO_APPROVE` `does splitting vol_len change gate behaviour against the baseline on w1 and w2` `baseline · exact reuse on w1 and w2 · no new run` `A vol_len 24 · B entry filter and vol_len 48` `4 new runs · fixed windows w1 · w2 · no folds · serial on 1 heavy slot` `planned 6 · reused 2 · admitted 0 · not started 4 · skipped 0` `budget` `4 new runs · 1 heavy · fee stress NOT_AVAILABLE` `one per batch · would be valid until 14:34Z` `Approve batch` `Cheapest check first` · `Approved rev 3 with the cheapest check first: 202, a dispatch intent, not a run. At dispatch the preflight found 8 of 8 manifests active, so nothing was submitted. Plan kept; one retry when a manifest frees, no loop.` `reserved` `estimate` · `A manifest freed; the request for A on w1 went out at 14:32Z, but the connection dropped before a receipt. I will not resend; reconciling with the run source first.` · `Reconciled: A on w1 was admitted as run_p17_probe_7f2a and is running. The approval expired at 14:34Z, so the 3 runs not started need a new approval; the 2 reused baselines are never rerun.` (`approval expired`) `pl_0002 · rev 3` `approval EXPIRED` `admitted` `A w1 · run_p17_probe_7f2a · RUNNING` `not started` `A w2 · B w1 · B w2` `approved 14:29Z` `EXPIRED 14:34Z` `Review remaining work` `Run the rest` + inline `APPROVAL_EXPIRED`.

**Expand**: `Conversation · expanded` `Back to layout` (title `back to chart, dock and agent column · the draft stays`) `Esc` · `[agent]` long text, plan JSON and node table as v4.5 · `[recover]` `Six nodes, one trial each, not one p17 run with six trials: the two baselines are exact reuse, the four others are new runs, serial on the single heavy slot. Fixed windows are windows, not folds.` · plan JSON `ai_native.experiment-plan.v1` `FIXED_WINDOW_BATCH` `fold_refs` `REUSE_RUN` `NEW_QUANTBT_RUN` `PAUSE_FOR_REVIEW` · table `node` `config` `window` `operation` `NEW_QUANTBT_RUN · cheapest check` · composer (above).

**Details drawer**: `binding` `alpha` `av_sma_regime_example_1_1_0 · DRAFT` (`registered from dr_0002 · 1.1.0 after 7/7 gates`) `plan` `data` `ds_2024q1 · 2024-02-01 → 2024-03-31 UTC` / `ds_2024q4 · w1 Jul–Sep · w2 Oct–Dec` `cutoff` `2024-03-31 23:00Z · last bar close` / `2024-12-31 23:00Z · last bar close` `engine` `er_quantbt_111` / `er_quantbt_111 · imported v1 · recipe p17 fixed` `exposure` · `receipts` `approval` `pl_0001 · 202 · dispatch intent · not a run` / `rev 3 · …` `preflight` `NOT_CREATED · JIT at dispatch` / `pf_a1b2c3 · run lane` `candidate` `UNBOUND · run lane` `submit 14:32Z` `A w1` `reused` `baseline w1 · w2 · reuse receipts` `not started` `A w2 · B w1 · B w2 · no intent` · `audit` `tools called` `3 · dispatch intent · queued · 1 ahead` `3 · dispatch A w1 · outcome unknown` `4 · reconcile · admitted` `approvals` `pl_0002 rev 3 · you · approved 14:29Z · digest sha256 9b2f…` `effective` `VALID until 14:55Z` / `EXPIRED 14:34Z` `transitions` `RUNNING → WAITING_APPROVAL → WAITING_RESOURCE` / `DISPATCHING → OUTCOME_UNKNOWN → ADMITTED` · `grant` rows as v4.5.

**Footer** (MATCHES): `Preview — not a QuantBT result · FIXTURE BARS · synthetic · not crypto-binance-1m` `source basis → docs/screens/04_verify_with_quantbt.md` (composed).

### 8.5 Accessibility
v4.3 facts (AUDIT-v43, 1680 × 1000): landmarks banner / navigation `Portal` / main; dialogs `Details`, `Conversation · expanded`, `Indicators, helpers and alphas` with `aria-modal="true"`; three `Close` buttons (`data-a11y-close`); focus moves to `Close` on open, Tab cycles inside, `Esc` returns focus to the opener (drawer first); Activity list in `aria-live="polite"`; reduced motion honoured; `aria-label` ×40 (v5.0 P2: + `Actions` in the Expand composer); composer chips are buttons (VD-V43-X-5); 1280 × 900 and 1440 × 900 no horizontal overflow. Accessible names: `Portal` `Breadcrumb` `Theme` `Density` `Close` `Cross` `Trend line` `Fib retracement` `Rectangle` `Long position` `Brush` `Text` `Measure` `Zoom in` `Zoom out` `Magnet mode` `Stay in drawing mode` `Lock all drawings` `Hide all drawings` `Remove all drawings` `time interval` `Candles` `Undo` `Redo` `1 chart` `Snapshot` `hide` `inputs` `remove from chart` `go to date` `Percent scale` `Expand conversation` `Actions`.
Guide §8.5: 1280 / 1440 / 1680 with real fonts, zoom, keyboard; keep action and composer when narrow; meaningful text ≥ 4.5:1 (large 3:1); colour never the only cue; chart text alternative and keyboard inspector. `ink-mute` is not used for meaningful text (VD-V50-X-10, v5.0 P2: keys, captions, chips, typed absences, reasons and `Esc` use ink-soft; `#939db0` lines 37 → 10, decoration and disabled controls only; token VD-V43-X-1 stays with Bobby).

## 9. Errors, recovery, cold entry, post-success

| Situation (§20, §6.5 Recovery, hi-fi chip) | What ran / what did not | Next valid action |
|---|---|---|
| Double click on approve | one approval / intent (same key) | none; button locked on the pending command (UXB-T041) |
| `submit outcome unknown` | request sent, reservation held / no resubmit | reconcile first; an eventual `404` is not proof (UXB-T045) |
| Canonical run found | run linked / — | same run on chat, header, Results (UXB-T044) |
| `approval expired` (queued or after admit) | admitted runs keep running / not-started nodes blocked at authority | review remaining work → new approval; reuse and admitted nodes never resubmitted (UXB-T046, T049) |
| Pause during in-flight admission | maybe one run admitted before the boundary / further dispatch | read the receipt, exact counts, never claim cancel (UXB-T048) |
| `quota limited` (preflight 503) | nothing / manifest not issued | one retry after `retry_after`, plan kept, no loop |
| `waiting for resource` | approval valid / nothing submitted | wait with queue position or rescope with consent; never cut warmup or fees |
| Runtime mismatch, unresolved binding | nothing / approve blocked | recompile |
| Comparability confounded | plan compiled / no attribution | inspect difference, prepare matched plan |
| Reuse unavailable | nothing new / no silent fresh run | stop policy `PAUSE_FOR_REVIEW`, new plan (UXB-T038) |
| Revoke, login expiry | — / new reads, dispatch, actions | access changed; re-auth then reconcile (UXB-T059) |
| Provider fails before / after a tool | successful tool receipt kept / no tool repeat | retry the turn from checkpoint |
| Worker lease expired, stale deep link | process fenced / no double dispatch, no silent re-selection | recovering via reconcile; choose valid context |

Each message says what ran, what did not, retry class and scope (§20).
**Cold entry**: inline source picker and chat; plan `INCOMPLETE`; dispatch `DEPENDENCY_REQUIRED`; no preflight on open.
**Post-success**: approval receipt → nodes `DISPATCHING` / `WAITING_RESOURCE` → `ADMITTED` with canonical run ids; Results bound to the selected node with `PENDING_RUN_EVIDENCE`; `Next:` points to 05; no automatic new experiment.

**P4 follow-up 4 additions (guide §13.4, §20, §13.1).**

| Situation | Required | Hi-fi |
|---|---|---|
| Reconcile answers other than `FOUND` | `PROCESSING` keeps reconciling with backoff and keeps the reservation; `TERMINAL_REJECTED` stores the rejection and releases; `CONFIRMED_NOT_ACCEPTED` may retry the same command while the permit is valid; persisting `UNKNOWN` stays `OUTCOME_UNKNOWN` with a named next action, never a blind retry; a `404` from an eventually consistent index is not `CONFIRMED_NOT_ACCEPTED` | ABSENT: `recover` draws `UNKNOWN` → `FOUND` only (03_BE item 19) |
| Storage failure | nothing is `READY` before the artifact / receipt is durable; typed `STORAGE_UNAVAILABLE` (proposed) with a retry class | ABSENT (03_BE item 30) |
| Client-sent approval state | the backend never accepts `state = APPROVED` from the client; approval, actor and effective window come from the permit service; `approved_by` is never a client field (C04) | drawn implicitly: the `approval` row values come from the receipt, the html sends nothing |
| Cold entry with inline source picker | dispatch disabled `DEPENDENCY_REQUIRED`, chat usable | ABSENT (VD-F04-5; the string has 0 hits in the html) |

## 10. Integration handoff and return context

- **Resolver (§8.3)**: `workspace_id`, `target_key`, `session_id`, `view_context_id`, `source_ref`, `run_ref`, `experiment_ref`, `evidence_ref`, `return_target_key`; nothing secret or bulky in the URL.
- **Out**: New Run (`new_run`, manual setup handoff, VD-F04-1), Run Progress (`run_progress` via `navigation.open_progress`, VD-F04-4), Alpha Import (`/research/quantbt/alpha-import`), Loop Map (00), 05 (`ai_native_read`) with `experiment_ref` + selected node.
- **In**: 03 and 06 with exact source refs; Run Library / Compare via chat with requested-spec refs (§14.5); New Run return with `return_context_ref` + command / manifest receipt.
- **Back** restores source, question, plan revision and selected node; browser Back never re-dispatches; GET navigation never creates a task or job.
- New Run binding of the sma version needs the step-3 receipt (VD-F04-3).

## 11. Acceptance IDs and evidence requirements

| Id | Scenario → required result (refs) | Status | Mock | Evidence | Runtime |
|---|---|---|---|---|---|
| 04-A01 | registered `DRAFT` runs, no evidence prerequisite (§6.5) | SPECIFIED | MATCHES | real VS-B run | NOT_RUN |
| 04-A02 | approve alone never makes Results say a run exists (§6.5) | CONTRACT_DEFINED (C04, C08) | MATCHES (`intent`) | fixture + browser | NOT_RUN |
| 04-A03 | after reconcile every panel shows the same canonical run (§6.5) | CONTRACT_DEFINED (C05) | MATCHES | fixture + browser | NOT_RUN |
| 04-A04 | fixed p17 uses windows, no folds (§6.5) | SPECIFIED | MATCHES | fixture | NOT_RUN |
| 04-A05 | admitted run tracked when the remaining grant expires (§6.5) | CONTRACT_DEFINED (C05) | MATCHES | fixture | NOT_RUN |
| 04-A06 | register → 04 directly, no re-pin (UXB-T007) | SPECIFIED | ABSENT | browser | NOT_RUN |
| 04-A07 | refresh while queued → one session / task / command (UXB-T012) | SPECIFIED | ABSENT | Postgres + browser | NOT_RUN |
| 04-A08 | same node agrees on header / chat / Results / Activity; pinned panel labelled (UXB-T013, T014) | CONTRACT_DEFINED (C05) / SPECIFIED | MATCHES / ABSENT | fixture + browser | NOT_RUN |
| 04-A09 | 1280 / 1440 / 1680, keyboard, contrast (UXB-T015) | SPECIFIED | partial | browser | NOT_RUN |
| 04-A10 | unresolved binding → `INCOMPLETE`; complete plan without worker → approvable, `WAITING_RESOURCE` (UXB-T031, T032) | SPECIFIED | MATCHES / MATCHES | fixture | NOT_RUN |
| 04-A11 | colour keeps the digest; source / pins / window / cost → new revision, old grant cannot dispatch (UXB-T033, T034) | SPECIFIED | ABSENT | unit + fixture | NOT_RUN |
| 04-A12 | intended difference understood; fee difference `CONFOUNDED`; near-match not reused; lost reuse not replaced (UXB-T035–T038) | SPECIFIED | ABSENT | fixture | NOT_RUN |
| 04-A13 | 6 nodes, 2 reuse → counts never double-count (UXB-T039) | CONTRACT_DEFINED (C03, C05) | MATCHES | fixture | NOT_RUN |
| 04-A14 | auto dispatch gated on run dedupe; double click one permit; same key other payload conflict; concurrent workers fenced (UXB-T040–T043) | CONTRACT_DEFINED (C04, C08) | ABSENT | Postgres | NOT_RUN |
| 04-A15 | timeout after commit → same receipt; eventual `404` not proof (UXB-T044, T045) | CONTRACT_DEFINED (C08) | partial (T044 story `reconcile with the run source before any retry`; T045 `404` not drawn — P3) | fault injection | NOT_RUN |
| 04-A16 | expiry before admission blocked at authority; revoke race linearized; pause in flight, no fake cancel (UXB-T046–T048) | SPECIFIED | partial | fault injection | NOT_RUN |
| 04-A17 | re-approve after unknown keeps keys of unknown / admitted nodes (UXB-T049) | CONTRACT_DEFINED (C05) | MATCHES (title) | fixture | NOT_RUN |
| 04-A18 | deliberate rerun → new intent, not an independent sample (UXB-T050) | SPECIFIED | ABSENT | fixture | NOT_RUN |
| 04-A19 | out-of-order, duplicate, gap events (UXB-T051–T053) | SPECIFIED | ABSENT | stream tests | NOT_RUN |
| 04-A20 | re-auth reconciles first; stop agent leaves the run running (UXB-T059, T060) | SPECIFIED | ABSENT / MATCHES | browser | NOT_RUN |
| 04-A21 | terminal run, evidence pending → bound, no resubmit (UXB-T061) | CONTRACT_DEFINED (C05) | partial | fixture | NOT_RUN |
| 04-A22 | memory reserve and manual + AI contention (UXB-T088, T089) | SPECIFIED | ABSENT | resource tests | NOT_RUN |
| 04-A23 | real probe end to end (VS-B) / 2 reused + 1 admitted + 3 not started, 0 duplicates (VS-C) | SPECIFIED / CONTRACT_DEFINED (C03, C05) | ABSENT / MATCHES | real engine / fault timeline | NOT_RUN |

Pack rows (regression of the v4.5 mock; status MOCKED; full wording at 839d7da; mock MATCHES unless noted):

| Id | Checks | Mock | Runtime |
|---|---|---|---|
| 04-T01 (T01–T04) | default `review` and `fixture:` switches show the CTAs, chips, Results rows and `Next:` lines of §8.4; `#<view>` fragment opens that fixture view (00 Resume → `#recover`) | MATCHES | NOT_RUN |
| 04-T02 (T05) | `Approve & run` moves to `intent` (`202 · dispatch intent · not a run`), never to `running` | MATCHES | NOT_RUN |
| 04-T03 (T06–T08) | stage detail + route title, `Source` excerpt, inspector `preview` | MATCHES | NOT_RUN |
| 04-T04 (T09, T16, T21, T22) | word budgets on `[data-portal-content]` (VD-V33-X-1, VD-V40-X-1, VD-V41-X-1, VD-V42-X-1) | MATCHES | NOT_RUN |
| 04-T05 (T10) | no evidence labels, `§` or `AN-BE-` on screen | MATCHES | NOT_RUN |
| 04-T06 (T11, T12) | console clean, `scrollWidth` 1680 | MATCHES | NOT_RUN |
| 04-T07 (T13–T15, T17–T20) | agent tabs, dock Plots / Console / toolbar, popovers, picker, Layers / Tools, Stop / Resume | MATCHES | NOT_RUN |
| 04-T08 (T23–T27) | `agent` header, 4 messages, `pl_0001`, Activity, Context, Actions, Expand + composer | MATCHES | NOT_RUN |
| 04-T09 (T28–T33) | `recover` messages, `INCOMPLETE` rev 1, counts, `Review remaining work` / `Run the rest` disabled, popover, Actions, Expand, Activity | MATCHES | NOT_RUN |
| 04-T10 (T34–T38) | Details drawer (approval + effective, resolved refs), disabled receipt links, `Esc` order, header CTA + inline reason per view | MATCHES | NOT_RUN |
| 04-T11 (T39) | focus trap / return, `aria-live`, 0 unnamed buttons | MATCHES | NOT_RUN |
| 04-T12 (T40) | `agent` approval consistent across card, Budget summary, chip, Activity, `Next:`, Actions, drawer | MATCHES | NOT_RUN |
| 04-T13 | UXB-T054 · T055 · T090 · T091 (P3 mapping: commit order, lease expiry, load, budget retry; Postgres + scheduler + load test, codex / infra); SPECIFIED · **V1.1:** T (+Q) | NOT_APPLICABLE_HIFI (Postgres / scheduler / infra) | NOT_RUN |

## 12. Changelog and superseded rules (non-normative)

Full pre-v5.0 spec and flow text: git commit `839d7da`, files `docs/screens/04_verify_with_quantbt.md` and `docs/flows/F04_verify_with_quantbt.md`.

- v1–v4.5: history in the 839d7da spec (v2 one CTA; v3.x portal shell, chart shell; v4.0 `agent`; v4.1 `recover`; v4.2 drawer; v4.3 accessibility; v4.4 approval at 14:26Z).
- v5.0: guide v1.1 twelve-section layout; flow F04 merged into §1–3, §5, §10, §11.
- v5.0 P2 (2026-10-16): html follows this spec. Drawn: VD-V50-04-5 (C03 / C05 renumbering, mapping in §3 A3), VD-V50-04-2 (label `Review remaining work`), VD-V50-04-1 assumption (counts of compute + reuse nodes, in `title`), VD-V50-X-1 … X-5, X-7, X-8, X-10 (X-9 not applicable · both screens work on a registered version), VD-V50-01-6 `Analyze this` (all screens), fixture switcher `fixture:` (VD-V50-00-3); RV45-01 / 05 / 08, intent receipt view `intent`, JIT preflight, identity `workspace draft`, `INCOMPLETE` rev 1.
- v5.0 P4 follow-up 4 (2026-10-16): guide double-check closure: §5 `effect_class` vocabulary of §7.1, §7 gate G1, §9 rows (reconcile answers, storage failure, client-sent approval, cold entry), Expand JSON in C03 shape, VD-V50-04-6 (03_BE §4.11).
- v5.0 P4 follow-up 3 (2026-10-16): chart `localization.locale` `en-US`.
- v5.0 P3 (2026-10-16): §8.1 responsive fixes; see `docs/05_ACCEPTANCE.md`.
- 2026-10-22 · V1.1 ownership update (thanhvuong) · owner remap; §3 current behaviour wins over this changelog.

**Superseded (v4.5 html X → guide Y), all drawn v5.0 P2:** `Approve & run` → `running` ⇒ `intent` first (C08) · preflight before approval ⇒ JIT (§13.5) · plan chip `APPROVED` ⇒ `plan` / `approval` / `effective` rows (RV45-05) · bindings "at admission" ⇒ resolved, else `INCOMPLETE` (§12.1) · `5 runs · not dispatched`, same-digest re-approval ⇒ counts, new revision, `Run the rest` disabled (§12.7, §13.4) · base `review` beside an admitted run ⇒ one projection (RV45-01) · 11-row card ⇒ five questions (RV45-08) · Expand ⇒ composer (RV45-07) · `· DRAFT` on the workspace draft ⇒ `workspace draft` (§4.1) · title-only reasons ⇒ inline (§8.4).

**Strings removed v5.0 P2**: `demo:` · `Re-approve batch` `Re-approve` `same digest · pl_0002 rev 3 · 5 runs not dispatched yet` · `5 runs · not dispatched · approval expired` `5 children · not dispatched · run lane` `5 children · approval expired 14:34Z` `children · 6 · 1 admitted` `children · 4` · `waiting for approval` (label) · `awaiting approval` row `Approve & run · receipt preflight pf_a1b2c3`, `ended 14:31Z · approved · receipt preflight pf_a1b2c3` · Results `pf_a1b2c3` `3 of 8 active · TTL 10 min` before approval, `NOT_PUBLISHED` for `run_id` / `progress` / `evidence` / Context `run` / `@run` / inspector `execution` / Library runs · `@fold` `@fold · fixed window · no folds` · `one-touch · candidate binding · holdout untouched` `retrospective · w1 read by the probe · w2 untouched · holdout untouched` · `INSUFFICIENT_BINDING · runtime unresolved` on rev 3 · drawer `NOT_RESOLVED` for approved plans, `window of experiment #1 · snapshot id not on this plan`, `cutoff not in this plan · resolved at admission` · `WORKING → …`, `SUBMITTING → …` · card rows `probe` `window` `pins` `budget` (probe), `question` `shape` `parity` `baseline` `candidate` `review` `level` `authority` `digest` (pl_0001), `shape` `data` `runtime` `fee stress` `stop policy` `level` `authority` (rev 2) · `ai_native.experiment-plan.proposed.v1` `PROPOSED` (Expand) · `experiments.request_execution` `research.record_finding` `research.resolve_context` `experiments.read_status` in titles · `Analyse with code` (now `Analyze this`).

**Decisions touching this screen** (status from 03_BACKEND_DEPENDENCIES.md §3–§4):

Id | Decided | Status
---|---|---
VD-V50-04-5 | `recover` ids renumbered to C03 / C05 with a mapping note | drawn v5.0 P2
VD-V50-04-2 | header label `Review remaining work`; action-id naming | drawn v5.0 P2 (label); naming CODEX · **V1.1:** T
VD-V50-04-1 | counts for validation / review nodes | CODEX; hi-fi counts compute + reuse nodes (title) · **V1.1:** T
VD-V50-04-3 | VD-F04-5 closed by §6.5 / §8.3, VD-F04-2 by §13.5 | accepted (E records)
VD-V50-04-4 | reason codes beyond C05 are proposals | CODEX · **V1.1:** T (+Q)
VD-V50-X-1, X-2, X-3, X-4, X-5, X-7, X-8, X-10 | cross-screen rules | drawn v5.0 P2
VD-V50-X-9 | `Send to full verification` reason `needs a registered version` | X-9 not applicable · both screens work on a registered version
VD-V50-X-6 (closes VD-V33-X-1, VD-V40-X-1, VD-V41-X-1, VD-V42-X-1, VD-V40-03-3, VD-V40-04-9) | word budgets are measurements | accepted
OD-1 | agent acts in the user session; every gate a user click | OWNER_DECISION
VD-V31-X-1, VD-V32-X-1 | `Focus` placement; alpha switch opens another workspace | OWNER_DECISION
VD-V40-X-2 | `E0 … E5` labels on screens | OWNER_DECISION
VD-V43-X-1, VD-V43-X-2, VD-V43-X-3 | `ink-mute` token; tablet not drawn; span headings | OWNER_DECISION
E2-3 | `retry_after_seconds` without illustrative label | open
E2-6 | identity `dr_0002 · 1.1.0 · DRAFT` | drawn v5.0 P2 (`workspace draft` + `av_… · DRAFT`)
VD-C8 / VD-E4 | release-v1.1 links 404 locally | open
VD-E5, VD-V40-03-4, VD-V40-04-6 | chip tone differs for one label | addressed on 04 v5.0 P2 (X-3: one tone per label)
VD-F04-1 | `Review setup` targets S02; portal opens New Run pre-bound | open
VD-F04-3 | sma binding in New Run needs the register receipt | open
VD-F04-4 | Run Progress hands to Evidence Flow, loop wants 05 | open (owner)
VD-V31-04-2, VD-V31-C-2, VD-V33-04-5 | toolbar 39 px; Plots units; budgets unhovered | open (budget rows VD-V33-04-5 / 05-6 closed by VD-V50-X-6, measurement only; P4)
VD-V41-04-4, VD-V41-04-6, VD-V42-03-1, VD-V42-04-6, VD-V42-04-7, VD-C-7 | rev 3 re-asks; base stays `review`; cutoff at admission; `INSUFFICIENT_BINDING`; hidden snapshot; title-only reasons | superseded, drawn v5.0 P2
VD-C1 … VD-E8, VD-F03-3, VD-V33-X-2, VD-V33-X-4, VD-V35-X-1, VD-V40-04-4, VD-V42-04-2, VD-V42-04-4, VD-V43-X-5 | v2–v4.4 fixes | resolved (wording at 839d7da)
VD-C-4 … VD-LC, VD-V31-04-1 / 3, VD-V31-C-1 / 3, VD-V32-04-1 … 6, VD-V33-01-1 / 01-7 / 03-14 / 04-1 … 04-13 / X-3, VD-V40-04-1 / 2 / 3 / 5 / 7 / 8, VD-V41-04-1 / 2 / 3 / 5 / 7 / 8, VD-V42-04-1 / 3 / 5, VD-V42-05-7, VD-V43-X-4, VD-V44-04-1 / 2, VD-V44-X-2 / 3 | v3–v4.4 visual decisions | accepted (wording at 839d7da)
