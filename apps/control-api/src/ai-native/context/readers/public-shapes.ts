/**
 * S11-C4 (BR-113) · consumer schemas of two upstream responses whose public
 * contract is published in `packages/contracts/openapi` while the producer
 * exports no zod schema:
 *
 * - `researchProgressConsoleGetV1` → `research-progress.openapi.json`
 *   components `ConsolePage` and `ConsoleLine` (the producer's TypeScript
 *   `ResearchProgressConsoleResponse`, `progress.service.ts`);
 * - `researchWindowCompareGetV1` → `research-window-execution.openapi.json`
 *   component `WindowCompare` (built inline by `window-execution.service.ts`);
 *   its `descriptor` / `analysis` members reuse the producer's exported
 *   `WindowDescriptorSchema` / `WindowAnalyticsSchema` (read-only import).
 *
 * Each object is closed (`.strict()`, the contract's
 * `additionalProperties: false`) and carries the contract's required keys,
 * enums and bounds; `ai-native-s11-c4.spec.ts` checks them key for key
 * against the OpenAPI document and gives both the same bodies. They replace
 * the S10-C1 local passthrough shapes: a body that breaks the public contract
 * is a typed absence (`UNAVAILABLE`), never a repaired or partly read body.
 * If the producer later exports zod schemas, the readers switch to them and
 * this file goes (proposal note BR-113 in UPSTREAM_PROPOSALS.md).
 */

import { z } from "zod";

import { WindowAnalyticsSchema, WindowDescriptorSchema, WindowKindSchema } from "../../../research/window-execution.contract";

/** `UtcMilliseconds` of the progress document: an integer 0 … 2^53 − 1 (sequences use it too). */
const PublicUtcMsSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** `RunId` of the progress document. */
const PublicRunIdSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);

/** `ConsoleLine`: one structured console observation; the text is the run's own output (untrusted data, carried verbatim). */
export const PublicConsoleLineSchema = z.object({
  sequence: PublicUtcMsSchema,
  occurred_at_utc_ms: PublicUtcMsSchema,
  tone: z.enum(["INFO", "COMPLETE", "WARN", "ERROR"]),
  text: z.string().min(1).max(1024),
  trial: z.number().int().min(1).nullable(),
  fold: z.number().int().min(1).nullable(),
}).strict();

/** `ConsolePage`: at most 500 observations after `after_seq`. */
export const PublicConsolePageSchema = z.object({
  schema_version: z.literal("research.progress-console.v1"),
  run_id: PublicRunIdSchema,
  after_seq: PublicUtcMsSchema,
  source_latest_sequence: PublicUtcMsSchema,
  retention_floor_sequence: PublicUtcMsSchema,
  lines: z.array(PublicConsoleLineSchema).max(500),
}).strict();

const AvailabilityStateSchema = z.enum(["AVAILABLE", "NOT_PUBLISHED", "NOT_APPLICABLE"]);

/** `WindowCompare.runs[]`: one run's retained window, or its typed absence. */
const PublicWindowCompareRunSchema = z.object({
  run_id: z.string(),
  availability: z.object({ state: AvailabilityStateSchema, reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{2,159}$/).nullable() }).strict(),
  revision: z.string().nullable(),
  descriptor: WindowDescriptorSchema.nullable(),
  analysis: WindowAnalyticsSchema.nullable(),
}).strict();

/** `WindowCompare`: two pinned runs, one document, no rows. */
export const PublicWindowCompareSchema = z.object({
  schema_version: z.literal("research.window-compare.v1"),
  window: WindowKindSchema,
  fold_id: z.string().nullable(),
  basis: z.literal("ALL_TIME_FULL_RETAINED_WINDOW"),
  alignment: z.literal("INDEPENDENT_ACCOUNT_WINDOWS_NOT_FORWARD_FILLED"),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  runs: z.array(PublicWindowCompareRunSchema).min(2).max(2),
  correlation: z.object({
    state: AvailabilityStateSchema,
    reason_code: z.string().nullable(),
    value: z.string().regex(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/).nullable(),
    matched_observation_count: z.number().int().min(0).max(200_000).nullable(),
    basis: z.literal("EXACT_SHARED_UTC_MS_RETURN_FRACTIONS_NO_FORWARD_FILL"),
  }).strict(),
}).strict();
