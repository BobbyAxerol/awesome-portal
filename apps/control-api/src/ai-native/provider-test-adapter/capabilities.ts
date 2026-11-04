/**
 * S12 P3 · the capability document of the configured test adapter (A2 §12.1).
 *
 * A byte-for-byte mirror of the canonical bridge fixture
 * `packages/contracts/ai-native/bridge/fixtures/capabilities.json` (profile
 * `profile_test_adapter_a`, runtime label TEST_ADAPTER, billing NONE_TEST,
 * connection `approved_connection_ref`). It is embedded because the
 * control-api image does not carry `packages/contracts` (FEATURE_ACTIVATION_MATRIX
 * D3); `ai-native-s12-p3-adapter.spec.ts` keeps the two equal, so the fixture
 * stays the one source of truth.
 *
 * The two other profiles are the fixture's NOT_ENABLED examples: they are
 * listed, never admitted, and never reached.
 */

import type { Capabilities } from "../bridge/contract";

const DOCUMENT = {
  "schema_version": "ai_native.agent_bridge.capabilities.v1",
  "bridge_version": "bridge_test_0.1.0",
  "contract": {
    "contract_version": "1.0.0-proposed",
    "supported_schema_versions": [
      "ai_native.agent_bridge.request.v1",
      "ai_native.agent_bridge.event.v1",
      "ai_native.agent_bridge.error.v1",
      "ai_native.agent_bridge.capabilities.v1",
      "ai_native.context_delivery_plan.v1",
      "ai_native.agent_bridge.usage_receipt.v1",
      "ai_native.agent_bridge.tool_result.v1",
      "ai_native.agent_bridge.interaction_result.v1"
    ],
    "accepts_context_delivery_plan": true,
    "exchange_loop_mode": "STEPWISE_CONTINUATION",
    "deprecated_schema_versions": []
  },
  "policy_revision": "policy_revision_ref",
  "capability_revision": "cap_rev_0001",
  "connections": [
    {
      "connection_ref": "approved_connection_ref",
      "state": "CONNECTED",
      "auth_mode": "TEST_ADAPTER",
      "billing_mode": "NONE_TEST",
      "connection_owner": "PLATFORM"
    },
    {
      "connection_ref": "connection_paid_api_example",
      "state": "NOT_ENABLED",
      "auth_mode": "SERVER_HELD_API_KEY",
      "billing_mode": "METERED_API",
      "connection_owner": "WORKSPACE"
    },
    {
      "connection_ref": "connection_subscription_example",
      "state": "NOT_ENABLED",
      "auth_mode": "OFFICIAL_ACCOUNT_CONNECTION",
      "billing_mode": "SUBSCRIPTION_QUOTA",
      "connection_owner": "USER"
    }
  ],
  "model_profiles": [
    {
      "model_profile_ref": "profile_test_adapter_a",
      "provider": "test_adapter",
      "model": "deterministic_fixture_model",
      "transport": "in_process",
      "auth_mode": "TEST_ADAPTER",
      "billing_mode": "NONE_TEST",
      "connection_owner": "PLATFORM",
      "capability_revision": "cap_rev_0001",
      "runtime_label": "TEST_ADAPTER",
      "features": {
        "streaming": true,
        "tool_calling": true,
        "parallel_tool_calls": false,
        "images": false,
        "files": false,
        "resume": "REPLAY_FROM_SEQUENCE",
        "cancel": "BEST_EFFORT",
        "max_suspend_seconds": null
      },
      "limits": {
        "max_context_tokens": null,
        "max_output_tokens": null,
        "max_tool_calls_per_step": 1
      },
      "cache": {
        "support": "SUPPORTED",
        "resolved_for": {
          "model": "deterministic_fixture_model",
          "transport": "in_process",
          "auth_mode": "TEST_ADAPTER",
          "billing_mode": "NONE_TEST",
          "bridge_version": "bridge_test_0.1.0"
        },
        "options_resolved_by": "PROVIDER_ADAPTER",
        "write_category": "SEPARATE",
        "usage_reporting": "REPORTED",
        "isolation_scope": "PER_USER_CONNECTION"
      },
      "usage": {
        "usage_schema_ref": "test_adapter.usage.v1",
        "mapping_version": "usage_mapping_test_v1",
        "cost_reported": false
      }
    },
    {
      "model_profile_ref": "profile_paid_api_example",
      "provider": "provider_example_a",
      "model": "model_example_a",
      "transport": "https_api",
      "auth_mode": "SERVER_HELD_API_KEY",
      "billing_mode": "METERED_API",
      "connection_owner": "WORKSPACE",
      "capability_revision": "cap_rev_0001",
      "runtime_label": "NOT_ENABLED",
      "features": {
        "streaming": true,
        "tool_calling": true,
        "parallel_tool_calls": false,
        "images": false,
        "files": false,
        "resume": "STATUS_ONLY",
        "cancel": "SUPPORTED",
        "max_suspend_seconds": null
      },
      "limits": {
        "max_context_tokens": null,
        "max_output_tokens": null,
        "max_tool_calls_per_step": null
      },
      "cache": {
        "support": "UNKNOWN",
        "resolved_for": {
          "model": "model_example_a",
          "transport": "https_api",
          "auth_mode": "SERVER_HELD_API_KEY",
          "billing_mode": "METERED_API",
          "bridge_version": "bridge_test_0.1.0"
        },
        "options_resolved_by": "PROVIDER_ADAPTER",
        "write_category": "UNKNOWN",
        "usage_reporting": "PARTIAL",
        "isolation_scope": "UNKNOWN"
      },
      "usage": {
        "usage_schema_ref": "provider_example_a.usage.unknown",
        "mapping_version": "usage_mapping_pending",
        "cost_reported": false
      }
    },
    {
      "model_profile_ref": "profile_subscription_example",
      "provider": "provider_example_b",
      "model": "model_example_b",
      "transport": "official_account_sdk",
      "auth_mode": "OFFICIAL_ACCOUNT_CONNECTION",
      "billing_mode": "SUBSCRIPTION_QUOTA",
      "connection_owner": "USER",
      "capability_revision": "cap_rev_0001",
      "runtime_label": "NOT_ENABLED",
      "features": {
        "streaming": true,
        "tool_calling": true,
        "parallel_tool_calls": false,
        "images": false,
        "files": false,
        "resume": "UNSUPPORTED",
        "cancel": "BEST_EFFORT",
        "max_suspend_seconds": null
      },
      "limits": {
        "max_context_tokens": null,
        "max_output_tokens": null,
        "max_tool_calls_per_step": null
      },
      "cache": {
        "support": "UNKNOWN",
        "resolved_for": {
          "model": "model_example_b",
          "transport": "official_account_sdk",
          "auth_mode": "OFFICIAL_ACCOUNT_CONNECTION",
          "billing_mode": "SUBSCRIPTION_QUOTA",
          "bridge_version": "bridge_test_0.1.0"
        },
        "options_resolved_by": "PROVIDER_ADAPTER",
        "write_category": "UNKNOWN",
        "usage_reporting": "NOT_REPORTED",
        "isolation_scope": "UNKNOWN"
      },
      "usage": {
        "usage_schema_ref": "provider_example_b.usage.unknown",
        "mapping_version": "usage_mapping_pending",
        "cost_reported": false
      }
    }
  ],
  "built_in_tools_policy": {
    "sdk_shell": "DISABLED",
    "sdk_file_write": "DISABLED",
    "sdk_network": "DISABLED",
    "auto_approved_tools": [],
    "business_tools_via_gateway_only": true
  },
  "generated_at": "2026-10-19T09:00:00Z"
};

/** A fresh deep copy of the TEST_ADAPTER capability document (callers may mutate it). */
export function scriptedAdapterCapabilities(): Capabilities {
  return structuredClone(DOCUMENT) as unknown as Capabilities;
}

/** The one profile the test adapter answers with. */
export const TEST_ADAPTER_PROFILE_REF = "profile_test_adapter_a";
/** A3-W3B (QF-SH-32): the second scripted profile `AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE` adds (configuration only, default off). */
export const TEST_ADAPTER_SECOND_PROFILE_REF = "profile_test_adapter_b";

/**
 * A3-W3B (QF-SH-32): the document with a second TEST_ADAPTER profile appended: its own entry (ref, model, cache resolution), the same
 * in-process connection, auth and billing, so the policy admits it like profile A. Profile A and every other entry stay byte for byte.
 */
export function withSecondProfile(doc: Capabilities, ref: string = TEST_ADAPTER_SECOND_PROFILE_REF): Capabilities {
  const first = doc.model_profiles.find((profile) => profile.model_profile_ref === TEST_ADAPTER_PROFILE_REF);
  if (!first || doc.model_profiles.some((profile) => profile.model_profile_ref === ref)) return doc;
  const second = structuredClone(first);
  second.model_profile_ref = ref;
  second.model = "deterministic_fixture_model_b";
  second.cache.resolved_for.model = second.model;
  return { ...doc, model_profiles: [...doc.model_profiles, second] };
}
/** The connection the test adapter reports CONNECTED (never a secret, never a vendor connection). */
export const TEST_ADAPTER_CONNECTION_REF = "approved_connection_ref";
export const TEST_ADAPTER_CAPABILITY_REVISION = "cap_rev_0001";
export const TEST_ADAPTER_BRIDGE_VERSION = "bridge_test_0.1.0";
