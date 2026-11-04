# AI Native Agent Bridge schemas (v1)

Status: **1.0.0-proposed** · PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22). Not accepted.

These eight JSON Schemas (draft 2020-12) describe the in-process boundary between
the AI Native workflow (consumer) and the provider / agent runtime bridge
(producer). They are copied unchanged from the consumer proposal
`PROVIDER_BRIDGE_CONTRACT_V1.md` (tmp/ai-native-impl/bridge). Edit them only
through a new contract version; see the changelog below.

| File | Schema version | Used for |
|---|---|---|
| `capabilities.v1.json` | `ai_native.agent_bridge.capabilities.v1` | `getCapabilities` result |
| `request.v1.json` | `ai_native.agent_bridge.request.v1` | `startTurn` envelope (and resume) |
| `context_delivery_plan.v1.json` | `ai_native.context_delivery_plan.v1` | optional request extension |
| `event.v1.json` | `ai_native.agent_bridge.event.v1` | normalized stream events |
| `error.v1.json` | `ai_native.agent_bridge.error.v1` | `turn.failed` payload / failed port call |
| `tool_result.v1.json` | `ai_native.agent_bridge.tool_result.v1` | `submitToolResults` item |
| `interaction_result.v1.json` | `ai_native.agent_bridge.interaction_result.v1` | `submitInteractionResult` body |
| `usage_receipt.v1.json` | `ai_native.agent_bridge.usage_receipt.v1` | `usage.updated` receipt |

## Ownership

| Part | Owner |
|---|---|
| Protocol: request, event, error, capabilities, usage receipt mapping, transport, auth | Bobby |
| Consumer files: context delivery plan block content and order, tool results, interaction results, the TypeScript mirror in `apps/control-api/src/ai-native/bridge/contract.ts` | thanhvuong |

The browser never sees these payloads. The public session API
(`openapi/ai-native-session.openapi.json`) projects them into typed
`ai_native.event.v1` rows without provider continuation, raw tool arguments,
raw tool output or secrets.

## Rules

- `additionalProperties: false` everywhere; a raw key, token, cookie or password field is rejected.
- Unknown limits and missing usage quantities are `null`, never `0`.
- Interactions over the bridge are `clarification` or `suggestion` with `effect: CONTEXT_ONLY`; they never grant approval or compute.
- `cancel_model_turn` never cancels a QuantBT run (`quantbt_effect: NONE_MODEL_TURN_ONLY`).
- `auto_fallback` is always `false`.
- An unknown schema version is a typed `CAPABILITY_UNSUPPORTED` failure, never a best-effort parse.

## Changelog

| Version | Date | Change |
|---|---|---|
| 1.0.0-proposed | 2026-10-19 | First consumer proposal from thanhvuong for Bobby review: 8 schemas copied into the contracts workspace unchanged. |
| 1.1.0-proposed (candidate) | 2026-10-25 | S11-K3: candidate written by thanhvuong (`PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md`), **not accepted**. Schemas unchanged (every 1.1.0 clause is expressible in the `*.v1.json` documents). Fixtures added: the four CI-12 error transcripts `transcript_{provider_unavailable,context_too_large,capability_unsupported,auth_revoked}.json` (the same documents as the scripted twins in `../provider/fixtures/`) and the BR-118 candidate `transcript_pull_refused.json`. The fixture validator gains their case rows and rule 7 (an `AWAITING_TOOL_RESULTS` names only tool calls of its attempt). |
