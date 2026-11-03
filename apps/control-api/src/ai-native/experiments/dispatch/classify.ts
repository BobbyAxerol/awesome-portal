/**
 * S5-B2 · pure classification of upstream answers (DX-147, DX-148, DX-150).
 *
 * Run create (D4, `RS/run-create.service.ts:65-71, :89-94, :363-458,
 * :519-546`): a 202 is ADMITTED; the codes thrown before the intent insert
 * (admission, schema) are FAILED_BEFORE_ADMISSION; `RESEARCH_RUN_PREFLIGHT_STALE`
 * is READY again only on attempt ordinal 1; everything that may follow the
 * insert, and EVERY pair not in the table, is OUTCOME_UNKNOWN
 * (RECONCILE_FIRST), never a retry. Preflight (D1/D2): nothing is a run
 * intent yet, so a 503 `RESEARCH_PREFLIGHT_UNAVAILABLE` waits for the
 * resource, a 4xx is a terminal refusal, anything else leaves the command
 * READY. Evidence readiness is derived from the native fields, shown beside
 * them verbatim, and a run that exists never reads UNBOUND.
 *
 * What it never does: read a message text, re-map a native run status, or
 * turn a 404 into "not accepted" (UXB-T045).
 */

import type { AiNativeCommandState } from "../../session.contract";
import type { AiNativeCommandEvidenceState, AiNativeDispatchOutcomeKind } from "../experiments.contract";
import type { EvidenceAvailabilityBody, UpstreamResult } from "./run-admission.port";

export interface NativeAnswer {
  status: number | null;
  code: string | null;
}

export interface CreateClassification {
  outcome: AiNativeDispatchOutcomeKind;
  state: Extract<AiNativeCommandState, "ADMITTED" | "FAILED_BEFORE_ADMISSION" | "OUTCOME_UNKNOWN" | "READY">;
  /** Where the code sits relative to the upstream intent insert. */
  phase: "ACCEPTED" | "BEFORE_INSERT" | "MAY_FOLLOW_INSERT" | "UNLISTED";
}

/** DX-148 as built: `[status, code, phase]`; a row not listed here is OUTCOME_UNKNOWN. */
export const RUN_CREATE_TABLE: ReadonlyArray<readonly [number, string, "BEFORE_INSERT" | "STALE" | "MAY_FOLLOW_INSERT"]> = Object.freeze([
  [400, "RESEARCH_RUN_CREATE_INVALID", "BEFORE_INSERT"],
  [403, "RESEARCH_RUN_CREATE_FORBIDDEN", "BEFORE_INSERT"],
  [404, "RESEARCH_RUN_NOT_FOUND", "BEFORE_INSERT"],
  [409, "RESEARCH_RUN_ALPHA_NOT_ACTIVE", "BEFORE_INSERT"],
  [409, "RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE", "BEFORE_INSERT"],
  [409, "RESEARCH_RUN_PREFLIGHT_NOT_READY", "BEFORE_INSERT"],
  [409, "RESEARCH_RUN_PREFLIGHT_STALE", "STALE"],
  // `RESEARCH_IDEMPOTENCY_PAYLOAD_CONFLICT` collapses into this pair (`:532-533`, BR-67).
  [409, "RESEARCH_RUN_CREATE_INVALID", "MAY_FOLLOW_INSERT"],
  // A3 U-R1 (BR-67): the typed form of the same conflict; the intent holds a request, so a run may exist under it.
  [409, "RESEARCH_RUN_INTENT_CONFLICT", "MAY_FOLLOW_INSERT"],
  [502, "RESEARCH_RUN_UPSTREAM_REJECTED", "MAY_FOLLOW_INSERT"],
  [503, "RESEARCH_RUN_TRANSPORT_UNKNOWN", "MAY_FOLLOW_INSERT"],
  // Pre-insert only when the producer flag is off; DX-155 checks that flag before D1 (risk 2).
  [503, "RESEARCH_RUN_PRODUCER_UNAVAILABLE", "MAY_FOLLOW_INSERT"],
] as const);

export function classifyRunCreate(answer: NativeAnswer, ordinal: number): CreateClassification {
  if (answer.status === 202) return { outcome: "ADMITTED", state: "ADMITTED", phase: "ACCEPTED" };
  const row = RUN_CREATE_TABLE.find(([status, code]) => status === answer.status && code === answer.code);
  if (!row) return { outcome: "OUTCOME_UNKNOWN", state: "OUTCOME_UNKNOWN", phase: "UNLISTED" };
  switch (row[2]) {
    case "BEFORE_INSERT":
      return { outcome: "FAILED_BEFORE_ADMISSION", state: "FAILED_BEFORE_ADMISSION", phase: "BEFORE_INSERT" };
    case "STALE":
      return ordinal === 1
        ? { outcome: "RETRYABLE_BEFORE_ADMISSION", state: "READY", phase: "BEFORE_INSERT" }
        : { outcome: "OUTCOME_UNKNOWN", state: "OUTCOME_UNKNOWN", phase: "BEFORE_INSERT" };
    case "MAY_FOLLOW_INSERT":
      return { outcome: "OUTCOME_UNKNOWN", state: "OUTCOME_UNKNOWN", phase: "MAY_FOLLOW_INSERT" };
  }
}

/** The status + code of any upstream result (`FAILED` and `ABSENT` carry neither). */
export function nativeOf(result: UpstreamResult<unknown>): NativeAnswer {
  if (result.kind === "OK") return { status: result.status, code: null };
  if (result.kind === "REFUSED") return { status: result.status, code: result.code };
  return { status: null, code: null };
}

export interface PreflightClassification {
  state: Extract<AiNativeCommandState, "WAITING_RESOURCE" | "FAILED_BEFORE_ADMISSION" | "READY">;
  /** `details.retry_after_seconds` verbatim when upstream gave a non-negative integer (D-3: no header is claimed). */
  retry_after_seconds: number | null;
}

/** D2: a refused or failed preflight. Nothing was sent to run create, whatever the answer. */
export function classifyPreflightRefusal(answer: NativeAnswer, details: Record<string, unknown> | null): PreflightClassification {
  if (answer.status === 503 && answer.code === "RESEARCH_PREFLIGHT_UNAVAILABLE") {
    const raw = details?.retry_after_seconds;
    const retry = typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 86_400 ? raw : null;
    return { state: "WAITING_RESOURCE", retry_after_seconds: retry };
  }
  if (answer.status !== null && answer.status >= 400 && answer.status < 500 && answer.code !== null) {
    return { state: "FAILED_BEFORE_ADMISSION", retry_after_seconds: null };
  }
  return { state: "READY", retry_after_seconds: null };
}

/** DX-150 link verify: the run's requested spec must be the node's exact bytes and AlphaVersion. */
export function linkMatches(
  spec: { requested_spec_digest: string; alpha_version_id: string },
  node: { requested_spec_digest: string; requested_spec: Record<string, unknown> },
): boolean {
  const binding = node.requested_spec.alpha_binding as { alpha_version_id?: unknown } | undefined;
  return spec.requested_spec_digest === node.requested_spec_digest.replace(/^sha256:/, "")
    && typeof binding?.alpha_version_id === "string" && spec.alpha_version_id === binding.alpha_version_id;
}

/** The verbatim progress fields a command read shows (DX-150); values are copied, never re-mapped. */
export function progressNative(body: Record<string, unknown>): Record<string, unknown> {
  const current = (body.current ?? null) as Record<string, unknown> | null;
  const progress = (body.progress ?? null) as Record<string, unknown> | null;
  return {
    run_id: body.run_id ?? null,
    availability: body.availability ?? null,
    current: current ? {
      job_state: current.job_state ?? null,
      effective_status: current.effective_status ?? null,
      terminal_resolution: current.terminal_resolution ?? null,
      terminal_materialization: current.terminal_materialization ?? null,
    } : null,
    progress: progress ? { status: progress.status ?? null, readiness: progress.readiness ?? null, source: progress.source ?? null } : null,
  };
}

/**
 * DX-150 evidence readiness of a linked run. PENDING (`PENDING_RUN_EVIDENCE ·
 * readable after seal`) while the mandatory seal or the source callback is
 * outstanding; AVAILABLE / PARTIAL from the Hub; UNAVAILABLE_IN_LANE when the
 * Hub or the run says this lane publishes none; NOT_READABLE when neither
 * read answered. Never UNBOUND: the caller passes only a linked run here.
 */
export function deriveEvidenceState(progress: Record<string, unknown> | null, evidence: EvidenceAvailabilityBody | null): AiNativeCommandEvidenceState {
  const native = progress ? progressNative(progress) : null;
  const mandatory = ((native?.progress as { readiness?: { mandatory?: unknown } } | null)?.readiness?.mandatory ?? null) as string | null;
  const availability = (native?.availability ?? null) as string | null;
  if (progress === null && evidence === null) return "NOT_READABLE";
  if (availability === "CANCELLED_BEFORE_SOURCE" || mandatory === "FAILED") return "UNAVAILABLE_IN_LANE";
  if (availability === "PENDING_SOURCE_CALLBACK" || availability === "QUEUED_NO_SOURCE" || mandatory === "PENDING" || mandatory === "SEALING") return "PENDING";
  if (evidence === null) return progress !== null && mandatory !== "SEALED" ? "PENDING" : "NOT_READABLE";
  switch (evidence.availability.state) {
    case "PENDING_SOURCE_CALLBACK":
      return "PENDING";
    case "NOT_PUBLISHED":
    case "LEGACY_METADATA_ONLY":
    case "NOT_APPLICABLE":
      return "UNAVAILABLE_IN_LANE";
    case "AVAILABLE":
      return evidence.readiness === "COMPLETE" ? "AVAILABLE" : evidence.readiness === "PARTIAL" ? "PARTIAL" : "PENDING";
    default:
      return "NOT_READABLE";
  }
}
