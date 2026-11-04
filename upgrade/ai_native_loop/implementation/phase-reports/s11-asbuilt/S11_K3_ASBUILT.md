# S11-K3 as-built · provider boundary, bridge contract candidate, capsules, worker cleanup (wave 5)

```text
tree:     SCR/sb_s11_k3 (copy of base_w5 = b621d17e) · no git write · no install · no network · no listener · nothing started
docs:     SCR/s11_k3_docs/ (lead copies into IMPL): PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md, PROVIDER_INTEGRATION_KIT.s11k3.md (two kit hunks),
          bridge/validate_fixtures.py (candidate validator = IMPL bridge/validate_fixtures.py = branch tools/validate_bridge_fixtures.py + S11-K3 rows)
evidence: SCR/k3work/ (baseline_vitest.txt, ff_api.txt, ff_bridge.txt, ff_py.txt, ff_validator_pending.txt, old_validator_on_k3.txt, v_build.txt, v_tsc.txt,
          v_vitest.txt, v_contracts.txt, smoke_*.txt, name_status.txt)
```

Scope guard: `python3 -I IMPL/scope_check.py --manifest IMPL/SCOPE_MANIFEST.yaml --diff SCR/k3work/name_status.txt --root SCR/sb_s11_k3` → rows=30 failed=0 result=PASS (all `editable`). Whitespace: every A/M file and every staged doc ends with exactly one newline, no trailing whitespace.

## Files (30: 13 A · 17 M · 0 D)

- control-api src (A): `AN/provider/conformance/live-checks.ts`.
- control-api src (M): `AN/provider/{capability.service,gateway-hooks,provider.axis,provider.store,provider.memory-store,provider.repository}.ts`, `AN/provider/conformance/{smoke.cli,harness}.ts`, `AN/capsules/capsules.service.ts`; shared, insertion-only hunks marked `// S11-K3`: `AN/session.memory-store.ts` (insertBranch / insertEvaluationScope guards).
- migration (A): `MIG/1723680000170_ai-native-guards-tightened-v1.sql`.
- control-api tests (A): `test/ai-native-s11-k3.spec.ts` (9), `test/ai-native-s11-k3-live.spec.ts` (9), `test/ai-native-s11-k3-bridge.spec.ts` (12), `test/ai-native-s11-k3.db.spec.ts` (4, skipped without `TEST_DATABASE_URL`), helper `test/ai-native-s11-k3.smoke-bridge.ts` (a `createSmokeBridge` module over the test adapter).
- control-api tests (M, marked): `test/ai-native-benchmark.harness.ts` (provider lane), `test/ai-native-s11-c2.spec.ts` (smoke exit code 3 and +4 live rows), `test/ai-native-upgrade.db.spec.ts` (regex takes `17x`; `S11_K3_FUNCTIONS`).
- worker (M): `WK/ai_native_runtime/cleanup.py`; tests (M) `tests/ai_native/runtime_worker/test_ai_native_runtime_cleanup.py` (setUp acks the old attempt), (A) `test_ai_native_runtime_cleanup_k3.py` (4).
- contracts (A): `ai-native/bridge/fixtures/transcript_{provider_unavailable,context_too_large,capability_unsupported,auth_revoked,pull_refused}.json`; (M) `ai-native/bridge/README.md` (changelog row appended), `ai-native/provider/fixtures/transcript_auth_revoked.json` (one value, D4).

## Items

Every audit row was checked against the code first; two claims are partly wrong (D1, D2) and are fixed as the code shows them, not as written.

| Id | What was built | Failing-first (base b621d17e + new tests / pure new modules only) | Result |
|---|---|---|---|
| A 5.2 (A:254) + BR-118 | Candidate `1.1.0-proposed` doc (K11-01…K11-11: STEPWISE only, content pull port CI-13, pull-refusal table CI-13b / BR-118, actor-context and connection resolvers CI-14 / BR-103, `budget_ref` meaning CI-15, CI-12 fixtures, AUTH_REVOKED may be TOOL_RESULTS_COMMITTED, transcript rule 7, egress verdict, live checks), changelog vs 1.0.0, compatibility report (what a 1.0.0 adapter must change: SDK loop → stepwise, pull before any payload, end with the mapped error after a refused pull; what stays: 8 schema files byte-identical, port signatures, envelope, event union, error codes, keys). Fixtures: the four CI-12 transcripts in the canonical bridge dir (= the S8 provider twins, kept equal by test) + `transcript_pull_refused.json`. Validator rows for all five + rule 7. PROPOSED, not accepted | `ff_bridge.txt` 12 / 12 FAIL; `ff_validator_pending.txt`: rule 7 FAILs the base auth fixture (`tc_evidence_01`) | PASS 12 / 12; validator `PASS (0 failure(s), 25 fixture(s))`, probes 9 / 9 |
| CA-22 | `live-checks.ts`: L1 capability read, L2 usage receipt shape (schema, unknown null never 0, arithmetic, revisions grow, no double count vs session usage), L3 cache receipt shape (outcome vs quantities / basis / declared support / mapping), L4 revoked connection → typed (resolver binds the handle; AUTH_REVOKED → reconnect, invalidation, retry refused; or typed absence, no `startTurn`). Switched on by `AI_NATIVE_SMOKE_LIVE_CHECKS` / `_REVOKED_CONNECTION_REF` / `_LIVE_PROMPT`; bridge lane lists them NOT_RUN with reason when off / no module / no handle. `loadSmokeBridge` is the one loader; benchmark `providerLaneLive` uses it behind the two switches (`LIVE_UNSCRIPTED_CHECKS_ONLY`); harness gains an optional `resolver` | `ff_api.txt` (live spec 4 FAIL; the 5 passing tests exercise the new module itself) | PASS 9 / 9; built CLI: test lane + `LIVE_CHECKS=all` → PASS 22 |
| C-L7 | `SMOKE_EXIT` 0 ok · 1 FAIL · 2 runner threw · 3 nothing ran (PASS 0 · FAIL 0) unless `--allow-not-run`; the line goes to stderr so `--json` stays parseable | exit-code test FAIL on base (0) | PASS; built CLI bridge lane, no module → `NOT_RUN 22`, exit 3 |
| C-L5 | `egressNotConfiguredProfiles` / `sendBlockedByEgress` (capability.service); the provider axis `adjust` disables every enabled send action (`AI_NATIVE_SEND_ACTIONS`) with `AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED` + detail `no egress policy is configured for <profile>; nothing may leave the workspace`; `prepare` re-checks and refuses `EGRESS_POLICY_DENIED` with `EGRESS_NOT_CONFIGURED_MESSAGE` (was `CAPABILITY_UNSUPPORTED · No enabled model profile`) | 2 FAIL on base; the "with a rule / test adapter unchanged" guard passes on base | PASS |
| C-L6 | Optional store method `cacheInvalidationKey` = `<count>:<max(invalidation_id)>` (repository SQL + memory), preferred by the capability service; S11-C2 newest-row id stays the fallback | memory test FAIL on base; DB test written | PASS (memory); DB NOT_RUN (Mac) |
| C-L2 | Export and import read the records' runs (named records, included decisions, manifest records) in a read unit under ownership, ask `AI_NATIVE_REF_ACCESS` outside the write unit, and redact a record NOT_READABLE when its run is denied or appeared between the units (fail closed); included decisions get the run check they never had | 3 FAIL on base | PASS |
| C-L3 | Provider / external capsule target: `ownedSession` in a read unit before `refuseEgress` → non-owner gets the neutral 404, no capability or preference read; provider flag off keeps the S7 409 byte for byte | FAIL on base (409 with gate) | PASS |
| C-L9 | `cleanup.py`: a staging attempt is a candidate only when `transport/acked/<attempt>.json` exists; QUEUED / LIVE_CLAIM / RESULT_NOT_INGESTED / NOT_ACKED (no marker: ingest state not provable, e.g. local runner) are reported and never deleted; an acked marker stays while its staging does (STAGING_PRESENT). Dry run stays default | `ff_py.txt` 3 / 4 FAIL | PASS; runtime_worker 35 tests OK (1 skipped) |
| C-L11 | Migration 170: new functions `branch_scope_tight_guard`, `provider_invalidation_target_guard`, three BEFORE INSERT triggers (scope actor = session owner; inherited row = seq 1 RETROSPECTIVE; `parent_checkpoint_id` = a COMPACTION checkpoint of a task of the parent session; invalidation session in the row's workspace, attempt of that session). Cannot reject existing rows (insert triggers); every service writer already complies (branches.service, capability `invalidatePersisted` callers). Memory fakes mirror 161 + 170 + the 164 target rule | memory fakes test FAIL on base; DB spec seeds rows at 169 through the services, applies 170, proves digests unchanged, the same writes pass after, and each rule refuses 23514 | PASS (memory); DB NOT_RUN (Mac) |

## Verification (2026-10-25, Mac)

- control-api: `npm run build` exit 0; `npx tsc --noEmit -p tsconfig.build.json` exit 0; `tsc -p tsconfig.json` 0 errors in any K3 file (one id-prefix error in the new spec found and fixed; the rest are the pre-existing unrelated spec errors).
- `npx vitest run test/ai-native`: 58 passed | 1 failed | 30 skipped files; 1 145 passed / 1 failed / 145 skipped / 1 todo. Baseline (`baseline_vitest.txt`, same tree before K3): 1 115 / 1 / 141 / 1. Delta: +30 K3 tests, +4 DB skipped. The one failure is pre-existing and not K3: `ai-native-rag-eval.spec.ts` reads `upgrade/ai_native_loop/implementation/quantbt_rag_field_manifest.json` (0.3.0 in the clone's docs mirror, test expects 0.4.0).
- contracts `npm test`: 77 files / 1 147 passed. `tooling/snapshot.py --check`: drifted `ai-native/bridge/README.md`, `ai-native/provider/fixtures/transcript_auth_revoked.json` (+5 new fixture files) — lead regenerates.
- Bridge validator (staged version) on `packages/contracts/ai-native/bridge`: PASS, 25 fixtures, 9 / 9 probes. The current IMPL / branch validator reports the 5 new files as `unexpected fixture` until replaced (`old_validator_on_k3.txt`).
- Worker: `python3 -I -B -m unittest discover -s . -t .` in `tests/ai_native/runtime_worker`: 35 OK (1 skipped). Python 3.10-safe (no new syntax beyond `from __future__ import annotations` types).
- Smoke CLI from `dist`: test lane PASS 18 exit 0; `AI_NATIVE_SMOKE_LIVE_CHECKS=all` PASS 22 exit 0; bridge lane no module NOT_RUN 22 exit 3.

## Migrations · flags · routes · contract files

- Migration 170 (above). Down: `SELECT 1` (guards kept). Upgrade spec: `AI_NATIVE_NAMES` regex `…|17[0-9]`, `S11_K3_FUNCTIONS` in `NEW_FUNCTIONS`; triggers sit on 161 / 164 tables already in `NEW_TABLES`; no new constraint, column, index or grant.
- Flags: none new. Routes: none (R2 ledger unchanged, flag-off totals unchanged at 98).
- New contract files for the snapshot (5): `packages/contracts/ai-native/bridge/fixtures/transcript_{provider_unavailable,context_too_large,capability_unsupported,auth_revoked,pull_refused}.json`. Changed (2): `ai-native/bridge/README.md` (one appended changelog row), `ai-native/provider/fixtures/transcript_auth_revoked.json` (`pending_tool_call_ids` `tc_evidence_01` → `tc_auth_01`). No openapi / d.ts change; no error code, reason code or SSE type added.

## Decisions (DX-S11-K3-n, each with rollback)

- DX-S11-K3-1: the CI-12 transcripts become canonical bridge golden files as copies of the S8 provider twins, held equal by test (one content, two loaders); the twin's wrong pending id is fixed in both. Rollback: delete the 5 bridge fixtures, the README row, revert the one value.
- DX-S11-K3-2: live checks are a separate module composed by `smoke.cli.ts`; `scenarios.ts` is untouched (K2 owns its S13 hunk). Rollback: delete `live-checks.ts`, revert the smoke / harness / benchmark hunks.
- DX-S11-K3-3: "nothing ran" exits 3, not the audit's 2 (2 has meant "runner threw" since S11-C2). Rollback: return 0 again.
- DX-S11-K3-4: C-L5 reuses `AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED` with a detail (no new enum, no openapi / FE change); limited to the egress-not-configured cause; judged from the process's last capability read (no bridge call in a GET), so before the first read the send stays offered and `prepare` decides. Rollback: drop the `adjust` and `prepare` hunks.
- DX-S11-K3-5: the invalidation key is `count:max(id)` (append-only table, no DELETE grant) instead of a new sequence column: no migration. Rollback: remove `cacheInvalidationKey` (the service falls back to the newest-row id).
- DX-S11-K3-6: record runs are judged before the write unit (the access port is never called inside a write transaction); a run that appears between the units is NOT_READABLE. Rollback: drop `recordRunsOf` / `runUnjudged`.
- DX-S11-K3-7: cleanup deletes only acked attempts; staging with no transport marker is never deleted (an operator decides, Q-19). Rollback: restore the S11-B3 `LIVE_CLAIM`-only rule.
- DX-S11-K3-8: C-L11 tightened in migration 170 (additive functions + insert triggers, nothing replaced). Rollback: a new migration that drops the three triggers and two functions (never edit 170).

## Proposal blocks (A: §7.2)

- PB-K3-1 (BR-96 / BR-118, owner P): accept, amend or refuse candidate `1.1.0-proposed` (doc §5 checklist); on acceptance bump `BRIDGE_CONTRACT_VERSION` in `AN/bridge/contract.ts` (protected) in his PR. Safe now: consumer enforces K11-01…K11-05 already; the candidate is labelled PROPOSED everywhere.

## Leftovers

- T (lead): copy `s11_k3_docs/bridge/validate_fixtures.py` over IMPL `bridge/validate_fixtures.py` and the branch `upgrade/ai_native_loop/implementation/tools/validate_bridge_fixtures.py`; copy the candidate doc into IMPL; apply the two kit hunks (`PROVIDER_INTEGRATION_KIT.s11k3.md`); point `PROVIDER_BRIDGE_CONTRACT_V1.md` §6 "none yet" / §12 CI-12 and `COMPATIBILITY_MATRIX.md:83` at the candidate; amend BR-118 / BR-96 (candidate written, acceptance P); regenerate the contracts snapshot; run `ai-native-s11-k3.db.spec.ts` and `ai-native-upgrade.db.spec.ts` on the server DB.
- T (lead, docs in WK): `apps/portal/backend/src/portal_api/ai_native/README.md` runbook step 1 still says "that no live transport claim names"; proposed text: "… older than `--min-age-hours` (72) whose attempt is terminal and ingested (`transport/acked/<attempt>.json`); queued, claimed, unread and unmarked attempts are reported (`QUEUED`, `LIVE_CLAIM`, `RESULT_NOT_INGESTED`, `NOT_ACKED`) and never deleted; an acked marker stays while its staging does (`STAGING_PRESENT`)".
- P: accept the candidate (PB-K3-1); run the live checks with a real module (BR-10, BR-102).
- K1 interplay: candidate K11-06 refers to the `budget_ref` format S11-K1 records; adjust the wording if K1 chose otherwise.

## Discrepancies

- D1 (A 5.2): "CI-12 error fixtures still deferred" is half right. They exist since S8-B1 in `packages/contracts/ai-native/provider/fixtures/transcript_{auth_revoked,capability_unsupported,context_too_large,provider_unavailable}.json`, ajv + zod checked (`ai-native-bridge-conformance.spec.ts` "accepts every scripted error transcript"), driven through the boundary (`ai-native-bridge-conformance.harness.ts:442`) and the gateway (`ai-native-provider.spec.ts:665-718`). Missing were: the bridge dir, the validator rows, the contract doc ("none yet"). Built those.
- D2 (C-L5): the capability read never said "admitted": a REAL_PROVIDER profile without a rule gets all-DENIED rules and `EGRESS_NOT_ADMITTED` (asserted at `ai-native-provider.spec.ts:318-322`, `ai-native-s11-c2.spec.ts:350`), and a send failed at `prepare` with `CAPABILITY_UNSUPPORTED · No enabled model profile`, not `EGRESS_POLICY_DENIED`. The real defect — `conversation.send` offered while every send is refused — is fixed.
- D3 (C-L7): exit 3 instead of the audit's 2 (DX-S11-K3-3).
- D4: files beyond the brief's list, each required by an assigned item and marked: `AN/session.memory-store.ts` (C-L11 fakes, insertion-only), `test/ai-native-s11-c2.spec.ts` (old exit code / row count), `packages/contracts/ai-native/provider/fixtures/transcript_auth_revoked.json` (one value, keeps the twins equal), `test/ai-native-upgrade.db.spec.ts` (DX-301).
- D5: the brief says "migration 170 only if item 6 needs it"; read as item 8 (C-L11), the only item that needs one.
- D6: pre-existing `ai-native-rag-eval.spec.ts` failure (0.3.0 manifest in the clone's docs mirror), present in the baseline run too.

## Lead audit (wave 5 merge, 2026-10-25)

- Merged three-way into `../sandbox6` over `../base_w5` (K4 over `../base_w5b`). Conflicts resolved by the lead: `gateway/policy.ts` (K1 catalog + K2 side-effect filter combined), `provider/conformance/harness.ts` and `test/ai-native-flag-off.spec.ts` (K2 / K3 / K1 appends kept), `session.contract.ts`, `aiNativeRefusal.ts`, `refusal.test.ts` (codes 171), openapi by JSON three-way merge (error-code enum union), d.ts regenerated, snapshot 658 (TRACKED entries for the new bridge fixtures, the hypotheses sample and the counterexample-affordance sample, DX-298 scope); K3's bridge validator copied into IMPL `bridge/` and `tools/validate_bridge_fixtures.py` (25 fixtures PASS).
- Mac lanes on the merged tree: control-api `test/ai-native` 1 187 passed (before K4) with only the known clone artefact (rag-eval 0.3.0 mirror); FE 671 (before K4); contracts 1 147; worker OK; strict browser lane 139 / 139 `PASS · fixture` (before K4).
- Server lane (test DB, every DB spec incl. K1 / K2 / K3 / G1 / e1.db S13): control-api 1 324 passed / 17 skipped / 1 todo (before K4), FE 671 ×2, contracts 1 147, snapshot 657, worker OK. Final numbers after K4 in `S11_CLOSEOUT.md`.
- Accepted as written, including the package's corrections of the audit (where it showed the audit claim was partly wrong).
