/**
 * AI Native Loop — screen 04 Verify with QuantBT, the consented continuation
 * of a finite approved batch (S11-B5; BR-76) and the stranded intent words
 * (F8-10).
 *
 * The server derives the continuation on every experiment read (`NONE` /
 * `ACTIVE` / `HELD` / `STOPPED` / `DONE`) and publishes the two rows
 * `experiments.start_continuation` / `experiments.stop_continuation`. While
 * the page is open and the server says ACTIVE, the page asks route 12 for the
 * next node with the continuation id, one request at a time; the server
 * re-checks every gate in the claim transaction. A deferred step (another run
 * still active) waits and asks again; any other refusal stops the page's
 * driver until the server's continuation changes.
 *
 * What this file never does: decide that a batch may continue (the server's
 * state and affordance do), dispatch a node the server did not name, re-send
 * a node whose outcome is unknown, retry a refusal other than the pacing
 * deferral, or keep running once the page is closed.
 */

import type { AiNativeBatchContinuation, AiNativeCommandSummary } from "../api/types";

export const CTA_CONTINUE = "Continue the rest";
export const CTA_STOP_CONTINUE = "Stop continuing";
export const CONTINUE_DOES = "continues while this page is open · one node at a time · stops on any change";
export const CONTINUE_TITLE = "experiments.start_continuation · your consent to run the approved nodes left one at a time while this page is open · never a new approval";
export const STOP_CONTINUE_TITLE = "experiments.stop_continuation · no further node is sent · runs already sent keep running · never cancels a run";
export const STRANDED_REASON = "STRANDED_REPLAY_WINDOW_CLOSED";
export const STRANDED_LINE = "replay window closed · no lookup by intent (BR-14) · reconcile reads the run source · nothing is sent again";

/** Wait before each step: the first at once, then while another run is active (deferred) 5 s, 10 s, 20 s, then every 30 s. */
export const CONTINUATION_TIMING = { stepMs: [0, 5_000, 10_000, 20_000, 30_000] as number[] };

export function stepDelay(deferrals: number): number {
  const table = CONTINUATION_TIMING.stepMs;
  return table[Math.min(Math.max(deferrals, 0), table.length - 1)];
}

/** The idempotency key of one step: one per (continuation, node), so a double tick or a transit retry replays. */
export function continuationStepKey(continuation: Pick<AiNativeBatchContinuation, "continuation_id" | "next_node_id">): string | null {
  return continuation.continuation_id && continuation.next_node_id ? `continue:${continuation.continuation_id}:${continuation.next_node_id}` : null;
}

/** The page drives a step only while the server says ACTIVE with a next node and offers route 12 enabled. */
export function shouldStep(continuation: AiNativeBatchContinuation | null | undefined, dispatchEnabled: boolean): boolean {
  return continuation !== null && continuation !== undefined && continuation.state === "ACTIVE" && dispatchEnabled && continuationStepKey(continuation) !== null;
}

const REASON_WORDS: Record<string, string> = {
  USER_STOPPED: "stopped by you",
  PLAN_SUPERSEDED: "the plan changed (steer or remaining plan) · start again on the new plan after approving it",
  APPROVAL_EXPIRED: "the approval expired · review the remaining work",
  APPROVAL_REVOKED: "the approval was revoked · review the remaining work",
  DISPATCH_PAUSED: "dispatch was paused · resume, then start again",
  NODE_NEEDS_REVIEW: "a node failed before admission · read it before starting again",
  RUN_BUDGET_EXHAUSTED: "the run budget is used up",
  RECONCILE_REQUIRED: "a node's submit outcome is unknown · reconcile it; it resumes then",
  NODE_WAITING_RESOURCE: "a node waits for quota · retry it when offered; it resumes then",
  NOTHING_REMAINING: "no approved node is left to send",
  APPROVER_MEMBERSHIP_ENDED: "the approving person is no longer a member (or rejoined since) · a member starts it again", // S11-F1 (Q1-OBS-3)
};

/** One line for the continuation as the server derived it (the reason code verbatim beside the words). */
export function continuationLine(continuation: AiNativeBatchContinuation | null | undefined): string {
  if (!continuation) return "continuation NOT_PUBLISHED · batch flag off or no batch plan";
  if (continuation.state === "NONE") return "not continuing · each node waits for Run the rest";
  const reason = continuation.reason_code ? ` · ${continuation.reason_code} · ${REASON_WORDS[continuation.reason_code] ?? "read Details"}` : "";
  const next = continuation.state === "ACTIVE" ? ` · next ${continuation.next_node_id ?? "none"} · ${CONTINUE_DOES}` : "";
  return `continuation ${continuation.state} · seq ${continuation.seq}${reason}${next}`;
}

/** F8-10: a command the stranded sweep marked is never reconciled automatically (the answer cannot change); the manual action stays. */
export function autoReconcileAllowed(command: Pick<AiNativeCommandSummary, "reason_code">): boolean {
  return command.reason_code !== STRANDED_REASON;
}
