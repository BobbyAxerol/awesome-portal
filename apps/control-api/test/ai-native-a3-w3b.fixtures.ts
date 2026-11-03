/**
 * A3-W3B · shared fixtures of the W3B specs (memory and DB lanes).
 *
 * `CONSENT_POLICY` is a TEST_ADAPTER-only egress policy (the value of
 * `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY`): CONVERSATION needs
 * the person's consent, every other class keeps the built-in TEST_ADAPTER
 * verdict (ATTACHMENTS stays DENIED). The cell's egress flag slot uses the
 * same JSON (see S12_A3_W3B_ASBUILT §3).
 */

export const CONSENT_POLICY = JSON.stringify({ schema_version: "ai_native.egress_policy.v1", rules: [{ match: { runtime_label: "TEST_ADAPTER" },
  classes: { PLATFORM_INSTRUCTIONS: "ALLOWED", CONVERSATION: "CONSENT_REQUIRED", WORKSPACE_REFERENCE: "ALLOWED", AGGREGATE_METRICS: "ALLOWED", SOURCE: "ALLOWED",
    BAR_WINDOWS: "ALLOWED", PRIVATE_NOTES: "ALLOWED", ATTACHMENTS: "DENIED" } }] });
