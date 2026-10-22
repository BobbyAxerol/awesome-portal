# AI Native Loop hi-fi — IA and wiring (v2 "lean", synced v3, v3.1, v3.2, v3.3, v4.0, v4.1, v4.2, v4.3, v4.4, v4.5, v5.0)

> How the seven screens map onto the eight workspace states of guide §17.1, how they link, and the invariants every screen keeps after the v2 lean revision (2026-10-08): the step strip, one human gate per screen, the identity line, the `Next:` line, activity states, cards, layer groups, Ask/Build, and human gates.
>
> The whole interaction model is [ĐỀ XUẤT] (guide §§11–18). The contract facts it leans on are [ĐÃ KIỂM] (§§3–6); see `02_SOURCE_BASIS.md`. In v2 none of these labels is on screen.
>
> Route proposals are proposals only. v3 (PLAN-v3 D1): the loop is a sub-route of QuantBT Backtest, `/research/quantbt/ai-native[/start|/write|/refine|/verify|/read|/next]`; the earlier `/research/ai-native/…` values are recorded in `03_BACKEND_DEPENDENCIES.md` §4.5. §12 maps flows, screens and journey cards.
>
> v3.1 (PLAN-v31, package E4): the agent tabs, composer chips, dock toolbar / Plots / Console, inspector rows and `Focus` are drawn on the screens; §7, §8 and §10 carry v3.1 notes, and §13 is the guide coverage matrix.
>
> v3.2 + v3.3 (PLAN-v32, PLAN-v33, package E5): header row 2 opens a workspace picker (§4, §6); the left panel has `Layers | Tools` tabs with author meta, market chips and an `Alpha` group, and the inspector a `volume` row (§7); Context carries `provider` + `policy` and Activity `Stop agent` / `Resume` (§7, §8); a teal composer chip opens a popover (§10); 05 has an `agent · critic` message and 06 a `version_note` line (§9). v3.3 adds the chart shell: toolbar, drawing rail, legend, range bar and Library dialog (§4.1). Layout reference: Vuong's own QuantView project; tokens stay Fund Paper; no third-party chart UI code. §13 is re-statused and has 101 rows.
>
> v4.0 (PLAN-v40, packages A–D, docs E6, 2026-10-12): every workspace screen gains an `agent` demo tweak (00 a `ladder` view) drawn from the **upgrade guide V1** (`AI_NATIVE_LOOP_AGENT_EXPERIMENT_BACKEND_UPGRADE_V1_VI.md`, V1.0). The agent column keeps its tabs and composer and adds an icon-only `Expand` (long-form conversation overlay) and a composer `+` (Actions popover). §8 carries the §19.3 Activity labels and the controls row, §9 the seven new card kinds, §12 notes that the flows are unchanged, and §14 is the upgrade guide V1 coverage matrix. The guide (positioning) matrix in §13 is unchanged.
>
> v4.1 (PLAN-v41, packages A–D, docs E, 2026-10-13): the **recover pass**. Screens 01–06 gain a `recover` demo tweak (00 an `errors` view) that draws the thirteen error states of upgrade guide V1 §19.5 on the same research story; each error chip is grey and its `title` reads label · what ran · what did not · next action. The composer gains the chips `@hypothesis` (03, 05, 06) and `@experiment` (04, 05, 06) in `agent` and `recover`. Chart, dock, left panel and the other tweaks are unchanged; `agent` differs only by the chip labels. §8 adds the `recover` Activity labels, §9 the cards `Evidence finding` (`QuantBT evidence`) and `Experiment plan rev n`, §12 notes that the flows are unchanged, and §14 is re-graded in place with seven new rows.
>
> v4.2 (PLAN-v42, packages A–C, Fable fixes, docs E, 2026-10-13): the **details pass**. In `agent` and `recover`, 01–06 gain a **Details drawer** (`[data-detail-drawer]`, z-index 41) opened from `Details ›` in Context or `Receipts ›` in Activity; it holds the binding details (hashes, snapshot, cutoff, clock, engine, exposure), the receipts by lane with read-only `open ›` links, and the audit (tools called, approvals, transitions, model turns); 04 adds a `grant` section (shape only, `NOT_GRANTED`) and 06 an `evidence state` section. 02 `agent` Expand deepens `an_0007` (context pack, event study, plot) and adds a 14:08Z pair on why no signal; 01 `agent` adds a `design candidate` pair; `fetching context` now says whether retrieval ran (§8); the 04 header CTA reads `Batch approved` (disabled) in `agent` and `Re-approve batch` in `recover` (§3, §11); new card rows in §9; the matrix in §14 is re-graded. 00 changes only three `ladder` feature-map notes. Decisions VD-V42-* are in `03_BACKEND_DEPENDENCIES.md` §4.8.
>
> v4.3 (PLAN-v43, Fable, docs E, 2026-10-13): the **accessibility pass** from guide v0.4 §26.4 (the base portal UI/UX guide, not upgrade guide V1, which is unchanged). Nothing visible changed: no word, colour or layout. 00–06 chrome gains landmarks (`role="banner"`, `role="navigation"` `aria-label="Portal"`, `role="main"`) and a reduced-motion rule; on 01–06 the Details drawer, `Expand` and Library panels are dialogs with `aria-modal`, focus moves into the top-most one and returns to its opener (§7), icon-only buttons are named, and the Activity list is `aria-live="polite"`. §15 maps every §26.4 bullet to where and how it is drawn; it is not part of the §14 matrix. Decisions VD-V43-* are in `03_BACKEND_DEPENDENCIES.md` §3 and §4.9.

> v5.0 (package E, 2026-10-16): the pack adopts **guide v1.1** (`upgrade/ai_native_loop/AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md`, 2026-10-14, sha256 `be754e69b7a53935`; authority order in `00_README.md` §0). The seven screen specs are rewritten on the twelve-section layout of guide §25.1 and the flow specs F00–F06 are merged into them (sections 1, 2, 3, 5, 10, 11); `docs/flows/` is removed (history at git `839d7da`). New here: §16 loop map and context handoffs (§3), §17 state axes and the shared projection (§5, RV45-01), §18 action catalog (§7), §19 frontend shell contract (§8) and §20 coverage ladder (§25.4), which is now the current coverage view; §13 and §14 stay as history. §1 and the gate reading of §3 / §11 are superseded by the per-action model (guide §6.2: no single gate). The html 00–06 is unchanged in P1 (v4.5 mock); where it shows pre-guide behaviour the specs mark `mock: DIVERGES (P2)`.
>
> 2026-10-22 · V1.1 ownership update (thanhvuong) · §16.7 owner pointer, §17 event line, §18.2 and §19.3 owner notes, new §19.6 traceability and §19.7 card rule, §20 columns `Evidence ref` and `Owner V1.1`.

## 1. The v2 story mapping (one loop, six steps)

superseded by §16 (v5.0): screens are focus surfaces of one workspace with no fixed order and no single gate per screen (guide §3.1, §6.2); the six-step mapping below is the v2–v4.5 history of the hi-fi story.

The user feedback on v1 was "too much text; the main idea and the flow are not clear". v2 reads as one loop of six steps. Each step has exactly one human decision, and the decision is the header's primary button.

```text
01 Start ──Pin to session──▶ 02 Write ──Apply change──▶ 03 Refine ──Check candidate / Run with QuantBT──▶
04 Verify ──Approve & run──▶ 05 Read ──Open in Evidence Hub──▶ 06 Next ──Register 1.2.0──▶ (new loop at 01)
```

**v2 story mapping (decision VD-A1, accepted by the audit):**
- **02 applies the dr_0002 Source change.** The agent proposes `vol_len` (own gate window, `int_range 24–80 step 2`, `1.0.0 → 1.1.0`); the user clicks `Apply change`, which writes candidate `dr_0002 · 1.1.0` into the workspace. Nothing is checked or run yet.
- **03 checks the gates on that candidate.** `Check candidate` runs parse + 7 gates on `dr_0002`; once 7/7 pass, the same button becomes `Run with QuantBT`, which only opens 04. The `problems` tweak is a different candidate (`dr_0003`, `import math`) blocked at gate 2.
- **04 runs.** `Approve & run` is the run approval for Experiment #1 (probe p17, 1 trial, all pins) on `av_sma_regime_example_1_1_0 · DRAFT`.
- 05 reads the sealed run; 06 starts child draft `dr_0004` and registers `1.2.0`.

In v1, the Source change for `vol_len` was proposed on 03 and 02 drew a Chart change. v2 moves the Source change to 02 so that 03 has one job (gates).

## 2. Screens ↔ §17.1 states ↔ tweaks

| Step | §17.1 state | Vietnamese name (guide) | Screen | Tweak value (default **bold**) | Agent mode | Activity chip (header row 1) |
|---|---|---|---|---|---|---|
| — | overview | (§1.2 positioning, §17.2 capability, §18 backlog) | 00 Loop Map | `view: **states**` (six-card flow) · `capability` · `backlog` | — | — |
| 01 | 1 Start research | Bắt đầu nghiên cứu | 01 | `start: empty` (no draft, choose data) | Ask | `fetching context` (gold dashed) |
| | | | | `start: **template**` (dr_0001 loaded, market only) | Ask | `awaiting approval` (teal); after Pin: `fetching context` |
| 02 | 2 Write indicator (+ the Apply of the state-4 candidate) | Viết indicator | 02 | `moment: proposal` (Source change pending, candidate study line dotted) | Build | `awaiting approval` (teal) |
| | | | | `moment: **applied**` (dr_0002 · 1.1.0 in the workspace, study line solid) | Build | `preview ready` (gold) |
| 02 | 3 Ask about a region | Hỏi một vùng | 02 | `moment: ask-region` (`@selected-range #456 → #551`) | Ask | `awaiting approval` (teal) |
| 03 | 4 Refine candidate (gate check) | Chỉnh candidate | 03 | `candidate: **clean**` (dr_0002 vs dr_0001; in-screen `checked` step 7/7) | Build | `awaiting approval` (gold) |
| 03 | 5 Error / not runnable yet | Lỗi / chưa chạy được | 03 | `candidate: problems` (dr_0003 gate 2 FAIL, last-good dr_0002 stale) | Build | `blocked by contract` (red) |
| 04 | 6 Verify with QuantBT | Kiểm chứng | 04 | `phase: **review**` · `running` · `quota` | Build | `awaiting approval` (gold dashed) · `running QuantBT` (teal) · `quota limited` (gold) |
| 05 | 7 Read results | Đọc kết quả | 05 | `lane: **historical**` · `current-source` (typed 409) | Ask | `results available` (green) |
| 06 | 8 Next version | Version tiếp theo | 06 | `view: **lineage**` · `diff` | Build | `awaiting approval` (gold) |

The 00 `states` view is a left-to-right row of six step cards (`You:` · `Agent:` · `Gate:` · `open screen →`). The §17.1 state names sit as chips under the card they belong to (01: 1 · 02: 2 + 3 · 03: 4 + 5 · 04: 6 · 05: 7 · 06: 8). Each card's `Gate:` line is the screen's CTA label (checked against the files: `Pin to session` · `Apply change` · `Check candidate` · `Approve & run` · `Open in Evidence Hub` · `Register 1.2.0`).

## 3. The one gate per screen: CTA, reason and `Next:` line per tweak

v5.0 note: the gate model is now **per action**, not per screen (guide §6.2: no fixed gate for the whole screen; effect classes in §18.1). Each action's prerequisites, approval, receipt, retry class and inline disabled reason are in section 5 of `docs/screens/00_loop_map.md` … `06_next_version.md`; header CTA and card buttons that call the same mutation share one row there (guide §5.3). The tables below are the measured v4.5 history of the html CTAs (v2 + v4.5 rows), kept because the P2 html changes start from them.

Exactly one header `<button class="btn primary" onClick="{{ primaryClick }}">` per workspace screen (audit counts it by `primaryClick`; the composer `Send` keeps the kit primary style and is not a gate, decision V2-R5). When disabled, the one-line reason is the button `title`. The last row of the conversation is a `Next:` line that agrees with the CTA.

Measured in the built-in browser, 1680 × 1000, each value reached by clicking `demo:` (E2, 2026-10-08):

| Screen · tweak | CTA | State | Reason (`title`) | `Next:` line |
|---|---|---|---|---|
| 01 `empty` | `Pin to session` | disabled | `import or pick a template first` | `Next: pick a template, then pin → 02 Write` |
| 01 `template` | `Pin to session` | enabled | `pins dr_0001 and the brief to this session` | `Next: pin the source → 02 Write` |
| 01 `template`, after click | `Pin to session` | disabled | `pinned · next: write in 02` | `Next: write the indicator → 02 Write` (spec 01 §2) |
| 02 `proposal` | `Apply change` | enabled | `writes dr_0002 · 1.1.0 into the workspace` | `Next: apply the change → 03 Refine` |
| 02 `applied` | `Apply change` | disabled | `applied · next: check in 03` | `Next: check the candidate → 03 Refine` |
| 02 `ask-region` | `Apply change` | disabled | `answer pending` | `Next: answer, then apply → 03 Refine` |
| 02 `example` (v3.6) | `Apply change` | enabled until applied, then disabled | `Apply change` flips the thread to applied; `Undo to dr_0001` flips it back | `Next: apply the change → 03 Refine` → `Next: check the candidate → 03 Refine` |
| 03 `clean` | `Check candidate` | enabled | `parse + 7 gates on dr_0002` | `Next: check the candidate → 04 Verify` |
| 03 `clean`, in-screen `checked` | `Run with QuantBT` | enabled (opens 04) | `opens 04 Verify — you approve the run there` | `Next: run with QuantBT → 04 Verify` (spec 03 §2) |
| 03 `problems` | `Fix problems` | disabled | `gate 2 FAIL · import math line 3` | `Next: apply the fix, re-check → 04 Verify` |
| 04 `review` | `Approve & run` | enabled (sets `running`) | `approve Experiment #1 · probe p17 · 1 trial` | `Next: approve → 05 Read` |
| 04 `running` | `Approve & run` | disabled | `running · run_p17_probe_7f2a` | `Next: wait for evidence → 05 Read` |
| 04 `quota` | `Approve & run` | disabled | `preflight quota 8/actor · TTL 10 min` | `Next: retry after TTL → 04 Verify` |
| 05 `historical` | `Open in Evidence Hub` | enabled (navigates to release-v1.1 S04) | `open the sealed evidence of run_p17_probe_7f2a` | `Next: open evidence → 06 Next` |
| 05 `current-source` | `Open in Evidence Hub` | enabled | `Evidence Hub reads the historical lane · current-source is 409` | `Next: open evidence → 06 Next` |
| 06 `lineage` | `Register 1.2.0` | disabled | `review the diff first` | `Next: register → 01 Start (new loop)` |
| 06 `diff` | `Register 1.2.0` | enabled (no-op in the hi-fi) | `parse → 7 gates → register DRAFT av_sma_regime_example_1_2_0` | `Next: register → 01 Start (new loop)` |

Notes:
- The disabled reason is visible only as a tooltip (VD-C-7); the agent message or dock status line carries the same fact in words on every screen.
- 03 `clean`: the Source change card's in-card button stays `Apply` while the CTA reads `Run with QuantBT` after the check (accepted, AUDIT-v2 B note 2).
- Only one question per screen is asked by the agent (01 "Does this brief read right?", 02 ask-region "Shade those bars?", 04 review "Run this probe first …?", 05 historical "did at least one position regime occur?", 06 "Register it as 1.2.0 DRAFT?").
- v4.2 (04 `agent` / `recover` only; `review` / `running` / `quota` unchanged): the header CTA is `Batch approved`, disabled (title `pl_0001 approved · bound to digest sha256 7c1e… · expires 14:55Z · children start through admission · nothing to approve again`), and in `recover` `Re-approve batch`, enabled (title `same digest · pl_0002 rev 3 · 5 runs not dispatched yet`). Neither has a click handler, so the header no longer jumps to `running` from these tweaks; the batch approval stays one per batch (upgrade guide V1 §8.2). The dock toolbar `Run with QuantBT` follows the same state. This replaces the v4.0 `Approve & run` beside the batch card (VD-V40-04-4, fixed in v4.2; VD-V42-04-2 … 04-4).

- v4.5 (double-check, 2026-10-14): the `agent` / `recover` rows of every screen, read from the html (`primaryLabel` / `primaryReason` / `nextLine`), so the table covers all 27 tweaks:

| Screen · tweak | CTA | State | Reason (`title`) | `Next:` line |
|---|---|---|---|---|
| 01 `agent` | `Pin to session` | disabled (base `empty`) | `import or pick a template first` | `Next: pin a source, then test the claim → 02 Write` |
| 01 `recover` | `Pin to session` | disabled (base `empty`) | `import or pick a template first` | `Next: retry the turn, then pin an alpha → 02 Write` |
| 02 `agent` | `Apply change` | disabled | `nothing to apply · analysis only` | `Next: test the claim → 03 Refine` |
| 02 `recover` | `Apply change` | disabled | `nothing to apply · analysis only` | `Next: page the rest or test a claim → 03 Refine` |
| 03 `agent` | `Check candidate` | enabled (base `clean`) | `parse + 7 gates on dr_0002` | `Next: Test this claim → plan on 04 Verify` |
| 03 `recover` | `Check candidate` | enabled (base `clean`) | `parse + 7 gates on dr_0002` | `Next: align and re-check → then probe on 04 Verify` |
| 04 `agent` | `Batch approved` | disabled | `pl_0001 approved · bound to digest sha256 7c1e… · expires 14:55Z · children start through admission · nothing to approve again` | `Next: wait for a worker → 05 Read` |
| 04 `recover` | `Re-approve batch` | enabled (no-op in the hi-fi) | `same digest · pl_0002 rev 3 · 5 runs not dispatched yet` | `Next: Run the rest → 05 Read` |
| 05 `agent` | `Open in Evidence Hub` | enabled (historical base) | `open the sealed evidence of run_p17_probe_7f2a` | `Next: open evidence → 06 Next` |
| 05 `recover` | `Open in Evidence Hub` | enabled (historical base) | `open the sealed evidence of run_p17_probe_7f2a` | `Next: open evidence → 06 Next` |
| 06 `agent` | `Register 1.2.0` | disabled (lineage base) | `review the diff first` | `Next: review dc_0002 → 01 Start (new loop)` |
| 06 `recover` | `Register 1.2.0` | disabled (lineage base) | `review the diff first` | `Next: accept dc_0003 → 01 Start (new loop)` |

## 4. Link graph (v2)

```text
index.html (mounted Journey Map, static hub) ──▶ 00 (header "AI Native Loop →", card 00, flows table)
index.html ── proposed cards 01…06 + flows table ──▶ every html 01 · 02 · 03 · 04 · 05 · 06
index.html ── card and table "spec" links ──▶ every screen spec docs/screens/00…06 (v5.0; the flow specs docs/flows/F00…F06 were removed, history at 839d7da)
index.html ── box "evidence + request" ──▶ docs/04_PORTAL_WIRING.md · docs/00_README.md · docs/01_IA_AND_WIRING.md
index.html ── hand-off under-links ──▶ real cards on the same page (#card-alpha-import · #card-new-run · #card-evidence-hub · #card-attempt-lineage)

00–06 topbar:       brand "Quant Ecosystem Portal" ──▶ index.html
00–06 breadcrumb:   "QuantBT Backtest" ──▶ index.html · "AI Native Loop" ──▶ 00 (01–06 only; on 00 it is the current segment)
00–06 rail:         active "QuantBT Backtest" ──▶ index.html; other items are spans with data-route + title (VD-W10)

00 ── six step cards "open screen →" ──▶ 01 · 02 · 03 · 04 · 05 · 06
00 ── backlog "screens" chips ──▶ screens per AN-BE id (hand-kept SCREEN_DEPS, see README §11)

01–06 header row 1: step strip 01 Start · 02 Write · 03 Refine · 04 Verify · 05 Read · 06 Next ──▶ each screen
                    (done = teal soft, current = teal solid, future = dashed; full step name in title)
01–06 header row 1: crumb "Loop Map" ──▶ 00 (the v2 sidebar item "AI Native Loop" is gone in v3, D3)
01–06 header row 2: chip "route signal_notional · 1h · admitted" ──▶ 00 (capability view lives there)
01–06 footer:       "source basis → docs/screens/NN_<slug>.md" ──▶ the spec (served as text)
01–06 header row 2: identity head "<alpha_id> · <draft_id> · <version>" (quiet mono button) ──▶ workspace picker (v3.2, in-page)
                    the picker also opens from Layers / Tools `Switch`, toolbar `Alphas` (v3.3) and 01 `empty` `Open existing alpha`
01–06 picker footer: "Open Alpha Import" ──▶ no href; title `/research/quantbt/alpha-import` (the real `alpha_import` card)
01–06 chart toolbar: `Indicators` · Tools `Browse library` ──▶ Library dialog (v3.3, in-page overlay, no route)
05    chart toolbar: `Replay` (enabled look, no handler) ──▶ title `replay run_p17_probe_7f2a · opens Run Progress`

03 CTA "Run with QuantBT" (after the checked step) ──▶ 04
05 CTA "Open in Evidence Hub" ──▶ ../../research_loop/release-v1.1/QuantBT 04 Evidence Flow.dc.html
04 card "Review setup" ──▶ ../../research_loop/release-v1.1/QuantBT 02 New Run Preflight.dc.html
05 card "Open replay"  ──▶ ../../research_loop/release-v1.1/QuantBT 08 S4 Execute Replay.dc.html
```

v3: `index.html` no longer redirects; it is the static hub above. The flow specs linked back to their html and screen spec (§1 Meta of each `docs/flows/F0N_*.md`; removed in v5.0, merged into the screen specs, history at `839d7da`).

v3.2 / v3.3: the workspace picker, the chip popovers, the Symbol popover, the TF menu and the Library dialog are in-page overlays. None of them adds a route or an `href`; the picker rows other than the current one are static (`04_PORTAL_WIRING.md` §2).

Removed in v2: the `prev ← / next →` text links (the step strip replaces them), `focus mode`, `dock agent ▸`, 01's `capability view →` link (now the route chip), 04 `requested-spec ↗` (S03), 05 `Open in Compare ↗` (S13) and the 05 links row. v3.1 brings two back as static controls, not links: a quiet `Focus` button on the chart strip of 01–06 (title only) and a disabled `Open in Compare` on 05 (`one run bound · Compare needs two`).

E2 static check: every `AI Native 0N …` and `docs/screens/NN_*.md` target named in the seven screen files exists in the output dir.

### 4.1 Chart shell (v3.3) and the picker rows

The centre column of 01–06 is: chart toolbar 40 px · chart row (drawing rail 46 px + chart) · range bar 30 px · dock. Layout reference: Vuong's own QuantView project (`~/quantview`, outside this repo). Tokens stay Fund Paper; no third-party chart UI code is used; no `TradingView`, `Pine` or `QuantView` string is on screen (static audit after v3.3: 0 hits on 01–06). Strings below were checked by grep on the html files.

| Part | What it shows | Typed states (the rule) |
|---|---|---|
| Toolbar | `Symbol` button (`BTCUSDT`; 01 `empty` `choose data`) → Symbol popover · TF strip `1h 4h 1d` + chevron → TF menu · Candles · `Indicators` → Library dialog · `Alphas` → workspace picker · Replay · Undo / Redo · 1 chart · `Focus` (v3.1) · Snapshot | Symbol popover: `BTCUSDT · receipted`; `ETHUSDT`, `SOLUSDT` `built-in only`; `vn-stock-daily` `IMPORTED_SOURCE_PROFILE_UNQUALIFIED`; only BTCUSDT is selectable. **TF strip = published clocks only**: `1h 4h 1d` enabled, every other clock in the menu `not published for imported alphas`; 01 `empty` strip disabled `pick a dataset first`. Candles `one chart type in this hi-fi`. **Replay only when a run is published**: disabled `replay · when a run is published` on 01–04 and 06; 05 has the enabled look, no handler, title `replay run_p17_probe_7f2a · opens Run Progress`. **Undo / Redo = sketch only**: disabled `no sketch yet`; 02 `ask-region` Undo enabled `Undo · selected range sketch`. 1 chart `multi-chart in Compare`. **Snapshot = product only**: disabled `snapshot · product only`. Candles, Replay, Undo, Redo, 1 chart, Snapshot and Go to are icon-only with the label in `title` (VD-V33-01-2, 04-1, 06-6). |
| Drawing rail | Cross (on) · Trend line · Fib retracement · Rectangle · Long position · Brush · Text · Measure · Zoom in · Zoom out · Magnet mode · Stay in drawing mode · Lock all drawings · Hide all drawings · Remove all drawings | Sketch layer only (guide §14.1, author `user`). Long position disabled `target preview is not an order`; Remove all disabled `no sketch` (enabled on 02 `ask-region`, where Rectangle is on because the selected range is a sketch region). Enabled tools have no handlers. Hidden on 01 `empty` (no chart). |
| Legend | Price pane: `BTCUSDT · 1h` · chip `FIXTURE BARS · synthetic` · `hover a bar`, or `O H L C` + change of the hovered bar · `Preview — not a QuantBT result`. One row per Study layer with `hide · inputs · helper doc · remove` icons. Pane 2 and pane 3: one row each. | Values come from the same fixture bar as the inspector; warmup bars read `not computed`; icons have titles and no handlers. 03 `problems`: `stale` chip, pane 2 `binding lost · not guessed`. Every screen is over the 30-word legend target (VD-V33-X-3, accepted: the content is mandated). |
| Range bar | `1D 5D 1M` · `3M 6M YTD 1Y 5Y All` · Go to · `UTC` · `%` `log` `auto` | **Ranges outside the fixture are disabled**: `outside fixture · 600 bars` (05: `1680 bars`, v4.4); `1M` stays enabled although the fixture holds 25 days, and its title says so (VD-V33-03-14, 04-6). Go to `go to date · product only`. `UTC` title `timezone fixed to UTC · research convention`. `%` / `log` disabled `price pane only`; `auto` on. 01, 02, 06 also carry `SAME_CLOSE` here; 05 carries the chip `QuantBT · historical`. Hidden on 01 `empty`. |
| Library dialog | 760 × 620 over `[data-portal-content]`; header `Indicators, helpers and alphas`; static search; nav `FROM SOURCE` Helpers · `PORTAL` Library · `YOUR WORK` Alphas, Research runs | Helpers: `SMA` (`Indicators.sma(close[:-1], …)`, overlay) and `Mean abs return` (pane), each with `Details` (computes · inputs `… from parameter_space` · pane · source `dr_000N · x.y.z` · `Back`); note `helpers are found by parsing the alpha source · plot binding is workspace metadata`; 01 `empty` `no source · no helpers`; 03 `problems` tag `binding lost`. Library: `portal library · NOT_AVAILABLE · helpers come from the alpha source` (until AN-BE-04). Alphas: the picker rows + `Open Alpha Import`. Research runs: 01–03 `NOT_PUBLISHED · no run bound`; 04 `review` `NOT_PUBLISHED · awaiting your approval`, `running` `RUNNING · progress via Run Progress`, `quota` `NOT_PUBLISHED · no run created`; 05, 06 `run_p17_probe_7f2a · historical · SEALED · BTCUSDT 1h`; note `runs open in QuantBT Results · numbers never enter the prompt`. Closes on `×` on every screen; `Esc` closes overlays only on 04–06 (VD-V33-X-2). |

Only one overlay is open at a time: picker, chip popover, Symbol popover, TF menu and Library dialog close each other. v3.4, one rule on 01–06: `Esc` closes whichever overlay is open (VD-V33-X-2 closed); the TF menu uses one label set `1 minute … 1 month` (VD-V33-X-4 closed); 06's `@chart` popover reads the live viewport like 04/05 (VD-V32-06-3 closed).

**Workspace picker rows (v3.2 D1; fix X-2 in v3.3).**
- Row 1 is the current workspace, bold, chip `this workspace` (06: `sma-regime-example · dr_0004 · 1.2.0 · DRAFT CHILD`).
- Row 2 on **01–05** reads `sma-regime-example · 1.0.0 · example · registered · read-only` (title `the template dr_0001 was loaded from this example`). On **06** it reads `sma-regime-example · 1.1.0 · DRAFT · registered · read-only`.
- Rule: row 2 names the registered version that exists at that point of the story. 1.1.0 is the 02 candidate `dr_0002` and the registered `DRAFT` behind 04–06, so the v3.2 string `1.1.0 · ACTIVE · registered` contradicted the lineage on 01–05 (VD-V32-02-4, VD-V32-06-1; fixed by X-2). The same rows appear in the Library dialog `Alphas` nav. Row meta: `opens a child draft` (01 `empty` / before Pin: `opens as a workspace`).
- Row 3 reads `delta-rsi-polynomial-alpha · built-in · not editable in this loop` and is disabled.
- Footer: `switching opens another workspace · drafts, preview and conversation stay with their alpha` and the link-styled `Open Alpha Import`. Whether switching opens another workspace or rebinds the same session is OWNER_DECISION VD-V32-X-1 (`03_BACKEND_DEPENDENCIES.md` §4.5).

## 5. Outbound links to release-v1.1

Targets are relative: `../../research_loop/release-v1.1/<file>` (from the repo: `upgrade/research_loop/release-v1.1/<file>`).

| From | Control | Target file | Resolves locally (server rooted at `hifi/`) |
|---|---|---|---|
| 04 | card `Review setup` (Experiment #1) | `QuantBT 02 New Run Preflight.dc.html` | **no**: 404 |
| 05 | header CTA `Open in Evidence Hub` (both lanes) | `QuantBT 04 Evidence Flow.dc.html` | **no**: 404 |
| 05 | card `Open replay` (historical) | `QuantBT 08 S4 Execute Replay.dc.html` | **no**: 404 |

Above the server root these resolve to 404, which STORY accepts. `upgrade/research_loop/release-v1.1/` is absent from this checkout (v1 finding VD-E4, unchanged). To make the links live, check out release-v1.1 next to `ai_native_loop/` and serve from `upgrade/`.

## 6. Header invariants (v2 lean chrome)

§11.2: the header answers which source, which data, which inputs, preview or which run. §16.2: the binding travels with every screen change. v2 keeps this as **one identity line** instead of five binding columns.

**Portal shell (v3, above the workspace header, identical on 00–06; mirrored from `header.portal-topbar` / `.portal-rail`, PLAN-v3 D5):**
- Topbar = `div.pt-topbar[data-portal-topbar]`: collapse icon · `Quant Ecosystem Portal` (→ index.html) · `Default Workspace` · `RESEARCH` · breadcrumb `Research / QuantBT Backtest (→ index.html) / AI Native Loop (→ 00) / {{ screenName }}` · `Search ⌘K` · Theme select · Density select · `Planned modules`. 56px, sticky. On 00 the breadcrumb ends at `AI Native Loop` (hub, VD-F00-2).
- Rail = `div.pt-rail[data-portal-rail]` 248px, 7 groups / 24 items verbatim from the real registry (revision 6), lucide icons, COMMISSIONED items faint; active = `QuantBT Backtest` (→ index.html). No `AI Native Loop · HI-FI` item (nav comes from the registry; PLAN-v3 D3).
- The main wrapper carries `data-portal-content`; the ≤ 380 word budget is measured on it, not on `body` (PLAN-v3 D6).

**Row 1 (44 px):** `Loop Map / <Title>` (serif 18/300) · step strip · flex · activity chip · the one CTA · `demo:` switcher. No wrapping.

**Row 2 (26 px, mono 10.5, single line, ellipsis, full text in `title`):** `<alpha_id> · <draft_id> · <version> · <state> · <dataset> · <symbol> <tf> · pins fast 12 · slow 48 · gate 0.006 · notional 1000[ · vol_len N] · example pins · not tuned`, then the green chip `route signal_notional · 1h · admitted`.

**v3.2: row 2 is no longer a plain line.** Its head `<alpha_id> · <draft_id> · <version>` is a quiet mono button (title `switch alpha · opens the workspace picker · this conversation stays with this workspace`) that opens the workspace picker (§4.1); the rest of the line keeps the ellipsis span and the full text in `title`. Package reports at 1680: 01 918 of 918 px, 05 920 of 920 px, 06 882 px in a 918 px box, so `example pins · not tuned` still never ellipsizes.

Rule: the state text is kept short so the mandated `example pins · not tuned` never ellipsizes at 1680 (VD-03-1, fix F1). E2 (v2) measured the unsplit line's natural text width against its box (1163 px) on every tweak:

| Screen · tweak | Identity line (verbatim) | Text px / box px |
|---|---|---|
| 01 `empty` | `new alpha · no draft · no version · NO DRAFT · data not selected · inputs none declared` | 548 / 1163 |
| 01 `template` | `sma-regime-example · dr_0001 · 1.0.0 · DRAFT · not registered · crypto-binance-1m · BTCUSDT 1h · pins fast 12 · slow 48 · gate 0.006 · notional 1000 · example pins · not tuned` | 1103 / 1163 |
| 02 `proposal` | `sma-regime-example · dr_0002 · 1.1.0 · PROPOSAL · crypto-binance-1m · BTCUSDT 1h · pins fast 12 · slow 48 · gate 0.006 · notional 1000 · vol_len 24 · example pins · not tuned` | 1096 / 1163 (was 1317, truncated) |
| 02 `applied` | `sma-regime-example · dr_0002 · 1.1.0 · CANDIDATE · crypto-binance-1m · BTCUSDT 1h · pins fast 12 · slow 48 · gate 0.006 · notional 1000 · vol_len 24 · example pins · not tuned` | 1103 / 1163 (was 1241, truncated) |
| 02 `ask-region` | `sma-regime-example · dr_0001 · 1.0.0 · ASK · crypto-binance-1m · BTCUSDT 1h · pins fast 12 · slow 48 · gate 0.006 · notional 1000 · example pins · not tuned` | 983 / 1163 (was 1163, at the edge) |
| 03 `clean` | `sma-regime-example · dr_0002 · 1.1.0 · CANDIDATE · …` (checked: `CANDIDATE · 7/7`) | 1103 / 1163 |
| 03 `problems` | `sma-regime-example · dr_0003 · 1.1.0 · BLOCKED · gate 2 · … · vol_len 24 · example pins · not tuned` | 1147 / 1163 |
| 04 all | `sma-regime-example · dr_0002 · 1.1.0 · DRAFT · crypto-binance-1m · BTCUSDT 1h · … · vol_len 24 · example pins · not tuned` | 1077 / 1163 |
| 05 both | `sma-regime-example · dr_0002 · 1.1.0 · DRAFT · sealed · … · vol_len 24 · example pins · not tuned` | 1134 / 1163 |
| 06 both | `sma-regime-example · dr_0004 · 1.2.0 · DRAFT CHILD · … · vol_len 16 · example pins · not tuned` | 1115 / 1163 |

03 `problems` has 16 px of headroom: any longer state text there would truncate.

Rules every screen keeps:
- No digest in the header. Digests live in the dock (06 lineage shows 16 hex; 02/03 diffs show none).
- An absent binding is typed text (`NO DRAFT`, `data not selected`, `inputs none declared`), never blank and never `—` alone.
- Candidate vs baseline and stale vs current are told apart by label **and** line style, never by colour alone: 02 candidate study line `mean_abs_return · vol_len 24` dotted in `proposal`, solid in `applied`, target preview always dashed; 03 baseline target dotted, candidate dashed, last-good chip `stale · from dr_0002`; 06 parent target dotted, child dashed.
- A run is bound to its bytes: 06 says `1.1.0 read-only · edits go to dr_0004`; the child never inherits the parent run.
- Lanes are never combined: 05 `current-source` hides the QuantBT layer (`hidden · 409`) and shows the typed 409.

## 7. Footer, layers, dock, agent (identical rules on 01–06)

- **Footer (28 px, one line):** left `Preview — not a QuantBT result · FIXTURE BARS · synthetic · not crypto-binance-1m` (01, 02 and 06 since v3.3 / v3.4: `FIXTURE BARS · synthetic · not crypto-binance-1m` only, the legend title row carries the preview label); right mono link `source basis → docs/screens/NN_<slug>.md`. The per-fact source-basis strip is gone (B4 amendment). v3.3: 01–05 footers are unchanged; the 06 footer drops `Preview — not a QuantBT result ·` because the label now sits in the legend title row (VD-V33-06-2).
- **Chart column (v3.3):** chart toolbar 40 px · drawing rail 46 px + chart · range bar 30 px · dock (§4.1). The v3.1 strip `BTCUSDT · 1h` + FIXTURE chip + `Focus` is replaced by the toolbar; `Focus` stays in it.
- **Layers (232):** ≤ 6 rows across `Market · Study · Sketch · Target preview · QuantBT`; an empty group shows a faint `none`; at most one 1-line note per screen (05 `target preview is never a fill`; 06 `solid = 1.1.0 · dashed = dr_0004`). Bar inspector ≤ 4 rows: `bar · fast · slow · target`. **v3.1:** 7 rows `bar · ohlc · fast · slow · target · trace · execution` on 01–06; absence is typed (`hover a bar`, `not plotted`, `not computed`, `NOT_PUBLISHED`; 05 execution `replay · when published`), no `—`. Key column 60 px on 03–06, 56 px on 01–02 (VD-V31-X-2; v3.2: 60 px on 01–06, fixed).
  **v3.2 left panel:** tabs `Layers | Tools` (`leftTab`, default `layers`).
  - Layers: Market gains a symbol chip row `BTCUSDT · ETHUSDT · SOLUSDT` (only BTCUSDT on; the others `built-in only · no receipt`) and a clock chip row `1h · 4h · 1d` (`resampled from 1m · published`); 01 `empty` has no chip rows (VD-V32-01-2).
  - Every layer row meta starts with its author (`dataset`, `source`, `user`, `alpha`, `run`); the row `title` reads `author · binding · version · update state`.
  - A last group `Alpha` (current workspace row + `Switch` → picker) is the workspace binding, not a sixth chart layer group; the five layer groups stay. The ≤ 6-row cap is superseded (VD-V32-03-2).
  - Tools is no longer empty: `Library` (helpers from the alpha source, `Indicators.sma` and `Indicators.mean_abs_return` with their binding state, plus `portal library · NOT_AVAILABLE · helpers come from the alpha source`), `Sketch`, `Alpha`.
  - **v3.3:** Tools `Sketch` becomes the one line `sketch tools · drawing rail`, and `Library` gains `Browse library` (→ Library dialog, §4.1). 06 drops its Layers note `solid = 1.1.0 · dashed = dr_0004`; the legend study rows carry it (VD-V33-06-1).
  **Inspector (v3.2):** 8 rows; `volume` after `ohlc` (`v <n> · fixture`, or `hover a bar`).
- **Dock (only the tabs the step uses; ≤ 12 visible lines; status ≤ 1 line):**

| Screen | Dock height (px, as built) | Tabs |
|---|---|---|
| 01 | 300 | `Alpha Editor — Python` · `Source · Inputs` |
| 02 | 300 | `Alpha Editor — Python` · `Source · Inputs` (Source = diff hunks) |
| 03 | 272 | `Alpha Editor — Python` · `Source · Inputs · Problems` + gate chip row |
| 04 | 220 | `QuantBT Results` (default) · `Source` (read-only excerpt) |
| 05 | 220 | `QuantBT Results` (default) · `Source` (read-only excerpt) |
| 06 | 236 | `Lineage · Diff` |

  **v3.1 dock:** 01–05 add a mono toolbar row under the tab strip, `Check · Update chart · Review changes · Run with QuantBT` (enabled only where the screen already has the action: 02 `Review changes`, `Update chart` in `proposal`; 03 `Check`, `Review changes`, `Run with QuantBT` in `checked`; 04 `Run with QuantBT` in `review`; 01 and 05 all disabled with a reason), and two tabs: `Plots` (header `binding is workspace metadata · source file unchanged`, rows `plot_id · callable(args) · pane · unit · status`) and `Console` (first line `published log only · source has no IO`). Tabs as built: 01, 02 `Source · Inputs · Plots · Console`; 03 `Source · Inputs · Problems · Plots · Console`; 04, 05 `QuantBT Results · Source · Plots · Console`; 06 unchanged. 03 `clean` Inputs adds `gate · 0.006 → 0.008 · candidate · from chart drag · grid step 0.002 · not applied`; 05 Results adds `fold · fixed window · no folds` (historical) and 04, 05 Results carry `fill timing · SAME_CLOSE · inferred` (VD-V31-04-1).
- **Agent (380):** tabs `Conversation · Activity · Context` (**v3.5:** the `Changes` tab is folded into Conversation: proposals are the cards already in the stream, and one mono ledger row above `Next:` reads `changes · <n> <status> … · checkpoint · <rev> · undo available` or `changes · none · checkpoint · none`; 03's gold badge moves to the Conversation tab while another tab is active; VD-V35-X-1) (v2: only Conversation rendered; **v3.1: all four switch content**, state `agentTab`, default `conv`; v3.1–v3.4 Changes = proposal rows + `checkpoint · <rev> · undo available` or `checkpoint · none`, Activity = 3–6 typed rows, Context = ≤ 8 kv rows ending `provider · claude · server-side adapter · key never in prompt · provider swap keeps the research`; **v3.2:** that one row becomes two, `provider` = `claude · server-side adapter · key never in prompt` and `policy` = `private source stays on admitted providers · swap keeps the research`; 06 adds a `version_note` row and a disabled `Switch provider` (title `admitted providers only · policy decided by admin`); the `chips` row stays only on 01 and 02; Activity starts with `Stop agent` / `Resume`, §8); ≤ 3 message rows + ≤ 1 card (title + ≤ 4 `k · v` rows + one teal-outline button + one quiet button); last row `Next: <verb phrase> → <NN step>` (mono, ink-soft). Composer: `Ask | Build` + textarea + `Stop` + `Send` + the one line `Build does not run QuantBT by itself`. v3.1: a chip row above the textarea (§10).
- **Hollow chips:** `<value> · inferred` for [SUY RA] facts and `proposed` for [ĐỀ XUẤT] features; style `border:1px dashed #c9c5ba; color:#4e5a6e; background:transparent`.
- **Overlays (v4.2), bottom to top:** z-index 30 `Library` dialog (v3.3, §4.1) · 40 `Expand` (`Conversation · expanded`, v4.0) · 41 **Details drawer** (v4.2). All three are fixed boxes at top 56 / left 248 / right 0 / bottom 0, so the header and the left rail stay visible. The drawer is a 460 px white panel on the right (left border `#e3e0d7`, backdrop `rgba(28,37,50,.35)`), 36 px header `Details · <binding>` with a faint `Esc` and `×`; the body is `.lbl` section heads and `.kv` rows (112 px key), with an optional quiet mono `open ›` per receipt row. It exists only in `agent` and `recover`; entries `Details ›` (Context, title `binding details · hashes, cutoff, snapshot, receipts, tools called`) and `Receipts ›` (Activity, under `cancel run · NOT_AVAILABLE · Run Progress only`, title `receipts and audit · what was called, approved and persisted`). Opening it closes Expand and every popover (chip, Actions, picker, Symbol, TF, Library); `Esc` closes the drawer (the handler checks it before Expand, which is already closed). On 01 / 02 a value that starts with `NOT_`, `none`, `not ` or `nothing` is faint (VD-V42-01-3).
  `open ›` targets [SUY RA] from the click wiring: 02 `an_0007` / `an_0008` close the drawer and open Expand; 05 / 06 `recover` evidence rows go to the Evidence Hub (release-v1.1 S04); every other `open ›` has a title but no click (VD-V42-05-7). None is a model-made href (`04_PORTAL_WIRING.md` §4).
  **Focus (v4.3, guide v0.4 §26.4):** each overlay panel is `role="dialog" aria-modal="true"` with a name (`Details` · `Conversation · expanded` · `Indicators, helpers and alphas`), and each `×` is `aria-label="Close"` with `data-a11y-close`. When an overlay opens, focus moves to the `Close` of the top-most open one (drawer, then Expand, then Library, the same order as the z-index); Tab and Shift+Tab cycle inside it; when the last one closes, focus returns to the control that opened it (`Details ›`, `Receipts ›`, `Expand`, `Indicators`, `Browse library`). The `Esc` order is unchanged (drawer first). The code sits in the existing `componentDidMount` / `componentDidUpdate` / `componentWillUnmount` (`_a11yTop`, `_trap`, `_a11yOpener`); no `tabindex`. On 06 the Library panel lacks the `data-lib-dialog` marker, so its focus move and trap do not run (VD-V43-06-1). Popovers (chip, Actions, picker, Symbol, TF menu) are not dialogs and do not take focus.

## 8. Activity states (§12.4)

v5.0 note: the labels below stay as hi-fi copy, but each now belongs to one axis of guide §5.1 (§17.1); "label stays, authority per axis". Task axis: `fetching context`, `composing proposal`, `computing preview`, `running QuantBT`, `waiting for resource`, `connection interrupted` (`RUNNING` / `WAITING_RESOURCE` / reconnect of the task, never a run state). Approval axis only: `awaiting approval` (`WAITING_APPROVAL` on the task with Approval effective `NONE`; VD-V50-X-3 removes it where nothing awaits approval). Review axis only: `review ready`, `review pending`. Evidence readiness: `results available` only when evidence is `AVAILABLE`, never beside `PENDING` cells (05 §4). Draft validation: `blocked by contract` (`FAIL` with a gate receipt). Resource / quota: `quota limited` (Task `WAITING_RESOURCE` with a typed 429 / 503 reason). Error rows of the `recover` views are typed errors with what ran / what did not / next action (§19.4), not axis values.

Nine UX labels (verbatim, RULES B6). They are [ĐỀ XUẤT] AN-BE-09 and are **not** backend reason codes. In v2 the chip sits in header row 1 (the agent activity row was deleted on every screen).

| # | Label | Shown on (v2) |
|---|---|---|
| 1 | `fetching context` | 01 `empty`; 01 `template` after Pin |
| 2 | `composing proposal` | not drawn as an active chip in v2 (v1 drew it on 06; v2 06 shows `awaiting approval`) |
| 3 | `computing preview` | not drawn; its finished sub-state `preview ready` is drawn on 02 `applied` |
| 4 | `awaiting approval` | 01 `template` · 02 `proposal`, `ask-region` · 03 `clean` · 04 `review` · 06 both |
| 5 | `running QuantBT` | 04 `running` |
| 6 | `results available` | 05 `historical` / `current-source`; v4.4: the 05 header chip is per tweak (`agent` `review pending`, `recover` `review ready`) |
| 7 | `blocked by contract` | 03 `problems` |
| 8 | `quota limited` | 04 `quota` |
| 9 | `connection interrupted` | not drawn (01/02 tone table only) |

v4.4 header chips outside the nine labels (§19.3 vocabulary, VD-V44-X-3): 01 / 02 `agent` and `recover` `review ready`; 04 `agent` `waiting for resource`; 05 `agent` `review pending`, `recover` `review ready`. The chip repeats the last Activity row (`04_PORTAL_WIRING.md` §4).

**v3.1 Activity tab.** Every screen now has an `Activity` agent tab whose rows use only the §12.4 vocabulary, written `fetching context · composing proposal · computing preview · awaiting approval · running QuantBT · results available · blocked by contract · quota limited · connection interrupted`. Rows per screen: 01 fetching / composing / awaiting · 02 + `computing preview` · 03 + `blocked by contract` (`problems`) · 04 `running QuantBT · run_p17_probe_7f2a · Stop agent does not cancel the run` (`running`), `quota limited · 8 of 8 manifests · no automatic retry` (`quota`) · 05 `results available`, `blocked by contract · 409` (`current-source`) · 06 `connection interrupted · task reconnected · nothing re-submitted` first (v3.2 detail: `provider unreachable 15:10Z · task reconnected · nothing re-submitted`). The union covers all nine labels. Labels 1 and 2 differ from the header chip wording above (`fetching context`, `composing proposal` on 01/02): VD-V31-X-3, open.

**v3.2 Activity controls.** The top of the Activity tab holds `Stop agent` and `Resume` (`.btn.quiet`). 04 `running`: Stop enabled (title `stops the agent · run_p17_probe_7f2a keeps running · cancel run only from Run Progress`), Resume disabled `nothing to resume`. 06: Stop disabled `agent idle`, Resume enabled `re-attach · nothing re-submitted`. Every other screen: both disabled with those titles. 05 adds the row `composing proposal · critic checklist · 3 checks` in both lanes.

`preview ready` (VD-A1 v1 / VD-A3 v2) is a finished sub-state of `computing preview`, never a tenth state and never `results available` (which needs a sealed QuantBT run).

Chip tone is still not uniform for the same label (VD-E5, open): `awaiting approval` is teal on 01/02, gold on 03/06, gold dashed on 04; `running QuantBT` is teal on 04 but gold dashed in the 01/02 table; `quota limited` is gold on 04 but red in the 01/02 table.

**v4.0 Activity labels (upgrade guide V1 §19.3) and controls.** The `agent` tweak of 01–06 writes Activity rows with the §19.3 labels; they are [ĐỀ XUẤT] AN-BE-09, like the §12.4 labels above, and never backend reason codes. Usage details carry the title `example · not measured`.

| # | §19.3 label | Shown on (`agent` tweak) |
|---|---|---|
| 1 | `fetching context` | 01 `chart binding · 0.1 s` · 02 `selected range · 0.1 s` · 03 `source + indicator · 0.1 s` · 04 `run binding · 0.1 s` · 06 `lineage · profile · 0.1 s` · v4.2: 01 `retrieval skipped · general question · 0.0 s` · 03 / 06 `retrieval · profile + 2 findings · 0.3 s` · 05 new row `retrieval · profile + 2 findings · 0.3 s` (after `running QuantBT`); 02 and 04 unchanged |
| 2 | `computing statistics` | 02 `episodes · 0.4 s cpu · 61 MiB` |
| 3 | `validating source` | 03 `digest match · 0.2 s` |
| 4 | `waiting for approval` | 04 `pl_0001 · expires 14:55Z` |
| 5 | `waiting for resource` | 04 `1 ahead · 9 min` (also msg 4 chip and the Budget summary `queue` row) |
| 6 | `running QuantBT` | 05 `run_p17_probe_7f2a · 00:04:12 wall · 1 new run` (and 04 `running`, v3.1) |
| 7 | `waiting for evidence` | 05 `results not published · lane historical` |
| 8 | `review ready` | 01 `read-back · no source pinned` · 02 `an_0007` · 03 `hy_0003` · 05 `ex_0001 · partial · readout without results` · 06 `dc_0002 · decision proposal` |

§19.5 error states drawn in `agent`: `context stale` (03, chip + row), `waiting for resource` (04), `evidence pending` and `review pending` (05, chips; 05 / 06 disabled reasons). `quota limited` stays on 04 `quota`; `source changed` is text only on 03. The other seven §19.5 states are not drawn (01_IA §14). 06 adds a row `capsule exported` that is not a §19.3 label (VD-V40-06-3, open).

**v4.0 controls row.** In `agent` only, the v3.2 `Stop agent` / `Resume` pair is replaced by five `.btn.quiet` controls (upgrade guide V1 §8.4) with fixed titles: `Stop agent` (`stops the next model / tool turn · never cancels a QuantBT run`) · `Pause` (`pause experiment · stops dispatch of unstarted children · never freezes a running run`) · `Steer` (`steer next tests · edits the plan revision for unexecuted nodes · re-approval if scope grows`) · `Resume` (`re-attach to the task and its receipts · nothing re-submitted`) · `Branch` (`new research branch from this checkpoint · exposure carried · holdout not reset`), and under them the faint line `cancel run · NOT_AVAILABLE · Run Progress only`. Enabled: 01 Stop only; 02, 03, 06 Stop · Resume · Branch; 04, 05 all five. A disabled control carries its reason in `title` (01 `no experiment on this branch yet`; 02 `no experiment`; 03 `no experiment yet · …`; 06 `no running experiment · …` / `no open plan · …`). The other tweaks keep the v3.2 pair.

Tone of the same label still varies (joins VD-E5): `review ready` is gold on 01/02, green on 03, teal on 05/06 (VD-V40-03-4); `waiting for approval` is gold dashed on 04 but teal in the 01/02 tone table (VD-V40-04-6).

**v4.1 `recover` Activity labels.** The `recover` tweak (01–06) keeps the §19.3 labels above and adds Activity rows named after §19.5 error states; they are [ĐỀ XUẤT] AN-BE-09 UX labels, not reason codes, and the error rows are grey except 04 `quota limited` (gold, VD-V41-04-7).

| Label | Shown on (`recover` tweak) | Row detail (verbatim) |
|---|---|---|
| `provider unavailable` | 01, 05 | 01 `turn 3 · retry available` · 05 `review turn · retry available` |
| `quota limited` | 04 | `preflight · 8 of 8 · TTL 10 min` |
| `submit outcome unknown` | 04 | `request sent 14:32Z · reconciling` |
| `waiting for resource` | 04 | `5 children · approval expired` |
| `review pending` | 05 | `critic lane` |
| `capsule exported` | 06 | `cap_0002 · 2 refs redacted` (still outside §19.3, see VD-V40-06-3) |

The other §19.5 states are drawn as message chips, not Activity rows: `profile not opened` (01), `analysis timed out` and `output truncated` (02), `source changed` and `not comparable` (03), `approval expired` (04). `context stale` stays in 03 `agent`; `evidence pending` stays in 05 `agent` (chip and titles) and is not in the `recover` closed view (VD-V41-05-8). 00 `errors` lists all thirteen with `what ran · what did not run · next valid action · shown on`.

**v4.2 `fetching context` (upgrade guide V1 §1.2, §9.3).** The detail now says whether retrieval ran: 01 `agent` reads `retrieval skipped · general question · 0.0 s` (a general question needs no retrieval; the drawer audit row is titled `research.resolve_context skipped · a general question needs no retrieval`); 03, 05 and 06 `agent` read `retrieval · profile + 2 findings · 0.3 s`; 05 gains it as a new Activity row, which pushes the later rows down (VD-V42-05-9). 02 (`selected range · 0.1 s`) and 04 (`run binding · 0.1 s`) keep the v4.0 detail. `recover` rows are unchanged. The label stays a UX label [ĐỀ XUẤT] AN-BE-09, not a reason code. Activity also gains the `Receipts ›` drawer entry under the `cancel run` line (§7).

## 9. Card types (§12.2)

v5.0 note: card titles stay (label stays, authority per axis). Each card's status belongs to one §5.1 axis (§17.1): `Research brief`, `Source change`, `Chart change`, `Experiment` and the hypothesis card are **Proposal** objects (`PROPOSED` → `ACCEPTED` / `REJECTED` / `STALE` / `SUPERSEDED`; the 01 hypothesis card stops saying `DRAFT`, VD-V50-01-4); `Experiment plan` reads **Plan** (`DRAFT` / `INCOMPLETE` / `READY_TO_APPROVE`) with **Approval effective** shown apart (RV45-05); node rows read **Node**; `Experiment readout` and `Evidence finding` read **Evidence readiness** + **Review** (`ex_0001` on pending evidence shows review `WAITING_EVIDENCE`, VD-V50-05-5); `Decision proposal` is a decision of guide §17.4 whose assessment is kept apart (RV45-03, VD-V50-06-2). Task progress inside a card is the **Task** axis.

One card per state in v2.

| Card | Screen · tweak | Title / rows (≤ 4) | Buttons (teal outline · quiet) |
|---|---|---|---|
| `Research brief` | 01 both | question · data · keep unchanged · scope | `Use template` · `Edit brief` (empty); `Edit brief` · `Start blank` (template) |
| `Source change` | 02 `proposal` / `applied` | `Own window for the gate` · adds · keeps · preview · gates | `Review diff` · `Reject` / `Undo to dr_0001` |
| `Chart change` | 02 `ask-region` | `Shade gate-closed bars` · adds · source · basis · condition trace `NOT_PUBLISHED` | `Yes · switch to Build` · `No` |
| `Source change` | 03 `clean` | `vol_len · own gate window` · adds · grid · pin · preview | `Apply` · `Reject` |
| `Source change` | 03 `problems` | `Drop import math` · gate · fix | `Apply fix` · `Reject` |
| `Experiment` | 04 all | `#1 probe p17` · probe · window · pins · budget | `Review setup` · `Ask follow-up` / `Stop agent` / `Read past evidence` |
| `Evidence finding` | 05 both | `Probe sealed — units first` · run id · revision · lane · evidence | `Open replay` / `Read historical lane` · `Ask follow-up` |
| `Source change` | 06 both | `Re-declare vol_len grid` · change · grid · why · version | `Open diff` · `Activate · ADMIN only` (disabled) |

Source and plots still travel in one proposal (§12.2): on 02 the diff, Inputs and chart describe the same dr_0002.

v3.2 card rows:
- 02 `proposal` Source change gains `pane · 2 · candidate` and `source · Indicators.mean_abs_return · dr_0002`. PLAN D12 asked for a Chart change card, which `proposal` does not have (VD-V32-02-1).
- 06 Source change gains `version_note · "vol gate 24 to 16 for faster regime detection" · hypothesis required`.
- 05 adds a second message `agent · critic` with three checks; it is a message row, not a new card type.

v4.0 card kinds (upgrade guide V1 §19.1), `agent` tweak only. The v2 "≤ 4 rows" rule does not hold for them: they are long-form demo cards with up to 11 rows (word caps: VD-V40-X-1). Every card has a `level` and an `authority` row.

| Card | Screen · tweak | Title / rows | Buttons (teal outline · quiet) |
|---|---|---|---|
| `Analysis artifact` | 02 `agent` | `an_0007` `REVIEW_READY` · question · definition · coverage · episodes · selection · counterexamples · level · authority · usage | `Find counterexamples` · `Open code` |
| `Hypothesis test` | 01 `agent` | `Gate reacts late` `DRAFT` · claim · level · authority · cheapest test · cost | `Test this claim` · `Analyse with code` (both disabled `pin a source first …`) |
| `Hypothesis test` | 03 `agent` | `hy_0003` `PROPOSED` · claim · rival 1 · rival 2 · cheapest test · level · authority · cost | `Test this claim` · `Find counterexamples` |
| `Experiment plan` | 04 `agent` | `pl_0001` `APPROVED` (v4.4; `READY_TO_APPROVE` until v4.3) · question · shape · parity · baseline · candidate · review · comparability · level · authority · digest · approval | `Batch approved` (disabled, v4.4; was `Approve batch`) · `Cheapest check only` |
| `Budget summary` | 04 `agent` | `pl_0001` `DRAFT` · compute · model · queue · level · authority | — |
| `Experiment readout` | 05 `agent` | `ex_0001` `REVIEW_READY` · question · ran · supports `PENDING_RUN_EVIDENCE` · undistinguished · keep · risk · next · level · authority | `Send to full verification` (disabled) · `Save lesson` |
| `Evidence finding` | 05 `historical` / `current-source` (v2 card above); in `agent` only as text `Lesson saved as fd_0003 …` | — | — |
| `Decision proposal` | 06 `agent` | `dc_0002` `PROPOSED` · proposal · basis · invariant · relations · rejected · level · authority | `Register 1.2.0` (disabled) · `Export capsule` |

Shared vocabulary: kinds as above; statuses `DRAFT` · `PROPOSED` · `READY_TO_APPROVE` · `REVIEW_READY` (`APPROVED` is not drawn; v4.1 draws it on 04 rev 3 and v4.4 on 04 `agent` `pl_0001`); levels `E0 · read-back` (01) · `E1 · exploratory analysis` (02) · `E2 · semantics check` (03) · `E4 · mini batch` (04–06), with `E3` / `E5` only on 00 `ladder`; authority `Observed data` · `Exploratory analysis` · `Target preview` · `QuantBT probe`, with `QuantBT evidence` only on 00 (OWNER_DECISION VD-V40-X-2 asks whether the E-labels stay on screen). In Expand, each card can be followed by long text, a `<pre>` code block (02, 04) and a table (02–06).

v4.1 card kinds in `recover` (same `.acard` grammar; `level` and `authority` rows on every card):

| Card | Screen · tweak | Title / rows | Buttons (teal outline · quiet) |
|---|---|---|---|
| `Hypothesis test` | 01 `recover` | `Sideways over-trading` `DRAFT` · claim · needs · cheapest · level · authority | `Pin an alpha` · `Discuss generally` |
| `Analysis artifact` | 02 `recover` | `an_0008` `REVIEW_READY` · question · estimate · usage · coverage · code · selection · level · authority | `Rerun · same binding` · `Next page` |
| `Hypothesis test` | 03 `recover` | `hy_0003` `PROPOSED` · comparability `NOT_COMPARABLE` · differs · same · confounded by · next · level · authority | `Align and re-check` · `Ask a smaller question` |
| `Experiment plan rev n` | 04 `recover` | `pl_0002 · rev 2` `READY_TO_APPROVE` · shape · data · runtime · fee stress · stop policy · approval · level · authority; later `pl_0002 · rev 3` `APPROVED` · probe · rest · level · authority | `Approve batch` · `Cheapest check first` (v4.4; was `Cheapest check only`); `Run the rest` · `Re-approve` |
| `Budget summary` | 04 `recover` | no title, no status · level · reserved · estimate · authority | — |
| `Evidence finding` | 05 `recover` | `fd_0004` `REVIEW_READY` · finding · relation · diagnosis · windows · failed · level · authority | `Retry review` · `Open in Evidence Hub` |
| `Decision proposal` | 06 `recover` | `dc_0003` `PROPOSED` · proposal · supersedes · protect · basis · grant · level · authority | `Accept decision` · `Export capsule` |

Shared vocabulary in v4.1: status `APPROVED` is now drawn (04 rev 3); level `E3 · QuantBT probe` appears on 04 `recover` (v4.4: replaced by `E4 · mini batch`, so `E3` is again only on 00 `ladder`); authority `QuantBT evidence` appears on 05 and 06 `recover` (it was only on 00). A plan edit after approval is a new revision (`rev 2` → `rev 3`), never an edit in place.

v4.2 card rows (same grammar, no new card kind):
- 06 `agent` `Decision proposal` `dc_0002`: rows end `level` · `escalation` `E5 · research protocol · not requested` (title `full verification only when the decision needs it · never by default`) · `authority`, so `E5` now appears on a workspace screen (upgrade guide V1 §4.1).
- 04 `recover` `pl_0002 · rev 3` `APPROVED`: probe · rest · `comparability` `INSUFFICIENT_BINDING · runtime unresolved` (faint, title `binding check ran · runtime not admitted yet · resolves when the resource is granted`) · level · authority; read as the binding of the five children still to dispatch (VD-V42-04-6).
- 05 `recover` `Evidence finding` `fd_0004`: finding · relation · diagnosis · windows · `pair` `A w2 × B w2 · CONFOUNDED` (title `two variables moved · B changes the filter and vol_len 24 → 48 · same snapshot ds_2024q4 · metric difference does not isolate the filter`) · failed · level · authority. `diagnosis` keeps `comparability OK`, which is about A w1 against the baseline (VD-V42-05-3).
- 02 `agent` `an_0007`: rows unchanged; the Expand copy of the message adds the context pack, event study and plot (`screens/02_write_indicator.md`).

Comparability codes (upgrade guide V1 §7.3) are now all drawn: `NOT_COMPARABLE` (03 `recover`), `COMPARABLE_FOR_QUESTION` (04 `agent`), `INSUFFICIENT_BINDING` (04 `recover`), `CONFOUNDED` (05 `recover`).

## 10. Ask / Build mode rule (§12.1)

- **Ask** reads, explains and proposes; it never edits source and never creates a run. Ask screens: 01, 02 `ask-region`, 05. On 02 `ask-region` the Chart change is offered only through `Yes · switch to Build` (title `Ask never edits — the shading is drawn only in Build`, VD-A2).
- **Build** may create candidates, compute previews and edit the draft within the brief. Every change has Apply / Reject. Build screens: 02 `proposal` / `applied`, 03, 04, 06. The composer line on every screen: `Build does not run QuantBT by itself`.
- **Verify with QuantBT** is a separate action with its own configuration and budget (§12.1, §16.3). It is only the 04 CTA.
- Context chips: v2 keeps only the `@selected-range #456 → #551` chip on 02 `ask-region` (frozen when sent). The other context-chip rows were cut.
- **v3.1 composer chips:** 01–06 show six chips above the textarea, `@chart @source @indicator @selected-range @run @fold`. Applicable = teal, `title` = the exact context it adds (e.g. `@source → dr_0002 · 1.1.0 · sha256:7c41e9a0…`); not applicable = grey, `title` = typed reason (`@selected-range · no selection`, `@run · NOT_PUBLISHED · no run bound`, `@fold · fixed window · no folds`; 01/02 `@fold` `no run bound · no folds`, VD-V31-02-4). 02 `ask-region` `@selected-range #456 → #551` teal; `@run` teal on 04 `running`, 05 and 06. Hover shows the content in `title`. **v3.2:** clicking a teal chip toggles a popover above the composer (`chipOpen`): the chip as title, 2–3 mono rows naming exactly what enters context (e.g. `@source`: draft · version · digest · `whole file · N lines`, N counted from the source), footer `pinned only when you send · hover never rewrites chat`. Grey chips open nothing; the picker and a popover close each other. Viewports and line counts are computed per screen, not copied from the brief (VD-V32-02-3, 03-5, 04-1, 05-1; 06 not measured, VD-V32-06-3).

## 11. Human gates

v5.0 note: the gates below hold as hi-fi history; the current rule is per effect class (§18.1): Apply never registers, Register DRAFT needs gates and permission but no evidence (RV45-04; on 03 and 06), approval is one per plan digest on 04 and is not an admitted run (RV45-05), and no agent tool activates, publishes or writes to a broker. Item 1 changes in P2: `Activate · ADMIN only` leaves the 06 agent card (VD-V50-06-8).

1. **No Activate / Publish for the agent.** The only Activate control is in the 06 agent card: `Activate · ADMIN only`, disabled, quiet. Publish does not appear on any screen.
2. **Run is a user approval.** Only 04's `Approve & run` approves a run; 03's `Run with QuantBT` only opens 04 after 7/7 gates; nothing else starts a run. Experiment #2 (search) needs its own approval and is docs only in v2. v4.2: in 04 `agent` / `recover` the header CTA is `Batch approved` (disabled) / `Re-approve batch` (no click handler); the batch approval is the plan card `Approve batch` / `Run the rest`, one per batch (§3). v4.4: in `agent` that approval is drawn as given at 14:26Z (card `Batch approved` disabled), so only 04 `recover` rev 2 still shows `Approve batch`.
3. **Quota is respected.** 04 `quota` disables the CTA (`preflight quota 8/actor · TTL 10 min`); the agent says it will not retry on its own and reading history uses no quota.
4. **Stopping the agent ≠ cancelling a run.** 04 `running`: card quiet `Stop agent` (title: stops the agent reply — does not cancel the run) and Results row `cancel run · NOT_AVAILABLE · Stop agent does not cancel the run`. Composer `Stop` titles say the same on 01, 02, 04, 05; 03 and 06 have no title (VD-E6, open). v3.2: the Activity `Stop agent` on 04 `running` says it in its title (`… run_p17_probe_7f2a keeps running · cancel run only from Run Progress`), and 06 `Resume` re-attaches without re-submitting.
5. **Apply never registers.** Apply writes workspace drafts (`dr_000N`), never `av_…` versions. Only parse → 7/7 gates → register creates `av_sma_regime_example_1_1_0` (`DRAFT`). A registered version is immutable, so the next idea is a child draft (06).
6. **Undo restores the workspace only** (02 `Undo to dr_0001`); runs and receipts are never deleted.

## 12. Flows ↔ screens ↔ journey cards (v3)

superseded by §16 and the screen specs (v5.0): the flow specs were merged into `docs/screens/NN_*.md` and removed; card, target_key and route columns stay current (`04_PORTAL_WIRING.md` §2, §8); the `flow spec` column is history at `839d7da`.

One html = one flow = one spec (PLAN-v3). Card ids, target_keys and routes are PROPOSED (journey descriptor revision 6, `04_PORTAL_WIRING.md` §2); none exists in the real portal yet. All cards are `target_kind RESEARCH_SCREEN`, `availability AVAILABLE`, phase `ai_native_loop` (ordinal 3).

| flow | html | screen spec | flow spec | card_id | target_key | route (proposed) | requires |
|---|---|---|---|---|---|---|---|
| F00 (mother) | `AI Native 00 Loop Map.dc.html` | `screens/00_loop_map.md` | `flows/F00_loop_map.md` (removed v5.0) | `ai-native-loop` | `ai_native_loop` | `/research/quantbt/ai-native` | — |
| F01 | `AI Native 01 Start Research.dc.html` | `screens/01_start_research.md` | `flows/F01_start_research.md` (removed v5.0) | `ai-native-start` | `ai_native_start` | `/research/quantbt/ai-native/start` | — |
| F02 | `AI Native 02 Write Indicator.dc.html` | `screens/02_write_indicator.md` | `flows/F02_write_indicator.md` (removed v5.0) | `ai-native-write` | `ai_native_write` | `/research/quantbt/ai-native/write` | — |
| F03 | `AI Native 03 Refine Candidate.dc.html` | `screens/03_refine_candidate.md` | `flows/F03_refine_candidate.md` (removed v5.0) | `ai-native-refine` | `ai_native_refine` | `/research/quantbt/ai-native/refine` | — |
| F04 | `AI Native 04 Verify with QuantBT.dc.html` | `screens/04_verify_with_quantbt.md` | `flows/F04_verify_with_quantbt.md` (removed v5.0) | `ai-native-verify` | `ai_native_verify` | `/research/quantbt/ai-native/verify` | alpha |
| F05 | `AI Native 05 Read Results.dc.html` | `screens/05_read_results.md` | `flows/F05_read_results.md` (removed v5.0) | `ai-native-read` | `ai_native_read` | `/research/quantbt/ai-native/read` (picker `/research/quantbt/runs?to=ai_native_read`) | alpha, run |
| F06 | `AI Native 06 Next Version.dc.html` | `screens/06_next_version.md` | `flows/F06_next_version.md` (removed v5.0) | `ai-native-next` | `ai_native_next` | `/research/quantbt/ai-native/next` (picker `/research/quantbt/runs?to=ai_native_next`) | alpha, run |

Hand-offs to existing cards (D2): F02 → `alpha_import` contract table · F03 → `alpha_import` 7 gates · F04 → `new_run` + `run_progress` · F05 → `evidence_hub` · F06 → `attempt_lineage` + `alpha_version_legacy`. E3 cross-check (2026-10-08): every flow spec §1 Meta route, target_key and card_id equals this table, `04_PORTAL_WIRING.md` §2 and the `data-card` / `data-target-key` / `data-card-route` attributes in `index.html`.

v4.0: flows F00–F06 are unchanged. The `agent` tweak is a state inside each screen (00: the `ladder` view), reached from the `demo:` switcher; it adds no card, route or hand-off. Cross-screen entry actions of guide V1 §16.2 are proposals in `04_PORTAL_WIRING.md` §6 item (6).

v4.1: flows F00–F06 are unchanged. The `recover` tweak (01–06) and the 00 `errors` view are states inside the existing screens; they add no card, route, `target_key` or hand-off.

v4.2: flows F00–F06 are unchanged. The Details drawer is an overlay inside the `agent` / `recover` tweaks of 01–06, not a new state, screen or route; 00 changes three `ladder` feature-map notes only.

## 13. Guide coverage matrix (v3.1, re-statused v3.2 + v3.3)

v5.0: history; §20 is the current coverage view (guide v1.1 §25.4 ladder).

Package E4, 2026-10-08. One row per guide requirement of §2.1, §2.5, §2.7 and §§11–18. Every "where" cell was checked by grepping the seven html files and the screen specs (read-only, no browser); screen numbers are the html files, tweak names are the `demo:` values, tabs are agent tabs (`Conversation · Changes · Activity · Context`) or dock tabs. Status: `DRAWN` (on screen as the guide asks) · `DRAWN_PARTIAL` (on screen, a named part missing) · `DOCS_ONLY` (only in these docs) · `NOT_DRAWN (reason)`.

Package E5 (2026-10-08) re-statused the rows touched by v3.2 and v3.3 and added four rows (§11.1 Indicators library, §11.2 workspace switching, §13.3 helper doc, §14.1 sketch tools). Every change was checked by grep on the html files and against the package reports in the scratchpad (`work/v32/REPORTS.md`, `work/v33/REPORTS.md`).

| guide § | requirement (short) | where in the pack (screen · tweak · tab / flow spec §) | status |
|---|---|---|---|
| §2.1 | Chart: candles, overlays, panes, target marks, clock | 01–06 chart (price · pane 2 · pane 3); 01 `empty` clock `1h · 4h · 1d`; 05 `historical` declared window band; v3.3 chart shell 01–06 (§4.1): toolbar Symbol popover (`BTCUSDT · receipted`, the others typed), TF strip `1h 4h 1d` + TF menu (other clocks `not published for imported alphas`), legend with the hovered bar's OHLC, range bar (`3M`…`All` `outside fixture`); 01 `empty` toolbar only (`choose data`, TF `pick a dataset first`) | DRAWN |
| §2.1 | Indicator Lab: write/try helpers and see them drawn | dock `Alpha Editor — Python` + dock tab `Plots` (01–05), layer group `Study` (01–06); Tools `Library` (v3.2) and Library dialog `Helpers` + `Details` (v3.3); legend study rows (v3.3) | DRAWN_PARTIAL (no separate window; helper on/off not interactive) |
| §2.1 | Strategy Lab: entry/exit logic, target ghosts, sliders in `parameter_space` | `Target preview` pane 3 (01–06); dock `Inputs · from parameter_space` (01, 02); 03 `clean` Inputs drag row; Layers Market symbol / clock chips (v3.2); no slider | DRAWN_PARTIAL |
| §2.1 | Hypothesis Board: hypothesis cards with draft / tried / rejected / open | nearest: 06 `lineage` line `run_p17_probe_7f2a sealed · untried 4h · 1d` | NOT_DRAWN (no hypothesis-card step in the six-step story; AN-BE-10) |
| §2.1 | Evidence Reader: fold bands, selected θ*, what-if grid, drawdown episodes | 05 dock `QuantBT Results` + `Evidence finding` card; CTA `Open in Evidence Hub`; the four evidence views are not drawn (no published evidence in the story) | DRAWN_PARTIAL |
| §2.1 | Run Inspector: progress, queue, preview quota, run from recipe | 04 stage chips, `running` (`run_p17_probe_7f2a`), `quota` (`8 of 8 manifests`), Console `preflight pf_a1b2c3 · 3 of 8 active`; no queue list | DRAWN_PARTIAL |
| §2.1 | Lineage Map: attempt/version tree, `semantic_diff`, untried branches | 06 `lineage` (nodes + `untried 4h · 1d`) and `diff` | DRAWN |
| §2.1 | Agent Panel: conversation plus public steps (what was read, written, checked) | 01–06 agent panel; tab `Activity` (v3.1) names the read/diff/preview/gate/run per row; v3.2: `Stop agent` / `Resume`, Context `provider` + `policy`, chip popovers, 05 `agent · critic` | DRAWN |
| §2.5 | 1 Idea (user + Hypothesis agent) | 01 `Research brief` card, both tweaks | DRAWN |
| §2.5 | 2 Sketch on chart + Indicator Lab (preview) | 02 `proposal` / `applied` study + target preview | DRAWN |
| §2.5 | 3 Write `alpha.py`, self-lint with parse + gates | 02 `Source change` (dr_0002); 03 `Check candidate` parse + 7 gates, `problems` gate 2 FAIL | DRAWN |
| §2.5 | 4 Cheap test: register DRAFT, fixed probe p17, 1 trial | 04 `Experiment` `#1 probe p17` (`budget · 1 trial · CPU 120 s`), stage chips incl. register | DRAWN |
| §2.5 | 5 Search recipe (Three Window / Walk-forward, 2–400 trials) | Experiment #2 is docs only (`00_README.md` §4, VD-C-4) | DOCS_ONLY |
| §2.5 | 6 Read evidence (Evidence analyst) | 05 both lanes, role `evidence analyst` | DRAWN |
| §2.5 | 7 Critic hunts lookahead / overfit / over-claims | 05 both lanes (v3.2): message `agent · critic` with `lookahead · close[:-1] only · ok`, `overfit · 1 trial · no search · not applicable`, `over-claim · finding has no numbers · ok`; Changes `Critic checklist` `3 of 3` `applied`; Activity `critic checklist · 3 checks` | DRAWN |
| §2.5 | 8 New version: edit ⇒ new semver ⇒ back to step 3 | 06 child `dr_0004`, CTA `Register 1.2.0` | DRAWN |
| §2.5 | 9 Promote: ADMIN activates, RC publish by a human | 06 card `Activate · ADMIN only` (disabled); Publish absent (§11) | DRAWN_PARTIAL |
| §2.7 | Research journal per alpha | nearest: 06 Activity `fetching context · lineage · run_p17_probe_7f2a · untried 4h · 1d` | DOCS_ONLY (AN-BE-10) |
| §2.7 | Experiment budget shown up front (8 manifests, trial range, 6 400 ceiling) | 04 card `budget · 1 trial · CPU 120 s`; Console `3 of 8 active`; `quota` Activity `quota limited · 8 of 8 manifests · no automatic retry`; fold ceiling not shown | DRAWN_PARTIAL |
| §2.7 | Cross-check other symbols / timeframes (`Compare mode=markets`) | 01 `empty` ETHUSDT / SOLUSDT disabled `built-in only`; v3.2 Market chips and v3.3 Symbol popover 01–06 show the same typed rows; 05 `Open in Compare` disabled `one run bound · Compare needs two` | NOT_DRAWN (needs a second run) |
| §2.7 | Parameter robustness (S07 what-if 9×9) | none | NOT_DRAWN (needs a search run; Experiment #2 is docs only) |
| §2.7 | Annotated alpha templates | 01 `empty` `Start from template · SMA regime` (dock), `Use template` (card) | DRAWN |
| §2.7 | Hypothesis named in `version_note` | 06 both (v3.2): Source change card `version_note · "vol gate 24 to 16 for faster regime detection" · hypothesis required`, Context row `version_note`; 00 `capability` `route intent → version_note · proposed` | DRAWN |
| §11.1 | Journey: write → Add to chart → observe bars → edit → verify → read beside code and chart | step strip `01 Start … 06 Next` on 01–06; 00 `states` | DRAWN |
| §11.1 | Chart + indicator panes | 01–06, three panes; v3.3 legend per pane (price, pane 2, pane 3), TF strip, range bar, drawing rail (§4.1) | DRAWN |
| §11.1 | Indicators library: helpers listed from the alpha source by AST, shown per helper on the chart (guide §2.3) | v3.3 Library dialog 01–06 (toolbar `Indicators`, Tools `Browse library`): `Helpers` `SMA` · `Mean abs return` with `Details`, note `helpers are found by parsing the alpha source · plot binding is workspace metadata`; `Library` `portal library · NOT_AVAILABLE · helpers come from the alpha source`; 01 `empty` `no source · no helpers`; 03 `problems` tag `binding lost`; Tools `Library` rows (v3.2) | DRAWN_PARTIAL (static; legend `hide` has no handler; an approved library waits on AN-BE-04) |
| §11.1 | Pine Editor → `Alpha Editor — Python` | 01–05 dock title | DRAWN |
| §11.1 | Inputs / Style → Inputs from `parameter_space`, Plots for display | Inputs 01–03; Plots 01–05 (v3.1); no Style control | DRAWN_PARTIAL |
| §11.1 | Strategy Tester → `QuantBT Results` | 04, 05 dock tab `QuantBT Results` | DRAWN |
| §11.1 | AI assistant acts on the chart, source and run in view | composer chips + tab `Context` 01–06 (v3.1) | DRAWN |
| §11.1 | Click a line → helper in source; click a finding → its fold | nearest: v3.3 legend `info` icon (title `helper doc · Indicators.sma`, no handler) and Library `Details`; 05 `fold · fixed window · no folds` | NOT_DRAWN (static hi-fi, no click from a line into the source; AN-BE-07) |
| §11.2 | Layout Tools/Layers · Chart · Editor/Results dock · Agent | 01–06: layers 232 · chart over dock · agent 380 (§7) | DRAWN |
| §11.2 | Header answers source, data, inputs, preview or run | identity line, header row 2 (§6) | DRAWN |
| §11.2 | Workspace / alpha binding is switchable; alpha switching = another workspace | v3.2 workspace picker 01–06 (§4.1): header row 2 identity head, Layers / Tools `Switch`, v3.3 toolbar `Alphas`, 01 `empty` `Open existing alpha`; rows current · registered version (01–05 `1.0.0 · example`, 06 `1.1.0 · DRAFT`) · built-in disabled; footer `switching opens another workspace · drafts, preview and conversation stay with their alpha` + `Open Alpha Import` | DRAWN (OWNER_DECISION VD-V32-X-1) |
| §12.1 | Two modes Ask / Build; Verify is a separate action | composer `Ask \| Build` 01–06; only the 04 CTA approves a run (§10, §11) | DRAWN |
| §12.1 | Six chips `@chart @selected-range @source @indicator @run @fold` | composer chip row 01–06 (v3.1); 02 `ask-region` `@selected-range #456 → #551` teal; 04 `running`, 05, 06 `@run` teal | DRAWN |
| §12.1 | A chip opens to show exactly what enters context | v3.2 chip popover 01–06 on click of a teal chip: 2–3 mono rows + footer `pinned only when you send · hover never rewrites chat`; grey chips keep the typed reason in `title` and open nothing | DRAWN |
| §12.1 | Pan/zoom never moves the range of a sent question | 02 `ask-region` sent message keeps `@selected-range #456 → #551` | DRAWN_PARTIAL (static; no pan demo) |
| §12.2 | Research brief: question, source/data, keep unchanged, scope; edit, pin | 01 both: rows question · data · keep unchanged · scope; `Edit brief`; CTA `Pin to session`; ledger row `changes · 1 not pinned` / `1 pinned` (v3.5, was the Changes tab) | DRAWN |
| §12.2 | Source change: logic, diff, base revision, inputs/plots impact; open diff, Apply/Reject, checkpoint | 02 `proposal` / `applied` (`Review diff` · `Reject` / `Undo to dr_0001`), 03 both, 06 (`Open diff`); ledger row `… · checkpoint · … · undo available` in Conversation (v3.5, was the Changes tab) | DRAWN |
| §12.2 | Chart change: layers added/changed/removed, source, pane; preview, baseline/candidate toggle | 02 `ask-region`: adds · source · basis · condition trace; `Yes · switch to Build` · `No`; v3.2 pane rows on the 02 `proposal` card `pane · 2 · candidate`, `source · Indicators.mean_abs_return · dr_0002` (VD-V32-02-1); toggle as 03 layer rows | DRAWN (buttons static, VD-F02-2) |
| §12.2 | Experiment: version, recipe, window, pins/sweep, budget, reason; review, approve, open S02/S03 | 04 all: probe · window · pins · budget; `Review setup` (S02); CTA `Approve & run`; reason in the agent question | DRAWN |
| §12.2 | Evidence finding: remark + run/lane/revision/fold; open data; follow-up | 05 both: run id · revision · lane · evidence; `Open replay` / `Read historical lane` · `Ask follow-up`; fold typed in Results | DRAWN |
| §12.3 | Chart → Agent: select a range, ask about it | 02 `ask-region` | DRAWN |
| §12.3 | Editor → Chart: "Plot this", legend back to source | 02 dock toolbar `Update chart` (enabled in `proposal`, no handler VD-V31-02-5); Plots binding rows 02–05; 01 `template` Plots `none bound · Add to chart from a helper` | DRAWN_PARTIAL (no call-site action, legend not linked) |
| §12.3 | Chart → Inputs: dragged threshold = candidate on the grid, `gate: old → new` | 03 `clean` tab Inputs `gate · 0.006 → 0.008 · candidate · from chart drag · grid step 0.002 · not applied` | DRAWN_PARTIAL (row only; the drag is not interactive) |
| §12.3 | Evidence → Editor: small edit from a finding, origin recorded, registered version untouched | 05 finding → 06 `Source change · Re-declare vol_len grid` on `dr_0004`; `1.1.0 read-only · edits go to dr_0004`; Activity `lineage · run_p17_probe_7f2a` | DRAWN |
| §12.3 | Undo in the workspace; runs and receipts stay; old preview marked stale | 02 `applied` `Undo to dr_0001`; ledger row in Conversation 01–06 (v3.5, was the Changes last line); 03 `problems` `stale · from dr_0002` | DRAWN |
| §12.4 | Activity = checkable work, no model thoughts | tab `Activity` 01–06, each detail names a read, diff, preview call, gate or run id | DRAWN |
| §12.4 | Nine UX states | tab `Activity`: union over 01–06 covers all nine (§8) | DRAWN |
| §12.4 | Stop agent ≠ cancel run | 04 `running`: Results `cancel run · NOT_AVAILABLE`, Activity `running QuantBT · run_p17_probe_7f2a · Stop agent does not cancel the run`; v3.2 Activity `Stop agent` title `stops the agent · run_p17_probe_7f2a keeps running · cancel run only from Run Progress` | DRAWN |
| §12.4 | Reopen reconnects the task, never re-submits | 06 Activity first row `connection interrupted` · `provider unreachable 15:10Z · task reconnected · nothing re-submitted` (v3.2 detail); `Resume` `re-attach · nothing re-submitted` | DRAWN |
| §12.5 | Claude / GPT / DeepSeek via server adapter, key on server, swap keeps research | tab `Context` 01–06 (v3.2): `provider` `claude · server-side adapter · key never in prompt`, `policy` `private source stays on admitted providers · swap keeps the research`; 06 `Switch provider` disabled `admitted providers only · policy decided by admin` | DRAWN (choice is disabled by policy) |
| §13.1 | Toolbar Check · Add/Update chart · Review changes · Run with QuantBT | dock toolbar 01–05 (v3.1), enabled only where the action exists; 06 has no editor dock | DRAWN |
| §13.1 | Tabs Source · Inputs · Plots · Problems · Console | 03 all five; 01, 02 `Source · Inputs · Plots · Console`; 04, 05 `QuantBT Results · Source · Plots · Console` | DRAWN |
| §13.1 | Problems from analyzer/gates; Console = published log, no fake IO | 03 `problems` tab Problems (gate 2, line 3); Console first line `published log only · source has no IO` 01–05 | DRAWN |
| §13.1 | Inputs: preview value · pins/sweep · QuantBT-selected | 01 `template` columns `example pin` · `QuantBT selected NOT_PUBLISHED`; 03 drag candidate + `selected by QuantBT NOT_PUBLISHED` | DRAWN_PARTIAL (no sweep column) |
| §13.1 | `draft_revision` per workspace; new semver on register | `dr_0001…dr_0004` vs `av_sma_regime_example_1_1_0`; 03 `problems` version-reuse WARNING; 06 `Register 1.2.0` | DRAWN |
| §13.1 | Registered version read-only; edits start a child draft | 06 `1.1.0 read-only · edits go to dr_0004`; 04, 05 Source `read-only excerpt` | DRAWN |
| §13.1 | Indicator-only sandbox as a new artifact type | none | NOT_DRAWN (first path uses the alpha's helpers, guide §13.1) |
| §13.2 | No `plot()` in the alpha; binding is workspace metadata | Plots header `binding is workspace metadata · source file unchanged` 01–05 | DRAWN |
| §13.3 | Binding = callable(args) · pane · unit | Plots 02–05: `Indicators.sma(close[:-1], fast) · price`, `Indicators.mean_abs_return(close[:-1], vol_len) · pane 2`, `signal_notional` entrypoint output pane 3 | DRAWN |
| §13.3 | Binding to a lost helper/call site is flagged, not guessed | 03 `problems` (v3.2): Plots `vol_gate` `… helper renamed in dr_0003 · rebind, not guessed` + chip `BINDING_LOST`; Layers `source · stale · binding lost` (dotted); Console `plot binding · 1 lost · not guessed`; v3.3 pane 2 legend `binding lost · not guessed`, Library tag `binding lost` | DRAWN |
| §13.3 | Binding readable per helper: callable + arguments, inputs, pane, source revision (helper doc) | v3.3 Library `Details` on 01 `template` and 02–06: `computes · …`, inputs `… from parameter_space`, pane (`overlay · price scale` / `pane 2 …`), source `dr_000N · x.y.z`, `Back`; 03 `problems` `pane 2 · binding lost · not guessed` | DRAWN |
| §13.4 | Four levels: helper series · source evaluation · trace · QuantBT events | Study layers; Target preview; inspector `trace NOT_PUBLISHED` (02 `ask-region` `condition trace NOT_PUBLISHED`); 05 `execution · replay · when published` | DRAWN_PARTIAL (levels 3–4 typed absence only) |
| §13.5 | Pine reference tab | none (no `Pine` string in any html, re-checked after v3.3) | NOT_DRAWN (outside the six-step story) |
| §13.5 | Name it `Alpha Editor — Python` | 01–05 | DRAWN |
| §14.1 | Five layer groups Market · Study · Sketch · Target preview · QuantBT | layers panel 01–06 (the v3.2 `Alpha` group is the workspace binding, not a chart layer) | DRAWN |
| §14.1 | Layer tree: author, binding, version shown, update state | v3.2 01–06: every row meta starts with its author (`dataset`, `source`, `user`, `alpha`, `run`), row `title` = `author · binding · version · update state`; 03 `baseline` / `candidate` / `stale`; 04, 05 group chips `1.1.0`, `proposed`, `NO RUN` / `running`; 06 `target · 1.1.0 · dr_0004` | DRAWN |
| §14.1 | Baseline and candidate together; drawing ≠ target ≠ fill styles | 03 `clean` baseline dotted + candidate dashed; target always dashed; 05 note `target preview is never a fill` | DRAWN |
| §14.1 | Sketch layer: regions, trendlines, labels by user or agent; edit, undo; never mixed with engine data | v3.3 drawing rail on 01 `template` and 02–06 (§4.1): Cross · Trend line · Fib retracement · Rectangle · Long position (disabled `target preview is not an order`) · Brush · Text · Measure · zoom · magnet · stay · lock · hide · Remove all; 02 `ask-region` Rectangle on, Undo `selected range sketch`; Tools `sketch tools · drawing rail`; Layers Sketch group author `user` | DRAWN (tools static, no sketch model) |
| §14.2 | Bars/viewport contract; catalog and 192-point series are not candles | on screen only `FIXTURE BARS · synthetic`, 05 `series ≤ 192 · sampled` and the v3.3 range bar `outside fixture · 600 bars` | DOCS_ONLY (AN-BE-06) |
| §14.3 | Known-at vs decision vs execution time; UTC; no snapping | on screen only 01 `resampled UTC from 1m`, 04, 05 `fill timing · SAME_CLOSE · inferred` and the v3.3 range bar `UTC` (`timezone fixed to UTC · research convention`) | DOCS_ONLY (AN-BE-06, AN-BE-08) |
| §14.4 | Inspector: time/bar, OHLCV, indicators, target, trace, execution | 01–06 rows `bar · ohlc · volume · fast · slow · target · trace · execution` (v3.1; `volume` v3.2: `v <n> · fixture` / `hover a bar`); typed `hover a bar`, `not computed`, `NOT_PUBLISHED`, 05 `replay · when published`; v3.3 legend repeats the bar's OHLC | DRAWN |
| §14.5 | Preview ≠ probe; no "parity passed" | `Preview — not a QuantBT result` 00–06; 04 probe p17; 05 `notional unit · not measured · inferred` | DRAWN |
| §15.3 | `chart.context`, `chart.inspect` | UI ends: composer chips, inspector | DOCS_ONLY (AN-BE-06, AN-BE-07) |
| §15.3 | `source.read`, `source.propose_patch` | UI ends: Source change card, ledger row in Conversation (v3.5, was the Changes tab) | DOCS_ONLY (AN-BE-09) |
| §15.3 | `study.preview` | UI ends: Study / Target preview layers, Console preview row | DOCS_ONLY (AN-BE-01, AN-BE-07) |
| §15.3 | `chart.annotate` | UI end: 02 `ask-region` Chart change (Sketch) | DOCS_ONLY (AN-BE-07) |
| §15.3 | `research.prepare`, `research.submit` | UI ends: 04 Experiment card, receipt `pf_a1b2c3`, run id | DOCS_ONLY (AN-BE-02, AN-BE-09) |
| §15.3 | `evidence.read`, `evidence.compare` | UI ends: 05 Evidence finding, `Open in Compare` (disabled) | DOCS_ONLY (AN-BE-10) |
| §16.2 | Binding travels with every screen | identity line 01–06 (§6) + tab `Context` rows `brief · source · data · inputs · run` (05 + `lane`) | DRAWN |
| §16.2 | Run source vs working draft kept apart; lanes never joined | 06 `1.1.0 read-only · edits go to dr_0004`; 05 `current-source` `hidden · 409` | DRAWN |
| §16.3 | Run flow candidate → parse → gates → register → options → review → preflight → run → evidence → finding → next candidate | 03 → 04 (Activity `version-options · setup-options`, stage chips, `pf_a1b2c3`) → 05 → 06 | DRAWN_PARTIAL (search and freeze not drawn; replay is a link) |
| §17.1 | Eight states of one workspace | §2 of this file | DRAWN |
| §17.2 | Layer legend / inspector content | layers + inspector 01–06; v3.3 legend overlay on each pane | DRAWN |
| §17.2 | Changes/Activity: diff with chart change, Stop/Resume, receipt after apply, permission/quota/provider errors, source edited while pending | agent tabs 01–06; 02 `applied` `Apply change · approved · checkpoint dr_0002`; 04 `quota`; 03 `problems` Changes `source edited while proposal pending · re-check required`; v3.2 Activity `Stop agent` / `Resume` 01–06 (04 `running` Stop enabled, 06 Resume enabled), 06 provider error `provider unreachable 15:10Z · task reconnected · nothing re-submitted`; v3.5: `source edited while proposal pending · re-check required` sits under the ledger row in Conversation | DRAWN |
| §17.2 | QuantBT Results: run + lane + fold selector, selected-params label, sampled/coverage, Open in Evidence Hub / Compare | 05: lane via `Read historical lane` + tweak, `fold · fixed window · no folds`, `series ≤ 192 · sampled`, CTA `Open in Evidence Hub`, `Open in Compare` disabled | DRAWN_PARTIAL (one run bound; probe pins every parameter, so no selected-params label) |
| §17.2 | Capability: Engine has · Alpha declares · Portal admits | 00 `capability`; route chip 01–06 | DRAWN |
| §17.3 | Chart first, tokens, accent for selection/candidate, label + stroke not colour alone | 01–06 (§6 rules) | DRAWN |
| §17.3 | Resizable panels, focus mode | `Focus` quiet button 01–06 (title only, static); no drag handles | DRAWN_PARTIAL |
| §17.3 | Hover never rewrites chat; context pinned only on choice; Results keeps draft; editor keeps viewport | hover updates the inspector only; chips change only by selection (02 `ask-region`); 04, 05 dock tabs keep the chart | DRAWN_PARTIAL (behaviour shown statically) |
| §18 | H1 same bar, inputs, source → same target | identity-line pins + inspector target of the hovered bar 02–06 | DRAWN_PARTIAL (parity is a backend test) |
| §18 | H2 pan never changes results of overlapping bars | none | NOT_DRAWN (backend parity, AN-BE-01 / AN-BE-06; the fixture is computed once) |
| §18 | H3 edited source marks the old preview | 03 `problems` | DRAWN |
| §18 | H4 Apply never overwrites a registered version | 02 Apply → `dr_0002`; 06 `1.1.0 read-only` | DRAWN |
| §18 | H5 a marker never turns a target into a fill | 05 note; dashed target 01–06; inspector `execution` typed | DRAWN |
| §18 | H6 runs go through the existing gate | 03 `Run with QuantBT` opens 04; 04 `Approve & run` | DRAWN |
| §18 | H7 evidence never mixes lane or revision | 05 `current-source` | DRAWN |
| §18 | H8 reconnect never creates a duplicate run | 06 Activity first row | DRAWN |
| §18 | H9 permission and quota have UI states | 04 `quota`; 06 `Activate · ADMIN only` disabled | DRAWN |

Counts (python over the last cell of every row, after E5): **101 rows · 66 DRAWN · 18 DRAWN_PARTIAL · 10 DOCS_ONLY · 7 NOT_DRAWN**. Before E5 (v3.1): 97 rows · 54 · 24 · 11 · 8. The same counts are in `00_README.md` §0. §15.3 AN-BE mapping is E4's reading of guide §18; codex owns the numbering.

### 13.1 Note on the left panel and the chart shell

The v3.2 left panel (Layers: market chips, author meta, Alpha group; Tools: Library, Sketch, Alpha) follows guide §2.1, §11.1 and §14.1; no Quantview document exists in the repo (searched 2026-10-08). For v3.3 the chart shell (§4.1) took Vuong's own QuantView project (`~/quantview`, outside the repo) as its layout reference only: tokens stay Fund Paper and no third-party chart UI code is used.


## 14. Upgrade guide V1 coverage matrix (v4.0)

v5.0: history; §20 is the current coverage view (guide v1.1 §25.4 ladder). DRAWN here means "drawn in the v4.5 html", which §20 reads as MOCKED only where the drawing matches guide v1.1.

Package E6, 2026-10-12. One row per requirement of the **upgrade guide V1** (`AI_NATIVE_LOOP_AGENT_EXPERIMENT_BACKEND_UPGRADE_V1_VI.md`, V1.0, 2026-10-12, sha256 `8a43835088762e85…`) that the v4.0 hi-fi draws or decides not to draw: §1, §2 (F01–F14), §3–§9, §11.3, §14.5, §16.2, §17, §19, §20, Appendix B and §22. Every `where` cell that names on-screen text was checked by a python grep over the seven html files (raw source and tag-stripped text, read-only, no browser; script `scratchpad/ainl/work/v40/E/matrix.py`, which fails on any missing token). Screen numbers are the html files, tweak names the `demo:` values, tabs the agent tabs (`Conversation · Activity · Context`) or the `Expand` overlay and the composer `+` Actions popover. Status: `DRAWN` (on screen as the guide asks) · `DRAWN_PARTIAL` (on screen, a named part missing) · `DOCS_ONLY` (only in these docs) · `NOT_DRAWN (reason)`.

v4.1 (package E, 2026-10-13): the matrix is re-graded in place. A row whose `where` cell gained `recover` / `errors` evidence ends with ` (v4.1)` and carries its new status; seven rows are new (§5.4 rerun revision, §8.1 delegated off, §9.1 superseded decision, §12.2 provider error at review, §13.2 reconcile, §13.4 reload from receipts, §18.4 · App B redaction). Every quoted string was grepped in the html (see `03_BACKEND_DEPENDENCIES.md` §4.7 notes).

v4.2 (package E, 2026-10-13): re-graded in place again. A row whose `where` cell gained v4.2 evidence ends with ` (v4.2)`; seven rows are new (§6.1 context pack, §6.1 input semantics, §6.5 event study, §6.5 forward returns, §6.5 not a strategy backtest, §6.5 OHLC intrabar order, §9.3 retrieval). Every quoted string was grepped in the html (html-unescaped, read-only); values computed by `renderVals()` were read from the rendered values, not from the source.

The F-codes are the guide V1 §2 names (package D VISUAL_DECISION 2, VD-V40-00-2); 00 `ladder` shows them with their screens. Brief features with no F-code of their own are rows here: conversation actions (§3.2), Expand (§19.1), exposure ledger (§11.3), Decision proposal and Evidence finding (§19.1) (VD-V40-00-3).

| guide V1 § | requirement (short) | where (screen · tweak · tab) | status |
|---|---|---|---|
| §1.1 | open discussion; no alpha / dataset / recipe needed to talk | 01 `agent` · Conversation (nothing pinned, `@chart` only, `Read-back from the chart only. Nothing is pinned yet …`) | DRAWN |
| §1.1 | no product cap of three messages / one card; long answers, tables and code expand | 01–06 `agent` · icon `Expand` → `Conversation · expanded` overlay with long text, code (02, 04) and tables (02–06) | DRAWN |
| §1.1 | agent picks the smallest compute level that answers the question | 00 `ladder` (`chosen by the question · not a sequence · level and authority are separate axes`, v4.4); card `level` rows 01 E0 · 02 E1 · 03 E2 · 04–06 E4 | DRAWN |
| §1.1 | long research runs in approved scopes with checkpoints | 04 `agent` · Experiment plan `approval · expires 14:55Z · one per batch`; Branch title `new research branch from this checkpoint …` | DRAWN |
| §1.2 | topic and reasoning are broad | 01 `agent` (gate timing question), 02 `agent` (wick + volume question), 06 `agent` (summary request) | DRAWN |
| §1.2 | actions are narrow and distinct (read, draft, code, compute, export) | 01–06 composer `+` · Actions popover: 9 rows, enabled per screen, disabled rows italic with the reason in `title` | DRAWN |
| §1.2 | conclusions keep their source and scope (observation · analysis · preview · evidence) | card `authority` row: 01 `Observed data` · 02 `Exploratory analysis` · 03 `Target preview` · 04–06 `QuantBT probe` | DRAWN |
| §1.2 | RAG only when the question names this alpha / this run | 01 `agent` Activity `fetching context` `retrieval skipped · general question · 0.0 s` (drawer audit title `research.resolve_context skipped · a general question needs no retrieval`); 03 / 05 / 06 `agent` `retrieval · profile + 2 findings · 0.3 s` (v4.2) | DRAWN |
| §1.3 | an un-admitted route can still be discussed (design candidate) | 01 `agent` 14:03Z `Could an intrabar stop help here?` · dashed chip `design candidate` (title `route not admitted · discussion and drafts only · nothing runs`); Expand payoff sketch with its assumptions, ending `Not this alpha's numbers.`; 00 `capability` keeps `route opening` marked `proposed` (v2) (v4.2) | DRAWN |
| §1.3 | illustrative maths allowed; never a self-written PnL / Sharpe labelled a backtest result | 05 `agent` `supports · PENDING_RUN_EVIDENCE`; 06 basis `… · PENDING_RUN_EVIDENCE`; no performance number on any agent card | DRAWN |
| §2 F01 | Research Conversation, open | 01 `agent`; `agent` tweak on 01–06; 00 `ladder` feature map | DRAWN |
| §2 F02 | Candle & Behavior Reader | 02 `agent` · `an_0007` wick + volume episodes (definition, coverage, episodes); 02 `agent` Expand `context pack · three layers · structured data, never a screenshot` and `event study` (horizons `4 bars` · `8 bars` · `16 bars`); 00 note `wick + volume episodes · Expand context pack + event study` (v4.2) | DRAWN_PARTIAL (forward-return cells `synthetic · not shown`, VD-V42-02-1) |
| §2 F03 | Analysis Scratchpad | 02 `agent` · Analysis artifact + `Open code` → Expand 11-line code and 5-row table; 02 `recover` · `an_0008` primary `Rerun · same binding` (new revision, old output kept) (v4.1); 02 `agent` Expand plot `plot · fixture bars · synthetic` (10 `lower_fraction` buckets, HTML bars); 00 note `Analysis artifact · expanded code + plot` (v4.2) | DRAWN |
| §2 F04 | Test this hypothesis | 01 `agent` Hypothesis test `DRAFT` (E0); 03 `agent` `hy_0003` with rival 1 / rival 2 / cheapest test | DRAWN |
| §2 F05 | Quick QuantBT Probe | 04 `agent` candidate `1 new run · vol_len 24 · probe p17`; the probe path itself is v3 04 `review` / `running` | DRAWN |
| §2 F06 | Mini Experiment Batch | 04 `agent` · Experiment plan `pl_0001` `matched fixed batch · 4 nodes`, `Batch approved` (disabled, approved 14:26Z; v4.4) | DRAWN |
| §2 F07 | Counterexample Finder | 02 `agent` `counterexamples · 1 match with the opposite follow-through`, `Find counterexamples` (card + Actions) | DRAWN |
| §2 F08 | Alpha Research Profile | 06 `agent` · Context `core idea · invariants · decisions`; 06 `recover` · Context `strengths` (`early trend entries · protect · user`), card `protect` row (v4.1); 06 `agent` / `recover` Details drawer section `evidence state` (`observations` · `hypotheses` · `decisions` · `strengths` · `invariants`); 00 note `Context profile rows · Details evidence state` (v4.2) | DRAWN |
| §2 F09 | Evidence-aware Diagnosis | 05 `agent` Experiment readout; 06 `agent` Decision proposal `relations`; 05 `recover` · `fd_0004` row `diagnosis · execution OK · comparability OK · cost not varied · selection one-touch · sample 2 windows` (v4.1) | DRAWN |
| §2 F10 | Steer / Branch / Resume | 01–06 `agent` · Activity controls `Stop agent · Pause · Steer · Resume · Branch` | DRAWN |
| §2 F11 | Budget-aware Session | 04 `agent` Budget summary `pl_0001`; Context `compute` / `model` on 01–06 | DRAWN |
| §2 F12 | Reproducible Research Capsule | 06 `agent` `Export capsule` · `cap_0001 · refs only · no data copied`; 06 `recover` · `cap_0002`, Expand 9-row table `capsule field · value · detail` (v4.1) | DRAWN |
| §2 F13 | Run-finished Review | 05 `agent` · Experiment readout `ex_0001` `REVIEW_READY` | DRAWN |
| §2 F14 | Provider-neutral / Portal MCP | 00 `ladder` feature map `docs only` | DOCS_ONLY |
| §3.1 | resolve context → rivals → cheap observation → smallest test → approval → answer the original question | story chain 03 `agent` (rivals, cheapest test) → 04 `agent` (plan, approval) → 05 `agent` (readout answers the question) | DRAWN |
| §3.2 | nine conversation actions, labels as the guide | 01–06 composer `+` · Actions popover (`Test this claim` … `Save lesson`) | DRAWN |
| §3.2 | actions are shortcuts, not the only commands | popover footer `shortcuts · the agent also understands plain requests` (01–06) | DRAWN |
| §3.2 | an action that cannot run says why | disabled rows `#939db0` italic, reason first in the `title` (e.g. 02 `needs a checked candidate · gates run on 03`) | DRAWN |
| §3.3 | Experiment Readout: question · what ran · supports / refutes / undistinguished · keep · risk · next | 05 `agent` `ex_0001` rows `question · ran · supports · undistinguished · keep · risk · next` | DRAWN |
| §3.3 | not distinguishing two hypotheses is a result | 05 `undistinguished · rival 1 · entry filter not varied` | DRAWN |
| §3.3 | readout expands to source, windows, run receipts and failed results | 05 Expand table `node · state · receipt`; 05 `recover` · `fd_0004` rows `windows · w1 read · w2 read · holdout untouched` and `failed · node B w1 · SKIPPED · binding failure · no evidence`; Expand table `node · window` · `state` · `receipt` (6 rows, `SKIPPED` ≠ a failed run, guide V1 §13.1) (v4.1) | DRAWN |
| §4.1 | six levels E0–E5 with authority and cost | 00 `ladder` · Compute ladder table (6 rows) | DRAWN |
| §4.1 | each agent item carries its level | card / Context `level`: 01 `E0 · read-back` · 02 `E1 · exploratory analysis` · 03 `E2 · semantics check` · 04–06 `E4 · mini batch`; 04 `recover` `E3 · QuantBT probe` (Budget summary, `pl_0002 · rev 3` card, Context `level`) (v4.1; v4.4: `E4 · mini batch` in all three places); 06 `agent` `dc_0002` row `escalation` `E5 · research protocol · not requested` (v4.2) | DRAWN |
| §4.1 | levels are not a sequence | 00 `ladder` sub-label `chosen by the question · not a sequence` (v4.4 appends `· level and authority are separate axes`) | DRAWN |
| §4.2 | compute authority and claim validity are two axes | separate card rows `level` and `authority` (04 `E4 · mini batch` + `QuantBT probe`) | DRAWN |
| §4.2 | five authority labels | 00 `ladder` authority chips (all five); 01–06 cards use four; 05 / 06 `recover` cards `QuantBT evidence` (v4.1) | DRAWN |
| §4.3 | Quick probe keeps the gates (no bypass path) | 02 Quick probe disabled `needs a checked candidate · gates run on 03`; 04 plan node `parity · source validation` | DRAWN |
| §4.4 | fast by reuse, never by silently changing the problem | 04 `baseline · exact reuse · no new run`; 05 row `ran` `parity source validation · no run · baseline exact reuse · candidate run_p17_probe_7f2a` (v4.4; was `parity exact reuse`) | DRAWN |
| §4.4 | no promised latency; estimates only from telemetry | every usage figure carries `title` `example · not measured` | DRAWN |
| §5.1 | artifact shows question, input, result, open code, rerun with the same binding | 02 `agent` `an_0007` rows `question · definition · coverage · episodes` + quiet `Open code` (opens Expand); 02 `recover` · `an_0008` primary `Rerun · same binding`, quiet `Next page` (v4.1) | DRAWN |
| §5.1 | general computation, not forced into `ALPHA_CONTRACT` | 02 Expand code block (plain loop over fixture bars, no alpha contract) | DRAWN |
| §5.4 | provenance: analysis id, usage, receipt | 02 `usage · 0.4 s cpu · 61 MiB · receipt an_0007`; Activity `computing statistics · episodes · 0.4 s cpu · 61 MiB`; 02 `recover` · `an_0008` rows `code · sha256 3e9a… · image py311-analysis-2 · cutoff 14:05Z`, `estimate`, `usage · 0.6 s cpu · 74 MiB · receipt an_0008`, `selection` (v4.1) | DRAWN |
| §5.4 | a rerun writes a new revision; the old output is kept | 02 `recover` `Rerun · same binding` (title `reruns an_0008 on the same bars, cutoff and code digest · new revision, old output kept`) (v4.1) | DRAWN |
| §6.1 | context pack in three layers; structured data, never a screenshot | 02 `agent` Expand `context pack · three layers · structured data, never a screenshot`: `summary` `#330 → #599 · viewport` · `detail` `#456 → #551 · asked range` · `block` `#0 → #599 · whole fixture` (v4.2) | DRAWN |
| §6.1 | input semantics: dataset, timeframe, snapshot, timezone, bar-open / bar-close, closed bars, gaps, cutoff, bar mapping; UTC-naive, no shift | Details drawer binding (v4.4 wording, R3 #12): `snapshot` 02 only; `cutoff` 02–06 (all `NOT_RESOLVED`); 01 `data` `NOT_RESOLVED` · no snapshot or cutoff row; `clock` `UTC-naive · bar close · no offset applied` on 01–06; 02 context pack `closed bars only` · `bar-open and bar-close kept · gaps listed` · `cutoff NOT_RESOLVED · UTC-naive · no offset applied`; bar indices map every layer (v4.2) | DRAWN_PARTIAL (`cutoff` `NOT_RESOLVED` on 02–06, `snapshot` `NOT_RESOLVED` on 02; gaps named, not listed) |
| §6.2 | candle features defined before use (lower_fraction, relative volume) | 02 `definition · lower_fraction ≥ 0.6 · vol / mean20 ≥ 1.2 · …` | DRAWN |
| §6.2 | `H = L` has its own state; never divide by zero | 02 `H = L typed · 0 flat bars` (computed); Expand code `# typed H = L, never divided` | DRAWN |
| §6.2 | lookback and information time stated | 02 msg 2 `Feature known at decision time only; outcomes are read afterwards.`; `20-bar mean` | DRAWN |
| §6.2 | OHLCV describes price, never proves a mechanism | 02 msg 3 `This is exploratory, not evidence.`; 02 `recover` msg 4 `It does not show whales, sweeps or liquidations; those need order-flow data this workspace does not hold.` (v4.1) | DRAWN |
| §6.3 | why no signal: source explanation ≠ trace ≠ execution facts | 02 `ask-region` (v3) Chart change `condition trace · NOT_PUBLISHED`; inspector `trace` / `execution` typed; 02 `agent` 14:08Z `Why is there no signal at the last bar?` · chip `source explanation` (title `read from the registered source · not a runtime trace`) · `Three different answers.` source · trace `NOT_PUBLISHED` · execution none (v4.2) | DRAWN |
| §6.4 | episode search returns definition, count, sampling and coverage | 02 rows `coverage · 579 of 600 fixture bars …` · `episodes · 5 of 579 fixture bars` · `selection` | DRAWN |
| §6.4 | feature-at-decision matching ≠ outcome selection (retrospective) | 02 Context `exposure · retrospective · outcomes read after selection · holdout untouched` | DRAWN |
| §6.4 | counterexamples and the selection method are published | 02 `selection · all matches · no cherry-pick`, `counterexamples · 1 match …`; Expand table shows the 5 matches | DRAWN |
| §6.5 | event study: events per horizon; unfinished horizons censored, never 0; overlapping events not independent | 02 `agent` Expand event study, horizons `4 bars` · `8 bars` · `16 bars`, columns `events` · `censored` (title `horizon runs past the last fixture bar · excluded, never filled with 0`) · `overlapping` (title `closer than the horizon to the previous event · not an independent sample`) (v4.2) | DRAWN |
| §6.5 | forward returns per horizon | 02 `agent` Expand column `forward return`, cells `synthetic · not shown` (title `fixture bars carry no market meaning · owner decision pending`) (v4.2) | DRAWN_PARTIAL (no value on fixture bars; owner decision VD-V42-02-1) |
| §6.5 | an event study without sizing / cost / fill path is not a strategy backtest | caption `event study · after a long-wick episode · not a strategy backtest · no sizing, cost or fill path` (v4.2) | DRAWN |
| §6.5 | OHLC does not order the intrabar path; the engine's execution contract decides | 01 `agent` Expand sketch `OHLC does not order the path inside a bar, so the engine's execution contract decides which level fills first.` (v4.2) | DRAWN |
| §7.2 | plan answers question · baseline · candidate · data · runtime · comparison · budget · permission · output | 04 `agent` `pl_0001` rows `question · shape · parity · baseline · candidate · review · comparability · digest · approval`; 04 `recover` · `pl_0002 · rev 2` rows `data · ds_2024q4 · BTCUSDT 1h · w1 Jul–Sep · w2 Oct–Dec · warmup 96`, `runtime`, `stop policy · STOP_ON_BINDING_FAILURE_OR_BUDGET_EXHAUSTED` (v4.1) | DRAWN |
| §7.2 | plan schema with children parity / baseline / candidate / review | 04 Expand · 9-line plan JSON (`MATCHED_FIXED_BATCH`, `EVIDENCE_REVIEW`, `max_new_runs 1`) | DRAWN |
| §7.2 | READY_TO_APPROVE only with resolved bindings | 04 `recover` `pl_0002 · rev 2` `READY_TO_APPROVE` (v4.4: 04 `agent` `pl_0001` is `APPROVED`); 04 `recover` Expand plan JSON `resolve:immutable-data-binding`, `resolve:engine-route-recipe-binding`; row `runtime · … · resolve:recipe-binding` (v4.1) | DRAWN |
| §7.3 | comparability codes | 04 `comparability · COMPARABLE_FOR_QUESTION`; 03 `recover` `comparability · NOT_COMPARABLE` (v4.1); 04 `recover` `pl_0002 · rev 3` `comparability` `INSUFFICIENT_BINDING · runtime unresolved`; 05 `recover` `fd_0004` `pair` `A w2 × B w2 · CONFOUNDED` (title `two variables moved · B changes the filter and vol_len 24 → 48 · same snapshot ds_2024q4 · metric difference does not isolate the filter`) (v4.2) | DRAWN |
| §7.3 | differences outside the tested variable are published | Actions `Compare with baseline` (04 title `comparability check first · shows where source, config and evidence differ`); 03 `recover` · `hy_0003` rows `differs · data snapshot ds_2024q3 vs ds_2024q4 · sizing notional 1.0 vs 1.5`, `same`, `confounded by`; Expand table `field · baseline · candidate · verdict` (v4.1) | DRAWN |
| §7.3 | cost / fee stress only when the recipe allows it | 04 `recover` row `fee stress · NOT_AVAILABLE · recipe locks fees · kept as a capability request` (v4.1) | DRAWN |
| §8.1 | three permission levels (bounded analysis · approved plan · delegated) | 02 analysis runs without approval; 04 plan needs one batch approval (`agent` `Batch approved` 14:26Z, `recover` rev 2 `Approve batch`; v4.4); 06 `recover` `grant · approved plan only · delegated research NOT_ENABLED` (v4.1) | DRAWN |
| §8.1 | Ask may analyse; Build never self-grants compute | 02 `agent · ask` computes `an_0007`; composer `Build does not run QuantBT by itself` (01–06) | DRAWN |
| §8.1 | delegated research stays off until enabled (later phase, feature flag) | 06 `recover` `grant · approved plan only · delegated research NOT_ENABLED` (v4.1) | DRAWN |
| §8.2 | one approval per batch, bound to the plan digest | 04 `agent` card `Batch approved`, disabled (title `approved 14:26Z · bound to digest sha256 7c1e… · expires 14:55Z · nothing to approve again`; v4.4, was `Approve batch`); row `digest · sha256 7c1e…`; row `approval · approved 14:26Z · expires 14:55Z · one per batch` | DRAWN |
| §8.2 | the approval expires | 04 `approval · expires 14:55Z · one per batch`; msg 4 `The approval is still valid until 14:55Z` | DRAWN |
| §8.2 | an out-of-plan child raises the revision and asks again | 04 Expand long text (`A new child or a wider window raises the plan revision and asks again.`); Steer title `re-approval if scope grows` | DRAWN |
| §8.2 | never faked as repeated `Approve & run` clicks | 04 `agent` header CTA `Batch approved`, disabled (title `pl_0001 approved · bound to digest sha256 7c1e… · expires 14:55Z · children start through admission · nothing to approve again`); 04 `recover` `Re-approve batch` (title `same digest · pl_0002 rev 3 · 5 runs not dispatched yet`); no click handler on either; `review` keeps the v3 `Approve & run` (VD-V40-04-4 fixed) (v4.2); v4.4: card, Budget summary (`APPROVED`), chip, Activity, `Next: wait for a worker → 05 Read`, Actions (`Run this batch` disabled) and drawer now agree with the header (VD-V44-04-1, corrects VD-V42-04-4) | DRAWN |
| §8.3 | bounded delegated research (grant, rounds, budget) | 04 `agent` / `recover` Details drawer section `grant`: `delegated research` `NOT_ENABLED` (title `later phase · feature flag · never activates, publishes or trades`); `allowed alphas` · `allowed data` · `routes` · `decision rounds` · `trials / runs` · `budget` · `deadline` · `protected sets`, each `NOT_GRANTED` (v4.2) | DRAWN_PARTIAL (shape only · nothing granted · later phase, feature flag) |
| §8.4 | Stop agent stops the next turn, never cancels a run | 01–06 `Stop agent` title `stops the next model / tool turn · never cancels a QuantBT run` | DRAWN |
| §8.4 | Pause experiment stops dispatch of unstarted children | `Pause` (in `agent`: enabled 04, 05; disabled with reason elsewhere; `recover` exception: 05 off) | DRAWN |
| §8.4 | Steer next tests edits the unexecuted plan revision | `Steer` (in `agent`: enabled 04, 05; 06 disabled `… nothing unexecuted to steer`; `recover` exception: 03 on) | DRAWN |
| §8.4 | Resume re-attaches, never re-submits | `Resume` (in `agent`: enabled 02–06; `recover` exception: 01 on) | DRAWN |
| §8.4 | Cancel run only with a real contract; else NOT_AVAILABLE | 01–06 line `cancel run · NOT_AVAILABLE · Run Progress only` | DRAWN |
| §8.4 | Branch from a checkpoint; exposure carried, holdout not reset | `Branch` title `… · exposure carried · holdout not reset` | DRAWN |
| §9.1 | profile: identity / core idea · evidence state · decisions | 06 `agent` Context `core idea · invariants · decisions`; card `basis`; 06 `recover` Context `strengths` and `decisions · dc_0003 · PROPOSED · supersedes dc_0002 on accept` (v4.4, was `dc_0003 valid · dc_0002 superseded`); 06 `agent` / `recover` Details drawer `evidence state`: observations with refs and scope, `hy_0003` titled `agent hypothesis · labelled until evidence supports or contradicts it`, decisions, strengths, invariants with provenance (v4.2) | DRAWN |
| §9.1 | a user-approved invariant has a different provenance than an AI hypothesis | 06 msg 3 `The core idea and the holdout invariant are yours; the gate hypothesis is mine …`; Expand `owner` column | DRAWN |
| §9.1 | the profile names strengths to protect | 06 `recover` Context `strengths · early trend entries · protect · user`; card row `protect · early trend entries · the gate must not remove them · user-approved` (v4.1) | DRAWN |
| §9.1 | each decision keeps actor, reason and valid / superseded | 06 `recover` `supersedes · dc_0002 · on accept · reason: rival 1 contradicted by fd_0004` (v4.4, was `superseded 15:11Z`; drawer `dc_0002 · valid · dc_0003 · PROPOSED · supersedes on accept`, VD-V44-06-1); Context `decisions · dc_0003 · PROPOSED · supersedes dc_0002 on accept`; `Accept decision` title `records dc_0003 with you as actor · dc_0002 stays in history as superseded` (v4.1) | DRAWN |
| §9.2 | research lineage is explicit, not inferred from semver | 06 card `relations` row | DRAWN |
| §9.2 | six relations | 06 `derived_from_source · tested_by_run · supports_hypothesis`, `rejected_in_scope`; 05 msg 4 `tested_by_run`; 05 `recover` `relation · motivated_by_finding fd_0003 · contradicts_hypothesis rival 1` (v4.1) | DRAWN |
| §9.3 | three-tier retrieval; exact lookup first, refs re-checked after retrieval | 03 / 05 / 06 `agent` `fetching context` `retrieval · profile + 2 findings · 0.3 s`; 05 / 06 `recover` audit title `research.resolve_context · restored from receipts and events` (v4.2) | DRAWN_PARTIAL (tiers not shown apart; no semantic tier) |
| §11.3 | exposure ledger per research branch | 01–06 Context `exposure` (title `exposure ledger · what this branch has read`) | DRAWN |
| §11.3 | free reading of the past is retrospective; the protected holdout stays locked | 02 `retrospective · … · holdout untouched`; 05 `one-touch · candidate fold read once · holdout untouched` | DRAWN |
| §11.3 | branches and threads inherit exposure | `Branch` title `exposure carried` | DRAWN |
| §12.2 | a provider error at review keeps the engine result: `review pending`, no rerun | 05 `recover` chips `provider unavailable` + `review pending`; `Retry review` (title `re-runs the critic turn on the same evidence · no compute`) (v4.1) | DRAWN |
| §13.2 | `OUTCOME_UNKNOWN` is reconciled before any retry; no blind resubmit | 04 `recover` msg 4 chip `submit outcome unknown` (`I will not resend; reconciling with the run source first.`) → msg 5 `Reconciled: the probe was admitted as run_p17_probe_7f2a and holds the one heavy slot.` (v4.1) | DRAWN |
| §13.4 | reload restores from receipts and events, not from the chat | 05 `recover` msg 4 `Reload restored this from receipts and events, not from the chat history.`; 06 Activity `fetching context · restored from receipts and events · 0.1 s` (v4.1) | DRAWN |
| §14.5 | two budgets: compute and model | 01–06 Context `compute` / `model`; 04 Budget summary rows `compute · model · queue` | DRAWN |
| §14.5 | estimate ≠ usage receipt; no hard-coded provider price | usage titles `example · not measured`; 02 `receipt an_0007`; no price anywhere; 02 `recover` `estimate · ≤ 2 s cpu · ≤ 128 MiB · before run` beside `usage`; 04 `recover` Budget summary `estimate` (title `estimate · not a receipt`) (v4.1) | DRAWN |
| §19.1 | keep Ask / Build, proposals in Conversation, Activity / Context tabs | 01–06 unchanged agent strip `Conversation · Activity · Context`, composer `Ask \| Build` | DRAWN |
| §19.1 | Expand conversation mode | 01–06 icon `Expand` → overlay (900 px, `Esc` closes) | DRAWN |
| §19.1 | item: Analysis Artifact | 02 `agent` `an_0007` plain · `REVIEW_READY` | DRAWN |
| §19.1 | item: Hypothesis Test | 01 `agent` `Gate reacts late` `DRAFT`; 03 `agent` `hy_0003` `PROPOSED` | DRAWN |
| §19.1 | item: Experiment Plan | 04 `agent` `pl_0001` `APPROVED` (v4.4); 04 `recover` `pl_0002 · rev 2` `READY_TO_APPROVE` | DRAWN |
| §19.1 | item: Budget Summary | 04 `agent` Budget summary (`pl_0001`) `APPROVED` (v4.4; `DRAFT` until v4.3) | DRAWN |
| §19.1 | item: Experiment Readout | 05 `agent` `ex_0001` `REVIEW_READY` | DRAWN |
| §19.1 | item: Evidence Finding | 05 `historical` / `current-source` card (v2); in `agent` only as text `Lesson saved as fd_0003 …`; 05 `recover` card `Evidence finding` `fd_0004` `REVIEW_READY` (v4.1) | DRAWN |
| §19.1 | item: Decision Proposal | 06 `agent` `dc_0002` `PROPOSED` | DRAWN |
| §19.1 | the v3.6 word cap is not a runtime cap | AUDIT-v40: 02 498 / 04 522 closed, Expand 805 / 860 → VD-V40-X-1; AUDIT-v41 `recover` closed 01 382 · 02 540 · 03 519 · 04 607 · 05 530 · 06 472, Expand open 551 / 816 / 740 / 1005 / 806 / 735 → VD-V41-X-1 (v4.1); AUDIT-v42 closed `agent` 01 419 · 02 545 (re-measured v4.3; the v4.2 figure 549 was a measurement artefact) · 03 518 · 04 523 · 05 479 · 06 443, `recover` 04 611 · 05 529; Expand open 02 `agent` 1107; drawer alone 54 … 211 → VD-V42-X-1 (v4.2); v4.4 (Fable re-audit) closed `agent` 01 423 · 02 545 · 03 526 · 04 539 · 05 483 · 06 444, `recover` 01 382 · 02 539 · 03 520 · 04 622 · 05 529 · 06 475, 00 `ladder` 350 (VD-V42-X-1 note extended) | DOCS_ONLY |
| §19.2 | context chips may include hypothesis / experiment | composer chips stay the six v3.1 chips; hypothesis / experiment are cards; `agent` and `recover`: teal chips `@hypothesis` (03, 05, 06) and `@experiment` (04, 05, 06), each with a popover (v4.1) | DRAWN |
| §19.2 | details (hashes, cutoff) in a drawer, not a row of badges | 01–06 `agent` / `recover` · Details drawer from `Details ›` (Context, title `binding details · hashes, cutoff, snapshot, receipts, tools called`) or `Receipts ›` (Activity); sections binding · receipts · audit, plus `grant` (04) and `evidence state` (06); chip popovers (v3.2) and Context rows stay (v4.2) | DRAWN |
| §19.2 | user can unpin context and talk freely | 01 `agent`: only `@chart`, nothing pinned | DRAWN |
| §19.2 | switching alpha never carries draft / conversation / approval | picker footer (v3.2) `switching opens another workspace · drafts, preview and conversation stay with their alpha` | DRAWN |
| §19.3 | activity: fetching context | 01–06 `agent` Activity: 01 `retrieval skipped · general question · 0.0 s` · 02 `selected range · 0.1 s` · 03 / 05 / 06 `retrieval · profile + 2 findings · 0.3 s` · 04 `run binding · 0.1 s` (v4.2) | DRAWN |
| §19.3 | activity: computing statistics | 02 `agent` `episodes · 0.4 s cpu · 61 MiB` | DRAWN |
| §19.3 | activity: validating source | 03 `agent` `digest match · 0.2 s` | DRAWN |
| §19.3 | activity: waiting for approval | 04 `agent` `pl_0001 · expires 14:55Z` | DRAWN |
| §19.3 | activity: waiting for resource | 04 `agent` `1 ahead · 9 min` | DRAWN |
| §19.3 | activity: running QuantBT | 05 `agent` `run_p17_probe_7f2a · 00:04:12 wall · 1 new run`; 04 `running` (v3.1) | DRAWN |
| §19.3 | activity: waiting for evidence | 05 `agent` `results not published · lane historical` | DRAWN |
| §19.3 | activity: review ready | 01, 02, 03, 05, 06 `agent` | DRAWN |
| §19.3 | duration / usage and a receipt link on expand | Activity detail carries duration / usage (titles `example · not measured`); Details drawer `receipts` rows with a quiet `open ›` (titles such as `opens the receipt read-only · Run Progress`, 02 `opens the analysis receipt read-only · scratchpad lane · never an evidence lane`); only 02 and 05 / 06 `recover` links act (VD-V42-05-7) (v4.2) | DRAWN |
| §19.3 | audit = tools called, not a thought transcript | 01–06 `agent` / `recover` Details drawer `audit`: `tools called` rows (e.g. 02 `1 · resolve context · ok · 0.1 s`), then `approvals` · `transitions` · `model turns`; tool names (`research.resolve_context`, `market.find_episodes`, `analysis.execute`, `experiments.request_execution` …) only in titles, never a thought transcript (v4.2) | DRAWN |
| §19.4 | no modal for read-only analysis inside the grant | 02 `an_0007` computed with no approval step | DRAWN |
| §19.4 | batch scope shown once, not per child | 04 Experiment plan card (one card, 4 nodes) | DRAWN |
| §19.4 | `Cheapest check only` rescopes the plan | 04 card quiet button (title `runs the parity node only · the rest waits`); v4.4: the 04 `recover` rev 2 button reads `Cheapest check first` (reorders the batch, a new revision) | DRAWN |
| §19.4 | `Run the rest` revalidates grant / refs / expiry | 04 `recover` · `pl_0002 · rev 3` card primary `Run the rest` (title `revalidates grant, refs and expiry, then dispatches the remaining children · re-asks an expired approval · never re-submits the probe`) (v4.1) | DRAWN |
| §19.5 | error state `source changed` | 03 msg 3 text `the pinned source changed since the last preview` (chip says `context stale`); 03 `recover` msg 2 chip `source changed` (v4.1) | DRAWN |
| §19.5 | error state `context stale` | 03 `agent` chip + Activity row `context stale · re-validated` | DRAWN |
| §19.5 | error state `analysis timed out` | 02 `recover` msg 2 chip `analysis timed out` (v4.1) | DRAWN |
| §19.5 | error state `output truncated` | 02 `recover` msg 3 chip `output truncated`, quiet `Next page` (v4.1) | DRAWN |
| §19.5 | error state `not comparable` | 03 `recover` msg 3 chip `not comparable`, card `NOT_COMPARABLE` (v4.1) | DRAWN |
| §19.5 | error state `profile not opened` | 01 `recover` msg 2 chip `profile not opened` (v4.1) | DRAWN |
| §19.5 | error state `waiting for resource` | 04 `agent` msg 4 chip + Budget summary `queue` row; 04 `recover` msg 5 chip and Activity `waiting for resource · 5 children · approval expired` (v4.1) | DRAWN |
| §19.5 | error state `quota limited` | 04 `quota` (v2 tweak); 04 `recover` msg 3 chip and Activity `quota limited · preflight · 8 of 8 · TTL 10 min` (v4.1) | DRAWN |
| §19.5 | error state `approval expired` | 04 `recover` msg 5 chip `approval expired`; card row `rest · 5 runs · not dispatched · approval expired` (v4.1) | DRAWN |
| §19.5 | error state `submit outcome unknown` | 04 `recover` msg 4 chip and Activity `submit outcome unknown · request sent 14:32Z · reconciling` (v4.1) | DRAWN |
| §19.5 | error state `evidence pending` | 05 `agent` chip; 05 / 06 disabled reasons `evidence pending · …` | DRAWN |
| §19.5 | error state `provider unavailable` | 06 Activity (v3.2) `provider unreachable … · task reconnected` in the legacy tweaks; 01 `recover` msg 3 chip (turn not produced) · 05 `recover` msg 2 chip (review turn, engine evidence persisted) (v4.1) | DRAWN |
| §19.5 | error state `review pending` | 05 `agent` chip + Activity row `critic lane · engine result kept · nothing re-run`; 05 `recover` msg 2 chip and Activity `review pending · critic lane` (v4.1) | DRAWN |
| §19.5 | each state says what ran / did not run and the next valid action | 04 msg 4 `… nothing has been submitted.`; 05 msg 3 `I will not read results that are not published.`; 00 `errors` table `state · what ran · what did not run · next valid action · shown on` (13 rows); every `recover` error chip `title` reads label · what ran · what did not · next action (v4.1) | DRAWN |
| §19.5 | `results available` never for a preview or an analysis | 02 `an_0007` is `REVIEW_READY`; `results available` stays on 05 (sealed run, v2) | DRAWN |
| §20.1 | vol_len story: parity → observation → QuantBT batch → read | 03 `agent` (cheapest test `parity run at vol_len = slow, then vol_len 24`) → 04 `agent` → 05 `agent` → 06 `agent` | DRAWN |
| §20.1 | no "has edge" from one probe | 05 `supports · PENDING_RUN_EVIDENCE`; 05 msg 4 `Nothing on this screen is a verdict.` | DRAWN |
| §20.2 | wick + volume story: define, E1 scan, counts, counterexamples, retrospective marked | 02 `agent` | DRAWN |
| §20.2 | no "stop hunting" claim from candles alone | 02 msg 3 `This is exploratory, not evidence.` | DRAWN |
| §20.3 | three filters as one bounded batch the user approves | 04 `agent` msg 1 `Run the three filters as one batch. Keep the baseline.` → `pl_0001`; 04 `recover` `shape · 3 configs × 2 windows · 6 fixed runs · 1 trial each · baseline exact reuse 2 · 4 new` (v4.1) | DRAWN |
| §20.3 | count example: six fixed p17 runs, one trial each | 04 `recover` long text `Six canonical runs, one trial each, not one p17 run with six trials.` and Expand table `node · config · window · reuse` (6 nodes) (v4.1) | DRAWN |
| §20.3 | user keeps chatting while queued; fair queue | 04 `agent` msg 4 + Activity `waiting for resource · 1 ahead · 9 min` | DRAWN |
| §20.3 | no auto-picked winner; holdout not reused | 06 `Register 1.2.0` disabled (card title `agent recommends waiting for evidence · registration itself needs only the 7 gates · review the diff first`, v4.4; was `evidence pending · registration needs published results`); exposure `holdout untouched` | DRAWN |
| App B | capsule is a manifest of refs | 06 `agent` `Export capsule` (title `research capsule cap_0001 · refs only · no data copied`); 06 `recover` Expand 9-row table (question + hypothesis · source revisions · runtime versions · data · analysis refs · plan revisions · runs · findings · manifest) (v4.1) | DRAWN |
| App B | no private raw data exported by default | 06 msg 4 `Capsule cap_0001 exported · refs to run, finding and plan · nothing copied.` | DRAWN |
| §18.4 · App B | private refs redacted by the export policy | 06 `recover` msg 4 `… two private refs were redacted.`; Activity `capsule exported · cap_0002 · 2 refs redacted`; `Export capsule` title `research capsule cap_0002 · manifest of refs · private refs redacted by export policy` (v4.1) | DRAWN |
| §16.2 | entry actions from existing screens (Discuss this run …) | `04_PORTAL_WIRING.md` §6 item (6) | DOCS_ONLY |
| §17.1–17.2 | business tools + response envelope | tool names in Actions `title`s only; envelope = `03_BACKEND_DEPENDENCIES.md` §5 v4.0 | DOCS_ONLY |
| §22 | ANX-00…09 phases with hi-fi coverage | 00 `ladder` · Phases card (7 drawn, 3 docs only) | DRAWN |

Counts (python over the last cell of every row, E6): **135 rows · 88 DRAWN · 28 DRAWN_PARTIAL · 10 DOCS_ONLY · 9 NOT_DRAWN**. Every NOT_DRAWN row names a state no v4.0 story reaches or a later phase; none hides a drawn feature.

Counts v4.1 (python over the first token of the last cell of every row, package E, 2026-10-13): **142 rows · 124 DRAWN · 10 DRAWN_PARTIAL · 7 DOCS_ONLY · 1 NOT_DRAWN** (before: 135 · 88 · 28 · 10 · 9). The one NOT_DRAWN row is §8.3 bounded delegated research (later phase, feature flag); 06 `recover` shows only `delegated research NOT_ENABLED`.

Counts v4.2 (python over the first token of the last cell of every row, package E, 2026-10-13): **149 rows · 140 DRAWN · 5 DRAWN_PARTIAL · 4 DOCS_ONLY · 0 NOT_DRAWN** (before: 142 · 124 · 10 · 7 · 1). No NOT_DRAWN row is left: §8.3 bounded delegated research is now `DRAWN_PARTIAL`, the grant shape with every field `NOT_GRANTED`. The five DRAWN_PARTIAL rows are F02 and §6.5 forward returns (fixture bars carry no market meaning, VD-V42-02-1), §6.1 input semantics, §8.3 and §9.3; all ten v4.1 DRAWN_PARTIAL rows except F02 are now DRAWN. The four DOCS_ONLY rows are F14, the §19.1 word cap (VD-V42-X-1), §16.2 and §17.1–17.2. v4.4 (cold-read review, docs package E, 2026-10-13): rows edited in place, no row added or removed, no status changed; python re-count **149 · 140 · 5 · 4 · 0**, unchanged.

Story map (guide V1 §20 → screens):
- §20.1 `vol_len` parity story → 03 `agent` (hypothesis, rivals, cheapest test) → 04 `agent` (plan, parity node, one approval) → 05 `agent` (readout, evidence pending) → 06 `agent` (decision proposal, profile, capsule).
- §20.2 wick + volume story → 02 `agent` (Analysis artifact `an_0007`, counts, counterexamples, retrospective exposure); 01 `agent` is its E0 prelude (read-back with nothing pinned).
- §20.3 three filters story (v4.1) → 04 `recover` (`pl_0002` 3 configs × 2 windows, 6 fixed runs, cheapest check, quota, reconcile, `Run the rest`) → 05 `recover` (5 terminal, 1 `SKIPPED`, `fd_0004`) → 06 `recover` (`dc_0003`, strengths, `cap_0002`).
- recover story (v4.1) → 01–06 `recover`, 00 `errors` (the thirteen §19.5 states, each with what ran, what did not and the next valid action).
- §20.3 three-filter batch story → 04 `agent` (one batch, one approval, queue, budget) → 05 `agent`. The guide's six-run arithmetic is drawn on 04 `recover` (`pl_0002` · 6 children); the `agent` plan has one candidate node (v4.4).
- details pass (v4.2) → Details drawer on 01–06 `agent` / `recover` (binding · receipts · audit; 04 `grant`, 06 `evidence state`); 02 Expand deepening (context pack, event study, plot) and the 14:08Z why-no-signal pair; 01 `design candidate` pair; 04 header `Batch approved` / `Re-approve batch`; 05 `pair` `CONFOUNDED`.

### 14.1 Guide subsections without a row (v4.5 double-check, 2026-10-14)

The §14 matrix lists one row per requirement the v4.0–v4.4 passes drew or decided; its intro names the guide sections it covers. This table closes the remaining subsections of the guide (every heading of §0–§23 and the appendices not already in §14), so no guide section is silently skipped. Strings in the `where` column were grepped in the html (html-unescaped); counts of §14 stay 149 · 140 · 5 · 4, this table is separate (31 rows: 9 DRAWN · 8 DRAWN_PARTIAL · 7 DOCS_ONLY · 7 NOT_IN_SCOPE).

| guide V1 § | requirement (short) | where (screen · tweak · tab) or why not | status |
|---|---|---|---|
| §0 | method, sources, three kinds of information | guide digest and reading order in `02_SOURCE_BASIS.md`; not a screen requirement | NOT_IN_SCOPE |
| §5.2 | two runtimes never confused: analysis sandbox ≠ imported-alpha sandbox ≠ QuantBT worker | every chart `Preview — not a QuantBT result`; 02 `agent` analysis artifact `an_0007` is an analysis, never a run; 02 `agent` Expand why-no-signal pair (source explanation ≠ trace ≠ execution, §6.3 row) | DRAWN |
| §5.3 | scratchpad backend: isolation, pinned environment, limits, no credentials | usage receipts only (02 `0.4 s cpu · 61 MiB`, `MiB` rows); limits and isolation are backend (`03_BACKEND_DEPENDENCIES.md` §5 v4.0 / v4.1) | DOCS_ONLY |
| §7.1 | Experiment Compiler resolves refs, no guessed recipe fields | covered by the §7.2 / §7.3 rows (04 `agent` plan card with resolved binding, `comparability`) | DRAWN |
| §7.4 | exact run reuse labelled, no new run id for an old result | 04 `agent` children `exact reuse`; 05 `ran` row `baseline exact reuse`; 03 `recover` `preview reused` | DRAWN |
| §9.4 | diagnosis playbook order: correctness → comparability → economics → sensitivity → sample → next test | 04 / 05 `comparability` rows and 02 `counterexample` exist; the playbook table itself is not on screen (F09 rows in §14 cover the diagnosis cards) | DRAWN_PARTIAL |
| §9.5 | test priority by discrimination, impact, cost; one mechanism per experiment | 04 `recover` rev 3 `Cheapest check first`; 00 `ladder` sub-label `chosen by the question`; the 2–3 dimensions / ~50 trials guidance is not drawn | DRAWN_PARTIAL |
| §10.1–10.3 | context structure, core instruction, skills | model-side configuration; nothing to draw (guide §10 is backend / instruction authoring) | NOT_IN_SCOPE |
| §10.4 | runtime contract per route; owner decisions | `03_BACKEND_DEPENDENCIES.md` §3 (OD-1…OD-6 and the VD-* OWNER_DECISION rows) | DOCS_ONLY |
| §11.1 | three check layers: strategy/execution, protocol/selection, agent/RAG | 03 `parity` (source layer); 05 `claim_family` `NOT_PUBLISHED` (protocol layer); exposure rows (§11.3 row); the three layers are not named together on screen | DRAWN_PARTIAL |
| §11.2 | authoring tests: prefix / viewport / chunk invariance, boundary tests | 03 `parity` and `warmup 96` rows only; invariance tests are backend (`03_BACKEND_DEPENDENCIES.md` §5) | DRAWN_PARTIAL |
| §11.4 | claim scope kept narrow; no absolute "no leakage" badge | 05 readout rows `claim_family` `NOT_PUBLISHED` · `certification` `NOT_PUBLISHED`; 06 invariant `no lookahead`; no badge anywhere | DRAWN |
| §12.1 | three control loops (conversation / task / compute) | 04 `agent` `Next: wait for a worker → 05 Read` is the only trace; architecture is backend | DOCS_ONLY |
| §12.3 | read and compute APIs separate; bounded pagination | drawer `open ›` links read-only; 02 `recover` `page the rest`; heavy reads as budgeted jobs not drawn | DRAWN_PARTIAL |
| §13.1 | proposed state names (task and experiment node) | 04 chips `WAITING_APPROVAL` · `WAITING_RESOURCE` · `ADMITTED` · `OUTCOME_UNKNOWN`; 03 / 05 `SKIPPED`; `RESOLVED` on 01–06 | DRAWN |
| §13.3 | quota and preflight lifecycle (TTL, just-in-time, revalidate) | 04 `quota` `preflight quota 8/actor · TTL 10 min`; 04 `recover` receipt `preflight pf_a1b2c3`, `revalidates grant, refs and expiry` | DRAWN |
| §14.1–14.2 | deployment constraints and the admission formula | 04 `admission` and `reserved` rows; the formula and GB figures are backend | DRAWN_PARTIAL |
| §14.3 | starting defaults (one heavy slot, dispatch 1, checkpoints) | 04 Context `1 of 1 heavy`; `checkpoint` ledger rows on 01–06 | DRAWN |
| §14.4 | fairness and priority at dispatch | 04 `queue position`, `waiting for resource` (01 / 02 / 04 chips) | DRAWN |
| §14.6 | long-running work: no new dispatch after budget, no fake "stopped" | `cancel run · NOT_AVAILABLE` (01 / 02 / 05 / 06 Activity); 04 grant `deadline` `NOT_GRANTED` | DRAWN |
| §15.1–15.3 | cache, disk-first, Rust-first | backend performance; nothing to draw | NOT_IN_SCOPE |
| §15.4 | token efficiency: summary + refs, paging | 06 capsule `refs only`; 02 `recover` `page the rest`; drawer rows are summaries with `open ›` refs | DRAWN_PARTIAL |
| §16.1 | read / write route mapping to the baseline | `04_PORTAL_WIRING.md` §2 / §6; screens link existing `/research/…` routes only | DOCS_ONLY |
| §16.3 | no unrelated surface (Execution, broker, live) | 00 `capability` and `04_PORTAL_WIRING.md` §3: Execution read-only, no broker tool on any screen | DOCS_ONLY |
| §16.4 | mapping into the existing AN-BE groups | `03_BACKEND_DEPENDENCIES.md` §1 and 00 `backlog` | DOCS_ONLY |
| §17.3 | new metadata entities kept small | ids on screen are refs (`revision`, receipts, `lease`); entities in `03_BACKEND_DEPENDENCIES.md` §5 | DOCS_ONLY |
| §18.1 | provider-neutral, measured capabilities, no silent fallback | Context `provider` row on 01–06; 05 `recover` `provider unavailable`; 01 `recover` provider error | DRAWN |
| §18.2 | cloud sandbox is not QuantBT production | backend policy; the hi-fi never shows a provider sandbox | NOT_IN_SCOPE |
| §18.3 | Portal MCP as adapter, not a second permission path | 00 `ladder` F14 `docs only`; 04 grant `delegated research NOT_ENABLED` (§8.3 row) | DOCS_ONLY |
| §21 | tests and quality criteria | per-screen §5 test rows cover the hi-fi; the guide's eval matrix is backend / process | NOT_IN_SCOPE |
| §23 | proposed defaults | 04 `1 of 1 heavy`, one approval per batch (§8.2 row), autonomy `NOT_ENABLED` (§8.3 row); other defaults are backend | DRAWN_PARTIAL |
| App A · App C | Definition of Done; sources | release criteria and source list; `02_SOURCE_BASIS.md` cites the guide digest | NOT_IN_SCOPE |

## 15. Accessibility (v4.3)

Fable, PLAN-v43, docs E, 2026-10-13. One row per bullet of guide v0.4 §26.4 "Accessibility baseline" (`upgrade/quantbt_portal_architecture_uiux_final_v0.4_vi.md` lines 7600–7614). This table belongs to the base guide v0.4, not to upgrade guide V1, so it is **not part of §14** and leaves the §14 counts unchanged. Status values: DRAWN · DRAWN_PARTIAL · DOCS_ONLY · NOT_IN_SCOPE. Every quoted attribute was grepped in the seven html files (read-only, no browser); browser evidence is AUDIT-v43 (built-in browser, 1680 × 1000; 1280 / 1440 for the responsive check).

| §26.4 bullet | where (screen · element) | status | decision |
|---|---|---|---|
| WCAG 2.2 AA target | pack-wide: landmarks, names, focus handling, live region and reduced motion are drawn (rows below); the mute ink `#939db0` fails AA contrast; dark theme not drawn | DRAWN_PARTIAL | VD-V43-X-1 |
| Semantic heading / order / landmarks | 00–06 `[data-portal-topbar]` `role="banner"`, `[data-portal-rail]` `role="navigation"` `aria-label="Portal"`, `[data-portal-content]` `role="main"`; topbar `aria-label="Breadcrumb"` (earlier); no `h1`–`h3`: screen and card titles are spans; reading order = DOM order (topbar, rail, main; overlays last inside main) | DRAWN_PARTIAL | VD-V43-X-3 |
| All controls keyboard accessible | controls are native `<button>`, `<a>`, `<select>`, `<textarea>`; no `tabindex`; dialogs close on `Esc` and `Close`. The composer context chips (`@chart`, `@source`, …) are `<button type="button" class="chip">` since the v4.3 fix (VD-V43-X-5 fixed), so Tab reaches them. Remaining gap: chart crosshair / bar hover and the drawing rail act on the canvas with a pointer | DRAWN_PARTIAL | VD-V43-X-5 (fixed) |
| Visible focus ring | 00–06 `button:focus-visible, a:focus-visible, textarea:focus-visible` → 2 px white + 2 px teal `#0f4c5c` ring (before v4.3, unchanged); selects keep the browser outline | DRAWN | — |
| Modal focus trap and return focus | 01–06 Details drawer, `Expand`, Library: `role="dialog" aria-modal="true"`; focus → `Close` on open, Tab / Shift+Tab wrap inside, focus back to the opener on close (§7); AUDIT-v43: drawer and Expand on 01–06, Library on 01–06 (`data-lib-dialog` on every screen since the v4.3 fix) | DRAWN | VD-V43-06-1 fixed |
| Color contrast pass in light and dark | AUDIT-v43 table: ink `#1c2532`, ink-soft `#4e5a6e` and teal `#0f4c5c` pass AA on white, paper, paper-2 and teal-soft; ink-mute `#939db0` reads 2.73 / 2.59 / 2.44 / 2.29 and fails for text at every size used; dark theme not drawn (Theme select static, `04_PORTAL_WIRING.md` VD-W4) | DRAWN_PARTIAL | VD-V43-X-1 |
| Color + icon + text for status | every status chip carries its text (`DRAFT`, `NOT_PUBLISHED`, `results available`, the grey §19.5 error chips with a four-part `title`); colour is never the only carrier; there is no status icon set (text carries the meaning) | DRAWN_PARTIAL | — (status icons belong to the U02 component set) |
| `aria-live` for run status / incident, throttled | 01–06 Activity list wrapper `aria-live="polite"` (`display:contents`, rendered only while the Activity tab is shown); the header activity chip and the conversation are not live; throttling is a runtime concern | DRAWN | VD-V43-X-4 |
| Chart text summary / table alternative | 02 `agent` Expand plot `role="img"` named by `plotAlt` (`histogram of lower_fraction on <n> high-volume fixture bars · 0.0: <c> · …`), grids `role="group"` named by their captions; price charts: the legend rows and the Bar inspector rows are text but follow the pointer, no table alternative | DRAWN_PARTIAL | VD-V43-02-1 |
| `prefers-reduced-motion` | 00–06 `@media (prefers-reduced-motion: reduce) { button { transition:none; } }`; the 120 ms button border / background transition is the only motion in the pack | DRAWN | — |
| Touch target ≥ 44 px for mobile critical actions | the hi-fi is a desktop 1680 workbench; mobile (§26.1–26.2) and tablet (§26.3) are not drawn; 1280 × 900 and 1440 × 900 measured without horizontal overflow (content column 1032 / 1192 px) | NOT_IN_SCOPE | VD-V43-X-2 |
| Error message tied to its field via `aria-describedby` | no form field shows a field-level error on any screen (errors are conversation chips and disabled-button titles); 0 `aria-describedby`; the rule stays for product forms | NOT_IN_SCOPE | — |
| Tables with accessible headers / sort state | 00 four `<table>` with `<thead>` / `<th>`; 01–06 grids are divs (`.th` / `.td` classes); 02 Expand grids `role="group"`, not `role="table"` (no rows); no sortable table in the pack, so no sort state | DRAWN_PARTIAL | VD-V43-02-1 |

Counts (13 rows, python over the status cell): 4 DRAWN · 7 DRAWN_PARTIAL · 0 DOCS_ONLY · 2 NOT_IN_SCOPE (v4.4: the focus-trap row moved to DRAWN; AUDIT-v43 had 3 · 8). Per screen (AUDIT-v43, 01→06): `aria-label` 36 / 38 / 44 / 38 / 38 / 35 (v4.4 grep: 41 / 43 / 44 / 39 / 39 / 36) · `aria-modal` 3 · `Close` buttons 3 · `aria-live` 1; 00 `aria-label` 4, landmarks and reduced motion only.

## 16. Loop map and context handoffs (v5.0, guide §3)

Source: guide v1.1 (`upgrade/ai_native_loop/AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md`, sha256 `be754e69b7a53935`) §3.1–§3.3. This section replaces the v2 "one loop of six steps with one gate each" (§1, §3) as the current reading of the pack: screens 00–06 are **focus surfaces** of one workspace, not steps that must be walked in order. A user may open 06 from a source that never ran; the decision part then says that no evidence exists. Each screen spec states its loops in the header row `Loops`.

### 16.1 Six business loops and one recovery loop (§3.1)

| Loop | User question | Valid start | Useful end | Screens that host it |
|---|---|---|---|---|
| L1 Discuss | What am I thinking, what do I need to understand? | general chat, a paper, a source or a run | an explanation, a brief or a hypothesis; no alpha has to be created | 01 (primary); 00 (Start a conversation, Discuss a run); the agent column of 02–06; Portal entry actions land on 05 / 06 (`04_PORTAL_WIRING.md` §8.4) |
| L2 Observe | Is this phenomenon real in the data? | selected data / range, or a formula | an analysis artifact and the limits of the measurement | 01 (analysis with a data-only context), 02 path B (E1 analysis, source `UNBOUND`) |
| L3 Author | How should the mechanism change? | blank, template, import or a source revision | candidate + preview + validation; may stop at a draft | 01 (start a draft), 02 path A, 03 (validation, Register DRAFT), 06 (child source) |
| L4 Experiment | Which test answers the question? | a candidate, a registered version or an earlier run | an approved plan, canonical runs and receipts | 03 (Prepare experiment), 04 (primary); 05 and 06 hand off to 04 (`experiments.prepare`) |
| L5 Review | What is supported, what is not yet? | a run, an experiment, a compare or the history of an alpha | a sourced finding, counter-evidence, an assessment | 05 (primary); 06 reads the evidence it decides on; 00 Discuss a run |
| L6 Iterate | What to keep, drop or pause; what is the next version? | a finding or a new idea | a decision proposal / accepted decision, a new branch | 06 (primary); 05 Save observation feeds it |
| L7 Recover | What already ran, what is still safe to do? | an error, quota, reconnect or expiry | scope restored, no side effect repeated | cross-screen: never a page of its own; drawn by the `recover` fixture view of 01–06 and the 00 `errors` view, and by Resume on 00 |

### 16.2 What travels between loops (§3.2)

Every loop change carries one `ContextManifestRef` plus the references it needs; nothing is copied loosely into a URL or a prompt (§8.3: no source, prompt, key, token or raw dataset in a URL).

| Change | Carries | Must not carry by itself | Where the specs state it |
|---|---|---|---|
| Discuss → Observe | question, analysis scope, data refs if any | a mandatory alpha, or permission to run QuantBT | 01 §2, §10; 02 §2 |
| Observe → Author | observation refs, hypothesis, optional source parent | the observation turned into an edge / PnL | 02 §10, 03 §2 |
| Author → Experiment | the exact draft or registered source, validation, pins, the goal | a source still being edited, or a gate receipt of older bytes | 03 §10, 04 §2 |
| Experiment → Review | plan revision, node outcomes, run bindings, lane / revision | results of a plan or node that was not selected | 04 §10, 05 §2 |
| Review → Iterate | evidence refs, assessment, limitations, exposure | a "support" without evidence, or a claim stronger than its source | 05 §10, 06 §2 |
| Iterate → Author | parent revision, decision / hypothesis refs, invariants | an old run retargeted onto the child source | 06 §3, §10 |
| Portal evidence → Chat | target refs, field / fold / window, return context | the whole workspace sent to a provider | `04_PORTAL_WIRING.md` §8.3–§8.4; 05 §2 |

### 16.3 Progress kept when the focus changes (§3.3)

- Switching tab, collapsing the chart, opening Evidence Hub or closing the browser deletes no persisted task, plan or receipt. A model turn continues only within the permission and execution policy already granted; closing the browser is not a grant to run in the background without limit.
- Switching alpha creates or changes the research context for the **next** turn; it does not change the scope of a running task. The UI may say that one task is still running on the previous alpha and shows its detail only while the actor still has access.
- Branch inherits provenance and exposure, never an active compute grant.
- In the hi-fi: the fixture views are separate pages per screen, so focus changes are not animated; the rule above is the requirement for P2 and for implementation (UXB-T009, UXB-T010, UXB-T012 rows in the specs' section 11).

### 16.4 ContextManifest: the ten components (guide §4.3)

Every tool resolves a `ContextManifestRef` first; a component may be unbound, but it always has a typed state. The pack names them here once; specs §2 / §6 cite the component a screen needs.

| Component | Resolved content | Where the hi-fi shows it |
|---|---|---|
| Actor context | authenticated actor, workspace, effective permission / egress policy version | topbar workspace chip; 00 Resume ACL re-check; Context `policy` row (01) |
| Research intent | session / branch, task question, invariants, Ask / Build mode | header selected-work chip; composer `Ask` / `Build`; 04 card `testing`; 06 `protect` row |
| Source context | draft revision or registered version, full digest, optional span | identity bar `dr_* · 1.1.0 · workspace draft` / `av_*`; drawer `source` |
| Data context | dataset + immutable snapshot / revision, instrument / venue, clock, range, resample / gap / time policy | Layers `MARKET` row, Choose data card (01), range chips `[start, end)` (02) |
| Runtime context | engine release / wheel digest, alpha schema, loader / analyzer version, route contract, recipe when running | 03 dock `runtime pack`, route chip, 04 `runtime` row |
| Parameter context | typed declared space, pins / sweep, sizing and cost controls | identity bar `pins fast 12 · slow 48 · gate 0.006 · notional 1000`; 06 `grid 24–80 → 12–48` |
| Evaluation context | protocol / window / fold refs, allowed data cutoff, label availability, exposure policy | 04 `cutoff`, `protocol FIXED_WINDOW_BATCH`; 05 window chip; Context `exposure` row |
| Evidence context | refs with run / lane / revision, coverage and limits | 05 dock `run_* · lane · revision`; C06 cells |
| UI context | selected series / bar / range, focused span; supports intent, never decides permission | BAR INSPECTOR, `@selected-range`, `#view` fragment |
| Instruction context | policy pack / skill pack / provider config version and content digests | Context `model` row; 06 `Switch provider` disabled reason |

Not every component must resolve to chat (I01); each tool declares its minimum context (spec §2 and §5 Prerequisites). A dataset readable for E1 may not be admitted for imported-alpha E3; 00 `capability` keeps the two apart.

### 16.5 Clock, range and precision rules the hi-fi follows (guide §4.4)

- New API timestamps are UTC milliseconds with explicit bar open / close, `signal available-at` and `fill-at`; the display timezone changes the label, never the instant. The hi-fi draws UTC only (`UTC` toggle in the range bar; `Z` suffix on every receipt time).
- Crypto UTC-naive timestamps from the existing source are UTC; VN market data (the `vn-stock-daily` picker row) carries its exchange timezone in the data policy and must never be assumed UTC. Not drawn: no VN chart in the pack; the rule is recorded here so the picker row is not read as "same clock".
- Ranges are `[start_inclusive_utc_ms, end_exclusive_utc_ms)` plus snapshot and scene revision (02 `ask-region`); a viewport index such as `#500` is a display alias, never a stable ref.
- A display timeframe that differs from the execution timeframe must be published next to the chart (identity bar `BTCUSDT 1h` is the execution timeframe; the TF menu `1h · 4h · 1d` is display only and says so in its title). Not drawn as a separate badge: VD-V50-X-12.
- Decimal metrics stay strings with units; the chart may use a numeric projection with precision metadata, tooltips and receipts keep the source value (05 `<value>` placeholders).

### 16.6 Invariants I01–I16 and where each one is applied (guide §2.4)

| Id | Invariant (short) | Applied in |
|---|---|---|
| I01 | chat without alpha, data, recipe or run | 00 `Start a conversation`; 01 §1; 02 `study` |
| I02 | RAG / instructions add context, never a fixed wizard | 01 §3 (no gate); 03_BE item 22 |
| I03 | scratchpad computes, QuantBT owns execution and results | 02 path B; 05 §1 non-goals |
| I04 | target preview ≠ order intent ≠ fill; only published source events | every chart `Preview — not a QuantBT result`; 05 `target preview is never a fill` |
| I05 | draft revision, registered version, task, node, run are different identities | identity bars; 04 `202 · dispatch intent · not a run` |
| I06 | Apply ≠ register ≠ activate; approve ≠ admitted | 02 `applied`; 03 `registered`; 04 `intent` |
| I07 | Ask / Build grant no ACL or budget | 01_IA §10; every §5 Approval column |
| I08 | an admitted node has one canonical run; retry never recreates it | 04 `recover` reconcile; 00 `errors` |
| I09 | stop agent, pause dispatch, revoke grant, cancel run are different actions | 04 / 05 `cancel run · NOT_AVAILABLE`; task controls |
| I10 | header / chat / Results agree on run, lane, revision, CTA condition | VD-V50-X-3; 05 §3 step 1 |
| I11 | source / data / pins / runtime change makes dependants stale, never rewrites old runs | 03 `recover` `source changed`; 02 `pv_* stale` |
| I12 | valid source registers DRAFT before evidence | 03 `Review registration`; 06 `Register 1.2.0` |
| I13 | numbers carry source refs; absence keeps its meaning | C06 cells `PENDING_RUN_EVIDENCE` / `NOT_PUBLISHED`; `<value>` |
| I14 | a decision never proves a hypothesis | 06 `agent` (`Accept decision` changes direction only) |
| I15 | AI and manual jobs share the resource authority | 04 `quota`; 03_BE item 26 |
| I16 | designer is free on layout, not on identity, time, units, provenance, permission | 01_IA §19.5; v0.5 §10 creative direction |

### 16.7 Authority matrix and the do-not list (guide §2.2, §1.2): pointers

The authority matrix (data snapshot, artifact service, registry, Research admission, QuantBT evidence, orchestration, research metadata, resolver, Execution Loop) is reproduced per field in every spec §6 (`authority` column) and per capability in `03_BACKEND_DEPENDENCIES.md` §6. The do-not list of guide §1.2 (no standalone chatbot, no second financial kernel, no copied WFO / Run / Evidence screens, no service account impersonating the user, no live execution, no change to the protected Delta kernel, no copied chart product) is the pack's clean-room rule set (`00_README.md` §4, CLAUDE.md rule 6); each item maps to a non-goal in the specs §1.

V1.1 pointer: owner per module is V11 §2.1; the backlog owner per item is `upgrade/ai_native_loop/implementation/OWNERSHIP_AND_GAPS.md`.

### 16.8 Unknown enum values (guide §26.3)

A read-only client that meets an enum value it does not know keeps the raw value, shows it as `<value> · not supported by this client`, and never maps it to a completed or healthy state. The hi-fi draws no such case; the rule binds the FE shell (04_PORTAL_WIRING §8.4, 05_ACCEPTANCE §7).

## 17. State axes and shared projection (guide §5)

### 17.1 Nine axes, never one enum (§5.1)

AI Native enums do **not** replace native Research values (`NOT_PUBLISHED`, `PENDING_*`, claim family, run statuses); a wrapper keeps the raw status / reason beside the UI summary (§11.6). `UNBOUND` means nothing is selected; once a run exists and its evidence is `PENDING_RUN_EVIDENCE`, the state is never `UNBOUND` again (VD-V50-X-1).

| Axis | Values (guide §5.1) | Authority | Screens that show it (spec section 4) |
|---|---|---|---|
| Task | `IDLE`, `RUNNING`, `WAITING_INPUT`, `WAITING_APPROVAL`, `WAITING_RESOURCE`, `PAUSED`, `STOPPED`, `COMPLETED`, `FAILED` | task service | 00 (Resume rows), 01–06 (Activity, header chip) |
| Draft validation | `NOT_CHECKED`, `CHECKING`, `PASS`, `FAIL`, `STALE` | receipt + source digest | 03 (primary); 01 and 02 (`NOT_CHECKED` once a workspace draft exists); 04 (receipt from 03); 06 (child draft) |
| Plan | `DRAFT`, `INCOMPLETE`, `READY_TO_APPROVE`, `SUPERSEDED`, `CLOSED` | compiler | 04 (primary); 00 (counts in a Resume row) |
| Approval effective | `NONE`, `VALID`, `EXPIRED`, `REVOKED`, `SCOPE_MISMATCH`, `AUTH_REQUIRED` | policy / permit service | 04 (primary; history kept apart, RV45-05); 00 rows; 01 and 06 (`NONE`) |
| Node | `PLANNED`, `READY`, `WAITING_RESOURCE`, `DISPATCHING`, `OUTCOME_UNKNOWN`, `ADMITTED`, `REUSED`, `SKIPPED`, `FAILED_BEFORE_ADMISSION` | orchestrator + admission receipt | 04 (primary); 05 (selected node); 00 (counts) |
| Run state | the Research schema, never re-mapped in prose | canonical Research run | 04, 05; 00 rows |
| Evidence readiness | `UNBOUND`, `PENDING`, `AVAILABLE`, `PARTIAL`, `UNAVAILABLE_IN_LANE`, `SOURCE_CONFLICT` | projection with the native absence / reason | 05 (primary); 04 (selected node); 06 (parent / child); 01, 02, 03 (`UNBOUND`) |
| Review | `NOT_REQUESTED`, `WAITING_EVIDENCE`, `GENERATING`, `READY`, `FAILED_PROVIDER`, `STALE` | review service | 05 (primary); 04 (selected node); 00 rows |
| Proposal | `PROPOSED`, `ACCEPTED`, `REJECTED`, `STALE`, `SUPERSEDED` | artifact / decision service | 01 (brief, hypothesis; VD-V50-01-4), 02, 03, 04 (Experiment card), 05, 06 |

Screen-specific axes kept beside the nine (not merged into them): native gate state and registration (03, 06), comparability (03, 04), assessment and decision kind (05, 06; guide §17.4).

### 17.2 Session snapshot fields the hi-fi consumes (§5.2)

One read model per `session_id + view_context_id` (`[UPGRADE]` `GET /sessions/{sid}/snapshot`, fixture shape C05):
- `snapshot_revision`, `event_cursor`, `server_time_utc_ms`, `observed_at_utc_ms`;
- current context refs; the selected task / experiment / plan / node / run / lane / revision;
- the axis states of §17.1 and counts grouped explicitly (§6.5: planned, reused, admitted new runs, not started, skipped);
- `available_actions[]` computed from permission + current preconditions, each with a typed `disabled_reason`;
- `artifact_refs`, typed counters and `pending_attention[]`.

The snapshot is a projection of the authorities' facts, **not a second authority**. When upstream is late the UI shows `as_of` / sync pending instead of guessing completion. A Results panel may be pinned to another run, but then it says so ("Pinned to run …", guide wording, drawn in 05 `recover` since v5.0 P2 (dock `Pinned to run run_p17_probe_7f2a · A w1`)).

V1.1: each event carries `event_id`, scope, sequence and schema version; V11 §8.3.

### 17.3 `ActionAffordance` (§5.3)

Fields: `action_id`, `target_ref`, `context_revision`, `enabled`, `reason_code`, `required_inputs`, `approval_requirement`, `effect_class`, `cost_summary`, `navigation_target?`. The label is presentation; dispatch goes by `action_id` through an allowlist. A header CTA and a card button that open the same action call the same mutation with the same preconditions. `enabled` in the snapshot is not a licence to skip the backend check. Each spec's section 5 lists its actions in these terms.

### 17.4 Invalidation (§5.4)

| Change | Becomes stale | Stays |
|---|---|---|
| source bytes | validation / preview of the old revision; proposals on the old base | old runs / evidence; old artifacts stay readable |
| pins / data / window | preview, comparability, unapproved plan that depend on the inputs | source revision if the file is unchanged |
| runtime / recipe / cost | plan execution digest; validation where it depends on them | unrelated worker assignment |
| colour / width / pane only | chart scene revision | source, gate receipt, plan compute, run |
| grant revoked / expired | dispatch that has not started | admitted runs and still-valid read access |
| evidence lane / revision | a finding bound to another lane / revision goes stale or opens its own scope | the original finding keeps its provenance |
| ACL revoked | new reads, model context, exports; cache blocked by permission | minimal audit under retention, no leak through summaries |

### 17.5 One selected scope: header, chat, Results, Activity (RV45-01)

Rule (RV45-01, invariant I10): the header status chip, the chat cards, the Results / dock panel and the Activity list read **one** selected scope from the same snapshot revision; they never disagree on run, lane, revision or CTA condition. The header chip repeats the last Activity row and each chip label belongs to one axis (`awaiting approval` only for Approval, `review ready` only for Review; VD-V50-X-3). Every card that does work answers in words: what it is doing, what really happened, the next valid step (§5.5); one "Ready" chip never means preview ready, ready to approve and evidence ready at once.

Where each screen states its selectors and the divergences of the v4.5 html: `docs/screens/00_loop_map.md` §4 · `01_start_research.md` §4 · `02_write_indicator.md` §4 · `03_refine_candidate.md` §4 · `04_verify_with_quantbt.md` §4 · `05_read_results.md` §4 · `06_next_version.md` §4.2. Acceptance: UXB-T013 / T014 rows in each section 11.

## 18. Action catalog (guide §7)

### 18.1 Permission by effect, not by screen (§7.1)

| Effect class | Ask | Build | Extra conditions |
|---|---|---|---|
| CHAT / READ_AUTHORIZED | yes | yes | source ACL, cutoff, provider egress |
| ANALYZE_BOUNDED | yes, within the granted permission / quota | yes | analysis profile; data binding when needed |
| PREVIEW_CANDIDATE | may view a sandbox proposal | yes | bounded E2; never mutates the accepted source |
| PROPOSE_CHANGE | may suggest a change | may create a structured proposal | never applies just because the mode is Build |
| APPLY_WORKSPACE | through an explicit action / switch to Build with consent | yes when approved | expected revision + source / plot digests |
| REGISTER_DRAFT | through a user action with a clear registration scope | same | Import gates, registry permission |
| PREPARE_EXPERIMENT | yes | yes | a draft plan may lack bindings; no economic compute yet |
| APPROVE / DISPATCH | never self-granted by the model | never self-granted by the model | manifest / ACL / budget / grant still valid |
| ACCEPT_DECISION | by an actor with permission | same | expected profile revision; claims unchanged |
| EXPORT / NEW_PROVIDER | never automatic | never automatic | egress / ACL; may need its own approval |
| ACTIVATE / PUBLISH / BROKER_WRITE | not in the core agent tool catalog | no | existing human / authority flow |

The mode button describes how the agent works; the API still checks everything. A read already granted does not ask "Allow" again, and one chat consent is never a blanket permission (§7.1).

### 18.2 Minimum operations and the screens whose section 5 uses them (§7.2)

| UI action (guide label) | Operation | Effect and receipt | Spec section 5 |
|---|---|---|---|
| Send | `conversation.send` | turn / task receipt; never runs outside scope | 01, 02, 03, 04, 05 |
| Pin / Unpin | `context.update` | context revision; an older task is not retargeted | 01, 02, 04, 05 |
| Analyze this | `analysis.execute` | analysis revision + usage | 01–06 |
| Find similar / counterexamples | `market.find_episodes` | query / selection manifest + coverage | 01–06 |
| Plot / Preview | `preview.request` | preview receipt on the exact binding | 02, 03 |
| Apply / Undo | `proposal.apply` / `draft.restore` | new checkpoint; CAS | 02, 03 (`draft.restore`: 02) |
| Check candidate | `authoring.validate` | native parse / gate refs + E2 test refs | 03, 06 |
| Register DRAFT | `alpha.register_draft` | canonical Import receipt / version | 03, 04, 06 |
| Prepare experiment | `experiments.prepare` | draft / ready plan; no preflight by default | 01–06 |
| Approve & queue | `experiments.approve` | approval + dispatch intent; no fake run | 01, 02, 03 (disabled there), 04 |
| Review remaining work | `experiments.prepare_remaining` | revision / scope for nodes not admitted | 04 (naming vs `experiments.review_remaining` + `experiments.dispatch_remaining`: VD-V50-04-2, CODEX) · **V1.1:** action id chosen by thanhvuong, VD-V50-04-2 T closes |
| Reconcile submission | `commands.reconcile` | canonical lookup; never a new intent | 04 |
| Retry review | `reviews.request` | review attempt; zero new QuantBT runs | 05 |
| Accept decision | `decisions.accept` | profile / decision revision | 06 |
| Open evidence / replay | `navigation.resolve` | authorized target + context | 00–06 |
| Export capsule | `capsules.prepare_export` | manifest / redaction / egress receipt | 06 |

Operations the specs also use, from the §11.2 families: `proposal.reject` (02, 03), `tasks.control` (04, 05; the Activity controls of 01–06), `research.cancel_run` (04, 05; typed `NOT_AVAILABLE`), `POST /observations` (01–06, Save observation / lesson), `POST /assessments` (05), `POST /decisions` (06). Tool names in Actions titles and drawer titles follow this table in P2 (VD-V50-X-8).

### 18.3 Five controls of running work (§7.3) and the hi-fi Activity controls

The hi-fi draws the controls row `Stop agent` · `Pause` · `Steer` · `Resume` · `Branch` in the Activity tab of the `agent` / `recover` fixture views (v4.0; v3.2 added `Stop agent` / `Resume` on every view), plus `cancel run` `NOT_AVAILABLE` `Run Progress only` (on 03 / 04 `NOT_AVAILABLE` sits in its own span).

| Guide control | Required effect (§7.3) | Hi-fi control | Mock |
|---|---|---|---|
| Stop agent | stops generation and new tool planning of the task; usage already spent may still be reported; never cancels an admitted run or analysis without its own contract | `Stop agent` (04 `running` title: the run keeps running, cancel only from Run Progress) | MATCHES (04-A20) |
| Pause dispatch | blocks children not yet admitted at the authority; the current run continues; shows a backend acknowledgement, not a local flag | `Pause` | label only; acknowledgement ABSENT (P2) |
| Steer | a new instruction / plan proposal for the part not yet run; never edits an admitted child; compute-affecting scope needs a new approval | `Steer` | label only; ABSENT beyond the button |
| Resume | re-checks ACL, expiry, version, budget and unknown outcomes; never auto-approves new work | `Resume` | label only |
| Branch | new context / source / proposal branch with provenance and exposure; never clones an active grant or duplicates a running task | `Branch` (v4.0 title: exposure carried) | label only; exposure wording per VD-V50-X-4 |
| Cancel run | available only when the Research authority has a checked cancellation contract; Stop agent is never relabelled Cancel | `cancel run` · `NOT_AVAILABLE` · `Run Progress only` | MATCHES; NOT_ENABLED in §20 (no contract; `03_BACKEND_DEPENDENCIES.md` §5) |

## 19. Frontend shell contract (guide §8)

### 19.1 One workspace shell, stores mapped onto the hi-fi zones (§8.1)

Screens 00–06 are configurations / focuses of one shell (context header, navigation, conversation, activity, context / details, source / artifact viewer, selected-work status). The table names logical responsibilities, not framework files.

| Store / component | Owns | Never owns | Hi-fi zone that renders it |
|---|---|---|---|
| `ResearchWorkspaceStore` | snapshot, selected scope, versioned refs | canonical run lifecycle | header rows 1–2 (identity line, route chip, status chip), Context tab, Details drawer `binding` |
| `ConversationStore` | turns, streaming partial text, unsent composer | dispatch permission, approval validity | agent column Conversation, composer + context chips, `Expand` overlay |
| `ArtifactStore` | source revisions, proposals, analysis / evidence refs | recomputing a metric from the chart | dock (Source, Inputs, Problems, Plots, Console, QuantBT Results), proposal cards, Details `receipts` |
| `ExperimentStore` | plan / node projections from the backend | counting states from chat sentences | 04 plan card and Budget summary, node rows in Activity, 05 node / run rows |
| `ViewStateStore` | focus, resize, panes, scroll, theme | changing approved runtime / pins | left rail (Layers / Tools), pane sizes, agent / dock tabs, overlays open or closed; the `demo:` switcher is a fixture device, not view state |
| `ActionDispatcher` | typed API calls with idempotency / preconditions | actions built from arbitrary model JSON | header CTA, card buttons, composer `+` Actions popover, dock toolbar, Activity controls |
| `ChartAdapter` | rendering scene / series, emitting selections | executing source code, inferring fills | chart column (toolbar, legend, drawing rail, range bar, inspector) |
| `NavigationResolver` | context-aware target + return path | links invented from source text | step strip, breadcrumb, `open ›` links, `Next:` line targets, Journey cards |

Query / cache keys carry the workspace and the needed scope; a late response for alpha A never paints into alpha B; the frontend checks `request_context_revision` before applying (UXB-T009).

### 19.2 Where each state lives (§8.2)

| State | Stored in | On reload |
|---|---|---|
| conversation, task, draft checkpoint, proposal, plan, grant, receipts, decisions | backend | read again by identity |
| shared / resumable view context | small backend metadata | resolve + ACL again |
| unsent composer, source buffer not yet checkpointed | local per session / branch / user, with an unsaved indicator | restored locally if policy allows; never treated as persisted |
| panel widths, selected tab, theme | user preferences / local | no effect on compute |
| pending HTTP request | frontend transient + server command receipt | ask by identity; never a blind new POST |
| partial provider stream | UI transient + a suitable checkpoint | finish or regenerate the attempt; tool side effects follow receipts |

Opening / closing Details creates no manifest and no compute. Autosave is debounced and CAS, shown as "Saved / Saving / Unsaved" (guide words, not drawn).

### 19.3 Navigation resolver (§8.3)

The resolver input, allowlisted target keys, `return_context_ref`, entry actions and the rule "card AVAILABLE vs action `requires_run`" are in `04_PORTAL_WIRING.md` §8.1–§8.6 (VD-V50-X-11 asks Bobby and codex for the descriptor change). Browser Back never re-dispatches a mutation; a GET never creates a task or job.

V1.1: the resolver is AI Native and built by thanhvuong; entry actions inside QuantBT screens are a Bobby patch, V11 §4.2.

### 19.4 Error and interaction contract (§8.4)

- Every action error says what persisted and what did not, a short reason and the next valid action; the raw reason code is in Details.
- A disabled action has an inline, accessible reason, not only a mouse tooltip (VD-V50-X-2; the v4.5 html keeps reasons in `title`, DIVERGES, P2).
- Optimistic UI only for view preferences or metadata with a clear rollback. **Never optimistic** `APPROVED`, `REGISTERED`, `ADMITTED`, `EVIDENCE_AVAILABLE`. A double click locks the button on the pending command; backend idempotency stays mandatory.
- Focus conversation has the composer, the context chips and a way back to the previous layout (RV45-07, VD-V50-X-5).
- No hard cap on messages / cards from the hi-fi word budget (VD-V50-X-6); virtualisation, pagination and expand keep performance. Activity is observable work, not a transcript of internal reasoning.

### 19.5 Accessibility and layout (§8.5)

- Check desktop at 1280 / 1440 / 1680 px with real fonts / dependencies, sensible zoom and keyboard; when narrow, keep the action and the composer, collapse the rail / layers or switch to a drawer; checking body `scrollWidth` alone is not enough.
- Meaningful normal text ≥ 4.5:1, large text ≥ 3:1; inactive controls and decoration are exceptions. Colour alone never distinguishes preview / evidence / stale. Charts have a text alternative and a keyboard inspector.
- In this pack: `ink-mute` is not used for meaningful text (VD-V50-X-10, P2); the token value itself stays VD-V43-X-1 with Bobby. The v4.3 facts (landmarks, dialogs, focus) are in §15; VD-V43-X-2 (tablet) and VD-V43-X-3 (headings) stay open.

### 19.6 Traceability from screen to test, V1.1

Every drawn label is traced along one chain, V11 §6.2. The rows live in `upgrade/ai_native_loop/implementation/ACTION_TRACEABILITY.md`; this table names the source of each link.

| Link | Source of truth |
|---|---|
| screen + fixture view + label | the html fixture view and the spec section 8.4 copy inventory |
| spec action | spec section 5 of the screen |
| `action_id` | §18.2 of this file and the spec section 5 `action_id` column |
| FE handler | the `ActionDispatcher` of §19.1, one handler per `action_id` |
| backend operation | `03_BACKEND_DEPENDENCIES.md` §6 row and the openapi operation at the baseline |
| test | spec section 11 id, `05_ACCEPTANCE.md` §1 UXB id and §10 runtime row |

### 19.7 Card availability is not action availability, V1.1

A card that is `AVAILABLE` is navigation only; `requires_run` and `requires_alpha` are evaluated per action, never per card. Cold entry is REQUIRED_BY_V11 §16.3. The per-card detail stays in `04_PORTAL_WIRING.md` §8.5.

## 20. Coverage ladder (guide §25.4)

The current coverage view (v5.0). It replaces "drawn or not" (§13, §14) with the ladder SPECIFIED → CONTRACT_DEFINED → MOCKED → IMPLEMENTED → INTEGRATION_TESTED → QUALIFIED, plus NOT_ENABLED for an optional or switched-off capability. One row per capability, taken from the section 11 rows of the seven specs and from AN-BE-01…10 (guide §9.2). Every reached level names its evidence; an unreached level reads `none`.

Rules (RULES item 3, guide §1.4):
- **SPECIFIED** = the guide v1.1 section that requires it + the spec sections that state it.
- **CONTRACT_DEFINED** only where guide §27 gives a fixture shape (C01–C08); the fixture is illustrative, not a run.
- **MOCKED** = the html draws the required behaviour (v5.0 P2 html; before P2 the v4.5 html): `yes` when the spec rows are MATCHES, `partial` when some are MATCHES / partial and others DIVERGES / ABSENT; `no` when every row is DIVERGES or ABSENT (the html shows older behaviour or nothing). v5.0 P2 (2026-10-16): the MOCKED cell of 24 rows was recomputed from the P2 spec section 11 mock columns (rows marked `(P2)`; 55 acceptance rows moved to MATCHES / partial, none moved down); the sha table below is the P2 html. Html sha256 (16 hex, v5.0 P2 html; the v4.5 html at `839d7da` was H00 `c4e0448f6ea7626b` · H01 `1c5a6335cc4f5359` · H02 `5c45effa56815e74` · H03 `04310e77002206b5` · H04 `f0983fcf8847d549` · H05 `e9262baf9c366e88` · H06 `2d9069ab8f6a9c39`): H00 `03f6a4f10d3b6934` · H01 `5d626cd4c3c28c97` · H02 `073a75c15c3e62cd` · H03 `bad3e4147de9ffa9` · H04 `9bf972e9129a9e43` · H05 `501a61146d239913` · H06 `cf2df68cb29946d2`. Acceptance ids `NN-A..` are the guide-derived rows of each spec's section 11.
- **IMPLEMENTED, INTEGRATION_TESTED, QUALIFIED**: none for every row; a mock is never promoted (guide §1.4, §26.5).

| Id | Capability (guide §) | AN-BE | SPECIFIED | CONTRACT_DEFINED | MOCKED | IMPLEMENTED | INTEGRATION_TESTED | QUALIFIED | NOT_ENABLED | Evidence ref | Owner V1.1 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| CL-01 | Open chat without alpha, data or run (I01, §6.2, §11.4) | 05, 09 | §6.2; 01 §5, 02 §2 | C02 | yes · H01 · 01-A02 | none | none | none | no | none | T |
| CL-02 | E1 candle analysis without an alpha (RV45-02, §15.2–15.3, VS-A) | 01, 06, 09 | §6.2, §6.3, §15; 01 §3, 02 §3 | C02 | yes · H01 · H02 · 01-A01, 02-A05, 02-A26 (VD-V50-02-2) (P2) | none | none | none | no | none | T |
| CL-03 | E1 formula analysis without market data (§11.4) | 09 | §11.4; 01-A03, 02-A04 | none | no · ABSENT | none | none | none | no | none | T |
| CL-04 | Bounded sandbox: limits, egress block, timeout, truncation, rerun (§15.1, §19.3) | 09 (01 bounded validation) | §15.1–15.2; 02 §9 | none | yes · H02 · 02-A25 (in copy) | none | none | none | no | none | T |
| CL-05 | Episodes and event study with censored / overlapping counts (§15.4) | 06 | §15.4; 02 §6 | none | yes · H02 · 02-A22 | none | none | none | no | none | T |
| CL-06 | Context pins independent; context revision; running task not retargeted (§6.2) | 09 | §6.2; 01 §5 | none | yes · H01 · 01-A06 (P2) | none | none | none | no | none | T |
| CL-07 | Workspace draft from blank / template with provenance, never shown as registry `DRAFT` (§4.1, §6.2) | 09 | §4.1, §6.2; 01 §5 | C01 (`SourceRef`) | yes · H01 · 01-A07 (P2) | none | none | none | no | none | T |
| CL-08 | Save brief with CAS (§6.2) | 09 (no §11.2 family, VD-V50-01-3) | §6.2; 01 §5 | none | no · 01-A08 ABSENT | none | none | none | no | none | T |
| CL-09 | Focus conversation with composer and context chips (RV45-07, §8.4) | frontend | §8.4; 01–06 §8 | none | yes · H01 · H02 · H05 · H06 · 01-A09, 02-A08, 05-A06, 06-A15 (VD-V50-X-5) (P2) | none | none | none | no | none | T |
| CL-10 | Provider failure keeps the turn; retry is a new attempt; no tool repeated (§16.5, §20, VS-F) | 09 | §20, §22.6; 01 §9, 02 §9 | C08 | partial · H01 · 01-A10 partial (T056 drawn, T057 not; P3) | none | none | none | no | none | T (+P) |
| CL-11 | Provider egress policy; no unauthorised fallback (§21.2) | 05 | §21.2; 01 §9 | none | no · 01-A11 ABSENT | none | none | none | no | none | T (+P) |
| CL-12 | Late response after a context switch never paints into another alpha (§8.1) | frontend, 05 | §8.1; 01-A12, 02-A09, 03-A05 | none | no · ABSENT | none | none | none | no | none | T |
| CL-13 | Strict command envelope: unknown fields rejected, decimals as strings, large ids exact (§4.4, §11.3) | all `[UPGRADE]` families | §11.3; 01-A13, 02-A19, 03-A18 | C02 | no · ABSENT | none | none | none | no | none | T |
| CL-14 | Proposal → atomic Apply (source + plot binding), Reject, Undo as restore checkpoint, CAS (§6.3) | 07, 09 | §6.3; 02 §5, 03 §5 | none | partial · H02 · 02-A13 partial, 02-A15, 02-A14 ABSENT, 03-A10 ABSENT (VD-V50-02-1, 02-4, 02-5) (P2) | none | none | none | no | none | T |
| CL-15 | Same-loader preview; parity with the engine; `close[:-1]` slice; pan invariance (§6.3, §18.4) | 01, 06 | §6.3; 02 §5, 03 §5 | none | partial · H02 · 02-A01 (fixture JS port); H03 · 03-A21 (in copy); 02-A23 DIVERGES | none | none | none | no | none | T |
| CL-16 | Chart scene / patch: style change keeps digests; marker time kept; threshold drag writes nothing; no executable patch (§18.1–18.3) | 07 | §18.1–18.3; 02 §8.1 | none | no · 02-A20, 02-A24, 04-A11 ABSENT | none | none | none | no | none | T |
| CL-17 | Registered version read-only; editing it opens a branch | Import `[BASELINE]` | §6.3, §6.4; 02 §2, 03 §2, 06 §5 | none | yes · H02 · 02-A16; H03 · 03-A11; H06 · 06-A06 | none | none | none | no | none | T (+Q) |
| CL-18 | Stale by dependency when source / data / pins change (§5.4) | 01, 09 | §5.4; 02 §4, 03 §4 | none | partial · H03 · 03-A12 (`recover`); 02-A17 ABSENT | none | none | none | no | none | T |
| CL-19 | Check candidate: native gate receipt, gate order from the receipt, local advisory kept apart (§6.4, §14.1) | 01, Import `[BASELINE]` | §6.4; 03 §5 | none | yes · H03 · 03-A09 (VD-V50-03-2, 03-3) (P2) | none | none | none | no | none | T (+Q) |
| CL-20 | E2 validation, parity and preserved-definition receipts with scope / tolerance (§15.5, VS-B) | 01 | §15.5, §22.2; 03 §5, §6 | none | partial · H03 · 03-A22, 03-A01 ABSENT (VD-V50-03-4) (P2) | none | none | none | no | none | T |
| CL-21 | Register DRAFT before evidence; already-registered bytes resolve to the canonical version; native semver reasons (I12, RV45-04) | Import `[BASELINE]` + facade | §6.4, §6.7, §14.1; 03 §5, 06 §5 | none | partial · H03 · H04 · H06 · 04-A01, 03-A14, 03-A15 partial, 06-A02, 06-A07, 03-A13 ABSENT, 03-A16 ABSENT (P2) | none | none | none | no | none | T (+Q) |
| CL-22 | Comparability with a difference list; `CONFOUNDED` (§12.4) | 02, 10 | §12.4; 03 §6, 04 §6 | C03 | partial · H03 · 03-A19 (`recover`); 04-A12 ABSENT | none | none | none | no | none | T |
| CL-23 | Experiment compiler: finite plan, `INCOMPLETE` vs `READY_TO_APPROVE`, new revision on scope change (§12.1–12.3) | 02, 09 | §12; 04 §4, §5 | C03 | partial · H04 · 04-A10, 04-A11 ABSENT (P2) | none | none | none | no | none | T |
| CL-24 | One approval bound to the plan digest; approve is not an admitted run (I06, RV45-05, §13.1) | 09 | §13.1; 04 §5 | C04, C08 | yes · H04 · 04-A02 (P2) | none | none | none | no | none | T |
| CL-25 | Command dedupe at the run authority; reconcile an unknown submit; deliberate rerun is a new intent (§13.2–13.4) | 02, 09 | §13.2–13.4, §14.6; 04 §5, §9 | C05, C08 | partial · H04 · 04-A15 partial, 04-A03, 04-A17, 04-A14 ABSENT, 04-A18 ABSENT (P2) | none | none | none | no | none | T (+Q) |
| CL-26 | Grant expiry beside an admitted run; remaining work re-planned (§13.1, §6.5) | 09 | §6.5, §13.1; 04 §4 | C05 | partial · H04 · 04-A05, 04-A16 partial (P2) | none | none | none | no | none | T |
| CL-27 | Canonical node counts; reused runs never double-counted (§6.5, §12.5) | 02, 10 | §6.5, §12.5; 04 §4, 05 §6 | C03, C05 | partial · H04 · H05 · 04-A13, 05-A04, 05-A17, 06-A11 ABSENT (P2) | none | none | none | no | none | T |
| CL-28 | Shared resource governor: quota, waiting for resource, manual + AI contention (§19.1–19.4) | 09 | §19; 04 §9 | none | partial · H04 `quota` / `recover` labels; 04-A22 ABSENT | none | none | none | no | none | T (+Q) |
| CL-29 | Session snapshot + SSE: refresh keeps one session; ordered, deduplicated events (§10.5) | 09 | §10.5, §11.2; 00 §4, 04 §7 | C05 | no · 00-A03, 04-A07, 04-A19 ABSENT | none | none | none | no | none | T |
| CL-30 | One projection per selected scope; pinned panel labelled (RV45-01, I10, §5.2) | 09 | §5.2; every spec §4 | C05 | yes · H00 · H02 · H03 · H04 · H05 · H06 · 02-A11, 03-A07, 04-A08, 05-A08, 06-A14, 00-A07 (VD-V50-X-3) (P2) | none | none | none | no | none | T |
| CL-31 | Task controls with backend acknowledgement; Stop agent leaves the run running (I09, §7.3) | 09 | §7.3; 04 §5, 05 §5 | none | partial · H04 · 04-A20; controls drawn without acknowledgement (§18.3) | none | none | none | no | none | T |
| CL-32 | Cancel run (§7.3) | Research authority | §7.3; 04 §5 | none | yes · H04 typed `NOT_AVAILABLE` | none | none | none | yes · no cancellation contract (03_BE §5) | none | Q |
| CL-33 | Evidence read: typed value union, lanes never combined, windows ≠ folds, `TRADE_COUNT` not fills, no unsourced numbers (§6.6, §14.4) | 08 | §6.6, §14.4; 05 §6 | C06 | yes · H05 · 05-A02, 05-A12, 05-A14, 05-A01, 05-A13 (P2) | none | none | none | no | none | T (+Q) |
| CL-34 | Complete readout with available evidence, possibly INCONCLUSIVE (VS-D) | 08, 10 | §22.4; 05 §3 | C06 | yes · H05 · 05-A18 (VD-V50-05-1) (P2) | none | none | none | no | none | T (+Q) |
| CL-35 | Review attempt / retry with zero new runs; terminal run with pending evidence stays bound (§7.2, §12.2) | 09 | §7.2; 05 §5 | C05, C08 | yes · H05 · 05-A10, 05-A11, 05-A20; H04 · 04-A21 partial | none | none | none | no | none | T (+P) |
| CL-36 | Observation ≠ assessment ≠ decision; pending evidence saves no relation; deprioritise ≠ reject (RV45-03, §17.4) | 10 | §17.4; 05 §4, 06 §4 | C07 | partial · H05 · H06 · 05-A03, 05-A15, 06-A03, 06-A08 ABSENT (VD-V50-06-2, 06-3) (P2) | none | none | none | no | none | T |
| CL-37 | Accept decision against the expected profile revision; supersede on accept; concurrent decisions CAS (§17.3, §17.5) | 10 | §17.3–17.5; 06 §5 | C07 | partial · H06 `dc_0003` supersedes `dc_0002` on accept (VD-V44-06-1); 06-A09 ABSENT | none | none | none | no | none | T |
| CL-38 | Retrieval with ACL / cutoff before the model; top-k marked `PARTIAL` (§17.1–17.2) | 10 | §17.1–17.2; 05 §7 | none | no · 05-A16 ABSENT | none | none | none | no | none | T |
| CL-39 | Exposure ledger per evaluation unit, inherited on branch (§17.6, VS-G) | 10 | §17.6, §22.7; 06 §6 | none | yes · H06 · 06-A04, 06-A18 (VD-V50-X-4) (P2) | none | none | none | no | none | T |
| CL-40 | Source-only next draft with provenance; post-register goes straight to 04 (§6.7) | 09, Import | §6.7; 06 §3, 03 §10, 04 §2 | none | partial · H03 · H06 · 06-A05, 03-A04, 06-A01, 04-A06 ABSENT (VD-V50-06-5) (P2) | none | none | none | no | none | T (+Q) |
| CL-41 | Research parent ≠ registry `supersedes` (§4.2) | 10 | §4.2; 06 §6 | none | partial · H06 · 06-A10 (`derived_from_source`; stems untyped) | none | none | none | no | none | T |
| CL-42 | Capsule export: refs only, ACL / egress / redaction receipt (§17.8) | 10 | §17.8; 06 §5 | none | yes · H06 · 06-A12 (P2) | none | none | none | no | none | T |
| CL-43 | Loop Map Resume / landing read model; empty state; other workspaces hidden (§6.1) | 09 (no §11.2 family, VD-V50-00-1) | §6.1; 00 §3, §6 | none | partial · H00 · 00-A03 ABSENT, 00-A04 ABSENT, 00-A07, 00-A11 (P2) | none | none | none | no | none | T |
| CL-44 | Opening a screen (GET) creates nothing (§8.3) | frontend | §8.3; 00 §5 | none | yes · H00 · 00-A02 (static) | none | none | none | no | none | T |
| CL-45 | Capability scope: a closed capability blocks only its action; E1 read and imported execution shown apart (§4.3, §15.3) | 03, 06 | §4.3, §6.1, §15.3; 00 §3, 01 §6 | none | yes · H00 · H01 · 00-A06, 01-A15 (VD-V50-01-1) (P2) | none | none | none | no | none | T |
| CL-46 | Context-aware navigation resolver: allowlist, return context, Portal entry actions (§8.3, §14.5, VS-E) | 05, 09 | §8.3, §14.5; `04_PORTAL_WIRING.md` §8; every spec §10 | none | partial · H00 · 00-A08, 00-A09 ABSENT, 02-A10 ABSENT, 03-A06 ABSENT, 05-A07 ABSENT, 05-A19 ABSENT (P2) | none | none | none | no | none | T (+Q) |
| CL-47 | Authorized source read for editor and agent (§11.2 note, §14.6) | 05, 09 | §11.2, §14.6; 01–06 §7 | C01 (`SourceRef`) | partial · H01–H06 Source tab renders an in-file fixture string | none | none | none | no | none | Q (+T) |
| CL-48 | Authoring baseline guarded: `plots` rejected in output v1; crashed artifact never `READY` (§14.2) | 01, Import `[BASELINE]` | §14.2; 02-A18, 02-A19, 03-A17 | none | no · ABSENT | none | none | none | no | none | T (+Q) |
| CL-49 | Causal checks: prefix perturbation, higher-timeframe / timezone leakage (§15.5) | 01 | §15.5; 02-A21, 03-A20 | none | no · ABSENT | none | none | none | no | none | T |
| CL-50 | Accessibility: 1280 / 1440 / 1680, keyboard, inline disabled reasons, contrast 4.5:1 (§8.5) | frontend | §8.5; every spec §8.5 | none | partial · H00 · H01 · H06 · 04-A09 partial, 05-A09 partial, 00-A10, 01-A16, 02-A12 partial, 03-A08 partial, 06-A16 (VD-V50-X-2, X-10) (P2) | none | none | none | no | none | T |
| CL-51 | Detailed QuantBT event projection: markers, inspector, pagination (AN-BE-08) | 08 | §9.2, §14.1; 05 §6 | none | partial · H05 QuantBT layer group `proposed`, no markers | none | none | none | no | none | T (+Q) |
| CL-52 | Route expansion for imported alphas (AN-BE-03 `[OPTIONAL]`, OD-2) | 03 | §1.1, §9.2; 00 §3 | none | yes · H00 `capability` typed `PROFILE_NOT_OPENED` | none | none | none | yes · `[OPTIONAL]` (§1.1, §26.4) | none | Q |
| CL-53 | Approved helper library (AN-BE-04 `[OPTIONAL]`, OD-3) | 04 | §1.1, §9.2; 01–06 §8 (Library) | none | yes · H01–H06 `portal library · NOT_AVAILABLE` | none | none | none | yes · `[OPTIONAL]` | none | Q |
| CL-54 | Condition trace (AN-BE-07 optional trace) | 07 | §9.2, §18.1; 02 §6 | none | yes · H02 `condition trace · NOT_PUBLISHED` | none | none | none | yes · `[OPTIONAL]` | none | T |
| CL-55 | External MCP, delegated research and its grant (§21.3) | 05 | §1.1, §21.3; 04 §6 (drawer `grant`) | none | yes · H04 drawer `grant` `NOT_GRANTED`, `delegated research` `NOT_ENABLED` | none | none | none | yes · `[OPTIONAL]` | none | T (+Q) |
| CL-56 | Secondary model providers (§16.5, §26.1 flag) | 09 | §16.5, §26.1; 06 §5 | none | yes · H06 `Switch provider` disabled by policy | none | none | none | yes · feature flag off (§26.1) | none | T (+P) |
| CL-57 | TradingView / MCP chart scope (§18.5) | none | §18.5 | none | no · not drawn | none | none | none | yes · `[OPTIONAL]` | none | T |

Counts (57 rows; python over the cells; v5.0 P3 — P2 was MOCKED 46 = 25 yes · 21 partial, P1 MOCKED 29 = 13 yes · 16 partial): SPECIFIED 57 · CONTRACT_DEFINED 19 · MOCKED 46 (24 yes · 22 partial; P3 re-marked CL-10 partial after 01-A10 and left CL-25 partial after 04-A15; 11 rows not mocked: backend-only behaviour (strict envelope, egress policy, late-response guard, CAS, replay, quota ledger), the optional TradingView / MCP chart scope and the remaining ABSENT rows listed per row) · IMPLEMENTED 0 · INTEGRATION_TESTED 0 · QUALIFIED 0 · NOT_ENABLED 7 (cancel run + six optional capabilities). The capability-level ladder does not replace the per-test rows of each spec's section 11; it is their roll-up.

V1.1 columns: `Evidence ref` stays `none` and IMPLEMENTED / INTEGRATION_TESTED stay `none` until a runtime receipt exists; `Owner V1.1` follows the AN-BE column through `OWNERSHIP_AND_GAPS.md` §2 and items 24–27 of §3, provider rows CL-10, CL-11, CL-35 and CL-56 add `(+P)`: Q 3 · Q (+T) 1 · T 37 · T (+P) 4 · T (+Q) 12.
