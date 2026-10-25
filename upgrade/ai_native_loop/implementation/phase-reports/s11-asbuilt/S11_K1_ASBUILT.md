# S11-K1 as-built · RAG / context / profile / budget audit fixes (wave 5)

```text
tree:     SCR/sb_s11_k1 (copy of base_w5 = b621d17e) · no git write · no install · no network · no listener · nothing started
evidence: SCR/k1work/ (baseline_vitest.txt, run1_vitest.txt, run2_vitest.txt, final_vitest.txt, ff_control_api_1.txt, ff_control_api_2.txt,
          ff_worker.txt, worker_tests.txt, contracts_test.txt, build.txt, name_status.txt, openapi.before.json, ff/ = base sources used for failing-first)
scope:    python3 -I IMPL/scope_check.py --manifest IMPL/SCOPE_MANIFEST.yaml --diff k1work/name_status.txt --root sb_s11_k1 → rows=28 failed=0 result=PASS
```

Every audit row was checked against base_w5 before any change (evidence in the item table). Whitespace / final-newline scan: 28/28 clean. Shared hunks are marked `// S11-K1` (JSON: contiguous hunks listed below). `tsconfig.tsbuildinfo` byte-equal to base.

## Files (28: 9 A · 19 M · 0 D)

- control-api src (A): `AN/context/alpha-context.ts` 202, `AN/context/budget-ref.ts` 80, `AN/context/diagnose.ts` 190, `AN/gateway/diagnose.args.ts` 25, `AN/gateway/diagnose.tool.ts` 119, `AN/profile/hypotheses.ts` 161.
- control-api src (M, marked): `context/reasoning.ts` (+24, appended block), `context/compiler.ts` (+12), `context/context-ledger.ts` (+23/−4), `context/context-planner.ts` (+22/−1), `context/evidence-cache-reader.ts` (+36/−9), `gateway/agent-gateway.ts` (+3/−1: the budget_ref hunk + its import only), `gateway/policy.ts` (+49/−3), `gateway/tool-registry.ts` (+3), `profile/profile.service.ts` (+21/−5), `provider/egress-classes.ts` (+3), `provider/materialize/render.ts` (+9/−1), `session.contract.ts` (+41, appended schemas + 3 optional profile fields).
- Tests (A): `test/ai-native-s11-k1.spec.ts` (17: 16 run, 1 sample-regeneration `runIf`), `test/ai-native-s11-k1.db.spec.ts` (2, skipped without `TEST_DATABASE_URL`). (M, marked): `ai-native-flag-off.spec.ts` (+29, appended describe ×2), `ai-native-context.spec.ts` (REVIEW subset + `research.diagnose`; two `catalogForMode` comparisons), `ai-native-tool-schemas.spec.ts` (samples for the new tool, count 35 → 36).
- Worker (M): `WK/ai_native_analysis/__init__.py` (`PACKAGE_VERSION` 0.1.0 → 0.1.1), `WK/README.md` (version line). Test (A): `apps/portal/backend/tests/ai_native/analysis_worker/test_ai_native_analysis_s11_k1.py` (2).
- Contracts: `openapi/ai-native-session.openapi.json` hand patch (`+179/−1`, JSON load / `json.dumps(indent=2, ensure_ascii=True)` + final newline, which round-trips the file byte for byte, then `s7b1/tools/post_patch.py`; three contiguous hunks: the `AiNativeAlphaProfile` description line, its properties `open_hypotheses` / `rivals` / `hypotheses_truncated`, and components `AiNativeOpenHypothesisReason`, `AiNativeOpenHypothesis`, `AiNativeRival` appended to `schemas`; sha256-16 `6db463e9d67cd854`). New sample (A): `ai-native/hypotheses/samples/profile-open-hypotheses.json` (built by the profile service with `S11K1_WRITE_SAMPLES=1`, checked against zod + OpenAPI by the spec; sha256-16 `fb1bd4da8342b61c`). d.ts not regenerated (the FE reads none of the new fields).

## Items

Failing-first: `ff_control_api_1.txt` (base_w5 sources + the new spec: the new modules are missing, the file fails at import); `ff_control_api_2.txt` (base_w5 sources + the six new modules, every existing-file hunk absent: 12 of 15 tests FAIL; the 3 passing cover the new pure modules: the R2 projection, the budget document, the direct `readAlphaContext` causal case); `ff_worker.txt` (worker: 1 of 2 FAIL on base, the version assertion).

| id | audit check (base_w5) | what was built | failing-first test | result |
|---|---|---|---|---|
| R1 · A 4.4 / 4.7 | confirmed: no file under `src/` imports `context/reasoning.ts` | `research.diagnose` (READ_AUTHORIZED, pinned ALPHA, task kinds ANALYSIS / EXPERIMENT / REVIEW, flags CONTEXT_V1 + READOUT, egress PRIVATE_NOTES). Executor reads through the existing memory tool services (`profiles.readForTool`, and `readouts.read` of a pinned experiment) and runs `context/diagnose.ts`: `resolveScope` → `planRetrieval` (failed runs / rejected candidates / contradicting evidence always included, `complete_history: false`, each step marked `offered` or `NOT_IN_TASK_SUBSET` for this task kind) → comparability (`comparabilityFromAxes` over the readout's compiled comparisons; typed absence `NO_EXPERIMENT`) → `buildEvidencePack` per stored hypothesis (assessment stance on its observations; a proposal or pending assessment is PENDING; retracted / missing observations listed as excluded) → `classifyHypothesis`; a context pack with failed nodes, nodes skipped for budget and accepted REVISE / DEPRIORITIZE / PAUSE decisions; the five A:212 questions (`DIAGNOSTIC_QUESTIONS`). Re-checks services, readout flag, context v1, task kind and the experiment pin before reading; READ_RECEIPT `aiNativeProfileGetV1` / `workspace_profile`, `indirect_evidence: false`; writes nothing | s11-k1 › R1 pipeline ×2, catalog ×1, gateway ×2 (real `AgentGateway` + scripted test adapter: SUCCEEDED with verdicts; CHAT → DENIED `TOOL_NOT_IN_TASK_KIND`, unpinned alpha → DENIED `TOOL_REF_NOT_PINNED`, executor not run) | PASS |
| R2 · A 4.5 | confirmed: no `rivals` / `open_hypotheses` in `AN/profile` | `profile/hypotheses.ts`: open hypotheses and rivals projected from the stored assessments (hypothesis text + scope groups; open = PENDING / INCONCLUSIVE, or SUPPORTED / CONTRADICTED but an unrecorded, unaccepted proposal; sources = all assessment ids, observation ids, refs); rivals UNTESTED until an assessment of their own text exists in the same scope (then ASSESSED with its status); a supported hypothesis never refutes a rival. Profile read (readout flag on) adds `open_hypotheses`, `rivals`, `hypotheses_truncated` (newest 50 assessments; in the ETag); `readForTool` returns the projection for `research.diagnose`; the alpha context block carries the ids | s11-k1 › R2 ×2 + sample ×1 · db spec ×1 | PASS · DB NOT_RUN (Mac) |
| R3 · A 4.11 | confirmed: no brief / alpha block in `AN/context` | `context/alpha-context.ts`: block `alpha_context:v1:<digest16>` (UNTRUSTED_REFERENCE_DATA, PINNED_REVISION, USER_PRIVATE) after the manifest: latest brief revision (migration 167, this session, author = owner), per pinned alpha (≤ 4, readout flag on, `source` not DENIED) the approved core (DX-295), accepted decision ids, profile revision, open hypothesis ids, untested rival count; the branch (id, parent, depth) and the evaluation scope (mode, id, seq). Texts are NOTE items through `admitItems` (refused → text dropped, ledger exclusion); emitted only when there is something to carry. Ledger inclusion `ALPHA_CONTEXT` with `depends_on` brief_seq / core_revisions / profile_revisions / scope_seq / branch_id; plan records `alpha_context`; `render.ts` re-renders it (a tampered payload is a digest mismatch); `blockEgressClass` → PRIVATE_NOTES | s11-k1 › R3 ×4 (block + ledger + materializer re-render; another user's brief absent; alpha switch rebuilds; causal refusal; branch child) · db spec ×1 | PASS · DB NOT_RUN (Mac) |
| A 5.3 | confirmed: `agent-gateway.ts:977` hard-codes `budget:anx01_default` | `context/budget-ref.ts`: `ai_native.budget_authority.v1` document = ledger context budget (32 000, reported) + the service caps that hold each budget (analysis allowance / cpu, preview, probe, batch run budget, review attempts) + `model_tokens: PROVIDER_NATIVE / P`; ref `budget:v1:<16 hex>`; the planner records `budget_authority` and `ledger.budget.budget_ref`; the gateway sends `resolveBudgetRef(plan).ref` for a v1 plan (verified digest, else the ANX-01 constant); ANX-01 plans unchanged | s11-k1 › budget ×2 (v1 request carries the recorded ref; v0 keeps `budget:anx01_default`) | PASS |
| C-L8 | confirmed in part: `revision` pins only the evidence vectors (producer comment, `research/evidence.service.ts:783-786`), and the cache keyed on it could serve changed lifecycle / identity / claim facts. Not confirmed: "the producer has `etag: null`": the `null` at :787 is a placeholder; the returned Hub carries the full-Hub weak ETag (`W/"p13h1_…"`, :834-838). No run delete route exists in `src/research` | only a sealed hub is stored (COMPLETE, revision AND ETag, lifecycle TERMINAL / COMPLETED); the observed version is revision + full-Hub ETag (any live read seeing either move drops the run's entries); a live read that sees no revision drops them too; TTL 600 s → 120 s | s11-k1 › C-L8 ×2 (both FAIL on base) | PASS |
| C-L10 | not confirmed as stated: `episodes.v1` has been `t_open + interval_ms ≤ cutoff` since S3-B1 (TS engine `analysis/episodes.engine.ts:22,260`, identical at 5939a3a5); the S10 Python worker applied "opens at or before the cutoff", a conformance bug S11-C1 fixed. Confirmed: the S10 and S11 workers were indistinguishable in results (same job bytes, same `definitions_version`, same `worker_version` 0.1.0) | decision DX-S11-K1-6: no definition bump; the analysis worker package becomes 0.1.1 (patch = conformance fix), carried in every result's `reproducibility.worker_version` and the analysis `code.image`; README updated | worker › `test_the_conforming_worker_is_a_patch_release_reported_in_reproducibility` (FAIL on base) + definition ids / shared rule text | PASS |

## Verification (Mac, 2026-10-25)

- control-api: `npm run build` exit 0; `npx tsc --noEmit -p tsconfig.build.json` exit 0; `npx tsc --noEmit -p tsconfig.json` 319 errors (the known base count), 0 in any S11-K1 file.
- `npx vitest run test/ai-native` (final_vitest.txt): 87 files (1 failed, 56 passed, 30 skipped); 1 279 tests (1 failed, 1 133 passed, 144 skipped, 1 todo). Delta: +2 files, +18 passed (16 s11-k1, 2 flag-off rows), +3 skipped (the sample `runIf`, the 2 db cases). Baseline at b621d17e (`baseline_vitest.txt`): 85 files (1 failed, 55 passed, 29 skipped); 1 258 tests (1 failed, 1 115 passed, 141 skipped, 1 todo). The one failure is pre-existing and outside K1: `ai-native-rag-eval.spec.ts` expects mapping 0.4.0 in the mirror manifest (C1 leftover, the lead's server lane passes it).
- Worker, stdlib `python3 -I -B -m unittest discover -s . -t .`: analysis_worker 98 OK (1 skip; +2), preview_worker 56 OK (3 skip), runtime_worker 31 OK (1 skip). The changed `.py` parses with `feature_version=(3, 10)`.
- contracts `npm test`: 77 files, 1 147 passed.
- Frontend: not touched (NOT_APPLICABLE).

## Migrations · flags · routes · error codes · contract files

- Migrations: none (168 left unused): every read uses existing tables (S2 / S10 profile, 167 briefs, 161 branches / scopes).
- Flags: none new. `research.diagnose` needs FEATURE_AI_NATIVE_CONTEXT_V1 + FEATURE_AI_NATIVE_READOUT (gateway flag gate, executor re-check); the alpha context block and the budget authority exist only in context v1 plans (profile parts with the readout flag); profile hypotheses fields only with the readout flag; the evidence cache stays behind CONTEXT_V1. Flag-off rows appended (route total unchanged at 98).
- Routes: none added; no R2 ledger rows.
- Error codes: none new.
- Contract files for the snapshot (lead regenerates): new `ai-native/hypotheses/samples/profile-open-hypotheses.json`; drifted `openapi/ai-native-session.openapi.json` (d.ts regeneration follows).

## Decisions (DX-S11-K1-n, each with its rollback)

1. R1 is a gateway READ tool, not a REVIEW-context block: the model asks a diagnostic question when it needs one and the gateway gates it like every read. Task kinds ANALYSIS / EXPERIMENT / REVIEW (CHAT and AUTHORING keep their catalogs). Rollback: drop the catalog row, TOOL_FLAGS / allowlist lines, the registry spread and the egress row; nothing is stored.
2. `toolsForMode` is the ANX-01 catalog and never holds a context-v1-only tool (`withoutContextV1Only`); the v1 subsets start from `catalogForMode`. This keeps every v0 list (send, review fallback, materializer candidates) byte for byte; `research.read_run_progress` was already out of every v0 compile. Rollback: `toolsForMode` = `catalogForMode` again (one line).
3. Open hypotheses and rivals are a projection of the stored assessment records, not a second store: the assessment already holds hypothesis, rivals, sources and scope, and DX-295 already governs who writes it (agent proposes, user records / accepts / retracts). A branch child reads the same alpha profile (no copy, no reset; exposure stays the inherited ledger's). Rollback: drop the three optional profile fields and `hypotheses.ts`.
4. The alpha / branch context is its own pinned block (PRIVATE_NOTES, USER_PRIVATE) recorded with the plan and re-rendered by the materializer, emitted only when a brief, an alpha profile or a branch exists, so other plans are byte for byte unchanged. Texts go through the one causal rule; the brief of this session only, author = owner. Rollback: stop passing `alphaContext` to the compiler (the plan is the S11-E1 plan).
5. `budget_ref` names the authorities, it enforces nothing (DX-310): the document is recorded with the plan so the ref resolves for the attempt it was sent for; an unverifiable document falls back to `budget:anx01_default`. Rollback: the gateway line back to the constant.
6. C-L10: episodes.v1 / event_study.v1 keep their ids because the shared definition (TS engine, DX-98) never changed; the worker's conformance fix is a package patch (0.1.1) visible in reproducibility. A v2 would have split the TS and Python engines under different ids for one rule and forced a migration on two CHECK constraints (148, 150). Rollback: `PACKAGE_VERSION` back to 0.1.0.
7. C-L8: reuse only sealed reads, version = revision + full-Hub ETag, TTL 120 s. No conditional upstream read exists, so this bounds rather than removes the window in which a sealed run's durable facts change without any live read. Rollback: the constant and `reusableHub` / `observe` back.
8. `research.diagnose` reports the profile read as its READ_RECEIPT (`aiNativeProfileGetV1`), so the exposure ledger records the delivery without a new operation id or read group; values never leave (`indirect_evidence: false`).

## Proposal blocks

None (no protected producer needed).

## Leftovers

| item | owner |
|---|---|
| Run `ai-native-s11-k1.db.spec.ts` on the server test DB | T (lead, server lane) |
| Contracts snapshot (+1 sample, openapi drift) and d.ts regeneration | T (lead) |
| `CONTEXT_AND_CACHE_POLICY.md` still says 600 s for the evidence cache; the hand-off §3.3 / §5.3 rows for R1–R3, 5.3, C-L8, C-L10 | T (lead docs) |
| An ingest-side refusal of analysis results from `ai-native-analysis-py` 0.1.0 for label-gated jobs with a cutoff (a mixed deployment); today it is visible, not refused | T, later (needs a decision on how a refused result ends its attempt) |
| A pack (structured_retrieval skill) naming `research.diagnose` (changing a pack moves its digest and the manifest) | T, later |
| Model quality of diagnostic answers on a real provider | P / NOT_RUN |

## Discrepancies

1. The brief scopes `AN/gateway/agent-gateway.ts` to the budget_ref hunk: kept (3 lines). R1 and R3 also needed `gateway/policy.ts`, `gateway/tool-registry.ts`, `provider/egress-classes.ts` and `provider/materialize/render.ts` (the materializer must re-render every block it is handed, and every catalog tool needs an egress class); all hunks are small and marked; none touches `AN/bridge/**`.
2. `ai-native-context.spec.ts` and `ai-native-tool-schemas.spec.ts` change existing expectations (marked), because the REVIEW subset gains `research.diagnose` and `toolsForMode` no longer lists context-v1-only tools for a task kind.
3. Audit C-L8's "`etag: null`" and C-L10's "label semantics changed" are not accurate as written (evidence in the item table); the fixes address what was confirmed.
4. The gateway test seeds profile rows straight into the profile store (labelled fixture rows); the tool, gateway, profile reads and the planner all run their real code.

## Lead audit (wave 5 merge, 2026-10-25)

- Merged three-way into `../sandbox6` over `../base_w5` (K4 over `../base_w5b`). Conflicts resolved by the lead: `gateway/policy.ts` (K1 catalog + K2 side-effect filter combined), `provider/conformance/harness.ts` and `test/ai-native-flag-off.spec.ts` (K2 / K3 / K1 appends kept), `session.contract.ts`, `aiNativeRefusal.ts`, `refusal.test.ts` (codes 171), openapi by JSON three-way merge (error-code enum union), d.ts regenerated, snapshot 658 (TRACKED entries for the new bridge fixtures, the hypotheses sample and the counterexample-affordance sample, DX-298 scope); K3's bridge validator copied into IMPL `bridge/` and `tools/validate_bridge_fixtures.py` (25 fixtures PASS).
- Mac lanes on the merged tree: control-api `test/ai-native` 1 187 passed (before K4) with only the known clone artefact (rag-eval 0.3.0 mirror); FE 671 (before K4); contracts 1 147; worker OK; strict browser lane 139 / 139 `PASS · fixture` (before K4).
- Server lane (test DB, every DB spec incl. K1 / K2 / K3 / G1 / e1.db S13): control-api 1 324 passed / 17 skipped / 1 todo (before K4), FE 671 ×2, contracts 1 147, snapshot 657, worker OK. Final numbers after K4 in `S11_CLOSEOUT.md`.
- Accepted as written, including the package's corrections of the audit (where it showed the audit claim was partly wrong).
