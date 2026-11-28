/**
 * S7-B2 (DX-216, DX-217, Q-10) · deterministic compaction: pure functions,
 * no store, no clock, no model.
 *
 * When at least `AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS` turns fall outside
 * the retained budget since the latest COMPACTION, and none of them holds a
 * TOOL_REQUEST without its TOOL_RESULT (HF-V11-17, H:999), the planner writes
 * one `checkpoints` row of kind COMPACTION whose payload is the structured
 * working state of every covered turn: pinned refs, experiment / plan /
 * approval / command ids, records with kind / state / review status (a
 * retracted record is a tombstone), tool receipts, and the exposure closure.
 * Exact ids, receipts and digests come from structured rows only (H:998);
 * nothing is parsed out of prose and no turn text is kept. The working state
 * is cumulative: a new checkpoint carries the previous one's state forward
 * (`previous_compaction_id`). A dependency change (instruction pack, pins)
 * rebases the latest checkpoint into a new one, so a stale checkpoint is never
 * delivered as the latest (HF-V11-19).
 *
 * The SUMMARY exposure rows (DX-217) are one per distinct source of the
 * closure, written once with the checkpoint; every row carries the closure
 * policy: EXPOSURE_REQUIRES_REVIEW as soon as one source requires review or
 * the closure is truncated (HF-V11-11, HF-V1-19, UXB-T075).
 */

import type { AiNativeCompactionWorkingState } from "./context.contract";
import type { AiNativeContextRef, AiNativeExposurePolicy } from "../session.contract";
import type { ExposureRow } from "../session.store";
import { canonicalJson, jsonbTextBytes, sha256Digest } from "./canonical";

export const COMPACTION_SCHEMA_VERSION = "ai_native.compaction.v1";
/** Migration 145: `checkpoints.payload` ≤ 65 536 bytes. */
export const COMPACTION_PAYLOAD_MAX_BYTES = 65_536;
export const COMPACTION_LIMITS = Object.freeze({
  pinnedRefs: 32,
  experimentIds: 8,
  planRevisionIds: 8,
  approvalIds: 8,
  commandIds: 16,
  records: 64,
  toolReceipts: 64,
  exposureIds: 256,
});

/** The basis a checkpoint was built on; a change rebases it (HF-V11-19). */
export interface CompactionBasis {
  instruction_pack_digest: string;
  pins_digest: string;
}

export interface CompactionPayload {
  schema_version: typeof COMPACTION_SCHEMA_VERSION;
  covers: { from_turn_id: string; through_turn_id: string; turn_count: number };
  previous_compaction_id: string | null;
  working_state: AiNativeCompactionWorkingState;
  exposure_closure: { exposure_ids: string[]; policy: AiNativeExposurePolicy; truncated: boolean };
  basis: CompactionBasis;
  reason: "THRESHOLD" | "DEPENDENCY_CHANGED";
  truncated: boolean;
  digest: string;
}

export interface CompactionTurn {
  turn_id: string;
  role: "USER" | "AGENT";
}

/** One TOOL_REQUEST / TOOL_RESULT checkpoint of a covered turn (structured row, never prose). */
export interface ToolCheckpointFact {
  turn_id: string;
  tool_call_id: string;
  kind: "TOOL_REQUEST" | "TOOL_RESULT";
  name: string | null;
  outcome: string | null;
  operation_receipt_ref: string | null;
  card: unknown;
}

export interface CompactionRecordFact {
  record_id: string;
  kind: "OBSERVATION" | "ASSESSMENT" | "DECISION";
  state: "PROPOSED" | "ACCEPTED" | "SUPERSEDED" | "REJECTED" | null;
  review_status: "RECORDED" | "PROPOSED" | null;
  retracted: boolean;
}

export interface CompactionFacts {
  pinned_refs: readonly AiNativeContextRef[];
  experiment_ids: readonly string[];
  plan_revision_ids: readonly string[];
  approval_ids: readonly string[];
  command_ids: readonly string[];
  records: readonly CompactionRecordFact[];
  tool_checkpoints: readonly ToolCheckpointFact[];
  /** Ledger rows of the covered turns (TOOL / PROMPT / CARD) and of the previous closure. */
  exposures: readonly ExposureRow[];
}

/** Turn ids of TOOL_REQUEST checkpoints without a TOOL_RESULT of the same call on the same turn. */
export function openToolCalls(checkpoints: readonly ToolCheckpointFact[]): string[] {
  const answered = new Set(checkpoints.filter((row) => row.kind === "TOOL_RESULT").map((row) => `${row.turn_id}\u0000${row.tool_call_id}`));
  return [...new Set(checkpoints.filter((row) => row.kind === "TOOL_REQUEST" && !answered.has(`${row.turn_id}\u0000${row.tool_call_id}`))
    .map((row) => row.tool_call_id))].sort();
}

export type CompactionDecision =
  | { kind: "NONE"; reason: "NOTHING_DROPPED" | "BELOW_THRESHOLD"; dropped: number }
  | { kind: "BLOCKED"; reason: "OPEN_TOOL_CALL"; dropped: number; tool_call_ids: string[] }
  | { kind: "COMPACT"; reason: "THRESHOLD" | "DEPENDENCY_CHANGED"; dropped: number; include_dropped: boolean };

/**
 * Eligibility (DX-216): `dropped` = turns outside the retained budget since
 * the latest checkpoint. A threshold compaction needs ≥ `minDropped` of them
 * and no open tool call among them; a dependency change of the latest
 * checkpoint always rebases it (covering the dropped turns too unless one of
 * them holds an open call).
 */
export function compactionEligibility(input: {
  dropped: readonly CompactionTurn[];
  minDropped: number;
  openToolCallIds: readonly string[];
  previous: CompactionPayload | null;
  basis: CompactionBasis;
}): CompactionDecision {
  const dropped = input.dropped.length;
  const stale = input.previous !== null && canonicalJson(input.previous.basis) !== canonicalJson(input.basis);
  if (stale) return { kind: "COMPACT", reason: "DEPENDENCY_CHANGED", dropped, include_dropped: dropped > 0 && input.openToolCallIds.length === 0 };
  if (dropped === 0) return { kind: "NONE", reason: "NOTHING_DROPPED", dropped };
  if (dropped < input.minDropped) return { kind: "NONE", reason: "BELOW_THRESHOLD", dropped };
  if (input.openToolCallIds.length > 0) return { kind: "BLOCKED", reason: "OPEN_TOOL_CALL", dropped, tool_call_ids: [...input.openToolCallIds] };
  return { kind: "COMPACT", reason: "THRESHOLD", dropped, include_dropped: true };
}

/** Order-preserving, duplicate-free merge capped at `limit`; `overflow` says something was cut. */
function mergeCapped<T>(previous: readonly T[], next: readonly T[], key: (item: T) => string, limit: number): { items: T[]; overflow: boolean } {
  const seen = new Map<string, T>();
  for (const item of [...previous, ...next]) seen.set(key(item), item);
  const all = [...seen.values()];
  return { items: all.slice(0, limit), overflow: all.length > limit };
}

/** `aiNativeTool<Name>` for a tool receipt whose card names no operation (`experiments.prepare` → `aiNativeToolExperimentsPrepare`). */
export function toolOperationId(name: string): string {
  const pascal = name.split(/[._]/).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join("");
  return `aiNativeTool${pascal}`.slice(0, 128);
}

const OPERATION_PATTERN = /^(research|aiNative)[A-Za-z0-9]{2,120}$/;

function receiptOperationId(request: ToolCheckpointFact | undefined, result: ToolCheckpointFact): string {
  const card = result.card as { kind?: string; operation_id?: unknown } | null | undefined;
  if (card && typeof card.operation_id === "string" && OPERATION_PATTERN.test(card.operation_id)) return card.operation_id;
  return toolOperationId(request?.name ?? result.name ?? "unknown.tool");
}

/** Records named by a MEMORY_PROPOSAL card of a covered turn (the agent's own proposals; ids verbatim). */
export function proposedRecordIds(checkpoints: readonly ToolCheckpointFact[]): string[] {
  const ids: string[] = [];
  for (const row of checkpoints) {
    const card = row.card as { kind?: string; records?: Array<{ record_id?: unknown }> } | null | undefined;
    if (row.kind !== "TOOL_RESULT" || card?.kind !== "MEMORY_PROPOSAL" || !Array.isArray(card.records)) continue;
    for (const record of card.records) if (typeof record.record_id === "string") ids.push(record.record_id);
  }
  return [...new Set(ids)];
}

const policyRank = (policy: AiNativeExposurePolicy) => (policy === "EXPOSURE_REQUIRES_REVIEW" ? 1 : 0);

/**
 * Build the payload of the next checkpoint (cumulative over `previous`).
 * `maxBytes` is the migration 145 bound (measured as `jsonb::text`); over it the lists are halved until
 * it fits, `truncated` is set and the closure policy turns REQUIRES_REVIEW.
 */
export function buildCompaction(input: {
  previous: { checkpoint_id: string; payload: CompactionPayload } | null;
  coveredTurns: readonly CompactionTurn[];
  facts: CompactionFacts;
  basis: CompactionBasis;
  reason: "THRESHOLD" | "DEPENDENCY_CHANGED";
  maxBytes?: number;
  /**
   * S11-C1 (A: §4.4): false when the work moved to another alpha: the previous working state (records, receipts,
   * experiment ids) stays behind; the covers, the chain and the exposure closure are kept (exposure is never reset).
   */
  carryWorkingState?: boolean;
}): CompactionPayload {
  const prev = input.previous?.payload ?? null;
  const covered = input.coveredTurns;
  const covers = prev
    ? {
      from_turn_id: prev.covers.from_turn_id,
      through_turn_id: covered.length > 0 ? covered[covered.length - 1].turn_id : prev.covers.through_turn_id,
      // The public contract bounds the cumulative count at 10 000 turns.
      turn_count: Math.min(prev.covers.turn_count + covered.length, 10_000),
    }
    : { from_turn_id: covered[0].turn_id, through_turn_id: covered[covered.length - 1].turn_id, turn_count: covered.length };

  let truncated = false;
  const keep = <T>(merged: { items: T[]; overflow: boolean }): T[] => {
    truncated ||= merged.overflow;
    return merged.items;
  };
  const ws = input.carryWorkingState === false ? undefined : prev?.working_state; // S11-C1 (A: §4.4)
  // Pins are the current binding (never the stale ones of a rebased checkpoint).
  const pinned = keep({ items: input.facts.pinned_refs.slice(0, COMPACTION_LIMITS.pinnedRefs).map((ref) => ({ ref_kind: ref.ref_kind, ref: ref.ref })),
    overflow: input.facts.pinned_refs.length > COMPACTION_LIMITS.pinnedRefs });
  const id = (value: string) => value;
  const requests = new Map(input.facts.tool_checkpoints.filter((row) => row.kind === "TOOL_REQUEST").map((row) => [`${row.turn_id}\u0000${row.tool_call_id}`, row]));
  const receipts = input.facts.tool_checkpoints
    .filter((row) => row.kind === "TOOL_RESULT" && row.outcome === "SUCCEEDED" && typeof row.operation_receipt_ref === "string" && row.operation_receipt_ref.length > 0)
    .map((row) => ({
      tool_call_id: row.tool_call_id.slice(0, 200),
      operation_id: receiptOperationId(requests.get(`${row.turn_id}\u0000${row.tool_call_id}`), row),
      ref: (row.operation_receipt_ref as string).slice(0, 200),
    }));
  const records = input.facts.records.map((record) => record.retracted
    ? { record_id: record.record_id, kind: record.kind, state: null, review_status: null, retracted: true }
    : { record_id: record.record_id, kind: record.kind, state: record.state, review_status: record.review_status, retracted: false });

  const working_state: AiNativeCompactionWorkingState = {
    pinned_refs: pinned,
    experiment_ids: keep(mergeCapped(ws?.experiment_ids ?? [], input.facts.experiment_ids, id, COMPACTION_LIMITS.experimentIds)),
    plan_revision_ids: keep(mergeCapped(ws?.plan_revision_ids ?? [], input.facts.plan_revision_ids, id, COMPACTION_LIMITS.planRevisionIds)),
    approval_ids: keep(mergeCapped(ws?.approval_ids ?? [], input.facts.approval_ids, id, COMPACTION_LIMITS.approvalIds)),
    command_ids: keep(mergeCapped(ws?.command_ids ?? [], input.facts.command_ids, id, COMPACTION_LIMITS.commandIds)),
    records: keep(mergeCapped(ws?.records ?? [], records, (record) => record.record_id, COMPACTION_LIMITS.records)),
    tool_receipts: keep(mergeCapped(ws?.tool_receipts ?? [], receipts, (receipt) => receipt.tool_call_id, COMPACTION_LIMITS.toolReceipts)),
  };

  const sources = input.facts.exposures.filter((row) => row.channel !== "SUMMARY");
  const exposureIds = mergeCapped(prev?.exposure_closure.exposure_ids ?? [], sources.map((row) => row.exposure_id), id, COMPACTION_LIMITS.exposureIds);
  let closureTruncated = (prev?.exposure_closure.truncated ?? false) || exposureIds.overflow;
  let worst = Math.max(prev ? policyRank(prev.exposure_closure.policy) : 0, ...sources.map((row) => policyRank(row.policy)));

  const assemble = (): CompactionPayload => {
    const anyTruncated = truncated || closureTruncated;
    const policy: AiNativeExposurePolicy = anyTruncated || worst > 0 ? "EXPOSURE_REQUIRES_REVIEW" : "EXPOSED";
    const body = {
      schema_version: COMPACTION_SCHEMA_VERSION,
      covers,
      previous_compaction_id: input.previous?.checkpoint_id ?? null,
      working_state,
      exposure_closure: { exposure_ids: exposureIds.items, policy, truncated: closureTruncated },
      basis: input.basis,
      reason: input.reason,
      truncated: anyTruncated,
    } as const;
    return { ...body, digest: sha256Digest(body) };
  };

  const maxBytes = input.maxBytes ?? COMPACTION_PAYLOAD_MAX_BYTES;
  let payload = assemble();
  // Size cap: halve the longest lists until the payload fits (never silently: truncated + REQUIRES_REVIEW).
  for (let guard = 0; jsonbTextBytes(payload) > maxBytes && guard < 32; guard += 1) {
    truncated = true;
    closureTruncated = true;
    worst = 1;
    working_state.tool_receipts = working_state.tool_receipts.slice(0, Math.floor(working_state.tool_receipts.length / 2));
    working_state.records = working_state.records.slice(0, Math.floor(working_state.records.length / 2));
    working_state.pinned_refs = working_state.pinned_refs.slice(0, Math.floor(working_state.pinned_refs.length / 2));
    exposureIds.items = exposureIds.items.slice(0, Math.floor(exposureIds.items.length / 2));
    payload = assemble();
  }
  return payload;
}

/** The digest a payload claims, recomputed (a stored payload whose digest does not match is never delivered). */
export function compactionDigestOf(payload: Omit<CompactionPayload, "digest"> & { digest?: string }): string {
  const { digest: _digest, ...body } = payload;
  return sha256Digest(body);
}

/**
 * DX-217: one SUMMARY row per distinct source (operation, group, ref) of the
 * closure; every row carries the closure policy and its complete / truncated.
 */
export function summaryExposureRows(input: {
  payload: CompactionPayload;
  sources: readonly ExposureRow[];
  session: { session_id: string; workspace_id: string };
  task_id: string;
  turn_id: string;
  deliveredAtUtcMs: number;
  newId: () => string;
}): ExposureRow[] {
  const included = new Set(input.payload.exposure_closure.exposure_ids);
  const distinct = new Map<string, ExposureRow>();
  for (const row of input.sources) {
    if (row.channel === "SUMMARY" || !included.has(row.exposure_id)) continue;
    const key = canonicalJson({ operation_id: row.operation_id, group: row.group, ref: row.ref });
    if (!distinct.has(key)) distinct.set(key, row);
  }
  const truncated = input.payload.exposure_closure.truncated;
  const policy = input.payload.exposure_closure.policy;
  return [...distinct.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)).map(([, source]) => ({
    exposure_id: input.newId(),
    workspace_id: input.session.workspace_id,
    session_id: input.session.session_id,
    task_id: input.task_id,
    turn_id: input.turn_id,
    tool_call_id: null,
    channel: "SUMMARY" as const,
    operation_id: source.operation_id,
    group: source.group,
    source_kind: source.source_kind,
    ref: source.ref,
    complete: !truncated,
    truncated,
    lane_state: source.lane_state,
    delivered_at_utc_ms: input.deliveredAtUtcMs,
    policy,
  }));
}
