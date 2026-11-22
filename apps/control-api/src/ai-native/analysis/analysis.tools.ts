/**
 * S3-B1 · executors of the analysis tools (DX-91…DX-97), appended to
 * `aiNativeToolRegistry()`:
 *
 * - `market.resolve_context` (READ_AUTHORIZED, workspace scope): resolve a
 *   VENUE or FIXTURE binding; the receipt names the `mkt_…` ref the user pins
 *   in Context. DATASET answers `MARKET_BINDING_NOT_RESOLVABLE` in process
 *   (dataset metadata needs the Portal user, BR-20 pattern).
 * - `market.read_bars` (READ_AUTHORIZED, pinned MARKET): one bars page,
 *   values verbatim, cut by row to 8 192 characters with a `t:` continuation.
 * - `market.find_episodes` (ANALYZE_BOUNDED, pinned MARKET): the synchronous
 *   TypeScript scan (≤ 8 192 bars), persisted as an EPISODES analysis of the
 *   session and counted toward its allowance.
 * - `analysis.execute` (ANALYZE_BOUNDED; candle kinds need the pinned MARKET
 *   binding, FORMULA needs none): create the job, wait at most
 *   min(wall + 15 s, 75 s) for a terminal attempt, and report what is true at
 *   that moment (QUEUED with its position, RUNNING, or the terminal result).
 *
 * The pin check lives here (the registry entries are WORKSPACE-scoped) so
 * the shared pin gate stays untouched. Services are resolved per call
 * through `AI_NATIVE_ANALYSIS_TOOL_SERVICES`; without them, or with
 * `FEATURE_AI_NATIVE_ANALYSIS` off, every tool fails typed and reads nothing.
 * Beyond the allowance the service opens an `approval` interaction on the
 * live attempt and the tool fails `ANALYSIS_ALLOWANCE_EXHAUSTED`; the
 * gateway then ends the turn WAITING_INPUT.
 *
 * What it never does: take scope from arguments, run anything while the
 * flag is off, claim RUNNING or a result it has not read, round a value, or
 * return more than 8 192 characters without saying `truncated`.
 */

import { sha256Digest } from "../context/canonical";
import { AiNativeError } from "../ai-native.error";
import type {
  AiNativeAnalysis,
  AiNativeAnalysisReceipt,
  AiNativeBar,
  AiNativeReadReceipt,
} from "../session.contract";
import { AiNativeAnalysisReceiptSchema, AiNativeReadReceiptSchema } from "../session.contract";
import { writeBoundedRows, writeBoundedSections, type ToolReaderResolver, type ToolRegistryEntry } from "../gateway/tool-registry";
// Used inside functions only (tools.ts → tool-registry.ts → this file → tools.ts, the read-tools-N pattern).
import { ToolFailure, ToolOutcomeError, ToolRefusal, type ToolExecutionContext, type ToolExecutionOutput } from "../gateway/tools";
import {
  MARKET_READ_BARS_DEFAULT_LIMIT,
  type AnalysisExecuteArguments,
  type MarketFindEpisodesArguments,
  type MarketReadBarsArguments,
  type MarketResolveContextArguments,
} from "./analysis.tools.args";
import type { AiNativeAnalysisService } from "./analysis.service";
import { AiNativeCutoffRefused } from "../context/cutoff"; // S11-B4 (BR-112)
import type { AiNativeMarketContextService } from "./market-context.service";

/** DI token: `{ market, analyses }` for the tool executors (bound in `ai-native.module.ts`). */
export const AI_NATIVE_ANALYSIS_TOOL_SERVICES = Symbol("AI_NATIVE_ANALYSIS_TOOL_SERVICES");

export interface AiNativeAnalysisToolServices {
  market: Pick<AiNativeMarketContextService, "resolve" | "binding" | "barsPage">;
  analyses: Pick<AiNativeAnalysisService, "enabled" | "create" | "episodes" | "get" | "awaitSettled">
    /* S11-B4 (BR-112): the causal cutoff check of a bars read (absent → none, the S10 behaviour). */
    & Partial<Pick<AiNativeAnalysisService, "assertCausalCutoff" | "cutoffRuleApplies">>;
}

const BUDGET = 8_192;
export const MARKET_NOT_PINNED_MESSAGE = "Pin the market context in Context before reading or analysing it.";
export const ANALYSIS_TOOLS_NOT_ENABLED_MESSAGE = "Analysis is not enabled in this deployment; nothing was read or run.";
export const ANALYSIS_TOOLS_UNAVAILABLE_MESSAGE = "The analysis service is not available here; nothing was read or run.";
/** The longest a tool call waits for a terminal attempt. */
export const ANALYSIS_EXECUTE_MAX_WAIT_MS = 75_000;
const EXECUTE_WAIT_GRACE_MS = 15_000;

function services(readers: ToolReaderResolver): AiNativeAnalysisToolServices {
  const bound = readers.get<AiNativeAnalysisToolServices>(AI_NATIVE_ANALYSIS_TOOL_SERVICES);
  if (!bound) throw new ToolFailure("ANALYSIS_RESOURCE_UNAVAILABLE", ANALYSIS_TOOLS_UNAVAILABLE_MESSAGE);
  if (!bound.analyses.enabled()) throw new ToolFailure("AI_NATIVE_ANALYSIS_NOT_ENABLED", ANALYSIS_TOOLS_NOT_ENABLED_MESSAGE);
  return bound;
}

function assertMarketPinned(bindingRef: string | null, context: ToolExecutionContext): void {
  if (bindingRef === null) return;
  if (!context.pinnedRefs.some((ref) => ref.ref_kind === "MARKET" && ref.ref === bindingRef)) {
    throw new ToolRefusal("TOOL_REF_NOT_PINNED", MARKET_NOT_PINNED_MESSAGE);
  }
}

function actorOf(context: ToolExecutionContext) {
  return { actorUserId: context.actorUserId, workspaceId: context.workspaceId };
}

function originOf(context: ToolExecutionContext) {
  return {
    origin: "AGENT" as const,
    taskId: context.taskId ?? null,
    taskKind: context.taskKind ?? null,
    turnId: context.turnId ?? null,
    attemptId: context.attemptId ?? null,
  };
}

/** One key per (attempt, tool call): a replayed call reads the same analysis instead of creating a second one. */
function idempotencyKeyOf(context: ToolExecutionContext, tool: string): string {
  return `tool:${sha256Digest([tool, context.attemptId ?? "none", context.toolCallId ?? String(context.nowUtcMs)]).slice(7, 47)}`;
}

function sessionOf(context: ToolExecutionContext): string {
  if (!context.sessionId) throw new ToolFailure("ANALYSIS_RESOURCE_UNAVAILABLE", ANALYSIS_TOOLS_UNAVAILABLE_MESSAGE);
  return context.sessionId;
}

/** S11-B4 (F6-13): the cutoff rule named in the summary of a causal task's read (empty otherwise, the S10 summary byte for byte). */
function causalNote(analyses: AiNativeAnalysisToolServices["analyses"], context: ToolExecutionContext): string {
  return analyses.cutoffRuleApplies?.(context.taskKind ?? null) ? "; causal task: cutoff rule t_open + interval <= cutoff (a retrospective session reads past it)" : "";
}

/** A typed service error becomes a typed tool failure with the same code; 403/404 keep their one neutral message. */
function asToolFailure(error: unknown): never {
  if (error instanceof ToolOutcomeError) throw error;
  // S11-B4 (BR-112): the causal cutoff is a refusal before anything was read (DENIED), with the rule in its message.
  if (error instanceof AiNativeCutoffRefused) throw new ToolRefusal(error.code, error.message.slice(0, 500));
  if (error instanceof AiNativeError && error.status < 500 || error instanceof AiNativeError && error.status === 503) {
    throw new ToolFailure(error.code, error.message.slice(0, 500));
  }
  throw error;
}

function readReceipt(fields: Omit<AiNativeReadReceipt, "kind">): AiNativeReadReceipt {
  const parsed = AiNativeReadReceiptSchema.safeParse({ kind: "READ_RECEIPT", ...fields, complete: fields.complete && !fields.truncated && fields.continuation === null });
  if (!parsed.success) throw new ToolFailure("ANALYSIS_RESULT_INVALID", "The read could not be described; nothing was returned.");
  return parsed.data;
}

/** The `ANALYSIS_RECEIPT` card of the latest attempt, exactly as stored (DX-94). */
export function analysisReceiptOf(analysis: AiNativeAnalysis, readAtUtcMs: number): AiNativeAnalysisReceipt {
  const latest = analysis.attempts[analysis.attempts.length - 1]!;
  const artifacts = analysis.artifacts.filter((item) => item.attempt_id === latest.attempt_id);
  const truncated = artifacts.some((item) => item.truncated);
  return AiNativeAnalysisReceiptSchema.parse({
    kind: "ANALYSIS_RECEIPT",
    analysis_id: analysis.analysis_id,
    attempt_id: latest.attempt_id,
    analysis_kind: analysis.spec.kind,
    status: latest.status,
    terminal_reason: latest.terminal_reason,
    source_kind: analysis.source_kind,
    binding_ref: analysis.spec.inputs.binding_ref,
    coverage: truncated ? "PARTIAL" : latest.coverage?.state ?? null,
    truncated,
    queue_position: latest.status === "QUEUED" ? latest.queue_position ?? 1 : null,
    artifacts: artifacts.slice(0, 16).map((item) => ({ artifact_id: item.artifact_id, kind: item.kind, state: item.state, rows_count: item.rows_count })),
    estimate: analysis.estimate,
    usage: latest.usage,
    read_at_utc_ms: readAtUtcMs,
  });
}

function statusSentence(receipt: AiNativeAnalysisReceipt): string {
  if (receipt.status === "QUEUED") return `queued at position ${receipt.queue_position}; read it later with the analysis id`;
  if (receipt.status === "RUNNING") return "running; read it later with the analysis id";
  return receipt.terminal_reason ? `${receipt.status} (${receipt.terminal_reason})` : receipt.status;
}

/** The inline document of an analysis: identity and status first, then the result sections in a fixed order. */
function writeAnalysis(analysis: AiNativeAnalysis, receipt: AiNativeAnalysisReceipt): { content: string; truncated: boolean } {
  const latest = analysis.attempts[analysis.attempts.length - 1]!;
  const head = {
    analysis_id: analysis.analysis_id, attempt_id: latest.attempt_id, kind: analysis.spec.kind, status: latest.status,
    terminal_reason: latest.terminal_reason, queue_position: receipt.queue_position, source_kind: analysis.source_kind,
    binding_ref: analysis.spec.inputs.binding_ref, labels_allowed: analysis.labels_allowed, coverage: receipt.coverage,
  };
  const artifacts = analysis.artifacts.filter((item) => item.attempt_id === latest.attempt_id);
  const sections: Array<readonly [string, unknown]> = [
    ["usage", { usage: latest.usage, estimate: analysis.estimate }],
    ["episode_set", analysis.episode_set ? { ...analysis.episode_set, events: undefined } : null],
    ["artifacts", artifacts.map((item) => ({ artifact_id: item.artifact_id, key: item.artifact_key, kind: item.kind, state: item.state,
      rows_count: item.rows_count, truncated: item.truncated, coverage: item.coverage, not_persisted_reason: item.not_persisted_reason, next_cursor: item.next_cursor }))],
    ...artifacts.filter((item) => item.inline_rows !== null).map((item) => [`rows_${item.artifact_key}`, item.inline_rows] as const),
    ["events", analysis.episode_set?.events ?? null],
    ["stderr_tail", latest.stderr_tail],
  ];
  const written = writeBoundedSections(head, sections, BUDGET);
  return { content: written.content, truncated: written.truncated || receipt.truncated };
}

async function resolveContext(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const { market } = services(readers);
  const request = args as MarketResolveContextArguments;
  let binding;
  try {
    ({ binding } = await market.resolve(actorOf(context), { ...request, idempotency_key: idempotencyKeyOf(context, "market.resolve_context") }, null));
  } catch (error) {
    asToolFailure(error);
  }
  const written = writeBoundedSections({ binding_ref: binding.binding_ref, source_kind: binding.source_kind, symbol: binding.symbol, timeframe: binding.timeframe,
    next_step: "Ask the user to pin this market context in Context before reading bars or analysing it." },
  [["range", binding.range], ["availability", binding.availability], ["snapshot", binding.snapshot], ["cutoff_utc_ms", binding.cutoff_utc_ms], ["venue", binding.venue]], BUDGET);
  const card = readReceipt({ operation_id: "aiNativeMarketContextResolveV1", group: "market_context", source_kind: binding.source_kind === "FIXTURE" ? "FIXTURE" : "REAL",
    ref: { binding_ref: binding.binding_ref }, read_at_utc_ms: context.nowUtcMs, complete: true, continuation: null, truncated: written.truncated });
  return { content: written.content, truncated: written.truncated, card,
    summary: `Resolved ${binding.source_kind} ${binding.symbol} ${binding.timeframe} as ${binding.binding_ref}; pin it in Context to read it` };
}

async function readBars(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const request = args as MarketReadBarsArguments;
  assertMarketPinned(request.binding_ref, context);
  const { market, analyses } = services(readers);
  let page;
  try {
    // S11-B4 (BR-112): a causal task's raw bars stop at the cutoff (direct raw data, VS-G).
    if (analyses.assertCausalCutoff && context.taskKind) {
      const binding = await market.binding(actorOf(context), request.binding_ref);
      await analyses.assertCausalCutoff(actorOf(context), context.sessionId ?? null, context.taskKind, binding, request.cursor ?? null,
        Math.min(request.limit ?? MARKET_READ_BARS_DEFAULT_LIMIT, 2_048), null);
    }
    page = await market.barsPage(actorOf(context), request.binding_ref, request.cursor, request.limit ?? MARKET_READ_BARS_DEFAULT_LIMIT);
  } catch (error) {
    asToolFailure(error);
  }
  const head = (next: string | null) => ({ binding_ref: page.binding_ref, source_kind: page.source_kind, symbol: page.symbol, timeframe: page.timeframe,
    cursor: page.cursor, next_cursor: next, coverage: page.coverage, sampling: page.sampling, gaps: page.gaps, reason_code: page.reason_code, as_of_utc_ms: page.as_of_utc_ms });
  const probe = writeBoundedRows(head("t:0000000000000000"), "bars", page.bars, BUDGET);
  const cut = probe.rowsInline < page.bars.length;
  const next = cut ? `t:${(page.bars[probe.rowsInline] as AiNativeBar).t_open_utc_ms}` : page.next_cursor;
  const written = writeBoundedRows(head(next), "bars", page.bars.slice(0, probe.rowsInline), BUDGET);
  const truncated = cut || written.truncated;
  const card = readReceipt({ operation_id: "aiNativeMarketContextBarsV1", group: "market_context", source_kind: page.source_kind === "FIXTURE" ? "FIXTURE" : "REAL",
    ref: { binding_ref: page.binding_ref, etag: page.etag }, read_at_utc_ms: context.nowUtcMs, complete: page.coverage === "COMPLETE", continuation: next,
    truncated, row_count: probe.rowsInline,
    ...(page.gaps.length > 0 ? { absence: { code: "MARKET_BARS_GAP", detail: `${page.gaps.length} gap(s) in this page; no bar was filled in.` } } : {}) });
  return { content: written.content, truncated, card,
    summary: `Read ${probe.rowsInline} bars of ${page.binding_ref}${next ? `; more from ${next}` : ""}${page.gaps.length ? `; ${page.gaps.length} gap(s)` : ""}${causalNote(analyses, context)}` };
}

async function findEpisodes(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const request = args as MarketFindEpisodesArguments;
  assertMarketPinned(request.binding_ref, context);
  const { analyses } = services(readers);
  const sessionId = sessionOf(context);
  let set;
  let analysis: AiNativeAnalysis;
  try {
    set = await analyses.episodes(actorOf(context), request.binding_ref, {
      predicate: request.predicate,
      scan: { binding_ref: request.binding_ref, ...(request.cursor_from ? { cursor_from: request.cursor_from } : {}), ...(request.max_bars ? { max_bars: request.max_bars } : {}) },
      overlap_policy: request.overlap_policy ?? "NON_OVERLAPPING_FIRST_WINS",
      ...(request.horizon_bars ? { horizon_bars: request.horizon_bars } : {}),
      labels_allowed: request.labels_allowed ?? false,
      session_id: sessionId,
      idempotency_key: idempotencyKeyOf(context, "market.find_episodes"),
    }, originOf(context));
    analysis = await analyses.get(actorOf(context), set.analysis_id!);
  } catch (error) {
    asToolFailure(error);
  }
  const card = analysisReceiptOf(analysis, context.nowUtcMs);
  const written = writeAnalysis(analysis, card);
  const c = set.counts;
  return { content: written.content, truncated: written.truncated, card,
    summary: `Episodes: ${c.matched} matched of ${c.candidate} candidates, ${c.labeled} labeled, ${c.censored} censored, coverage ${set.coverage}${causalNote(analyses, context)}` };
}

async function executeAnalysis(args: Record<string, unknown>, context: ToolExecutionContext, readers: ToolReaderResolver): Promise<ToolExecutionOutput> {
  const { spec } = args as AnalysisExecuteArguments;
  assertMarketPinned(spec.inputs.binding_ref, context);
  const { analyses } = services(readers);
  const sessionId = sessionOf(context);
  let analysis: AiNativeAnalysis;
  try {
    const created = await analyses.create(actorOf(context), { session_id: sessionId, spec, idempotency_key: idempotencyKeyOf(context, "analysis.execute") }, originOf(context));
    const wait = Math.min(spec.budget.wall_ms + EXECUTE_WAIT_GRACE_MS, ANALYSIS_EXECUTE_MAX_WAIT_MS);
    analysis = await analyses.awaitSettled(actorOf(context), created.analysis.analysis_id, wait, context.signal);
  } catch (error) {
    asToolFailure(error);
  }
  const card = analysisReceiptOf(analysis, Date.now());
  const written = writeAnalysis(analysis, card);
  return { content: written.content, truncated: written.truncated, card, summary: `Analysis ${analysis.analysis_id} ${spec.kind}: ${statusSentence(card)}${causalNote(analyses, context)}` };
}

/** Registry entries (WORKSPACE scope: the MARKET pin is checked inside each executor). */
export const ANALYSIS_TOOLS: Readonly<Record<string, ToolRegistryEntry>> = Object.freeze({
  "market.resolve_context": { pin: { kind: "WORKSPACE" }, execute: resolveContext },
  "market.read_bars": { pin: { kind: "WORKSPACE" }, execute: readBars },
  "market.find_episodes": { pin: { kind: "WORKSPACE" }, execute: findEpisodes },
  "analysis.execute": { pin: { kind: "WORKSPACE" }, execute: executeAnalysis },
});
