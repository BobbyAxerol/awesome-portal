# Provider / Agent Runtime Bridge: consumer contract proposal V1

```yaml
schema_version: ai_native.bridge_contract_doc.v1
status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22)
contract_version: 1.0.0-proposed
owner: P            # Bobby, provider bridge
author: T           # thanhvuong, consumer proposal for Bobby's review
category: P_CONTRACT_DEPENDENCY
baseline_commit_sha: 7818d5631e0da37563bca5715fd46d40b66ef1de   # received 2026-10-22; the contract text was written against d3d99f26 and nothing bridge-related moved upstream (no ai-native file exists there)
snap_checked: primus-origin/docs/research-loop-plan@7818d563 (first read at d3d99f26)
runtime_tested: false
```

This is the consumer side of the bridge contract that V11 §9 assigns to Bobby. Nothing here is implemented, deployed or tested against a provider. The schemas and fixtures in `bridge/` are contract-test material only, per V11 §9.8 last paragraph. SNAP contains no AI Native or bridge code: a search of `SNAP:apps`, `SNAP:packages` and `SNAP:scripts` for `ai-native` and `ai_native` returns nothing, so every path and endpoint below is `[ĐỀ XUẤT]`.

Bản này là đề xuất của phía consumer. Bobby chốt tên event, URL, vị trí code và phiên bản. Chỗ nào chưa đồng ý thì ghi thành contract issue ở §12, không để hai bên xây hai protocol khác nhau, theo V11 §9.7.

## 1. Scope

| Item | Bridge owns | AI Native owns | Locator |
|---|---|---|---|
| Model exchange: request serialization, role mapping, continuation, native cache options, usage normalization | yes | no | V11 §9.2, §9.8 |
| Research workflow: tool permission, approval, interaction persistence, experiment tracking, review, business state | no | yes | V11 §9.2 |
| Research profile, QuantBT approval, source registry, scientific claim, exposure ledger, run tables, UI theme | no | no, QuantBT or Portal owns them | V11 §9.1 |
| Provider credentials, OAuth, SDK internals, transport | yes | never sees raw secrets | V11 §4.3, §9.4 |
| Instruction packs, evidence selection, block order, budget, context manifest | no | yes | V11 §9.8 |

The bridge never runs a repo-wide shell, never writes production files, never calls QuantBT with more rights than the actor and never enables a tool outside the approved catalog. Source: V11 §9.1.

## 2. Files in this package

| File | Content | Schema version |
|---|---|---|
| `bridge/request.v1.json` | start_turn and resume_turn envelope | `ai_native.agent_bridge.request.v1` |
| `bridge/event.v1.json` | tagged union of 8 event types, incl. `ai_native.user_interaction.v1` | `ai_native.agent_bridge.event.v1` |
| `bridge/error.v1.json` | 8 typed failure codes | `ai_native.agent_bridge.error.v1` |
| `bridge/capabilities.v1.json` | get_capabilities, cache capability per model + transport + auth/billing + bridge version | `ai_native.agent_bridge.capabilities.v1` |
| `bridge/context_delivery_plan.v1.json` | V11 §9.8 logical extension | `ai_native.context_delivery_plan.v1` |
| `bridge/usage_receipt.v1.json` | canonical usage receipt, V11 §14.9 quantities | `ai_native.agent_bridge.usage_receipt.v1` |
| `bridge/tool_result.v1.json` | submit_tool_results item | `ai_native.agent_bridge.tool_result.v1` |
| `bridge/interaction_result.v1.json` | submit_interaction_result body | `ai_native.agent_bridge.interaction_result.v1` |
| `bridge/fixtures/*.json` | 9 transcripts, 6 cache cases, 3 native usage samples, 1 capabilities fixture | mixed |
| `bridge/validate_fixtures.py` | stdlib validator: schema subset, transcript rules, per-case expectations, native mapping, negative probes, secret scan | n/a |

## 3. Single exchange-loop owner

V11 §9.2 gives the model exchange loop to Bobby and the research workflow to thanhvuong. Each continuation step has exactly one owner, and no second loop may call the same tool because the provider is slow. Two ways to satisfy that:

| | Option 1 `SDK_LOOP_WITH_GATEWAY_CALLBACK` | Option 2 `STEPWISE_CONTINUATION` |
|---|---|---|
| Who drives the next model call | Bobby's SDK loop, inside one open stream | Bobby's bridge, started by `submit_tool_results` or `submit_interaction_result` |
| Tool boundary | stream stays open; SDK blocks on a gateway callback for every business tool | step ends with `turn.completed` reason `AWAITING_TOOL_RESULTS` or `AWAITING_INTERACTION` |
| Continuation state | inside the SDK process | opaque, persisted by the bridge per turn + attempt |
| Long user wait | holds a stream or worker | nothing held; matches V11 §9.6 first two bullets |
| Crash or disconnect mid-tool | SDK must rebuild the callback wait | consumer reads the operation receipt, then submits once; bridge resumes |
| Risk | SDK auto-approved tools bypass the gateway, see HF-V1-10 | more round trips per turn |

Consumer preference: **Option 2**. It gives a durable checkpoint at every tool and question boundary, needs no long-held sandbox or DB transaction, and makes HF-V1-11 and HF-V11-23 testable with plain fixtures. Under both options the consumer never calls the model directly and never sees provider continuation tokens. The fixtures in `bridge/fixtures/` are written for Option 2 and the capabilities fixture says `exchange_loop_mode: STEPWISE_CONTINUATION`. If Bobby picks Option 1, the event schema stays the same; only the `AWAITING_*` terminal reasons disappear from mid-turn and `step_index` stays 0.

## 4. Ports

Port names and I/O come from V11 §9.3. The HTTP binding and the TypeScript interface are both `[ĐỀ XUẤT]`; Bobby picks one or both. The HTTP binding is service-to-service only, never browser-reachable, under a proposed prefix `/internal/ai-native/bridge/v1`.

| Port | Owner | Proposed HTTP binding | In-process TypeScript signature | Body / result schema |
|---|---|---|---|---|
| `get_capabilities` | P | `GET /internal/ai-native/bridge/v1/capabilities?connection_ref=` | `getCapabilities(q: { connectionRef: string; actorContextRef: string }): Promise<CapabilitiesV1>` | `capabilities.v1` |
| `start_turn` | P, T builds request | `POST /internal/ai-native/bridge/v1/turns` → `202 { turn_id, attempt_id, request_key }` | `startTurn(req: BridgeRequestV1): Promise<TurnHandle>` | `request.v1` |
| `stream_turn` | P produces, T persists | `GET /internal/ai-native/bridge/v1/turns/{turn_id}/attempts/{attempt_id}/events?after_sequence=` as SSE or NDJSON | `streamTurn(h: TurnHandle, o?: { afterSequence?: number; signal?: AbortSignal }): AsyncIterable<BridgeEventV1>` | `event.v1` |
| `submit_tool_results` | P receives, T produces | `POST .../attempts/{attempt_id}/tool-results` | `submitToolResults(h: TurnHandle, r: readonly ToolResultV1[]): Promise<SubmitAck>` | `tool_result.v1[]` |
| `submit_interaction_result` | T validates, P relays | `POST .../attempts/{attempt_id}/interaction-results` | `submitInteractionResult(h: TurnHandle, r: InteractionResultV1): Promise<SubmitAck>` | `interaction_result.v1` |
| `cancel_model_turn` | P | `POST .../attempts/{attempt_id}/cancel` | `cancelModelTurn(h: TurnHandle, reason: "USER" \| "POLICY" \| "BUDGET"): Promise<CancelOutcome>` | result = `turn.cancelled` payload |
| `get_turn_status` | P | `GET .../attempts/{attempt_id}` | `getTurnStatus(h: TurnHandle): Promise<TurnStatus>` | no schema yet, see CI-03 |
| `resume_turn` | P | `POST .../attempts/{attempt_id}/resume` with `request.v1` incl. `resume` | `resumeTurn(req: BridgeRequestV1 & { resume: ResumeV1 }): Promise<TurnHandle>` | `request.v1` |

Supporting types, consumer proposal:

```ts
type TurnHandle = { turnId: string; attemptId: string; requestKey: string };
type SubmitAck = { accepted: true; duplicate: boolean } | BridgeErrorV1;   // duplicate=true: same request_key seen, nothing re-run
type CancelOutcome = TurnCancelledPayloadV1 | BridgeErrorV1;
type ResumeV1 = { after_sequence: number; reason: "STREAM_LOST" | "CONSUMER_RESTART" };
type TurnStatus = {                                                        // CI-03, no JSON Schema yet
  state: "STREAMING" | "AWAITING_TOOL_RESULTS" | "AWAITING_INTERACTION" | "COMPLETED" | "FAILED" | "CANCELLED" | "UNKNOWN";
  last_sequence: number; resumable: boolean; capability_revision: string;
};
```

Idempotency keys: request `turn_id:attempt_id`; tool result `turn_id:attempt_id:tool_call_id`; interaction result `interaction_id:expected_revision`. A repeated key returns `duplicate: true` and re-runs nothing. Locator: V11 §9.4 example `request_key`, §9.6 third bullet.

## 5. Envelopes

### 5.1 Request

All 14 fields of the V11 §9.4 example are required. `actor_context_ref` is set by the authenticated backend. `connection_ref` is a handle to a secret or an official account connection on Bobby's side; `additionalProperties: false` rejects any raw key, token, cookie or password field, and the validator has a negative probe for it. Two optional `[ĐỀ XUẤT]` fields: `context_delivery_plan`, sent only when capabilities say `accepts_context_delivery_plan: true` per V11 §9.8, and `resume`, used only by `resume_turn`.

### 5.2 Events

Envelope: `schema_version, event_id, turn_id, attempt_id, sequence, step_index, emitted_at, type, payload`. `step_index` is `[ĐỀ XUẤT]` for Option 2.

| `type` | Payload, all fields required | Consumer action |
|---|---|---|
| `turn.started` | `model_profile_ref, capability_revision, bridge_version, provider_request_ref, continuation_of` | open step, record runtime label |
| `text.delta` | `block_index, text` | append to message projection |
| `tool.call.completed` | `tool_call_id, name, arguments, arguments_complete=true` | validate against catalog, run domain policy, dispatch once |
| `interaction.requested` | `ai_native.user_interaction.v1` per V11 §10.2, `effect=CONTEXT_ONLY`, `kind` clarification or suggestion | persist interaction, render card |
| `usage.updated` | `receipt: usage_receipt.v1` | upsert by `provider_request_ref + usage_revision` |
| `turn.completed` | `terminal_reason, pending_tool_call_ids, pending_interaction_id, final_usage_receipt_id, notices` | close step or turn |
| `turn.failed` | `error: error.v1` | follow `consumer_action` |
| `turn.cancelled` | `requested_by, provider_stop, quantbt_effect=NONE_MODEL_TURN_ONLY, partial_usage_receipt_id` | close turn; no QuantBT effect |

Rules enforced by `validate_fixtures.py`:

1. `sequence` starts at 1 and is contiguous per `turn_id + attempt_id`.
2. A repeated sequence is legal only after a resume request and must be byte-identical, same `event_id`.
3. No event follows `turn.failed`, `turn.cancelled` or `turn.completed` with `END_TURN`.
4. Partial tool arguments are never emitted; `arguments_complete` is the constant `true`. HF-V1-06.
5. Provider-native continuation never appears in events. V11 §9.5 last paragraph.
6. An interaction over the bridge cannot grant approval; `effect` is the constant `CONTEXT_ONLY`. Approvals and source proposals are created by the AI Native workflow. V11 §10.1, §10.2.

## 6. Errors

| `code` | Typical `consumer_action` | `side_effect_state` | Retryable | UX label from the pack | Fixture |
|---|---|---|---|---|---|
| `PROVIDER_UNAVAILABLE` | `RETRY_SAME_ATTEMPT` or `NEW_ATTEMPT` | `NONE_DISPATCHED` | yes | `provider unavailable`, PACK:docs/03_BACKEND_DEPENDENCIES.md §5 item 7 | candidate `transcript_provider_unavailable.json` (`PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` §4), CI-12 |
| `QUOTA_EXCEEDED` | `WAIT_USER` | `NONE_DISPATCHED` | no | `quota limited`, same locator | `transcript_quota.json` |
| `TIMEOUT` | `RECONCILE_RECEIPTS_FIRST` | `TOOL_RESULTS_COMMITTED` or `UNKNOWN` | yes, after reconcile | `provider unavailable` `[SUY RA]` | `transcript_timeout.json` |
| `MALFORMED_TOOL_CALL` | `NEW_ATTEMPT` | `NONE_DISPATCHED` | yes | none in pack `[SUY RA]` | `transcript_malformed_tool.json` |
| `CANCELLED` | `NONE` | `NONE_DISPATCHED` or `UNKNOWN` | no | `Stop agent` control, PACK:docs/03_BACKEND_DEPENDENCIES.md §1 AN-BE-09 | `transcript_cancel.json` uses `turn.cancelled` |
| `CONTEXT_TOO_LARGE` | `SHRINK_CONTEXT` | `NONE_DISPATCHED` | yes, with a new manifest | none in pack `[SUY RA]` | candidate `transcript_context_too_large.json` (`PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` §4) |
| `CAPABILITY_UNSUPPORTED` | `NONE` | `NONE_DISPATCHED` | no | none in pack `[SUY RA]` | candidate `transcript_capability_unsupported.json` (`PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` §4) |
| `AUTH_REVOKED` | `RECONNECT_CONNECTION` | `NONE_DISPATCHED` or `UNKNOWN` | no | HF-V1-20 behaviour | candidate `transcript_auth_revoked.json` (`PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` §4); the candidate also allows `TOOL_RESULTS_COMMITTED` (K11-08) |

`auto_fallback` is the constant `false`: quota or auth failures never switch to a paid API or another account without an approved policy. V11 §9.6 last bullet, HF-V1-16.

## 7. Pause, reply, retry, reconnect

| V11 §9.6 rule | Contract mechanism | Fixture |
|---|---|---|
| Question waits as a durable interaction | `interaction.requested` then `turn.completed AWAITING_INTERACTION`; nothing held open | `transcript_question_reply.json` |
| No endless resume of one connection | `features.resume` = `REPLAY_FROM_SEQUENCE`, `STATUS_ONLY` or `UNSUPPORTED`; `max_suspend_seconds` null when unknown | `capabilities.json` |
| Lost stream after a tool: read receipt first | `tool_result.operation_receipt_ref`; `TIMEOUT` with `RECONCILE_RECEIPTS_FIRST`; resume replays, the tool never runs twice | `transcript_timeout.json`, `transcript_reconnect.json` |
| Provider switch only at a safe boundary, no raw continuation transfer | new `turn_id` with a new `model_profile_ref`; continuation stays inside the bridge | CI-04 |
| Review failure keeps evidence, Retry review makes no run | bridge errors carry no QuantBT effect; `turn.cancelled.quantbt_effect` is constant | `transcript_cancel.json` |
| Unknown usage is unknown, never 0 | receipt `availability`, `category_basis`, null counts | `cache_USAGE_NOT_REPORTED.json` |
| No silent fallback on quota | `auto_fallback=false`, `consumer_action=WAIT_USER` | `transcript_quota.json` |

## 8. Context delivery, cache and usage

Ownership follows V11 §9.8: thanhvuong owns policy and instruction packs, evidence, history, tool subset, stable block order, budget and manifest; Bobby owns role mapping, native cache-control, TTL, breakpoints, routing options, serialization, opaque continuation and native usage normalization. No vendor cache knob reaches the frontend.

**Context delivery plan.** Blocks are ordered stable-first: `TRUSTED_POLICY`, `TRUSTED_RUNTIME_REFERENCE`, `APPROVED_SKILL`, `UNTRUSTED_REFERENCE_DATA`, `CURRENT_TASK_DATA`. The validator rejects any other order, which is the application-side part of HF-V11-14. `VERSIONED` describes reuse potential only. `UNTRUSTED_REFERENCE_DATA` means the content gets no instruction or tool authority; it says nothing about QuantBT data quality. Per-block `digest`, `token_estimate`, `sensitivity` and `acl_scope_ref` carry the V11 §9.8 table fields.

**Cache capability.** `model_profiles[].cache.support` is `SUPPORTED`, `UNSUPPORTED` or `UNKNOWN` and is keyed by `resolved_for = model + transport + auth_mode + billing_mode + bridge_version`. TTL and size options are resolved by the provider adapter and never hardcoded in AI Native. The capabilities fixture keeps both real-provider profiles `NOT_ENABLED` with cache `UNKNOWN`, so a subscription is never assumed to behave like a paid API.

**Usage receipt.** One receipt per provider request and revision. Canonical quantities follow V11 §14.9:

```text
input_total_tokens = ordinary_input_tokens + cache_read_input_tokens + cache_write_input_tokens
cache_write_input_tokens = sum(cache_write_buckets[].tokens) when the provider splits buckets
```

`category_basis` says per bucket whether a value is `REPORTED`, `DERIVED`, `CONFIRMED_ABSENT` or `UNKNOWN`. Zero is allowed only with `CONFIRMED_ABSENT`; otherwise a missing value is null and `availability` is `PARTIAL` or `NOT_REPORTED`. Streaming snapshots are upserted by `provider_request_ref + usage_revision` and never summed per `usage.updated`; the reconnect fixture replays a usage event and the validator reconciles input_total 2950, where summing every `usage.updated` would give 6250. The receipt carries no price: `cost.state` plus `pricing_ref`, and Portal prices from Bobby's versioned pricing snapshot per V11 §14.10.

**Native shapes.** Field names are only those V11 §14.9 lists. Real mappings need Bobby's actual provider response fixtures per model and transport, V11 §14.9 last sentence.

| Family | Native fields used | Canonical mapping in the samples | Unknown, kept null |
|---|---|---|---|
| OpenAI-shaped | `cached_tokens`, `cache_write_tokens` | read, write | ordinary, total, output: their native names are not in V11 §14.9 |
| Claude-shaped | `input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens` | ordinary, read, write; total = sum | output |
| DeepSeek-shaped | `prompt_cache_hit_tokens`, `prompt_cache_miss_tokens` | read, ordinary | write category not confirmed, so total and write stay null |

## 9. Fixtures

| File | Proves | Test ids |
|---|---|---|
| `transcript_plain_text.json` | text only, one receipt, END_TURN | HF-V1-05 |
| `transcript_read_tool.json` | complete tool call, gateway result with receipt, second step | HF-V1-06, HF-V1-10 |
| `transcript_write_proposal.json` | proposal stored, not applied | HF-V1-09 `[SUY RA]` |
| `transcript_question_reply.json` | interaction, CAS reply on revision 1, CONTEXT_ONLY | HF-V1-07 |
| `transcript_cancel.json` | model turn cancelled, QuantBT untouched, partial usage kept | V11 §9.3 |
| `transcript_timeout.json` | timeout after a committed tool: reconcile receipts first | HF-V1-11 |
| `transcript_quota.json` | quota stop, no fallback | HF-V1-16, HF-V11-26 |
| `transcript_malformed_tool.json` | bad tool args never dispatched | HF-V1-06 |
| `transcript_reconnect.json` | resume, identical replay, one tool run, usage not double counted | HF-V1-11, HF-V11-23 |
| `cache_NO_CACHE_SUPPORT.json` | zero only with CONFIRMED_ABSENT | HF-V11-25 |
| `cache_USAGE_NOT_REPORTED.json` | all null, cost UNKNOWN, turn continues | HF-V11-25 |
| `cache_COLD_WRITE.json` | read 0, write with one bucket | HF-V11-21, HF-V11-24 shape only |
| `cache_PARTIAL_READ.json` | read plus write plus ordinary sum to total | HF-V11-21 |
| `cache_WARM_READ.json` | read with write 0 | HF-V11-24 shape only |
| `cache_CACHE_OPTION_REJECTED.json` | rejected option is a notice; turn continues within budget | HF-V11-25 |
| `native_usage_openai_shaped.json` | partial native layout keeps unknowns null | HF-V11-20 |
| `native_usage_claude_shaped.json` | total = input + read + creation | HF-V11-21 |
| `native_usage_deepseek_shaped.json` | hit/miss not treated as OpenAI-compatible | HF-V11-22 |
| `capabilities.json` | test adapter labelled TEST_ADAPTER; real profiles NOT_ENABLED; no auto-approved SDK tools | HF-V1-05, HF-V1-10, HF-V1-20 |

Deterministic fixtures never count as cache-hit evidence. HF-V11-24 needs real receipts at qualification, V11 §17.6.

## 10. Version, changelog, compatibility

| Rule | Proposal |
|---|---|
| Version source | `capabilities.contract.contract_version` plus `supported_schema_versions` |
| Additive change | new optional field or enum value → new minor contract version and a new `*.v1.x` changelog line; schema file name stays `.v1` until a breaking change |
| Breaking change | new `*.v2` schema files; bridge serves v1 and v2 side by side |
| Compatibility window | bridge keeps the previous schema version for at least two consumer PR cycles or 30 days, whichever is longer `[ĐỀ XUẤT]`; deprecations are listed in `deprecated_schema_versions` |
| Consumer behaviour on unknown version | typed failure `CAPABILITY_UNSUPPORTED`, never a silent best-effort parse, per HF-V1-18 |
| Source of truth | Bobby's contract folder, proposed `apps/control-api/src/ai-native/bridge/contract/**` and `packages/contracts/schemas/ai-native-bridge/**`, both `bobby_owned_provider` in SCOPE_MANIFEST.yaml |

Changelog:

| Version | Date | Change |
|---|---|---|
| 1.0.0-proposed | 2026-10-19 | First consumer proposal from thanhvuong for Bobby review. 8 schemas, 19 fixtures, validator. Not accepted. |
| 1.1.0-proposed | 2026-10-25 | Candidate in its own file `PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` (S11-K3): K11-01…K11-11, 5 fixtures, validator rows and rule 7, compatibility report; schemas unchanged. Not accepted (P decides, BR-96 / BR-118). This file stays the 1.0.0 text. |

## 11. What Bobby delivers before real integration

Checklist from V11 §9.7. Each box stays open until Bobby hands the artifact over.

- [ ] **Contract version + changelog**: request, event and error schemas, compatibility window, source of truth. This draft is input only.
- [ ] **Capabilities fixture**: tools, streaming, attachment, resume and cost fields for each enabled profile. `bridge/fixtures/capabilities.json` is the proposed shape.
- [ ] **Success and error transcripts**: plain text, read tool, write proposal, question/reply, cancel, timeout, quota, malformed tool, reconnect. Proposed shapes are in `bridge/fixtures/transcript_*.json`; Bobby's versions must come from his adapter.
- [ ] **Auth and connection instructions**: dev connection, who uses it, secret storage, nothing in Git.
- [ ] **Consumer test harness**: the same consumer tests run against the fake bridge and the real bridge, HF-V1-05 and HF-V11-32.
- [ ] **Safe built-in tools policy**: SDK shell and file tools disabled or sandbox-only, no auto-approved tools, business tools only through the AI Native gateway.
- [ ] **Operational receipt**: bridge build and version, request refs, usage and error mapping, proof that retry never repeats a tool.

Plus the V11 §9.8 extension: context delivery acceptance flag, cache capability per profile, and usage mapping version with actual native response fixtures.

## 12. Contract issues for Bobby

| Id | Issue | Consumer proposal |
|---|---|---|
| CI-01 | Exchange loop mode | Option 2 `STEPWISE_CONTINUATION` |
| CI-02 | Multi-step turn: `step_index` and one `turn.started` per step | accept both, or rename events |
| CI-03 | `get_turn_status` result has no schema | add `turn_status.v1.json` with the `TurnStatus` shape in §4 |
| CI-04 | Resume as a `resume` field on `request.v1` or a separate body | field on `request.v1`, same `request_key` |
| CI-05 | Interaction kinds allowed over the bridge | only `clarification` and `suggestion`, effect `CONTEXT_ONLY` |
| CI-06 | Native field names for total input and output are not in V11 §14.9 | Bobby supplies actual response fixtures per model + transport |
| CI-07 | DeepSeek-shaped write category | confirm absent or keep `UNKNOWN` |
| CI-08 | Pricing snapshot ownership and `pricing_ref` format | Bobby configures, AI Native reads |
| CI-09 | Repo location of bridge provider code and contract files | paths in §10, all `bobby_owned_provider` |
| CI-10 | Compatibility window length | two PR cycles or 30 days |
| CI-11 | Tool names `research.read_evidence` from V11 §9.5 and `ai_native.propose_source_change` `[ĐỀ XUẤT]` | tool catalog is thanhvuong's, bridge treats names as opaque |
| CI-12 | Fixtures still missing for `PROVIDER_UNAVAILABLE`, `CONTEXT_TOO_LARGE`, `CAPABILITY_UNSUPPORTED`, `AUTH_REVOKED` | written by S11-K3 in the canonical bridge dir with validator rows (`PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` §4); Bobby accepts, amends or refuses them with the candidate (BR-96, PB-K3-1) |

Later issues CI-13 (content pull port), CI-13b (pull refusal → bridge error, BR-118), CI-14 (actor-context and connection resolvers, BR-103) and CI-15 (`budget_ref` meaning) are written as clauses K11-01…K11-11 of the candidate `PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` (S11-K3, PROPOSED, not accepted; owner P).
