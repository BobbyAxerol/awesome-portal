/**
 * S11-F1 · the baseline comparability read of 05 `Compare with baseline`
 * (spec 05 §5 "comparability read"; guide §12.4; A: §3.1 05 "native replay /
 * compare navigation").
 *
 * Built only from AI Native data and published facts: the plan's compiled
 * comparison (the compiler compared the published requested specs field by
 * field, DX-144 / DX-169) and the newest persisted evidence read of each run
 * (lane, revision, readiness as the Hub published them). Five facts are
 * reported per pair: LANE, REVISION (engine release + release config digest),
 * WINDOW, DATA and COST_MODEL. Any uncontrolled difference is NOT_COMPARABLE
 * with the differing facts; anything unread or unpublished is
 * INSUFFICIENT_BINDING with what is missing. The zod schemas mirror the
 * openapi components of `ai-native-session.openapi.json` one to one.
 *
 * What these shapes never carry: a metric value, a delta, a ranking or a
 * verdict (`values` is always NOT_COMPUTED: no financial number is computed or
 * compared here), a source byte or model text.
 */

import { z } from "zod";

import { AiNativeComparabilityStatusSchema, AiNativeNodeKeySchema } from "../experiments/experiments.contract";
import { AiNativeQuantbtRunIdSchema, AiNativeReadLaneSchema, AiNativeSessionIdSchema } from "../session.contract";
import { AiNativeReadoutGetV1RequestSchema, AiNativeReadoutScopeSchema, AiNativeReviewEvidenceReadSchema } from "./memory.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const AxisListSchema = z.array(z.string().min(1).max(120)).max(64);

/** Pairs a read lists (the readout's comparison bound). */
export const AI_NATIVE_BASELINE_PAIRS_LIMIT = 6;

export const AiNativeBaselineFactKindSchema = z.enum(["LANE", "REVISION", "WINDOW", "DATA", "COST_MODEL"]);
/** SAME / DIFFERENT / INTENDED (the declared variable) / UNKNOWN (not compared or not read). */
export const AiNativeBaselineFactStateSchema = z.enum(["SAME", "DIFFERENT", "INTENDED", "UNKNOWN"]);

export const AiNativeBaselineFactSchema = z.object({
  fact: AiNativeBaselineFactKindSchema,
  state: AiNativeBaselineFactStateSchema,
  /** PLAN_COMPARABILITY = the compiler's field-by-field comparison of the published requested specs; EVIDENCE_READ = the persisted reads. */
  source: z.enum(["PLAN_COMPARABILITY", "EVIDENCE_READ"]),
  /** The requested-spec axes (or `evidence.lane`) this fact covers, as the comparison named them. */
  axes: z.array(z.string().min(1).max(120)).max(16),
  /** Only an EVIDENCE_READ fact carries the two values it compared (a lane); spec values stay in the compiler's digests. */
  candidate: z.string().min(1).max(64).nullable(),
  baseline: z.string().min(1).max(64).nullable(),
}).strict();

/** The newest persisted evidence read of a run (an EVIDENCE card or a Hub READ_RECEIPT); lane null when the read did not name one. */
export const AiNativeBaselineEvidenceSchema = AiNativeReviewEvidenceReadSchema.extend({
  lane: AiNativeReadLaneSchema.nullable(),
  read_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeBaselineSideSchema = z.object({
  /** The batch node key (`probe` for the probe); null for a probe's baseline run, which is no node of the plan. */
  node_key: AiNativeNodeKeySchema.nullable(),
  /** The run the node uses (linked or verified reuse), or the probe's declared baseline run; null while none is linked. */
  run_id: AiNativeQuantbtRunIdSchema.nullable(),
  evidence: AiNativeBaselineEvidenceSchema.nullable(),
}).strict();

export const AiNativeBaselinePairSchema = z.object({
  status: z.enum(["COMPARABLE", "NOT_COMPARABLE", "INSUFFICIENT_BINDING"]),
  /** The batch window of the pair; null for a probe. */
  window_key: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/).nullable(),
  candidate: AiNativeBaselineSideSchema,
  baseline: AiNativeBaselineSideSchema,
  /** The compiler's status verbatim (CONFOUNDED is reported NOT_COMPARABLE here); null when the plan holds no comparison yet. */
  plan_comparability_status: AiNativeComparabilityStatusSchema.nullable(),
  facts: z.array(AiNativeBaselineFactSchema).length(5),
  /** The facts whose difference makes the pair NOT_COMPARABLE (empty otherwise). */
  differing: z.array(AiNativeBaselineFactKindSchema).max(5),
  /** What keeps an INSUFFICIENT_BINDING pair from being judged (empty otherwise). */
  missing: z.array(z.string().min(1).max(120)).max(16),
  intended_differences: AxisListSchema,
  uncontrolled_differences: AxisListSchema,
  interpretation_limits: z.array(z.string().min(1).max(240)).max(8),
}).strict();

export const AiNativeBaselineComparabilitySchema = z.object({
  schema_version: z.literal("ai_native.baseline_comparability.v1"),
  session_id: AiNativeSessionIdSchema,
  scope: AiNativeReadoutScopeSchema,
  status: z.enum(["COMPARABLE", "NOT_COMPARABLE", "INSUFFICIENT_BINDING", "NO_BASELINE"]),
  /** Why there is no pair: no experiment in scope, or the head plan declares no baseline. */
  absence: z.enum(["NO_EXPERIMENT", "BASELINE_NOT_DECLARED"]).nullable(),
  pairs: z.array(AiNativeBaselinePairSchema).max(AI_NATIVE_BASELINE_PAIRS_LIMIT),
  values: z.literal("NOT_COMPUTED"),
  complete: z.boolean(),
  etag: z.string().min(1).max(160),
  as_of_utc_ms: UtcMsSchema,
}).strict().superRefine((value, context) => {
  if ((value.status === "NO_BASELINE") !== (value.absence !== null) || (value.status === "NO_BASELINE") !== (value.pairs.length === 0)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["absence"], message: "NO_BASELINE exactly when there is no pair, and it names its absence" });
  }
});

/** `GET sessions/{sessionId}/baseline-comparability` takes the readout's selection query. */
export const AiNativeBaselineComparabilityGetV1RequestSchema = AiNativeReadoutGetV1RequestSchema;
export const AiNativeBaselineComparabilityGetV1ResponseSchema = AiNativeBaselineComparabilitySchema;

export type AiNativeBaselineFact = z.infer<typeof AiNativeBaselineFactSchema>;
export type AiNativeBaselineSide = z.infer<typeof AiNativeBaselineSideSchema>;
export type AiNativeBaselinePair = z.infer<typeof AiNativeBaselinePairSchema>;
export type AiNativeBaselineComparability = z.infer<typeof AiNativeBaselineComparabilitySchema>;
