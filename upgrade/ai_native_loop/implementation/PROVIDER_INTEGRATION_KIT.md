# Provider integration kit (addendum A: §5.5) · S11-C2

Audience: Bobby (provider owner, lane P). This kit is everything the Portal consumer side already does, so that a real adapter plugs in by registration and configuration only. It adds no vendor, no key, no transport and no network call. Paths are relative to `apps/control-api/src/ai-native/` (`AN/`) unless they start with `apps/` or `packages/`. Line numbers come from the S11-C2 tree (`sb_s11_c2`, base 4fd147ee plus C2), re-checked on the wave-5 merged tree (K1 + K2 + K3 + F2 over b621d17e) for the lines that moved (S11-D3); S11-K4 touched none of the files cited here.

Status words follow A: §10.1. `PASS · test adapter` means scripted model events through the real gateway and services. `PASS · fixture` means the evidence comes from the labelled fixture reader. `PASS · live bridge (unscripted checks only)` is the only kind of live PASS the smoke runner can give. Real-provider qualification stays NOT_RUN and belongs to P.

## 1. Ports you implement or bind

| Port | File:line | Who binds it | Notes |
|---|---|---|---|
| `AgentBridgePort` (8 methods) | `AN/bridge/contract.ts:527` | your adapter | `getCapabilities`, `startTurn`, `streamTurn`, `submitToolResults`, `submitInteractionResult`, `cancelModelTurn`, `getTurnStatus`, `resumeTurn`. The protocol files under `AN/bridge/**` are read-only for T. |
| `AI_NATIVE_PROVIDER_ADAPTER` token | `AN/provider/provider.tokens.ts:21` | your `AI_NATIVE_PROVIDER_ADAPTERS: Provider[]` | Optional. When nothing is registered you get `UnavailableBridge` and the absence `PROVIDER_ADAPTER_NOT_REGISTERED`. |
| `AI_NATIVE_CONNECTION_RESOLVER` token, `AiNativeConnectionResolver` | `AN/provider/provider.tokens.ts:40`, `AN/provider/capability.service.ts:59` | your adapter (optional, BR-103) | `connectionRefFor({workspaceId, actorUserId}) → handle \| null`. Used for a capability read made before any binding exists. `null` or unbound keeps `"default"` (`CAPABILITY_DEFAULT_CONNECTION_REF`, line 64). An invalid handle gives the typed absence `PROVIDER_NOT_CONNECTED` and makes no bridge call. It is a handle only: never a secret, never sent to a browser. |
| Content pull port `AiNativeContentPullPort` (= `AiNativeContextMaterializer`) | `AN/provider/content-port.ts:30`, `AN/provider/materializer.contract.ts:97` | T (bound as `AI_NATIVE_CONTEXT_MATERIALIZER`, `provider.tokens.ts:25`) | You call it. You never implement it. See §5. |
| `pullContent(port, request, signal)` / `materializeRefusalToBridgeError(code, msg)` | `AN/provider/content-port.ts:56`, `:40` | T helpers | They wrap one pull. A refusal comes back as the `BridgeErrorV1` your `turn.failed` should carry. |
| Actor context resolver | `AN/provider/provider.tokens.ts:23` (`AI_NATIVE_ACTOR_CONTEXT`) | T | It resolves `actor_context_ref` (`acx_…`) to its scope: workspace, actor and `live`. |

The orchestrator rules are written down once, in `AN/provider/orchestration.ts:36` (`AI_NATIVE_ORCHESTRATION`):

- exchange loop `STEPWISE_CONTINUATION`
- next-step issuer and tool executor = the AI Native gateway
- the model turn is owned by the provider bridge
- a provider retry never re-runs a side effect
- Stop = `NONE_MODEL_TURN_ONLY`

A capability document with any other `exchange_loop_mode` is contract-incompatible (`exchangeLoopIncompatibility`, line 52). It is checked in `AN/provider/validating-bridge.ts:138`, projected as a typed absence, and never admitted.

## 2. Registration point

There are two additive lines in `AN/ai-native.module.ts`. They are pre-agreed (Q-20 / CI-09) and documented in `AN/provider/provider.tokens.ts:5-13`:

```ts
import { AI_NATIVE_PROVIDER_ADAPTERS } from "./bridge/provider/adapter.module";
...AI_NATIVE_PROVIDER_ADAPTERS,            // inside AI_NATIVE_PROVIDERS
```

The factory is `providerBridge(config, adapter, s7)` at `AN/ai-native.module.ts:585`. With `FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true` it wraps your adapter in `ValidatingBridge` with origin `ADAPTER`. Every capability document, event, error and ack is validated at that boundary. A violation closes the attempt typed (`CAPABILITY_UNSUPPORTED`, `TIMEOUT` / `RECONCILE`), and nothing reaches the services unchecked.

## 3. Configuration (three modes)

| Mode | Flags / settings (`apps/control-api/src/config.ts:340-357`) | What runs |
|---|---|---|
| Provider off (default) | `FEATURE_AI_NATIVE_PROVIDER=false` | The S7 path, byte-identical to 5939a3a5 (flag-off spec rows, DX-300). No binding and no invalidation row, even for `AUTH_REVOKED`. |
| Test | `FEATURE_AI_NATIVE_PROVIDER=true`, `FEATURE_AI_NATIVE_FIXTURE_BRIDGE=true` (or the conformance harness with `ProviderTestAdapter`) | Fixture or test adapter. The built-in egress rule admits the `TEST_ADAPTER` runtime label only. |
| Live | `FEATURE_AI_NATIVE_PROVIDER=true`, `FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true`, `FEATURE_AI_NATIVE_FIXTURE_BRIDGE=false` (the two bridges are mutually exclusive, `config.ts:648`), `AI_NATIVE_EGRESS_POLICY=<policy JSON>`, optional `AI_NATIVE_DEFAULT_MODEL_PROFILE`, `AI_NATIVE_CAPABILITY_TTL_MS` (1 000–3 600 000, default 60 000), `AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS` (default 15 000) | Your adapter behind `ValidatingBridge`. |

Egress policy shape (BR-97). With no rule matching a `REAL_PROVIDER` profile, nothing leaves the workspace:

```json
{"schema_version":"ai_native.egress_policy.v1","rules":[{"match":{"runtime_label":"REAL_PROVIDER","model_profile_ref":"<profile>"},
  "classes":{"CONVERSATION":"ALLOWED","WORKSPACE_REFERENCE":"CONSENT_REQUIRED","AGGREGATE_METRICS":"CONSENT_REQUIRED"}}]}
```

There is one verdict for every send path: `egressSendVerdict` (`AN/provider/egress.ts:174`). It runs gate 1, policy not configured; then gate 2, class `DENIED`; then gate 3, consent required. `EgressPolicy.configuredFor` (`egress.ts:110`) is true for `TEST_ADAPTER` and true for `REAL_PROVIDER` only when a rule matches. The paths that apply the verdict:

- Attempt start: `AN/provider/gateway-hooks.ts:127` `prepare`. A real profile without a rule is never admitted: no binding and no `startTurn`.
- Each tool: `gateway-hooks.ts:216` `checkTool`. Refused as `EGRESS_POLICY_DENIED`, nothing dispatched.
- Tool results before `submitToolResults`: `gateway-hooks.ts:248` `checkResults`, from `AN/gateway/agent-gateway.ts:1099`. A consent revoked after the tool ran cancels the model turn by `POLICY`; nothing is submitted.
- Content pull: `AN/provider/materialize/materializer.service.ts` `checkEgress`. The refusal is `EGRESS_POLICY_DENIED` "nothing was returned".
- Capsule export to a provider: `AN/capsules/capsules.service.ts` `refuseEgress`. It stops at `EGRESS_DENIED` before the class rule.
- Review: reviews go through the same generic model-turn port, so the same gates apply (scenario S13).

With no rule for a `REAL_PROVIDER` profile, the capability read marks it `EGRESS_NOT_ADMITTED`, the session snapshot does not offer `conversation.send` (or the other send actions): `enabled: false`, `AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED`, detail `no egress policy is configured for <profile>; nothing may leave the workspace` (S11-K3, C-L5). `prepare` re-checks and refuses `EGRESS_POLICY_DENIED` with the not-configured sentence; no binding, no `startTurn`. The snapshot judges from the last capability read of the process (no bridge call in a GET); before any read the send stays offered and `prepare` decides.

Shared invalidation key (S11-K3, C-L6): the key of (workspace, actor) is `<row count>:<greatest invalidation_id>` of `ai_native.provider_cache_invalidations` (append-only, no DELETE grant), so a row stamped by a replica whose clock is behind still changes it. Migration 170 adds a target guard: a named session belongs to the row's workspace and a named attempt to that session.

## 4. Request, event and error examples (canonical fixtures, do not fork)

Directory: `packages/contracts/ai-native/bridge/` (schemas `*.v1.json`) and `fixtures/` (transcripts). Use these as your golden files:

- Request: the first element of `fixtures/transcript_read_tool.json`. It carries `schema_version: ai_native.agent_bridge.request.v1`, `task_id`, `turn_id`, `attempt_id`, `request_key = <turn>:<attempt>`, and refs only: `actor_context_ref`, `connection_ref`, `model_profile_ref`, `instruction_pack_ref`, `context_manifest_ref`, `message_bundle_ref`, `tool_catalog_ref`, `budget_ref`, `policy_revision`. No content travels in the request; content is pulled (§5).
- Events: the same transcript. `turn.started` carries `model_profile_ref`, `capability_revision`, `bridge_version`, `provider_request_ref` and `continuation_of`. After it come `tool.call.completed` (complete arguments only) and then `turn.completed` with `terminal_reason: AWAITING_TOOL_RESULTS` and `pending_tool_call_ids`. Other transcripts: `transcript_plain_text`, `transcript_question_reply`, `transcript_write_proposal`, `transcript_cancel`, `transcript_timeout`, `transcript_quota`, `transcript_reconnect`, `transcript_malformed_tool`, `transcript_read_evidence`.
- Errors: `error.v1.json`. Fields are `code`, `retryable`, `consumer_action`, `side_effect_state`, `auto_fallback: false`, `retry_after_seconds` and `message_safe`. The codes the consumer reacts to are listed in §6.
- Capabilities: `fixtures/capabilities.json`. It has `contract.exchange_loop_mode: STEPWISE_CONTINUATION`, `connections[]` (handle, state, auth_mode, billing_mode, owner), `model_profiles[]` (runtime label, admitted tools, cache / usage support), `capability_revision` and `policy_revision`.
- Usage: `usage_receipt.v1.json`, plus `fixtures/native_usage_*_shaped.json` and `fixtures/cache_*.json` for the cache-read / cache-write mapping.

## 5. Callback lifecycle and content pull / push

1. Capability read. `AiNativeCapabilityService.read(ws, actor)` (`AN/provider/capability.service.ts:168`) calls `getCapabilities` with the resolver's handle or `"default"`. The result is cached per actor with an explicit TTL (`AI_NATIVE_CAPABILITY_TTL_MS`), a bound (`CAPABILITY_CACHE_MAX_ENTRIES` = 1 024, oldest dropped first) and a shared invalidation key over `ai_native.provider_cache_invalidations` (migration 164; `<row count>:<greatest invalidation_id>` since S11-K3, §3). Another instance that sees a newer key reads again before its TTL. If the key cannot be read, the cache is bypassed (fail-safe).
2. Attempt start. `prepare` writes one binding (`provider_attempt_bindings`, `acx_…`) before `startTurn`; the identity and receipt are persisted before dependent work (A: §5.4). A binding whose actor or workspace differs from the session's is an identity change (BR-100): the attempt is cancelled or failed with `PROVIDER_ACTOR_MISMATCH`, and an `IDENTITY_CHANGED` invalidation row is written for both actors.
3. Stream. Events are validated and persisted in sequence. Duplicates at or below `bridge_last_sequence` are no-ops; a differing repeat closes the attempt `TIMEOUT` / `RECONCILE`. Unknown events become `CAPABILITY_UNSUPPORTED`.
4. Tools. The gateway runs every tool through one gate: membership, then catalog / mode / task kind / schema, then flags, then egress. A TOOL_RESULT checkpoint is committed before anything is submitted. A retry reuses an earlier attempt's receipt (`dispatched: false`, `reused_checkpoint_id`) and never runs the tool again.
5. Questions. `interaction.requested` is persisted only while the session owner is still a member. A question is never an approval.
6. Revocation mid-stream (F11-04, BR-104). A membership loss seen at a tool or a question card makes the gateway call `cancelModelTurn(handle, "POLICY")`, close the attempt `CANCELLED_BY_POLICY` with that reason, submit nothing and write a `MEMBERSHIP_REVOKED` invalidation row. A resume after the loss is cancelled before any bridge call.
7. AUTH_REVOKED. `turn.failed` with `AUTH_REVOKED` / `RECONNECT_CONNECTION` fails the task. A retry is refused (`AI_NATIVE_TURN_NOT_RETRYABLE`, the S7 rule), and an `AUTH_REVOKED` row invalidates every instance's cache. A new send then re-reads capabilities. A `REVOKED` connection is a typed absence, and the turn fails `PROVIDER_UNAVAILABLE` / `NONE_DISPATCHED` with no `startTurn`.
8. Stop. `cancelModelTurn(handle, "USER")` ends the model turn only. It never claims a canonical run is cancelled.

Content pull (BR-95). After `startTurn`, the adapter calls `materialize({actor_context_ref, turn_id, attempt_id, request_key})` on the pull port (`pullContent` helper). It gets back blocks with `ref`, `kind`, `stability`, `digest`, `data_class`, `content` and `token_estimate`, already filtered by egress and consent. The typed refusals map as follows (`materializeRefusalToBridgeError`). All are `NONE_DISPATCHED` with `auto_fallback: false`.

| Pull refusal | Bridge error to end the turn with |
|---|---|
| `CONTEXT_TOO_LARGE` | `CONTEXT_TOO_LARGE` / `SHRINK_CONTEXT`, retryable |
| `ACTOR_CONTEXT_NOT_LIVE` | `CANCELLED` / `NONE` |
| `EGRESS_CONSENT_REQUIRED` | `CAPABILITY_UNSUPPORTED` / `WAIT_USER` |
| `EGRESS_POLICY_DENIED`, `CONTEXT_DIGEST_MISMATCH` | `CAPABILITY_UNSUPPORTED` / `NONE` |

There is no push. The Portal never sends content into the adapter except tool results and interaction results through the port.

## 6. Capability and usage mapping

- Absences, projected in the snapshot `axes.provider` and never shown as 0: `PROVIDER_ADAPTER_NOT_REGISTERED`, `PROVIDER_NOT_CONNECTED`, `CAPABILITY_UNSUPPORTED` (contract incompatible, SDK loop included) and `PROVIDER_UNAVAILABLE`.
- Errors the consumer acts on:
  - `AUTH_REVOKED`: no retry; invalidate.
  - `PROVIDER_UNAVAILABLE` / `NEW_ATTEMPT`: retry allowed.
  - `CONTEXT_TOO_LARGE`: shrink.
  - `TIMEOUT` / `RECONCILE`: receipts first.
  - Any error with `side_effect_state: TOOL_RESULTS_COMMITTED`: retry reuses the receipts.
- Usage: `usage.updated` with a `CUMULATIVE_SNAPSHOT` or `FINAL` marker, upserted per revision. A partial snapshot never doubles a total (scenario S12). Cache read / write counts follow `fixtures/cache_*.json`.

## 7. Smoke runner (swap the adapter by configuration only)

File: `AN/provider/conformance/smoke.cli.ts`. It is not under `apps/control-api/scripts/`, because that directory is unclassified in the scope manifest (DX-S11-C2-2). It is built with the app.

```bash
cd apps/control-api && npm run build
node dist/ai-native/provider/conformance/smoke.cli.js                    # test adapter lane (default)
node dist/ai-native/provider/conformance/smoke.cli.js --only=S14_USER_REVOKED,O3_PROVIDER_RETRY_NEVER_RERUNS --json
AI_NATIVE_SMOKE_ADAPTER=bridge \
AI_NATIVE_SMOKE_BRIDGE_MODULE=dist/ai-native/bridge/provider/adapter.module.js \
AI_NATIVE_EGRESS_POLICY='<policy JSON>' \
node dist/ai-native/provider/conformance/smoke.cli.js
```

The kit itself as data (A3 §14.3, A3-H): `--kit` prints `ai_native.provider_kit.v1` (entry point, contract version, schema
versions, the example fixture files, the registration hunk as `provider.tokens.ts` has it, callbacks, the off / test / live /
smoke switches, these commands with their expected totals, and the exit codes) and runs nothing. `--kit=receipts` also runs the
test adapter lane and lists, per scenario, the host checks next to the adapter's own statements.

```bash
node dist/ai-native/provider/conformance/smoke.cli.js --kit            # the kit, nothing runs
node dist/ai-native/provider/conformance/smoke.cli.js --kit=receipts   # + host checks and adapter statements per scenario
node dist/ai-native/provider/conformance/smoke.cli.js --json | jq .totals
```

Stdout is the document alone in `--json` and `--kit` (A3 closing): Nest log lines go to stderr, and the lines the text mode
prints before the table (an unloadable bridge module, unknown live-check names) are the `notes` array of the JSON document.

Every check in the smoke JSON carries a `basis` (A3 §14.2, DX-A3H-4): `HOST` when the runner read the fact itself (the stored
turns, events, checkpoints, gateway verdicts, command and receipt counts, context plan blocks, usage receipt revisions), or
`ADAPTER_STATEMENT` when it is what the adapter says it saw. A scenario never passes on adapter statements alone where the host
can see the fact: S03, S09, S12, S13, S14, S15 and O2 each pass with host checks beside them, and
`test/ai-native-a3h-conformance.spec.ts` alters one stored fact per id after the run so the host check fails while every adapter
statement still passes. What stays an adapter statement (the model's own receipt of a result, the resume count, the pulled
bytes) is native transport: NOT_RUN on the bridge lane until Bobby's module runs it.

The bridge module must export either `createSmokeBridge(): AgentBridgePort`, or `AI_NATIVE_PROVIDER_ADAPTERS` binding `AI_NATIVE_PROVIDER_ADAPTER` with a `useValue`, a `useFactory` without `inject`, or a `useClass` with a zero-argument constructor. Anything else is reported, never guessed. The loader is `loadSmokeBridge` (`smoke.cli.ts`); the benchmark provider lane uses the same loader.

Live-capable, unscripted checks (S11-K3, CA-22). Switch them on by configuration only:

| Setting | Meaning |
|---|---|
| `AI_NATIVE_SMOKE_LIVE_CHECKS` | `all`, or a comma list of `capability`, `usage`, `cache`, `auth` (or the ids `L1_CAPABILITY_READ`, `L2_USAGE_RECEIPT`, `L3_CACHE_RECEIPT`, `L4_AUTH_REVOKED`); unknown names are listed and ignored |
| `AI_NATIVE_SMOKE_REVOKED_CONNECTION_REF` | a connection handle your adapter reports revoked (L4 only; a handle, never a secret) |
| `AI_NATIVE_SMOKE_LIVE_PROMPT` | the one short prompt L2 / L3 send (default `Reply with one short sentence.`) |

| Check | What it reads from your adapter (no scripted event) |
|---|---|
| L1 capability read | a document with no absence; contract compatible (major 1, `STEPWISE_CONTINUATION`); no auto-approved tool; a real profile admitted only with an egress rule naming it; the public projection passes its schema and carries no connection handle |
| L2 usage receipt shape | one short turn completes; every `usage.updated` receipt passes `usage_receipt.v1`; an unknown count is `null` with basis `UNKNOWN`, never a number; `input_total = ordinary + read + write` when all are known; write = sum of buckets; revisions only grow; the session usage equals the latest revision of each provider request (no double count) |
| L3 cache receipt shape | each FINAL receipt's `cache_outcome` agrees with its quantities and basis, with the profile's declared `cache.support` / `usage_reporting`, and its `mapping_version` with the profile's |
| L4 revoked connection | the capability read with the revoked handle is typed; the attempt ends FAILED or CANCELLED; nothing is submitted; a `turn.failed AUTH_REVOKED` asks `RECONNECT_CONNECTION` with no fallback, invalidates every instance's cache and the retry is refused (`AI_NATIVE_TURN_NOT_RETRYABLE`); or the read is a typed absence and no `startTurn` is made |

In the bridge lane the four rows are always listed: NOT_RUN with the reason when not switched on, when no module loads, or (L4) without a revoked handle. In the test adapter lane they run only when switched on, against the test adapter (`PASS · test adapter`, a self-test of the checks).

Exit codes (`SMOKE_EXIT`, C-L7):

| Code | Meaning |
|---|---|
| 0 | at least one row PASSed and none FAILed |
| 1 | a row FAILed |
| 2 | the runner itself threw |
| 3 | nothing ran (PASS 0 · FAIL 0, e.g. every row NOT_RUN because no module loads); `--allow-not-run` turns this case into 0 |

Expected outcomes:
- Test adapter lane: `totals: PASS 18 · FAIL 0 · NOT_RUN 0` (16 `PASS · test adapter`, S02 and S13 `PASS · fixture`), exit 0. With `AI_NATIVE_SMOKE_LIVE_CHECKS=all`: 22 rows PASS.
- Bridge lane with no module: `bridge module not loadable …; scenarios NOT_RUN (BR-10)`, `PASS 0 · FAIL 0 · NOT_RUN 22` (18 scenarios + 4 live checks), exit 3 (0 with `--allow-not-run`).
- Bridge lane with your module: S01 and S10 run with unscripted checks, the live checks you switched on run (`PASS · live bridge (unscripted checks only)` or FAIL); the other 16 scenarios are NOT_RUN with the reason "scripted model events need the test adapter (A: §5.3); live qualification is Bobby's (BR-10, BR-102)".

Benchmark provider lane (`test/ai-native-benchmark.harness.ts` `providerLaneLive`): behind `AI_NATIVE_BENCH_BRIDGE=provider` and `AI_NATIVE_BENCH_BUDGET_APPROVED=1`, a module named by `AI_NATIVE_SMOKE_BRIDGE_MODULE` is loaded the same way and the live checks run (default all; `evidence: LIVE_UNSCRIPTED_CHECKS_ONLY`). No module → the S8 NOT_RUN `ADAPTER_NOT_REGISTERED`; an unloadable module → NOT_RUN `BRIDGE_MODULE_NOT_LOADABLE` with the loader's line.

## 8. What stays NOT_RUN (owner P unless stated)

| Id | What | Why it is not provable from T |
|---|---|---|
| BR-10 | A real adapter module under `AN/bridge/provider/**` | Provider-native; T never writes there. |
| BR-82 | Real provider qualification, cost and latency | Needs a vendor, a key and the network. |
| BR-88 | Native usage / cache-token mapping against a live account | Fixtures only (`native_usage_*_shaped.json`). |
| BR-96 | Credential custody / connection lifecycle | Provider-native. |
| BR-98, BR-99 | Provider-side quota / rate signals, subscription billing modes | Provider-native. |
| BR-102 | Live conformance on the bridge lane for the scripted rows | Scripted events need the test adapter; the live rows are listed in §7. |
| BR-100 (platform half) | A platform logout / identity-change signal | No new auth signal was invented. T invalidates on the server-detected actor mismatch and on `AUTH_REVOKED` (Q to Bobby). |
| DB lane | `test/ai-native-s11-c2.db.spec.ts` (5 tests) | Skips without `TEST_DATABASE_URL`; the lead runs it on the server test DB. |
