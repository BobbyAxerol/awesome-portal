/**
 * S3-B1 (ANX-03, DX-94, DX-95, DX-98) · the worker contract of an analysis
 * job: `AiNativeAnalysisJob` (what the Python worker
 * `apps/portal/backend/src/portal_api/ai_native` receives on `--job FILE`) and
 * `AiNativeAnalysisResultIngest` (what it writes on `--out FILE` and what the
 * dispatcher posts to `POST /internal/ai-native/analysis/{analysis_id}/attempts/{attempt_id}`).
 *
 * The hand-written JSON Schema mirrors of these two documents are
 * `packages/contracts/ai-native/analysis/job.schema.json` and
 * `result.schema.json`; `test/ai-native-analysis.spec.ts` checks that the
 * sample documents under `packages/contracts/ai-native/analysis/samples/`
 * get the same verdict from both. Public API shapes (spec, bars, episode set,
 * artifact manifest, analysis) live in `session.contract.ts` and are
 * re-exported here.
 *
 * What these documents never carry: a credential, a network address, a
 * storage path outside the attempt's staging directory, a provider payload,
 * a float where a decimal string is published (prices, returns, feature
 * values and every non-integer artifact cell are strings), or a status the
 * worker did not reach (RUNNING is reported by the worker itself).
 */

import { z } from "zod";

import {
  AI_NATIVE_ANALYSIS_LIMITS,
  AiNativeAnalysisAttemptIdSchema,
  AiNativeAnalysisEnforcementSchema,
  AiNativeAnalysisIdSchema,
  AiNativeAnalysisReproducibilitySchema,
  AiNativeAnalysisSpecSchema,
  AiNativeAnalysisUsageSchema,
  AiNativeArtifactKindSchema,
  AiNativeArtifactRowSchema,
  AiNativeBarGapSchema,
  AiNativeBarSchema,
  AiNativeBarsCursorSchema,
  AiNativeCoverageSchema,
  AiNativeDigestSchema,
  AiNativeEpisodeSetSchema,
  AiNativeMarketBindingIdSchema,
  AiNativeMarketSourceKindSchema,
  AiNativeMarketSymbolSchema,
  AiNativeMarketTimeframeSchema,
  AiNativeReasonCodeSchema,
  AiNativeWorkspaceIdSchema,
} from "../session.contract";

export * from "../session.contract";

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const UtcMs = z.number().int().nonnegative().max(MAX_SAFE);
const Count = z.number().int().nonnegative().max(MAX_SAFE);

/** The bars a candle job reads, fetched and digested by the control-api at dispatch; never fetched by the worker. */
export const AiNativeAnalysisJobBarsSchema = z.object({
  binding_ref: AiNativeMarketBindingIdSchema,
  source_kind: AiNativeMarketSourceKindSchema,
  symbol: AiNativeMarketSymbolSchema,
  timeframe: AiNativeMarketTimeframeSchema,
  interval_ms: z.number().int().min(60_000).max(86_400_000),
  /** Start of the binding range: an event `index` is (t - range_start_utc_ms) / interval_ms. */
  range_start_utc_ms: UtcMs,
  range_end_exclusive_utc_ms: UtcMs,
  /** Open time of the first bar this job may scan (the scan's cursor), inclusive. */
  scan_start_utc_ms: UtcMs,
  bars: z.array(AiNativeBarSchema).max(AI_NATIVE_ANALYSIS_LIMITS.scanBarsMax),
  gaps: z.array(AiNativeBarGapSchema).max(256),
  coverage: AiNativeCoverageSchema,
  /** Binding cursor after the last bar in `bars`, or null at the range end; the worker passes it through when it scanned every bar. */
  next_cursor: AiNativeBarsCursorSchema.nullable(),
  /** sha256 of the canonical JSON of `bars` (sorted keys, no whitespace, UTF-8). */
  digest: AiNativeDigestSchema,
  // S10-C1 (BR-42, F6-02): additive optional; jobs issued before S10 have no read time.
  /** When the control-api finished reading `bars` (UTC ms); a rerun of the same binding reads again and gets a new time. */
  as_of_utc_ms: UtcMs.optional(),
}).strict();

/** Hard limits of one attempt as the worker must enforce them (V11 §19.2, DX-98). */
export const AiNativeAnalysisJobBudgetSchema = z.object({
  cpu_ms: z.number().int().min(1).max(AI_NATIVE_ANALYSIS_LIMITS.cpuMs),
  wall_ms: z.number().int().min(1).max(AI_NATIVE_ANALYSIS_LIMITS.wallMs),
  memory_bytes: z.number().int().min(1_048_576).max(AI_NATIVE_ANALYSIS_LIMITS.memoryBytes),
  output_bytes: z.number().int().min(1).max(AI_NATIVE_ANALYSIS_LIMITS.outputBytes),
  inline_rows_max: z.number().int().min(1).max(AI_NATIVE_ANALYSIS_LIMITS.inlineRowsMax),
  inline_bytes_max: z.number().int().min(1).max(AI_NATIVE_ANALYSIS_LIMITS.inlineBytesMax),
  stdout_bytes: z.number().int().min(0).max(AI_NATIVE_ANALYSIS_LIMITS.tailChars),
  stderr_bytes: z.number().int().min(0).max(AI_NATIVE_ANALYSIS_LIMITS.tailChars),
}).strict();

/** The code artifact of a job (DX-91): the rendered definition (kind + version + parameters) and its digest. */
export const AiNativeAnalysisJobCodeSchema = z.object({
  definition_version: z.string().min(1).max(64),
  rendered: z.string().min(1).max(16_384),
  digest: AiNativeDigestSchema,
}).strict();

/**
 * `ai_native.analysis_job.v1`. `labels_allowed` is the effective value
 * (false for a causal authoring task); forward labels whose bar opens after
 * `cutoff_utc_ms` are never computed. `bars` is present exactly for the
 * candle kinds, and optionally for FORMULA (then `open`…`volume` are series).
 */
export const AiNativeAnalysisJobSchema = z.object({
  schema_version: z.literal("ai_native.analysis_job.v1"),
  analysis_id: AiNativeAnalysisIdSchema,
  attempt_id: AiNativeAnalysisAttemptIdSchema,
  attempt_ordinal: z.number().int().min(1).max(1_000),
  /** Monotonic per analysis; a result with a stale token is refused (V11 §10.4). */
  fencing_token: z.number().int().min(1).max(2_147_483_647),
  workspace_id: AiNativeWorkspaceIdSchema,
  spec: AiNativeAnalysisSpecSchema,
  labels_allowed: z.boolean(),
  cutoff_utc_ms: UtcMs.nullable(),
  seed: z.number().int().nonnegative().max(2_147_483_647).nullable(),
  bars: AiNativeAnalysisJobBarsSchema.nullable(),
  budget: AiNativeAnalysisJobBudgetSchema,
  code: AiNativeAnalysisJobCodeSchema,
  issued_at_utc_ms: UtcMs,
}).strict().superRefine((value, context) => {
  if (value.spec.kind !== "FORMULA" && value.bars === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["bars"], message: "a candle job carries its bars" });
  }
  if (value.bars !== null && value.spec.inputs.binding_ref !== value.bars.binding_ref) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["bars", "binding_ref"], message: "the bars are the bars of the spec's binding" });
  }
  if (value.labels_allowed && !value.spec.labels_allowed) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["labels_allowed"], message: "the effective value never widens the request" });
  }
});

/**
 * One artifact as the worker reports it. INLINE: rows in the document;
 * STAGED: a JSON Lines file (one row object per line) named `staged_ref`
 * inside the attempt's `--artifact-dir`, optionally with its first rows
 * inline; NOT_PERSISTED: declared but not written (timeout, cap), with a
 * reason. `digest` is sha256 of the canonical JSON of `inline_rows` (INLINE)
 * or of the staged file bytes (STAGED).
 */
export const AiNativeAnalysisArtifactOutSchema = z.object({
  artifact_key: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
  kind: AiNativeArtifactKindSchema,
  schema_version: z.string().regex(/^[a-z][a-z0-9_.]{2,63}$/),
  title: z.string().min(1).max(200),
  storage: z.enum(["INLINE", "STAGED", "NOT_PERSISTED"]),
  columns: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/)).max(64).nullable(),
  rows_count: Count.nullable(),
  inline_rows: z.array(AiNativeArtifactRowSchema).max(AI_NATIVE_ANALYSIS_LIMITS.inlineRowsMax).nullable(),
  staged_ref: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/).nullable(),
  digest: AiNativeDigestSchema.nullable(),
  size_bytes: Count.nullable(),
  coverage: AiNativeCoverageSchema,
  truncated: z.boolean(),
  not_persisted_reason: AiNativeReasonCodeSchema.nullable(),
  // S10-C1 (BR-42, F6-03): additive optional; results written before S10 have no count.
  /** Rows the output cap cut (STAGED: rows not in the file; truncated INLINE: rows past the inline prefix); never on NOT_PERSISTED. */
  rows_dropped: Count.optional(),
}).strict().superRefine((value, context) => {
  const issue = (message: string) => context.addIssue({ code: z.ZodIssueCode.custom, path: ["storage"], message });
  // S10-C1 (F6-03)
  if (value.rows_dropped !== undefined && value.storage === "NOT_PERSISTED") issue("a NOT_PERSISTED artifact has a reason and nothing else");
  if (value.rows_dropped !== undefined && value.rows_dropped > 0 && !value.truncated) issue("an artifact that dropped rows is truncated");
  if (value.storage === "INLINE" && (value.inline_rows === null || value.staged_ref !== null || value.digest === null || value.size_bytes === null)) {
    issue("an INLINE artifact carries its rows, digest and size and no staged file");
  }
  if (value.storage === "STAGED" && (value.staged_ref === null || value.digest === null || value.size_bytes === null)) {
    issue("a STAGED artifact names its file, digest and size");
  }
  if (value.storage === "NOT_PERSISTED" && (value.inline_rows !== null || value.staged_ref !== null || value.digest !== null
    || value.size_bytes !== null || value.not_persisted_reason === null)) {
    issue("a NOT_PERSISTED artifact has a reason and nothing else");
  }
  if (value.storage !== "NOT_PERSISTED" && value.not_persisted_reason !== null) issue("only a NOT_PERSISTED artifact has a reason");
  if (value.truncated && value.coverage === "COMPLETE") issue("a truncated artifact is never COMPLETE");
});

export const AiNativeAnalysisResultStatusSchema = z.enum(["RUNNING", "SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);

/**
 * `ai_native.analysis_result.v1`. `RUNNING` is the worker's start report (no
 * artifacts, no usage); every other status is terminal and carries usage and
 * reproducibility. SUCCEEDED has no terminal reason; PARTIAL (output cap),
 * TIMED_OUT (wall / CPU), FAILED and CANCELLED name one. Timeout and
 * truncation are different statuses (spec 02 §9).
 */
export const AiNativeAnalysisResultIngestSchema = z.object({
  schema_version: z.literal("ai_native.analysis_result.v1"),
  analysis_id: AiNativeAnalysisIdSchema,
  attempt_id: AiNativeAnalysisAttemptIdSchema,
  fencing_token: z.number().int().min(1).max(2_147_483_647),
  status: AiNativeAnalysisResultStatusSchema,
  terminal_reason: AiNativeReasonCodeSchema.nullable(),
  artifacts: z.array(AiNativeAnalysisArtifactOutSchema).max(16),
  stdout_tail: z.string().max(AI_NATIVE_ANALYSIS_LIMITS.tailChars),
  stderr_tail: z.string().max(AI_NATIVE_ANALYSIS_LIMITS.tailChars),
  usage: AiNativeAnalysisUsageSchema.nullable(),
  reproducibility: AiNativeAnalysisReproducibilitySchema.nullable(),
  coverage: z.object({
    state: AiNativeCoverageSchema,
    bars_scanned: Count,
    next_cursor: AiNativeBarsCursorSchema.nullable(),
  }).strict().nullable(),
  episode_set: AiNativeEpisodeSetSchema.nullable(),
  failure: z.object({ code: AiNativeReasonCodeSchema, detail: z.string().min(1).max(500) }).strict().nullable(),
  /**
   * Optional (S3-C1 request): how each limit was enforced on this host, e.g.
   * `{ rlimit_as: "ENFORCED", rlimit_cpu: "ENFORCED", wall_alarm: "ENFORCED", network: "BEST_EFFORT" }`.
   * Until the worker fills it, the same facts ride as one `limits: …` line in `stderr_tail`.
   */
  enforcement: AiNativeAnalysisEnforcementSchema.optional(),
}).strict().superRefine((value, context) => {
  const issue = (path: string, message: string) => context.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  if (value.status === "RUNNING") {
    if (value.terminal_reason !== null || value.artifacts.length > 0 || value.usage !== null || value.failure !== null) {
      issue("status", "a RUNNING report carries no terminal reason, artifact, usage or failure");
    }
    return;
  }
  if (value.usage === null || value.reproducibility === null) issue("usage", "a terminal result carries usage and reproducibility");
  if ((value.status === "SUCCEEDED") !== (value.terminal_reason === null)) issue("terminal_reason", "only SUCCEEDED has no terminal reason");
  if (value.status === "SUCCEEDED" && value.failure !== null) issue("failure", "a SUCCEEDED result has no failure");
  if (value.status === "SUCCEEDED" && value.artifacts.some((artifact) => artifact.truncated)) issue("status", "a truncated output is PARTIAL, not SUCCEEDED");
  if (value.coverage?.state === "COMPLETE" && value.coverage.next_cursor !== null) issue("coverage", "a continued scan is never COMPLETE");
  const keys = value.artifacts.map((artifact) => artifact.artifact_key);
  if (new Set(keys).size !== keys.length) issue("artifacts", "artifact keys are unique");
});

export type AiNativeAnalysisJobBars = z.infer<typeof AiNativeAnalysisJobBarsSchema>;
export type AiNativeAnalysisJobBudget = z.infer<typeof AiNativeAnalysisJobBudgetSchema>;
export type AiNativeAnalysisJob = z.infer<typeof AiNativeAnalysisJobSchema>;
export type AiNativeAnalysisArtifactOut = z.infer<typeof AiNativeAnalysisArtifactOutSchema>;
export type AiNativeAnalysisResultStatus = z.infer<typeof AiNativeAnalysisResultStatusSchema>;
export type AiNativeAnalysisResultIngest = z.infer<typeof AiNativeAnalysisResultIngestSchema>;
