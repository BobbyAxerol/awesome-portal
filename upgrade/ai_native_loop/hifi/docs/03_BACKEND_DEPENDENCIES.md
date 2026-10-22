# AI Native Loop hi-fi — backend dependencies, owner decisions, visual decisions (v2, synced v3, v3.1, v3.2, v3.3, v4.0, v4.1, v4.2, v4.3, v4.4, v4.5, v5.0)

> What the hi-fi needs from the backend (guide §18 `AN-BE-01…10`; all [ĐỀ XUẤT], none approved or built), which screens and tweaks depend on each item, the open owner decisions of guide §10.4, and every `VISUAL_DECISION_REQUIRED`: the v2 RULES amendments, the v2 package items (A, B, C, D), the E2 findings, and the v1 items with their status after v2.
>
> AI Native backend: thanhvuong; provider bridge and QuantBT producer: Bobby, per V11 §2.1; items are T tasks or Bobby requests, typed per V11 §15.4. Owner per item: `upgrade/ai_native_loop/implementation/OWNERSHIP_AND_GAPS.md`.
>
> **v3 change (package E3, 2026-10-08):** §4.5 adds the portal-wiring decisions VD-W1…W10 from `04_PORTAL_WIRING.md` §5, every `VD-F0N-k` opened by the flow specs in `docs/flows/` (merged into the screen specs in v5.0; history at `839d7da`), and the pre-v3 screen routes. §5 adds the journey / registry request summary. AN-BE ids in §1 are unchanged; `04_PORTAL_WIRING.md` §4 now cites them as they stand here.
>
> **v3.1 change (package E4, 2026-10-08):** §4.5 appends every `VD-V31-*` item from packages A–D and E4, with status. §1's hand-off list now points to the per-check status in `01_IA_AND_WIRING.md` §13. No AN-BE id changed and no new backend request is opened.
>
> **v3.2 + v3.3 change (package E5, 2026-10-08):** §4.5 appends every `VD-V32-*` and `VD-V33-*` item from the package reports and the Fable audits, with status; VD-V31-02-3, 02-5 and X-2 are marked fixed. New OWNER_DECISIONs: VD-V32-X-1 (switching alpha), VD-V33-X-1 (word budget raise), VD-V33-X-2 (Esc / backdrop rule). §1 notes where the picker, Library dialog and chart shell lean on existing AN-BE ids; no AN-BE id is added. One Backend request item is added in `04_PORTAL_WIRING.md` §6 (workspace list for the picker). **v3.4 (Fable, same day):** the html leftovers VD-V32-06-3, VD-V33-X-2, VD-V33-X-4 and the new VD-V34-01-1 are marked fixed in §4.5; no AN-BE id or Backend request changes. **v3.5 (Fable, 2026-10-09, owner request):** the `Changes` agent tab is folded into Conversation on 01–06; recorded as the design decision VD-V35-X-1 in §4.5; no AN-BE id or Backend request changes. **v3.6 (Fable, same day, owner request):** 02 gains a demo tweak `example` with one worked Ask → Build → Apply thread; its word count exceeds the closed cap (VD-V36-02-1 in §4.5).
>
> **v4.0 change (package E6, 2026-10-12):** the `agent` tweaks (01–06) and the 00 `ladder` view draw the **upgrade guide V1** (`AI_NATIVE_LOOP_AGENT_EXPERIMENT_BACKEND_UPGRADE_V1_VI.md`, V1.0). §1 adds v4.0 notes that map the new needs onto AN-BE-01 / 02 / 05 / 09 / 10 (no id renumbered, as guide V1 §16.4 asks) and list four `AN-BE-NEW (codex to number)` items; §3 adds OWNER_DECISIONs VD-V40-X-1…X-3; §4.6 lists every `VD-V40-*` item with status; §5 adds a v4.0 Backend request block (6 items) for codex.
>
> **v4.1 change (package E, 2026-10-13):** the `recover` tweak (01–06) and the 00 `errors` view draw the thirteen error states of upgrade guide V1 §19.5 plus reconcile, quota, provider error at review, profile strengths, superseded decisions and capsule redaction (§5.4, §7.3, §8.1, §9.1, §12.2, §13.1–13.4, §14.5, App B). §1 adds **v4.1 notes** (no AN-BE id renumbered, no new `AN-BE-NEW`); §3 adds OWNER_DECISION VD-V41-X-1 (word budget); new §4.7 lists every `VD-V41-*` item with status; §5 adds a **v4.1 addendum (@codex)**, items 7–11.
>
> **v4.2 change (package E, 2026-10-13):** the details pass adds a Details drawer (binding, receipts, audit; 04 `grant`, 06 `evidence state`) to the `agent` / `recover` tweaks of 01–06, deepens the 02 `an_0007` Expand (context pack, event study, plot) and fixes the 04 header CTA (`Batch approved` / `Re-approve batch`). §1 adds v4.2 notes that map the drawer onto the existing AN-BE ids; no AN-BE id is renumbered and no new `AN-BE-NEW` is needed. §3 adds VD-V42-X-1 (word budget), VD-V42-X-2 (01 tool count) and VD-V42-02-1 (forward-return cells). §4.6 marks VD-V40-04-4 fixed. §4.8 lists every `VD-V42-*` item with status. §5 adds the v4.2 addendum, items (12)–(16).
>
> **v4.3 change (package E, 2026-10-13):** the accessibility pass (guide v0.4 §26.4; upgrade guide V1 unchanged) adds landmarks, dialog semantics, focus move / trap / return, icon-button names, an `aria-live` Activity list and a reduced-motion rule; nothing visible changed. §3 adds OWNER_DECISIONs VD-V43-X-1 (mute ink contrast), VD-V43-X-2 (tablet layout) and VD-V43-X-3 (heading hierarchy); §4.9 lists every VD-V43 item. No AN-BE id changed, no new AN-BE id and no Backend request addendum: accessibility is frontend (§5).
>
> **v4.4 change (docs package E, 2026-10-13):** three cold-read reviews (R1 01–03, R2 04–06, R3 cross-screen + docs; 80 findings; review reports in the scratchpad, not shipped) led to hi-fi consistency fixes only (`fix44.py`, 78 asserted replacements, plus a radio `title` and six `aria-label`s). §3 adds OWNER_DECISION VD-V44-02-1; §4.10 lists every VD-V44 item and corrects six older rows; §5 has no new item. No AN-BE id changed.
>
> **v4.5 (Fable, 2026-10-14):** double-check of the upgrade guide V1 against the hi-fi; `01_IA_AND_WIRING.md` §14.1 closes the guide subsections that had no matrix row. No new OWNER_DECISION, no new VD-*, no backend item.
>
> **v5.0 (docs package E, 2026-10-16):** the pack adopts guide v1.1 (`upgrade/ai_native_loop/AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md`, sha256 `be754e69b7a53935`). New §6 is the index EXISTING / EXTEND / NEW / OPTIONAL per capability (guide §9.2, §11.2, §14.1, §14.6), and new §7 the Backend request v5.0: an outline of the seven backend documents of guide §25.3 plus the §14.6 gates and the §27.10 fixtures, for codex to write (no backend text here). §3 adds the OWNER item VD-V50-X-11 and the standing decision VD-V50-X-10, and marks the word-budget OWNER_DECISIONs closed by VD-V50-X-6; new §4.11 lists every VD-V50 id with the status Fable assigned and the closures of older ids (VD-F01-1, VD-F01-2, VD-F02-1, VD-F04-2, VD-F04-5, VD-F05-4 narrowed, V2-R5, VD-V33-01-3, VD-V40-06-2, word budgets); the status cells of those older rows carry the same note. AN-BE ids are not renumbered (guide §9.2). The flow specs cited in §4.5 were merged into the screen specs and removed (history at git `839d7da`).
>
> **v2 change:** AN-BE ids are no longer on screens 01–06 (B4 amendment). The mapping below comes from each spec's §7 Source basis. 00's backlog view is the only screen that shows AN-BE ids; its "screens" column is kept by hand (see `00_README.md` §11 and E2-2).
>
> 2026-10-22 · V1.1 ownership update (thanhvuong) · L5 owner note, §1 owner columns and AN-BE-11…14 [ĐỀ XUẤT], §2 status at the baseline `7818d563`, §3 V1.1 status column, §4.5 and §4.11 notes, §5 owner tags and notes, §6 V11 status and owner columns, §7 lead and block owners.

## 1. AN-BE-01…10 → screens / tweaks

| Id | Need (guide §18) | Hi-fi unlocked | Keeps QuantBT authority by | Screens · tweaks that depend on it (v2) | Owner V1.1 | Category | ANX |
|---|---|---|---|---|---|---|---|
| AN-BE-01 | Preview of source/helpers on the same loader, bounded sandbox, returns target/series | Add / Update to chart; candidate preview | no separate account / PnL | **01** `template` (`Preview — not a QuantBT result`, `market only`; target `not computed`) · **02** all (study + target panes) · **03** `clean` (baseline dotted + candidate dashed), `problems` (last-good `stale · from dr_0002`) · **04** all (1.1.0 preview, Target preview `proposed`) · **05** both (Target preview `proposed`) · **06** both (parent + child) | T | T_IN_SCOPE | ANX-03 (E1), ANX-04 (preview) |
| AN-BE-02 | UX probe through the existing fixed recipe; shortcut only if full binding / receipt is kept | check timing / sizing before search | results still come from a QuantBT run | **04** all (Experiment card `#1 probe p17`) | T | T_IN_SCOPE | ANX-05 |
| AN-BE-03 | Open imported routes per §4.7 and qualification | SL/TP, intrabar, orders when admitted | the UI never loosens the contract | **00** `capability` (`route opening · proposed`, `PROFILE_NOT_OPENED`, `Delta built-in only`) · 01–06 route chip shows only today's admitted route · docs only on 01, 04 (capability rows cut) | Q | OPTIONAL_DISABLED | none in core; typed capability display ANX-00/01 |
| AN-BE-04 | Approved arithmetic helpers, if needed | richer indicators | same version / semantics in preview and executor | 00 `backlog`; v3.2 / v3.3 **01–06** Tools `Library` and Library dialog nav `Library` render `portal library · NOT_AVAILABLE · helpers come from the alpha source` until this item exists | Q | OPTIONAL_DISABLED | none in core |
| AN-BE-05 | Agent backend runs under the existing actor / session; delegation / MCP reviewed separately | chat that acts, with approval and clear permissions | no credential in prompt; no impersonation | **01** both · **02** all · **04** all · **06** both (agent panel acts under the user's session) | T | T_IN_SCOPE | ANX-01 |
| AN-BE-06 | Bars / viewport data contract + dataset binding + warmup / gaps | candles, pan / zoom, replay cursor | same pipeline / revision as research | **01** `empty` (catalog chooses data, not candles), `template` (fixture bars) · **02** `ask-region` (selection by bar reference `#456 → #551`) · **05** `historical` (declared window band aligned to the run) | T | T_IN_SCOPE | ANX-03 |
| AN-BE-07 | Plot Binding + source mapping + chart patches; trace as an advanced part | Plot this, explain bar, undo, overlay / pane | display metadata never changes the v1 output contract | **02** all (study layers bound to helpers; `ask-region` condition trace `NOT_PUBLISHED`) · **03** `clean` (`vol_gate` rebinds to `vol_len`, dashed patch) · **04** all · **05** both (Target preview) · **06** both · docs only on 01 ("helpers need a binding") | T | T_IN_SCOPE | ANX-04 |
| AN-BE-08 | Detailed read projection for QuantBT events when the source has data | exact markers / inspector, pagination | never infer fills from target / equity | **05** both (QuantBT layer group `proposed`; `equity / folds` `NOT_PUBLISHED` / `hidden · 409`); marker legend docs only | T (+Q) | T_IN_SCOPE | ANX-07 |
| AN-BE-09 | Task / checkpoint / provider adapter + typed activity | continuous chat, reconnect, diff / approval cards | tool gateway reuses the original APIs; no duplicate submit | **01** both (brief, `Pin to session`, activity) · **02** all (Source / Chart change, Apply, `Undo to dr_0001`) · **03** both (Source change cards, version-reuse warning, `blocked by contract`) · **04** all (Experiment card, activity, `Stop agent`) · **05** both (Evidence finding card, `results available`) · **06** both (child draft, draft history nodes) | T (+P) | T_IN_SCOPE | ANX-01 |
| AN-BE-10 | Evidence / context retrieval + decision memory; MCP adapter when opened | learn from runs, cite findings, external context | ACL; correct lane / revision / cutoff; never upgrade a claim | **05** `historical` (Evidence finding), `current-source` (refuses to carry the finding across lanes) · docs only on 06 (`learned from run_p17_probe_7f2a · lane historical · revision p13h1_…`) | T | T_IN_SCOPE | ANX-02, ANX-07 |

**v3.2 / v3.3 notes (E5; no AN-BE id added or renumbered):**
- **Workspace picker** (01–06): the list is `GET /research/alphas?workspace_id=` + version options ([ĐỀ XUẤT], docs only). Registered versions are existing alpha data. Drafts `dr_*` are AN-BE-09 workspace drafts, and no existing endpoint returns them. The ask is the Backend request item (5) in `04_PORTAL_WIRING.md` §6; switching rule = VD-V32-X-1.
- **Library dialog `From source` / Tools `Library`**: helpers come from the AST of the alpha source (guide §2.3); drawing them needs the plot binding (AN-BE-07) and the preview (AN-BE-01). The approved helper library is AN-BE-04 (OD-3), so the `Portal library` nav stays `NOT_AVAILABLE` until AN-BE-04.
- **Chart shell**: the Symbol popover and the TF menu read the existing dataset catalog (K15: `catalog-v2`, `…/symbols`, `…/bar-metadata`). Candles per viewport, the range bar and `Go to` are AN-BE-06. The drawing rail is the Sketch layer (`chart.annotate`, AN-BE-07). 05 `Replay` points at the existing Run Progress / execute replay; no new endpoint.
- **Agent panel**: `Stop agent` / `Resume`, the provider error row and the `provider` / `policy` rows are AN-BE-09 (task + provider adapter) under AN-BE-05; the admitted-provider policy has no field yet (06 `Switch provider` disabled). The 05 critic message and its Activity row are AN-BE-09 typed activity.
- **06 `version_note`** is the existing contract field the guide names; it carries the hypothesis (OD-2 keeps route intent there until contract v2).

**v4.0 notes (E6; AN-BE ids not renumbered).** The `agent` tweaks need the following; all [ĐỀ XUẤT], none approved or built:
- **AN-BE-09** (task / checkpoint / typed activity) carries the agent task state: the §19.3 Activity labels, the five controls `Stop agent · Pause · Steer · Resume · Branch` (upgrade guide V1 §8.4; `cancel run` stays `NOT_AVAILABLE` unless a real cancel contract exists), the per-task budget counters and the approval batch (one approval per plan, bound to the plan digest). Screens: 01–06 `agent`.
- **AN-BE-10** (evidence / context retrieval, decision memory) carries the Alpha Research Profile (06 Context `core idea · invariants · decisions`), the explicit research relations (06 `relations`, 05 `tested_by_run`) and the research capsule `cap_0001` (refs only). Screens: 05, 06 `agent`.
- **AN-BE-01** (bounded preview sandbox) is extended to the E1 scratchpad analysis of upgrade guide V1 §5.1: 02 `agent` `an_0007` (artifact, code, receipt, usage). Guide V1 §16.4 files the scratchpad *jobs* (queue, accounting) under AN-BE-09 and keeps AN-BE-01 for bounded validation; both ids are cited, codex decides the split.
- **AN-BE-02** (UX probe through the fixed recipe) is the E3 probe; inside a batch it is the candidate node (04 `agent` `1 new run · vol_len 24 · probe p17`) and 03's `experiments.prepare`.
- **AN-BE-05** (agent under the user's session) covers the session for every agent tool call; no credential in prompt.
- **Upgrade guide V1 §16.4** maps the upgrade onto the existing AN-BE-01…10 as extensions ("do not change the AN-BE ids v3.6 uses to trace coverage"). The four items below are new *capabilities* inside those groups; they stay `AN-BE-NEW (codex to number)` so codex decides whether each becomes its own id or a sub-item of the group named in brackets:
  - `AN-BE-NEW (codex to number)` **experiment compiler / plan digest approval** (§16.4 group AN-BE-02; approval record AN-BE-09): `ai_native.experiment-plan.proposed.v1`, `READY_TO_APPROVE`, comparability code, `approval_binding = plan digest`, `expires_at`, plan revision on scope growth (guide V1 §7.2, §7.3, §8.2). Screen: 04 `agent`. V1.1 proposal: AN-BE-11 [ĐỀ XUẤT], owner T, per OWNERSHIP_AND_GAPS §2.
  - `AN-BE-NEW (codex to number)` **resource governor** (§16.4 group AN-BE-09 resource accounting): compute budget (heavy slots, new runs, cpu) and model budget (tokens in / out, tool rounds), fair queue position (guide V1 §14.5). Screens: 01–06 Context, 04 Budget summary. V1.1 proposal: AN-BE-12 [ĐỀ XUẤT], owner T (+Q), per OWNERSHIP_AND_GAPS §2.
  - `AN-BE-NEW (codex to number)` **exposure ledger** (§16.4 group AN-BE-10 memory / exposure): per research branch, what was read (retrospective, one-touch, holdout untouched), carried on Branch (guide V1 §11.3). Screens: 01–06 Context `exposure`. V1.1 proposal: AN-BE-13 [ĐỀ XUẤT], owner T, per OWNERSHIP_AND_GAPS §2.
  - `AN-BE-NEW (codex to number)` **tools envelope** (no §16.4 group; spans AN-BE-09 / AN-BE-10): business tool catalog (`analysis.execute`, `market.find_episodes`, `experiments.prepare`, `experiments.request_execution`, `research.record_finding`) and the response envelope with `task_id · idempotency_key · budget_ref · exposure_ref` and usage receipts (guide V1 §17.1, §17.2). Screens: 01–06 Actions titles and usage rows. V1.1 proposal: AN-BE-14 [ĐỀ XUẤT] or AN-BE-09 sub-item, owner T (+P), per OWNERSHIP_AND_GAPS §2.
- Every usage figure on screen is example telemetry (`example · not measured`); every count on 02 is fixture arithmetic [SUY RA]. Neither is a backend value.

**v4.1 notes (package E; AN-BE ids not renumbered, no new `AN-BE-NEW`).** The `recover` tweaks need the following; all [ĐỀ XUẤT], none approved or built:
- **Reconcile and command key** → **AN-BE-02** (probe through the fixed recipe) plus the existing `AN-BE-NEW (codex to number)` **experiment compiler**: 04 `recover` `submit outcome unknown` (`request sent 14:32Z · reconciling`) needs an idempotent command key on the run request and a read that answers whether the run exists before any retry (upgrade guide V1 §13.2); `OUTCOME_UNKNOWN` is not a failed submit and `SKIPPED` (05 `node B w1 · SKIPPED · binding failure · no evidence`) is not a failed run (§13.1). Approval expiry is checked before `Run the rest` dispatches (§13.4). Backend request item (8).
- **Quota / resource** → **AN-BE-09** (with the `AN-BE-NEW` resource governor): 04 `quota limited · preflight · 8 of 8 · TTL 10 min` keeps the plan and allows one retry when a manifest expires, no automatic loop (§13.3); `waiting for resource` names the heavy slot holder. Estimate vs usage receipt (02 `estimate` / `usage`, 04 Budget summary `estimate`) is item (9).
- **Provider error at review** → **AN-BE-09** (task + provider adapter): 01 `provider unavailable` (turn not produced) and 05 `provider unavailable` + `review pending` (engine evidence persisted, review turn not produced, `Retry review` with no compute, §12.2). Item (7).
- **Profile strengths, superseded decisions, capsule export** → **AN-BE-10**: 06 `recover` Context `strengths`, card rows `supersedes` / `protect` / `grant`, `cap_0002` with `2 refs redacted` under an export policy (§9.1, §8.1, §18.4, App B). Item (11).
- **Sandbox timeout, truncation, rerun** → **AN-BE-09** scratchpad jobs (AN-BE-01 keeps bounded validation, as in v4.0): 02 `analysis timed out` (wall limit, nothing returned), `output truncated` (cap 8, `next cursor available`), `Rerun · same binding` (new revision, old output kept, §5.4). Item (9).
- Comparability with a difference list (03 `NOT_COMPARABLE`, `differs` / `same` / `confounded by`) stays under the experiment compiler `AN-BE-NEW`. Item (10).

**v4.2 notes (package E; AN-BE ids not renumbered, no new `AN-BE-NEW`).** The Details drawer and the other v4.2 additions need the following; all [ĐỀ XUẤT], none approved or built:
- **Receipts by lane** → **AN-BE-02** (probe / run receipts through the fixed recipe) with the lane of each receipt: drawer `receipts` rows in the `scratchpad lane` (02), `preview lane` (03), `run lane` (04, 05), `evidence lane` and `research memory` (05, 06), each with a read-only `open ›` whose target is a registry / resolver route, never a model-made href (`04_PORTAL_WIRING.md` §4). Item (12).
- **Tools-called audit** → **AN-BE-09** (task, typed activity): drawer `audit` rows `tools called` (step · short tool label · outcome · usage; tool names only in titles), `approvals`, `transitions`, `model turns` (upgrade guide V1 §19.3: tools called, not a thought transcript). Item (13).
- **Binding digest / snapshot / cutoff** → **AN-BE-01** (preview binding: source digest, bars) and **AN-BE-05** (session-scoped binding the agent acts under): drawer `binding` rows `alpha` · `source` · `data` · `snapshot` · `cutoff` · `clock` · `engine` · `exposure`; unresolved values are typed (`NOT_RESOLVED`), never blank (upgrade guide V1 §19.2). Item (14).
- **Context pack + event study** → **AN-BE-09** scratchpad jobs plus **AN-BE-06** candle context (upgrade guide V1 §16.4 maps "candle context, snapshot / range read, episode query input" to AN-BE-06). The brief named an existing `AN-BE-NEW` candle reader from v4.0; the v4.0 notes list four `AN-BE-NEW` candidates (experiment compiler, resource governor, exposure ledger, tools envelope) and no candle reader, so none is invented here: 02 `agent` Expand `context pack · three layers · structured data, never a screenshot` and the event study with `censored` / `overlapping` counts (upgrade guide V1 §6.1, §6.5). Item (15).
- **Grant** (04 drawer section, every field `NOT_GRANTED`, `delegated research` `NOT_ENABLED`) → later phase, feature flag (upgrade guide V1 §8.3); no AN-BE id and no request now. The shape is drawn so the absence is visible.
- **Profile evidence state** (06 drawer: observations with refs and scope, hypotheses with rivals and refutation, decisions, strengths, invariants with provenance) → **AN-BE-10**; with the comparability difference for `CONFOUNDED` (05 `pair`) and `INSUFFICIENT_BINDING` (04 rev 3), which stays under the experiment compiler `AN-BE-NEW`. Item (16).
- `fetching context` `retrieval skipped` / `retrieval · profile + 2 findings` → AN-BE-09 activity detail + AN-BE-10 retrieval (upgrade guide V1 §1.2, §9.3); covered by item (13) and v4.0 item (4).
- No new `AN-BE-NEW` is needed: every v4.2 need fits an existing id or an existing `AN-BE-NEW` candidate.

Order from the guide (§18): first one complete path source → plots → chart interaction (AN-BE-01, 06, 07); then agent plus QuantBT probe / evidence (05, 09, 02, 08, 10); then external MCP, trace and route opening (03, 10 adapter, 07 trace, 04).

Handoff must be checkable (§18):
- the same bar, inputs and source give the same target, and pan does not change it;
- an edited source marks the old preview stale;
- Apply never overwrites a registered version;
- a marker never turns a target into a fill;
- runs go through the existing gate;
- evidence never mixes lane or revision;
- reconnect never creates a duplicate run;
- permission and quota have UI states.

v2 said "the hi-fi draws each of these". The v3.1 coverage matrix (`01_IA_AND_WIRING.md` §13, rows H1–H9) is stricter: H1 (same target) is DRAWN_PARTIAL and H2 (pan never changes overlapping bars) is NOT_DRAWN, because both are backend parity tests (AN-BE-01, AN-BE-06); H3–H9 are DRAWN.

## 2. Existing endpoints the hi-fi relies on ([ĐÃ KIỂM], no new backend)

Details: `02_SOURCE_BASIS.md` K08–K38.

V1.1: the column `Status at baseline 7818d563` was read from the openapi contracts of that commit, not from a running cell; the pre-baseline read at `d3d99f26` did not show `catalog-v2`, `symbols`, `bar-metadata`, `version-options` or `setup-options`, the baseline does.

| Area | Endpoints | Screens (v2) | Status at baseline 7818d563 |
|---|---|---|---|
| Datasets | `GET /api/v1/research/datasets/catalog-v2` · `…/symbols` · `…/bar-metadata` | 01 | EXISTING_CONFIRMED: `7818d563:packages/contracts/openapi/research-dataset-index.openapi.json:11` researchDatasetCatalogGetV2 · `:100` researchDatasetSymbolsGetV1 · `:249` researchDatasetBarMetadataGetV1 |
| Import | `POST /api/v1/research/alphas/import/parse` · `/import/gates` · `/import/register` | 02 (`gates · not run · Check in 03`), 03 (`Check candidate`), 04 (stage chips), 06 (`Register 1.2.0`) | EXISTING_CONFIRMED: `7818d563:packages/contracts/openapi/research-alpha-import.openapi.json:30` researchAlphaImportParseV1 · `:47` researchAlphaImportGatesV1 · `:65` researchAlphaImportRegisterV1 |
| Run setup | `GET /research/runs/version-options` · `/setup-options` · `POST /research/preflights` · `POST /research/runs` | 04 | EXISTING_CONFIRMED: `7818d563:packages/contracts/openapi/research-run-setup.openapi.json:11` researchRunVersionOptionsGetV1 · `:133` researchRunSetupOptionsGetV1 · `7818d563:packages/contracts/openapi/research-preflight.openapi.json:21` researchPreflightCreateV1 · `7818d563:packages/contracts/openapi/research-run-create.openapi.json:21` researchRunCreateV1 |
| Progress | `GET /research/runs/{id}/progress` · `/events` (SSE) · `/console` · `/requested-spec` | 04 (stage chip titles) | EXISTING_CONFIRMED: `7818d563:packages/contracts/openapi/research-progress.openapi.json:13` researchProgressGetV1 · `:26` researchProgressStreamV1 · `:50` researchProgressConsoleGetV1 · `:64` researchRunRequestedSpecGetV1 |
| Evidence | `GET /quantbt/runs/{id}/evidence` · `…/execute/replay` · `GET /research/alphas/{alphaId}/lineage` | 05, 06 | EXISTING_CONFIRMED: `7818d563:packages/contracts/openapi/research-evidence.openapi.json:13` researchEvidenceHubGetV1 · `7818d563:packages/contracts/openapi/research-replay.openapi.json:13` researchReplayDetailGetV1 · `7818d563:packages/contracts/openapi/research-attempt-lineage.openapi.json:21` researchAttemptLineageGetV1 |
| Compare | `GET /research/alphas/{alphaId}/compare` | docs only in v2 (05 Compare link cut) | EXISTING_CONFIRMED: `7818d563:packages/contracts/openapi/research-compare.openapi.json:13` researchCompareGetV1 |

## 3. OWNER_DECISION (guide V1 §10.4; in guide v1.1 the owner items live in §2.2, §9.3, §16.3, §18.2, §24; the OD ids are kept)

v2: the owner decisions are **off screen** (VDR-D1). They live here and in `docs/screens/00_loop_map.md` §3.

| # | OWNER_DECISION | Guide | Linked AN-BE | How the hi-fi renders it today | Screens affected | V1.1 status |
|---|---|---|---|---|---|---|
| OD-1 | Agent authentication: user session, narrow delegated token, or MCP | §10.4.1, §9.3 | AN-BE-05 | agent acts in the user's session; every gate is a user click on the header CTA | all agent panels (01–06) | V11 §13.1 |
| OD-2 | Order of opening routes for imported (bracket / stop-TP first or orders first) and contract v2 | §10.4.2, §4.7 | AN-BE-03 | 00 capability: `PROFILE_NOT_OPENED` / `Delta built-in only`, typed; `route opening · proposed`; intent in `version_note` until v2 | 00 `capability` | Bobby decides |
| OD-3 | Whether an approved arithmetic helper set enters the grammar | §10.4.3 | AN-BE-04 | the grammar stays as §4.3 (no import); 03's fix uses `**`, not a helper (VD-03-4); v3.2 / v3.3 Library shows `portal library · NOT_AVAILABLE · helpers come from the alpha source` | 00 `backlog`; 01–06 Tools `Library`, Library dialog | Bobby decides |
| OD-4 | Preview on the server or in the browser (A vs B, §2.2) | §10.4.4, §2.2 | AN-BE-01 | the hi-fi computes preview series with a JS port over fixture bars **for illustration only**; this is not a decision | 01–06 | V11 §8.1 server-side |
| OD-5 | Symbol / timeframe scope for the first version | §10.4.5 | AN-BE-06 | only BTCUSDT enabled (receipted); 1h / 4h / 1d; ETHUSDT / SOLUSDT disabled `built-in only`; v3.3 Symbol popover adds `vn-stock-daily` `IMPORTED_SOURCE_PROFILE_UNQUALIFIED`, TF menu enables only `1h 4h 1d` (others `not published for imported alphas`) | 01 `empty`; v3.2 Market chips and v3.3 toolbar 01–06; superseded in v5.0 by VD-V50-01-1: every dataset readable for E1 analysis, imported-execution admission shown apart (01 `E1 read` chip) | T for E1 read, Bobby for execution scope |
| OD-6 | Who owns AI Native Loop on the backend (codex?) and frontend | §10.4.6 | all | not on screen; affects handoff | — | V11 §2.1 |
| VD-V40-X-1 (closed v5.0, measurement only: VD-V50-X-6) | Word caps for the `agent` tweak: accept it as a long-form demo with measured values recorded (upgrade guide V1 §19.1: the v3.6 cap is not a runtime cap), or cut 02 / 04 to the proposed ≤ 480 closed / ≤ 760 Expand / ≤ 35 Actions | upgrade guide V1 §19.1 | — | measured (AUDIT-v40): closed 01 371 · 02 **498** · 03 435 · 04 **522** · 05 476 · 06 432; Expand open 01 519 · 02 **805** · 03 711 · 04 **860** · 05 688 · 06 620; Actions popover 36 words on every screen (mandated copy). Cheapest cuts if refused: 02 third message second sentence and `selection` row; 04 Budget summary `level` / `authority` rows and message 4 second sentence. Fable recommends accept (stories §20.2 / §20.3 need those rows) | 02, 04 (caps); 01–06 (Actions) | closed v5.0, unchanged |
| VD-V40-X-2 | Whether the compute-level labels `E0 … E5` stay visible on workspace screens or move to `title` / docs (they are product vocabulary of upgrade guide V1 §4.1, not citations) | upgrade guide V1 §4.1, §4.2 | AN-BE-09 | card / Context `level` rows show `E0 · read-back` (01), `E1 · exploratory analysis` (02), `E2 · semantics check` (03), `E4 · mini batch` (04–06); `E3` / `E5` only on 00 | 01–06 `agent`, 00 `ladder` | T · V11 answers: §16.3 presentation-only, T closes |
| VD-V40-X-3 | Whether 00 `ladder` may show guide V1 F-codes (F01–F14) and phase codes (ANX-00…09) on screen; the v2 rule keeps citations and ids off screen except AN-BE in 00 `backlog` | upgrade guide V1 §2, §22 | — | 00 `ladder` shows both code sets in the Feature map and Phases tables; 01–06 show none (package D id grep) | 00 `ladder` | T · V11 answers: 00 ladder is a fixture view, not shipped |
| VD-V41-X-1 (closed v5.0, measurement only: VD-V50-X-6) | Word budget for the `recover` tweak: accept the measured values as the v4.1 baseline and keep ≤ 480 closed / ≤ 760 Expand open as a guard for v4.2+, or cut to the guard now | upgrade guide V1 §19.1 | — | measured (AUDIT-v41, built-in browser, `[data-portal-content]`): closed 00 `errors` 299 · 01 382 · 02 **540** · 03 **519** · 04 **607** · 05 **530** · 06 472; Expand open 01 551 · 02 **816** · 03 740 · 04 **1005** (panel alone 398) · 05 **806** · 06 735. Fable recommends accept (each error message must say what ran, what did not and the next action). Cheapest cuts if refused: 04 drop `level` / `authority` on the message-5 card (−7) and the second sentence of message 3 (−11); 05 drop `Next: retry the review, not the runs.` (−7; it is the only visible next-action wording of message 2); 02 / 03 trim the second sentence of the error message | 02, 03, 04, 05 (`recover`) | closed v5.0, unchanged |
| VD-V42-X-1 (closed v5.0, measurement only: VD-V50-X-6) | Word budget after the details pass: accept the AUDIT-v42 values as the v4.2 baseline (closed, Expand open, and the drawer as a third measured state), or cut to the ≤ 480 closed / ≤ 760 Expand guard; includes the ruling asked by package C (item 11): the new closed card rows on 05 (`pair`) and 06 (`escalation`) against PLAN D9 (new closed words only on 01 and 02) | upgrade guide V1 §19.1 | — | measured (AUDIT-v42, `[data-portal-content]`, 1680×1000): `agent` closed 01 **419** (v4.1 372) · 02 **545** (499; re-measured v4.3; the v4.2 figure 549 was a measurement artefact) · 03 **518** · 04 **523** (522) · 05 479 · 06 443 (435); `recover` closed 01 382 · 02 **540** · 03 **519** · 04 **611** (607) · 05 **529** (521) · 06 472; Expand open `agent` 667 / **1107** (805) / **794** / **861** / 691 / 639, `recover` 551 / **816** / 609 / **1014** / **813** / 735; drawer alone `agent` 54 / 114 / 111 / 153 / 150 / 176, `recover` 57 / 126 / 121 / 188 / 202 / 211; 00 `ladder` 342 · `errors` 299. The +8 on 05 `recover` and 06 `agent` are the `pair` / `escalation` rows (package C followed its brief; PLAN D9 said 01 / 02 only). Bold = over the guard. The drawer is opened on demand and closes Expand, so it is not added to the closed count | 01–06 (`agent`, `recover`) | closed v5.0, unchanged |
| VD-V42-X-2 | 01 `agent`: the drawer audit row `tools called` reads `0 · free discussion`, while Context `model` reads `1.2k in · 0.3k out · 1 tool round`; keep both (a model tool round is not a business tool call), reword one, or align the counts | upgrade guide V1 §19.3, §14.5 | AN-BE-09 | both drawn as above in 01 `agent` (package A item 2) | 01 `agent` | T · T closes: keep both counts, label tool round vs business tool call |
| VD-V42-02-1 | Forward-return cells of the 02 event study: keep `synthetic · not shown` (faint, title `fixture bars carry no market meaning · owner decision pending`), or show the arithmetic on fixture bars with a synthetic label | upgrade guide V1 §6.5 | AN-BE-09, AN-BE-06 | the three `forward return` cells read `synthetic · not shown`; events / censored / overlapping are computed counts | 02 `agent` Expand | T · T closes: real data at ANX-03, no synthetic metric shipped |
| VD-V43-X-1 | Contrast of the mute ink: `#939db0` fails WCAG AA for text at every size the pack uses it (captions 9.5–11 px, row keys, the `Esc` hint, grey chips): 2.73 on white `#ffffff`, 2.59 on paper `#faf9f5`, 2.44 on paper-2 `#f4f2ec`, 2.29 on teal-soft `#e2edf0` (AA text 4.5, large text / UI 3.0). Options: a darker mute token in Fund Paper, or mute reserved for non-essential decoration. The token authority is Fund Paper (U02), not the pack | guide v0.4 §26.4 | — | tokens unchanged (CLAUDE.md: no raw colour outside documented tokens); ink `#1c2532`, ink-soft `#4e5a6e` and teal `#0f4c5c` pass on all four backgrounds (AUDIT-v43 contrast table) | 00–06 (faint captions, keys, typed absences, grey chips) | Q · Bobby decides |
| VD-V43-X-2 | Tablet layout of guide v0.4 §26.3 (collapsed rail, drawer overlay, charts stacked full width) is not drawn; the hi-fi is desktop 1680 by design | guide v0.4 §26.3 | — | measured only, no layout change (AUDIT-v43): 01 and 04 at 1280 × 900 and 1440 × 900 have no horizontal overflow, content column 1032 / 1192 px; the flex columns shrink, the chart keeps its minimum and the conversation column narrows | 01–06 | T · T closes |
| VD-V43-X-3 | Heading hierarchy: screen titles and card titles are spans, not `h1`–`h3`. Proposal: when mounted, the shell owns the page heading; `h1` = screen name in the shell, `h2` = pane titles | guide v0.4 §26.4 | — | landmarks drawn (banner / navigation / main); no heading element in 00–06 | 00–06 | T (+Q) · T closes pane headings; shell h1 stays Bobby |
| VD-V44-02-1 | 02 `example` thread: the message pins `@selected-range #456 → #551` while the chart and composer show no selection (the overlay is drawn in `ask-region` only). Options: draw the overlay in `example` (the range base changes the candidate preview path), or drop the chip from the message | upgrade guide V1 §6.1 (context by bar reference) | — | message chip `@selected-range #456 → #551` drawn; no overlay, no composer chip in `example` (R1 #8) | 02 `example` | T · T closes: example tweak is demo-only |
| VD-V50-X-11 | Journey cards open cold (`AVAILABLE`); `requires_run` only on actions that need a run (guide v1.1 §8.3); descriptor change for `ai-native-next` (and `ai-native-read` if E1-only readouts are wanted). Includes VD-V50-05-6 (package C, `requires_run false` for 05) and VD-V50-PW-2. Status: OWNER + CODEX | guide v1.1 §8.3, §6.6, §6.7 | none (journey descriptor; `04_PORTAL_WIRING.md` §8.5) | `index.html` and `04_PORTAL_WIRING.md` §2 replicate the descriptor with `requires_run true` on `ai-native-read` and `ai-native-next`; the 05 / 06 specs state the cold entry with an in-screen picker as required behaviour | 05, 06, `index.html`; Backend request §7 item 20 | T (+Q) · V11 answers: §16.3 cold entry REQUIRED_BY_V11; descriptor patch request to Bobby if protected |
| VD-V50-X-12 | Branch base: `docs/ai-native-loop-hifi` was cut from `main` `3344aa8` (2026-10-13) while CLAUDE.md rule 7 and guide §24.1 expect feature branches from `dev`; the frontend does no rebase or merge (standing constraint). Also records that the display-timeframe badge of 01_IA §16.5 is not drawn | CLAUDE.md rule 7, guide §24.1, §4.4 | — | recorded P4; Bobby decides the merge target and whether a badge is wanted (OWNER_DECISION) | — | answered by START_RECEIPT: baseline `primus-origin/docs/research-loop-plan` @ `7818d563`, exception baseline not in `dev` |
| VD-V50-X-10 (standing decision) | `ink-mute` is not used for meaningful text in the hi-fi (guide v1.1 §8.5: meaningful text ≥ 4.5:1); the token value itself stays VD-V43-X-1 with Bobby. Decided by Vuong 2026-10-16 (PLAN-v50); status accepted (P2) | guide v1.1 §8.5, guide v0.4 §26.4 | none | v4.5 html still uses `ink-mute` on meaningful text; every spec §8.5 marks it DIVERGES; P2 moves that text to a passing ink token without changing tokens | 00–06 | unchanged; the token value stays with VD-V43-X-1, Q |

v5.0 note: the word-budget rows VD-V40-X-1, VD-V41-X-1, VD-V42-X-1 above (and VD-V33-X-1, VD-V36-02-1 in §4.5) are closed as "measurement only" by VD-V50-X-6 (guide v1.1 §8.4, §18.2: no runtime word or layer cap); their measured values stay as the audit record. CODEX items of v5.0 (VD-V50-00-1, 01-1, 01-3, 03-6, 04-1, 04-2, 04-4 and the codex part of X-11) are in §7, not in this table.

## 4. VISUAL_DECISION_REQUIRED

Status values:
- `accepted`: kept by the Fable audit; the owner should confirm.
- `fixed (E2)`: changed in package E2.
- `resolved`: overtaken by a later decision or by the v2 revision.
- `open`: found and not changed (outside the finder's edit scope, or needs an owner call).

### 4.1 v2 RULES amendments and audit decisions (logged as VISUAL_DECISION)

| Id | Rule | v1 rule | v2 decision (Fable, PLAN-v2 / AUDIT-v2) | Status |
|---|---|---|---|---|
| V2-R1 | B4 source basis | every footer lists which on-screen facts are `[ĐÃ KIỂM]` / `[SUY RA]` / `[ĐỀ XUẤT]`; backend gaps carry `AN-BE-xx` on screen | source basis moves **off screen** into `docs/screens/NN_*.md` §7 and `02_SOURCE_BASIS.md`; footer shows one link `source basis → docs/screens/NN_<slug>.md`; evidence labels stay verbatim in docs only; AN-BE ids only on 00 backlog | accepted |
| V2-R2 | B8 [SUY RA] | shown with the bracketed label | shown with a small hollow chip `inferred`, e.g. `SAME_CLOSE · inferred`, `notional unit · not measured · inferred` | accepted |
| V2-R3 | B9 [ĐỀ XUẤT] | marked with the AN-BE id | shown with a small hollow chip `proposed`; the AN-BE id goes to docs | accepted |
| V2-R4 | B2 Vietnamese label | `Preview — chưa phải kết quả QuantBT` once in the footer legend | Vietnamese form appears in `docs/00_README.md` only; footers keep the English `Preview — not a QuantBT result` | accepted |
| V2-R5 | one primary CTA | — | composer `Send` keeps the kit `btn primary` style (two `.btn.primary` in the DOM); the header CTA is the only gate; audit counts it by `primaryClick` | accepted · **v5.0:** superseded by guide v1.1 §6.2 (no single gate; §4.11) |
| V2-R6 | activity states | 9 labels | `preview ready` sub-state kept (02 `applied`) | accepted |
| V2-R7 | dock height | freeze 300 px | per-step docks; audit text says "dock heights 220–236", as built 01 300 · 02 300 · 03 272 · 04 220 · 05 220 · 06 236 (see E2-4) | accepted, wording open |
| V2-R8 | story mapping | v1: 02 Chart change, 03 Source change | 02 applies the dr_0002 Source change → 03 checks gates on the candidate → 04 runs | accepted |

### 4.2 v2 package items

| Id | Screen(s) | Item | Status |
|---|---|---|---|
| VD-A1 | 02, 03 | 02 carries the dr_0002 Source change (per brief A.md); 03 starts from candidate dr_0002 and checks gates. Flow: 02 apply → 03 check → 04 run (V2-R8) | accepted |
| VD-A2 | 02 | `ask-region` offers a Chart change with `Yes · switch to Build` (Ask never applies; Build applies) | accepted |
| VD-A3 | 02 | `preview ready` chip, carried from v1 (V2-R6) | accepted |
| VD-A4 | — | not described in the package-A report summary available to E2 (AUDIT-v2-notes lists A1–A3 and A5–A8) | open: confirm with package A whether an A4 item exists |
| VD-A5 | 01, 02 | cut content is kept in the specs (§6 / §7), not deleted | accepted |
| VD-A6 | 01 | Source tab shows a read-only excerpt (lines 4–15 of 49) instead of the full file; 04 / 05 do the same with an 11-line excerpt | accepted |
| VD-A7 | 01, 02 | in-card primary buttons are teal outline, not filled, so the header CTA is the only filled primary action (03, 04, 05 use the same outline) | accepted |
| VD-A8 | 01, 02 | one truncated value carries its full text in `title` | accepted |
| VD-03-1 | 03 | identity state text shortened (`CANDIDATE`, `CANDIDATE · 7/7`, `BLOCKED · gate 2`) so `example pins · not tuned` stays visible at 1680 | accepted (E2 measured 16 px headroom in `problems`) |
| VD-03-2 | 03 | baseline `mean_abs_return(slow 48)` pane-2 series removed (6-row Layers cap); baseline vs candidate stays in pane 3 (dotted vs dashed targets) | accepted |
| VD-03-3 | 03 | inspector `execution NOT_PUBLISHED`, Console and QuantBT Results typed absences cut; QuantBT layer group `none`; Inputs keeps `selected by QuantBT NOT_PUBLISHED` | accepted |
| VD-03-4 | 03 | fix row reads `remove line 3 import · math.sqrt(x) → x ** 0.5` (not "use the helper": the helper library is a proposal, RULES B9) | accepted |
| VD-C-1 | 05 | claim-rule one-liners moved to spec §7 (on screen: `claim_family NOT_PUBLISHED`, `certification NOT_PUBLISHED`) | accepted |
| VD-C-2 | 05 | execution facts (20000 · 3 · 2000 · 5 bp · 1 bp · funding off) moved to spec §7 | accepted |
| VD-C-3 | 05 | second P7 question and the critic line moved to spec §7 | accepted |
| VD-C-4 | 04 | Experiment #2 (search) card moved to spec §7 | accepted |
| VD-C-5 | 04, 00 | `intrabar_bracket / orders — PROFILE_NOT_OPENED for imported` removed from 04; 00 `capability` carries `PROFILE_NOT_OPENED` (other 9 routes) and `Delta built-in only` (incl. `intrabar_bracket`) | accepted |
| VD-C-6 | 04, 05 | two `.btn.primary` in the DOM (header CTA + composer Send), same as V2-R5 | accepted |
| VD-C-7 | 04, 05 (all) | disabled-CTA reason only in the `title` tooltip; the same fact is in words in the dock status or agent message | accepted |
| VDR-D1 | 00 | owner decisions moved to docs only (00 is a flow page; the OD list lives in §3 above) | accepted |
| VDR-D2 | 06 (+ 01–05 ids) | digests are illustrative: 1.0.0 `sha256:03bd222551a803c5` (first 16 hex of the STORY digest; the in-file `SOURCE` string hashes to `a8f48147…`, not `03bd2225…`); 1.1.0 `sha256:7c41e9a0…` (8 hex, STORY illustrative candidate); 1.2.0 `sha256:b58a1433291e6424` computed from the in-file `SRC_120` string. The real digests come from parse | accepted; documented in README §4, no fix now |
| VDR-D3 | 06 | cut the 409-immutable line, `supersedes null`, the critic note and the parent `PENDING_RUN_EVIDENCE` layer row (spec §3 / §7 keep them); `dr_0004 · no run · NOT_APPLICABLE` stays on screen | accepted |
| VDR-D4 | 06 | dock 236 px with tabs `Lineage · Diff` only (no `Alpha Editor — Python` / `QuantBT Results` tab on this step) | accepted |

### 4.3 E2 findings

| Id | Screen(s) | Item | Status |
|---|---|---|---|
| E2-1 | 02 | AUDIT-v2 F1: the identity line truncated `example pins · not tuned` in `proposal` (text 1317 px in a 1163 px box) and `applied` (1241 px); `ask-region` sat exactly at the edge (1163 px). State text shortened to `PROPOSAL` / `CANDIDATE` / `ASK` (proposal and applied now show the candidate `dr_0002 · 1.1.0`; the `dr_0001 → dr_0002` bump stays on the card and dock status). Now 1096 / 1103 / 983 px | **fixed (E2)** |
| E2-2 | 00 | the hand-kept backlog `SCREEN_DEPS` (last `deps.py` output over the v1 files) differs from the AN-BE ids in the v2 §7 tables: 05 lists `08 09 10` on 00 but §7 also cites `01 06 07`; 02's §7 cites `03` ("wider routes" beside the route chip), 00 does not. Extends v1 VD-E7 | open (00 outside E2 scope): add 05 to AN-BE-01 / 06 / 07 on 00, or accept |
| E2-3 | 04 | `quota` Results row `retry_after_seconds · 412` is an illustrative value without the word `illustrative` on screen (not a performance number) | open (04 outside E2 scope): add `illustrative` or show the field with a typed value |
| E2-4 | 01, 02, docs | specs 01 and 02 §2 say "320 px dock"; both files use `height:300px`. AUDIT-v2 calls the accepted dock range "220–236", but 01 / 02 are 300 and 03 is 272 | open: correct the spec wording; owner to confirm per-step docks (V2-R7) |
| E2-5 | 03 | `problems` identity line has 16 px headroom (1147 / 1163); any longer state text would truncate the mandated label again | open (watch) |
| E2-6 | 04, 05 | identity line shows `dr_0002 · 1.1.0 · DRAFT` (04) and `… · DRAFT · sealed` (05) for the registered version; the registered id `av_sma_regime_example_1_1_0` appears only in 04's register detail line | open (minor): consider `av_… · 1.1.0 · DRAFT` in the identity line |

### 4.4 v1 items with status after v2

| Id | Screen(s) | Item (v1) | Status after v2 |
|---|---|---|---|
| VD-A1 (v1) | 02 | `preview ready` sub-state | accepted; carried as v2 VD-A3 |
| VD-A2 (v1) | 02 | source line numbers 41–44, 49 in the ask-region answer | resolved: the long answer prose was cut; the diff shows old 5, 43, 44 |
| VD-A3 (v1) | 01, 02, 03 | fixture gate opens only at bar #146; target preview pane nearly flat | accepted (README §10) |
| VD-A4 (v1) | 02 | condition trace `NOT_PUBLISHED` instead of drawn | accepted (02 `ask-region` card row) |
| VD-A5 (v1) | 02 | `@selected-range` overlay fill is an rgba of the gold band token | accepted |
| VD-A6 (v1) | 01, 02 | `—` only for an unbound inspector value | accepted (not re-verified in v2; inspectors now use typed text such as `no data bound`, `hover a bar`) |
| VD-A7 (v1) | 01, 02 | header and chart strip wrap; activity chip on its own row | resolved: v2 two-row header, no wrap, activity chip in row 1 |
| VD-B1 | 03 | diff hunk count computed by LCS | accepted (`+5 −3 lines` banner) |
| VD-B2 | 03 | baseline target drawn solid | fixed in v1 package E (dotted `lineStyle: 1`) |
| VD-B3 | 03 | `import math` fails at gate 2 (labelled [SUY RA]) | accepted (S03) |
| VD-B4 | 03 | agent fix is 2 hunks, version left at 1.1.0 with the R9 warning | accepted |
| VD-B5 | 03 | `vol_len` preview 24 vs pin 48 | resolved (canonical `vol_len=24`) |
| VD-B6 | 03 | dr_0002 Apply receipt shown in `problems` | resolved by v2: the receipt row was cut; last-good dr_0002 is marked `stale` |
| VD-B7 | 03 | `Run with QuantBT` disabled in `clean` | resolved by v2: CTA `Check candidate` (enabled) → `Run with QuantBT` after 7/7 |
| VD-C1 | 04, 05 | `vol_len 24` | resolved (canonical) |
| VD-C2 / C3 | 04, 05 | activity on its own row; header wraps | resolved (v2 header) |
| VD-C4 | 04 | capability split one line per column | resolved: capability row deleted from 04 (route chip; split on 00) |
| VD-C6 | 05 | fixture 1680 bars (v4.4 spelling, VD-V44-X-4); dock 404 px | accepted (fixture kept); dock now 220 px |
| VD-C7 | 04, 05 | panes sized with `setStretchFactor` | accepted |
| VD-C8 / VD-E4 | 04, 05 | release-v1.1 files absent from this checkout; links 404 locally | open: verify on the release branch |
| VD-D1 | 06 | `vol_len` child grid 12–48 rendered as a re-declaration + bump to 1.2.0 | accepted |
| VD-D2 | 00 | backlog "screens" column generated by `deps.py` | resolved: `deps.py` obsolete in v2 (screens carry no AN-BE id); column kept by hand; see E2-2 |
| VD-D3 | 06 | header wraps, dock 354 px | resolved (v2 header; dock 236 px, VDR-D4) |
| VD-D4 | 06 | semantic diff stacked beside the unified diff | resolved: v2 6-line semantic diff block in the dock |
| VD-D5 | 06 | lineage nodes 1.0.0 / 1.2.0 from workspace draft history (AN-BE-09); `supersedes null` | accepted (`supersedes null` docs only, VDR-D3) |
| VD-LC | 01–06 | `lightweight-charts@5` unpinned | accepted; pin at handoff if reproducibility matters |
| VD-E1 | 03 | F1 legend wording | resolved: v2 replaced the legend row with strip chips `baseline dr_0001` (dotted swatch) / `candidate dr_0002` (dashed swatch) |
| VD-E2 | 00 | Loop Map title Newsreader 24px vs freeze 22px | open (still 24px in v2) |
| VD-E3 | 03–06 | dock heights / pane sizing vary from the freeze | superseded by V2-R7 / E2-4 |
| VD-E5 | 01–06 | activity chip tone not uniform for the same label | open (see `01_IA_AND_WIRING.md` §8) |
| VD-E6 | 03, 06 | composer `Stop` has no `title` | open (still true in v2) |
| VD-E7 | 05 | SPEC 05 cites AN-BE-06 but 00's backlog omits 05 | open; extended by E2-2 |
| VD-E8 | 04, 05 specs | `vol_len 48` discrepancy lines | resolved |

### 4.5 v3 items (portal wiring and flow specs)

Portal wiring decisions, copied from `04_PORTAL_WIRING.md` §5 (Fable). The full observed vs hi-fi columns stay there.

| Id | Item | Decision (04_PORTAL_WIRING §5) | Status |
|---|---|---|---|
| VD-W1 | `--ink-faint` real `#5f6b80` / `#5c6780` vs hi-fi `#939db0` | keep the hi-fi token set; mapping to real vars happens in U02. OWNER_DECISION if Bobby wants the real value now | accepted, owner to confirm |
| VD-W2 | `--line-strong` real `#c6c2b6` vs hi-fi `#c9c5ba` | keep; 3-unit difference, same role | accepted |
| VD-W3 | real rail is a drawer below 1024px | accept; mobile is out of scope for the workbench screens; index.html hides the rail below 1024 | accepted |
| VD-W4 | real topbar selects are live | accept static selects (hi-fi, no runtime theming) | accepted |
| VD-W5 | real h1 22px/300 vs 00 title 24px/300 | unchanged; same as VD-E2 | open (owner) |
| VD-W6 | RESEARCH_SCREEN card stroke | proposed cards dashed teal, never styled as shipped; legend on index.html | accepted |
| VD-W7 | real journey cards show the title only | proposed cards add one line and links; the real revision-6 card would show the title only | accepted |
| VD-W8 | real `← Run Library` header link | shown dead with the real route in `title`; `AI Native Loop →` added | accepted |
| VD-W9 | real breadcrumb `QuantBT Backtest` → `/research/quantbt` | links to `index.html` (the mounted Journey Map) | accepted |
| VD-W10 | real sidebar items are links | non-active items are spans with `data-route` + `title` | accepted |

Flow-spec decisions (`docs/flows/F0N_*.md` §12; the flow specs were merged into the screen specs in v5.0, history at `839d7da`). Status after package E3 (v5.0 closures noted in the status cells and in §4.11):

| Id | Flow | Item | Status |
|---|---|---|---|
| VD-F00-1 | F00 | no `← Journey` header nav on the hub | open |
| VD-F00-2 | F00 | hub breadcrumb has no step segment | open |
| VD-F00-3 | F00 | route chip needs `target_fragment view=capability` | open (codex) |
| VD-F00-4 | F00 | Engine Atlas endpoint not scanned → `AN-BE-NEW (codex to number)` | open (codex) · **v5.0:** closes once the Atlas endpoint is scanned (VD-V50-00-5, P3 check) · **V1.1:** closed: researchEngineAtlasGetV1 found at `7818d563:packages/contracts/openapi/research-foundation.openapi.json:114` |
| VD-F00-5 | F00 | `04_PORTAL_WIRING.md` §4 AN-BE ids differed from §1 | resolved (§4 reconciled 2026-10-08) |
| VD-F00-6 | F00 | screen spec 00 route predates D1 | resolved (E3: route row normalized) |
| VD-F01-1 | F01 | `Edit brief`, `Start blank`, `Blank file` are no-ops; blank start in scope? | open · **v5.0:** resolved by guide v1.1 §6.2 (Start blank / Use template create a workspace draft; P2 draws it; §4.11) |
| VD-F01-2 | F01 | must the pin precede F02, and where does it persist? | open · **v5.0:** resolved by guide v1.1 §6.2 (pin optional, persisted as a context revision; §4.11) |
| VD-F01-3 | F01 | §4 row 01 cited `/api/v1/data/*` and AN-BE-03 | resolved (§4 reconciled 2026-10-08; row 01 now cites the K15 catalog-v2 endpoints) |
| VD-F02-1 | F02 | no pinned `dr_0001`: route to F01 or show `NO DRAFT`? | open · **v5.0:** resolved by guide v1.1 §6.3 (cold entry: inline create / picker, chat usable; §4.11) |
| VD-F02-2 | F02 | `Reject`, `Undo to dr_0001`, `Yes · switch to Build`, `No` are no-ops | open |
| VD-F02-3 | F02 | §4 row 02 cited AN-BE-04 for the Source change | resolved (§4 reconciled 2026-10-08) |
| VD-F03-1 | F03 | `gate_result NOT_CHECKED` renders per gate as `NOT_RUN` | open |
| VD-F03-2 | F03 | confirm the real Gates-step labels (needs a portal Parse) | open |
| VD-F03-3 | F03 | screen spec §1 routes predate PLAN-v3 D1 (family: VD-F00-6, VD-F06-5) | resolved (E3: all seven route rows normalized; earlier values below) |
| VD-F03-4 | F03 | no on-screen `alpha_import` link (D2 hand-off shown on index.html) | open |
| VD-F04-1 | F04 | card `Review setup` targets release-v1.1 S02; portal target is New Run pre-bound | open (html, screen owner) |
| VD-F04-2 | F04 | who creates the preflight: `Review setup` or the CTA | open · **v5.0:** resolved by guide v1.1 §13.5 (JIT preflight by the dispatcher; VD-V50-04-3) |
| VD-F04-3 | F04 | New Run Context lists three alphas today; binding the sma av_ assumes F03 registered it | open |
| VD-F04-4 | F04 | Run Progress hands its cursor to Evidence Flow; the loop wants F05 first | open (owner) |
| VD-F04-5 | F04 | F04 §3 says a card without an alpha is `DEPENDENCY_REQUIRED`; 04_PORTAL_WIRING §2 and index.html keep every AI Native card `AVAILABLE` and show `alpha_id NOT_BOUND` | OWNER_DECISION (Bobby): pick one; the loser aligns · **v5.0:** resolved by guide v1.1 §6.5 / §8.3 (card `AVAILABLE`, action-level `DEPENDENCY_REQUIRED`; VD-V50-04-3) |
| VD-F05-1 | F05 | CTA targets release-v1.1 S04; run-bound deep link → `AN-BE-NEW (codex to number)` | open (codex) · **V1.1:** T resolver, Q only if the Evidence Flow route lacks a run parameter |
| VD-F05-2 | F05 | hub landing stage: Summary or Claim (`stage=claim`) | open |
| VD-F05-3 | F05 | `Open replay` targets release-v1.1 S08; portal target `execute_replay` via the picker | open |
| VD-F05-4 | F05 | typed-absence vocabulary (`NOT_RUN` / `NOT_ISSUED` vs `NOT_PUBLISHED` / `PENDING_RUN_EVIDENCE`) | open (codex) · **v5.0:** narrowed by guide v1.1 §11.6 (native values kept inside the C06 wrapper; codex keeps the vocabulary) |
| VD-F05-5 | F05 | `Next:` says `open evidence`, not "ask for the next idea" | open (html) |
| VD-F06-1 | F06 | `Activate · ADMIN only` rendered enabled (static `disabled` dropped by the runtime) | fixed 2026-10-08: `disabled="{{ true }}"`, verified in browser |
| VD-F06-2 | F06 | post-register state not drawn | resolved v5.0 P2 (`registered` view, VD-V50-06-5; status corrected P4) |
| VD-F06-3 | F06 | cold entry (`diff NOT_COMPUTED`) not drawn | open |
| VD-F06-4 | F06 | draft nodes need AN-BE-09 beside Attempt Lineage | open |
| VD-F06-5 | F06 | screen spec 06 route predates D1 | resolved (E3: route row normalized) |

Earlier screen-spec routes (pre-v3, replaced by the PLAN-v3 D1 routes in each `docs/screens/NN_*.md` §1; kept here as the VD-F03-3 family record):

| Screen | v3 route (D1, proposed) | earlier value (v1/v2, proposed) |
|---|---|---|
| 00 | `/research/quantbt/ai-native` | `/research/ai-native/map` |
| 01 | `/research/quantbt/ai-native/start` | `/research/ai-native/new` (empty) · `/research/ai-native/alphas/sma-regime-example/drafts/dr_0001` (template) |
| 02 | `/research/quantbt/ai-native/write` | `/research/ai-native/alphas/sma-regime-example/drafts/dr_0001?change=pending` · `…/drafts/dr_0002` · `…/drafts/dr_0001?range=456-551&mode=ask` |
| 03 | `/research/quantbt/ai-native/refine` | `/research/ai-native/alphas/sma-regime-example/drafts/dr_0002` · `/…/drafts/dr_0003?tab=problems` |
| 04 | `/research/quantbt/ai-native/verify` | `/research/ai-native/alphas/sma-regime-example/versions/av_sma_regime_example_1_1_0/verify` (+ `?run=run_p17_probe_7f2a`) |
| 05 | `/research/quantbt/ai-native/read` | `/research/ai-native/alphas/sma-regime-example/runs/run_p17_probe_7f2a?lane=historical` (`&lane=current-source`) |
| 06 | `/research/quantbt/ai-native/next` | `/research/ai-native/workspace/{draftId}?view=lineage\|diff` |

The earlier values carried draft, version, run and lane in the path or query. D1 routes do not; how a deep link carries `dr_` / `av_` / run / lane is open (VD-F05-1 covers the run case).

**v3.1 items (PLAN-v31; packages A–D in `scratchpad/ainl/work/v31/REPORTS.md`, X items from the Fable notes and E4).** Status values as in §4.

| Id | Screen | Item | Status |
|---|---|---|---|
| VD-V31-01-1 | 01 | chart strip wraps; `Focus` sits on a second strip row (labels fill 796 of 796 px) | accepted (hi-fi); see VD-V31-X-1 |
| VD-V31-01-2 | 01 | `sha256:03bd2225…` (dr_0001) reused in Context and `@source`; illustrative (VDR-D2) | accepted |
| VD-V31-02-1 | 02 | `Focus` on a second strip row in `proposal` / `applied`, inline in `ask-region` | accepted (hi-fi); see VD-V31-X-1 |
| VD-V31-02-2 | 02 | `sha256:03bd2225…` / `sha256:7c41e9a0…` reused; illustrative | accepted |
| VD-V31-02-3 | 02 | pane 2 renders about 27 px instead of 90 (pre-existing, out of v3.1 scope) | fixed (v3.2 package A): stretch factors 5 / 1.4 / 1.1, pane 2 86 px (`ask-region` 91 px), Fable audit PASS |
| VD-V31-02-4 | 01, 02 | `@fold` title is `no run bound · no folds`, not COMMON's `fixed window · no folds` (no run, so no window) | accepted |
| VD-V31-02-5 | 02 | toolbar `Update chart` is enabled in `proposal` but has no handler (no-op family VD-F02-2) | fixed (v3.2 package A): same handler as `Apply change`, moves the screen to `applied` |
| VD-V31-03-1 | 03 | inspector `trace` / `execution` and the Console tab come back (partly reverses VD-03-3) | accepted (PLAN-v31 D3, D4) |
| VD-V31-03-2 | 03 | toolbar `Run with QuantBT` enabled in `checked`, mirroring the header CTA | accepted (Fable) |
| VD-V31-03-3 | 03 | Activity times reuse the times already on screen (`earlier / then / 14:21Z / 14:38Z / now`) | accepted; v4.4: the `problems` stamp reads `14:23Z` (rule kept, value changed, VD-V44-03-1) |
| VD-V31-03-4 | 03 | Context `dr_0003 · 1.1.0 · sha256 NOT_PUBLISHED` (no digest invented) | accepted |
| VD-V31-03-5 | 03 | spacing tightened: strip gap 8, legend gap 4, key column 60, inputs gap 2 | accepted |
| VD-V31-03-6 | 03 | no Changes empty state on 03 (every tweak has a proposal; drawn on 01 `empty`) | accepted |
| VD-V31-04-1 | 04, 05 | `fill timing · SAME_CLOSE · inferred` moved from the chart toolbar into QuantBT Results (toolbar needed 880 of 820 px) | accepted (hi-fi); see VD-V31-X-1 |
| VD-V31-04-2 | 04 | chart toolbar 39 px tall because of the kit `.btn` padding | open (implementation) |
| VD-V31-04-3 | 04 | Activity times reuse 14:25Z / 14:31Z | accepted |
| VD-V31-05-1 | 05 | `Open in Compare` sits in the dock tab strip, Results tab only | accepted |
| VD-V31-05-2 | 05 | `fold · fixed window · no folds` cell only in the historical lane | accepted |
| VD-V31-05-3 | 05 | chart toolbar 39 px tall (same as VD-V31-04-2) | open (implementation) |
| VD-V31-05-4 | 05 | Activity times reuse 15:03Z / 15:05Z | accepted |
| VD-V31-C-1 | 04, 05 | reuse the 1.1.0 digest `sha256:7c41e9a0…`; illustrative | accepted |
| VD-V31-C-2 | 04, 05 | Plots units `ratio` / `notional` are hi-fi wording, not a contract vocabulary | open (codex, with AN-BE-07) |
| VD-V31-C-3 | 04, 05 | Changes shows `checkpoint · dr_0002 · undo available` although 1.1.0 is registered (undo = workspace draft only) | accepted |
| VD-V31-06-1 | 06 | Context `brief not pinned` while 04 / 05 say `pinned`: does the brief carry into a child draft? | open (owner; needs AN-BE-09 / AN-BE-05 carry-through) |
| VD-V31-06-2 | 06 | Activity times reuse the message times (15:10Z / 15:11Z) | accepted |
| VD-V31-06-3 | 06 | no `computing preview` row on 06 | accepted |
| VD-V31-06-4 | 01–06 | `Focus` is static (title only) | accepted (hi-fi) |
| VD-V31-06-5 | 03–06 | inspector key column 52 → 60 px | resolved on 03–06; 01, 02 see VD-V31-X-2 |
| VD-V31-X-1 | 01–06 | `Focus` placement differs: 01, 02 wrap the strip (second row), 03 tightened gaps, 04, 05 moved `fill timing` into Results, 06 fits inline | OWNER_DECISION: one strip rule in implementation; hi-fi accepted as is |
| VD-V31-X-2 | 01, 02 | inspector key column is `width:56px` on 01 and 02, `width:60px` on 03–06 (E4 grep) | fixed (v3.2 package A): key width 60 on 01 and 02 (inspector and Context) |
| VD-V31-X-3 | 01, 02 | header activity chip and `ACT_TONE` said `collecting context` / `drafting proposal`; the v3.1 Activity tabs say `fetching context` / `composing proposal` | fixed 2026-10-08 (Fable audit): header chip, `ACT_TONE` and docs now use the Activity-tab labels; one label set remains an AN-BE-09 item (VD-E5) |

Notes:
- `bad = 3` on the 02 and 03 Source views are diff-sign glyphs (`-`), not placeholders.
- Activity labels are **UX labels** (guide §12.4), not reason codes. The backend enum stays the open AN-BE-09 request in §5.
- 00 `Loop Map` and `index.html` are byte-identical to v3 (`51afa1d38ffebc68`, `d3ae5d9b6b3c4c29`); no route or journey card changed, so `04_PORTAL_WIRING.md` is unchanged.

**v3.2 items (PLAN-v32; packages A–D and Fable audits in `scratchpad/ainl/work/v32/REPORTS.md`).** Status values as in §4.

| Id | Screen | Item | Status |
|---|---|---|---|
| VD-V32-01-1 | 01 | `template` Library helpers read `not bound` (01 plots nothing) instead of `on chart · price`; `empty` Library reads `no source · no helpers` | accepted |
| VD-V32-01-2 | 01 | `empty` has no Market chip rows (nothing selected yet); `none` rows show the author only | accepted |
| VD-V32-02-1 | 02 | D12 rows sit on the `proposal` Source change card (`proposal` has no Chart change card); value `2 · candidate`, not `2 · new` | accepted |
| VD-V32-02-2 | 02 | `proposal` agent message shortened so the picker view fits 420 | accepted |
| VD-V32-02-3 | 01, 02 | popover viewport and `@source` line count computed from the screen (`#0 to #599`, `#330 to #604`; 49 / 51 lines), not PLAN D10's `#400 to #551` / 61 | accepted |
| VD-V32-02-4 | 02 (01–05) | picker row 2 `1.1.0 · ACTIVE · registered` beside candidate `dr_0002` 1.1.0 | fixed by X-2 (v3.3): 01–05 row 2 `sma-regime-example · 1.0.0 · example · registered · read-only` (`01_IA_AND_WIRING.md` §4.1) |
| VD-V32-02-5 | 02 | Study meta `source · price` instead of D9's `source · both`; `mean_abs_return` `source · pane 2` | accepted |
| VD-V32-02-6 | 02 | `bad = 3` with Source open = diff-sign glyphs | accepted |
| VD-V32-03-1 | 03 | story change: `dr_0003` also renames `mean_abs_return` → `mean_abs_ret`, so `helper renamed in dr_0003` is true | accepted (Fable) |
| VD-V32-03-2 | 03 | author meta: SMA rows `source` (`both` in `title`); Target preview keeps `alpha · baseline / candidate`; no Sketch / QuantBT rows on 03; the 6-row cap is superseded | accepted |
| VD-V32-03-3 | 03 | long metas and picker rows wrap to a second line | accepted |
| VD-V32-03-4 | 03 | word-budget trims (Context `data` / `inputs`, Source banner, drag row, `problems` Next line and inspector tag, picker state) | accepted |
| VD-V32-03-5 | 03 | popover values computed (`#0 to #207`, 51 / 52 lines, `dr_0003` `sha256 NOT_PUBLISHED`, `@indicator` `binding lost · not guessed`) | accepted |
| VD-V32-03-6 | 03 | removed-line glyph `-` → `−`; placeholder scan 0 on clean Source | accepted (Fable) |
| VD-V32-03-7 | 03 | picker and popover close each other; Stop and Resume both disabled | accepted |
| VD-V32-04-1 | 04 | `@chart` viewport `#464 to #599` (computed) | accepted |
| VD-V32-04-2 | 04 | `@source` `whole file · 51 lines`, not PLAN's 61 | accepted |
| VD-V32-04-3 | 04 | QuantBT layer meta keeps the phase's typed absence (`run · NOT_PUBLISHED` / `PENDING_RUN_EVIDENCE`), not `NOT_APPLICABLE`; `running` meta ellipsized, full text in `title` | accepted |
| VD-V32-04-4 | 04 | Layers and Tools share one group template | accepted |
| VD-V32-04-5 | 04 | Plots `sma_fast` / `sma_slow` merged and the quota message shortened for the 420 picker budget | accepted |
| VD-V32-04-6 | 04 | `Indicators.mean_abs_return` breaks after `Indicators.`; meta wraps at 84 px | accepted |
| VD-V32-05-1 | 05 | `@chart` viewport `#1180 to #1679` | accepted |
| VD-V32-05-2 | 05 | `@source` `whole file · 51 lines` | accepted |
| VD-V32-05-3 | 05 | QuantBT layer meta `run · NOT_PUBLISHED` / `run · hidden · 409` | accepted; v4.4 note VD-V44-05-1: `hidden · 409` is lowercase lane wording, not the registry `HIDDEN` state |
| VD-V32-05-4 | 05 | trims for the picker view (426 → 420): messages, card `lane` row and `Ask follow-up`, Results status, fold cell, Context `chips`, Plots merge; the second units question is spec only | accepted |
| VD-V32-05-5 | 05 | critic speaks as `agent · critic` in both lanes | accepted |
| VD-V32-05-6 | 05 | shared group template; name / meta wrapping as on 04 | accepted |
| VD-V32-05-7 | 05 | note `target preview is never a fill` only under Layers | accepted |
| VD-V32-06-1 | 06 (01–05) | picker row 2 `1.1.0 · DRAFT · registered · read-only` vs COMMON `1.1.0 · ACTIVE` | fixed by X-2 (v3.3): DRAFT is right per the lineage and stays on 06; 01–05 use `1.0.0 · example` |
| VD-V32-06-2 | 06 | trims so the picker view fits 420 (card `why` row, Context `chips`, dock status) | accepted |
| VD-V32-06-3 | 06 | `@chart` popover keeps COMMON's `viewport bars #400 to #551 · market only`, not measured against 06's chart (which has study panes) | **fixed in v3.4**: computed from the live viewport at click time, wording `· 3 panes` |
| VD-V32-06-4 | 06 | layout to fit 232 px (Layers padding / gap / meta font, Context key 76 px, two-line rows, one Alpha block below both tabs, picker row gap) | accepted |
| VD-V32-X-1 | 01–06 | switching alpha: open another workspace (recommended; the picker footer says `switching opens another workspace · drafts, preview and conversation stay with their alpha`) vs rebinding the same session | OWNER_DECISION (Bobby) |

**v3.3 items (PLAN-v33; packages A–D and the Fable audit in `scratchpad/ainl/work/v33/REPORTS.md`).** Ids that name the same thing on several screens share a row.

| Id | Screen | Item | Status |
|---|---|---|---|
| VD-V33-01-1, 02-1, 03-11, 04-7 | 01–05 | Library overlay is `position:fixed` (top 56 / left 248) or hangs from a zero-height anchor, because the `data-portal-content` line is inside the frozen chrome range; it measures equal to the content box | accepted (hi-fi; the product anchors the dialog to the content box) |
| VD-V33-01-2, 02-2, 03-3…6, 04-1, 06-6 | 01–06 | Candles, Replay, Undo, Redo, 1 chart, Snapshot and Go to are icon-only with the label in `title`, so the toolbar stays one line (774–820 px) | accepted (Fable) |
| VD-V33-01-3, 02-3 | 01, 02 | legend row 1 `BTCUSDT · 1h` (no `· fixture`), `SMA 12` / `SMA 48`; `SAME_CLOSE` became a hollow chip in the range bar with `inferred` only in its `title` | trims accepted (Fable); the chip without a visible `· inferred` breaks `00_README.md` §5 rule 8 → open (html: show `SAME_CLOSE · inferred` as 04–06 do) · **v5.0:** fixed in v3.4 by VD-V34-01-1 (row not updated then; §4.11) |
| VD-V33-01-4, 02-4, 03-13, 04-4, 06-5 | 01–06 | legend over the 30-word target (29–37 words, mandated content) | accepted → VD-V33-X-3 |
| VD-V33-01-5 | 01 | `market only` chip dropped | accepted |
| VD-V33-01-6 | 01 | `empty`: rail and range bar hidden (no chart); the toolbar renders | accepted |
| VD-V33-01-7, 02-6, 03-15, 04-3 | 01–05 | SMA `Details` inputs `fast 12 · slow 48 · from parameter_space` (one helper serves both lines) | accepted |
| VD-V33-01-8, 02-7 | 01, 02 | on `dr_0001` (01, 02 `ask-region`) `mean_abs_return` is called with `slow`, not `vol_len` (source lineage) | accepted |
| VD-V33-02-5 | 02 | `candidate` chip moved to the pane-2 legend; `SAME_CLOSE` to the range bar | accepted |
| VD-V33-02-8 | 02 | `@selected-range` label moved to the bottom of its overlay, clear of the legend | accepted |
| VD-V33-02-9, 03-20 | 01–06 | rail tools and legend icons have titles and no handlers (no sketch model, no layer toggle) | accepted (static hi-fi) |
| VD-V33-03-1…10 | 03 | copy trims: legend title, `stale` chip, icon-only buttons, `SMA 12 / 48`, `mean_abs_return 24`, pane 3 `target · step <drafts>`, inspector `ohlc` without separators | accepted (Fable) |
| VD-V33-03-12 | 03 | legend title row wraps to two lines at 1680 (capped at pane width − 84 px) | accepted |
| VD-V33-03-14, 04-6 | 03, 04 | `1M` stays enabled though the fixture holds 25 days; its title says so | accepted (PLAN D5) |
| VD-V33-03-16, 04-10, 06-8 | 03–06 | Helpers `Alphas` pill = the `generate_signals` entrypoint row (COMMON §4 is silent); 06 Details pins `vol_len 16` | accepted (hi-fi interpretation) |
| VD-V33-03-17 | 03 | Symbol row 4 title `imported source profile · not qualified` | accepted |
| VD-V33-03-18 | 03–05 | TF menu long labels `1 minute … 1 month` (01, 02, 06 use `1m … 1M`) | fixed in v3.4 → VD-V33-X-4 |
| VD-V33-03-19, 06-11 | 01–06 | `Esc` closes overlays on 04–06, not on 01–03 | fixed in v3.4 → VD-V33-X-2 |
| VD-V33-03 (`rg.disabled`) | 03 | range buttons use `disabled="{{ rg.disabled }}"` (strict boolean), not the literal `{{ true }}` | accepted (Fable: the rule forbids bare `disabled`, not bound flags) |
| VD-V33-04-2 | 04 | Research runs row follows the phase (`NOT_PUBLISHED` before the run, `RUNNING` in `running`) | accepted |
| VD-V33-04-5, 05-6 | 04, 05 | budgets measured unhovered; a hovered bar adds about 15 words, so the worst hovered closed view is about 422 (04) / 424 (05), over 420 | open (html trim, or the owner fixes the measuring rule with VD-V33-X-1) |
| VD-V33-04-8 | 04, 05 | backdrop is solid `#1c2532` at opacity .35 (the file has no rgba); 03 and 06 use `rgba(28,37,50,.35)`, the same colour | accepted |
| VD-V33-04-9 | 04, 05 | helper `computes` / `pane` wording derived from `SOURCE_110` | accepted |
| VD-V33-04-11 | 01–06 | Tools `Sketch` heading and buttons replaced by `sketch tools · drawing rail` | accepted (PLAN D6) |
| VD-V33-04-12 | 04, 05 | legend has no background (no translucent paper token); study and pane values only on hover | accepted |
| VD-V33-04-13 | 04, 05 | Symbol box: only `BTCUSDT` selectable, other rows faint with the reason | accepted |
| VD-V33-05-1 | 05 | `QuantBT · historical` chip moved from the toolbar to the range bar | accepted |
| VD-V33-05-2 | 05 | window-band label moved to the bottom-right, clear of the legend | accepted |
| VD-V33-05-3 | 05 | `Replay` has the enabled look and no handler (title `replay run_p17_probe_7f2a · opens Run Progress`) | accepted (C.md) |
| VD-V33-05-4 | 05 | Research runs row is the same in both lanes; lane readability stays on the Results dock | accepted |
| VD-V33-05-5 | 05 | disabled ranges say `1680 bars` (this file's fixture; `1 680` until v4.4, VD-V44-X-4) | accepted |
| VD-V33-06-1 | 06 | Layers note `solid = 1.1.0 · dashed = dr_0004` removed; the legend study rows carry it | accepted |
| VD-V33-06-2 | 06 | footer drops `Preview — not a QuantBT result ·`; the label sits in the legend title row | accepted |
| VD-V33-06-3 | 06 | `SAME_CLOSE · inferred` kept in the range bar beside `UTC` | accepted (Fable) |
| VD-V33-06-4 | 06 | legend follows the live cursor; the inspector keeps the last hovered bar (#110 at load) | accepted |
| VD-V33-06-7 | 06 | panes use stretch factors 0.66 / 0.18 / 0.16 (05's `fitPanes` pattern) instead of `setHeight 330 / 90 / 80` | accepted (Fable) |
| VD-V33-06-9 | 06 | range titles say `1 hour intervals`; disabled toolbar / rail / range / TF buttons have a transparent background | accepted |
| VD-V33-06-10 | 06 | budgets at the edge: hovered 420 / 420, picker 458 / 460 | accepted (watch) |
| VD-V33-X-1 | 01–06 | word budget raised from ≤ 380 closed / ≤ 420 overlay (PLAN-v3 D6, PLAN-v32 D13) to **≤ 420 closed, ≤ 460 with the picker or a popover, ≤ 530 with the Library dialog** (dialog alone ≤ 110). Reason: the chart chrome words (toolbar, rail titles, legend, range bar) are navigation, not copy | OWNER_DECISION (Bobby) · **v5.0:** closed as measurement only (VD-V50-X-6) |
| VD-V33-X-2 | 01–06 | overlay closing differs: `Esc` closes overlays on 04–06 only; a backdrop click closes the Library dialog on 01, 02, 04, 05 only; `×` works everywhere | **decided and fixed in v3.4 (Fable, per the recommendation)**: `Esc` closes every open overlay on 01–06 (01–03 gain the handler; 04/05 extend theirs from the Library dialog to all overlays). Still open, minor: a backdrop click closes the Library dialog on 01, 02, 04, 05 but not 03, 06 |
| VD-V33-X-3 | 01–06 | legend over the 30-word target on every screen | accepted (Fable: mandated content) |
| VD-V33-X-4 | 01–06 | TF menu labels differ: `1m 3m … 1M` on 01, 02, 06; `1 minute … 1 month` on 03–05 (E5 grep) | **fixed in v3.4**: one label set `1 minute … 1 month` on 01–06 (01/02 menu widened 300 → 340 px so no label wraps) |
| VD-V34-01-1 | 01, 02 | range-bar chip read `SAME_CLOSE` with `inferred` only in its `title` (README §5 rule 8 wants it on screen; VD-V33-01-3 / 02-3 trim) | **fixed in v3.4**: chip reads `SAME_CLOSE · inferred`; to stay within ≤ 460 (02 ask-region picker was exactly 460) the 01/02 footers drop the `Preview — not a QuantBT result ·` prefix, which the legend title row already carries (same move as 06, VD-V33-06-2) |
| VD-V35-X-1 | 01–06 | owner (Vuong) asked for the `Changes` agent tab to be merged into Conversation; guide §11.2 lists `Conversation / Changes / Activity / Context` as a layout that is "không phải bản vẽ đã chốt", §12.1 requires every proposal visible with Apply/Reject and a checkpoint | **decided and drawn in v3.5 (Fable, 2026-10-09)**: strip `Conversation · Activity · Context`; proposals stay as the Conversation cards (status chip, Apply / Reject / Undo); one mono ledger row above `Next:` reads `changes · <n> <status> … · checkpoint · <rev> · undo available` (01 empty: `changes · none · checkpoint · none`); 03 keeps `source edited while proposal pending · re-check required` under that row in `problems` and moves the `1` badge to the Conversation tab while another tab is active; heaviest closed count after v3.5 is 419 (06 diff), budgets unchanged; Bobby may reverse by restoring the v3.4 tab (backup sha in the v3.5 report) |
| VD-V36-02-1 | 02 | the new `example` demo tweak (owner request: one thread that shows the Conversation and Changes form end to end: Ask answer, Build proposal card, Apply → applied, Undo) measures 456 words on `[data-portal-content]` in both of its states, 36 over the 420 closed cap of VD-V33-X-1; `proposal` / `applied` / `ask-region` stay at 412 / 412 / 415 | OWNER_DECISION: keep the tweak as a teaching state exempt from the cap, or cut the Ask turn (−36 words) and show only the Build turn; Fable kept the full thread because the owner asked for the form of both turns · **v5.0:** closed as measurement only (VD-V50-X-6) |

Notes (v3.2 / v3.3):
- Pre-existing, also on 03: Lightweight Charts v5 draws its default attribution logo at the bottom-left of the chart (package A, B observation). Not changed; the product chart decides it with the chart options.
- 00 `Loop Map`, `index.html` and `support.js` stay byte-identical (`51afa1d38ffebc68`, `d3ae5d9b6b3c4c29`, `8fe7df74405f3c55`).
- `04_PORTAL_WIRING.md` changes in E5 only by notes: the picker paragraph in §2, the chart-shell row in §4 and Backend request item (5) in §6. No route, target_key or card changed.

### 4.6 v4.0 items (agent experiment upgrade, packages A–D)

From the package reports (`work/v40/A.md` … `D.md`) and the Fable audit (`work/v40/AUDIT-v40.md`), checked against the html. `accepted (Fable)` = listed by Fable as an accepted deviation in AUDIT-v40; `accepted` = kept by E6 after checking the html, the owner should confirm; `open` = needs a call.

| Id | Screen | Item | Status |
|---|---|---|---|
| VD-V40-00-1 | 00 | phases and features cite upgrade guide V1 §22 and §2; the brief's §15 (performance) and §16 (Portal integration) were wrong section numbers (D VISUAL_DECISION 1) | accepted (Fable) |
| VD-V40-00-2 | 00 | F-code names are guide V1 §2 (F01 Research Conversation … F14 Provider-neutral / Portal MCP), not the brief's list; `where` re-derived from the stories (D2) | accepted (Fable) |
| VD-V40-00-3 | 00 | brief features with no F-code (conversation actions, Expand, exposure ledger, Decision proposal, Evidence finding) are not rows on 00; they are rows in `01_IA_AND_WIRING.md` §14 (D3) | accepted |
| VD-V40-00-4 | 00 | `where` assumed packages A–C; E6 re-checked it against the final 01–06: F02 / F03 / F07 on 02, F04 on 01 and 03, F10 controls on all six (grep, `01_IA_AND_WIRING.md` §14) (D4) | accepted |
| VD-V40-00-5 | 00 | phase coverage: ANX-00, ANX-08, ANX-09 `docs only`, the other seven `drawn` (D5) | accepted (Fable) |
| VD-V40-00-6 | 00 | the switcher's `4 Ladder` adds 2 words to states / capability / backlog (states 289 → 291) (D6) | accepted |
| VD-V40-00-7 | 00 | the view is named `ladder` (D brief), not PLAN-v40 D12 `agent`; docs say `ladder` (D7) | accepted |
| VD-V40-00-8 | 00 | `AN-BE` hits in the id grep are the pre-existing Backlog view; nothing new adds AN-BE / VD / T / SRC ids (D8) | accepted |
| VD-V40-01-1 | 01 | base view of `agent` is `empty` (Choose data card, no chart) while the copy says "this chart" and `@chart`; the alternative base `template` would pin `@source` and break "nothing pinned" (A1) | accepted (Fable) |
| VD-V40-01-2 | 01 | Activity `review ready · read-back · no source pinned` instead of the brief's `read-back ready` (not a §19.3 label) (A2) | accepted (Fable) |
| VD-V40-01-3 | 01, 02 | all nine Actions disabled on 01; disabled rows read reason · what it does in `title`, disabled controls carry the reason only (A6) | accepted |
| VD-V40-01-4 | 01–06 | `+` and `Expand` are drawn in the legacy tweaks too (no words; Expand shows the same messages without long parts); 01 `template` pinned reasons read `continue on 02 Write` | accepted |
| VD-V40-02-1 | 02 | volume threshold `vol / mean20 ≥ 1.2` (brief 1.5 gave 1 match and 0 counterexamples on the fixture) (A3) | accepted (Fable) |
| VD-V40-02-2 | 02 | `Quick QuantBT probe` reason `needs a checked candidate · gates run on 03` (brief `needs a pinned alpha` contradicts the pinned brief) (A4) | accepted (Fable) |
| VD-V40-02-3 | 02 | `agent` measures 498 closed / 805 Expand open, over the proposed 480 / 760 | open → OWNER_DECISION VD-V40-X-1 → closed v5.0 (VD-V50-X-6: measurement only) |
| VD-V40-02-4 | 02 | `askBase()` makes `agent` render the `ask-region` chart, range, pinned inspector and dock (edit outside the agent block) (A8) | accepted (Fable) |
| VD-V40-02-5 | 02 | `0 flat bars` is a computed count (no bar has H = L in the fixture), not a missing value (A9) | accepted |
| VD-V40-02-6 | 02 | tones: `REVIEW_READY` green; Activity `review ready` gold; `waiting for resource` grey (A7) | accepted |
| VD-V40-03-1 | 03 | claim `its window = slow (48) lags the move` (brief `vol_len = 20` is outside grid 24–80 and contradicts pin 24) (B1) | accepted (Fable) |
| VD-V40-03-2 | 03 | cheapest test worded `parity run at vol_len = slow, then vol_len 24 · same inputs` (§20.1) (B2) | accepted |
| VD-V40-03-3 | 01–06 | Actions popover is 36 words (9 labels + `Actions` + footer), over the ≤ 35 limit; the mandated copy alone gives 36 (B7, AUDIT-v40) | open → OWNER_DECISION VD-V40-X-1 |
| VD-V40-03-4 | 01–06 | `review ready` tone varies: gold on 01 / 02, green on 03, teal on 05 / 06 | open, joins VD-E5 |
| VD-V40-04-1 | 04 | parity row `vol_len = slow · source validation · no run` (brief `run_p17_probe_7f2a · exact reuse` is NOT_PUBLISHED in the review base) (B3) | accepted (Fable) |
| VD-V40-04-2 | 04 | candidate row `1 new run · vol_len 24 · probe p17` (brief `vol_len = slow` contradicts §20.1) (B4) | accepted (Fable) |
| VD-V40-04-3 | 04 | `@run` chip grey (`no run bound yet · the plan resolves the binding`) (B5) | accepted (Fable) |
| VD-V40-04-4 | 04 | header CTA still `Approve & run` (title `approve Experiment #1 · probe p17 · 1 trial`) while the agent column shows a batch with `Approve batch`; only the agent column was in scope (B6) | fixed (v4.2): 04 `agent` header `Batch approved`, disabled (approval already given, one per batch) · `recover` `Re-approve batch`; `review` keeps `Approve & run` (Fable fix after package B; VD-V42-04-2 … 04-4) |
| VD-V40-04-5 | 04 | Context `0.0 s cpu used` is example usage, not a missing value (B9) | accepted |
| VD-V40-04-6 | 04 | `waiting for approval` gold dashed on 04 vs teal in the 01 / 02 tone table; `waiting for resource` grey (B10) | open, joins VD-E5 |
| VD-V40-04-7 | 04 | Expand card capped at 640 px; overlay markup is the agent column's last child (B11) | accepted (Fable) |
| VD-V40-04-8 | 04 | `Approve batch` / `Cheapest check only` are enabled with no handler, like the existing 04 card buttons (B12) | accepted (Fable); v4.4: on `pl_0001` the first button is `Batch approved`, disabled (VD-V44-04-1); `Approve batch` stays on 04 `recover` rev 2 |
| VD-V40-04-9 | 04 | `agent` measures 522 closed / 860 Expand open, over the proposed 480 / 760 | open → OWNER_DECISION VD-V40-X-1 |
| VD-V40-05-1 | 05 | Activity in time order (`review ready` 15:03Z before `review pending` 15:05Z) (C1) | accepted (Fable) |
| VD-V40-05-2 | 05 | `Quick QuantBT probe` reason `run in progress · results not published yet` while Activity shows the run waiting for evidence (C2) | accepted |
| VD-V40-05-3 | 05 | v3.5 `changes` ledger hidden in `agent` to stay within 480 (C3) | accepted (Fable) |
| VD-V40-05-4 | 05 | `@fold` becomes an applicable chip in `agent` only (C4) | accepted (Fable) |
| VD-V40-05-5 | 05, 06 | disabled card primaries (`Send to full verification`, `Register 1.2.0`) take the `.btn:disabled` grey, no inline teal (C6) | accepted |
| VD-V40-05-6 | 05, 06 | Actions list and titles are per screen, not per tweak; some titles name the agent story (fd_0003, batch) in the legacy tweaks, title-only (C7) | accepted |
| VD-V40-05-7 | 05, 06 | the five controls are hard-coded buttons with flat bound flags, not an `sc-for` (C8) | accepted (Fable) |
| VD-V40-05-8 | 05, 06 | tool names appear only in Actions row titles; JS comments say so (C9) | accepted |
| VD-V40-06-1 | 06 | new Context rows sit after `policy` and before `version_note` (C5) | accepted (Fable) |
| VD-V40-06-2 | 06 | card `Register 1.2.0` is disabled `evidence pending · registration needs published results` while the header `Register 1.2.0` reads `review the diff first` (lineage base); two reasons for one action | open; v4.4: the card title now reads `agent recommends waiting for evidence · registration itself needs only the 7 gates · review the diff first` (a recommendation, not a second gate; R3 #8) · **v5.0:** superseded by VD-V50-06-1 |
| VD-V40-06-3 | 06 | Activity row `capsule exported · cap_0001 · refs only · nothing copied` uses a label outside upgrade guide V1 §19.3 | open (add the label to the AN-BE-09 enum request, §5 v4.0 item 4, or reword) |
| VD-V40-X-1 | 01–06 | word caps for the `agent` tweak | OWNER_DECISION (§3) · **v5.0:** closed as measurement only (VD-V50-X-6) |
| VD-V40-X-2 | 01–06, 00 | `E0 … E5` labels visible on screen | OWNER_DECISION (§3) |
| VD-V40-X-3 | 00 | F-codes and ANX codes on screen in `ladder` | OWNER_DECISION (§3) |

Notes (v4.0):
- Package D items 1–8 are VD-V40-00-1 … 00-8 in order.
- Chrome blocks, hex sets, `index.html` and `support.js` are unchanged (AUDIT-v40 static checks); flows F00–F06 are unchanged.

### 4.7 v4.1 items (recover pass, packages A–D)

From the package reports (`work/v41/A.md` … `D.md`) and the Fable audit (`work/v41/AUDIT-v41.md`), checked against the html (the html wins where a report disagrees). `accepted (Fable)` = listed by Fable as an accepted deviation in AUDIT-v41; `accepted` = kept by package E after checking the html, the owner should confirm; `open` = needs a call.

| Id | Screen | Item | Status |
|---|---|---|---|
| VD-V41-00-1 | 00 | `ladder` view unchanged; `errors` is a fifth view (`states, capability, backlog, ladder, errors`) | accepted (Fable) |
| VD-V41-00-2 | 00 | `provider unavailable` row split per screen in the html by Fable: 01 `nothing` ran · 05 engine evidence persisted (package A report cell was stale) | accepted (Fable) |
| VD-V41-00-3 | 00 | `what ran` cells shortened to fit the 1680 table | accepted |
| VD-V41-00-4 | 00 | table title `Error states of the agent column` in the serif title style with a gold mono lead | accepted |
| VD-V41-01-1 | 01 | card title `Sideways over-trading` | accepted (Fable) |
| VD-V41-01-2 | 01 | row key `cheapest`, not `cheapest test` | accepted |
| VD-V41-01-3 | 01 | Next line `Next: retry the turn, then pin an alpha → 02 Write` | accepted (Fable) |
| VD-V41-01-4 | 01 | Activity order: `fetching context` · `provider unavailable` · `review ready` | accepted |
| VD-V41-01-5 | 01–06 | message-chip `title` binding added in the templates; older tweaks render `title=""` | accepted |
| VD-V41-01-6 | 01 | Activity `provider unavailable` row is grey | accepted |
| VD-V41-02-1 | 02 | episode basis is the 20-bar **median** volume (`vol ratio`), not the v4.0 mean | accepted |
| VD-V41-02-2 | 02 | message 3 text `Rescoped scan finished; output capped at 8 matches.` | accepted (Fable) |
| VD-V41-02-3 | 02 | `Next page` is bound-disabled when the output is not truncated | accepted |
| VD-V41-02-4 | 02 | error chips carry the four-part `title` | accepted |
| VD-V41-02-5 | 02 | provenance (§5.4) only in the `code` row `title` (`code digest · dependency image · information cutoff · §5.4`) | accepted |
| VD-V41-02-6 | 02 | closed 540 / Expand 816 words (report estimated ~530) | accepted (Fable) → VD-V41-X-1 → closed v5.0 (VD-V50-X-6) |
| VD-V41-03-1 | 03 | message 3 text `Binding check ran. No comparison was made and nothing was run.` | accepted (Fable) |
| VD-V41-03-2 | 03 | `@hypothesis` popover rival `regime` | accepted (Fable) |
| VD-V41-03-3 | 03 | three Actions rows disabled in `recover` (`Analyse with code`, `Quick QuantBT probe`, `Find counterexamples`, `disabled · not comparable · align the binding first`); package B said two | accepted (Fable) |
| VD-V41-03-4 | 03 | `sizing notional` value pair `1.0 vs 1.5` | accepted |
| VD-V41-03-5 | 03 | wording `the receipt below is for the old bytes` (owner may reword) | accepted (Fable) |
| VD-V41-03-6 | 03 | Next line `Next: align and re-check → then probe on 04 Verify` | accepted |
| VD-V41-03-7 | 03 | §7.3 cited only in a `title` | accepted |
| VD-V41-03-8 | 03 | one more tool-name line (Save lesson `title` `research.record_finding`) | accepted (Fable) |
| VD-V41-04-1 | 04 | batch approval expires `14:34Z` (package D said 14:45Z) | accepted (Fable) |
| VD-V41-04-2 | 04 | 3 configs × 2 windows = 6 fixed runs, baseline pair exact reuse, 4 new | accepted (Fable) |
| VD-V41-04-3 | 04 | message 4 opens with `A manifest freed;` to join the quota message, and the message-5 chip `waiting for resource` names the one heavy slot (the slot, never its holder: guide §19.4 ACL; the html names no actor) | accepted (Fable); v5.0 note added |
| VD-V41-04-4 | 04 | message-5 card `pl_0002 · rev 3` `APPROVED`; `Run the rest` re-asks an expired approval | accepted (Fable) |
| VD-V41-04-5 | 04 | message 2 is card only; `Budget summary` has no title and no status; the change tally is hidden | accepted (Fable) |
| VD-V41-04-6 | 04 | composer `@run` and Context `run` show the probe while the left panel and header keep `review` | accepted (Fable) |
| VD-V41-04-7 | 04 | Activity `quota limited` is gold, other error rows grey | accepted (Fable) |
| VD-V41-04-8 | 04 | three more tool-name lines, all in Actions `title`s | accepted (Fable) |
| VD-V41-05-1 | 05 | `B w1` is last in serial order, so the stop policy halts nothing else | accepted (Fable) |
| VD-V41-05-2 | 05 | lane `historical` | accepted (Fable) |
| VD-V41-05-3 | 05 | Expand table has three columns (`node · window`, `state`, `receipt`) | accepted (Fable) |
| VD-V41-05-4 | 05 | `@fold` title `@fold → w1 · w2 · one-touch · holdout untouched` | accepted (Fable) |
| VD-V41-05-5 | 05 | Next line unchanged `Next: open evidence → 06 Next` | accepted (Fable) |
| VD-V41-05-6 | 05 | new story ids `ex_0002 · node 1/2`, `run_p17_a2_3d9e`, `run_p17_b2_51c0` | accepted (Fable) |
| VD-V41-05-7 | 05 | three more tool-name lines, all in Actions `title`s | accepted (Fable) |
| VD-V41-05-8 | 05 | `evidence pending` is not in the `recover` closed view; it stays in the `agent` chips and in `title`s (PLAN D2 listed it for 05 `recover`) | accepted (Fable) |
| VD-V41-06-1 | 06 | Expand capsule table has 9 rows | accepted (Fable) |
| VD-V41-06-2 | 06 | `Accept decision` is a teal outline button | accepted |
| VD-V41-06-3 | 06 | Find counterexamples `title` `decision step · counterexamples belong to 05 Read Results, on fd_0004` | accepted (Fable) |
| VD-V41-06-4 | 06 | `analysis refs` detail cell | accepted |
| VD-V41-06-5 | 06 | `@experiment` popover wording `re-approved after expiry` | accepted (Fable) |
| VD-V41-06-6 | 06 | no §19.5 chip on 06 (the story recovers there; `cap_0002` chip is a ref) | accepted |
| VD-V41-06-7 | 06 | message-chip `title` binding | accepted |
| VD-V41-X-1 | 02–05 | word budget of the `recover` tweak | OWNER_DECISION (§3) · **v5.0:** closed as measurement only (VD-V50-X-6) |

Notes (v4.1):
- AUDIT-v41 static checks: chrome blocks unchanged (00 `db48b48d63` · 01 / 02 / 04 / 05 `1d29cdfaab` · 03 / 06 `c9e4e05502`); hex diff 0; `index.html` and `support.js` unchanged; the pack still has 10 entries; `node --check` ok; Esc closes the popover and Expand on every screen; console 0 errors.
- Forbidden-id grep: the html gains 7 lines (03 +1, 04 +3, 05 +3), all Actions `title` strings that name a tool (`research.record_finding`, `analysis.execute`, `experiments.request_execution`, `market.find_episodes`); none is visible text.
- Reports that disagreed with the html (html kept): package A 00 `provider unavailable` cell (VD-V41-00-2); package B two disabled actions on 03 (three, VD-V41-03-3); package D expiry 14:45Z (14:34Z, VD-V41-04-1); PLAN D2 `evidence pending` on 05 `recover` (VD-V41-05-8); package B ~530 words on 02 (540) and package D ~465–470 on 06 (472).
- Flows F00–F06 are unchanged.

### 4.8 v4.2 items (details pass, packages A–C)

From the package reports (`work/v42/A.md` … `C.md`), PLAN-v42 and the Fable audit (`work/v42/AUDIT-v42.md`), checked against the html (the html wins where a report disagrees). `accepted` = kept by package E after checking the html; `fixed (Fable)` = changed in the html by Fable after the package.

| Id | Screen | Item | Status |
|---|---|---|---|
| VD-V42-01-1 | 01 | the drawer `exposure` row repeats the Context `exposure` value (one source for both) | accepted |
| VD-V42-01-2 | 01 | the new 14:03Z `design candidate` pair sits outside the 14:00–14:02 time window of the v4.0 thread | accepted |
| VD-V42-01-3 | 01, 02 | values starting `NOT_`, `none`, `not ` or `nothing` are faint in the drawer (rule only on 01 / 02) | accepted |
| VD-V42-02-1 | 02 | forward-return cells `synthetic · not shown` | OWNER_DECISION (§3) |
| VD-V42-02-2 | 02 | the new 14:08Z why-no-signal pair sits after the 14:03–14:07 window of the v4.0 thread | accepted |
| VD-V42-02-3 | 02 | separate `snapshot` and `cutoff` rows (both `NOT_RESOLVED` for `an_0007`) | accepted |
| VD-V42-02-4 | 02 | `engine` `py311-analysis-2 · scratchpad` is inferred for `agent` (the image is named only on `an_0008`) | accepted [SUY RA] |
| VD-V42-02-5 | 02 | `recover` timed-out `an_0007` receipt row, link disabled `not persisted · timed out` | accepted; wording replaced in v4.4 by VD-V44-02-2 (row `year scan · NOT_PERSISTED`, no artifact id) |
| VD-V42-02-6 | 02 | the plot is a `lower_fraction` histogram of the high-volume bars, not events per horizon (flat at 5) | accepted |
| VD-V42-02-7 | 02 | plot drawn with HTML divs, not SVG | accepted |
| VD-V42-02-8 | 02 | computed zeros (`censored`, `overlapping`) in the normal style, not faint | accepted |
| VD-V42-02-9 | 02 | no Expand additions in `recover` (no `an_0007` card there) | accepted |
| VD-V42-02-10 | 02 | context pack `summary` clipped to `#330 → #599` (chart viewport ends at #604) | accepted |
| VD-V42-03-1 | 03, 04 | separate `cutoff` row in the drawer binding | accepted |
| VD-V42-03-2 | 03 | the preview receipt row uses the draft id, title `opens the preview receipt read-only · this workspace · preview lane` (a preview has no receipt id) | accepted |
| VD-V42-03-3 | 03 | audit step `preview target` has no upgrade guide V1 §17.1 tool name | accepted |
| VD-V42-03-4 | 03 | long values ellipsize at about 46 characters; the `title` repeats them | accepted |
| VD-V42-04-1 | 04 | drawer `plan` row with the digest the approval binds | accepted |
| VD-V42-04-2 | 04 | package B CTA titles deviated from PLAN D4 | superseded by Fable's fix (`Batch approved` / `Re-approve batch`) |
| VD-V42-04-3 | 04 | header CTA has no click handler in `agent` / `recover` | accepted |
| VD-V42-04-4 | 04 | package B drew `Approve batch` as the `agent` header while the card and drawer show the approval as given | fixed (Fable): `Batch approved`, disabled; v4.4 correction: the claim was false, the card still read `READY_TO_APPROVE` with `Approve batch` and the Budget summary `DRAFT`; fixed in v4.4 (VD-V44-04-1) |
| VD-V42-04-5 | 04 | `recover` submit-attempt receipt row disabled, the probe on its own row | accepted |
| VD-V42-04-6 | 04 | `INSUFFICIENT_BINDING` on rev 3 read as the binding of the five children still to dispatch | accepted |
| VD-V42-04-7 | 04 | `agent` drawer `data` shows the probe window; the snapshot is named in the title | accepted |
| VD-V42-05-1 | 05 | drawer `cutoff` and `engine` `NOT_RESOLVED` | accepted |
| VD-V42-05-2 | 05 | package C `pair` tip used two snapshots (q3 / q4), contradicting 04's one-snapshot batch | fixed (Fable): one snapshot `ds_2024q4` |
| VD-V42-05-3 | 05 | `fd_0004` `diagnosis` keeps `comparability OK` (A w1 vs baseline) beside `pair` `CONFOUNDED` (w2 pair) | accepted |
| VD-V42-05-4 | 05 | `agent` card has no comparability row; none added | accepted |
| VD-V42-05-5 | 05 | `agent` `transitions` stop at `REVIEW_READY` (evidence still pending) | accepted |
| VD-V42-05-6 | 05 | review receipt `NOT_PERSISTED · evidence lane`, link disabled | accepted |
| VD-V42-05-7 | 05 (01–06) | only 02 `an_0007` / `an_0008` and the 05 / 06 `recover` evidence rows act on click; other enabled `open ›` links have a title but no target in the pack | accepted (hi-fi) |
| VD-V42-05-8 | 05 | audit `tools called` rows 2–4 have an empty key, so they read as one list | accepted |
| VD-V42-05-9 | 05 | the new `fetching context` Activity row pushes the later rows down | accepted |
| VD-V42-06-1 | 06 | `agent` evidence state shows 1 observation (only `fd_0003` exists there) | accepted |
| VD-V42-06-2 | 06 | `agent` decisions add `dc_0002 · valid · PROPOSED` | accepted |
| VD-V42-X-1 | 01–06 | word budget after the details pass | OWNER_DECISION (§3) · **v5.0:** closed as measurement only (VD-V50-X-6) |
| VD-V42-X-2 | 01 | `tools called` `0 · free discussion` vs Context `model` `1 tool round` | OWNER_DECISION (§3) |

Notes (v4.2):
- AUDIT-v42 static checks: markers present on every screen (drawer, `Details ›`, `Receipts ›`; 04 `grant` + `INSUFFICIENT_BINDING`; 05 `CONFOUNDED`; 06 `evidence state` + `escalation`; 02 event study; 01 `design candidate`); chrome blocks SAME ×7; hex diff 0 ×7; `index.html` and `support.js` unchanged; 10 pack entries; `node --check` ok ×7; forbidden-id grep = baseline; tool names only in `tip` / `title`.
- AUDIT-v42 browser checks: the drawer opens from `Details ›` and `Receipts ›` on 01–06 × `agent` / `recover`; opening it closes Expand; `Esc` closes it; console 0 errors on all seven pages.
- Reports that disagreed with the html (html kept): package C entry titles (the html uses `binding details · hashes, cutoff, snapshot, receipts, tools called` and `receipts and audit · what was called, approved and persisted` on all six screens); package B header `Approve batch` (html `Batch approved` / `Re-approve batch`, VD-V42-04-4); package C `CONFOUNDED` tip with two snapshots (html one snapshot, VD-V42-05-2); PLAN D8 F02 / F03 / F08 note wording (html notes in `screens/00_loop_map.md`); PLAN D5 retrieval on 05 (a new Activity row, not a changed detail, VD-V42-05-9).
- Measured baselines that moved without an html change: 05 `recover` closed 530 (AUDIT-v41) vs 521 (AUDIT-v42, v4.1 column); 03 `recover` Expand open 740 (AUDIT-v41) vs 609 (AUDIT-v42); 04 / 05 `recover` Expand 1005 → 1014 and 806 → 813. The AUDIT-v42 numbers are used everywhere in v4.2.
- Flows F00–F06 are unchanged.

### 4.9 v4.3 items (accessibility pass, Fable, docs E)

From PLAN-v43, the Fable script `a11y43.py` and the audit (`work/v43/AUDIT-v43.md`), checked against the html by grep (the html wins where a brief or report disagrees). Source: guide v0.4 §26.4 (`upgrade/quantbt_portal_architecture_uiux_final_v0.4_vi.md` lines 7600–7614). Row per bullet: `01_IA_AND_WIRING.md` §15.

| Id | Screen | Item | Status |
|---|---|---|---|
| VD-V43-X-1 | 00–06 | mute ink `#939db0` fails AA contrast at every size used | OWNER_DECISION (§3) |
| VD-V43-X-2 | 01–06 | tablet layout of guide v0.4 §26.3 not drawn; 1280 / 1440 measured without overflow | OWNER_DECISION (§3) |
| VD-V43-X-3 | 00–06 | heading hierarchy: titles are spans; the shell owns `h1` when mounted | OWNER_DECISION (§3) |
| VD-V43-X-4 | 01–06 | `aria-live="polite"` on the Activity list only; throttling of run-status announcements is runtime, no backend item | accepted |
| VD-V43-01-1 | 01 | dataset radios: `aria-label` = dataset id (`crypto-binance-1m`, `vn-stock-daily`), not "select dataset …" | accepted |
| VD-V43-02-1 | 02 | Expand grids `role="group"` named by their captions (div grids have no rows, so not `role="table"`); plot `role="img"` with the computed `plotAlt` | accepted |
| VD-V43-06-1 | 06 | the Library panel has no `data-lib-dialog` marker, which `_a11yTop()` looks for, so on 06 opening Library does not move focus to its `Close` or keep Tab inside (`Esc`, `×` and the backdrop still close it); found by grep, AUDIT-v43 opened Library on 01 only | fixed (v4.3, Fable): `data-lib-dialog` added to the 06 Library overlay root; browser check: focus → `Close`, Tab wraps among 10 focusables, `Esc` returns focus to the toolbar button |
| VD-V43-X-5 | 01–06 | the composer context chips (`@chart`, `@source`, …) are `<span class="chip">` with a click handler, so they cannot be reached by Tab; found by grep, not in PLAN-v43 | fixed (v4.3, Fable): the clickable chips on 01–06 are `<button type="button" class="chip">` (static chips stay spans); geometry identical to the span version (same x / y / width / height on 01 `agent`, `font: inherit` keeps the line height), words unchanged, focusable by Tab |

Notes (v4.3):
- AUDIT-v43 static checks: hex set per screen identical to v4.2; `index.html` and `support.js` identical; chrome identical to v4.2 once the three landmark attributes are stripped; per screen 01→06 `aria-label` 36 / 38 / 44 / 38 / 38 / 35, `aria-modal` 3, `aria-live` 1.
- AUDIT-v43 browser checks: focus → `Close` on open of the drawer and Expand on 01–06 (and Library on 01); wrap both ways; `Esc` returns focus to the opener; landmarks banner 1 · navigation 1 · main 1 on every screen; 0 unnamed buttons; console 0 errors; words unchanged.
- Measured baseline corrected without an html change: 02 `agent` closed 545, not 549 (re-measured v4.3; the v4.2 figure 549 was a measurement artefact).
- Brief / audit text that disagreed with the html (html kept): there are 3 close buttons per screen with `aria-label="Close"`, not 4 (the fourth `data-a11y-close` match is the selector in the focus code); the `Expand` control is an svg icon named `Expand conversation`, not a `⤢` glyph; on 03 the two `helper doc` buttons have a bound title and keep an `aria-label` from before v4.3; the AUDIT-v43 v4.2 column of `aria-label` counts (3 / 3 / 7 / 5 / 3 / 3) does not match the v4.2 backup files (3 / 3 / 40 / 8 / 5 / 5 occurrences), so only the v4.3 counts are used.
- Flows F00–F06 are unchanged. No AN-BE id, no Backend request item.

### 4.10 v4.4 cold-read review (Fable, docs E)

From PLAN-v44 and `work/v44/DECISIONS-v44.md`: three cold reads (R1 01–03, 27 findings; R2 04–06, 29; R3 cross-screen + docs, 24); review reports, not shipped. Html findings were fixed by `fix44.py` (78 asserted replacements) and a second step (dataset radio `title`, six `aria-label`s); browser check 00–06, every tweak, 0 console errors. Doc findings (R-13) were fixed in `docs/` by this package.

| Id | Screen | Item | Status |
|---|---|---|---|
| VD-V44-X-1 | 00, 05, 06 | level and authority are separate axes (guide P27): 05 `fd_0004` and 06 `dc_0003` keep `E4 · mini batch` with `QuantBT evidence`; 00 shows the rule on the ladder sub-label `… · level and authority are separate axes` and the `authority` header `title` | accepted |
| VD-V44-X-2 | 01–06 | candle border colours `#0f5c3a` / `#7c2626` sit outside the token block since v3.3 (chart series colours, same on every screen); kept; the README states the exception | accepted |
| VD-V44-X-3 | 01–06 | Activity labels keep the §19.3 vocabulary; the detail names how the interval ended (04 `running`: label `awaiting approval`, detail `ended 14:31Z · approved · receipt preflight pf_a1b2c3`) | accepted |
| VD-V44-X-4 | 05 | `1680 bars` written without a thousands separator; VD-V33-05-5 stands for the content | accepted |
| VD-V44-02-1 | 02 | `example` thread pins `@selected-range #456 → #551` with no overlay drawn | OWNER_DECISION (§3) |
| VD-V44-02-2 | 02 | the timed-out year scan has no artifact id: drawer row `timed out` `year scan · NOT_PERSISTED`; `an_0007` is only the REVIEW_READY analysis (replaces the VD-V42-02-5 wording) | accepted |
| VD-V44-03-1 | 03 | `problems` stamps `14:23Z`, so 03 precedes 04's 14:25Z; VD-V31-03-3 keeps its rule with the new value | accepted |
| VD-V44-04-1 | 04 | `agent` approval given at 14:26Z: header `Batch approved` is backed by card (`APPROVED`, `Batch approved` disabled), Budget summary, chip, Activity, `Next: wait for a worker → 05 Read`, Actions and drawer (corrects VD-V42-04-4) | accepted |
| VD-V44-04-2 | 04 | `pl_0002` rev 2 digest `4d7a…`, rev 3 `9b2f…`; rev 3 = the same six children with the cheapest check first, level `E4 · mini batch` | accepted |
| VD-V44-05-1 | 05 | `hidden · 409` kept (VD-V32-05-3): lane wording, not the registry `HIDDEN` state | accepted |
| VD-V44-05-2 | 05 | `run_p17_probe_7f2a` stays one id; the identity chip shows the window the tweak ran on (`window: w1 · 2024-07-01 → 2024-09-30` in `recover`) | accepted |
| VD-V44-06-1 | 06 | `dc_0002` is superseded only when `dc_0003` is accepted (`supersedes · dc_0002 · on accept · …`) | accepted |
| VD-V42-X-1 (note) | 00–06 | words closed `agent` 01 423 · 02 545 · 03 526 · 04 539 · 05 483 · 06 444; `recover` 382 · 539 · 520 · 622 · 529 · 475; 00 `ladder` 350 | note extended (OWNER_DECISION stays in §3) |

Corrections to older rows (edited in place above): VD-V42-04-4 (its claim was false; fixed v4.4), VD-V40-06-2 (card title text changed), VD-V31-03-3 (`14:23Z`), VD-V33-05-5 and VD-C6 (`1680 bars`), VD-V42-02-5 (replaced by VD-V44-02-2), VD-V32-05-3 (note VD-V44-05-1), VD-V40-04-8 (`Batch approved` on `pl_0001`).

Notes (v4.4):
- Three leftovers found by docs E and fixed by Fable in the same pass (html, 2026-10-13): 06 `recover` Context row `decisions` now `dc_0003 · PROPOSED · supersedes dc_0002 on accept` (was `dc_0003 valid · dc_0002 superseded`, VD-V44-06-1); 06 `agent` drawer `approvals` title now `dc_0002 waits for your review · Register 1.2.0 needs only the 7 gates · the agent recommends waiting for evidence`; the `%` button `aria-label="Percent scale"` on 04–06 too (was `price pane only`, the title copied by the v4.3 script).
- No AN-BE id, no Backend request item; review findings were hi-fi consistency only.


### 4.11 v5.0 items (guide v1.1 adoption, packages A–D, ids by Fable, docs E)

Ids, decisions and statuses as assigned by Fable on 2026-10-16 from the package A–D candidates (`work/v50/FABLE-VD.md`; rationale in the package reports A–D, scratchpad, not shipped). Status key: **accepted** = frontend / UIUX decision taken by Fable for P2 (hi-fi consistency with guide v1.1); **OWNER** = needs Bobby; **CODEX** = backend vocabulary / contract, carried in the Backend request (§7); **merged** = folded into a cross-screen id. Every screen spec lists the ids that touch it in its section 12.

V1.1: CODEX rows read as T or Q per `OWNERSHIP_AND_GAPS.md` §4a; OWNER rows per §4b. The status cells below keep their P4 values.

| Id | Screen | Decision | Status |
|---|---|---|---|
| VD-V50-X-1 | 01–06 | An absent run / binding is `UNBOUND` (§5.1, §11.6); `NOT_PUBLISHED` only for data the upstream did not publish | drawn v5.0 P2 on 01–06 |
| VD-V50-X-2 | 01–06 | Disabled reasons rendered inline and accessible, not only in `title` (§8.4) | drawn v5.0 P2 |
| VD-V50-X-3 | 01–06 | Header status chip = last Activity row; chip labels follow one state axis each (`awaiting approval` only for the Approval axis, `review ready` only for the Review axis) (§5.5, RV45-01) | drawn v5.0 P2 |
| VD-V50-X-4 | 01–06 | Exposure per evaluation unit with window refs; `EXPOSURE_REQUIRES_REVIEW` when unclear; no single `holdout untouched` flag (§17.6) | drawn v5.0 P2 |
| VD-V50-X-5 | 01–06 | Expand / focus conversation carries the composer and context chips (RV45-07) | drawn v5.0 P2 |
| VD-V50-X-6 | 00–06 | Word budgets are hi-fi measurements, not runtime caps (§8.4, §18.2); closes VD-V33-X-1, VD-V36-02-1, VD-V40-X-1, VD-V41-X-1, VD-V42-X-1 as "measurement only" | accepted |
| VD-V50-X-7 | 01–06 | Fixed experiments show a window chip, never `@fold`; `fold` wording only for WFO protocols (RV45-06) | drawn v5.0 P2 |
| VD-V50-X-8 | 01–06 | Tool names in Actions / drawer titles follow guide v1.1 §7.2 operations | drawn v5.0 P2 |
| VD-V50-X-9 | 02 | `Send to full verification` disabled reason = "needs a registered version", not `no evidence` (I12); not applicable on 04 / 05 (both work on a registered version) | drawn v5.0 P2 |
| VD-V50-X-10 | 00–06 | `ink-mute` is not used for meaningful text in the hi-fi (§8.5); the token itself stays VD-V43-X-1 with Bobby | drawn v5.0 P2 |
| VD-V50-X-11 | 05, 06, `index.html` | Journey cards open cold (`AVAILABLE`); `requires_run` only on actions that need a run (§8.3); descriptor change for `ai-native-next` (and `ai-native-read` if E1-only readouts are wanted); includes VD-V50-05-6 (package C: `requires_run false` proposed for 05) and VD-V50-PW-2 | OWNER + CODEX |
| VD-V50-00-1 | 00 | Landing read model (recent sessions, jobs, approvals, resume refs, coverage, ACL) has no §11.2 family | CODEX (Backend request) |
| VD-V50-00-2 | 00 | `errors` view lead cites `guide §19.5` on screen | drawn v5.0 P2 (citation dropped) |
| VD-V50-00-3 | 00 | P2 composition of 00: Resume / Start a conversation / Discuss a run / Explore capabilities as the product surface; `states`, `backlog`, `ladder`, `errors` stay as fixture views labelled as such | accepted |
| VD-V50-00-4 | 00 | Backlog names vs guide §9.2 wider scopes | drawn v5.0 P2 (`scope · …` line per backlog row) |
| VD-V50-00-5 | 00 | VD-F00-4 closes once the Atlas endpoint is scanned | accepted (P3 check) |
| VD-V50-00-6 | 00, 01 | 04_PORTAL §2 card descriptions for 00 / 01 are pre-guide | done: E rewrote 04_PORTAL §2; P2 (package A) copied both into `index.html` |
| VD-V50-01-1 | 01 | ETHUSDT / SOLUSDT / `vn-stock-daily` selectable for E1 data read; imported execution capability shown separately (§15.3) | CODEX for the capability split; drawn v5.0 P2 as an assumption (every dataset / symbol selectable for E1 read, imported-execution chip beside it, `title` says so) |
| VD-V50-01-2 | 01 | "workspace picker" renamed (alpha context ≠ Portal workspace) | drawn v5.0 P2 (`alpha context`); links VD-V32-X-1 |
| VD-V50-01-3 | 01 | Save brief has no §11.2 family | CODEX (Backend request) |
| VD-V50-01-4 | 01 | Hypothesis card status `DRAFT` → Proposal axis `PROPOSED` | drawn v5.0 P2 |
| VD-V50-01-5 | 01 | merged into VD-V50-X-5 | merged |
| VD-V50-01-6 | 01–06 | `Analyse with code` → `Analyze this` (Fable P2: applied on every screen, tool title stays `analysis.execute`) | drawn v5.0 P2 on 01–06 |
| VD-V50-01-7 | 01 | Header slot after the generic gate goes: selected-work status chip, no header CTA | drawn v5.0 P2 |
| VD-V50-01-8 | 01 | merged into VD-V50-X-7 | merged |
| VD-V50-02-1 | 02 | Split `Update chart` (preview.request) from `Apply change` (proposal.apply); supersedes VD-V31-02-5 | drawn v5.0 P2 |
| VD-V50-02-2 | 02 | New fixture view `study` = E1 analysis with source `UNBOUND` + cold entry | drawn v5.0 P2 |
| VD-V50-02-3 | 02 | Selection shown as UTC range + snapshot; `#456 → #551` only as display alias | drawn v5.0 P2 |
| VD-V50-02-4 | 02 | Proposal gets its own id on base `dr_0001`; `dr_0002` comes from the apply receipt | drawn v5.0 P2 |
| VD-V50-02-5 | 02 | Undo restore checkpoint id `dr_0005` (html collision with 03 `dr_0003` noted) | drawn v5.0 P2 |
| VD-V50-02-6 | 02 | "preview of accepted revision running" moment with latest-request-wins guard | drawn v5.0 P2 |
| VD-V50-02-7 | 02 | `Quick QuantBT probe` on 02 stays disabled with typed reason `SOURCE_UNBOUND`; supersedes VD-V40-02-2 | accepted |
| VD-V50-02-8 | 02 | “Plot this helper” (guide §18.3 binding flow: call-site, args, slice, pins, unit, alignment, pane) has no control; only the Library note names the rule. Chart interactions of §18.3 / §18.4 (colour / pane change = scene revision only, threshold drag writes nothing, drawings carry `known_at`, markers carry canonical time + render anchor, Ask on marker) not drawn | ABSENT; drawn on request (Bobby). P4 double-check |
| VD-V50-02-8 | 02 | merged into VD-V50-X-3 | merged |
| VD-V50-03-1 | 03 | CTA sequence `Check candidate` → `Review registration` / `Prepare experiment`; retires `Run with QuantBT`; supersedes VD-B7, VD-V31-03-2 | drawn v5.0 P2 |
| VD-V50-03-2 | 03 | Gate names / order / count are fixture data with a receipt id; failure stage from the receipt; supersedes VD-B3 | drawn v5.0 P2 |
| VD-V50-03-3 | 03 | Local syntax advisory visibly distinct from native gates (UXB-T016) | drawn v5.0 P2 |
| VD-V50-03-4 | 03 | E2 parity runs on 03 with a receipt (scope, tolerance, not covered) | drawn v5.0 P2 |
| VD-V50-03-5 | 03 | `clean` starts from accepted checkpoint `dr_0002` | drawn v5.0 P2 |
| VD-V50-03-6 | 03 | Version WARNING reworded to native semver reasons | CODEX wording; drawn v5.0 P2 with the `semver · registry reason` placeholder |
| VD-V50-03-7 | 03 | `Align and re-check` prepares a matched plan; compute approved on 04 | drawn v5.0 P2 |
| VD-V50-03-8 | 03 | merged into VD-V50-X-3 | merged |
| VD-V50-03-9 | 03 | New fixture views `registered` (post-register receipt), bytes-already-registered, parse TTL expired | drawn v5.0 P2: `registered` only; bytes-already-registered and parse-TTL-expired stay ABSENT (03 spec §11) |
| VD-V50-03-10 | 03 | Problems panel is a flat list (guide §6.4 asks parse / contract / output / behaviour groups with reason code, span, cause, fix); the validation drawer lacks `test suite version` and the receipt time; the “bytes already registered” report (`structural validation passed; registry already contains these bytes`) has no view; comparability `missing_axes` / `interpretation_limits` not drawn | ABSENT; drawn on request (Bobby). P4 double-check |
| VD-V50-03-10 | 03 | Runtime-pack selection on 03 (drawer `engine` resolves here; recipe on 04) | drawn v5.0 P2 |
| VD-V50-03-11 | 03 | Gate chip glyphs get a text equivalent | drawn v5.0 P2 |
| VD-V50-03-12 | 03 | merged into VD-V50-X-8 | merged |
| VD-V50-04-1 | 04 | Canonical counts for non-run nodes (validation / review nodes in `planned_nodes`?) | CODEX; drawn v5.0 P2 counting compute + reuse nodes only (`2 · 1 · 0 · 1 · 0`, `title` says so) |
| VD-V50-04-2 | 04 | Action-id naming `prepare_remaining` vs `review_remaining` + `dispatch_remaining`; header label "Review remaining work" | CODEX naming; drawn v5.0 P2 with the label `Review remaining work` and `Run the rest` disabled `APPROVAL_EXPIRED` |
| VD-V50-04-3 | 04 | Close VD-F04-5 with §6.5 / §8.3 and VD-F04-2 with §13.5 | accepted (E records) |
| VD-V50-04-4 | 04 | Reason codes beyond C05 are proposals for codex | CODEX |
| VD-V50-04-5 | 04 | P2 `recover` ids renumbered to C03 / C05 shape with a mapping note | drawn v5.0 P2 |
| VD-V50-04-6 | 04 | plan card summary lacks rivals, selection rule, the response when inconclusive and per-node `max_trials`; stop conditions appear only in the Expand JSON `stop_policy`; `Pause` acknowledgment state not drawn | ABSENT; drawn on request (Bobby). P4 double-check |
| VD-V50-05-1 | 05 | Mock `AVAILABLE` evidence for VS-D with C06 `PRESENT` shape and a mono placeholder value, non-performance metrics only; no Sharpe / PnL | drawn v5.0 P2 |
| VD-V50-05-2 | 05 | `decay`, `equity / folds` on fixed windows → `NOT_APPLICABLE` with native reason, label without "folds" | drawn v5.0 P2 |
| VD-V50-05-3 | 05 | Dock lane select gets an accessible label | drawn v5.0 P2 |
| VD-V50-05-4 | 05 | `[recover]` band label follows the window chip (w1) | drawn v5.0 P2 |
| VD-V50-05-5 | 05 | `ex_0001` on pending evidence shows review `WAITING_EVIDENCE` | drawn v5.0 P2 |
| VD-V50-05-6 | 05 | card `ai-native-read` `requires_run false` (package C) | merged into VD-V50-X-11 |
| VD-V50-05-7 | 05 | no control for Open Search / Freeze / Split (not even disabled); no cold run / experiment picker on 05 (the picker lives on 00); evidence panel cases `run still running` and `read permission denied` not drawn; review `STALE` on a new evidence revision not drawn | ABSENT; drawn on request (Bobby). P4 double-check |
| VD-V50-05-8 | 05, 06 | protected holdout view with its own exposure consent (guide §17.7) has no action on 05 or 06 | ABSENT; action id CODEX (03_BE item 33). P4 double-check |
| VD-V50-06-1 | 06 | `Register 1.2.0` always enabled when gates / permission allow; the diff is reviewed inside the registration confirmation step | drawn v5.0 P2 |
| VD-V50-06-2 | 06 | Fixture kinds: `dc_0002` `ACCEPT_FOR_NEXT_TEST` (assessment `PENDING`), `dc_0003` `REVISE`, `recover` rival 1 `CONTRADICTED_IN_SCOPE`, `hy_0003` `INCONCLUSIVE` · **P3 amendment:** `recover` rival 1 is `INCONCLUSIVE · fd_0004 · w2 pair confounded · still open` so that 05 and 06 agree (guide §12.4: confounded ≠ contradicted; P3-OPEN-B-6) | drawn v5.0 P2; amended v5.0 P3 |
| VD-V50-06-3 | 06 | `agent` view reshaped to the C07 deprioritize-while-pending fixture | drawn v5.0 P2 |
| VD-V50-06-4 | 06 | Child evidence `UNBOUND` (snapshot) vs `run · NOT_APPLICABLE` (layer meta): keep both | accepted |
| VD-V50-06-5 | 06 | New fixture views: post-register and source-only cold entry | drawn v5.0 P2 |
| VD-V50-06-6 | 06 | merged into VD-V50-X-3 | merged |
| VD-V50-06-7 | 06 | merged into VD-V50-X-4 | merged |
| VD-V50-06-8 | 06 | Drop `Activate · ADMIN only` from the agent card (activation lives in the Alpha version screen) | drawn v5.0 P2 |
| VD-V50-PW-1 | portal wiring | Entry action targets: Alpha Source `Suggest a controlled change` → 06; Search / Freeze `Discuss parameter behavior` → 05 | accepted |
| VD-V50-PW-2 | portal wiring | merged into VD-V50-X-11 | merged |
| VD-V50-P3-1 | 00, 03, 06 | Gold `#9a6a1f` on paper `#faf9f5` measures 4.47:1 (00 leads, 03 `problems` source rows, 06 preview counter); darker gold for paper, or a white / `#fdfbf5` chip under gold labels (`05_ACCEPTANCE.md` §5) | OWNER_DECISION (Bobby, token authority; links VD-V43-X-1) |
| VD-V50-P3-2 | 01, 02, 03, 06 | Editor / diff gutter line numbers in `#c9c5ba` (1.45–1.72:1): decoration, or `#4e5a6e` | VISUAL_DECISION_REQUIRED (Bobby) |
| VD-V50-P3-3 | 01–06 | Chart toolbar below ~630 px (1280 / 1440 chart column): horizontal scroll (drawn v5.0 P3) vs wrap vs collapsed drawing rail | VISUAL_DECISION_REQUIRED (Bobby) |
| VD-V50-P3-4 | 01–06 | Inline disabled reasons (`data-reason`) not referenced by their control (`aria-describedby` 0); the product shell wires ids | accepted for the product shell (FE); hi-fi keeps the visible span |

**Closures recorded in v5.0** (the status cell of each older row above carries the same note):

| Id | Was | v5.0 status | Closed by |
|---|---|---|---|
| VD-F01-1 | open (blank start in scope?) | resolved by guide v1.1 §6.2: Start blank / Use template create a workspace draft with provenance; P2 draws it | guide §6.2 |
| VD-F01-2 | open (pin before 02? where persisted?) | resolved by guide v1.1 §6.2: the pin is optional and persists as a context revision | guide §6.2 |
| VD-F02-1 | open (no pinned `dr_0001`) | resolved by guide v1.1 §6.3: cold entry with inline create / picker, chat usable | guide §6.3 |
| VD-F04-2 | open (who creates the preflight) | resolved by guide v1.1 §13.5: JIT preflight by the dispatcher; a pre-approval preflight only with a visible expiry | VD-V50-04-3 |
| VD-F04-5 | OWNER_DECISION (card without alpha) | resolved by guide v1.1 §6.5 / §8.3: card `AVAILABLE`, action-level `DEPENDENCY_REQUIRED` | VD-V50-04-3 |
| VD-F05-4 | open (codex) | narrowed by guide v1.1 §11.6: native values (`PENDING_RUN_EVIDENCE`, `NOT_PUBLISHED`) kept inside the C06 wrapper; codex keeps the vocabulary | guide §11.6 |
| V2-R5 | accepted (header CTA = the only gate) | superseded by guide v1.1 §6.2 (no single gate; per-action affordances) | guide §6.2 |
| VD-V33-01-3 | open (chip without visible `· inferred`) | fixed in v3.4 by VD-V34-01-1 (the row was never updated) | VD-V34-01-1 |
| VD-V40-06-2 | open (two reasons for one Register) | superseded by VD-V50-06-1 | VD-V50-06-1 |
| VD-V33-X-1, VD-V36-02-1, VD-V40-X-1, VD-V41-X-1, VD-V42-X-1 | OWNER_DECISION (word budgets) | closed as "measurement only": word budgets are hi-fi measurements, not runtime caps (guide §8.4, §18.2) | VD-V50-X-6 |

Notes (v5.0):
- Every OWNER item is in §3; every CODEX item is in the Backend request §7 (items (17)–(29)).
- VD-V50-00-6: the brief of docs package E v5.0 limits its edits to `00_README.md`, `01_IA_AND_WIRING.md`, `02_SOURCE_BASIS.md` and this file, so the two card descriptions in `04_PORTAL_WIRING.md` §2 are not rewritten here; open for Fable (P1 review) or P2.
- `04_PORTAL_WIRING.md` was edited by package D (§8, resolver and return context); VD-V50-00-6 and VD-V50-PW-1 point there.
- Html is unchanged in P1: every "accepted (P2)" item is a change for the P2 html pass, recorded in the screen specs as `mock: DIVERGES (P2)`.
- **v5.0 P2 (2026-10-16, Fable + packages A–D):** every "accepted (P2)" row above now reads `drawn v5.0 P2`; the screen specs record the result in their section 11 (`mock` MATCHES / partial / ABSENT) and section 12. P2 additions decided by Fable during the pass: VD-V50-01-6 applies to all screens 01–06; VD-V50-X-9 is not applicable on 04 / 05; a `#<view>` URL fragment opens that fixture view on every screen (00 Resume rows link `04 #recover`, `02 #agent` and `05`; `Start a conversation` links `01 #empty`; corrected in P3, P3-OPEN-B-17); the fixture switcher is labelled `fixture:` (title `fixture views of this screen · not product states`) and lists every view, including 00 `landing` / `empty` / `steps`, 02 `study`, 03 `registered`, 04 `intent`, 05 `available`, 06 `registered` / `source`; disabled reasons are inline `data-reason` spans (dock toolbars keep `title`-only reasons, recorded per spec); `ink-mute` lines per file 24 / 45 / 44 / 48 / 37 / 39 / 40 → 7 / 10 / 10 / 9 / 10 / 10 / 11 (chrome CSS, decoration, disabled buttons, chart axis only); hex sets, chrome blocks and `support.js` unchanged. 03 `problems` header chip reads `fix proposed` (Proposal axis), never `awaiting approval` (VD-V50-X-3). New fixture ids on 02 / 03: `pp_0001`, `pv_0001–0003`, `an_0006`, `gr_0004` / `gr_0005`, `vt_0001`, snapshot `fixture-600 · seed 20261008`; 04 `recover` ids renumbered to the C03 / C05 shape (mapping in 04 spec §3). Runtime-pack values on 03 are plain placeholders (`analyzer current · loader current`); `<value>` is used only where a number would stand (05 `TRADE_COUNT`, Sharpe, max drawdown).
- Closures and supersessions recorded in P2: VD-V42-02-9 (drawer `snapshot` row) superseded by the 02 fixture snapshot ref (VD-V50-02-3); VD-F02-2 partly resolved (02 `Undo` now restores checkpoint `dr_0005`; `Reject` / `Yes · switch to Build` / `No` still have no handler); VD-V40-02-2 superseded by VD-V50-02-7 (probe disabled `SOURCE_UNBOUND` in every 02 view, wording `no run source bound · registration lives on 03`); VD-V40-06-3 stays open (`capsule exported` header chip in 06 `agent` / `recover`); VD-E6 (`Stop` unnamed) stays open.
- **v5.0 P3 (2026-10-16, acceptance pass, Fable + packages A–B):** results in `docs/05_ACCEPTANCE.md` (UXB-T001…T100 traceability 100 / 100 cited, RV45 → tests, VS-A…G journeys 42 / 67 steps MOCKED, responsive 1280 / 1440 / 1680, contrast, accessibility, DoD, §24.1 phase report; verdict MOCK_ACCEPTED). Html fixes: header row 1 wraps below ~1440, chart toolbar scrolls, footer labels in ink (01 / 02 / 04), 05 readout wrap, 03 `CONFOUNDED`, 06 `recover` strings (VD-V50-06-2 amended) and `Prepare next experiment` title, 01 / 02 legend `aria-label`. Specs: §8.1 P3 bullet, §12 line, new §11 rows 00-T22, 01-T35, 02-T37, 03-T42, 04-T13, 05-T14; 01-A10 and 04-A15 `partial`. New decisions VD-V50-P3-1 … P3-4 above (three for Bobby, one accepted for the FE shell). RV45-05 maps to VD-V50-04-2, 04-3, 04-5 and X-8 (no new id, P3-OPEN-A-14).
- Not drawn in P2 (ABSENT, per spec §11): registry / capability / session-list unavailable states on 00; resume twice, cross-workspace and deep-link allowlist (backend); 05 bound to a `run_ref` from 00; 02 proposal `STALE` and preview-failure states; 03 bytes-already-registered, parse-TTL-expired and no-source cold entry; E0 / E1 placement in the 00 `ladder` view still DIVERGES from guide §2.3.

## 5. Backend requests still open (for codex)

V1.1 title: Backend requests still open, owner per V1.1. The heading keeps its P4 wording as history; each item below carries its owner from `OWNERSHIP_AND_GAPS.md` §3.

v5.0: see §7.

v4.4: no backend item · review findings were hi-fi consistency only.

None of AN-BE-01…10 is approved. The hi-fi needs no new field beyond §18. The frontend-relevant questions are unchanged from v1:

```text
Backend request · V1.1 owner T, absorbed into item 4
- Endpoint/field needed: AN-BE-09 typed activity enum (9 labels + whether a "preview ready" sub-state is exposed)
- UI reason: activity chip in header row 1 of every workbench screen; V2-R6 / VD-E5
- Current impact: 01–06 render labels from static copy
- Proposed schema: (proposal only — codex decides) { state: enum, sub_state?: "ready", task_id, run_id? }

Backend request · V1.1 owner T, row A
- Endpoint/field needed: run cancel action (or an explicit "not cancellable" flag) on the run resource
- UI reason: 04 running shows `cancel run · NOT_AVAILABLE`; §12.4 says offer cancel only if the backend has it
- Current impact: 04 running
- Proposed schema: (proposal only) `capabilities.cancel: bool` on GET /research/runs/{id}/progress
```

V1.1 note: at the baseline, `7818d563:packages/contracts/openapi/research-progress.openapi.json:80` researchProgressCancelV1 is an ADMIN-only cooperative cancel; the UI offers it only when the actor may, and non-admin cancel would be a Q request. Row A of `OWNERSHIP_AND_GAPS.md` §3.

**v3.2 picker request (summary; full text in `04_PORTAL_WIRING.md` §6 item 5):** a workspace list for the picker, i.e. registered versions plus the drafts of the actor's workspace. `GET /api/v1/alphas` takes no query today (`list_alphas_api_v1_alphas_get` has `query?: never` in `packages/contracts/generated/portal-api.d.ts`), and no endpoint returns drafts `dr_*` (AN-BE-09). This is not a new AN-BE id.

V1.1 note: at the baseline, `7818d563:packages/contracts/openapi/research-alpha-import.openapi.json:13` researchAlphaRegistryListV1 takes `workspace_id` and `alpha_id`; workspace drafts `dr_*` stay AI Native N04. Row B of `OWNERSHIP_AND_GAPS.md` §3.

**v3 journey / registry request (summary; the full text is the Backend request in `04_PORTAL_WIRING.md` §6, not repeated here):**
- journey descriptor `quantbt_journey` revision 5 → 6: phase `ai_native_loop` at ordinal 3 with 7 `RESEARCH_SCREEN` cards (`ai-native-loop` … `ai-native-next`, target_keys `ai_native_loop` … `ai_native_next`; `requires_alpha` on 04–06, `requires_run` on 05–06), as in `04_PORTAL_WIRING.md` §2;
- route resolver for the new target_keys → `/research/quantbt/ai-native[/start|/write|/refine|/verify|/read|/next]`, and the existing picker `/research/quantbt/runs?to=ai_native_read|ai_native_next`;
- registry: `QUANTBT_RESEARCH.screen_ids` += 7 `AI_NATIVE_*_SCREEN` plus matching `screens[]` entries; no new feature, no sidebar item (PLAN-v3 D3);
- AN-BE-01…10 (§1) are not needed to mount the cards; they are needed for runtime. Two flow items ask codex to number a new id: VD-F00-4 and VD-F05-1 (`AN-BE-NEW (codex to number)`).

**v4.0 Backend request (@codex; agent experiment upgrade, upgrade guide V1).** Six items; every schema is a proposal only, codex decides. None is needed to mount the screens; all are needed for runtime.

```text
Backend request (v4.0, @codex)
1. Business tools catalog + response envelope · owner V1.1: T (+P)
- Endpoint/field needed: tool catalog (guide V1 §17.1: analysis.execute, market.find_episodes, experiments.prepare, experiments.request_execution, research.record_finding) and one envelope (§17.2) carrying task_id · idempotency_key · budget_ref · exposure_ref, plus a usage receipt per call
- UI reason: Actions popover titles name the tool; usage rows (cpu, MiB, tokens, tool rounds) and receipts (an_0007) are shown on 01–06 `agent`
- Current impact: 01–06 `agent` render tool names and usage as static example telemetry (`example · not measured`)
- Proposed schema: (proposal only — codex decides) { tool, task_id, idempotency_key, budget_ref, exposure_ref, result_ref, usage: { cpu_s, mem_mib, tokens_in, tokens_out, tool_rounds, wall_s }, receipt_id }

2. Experiment plan schema + one approval per batch · owner V1.1: T
- Endpoint/field needed: plan schema `ai_native.experiment-plan.proposed.v1` (plan_id, plan_revision, mode, children with kind / depends_on, comparability, budget) and an approval resource with scope = batch, approval_binding = plan digest, expires_at; a new child or a wider window raises plan_revision and needs a new approval
- UI reason: 04 `agent` Experiment plan `pl_0001` (`APPROVED` since v4.4, was `READY_TO_APPROVE`; `digest sha256 7c1e…`, `approved 14:26Z · expires 14:55Z · one per batch`, `Batch approved` disabled, `Cheapest check only`); 04 `recover` `pl_0002 · rev 2` `READY_TO_APPROVE` with `Approve batch`
- Current impact: 04 `agent` (static plan JSON in Expand); header CTA was single-probe in v4.0 (VD-V40-04-4); v4.2 header `Batch approved` (disabled) / `Re-approve batch`, fixed
- Proposed schema: (proposal only) { plan_id, plan_revision, mode: "MATCHED_FIXED_BATCH", children: [{ node_id, kind, depends_on[] }], comparability: enum(COMPARABLE_FOR_QUESTION | CONFOUNDED | NOT_COMPARABLE | INSUFFICIENT_BINDING), budget: { max_new_runs, max_concurrent_heavy }, approval: { scope: "batch", approval_binding: "<plan digest>", expires_at } }

3. Budget read model + exposure ledger read model · owner V1.1: T
- Endpoint/field needed: per task / branch budget (compute: heavy slots, new runs, cpu; model: tokens, tool rounds; queue position) and an exposure ledger per research branch (what was read: retrospective, one-touch fold, holdout untouched), carried on Branch
- UI reason: Context `compute` / `model` / `exposure` on 01–06 `agent`; 04 Budget summary; Branch title `exposure carried · holdout not reset`
- Current impact: 01–06 `agent` Context rows and 04 Budget summary are example values
- Proposed schema: (proposal only) budget: { compute: { heavy_used, heavy_max, new_runs, cpu_s }, model: { tokens_in, tokens_out, tool_rounds }, queue: { position, eta_s? } } · exposure: { branch_id, entries: [{ ref, kind: "retrospective" | "one_touch" | "holdout", read_at }], holdout_state: "untouched" | "touched" }

4. Activity enum extension (§19.3) + controls · owner V1.1: T
- Endpoint/field needed: AN-BE-09 activity enum extended with the §19.3 labels (fetching context, computing statistics, validating source, waiting for approval, waiting for resource, running QuantBT, waiting for evidence, review ready) and the §19.5 error states; control actions stop / pause / steer / resume / branch with their effects; whether `capsule exported` is a label (VD-V40-06-3)
- UI reason: Activity rows and the five-button controls row on 01–06 `agent`; `cancel run · NOT_AVAILABLE · Run Progress only`
- Current impact: 01–06 `agent` Activity is static copy
- Proposed schema: (proposal only) { state: enum, detail, usage_ref?, at } · controls: { stop: bool, pause: bool, steer: bool, resume: bool, branch: bool, cancel_run: false, reasons: {…} }

5. Research relations + Alpha Research Profile + capsule read model · owner V1.1: T
- Endpoint/field needed: explicit relations (derived_from_source, tested_by_run, supports_hypothesis, contradicts_hypothesis, motivated_by_finding, rejected_in_scope) with scope; a profile read model (core idea, invariants, decisions, evidence state, owner user | agent per field); a capsule manifest of refs (App B)
- UI reason: 06 `agent` Decision proposal `relations` / `rejected`, Context `core idea · invariants · decisions`, `Export capsule` `cap_0001 · refs only`; 05 `fd_0003` `tested_by_run`
- Current impact: 05, 06 `agent` static
- Proposed schema: (proposal only) relation: { from_ref, to_ref, kind, scope, author } · profile: { alpha_id, core_idea{value, owner}, invariants[{value, owner, approved_at}], decisions[] } · capsule: { capsule_id, refs: { runs[], findings[], plans[] }, data_copied: false }

6. ANX-00 measurement baseline fields · owner V1.1: T
- Endpoint/field needed: the guide V1 §22 ANX-00 baseline measurements (latency per level, model / compute usage per task, queue wait) so the UI can replace `example · not measured` with real telemetry
- UI reason: every usage figure on 01–06 `agent` is titled `example · not measured`; 00 `ladder` lists ANX-00 as `docs only`
- Current impact: 01–06 `agent` usage rows; 00 `ladder` phase row
- Proposed schema: (proposal only) { metric, level: "E0".."E5", p50, p95, unit, window, measured_at }
```

**v4.1 addendum (@codex; recover pass, upgrade guide V1).** Five items continue the v4.0 numbering; every schema is a proposal only, codex decides. None is needed to mount the screens; all are needed for runtime.

```text
Backend request (v4.1 addendum, @codex)
7. Error state → reason-code mapping for the 13 §19.5 labels · owner V1.1: T
- Endpoint/field needed: one typed error object per task / tool call mapping each UX label (source changed · context stale · analysis timed out · output truncated · not comparable · profile not opened · waiting for resource · quota limited · approval expired · submit outcome unknown · evidence pending · provider unavailable · review pending) to a backend reason code, plus what ran, what did not run, the next valid action and the receipt refs
- UI reason: every `recover` error chip `title` reads label · what ran · what did not · next action; 00 `errors` lists the same four columns; the UI must not infer them
- Current impact: 01–06 `recover` chips and 00 `errors` are static copy
- Proposed schema: (proposal only) { label, reason_code, state, ran: [ref], not_ran: [ref], next_action: { kind, target_ref? }, receipt_refs: [ref], retryable: bool }

8. experiments.read_status: SKIPPED vs FAILED vs OUTCOME_UNKNOWN + reconcile result · owner V1.1: T (+Q)
- Endpoint/field needed: per child node a status enum that separates SKIPPED (never admitted, no run, no evidence), FAILED (run exists with a receipt) and OUTCOME_UNKNOWN (request sent, receipt not persisted); a reconcile call keyed by the command key that returns the run id if it was admitted
- UI reason: 04 `recover` `submit outcome unknown` → `Reconciled: the probe was admitted as run_p17_probe_7f2a …`; 05 `node B w1 · SKIPPED · binding failure · no evidence`
- Current impact: 04, 05 `recover`
- Proposed schema: (proposal only) child: { node_id, status: "PENDING" | "ADMITTED" | "COMPLETED" | "FAILED" | "SKIPPED" | "OUTCOME_UNKNOWN", reason_code?, run_id?, receipt_id? } · reconcile: { command_key } → { found: bool, run_id?, admitted_at? }

9. Analysis estimate vs usage receipt + next_cursor (§17.2 envelope) · owner V1.1: T
- Endpoint/field needed: an estimate before run (cpu, memory, source of the estimate) separate from the usage receipt after run, a wall-limit outcome, a row cap with `truncated` and `next_cursor`, and rerun with the same binding as a new revision
- UI reason: 02 `recover` `estimate · ≤ 2 s cpu · ≤ 128 MiB · before run` vs `usage · 0.6 s cpu · 74 MiB · receipt an_0008`; `analysis timed out`; `8 of 14 matches returned · next cursor available`; `Rerun · same binding`; 04 Budget summary `estimate`
- Current impact: 02, 04 `recover` (usage is example telemetry)
- Proposed schema: (proposal only) envelope += { estimate: { cpu_s, mem_mib, wall_s?, basis: "profile_telemetry" }, usage_receipt_id, outcome: "OK" | "TIMED_OUT" | "TRUNCATED", page: { returned, total, next_cursor? }, revision, supersedes_revision? }

10. Comparability result with the difference list · owner V1.1: T
- Endpoint/field needed: the comparability check returns its code plus the fields that differ, the fields that are the same and what the difference is confounded with
- UI reason: 03 `recover` `NOT_COMPARABLE` with `differs · data snapshot ds_2024q3 vs ds_2024q4 · sizing notional 1.0 vs 1.5`, `same`, `confounded by`
- Current impact: 03 `recover`
- Proposed schema: (proposal only) { code: "COMPARABLE_FOR_QUESTION" | "CONFOUNDED" | "NOT_COMPARABLE" | "INSUFFICIENT_BINDING", differs: [{ field, baseline, candidate }], same: [field], confounded_by: [field], next_action? }

11. Decision supersedes + profile strengths + capsule export policy / redaction count · owner V1.1: T
- Endpoint/field needed: decision records with actor, reason, `supersedes` and valid / superseded state; profile `strengths` with owner and source; capsule export with the policy applied and a redaction count; delegated research flag stays NOT_ENABLED
- UI reason: 06 `recover` `supersedes · dc_0002 · on accept …` (v4.4, was `superseded 15:11Z`), Context `strengths` / `decisions`, `grant · approved plan only · delegated research NOT_ENABLED`, `cap_0002 · 2 refs redacted`
- Current impact: 06 `recover`
- Proposed schema: (proposal only) decision: { decision_id, actor, reason, supersedes?, state: "VALID" | "SUPERSEDED", superseded_at? } · profile.strengths: [{ value, owner, source_ref }] · capsule: { capsule_id, refs, export_policy_id, redacted_count, data_copied: false } · grant: { level, delegated: "NOT_ENABLED" }
```

**v4.2 addendum (@codex; details pass, upgrade guide V1).** Five items continue the numbering; every schema is a proposal only, codex decides. None is needed to mount the screens; all are needed for runtime.

```text
Backend request (v4.2 addendum, @codex)
12. Receipt refs with lane and open target · owner V1.1: T
- Endpoint/field needed: each receipt the task produced or read (analysis, preview, preflight, run, evidence, review, finding) with its lane and a resolver target the UI can open read-only; persisted state (persisted, not persisted, pending)
- UI reason: Details drawer `receipts` rows with `open ›` on 01–06 `agent` / `recover` (e.g. 02 `an_0007 · scratchpad lane`, 05 `review` `NOT_PERSISTED · evidence lane`); upgrade guide V1 §19.3 receipt link, §16.2 no model-made href
- Current impact: 01–06 drawer receipts are static; most `open ›` links have a title but no target
- Proposed schema: (proposal only — codex decides) { receipt_id, kind, lane: "scratchpad" | "preview" | "run" | "evidence" | "research_memory", state: "PERSISTED" | "NOT_PERSISTED" | "PENDING", open: { target_key, params } }

13. Tools-called audit rows · owner V1.1: T
- Endpoint/field needed: per task the ordered tool calls (tool name, outcome, usage ref), approvals used (approval id, actor, digest, expires_at, state), task transitions and model turn / tool round counts; no model reasoning text
- UI reason: Details drawer `audit` (`tools called` · `approvals` · `transitions` · `model turns`) on 01–06; 01 `0 · free discussion` vs Context `1 tool round` (VD-V42-X-2); `fetching context` retrieval skipped / ran
- Current impact: 01–06 drawer audit is static copy; tool names only in titles
- Proposed schema: (proposal only) { task_id, tool_calls: [{ seq, tool, outcome, usage_ref?, at }], approvals: [{ approval_id, actor, plan_digest, expires_at, state }], transitions: [{ from, to, at }], model: { turns, tool_rounds }, retrieval: { ran: bool, reason?, refs: [ref] } }

14. Binding details object · owner V1.1: T
- Endpoint/field needed: one binding object per task / artifact: alpha + version, source digest, dataset + symbol + timeframe, snapshot id, information cutoff, clock semantics (timezone, bar-open / bar-close), engine / image, exposure ref; each field typed when unresolved
- UI reason: Details drawer `binding` on 01–06 (`snapshot` / `cutoff` `NOT_RESOLVED`, `clock` `UTC-naive · bar close · no offset applied`); upgrade guide V1 §19.2 details in a drawer, §6.1 input semantics
- Current impact: 01–06 drawer binding is static; typed absences drawn as `NOT_RESOLVED`
- Proposed schema: (proposal only) { alpha_id, version, source_digest, dataset_id, symbol, timeframe, snapshot_id | null, cutoff | null, clock: { tz: "UTC_NAIVE", bar_time: "close" }, engine: { kind, image }, exposure_ref, unresolved: [field] }

15. Event study response + context pack layers · owner V1.1: T
- Endpoint/field needed: a candle-reader response with the context pack layers (summary of the viewport, detail of the asked range, wider block; bar index mapping, closed bars only, gaps, cutoff) and an event study per horizon (events, censored, overlapping, forward return with its distribution) with the censoring policy
- UI reason: 02 `agent` Expand `context pack · three layers · structured data, never a screenshot` and `event study · after a long-wick episode · not a strategy backtest · no sizing, cost or fill path`; upgrade guide V1 §6.1, §6.5
- Current impact: 02 `agent` (fixture arithmetic; forward return `synthetic · not shown`, VD-V42-02-1)
- Proposed schema: (proposal only) context_pack: { layers: [{ name: "summary" | "detail" | "block", from_bar, to_bar, bars, closed_only, gaps: [range], cutoff? }] } · event_study: { event_def_ref, horizons: [{ bars, events, censored, overlapping, forward_return?: { mean, dispersion } }], censor_policy: "EXCLUDE", resampling?: { method, config } }

16. Comparability diff for CONFOUNDED / INSUFFICIENT_BINDING + profile evidence state · owner V1.1: T
- Endpoint/field needed: item (10) extended so `CONFOUNDED` names the variables that moved together and `INSUFFICIENT_BINDING` names the unresolved binding field; a profile evidence-state read model (observations with refs and scope, hypotheses with rivals and refutation, decisions, strengths, invariants with provenance)
- UI reason: 05 `recover` `pair` `A w2 × B w2 · CONFOUNDED` (two variables moved, same snapshot); 04 `recover` `INSUFFICIENT_BINDING · runtime unresolved`; 06 drawer `evidence state`
- Current impact: 04, 05 `recover`; 06 `agent` / `recover` drawer
- Proposed schema: (proposal only) comparability += { moved: [field], unresolved: [field] } · evidence_state: { observations: [{ ref, scope }], hypotheses: [{ ref, rivals: [ref], refutation, author }], decisions: [{ ref, state, actor }], strengths: [{ value, owner }], invariants: [{ value, provenance }] }
```

**v4.3 (accessibility pass, guide v0.4 §26.4): no backend item.** No new AN-BE id and no Backend request addendum; landmarks, dialog semantics, focus handling, names, the `aria-live` Activity list and reduced motion are frontend only. Throttling the live announcements is part of the runtime, not of a contract (VD-V43-X-4).

## 6. v5.0 index — EXISTING / EXTEND / NEW / OPTIONAL (guide §9.2, §11.2, §14.1, §14.6)

Guide v1.1 §25.3 makes this file the **index / backlog** that maps the hi-fi onto the backend documents and schemas; it does not restate normative backend text (that belongs to codex, §7, and to the machine-readable schemas in `packages/contracts/**`). AN-BE-01…10 keep their ids (guide §9.2: "do not renumber"); the v4.0 `AN-BE-NEW (codex to number)` items (experiment compiler, resource governor, exposure ledger, tools envelope) map onto rows N09, N17, N13 and N02 / N03 below before codex decides whether any needs a new id.

Status:
- **EXISTING** = a guide §14.1 `[BASELINE]` Research endpoint the loop reads or deep-links as it is (the adapter only binds refs).
- **EXTEND** = a §14.1 baseline endpoint plus an adapter with new semantics (the "adapter" column of §14.1).
- **NEW** = a guide §11.2 `[UPGRADE]` family under the proposed prefix `/api/v1/research/ai-native` (proposal, not a production endpoint; codex may rename, keeping semantics), or a module with no public family.
- **OPTIONAL** = a guide §1.1 `[OPTIONAL]` capability that never blocks the core release (§26.4); it renders as typed unavailable.

Dependency gates (guide §14.6, "must close before core compute"): **G1** authorized source read · **G2** command dedupe + lookup at the run authority · **G3** aggregate / shared resource admission · **G4** context-aware navigation · **G5** exact-binding evidence read. A missing gate makes only the dependent action `NOT_ENABLED` / `DEPENDENCY_REQUIRED`; chat, reading and valid analysis stay usable.

| # | Capability | AN-BE | Guide module (§9.1) | Status | Surface (guide §14.1 / §11.2) | Gate | Owner | Spec sections that depend on it | V11 status | Owner V1.1 |
|---|---|---|---|---|---|---|---|---|---|---|
| X01 | Engine / route knowledge | 03 | admission facade (read) | EXISTING | `GET /api/v1/research/quantbt/atlas` (versioned capability / authoring pack; never admission) | none | Research | 00 §3, §6; 01 §7 (route chip) | EXISTING_CONFIRMED · `7818d563:packages/contracts/openapi/research-foundation.openapi.json:114` researchEngineAtlasGetV1 | Q |
| X02 | Run Library read | 08 | persisted evidence / native read | EXISTING | `GET /api/v1/quantbt/runs` | G5 | Research | 00 §7; 05 §2, §7 | EXISTING_CONFIRMED · `7818d563:packages/contracts/openapi/research-run-library.openapi.json:13` researchRunLibraryListV1 | Q |
| X03 | Split / Search / Freeze | 08 | persisted evidence / native read | EXISTING | `GET /api/v1/quantbt/runs/{id}/split` · `/search` · `/freeze` | G5 | Research | 05 §7, §10 | EXISTING_CONFIRMED · `7818d563:packages/contracts/openapi/research-split.openapi.json:13` researchSplitDetailGetV1 · `research-search.openapi.json:13` researchSearchDetailGetV1 · `research-freeze.openapi.json:13` researchFreezeDetailGetV1 | Q |
| X04 | Replay (modelled source events only) | 08 | persisted evidence / native read | EXISTING | `GET /api/v1/quantbt/runs/{id}/execute/replay` | G5 | Research | 05 §10 | EXISTING_CONFIRMED · `7818d563:packages/contracts/openapi/research-replay.openapi.json:13` researchReplayDetailGetV1 | Q |
| X05 | History / Compare | 10 | persisted evidence / native read | EXISTING | `GET /api/v1/research/alphas/{id}/lineage` · `/compare` | G5 | Research | 05 §10; 06 §7 | EXISTING_CONFIRMED · `7818d563:packages/contracts/openapi/research-attempt-lineage.openapi.json:21` researchAttemptLineageGetV1 · `research-compare.openapi.json:13` researchCompareGetV1 | Q |
| X06 | Report / release candidate (deep link only) | none | existing authority | EXISTING | `GET /api/v1/quantbt/runs/{id}/report`; RC surface | G4 | Research | 05 §10 | EXISTING_CONFIRMED · `7818d563:packages/contracts/openapi/research-report.openapi.json:21` researchReportDetailGetV1 · `research-release-candidate.openapi.json:21` researchReleaseCandidateComposeGetV1 | Q |
| T01 | Navigation targets and return context | none (registry), 05 (ACL) | navigation resolver | EXTEND | `GET /api/v1/research/journey`, `GET /api/v1/portal/registry` + N15 | G4 | codex | `04_PORTAL_WIRING.md` §8; every spec §10 | CONSUMER_EXTENSION over `7818d563:packages/contracts/openapi/research-foundation.openapi.json:21` researchJourneyGetV1; AI Native cards BOBBY_UPSTREAM_GAP BR-09 | T |
| T02 | Pick alpha + workspace drafts / profile | 09, 10 | session / artifact service | EXTEND | `GET /api/v1/research/alphas?workspace_id=…` + N04 drafts (stable paging) | G1 | codex | 01 §2; 02–06 §2 (alpha context, VD-V50-01-2) | CONSUMER_EXTENSION over `7818d563:packages/contracts/openapi/research-alpha-import.openapi.json:13` researchAlphaRegistryListV1 | T |
| T03 | Data choice + bars / data binding, read capability apart from run admission | 06 | data snapshot adapters | EXTEND | `GET /api/v1/research/datasets/catalog-v2`, symbols, bar-metadata + N08 | none | codex | 01 §6; 02 §6 (VD-V50-01-1) | CONSUMER_EXTENSION over `7818d563:packages/contracts/openapi/research-dataset-index.openapi.json:11` researchDatasetCatalogGetV2, `:100`, `:249`; bars reader BR-17 | T |
| T04 | Parse / gates / register facade (exact bytes, native order and reasons, reuse when already registered) | 01, 02 | admission facade | EXTEND | `POST /api/v1/research/alphas/import/parse` · `/gates` · `/register` + N05 / `POST /authoring/registrations` | G1 | codex + Research | 03 §5, §7; 06 §5, §7 | CONSUMER_EXTENSION over `7818d563:packages/contracts/openapi/research-alpha-import.openapi.json:30` / `:47` / `:65` | T (+Q) |
| T05 | Setup / preflight / run with permit, JIT preflight and resource admission | 02, 09 | compiler / grants → governor → admission | EXTEND | `GET …/runs/version-options` · `/setup-options`, `POST …/runs/window-suggestions`, `POST /api/v1/research/preflights`, `POST /api/v1/research/runs` | G2, G3 | codex + Research | 04 §5, §7, §9 | CONSUMER_EXTENSION over `7818d563:packages/contracts/openapi/research-run-setup.openapi.json:11` / `:133` / `:281`, `research-preflight.openapi.json:21`, `research-run-create.openapi.json:21`; imported-alpha admission BOBBY_UPSTREAM_GAP BR-13 | T (+Q) |
| T06 | Progress as a normalized projection with upstream status | 09 | snapshot + event projection | EXTEND | `GET /api/v1/research/runs/{id}/progress` · `/events` · `/console` · `/requested-spec` | G5 | codex | 04 §7; 05 §7 | CONSUMER_EXTENSION over `7818d563:packages/contracts/openapi/research-progress.openapi.json:13` / `:26` / `:50` / `:64` | T |
| T07 | Evidence read: C06 wrapper, lanes kept apart, native `read_authority` / revision | 08 | persisted evidence | EXTEND | `GET /api/v1/quantbt/runs/{id}/evidence` · `/evidence/series` | G5 | codex + Research | 05 §6, §7 | CONSUMER_EXTENSION over `7818d563:packages/contracts/openapi/research-evidence.openapi.json:13` researchEvidenceHubGetV1, `:25` researchEvidenceSeriesGetV1 | T (+Q) |
| N01 | Sessions, snapshot, events, context revisions | 09, 05 | session / task; snapshot projection | NEW | `POST /sessions`, `GET /sessions/{sid}/snapshot`, `GET /sessions/{sid}/events`, `PATCH /sessions/{sid}/context` | none | codex | every spec §4, §7 | CONSUMER_EXTENSION | T |
| N02 | Messages / turns (and the v4.0 tools envelope) | 09, 05 | session + provider adapter | NEW | `POST /sessions/{sid}/messages` | none | codex + AI engineer | 01 §5, §7 | CONSUMER_EXTENSION | T (+P) |
| N03 | Task controls | 09 | session / task | NEW | `POST /tasks/{tid}/control` | none | codex | 04 §5; 05 §5; Activity of 01–06 | CONSUMER_EXTENSION | T |
| N04 | Drafts, revisions, proposal apply / reject, restore | 09, 07 | session / proposals + artifact service | NEW | `POST /drafts`, `POST /drafts/{did}/revisions`, `POST /proposals/{pid}/apply` · `/reject`, `POST /drafts/{did}/restore` | G1 | codex | 01 §5; 02 §5; 03 §5; 06 §5 | CONSUMER_EXTENSION | T |
| N05 | Authoring validations (E2) | 01 | bounded analysis + preview workers | NEW | `POST /authoring/validations` | G1 | codex + infra | 03 §5, §7 | CONSUMER_EXTENSION | T (+Q infra grant) |
| N06 | Analyses (E1 scratchpad) | 09 (01 bounded validation) | bounded analysis workers | NEW | `POST /analyses`, `GET /analyses/{aid}` | G3 | codex + infra | 01 §5; 02 §5 | CONSUMER_EXTENSION | T (+Q infra grant) |
| N07 | Previews | 01, 07 | preview workers | NEW | `POST /previews` | G1 | codex + infra | 02 §5; 03 §5; 06 §5 | CONSUMER_EXTENSION | T (+Q infra grant) |
| N08 | Market context, bars, episodes | 06 | data snapshot adapters | NEW | `POST /market-context/resolve`, `GET /market-context/{ref}/bars`, `POST /market-context/{ref}/episodes` | none | codex | 01 §7; 02 §7 | CONSUMER_EXTENSION | T |
| N09 | Experiments, plans, approvals, remaining plan (v4.0 experiment compiler) | 02, 09 | experiment compiler / grants | NEW | `POST /experiments`, `POST /experiments/{eid}/plans` · `/approvals` · `/remaining-plan`, `GET /experiments/{eid}` | G2, G3 | codex + Research | 03 §5; 04 §5–§7 | CONSUMER_EXTENSION | T (+Q) |
| N10 | Commands and reconcile | 02 | compiler / dispatch | NEW | `GET /commands/{cid}`, `POST /commands/{cid}/reconcile` | G2 | codex + Research | 04 §5, §9 | CONSUMER_EXTENSION; lookup by identity BOBBY_UPSTREAM_GAP BR-14 | T (+Q) |
| N11 | Reviews (zero new runs) | 09 | review worker | NEW | `POST /reviews` | G5 | codex + AI engineer | 05 §5 | CONSUMER_EXTENSION; provider turn through the bridge, BR-03 | T (+P) |
| N12 | Profiles, observations, assessments, decisions | 10 | review / observation / decision | NEW | `GET /profiles/{alpha_id}`, `POST /observations`, `POST /assessments`, `POST /decisions`, `POST /decisions/{id}/accept` | G5 | codex + AI engineer | 05 §5; 06 §5, §6 | CONSUMER_EXTENSION | T |
| N13 | Retrieval and exposure ledger (v4.0 exposure ledger) | 10 | context + RAG + exposure | NEW (module; no own §11.2 family, served through N01 / N12) | none listed | G5 | codex + AI engineer | 05 §7; 06 §6 | CONSUMER_EXTENSION | T |
| N14 | Capsule export | 10 | review / decision | NEW | `POST /capsules/exports` | none | codex | 06 §5 | CONSUMER_EXTENSION | T |
| N15 | Navigation resolve | 05 | navigation resolver | NEW | `POST /navigation/resolve` | G4 | codex | `04_PORTAL_WIRING.md` §8.1; every spec §10 | CONSUMER_EXTENSION | T |
| N16 | Authorized source read for editor and agent | 05, 09 | artifact service | NEW (read-only endpoint with workspace / version ACL, §11.2 note) | proposal only | G1 | codex + Research | 01–06 §7 (Source tab) | BOBBY_UPSTREAM_GAP BR-11, gate G1; T fallback inside the worker | T (+Q) |
| N17 | Shared resource governor (v4.0 resource governor) | 09 | resource governor | NEW (module; admission shared by manual and AI runs) | none listed | G3 | codex + infra | 04 §9; Context `compute` rows | CONSUMER_EXTENSION for AI-side caps; shared admission BOBBY_UPSTREAM_GAP BR-12, gate G3 | T (+Q infra grant) |
| N18 | Landing read model for 00 | 09 | snapshot projection | NEW (no §11.2 family, VD-V50-00-1) | proposal only | none | codex | 00 §6, §7 | CONSUMER_EXTENSION | T |
| N19 | Save brief (versioned session artifact, CAS) | 09 | session / artifact service | NEW (no §11.2 family, VD-V50-01-3) | proposal only | none | codex | 01 §5 | CONSUMER_EXTENSION | T |
| O01 | Route expansion for imported alphas | 03 | admission facade | OPTIONAL | schema / qualification opening a route (OD-2) | none | Research + codex | 00 §3 | NOT_ENABLED | Q |
| O02 | Approved helper library | 04 | bounded analysis + preview | OPTIONAL | versioned math semantics, sandbox review (OD-3) | none | codex | 01–06 §8 (Library) | NOT_ENABLED | Q |
| O03 | Condition trace | 07 (trace part) | preview workers | OPTIONAL | trace on the same binding | none | codex | 02 §6 | NOT_ENABLED | T |
| O04 | External MCP and delegated research | 05 (delegation) | identity + ACL + policy | OPTIONAL | feature-gated delegation (OD-1) | none | codex | 04 §6 (drawer `grant`) | NOT_ENABLED | T (+Q) |
| O05 | Secondary model providers | 09 (provider adapter) | provider adapter | OPTIONAL (feature flag, §26.1) | provider config | none | codex + AI engineer | 06 §5 | NOT_ENABLED | T (+P) |
| O06 | TradingView / chart MCP | none | none | OPTIONAL | §18.5 | none | codex | none | NOT_ENABLED | T |

Counts (38 rows): EXISTING 6 · EXTEND 7 · NEW 19 · OPTIONAL 6. §1 (AN-BE-01…10 → v2 screens) and §2 (existing endpoints) stay as history; this table is the current index.

V1.1 columns: `V11 status` uses the V11 §11.1 vocabulary, read from the contracts at `7818d563` without a running cell; for N rows `CONSUMER_EXTENSION` means T builds the family in the AI Native namespace. `Owner V1.1` maps the `Owner` column: codex → T, codex + Research → T (+Q), codex + infra → T (+Q infra grant), codex + AI engineer → T (+P) where the bridge is touched, Research → Q; O02 and O04 follow the AN-BE-04 and AN-BE-05 rows of `OWNERSHIP_AND_GAPS.md` §2.

## 7. Backend request v5.0 (@codex)

**V1.1, 2026-10-22:** documents 17–23 are written by thanhvuong; gates 24–26 are Bobby requests; 27–34 are T items with their dependencies named, per `OWNERSHIP_AND_GAPS.md` §3 and V11 §2.1. Below is an outline only: what each must contain, who owns its logic, the guide sections to lift from and the spec sections that consume it, in the pack's Backend request format. Every "proposed schema" points at guide §27 (illustrative shapes C01–C08); the owner named per item decides names, fields and versions. Items continue the pack numbering after (16).

```text
Backend request (v5.0, owners per item V1.1) — documents of guide §25.3 (outline only) · 17 T · 18 T (+P) · 19 T (+Q) · 20 T (+Q) · 21 T (+Q) · 22 T (+P) · 23 T

17. AI_NATIVE_STATE_AND_CONTEXT_CONTRACT.md  (owner logic: BE + FE)
- Endpoint/field needed: object ids and their separation (§4.1), SourceRef / DataBinding / RuntimeBinding / EvidenceRef unions, ContextManifest (§4.3), session snapshot per session_id + view_context_id with revisions, selectors and available_actions (§5.2–5.3), invalidation matrix (§5.4), typed absence (§11.6)
- UI reason: every spec section 4 (axes, selected scope, RV45-01) and section 6 (fields, absence, freshness); 01_IA §17
- Current impact: 00–06 render static fixture state; header chip / chat / Results / Activity disagree in places (VD-V50-X-3)
- Proposed schema: pointer to guide §4, §5, §10.1–§10.6 (table namespace `ainl`, no business data in JSONB, artifact staging / GC / tombstones, leases and fencing, snapshot + events without full event sourcing), §11.5–11.6, §27.2 C01, §27.6 C05 (codex decides). Rule to carry: the backend never stores a client-sent `state = APPROVED`; approval, actor and effective window come from the permit service (§13.1)

18. AI_NATIVE_API_AND_TOOL_CONTRACT.md  (owner logic: BE)
- Endpoint/field needed: the operations of §7.2 and the §11.2 families, command envelope (§11.3), minimum binding per tool (§11.4), error envelope + retry classes (§11.6, §27.9), ACL / typed tools (§16.6, §21), authorized source read (§11.2 note); families still missing: landing read model for 00 (VD-V50-00-1), Save brief (VD-V50-01-3); reason codes beyond C05 (VD-V50-04-4); tool names in titles (VD-V50-X-8)
- UI reason: every spec section 5 (action_id, effect class, prerequisites, receipt, retry class, disabled reason) and section 7 (calls); 01_IA §18
- Current impact: Actions popover and drawer titles name guide V1 tools; reasons live only in `title` (VD-V50-X-2)
- Proposed schema: pointer to guide §7.2, §11.1–11.6, §27.3 C02, §27.9 C08

19. AI_NATIVE_EXPERIMENT_ADMISSION_CONTRACT.md  (owner logic: BE + Research authority)
- Endpoint/field needed: compiler and digests (§12.1–12.3), comparability (§12.4), exact reuse (§12.5), approval record and execution permit (§13.1), dispatch chain, crash gap at the run authority, reconcile, preflight TTL and queue (§13.2–13.5), one door for manual and AI runs (§13.6), shared scheduler (§19.4); open naming / counting: VD-V50-04-1 (non-run nodes in planned_nodes), VD-V50-04-2 (prepare_remaining vs review_remaining + dispatch_remaining)
- UI reason: 03 §5 (Prepare experiment, Align and re-check), 04 §3–§5 and §9 (plan, approval, counts, reconcile, Run the rest), 05 §6 (reuse not counted twice)
- Current impact: 04 plan / approval / reconcile are fixture stories; counts diverge (04-A13)
- Proposed schema: pointer to guide §12 (incl. §12.6 finite DAG, adaptive branching `NOT_ENABLED`, TPE / Mode stay in QuantBT, about 50 trials; §12.7 counts), §13 (incl. §13.4 the five reconcile answers `FOUND` / `PROCESSING` / `TERMINAL_REJECTED` / `CONFIRMED_NOT_ACCEPTED` / `UNKNOWN`; the html draws `UNKNOWN` → `FOUND` only), §10.3–§10.4 (transactions, leases, fencing), §27.4 C03 (the 04 Expand JSON now follows the C03 keys: string `plan_revision`, `node_id` / `operation`, `bindings_resolved`, `execution_manifest_digest`), §27.5 C04 (`node_execution_intent_ids`, `consent.execute_exact_plan`; actor set by the server, never `approved_by` from the client), §27.6 C05, §27.9 C08

20. AI_NATIVE_QUANTBT_INTEGRATION.md  (owner logic: BE + Research FE)
- Endpoint/field needed: mapping of the §14.1 endpoints (EXISTING / EXTEND rows of §6), authoring baseline kept (§14.2), two parameter paths (§14.3), derived summaries never canonical (§14.4), Portal entry actions (§14.5), deep link and return context (§8.3); capability split E1 read vs imported execution (VD-V50-01-1); native semver reasons for the version warning (VD-V50-03-6); journey descriptor: cards AVAILABLE, requires_run only on actions (VD-V50-X-11, Bobby + codex)
- UI reason: every spec section 7 and section 10; 04_PORTAL_WIRING.md §8
- Current impact: index.html replicates requires_run true on ai-native-read / ai-native-next; 01 disables ETHUSDT / SOLUSDT / vn-stock-daily for analysis
- Proposed schema: pointer to guide §8.3, §14, §27.7 C06

21. AI_NATIVE_ANALYSIS_AND_RESOURCE_POLICY.md  (owner logic: BE + infra)
- Endpoint/field needed: two runtimes and the analysis job spec (§15.1–15.2), candle reader and episode query (§15.3–15.4), validation receipts (§15.5), sandbox enforcement, fairness and accounting, conditional cache, metrics (§19), data egress / provider isolation (§21.2)
- UI reason: 01 §5 and 02 §5 / §9 (Analyze this, timeouts, truncation, rerun), 04 budget summary and quota, Context `compute` / `model` rows (example telemetry today)
- Current impact: usage numbers are `example · not measured`; 02 counts are fixture arithmetic
- Proposed schema: pointer to guide §15, §19, §21.2 (targets are starting values, not benchmarks, §1.4)

22. AI_NATIVE_AGENT_RAG_MEMORY_POLICY.md  (owner logic: AI engineer + BE)
- Endpoint/field needed: control loops, context builder, instruction core and skills, provider adapter, structured findings (§16), retrieval request / response, profile, observation / assessment / decision contracts, memory lifecycle, exposure ledger, causal scope, capsule (§17)
- UI reason: 05 §4–§6 (review, findings, retrieval), 06 §4–§6 (assessment, decision kinds, exposure, capsule); fixture kinds VD-V50-06-2, VD-V50-06-3
- Current impact: 05 / 06 mix basis, relation and rival rejection under pending evidence (05-A03, 06-A03)
- Proposed schema: pointer to guide §16, §17, §27.8 C07

23. AI_NATIVE_ACCEPTANCE_AND_RUNBOOK.md  (owner logic: QA + BE + FE)
- Endpoint/field needed: test matrices UXB-T001…T100 (§23), vertical slices VS-A…VS-G (§22), ANX-00…09 phase reports (§24), feature flags, migration, rollback, Definition of Done (§26), the contract fixtures of item 29
- UI reason: every spec section 11 (A and T rows) and 01_IA §20 (coverage ladder); nothing moves past MOCKED without this evidence
- Current impact: 0 capabilities IMPLEMENTED / INTEGRATION_TESTED / QUALIFIED (01_IA §20)
- Proposed schema: pointer to guide §22–§24, §26, §27.10

Backend request (v5.0, owners per item V1.1) — dependencies that must close before core compute (guide §14.6) · 24 Q · 25 Q · 26 Q · 27 T (+Q) · 28 T (+Q)

24. Authorized source read (gate G1)
- Endpoint/field needed: read-only source endpoint with workspace / version ACL for editor and agent; never a worker lease endpoint exposed to browser or model
- UI reason: Source tab, diff, proposals, validation and preview on 01–06 (§6 rows T02, T04, N04, N05, N07, N16)
- Current impact: Source tab renders an in-file fixture string
- Proposed schema: pointer to guide §11.2 (note), §27.2 C01 SourceRef

25. Command dedupe + lookup at the run authority (gate G2)
- Endpoint/field needed: idempotent command key accepted by POST /api/v1/research/runs, atomic permit validation + dedupe + run creation, lookup by command identity
- UI reason: 04 submit outcome unknown → reconcile; no duplicate run on retry, refresh or handoff (04 §9, 04_PORTAL_WIRING.md §8.6)
- Current impact: 04 recover draws the reconcile as a story only
- Proposed schema: pointer to guide §13.2–13.4, §27.6 C05, §27.9 C08

26. Aggregate / shared resource admission (gate G3)
- Endpoint/field needed: one admission for manual and AI runs and analyses; quota, waiting for resource and memory reserve as typed states
- UI reason: 04 quota / waiting for resource, Context compute rows, 02 analysis limits
- Current impact: labels only; contention not drawn (04-A22)
- Proposed schema: pointer to guide §19.1–19.4, §27.4 C03 budget

27. Context-aware navigation (gate G4)
- Endpoint/field needed: resolver with allowlisted target keys, identity refs, return_context_ref; card availability apart from action requirements
- UI reason: every spec section 10; Portal entry actions (04_PORTAL_WIRING.md §8.4)
- Current impact: index.html and step strip use static links; descriptor flags per VD-V50-X-11
- Proposed schema: pointer to guide §8.3, §11.2 POST /navigation/resolve

28. Exact-binding evidence read (gate G5)
- Endpoint/field needed: evidence and series read bound to run + lane + revision + window / fold with native read_authority, C06 value union, no mixed lanes
- UI reason: 05 readout, 06 basis, 04 selected node
- Current impact: 05 cells are typed PENDING / UNAVAILABLE_IN_LANE fixtures; VS-D not drawable (VD-V50-05-1)
- Proposed schema: pointer to guide §14.1, §27.7 C06

Backend request (v5.0, owners per item V1.1) — contract fixtures (guide §27.10) · 29 T · 30 T · 31 T (+Q) · 32 T · 33 T (+Q) · 34 T

29. Contract fixtures shipped with the implementation
- Endpoint/field needed: at least no-alpha analysis; source-only next draft; validated unregistered candidate; registered-no-evidence; approved-waiting-resource; unknown-submit; admitted-with-expired-remaining-grant; terminal-evidence-pending; evidence-ready-review-provider-failed; current-source conflict; decision-proposed-pending-evidence; matched fixed windows; WFO per-fold selected; chart stale; ACL revoked; partially redacted capsule. Each with input / output schema validation, expected action affordances, expected UI labels / scopes and tests linked to UXB ids
- UI reason: the P2 html consumes one coherent fixture snapshot instead of literal status strings per html (guide §25.2 row "HTML 00–06"); the specs' section 11 name these fixtures as evidence
- Current impact: each html carries its own literal strings (demo switcher values are fixture views, not business states)
- Proposed schema: pointer to guide §27.10 and C01–C08; fixtures live in their own namespace / manifest (`fixture_only: true`, ids prefixed `fixture_`), never mixed with workspace data

30. Storage failure and durability (guide §20)
- Endpoint/field needed: an artifact, receipt or snapshot is `READY` only after it is durably stored; disk-full / storage errors return a typed failure (`STORAGE_UNAVAILABLE` proposed) with retry class, never a partial `READY`
- UI reason: spec 04 §9 (new row); 00 `errors` catalogue has no such row yet (ABSENT)
- Current impact: no fixture view; the state is named only here
- Proposed schema: codex decides the code and the retry class

31. Composer attachments and uploads (guide §6.2, §15.3)
- Endpoint/field needed: upload as its own authorized object (`attachment_refs` in C02), scanned and never executed; images are never data
- UI reason: 01 composer `+` button; 01 §3 step 1 "attachments ABSENT"
- Current impact: no upload drawn
- Proposed schema: codex decides (family under sessions / artifact service)

32. Explicit review acknowledgment bound to the proposal digest (guide §6.4, optional)
- Endpoint/field needed: an acknowledgment receipt `{proposal_digest, actor, at}` that a reviewer read the diff before `Apply` / `Register`
- UI reason: 02 `Review diff`, 03 `Review registration`, 06 confirmation dialog
- Current impact: the hi-fi shows the diff, records no acknowledgment
- Proposed schema: optional; codex decides whether it is a field of `proposal.apply` or a separate receipt

33. Protected holdout view with its own exposure consent (guide §17.7)
- Endpoint/field needed: a separate action that reveals protected holdout evidence for one scope, writes an exposure-ledger entry, and never unlocks the whole conversation
- UI reason: 05 §5 row `(absent) View protected holdout`; Context `exposure` row
- Current impact: not drawn (VD-V50-05-8)
- Proposed schema: codex names the action id and the consent shape

34. Deployment constraints the frontend relies on (guide §9.1, §9.3)
- Endpoint/field needed: none; constraints: no new microservice, no second broker or vector cluster; Rust for the numeric path, Python for research tooling, TypeScript for the portal; the artifact service stores and diffs source and never executes it (execution only through bounded workers and QuantBT admission)
- UI reason: 02 / 03 copy "Build does not run QuantBT by itself"; 03 `local syntax · advisory`
- Current impact: documentation only
- Proposed schema: none
```

Notes (v5.0):
- Guide §14.6 lists **five** dependencies (G1–G5 above); the docs-E brief said four, the guide text wins.
- Items (1)–(16) above stay open as written; where a v5.0 item supersedes one (for example (2) by 19, (8) by 25, (12) by 28), codex reads the v5.0 item first.
- Nothing here is needed to mount the cards; all of it is needed for runtime.
