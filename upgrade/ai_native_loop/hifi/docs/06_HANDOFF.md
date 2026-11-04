# AI Native Loop hi-fi — hand-off v5.0 (P4, 2026-10-16)

Status: hand-off of the v5.0 hi-fi pack (guide v1.1 adoption, four passes P1 docs → P2 html → P3 acceptance → P4 hand-off). Author: Claude Fable 5.1 (frontend lead / UIUX) for Vuong; owner review by Bobby. V1.1, 2026-10-22: owner of the AI Native Loop FE and domain BE is thanhvuong; provider bridge, QuantBT, Execution and final acceptance stay with Bobby, per V11 §2.1. The P4 wording "backend authority codex" is history. Nothing in this pack is a backend, a product build or a frozen spec: it is a hi-fi mock plus one current definition per screen, accepted at the **MOCKED** level (`docs/05_ACCEPTANCE.md` §8, verdict MOCK_ACCEPTED). Two docs-only Opus packages wrote §3–§4 (A) and §5 (B) from the sources named in each row; Fable wrote the rest and checked every id against the repo.

Sections: 1 what is delivered · 2 how to open and review · 3 decision register (Bobby) · 4 codex index · 5 ANX-00…09 map · 6 Reuse report · 7 honest limits · 8 digests and rollback · 9 next step.

## 1. What is delivered

| Item | Value |
|---|---|
| Branch | `docs/ai-native-loop-hifi` from `main` `3344aa8` (2026-10-13), local only: not pushed, no PR (standing constraint; Bobby decides the push and the PR into `dev`) |
| Implementation baseline V1.1 | `primus-origin/docs/research-loop-plan` @ `7818d5631e0da37563bca5715fd46d40b66ef1de`, received from Bobby 2026-10-22; exception baseline: the commit is not an ancestor of `primus-origin/dev`, integration into `dev` is Bobby's merge decision; implementation branch `feat/ai-native/anx-00-01-thanhvuong`; record in `upgrade/ai_native_loop/implementation/START_RECEIPT.md` |
| Commits (v5.0) | `3b80886` guide v1.1 input · `4ff46cc` P1 docs · `e9810b2` P2 html · `7fb74ee` P3 acceptance · P4 = this document plus four same-day follow-up commits (06 strings; five P3 table rows reshaped; chart locale + four spec strings; guide double-check closure, `05_ACCEPTANCE.md` §8.2) (shas in the Bobby message; `00_README.md` §12 records passes, not shas) |
| Earlier commits on the branch | `f379f6a` v4.3 · `d37494c` v4.4 · `839d7da` v4.5 (the baseline the guide v1.1 was written against, §28.4 B04) |
| Pack | `upgrade/ai_native_loop/hifi/`: 7 html screens (`AI Native NN *.dc.html`), `index.html` hub, `support.js` runtime, `docs/00_README … 06_HANDOFF.md`, `docs/screens/00…06_*.md` (one current definition per screen, twelve sections of guide §25.1) — 24 files |
| Guide | `upgrade/ai_native_loop/AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` (sha256 `be754e69b7a53935`, 26 196 words, 28 sections) |
| Bundle (out of tree) | `tmp/AI-Native-Loop-hifi-v5.0-P4-bundle.zip` (sha and size in `00_README.md` §12 and the Bobby message §7a); earlier zips P1 `2452a24cc06344e5`, P2 `a3182a0d6e45a44d`, P3 `12fc26d91ee49595` kept beside it |
| Artifact | https://claude.ai/artifact/65xPxdqTaGFrQS5ruVaU6h — Version 11 = v5.0 P4 html (all seven screens in one page; 00–05 unchanged since P3, 06 differs from P3 by the rival 1 strings, see §8) |
| Fixture views | 40 (`fixture:` switcher; `#<view>` URL fragment): 00 ×7 · 01 ×4 · 02 ×7 · 03 ×5 · 04 ×6 · 05 ×5 · 06 ×6 |
| Coverage | `01_IA_AND_WIRING.md` §20: 57 capabilities, SPECIFIED 57 · CONTRACT_DEFINED 19 · MOCKED 46 (24 yes · 22 partial) · IMPLEMENTED 0 · NOT_ENABLED 7 |
| Acceptance | `05_ACCEPTANCE.md`: UXB-T001…T100 100 / 100 cited (MOCKED 26 · MOCK_PARTIAL 17 · MOCK_ABSENT 22 · NOT_APPLICABLE_HIFI 35); VS-A…G 67 steps, 42 MOCKED; responsive 1280 / 1440 / 1680 PASS (mock); contrast: no meaningful text below 4.47:1 |
| Runtime results V1.1 | runtime columns live in `05_ACCEPTANCE.md` §10; the Coverage and Acceptance counts above are the P4 mock record |

## 2. How to open and review

- **Repo**: serve the pack directory over http (any static server, e.g. `python3 -m http.server 4417 --bind 127.0.0.1` inside `upgrade/ai_native_loop/hifi`) and open `index.html`; `file://` works for the html but not for every cross-link. Each card of phase P3 `AI Native Loop` opens a screen and its spec.
- **Bundle**: unzip, open `index.html` in Chrome; `AI-Native-NN-<name>.html` are self-contained (runtime inlined); `AI-Native-NN-<name>.md` is the screen's spec; `README.md` of the bundle (Vietnamese) has the reading paths 4b (specs), 4c (P2 fixture views), 4d (P3 acceptance), 4e (this hand-off).
- **Artifact**: the one-page version for a quick look; no spec, no docs.
- **30-minute review path for Bobby**: (1) `00 Loop Map` `landing` → `Start a conversation` → 01 `empty` → pick data → `Analyze this`; (2) 02 `proposal` → `Apply change` → `Undo`; 02 `study` for the no-alpha analysis; (3) 03 `clean` → `Check candidate` → `Review registration` → `Register DRAFT` → `registered`; (4) 04 `review` → `Approve & run` → `intent`; 04 `recover` → `Review remaining work`; (5) 05 `available` readout with `<value>` placeholders; (6) 06 `lineage` → `Register 1.2.0` → dialog → `registered`; (7) shrink the window to 1280: the header wraps, the chart toolbar scrolls, the CTA and composer stay; (8) read §3 of this document and decide what you want to decide; everything else stands as drawn.
- **Where to read what**: a screen's behaviour → `docs/screens/NN_*.md` sections 1 → 3 → 5 → 11 (`mock` column) → 12 (decisions); a test → `05_ACCEPTANCE.md` §1; a journey → §3; a backend item → `03_BACKEND_DEPENDENCIES.md` §6 (index) and §7 (Backend request v5.0); portal mounting → `04_PORTAL_WIRING.md` §2 and §8; conventions and history → `00_README.md`.

Sources: `03_BACKEND_DEPENDENCIES.md` (03_BE), `05_ACCEPTANCE.md` (05_ACC), `04_PORTAL_WIRING.md` (04_PW), specs §7 / §12, guide v1.1 §11.2, §24, §25.3. Baseline 7fb74ee.

## 3. Decision register for Bobby (package A)

Reading rule (guide §25.4): presentation-only rows in group (a) (layout, wording, chip tones; not token values) are design-review items that Fable closes unless Bobby objects; token values (VD-V43-X-1, VD-V50-P3-1, P3-2), permissions, authority and execution semantics are Bobby's. Every row carries the option the hi-fi draws today; if Bobby decides nothing, the hi-fi stands as drawn.

V1.1 reading rule, 2026-10-22: presentation-only rows are closed by thanhvuong and reported in the phase report, per V11 §16.3; token values, permission, authority and execution semantics stay with Bobby. Columns `Owner V1.1` and `Status V1.1` come from `OWNERSHIP_AND_GAPS.md` §4b, one value per row.

Rule: 03_BE §3 / §4.1–§4.11 rows still `OWNER_DECISION`, `VISUAL_DECISION_REQUIRED`, `open` or `watch`; word-budget rows closed by VD-V50-X-6 and `open (codex)` rows (§4) excluded.

### (a) Tokens / visual

| Id | Screen(s) | Question (≤ 25 words) | Options named in the source | What the hi-fi draws today (default) | Where | Impact if left open | Owner V1.1 | Status V1.1 |
|---|---|---|---|---|---|---|---|---|
| VD-V43-X-1 (folds VD-W1; standing rule VD-V50-X-10) | 00–06 | Darken `ink-mute` `#939db0` (2.29–2.73:1, under AA) in Fund Paper? | darker mute token in Fund Paper · mute only for non-essential decoration | token unchanged; meaningful text moved off it (X-10) | 03_BE §3, §4.5, §4.9 | U02 inherits a failing caption token | Q | Bobby decides |
| VD-V50-P3-1 | 00, 03, 06 | Gold `#9a6a1f` on paper is 4.47:1: change token or add a chip? | darker gold for paper · white / `#fdfbf5` chip under gold labels | unchanged (00 leads, 03 `problems` rows, 06 counter) | 03_BE §4.11; 05_ACC §5, §9.1 | three label sites stay just under AA | Q | Bobby decides |
| VD-V50-P3-2 | 01, 02, 03, 06 | Are editor / diff gutter numbers in `#c9c5ba` (1.45–1.72:1) decoration or text? | decoration · `#4e5a6e` | `#c9c5ba` | 03_BE §4.11; 05_ACC §9.1 | gutter fails contrast if read as text | Q | Bobby decides |
| VD-V50-P3-3 | 01–06 | Chart toolbar below ~630 px: which overflow rule? | horizontal scroll · wrap · collapsed drawing rail | horizontal scroll (P3) | 03_BE §4.11; 05_ACC §4 | FE ships scroll by default | Q | Bobby decides; see OWNERSHIP_AND_GAPS §8 question 4 |
| VD-E2 (= VD-W5) | 00 | 00 title 24 px / 300 vs real shell `h1` 22 px / 300: align? | none named | 24 px | 03_BE §4.4, §4.5 | 2 px drift from the shell title | T | T closes: match shell h1 |
| VD-E5 (joins VD-V40-03-4, VD-V40-04-6) | 01–06 | One tone per Activity label across screens? | none named; one label set rides on the AN-BE-09 enum request | tones vary (v4.0 record; not re-measured after VD-V50-X-3) | 03_BE §4.4, §4.6 | same label reads differently per screen | T | T closes: one tone per enum value |
| VD-V31-X-1 | 01–06 | One strip rule for `Focus` placement? | one strip rule in implementation; hi-fi accepted as is | differs per screen | 03_BE §4.5 | FE picks a rule per screen | T | T closes |
| E2-4 (with V2-R7 "wording open") | 01–06 | Confirm per-step dock heights; fix the spec "320 px" wording? | none named | 01 300 · 02 300 · 03 272 · 04 220 · 05 220 · 06 236 | 03_BE §4.1, §4.3 | dock heights differ per step | T | T closes |
| VD-V40-X-2 | 01–06, 00 | Keep `E0 … E5` labels visible, or move them to `title` / docs? | visible · `title` / docs | visible on `level` rows | 03_BE §3, §4.6 | level vocabulary unsettled for FE | T | V11 answers: §16.3 presentation-only, T closes |
| VD-V40-X-3 | 00 | May 00 `ladder` show guide F-codes and ANX codes on screen? | show (drawn) · keep ids off screen (v2 rule) | both code sets on 00 `ladder`; none on 01–06 | 03_BE §3, §4.6 | the id-off-screen rule keeps one exception | T | V11 answers: 00 ladder is a fixture view, not shipped |

### (b) Journey card / descriptor / navigation

| Id | Screen(s) | Question (≤ 25 words) | Options named in the source | What the hi-fi draws today (default) | Where | Impact if left open | Owner V1.1 | Status V1.1 |
|---|---|---|---|---|---|---|---|---|
| VD-V50-X-11 (supersedes VD-F04-5; includes VD-V50-05-6, VD-V50-PW-2) | 05, 06, `index.html` | Cards open cold `AVAILABLE`, `requires_run` only on actions? (OWNER + CODEX) | `ai-native-next` `requires_run false` · `ai-native-read` false only for E1-only readouts (04_PW §8.5 keeps it true / true) | `index.html`, 04_PW §2: `requires_run true` on read / next; 05 / 06 draw cold entry with a picker | 03_BE §3, §4.11; 04_PW §8.5 | 06 stays gated on a run | T (+Q) | V11 answers: §16.3 cold entry REQUIRED_BY_V11; descriptor patch request to Bobby if protected |
| VD-F00-1 | 00 | Add a `← Journey` header link on the hub? | none named | no header nav | 03_BE §4.5; 00 §12 | return only via the shell | T | T closes |
| VD-F00-2 | 00 | Add a step segment to the hub breadcrumb? | none named | crumb without step | 03_BE §4.5; 00 §12 | crumb differs from 01–06 | T | T closes |
| VD-F03-4 | 03 | Show an on-screen `alpha_import` link (hand-off now only on `index.html`)? | none named | no link on 03 | 03_BE §4.5; 03 §12 | Import hand-off invisible from 03 | T | T closes via resolver |
| VD-F04-1 | 04 | `Review setup` targets S02; portal target is New Run pre-bound | none named (open: html, screen owner) | S02 target | 03_BE §4.5; 04 §10, §12 | card points at a release screen | T (+Q) | T closes: New Run pre-bound by navigation context; Q if New Run must accept return_context_ref |
| VD-F04-3 | 04 | New Run binding of the sma `av_` assumes 03 registered it | none named | sma version bound | 03_BE §4.5; 04 §12 | binding depends on the register receipt | T | T closes: bind from the register receipt |
| VD-F04-4 | 04, 05 | Run Progress hands to Evidence Flow; loop wants 05 | none named | 04 Out row `run_progress` via `navigation.open_progress` | 03_BE §4.5; 04 §10, §12 | after a run the user lands outside 05 | Q (+T) | Bobby decides: Run Progress handoff is inside a protected screen |
| VD-F05-2 | 05 | Which Evidence Hub stage does 05 land on? | Summary · Claim (`stage=claim`) | not fixed (05 §10 Out row) | 03_BE §4.5; 05 §12 | hub entry stage undefined | T | T closes |
| VD-F05-3 | 05 | `Open replay` targets S08; portal target `execute_replay` | none named | card and toolbar differ (05 §3 B6) | 03_BE §4.5; 05 §3, §12 | two replay targets on one screen | T | T closes: one resolver target execute_replay |

### (c) Product behaviour

| Id | Screen(s) | Question (≤ 25 words) | Options named in the source | What the hi-fi draws today (default) | Where | Impact if left open | Owner V1.1 | Status V1.1 |
|---|---|---|---|---|---|---|---|---|
| OD-1 | 01–06 agent panels | How does the agent authenticate? | user session · narrow delegated token · MCP | agent acts in the user's session; every gate is a user click | 03_BE §3 | ANX-01 policy gateway has no auth model | T (+Q) | V11 answers: Portal session; new delegation is Bobby |
| OD-2 | 00 `capability` | Order of opening routes for imported alphas, and contract v2? | bracket / stop-TP first · orders first | `PROFILE_NOT_OPENED` / `Delta built-in only` | 03_BE §3 | O01 stays closed | Q | Bobby decides |
| OD-3 | 00 `backlog`; 01–06 Library | Does an approved arithmetic helper set enter the grammar? | none named (whether) | grammar unchanged; Library `NOT_AVAILABLE` | 03_BE §3 | O02 stays OPTIONAL | Q | Bobby decides |
| OD-4 | 01–06 | Preview computed on the server or in the browser? | A · B (guide §2.2) | JS port over fixture bars, illustration only | 03_BE §3 | N07 worker location undecided | T | V11 answers: server-side preview in AI Native namespace |
| OD-5 | 01; 01–06 toolbar | Symbol / timeframe scope of the first version? | none named | 1h / 4h / 1d; BTCUSDT per OD-5, but VD-V50-01-1 makes every symbol E1-readable | 03_BE §3, §4.11 | data scope of release 1 undecided | T (+Q) | T closes E1 read scope from the catalog with ACL; execution scope stays Bobby admission |
| OD-6 | — | Who owns AI Native Loop on the backend (codex?) and frontend? | none named | not on screen | 03_BE §3 | hand-off has no named owner | T | V11 answers: T owns FE and domain BE; P bridge; Q upstream |
| VD-V32-X-1 (links VD-V50-01-2) | 01–06 | Switching alpha: open another alpha context, or rebind the same session? | open another workspace (recommended) · rebind the same session | another alpha context (picker footer) | 03_BE §4.5, §4.11 | switch semantics undefined | T | V11 answers: open another context, never retarget |
| VD-V31-06-1 | 06 | Does the pinned brief carry into a child draft? | none named (needs AN-BE-09 / AN-BE-05 carry-through) | 06 Context `brief not pinned`; 04 / 05 `pinned` | 03_BE §4.5; 06 §12 | brief may be lost across versions | T | T closes |
| VD-V40-06-3 | 06 | `capsule exported` is not a §19.3 label: add or reword? | add to the AN-BE-09 enum request (§5 item 4) · reword | `agent` / `recover` header chip, plain tone | 03_BE §4.6, §4.11 | chip label has no enum value | T | T closes |
| VD-V42-X-2 | 01 | Drawer `tools called 0` vs Context `1 tool round`? | keep both · reword one · align the counts | both drawn | 03_BE §3 | two counts read as a contradiction | T | T closes: keep both counts, label tool round vs business tool call |
| VD-V42-02-1 | 02 | Event-study forward-return cells on fixture bars? | keep `synthetic · not shown` · show the arithmetic with a synthetic label | `synthetic · not shown` | 03_BE §3 | — (illustration only) | T | T closes: real data at ANX-03, no synthetic metric shipped |
| VD-V44-02-1 | 02 | `example` thread pins `@selected-range #456 → #551` with no overlay drawn | draw the overlay in `example` · drop the chip | chip drawn, no overlay | 03_BE §3, §4.10 | pinned range invisible on the chart | T | T closes: example tweak is demo-only |

### (d) Accessibility

| Id | Screen(s) | Question (≤ 25 words) | Options named in the source | What the hi-fi draws today (default) | Where | Impact if left open | Owner V1.1 | Status V1.1 |
|---|---|---|---|---|---|---|---|---|
| VD-V43-X-2 | 01–06 | Draw the guide v0.4 §26.3 tablet layout? | none named | desktop 1680; 1280 / 1440 no overflow | 03_BE §3; 05_ACC §4 | tablet unspecified for FE | T | T closes |
| VD-V43-X-3 | 00–06 | Heading hierarchy when mounted? | proposal: shell `h1` = screen name, `h2` = pane titles | landmarks only; titles are spans | 03_BE §3 | no heading outline for screen readers | T (+Q) | T closes pane headings; shell h1 stays Bobby |
| VD-E6 | 03, 06 | Composer `Stop` has no `title` | none named | no `title` | 03_BE §4.4, §4.11 | unnamed tooltip on a control | T | T closes |
| VD-V50-P3-4 | 01–06 | Inline `data-reason` spans are not referenced by `aria-describedby` | accepted for the product shell (FE wires ids) | visible span only | 03_BE §4.11; 05_ACC §9.1 | FE task, not a Bobby call | T | T closes (already accepted for FE) |

### (e) Open hi-fi housekeeping (no owner call; listed so nothing is lost)

| Id | Open point | Where | Owner V1.1 | Status V1.1 |
|---|---|---|---|---|
| VD-V31-04-2 / VD-V31-05-3 | chart toolbar 39 px tall (kit `.btn` padding); open (implementation) | 03_BE §4.5 | T | T closes |
| E2-2 / VD-E7 | 00 backlog `SCREEN_DEPS` vs spec §7 AN-BE ids: add 05 to AN-BE-01 / 06 / 07, or accept | 03_BE §4.3, §4.4 | T | T closes: 00 backlog is a fixture view |
| E2-3 | 04 `retry_after_seconds · 412` without `illustrative` | 03_BE §4.3; 04 §12 | T | T closes |
| E2-5 | 03 `problems` identity line 16 px headroom (watch) | 03_BE §4.3 | T | T closes |
| E2-6 | 04 / 05 identity line shows `dr_0002 · 1.1.0 · DRAFT`, not the `av_` id (minor) | 03_BE §4.3 | T | T closes |
| VD-C8 / VD-E4 | release-v1.1 links 404 locally; verify on the release branch | 03_BE §4.4; 04 / 05 §12 | T | T closes: links via resolver, no release-v1.1 href |
| VD-F02-2 (rest) | `Reject`, `Yes · switch to Build`, `No` have no handler | 03_BE §4.5, §4.11 | T | T closes: handlers are implementation work |
| VD-F03-1 | `gate_result NOT_CHECKED` renders per gate as `NOT_RUN` | 03_BE §4.5 | T | T closes from native gate result |
| VD-F03-2 | real Gates-step labels need a portal Parse | 03_BE §4.5 | T | T closes from a real parse |
| VD-F05-5 | `Next:` says `open evidence`; open (html) | 03_BE §4.5; 05 §12 | T | T closes |
| VD-F06-3 (rest) | picker-only cold entry and `NOT_COMPUTED` diff not drawn | 03_BE §4.5; 06 §12 | T | T closes: cold entry REQUIRED_BY_V11 |
| VD-F06-4 | draft nodes need AN-BE-09 beside Attempt Lineage | 03_BE §4.5; 06 §12 | T | T closes |
| VD-V33-X-2 (rest) | backdrop click does not close Library on 03, 06 | 03_BE §4.5 | T | T closes |
| VD-A4 | confirm whether a package-A item A4 exists | 03_BE §4.2 | T | T closes: history check only |

### Counts and defaults

| Group | Rows | OWNER_DECISION / VISUAL_DECISION_REQUIRED | plain `open` / `watch` |
|---|---|---|---|
| (a) tokens / visual | 10 | 7 | 3 |
| (b) journey / descriptor | 9 | 1 | 8 |
| (c) product behaviour | 12 | 10 | 2 |
| (d) accessibility | 4 | 2 | 1 + 1 accepted FE (P3-4) |
| (e) housekeeping | 14 | 0 | 14 |
| **Total** | **49** | **20** | **28 + 1** |

V1.1 owners: T 42 · Q 7; status: T closes 35 · Bobby decides 7 · V11 answers 7. Source: `OWNERSHIP_AND_GAPS.md` §4b and §6.

If Bobby decides nothing, the hi-fi stands as drawn:
- (a): tokens unchanged, meaningful text off `ink-mute`; toolbar scrolls; 00 title 24 px; per-screen tones, `Focus` and docks; `E0 … E5` visible; codes on 00 `ladder`.
- (b): `requires_run true` on read / next, cold entry inside 05 / 06; no hub link or crumb step; release-v1.1 targets.
  - V1.1, group b: cold entry is required by V11 §16.3; `requires_run` moves to actions.
- (c): user-session agent; imported routes closed; no helpers; illustrative preview; BTCUSDT-first; owner unnamed; switch opens another context; brief not carried; `capsule exported` chip; both counts; `synthetic · not shown`; chip without overlay.
  - V1.1, group c: owner per V11 §2.1; OD-1, OD-4 and OD-6 are answered by V11 §13.1, §8.1 and §2.1.
- (d): desktop with P3 wraps; span titles; `Stop` untitled; visible reason spans.

## 4. codex index (package A)

V1.1 title: Backend index, owner T / P / Q per V1.1. The heading keeps its P4 wording as history. Read the column `What codex must deliver` as `What must be delivered`; who delivers is the column `Owner V1.1`, and `Category V1.1` follows V11 §15.4. Values come from `OWNERSHIP_AND_GAPS.md` §3 and §4a.

Rule: 03_BE §5, §7 (17)–(29), §4.11 CODEX rows, §4.5 `open (codex)` rows, 05_ACC §1 codex test groups. Superseded (§7 note): (2) → (19), (8) → (25), (12) → (28). ANX = first guide §24 phase whose Backend line needs it (runtime after →).

| Item | What codex must deliver (≤ 25 words) | Guide §11.2 family / §25.3 document | Screens / spec §7 rows that consume it | Blocks ANX | Source row | Owner V1.1 | Category V1.1 |
|---|---|---|---|---|---|---|---|
| Run cancel | cancel action or "not cancellable" flag | none (§14.1 progress) / QUANTBT_INTEGRATION | 04 §7 `cancel`; 01–06 `cancel run · NOT_AVAILABLE` | ANX-00 (inventory: cancel) | 03_BE §5 block 2 | T | T_IN_SCOPE |
| Picker list | versions plus workspace drafts `dr_*` | none (T02 adapter) / QUANTBT_INTEGRATION | 01 `Alpha picker`; 02 / 03 `Picker` | ANX-04 (source / draft APIs) | 03_BE §5; 04_PW §6 (5) | T | T_IN_SCOPE |
| Journey rev 6 | journey rev 6 (7 cards), target keys, registry `screen_ids` | `POST /navigation/resolve` (resolver part) / QUANTBT_INTEGRATION | `index.html`; every spec §7 `Navigation` | none in a Backend line (ANX-00 FE maps cards) | 03_BE §5; 04_PW §6 (1)–(3) | Q (+T) | Q_UPSTREAM_REQUEST |
| AN-BE-01…10 | none approved; mapped onto §6 rows T / N / O | via 03_BE §6 / all seven | every spec §7 `AN-BE` column | per §6 row | 03_BE §1, §5 | per §2 | per OWNERSHIP_AND_GAPS §2 |
| (1) Tools envelope | tool catalog, one envelope, usage receipt per call | `POST /sessions/{sid}/messages` / API_AND_TOOL | 01 `Send`; 02 `Turn`; Actions titles 01–06 | ANX-01 | 03_BE §5 v4.0 | T (+P) | T_IN_SCOPE |
| (3) Budget + exposure | budget read model, exposure ledger | no own family (N13, N17; via snapshot / `GET /profiles/{alpha_id}`) / ANALYSIS_AND_RESOURCE (+ AGENT_RAG_MEMORY) | Context `compute` / `model` / `exposure` 01–06; 06 `usage, exposure` | ANX-02 (exposure skeleton) → ANX-03 | 03_BE §5 v4.0 | T | T_IN_SCOPE |
| (4) Activity + controls (absorbs the v1 AN-BE-09 enum block) | Activity enum (§19.3, §19.5) and control effects | snapshot, events, `POST /tasks/{tid}/control` / STATE_AND_CONTEXT | 01 `Drafts; task controls`; 02 `Task control`; 04 / 06 controls | ANX-01 → ANX-06 (steer) | 03_BE §5 v1 block 1 + v4.0 (4) | T | T_IN_SCOPE |
| (5) Relations, profile, capsule | relations, research profile, capsule manifest | `GET /profiles/{alpha_id}`, `POST /observations`, `POST /decisions`, `POST /capsules/exports` / AGENT_RAG_MEMORY | 05 `observation …`; 06 `Profile`, `Capsule` | ANX-02 | 03_BE §5 v4.0 | T | T_IN_SCOPE |
| (6) ANX-00 baseline | baseline latency, usage, queue wait | none / ANALYSIS_AND_RESOURCE | usage rows 01–06; 00 `ladder` | ANX-00 | 03_BE §5 v4.0 | T | T_IN_SCOPE |
| (7) Error mapping | label → reason code, ran / not ran, next action | cross-cutting (§11.6) / API_AND_TOOL | 01–06 `recover`; 00 `errors` | ANX-00 (exit gate: error per operation) | 03_BE §5 v4.1 | T | T_IN_SCOPE |
| (9) Estimate vs usage | estimate vs usage receipt, timeout, `next_cursor`, rerun revision | `POST /analyses`, `GET /analyses/{aid}` / ANALYSIS_AND_RESOURCE | 01 `Analyze this`; 02 `Analysis`; 04 Budget summary | ANX-03 | 03_BE §5 v4.1 | T | T_IN_SCOPE |
| (10) Comparability diff | code plus differs / same / confounded-by | `POST /experiments/{eid}/plans`, `GET /experiments/{eid}` / EXPERIMENT_ADMISSION | 03 `Comparability, prepare` | ANX-06 | 03_BE §5 v4.1 | T | T_IN_SCOPE |
| (11) Decisions, strengths, capsule policy | decision supersedes, strengths, redaction count | `POST /decisions`, `/decisions/{id}/accept`, `POST /capsules/exports` / AGENT_RAG_MEMORY | 06 `Observation / assessment / decision`, `Capsule` | ANX-07 | 03_BE §5 v4.1 | T | T_IN_SCOPE |
| (13) Audit rows | tool calls, approvals, transitions, turns | via snapshot / events (no dedicated family) / API_AND_TOOL | Details drawer 01–06 | ANX-01 | 03_BE §5 v4.2 | T | T_IN_SCOPE |
| (14) Binding object | one typed binding object per task / artifact | `POST /market-context/resolve` + snapshot / STATE_AND_CONTEXT | drawer `binding` 01–06; 01 / 02 `Data` | ANX-03 | 03_BE §5 v4.2 | T | T_IN_SCOPE |
| (15) Event study + context pack | context pack layers, event study with censoring | `GET /market-context/{ref}/bars`, `POST …/episodes` / ANALYSIS_AND_RESOURCE | 02 `Data`, `Analysis` | ANX-03 | 03_BE §5 v4.2 | T | T_IN_SCOPE |
| (16) Confounded diff + evidence state | `moved` / `unresolved`; evidence state | `GET /experiments/{eid}`, `GET /profiles/{alpha_id}` / EXPERIMENT_ADMISSION (+ AGENT_RAG_MEMORY) | 04 / 05 `recover`; 06 drawer | ANX-02 → ANX-06 | 03_BE §5 v4.2 | T | T_IN_SCOPE |
| (17) State and context contract | ids, unions, snapshot, selectors, invalidation, typed absence | sessions families / STATE_AND_CONTEXT | every spec §4, §6; `open / resume` rows | ANX-00 → ANX-01 | 03_BE §7 | T | T_IN_SCOPE |
| (18) API and tool contract | operations, envelopes, binding per tool, ACL, source read | all 34 families / API_AND_TOOL | every spec §5, §7 | ANX-00 → ANX-01 | 03_BE §7 | T (+P) | T_IN_SCOPE |
| (19) Experiment admission (supersedes (2)) | compiler, approval / permit, dispatch, reconcile, one door | experiments, approvals, remaining-plan, commands / EXPERIMENT_ADMISSION | 03 `Comparability, prepare`; 04 `prepare` … `remaining work` | ANX-00 → ANX-05 | 03_BE §7 | T (+Q) | T_IN_SCOPE |
| (20) QuantBT integration | §14.1 mapping, entry actions, deep link / return | `POST /authoring/registrations`, `POST /navigation/resolve` / QUANTBT_INTEGRATION | every spec §7, §10; 04_PW §8 | ANX-00 (inventory) → ANX-04 | 03_BE §7 | T (+Q) | T_IN_SCOPE |
| (21) Analysis and resource policy | runtimes, sandbox, candle reader, fairness, metrics, egress | analyses, market-context / ANALYSIS_AND_RESOURCE | 01 `Analyze this`; 02 `Analysis`; 04 quota | ANX-00 (resource paths) → ANX-03 | 03_BE §7 | T (+Q) | T_IN_SCOPE |
| (22) Agent, RAG, memory policy | context builder, provider adapter, retrieval, memory, exposure | reviews, profiles, observations, assessments, decisions, capsules / AGENT_RAG_MEMORY | 05 `review`; 06 `Profile`, `Capsule` | ANX-00 → ANX-01 / ANX-02 | 03_BE §7 | T (+P) | T_IN_SCOPE |
| (23) Acceptance and runbook | test matrices, slices, ANX reports, flags, rollback, DoD | none / ACCEPTANCE_AND_RUNBOOK | every spec §11; 01_IA §20 | ANX-00 (tests) → ANX-09 (runbook) | 03_BE §7 | T | T_IN_SCOPE |
| (24) G1 source read | read-only source endpoint with workspace / version ACL | §11.2 note only / API_AND_TOOL | 06 `Child draft, proposals, source read`; Source tab 01–06 | ANX-00 → ANX-04 | 03_BE §7 | Q | Q_UPSTREAM_REQUEST |
| (25) G2 command dedupe (supersedes (8)) | idempotent command key, atomic dedupe, lookup at the run authority | `GET /commands/{cid}`, `POST …/reconcile` / EXPERIMENT_ADMISSION | 04 `dispatch`, `reconcile` | ANX-00 → ANX-05 | 03_BE §7 | Q | Q_UPSTREAM_REQUEST |
| (26) G3 shared admission | one admission for manual and AI work; typed quota states | none (N17 module) / ANALYSIS_AND_RESOURCE (+ EXPERIMENT_ADMISSION) | 04 quota; Context `compute` | ANX-03 → ANX-05 | 03_BE §7 | Q | Q_UPSTREAM_REQUEST |
| (27) G4 navigation (covers the 04_PW §6 v5.0 bullet) | allowlisted resolver, `return_context_ref`, card ≠ action flags | `POST /navigation/resolve` / QUANTBT_INTEGRATION | every spec §7 navigation / §10 | none in a Backend line (FE ANX-00, ANX-09) | 03_BE §7; 04_PW §6 | T (+Q) | T_IN_SCOPE |
| (28) G5 evidence read (supersedes (12)) | evidence bound to run, lane, revision, window; C06 values | none (§14.1 baseline) / QUANTBT_INTEGRATION | 05 `evidence`; 06 `Evidence read for the decision` | ANX-02 | 03_BE §7 | T (+Q) | T_IN_SCOPE |
| (29) Contract fixtures | the 16 §27.10 fixtures with UXB links | none / ACCEPTANCE_AND_RUNBOOK | every spec §11 evidence | ANX-00 (artifacts) | 03_BE §7 | T | T_IN_SCOPE |
| VD-V50-00-1 | landing read model (in (18)) | none / API_AND_TOOL | 00 `Sessions, jobs, approvals, resume refs` | ANX-01 | 03_BE §4.11 | T | T_IN_SCOPE |
| VD-V50-01-1 | E1 read vs imported execution split (in (20)) | `POST /market-context/resolve` / QUANTBT_INTEGRATION | 01 `Data choice, candles` | ANX-03 | 03_BE §4.11 | T (+Q) | T_IN_SCOPE |
| VD-V50-01-3 | Save brief, versioned, CAS (in (18)) | none / API_AND_TOOL | 01 §5 Save brief | ANX-01 | 03_BE §4.11 | T | T_IN_SCOPE |
| VD-V50-03-6 | native semver reasons (in (20)) | `POST /authoring/registrations` / QUANTBT_INTEGRATION | 03 `Register` | ANX-04 | 03_BE §4.11 | Q (+T) | Q_UPSTREAM_REQUEST |
| VD-V50-04-1 | counts for non-run nodes (in (19)) | `POST /experiments/{eid}/plans` / EXPERIMENT_ADMISSION | 04 `experiment read` | ANX-06 | 03_BE §4.11 | T | T_IN_SCOPE |
| VD-V50-04-2 | remaining-work action-id naming (in (19)) | `POST /experiments/{eid}/remaining-plan` / EXPERIMENT_ADMISSION | 04 `remaining work` | ANX-06 | 03_BE §4.11 | T | T_IN_SCOPE |
| VD-V50-04-4 | reason codes beyond C05 (carried in (18)) | cross-cutting (C05) / API_AND_TOOL | 04 `dispatch`, `reconcile` | ANX-05 | 03_BE §4.11 | T (+Q) | T_IN_SCOPE |
| VD-V50-X-11 (codex part) | descriptor flags (in (20), (27)) | `POST /navigation/resolve` / QUANTBT_INTEGRATION | `index.html`; 05 / 06 `navigation` | none in a Backend line | 03_BE §3, §4.11 | Q (+T) | Q_UPSTREAM_REQUEST |
| VD-F00-3 | route chip needs `target_fragment view=capability` | `POST /navigation/resolve` / QUANTBT_INTEGRATION | 01 `Route chip`; 00 `Capability` | none in a Backend line | 03_BE §4.5 | T | T_IN_SCOPE |
| VD-F00-4 | Atlas endpoint id once scanned (VD-V50-00-5) | none (§6 X01 baseline) / QUANTBT_INTEGRATION | 00 `Capability`; 03 `Runtime pack` | ANX-00 (inventory) | 03_BE §4.5, §4.11 | T | T_IN_SCOPE |
| VD-F05-1 | run-bound Evidence Hub deep link | `POST /navigation/resolve` / QUANTBT_INTEGRATION | 05 `navigation` | none in a Backend line | 03_BE §4.5 | T (+Q) | T_IN_SCOPE |
| VD-F05-4 | typed-absence vocabulary (narrowed, §11.6) | cross-cutting (§11.6) / STATE_AND_CONTEXT | 05 `evidence` | ANX-00 | 03_BE §4.5, §4.11 | T (+Q) | T_IN_SCOPE |
| VD-V31-C-2 | Plots units vocabulary (`ratio` / `notional`), with AN-BE-07 | `POST /previews` / API_AND_TOOL | 04 / 05 `chart preview`, `chart` | ANX-04 | 03_BE §4.5 | T | T_IN_SCOPE |
| NAH §23.2 | 1 test (T012) | n/a / ACCEPTANCE_AND_RUNBOOK | 00, 04 | ANX-01 (Tests line) | 05_ACC §1 | T | T_IN_SCOPE |
| NAH §23.3 | 5 tests (T018, T027–T030) | n/a / ACCEPTANCE_AND_RUNBOOK | 02, 03, 05 | ANX-03 (Tests line) | 05_ACC §1 | T | T_IN_SCOPE |
| NAH §23.4 | 7 tests (T033, T034, T040–T043, T047) | n/a / ACCEPTANCE_AND_RUNBOOK | 02, 04 | ANX-00 (Tests line) | 05_ACC §1 | T (+Q) | T_IN_SCOPE |
| NAH §23.5 | 5 tests (T051–T055) | n/a / ACCEPTANCE_AND_RUNBOOK | 04 | ANX-01 (Tests line) | 05_ACC §1 | T (+P) | T_IN_SCOPE |
| NAH §23.6 | 4 tests (T071, T074, T077, T078) | n/a / ACCEPTANCE_AND_RUNBOOK | 00, 02, 03, 05, 06 | ANX-02 (Tests line) | 05_ACC §1 | T | T_IN_SCOPE |
| NAH §23.7 | 8 tests: 6 codex (T085, T091–T093, T095, T096) + 2 codex, QA (T099, T100) | n/a / ACCEPTANCE_AND_RUNBOOK | 00–06 | ANX-01 (Tests line) | 05_ACC §1 | T (+Q) | T_IN_SCOPE |

### Counts

- Rows: 49 = 4 §5 blocks (cancel, picker, journey, AN-BE) + 13 numbered §5 items + 13 §7 items + 8 §4.11 CODEX rows + 5 older `open (codex)` rows + 6 test groups. Superseded and not rowed: (2), (8), (12). Merged: the v1 AN-BE-09 enum block into (4).
- NOT_APPLICABLE_HIFI owned by codex: 30 tests (28 codex + 2 codex, QA); infra's 5 (T086–T090) are not codex and not rowed.
- By §25.3 document (primary): STATE_AND_CONTEXT 4 · API_AND_TOOL 9 · EXPERIMENT_ADMISSION 6 · QUANTBT_INTEGRATION 12 · ANALYSIS_AND_RESOURCE 6 · AGENT_RAG_MEMORY 3 · ACCEPTANCE_AND_RUNBOOK 8 · cross-document 1 (AN-BE row).
- No §11.2 family at all: run cancel, picker list, (6), (7), (23), (24) (§11.2 note only), (26), (28), (29), VD-V50-00-1, VD-V50-01-3, VD-V50-04-4, VD-F00-4, VD-F05-4. No own family, served through another: (3), (13).
- V1.1 owners: T 42 · Q 6 · per §2 1; Bobby decides 5. Source: `OWNERSHIP_AND_GAPS.md` §4a and §6.

## 5. ANX-00…09 map: what the hi-fi hands each phase (package B)

Baseline: commit `7fb74ee` (v5.0 P3). Sources: guide v1.1 §24 (lines 1649–1826); `05_ACCEPTANCE.md` §1 (UXB table), §3 (VS journeys), §7; `03_BACKEND_DEPENDENCIES.md` §3, §4.11, §7; `01_IA_AND_WIRING.md` §20 (CL rows); seven specs §3–§11.

Method: frontend items = the Frontend line split at commas / semicolons; **drawn** = CL row (`01_IA` §20) or spec rows MATCHES / `yes`; partial and docs-only counted apart. UXB counts = per-id status of `05_ACCEPTANCE.md` §1 expanded by python (`work/p4/b_count.py`); NA = NOT_APPLICABLE_HIFI. Decisions = CODEX / OWNER ids of `03_BE` §4.11, plus §3 OD-n where plainly needed. Backend request = `03_BE` §7 items (17)–(29). Nothing is PASS; the hi-fi stops at MOCKED (guide §24.1, §26.5).


### ANX-00 — baseline and implementation contracts

Frontend: «sửa RV45-01…06; chuẩn hóa Part A/B thành Current behavior; map route/card/action requirements; chốt focus-chat interaction.»
Tests: «schema/fixture checks cho T001–015, T023, T031–034, T064 ở mức contract; runtime inventory có receipts thực.»

| Hi-fi input | Where | Status |
|---|---|---|
| RV45-01…06 fixes | `05_ACCEPTANCE.md` §2; CL-30, CL-02, CL-36, CL-21, CL-24, CL-25, CL-33 | partial (RV45-03, -04, -05 partial) |
| Part A/B → Current behavior | every spec §3 (00–06) | docs, delivered P1 `4ff46cc` |
| Route / card / action map | `01_IA` §16, §18, §19; `04_PORTAL_WIRING.md` §8; every spec §5, §10 | partial (CL-45 yes, CL-46 partial) |
| Focus-chat interaction | CL-09; 01-A09, 02-A08, 05-A06, 06-A15 | MOCKED (VD-V50-X-5) |
| State axes / projection | `01_IA` §17; every spec §4; 00-A07, 02-A11, 03-A07, 04-A08, 05-A08, 06-A14 | MOCKED within each fixture scope |
| Fixture views | all 40 (00 ×7, 01 ×4, 02 ×7, 03 ×5, 04 ×6, 05 ×5, 06 ×6) | drawn, fixture only |
| UXB ids (21) | MOCKED 8 (T003, T006, T008, T013, T023, T031, T032, T064) · MOCK_PARTIAL 8 · MOCK_ABSENT 2 (T002, T009) · NA 3 (T012, T033, T034) | — |
| VS journeys | none named | — |
| Decisions | VD-V50-X-11 (OWNER + CODEX); VD-V50-00-1, 01-1, 01-3, 03-6, 04-1, 04-2, 04-4 (CODEX); OD-6 (§3) | open · **V1.1:** owners X-11 T (+Q), descriptor patch Q · 00-1 T · 01-1 T (+Q) · 01-3 T · 03-6 Q (+T) · 04-1 T · 04-2 T · 04-4 T (+Q) · OD-6 T, answered by V11 §2.1 |
| Backend request | (17), (18), (19), (20), (23), (24), (25), (26), (29) | CODEX · **V1.1:** owners (17) T · (18) T (+P) · (19) T (+Q) · (20) T (+Q) · (23) T · (24) Q · (25) Q · (26) Q · (29) T |

Hi-fi gives: 1 of 4 frontend items drawn (MOCKED), plus 2 partial and 1 docs item. The phase cannot start on hi-fi evidence alone, because its exit gate needs a runtime inventory with real receipts and T-owned AI Native schemas and Bobby-owned producer contracts, and the C01–C08 shapes are illustrative only. Note: the ANX-00 Tests line is contract-level (schema / fixture checks); the hi-fi MOCKED counts above are presentation evidence only and are not contract evidence.

### ANX-01 — session / task state, chat runtime, base permissions

Frontend: «unified stores/components, cold entry, Ask/Build, focus composer, ActionAffordance, Activity/Context, primary retry/reconnect.»
Tests: «T001, T005–015, T029–030, T051–054, T056–057, T059, T093–097.»

| Hi-fi input | Where | Status |
|---|---|---|
| Unified stores (one projection) | CL-30; header chip = last Activity row (VD-V50-X-3); `05_ACCEPTANCE.md` §7 State | partial (04 pinned panel ABSENT, 04-A08) |
| Cold entry | CL-01; 00 `landing` / `empty`, 01 `empty`, 02 `study`, 06 `source`; 01-A02, 02-A07 | partial (cold entry on 4 of 7 screens, §7.1) |
| Ask / Build | `01_IA` §10; 02 `proposal` `Build` + `Send` (VS-B B1) | MOCKED |
| Focus composer | CL-09; Expand dialog `Back to layout` 01–06 | MOCKED |
| ActionAffordance | `01_IA` §18; every spec §5; Actions popover with inline reasons (VD-V50-X-2, X-8); 01-T16 | MOCKED (`aria-describedby` 0: VD-V50-P3-4) |
| Activity / Context | 01-T15, 01-T23, 02-T14, 03-T21; `aria-live="polite"` 01–06 | MOCKED |
| Primary retry / reconnect | CL-10; 01 `recover` `provider unavailable`; 01-A10 | partial (T057 after-tool and Retry turn not drawn) |
| Spec sections | 00 §3, §6; 01 §3–§5, §9; every spec §4 | — |
| Fixture views | 00 `landing`, `empty`; 01 `empty`, `agent`, `recover`; 02 `study` | drawn |
| Acceptance rows | 01-A02, 01-A06, 01-A09…01-A14, 01-T35, 02-A07, 02-A08, 00-A03, 04-A07, 04-A19, 04-A20 | mixed (A03, A07, A11–A14, A19 ABSENT) |
| UXB ids (26) | MOCKED 4 (T006, T008, T013, T056) · MOCK_PARTIAL 7 · MOCK_ABSENT 5 (T009, T057, T059, T094, T097) · NA 10 (T012, T029, T030, T051–T054, T093, T095, T096) | — |
| VS journeys | none named (T056 / T057 are VS-F steps F4 / F5) | — |
| Decisions | VD-V50-00-1, VD-V50-01-3 (CODEX); OD-1 (§3) | open · **V1.1:** owners 00-1 T · 01-3 T · OD-1 T (+Q), answered by V11 §13.1 |
| Backend request | (17), (18), (22) | CODEX · **V1.1:** owners (17) T · (18) T (+P) · (22) T (+P) |

Hi-fi gives: 4 of 7 frontend items drawn (MOCKED), plus 3 partial. The phase cannot start on hi-fi evidence alone, because session, snapshot, SSE and idempotency are Postgres / stream assertions (10 of 26 ids NA) and no session store or provider adapter exists.

### ANX-02 — evidence RAG, lineage, research profile

Frontend: «source chips/details, readout pending vs available, evidence refs mở được; profile/candidate invariants editable theo quyền.»
Tests: «T061–076, T080, T092, T095; thêm direct entry từ real evidence để chứng minh mapping.»

| Hi-fi input | Where | Status |
|---|---|---|
| Source chips / details | Details drawer 01–06 (01-T24, 03-T30, 05-T11, 06-T10); context chips `@run` `@hypothesis` | MOCKED |
| Readout pending vs available | CL-34, CL-35; 05 `historical` `PENDING_RUN_EVIDENCE` vs 05 `available` | MOCKED |
| Evidence refs openable | 05 `Open in Evidence Hub` (05-T02, VS-E E9) | partial (404 locally; no run / lane / revision passed) |
| Profile / invariants editable by permission | 01 brief `keep unchanged`, `Edit brief`; 06 Context `invariants` | partial (01-A08 Save brief CAS ABSENT; edit-by-permission not drawn) |
| Spec sections | 05 §4, §6, §7; 06 §4, §6 | — |
| Fixture views | 05 `historical`, `available`, `current-source`; 06 `agent`, `lineage` | drawn |
| Acceptance rows | 05-A01…05-A03, 05-A11…05-A17, 06-A03, 06-A04, 06-A08…06-A12, 00-A04 | mixed (05-A16, 06-A08, 06-A09, 06-A11, 00-A04 ABSENT) |
| UXB ids (19) | MOCKED 8 (T062, T064, T067, T068, T069, T072, T075, T076) · MOCK_PARTIAL 2 (T061, T080) · MOCK_ABSENT 5 (T063, T065, T066, T070, T073) · NA 4 (T071, T074, T092, T095) | — |
| VS journeys | none named; "direct entry from real evidence" is closest to VS-E (2 of 12 MOCKED) | — |
| Decisions | VD-V50-X-11 (OWNER + CODEX: `ai-native-read` cold entry) | open · **V1.1:** owners X-11 T (+Q), descriptor patch Q |
| Backend request | (20), (22), (28) | CODEX · **V1.1:** owners (20) T (+Q) · (22) T (+P) · (28) T (+Q) |

Hi-fi gives: 2 of 4 frontend items drawn (MOCKED), plus 2 partial. The phase cannot start on hi-fi evidence alone, because its exit gate needs one real evidence chain, and retrieval ACL / cutoff (T074) and profile CAS (T071) are backend assertions.

### ANX-03 — Data / Candle Reader and bounded Analysis Scratchpad

Frontend: «analysis code/table/plot details, progress/error/rerun; data context resolver; chat-with-results ngay trong focus.»
Tests: «T002–004, T027–030, T078–079, T086–092; VS-A thực với data read phù hợp.»

| Hi-fi input | Where | Status |
|---|---|---|
| Analysis code / table / plot details | 02 `agent` `an_0007` Expand code, context pack, event study (02-T13, 02-T16, 02-T23…T29); CL-05 | MOCKED |
| Progress / error / rerun | 02 `recover` timed out, truncated, `Rerun · same binding` (02-T18…T22); CL-04 | MOCKED (in copy) |
| Data context resolver | 01 Choose data card (01-T03, 01-T33); 02 snapshot `fixture-600 · seed 20261008`; CL-45 | MOCKED (assumption: VD-V50-01-1) |
| Chat with results in focus | CL-09; 02-A08 | MOCKED |
| Spec sections | 01 §5, §6; 02 §3, §5, §6, §9 | — |
| Fixture views | 01 `empty` (+ data picked); 02 `study`, `agent`, `recover`, `ask-region` | drawn |
| Acceptance rows | 01-A01, 01-A03, 01-A15, 02-A04…02-A06, 02-A19, 02-A21, 02-A22, 02-A25, 02-A26, 04-A22, 04-T13 | mixed (01-A03, 02-A04, 02-A06, 02-A19, 02-A21, 04-A22 ABSENT) |
| UXB ids (16) | MOCKED 2 (T003, T079) · MOCK_PARTIAL 1 (T004) · MOCK_ABSENT 1 (T002) · NA 12 (T027–T030, T078, T086–T092) | — |
| VS journeys | VS-A: 9 of 11 steps MOCKED (A5 partial: `Analyze this` on 01 is a noop; A6 scope approval ABSENT) | — |
| Decisions | VD-V50-01-1 (CODEX); OD-5 (§3) | open · **V1.1:** owners 01-1 T (+Q) · OD-5 T (+Q) |
| Backend request | (18), (21), (26) | CODEX · **V1.1:** owners (18) T (+P) · (21) T (+Q) · (26) Q |

Hi-fi gives: 4 of 4 frontend items drawn (MOCKED). The phase cannot start on hi-fi evidence alone, because 12 of its 16 ids are sandbox / resource / loader assertions (infra, codex), and VS-A needs real data and a memory measurement.

### ANX-04 — authoring, preview, causal validation

Frontend: «full editable source/diff/problems; Apply/Reject/Undo; stale last-good preview; creative chart adapter slice và source↔plot linking.»
Tests: «T016–030, T077–078, T081–085; constrained `vol_len=slow` parity trong scope khai.»

| Hi-fi input | Where | Status |
|---|---|---|
| Editable source / diff / problems | 02 `Review diff` (02-T04); 03 `problems` (03-T08); CL-47 | partial (the Source tab renders an in-file fixture string) |
| Apply / Reject / Undo | CL-14; 02-T03, 02-A15 (`dr_0005`) | partial (Reject has no handler: VD-F02-2; 02-A14 CAS ABSENT) |
| Stale last-good preview | 02 `applied` `pv_0002` running with `pv_0001` kept (02-T33); 03 `stale · from dr_0002` | partial (preview failure ABSENT, 02 §8.3) |
| Chart adapter + source↔plot linking | CL-15, CL-16; 03 Plots `close[:-1]` (03-A21) | partial (02-A23 DIVERGES; 02-A20, 02-A24 ABSENT) |
| Spec sections | 02 §3, §5, §6, §8.1; 03 §3, §5, §6 | — |
| Fixture views | 02 `proposal`, `applied`, `example`; 03 `clean`, `problems`, `agent`, `recover` | drawn |
| Acceptance rows | 02-A01, 02-A13…02-A18, 02-A20, 02-A23, 02-A24; 03-A01, 03-A09…03-A18, 03-A20, 03-A21 | mixed |
| UXB ids (22) | MOCKED 4 (T016, T019, T020, T023) · MOCK_PARTIAL 4 (T017, T021, T024, T082) · MOCK_ABSENT 6 (T022, T025, T026, T081, T083, T084) · NA 8 (T018, T027–T030, T077, T078, T085) | — |
| VS journeys | none named; `vol_len = slow` parity is VS-B B4 (`vt_0001` MOCKED) | — |
| Decisions | VD-V50-03-6 (CODEX); OD-4, OD-3 (§3) | open · **V1.1:** owners 03-6 Q (+T) · OD-4 T, answered by V11 §8.1 · OD-3 Q |
| Backend request | (18), (20), (21), (24) | CODEX · **V1.1:** owners (18) T (+P) · (20) T (+Q) · (21) T (+Q) · (24) Q |

Hi-fi gives: 0 of 4 frontend items drawn (MOCKED), plus 4 partial. The phase cannot start on hi-fi evidence alone, because the preview is a JS port over fixture bars (OD-4 open, 02-A23 DIVERGES) and gate / parity receipts must bind exact bytes through gate G1.

### ANX-05 — Quick QuantBT Probe with real admission

Frontend: «Prepare/Register/Approve rõ thứ tự; Review setup handoff; `run exists / evidence pending` states; safe reconcile.»
Tests: «T022–024, T031–034, T040–049, T059–068, T099; VS-B và crash subset VS-C.»

| Hi-fi input | Where | Status |
|---|---|---|
| Prepare / Register / Approve order | VD-V50-03-1; 03 `Check candidate` → `Review registration` → `Register DRAFT` → `Prepare experiment`; 04 `Approve & run` (VS-B B5–B8) | MOCKED |
| Review setup handoff | 03 `registered` → 04 `review` (03-A04, VS-B B7) | partial (04-A06 ABSENT; UXB-T007 MOCK_PARTIAL) |
| Run exists / evidence pending | 04 `intent` (`202 · dispatch intent · not a run`) vs `running`; 05 `historical`; 04-A02, 05-A11 | MOCKED (04-A21 partial) |
| Safe reconcile | 04 `recover` story (04-A03); CL-25 | partial (04-A15 partial; 04-A14 ABSENT) |
| Spec sections | 03 §5, §10; 04 §3–§5, §9; 05 §6 | — |
| Fixture views | 03 `registered`; 04 `review`, `intent`, `running`, `quota`; 05 `historical` | drawn |
| Acceptance rows | 03-A13…03-A16, 03-A22, 03-T42, 04-A01…04-A03, 04-A06, 04-A10, 04-A11, 04-A14…04-A17, 04-A20, 04-A21, 04-A23, 05-A11…05-A14 | mixed |
| UXB ids (28) | MOCKED 11 (T023, T031, T032, T044, T046, T049, T060, T062, T064, T067, T068) · MOCK_PARTIAL 4 (T024, T045, T048, T061) · MOCK_ABSENT 5 (T022, T059, T063, T065, T066) · NA 8 (T033, T034, T040–T043, T047, T099) | — |
| VS journeys | VS-B 9 of 10 MOCKED (B3 partial); VS-C crash subset C3–C5 MOCKED (C4 as a story) | — |
| Decisions | VD-V50-03-6, 04-1, 04-2, 04-4 (CODEX) | open · **V1.1:** owners 03-6 Q (+T) · 04-1 T · 04-2 T · 04-4 T (+Q) |
| Backend request | (19), (20), (25), (26), (28) | CODEX · **V1.1:** owners (19) T (+Q) · (20) T (+Q) · (25) Q · (26) Q · (28) T (+Q) |

Hi-fi gives: 2 of 4 frontend items drawn (MOCKED), plus 2 partial. The phase cannot start on hi-fi evidence alone, because its exit gate requires authority-level dedupe and lookup (gate G2, item 25) and a real canonical run. In the hi-fi, reconcile is only a story.

### ANX-06 — mini batch, comparability, fairness, steering

Frontend: «node selection/counts/attention list; user xem run này nhưng thảo luận source khác có scope rõ; re-approve remaining action đúng.»
Tests: «T035–050, T055, T060, T080, T088–092; full VS-C với concurrent manual job.»

| Hi-fi input | Where | Status |
|---|---|---|
| Node selection / counts / attention list | 04 `planned 6 · reused 2 · admitted 1 · not started 3 · skipped 0` (04-A13); dock `A w1 · node 3 of 6` | partial (04 pinned panel ABSENT, 04-A08 split; no attention list) |
| View one run, discuss another source with explicit scope | 05 `recover` `Pinned to run run_p17_probe_7f2a · A w1` (05-A08) | partial (`Pinned to` 0 hits on 04; UXB-T014 MOCK_PARTIAL) |
| Re-approve remaining action | 04 `Review remaining work`, `Run the rest` disabled `APPROVAL_EXPIRED` (04-A17) | MOCKED (title only; no handler, VS-C C9) |
| Spec sections | 04 §3–§6, §9; 05 §6 | — |
| Fixture views | 04 `agent`, `recover`, `quota`; 05 `recover` | drawn |
| Acceptance rows | 03-A19, 04-A08, 04-A12…04-A14, 04-A16…04-A18, 04-A20, 04-A22, 04-A23, 04-T13, 05-A04, 05-A08, 05-A17, 06-A11 | mixed (04-A12, 04-A14, 04-A18, 04-A22, 06-A11 ABSENT) |
| UXB ids (24) | MOCKED 5 (T039, T044, T046, T049, T060) · MOCK_PARTIAL 4 (T036, T045, T048, T080) · MOCK_ABSENT 4 (T035, T037, T038, T050) · NA 11 (T040–T043, T047, T055, T088–T092) | — |
| VS journeys | VS-C 8 of 10 MOCKED (C9 partial, C10 events across reconnect ABSENT); the concurrent manual job is not drawn | — |
| Decisions | VD-V50-04-1, 04-2, 04-4 (CODEX) | open · **V1.1:** owners 04-1 T · 04-2 T · 04-4 T (+Q) |
| Backend request | (18), (19), (25), (26) | CODEX · **V1.1:** owners (18) T (+P) · (19) T (+Q) · (25) Q · (26) Q |

Hi-fi gives: 1 of 3 frontend items drawn (MOCKED), plus 2 partial. The phase cannot start on hi-fi evidence alone, because reuse, fair queue and lease / fence are Postgres / scheduler assertions, and near-match reuse and reuse-unavailable are not drawn (04-A12).

### ANX-07 — diagnosis, readout, next-version loop

Frontend: «complete readout có dữ liệu, not-just-pending; comparison limits; accept/reject decision; post-register child và direct-to-verify; focus chat hỏi tiếp.»
Tests: «T006–011, T058, T061–080, T095; VS-D/VS-E/VS-G.»

| Hi-fi input | Where | Status |
|---|---|---|
| Complete readout | CL-34; 05 `available` (VD-V50-05-1) | MOCKED (`<value>` placeholders) |
| Comparison limits | 05 `limits` `1 trial · 1 window · no OOS claim`; `pair … CONFOUNDED`; 05-A03, 05-A04 | MOCKED |
| Accept / reject decision | 06 `Accept decision`, `Reject`, `Deprioritize with a reason` (06-A03) | partial (noop; accepted state not drawn, 06-A08; CAS 06-A09 ABSENT) |
| Post-register child and direct-to-verify | 06 `registered` → `Prepare next experiment` (06-A05, 06-T13); CL-40 | partial (link opens the 1.1.0 fixture of 04, VS-D D12) |
| Focus chat follow-up | CL-09; 05-A06, 06-A15 | MOCKED |
| Spec sections | 05 §3–§6; 06 §3–§6, §10 | — |
| Fixture views | 05 `available`, `agent`, `recover`; 06 `agent`, `recover`, `lineage`, `diff`, `registered`, `source` | drawn |
| Acceptance rows | 05-A03, 05-A10, 05-A15, 05-A18, 05-A19, 06-A01…06-A18, 00-A08 | mixed |
| UXB ids (28) | MOCKED 12 (T006, T008, T058, T062, T064, T067, T068, T069, T072, T075, T076, T079) · MOCK_PARTIAL 5 (T007, T010, T011, T061, T080) · MOCK_ABSENT 6 (T009, T063, T065, T066, T070, T073) · NA 5 (T071, T074, T077, T078, T095) | — |
| VS journeys | VS-D 8 of 12 · VS-E 2 of 12 (entry actions DOCS_ONLY, `04_PORTAL_WIRING.md` §8.4) · VS-G 2 of 5 | — |
| Decisions | VD-V50-X-11 (OWNER + CODEX: `ai-native-next` cold entry) | open · **V1.1:** owners X-11 T (+Q), descriptor patch Q |
| Backend request | (22), (27), (28) | CODEX · **V1.1:** owners (22) T (+P) · (27) T (+Q) · (28) T (+Q) |

Hi-fi gives: 3 of 5 frontend items drawn (MOCKED), plus 2 partial. The phase cannot start on hi-fi evidence alone, because readout values are placeholders and the exit gate needs a real data-backed conclusion. The VS-E entry actions and Back return context are also not drawn.

### ANX-08 — multi-provider and optional integrations

Frontend: «provider capability/error/consent state; không hiển thị switch khả dụng khi policy chưa cho; external context provenance.»
Tests: «T056–058, T074–076, T093–097; connector tests cho phần thực sự enabled.»

| Hi-fi input | Where | Status |
|---|---|---|
| Provider capability / error / consent | 01 `recover` `provider unavailable` (01-A10); 05 `recover` `Retry review` (05-A10) | partial (egress consent ABSENT, 01-A11) |
| No available switch without policy | 06 `Switch provider` disabled `admitted providers only · policy decided by admin` (CL-56) | MOCKED |
| External context provenance | 04 drawer `grant` `NOT_GRANTED`, `delegated research` `NOT_ENABLED` (CL-55) | partial (typed absence only) |
| Spec sections | 01 §9; 04 §6; 05 §5; 06 §5 | — |
| Fixture views | 01 `recover`; 05 `recover`; 06 any view | drawn |
| Acceptance rows | 01-A10, 01-A11, 01-T35, 02-T37, 02-A27, 05-A10, 05-A16, 05-A20, 06-A04, 06-A12, 00-A09 | mixed |
| UXB ids (11) | MOCKED 4 (T056, T058, T075, T076) · MOCK_PARTIAL 0 · MOCK_ABSENT 3 (T057, T094, T097) · NA 4 (T074, T093, T095, T096) | — |
| VS journeys | none named (VS-F 4 of 7 is the nearest) | — |
| Decisions | OD-1 (§3) | open · **V1.1:** owners OD-1 T (+Q), answered by V11 §13.1 |
| Backend request | (18), (21), (22) | CODEX · **V1.1:** owners (18) T (+P) · (21) T (+Q) · (22) T (+P) |

Hi-fi gives: 1 of 3 frontend items drawn (MOCKED), plus 2 partial. The phase cannot start on hi-fi evidence alone, because the optional integrations must report PASS / NOT_ENABLED from real connectors, and egress / fallback policy is a backend test (T093).

### ANX-09 — qualification core, operations, hand-off

Frontend: «browser tests full VS-A…G, actual fonts/dependencies, focus/keyboard/contrast, route/resolver, all recovery CTAs.»
Tests: «full 100 cases theo phạm vi core; UXB-T100 cho Delta evidence pipeline; 10–20 concurrent sessions theo model load thực»

| Hi-fi input | Where | Status |
|---|---|---|
| Browser tests VS-A…G | `05_ACCEPTANCE.md` §3: 42 of 67 steps MOCKED | partial (every journey NOT_RUN) |
| Actual fonts / dependencies | not in the hi-fi (fixture html, no product build) | not drawn |
| Focus / keyboard / contrast | `05_ACCEPTANCE.md` §4–§6; CL-50; 00-A10, 01-A16, 02-A12, 03-A08, 04-A09, 05-A09, 06-A16 | partial (min 4.47:1, VD-V50-P3-1; widths measured in mock only) |
| Route / resolver | CL-46; `04_PORTAL_WIRING.md` §8; every spec §10 | partial |
| All recovery CTAs | 00 `errors` (13 rows); `recover` on 01–06; `05_ACCEPTANCE.md` §7.1 | partial (06 has no error chip; 03 / 05 states ABSENT) |
| Spec sections | every spec §8.5, §9, §10, §11 | — |
| Fixture views | all 40 | drawn |
| Acceptance rows | 00-T22, 03-T42, 04-T13, 05-T14 plus every NN-A row | mixed |
| UXB ids (100) | MOCKED 26 · MOCK_PARTIAL 17 · MOCK_ABSENT 22 · NA 35 (T100 NA, owner codex + QA) | — |
| VS journeys | VS-A…VS-G: 42 MOCKED · 13 MOCK_PARTIAL · 11 MOCK_ABSENT · 1 NA | — |
| Decisions | VD-V50-P3-1 (OWNER_DECISION); VD-V50-P3-2, P3-3 (VISUAL_DECISION_REQUIRED); VD-V50-X-11 (OWNER + CODEX) | open · **V1.1:** owners P3-1 Q · P3-2 Q · P3-3 Q · X-11 T (+Q), descriptor patch Q |
| Backend request | (20), (21), (23), (27), (29) | CODEX · **V1.1:** owners (20) T (+Q) · (21) T (+Q) · (23) T · (27) T (+Q) · (29) T |

Hi-fi gives: 0 of 5 frontend items drawn (MOCKED), plus 4 partial and 1 not drawn. The phase cannot start on hi-fi evidence alone, because qualification needs the 100 cases run on a real backend, and a mock never goes past MOCKED.


### Roll-up

| Phase | Frontend items drawn | UXB ids MOCKED / total in its Tests line | VS journeys (steps MOCKED) | Blocking decisions |
|---|---|---|---|---|
| ANX-00 | 1 of 4 (2 partial, 1 docs) | 8 / 21 | — | X-11; 00-1, 01-1, 01-3, 03-6, 04-1, 04-2, 04-4; OD-6 · **V1.1:** OD-6 answered by V11 §2.1 |
| ANX-01 | 4 of 7 (3 partial) | 4 / 26 | — | 00-1, 01-3; OD-1 · **V1.1:** OD-1 answered by V11 §13.1 |
| ANX-02 | 2 of 4 (2 partial) | 8 / 19 | — | X-11 |
| ANX-03 | 4 of 4 | 2 / 16 | VS-A 9 / 11 | 01-1; OD-5 |
| ANX-04 | 0 of 4 (4 partial) | 4 / 22 | — | 03-6; OD-4, OD-3 · **V1.1:** OD-4 answered by V11 §8.1 |
| ANX-05 | 2 of 4 (2 partial) | 11 / 28 | VS-B 9 / 10; VS-C C3–C5 | 03-6, 04-1, 04-2, 04-4 |
| ANX-06 | 1 of 3 (2 partial) | 5 / 24 | VS-C 8 / 10 | 04-1, 04-2, 04-4 |
| ANX-07 | 3 of 5 (2 partial) | 12 / 28 | VS-D 8 / 12; VS-E 2 / 12; VS-G 2 / 5 | X-11 |
| ANX-08 | 1 of 3 (2 partial) | 4 / 11 | — | OD-1 · **V1.1:** OD-1 answered by V11 §13.1 |
| ANX-09 | 0 of 5 (4 partial) | 26 / 100 | VS-A…G 42 / 67 | P3-1, P3-2, P3-3; X-11 |
| **Total** | **18 of 43** (23 partial · 1 docs · 1 not drawn) | — (ids overlap across phases) | — | 8 CODEX ids + X-11; 3 P3 Bobby ids; OD-1, 3, 4, 5, 6 · **V1.1:** OD-1, OD-4, OD-6 answered by V11 §13.1 / §8.1 / §2.1 |

The decision ids are VD-V50-* (prefix dropped) or §3 OD-n. Two UXB ids appear in no ANX-00…08 Tests line: T098 (feature-flag rollback) and T100 (Delta regression). Both fall to ANX-09 only.

### Drawn by the hi-fi, named in no phase Frontend line ("out of plan" candidates)

| Hi-fi draws | Spec row | Where the guide names it instead |
|---|---|---|
| Loop Map landing, Resume rows, empty history | 00-A07, 00-A11 (CL-43) | no phase; landing read model is VD-V50-00-1 (CODEX) |
| Explore capabilities; capability scope, E1 read vs imported execution | 00-A06, 01-A15 (CL-45, CL-52) | ANX-00 Backend (inventory) only |
| `Discuss a run` picker on 00 | 00-A08, 00-T19 | VS-E (ANX-07 Tests) only |
| Context pins, `Pin to session`, workspace draft blank / template | 01-A06, 01-A07 (CL-06, CL-07) | ANX-01 Backend (context snapshots) only |
| Ask this range: UTC range + snapshot | 02-T06 (VD-V50-02-3) | none |
| E2 parity card; local advisory apart from native gates | 03-T37, 03-A22, 03-A09 (CL-19, CL-20) | ANX-04 Backend / Tests only |
| Comparability `CONFOUNDED` with difference list on 03 | 03-A19 (CL-22) | ANX-06 Backend only |
| Research parent `derived_from_source` on the child | 06-A10 (CL-41) | ANX-02 Backend (research parent graph) only |
| Exposure per evaluation unit; `Branch` title "exposure carried" | 06-A04, 06-A18 (CL-39) | ANX-07 Backend only |
| Capsule export, refs only | 06-A12 (CL-42) | ANX-07 Backend only |
| Cancel run typed `NOT_AVAILABLE` | 04 §5 (CL-32) | ANX-00 Backend (inventory "cancel") only |
| Optional typed absences: Library `NOT_AVAILABLE`, condition trace `NOT_PUBLISHED` | 01–06 §8 Library, 02 §6 (CL-53, CL-54) | none (optional, guide §1.1) |

### Report

Files read: PLAN-P4, RULES, B brief; guide §24; `05_ACCEPTANCE.md` §1–§3, §7–§9; `03_BE` §3, §4.11, §5 headers, §6, §7; `01_IA` §20; seven specs §8.3, §11 (+ greps); 06 html (grep).

Counts:
- 10 phase blocks.
- 43 frontend items: 18 drawn (MOCKED), 23 partial, 1 docs-only (ANX-00 Part A/B), 1 not drawn (ANX-09 fonts / dependencies).
- UXB per phase MOCKED / total: 8/21, 4/26, 8/19, 2/16, 4/22, 11/28, 5/24, 12/28, 4/11, 26/100. The ANX-09 split matches §1.1 (26 / 17 / 22 / 35).
- 12 out-of-plan candidates.
- 1 discrepancy (06 `CONTRADICTED_IN_SCOPE`, 3 spec lines + 1 html tip).
- 
Questions for Fable:
1. Counting rule: I counted a frontend item as drawn only at MOCKED `yes`, and partial apart. Do you want partial counted as half, or listed as in the roll-up?
2. Decisions: the brief names `03_BE` §4.11 only. I added §3 OD-1, OD-3, OD-4, OD-5 and OD-6 where a phase plainly depends on them. Should they stay, or be dropped so §5 matches package A's register?
3. ANX-00 Tests are "at contract level". Showing hi-fi MOCKED counts for them could read as contract evidence. Should the ANX-00 row carry a note, or should the count be dropped?
4. The 06 stale `CONTRADICTED_IN_SCOPE` (spec §4 / §8.3 / §12 and html line 1347 drawer tip): fix in P4 (that changes the html sha and needs an artifact republish), or record it in §7 honest limits?
5. T098 and T100 sit only in ANX-09. Should §5 flag T098 (feature-flag rollback, which guide §26 needs per phase) as missing from earlier phases?

Note (Fable, P4): UXB-T098 (feature-flag rollback, which guide §26.1 wants for every capability flag) and UXB-T100 (built-in Delta regression) appear in no Tests line of ANX-00 … ANX-08 and fall to ANX-09 only; codex may want to pull T098 into each phase's rollback check.

## 6. Reuse report v5.0 (CLAUDE.md rule 6, guide v0.5 §11.3)

No new component, token or hex value was introduced in v5.0. Everything drawn in P2 and P3 reuses the kit and patterns already in the pack (v3.x–v4.5) or the Fund Paper tokens:

| Need (guide v1.1) | Reused | Where |
|---|---|---|
| Register confirmation with the diff (VD-V50-06-1) | the v4.3 modal dialog recipe (`role="dialog" aria-modal`, focus take / return, `Esc`) used by Expand, Details and Library; the v4.4 diff block | 06 `Register 1.2.0` |
| Expand composer + `Back to layout` (X-5) | the existing `Conversation · expanded` dialog and the column composer (`textarea` + `Ask \| Build` + `Send`) | 01–06 |
| Inline disabled reasons (X-2) | the kit `mono` span at 9.5 px in `#4e5a6e` (the same span as chip subtitles) with `data-reason` | 01–06 header CTA, Actions popover, card buttons |
| Fixture switcher label `fixture:` | the former `demo:` box, relabelled; no new control | 00–06 |
| 00 landing (VD-V50-00-3) | the Journey-Map card (`index.html`), the Run Library table rows (picker), the Activity row for Resume | 00 `landing`, `empty` |
| 01 selected-work chip, Pin on the brief card | the header `.chip` and the card button pair already on 01 | 01 |
| 02 `study`, proposal / apply split, Undo | the existing cold-entry panel of 02 `recover`, the proposal card and the checkpoint row | 02 |
| 03 `Review registration` card, local advisory chip, `registered` view | the Registration card of 03 `clean`, the hollow `.chip.grey` recipe (dashed), the read-only editor of 06 | 03 |
| 04 `intent` view, approval / effective / plan rows | the plan card and the `kv` rows of 04 `review`; the `202` chip recipe from 04 `running` | 04 |
| 05 `available` readout, `WFO equity` | the readout `kv` table of 05 `historical` with the C06 `PRESENT` shape and the mono `<value>` placeholder | 05 |
| P3 responsive fixes | CSS only on existing elements (`flex-wrap`, `overflow-x:auto`, `white-space:normal`); the `.prev-lbl` recipe (gold on `#fdfbf5`) is the model for gold labels that must pass contrast | 01–06 |

Clean-room statement: no Wealthfolio, TradingView or QuantView asset, palette or code; the chart shell borrows layout structure only (`quantview-project-reference`, v3.3); fixture bars are synthetic and labelled so on every screen.

## 7. Honest limits and discrepancies

| Limit | Where it is stated | What it means for the reader |
|---|---|---|
| Everything is a fixture | every screen footer (`FIXTURE BARS · synthetic · not crypto-binance-1m`, `Preview — not a QuantBT result`), `02_SOURCE_BASIS.md` §6 illustrative ids, `00_README.md` §4 | no number on any screen is a measurement; `<value>` placeholders stand where a metric would be; ids `dr_*`, `pp_*`, `gr_*`, `vt_*`, `run_p17_*` are illustrative |
| Nothing is IMPLEMENTED | `01_IA` §20 (IMPLEMENTED 0), `05_ACCEPTANCE.md` §7–§8 | the DoD of guide §26.5 is not met and not claimed; every VS journey is NOT_RUN as a real journey |
| Backend behaviour is proposed, not delivered | `03_BE` §6 (EXISTING / EXTEND / NEW / OPTIONAL), §7 Backend request v5.0, CODEX rows of §4.11 | the `[UPGRADE]` families under `/api/v1/research/ai-native` exist only in the guide and this pack; codex decides contract, naming and schema · **V1.1:** thanhvuong decides AI Native contracts; Bobby owns producer and bridge contracts; V11 §2.1 |
| Cross-screen handoffs carry no context | `04_PORTAL_WIRING.md` §8.1 / §8.7, `05_ACCEPTANCE.md` §3.5 (VS-E 2 / 12 MOCKED) | links between html files are plain `href`s: no `run_ref`, `source_ref`, `return_context_ref`, no composer draft; the six entry actions from QuantBT screens are DOCS_ONLY |
| Hi-fi gaps kept ABSENT | spec §11 rows with Mock `ABSENT`; `05_ACCEPTANCE.md` §9.2 (B-1 … B-15) | e.g. 03 / 04 / 05 cold entry, 02 proposal `STALE`, 06 accepted-decision state, analysis scope `WAITING_APPROVAL`, retrospective switch; drawn only if Bobby asks · **V1.1:** closing in-scope empty, no-op and recovery states is implementation work, no Bobby request needed; V11 §6.4 |
| Not re-run in P3 | `05_ACCEPTANCE.md` §4 (keyboard / focus-return half of UXB-T015: NOT_RUN), §6b | the v4.3 accessibility pass is the last full keyboard check |
| Word caps | `00_README.md` §12 (v5.0 P3 entry) | the P1 brief capped specs at 9 000 words (00 at 5 000); 02 and 06 end 23 and 38 words over after P3 (accepted, not a guide rule) |
| Chrome and tokens are not the pack's | `03_BE` §3 VD-V43-X-1 … X-3; `05_ACCEPTANCE.md` §5 (`⌘K`, rail items in `#939db0`) | the topbar / rail blocks are byte-identical copies of the portal shell; contrast or heading issues there belong to the shell owner |
| Illustrative counts may differ between screens by design | `05_ACCEPTANCE.md` §3.3 (04 `planned 6 · reused 2 · admitted 1 · not started 3 · skipped 0` vs 05 `2 reused · 3 admitted · 1 skipped`) | the two screens show two moments of the same batch (after the first admission; after the batch finished); the specs name the moment |
| Guide double-check (P4) | `05_ACCEPTANCE.md` §8.2 | 614 requirement rows read cold against the pack: 391 DONE, 71 INDEXED, 130 PARTIAL, 8 NOT_DONE, 14 NOT_INDEXED before the closure commit; after it, every remaining PARTIAL / NOT_DONE is a fixture view drawn only on request (VD rows) and every backend row is indexed |
| Guide items outside the hi-fi's authority | `03_BE` §3 OWNER rows, §4.11 CODEX rows, §7 items (17)–(29) | permission, authority, execution semantics and token values are decided once by Bobby / codex (guide §25.4), not re-asked per phase |

## 8. Digests and rollback

Pack digests after P4 (`00_README.md` §13 is the authoritative table and includes this file). `support.js` is byte-identical to P3; html 01–06 gained `localization: { locale: "en-US" }` in the chart options and 00 links its `errors` chips to `#<view>` (follow-up 3; the rows below are the values after follow-up 3); 06 changed in P4 by the rival 1 strings only (the VD-V50-06-2 chip, the `recover` kv row, the supersede reason and the agent-column summary now read `rival 1 INCONCLUSIVE · fd_0004 · w2 pair confounded`, the P3 amendment that the html and spec 06 §8.3 / §11 / §12 still contradicted; the follow-up commit of the same day removed a doubled `· fd_0004 · w1 w2` tail that the first P4 edit left in the agent-column summary); `index.html` gained two doc links. The 06 row below is the value after the follow-up commit.

| File | Bytes | sha256 (16 hex) |
|---|---|---|
| `AI Native 00 Loop Map.dc.html` | 66890 | `555fdee59c263f8b` |
| `AI Native 01 Start Research.dc.html` | 156104 | `aa0a038fc537459f` |
| `AI Native 02 Write Indicator.dc.html` | 189438 | `8b385488434cff95` |
| `AI Native 03 Refine Candidate.dc.html` | 187768 | `0ee36ec58d7bce7e` |
| `AI Native 04 Verify with QuantBT.dc.html` | 166498 | `fdd77c0252fa1291` |
| `AI Native 05 Read Results.dc.html` | 161927 | `898007c104d7c781` |
| `AI Native 06 Next Version.dc.html` | 166696 | `d1ae01827b4390cc` (P3: `8b66b5cfe06619b1`) |
| `index.html` | 55654 | `b84cd07a5ebf3771` (P3: `75929034c2e1e8e3`) |
| `support.js` | 69150 | `8fe7df74405f3c55` |
| `docs/05_ACCEPTANCE.md` | 66917 | `2771aa65d60be0aa` |

Rollback: each pass is one commit (P4 is five: hand-off, the 06 string follow-up, the markdown-scan follow-up for five P3 table rows, the screenshot-review follow-up for the chart locale and four spec strings, the guide double-check closure; shas in the Bobby message); reverting the P4 commits restores P3, `git revert 7fb74ee` restores P2, `git revert e9810b2` restores P1 html (= v4.5 html), `git revert 4ff46cc` restores the v4.5 specs and flows; the v4.5 bundle (`f7c843f6d032b34f`) is the guide's own baseline B04. No runtime, service, schema or portal file is touched by any v5.0 commit (`git diff --stat 3344aa8..HEAD` lists only `upgrade/ai_native_loop/**`).

## 9. Next step (proposal, not a decision)

1. Bobby: read §3 and decide the token items (VD-V50-P3-1 … P3-3, VD-V43-X-1) and the journey-card descriptor (VD-V50-X-11); everything else stands as drawn.
2. thanhvuong: ANX-00 inventory at the baseline SHA `7818d563`; the pack's `03_BE` §6 index and §7 request are the input; the implementation documents live in `upgrade/ai_native_loop/implementation/`, per V11 §16.2.
3. Bobby: provider bridge contract, journey descriptor patch, gates G1–G3; see `OWNERSHIP_AND_GAPS.md` §7 and `INTEGRATION_GAPS.md`.
4. PR into `dev` after ANX-00 and ANX-01, Bobby reviews, per V11 §18.2.

## 10. V1.1 ownership remap

Owner of each open item, row by row: `upgrade/ai_native_loop/implementation/OWNERSHIP_AND_GAPS.md`. Baseline, branch and exception: `START_RECEIPT.md`. Requests to Bobby: `INTEGRATION_GAPS.md`. No P4 count, sha or verdict above was changed; the V1.1 values sit in new columns and lines.

2026-10-22 · V1.1 ownership update (thanhvuong) · §1 baseline and runtime rows, §3 and §4 owner columns, §5 owner letters and answered OD ids, §7 last cells, §9 items 2–4, this §10.


## 11. V1.1 implementation hand-off (S9, ANX-09)

The hand-off document is `upgrade/ai_native_loop/implementation/phase-reports/ANX-09.md`; this section only points to it (no competing copy, H:1326, S9 Q-11). Status: module layer complete, accepted candidate (H:1443, H:1292); every T-owned P1 fixed; core gate waits for milestone C (BR-04 / BR-66 / BR-10, H:1290). Read next: `implementation/ACCEPTANCE_MATRIX.md` (163 ids, generated), `implementation/ACCEPTANCE_AND_RUNBOOK.md` (flags, enable and rollback order, incidents, lanes), `implementation/COMPATIBILITY_MATRIX.md` (runtimes, versions, widths), `implementation/INTEGRATION_GAPS.md` (requests to Bobby), `implementation/INTEGRATION_MATRIX.md` (endpoints). The P4 counts, shas and verdicts above are history and unchanged.

### 11.1 Commit and build refs

| Sprint | Phase | Commits on `feat/ai-native/anx-00-01-thanhvuong` | Patch sha256-16 |
|---|---|---|---|
| S0 / S1 | ANX-00 / ANX-01 | `15c1d128..9af00188` | `7cab43d30bd71e4f` |
| S1b | NA-05 | `b391636f..bb6d3165` | `e331a976a89750a6` |
| S2 | ANX-02 | `fa42f8b7..f17ab8e4` | `a54b6c232494c0e0`, `a534d626750d142d` |
| S3 | ANX-03 | `cf298d2a..5342fed6` | `8847db0e6ec90b27`, `aba61486453d1530` |
| S4 | ANX-04 | `deeddf49..39d139b6` | `8fbee17e953dd5c5`, `488f3a556182f245` |
| S5 | ANX-05 | `f7f6ff6f..01da24d0` | `10c56f83e77a4af5` |
| S6 | ANX-06 | `ea810cad..80107131` | `e8013442d998ba78` |
| S7 | ANX-07 | `bfaf943d..a5f1fe97` | `8e8feee65793fe07` |
| S8 | ANX-08 | `aa7d8414..7fa9910b` | `a7d6da89f1a4a9a0` |
| S9 | ANX-09 | `4a6c690d..299d8a55` + SHA record | `156a1f3a9093079f` |

Baseline `7818d563` (Bobby's exception baseline, BR-00); build: `npx vite build` of the frontend on the server per sprint (`implementation/phase-reports/ANX-08.md:20`); dev build URL: not granted (`00_README.md` §2.1). Per-sprint guard rows and wave splits: `implementation/COMPATIBILITY_MATRIX.md` (c).

### 11.2 Gate ledger

| Phase | State | Minimum to flip (owner) |
|---|---|---|
| ANX-00 | NOT_MET (1 of 4 clauses) | Q: BR-66 cell with one readable run; T: one inventory read receipt |
| ANX-01 | MET for `H:1244`; real-provider clause NOT_RUN | P: BR-10 + BR-96; T: conformance lane `provider` |
| ANX-02 | NOT_MET | Q: BR-66; T: one real readout (BR-29 / BR-32 closed in F12-B) |
| ANX-03 | NOT_MET | Q: BR-66 + BR-38 (or exception) + BR-36; T: F6-15 |
| ANX-04 | NOT_MET | Q: BR-66; T: F7-10 |
| ANX-05 | NOT_MET | Q: BR-66; T: F8-09 (VS-B) |
| ANX-06 | NOT_MET | Q: BR-66 + BR-74 (or exception); T: F9-05, F9-06 |
| ANX-07 | NOT_MET | Q: BR-66; P: BR-10; T: F10-08 (VS-D) |
| ANX-08 | NOT_MET, consumer complete | P: BR-10 + BR-96 + BR-97 + BR-102; T: F11-06 |
| ANX-09 | NOT_MET (2 of 5 clauses); module layer complete | everything above + Q / P P1 exceptions or delivery + S9 lanes on the cell + Bobby's final review |

Full ledger with blockers and the final S9 receipts: `implementation/phase-reports/ANX-09.md` §1.

### 11.3 Open items by owner

<!-- open-items-summary:begin -->

| Owner group | Open gaps | Open follow-ups |
|---|---|---|
| Bobby · provider (P) | 10 | 0 |
| Bobby · QuantBT / platform / deploy (Q, B_DEPLOY) | 50 | 28 |
| DECISION (Bobby or joint) | 7 | 3 |
| thanhvuong (T) | 21 | 68 |
| **Total** | **88** | **99** |

Generated by `implementation/tools/gen_open_items.py`; rows per owner in `implementation/phase-reports/ANX-09.md` §7.

<!-- open-items-summary:end -->

### 11.4 Acceptance counts

<!-- acceptance-matrix:counts:begin · generated by implementation/tools/gen_acceptance_matrix.py from implementation/acceptance/acceptance_matrix.v1.json; edit the JSON, never this block -->

| Family | Ids | Count | Fixture PASS | Fixture PARTIAL | FAIL | NOT_RUN | NOT_APPLICABLE | PENDING | Real PASS | Real NOT_RUN | Real other | Receipts |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| UXB tests | UXB-T001…T100 | 100 | 46 | 4 | 0 | 50 | 0 | 0 | 0 | 100 | 0 | `PR:ANX-09.md:69`, `PR:ANX-09.md:84`, `IMPL:evidence/browser/s9-final/a11y.json`, `PR:ANX-09.md:63`, `IMPL:evidence/browser/s9-final/fonts-routes.json`, `PR:ANX-09.md:74`, `IMPL:evidence/lanes/R10-delta-fe.s9.mac.json` |
| Vertical slices | VS-A…VS-G | 7 | 5 | 2 | 0 | 0 | 0 | 0 | 0 | 7 | 0 | `IMPL:evidence/browser/s9-final/vs-a.json`, `IMPL:evidence/browser/s9-final/vs-b-fixture.json`, `PR:ANX-09.md:69`, `IMPL:evidence/browser/s9-final/vs-d.json`, `IMPL:evidence/browser/s9-final/vs-e-partial.json`, `IMPL:evidence/browser/s9-final/vs-f.json`, `IMPL:evidence/browser/s9-final/vs-g.json` |
| Hand-off V1 checks | HF-V1-01…24 | 24 | 18 | 1 | 0 | 4 | 1 | 0 | 2 | 21 | 1 | `PR:ANX-00.md:41`, `PR:ANX-09.md:69`, `PR:ANX-09.md:74`, `IMPL:evidence/lanes/R10-delta-fe.s9.mac.json` |
| Hand-off V1.1 checks | HF-V11-01…32 | 32 | 19 | 8 | 0 | 3 | 2 | 0 | 0 | 31 | 1 | `PR:ANX-09.md:69`, `PR:ANX-08.md:22`, `PR:ANX-03.md:51` |
| **Total** | 163 ids | **163** | **88** | **15** | **0** | **57** | **3** | **0** | **2** | **159** | **2** | see `implementation/ACCEPTANCE_MATRIX.md` |

Fixture PASS / PARTIAL are fixture, scripted or test-DB lanes, never a real provider or a real QuantBT run (H:1239, H:1510). Real columns read `NOT_RUN · BR-nn` until a real receipt exists (DX-282); `PENDING` names the S9 lane that owes the receipt; Real other = PENDING or NOT_APPLICABLE; process checks (evidence kind PROCESS: HF-V1-01, HF-V11-01) read NOT_APPLICABLE · process check in both columns with their receipt as a row locator. Receipt trees: 4010ed90 (S3 wave 1, stubs) (1); 7fa9910b (S8, fixture benchmark 19 / 19, verdicts NOT_MEASURED) (1); Mac 2026-10-19 (35 tests) (2); S9 L1 IN_PROCESS_FIXTURE_MEMORY (Mac, 24 runs) (1); S9 control-api (server primus-research, Node 20, test DB portal_control, AI Native DB lane after F12-B) (78); S9 control-api R6 memory (Mac) + R6 / R7 PostgreSQL (server, test DB portal_control) (2); S9 final A1 strict lane (Mac, system Chrome, AI_NATIVE_E2E_STRICT=1, bundle a1/dist21, 71 / 71) (9); S9 final FE (Mac, Node 24.11.1, TZ=UTC, 30 files 504 passed; server Node v20.20.2 30 / 503 twice before the lead's PV13 fixes) (7); S9-Q2 Mac lanes vs pristine 7818d563 (2). Status of this block: FINAL PASS 2 · S9-D1 · 2026-10-24 · every lane receipt applied (L1 / Q2 / A1 / F12-B / F12-A / PV13 / final lanes) · S9 commits `4a6c690d..299d8a55` + SHA record, patch sha256-16 `156a1f3a9093079f`.

<!-- acceptance-matrix:counts:end -->

2026-10-23 · S9 hand-off pointers (thanhvuong) · this §11 only.
