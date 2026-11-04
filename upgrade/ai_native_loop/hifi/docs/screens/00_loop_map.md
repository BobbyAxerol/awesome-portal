# SPEC 00 · Loop Map — current definition (v5.0)

| Item | Value |
|---|---|
| Status | SPECIFIED (guide v1.1) · MOCKED (hi-fi v5.0 P2; v4.5 html sha256 `c4e0448f6ea7626b` at `839d7da`) · IMPLEMENTED: none · QUALIFIED: none |
| Baseline | guide v1.1 sha256 `be754e69b7a53935` §6.1; guide V1 (B02) §2, §4.1–4.2, §19.5, §22; v4.5 pack `839d7da` |
| Owners | Bobby (owner), codex (backend), Claude Fable (frontend / UIUX), opencode (bridge) · **V1.1, supersedes the P4 list:** Bobby: owner, provider bridge, QuantBT; thanhvuong: AI Native FE and domain BE; V11 §2.1 |
| Contract refs | guide §6.1, §3.1–3.3, §5.2–5.3, §7.2 (`navigation.resolve`), §8.3, §11.2 (sessions, snapshot, events, navigation), §14.1 `[BASELINE]` journey / registry / atlas / run library, §15.3, §16.1; §27 C05 shape for Resume; AN-BE-03, -05, -09, -10 |
| Route / target key | `/research/quantbt/ai-native` · `ai_native_loop` (mounting proposal, `04_PORTAL_WIRING.md` §2; not deployed) |
| Loops | entry to L1–L6, no fixed order; L7 through Resume (§3.1) |

## 1. User goal and non-goals

**Goal (guide §6.1).** Understand what AI Native can do and get back to work in progress. Reading the map is never required before chatting.

**Non-goals.**
- No step order: 00–06 are focus surfaces of one shell (§3.1, §8.1).
- Opening the page (GET) creates nothing: no session, alpha, run, task or preflight (§6.1, §8.3).
- No second sidebar: navigation comes from the registry (§8.3).
- No polling of every run history (§6.1).
- Backlog, ladder and errors are fixture views (§8.3), not landing content.

## 2. Entry points and minimum context per action

| Entry or action | Comes from | Minimum context (ContextManifest, guide §4.3) | When missing |
|---|---|---|---|
| Journey card `ai-native-loop`; breadcrumb | Journey; topbar on 01–06 | Actor context (actor, workspace, policy version) | registry unavailable → typed state + retry read |
| Route chip | header row 2 on 01–06 | Actor context; lands on `capability` | typed state on that view only |
| Deep link with stale refs | bookmark, shared link | refs re-resolved | choose a valid context (§20); nothing picked silently |
| First use | any | Actor context | no history → empty state, not failure |
| Start a conversation | 00 | Actor context only | never asks for alpha, data, recipe or run (I01) |
| Resume | 00 row | `session_id` + `view_context_id` + event cursor; ACL re-checked | row removed, no name shown |
| Discuss a run | 00 | `run_ref` | run picker; never the latest run implicitly (§6.6) |
| Explore capabilities | 00, route chip | capability revision (Atlas + admission) | no selected alpha needed |

## 3. Current behavior: primary and alternate paths

### 3.1 Required behaviour (guide §6.1)

1. **Open 00.** Reads registry, capability, readable sessions, active jobs, pending approvals, resume refs; writes nothing.
2. **With history: Resume first.** A row names session, focus, branch and running work; picking it resolves `session_id` + `view_context_id`, loads snapshot + cursor and reopens the focus with its input (§8.2). No duplicate session.
3. **Without history: empty state** with Start a conversation (01 composer, no source; session created on send) and Explore capabilities.
4. **Discuss a run.** No run ref → run picker (Run Library read); with a ref → resolver opens 05 with the chat bound to the run (§14.5).
5. **Explore capabilities.** Read-only; keeps engine supports / alpha declares / Portal admits apart, and E1 data read apart from imported execution (§15.3).
6. **A closed capability blocks only its action.**

Rows say which loop runs or stopped: conversation, experiment, review (§16.1).

### 3.2 What the hi-fi draws (v5.0 P2)

| Product element | Drawing [fixture view] | Mock |
|---|---|---|
| Resume list with loop status | `Resume`: 3 fixture rows (focus, session, loop chips, snapshot counts, next step, `as_of`, `Resume →`) [`landing`] | MATCHES (landing read CODEX, VD-V50-00-1) |
| Empty state + Start a conversation | `Start a conversation` opens `01 #empty` (composer first); no history → `empty · not a failure` [`landing`, `empty`] | MATCHES |
| Discuss a run | `Pick a run`: 3 Run Library rows, `Discuss →` opens 05 [`landing`, `empty`] | MATCHES; 05 opens at its default view (no `run_ref` binding in the mock) |
| Explore capabilities | entry button → `capability`, four cards incl. `Data read` | MATCHES; data-read split is an assumption (title, VD-V50-01-1 CODEX) |
| Loop shape | v4.5 step cards kept and labelled `pre-guide history` [`steps`] | MATCHES (history, not product) |
| Backlog, ladder, error catalogue | `backlog` (+ scope line), `ladder`, `errors` | fixture views (§8.3) |
| Registry / capability / session list unavailable | not drawn | ABSENT |
| Shell | mirrored topbar (crumb `Research / QuantBT Backtest / AI Native Loop`, active nav `QuantBT Backtest`) + sticky rail 248, content max 1280 | MATCHES |

Frame: title, seven-button switcher, `fixture:` echo, 28 px footer. A `#view` fragment opens that view (01's route chip links `#capability`).

## 4. State transitions and shared projection selectors

- **Scope.** Workspace; each Resume row carries `session_id`, `view_context_id` and its `snapshot_revision`.
- **Axes per row (§5.1).** Task; Approval effective (`VALID`, `EXPIRED`, `AUTH_REQUIRED`); §6.5 node counts when an experiment exists; Review. Run states keep the Research schema.
- **One projection (RV45-01).** A row shows the states and counts the session's own snapshot shows at that revision; 00 never recomputes counts (§5.2).
- **Invalidation (§5.4).** ACL revoked → row disappears, no name leaks; grant expired → remaining work needs review while an admitted run keeps running; registry revision → navigation recomputed; stale rows refreshed from the stream.
- **State in words (§5.5).** A row says what runs, what happened and the next valid step; no single `Ready` chip spans axes.
- Fixture views carry no business state (§8.3).

## 5. Actions: effect, prerequisites, approval, receipt, retry

| On-screen label | action_id (operation) | effect_class (§7.1) | Prerequisites | Approval | Receipt | retry_class (§27.9) |
|---|---|---|---|---|---|---|
| `Start a conversation` | `navigation.resolve` → `ai_native_start`; `POST /sessions` at the first send on 01 | CHAT / READ_AUTHORIZED | actor + workspace | none | session receipt at creation; none on GET | `IDEMPOTENT_COMMAND_RETRY` |
| `Resume →`, focus chip | `navigation.resolve` (`session_id`, `view_context_id`); snapshot + events | READ_AUTHORIZED | session readable | none | none | `READ_RETRY`; expired cursor → new snapshot (§10.5) |
| `Discuss a run` → `Discuss →` | picker on `GET /api/v1/quantbt/runs`; `navigation.resolve` → `ai_native_read` with `run_ref` | READ_AUTHORIZED | picked `run_ref` | none | none | `READ_RETRY` |
| `Explore capabilities` | read Atlas + admission + dataset read policy | READ_AUTHORIZED | none | none | none | `READ_RETRY` |
| Retry read (not drawn) | re-read registry / journey | READ_AUTHORIZED | none | none | none | `READ_RETRY` |
| `open screen →` (`steps`), teal chips | plain links; product: `navigation.resolve`, `return_target_key` `ai_native_loop` | READ_AUTHORIZED | none | none | none | — |
| Switcher `1 Landing · 2 No history · 3 Capability · 4 Steps · 5 Backlog · 6 Ladder · 7 Errors` | view state only | none | none | none | none | — |

Start is disabled only by missing session permission (inline reason); unreadable sessions are removed. No action on 00 writes, approves or dispatches.

## 6. Data fields: authority, schema, absence, freshness, units

| Field | Authority (§2.2) | Schema | Absence | Freshness |
|---|---|---|---|---|
| Recent sessions | session service, ACL-filtered | summary subset of §5.2 snapshot; stable cursor + `coverage` (§11.6) | empty = empty state; page cut = `coverage: PARTIAL` | `as_of`, `snapshot_revision` |
| Active jobs summary | task service + Research run authority (run state verbatim) | Task state; §6.5 counts | no job = no row, no zero filler | `observed_at`, `upstream_revision` |
| Pending approvals | permit service | Approval effective (RV45-05) | none shown | `as_of` |
| Resume refs | session service | `session_id`, `view_context_id`, `event_cursor` | stale → §9 | cursor TTL |
| Engine has | QuantBT Atlas `[BASELINE]` | engine release, routes (bootstrap, §14.2) | `capability NOT_PUBLISHED` | capability revision |
| Alpha declares | `research.alpha-source.v1` `[BASELINE]` | contract fields and limits | `not in v1` | contract version |
| Portal admits | Research admission `[BASELINE]` | admitted route, clocks, receipted symbols | `PROFILE_NOT_OPENED`, `Delta built-in only` | admission revision |
| Data read for E1 | dataset read policy (catalog-v2) | `data_read_capability` ≠ `imported_execution_capability` (§15.3) | drawn as `Data read` (assumption) | catalog revision |
| Navigation | Portal registry / journey `[BASELINE]` | descriptor, card `ai-native-loop` | typed state + retry read | registry revision |

Ids, versions, counts mono; fixture views use static docs data.

## 7. Backend calls and events

| Step | Call | Field consumed | AN-BE | Owner V1.1 |
|---|---|---|---|---|
| Navigation | `[BASELINE]` `GET /api/v1/portal/registry`, `GET /api/v1/research/journey` | descriptor revision, card `ai-native-loop` | — | T (+Q) |
| Capability | `[BASELINE]` `GET /api/v1/research/quantbt/atlas`; `[BASELINE]` `GET /api/v1/research/datasets/catalog-v2` | capability revision, admission reasons, data read | AN-BE-03 (`[OPTIONAL]` route opening, §9.2) | T (+Q) |
| Sessions, jobs, approvals, resume refs | `[UPGRADE]` landing read; no §11.2 family lists sessions (Backend request) | per-row `snapshot_revision`, states, `coverage` | AN-BE-09, AN-BE-05 | T |
| Resume | `[UPGRADE]` `POST /navigation/resolve`; snapshot; events | `snapshot_revision`, `event_cursor`, `selected`, `available_actions[]` (C05) | AN-BE-09, AN-BE-05 | T |
| Start a conversation | `[UPGRADE]` `POST /navigation/resolve`; `POST /sessions` at first send (on 01) | session / branch receipt | AN-BE-09, AN-BE-05 | T |
| Discuss a run | `[BASELINE]` `GET /api/v1/quantbt/runs`; `[UPGRADE]` `POST /navigation/resolve` | run ref, return context | AN-BE-10 | T (+Q) |

The html is static.

## 8. Frontend presentation contract and creative freedom

### 8.1 Fixed semantics

- Typed absence: `PROFILE_NOT_OPENED`, `Delta built-in only`, `not in v1`, `no screen yet`, `docs only`; never `0`, `-` or `N/A` (I13).
- Capability columns never merged; E1 data read is a separate fact (§15.3).
- Navigation availability ≠ execution availability: card 00 `AVAILABLE`, `requires_alpha false`, `requires_run false` (§8.3).
- Registry-driven navigation; `HIDDEN` never appears; GET creates nothing; Back never re-dispatches.
- Resume rows ACL-filtered before render; other workspaces' jobs never show names.
- Disabled actions carry an inline, accessible reason (§8.4). No performance value on this page.

### 8.2 Free for the designer

Resume list form, how capability is reached, whether a loop map is drawn, typography and sizes (§18.2).

### 8.3 Fixture views (switcher `fixture:` · prop `view`; not product states)

| Fixture value | Illustrates | Business state |
|---|---|---|
| `landing` (default) | the product surface: three entry cards + Resume with history | rows: Task, Approval effective, §6.5 counts, Review per session snapshot |
| `empty` | first use, no readable session | Resume `coverage COMPLETE`, zero rows = empty state, not failure |
| `capability` | Explore capabilities; navigation vs execution availability; data read vs imported execution | none |
| `steps` | pre-guide history: the v4.5 step map (gate per step, return to 01) | none; not the product |
| `backlog` | AN-BE-01…10 traceability with guide §9.2 scope | none |
| `ladder` | effort levels E0–E5 (§2.3), F01–F14, ANX-00…09 | none (level ≠ authority, VD-V44-X-1) |
| `errors` | L7 recovery; each label → one §5.1 axis (table in §8.4) | Task / Node / Approval / Evidence / Review / Draft validation |

### 8.4 Copy inventory — VERBATIM strings of the v5.0 P2 html

`P1 …` chips join id and name; the axis column holds guide terms.

**Chrome and header** — MATCHES: `Research` / `QuantBT Backtest` / `AI Native Loop` (titles `/research/quantbt · Journey Map`, `/research/quantbt/ai-native`); active nav `QuantBT Backtest`; `AI Native Loop` · `HI-FI · overview`; switcher `Landing` `No history` `Capability` `Steps` `Backlog` `Ladder` `Errors` (numbered `1`–`7`); `fixture:` `view = landing` (title `fixture views of this screen · not product states`).

**`landing` / `empty`** — MATCHES:
- `Ask first, pick up work in progress, or open a run to discuss. Opening this page creates nothing.` · `fixture sessions and runs · not real work · evidence only from QuantBT runs`.
- Entries: `Start a conversation` · `Ask from a question, data, a paper, a source or a run. No alpha, data or run is needed; the session starts when you send.` · button `Start a conversation` (title `navigation.resolve · ai_native_start · nothing is created until the first send`) · `opens 01 · composer first`; `Discuss a run` · `Pick a run from the Run Library; the chat opens on 05 bound to that run. The latest run is never picked for you.` · `opens the run picker` / `picker open below`; `Explore capabilities` · `What the engine supports, what an alpha may declare, what the Portal admits, and which data can be read for analysis.` · `read-only`.
- Picker: `Pick a run` · `Run Library · never the latest run by default · the chat opens on 05 bound to the run` · heads `run` `alpha · binding` `status` `as_of` · rows `run_p17_probe_7f2a` `sma-regime-example 1.1.0 · BTCUSDT 1h · probe · w1` · `run_p17_a2_3d9e` `candidate a · BTCUSDT 1h · w2` · `run_p17_b2_51c0` `candidate b · BTCUSDT 1h · w2`, all `SEALED` · `Discuss →` · `×` (`Close run picker`).
- Resume: `Resume` · `3 readable sessions · coverage COMPLETE · as_of 14:15Z` / `no readable sessions · coverage COMPLETE · as_of 14:15Z` · `Resume →` (heads `focus` `session` `what runs · what happened` `next valid step` `as_of`).
  - `04 Verify` · `sma-regime-example · candidate a` · `ss_0003 · branch main` · `task` `WAITING_APPROVAL` `remaining work needs a new approval` · `experiment` `RUNNING` `ex_0001 · run a/w1 running · 3 not started` · `approval` `EXPIRED` `re-approval before any dispatch` · `review` `WAITING_EVIDENCE` `evidence of a/w1 not published yet` · `6 planned · 2 reused · 1 admitted · 3 not started · 0 skipped` · `Review remaining work` · `snapshot 42 · 14:15Z` (C05 shape).
  - `02 Write` · `sma-regime-example · dr_0002 · 1.1.0 · workspace draft` · `ss_0002 · branch main` · `task` `WAITING_INPUT` `analysis answered · your turn` · `analysis` `REVIEW_READY` `an_0007 · E1 · no run` · `read the analysis, then Update chart` · `snapshot 18 · 13:40Z`.
  - `05 Read` · `sma-regime-example · run_p17_probe_7f2a` · `ss_0001 · branch main` · `run` `SEALED` `historical lane` · `evidence` `PENDING` `PENDING_RUN_EVIDENCE` · `review` `WAITING_EVIDENCE` `readout stays partial` · `wait, read shape only` · `snapshot 9 · 12:05Z`.
- Empty: `empty · not a failure` · `No research in this workspace yet. Start a conversation; nothing is created until you send.`

**`steps`** (pre-guide history): lead `pre-guide history · the v4.5 step map · the product has no fixed gate per screen and no forced return to 01`, then the v4.5 flow strings unchanged (sentence, step cards `You:` / `Agent:` / `Gate:`, `open screen →`, state chips, `↺ 06 Register → 01 Start · a new version starts a new loop`, P1–P7, story line; list in the `839d7da` spec).

**`capability`** — MATCHES: `Engine has · Alpha declares · Portal admits · Data read` · the three v4.5 cards unchanged (`14 routes` … `route opening` `proposed`; list in the `839d7da` spec), `Portal admits` title `imported execution · what a run of an imported alpha may use` · new `Data read` `for E1 analysis · catalog-v2` (title `assumption · data read and imported execution are two capabilities · codex to confirm the split`) · `crypto-binance-1m · BTCUSDT · ETHUSDT · SOLUSDT` `readable` · `vn-stock-daily` `readable` · `1h · 4h · 1d resampled UTC from 1m` · `no alpha and no run needed to read` · `imported execution on the same data` `see Portal admits` · footer `A closed cell means not opened yet; admission answers with a typed reason. Reading data for analysis and running an imported alpha on it are two separate facts.`

**`backlog`** — names kept, scope line added (VD-V50-00-4): `Backend backlog` · `proposed · none built yet` · heads `AN-BE id` / `name · scope after the upgrade` / `screens` · names as v4.5 · `scope · …`: `same-loader preview · bounded E2 validation · parity receipts` · `quick probe · compiler and admission integration · per-node binding` · `route expansion · optional · never inferred by the frontend` · `versioned math helpers · optional · sandbox review` · `session actor · ACL · delegation and egress policy` · `candle and data context · snapshot, viewport, episode reads` · `plot binding · source mapping · annotations · optional trace` · `detailed events and evidence projection when the source has them` · `durable tasks, proposals, analysis jobs, resources, approvals, events` · `evidence retrieval · lineage, profile, decisions, exposure · capsule` · `no screen yet`.

**`ladder`**: `Compute ladder · features · phases` · `agent experiment upgrade · guide V1 · hi-fi covers the agent panel only` · `Compute ladder` · `chosen by the question · not a sequence · level and authority are separate axes` · header `title` `authority the guide names for the level · a card cites the authority of what it rests on, which can sit above or below its level` · `Feature map` · `drawn in each screen's agent demo` · `Phases` · `hi-fi coverage` · `drawn` / `docs only`.

Ladder rows unchanged since v4.4 (`LADDER` const: `E0` `read-back` `Observed data` `none` `01` … `E5` `research protocol` `QuantBT evidence` `full verification` `06`; table in the `839d7da` spec). E0 `read-back` and E1 on `02` only DIVERGE from guide v1.1 §2.3 (E0 is read / discuss; E1 also runs on 01 without an alpha); E2–E5 MATCH (`≤ 4 new runs` is the pack's illustration of a finite plan). Features F01–F14 and phases ANX-00…09 are the html `FEATURES` / `PHASES` consts, MATCHES; full list in the `839d7da` spec. Notes F02 `wick + volume episodes · Expand context pack + event study`, F03 `Analysis artifact · expanded code + plot`, F08 `Context profile rows · Details evidence state`.

**`errors`**: `Error states of the agent column` · `each state says what ran, what did not, and the next valid action` (no citation, VD-V50-00-2) · heads `state` · `what ran` · `what did not run` · `next valid action` · `shown on`.

| state | what ran | what did not run | next valid action | shown on | §5.1 axis |
|---|---|---|---|---|---|
| `source changed` | `preview on the old bytes` | `nothing on the new bytes` | `re-validate, then re-preview` | 03 `recover` | Draft validation `STALE` |
| `context stale` | `pinned refs resolved earlier` | `no action on stale refs` | `re-validate pins` | 03 `agent` | context revision stale |
| `analysis timed out` | `sandbox started` | `output not produced` | `rescope the scan, rerun same binding` | 02 `recover` | Task `FAILED` (analysis job) |
| `output truncated` | `scan finished` | `rows past the cap not returned` | `page with next cursor` | 02 `recover` | analysis partial |
| `not comparable` | `binding check` | `no comparison, no run` | `align data snapshot or ask a smaller question` | 03 `recover` | Plan `INCOMPLETE` |
| `profile not opened` | `free discussion` | `no alpha context read` | `pin an alpha to open its profile` | 01 `recover` | Evidence readiness `UNBOUND` |
| `waiting for resource` | `plan approved, admission asked` | `nothing dispatched` | `wait, or cheapest check only` | 04 `agent` · 04 `recover` | Node `WAITING_RESOURCE` |
| `quota limited` | `preflight asked` | `manifest not issued, 8 of 8 active` | `retry after TTL, plan kept` | 04 `quota` · 04 `recover` | Task `WAITING_RESOURCE` |
| `approval expired` | `plan resolved, first run admitted` | `remaining nodes not dispatched` | `Review remaining work · new approval before dispatch` | 04 `recover` | Approval effective `EXPIRED` |
| `submit outcome unknown` | `run request sent` | `receipt not persisted` | `reconcile with the run source before any retry` | 04 `recover` | Node `OUTCOME_UNKNOWN` |
| `evidence pending` | `run terminal` | `lane not published` | `wait, read shape only` | 05 `agent` | Evidence readiness `PENDING` |
| `provider unavailable` | `what came before the turn (01: nothing · 05: engine evidence persisted)` | `the model turn` | `retry the turn · never rerun compute` | 01 `recover` · 05 `recover` | Review `FAILED_PROVIDER` (05); turn attempt (01) |
| `review pending` | `run evidence persisted` | `critic lane not done` | `wait, readout stays partial` | 05 `agent` · 05 `recover` | Review `WAITING_EVIDENCE` |

Rows MATCH guide §20 / §27.9 (`approval expired` follows §20 since P2).

**Footer** — MATCHES: `Preview — not a QuantBT result · FIXTURE BARS · synthetic · not crypto-binance-1m` · `source basis → docs/screens/00_loop_map.md`. Accessible names (not on-screen): `Portal`, `Breadcrumb`, `Theme`, `Density`, `Close run picker`.

### 8.5 Accessibility

v4.3: banner · navigation (`Portal`) · main; reduced motion removes the button transition; tables use `<thead>` / `<th>`; `Esc` closes the run picker. Guide §8.5: check 1280 / 1440 / 1680, zoom, keyboard; text 4.5:1 (large 3:1); colour never the only carrier. P2 (VD-V50-X-10): `ink-mute` left only on chrome styles, the `steps` arrows and the token const (7 occurrences, v4.5 24); the token value stays VD-V43-X-1 with Bobby. No heading elements (VD-V43-X-3).

## 9. Errors, recovery, cold entry, post-success

| Situation (§6.1 / §20) | What ran | What did not | Next valid action |
|---|---|---|---|
| Registry / journey unavailable | nothing | navigation | retry read; no hard-coded sidebar |
| Capability read unavailable | navigation, sessions | capability view | typed state there; Start / Resume usable |
| Session list unavailable | navigation | Resume list | Start a conversation; retry read |
| Resume target stale or ACL revoked | resolver lookup | no focus on stale refs | choose a valid context; no old names |
| Login expired | nothing new | resolver call | re-authenticate (`AUTH_REQUIRED`), then resolve |
| Resumed session has an unknown submit | snapshot read | no retry on 00 | opens on its focus, reconciling (§20) |
| Target key outside the allowlist | resolver check | no navigation | rejected; stay on 00 (UXB-T096) |

**Cold entry**: empty state; nothing created until the user starts. **Post-success**: Resume reopens the recorded focus at the row's revision; Start lands on 01 composer-first; Discuss a run on 05 bound to the run.

## 10. Integration handoff and return context

- **Resolver fields (§8.3)**: Resume sends `session_id` + `view_context_id`; Discuss a run `run_ref` + `return_target_key = ai_native_loop`; Start only `workspace_id` + `target_key = ai_native_start`.
- **Journey descriptor** (`04_PORTAL_WIRING.md` §2): `ai-native-loop`, `AVAILABLE`, `requires_alpha false`, `requires_run false`; `index.html` card description `resume research, start a conversation, discuss a run, explore capabilities` (v5.0 P2, VD-V50-00-6).
- **Return**: breadcrumb target of 01–06; `return_context_ref` restores the list position; Back never re-runs a mutation.
- **Existing Research screens**: Journey `/research/quantbt`; Run Library `/research/quantbt/runs`; Alpha Import `/research/quantbt/alpha-import`; Evidence Hub through a picked run; Engine Atlas.

## 11. Acceptance IDs and evidence requirements

| Id | Scenario | Required result | Status | Mock | Evidence | Runtime |
|---|---|---|---|---|---|---|
| 00-A01 | Direct link, no alpha (§6.1; UXB-T001) | usable; Start reaches a composer | SPECIFIED | MATCHES (`Start a conversation` → 01 `#empty`) | browser on fixture registry | NOT_RUN |
| 00-A02 | Open 00 (GET) | no session, task, alpha, run or preflight | SPECIFIED | MATCHES (static) | request log + DB assertions | NOT_RUN |
| 00-A03 | Resume twice / refresh (UXB-T012) | one session, same `session_id` | SPECIFIED | ABSENT (backend) | fixture + DB unique check | NOT_RUN |
| 00-A04 | Other workspace running jobs (UXB-T092, UXB-T074) | nothing of theirs shown | SPECIFIED | ABSENT | two-workspace fixture | NOT_RUN |
| 00-A05 | Registry unavailable | typed state + retry read; no hard-coded nav | SPECIFIED | ABSENT | fault-injected fixture | NOT_RUN |
| 00-A06 | Capability not opened | only that action blocked, inline reason; chat usable | SPECIFIED | MATCHES (typed `PROFILE_NOT_OPENED`) | browser | NOT_RUN |
| 00-A07 | Row vs session header (RV45-01; UXB-T013) | same states and counts at one `snapshot_revision` | SPECIFIED | MATCHES (row 1 = C05; check 04 `recover`) | C05 fixture on 00 and 04 | NOT_RUN |
| 00-A08 | Discuss a run with / without `run_ref` (VS-E; UXB-T011) | picker without; 05 bound with; Back restores 00 | SPECIFIED | MATCHES (picker); binding ABSENT | Run Library read + browser | NOT_RUN |
| 00-A09 | Arbitrary deep-link target (UXB-T096) | allowlist rejects; no credential in URL | SPECIFIED | ABSENT | resolver contract test | NOT_RUN |
| 00-A10 | 1280 / 1440 / 1680, keyboard, contrast (UXB-T015) | no lost action; meaningful text ≥ 4.5:1 | SPECIFIED | MATCHES (P2 ink) | browser + contrast | NOT_RUN |
| 00-A11 | No history | empty state | SPECIFIED | MATCHES (`empty`) | empty-workspace fixture | NOT_RUN |

Pack rows (MOCKED; browser 1680 × 1000; v5.0 P2 rewrote T01–T07, T13, T15, merged T10/T11/T14 and T16/T18, added T19–T21):

| Id | Step | Expect |
|---|---|---|
| 00-T01 | Load | `view = landing`; three entry cards; Resume 3 rows; console clean |
| 00-T02 | Click `3 Capability` | 4 cards; one `admitted`, one `Delta built-in only`, one `PROFILE_NOT_OPENED`, two `proposed`, two `readable` |
| 00-T03 | Click `5 Backlog` | 10 rows, each with a `scope · …` line; AN-BE-04 shows `no screen yet` |
| 00-T04 | Click `4 Steps` | `pre-guide history …` lead; 6 cards, 5 arrows, 8 chips, 7 principles |
| 00-T05 | `open screen →` on card 06 (`steps`) | opens `AI Native 06 Next Version.dc.html` |
| 00-T06 | Words per view | measured only, not a cap (VD-V50-X-6) |
| 00-T07 | Count `[ĐÃ KIỂM]` `[SUY RA]` `[ĐỀ XUẤT]` `§` on screen | 0 everywhere; `AN-BE-` only in backlog (10) |
| 00-T08 | Scroll at 1680 | `scrollWidth === 1680` everywhere |
| 00-T09 | Click `6 Ladder` | title `Compute ladder · features · phases`; 6 / 14 / 10 rows |
| 00-T10 | Teal screen chip in `ladder` / `errors` | opens that screen file |
| 00-T12 | F / ANX codes | only in `ladder` |
| 00-T13 | Click `7 Errors` | lead without citation; 13 rows; console 0 errors |
| 00-T15 | Switcher | seven buttons; `fixture:` label with its title |
| 00-T16 | `ladder` F02 / F03 / F08, E4 / E5; hover `authority` | notes, `≤ 4 new runs`, E5 chip `06`, header title as §8.4 |
| 00-T17 | Tab through | landmarks, focus ring, reduced motion |
| 00-T19 | `Discuss a run`; `Discuss →`; `Esc` | `Pick a run` with 3 rows; `Discuss →` opens 05; `Esc` or `×` closes the picker |
| 00-T20 | `Explore capabilities`; 01 route chip | `capability` view; the 01 chip opens 00 `#capability` |
| 00-T21 | `2 No history` | entries kept; `empty · not a failure` |
| 00-T22 | UXB-T098 feature-flag rollback (P3 mapping; flag toggle + browser, codex) | sessions / receipts stay readable; SPECIFIED, hi-fi ABSENT · **V1.1:** flag toggle + browser, T |

## 12. Changelog and superseded rules (non-normative)

Full pre-v5.0 spec and flow text: git commit `839d7da`, files `docs/screens/00_loop_map.md` and `docs/flows/F00_loop_map.md`.

- **v1** positioning stack, state cards · **v2** six step cards with one gate each · **v3** portal shell, route, F00 · **v4.0** `ladder` · **v4.1** `errors` · **v4.2** F02 / F03 / F08 notes · **v4.3** landmarks · **v4.4** ladder E5 → `06`, `authority` title · **v4.5** no change · **v5.0** this definition (guide §6.1, §25.1); F00 merged.
- **v5.0 P2 (2026-10-16)**: landing as product surface (VD-V50-00-3; `No history`); v4.5 flow → `steps`; `demo:` → `fixture:`; `errors` lead per VD-V50-00-2 and §20; backlog scope line (00-4); `Data read` card (assumption); `index.html` description (00-6); X-10; `#view` fragment.
- v5.0 P4 follow-up 3 (2026-10-16): `errors` screen chips link `#<view>`; §8.3 / §12 say three entry cards + Resume.
- v5.0 P3 (2026-10-16): 1280 / 1440 / 1680 checked, no html change; see `docs/05_ACCEPTANCE.md`.
- 2026-10-22 · V1.1 ownership update (thanhvuong) · owner remap; §3 current behaviour wins over this changelog.

Removed v5.0 P2: `demo: view = states`; switcher `States`; `guide §19.5 · ` (`errors` lead); `re-approve the same digest` and `nothing dispatched` (`approval expired` row); capability title without `· Data read`; backlog head `name`. Step-map strings live only in `steps`.

Decisions touching this screen (status per `03_BACKEND_DEPENDENCIES.md`):

| Id | Decided | Status |
|---|---|---|
| VD-V50-00-1 | landing read model (sessions, jobs, approvals, resume refs, coverage, ACL) | CODEX; rows are fixtures · **V1.1:** T |
| VD-V50-00-2 | `errors` lead without citation | drawn v5.0 P2 |
| VD-V50-00-3 | landing = three entry cards + Resume; other values are fixture views | drawn v5.0 P2; wording corrected P4 |
| VD-V50-00-4 | backlog names kept + guide §9.2 scope line | drawn v5.0 P2 |
| VD-V50-00-5 | VD-F00-4 closes once the Atlas endpoint is scanned | accepted (P3 check) |
| VD-V50-00-6 | card descriptions of 00 / 01 | drawn v5.0 P2 (`index.html`) |
| VD-V50-X-6 | word budgets are measurements (closes VD-V41-X-1, VD-V42-X-1) | accepted |
| VD-V50-X-10 | ink-mute not on meaningful text | drawn v5.0 P2 |
| VD-E2 / VD-W5 | title 24 px vs real h1 22 px | open (owner) |
| E2-2 / VD-E7 | hand-kept `SCREEN_DEPS` differs from §7 AN-BE citations | open |
| VDR-D1 | owner decisions live in docs only | accepted |
| OD-2 | order of opening imported routes; contract v2 | open (owner) |
| OD-6 | AI Native backend / frontend ownership | open (owner) |
| VD-F00-1 … 4 | hub header nav; crumb step segment; route chip `target_fragment` (codex); Atlas endpoint scan (codex) | open (the mock reads `#capability`) · **V1.1:** VD-F00-1 and VD-F00-2 T closes; VD-F00-3 T resolver; VD-F00-4 closed, Atlas found at `7818d563:packages/contracts/openapi/research-foundation.openapi.json:114` |
| VD-F00-5, VD-F00-6, VD-F03-3 | wiring ids, route normalization | resolved v3 |
| VD-V40-00-1 … 8 | ladder content, codes, view name, AN-BE ids only in Backlog | accepted |
| VD-V40-X-3 | F / ANX codes on 00 `ladder` only | open (owner) |
| VD-V41-00-1 … 4 | `errors` view, row split, shortened cells, serif title | accepted |
| VD-V43-X-1 / X-2 / X-3 | mute-ink contrast; tablet layout; heading hierarchy | open (owner) |
| VD-V44-X-1 | level and authority are separate axes | accepted |
| V2-R5 | header CTA is the only gate | superseded by §6.2 |
| VD-W1 … VD-W10 | portal shell mirror deviations | accepted (W5 open, above) |
