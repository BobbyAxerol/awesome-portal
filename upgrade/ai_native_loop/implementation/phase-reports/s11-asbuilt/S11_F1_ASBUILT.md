# S11-F1 as-built · the last T asks (brief write, baseline comparability, effort level, Q1-OBS, e2e)

Tree `../sb_s11_f1` (copy of `../base_w4` = 839e2f02). No git write, no install, no network, no listener beyond the strict-lane script. Scope (diff against `../base_w4`, skipping node_modules, dist, *.tsbuildinfo): 58 paths, all inside the F1 file list (`AN/**` outside `AN/bridge/**`, `MIG/1723680000165_*`, `apps/control-api/test/ai-native*`, samples, the openapi hand patch + regenerated d.ts, `FE/**`, `apps/portal/frontend/e2e/ai-native/**`). `tsconfig.tsbuildinfo` restored from base (byte-equal). Every changed file ends with exactly one newline, no trailing whitespace; no hex, `tabIndex` or `scrollIntoView` added in product sources. Shared hunks are marked `// S11-F1`.

## Files

- Backend new (A): `briefs/briefs.contract.ts`, `briefs/briefs.service.ts`, `briefs/briefs.controller.ts`, `context/effort-level.ts`, `memory/baseline.contract.ts`, `memory/baseline.logic.ts`, `memory/baseline.service.ts`, `memory/baseline.controller.ts`.
- Backend shared (M, marked): `session.contract.ts` (action `brief.save` after `experiments.stop_continuation`, 2 error codes, `AiNativeEffortLevelSchema`, `axes.effort_level?`), `session.store.ts` / `session.memory-store.ts` / `session.repository.ts` (optional brief revision methods), `session.service.ts` (effort level, last optional constructor param), `commands.ts` (op id), `ids.ts` (`sbr`), `memory/memory.contract.ts` (`details.current_brief_seq`), `ai-native.module.ts`; Q1-OBS-3: `experiments/continuation.logic.ts`, `continuation.read.ts`, `experiments.store.ts`, `experiments.memory-store.ts`, `experiments.repository.ts`, `experiments.service.ts`.
- Migration (A): `1723680000165_ai-native-session-briefs-v1.sql`.
- Tests (A): `test/ai-native-s11-f1.spec.ts` (12: 11 run, 1 sample-regeneration `runIf`), `test/ai-native-s11-f1.db.spec.ts` (4, skipped without `TEST_DATABASE_URL`). (M, marked): `ai-native-flag-off.spec.ts` (2 GATE_CHAINS rows, totals 95 → 98, appended describe ×2), `ai-native-flag-off.db.spec.ts` (98), `ai-native-session.contract.spec.ts` (imports, action list, 3 op ids), `ai-native-upgrade.db.spec.ts` (table, function, named constraints).
- Contracts: openapi hand patch (`+917/−1`: the only removed line is the old last error code gaining a comma; JSON round-trips byte for byte, then `s7b1/tools/post_patch.py`; sha256-16 `220d5f2dd686b4f8`); d.ts regenerated with `npm run generate:ai-native-session` because the FE type-checks against it (`b36e44ecdda9f7f3`). New samples (A): `ai-native/briefs/samples/brief-empty.json` (`623aedca70cca9d9`), `brief-two-revisions.json` (`88f8f72cbe659214`), `ai-native/baseline/samples/baseline-batch-pairs.json` (`db5b4e0f7f27742f`), `baseline-no-baseline.json` (`e8923719ef52bece`), `baseline-probe-not-comparable.json` (`f986dc3e18cb7c86`). Built by the services (`S11F1_WRITE_SAMPLES=1`), checked against zod + OpenAPI by the spec.
- Frontend new (A): `state/brief.ts`, `screens/BriefCard.tsx`, `screens/BaselineCompare.tsx`, `__tests__/s11F1.test.tsx` (10). (M, marked): `api/types.ts`, `api/aiNativeClient.ts`, `api/queryKeys.ts`, `api/aiNativeRefusal.ts`, `state/axes.ts`, `state/verifyContinuation.ts`, `screens/StartResearch.tsx`, `screens/ReadResults.tsx`, `aiNative.css`; tests changed by design: `refusal.test.ts` (code count +2), `screens.test.tsx` (new no-session sentence).
- E2E new (A): `sc-s11f.ts`, `journeys-s11f.ts`, `vs-s11f.spec.ts`. (M, marked): `stubs.ts` (the brief read 404s with the context v1 code when no scenario holds it), `zodcheck.ts` (+ briefs / baseline zod modules), `a11y.spec.ts` (+ 4 walkers).

## Items

| Item | What was built | Failing-first test | Result |
|---|---|---|---|
| (a) Brief revision write | `GET sessions/{sid}/brief` (head, history ≤ 20, `brief.save` affordance re-checked at execution: owner, ACTIVE, store methods; ETag) and `POST sessions/{sid}/brief/revisions` (`{expected_seq, fields, idempotency_key}`; 201 / 200 replay; CAS → 409 `AI_NATIVE_BRIEF_REVISION_CONFLICT` with `details.current_brief_seq`; not ACTIVE → 409 `AI_NATIVE_BRIEF_NOT_WRITABLE`; store without methods → typed disabled / 503); append-only rows, receipt + audit; never touches a turn, task or context revision; behind FEATURE_AI_NATIVE_CONTEXT_V1. FE: `Edit brief` from the server's affordance, dialog with the four fields, Save against the revision read, card redraws only from the re-read, 409 keeps the typed text and names the current revision, unchanged form sends nothing; Context `brief` row | s11-f1 › brief ×2 (module missing on base) · db spec · s11F1.test (card ×4) · e2e `s11f-brief-baseline` F1–F4 | PASS (DB NOT_RUN, Mac) |
| (b) Baseline comparability read | `GET sessions/{sid}/baseline-comparability?experiment_id&node_id` (readout guard): pairs from the compiled comparison (plan comparability) and the persisted evidence reads; five facts LANE / REVISION / WINDOW / DATA / COST_MODEL with SAME / DIFFERENT / INTENDED / UNKNOWN; `NOT_COMPARABLE` lists `differing`, `INSUFFICIENT_BINDING` lists `missing`, `NO_BASELINE` with absence `NO_EXPERIMENT` / `BASELINE_NOT_DECLARED`; `values: "NOT_COMPUTED"` (no metric field exists in the shape). FE: 05 Actions `Compare with baseline` (one GET for the readout scope, dialog of facts, one polite line; refusal announced and kept on the row) | s11-f1 › baseline ×3 (missing on base) · samples · s11F1.test (dialog, 05 screen) · e2e F5 | PASS |
| (c) Effort level | `axes.effort_level` (context v1 on only): from the latest stored task kind (CHAT / REVIEW → E0, ANALYSIS → E1, AUTHORING → E2) or, for EXPERIMENT, the head plan kind (probe E3, batch E4); typed absence `NO_TASK` / `PLAN_NOT_STORED`; E5 never derived; in the snapshot ETag facts. FE Context `level` row | s11-f1 › effort ×2 (missing on base) · s11F1.test level rows · e2e F4 (NO_TASK) | PASS |
| (d) Q1-OBS-3 | Rule 1b: a consented continuation is STOPPED `APPROVER_MEMBERSHIP_ENDED` (sticky) when the START's person is no member or their membership began after the START (`workspace_members.joined_at` via optional `memberSince`); evaluated only on stored rows (not the START pre-check); FE words for the code | s11-f1 › OBS-3 ×2 (assertion FAIL on base) · db spec memberSince · s11F1.test words | PASS |
| (d) Q1-OBS-1, OBS-2 | Not changed: decision lines DX-S11-F1-6 / 7 | — | RECORDED |
| (e) e2e | `s11f-verify-inputs` (INCOMPLETE WORKSPACE_REVISION plan → B1 contract prefill → Check plan → READY_TO_APPROVE), `s11f-verify-continuation` (STOPPED → Continue the rest → per-node route 12 steps → DONE), `s11f-next-capsules` (Details history, not-JSON blocked, import of the published manifest), `s11f-brief-baseline`; each at 1280 / 1440 / 1680 and under axe | lane | see Strict lane |

## Migrations, flags, routes

- Migration 165 `ai_native.session_briefs`: purpose-named `session_briefs_fields_not_blank_check` (COALESCE(field ~ '\S', true)) and `session_briefs_seq_unique (session_id, seq)`; `ai_native.session_brief_target_guard()` (author owns the session in the workspace, gapless seq); append-only trigger; runtime SELECT / INSERT only. No jsonb column.
- Flags: none new. Brief + effort level ride FEATURE_AI_NATIVE_CONTEXT_V1; baseline rides FEATURE_AI_NATIVE_READOUT. Flag-off route total 95 → 98.
- Error codes (2, `AI_NATIVE_` prefix, FE CODES / copy updated): `AI_NATIVE_BRIEF_REVISION_CONFLICT`, `AI_NATIVE_BRIEF_NOT_WRITABLE`.
- Routes for the R2 ledger (lead appends; ledger 348 → 351):
  - `{"route": "GET /api/v1/quantbt/ai-native/sessions/:sessionId/brief", "controller": "ai-native/briefs/briefs.controller.ts", "interaction_class": "INTERACTION_READ", "consumer": "FRONTEND", "unused_capability": false, "evidence": "S11-F1 (AI Native, FEATURE_AI_NATIVE + CONTEXT_V1): 01 research brief card and Context brief row read the head revision, history and the brief.save affordance.", "owner": "claude", "test_owner": "claude"}`
  - `{"route": "POST /api/v1/quantbt/ai-native/sessions/:sessionId/brief/revisions", "controller": "ai-native/briefs/briefs.controller.ts", "interaction_class": "PORTAL_MUTATION", "consumer": "FRONTEND", "unused_capability": false, "evidence": "S11-F1 (AI Native, FEATURE_AI_NATIVE + CONTEXT_V1): 01 Edit brief saves one append-only revision against the revision read (CAS on seq); origin + CSRF; idempotency key; never edits a turn.", "owner": "claude", "test_owner": "claude"}`
  - `{"route": "GET /api/v1/quantbt/ai-native/sessions/:sessionId/baseline-comparability", "controller": "ai-native/memory/baseline.controller.ts", "interaction_class": "INTERACTION_READ", "consumer": "FRONTEND", "unused_capability": false, "evidence": "S11-F1 (FEATURE_AI_NATIVE_READOUT): 05 Compare with baseline reads five comparability facts per pair; values NOT_COMPUTED.", "owner": "claude", "test_owner": "claude"}`
- New contract files for the snapshot (646 → 651): the 5 samples above; drifted: `openapi/ai-native-session.openapi.json`, `generated/ai-native-session.d.ts`.

## Decisions (DX-S11-F1-n)

1. The brief is a session artifact behind context v1, written only by the owner on an ACTIVE session; a saved brief is not pinned (pinning stays `context.update`); revisions are whole-field replacements, NULL = not set, history capped at 20 in the read.
2. `brief.save` is placed after `experiments.stop_continuation` in the ActionId enum so the S5 tail guard and the S11-B2 send-kind slice keep their positions.
3. REVISION fact = `client.engine_release_id` + `client.config_digest` from the compiler; the evidence revision on both sides is a precondition (missing → INSUFFICIENT_BINDING), not a difference; LANE comes from the evidence reads (EVIDENCE card = HISTORICAL, READ_RECEIPT = ref lane).
4. Compare with baseline is a read, offered whenever the readout is offered (memory flags); it never ranks, never computes a delta, and an uncontrolled difference outside the five facts keeps NOT_COMPARABLE with empty `differing` and the axis named in `uncontrolled_differences`.
5. Effort level comes only from stored task kind (bounded by the F14-02 task_kinds enforcement) and the head plan kind; a plan read that fails is `PLAN_NOT_STORED`, never a fallback level; E5 (full verification) is never derived here.
6. Q1-OBS-1 (draft text holds the author's own words + digests in a workspace draft): by design (DX-112), not a T defect; no change.
7. Q1-OBS-2 (conservative label): kept as is, already pinned by a test; changing it would loosen a typed state.
8. Q1-OBS-3: implemented as derived sticky rule 1b from `workspace_members.joined_at`; no new table, no write on membership change; a restored member continues only by a new START.
9. The 01 brief card stays after the first turn while the brief read succeeds (a brief can be written on an active session); with context v1 off it hides after the first turn as before.
10. The brief dialog's Save uses `aria-disabled` while pending (a disabled button dropped focus out of the dialog and Esc stopped working; found by the e2e walker).

## Proposal blocks

None: no protected producer (bridge, research producers) needed a change.

## Strict browser lane (Q-24)

Command (frontend dir): `node scratchpad/a1/build_a1.mjs <frontend> scratchpad/a1/dist_s11f`, then `AI_NATIVE_E2E_STRICT=1 AI_NATIVE_E2E_BASE_URL=http://127.0.0.1:4418 AI_NATIVE_E2E_OUT=scratchpad/a1/out_s11f AI_NATIVE_E2E_DIST=scratchpad/a1/dist_s11f npx playwright test -c e2e/ai-native/playwright.config.ts`. Environment: macOS 26.5.1 (Darwin 25.5.0), system Google Chrome (`channel: chrome`), Playwright 1.62.1, Node v24.11.1; data = `page.route` stubs on contract samples + FE fixtures, every body zod-checked. Label `PASS · fixture`.

Result: **123/123 PASS · fixture** (11.4 min), 0 unhandled requests, 0 zod failures in every receipt; log `scratchpad/a1/s11f_final.log`, receipts `scratchpad/a1/out_s11f/`. Per spec (passing rows in the log): a11y 37 (33 + 4 S11-F1 walkers), fonts-routes 7, load-client 1, recovery 12, vs-a 6, vs-b-fixture 3, vs-c 3, vs-d 6, vs-e-partial 3, vs-f 3, vs-g 3, vs-s10 6, vs-s11 21, vs-s11f 12 (A1's per-spec list sums to 108 for its 107; the total is the log's). Baseline on this tree before the new walkers: 107/107 (`scratchpad/f1work/e2e_try1.log`). One product bug found by the lane and fixed: DX-S11-F1-10 (Esc after a refused brief save).

New walkers: `s11f-verify-inputs` (I1–I3), `s11f-verify-continuation` (C1–C4), `s11f-next-capsules` (K1–K3), `s11f-brief-baseline` (F1–F5).

## Leftovers

| Item | Owner |
|---|---|
| R2 ledger rows (3, above); d.ts already regenerated; contracts snapshot regeneration (openapi, d.ts, 5 new samples) | T (lead) |
| DB specs `ai-native-s11-f1.db.spec.ts`, `ai-native-upgrade.db.spec.ts`, `ai-native-flag-off.db.spec.ts` on the server test DB | T (lead) |
| Migration order: node-pg-migrate checks order by default; a persistent DB that already applied 166 refuses 165. Fresh test DBs are fine; rename to 167 if any kept DB has 166 | T (lead decision) |
| A level for E5 / budget-based levels (needs a stored source) | P (product) |
| Real backends on the lane (fixture only) | Q-ACCESS / lead server lane |

## Discrepancies

- Hi-fi 01 shows the brief card only before the first message; product keeps it after turns while the brief is readable (DX-9), otherwise no way to write a brief on an active session.
- The baseline sample `baseline-probe-not-comparable` is built by the pure logic (the service has no published probe-with-baseline seed); the batch and no-baseline samples come from the service.
- The e2e continuation step answers are `s6DispatchResult` (route12-accepted sample) + continuation, the shape of `continuation-step-accepted`, since that sample is keyed to another experiment; the plan compile answer is `ready-to-approve` re-keyed with `spec` = the request.
- Existing lane before the new walkers (this tree, brief stub only): 107 / 107 PASS (`f1work/e2e_try1.log`).

## Verification

- control-api `npm run build`: 0 · `npx tsc --noEmit -p tsconfig.build.json`: 0 errors.
- `npx vitest run test/ai-native`: 84 files (55 passed, 1 failed, 28 skipped) · 1256 tests (1115 passed, 1 failed, 139 skipped, 1 todo); base 82 / 1238 (1102 passed). The 1 failure is the known `ai-native-rag-eval` manifest test (pre-existing, unchanged).
- Failing-first: `f1work/ff_control_api.txt` (base sources + new spec: 11 failed / 1 skipped; modules missing, OBS-3 by assertion); `f1work/ff_frontend.txt` (base FE + new/changed tests: 3 files fail, s11F1 at import, refusal + screens by assertion).
- frontend `npx tsc -b`: 22 errors, 0 in `features/ai-native` (the 22 known) · `npx tsc --noEmit -p e2e/ai-native/tsconfig.json`: 0.
- FE lane ×2: 42 files / 646 tests, 645 passed, 1 failed both runs: `r2Ledger.test.ts`, only the 3 new routes awaiting ledger rows (base 41 / 636).
- contracts `npm test`: 77 files / 1147 tests PASS.
- Strict lane: 123/123 PASS · fixture (above).

## Lead audit (CL-08, 2026-10-25)

- Merged into `../sandbox5` over 839e2f02. Migration renamed `1723680000165_…` → `1723680000167_ai-native-session-briefs-v1.sql` (DX-314: node-pg-migrate checks order, so a database already at 166 would refuse 165); header, upgrade spec, `ai-native-s11-f1.db.spec.ts`, `session.repository.ts`, `ids.ts`, `session.memory-store.ts`, `session.store.ts` references updated.
- R2 ledger: the 3 routes appended (348 → 351), append-only. A lead attempt to also flip 28 consumed S4 rows to `unused_capability: false` (F7-16) was reverted before any commit: the manifest allows the ledger append-only (`max_deleted_lines: 2`), so F7-16 stays Q-ACCESS (DX-313).
- Contracts snapshot regenerated: 651 tracked files, `--check` OK.
- Server lane (Node v20.20.2, test DB): control-api `test/ai-native` 1 239 passed / 16 skipped / 1 todo (F1 DB spec, upgrade 154 → 167, flag-off DB 98 included); FE lane 646 / 646 twice (the r2Ledger failure of the package lane is gone with the rows); vite build 0; contracts 1 147; worker suites OK.
- VS-G journey notes (F15-28) brought up to S11 by the lead in `e2e/ai-native/journeys.ts` (text only; G3's check unchanged); e2e `tsc` OK.
- Accepted: decisions DX-S11-F1-1…10; discrepancies stand as written.
