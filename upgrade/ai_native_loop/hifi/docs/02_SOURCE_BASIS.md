# AI Native Loop hi-fi — source basis (all screens, v2; v4.0 rows added; v4.1 notes; v4.2 notes; v4.3 note; v4.4 note; v5.0 sources)

> One table for the whole pack, refreshed for the v2 "lean" revision (2026-10-08). It merges and de-duplicates the §7 "Source basis" tables of the seven screen specs (`docs/screens/00…06`, v2 versions).
>
> **v2 rule (RULES B4 amendment, logged as VISUAL_DECISION V2-R1 in `03_BACKEND_DEPENDENCIES.md` §4.1):** the screens carry **no** evidence label, no `§` and no `AN-BE-xx` id (00's backlog view is the one exception for AN-BE ids). Each screen's footer links to its spec (`source basis → docs/screens/NN_<slug>.md`), and the spec's §7 plus this file are the only home of the labels.
>
> On screen, the labels become two hollow chips (dashed `#c9c5ba` border, ink-soft text, transparent fill):
> - a `[SUY RA]` fact renders as `<value> · inferred` (for example `SAME_CLOSE · inferred`);
> - a `[ĐỀ XUẤT]` feature carries the chip `proposed`;
> - a `[ĐÃ KIỂM]` fact carries no chip.
>
> **v5.0 (docs package E, 2026-10-16):** new §4 lists the sources of guide v1.1 (§28: B00–B04 with bytes and SHA-256, W01–W07, the guide's own digest `be754e69b7a53935`) and the meaning of the labels `[BASELINE]` / `[V45]` / `[UPGRADE]` / `[OPTIONAL]` in this pack; the former §4–§6 are now §5–§7. Rows of §1 / §2 that were `[SUY RA]` or inferred and are still unverified carry `inferred, verify at implementation` (guide v1.1 §1.1, §14.2); no label is upgraded.
>
> Evidence labels are kept verbatim (guide §0.1):
>
> | Label | Meaning (guide §0.1, verbatim) |
> |---|---|
> | `[ĐÃ KIỂM]` | Đọc trực tiếp từ code/contract trong repo, hoặc đã chạy thử. |
> | `[SUY RA]` | Suy từ nguồn gián tiếp; cần xác minh bằng một run thật trước khi dựa vào. |
> | `[ĐỀ XUẤT]` | Ý tưởng/thiết kế mới của AI Native Loop. Chưa có người duyệt, chưa có code. |
>
> Other markers used below:
> - `example pins · not tuned`: the declaration example of guide §17. These are not results.
> - `illustrative`: an id or value invented for the story (STORY.md). See §6 for which ones carry the word on screen.
> - `OWNER_DECISION`: an open decision for Bobby (guide §10.4). Docs only in v2.
> - `fixture`: synthetic data (RULES B3).
>
> Columns:
> - **On screen (v2)**: the screens where the fact is visible after the lean cut.
> - **Docs only (v2)**: screens where v1 showed the fact and v2 moved it off screen into the spec. These rows are not lost; they are the cut list.

## 1. `[ĐÃ KIỂM]` — contract and existing Research Loop facts

v5.0 (guide v1.1 §14.1): these facts were read from code / contract / guide text on 2026-10-07/08; they are `[BASELINE]` in guide v1.1 terms, not a deployment check of a later date. Before merge, each is compared with the generated contract and the runtime release of the target environment; the engine pin (K20) and the imported profile (K17) are bootstrap inputs that the runtime resolver re-reads at implementation (guide §14.2).

| # | Fact | Label | Guide § | AN-BE | On screen (v2) | Docs only (v2) |
|---|---|---|---|---|---|---|
| K01 | Alpha file schema `research.alpha-source.v1`; `ALPHA_CONTRACT` literal with the 8 required fields; semver `version` | [ĐÃ KIỂM] | §4.4 | — | 00 (capability), 01 (`empty` grammar rows), 03 | — |
| K02 | No `import` of any module (restricted Python: no numpy, pandas, math, random); `import math` ⇒ gate 2 FAIL | [ĐÃ KIỂM] | §0.3, §4.3 (R1) | — | 00, 01, 03 | — |
| K03 | `**` is not in the forbidden-node list. This backs the 03 fix `math.sqrt(x) → x ** 0.5`; the fix itself is not gate-checked | [ĐÃ KIỂM] (list) · the fix itself: inferred, verify at implementation | §4.3 | — | 03 `problems` | — |
| K04 | Entrypoint `generate_signals(context)` returns `{schema_version: research.imported-signal-notional-output.v1, signal_notional}` | [ĐÃ KIỂM] | §4.5 | — | 00, 01 | — |
| K05 | `parameter_space` kinds (`int_range {kind, low, high, step}`, `float_range`, `fixed`); a new parameter must be declared; ≤ 12 params | [ĐÃ KIỂM] | §4.4 (R10) | — | 00, 01, 02, 03 | — |
| K06 | `warmup_bars` ≤ 4096 (`IMPORTED_WARMUP_EXCEEDS_EXECUTOR_LIMIT`); the example value 96 ≥ max window + 1 (`max(slow, vol_len)` ≤ 80) | [ĐÃ KIỂM] rule / example value | §4.4 (R6), App. A | — | 00, 01, 02, 03, 06 | — |
| K07 | §8 template text, helpers `Indicators.sma` / `Indicators.mean_abs_return`, `close[:-1]`, §8 line numbers (01 excerpt lines 4–15; 02 diff old 5, 43, 44); it passed the real analyzer offline | [ĐÃ KIỂM] | §8, §4.3 | — | 01, 02, 03, 06 | — |
| K08 | Import flow parse → 7 gates → register `DRAFT` (`POST /api/v1/research/alphas/import/parse` · `/gates` · `/register`; `source_file_ref`, `gate_receipt_id`, `replayed`); same endpoints as the S14 wizard, no parallel path | [ĐÃ KIỂM] | §4.2, §9.1 | — | 00, 02 (`gates · not run · Check in 03`), 03, 04 (stage chips), 06 (`Register 1.2.0` title) | 04 "every step is an existing endpoint" note |
| K09 | 7 gates in order `contract-complete · entrypoint-importable · digest-unique · parameter-space-sane · determinism-declared · data-contract-known · no-lookahead-static-scan`; fail-closed (`SKIPPED` after the first fail); gate 2 ↔ `QUARANTINED_ENTRYPOINT`; `all_pass`; gate 7 is a heuristic, not a causality certificate | [ĐÃ KIỂM] | §4.2, §7.5 | — | 02, 03 (gate chip row + gate line), 04 (`gates 7/7`), 06, 00 | — |
| K10 | Register refused while gates fail: `409 RESEARCH_ALPHA_IMPORT_GATES_REQUIRED` | [ĐÃ KIỂM] | App. A | — | 03 `problems` | — |
| K11 | Parse source TTL 600 s; 8 active sources per actor (a separate quota from preflight) | [ĐÃ KIỂM] | §4.2, §16.3 | — | 04 (parse detail line `TTL 600 s`) | 03 |
| K12 | Every code change ⇒ new semver (`1.0.0 → 1.1.0`, `1.1.0 → 1.2.0`); a registered version is immutable; same version + other bytes ⇒ `409 RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT` | [ĐÃ KIỂM] | §4.6 (R9), App. A | — | 02, 03, 06 (`READ-ONLY 1.1.0`) | 06 (409 code, IMMUTABLE row) |
| K13 | Version id `av_<alpha_id with - → _>_<semver with . → _>`; `supersedes` points only at an ACTIVE version, so it stays `null` | [ĐÃ KIỂM] | §4.6 | — | 04 (register detail line), 06 (lineage node, CTA title `av_sma_regime_example_1_2_0`) | 06 (`supersedes null`, VDR-D3) |
| K14 | DRAFT can run evidence and cannot publish; Activate is ADMIN-only (compare-and-swap) | [ĐÃ KIỂM] | §4.6, §1.3 P4 | — | 06 (`Activate · ADMIN only`, disabled, in the card) | 04 (`DRAFT — can run evidence, cannot publish`) |
| K15 | Dataset catalog `GET /api/v1/research/datasets/catalog-v2`, `…/symbols`, `…/bar-metadata` | [ĐÃ KIỂM] | §3.1 | — | 01 `empty` (Choose data card) | 01 bar-metadata limits card (`planning_max_bars 100000 · max_span_days 3650 · WFO folds 2–16`) |
| K16 | `crypto-binance-1m`; 1h/4h/1d resampled UTC from 1m; missing bars are not generated | [ĐÃ KIỂM] | §3.2 | — | 01, 02 | — |
| K17 | Imported route today: `signal_notional` only, 1h/4h/1d, BTCUSDT receipted; ETHUSDT/SOLUSDT are Delta built-in only. On 01–06 this is the row-2 chip `route signal_notional · 1h · admitted` (links to 00) | [ĐÃ KIỂM] | §0.3, §3.2, §3.4 | — | 00, 01–06 (route chip), 01 `empty` (symbol chips) | 01, 04 capability row (replaced by the chip) |
| K18 | `IMPORTED_SOURCE_PROFILE_UNQUALIFIED`: imported is refused on `vn-stock-daily` | [ĐÃ KIỂM] | App. A | — | 01 `empty` | — |
| K19 | Engine has 14 routes (`public_route_surface`); `pct_equity`, `intrabar_bracket`, `reactive`, `event_driven` are Delta built-in only; the other 9 are `PROFILE_NOT_OPENED` for imported | [ĐÃ KIỂM] | §3.2–3.4 | AN-BE-03 (opening) | 00 `capability` | 04 (`intrabar_bracket / orders — PROFILE_NOT_OPENED`, VD-C-5), 00 14-row route table |
| K20 | Engine `quantbt-engine==1.1.1` · release `er_quantbt_111` | [ĐÃ KIỂM] | §3.2 | — | 00, 04 (stage detail `engine er_quantbt_111`) | 05 (Run declaration) |
| K21 | Recipes 55 = 27 v1 + 27 v2 + 1 fixed `p17`; trials v1 3 (Mode 3: 5), v2 2–400, p17 exactly 1; seed 42 for search (`ALPHA_RANDOM_SEED_REQUIRED`); per-fold cap 6400 | [ĐÃ KIỂM] | §3.3–3.5, App. A | — | 04 (`probe p17 · fixed`, `budget 1 trial`) | 00 recipe-facts card; 04 Experiment #2 (Three Window · `mode_1_decay / global` · 3 trials v1 · seed 42) |
| K22 | Budgets: v1 CPU 120 s / wall 240 s / RAM 4 GiB; v2 CPU 1800 s / wall 2400 s | [ĐÃ KIỂM] | §3.5 | — | 04 (`CPU 120 s`) | 04 (wall 240 s, RAM 4 GiB), 00 |
| K23 | Recipe fixed p17 = 1 trial; every non-fixed parameter pinned (`IMPORTED_PARAMETER_PIN_REQUIRED`) | [ĐÃ KIỂM] | §3.3, §5.4, App. A | — | 04, 06 (`run_p17_probe_7f2a sealed`) | — |
| K24 | Run overrides can only narrow (`ALPHA_PARAMETER_OUTSIDE_DECLARATION`). A wider grid (12 < declared low 24) is a re-declaration plus a new semver | [ĐÃ KIỂM] | §5.4, App. A | — | 06 (`Re-declare vol_len grid`, `grid 24–80 → 12–48`) | 00, 03 |
| K25 | Preflight quota: ≤ 8 active manifests per actor, TTL 10 min; `503 RESEARCH_PREFLIGHT_UNAVAILABLE`, `details.gate preflight_manifest_quota`, `retry_after_seconds`; reading history uses no quota | [ĐÃ KIỂM] | §3.5, §6.1, App. A | — | 04 (all phases; `quota` rows) | 00 |
| K26 | Run pipeline endpoints: `version-options` / `setup-options` → `POST /research/preflights` → `POST /research/runs`; progress `…/progress`, `/events` (SSE), `/console`, `…/requested-spec` | [ĐÃ KIỂM] | §3.1, §6.2, §9.1, §16.3 | — | 04 (stage chip titles) | 04 S03 stage list, console lines, `requested-spec ↗` link |
| K27 | Sandbox child (`unshare`, no network); source lease | [ĐÃ KIỂM] | §5.1 | — | — | 04 |
| K28 | The backend exposes no cancel for a run (shown as typed `NOT_AVAILABLE`) | [ĐÃ KIỂM] (absence) | §12.4 | — | 04 `running` (`cancel run · NOT_AVAILABLE`) | 04 run control strip |
| K29 | Evidence Hub `GET /quantbt/runs/{id}/evidence` → `core`, `metrics[]`, `claims`, `run_declaration`, `native_execution`; `fold_verdicts[].decay` | [ĐÃ KIỂM] | §6.2 | — | 05 (QuantBT Results field names) | — |
| K30 | Hub series ≤ 192 points, sampled; decimals as strings; ETag revision `p13h1_…` | [ĐÃ KIỂM] | §6.1 | — | 05 | — |
| K31 | `historical` (`read_authority PORTAL_PERSISTED_RESEARCH`) vs retained `current-source`; `409 RESEARCH_CURRENT_SOURCE_CONFLICT` + `details.lane_state`; lanes are never combined | [ĐÃ KIỂM] | §6.5, §16.2 | — | 05 (`PENDING_RETENTION` in `current-source`) | 05 (other values `PENDING_SOURCE · NOT_RETAINED_LEGACY · NOT_RETAINED_TERMINAL`; "never combined" line) |
| K32 | Claim rules: raw best ≠ selected; Mode 5 has no independent OOS; certification `NOT_PUBLISHED (P18_NO_SOURCE_PUBLISHES_A_CERTIFICATION_GRADE)`; absence ≠ 0 | [ĐÃ KIỂM] | §6.4 | — | 05 (`claim_family NOT_PUBLISHED`, `certification NOT_PUBLISHED`) | 05 Claims one-liners (VD-C-1) |
| K33 | `TRADE_COUNT` = position regimes, not fills | [ĐÃ KIỂM] | §6.3 | — | 05 (`TRADE_COUNT · regimes`) | 04 |
| K34 | Execution facts: initial capital 20000 · leverage 3 · `alloc_per_trade` 2000 · fee 5 bp one-way · slippage 1 bp · funding off | [ĐÃ KIỂM] | §5.3 | — | — | 05 (VD-C-2) |
| K35 | S08 execute/replay is modelled, not broker state | [ĐÃ KIỂM] | §6.2, §6.4 | — | 05 (card `Open replay`) | — |
| K36 | Bracket lesson: zero regimes ⇒ check units/config, not "no signal" (P7 questions) | [ĐÃ KIỂM] lesson | §5.5 | — | 05 `historical` (the one question: "did at least one position regime occur?") | 04 critic "probe first"; 05 second P7 question + critic (VD-C-3) |
| K37 | Lineage `GET /research/alphas/{alphaId}/lineage`: versions, runs, exercised / untried (`untried 4h · 1d` for 1.1.0) | [ĐÃ KIỂM] | §6.2, §3.4 | — | 06 `lineage` | 06 endpoint name; `Three Window search · mode_3_flat_minima` untried |
| K38 | Compare `GET /research/alphas/{alphaId}/compare?mode=pair…` (release-v1.1 S13) | [ĐÃ KIỂM] | §6.2 | — | — | 05 (`Open in Compare ↗` removed with the links row) |
| K39 | Positioning: the existing Import path and QuantBT Research Loop S02…S11; principles P1–P7 (guide text) | [ĐÃ KIỂM] (guide text) | §1.2, §1.3 | — | 00 (one positioning sentence; 7 chips with the principle name only) | 00 P1–P7 paragraph card |
| K40 | Bobby's direction: maximum support; today's limits are temporary and open gradually; admission answers with a typed reason | guide statement (§0.3) | §0.3, §4.7 | AN-BE-03 | — | 00 DIRECTION note |
| K41 | `QuantBT selected` = `NOT_PUBLISHED` while no run is bound; `selected by QuantBT NOT_PUBLISHED` | [ĐÃ KIỂM] typed absence | P1 / FRONTEND_HANDOFF | — | 01 `template` (Inputs), 03 (Inputs line) | — |
| K42 | A proposal keeps what was not asked to change (SMA logic, `notional`, `close[:-1]`) | [ĐÃ KIỂM] guide rule | §17.1 state 4 | — | 02 (card row `keeps`), 03 (agent message) | — |
| K43 | Hub metric fields shown by name with a typed absence: `sharpe`, `max_drawdown_fraction`, `TRADE_COUNT · regimes`, `decay` → `PENDING_RUN_EVIDENCE`; `equity / folds` → `NOT_PUBLISHED` | [ĐÃ KIỂM] (field names) · RULES B1 | §6.2, §6.3 | — | 05 `historical` | 05 IS / OOS / HOLDOUT buttons (`p17 fixed has one evaluation window`) |

## 2. `[SUY RA]` — inferred, needs a real run

v5.0: all three rows stay inferred; guide v1.1 §14.2 keeps `SAME_CLOSE` as `[SUY RA]` and the effective notional unit as not directly checked, and asks for a real probe on the recorded source before any receipt.

| # | Fact | Label | Guide § | AN-BE | On screen (v2, hollow `inferred` chip) | Docs only (v2) |
|---|---|---|---|---|---|---|
| S01 | Fill timing `SAME_CLOSE` (decision on closed bar t−1, `signal_notional` at bar close) | [SUY RA] · inferred, verify at implementation | §5.3 | — | 01 `template`, 02, 04, 06 (chart strip `SAME_CLOSE · inferred`); 05 (QuantBT Results `fill timing · SAME_CLOSE · inferred`) | 03 (strip chip removed), 00 |
| S02 | Notional unit (`signal_notional` 1000) vs `alloc_per_trade` 2000: **not measured** | [SUY RA] · inferred, verify at implementation | §5.3, §5.5, §6.4 | — | 05 (`notional unit · not measured · inferred`) | 00, 03, 04 |
| S03 | `import math` is reported at gate 2 (`entrypoint-importable`) rather than at parse (`parse_ok`); the guide does not name the stage | [SUY RA] · inferred, verify at implementation (v5.0: the failure stage comes from the gate receipt, VD-V50-03-2) | §4.2, §4.3 | — | 03 `problems` (gate 2 FAIL; no chip, see VD-B3) | — |

## 3. `[ĐỀ XUẤT]` — proposed, no backend today

| # | Feature | Label | Guide § | AN-BE | On screen (v2) | Docs only (v2) |
|---|---|---|---|---|---|---|
| P01 | Study series + target preview on the same loader, bounded sandbox, no account / PnL (`POST /research/alpha-preview`); baseline vs candidate preview; stale invalidation when source changes | [ĐỀ XUẤT] | §2.2, §12.3, §14.2, §14.5, §17.1 | AN-BE-01 | 01 (label only, `market only`), 02, 03, 04, 05 (Target preview `proposed`), 06 | 01 console note; 04 layer note |
| P02 | Probe as a UX shortcut over the existing fixed recipe, keeping the full binding / receipt | [ĐỀ XUẤT] | §14.5, §18 | AN-BE-02 | 04 | — |
| P03 | Opening more routes for imported (bracket / orders / portfolio, intrabar SL/TP as a future affordance); contract v2 declarations meanwhile in `version_note` | [ĐỀ XUẤT] | §4.7, §18 | AN-BE-03 | 00 (`route opening` · `proposed`, `route intent → version_note` · `proposed`) | 01, 04 (`future affordance` row) |
| P04 | Approved arithmetic helper set in the grammar | [ĐỀ XUẤT] | §10.4, §18 | AN-BE-04 | 00 backlog (`no screen yet`) | — |
| P05 | Agent acts under the signed-in user's session; no credential in the prompt; approval is still a user click | [ĐỀ XUẤT] | §9.3, §18 | AN-BE-05 | 01, 02, 04, 06 (agent panel) | — |
| P06 | Bars / viewport contract (candles for the chosen data, warmup / gaps, selection by bar reference, alignment with the run's dataset revision). Fixture bars are drawn until it exists | [ĐỀ XUẤT] | §14.2, §14.3 | AN-BE-06 | 01, 02 (`@selected-range #456 → #551`), 05 (window band) | — |
| P07 | Plot Binding `ai-native.plot-binding.v1`; source ↔ chart mapping; chart patches (dashed candidate, `vol_gate` rebinds to `vol_len`); never adds `plot()` to the file | [ĐỀ XUẤT] | §13.2–13.3 | AN-BE-07 | 02, 03, 04, 05, 06 | 01 ("helpers need a binding"), 02 Plots grid |
| P08 | Condition trace ("why is the target 0") as an advanced feature, shown as `NOT_PUBLISHED` | [ĐỀ XUẤT] | §13.4, §14.4 | AN-BE-07 | 02 `ask-region` (card row `condition trace · NOT_PUBLISHED`) | — |
| P09 | Detailed read projection for QuantBT events (markers / inspector); target vs engine event legend | [ĐỀ XUẤT] | §14.4, §18 | AN-BE-08 | 05 (QuantBT layer group `proposed`) | 05 Marker legend group |
| P10 | QuantBT layers and declared window band drawn on the authoring chart | [ĐỀ XUẤT] | §14.1, §14.4 | AN-BE-06 / AN-BE-08 | 05 `historical` (`QuantBT window · 2024-02-01 → 2024-03-31 UTC · declared`) | — |
| P11 | Task / checkpoint store: workspace draft revisions (`dr_000N`), checkpoints, undo, receipts, child draft, workspace draft history (lineage nodes 1.0.0 / 1.2.0) | [ĐỀ XUẤT] | §12.3, §13.1, §18 | AN-BE-09 | 01 (`Pin to session`), 02 (`Apply change`, `Undo to dr_0001`), 03, 06 | 03 debounce/draft notes |
| P12 | Cards Research brief · Source change · Chart change · Experiment · Evidence finding, with their actions (v2: one card per state) | [ĐỀ XUẤT] | §12.2 | AN-BE-09 | 01–06 | 04 Experiment #2 card |
| P13 | Nine activity labels; `preview ready` as a finished sub-state of `computing preview` | [ĐỀ XUẤT] (UX labels, not reason codes) | §12.4 | AN-BE-09 | 01–06 (header row 1 chip) | agent activity rows (all screens) |
| P14 | Run control strip (`Stop agent` ≠ `Cancel run`) | [ĐỀ XUẤT] | §12.4 | AN-BE-09 | 04 `running` (card quiet `Stop agent`, Results row `cancel run · NOT_AVAILABLE`) | 04 strip |
| P15 | Workspace version-reuse warning `version 1.1.0 already used by dr_0002 — bump before register`, which is not a gate | [ĐỀ XUẤT] | §4.6, §12.4 | AN-BE-09 | 03 `problems` (hollow `proposed`) | — |
| P16 | Parse / gates debounced by source digest, never per keystroke | [ĐỀ XUẤT] | §16.3 | — | — | 01, 03 |
| P17 | Evidence / context retrieval, finding citation `learned from run · lane · revision` (no performance claim) | [ĐỀ XUẤT] | §16.4, §18 | AN-BE-10 | 05 (Evidence finding card, `proposed`) | 06 (`learned from …`) |
| P18 | Ask / Build modes; context chips `@chart @selected-range @source @candidate @indicator @run @lane @fold`; selection sent by bar reference and frozen when sent | [ĐỀ XUẤT] | §12.1 | — | 01–06 (Ask / Build toggle, `Build does not run QuantBT by itself`); 02 `ask-region` (`@selected-range` chip) | context-chip rows on 01, 03–06 |
| P19 | Layer groups `Market · Study · Sketch · Target preview · QuantBT` (≤ 6 rows; empty group = faint `none`) | [ĐỀ XUẤT] | §14.1 | — | 01–06 | layer notes |
| P20 | Three-way capability split `Engine has · Alpha declares · Portal admits` (a presentation of [ĐÃ KIỂM] facts) | [ĐỀ XUẤT] presentation | §17.2, §3.2–3.4 | — | 00 `capability` | 01, 04 capability rows |
| P21 | Eight workspace states and their Vietnamese names; each screen's state definition | [ĐỀ XUẤT] | §17.1 | — | 00 (state chips under the flow, English names) | Vietnamese names: `01_IA_AND_WIRING.md` §1 |
| P22 | Critic read-through that names what it did not check | [ĐỀ XUẤT] | §7.8 | — | — | 02, 03, 04, 05, 06 (all critic messages cut) |
| P23 | Indicator drawing vs execution explanation are two levels (inspector `execution` row is a typed absence) | [ĐỀ XUẤT] | §13.4 | — | — | 02, 03 (VD-03-3), 04, 05, 06 |
| P24 | AN-BE-01…10 backlog, order note, handoff checklist | [ĐỀ XUẤT] | §18 | all | 00 `backlog` (id · name · screens) | order note, handoff checklist, what/unlocks/keeps columns |
| P25 | Route proposals `/research/quantbt/ai-native/…` (v3, PLAN-v3 D1; pre-v3 prefix `/research/ai-native/…` recorded in 03_BACKEND_DEPENDENCIES §4.5) | [ĐỀ XUẤT] | §17 | — | index.html flows table; specs | — |
| P26 | v2 flow devices: six-step strip in every header, one primary CTA per screen (the human gate), `Next:` line agreeing with the CTA, 00 six-card flow | [ĐỀ XUẤT] presentation | §17.1 | — | 00–06 | v1 prev/next links |

**v4.0 source (package E6, 2026-10-12).** Rows P27–P37 draw a second guide, the **upgrade guide V1**: `/Users/admin/Downloads/AI_NATIVE_LOOP_AGENT_EXPERIMENT_BACKEND_UPGRADE_V1_VI.md`, version V1.0, dated 2026-10-12, sha256 prefix `8a43835088762e85`, 15 192 words / 1 196 lines (105 493 bytes). In these rows `Guide §` means upgrade guide V1 (written `V1 §`); every other row keeps the v3.6 guide. Sections drawn: V1 §2, §3.2, §3.3, §4.1, §4.2, §5.1, §5.3, §5.4, §6.2–6.4, §7.2, §7.3, §8.2, §8.4, §9.1, §9.2, §11.3, §14.5, §16.2, §16.4, §17.1, §17.2, §19.1–19.5, §20.1–20.3, §22, App B. Every number in the `agent` tweaks is either fixture arithmetic **[SUY RA]** (02 episode counts from the fixture bars) or example telemetry (`title` `example · not measured`: cpu, MiB, tokens, tool rounds, wall time); none is a run result.

| # | Feature | Label | Guide § | AN-BE | On screen (v2) | Docs only (v2) |
|---|---|---|---|---|---|---|
| P27 | Compute ladder `E0 … E5`, chosen by the question, not a sequence; level and authority are separate axes | [ĐỀ XUẤT] | V1 §4.1, §4.2 | AN-BE-09 | 00 `ladder` (table); 01–06 `agent` card / Context `level` (VD-V40-X-2) | — |
| P28 | Analysis Scratchpad E1: artifact `an_0007`, expanded code, usage receipt | [ĐỀ XUẤT] | V1 §5.1, §5.3, §5.4 | AN-BE-01, AN-BE-09 | 02 `agent` (card; Expand: 11-line code + table) | provenance fields beyond the receipt |
| P29 | Candle & Behavior Reader: wick + volume episodes, counterexamples (`Find counterexamples`) | [ĐỀ XUẤT]; counts [SUY RA] fixture | V1 §6.2–6.4 | AN-BE-06 | 02 `agent` | multi-resolution context pack (V1 §6.1) |
| P30 | Hypothesis test `hy_0003`: claim, cheapest test, what would refute it | [ĐỀ XUẤT] | V1 §3.2, §20.1 | AN-BE-02, AN-BE-10 | 03 `agent`; 06 `agent` basis | — |
| P31 | Experiment plan `pl_0001`: matched fixed batch, comparability, one approval bound to the plan digest (`sha256 7c1e…`, `expires 14:55Z`) | [ĐỀ XUẤT] | V1 §7.2, §7.3, §8.2 | AN-BE-02, AN-BE-09, AN-BE-NEW (experiment compiler) | 04 `agent` (card; Expand: 9-line plan JSON + table) | plan revision on scope growth |
| P32 | Two budget books in chat: compute (heavy slots, new runs, cpu) and model (tokens, tool rounds); 04 Budget summary | [ĐỀ XUẤT]; values example telemetry | V1 §14.5 | AN-BE-09, AN-BE-NEW (resource governor) | 01–06 `agent` Context `compute` / `model`; 04 Budget summary | fair queue, defaults (V1 §14.3, §14.4) |
| P33 | Exposure ledger per research branch (retrospective / one-touch / holdout untouched), carried on Branch | [ĐỀ XUẤT] | V1 §11.3 | AN-BE-10, AN-BE-NEW (exposure ledger) | 01–06 `agent` Context `exposure`; Branch `title` | ledger detail |
| P34 | Activity labels (§19.3), controls `Stop agent · Pause · Steer · Resume · Branch`, `cancel run` stays Run Progress only | [ĐỀ XUẤT] | V1 §8.4, §19.3 | AN-BE-09 | 01–06 `agent` Activity | §19.5 error states (`01_IA_AND_WIRING.md` §8) |
| P35 | Composer `+` Actions popover (9 actions, tool names in `title` only) and icon-only `Expand` | [ĐỀ XUẤT] | V1 §3.2, §17.1, §19.1 | AN-BE-NEW (tools envelope) | 01–06 (all tweaks) | response envelope (V1 §17.2) |
| P36 | Experiment readout `ex_0001`, Evidence finding `fd_0003` (`tested_by_run`) | [ĐỀ XUẤT] | V1 §3.3, §9.2, §20.3 | AN-BE-10 | 05 `agent` | — |
| P37 | Decision proposal `dc_0002` + relations, Alpha Research Profile (`core idea · invariants · decisions`), research capsule `cap_0001` (refs only) | [ĐỀ XUẤT] | V1 §9.1, §9.2, App B | AN-BE-10 | 06 `agent` | capsule manifest; Portal entry actions (V1 §16.2, `04_PORTAL_WIRING.md` §6) |

**v4.1 source (package E, 2026-10-13).** Same upgrade guide V1 file (V1.0, sha256 prefix `8a43835088762e85`), no new P row: the `recover` tweak (01–06) and the 00 `errors` view extend rows P28 (provenance, rerun), P31 (plan revisions, data / runtime / stop policy, comparability difference list), P32 (estimate vs usage), P34 (§19.5 error states), P36 (Evidence finding `fd_0004`) and P37 (strengths, superseded decision, capsule redaction). Sections now drawn in addition to the v4.0 list: V1 §5.4 (code digest, image, cutoff), §7.3 (difference list), §8.1 (delegated `NOT_ENABLED`), §12.2 (provider error at review), §13.1–13.4 (`SKIPPED`, reconcile, quota, reload from receipts), §14.5 (estimate line), §19.4–19.5 (`Run the rest`, all thirteen error states), §20.3 (3 configs × 2 windows, 6 fixed runs) and App B (manifest field list, redaction). All [ĐỀ XUẤT]; every usage figure is example telemetry and every 02 count is fixture arithmetic [SUY RA].

**v4.2 source (package E, 2026-10-13).** Same upgrade guide V1 file (V1.0, sha256 prefix `8a43835088762e85`), no new P row and no new id. Sections now drawn by the details pass: **§1.2** (01 `fetching context` `retrieval skipped · general question · 0.0 s` vs 03 / 05 / 06 `retrieval · profile + 2 findings · 0.3 s`), **§1.3** (01 `agent` chip `design candidate` and a payoff sketch with its assumptions), **§6.1** (02 `agent` Expand context pack; drawer `clock` `UTC-naive · bar close · no offset applied`), **§6.3** (02 `agent` 14:08Z, source · trace · execution kept apart), **§6.5** (02 event study with `censored` / `overlapping`, `not a strategy backtest`; 01 sketch: OHLC does not order the intrabar path), **§8.3** shape only (04 drawer `grant`, every field `NOT_GRANTED`, `delegated research` `NOT_ENABLED`), **§19.2** (Details drawer: hashes, snapshot, cutoff in a drawer, not a row of badges) and **§19.3** (drawer receipts with `open ›` and the tools-called audit). Rows extended: P29 (its docs-only cell, the V1 §6.1 context pack, is now drawn in 02 Expand; forward returns stay `synthetic · not shown`, VD-V42-02-1), P28 (plot), P31 (comparability `INSUFFICIENT_BINDING`, header `Batch approved` / `Re-approve batch`), P34 (retrieval detail, audit), P36 (`pair` `CONFOUNDED`), P37 (evidence state, `escalation`). Backend mapping: `03_BACKEND_DEPENDENCIES.md` §1 v4.2 notes and §5 items (12)–(16); coverage: `01_IA_AND_WIRING.md` §14.

**v4.3 source (package E, 2026-10-13).** The accessibility pass draws the base guide v0.4, `upgrade/quantbt_portal_architecture_uiux_final_v0.4_vi.md` §26.4 "Accessibility baseline" (lines 7600–7614): WCAG 2.2 AA target, landmarks, keyboard, focus ring, modal focus trap and return, contrast, colour + icon + text, throttled `aria-live`, chart text alternative, `prefers-reduced-motion`, 44 px touch targets, `aria-describedby`, table headers. Upgrade guide V1 is unchanged. No new P row and no new id: the attributes are presentation [ĐỀ XUẤT] with no backend; §26.3 (tablet) is only cited by VD-V43-X-2. The row per bullet with where / status is `01_IA_AND_WIRING.md` §15; decisions VD-V43-* in `03_BACKEND_DEPENDENCIES.md` §3 / §4.9.

**v4.4 source (package E, 2026-10-13).** v4.4 adds no source row (review only): three cold-read reviews (review reports R1–R3, not shipped) changed hi-fi strings to agree with each other and with the guides already cited; P27 (`level and authority are separate axes`) now also shows on the 00 ladder sub-label (VD-V44-X-1).

## 4. v5.0 sources (guide v1.1 §28)

**Guide v1.1** = `upgrade/ai_native_loop/AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` (Vietnamese, dated 2026-10-14, 195 675 bytes, 26 196 words, 28 sections), sha256 `be754e69b7a5393539ee212baf7ea236946d333fa9089ee9467bdf4e334e5d58` (short `be754e69b7a53935`; computed on the file in the repo, identical to the copy Vuong supplied on 2026-10-16). It was written from the extracted v4.5 bundle and deepens upgrade guide V1; the positioning guide stays the authoring base. It ran no new QuantBT run and accessed no new private deployment (guide §28.1): every current-state detail keeps the confidence of its source.

### 4.1 Internal inputs B00–B04 (guide §28.1, §28.4)

Checksums as printed in guide §28.4 (bytes of the files in the guide author's environment; they distinguish versions, they are not release signatures or Import source digests). B00 and B01 share a basename and are told apart by the code.

| Code | Document | Used for (guide §28.1) | Bytes | SHA-256 |
|---|---|---|---:|---|
| B00 | `AI_NATIVE_LOOP_POSITIONING_AND_ALPHA_AUTHORING_GUIDE_vi.md` (original) | accepted baseline: authoring / import / runtime / evidence §§1–10 and appendices; its confidence labels stay in force | 71830 | `8f680b1ee749a639d3e0f26e4e820a67f8c2b280fc80794190226e8675879332` |
| B01 | `AI_NATIVE_LOOP_POSITIONING_AND_ALPHA_AUTHORING_GUIDE_vi.md` (supplement) | §§11–18 agent–editor–chart, Plot Binding, backend and hi-fi handoff; proposals are not implementations | 115930 | `d7cc53e0eef9ef13f8a92d0a7ebf6cf824d0eb60c245c15d7798ed7d83e3fa84` |
| B02 | `AI_NATIVE_LOOP_AGENT_EXPERIMENT_BACKEND_UPGRADE_V1_VI.md` (upgrade guide V1) | open chat, E0–E5, scratchpad, resource bounds, RAG / memory, exposure, dispatch, ANX phases, tests | 105493 | `8a43835088762e85b3e89bd5e72f15eacf5f70ac31db91915c94c3452b6e3985` |
| B03 | `AI_NATIVE_LOOP_V4_5_REVIEW_VI.md` (review of v4.5) | RV45-01…09 and the request to close state / contract / UX before implementation | 23819 | `7e471bf8e316ab14c799db369606f3db7694b33059cebb37caa689601555f466` |
| B04 | `AI-Native-Loop-hifi-v4.5-bundle.zip` | the v4.5 hi-fi / spec bundle: screens 00–06, docs, mock html; a design snapshot, not a production runtime audit | 1313827 | `f7c843f6d032b34ff5fa6c7d9b0faf789d9c53afa34c26c1edbfc68f2f69fe8b` |

Notes:
- **B04 is this pack's v4.5 bundle.** Its digest equals the v4.5 bundle zip built at commit `839d7da` (sha256 prefix `f7c843f6d032b34f`), so the guide read exactly the pack v5.0 starts from.
- **B02** is the same upgrade guide V1 file as rows P27–P37 of §3 (sha256 prefix `8a43835088762e85`, 105 493 bytes).
- **B03 is not on disk** in this workspace: RV45-01…09 come from guide v1.1 §1.3 only (PLAN-v50).
- Guide §28.5 also lists the sha256 of the thirteen v4.5 spec / doc inputs (for example `docs/02_SOURCE_BASIS.md` 36 216 bytes, `12bf35263a88420a…`); those are the bundle's packaged copies, which differ in bytes from the working-tree files of `839d7da` listed in `00_README.md` §13 (for example this file: 35 961 bytes, `02cc511d08637aa1`). Every packaged doc is about 250 bytes larger than its `839d7da` file (01_IA 136 624 vs 136 368, 03_BE 112 725 vs 112 462, 04_PORTAL 30 262 vs 30 006), so the bundle build step is the likely cause; not reconciled here (open question for Fable). P4 double-check closed the question: all 13 files in the B04 zip match guide §28.5 byte for byte; the ~250 B difference from commit `839d7da` is the bundle header line `> Copied from …` that the build step prepends to each doc.

### 4.2 External technical references W01–W07 (guide §28.3)

Checked by the guide author on 2026-10-14 against the original documents. They explain mechanisms only; they do not prove a software version or a capability deployed in the Portal, and versions must be pinned to what the repo uses (no upgrade of PostgreSQL / OpenAPI / MCP because a document is called `current`).

| Code | Reference | Scope used by the guide |
|---|---|---|
| W01 | PostgreSQL, Explicit Locking: <https://www.postgresql.org/docs/current/explicit-locking.html> | transaction / row locks; lock order and short transactions |
| W02 | PostgreSQL, SELECT: <https://www.postgresql.org/docs/current/sql-select.html> | `SKIP LOCKED` for queue consumers; not proof of a complete snapshot |
| W03 | WHATWG HTML, Server-sent events: <https://html.spec.whatwg.org/dev/server-sent-events.html> | event stream, reconnect, `Last-Event-ID`; replay / dedupe stay the application's job |
| W04 | OpenAPI Specification 3.1.1: <https://spec.openapis.org/oas/v3.1.1.html> | interface / schema description; chosen by toolchain, not claimed as latest |
| W05 | Linux kernel, cgroup v2: <https://docs.kernel.org/admin-guide/cgroup-v2.html> | CPU / memory controls and real resource enforcement |
| W06 | W3C, Understanding SC 1.4.3 Contrast (Minimum): <https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html> | normal / large text contrast and exceptions (inactive controls are not violations) |
| W07 | MCP, Authorization security considerations: <https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations> | optional MCP: audience / resource checks, no token passthrough; version needs a compatibility test |

### 4.3 Labels in this pack from v5.0 (guide §1.1)

The screen specs and `01_IA_AND_WIRING.md` §16–§20 / `03_BACKEND_DEPENDENCIES.md` §6–§7 use the four labels of guide v1.1 §1.1. They sit beside the older labels of §1–§3, they do not replace them, and no older label is upgraded by v5.0.

- `[BASELINE]`: a contract / current-state fact recorded by a source document (here mostly the §14.1 Research endpoints, rows K08–K38 of §1). It is **not** a fresh deployment check: the 2026-10-07/08 snapshot is not a 2026-10-14 deployment audit (guide §14.1). When a detail is quoted, its source label (`[ĐÃ KIỂM]` / `[SUY RA]`) is kept.
- `[V45]`: behaviour or a requirement shown in the v4.5 hi-fi / spec; it implies no backend. In the specs this is the `MOCKED` level and the mock column `MATCHES` / `DIVERGES` / `ABSENT`.
- `[UPGRADE]`: a new or clarified rule to implement, which must enter contracts, code and tests (the §11.2 families under `/api/v1/research/ai-native`, proposals for codex, not production endpoints). The pack's `[ĐỀ XUẤT]` rows of §3 map onto `[UPGRADE]` when guide v1.1 adopts them, or `[OPTIONAL]`.
- `[OPTIONAL]`: an extension that does not block the core release (external MCP, delegated research, routes not yet admitted, a new helper library, advanced trace); drawn as typed unavailable, `NOT_ENABLED` on the coverage ladder.

Implementation authority (guide §1.1): code / runtime contract + actual receipts → qualification evidence of the exact release → technical baseline → guide v1.1 for new behaviour → hi-fi / mock. Rows marked `inferred, verify at implementation` in §1 and §2 below stay inferred until a real probe or the generated contract of the target release confirms them (guide §1.1, §14.2).

## 5. Other markers

(§4 before v5.0.)

| # | Fact | Marker | Source | On screen (v2) |
|---|---|---|---|---|
| O01 | `fast=12 · slow=48 · gate=0.006 · notional=1000`, plus `vol_len 24` (dr_0002 / 1.1.0) and `vol_len 16` (dr_0004 preview) | `example pins · not tuned` | §17; STORY (vol_len canonical 2026-10-08) | 01–06 identity line (row 2) and Inputs; 00 story line |
| O02 | `FIXTURE BARS · synthetic · not crypto-binance-1m`; inspector values `preview` from the JS port of the §8 helpers | fixture | RULES B3 | 00–06 footer; 01–06 chart strip |
| O03 | `Preview — not a QuantBT result` (strip + footer). Vietnamese mandated form `Preview — chưa phải kết quả QuantBT`: **docs only in v2** (`00_README.md` §5, B2 amendment) | mandated label | §0.3, §2.4, RULES B2 | 00–06 |
| O04 | `dr_0002…dr_0004`, `sha256:7c41e9a0…`, `sha256:b58a1433291e6424`, `run_p17_probe_7f2a`, `pf_a1b2c3`, `src_…`, `gr_…`, `p13h1_…`, `retry_after_seconds · 412` | illustrative / candidate (see §6 for which carry the word) | STORY; VDR-D2 | 02–06 |
| O05 | `sha256:03bd2225…` / `03bd222551a803c5` = STORY digest of the §8 text "as extracted" | illustrative in v2 (VDR-D2: the in-file `SOURCE` string hashes to `a8f48147…`, not `03bd2225…`) | STORY | 06 `lineage` (1.0.0 node) |
| O06 | Owner decisions (agent auth, route order, helper set, preview location, symbol/timeframe scope, ownership) | `OWNER_DECISION` | §10.4 | docs only (`03_BACKEND_DEPENDENCIES.md` §3, VDR-D1) |

## 6. Illustrative values: where the word appears

(§5 before v5.0.)

| Value | Screen | Marked on screen? |
|---|---|---|
| `run_p17_probe_7f2a` | 04 `running` | yes, `illustrative id` note in QuantBT Results |
| `run_p17_probe_7f2a`, `p13h1_…` | 05, 06 | no word; shortened revision with `…` (05 spec §7: "illustrative (no bound run)") |
| `sha256:7c41e9a0…` | 06 | no word; 8 hex + `…` (STORY illustrative candidate digest) |
| `sha256:b58a1433291e6424` | 06 | no word; computed from the in-file `SRC_120` string, illustrative (VDR-D2) |
| `03bd222551a803c5` | 06 | no word; first 16 hex of the STORY digest (VDR-D2) |
| `pf_a1b2c3`, `src_…`, `gr_…` | 04 | no word (story ids) |
| `retry_after_seconds · 412` | 04 `quota` | **no** — open item E2-3 in `03_BACKEND_DEPENDENCIES.md` §4.3 |
| `an_0007` | 02 `agent` | no word (v4.0 story id; card title and receipt) |
| `hy_0003` | 03 `agent`, 06 `agent` | no word |
| `pl_0001`, `sha256 7c1e…`, `expires 14:55Z` | 04 `agent` | no word; digest is 4 hex + `…` (illustrative plan digest) |
| `ex_0001`, `fd_0003` | 05 `agent` (`fd_0003` also 06 basis) | no word |
| `dc_0002`, `cap_0001` | 06 `agent` | no word; `cap_0001` carries `refs only · no data copied` |
| usage: cpu s, `61 MiB`, tokens `1.2k … 6.2k in`, `0.3k … 1.9k out`, `1 … 5 tool rounds`, `4 min 12 s run` | 01–06 `agent` Context / Activity / 02 usage row | `title` only: `example · not measured` (no visible word) |
| 02 episode counts (`5` matches, `1` counterexample, `0 flat bars`, threshold `1.2`) | 02 `agent` | computed from the fixture bars ([SUY RA]); fixture footer applies |
| `an_0008`, `sha256 3e9a…`, `py311-analysis-2`, `cutoff 14:05Z` | 02 `recover` | no word; digest is 4 hex + `…`; the `code` row `title` says `code digest · dependency image · information cutoff · §5.4` |
| `hy_0003` comparability pair `ds_2024q3`, `ds_2024q4`, `notional 1.0 vs 1.5` | 03 `recover` | no word (illustrative data snapshots) |
| `pl_0002` (`rev 1` · `rev 2` · `rev 3`), `rev 2` `sha256 4d7a…`, `rev 3` `sha256 9b2f…` (v4.4, VD-V44-04-2), `expires 14:34Z`, `run_p17_probe_7f2a` (admitted) | 04 `recover` | no word; digest is 4 hex + `…` (illustrative plan digest) |
| `fd_0004`, `ex_0002 · node 1` / `ex_0002 · node 2` (baseline exact reuse), `run_p17_a2_3d9e`, `run_p17_b2_51c0` | 05 `recover` | no word (v4.1 story ids) |
| `dc_0003` (supersedes `dc_0002`), `cap_0002`, `2 refs redacted` | 06 `recover` | no word; `cap_0002` chip `title` `capsule · refs only · export policy applied` |
| usage `0.6 s cpu · 74 MiB`, estimate `≤ 2 s cpu · ≤ 128 MiB`, `≈ 4 min wall`, tokens `1.1k … 5.8k in`, `1 failed turn` | 01–06 `recover` | usage `title` `usage receipt · example · not measured`; estimate `title` `estimate · from profile telemetry · not a receipt` (02) / `estimate · not a receipt` (04) |
| 02 `recover` counts (`579 of 600 fixture bars`, `8 of 14 matches returned`, `lower_fraction ≥ 0.5`, volume ≥ `1.2×` the 20-bar median) | 02 `recover` | computed from the fixture bars ([SUY RA]): N = bars with a 20-bar lookback and one next bar whose H > L (600 − 20 − 1 = 579, 0 flat); M = matches with lower_fraction ≥ 0.5 and volume ≥ 1.2 × the median of the previous 20 volumes (14); the page cap returns 8 of M. Basis is the median (`basis: "median"`), not the v4.0 mean |
| drawer binding `py311-analysis-2 · scratchpad` (02), `sha256:03bd2225…` (02 source), `pl_0001 · rev 1 · digest sha256 7c1e…` / `pl_0002 · rev 3 · digest sha256 9b2f…` (04), `ds_2024q4 · BTCUSDT 1h` (05) | 02, 04, 05 `agent` / `recover` drawer | no word; digests 4 or 8 hex + `…`; typed absences `NOT_RESOLVED` where the screen has no value (v4.2) |
| drawer `tools called` rows (e.g. `1 · resolve context · ok · 0.1 s`), `model turns` (`3 turns · 4 tool rounds`) | 01–06 `agent` / `recover` drawer | usage parts carry the example telemetry rule; tool names only in titles (v4.2) |
| 02 context pack (`270` · `96` · `600` bars), event study (`5` events, `0` censored, `0` overlapping at `4 bars` · `8 bars` · `16 bars`), plot (`0.0 · 15` … `0.9 · 0`, 108 bars) | 02 `agent` Expand | computed from the fixture bars ([SUY RA]); captions say `synthetic`; forward return `synthetic · not shown` (v4.2) |
| sketch `expected payoff per trade = p·R − (1 − p)·1` | 01 `agent` Expand | `p and R are placeholders` and `Not this alpha's numbers.` in the text (illustrative maths, upgrade guide V1 §1.3) (v4.2) |

None of these is a performance number (RULES B1 holds: every metric is a field name plus a typed absence). The v4.0 usage figures are example telemetry, not measurements, and the 02 counts are fixture arithmetic. The same holds for v4.1 `recover`: no run result, no performance number; `results available` stays a QuantBT-run label only.

**v4.2 event-study formulas and plot data [SUY RA]** (fixture arithmetic in the 02 file, read from the rendered values):
- events = the `an_0007` matches: bars 20 … 598 with H > L, `lower_fraction = (min(O, C) − L) / (H − L) ≥ 0.6` and `vol / mean20 ≥ 1.2` (mean of the previous 20 volumes) → 5 events.
- censored(h) = events with i + h > 599 (horizon past the last fixture bar; excluded, never filled with 0) → 0 for h = 4, 8, 16.
- overlapping(h) = consecutive events whose index gap is < h (not independent samples) → 0 for h = 4, 8, 16.
- forward return(h) is not computed for display: fixture bars carry no market meaning; the cell reads `synthetic · not shown` (owner decision VD-V42-02-1). A real response would also carry dispersion and a resampling config (upgrade guide V1 §6.5).
- plot = every scanned bar with `vol / mean20 ≥ 1.2` (any `lower_fraction`), bucketed by floor(`lower_fraction` × 10): `0.0 · 15` `0.1 · 19` `0.2 · 23` `0.3 · 24` `0.4 · 15` `0.5 · 7` `0.6 · 3` `0.7 · 1` `0.8 · 1` `0.9 · 0` (108 bars; the solid buckets ≥ 0.6 hold the 5 events). It is a histogram, not a return chart.
- context pack bars: `summary` = the viewport #330 → #599 (270 bars, clipped from #604, VD-V42-02-10), `detail` = the asked range #456 → #551 (96), `block` = the whole fixture #0 → #599 (600).
None of these is a performance number either.

## 7. Merge notes

(§6 before v5.0.)

- **De-duplication**: the seven v2 §7 tables hold 136 rows (00 16 · 01 19 · 02 18 · 03 22 · 04 24 · 05 23 · 06 14); identical facts were merged and their screens unioned. Where specs cite different sections for the same fact, all are listed (for example K09 §4.2 + §7.5).
- **"moved off screen in v2" rows** (specs 01, 03, 04, 05, 06 mark them explicitly; 00 marks them `docs only`) are folded into the *Docs only (v2)* column rather than kept as separate rows.
- **Label conflicts found while merging**: none. Two mixed labels are split:
  - SPEC 00 labels P1–P7 "[ĐÃ KIỂM] (guide text)": kept as K39 (verbatim guide principles, not runtime facts).
  - SPEC 04 / 05 label the Bracket lesson "[ĐÃ KIỂM] lesson / [ĐỀ XUẤT] card": split into K36 (lesson) and P12 (card).
  - SPEC 01 labels `FIXTURE BARS · …` as [ĐỀ XUẤT] AN-BE-06 (bars contract) and `Preview — not a QuantBT result` as [ĐỀ XUẤT] AN-BE-01. They are kept as fixture / mandated-label markers (O02, O03) and the backend parts as P06 / P01.
- **SPEC 02 cites AN-BE-03** only for "wider routes" next to the route chip; the route chip itself is K17.
- **AN-BE coverage per screen, derived from the v2 §7 tables** (this replaces `deps.py`, see `00_README.md` §11): 01 `01 03 05 06 07 09` · 02 `01 03 05 06 07 09` · 03 `01 07 09` · 04 `01 02 03 05 07 09` · 05 `01 06 07 08 09 10` · 06 `01 05 07 09 10`. The hand-kept backlog column on 00 differs for 05 (it lists `08 09 10` only) and for 02 (no `03`); see E2-2 / VD-E7.
