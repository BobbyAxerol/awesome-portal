/**
 * S4-B2 · previews, Check candidate, Register DRAFT and the sources picker
 * (S4_COMMON DX-119…DX-125, DX-129, frozen contract routes 12–19; guide v1.1
 * `G:408-430`, `G:988-993`, `G:1081-1093`, `G:1331-1343`; status PROPOSED,
 * baseline 7818d563).
 *
 * The zod schemas mirror the `ai-native-session` OpenAPI components of the
 * same names one to one; the shared ids, effect classes, error codes, axes
 * and the `PREVIEW_RECEIPT` card body live in `session.contract.ts` (owner
 * S4-B1, DX-S4-B1-1: the card is re-exported here, never redefined). The
 * worker job document `AiNativePreviewJobSchema` mirrors
 * `packages/contracts/ai-native/preview/job.schema.json`; the artifact rows
 * mirror `result-artifacts.schema.json` (`test/ai-native-authoring.spec.ts`
 * checks both agree on the published samples).
 *
 * What these shapes never do: let the browser choose an id, a seq, a digest,
 * an upstream receipt or a lifecycle state; carry a metric, a link or a
 * QuantBT result (HF-V1-21: every preview is "Preview — not a QuantBT
 * result"); describe a warmup bar as 0 (it is `null` + `WARMUP`); mint an
 * upstream id (`rasrc…`, `rgate…`, `av_…` are carried verbatim); or claim an
 * activation (registration is DRAFT only, `activation: NOT_REQUESTED`).
 */

import { z } from "zod";

import {
  AI_NATIVE_ANALYSIS_LIMITS,
  AI_NATIVE_PREVIEW_LABEL,
  AiNativeAnalysisAttemptIdSchema,
  AiNativeAnalysisEnforcementSchema,
  AiNativeAnalysisIdSchema,
  AiNativeAnalysisUsageSchema,
  AiNativeAnyPreviewIdSchema,
  AiNativeBarsCursorSchema,
  AiNativeDecimalStringSchema,
  AiNativeDigestSchema,
  AiNativeDraftIdSchema,
  AiNativeDraftRevisionIdSchema,
  /* S11-B1 (BR-61) */ AiNativeDraftValidationAxisSchema,
  AiNativeIdempotencyKeySchema,
  AiNativeMarketBindingIdSchema,
  AiNativePreviewIdSchema,
  AiNativePreviewModeSchema,
  AiNativePreviewReceiptCardSchema,
  AiNativePreviewStatusSchema,
  AiNativeProposalIdSchema,
  AiNativeReasonCodeSchema,
  AiNativeRegistrationIdSchema,
  AiNativeSessionIdSchema,
  AiNativeValidationIdSchema,
  AiNativeWorkspaceIdSchema,
} from "../session.contract";
import { AiNativeAlphaVersionIdSchema, AiNativeDraftAlphaIdSchema, AiNativeDraftSchema, AiNativeHelperArgSchema } from "../drafts/drafts.contract";

/** DX-S4-B1-1: the card body is owned by `session.contract.ts`; this module re-exports it. */
export { AiNativePreviewReceiptCardSchema, AI_NATIVE_PREVIEW_LABEL };
export type { AiNativePreviewReceiptCard } from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const MAX_SAFE_PIN = Number.MAX_SAFE_INTEGER;
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const PageCursorSchema = z.string().min(1).max(512);
const EtagSchema = z.string().min(1).max(160);

/** DX-119…DX-121 bounds, shared by the services, the job document and the tests. */
export const AI_NATIVE_PREVIEW_LIMITS = Object.freeze({
  pinsMax: 12,
  windowBarsMax: 2_048,
  leadInBarsMax: 4_096,
  rowsMax: 6_144,
  sourceBytesMax: 262_144,
  pointsPageMax: AI_NATIVE_ANALYSIS_LIMITS.inlineRowsMax,
  previewPageMax: 50,
  e2PerValidationMax: 3,
});

/** The internal S3 analysis kind and definition of a preview job (DX-119; never a public analysis kind). */
export const AI_NATIVE_PREVIEW_ANALYSIS_KIND = "ALPHA_PREVIEW" as const;
export const AI_NATIVE_PREVIEW_DEFINITION_VERSION = "alpha_preview.v1" as const;
export const AI_NATIVE_PREVIEW_SUBJECT = "ai_native.preview.v1" as const;
export const AI_NATIVE_PREVIEW_JOB_SCHEMA_VERSION = "ai_native.preview_job.v1" as const;
/** The only runtime pack a V1 preview runs (HF-V11-13); anything else is refused naming its pack. */
export const AI_NATIVE_PREVIEW_SOURCE_PACK = "research.alpha-source.v1" as const;
export const AI_NATIVE_PREVIEW_OUTPUT_PACK = "research.imported-signal-notional-output.v1" as const;

// ---------------------------------------------------------------- preview spec

const PinNameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/);

/**
 * One pin value on the HTTP surface: an integer, a string, or a real number
 * carried as `{ decimal }` (the module keeps no float on the wire; DX-S4-B2-5).
 * The job builder sends `{ decimal }` to the worker as the JSON number it
 * spells, so the entrypoint receives a float, never a string.
 */
export const AiNativePreviewPinValueSchema = z.union([
  z.number().int().min(-MAX_SAFE_PIN).max(MAX_SAFE_PIN),
  z.string().max(256),
  z.object({ decimal: AiNativeDecimalStringSchema }).strict(),
]);

/** Entrypoint pins (`research_child.py:1110`: at most 12); names are Python identifiers, values verbatim. */
export const AiNativePreviewPinsSchema = z.record(PinNameSchema, AiNativePreviewPinValueSchema)
  .refine((value) => Object.keys(value).length <= AI_NATIVE_PREVIEW_LIMITS.pinsMax, "at most 12 pins");

/** What a request may carry as pins: the count is checked by the service (422 `PREVIEW_PINS_INVALID`), the grammar here. */
export const AiNativePreviewPinsInputSchema = z.record(PinNameSchema, AiNativePreviewPinValueSchema)
  .refine((value) => Object.keys(value).length <= 64, "at most 64 names");

/** The worker form of pins (job.schema.json `Pins`): `{ decimal }` becomes the JSON number it spells. */
export const AiNativePreviewJobPinsSchema = z.record(PinNameSchema, z.union([z.number().finite(), z.string().max(256)]))
  .refine((value) => Object.keys(value).length <= AI_NATIVE_PREVIEW_LIMITS.pinsMax, "at most 12 pins");

export function jobPinsOf(pins: Readonly<Record<string, z.infer<typeof AiNativePreviewPinValueSchema>>>): Record<string, number | string> {
  return Object.fromEntries(Object.entries(pins).map(([name, value]) => [name, typeof value === "object" ? Number(value.decimal) : value]));
}

/**
 * One evaluated window of a pinned MARKET binding: `max_bars` evaluated bars
 * from `cursor_from` (the binding start when null) plus up to `lead_in_bars`
 * bars before it for the warmup; gaps are carried, never filled (DX-121).
 */
export const AiNativePreviewWindowSchema = z.object({
  cursor_from: AiNativeBarsCursorSchema.nullable(),
  max_bars: z.number().int().min(1).max(AI_NATIVE_PREVIEW_LIMITS.windowBarsMax),
  lead_in_bars: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.leadInBarsMax),
}).strict();

/** PREFIX_INVARIANCE (T077): bars at or after `cutoff_index` (an index into the evaluated window) are perturbed with `seed`. */
export const AiNativePreviewPerturbationSchema = z.object({
  cutoff_index: z.number().int().min(1).max(AI_NATIVE_PREVIEW_LIMITS.windowBarsMax - 1),
  seed: z.number().int().min(0).max(2_147_483_647),
}).strict();

/** What a request names as the source; the server resolves the digest. */
export const AiNativePreviewTargetRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("WORKSPACE_REVISION"), revision_id: AiNativeDraftRevisionIdSchema }).strict(),
  z.object({ kind: z.literal("PROPOSAL"), proposal_id: AiNativeProposalIdSchema }).strict(),
]);

/** The resolved source of a preview: a revision of the draft, or the open proposal's candidate bytes. */
export const AiNativePreviewTargetRefSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("WORKSPACE_REVISION"), draft_id: AiNativeDraftIdSchema, revision_id: AiNativeDraftRevisionIdSchema, digest: AiNativeDigestSchema }).strict(),
  z.object({ kind: z.literal("PROPOSAL"), proposal_id: AiNativeProposalIdSchema, candidate_digest: AiNativeDigestSchema }).strict(),
]);

export const AiNativePreviewBaselineRefSchema = z.object({
  kind: z.literal("WORKSPACE_REVISION"),
  draft_id: AiNativeDraftIdSchema,
  revision_id: AiNativeDraftRevisionIdSchema,
  digest: AiNativeDigestSchema,
}).strict();

/** The spec as the server resolved and stored it (immutable). */
export const AiNativePreviewSpecSchema = z.object({
  target: AiNativePreviewTargetRefSchema,
  mode: AiNativePreviewModeSchema,
  baseline: AiNativePreviewBaselineRefSchema.nullable(),
  pins: AiNativePreviewPinsSchema,
  baseline_pins: AiNativePreviewPinsSchema.nullable(),
  binding_ref: AiNativeMarketBindingIdSchema,
  window: AiNativePreviewWindowSchema,
  second_window: AiNativePreviewWindowSchema.nullable(),
  perturbation: AiNativePreviewPerturbationSchema.nullable(),
  seed: z.number().int().min(0).max(2_147_483_647).nullable(),
  plot_binding_digest: AiNativeDigestSchema,
}).strict();

type ModeShape = {
  mode: z.infer<typeof AiNativePreviewModeSchema>;
  baseline_revision_id?: string | null;
  second_window?: unknown;
  perturbation?: { cutoff_index: number } | null;
  window: { max_bars: number };
};

/** Mode rules shared by the preview and the E2 requests (DX-123). */
export function previewModeRules(value: ModeShape, context: z.RefinementCtx): void {
  const issue = (path: string, message: string) => context.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  const second = value.second_window !== undefined && value.second_window !== null;
  const perturbation = value.perturbation !== undefined && value.perturbation !== null;
  const baseline = value.baseline_revision_id !== undefined && value.baseline_revision_id !== null;
  if ((value.mode === "OVERLAP") !== second) issue("second_window", "OVERLAP takes a second window and only OVERLAP does");
  if ((value.mode === "PREFIX_INVARIANCE") !== perturbation) issue("perturbation", "PREFIX_INVARIANCE takes a perturbation and only it does");
  if (value.mode === "REFACTOR_PARITY" && !baseline) issue("baseline_revision_id", "REFACTOR_PARITY compares a baseline revision");
  if ((value.mode === "OVERLAP" || value.mode === "PREFIX_INVARIANCE") && baseline) issue("baseline_revision_id", "this mode compares the candidate with itself");
  if (perturbation && value.perturbation!.cutoff_index >= value.window.max_bars) issue("perturbation", "the cutoff falls inside the evaluated window");
}

/** The request fields of a preview, shared by route 12 and the `preview.request` tool arguments. */
export const AI_NATIVE_PREVIEW_REQUEST_FIELDS = {
  target: AiNativePreviewTargetRequestSchema,
  mode: AiNativePreviewModeSchema,
  pins: AiNativePreviewPinsInputSchema,
  baseline_revision_id: AiNativeDraftRevisionIdSchema.optional(),
  baseline_pins: AiNativePreviewPinsInputSchema.optional(),
  binding_ref: AiNativeMarketBindingIdSchema,
  window: AiNativePreviewWindowSchema,
  second_window: AiNativePreviewWindowSchema.optional(),
  perturbation: AiNativePreviewPerturbationSchema.optional(),
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
};

/** `POST previews` (route 12). */
export const AiNativePreviewCreateRequestSchema = z.object({
  draft_id: AiNativeDraftIdSchema,
  session_id: AiNativeSessionIdSchema.optional(),
  ...AI_NATIVE_PREVIEW_REQUEST_FIELDS,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict().superRefine(previewModeRules);

// ---------------------------------------------------------- preview read model

export const AiNativePreviewPointSchema = z.object({
  t_open_utc_ms: UtcMsSchema,
  /** Row index into the job window's rows (lead-in rows first). */
  index: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax - 1),
  /** `repr(float)` verbatim, or null while the bar is in warmup (never 0, `G:1305`). */
  value: AiNativeDecimalStringSchema.nullable(),
  state: z.enum(["VALUE", "WARMUP"]),
  history_spans_gap: z.boolean().nullable(),
}).strict().superRefine((value, context) => {
  if ((value.state === "WARMUP") !== (value.value === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["value"], message: "a warmup bar has no value; a value bar has one" });
  }
  if ((value.state === "WARMUP") !== (value.history_spans_gap === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["history_spans_gap"], message: "a warmup bar carries no gap flag; a value bar carries one" });
  }
});

/* A3 U-R6 (BR-51): + HELPER, one helper layer of the CANDIDATE named by `layer_id`. */
export const AiNativePreviewSeriesRoleSchema = z.enum(["CANDIDATE", "BASELINE", "SECOND_WINDOW", "PERTURBED", "HELPER"]);

export const AiNativePreviewSeriesSchema = z.object({
  role: AiNativePreviewSeriesRoleSchema,
  /** A3 U-R6: the binding layer a HELPER series plots (absent for every other role). */
  layer_id: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/).optional(),
  /** READY rows; NOT_PERSISTED (worker or cap); NOT_COMPUTED (no terminal result yet, or the attempt failed). */
  state: z.enum(["READY", "NOT_PERSISTED", "NOT_COMPUTED"]),
  points_page: z.object({
    points: z.array(AiNativePreviewPointSchema).max(AI_NATIVE_PREVIEW_LIMITS.pointsPageMax),
    offset: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax),
    rows_count: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax).nullable(),
    next_cursor: PageCursorSchema.nullable(),
    coverage: z.enum(["COMPLETE", "PARTIAL"]),
  }).strict(),
}).strict();

/** One E2 receipt (DX-123): exact tolerance, scope, compared / differing bars and what it does not cover. */
export const AiNativePreviewE2Schema = z.object({
  mode: z.enum(["OVERLAP", "PREFIX_INVARIANCE", "REFACTOR_PARITY"]),
  scope: z.string().min(1).max(4_000),
  compared_bars: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax),
  differing_bars: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax),
  warmup_excluded: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax),
  first_difference: z.object({
    index: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax - 1),
    t_open_utc_ms: UtcMsSchema,
    a: z.string().max(64).nullable(),
    b: z.string().max(64).nullable(),
  }).strict().nullable(),
  tolerance: z.literal("exact"),
  inputs_identical: z.boolean().nullable(),
  changed_after_cutoff: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax).nullable(),
  property: z.string().min(1).max(1_000).nullable(),
  not_covered: z.array(z.string().min(1).max(400)).max(16),
}).strict();

export const AiNativePreviewLoaderSchema = z.object({
  strategy: z.enum(["RESEARCH_CHILD", "DEFINITION_FILE"]).nullable(),
  files: z.array(z.object({ path: z.string().min(1).max(300), sha256: AiNativeDigestSchema }).strict()).max(8),
  python: z.string().min(1).max(32).nullable(),
}).strict();

export const AiNativePreviewSchema = z.object({
  schema_version: z.literal("ai_native.preview.v1"),
  preview_id: AiNativeAnyPreviewIdSchema,
  draft_id: AiNativeDraftIdSchema,
  session_id: AiNativeSessionIdSchema.nullable(),
  origin: z.enum(["USER", "AGENT", "VALIDATION"]),
  request_seq: z.number().int().min(1).max(1_000_000),
  mode: AiNativePreviewModeSchema,
  spec: AiNativePreviewSpecSchema,
  source_digest: AiNativeDigestSchema,
  baseline_digest: AiNativeDigestSchema.nullable(),
  pins_digest: AiNativeDigestSchema,
  analysis_id: AiNativeAnalysisIdSchema.nullable(),
  attempt_id: AiNativeAnalysisAttemptIdSchema.nullable(),
  reused_from_preview_id: AiNativeAnyPreviewIdSchema.nullable(),
  status: AiNativePreviewStatusSchema,
  terminal_reason: AiNativeReasonCodeSchema.nullable(),
  current: z.boolean(),
  queue_position: z.number().int().min(1).max(10_000).nullable(),
  /** The ALPHA_CONTRACT the loader read, verbatim (null until a terminal result carries it). */
  contract: z.record(z.unknown()).nullable(),
  loader: AiNativePreviewLoaderSchema.nullable(),
  series: z.array(AiNativePreviewSeriesSchema).max(4),
  e2: AiNativePreviewE2Schema.nullable(),
  failure: z.object({ code: AiNativeReasonCodeSchema, message: z.string().min(1).max(500) }).strict().nullable(),
  usage: AiNativeAnalysisUsageSchema.nullable(),
  enforcement: AiNativeAnalysisEnforcementSchema.nullable(),
  label: z.literal(AI_NATIVE_PREVIEW_LABEL),
  created_at_utc_ms: UtcMsSchema,
  updated_at_utc_ms: UtcMsSchema,
  etag: EtagSchema,
}).strict();

export const AiNativePreviewSummarySchema = z.object({
  preview_id: AiNativeAnyPreviewIdSchema,
  mode: AiNativePreviewModeSchema,
  request_seq: z.number().int().min(1).max(1_000_000),
  status: AiNativePreviewStatusSchema,
  current: z.boolean(),
  target: AiNativePreviewTargetRefSchema,
  source_digest: AiNativeDigestSchema,
  reused_from_preview_id: AiNativeAnyPreviewIdSchema.nullable(),
  label: z.literal(AI_NATIVE_PREVIEW_LABEL),
  created_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativePreviewListPageSchema = z.object({
  schema_version: z.literal("ai_native.preview_list.v1"),
  draft_id: AiNativeDraftIdSchema,
  mode: AiNativePreviewModeSchema.nullable(),
  items: z.array(AiNativePreviewSummarySchema).max(AI_NATIVE_PREVIEW_LIMITS.previewPageMax),
  /** DX-122: the TARGET preview the chart shows, and the newer TARGET request still queued or running. */
  current_preview_id: AiNativePreviewIdSchema.nullable(),
  running_preview_id: AiNativePreviewIdSchema.nullable(),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: PageCursorSchema.nullable(),
  etag: EtagSchema,
}).strict();

// ---------------------------------------------------------------- validations

/** One E2 test a Check candidate enqueues on the validated revision (DX-124). */
export const AiNativeValidationE2RequestSchema = z.object({
  mode: z.enum(["OVERLAP", "PREFIX_INVARIANCE", "REFACTOR_PARITY"]),
  pins: AiNativePreviewPinsInputSchema,
  baseline_revision_id: AiNativeDraftRevisionIdSchema.optional(),
  baseline_pins: AiNativePreviewPinsInputSchema.optional(),
  binding_ref: AiNativeMarketBindingIdSchema,
  window: AiNativePreviewWindowSchema,
  second_window: AiNativePreviewWindowSchema.optional(),
  perturbation: AiNativePreviewPerturbationSchema.optional(),
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
}).strict().superRefine(previewModeRules);

/** `POST authoring/validations` (route 15). */
export const AiNativeValidationCreateRequestSchema = z.object({
  draft_id: AiNativeDraftIdSchema,
  revision_id: AiNativeDraftRevisionIdSchema,
  expected_source_digest: AiNativeDigestSchema,
  session_id: AiNativeSessionIdSchema.optional(),
  e2: z.array(AiNativeValidationE2RequestSchema).max(AI_NATIVE_PREVIEW_LIMITS.e2PerValidationMax).optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

/** `research.alpha-source.v1` as upstream answered (`alpha-import.contract.ts:139-147`); unknown fields kept. */
export const AiNativeUpstreamParseSchema = z.object({
  schema_version: z.literal("research.alpha-source.v1"),
  source_file_ref: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$/),
  source_digest: z.string().regex(/^[0-9a-f]{64}$/),
  analysis_digest: z.string().regex(/^[0-9a-f]{64}$/),
  parse_ok: z.boolean(),
  expires_at_utc_ms: UtcMsSchema,
  mirror: z.array(z.unknown()).max(16),
}).passthrough();

export const AiNativeUpstreamGateSchema = z.object({
  n: z.number().int().min(1).max(7),
  name: z.string().min(1).max(64),
  state: z.enum(["PASS", "FAIL", "SKIPPED"]),
  message: z.string().max(1_000),
}).passthrough();

/** `research.alpha-import-gates.v1` as upstream answered (`alpha-import.contract.ts:149-159`), ordered gates verbatim. */
export const AiNativeUpstreamGatesSchema = z.object({
  schema_version: z.literal("research.alpha-import-gates.v1"),
  gate_receipt_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$/),
  source_file_ref: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$/),
  source_digest: z.string().regex(/^[0-9a-f]{64}$/),
  analysis_digest: z.string().regex(/^[0-9a-f]{64}$/),
  gates: z.array(AiNativeUpstreamGateSchema).max(7),
  all_pass: z.boolean(),
  expires_at_utc_ms: UtcMsSchema,
  static_scan_disclosure: z.string().min(1).max(200),
}).passthrough();

export const AiNativeValidationOutcomeSchema = z.enum(["PASS", "FAIL", "PARSE_FAILED", "REGISTERED_BYTES"]);

export const AiNativeValidationSchema = z.object({
  schema_version: z.literal("ai_native.validation.v1"),
  validation_id: AiNativeValidationIdSchema,
  draft_id: AiNativeDraftIdSchema,
  revision_id: AiNativeDraftRevisionIdSchema,
  source_digest: AiNativeDigestSchema,
  outcome: AiNativeValidationOutcomeSchema,
  /** The one sentence the UI prints (Q-08: the short form for registered bytes, DX-S4-B2-3). */
  statement: z.string().min(1).max(500),
  upstream_parse: AiNativeUpstreamParseSchema.nullable(),
  upstream_gates: AiNativeUpstreamGatesSchema.nullable(),
  registry_match: z.object({ alpha_version_id: AiNativeAlphaVersionIdSchema }).strict().nullable(),
  e2_preview_ids: z.array(AiNativeAnyPreviewIdSchema).max(AI_NATIVE_PREVIEW_LIMITS.e2PerValidationMax),
  expires_at_utc_ms: UtcMsSchema.nullable(),
  /** Derived at read: the upstream source TTL has passed (re-check re-parses the same bytes, 03-A16). */
  expired: z.boolean(),
  created_at_utc_ms: UtcMsSchema,
  etag: EtagSchema,
}).strict();

/**
 * S11-B1 (BR-61, F7-17): `GET authoring/validations?draft_id&revision_id`,
 * the latest Check candidate record of one revision (the head when no
 * revision is named), bound to that revision's exact bytes. `validation` is
 * the newest record on these bytes (FAIL and EXPIRED included, read again
 * after a reload); `other_bytes` is the newest record of this draft on other
 * bytes, carried as a fact (the reason the axis is STALE), never as valid for
 * this source. `axis` uses the snapshot's derivation.
 */
export const AiNativeValidationLatestSchema = z.object({
  schema_version: z.literal("ai_native.validation_latest.v1"),
  draft_id: AiNativeDraftIdSchema,
  revision_id: AiNativeDraftRevisionIdSchema,
  source_digest: AiNativeDigestSchema,
  axis: AiNativeDraftValidationAxisSchema,
  validation: AiNativeValidationSchema.nullable(),
  other_bytes: z.object({
    validation_id: AiNativeValidationIdSchema,
    revision_id: AiNativeDraftRevisionIdSchema,
    source_digest: AiNativeDigestSchema,
    outcome: AiNativeValidationOutcomeSchema,
    created_at_utc_ms: UtcMsSchema,
  }).strict().nullable(),
  as_of_utc_ms: UtcMsSchema,
  etag: EtagSchema,
}).strict().superRefine((value, context) => {
  if (value.validation !== null && value.validation.source_digest !== value.source_digest) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["validation"], message: "the record is on the revision's own bytes" });
  }
  if (value.other_bytes !== null && value.other_bytes.source_digest === value.source_digest) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["other_bytes"], message: "other_bytes names other bytes only" });
  }
});

// -------------------------------------------------------------- registrations

/** `POST authoring/registrations` (route 17). */
export const AiNativeRegistrationCreateRequestSchema = z.object({
  validation_id: AiNativeValidationIdSchema,
  alpha_id: AiNativeDraftAlphaIdSchema.optional(),
  /** The digest the review card showed (`G:428`); must equal the validated digest. */
  acknowledged_source_digest: AiNativeDigestSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

/** `research.alpha-registration.v1` as upstream answered (`alpha-import.service.ts:196-210`); unknown fields kept. */
export const AiNativeUpstreamRegistrationSchema = z.object({
  schema_version: z.literal("research.alpha-registration.v1"),
  alpha_id: z.string().min(1).max(200),
  alpha_version_id: z.string().min(1).max(200),
  version_label: z.string().min(1).max(200),
  source_digest: z.string().regex(/^[0-9a-f]{64}$/),
  lifecycle_state: z.literal("DRAFT"),
  replayed: z.boolean(),
}).passthrough();

export const AiNativeRegistrationReceiptSchema = z.object({
  schema_version: z.literal("ai_native.registration.v1"),
  registration_id: AiNativeRegistrationIdSchema,
  mode: z.enum(["NEW", "REUSED_EXISTING"]),
  alpha_id: AiNativeDraftAlphaIdSchema,
  alpha_version_id: AiNativeAlphaVersionIdSchema,
  version_label: z.string().min(1).max(200).nullable(),
  /** NEW is always DRAFT; a reused version reports the lifecycle upstream lists (DX-S4-B2-4). */
  lifecycle_state: z.enum(["DRAFT", "ACTIVE", "SUPERSEDED", "ABANDONED", "ARCHIVED", "RETIRED"]),
  activation: z.literal("NOT_REQUESTED"),
  source_digest: AiNativeDigestSchema,
  validation_id: AiNativeValidationIdSchema,
  gate_receipt_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$/).nullable(),
  draft_id: AiNativeDraftIdSchema,
  revision_id: AiNativeDraftRevisionIdSchema,
  replayed: z.boolean(),
  /** True when a retry found the bytes already registered upstream (crash after the upstream commit, DX-125). */
  recovered: z.boolean(),
  upstream: AiNativeUpstreamRegistrationSchema.nullable(),
  registered_at_utc_ms: UtcMsSchema,
}).strict().superRefine((value, context) => {
  if ((value.mode === "NEW") !== (value.upstream !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["upstream"], message: "a NEW registration carries the upstream response; a reuse carries none" });
  }
  if (value.mode === "NEW" && value.lifecycle_state !== "DRAFT") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["lifecycle_state"], message: "a new registration is DRAFT" });
  }
});

// -------------------------------------------------------------------- sources

/** DX-129: two sections never merged; the registered section keeps upstream entries verbatim or says why it is absent. */
export const AiNativeAuthoringSourcesSchema = z.object({
  schema_version: z.literal("ai_native.authoring_sources.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  registered: z.object({
    availability: z.enum(["AVAILABLE", "UNAVAILABLE"]),
    entries: z.array(z.record(z.unknown())).max(200),
    total: z.number().int().min(0).max(MAX_SAFE).nullable(),
    next_cursor: z.string().min(1).max(4_096).nullable(),
    absence: z.object({ code: AiNativeReasonCodeSchema, native_code: AiNativeReasonCodeSchema.nullable(), message: z.string().min(1).max(500) }).strict().nullable(),
  }).strict(),
  drafts: z.object({
    entries: z.array(AiNativeDraftSchema).max(50),
    next_cursor: PageCursorSchema.nullable(),
  }).strict(),
  as_of_utc_ms: UtcMsSchema,
  etag: EtagSchema,
}).strict();

// --------------------------------------------------------- operation schemas

export const AiNativePreviewCreateV1RequestSchema = AiNativePreviewCreateRequestSchema;
export const AiNativePreviewCreateV1ResponseSchema = AiNativePreviewSchema;
export const AiNativePreviewGetV1RequestSchema = z.object({ points_cursor: PageCursorSchema.optional() }).strict();
export const AiNativePreviewGetV1ResponseSchema = AiNativePreviewSchema;
export const AiNativePreviewListV1RequestSchema = z.object({ mode: AiNativePreviewModeSchema.optional(), cursor: PageCursorSchema.optional() }).strict();
export const AiNativePreviewListV1ResponseSchema = AiNativePreviewListPageSchema;
export const AiNativeAuthoringValidationCreateV1RequestSchema = AiNativeValidationCreateRequestSchema;
export const AiNativeAuthoringValidationCreateV1ResponseSchema = AiNativeValidationSchema;
export const AiNativeAuthoringValidationGetV1RequestSchema = z.object({}).strict();
export const AiNativeAuthoringValidationGetV1ResponseSchema = AiNativeValidationSchema;
/* S11-B1 (BR-61): `GET authoring/validations?draft_id&revision_id`. */
export const AiNativeAuthoringValidationLatestGetV1RequestSchema = z.object({
  draft_id: AiNativeDraftIdSchema,
  revision_id: AiNativeDraftRevisionIdSchema.optional(),
}).strict();
export const AiNativeAuthoringValidationLatestGetV1ResponseSchema = AiNativeValidationLatestSchema;
export const AiNativeAuthoringRegistrationCreateV1RequestSchema = AiNativeRegistrationCreateRequestSchema;
export const AiNativeAuthoringRegistrationCreateV1ResponseSchema = AiNativeRegistrationReceiptSchema;
export const AiNativeAuthoringRegistrationGetV1RequestSchema = z.object({}).strict();
export const AiNativeAuthoringRegistrationGetV1ResponseSchema = AiNativeRegistrationReceiptSchema;
export const AiNativeAuthoringSourcesListV1RequestSchema = z.object({
  registered_cursor: z.string().min(1).max(4_096).optional(),
  drafts_cursor: PageCursorSchema.optional(),
  alpha_id: AiNativeDraftAlphaIdSchema.optional(),
}).strict();
export const AiNativeAuthoringSourcesListV1ResponseSchema = AiNativeAuthoringSourcesSchema;

// ------------------------------------------------- worker job + artifact rows

const JobDecimalSchema = AiNativeDecimalStringSchema;
const JobWorkspaceIdSchema = AiNativeWorkspaceIdSchema;

export const AiNativePreviewJobRowSchema = z.object({
  t_open_utc_ms: UtcMsSchema,
  open: JobDecimalSchema,
  high: JobDecimalSchema,
  low: JobDecimalSchema,
  close: JobDecimalSchema,
  volume: JobDecimalSchema,
}).strict();

export const AiNativePreviewJobWindowSchema = z.object({
  binding_ref: AiNativeMarketBindingIdSchema,
  source_kind: z.enum(["VENUE", "FIXTURE", "DATASET"]), // A3 U-R5
  interval_ms: z.number().int().min(1_000).max(604_800_000),
  rows: z.array(AiNativePreviewJobRowSchema).min(1).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax),
  gaps: z.array(z.object({
    start_inclusive_utc_ms: UtcMsSchema,
    end_exclusive_utc_ms: UtcMsSchema,
    missing_bars: z.number().int().min(1).max(10_000_000),
  }).strict()).max(4_096),
  lead_in_count: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.leadInBarsMax),
  evaluation_count: z.number().int().min(1).max(AI_NATIVE_PREVIEW_LIMITS.windowBarsMax),
  /** sha256 of the canonical JSON of `rows`. */
  digest: AiNativeDigestSchema,
  as_of_utc_ms: UtcMsSchema,
}).strict();

export const AiNativePreviewJobTargetSchema = z.object({
  role: z.enum(["CANDIDATE", "BASELINE"]),
  source_digest: AiNativeDigestSchema,
  source_text: z.string().min(1).max(AI_NATIVE_PREVIEW_LIMITS.sourceBytesMax),
  expected_entrypoint: z.null(),
  pins: AiNativePreviewJobPinsSchema,
  /* A3 U-R6 (BR-51): the CANDIDATE's helper layers, proven against the source by the worker (job.schema.json `HelperBinding`). */
  helpers: z.array(z.object({
    layer_id: z.string().regex(/^[a-z][a-z0-9_]{0,24}$/), // helper_<layer_id> is the artifact key (≤ 32)
    symbol: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}(\.[A-Za-z_][A-Za-z0-9_]{0,63})?$/),
    args: z.array(AiNativeHelperArgSchema).max(8),
  }).strict()).max(7).optional(),
}).strict();

export const AiNativePreviewJobBudgetSchema = z.object({
  cpu_ms: z.number().int().min(1).max(AI_NATIVE_ANALYSIS_LIMITS.cpuMs),
  wall_ms: z.number().int().min(1).max(AI_NATIVE_ANALYSIS_LIMITS.wallMs),
  memory_bytes: z.number().int().min(1_048_576).max(AI_NATIVE_ANALYSIS_LIMITS.memoryBytes),
  output_bytes: z.number().int().min(1).max(AI_NATIVE_ANALYSIS_LIMITS.outputBytes),
  inline_rows_max: z.number().int().min(1).max(AI_NATIVE_ANALYSIS_LIMITS.inlineRowsMax),
  inline_bytes_max: z.number().int().min(1).max(AI_NATIVE_ANALYSIS_LIMITS.inlineBytesMax),
  stdout_bytes: z.number().int().min(0).max(AI_NATIVE_ANALYSIS_LIMITS.tailChars),
  stderr_bytes: z.number().int().min(0).max(AI_NATIVE_ANALYSIS_LIMITS.tailChars),
}).strict();

/** `ai_native.preview_job.v1` (mirror of `packages/contracts/ai-native/preview/job.schema.json`). */
export const AiNativePreviewJobSchema = z.object({
  schema_version: z.literal(AI_NATIVE_PREVIEW_JOB_SCHEMA_VERSION),
  preview_id: AiNativeAnyPreviewIdSchema,
  analysis_id: AiNativeAnalysisIdSchema,
  attempt_id: AiNativeAnalysisAttemptIdSchema,
  attempt_ordinal: z.number().int().min(1).max(1_000),
  fencing_token: z.number().int().min(1).max(2_147_483_647),
  workspace_id: JobWorkspaceIdSchema,
  mode: AiNativePreviewModeSchema,
  targets: z.array(AiNativePreviewJobTargetSchema).min(1).max(2),
  bars: AiNativePreviewJobWindowSchema,
  second_window: AiNativePreviewJobWindowSchema.nullable().optional(),
  perturbation: z.object({
    cutoff_index: z.number().int().min(1).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax),
    seed: z.number().int().min(0).max(2_147_483_647),
  }).strict().nullable().optional(),
  seed: z.number().int().min(0).max(2_147_483_647).nullable(),
  budget: AiNativePreviewJobBudgetSchema,
  loader: z.object({
    preferred: z.enum(["RESEARCH_CHILD", "DEFINITION_FILE"]),
    allow_definition_file: z.boolean(),
  }).strict(),
  issued_at_utc_ms: UtcMsSchema,
}).strict();

/** `result-artifacts.schema.json` row shapes. */
export const AiNativePreviewTextRowSchema = z.object({
  role: z.enum(["CANDIDATE", "BASELINE"]),
  part: z.number().int().min(0).max(511),
  json: z.string().max(4_000),
}).strict();

const FloatReprSchema = z.string().min(1).max(64).regex(/^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$/);

export const AiNativePreviewSeriesRowSchema = z.object({
  t_open_utc_ms: UtcMsSchema,
  index: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax - 1),
  value: FloatReprSchema.nullable(),
  state: z.enum(["VALUE", "WARMUP"]),
  /** True when the bar's history window crosses a gap; null on a WARMUP row (C1 `context_loop.Point`). */
  history_spans_gap: z.boolean().nullable(),
}).strict().superRefine((value, context) => {
  if ((value.state === "WARMUP") !== (value.value === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["value"], message: "a warmup row has no value; a value row has one" });
  }
  if ((value.state === "WARMUP") !== (value.history_spans_gap === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["history_spans_gap"], message: "a warmup row carries no gap flag; a value row carries one" });
  }
});

const RowCount = z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax);
export const AiNativePreviewE2RowSchema = z.object({
  mode: z.enum(["OVERLAP", "PREFIX_INVARIANCE", "REFACTOR_PARITY"]),
  scope: z.string().min(1).max(4_000),
  compared_bars: RowCount,
  differing_bars: RowCount,
  warmup_excluded: RowCount,
  first_difference_index: z.number().int().min(0).max(AI_NATIVE_PREVIEW_LIMITS.rowsMax - 1).nullable(),
  first_difference_t_open_utc_ms: UtcMsSchema.nullable(),
  first_difference_a: z.string().max(64).nullable(),
  first_difference_b: z.string().max(64).nullable(),
  tolerance: z.literal("exact"),
  inputs_identical: z.boolean().nullable(),
  changed_after_cutoff: RowCount.nullable(),
  property: z.string().min(1).max(1_000).nullable(),
  not_covered: z.string().min(1).max(2_000),
}).strict();

/** One artifact as `{artifact_key, kind, rows}` (the document `result-artifacts.schema.json` describes). */
export const AiNativePreviewArtifactRowsSchema = z.discriminatedUnion("artifact_key", [
  z.object({ artifact_key: z.literal("loader"), kind: z.literal("TEXT"), rows: z.array(AiNativePreviewTextRowSchema).min(1).max(512) }).strict(),
  z.object({ artifact_key: z.literal("contract"), kind: z.literal("TEXT"), rows: z.array(AiNativePreviewTextRowSchema).min(1).max(512) }).strict(),
  z.object({ artifact_key: z.literal("target_candidate"), kind: z.literal("SERIES"), rows: z.array(AiNativePreviewSeriesRowSchema).max(2_048) }).strict(),
  z.object({ artifact_key: z.literal("target_baseline"), kind: z.literal("SERIES"), rows: z.array(AiNativePreviewSeriesRowSchema).max(2_048) }).strict(),
  z.object({ artifact_key: z.literal("target_second"), kind: z.literal("SERIES"), rows: z.array(AiNativePreviewSeriesRowSchema).max(2_048) }).strict(),
  z.object({ artifact_key: z.literal("target_perturbed"), kind: z.literal("SERIES"), rows: z.array(AiNativePreviewSeriesRowSchema).max(2_048) }).strict(),
  z.object({ artifact_key: z.literal("e2"), kind: z.literal("TABLE"), rows: z.array(AiNativePreviewE2RowSchema).min(1).max(1) }).strict(),
]).or(/* A3 U-R6 (BR-51): one helper layer `helper_<layer_id>` */ z.object({ artifact_key: z.string().regex(/^helper_[a-z][a-z0-9_]{0,24}$/), kind: z.literal("SERIES"),
  rows: z.array(AiNativePreviewSeriesRowSchema).max(2_048) }).strict());

export type AiNativePreviewPins = z.infer<typeof AiNativePreviewPinsSchema>;
export type AiNativePreviewWindow = z.infer<typeof AiNativePreviewWindowSchema>;
export type AiNativePreviewTargetRef = z.infer<typeof AiNativePreviewTargetRefSchema>;
export type AiNativePreviewSpec = z.infer<typeof AiNativePreviewSpecSchema>;
export type AiNativePreviewCreateRequest = z.infer<typeof AiNativePreviewCreateRequestSchema>;
export type AiNativePreview = z.infer<typeof AiNativePreviewSchema>;
export type AiNativePreviewSummary = z.infer<typeof AiNativePreviewSummarySchema>;
export type AiNativePreviewListPage = z.infer<typeof AiNativePreviewListPageSchema>;
export type AiNativePreviewSeries = z.infer<typeof AiNativePreviewSeriesSchema>;
export type AiNativePreviewE2 = z.infer<typeof AiNativePreviewE2Schema>;
export type AiNativeValidationE2Request = z.infer<typeof AiNativeValidationE2RequestSchema>;
export type AiNativeValidationCreateRequest = z.infer<typeof AiNativeValidationCreateRequestSchema>;
export type AiNativeValidation = z.infer<typeof AiNativeValidationSchema>;
export type AiNativeValidationOutcome = z.infer<typeof AiNativeValidationOutcomeSchema>;
/* S11-B1 */ export type AiNativeValidationLatest = z.infer<typeof AiNativeValidationLatestSchema>;
export type AiNativeRegistrationCreateRequest = z.infer<typeof AiNativeRegistrationCreateRequestSchema>;
export type AiNativeRegistrationReceipt = z.infer<typeof AiNativeRegistrationReceiptSchema>;
export type AiNativeAuthoringSources = z.infer<typeof AiNativeAuthoringSourcesSchema>;
export type AiNativePreviewJob = z.infer<typeof AiNativePreviewJobSchema>;
export type AiNativePreviewJobWindow = z.infer<typeof AiNativePreviewJobWindowSchema>;
