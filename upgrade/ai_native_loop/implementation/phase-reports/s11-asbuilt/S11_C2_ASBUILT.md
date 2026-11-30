# S11-C2 as-built · provider boundary completion, test adapter conformance, integration kit

Tree: `scratchpad/sb_s11_c2`, a copy of the merged wave-1 tree (4fd147ee). No installs, no listeners, no network, no git writes (read-only git only), no commits.

Scope guard: `python3 -I IMPL/scope_check.py --manifest IMPL/SCOPE_MANIFEST.yaml --diff scratchpad/c2work/name_status.txt --root sb_s11_c2` → rows=33 failed=0 result=PASS. Every row is `editable`.

Whitespace: all 33 A/M files end with exactly one newline, with no trailing whitespace and no blank line at EOF.

OpenAPI: `ai-native-session.openapi.json` was hand patched, then `../s7b1/tools/post_patch.py` was run. The result is +6/−4 in 4 contiguous hunks:
- `InvalidationReason` enum gains `BRANCH_CHANGED`, plus its description.
- `InvalidationSubject.kind` enum gains `BRANCH`, plus its description.
- sha256-16 `2b92ef500699d778`.

d.ts: regenerated locally with `npm run generate:ai-native-session` (offline), because the FE must type-check `BRANCH`. The change is +4/−4, sha256-16 `1806b1b5636c52db`. The lead regenerates d.ts and the snapshot at merge.

## Files (33: 10 A · 23 M · 0 D)

- A, control-api src:
  - `AN/provider/orchestration.ts`
  - `AN/provider/content-port.ts`
  - `AN/provider/conformance/{test-adapter,harness,scenarios,smoke.cli}.ts`
- A, migration: `migrations/1723680000164_ai-native-provider-cache-invalidations-v1.sql`.
- A, tests:
  - `test/ai-native-s11-c2.spec.ts` (43 tests)
  - `test/ai-native-s11-c2.db.spec.ts` (5 tests; they skip without `TEST_DATABASE_URL`)
  - FE `__tests__/s11C2Branch.test.ts` (2 tests)
- M, mine (`AN/provider/**`):
  - `capability.service.ts`: TTL, bound, shared key, resolver, `invalidatePersisted`.
  - `gateway-hooks.ts`: one verdict, actor mismatch, `checkResults`, `noteMembershipRevoked`, async `observe` that persists.
  - `egress.ts`: `configuredFor`, `egressSendVerdict`.
  - `validating-bridge.ts`: SDK-loop incompatibility.
  - `materialize/materializer.service.ts`: the one verdict.
  - `provider.{store,memory-store,repository,tokens}.ts`: invalidation rows and the `AI_NATIVE_CONNECTION_RESOLVER` token.
- M, shared hunks marked `S11-C2`:
  - `AN/gateway/agent-gateway.ts`: revoke between events, results egress before submit, header paragraph.
  - `AN/message.service.ts`: `tasks.control BRANCH`.
  - `AN/branches/branches.service.ts`: `BRANCH_CHANGED` on the parent, optional fanout.
  - `AN/capsules/capsules.service.ts`: the not-configured gate.
  - `AN/session.contract.ts`: reason `BRANCH_CHANGED`, subject kind `BRANCH`.
  - `AN/ids.ts`: `pci`.
- M, tests (marked):
  - `ai-native-flag-off.spec.ts`: +2 rows, append-only.
  - `ai-native-upgrade.db.spec.ts`: `S11_C2_TABLES`, 1 named constraint (the regex `16[0-9]` already covers 164).
  - `ai-native-session.contract.spec.ts`: the reason.
  - `ai-native-s11-b4.spec.ts`: see D4 / D5.
  - FE `s10Live.test.tsx`: the reason list, and the unknown kind becomes `FUTURE_KIND` (D6).
- M, FE: `features/ai-native/state/live.ts`: `BRANCH_CHANGED` re-reads `snapshot` and `subject`; subject `BRANCH` → `aiNativeKeys.branches(actor, ws, session)`.
- M, contracts: the openapi and d.ts above.

## Items

| Id | What was built | Failing-first test | Result |
|---|---|---|---|
| A: §5.3 conformance | `ProviderTestAdapter` (scripted model events only) → `ValidatingBridge` → real gateway / services / memory stores. 15 scenarios plus 3 orchestrator rules, each its own test, plus a DB lane spec. | S14, O1 failed on base | PASS (18/18); DB lane NOT_RUN (no DB on Mac) |
| A: §5.4 one orchestrator | `AI_NATIVE_ORCHESTRATION` in code. A bridge with its own SDK loop is contract-incompatible (typed absence, never admitted). Receipt before dependent work. A retry reuses the receipt. Stop = model turn only. | "SDK loop … contract-incompatible" | PASS |
| F11-04 / BR-104 consumer | Membership lost between events (at a tool or a question card) → `cancelModelTurn(POLICY)`, `CANCELLED_BY_POLICY`, nothing more dispatched or submitted, a `MEMBERSHIP_REVOKED` row. A consent revoked after a tool ran → results do not leave. `AUTH_REVOKED` fails the task, the retry is refused (S7), every cache is invalidated, a reconnect on a REVOKED connection is refused typed with no `startTurn`. A resume after the loss is cancelled before any bridge call. | mid-stream tool, question card, consent before submit, AUTH_REVOKED (4 failed on base) | PASS |
| F11-07 | Capability cache: explicit TTL, a bound of 1 024 entries, shared invalidation key (newest `provider_cache_invalidations` row). Two-instance test (memory + DB spec). No store → the S8 per-instance cache. | 3 cache tests failed on base | PASS |
| BR-100 consumer | A binding whose actor or workspace ≠ the session is an identity change → `PROVIDER_ACTOR_MISMATCH`, plus `IDENTITY_CHANGED` rows for both actors. No new auth signal invented. | BR-100 test failed on base | PASS |
| BR-97 | One verdict `egressSendVerdict` (not configured → DENIED → CONSENT) applied at attempt start, at each tool, on results before submit, in the content pull and in capsule export. Review: there is no separate send path (`memory/reviews.service.ts` makes no bridge call); a review model turn takes the same gates (S13). A real profile without a rule is never admitted. | "policy lost mid-attempt" failed on base | PASS |
| BR-95 / BR-103 prep | `AiNativeContentPullPort` + `pullContent` + refusal → bridge-error mapping. `AI_NATIVE_CONNECTION_RESOLVER` (optional; invalid handle → typed absence with no bridge call; unbound → `"default"`). No `AN/bridge/**` change. | BR-103 test failed on base | PASS |
| Integration kit | `scratchpad/impl/s11_docs/PROVIDER_INTEGRATION_KIT.md` plus the smoke runner `AN/provider/conformance/smoke.cli.ts` (adapter chosen by environment only) | smoke.cli unit tests (new module) | PASS; smoke run below |
| B4-F15-04 | `tasks.control BRANCH` stays `NOT_APPLIED`. With branches + context v1 on, the reason is `BRANCH_USE_BRANCHES_CREATE` (the BR-85 route is the one write path); otherwise it stays `BRANCH_NOT_AVAILABLE` (S10). | F15-04 failed on base | PASS |
| B4-F15-05 | `branches.create` appends one `snapshot.invalidated BRANCH_CHANGED` to the parent in the same unit (subject BRANCH: id = branch, parent_id = child session, state CREATED), published after commit; a replay appends nothing. The FE re-reads the parent's branch list. | F15-05 (API) and `s11C2Branch.test.ts` (FE: 1 failed / 1 passed on base) | PASS |

Failing-first evidence:
- API: on an APFS clone of base_w2 with only the additive modules copied in (`scratchpad/c2work/ff`), `failing_first_api.txt` shows 15 failed / 26 passed of the then-41 tests. The 15 failures are exactly the behavioural items; the 26 passes cover existing behaviour and the pure new modules.
- FE: `failing_first_fe.txt`.

## Verification (2026-10-25)

- control-api:
  - `npm run build` exit 0.
  - `npx tsc --noEmit -p tsconfig.build.json` exit 0. Also `tsc -p tsconfig.json`: 0 errors in any touched or new file (319 pre-existing in unrelated specs).
  - `npx vitest run test/ai-native`: 44 passed | 23 skipped files; 990 passed / 124 skipped / 1 todo (1 115). Baseline was 945 / 119 / 1. The deltas are +43 C2, +2 flag-off and +5 DB skipped.
- FE:
  - `npx tsc -b`: 22 errors, 0 in ai-native (pre-existing research errors).
  - The vitest lane (ai-native + r2Ledger + disabledReason + tokens) ran twice, 39 files / 593 passed each time.
- contracts: `npm test` 77 files / 1 147 passed.
- Smoke: `node dist/ai-native/provider/conformance/smoke.cli.js` → `totals: PASS 18 · FAIL 0 · NOT_RUN 0` (17 `PASS · test adapter`, S02 `PASS · fixture`), exit 0. The bridge lane with no module gives `PASS 0 · FAIL 0 · NOT_RUN 18`, exit 0.

## Migrations · flags · routes

- 164 `ai_native.provider_cache_invalidations`:
  - id `^pci_[a-z2-7]{20}$`
  - reason ∈ `AUTH_REVOKED`, `CAPABILITY_REVISION_CHANGED`, `MEMBERSHIP_REVOKED`, `IDENTITY_CHANGED`
  - session / attempt FKs (nullable), with the named `provider_cache_invalidations_attempt_shape_check`
  - actor index
  - append-only guard (the existing function)
  - runtime SELECT / INSERT only
  - Down retains. There is no jsonb, so no COALESCE is needed.
- Flags: none new. Behaviour rides `FEATURE_AI_NATIVE_PROVIDER` / `_PROVIDER_ADAPTER` and `FEATURE_AI_NATIVE_BRANCHES`. With these off, the flag-off rows hold (no binding or row, even on `AUTH_REVOKED`; BRANCH reason unchanged).
- Routes added: none (R2 ledger unchanged). New event vocabulary: reason `BRANCH_CHANGED`, subject kind `BRANCH`.

## Decisions

- DX-S11-C2-1: `tasks.control BRANCH` is not a second branch write path. It stays NOT_APPLIED and names `branches.create` (BR-85 receipts and affordances).
- DX-S11-C2-2: the smoke runner lives in `AN/provider/conformance/`. `apps/control-api/scripts/**` is unclassified in the manifest and `src/cli/**` is protected. It is built into `dist`.
- DX-S11-C2-3: a revocation seen between events cancels the model turn at once (`POLICY`); it does not wait for the turn to end.
- DX-S11-C2-4: tool results are re-checked against egress and consent just before `submitToolResults`.
- DX-S11-C2-5: the shared invalidation key is the newest migration-164 row per actor. An unreadable key bypasses the cache (fail-safe). Writing a row is best effort and never fails the turn.
- DX-S11-C2-6: "policy not configured" is an internal gate, surfaced through the existing codes. It is `EGRESS_POLICY_DENIED` at the gateway and materializer (with `EGRESS_NOT_CONFIGURED_MESSAGE`) and `EGRESS_DENIED` at capsule export. No new error code.
- DX-S11-C2-7: `BRANCH_CHANGED` bumps the parent's `snapshot_revision` (the `appendEvents` convention). The parent's content stays immutable.

## Proposal blocks (A: §7.2)

- **PB-C2-1 (CI-13b, owner P / codex)**: the pull refusal → bridge error table. Location: `PROVIDER_BRIDGE_CONTRACT_V1.md` and `AN/bridge/contract.ts` (read-only for T). Expected: the contract names the error an adapter ends the turn with after a refused pull. Observed: it is unspecified. Minimal change: add the 5-row table of kit §5 to the contract. Safe now: the consumer helper `materializeRefusalToBridgeError`, with every row `NONE_DISPATCHED`.
- **PB-C2-2 (CI-14 / BR-103, owner P)**: Bobby's `AI_NATIVE_PROVIDER_ADAPTERS` may add `{ provide: AI_NATIVE_CONNECTION_RESOLVER, useClass: <resolver> }`. Safe now: unbound → `"default"`.
- **PB-C2-3 (BR-100 platform half, owner Bobby / codex auth)**: a platform identity change or logout signal should call `AiNativeCapabilityService.invalidatePersisted(scope, "IDENTITY_CHANGED")`. Safe now: the server-detected actor mismatch plus `AUTH_REVOKED`.

## Leftovers

- T (lead): run `ai-native-s11-c2.db.spec.ts` on the server DB; regenerate d.ts and the contracts snapshot at merge.
- T (F15 candidate): run the whole scenario list on the DB lane. The harness is memory-store only; the DB spec covers migration 164, the two-instance key, mid-stream revoke and receipt reuse.
- P: BR-10, BR-82, BR-88, BR-96, BR-98, BR-99, BR-102 (kit §8). PB-C2-1…3 above.
- Not touched (not needed): `AN/gateway/turn-worker.ts`, `AN/usage/usage-consumer.ts` (S12 passes with the existing upsert), `packages/contracts/ai-native/{provider,bridge}/**` fixtures.

## Discrepancies

- D1: files beyond the brief's list. `message.service.ts`, `branches.service.ts`, `session.contract.ts`, openapi, d.ts and FE `live.ts` are required by the follow-ups COMMON assigned (F15-04 / F15-05). `capsules.service.ts` is required by the brief's own BR-97 "capsule export" item. All hunks are marked; scope guard PASS.
- D2: smoke runner location (DX-S11-C2-2) versus the brief's `scripts/ai-native/` suggestion.
- D3: the brief asks for scenarios "through … DB" on the server lane. Only a subset is on the DB lane (Leftovers).
- D4: `ai-native-s11-b4.spec.ts` asserted the parent session row byte-identical after a branch. With F15-05 the parent gains `snapshot_revision + 1` and new activity clocks. The assertion is narrowed to "content immutable" (marked hunk).
- D5: the same spec's capsule stub `policy` had no `configuredFor`, which gave a TypeError. The stub gains it, plus one row: not configured → `EGRESS_DENIED` (marked).
- D6: FE `s10Live.test.tsx` used `BRANCH` as its example unknown kind; it is a known kind now, so the test uses `FUTURE_KIND`.

## Scenario → test (`test/ai-native-s11-c2.spec.ts`; each id also runs in the smoke runner)

| Scenario (A: §5.3 / §5.4) | Test(s) |
|---|---|
| S01 text streaming | `S11-C2 · conformance … > S01_TEXT_STREAMING: text streaming`; bridge lane row in "the bridge lane never reports a scripted scenario PASS" |
| S02 evidence read | `> S02_EVIDENCE_READ: evidence read` (`PASS · fixture`) |
| S03 question → reply → continuation | `> S03_QUESTION_REPLY_CONTINUATION: …` |
| S04 source proposal | `> S04_SOURCE_PROPOSAL: source proposal stored, never applied` |
| S05 experiment proposal awaits approval | `> S05_EXPERIMENT_PROPOSAL_AWAITS_APPROVAL: …` |
| S06 tool refused | `> S06_TOOL_REFUSED: tool refused, the model continues` |
| S07 bad schema | `> S07_BAD_SCHEMA: …`; "every event the scenarios persist is a valid public event" |
| S08 repeated tool / event | `> S08_REPEATED_TOOL_AND_EVENT: …` |
| S09 stream cut before / after tool | `> S09_STREAM_CUT_BEFORE_AND_AFTER_TOOL: …` |
| S10 stop | `> S10_STOP: stop cancels the model turn only`; `S11-C2 · one orchestrator > is written down once …` |
| S11 provider unavailable | `> S11_PROVIDER_UNAVAILABLE: …` |
| S12 usage partial / cumulative | `> S12_USAGE_PARTIAL_CUMULATIVE: …` |
| S13 compaction / review requests | `> S13_COMPACTION_AND_REVIEW_REQUESTS: …`; "the real materializer answers the test adapter's pull" |
| S14 user revoked | `> S14_USER_REVOKED: …`; revocation describe (5 tests: tool, question card, consent before submit, AUTH_REVOKED + reconnect, resume); DB: "a membership removed mid-stream …", "AUTH_REVOKED appends one invalidation row …" |
| S15 late response | `> S15_LATE_RESPONSE: late events and a late answer` |
| O1 one orchestrator | `> O1_ONE_ORCHESTRATOR: …`; "a capability document with an SDK loop is contract-incompatible" |
| O2 receipt before dependent work | `> O2_RECEIPT_BEFORE_DEPENDENT_WORK: …` |
| O3 retry never re-runs | `> O3_PROVIDER_RETRY_NEVER_RERUNS: …`; DB: "a provider failure after a committed tool result: the retry reuses the receipt" |

## Lead audit (2026-10-25)
- Accepted. Orchestration rule recorded in code (`provider/orchestration.ts`, stepwise continuation, gateway is the only next-step issuer, SDK-loop bridges refused); migration 164 is append-only with SELECT / INSERT grants. Edits to B4 / s10Live tests accepted (they follow the new BRANCH_CHANGED event).
- Merged first into `../sandbox4` by `../s11merge2.py` (33 paths, 0 conflicts). DB spec runs on the server lane at the wave-2 merge; d.ts + snapshot regenerated by the lead. Proposal blocks PB-C2-1…3 go to `UPSTREAM_PROPOSALS.md` at merge.
