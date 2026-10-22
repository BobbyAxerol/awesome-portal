# SPEC 06 · Next Version — current definition (v5.0)

| Item | Value |
|---|---|
| Status | SPECIFIED (guide v1.1) · MOCKED (hi-fi v5.0 P2, 2026-10-16; v4.5 html sha256 `2d9069ab8f6a9c39` at 839d7da) · IMPLEMENTED: none · QUALIFIED: none |
| Baseline | guide v1.1 `AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` sha256 `be754e69b7a53935` §6.7; guide V1 (B02) §9.1, §9.2, §20.1, §20.3, App B; v4.5 pack commit `839d7da` |
| Owners | Bobby (owner), codex (backend authority), Claude Fable (frontend / UIUX), opencode (contract bridge) · **V1.1, supersedes the P4 list:** Bobby: owner, provider bridge, QuantBT; thanhvuong: AI Native FE and domain BE; V11 §2.1 |
| Contract refs | guide §6.7, §4.1–4.2, §5, §7.1–7.3, §11.2 families `sessions` · `drafts` · `proposals` · `authoring` · `previews` · `profiles` · `observations` · `assessments` · `decisions` · `capsules` · `navigation`, §11.4, §13.6, §14.1, §14.3, §14.5, §17.3–17.8, §27 fixtures C01 (`SourceRef`), C07 (decision proposal); AN-BE-01, AN-BE-02, AN-BE-05, AN-BE-07, AN-BE-09, AN-BE-10, two `AN-BE-NEW (codex to number)` (resource governor, exposure ledger) (`03_BACKEND_DEPENDENCIES.md` §1) · **V1.1:** owners per OWNERSHIP_AND_GAPS §3 |
| Route / target key | `/research/quantbt/ai-native/next` · `ai_native_next` (mounting proposal, `04_PORTAL_WIRING.md` §2 and §8; not deployed). Breadcrumb `Research / QuantBT Backtest / AI Native Loop / Next Version` |
| Loops | L6 Iterate (primary), L3 Author (child source), L5 Review (reads the evidence it decides on), L7 Recover (reload from receipts) (guide §3.1) |

## 1. User goal and non-goals

**Goal (guide §6.7).** Turn what was learned into a recorded decision and the next source, without restarting at 01. Two independent strands:

- **Decision strand.** Draft observation and assessment → decision proposal (`CONTINUE`, `PAUSE`, `DEPRIORITIZE`, `REVISE`, `ACCEPT_FOR_NEXT_TEST`) → user accepts against the expected profile revision → decision appended, profile projection updated (§17.3–17.5).
- **Source strand.** Exact parent revision → child workspace draft → diff, invariants → optional preview / check → Register DRAFT → Prepare next experiment in 04.

Fixture: parent `av_sma_regime_example_1_1_0` (registry `DRAFT`, sealed probe run `run_p17_probe_7f2a`); child draft `dr_0004` re-declares `vol_len` `24–80 → 12–48`, semver `1.1.0 → 1.2.0`. Re-declaring `parameter_space` needs a new semver; a pin change does not (§14.3).

**Non-goals.**
- Not a forced step after 05: a never-run source is a valid entry (§3.1, UXB-T006).
- No evidence gate on Register DRAFT (RV45-04, I12).
- No activation, publish or broker action (I06, §7.1).
- A decision changes direction only: accepting never upgrades an assessment; `DEPRIORITIZE` never means rejected (I14, UXB-T070).
- The child inherits no parent run, evidence or claim (VS-D).
- No new QuantBT run starts here (C07 `start_new_runs` false); experiments are prepared in 04.
- Registry `supersedes` is not the research parent `derived_from_source` (§4.2).
- A refs-only capsule is not harmless: export checks ACL, egress, redaction (§17.8).

## 2. Entry points and minimum context per action

| Entry | Comes from | Minimum context (ContextManifest, guide §4.3) | When missing |
|---|---|---|---|
| Step strip `06 Next`; 05 Propose next experiment / Review decision (§6.6) | 05 Read Results | session / branch; parent exact revision; optional evidence ref selected in 05 | evidence `UNBOUND`, said in the decision part; source strand usable |
| 00 card / Journey card `ai-native-next` (`04_PORTAL_WIRING.md` §8.5) | Loop Map, Journey Map | actor and workspace | inline source picker plus chat; no forced Run Library (§8.3) |
| Alpha version / Attempt Lineage, entry action Review this branch (§14.5) | existing Research screens | explicit source / attempt refs, research relation scope | picker; never resolved to "latest" |
| Alpha Source, entry action Suggest a controlled change (§14.5) | existing Import / source view | registered source ref and span, invariants, read-only parent | picker for the parent revision |
| New idea in chat, Branch from another focus | any focus | session / branch + parent source; no run (§6.7) | source picker |
| Derive from this evidence (§6.7) | 05, Evidence Hub | `EvidenceRef` run + lane + revision + scope | only this action disabled, with its reason |
| Resume / deep link (`return_context_ref`, `view_context_id`) | browser | resolver re-checks ACL and current source (§20) | choose a valid context; return path kept |

Per-action minimum binding (§11.4) is in section 5. The html draws the 05 entry and, since v5.0 P2, the source-only cold entry (fixture view `source`); picker-only cold entry and deep link stay `mock: ABSENT` (VD-F06-3).

## 3. Current behavior: primary and alternate paths

### 3.1 Primary path A — source strand (guide §6.7 Luồng source)

1. **Resolve the exact parent.** Lineage dock with three nodes, parent read-only, edits routed to `dr_0004` [fixture view `lineage`]. MATCHES; the child node names its relation (section 6).
2. **Create the child draft.** User request, agent answer and `Source change` card `Re-declare vol_len grid` plus the ledger line (strings in 8.4). MATCHES.
3. **Diff and invariants.** `Open diff` or dock `Diff`: summary, four changed rows (lines 5 and 14), unchanged line [fixture view `diff`]. MATCHES. A diff not yet computed reads `NOT_COMPUTED` (ABSENT).
4. **Optional preview / validation.** Parent solid vs child dashed in panes 2 and 3 under `Preview — not a QuantBT result`; Activity `preview ready`. Preview MATCHES; Check is ABSENT on 06.
5. **Register DRAFT when ready.** Header `Register 1.2.0` is enabled in every pre-register view; header and card open one confirmation dialog `Register 1.2.0` with the parent, the relation, `evidence · not required`, the id rule and the diff, then `Register DRAFT`. MATCHES (v5.0 P2: drawn, VD-V50-06-1).
6. **Post-register** [fixture view `registered`, reached by `Register DRAFT`]. `av_sma_regime_example_1_2_0 · DRAFT` from the receipt, parent unchanged, run `UNBOUND`, bytes read-only, `Create next draft`, `Prepare next experiment` straight to 04 (UXB-T007). MATCHES (v5.0 P2, VD-V50-06-5).

### 3.2 Primary path B — decision strand (guide §6.7 Luồng decision)

1. **Draft observation and assessment.** Separate objects (RV45-03). [fixture view `agent`] `Decision proposal` `dc_0002` shows them as separate rows: `observation` (`fd_0003`, `PENDING_RUN_EVIDENCE`), `assessment` (`hy_0003 · PENDING · review PROPOSED`, no supporting or contradicting refs), `rivals` (`PENDING · none rejected`), `effects` (C07 `proposed_effects`). No supports relation and no rival rejection while evidence is pending (§17.4 guard, UXB-T069). MATCHES (v5.0 P2, VD-V50-06-3).
2. **Decision proposal.** `kind` row: `dc_0002` `ACCEPT_FOR_NEXT_TEST`, `dc_0003` `REVISE` (VD-V50-06-2); rationale in the agent message, refs in the rows. MATCHES.
3. **User accepts with the expected profile revision.** `Accept decision` and `Reject` on `dc_0002` (`agent`, revision 9) and `dc_0003` (`recover`, revision 10), no-op. MATCHES; CAS conflict ABSENT.
4. **Append and update the profile projection.** `agent` says nothing is appended before the accept and Context `profile` shows the head; `recover` shows `revision 10 · dc_0002 appended`. The accepted state itself (actor receipt, revision +1) is not drawn: ABSENT.
5. **Supersession stays traceable.** `dc_0003` row `supersedes`. MATCHES (VD-V44-06-1). This is decision supersession, distinct from registry `supersedes` and from the research parent.

### 3.3 Alternate paths

| Path | Required (guide) | Hi-fi v5.0 P2 |
|---|---|---|
| A1 Source-only entry, no run (export, branch, stop, reject: section 5) | child draft with provenance, decision part says no evidence (§6.7, UXB-T006) | fixture view `source`: run `UNBOUND`, card `Decision` `no evidence yet`, `Deprioritize with a reason`, `Stop research here`; the parent's sealed run stays in lineage as `not selected` |
| A2 Deprioritize while evidence is pending | `DEPRIORITIZE`, assessment `PENDING`, no refs, `mark_hypothesis_rejected` false (C07) | `agent` carries the C07 shape with kind `ACCEPT_FOR_NEXT_TEST` (VD-V50-06-2); `DEPRIORITIZE` is offered note-based in `source`; an accepted `DEPRIORITIZE` record is ABSENT |
| A3 Reload, reconnect | snapshot + event cursor, nothing re-submitted (§20) | Activity `connection interrupted` (`lineage` / `diff` / `registered`), `restored from receipts and events · 0.1 s` (`recover`) |

## 4. State transitions and shared projection selectors

### 4.1 State axes on this screen (guide §5.1, §17.4)

| Axis | Values used here | Hi-fi v5.0 P2 |
|---|---|---|
| Task | `IDLE`, `RUNNING`, `WAITING_APPROVAL`, `STOPPED` | header chip = last Activity row: `preview ready` (`lineage` `diff` `source`), `capsule exported` (`agent` `recover`), `registered`; nothing on 06 awaits an approval |
| Proposal (source change) | `PROPOSED` → `ACCEPTED` / `REJECTED` / `STALE` / `SUPERSEDED` | ledger `1 proposed`; `1 applied` in `registered` |
| Draft validation (child) | `NOT_CHECKED`, `CHECKING`, `PASS`, `FAIL`, `STALE` | not shown (ABSENT) |
| Registration (Import native) | not registered → registry `DRAFT` + `alpha_version_id` | node `unregistered`; `registered`: `DRAFT` `av_sma_regime_example_1_2_0` |
| Evidence readiness | parent `PENDING` (native `PENDING_RUN_EVIDENCE`) / `AVAILABLE`; child `UNBOUND` | layer `run · NOT_APPLICABLE`; Context `run` `UNBOUND` in `source` / `registered` (VD-V50-06-4 keeps both) |
| Assessment | `PENDING` / `INCONCLUSIVE` / `SUPPORTED_IN_SCOPE` / `CONTRADICTED_IN_SCOPE`; `review_status` `PROPOSED` separate | `PENDING` (`agent`); `INCONCLUSIVE`, rival 1 `INCONCLUSIVE` (`recover`; P3 amendment, row corrected P4). MATCHES |
| Decision | proposal axis `PROPOSED` / `ACCEPTED` / `REJECTED` / `STALE` / `SUPERSEDED` + `decision_kind` | `PROPOSED` + `ACCEPT_FOR_NEXT_TEST` / `REVISE`. MATCHES |
| Approval effective | `NONE`: 06 dispatches nothing | `@experiment` shows plan approval history only |

**Transitions.**

| Event | Changes | Never changes |
|---|---|---|
| Accept decision | decision `ACCEPTED`, profile revision +1, a declared earlier decision `SUPERSEDED` | assessment status, source bytes, runs |
| Register DRAFT | child gets `alpha_version_id` (registry `DRAFT`); bytes read-only; Create next draft, Prepare next experiment enabled | parent and its run; child evidence `UNBOUND` |
| Edit child source | child validation / preview `STALE`; proposals on the old base `STALE` | parent run and evidence |
| Change preview pins only (`vol_len 16` example pin) | preview stale | semver, source digest (§14.3) |
| Evidence lane / revision changes | assessments on the old lane `STALE` or pinned explicitly | original finding refs |

### 4.2 Selected scope and shared selectors (RV45-01)

One snapshot per `session_id` + `view_context_id` (§5.2) holds: branch; parent `SourceRef` `REGISTERED_ALPHA_VERSION` (`av_sma_regime_example_1_1_0`); child `SourceRef` `WORKSPACE_REVISION` (`dr_0004` + revision + full digest); evidence ref (`run_p17_probe_7f2a` + lane + revision + scope); hypothesis `hy_0003`; decision in focus; profile revision; `available_actions[]` with typed `disabled_reason`.

Header activity chip, header CTA, identity line, lineage dock, chat cards, Activity, Context, Details drawer and the Layers QuantBT row read that snapshot. **Mock: MATCHES (v5.0 P2):** the chip is one function of the last Activity row (tone by axis: Task grey / teal, Review green, Registration green); header and cards call one `Register 1.2.0` handler with one title.

### 4.3 State in words (guide §5.5)

Passing examples in the html: “1.1.0 is read-only, so the change lives in child draft dr_0004. Register it as 1.2.0 DRAFT?”; `task reconnected · nothing re-submitted`; `assessment · PENDING · review PROPOSED · evidence pending`. The v4.5 failures `status · TESTED` and `already tested` are removed (v5.0 P2).

## 5. Actions: effect, prerequisites, approval, receipt, retry

| On-screen label | action_id (§7.2) | effect_class (§7.1) | Prerequisites (§11.4) | Approval | Receipt | retry_class (§27.9) | Disabled reason · mock |
|---|---|---|---|---|---|---|---|
| `Register 1.2.0` (header, `Source change` card, `dc_0002` card) | `alpha.register_draft` → `POST /authoring/registrations` → `[BASELINE]` Import parse / gates / register | REGISTER_DRAFT | exact child revision + digest, Import prerequisites, registry permission; **not** evidence | `Register DRAFT` in the confirmation is the registration consent (§13.1) | canonical Import receipt + `alpha_version_id` | `IDEMPOTENT_COMMAND_RETRY` | enabled in every pre-register view; one handler, one title, no version id before the receipt; card copy disabled `registered · av_sma_regime_example_1_2_0` in `registered`. MATCHES (VD-V50-06-1) |
| `Open diff` / `Diff open`, dock `Lineage` / `Diff`, diff in the confirmation | view only (Review diff) | none | two source revisions | none | none (§8.2) | `READ_RETRY` | absent diff `NOT_COMPUTED` is not drawn (ABSENT, 0 hits in the html; §3.1 step 3) |
| `Accept decision` (`agent`, `recover`) · `Reject` | `decisions.accept` · reject proposal | ACCEPT_DECISION | expected profile revision | the click | decision + profile revision | `IDEMPOTENT_COMMAND_RETRY`; CAS conflict `USER_INPUT_REQUIRED` | MATCHES; conflict state ABSENT |
| `Create next draft` (`registered`) · `Stop research here`, `Deprioritize with a reason` (`source`) | `POST /drafts` (parent = registered version) · `POST /decisions` kind `PAUSE` / `DEPRIORITIZE` | APPLY_WORKSPACE · ACCEPT_DECISION | per §11.4; reason required | none / the accept | checkpoint · decision | `IDEMPOTENT_COMMAND_RETRY` | enabled, no-op. MATCHES |
| Check candidate · Edit source proposal | `authoring.validate` · proposal edit | PREVIEW_CANDIDATE · PROPOSE_CHANGE | per §11.4 | none | gate refs · revision | `IDEMPOTENT_COMMAND_RETRY` | ABSENT |
| Create child: Actions `Keep this, try another direction`, Activity `Branch` | `POST /drafts` (parent ref); `POST /tasks/{tid}/control` branch | APPLY_WORKSPACE / task control | parent exact revision | none | draft checkpoint / branch receipt | `IDEMPOTENT_COMMAND_RETRY` | enabled. MATCHES |
| `Prepare next experiment` (header and card, `registered`) | `experiments.prepare` via `navigation.resolve` to 04 | PREPARE_EXPERIMENT | intent + source refs; registration listed as a dependency when the child is unregistered (§12.1) | in 04 | draft plan, zero runs | `READ_RETRY` | enabled, opens 04. MATCHES |
| `Export capsule` | `capsules.prepare_export` | EXPORT | selected refs; ACL, egress, redaction policy | separate when policy requires (§7.1) | manifest + redaction + egress receipt | `REAUTHORIZE_REQUIRED` | enabled; titles name ACL, egress, redaction; Activity and message name the actor. DIVERGES only by no egress receipt id |
| `Analyze this` | `analysis.execute` | ANALYZE_BOUNDED | code, env, budget (+ data) | quota | analysis revision + usage | `USER_INPUT_REQUIRED` on rescope | MATCHES (guide §7.2 label) |
| `Save lesson` | `POST /observations` / `POST /decisions` | PROPOSE_CHANGE | typed value, refs, scope | none | candidate record | `IDEMPOTENT_COMMAND_RETRY` | title names `POST /observations`. MATCHES |
| `Test this claim`, `Send to full verification` · `Find counterexamples`, `Quick QuantBT probe`, `Run this batch` | `experiments.prepare` · `market.find_episodes` | PREPARE_EXPERIMENT / ANALYZE_BOUNDED | per tool | per tool | per tool | per tool | disabled `experiments are prepared in 04 Verify` / `needs a registered version`, enabled in `registered`; other reasons in 8.4; reasons visible in the row. MATCHES |
| `Stop agent` · `Pause` · `Steer` · `Resume` · `Branch` | `POST /tasks/{tid}/control` (§7.3) | task control | task scope | none | applied control receipt | `IDEMPOTENT_COMMAND_RETRY` | titles in 8.4; disabled ones also as a text line; `cancel run · NOT_AVAILABLE · Run Progress only`. MATCHES |
| `Switch provider` | provider change | NEW_PROVIDER | admitted provider policy | admin policy | — | `REAUTHORIZE_REQUIRED` | disabled, reason as text `admitted providers only · policy decided by admin`. MATCHES |
| Details `open ›`, picker `Open Alpha Import`, `Switch` | `navigation.resolve` | READ_AUTHORIZED | target key + identity refs | none | resolved target | `READ_RETRY` | `evidence pending · lane not published` (`agent`; the row value says `pending`). MATCHES |

Header and card buttons of one operation call the same mutation with the same preconditions; `enabled` is not a licence, the backend re-checks at commit (§5.3); idempotency stays a backend duty (§8.4). Disabled reasons are visible text (VD-V50-X-2), except the chart toolbar, drawing rail, range bar and TF menu, which keep `title` as decorative chrome of the chart shell. `Activate · ADMIN only` is removed (VD-V50-06-8): activation lives in the Alpha version screen.

## 6. Data fields: authority, schema, absence, freshness, units

| Field | Authority (§2.2) | Schema (§11.5 / §27) | Absence | Freshness | Unit / note |
|---|---|---|---|---|---|
| Identity line (header row 2) | workspace artifact service | child `SourceRef` `WORKSPACE_REVISION` (C01) | no draft → picker | draft revision + digest | mono. `workspace draft · child of 1.1.0`; after the receipt `av_sma_regime_example_1_2_0 · DRAFT` (§4.1). MATCHES (v5.0 P2) |
| Parent `1.1.0` `av_sma_regime_example_1_1_0` | Import / registry | `SourceRef` `REGISTERED_ALPHA_VERSION` (C01) | — | registry revision | read-only, `409 RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT` `[BASELINE]` |
| Lineage nodes, exercised / untried | `[BASELINE]` lineage endpoint; draft nodes from workspace history (AN-BE-09) | research relation `derived_from_source` ≠ registry `supersedes` (§4.2) | `never registered`, `unregistered`, `no run` | lineage `as_of` | child node reads `derived_from_source 1.1.0`, node title names it as research relation, not registry `supersedes`. MATCHES (v5.0 P2) |
| Semantic diff | workspace artifact service (AN-BE-09) | two `SourceRef`s | `NOT_COMPUTED` | source revisions | mono |
| `version_note` | existing contract field | `research.alpha-source.v1` metadata | `hypothesis required` | child revision | string |
| Preview series | bounded preview (AN-BE-01), plot binding (AN-BE-07) | `PreviewSpec` + receipt | `not computed` (warmup) | per revision | `Preview — not a QuantBT result` |
| Child run / evidence | QuantBT + Research evidence | `EvidenceRef` | snapshot `UNBOUND` (Context `run` in `source` / `registered`, inspector `execution`); layer `run · NOT_APPLICABLE` (VD-V50-06-4) | — | never 0 |
| Observation `fd_0003`, `fd_0004` | Research metadata | `Observation` (§17.4) | evidence `PENDING` | evidence revision | refs mono |
| Assessment `hy_0003` + rivals | review service + actor | `Assessment`: four-value enum, refs, `review_status` | `PENDING` | evidence revision | — |
| Decision `dc_0002`, `dc_0003` | actor with permission | `Decision` / C07: kind, rationale, `basis_refs`, `expected_profile_revision`, `proposed_effects` | `PROPOSED` | profile revision | — |
| Profile rows | Alpha Research Profile (AN-BE-10) | three versioned groups, owner per field (§17.3) | `NOT_RECORDED` | profile revision | owner `user` / `agent` |
| `exposure` | exposure ledger (`AN-BE-NEW`) | per evaluation unit (§17.6) | `EXPOSURE_REQUIRES_REVIEW` | ledger revision | per evaluation unit (`probe window · EXPOSURE_REQUIRES_REVIEW · …` / `w1 w2 read · holdout not read · …`), `@window` chip. MATCHES (v5.0 P2) |
| Capsule manifest | capsule service (AN-BE-10) | refs, digests, runtime, protocol, scope, decisions, limits (§17.8) | redaction count | manifest digest | mono |
| `compute`, `model` | resource governor (`AN-BE-NEW`) | usage receipt | — | — | `example · not measured` |

## 7. Backend calls and events

| Step | Call | Event / snapshot field consumed | AN-BE | Owner V1.1 |
|---|---|---|---|---|
| Open, resume | `[UPGRADE]` `GET /sessions/{sid}/snapshot`, `GET /sessions/{sid}/events` | selected scope, axes of section 4, `available_actions[]` | AN-BE-09 | T |
| Parent and lineage | `[BASELINE]` `GET /api/v1/research/alphas/{id}/lineage`; `GET /api/v1/research/alphas/{id}/compare` | versions, runs, exercised / untried | — | T (+Q) |
| Child draft, proposals, source read | `[UPGRADE]` `POST /drafts` (parent ref), `POST /drafts/{did}/revisions`, `POST /drafts/{did}/restore`, `POST /proposals/{pid}/apply` / `reject`; authorized source adapter | draft head, checkpoint, proposal state | AN-BE-09 | T (+Q) |
| Preview | `[UPGRADE]` `POST /previews` | preview receipt per revision | AN-BE-01, AN-BE-07 | T |
| Check | `[UPGRADE]` `POST /authoring/validations` | native gate refs | AN-BE-09 | T |
| Register DRAFT | `[UPGRADE]` `POST /authoring/registrations` → `[BASELINE]` `POST /api/v1/research/alphas/import/parse`, `/gates`, `/register` | canonical Import receipt, `alpha_version_id` | — (existing Import) | T (+Q) |
| Evidence read for the decision | `[BASELINE]` `GET /api/v1/quantbt/runs/{id}/evidence`, `/evidence/series` | lane, revision, typed absence | AN-BE-10 | T (+Q) |
| Profile | `[UPGRADE]` `GET /profiles/{alpha_id}` | profile revision, provenance, coverage | AN-BE-10 | T |
| Observation / assessment / decision, review | `[UPGRADE]` `POST /observations`, `POST /assessments`, `POST /decisions`, `POST /decisions/{id}/accept`, `POST /reviews` | validated candidates, accepted decision, projection; review never reruns | AN-BE-10 | T (+P) |
| Capsule | `[UPGRADE]` `POST /capsules/exports` | manifest, redaction, egress receipt | AN-BE-10 | T |
| Chat, controls | `[UPGRADE]` `POST /sessions/{sid}/messages`, `PATCH /sessions/{sid}/context`, `POST /tasks/{tid}/control` | turn receipt, context revision, control receipt | AN-BE-05, AN-BE-09 | T (+P) |
| Reload; usage, exposure | snapshot + event cursor; resource governor, exposure ledger | nothing re-submitted; `compute`, `model`, `exposure` | AN-BE-02, AN-BE-09, `AN-BE-NEW` ×2 | T (+Q) |
| Next experiment, handoffs | `[UPGRADE]` `POST /navigation/resolve`; 04 then calls `POST /experiments` | allowlisted target + `return_context_ref` | — | T |

All `[UPGRADE]` paths are proposals under `/api/v1/research/ai-native` (guide §11.1), not production endpoints.

## 8. Frontend presentation contract and creative freedom

### 8.1 Fixed semantics

- Identity: parent version, child draft and runs are distinct; `av_*` only after the Import receipt (§4.1).
- Lanes: evidence refs name run + lane + revision; historical and current-source are never merged (§14.1).
- Observation, assessment, decision are three objects; kind and enum in words, not colour (§17.4).
- Typed absence: `NOT_PUBLISHED`, `NOT_COMPUTED`, `UNBOUND`, `PENDING`, `NOT_RECORDED`, `NOT_RESOLVED`, `NOT_AVAILABLE` — never `0`, `-` or `N/A`.
- Chart layers keep `layer_id`, source ref, binding, units, author; target preview is never an order or fill (§18.1).
- One affordance per action (§5.3); disabled reasons inline and accessible (§8.4).
- Errors say what persisted, what did not and the next valid action (§8.4).

- v5.0 P3 (UXB-T015): header wraps below ~1440 (CTA, composer kept); chart toolbar scrolls below ~630 px.

### 8.2 Free for the designer (§18.2)

Pane split, chart-first or chat-first focus, legend form, lineage drawing (graph, list, timeline), diff presentation, where the decision objects sit (cards, side panel, drawer), how Details opens, palette within Fund Paper tokens. No word cap or layer cap from the v4.5 measurements is a runtime limit (§8.4, §18.2); message and card lists paginate or virtualize.

### 8.3 Fixture views (switcher `fixture:` `view` = `lineage | diff | agent | recover | registered | source`, default `lineage`)

The label `fixture:` carries `title` `fixture views of this screen · not product states` (VD-V50-00-3).

| Tweak | Illustrates (state axes) | Not a business state because |
|---|---|---|
| `lineage` | source change proposal `PROPOSED`; child evidence `UNBOUND`; task `IDLE` after `preview ready`; diff not opened | the diff tab is view state (§5.4: view changes stale nothing) |
| `diff` | same axes | view only |
| `agent` | decision `PROPOSED` kind `ACCEPT_FOR_NEXT_TEST`; parent evidence `PENDING` (native `PENDING_RUN_EVIDENCE`); assessment `PENDING`, review `PROPOSED`; capsule `cap_0001` | content of the agent column only; outside it the screen renders `lineage` |
| `recover` | decision `PROPOSED` kind `REVISE`, superseding `dc_0002` on accept; `hy_0003` `INCONCLUSIVE`, rival 1 `INCONCLUSIVE` (`fd_0004`, w2 pair confounded, still open; P3); parent evidence `AVAILABLE`; L7 reload from receipts; capsule with redaction | same base as `agent` |
| `registered` | registration `DRAFT` + `av_sma_regime_example_1_2_0` from the Import receipt; proposal applied; child evidence `UNBOUND`; task `IDLE` after `registered` | the receipt of one action; parent and its run unchanged |
| `source` | entry without a run: evidence `UNBOUND`; source change `PROPOSED`; no assessment; note-based decisions only | the same draft reached cold; only the entry context differs |

Local switches that are not tweaks: `agentTab`, `leftTab`, `pickerOpen`, `chipOpen` (incl. Actions `+`), `symbolOpen`, `tfOpen`, `libOpen` / `libNav` / `libPill` / `libDetail`, `expanded`, `detailsOpen`, `registerOpen`, `dockTab` (outside `lineage` / `diff`), `draft` (shared composer text), hovered bar. One overlay at a time; `Esc` closes the Details drawer first, then the rest.

### 8.4 Copy inventory — VERBATIM (v5.0 P2 html, html-unescaped)

Status per group: MATCHES unless a DIVERGES note is given. `/` separates per-view variants.

**Header.** `Loop Map` · `Next version` · steps `01 Start` `02 Write` `03 Refine` `04 Verify` `05 Read` `06 Next` (titles `Start research` … `Next version`) · chip = last Activity row `preview ready` / `capsule exported` / `registered` · `Register 1.2.0` (title `alpha.register_draft · opens the confirmation with the diff · gates and permission re-checked · no evidence needed`) / `Prepare next experiment` in `registered` (title `experiments.prepare via navigation.resolve · 04 Verify opens with av_sma_regime_example_1_2_0 bound · no re-pin`); the inline reason slot renders only while disabled (never in these fixtures) · `fixture:` `lineage` `diff` `agent` `recover` `registered` `source` · identity button `sma-regime-example · dr_0004 · 1.2.0` / `sma-regime-example · av_sma_regime_example_1_2_0 · DRAFT` (title `switch alpha · opens the workspace picker · this conversation stays with this workspace`) · rest `· workspace draft · child of 1.1.0 · crypto-binance-1m · BTCUSDT 1h · pins fast 12 · slow 48 · gate 0.006 · notional 1000 · vol_len 16 · example pins · not tuned` / `· 1.2.0 · registered from dr_0004 · bytes read-only · crypto-binance-1m · BTCUSDT 1h · no run yet` · chip `route signal_notional · 1h · admitted` (title `capability view lives in 00 Loop Map`).

**Layers / Tools / inspector.** Unchanged in P2 (v4.5 inventory) except: `QuantBT` `dr_0004 · no run` / `1.2.0 · no run` `run · NOT_APPLICABLE` · `Alpha` `sma-regime-example · dr_0004 · 1.2.0` `workspace draft · child of 1.1.0` / `sma-regime-example · 1.2.0 · av_sma_regime_example_1_2_0` `DRAFT · registered · read-only` (title `alpha · ` + row + state) · inspector `execution` `UNBOUND` (`nothing bound · dr_0004 has no run`); `trace` stays `NOT_PUBLISHED`.

**Chart.** Unchanged in P2: toolbar, Symbol popover, TF menu, drawing rail, legend, series titles and range bar are verbatim as in the v4.5 inventory (commit `839d7da`, this section, group Chart). Their disabled controls keep `title` (chrome exception, section 5). MATCHES.

**Dock.** `Lineage` `Diff` `READ-ONLY` `edits go to dr_0004` (`1.1.0 read-only · edits go to dr_0004`) / `registered bytes · edits need a next draft` (`av_sma_regime_example_1_2_0 read-only · Create next draft opens a new workspace draft`) · nodes `1.0.0` `never registered` `dr_0001` `sha256:03bd222551a803c5` `origin draft` (`workspace draft history · never registered`) · `1.1.0` `DRAFT` `av_sma_regime_example_1_1_0` `sha256:7c41e9a0…` `run_p17_probe_7f2a sealed · untried 4h · 1d` / `run_p17_probe_7f2a sealed · not selected` (`source`) (`registered DRAFT · read-only`) · `1.2.0 draft` `unregistered` `dr_0004` `sha256:b58a1433291e6424` `derived_from_source 1.1.0 · vol_len 12–48 · no run` / `registered`: `1.2.0` `DRAFT` `av_sma_regime_example_1_2_0` `derived_from_source 1.1.0 · no run` (`research relation derived_from_source · separate from registry supersedes`) · diff `vol_len grid 24–80 → 12–48 · bump minor` · `unchanged · fast · slow · gate · notional · warmup 96 · logic`.

**Agent column, all views.** Tabs `Conversation` `Activity` `Context` · composer chips `@chart` `@source` `@indicator` `@selected-range` `@run` `@window`, titles `@chart → BTCUSDT 1h · fixture bars · 1.1.0 vs dr_0004 preview` · `@source → dr_0004 · 1.2.0 · sha256:b58a1433291e6424` / `@source → av_sma_regime_example_1_2_0 · 1.2.0 · DRAFT · sha256:b58a1433291e6424` · `@indicator → Indicators.mean_abs_return(close[:-1], vol_len) · vol_len 24 · 16` · `@selected-range · no selection` · `@run → run_p17_probe_7f2a · sealed · parent 1.1.0` / `@run · UNBOUND · no run selected` (`source`, `registered`) · `@window → probe · 2024-02-01 → 2024-03-31` (`agent`) / `@window → w1 · 2024-07-01 → 2024-09-30` (`recover`) / `@window · no window selected` · popovers unchanged, plus `av_sma_regime_example_1_2_0 · 1.2.0 · DRAFT · read-only` (`@source`, `registered`) · `probe · 2024-02-01 → 2024-03-31 · run_p17_probe_7f2a` / `w1 · 2024-07-01 → 2024-09-30 · read` `w2 · read · span in pl_0002 rev 3` + `holdout · not read · never in context` · composer unchanged, textarea `aria-label` `Message`. Context `brief` `not pinned` · `source` `dr_0004 · 1.2.0 · sha256:b58a1433291e6424` / `av_sma_regime_example_1_2_0 · 1.2.0 · DRAFT · sha256:b58a1433291e6424` · `run` `run_p17_probe_7f2a · sealed · parent 1.1.0` / `UNBOUND` (`no run selected · the parent run is not inherited` / `no run of 1.2.0 yet · the parent run is not inherited`) · other rows unchanged · `Switch provider` + text `admitted providers only · policy decided by admin`.

**Agent column, `lineage` / `diff` (and the first two messages of `registered`).** `you` `15:10Z` “Let the volatility gate use a shorter window than the trend. Keep notional and the SMA logic.” · `agent · build` `15:11Z` “1.1.0 is read-only, so the change lives in child draft dr_0004. Register it as 1.2.0 DRAFT?” · `Source change` `Re-declare vol_len grid` · `change` `re-declare vol_len` · `grid` `24–80 → 12–48` · `version` `1.1.0 → 1.2.0` · `version_note · "vol gate 24 to 16 for faster regime detection" · hypothesis required` · `Open diff` / `Diff open` (`diff of dr_0004 against 1.1.0`) · `Register 1.2.0` (`alpha.register_draft · opens the confirmation with the diff · no evidence needed`) · `changes · 1 proposed · checkpoint · dr_0004 · undo available` · `Next: register 1.2.0 → 04 Verify`. Activity `Stop agent` (`agent idle`) `Resume` (`re-attach · nothing re-submitted`) text `Stop agent · agent idle` · `15:10Z` `connection interrupted` `provider unreachable 15:10Z · task reconnected · nothing re-submitted` · `fetching context` `lineage · run_p17_probe_7f2a · untried 4h · 1d` · `15:11Z` `composing proposal` `child draft dr_0004` · `preview ready` `dr_0004 dashed vs 1.1.0 solid · panes 2 and 3 · not a QuantBT result`.

**Agent column, `registered`.** Card `Register 1.2.0` disabled with text `registered · av_sma_regime_example_1_2_0` · `agent` `15:12Z` “Registered 1.2.0 from the Import receipt. 1.1.0 and its run are unchanged; 1.2.0 has no run yet. The next step is the experiment in 04.” · `Registration` `av_sma_regime_example_1_2_0` `DRAFT` · `version` `1.2.0 · registry DRAFT` · `from` `dr_0004 · sha256:b58a1433291e6424` · `receipt` `canonical Import receipt · parse · gates · register` · `parent` `1.1.0 · unchanged · its run stays with 1.1.0` · `relation` `derived_from_source 1.1.0` · `run` `UNBOUND · no run of 1.2.0 yet` · `bytes` `read-only · edits need a next draft` · `lifecycle` `DRAFT · no activation or publish here` · `Prepare next experiment` (header title) · `Create next draft` (`POST /drafts · parent av_sma_regime_example_1_2_0 · opens a new workspace draft`) · `changes · 1 applied · dr_0004 registered as 1.2.0 · bytes read-only` · `Next: prepare the experiment → 04 Verify`. Activity as `lineage` + `15:12Z` `registered` `av_sma_regime_example_1_2_0 · DRAFT · canonical Import receipt`.

**Agent column, `source`.** `you` `15:10Z` “Suggest a controlled change: let the volatility gate use a shorter window than the trend. There is no run for this yet.” · `agent · build` `15:11Z` “Child draft dr_0004 starts from the exact revision of 1.1.0, which stays read-only. No run is in this context, so I claim nothing about results.” + the `Source change` card · `Decision` `no evidence yet` `UNBOUND` · `evidence` `UNBOUND · no run selected · dr_0004 has no run` (`the parent run run_p17_probe_7f2a is not inherited`) · `assessment` `none · nothing to assess yet` · `allowed` `DEPRIORITIZE · PAUSE · note-based, with a reason` · `not allowed` `SUPPORTED_IN_SCOPE · CONTRADICTED_IN_SCOPE · they need evidence refs` · `Deprioritize with a reason` (`POST /decisions · kind DEPRIORITIZE · reason required · nothing rejected`) · `Stop research here` (`POST /decisions · kind PAUSE · reason required · the draft stays`) · `Next: register 1.2.0 when ready → 04 Verify`. Activity `15:10Z` `fetching context` `parent 1.1.0 · exact revision · no run selected` · `15:11Z` `composing proposal` `child draft dr_0004 from 1.1.0` · `preview ready`.

**Agent column, `agent`.** “Summarise what we know about this alpha and what you propose.” (chip `@run`) · `agent` `15:11Z` “Evidence for hy_0003 is still pending, so I record no support and reject no rival. I propose to carry 1.2.0 into the next test. Registering it needs no evidence; I would wait for the published probe before comparing.” · `Decision proposal` `dc_0002` `PROPOSED` · `kind` `ACCEPT_FOR_NEXT_TEST` · `proposal` `carry 1.2.0 into the next test · keep 1.1.0 as baseline` · `observation` `fd_0003 · run_p17_probe_7f2a · PENDING_RUN_EVIDENCE` · `assessment` `hy_0003 · PENDING · review PROPOSED · supporting none · contradicting none` · `rivals` `rival 1 · rival 2 · PENDING · none rejected` · `effects` `rejects nothing · source unchanged · no new run` (`proposed effects · mark_hypothesis_rejected false · mutate_alpha_source false · start_new_runs false`) · `invariant` `one-touch holdout · user-approved · unchanged` · `profile` `expected revision 9` · `level` `escalation` `authority` rows unchanged · `Accept decision` (`decisions.accept · against profile revision 9 · records you as actor · hy_0003 stays PENDING`) `Reject` (`rejects this proposal only · nothing about hy_0003 is recorded`) `Register 1.2.0` `Export capsule` (`capsules.prepare_export · cap_0001 · refs only · ACL, egress and redaction checked`) · `15:13Z` “Nothing is appended yet: dc_0002 waits for you at profile revision 9. The core idea and the holdout invariant are yours; the gate hypothesis is mine and stays labelled as such.” · `15:14Z` chip `cap_0001` “Capsule cap_0001 exported · refs to run, finding and plan · nothing copied · ACL and egress checked with you as actor.” · `Next: review dc_0002 · register 1.2.0 → 04 Verify`. Activity controls (also `recover`) unchanged + text `Pause · no running experiment · Steer · no open plan` · `cancel run · NOT_AVAILABLE · Run Progress only` · `fetching context` `retrieval · profile + 2 findings · 0.3 s` (`example · not measured`) · `review ready` `dc_0002 · decision proposal · ACCEPT_FOR_NEXT_TEST` · `capsule exported` `cap_0001 · refs only · ACL and egress checked · actor you`. Context adds `core idea` `volatility-gated momentum · user` · `invariants` `one-touch holdout · no lookahead · user-approved` · `decisions` `dc_0002 · ACCEPT_FOR_NEXT_TEST · PROPOSED · nothing rejected` · `profile` `revision 9 · dc_0002 not appended` · `level` `compute` `model` unchanged · `exposure` `probe window · EXPOSURE_REQUIRES_REVIEW · holdout not read · per evaluation unit` (`exposure ledger · per evaluation unit · the probe ran, its evidence is not published, so its read scope needs review`). Chips `@hypothesis` (`@hypothesis → hy_0003 · tested_by run_p17_probe_7f2a`) `@experiment` (`@experiment → pl_0001 · rev 1`) · popovers `hy_0003 · gate reacts too slowly` `rivals · 2 · PENDING · none rejected` `assessment · PENDING · review PROPOSED · evidence pending` `tested_by · run_p17_probe_7f2a` · `@experiment` popover unchanged.

**Agent column, `recover`.** “Update the profile and export what we have.” (chips `@run` `@experiment`) · `Decision proposal` `dc_0003` `PROPOSED` · `kind` `REVISE` · `proposal` `keep 1.1.0 as baseline · candidate A as the 1.2.0 draft dr_0004 · not registered` · `assessment` `hy_0003 · INCONCLUSIVE · review PROPOSED` · `rival 1` `INCONCLUSIVE · fd_0004 · w2 pair confounded · still open` · `supersedes` `dc_0002 · on accept · reason: fd_0004 inconclusive · rival 1 still open` · `protect` `basis` `grant` unchanged · `profile` `expected revision 10` · `level` `authority` unchanged · `Accept decision` (`decisions.accept · against profile revision 10 · records dc_0003 with you as actor · dc_0002 stays in history as superseded · assessments unchanged`) `Reject` (`rejects this proposal only · dc_0002 stays as it is`) `Export capsule` (`capsules.prepare_export · cap_0002 · manifest of refs · private refs redacted by export policy · egress receipt with you as actor`) · `15:13Z` chip `@hypothesis` “The profile lists one strength to protect. It is yours, with the run as its source; my gate hypothesis stays labelled as mine.” · `15:14Z` chip `cap_0002` (`capsule · refs only · export policy applied`) “Capsule cap_0002 exported as a manifest: refs to question, hypothesis, plan revisions, approvals, runs, finding and this decision. Raw bars and source bytes were not copied; two private refs were redacted. The egress receipt names you as actor.” · `Next: accept dc_0003 · register 1.2.0 → 04 Verify`. Activity `restored from receipts and events · 0.1 s` · `review ready` `dc_0003 · decision proposal · REVISE` · `capsule exported` `cap_0002 · 2 refs redacted · egress receipt · actor you`. Context `strengths` `early trend entries · protect · user` · `decisions` `dc_0003 · REVISE · PROPOSED · supersedes dc_0002 on accept` · `profile` `revision 10 · dc_0002 appended` · `exposure` `w1 w2 read · holdout not read · per evaluation unit` (`exposure ledger · per evaluation unit · carried on branch`). Popovers `rivals · 2 · rival 1 INCONCLUSIVE · fd_0004 · w2 pair confounded` `assessment · INCONCLUSIVE · review PROPOSED` · `@experiment` popover and title unchanged.

**Actions popover.** `Actions` · `shortcuts · the agent also understands plain requests` · `Test this claim` `Analyze this` `Quick QuantBT probe` `Find counterexamples` `Compare with baseline` `Keep this, try another direction` `Run this batch` `Send to full verification` `Save lesson`; disabled rows show their reason as a second text: `experiments are prepared in 04 Verify` (`registered`: `experiments.prepare · opens 04 Verify with 1.2.0 bound`, enabled) · `no new question` · `run first · no published results to search against` / `decision step · counterexamples belong to 05 Read Results, on fd_0004` (`recover`) · `no open plan` · `needs a registered version` (`registered`: `experiments.prepare · opens 04 Verify with av_sma_regime_example_1_2_0 bound · protocol reviewed by you`, enabled); enabled titles `bounded scratchpad on fixture bars · artifact and receipt · analysis.execute` `checks comparability first · 1.2.0 against the 1.1.0 baseline` `pins the invariants · opens an unexecuted branch · run bytes untouched` `records an observation or decision with its refs · no judgement · POST /observations`.

**Overlays.** Picker `sma-regime-example · dr_0004 · 1.2.0 · workspace draft · child of 1.1.0` / `sma-regime-example · 1.2.0 · av_sma_regime_example_1_2_0 · DRAFT · read-only` `this workspace`; other picker rows unchanged. **Registration confirmation** (dialog `Register 1.2.0`) `review the diff, then register` `Esc` `source` `dr_0004 · 1.2.0 · workspace draft · sha256:b58a1433291e6424` · `parent` `1.1.0 · av_sma_regime_example_1_1_0 · stays read-only` · `relation` `derived_from_source 1.1.0 · research parent` · `evidence` `not required · dr_0004 has no run` · `result` `registry DRAFT · the id comes from the Import receipt` · `diff · dr_0004 against 1.1.0` + the dock diff rows · `parse → Import gates → register · a failed gate registers nothing and names its reason · no evidence is needed` · `Cancel` `Register DRAFT` (`alpha.register_draft · this click is the registration consent`). Library dialog unchanged in P2 (v4.5 inventory, group Overlays). MATCHES. Expand `Conversation · expanded` `Back to layout` (`back to the chart and agent column · draft text kept`) `Esc` `×` (`close`) + the column composer (chips, textarea with the same draft, `+`, `Ask` `Build`, `Build does not run QuantBT by itself`, `Stop` `Send`) · `agent` long text “The holdout invariant and the core idea are yours: you approved them, and they change only with your approval. The gate hypothesis hy_0003 is mine; its assessment stays PENDING until published evidence supports or contradicts it, and no rival is rejected while evidence is pending. Accepting dc_0002 changes direction only.” · table `field` `value` `owner` · `core idea` `volatility-gated momentum` `user` · `invariant` `one-touch holdout · no lookahead` · `hypothesis` `hy_0003` `agent` · `assessment` `hy_0003 · PENDING` `agent · review PROPOSED` · `decision` `dc_0002 · ACCEPT_FOR_NEXT_TEST` `agent · proposed` · `capsule` `cap_0001` `refs` · `recover` long text and capsule table unchanged in P2 (v4.5 inventory).

**Details drawer (`agent`, `recover`).** Entries, title, sections, binding rows other than `exposure`, receipts and audit values are unchanged in P2 (v4.5 inventory). Changed: `exposure` `probe window · EXPOSURE_REQUIRES_REVIEW · holdout not read · per evaluation unit` / `w1 w2 read · holdout not read · per evaluation unit` (`exposure ledger · per evaluation unit · carried on branch, never reset`) · `observations` tips `fd_0003 · run_p17_probe_7f2a · probe window · PENDING_RUN_EVIDENCE` / `fd_0003 · run_p17_probe_7f2a · probe window · fd_0004 · QuantBT evidence · w1 w2 · one-touch` · `hypotheses` tips `agent hypothesis · assessment PENDING · labelled until evidence supports or contradicts it` / `agent hypothesis · assessment INCONCLUSIVE · rival 1 INCONCLUSIVE · fd_0004 · w2 pair confounded` · `decisions` tips name `ACCEPT_FOR_NEXT_TEST` and `no supports or contradicts edge` / `accepted at profile revision 10` and `REVISE` · audit tips name `GET /sessions/{sid}/snapshot`, `GET /alphas/{id}/lineage`, `POST /decisions`, `capsules.prepare_export` · `approvals` tip `dc_0002 waits for your accept · registering 1.2.0 needs no evidence`.

**Footer.** `FIXTURE BARS · synthetic · not crypto-binance-1m` · `source basis → docs/screens/06_next_version.md`.

### 8.5 Accessibility

v4.3 facts (AUDIT-v43, 1680 × 1000): landmarks banner / navigation `Portal` / main; dialogs with `aria-modal="true"` named `Details`, `Conversation · expanded`, `Indicators, helpers and alphas`, and since v5.0 P2 `Register 1.2.0` (same pattern: `Close` with `data-a11y-close`, focus to `Close` on open, Tab trapped, focus returned to the opener, `Esc` closes); icon-only buttons carry `aria-label`; both composer textareas carry `aria-label` `Message`; Activity list in `aria-live="polite"`; reduced motion honoured; composer chips are buttons; 0 unnamed buttons. When mounted, the shell owns the landmarks (`04_PORTAL_WIRING.md` §4).

Required (guide §8.5, RV45-07…09): check 1280 / 1440 / 1680 px with real fonts, zoom and keyboard (UXB-T015); narrow widths keep the actions and composer; normal meaningful text ≥ 4.5:1, large text ≥ 3:1. v5.0 P2 (VD-V50-X-10): `ink-mute` left meaningful text (row keys, captions, chip labels, typed absences, Activity times, reasons, `Esc` hints, future steps) for `ink-soft`; it stays on chrome classes, separators, the search input, legend icon buttons, disabled button labels, the empty `1.0.0` dot and the chart scale (11 lines, 40 before). Parent vs child, preview vs evidence and stale states are told apart by words or line style; the chart still needs a text alternative and a keyboard inspector.

## 9. Errors, recovery, cold entry, post-success

| Situation (guide §20 / §6.7) | Ran / did not run | Next valid action | Hi-fi |
|---|---|---|---|
| Source changed while a proposal is pending | proposal not applied (CAS) | review conflict / regenerate | ABSENT |
| Duplicate click `Register 1.2.0` | one registration, no second version | read the same receipt | ABSENT |
| Exact source already registered (UXB-T022) | no new version | use the canonical version | ABSENT |
| Semver conflict / duplicate source (UXB-T024) | Import rejects with native reasons; no `av_*` invented | edit version or source | confirmation line `a failed gate registers nothing and names its reason`; failure state ABSENT |
| Edit on registered bytes (UXB-T020) | bytes unchanged (`409`) | Create next draft | `READ-ONLY`, `edits go to dr_0004`; `registered bytes · edits need a next draft` + `Create next draft` |
| Decision conflicts with the profile head (UXB-T071) | no overwrite | reload, diff, merge | ABSENT |
| Evidence missing when deciding | no supported / contradicted record | `DEPRIORITIZE` / `PAUSE` with reason, never rejected (C07) | `source` Decision card; `agent` rows `PENDING · none rejected` |
| Provider fails before / after a tool | tool receipts kept, no re-run | retry the turn | `connection interrupted` row |
| Reload / reconnect | restored from receipts and events, nothing re-submitted | continue | `recover` Activity first row |
| Permission revoked / login expired | no new reads, export or accept | re-auth (`AUTH_REQUIRED`), reconcile | ABSENT |
| Protected data already exposed | exposure appended, not reset on branch | retrospective scope or independent evaluation | `Branch` title; exposure rows per evaluation unit |
| Capsule ref redacted / deleted | tombstone, value not reused | export with redaction count | `cap_0002 · 2 refs redacted · egress receipt · actor you` |

**Cold entry (§6.7).** No source: picker plus chat (ABSENT as a fixture). Source with no run: fixture view `source` — child draft, diff and Register DRAFT work; the decision card says `no evidence yet` and offers only `Deprioritize with a reason` / `Stop research here`. No §19.5 error chip on 06 (VD-V41-06-6).

**Post-success.** After Register DRAFT: fixture view `registered` (canonical id, parent unchanged, no child run, bytes read-only, Create next draft, Prepare next experiment to 04 without re-pin, UXB-T007). After Accept decision: decision `ACCEPTED`, profile revision shown, superseded decision kept with its reason, assessment unchanged — not drawn.

## 10. Integration handoff and return context

- **Resolver** (guide §8.3): every link goes through `navigation.resolve` with the fields of `04_PORTAL_WIRING.md` §8.1; allowlisted same-origin targets only.
- **Entry actions into 06** (§14.5): Lineage `Review this branch` (explicit source / attempt refs, research relation scope); Alpha Source `Suggest a controlled change` (registered source ref / span, invariants, read-only parent). Both open chat without sending content to the provider before the user starts.
- **Card vs action** (§8.3): the `ai-native-next` card opens 06 without a run; only Derive from this evidence needs an evidence ref (`04_PORTAL_WIRING.md` §8.5).
- **Exits.** 04 Verify (Prepare next experiment, with `return_context_ref`); Attempt Lineage and Alpha version (registered `av_*` appears there; Register reuses Import, no second path); Evidence Hub (Details evidence row, read-only); Alpha Import (picker footer); 05 (step strip); 01 only by choice, never forced.
- **Return context.** `return_context_ref` restores parent / child selection, open view, decision in focus, question and unsent composer text; Back never re-dispatches (`04_PORTAL_WIRING.md` §8.3).
- **No duplicate run.** 06 dispatches nothing. A run of the child starts only from 04 or a pre-bound New Run; both go through the same admission (§13.6).
- **Direct-to-verify after Register, V1.1:** after Register DRAFT the user opens 04 bound to the new version from the register receipt; REQUIRED_BY_V11 §16.3.

## 11. Acceptance IDs and evidence requirements

| Id | Guide | Required result | Status | Mock | Evidence required | Runtime |
|---|---|---|---|---|---|---|
| 06-A01 | §6.7 bullet 1 · UXB-T006 | next draft from a never-run source → child with provenance, no fake evidence | SPECIFIED | MATCHES (`source`) | fixture source-only next draft + browser | NOT_RUN |
| 06-A02 | §6.7 bullet 2 · UXB-T023 | Register not gated on published results | SPECIFIED | MATCHES | real Import, fixture registered-no-evidence | NOT_RUN |
| 06-A03 | §6.7 bullet 3 · UXB-T069 | every supports / contradicts relation has refs and scope; pending saves none | CONTRACT_DEFINED (C07) | MATCHES | schema test + fixture decision-proposed-pending-evidence | NOT_RUN |
| 06-A04 | §6.7 bullet 4 · UXB-T075 / T076 | branch / exposure not reset; summaries carry closure | SPECIFIED | MATCHES (per-unit exposure, `Branch` title) | exposure ledger tests | NOT_RUN |
| 06-A05 | §6.7 bullet 5 · UXB-T007 | post-register goes straight to 04, no re-pin | SPECIFIED | MATCHES (`registered`) | browser journey + receipts | NOT_RUN |
| 06-A06 | §6.7 · UXB-T020 | edit registered version → read-only / branch | SPECIFIED | MATCHES (`READ-ONLY`, `Create next draft`) | API 409 test + browser | NOT_RUN |
| 06-A07 | §6.7 · UXB-T022 / T024 | already registered → canonical version; semver conflict → native reasons, no invented `av_*` | SPECIFIED | MATCHES (no id before the receipt); failure states ABSENT | real Import | NOT_RUN |
| 06-A08 | §17.4 · UXB-T070 | accept deprioritize → hypothesis not rejected | CONTRACT_DEFINED (C07) | ABSENT (offered in `source`, accepted state not drawn) | API + DB assertion | NOT_RUN |
| 06-A09 | §17.5 · UXB-T071 | concurrent profile decisions → CAS + merge | SPECIFIED | ABSENT | real Postgres race | NOT_RUN |
| 06-A10 | §4.2 · UXB-T072 | registry `supersedes` ≠ research parent | SPECIFIED | MATCHES (`derived_from_source` named on the child) | API + browser | NOT_RUN |
| 06-A11 | §4.2 · UXB-T080 | reused run in two experiments → not independent evidence twice | SPECIFIED | ABSENT | fixture matched fixed windows | NOT_RUN |
| 06-A12 | §17.8 · UXB-T095 | refs-only capsule → ACL / egress / redaction | SPECIFIED | MATCHES in copy; egress receipt id ABSENT | fixture partially redacted capsule | NOT_RUN |
| 06-A13 | §6.5 · UXB-T064 | fixed p17 probe → window refs, no fold | SPECIFIED | MATCHES (`@window`) | fixture matched fixed windows | NOT_RUN |
| 06-A14 | §5.2 · UXB-T013 | same scope → header / chat / Activity agree | SPECIFIED | MATCHES | FE snapshot test | NOT_RUN |
| 06-A15 | §8.4 · UXB-T008 / T011 | focus chat with composer; handoff + Back keeps scope | SPECIFIED | MATCHES (Expand composer) / ABSENT (handoff Back) | browser | NOT_RUN |
| 06-A16 | §8.5 · UXB-T015 | 1280 / 1440 / 1680, keyboard, contrast | SPECIFIED | MATCHES (ink); widths unverified | browser + contrast audit | NOT_RUN |
| 06-A17 | §22.4 · VS-D | evidence → assessment → decision → child, direct to 04 | SPECIFIED | MATCHES in fixtures | real readout data, UI 05–06 | NOT_RUN |
| 06-A18 | §22.7 · VS-G | causal scope, exposure across branches | SPECIFIED | MATCHES in copy | exposure tests | NOT_RUN |

| Id | Scenario → required result | Status | Mock | Evidence required | Runtime |
|---|---|---|---|---|---|
| 06-T01 (T01) | load 1680 × 1000 → `lineage`, 3 nodes, CTA `Register 1.2.0` enabled, chip `preview ready`, console clean | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T02 (T02–T04) | header `diff`, card `Open diff`, dock `Lineage` → 4 changed rows, `Diff open`, back | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T03 (T05) | hover a candle → inspector updates; `trace` `NOT_PUBLISHED`, `execution` `UNBOUND` | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T04 (T07, T09) | grep screen text → no citations, no performance numbers | MOCKED | MATCHES | grep | NOT_RUN |
| 06-T05 (T08) | layout → header 44 / 26 px, footer 28 px, no horizontal scroll | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T06 (T06) | word count → audit record only, no runtime cap | MOCKED | n/a | audit note | NOT_RUN |
| 06-T07 (T10–T12) | tabs, picker, chips, toolbar, Symbol, TF, Library, registration dialog, `Esc` → one overlay at a time | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T08 (T13–T16, T25) | `agent` column per 8.4 | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T09 (T17–T21) | `recover` column per 8.4 | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T10 (T22–T24, T26) | Details drawer in `agent` / `recover` only; evidence link disabled / opens Evidence Hub; `Esc` closes it first | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T11 (T27) | dialog focus, Tab trap, focus return, `aria-live` (incl. `Register 1.2.0`) | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T12 (T28) | strings per view | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T13 | header or card `Register 1.2.0` → dialog with diff → `Register DRAFT` → `registered`; `Prepare next experiment` opens 04 | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T14 | `source` → run `UNBOUND`, `no evidence yet` card, chip `@run` grey | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T15 | Expand → composer present, draft text shared with the column, `Back to layout` and `Esc` close | MOCKED | MATCHES | browser | NOT_RUN |
| 06-T16 | `#<view>` fragment opens that fixture view; unknown values fall back to the prop | MOCKED | MATCHES | browser | NOT_RUN |

## 12. Changelog and superseded rules (non-normative)

- v1–v2: first screen, then lean header, one CTA `Register 1.2.0`, 3-node lineage, diff, parent / child preview. v3–v3.5: portal shell and route, agent tabs, picker, chart shell, `Changes` folded into Conversation (VD-V35-X-1).
- v4.0 `agent`, v4.1 `recover`, v4.2 Details drawer, v4.3 accessibility, v4.4 cold-read fixes, v4.5 CTA rows in `01_IA_AND_WIRING.md` §3 (no html change).
- v5.0: rewritten to guide v1.1 §25.1; F06 merged into sections 1, 2, 3, 5, 10, 11.
- v5.0 P2 (2026-10-16): html follows this spec. Drawn: VD-V50-06-1 (one Register action, confirmation with the diff), 06-2 (kinds, assessment enum), 06-3 (`agent` in C07 shape), 06-5 (fixture views `registered`, `source`), 06-8 (Activate dropped), X-1, X-2, X-3, X-4, X-5, X-7, X-8, X-9, X-10 (`ink-mute` 40 → 11 lines), 00-3 (`fixture:` label), `#view` fragment. Still not drawn: accepted-decision state, CAS conflicts, Register failure states, `NOT_COMPUTED` diff, picker-only cold entry.
- v5.0 P4 follow-up 4 (2026-10-16): guide double-check closure: §5 `Open diff` row says `NOT_COMPUTED` is not drawn.
- v5.0 P4 follow-up 3 (2026-10-16): chart `localization.locale` `en-US`; §4.1 rival 1 row corrected to `INCONCLUSIVE`.
- v5.0 P3 (2026-10-16): §8.1 responsive fixes; `recover` rival 1 → `INCONCLUSIVE · fd_0004 · w2 pair confounded · still open` (B-6, amends VD-V50-06-2); `Prepare next experiment` title notes the 1.1.0 fixture (B-7); see `docs/05_ACCEPTANCE.md`.
- 2026-10-22 · V1.1 ownership update (thanhvuong) · owner remap; §3 current behaviour wins over this changelog.

**Removed v5.0 P2** (v4.5 strings): `demo:`; `Analyse with code`; `awaiting approval` chip / Activity (`Register 1.2.0 · review the diff first`, `· diff open`); CTA titles `review the diff first`, `parse → 7 gates → register DRAFT av_sma_regime_example_1_2_0`; `DRAFT CHILD`; `Activate · ADMIN only`; the three `Next: … → 01 Start (new loop)` lines; `@fold · fixed window · no folds`; `dc_0002` rows `register 1.2.0 as candidate · keep 1.1.0 as baseline`, `fd_0003 · supports_hypothesis hy_0003 · PENDING_RUN_EVIDENCE`, `relations` `derived_from_source · tested_by_run · supports_hypothesis`, `rejected` `rival 2 · rejected_in_scope · this binding only`; “Profile updated. …”; Context `dc_0002 · PROPOSED · rival 2 rejected_in_scope`, `dc_0003 · PROPOSED · supersedes dc_0002 on accept`; exposure `one-touch · candidate fold · holdout untouched`, `one-touch · w1 w2 read · holdout untouched`; popovers `rivals · 2`, `status · PROPOSED · evidence pending`, `status · TESTED · rival 1 contradicted by fd_0004`; Actions `already tested`, `evidence pending`, `opens New Run pre-bound to 1.2.0 draft · protocol reviewed by you`, `research.record_finding`; inspector `execution` `NOT_PUBLISHED`; drawer tips with `candidate fold`, `research.*`, `7 gates`; `rejecting rival 2 holds for this binding only`; “The profile now lists…”. P3: `CONTRADICTED_IN_SCOPE · fd_0004 · w1 w2`, `reason: rival 1 contradicted by fd_0004`.

**Superseded rules (v4.5 html → guide v1.1, all drawn in P2):** mixed decision card → three objects (RV45-03); evidence-gated card Register → one affordance (RV45-04); forced `01 Start (new loop)` → straight to 04; `TESTED` → assessment enum; `DRAFT CHILD` → workspace draft; `candidate fold` / `holdout untouched` → windows, per-unit exposure (RV45-06); Expand without composer (RV45-07); word budgets → audit only. Card `requires_run true` → false stays OWNER + CODEX (VD-V50-X-11). Doc fix: the `@source` popover reads `whole file · 51 lines`. `Analyse with code` → `Analyze this` (guide §7.2, all screens, Fable 2026-10-16).

**Decisions touching this screen** (`03_BACKEND_DEPENDENCIES.md` §3, §4).

| Id | Decided | Status |
|---|---|---|
| VD-V50-06-1 | Register enabled when gates / permission allow; diff reviewed in the registration confirmation | drawn v5.0 P2 |
| VD-V50-06-2 | `dc_0002` `ACCEPT_FOR_NEXT_TEST` (`PENDING`), `dc_0003` `REVISE`, rival 1 `INCONCLUSIVE · fd_0004 · w2 pair confounded` (P3 amendment; was `CONTRADICTED_IN_SCOPE`), `hy_0003` `INCONCLUSIVE` | drawn v5.0 P2; amended P3 |
| VD-V50-06-3 | `agent` in the C07 deprioritize-while-pending shape | drawn v5.0 P2 (shape; kind per 06-2) |
| VD-V50-06-4 | child `UNBOUND` (snapshot) vs `run · NOT_APPLICABLE` (layer) both kept | accepted |
| VD-V50-06-5 | fixture views post-register and source-only cold entry | drawn v5.0 P2 |
| VD-V50-06-6, 06-7 | merged into X-3, X-4 | drawn v5.0 P2 |
| VD-V50-06-8 | `Activate · ADMIN only` dropped | drawn v5.0 P2 |
| VD-V50-X-1 … X-5, X-7 … X-10, 00-3 | cross-screen rules, fixture label | drawn v5.0 P2 |
| VD-V50-X-6 | word budgets are measurements | accepted |
| VD-V50-X-11 | card `ai-native-next` opens cold | OWNER + CODEX (in-screen behaviour drawn in `source`) · **V1.1:** REQUIRED_BY_V11; descriptor patch by Bobby if protected |
| VD-V40-06-2 | two disabled reasons for one Register | superseded by VD-V50-06-1 |
| VD-F06-2 | post-register not drawn | resolved v5.0 P2 (`registered`) |
| VD-F06-3 | cold entry / `NOT_COMPUTED` diff not drawn | source-only drawn v5.0 P2; picker-only and `NOT_COMPUTED` open |
| VD-F06-4 | draft nodes need AN-BE-09 beside Attempt Lineage | open |
| VDR-D2, VDR-D3, VDR-D4, VD-D5 | illustrative digests; 409 line, `supersedes null`, critic, parent layer row in docs only; dock tabs `Lineage · Diff`; nodes `1.0.0` / `1.2.0` from workspace history | accepted |
| VD-E5, VD-V40-03-4 | activity / `review ready` chip tone | resolved v5.0 P2 (tone by axis, X-3) |
| VD-E6 | composer `Stop` has no title | open |
| VD-F03-3, VD-F06-1, VD-F06-5 | routes predating D1; `Activate` rendered enabled | resolved v3 |
| VD-V31-06-1 | does the brief carry into a child draft | open (owner) |
| VD-V31-06-2 … 06-4, VD-V32-06-2, 06-4, VD-V33-06-1 … 06-10, VD-V40-05-6, VD-V40-06-1, VD-V41-06-1 … 06-7, VD-V42-05-7, VD-V42-06-1, 06-2 | layout, legend, toolbar, Activity and card details of v3.1–v4.2 (text in the v4.5 spec, commit `839d7da`) | accepted (VD-V33-06-10 audit-only) |
| VD-V31-06-5, VD-V32-06-1, VD-V32-06-3, VD-V33-06-11, VD-V33-X-4, VD-V43-06-1 | inspector keys, picker `1.1.0 · DRAFT`, live viewport, `Esc`, TF labels, `data-lib-dialog` | resolved v3.1–v4.3 |
| VD-V40-03-3 | Actions popover 36 words | closed (VD-V50-X-6) |
| VD-V40-06-3 | `capsule exported` outside the Activity enum | open (now the `agent` / `recover` header chip, plain tone) |
| VD-V43-X-1 | `ink-mute` contrast | open (owner, token); hi-fi text moved off it (X-10) |
| VD-V43-X-4, VD-V44-06-1, VD-V44-X-1 | `aria-live` on Activity only; `dc_0002` superseded only on accept; level and authority separate | accepted |
| VD-V32-X-1 | switching alpha opens another workspace | open (owner) |
| VD-V33-X-1, VD-V40-X-1, VD-V41-X-1, VD-V42-X-1 | word budgets | closed by VD-V50-X-6 (measurement only) |
| VD-V40-X-2 | `E0 … E5` labels on screen | open (owner) |

Full pre-v5.0 spec and flow text: git commit `839d7da`, files `docs/screens/06_next_version.md` and `docs/flows/F06_next_version.md`.
