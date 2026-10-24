# AI Native Loop — hi-fi pack (README, v2 "lean", v3 portal fit, v3.1 guide gaps, v3.2 workspace, v3.3 chart shell, v3.4 fixes, v3.5 Changes folded into Conversation, v3.6 example thread on 02, v4.0 agent experiment upgrade, v4.1 recover pass, v4.2 details pass, v4.3 accessibility pass, v4.4 cold-read review, v4.5 double-check, v5.0 guide v1.1 adoption)

> Hi-fi screens for the **AI Native Loop** guide §17 ("Nội dung cụ thể để agent thiết kế HiFi"): one research workspace drawn in eight states (§17.1), plus the secondary content of §17.2. The pack shows the journey from writing an indicator to verifying it with QuantBT. It contains no fabricated results and tags each backend gap `AN-BE-xx` in the docs.
>
> - Date: **2026-10-08**. v1 built and audited in the morning; **v2 "lean" revision** the same afternoon.
> - Why v2: the owner's feedback on v1 was *too much text; the main ideas and the flow are not clear*. v2 cuts every workspace screen to ≤ 380 visible words, moves all citations into the docs, and makes the flow one strip of six steps with one human decision per screen.
> - v3 (same day): `index.html` became the mounted Journey Map hub, each html got one flow specification, and the screens carry the real portal shell (§0).
> - v3.1 (same day): the guide §§11–18 gaps are drawn on 01–06 and a guide coverage matrix is added (§0, last paragraph).
> - v3.2 (same day): workspace picker, Layers / Tools, chip popovers, provider / policy, Stop / Resume, critic, `version_note` (§0).
> - v3.3 (same day): the chart shell (toolbar, drawing rail, legend, range bar, Library dialog) and fix X-2 (§0). Layout reference: Vuong's own QuantView project; tokens stay Fund Paper; no third-party chart UI code.
> - v3.4 (same day): four html leftovers fixed by Fable without a package: `Esc` closes every overlay on 01–06, one TF label set, 06 `@chart` popover from the live viewport, `SAME_CLOSE · inferred` on 01/02 (§0).
> - v3.5 (2026-10-09): the `Changes` agent tab is folded into Conversation on 01–06 at the owner's request (VD-V35-X-1): strip `Conversation · Activity · Context`, proposals stay as cards, one ledger row `changes · … · checkpoint · …` above `Next:`.

> - v3.6 (same day): 02 gains a demo tweak `example` that shows one worked thread, Ask answer → Build proposal card → `Apply change` → applied + checkpoint → `Undo`; 456 words, over the cap (VD-V36-02-1).
> - v4.0 (2026-10-12): every workspace screen 01–06 gains a demo tweak `agent` that draws one agent-experiment story from the upgrade guide V1 (hypothesis test, scratchpad analysis, experiment plan with one approval per batch, readout, decision proposal), plus two icon-only controls on every tweak (composer `+` Actions popover, `Expand` conversation); 00 gains the view `ladder` (compute ladder, F-codes, phases). Matrix in `01_IA_AND_WIRING.md` §14 (§0).
> - v4.1 (2026-10-13): recover pass. 01–06 gain a demo tweak `recover` that draws the thirteen upgrade guide V1 §19.5 error states on the same story (each grey chip says what ran, what did not and the next action), plus provenance, comparability differences, a 3 × 2 batch with reconcile and `Run the rest`, a `SKIPPED` node, superseded decisions and a redacted capsule; 00 gains the view `errors` (13-row table); composer chips `@hypothesis` / `@experiment`. Matrix re-graded in `01_IA_AND_WIRING.md` §14 (§0).
> - v4.2 (2026-10-13): details pass. In `agent` and `recover`, 01–06 gain a **Details drawer** (from `Details ›` in Context or `Receipts ›` in Activity) with the binding details, receipts by lane with read-only `open ›`, and the tools-called audit; 04 adds a `grant` section (shape only) and 06 an `evidence state` section. 02 `agent` Expand gains a context pack, an event study and a plot; 01 `agent` a `design candidate` pair; 04 header `Batch approved` / `Re-approve batch`; 05 `pair` `CONFOUNDED`; 06 `escalation`. No new tweak value (§0).
> - v4.3 (2026-10-13): accessibility pass (guide v0.4 §26.4). Nothing visible changed (no word, colour or layout). 00–06 chrome gains landmarks and a reduced-motion rule; on 01–06 the Details drawer, `Expand` and Library are modal dialogs that take focus and give it back, icon-only buttons are named, and the Activity list is `aria-live="polite"`. Table per §26.4 bullet in `01_IA_AND_WIRING.md` §15 (§0).
> - v4.4 (2026-10-13): cold-read review. Three cold reads (R1 01–03, R2 04–06, R3 cross-screen + docs) found 80 consistency issues; the html strings now agree across header, card, chip, Activity, `Next:` and drawer (04 `agent` approval drawn as given, 06 `dc_0003` supersedes on accept, 00 ladder E5 → 06, …). No new tweak, layout or hex. Decisions VD-V44-* in `03_BACKEND_DEPENDENCIES.md` §4.10 (§0).
> - v5.0 (2026-10-16, P1 docs): the pack adopts **guide v1.1** (UX + backend contract upgrade on top of the v4.5 bundle). The seven screen specs are rewritten on the twelve-section layout of guide §25.1 and are each the one current definition of their screen; the flow specs F00–F06 are merged into them and removed (history at git `839d7da`); coverage moves to the §25.4 ladder (`01_IA_AND_WIRING.md` §20); decisions VD-V50-* in `03_BACKEND_DEPENDENCIES.md` §3 / §4.11; Backend request v5.0 in `03_BACKEND_DEPENDENCIES.md` §7. The html 00–06, tokens and `support.js` are unchanged; `index.html` only links the screen specs instead of the flow specs (§0, §3).
> - v5.0 P2 (2026-10-16, html): the seven html files now draw the P2 items of `03_BACKEND_DEPENDENCIES.md` §4.11 (`drawn v5.0 P2`): 00 landing surface (Resume · Start a conversation · Discuss a run · Explore capabilities) with `empty` and `steps` views; 01 without a header CTA (selected-work chip, Pin on the brief card, `Analyze this` on data alone, blank draft); 02 Apply / Update chart split, `study` view, proposal `pp_0001`, Undo checkpoint; 03 `Check candidate` → `Review registration` → `Prepare experiment`, gate receipts, local advisory chip, parity `vt_0001`, `registered` view; 04 `intent` view, approval record vs effective authorization, `Review remaining work`; 05 `available` view, `WFO equity` / `decay` `NOT_APPLICABLE`, header chip from Activity; 06 Register confirmation dialog, `registered` / `source` views, `Activate` removed. Cross-screen: `fixture:` switcher, `UNBOUND`, inline disabled reasons, Expand composer + `Back to layout`, `@window`, §7.2 tool names, `ink-mute` off meaningful text, `#<view>` fragments. Chrome, tokens, hex sets and `support.js` unchanged. §12 entry "v5.0 P2"; coverage `01_IA_AND_WIRING.md` §20 (MOCKED 29 → 46).
> - v5.0 P4 (2026-10-16, hand-off): `docs/06_HANDOFF.md` — what is delivered, how to review in 30 minutes, the decision register for Bobby (every still-open OWNER / VISUAL item, deduped, with the default drawn), the codex index (Backend request items mapped to guide §11.2 families and §25.3 documents), the ANX-00…09 map (what the hi-fi hands each phase), the Reuse report v5.0, honest limits, digests and rollback. Html unchanged since P3 (artifact Version 10 stands); `index.html` links the two new docs. §12 entry "v5.0 P4".
> - v5.0 P3 (2026-10-16, acceptance): `docs/05_ACCEPTANCE.md` maps guide §23 UXB-T001…T100 (100 / 100 cited; MOCKED 26 · MOCK_PARTIAL 17 · MOCK_ABSENT 22 · NOT_APPLICABLE_HIFI 35), §23.8 RV45 → tests, §22 VS-A…G journeys (67 steps, 42 MOCKED), responsive 1280 / 1440 / 1680 (PASS at mock level after the fixes), contrast (no meaningful text below 4.47:1; two token items VD-V50-P3-1 / P3-2 for Bobby), accessibility and the §26.5 DoD; §24.1 phase report; verdict MOCK_ACCEPTED. Html fixes: header wraps below ~1440, chart toolbar scrolls (VD-V50-P3-3), footer labels in ink, 05 readout wrap, 03 `CONFOUNDED`, 06 `recover` agrees with 05, legend `aria-label`. §12 entry "v5.0 P3".
> - V1.1, 2026-10-22: ownership remap per handoff V1.1, no html change; read `upgrade/ai_native_loop/implementation/OWNERSHIP_AND_GAPS.md` after this file, §12.x V1.1.
> - Guide v1.1 (v5.0): `upgrade/ai_native_loop/AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` (2026-10-14, sha256 `be754e69b7a53935`, 26 196 words, 28 sections); it deepens upgrade guide V1 and keeps the positioning guide as the authoring base; precedence in §0 (v5.0 bullet).
> - Guide: `AI_NATIVE_LOOP_POSITIONING_AND_ALPHA_AUTHORING_GUIDE_vi.md` (base 2026-10-07, plus §§11–18 added 2026-10-08, all [ĐỀ XUẤT]).
> - Upgrade guide V1 (v4.0): `AI_NATIVE_LOOP_AGENT_EXPERIMENT_BACKEND_UPGRADE_V1_VI.md` (V1.0, 2026-10-12, sha256 `8a43835088762e85`, 15 192 words / 1 196 lines, all [ĐỀ XUẤT]); a supplement that does not replace the guide above.
> - Status: hi-fi for review, **not a frozen spec**. Committed on `docs/ai-native-loop-hifi` (local branch from `main` `3344aa8`, see VD-V50-X-12); push, PR and merge target are the owner's call.

## 0. v3 — index, flows, portal fit

- **`index.html` is the hub.** It is a static replica of the real QuantBT Journey Map (`/research/quantbt`, descriptor `quantbt_journey` revision 5, 8 phases, observed 2026-10-08) with the AI Native Loop mounted as the proposed phase `ai_native_loop` at ordinal 3 (PLAN-v3 D1). Real cards are static and show their real route in `title`; proposed cards are dashed, labelled `proposed`, and open the hi-fi html and its flow spec. No `support.js`, no runtime.
- **7 flows = 7 html = 7 specs** (v3; v5.0: the flow specs were merged into the screen specs and removed, history at `839d7da`). Mother flow F00 = `AI Native 00 Loop Map.dc.html`; child flows F01…F06 = screens 01…06. Each flow has one 12-section specification in `docs/flows/F0N_<slug>.md` (≤ 900 words). The flow ↔ screen ↔ journey card map is `01_IA_AND_WIRING.md` §12.
- **Portal shell mirrored.** On all 7 screens the topbar and rail mirror the real `header.portal-topbar` / `.portal-rail` (scanned 2026-10-08; generated by `tools/chrome.py`, which lives in the scratchpad, not in the pack; PLAN-v3 D5). Breadcrumb `Research / QuantBT Backtest / AI Native Loop / <Step>`; active nav `QuantBT Backtest`; the invented `AI Native Loop · HI-FI` nav item is gone because nav comes from the registry (D3).
- **Word budget scope.** ≤ 380 words, measured on `[data-portal-content]` and not on `body` (D6): `document.querySelector('[data-portal-content]').innerText.split(/\s+/).filter(Boolean).length`. The shell belongs to the portal, so it is not counted.
- **`index.html` is a hub, not a workbench screen.** The 380-word budget does not apply to it.
- **Portal fit.** `04_PORTAL_WIRING.md` holds the scan evidence, the mounting proposal (routes `/research/quantbt/ai-native[/start|/write|/refine|/verify|/read|/next]`, target_keys `ai_native_*`), the hand-offs to existing cards (D2), the decisions VD-W1…W10 and the Backend request for codex. Everything mounted is PROPOSED; nothing in the real portal changed.
- **v3.1: guide gaps closed (PLAN-v31, packages A–D, docs E4).** On 01–06 the agent tabs `Conversation · Changes · Activity · Context` now switch content (Changes = proposal rows + checkpoint line; Activity = typed §12.4 rows, e.g. 04 `running QuantBT · run_p17_probe_7f2a · Stop agent does not cancel the run`, 06 `connection interrupted · task reconnected · nothing re-submitted`; Context = kv rows ending with the `provider` row). The composer has six context chips `@chart @source @indicator @selected-range @run @fold` (teal = applies, `title` = exact content; grey = typed reason). 01–05 get a dock toolbar `Check · Update chart · Review changes · Run with QuantBT` (only actions the screen already has are enabled) and dock tabs `Plots` (binding rows, workspace metadata) and `Console` (published log only). The bar inspector has 7 rows `bar · ohlc · fast · slow · target · trace · execution` with typed absence and no `—`. The chart strip has a static `Focus` button; 03 `clean` Inputs shows the dragged `gate · 0.006 → 0.008` candidate; 05 shows `fold · fixed window · no folds` and a disabled `Open in Compare`. `01_IA_AND_WIRING.md` §13 is the **guide coverage matrix**: 97 rows, **54 DRAWN · 24 DRAWN_PARTIAL · 11 DOCS_ONLY · 8 NOT_DRAWN**. Every view stays ≤ 380 words on `[data-portal-content]` (§7). New decisions: `03_BACKEND_DEPENDENCIES.md` §4.5 `VD-V31-*`.
- **v3.2: workspace and agent controls (PLAN-v32, packages A–D, docs E5).** The identity head on 01–06 is a button that opens the **workspace picker** (3 rows + footer `Open Alpha Import`; `Switch`, and on 01 `Open existing alpha`, open it too). The left panel becomes `Layers · Tools` (five layer groups with author meta and market chips; Tools = Library, Sketch, Alpha). The composer chips open **popovers** with the exact attached content (viewport, line count, sha or a typed reason). Context ends with `provider` and `policy` rows (06 `Switch provider` disabled by policy). The Activity tab starts with `Stop agent` and `Resume` on 01–06 (04 `running` Stop enabled, 06 Resume enabled, otherwise disabled with the reason in `title`). 05 has the **critic** message and its Activity row; 06 shows `version_note` (the hypothesis). 02's pane 2 renders 86 px (VD-V31-02-3 fixed), `Update chart` works (VD-V31-02-5) and the key column is 60 px on 01–06 (VD-V31-X-2). Matrix after v3.2: 98 rows, **64 DRAWN · 17 DRAWN_PARTIAL · 10 DOCS_ONLY · 7 NOT_DRAWN**. Switching alpha is OWNER_DECISION VD-V32-X-1 (recommended: open another workspace).
- **v3.3: chart shell (PLAN-v33, packages A–D, docs E5).** On 01–06 the chart column gets a one-line **toolbar** (Symbol popover with typed reasons, TF menu with only `1h 4h 1d` enabled, icon-only Candles / Replay / Undo / Redo / 1 chart / Snapshot, `Indicators`, `Alphas`), a 36 px **drawing rail** (static tools, titles only), a **legend overlay** (title row with the preview label, study rows with `Details` and the helper lineage), a **range bar** (`1D 5D 1M 3M 6M YTD 1Y 5Y All`, disabled outside the fixture, `Go to`, `UTC`) and the **Library dialog** (`Helpers · Library · Alphas · Research runs`, `From source` vs `portal library · NOT_AVAILABLE`). Tools gains `Browse library`. Fix X-2: picker row 2 is `sma-regime-example · 1.0.0 · example · registered · read-only` on 01–05 and `1.1.0 · DRAFT` on 06 (`01_IA_AND_WIRING.md` §4.1). Matrix after v3.3: **101 rows · 66 DRAWN · 18 DRAWN_PARTIAL · 10 DOCS_ONLY · 7 NOT_DRAWN**. The word budget is raised to ≤ 420 closed, ≤ 460 with the picker or a popover, ≤ 530 with the Library dialog (OWNER_DECISION VD-V33-X-1, §7). Layout reference: Vuong's own QuantView project; tokens stay Fund Paper; no third-party chart UI code; the chart engine is the reused lightweight-charts v5.

- **v3.4: html leftovers (Fable, no package).** (1) `Esc` closes every open overlay on 01–06 through one handler (01–03 had none; 04/05 closed the Library dialog only) — VD-V33-X-2 decided and closed. (2) The TF menu uses one label set `1 minute … 1 month` on 01–06; the 01/02 menu widens to 340 px — VD-V33-X-4 closed. (3) 06's `@chart` popover reads the live viewport at click time and says `· 3 panes` — VD-V32-06-3 closed. (4) 01/02 range-bar chip reads `SAME_CLOSE · inferred` on screen; the 01/02 footers drop the `Preview — not a QuantBT result ·` prefix (the legend title row carries it, as 06) so 02 ask-region stays ≤ 460 — VD-V34-01-1. Chrome blocks, hex set, 00, `index.html` and `support.js` unchanged; matrix unchanged (101 rows · 66 / 18 / 10 / 7). Heaviest counts after v3.4: closed 409 (06 diff) · picker 458 (06 diff) · popover 440 (06 diff TF menu) · Library dialog 452 (06 diff).
- **v3.5: Changes folded into Conversation (Fable, owner request, no package).** Vuong asked for the `Changes` tab to be merged into Conversation. Guide §11.2 names the four-tab panel as a layout, not a frozen drawing, and §12.1 only requires each proposal visible with Apply/Reject and a checkpoint, so this is a visual decision (VD-V35-X-1, 03_BE §4.5). On 01–06 the strip is `Conversation · Activity · Context`; the proposal cards in the stream are unchanged; one mono ledger row above `Next:` reads `changes · <n> <status> … · checkpoint · <rev> · undo available` (`tally35` over the former Changes array; 01 empty `changes · none · checkpoint · none`); 03 keeps `source edited while proposal pending · re-check required` under it in `problems` and moves the `1` badge to the Conversation tab while another tab is active. `hint-placeholder-count` 4 → 3 on the strip. Chrome blocks, hex set, 00, `index.html` and `support.js` unchanged; matrix rows §12.2, §12.3, §15.3, §17.2 re-pointed, count unchanged (101 rows · 66 / 18 / 10 / 7). Heaviest counts after v3.5: closed 419 (06 diff) · picker / popover / Library dialog unchanged from v3.4.

- **v3.6: worked example thread on 02 (Fable, owner request, no package).** Vuong asked for an example of the Conversation and Changes form in the hi-fi. 02 Write Indicator gains a fourth demo tweak `example`: `you` asks about a range (chip `@selected-range`), `agent · ask` answers without a card and points to Build, `you` asks for the change, `agent · build` posts the `Source change` card `PROPOSED` with `Apply change` / `Reject`. `Apply change` (card, header CTA or dock `Update chart`) flips the same thread to `APPLIED` (`Review diff` / `Undo to dr_0001`), the candidate line from dotted to solid, Activity's last row to `approved · checkpoint dr_0002` and the ledger row to `changes · 1 applied · checkpoint · dr_0002 · undo available`; `Undo` flips it back. Implemented as state `exApplied` mapped onto the existing `P` / `A` branches, so nothing else on 02 changes; `proposal` / `applied` / `ask-region` keep their counts. The tweak measures 456 words (36 over the 420 cap) — VD-V36-02-1, owner decision. Chrome, hex set, 00, `index.html`, `support.js` unchanged.

- **v4.0: agent experiment upgrade (PLAN-v40, packages A–D, docs E6).** *What:* on 01–06 a new last tweak value `agent` draws the upgrade guide V1 stories inside the existing agent panel: 01 read-back (`E0`, nothing pinned, all nine Actions disabled with reasons) · 02 Analysis artifact `an_0007` (wick + volume episodes on the fixture, threshold 1.2, 5 matches / 1 counterexample, `E1`, §20.2) · 03 Hypothesis test `hy_0003` (`E2`, `vol_len` vs `slow`, §20.1) · 04 Experiment plan `pl_0001` + Budget summary (matched fixed batch, `READY_TO_APPROVE`, one approval bound to `sha256 7c1e…`, `E4`, §20.3) · 05 Experiment readout `ex_0001` + Evidence finding `fd_0003` · 06 Decision proposal `dc_0002` + relations, profile rows and `Export capsule` `cap_0001` (refs only). Every `agent` view has Activity with §19.3 labels, the controls row `Stop agent · Pause · Steer · Resume · Branch` (+ `cancel run · NOT_AVAILABLE · Run Progress only`) and Context `level · compute · model · exposure`. On every tweak of 01–06 the composer gets an icon-only `+` (Actions popover, nine actions, tool names in `title` only) and the agent strip an icon-only `Expand` (`Conversation · expanded` overlay, `Esc` closes). 00 gains the view `ladder`. *Where:* the seven html files only; `index.html`, `support.js`, chrome and the hex sets are unchanged. *What not:* no route, card, flow spec or backend change; every usage number is example telemetry (`title` `example · not measured`) and the 02 counts are fixture arithmetic. *Decisions:* 45 `VD-V40-*` items in `03_BACKEND_DEPENDENCIES.md` §4.6 (34 accepted: 19 by Fable, 15 kept by E6 for the owner to confirm; 8 open, 3 of which fold into X-1; 3 OWNER_DECISIONs: X-1 word caps, X-2 `E0 … E5` on screen, X-3 F / ANX codes on 00) and the v4.0 Backend request in §5 of the same file. Coverage matrix `01_IA_AND_WIRING.md` §14: **135 rows · 88 DRAWN · 28 DRAWN_PARTIAL · 10 DOCS_ONLY · 9 NOT_DRAWN**.

- **v4.1: recover pass (PLAN-v41, packages A–D, docs E, 2026-10-13).** *What:* on 01–06 a new last tweak value `recover` replays the research story with its failures drawn, inside the same agent panel: 01 `profile not opened` and `provider unavailable` (nothing pinned, draft kept); 02 `analysis timed out` then `output truncated` on `an_0008` (estimate vs usage, `code · sha256 3e9a… · image py311-analysis-2 · cutoff 14:05Z`, `Rerun · same binding`, `Next page`); 03 `source changed` and `not comparable` (`hy_0003`, `differs · data snapshot ds_2024q3 vs ds_2024q4 · sizing notional 1.0 vs 1.5`); 04 `pl_0002` 3 configs × 2 windows (6 fixed runs, 4 new), `quota limited`, `submit outcome unknown` → reconciled, `waiting for resource`, `approval expired`, `Run the rest`; 05 `provider unavailable` + `review pending` at review (engine evidence kept, `Retry review`, `fd_0004`, `node B w1 · SKIPPED`); 06 `dc_0003` supersedes `dc_0002`, strengths to protect, `delegated research NOT_ENABLED`, `cap_0002` with `2 refs redacted`. 00 gains a fifth view `errors`: the thirteen states with what ran, what did not run, the next valid action and where each is shown. Composer chips `@hypothesis` (03, 05, 06) and `@experiment` (04, 05, 06) appear in `agent` and `recover`. *Unchanged:* chart, dock, left panel, every other tweak; `agent` differs only by the chip labels; chrome, hex set, `index.html`, `support.js` and the flows F00–F06. *Docs:* screen specs §1–§8 (`State · recover`, 00 `View · errors`), `01_IA_AND_WIRING.md` §8 / §9 / §12 / §14 (142 rows · 124 DRAWN · 10 DRAWN_PARTIAL · 7 DOCS_ONLY · 1 NOT_DRAWN), `03_BACKEND_DEPENDENCIES.md` §1 v4.1 notes, §3 VD-V41-X-1, §4.7, §5 addendum items 7–11, `04_PORTAL_WIRING.md` §4 / §5 / §6 item (7), `02_SOURCE_BASIS.md` §3 / §5.

- **v4.2: details pass (PLAN-v42, packages A–C, Fable fixes, docs E, 2026-10-13).** *What:* no new tweak; in `agent` and `recover` on 01–06 a **Details drawer** (460 px, z-index 41, above `Expand` 40 and the Library dialog 30) opens from `Details ›` (Context, title `binding details · hashes, cutoff, snapshot, receipts, tools called`) or `Receipts ›` (Activity, title `receipts and audit · what was called, approved and persisted`). Sections: **binding** (alpha, source digest, data, snapshot, cutoff, `clock` `UTC-naive · bar close · no offset applied`, engine, exposure; unresolved values typed `NOT_RESOLVED`), **receipts** by lane with a read-only `open ›`, **audit** (`tools called`, `approvals`, `transitions`, `model turns`; tool names only in titles); 04 adds **grant** (`delegated research` `NOT_ENABLED`, every field `NOT_GRANTED`) and 06 **evidence state** (observations, hypotheses, decisions, strengths, invariants with provenance). Also: 01 `agent` `Could an intrabar stop help here?` with chip `design candidate` and a payoff sketch; 02 `agent` Expand context pack · event study (forward return `synthetic · not shown`) · plot, plus a 14:08Z why-no-signal pair; 03 / 05 / 06 `fetching context` `retrieval · profile + 2 findings · 0.3 s`, 01 `retrieval skipped · general question · 0.0 s`; 04 header `Batch approved` (disabled) / `Re-approve batch`, and `recover` rev 3 `INSUFFICIENT_BINDING · runtime unresolved`; 05 `recover` `pair` `A w2 × B w2 · CONFOUNDED`; 06 `agent` `escalation` `E5 · research protocol · not requested`; 00 three `ladder` feature-map notes (F02, F03, F08). *Fable fixes after the packages:* the 05 `CONFOUNDED` tip (one snapshot `ds_2024q4`) and the 04 header CTA. *Where:* screen specs §1–§8, `01_IA_AND_WIRING.md` §3 / §7 / §8 / §9 / §11 / §12 / §14 (149 rows · 140 DRAWN · 5 DRAWN_PARTIAL · 4 DOCS_ONLY · 0 NOT_DRAWN), `03_BACKEND_DEPENDENCIES.md` §1 / §3 / §4.8 / §5 items (12)–(16). *Decisions:* VD-V42-01-1 … 06-2, owner decisions VD-V42-X-1 (word budget), VD-V42-X-2 (01 tool count) and VD-V42-02-1 (forward-return cells).

- **v4.3: accessibility pass (PLAN-v43, Fable, docs E, 2026-10-13).** *What:* attributes and focus behaviour only, from guide v0.4 §26.4 (upgrade guide V1 unchanged); no word, colour, layout, tweak, `index.html` or `support.js` change. 00–06: topbar `role="banner"`, rail `role="navigation"` `aria-label="Portal"`, `[data-portal-content]` `role="main"`, and `@media (prefers-reduced-motion: reduce)` turns off the 120 ms button transition. 01–06: the Details drawer, `Expand` and Library panels are `role="dialog" aria-modal="true"` named `Details` · `Conversation · expanded` · `Indicators, helpers and alphas`; each `×` is `aria-label="Close"` with `data-a11y-close`; on open focus moves to the `Close` of the top-most dialog, Tab / Shift+Tab stay inside, and on close focus returns to the opener (`Esc` order unchanged); icon-only buttons with a static title get `aria-label` = the title text before ` · `; 01 dataset radios are named by the dataset id; the Activity list sits in an `aria-live="polite"` wrapper. 02 `agent` Expand: the two v4.2 grids are `role="group"` named by their captions and the plot is `role="img"` with a computed text alternative (`histogram of lower_fraction on <n> high-volume fixture bars · …`). *Where:* screen specs §1 / §2 / §3 / §5 / §6 / §7 / §8, `01_IA_AND_WIRING.md` §7 (focus) and new §15 (13 rows · 3 DRAWN · 8 DRAWN_PARTIAL · 0 DOCS_ONLY · 2 NOT_IN_SCOPE; not part of §14), `02_SOURCE_BASIS.md` §3, `03_BACKEND_DEPENDENCIES.md` §3 / §4.9 / §5 (no backend item), `04_PORTAL_WIRING.md` §4. *Decisions:* owner decisions VD-V43-X-1 (mute ink `#939db0` fails AA), VD-V43-X-2 (tablet §26.3 not drawn), VD-V43-X-3 (heading hierarchy); accepted VD-V43-X-4, VD-V43-01-1, VD-V43-02-1; open VD-V43-06-1 (06 Library focus not wired) and VD-V43-X-5 (composer chips not keyboard reachable).

- **v4.4: cold-read review (PLAN-v44, Fable, docs E, 2026-10-13).** *What:* three cold reads of the pack (R1 screens 01–03, 27 findings; R2 04–06, 29; R3 cross-screen and docs, 24; 80 in all; review reports in the scratchpad, not shipped). *Fixed in html* (`fix44.py`, 78 asserted replacements, plus the 01 dataset radio `title` and six `aria-label`s): 00 ladder E5 → `06`, E4 cost `≤ 4 new runs`, sub-label `… · level and authority are separate axes`, `authority` header title; 01 / 02 header chip `review ready` in `agent` / `recover`, 01 card `cheapest test`, 02 timed-out row `year scan · NOT_PERSISTED`, 02 `recover` Next line, icon `aria-label`s and `Percent scale` (01–03); 03 `Align and re-check` direction, 14:13Z / 14:14Z / 14:16Z source wording, `recover` source `new bytes · sha256 NOT_PUBLISHED`, `Compare with baseline` disabled in `recover`, `problems` `14:23Z`; 04 `agent` approval drawn as given at 14:26Z on card, Budget summary, chip, Activity, `Next:`, Actions and drawer, rev 2 digest `4d7a…`, `Cheapest check first`, `E4 · mini batch` on rev 3, `engine 1.1.1`; 05 question `does the vol_len 24 gate beat the baseline on the same binding`, row `ran` `parity source validation · no run · …`, `1680 bars`, header chip per tweak, window chip per tweak; 06 `Register 1.2.0` card title, `@hypothesis` status per tweak, `dc_0003` supersedes `dc_0002` on accept, `Next:` per tweak, `engine 1.1.1`. *Became decisions* (§4.10): VD-V44-X-1 (level and authority are separate axes), X-2 (candle border hex exception), X-3 (Activity vocabulary), X-4 (`1680 bars`), 02-1 (OWNER_DECISION: `example` range chip without overlay), 02-2, 03-1, 04-1, 04-2, 05-1, 05-2, 06-1. *Docs:* the R-13 doc findings (stale State strings, missing tweak rows in flows F00–F06 §8, §14 / §15 rows) are fixed; flows stay ≤ 900 words. No backend item.
- **v4.5: double-check against the upgrade guide (Fable, 2026-10-14).** *What:* every heading of the upgrade guide V1 (§0–§23, App A–C) was re-read against the §14 matrix of `01_IA_AND_WIRING.md`; the matrix already covered 58 subsections (149 rows). The 31 remaining subsections now have a row in `01_IA_AND_WIRING.md` §14.1 (9 DRAWN · 8 DRAWN_PARTIAL · 7 DOCS_ONLY · 7 NOT_IN_SCOPE), each `where` string grepped in the html, so no guide section is skipped silently; `01_IA_AND_WIRING.md` §3 gains the `agent` / `recover` CTA rows (all 27 tweaks listed). *Not changed:* html, tokens, index, support.js; no new VD, no backend item. *Owner input:* the items that need Bobby's idea are not guessed: each is an OWNER_DECISION row in `03_BACKEND_DEPENDENCIES.md` §3 with the options, the hi-fi draws one option and names it, and the owner message lists them (currently VD-V44-02-1 plus the word-budget, E-label, contrast, tablet and heading rows).

- **v5.0: guide v1.1 adoption, P1 docs (packages A–D screen specs, D portal wiring, docs E, Fable review, 2026-10-16).**
  - *What changed.* (1) Each screen spec `docs/screens/NN_*.md` follows the twelve sections of guide §25.1 (goal → entry / minimum context → current behaviour → state axes / selectors → actions → data fields → backend calls → presentation contract → errors / recovery → handoff / return → acceptance ids → changelog) and is the **one current definition** of its screen; nothing is stated twice. (2) The flow specs F00–F06 are merged into sections 1, 2, 3, 5, 10 and 11 of the screen specs and the folder `docs/flows/` is removed (history at git `839d7da`); `index.html` now links `docs/screens/*` instead of `docs/flows/*` (two lines changed, nothing else). (3) Guide v1.1 takes precedence over the earlier pack rules where they conflict; the nine review items RV45-01…09 (guide §1.3) are recorded as superseding rules in each spec's section 12. (4) Coverage is the ladder of guide §25.4 (`01_IA_AND_WIRING.md` §20), no longer "drawn or not"; §13 / §14 of that file stay as history. (5) `01_IA_AND_WIRING.md` adds §16–§20 (loop map, state axes, action catalog, shell contract, coverage ladder); `03_BACKEND_DEPENDENCIES.md` adds §6 (EXISTING / EXTEND / NEW / OPTIONAL index), §7 (Backend request v5.0, outline of the seven backend documents of guide §25.3) and §4.11 (VD-V50 ids); `04_PORTAL_WIRING.md` adds §8 (resolver and return context); `02_SOURCE_BASIS.md` adds §4 (v5.0 sources).
  - *What did not change.* The html 00–06 (still the v4.5 mock; P2 changes it), tokens, `support.js`, the demo switcher values and the story ids. Where the html shows pre-guide behaviour the specs write the guide's behaviour as required and the html's state as `mock: DIVERGES (P2)`; the prose never "fixes" the html.
  - *Status legend.* Capability ladder (guide §25.4): `SPECIFIED` (the guide requires it) → `CONTRACT_DEFINED` (only where guide §27 gives a fixture shape, C01–C08) → `MOCKED` (the hi-fi draws it) → `IMPLEMENTED` → `INTEGRATION_TESTED` → `QUALIFIED`; `NOT_ENABLED` for an optional or switched-off capability. In this pack nothing is `IMPLEMENTED`, `INTEGRATION_TESTED` or `QUALIFIED`, and a mock is never promoted (guide §1.4). Mock column of the specs: `MATCHES` (html draws the guide behaviour) · `DIVERGES` (html draws older behaviour; fixed in P2) · `ABSENT` (not drawn).
  - *No runtime word or layer cap.* The word budgets of §7 and the layer / row counts are hi-fi measurements for review only (guide §8.4, §18.2; VD-V50-X-6 closes the word-budget owner decisions as "measurement only"). A product never hard-caps messages, cards or layers by these numbers; it uses virtualisation, pagination and expand.
  - *Actual vs fixture labels.* Fixture bars (`FIXTURE BARS · synthetic · not crypto-binance-1m`), example telemetry (`example · not measured`), fixture ids (`dr_*`, `pl_*`, `run_p17_probe_7f2a`, digests with `…`) and the §27 contract examples are illustrations, never runs, receipts or measurements; production never uses fixture run ids, illustrative digests or the JS preview port as authority (guide §26.1). Demo switcher values (`agent`, `recover`, `example`, `problems`, `quota`, …) are fixture views, not business states; each spec maps them to the state axes in section 8.3.
  - *Authority order* (guide §1.1): code / runtime contract + actual receipts → qualification evidence of the exact release → technical baseline → guide v1.1 for new behaviour → hi-fi / mock. A capability the code lacks is a dependency to build or feature-gate, never something the UI pretends exists. Inside the pack: guide v1.1 → the html (what is MOCKED today) → the screen specs → the other docs.

## 1. What this pack is

- **Format**: the same `.dc.html` runtime as `upgrade/research_loop/release-v1.1/`.
  - Each screen is one file holding `<x-dc>`, `<helmet>`, one root `<div data-screen-label>` and one `<script type="text/x-dc" data-dc-script data-props=…>` with a `DCLogic` component.
  - `support.js` is a byte-identical copy of the release-v1.1 runtime (sha256 `8fe7df74405f3c55…`). It is generated; do not edit it.
- **Chart**: Lightweight Charts v5 from `https://cdn.jsdelivr.net/npm/lightweight-charts@5/dist/lightweight-charts.standalone.production.js` (unpinned `@5`, release-v1.1 precedent, VD-LC; pin an exact version at handoff if reproducible renders matter).
- **Fonts**: Google Fonts, the same link as release-v1.1: Newsreader (titles), Inter (body), JetBrains Mono (numbers, ids, labels).
- **Tokens**: Research Light / Fund Paper hex list only. No other colours, gradients, glow, purple or avatar bubbles (v0.5 §10.3). v2 added no hex (static audit: 0 hex outside the palette in every screen). Documented exception since v3.3 (VD-V44-X-2): the candle border colours `#0f5c3a` / `#7c2626` on the 01–06 charts are chart series colours outside the token block, the same on every screen.
- The build kit (`AI Native 99 Kit.dc.html`) was removed at the v1 handoff; it is not part of the pack. `support.js` and `index.html` are runtime and entry, not screens.

## 2. How to run

1. Serve the folder statically, for example `python3 -m http.server 4417 --bind 127.0.0.1` from `upgrade/ai_native_loop/hifi/`.
2. Open `http://127.0.0.1:4417/` first. `index.html` is the mounted Journey Map hub (it no longer redirects): the proposed phase P3 `AI Native Loop` and the `Flows ↔ files` table open every html and its spec (v5.0: the screen spec `docs/screens/NN_*.md`; before v5.0 the flow spec). From any screen, the topbar brand and the breadcrumb `QuantBT Backtest` return to `index.html`; the breadcrumb `AI Native Loop` opens 00.
3. Every workspace screen has a mono `demo:` switcher at the right of header row 1; 00 has a three-button view switcher. Clicking reaches each tweak value. The same values are declared as `data-props` enums (section `Demo`) for the dc editor.
4. The six-step strip in every workspace header links the screens in order.
5. Links to release-v1.1 (`../../research_loop/release-v1.1/…`) resolve only when the server root is `upgrade/` **and** the release-v1.1 folder is present. With the server rooted at `hifi/` they return 404, which is accepted (`01_IA_AND_WIRING.md` §5).

`$preview` for every screen is **1680 × 1000**. All checks were made at that viewport.

### 2.1 Dev build and provider label, V1.1

Dev build: not granted yet; `START_RECEIPT.md` records `dev_environment_ref: TO_BE_CONFIRMED_FROM_EXISTING_PERMISSION`, and the granted ref goes here. Provider label: `FIXTURE` while the FixtureBridge serves turns, BR-03; the real adapter name replaces it at milestone B, BR-10. A turn is never shown without its label.

### 2.2 Try each vertical slice, V1.1

Entry points come from the first step of each journey in `05_ACCEPTANCE.md` §3 and the proposed routes of `04_PORTAL_WIRING.md` §2; the routes are not deployed. Every slice is NOT_RUN until a runtime exists.

| Slice | Journey | Entry | Proposed route | Status |
|---|---|---|---|---|
| VS-A | no alpha → analysis → hypothesis | 00 `landing` → `Start a conversation`, step A1 | `/research/quantbt/ai-native` → `/research/quantbt/ai-native/start` | NOT_RUN |
| VS-B | refactor `vol_len` → real QuantBT probe | 02 `proposal`, step B1 | `/research/quantbt/ai-native/write` | NOT_RUN |
| VS-C | mini batch, 6 nodes, crash and expiry | 04 `recover`, step C1 | `/research/quantbt/ai-native/verify` | NOT_RUN |
| VS-D | evidence → assessment → decision → child | 05 `available`, step D1 | `/research/quantbt/ai-native/read` | NOT_RUN |
| VS-E | from QuantBT screens back to AI Native | Run Library `Discuss this run` → 05, step E1 | `/research/quantbt/runs` → `/research/quantbt/ai-native/read` | NOT_RUN |
| VS-F | provider fails, research is not lost | 05 `recover`, step F1 | `/research/quantbt/ai-native/read` | NOT_RUN |
| VS-G | causal scope and retrospective research | Details drawer on 04, 02 or 05, step G1 | `/research/quantbt/ai-native/verify` | NOT_RUN |

## 3. Screens and the flow

| Step | NN | File | §17.1 state(s) | Fixture view (default **bold**; switcher `fixture:`) | The one decision (header CTA) → v5.0 P2 affordances | Screen spec | Spec sections (v5.0; flow merged into) | Route (proposed) |
|---|---|---|---|---|---|---|---|---|
| — | 00 | `AI Native 00 Loop Map.dc.html` | overview: six-step flow, capability split, AN-BE backlog | `view: **landing** \| empty \| capability \| steps \| backlog \| ladder \| errors` | — (page, no workspace header; P2 landing: Resume · Start a conversation · Discuss a run · Explore capabilities) | `docs/screens/00_loop_map.md` | §1–§12 (F00 → §1, §2, §3, §5, §10, §11) | `/research/quantbt/ai-native` |
| 01 | 01 | `AI Native 01 Start Research.dc.html` | 1 Start research | `start: empty \| **template** \| agent \| recover` | `Pin to session` → P2: no header CTA (selected-work chip); `Pin to session` / `Unpin` on the brief card; `Analyze this`, `Test this claim` | `docs/screens/01_start_research.md` | §1–§12 (F01 → §1, §2, §3, §5, §10, §11) | `/research/quantbt/ai-native/start` |
| 02 | 02 | `AI Native 02 Write Indicator.dc.html` | 2 Write indicator · Apply of the state-4 candidate · 3 Ask about a region | `moment: proposal \| **applied** \| ask-region \| example \| agent \| recover \| study` | `Apply change` → P2: `Apply change` (source) · `Update chart` (preview) · `Undo` (restore checkpoint) | `docs/screens/02_write_indicator.md` | §1–§12 (F02 → §1, §2, §3, §5, §10, §11) | `/research/quantbt/ai-native/write` |
| 03 | 03 | `AI Native 03 Refine Candidate.dc.html` | 4 Refine candidate (gate check) · 5 Error / not runnable yet | `candidate: **clean** \| problems \| agent \| recover \| registered` | `Check candidate` → `Run with QuantBT` (after 7/7); `Fix problems` → P2: `Check candidate` → `Review registration` (`Register DRAFT`) → `Prepare experiment`; `Run with QuantBT` removed | `docs/screens/03_refine_candidate.md` | §1–§12 (F03 → §1, §2, §3, §5, §10, §11) | `/research/quantbt/ai-native/refine` |
| 04 | 04 | `AI Native 04 Verify with QuantBT.dc.html` | 6 Verify with QuantBT | `phase: **review** \| intent \| running \| quota \| agent \| recover` | `Approve & run`; v4.2 `agent` `Batch approved` (disabled) · `recover` `Re-approve batch` → P2: `Approve & run` opens `intent` (`202 · dispatch intent · not a run`); `recover` `Review remaining work`, `Run the rest` disabled `APPROVAL_EXPIRED` | `docs/screens/04_verify_with_quantbt.md` | §1–§12 (F04 → §1, §2, §3, §5, §10, §11) | `/research/quantbt/ai-native/verify` |
| 05 | 05 | `AI Native 05 Read Results.dc.html` | 7 Read results | `lane: **historical** \| available \| current-source \| agent \| recover` | `Open in Evidence Hub` (P2: header chip from the last Activity row; `available` = C06 `PRESENT` shapes with `<value>` placeholders) | `docs/screens/05_read_results.md` | §1–§12 (F05 → §1, §2, §3, §5, §10, §11) | `/research/quantbt/ai-native/read` (via `/research/quantbt/runs?to=ai_native_read`) |
| 06 | 06 | `AI Native 06 Next Version.dc.html` | 8 Next version | `view: **lineage** \| diff \| agent \| recover \| registered \| source` | `Register 1.2.0` → P2: confirmation dialog with the diff → `registered`; `Activate` removed | `docs/screens/06_next_version.md` | §1–§12 (F06 → §1, §2, §3, §5, §10, §11) | `/research/quantbt/ai-native/next` (via `/research/quantbt/runs?to=ai_native_next`) |

v5.0: `index.html` links each screen's spec `docs/screens/NN_*.md` instead of the removed flow spec `docs/flows/FNN_*.md`. The column "The one decision (header CTA)" is the v4.5 html; guide v1.1 replaces the single gate with per-action affordances (section 5 of each spec, `01_IA_AND_WIRING.md` §3 note and §18). Demo values are fixture views (§0, v5.0 bullet).

v5.0 P2: 7 screens, **40 fixture views** (00 `landing` / `empty` / `steps`, 02 `study`, 03 `registered`, 04 `intent`, 05 `available`, 06 `registered` / `source` added; the switcher is labelled `fixture:` with the title `fixture views of this screen · not product states`, and a `#<view>` URL fragment opens that view). History: 7 screens, 32 tweak values (same files and tweak names as v1; v3.6 added 02 `example`, v4.0 added `agent` on 01–06 and 00 `ladder`, v4.1 added `recover` on 01–06 and 00 `errors`). Two icon-only controls are on every tweak of 01–06 (v4.0): composer `+` opens the Actions popover, agent-strip `Expand` opens the `Conversation · expanded` overlay; neither is a tweak value.

v4.2 adds no tweak value (still 32). Overlays on 01–06, bottom to top: the Library dialog (z-index 30), `Expand` (40) and, in `agent` / `recover` only, the **Details drawer** (41), opened from `Details ›` (Context) or `Receipts ›` (Activity); opening it closes Expand and every popover, `Esc` or the backdrop closes it (`01_IA_AND_WIRING.md` §7). The 04 header CTA changes only in `agent` (`Batch approved`, disabled: the batch approval is already given and is never asked twice) and `recover` (`Re-approve batch`); neither jumps to `running`.

**v2 story mapping** (VD-A1 / V2-R8, accepted): **02 applies the dr_0002 Source change → 03 checks the 7 gates on that candidate → 04 runs.** 05 reads the sealed run and 06 registers the next version, which starts a new loop at 01. The enabled / disabled state and reason of every CTA per tweak is in `01_IA_AND_WIRING.md` §3.

Pack documents:
- `docs/00_README.md` (this file): what, how, lean chrome spec, word budget, sizes, console, fixture notes, edits, file hashes.
- `docs/01_IA_AND_WIRING.md`: story mapping, states ↔ tweaks, CTA per tweak, link graph, header identity line per tweak, footer / layers / dock / agent rules, activity states, cards, Ask/Build, human gates; v5.0 §16 loop map, §17 state axes, §18 action catalog, §19 shell contract, §20 coverage ladder.
- `docs/02_SOURCE_BASIS.md`: the merged §7 table of all seven specs → `[ĐÃ KIỂM]` / `[SUY RA]` / `[ĐỀ XUẤT]` → guide § → AN-BE, with *on screen* vs *docs only* columns.
- `docs/03_BACKEND_DEPENDENCIES.md`: AN-BE-01…10 → screens / tweaks, `OWNER_DECISION`, every `VISUAL_DECISION_REQUIRED` (v2 amendments, v2 package items, E2 findings, v1 items with status, v3 items in §4.5, v5.0 items in §4.11); v5.0 §6 index EXISTING / EXTEND / NEW / OPTIONAL and §7 Backend request v5.0.
- `docs/04_PORTAL_WIRING.md` (v3): scan evidence, mounting proposal, shell alignment, hi-fi ↔ real screen mapping, VD-W1…W10, Backend request.
- `docs/06_HANDOFF.md` (v5.0 P4): hand-off — delivery, review path, decision register, backend index with owners, ANX map, Reuse report, limits, digests, rollback.
- `docs/05_ACCEPTANCE.md` (v5.0 P3): hi-fi acceptance pass — UXB traceability, RV45 → tests, VS journeys, responsive, contrast, accessibility, DoD, §24.1 phase report, verdict and open items.
- `docs/flows/F00…F06` (v3–v4.5): one flow specification per html; merged into the screen specs and removed in v5.0 (history at `839d7da`).
- `index.html` (v3): the mounted Journey Map hub (§0).

### 3.1 Reading order for implementation, V1.1

1. Handoff V1.1, `AI_NATIVE_LOOP_THANHVUONG_NEXT_ACTION_HANDOFF_V1_1_VI.md`.
2. `upgrade/ai_native_loop/implementation/START_RECEIPT.md`: baseline `primus-origin/docs/research-loop-plan` @ `7818d563`, exception baseline, branch `feat/ai-native/anx-00-01-thanhvuong`.
3. `upgrade/ai_native_loop/implementation/scope/SCOPE_MANIFEST.yaml`.
4. This README.
5. `docs/06_HANDOFF.md`, then `OWNERSHIP_AND_GAPS.md` for the owner of each open item.
6. The screen specs `docs/screens/00…06_*.md`.

## 4. Story identifiers (every screen agrees)

| Thing | Value |
|---|---|
| Workspace | `Default Workspace` (`ws_default`) |
| Alpha | `sma-regime-example` (guide §8 sample) |
| Draft dr_0001 | contract version `1.0.0` · `sha256:03bd2225…` (STORY: sha256 of the §8 text as extracted) |
| Candidate dr_0002 | proposed and applied on **02**: adds `vol_len` (`int_range` 24–80 step 2), used in `mean_abs_return(known, vol_len)`; `version 1.0.0 → 1.1.0`; `warmup_bars` 96; digest `sha256:7c41e9a0…` (illustrative) |
| Problems dr_0003 | `import math` on line 3 → gate 1 PASS, gate 2 `entrypoint-importable` FAIL, gates 3–7 `SKIPPED`; workspace WARNING `version 1.1.0 already used by dr_0002` (not a gate) |
| Registered version | `av_sma_regime_example_1_1_0` · `DRAFT` · supersedes `null` (04 identity line and Details; 06 header reason) |
| Dataset / clock | `crypto-binance-1m` · `BTCUSDT` · `1h` (UTC resample from 1m) |
| Engine | `quantbt-engine==1.1.1` · release `er_quantbt_111` |
| Example pins | `fast=12 · slow=48 · gate=0.006 · notional=1000` + `vol_len=24` on dr_0002 / 1.1.0, `vol_len 16` on dr_0004; always labelled `example pins · not tuned` |
| Probe | recipe fixed `p17` · 1 trial · every non-fixed param pinned · window `2024-02-01 → 2024-03-31 UTC` · route `signal_notional` · CPU 120 s |
| Search (Experiment #2) | Three Window · `mode_1_decay / global` · 1h · 3 trials (v1) · seed 42 — docs only in v2 (VD-C-4) |
| Preflight | `pf_a1b2c3` · `3 of 8 active · TTL 10 min` |
| Run | `run_p17_probe_7f2a` (illustrative) · `read_authority PORTAL_PERSISTED_RESEARCH` · revision `p13h1_…` |
| Lanes | `historical` (default) / `current-source` → `409 RESEARCH_CURRENT_SOURCE_CONFLICT · lane_state PENDING_RETENTION` |
| Next version | child draft `dr_0004` from `av_sma_regime_example_1_1_0`, target `1.2.0`; `vol_len` grid re-declared 24–80/2 → 12–48/2; preview pin `vol_len 16` |
| Agent roles | `agent · build`, `agent · ask`, `evidence analyst`, `you` in one conversation; plain `agent` in the v4.0 `agent` / v4.1 `recover` tweaks (`critic` messages were cut in v2; v3.2 brings `agent · critic` back on 05 only: one message, Changes `Critic checklist · 3 of 3 · applied`, Activity `critic checklist · 3 checks`) |
| Example version (picker, v3.3 X-2) | `sma-regime-example · 1.0.0 · example · registered · read-only` on 01–05 (the template `dr_0001` was loaded from it); `1.1.0 · DRAFT · registered · read-only` on 06 (the version registered on 04); built-in `delta-rsi-polynomial-alpha` disabled; `1.1.0 · ACTIVE` appears nowhere |
| Time | `HH:MMZ` UTC in message rows; bars `YYYY-MM-DDTHH:MMZ` |

**Illustrative digests (VDR-D2).** The ids above are story ids, not computed receipts:
- `sha256:03bd2225…` is STORY's digest of the guide §8 text as extracted. The `SOURCE` string embedded in the screen files hashes to `a8f48147…`, so 06's `sha256:03bd222551a803c5` is illustrative too.
- `sha256:7c41e9a0…` (1.1.0 / dr_0002) fixes only 8 hex.
- `sha256:b58a1433291e6424` (1.2.0 draft on 06) is the sha256 of the in-file `SRC_120` string, also illustrative.
- The real digests come from `POST /import/parse`. See `02_SOURCE_BASIS.md` §6 (§5 before v5.0) for which ids carry the word `illustrative` on screen.

## 5. Truth rules (RULES §B, with the v2 amendments)

1. **No fabricated performance numbers.** Metric fields render as the field name plus a typed absence (`NOT_PUBLISHED`, `NOT_APPLICABLE`, `PENDING_RUN_EVIDENCE`, `NOT_RETAINED_*`). Never `0`, `-` or `N/A`.
2. **Preview label.** Every preview layer carries `Preview — not a QuantBT result` (chart strip and footer; v3.3: the legend title row on 01–06, and on 06 only there, VD-V33-06-2). **v2 amendment (V2-R4):** the mandated Vietnamese form appears here only: **`Preview — chưa phải kết quả QuantBT`**. Target-preview lines are dashed or dotted, never solid, and are never called fills, orders, trades, entries or exits.
3. **Fixture bars are synthetic.** The strip and the footer read `FIXTURE BARS · synthetic · not crypto-binance-1m` (v3.3: the footer keeps it on 01–06; the legend title row shows `BTCUSDT · 1h`). Inspector values come from the JS port of the §8 helpers and are tagged `preview`.
4. **Evidence labels are verbatim**, `[ĐÃ KIỂM]`, `[SUY RA]`, `[ĐỀ XUẤT]`. **v2 amendment (V2-R1):** they live **off screen** in each spec's §7 and in `02_SOURCE_BASIS.md`; the footer shows one link `source basis → docs/screens/NN_<slug>.md`. Static audit: 0 labels, 0 `§` in rendered text, 0 `AN-BE-` on 01–06; 00's backlog view is the only screen with AN-BE ids.
5. **Pins** are shown as `example pins · not tuned` (identity line on 01–06; Inputs tab).
6. **Naming**: `Alpha Editor — Python` (never Pine Editor); `QuantBT Results` (never Strategy Tester); modes `Ask` / `Build`; five card types, nine activity states, five layer groups (`01_IA_AND_WIRING.md` §§8–9).
7. **Contract facts** ([ĐÃ KIỂM]) are stated as the guide states them (`02_SOURCE_BASIS.md` §1).
8. **[SUY RA] facts** (v2 amendment V2-R2) render as `<value> · inferred` with a hollow chip: `SAME_CLOSE · inferred`, `notional unit · not measured · inferred`.
9. **[ĐỀ XUẤT] features** (v2 amendment V2-R3) carry a hollow chip `proposed`; they are never drawn as if they had a receipt; the AN-BE id is in the docs.
10. **Human gates**: one header CTA per screen is the human gate; the agent never gets an enabled Activate or Publish; Run is a user approval (04); `Build does not run QuantBT by itself`; stopping the agent ≠ cancelling a run.
11. **Copy**: English UI copy; numbers and ids in mono.
12. **No AI-look**: no glow, gradients, purple, sparkles/robot icons or chat avatars.

## 6. Lean chrome spec (v2 workspace, v3 shell; identical on 01–06)

**Portal shell (v3, replaces the v2 kit topbar and sidebar on 00–06).**
- Topbar `div.pt-topbar[data-portal-topbar]`, 56px, sticky: collapse icon · `Quant Ecosystem Portal` (→ index.html) · `Default Workspace` · `RESEARCH` · breadcrumb `Research / QuantBT Backtest (→ index.html) / AI Native Loop (→ 00) / {{ screenName }}` · `Search ⌘K` · Theme select · Density select · `Planned modules`. On 00 the breadcrumb ends at `AI Native Loop`.
- Rail `div.pt-rail[data-portal-rail]`, 248px: 7 groups / 24 items verbatim from the real registry (revision 6), lucide icons, COMMISSIONED items faint; active `QuantBT Backtest` (→ index.html). No `AI Native Loop` nav item.
- The main wrapper carries `data-portal-content` (01–06: the flex column after `<!-- ===== MAIN ===== -->`; 00: the 1280px column, padding 24/24/64). Word budget scope (§0).

**Workspace header: two rows, no wrapping.**
- Row 1 (44 px): `Loop Map / <Title>` (Newsreader 18/300) · step strip · activity chip · **one primary CTA** · `demo:` switcher. `focus mode`, `dock agent ▸` and the prev/next links are deleted.
- Step strip: six mono links `01 Start · 02 Write · 03 Refine · 04 Verify · 05 Read · 06 Next` (10px, radius 5). Current = teal `#0f4c5c` on white text, bold; done = teal soft `#e2edf0` with teal text; future = transparent, ink-faint text, dashed `#c9c5ba` border.
- Primary CTA: `<button class="btn primary" onClick="{{ primaryClick }}" disabled="{{ primaryDisabled }}" title="{{ primaryReason }}">`. Exactly one per screen; when disabled, the `title` is the one-line reason. Secondary actions live inside the agent card.
- Row 2 (26 px, mono 10.5, one line, ellipsis, full text in `title`): `<alpha_id> · <draft_id> · <version> · <state> · <dataset> · <symbol> <tf> · pins … · example pins · not tuned`, then the green chip `route signal_notional · 1h · admitted` → 00. The capability row (Engine has / Alpha declares / Portal admits) is deleted from 01–06; it lives on 00. The state text is kept short so the mandated label never truncates (per-tweak measurements: `01_IA_AND_WIRING.md` §6).

**Footer: one line (28 px).** Left `Preview — not a QuantBT result · FIXTURE BARS · synthetic · not crypto-binance-1m`; right `source basis → docs/screens/NN_<slug>.md` (mono link).

**Layers:** ≤ 6 rows; an empty group shows a faint `none`; at most one 1-line note per screen. **Bar inspector:** ≤ 4 rows `bar · fast · slow · target`.

**Agent panel (380):** tabs `Conversation · Activity · Context` (v3.5; v3.1–v3.4 had a fourth tab `Changes`, now a mono ledger row above `Next:` inside Conversation: `changes · <n> <status> … · checkpoint · <rev> · undo available`), each tab ≤ 70 words; ≤ 3 message rows + ≤ 1 card; message ≤ 2 sentences / ≤ 28 words, no citations; card = title + ≤ 4 `k · v` rows + one teal-outline button + one quiet button. **`Next:` line rule:** the last conversation row is always `Next: <verb phrase> → <NN step>` (mono, ink-soft) and agrees with the header CTA. Only one question per screen. Composer: `Ask | Build` + input + `Stop` + `Send` + the single line `Build does not run QuantBT by itself`.

**Dock:** only the tabs the step uses; ≤ 12 visible lines; status ≤ 1 line per block. Heights as built:

| Screen | Dock (px) | Tabs |
|---|---|---|
| 01 | 300 | `Alpha Editor — Python` · `Source · Inputs` |
| 02 | 300 | `Alpha Editor — Python` · `Source · Inputs` |
| 03 | 272 | `Alpha Editor — Python` · `Source · Inputs · Problems` |
| 04 | 220 | `QuantBT Results` · `Source` |
| 05 | 220 | `QuantBT Results` · `Source` |
| 06 | 236 | `Lineage · Diff` |

(AUDIT-v2 accepted "dock heights 220–236"; 01 / 02 / 03 are taller, and specs 01 / 02 say 320. Logged as E2-4.)

**Hollow chips:** `inferred` and `proposed`, style `border:1px dashed #c9c5ba; color:#4e5a6e; background:transparent`.

**v3.1 amendments to this chrome spec:** the agent panel renders all four tabs and a composer chip row; the bar inspector has 7 rows (key column 60 px on 03–06, 56 px on 01–02, VD-V31-X-2); 01–05 docks add the toolbar row and `Plots` / `Console` tabs (exact tab lists in `01_IA_AND_WIRING.md` §7); the chart strip ends with a static `Focus` button (01, 02 wrap it onto a second strip row, VD-V31-X-1). `focus mode` is back as that button, not as the v1 link.

**v3.2 amendments:** the identity head (row 2) is a button that opens the workspace picker (01–06, `01_IA_AND_WIRING.md` §4.1); the left panel is `Layers · Tools` with ≤ 5 groups and author meta (the v2 "≤ 6 rows" cap is superseded, VD-V32-03-2); Context adds `provider` and `policy`; the inspector key column is 60 px on 01–06 (VD-V31-X-2 fixed); the chip row stays only on 01 / 02, other screens open chips from the composer.

**v3.3 amendments:** the chart column is toolbar (one line, 774–820 px) · drawing rail 36 px · chart with legend overlay · range bar; the v3.1 strip and its `Focus` button are replaced by the toolbar; Tools `Sketch` buttons become the line `sketch tools · drawing rail`, and Tools adds `Browse library`; the inspector has 8 rows (adds `volume`). The Library dialog is the only modal; one overlay is open at a time. v3.4: `Esc` closes every open overlay on 01–06 (VD-V33-X-2 closed). On 01, 02 and 06 the footer is `FIXTURE BARS · synthetic · not crypto-binance-1m` only; the legend title row carries `Preview — not a QuantBT result`.

**00 Loop Map (plain page, ≤ 450 words per view):** `states` = one row of six step cards (`You:` · `Agent:` · `Gate:` · `open screen →`) with the eight §17.1 states as chips under their step and a loop-return line `↺ 06 Register → 01 Start`; P1–P7 as seven name chips; `capability` = three columns `Engine has · Alpha declares · Portal admits`; `backlog` = `AN-BE id · name · screens`.

## 7. Word budget (visible words per tweak value)

v5.0: the word budget is a hi-fi measurement for review, **not a runtime cap** (guide v1.1 §8.4, §18.2; VD-V50-X-6). The numbers below stay as the audit record.

`document.body.innerText.split(/\s+/).filter(Boolean).length` at 1680 × 1000. Target ≤ 380 on 01–06, ≤ 450 on 00.

v3: the budget is now ≤ 380 on 00–06, measured on `[data-portal-content]` (§0, D6). The v3 per-tweak values are in each `docs/screens/NN_*.md` §1 and the package reports; E3 did not re-measure (no browser in this package). The table below is the v2 `body` count, kept for history.

v3.1 (package reports, built-in browser, every tweak × agent tab × dock tab on `[data-portal-content]`): heaviest view per screen 01 328 (`template` · Conversation · Source; 336 with a hovered bar) · 02 338 (`ask-region` · Conversation · Source) · 03 350 (`checked` · Context · Inputs) · 04 350 (`quota` · Conversation · Plots; 353 hovered) · 05 351 (`historical` · Context · Results, band painted, bar hovered) · 06 332 (`diff` · Conversation). All ≤ 380; scrollWidth 1680; console empty; leaf `—` / `-` / `N/A` 0 except the three diff-sign glyphs on 02 / 03 Source.

v3.2 (package reports; caps ≤ 380 closed, ≤ 420 with the picker or a popover): heaviest closed / picker / popover per screen 01 355 / 403 / 381 · 02 372 / 420 / 398 · 03 372 / 420 / 398 · 04 370 / 418 / 396 · 05 372 / 420 / 402 · 06 371 / 420 / 397.

v3.3 (package reports; caps raised by OWNER_DECISION VD-V33-X-1 to ≤ 420 closed, ≤ 460 picker / popover, ≤ 530 Library dialog, dialog alone ≤ 110): heaviest closed / picker / dialog per screen 01 370 / 418 / 420 · 02 412 / 460 / 462 · 03 410 / 458 / 463 · 04 407 / 455 / 458 · 05 409 / 457 / 460 · 06 409 / 458 / 460 (06 reads 420 with a hovered bar). Closed views are measured unhovered; a hovered bar adds about 15 words, so 04 and 05 reach about 422 / 424 hovered (VD-V33-04-5 / 05-6, open).

v3.4 (Fable browser re-measure, 1680 × 1000, unhovered): heaviest closed / picker / TF menu / Symbol / Library dialog per screen 01 365 / 413 / 396 / 375 / 408 · 02 407 / 455 / 438 / 417 / 450 · 03 397 / 445 / 428 / 416 / 440 · 04 388 / 436 / 419 / 402 / 434 · 05 400 / 448 / 431 / 414 / 446 · 06 409 / 458 / 440 / 423 / 452 (06 `@chart` popover 435). Every overlay returns to the closed count on `Esc` on every screen. v3.5 (Fable browser re-measure, same frame, Conversation closed, every demo): 01 308 / 373 (374 pinned) · 02 411 / 411 / 414 · 03 406 / 414 / 416 · 04 401 / 399 / 399 · 05 416 / 412 · 06 395 / 419; Activity ≤ 394 and Context ≤ 406 everywhere; heaviest closed 419 (06 diff) ≤ 420. v3.6: 02 `example` tweak 456 in both states (VD-V36-02-1, owner decision), Activity 365, Context 393; the other 02 tweaks unchanged.

v4.0 (Fable AUDIT-v40, built-in browser, 1680 × 1000, `[data-portal-content]`): every existing tweak value is +1 word (the new switcher label `agent`; 00 `states` 289 → 291 with `4 Ladder`); 06 `diff` reads 420, at the 420 cap (watch). New `agent` values, closed Conversation / Activity / Context · Actions popover open · Expand open (panel alone): 01 371 / 273 / 319 · 408 · 519 (148) · 02 **498** / 370 / 438 · 535 · **805** (307) · 03 435 / 384 / 435 · 472 · 711 (276) · 04 **522** / 356 / 415 · 559 · **860** (338) · 05 476 / 393 / 438 · 513 · 688 (212) · 06 432 / 343 / 437 · 469 · 620 (188); 00 `ladder` 327 (≤ 450). Against the proposed caps (≤ 480 closed, ≤ 760 Expand open, ≤ 35 Actions popover): 02 and 04 are over, and the Actions popover is 36 words on every screen (mandated copy). This is OWNER_DECISION VD-V40-X-1 in `03_BACKEND_DEPENDENCIES.md` §3; Fable recommends accepting it as a long-form demo (upgrade guide V1 §19.1: the v3.6 cap is not a runtime cap).

v4.1 (Fable AUDIT-v41, built-in browser, 1680 × 1000, `[data-portal-content]`): new values, closed · Expand open: 00 `errors` 299 (13 of 13 §19.5 labels) · 01 `recover` 382 · 551 · 02 **540** · **816** · 03 **519** · 740 · 04 **607** · **1005** (panel alone 398) · 05 **530** · **806** · 06 472 · 735. Against the guard ≤ 480 closed / ≤ 760 Expand open: 00, 01 and 06 are within; 02, 04 and 05 are over on both; 03 is over closed only. On every screen `Esc` closes the popover and Expand (05 returns to 530), the console shows 0 errors and no forbidden id is on screen. This is OWNER_DECISION VD-V41-X-1 in `03_BACKEND_DEPENDENCIES.md` §3; Fable recommends accepting the measured values as the v4.1 baseline and keeping ≤ 480 / ≤ 760 as a guard for v4.2+. The other tweak values were not re-measured in v4.1.

v4.2 (Fable AUDIT-v42, built-in browser + headless Chrome, 1680 × 1000, `[data-portal-content]`; drawer = `[data-detail-drawer]` alone): `agent` closed v4.1 → v4.2 · Expand open · drawer: 01 372 → 419 · 667 · 54 · 02 499 → **545** (re-measured v4.3; the v4.2 figure 549 was a measurement artefact) · **1107** (v4.1 805) · 114 · 03 **518** · **794** · 111 · 04 522 → **523** · **861** · 153 · 05 479 · 691 · 150 · 06 435 → 443 · 639 · 176. `recover` closed · Expand open · drawer: 01 382 · 551 · 57 · 02 **540** · **816** · 126 · 03 **519** · 609 · 121 · 04 607 → **611** · **1014** · 188 · 05 521 → **529** · **813** · 202 · 06 472 · 735 · 211. 00 `ladder` 342 · `errors` 299. Bold = over the ≤ 480 closed / ≤ 760 Expand guard. The drawer is a third measured state, not added to the closed count (it closes Expand). New closed words came on 01 / 02 (PLAN D9) and also on 04 (`agent` +1, `recover` +4), 05 `recover` (+8, `pair`) and 06 `agent` (+8, `escalation`). AUDIT-v42 gives 521 as the v4.1 value of 05 `recover` (AUDIT-v41 had 530) and 609 for 03 `recover` Expand (AUDIT-v41 had 740), with no html change on 03; the AUDIT-v42 numbers are used. Owner decision VD-V42-X-1 (`03_BACKEND_DEPENDENCIES.md` §3).

v4.3 (Fable AUDIT-v43, built-in browser, 1680 × 1000, `[data-portal-content]`): no word changed (attributes and focus only); `agent` closed 01 419 · 02 545 · 03 518 · 04 523 · 05 479 · 06 443, all equal to v4.2. 02: AUDIT-v42 and the v4.2 docs said 549; the v4.2 backup re-measured cleanly gives 545 (re-measured v4.3; the v4.2 figure 549 was a measurement artefact), so 545 is the baseline. Per screen 01→06: `aria-label` 36 / 38 / 44 / 38 / 38 / 35 · `aria-modal` 3 · `Close` buttons 3 · `aria-live` 1; 0 unnamed buttons; console 0 errors. Responsive check (measure only): 01 and 04 at 1280 × 900 and 1440 × 900 have no horizontal overflow (content column 1032 / 1192 px). Contrast: ink-mute `#939db0` 2.73 on white and 2.59 on paper fails AA (VD-V43-X-1).

v4.4 (Fable AUDIT-v44 after the cold-read fixes, local server, desktop viewport, `[data-portal-content]`; 00 five views and every tweak of 01–06 opened, 0 console errors, 0 unnamed buttons): closed `agent` 01 423 · 02 545 · 03 526 · 04 539 · 05 483 · 06 444; `recover` 01 382 · 02 539 · 03 520 · 04 622 · 05 529 · 06 475; 00 `ladder` 350 (VD-V42-X-1 note extended). `aria-label` per screen 01→06 (grep): 41 / 43 / 44 / 39 / 39 / 36; 00 4.

v5.0 P2 (Fable, built-in browser, 1680 × 1000, `[data-portal-content]`, 00 on `body`; every fixture view opened through the `fixture:` switcher, 0 console errors; measurement only, no cap — VD-V50-X-6): 00 `landing` 331 · `empty` 201 · `capability` 216 · `steps` 320 · `backlog` 259 · `ladder` 355 · `errors` 310 · 01 `empty` 334 · `template` 394 · `agent` 469 (Expand 586) · `recover` 397 · 02 `proposal` 434 · `applied` 449 · `ask-region` 432 · `example` 480 · `agent` 566 · `recover` 560 · `study` 481 · 03 `clean` 447 (459 after `Check candidate`) · `problems` 438 · `agent` 546 · `recover` 538 · `registered` 466 · 04 `review` 453 · `intent` 485 · `running` 454 · `quota` 475 · `agent` 585 · `recover` 743 · 05 `historical` 437 · `available` 543 · `current-source` 422 · `agent` 526 · `recover` 588 · 06 `lineage` 407 · `diff` 428 · `agent` 544 · `recover` 517 · `registered` 487 · `source` 472. Heaviest closed view per screen: 00 355 · 01 469 · 02 566 · 03 546 · 04 743 · 05 588 · 06 544; the `recover` and `agent` views carry the long-form threads as before.

| Screen | Tweak | v1 (before) | v2 package report | E2 re-measure (2026-10-08) | Labels on screen |
|---|---|---|---|---|---|
| 00 | `states` | 1018 | 306 | not re-measured (AUDIT-v2: 306) | 0 |
| 00 | `capability` | 918 | 163 | not re-measured | 0 |
| 00 | `backlog` | 618 | 150 | not re-measured | 0 (AN-BE ids allowed here) |
| 01 | `empty` | 603 | 319 | 319 | 0 |
| 01 | `template` | 810 | 371 | 371 | 0 |
| 02 | `proposal` | 662 | 373 | **366** (after F1) | 0 |
| 02 | `applied` | 699 | 372 | **367** (after F1) | 0 |
| 02 | `ask-region` | 845 | 372 | **370** (after F1) | 0 |
| 03 | `clean` | 852 | 367 | 367 | 0 |
| 03 | `problems` | 857 | 362 | 362 | 0 |
| 04 | `review` | 883 | 358 | 358 | 0 |
| 04 | `running` | 897 | 356 | 356 | 0 |
| 04 | `quota` | 931 | 361 | 361 | 0 |
| 05 | `historical` | 754 | 359 | 350 (window-band label not yet painted; C: 350 before / 359 after paint) | 0 |
| 05 | `current-source` | 652 | 348 | 348 | 0 |
| 06 | `lineage` | 816 | 353 | 353 | 0 |
| 06 | `diff` | 864 | 377 | 377 (3 under the cap — watch) | 0 |

v1 "before" values come from the package reports (00 and 06 from package D; PLAN-v2 measured the default tweak of 00, 01, 03–06). Labels = `[ĐÃ KIỂM]`, `[SUY RA]`, `[ĐỀ XUẤT]`, `§`, `AN-BE-` in the rendered text (02 measured by E2 on every tweak; others from the package reports and AUDIT-v2).

## 8. Version-freeze sizes (as built in v2)

| Element | Freeze target | As built |
|---|---|---|
| Topbar / sidebar / layers / agent | 56 / 248 / 232 / 380 | unchanged on 01–06 ✓; v3: topbar 56 and rail 248 are the mirrored portal shell, and 00 now has the sticky rail |
| Workspace header | — | v2: row 1 44 px + row 2 26 px on 01–06 ✓ |
| Footer | — | v2: one line, 28 px on 00–06 ✓ |
| Workspace header title | Newsreader 18px / 300 | 18px / 300 on 01–06 ✓ |
| Loop Map title | Newsreader 22px / 300 | **24px / 300** (VD-E2, open) |
| Editor / Results dock | 300 px (v1 freeze) | 01 300 · 02 300 · 03 272 · 04 220 · 05 220 · 06 236 (V2-R7, E2-4) |
| Chart panes (price / pane 2 / pane 3) | 360 / 90 / 80 | 02 `setHeight` 360 / 90 / 80 · 03 pane 1 stretches, panes 2–3 fixed · 04 / 05 stretch factors (VD-C7) · 06 330 / 90 / 80. v3.2: 02 stretch factors 5 / 1.4 / 1.1 (pane 2 86 px). v3.3: 06 stretch factors 0.66 / 0.18 / 0.16 (VD-V33-06-7) |
| `$preview` | 1680 × 1000 | every `data-props` ✓ |
| Card radius / borders / hairlines | 8px · `#e3e0d7` · `#efede4` | kit `<style>` verbatim ✓ |

## 9. Console-clean standard

- Each tweak value is reached **by clicking** the `demo:` switcher; editing `data-props` defaults does not count.
- Every value must show **0 errors and 0 warnings** in the built-in browser console at 1680 × 1000, with `document.documentElement.scrollWidth === 1680` (no horizontal scroll).
- AUDIT-v2 (Fable, fresh tab, default tweak): console empty on 00–06; scrollWidth 1680; 0 labels.
- E2 re-check (own tab, 2026-10-08): **02** `proposal`, `applied`, `ask-region` each "No console logs" after load and after each click (twice: before and after a fresh reload); 01, 03, 04, 05, 06 all tweak values clicked through for the identity-line and word-count measurements with the console still empty; scrollWidth 1680 on every value.

## 10. Fixture notes

- **Bars**: `fixtureBars(600, 20261008)` is a seeded synthetic 1h series. Screen 05 extends it to 1680 bars (70 days from 2024-02-01T00:00Z) so the declared probe window edge (2024-03-31) is on the time axis (VD-C6).
- **Flat target preview** (shared fixture, kept): the 48-bar `mean_abs_return` almost never reaches `gate 0.006`; the gate opens only at bar #146, so the target pane is nearly flat at 0 on 01–03 (VD-A3 v1). The 02 `ask-region` answer says so, computed from the fixture (`96 of 96 bars`).
- **Illustrative ids**: see §4 and `02_SOURCE_BASIS.md` §6 (§5 before v5.0). `retry_after_seconds · 412` on 04 `quota` is illustrative but not labelled so on screen (E2-3).
- **release-v1.1 targets**: `upgrade/research_loop/release-v1.1/` does not exist in this checkout (VD-E4).

## 11. Backlog column on 00: `deps.py` is obsolete

v1 generated the "screens" column of 00's backlog view with `scratchpad/ainl/shots/D/deps.py`, which greps each screen file for `AN-BE-NN`. The v2 screens carry no AN-BE id, so the script would return empty lists. **The column is now kept by hand** (`const SCREEN_DEPS` in the 00 file holds the last v1 output). The v2 source of truth is each spec's §7; the ids derived from them are listed in `02_SOURCE_BASIS.md` §7 (§6 before v5.0). They differ for 05 (and marginally 02): E2-2, open. A v2-aware script should scan `docs/screens/NN_*.md` §7.

## 12. Edits made in packages E3 (v3), E4 (v3.1), E5 (v3.2 + v3.3) and E6 (v4.0)

### 12.x V1.1 ownership update, thanhvuong, 2026-10-22

- 2026-10-22 · V1.1 ownership update (thanhvuong) · ownership remap, no html change. Docs edited: `00_README`, `01_IA_AND_WIRING`, `03_BACKEND_DEPENDENCIES`, `04_PORTAL_WIRING`, `05_ACCEPTANCE`, `06_HANDOFF` and the seven screen specs; `02_SOURCE_BASIS`, the html files, `index.html` and `support.js` are unchanged. Owner values come from `upgrade/ai_native_loop/implementation/OWNERSHIP_AND_GAPS.md`; the plan is `DOCS_UPDATE_PLAN.md`.

### 12.x v5.0 P4 (hand-off, packages A–B docs + Fable, 2026-10-16)

- New `docs/06_HANDOFF.md`: §1 delivery (commits, pack, bundle, artifact, 40 fixture views, coverage and acceptance counts), §2 how to open and a 30-minute review path, §3 decision register for Bobby (package A: every open OWNER_DECISION / VISUAL_DECISION_REQUIRED row of `03_BE` §3–§4, deduped, with the option the hi-fi draws), §4 codex index (package A: `03_BE` §5 / §7 items and CODEX rows mapped to guide §11.2 families, §25.3 documents and the first ANX phase that needs them), §5 ANX-00…09 map (package B: spec sections, fixture views, acceptance rows, UXB ids, journeys and decisions per phase), §6 Reuse report v5.0, §7 honest limits, §8 digests and rollback, §9 next-step proposal.
- `index.html`: the docs line of phase P3 links `docs/05_ACCEPTANCE.md` and `docs/06_HANDOFF.md` (href + text only). Html 00–05 and `support.js` unchanged since P3; 06: the rival 1 strings (VD-V50-06-2 chip, `recover` kv row, supersede reason, agent-column summary) now read `rival 1 INCONCLUSIVE · fd_0004 · w2 pair confounded` (the P3 amendment; the html and spec 06 §8.3 / §11 / §12 still said `CONTRADICTED_IN_SCOPE`); a same-day follow-up commit removed the doubled `· fd_0004 · w1 w2` tail the first edit left in the agent-column summary and aligned spec 06 §11; a second follow-up (markdown scan) reshaped the five P3 rows 00-T22 / 02-T37 / 03-T42 / 04-T13 / 05-T14 to their §11 table shape and escaped the `Ask \| Build` pipe in `01_IA` §19.1 and `06_HANDOFF` §6 (cells no longer split); a third follow-up (screenshot review of all 40 fixture views) set the chart `localization.locale` to `en-US` on 01–06 (axis month labels had followed the browser locale), made the 00 `errors` screen chips link `#<view>`, and corrected four spec strings (06 §4.1 rival 1, 01 §8.4 inspector `trace`, 00 §8.3 / §12 three entry cards, 05 §8.4 `QuantBT` chip `proposed`); a fourth follow-up closed the documentation gaps of a cold double-check of guide v1.1 against the pack (614 requirement rows, `05_ACCEPTANCE.md` §8.2): 01_IA §16.4–§16.8, 03_BE §7 items 30–34, §7.1 effect-class vocabulary in specs 01 / 04 / 05, 04 §9 rows, C03 keys in the 04 Expand JSON, new ABSENT VD rows, VD-V50-X-12 branch base; `03_BE` §3 VD-F06-2 marked resolved v5.0 P2 (`registered` view); specs 04 / 05 §12: VD-V33-04-5 / 05-6 closed by VD-V50-X-6 (measurement only). Sha table §13. Bundle `tmp/AI-Native-Loop-hifi-v5.0-P4-bundle.zip` (24 files; sha in the Bobby message §7a); artifact Version 14 (P4 html after follow-up 4; 13 = follow-up 3, 12 = follow-up 1, 11 = first P4 commit). No push, no PR: Bobby's call.

### 12.x v5.0 P3 (acceptance pass, packages A–B docs + Fable browser checks and html fixes, 2026-10-16)

- New `docs/05_ACCEPTANCE.md` (≈ 11 900 words): §1 UXB-T001…T100 → spec rows → hi-fi status (package A), §2 RV45 → tests, §3 VS-A…G click paths on the fixture views (package B), §4 responsive (Fable, built-in browser, before / after table), §5 contrast (6 962 text elements, palette matrix), §6 accessibility (static + browser), §7 DoD §26.5, §8 phase report §24.1, §9 verdict MOCK_ACCEPTED + open items (VD-V50-P3-1 … P3-4).
- Html 01–06: header row 1 `min-height:44px; flex-wrap:wrap; gap:2px 12px; padding:2px 16px` (one line at 1680, two below ~1440); `[data-chart-toolbar]` `overflow-x:auto`; 01 / 02 / 04 footer label without the gold colour; 05 readout value cell wraps; 03 `comparability` `CONFOUNDED`; 06 `recover` rival 1 / supersede reason aligned with 05, `Prepare next experiment` title; 01 / 02 legend info `aria-label`. Chrome, hex sets, `support.js` unchanged (`audit-p2.sh`); `node --check` 7 / 7.
- Specs 00–06: §8.1 P3 bullet, §12 `v5.0 P3` line; §11 rows 00-T22, 01-T35, 02-T37, 03-T42, 04-T13, 05-T14 (the nine UXB ids no spec cited); 01-A10, 04-A15 → `partial`; 03 `NOT_COMPARABLE` → `CONFOUNDED`. Word counts 5 010 / 8 269 / 9 023 / 8 974 / 8 735 / 8 495 / 9 038 (the four P2 changelog lines were condensed to stay near the caps; 02 / 06 are 23 / 38 words over the P1 cap, accepted).
- `03_BACKEND_DEPENDENCIES.md` §4.11: VD-V50-P3-1 … P3-4, VD-V50-06-2 amendment, P3 note, Resume-link note corrected; `01_IA_AND_WIRING.md` §20 recomputed (`ladder_p2.py`); `04_PORTAL_WIRING.md` §8.7 note (VS-E entry actions stay DOCS_ONLY); this README §0, §3 docs list, §13 sha table.

### 12.x v5.0 P2 (packages A–D html + specs, Fable cross-cutting docs, 2026-10-16)

- Html 00–06 and their specs by four packages (A: 00 + 01 + the two `index.html` card descriptions; B: 02 + 03; C: 04 + 05; D: 06), briefs `scratchpad/ainl/briefs/p2/`, reports `work/p2/{A,B,C,D}.md`, backups `work/p2/*_before/` (scratchpad, not shipped). Each package also rewrote its spec sections 3, 5, 8.3, 8.4, 11 (`mock` column) and 12 (`v5.0 P2` changelog line, removed strings, decisions `drawn v5.0 P2`); caps kept (00 ≤ 5 000, others ≤ 9 000 words).
- Fable: decisions during the pass (recorded in `03_BACKEND_DEPENDENCIES.md` §4.11 notes): `Analyze this` on every screen, `#<view>` fragments on every screen, 03 `problems` chip `fix proposed`, 04 `intent` in the switcher, 05 Sharpe / max drawdown as `<value>`, X-9 not applicable on 04 / 05, step-strip future colour `#4e5a6e` on 01–06. `index.html`: P3 heading and note reworded to the guide §6.2 model. `01_IA_AND_WIRING.md` §20: MOCKED recomputed from the P2 spec mock columns (`scratchpad/ainl/ladder_p2.py`; 24 rows changed, 29 → 46), sha table = P2 html. `04_PORTAL_WIRING.md` §8.7 note. This README: §0 bullet, §3 table (fixture views and P2 affordances), 40 fixture views, §7 P2 measurement, this entry.
- Checks: `audit-p2.sh` (node --check 7/7, hex set diff 0 per file, chrome blocks SAME, `support.js` SAME, no `@fold` / `holdout untouched` / `Analyse with code` / brand names / ids on 01–06, `fixture:` once per file, spec h2 12/12 and word caps) and the built-in browser at 1680 × 1000 (every fixture view of 00–06, 0 console errors, `#<view>` fragments, Expand composer, Register dialog, switcher not clipped).

### 12.x v5.0 (docs package E, 2026-10-16)

- Docs only (no html, `index.html`, `support.js`, git or browser in this package; the four files before E are copied to `scratchpad/ainl/work/v50/E_tmp/`). `01_IA_AND_WIRING.md`: title, v5.0 header paragraph, superseded line on §1 and §12, v5.0 notes on §3, §8, §9, §11, §13, §14, link-graph line for the screen specs, new §16 loop map and handoffs, §17 state axes and shared projection, §18 action catalog, §19 frontend shell contract, §20 coverage ladder (57 capabilities). `03_BACKEND_DEPENDENCIES.md`: title, v5.0 header note, §3 rows VD-V50-X-11 and VD-V50-X-10 plus the word-budget closures, new §4.11 (every VD-V50 id and the closures of older ids, noted in place in the older rows), §5 pointer, new §6 index and §7 Backend request v5.0. `02_SOURCE_BASIS.md`: title, new §4 v5.0 sources (B00–B04, W01–W07, guide digest, labels), old §4–§6 renumbered §5–§7, `inferred, verify at implementation` marks. `00_README.md`: title, head bullets, §0 v5.0 bullet, §2 step 2, §3 spec-section column and index note, pack documents, §7 sentence, this entry and the `02_SOURCE_BASIS.md` section references; §13 untouched (Fable regenerates the file table after P1).

### 12.x v4.5 (Fable, no package, 2026-10-14)

- `01_IA_AND_WIRING.md`: §3 `agent` / `recover` CTA rows (12 rows, from `primaryLabel` / `primaryReason` / `nextLine`); new §14.1 table for the 31 guide subsections that had no §14 row; header. `00_README.md`: this entry and the §0 bullet. `03_BACKEND_DEPENDENCIES.md`: header note (no new item). Nothing else.

### 12.x v4.4 (package E, 2026-10-13)

Docs only (no html, `index.html` or `support.js` edited; no git command; no browser; numbers from DECISIONS-v44; the docs before E are copied to `scratchpad/ainl/work/v44/e_docs_before/`): screen specs 00–06 (§1 word line + `Cold-read review (v4.4)` meta row, a v4.4 paragraph after the v4.3 one, State / §4 / §5 strings brought to the html, one §5 test row, a §6 changed-strings bullet, a §7 source row → review reports, a §8 reuse line), flows F00–F06 §8 (`agent` / `recover` rows; F02 `example`; F00 `ladder` / `errors`; F04 §6 / §11 batch CTAs), all ≤ 900 words, `01_IA_AND_WIRING.md` (header, state table, §9 cards, §11, §14 rows, story map, §15 Library row and counts; §14 counts re-checked by python, unchanged 149 · 140 · 5 · 4), `02_SOURCE_BASIS.md` (title, rev 2 / rev 3 digests, §3 note), `03_BACKEND_DEPENDENCIES.md` (title, header, §3 VD-V44-02-1, new §4.10, older-row corrections, §5 line), `04_PORTAL_WIRING.md` (title, §4 row) and this README (title, head bullet, §0, §1 hex exception, §4 rows, §7, §10).

### 12.x v4.3 (package E, 2026-10-13)

Docs only (no html, `index.html`, `support.js` or flow spec edited; no git command at all; no browser; numbers from AUDIT-v43; the docs before E are copied to `scratchpad/ainl/work/v43/e_docs_before/`): screen specs 00–06 (a §1 meta row `Accessibility (v4.3)`, a v4.3 paragraph after the v4.2 one, a §3 bullet, one §5 test row, §6 accessible names marked as not on-screen text, a §7 source row → guide v0.4 §26.4, a §8 reuse line; 02 also the plot alt prefix and the group labels in §6 and 549 → 545), `01_IA_AND_WIRING.md` header / §7 (focus) / new §15 / 549 → 545 in the §14 §19.1 row (counts untouched), `02_SOURCE_BASIS.md` title / §3, `03_BACKEND_DEPENDENCIES.md` title / header / §3 / §4.9 / §5 / 549 → 545, `04_PORTAL_WIRING.md` title / header / §4 / 549 → 545 in §5, this README (title, head bullet, §0, §7, §12.x). Every quoted string was grepped in the seven html files (html-unescaped). §13 is left for Fable to regenerate.

### 12.x v4.2 (package E, 2026-10-13)

Docs only (no html, `index.html`, `support.js` or flow spec edited; no git command at all, not even `git status`, because the caller forbade git; no browser; word counts from AUDIT-v42; the docs before E are copied to `scratchpad/ainl/work/v42/e_docs_before/`): screen specs 00–06 §1–§8 (Meta, a v4.2 paragraph, the Details drawer overlay subsection, §3 bullets, pitfalls, tests, §6 strings, §7 source rows, §8 reuse), `01_IA_AND_WIRING.md` header / §3 / §7 / §8 / §9 / §11 / §12 / §14, `02_SOURCE_BASIS.md` §3 / §5, `03_BACKEND_DEPENDENCIES.md` header / §1 / §3 / §4.6 / §4.8 / §5, `04_PORTAL_WIRING.md` header / §4 / §5 / §6, this README (title, head bullet, §0, §3, §7, §12.x). §13 is left to Fable. Every quoted string was grepped in the seven html files (html-unescaped); computed values were read from the rendered `renderVals()` output. The html wins over the package reports where they disagree (`03_BACKEND_DEPENDENCIES.md` §4.8 notes).


### 12.x v4.1 (package E, 2026-10-13)

Docs only (no html, `index.html`, `support.js` or flow spec edited; no git except a read-only `git status`; no browser; word counts from AUDIT-v41; backups before E in `scratchpad/ainl/v41bak/docs/`): screen specs 00–06 §1–§8, `01_IA_AND_WIRING.md` header / §8 / §9 / §12 / §14, `02_SOURCE_BASIS.md` §3 / §5, `03_BACKEND_DEPENDENCIES.md` header / §1 / §3 / §4.7 / §5, `04_PORTAL_WIRING.md` header / §4 / §5 / §6, this README (title, head bullet, §0, §3, §7, §12.x). §13 is left for Fable to regenerate.

### 12.0 v4.0 (E6, 2026-10-12)

Docs only: no html, `index.html`, `support.js` or flow spec edited; no git except a read-only `git status`; no browser (word counts come from Fable's AUDIT-v40). Backups of every doc before E6: `scratchpad/ainl/work/v40/E/bak/`. Every on-screen string quoted in §6 of the screen specs and every matrix cell was checked by grepping the html files (scripts in the same scratchpad folder); where a package report disagreed with the html, the html won (04 header CTA is `Approve & run`, 03–06 Context `level` has no `title`).
- `docs/screens/00_loop_map.md` … `06_next_version.md`: §1 Meta (Tweaks with the full enum, in-screen switches, v4.0 word budget), a v4.0 paragraph and a `State · agent` (00: `ladder`) section, §3 data rows, §4 elements, §5 transitions, §6 v4.0 copy bullets, §7 source rows, §8 Reuse report rows; VD-V40-00-1 … 06-3 cited where they apply.
- `docs/01_IA_AND_WIRING.md`: title and header note; §8 Activity labels (§19.3), error states (§19.5), controls row and tones; §9 v4.0 card kinds and shared vocabulary; §12 flows unchanged note; new **§14** upgrade guide V1 coverage matrix (135 rows · 88 DRAWN · 28 DRAWN_PARTIAL · 10 DOCS_ONLY · 9 NOT_DRAWN) with the story map §20.1 / §20.2 / §20.3.
- `docs/02_SOURCE_BASIS.md`: title; upgrade guide V1 source note (path, V1.0, date, sha, size, sections drawn) and rows P27–P37; §5 rows for the v4.0 story ids, the plan digest, usage figures and 02 counts.
- `docs/03_BACKEND_DEPENDENCIES.md`: title and header note; §1 v4.0 notes (AN-BE-01 / 02 / 05 / 09 / 10, four `AN-BE-NEW (codex to number)` items, no renumbering); §3 OWNER_DECISIONs VD-V40-X-1 … X-3; new §4.6 (45 `VD-V40-*` rows); §5 v4.0 Backend request (6 items).
- `docs/04_PORTAL_WIRING.md`: title and header note; §4 row `v4.0 agent panel` (nothing new mounted); §5 rows VD-V40-X-1 … X-3; §6 item (6) and the upgrade guide V1 §16.2 entry actions as DOCS_ONLY proposals.
- `docs/00_README.md`: title, head bullets (v4.0, upgrade guide V1), §0 v4.0 paragraph, §3 tweak enums (25 values, two icon-only controls), §7 v4.0 counts, this §12.0. §13 file table not regenerated in E6.

**E5 (v3.2 + v3.3, 2026-10-08).** Docs only: no html, `index.html` or `support.js` edited; no git, no browser. Backups of the four docs before E5: `scratchpad/ainl/v33bak/docs/`. Claims were checked by grepping the html files.
- `docs/01_IA_AND_WIRING.md`: header v3.2 + v3.3 note; §4 picker, footer and Library dialog links (no new route); new §4.1 chart shell table and picker rows rule (X-2); §6, §7 (chart column, Layers / Tools, Context, inspector 8 rows), §8–§11 notes; §13 re-statused (9 rows) and 4 rows added (§11.1 Indicators library, §11.2 workspace switching, §13.3 helper Details, §14.1 sketch rail): 101 rows · 66 · 18 · 10 · 7; §13.1 note on the QuantView layout reference.
- `docs/00_README.md`: title, header, §0 v3.2 and v3.3 paragraphs, §4 critic and example-version rows, §5 rules 2–3, §6 amendments, §7 counts, §8 pane row, this §12, §13 regenerated last.
- `docs/03_BACKEND_DEPENDENCIES.md`: header note; §1 AN-BE-04 cell and v3.2 / v3.3 notes (no AN-BE added); §3 OD-3, OD-5; §4.5 VD-V31-02-3, 02-5, X-2 fixed, VD-V32 and VD-V33 tables (OWNER_DECISIONs VD-V32-X-1, VD-V33-X-1, VD-V33-X-2; open VD-V32-06-3, VD-V33-X-4, the 01 / 02 `SAME_CLOSE` chip, VD-V33-04-5 / 05-6); §5 picker request summary.
- `docs/04_PORTAL_WIRING.md`: title and header note; §2 picker paragraph; §4 chart-shell row; §6 Backend request item (5). No route, `target_key` or card changed.

**E4 (v3.1, 2026-10-08).** Docs only: no html, `index.html` or `support.js` edited; no git, no browser. Every coverage claim was checked by grepping the html files and screen specs.
- `docs/01_IA_AND_WIRING.md`: new §13 guide coverage matrix (97 rows; 54 DRAWN · 24 DRAWN_PARTIAL · 11 DOCS_ONLY · 8 NOT_DRAWN); v3.1 notes in the header, §4 (`Focus`, `Open in Compare` back as static controls), §7 (inspector rows, dock toolbar / Plots / Console, agent tabs, composer), §8 (Activity tab rows, VD-V31-X-3) and §10 (composer chips).
- `docs/00_README.md`: title and §0 v3.1 paragraph; §6 v3.1 amendments; §7 v3.1 heaviest-view counts; this §12; §13 regenerated last.
- `docs/03_BACKEND_DEPENDENCIES.md`: header v3.1 note; §1 hand-off list now points to the matrix rows H1–H9 (H1 DRAWN_PARTIAL, H2 NOT_DRAWN); §4.5 appends every `VD-V31-*` item with status, plus VD-V31-X-1…X-3 and the note that Activity labels are UX labels, not reason codes.
- `docs/04_PORTAL_WIRING.md`: unchanged (no route or journey card changed in v3.1; 00 and `index.html` byte-identical).
- Cross-check: flow specs F00…F06 887–899 words, 12 `## ` sections each; screen specs 01–06 carry v3.1 rows in §8 Reuse report; hex in docs only names existing tokens or the VD-W real-vs-hi-fi values.

**E3 (v3).** Docs only. No html, `index.html` or `support.js` was edited; no git, no browser.

| Item | File | Change |
|---|---|---|
| 1 | `docs/00_README.md` | §0 v3 (index, flows, portal fit); §2 open `index.html` first; §3 table gains `Flow spec` and `Route (proposed)`; §6 portal shell block above the workspace header rows; §7 v3 scope note; §8 shell row; §12 and §13 rewritten. |
| 2 | `docs/01_IA_AND_WIRING.md` | header route note (D1); §4 link graph adds `index.html` (→ 00, every html, every flow spec, real-card anchors) and the topbar / breadcrumb / rail links, the stale sidebar link removed; §6 portal topbar and rail invariants; new §12 flows ↔ screens ↔ journey cards. |
| 3 | `docs/03_BACKEND_DEPENDENCIES.md` | new §4.5: VD-W1…W10, every `VD-F0N-k` with status, the pre-v3 screen routes; §5 journey / registry request summary pointing to `04_PORTAL_WIRING.md` §6. |
| 4 | flow specs, `04_PORTAL_WIRING.md` §2, `index.html` | cross-check of route, target_key and card_id: all equal (`01_IA_AND_WIRING.md` §12). |
| 6 | `docs/screens/00…06_*.md` | §1 route rows normalized to the D1 routes (earlier values in `03_BACKEND_DEPENDENCIES.md` §4.5); §8 kit sentence now says topbar/rail are mirrored from the real portal shell (v3). |
| 7 | `docs/04_PORTAL_WIRING.md` §4, `docs/flows/F01_start_research.md`, `docs/flows/F02_write_indicator.md` (flow files removed in v5.0, history at `839d7da`) | row 01 now cites the K15 dataset catalog endpoints (`catalog-v2`, `…/symbols`, `…/bar-metadata`) instead of `/api/v1/data/*`; VD-F01-3 and VD-F02-3 marked resolved. F01 and F02 stay at 896 words, 12 sections. |

Open after E3 (reported, not edited; outside the E3 file list or not a typo):
- `docs/flows/F04_verify_with_quantbt.md` (removed in v5.0, history at `839d7da`) §3 says a `requires_alpha` card without an alpha is `DEPENDENCY_REQUIRED`; `04_PORTAL_WIRING.md` §2 and `index.html` keep every AI Native card `AVAILABLE` and render `alpha_id NOT_BOUND` instead (SPEC_MISMATCH, owner of F04 to align).
- `docs/02_SOURCE_BASIS.md` P25 still names the pre-v3 prefix `/research/ai-native/…`.
- 04 `Review setup` and 05 `Open in Evidence Hub` / `Open replay` still target release-v1.1 files (VD-F04-1, VD-F05-1, VD-F05-3); `01_IA_AND_WIRING.md` §4–§5 describe them as built.

### 12.1 Earlier: package E2 (v2), kept for history

| Fix | File | Change |
|---|---|---|
| F1 | `AI Native 02 Write Indicator.dc.html` | Identity line state text shortened so `example pins · not tuned` never ellipsizes at 1680: `proposal` `dr_0001 → dr_0002 · 1.0.0 → 1.1.0 · DRAFT · candidate preview` → `dr_0002 · 1.1.0 · PROPOSAL`; `applied` `DRAFT · candidate · not checked` → `CANDIDATE`; `ask-region` `DRAFT · Ask` → `ASK`. One JS comment updated. Nothing else changed (diff: 4 lines). sha256(16) before `de7616d5f97608ae` (51 897 B) → after `59c9cd04e4886392` (51 903 B). |
| F1 | `docs/screens/02_write_indicator.md` | §2 identity bullets, P4 pitfall and the §6 identity strings updated to the new text. |
| F2 | `docs/00_README.md`, `01_IA_AND_WIRING.md`, `02_SOURCE_BASIS.md`, `03_BACKEND_DEPENDENCIES.md` | v2 refresh (this pack). |
| — | 01 | Checked, not changed: `template` identity fits (1103 / 1163 px). |

v1 package E edits (03 baseline target dotted, `vol_len` pin 24) are still in place and recorded as VD-B2 / VD-B5 in `03_BACKEND_DEPENDENCIES.md` §4.4.

## 13. File table (sha256, first 16 hex)

Measured after the v4.1 edits (2026-10-13) with sha256 and byte counts (python `hashlib`, equal to `shasum -a 256` and `wc -c`), every file in the pack (28 files until v4.5; 21 files from v5.0, the seven flow specs merged into the screen specs). This README cannot list its own hash (`self`); the handoff report carries it. The pack has no `tools/` folder (`tools/chrome.py` stays in the scratchpad). Unchanged since E3 (v3): `AI Native 00 Loop Map.dc.html`, `index.html`, `support.js`, `docs/02_SOURCE_BASIS.md`, `docs/screens (v5.0: no docs/flows any more)/F00_loop_map.md`, `docs/screens/00_loop_map.md`. Changed in v3.2 / v3.3: the six workbench html files, flow specs F01–F06 and screen specs 01–06 (packages A–D), and in E5 `docs/00_README.md`, `docs/01_IA_AND_WIRING.md`, `docs/03_BACKEND_DEPENDENCIES.md`, `docs/04_PORTAL_WIRING.md`. E5 edited no flow or screen spec. v3.4 changed the six workbench html files, screen specs 01–06, `docs/00_README.md`, `docs/01_IA_AND_WIRING.md` and `docs/03_BACKEND_DEPENDENCIES.md`; flow specs, `04_PORTAL_WIRING.md`, 00, `index.html` and `support.js` are unchanged. v4.0 (2026-10-12) changed all seven html files (00 `ladder` view; 01–06 `agent` tweak, Actions popover, Expand overlay), all seven screen specs and the four root docs; flow specs F00–F06, `index.html` and `support.js` are unchanged. Changed in v4.1 (2026-10-13): the seven screen html files (01–06 `recover` tweak, 00 `errors` view; chrome blocks byte-identical to v4.0) and every doc except `docs/screens (v5.0: no docs/flows any more)/*`; `index.html` and `support.js` unchanged since v3.

| File | Bytes | sha256 (16) |
|---|---|---|
| `AI Native 00 Loop Map.dc.html` | 66890 | `555fdee59c263f8b` |
| `AI Native 01 Start Research.dc.html` | 156104 | `aa0a038fc537459f` |
| `AI Native 02 Write Indicator.dc.html` | 189438 | `8b385488434cff95` |
| `AI Native 03 Refine Candidate.dc.html` | 187768 | `0ee36ec58d7bce7e` |
| `AI Native 04 Verify with QuantBT.dc.html` | 167640 | `acc5228a58bb736f` |
| `AI Native 05 Read Results.dc.html` | 161927 | `898007c104d7c781` |
| `AI Native 06 Next Version.dc.html` | 166696 | `d1ae01827b4390cc` |
| `index.html` | 55654 | `b84cd07a5ebf3771` |
| `support.js` | 69150 | `8fe7df74405f3c55` |
| `docs/00_README.md` | (this file) | self (see handoff report) |
| `docs/01_IA_AND_WIRING.md` | 184533 | `9a381f127a7903a5` |
| `docs/02_SOURCE_BASIS.md` | 44495 | `3d31becc7755fb87` |
| `docs/03_BACKEND_DEPENDENCIES.md` | 158036 | `a82761ad76b0a722` |
| `docs/04_PORTAL_WIRING.md` | 39753 | `3c067cd9400e3970` |
| `docs/05_ACCEPTANCE.md` | 69967 | `0d8ea1a09f00815f` |
| `docs/06_HANDOFF.md` | 60615 | `0cea13ead8e37e6e` |
| `docs/screens/00_loop_map.md` | 30974 | `2a87934aa096f72d` |
| `docs/screens/01_start_research.md` | 51667 | `f8aa76908e60e1d6` |
| `docs/screens/02_write_indicator.md` | 56862 | `b4f82b6efa0e5882` |
| `docs/screens/03_refine_candidate.md` | 57884 | `d918561811772e80` |
| `docs/screens/04_verify_with_quantbt.md` | 59270 | `345e8b93c6dc5ff5` |
| `docs/screens/05_read_results.md` | 57127 | `e3a5651d0ef68f81` |
| `docs/screens/06_next_version.md` | 61147 | `323b59a53a722a1b` |

V1.1 digests of the docs edited on 2026-10-22, measured on the copies of this update; the table above stays the P4 record and this README is `self`.

| File | Bytes | sha256 (16) |
|---|---|---|
| `docs/01_IA_AND_WIRING.md` | 187283 | `3e5cf67710b99d83` |
| `docs/03_BACKEND_DEPENDENCIES.md` | 167078 | `5b98c0803dc05200` |
| `docs/04_PORTAL_WIRING.md` | 41616 | `f27032f43d1b31d0` |
| `docs/05_ACCEPTANCE.md` | 75355 | `d8c88dfbd0995e11` |
| `docs/06_HANDOFF.md` | 67683 | `fff9443c11c01174` |
| `docs/screens/00_loop_map.md` | 31622 | `afddd6a600c38de7` |
| `docs/screens/01_start_research.md` | 52534 | `0bc22971ec37cc78` |
| `docs/screens/02_write_indicator.md` | 57814 | `a858f4577a97cbcc` |
| `docs/screens/03_refine_candidate.md` | 59113 | `92914e487bfba84b` |
| `docs/screens/04_verify_with_quantbt.md` | 60444 | `1a1a5ff599bd9d73` |
| `docs/screens/05_read_results.md` | 58101 | `d75471b3f69032a9` |
| `docs/screens/06_next_version.md` | 62137 | `927a172ae31e6dd7` |


## 14. V1.1 implementation: reading order, build ref and slices on fixtures (S9)

### 14.1 Reading order

1. `upgrade/ai_native_loop/implementation/phase-reports/ANX-09.md`: status, gate ledger, P1 register, release note, known limitations, owner hand-off.
2. `implementation/ACCEPTANCE_MATRIX.md`: the 163 ids with fixture and real results, generated from `implementation/acceptance/acceptance_matrix.v1.json`.
3. `implementation/ACCEPTANCE_AND_RUNBOOK.md`: flags, enable and rollback order, incident cards, how to rerun every lane.
4. `implementation/COMPATIBILITY_MATRIX.md`: runtimes, flags × runtimes, versions, widths.
5. `implementation/INTEGRATION_GAPS.md` and `implementation/INTEGRATION_MATRIX.md`: requests to Bobby, endpoints.
6. Phase reports ANX-00…ANX-08, then this README §3.1 and the screen specs.

### 14.2 Branch and build ref

Branch `feat/ai-native/anx-00-01-thanhvuong` on primus-origin over the baseline `7818d563`; head before S9 `7fa9910b`; S9 commits `PENDING · lead` (filled at commit time). No deployed dev build is granted yet (§2.1, BR-66); the frontend builds with `npx vite build` on the server (`implementation/phase-reports/ANX-08.md:20`). Provider label: `test adapter · scripted, in process` with the provider flag on, `FIXTURE` otherwise; a real adapter name appears only after BR-10.

### 14.3 Try each slice on fixtures

Every flag defaults off. On a dev or test cell turn on `FEATURE_AI_NATIVE` with `FEATURE_AI_NATIVE_FIXTURE_BRIDGE` and `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE`, then the flags of the slice (dependencies: `implementation/ACCEPTANCE_AND_RUNBOOK.md` §2). Routes are the ones the code serves (`apps/portal/frontend/src/features/ai-native/routes.ts`); §2.2 above lists the proposed routes of the hi-fi, and 05 is served at `read-results`, not `read` (D-22 of the ANX-09 report). Fixture runs are labelled `FIXTURE` everywhere; nothing here is a real QuantBT run or a real model.

| Slice | Extra flags | Entry route | What a fixture walk shows | Real half |
|---|---|---|---|---|
| VS-A | `FEATURE_AI_NATIVE_ANALYSIS`, `FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER` | `/research/quantbt/ai-native/start` → `/research/quantbt/ai-native/write` | chat without an alpha, data pin, `Analyze this` with QUEUED → RUNNING → terminal, code / table / plot, no registry or run side effect | NOT_RUN · BR-04 |
| VS-B | `_DRAFTS`, `_PREVIEW`, `_AUTHORING`, `_EXPERIMENTS`, `_DISPATCH`, `_FIXTURE_RUNS` | `/research/quantbt/ai-native/write` → `/refine` → `/verify` | proposal Apply / Undo, preview, Check candidate, Register DRAFT, one approval, a `FIXTURE` run id | NOT_RUN · BR-66 |
| VS-C | VS-B flags + `_BATCH` | `/research/quantbt/ai-native/verify/:session` | batch of nodes with reuse, unknown → reconcile → same run, expiry → Review remaining work | NOT_RUN · BR-66 |
| VS-D | `_READOUT`, `_REVIEWS`, `_DRAFTS` | `/research/quantbt/ai-native/read-results` → `/next` | readout from receipts, Request review, decision card, child draft and Prepare next experiment | NOT_RUN · BR-04, BR-10 |
| VS-E | `_READOUT` | `/research/quantbt/ai-native/read-results` (cold entry with the in-screen picker) | AI Native side of the return; entry actions inside Research screens are protected (BR-86) | NOT_RUN · BR-86, BR-66 |
| VS-F | `_PROVIDER`, `_USAGE_V2` | `/research/quantbt/ai-native/read-results/:session` | provider card on failure, Retry as a new attempt with zero new runs, consent and switch rules | NOT_RUN · BR-10 |
| VS-G | `_READOUT`, `_CONTEXT_V1` | Details drawer on 02, 04 or 05 | cutoff and exposure rows, retrospective switch only through an explicit action | NOT_RUN · BR-04 |

Browser evidence of these walks: committed lane `apps/portal/frontend/e2e/ai-native/` (final strict lane 71 / 71 `PASS · fixture` on the Mac with system Chrome, `implementation/evidence/browser/s9-final/`; wave 1 run in `s9-a1/`), the lead's PV13 rounds 1 and 2 (`implementation/phase-reports/ANX-09.md` §2) and the PV rounds listed in each phase report.

2026-10-24 · S9 implementation reading order, build ref and slices (thanhvuong) · this §14 only.
