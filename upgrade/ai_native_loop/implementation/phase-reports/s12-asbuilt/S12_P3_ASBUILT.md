# S12 P3 as-built — provider test adapter at the boundary + agent action qualification

Agent sandbox at `b9e6b650`, merged by the lead (see `../S12_P2_P4.md`). Paths are relative to the repository root.

## Files changed

| File | Purpose |
|---|---|
| `apps/control-api/src/ai-native/provider-test-adapter/capabilities.ts` (new) | Byte mirror of `packages/contracts/ai-native/bridge/fixtures/capabilities.json`, because the image has no packages/contracts. Also holds the profile, connection, revision and version constants. |
| `apps/control-api/src/ai-native/provider-test-adapter/scripted-adapter.ts` (new) | `ScriptedTestAdapter` implements `AgentBridgePort`. It pulls content through the CI-13 port at start, continuation and resume, selects a scenario (hook → `scenario:` directive → review text → `general`), plays a scenario step by step, supports resume replay, and keeps deterministic tool/interaction ids. It has no DB, service, env or network access. |
| `apps/control-api/src/ai-native/provider-test-adapter/scenarios.ts` (new) | 41 scenarios across the 14 A2 §12.2 groups: read_more and `review_submit assess=` were added in this pass, and there are 14 `err_*` and 4 `usage_*` scenarios. |
| `apps/control-api/src/ai-native/provider-test-adapter/index.ts` (new) | Exports `AI_NATIVE_PROVIDER_TEST_ADAPTER` token, `providerAdapterMode`, `providerAdapterFor`, `createScriptedTestAdapter` and the Nest providers (lazy `ModuleRef` lookup of the materializer). |
| `apps/control-api/src/config.ts` (+16, append-only) | Adds `AI_NATIVE_PROVIDER_ADAPTER_MODE` = `NATIVE` (default) \| `TEST_ADAPTER`. Boot refuses TEST_ADAPTER without `FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true`, in paper/live, or with a non-empty egress policy. |
| `apps/control-api/src/ai-native/ai-native.module.ts` (+7/−3) | The bridge factory takes an optional test-adapter token and calls `providerBridge(config, providerAdapterFor(config, native, test), s7)`; the test-adapter providers are registered. |
| `apps/control-api/test/ai-native-s12-p3.harness.ts` (new) | `bootP3Cell`: an in-process Nest app with real controllers, services and gateway, and either memory stores or PG repositories. Selects the provider stack by config. Includes a moveable clock and helpers. |
| `apps/control-api/test/ai-native-s12-p3-adapter.spec.ts` (new, 55) | Covers config and boot refusals, module selection, the capabilities fixture, parsing, every scenario validated against `BridgeEventSchema`, usage labels, refused pull, and a static no-DB/no-egress scan. |
| `apps/control-api/test/ai-native-s12-p3-groups.spec.ts` (new, 57 = 54 pass + 3 P2A-gated skips) | The 14 groups, lanes A + D + F, memory stores. |
| `apps/control-api/test/ai-native-s12-p3-kit.spec.ts` (new, 6) | Provider-kit switch smoke (A2 §12.5) and QE-T076. |
| `apps/control-api/test/ai-native-s12-p3.db.spec.ts` (new, 7, skips without `TEST_DATABASE_URL`) | Persistence-critical rows checked by SQL: QE-T058, TTL, authoring CAS, approval before dispatch, review retry, usage, revoke before side effect. |
| `upgrade/ai_native_loop/implementation/AGENT_ACTION_QUALIFICATION.md` (new) | Scenario table, scripted vs real, switch commands, limits. |
| `upgrade/ai_native_loop/implementation/FEATURE_ACTION_TEST_MATRIX.json` | 42 rows updated (below). Valid JSON. |

No files under `bridge/**`, contracts, migrations or the frontend were touched. No contract change is requested.

## Matrix rows closed (status stays NOT_RUN; P3 test refs appended to fixture_or_unit_refs; notes say "S12 P3: positive A-lane in process …")

- QF-GW-01…19, 23, 24, 25, 28…40 (35 rows): classification stays OK_UNIT_ONLY. The A-lane gap note is replaced by P3 refs (G / K / B line refs as in AGENT_ACTION_QUALIFICATION §3).
- QF-SH-05 (Stop), 09 (Branch), 10 (Retry), 11 (reply), 12 (skip), 14 (TTL): OK_UNIT_ONLY plus P3 refs.
- QF-SH-15 (suggestion never approves): UNMAPPED → OK_UNIT_ONLY / REAL_LANE_NOT_RUN, ref G:299.
- Notes only, classification untouched:
  - QF-SH-06/07/08/13 (Pause / Steer / Resume / cancel): P3 tests are written but skipped until P2A merges; P2A owns the classification.
  - QF-GW-20/21/22/26/27 (market.*, preview.request, authoring.read_validation): not scripted in P3.

## Decisions (proposed DX — thanhvuong to accept)

- DX-P3-01: Use one setting, `AI_NATIVE_PROVIDER_ADAPTER_MODE` (default NATIVE), rather than a new feature flag. Boot refuses TEST_ADAPTER in paper/live, without the adapter flag, or next to a non-empty egress policy, so the test mode can never widen egress.
- DX-P3-02: The test adapter gets a separate DI token (`AI_NATIVE_PROVIDER_TEST_ADAPTER`). A native registration can stay in place, and switching is configuration only. Both go through the same `providerBridge` → `ValidatingBridge` (origin ADAPTER).
- DX-P3-03: The capability document is embedded as a byte mirror of the contracts fixture (D3: no packages/contracts in the image). A test enforces equality with the fixture.
- DX-P3-04: A scenario is chosen from the pulled user message (`scenario:<name> k=v`) or a test-only select hook (`name k=v`). The adapter sees only what the content port gives it, as a real provider would.
- DX-P3-05: Tool ids are deterministic per scenario/step (`tc_<scenario>_<step>_<n>`). A retry repeats the same call id, which exercises DX-30 receipt reuse (QE-T058).
- DX-P3-06: `turn.started.model_profile_ref` echoes `request.model_profile_ref`, falling back to the fixture profile. The adapter answers as the profile it was bound to (found by the kit stand-in test).
- DX-P3-07: The P2A rows are gated on the contract export (`AiNativeInteractionCancelRequestSchema`) rather than written as todo, so they activate automatically on merge.
- DX-P3-08: The harness turns on the research dispatch flags (RUN_PRODUCER / IMPORTED_EXECUTION / PROGRESS / RETAINED_ARTIFACTS / EVIDENCE) so the experiment approval reaches the scripted authority. Without them it is 409 DISPATCH_DEPENDENCY_REQUIRED.
- Observation (not a change): a non-owner member accepting an agent record gets 409 `RECORD_NOT_ACCEPTABLE`, not a neutral 404. This is recorded as the current behaviour.

## Tests run (sandbox, Mac)

- `npx tsc -p tsconfig.json --noEmit`: 319 errors, the same as the baseline (`s12p3_tsc_base.txt`). None are in P3 files. `tsconfig.build.json`: 0.
- P3 specs: adapter 55/55, groups 54 passed + 3 skipped (P2A), kit 6/6. DB spec: 7 skipped (no TEST_DATABASE_URL).
- `npx vitest run test/ai-native` baseline: 1199 passed / 155 skipped / 1 todo (65 passed / 33 skipped files). With P3: **1314 passed / 165 skipped / 1 todo (68 passed / 34 skipped files), 0 failed** (+115 passed = 55 + 54 + 6; +10 skipped = 3 P2A + 7 DB).
- Failing-first:
  - Without the package, all 4 P3 spec files fail at import (`s12p3probe/failing-first.txt`).
  - With the package but with config/module reverted to HEAD: 58 failed / 57 passed (`s12p3probe/failing-first-2.txt`). Mode setting, boot refusals and module selection fail, as do every cell test, because the provider resolves to the S7/native path.
  - Both variants were restored and diff-checked afterwards.
- Stability: the groups spec was run 4× with the same result. One full-suite run hit `ai-native-analysis.spec.ts` "returns code.rendered" at 723 s. It overlapped a network outage and a concurrent run; the file passes alone (41/41) and in the rerun above.

## NOT_DONE / pending

- PAUSE / RESUME / STEER and the explicit interaction cancel (G:281, G:761, G:780) are written against P2A_CONTRACT_DELTA.md but skipped here, because P2A is not in this sandbox. The lead should run the groups spec after merging P2A; the behaviour may need small adjustments to match P2A as built.
- The DB spec has not been run (no local PostgreSQL; no listeners allowed). The lead runs it on the server test DB. Its SQL column names come from migrations 145–170.
- Native auth / model / protocol checks are NOT_RUN (Bobby, BR-10 / BR-102). The kit stand-in proves only the configuration switch and the refs-only request.
- Not scripted: market.* tools, preview.request, authoring.read_validation, and the native authoring validation path (needs upstream). Branch / capsule memory paths are not wired into the P3 cell; the existing S11-B4 tests cover them.
- All real lanes (Q / B / W on the dev cell) remain NOT_RUN.
