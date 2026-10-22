# AI Native Loop · Action traceability · package D · ANX-00 pre-baseline

| Item | Value |
|---|---|
| status | PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) |
| date | 2026-10-19 |
| baseline read | SNAP = `git archive` of `origin/docs/research-loop-plan` at `d3d99f26` (Research Loop = V11 "QuantBT Backtest Loop"); not the implementation base, which Bobby has not given (V11 §0.2, §3.1) |
| design read | PACK = hi-fi pack v5.0-P4 (`upgrade/ai_native_loop/hifi/`), guide v1.1, V11 handoff |
| runtime | nothing was run; no endpoint, page or test was exercised |
| owner | T thanhvuong (all FE handlers and AI Native BE operations below); P Bobby provider bridge; Q Bobby QuantBT / Research authority |

## 1. Scope, counting rule and conventions

Nguồn nhãn là 40 view trong `marks_00.py … marks_06.py`, tổng 463 nhãn đánh số. Số của nhãn là vị trí 1-based trong `marks`, khớp với số mà dòng `steps` của từng view trích. Mỗi nhãn nằm ở ít nhất một trong ba bảng: hành động ở §2, state carrier ở §3 hoặc excluded ở §1.1. Nhãn dùng chung giữa nhiều view như composer, dock hay Layers được gộp vào một hàng, cột đầu liệt kê mọi lần xuất hiện `view·n`. Nhãn chứa nhiều nút được tách thành hàng con a), b), c). Nút không có số riêng nhưng nằm trong một nhãn, như `Reject` trong card hay `Run the rest` ở dòng steps, được ghi dưới số của nhãn chứa nó. Độ phủ được kiểm bằng script trong scratchpad: không nhãn nào bị thiếu.

Conventions used in the tables:

- `spec action` is the on-screen label as each spec's action table lists it. The brief names section 3; in the pack the action table is section 5 of `PACK:docs/screens/0n_*.md`, while section 3 holds the flows.
- `action_id` is the pack id where the pack defines one, per PACK:docs/01_IA_AND_WIRING.md §18.2 and each spec §5, whose action_id column carries the operation name. Elsewhere it is `[ĐỀ XUẤT] ai_native.<screen>.<verb>`. Dispatch goes by id, never by label text, per PACK:docs/01_IA_AND_WIRING.md §17.3.
- `effect` uses the class list of PACK:docs/01_IA_AND_WIRING.md §18.1, which reproduces guide v1.1 §7.1. The brief calls it V11 §7.1; the V11 handoff has no class table and its §7.1 is the state-axis rule. `none (view state)` means no server effect. Task control and Research `cancel run` are §7.3 controls, not §7.1 classes, per PACK:docs/screens/04_verify_with_quantbt.md §5.
- `FE handler` is a proposed module relative to the logical root `features/ai-native/` that the brief names. The physical path follows the V11 §4.1 namespace `<frontend>/research/ai-native/**` once ANX-00 writes `SCOPE_MANIFEST.yaml`; in the SNAP layout that is `apps/portal/frontend/src/research/ai-native/` [ĐỀ XUẤT]. Every handler dispatches through `actions/ActionDispatcher.ts`, per PACK:docs/01_IA_AND_WIRING.md §19.1.
- `BE op` is an AI Native domain operation owned by T. None exists in SNAP: a case-insensitive grep for `ai-native` / `ai_native` over SNAP returns 0 files, so every BE op is `[ĐỀ XUẤT]`. Names from PACK §18.2 are reused; names first proposed here carry `*` and are listed in §4. `upstream` is the SNAP openapi operationId the BE op calls or the FE route it resolves to; `none` means no upstream call.
- `ctx / confirm` holds `requires_context` and `requires_confirmation` of `ActionAffordance`, per V11 §8.4 and PACK:docs/01_IA_AND_WIRING.md §17.3.
- ANX phase follows V11 §15.1. Test ids are kept unchanged: UXB-T0nn from PACK:docs/05_ACCEPTANCE.md §1, spec rows `0n-Ann` / `0n-Tnn` from each spec §11, VS-A…G steps from PACK:docs/05_ACCEPTANCE.md §3, HF-V1-nn from V11 §17.2 and HF-V11-nn from V11 §17.6.

### 1.1 Excluded labels

| occurrences (`view·n`) | label | reason |
|---|---|---|
| 00-landing·2, 00-empty·1, 00-capability·1, 00-steps·1, 00-backlog·1, 00-ladder·1, 00-errors·1, 01-empty·4, 01-template·2, 01-agent·2, 01-recover·2, 02-proposal·3, 02-applied·3, 02-ask-region·2, 02-example·2, 02-agent·2, 02-recover·2, 02-study·2, 03-clean·3, 03-problems·3, 03-agent·3, 03-recover·2, 03-registered·3, 04-review·3, 04-intent·3, 04-running·2, 04-quota·2, 04-agent·3, 04-recover·3, 05-historical·3, 05-available·3, 05-current-source·3, 05-agent·3, 05-recover·3, 06-lineage·3, 06-diff·3, 06-agent·3, 06-recover·3, 06-registered·3, 06-source·3 | Nút fixture / Nút đổi tình huống (fixture) | Fixture switcher; not shipped (V11 §6.5; PACK:docs/01_IA_AND_WIRING.md §19.1 `ViewStateStore` row). URL `#view` fragment also mock-only. |
| 00-landing·9, 00-empty·5, 00-capability·6, 00-steps·4, 00-backlog·4, 00-ladder·5, 00-errors·5, 01-empty·16, 01-template·14, 01-agent·13, 01-recover·11, 02-proposal·16, 02-applied·13, 02-ask-region·12, 02-example·11, 02-agent·12, 02-recover·12, 02-study·12, 03-clean·14, 03-problems·14, 03-agent·14, 03-recover·12, 03-registered·13, 04-review·15, 04-intent·12, 04-running·12, 04-quota·12, 04-agent·13, 04-recover·13, 05-historical·15, 05-available·11, 05-current-source·12, 05-agent·13, 05-recover·12, 06-lineage·13, 06-diff·12, 06-agent·13, 06-recover·12, 06-registered·13, 06-source·13 | Footer | Footer `source basis` text and spec link; decoration (V11 §6.5 story ids / unresolved links). Product keeps the `Preview — not a QuantBT result` label on the chart instead. |
| 00-landing·1 | Nhãn trang | Page label `HI-FI · overview`; mock badge, not a state (V11 §6.5). |
| 00-steps·2, 00-steps·3 | Bảy nguyên tắc P1 đến P7 / Card bước 01 đến 06 | `steps` view is pre-guide history; `open screen →` are plain file links (PACK:docs/screens/00_loop_map.md §3.2, §5). |
| 00-backlog·2, 00-backlog·3 | Bảng backlog / Chip trạng thái bảng | `backlog` fixture view for codex/Bobby, not landing content (PACK:docs/screens/00_loop_map.md §1, §8.3). Rows live in `03_BACKEND_DEPENDENCIES.md` §6–§7. |
| 00-ladder·2, 00-ladder·3, 00-ladder·4 | Bảng feature map / Bảng mức compute E0 đến E5 / Bảng phases | `ladder` fixture view (PACK:docs/screens/00_loop_map.md §8.3); E0–E5 authority is enforced per action below, not by this table. |
| 00-errors·2, 00-errors·3, 00-errors·4 | Bảng lỗi / Ví dụ lỗi approval expired / Ví dụ lỗi source changed | `errors` catalogue is docs; each of the 13 states is implemented where it is shown: `source changed` → 03-recover·5, `approval expired` → 04-recover·2 (PACK:docs/01_IA_AND_WIRING.md §19.4). |

## 2. Action rows per screen

### 2.0 00 Loop Map (PACK:docs/screens/00_loop_map.md §5, §11)

| view·n | label | spec action | action_id | effect | FE handler | BE op [ĐỀ XUẤT] → upstream | ctx / confirm | UXB · VS · HF | ANX |
|---|---|---|---|---|---|---|---|---|---|
| 00-landing·3, 00-empty·2 | Card Start a conversation / Start a conversation | `Start a conversation` | `navigation.resolve` → `ai_native_start` | CHAT/READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` + `sessions.create`* → none | ctx: actor + workspace only (I01) · confirm: none; session created at first `Send` on 01, never on GET | UXB-T001 · 00-A01, 00-A02, 00-A11 · VS-A A1 · HF-V1-04, HF-V1-22 | ANX-01 |
| 00-landing·4 | Card Discuss a run · a) open `Pick a run` | `Discuss a run` | [ĐỀ XUẤT] `ai_native.loop.pick_run` | READ_AUTHORIZED | `shell/RunPicker.tsx` | runs.pick (FE read only) → `researchRunLibraryListV1` | ctx: none · confirm: none; never the latest run implicitly | UXB-T011 · 00-A08, 00-T19 · VS-E E2 | ANX-01 |
| 00-landing·4 | Card Discuss a run · b) `Discuss →` | `Discuss →` | `navigation.resolve` → `ai_native_read` | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` → none | ctx: picked `run_ref` · confirm: none | UXB-T011 · 00-A08 · VS-E E2 | ANX-01 |
| 00-landing·5, 00-empty·3 | Card Explore capabilities / Explore capabilities | `Explore capabilities` | [ĐỀ XUẤT] `ai_native.loop.open_capability` | READ_AUTHORIZED | `actions/navigation.ts + stores/ViewStateStore.ts` | `capability.read`* → `researchEngineAtlasGetV1`, `researchDatasetCatalogGetV1`, `researchJourneyGetV1` | ctx: none · confirm: none | 00-A06, 00-T20 | ANX-01 (inventory ANX-00) |
| 00-landing·8 | Resume → | `Resume →`, focus chip | `navigation.resolve` (`session_id`, `view_context_id`) | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` + `sessions.snapshot`* + `sessions.events`* → none | ctx: `session_id` + `view_context_id` + event cursor, ACL re-checked · confirm: none | UXB-T012, T013, T092 · 00-A03, 00-A04, 00-A07 · VS-C C7 · HF-V1-14, HF-V11-12 | ANX-01 |

### 2.1 01 Start research (PACK:docs/screens/01_start_research.md §5, §11)

| view·n | label | spec action | action_id | effect | FE handler | BE op [ĐỀ XUẤT] → upstream | ctx / confirm | UXB · VS · HF | ANX |
|---|---|---|---|---|---|---|---|---|---|
| 01-empty·1 | Breadcrumb và step strip | breadcrumb + step strip `01 Start … 06 Next` | `navigation.resolve` | READ_AUTHORIZED | `actions/navigation.ts + shell/StepStrip.tsx` | `navigation.resolve` → `researchJourneyGetV1` | ctx: target key + `return_context_ref` · confirm: none; Back never re-dispatches | UXB-T011, T096 · 00-A09 | ANX-01 |
| 01-empty·15, 01-template·13, 01-agent·12, 01-recover·10 | Ô nhập · a) `Send` | `Send` | `conversation.send` | CHAT/READ_AUTHORIZED | `actions/conversation.ts` | `conversation.send` → none | ctx: session (created on first send) + attached chips · confirm: none at E0 | UXB-T001, T029, T056 · 01-A02, 01-A13, 01-A14 · VS-A A2 · HF-V1-04, HF-V1-05, HF-V1-06, HF-V11-10, HF-V11-18 | ANX-01 |
| 01-empty·15, 01-template·13, 01-agent·12, 01-recover·10 | Ô nhập · b) `Ask` / `Build` | Ask / Build mode | [ĐỀ XUẤT] `ai_native.shell.set_mode` | none: mode grants no ACL or budget (I07) | `shell/ModeToggle.tsx` | (field `mode` on conversation.send) → none | ctx: none · confirm: none; Build never applies or approves by itself | HF-V1-09 · PACK:docs/01_IA_AND_WIRING.md §10 | ANX-01 |
| 01-empty·15, 01-template·13, 01-agent·12, 01-recover·10 | Ô nhập · c) `Stop` | `Stop agent` | `tasks.control` (stop) | task control (§7.3) | `actions/taskControl.ts` | `tasks.control` → none | ctx: task id · confirm: none; never cancels a run | UXB-T060 · 04-A20 | ANX-01 |
| 01-empty·14, 01-template·12 | Chip ngữ cảnh của composer | composer chips `@chart` `@source` `@indicator` `@selected-range` `@run` `@window` … | `context.update` (on Send) | READ_AUTHORIZED | `actions/context.ts` | `context.update` → none | ctx: resolvable refs; grey chip = not applicable with reason · confirm: none; running task not retargeted | UXB-T010 · 01-A06 · HF-V11-15 | ANX-01 |
| 01-empty·7, 01-template·5, 01-agent·3, 01-recover·3 | Cột Layers · a) layer toggles, BAR INSPECTOR pin | Layers | [ĐỀ XUẤT] `ai_native.chart.toggle_layer` | none (view state) | `chart/ChartAdapter.ts + stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none; no compute | 01-T11 | ANX-03 |
| 01-empty·7, 01-template·5, 01-agent·3, 01-recover·3 | Cột Layers · b) `Switch` (ALPHA group) | picker `Switch` | `context.update` via picker | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: source ref readable · confirm: none; late response for A never paints B | UXB-T009 · 01-T12 | ANX-01 |
| 01-empty·12, 01-agent·6, 01-recover·5 | Cột Agent · a) tabs `Conversation` `Activity` `Context`, `Expand` | Focus chat (`Expand`, `Back to layout`) | [ĐỀ XUẤT] `ai_native.shell.focus_chat` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none; composer + chips kept in focus | UXB-T008 · 01-A09, 01-T17 | ANX-01 |
| 01-empty·12, 01-agent·6, 01-recover·5 | Cột Agent · b) Activity controls `Stop agent` `Pause` `Steer` `Resume` `Branch` | task controls | `tasks.control` | task control (§7.3) | `actions/taskControl.ts` | `tasks.control` → none | ctx: task id; Steer widening compute → new approval · confirm: none | UXB-T060 · 01-T15, 01-T23 · VS-G G4 · HF-V1-19, HF-V11-11 | ANX-01 |
| 01-empty·6, 01-template·4 | Route chip | route chip | `navigation.resolve` → 00 `capability` | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` → `researchEngineAtlasGetV1` | ctx: none · confirm: none | 00-T20, 01-T34 · 00-A06 | ANX-01 |
| 01-empty·10, 01-template·9, 01-agent·5, 01-recover·4 | Dock: Alpha Editor · a) tabs `Source` `Inputs` `Plots` `Console` | dock tabs | [ĐỀ XUẤT] `ai_native.dock.select_tab` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none | 01-T07, 01-T11 | ANX-04 |
| 01-empty·10, 01-template·9, 01-agent·5, 01-recover·4 | Dock: Alpha Editor · b) toolbar `Check` `Update chart` `Review changes` `Run with QuantBT` (all disabled, title reason) | dock toolbar | `authoring.validate` · `preview.request` · view · `experiments.approve` | PREVIEW_CANDIDATE · PREVIEW_CANDIDATE · none · APPROVE/DISPATCH | `actions/authoring.ts · actions/preview.ts · actions/experiments.ts` | `authoring.validate` + `preview.request` + `experiments.approve` → none | disabled on 01: no source; check on 03, run on 04 | 01-T11 | ANX-04 / ANX-05 |
| 01-empty·5, 01-template·3 | Identity bar | identity bar (opens picker) | [ĐỀ XUẤT] `ai_native.shell.open_source_picker` | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: none to open; pick → ref ACL · confirm: none | UXB-T005, T009 · 01-T12 | ANX-01 |
| 01-empty·8, 01-agent·4 | Nút choose data trên toolbar / choose data | `choose data` | [ĐỀ XUẤT] `ai_native.start.open_data_card` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none | 01-T13 | ANX-03 |
| 01-empty·9 | Card Choose data | Choose data card, Symbol / TF pickers | [ĐỀ XUẤT] `ai_native.start.bind_data` → `market_context.resolve` | READ_AUTHORIZED | `actions/context.ts` | `market_context.resolve`* → `researchDatasetCatalogGetV1` | ctx: dataset read policy · confirm: none; OHLCV viewport upstream = none (gap) | UXB-T003 · 01-A15, 01-T03, 01-T04, 01-T33 · VS-A A3 | ANX-03 |
| 01-empty·11 | Ba lối tạo draft · a) `Start from template · SMA regime` | `Use template` / `Start from template` | [ĐỀ XUẤT] `ai_native.start.create_draft_template` | APPLY_WORKSPACE | `actions/authoring.ts` | `drafts.create`* → none | ctx: workspace write permission · confirm: the click | UXB-T005 · 01-A07, 01-A14, 01-T05 | ANX-04 |
| 01-empty·11 | Ba lối tạo draft · b) `Blank file` | `Start blank` / `Blank file` | [ĐỀ XUẤT] `ai_native.start.create_draft_blank` | APPLY_WORKSPACE | `actions/authoring.ts` | `drafts.create`* → none | ctx: workspace write permission · confirm: the click | 01-A07, 01-T32 | ANX-04 |
| 01-empty·11 | Ba lối tạo draft · c) `Open existing alpha` | picker | `context.update` via picker | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: ref readable · confirm: none | 01-T12 | ANX-01 |
| 01-empty·13 | Card Research brief · a) `Use template` · c) `Start blank` | brief card entries | as 01-empty·11 a / b | APPLY_WORKSPACE | `actions/authoring.ts` | `drafts.create`* → none | as 01-empty·11 | 01-A07 | ANX-04 |
| 01-empty·13 | Card Research brief · b) `Edit brief` (Save brief not drawn) | Save brief | [ĐỀ XUẤT] `ai_native.start.save_brief` | PROPOSE_CHANGE | `actions/context.ts` | `brief.update`* → none | ctx: expected brief revision (CAS) · confirm: none; 409 → reload | 01-A08 | ANX-01 |
| 01-template·7 | Thanh công cụ vẽ | drawing rail (Rectangle, trend, fib …) | [ĐỀ XUẤT] `ai_native.chart.draw` | none: view state, sketch ≠ evidence | `chart/ChartAdapter.ts` | none → none | ctx: none · confirm: none | 01-T13 · UXB-T083 | ANX-03 |
| 01-template·8 | Thanh range | range bar `1D … All`, go to date, `%`, `log` | [ĐỀ XUẤT] `ai_native.chart.set_viewport` | none (view state) | `chart/ChartAdapter.ts` | none → none | ctx: none · confirm: none; data unchanged | UXB-T081 · 02-A23 | ANX-03 |
| 01-template·11 | Pin to session | `Pin to session` / `Unpin` | `context.update` | READ_AUTHORIZED (context revision) | `actions/context.ts` | `context.update` → none | ctx: brief ref + `expected_revision` · confirm: none; running task not retargeted | UXB-T010 · 01-A05, 01-A06, 01-T06 · HF-V11-30 | ANX-01 |
| 01-agent·9 | Test this claim | `Test this claim` | `experiments.prepare` ([ĐỀ XUẤT] `ai_native.claim.prepare_experiment`) | PREPARE_EXPERIMENT | `actions/experiments.ts` | `experiments.prepare` → none | ctx: a claim; no source needed to draft · confirm: none; zero runs | 01-T14 · HF-V11-31 | ANX-05 |
| 01-agent·10 | Analyze this | `Analyze this` | `analysis.execute` | ANALYZE_BOUNDED | `actions/analysis.ts` | `analysis.execute` + `market_context.resolve`* → none | ctx: data binding (candles) or code/env (formula) · confirm: none inside allowance, else `WAITING_APPROVAL` | UXB-T002, T003 · 01-A01, 01-A03, 01-T21 · VS-A A5, A6 · HF-V1-04 | ANX-03 |
| 01-recover·8 | Pin an alpha / Discuss generally · a) `Pin an alpha` | `Pin an alpha` | `context.update` via picker (after [ĐỀ XUẤT] `interactions.reply`) | READ_AUTHORIZED | `actions/interactions.ts + shell/SourcePicker.tsx` | `interactions.reply`* + `context.update` → `researchAlphaRegistryListV1` | ctx: ref readable · confirm: none; never 'pin X first' for general chat | UXB-T004 · 01-A04, 01-T20 · HF-V1-07, HF-V1-08 | ANX-01 · ANX-08 (interaction) |
| 01-recover·8 | Pin an alpha / Discuss generally · b) `Discuss generally` | `Discuss generally` | `conversation.send` without context | CHAT/READ_AUTHORIZED | `actions/interactions.ts + actions/conversation.ts` | `interactions.reply`* + `conversation.send` → none | ctx: none · confirm: none | UXB-T004 · 01-A04 · HF-V1-07 | ANX-01 · ANX-08 |
| 01-recover·9 | Chip provider unavailable · Retry turn (`Retry when you are ready`; not drawn as a button) | Retry turn | `conversation.send` new attempt of the same turn | CHAT/READ_AUTHORIZED | `actions/conversation.ts` | `conversation.send` → none | ctx: failed turn id; tool receipts reused · confirm: none; input kept | UXB-T056, T057 · 01-A10, 01-A11 · VS-F F4 · HF-V1-11, HF-V1-16 | ANX-01 · ANX-08 |

### 2.2 02 Write indicator (PACK:docs/screens/02_write_indicator.md §5, §11)

| view·n | label | spec action | action_id | effect | FE handler | BE op [ĐỀ XUẤT] → upstream | ctx / confirm | UXB · VS · HF | ANX |
|---|---|---|---|---|---|---|---|---|---|
| 02-proposal·15, 02-applied·12, 02-ask-region·11, 02-example·10, 02-agent·11, 02-recover·11, 02-study·11 | Ô nhập, Ask / Build, Send · a) `Send` | `Send` | `conversation.send` | CHAT/READ_AUTHORIZED | `actions/conversation.ts` | `conversation.send` → none | ctx: session (created on first send) + attached chips · confirm: none at E0 | UXB-T001, T029 · 02 §5 · HF-V1-05, HF-V1-06, HF-V11-10 | ANX-01 |
| 02-proposal·15, 02-applied·12, 02-ask-region·11, 02-example·10, 02-agent·11, 02-recover·11, 02-study·11 | Ô nhập, Ask / Build, Send · b) `Ask` / `Build` | Ask / Build mode | [ĐỀ XUẤT] `ai_native.shell.set_mode` | none: mode grants no ACL or budget (I07) | `shell/ModeToggle.tsx` | (field `mode` on conversation.send) → none | ctx: none · confirm: none; Build never applies or approves by itself | HF-V1-09 · PACK:docs/01_IA_AND_WIRING.md §10 | ANX-01 |
| 02-proposal·15, 02-applied·12, 02-ask-region·11, 02-example·10, 02-agent·11, 02-recover·11, 02-study·11 | Ô nhập, Ask / Build, Send · c) `Stop` | `Stop agent` | `tasks.control` (stop) | task control (§7.3) | `actions/taskControl.ts` | `tasks.control` → none | ctx: task id · confirm: none; never cancels a run | UXB-T060 · 04-A20 | ANX-01 |
| 02-proposal·14, 02-applied·11, 02-ask-region·10, 02-example·9, 02-agent·10, 02-recover·10, 02-study·10 | Chip ngữ cảnh | composer chips `@chart` `@source` `@indicator` `@selected-range` `@run` `@window` … | `context.update` (on Send) | READ_AUTHORIZED | `actions/context.ts` | `context.update` → none | ctx: resolvable refs; grey chip = not applicable with reason · confirm: none; running task not retargeted | UXB-T010 · 01-A06 · HF-V11-15 | ANX-01 |
| 02-proposal·6, 02-applied·5, 02-ask-region·3, 02-example·4, 02-agent·3, 02-recover·3, 02-study·4 | Cột Layers · a) layer toggles, BAR INSPECTOR pin | Layers | [ĐỀ XUẤT] `ai_native.chart.toggle_layer` | none (view state) | `chart/ChartAdapter.ts + stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none; no compute | 01-T11 | ANX-03 |
| 02-proposal·6, 02-applied·5, 02-ask-region·3, 02-example·4, 02-agent·3, 02-recover·3, 02-study·4 | Cột Layers · b) `Switch` (ALPHA group) | picker `Switch` | `context.update` via picker | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: source ref readable · confirm: none; late response for A never paints B | UXB-T009 · 01-T12 | ANX-01 |
| 02-proposal·5 | Route chip | route chip | `navigation.resolve` → 00 `capability` | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` → `researchEngineAtlasGetV1` | ctx: none · confirm: none | 00-T20, 01-T34 · 00-A06 | ANX-01 |
| 02-proposal·10, 02-applied·7, 02-ask-region·9, 02-example·6, 02-agent·4, 02-recover·4, 02-study·6 | Dock: Alpha Editor · a) tabs `Source` `Inputs` `Plots` `Console`; `Review changes` | dock tabs, Review changes (view) | [ĐỀ XUẤT] `ai_native.dock.select_tab` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none | 02-T05, 02-T10 | ANX-04 |
| 02-proposal·10, 02-applied·7, 02-ask-region·9, 02-example·6, 02-agent·4, 02-recover·4, 02-study·6 | Dock: Alpha Editor · b) `Check` (→ 03), `Run with QuantBT` (→ 04) | dock toolbar | `authoring.validate` · `experiments.approve` | PREVIEW_CANDIDATE · APPROVE/DISPATCH | `actions/authoring.ts · actions/experiments.ts` | `authoring.validate` + `experiments.approve` → none | disabled on 02 with title reason (chart-shell chrome exception) | 02-T11 | ANX-04 / ANX-05 |
| 02-proposal·11, 02-applied·8 | Update chart | `Update chart` | `preview.request` (current binding) | PREVIEW_CANDIDATE | `actions/preview.ts` | `preview.request` → none | ctx: accepted revision + binding · confirm: none; latest request wins; disabled `CHART_CURRENT` / `ASK_MODE`; never applies | UXB-T033 · 02-A20, 02-T33 | ANX-04 |
| 02-proposal·4, 02-applied·4, 02-example·3, 02-study·3 | Identity bar / Identity bar source UNBOUND | identity bar (opens picker) | [ĐỀ XUẤT] `ai_native.shell.open_source_picker` | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: none to open; pick → ref ACL · confirm: none | UXB-T005, T009 · 01-T12 | ANX-01 |
| 02-proposal·2, 02-applied·2 | CTA Apply change / CTA Apply change đã xám | `Apply change` (header) | `proposal.apply` | APPLY_WORKSPACE | `actions/authoring.ts` | `proposal.apply` → none | ctx: base revision + payload digest + binding digest; Build or explicit consent · confirm: the click; disabled `ALREADY_APPLIED` | UXB-T017, T018 · 02-A13, 02-A14, 02-T01, 02-T03 · VS-B B2 · HF-V1-09 | ANX-04 |
| 02-proposal·12 | Card Source change · card button `Reject` | `Reject` | `proposal.reject` | PROPOSE_CHANGE | `actions/authoring.ts` | `proposal.reject` → none | ctx: proposal revision · confirm: none; `dr_0001` kept | 02 §5 | ANX-04 |
| 02-proposal·13 | Review diff | `Review diff` | [ĐỀ XUẤT] `ai_native.write.review_diff` | none: view only, not a gate | `stores/ViewStateStore.ts` | none → none | ctx: proposal id · confirm: none | 02-T04 | ANX-04 |
| 02-applied·10 | Undo to dr_0001 | `Undo to dr_0001` | `draft.restore` | APPLY_WORKSPACE | `actions/authoring.ts` | `draft.restore` → none | ctx: prior ref + expected head · confirm: the click; 409 → USER_INPUT_REQUIRED | UXB-T019 · 02-A15, 02-T34 | ANX-04 |
| 02-ask-region·5 | Công cụ Rectangle | rail `Rectangle` (Ask this range) | `context.update` (range refs) | READ_AUTHORIZED | `chart/ChartAdapter.ts + actions/context.ts` | `context.update` → none | ctx: `[start, end)` UTC + snapshot · confirm: none | 02-T06, 02-T12 · VS-A A4 | ANX-03 |
| 02-ask-region·8 | Yes · switch to Build / No | `Yes · switch to Build` / `No` | [ĐỀ XUẤT] `ai_native.write.answer_mode_question` | CHAT/READ_AUTHORIZED (reply `CONTEXT_ONLY`) | `actions/interactions.ts + shell/ModeToggle.tsx` | `interactions.reply`* → none | ctx: interaction id + revision (CAS) · confirm: none; the reply is not an approval and creates no proposal by itself | 02-T06, 02-T07 · HF-V1-07, HF-V1-08, HF-V1-15, HF-V11-31 | ANX-01 · ANX-08 (interaction form) |
| 02-example·7 | Card Source change trong thread · in-card `Apply change` | `Apply change` (card) | `proposal.apply` (same mutation as header) | APPLY_WORKSPACE | `actions/authoring.ts` | `proposal.apply` → none | as 02-proposal·2 | UXB-T017 · 02-T31 | ANX-04 |
| 02-example·8 | Reject | `Reject` | `proposal.reject` | PROPOSE_CHANGE | `actions/authoring.ts` | `proposal.reject` → none | ctx: proposal revision · confirm: none | 02 §5 | ANX-04 |
| 02-agent·7 | Find counterexamples | `Find counterexamples` | `market.find_episodes` | ANALYZE_BOUNDED | `actions/analysis.ts` | `market.find_episodes` → none | ctx: predicate + scope + data binding · confirm: none inside allowance | UXB-T079 · 02-A22 · VS-A A9 · HF-V11-31 | ANX-03 |
| 02-agent·8 | Open code | `Open code` | [ĐỀ XUẤT] `ai_native.write.open_analysis_code` | READ_AUTHORIZED | `actions/analysis.ts + stores/ViewStateStore.ts` | `analysis.read`* → none | ctx: `analysis_id` · confirm: none; read-only | 02-T16 · VS-A A7 | ANX-03 |
| 02-recover·8 | Rerun · same binding | `Rerun · same binding` | `analysis.execute` (new attempt) | ANALYZE_BOUNDED | `actions/analysis.ts` | `analysis.execute` → none | ctx: prior `analysis_id`, same binding · confirm: none; old artifact kept | UXB-T087 · 02-A25, 02-T20 | ANX-03 |
| 02-recover·9 | Next page | `Next page` | [ĐỀ XUẤT] `ai_native.write.next_page` | READ_AUTHORIZED | `actions/analysis.ts` | `analysis.read`* → none | ctx: persisted cursor · confirm: none; disabled `NO_CURSOR` | 02-T20 · HF-V11-04 | ANX-03 |
| 02-study·7 | Panel vào lạnh · a) `Blank study` · b) `Start from template` | cold entry create | [ĐỀ XUẤT] `ai_native.write.create_draft` | APPLY_WORKSPACE | `actions/authoring.ts` | `drafts.create`* → none | ctx: actor + intent · confirm: the click | UXB-T005 · 02-A07, 02-T32 | ANX-04 |
| 02-study·7 | Panel vào lạnh · c) `Pick a source` | cold entry picker | `context.update` via picker | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: ref readable · confirm: none | 02-A07 | ANX-01 |
| 02-study·7 | Panel vào lạnh · d) `Import source` | `Open Alpha Import` | `navigation.resolve` (`alpha_import`) | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` → none | ctx: ACL · confirm: none; target `/research/quantbt/alpha-import` (SNAP:apps/portal/frontend/src/research/AlphaImportRoute.tsx:4) | 02 §5 | ANX-01 |
| 02-study·7 | Panel vào lạnh · e) `Continue analysis` | cold entry view | [ĐỀ XUẤT] `ai_native.write.continue_analysis` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none | VS-A A8 · 02-A26 | ANX-03 |
| 02-study·9 | Draft a source from this | `Draft a source from this` | [ĐỀ XUẤT] `ai_native.write.draft_source_from_analysis` → `conversation.send` (Build) | PROPOSE_CHANGE | `actions/conversation.ts` | `conversation.send` → none | ctx: `analysis_id` ref; Build mode · confirm: none; result is a proposal, never applied | 02-A26 | ANX-04 |

### 2.3 03 Refine candidate (PACK:docs/screens/03_refine_candidate.md §5, §11)

| view·n | label | spec action | action_id | effect | FE handler | BE op [ĐỀ XUẤT] → upstream | ctx / confirm | UXB · VS · HF | ANX |
|---|---|---|---|---|---|---|---|---|---|
| 03-clean·13, 03-problems·13, 03-agent·13, 03-recover·11, 03-registered·12 | Ô nhập · a) `Send` | `Send` | `conversation.send` | CHAT/READ_AUTHORIZED | `actions/conversation.ts` | `conversation.send` → none | ctx: session (created on first send) + attached chips · confirm: none at E0 | UXB-T001, T029 · 03 §5 · HF-V1-05, HF-V1-06, HF-V11-10 | ANX-01 |
| 03-clean·13, 03-problems·13, 03-agent·13, 03-recover·11, 03-registered·12 | Ô nhập · b) `Ask` / `Build` | Ask / Build mode | [ĐỀ XUẤT] `ai_native.shell.set_mode` | none: mode grants no ACL or budget (I07) | `shell/ModeToggle.tsx` | (field `mode` on conversation.send) → none | ctx: none · confirm: none; Build never applies or approves by itself | HF-V1-09 · PACK:docs/01_IA_AND_WIRING.md §10 | ANX-01 |
| 03-clean·13, 03-problems·13, 03-agent·13, 03-recover·11, 03-registered·12 | Ô nhập · c) `Stop` | `Stop agent` | `tasks.control` (stop) | task control (§7.3) | `actions/taskControl.ts` | `tasks.control` → none | ctx: task id · confirm: none; never cancels a run | UXB-T060 · 04-A20 | ANX-01 |
| 03-clean·12, 03-problems·12, 03-agent·12, 03-recover·10, 03-registered·11 | Chip ngữ cảnh | composer chips `@chart` `@source` `@indicator` `@selected-range` `@run` `@window` … | `context.update` (on Send) | READ_AUTHORIZED | `actions/context.ts` | `context.update` → none | ctx: resolvable refs; grey chip = not applicable with reason · confirm: none; running task not retargeted | UXB-T010 · 01-A06 · HF-V11-15 | ANX-01 |
| 03-clean·5, 03-agent·4, 03-recover·3, 03-registered·5 | Cột Layers · a) layer toggles, BAR INSPECTOR pin | Layers | [ĐỀ XUẤT] `ai_native.chart.toggle_layer` | none (view state) | `chart/ChartAdapter.ts + stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none; no compute | 01-T11 | ANX-03 |
| 03-clean·5, 03-agent·4, 03-recover·3, 03-registered·5 | Cột Layers · b) `Switch` (ALPHA group) | picker `Switch` | `context.update` via picker | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: source ref readable · confirm: none; late response for A never paints B | UXB-T009 · 01-T12 | ANX-01 |
| 03-clean·7, 03-agent·5, 03-recover·4, 03-registered·6 | Dock tab | dock tabs `Source` diff, `Inputs`, `Problems`, `Plots`, `Console` | [ĐỀ XUẤT] `ai_native.dock.select_tab` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none | 03 §5 | ANX-04 |
| 03-clean·9 | Nút Check trong dock | `Check` (dock) | `authoring.validate` (same mutation as header) | PREVIEW_CANDIDATE | `actions/authoring.ts` | `authoring.validate` → `researchAlphaImportParseV1`, `researchAlphaImportGatesV1` | as 03-clean·2 a | UXB-T016 | ANX-04 |
| 03-clean·8, 03-agent·6 | Chip gate · gate chip click | gate chip `1`…`7` | [ĐỀ XUẤT] `ai_native.refine.open_gate` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: gate receipt id · confirm: none | 03 §5 | ANX-04 |
| 03-clean·4, 03-problems·4, 03-registered·4 | Identity bar | identity bar (opens picker) | [ĐỀ XUẤT] `ai_native.shell.open_source_picker` | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: none to open; pick → ref ACL · confirm: none | UXB-T005, T009 · 01-T12 | ANX-01 |
| 03-clean·2, 03-agent·2 | CTA Check candidate · a) `Check candidate` | `Check candidate` | `authoring.validate` | PREVIEW_CANDIDATE | `actions/authoring.ts` | `authoring.validate` → `researchAlphaImportParseV1`, `researchAlphaImportGatesV1` | ctx: accepted revision bytes + runtime pack; parse quota · confirm: none | UXB-T016, T021, T025, T026 · 03-A09, 03-A12, 03-A16, 03-A17 · VS-B B5 · HF-V11-13 | ANX-04 |
| 03-clean·2 | CTA Check candidate · b) CTA next step `Review registration` | `Review registration` | [ĐỀ XUẤT] `ai_native.refine.open_registration` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: gates pass on these bytes · confirm: none | VS-B B6 | ANX-04 |
| 03-clean·2 | CTA Check candidate · c) card `Register DRAFT` / `Cancel` | `Register DRAFT` | `alpha.register_draft` (`POST /authoring/registrations`) | REGISTER_DRAFT | `actions/registration.ts` | `alpha.register_draft` → `researchAlphaImportRegisterV1` | ctx: gate receipt on exact bytes + registry permission; no evidence · confirm: explicit click in the card (registration scope) | UXB-T022, T023, T024 · 03-A13, 03-A14, 03-A15 · VS-B B6 | ANX-04 |
| 03-problems·2 | CTA Fix problems | `Fix problems` (disabled) | `authoring.validate` | PREVIEW_CANDIDATE | `actions/authoring.ts` | `authoring.validate` → `researchAlphaImportGatesV1` | disabled inline `gate <n> FAIL · apply the fix, then re-check` | 03 §5 | ANX-04 |
| 03-problems·6 | Tab Problems · 2 | tab `Problems · 2` | [ĐỀ XUẤT] `ai_native.dock.select_tab` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none | 03 §5 | ANX-04 |
| 03-problems·11 | Apply fix / Reject · a) `Apply fix` | `Apply` / `Apply fix` | `proposal.apply` | APPLY_WORKSPACE | `actions/authoring.ts` | `proposal.apply` → none | ctx: base revision + payload digest · confirm: the click; re-check required after | UXB-T017, T018 · 03-A10 | ANX-04 |
| 03-problems·11 | Apply fix / Reject · b) `Reject` | `Reject` | `proposal.reject` | PROPOSE_CHANGE | `actions/authoring.ts` | `proposal.reject` → none | ctx: proposal revision · confirm: none | 03 §5 | ANX-04 |
| 03-agent·9 | Test this claim | `Test this claim` (E2 parity) | `authoring.validate` E2 suite / `preview.request` ([ĐỀ XUẤT] `ai_native.claim.run_parity`) | PREVIEW_CANDIDATE | `actions/authoring.ts + actions/preview.ts` | `authoring.validate` + `preview.request` → none | ctx: baseline + candidate, same data / warmup / loader · confirm: none; not a QuantBT run | 03-A22 · VS-B B4 | ANX-04 |
| 03-agent·10 | Find counterexamples | `Find counterexamples` | `market.find_episodes` | ANALYZE_BOUNDED | `actions/analysis.ts` | `market.find_episodes` → none | ctx: predicate + data · confirm: none inside allowance | HF-V11-31 | ANX-03 |
| 03-recover·8 | Align and re-check | `Align and re-check` | `experiments.prepare` (matched plan) | PREPARE_EXPERIMENT | `actions/experiments.ts` | `experiments.prepare` → none | ctx: difference list + chosen alignment · confirm: approval on 04 | UXB-T036 · 03-A19 · HF-V11-08 | ANX-06 |
| 03-recover·9 | Ask a smaller question | `Ask a smaller question` | `conversation.send` | CHAT/READ_AUTHORIZED | `actions/conversation.ts` | `conversation.send` → none | ctx: none · confirm: none | 03 §5 | ANX-01 |
| 03-registered·2 | CTA Prepare experiment | `Prepare experiment` | `experiments.prepare` + `navigation.resolve` → 04 | PREPARE_EXPERIMENT | `actions/experiments.ts + actions/navigation.ts` | `experiments.prepare` + `navigation.resolve` → none | ctx: registered version + pins · confirm: approval on 04; no re-pin | UXB-T007 · 03-A04 · VS-B B7 | ANX-05 |
| 03-registered·10 | Branch to edit | `Branch to edit` | [ĐỀ XUẤT] `ai_native.refine.child_draft` → `POST /drafts` (parent = registered version) | APPLY_WORKSPACE | `actions/authoring.ts` | `drafts.create`* → none | ctx: parent exact revision · confirm: the click; registered bytes never edited | UXB-T020 · 03-A11 | ANX-04 |

### 2.4 04 Verify with QuantBT (PACK:docs/screens/04_verify_with_quantbt.md §5, §11)

| view·n | label | spec action | action_id | effect | FE handler | BE op [ĐỀ XUẤT] → upstream | ctx / confirm | UXB · VS · HF | ANX |
|---|---|---|---|---|---|---|---|---|---|
| 04-review·14, 04-intent·11, 04-running·11, 04-quota·11, 04-agent·12, 04-recover·12 | Ô nhập · a) `Send` | `Send` | `conversation.send` | CHAT/READ_AUTHORIZED | `actions/conversation.ts` | `conversation.send` → none | ctx: session (created on first send) + attached chips · confirm: none at E0 | UXB-T001, T029 · 04 §5 · HF-V1-05, HF-V1-06, HF-V11-10 | ANX-01 |
| 04-review·14, 04-intent·11, 04-running·11, 04-quota·11, 04-agent·12, 04-recover·12 | Ô nhập · b) `Ask` / `Build` | Ask / Build mode | [ĐỀ XUẤT] `ai_native.shell.set_mode` | none: mode grants no ACL or budget (I07) | `shell/ModeToggle.tsx` | (field `mode` on conversation.send) → none | ctx: none · confirm: none; Build never applies or approves by itself | HF-V1-09 · PACK:docs/01_IA_AND_WIRING.md §10 | ANX-01 |
| 04-review·14, 04-intent·11, 04-running·11, 04-quota·11, 04-agent·12, 04-recover·12 | Ô nhập · c) `Stop` | `Stop agent` | `tasks.control` (stop) | task control (§7.3) | `actions/taskControl.ts` | `tasks.control` → none | ctx: task id · confirm: none; never cancels a run | UXB-T060 · 04-A20 | ANX-01 |
| 04-review·13, 04-intent·10, 04-running·10, 04-quota·10, 04-agent·11, 04-recover·11 | Chip ngữ cảnh | composer chips `@chart` `@source` `@indicator` `@selected-range` `@run` `@window` … | `context.update` (on Send) | READ_AUTHORIZED | `actions/context.ts` | `context.update` → none | ctx: resolvable refs; grey chip = not applicable with reason · confirm: none; running task not retargeted | UXB-T010 · 01-A06 · HF-V11-15 | ANX-01 |
| 04-review·7, 04-intent·6, 04-running·6, 04-quota·6, 04-agent·6, 04-recover·6 | Cột Layers · a) layer toggles, BAR INSPECTOR pin | Layers | [ĐỀ XUẤT] `ai_native.chart.toggle_layer` | none (view state) | `chart/ChartAdapter.ts + stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none; no compute | 01-T11 | ANX-03 |
| 04-review·7, 04-intent·6, 04-running·6, 04-quota·6, 04-agent·6, 04-recover·6 | Cột Layers · b) `Switch` (ALPHA group) | picker `Switch` | `context.update` via picker | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: source ref readable · confirm: none; late response for A never paints B | UXB-T009 · 01-T12 | ANX-01 |
| 04-review·4 | Identity bar | identity bar (opens picker) | [ĐỀ XUẤT] `ai_native.shell.open_source_picker` | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: none to open; pick → ref ACL · confirm: none | UXB-T005, T009 · 01-T12 | ANX-01 |
| 04-review·5, 04-intent·4, 04-running·3, 04-quota·3, 04-agent·4, 04-recover·4 | Stage strip · inline step `register DRAFT` | `register DRAFT` (stage 3) | `alpha.register_draft` | REGISTER_DRAFT | `actions/registration.ts` | `alpha.register_draft` → `researchAlphaImportRegisterV1` | ctx: Import gates + permission, no evidence · confirm: consent; gates not passed → 03 | 04-A01 · UXB-T023 | ANX-05 |
| 04-review·8, 04-intent·7, 04-running·7, 04-quota·7, 04-agent·7, 04-recover·7 | Dock: QuantBT Results · a) tabs `QuantBT Results` `Source` `Plots` `Console` | dock tabs | [ĐỀ XUẤT] `ai_native.dock.select_tab` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none | 04 §5 | ANX-05 |
| 04-review·8, 04-intent·7, 04-running·7, 04-quota·7, 04-agent·7, 04-recover·7 | Dock: QuantBT Results · b) drawer `open ›` (Run Progress) | drawer `open ›` | `navigation.open_progress` | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.open_progress` → `researchProgressGetV1` | ctx: receipt exists · confirm: none; target `/research/quantbt/runs/:runId/progress` | 04 §5 | ANX-05 |
| 04-review·8, 04-intent·7, 04-running·7, 04-quota·7, 04-agent·7, 04-recover·7 | Dock: QuantBT Results · c) `cancel run` row | `cancel run` | `research.cancel_run` (not called; `NOT_AVAILABLE`) | none: Research authority, §7.3 | `actions/taskControl.ts` | `research.cancel_run` → `researchProgressCancelV1` | disabled `NOT_AVAILABLE · Run Progress only`; upstream exists but ADMIN-only (§5 D-09) | UXB-T060 · I09 | ANX-05 |
| 04-review·9 | Run with QuantBT trong dock | dock `Run with QuantBT` | `experiments.approve` (same mutation as `Approve & run`) | APPROVE/DISPATCH | `actions/experiments.ts` | `experiments.approve` → `researchPreflightCreateV1`, `researchRunCreateV1` | as 04-review·2 | UXB-T041 | ANX-05 |
| 04-review·2, 04-intent·2 | CTA Approve & run / CTA đã xám | `Approve & run` | `experiments.approve` | APPROVE/DISPATCH | `actions/experiments.ts` | `experiments.approve` → `researchPreflightCreateV1`, `researchRunCreateV1` | ctx: complete manifest, `READY_TO_APPROVE`, aggregate limits · confirm: user, once per finite plan; receipt `202 · dispatch intent · not a run`; JIT preflight + run create done later by the dispatcher; disabled `APPROVAL_VALID` | UXB-T040, T041, T042 · 04-A02, 04-A14 · VS-B B8 · HF-V1-09, HF-V1-11 | ANX-05 |
| 04-review·11, 04-intent·9 | Review setup | `Review setup` | `navigation.resolve` (`new_run`) | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` → none | ctx: plan refs + `return_context_ref` · confirm: none; target `/research/quantbt/runs/new` (SNAP:apps/portal/frontend/src/research/NewRunRoute.tsx) | UXB-T011 · 04 §5 | ANX-05 |
| 04-review·12 | Ask follow-up | `Ask follow-up` | `conversation.send` | CHAT/READ_AUTHORIZED | `actions/conversation.ts` | `conversation.send` → none | ctx: plan ref · confirm: none | 04 §5 | ANX-01 |
| 04-running·9 | Stop agent | `Stop agent` | `tasks.control` (stop) | task control (§7.3) | `actions/taskControl.ts` | `tasks.control` → none | ctx: task id · confirm: none; admitted run keeps running | UXB-T060 · 04-A20 | ANX-05 |
| 04-quota·4 | Chip preflight 503 · retry once after `retry_after_seconds` (no button drawn) | one retry, plan kept | [ĐỀ XUẤT] `ai_native.verify.retry_dispatch` | APPROVE/DISPATCH (same valid permit; no new approval) | `actions/experiments.ts` | `experiments.retry_dispatch`* → `researchPreflightCreateV1`, `researchRunCreateV1` | ctx: permit `VALID`, `retry_after` elapsed · confirm: none (permit already given); no loop | UXB-T088, T089 · 04-A22 · 04 §9 | ANX-05 |
| 04-quota·9 | Read past evidence | `Read past evidence` | `navigation.resolve` | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` → `researchRunLibraryListV1` | ctx: read ACL · confirm: none; uses no quota | 04 §5 | ANX-05 |
| 04-agent·2 | CTA Batch approved | `Batch approved` (disabled) | `experiments.approve` | APPROVE/DISPATCH | `actions/experiments.ts` | `experiments.approve` → none | disabled inline `approved 14:26Z · VALID until 14:55Z`; children never re-asked one by one (V11 §6.3) | UXB-T032, T041 · 04-A10 | ANX-06 |
| 04-agent·9 | Cheapest check only | `Cheapest check only` | `experiments.prepare` (Steer) | PREPARE_EXPERIMENT | `actions/experiments.ts` | `experiments.prepare` → none | ctx: unexecuted nodes · confirm: new approval only if compute scope changes | UXB-T034 · 04-A11 | ANX-06 |
| 04-recover·2 | CTA Review remaining work · a) `Review remaining work` (header + card) | `Review remaining work` | `experiments.review_remaining` (C05) / §7.2 `experiments.prepare_remaining` (VD-V50-04-2) | PREPARE_EXPERIMENT | `actions/experiments.ts` | `experiments.review_remaining` → none | ctx: nodes without intent or confirmed not accepted · confirm: `NEW_APPROVAL_BEFORE_DISPATCH`; unknown / admitted keys unchanged | UXB-T046, T049 · 04-A16, 04-A17 · VS-C C9 · HF-V1-13 | ANX-06 |
| 04-recover·2 | CTA Review remaining work · b) `Run the rest` (steps line) | `Run the rest` | `experiments.dispatch_remaining` (C05) | APPROVE/DISPATCH | `actions/experiments.ts` | `experiments.dispatch_remaining` → `researchPreflightCreateV1`, `researchRunCreateV1` | ctx: valid permit on the remaining revision · confirm: the new approval; disabled `APPROVAL_EXPIRED` | UXB-T049 · VS-C C6 · HF-V1-13 | ANX-06 |
| 04-recover·5 | Chip run admitted · system reconcile after timeout (no button) | automatic reconcile | `commands.reconcile` | READ_AUTHORIZED | `actions/experiments.ts` | `commands.reconcile` → `researchRunCreateV1`, `researchProgressGetV1`, `researchRunLibraryListV1` | ctx: `command_ref` · confirm: none; never a new intent; `404` is not proof | UXB-T044, T045 · 04-A03, 04-A15 · VS-C C5 · HF-V1-11 | ANX-05 |
| 04-recover·8 | Card plan rev 1 INCOMPLETE · card `Approve batch` (disabled) | `Approve batch` | `experiments.approve` | APPROVE/DISPATCH | `actions/experiments.ts` | `experiments.approve` → none | disabled `PLAN_INCOMPLETE · resolve runtime, snapshot, cutoff` | UXB-T031 · 04-A10 · VS-C C1 | ANX-06 |
| 04-recover·9 | Card plan rev 2 READY_TO_APPROVE · card `Approve batch` | `Approve batch` | `experiments.approve` | APPROVE/DISPATCH | `actions/experiments.ts` | `experiments.approve` → `researchPreflightCreateV1`, `researchRunCreateV1` | ctx: rev 2 `READY_TO_APPROVE` · confirm: one approval per batch | UXB-T039, T041 · 04-A13 · VS-C C2 | ANX-06 |
| 04-recover·10 | Cheapest check first | `Cheapest check first` | `experiments.prepare` (Steer order) | PREPARE_EXPERIMENT | `actions/experiments.ts` | `experiments.prepare` → none | ctx: unexecuted nodes · confirm: new approval if compute scope changes | VS-C C2 | ANX-06 |

### 2.5 05 Read results (PACK:docs/screens/05_read_results.md §5, §11)

| view·n | label | spec action | action_id | effect | FE handler | BE op [ĐỀ XUẤT] → upstream | ctx / confirm | UXB · VS · HF | ANX |
|---|---|---|---|---|---|---|---|---|---|
| 05-historical·14, 05-available·10, 05-current-source·11, 05-agent·12, 05-recover·11 | Ô nhập · a) `Send` | `Send` | `conversation.send` | CHAT/READ_AUTHORIZED | `actions/conversation.ts` | `conversation.send` → none | ctx: session (created on first send) + attached chips · confirm: none at E0 | UXB-T001, T029 · 05 §5 · HF-V1-05, HF-V1-06, HF-V11-10 | ANX-01 |
| 05-historical·14, 05-available·10, 05-current-source·11, 05-agent·12, 05-recover·11 | Ô nhập · b) `Ask` / `Build` | Ask / Build mode | [ĐỀ XUẤT] `ai_native.shell.set_mode` | none: mode grants no ACL or budget (I07) | `shell/ModeToggle.tsx` | (field `mode` on conversation.send) → none | ctx: none · confirm: none; Build never applies or approves by itself | HF-V1-09 · PACK:docs/01_IA_AND_WIRING.md §10 | ANX-01 |
| 05-historical·14, 05-available·10, 05-current-source·11, 05-agent·12, 05-recover·11 | Ô nhập · c) `Stop` | `Stop agent` | `tasks.control` (stop) | task control (§7.3) | `actions/taskControl.ts` | `tasks.control` → none | ctx: task id · confirm: none; never cancels a run | UXB-T060 · 04-A20 | ANX-01 |
| 05-historical·13, 05-available·9, 05-current-source·10, 05-agent·11, 05-recover·10 | Chip ngữ cảnh | composer chips `@chart` `@source` `@indicator` `@selected-range` `@run` `@window` … | `context.update` (on Send) | READ_AUTHORIZED | `actions/context.ts` | `context.update` → none | ctx: resolvable refs; grey chip = not applicable with reason · confirm: none; running task not retargeted | UXB-T010 · 01-A06 · HF-V11-15 | ANX-01 |
| 05-historical·5, 05-available·4, 05-current-source·4, 05-agent·4, 05-recover·4 | Cột Layers · a) layer toggles, BAR INSPECTOR pin | Layers | [ĐỀ XUẤT] `ai_native.chart.toggle_layer` | none (view state) | `chart/ChartAdapter.ts + stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none; no compute | 01-T11 | ANX-03 |
| 05-historical·5, 05-available·4, 05-current-source·4, 05-agent·4, 05-recover·4 | Cột Layers · b) `Switch` (ALPHA group) | picker `Switch` | `context.update` via picker | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: source ref readable · confirm: none; late response for A never paints B | UXB-T009 · 01-T12 | ANX-01 |
| 05-historical·4 | Identity bar | identity bar (opens picker) | [ĐỀ XUẤT] `ai_native.shell.open_source_picker` | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: none to open; pick → ref ACL · confirm: none | UXB-T005, T009 · 01-T12 | ANX-01 |
| 05-historical·2, 05-available·2, 05-current-source·2, 05-agent·2, 05-recover·2 | CTA Open in Evidence Hub | `Open in Evidence Hub` (header, card, drawer `open ›`) | `navigation.resolve` (`evidence_hub`) | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` → `researchEvidenceHubGetV1` | ctx: run + lane + revision authorized · confirm: none; target `/research/quantbt/runs/:runId/evidence` (SNAP:apps/portal/frontend/src/research/EvidenceFlowRoute.tsx:6) | UXB-T011, T062 · 05-A07 · VS-B B10, VS-E E9 · HF-V1-21 | ANX-02 |
| 05-historical·7, 05-available·5, 05-current-source·6, 05-agent·5, 05-recover·5 | Dock: QuantBT Results · a) tabs + metric cells | dock `QuantBT Results` | [ĐỀ XUẤT] `ai_native.dock.select_tab` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none | 05 §5 | ANX-02 |
| 05-historical·7, 05-available·5, 05-current-source·6, 05-agent·5, 05-recover·5 | Dock: QuantBT Results · b) toolbar `Check` `Update chart` `Review changes` `Run with QuantBT` (disabled) | dock toolbar | none on this screen | none | `stores/ViewStateStore.ts` | none → none | disabled `sealed evidence · nothing to check`, `runs go through 04 Verify` | VS-E E11 | ANX-02 |
| 05-historical·7, 05-available·5, 05-current-source·6, 05-agent·5, 05-recover·5 | Dock: QuantBT Results · c) `cancel run` | `cancel run` | `research.cancel_run` (not called) | none: Research authority | `actions/taskControl.ts` | `research.cancel_run` → `researchProgressCancelV1` | disabled `cancel run · NOT_AVAILABLE · Run Progress only` | I09 | ANX-05 |
| 05-historical·8, 05-available·6, 05-current-source·7 | Chọn lane | lane select `historical` / `current-source` | `context.update` (view context) | none (view state) | `actions/context.ts` | `context.update` → `researchEvidenceHubGetV1`, `researchCurrentSourceEvidenceGetV1` | ctx: lane readable · confirm: none; no fallback between lanes | UXB-T062, T063 · 05-A12 · VS-D D2 | ANX-02 |
| 05-historical·10 | Open in Compare | `Open in Compare` | `navigation.resolve` (compare) | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` → `researchCompareGetV1` | ctx: two comparable run refs · confirm: none; disabled `one run bound · Compare needs two` | HF-V11-08 | ANX-02 |
| 05-historical·12 | Open replay | `Open replay` | `navigation.resolve` (`execute_replay`) | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` → `researchReplayDetailGetV1` | ctx: run with published modelled events · confirm: none | HF-V11-03, HF-V1-21 | ANX-02 |
| 05-available·8, 05-agent·8 | Save lesson | `Save lesson` (guide: Save observation) | [ĐỀ XUẤT] `ai_native.read.save_observation` → `POST /observations` | PROPOSE_CHANGE | `actions/evidence.ts` | `observations.create`* → none | ctx: typed value / absence + refs + scope · confirm: none; unsourced number blocked; never a prerequisite for 06 (V11 §6.3) | UXB-T069 · 05-A02, 05-A03 · VS-D D4 · HF-V1-21 | ANX-07 |
| 05-current-source·9 | Read historical lane | `Read historical lane` | `context.update` (lane `historical`) | none (view state) | `actions/context.ts` | `context.update` → `researchEvidenceHubGetV1` | ctx: lane readable · confirm: none; findings not carried across lanes | UXB-T062 · 05-A12 | ANX-02 |
| 05-agent·9 | Send to full verification | `Send to full verification` (disabled) | `navigation.resolve` (New Run pre-bound) | READ_AUTHORIZED | `actions/navigation.ts` | `navigation.resolve` → none | ctx: evidence published · confirm: protocol reviewed by the user on New Run; disabled `evidence pending · the run has not published results` | 05 §5 | ANX-05 |
| 05-recover·9 | Retry review | `Retry review` | `reviews.request` (`POST /reviews`) | ANALYZE_BOUNDED (model attempt, zero runs) | `actions/evidence.ts` | `reviews.request` → `researchEvidenceHubGetV1` | ctx: authorized evidence refs + exposure scope · confirm: none; zero QuantBT runs | UXB-T058 · 05-A05, 05-A10, 05-A20 · VS-F F3 · HF-V1-12 | ANX-07 · ANX-08 (provider) |

### 2.6 06 Next version (PACK:docs/screens/06_next_version.md §5, §11)

| view·n | label | spec action | action_id | effect | FE handler | BE op [ĐỀ XUẤT] → upstream | ctx / confirm | UXB · VS · HF | ANX |
|---|---|---|---|---|---|---|---|---|---|
| 06-lineage·12, 06-diff·11, 06-agent·12, 06-recover·11, 06-registered·12, 06-source·12 | Ô nhập · a) `Send` | `Send` | `conversation.send` | CHAT/READ_AUTHORIZED | `actions/conversation.ts` | `conversation.send` → none | ctx: session (created on first send) + attached chips · confirm: none at E0 | UXB-T001, T029 · 06 §5 · HF-V1-05, HF-V1-06, HF-V11-10 | ANX-01 |
| 06-lineage·12, 06-diff·11, 06-agent·12, 06-recover·11, 06-registered·12, 06-source·12 | Ô nhập · b) `Ask` / `Build` | Ask / Build mode | [ĐỀ XUẤT] `ai_native.shell.set_mode` | none: mode grants no ACL or budget (I07) | `shell/ModeToggle.tsx` | (field `mode` on conversation.send) → none | ctx: none · confirm: none; Build never applies or approves by itself | HF-V1-09 · PACK:docs/01_IA_AND_WIRING.md §10 | ANX-01 |
| 06-lineage·12, 06-diff·11, 06-agent·12, 06-recover·11, 06-registered·12, 06-source·12 | Ô nhập · c) `Stop` | `Stop agent` | `tasks.control` (stop) | task control (§7.3) | `actions/taskControl.ts` | `tasks.control` → none | ctx: task id · confirm: none; never cancels a run | UXB-T060 · 04-A20 | ANX-01 |
| 06-lineage·11, 06-diff·10, 06-agent·11, 06-recover·10, 06-registered·11, 06-source·11 | Chip ngữ cảnh | composer chips `@chart` `@source` `@indicator` `@selected-range` `@run` `@window` … | `context.update` (on Send) | READ_AUTHORIZED | `actions/context.ts` | `context.update` → none | ctx: resolvable refs; grey chip = not applicable with reason · confirm: none; running task not retargeted | UXB-T010 · 01-A06 · HF-V11-15 | ANX-01 |
| 06-lineage·5, 06-diff·5, 06-agent·5, 06-recover·5, 06-registered·5, 06-source·5 | Cột Layers · a) layer toggles, BAR INSPECTOR pin | Layers | [ĐỀ XUẤT] `ai_native.chart.toggle_layer` | none (view state) | `chart/ChartAdapter.ts + stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none; no compute | 01-T11 | ANX-03 |
| 06-lineage·5, 06-diff·5, 06-agent·5, 06-recover·5, 06-registered·5, 06-source·5 | Cột Layers · b) `Switch` (ALPHA group) | picker `Switch` | `context.update` via picker | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: source ref readable · confirm: none; late response for A never paints B | UXB-T009 · 01-T12 | ANX-01 |
| 06-lineage·4, 06-diff·4, 06-agent·4, 06-recover·4, 06-source·4, 06-registered·4 | Identity bar | identity bar (opens picker) | [ĐỀ XUẤT] `ai_native.shell.open_source_picker` | READ_AUTHORIZED | `shell/SourcePicker.tsx` | `context.update` → `researchAlphaRegistryListV1` | ctx: none to open; pick → ref ACL · confirm: none | UXB-T005, T009 · 01-T12 | ANX-01 |
| 06-lineage·2, 06-diff·2, 06-agent·2, 06-recover·2, 06-source·2 | CTA Register 1.2.0 · a) open confirmation dialog | `Register 1.2.0` | [ĐỀ XUẤT] `ai_native.next.open_register_dialog` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: child revision + digest · confirm: none to open | 06 §5 | ANX-07 |
| 06-lineage·2, 06-diff·2, 06-agent·2, 06-recover·2, 06-source·2 | CTA Register 1.2.0 · b) dialog `Register DRAFT` | `Register DRAFT` | `alpha.register_draft` (`POST /authoring/registrations`) | REGISTER_DRAFT | `actions/registration.ts` | `alpha.register_draft` → `researchAlphaImportParseV1`, `researchAlphaImportGatesV1`, `researchAlphaImportRegisterV1` | ctx: exact child revision + digest, Import prerequisites, registry permission; not evidence · confirm: `Register DRAFT` in the dialog is the consent | UXB-T022, T023, T024 · 06-A02, 06-A07 · VS-D D11 · HF-V1-24 | ANX-07 |
| 06-lineage·7, 06-agent·6, 06-recover·6, 06-registered·6, 06-source·6 | Dock: Lineage / Diff | dock tabs `Lineage` / `Diff` | [ĐỀ XUẤT] `ai_native.dock.select_tab` | READ_AUTHORIZED | `stores/ViewStateStore.ts` | `lineage.read`* → `researchAttemptLineageGetV1`, `researchAlphaRegistryListV1` | ctx: alpha id · confirm: none | UXB-T072 · 06-A10 | ANX-07 |
| 06-lineage·10, 06-diff·9 | Diff open / Open diff | `Open diff` / `Diff open` | [ĐỀ XUẤT] `ai_native.next.open_diff` | none: view only, not a gate | `stores/ViewStateStore.ts` | none → none | ctx: two source revisions · confirm: none | 06 §5 | ANX-07 |
| 06-diff·7 | Tab Diff | tab `Diff` | [ĐỀ XUẤT] `ai_native.dock.select_tab` | none (view state) | `stores/ViewStateStore.ts` | none → none | ctx: none · confirm: none | 06 §5 | ANX-07 |
| 06-agent·9 | Accept decision / Reject · a) `Accept decision` | `Accept decision` | `decisions.accept` | ACCEPT_DECISION | `actions/decisions.ts` | `decisions.accept` → none | ctx: expected profile revision · confirm: the click; CAS conflict → USER_INPUT_REQUIRED; claims unchanged | UXB-T069, T071 · 06-A03, 06-A09 · VS-D D7 | ANX-07 |
| 06-agent·9 | Accept decision / Reject · b) `Reject` | `Reject` (decision proposal) | [ĐỀ XUẤT] `ai_native.next.reject_decision` | PROPOSE_CHANGE | `actions/decisions.ts` | `decisions.reject`* → none | ctx: decision proposal revision · confirm: none | 06 §5 | ANX-07 |
| 06-agent·10, 06-recover·9 | Export capsule | `Export capsule` | `capsules.prepare_export` | EXPORT/NEW_PROVIDER | `actions/capsules.ts` | `capsules.prepare_export` → none | ctx: selected refs; ACL, egress, redaction · confirm: separate when policy requires; never automatic | UXB-T095 · 06-A12 · HF-V1-14, HF-V1-19 | ANX-07 |
| 06-recover·8 | Accept decision | `Accept decision` (`dc_0003`, supersedes `dc_0002` on accept) | `decisions.accept` | ACCEPT_DECISION | `actions/decisions.ts` | `decisions.accept` → none | ctx: expected profile revision 10 · confirm: the click; restore from receipts, nothing re-sent | UXB-T071 · VS-D D8 · VS-F F2 | ANX-07 |
| 06-registered·2 | CTA Prepare next experiment | `Prepare next experiment` | `experiments.prepare` via `navigation.resolve` → 04 | PREPARE_EXPERIMENT | `actions/experiments.ts + actions/navigation.ts` | `experiments.prepare` + `navigation.resolve` → none | ctx: child version refs · confirm: approval on 04; no parent run or evidence carried | UXB-T007 · 06-A05 · VS-D D12 · HF-V1-24 | ANX-07 |
| 06-registered·8 | Card Source change · card `Register 1.2.0` (disabled) | `Register 1.2.0` (card) | `alpha.register_draft` | REGISTER_DRAFT | `actions/registration.ts` | `alpha.register_draft` → none | disabled `registered · av_sma_regime_example_1_2_0` | 06-A07 | ANX-07 |
| 06-registered·10 | Create next draft | `Create next draft` | [ĐỀ XUẤT] `ai_native.next.create_next_draft` → `POST /drafts` (parent = registered version) | APPLY_WORKSPACE | `actions/authoring.ts` | `drafts.create`* → none | ctx: parent exact revision · confirm: the click | UXB-T006, T020 · 06-A01, 06-A06 · HF-V1-24 | ANX-07 |
| 06-source·10 | Deprioritize with a reason / Stop research here | `Deprioritize with a reason` / `Stop research here` | [ĐỀ XUẤT] `ai_native.next.record_decision` → `POST /decisions` kind `DEPRIORITIZE` / `PAUSE` | ACCEPT_DECISION | `actions/decisions.ts` | `decisions.record`* → none | ctx: reason required · confirm: the click; `DEPRIORITIZE` ≠ rejected | UXB-T070 · 06-A08 · VS-D D7 | ANX-07 |

## 3. State carriers per screen

Trục lấy theo V11 §7.1: conversation turn, task, proposal, plan, approval, dispatch command, canonical run, evidence publication, review generation; tên trục của PACK:docs/01_IA_AND_WIRING.md §17.1 được dùng khi khớp. Trục riêng của màn như gate, registration, comparability, preview binding, capability được ghi `screen-specific` và không gộp vào chín trục. Enum là chuỗi đúng như hi-fi vẽ. Enum native của Research giữ nguyên, không map lại, theo 01_IA §17.1. Mọi read model nguồn là projection, không phải authority thứ hai, theo 01_IA §17.2.

### 3.0 00 Loop Map

| view·n | label | state axis | enum values seen in the hi-fi | source read model (proposed) |
|---|---|---|---|---|
| 00-landing·6 | Bảng Resume | task · approval · plan/node counts · review (one row per session) | `focus`, session + branch, loop chips, `as_of`, next valid step | [ĐỀ XUẤT] `sessions.landing` (PACK:docs/screens/00_loop_map.md §7: no §11.2 family lists sessions) |
| 00-landing·7 | Chip trạng thái loop | per-loop: task `WAITING_APPROVAL` · approval `EXPIRED` · review `WAITING_EVIDENCE` | `WAITING_APPROVAL`, `EXPIRED`, `WAITING_EVIDENCE` | [ĐỀ XUẤT] `sessions.landing` row axes; never one shared enum |
| 00-empty·4 | Thông điệp empty | landing list coverage (empty ≠ failure) | `empty · not a failure` | [ĐỀ XUẤT] `sessions.landing` `coverage` |
| 00-capability·2 | Card Engine has | capability layer 1 engine supports (V11 §6.3) | `admitted` per route | `researchEngineAtlasGetV1` |
| 00-capability·3 | Card Alpha declares | capability layer 2 alpha declares | `proposed`, `not in v1` | `research.alpha-source.v1` contract (SNAP:packages/contracts/README.md:184) [SUY RA: no openapi operation] |
| 00-capability·4 | Card Portal admits | capability layer 3 Portal admits | `Delta built-in only`, `PROFILE_NOT_OPENED` | `researchEngineAtlasGetV1` admission [SUY RA]; `PROFILE_NOT_OPENED` has 0 hits in SNAP |
| 00-capability·5 | Card Data read | data read for E1 (separate from imported execution) | `readable`, `E1 read` | `researchDatasetCatalogGetV1` (PACK cites `catalog-v2`, absent in SNAP) |

### 3.1 01 Start research

| view·n | label | state axis | enum values seen in the hi-fi | source read model (proposed) |
|---|---|---|---|---|
| 01-empty·6, 01-template·4 | Route chip | capability layer 3 Portal admits (route only) | `signal_notional · 1h · admitted` | `researchEngineAtlasGetV1` [SUY RA] |
| 01-empty·5, 01-template·3 | Identity bar | identity (I05): draft revision ≠ registered version ≠ run; draft validation | `new alpha · no draft · no version`; `sma-regime-example · dr_0001 · 1.0.0`, `example pins · not tuned` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` `selected` |
| 01-empty·2 | Chip trạng thái việc | task (header chip = last Activity row) | `waiting for input` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` task |
| 01-empty·3, 01-template·1, 01-agent·1, 01-recover·1 | Chip việc đang chọn | selected scope · draft validation | `selected · nothing · chat ready`; `dr_0001 · workspace draft · NOT_CHECKED`; `nothing pinned · chat at E0` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` `selected` |
| 01-empty·9 | Card Choose data | data binding (screen-specific; E1 read ≠ imported execution) | `BTCUSDT receipted`, `built-in only`, `E1 read` | `market_context.resolve` receipt + `researchDatasetCatalogGetV1` |
| 01-template·6 | Nhãn trên chart | preview provenance (I04) | `FIXTURE BARS · synthetic`, `Preview — not a QuantBT result` | `preview.request` receipt; fixture label kept only while data is fixture (V11 §6.5) |
| 01-empty·13, 01-template·10 | Card Research brief / Card Research brief đã có nội dung | proposal (brief) | empty, `SMA regime on BTCUSDT 1h · PROPOSED`, `ACCEPTED · pinned` | context revision (`sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore`) |
| 01-agent·7 | Chip @chart trong tin của người dùng | conversation turn (attached refs) | `@chart` attached at send | turn receipt `context refs` |
| 01-agent·8, 01-recover·7 | Card Hypothesis test | proposal (hypothesis card) | `Gate reacts late · PROPOSED`, `Sideways over-trading · PROPOSED` | turn artifact (`hypothesis`) [ĐỀ XUẤT] `hypotheses.read` |
| 01-agent·11 | Chip design candidate | proposal (design suggestion; no numbers) | `design candidate` | turn artifact |
| 01-recover·6 | Chip profile not opened | context (profile not opened) | `profile not opened` | capability read + context refs |
| 01-recover·9 | Chip provider unavailable | conversation turn (provider attempt) | `provider unavailable` | turn attempt status from bridge (P) |
| 01-empty·10, 01-template·9, 01-agent·5, 01-recover·4 | Dock: Alpha Editor | draft validation (dock status line) | toolbar disabled with reason, `no source` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` `available_actions[]` |

### 3.2 02 Write indicator

| view·n | label | state axis | enum values seen in the hi-fi | source read model (proposed) |
|---|---|---|---|---|
| 02-proposal·5 | Route chip | capability layer 3 Portal admits (route only) | `signal_notional · 1h · admitted` | `researchEngineAtlasGetV1` [SUY RA] |
| 02-proposal·4, 02-applied·4, 02-example·3, 02-study·3 | Identity bar / Identity bar source UNBOUND | identity (I05): draft revision ≠ registered version ≠ run; draft validation | `dr_0001 · 1.0.0 · workspace draft` + `pp_0001`; `dr_0002 · 1.1.0`; `source UNBOUND` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` `selected` |
| 02-proposal·1, 02-applied·1, 02-ask-region·1, 02-example·1, 02-agent·1, 02-recover·1, 02-study·1 | Chip trạng thái | task (header chip = last Activity row); see §5 D-04 | `awaiting approval`, `preview ready`, `waiting for input`, `review ready` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` task + proposal |
| 02-proposal·7 | Nhãn chart | preview provenance (I04) | `FIXTURE BARS · synthetic`, `Preview — not a QuantBT result` | `preview.request` receipt |
| 02-proposal·8, 02-applied·6, 02-example·5 | Chip preview | preview binding (screen-specific, 01_IA §17.4) | `pv_0001 · proposal digest`, `pv_0002 · dr_0002 · current`, `response dropped`, `stale` | `preview.request` receipt (`request_context_revision`) |
| 02-proposal·9 | Legend candidate ở pane 2 | preview series role | `candidate` dotted vs `baseline` | preview receipt series refs |
| 02-proposal·12, 02-applied·9, 02-example·7 | Card Source change / Card Source change trong thread | proposal | `PROPOSED`, `APPLIED`, `REJECTED`, `restored` | proposal record + apply receipt [ĐỀ XUẤT] `proposals.read` |
| 02-ask-region·4, 02-study·5 | BAR INSPECTOR bars only / BAR INSPECTOR pinned | preview binding (inspector) | `pinned · preview`, `bars only` | ChartAdapter selection + preview receipt |
| 02-ask-region·6 | Chip @selected-range trong tin | conversation turn (range ref) | `02-20 00:00Z → 02-24 00:00Z`, snapshot `fixture-600 · seed 20261008` | context revision |
| 02-ask-region·7 | Card Chart change | interaction (V11 §10.2) | `awaiting answer` | [ĐỀ XUẤT] `interactions.read` `status AWAITING_USER` |
| 02-agent·5 | Chip trong tin của người dùng | conversation turn (attached refs) | `@chart`, `@selected-range` | turn receipt |
| 02-agent·6, 02-recover·7, 02-study·8 | Card Analysis artifact | task (analysis job) + analysis artifact | `an_0007 · REVIEW_READY`, `an_0008`, `an_0006`, `alpha · not required` | `analysis.read` [ĐỀ XUẤT] `analyses` |
| 02-agent·9 | Chip source explanation | conversation turn (answer kind) | `source explanation` | turn artifact |
| 02-recover·5 | Chip analysis timed out | task (analysis attempt) | `analysis timed out` | analysis attempt status |
| 02-recover·6 | Chip output truncated | analysis artifact coverage | `output truncated` | analysis `coverage` (`PARTIAL`) |

### 3.3 03 Refine candidate

| view·n | label | state axis | enum values seen in the hi-fi | source read model (proposed) |
|---|---|---|---|---|
| 03-clean·4, 03-problems·4, 03-registered·4 | Identity bar | identity (I05): draft revision ≠ registered version ≠ run; draft validation | `dr_0002 · 1.1.0 · workspace draft`; `dr_0003 · 1.1.0`; `av_sma_regime_example_1_1_0 · DRAFT · read-only · from dr_0002` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` `selected` |
| 03-clean·1, 03-problems·1, 03-agent·1, 03-recover·1, 03-registered·1 | Chip trạng thái | task (header chip); see §5 D-04 | `waiting for input`, `fix proposed`, `review ready`, `registered` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` |
| 03-clean·6 | Chart | preview provenance + series role | baseline solid, candidate dashed, `FIXTURE BARS · synthetic` | preview receipt |
| 03-clean·8, 03-agent·6, 03-problems·7, 03-registered·7 | 7 chip gate PASS / Chip gate / Chip gate 2 FAIL | draft validation (native gates, screen-specific) | `NOT_RUN · gates not run · no receipt`, `PASS`, `FAIL`, `SKIPPED`; `gr_0005: 1 PASS, 1 FAIL, 5 SKIPPED`; `gr_0004 · 7 PASS · all_pass true`, `expires 14:32Z` | gate receipt from `researchAlphaImportGatesV1` (labels and order from the receipt) |
| 03-clean·10, 03-problems·8, 03-registered·8 | Chip local syntax | local advisory (never a gate) | `local syntax · ok · advisory` | FE local parser; UXB-T016 |
| 03-clean·11 | Card Checkpoint | proposal + draft validation | `dr_0002 · 1.1.0 · workspace draft · APPLIED`, `changes · 1 applied` | apply receipt |
| 03-problems·5 | Chip stale ở Layers | preview binding (I11 stale) | `stale`, last-good `dr_0002` | preview receipt + source digest |
| 03-problems·6, 03-problems·9 | Hàng FAIL trong Problems / Tab Problems · 2 | draft validation details | `Problems · 2`, `FAIL` `QUARANTINED_ENTRYPOINT`, `WARNING` semver (registry) | gate receipt + registry warning |
| 03-problems·10 | Card Source change | proposal | `Drop import math · PROPOSED` | proposal record |
| 03-agent·7 | Chip trong tin | conversation turn (attached refs) | `@source`, `@indicator` | turn receipt |
| 03-agent·8, 03-recover·7 | Card Hypothesis test | proposal (hypothesis) | `hy_0003 · PROPOSED`, untestable while binding differs | hypothesis record [ĐỀ XUẤT] `hypotheses.read` |
| 03-agent·11 | Chip context stale | context (I11) | `context stale` | context revision vs ref digests |
| 03-recover·5 | Chip source changed | draft validation | `source changed` → `STALE` | receipt `source_digest` vs current bytes |
| 03-recover·6 | Chip not comparable | comparability (screen-specific) | `not comparable` · `CONFOUNDED` (`differs`, `same`, `confounded by`) | comparability read [ĐỀ XUẤT] `comparability.read` |
| 03-registered·9 | Card Registration | registration (screen-specific) | `av_sma_regime_example_1_1_0 · DRAFT`, `evidence · none required for a DRAFT`, `activation · not on this screen` | `researchAlphaImportRegisterV1` receipt + `researchAlphaRegistryListV1` |

### 3.4 04 Verify with QuantBT

| view·n | label | state axis | enum values seen in the hi-fi | source read model (proposed) |
|---|---|---|---|---|
| 04-review·4 | Identity bar | identity (I05): draft revision ≠ registered version ≠ run; draft validation | `dr_0002 · 1.1.0 · workspace draft · registered av_sma_regime_example_1_1_0 · DRAFT`, pins, route | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` `selected` |
| 04-review·1, 04-intent·1, 04-running·1, 04-quota·1, 04-agent·1, 04-recover·1 | Chip trạng thái | task / approval / run (header chip = last Activity row) | `awaiting approval`, `approved`, `running QuantBT`, `quota limited`, `waiting for resource` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` |
| 04-review·5, 04-intent·4, 04-running·3, 04-quota·3, 04-agent·4, 04-recover·4 | Stage strip | dispatch command + canonical run | `parse ✓`, `gates 7/7`, `register DRAFT`, `options`, `preflight`, `run` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` + command receipt |
| 04-review·6, 04-running·4, 04-quota·4 | Chip preflight 3/8 / Chip preflight 503 / Chip preflight · JIT | dispatch command (JIT preflight) | `preflight · JIT` `NOT_CREATED`, `3/8`, `503 RESEARCH_PREFLIGHT_UNAVAILABLE`, `retry_after_seconds` | command receipt + `researchPreflightGetV1` |
| 04-intent·5, 04-running·5, 04-quota·5, 04-agent·5, 04-recover·5 | Chip run admitted / Chip run blocked / Chip run · intent / Chip run · queued | node + canonical run (Research status verbatim) | `run · intent`, `run admitted`, `run blocked`, `run · queued`, `admitted … after reconcile · 3 not started` | node projection + `researchProgressGetV1` / `researchProgressStreamV1` |
| 04-review·10, 04-intent·8, 04-running·8, 04-quota·8 | Card Experiment | plan + approval + run + evidence | `#1 probe p17 · proposed`, `approved 14:31Z`, run `UNBOUND`, `RUNNING`, `PENDING_RUN_EVIDENCE`, `no automatic retry` | [ĐỀ XUẤT] `experiments.read` (`GET /experiments/{eid}`) |
| 04-agent·8, 04-recover·8, 04-recover·9 | Card Experiment plan / Card plan rev 1 INCOMPLETE / Card plan rev 2 READY_TO_APPROVE | plan | `pl_0001 · rev 1`, `pl_0002 · rev 1 · INCOMPLETE`, `READY_TO_APPROVE`, counts `planned 6 · reused 2` | [ĐỀ XUẤT] `experiments.read` |
| 04-agent·10 | Card Budget summary | approval effective | `approval VALID until 14:55Z`, `nothing has been submitted`, `preflight NOT_CREATED` | permit service [ĐỀ XUẤT] `approvals.read` |
| 04-review·7, 04-intent·6, 04-running·6, 04-quota·6, 04-agent·6, 04-recover·6 | Cột Layers | canonical run (layer) | QUANTBT `NO RUN`, `running` | `researchProgressGetV1` |
| 04-review·8, 04-intent·7, 04-running·7, 04-quota·7, 04-agent·7, 04-recover·7 | Dock: QuantBT Results | run + evidence readiness (Results rows) | `selected`, `run_id`, `evidence`, `counts`, `approval`, `cancel run · NOT_AVAILABLE` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` + `researchProgressGetV1` |

### 3.5 05 Read results

| view·n | label | state axis | enum values seen in the hi-fi | source read model (proposed) |
|---|---|---|---|---|
| 05-historical·4 | Identity bar | identity (I05): draft revision ≠ registered version ≠ run; draft validation | source, registered version, `sealed`, dataset, pins | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` `selected` |
| 05-historical·1, 05-available·1, 05-current-source·1, 05-agent·1, 05-recover·1 | Chip trạng thái | evidence publication / review generation (header chip) | `waiting for evidence`, `review ready`, `blocked by contract`, `review pending` (`WAITING_EVIDENCE` / `FAILED_PROVIDER`) | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` |
| 05-historical·5, 05-available·4, 05-current-source·4, 05-agent·4, 05-recover·4 | Cột Layers | evidence readiness (layer) | `WFO equity · run · NOT_APPLICABLE`, `target preview is never a fill` | `researchEvidenceHubGetV1` |
| 05-historical·7, 05-available·5, 05-current-source·6, 05-agent·5, 05-recover·5 | Dock: QuantBT Results | evidence publication (metric cells, C06) | `PENDING_RUN_EVIDENCE`, `PRESENT`, `NOT_PUBLISHED`, `NOT_APPLICABLE`; never 0 for absence | `researchEvidenceHubGetV1` / `researchEvidenceSeriesGetV1` |
| 05-historical·6 | Chip lane trên range bar | evidence lane | `QuantBT · historical` | view context |
| 05-historical·9, 05-recover·6 | Chip window / Chip window w1 | canonical run window (selected / pinned) | `window: fixed · 2024-02-01 → 2024-03-31`, `window: w1` (Pinned to run) | `researchRunRequestedSpecGetV1` + view context |
| 05-historical·11, 05-available·7, 05-current-source·8, 05-recover·8 | Card Evidence finding / Card Evidence finding fd_0004 | proposal (finding) + assessment | `Probe sealed — units first · proposed`, readout rows, `PENDING_RETENTION`, `fd_0004 · assessment INCONCLUSIVE`, `2 reused · 3 admitted · 1 skipped` | [ĐỀ XUẤT] `findings.read` + evidence refs |
| 05-current-source·5 | Chip QuantBT hidden · 409 | evidence publication (lane conflict) | `QuantBT hidden · 409` | `researchCurrentSourceEvidenceGetV1` 409 `RESEARCH_CURRENT_SOURCE_CONFLICT` (SNAP:packages/contracts/openapi/research-current-source.openapi.json:6) |
| 05-agent·6 | Chip trong tin | conversation turn (attached refs) | `@run`, `@window` | turn receipt |
| 05-agent·7 | Card Experiment readout | review generation | `ex_0001 · outcome summary · not a review · WAITING_EVIDENCE` | [ĐỀ XUẤT] `reviews.read` |
| 05-agent·10 | Chip evidence pending | evidence publication | `evidence pending` | `researchEvidenceHubGetV1` |
| 05-recover·7 | Chip provider unavailable | review generation (provider) | `provider unavailable` → `FAILED_PROVIDER` | [ĐỀ XUẤT] `reviews.read` attempt status |

### 3.6 06 Next version

| view·n | label | state axis | enum values seen in the hi-fi | source read model (proposed) |
|---|---|---|---|---|
| 06-lineage·4, 06-diff·4, 06-agent·4, 06-recover·4, 06-source·4, 06-registered·4 | Identity bar | identity (I05): draft revision ≠ registered version ≠ run; draft validation | `dr_0004 · 1.2.0 · workspace draft · child of 1.1.0`; `av_sma_regime_example_1_2_0 · DRAFT · bytes read-only · no run yet` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` `selected` |
| 06-lineage·1, 06-diff·1, 06-agent·1, 06-recover·1, 06-registered·1, 06-source·1 | Chip trạng thái | task / preview / export receipt (header chip) | `preview ready`, `capsule exported`, `registered` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` |
| 06-lineage·6, 06-diff·6 | Chart | preview provenance + parent / child series | parent solid `1.1.0`, child dashed `dr_0004`, `Preview — not a QuantBT result` | preview receipt |
| 06-lineage·7, 06-agent·6, 06-recover·6, 06-registered·6, 06-source·6 | Dock: Lineage / Diff | registration (read-only parent) | `READ-ONLY · registered bytes · edits go to dr_0004` | `researchAlphaRegistryListV1` |
| 06-lineage·8, 06-registered·7, 06-source·7 | Ba nút lineage | registration per lineage node (screen-specific) | `1.0.0 · never registered`, `1.1.0 · DRAFT`, `1.2.0 draft · unregistered`; registry `supersedes` ≠ research parent | `researchAttemptLineageGetV1` + `researchAlphaRegistryListV1` + AI Native parent relation [ĐỀ XUẤT] `lineage.read` |
| 06-lineage·9, 06-diff·8, 06-registered·8, 06-source·8 | Card Source change | proposal (source change) | `Re-declare vol_len grid · PROPOSED`, `version 1.1.0 → 1.2.0`, `hypothesis required`, registered → card disabled | proposal record |
| 06-diff·7 | Tab Diff | diff computation | rows changed / unchanged; `NOT_COMPUTED` (not drawn) | proposal diff [ĐỀ XUẤT] `proposals.read` |
| 06-agent·7 | Chip trong tin | conversation turn (attached refs) | `@run` | turn receipt |
| 06-agent·8, 06-recover·7 | Card Decision proposal / Card Decision proposal dc_0003 | proposal (decision) + evidence + assessment | `dc_0002 · PROPOSED · ACCEPT_FOR_NEXT_TEST`, `dc_0003 · REVISE`, `PENDING_RUN_EVIDENCE`, `INCONCLUSIVE`, `supersedes dc_0002 · on accept`, `profile expected revision 9` / `10` | [ĐỀ XUẤT] `decisions.read` |
| 06-registered·9 | Card Registration | registration | `version 1.2.0 · registry DRAFT`, `relation derived_from_source 1.1.0`, `run UNBOUND`, `bytes read-only` | `researchAlphaImportRegisterV1` receipt |
| 06-source·9 | Card Decision UNBOUND | evidence publication (none) | `no evidence yet · UNBOUND` | `sessions.snapshot` [ĐỀ XUẤT] (PACK:docs/01_IA_AND_WIRING.md §17.2, C05) → `ResearchWorkspaceStore` |

## 4. Consolidated operations

### 4.1 Proposed AI Native operation_ids (owner T unless noted)

`PACK` marks a name already in PACK:docs/01_IA_AND_WIRING.md §18.2 or a spec §5; it is still implemented nowhere. `NEW*` marks a name first proposed here [ĐỀ XUẤT]. Screens are computed from the §2 rows.

| operation_id | origin | effect class | screens | ANX | upstream called | category, V11 §15.4 |
|---|---|---|---|---|---|---|
| `conversation.send` | PACK | CHAT/READ_AUTHORIZED; PROPOSE_CHANGE when Build drafts a proposal | 01, 02, 03, 04, 05, 06 | ANX-01 · ANX-08 | none | T_IN_SCOPE + P_CONTRACT_DEPENDENCY: bridge request / events, V11 §9.3 |
| `interactions.reply` | NEW* | CHAT/READ_AUTHORIZED, reply `CONTEXT_ONLY` | 01, 02 | ANX-01 · ANX-08 | none | T_IN_SCOPE; question grammar per V11 §10.2 |
| `context.update` | PACK | READ_AUTHORIZED, context revision | 01, 02, 03, 04, 05, 06 | ANX-01 · ANX-02 · ANX-03 | `researchAlphaRegistryListV1`, `researchEvidenceHubGetV1`, `researchCurrentSourceEvidenceGetV1` | T_IN_SCOPE; upstream reads only validate refs |
| `brief.update` | NEW* | PROPOSE_CHANGE | 01 | ANX-01 | none | T_IN_SCOPE |
| `tasks.control` | PACK | task control, §7.3 | 01, 02, 03, 04, 05, 06 | ANX-01 · ANX-06 | none | T_IN_SCOPE |
| `navigation.resolve` | PACK | READ_AUTHORIZED, navigate | 00, 01, 02, 03, 04, 05, 06 | ANX-01 · ANX-02 · ANX-05 · ANX-07 | `researchJourneyGetV1`, `researchEvidenceHubGetV1`, `researchReplayDetailGetV1`, `researchCompareGetV1`, `researchRunLibraryListV1` | T_IN_SCOPE; descriptor wiring additive per file, V11 §4.2 |
| `navigation.open_progress` | PACK | READ_AUTHORIZED, navigate | 04 | ANX-05 | `researchProgressGetV1` | T_IN_SCOPE |
| `sessions.create` | NEW* | CHAT/READ_AUTHORIZED, session receipt | 00 | ANX-01 | none | T_IN_SCOPE |
| `sessions.snapshot` | NEW* | READ_AUTHORIZED | 00 | ANX-01 | none | T_IN_SCOPE |
| `sessions.events` | NEW* | READ_AUTHORIZED | 00 | ANX-01 | none | T_IN_SCOPE |
| `capability.read` | NEW* | READ_AUTHORIZED | 00 | ANX-00 · ANX-01 | `researchEngineAtlasGetV1`, `researchDatasetCatalogGetV1`, `researchJourneyGetV1` | T_IN_SCOPE |
| `market_context.resolve` | NEW* | READ_AUTHORIZED | 01 | ANX-03 | `researchDatasetCatalogGetV1` | T_IN_SCOPE + Q_UPSTREAM_REQUEST: no Research OHLCV viewport in SNAP |
| `analysis.execute` | PACK | ANALYZE_BOUNDED | 01, 02 | ANX-03 | none | T_IN_SCOPE |
| `analysis.read` | NEW* | READ_AUTHORIZED | 02 | ANX-03 | none | T_IN_SCOPE |
| `market.find_episodes` | PACK | ANALYZE_BOUNDED | 02, 03 | ANX-03 | none | T_IN_SCOPE + Q_UPSTREAM_REQUEST: same viewport gap |
| `drafts.create` | NEW* | APPLY_WORKSPACE | 01, 02, 03, 06 | ANX-04 · ANX-07 | none | T_IN_SCOPE |
| `proposal.apply` | PACK | APPLY_WORKSPACE | 02, 03 | ANX-04 | none | T_IN_SCOPE |
| `proposal.reject` | PACK | PROPOSE_CHANGE | 02, 03 | ANX-04 | none | T_IN_SCOPE |
| `draft.restore` | PACK | APPLY_WORKSPACE | 02 | ANX-04 | none | T_IN_SCOPE |
| `preview.request` | PACK | PREVIEW_CANDIDATE | 01, 02, 03 | ANX-04 | none | T_IN_SCOPE |
| `authoring.validate` | PACK | PREVIEW_CANDIDATE | 01, 02, 03 | ANX-04 | `researchAlphaImportParseV1`, `researchAlphaImportGatesV1` | T_IN_SCOPE, consumer of Q Import |
| `alpha.register_draft` | PACK | REGISTER_DRAFT | 03, 04, 06 | ANX-04 · ANX-05 · ANX-07 | `researchAlphaImportParseV1`, `researchAlphaImportGatesV1`, `researchAlphaImportRegisterV1` | T_IN_SCOPE, consumer of Q Import |
| `experiments.prepare` | PACK | PREPARE_EXPERIMENT | 01, 03, 04, 06 | ANX-05 · ANX-06 · ANX-07 | none | T_IN_SCOPE; binding reads at compile time are [SUY RA] |
| `experiments.approve` | PACK | APPROVE/DISPATCH | 01, 02, 04 | ANX-05 · ANX-06 | `researchPreflightCreateV1`, `researchRunCreateV1` | T_IN_SCOPE; dispatcher reaches Q admission after approval |
| `experiments.retry_dispatch` | NEW* | APPROVE/DISPATCH, same permit | 04 | ANX-05 | `researchPreflightCreateV1`, `researchRunCreateV1` | T_IN_SCOPE; trigger rule open, §5 D-08 |
| `experiments.review_remaining` | PACK | PREPARE_EXPERIMENT | 04 | ANX-06 | none | T_IN_SCOPE; name vs `experiments.prepare_remaining` is VD-V50-04-2 |
| `experiments.dispatch_remaining` | PACK | APPROVE/DISPATCH | 04 | ANX-06 | `researchPreflightCreateV1`, `researchRunCreateV1` | T_IN_SCOPE; dispatcher reaches Q admission |
| `commands.reconcile` | PACK | READ_AUTHORIZED, lookup only | 04 | ANX-05 · ANX-06 | `researchRunCreateV1`, `researchProgressGetV1`, `researchRunLibraryListV1` | T_IN_SCOPE; lookup key on the Q side open, §6 |
| `research.cancel_run` | PACK | none: Research authority, §7.3 | 04, 05 | not implemented | `researchProgressCancelV1` | OPTIONAL_DISABLED: AI Native never calls it, Q owns cancel |
| `reviews.request` | PACK | ANALYZE_BOUNDED, model attempt, zero runs | 05 | ANX-07 · ANX-08 | `researchEvidenceHubGetV1`, `researchEvidenceSeriesGetV1` | T_IN_SCOPE + P_CONTRACT_DEPENDENCY: model attempt through the bridge |
| `observations.create` | NEW* | PROPOSE_CHANGE | 05 | ANX-07 | none | T_IN_SCOPE |
| `decisions.accept` | PACK | ACCEPT_DECISION | 06 | ANX-07 | none | T_IN_SCOPE |
| `decisions.reject` | NEW* | PROPOSE_CHANGE | 06 | ANX-07 | none | T_IN_SCOPE |
| `decisions.record` | NEW* | ACCEPT_DECISION | 06 | ANX-07 | none | T_IN_SCOPE |
| `capsules.prepare_export` | PACK | EXPORT/NEW_PROVIDER | 06 | ANX-07 | none | T_IN_SCOPE |
| `lineage.read` | NEW* | READ_AUTHORIZED | 06 | ANX-07 | `researchAttemptLineageGetV1`, `researchAlphaRegistryListV1` | T_IN_SCOPE |

Read models named in §3 and absent above, all NEW* [ĐỀ XUẤT] and owned by T: `sessions.landing`, `hypotheses.read`, `proposals.read`, `interactions.read`, `experiments.read` = `GET /experiments/{eid}` as the PACK 05 §5 note names it, `approvals.read`, `findings.read`, `reviews.read`, `decisions.read`, `comparability.read`, `analyses`.

### 4.2 Upstream operationIds used (cross-check with package A1)

Each operation is present in the SNAP contract at `d3d99f26`; none was runtime-tested. The final status `EXISTING_CONFIRMED`, `CONSUMER_EXTENSION`, `BOBBY_UPSTREAM_GAP` or `NOT_ENABLED` belongs to package A1 after the baseline.

| upstream operationId | locator | used by | note |
|---|---|---|---|
| `researchAlphaImportGatesV1` | SNAP:packages/contracts/openapi/research-alpha-import.openapi.json · operationId | alpha.register_draft, authoring.validate |  |
| `researchAlphaImportParseV1` | SNAP:packages/contracts/openapi/research-alpha-import.openapi.json · operationId | alpha.register_draft, authoring.validate |  |
| `researchAlphaImportRegisterV1` | SNAP:packages/contracts/openapi/research-alpha-import.openapi.json · operationId | alpha.register_draft |  |
| `researchAlphaRegistryListV1` | SNAP:packages/contracts/openapi/research-alpha-import.openapi.json · operationId | FE `shell/SourcePicker.tsx` read, context.update, lineage.read |  |
| `researchAttemptLineageGetV1` | SNAP:packages/contracts/openapi/research-attempt-lineage.openapi.json · operationId | lineage.read |  |
| `researchCompareGetV1` | SNAP:packages/contracts/openapi/research-compare.openapi.json · operationId | navigation.resolve |  |
| `researchCurrentSourceEvidenceGetV1` | SNAP:packages/contracts/openapi/research-current-source.openapi.json · operationId | context.update | 409 `RESEARCH_CURRENT_SOURCE_CONFLICT` with `details.lane_state` |
| `researchDatasetCatalogGetV1` | SNAP:packages/contracts/openapi/research-preflight.openapi.json · operationId | capability.read, market_context.resolve | PACK cites `catalog-v2`; SNAP has only `GET /api/v1/research/datasets` |
| `researchEngineAtlasGetV1` | SNAP:packages/contracts/openapi/research-foundation.openapi.json · operationId | capability.read |  |
| `researchEvidenceHubGetV1` | SNAP:packages/contracts/openapi/research-evidence.openapi.json · operationId | context.update, navigation.resolve, reviews.request |  |
| `researchEvidenceSeriesGetV1` | SNAP:packages/contracts/openapi/research-evidence.openapi.json · operationId | reviews.request |  |
| `researchJourneyGetV1` | SNAP:packages/contracts/openapi/research-foundation.openapi.json · operationId | capability.read, navigation.resolve | AI Native Journey card / descriptor wiring is additive per-file (V11 §4.2) |
| `researchPreflightCreateV1` | SNAP:packages/contracts/openapi/research-preflight.openapi.json · operationId | experiments.approve, experiments.dispatch_remaining, experiments.retry_dispatch | actor-scoped manifest; called JIT by the dispatcher after approval, never before |
| `researchProgressCancelV1` | SNAP:packages/contracts/openapi/research-progress.openapi.json · operationId | research.cancel_run | ADMIN-only cooperative cancel (SNAP:packages/contracts/openapi/research-progress.openapi.json:78-82); listed only to record that AI Native does not call it |
| `researchProgressGetV1` | SNAP:packages/contracts/openapi/research-progress.openapi.json · operationId | commands.reconcile, navigation.open_progress |  |
| `researchReplayDetailGetV1` | SNAP:packages/contracts/openapi/research-replay.openapi.json · operationId | navigation.resolve |  |
| `researchRunCreateV1` | SNAP:packages/contracts/openapi/research-run-create.openapi.json · operationId | commands.reconcile, experiments.approve, experiments.dispatch_remaining, experiments.retry_dispatch | summary `Create or recover one durable P10 New Run intent`; browser same-origin + CSRF parameter; server-to-server use by AI Native is an open question |
| `researchRunLibraryListV1` | SNAP:packages/contracts/openapi/research-run-library.openapi.json · operationId | FE `shell/RunPicker.tsx` read, commands.reconcile, navigation.resolve |  |

Present in SNAP and deliberately unused: `researchAlphaActivateV1`, since ACTIVATE / PUBLISH is outside the agent tool catalog per PACK:docs/01_IA_AND_WIRING.md §18.1 and activation lives on the Alpha version screen per VD-V50-06-8; every `researchReleaseCandidate*` and `execution-*` operation, since Execution is not a functional dependency per V11 §11.6. `/api/v1/execution/market/candles` is no substitute for the missing Research OHLCV viewport.

## 5. Discrepancies between hi-fi behaviour and V11 rules

| id | labels (`view·n`) | hi-fi behaviour | V11 rule | proposed implementation behaviour |
|---|---|---|---|---|
| D-01 | 05-historical flow, 05-available·8 steps / flow, 05-agent flow | Dòng `flow` nói `đọc readout và Save lesson, rồi 06`; 05-agent: `Chưa sang 06 được vì chưa có evidence để quyết`. | V11 §6.3 Save lesson: không là prerequisite để tạo child draft hoặc vào Next Version; đi tiếp được khi inconclusive hoặc chưa chạy lần nào. | Step strip `06 Next` và `Next:` luôn bật; 06 vẽ card Decision `UNBOUND` như 06-source·9. `Save lesson` là `observations.create` tuỳ chọn, không chặn điều hướng. |
| D-02 | 00-capability·2…5, 00-capability lead | Bốn card: Engine has, Alpha declares, Portal admits, Data read. Lead gọi đó là bốn tầng cho phép. | V11 §6.3 Capability: engine có ≠ alpha khai ≠ Portal admit ≠ user có quyền; không hợp nhất bốn tầng. | Giữ bốn card và thêm tầng user permission [ĐỀ XUẤT]: lấy từ `ActionAffordance.reason_code` của actor hiện tại (V11 §8.4, §13.1), hiện cạnh từng hành động bị chặn; Data read giữ là trục riêng của E1. |
| D-03 | 01-empty·6, 01-template·4, 02-proposal·5 route chip | Một chip `signal_notional · 1h · admitted` tóm cả route, clock và quyền. | V11 §6.3: không dùng dòng chú thích rút gọn để hợp nhất bốn tầng. | Chip chỉ nói tầng Portal admits; title/aria nêu tên tầng; bấm mở 00 `capability`. Quyền của user không suy từ chip. |
| D-04 | 02-proposal·1, 02-example·1 `awaiting approval`; 02-agent·1, 02-recover·1, 02-study·1, 03-agent·1, 03-recover·1 `review ready` | Chip `awaiting approval` cho proposal chờ Apply; `review ready` cho analysis artifact hoặc câu trả lời agent. | V11 §7.1: tách proposal, approval, review generation; PACK 01_IA §17.5 (VD-V50-X-3) chính nó cũng nói mỗi chip thuộc một trục. | Chip lấy từ đúng trục: proposal `PROPOSED` → `proposal awaiting apply` [ĐỀ XUẤT]; analysis → `analysis ready` [ĐỀ XUẤT]. `awaiting approval` chỉ cho Approval, `review ready` chỉ cho Review. Ghi VD cho Bobby duyệt chữ. |
| D-05 | 01-agent·9, 02-agent steps (`Test this claim` trong Actions), 03-agent·9 | Cùng nhãn `Test this claim` mang ba tác dụng: `experiments.prepare` (01), `conversation.send` ghi hypothesis (02 §5), E2 parity `authoring.validate` (03). | V11 §6.2, §10.3: action đi theo registered action ID, không theo nhãn. | Ba action_id riêng: `ai_native.claim.prepare_experiment`, `ai_native.claim.record_hypothesis`, `ai_native.claim.run_parity` [ĐỀ XUẤT]; nhãn giữ nguyên, title nêu operation. |
| D-06 | 03-registered·10 `Branch to edit`; Activity `Branch` in the Agent column, 01-empty·12, 01-agent·6, 01-recover·5 b) | `Branch to edit` mở draft con (`POST /drafts`), cùng chữ `Branch` với điều khiển task. | V11 §7.2: `Branch` tạo nhánh nghiên cứu, giữ information exposure, không retarget task cũ. | Hai action riêng: `drafts.create` (parent = version đã đăng ký) cho `Branch to edit`; `tasks.control` branch cho Activity `Branch`, mang exposure (HF-V1-19, HF-V11-11). |
| D-07 | 04-review·2, 04-review·9; Actions `Run this batch` trên 01–03 ghi `04 only` | Phê duyệt chỉ vẽ ở 04. | V11 §6.3 Approval: vị trí nút có thể ở chat hoặc Verify, dùng cùng dispatcher và cùng manifest; không modal lại từng child. | Cho phép card `Experiment plan` trong chat gọi đúng `experiments.approve` với cùng manifest digest khi plan `READY_TO_APPROVE`; 04-agent·2 `Batch approved` không hỏi lại child. |
| D-08 | 04-quota·4, 04-quota·8 | Card ghi `no automatic retry`; caption và PACK 04 §9 ghi `one retry after retry_after`; không vẽ nút retry. | V11 §7.2 `Approve & run` chờ authority; §6.3 không bắt duyệt lại khi permit còn hiệu lực. | Nút `Retry dispatch` [ĐỀ XUẤT] bật sau `retry_after_seconds`, một lần, dùng permit `VALID` hiện có, không approval mới; hết hạn thì sang `Review remaining work`. Cần Bobby chốt. |
| D-09 | `cancel run` row c) of the dock label: 04-review·8, 04-intent·7, 04-running·7, 04-quota·7, 04-agent·7, 04-recover·7, 05-historical·7, 05-available·5, 05-current-source·6, 05-agent·5, 05-recover·5 | `cancel run · NOT_AVAILABLE · Run Progress only`; PACK ghi không có contract (NOT_ENABLED). | V11 §7.2: `Stop agent` không giả có cancel-run API. | SNAP có `researchProgressCancelV1` ADMIN-only (SNAP:packages/contracts/openapi/research-progress.openapi.json:78-82). AI Native không gọi; dòng giữ `NOT_AVAILABLE` và link Run Progress, nơi ADMIN tự huỷ. Sửa ghi chú NOT_ENABLED của PACK thành `EXISTING_CONFIRMED upstream · not exposed in AI Native` sau A1. |
| D-10 | 04-review·11, 04-intent·9 `Review setup` | Caption: hi-fi chỉ link sang màn S02, chưa mang return context. | V11 §7.3: resolver mang opaque refs + return context, Back khôi phục. | `navigation.resolve` (`new_run`) trả `return_context_ref`; New Run mở với plan pre-bound; Back về 04 cùng plan, composer draft giữ (UXB-T011). |
| D-11 | 02-ask-region·8 `Yes · switch to Build` | Một lựa chọn trong card đổi mode sang Build. | V11 §10.2: trả lời option không thành approval; CAS revision; không nhận lần hai. | `interactions.reply` `effect CONTEXT_ONLY` + đổi mode; proposal chỉ sinh ở lượt agent kế tiếp và vẫn cần `Apply` (I06, I07). |
| D-12 | 01-empty·9, 02-ask-region·5, 02-agent·7, 03-agent·10 | Chart và tìm phản ví dụ vẽ trên nến fixture. | V11 §11.1: catalog không thay OHLCV viewport API. | SNAP không có endpoint nến cho Research (chỉ `/api/v1/execution/market/candles`, không dùng). Ghi Q_UPSTREAM_REQUEST cho viewport đọc nến theo snapshot; trước khi có, `market_context.resolve` trả typed `NOT_ENABLED`. |

Các mục V11 §7.2 còn lại đã kiểm và không lệch: `Apply` ở 02-proposal·2 ghi checkpoint, không đăng ký; `Update chart` ở 02-proposal·11 và 02-applied·8 chỉ preview; `Register DRAFT` ở 03-clean·2 c và 06-lineage·2 b không cần evidence; `Approve & run` ở 04-review·2 trả `202` intent; `Retry review` ở 05-recover·9 không chạy QuantBT; `Stop agent` ở 04-running·9 không huỷ run; `Undo` ở 02-applied·10 tạo `dr_0005`.

## 6. Open points

- Locators not resolved in SNAP: the `catalog-v2` dataset route; the `PROFILE_NOT_OPENED` token; any Research OHLCV viewport operation; the session-list read behind the 00 Resume table, which PACK:docs/screens/00_loop_map.md §7 already flags as a T-owned Backend request.
- For Bobby: 1. may the AI Native backend call `researchPreflightCreateV1` and `researchRunCreateV1` server-side as the signed-in actor, given that both are browser same-origin contracts with a CSRF parameter and that impersonation by a service account is forbidden; 2. which key lets `commands.reconcile` find an intent that `researchRunCreateV1` already persisted; 3. who triggers the single quota retry of D-08; 4. the Research OHLCV viewport of D-12; 5. the `cancel run` wording after D-09.

## 7. ANX-02 S2 wave 1 addendum (2026-10-23)

Wave 1 adds model READ tools, not screen actions: no row of §2 changes and no new `action_id` is dispatched by the browser. The tools serve the data behind the 05 Read results rows that §2.5 places in ANX-02; screen 05 itself is wave 2 (S2-A1). Catalog: `API_AND_TOOL.md` §13.1.

### 7.1 §2.5 rows and the tools that read their data

| §2.5 row (spec action) | upstream named in §2.5 | S2 tool reading it | note |
|---|---|---|---|
| `Open in Evidence Hub` | `researchEvidenceHubGetV1` | `research.read_evidence` (sections incl. `metrics`, `oos_performance`, `claims`), `research.read_evidence_bundle` lane HISTORICAL | navigation itself stays `navigation.resolve` |
| Dock `QuantBT Results` tabs and metric cells | none | `research.read_evidence` C06 cells | view state stays in the browser |
| Lane select `historical` / `current-source`, `Read historical lane` | `researchEvidenceHubGetV1`, `researchCurrentSourceEvidenceGetV1` | `research.read_evidence_bundle` with explicit `lane`; separate receipts, never merged | 409 lane refusal → `READ_LANE_CONFLICT` with `lane_state` |
| `Open in Compare` | `researchCompareGetV1` | `research.read_compare` (pair needs both runs pinned) | |
| `Open replay` | `researchReplayDetailGetV1` | `research.read_replay` view HISTORICAL / CURRENT_SOURCE / TRANSITIONS / CHILD_AUDIT / window views | |
| `Retry review` | `researchEvidenceHubGetV1` | `research.read_evidence`, `research.read_series` `[SUY RA]` | the review attempt itself is ANX-07 / ANX-08; which tools it calls is decided there |
| `Save lesson` | none | none in wave 1 | `observations.create` is wave 2 S2-B3 |

### 7.2 Upstream operationIds now read in-process (addition to §4.2)

`researchAlphaRegistryListV1` (FIXTURE only; REAL needs a PortalUser, BR-20), `researchJourneyGetV1`, `researchRunRequestedSpecGetV1`, `researchRunLibraryListV1`, `researchEvidenceHubGetV1`, `researchCurrentSourceEvidenceGetV1`, `researchEvidenceSeriesGetV1`, `researchCurrentSourceEvidenceSeriesGetV1`, `researchSplitDetailGetV1`, `researchCurrentSourceSplitGetV1`, `researchSearchDetailGetV1`, `researchCurrentSourceSearchGetV1`, `researchFreezeDetailGetV1`, `researchCurrentSourceFreezeGetV1`, `researchReplayDetailGetV1`, `researchCurrentSourceReplayGetV1`, `researchCurrentSourceReplayTransitionsGetV1`, `researchCurrentSourceReplayChildAuditGetV1`, `researchWindowObservationsGetV1`, `researchNativeExecutionRecordsGetV1`, `researchCompareGetV1`, `researchAttemptLineageGetV1`, `researchReportDetailGetV1` (upstream-internal repair side effect, DX-77), `researchReleaseCandidateComposeGetV1`, `researchReleaseCandidatePackGetV1`. Still unused by the AI side: every command operation, and the read operations of BR-27.

### 7.3 New docs and tests of the wave

| File | What it is |
|---|---|
| `phase-reports/ANX-02.md` | V11 §18.1 report of wave 1 |
| `ACCEPTANCE_UPDATE_ANX02.md` | HF-V11-02…09, 11, 12, 13, 19 rows |
| `API_AND_TOOL.md` §13 | S2 tool catalog, receipt contract, lexical index, `read_evidence` extension |
| `INTEGRATION_GAPS.md` BR-20…BR-27 | PortalUser-only reads, report side effect, WhatIfBasis zod, Run Library revision, index retention, fixtures, double cursor, uncovered operations |
| `ANX-00_DECISIONS.md` DX-69…DX-78, DX-S2-B1-1…10, DX-S2-B2-1…15, DX-S2-D1-1…6 | decisions of the wave |
| `QUANTBT_RAG_DATA_COVERAGE.md` §4 GAP-A2-19, GAP-A2-20, §5.5 | gaps and the generated report |
| `RAG_COVERAGE_REPORT.md`, `tools/gen_coverage_report.py`, manifest 0.3.0 | generated coverage view and evaluation cases |
| `F5_TODO.md`, `COMMIT_PLAN.md` "S2 wave 1" | follow-ups and commit order |
| `apps/control-api/test/ai-native-readers-1.spec.ts` (22), `ai-native-readers-2.spec.ts` (38), `ai-native-rag-eval.spec.ts` (56), `ai-native-rag.db.spec.ts` (4, server cell) | control-api lane of the wave |

## 8. ANX-02 S2 wave 2 addendum (2026-10-23, screen 05 built)

Screen 05 Read results now exists at `/research/quantbt/ai-native/read-results[/:sessionId]` (DX-S2-A1-1). Each §2.5 row below names what the browser dispatches, the endpoint it reaches, the enable rule and the test that exercises it. Disabled reasons are verbatim from spec 05 §5 and §8.4 (DX-85). Paths under `apps/portal/frontend/src/features/ai-native/`; tests in `__tests__/readResults.test.tsx` (`read05`). Endpoints: `IMPL:API_AND_TOOL.md` §14, §15.

### 8.1 §2.5 rows → implemented actions

| §2.5 row (label) | Implemented action | Endpoint reached | Enabled when / disabled reason | Handler | Test |
|---|---|---|---|---|---|
| `Open in Evidence Hub` (header CTA, card) | `navigation.resolve` target `evidence_hub` through the allowlist | Research Evidence route of the run (no lane or cursor, BR-34) | run pinned and readiness not `PENDING` / `NOT_READ`; else `evidence pending · lane not published` or `UNBOUND · no run selected` | `screens/ReadResults.tsx`, `routes.ts` | `read05::opens the Evidence Hub and replay through the allowlisted resolver, header and card alike` |
| `Open replay`, toolbar `Replay` | `navigation.resolve` target `execute_replay` (both, VD-F05-3) | Execute Replay route | run pinned | `ReadResults.tsx:272` | same test |
| Lane select `historical` / `current-source` | `context.update` pin `UI_SELECTION` `lane:CURRENT_SOURCE`; historical = unpin (DX-S2-A1-2) | `aiNativeSessionContextPatchV1`; then `researchCurrentSourceEvidenceGetV1` in the browser | always; select names `· 409 conflict` when that lane refused | `state/readResults.ts` | `read05::switches the lane with one context.update (UI_SELECTION pin), and back with the unpin` |
| `Read historical lane` | `context.update` unpin | `aiNativeSessionContextPatchV1`; `researchEvidenceHubGetV1` | current-source lane answered 409 | `ReadResults.tsx` | `read05::current-source · 409 with lane_state, QuantBT layer hidden, historical lane offered explicitly` |
| Dock `QuantBT Results` tabs and metric cells | view state; opens on `QuantBT Results` once per mount (DX-S2-A1-7) | `researchEvidenceHubGetV1`, `researchCurrentSourceEvidenceGetV1`, `researchRunRequestedSpecGetV1` in the browser | n/a | `state/useRunEvidence.ts`, `state/researchEvidence.ts`, `ViewStateStore.tsx` | `read05::available · C06 PRESENT verbatim with its evidence ref, …` |
| Dock toolbar `Check` / `Update chart` / `Review changes` / `Run with QuantBT` | none; disabled with the spec §5 strings | none | always disabled in this wave | `ReadResults.tsx` | `read05::draws every action of this wave that cannot run, disabled with its reason in text` |
| `Open in Compare` | none; disabled | none | `one run bound · Compare needs two` | `ReadResults.tsx:95` | same test |
| Dock `cancel run` | none | none | `cancel run · NOT_AVAILABLE · Run Progress only` (DX-05) | `ReadResults.tsx:98` | same test |
| `Save lesson` → `Record observation` | `observations.create` | `aiNativeObservationCreateV1` with `idempotency_key` | ALPHA pinned and receipts on this run and lane; a PRESENT value cites one read dock cell; else inline `unsourced number blocked`, nothing sent (DX-83) | `ReadResults.tsx` `LessonForm`, `state/readResults.ts` `buildLesson` | `read05::sends Save lesson as POST observations: …`; `::blocks Save lesson inline when the cited cell was not read, and sends nothing`; `::refuses Save lesson without an alpha pin, with the reason on the card` |
| `Retry review` | none (DX-86) | none | `NOT_AVAILABLE_IN_WAVE · retry review arrives with reviews.request · nothing rerun` | `ReadResults.tsx` | `read05::recover · …` |
| `Test this claim`, `Quick QuantBT probe`, `Run this batch` | none | none | `NOT_AVAILABLE_IN_WAVE · runs go through 04 Verify` | `ReadResults.tsx` | `read05::draws every action …` |
| `Analyze this`, `Find counterexamples`, `Compare with baseline`, `Keep this, try another direction` | none | none | `NOT_AVAILABLE_IN_WAVE` | `ReadResults.tsx` | same test |
| `Send to full verification` | `navigation.resolve` target `new_run` via Research `runScreenPath` | New Run route | readiness `AVAILABLE` or `PARTIAL`; else `evidence pending · the run has not published results` | `ReadResults.tsx:103` | `read05::historical · …` |
| Composer `Send`, `Ask` / `Build` | `conversation.send` (first Send on the cold route moves to the session route) | `aiNativeMessageSendV1` | as on 01 | `screens/StartResearch.tsx` `Composer` | `read05::opens cold with a session picker and evidence UNBOUND, never the latest run` |
| `Stop agent`, `Pause`, `Steer`, `Resume`, `Branch` | `tasks.control` as on 01 | `aiNativeTaskControlV1` | Stop enabled on a RUNNING task; Pause / Steer / Branch disabled with reason | `actions/taskControl.ts` (01) | `read05::agent · live task: Stop offered, …` |
| `Details ›`, `Receipts ›` | view state; modal drawers | none | always | `shell/Drawer.tsx`, `screens/ReceiptCard.tsx` | `read05::opens Details as a modal dialog, focuses Close, closes on Esc and returns focus to the opener` |
| Composer chips `@chart` `@source` `@indicator` `@selected-range` | not drawn | none | n/a | none | none · F5-23 |

### 8.2 State carriers of §3.5 now produced

| §3.5 carrier | Produced by | Note |
|---|---|---|
| header chip | last Activity row and `axes.review` | axes still constants (BR-34) |
| evidence readiness, metric cells | receipts per run and lane, upgraded by the browser read | never downgraded; 409 per lane |
| lane chip, `QuantBT hidden · 409` | `UI_SELECTION` pin and the current-source 409 as data | `details.lane_state` shown |
| window chip | `researchRunRequestedSpecGetV1` → `walkForwardOf` | raw ISO with `exclusive` (F5-16) |
| finding card | `ProfileRecords` from `aiNativeProfileGetV1` | `review · PROPOSED`; `pair INSUFFICIENT_BINDING` |
| exposure rows in Context | `aiNativeExposureListV1` | `older rows not loaded` when cut |

### 8.3 Operations added to §4.1

`profiles.read` → `aiNativeProfileGetV1`; `observations.create` → `aiNativeObservationCreateV1` (was `NEW*`); `assessments.create` → `aiNativeAssessmentCreateV1`, `decisions.create` → `aiNativeDecisionCreateV1`, `decisions.accept` → `aiNativeDecisionAcceptV1` (no 05 control yet; the recover view shows a PROPOSED decision without an accept control); `exposures.list` → `aiNativeExposureListV1`. Browser-side Research reads: `researchEvidenceHubGetV1`, `researchCurrentSourceEvidenceGetV1`, `researchRunRequestedSpecGetV1`.

## 9. ANX-03 S3 wave 1 addendum (2026-10-23, backend and worker; screen 02 Path B in wave 2)

Wave 1 builds the operations and tools behind the screen 02 Path B rows of §2.2 and their carriers in §3.2; the browser dispatches none of them yet (S3-A1, wave 2). Catalog and contracts: `API_AND_TOOL.md` §16. Operation ids are in `packages/contracts/openapi/ai-native-session.openapi.json`; tools in `apps/control-api/src/ai-native/gateway/policy.ts:263-290`.

### 9.1 §2.2 and §2.1 analysis rows → operations and tools

| row (view·n) | spec action | §2 action_id | operation reached (wave 1) | tool for the agent | note |
|---|---|---|---|---|---|
| 01-empty·9 Choose data; 02-study·7 cold entry data resolver | data binding | `market_context.resolve`* | `aiNativeMarketContextResolveV1`, then `aiNativeMarketContextGetV1` | `market.resolve_context` | VENUE via `MarketCandlesService.candles`, DATASET metadata via `ResearchDatasetIndexClient` on the user route only, FIXTURE `fixture-600 · seed 20261008`; `researchDatasetCatalogGetV1` is not called (BR-39) |
| 02 chart area, market-only bars | bars page | none in §2 (view) | `aiNativeMarketContextBarsV1` ≤ 2 048 bars, default 512 | `market.read_bars` (pinned MARKET) | coverage and gaps never hidden |
| 02-ask-region·5 Rectangle · `Ask this range` | `context.update` (range refs) | `context.update` | `aiNativeSessionContextPatchV1` (existing); the range is a `[start_inclusive_utc_ms, end_exclusive_utc_ms)` selection of a binding | none | range ref pinned as `UI_SELECTION` in wave 2; a MARKET ref is pinned by the user, never by the model (DX-S3-B1-8) |
| 01-agent·10 and 02 `Analyze this` | `analysis.execute` | `analysis.execute` | `aiNativeAnalysisCreateV1` 202 | `analysis.execute` ANALYZE_BOUNDED | candle kinds need a pinned MARKET, FORMULA needs none; beyond the allowance an `approval` interaction opens |
| 02-agent·7 `Find counterexamples` (also 03-agent·10) | `market.find_episodes` | `market.find_episodes` | `aiNativeMarketContextEpisodesV1` synchronous | `market.find_episodes` ANALYZE_BOUNDED | counts candidate / matched / eligible / labeled / censored / overlap_dropped; persisted in session as `IN_PROCESS_TS` (02-A22) |
| 02-agent·8 `Open code` | Expand code | `ai_native.write.open_analysis_code` → `analysis.read`* | `aiNativeAnalysisGetV1`, CODE manifest = canonical JSON of `{definition_version, kind, parameters}` + sha256 | none | read only |
| 02-recover·8 `Rerun · same binding` | new attempt | `analysis.execute` (new attempt) | `aiNativeAnalysisRerunV1` 202 | `analysis.execute` | old artifacts kept; 409 `ANALYSIS_RESULT_CONFLICT` while one is active |
| 02-recover·9 `Next page` | persisted cursor | `ai_native.write.next_page` → `analysis.read`* | `aiNativeAnalysisRowsV1` ≤ 2 000 rows / 256 KiB | none | cursor only when persisted rows remain |
| 02-study·7 e) `Continue analysis` | view | `ai_native.write.continue_analysis` | `aiNativeAnalysisListV1` by session | none | |
| approval card (new, not in §2) | approve / deny | `interactions.reply`* | `aiNativeInteractionReplyV1` (existing) on an interaction of kind `approval`, effect `GRANT_ONE_ANALYSIS` | none, server-authored | `approve` creates the stored spec once; `deny` audit `ANALYSIS_APPROVAL_DENIED` |
| 02-study·9 `Draft a source from this` | Path A | `conversation.send` (Build) | unchanged | | S4, not ANX-03 |

### 9.2 §3.2 carriers now produced by the backend

| §3.2 carrier | Produced by | Note |
|---|---|---|
| 02-agent·6, 02-recover·7, 02-study·8 Card Analysis artifact (`an_…`, `alpha · not required`) | `AiNativeAnalysis` from `aiNativeAnalysisGetV1`; `ANALYSIS_RECEIPT` card on `tool.call.completed` | no alpha field exists; ids `an_` + 20 base32 |
| 02-recover·5 Chip analysis timed out | attempt status `TIMED_OUT` with `WALL_TIME_LIMIT` or `CPU_TIME_LIMIT`, PARTIAL artifacts and cursor | never shown as truncated |
| 02-recover·6 Chip output truncated | `coverage PARTIAL`, `truncated true`; a truncated result is never COMPLETE | distinct from timeout (spec 02 §9) |
| 02-ask-region·6 `@selected-range` snapshot `fixture-600 · seed 20261008` | FIXTURE binding of `aiNativeMarketContextResolveV1` | behind `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` |
| compute and queue state | snapshot axis `compute` `{ profile, active, queued, budget }`; `queue_position` on QUEUED | no SSE yet (BR-40) |

### 9.3 Operations added to §4.1

`market_context.resolve` (was `NEW*`) → `aiNativeMarketContextResolveV1`, `aiNativeMarketContextGetV1`, `aiNativeMarketContextBarsV1`; `market.find_episodes` → `aiNativeMarketContextEpisodesV1` and the tool; `analysis.execute` → `aiNativeAnalysisCreateV1`, `aiNativeAnalysisRerunV1` and the tool; `analysis.read` (was `NEW*`) → `aiNativeAnalysisGetV1`, `aiNativeAnalysisListV1`, `aiNativeAnalysisRowsV1`. Worker ingress `POST /internal/ai-native/analysis/{analysisId}/attempts/{attemptId}` has no browser action. D-12 now reads: VENUE candles through the execution module and FIXTURE bars exist; Research DATASET bars are still absent (BR-39).

## 10. ANX-03 S3 wave 2 addendum (2026-10-23, screen 02 Path B drawn)

| Row (§2.2 02 Write indicator) | Product element | Operation / tool | Evidence |
|---|---|---|---|
| 02-ask-region · range selection → `Ask this range` | range bar chip + button (`FE/screens/WriteIndicator.tsx` range bar) | `context.update` (PATCH UI_SELECTION) | PV7 r02_ask_region, PATCH body logged |
| 02-agent · `Analyze this` | Actions popover → analyze form → analysis card | `POST analyses` → polled `GET analyses/{id}` with ETag | PV7 r02_queue polling evidence |
| 02-agent · Expand code / tables / plot | `AnalysisCard` Expand | `code.rendered`, artifact rows, PLOT_SPEC `data_ref` | PV7 r02_agent, round 2 plot zoom |
| 02-recover · rerun same binding | `Rerun · same binding` | `POST analyses/{id}/attempts` | PV7 r02_recover |
| 02-study · Find counterexamples | Actions popover | `POST market-context/{id}/episodes` (operator negated) | PV7 body logged |
| 02 · approval card | approval interaction | `POST interactions/{id}/reply` | PV7 r02_allowance, r02_agent approve/deny |
| 02 · Details drawer limits | `EnforcementList` | attempt `enforcement` | PV7 r02_agent / r02_recover |
| 02 · Test this claim / Save lesson | message with ARTIFACT attachment / observation | `POST messages`, `POST observations` | PV7 bodies logged |
| 02 · cold entry Import source | dock action, disabled with reason | none until BR-49 | DX-110 |

