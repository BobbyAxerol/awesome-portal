/**
 * S4-B2 pure helpers shared by the preview, validation, registration and
 * sources services and the job builder: digests, the HF-V11-13 runtime-pack
 * probe, the bounded bar window of a preview (DX-121), the latest-request-wins
 * derivation (DX-122), the projection of the S3 artifacts into the preview
 * read model, the upstream error mapping (`native_code` kept) and cursors.
 *
 * What these helpers never do: round or reformat a value (series values stay
 * `repr(float)` strings; warmup is null, never 0), fill a gap, parse Python
 * beyond a literal probe, or turn an upstream refusal into success.
 */

import { AiNativeError, type AiNativeErrorStatus } from "../ai-native.error";
import { canonicalJson, sha256Digest } from "../context/canonical";
import { gapsWithin } from "../analysis/episodes.engine";
import { parseBarsCursor, type AiNativeMarketContextService } from "../analysis/market-context.service";
import { TERMINAL_ANALYSIS_STATUSES, type ArtifactManifestRow, type AttemptStateRow } from "../analysis/analysis.store";
import { ResearchAlphaImportError } from "../../research/alpha-import.error";
import type { AiNativeAnalysisStatus, AiNativeMarketBinding, AiNativePreviewMode, AiNativePreviewStatus } from "../session.contract";
import {
  AI_NATIVE_PREVIEW_OUTPUT_PACK,
  AI_NATIVE_PREVIEW_SOURCE_PACK,
  AiNativePreviewE2RowSchema,
  AiNativePreviewSeriesRowSchema,
  AiNativePreviewTextRowSchema,
  type AiNativePreviewE2,
  type AiNativePreviewJobWindow,
  type AiNativePreviewWindow,
} from "./authoring.contract";
import type { PreviewRow } from "./authoring.store";

/** `sha256:<hex>` (AI Native) → 64 hex (upstream Import); equality = strip the prefix (S4_COMMON upstream facts). */
export function upstreamHex(digest: string): string {
  return digest.startsWith("sha256:") ? digest.slice(7) : digest;
}

export function aiNativeDigestOfHex(hex: string): string {
  return `sha256:${hex}`;
}

export function encodeAuthoringCursor(value: Record<string, string | number>): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

export function decodeAuthoringCursor(cursor: string, invalidCode: "AI_NATIVE_PREVIEW_INVALID" | "AI_NATIVE_AUTHORING_INVALID"): Record<string, unknown> {
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new AiNativeError(invalidCode, "The cursor is not valid for this list.", 400);
}

export function etagOfAuthoring(kind: string, facts: unknown): string {
  return `W/"ai${kind}_${sha256Digest(facts).slice(7, 47)}"`;
}

// --------------------------------------------------------- runtime pack probe

/**
 * HF-V11-13: the runtime pack a source declares, read from its literals
 * only (never executed): the first `"schema_version": "<x>"` of the source
 * and every `research.*-output.v<n>` literal. The worker's loader remains
 * the authority; this refuses early what V1 cannot preview.
 */
export function declaredRuntime(sourceText: string): { ok: true } | { ok: false; pack: string; reason: string } {
  if (sourceText.trim().length === 0) return { ok: false, pack: "none", reason: "the source is empty; nothing declares a runtime pack" };
  const declared = /["']schema_version["']\s*:\s*["']([^"'\n]{1,120})["']/.exec(sourceText)?.[1] ?? null;
  if (declared !== null && declared !== AI_NATIVE_PREVIEW_SOURCE_PACK && !declared.endsWith("-output.v1")) {
    return { ok: false, pack: declared, reason: `the source declares the ${declared} pack; previews run ${AI_NATIVE_PREVIEW_SOURCE_PACK} only` };
  }
  const outputs = [...sourceText.matchAll(/research\.[a-z0-9-]{1,80}-output\.v[0-9]{1,3}/g)].map((match) => match[0]);
  const foreign = outputs.find((pack) => pack !== AI_NATIVE_PREVIEW_OUTPUT_PACK);
  if (foreign && !outputs.includes(AI_NATIVE_PREVIEW_OUTPUT_PACK)) {
    return { ok: false, pack: foreign, reason: `the source returns ${foreign}; previews read ${AI_NATIVE_PREVIEW_OUTPUT_PACK} only` };
  }
  return { ok: true };
}

// --------------------------------------------------------------- bar window

export interface PreviewWindowBars extends Omit<AiNativePreviewJobWindow, "as_of_utc_ms"> {
  first_evaluated_utc_ms: number;
}

/** The window could not be read or holds no evaluated bar; `terminalReason` names it for the dispatcher. */
export class PreviewWindowUnavailable extends AiNativeError {
  readonly terminalReason = "PREVIEW_WINDOW_EMPTY";
  constructor(message: string) {
    super("PREVIEW_BINDING_REQUIRED", message, 422);
    this.name = "PreviewWindowUnavailable";
  }
}

/**
 * DX-121: `max_bars` evaluated bars from `cursor_from` plus up to
 * `lead_in_bars` bars before it, read with the S3 scan (≤ 6 144 bars, never
 * filling a gap). Rows keep the decimal strings the source published.
 */
export async function readPreviewWindow(market: Pick<AiNativeMarketContextService, "scan">, binding: AiNativeMarketBinding,
  window: AiNativePreviewWindow): Promise<PreviewWindowBars> {
  if (binding.source_kind === "DATASET") throw new AiNativeError("PREVIEW_BINDING_REQUIRED", "Dataset bars are not readable here; pin a VENUE or FIXTURE market context (BR-39).", 422);
  let from: number;
  try {
    from = parseBarsCursor(window.cursor_from, binding);
  } catch {
    throw new AiNativeError("AI_NATIVE_PREVIEW_INVALID", "The window cursor does not belong to this market context.", 400);
  }
  const leadStart = Math.max(binding.range.start_inclusive_utc_ms, from - window.lead_in_bars * binding.interval_ms);
  const leadSlots = Math.round((from - leadStart) / binding.interval_ms);
  const scan = await market.scan(binding, `t:${leadStart}`, leadSlots + window.max_bars);
  const lead = scan.bars.filter((bar) => bar.t_open_utc_ms < from);
  const evaluated = scan.bars.filter((bar) => bar.t_open_utc_ms >= from).slice(0, window.max_bars);
  if (evaluated.length === 0) throw new PreviewWindowUnavailable("The window holds no bar to evaluate; choose another range of the market context.");
  const bars = [...lead, ...evaluated];
  const rows = bars.map((bar) => ({ t_open_utc_ms: bar.t_open_utc_ms, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume }));
  const end = bars.at(-1)!.t_open_utc_ms + binding.interval_ms;
  const gaps = gapsWithin(bars, binding.interval_ms, bars[0]!.t_open_utc_ms, end);
  return {
    binding_ref: binding.binding_ref,
    source_kind: binding.source_kind,
    interval_ms: binding.interval_ms,
    rows,
    gaps,
    lead_in_count: lead.length,
    evaluation_count: evaluated.length,
    digest: sha256Digest(rows),
    first_evaluated_utc_ms: evaluated[0]!.t_open_utc_ms,
  };
}

// ----------------------------------------------------- latest request wins

export interface ScopeEntry {
  preview: PreviewRow;
  /** Latest attempt status of its own job, or of the preview it reuses. */
  status: AiNativeAnalysisStatus;
  reason: string | null;
  /** When it reached a terminal state (a reuse is terminal when created), null while queued or running. */
  terminalAtUtcMs: number | null;
}

export interface ScopeVerdict {
  status: AiNativePreviewStatus;
  current: boolean;
}

/** `PREVIEW_SUPERSEDED` is the reason of a QUEUED attempt cancelled because a newer request of its scope arrived. */
export const PREVIEW_SUPERSEDED_REASON = "PREVIEW_SUPERSEDED";

/**
 * DX-122 for one scope `(draft, mode)`: a preview is SUPERSEDED when a newer
 * request of the scope was created before it reached a terminal state (it
 * never becomes current, even when it finishes later); `current` is the
 * newest SUCCEEDED, not superseded preview whose target is still the head or
 * the open proposal; `running` is the newest request still queued or running.
 */
export function deriveScope(entries: readonly ScopeEntry[], targetIsLive: (preview: PreviewRow) => boolean): {
  verdicts: Map<string, ScopeVerdict>; currentId: string | null; runningId: string | null; newest: ScopeEntry | null;
} {
  const ordered = [...entries].sort((a, b) => b.preview.request_seq - a.preview.request_seq);
  const verdicts = new Map<string, ScopeVerdict>();
  let currentId: string | null = null;
  let runningId: string | null = null;
  for (const [index, entry] of ordered.entries()) {
    const newer = ordered.slice(0, index);
    const overtaken = newer.some((item) => entry.terminalAtUtcMs === null || item.preview.created_at_utc_ms <= entry.terminalAtUtcMs);
    const superseded = entry.reason === PREVIEW_SUPERSEDED_REASON || (newer.length > 0 && overtaken);
    const status: AiNativePreviewStatus = superseded ? "SUPERSEDED" : entry.status;
    const current = currentId === null && !superseded && entry.status === "SUCCEEDED" && targetIsLive(entry.preview);
    if (current) currentId = entry.preview.preview_id;
    if (index === 0 && !TERMINAL_ANALYSIS_STATUSES.has(entry.status)) runningId = entry.preview.preview_id;
    verdicts.set(entry.preview.preview_id, { status, current });
  }
  return { verdicts, currentId, runningId, newest: ordered[0] ?? null };
}

/** Latest state, terminal time and reason of one attempt's state rows. */
export function attemptFacts(rows: readonly AttemptStateRow[]): { latest: AttemptStateRow | null; terminalAtUtcMs: number | null } {
  const sorted = [...rows].sort((a, b) => a.seq - b.seq);
  const latest = sorted.at(-1) ?? null;
  return { latest, terminalAtUtcMs: latest && TERMINAL_ANALYSIS_STATUSES.has(latest.status) ? latest.at_utc_ms : null };
}

// ------------------------------------------------------- artifact projection

export const PREVIEW_SERIES_ARTIFACTS = {
  CANDIDATE: "target_candidate",
  BASELINE: "target_baseline",
  SECOND_WINDOW: "target_second",
  PERTURBED: "target_perturbed",
} as const;
export type PreviewSeriesRole = keyof typeof PREVIEW_SERIES_ARTIFACTS;

/** The series a mode produces (`run_preview.py:_compute`). */
export function expectedSeries(mode: AiNativePreviewMode, hasBaseline: boolean): PreviewSeriesRole[] {
  if (mode === "OVERLAP") return ["CANDIDATE", "SECOND_WINDOW"];
  if (mode === "PREFIX_INVARIANCE") return ["CANDIDATE", "PERTURBED"];
  if (mode === "REFACTOR_PARITY" || hasBaseline) return ["CANDIDATE", "BASELINE"];
  return ["CANDIDATE"];
}

/** Concatenate the TEXT parts of one role and parse the JSON (null when absent or not valid). */
export function textArtifactJson(artifact: ArtifactManifestRow | undefined, role: "CANDIDATE" | "BASELINE"): Record<string, unknown> | null {
  if (!artifact || artifact.state !== "READY" || !artifact.inline_rows) return null;
  const parts = artifact.inline_rows
    .map((row) => AiNativePreviewTextRowSchema.safeParse(row))
    .flatMap((parsed) => (parsed.success && parsed.data.role === role ? [parsed.data] : []))
    .sort((a, b) => a.part - b.part);
  if (parts.length === 0) return null;
  try {
    const value = JSON.parse(parts.map((part) => part.json).join("")) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The loader receipt the worker wrote (strategy, upstream files with sha256, python). */
export function loaderOf(receipt: Record<string, unknown> | null): { strategy: "RESEARCH_CHILD" | "DEFINITION_FILE" | null; files: { path: string; sha256: string }[]; python: string | null } | null {
  if (!receipt) return null;
  const strategy = receipt.strategy === "RESEARCH_CHILD" || receipt.strategy === "DEFINITION_FILE" ? receipt.strategy : null;
  const files = Array.isArray(receipt.files)
    ? receipt.files.flatMap((item) => {
      const file = item as { path?: unknown; sha256?: unknown };
      return typeof file.path === "string" && typeof file.sha256 === "string" && /^sha256:[0-9a-f]{64}$/.test(file.sha256) && file.path.length <= 300
        ? [{ path: file.path, sha256: file.sha256 }] : [];
    }).slice(0, 8)
    : [];
  const python = typeof receipt.python === "string" && receipt.python.length > 0 ? receipt.python.slice(0, 32) : null;
  return { strategy, files, python };
}

/** The E2 receipt row (exact tolerance), `not_covered` split back into its fixed lines. */
export function e2Of(artifact: ArtifactManifestRow | undefined): AiNativePreviewE2 | null {
  const parsed = AiNativePreviewE2RowSchema.safeParse(artifact?.state === "READY" ? artifact.inline_rows?.[0] : undefined);
  if (!parsed.success) return null;
  const row = parsed.data;
  return {
    mode: row.mode,
    scope: row.scope,
    compared_bars: row.compared_bars,
    differing_bars: row.differing_bars,
    warmup_excluded: row.warmup_excluded,
    first_difference: row.first_difference_index === null || row.first_difference_t_open_utc_ms === null ? null
      : { index: row.first_difference_index, t_open_utc_ms: row.first_difference_t_open_utc_ms, a: row.first_difference_a, b: row.first_difference_b },
    tolerance: "exact",
    inputs_identical: row.inputs_identical,
    changed_after_cutoff: row.changed_after_cutoff,
    property: row.property,
    not_covered: row.not_covered.split(" | ").map((line) => line.trim()).filter((line) => line.length > 0).slice(0, 16),
  };
}

/** Series rows verbatim; a row that does not match the published row shape is dropped and the page says PARTIAL. */
export function seriesPoints(rows: readonly unknown[]): { points: Array<{ t_open_utc_ms: number; index: number; value: string | null; state: "VALUE" | "WARMUP"; history_spans_gap: boolean | null }>; dropped: number } {
  const points: Array<{ t_open_utc_ms: number; index: number; value: string | null; state: "VALUE" | "WARMUP"; history_spans_gap: boolean | null }> = [];
  let dropped = 0;
  for (const row of rows) {
    const parsed = AiNativePreviewSeriesRowSchema.safeParse(row);
    if (parsed.success) points.push(parsed.data);
    else dropped += 1;
  }
  return { points, dropped };
}

// ------------------------------------------------------- upstream mapping

/** An upstream Import refusal kept with its native code and status (DX-124, DX-125). */
export class AuthoringUpstreamRefused extends AiNativeError {
  constructor(code: "VALIDATION_UPSTREAM_REFUSED" | "REGISTRATION_UPSTREAM_REFUSED" | "VALIDATION_UNAVAILABLE", message: string, status: AiNativeErrorStatus,
    readonly nativeCode: string, readonly nativeStatus: number) {
    super(code, message, status);
    this.name = "AuthoringUpstreamRefused";
  }
}

/**
 * Upstream Import errors keep `native_code` and status: 4xx → the area's
 * `*_UPSTREAM_REFUSED` with the upstream status; 502 / 503 → 503
 * `VALIDATION_UNAVAILABLE` (validation and sources) or
 * `REGISTRATION_UPSTREAM_REFUSED` with status 503 (registration). Anything
 * that is not an Import error is rethrown unchanged.
 * S9-F12 (BR-58, F7-07): an upstream 502 now answers 502 (same code); every
 * other 5xx stays 503.
 */
export function mapUpstreamError(error: unknown, area: "VALIDATION" | "REGISTRATION"): never {
  if (error instanceof ResearchAlphaImportError) {
    const message = error.message.slice(0, 480);
    if (error.status >= 500) {
      const gateway: AiNativeErrorStatus = error.status === 502 ? 502 : 503; // S9-F12 (BR-58)
      if (area === "VALIDATION") throw new AuthoringUpstreamRefused("VALIDATION_UNAVAILABLE", message, gateway, error.code, error.status);
      throw new AuthoringUpstreamRefused("REGISTRATION_UPSTREAM_REFUSED", message, gateway, error.code, error.status);
    }
    // The module answers a closed status set; the upstream status always rides in `details.native_status`.
    const status: AiNativeErrorStatus = ([400, 403, 404, 409, 413, 422] as const).find((value) => value === error.status) ?? 409;
    throw new AuthoringUpstreamRefused(area === "VALIDATION" ? "VALIDATION_UPSTREAM_REFUSED" : "REGISTRATION_UPSTREAM_REFUSED", message, status, error.code, error.status);
  }
  throw error;
}

/** Stable digest of a pins map (sorted keys, values verbatim). */
export function pinsDigestOf(pins: Record<string, number | string | { decimal: string }>): string {
  return sha256Digest(canonicalJson(pins));
}
