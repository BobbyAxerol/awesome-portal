/**
 * S5-B1 · AI Native ANX-05 "Quick QuantBT probe" contract (S5_COMMON frozen
 * contract, DX-139…DX-158; status PROPOSED · BASELINE_RECEIVED 7818d563).
 *
 * One experiment holds immutable plan revisions; a plan revision holds at
 * most one node (`NEW_QUANTBT_RUN`, S5 bound `max 1`, ANX-06 widens the
 * bound, not the shape); an approved node gets exactly one dispatch command
 * whose canonical run comes only from an upstream run-create receipt. The
 * zod schemas mirror `packages/contracts/openapi/ai-native-session.openapi.json`
 * component for component (`test/ai-native-session.contract.spec.ts`,
 * `test/ai-native-experiments.spec.ts`). S5-B2 (dispatch, reconcile, command
 * read) builds on the command, attempt, outcome, reconcile and command-read
 * shapes here; it never forks them.
 *
 * S6-B1 (ANX-06, S6_COMMON DX-166…DX-190) widens it additively: a plan
 * revision holds a probe spec or a `FIXED_WINDOW_BATCH` spec (≤ 3 configs ×
 * ≤ 3 window sets = ≤ 9 nodes); a node has a disposition (EXECUTE, REUSE,
 * CARRIED, SKIPPED) and a dispatch order; REUSE nodes carry a reuse
 * verification receipt; per-window comparisons; the approval receipt names
 * the batch it started; the experiment detail carries node views, counts,
 * the session run budget, the dispatch control, the derived task state,
 * attention, pacing receipts, revocations and cancel receipts; plus the
 * components and requests of routes 10–15 (S6-B2 builds 12–15 on them).
 *
 * What this contract never does: let the browser or the model choose an id,
 * an approver, an approval state, an expiry beyond the server bound, a run id
 * or a command state; carry a fabricated upstream id (`rpft_…` and `rrun_…`
 * arrive verbatim from the run authority); put a metric or an href in a card;
 * re-map a native run status; report `0` for an absent count; or call a
 * 202 "a run" (`202 · dispatch intent · not a run`).
 */

import { z } from "zod";

import { ResearchRequestedSpecSchema } from "../../research/preflight.contract";
import { AiNativePreviewPinValueSchema } from "../authoring/authoring.contract";
import { AiNativeSourceRefSchema } from "../drafts/drafts.contract";
import {
  AiNativeActionIdSchema,
  AiNativeApprovalAxisSchema,
  AiNativeApprovalEffectiveSchema,
  AiNativeApprovalRevocationIdSchema,
  AiNativeApprovalIdSchema,
  AiNativeCommandIdSchema,
  AiNativeCommandStateSchema,
  AiNativeDigestSchema,
  AiNativeDispatchAttemptIdSchema,
  AiNativeExperimentControlIdSchema,
  AiNativeExperimentIdSchema,
  AiNativeExperimentRuntimeSchema,
  AiNativeFullVerificationIdSchema, // A3 W2D
  AiNativeFullVerificationProtocolSchema, // A3 W2D
  AiNativeIdempotencyKeySchema,
  AiNativeNodeStateSchema,
  AiNativePacingReceiptIdSchema,
  AiNativePlanCompilationStatusSchema,
  AiNativePlanDerivedSchema,
  AiNativePlanNodeIdSchema,
  AiNativePlanRevisionIdSchema,
  AiNativeQuantbtRunIdSchema,
  AiNativeReadLaneSchema, // A3 W2D
  AiNativeReasonCodeSchema,
  AiNativeReconcileIdSchema,
  AiNativeReuseVerificationIdSchema,
  AiNativeRunCancelIdSchema,
  AiNativeSessionIdSchema,
  AiNativeTaskIdSchema,
  AiNativeTurnIdSchema,
  AiNativeWorkspaceIdSchema,
} from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const INT32 = 2_147_483_647;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);

/** Bounds of the experiments API (DX-139, DX-142, DX-151). */
export const AI_NATIVE_EXPERIMENT_LIMITS = Object.freeze({
  questionMax: 2_000,
  hypothesisMax: 2_000,
  /** `research_child.py:1110` (S4 DX-121): an imported entrypoint takes at most 12 pins. */
  pinsMax: 12,
  /** What a request may name before the service refuses 422 `PROBE_PINS_INVALID` (the grammar is checked here). */
  pinsInputMax: 64,
  /** S5: one node per plan revision; S6-B1 (DX-166, Q-08) widens the bound to 3 configs × 3 window sets (runtime bound `AI_NATIVE_BATCH_MAX_NODES`). */
  nodesMax: 9,
  /* S6-B1 (DX-166): batch shape bounds and the pacing receipts an experiment read returns. */
  configsMax: 3,
  windowSetsMax: 3,
  pacingReceiptsMax: 20,
  listPageMax: 50,
  revisionHeadersMax: 50,
  missingMax: 32,
  refusalsMax: 32,
  attemptsMax: 32,
  reconcilesMax: 32,
  upstreamBodyBytesMax: 65_536,
});

/** The upstream identifier grammar (`RS/preflight.contract.ts:4`). */
const ResearchIdentifierSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/).max(191);
const PinNameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/);
/** One path of a requested-spec or plan field, segment by segment (`["windows", "is", "start"]`); never a free sentence. */
const FieldPathSchema = z.array(z.string().min(1).max(64)).min(1).max(12);
/** The upstream requested-spec digest form: 64 lowercase hex without a prefix (`sha256ResearchJson`). */
export const AiNativeUpstreamDigestSchema = z.string().regex(/^[0-9a-f]{64}$/);
/** A preflight token exactly as upstream mints it (`RS/preflight.contract.ts:477`). */
export const AiNativePreflightTokenSchema = z.string().regex(/^rpft_[A-Za-z0-9_.-]{1,155}$/);
/** DX-140: `ainl.<cmd_id>`, inside the upstream `client_intent_id` grammar (`RS/run-create.contract.ts:15`). */
export const AiNativeClientIntentIdSchema = z.string().regex(/^ainl\.cmd_[a-z2-7]{20}$/);
/** The one fixed probe profile (`RS/imported-alpha.profile.ts:16`); built-in probes are out of scope (Q-13). */
export const AI_NATIVE_PROBE_PROFILE_ID = "p17.imported-signal-notional.v1" as const;
/** 04-A02: the label of every approval receipt; a 202 accepts an intent, never a run. */
export const AI_NATIVE_APPROVAL_RECEIPT_LABEL = "202 · dispatch intent · not a run" as const;

// ------------------------------------------------------------------ probe spec

/** A half-open window as the requested spec publishes it (`RS/preflight.contract.ts:9`). */
export const AiNativeProbeIntervalSchema = z.object({
  start: z.string().min(1).max(64),
  end_exclusive: z.string().min(1).max(64),
}).strict();

/** `research.requested-spec.v1` windows, verbatim shape (three_window_decay). No window is ever suggested (BR-65). */
export const AiNativeProbeWindowsSchema = z.object({
  is: AiNativeProbeIntervalSchema,
  oos: AiNativeProbeIntervalSchema,
  holdout: AiNativeProbeIntervalSchema,
}).strict();

export const AiNativeProbeDataSchema = z.object({
  dataset_id: ResearchIdentifierSchema,
  symbol: z.string().min(1).max(64),
  timeframe: ResearchIdentifierSchema,
}).strict();

/** Stored probe pins: at most 12 (an integer, a string, or a real number carried as `{ decimal }`, DX-S4-B2-5). */
export const AiNativeProbePinsSchema = z.record(PinNameSchema, AiNativePreviewPinValueSchema)
  .refine((value) => Object.keys(value).length <= AI_NATIVE_EXPERIMENT_LIMITS.pinsMax, "at most 12 pins");
/** Request pins: the grammar here, the count of 12 by the service (422 `PROBE_PINS_INVALID`). */
export const AiNativeProbePinsInputSchema = z.record(PinNameSchema, AiNativePreviewPinValueSchema)
  .refine((value) => Object.keys(value).length <= AI_NATIVE_EXPERIMENT_LIMITS.pinsInputMax, "at most 64 names");

const probeSpecShape = {
  source: AiNativeSourceRefSchema,
  data: AiNativeProbeDataSchema.nullable(),
  windows: AiNativeProbeWindowsSchema.nullable(),
  random_seed: z.number().int().min(0).max(INT32).nullable(),
  /** Optional comparator: one existing run, read through its requested spec (DX-144). */
  baseline_run_id: AiNativeQuantbtRunIdSchema.nullable(),
};

/**
 * DX-139, DX-143: the probe input of a plan revision. Nothing here is a
 * default: an absent data binding, window or seed stays `null` and the
 * compiler reports it missing (`G:885`).
 */
export const AiNativeProbeSpecSchema = z.object({ ...probeSpecShape, pins: AiNativeProbePinsSchema }).strict();
export const AiNativeProbeSpecInputSchema = z.object({ ...probeSpecShape, pins: AiNativeProbePinsInputSchema }).strict();

// ------------------------------------------------------------------ experiment

export const AiNativeExperimentOriginSchema = z.enum(["USER", "AGENT"]);

export const AiNativeExperimentSchema = z.object({
  schema_version: z.literal("ai_native.experiment.v1"),
  experiment_id: AiNativeExperimentIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  owner_actor_user_id: z.string().min(1).max(256),
  session_id: AiNativeSessionIdSchema.nullable(),
  question: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.questionMax),
  hypothesis: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.hypothesisMax).nullable(),
  origin: AiNativeExperimentOriginSchema,
  /** The highest-seq plan revision (derived, never stored); null before the first plan. */
  head_plan_revision_id: AiNativePlanRevisionIdSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
  etag: z.string().min(1).max(160),
}).strict();

// ------------------------------------------------------------------ plan revision

export const AiNativePlanAuthorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("USER") }).strict(),
  z.object({ kind: z.literal("AGENT"), task_id: AiNativeTaskIdSchema, turn_id: AiNativeTurnIdSchema }).strict(),
]);

/** A binding the plan still needs (DX-143 step 5: schema issue paths; step 2: `source.registration`). */
export const AiNativePlanMissingSchema = z.object({
  field_path: FieldPathSchema,
  reason_code: AiNativeReasonCodeSchema,
}).strict();

/** A refusal of the upstream setup facts, verbatim (`RS/run-setup.contract.ts` SetupRefusal), or `PROFILE_NOT_IN_SCOPE`. */
export const AiNativePlanRefusalSchema = z.object({
  reason_code: z.string().min(1).max(160),
  field_path: FieldPathSchema,
}).strict();

/** Guide `G:876-883` comparability statuses. */
export const AiNativeComparabilityStatusSchema = z.enum(["COMPARABLE_FOR_QUESTION", "CONFOUNDED", "NOT_COMPARABLE", "INSUFFICIENT_BINDING"]);
const AxisListSchema = z.array(z.string().min(1).max(120)).max(64);

/** DX-144: the field-by-field comparison of the probe against one baseline run's requested spec. */
export const AiNativeComparabilitySchema = z.object({
  status: AiNativeComparabilityStatusSchema,
  baseline_run_id: AiNativeQuantbtRunIdSchema,
  same_axes: AxisListSchema,
  intended_differences: AxisListSchema,
  uncontrolled_differences: AxisListSchema,
  missing_axes: AxisListSchema,
  interpretation_limits: z.array(z.string().min(1).max(240)).max(8),
}).strict();

/** DX-151 (a): the plan budget in the manifest; never added to the allowance or the model usage. */
export const AiNativePlanBudgetSchema = z.object({
  new_runs: z.number().int().nonnegative().max(64),
  reused_runs: z.number().int().nonnegative().max(64),
  max_trials: z.number().int().min(1).max(INT32),
  profile_id: z.literal(AI_NATIVE_PROBE_PROFILE_ID),
}).strict();


// ------------------------------------------------------------------ S6-B1 batch primitives (DX-166…DX-170, DX-181…DX-183)

/** DX-166: a config or window key of a batch spec. */
export const AiNativeBatchKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
/** DX-167: a batch node key `<config_key>.<window_key>`, stable across the revisions of one experiment. */
export const AiNativeBatchNodeKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,31}$/);
/** DX-167: any node key (the S5 probe node keeps `probe`). */
export const AiNativeNodeKeySchema = z.string().regex(/^(probe|[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,31})$/);
/** DX-167: EXECUTE (new run, needs the approval), REUSE (declared reuse, no run, no command), CARRIED (keeps a parent's command key, never dispatched again), SKIPPED. */
export const AiNativeNodeDispositionSchema = z.enum(["EXECUTE", "REUSE", "CARRIED", "SKIPPED"]);
export const AiNativePlanNodeOperationSchema = z.enum(["NEW_QUANTBT_RUN", "REUSE_RUN"]);

/** DX-170: one check of a declared reuse against its run; a near match is never reuse (UXB-T037). */
export const AiNativeReuseOutcomeSchema = z.enum(["VERIFIED", "NOT_EXACT", "NOT_COMPLETED", "NOT_READABLE", "NOT_VERIFIED_FIXTURE"]);
export const AiNativeReuseVerificationSchema = z.object({
  verification_id: AiNativeReuseVerificationIdSchema,
  run_id: AiNativeQuantbtRunIdSchema,
  outcome: AiNativeReuseOutcomeSchema,
  basis: z.literal("REQUESTED_SPEC_DIGEST"),
  /** The run authority's fields verbatim (null when not read); never re-mapped. */
  native: z.object({
    requested_spec_digest: z.string().min(1).max(160).nullable(),
    alpha_version_id: z.string().min(1).max(191).nullable(),
    status: z.string().min(1).max(40).nullable(),
    readiness: z.string().min(1).max(40).nullable(),
    /**
     * S12-P2B (BR-72): present when the check read the authority scope-only (Run Library status + Hub core): the Hub's
     * requested-spec digest, revision, engine version and data digests verbatim. The dataset snapshot of the reused run is
     * never re-resolved against a fresh preflight (no manifest is created for a reuse): `snapshot` says so.
     */
    authority: z.object({
      basis: z.literal("RUN_LIBRARY_STATUS_AND_HUB_CORE"),
      hub_requested_spec_digest: z.string().min(1).max(160).nullable(),
      hub_revision: z.string().min(1).max(200).nullable(),
      engine_version: z.string().min(1).max(40).nullable(),
      dataset_binding_digest: z.string().min(1).max(160).nullable(),
      manifest_digest: z.string().min(1).max(160).nullable(),
      snapshot: z.literal("NOT_RE_RESOLVED"),
    }).strict().optional(),
  }).strict(),
  checked_at_utc_ms: UtcMsSchema,
}).strict();

/** DX-166: one config of a batch: a registered source and its pins (the label is presentation, never in a digest). */
export const AiNativeBatchConfigSchema = z.object({
  config_key: AiNativeBatchKeySchema,
  source: AiNativeSourceRefSchema,
  pins: AiNativeProbePinsSchema,
  label: z.string().min(1).max(80).nullable(),
}).strict();
export const AiNativeBatchConfigInputSchema = z.object({
  config_key: AiNativeBatchKeySchema,
  source: AiNativeSourceRefSchema,
  pins: AiNativeProbePinsInputSchema,
  label: z.string().min(1).max(80).nullable(),
}).strict();
/** DX-166: one fixed window set (`research.requested-spec.v1` windows, no folds). */
export const AiNativeBatchWindowSetSchema = z.object({
  window_key: AiNativeBatchKeySchema,
  windows: AiNativeProbeWindowsSchema,
}).strict();
/** DX-170: a declared exact reuse of one node (verified by requested-spec digest, alpha version and COMPLETED before READY and again before approve). */
export const AiNativeBatchReuseDeclarationSchema = z.object({
  node_key: AiNativeBatchNodeKeySchema,
  run_id: AiNativeQuantbtRunIdSchema,
}).strict();
/** DX-175, DX-176: how a revision derives from a compiled parent (copy path, no upstream read). */
export const AiNativeBatchDeriveModeSchema = z.enum(["STEER_ONLY", "STEER_FIRST", "STEER_CHEAPEST_ONLY", "STEER_CHEAPEST_FIRST", "REMAINING"]);
export const AiNativeBatchDeriveFromSchema = z.object({
  plan_revision_id: AiNativePlanRevisionIdSchema,
  mode: AiNativeBatchDeriveModeSchema,
  node_keys: z.array(AiNativeBatchNodeKeySchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax).nullable(),
}).strict();

const batchSpecShape = {
  kind: z.literal("FIXED_WINDOW_BATCH"),
  data: AiNativeProbeDataSchema.nullable(),
  random_seed: z.number().int().min(0).max(INT32).nullable(),
  window_sets: z.array(AiNativeBatchWindowSetSchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.windowSetsMax),
  baseline_config_key: AiNativeBatchKeySchema.nullable(),
  reuse: z.array(AiNativeBatchReuseDeclarationSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax),
  dispatch_order: z.array(AiNativeBatchNodeKeySchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax).nullable(),
  derive_from: AiNativeBatchDeriveFromSchema.nullable(),
};

/** DX-166: keys unique, the baseline one of the configs, reuse and dispatch order naming nodes of configs × window sets, each once. */
function refineBatchSpec(value: { configs: Array<{ config_key: string }>; window_sets: Array<{ window_key: string }>; baseline_config_key: string | null;
  reuse: Array<{ node_key: string }>; dispatch_order: string[] | null; derive_from: { node_keys: string[] | null } | null }, context: z.RefinementCtx): void {
  const configs = value.configs.map((row) => row.config_key);
  const windowKeys = value.window_sets.map((row) => row.window_key);
  const nodes = new Set(configs.flatMap((config) => windowKeys.map((window) => `${config}.${window}`)));
  const issue = (path: Array<string | number>, message: string) => context.addIssue({ code: z.ZodIssueCode.custom, path, message });
  if (new Set(configs).size !== configs.length) issue(["configs"], "config keys must not repeat");
  if (new Set(windowKeys).size !== windowKeys.length) issue(["window_sets"], "window keys must not repeat");
  if (value.baseline_config_key !== null && !configs.includes(value.baseline_config_key)) issue(["baseline_config_key"], "the baseline is one of the configs");
  const reused = value.reuse.map((row) => row.node_key);
  if (new Set(reused).size !== reused.length) issue(["reuse"], "a node is reused at most once");
  reused.forEach((key, index) => { if (!nodes.has(key)) issue(["reuse", index, "node_key"], "a reuse names a node of configs × window sets"); });
  const order = value.dispatch_order ?? [];
  if (new Set(order).size !== order.length) issue(["dispatch_order"], "dispatch order names a node once");
  order.forEach((key, index) => { if (!nodes.has(key)) issue(["dispatch_order", index], "dispatch order names a node of configs × window sets"); });
  (value.derive_from?.node_keys ?? []).forEach((key, index) => { if (!nodes.has(key)) issue(["derive_from", "node_keys", index], "a derivation names a node of configs × window sets"); });
}

/**
 * DX-166: the batch input of a plan revision. Nodes = configs × window sets
 * (config-major); every node is one p17 run of one trial. Nothing is a
 * default: an absent data binding or seed stays null and is reported missing.
 */
export const AiNativeBatchSpecSchema = z.object({ ...batchSpecShape, configs: z.array(AiNativeBatchConfigSchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.configsMax) })
  .strict().superRefine(refineBatchSpec);
export const AiNativeBatchSpecInputSchema = z.object({ ...batchSpecShape, configs: z.array(AiNativeBatchConfigInputSchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.configsMax) })
  .strict().superRefine(refineBatchSpec);

/** DX-169: the comparability of one candidate node against the baseline node of the same window set. */
export const AiNativeNodeComparabilitySchema = z.object({
  status: AiNativeComparabilityStatusSchema,
  same_axes: AxisListSchema,
  intended_differences: AxisListSchema,
  uncontrolled_differences: AxisListSchema,
  missing_axes: AxisListSchema,
  interpretation_limits: z.array(z.string().min(1).max(240)).max(8),
}).strict();
export const AiNativeBatchComparisonSchema = z.object({
  window_key: AiNativeBatchKeySchema,
  baseline_node_key: AiNativeBatchNodeKeySchema,
  candidate_node_key: AiNativeBatchNodeKeySchema,
  comparability: AiNativeNodeComparabilitySchema,
}).strict();
/** DX-166, DX-170: a finite node set; new dispatch stops on expiry, revoke or budget; a failure or an unavailable reuse pauses for review. */
export const AiNativeStopPolicySchema = z.object({
  kind: z.literal("FINITE_NODE_SET"),
  stop_new_dispatch_on: z.literal("GRANT_EXPIRED_REVOKED_OR_BUDGET_EXHAUSTED"),
  on_node_failure: z.literal("PAUSE_FOR_REVIEW"),
  on_reuse_unavailable: z.literal("PAUSE_FOR_REVIEW"),
  automatic_new_experiment: z.literal(false),
}).strict();

/** DX-182 (c): the session run budget, reserved + charged, both derived from rows (never summed with the allowance or model usage). */
export const AiNativeRunBudgetSchema = z.object({
  reserved: z.number().int().nonnegative().max(1_000),
  charged: z.number().int().nonnegative().max(1_000),
  limit: z.number().int().nonnegative().max(1_000),
}).strict();
/** DX-178: the experiment dispatch control (append-only seq; 0 before the first control). */
export const AiNativeDispatchControlSchema = z.object({
  state: z.enum(["ACTIVE", "PAUSED"]),
  seq: z.number().int().nonnegative().max(INT32),
}).strict();
/** DX-183: the derived experiment task state (never written to the agent task). */
export const AiNativeExperimentTaskStateSchema = z.enum(["RUNNING", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED", "COMPLETED"]);
/** DX-181: counts over the head revision; the seven parts sum to planned (a typed 0 is a published count). */
export const AiNativeExperimentCountsSchema = z.object({
  planned_nodes: z.number().int().nonnegative().max(64),
  reused_nodes: z.number().int().nonnegative().max(64),
  admitted_new_runs: z.number().int().nonnegative().max(64),
  not_started_nodes: z.number().int().nonnegative().max(64),
  skipped_nodes: z.number().int().nonnegative().max(64),
  unresolved_nodes: z.number().int().nonnegative().max(64),
  failed_nodes: z.number().int().nonnegative().max(64),
}).strict();

/** DX-139, DX-144: the one node of a plan revision; `requested_spec` is `research.requested-spec.v1` verbatim. */
export const AiNativePlanNodeSchema = z.object({
  node_id: AiNativePlanNodeIdSchema,
  /* S6-B1 (DX-167): `<config_key>.<window_key>` for a batch node (was the literal `probe`, still valid). */
  node_key: AiNativeNodeKeySchema,
  /* S6-B1 (DX-170): REUSE_RUN for a declared reuse (was the literal NEW_QUANTBT_RUN). */
  operation: AiNativePlanNodeOperationSchema,
  profile_id: z.literal(AI_NATIVE_PROBE_PROFILE_ID),
  requested_spec: ResearchRequestedSpecSchema,
  requested_spec_digest: AiNativeUpstreamDigestSchema,
  node_manifest_digest: AiNativeDigestSchema,
  /* S6-B1 (DX-166, DX-167): batch facts of the node; absent on an S5 probe node (reads as EXECUTE, order 1). */
  config_key: AiNativeBatchKeySchema.nullable().optional(),
  window_key: AiNativeBatchKeySchema.nullable().optional(),
  disposition: AiNativeNodeDispositionSchema.optional(),
  dispatch_order: z.number().int().min(1).max(64).optional(),
  reuse: z.object({ run_id: AiNativeQuantbtRunIdSchema, verification: AiNativeReuseVerificationSchema }).strict().nullable().optional(),
  /** The node that owns the command a CARRIED node keeps (never dispatched again, `G:962`). */
  carried_from: z.object({ plan_revision_id: AiNativePlanRevisionIdSchema, node_id: AiNativePlanNodeIdSchema, command_id: AiNativeCommandIdSchema }).strict().nullable().optional(),
  skip_reason: z.string().min(1).max(160).nullable().optional(),
  /** UXB-T050: the node's digest equals a run already linked in this experiment (deliberate rerun, not an independent sample). */
  deliberate_rerun_of_run_id: AiNativeQuantbtRunIdSchema.nullable().optional(),
}).strict();

export const AiNativePlanRevisionSchema = z.object({
  schema_version: z.literal("ai_native.experiment-plan.v1"),
  plan_revision_id: AiNativePlanRevisionIdSchema,
  experiment_id: AiNativeExperimentIdSchema,
  seq: z.number().int().min(1).max(INT32),
  parent_plan_revision_id: AiNativePlanRevisionIdSchema.nullable(),
  author: AiNativePlanAuthorSchema,
  compilation_status: AiNativePlanCompilationStatusSchema,
  derived: AiNativePlanDerivedSchema,
  /* S6-B1 (DX-166): a probe spec or a batch spec (a revision holds exactly one of the two kinds). */
  spec: z.union([AiNativeProbeSpecSchema, AiNativeBatchSpecSchema]),
  protocol: z.object({ kind: z.enum(["FIXED_WINDOW_PROBE", "FIXED_WINDOW_BATCH"]), fold_refs: z.array(z.string()).max(0) }).strict(),
  nodes: z.array(AiNativePlanNodeSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax),
  missing: z.array(AiNativePlanMissingSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.missingMax),
  refusals: z.array(AiNativePlanRefusalSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.refusalsMax),
  comparability: AiNativeComparabilitySchema.nullable(),
  /* S6-B1 (DX-169): a batch says BATCH_SEE_COMPARISONS and lists its per-window comparisons. */
  comparability_absence_reason: z.enum(["SINGLE_NODE_NO_COMPARATOR", "BATCH_SEE_COMPARISONS"]).nullable(),
  /* S6-B1 (DX-169, DX-170, UXB-T050): derived from the stored nodes on read (presentation, never in a digest). */
  comparisons: z.array(AiNativeBatchComparisonSchema).max(6).nullable().optional(),
  stop_policy: AiNativeStopPolicySchema.nullable().optional(),
  interpretation_limits: z.array(z.string().min(1).max(240)).max(8).optional(),
  budget: AiNativePlanBudgetSchema,
  execution_manifest_digest: AiNativeDigestSchema.nullable(),
  runtime: AiNativeExperimentRuntimeSchema,
  created_at_utc_ms: UtcMsSchema,
  etag: z.string().min(1).max(160),
}).strict().superRefine((value, context) => {
  const ready = value.compilation_status === "READY_TO_APPROVE";
  if (ready !== (value.execution_manifest_digest !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["execution_manifest_digest"], message: "only a READY_TO_APPROVE plan carries an execution manifest digest" });
  }
  // S6-B1 (DX-168): a READY batch has at least one EXECUTE node; a READY probe has its one node.
  const batch = "kind" in value.spec;
  const executable = value.nodes.filter((node) => (node.disposition ?? "EXECUTE") === "EXECUTE").length;
  if (ready && ((batch ? executable < 1 : value.nodes.length !== 1) || value.missing.length > 0 || value.refusals.length > 0)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["compilation_status"], message: "a READY_TO_APPROVE plan has its node(s) and nothing missing or refused" });
  }
  if (value.compilation_status === "DRAFT" && value.nodes.length > 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["nodes"], message: "a DRAFT plan is not compiled" });
  }
  if (batch !== (value.protocol.kind === "FIXED_WINDOW_BATCH")) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["protocol", "kind"], message: "the protocol names the spec kind" });
  }
  if (batch) {
    if (value.comparability !== null || value.comparability_absence_reason !== "BATCH_SEE_COMPARISONS") {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["comparability_absence_reason"], message: "a batch → typed absence BATCH_SEE_COMPARISONS and per-window comparisons" });
    }
    return;
  }
  const single = (value.spec as { baseline_run_id: string | null }).baseline_run_id === null;
  if (single ? value.comparability !== null || value.comparability_absence_reason !== "SINGLE_NODE_NO_COMPARATOR" : value.comparability_absence_reason !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["comparability_absence_reason"], message: "no comparator → typed absence SINGLE_NODE_NO_COMPARATOR; a comparator → no absence" });
  }
});

/** A plan revision without spec, nodes or lists (experiment detail). */
export const AiNativePlanRevisionHeaderSchema = z.object({
  plan_revision_id: AiNativePlanRevisionIdSchema,
  seq: z.number().int().min(1).max(INT32),
  compilation_status: AiNativePlanCompilationStatusSchema,
  derived: AiNativePlanDerivedSchema,
  author_kind: z.enum(["USER", "AGENT"]),
  execution_manifest_digest: AiNativeDigestSchema.nullable(),
  runtime: AiNativeExperimentRuntimeSchema,
  created_at_utc_ms: UtcMsSchema,
}).strict();

// ------------------------------------------------------------------ approval

/** DX-145, C04: the user approves one exact finite plan; nothing else is consented. */
export const AiNativeApprovalConsentSchema = z.object({
  execute_exact_plan: z.literal(true),
  automatic_new_experiment: z.literal(false),
  new_provider_egress: z.literal(false),
}).strict();

export const AiNativeApprovalPolicyVersionSchema = z.literal("ai_native.approval-policy.v1");

/** DX-145: actor, issue time and effective expiry come from the server; `effective` is computed, never stored. */
export const AiNativeApprovalSchema = z.object({
  approval_id: AiNativeApprovalIdSchema,
  experiment_id: AiNativeExperimentIdSchema,
  plan_revision_id: AiNativePlanRevisionIdSchema,
  execution_manifest_digest: AiNativeDigestSchema,
  node_ids: z.array(AiNativePlanNodeIdSchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax),
  actor_user_id: z.string().min(1).max(256),
  session_id: AiNativeSessionIdSchema.nullable(),
  issued_at_utc_ms: UtcMsSchema,
  expires_at_utc_ms: UtcMsSchema,
  effective: AiNativeApprovalEffectiveSchema,
  consent: AiNativeApprovalConsentSchema,
  budget: AiNativePlanBudgetSchema,
  policy_version: AiNativeApprovalPolicyVersionSchema,
}).strict();

/**
 * DX-145 strict request: no `approved_by`, `state`, `actor`, `issued_at` or
 * `expires_at` (the server sets them); `requested_valid_until_utc_ms` can only
 * shorten the server bound (`min(requested, now + AI_NATIVE_APPROVAL_TTL_MS)`).
 */
export const AiNativeApprovalCreateRequestSchema = z.object({
  plan_revision_id: AiNativePlanRevisionIdSchema,
  execution_manifest_digest: AiNativeDigestSchema,
  node_ids: z.array(AiNativePlanNodeIdSchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax)
    .refine((ids) => new Set(ids).size === ids.length, "node_ids must not repeat"),
  requested_valid_until_utc_ms: UtcMsSchema.optional(),
  consent: AiNativeApprovalConsentSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

// ------------------------------------------------------------------ dispatch command

/** C08 retry classes (`G:834-850`); null when nothing is left to retry (ADMITTED). */
export const AiNativeRetryClassSchema = z.enum(["READ_RETRY", "IDEMPOTENT_COMMAND_RETRY", "RECONCILE_FIRST", "RECOMPILE_REQUIRED", "REAUTHORIZE_REQUIRED", "USER_INPUT_REQUIRED"]);

/**
 * DX-140, DX-147: the node execution intent. `client_intent_id` never changes
 * across retries; `state` is the effective state (a DISPATCHING command with
 * an expired lease reads `OUTCOME_UNKNOWN`); `run_id` comes only from an
 * upstream 202 body (DX-150).
 */
const commandSummaryObject = z.object({
  command_id: AiNativeCommandIdSchema,
  node_id: AiNativePlanNodeIdSchema,
  approval_id: AiNativeApprovalIdSchema,
  client_intent_id: AiNativeClientIntentIdSchema,
  state: AiNativeCommandStateSchema,
  seq: z.number().int().min(1).max(INT32),
  run_id: AiNativeQuantbtRunIdSchema.nullable(),
  link_verified: z.boolean(),
  retry_class: AiNativeRetryClassSchema.nullable(),
  /** Why the command is in this state: a native upstream code verbatim, or an AI Native reason (`LOOKUP_UNAVAILABLE_BR14`, `PLAN_BINDING_DRIFTED`). */
  reason_code: z.string().min(1).max(160).nullable(),
  /** The upstream `details.retry_after_seconds` verbatim (no Retry-After header is claimed, D-3). */
  retry_after_seconds: z.number().int().nonnegative().max(86_400).nullable(),
  next_action_ids: z.array(AiNativeActionIdSchema).max(8),
  runtime: AiNativeExperimentRuntimeSchema,
  updated_at_utc_ms: UtcMsSchema,
}).strict();
export const AiNativeCommandSummarySchema = commandSummaryObject.superRefine((value, context) => {
  if ((value.state === "ADMITTED" || value.state === "RUN_LINK_MISMATCH") !== (value.run_id !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["run_id"], message: "a run id exactly on an ADMITTED or RUN_LINK_MISMATCH command" });
  }
  if (value.link_verified && value.run_id === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["link_verified"], message: "only a linked run can be verified" });
  }
});

/** Each outbound upstream call of a command (DX-140); AI Native never sees or stores upstream `ratt_`/`rjob_`/`rcmd_`. */
export const AiNativeDispatchAttemptKindSchema = z.enum(["SUBMIT", "RETRY_SUBMIT", "RECONCILE_REPLAY"]);
/** DX-148 classification of one run-create call. */
export const AiNativeDispatchOutcomeKindSchema = z.enum(["ADMITTED", "FAILED_BEFORE_ADMISSION", "OUTCOME_UNKNOWN", "RETRYABLE_BEFORE_ADMISSION"]);

export const AiNativeDispatchOutcomeSchema = z.object({
  outcome: AiNativeDispatchOutcomeKindSchema,
  native_status: z.number().int().min(100).max(599).nullable(),
  native_code: z.string().min(1).max(160).nullable(),
  native_message: z.string().min(1).max(1_024).nullable(),
  retry_after_seconds: z.number().int().nonnegative().max(86_400).nullable(),
  /** W3: a late upstream answer after the dispatch timeout, written under the same fencing token. */
  late: z.boolean(),
  run_id: AiNativeQuantbtRunIdSchema.nullable(),
  replayed: z.boolean().nullable(),
  /** The upstream body verbatim (≤ 64 KiB), or null. Messages are never parsed for control flow. */
  upstream: z.record(z.unknown()).nullable(),
  at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeDispatchAttemptSchema = z.object({
  attempt_id: AiNativeDispatchAttemptIdSchema,
  ordinal: z.number().int().min(1).max(1_000),
  kind: AiNativeDispatchAttemptKindSchema,
  fencing_token: z.number().int().min(1).max(INT32),
  preflight_token: AiNativePreflightTokenSchema.nullable(),
  sent_at_utc_ms: UtcMsSchema.nullable(),
  outcome: AiNativeDispatchOutcomeSchema.nullable(),
  /* S6-B1 contract for S6-B2 (F8-03): the JIT preflight's expiry and resource estimate verbatim, or null when not read. */
  preflight: z.object({ expires_at_utc_ms: UtcMsSchema.nullable(), resource_estimate: z.record(z.unknown()).nullable() }).strict().nullable().optional(),
}).strict();

/** DX-149: one receipt per reconcile call; `404` from any read is never CONFIRMED_NOT_ACCEPTED (UXB-T045). */
export const AiNativeReconcileMethodSchema = z.enum(["RUN_ID_VERIFY", "COMMAND_LOOKUP", "SAME_INTENT_REPLAY", "NONE"]);
export const AiNativeReconcileAnswerSchema = z.enum(["FOUND", "PROCESSING", "TERMINAL_REJECTED", "CONFIRMED_NOT_ACCEPTED", "UNKNOWN"]);

export const AiNativeReconcileReceiptSchema = z.object({
  reconcile_id: AiNativeReconcileIdSchema,
  command_id: AiNativeCommandIdSchema,
  method: AiNativeReconcileMethodSchema,
  answer: AiNativeReconcileAnswerSchema,
  created_on_reconcile: z.boolean(),
  attempt_id: AiNativeDispatchAttemptIdSchema.nullable(),
  run_id: AiNativeQuantbtRunIdSchema.nullable(),
  reason_code: z.string().min(1).max(160).nullable(),
  at_utc_ms: UtcMsSchema,
  /**
   * S12-P2B (BR-14 consumer half): runs the reconcile found that match the node's requested spec and AlphaVersion,
   * created after the first send (Run Library page + requested spec, scope-only). Unproven: the answer stays UNKNOWN and
   * none is linked; present only when such a scan ran (an empty list = scanned, nothing matched).
   */
  candidate_run_ids: z.array(AiNativeQuantbtRunIdSchema).max(8).optional(),
  /**
   * A3 U-R1 (BR-14): an UNKNOWN answer while a sent preflight of the intent is still live: the producer may still admit
   * that send until this time; a reconcile after it gets a decisive lookup (FOUND or CONFIRMED_NOT_ACCEPTED).
   */
  next_check_not_before_utc_ms: UtcMsSchema.optional(),
}).strict();

/** DX-150: evidence readiness of the linked run, derived from the native fields (shown verbatim beside it). */
export const AiNativeCommandEvidenceStateSchema = z.enum(["UNBOUND", "PENDING", "AVAILABLE", "PARTIAL", "UNAVAILABLE_IN_LANE", "NOT_READABLE"]);

/** S11-B3 (F14-05, migration 160): stored changes of the run status per command; beyond it the read stays live and nothing more is stored. */
export const RUN_STATUS_OBSERVATIONS_MAX = 64;

/**
 * S11-B3 (F14-05): the stored projection of the linked run's status a command
 * read publishes beside its live observation — the newest stored change,
 * verbatim, with its observation time and source. `authority: PROJECTION`:
 * never the run's own word (the live `progress` is).
 */
export const AiNativeRunStatusProjectionSchema = z.object({
  authority: z.literal("PROJECTION"),
  run_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
  native_status: z.string().min(1).max(40),
  terminal: z.boolean(),
  seq: z.number().int().min(1).max(RUN_STATUS_OBSERVATIONS_MAX),
  source: z.literal("COMMAND_READ"),
  observed_at_utc_ms: UtcMsSchema,
}).strict();

/** DX-150: a live read on GET (nothing persisted), each part with its own native fields. */
export const AiNativeCommandObservationSchema = z.object({
  observed_at_utc_ms: UtcMsSchema,
  progress: z.union([
    /* S6-B1 contract for S6-B2 (F8-02): `native_status` = the native run status verbatim (never re-mapped). */
    z.object({ native: z.record(z.unknown()), native_status: z.string().min(1).max(40).nullable().optional() }).strict(),
    z.object({ absence: z.enum(["NOT_READABLE", "NOT_BOUND"]), reason: z.string().min(1).max(240) }).strict(),
  ]),
  evidence: z.object({
    state: AiNativeCommandEvidenceStateSchema,
    native: z.record(z.unknown()).nullable(),
  }).strict(),
  /* S11-B3 (F14-05): the stored projection (null: none stored yet); absent where no projector is bound (the S10 body). */
  projection: AiNativeRunStatusProjectionSchema.nullable().optional(),
}).strict();

/** A3-D F41: refusal receipts one command read returns at most (newest first). */
export const AI_NATIVE_PREFLIGHT_REFUSALS_MAX = 16;

/**
 * A3-D F41 (migration 193): one refused JIT preflight of the command, a command-stage receipt (no run intent was sent, so
 * no attempt exists for it). Status, code and message verbatim; `gate` and `retry_after_seconds` only when the source gave
 * them (null otherwise); `settled_state` is the command state the refusal wrote; `correlation_id` the request id.
 */
export const AiNativePreflightRefusalSchema = z.object({
  refusal_id: z.string().regex(/^pfr_[a-z2-7]{20}$/),
  at_utc_ms: UtcMsSchema,
  plan_revision_id: AiNativePlanRevisionIdSchema,
  http_status: z.number().int().min(100).max(599).nullable(),
  native_code: z.string().min(1).max(160).nullable(),
  native_message: z.string().min(1).max(1_024).nullable(),
  gate: z.string().min(1).max(160).nullable(),
  retry_after_seconds: z.number().int().min(0).max(86_400).nullable(),
  settled_state: z.enum(["WAITING_RESOURCE", "FAILED_BEFORE_ADMISSION", "READY"]),
  reason_code: z.string().min(1).max(160),
  correlation_id: z.string().min(1).max(200),
}).strict();

/** S5-B2 route 7 body: the summary plus approval, attempts, reconciles and the live observation. */
export const AiNativeCommandReadSchema = commandSummaryObject.extend({
  schema_version: z.literal("ai_native.command_read.v1"),
  approval: AiNativeApprovalSchema,
  attempts: z.array(AiNativeDispatchAttemptSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.attemptsMax),
  reconciles: z.array(AiNativeReconcileReceiptSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.reconcilesMax),
  /* A3-D F41: newest first; absent from a deployment whose store keeps no refusal receipts. */
  preflight_refusals: z.array(AiNativePreflightRefusalSchema).max(AI_NATIVE_PREFLIGHT_REFUSALS_MAX).optional(),
  observation: AiNativeCommandObservationSchema,
  etag: z.string().min(1).max(160),
}).strict();

/** How the synchronous dispatch of an approve request ended (lead answer Q-02). */
export const AiNativeDispatchRequestOutcomeSchema = z.enum(["SETTLED", "TIMED_OUT", "NOT_STARTED", "SKIPPED_REPLAY"]);

/**
 * DX-145 + Q-02: the 202 answer of an approve. `run` is always `null` (an
 * approval receipt is never a run); the command carries whatever state the
 * synchronous dispatch reached, its `run_id` only from an upstream 202.
 */
export const AiNativeApprovalReceiptSchema = z.object({
  schema_version: z.literal("ai_native.approval_receipt.v1"),
  label: z.literal(AI_NATIVE_APPROVAL_RECEIPT_LABEL),
  approval: AiNativeApprovalSchema,
  command: AiNativeCommandSummarySchema,
  run: z.null(),
  dispatch: z.object({
    outcome: AiNativeDispatchRequestOutcomeSchema,
    reason_code: z.string().min(1).max(160).nullable(),
  }).strict(),
  replayed: z.boolean(),
  snapshot_revision: z.number().int().nonnegative().max(MAX_SAFE).optional(),
  /* S6-B1 (DX-171): the batch this approval started: executable nodes, the node dispatched in this request, the node pacing deferred. */
  batch: z.object({
    executable_nodes: z.number().int().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax),
    dispatched_node_ids: z.array(AiNativePlanNodeIdSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax),
    deferred: z.array(z.object({ node_id: AiNativePlanNodeIdSchema, reason_code: z.string().min(1).max(160) }).strict()).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax),
  }).strict().nullable().optional(),
}).strict();

// ------------------------------------------------------------------ S6-B1 batch components (DX-171…DX-186)

/** DX-181: a node of a plan revision with its derived state (never stored), why, and its command (null when none was minted). */
export const AiNativeNodeViewSchema = AiNativePlanNodeSchema.extend({
  state: AiNativeNodeStateSchema,
  reason_code: z.string().min(1).max(160).nullable(),
  command: AiNativeCommandSummarySchema.nullable(),
}).strict();

/** DX-184: a node needing attention and the actions that answer it (hints; every write re-checks). */
export const AiNativeNodeAttentionSchema = z.object({
  node_id: AiNativePlanNodeIdSchema,
  reason_code: z.string().min(1).max(160),
  next_action_ids: z.array(AiNativeActionIdSchema).max(8),
}).strict();

/** DX-178: one append-only experiment control row (`UNIQUE(experiment_id, seq)`). */
export const AiNativeExperimentControlKindSchema = z.enum(["PAUSE_DISPATCH", "RESUME_DISPATCH"]);
export const AiNativeExperimentControlSchema = z.object({
  control_id: AiNativeExperimentControlIdSchema,
  experiment_id: AiNativeExperimentIdSchema,
  seq: z.number().int().min(1).max(INT32),
  control: AiNativeExperimentControlKindSchema,
  reason: z.string().min(1).max(500).nullable(),
  actor_user_id: z.string().min(1).max(256),
  at_utc_ms: UtcMsSchema,
}).strict();
/** DX-178: the backend acknowledgment of a pause / resume (`G:547`); resume re-checks and reports, never dispatches or approves (`G:551`). */
export const AiNativeControlReceiptSchema = z.object({
  schema_version: z.literal("ai_native.experiment_control.v1"),
  control: AiNativeExperimentControlSchema,
  applied: z.literal(true),
  effective: z.enum(["ACTIVE", "PAUSED"]),
  /** Commands with a sent attempt and no outcome: a pause cannot stop them (UXB-T047). */
  in_flight: z.array(AiNativeCommandSummarySchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax),
  checks: z.object({
    approval: AiNativeApprovalAxisSchema,
    run_budget: AiNativeRunBudgetSchema,
    unresolved_command_ids: z.array(AiNativeCommandIdSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax),
  }).strict().nullable(),
  replayed: z.boolean(),
}).strict();

/** DX-179: one append-only revocation per approval (`UNIQUE(approval_id)`); revoke is not cancel (I09). */
export const AiNativeApprovalRevocationSchema = z.object({
  revocation_id: AiNativeApprovalRevocationIdSchema,
  approval_id: AiNativeApprovalIdSchema,
  actor_user_id: z.string().min(1).max(256),
  reason: z.string().min(1).max(500).nullable(),
  at_utc_ms: UtcMsSchema,
}).strict();
export const AiNativeRevokeReceiptSchema = z.object({
  schema_version: z.literal("ai_native.approval_revoke.v1"),
  approval: AiNativeApprovalSchema,
  revocation: AiNativeApprovalRevocationSchema,
  /** Never-sent READY commands of the approval settled FAILED_BEFORE_ADMISSION `APPROVAL_REVOKED` (refunded); admitted runs continue. */
  settled_command_ids: z.array(AiNativeCommandIdSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax),
  replayed: z.boolean(),
}).strict();

/** DX-172: one AI-side pacing decision for one node (never the governor; fairness is the upstream queue's, BR-74). */
export const AiNativePacingDecisionSchema = z.enum(["DISPATCH", "DEFER"]);
export const AiNativePacingActiveRunSchema = z.object({
  command_id: AiNativeCommandIdSchema,
  run_id: AiNativeQuantbtRunIdSchema.nullable(),
  state: AiNativeCommandStateSchema,
  /** The native run status verbatim from `progress.read(user)` in the same request; null when not read. */
  native_status: z.string().min(1).max(40).nullable(),
  observed_at_utc_ms: UtcMsSchema.nullable(),
}).strict();
export const AiNativePacingReceiptSchema = z.object({
  pacing_id: AiNativePacingReceiptIdSchema,
  experiment_id: AiNativeExperimentIdSchema,
  plan_revision_id: AiNativePlanRevisionIdSchema,
  node_id: AiNativePlanNodeIdSchema,
  decision: AiNativePacingDecisionSchema,
  reason_code: z.string().min(1).max(160).nullable(),
  limit: z.number().int().nonnegative().max(64),
  active: z.array(AiNativePacingActiveRunSchema).max(8),
  at_utc_ms: UtcMsSchema,
}).strict();

/** DX-180: the in-04 cancel receipt; the upstream `research.progress-cancel.v1` body verbatim; the command state never changes. */
export const AiNativeRunCancelReceiptSchema = z.object({
  schema_version: z.literal("ai_native.run_cancel.v1"),
  cancel_id: AiNativeRunCancelIdSchema,
  command_id: AiNativeCommandIdSchema,
  run_id: AiNativeQuantbtRunIdSchema,
  upstream: z.record(z.unknown()),
  command: AiNativeCommandSummarySchema,
  replayed: z.boolean(),
}).strict();

// ------------------------------------------------------------------ S11-B5 batch continuation (BR-76)

/** S11-B5 (BR-76): `bcn_` one append-only continuation row (START by the approving person, STOP by that person). */
export const AiNativeBatchContinuationIdSchema = z.string().length(24).regex(/^bcn_[a-z2-7]{20}$/);
/**
 * S11-B5 (BR-76), derived on every read, never stored: NONE (never started),
 * ACTIVE (the next approved node may be dispatched without a click while
 * this page drives it), HELD (a node waits for the user: reconcile an unknown
 * outcome, or retry after a quota refusal; it resumes by itself once that
 * clears), STOPPED (sticky: steer / supersede, expiry, revocation, pause,
 * budget, a node that needs review, or the person's Stop; a new START is
 * needed), DONE (no approved node is left to dispatch).
 */
export const AiNativeBatchContinuationStateSchema = z.enum(["NONE", "ACTIVE", "HELD", "STOPPED", "DONE"]);
export const AiNativeBatchContinuationSchema = z.object({
  continuation_id: AiNativeBatchContinuationIdSchema.nullable(),
  experiment_id: AiNativeExperimentIdSchema,
  approval_id: AiNativeApprovalIdSchema.nullable(),
  plan_revision_id: AiNativePlanRevisionIdSchema.nullable(),
  /** The highest continuation row seq of the experiment (0 = none yet); START / STOP compare-and-set on it. */
  seq: z.number().int().nonnegative().max(INT32),
  state: AiNativeBatchContinuationStateSchema,
  /** Why it is not ACTIVE (`PLAN_SUPERSEDED`, `APPROVAL_EXPIRED`, `RECONCILE_REQUIRED`, `USER_STOPPED`, …); null while ACTIVE or NONE. */
  reason_code: z.string().min(1).max(160).nullable(),
  /** The node the next step dispatches (first approved EXECUTE node in dispatch order still waiting), or null. */
  next_node_id: AiNativePlanNodeIdSchema.nullable(),
  started_at_utc_ms: UtcMsSchema.nullable(),
  stopped_at_utc_ms: UtcMsSchema.nullable(),
}).strict();
// end S11-B5

/** DX-173: `Run the rest` dispatches at most one node per request (pacing 1); a 202 accepts an intent, never a run. */
export const AiNativeDispatchRemainingResultSchema = z.object({
  schema_version: z.literal("ai_native.dispatch_remaining.v1"),
  label: z.literal(AI_NATIVE_APPROVAL_RECEIPT_LABEL),
  approval: AiNativeApprovalSchema,
  command: AiNativeCommandSummarySchema,
  dispatch: z.object({
    outcome: AiNativeDispatchRequestOutcomeSchema,
    reason_code: z.string().min(1).max(160).nullable(),
  }).strict(),
  pacing: AiNativePacingReceiptSchema,
  replayed: z.boolean(),
  /* S11-B5 (BR-76): the continuation as it is after this step (only when the request named one). */
  continuation: AiNativeBatchContinuationSchema.optional(),
}).strict();

/** S6-B1 cancel receipt as an experiment read lists it (no upstream body). */
export const AiNativeRunCancelSummarySchema = z.object({
  cancel_id: AiNativeRunCancelIdSchema,
  command_id: AiNativeCommandIdSchema,
  run_id: AiNativeQuantbtRunIdSchema,
  outcome: z.enum(["ACCEPTED", "REFUSED"]),
  native_status: z.number().int().min(100).max(599).nullable(),
  native_code: z.string().min(1).max(160).nullable(),
  at_utc_ms: UtcMsSchema,
}).strict();

// ------------------------------------------------------------------ requests and pages

export const AiNativeExperimentCreateRequestSchema = z.object({
  session_id: AiNativeSessionIdSchema.optional(),
  question: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.questionMax),
  hypothesis: z.string().min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.hypothesisMax).optional(),
  spec: AiNativeProbeSpecInputSchema.optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeExperimentCreateResultSchema = z.object({
  schema_version: z.literal("ai_native.experiment_create.v1"),
  experiment: AiNativeExperimentSchema,
  plan_revision: AiNativePlanRevisionSchema.nullable(),
  replayed: z.boolean(),
}).strict();

export const AiNativeExperimentListPageSchema = z.object({
  schema_version: z.literal("ai_native.experiment_list.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  items: z.array(AiNativeExperimentSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.listPageMax),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: z.string().min(1).max(512).nullable(),
  etag: z.string().min(1).max(160),
}).strict().superRefine((value, context) => {
  if (value.complete && value.continuation !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a continued page is never complete" });
  }
});

/** Route 3: the experiment, its plan revision headers (newest first), approvals, command summaries and the allowance. */
export const AiNativeExperimentDetailSchema = z.object({
  schema_version: z.literal("ai_native.experiment_detail.v1"),
  experiment: AiNativeExperimentSchema,
  plan_revisions: z.array(AiNativePlanRevisionHeaderSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax),
  approvals: z.array(AiNativeApprovalSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax),
  commands: z.array(AiNativeCommandSummarySchema).max(AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax),
  probe_allowance: z.object({ used: z.number().int().nonnegative().max(1_000), limit: z.number().int().nonnegative().max(1_000) }).strict(),
  as_of_utc_ms: UtcMsSchema,
  etag: z.string().min(1).max(160),
  /* S6-B1 (DX-181…DX-184, F8-04, F8-05): the head nodes, counts, budget, control, task state, attention and receipts of a batch. */
  ordinal: z.number().int().min(1).max(INT32).nullable().optional(),
  head_nodes: z.array(AiNativeNodeViewSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax).optional(),
  counts: AiNativeExperimentCountsSchema.optional(),
  run_budget: AiNativeRunBudgetSchema.optional(),
  dispatch_control: AiNativeDispatchControlSchema.optional(),
  task_state: AiNativeExperimentTaskStateSchema.nullable().optional(),
  task_reason_code: z.string().min(1).max(160).nullable().optional(),
  attention: z.array(AiNativeNodeAttentionSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax).optional(),
  pacing: z.array(AiNativePacingReceiptSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.pacingReceiptsMax).optional(),
  revocations: z.array(AiNativeApprovalRevocationSchema).max(AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax).optional(),
  cancels: z.array(AiNativeRunCancelSummarySchema).max(AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax).optional(),
  /* S11-B5 (BR-76): the batch continuation of the head (batch flag on and a batch head only). */
  continuation: AiNativeBatchContinuationSchema.optional(),
  /* A3 W2D (A3 §7.1, §7.6): the full verifications recorded on this experiment, newest first; absent while there is none. */
  full_verifications: z.array(z.lazy(() => AiNativeFullVerificationSchema)).max(AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax).optional(),
}).strict();

/** DX-142: compile a new revision over the expected head (CAS; `null` = no plan yet). */
export const AiNativePlanCompileRequestSchema = z.object({
  expected_head_plan_revision_id: AiNativePlanRevisionIdSchema.nullable(),
  /* S6-B1 (DX-168): a probe spec or a batch spec (batch behind FEATURE_AI_NATIVE_BATCH). */
  spec: z.union([AiNativeProbeSpecInputSchema, AiNativeBatchSpecInputSchema]),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

/** S5-B2 route 8: reconcile one command against its current seq. */
export const AiNativeCommandReconcileRequestSchema = z.object({
  expected_command_seq: z.number().int().min(1).max(INT32),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeCommandReconcileResultSchema = z.object({
  schema_version: z.literal("ai_native.command_reconcile.v1"),
  reconcile: AiNativeReconcileReceiptSchema,
  command: AiNativeCommandSummarySchema,
  replayed: z.boolean(),
}).strict();

/** S5-B2 route 9: retry the dispatch of the same command (same `client_intent_id`, new lease). */
export const AiNativeCommandRetryDispatchRequestSchema = z.object({
  expected_command_seq: z.number().int().min(1).max(INT32),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeCommandRetryDispatchResultSchema = z.object({
  schema_version: z.literal("ai_native.command_dispatch.v1"),
  label: z.literal(AI_NATIVE_APPROVAL_RECEIPT_LABEL),
  command: AiNativeCommandSummarySchema,
  dispatch: z.object({
    outcome: AiNativeDispatchRequestOutcomeSchema,
    reason_code: z.string().min(1).max(160).nullable(),
  }).strict(),
  replayed: z.boolean(),
}).strict();

/** The experiments refusal envelope with its typed details (never a database text). */
export const AiNativeExperimentsErrorSchema = z.object({
  error: z.object({ code: z.string().min(1).max(160), message: z.string().min(1).max(1_024) }).strict(),
  request_id: z.string().min(1).max(128),
  details: z.object({
    current_head_plan_revision_id: AiNativePlanRevisionIdSchema.nullable().optional(),
    flags: z.array(z.string().regex(/^FEATURE_[A-Z0-9_]{1,80}$/)).max(8).optional(),
    native_code: z.string().min(1).max(160).optional(),
    native_status: z.number().int().min(100).max(599).optional(),
    retry_after_seconds: z.number().int().nonnegative().max(86_400).optional(),
    field_paths: z.array(FieldPathSchema).max(16).optional(),
    current_command_seq: z.number().int().min(1).max(INT32).optional(),
    /* S6-B1 (S6_COMMON §Error codes): pacing, budget, control seq and node keys of a batch refusal. */
    active_run_ids: z.array(AiNativeQuantbtRunIdSchema).max(8).optional(),
    run_budget: AiNativeRunBudgetSchema.optional(),
    current_control_seq: z.number().int().nonnegative().max(INT32).optional(),
    node_keys: z.array(AiNativeNodeKeySchema).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax).optional(),
    /* S11-B5 (BR-76): the continuation a refused START / STOP / step was about. */
    continuation: AiNativeBatchContinuationSchema.optional(),
  }).strict().optional(),
}).strict();

// ------------------------------------------------------------------ per operation

/** Route 1 `POST experiments`. */
export const AiNativeExperimentCreateV1RequestSchema = AiNativeExperimentCreateRequestSchema;
export const AiNativeExperimentCreateV1ResponseSchema = AiNativeExperimentCreateResultSchema;
/** Route 2 `GET experiments?session_id&cursor`. */
export const AiNativeExperimentListV1RequestSchema = z.object({
  session_id: AiNativeSessionIdSchema.optional(),
  cursor: z.string().min(1).max(512).optional(),
}).strict();
export const AiNativeExperimentListV1ResponseSchema = AiNativeExperimentListPageSchema;
/** Route 3 `GET experiments/{experimentId}` takes no query. */
export const AiNativeExperimentGetV1RequestSchema = z.object({}).strict();
export const AiNativeExperimentGetV1ResponseSchema = AiNativeExperimentDetailSchema;
/** Route 4 `POST experiments/{experimentId}/plans`. */
export const AiNativePlanCompileV1RequestSchema = AiNativePlanCompileRequestSchema;
export const AiNativePlanCompileV1ResponseSchema = AiNativePlanRevisionSchema;
/** Route 5 `GET plans/{planRevisionId}` takes no query. */
export const AiNativePlanGetV1RequestSchema = z.object({}).strict();
export const AiNativePlanGetV1ResponseSchema = AiNativePlanRevisionSchema;
/** Route 6 `POST experiments/{experimentId}/approvals`. */
export const AiNativeExperimentApproveV1RequestSchema = AiNativeApprovalCreateRequestSchema;
export const AiNativeExperimentApproveV1ResponseSchema = AiNativeApprovalReceiptSchema;
/** Route 7 (S5-B2) `GET commands/{commandId}` takes no query. */
export const AiNativeCommandGetV1RequestSchema = z.object({}).strict();
export const AiNativeCommandGetV1ResponseSchema = AiNativeCommandReadSchema;
/** Route 8 (S5-B2) `POST commands/{commandId}/reconcile`. */
export const AiNativeCommandReconcileV1RequestSchema = AiNativeCommandReconcileRequestSchema;
export const AiNativeCommandReconcileV1ResponseSchema = AiNativeCommandReconcileResultSchema;
/** Route 9 (S5-B2) `POST commands/{commandId}/dispatch`. */
export const AiNativeCommandRetryDispatchV1RequestSchema = AiNativeCommandRetryDispatchRequestSchema;
export const AiNativeCommandRetryDispatchV1ResponseSchema = AiNativeCommandRetryDispatchResultSchema;

// ------------------------------------------------------------------ S6-B1 requests and operations (routes 10–15)

/** Route 10 (DX-176): a remaining-plan revision over the approved head; carried keys never change. */
export const AiNativeRemainingPlanRequestSchema = z.object({
  expected_head_plan_revision_id: AiNativePlanRevisionIdSchema,
  node_keys: z.array(AiNativeBatchNodeKeySchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax).optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();
/** Route 11 (DX-175): `Cheapest check only` / `first`, or explicit node keys; always a new revision and a new approval. */
export const AiNativeSteerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("CHEAPEST_ONLY") }).strict(),
  z.object({ kind: z.literal("CHEAPEST_FIRST") }).strict(),
  z.object({ kind: z.literal("ONLY"), node_keys: z.array(AiNativeBatchNodeKeySchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax) }).strict(),
  z.object({ kind: z.literal("FIRST"), node_keys: z.array(AiNativeBatchNodeKeySchema).min(1).max(AI_NATIVE_EXPERIMENT_LIMITS.nodesMax) }).strict(),
]);
export const AiNativePlanSteerRequestSchema = z.object({
  expected_head_plan_revision_id: AiNativePlanRevisionIdSchema,
  steer: AiNativeSteerSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();
/** Route 12 (DX-173, S6-B2): dispatch the next eligible node of the head revision. */
export const AiNativeDispatchRemainingRequestSchema = z.object({
  plan_revision_id: AiNativePlanRevisionIdSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
  /* S11-B5 (BR-76): a step of this ACTIVE continuation (no click); re-checked under the experiment lock, else 409 CONTROL_NOT_APPLICABLE. */
  continuation_id: AiNativeBatchContinuationIdSchema.optional(),
}).strict();
/** Route 13 (DX-178, S6-B2): pause or resume new dispatch of the experiment. */
export const AiNativeExperimentControlRequestSchema = z.object({
  control: AiNativeExperimentControlKindSchema,
  expected_control_seq: z.number().int().nonnegative().max(INT32),
  reason: z.string().min(1).max(500).optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();
/** Route 14 (DX-179, S6-B2): revoke a VALID approval (the approving actor only). */
export const AiNativeApprovalRevokeRequestSchema = z.object({
  reason: z.string().min(1).max(500).optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();
/** Route 15 (DX-180, S6-B2): cancel the run a command linked, through the upstream cancel. */
export const AiNativeCommandRunCancelRequestSchema = z.object({
  expected_command_seq: z.number().int().min(1).max(INT32),
  /* S6-B2-F1: the upstream cancel route's bound (`RS/progress.contract.ts:921`, 1..256). */
  reason: z.string().min(1).max(256),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

/** Route 10 `POST experiments/{experimentId}/remaining-plan`. */
export const AiNativeRemainingPlanV1RequestSchema = AiNativeRemainingPlanRequestSchema;
export const AiNativeRemainingPlanV1ResponseSchema = AiNativePlanRevisionSchema;
/** Route 11 `POST experiments/{experimentId}/steer`. */
export const AiNativePlanSteerV1RequestSchema = AiNativePlanSteerRequestSchema;
export const AiNativePlanSteerV1ResponseSchema = AiNativePlanRevisionSchema;
/** Route 12 (S6-B2) `POST experiments/{experimentId}/dispatch`. */
export const AiNativeExperimentDispatchRemainingV1RequestSchema = AiNativeDispatchRemainingRequestSchema;
export const AiNativeExperimentDispatchRemainingV1ResponseSchema = AiNativeDispatchRemainingResultSchema;
/** Route 13 (S6-B2) `POST experiments/{experimentId}/controls`. */
export const AiNativeExperimentControlV1RequestSchema = AiNativeExperimentControlRequestSchema;
export const AiNativeExperimentControlV1ResponseSchema = AiNativeControlReceiptSchema;
/** Route 14 (S6-B2) `POST approvals/{approvalId}/revoke`. */
export const AiNativeApprovalRevokeV1RequestSchema = AiNativeApprovalRevokeRequestSchema;
export const AiNativeApprovalRevokeV1ResponseSchema = AiNativeRevokeReceiptSchema;
/** Route 15 (S6-B2) `POST commands/{commandId}/cancel-run`. */
export const AiNativeCommandRunCancelV1RequestSchema = AiNativeCommandRunCancelRequestSchema;
export const AiNativeCommandRunCancelV1ResponseSchema = AiNativeRunCancelReceiptSchema;

// ------------------------------------------------------------------ S11-B5 continuation request and operation (BR-76)

/** S11-B5 route `POST experiments/{experimentId}/continuation`: START (the approving person) or STOP, against the expected seq. */
export const AiNativeBatchContinuationRequestSchema = z.object({
  action: z.enum(["START", "STOP"]),
  plan_revision_id: AiNativePlanRevisionIdSchema,
  expected_continuation_seq: z.number().int().nonnegative().max(INT32),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();
/** The acknowledgment: the continuation as derived right after the write; it never dispatches by itself. */
export const AiNativeBatchContinuationReceiptSchema = z.object({
  schema_version: z.literal("ai_native.batch_continuation.v1"),
  continuation: AiNativeBatchContinuationSchema,
  replayed: z.boolean(),
}).strict();
export const AiNativeExperimentContinuationV1RequestSchema = AiNativeBatchContinuationRequestSchema;
export const AiNativeExperimentContinuationV1ResponseSchema = AiNativeBatchContinuationReceiptSchema;
// end S11-B5

// ------------------------------------------------------------------ A3 W2D full verification (A3 §7.1, §7.2, §7.6)

/*
 * The run a person created from `Send to full verification` (05 → New Run → Research), recorded on the experiment
 * whose probe it verifies. The server records it only after reading, as the actor, (1) that `parent_run_id` is a run
 * a command of this experiment linked, (2) the run's requested spec (it exists, the actor reads it, it binds the
 * same AlphaVersion as the probe run, its protocol / mode / schedule / profile verbatim) and (3) the Research
 * attempt lineage (the run's attempt is a CLONE_OF child of the probe run's attempt). Append-only, one row per
 * (experiment, run); a repeat answers the row already recorded. It never creates, starts or changes a run.
 */
export const AiNativeFullVerificationSchema = z.object({
  verification_id: AiNativeFullVerificationIdSchema,
  experiment_id: AiNativeExperimentIdSchema,
  plan_revision_id: AiNativePlanRevisionIdSchema,
  node_id: AiNativePlanNodeIdSchema,
  command_id: AiNativeCommandIdSchema,
  parent_run_id: AiNativeQuantbtRunIdSchema,
  run_id: AiNativeQuantbtRunIdSchema,
  relation: z.literal("CLONE_OF"),
  alpha_version_id: z.string().min(1).max(192),
  lane: AiNativeReadLaneSchema,
  protocol: AiNativeFullVerificationProtocolSchema,
  recorded_by_actor_user_id: z.string().min(1).max(256),
  recorded_at_utc_ms: UtcMsSchema,
}).strict();

/** Route `POST experiments/{experimentId}/full-verifications`: the run, the probe run it was copied from and the lane it is read in. */
export const AiNativeFullVerificationRecordRequestSchema = z.object({
  run_id: AiNativeQuantbtRunIdSchema,
  parent_run_id: AiNativeQuantbtRunIdSchema,
  lane: AiNativeReadLaneSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();
export const AiNativeFullVerificationReceiptSchema = z.object({
  schema_version: z.literal("ai_native.full_verification_record.v1"),
  verification: AiNativeFullVerificationSchema,
  replayed: z.boolean(),
}).strict();
export const AiNativeExperimentFullVerificationRecordV1RequestSchema = AiNativeFullVerificationRecordRequestSchema;
export const AiNativeExperimentFullVerificationRecordV1ResponseSchema = AiNativeFullVerificationReceiptSchema;
export type AiNativeFullVerification = z.infer<typeof AiNativeFullVerificationSchema>;
export type AiNativeFullVerificationRecordRequest = z.infer<typeof AiNativeFullVerificationRecordRequestSchema>;
export type AiNativeFullVerificationReceipt = z.infer<typeof AiNativeFullVerificationReceiptSchema>;
// end A3 W2D

// ------------------------------------------------------------------ types

export type AiNativeProbeInterval = z.infer<typeof AiNativeProbeIntervalSchema>;
export type AiNativeProbeWindows = z.infer<typeof AiNativeProbeWindowsSchema>;
export type AiNativeProbeData = z.infer<typeof AiNativeProbeDataSchema>;
export type AiNativeProbePins = z.infer<typeof AiNativeProbePinsSchema>;
export type AiNativeProbeSpec = z.infer<typeof AiNativeProbeSpecSchema>;
export type AiNativeProbeSpecInput = z.infer<typeof AiNativeProbeSpecInputSchema>;
export type AiNativeExperimentOrigin = z.infer<typeof AiNativeExperimentOriginSchema>;
export type AiNativeExperiment = z.infer<typeof AiNativeExperimentSchema>;
export type AiNativePlanAuthor = z.infer<typeof AiNativePlanAuthorSchema>;
export type AiNativePlanMissing = z.infer<typeof AiNativePlanMissingSchema>;
export type AiNativePlanRefusal = z.infer<typeof AiNativePlanRefusalSchema>;
export type AiNativeComparabilityStatus = z.infer<typeof AiNativeComparabilityStatusSchema>;
export type AiNativeComparability = z.infer<typeof AiNativeComparabilitySchema>;
export type AiNativePlanBudget = z.infer<typeof AiNativePlanBudgetSchema>;
export type AiNativePlanNode = z.infer<typeof AiNativePlanNodeSchema>;
export type AiNativePlanRevision = z.infer<typeof AiNativePlanRevisionSchema>;
export type AiNativePlanRevisionHeader = z.infer<typeof AiNativePlanRevisionHeaderSchema>;
export type AiNativeApprovalConsent = z.infer<typeof AiNativeApprovalConsentSchema>;
export type AiNativeApproval = z.infer<typeof AiNativeApprovalSchema>;
export type AiNativeApprovalCreateRequest = z.infer<typeof AiNativeApprovalCreateRequestSchema>;
export type AiNativeRetryClass = z.infer<typeof AiNativeRetryClassSchema>;
export type AiNativeCommandSummary = z.infer<typeof AiNativeCommandSummarySchema>;
export type AiNativeDispatchAttemptKind = z.infer<typeof AiNativeDispatchAttemptKindSchema>;
export type AiNativeDispatchOutcomeKind = z.infer<typeof AiNativeDispatchOutcomeKindSchema>;
export type AiNativeDispatchOutcome = z.infer<typeof AiNativeDispatchOutcomeSchema>;
export type AiNativeDispatchAttempt = z.infer<typeof AiNativeDispatchAttemptSchema>;
export type AiNativeReconcileMethod = z.infer<typeof AiNativeReconcileMethodSchema>;
export type AiNativeReconcileAnswer = z.infer<typeof AiNativeReconcileAnswerSchema>;
export type AiNativeReconcileReceipt = z.infer<typeof AiNativeReconcileReceiptSchema>;
export type AiNativePreflightRefusal = z.infer<typeof AiNativePreflightRefusalSchema>; // A3-D F41
export type AiNativeCommandEvidenceState = z.infer<typeof AiNativeCommandEvidenceStateSchema>;
export type AiNativeCommandObservation = z.infer<typeof AiNativeCommandObservationSchema>;
export type AiNativeCommandRead = z.infer<typeof AiNativeCommandReadSchema>;
export type AiNativeDispatchRequestOutcome = z.infer<typeof AiNativeDispatchRequestOutcomeSchema>;
export type AiNativeApprovalReceipt = z.infer<typeof AiNativeApprovalReceiptSchema>;
export type AiNativeExperimentCreateRequest = z.infer<typeof AiNativeExperimentCreateRequestSchema>;
export type AiNativeExperimentCreateResult = z.infer<typeof AiNativeExperimentCreateResultSchema>;
export type AiNativeExperimentListPage = z.infer<typeof AiNativeExperimentListPageSchema>;
export type AiNativeExperimentDetail = z.infer<typeof AiNativeExperimentDetailSchema>;
export type AiNativePlanCompileRequest = z.infer<typeof AiNativePlanCompileRequestSchema>;
export type AiNativeCommandReconcileRequest = z.infer<typeof AiNativeCommandReconcileRequestSchema>;
export type AiNativeCommandReconcileResult = z.infer<typeof AiNativeCommandReconcileResultSchema>;
export type AiNativeCommandRetryDispatchRequest = z.infer<typeof AiNativeCommandRetryDispatchRequestSchema>;
export type AiNativeCommandRetryDispatchResult = z.infer<typeof AiNativeCommandRetryDispatchResultSchema>;
export type AiNativeExperimentsErrorBody = z.infer<typeof AiNativeExperimentsErrorSchema>;
// S6-B1 types (ANX-06).
export type AiNativeNodeDisposition = z.infer<typeof AiNativeNodeDispositionSchema>;
export type AiNativePlanNodeOperation = z.infer<typeof AiNativePlanNodeOperationSchema>;
export type AiNativeReuseOutcome = z.infer<typeof AiNativeReuseOutcomeSchema>;
export type AiNativeReuseVerification = z.infer<typeof AiNativeReuseVerificationSchema>;
export type AiNativeBatchConfig = z.infer<typeof AiNativeBatchConfigSchema>;
export type AiNativeBatchWindowSet = z.infer<typeof AiNativeBatchWindowSetSchema>;
export type AiNativeBatchDeriveMode = z.infer<typeof AiNativeBatchDeriveModeSchema>;
export type AiNativeBatchDeriveFrom = z.infer<typeof AiNativeBatchDeriveFromSchema>;
export type AiNativeBatchSpec = z.infer<typeof AiNativeBatchSpecSchema>;
export type AiNativeBatchSpecInput = z.infer<typeof AiNativeBatchSpecInputSchema>;
export type AiNativePlanSpec = AiNativeProbeSpec | AiNativeBatchSpec;
export type AiNativeNodeComparability = z.infer<typeof AiNativeNodeComparabilitySchema>;
export type AiNativeBatchComparison = z.infer<typeof AiNativeBatchComparisonSchema>;
export type AiNativeStopPolicy = z.infer<typeof AiNativeStopPolicySchema>;
export type AiNativeRunBudget = z.infer<typeof AiNativeRunBudgetSchema>;
export type AiNativeDispatchControl = z.infer<typeof AiNativeDispatchControlSchema>;
export type AiNativeExperimentTaskStateValue = z.infer<typeof AiNativeExperimentTaskStateSchema>;
export type AiNativeExperimentCounts = z.infer<typeof AiNativeExperimentCountsSchema>;
export type AiNativeNodeView = z.infer<typeof AiNativeNodeViewSchema>;
export type AiNativeNodeAttention = z.infer<typeof AiNativeNodeAttentionSchema>;
export type AiNativeExperimentControlKind = z.infer<typeof AiNativeExperimentControlKindSchema>;
export type AiNativeExperimentControl = z.infer<typeof AiNativeExperimentControlSchema>;
export type AiNativeControlReceipt = z.infer<typeof AiNativeControlReceiptSchema>;
export type AiNativeApprovalRevocation = z.infer<typeof AiNativeApprovalRevocationSchema>;
export type AiNativeRevokeReceipt = z.infer<typeof AiNativeRevokeReceiptSchema>;
export type AiNativePacingDecision = z.infer<typeof AiNativePacingDecisionSchema>;
export type AiNativePacingActiveRun = z.infer<typeof AiNativePacingActiveRunSchema>;
export type AiNativePacingReceipt = z.infer<typeof AiNativePacingReceiptSchema>;
export type AiNativeRunCancelReceipt = z.infer<typeof AiNativeRunCancelReceiptSchema>;
export type AiNativeRunCancelSummary = z.infer<typeof AiNativeRunCancelSummarySchema>;
export type AiNativeDispatchRemainingResult = z.infer<typeof AiNativeDispatchRemainingResultSchema>;
export type AiNativeRemainingPlanRequest = z.infer<typeof AiNativeRemainingPlanRequestSchema>;
export type AiNativeSteer = z.infer<typeof AiNativeSteerSchema>;
export type AiNativePlanSteerRequest = z.infer<typeof AiNativePlanSteerRequestSchema>;
export type AiNativeDispatchRemainingRequest = z.infer<typeof AiNativeDispatchRemainingRequestSchema>;
export type AiNativeExperimentControlRequest = z.infer<typeof AiNativeExperimentControlRequestSchema>;
export type AiNativeApprovalRevokeRequest = z.infer<typeof AiNativeApprovalRevokeRequestSchema>;
export type AiNativeCommandRunCancelRequest = z.infer<typeof AiNativeCommandRunCancelRequestSchema>;
/* S11-B3 (F14-05) */
export type AiNativeRunStatusProjection = z.infer<typeof AiNativeRunStatusProjectionSchema>;
/* S11-B5 (BR-76) */
export type AiNativeBatchContinuationState = z.infer<typeof AiNativeBatchContinuationStateSchema>;
export type AiNativeBatchContinuation = z.infer<typeof AiNativeBatchContinuationSchema>;
export type AiNativeBatchContinuationRequest = z.infer<typeof AiNativeBatchContinuationRequestSchema>;
export type AiNativeBatchContinuationReceipt = z.infer<typeof AiNativeBatchContinuationReceiptSchema>;

// ------------------------------------------------------------------ S12-P2A (QF-04-14, QE-T036, A2 §9.6)

/*
 * The durable batch continuation runner's projection: consent, execution and
 * runner presence are three separate axes (A2 §9.6). Consent ACTIVE never
 * claims the backend is running; only `runner_presence` says whether a runner
 * process is heartbeating. Mapping rules: `runner.logic.ts` header.
 */
export const AiNativeBatchConsentStateSchema = z.enum(["NONE", "ACTIVE", "STOPPED", "EXPIRED", "REVOKED"]);
export const AiNativeBatchExecutionStateSchema = z.enum(["IDLE", "STEPPING", "WAITING_RESOURCE", "WAITING_APPROVAL", "DONE", "FAILED"]);
export const AiNativeBatchRunnerPresenceStateSchema = z.enum(["PRESENT", "ABSENT", "NOT_DEPLOYED"]);
export const AiNativeBatchRunnerDriverSchema = z.enum(["BACKEND_RUNNER", "PAGE_FALLBACK", "NONE"]);
export const AiNativeBatchRunnerStepOutcomeSchema = z.enum(["STEPPED", "REPLAYED", "DEFERRED", "HELD", "STOPPED", "DONE", "REFUSED", "ACTOR_INELIGIBLE", "LEASE_LOST"]);
export const AiNativeBatchRunnerPresenceSchema = z.object({
  state: AiNativeBatchRunnerPresenceStateSchema,
  /** The newest heartbeat of a live runner (PRESENT, or ABSENT when stale); null when NOT_DEPLOYED or never seen. */
  heartbeat_at_utc_ms: UtcMsSchema.nullable(),
  /** NOT_DEPLOYED: RUNNER_FLAGS_OFF / RUNNER_DEPENDENCY_REQUIRED / RUNNER_ACTOR_RESOLVER_ABSENT; ABSENT: RUNNER_HEARTBEAT_STALE / RUNNER_NEVER_SEEN; null when PRESENT. */
  reason_code: z.string().min(1).max(160).nullable(),
}).strict();
export const AiNativeBatchRunnerLastStepSchema = z.object({
  at_utc_ms: UtcMsSchema,
  outcome: AiNativeBatchRunnerStepOutcomeSchema,
  reason_code: z.string().min(1).max(160).nullable(),
  node_id: AiNativePlanNodeIdSchema.nullable(),
}).strict();
export const AiNativeBatchRunnerStatusSchema = z.object({
  schema_version: z.literal("ai_native.batch_runner_status.v1"),
  experiment_id: AiNativeExperimentIdSchema,
  /** The S11-B5 continuation of the head, unchanged; null when the head is absent or not a batch. */
  continuation: AiNativeBatchContinuationSchema.nullable(),
  consent_state: AiNativeBatchConsentStateSchema,
  consent_reason_code: z.string().min(1).max(160).nullable(),
  execution_state: AiNativeBatchExecutionStateSchema,
  execution_reason_code: z.string().min(1).max(160).nullable(),
  runner_presence: AiNativeBatchRunnerPresenceSchema,
  /** BACKEND_RUNNER: the runner steps (page must not); PAGE_FALLBACK: only a page that holds the session can step (not durable); NONE: nothing to step. */
  driver: AiNativeBatchRunnerDriverSchema,
  /** The runner's last attempt on this continuation, or null. */
  last_step: AiNativeBatchRunnerLastStepSchema.nullable(),
  as_of_utc_ms: UtcMsSchema,
}).strict();
export const AiNativeExperimentContinuationRunnerGetV1RequestSchema = z.object({}).strict();
export const AiNativeExperimentContinuationRunnerGetV1ResponseSchema = AiNativeBatchRunnerStatusSchema;
export type AiNativeBatchConsentState = z.infer<typeof AiNativeBatchConsentStateSchema>;
export type AiNativeBatchExecutionState = z.infer<typeof AiNativeBatchExecutionStateSchema>;
export type AiNativeBatchRunnerPresence = z.infer<typeof AiNativeBatchRunnerPresenceSchema>;
export type AiNativeBatchRunnerStatus = z.infer<typeof AiNativeBatchRunnerStatusSchema>;
// end S12-P2A
