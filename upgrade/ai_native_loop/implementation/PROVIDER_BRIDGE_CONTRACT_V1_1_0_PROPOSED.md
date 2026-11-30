# Provider / Agent Runtime Bridge: consumer contract candidate 1.1.0-proposed

```yaml
schema_version: ai_native.bridge_contract_doc.v1
status: PROPOSED · CANDIDATE · NOT ACCEPTED
contract_version: 1.1.0-proposed
previous_version: 1.0.0-proposed            # PROVIDER_BRIDGE_CONTRACT_V1.md (2026-10-19)
owner: P                                     # Bobby, provider bridge: accepts, amends or refuses
author: T                                    # thanhvuong, consumer candidate (A:254, S11-K3)
category: P_CONTRACT_DEPENDENCY
written_on: S11 wave 5 tree (branch head b621d17e + S11-K3)
runtime_tested: false                        # no vendor, no key, no network; test adapter and fixtures only
schema_files_changed: none                   # every clause below is expressible in the eight *.v1.json documents
```

This is the versioned candidate that `COMPATIBILITY_MATRIX.md` and `INTEGRATION_GAPS.md` (BR-96) already cite as "v1.1.0-proposed". It gathers what the consumer side built and tested after 1.0.0 (S8, S11-C2, S11-K3) into contract clauses, with a changelog and a compatibility report. Nothing here is accepted. The protocol files under `apps/control-api/src/ai-native/bridge/**` and the consumer constant `BRIDGE_CONTRACT_VERSION` stay as they are (P-owned); Bobby bumps them when he accepts.

Bản này là ứng viên 1.1.0 phía consumer. Bobby chốt; chỗ nào không đồng ý ghi thành contract issue ở §7.

## 1. Changelog (1.0.0-proposed → 1.1.0-proposed)

| Id | Clause | Kind | Consumer evidence |
|---|---|---|---|
| K11-01 | **One orchestrator (CI-01 decided by the consumer).** `exchange_loop_mode` must be `STEPWISE_CONTINUATION`. A capability document with any other mode (an SDK loop that calls tools on its own clock) is contract-incompatible: projected as a typed absence, never admitted. | narrowing (1.0.0 left Option 1 open) | `AN/provider/orchestration.ts:36`, `:52`; `validating-bridge.ts:129-141`; S11-C2 "a capability document with an SDK loop is contract-incompatible" |
| K11-02 | **Content pull port (CI-13).** The request stays refs only. After `startTurn`, and again at every continuation and resume, the adapter pulls the content with `materialize({ actor_context_ref, turn_id, attempt_id, request_key })` (in process, token `AI_NATIVE_CONTEXT_MATERIALIZER`) and gets `ai_native.context_materialization.v1` (blocks stable-first, messages, the attempt's exact tool subset with JSON Schemas). Content is filtered by egress and consent at the moment of the pull. There is no push of content. | additive (new in-process port; no schema file changed) | `AN/provider/content-port.ts:30-65`; `packages/contracts/ai-native/provider/context_materialization.v1.json`; kit §5 |
| K11-03 | **End of turn after a refused pull (CI-13b, BR-118).** A refused pull means no provider request is made. The adapter ends the attempt with exactly one `turn.failed` carrying the mapped error of §3 (no `turn.started` is needed), `side_effect_state: NONE_DISPATCHED`, `auto_fallback: false`, and never falls back to refs or cached text. | additive (closes an unspecified case) | `materializeRefusalToBridgeError` (`content-port.ts:40`); fixture `transcript_pull_refused.json`; S11-C2 "an adapter whose pull is refused ends the turn typed" |
| K11-04 | **Actor context resolver (CI-14).** `actor_context_ref` is the attempt binding `acx_…`; it resolves (token `AI_NATIVE_ACTOR_CONTEXT`) to workspace, actor and `live`. A ref that is not live is refused (pull refusal `ACTOR_CONTEXT_NOT_LIVE`). | additive | `AN/provider/actor-context.ts`; DX-237 |
| K11-05 | **Connection resolver (CI-14 / BR-103).** Optional token `AI_NATIVE_CONNECTION_RESOLVER.connectionRefFor({ workspaceId, actorUserId }) → handle \| null`, used for the capability read before any binding exists. Unbound or null → `"default"`. A handle outside `BRIDGE_REF_PATTERN` is a typed absence `PROVIDER_NOT_CONNECTED` with no bridge call. A handle, never a secret, never sent to a browser. | additive | `capability.service.ts` `fetch`; S11-C2 BR-103 test; S11-K3 live check L4 binds it |
| K11-06 | **`budget_ref` (CI-15).** The ref names the consumer's budget authority (the ledger budget and the service caps, one authority, DX-310); the bridge may resolve it to its own per-connection limits and report `QUOTA_EXCEEDED`. The consumer adds no token ceiling of its own. S11-K1 records the ref as `budget:v1:<16 hex>`, the digest of the `ai_native.budget_authority.v1` document stored with the context v1 plan, so it resolves for the attempt it was sent for; an ANX-01 plan or an unverifiable document keeps the constant `budget:anx01_default`. Enforcement stays P. | clarification | `AN/gateway/agent-gateway.ts:996` (`resolveBudgetRef`, S11-K1, wave-5 merged tree), `AN/context/budget-ref.ts`; S8 Q-24; S11-K1 as-built |
| K11-07 | **CI-12 error fixtures.** Canonical transcripts for `PROVIDER_UNAVAILABLE`, `CONTEXT_TOO_LARGE`, `CAPABILITY_UNSUPPORTED`, `AUTH_REVOKED` in `packages/contracts/ai-native/bridge/fixtures/` (the same documents as the scripted twins in `../provider/fixtures/`, kept equal by test). | additive | §4 |
| K11-08 | **`AUTH_REVOKED` side effect.** The §6 table of 1.0.0 lists `NONE_DISPATCHED` or `UNKNOWN`; 1.1.0 adds `TOOL_RESULTS_COMMITTED` when a tool result was committed earlier in the same attempt (the canonical fixture). The consumer still never retries it (`AI_NATIVE_TURN_NOT_RETRYABLE`) and invalidates every instance's capability cache. | widening of one enum use (the enum value already exists) | `transcript_auth_revoked.json`; S11-C2 AUTH_REVOKED test |
| K11-09 | **Transcript rule 7.** A `turn.completed` with `AWAITING_TOOL_RESULTS` names in `pending_tool_call_ids` only tool calls completed in its attempt. | additive validator rule | candidate validator; the 1.0.0-era auth fixture broke it (`tc_evidence_01`), fixed in S11-K3 |
| K11-10 | **Egress verdict (consumer clause, informative for the adapter).** A `REAL_PROVIDER` profile is admitted only when an operator rule in `AI_NATIVE_EGRESS_POLICY` names it. Without one the capability read says `EGRESS_NOT_ADMITTED`, the snapshot does not offer a send (`AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED`, the detail names the missing policy) and `prepare` refuses `EGRESS_POLICY_DENIED`: no binding, no `startTurn`. The adapter receives content only through the pull, which applies the same verdict. | consumer behaviour, no protocol change | `egress.ts` `egressSendVerdict`; S11-K3 C-L5 tests |
| K11-11 | **Live-capable conformance checks (HF-V1-05, HF-V11-32 harness half).** The smoke runner's bridge lane runs four unscripted checks against a registered adapter: capability read, usage receipt shape, cache receipt shape, revoked connection → typed. Exit code 3 when nothing ran. | consumer tooling, no protocol change | `AN/provider/conformance/live-checks.ts`, `smoke.cli.ts`; kit §7 |

Unchanged and still open from 1.0.0: CI-02 (step_index), CI-03 (`get_turn_status` has no schema), CI-04 (resume as a field), CI-05 (interaction kinds), CI-06 / CI-07 (native field names), CI-08 (pricing snapshot), CI-09 (repo location), CI-10 (compatibility window), CI-11 (tool names opaque).

## 2. Compatibility report: an adapter written for 1.0.0-proposed

| Area | 1.0.0-proposed | 1.1.0-proposed | What the adapter does |
|---|---|---|---|
| Schema files (8) | `*.v1.json` | byte-identical | nothing |
| `schema_version` names, `contract.supported_schema_versions` | `.v1` | unchanged | nothing |
| `AgentBridgePort` (8 methods, signatures) | §4 | unchanged | nothing |
| Request envelope | 14 refs, `context_delivery_plan` / `resume` optional | unchanged (refs only) | nothing |
| Event union (8 types) and rules 1–6 | §5.2 | unchanged; rule 7 added | make every `AWAITING_TOOL_RESULTS` name only its own tool calls |
| Error codes, `consumer_action`, `auto_fallback: false` | §6 | unchanged; `AUTH_REVOKED` may carry `TOOL_RESULTS_COMMITTED` | report the committed state honestly |
| Exchange loop | Option 1 or 2 | Option 2 only | **must change** if built on an SDK loop: end each step with `AWAITING_*` and continue on `submit_*` |
| Content | unspecified (BR-95) | pull port | **must change**: pull before building any provider payload, at start, continuation and resume |
| Refused pull | unspecified (BR-118) | §3 table | **must change**: end with the mapped `turn.failed`, make no provider request |
| `actor_context_ref` | opaque | resolvable `acx_…` | treat as a handle; a not-live ref is a refusal |
| Connection handle | `"default"` | optional resolver | bind `AI_NATIVE_CONNECTION_RESOLVER` beside the adapter if connections are per user (optional) |
| `budget_ref` | constant, meaning open | names the consumer authority (`budget:v1:<16 hex>`, S11-K1) | resolve it to own limits if any; report `QUOTA_EXCEEDED` |
| Version negotiation | `contract_version` major must match | minor bump only | send `1.1.0-proposed` (or `1.1.0` on acceptance); the consumer accepts any major-1 document with the required schema versions (`contractCompatibility`) |
| Idempotency keys, usage receipt rules, cache basis | §4, §8 | unchanged | nothing |

A consumer at 1.1.0 still reads a 1.0.0 capability document (same major); an SDK-loop document is refused as before S11 by `exchangeLoopIncompatibility`.

## 3. Pull refusal → bridge error (K11-03)

| Pull refusal | `code` | `consumer_action` | `retryable` | Consumer task state (S7 rules) |
|---|---|---|---|---|
| `CONTEXT_TOO_LARGE` | `CONTEXT_TOO_LARGE` | `SHRINK_CONTEXT` | true | waits for input; a retry plans a smaller context |
| `ACTOR_CONTEXT_NOT_LIVE` | `CANCELLED` | `NONE` | false | closed |
| `EGRESS_CONSENT_REQUIRED` | `CAPABILITY_UNSUPPORTED` | `WAIT_USER` | false | waits for input; the person consents, then retries |
| `EGRESS_POLICY_DENIED` | `CAPABILITY_UNSUPPORTED` | `NONE` | false | failed |
| `CONTEXT_DIGEST_MISMATCH` | `CAPABILITY_UNSUPPORTED` | `NONE` | false | failed |

Every row: `side_effect_state: NONE_DISPATCHED`, `auto_fallback: false`, one `turn.failed`, no provider request.

## 4. Fixtures and validator rows

Directory `packages/contracts/ai-native/bridge/fixtures/` (25 fixtures; 20 before S11-K3):

| File | Expectation row (candidate validator) |
|---|---|
| `transcript_provider_unavailable.json` | ends `turn.failed PROVIDER_UNAVAILABLE`, retryable, `RETRY_SAME_ATTEMPT` or `NEW_ATTEMPT`, side effect matches whether a tool result was committed |
| `transcript_context_too_large.json` | `CONTEXT_TOO_LARGE` / `SHRINK_CONTEXT`, retryable, `NONE_DISPATCHED`, no tool call |
| `transcript_capability_unsupported.json` | `CAPABILITY_UNSUPPORTED` / `NONE`, not retryable, `NONE_DISPATCHED` |
| `transcript_auth_revoked.json` | `AUTH_REVOKED` / `RECONNECT_CONNECTION`, not retryable, `TOOL_RESULTS_COMMITTED` after the committed tool result (K11-08), rule 7 holds |
| `transcript_pull_refused.json` (BR-118 candidate) | the `turn.failed` is the only event; its (code, action, retryable) is a §3 row; `NONE_DISPATCHED` |

Validator: `tools/validate_bridge_fixtures.py` (= IMPL `bridge/validate_fixtures.py`). On the S11-K3 tree: `result: PASS (0 failure(s), 25 fixture(s))`, negative probes 9 / 9 rejected. The S11-K3 validator replaced the 1.0.0 one at the wave-5 merge (the 1.0.0 one reported the five new files as `unexpected fixture`).

Consumer tests (S11-K3, Mac, no DB):
- `apps/control-api/test/ai-native-s11-k3-bridge.spec.ts`: each fixture valid for ajv and the zod mirror; the four CI-12 files equal their provider twins; the validating boundary delivers each `turn.failed` unchanged with its typed code (never a synthetic `CAPABILITY_UNSUPPORTED`); behind it the real gateway closes the attempt with that code and the S7 task state, nothing submitted after the failure; AUTH_REVOKED invalidates and refuses the retry.
- `apps/control-api/test/ai-native-bridge-conformance.spec.ts` (existing) runs every file of the directory through ajv and zod.

## 5. What accepting this candidate means for Bobby

- [ ] K11-01 STEPWISE only, or a counter-proposal recorded as a contract issue.
- [ ] K11-02 / K11-03 the pull port and its refusal table in the contract (or an equivalent he names).
- [ ] K11-04 / K11-05 the two resolver ports (the connection resolver optional).
- [ ] K11-06 the `budget_ref` meaning and what the bridge enforces from it.
- [ ] K11-07…K11-09 the fixtures and rule 7 as golden files; his adapter's own transcripts replace them at qualification.
- [ ] `contract_version` and `BRIDGE_CONTRACT_VERSION` bumped in his PR; the changelog row below moved from "candidate" to accepted.

## 6. Not claimed

No provider was called. No real receipt, price, latency or cache hit exists. The live checks have only run against the test adapter (labelled `PASS · test adapter`) and a test module; a real run is Bobby's (BR-10, BR-82, BR-102). `runtime_tested: false`.

## 7. Contract issues raised by the candidate

| Id | Issue | Consumer proposal |
|---|---|---|
| CI-16 | Should a refused pull emit `turn.started` first? | no: a refused pull makes no provider request, so no `turn.started`; the fixture has none |
| CI-17 | `AUTH_REVOKED` with `TOOL_RESULTS_COMMITTED` | allowed (K11-08); never retried |

## 8. Version history

| Version | Date | Change |
|---|---|---|
| 1.0.0-proposed | 2026-10-19 | First consumer proposal: 8 schemas, 19 fixtures, validator. Not accepted. |
| 1.1.0-proposed | 2026-10-25 | S11-K3 candidate: K11-01…K11-11, 5 fixtures, validator rows and rule 7. Schemas unchanged. Not accepted. |
