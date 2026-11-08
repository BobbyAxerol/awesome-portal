/** ANPI-REVIEW-ARGS-01: schema guidance only; never model-argument repair. */
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { AnthropicReadSession, nativeToolName } from "../src/ai-native/bridge/provider/anthropic-tools";
import type { ProviderConnection } from "../src/ai-native/bridge/provider/connections";
import { sha256Digest } from "../src/ai-native/context/canonical";
import { preCheck, supportCheck, type FindingFacts, type FindingSubmission } from "../src/ai-native/memory/findings";
import { MemoryLineRefSchema, ReviewsSubmitArgumentsSchema } from "../src/ai-native/memory/memory.tools.args";
import { UnsupportedZodNodeError, zodToJsonSchema } from "../src/ai-native/provider/materialize/json-schema";
import { catalogTool, catalogToolSchemas, copyTool } from "../src/ai-native/provider/materialize/tool-schemas";
import type { AiNativeContextMaterialization } from "../src/ai-native/provider/materializer.contract";

// Strip annotations, never a schema PROPERTY whose actual name is description.
function withoutDescriptions(node: unknown, propertyMap = false): unknown {
  if (Array.isArray(node)) return node.map(item => withoutDescriptions(item));
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(Object.entries(node).filter(([key]) => propertyMap || key !== "description")
    .map(([key, value]) => [key, withoutDescriptions(value,
      !propertyMap && ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"].includes(key))]));
}

const RUN = "rrun_review_guidance", OBS = `obs_${"a".repeat(20)}`;
const scope = () => ({ lane: "HISTORICAL" as const, window: null, fold: null });
function submission() {
  return ReviewsSubmitArgumentsSchema.parse({ alpha_id: "alpha_review_guidance",
    observations: [{ assertion: "Evidence availability does not prove generalization.", value: null, method: null,
      scope: scope(), run_id: RUN,
      refs: [{ operation_id: "researchEvidenceHubGetV1", ref: { run_id: RUN }, receipt_read_at_utc_ms: null }] }],
    assessment: { hypothesis: "The effect generalizes.", rivals: [], observation_refs: [{ new_index: 0 }],
      evidence_status: "INCONCLUSIVE", reasoning_summary: "Not established by this fixture.", scope: scope() },
    keep: [], limits: [], next_test: null, decision: null });
}
function facts(): FindingFacts {
  return { alphaId: "alpha_review_guidance", receiptRunIds: new Set([RUN]), records: new Map(), fixedWindow: true };
}
function finding(args = submission()): FindingSubmission {
  return { observations: args.observations, assessment: args.assessment, decision: args.decision,
    lineRefs: args.keep.flatMap((line, i) => line.refs.map(ref => ({ path: `keep[${i}]`, ref }))) };
}

describe("ANPI-REVIEW-ARGS-01 · metadata conversion", () => {
  it("retains descriptions at root, nested properties, arrays and both union arms", () => {
    const schema = z.object({ description: z.string().describe("Actual property"),
      items: z.array(z.union([z.string().describe("Text arm"), z.number().describe("Number arm")])).describe("Array guidance") })
      .strict().describe("Root guidance");
    const out = zodToJsonSchema(schema);
    expect(out.schema).toMatchObject({ description: "Root guidance", additionalProperties: false,
      properties: { description: { type: "string", description: "Actual property" },
        items: { description: "Array guidance", items: { anyOf: [
          { type: "string", description: "Text arm" }, { type: "number", description: "Number arm" }] } } } });
    expect(withoutDescriptions(out.schema)).toEqual(zodToJsonSchema(z.object({
      description: z.string(), items: z.array(z.union([z.string(), z.number()])) }).strict()).schema);
    expect(out.notes).toEqual({ refinements: [], transforms_ignored: [] });
  });

  it("keeps undescribed schemas byte-identical and never mutates schema metadata", () => {
    const schema = z.object({ id: z.string().min(1) }).strict();
    const first = zodToJsonSchema(schema);
    expect(first.schema).toEqual({ $schema: "https://json-schema.org/draft/2020-12/schema", type: "object",
      properties: { id: { type: "string", minLength: 1 } }, required: ["id"], additionalProperties: false });
    const described = schema.describe("Only trusted runtime guidance");
    expect(schema.description).toBeUndefined();
    expect(withoutDescriptions(zodToJsonSchema(described).schema)).toEqual(first.schema);
    expect(zodToJsonSchema(schema)).toEqual(first);
  });

  it.each(["optional", "nullable", "default", "readonly", "brand", "refine"] as const)(
    "preserves %s wrapper metadata without changing structure/refinement notes", kind => {
      const inner = z.string().min(1).describe("Inner guidance");
      const wrapped = kind === "optional" ? inner.optional() : kind === "nullable" ? inner.nullable()
        : kind === "default" ? inner.default("fixture") : kind === "readonly" ? inner.readonly()
          : kind === "brand" ? inner.brand<"Fixture">() : inner.refine(value => value !== "refused");
      const before = zodToJsonSchema(wrapped), after = zodToJsonSchema(wrapped.describe("Outer guidance"));
      expect(after.schema.description).toBe("Outer guidance");
      expect(withoutDescriptions(after.schema)).toEqual(withoutDescriptions(before.schema));
      expect(after.notes).toEqual(before.notes);
      if (kind === "optional") expect(wrapped.safeParse(undefined).success).toBe(true);
      if (kind === "nullable") expect(wrapped.safeParse(null).success).toBe(true);
      if (kind === "refine") expect(wrapped.safeParse("refused").success).toBe(false);
    });

  it("still fails closed for unsupported transforms even when described", () => {
    expect(() => zodToJsonSchema(z.string().transform(value => value.length).describe("Not a permit")))
      .toThrow(UnsupportedZodNodeError);
  });

  it("preserves C3 structural schemas, notes, order, descriptions and egress of all37 catalog tools", () => {
    // Derived from accepted C3 f3c585ab using its actually compiled catalog.
    const rows = catalogToolSchemas();
    expect(rows).toHaveLength(37);
    const structural = rows.map(row => ({ ...row, tool: { ...row.tool,
      arguments_json_schema: withoutDescriptions(row.tool.arguments_json_schema) } }));
    expect(sha256Digest(structural)).toBe("sha256:898f332b69e4d850ebb45b1f98bc479c254a17776468e6613958066ff641ca8b");
    expect(sha256Digest(withoutDescriptions(catalogTool("reviews.submit")!.tool.arguments_json_schema)))
      .toBe("sha256:caaff879f1fadb5a4c84a1c981e46726d3a43c581bcd6441c64f99a8ae5d82fd");
  });
});

describe("ANPI-REVIEW-ARGS-01 · strict arguments and source authority", () => {
  it("separates same-submission indices, persisted ids and line-reference strings", () => {
    const args = submission();
    expect(preCheck(finding(args), facts()).refusal).toBeNull();
    args.assessment!.observation_refs = [{ observation_id: OBS }];
    expect(ReviewsSubmitArgumentsSchema.safeParse(args).success).toBe(true);
    expect(preCheck(finding(args), facts()).refusal?.code).toBe("FINDING_REF_NOT_RESOLVABLE");
    const known = facts(); known.records = new Map([[OBS, { kind: "OBSERVATION", present: null }]]);
    expect(preCheck(finding(args), known).refusal).toBeNull();
    expect(MemoryLineRefSchema.safeParse("new:0").success).toBe(true);
    expect(ReviewsSubmitArgumentsSchema.safeParse({ ...args, assessment: { ...args.assessment,
      observation_refs: [{ observation_id: "new:0" }] } }).success).toBe(false);
  });

  it.each([-1, 0.5, 8, "0", null])("rejects invalid new_index %j without coercion", new_index => {
    const args = submission();
    expect(ReviewsSubmitArgumentsSchema.safeParse({ ...args, assessment: { ...args.assessment,
      observation_refs: [{ new_index }] } }).success).toBe(false);
  });

  it("rejects mixed union keys and valid-shaped but nonexistent same-submission indices", () => {
    const args = submission();
    expect(ReviewsSubmitArgumentsSchema.safeParse({ ...args, assessment: { ...args.assessment,
      observation_refs: [{ new_index: 0, observation_id: OBS }] } }).success).toBe(false);
    args.assessment!.observation_refs = [{ new_index: 7 }];
    expect(ReviewsSubmitArgumentsSchema.safeParse(args).success).toBe(true);
    expect(preCheck(finding(args), facts()).refusal?.code).toBe("FINDING_REF_NOT_RESOLVABLE");
  });

  it.each(["alpha_id", "observations", "assessment", "keep", "limits", "next_test", "decision"])(
    "still requires top-level %s, including nullable fields and arrays", key => {
      const args: Record<string, unknown> = submission(); delete args[key];
      expect(ReviewsSubmitArgumentsSchema.safeParse(args).success).toBe(false);
    });

  it("does not repair either captured native failure shape or mutate rejected arguments", () => {
    const args = submission();
    const missing = { alpha_id: args.alpha_id, observations: [{ ...args.observations[0],
      scope: { ...scope(), run_id: RUN }, motivated_by_observation_id: null }] };
    const wrongRefs = { ...args, assessment: { ...args.assessment,
      observation_refs: [{ observation_id: "new:0" }, { observation_id: "new:1" }, { observation_id: "new:2" }] } };
    for (const invalid of [missing, wrongRefs]) {
      const before = structuredClone(invalid);
      expect(ReviewsSubmitArgumentsSchema.safeParse(invalid).success).toBe(false);
      expect(invalid).toEqual(before);
    }
    expect(ReviewsSubmitArgumentsSchema.safeParse({ ...args, observations: [{ ...args.observations[0],
      motivated_by_observation_id: null }] }).success).toBe(false);
    expect(args.observations[0]).not.toHaveProperty("motivated_by_observation_id");
  });

  it("keeps fixed-window, duplicate reuse and evidence-support checks authoritative", () => {
    const folded = submission(); folded.observations[0].scope.fold = 1;
    expect(preCheck(finding(folded), facts()).refusal?.code).toBe("FINDING_SCOPE_INVALID");
    const repeated = submission(); repeated.assessment!.observation_refs = [{ new_index: 0 }, { new_index: 0 }];
    repeated.observations[0].value = { state: "PRESENT", metric_id: "NET_RETURN_FRACTION", value_decimal: "0.01",
      unit: "FRACTION", evidence_ref: `${RUN}@p13r1_${"a".repeat(64)}#HISTORICAL/metrics/NET_RETURN_FRACTION` };
    expect(preCheck(finding(repeated), facts()).refusal?.code).toBe("FINDING_SCOPE_INVALID");
    const supported = submission(); supported.assessment!.evidence_status = "SUPPORTED_IN_SCOPE";
    expect(supportCheck(finding(supported), facts(), new Map())?.code).toBe("ASSESSMENT_EVIDENCE_INSUFFICIENT");
    const foreign = submission(); foreign.observations[0].refs[0].ref.alpha_id = "another_alpha";
    expect(preCheck(finding(foreign), facts()).refusal?.code).toBe("FINDING_REF_NOT_RESOLVABLE");
  });
});

describe("ANPI-REVIEW-ARGS-01 · actual native request, no network", () => {
  it("delivers guidance in the native input schema without upgrading tool permissions or trusting tool text", () => {
    const tool = copyTool(catalogTool("reviews.submit")!.tool);
    const body: Omit<AiNativeContextMaterialization, "digest"> = {
      schema_version: "ai_native.context_materialization.v1", request_key: "trn_fixture:att_fixture",
      prompt_layout_version: "fixture", blocks: [{ ref: "policy", kind: "TRUSTED_POLICY", stability: "VERSIONED",
        digest: sha256Digest("Fixture policy"), data_class: "PLATFORM_INSTRUCTIONS", content: "Fixture policy",
        token_estimate: 3, estimate: true }], messages: [{ seq: 1, role: "USER", turn_id: "trn_fixture",
        tool_call_id: null, data_class: "CONVERSATION", content_trust: "USER_TEXT", content: "Review the pinned fixture." }],
      tools: [tool], truncated: false,
    };
    const materialized = { ...body, digest: sha256Digest(body) };
    const handle = { turnId: "trn_fixture", attemptId: "att_fixture", requestKey: body.request_key };
    const connection: ProviderConnection = { connection_ref: "fixture", workspace_id: "ws_fixture", actor_user_id: "usr_fixture",
      provider: "anthropic", model: "offline-test-model", model_profile_ref: "fixture", policy_revision: "fixture",
      connection_owner: "USER", credential_owner_ref: "no-credential", billing_owner_ref: "no-billing",
      state: "CONNECTED", auth_mode: "SERVER_HELD_API_KEY", reviews_enabled: true,
      dispatch_grant: { revision: "fixture", budget_ref: "fixture", egress_policy_ref: "fixture", max_spend_usd: "1",
        max_requests: 1, max_output_tokens: 512, max_input_bytes: 262144, expires_at: "2026-01-01T00:00:00Z" } };
    const session = new AnthropicReadSession(handle, materialized, { reads: true, interactions: false, reviews: true });
    const request = session.request(connection, materialized);
    expect(request.tools).toHaveLength(1);
    expect(request.tools[0]).toEqual({ name: nativeToolName("reviews.submit"),
      description: `reviews.submit: ${tool.description}`, input_schema: tool.arguments_json_schema });
    expect(request.tools[0].input_schema.description).toContain("{new_index:0}");
    expect(request.tools[0].input_schema.description).toContain("all seven keys");
    expect(request.system).toBe("Fixture policy");
    const disabled = new AnthropicReadSession(handle, materialized, { reads: true, interactions: false, reviews: false });
    expect(disabled.request(connection, materialized)).not.toHaveProperty("tools");
    expect(tool.effect_class).toBe("PROPOSE_CHANGE");
    expect(tool.data_class).toBe("WORKSPACE_REFERENCE");
    expect(catalogTool("profiles.read")!.tool.data_class).toBe("PRIVATE_NOTES");
    expect(materialized).toEqual({ ...body, digest: sha256Digest(body) });
  });
});
