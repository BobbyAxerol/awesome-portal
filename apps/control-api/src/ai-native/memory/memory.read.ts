/**
 * S7-B1 · shared database reads of the memory services (scope-only, inside a
 * caller's unit): the newest window of a session's events, the runs a session
 * holds a persisted receipt of, the non-retracted records of an alpha with
 * what the finding checks need, and the source alphas of a plan revision.
 *
 * What these reads never do: call upstream, write, read another workspace,
 * or take a value from a card (cards carry no C06 values, BR-34).
 */

import { sha256Digest } from "../context/canonical";
import type { AiNativeExperimentsTx, PlanRevisionRow } from "../experiments/experiments.store";
import { isBatchSpec } from "../experiments/batch.logic";
import type { AiNativeProfileTx, ProfileRecordRow } from "../profile/profile.repository";
import { AiNativeToolCardSchema, type AiNativeToolCard } from "../session.contract";
import type { AiNativeTx, EventRow } from "../session.store";
import { AI_NATIVE_MEMORY_READ_LIMITS, type ReviewAttemptRow } from "./memory.store";
import { parseEvidenceRef } from "./memory.ports";
import type { FindingFacts } from "./findings";

/** Strong, opaque ETag over the facts a memory representation depends on (the session service's format, without importing it). */
export function memoryEtag(kind: string, facts: unknown): string {
  return `"an-${kind}-${sha256Digest(facts).slice(7, 39)}"`;
}

export function parseToolCard(raw: unknown): AiNativeToolCard | null {
  const parsed = AiNativeToolCardSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** The newest ≤ 2 000 events of a session in ascending order; `truncated` when older ones exist. */
export async function recentSessionEvents(tx: AiNativeTx, sessionId: string): Promise<{ events: EventRow[]; truncated: boolean }> {
  const tallies = await tx.sessionTallies(sessionId);
  const from = Math.max(0, tallies.event_cursor - AI_NATIVE_MEMORY_READ_LIMITS.eventsScanned);
  const events: EventRow[] = [];
  for (let after = from; after < tallies.event_cursor && events.length < AI_NATIVE_MEMORY_READ_LIMITS.eventsScanned;) {
    const page = await tx.listEvents(sessionId, after, AI_NATIVE_MEMORY_READ_LIMITS.eventsPage);
    if (page.length === 0) break;
    events.push(...page);
    after = page[page.length - 1].sequence;
  }
  return { events, truncated: from > 0 };
}

/** Runs a persisted card (EVIDENCE, any READ_RECEIPT ref) or a review request's read names in this session. */
export function receiptRunIdsOf(events: readonly EventRow[], attempts: readonly ReviewAttemptRow[]): Set<string> {
  const runs = new Set<string>();
  for (const event of events) {
    if (event.type !== "tool.call.completed" || event.payload.card === undefined) continue;
    const card = parseToolCard(event.payload.card);
    if (card?.kind === "EVIDENCE") runs.add(card.run_id);
    else if (card?.kind === "READ_RECEIPT" && card.ref.run_id !== undefined) runs.add(card.ref.run_id);
  }
  for (const attempt of attempts) for (const read of attempt.evidence_read) if (read.revision !== null) runs.add(read.run_id);
  return runs;
}

/** The PRESENT source (run, metric) of a stored observation body, or null. */
export function presentSourceOf(row: Pick<ProfileRecordRow, "kind" | "body">): { run_id: string; metric_id: string } | null {
  if (row.kind !== "OBSERVATION") return null;
  const value = row.body.value as { state?: string; metric_id?: string; evidence_ref?: string } | null | undefined;
  if (value?.state !== "PRESENT" || typeof value.evidence_ref !== "string" || typeof value.metric_id !== "string") return null;
  const ref = parseEvidenceRef(value.evidence_ref);
  return ref ? { run_id: ref.run_id, metric_id: value.metric_id } : null;
}

/** Non-retracted records of an alpha (≤ 200 per kind) keyed by id, for the finding checks. */
export async function alphaRecordFacts(tx: AiNativeProfileTx, workspaceId: string, alphaId: string): Promise<FindingFacts["records"]> {
  const rows = [
    ...await tx.listRecords(workspaceId, alphaId, "OBSERVATION", null, 200),
    ...await tx.listRecords(workspaceId, alphaId, "ASSESSMENT", null, 200),
    ...await tx.listRecords(workspaceId, alphaId, "DECISION", null, 200),
  ];
  const retracted = new Set((rows.length > 0 ? await tx.retractionsOf(rows.map((row) => row.record_id)) : []).map((row) => row.record_id));
  return new Map(rows.filter((row) => !retracted.has(row.record_id)).map((row) => [row.record_id, { kind: row.kind, present: presentSourceOf(row) }] as const));
}

/** The registered source alphas a plan revision tests (a probe's source, a batch's configs). */
export function sourceAlphasOf(plan: Pick<PlanRevisionRow, "spec">): string[] {
  const sources = isBatchSpec(plan.spec) ? plan.spec.configs.map((config) => config.source) : [plan.spec.source];
  return [...new Set(sources.flatMap((source) => (source.kind === "REGISTERED_ALPHA_VERSION" ? [source.alpha_id] : [])))];
}

/** Whether a session has an experiment (every S7 experiment is fixed-window: probe or batch). */
export async function sessionHasExperiment(tx: AiNativeExperimentsTx, workspaceId: string, sessionId: string): Promise<boolean> {
  return (await tx.latestExperimentOfSession(workspaceId, sessionId)) !== null;
}
