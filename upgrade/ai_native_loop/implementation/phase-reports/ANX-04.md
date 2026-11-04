# Phase report ANX-04 · V11 §18.1 template · S4 wave 1 · drafts, previews, authoring, preview sandbox, ChartAdapter

status: PROPOSED · BASELINE_RECEIVED 7818d563 · 2026-10-23 · written by the lead from the S4-PLAN design, the S4-B1 (+B1-F1), S4-B2, S4-C1 and S4-A3 package reports and the lead's lane facts. Screen 02 Path A (S4-A1) and screen 03 Refine (S4-A2) are wave 2. Nothing ran against the real Import, a real venue or a deployed cell (BR-04).

**Phase / title:**
ANX-04 · wave 1 · workspace drafts with immutable revisions, CAS heads, agent proposals applied atomically, Undo as a restore checkpoint; previews as internal analysis jobs calling the exact upstream loader; Check candidate (upstream parse + gates) and Register DRAFT (upstream register, reuse of registered bytes, never activate) on the user route; sources picker; agent tools draft.read, draft.propose_change (Build only), preview.request (Build only), authoring.read_validation; ChartAdapter with an SVG renderer · GUIDE11 §6 screens 02/03/06 source flows, §18, §19; S4_COMMON DX-111…DX-132.

**Base approved SHA / current branch / HEAD SHA:**
- Base approved SHA: 7818d5631e0da37563bca5715fd46d40b66ef1de (BR-00 ANSWERED). Branch `feat/ai-native/anx-00-01-thanhvuong`, pushed head `5342fed6` before this wave.
- `patches/s4w1-over-5342fed6.patch` (sha256-16 `8fbee17e953dd5c5`, 109 `diff` headers, 77 new and 32 modified files, +57 207 −117 by `git apply --numstat -p1`; about 34 000 of the added lines are deterministic preview job/result samples, kept both in `packages/contracts/ai-native/preview/samples/` and in the worker tests as in S3) plus one test line fixed on the server (`test/ai-native-drafts.db.spec.ts:127` updated a non-existent column `source_text`; now `author_note`, DX-134). Lands as 7 commits from `commit_plan_s4w1.py`. HEAD after this wave: `e758a1b9` (commits `deeddf49`, `f9cad341`, `250ba6c0`, `11854315`, `2a01ea23`, `0a538521`, `e758a1b9` over `5342fed6`; scope guard over the range 117 rows PASS).

**Scope:**
- control-api: new `drafts/**` (13 files), new `authoring/**` (14 files), additive edits to `session.contract.ts`, `ids.ts`, `commands.ts`, `projection.ts`, `ai-native.module.ts`, `ai-native.error.ts`, `session.service.ts`, `profile/exposure.service.ts`, `gateway/{policy,tool-registry}.ts`, `analysis/{analysis.ports,analysis.service,governor.service,outbox.service,local-runner}.ts`; migrations 149 and 150; `config.ts` (flags FEATURE_AI_NATIVE_DRAFTS / _PREVIEW / _AUTHORING default false, AI_NATIVE_PREVIEW_PYTHON, AI_NATIVE_PREVIEW_ALLOWANCE 30 `[SUY RA]`); R2 ledger 280 → 299 routes.
- contracts: openapi +19 operations and components, d.ts, snapshot; `ai-native/preview/{job,result-artifacts}.schema.json` + samples; `ai-native/templates/{index.json, sma_regime_example.py}` (byte copy, sha256 `03bd2225…8652`).
- worker: `preview.py`, `ai_native_preview/**` (loader port, context loop, E2 modes, result, bundled job schema byte-identical to the published one); S3 bundled `result.schema.json` re-copied and S3 test subprocesses launched with `-B` (DX-133).
- frontend: `chart/**` (scene types frozen, builders, SVG renderer, legend, chart.css), `screens/MarketPane.tsx` geometry extracted, `api/aiNativeRefusal.ts` and `state/axes.ts` S4 vocabularies, tests.
- Scope guard (lead) over the 109 rows PASS; protected files changed = 0; upstream research code imported and called only.

**Lanes (server, wave 1 tree):**

| Lane | Result |
|---|---|
| control-api ai-native specs with the test DB | 17 files, 358 passed, 0 skipped (migrations 145–150 in order; drafts DB 6, authoring DB 4, the BR-56 two-connection race included) |
| contracts snapshot check | 516 tracked files match |
| analysis worker suite (python3, python3.10) | Ran 83, OK (skipped 1) each |
| preview worker suite (python3, python3.10) | Ran 52, OK (skipped 4) each; first Linux run of the preview limits |
| frontend ai-native + r2Ledger | 16 files, 257 passed |
| `__pycache__` left in the worker tree | 0 |

Mac: control-api 329 passed / 29 skipped (DB), contracts 1 147, frontend 257, tsc 0 in ai-native, worker suites on python3.13 / 3.12 / 3.9.6 (3.9 types DEFINITION_FILE unavailable because the upstream module uses `ast.Match`). One real preview ran end to end on the Mac: LocalSubprocessRunner → `preview.py` on FIXTURE bars with the template through DEFINITION_FILE, SUCCEEDED, 48-point series (S4-B2).

**Exit gate state (ANX-04):** registered bytes immutable — enforced by the registered-head lock re-checked under the draft advisory lock (BR-55/56 closed in code, DB race test PASS); gates byte-exact — validation binds the exact source digest, a moved digest makes the receipt STALE; DRAFT before evidence — Register DRAFT has no evidence precondition. Real Import calls NOT_RUN (BR-04).

**Lead answers:** Q-01…Q-09 in `S4_OPEN_QUESTIONS` as accepted (two-strategy loader, digest-claim recovery, SVG behind ChartAdapter, shared governor slot, allowance 30 as config, owner-only writes, propose Build-only, short Q-08 sentence, scope-only repository reads).

**Decisions:** DX-111…DX-132 (S4_COMMON as built), DX-133 (S3 wave 2 worker evidence corrected), DX-134 (DB spec column fix); package rows DX-S4-B1-1…12, DX-S4-B2-1…10, DX-S4-C1-1…10, DX-S4-A3-1…5 are in the package reports summarised here: B1 ids/cards/axes/hooks, registered-head lock by digest + draft, tool-level modes; B2 axis rebinding (a later provider wins), cutoff index relative to the window, short Q-08 sentence, upstream lifecycle reported verbatim, no floats on the wire, upstream 4xx outside the known set → 409 and 502 → 503 (BR-58); C1 underscore artifact keys, loader.preferred from config, research_child needs jsonschema too, row-position bar index, perturbation recipe, ast-read bounds, entrypoint exceptions as PREVIEW_ENTRYPOINT_RAISED; A3 extra scene fields, structural preview input until A1 wires the generated type, input digest composition, cursor does not bump the scene revision.

**Gaps:** BR-50 (stdlib loader, Bobby), BR-51 (helper binding, Bobby), BR-52 (agent-path parse/gates, Bobby), BR-53 (preview container + SSE, ours), BR-54 (template folder in the image, Bobby deploy), BR-55/BR-56 (lock race, closed in code), BR-57 (registered analysis digest, Bobby), BR-58 (502 status, ours).

**Discrepancies (S4_COMMON D-1…D-6):** register is user-only although the guide lists it as a tool; the strategy import contract has no §7.2 and disagrees with the code on uploads; hi-fi helper layers cannot be produced by the loader; hi-fi receipt ids differ from upstream's; upstream writes 0.0 for warmup, the product shows absent; hi-fi shows the agent running gates, which needs a PortalUser.

**Reuse report:** previews reuse the S3 analyses/attempts/outbox/governor/ingress/runner; the worker reuses S3 limits, digests, artifacts and validator; drafts reuse the S2 command receipts and the profile CAS pattern; the chart reuses MarketPane geometry and AnalysisCard's gap-run idea; no new dependency anywhere.

**NOT_RUN:** every real Import call; RESEARCH_CHILD multi-definition through the backend runtime; container enforcement; browser rounds (wave 2).

**Next:** wave 2 — S4-A1 screen 02 Path A (editor, diff, proposal, Apply/Reject/Undo, Update chart, chart wiring) and S4-A2 screen 03 Refine (Check candidate, gates, Problems, E2, Register DRAFT), then PV8 browser round, fixes and docs.

---

# Phase report ANX-04 · V11 §18.1 template · S4 wave 2 · screen 02 Path A and screen 03 Refine

status: PROPOSED · BASELINE_RECEIVED 7818d563 · 2026-10-23 · written by the lead from the S4-A1 and S4-A2 reports, their F-05a / F-05b fix rounds, the PV8 browser rounds and the lead's lane facts. Frontend only; the backend is wave 1.

**Phase / title:**
ANX-04 · wave 2 · screen 02 Path A: SourceEditor (CAS save, read-only registered bytes, Branch to edit), DiffView (in-house LCS, context 0), proposal card with Review diff / Apply / Reject / Undo, Update chart with latest-request-wins and the last good preview kept, chart through the ChartAdapter, 02 → 03 handoff; screen 03 Refine: route `ai-native/refine`, Check candidate, gate chips and counts only from the upstream receipt, Problems with native codes, review card with the acknowledged digest, Register DRAFT, registered receipt card, Branch to edit, E2 parity card, sources picker.

**Base / HEAD:** pushed head `a8494f10` before this wave. `patches/s4w2-over-a8494f10.patch` (sha256-16 `488f3a556182f245`, 29 `diff` headers, +7 844 −127), frontend feature folder only. Lands as 4 commits from `commit_plan_s4w2.py`. HEAD after this wave: `f889f3c5` (commits `35247ee3`, `7025a020`, `6ef6f71a`, `f889f3c5` over `a8494f10`; scope guard over the range 36 rows PASS).

**Lanes:** frontend ai-native + r2Ledger 21 files, 333 passed on the Mac and twice on the server; tsc 0 in ai-native; static scan clean (no raw hex, tabindex, scrollIntoView, FE number formatting, chart product names); scope guard 29 rows PASS; vite build on the server.

**Browser evidence (PV8, stub API on 127.0.0.1:4418, headless Chrome):**
- Round 1 (dist9): 143 steps, 123 PASS, 8 BUGs (STALE badge on the head's own preview after Apply; chart panes clipped at 1280/1440; review Cancel focus to body; no live announcements on 03 and none for Apply/preview on 02; 02 → 03 handoff not wired; 03 gate row squeezed at ≤ 1440; misleading flag-off copy on 03; revision id uppercased in a table header). Every served or received body parsed with the session / drafts / authoring zod (1 093 ok, 0 fail); double clicks on Apply and Register sent one POST each; a late older preview never became current; no `7/7` without a receipt; no JS exceptions.
- F-05a (A1) and F-05b (A2) fixed all eight plus the hi-fi alignments (header chip `awaiting approval`, CTA reason text, preview after Undo for reuse) and the 503 retry hint on 03.
- Round 2 (dist10): 6 of 8 fixed, all four alignments PASS, 0 zod failures, no JS exceptions; left: chart target pane cut to 19 of 40 px at 1280 on 02 (no scroll fallback), a second `aria-live` on the 02 Activity list, one flag-off line on 03 (identity row and Next line), and an old preview re-announced once after Apply/Undo → F-06 (A1) and DX-138 (lead).
- Round 3 (dist11): all PASS — panes never below 72 / 40 px on 02 and 03 at 1280 / 1440 / 1680 (scroll mode at 1280 everywhere and at 1440 on 02, the legend and cursor buttons outside the scrolling body, the target pane reachable by scrolling); exactly one `[aria-live]` per screen on every tab; after Apply exactly three announcements and after Undo one, no old preview repeated; no `pick a draft…` / `the no revision bytes` with authoring or drafts off; regression at 1440 PASS; 0 zod failures, no JS exceptions. At 1280 the scrolling plot body is only 60–66 px tall (F7-21).
- Question for codex: by the backend reuse key (`authoring/preview.service.ts:224`) the preview requested right after Apply has the same bytes, pins and window as the proposal preview, so a real server returns the reused preview at once (200) instead of the `running` state the hi-fi draws; the frontend handles both.

**Lead decisions of the wave:** DX-138 03 flag-off copy; DX-135 R2 ledger rows not flipped (append-only manifest rule, F7-16); DX-136 one live region per screen, Activity lists not live; DX-137 chart legend as one compact row above the plot, not overlaid (data never covered), plot scrolls below the readable pane minimum.

**Discrepancies vs hi-fi (accepted):** A1 — candidate dashed (dotted reserved for baseline), Undo checkpoint id only after the receipt, `version not read` without a preview contract (BR-59), helper plots one NOT_COMPUTED row (BR-51), one Inputs pin column, STALE regenerate copy `[SUY RA]`, both bar inspectors kept, legend not overlaid. A2 — no line field on gates (line only inside the verbatim message, BR-62), no local syntax chip, runtime pack label only with both receipts, review card inline, one preview on the 03 chart, no built-in Delta row, hypothesis / CONFOUNDED / Update chart on 03 not built.

**Reuse report:** A1 — shell Kv / ToolbarAbsent / ActionRow, S3 cold-entry panel, resolver and range bar, Polled / pollDelay / newClientKey / toAiNativeRefusal, A3 scene builders and adapter; A2 — A1's SourceEditor, DiffView, drafts client and hooks, A3 adapter, S3 shell, cards, composer, refusal mapper; no new dependency.

**Gaps and follow-ups:** BR-59 (version label on a revision), BR-60 (default pins / per-revision contract read), BR-61 (latest validation of a revision), BR-62 (analyser line on a FAIL gate, Bobby); F7-13…F7-20.

**NOT_RUN:** real backend calls (BR-04), real loader parity, Ask Actions menu propose rows, duplicate Apply after a dropped connection (unit-tested only), preview FAILED with last good kept in the browser.

**Next:** S5 = ANX-05 Quick Probe (plan v2).
