# Phase report S10 closeout · thanhvuong-owned items after plan v2 (ANX-09 module layer)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · 2026-10-24 · written by S10-D1 from S10_COMMON (DX-291…DX-298), the S10-B1, S10-B2, S10-C1 and S10-A1 as-built notes with the lead audits (A1 accepted by the lead: 79 / 79 strict lane, 546 / 546 FE after the ledger fix) and the lead's merge facts. Server lanes and PV14 filled by the lead (2026-10-24); commit SHAs in the SHA-record commit. Module layer complete, accepted candidate; the ANX-09 core gate still waits for milestone C (BR-04 / BR-66 / BR-10); nothing here is a real model or a real QuantBT run.

**Base / HEAD:** base = S9 SHA-record commit `aa9a9939` (pushed 2026-10-24, 95 commits over `7818d563`). S10 patch `patches/s10-over-aa9a9939.patch`, sha256-16 `124115081622bc79`; commits S10-1…S10-5 + SHA record from `commit_plan_s10.py`: `e3761a52`, `07276f27`, `1e79f663`, `cb18b26d`, `b41fb199` + SHA record (`COMMIT_PLAN.md` "S10").

## 1. Scope

The open T rows of `phase-reports/ANX-09.md` §7 that need neither Bobby, codex, a dev cell, an install nor a scope exception (S10_COMMON "Source of the item list"), in four packages:

- **B1 live state and control** (control-api): BR-40 / F6-04, BR-68 / F8-14, BR-43 / F6-05, F6-12, F6-14, F9-03, F8-02…F8-05, F10-03, BR-78.
- **B2 memory, exposure and profile** (control-api): BR-30 / BR-31 / F5-25, BR-33 / F5-26, BR-84, F10-04, F5-02; BR-85 as a proposal only.
- **C1 worker, samples and reads** (control-api, Python worker, contracts): BR-42 / F6-02 / F6-03, F9-01, F7-12, BR-26 / F5-03, BR-27 / F5-01, BR-94.
- **A1 frontend** (wave 2): event-driven state with polling fallback, analysis Cancel, proposals / retract / core UI, new fields, F13-01…F13-03, F5-20, F5-23, F5-35, F7-15, F7-19, F8-06, F9-02, F10-01, F10-02, F10-06, F10-07, F11-02, F11-03.
- **Lead (DX-298)**: the snapshot scope exception, closing BR-44, F6-08, F7-08, F10-09, F11-05.

Excluded by S10_COMMON: B_CONTRACT rows (BR-49, BR-59…BR-61, BR-112, F5-21), rows blocked by Bobby, a cell or the real bridge, installs (BR-48 / F6-11), the container (BR-53 / F7-04), product decisions the lead keeps (F7-09, F9-07, F10-05), baseline debt (F9-08), record-only items (F5-24, F6-16, F6-19).

## 2. Items, status and receipts

Every fix has a failing-first receipt in its package note (B1 `s10b1tools/failfirst.txt`, B2 `b2work/s10/failing_first.txt`: 16 of 18 failed first, C1 per spec, A1 `ff_s10a1`: 19 of 23 S10 blocks failed first plus both new files, the 4 others are paired guards). Status lines are appended to the registers (`INTEGRATION_GAPS.md` and `F5…F13_TODO.md` "S10 amendments").

| Item | Package | Status | Receipt (test, Mac) |
|---|---|---|---|
| BR-40 / F6-04 analysis state announced | B1 | CLOSED | `ai-native-s10-b1.spec.ts` "BR-40" (3); FE `s10Live.test.tsx` |
| BR-68 / F8-14 experiment and command subjects | B1 | CLOSED; residual F14-05 | `ai-native-s10-b1.spec.ts` "BR-68" (3) |
| BR-43 / F6-05 analysis cancel, task STOP cancel | B1 + A1 | CLOSED; residual F14-04 | `ai-native-s10-b1.spec.ts` "BR-43 / F6-05" (4); FE `s10Live.test.tsx` cancel; A1 lane `S10_CANCEL` |
| F6-12 undeclared definition version refused | B1 | CLOSED | `ai-native-s10-b1.spec.ts` "F6-12" |
| F6-14 one terminate path, injectable timing | B1 | CLOSED | `ai-native-s10-b1.spec.ts` "F6-14" (3) |
| F9-03 deterministic latest reuse check | B1 | CLOSED (DB half PASS · server test DB 2026-10-24) | `ai-native-s10-b1.spec.ts` "F9-03"; `ai-native-s10-b1.db.spec.ts` |
| F8-02…F8-05 progress, preflight, counts, ordinal | S6 (B1 pin) + A1 | CLOSED | `ai-native-s10-b1.spec.ts` "F8-02…F8-05" (pin, no failing-first); FE `s10Followups.test.tsx` |
| F10-03 `axes.plan.registered_source` | B1 + A1 | CLOSED | `ai-native-s10-b1.spec.ts` "F10-03"; FE `readout.test.tsx` |
| BR-78 view-context selection | B1 + A1 | CLOSED (DB half PASS · server test DB 2026-10-24) | `ai-native-s10-b1.spec.ts` "BR-78" (3); `ai-native-s10-b1.db.spec.ts`; FE `verifyBatch.test.tsx` |
| BR-30 / F5-25 PROMPT, uncarded TOOL, SUMMARY exposure rows | B2 | CLOSED | `ai-native-s10-memory.spec.ts` |
| BR-31 exposure facts | B2 + A1 | CLOSED | `ai-native-s10-memory.spec.ts`; FE `readout.test.tsx` (Details facts) |
| BR-33 / F5-26 agent checks, accept, retract | B2 + A1 | CLOSED | `ai-native-s10-memory.spec.ts`; FE `readout.test.tsx`; A1 lane `S10_PROPOSALS` |
| BR-84 core idea / invariants | B2 + A1 | CLOSED | `ai-native-s10-memory.spec.ts`; FE `readout.test.tsx`, `nextVersion.test.tsx` |
| F10-04 review-turn compaction | B2 | CLOSED | `ai-native-s10-memory.spec.ts` |
| F5-02 persisted lexical terms | B2 | CLOSED; residual F14-07 | `ai-native-s10-memory.spec.ts` |
| BR-85 research branch object | B2 | PROPOSED, `OPEN · DECISION` | `BR-85_BRANCH_PROPOSAL.md` (no route) |
| BR-42 / F6-02 / F6-03 `as_of_utc_ms`, `rows_dropped` | C1 | CLOSED; residual F14-01 | `ai-native-job-contract.spec.ts` (6); worker `test_ai_native_analysis_rows_dropped.py` (11) |
| F9-01 dispatch samples | C1 + A1 | CLOSED | `ai-native-dispatch-samples.spec.ts`; FE fixtures rebuilt from the samples |
| F7-12 preview tests on published samples | C1 | CLOSED | worker `test_ai_native_preview_samples.py` (4) |
| BR-26 / F5-03 compressed continuation token | C1 | CLOSED | `ai-native-continuation.spec.ts` (8, 5 failed first) |
| BR-27 / F5-01 read views and `research.read_run_progress` | C1 | CLOSED IN SCOPE; PortalUser operations stay with BR-20 | `ai-native-read-views.spec.ts` (10); uncovered operations 20 → 14 (`RAG_COVERAGE_REPORT.md`) |
| BR-94 send action classification | C1 | CLOSED; residual BR-114, F14-03 | `ai-native-send-action.spec.ts` (5) |
| BR-44, F6-08, F7-08, F10-09, F11-05 snapshot coverage | lead (DX-298) | CLOSED | contracts snapshot 516 → 631 `file_digests` |
| F13-01 01 announcement (DX-296) | A1 | CLOSED as DX-S10-A1-1 | `s10Followups.test.tsx`; `s9F12a.test.tsx` Q-1 updated |
| F13-02 / F13-03 typed unknown words | A1 | CLOSED | `s10Followups.test.tsx`; `readResults.test.tsx` |
| F5-20 readout chip `proposed` | A1 | CLOSED | `readResults.test.tsx` |
| F5-23 composer chips | A1 | CLOSED | `s10Followups.test.tsx` |
| F5-35 card fixtures | A1 | CLOSED (test-side only) | `evidence.test.tsx` |
| F7-15 Path B wording | A1 | wording done; drafting `OPEN · B` (BR-115) | `s10Followups.test.tsx` |
| F7-19 `PREVIEW_RECEIPT` cards on 03 | A1 | CLOSED | `refineCandidate.test.tsx`, `s10Followups.test.tsx` |
| F8-06 `EXPERIMENT_PLAN` cards on 04 | A1 | CLOSED | `verifyProbe.test.tsx`, `s10Followups.test.tsx` |
| F9-02 pause text for a probe head | A1 | CLOSED | `verifyProbe.test.tsx` |
| F10-01 older PROPOSED decisions | A1 | CLOSED | `nextVersion.test.tsx` |
| F10-02 05 `Run this batch` | A1 | CLOSED | `readout.test.tsx` |
| F10-06 capsule selection | A1 | recorded, `OPEN · B` (BR-116) | none (no server read) |
| F10-07 parity preview strokes | A1 | CLOSED | `nextVersion.test.tsx` |
| F11-02 exhaustive reason / attention maps | A1 | CLOSED | `s10Live.test.tsx` |
| F11-03 one consent card state per shell | A1 | CLOSED | `provider.test.tsx` |

## 3. Lanes

| Lane | Machine | Result |
|---|---|---|
| B1 package | Mac | control-api build 0, `tsc --noEmit -p tsconfig.build.json` 0, `test/ai-native` 32 passed / 17 skipped files, 793 passed / 96 skipped / 1 todo; contracts 77 files 1 147 passed; scope 38 files, 0 out of scope |
| B2 package | Mac | build 0, tsc 0, `test/ai-native` 32 / 17 files, 789 passed / 96 skipped / 1 todo; contracts 1 147 passed; 31 files in scope |
| C1 package | Mac | build 0, tsc 0, `test/ai-native` 36 / 16 files, 802 passed / 91 skipped / 1 todo; contracts 1 147; analysis worker 94 tests OK (also with NO_NUMPY), preview worker 56 OK; scope guard 54 rows PASS |
| A1 package | Mac, Node 24.11.1 | `tsc -b` 22 errors, 0 in ai-native; FE 32 files, 545 / 546 twice (the 1 = r2 ledger, fixed by the lead); strict A1 lane `AI_NATIVE_E2E_STRICT=1` 79 / 79 `PASS · fixture`, `vs-s10.spec.ts` `--repeat-each=3` 18 / 18; 41 files in scope |
| Merge (lead, `../s10merge.py`, three-way) | Mac | conflicts resolved by union: error-code and openapi enums, `ids.ts` prefixes, context-planner, contract-spec operation list; flag-off route count 81; benchmark `fixture.json` regenerated; d.ts and snapshot regenerated |
| After merge, before A1 (lead) | Mac | control-api AI Native 846 passed / 101 skipped / 1 todo |
| After A1 (lead) | Mac | FE 32 files, 546 passed; contracts 1 147; scope guard over the full S10 delta 156 rows PASS |
| R2 ledger (lead) | Mac | 5 S10 routes appended (cancel, accept, core-entries, core/approve, selection), `route_count` 329 → 334 |
| Snapshot (lead, DX-298) | Mac | 115 `packages/contracts/ai-native/**` files tracked, 516 → 631 |
| Server DB specs (lead fixes) | server | flag-off DB counts 81 routes, ANALYSIS 11, READOUT 11, CONTEXT_V1 1; s10-memory duplicate expects `AI_NATIVE_IDEMPOTENCY_CONFLICT` (the repository's 23505 mapping); upgrade spec "154 → latest" 6 / 6 |
| Server lanes on the commit tree (control-api AI Native DB lane, FE Node 20, migrations 157 / 158 specs) | server | server primus-research (Node v20.20.2, test DB portal_control, 2026-10-24) on the merged S10 tree: control-api build 0; AI Native DB lane 55 passed / 1 skipped files, 934 passed / 13 skipped / 1 todo (incl. `ai-native-s10-b1.db.spec.ts`, `ai-native-s10-memory.db.spec.ts`, flag-off DB 81 routes, upgrade 154 → latest 6 / 6); FE 32 files / 548 passed ×2 (after the lead's PV14 fixes); `npx vite build` 0; contracts 1 147 passed, snapshot 631 match; worker unittest analysis 94 OK (1 skipped), preview 56 OK (4 skipped) |
| PV14 browser round (incl. F13-04, F13-05) | Mac | PV14 (dist21, Mac headless Chrome, stub 4418): 131 steps, 124 PASS; S10 checks PASS at 1280 / 1440 / 1680 (cancel QUEUED / RUNNING / terminal, subject re-reads with 304, accept / retract, core approve + 409, exposure facts, 05 Prepare without plan read, 04 selection POST, 01 sr region); 2 BUG F13-02 / F13-03 fixed by the lead with tests (`unknownEnum.test.tsx` "unknown command and review states…"); F13-05 contrast 19 states × 3 widths, 3 848 text nodes each, 0 below threshold; F13-04 PASS (manual QuantBT pages identical text with AI Native on / off at 1440); regression at 1440 PASS; NOT_RUN: F7-19 / F8-06 projections, F9-02 probe head, preflight / native_status values (stub carries none); shots `tmp/shots/s10/` (not committed) |

## 4. Migrations

- **157 `ai-native-live-state-v1` (B1):** tables `reuse_verification_order` (identity `created_seq`, `reuse_verification_order_seq_unique`) and `view_selections` (gapless seq per session and view context, `view_selections_seq_unique`, `view_selections_node_shape_check`, target-guard trigger 23514 / 23505); append-only triggers; SELECT / INSERT for `portal_research_runtime`; down retains rows.
- **158 `ai-native-memory-v2` (B2):** `exposure_events.facts` jsonb with `exposure_events_facts_shape_check`; `ai_native_exposure_events_prompt_once_idx`; tables `record_acceptances`, `profile_core_entries`, `profile_core_revisions`, `lexical_observed_terms` with named checks; `memory_v2_target_guard` (23514); append-only triggers (55000); SELECT / INSERT for `portal_research_runtime`; down retains rows.
- **159:** unused (C1 needed none).

## 5. Flags

No new flag (DX-292). `FEATURE_AI_NATIVE_ANALYSIS`: analysis events, cancel route, STOP hook. `FEATURE_AI_NATIVE_EXPERIMENTS`: command and experiment subjects. `FEATURE_AI_NATIVE_CONTEXT_V1`: selection route and snapshot use, UI_SELECTION in the plan, PROMPT / uncarded TOOL / SUMMARY rows, exposure facts, review compaction, persisted lexical terms, read views and `read_run_progress`, send actions (with the family flag). `FEATURE_AI_NATIVE_READOUT`: accept, core-entries, core/approve, acceptance and core projection, `readForTool` core. Flag off: byte-identical to `aa9a9939` by the appended flag-off rows (B1 2, B2 2, C1 3); the gate-chain row and route counts changed to 81 / ANALYSIS 11 / READOUT 11 / CONTEXT_V1 1. The FE reads every new field only when present.

## 6. Reuse report

- S3 runner and governor: cancel reuses SIGTERM → CANCELLED and `failByControl(CANCELLED)`; no new timer or executor (DX-294).
- The existing fan-out (`AN/events.fanout.ts`) and `snapshot.invalidated`: live state adds reasons and an optional `subject`, no new event type (DX-S10-B1-1).
- S7 profile patterns: revision CAS for the core chain, tombstone retract, append-only rows (DX-295).
- S9 F12-B checks: the agent proposals reuse `AI_NATIVE_REF_ACCESS` and the persisted-receipt read-time check.
- S6-B2 services: the dispatch samples are written by the real services with the scripted run authority.
- Existing in-process research services: the read views and `read_run_progress` (scope-only, like S2).
- S9 A1 lane: harness, stubs and journeys extended with two S10 scenarios on the wave-1 samples.
- Tools: `../s7b1/tools/post_patch.py` (openapi), `../mkpatch.py` copies (scope), `tools/gen_open_items.py` amendment reader (it already reads `F*_TODO.md`, DX-289), `tools/gen_coverage_report.py` (C1 mapping applied from `c1_staged/`). No new dependency.

## 7. Leftovers by owner

- **codex (B_CONTRACT, counted with Bobby's Q group):** BR-113 upstream zod for the console / window-compare responses; BR-114 send-action affordance; BR-115 ANALYSIS draft origin (F7-15); BR-116 capsule selection read (F10-06); F14-01 public `rows_dropped`; F14-02 `task_kinds` enforcement for v0; F14-04 cancel beyond the local runner; F14-05 stored upstream progress; BR-53 preview attempts not announced (B1 leftover).
- **Bobby / codex (DECISION):** BR-85 review of `BR-85_BRANCH_PROPOSAL.md`; its flag must be named by an S11 brief.
- **lead:** server lanes and PV14 done (see §Lanes); F14-06 STOP scan cap; commit `commit_plan_s10.py`.
- **thanhvuong (T):** F14-03 document the replay refusal after a flag turned off; F14-07 await the lexical flush (`AN/gateway/read-tools-2.ts:433`, `:438`); F14-10 B1 cancel sample names.
- **Q (cell):** F14-11 worker cancel on a real runner and B2 writes on a real cell (BR-66).
- Open items by owner after S10: `phase-reports/ANX-09.md` §7 (regenerated).

## 8. Discrepancies

- D-S10-1 DX-296 asked for the Activity list kept mounted as the region; A1 built one always-mounted sr-only region fed by streamed rows (DX-S10-A1-1) because a hidden list is not announced and an sr-only full list duplicates the reading order; `s9F12a.test.tsx` Q-1 now expects one region on every 01 tab and no `aria-live` on the list.
- D-S10-2 B1 sample names are swapped: `ai-native/live/samples/analysis-cancel.cancel-requested.json` carries `outcome: CANCELLED`, `analysis-cancel.cancelled.json` carries `CANCEL_REQUESTED`; tests and the lane pick by `outcome` (F14-10).
- D-S10-3 F8-02…F8-05 were delivered in S6 (`AiNativeCommandObservationSchema.progress.native_status`, `AiNativeDispatchAttemptSchema.preflight`, `AiNativeExperimentDetailSchema.counts / ordinal`); S10 has a pin test, no failing-first.
- D-S10-4 The flag-off spec is not purely appended (DX-292): the gate-chain row and route counts changed with each new controller (B1 78, B2 79 / READOUT 11, merged 81); two specs that asserted event positions now assert relative to the named reason (B1); `ai-native-reviews.spec.ts` changed a fixture read time to null and the expected compaction state to `NOTHING_DROPPED` (B2).
- D-S10-5 S10_COMMON listed BR-44, F6-08, F7-08, F10-09, F11-05 as scope exceptions nobody fixes; DX-298 (thanhvuong approval) closed them by the lead's edit of `snapshot.py`, recorded in `SCOPE_MANIFEST.yaml`.
- D-S10-6 B2 cites the lexical flush gap at `read-tools-2.ts:434` on its tree; on the merged tree `observe` is at `:433` and `index.observe` at `:438` (F14-07 cites the merged lines).
- D-S10-7 BR-113: the console and window-compare upstream responses are TypeScript interfaces without a schema (`apps/control-api/src/research/progress.service.ts:225`); C1 checks local shapes; the AVAILABLE companion fixtures are digest-sealed and cannot be re-bound to another run id (DX-S10-C1-7).
- D-S10-8 S10_COMMON says the scope guard runs against `../pushed`; the A1 brief and note use `../sandbox2` (the wave-1 merge) so the diff is A1 only. B2's clone diff also showed `CLAUDE.md` and `upgrade/ai_native_loop/**` differences from how the clone was made, not part of the package.
- D-S10-9 F10-07: the 06 layer rows said "parent solid, child dashed" while the scene drew the candidate with the binding's SOLID stroke; A1 forces the stroke per layer on 06, the binding is unchanged.
- D-S10-10 The S9-Q2 upgrade spec "154 → 156" ran current code on a 156 schema and failed by design once 157 / 158 existed; the lead rewrote it as "154 → latest" (6 / 6 on the server, F14-08).
