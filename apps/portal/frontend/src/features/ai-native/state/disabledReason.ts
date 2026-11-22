/**
 * S9-F12 (F12-Q2-1, F12-A1-5) · the local preconditions a disabled AI Native
 * control states when the server sent no reason for it (guard
 * `src/execution/disabledReason.test.ts`, §3.5). A control that has a server
 * affordance keeps the server's reason; these sentences cover only what the
 * browser itself knows: a request of this control in flight, or the edge of a
 * list the control steps through.
 */
export const LOCAL_DISABLED_REASON = {
  /** The control's own request was sent once; nothing is sent twice. */
  pending: "sent · waiting for the server's answer",
  noBars: "no bars drawn · nothing to step through",
  firstBar: "the cursor is on the first bar",
  lastBar: "the cursor is on the last bar",
  noCursor: "no bar selected · nothing to clear",
  firstHunk: "this is the first hunk",
  lastHunk: "this is the last hunk",
  /** S12-P13: the draft is on screen but the snapshot read before it was created still says there is none. */
  snapshotBehind: "updating · the session has not read this draft yet",
} as const;

// S12-P4A (A2 §2.1, QE-T048): two kinds of "disabled", never mixed.
/**
 * Why a control cannot be pressed, as a kind the UI and the code both carry
 * (`data-reason-kind`, A2 §2.1 "two columns"):
 *
 *  - `NOT_BUILT` — the AI Native side has not written this yet. It is work
 *    to do, never a finished safe state: after S12-P4A no core control may
 *    carry it (guard `s12P4aReasonKinds.test.ts`; the only allowlisted ones
 *    are the P4B task controls whose server contract is pending).
 *  - `NOT_PERMITTED` — the reader's role or ACL refuses it.
 *  - `NOT_ENABLED` — a capability or flag is off in this cell, or the
 *    session does not offer the action (an absent affordance is never
 *    "enabled").
 *  - `UPSTREAM` — a producer outside AI Native (QuantBT, provider, worker)
 *    does not support or answer it.
 *  - `SOURCE_INVALID` — the source, plan or evidence it needs is missing,
 *    stale or not valid yet.
 *  - `PRECONDITION` — a state of this session that the reader can reach
 *    (no session yet, nothing to resume, a request already in flight, the
 *    edge of a list).
 */
export type DisabledKind = "NOT_BUILT" | "NOT_PERMITTED" | "NOT_ENABLED" | "UPSTREAM" | "SOURCE_INVALID" | "PRECONDITION";

/** The typed kinds (everything but `NOT_BUILT`): a control may stay disabled with one of these and its visible reason. */
export const TYPED_DISABLED_KINDS: readonly DisabledKind[] = ["NOT_PERMITTED", "NOT_ENABLED", "UPSTREAM", "SOURCE_INVALID", "PRECONDITION"];

/** The words in front of a `NOT_BUILT` reason, so the reader sees it is missing work, not a rule. */
export const NOT_BUILT_PREFIX = "not built yet";

/** The kind of every closed server reason (DX-31). An unknown code reads as `NOT_ENABLED` (the server did not offer it). */
const REASON_KIND: Record<string, DisabledKind> = {
  AI_NATIVE_REASON_NONE: "PRECONDITION",
  AI_NATIVE_REASON_NO_SESSION: "PRECONDITION",
  AI_NATIVE_REASON_NO_WORKSPACE: "PRECONDITION",
  AI_NATIVE_REASON_NO_TASK: "PRECONDITION",
  AI_NATIVE_REASON_TASK_BUSY: "PRECONDITION",
  AI_NATIVE_REASON_TASK_NOT_RUNNING: "PRECONDITION",
  AI_NATIVE_REASON_INTERACTION_STALE: "PRECONDITION",
  AI_NATIVE_REASON_FLAG_OFF: "NOT_ENABLED",
  AI_NATIVE_REASON_NOT_IN_PHASE: "NOT_ENABLED",
  AI_NATIVE_REASON_PERMISSION: "NOT_PERMITTED",
  AI_NATIVE_REASON_PROVIDER_UNAVAILABLE: "UPSTREAM",
  AI_NATIVE_REASON_BUDGET: "PRECONDITION",
  AI_NATIVE_REASON_NO_DRAFT: "SOURCE_INVALID",
  AI_NATIVE_REASON_NO_PROPOSAL: "PRECONDITION",
  AI_NATIVE_REASON_ALREADY_APPLIED: "PRECONDITION",
  AI_NATIVE_REASON_PROPOSAL_STALE: "SOURCE_INVALID",
  AI_NATIVE_REASON_HEAD_REGISTERED: "SOURCE_INVALID",
  AI_NATIVE_REASON_SOURCE_EMPTY: "SOURCE_INVALID",
  AI_NATIVE_REASON_NO_MARKET_BINDING: "SOURCE_INVALID",
  AI_NATIVE_REASON_VALIDATION_REQUIRED: "SOURCE_INVALID",
  AI_NATIVE_REASON_VALIDATION_STALE: "SOURCE_INVALID",
  AI_NATIVE_REASON_NO_EXPERIMENT: "SOURCE_INVALID",
  AI_NATIVE_REASON_NO_COMMAND: "PRECONDITION",
  AI_NATIVE_REASON_PLAN_INCOMPLETE: "SOURCE_INVALID",
  AI_NATIVE_REASON_PLAN_SUPERSEDED: "SOURCE_INVALID",
  AI_NATIVE_REASON_APPROVAL_VALID: "PRECONDITION",
  AI_NATIVE_REASON_APPROVAL_EXPIRED: "SOURCE_INVALID",
  AI_NATIVE_REASON_DEPENDENCY_REQUIRED: "UPSTREAM",
  AI_NATIVE_REASON_PROBE_ALLOWANCE_EXHAUSTED: "PRECONDITION",
  AI_NATIVE_REASON_RETRY_NOT_YET: "PRECONDITION",
  AI_NATIVE_REASON_RECONCILE_NOT_APPLICABLE: "PRECONDITION",
  AI_NATIVE_REASON_DISPATCH_PAUSED: "PRECONDITION",
  AI_NATIVE_REASON_NOT_PAUSED: "PRECONDITION",
  AI_NATIVE_REASON_APPROVAL_REVOKED: "SOURCE_INVALID",
  AI_NATIVE_REASON_PACING_RUN_ACTIVE: "PRECONDITION",
  AI_NATIVE_REASON_NOTHING_REMAINING: "PRECONDITION",
  AI_NATIVE_REASON_RUN_BUDGET_EXHAUSTED: "PRECONDITION",
  AI_NATIVE_REASON_REUSE_UNAVAILABLE: "UPSTREAM",
  AI_NATIVE_REASON_STEER_NOT_APPLICABLE: "PRECONDITION",
  AI_NATIVE_REASON_CANCEL_NOT_AVAILABLE: "UPSTREAM",
  AI_NATIVE_REASON_RUN_TERMINAL: "PRECONDITION",
  AI_NATIVE_REASON_EVIDENCE_NOT_READY: "SOURCE_INVALID",
  AI_NATIVE_REASON_REVIEW_IN_PROGRESS: "PRECONDITION",
  AI_NATIVE_REASON_REVIEW_BUDGET_EXHAUSTED: "PRECONDITION",
  AI_NATIVE_REASON_NO_ALPHA: "SOURCE_INVALID",
  AI_NATIVE_REASON_DECISION_NOT_PROPOSED: "PRECONDITION",
  AI_NATIVE_REASON_RECORD_NOT_RETRACTABLE: "PRECONDITION",
  AI_NATIVE_REASON_CAPSULE_TARGET_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_REASON_NO_REGISTERED_VERSION: "SOURCE_INVALID",
  AI_NATIVE_REASON_SINGLE_PROVIDER: "PRECONDITION",
  AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED: "NOT_PERMITTED",
  AI_NATIVE_REASON_EGRESS_CONSENT_REQUIRED: "PRECONDITION",
  AI_NATIVE_REASON_PROVIDER_RECONNECT_REQUIRED: "UPSTREAM",
  AI_NATIVE_REASON_PROVIDER_INCOMPATIBLE: "UPSTREAM",
  AI_NATIVE_REASON_NO_SETTLED_TURN: "PRECONDITION",
  AI_NATIVE_REASON_BRANCH_DEPTH_EXCEEDED: "PRECONDITION",
  AI_NATIVE_REASON_SCOPE_ALREADY_RETROSPECTIVE: "PRECONDITION",
  AI_NATIVE_REASON_NO_EPISODE_ANALYSIS: "SOURCE_INVALID",
  AI_NATIVE_REASON_NOT_COMPARABLE: "SOURCE_INVALID",
};

/** The kind of a server reason code; never `NOT_BUILT` (the server only names typed reasons). */
export function reasonKindOf(reasonCode: string | null | undefined): DisabledKind {
  if (!reasonCode) return "NOT_ENABLED";
  return REASON_KIND[reasonCode] ?? "NOT_ENABLED";
}

/** Every code the table classifies (the test checks it covers the closed enum). */
export const CLASSIFIED_REASON_CODES: readonly string[] = Object.keys(REASON_KIND);
// end S12-P4A
