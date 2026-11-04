/**
 * AI Native Loop — 00 Loop Map counts (S12-P4B; QF-00-07, A2 §9.2) from `GET loop/summary`.
 *
 * Every count is the reader's own rows (scope ACTOR), never a workspace total. A part whose
 * feature flag is off is `null` and named in `absent` with its reason; this file turns that into a
 * visible reason, never a `0`. A `null` the server did not name in `absent` is shown as
 * `not published` — still never a number.
 *
 * What this file never does: add counts up, derive one count from another, or keep a count after
 * a refusal (a refused read is a typed state of its own).
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { aiNativeApi, expectSchema } from "../api/aiNativeClient";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeLoopSummary, AiNativeLoopSummaryPart } from "../api/types";
import { readOptions } from "./verify";

export function useLoopSummary(actor: string, workspaceKey: string) {
  const client = useQueryClient();
  return useQuery(readOptions<AiNativeLoopSummary>(client, aiNativeKeys.loopSummary(actor, workspaceKey), true, (etag, signal) => expectSchema(aiNativeApi.loopSummary({ etag, signal }), "ai_native.loop_summary.v1")));
}

/** One count as the page shows it: the server's integer, or the typed reason it is absent. */
export type LoopCount = { kind: "count"; value: number } | { kind: "absent"; reason: string };

export function loopCount(value: number | null, part: AiNativeLoopSummaryPart | null, summary: Pick<AiNativeLoopSummary, "absent">): LoopCount {
  if (value !== null) return { kind: "count", value };
  const named = part === null ? undefined : summary.absent.find((entry) => entry.part === part);
  return { kind: "absent", reason: named ? `not counted · ${named.reason_code}` : "not published" };
}

/** The words of a count cell (mono number, or the reason). */
export function loopCountText(count: LoopCount): string {
  return count.kind === "count" ? String(count.value) : count.reason;
}

/** True when every count the server published is zero (nothing waits for the reader): a typed empty, not a failure. */
export function loopSummaryEmpty(summary: AiNativeLoopSummary): boolean {
  const values = [
    summary.sessions.active,
    summary.jobs.analyses,
    summary.jobs.previews,
    summary.jobs.experiment_nodes,
    summary.approvals.analysis_approvals,
    summary.approvals.plans_ready,
    summary.attention.failed,
    summary.attention.expired,
    summary.attention.needs_action,
  ];
  return values.every((value) => value === 0 || value === null) && values.some((value) => value === 0);
}
