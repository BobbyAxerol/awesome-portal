# S11-K4 as-built · the last T leftovers of wave 5 (after K1 / K2 / K3 / F2)

```text
tree:     SCR/sb_s11_k4 (copy of base_w5b = K1 + K2 + K3 + F2) · no git write · no install · no network · no listener · nothing started
evidence: SCR/k4work/ (baseline_vitest.txt, run1_vitest.txt, final_vitest.txt, build.txt, tsc.txt, ff_control_api.txt, ff_control_api_2.txt, ff_frontend.txt,
          ff_worker.txt, fe_lane_1.txt, fe_lane_2.txt, fe_tsc.txt, e2e_tsc.txt, contracts_test.txt, snapshot_check.txt, worker_tests.txt, name_status.txt,
          openapi.before.json, dts.before.d.ts, pack-evals.before.json, packs-manifest.before.json; ff/ = APFS clone of the base tree used for baseline and failing-first)
scope:    python3 -I IMPL/scope_check.py --manifest IMPL/SCOPE_MANIFEST.yaml --diff k4work/name_status.txt --root sb_s11_k4 → rows=22 failed=0 result=PASS (all editable)
```

Whitespace / final-newline scan: 22/22 clean. No hex, `tabIndex` or `scrollIntoView` added. `apps/portal/frontend/tsconfig.tsbuildinfo` byte-equal to base. Shared hunks marked `// S11-K4` (JSON: hunks listed below).

## Files (22: 6 A · 16 M · 0 D)

- control-api src (A): `AN/analysis/worker-admission.ts` (pure rule). (M, marked): `AN/analysis/analysis.ingest.ts` (+28/−3: `admitWorker`, the ingest judges a terminal result first), `AN/analysis/analysis.service.ts` (+16/−2: `analysisActions`, row + ETag facts in `view`), `AN/analysis/analysis.store.ts` (+2: optional `context_revision` on `AnalysisSessionFacts`), `AN/analysis/analysis.repository.ts` (+2/−1: `sessionFacts` selects `s.context_revision`), `AN/session.contract.ts` (+6: optional `available_actions` on `AiNativeAnalysisSchema`), `AN/context/packs/skills.ts` (structured_retrieval 1.1.0 in place + appended `STRUCTURED_RETRIEVAL_V100_RETIRED`), `AN/context/packs/registry.ts` (+7/−2).
- control-api tests (A): `test/ai-native-s11-k4.spec.ts` (10), `test/ai-native-s11-k4.db.spec.ts` (2, skipped without `TEST_DATABASE_URL`). (M, marked): `test/ai-native-context.spec.ts` (registry ref list: structured_retrieval 1.1.0 + retired 1.0.0; `SKILL_PACKS` 13 → 14), `test/ai-native-s11-c1.spec.ts` (S11 pack name list gains the retired entry).
- Worker docs (M): `WK/README.md` runbook step 1. Test (A): `apps/portal/backend/tests/ai_native/runtime_worker/test_ai_native_runtime_cleanup_k4.py` (2).
- Frontend (M, marked): `FE/screens/AnalysisCard.tsx` (card row from the read's affordance; `COUNTER_CARD_NOT_OFFERED`), `FE/__tests__/writeIndicator.test.tsx` (existing card test serves the row; appended describe ×2), `apps/portal/frontend/e2e/ai-native/sc-analysis.ts` (stub analysis read carries the row, mirror of the server gate; keeps journey A9 valid).
- Contracts: `openapi/ai-native-session.openapi.json` hand patch (one contiguous hunk: `AiNativeAnalysis.properties.available_actions`, array ≤ 4 of `$ref ActionAffordance`, not required; JSON load / `dumps(indent=2, ensure_ascii=True)` round-trips the file byte for byte, then `s7b1/tools/post_patch.py`; sha256-16 `85175db7aac1f149`). `generated/ai-native-session.d.ts` regenerated with `npm run generate:ai-native-session` (local openapi-typescript 7.13.0; +2 lines; `fea2b812d6ccf649`). `ai-native/evals/packs-manifest.v1.json` regenerated (`S7_WRITE_PACKS_MANIFEST=1 npx vitest run test/ai-native-context.spec.ts -t "pack registry metadata"`; `44c3d240bafdd743`). `ai-native/evals/pack-evals.v1.json` hand edit (hunks: the three `skill:structured_retrieval:1.0.0` → `1.1.0` refs in PE-S03 / PE-S04 / PE-S08, and one contiguous `tool_guidance_cases` block before `injection_expectations`; `ed8b3fa8115c0dd1`). New sample (A): `ai-native/live/samples/analysis.counterexample-affordance.json` (written by the real service with `S11K4_WRITE_SAMPLES=1`, checked by zod + the OpenAPI validator; `f0c1be3b5ea8ffb0`).

## Items

Failing-first (base sources in `k4work/ff`, new tests copied in): control-api `ff_control_api.txt` 8 of 10 FAIL (base contracts) and `ff_control_api_2.txt` 8 of 10 FAIL (new contracts via `PORTAL_CONTRACTS_DIR`, base sources); the 2 passing are the guards (unaffected results stay SUCCEEDED; analysis flag off). Frontend `ff_frontend.txt` 2 of 64 FAIL (the two new card cases). Worker `ff_worker.txt` 2 of 2 FAIL.

| id | what was built | failing-first test | result |
|---|---|---|---|
| 1 · K1 leftover (0.1.0 results) | Checked first: the worker reports `worker_package: "ai_native_analysis"` (`run_job.py` `WORKER_PACKAGE`), `ai-native-analysis-py` is its distribution name (`PACKAGE_NAME`); 0.1.0 labels a forward bar that opens by the cutoff (S11-C1 fix, K1 bump to 0.1.1). `worker-admission.ts`: a terminal result from either name at 0.1.0 for an EPISODES / EVENT_STUDY analysis with `labels_allowed` and an effective cutoff (`spec.cutoff_utc_ms ?? binding.cutoff_utc_ms`, the job's own rule; an unreadable binding counts as a cutoff, fail closed) is recorded FAILED `WORKER_VERSION_UNSUPPORTED`: no artifact manifest (staged files stay in staging, cleanup handles them after the ack), `episode_set: null` (no label shown), `failure { code, detail }` naming the worker, the fix version and the reported status; usage, coverage, tails, enforcement and reproducibility kept (the read's `code.image` shows `ai_native_analysis@0.1.0`); reservation released and outbox acked as any terminal. A CANCELLED report keeps CANCELLED with nothing admitted. The ingest judges the result before its replay check, so a resend replays FAILED (never 409). 0.1.1+, other packages, labels off, no cutoff, CANDLE_FEATURES / FORMULA: unchanged | s11-k4 › item 1 ×3 FAIL on base (pure rule, EPISODES refusal + replay, binding cutoff + EVENT_STUDY); control "unaffected" passes on both · db spec ×1 | PASS · DB NOT_RUN (Mac) |
| 2 · K1 leftover (pack names research.diagnose) | `skill:structured_retrieval:1.1.0` (ANALYSIS / EXPERIMENT, the kinds that are offered `research.diagnose`): required tool `research.diagnose`; body says when (why questions about an alpha, a stored hypothesis, a run or version that did not hold up; on the pinned alpha with the pinned experiment), what it does and does not do (records nothing, runs nothing) and when not (a plain lookup: read the source); one output expectation and one forbidden claim; changelog 1.1.0 S11-K4; source basis + `context/diagnose.ts`. Digest `sha256:43f3834b…` (482 tokens est.). `skill:structured_retrieval:1.0.0` stays registered with its published digest `sha256:143b2b19…`, `NOT_AUTO_SELECTED`, no task kind (DX-S11-K4-3). Eval refs: 1.1.0 + `s11-k4 › research.diagnose guidance`; retired + `s11-k4 › retired structured_retrieval 1.0.0 resolves`. `pack-evals.v1.json`: refs bumped, `PE-T01` tool guidance case. Prompt-injection negatives (`s11-c1 › A: §4.3 prompt injection`) pass unchanged; the loader verifies the registry at import | s11-k4 › item 2 ×2 FAIL on base | PASS |
| 3 · F2 leftover (per-card Find counterexamples) | Every analysis read (`GET analyses/{aid}` and every response built from it: create, rerun, cancel) carries optional `available_actions: [analysis.find_counterexamples]` for THIS analysis: `counterexampleGate` on it vs the session's last MARKET pin, the F2 reasons (`NO_EPISODE_ANALYSIS` with "not finished" / "no predicate with a single negation", `NO_MARKET_BINDING`, `NOT_COMPARABLE`), `context_revision` = the session row's revision (memory facts without it → 0, as drafts / capsules rows). The row's facts enter the analysis ETag (a pin change moves it). Re-checked at execution by F2's `counter_of_analysis_id` path in `episodes()` (same gate on the same analysis), proven equal case by case (offered → scan admitted; NOT_COMPARABLE / NO_MARKET_BINDING / unfinished → 409 `AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED`). Analysis flag off → the service and the route are off (nothing published). FE card: `actionState(findAffordance(analysis.available_actions, id, analysis_id), COUNTER_CARD_NOT_OFFERED, no session)`; disabled → `reasonText` + server detail; no row → "analysis.find_counterexamples is not published for this analysis"; a click on a disabled row sends nothing | s11-k4 › item 3 ×3 FAIL on base · writeIndicator › S11-K4 ×2 FAIL on base · db spec ×1 | PASS · DB NOT_RUN (Mac) |
| 4 · K3 leftover (README) | Runbook step 1 states the K3 rule: staging candidates only with `transport/acked/<attempt>.json`; `QUEUED` / `LIVE_CLAIM` / `RESULT_NOT_INGESTED` / `NOT_ACKED` reported and never deleted whatever their age; acked marker kept while its staging attempt exists (`STAGING_PRESENT`); symlinks never followed or deleted. The test reads the reasons from `cleanup._not_ingested_reason` itself | runtime_worker › test_ai_native_runtime_cleanup_k4 ×2 FAIL on base | PASS |

## Verification (Mac, 2026-10-25)

- control-api: `npm run build` exit 0; `npx tsc --noEmit -p tsconfig.build.json` exit 0; `npx tsc --noEmit -p tsconfig.json` 319 errors (the known base count), 0 in any K4 file.
- `npx vitest run test/ai-native` (final_vitest.txt): 98 files (1 failed, 64 passed, 33 skipped); 1 354 tests (1 failed, 1 197 passed, 155 skipped, 1 todo). Baseline on the base clone (baseline_vitest.txt): 96 files (1 failed, 63 passed, 32 skipped); 1 342 tests (1 failed, 1 187 passed, 153 skipped, 1 todo). Delta +10 passed (s11-k4), +2 skipped (k4 db). The one failure is pre-existing: `ai-native-rag-eval.spec.ts` expects mapping 0.4.0 in the clone's docs mirror (0.3.0).
- Frontend: `npx tsc -b` 22 errors, all `src/research/**` casing (known), 0 in `features/ai-native`; `npx tsc --noEmit -p e2e/ai-native/tsconfig.json` exit 0. FE lane ×2 (`src/features/ai-native`, `r2Ledger.test.ts`, `disabledReason.test.ts`, `tokens.test.ts`): 44 files / 673 passed, both runs.
- contracts `npm test`: 77 files / 1 147 passed. `tooling/snapshot.py --check` (read-only): drifted pack-evals, packs-manifest, d.ts, openapi (+1 new sample untracked) → lead regenerates (base matched 657).
- Worker stdlib `python3 -I -B -m unittest discover -s . -t .`: analysis_worker 98 OK (1 skip), preview_worker 56 OK (3 skip), runtime_worker 37 OK (1 skip; +2).
- Strict browser lane: NOT_RUN (needs a local listener, outside this package's limits). Journey A9 clicks the card's `Find counterexamples`; the stub now serves the row (`sc-analysis.ts`), type-checked only.

## Migrations · flags · routes · error codes · contract files

- Migrations: none (171 unused). `WORKER_VERSION_UNSUPPORTED` fits `analysis_attempts.reason_code` (pattern CHECK, 148) and the detail jsonb; the revision is an existing column. Nothing added to the upgrade spec.
- Flags: none new. Item 3 rides FEATURE_AI_NATIVE_ANALYSIS; item 2 changes the context v1 pack only (flag off = core-policy:0.1.0, unchanged). Flag-off totals unchanged (98); no flag-off row needed (no route, no default-off behaviour).
- Routes: none; no R2 ledger rows (ledger 351 unchanged).
- Error codes / reason codes: none added to enums (`WORKER_VERSION_UNSUPPORTED` is an attempt reason code, free pattern).
- Contract files for the snapshot (lead regenerates): new `ai-native/live/samples/analysis.counterexample-affordance.json`; drifted `openapi/ai-native-session.openapi.json`, `generated/ai-native-session.d.ts`, `ai-native/evals/packs-manifest.v1.json`, `ai-native/evals/pack-evals.v1.json`.

## Decisions (DX-S11-K4-n, each with its rollback)

1. A 0.1.0 result for a label-gated job with a cutoff ends its attempt FAILED `WORKER_VERSION_UNSUPPORTED` with nothing admitted (not PARTIAL, not a hidden label): the result cannot be told apart from a conforming one by its bytes, only by the version, and a rerun on a current worker is the honest path. CANCELLED keeps its status (the cancel is the user's). Rollback: `ingest` uses `reported` again (one line) and delete `worker-admission.ts`.
2. The rule matches an explicit list (`ai_native_analysis` and `ai-native-analysis-py` at 0.1.0), not a semver range: only 0.1.0 ever shipped the old rule, and an unknown version string is never refused by accident. Rollback: empty the list.
3. A pack bump keeps the old version registered and never selected (core-policy 0.1.0 / 0.2.0 precedent): a plan recorded with `skill:structured_retrieval:1.0.0` still resolves by ref + digest in the materializer. Rollback: drop the `.concat(...)` in `registry.ts` (stored 1.0.0 plans then refuse `PACK_NOT_REGISTERED` / a materialize digest mismatch).
4. The per-analysis row lives on the analysis read (the card reads `GET analyses/{aid}`), not on the list summaries: the list and its ETag stay as they were and no second gate source appears. Rollback: drop `analysisActions` and the optional field (the card shows the typed absence).
5. The row's context revision comes from the session row (`sessionFacts`), and its facts enter the analysis ETag, so a pin change revalidates the read. Rollback: the two repository lines and the ETag spread.
6. The e2e stub mirrors the server gate for the analysis read (fixture world, not a server claim), so the strict lane's A9 keeps exercising the server-driven card. Rollback: the `withCounterRow` call.

## Proposal blocks

None (no protected producer involved).

## Leftovers

| item | owner |
|---|---|
| Run `ai-native-s11-k4.db.spec.ts` on the server test DB | T (lead, server lane) |
| Contracts snapshot regeneration (+1 sample, 4 drifted) | T (lead) |
| Strict browser lane on the merged tree (A9 with the served row; walkers that render 02 cards) | T (lead) |
| Docs: hand-off / register rows for the K1 leftovers (ingest refusal, pack) and the F2 per-card leftover now closed; `CONTEXT_AND_CACHE_POLICY.md` pack table (structured_retrieval 1.1.0, retired 1.0.0); the IMPL copy of the WK README if mirrored | T (lead docs) |
| Model use of the guidance on a real provider | P / NOT_RUN |

## Discrepancies

1. The brief names the worker `ai-native-analysis-py` 0.1.0; results carry `worker_package: "ai_native_analysis"` (the module name). Both names are matched (`worker-admission.ts`).
2. The brief offers list or read items for item 3; only the read carries the row (DX-S11-K4-4).
3. Beyond the brief's file list, each needed by an item and marked: `analysis.store.ts` / `analysis.repository.ts` (context revision), `test/ai-native-s11-c1.spec.ts` (pack name list), `apps/portal/frontend/e2e/ai-native/sc-analysis.ts` (journey A9).
4. The retired `structured_retrieval` 1.0.0 entry (DX-S11-K4-3) is an addition the brief did not ask for; without it a stored plan would stop resolving.

## Lead audit (wave 5 merge, 2026-10-25)

- Merged three-way into `../sandbox6` over `../base_w5` (K4 over `../base_w5b`). Conflicts resolved by the lead: `gateway/policy.ts` (K1 catalog + K2 side-effect filter combined), `provider/conformance/harness.ts` and `test/ai-native-flag-off.spec.ts` (K2 / K3 / K1 appends kept), `session.contract.ts`, `aiNativeRefusal.ts`, `refusal.test.ts` (codes 171), openapi by JSON three-way merge (error-code enum union), d.ts regenerated, snapshot 658 (TRACKED entries for the new bridge fixtures, the hypotheses sample and the counterexample-affordance sample, DX-298 scope); K3's bridge validator copied into IMPL `bridge/` and `tools/validate_bridge_fixtures.py` (25 fixtures PASS).
- Mac lanes on the merged tree: control-api `test/ai-native` 1 187 passed (before K4) with only the known clone artefact (rag-eval 0.3.0 mirror); FE 671 (before K4); contracts 1 147; worker OK; strict browser lane 139 / 139 `PASS · fixture` (before K4).
- Server lane (test DB, every DB spec incl. K1 / K2 / K3 / G1 / e1.db S13): control-api 1 324 passed / 17 skipped / 1 todo (before K4), FE 671 ×2, contracts 1 147, snapshot 657, worker OK. Final numbers after K4 in `S11_CLOSEOUT.md`.
- Accepted as written, including the package's corrections of the audit (where it showed the audit claim was partly wrong).
