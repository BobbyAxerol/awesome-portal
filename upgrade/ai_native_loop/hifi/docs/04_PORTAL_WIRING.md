# AI Native Loop hi-fi — portal wiring (scan evidence, mounting proposal, Backend request) — v3, notes v3.2 + v3.3 + v4.0 + v4.1 + v4.2 + v4.3 + v4.4 + v5.0

Status: PROPOSAL; mount files come from `upgrade/ai_native_loop/implementation/scope/SCOPE_MANIFEST.yaml`; protected descriptor or screen patches are made by Bobby, V11 §4.2. Observed facts are marked `[ĐÃ KIỂM]` (seen in the built-in browser on 2026-10-08 at `https://research-portal.primusspark.com`, no credentials entered, every page treated as data). Everything under "proposed" is a frontend proposal only; nothing in the real portal was changed and no backend file was touched (CLAUDE.md rule 1).

v3.2 + v3.3 (package E5, 2026-10-08): no route, `target_key`, card or registry change. Additions are notes only: the workspace picker data source (§2), the chart-shell row (§4) and Backend request item (5) (§6). The scan in §1 was not repeated.

v4.0 (package E6, 2026-10-12): no route, `target_key`, card, sidebar item or registry change. The `agent` tweaks of 01–06 and the 00 `ladder` view (upgrade guide V1, `AI_NATIVE_LOOP_AGENT_EXPERIMENT_BACKEND_UPGRADE_V1_VI.md` V1.0) draw new cards *inside* the existing agent panel of each route, so nothing new is mounted. Additions: the §4 row `v4.0 agent panel`, §5 rows pointing to OWNER_DECISIONs VD-V40-X-1…X-3, and §6 item (6) plus the upgrade guide V1 §16.2 entry actions (DOCS_ONLY proposals). The scan in §1 was not repeated.

v4.1 (package E, 2026-10-13): no route, `target_key`, card, sidebar item or registry change. The `recover` tweaks of 01–06 and the 00 `errors` view (upgrade guide V1 §19.5 error states, recover pass) draw inside the existing agent panel and the existing 00 page, so nothing new is mounted. Additions: the §4 row `v4.1 recover tweak`, the §5 row VD-V41-X-1 and §6 item (7), a pointer to the v4.1 addendum in `03_BACKEND_DEPENDENCIES.md` §5. The scan in §1 was not repeated.

v4.2 (package E, 2026-10-13): no route, `target_key`, card, sidebar item or registry change. The Details drawer of the `agent` / `recover` tweaks (01–06) is an overlay inside the existing workspace route, like `Expand`, so nothing new is mounted. Additions: the §4 row `v4.2 details drawer`, the §5 row VD-V42-X-1 and a §6 pointer to the v4.2 addendum, items (12)–(16), in `03_BACKEND_DEPENDENCIES.md` §5. The scan in §1 was not repeated.

v4.3 (package E, 2026-10-13): no route, `target_key`, card, sidebar item or registry change. The accessibility pass (guide v0.4 §26.4) adds attributes and focus handling only; nothing new is mounted. Addition: the §4 row `v4.3 landmarks / focus` (who owns banner / navigation / main once the screens are mounted). No Backend request item. The scan in §1 was not repeated.

2026-10-22 · V1.1 ownership update (thanhvuong) · L3 status, §1 baseline note, §2 descriptor owner, §6 owner split, §8.1–§8.3 resolver owner, §8.4 `Owner` column, §8.5 `V1.1` column.

Companion files: `index.html` (the real Journey Map replica with the loop mounted), `docs/screens/00…06` (one current definition per screen; the flow specs were merged into them in v5.0, history at `839d7da`), `docs/01_IA_AND_WIRING.md` (in-pack link graph), `docs/03_BACKEND_DEPENDENCIES.md` (AN-BE ids, decisions).

## 1. What was scanned `[ĐÃ KIỂM]`

| route | what it is | used for |
|---|---|---|
| `/research/quantbt` | **Journey Map**. `GET /api/v1/research/journey` → `research.journey-response.v1`, descriptor `quantbt_journey`, `schema_version research.journey.v1`, revision 5, `content_sha256 7e408074d63ee35cf3074de84a70d98d5481472df31d38c8a6c3ab91da01c9be`, 8 phases, 29 cards, 6 mapping rows, inspection `p02-cursor.v2 · INSPECTION_ONLY · NOT_APPLICABLE`, ETag `W/"research-journey-3d4900934947a04179fbac0e"` | mounting point; `index.html` reproduces it |
| `/research/quantbt/alpha-import` | Import alpha: Source / Gates / Register stepper, contract table, `.py` drop / Use sample / paste / Parse, Required fields | F02 contract, F03 gates |
| `/research/quantbt/runs` | Run Library (real runs, `OPEN EVIDENCE →`, claim ledger). `?to=<target_key>` = the picker that `requires_run` cards route through | F05/F06 entry via picker |
| `/research/quantbt/runs/new` | New Run, 8 steps; Context binds alpha · av_; `engine quantbt-engine==1.1.1 · er_quantbt_111`; alphas seen: Delta-RSI Polynomial Alpha, full05-preview-canonical-delta-rsi, p24-journey-alpha | F04 `Approve & run` |
| `/research/quantbt/atlas` | Engine Atlas, breadcrumb `Journey / Atlas`, WFO modes `mode_1_decay … mode_5_full_robust` | capability view on F00 |
| `/api/v1/portal/registry` | revision 6; keys `schema_version, registry_id, revision, feature_groups, lifecycle_stages, features, screens, concerns, content_digest`; feature `QUANTBT_RESEARCH` canonical `/research/quantbt`, legacy `/runs /overview /optimization /parameters /audit`; feature fields include `screen_ids`, `navigation{order, icon_key, show_in_sidebar, show_in_command_palette}` | sidebar truth; D3 below |

Journey phases observed: P1 `access_command` (login, command-center, portal-map) · P2 `alpha_intake` (alpha-imports-shipped, alpha-import RESEARCH_SCREEN `alpha_import`, alpha-version `requires_alpha`) · P3 `pick_run` (run-library-shipped, run-library) · P4 `configure` (new-run-shipped, new-run) · P5 `run` (run-progress ×2, `requires_run`) · P6 `evidence` (evidence-hub, split, search, freeze, execute-replay, claim `target_fragment stage=claim`, attempt-lineage, engine-atlas, compare) · P7 `promote` (release-candidate, run-report, paper-soon DEPENDENCY_REQUIRED) · P8 `execution` (4 × EXECUTION_HANDOFF, DEPENDENCY_REQUIRED, rendered `BLOCKED`).

Card schema (`research.journey.v1`): `card_id, title, description, target_kind ∈ {SHIPPED, RESEARCH_SCREEN, EXECUTION_HANDOFF}, target_key, availability ∈ {AVAILABLE, DEPENDENCY_REQUIRED}, requires_run, target_fragment, requires_alpha`.

Shell observed: `header.portal-topbar` 56px sticky (hamburger `<1024`, collapse-sidebar button, `a.portal-brand` "Quant Ecosystem Portal", `.portal-workspace` "Default Workspace", `.badge-env` RESEARCH, `nav.portal-breadcrumbs` `Research / QuantBT Backtest`, `.portal-search-btn` Search ⌘K, theme select Research Light / Operations Dark, density select Comfortable / Compact / Operational, `Planned modules` checkbox); `.portal-rail` 248px sticky (`display:none` below 1024px → drawer) with 7 groups / 24 items from the registry (Command · Governance · Deployments · Research · Backtests · Data & Operations · Planning), lucide 15px icons, active `.portal-navitem-active` = `QuantBT Backtest`; `main#portal-content` padding 24/24/64, research screens max-width 1280 (full-bleed screens use `data-own-frame`). Tokens: see §5.

V1.1 note, 2026-10-22: at the baseline `7818d563` the journey descriptor is revision 5, `7818d563:apps/control-api/src/research/journey.descriptor.v5.ts:11`, with no AI Native card; it matches the deployed revision 5 seen on 2026-10-08. The pre-baseline read at `d3d99f26` showed revision 3. `SCOPE_MANIFEST.yaml` still names `journey.descriptor.v2.ts` and must be re-pointed at the baseline.

## 2. Mounting proposal (PLAN-v3 D1–D3)

**D1 — one new phase.** Insert phase `ai_native_loop` at ordinal 3 (between `alpha_intake` and `pick_run`; later phases shift +1). It carries 7 cards, one per flow, all `target_kind RESEARCH_SCREEN`, `availability AVAILABLE`:

| card_id | title | target_key | route (proposed) | requires_alpha | requires_run | html | spec |
|---|---|---|---|---|---|---|---|
| ai-native-loop | 00 · Loop Map | ai_native_loop | /research/quantbt/ai-native | false | false | AI Native 00 Loop Map.dc.html | screens/00_loop_map.md |
| ai-native-start | 01 · Start research | ai_native_start | /research/quantbt/ai-native/start | false | false | AI Native 01 Start Research.dc.html | screens/01_start_research.md |
| ai-native-write | 02 · Write indicator | ai_native_write | /research/quantbt/ai-native/write | false | false | AI Native 02 Write Indicator.dc.html | screens/02_write_indicator.md |
| ai-native-refine | 03 · Refine candidate | ai_native_refine | /research/quantbt/ai-native/refine | false | false | AI Native 03 Refine Candidate.dc.html | screens/03_refine_candidate.md |
| ai-native-verify | 04 · Verify with QuantBT | ai_native_verify | /research/quantbt/ai-native/verify | true | false | AI Native 04 Verify with QuantBT.dc.html | screens/04_verify_with_quantbt.md |
| ai-native-read | 05 · Read results | ai_native_read | /research/quantbt/ai-native/read | true | true | AI Native 05 Read Results.dc.html | screens/05_read_results.md |
| ai-native-next | 06 · Next version | ai_native_next | /research/quantbt/ai-native/next | true | true | AI Native 06 Next Version.dc.html | screens/06_next_version.md |

`requires_run` cards go through the existing picker (`/research/quantbt/runs?to=ai_native_read`), exactly like `evidence_hub`. `requires_alpha` cards without an alpha render the typed absence the hi-fi already shows (`alpha_id NOT_BOUND`, never a blank).

**D2 — hand-offs, not duplicates.** 02 → Alpha Import contract table · 03 → Alpha Import 7 gates (`DRAFT→ACTIVE` stays the Register step of Import alpha) · 04 → New Run Context pre-bound + preflight, then Run Progress · 05 → Evidence Flow hub (`?to=evidence_hub`) · 06 → Attempt Lineage (`?to=attempt_lineage`) + Alpha version (`?to=alpha_version_legacy&group=1`).

**D3 — no sidebar item, no second feature model.** The loop is a sub-route of `QUANTBT_RESEARCH`; the sidebar keeps rendering from the registry (CLAUDE.md rule 2). Registry change limited to `features[QUANTBT_RESEARCH].screen_ids += [AI_NATIVE_LOOP_SCREEN, AI_NATIVE_START_SCREEN, AI_NATIVE_WRITE_SCREEN, AI_NATIVE_REFINE_SCREEN, AI_NATIVE_VERIFY_SCREEN, AI_NATIVE_READ_SCREEN, AI_NATIVE_NEXT_SCREEN]` and matching `screens[]` entries (codex decides ids and whether a `concern_id` is needed).

Descriptor diff (illustrative, codex owns the file):

V1.1: illustrative; the file owner follows `SCOPE_MANIFEST.yaml`, default Bobby. The manifest classes the descriptor as an upstream patch by Bobby, BR-09.

```json
{"phase_id":"ai_native_loop","ordinal":3,"title":"AI Native Loop",
 "description":"write · refine · verify · read · next — one gate per step; evidence only from QuantBT runs",
 "cards":[{"card_id":"ai-native-loop","title":"00 · Loop Map","description":"resume research, start a conversation, discuss a run, explore capabilities","target_kind":"RESEARCH_SCREEN","target_key":"ai_native_loop","availability":"AVAILABLE","requires_run":false,"target_fragment":null,"requires_alpha":false},
  {"card_id":"ai-native-start","title":"01 · Start research","description":"ask from a question, data, paper, source or run · pin context when useful","target_kind":"RESEARCH_SCREEN","target_key":"ai_native_start","availability":"AVAILABLE","requires_run":false,"target_fragment":null,"requires_alpha":false},
  {"card_id":"ai-native-write","title":"02 · Write indicator","description":"ask for an indicator · Apply change","target_kind":"RESEARCH_SCREEN","target_key":"ai_native_write","availability":"AVAILABLE","requires_run":false,"target_fragment":null,"requires_alpha":false},
  {"card_id":"ai-native-refine","title":"03 · Refine candidate","description":"Check candidate · 7 gates · Run with QuantBT","target_kind":"RESEARCH_SCREEN","target_key":"ai_native_refine","availability":"AVAILABLE","requires_run":false,"target_fragment":null,"requires_alpha":false},
  {"card_id":"ai-native-verify","title":"04 · Verify with QuantBT","description":"experiment card · preflight · Approve & run","target_kind":"RESEARCH_SCREEN","target_key":"ai_native_verify","availability":"AVAILABLE","requires_run":false,"target_fragment":null,"requires_alpha":true},
  {"card_id":"ai-native-read","title":"05 · Read results","description":"read the run · Open in Evidence Hub","target_kind":"RESEARCH_SCREEN","target_key":"ai_native_read","availability":"AVAILABLE","requires_run":true,"target_fragment":null,"requires_alpha":true},
  {"card_id":"ai-native-next","title":"06 · Next version","description":"child draft · semantic diff · Register 1.2.0","target_kind":"RESEARCH_SCREEN","target_key":"ai_native_next","availability":"AVAILABLE","requires_run":true,"target_fragment":null,"requires_alpha":true}]}
```

**v3.2 workspace picker (no new route).** The identity head on 01–06 (also `Switch`, toolbar `Alphas` and 01 `Open existing alpha`) opens a picker overlay inside the current screen; it adds no route and no `href`.
- List source: `GET /research/alphas?workspace_id=` plus the existing version options, marked **[ĐỀ XUẤT]**, not scanned. The generated contract takes no query today: `list_alphas_api_v1_alphas_get` has `query?: never` in `packages/contracts/generated/portal-api.d.ts`.
- Registered versions are existing alpha data (the rows show `sma-regime-example · 1.0.0 · example · registered · read-only` on 01–05 and `1.1.0 · DRAFT` on 06, `01_IA_AND_WIRING.md` §4.1). Drafts `dr_*` have no endpoint (AN-BE-09); the ask is §6 item (5).
- The built-in `delta-rsi-polynomial-alpha` row is disabled (built-in alphas are not edited in the loop).
- Footer `Open Alpha Import` hands off to the real `alpha_import` card (`/research/quantbt/alpha-import`, in the hi-fi a span with the route in `title`), the same hand-off as D2.
- Switching: `switching opens another workspace · drafts, preview and conversation stay with their alpha` is the recommended rule, OWNER_DECISION VD-V32-X-1 (`03_BACKEND_DEPENDENCIES.md` §4.5).

Alternative considered and rejected: one card "AI Native Loop" inside P2 only. Rejected because the loop spans intake → run → evidence → lineage; a single intake card hides the hand-offs that make the loop honest (D2).

## 3. Shell alignment done in the pack (v3)

`tools/chrome.py` (scratchpad, deterministic) regenerated the chrome of all 7 screens from the scan:

| before (v2) | after (v3) |
|---|---|
| release-v1.1 topbar: brand · workspace · breadcrumb `Research / AI Native Loop / Step` · RESEARCH · `Research Light ▾` | real topbar: collapse icon · brand (→ index) · workspace · RESEARCH · breadcrumb `Research / QuantBT Backtest (→ index) / AI Native Loop (→ 00) / Step` · Search ⌘K · Theme · Density · Planned modules |
| hand-written sidebar with an invented item `AI Native Loop · HI-FI` (active) and chips PROTOTYPE/SOON | rail generated from the registry's 7 groups / 24 items with lucide icons; COMMISSIONED faint; active `QuantBT Backtest` (→ index); no invented item (D3) |
| 00 had no sidebar | 00 has the sticky rail; main column padding 24/24/64 like `.portal-content` |
| word budget on `body` | word budget on `[data-portal-content]` (the shell is the portal's) |

Classes `.pt-*` live in each file's `<style>`; markup shared verbatim; hex limited to the STORY token set (no new hex). `index.html` is static html (no `support.js`), same chrome, breadcrumb `Research / QuantBT Backtest` like the real page.

## 4. Mapping hi-fi ↔ real screens (what is reused, what is new)

| hi-fi | reuses (real, observed) | new in hi-fi (no backend exists) — AN-BE ids per `03_BACKEND_DEPENDENCIES.md` §1 |
|---|---|---|
| 00 Loop Map | Journey Map card grammar; Engine Atlas for capability | six-card loop; capability row ENGINE HAS / ALPHA DECLARES / PORTAL ADMITS (route opening AN-BE-03; Atlas data source not scanned → VD-F00-4); backlog view lists AN-BE-01…10 |
| 01 Start | dataset catalog `GET /api/v1/research/datasets/catalog-v2` · `…/symbols` · `…/bar-metadata` for dataset/symbol/tf (`02_SOURCE_BASIS.md` K15); registry route | research brief card + `Pin to session` + activity (AN-BE-09), agent under the user's session (AN-BE-05), fixture-bar preview (AN-BE-01, AN-BE-06) |
| 02 Write | Alpha Import contract table rows (schema_version, entrypoint, required_columns, timeframe, warmup_bars, determinism, parameter_space) | Source / Chart change cards, Apply, Undo (AN-BE-09); study + target panes (AN-BE-01); plot binding, `ask-region` trace (AN-BE-07); agent (AN-BE-05) |
| 03 Refine | Alpha Import Gates step (7 fail-closed gates via existing `/import/gates`), DRAFT state | candidate preview baseline/candidate (AN-BE-01); `vol_gate` rebind (AN-BE-07); Source change cards, version-reuse warning, `blocked by contract` (AN-BE-09); Problems dock |
| 04 Verify | New Run Context binding, route grid (`signal_notional · 1h · admitted`), preflight, Run Progress | Experiment card `#1 probe p17` (AN-BE-02, AN-BE-09), `Stop agent` (AN-BE-09), agent (AN-BE-05), preview (AN-BE-01, AN-BE-07) |
| 05 Read | Evidence Flow hub stages, run summary fields | QuantBT layer group read projection (AN-BE-08); Evidence finding card, lane / revision guard (AN-BE-10); declared window band (AN-BE-06); `results available` (AN-BE-09); never a ranking |
| 06 Next | Attempt Lineage, Alpha version DRAFT→LIVE | child draft + draft history nodes (AN-BE-09); parent + child preview (AN-BE-01, AN-BE-07); agent (AN-BE-05); `Register 1.2.0` |

| chart shell 01–06 (v3.3: toolbar with Symbol popover and TF menu, drawing rail, legend overlay, range bar, Library dialog, Tools `Browse library`) | the product chart component; the QuantBT v1.1 chart engine (lightweight-charts v5) is reused; Symbol / TF read the dataset catalog (K15); 05 `Replay` opens the existing Run Progress / execute replay | candles per viewport, range bar and `Go to` (AN-BE-06); drawing rail = Sketch layer (AN-BE-07); Library `From source` helpers (AN-BE-07, AN-BE-01); `Portal library` (AN-BE-04, `NOT_AVAILABLE`). Layout reference: Vuong's own QuantView project; tokens stay Fund Paper; no third-party chart UI code |
| v4.0 agent panel 01–06 (`agent` tweak: Hypothesis test, Analysis artifact, Experiment plan + Budget summary, Experiment readout + Evidence finding, Decision proposal; composer `+` Actions popover; icon-only `Expand` overlay; Activity controls `Stop agent · Pause · Steer · Resume · Branch`; Context `level · compute · model · exposure`) and 00 `ladder` | nothing new is mounted: the cards live inside each route's existing agent panel and `.acard` grammar; 04 reuses New Run preflight / Run Progress (`cancel run` stays Run Progress only, `NOT_AVAILABLE` in the agent); 05 / 06 reuse Evidence Flow and Attempt Lineage reads | agent task state, controls, budgets, approval batch (AN-BE-09); profile, relations, capsule (AN-BE-10); scratchpad analysis (AN-BE-01 / AN-BE-09); probe inside a batch (AN-BE-02); four `AN-BE-NEW (codex to number)` items: experiment compiler / plan digest approval, resource governor, exposure ledger, tools envelope (`03_BACKEND_DEPENDENCIES.md` §1 v4.0 notes). Every usage figure is example telemetry (`example · not measured`) |
| v4.1 recover tweak 01–06 (`recover`: grey §19.5 error chips with four-part `title`s, cards `Analysis artifact` `an_0008`, `Hypothesis test` `NOT_COMPARABLE`, `Experiment plan` `pl_0002 · rev 2` / `rev 3`, `Evidence finding` `fd_0004`, `Decision proposal` `dc_0003`; composer chips `@hypothesis` / `@experiment`) and 00 `errors` (13-row table) | nothing new is mounted: same agent panel, `.acard` grammar and composer as v4.0; 04 `Run the rest` and 05 `Retry review` stay inside the batch / review the user already approved; 05 `Open in Evidence Hub` and 06 `Send to full verification` keep the existing hand-offs (D2) | error-state → reason-code mapping, provider adapter, quota / resource, scratchpad jobs (AN-BE-09); reconcile with a command key (AN-BE-02 + experiment compiler `AN-BE-NEW`); strengths, superseded decisions, capsule export policy (AN-BE-10); `03_BACKEND_DEPENDENCIES.md` §1 v4.1 notes. Usage figures stay `example · not measured`; 02 counts are fixture arithmetic |
| v4.2 details drawer 01–06 (`agent` / `recover`: `Details ›` in Context, `Receipts ›` in Activity; sections binding · receipts · audit, 04 `grant`, 06 `evidence state`; read-only `open ›` per receipt) and 02 `agent` Expand context pack · event study · plot | nothing new is mounted: a fixed overlay (z-index 41) inside the same workspace route, above `Expand` (40) and the Library dialog (30). Each `open ›` resolves through the registry / resolver to an existing read-only screen (Run Progress, Evidence Hub, Research memory, the workspace preview); it is never an `href` built by the model (upgrade guide V1 §16.2). In the pack only 02 (opens Expand) and the 05 / 06 `recover` evidence rows (Evidence Hub, release-v1.1 S04) act; the rest carry a title only (VD-V42-05-7) | receipts with lane and open target, audit rows, binding object, event study (`03_BACKEND_DEPENDENCIES.md` §5 items (12)–(16)); AN-BE-02, 01 / 05, 06, 09, 10 |
| v4.3 landmarks / focus 00–06 (chrome `role="banner"` / `role="navigation"` `aria-label="Portal"` / `role="main"`; 01–06 Details drawer, `Expand` and Library as `role="dialog" aria-modal="true"`, focus to `Close` on open, Tab kept inside, focus back to the opener; icon-button names; `aria-live="polite"` Activity list; reduced motion) | when mounted, the real shell owns banner / navigation / main (its topbar, rail and content column); the embedded screen must not repeat these landmarks: the hi-fi carries them only because each file stands alone. The three dialogs sit inside `[data-portal-content]` in the DOM (overlays over the main column, so the shell topbar and rail stay outside them and visible); their focus code only looks inside the screen. Popovers are not dialogs | nothing (frontend only; VD-V43-* in `03_BACKEND_DEPENDENCIES.md` §3 / §4.9; table per §26.4 bullet in `01_IA_AND_WIRING.md` §15) |
| v4.4: header status chip = last Activity row (01/02/05); no shell impact | the existing header activity chip (v2 lean chrome) | none: strings only (01 / 02 `agent` and `recover` `review ready`; 05 `agent` `review pending`, `recover` `review ready`); cold-read review, `03_BACKEND_DEPENDENCIES.md` §4.10 |

AN-BE ids as defined in `docs/03_BACKEND_DEPENDENCIES.md` §1 (reconciled after VD-F00-5).

## 5. Discrepancies and visual decisions (logged, not silently adopted)

| id | observed (real) | hi-fi | decision |
|---|---|---|---|
| VD-W1 | `--ink-faint #5f6b80` (shell), `#5c6780` inside `.research-screen` | `#939db0` (STORY token) | keep hi-fi token set; Fund Paper is the token authority, mapping to real vars happens in U02 implementation. OWNER_DECISION if Bobby wants the real value now |
| VD-W2 | `--line-strong #c6c2b6`, arrows between cards use it | `#c9c5ba` (STORY `dashed`) | keep; 3-unit difference, same role |
| VD-W3 | rail is a drawer below 1024px, hamburger shown | hi-fi rail persistent (01–06 are 1680 workbenches); index.html hides the rail below 1024 | accept; mobile is out of scope for the workbench screens (RULES) |
| VD-W4 | topbar selects are live (theme/density) | static selects, no handler | accept (hi-fi, no runtime theming) |
| VD-W5 | h1 22px/300 on research screens | 00 title 24px/300 (VD-E2 already logged) | unchanged; owner decision pending |
| VD-W6 | RESEARCH_SCREEN cards use `--role-holdout` (#9a6a1f root / #8f6118 in-screen) 1.5px | index.html uses #9a6a1f for real "redesigned" cards and dashed #0f4c5c for PROPOSED cards | proposed cards must not look shipped (CLAUDE.md rule 3); legend on the page |
| VD-W7 | real journey cards show title only; description in `title` | proposed cards show title + one line + links (html/spec/hand-off) | index is a pack hub, not the portal; the real card in revision 6 would show title only |
| VD-W8 | `← Run Library` header link | shown dead (span) with the real route in `title`; `AI Native Loop →` added | index cannot link into the real portal |
| VD-W9 | breadcrumb `QuantBT Backtest` links to `/research/quantbt` | links to `index.html` | index = the mounted Journey Map |
| VD-W10 | sidebar items are links | non-active items are spans with `data-route` + `title` | avoids dead links at 127.0.0.1:4417 |
| VD-V40-X-1 | the shell has no word cap; v3.6 caps were a hi-fi rule | `agent` tweak 02 498 / 805 and 04 522 / 860 words (closed / Expand open), Actions popover 36 words | OWNER_DECISION, `03_BACKEND_DEPENDENCIES.md` §3 (Fable recommends accept, upgrade guide V1 §19.1) |
| VD-V40-X-2 | no compute-level vocabulary exists in the product | `E0 … E5` labels visible in agent cards / Context `level` and on 00 `ladder` | OWNER_DECISION, `03_BACKEND_DEPENDENCIES.md` §3 |
| VD-V40-X-3 | real screens show no spec codes | 00 `ladder` shows F01–F14 and ANX-00…09 on screen | OWNER_DECISION, `03_BACKEND_DEPENDENCIES.md` §3 |
| VD-V41-X-1 | the shell has no word cap | `recover` tweak closed 02 540 · 03 519 · 04 607 · 05 530, Expand open 02 816 · 04 1005 · 05 806 words (AUDIT-v41) | OWNER_DECISION, `03_BACKEND_DEPENDENCIES.md` §3 (Fable recommends accept as the v4.1 baseline, ≤ 480 / ≤ 760 kept as a guard for v4.2+) |
| VD-V42-X-1 | the shell has no word cap and no drawer | `agent` closed 01 419 · 02 545 (re-measured v4.3; the v4.2 figure 549 was a measurement artefact) · 04 523 · 06 443, `recover` 04 611 · 05 529; Expand open 02 `agent` 1107; Details drawer alone 54–211 words (AUDIT-v42) | OWNER_DECISION, `03_BACKEND_DEPENDENCIES.md` §3 (includes the 05 / 06 closed rows against PLAN D9) |

No `release-v1.1` folder exists in this checkout; links `../../research_loop/release-v1.1/*` from the v1/v2 docs remain 404 locally (known, unchanged).

## 6. Backend request (@codex)

```text
Backend request
- Endpoint/field cần: (1) research.journey.v1 descriptor `quantbt_journey` revision 6: phase `ai_native_loop` (ordinal 3) với 7 cards theo bảng §2 (target_keys ai_native_loop … ai_native_next; requires_alpha/requires_run như bảng); (2) route resolver cho target_keys mới → /research/quantbt/ai-native[/start|/write|/refine|/verify|/read|/next]; picker `/runs?to=ai_native_read|ai_native_next` cho requires_run; (3) registry: QUANTBT_RESEARCH.screen_ids += 7 AI_NATIVE_*_SCREEN + screens[] tương ứng (không thêm feature, không thêm sidebar item); (4) AN-BE-01…10 theo docs/03_BACKEND_DEPENDENCIES.md §1 (agent session, draft dr_, gate check, experiment card, reading, child draft/diff) — chưa cần cho việc mount, cần cho runtime; (5) (v3.2) danh sách workspace cho picker: các version đã đăng ký + draft `dr_*` của workspace thuộc actor (đề xuất `GET /research/alphas?workspace_id=` + version options; hiện `list_alphas_api_v1_alphas_get` có `query?: never`, chưa endpoint nào trả draft — draft thuộc AN-BE-09, không thêm AN-BE mới); (6) (v4.0) các mục Backend request v4.0 trong docs/03_BACKEND_DEPENDENCIES.md §5 (tools catalog + envelope §17.2, plan schema `ai_native.experiment-plan.proposed.v1` + một approval mỗi batch, budget + exposure ledger read model, mở rộng enum Activity §19.3, relations / profile / capsule, trường baseline ANX-00) — không đổi route/card/registry, không cần cho việc mount, cần cho runtime; entry actions §16.2 bên dưới chỉ là đề xuất DOCS_ONLY. (7) (v4.1) các mục 7–11 của v4.1 addendum trong docs/03_BACKEND_DEPENDENCIES.md §5 (ánh xạ 13 error state §19.5 → reason code kèm what ran / what did not / next action / receipt refs, `experiments.read_status` SKIPPED vs FAILED vs OUTCOME_UNKNOWN + reconcile, estimate vs usage receipt + `next_cursor`, comparability kèm difference list, decision `supersedes` + profile `strengths` + capsule export policy / redaction count) — không đổi route/card/registry, không cần cho việc mount, cần cho runtime.
- Lý do UI: luồng mẹ + 6 luồng con phải xuất hiện trong Journey Map như RESEARCH_SCREEN cards để mở từ /research/quantbt; nav không hard-code (rule 2); card nào cần alpha/run phải đi qua picker như evidence_hub; (5) picker phải liệt kê version + draft thật của workspace, không suy diễn ở frontend (rule 3, 5).
- Ảnh hưởng hiện tại: /research/quantbt đang revision 5, không có card AI Native; hi-fi mô phỏng revision 6 trong upgrade/ai_native_loop/hifi/index.html; không route nào /ai-native tồn tại; (5) picker 01–06 đang là fixture tĩnh (3 hàng + footer), không đọc được draft thật.
- Đề xuất schema: JSON phase trong §2 (chỉ đề xuất — codex quyết card_id/target_key/ordinal và content_sha256 mới).
```

- (v5.0) @codex: resolver and return context per guide v1.1 §8.3 / §14.5 — `POST /navigation/resolve` input fields and target-key allowlist (§8.1–8.2 below), `return_context_ref` (§8.3), the six entry actions (§8.4), card `ai-native-next` with `requires_run false` and run requirements moved to the actions that need a run (§8.5), and one admission path with command identity across the manual New Run handoff (§8.6). Proposal only; codex decides names, descriptor revision and `content_sha256`.

V1.1 owner split of this request, per `OWNERSHIP_AND_GAPS.md` §3 rows B, C and item 27; the Vietnamese block above is kept as history:
- journey descriptor and registry `screen_ids`: Q, BR-09 and BR-18;
- resolver and `return_context_ref`: T, in the AI Native namespace;
- entry actions on QuantBT screens: Q patch or extension point, T consumer;
- picker list: T, over `researchAlphaRegistryListV1` plus AI Native drafts.

**v4.0 entry actions (upgrade guide V1 §16.2, DOCS_ONLY proposals, not drawn).** Each opens a chat already bound to context; the deep link is a target / action owned by the registry / resolver, never an `href` built by the model, and each sends identity refs plus the scope the user picked (no bulk copy to the provider). None exists in the scan of §1 and the hi-fi draws none of them.

| existing screen | where (observed in §1) | proposed action | bound context (refs only) |
|---|---|---|---|
| Run Library | `/research/quantbt/runs` | Discuss this run | `run_id` + selected scope |
| Evidence | P6 `evidence` card evidence-hub (Run Library `OPEN EVIDENCE →`) | Explain this finding | finding / claim ref + run ref |
| Compare | P6 `evidence` card compare (route not recorded in §1) | Investigate difference | both run refs + compared fields |
| Lineage | P6 `evidence` card attempt-lineage | Review this branch | branch / attempt ref + exposure carried |
| Alpha Source | Import alpha source view `/research/quantbt/alpha-import` | Suggest a controlled change | alpha + version ref, source span |

Status: DOCS_ONLY [ĐỀ XUẤT]; target keys and resolver entries are codex's call (Backend request item (6)).

**Agent experiment addenda (pointer).** The agent requests are not repeated here: v4.0 items (1)–(6), the v4.1 addendum (7)–(11) and the **v4.2 addendum (12)–(16)** (receipt refs with lane and open target, tools-called audit rows, binding details object, event study + context pack layers, comparability diff for `CONFOUNDED` / `INSUFFICIENT_BINDING` + profile evidence state) are in `03_BACKEND_DEPENDENCIES.md` §5. Item (12) is the one that touches wiring: every drawer `open ›` needs a registry / resolver target, the same rule as the entry actions above. (The v4.1 header line above names a §6 item (7) pointer that was not in this section; this paragraph is that pointer.)

## 7. Acceptance (how to check this doc against the pack)

1. `index.html` shows 8 observed phases + 1 proposed phase; proposed cards link to 7 html + 7 specs; legend distinguishes shipped / redesigned / proposed.
2. Every screen's breadcrumb reads `Research / QuantBT Backtest / AI Native Loop / <Step>`; active nav `QuantBT Backtest`; no `AI Native Loop` nav item.
3. `docs/screens/` has exactly 7 files whose status table (route / target key) equals the table in §2 (v5.0: the flow files are merged into the screen specs).
4. `scan/` evidence lives only in the scratchpad (not committed); this doc carries digests and names, not JSON dumps.

## 8. v5.0 — resolver and return context (guide v1.1 §8.3, §14.5)

Status: PROPOSAL `[UPGRADE]` for codex (backend authority) and Bobby (owner), written in P1 of the v5.0 pass (2026-10-16) from guide v1.1 (`AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md`, sha256 `be754e69b7a53935`) §8.3, §14.5, §6.5, §6.7, §13.6 and the §25.2 row for this file. Nothing in the pack, the real portal, the descriptor or the registry changed; the scan in §1 was not repeated. The endpoint is the guide §11.2 proposal `POST /navigation/resolve` under `/api/v1/research/ai-native`, not a production endpoint.

### 8.1 Resolver input and rules

Input (guide §8.3): `workspace_id`, `target_key`, `session_id?`, `view_context_id?`, `source_ref?`, `run_ref?`, `experiment_ref?`, `evidence_ref?`, `return_target_key?`.

V1.1: the resolver and `return_context_ref` of §8.1–§8.3 are implemented by thanhvuong in the AI Native namespace; V11 §2.1, §7.3.

- The resolver checks permission, allowlists `target_key` (§8.2) and returns a same-origin route plus a context token or the query refs that route supports. The model never builds an `href`; the agent asks the resolver with a target key and identity refs (guide §2.2 Navigation row, §11.2).
- Refs are identities: `source_ref` is a `SourceRef` (`WORKSPACE_REVISION` or `REGISTERED_ALPHA_VERSION`, C01); `evidence_ref` names run + lane + revision + scope (window, fold or selection). The resolver never substitutes "latest".
- The URL never carries source code, a prompt, an API key, an authorization token or a raw dataset. Query params of the hi-fi mock are not a backend contract.
- GET navigation creates no task, job or preflight; browser Back never re-dispatches a mutation.
- Targets outside the actor's permission follow the Portal anti-enumeration policy (403 / 404, guide §11.6); suggestions do not leak their names.
- Stale deep link: re-check ACL and resolve the current source; never pick a replacement silently; offer a valid context and keep the return path (guide §20).

### 8.2 Allowlisted target keys

| Target key | Kind | Route | Source |
|---|---|---|---|
| `ai_native_loop`, `ai_native_start`, `ai_native_write`, `ai_native_refine`, `ai_native_verify`, `ai_native_read`, `ai_native_next` | AI Native focuses | `/research/quantbt/ai-native[/start\|/write\|/refine\|/verify\|/read\|/next]` | proposed, §2 D1 |
| `alpha_import` | existing Research screen | `/research/quantbt/alpha-import` | observed, §1 / §2 D2 |
| `evidence_hub`, `attempt_lineage`, `alpha_version_legacy` | existing Research screens | via `/research/quantbt/runs?to=<target_key>` (`alpha_version_legacy` with `&group=1`) | observed, §2 D2 |
| Run Library, New Run, Run Progress, Compare, Search / Freeze / Split, Execute replay, Engine Atlas | existing Research screens | `/research/quantbt/runs`, `/research/quantbt/runs/new`, `/research/quantbt/atlas`; other routes not recorded | card ids seen in §1; target keys not recorded, codex names them |

A key outside this list is refused (UXB-T096). Execution Loop targets (P8 `EXECUTION_HANDOFF`) are not in the AI Native allowlist for v5.0: the guide keeps broker / live work on the existing human path (§7.1, §14.5).

### 8.3 `return_context_ref`

- Issued when an AI Native focus hands off to an existing screen (New Run, Evidence Hub, Compare, Lineage, Alpha version). It is small backend view-context metadata (guide §8.2), resolved and ACL-checked again on return.
- It points to: `session_id`, `view_context_id`, the focus target key, the selected scope (source or draft revision, selected node / run / lane / revision / window or fold, decision in focus) and the open question. Unsent composer text stays in the local store of the session / branch / user (§8.2) and is restored from there when policy allows.
- On return the focus restores source / editor / question and the selected node exactly; nothing is re-dispatched and no "latest" run is chosen (UXB-T011, VS-E).
- It is not a permission: it carries no grant, budget or approval. When it no longer resolves, the user chooses a valid context.

### 8.4 Entry actions at existing Portal screens (§14.5) — replaces the v4.0 table in §6

| Existing screen | Action | Context that must travel | Proposed AI Native focus | Owner |
|---|---|---|---|---|
| Run Library | Discuss this run | run ref, source binding, return context | 05 `ai_native_read` | Q patch or extension point, T consumer |
| Evidence Hub | Explain this finding | metric / claim ref + run / lane / revision + scope | 05 `ai_native_read` | Q patch or extension point, T consumer |
| Compare | Investigate this difference | both runs, compared fields, comparability context | 05 `ai_native_read` | Q patch or extension point, T consumer |
| Search / Freeze | Discuss parameter behavior | fold / window, selection authority, parameter refs | 05 `ai_native_read` (new row in v5.0) | Q patch or extension point, T consumer |
| Lineage | Review this branch | explicit source / attempt refs, research relation scope | 06 `ai_native_next` | Q patch or extension point, T consumer |
| Alpha Source | Suggest a controlled change | registered source ref / span, invariants, read-only parent | 06 `ai_native_next` (child draft of a read-only parent) | Q patch or extension point, T consumer |

The focus column is a frontend proposal; codex and Fable decide. Each action opens a chat already bound to refs; no query content goes to a provider before the user starts or policy allows it, and refs are resolved, ACL-checked and egress-checked at tool time. Execution Loop screens are not changed. In the pack the actions stay DOCS_ONLY: none is drawn on an existing screen.

### 8.5 Card AVAILABLE vs action `requires_run` (§8.3)

Navigation availability is not execution availability: an `AVAILABLE` card opens the focus in its cold state, and `requires_run` belongs to the action that truly needs a run. Descriptor and resolver change together; the frontend never ignores registry flags silently.

| Card | §2 flags (`requires_alpha` / `requires_run`) | v5.0 proposal | Action-level requirement | V1.1 |
|---|---|---|---|---|
| `ai-native-loop`, `ai-native-start`, `ai-native-write`, `ai-native-refine` | false / false | unchanged | per tool (guide §11.4); 02 / 03 direct entry without a draft shows an inline picker (UXB-T005) | unchanged |
| `ai-native-verify` | true / false | unchanged | the focus opens to plan with missing bindings; only dispatch needs a complete executable manifest (guide §6.5) | unchanged |
| `ai-native-read` | true / true | unchanged: the Run Library picker is the picker guide §6.6 asks for; codex may relax it for E1-only readouts that have no canonical run | read actions need a run / experiment ref; never the latest run implicitly | cold entry REQUIRED_BY_V11 §16.3; descriptor patch by Bobby if protected |
| `ai-native-next` | true / true | **`requires_run` false**; `requires_alpha` stays true (a parent source is needed; missing → source picker) | only Derive from this evidence needs an evidence ref (guide §6.7, UXB-T006) | cold entry REQUIRED_BY_V11 §16.3; descriptor patch by Bobby if protected |

With this proposal the picker route `/research/quantbt/runs?to=ai_native_next` of §2 and Backend request item (2) is no longer needed; `?to=ai_native_read` stays.

### 8.6 No duplicate run on handoff (§6.5 manual handoff, §13.6)

- The AI facade and the manual New Run use the same admission and queue; there is no second door.
- 04 → New Run: New Run opens pre-bound through navigation context (`return_context_ref` + command identity). Edits made in New Run create a new requested-spec / plan revision and are shown as such.
- No two buttons on two screens dispatch the same intent separately.
- The return adapter links the run by command / manifest receipt, never by the nearest timestamp.
- `origin` (`AI_NATIVE` / `MANUAL`) is kept for audit and fairness, never as a gate bypass. A manual equivalent run can become a baseline or reuse only after its binding is checked.
- Reload or Back during a pending request reads the command status by identity; it never re-POSTs (guide §8.2).
- 05 and 06 dispatch nothing; 06 Prepare next experiment goes to 04.

### 8.7 Effect on earlier sections

- v5.0 (Fable, VD-V50-00-6): the §2 card descriptions of `ai-native-loop` and `ai-native-start` are reworded to the guide §6.1 / §6.2 surfaces (resume, start a conversation, discuss a run, explore capabilities; ask from a question, data, paper, source or run). v5.0 P2 (package A): `index.html` now carries the same two descriptions (`jm-line` and the description part of `title`); the phase heading and note of P3 are reworded by Fable to the guide §6.2 model (focus surfaces of one workspace, affordances per action, no single gate per screen).

- v5.0 P3 (Fable, `05_ACCEPTANCE.md` §3.5 VS-E): none of the six §8.4 entry actions exists as a control on an existing QuantBT screen or in `index.html` (grep 0); only the arrival surfaces are drawn (00 `Discuss a run` picker → 05, 06 `source`). They stay DOCS_ONLY until codex delivers the resolver (§8.1); the hi-fi links carry no `return_context_ref`.
- §2: the `ai-native-next` row (`requires_run true`) and its picker are superseded by §8.5 (proposal).
- §6: the v4.0 entry-action table (five rows, DOCS_ONLY) is superseded by §8.4 (six rows); the Backend request gains the v5.0 bullet.
- §4: every v4.2 drawer `open ›` resolves through §8.1.
- No new route, card, sidebar item or registry change. Section 10 of each screen spec (`docs/screens/00_*.md` … `06_*.md`) points here.
