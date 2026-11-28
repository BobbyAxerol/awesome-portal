/**
 * AI Native Loop — refusal mapper (API_AND_TOOL §1 "Errors").
 *
 * The Research rules, reused rather than copied: the screen's words are fixed
 * per resolved state (`REFUSAL_COPY`), the server's sentence is diagnostic
 * detail, a bare status resolves through `stateOfStatus`, and a `401` reports
 * the expired session so the shell's sign-in path takes over.
 *
 * What this module adds is the `AI_NATIVE_<SURFACE>_<KIND>` table, spelled out
 * code by code: a new code is a contract change and should arrive here on
 * purpose, not be classified by a suffix match.
 *
 * What it never does: tell a 403 from a 404. Both resolve to `denied` with the
 * one neutral sentence (F-04), so a session in another workspace and a session
 * that never existed read alike.
 */

import { reportSessionExpired } from "../../../auth/sessionExpiry";
import { PortalApiError } from "../../../lib/api";
import { REFUSAL_COPY, refusalDetail, stateOfStatus } from "../../../research/researchRefusal";
import type { ResearchState } from "../../../research/state";
import type { AiNativeErrorCode } from "./types";

type Kind =
  | "NOT_ENABLED"
  | "NOT_FOUND"
  | "INVALID"
  | "UNAVAILABLE"
  | "CAPACITY"
  | "REVISION_CONFLICT"
  | "SUPERSEDED"
  | "IDEMPOTENCY_CONFLICT"
  | "CSRF"
  | "TASK_BUSY"
  | "NOT_RETRYABLE"
  | "REF_NOT_RESOLVABLE"
  | "VALUE_UNSOURCED"
  | "EVIDENCE_INSUFFICIENT"
  | "PROFILE_CONFLICT"
  | "NOT_PROPOSED"
  // S7-A2
  | "EVIDENCE_NOT_READY"
  | "REVIEW_BUDGET"
  | "VALUE_REFUSED"
  | "VALUE_STALE"
  | "NOT_RETRACTABLE"
  // end S7-A2
  // S8-A1
  | "PROVIDER_MOVED"
// end S8-A1
  // S9-F12 (F7-07, BR-58): an upstream bad gateway; told by the status, not by the code.
  | "BAD_GATEWAY"
// end S9-F12
  // S10-A1: analysis cancel (DX-294) and the agent-proposal acceptance (DX-295).
  | "ALREADY_TERMINAL"
  | "CANCEL_NOT_AVAILABLE"
  | "NOT_ACCEPTABLE";
// end S10-A1

/** Every code the contract declares, each with its kind. Exhaustive by type. */
const CODES: Record<AiNativeErrorCode, Kind> = {
  AI_NATIVE_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_SESSION_INVALID: "INVALID",
  AI_NATIVE_SESSION_NOT_FOUND: "NOT_FOUND",
  AI_NATIVE_SESSION_UNAVAILABLE: "UNAVAILABLE",
  AI_NATIVE_SNAPSHOT_INVALID: "INVALID",
  AI_NATIVE_EVENTS_INVALID: "INVALID",
  AI_NATIVE_EVENTS_CAPACITY: "CAPACITY",
  AI_NATIVE_CONTEXT_INVALID: "INVALID",
  AI_NATIVE_MESSAGE_INVALID: "INVALID",
  AI_NATIVE_TASK_INVALID: "INVALID",
  AI_NATIVE_TASK_NOT_FOUND: "NOT_FOUND",
  AI_NATIVE_TASK_BUSY: "TASK_BUSY",
  AI_NATIVE_TURN_INVALID: "INVALID",
  AI_NATIVE_TURN_NOT_FOUND: "NOT_FOUND",
  AI_NATIVE_TURN_NOT_RETRYABLE: "NOT_RETRYABLE",
  AI_NATIVE_INTERACTION_INVALID: "INVALID",
  AI_NATIVE_INTERACTION_NOT_FOUND: "NOT_FOUND",
  AI_NATIVE_INTERACTION_SUPERSEDED: "SUPERSEDED",
  AI_NATIVE_USAGE_INVALID: "INVALID",
  AI_NATIVE_ACTIVITY_INVALID: "INVALID",
  AI_NATIVE_REVISION_CONFLICT: "REVISION_CONFLICT",
  AI_NATIVE_IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  AI_NATIVE_CSRF_REJECTED: "CSRF",
  /* S2 wave 2 (S2_W2_COMMON): profile records and the exposure ledger. */
  AI_NATIVE_PROFILE_INVALID: "INVALID",
  /* 403 and 404 of every wave-2 route: the one neutral sentence (F-04). */
  AI_NATIVE_NOT_READABLE: "NOT_FOUND",
  PROFILE_REF_NOT_RESOLVABLE: "REF_NOT_RESOLVABLE",
  OBSERVATION_VALUE_UNSOURCED: "VALUE_UNSOURCED",
  ASSESSMENT_EVIDENCE_INSUFFICIENT: "EVIDENCE_INSUFFICIENT",
  PROFILE_REVISION_CONFLICT: "PROFILE_CONFLICT",
  DECISION_NOT_PROPOSED: "NOT_PROPOSED",
  /* S3-B1 (S3_COMMON): market context and analysis jobs, mapped onto the existing kinds; the screen 02 package refines the copy. */
  AI_NATIVE_ANALYSIS_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_ANALYSIS_INVALID: "INVALID",
  MARKET_BINDING_NOT_RESOLVABLE: "REF_NOT_RESOLVABLE",
  MARKET_RANGE_UNAVAILABLE: "UNAVAILABLE",
  ANALYSIS_KIND_UNSUPPORTED: "INVALID",
  ANALYSIS_FORMULA_INVALID: "INVALID",
  ANALYSIS_RESOURCE_UNAVAILABLE: "CAPACITY",
  ANALYSIS_ALLOWANCE_EXHAUSTED: "CAPACITY",
  ANALYSIS_NOT_READABLE: "NOT_FOUND",
  ANALYSIS_RESULT_INVALID: "INVALID",
  ANALYSIS_RESULT_CONFLICT: "SUPERSEDED",
  /* Worker ingress codes; a browser never receives them. */
  ANALYSIS_INGRESS_FORBIDDEN: "NOT_FOUND",
  ANALYSIS_INGRESS_UNAVAILABLE: "UNAVAILABLE",
  ANALYSIS_INPUT_BARS_INVALID: "INVALID",
  /* S4-B1 (S4_COMMON): drafts, proposals, previews, validations, registrations, mapped onto the existing kinds; the S4 screen packages refine the copy. */
  AI_NATIVE_DRAFTS_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_PREVIEW_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_AUTHORING_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_DRAFTS_INVALID: "INVALID",
  AI_NATIVE_PREVIEW_INVALID: "INVALID",
  AI_NATIVE_AUTHORING_INVALID: "INVALID",
  DRAFT_NOT_READABLE: "NOT_FOUND",
  PROPOSAL_NOT_READABLE: "NOT_FOUND",
  PREVIEW_NOT_READABLE: "NOT_FOUND",
  DRAFT_HEAD_CONFLICT: "REVISION_CONFLICT",
  DRAFT_HEAD_REGISTERED: "SUPERSEDED",
  PROPOSAL_BASE_STALE: "REVISION_CONFLICT",
  PROPOSAL_NOT_OPEN: "SUPERSEDED",
  PROPOSAL_PAYLOAD_DIGEST_MISMATCH: "SUPERSEDED",
  PREVIEW_ALLOWANCE_EXHAUSTED: "CAPACITY",
  VALIDATION_DIGEST_MISMATCH: "REVISION_CONFLICT",
  REGISTRATION_VALIDATION_STALE: "REVISION_CONFLICT",
  REGISTRATION_VALIDATION_EXPIRED: "SUPERSEDED",
  REGISTRATION_GATES_REQUIRED: "INVALID",
  REGISTRATION_ACK_MISMATCH: "REVISION_CONFLICT",
  DRAFT_SOURCE_TOO_LARGE: "INVALID",
  DRAFT_SOURCE_NOT_UTF8: "INVALID",
  DRAFT_ORIGIN_NOT_READABLE: "REF_NOT_RESOLVABLE",
  DRAFT_ORIGIN_BUILT_IN: "INVALID",
  DRAFT_TEMPLATE_UNKNOWN: "REF_NOT_RESOLVABLE",
  RESTORE_REVISION_NOT_IN_DRAFT: "REF_NOT_RESOLVABLE",
  PROPOSAL_EDIT_INVALID: "INVALID",
  BINDING_HELPER_NOT_SUPPORTED: "INVALID",
  PREVIEW_BINDING_REQUIRED: "REF_NOT_RESOLVABLE",
  PREVIEW_RUNTIME_UNSUPPORTED: "INVALID",
  PREVIEW_PINS_INVALID: "INVALID",
  VALIDATION_SOURCE_EMPTY: "INVALID",
  REGISTRATION_ALPHA_ID_INVALID: "INVALID",
  VALIDATION_UPSTREAM_REFUSED: "INVALID",
  REGISTRATION_UPSTREAM_REFUSED: "INVALID",
  VALIDATION_UNAVAILABLE: "UNAVAILABLE",
  // S5-A1
  /* S5-B1 (S5_COMMON §Error codes): experiments, plans, approvals, dispatch commands, mapped onto the existing kinds; screen 04 words them in EXPERIMENT_COPY. */
  AI_NATIVE_EXPERIMENTS_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_DISPATCH_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_EXPERIMENTS_INVALID: "INVALID",
  EXPERIMENT_NOT_READABLE: "NOT_FOUND",
  PLAN_NOT_READABLE: "NOT_FOUND",
  COMMAND_NOT_READABLE: "NOT_FOUND",
  PLAN_HEAD_CONFLICT: "REVISION_CONFLICT",
  PLAN_NOT_READY: "SUPERSEDED",
  PLAN_SUPERSEDED: "SUPERSEDED",
  PLAN_DIGEST_MISMATCH: "SUPERSEDED",
  APPROVAL_NODE_MISMATCH: "SUPERSEDED",
  APPROVAL_EXPIRED: "SUPERSEDED",
  PROBE_ALLOWANCE_EXHAUSTED: "CAPACITY",
  /* Upstream QuantBT flags are off: not offered here, not retryable by the reader (DX-155). */
  DISPATCH_DEPENDENCY_REQUIRED: "NOT_ENABLED",
  COMMAND_SEQ_CONFLICT: "REVISION_CONFLICT",
  COMMAND_NOT_RETRYABLE: "NOT_RETRYABLE",
  RECONCILE_NOT_APPLICABLE: "NOT_RETRYABLE",
  RETRY_NOT_YET: "CAPACITY",
  EXPERIMENT_SOURCE_INVALID: "INVALID",
  PROBE_PINS_INVALID: "INVALID",
  PLAN_SETUP_UNAVAILABLE: "UNAVAILABLE",
  // end S5-A1
  // S6-A1
  /* S6-B1 (S6_COMMON §Error codes): batch, steer, remaining, Run the rest, controls, revoke, in-04 cancel; screen 04 words them in BATCH_COPY. */
  AI_NATIVE_BATCH_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_RUN_CANCEL_NOT_ENABLED: "NOT_ENABLED",
  APPROVAL_NOT_READABLE: "NOT_FOUND",
  STEER_NOT_APPLICABLE: "SUPERSEDED",
  REMAINING_NOT_APPLICABLE: "SUPERSEDED",
  /* A declared reuse is no longer exact: the plan pauses for review, nothing to retry as it stands. */
  REUSE_UNAVAILABLE: "INVALID",
  RUN_BUDGET_EXHAUSTED: "CAPACITY",
  NOTHING_TO_DISPATCH: "NOT_RETRYABLE",
  DISPATCH_PACING_ACTIVE: "CAPACITY",
  DISPATCH_PAUSED: "SUPERSEDED",
  APPROVAL_REVOKED: "SUPERSEDED",
  APPROVAL_NOT_REVOCABLE: "SUPERSEDED",
  CONTROL_SEQ_CONFLICT: "REVISION_CONFLICT",
  CONTROL_NOT_APPLICABLE: "NOT_RETRYABLE",
  RUN_CANCEL_NOT_APPLICABLE: "NOT_RETRYABLE",
  RUN_CANCEL_REFUSED: "INVALID",
  BATCH_SPEC_INVALID: "INVALID",
  STEER_SELECTION_INVALID: "INVALID",
  // end S6-A1
  // S7-A2
  /* S7-B1 (S7_COMMON §Error codes): readout, reviews, memory checks, retraction, capsules; screens 05 / 06 word them in MEMORY_COPY. */
  AI_NATIVE_READOUT_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_REVIEWS_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_CAPSULES_NOT_ENABLED: "NOT_ENABLED",
  /* No scoped run has evidence AVAILABLE: nothing was written; the per-run readiness rides in details. */
  REVIEW_EVIDENCE_NOT_READY: "EVIDENCE_NOT_READY",
  /* The attempts of this scope are used: nothing was written, no fallback, never retried by the reader. */
  REVIEW_BUDGET_EXHAUSTED: "REVIEW_BUDGET",
  /* Tool-only (one submission per attempt); a browser never receives it. */
  REVIEW_ALREADY_SUBMITTED: "SUPERSEDED",
  FINDING_REVISION_STALE: "VALUE_STALE",
  DECISION_NOT_REJECTABLE: "NOT_PROPOSED",
  RECORD_NOT_RETRACTABLE: "NOT_RETRACTABLE",
  /* Only WORKSPACE_DOWNLOAD is offered: a refused target, not a flag-off module. */
  CAPSULE_TARGET_NOT_ENABLED: "INVALID",
  REVIEW_SCOPE_INVALID: "INVALID",
  FINDING_REF_NOT_RESOLVABLE: "REF_NOT_RESOLVABLE",
  FINDING_VALUE_UNSOURCED: "VALUE_UNSOURCED",
  FINDING_VALUE_MISMATCH: "VALUE_REFUSED",
  FINDING_SCOPE_INVALID: "INVALID",
  STRENGTH_EVIDENCE_REQUIRED: "EVIDENCE_INSUFFICIENT",
  DECISION_EVIDENCE_REQUIRED: "EVIDENCE_INSUFFICIENT",
  RESEARCH_CONTEXT_NOT_RESOLVABLE: "REF_NOT_RESOLVABLE",
  CAPSULE_SELECTION_INVALID: "INVALID",
  CAPSULE_TOO_LARGE: "INVALID",
  // end S7-A2
  // S8-A1
  /* S8-B1 (S8_COMMON §Error codes): provider capability, preference, egress consent, actor usage; the provider surfaces word them in PROVIDER_COPY. */
  AI_NATIVE_PROVIDER_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_USAGE_V2_NOT_ENABLED: "NOT_ENABLED",
  /* The profile, the policy or the consent moved since the read: reload and ask again, nothing was changed. */
  PROVIDER_PROFILE_NOT_ADMITTED: "PROVIDER_MOVED",
  EGRESS_POLICY_CHANGED: "PROVIDER_MOVED",
  EGRESS_CONSENT_ALREADY_REVOKED: "PROVIDER_MOVED",
  EGRESS_CLASS_NOT_CONSENTABLE: "INVALID",
  EGRESS_CLASS_INVALID: "INVALID",
  // end S8-A1
  // S10-A1 (S10-B1 / B2 / C1 codes)
  /* C1 (BR-94): the send names an action whose flags are off; nothing was written. */
  AI_NATIVE_SEND_ACTION_NOT_ENABLED: "NOT_ENABLED",
  /* B1 (BR-43): the attempt ended before the cancel arrived; read it again. */
  ANALYSIS_ATTEMPT_TERMINAL: "ALREADY_TERMINAL",
  /* B1 (BR-43, F14-04): no live process here can be signalled. */
  ANALYSIS_CANCEL_NOT_AVAILABLE: "CANCEL_NOT_AVAILABLE",
  AI_NATIVE_CONTEXT_V1_NOT_ENABLED: "NOT_ENABLED",
  /* B1 (BR-78): the selection call names a shape or an object the server refuses. */
  AI_NATIVE_SELECTION_INVALID: "INVALID",
  AI_NATIVE_SELECTION_NOT_FOUND: "NOT_FOUND", // neutral 404: the shared denied sentence (F-04)
  /* B2 (BR-84): a named core entry is the wrong kind or another alpha's. */
  CORE_ENTRY_INVALID: "INVALID",
  /* B2 (BR-84): the core moved since the read (CAS). */
  CORE_REVISION_CONFLICT: "PROFILE_CONFLICT",
  /* B2 (BR-33): not an AGENT proposal any more (accepted, retracted, a USER record or a decision). */
  RECORD_NOT_ACCEPTABLE: "NOT_ACCEPTABLE",
  // end S10-A1
  // S11-B1
  /* BR-115: the cited analysis attempt is not SUCCEEDED / PARTIAL (409); nothing was created. */
  AI_NATIVE_DRAFT_ORIGIN_NOT_CITABLE: "INVALID",
  /* BR-60: a declared parameter has no pin (422); nothing was queued. */
  AI_NATIVE_PREVIEW_PINS_REQUIRED: "INVALID",
  // end S11-B1
  // S11-B4 (BR-112, BR-85, BR-83): causal cutoff, evaluation scope, branches, capsule import and provider egress.
  /* A causal task asked for a bar or label past the cutoff: nothing was read; switching the scope is the user's explicit action. */
  AI_NATIVE_ANALYSIS_CUTOFF_REFUSED: "INVALID",
  /* The scope moved since the read (CAS): reload, nothing was switched. */
  AI_NATIVE_SCOPE_REVISION_CONFLICT: "REVISION_CONFLICT",
  AI_NATIVE_SCOPE_NOT_SWITCHABLE: "NOT_ACCEPTABLE",
  AI_NATIVE_BRANCHES_NOT_ENABLED: "NOT_ENABLED",
  /* The named turn has not ended (or none has): nothing was created. */
  AI_NATIVE_BRANCH_PARENT_NOT_SETTLED: "NOT_RETRYABLE",
  AI_NATIVE_BRANCH_DEPTH_EXCEEDED: "INVALID",
  AI_NATIVE_CAPSULE_IMPORT_NOT_ENABLED: "NOT_ENABLED",
  AI_NATIVE_CAPSULE_IMPORT_INVALID: "INVALID",
  AI_NATIVE_CAPSULE_IMPORT_DIGEST_MISMATCH: "INVALID",
  /* A provider or external capsule target stopped at its gate (details.egress_gate): nothing left the workspace. */
  AI_NATIVE_CAPSULE_EGRESS_NOT_ALLOWED: "INVALID",
  // end S11-B4
  // S11-F1 (01 Edit brief): the brief moved since it was read (CAS); a brief save on an archived session.
  AI_NATIVE_BRIEF_REVISION_CONFLICT: "REVISION_CONFLICT",
  AI_NATIVE_BRIEF_NOT_WRITABLE: "NOT_ACCEPTABLE",
  // end S11-F1
  // S11-K2 (A: 5.5): the question expired before the reply; the card is closed, nothing was recorded.
  AI_NATIVE_INTERACTION_EXPIRED: "SUPERSEDED",
  // S11-F2 (A 3.4): a counterexample scan the session's affordance would not offer (re-checked at execution; details in the message).
  AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED: "NOT_ACCEPTABLE",
  // end S11-F2
  // S12-P2B (QF-BE-12): a malformed preference body; the head moved since it was read (CAS); a value outside the deployment limit (never widened).
  AI_NATIVE_PREFERENCES_INVALID: "INVALID",
  AI_NATIVE_PREFERENCES_REVISION_CONFLICT: "REVISION_CONFLICT",
  AI_NATIVE_PREFERENCE_OUT_OF_LIMIT: "INVALID",
  // end S12-P2B
  // A3 W2D: recording a full verification on the experiment its probe belongs to.
  FULL_VERIFICATION_RUN_NOT_READABLE: "NOT_FOUND",
  FULL_VERIFICATION_PARENT_NOT_LINKED: "INVALID",
  FULL_VERIFICATION_NOT_A_CLONE: "INVALID",
  FULL_VERIFICATION_VERSION_MISMATCH: "INVALID",
  FULL_VERIFICATION_LINEAGE_NOT_READABLE: "UNAVAILABLE",
};

function kindOf(code: string | null): Kind | null {
  return code !== null && code in CODES ? CODES[code as AiNativeErrorCode] : null;
}

/** Every code this mapper classifies, for exhaustiveness tests. */
export const AI_NATIVE_CODES = Object.keys(CODES) as AiNativeErrorCode[];

const KIND_STATE: Record<Kind, ResearchState["state"]> = {
  /* The flag is off: the module answers 404 everywhere. Not a denial of this
     reader, not a failure to retry — the capability is not offered here. */
  NOT_ENABLED: "unavailable",
  NOT_FOUND: "denied",
  INVALID: "terminal",
  UNAVAILABLE: "unavailable",
  CAPACITY: "failed-retryable",
  REVISION_CONFLICT: "stale",
  SUPERSEDED: "stale",
  IDEMPOTENCY_CONFLICT: "terminal",
  CSRF: "terminal",
  /* A task is streaming (DX-37): wait or Stop, then send again. */
  TASK_BUSY: "failed-retryable",
  /* The turn moved on (finished, retried elsewhere, or a newer message): reload. */
  NOT_RETRYABLE: "stale",
  /* S2 wave 2: a record the server refused as it stands (422); fix the input, nothing was saved. */
  REF_NOT_RESOLVABLE: "terminal",
  VALUE_UNSOURCED: "terminal",
  EVIDENCE_INSUFFICIENT: "terminal",
  /* The profile moved (another acceptance) or the decision left PROPOSED: reload, nothing was accepted. */
  PROFILE_CONFLICT: "stale",
  NOT_PROPOSED: "stale",
  // S7-A2
  /* Evidence may publish later: the reader may ask again, nothing was written now. */
  EVIDENCE_NOT_READY: "failed-retryable",
  REVIEW_BUDGET: "terminal",
  /* The value or unit differs from the Hub at the cited revision: nothing was saved, fix the input. */
  VALUE_REFUSED: "terminal",
  /* The Hub revision moved since the read: read the lane again, nothing was saved. */
  VALUE_STALE: "stale",
  NOT_RETRACTABLE: "terminal",
  // end S7-A2
  // S8-A1
  /* The provider policy, profile admission or consent moved since the read: reload, nothing was changed. */
  PROVIDER_MOVED: "stale",
  // end S8-A1
  // S9-F12 (F7-07, BR-58)
  /* The module answered 502: an upstream service gave a bad gateway; the code and details.native_status ride along; trying again is allowed. */
  BAD_GATEWAY: "unavailable",
  // end S9-F12
  // S10-A1
  /* The attempt is already terminal: read it again, nothing was cancelled. */
  ALREADY_TERMINAL: "stale",
  /* No process this server can signal (F14-04): not retryable here. */
  CANCEL_NOT_AVAILABLE: "terminal",
  /* The record left the proposal state (accepted, retracted): reload the profile. */
  NOT_ACCEPTABLE: "stale",
  // end S10-A1
};

/** The screen's sentences this module needs beyond the shared Research copy. */
export const AI_NATIVE_COPY = {
  /* S12-P29: the fallback for the parts behind their own deployment flag (drafts, authoring, preview). As `moduleOff`, the words name the switch. */
  notEnabled: "This part of AI Native is switched off on this server. Your workspace and access are not the cause; an operator has to turn it on.",
  /* S12-P29A (F57): `AI_NATIVE_NOT_ENABLED` is the server's switch (FEATURE_AI_NATIVE or the runtime off switch), whoever asks and from whichever workspace. */
  moduleOff: "AI Native is switched off on this server. Your workspace and access are not the cause; an operator has to turn it on.",
  unavailable: "The AI Native service did not answer. Try again.",
  capacity: "Too many views are following this session right now. Try again in a moment.",
  revisionConflict: "The session context changed in another view. Reload it to see the current revision; your text is kept.",
  superseded: "This question was answered or replaced elsewhere. Reload the session to see the current one.",
  idempotencyConflict: "This request reused a key from a different request. Nothing was sent twice.",
  csrf: "The request was refused because this page is out of date. Reload the page and try again.",
  taskBusy: "The agent is still answering in this session. Stop it or wait for the reply, then send again.",
  notRetryable: "This turn can no longer be retried: it finished, was already retried, or a newer message replaced it. Reload the session.",
  refNotResolvable: "A receipt this record cites cannot be resolved for you. Nothing was saved.",
  valueUnsourced: "unsourced number blocked · nothing was saved",
  evidenceInsufficient: "Supported or contradicted needs a sourced observation. Nothing was saved.",
  profileConflict: "The alpha profile changed since you read it. Reload it to see what was accepted; nothing was accepted here.",
  notProposed: "This decision is no longer a proposal. Reload the profile to see its state.",
  // S9-F12 (F7-07, BR-58)
  badGateway: "An upstream service answered 502 bad gateway. Try again.",
  // end S9-F12
} as const;

/**
 * S3-A1 · screen 02: the analysis codes keep the kind B1 gave them (state,
 * retry), but read their own words where spec 02 §5 / §9 has a string
 * (`RESOURCE_UNAVAILABLE · queue or rescope`); the others are plain
 * sentences naming the next valid action. Never the server's text.
 */
export const ANALYSIS_COPY = {
  notEnabled: "Analysis is switched off on this server. Your workspace and access are not the cause; an operator has to turn it on. Chat still works.",
  resourceUnavailable: "RESOURCE_UNAVAILABLE · queue or rescope",
  allowanceExhausted: "analysis allowance spent · an approval card is open in the conversation · nothing ran",
  rangeUnavailable: "range not available for this source · nothing was resolved · pick a range inside the available one",
  bindingNotResolvable: "this market context cannot be read here · choose a VENUE or FIXTURE context",
  previewBindingRequired: "a preview needs readable bars · pin a VENUE or FIXTURE context · nothing was queued",
  kindUnsupported: "this analysis kind is not offered · nothing was queued",
  formulaInvalid: "formula refused · use the declared inputs and the fixed function list · nothing was queued",
  notReadable: "This analysis cannot be shown here.",
  inputBarsInvalid: "the source published an inconsistent bar · nothing was scanned",
} as const;

// S5-A1
/**
 * S5-A1 · screen 04: the experiment codes keep the kind above (state, retry)
 * but read their own words where spec 04 §8.4 has a string (`APPROVAL_EXPIRED`,
 * `no automatic retry`, `DEPENDENCY_REQUIRED`); the others name the next valid
 * action. Never the server's text; nothing here claims a run.
 */
export const EXPERIMENT_COPY = {
  notEnabled: "Experiments are switched off on this server. Your workspace and access are not the cause; an operator has to turn it on. Chat still works.",
  dispatchNotEnabled: "QuantBT dispatch is not enabled here · nothing was sent · chat still works",
  dependencyRequired: "DEPENDENCY_REQUIRED · QuantBT run flags are off here · nothing was sent",
  notReadable: "This experiment cannot be shown here.",
  planMoved: "the plan changed since you read it · reload to see the current revision · nothing was approved",
  approvalExpired: "APPROVAL_EXPIRED · Prepare experiment again · a new revision asks a new approval",
  allowanceExhausted: "probe allowance used for this session · nothing was dispatched",
  retryNotYet: "retry after TTL · no automatic retry",
  sourceInvalid: "this source cannot be probed · pick a registered version",
  pinsInvalid: "pins refused · every declared parameter needs one value · nothing was compiled",
  setupUnavailable: "QuantBT setup options did not answer · nothing was compiled · try again",
  commandMoved: "the command moved since you read it · reload · nothing was sent twice",
  notRetryable: "nothing to retry or reconcile · the outcome is already known",
  /* S5-A1 F2 #2: 409 RECONCILE_NOT_APPLICABLE while the command still reads OUTCOME_UNKNOWN = a live dispatch lease (screen 04 only). */
  reconcileInFlight: "reconcile · not now · a dispatch is still in flight (lease) · try again shortly",
} as const;

/**
 * S5-A1 F2 #2 · additive, like `retryHint`: the 04 sentence for a refused
 * reconcile. A 409 `RECONCILE_NOT_APPLICABLE` on a command the reader still
 * holds as OUTCOME_UNKNOWN means a dispatch lease is live, not that the
 * outcome is known. Returns null when the generic sentence applies (every
 * other screen and code keeps `toAiNativeRefusal`'s words).
 */
export function reconcileRefusalLine(error: unknown, commandState: string | null): string | null {
  const code = (error as { code?: string | null } | null)?.code ?? null;
  return code === "RECONCILE_NOT_APPLICABLE" && commandState === "OUTCOME_UNKNOWN" ? EXPERIMENT_COPY.reconcileInFlight : null;
}
// end S5-A1

// S6-A1
/**
 * S6-A1 · screen 04 batch: the batch codes keep the kind above (state, retry)
 * and read their own words where spec 04 §8.4 / §9 has a string
 * (`APPROVAL_EXPIRED`, `PAUSE_FOR_REVIEW`, `NOT_PUBLISHED`); the others name
 * what did not happen and the next valid action. Never the server's text; a
 * refused write never claims a run, a pause, a revoke or a cancel.
 */
export const BATCH_COPY = {
  batchNotEnabled: "Batch experiments are not enabled here · nothing was sent · the single probe still works",
  cancelNotEnabled: "cancel run · NOT_AVAILABLE · Run Progress only",
  approvalNotReadable: "This approval cannot be shown here.",
  steerNotApplicable: "nothing to steer · no node of this plan is still to run · nothing was compiled",
  remainingNotApplicable: "nothing remains to review · every node ran, was reused or is still tracked",
  reuseUnavailable: "REUSE_UNAVAILABLE · PAUSE_FOR_REVIEW · a declared reuse is no longer exact · no fresh run replaces it · nothing was approved",
  runBudgetExhausted: "RUN_BUDGET_EXHAUSTED · the session run budget cannot hold these runs · nothing was approved · no fallback",
  nothingToDispatch: "nothing to dispatch · every approved node was sent, reused or skipped",
  pacingActive: "another AI run is still active · one node per request · nothing was sent",
  dispatchPaused: "DISPATCH_PAUSED · resume first · nothing was sent",
  approvalRevoked: "APPROVAL_REVOKED · Review remaining work · a new revision asks a new approval",
  approvalNotRevocable: "the approval is not valid any more · nothing was revoked",
  controlMoved: "dispatch control changed in another view · reload · nothing was applied",
  controlNotApplicable: "this control does not apply now · nothing was applied",
  cancelNotApplicable: "no linked run to cancel · nothing was sent",
  cancelRefused: "RUN_CANCEL_REFUSED · the run authority refused the cancel · the run status is unchanged",
  batchSpecInvalid: "batch spec refused · nothing was compiled",
  steerSelectionInvalid: "the cheapest node cannot be determined · pick the nodes · nothing was compiled",
} as const;
// end S6-A1

// S7-A2
/**
 * S7-A2 · readout, reviews and research memory (screens 05 / 06): the S7
 * codes keep the kind above (state, retry) and read their own words; spec 05
 * §5 / §9 strings where it has them (`unsourced number blocked`, `nothing
 * rerun`), the others name what did not happen and the next valid action.
 * Never the server's text; a refused review never claims a run, a refused
 * record never claims it was saved.
 */
export const MEMORY_COPY = {
  readoutNotEnabled: "The readout is not enabled here · the evidence panel and chat still work",
  reviewsNotEnabled: "Reviews are not enabled here · nothing was requested · the readout still works",
  capsulesNotEnabled: "Capsule export is not enabled here · nothing was exported",
  evidenceNotReady: "REVIEW_EVIDENCE_NOT_READY · no scoped run has published evidence yet · nothing was requested · nothing rerun",
  reviewBudget: "REVIEW_BUDGET_EXHAUSTED · the review attempts of this scope are used · nothing was requested · no fallback",
  reviewScopeInvalid: "this scope cannot be reviewed · nothing was requested",
  reviewAlreadySubmitted: "this review attempt already submitted its findings",
  findingRevisionStale: "FINDING_REVISION_STALE · the evidence revision moved since your read · nothing was saved · read the lane again",
  findingValueMismatch: "FINDING_VALUE_MISMATCH · the value or unit differs from the Evidence Hub at the cited revision · nothing was saved · read the lane again",
  findingValueUnsourced: "unsourced number blocked · the Evidence Hub has no such value at the cited revision · nothing was saved",
  findingRefNotResolvable: "a ref this record cites cannot be resolved for you · nothing was saved",
  findingScopeInvalid: "fixed windows are not folds · this scope cannot be recorded · nothing was saved",
  strengthEvidenceRequired: "a strength needs a sourced value · nothing was saved",
  decisionEvidenceRequired: "DECISION_EVIDENCE_REQUIRED · without evidence only PAUSE or DEPRIORITIZE with a reason · nothing was saved",
  decisionNotRejectable: "this decision is no longer a proposal · nothing was rejected · reload the profile",
  recordNotRetractable: "this record cannot be retracted · accepted decisions keep their history · nothing was changed",
  researchContextNotResolvable: "the decision or observation this child cites cannot be resolved · nothing was created",
  capsuleTargetNotEnabled: "capsule export · workspace download only · nothing was exported",
  capsuleSelectionInvalid: "capsule selection refused · nothing was exported",
  capsuleTooLarge: "capsule selection too large · narrow it · nothing was exported",
} as const;
// end S7-A2

// S8-A1
/**
 * S8-A1 · provider capability, egress consent, provider switch and actor
 * usage (every screen's Context panel and Details drawer). The codes keep the
 * kind above (state, retry) and read their own words; the hi-fi draws none of
 * these refusals (S01:73-74), so every sentence is `[SUY RA]`. Never the
 * server's text; a refused write never claims a consent, a revoke or a switch.
 */
export const PROVIDER_COPY = {
  providerNotEnabled: "Provider settings are not enabled here · chat still works",
  usageV2NotEnabled: "Usage cost is not enabled here · counters still read as reported",
  profileNotAdmitted: "this provider is no longer admitted by the egress policy · reload · nothing was switched",
  policyChanged: "EGRESS_POLICY_CHANGED · the egress policy changed since this card was shown · read it again · nothing was allowed",
  consentAlreadyRevoked: "this consent is already revoked · reload the list · nothing was changed",
  classNotConsentable: "these data classes cannot be allowed for this provider under the current policy · nothing was allowed",
  classInvalid: "a data class was refused · nothing was allowed",
} as const;
// end S8-A1

// S10-A1
/**
 * S10-A1 · the S10 wave-1 codes (analysis cancel, selection, send action,
 * agent-proposal acceptance, core idea / invariants). `[SUY RA]` words: each
 * says what did not happen and the next valid action, never the server's text.
 */
export const S10_COPY = {
  sendActionNotEnabled: "AI_NATIVE_SEND_ACTION_NOT_ENABLED · this action is not enabled here · nothing was sent · plain chat still works",
  attemptTerminal: "ANALYSIS_ATTEMPT_TERMINAL · the attempt already ended · nothing was cancelled · the card shows its state",
  cancelNotAvailable: "ANALYSIS_CANCEL_NOT_AVAILABLE · no live process here can be stopped · nothing was cancelled",
  contextV1NotEnabled: "context v1 is not enabled here · nothing was read",
  selectionInvalid: "this selection was refused · nothing was stored",
  coreEntryInvalid: "CORE_ENTRY_INVALID · an entry is the wrong kind or belongs to another alpha · nothing was approved",
  coreRevisionConflict: "CORE_REVISION_CONFLICT · the core changed since you read it · reload the profile · nothing was approved",
  recordNotAcceptable: "RECORD_NOT_ACCEPTABLE · this record is no longer an agent proposal · reload the profile · nothing was accepted",
} as const;
// end S10-A1

// S11-B4 (BR-112, BR-85, BR-83)
export const S11_B4_COPY = {
  cutoffRefused: "AI_NATIVE_ANALYSIS_CUTOFF_REFUSED · a causal task reads only bars with t_open + interval <= cutoff · nothing was read",
  scopeConflict: "AI_NATIVE_SCOPE_REVISION_CONFLICT · the evaluation scope changed since you read it · reload · nothing was switched",
  scopeNotSwitchable: "AI_NATIVE_SCOPE_NOT_SWITCHABLE · this session is already retrospective · a new causal evaluation is a new session",
  parentNotSettled: "AI_NATIVE_BRANCH_PARENT_NOT_SETTLED · a branch starts from a turn whose task has ended · nothing was created",
  depthExceeded: "AI_NATIVE_BRANCH_DEPTH_EXCEEDED · a branch chain is at most 8 levels deep · nothing was created",
  importInvalid: "AI_NATIVE_CAPSULE_IMPORT_INVALID · not an ai_native.capsule_manifest.v1 manifest · nothing was imported",
  digestMismatch: "AI_NATIVE_CAPSULE_IMPORT_DIGEST_MISMATCH · the manifest digest does not match its content · nothing was imported",
  egressNotAllowed: "AI_NATIVE_CAPSULE_EGRESS_NOT_ALLOWED · a capsule leaves the workspace only through an allowed provider connection · nothing was exported",
} as const;
// end S11-B4

// S11-F1 (01 Edit brief)
export const S11_F1_COPY = {
  briefConflict: "AI_NATIVE_BRIEF_REVISION_CONFLICT · the brief changed since you read it · reload · nothing was saved",
  briefNotWritable: "AI_NATIVE_BRIEF_NOT_WRITABLE · the session is archived · a brief is saved on an active session · nothing was saved",
} as const;
// end S11-F1

// S11-F2 (A 3.4)
export const S11_F2_COPY = {
  counterexampleNotOffered: "AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED · the session does not offer this counterexample scan · nothing was scanned",
} as const;
// end S11-F2

// S12-P4B (QF-BE-12)
export const S12_P4B_COPY = {
  preferencesInvalid: "AI_NATIVE_PREFERENCES_INVALID · the preferences were refused as sent · nothing was saved",
  preferencesConflict: "AI_NATIVE_PREFERENCES_REVISION_CONFLICT · your preferences changed in another tab or device since you read them · re-read · nothing was saved",
  preferenceOutOfLimit: "AI_NATIVE_PREFERENCE_OUT_OF_LIMIT · a budget default is above today's limit · nothing was saved",
} as const;
// end S12-P4B

// S12-P12 (p12b, A2 §11.4 long source): the editor prints `<code> · <copy>`, so the copy carries no code.
export const S12_P12_COPY = {
  sourceTooLarge: "the source is larger than 262 144 UTF-8 bytes · nothing was saved · shorten it, then Save again",
  sourceNotUtf8: "the source is not valid UTF-8 text · nothing was saved",
} as const;
// end S12-P12

const CODE_COPY: Partial<Record<AiNativeErrorCode, string>> = {
  AI_NATIVE_NOT_ENABLED: AI_NATIVE_COPY.moduleOff, // S12-P29A (F57)
  AI_NATIVE_ANALYSIS_NOT_ENABLED: ANALYSIS_COPY.notEnabled,
  ANALYSIS_RESOURCE_UNAVAILABLE: ANALYSIS_COPY.resourceUnavailable,
  ANALYSIS_ALLOWANCE_EXHAUSTED: ANALYSIS_COPY.allowanceExhausted,
  MARKET_RANGE_UNAVAILABLE: ANALYSIS_COPY.rangeUnavailable,
  MARKET_BINDING_NOT_RESOLVABLE: ANALYSIS_COPY.bindingNotResolvable,
  PREVIEW_BINDING_REQUIRED: ANALYSIS_COPY.previewBindingRequired,
  ANALYSIS_KIND_UNSUPPORTED: ANALYSIS_COPY.kindUnsupported,
  ANALYSIS_FORMULA_INVALID: ANALYSIS_COPY.formulaInvalid,
  ANALYSIS_NOT_READABLE: ANALYSIS_COPY.notReadable,
  ANALYSIS_INPUT_BARS_INVALID: ANALYSIS_COPY.inputBarsInvalid,
  // S5-A1
  AI_NATIVE_EXPERIMENTS_NOT_ENABLED: EXPERIMENT_COPY.notEnabled,
  AI_NATIVE_DISPATCH_NOT_ENABLED: EXPERIMENT_COPY.dispatchNotEnabled,
  DISPATCH_DEPENDENCY_REQUIRED: EXPERIMENT_COPY.dependencyRequired,
  EXPERIMENT_NOT_READABLE: EXPERIMENT_COPY.notReadable,
  PLAN_NOT_READABLE: EXPERIMENT_COPY.notReadable,
  COMMAND_NOT_READABLE: EXPERIMENT_COPY.notReadable,
  PLAN_HEAD_CONFLICT: EXPERIMENT_COPY.planMoved,
  PLAN_NOT_READY: EXPERIMENT_COPY.planMoved,
  PLAN_SUPERSEDED: EXPERIMENT_COPY.planMoved,
  PLAN_DIGEST_MISMATCH: EXPERIMENT_COPY.planMoved,
  APPROVAL_NODE_MISMATCH: EXPERIMENT_COPY.planMoved,
  APPROVAL_EXPIRED: EXPERIMENT_COPY.approvalExpired,
  PROBE_ALLOWANCE_EXHAUSTED: EXPERIMENT_COPY.allowanceExhausted,
  RETRY_NOT_YET: EXPERIMENT_COPY.retryNotYet,
  EXPERIMENT_SOURCE_INVALID: EXPERIMENT_COPY.sourceInvalid,
  PROBE_PINS_INVALID: EXPERIMENT_COPY.pinsInvalid,
  PLAN_SETUP_UNAVAILABLE: EXPERIMENT_COPY.setupUnavailable,
  COMMAND_SEQ_CONFLICT: EXPERIMENT_COPY.commandMoved,
  COMMAND_NOT_RETRYABLE: EXPERIMENT_COPY.notRetryable,
  RECONCILE_NOT_APPLICABLE: EXPERIMENT_COPY.notRetryable,
  // end S5-A1
  // S6-A1
  AI_NATIVE_BATCH_NOT_ENABLED: BATCH_COPY.batchNotEnabled,
  AI_NATIVE_RUN_CANCEL_NOT_ENABLED: BATCH_COPY.cancelNotEnabled,
  APPROVAL_NOT_READABLE: BATCH_COPY.approvalNotReadable,
  STEER_NOT_APPLICABLE: BATCH_COPY.steerNotApplicable,
  REMAINING_NOT_APPLICABLE: BATCH_COPY.remainingNotApplicable,
  REUSE_UNAVAILABLE: BATCH_COPY.reuseUnavailable,
  RUN_BUDGET_EXHAUSTED: BATCH_COPY.runBudgetExhausted,
  NOTHING_TO_DISPATCH: BATCH_COPY.nothingToDispatch,
  DISPATCH_PACING_ACTIVE: BATCH_COPY.pacingActive,
  DISPATCH_PAUSED: BATCH_COPY.dispatchPaused,
  APPROVAL_REVOKED: BATCH_COPY.approvalRevoked,
  APPROVAL_NOT_REVOCABLE: BATCH_COPY.approvalNotRevocable,
  CONTROL_SEQ_CONFLICT: BATCH_COPY.controlMoved,
  CONTROL_NOT_APPLICABLE: BATCH_COPY.controlNotApplicable,
  RUN_CANCEL_NOT_APPLICABLE: BATCH_COPY.cancelNotApplicable,
  RUN_CANCEL_REFUSED: BATCH_COPY.cancelRefused,
  BATCH_SPEC_INVALID: BATCH_COPY.batchSpecInvalid,
  STEER_SELECTION_INVALID: BATCH_COPY.steerSelectionInvalid,
  // end S6-A1
  // S7-A2
  AI_NATIVE_READOUT_NOT_ENABLED: MEMORY_COPY.readoutNotEnabled,
  AI_NATIVE_REVIEWS_NOT_ENABLED: MEMORY_COPY.reviewsNotEnabled,
  AI_NATIVE_CAPSULES_NOT_ENABLED: MEMORY_COPY.capsulesNotEnabled,
  REVIEW_EVIDENCE_NOT_READY: MEMORY_COPY.evidenceNotReady,
  REVIEW_BUDGET_EXHAUSTED: MEMORY_COPY.reviewBudget,
  REVIEW_ALREADY_SUBMITTED: MEMORY_COPY.reviewAlreadySubmitted,
  FINDING_REVISION_STALE: MEMORY_COPY.findingRevisionStale,
  DECISION_NOT_REJECTABLE: MEMORY_COPY.decisionNotRejectable,
  RECORD_NOT_RETRACTABLE: MEMORY_COPY.recordNotRetractable,
  CAPSULE_TARGET_NOT_ENABLED: MEMORY_COPY.capsuleTargetNotEnabled,
  REVIEW_SCOPE_INVALID: MEMORY_COPY.reviewScopeInvalid,
  FINDING_REF_NOT_RESOLVABLE: MEMORY_COPY.findingRefNotResolvable,
  FINDING_VALUE_UNSOURCED: MEMORY_COPY.findingValueUnsourced,
  FINDING_VALUE_MISMATCH: MEMORY_COPY.findingValueMismatch,
  FINDING_SCOPE_INVALID: MEMORY_COPY.findingScopeInvalid,
  STRENGTH_EVIDENCE_REQUIRED: MEMORY_COPY.strengthEvidenceRequired,
  DECISION_EVIDENCE_REQUIRED: MEMORY_COPY.decisionEvidenceRequired,
  RESEARCH_CONTEXT_NOT_RESOLVABLE: MEMORY_COPY.researchContextNotResolvable,
  CAPSULE_SELECTION_INVALID: MEMORY_COPY.capsuleSelectionInvalid,
  CAPSULE_TOO_LARGE: MEMORY_COPY.capsuleTooLarge,
  // end S7-A2
  // S8-A1
  AI_NATIVE_PROVIDER_NOT_ENABLED: PROVIDER_COPY.providerNotEnabled,
  AI_NATIVE_USAGE_V2_NOT_ENABLED: PROVIDER_COPY.usageV2NotEnabled,
  PROVIDER_PROFILE_NOT_ADMITTED: PROVIDER_COPY.profileNotAdmitted,
  EGRESS_POLICY_CHANGED: PROVIDER_COPY.policyChanged,
  EGRESS_CONSENT_ALREADY_REVOKED: PROVIDER_COPY.consentAlreadyRevoked,
  EGRESS_CLASS_NOT_CONSENTABLE: PROVIDER_COPY.classNotConsentable,
  EGRESS_CLASS_INVALID: PROVIDER_COPY.classInvalid,
  // end S8-A1
  // S10-A1
  AI_NATIVE_SEND_ACTION_NOT_ENABLED: S10_COPY.sendActionNotEnabled,
  ANALYSIS_ATTEMPT_TERMINAL: S10_COPY.attemptTerminal,
  ANALYSIS_CANCEL_NOT_AVAILABLE: S10_COPY.cancelNotAvailable,
  AI_NATIVE_CONTEXT_V1_NOT_ENABLED: S10_COPY.contextV1NotEnabled,
  AI_NATIVE_SELECTION_INVALID: S10_COPY.selectionInvalid,
  CORE_ENTRY_INVALID: S10_COPY.coreEntryInvalid,
  CORE_REVISION_CONFLICT: S10_COPY.coreRevisionConflict,
  RECORD_NOT_ACCEPTABLE: S10_COPY.recordNotAcceptable,
  // end S10-A1
  // S11-B4
  AI_NATIVE_ANALYSIS_CUTOFF_REFUSED: S11_B4_COPY.cutoffRefused,
  AI_NATIVE_SCOPE_REVISION_CONFLICT: S11_B4_COPY.scopeConflict,
  AI_NATIVE_SCOPE_NOT_SWITCHABLE: S11_B4_COPY.scopeNotSwitchable,
  AI_NATIVE_BRANCH_PARENT_NOT_SETTLED: S11_B4_COPY.parentNotSettled,
  AI_NATIVE_BRANCH_DEPTH_EXCEEDED: S11_B4_COPY.depthExceeded,
  AI_NATIVE_CAPSULE_IMPORT_INVALID: S11_B4_COPY.importInvalid,
  AI_NATIVE_CAPSULE_IMPORT_DIGEST_MISMATCH: S11_B4_COPY.digestMismatch,
  AI_NATIVE_CAPSULE_EGRESS_NOT_ALLOWED: S11_B4_COPY.egressNotAllowed,
  // end S11-B4
  // S11-F1
  AI_NATIVE_BRIEF_REVISION_CONFLICT: S11_F1_COPY.briefConflict,
  AI_NATIVE_BRIEF_NOT_WRITABLE: S11_F1_COPY.briefNotWritable,
  // end S11-F1
  // S11-K2 (A: 5.5)
  AI_NATIVE_INTERACTION_EXPIRED: "AI_NATIVE_INTERACTION_EXPIRED · this question expired without an answer · nothing was recorded · send a new message to continue",
  // S11-F2
  AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED: S11_F2_COPY.counterexampleNotOffered,
  // end S11-F2
  // S12-P4B
  AI_NATIVE_PREFERENCES_INVALID: S12_P4B_COPY.preferencesInvalid,
  AI_NATIVE_PREFERENCES_REVISION_CONFLICT: S12_P4B_COPY.preferencesConflict,
  AI_NATIVE_PREFERENCE_OUT_OF_LIMIT: S12_P4B_COPY.preferenceOutOfLimit,
  // end S12-P4B
  DRAFT_SOURCE_TOO_LARGE: S12_P12_COPY.sourceTooLarge, // S12-P12 (p12b)
  DRAFT_SOURCE_NOT_UTF8: S12_P12_COPY.sourceNotUtf8, // S12-P12 (p12b)
  // A3 W2D: each refusal of a full verification record, said in its own words; nothing was recorded.
  FULL_VERIFICATION_RUN_NOT_READABLE: "FULL_VERIFICATION_RUN_NOT_READABLE · that run is not readable here · nothing was recorded",
  FULL_VERIFICATION_PARENT_NOT_LINKED: "FULL_VERIFICATION_PARENT_NOT_LINKED · the probe run is not a run this experiment linked · nothing was recorded",
  FULL_VERIFICATION_NOT_A_CLONE: "FULL_VERIFICATION_NOT_A_CLONE · Research lineage does not show that run as a copy of the probe run · nothing was recorded",
  FULL_VERIFICATION_VERSION_MISMATCH: "FULL_VERIFICATION_VERSION_MISMATCH · that run binds another version than the probe run · nothing was recorded",
  FULL_VERIFICATION_LINEAGE_NOT_READABLE: "FULL_VERIFICATION_LINEAGE_NOT_READABLE · the Research lineage of those runs is not readable right now · nothing was recorded · retry later",
};

const KIND_COPY: Partial<Record<Kind, string>> = {
  NOT_ENABLED: AI_NATIVE_COPY.notEnabled,
  UNAVAILABLE: AI_NATIVE_COPY.unavailable,
  CAPACITY: AI_NATIVE_COPY.capacity,
  REVISION_CONFLICT: AI_NATIVE_COPY.revisionConflict,
  SUPERSEDED: AI_NATIVE_COPY.superseded,
  IDEMPOTENCY_CONFLICT: AI_NATIVE_COPY.idempotencyConflict,
  CSRF: AI_NATIVE_COPY.csrf,
  TASK_BUSY: AI_NATIVE_COPY.taskBusy,
  NOT_RETRYABLE: AI_NATIVE_COPY.notRetryable,
  REF_NOT_RESOLVABLE: AI_NATIVE_COPY.refNotResolvable,
  VALUE_UNSOURCED: AI_NATIVE_COPY.valueUnsourced,
  EVIDENCE_INSUFFICIENT: AI_NATIVE_COPY.evidenceInsufficient,
  PROFILE_CONFLICT: AI_NATIVE_COPY.profileConflict,
  NOT_PROPOSED: AI_NATIVE_COPY.notProposed,
  BAD_GATEWAY: AI_NATIVE_COPY.badGateway, // S9-F12
};

export interface AiNativeRefusal {
  code: string | null;
  /** Fixed screen copy for the resolved state. Never the server's text. */
  message: string;
  /** The server's own sentence, for a details disclosure only. */
  detail: string | null;
  status: number;
  requestId: string | null;
  state: ResearchState["state"];
  mayRetry: boolean;
  sessionExpired: boolean;
  /** 403 and 404 alike (F-04): the addressed object cannot be shown here. */
  notFound: boolean;
  /** The feature flag is off (`AI_NATIVE_NOT_ENABLED`). */
  notEnabled: boolean;
  /** A compare-and-set lost: reload the snapshot, keep the reader's input. */
  conflict: "REVISION" | "SUPERSEDED" | null;
}

export function toAiNativeRefusal(error: unknown): AiNativeRefusal {
  if (!(error instanceof PortalApiError)) {
    return {
      code: null,
      message: REFUSAL_COPY.transport,
      detail: error instanceof Error ? error.message || null : null,
      status: 0,
      requestId: null,
      state: "failed-retryable",
      mayRetry: true,
      sessionExpired: false,
      notFound: false,
      notEnabled: false,
      conflict: null,
    };
  }
  const { status, code } = error;
  const sessionExpired = status === 401;
  if (sessionExpired) reportSessionExpired();

  // S9-F12 (F7-07, BR-58): a 502 is the bad-gateway kind whatever its code; the code stays on the refusal.
  const kind: Kind | null = status === 502 ? "BAD_GATEWAY" : kindOf(code);
  const kindMessage = kind === "BAD_GATEWAY" ? KIND_COPY.BAD_GATEWAY : kind ? CODE_COPY[code as AiNativeErrorCode] ?? KIND_COPY[kind] : undefined;
  // end S9-F12
  const state = kind ? KIND_STATE[kind] : stateOfStatus(status);
  const message = sessionExpired
    ? REFUSAL_COPY.session
    : kindMessage ??
      (state === "unavailable" ? AI_NATIVE_COPY.unavailable : undefined) ??
      REFUSAL_COPY[state] ??
      REFUSAL_COPY.terminal;

  return {
    code,
    message,
    detail: error.message || null,
    status,
    requestId: error.requestId,
    state,
    mayRetry: state === "unavailable" ? kind !== "NOT_ENABLED" : state === "stale" || state === "failed-retryable",
    sessionExpired,
    notFound: (status === 403 || status === 404) && state === "denied",
    notEnabled: kind === "NOT_ENABLED",
    conflict: kind === "REVISION_CONFLICT" ? "REVISION" : kind === "SUPERSEDED" ? "SUPERSEDED" : null,
  };
}

/** The panel state a refusal resolves to; the server's text rides as detail. */
export function aiNativeRefusalState(refusal: AiNativeRefusal, retainsContent = false): ResearchState {
  return {
    state: refusal.state,
    reason: refusal.message,
    detail: refusalDetail(refusal),
    mayRetry: refusal.mayRetry,
    retainsContent,
  };
}

// S4-A2 F-05b
/**
 * An optional retry hint for a screen that wants it (03 refusal line):
 * `try again in <n> s` from the `Retry-After` header a typed client error
 * kept (seconds, verbatim) or else from `details.retry_after_ms`. Additive:
 * `toAiNativeRefusal` and every other screen's generic sentence are unchanged.
 */
export function retryHint(error: unknown): string | null {
  const typed = error as { retryAfterSeconds?: unknown; details?: { retry_after_ms?: unknown } | null } | null;
  if (typed && typeof typed.retryAfterSeconds === "string" && /^[0-9]{1,6}$/.test(typed.retryAfterSeconds)) {
    return `try again in ${typed.retryAfterSeconds} s`;
  }
  const ms = typed?.details?.retry_after_ms;
  if (typeof ms === "number" && Number.isInteger(ms) && ms >= 0) return `try again in ${Math.ceil(ms / 1000)} s`;
  return null;
}
// end S4-A2 F-05b
