/**
 * S3-B1 · strict v1 argument schemas of the four analysis tools (catalog in
 * `gateway/policy.ts`, executors in `analysis.tools.ts`). Arguments never
 * carry a workspace, an actor, a session, an idempotency key or an allowance
 * grant: the gateway supplies the first three from the live attempt and the
 * executor derives the key from the attempt and the tool call id.
 *
 * This file imports only the contract so `policy.ts` can load it without the
 * services (no import cycle).
 */

import { z } from "zod";

import {
  AiNativeAnalysisSpecSchema,
  AiNativeBarsCursorSchema,
  AiNativeDatasetIdSchema,
  AiNativeEpisodePredicateSchema,
  AiNativeMarketBindingIdSchema,
  AiNativeMarketSourceKindSchema,
  AiNativeMarketSymbolSchema,
  AiNativeMarketTimeframeSchema,
  AiNativeMarketVenueSchema,
  AiNativeOverlapPolicySchema,
  AiNativeUtcRangeSchema,
} from "../session.contract";

/** Bars a tool page asks for by default; the inline writer may still cut it to 8 192 characters (with a continuation). */
export const MARKET_READ_BARS_DEFAULT_LIMIT = 128;

/** `ai_native.tool.market_resolve_context.args.v1`: what to bind; DATASET reads as the session owner re-read by id (A3 U-R5), typed absence when no resolver is bound. */
export const MarketResolveContextArgumentsSchema = z.object({
  source_kind: AiNativeMarketSourceKindSchema,
  venue: AiNativeMarketVenueSchema.optional(),
  dataset_id: AiNativeDatasetIdSchema.optional(),
  symbol: AiNativeMarketSymbolSchema,
  timeframe: AiNativeMarketTimeframeSchema,
  range: AiNativeUtcRangeSchema,
  selection_label: z.string().min(1).max(120).optional(),
}).strict();

/** `ai_native.tool.market_read_bars.args.v1`: one page of a pinned MARKET binding. */
export const MarketReadBarsArgumentsSchema = z.object({
  binding_ref: AiNativeMarketBindingIdSchema,
  cursor: AiNativeBarsCursorSchema.optional(),
  limit: z.number().int().min(1).max(2_048).optional(),
}).strict();

/** `ai_native.tool.market_find_episodes.args.v1`: the episode request of a pinned MARKET binding. */
export const MarketFindEpisodesArgumentsSchema = z.object({
  binding_ref: AiNativeMarketBindingIdSchema,
  predicate: AiNativeEpisodePredicateSchema,
  cursor_from: AiNativeBarsCursorSchema.optional(),
  max_bars: z.number().int().min(1).max(8_192).optional(),
  overlap_policy: AiNativeOverlapPolicySchema.optional(),
  horizon_bars: z.number().int().min(1).max(512).optional(),
  labels_allowed: z.boolean().optional(),
}).strict();

/** `ai_native.tool.analysis_execute.args.v1`: one declared analysis spec (DX-91); a candle kind names a pinned MARKET binding. */
export const AnalysisExecuteArgumentsSchema = z.object({
  spec: AiNativeAnalysisSpecSchema,
}).strict();

export type MarketResolveContextArguments = z.infer<typeof MarketResolveContextArgumentsSchema>;
export type MarketReadBarsArguments = z.infer<typeof MarketReadBarsArgumentsSchema>;
export type MarketFindEpisodesArguments = z.infer<typeof MarketFindEpisodesArgumentsSchema>;
export type AnalysisExecuteArguments = z.infer<typeof AnalysisExecuteArgumentsSchema>;
