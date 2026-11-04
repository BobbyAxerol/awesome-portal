/**
 * AI Native Loop ANX-01 · session / task / turn / event / interaction /
 * context / usage contracts (status PROPOSED, baseline 7818d563 received 2026-10-22).
 *
 * The zod schemas mirror `packages/contracts/openapi/ai-native-session.openapi.json`
 * one to one; `test/ai-native-session.contract.spec.ts` checks both agree.
 *
 * What this contract never does: it never carries a provider payload, provider
 * continuation, raw tool arguments or raw tool output, a secret, a relation
 * name or SQL to the browser; it never lets the browser choose an id (every
 * id is server-generated `xxx_` + 20 base32 characters); it never turns an
 * interaction answer or a task control into an approval, a QuantBT run or a
 * run cancellation; a missing counter is `null` with an availability, never 0.
 */

import { z } from "zod";

// ---------------------------------------------------------------- primitives

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const INT32 = 2_147_483_647;

function aiNativeId<P extends string>(prefix: P) {
  return z.string().length(24).regex(new RegExp(`^${prefix}_[a-z2-7]{20}$`));
}

/** Generic id grammar shared by every AI Native id kind. */
export const AiNativeIdPattern = /^[a-z]{3}_[a-z2-7]{20}$/;

export const AiNativeWorkspaceIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);
export const AiNativeSessionIdSchema = aiNativeId("ses");
export const AiNativeTaskIdSchema = aiNativeId("tsk");
export const AiNativeTurnIdSchema = aiNativeId("trn");
export const AiNativeAttemptIdSchema = aiNativeId("att");
export const AiNativeEventIdSchema = aiNativeId("evt");
export const AiNativeInteractionIdSchema = aiNativeId("int");
export const AiNativeContextManifestIdSchema = aiNativeId("ctx");
export const AiNativeCheckpointIdSchema = aiNativeId("chk");
export const AiNativeUsageIdSchema = aiNativeId("usg");
/*
 * S4-B1 (DX-111): workspace drafts and authoring ids. `dft`, `val` and `reg`
 * keep the generic three-letter grammar; `dr` (the user-visible checkpoint),
 * `pp`, `pv` and `vt` are two-letter prefixes with their own regex (length 23),
 * so they never match `AiNativeIdPattern`. Upstream ids (`rasrc…`, `rgate…`,
 * `av_…`) are carried verbatim, never minted here.
 */
export const AiNativeDraftIdSchema = aiNativeId("dft");
export const AiNativeDraftRevisionIdSchema = z.string().length(23).regex(/^dr_[a-z2-7]{20}$/);
export const AiNativeProposalIdSchema = z.string().length(23).regex(/^pp_[a-z2-7]{20}$/);
export const AiNativePreviewIdSchema = z.string().length(23).regex(/^pv_[a-z2-7]{20}$/);
export const AiNativeTestPreviewIdSchema = z.string().length(23).regex(/^vt_[a-z2-7]{20}$/);
/** A target preview `pv_` or an E2 test preview `vt_` (one table, DX-119). */
export const AiNativeAnyPreviewIdSchema = z.string().length(23).regex(/^(pv|vt)_[a-z2-7]{20}$/);
export const AiNativeValidationIdSchema = aiNativeId("val");
export const AiNativeRegistrationIdSchema = aiNativeId("reg");
/*
 * S5-B1 (DX-140): experiment, plan node, approval, dispatch command, dispatch
 * attempt and reconcile receipt keep the generic three-letter grammar (`xpt`,
 * not `exp`, which the exposure ledger holds); the plan revision `pl` is a
 * two-letter prefix with its own regex (length 23, hi-fi `pl_0001`). Upstream
 * ids (`rpft_…` preflight token, `rrun_…` run) are carried verbatim, never
 * minted or derived here; upstream `ratt_`/`rjob_`/`rcmd_` are never stored.
 */
export const AiNativeExperimentIdSchema = aiNativeId("xpt");
export const AiNativePlanRevisionIdSchema = z.string().length(23).regex(/^pl_[a-z2-7]{20}$/);
export const AiNativePlanNodeIdSchema = aiNativeId("nod");
export const AiNativeApprovalIdSchema = aiNativeId("apv");
export const AiNativeCommandIdSchema = aiNativeId("cmd");
export const AiNativeDispatchAttemptIdSchema = aiNativeId("dsa");
export const AiNativeReconcileIdSchema = aiNativeId("rcl");
/** S5-B1: a QuantBT run id exactly as the run authority publishes it (`RS/run-create.contract.ts:82`); never minted here. */
export const AiNativeQuantbtRunIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
/*
 * S6-B1 (DX-186): reuse verification receipt, experiment dispatch control,
 * approval revocation, dispatch pacing receipt and run cancel receipt keep the
 * generic three-letter grammar. None of them is ever minted by the browser.
 */
export const AiNativeReuseVerificationIdSchema = aiNativeId("ruv");
export const AiNativeExperimentControlIdSchema = aiNativeId("ctl");
export const AiNativeApprovalRevocationIdSchema = aiNativeId("rvk");
export const AiNativePacingReceiptIdSchema = aiNativeId("pcr");
export const AiNativeRunCancelIdSchema = aiNativeId("rcx");
/* A3 W2D (A3 §7.1, §7.6): the full verification an experiment records for the run its probe linked. */
export const AiNativeFullVerificationIdSchema = aiNativeId("fvr");
/*
 * S7-B1 (DX-221): review attempt, research relation, record retraction and
 * capsule export keep the generic three-letter grammar; never browser-minted.
 */
export const AiNativeReviewIdSchema = aiNativeId("rvw");
export const AiNativeResearchRelationIdSchema = aiNativeId("rel");
export const AiNativeRetractionIdSchema = aiNativeId("rtr");
export const AiNativeCapsuleIdSchema = aiNativeId("cap");
/*
 * S8-B1 (DX-251): provider attempt binding (= actor context ref), egress
 * consent, consent revocation and session provider preference keep the
 * generic three-letter grammar; never browser-minted.
 */
export const AiNativeProviderBindingIdSchema = aiNativeId("acx");
export const AiNativeEgressConsentIdSchema = aiNativeId("egc");
export const AiNativeEgressRevocationIdSchema = aiNativeId("egr");
export const AiNativeProviderPreferenceIdSchema = aiNativeId("prf");
/* S10-B1 (BR-78, DX-S10-B1-6): one persisted view-context selection row; never browser-minted. */
export const AiNativeViewSelectionIdSchema = aiNativeId("vsl");

/** Opaque server-resolved reference (bridge `ref` grammar). Never a URL or path. */
export const AiNativeRefSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/);
export const AiNativeViewContextIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
export const AiNativeIdempotencyKeySchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/);
export const AiNativeClientMessageIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/);
export const AiNativeReasonCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{2,159}$/);
export const AiNativeDigestSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const UtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);
const SequenceSchema = z.number().int().nonnegative().max(MAX_SAFE);
const RevisionSchema = z.number().int().nonnegative().max(INT32);
const SnapshotRevisionSchema = z.number().int().nonnegative().max(MAX_SAFE);
const PositiveRevisionSchema = z.number().int().min(1).max(INT32);
const TokenCountSchema = z.number().int().nonnegative().max(MAX_SAFE);
const CountSchema = z.number().int().nonnegative();
const ToolNameSchema = z.string().max(128).regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);

// --------------------------------------------------------------------- enums

export const AiNativeSessionModeSchema = z.enum(["ASK", "BUILD"]);
export const AiNativeSessionStatusSchema = z.enum(["ACTIVE", "ARCHIVED"]);
export const AiNativeTaskKindSchema = z.enum(["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT", "REVIEW"]);
/** Task axis (01_IA §17.1); never merged with run / approval / evidence axes. */
export const AiNativeTaskStateSchema = z.enum([
  "IDLE",
  "RUNNING",
  "WAITING_INPUT",
  "WAITING_APPROVAL",
  "WAITING_RESOURCE",
  "PAUSED",
  "STOPPED",
  "COMPLETED",
  "FAILED",
]);
export const AiNativeTurnRoleSchema = z.enum(["USER", "AGENT"]);
export const AiNativeTurnStatusSchema = z.enum(["PENDING", "STREAMING", "COMPLETED", "FAILED", "CANCELLED"]);
export const AiNativeAttemptStatusSchema = z.enum([
  "PENDING",
  "STREAMING",
  "AWAITING_TOOL_RESULTS",
  "AWAITING_INTERACTION",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
]);
export const AiNativeTaskControlSchema = z.enum(["STOP", "PAUSE", "RESUME", "BRANCH", "STEER"]);
/** ANX-01 subset of 01_IA §18.1; later phases append. */
export const AiNativeEffectClassSchema = z.enum(["CHAT", "READ_AUTHORIZED", "CONTEXT_ONLY", "TASK_CONTROL", "APPLY_WORKSPACE",
  /* S3-B1 (DX-91, DX-97): a bounded analysis job or episode scan inside the session allowance. */
  "ANALYZE_BOUNDED",
  /* S5-B1 (DX-153, DX-154): prepare an experiment plan (model allowed, Ask + Build); approve + dispatch (a person only, never self-granted).
     Placed before the S4 values so the S3 (index 5) and S4 (last three) contract guards keep their positions. */
  "PREPARE_EXPERIMENT", "APPROVE_DISPATCH",
  /* S6-B1 (DX-185, DX-186): cancel a linked QuantBT run (a person only, never self-granted); inserted after APPROVE_DISPATCH and before
     the S4 values so the S3 (index 5) and S4 (last three) contract guards keep their positions. */
  "RUN_CONTROL",
  /* S7-B1 (DX-221): accept / reject a research decision and export a capsule (a person only, never self-granted); inserted after
     RUN_CONTROL and before the S4 values so the S3 (index 5) and S4 (last three) contract guards keep their positions. */
  "ACCEPT_DECISION", "EXPORT_NEW_PROVIDER",
  /* S4-B1 (DX-127): a preview of a candidate, a structured source proposal, a DRAFT registration (user action only). */
  "PREVIEW_CANDIDATE", "PROPOSE_CHANGE", "REGISTER_DRAFT"]);
export const AiNativeUsageAvailabilitySchema = z.enum(["REPORTED", "PARTIAL", "NOT_REPORTED", "UNKNOWN"]);
export const AiNativeRuntimeLabelSchema = z.enum(["TEST_ADAPTER", "REAL_PROVIDER", "NOT_ENABLED"]);
export const AI_NATIVE_CONTEXT_COMPONENT_KEYS = [
  "actor",
  "intent",
  "source",
  "data",
  "runtime",
  "parameter",
  "evaluation",
  "evidence",
  "ui",
  "instruction",
] as const;
export const AiNativeContextComponentKeySchema = z.enum(AI_NATIVE_CONTEXT_COMPONENT_KEYS);
export const AiNativeContextComponentStateSchema = z.enum(["UNBOUND", "BOUND", "STALE", "DENIED"]);
export const AiNativeContextRefKindSchema = z.enum([
  "DATASET",
  "SYMBOL",
  "RUN",
  "EVIDENCE",
  "ALPHA",
  "ALPHA_VERSION",
  "DRAFT",
  "ARTIFACT",
  "UI_SELECTION",
  /* S5-B1 (DX-153): an experiment `xpt_…`; `experiments.read` reads only a pinned one (before MARKET so the S3 tail MARKET · CLOCK · RANGE stays). */
  "EXPERIMENT",
  /* S3-B1 (DX-92): a persisted market context binding `mkt_…`; candle tools read only a pinned one. */
  "MARKET",
  "CLOCK",
  "RANGE",
]);
/**
 * Closed affordance reason (DX-31). `AI_NATIVE_REASON_NONE` exactly when the
 * affordance is enabled; a new value is a contract change.
 */
export const AI_NATIVE_ACTION_REASON_CODES = [
  "AI_NATIVE_REASON_NO_SESSION",
  "AI_NATIVE_REASON_NO_WORKSPACE",
  "AI_NATIVE_REASON_NO_TASK",
  "AI_NATIVE_REASON_TASK_BUSY",
  "AI_NATIVE_REASON_TASK_NOT_RUNNING",
  "AI_NATIVE_REASON_INTERACTION_STALE",
  "AI_NATIVE_REASON_FLAG_OFF",
  "AI_NATIVE_REASON_NOT_IN_PHASE",
  "AI_NATIVE_REASON_PERMISSION",
  "AI_NATIVE_REASON_PROVIDER_UNAVAILABLE",
  "AI_NATIVE_REASON_BUDGET",
  "AI_NATIVE_REASON_NONE",
  /* S4-B1 (DX-127): draft, proposal, preview, validation and registration affordances. */
  "AI_NATIVE_REASON_NO_DRAFT",
  "AI_NATIVE_REASON_NO_PROPOSAL",
  "AI_NATIVE_REASON_ALREADY_APPLIED",
  "AI_NATIVE_REASON_PROPOSAL_STALE",
  "AI_NATIVE_REASON_HEAD_REGISTERED",
  "AI_NATIVE_REASON_SOURCE_EMPTY",
  "AI_NATIVE_REASON_NO_MARKET_BINDING",
  "AI_NATIVE_REASON_VALIDATION_REQUIRED",
  "AI_NATIVE_REASON_VALIDATION_STALE",
  /* S5-B1 (DX-145, DX-151, DX-154, DX-155): experiment, plan, approval and command affordances. */
  "AI_NATIVE_REASON_NO_EXPERIMENT",
  "AI_NATIVE_REASON_NO_COMMAND",
  "AI_NATIVE_REASON_PLAN_INCOMPLETE",
  "AI_NATIVE_REASON_PLAN_SUPERSEDED",
  "AI_NATIVE_REASON_APPROVAL_VALID",
  "AI_NATIVE_REASON_APPROVAL_EXPIRED",
  "AI_NATIVE_REASON_DEPENDENCY_REQUIRED",
  "AI_NATIVE_REASON_PROBE_ALLOWANCE_EXHAUSTED",
  "AI_NATIVE_REASON_RETRY_NOT_YET",
  "AI_NATIVE_REASON_RECONCILE_NOT_APPLICABLE",
  /* S6-B1 (DX-186): batch, pacing, controls, revoke and in-04 cancel affordances. */
  "AI_NATIVE_REASON_DISPATCH_PAUSED",
  "AI_NATIVE_REASON_NOT_PAUSED",
  "AI_NATIVE_REASON_APPROVAL_REVOKED",
  "AI_NATIVE_REASON_PACING_RUN_ACTIVE",
  "AI_NATIVE_REASON_NOTHING_REMAINING",
  "AI_NATIVE_REASON_RUN_BUDGET_EXHAUSTED",
  "AI_NATIVE_REASON_REUSE_UNAVAILABLE",
  "AI_NATIVE_REASON_STEER_NOT_APPLICABLE",
  "AI_NATIVE_REASON_CANCEL_NOT_AVAILABLE",
  "AI_NATIVE_REASON_RUN_TERMINAL",
  /* S7-B1 (DX-213): review, decision, retraction, capsule and next-version affordances. */
  "AI_NATIVE_REASON_EVIDENCE_NOT_READY",
  "AI_NATIVE_REASON_REVIEW_IN_PROGRESS",
  "AI_NATIVE_REASON_REVIEW_BUDGET_EXHAUSTED",
  "AI_NATIVE_REASON_NO_ALPHA",
  "AI_NATIVE_REASON_DECISION_NOT_PROPOSED",
  "AI_NATIVE_REASON_RECORD_NOT_RETRACTABLE",
  "AI_NATIVE_REASON_CAPSULE_TARGET_NOT_ENABLED",
  "AI_NATIVE_REASON_NO_REGISTERED_VERSION",
  /* S8-B1 (DX-241, DX-251): provider switch, egress consent, reconnect and contract affordance reasons. */
  "AI_NATIVE_REASON_SINGLE_PROVIDER",
  "AI_NATIVE_REASON_PROVIDER_NOT_ADMITTED",
  "AI_NATIVE_REASON_EGRESS_CONSENT_REQUIRED",
  "AI_NATIVE_REASON_PROVIDER_RECONNECT_REQUIRED",
  "AI_NATIVE_REASON_PROVIDER_INCOMPATIBLE",
  /* S11-B4 (BR-85, BR-112, BR-83): branch, evaluation scope and capsule import affordance reasons. */
  "AI_NATIVE_REASON_NO_SETTLED_TURN",
  "AI_NATIVE_REASON_BRANCH_DEPTH_EXCEEDED",
  "AI_NATIVE_REASON_SCOPE_ALREADY_RETROSPECTIVE",
  /* S11-F2 (A 3.4): `analysis.find_counterexamples` — no finished episode analysis in the session; its binding is not the session's market pin. */
  "AI_NATIVE_REASON_NO_EPISODE_ANALYSIS",
  "AI_NATIVE_REASON_NOT_COMPARABLE",
] as const;
export const AiNativeActionReasonCodeSchema = z.enum(AI_NATIVE_ACTION_REASON_CODES);

/**
 * ANX-01 allowlisted action ids (API_AND_TOOL §4); later phases append.
 * `turns.retry` (DX-52, effect CHAT) names in `target_ref` the agent turn a
 * `Retry turn` asks a new attempt of; it is offered only after a FAILED or
 * CANCELLED last attempt.
 */
export const AiNativeActionIdSchema = z.enum([
  "conversation.send",
  "context.update",
  "tasks.control",
  "interactions.reply",
  "navigation.resolve",
  "turns.retry",
  /* S4-B1 (DX-127): Portal actions of a person; none of them is a model tool. */
  "drafts.create",
  "drafts.save_revision",
  "proposal.apply",
  "proposal.reject",
  "draft.restore",
  "preview.request",
  "authoring.validate",
  "alpha.register_draft",
  /* S7-B1 (DX-221): Portal actions of a person (never model tools: the agent proposes through `observations.propose` /
     `decisions.propose` / `reviews.submit`). Placed after the S4 block and before the S6 block so the S5 tail guard holds. */
  "reviews.request",
  "observations.create",
  "decisions.create",
  "decisions.accept",
  "decisions.reject",
  "records.retract",
  "capsules.prepare_export",
  /* S8-B1 (DX-241, DX-251): Portal actions of a person (EXPORT_NEW_PROVIDER, never automatic, never a model tool). Placed after the S7
     block and before the S6 block so the S5 tail guard holds. */
  "provider.select",
  "provider.consent",
  "provider.consent_revoke",
  /* S10-B2 (DX-295): Portal actions of a person (never model tools): accept an agent proposal, approve the core idea / invariants. Placed
     after the S8 block and before the S6 block so the S5 tail guard holds. */
  "records.accept",
  "profile_core.approve",
  /* S11-B2 (BR-114): the non-CHAT send actions of `AI_NATIVE_SEND_ACTIONS` as affordances (effect CHAT, published with context v1 only); the browser
     passes one as the send `action_id` only while it is enabled. Placed after the S10-B2 block and before the S6 block so the S5 tail guard holds. */
  "analysis.request",
  "authoring.request",
  "experiment.request",
  /* S11-B4 (BR-85, BR-112, BR-83): Portal actions of a person (never model tools): branch a session, switch its evaluation scope to
     retrospective, import a capsule manifest. Placed after the S10-B2 block and before the S6 block so the S5 tail guard holds. */
  "branches.create",
  "evaluation_scope.switch_retrospective",
  "capsules.import",
  /* S6-B1 (DX-186): `experiments.steer` and `experiments.review_remaining` are also model tools (DRAFT plans only); the five others are
     Portal actions of a person. Placed before the S5 block so the S5 tail guard (the last four ids) keeps its position (DX-S6-B1-2). */
  "experiments.steer",
  "experiments.review_remaining",
  "experiments.dispatch_remaining",
  "experiments.pause_dispatch",
  "experiments.resume_dispatch",
  "approvals.revoke",
  "research.cancel_run",
  // S11-B5 (BR-76): start / stop the consented continuation of a finite approved batch; Portal actions of the approving person, never model
  // tools. Placed after the S6 block and before the S5 block so the S5 tail guard (the last four ids) holds.
  "experiments.start_continuation",
  "experiments.stop_continuation",
  // S11-F1 (01 Edit brief): save a session brief revision against the revision read; a Portal action of a person, never a model tool.
  // Placed after the S11-B5 block and before the S5 block so the S5 tail guard and the S11-B2 send-kind slice hold.
  "brief.save",
  // S11-F2 (A 3.4, C-M2): `Find counterexamples` on 01 / 02 / 03 — the predicate of a finished episode analysis negated on the same binding;
  // a Portal action of a person, never a model tool (the model calls `market.find_episodes`). Placed after the S11-F1 block and before the S5
  // block so the S5 tail guard and the S11-B2 send-kind slice hold.
  "analysis.find_counterexamples",
  // S12-P10 (A2 §9.8, QF-BE-11): the person's own assessment on 05 (`POST assessments`); a Portal action of a person, never a model tool (the
  // model proposes one through `observations.propose` / `reviews.submit`). Placed after the S11-F2 action and before the S5 block so the S5 tail
  // guard and the S11-B2 send-kind slice hold.
  "assessments.create",
  /* S5-B1 (DX-153, DX-154): `experiments.prepare` is also a model tool (DRAFT plans only); the three others are Portal actions of a person. */
  "experiments.prepare",
  "experiments.approve",
  "commands.reconcile",
  "commands.retry_dispatch",
]);

export const AI_NATIVE_EVENT_TYPES = [
  "turn.accepted",
  "turn.started",
  "text.delta",
  "tool.call.requested",
  "tool.call.completed",
  "interaction.requested",
  "interaction.answered",
  "usage.updated",
  "turn.completed",
  "turn.failed",
  "turn.cancelled",
  "task.state_changed",
  "context.updated",
  "snapshot.invalidated",
] as const;
export const AiNativeEventTypeSchema = z.enum(AI_NATIVE_EVENT_TYPES);

/** Codes this module emits (`AI_NATIVE_<SURFACE>_<KIND>`). */
export const AI_NATIVE_ERROR_CODES = [
  "AI_NATIVE_NOT_ENABLED",
  "AI_NATIVE_SESSION_INVALID",
  "AI_NATIVE_SESSION_NOT_FOUND",
  "AI_NATIVE_SESSION_UNAVAILABLE",
  "AI_NATIVE_SNAPSHOT_INVALID",
  "AI_NATIVE_EVENTS_INVALID",
  "AI_NATIVE_EVENTS_CAPACITY",
  "AI_NATIVE_CONTEXT_INVALID",
  "AI_NATIVE_MESSAGE_INVALID",
  "AI_NATIVE_TASK_INVALID",
  "AI_NATIVE_TASK_NOT_FOUND",
  "AI_NATIVE_TASK_BUSY",
  "AI_NATIVE_TURN_INVALID",
  "AI_NATIVE_TURN_NOT_FOUND",
  "AI_NATIVE_TURN_NOT_RETRYABLE",
  "AI_NATIVE_INTERACTION_INVALID",
  "AI_NATIVE_INTERACTION_NOT_FOUND",
  "AI_NATIVE_INTERACTION_SUPERSEDED",
  "AI_NATIVE_USAGE_INVALID",
  "AI_NATIVE_ACTIVITY_INVALID",
  "AI_NATIVE_REVISION_CONFLICT",
  "AI_NATIVE_IDEMPOTENCY_CONFLICT",
  "AI_NATIVE_CSRF_REJECTED",
  /* S2-B3 (S2_W2_COMMON frozen contract): profile records, decisions, exposure ledger. */
  "AI_NATIVE_PROFILE_INVALID",
  "AI_NATIVE_NOT_READABLE",
  "PROFILE_REF_NOT_RESOLVABLE",
  "OBSERVATION_VALUE_UNSOURCED",
  "ASSESSMENT_EVIDENCE_INSUFFICIENT",
  "PROFILE_REVISION_CONFLICT",
  "DECISION_NOT_PROPOSED",
  /* S3-B1 (S3_COMMON frozen contract): market context, analysis jobs, governor, allowance, worker ingress. */
  "AI_NATIVE_ANALYSIS_NOT_ENABLED",
  "AI_NATIVE_ANALYSIS_INVALID",
  "MARKET_BINDING_NOT_RESOLVABLE",
  "MARKET_RANGE_UNAVAILABLE",
  "ANALYSIS_KIND_UNSUPPORTED",
  "ANALYSIS_FORMULA_INVALID",
  "ANALYSIS_RESOURCE_UNAVAILABLE",
  "ANALYSIS_ALLOWANCE_EXHAUSTED",
  "ANALYSIS_NOT_READABLE",
  "ANALYSIS_RESULT_INVALID",
  "ANALYSIS_RESULT_CONFLICT",
  "ANALYSIS_INGRESS_FORBIDDEN",
  "ANALYSIS_INGRESS_UNAVAILABLE",
  "ANALYSIS_INPUT_BARS_INVALID",
  /* S4-B1 (S4_COMMON frozen contract, DX-127): drafts, proposals, previews, validations, registrations. */
  "AI_NATIVE_DRAFTS_NOT_ENABLED",
  "AI_NATIVE_PREVIEW_NOT_ENABLED",
  "AI_NATIVE_AUTHORING_NOT_ENABLED",
  "AI_NATIVE_DRAFTS_INVALID",
  "AI_NATIVE_PREVIEW_INVALID",
  "AI_NATIVE_AUTHORING_INVALID",
  "DRAFT_NOT_READABLE",
  "PROPOSAL_NOT_READABLE",
  "PREVIEW_NOT_READABLE",
  "DRAFT_HEAD_CONFLICT",
  "DRAFT_HEAD_REGISTERED",
  "PROPOSAL_BASE_STALE",
  "PROPOSAL_NOT_OPEN",
  "PROPOSAL_PAYLOAD_DIGEST_MISMATCH",
  "PREVIEW_ALLOWANCE_EXHAUSTED",
  "VALIDATION_DIGEST_MISMATCH",
  "REGISTRATION_VALIDATION_STALE",
  "REGISTRATION_VALIDATION_EXPIRED",
  "REGISTRATION_GATES_REQUIRED",
  "REGISTRATION_ACK_MISMATCH",
  "DRAFT_SOURCE_TOO_LARGE",
  "DRAFT_SOURCE_NOT_UTF8",
  "DRAFT_ORIGIN_NOT_READABLE",
  "DRAFT_ORIGIN_BUILT_IN",
  "DRAFT_TEMPLATE_UNKNOWN",
  "RESTORE_REVISION_NOT_IN_DRAFT",
  "PROPOSAL_EDIT_INVALID",
  "BINDING_HELPER_NOT_SUPPORTED",
  "PREVIEW_BINDING_REQUIRED",
  "PREVIEW_RUNTIME_UNSUPPORTED",
  "PREVIEW_PINS_INVALID",
  "VALIDATION_SOURCE_EMPTY",
  "REGISTRATION_ALPHA_ID_INVALID",
  "VALIDATION_UPSTREAM_REFUSED",
  "REGISTRATION_UPSTREAM_REFUSED",
  "VALIDATION_UNAVAILABLE",
  /* S5-B1 (S5_COMMON frozen contract §Error codes, incl. S5-B2's command codes): experiments, plans, approvals, dispatch commands. */
  "AI_NATIVE_EXPERIMENTS_NOT_ENABLED",
  "AI_NATIVE_DISPATCH_NOT_ENABLED",
  "AI_NATIVE_EXPERIMENTS_INVALID",
  "EXPERIMENT_NOT_READABLE",
  "PLAN_NOT_READABLE",
  "COMMAND_NOT_READABLE",
  "PLAN_HEAD_CONFLICT",
  "PLAN_NOT_READY",
  "PLAN_SUPERSEDED",
  "PLAN_DIGEST_MISMATCH",
  "APPROVAL_NODE_MISMATCH",
  "APPROVAL_EXPIRED",
  "PROBE_ALLOWANCE_EXHAUSTED",
  "DISPATCH_DEPENDENCY_REQUIRED",
  "COMMAND_SEQ_CONFLICT",
  "COMMAND_NOT_RETRYABLE",
  "RECONCILE_NOT_APPLICABLE",
  "RETRY_NOT_YET",
  "EXPERIMENT_SOURCE_INVALID",
  "PROBE_PINS_INVALID",
  "PLAN_SETUP_UNAVAILABLE",
  /* S6-B1 (S6_COMMON §Error codes, incl. S6-B2's dispatch, control, revoke and cancel codes): batches. */
  "AI_NATIVE_BATCH_NOT_ENABLED",
  "AI_NATIVE_RUN_CANCEL_NOT_ENABLED",
  "APPROVAL_NOT_READABLE",
  "STEER_NOT_APPLICABLE",
  "REMAINING_NOT_APPLICABLE",
  "REUSE_UNAVAILABLE",
  "RUN_BUDGET_EXHAUSTED",
  "NOTHING_TO_DISPATCH",
  "DISPATCH_PACING_ACTIVE",
  "DISPATCH_PAUSED",
  "APPROVAL_REVOKED",
  "APPROVAL_NOT_REVOCABLE",
  "CONTROL_SEQ_CONFLICT",
  "CONTROL_NOT_APPLICABLE",
  "RUN_CANCEL_NOT_APPLICABLE",
  "RUN_CANCEL_REFUSED",
  "BATCH_SPEC_INVALID",
  "STEER_SELECTION_INVALID",
  /* S7-B1 (S7_COMMON §Error codes, incl. S7-B2's capsule codes): readout, reviews, findings, decisions, retraction, lineage, capsules. */
  "AI_NATIVE_READOUT_NOT_ENABLED",
  "AI_NATIVE_REVIEWS_NOT_ENABLED",
  "AI_NATIVE_CAPSULES_NOT_ENABLED",
  "REVIEW_EVIDENCE_NOT_READY",
  "REVIEW_BUDGET_EXHAUSTED",
  "REVIEW_ALREADY_SUBMITTED",
  "FINDING_REVISION_STALE",
  "DECISION_NOT_REJECTABLE",
  "RECORD_NOT_RETRACTABLE",
  "CAPSULE_TARGET_NOT_ENABLED",
  "REVIEW_SCOPE_INVALID",
  "FINDING_REF_NOT_RESOLVABLE",
  "FINDING_VALUE_UNSOURCED",
  "FINDING_VALUE_MISMATCH",
  "FINDING_SCOPE_INVALID",
  "STRENGTH_EVIDENCE_REQUIRED",
  "DECISION_EVIDENCE_REQUIRED",
  "RESEARCH_CONTEXT_NOT_RESOLVABLE",
  "CAPSULE_SELECTION_INVALID",
  "CAPSULE_TOO_LARGE",
  /* S8-B1 (S8_COMMON §Error codes, incl. S8-D1's usage v2 gate): provider capabilities, preference, egress consent. */
  "AI_NATIVE_PROVIDER_NOT_ENABLED",
  "AI_NATIVE_USAGE_V2_NOT_ENABLED",
  "PROVIDER_PROFILE_NOT_ADMITTED",
  "EGRESS_POLICY_CHANGED",
  "EGRESS_CONSENT_ALREADY_REVOKED",
  "EGRESS_CLASS_NOT_CONSENTABLE",
  "EGRESS_CLASS_INVALID",
  /* S10-C1 (BR-94): a send action whose task kind needs a flag that is off (family flag or context v1). */
  "AI_NATIVE_SEND_ACTION_NOT_ENABLED",
  /* S10-B1 (BR-43, F6-12, BR-78): analysis attempt cancel, the context v1 gate of the selection route, selection refusals. */
  "ANALYSIS_ATTEMPT_TERMINAL",
  "ANALYSIS_CANCEL_NOT_AVAILABLE",
  "AI_NATIVE_CONTEXT_V1_NOT_ENABLED",
  "AI_NATIVE_SELECTION_INVALID",
  "AI_NATIVE_SELECTION_NOT_FOUND",
  /* S10-B2 (DX-295, BR-33, BR-84): the user acceptance of an agent record, the core idea / invariant entries and their revision CAS. */
  "RECORD_NOT_ACCEPTABLE",
  "CORE_ENTRY_INVALID",
  "CORE_REVISION_CONFLICT",
  /* S11-B1 (BR-115, BR-60): an analysis attempt that is not SUCCEEDED / PARTIAL cannot start a draft; a preview without a declared pin. */
  "AI_NATIVE_DRAFT_ORIGIN_NOT_CITABLE",
  "AI_NATIVE_PREVIEW_PINS_REQUIRED",
  /* S11-B4 (BR-112, BR-85, BR-83, BR-116): causal cutoff refusal, evaluation scope, research branches, capsule import and provider egress. */
  "AI_NATIVE_ANALYSIS_CUTOFF_REFUSED",
  "AI_NATIVE_SCOPE_REVISION_CONFLICT",
  "AI_NATIVE_SCOPE_NOT_SWITCHABLE",
  "AI_NATIVE_BRANCHES_NOT_ENABLED",
  "AI_NATIVE_BRANCH_PARENT_NOT_SETTLED",
  "AI_NATIVE_BRANCH_DEPTH_EXCEEDED",
  "AI_NATIVE_CAPSULE_IMPORT_NOT_ENABLED",
  "AI_NATIVE_CAPSULE_IMPORT_INVALID",
  "AI_NATIVE_CAPSULE_IMPORT_DIGEST_MISMATCH",
  "AI_NATIVE_CAPSULE_EGRESS_NOT_ALLOWED",
  // S11-F1 (01 Edit brief): a brief moved since it was read (CAS), a brief save on a session that is not ACTIVE.
  "AI_NATIVE_BRIEF_REVISION_CONFLICT",
  "AI_NATIVE_BRIEF_NOT_WRITABLE",
  // S11-K2 (A: 5.5): a reply to a question card that expired (no answer in time); nothing is recorded or granted.
  "AI_NATIVE_INTERACTION_EXPIRED",
  // S11-F2 (A 3.4): a counterexample scan the session's `analysis.find_counterexamples` affordance would not offer (re-checked at execution).
  "AI_NATIVE_COUNTEREXAMPLE_NOT_OFFERED",
  // S12-P2B (A2 §13.7, DX-P2B-05): user preferences: an invalid request, a moved revision (CAS), a budget default above today's limit.
  "AI_NATIVE_PREFERENCES_INVALID",
  "AI_NATIVE_PREFERENCES_REVISION_CONFLICT",
  "AI_NATIVE_PREFERENCE_OUT_OF_LIMIT",
  // A3 W2D (A3 §7.1, §7.6): recording a full verification on the experiment its probe belongs to.
  "FULL_VERIFICATION_RUN_NOT_READABLE",
  "FULL_VERIFICATION_PARENT_NOT_LINKED",
  "FULL_VERIFICATION_NOT_A_CLONE",
  "FULL_VERIFICATION_VERSION_MISMATCH",
  "FULL_VERIFICATION_LINEAGE_NOT_READABLE",
] as const;
export const AiNativeErrorCodeSchema = z.enum(AI_NATIVE_ERROR_CODES);
export type AiNativeErrorCode = z.infer<typeof AiNativeErrorCodeSchema>;

/** One neutral message for 403 and 404 (F-04): existence is never disclosed. */
export const AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE = "AI Native resource was not found.";

// ------------------------------------------------------------------- context

export const AiNativeContextRefSchema = z.object({
  ref_kind: AiNativeContextRefKindSchema,
  ref: AiNativeRefSchema,
  /**
   * A3-W2C (B3): on an ALPHA_VERSION pin only, the alpha the registry pairs the version with in this workspace,
   * confirmed by the server at pin time (`settleVersionPins`); absent = not confirmed (an older pin, a version
   * the registry did not answer, or the readout off). A request may name it; an unconfirmed pair is refused.
   */
  alpha_id: AiNativeRefSchema.optional(),
}).strict().superRefine((value, context) => {
  if (value.alpha_id !== undefined && value.ref_kind !== "ALPHA_VERSION") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["alpha_id"], message: "alpha_id belongs to an ALPHA_VERSION ref only" });
  }
});

export const AiNativeContextComponentSchema = z.object({
  state: AiNativeContextComponentStateSchema,
  ref: AiNativeRefSchema.nullable(),
  digest: AiNativeDigestSchema.nullable(),
  summary: z.string().min(1).max(240).nullable(),
}).strict();

export const AiNativeContextManifestSchema = z.object({
  actor: AiNativeContextComponentSchema,
  intent: AiNativeContextComponentSchema,
  source: AiNativeContextComponentSchema,
  data: AiNativeContextComponentSchema,
  runtime: AiNativeContextComponentSchema,
  parameter: AiNativeContextComponentSchema,
  evaluation: AiNativeContextComponentSchema,
  evidence: AiNativeContextComponentSchema,
  ui: AiNativeContextComponentSchema,
  instruction: AiNativeContextComponentSchema,
}).strict();

const PinnedRefsSchema = z.array(AiNativeContextRefSchema).max(32);

export const AiNativeSessionContextSchema = z.object({
  revision: RevisionSchema,
  /** Ask / Build of this context revision (F2-05): the session's persisted mode, restored on reload. */
  mode: AiNativeSessionModeSchema,
  manifest: AiNativeContextManifestSchema,
  pinned_refs: PinnedRefsSchema,
}).strict();

// ------------------------------------------------------------------- session

export const AiNativeSessionCountsSchema = z.object({
  turns: CountSchema,
  tasks_active: CountSchema,
  interactions_awaiting: CountSchema,
}).strict();

export const AiNativeSessionSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  title: z.string().min(1).max(200).nullable(),
  mode: AiNativeSessionModeSchema,
  status: AiNativeSessionStatusSchema,
  context_revision: RevisionSchema,
  snapshot_revision: SnapshotRevisionSchema,
  event_cursor: SequenceSchema,
  task_state: AiNativeTaskStateSchema.nullable(),
  counts: AiNativeSessionCountsSchema,
  created_at_utc_ms: UtcMsSchema,
  updated_at_utc_ms: UtcMsSchema,
  last_activity_at_utc_ms: UtcMsSchema,
  /** A3 §9.3 (Resume summary): on list rows only; absent on every other answer and from an older producer. */
  summary: z.lazy(() => AiNativeSessionSummarySchema).optional(),
}).strict();

export const AiNativeSessionListPageSchema = z.object({
  schema_version: z.literal("ai_native.session_list.v1"),
  /** The workspace this page lists; the browser names it on the first create (DX-28). */
  workspace_id: AiNativeWorkspaceIdSchema,
  items: z.array(AiNativeSessionSchema).max(50),
  next_cursor: z.string().min(1).max(512).nullable(),
  coverage: z.enum(["COMPLETE", "PARTIAL"]),
  etag: z.string().min(1).max(160),
  as_of_utc_ms: UtcMsSchema,
}).strict();

/** `workspace_id` absent → the Portal session's workspace (DX-28); membership is checked either way. */
export const AiNativeSessionCreateRequestSchema = z.object({
  workspace_id: AiNativeWorkspaceIdSchema.optional(),
  title: z.string().min(1).max(200).optional(),
  mode: AiNativeSessionModeSchema,
  initial_context: z.object({ refs: PinnedRefsSchema }).strict().optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeSessionCreateResultSchema = z.object({
  schema_version: z.literal("ai_native.session_create.v1"),
  session: AiNativeSessionSchema,
  replayed: z.boolean(),
}).strict();

// ------------------------------------------------------------------ snapshot

export const AiNativeNavigationTargetSchema = z.object({
  target_key: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),
  ref: AiNativeRefSchema.nullable(),
}).strict();

export const AiNativeActionAffordanceSchema = z.object({
  action_id: AiNativeActionIdSchema,
  target_ref: AiNativeRefSchema.nullable(),
  context_revision: RevisionSchema,
  enabled: z.boolean(),
  reason_code: AiNativeActionReasonCodeSchema,
  reason_detail: z.string().min(1).max(240).optional(),
  required_inputs: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(16),
  /* S6-B1 (DX-177, DX-186): `NEW_APPROVAL_BEFORE_DISPATCH` = the action writes a new plan revision that needs its own approval. */
  approval_requirement: z.enum(["NONE", "CONFIRMATION", "APPROVAL", "NEW_APPROVAL_BEFORE_DISPATCH"]),
  effect_class: AiNativeEffectClassSchema,
  cost_summary: z.string().min(1).max(240).nullable(),
  navigation_target: AiNativeNavigationTargetSchema.nullable(),
}).strict().superRefine((value, context) => {
  if (value.enabled !== (value.reason_code === "AI_NATIVE_REASON_NONE")) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["reason_code"], message: "AI_NATIVE_REASON_NONE exactly when enabled" });
  }
});

export const AiNativeSelectedSchema = z.object({
  task_id: AiNativeTaskIdSchema.nullable(),
  turn_id: AiNativeTurnIdSchema.nullable(),
  run_ref: AiNativeRefSchema.nullable(),
  lane: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).nullable(),
  revision: z.string().min(1).max(160).nullable(),
  /* S6-B1 (DX-184): the selected experiment scope (snapshot query `experiment_id` / `node_id`, else the latest experiment); never persisted (BR-78). */
  experiment_id: AiNativeExperimentIdSchema.optional(),
  plan_revision_id: AiNativePlanRevisionIdSchema.optional(),
  node_id: AiNativePlanNodeIdSchema.optional(),
  selection_source: z.enum(["EXPLICIT", "LATEST_EXPERIMENT"]).optional(),
  /** An explicit selection that could not be read falls back silently; existence is never disclosed. */
  selection_absence: z.enum(["SELECTION_NOT_READABLE"]).nullable().optional(),
}).strict();

/**
 * S3-B1 (DX-96, DX-97): the compute axis of a snapshot. `active` / `queued`
 * count analysis attempts of this workspace cell under the `analysis_v1`
 * profile; `budget` is what is left of this session's allowance (an approved
 * interaction adds one analysis). Never a promise that a slot is free.
 */
export const AiNativeComputeAxisSchema = z.object({
  profile: z.literal("analysis_v1"),
  active: z.number().int().nonnegative().max(10_000),
  queued: z.number().int().nonnegative().max(10_000),
  /* S11-B3 (F7-09, DX-S11-B3-3): how many of `queued` are previews (same slot); present only while FEATURE_AI_NATIVE_PREVIEW is on. */
  queued_previews: z.number().int().nonnegative().max(10_000).optional(),
  budget: z.object({
    analyses_remaining: z.number().int().nonnegative().max(10_000),
    cpu_ms_remaining: z.number().int().nonnegative().max(MAX_SAFE),
  }).strict(),
}).strict();

/**
 * S4-B1 (DX-114, DX-127): the stored state of a proposal (append-only state
 * log) and the axis state, which adds the derived `STALE` (a PROPOSED
 * proposal whose base is no longer the draft head; never written).
 */
export const AiNativeProposalStateSchema = z.enum(["PROPOSED", "ACCEPTED", "REJECTED", "SUPERSEDED"]);
export const AiNativeProposalAxisStateSchema = z.enum(["PROPOSED", "STALE", "ACCEPTED", "REJECTED", "SUPERSEDED"]);
/** The latest proposal of the session's draft; null when there is none. */
export const AiNativeProposalAxisSchema = z.object({
  proposal_id: AiNativeProposalIdSchema,
  state: AiNativeProposalAxisStateSchema,
}).strict();
/**
 * S4-B1 (DX-124): derived validation state of the draft head. `CHECKING` is a
 * browser state while a Check request is in flight; the server never emits it.
 * `STALE` = the head digest differs from the validated digest; `EXPIRED` = the
 * upstream source TTL passed (re-check re-parses the same bytes).
 */
export const AiNativeDraftValidationAxisSchema = z.enum(["NOT_CHECKED", "CHECKING", "PASS", "FAIL", "STALE", "EXPIRED"]);
/** S4-B1 (DX-127): the draft the session works on (the pinned DRAFT ref, else the newest draft created in the session). */
export const AiNativeDraftAxisSchema = z.object({
  draft_id: AiNativeDraftIdSchema,
  head_revision_id: AiNativeDraftRevisionIdSchema,
  head_seq: z.number().int().min(1).max(INT32),
  head_digest: AiNativeDigestSchema,
  registration: z.object({
    state: z.enum(["NOT_REGISTERED", "DRAFT"]),
    alpha_version_id: z.string().regex(/^av_[A-Za-z0-9][A-Za-z0-9_.-]{0,190}$/).nullable(),
    /** S12-P9 (DX-338): true only for the draft that registered these bytes (DX-118); optional for older producers. */
    locked: z.boolean().optional(),
  }).strict(),
}).strict();
/**
 * S4-B1 (DX-122, owner of the semantics: S4-B2): the TARGET preview of the
 * session's draft. `state` is the attempt status of the newest request (S3
 * vocabulary) or NONE; while a newer request runs, `current_preview_id` keeps
 * naming the preview that is shown.
 */
export const AiNativePreviewAxisSchema = z.object({
  current_preview_id: AiNativePreviewIdSchema.nullable(),
  running_preview_id: AiNativePreviewIdSchema.nullable(),
  state: z.enum(["NONE", "QUEUED", "RUNNING", "SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]),
}).strict();

// ------------------------------------------------- S5-B1 experiment axes (DX-154)

/** Guide G:281 plan axis: DRAFT / INCOMPLETE / READY_TO_APPROVE are stored; SUPERSEDED and CLOSED are derived, never written. */
export const AiNativePlanCompilationStatusSchema = z.enum(["DRAFT", "INCOMPLETE", "READY_TO_APPROVE"]);
export const AiNativePlanDerivedSchema = z.enum(["CURRENT", "SUPERSEDED", "CLOSED"]);
/** DX-145: the computed effectiveness of a stored approval (`REVOKED` reserved for ANX-06, never produced in S5). */
export const AiNativeApprovalEffectiveSchema = z.enum(["VALID", "EXPIRED", "REVOKED", "SCOPE_MISMATCH", "AUTH_REQUIRED"]);
/** Guide G:280 approval axis: NONE when the selected plan has no approval. */
export const AiNativeApprovalAxisSchema = z.enum(["NONE", "VALID", "EXPIRED", "REVOKED", "SCOPE_MISMATCH", "AUTH_REQUIRED"]);
/**
 * DX-147, DX-148: the stored state log of a dispatch command. The read model
 * reports `OUTCOME_UNKNOWN` for a DISPATCHING command whose lease expired
 * (derived, never written by a read).
 */
export const AiNativeCommandStateSchema = z.enum(["READY", "DISPATCHING", "WAITING_RESOURCE", "OUTCOME_UNKNOWN", "ADMITTED", "FAILED_BEFORE_ADMISSION", "RUN_LINK_MISMATCH"]);
/** Guide G:282 node axis (REUSED / SKIPPED belong to multi-node plans, ANX-06) plus the command's RUN_LINK_MISMATCH. */
export const AiNativeNodeStateSchema = z.enum(["PLANNED", "READY", "WAITING_RESOURCE", "DISPATCHING", "OUTCOME_UNKNOWN", "ADMITTED", "REUSED", "SKIPPED",
  "FAILED_BEFORE_ADMISSION", "RUN_LINK_MISMATCH"]);
export const AiNativeExperimentRuntimeSchema = z.enum(["REAL", "FIXTURE"]);
/** The selected plan revision of the session (Q-11: the latest experiment of the session). */
export const AiNativePlanAxisSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema,
  plan_revision_id: AiNativePlanRevisionIdSchema,
  seq: z.number().int().min(1).max(INT32),
  compilation_status: AiNativePlanCompilationStatusSchema,
  derived: AiNativePlanDerivedSchema,
  /* S10-B1 (F10-03, DX-S10-B1-7): the head plan's first registered source verbatim (config order), or null when it names none. */
  registered_source: z.object({
    kind: z.literal("REGISTERED_ALPHA_VERSION"),
    alpha_id: AiNativeRefSchema,
    alpha_version_id: z.string().regex(/^av_[A-Za-z0-9][A-Za-z0-9_.-]{0,190}$/),
    digest: AiNativeDigestSchema,
  }).strict().nullable().optional(),
}).strict();
export const AiNativeNodeAxisSchema = z.object({
  node_id: AiNativePlanNodeIdSchema,
  state: AiNativeNodeStateSchema,
  command_id: AiNativeCommandIdSchema.nullable(),
}).strict();
/** A run linked from an upstream 202 receipt only (DX-150); `null` on the axis = no run linked (UNBOUND). */
export const AiNativeRunAxisSchema = z.object({
  run_id: AiNativeQuantbtRunIdSchema,
  link_verified: z.boolean(),
  /* S6-B1 (DX-184): REUSE = the selected node reuses this run (verified by requested-spec digest); COMMAND = linked from an upstream 202. */
  link_kind: z.enum(["COMMAND", "REUSE"]).optional(),
}).strict();
/** Q-14: with a linked run the snapshot says NOT_OBSERVED (no upstream read per snapshot); never UNBOUND beside a run. */
export const AiNativeEvidenceAxisSchema = z.enum(["UNBOUND", "NOT_OBSERVED",
  /* S11-C4 (BR-34, F5-30): readout on — the newest persisted evidence read of the selected run and lane (no upstream read per snapshot). */
  "PENDING", "AVAILABLE", "PARTIAL", "UNAVAILABLE_IN_LANE", "ABSENT"]);
/**
 * S11-C4 (BR-34, F5-30): what the derived evidence axis was read from — the
 * newest persisted `evidence_claims` READ_RECEIPT of the selected run and
 * lane, or the newest EVIDENCE card of the run (historical lane only),
 * whichever was persisted later; its typed absence code and lane state
 * verbatim. The revision rides in `selected.revision`. Absent when nothing
 * was read (axis NOT_OBSERVED) or the readout is off.
 */
export const AiNativeEvidenceDetailSchema = z.object({
  source: z.enum(["READ_RECEIPT", "EVIDENCE_CARD"]),
  read_at_utc_ms: UtcMsSchema,
  code: z.string().min(1).max(160).nullable(),
  lane_state: z.string().min(1).max(64).nullable(),
}).strict();
/** DX-151, DX-154: plan counts, the session probe allowance and the runtime of the selected experiment. */
export const AiNativeExperimentAxisSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema,
  counts: z.object({
    planned_nodes: z.number().int().nonnegative().max(64),
    reused_nodes: z.number().int().nonnegative().max(64),
    admitted_new_runs: z.number().int().nonnegative().max(64),
    not_started_nodes: z.number().int().nonnegative().max(64),
    skipped_nodes: z.number().int().nonnegative().max(64),
    /* S6-B1 (DX-181, D-13): additive parts so the counts sum to planned_nodes. */
    unresolved_nodes: z.number().int().nonnegative().max(64).optional(),
    failed_nodes: z.number().int().nonnegative().max(64).optional(),
  }).strict(),
  probe_allowance: z.object({
    used: z.number().int().nonnegative().max(1_000),
    limit: z.number().int().nonnegative().max(1_000),
  }).strict(),
  runtime: AiNativeExperimentRuntimeSchema,
  /* S6-B1 (DX-182, DX-178, DX-183): session run budget, experiment dispatch control and the derived experiment task state. */
  run_budget: z.object({
    reserved: z.number().int().nonnegative().max(1_000),
    charged: z.number().int().nonnegative().max(1_000),
    limit: z.number().int().nonnegative().max(1_000),
  }).strict().optional(),
  dispatch_control: z.object({
    state: z.enum(["ACTIVE", "PAUSED"]),
    seq: z.number().int().nonnegative().max(INT32),
  }).strict().optional(),
  task_state: z.enum(["RUNNING", "WAITING_APPROVAL", "WAITING_RESOURCE", "PAUSED", "COMPLETED"]).nullable().optional(),
  task_reason_code: AiNativeReasonCodeSchema.nullable().optional(),
  /* A3 W2D (A3 §7.1, §7.6): the newest full verification recorded on this experiment; absent when none is recorded. */
  full_verification: z.lazy(() => AiNativeExperimentFullVerificationAxisSchema).optional(),
}).strict();

// ------------------------------------------------- S7-B1 review vocabulary (DX-202, DX-204)

/**
 * S7-B1 (DX-202): the review state of a scope, derived on every read and never
 * stored. NOT_REQUESTED = no attempt; WAITING_EVIDENCE = a run is bound but no
 * AVAILABLE evidence read is persisted; GENERATING = the attempt's turn is not
 * terminal; READY = the turn COMPLETED and an output row exists;
 * FAILED_PROVIDER = the turn FAILED / CANCELLED or COMPLETED without output;
 * STALE = a newer evidence revision of a scoped run is persisted than the one
 * the attempt read. Retry is a new attempt, never a rerun.
 */
export const AiNativeReviewStateSchema = z.enum(["NOT_REQUESTED", "WAITING_EVIDENCE", "GENERATING", "READY", "FAILED_PROVIDER", "STALE"]);
/** S7-B1 (DX-204): the deterministic checks a finding submission runs before anything is written. */
export const AiNativeFindingCheckSchema = z.enum(["REF_RESOLVABLE", "HUB_REVISION_MATCH", "VALUE_MATCH", "SUPPORT_HAS_PRESENT_EVIDENCE", "FIXED_WINDOW_NO_FOLD", "REUSE_COUNTED_ONCE"]);

// ------------------------------------------------- S8-B1 provider vocabulary (DX-238, DX-241)

/**
 * S8-B1 (DX-238): the data classes a model turn may send to a provider.
 * PLATFORM_INSTRUCTIONS is never gated; ATTACHMENTS is always DENIED in V1.
 * Declared here because the snapshot `provider` axis carries them;
 * `provider/provider.contract.ts` re-exports them.
 */
export const AiNativeEgressClassSchema = z.enum([
  "PLATFORM_INSTRUCTIONS",
  "CONVERSATION",
  "WORKSPACE_REFERENCE",
  "AGGREGATE_METRICS",
  "SOURCE",
  "BAR_WINDOWS",
  "PRIVATE_NOTES",
  "ATTACHMENTS",
]);
export const AiNativeEgressRuleSchema = z.enum(["ALLOWED", "CONSENT_REQUIRED", "DENIED"]);
/** S8-B1 (DX-236): why a profile answers an attempt; NONE only on a capability read with nothing admitted. */
export const AiNativeProviderSelectionSourceSchema = z.enum(["SESSION_PREFERENCE", "DEPLOYMENT_DEFAULT", "ONLY_ADMITTED", "BRIDGE_ORDER", "NONE"]);

/**
 * S8-B1 (DX-241): the provider axis, derived from persisted rows only (the
 * last attempt binding, the preference, consents, the deployment egress
 * policy) and the in-process memo of the last capability read; never a bridge
 * call inside the snapshot GET. A test adapter is TEST_ADAPTER, never a
 * provider. Absent while `FEATURE_AI_NATIVE_PROVIDER` is off.
 */
export const AiNativeProviderAxisSchema = z.object({
  state: z.enum(["NOT_OBSERVED", "NOT_CONNECTED", "ADAPTER_NOT_REGISTERED", "INCOMPATIBLE", "TEST_ADAPTER", "REAL_PROVIDER"]),
  model_profile_ref: AiNativeRefSchema.nullable(),
  runtime_label: AiNativeRuntimeLabelSchema.nullable(),
  selection_source: AiNativeProviderSelectionSourceSchema.nullable(),
  consent_missing_classes: z.array(AiNativeEgressClassSchema).max(8)
    .refine((items) => new Set(items).size === items.length, "consent_missing_classes must not repeat"),
  egress_policy_digest: AiNativeDigestSchema,
}).strict();

/**
 * S11-F1 (hi-fi Context `level`; guide §2.3): the effort level of the
 * session's latest task, derived only from what AI Native stores. The task
 * kind decides it where the gateway's `task_kinds` enforcement (F14-02) bounds
 * what the task can do: CHAT and REVIEW read and discuss (E0), ANALYSIS runs a
 * bounded analysis (E1), AUTHORING previews and checks semantics (E2); an
 * EXPERIMENT task takes the level of the selected experiment's head plan
 * (a probe E3, a batch E4). E5 (a research protocol) is never derived: AI
 * Native stores no protocol run. Without a task, or an EXPERIMENT task
 * without a stored plan, the level is a typed absence, never a guess.
 */
export const AiNativeEffortLevelSchema = z.object({
  level: z.enum(["E0", "E1", "E2", "E3", "E4"]).nullable(),
  label: z.enum(["read-back", "exploratory analysis", "semantics check", "QuantBT probe", "mini batch"]).nullable(),
  source: z.enum(["TASK_KIND", "PLAN_KIND"]).nullable(),
  task_id: AiNativeTaskIdSchema.nullable(),
  task_kind: AiNativeTaskKindSchema.nullable(),
  plan_revision_id: AiNativePlanRevisionIdSchema.nullable(),
  absence: z.enum(["NO_TASK", "PLAN_NOT_STORED"]).nullable(),
}).strict().superRefine((value, context) => {
  if ((value.level === null) !== (value.absence !== null) || (value.level === null) !== (value.label === null) || (value.level === null) !== (value.source === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["absence"], message: "a level names its label and source, an absence names neither" });
  }
  if ((value.source === "PLAN_KIND") !== (value.plan_revision_id !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["plan_revision_id"], message: "a plan level names its plan revision, no other level does" });
  }
});

/** Nine axes, never one enum. ANX-01 pinned every axis except task; S4 and S5 widened them additively. */
export const AiNativeSnapshotAxesSchema = z.object({
  task: AiNativeTaskStateSchema,
  /* S5-B1 (DX-154): approval effective of the selected plan (was the ANX-01 placeholder literal NONE). */
  approval: AiNativeApprovalAxisSchema,
  /* S5-B1: the selected plan revision, its node and the run linked to the node's command (were ANX-01 placeholders null). */
  plan: AiNativePlanAxisSchema.nullable(),
  node: AiNativeNodeAxisSchema.nullable(),
  run: AiNativeRunAxisSchema.nullable(),
  /* S5-B1 (Q-14): UNBOUND without a run, NOT_OBSERVED with one (was the ANX-01 placeholder literal UNBOUND). */
  evidence: AiNativeEvidenceAxisSchema,
  /* S7-B1 (DX-213): the review state of the selected scope (was the ANX-01 placeholder literal NOT_REQUESTED, still valid). */
  review: AiNativeReviewStateSchema,
  /* S4-B1 (DX-127): the latest proposal of the session's draft (was the ANX-01 placeholder null). */
  proposal: AiNativeProposalAxisSchema.nullable(),
  /* S4-B1 (DX-124): NOT_CHECKED until a validation of the head exists (was the ANX-01 placeholder literal). */
  draft_validation: AiNativeDraftValidationAxisSchema,
  /** S3-B1 (DX-96): the analysis governor and this session's allowance; absent when the analysis flag is off. */
  compute: AiNativeComputeAxisSchema.optional(),
  /** S4-B1 (DX-127): the session's draft and head; absent when the drafts flag is off or the session has no draft. */
  draft: AiNativeDraftAxisSchema.optional(),
  /** S4-B1 (DX-122): the target preview of that draft; absent when the preview flag is off or no draft. */
  preview: AiNativePreviewAxisSchema.optional(),
  /** S5-B1 (DX-154): counts, probe allowance and runtime of the selected experiment; absent when the experiments flag is off or no experiment. */
  experiment: AiNativeExperimentAxisSchema.optional(),
  /** S8-B1 (DX-241): the provider axis; absent when FEATURE_AI_NATIVE_PROVIDER is off. */
  provider: AiNativeProviderAxisSchema.optional(),
  /** S11-C4 (BR-34, F5-30): where the derived `evidence` value came from; absent while nothing was read or the readout is off. */
  evidence_detail: AiNativeEvidenceDetailSchema.optional(),
  /** S11-F1: the effort level of the latest task from stored facts only; absent while FEATURE_AI_NATIVE_CONTEXT_V1 is off. */
  effort_level: AiNativeEffortLevelSchema.optional(),
}).strict();

export const AiNativePendingAttentionSchema = z.object({
  /* S6-B1 (DX-186): EXPERIMENT = the selected experiment has a node needing attention (ref = experiment id). */
  /* S8-B1 (DX-241): EGRESS_CONSENT = the next attempt needs the user's egress consent for the bound profile (ref = model profile). */
  kind: z.enum(["INTERACTION", "PROVIDER_FAILED", "STOPPED", "EXPERIMENT", "EGRESS_CONSENT"]),
  ref: AiNativeRefSchema,
}).strict();

// ------------------------------------------------------------------ evidence

/** Where the evidence of a session comes from (NA-05 slice): one QuantBT run read, or a labelled fixture. */
export const AiNativeEvidenceSourceKindSchema = z.enum(["REAL", "FIXTURE"]);
/** The only run id grammar `research.read_evidence` accepts (`rrun_` + 32 lowercase hex). */
export const AiNativeEvidenceRunIdSchema = z.string().regex(/^rrun_[a-f0-9]{32}$/);
export const AiNativeEvidenceAvailabilitySchema = z.object({
  state: z.enum(["AVAILABLE", "NOT_PUBLISHED", "PENDING_SOURCE_CALLBACK", "LEGACY_METADATA_ONLY", "NOT_APPLICABLE"]),
  reason_code: AiNativeReasonCodeSchema.nullable(),
}).strict();
const EvidenceLabelSchema = z.string().min(1).max(191);

/**
 * The evidence card a successful `research.read_evidence` call persists on its
 * `tool.call.completed` event. Values are the Hub's, verbatim: nulls stay
 * null, nothing is rounded, and methodology claims are not read in this slice.
 */
export const AiNativeEvidenceCardSchema = z.object({
  kind: z.literal("EVIDENCE"),
  source_kind: AiNativeEvidenceSourceKindSchema,
  run_id: AiNativeEvidenceRunIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  revision: z.string().regex(/^p13r1_[0-9a-f]{64}$/).nullable(),
  etag: z.string().regex(/^W\/"p13h1_[0-9a-f]{64}"$/).nullable(),
  readiness: z.enum(["COMPLETE", "PARTIAL", "NOT_READY"]),
  availability: AiNativeEvidenceAvailabilitySchema,
  as_of_utc_ms: UtcMsSchema,
  read_at_utc_ms: UtcMsSchema,
  data: z.object({
    dataset_id: EvidenceLabelSchema.nullable(),
    symbol: EvidenceLabelSchema.nullable(),
    timeframe: EvidenceLabelSchema.nullable(),
    oos_observation_count: z.number().int().positive().max(2_000_000).nullable(),
  }).strict(),
  claims: z.literal("NOT_READ"),
  open_path: z.string().regex(/^\/research\/quantbt\/runs\/rrun_[a-f0-9]{32}\/evidence$/),
}).strict();

// ------------------------------------------------------------- read receipt

/**
 * S2 (ANX-02, DX-69/DX-70): the V11 §12 retrieval groups a research reader
 * belongs to. One reader per group; `lexical_discovery` is the bounded
 * per-workspace identifier index (DX-71).
 */
export const AI_NATIVE_READ_GROUPS = [
  "alpha_source_version",
  "runtime_capabilities",
  "data_requested_spec",
  "run_library_progress",
  "evidence_claims",
  "split_folds",
  "search_trials",
  "freeze_selection",
  "execution_replay_native",
  "series_episodes",
  "compare_lineage",
  "reports_artifacts_metadata",
  "lexical_discovery",
  /* S3-B1: bars of a market context binding (VENUE / DATASET / FIXTURE) and the receipts of analysis jobs. */
  "market_context",
  "analysis_results",
  /* S4-B1 (DX-126): a revision of a workspace draft (`draft.read`) and the authoring receipts of a revision (S4-B2 `authoring.read_validation`). */
  "workspace_draft",
  /* S5-B1 (DX-153): plan / approval / command / run-link facts of a pinned experiment (`experiments.read`). */
  "workspace_experiment",
  /* S7-B1 (DX-206, DX-216): a profile read (`profiles.read`), a readout read (`readouts.read`) and a compaction checkpoint (S7-B2). */
  "workspace_profile",
  "workspace_readout",
  "context_checkpoint",
] as const;
export const AiNativeReadGroupSchema = z.enum(AI_NATIVE_READ_GROUPS);
/** A historical read and a current-source read are different operations and never merge (HF-V11-05). */
export const AiNativeReadLaneSchema = z.enum(["HISTORICAL", "CURRENT_SOURCE"]);
/*
 * A3 W2D (A3 §7.1, §7.2, §7.6): what a full verification declared, verbatim from its requested spec (`protocol`,
 * `optimization_mode`, `optimization_schedule`) and the run's own immutable `execution_profile_id` (null when the
 * run-requested-spec read names none). Nothing here says the walk-forward is independent OOS; the run's claim does.
 */
export const AiNativeFullVerificationProtocolSchema = z.object({
  protocol: z.enum(["three_window_decay", "advanced"]),
  optimization_mode: z.string().min(1).max(80),
  optimization_schedule: z.string().min(1).max(80),
  execution_profile_id: z.string().min(1).max(160).nullable(),
}).strict();
/**
 * A3 W2D: the newest full verification of the selected experiment on the snapshot's experiment axis. `relation`
 * CLONE_OF is the Research lineage edge the server read when it was recorded (the run's attempt is a child of the
 * probe run's attempt); `plan_revision_id` / `node_id` are the revision and node whose command linked the probe run;
 * `lane` is the evidence lane it is read in. `evidence` is derived from persisted read receipts of (run_id, lane)
 * only, like the session's own evidence axis: NOT_OBSERVED until a read is persisted (a running run reads PENDING),
 * never a guess; `evidence_revision` is the receipt's revision, null until one exists.
 */
export const AiNativeExperimentFullVerificationAxisSchema = z.object({
  verification_id: AiNativeFullVerificationIdSchema,
  run_id: AiNativeQuantbtRunIdSchema,
  parent_run_id: AiNativeQuantbtRunIdSchema,
  relation: z.literal("CLONE_OF"),
  plan_revision_id: AiNativePlanRevisionIdSchema,
  node_id: AiNativePlanNodeIdSchema,
  lane: AiNativeReadLaneSchema,
  protocol: AiNativeFullVerificationProtocolSchema,
  recorded_at_utc_ms: UtcMsSchema,
  evidence: AiNativeEvidenceAxisSchema,
  evidence_revision: z.string().min(1).max(160).nullable(),
}).strict();
/** RF-05 CG-P13-09 refusal states of the retained current-source lane, carried verbatim. */
export const AiNativeReadLaneStateSchema = z.enum(["PENDING_SOURCE", "PENDING_RETENTION", "NOT_RETAINED_LEGACY", "NOT_RETAINED_TERMINAL"]);

/** A3-H (C1): the record kinds a profile read lists (one page each, `PROFILE_PAGE_LIMIT`). */
export const AiNativeReceiptRecordKindSchema = z.enum(["OBSERVATION", "ASSESSMENT", "DECISION"]);
/** A3-H (C1): three kinds × one page of 50 (the profile page bound): a receipt never lists more. */
export const AI_NATIVE_RECEIPT_RECORD_REFS_MAX = 150;

/**
 * A3-H (C1, A3 §8.5): the profile records a `profiles.read` or `research.diagnose` read put in front of the model, ids only.
 * `delivery`: BODY (the record reached the model), TOMBSTONE (retracted: its id and the retraction only), ID_ONLY (research.diagnose
 * cites the id and a stance, never a body), NOT_DELIVERED (on the page, but the tool budget cut its section). `beyond_page` names the
 * kinds with more records than one page: those were not read and their ids are not here. A ref grants nothing: following it re-reads
 * the profile with the reader's current access.
 */
export const AiNativeReceiptRecordRefsSchema = z.object({
  items: z.array(z.object({
    record_id: AiNativeRefSchema,
    kind: AiNativeReceiptRecordKindSchema,
    delivery: z.enum(["BODY", "TOMBSTONE", "ID_ONLY", "NOT_DELIVERED"]),
  }).strict()).max(AI_NATIVE_RECEIPT_RECORD_REFS_MAX),
  page_limit: z.number().int().positive().max(1_000),
  beyond_page: z.array(AiNativeReceiptRecordKindSchema).max(3),
  complete: z.boolean(),
}).strict().superRefine((value, context) => {
  const cut = value.beyond_page.length > 0 || value.items.some((item) => item.delivery === "NOT_DELIVERED");
  if (value.complete === cut) context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "complete is true exactly when nothing is beyond the page or undelivered" });
});

/**
 * The only envelope of a research read (DX-70). `complete` is false whenever
 * a page, a budget cut or a section drop happened (V11 §12.7): a reader never
 * cuts and says complete. `absence` carries the upstream typed absence
 * verbatim (`PENDING_*`, `NOT_PUBLISHED`, `NOT_APPLICABLE`, a lane conflict
 * with its `lane_state`, or `NOT_AVAILABLE_IN_PROCESS`), never a zero.
 */
export const AiNativeReadReceiptSchema = z.object({
  kind: z.literal("READ_RECEIPT"),
  /** The upstream openapi operationId that was read (for example `researchEvidenceHubGetV1`); S3-B1: or an `aiNative…` market read. */
  operation_id: z.string().regex(/^(research|aiNative)[A-Za-z0-9]{2,120}$/),
  group: AiNativeReadGroupSchema,
  source_kind: AiNativeEvidenceSourceKindSchema,
  ref: z.object({
    run_id: AiNativeRefSchema.optional(),
    alpha_id: AiNativeRefSchema.optional(),
    lane: AiNativeReadLaneSchema.optional(),
    revision: z.string().min(1).max(200).optional(),
    etag: z.string().min(1).max(200).optional(),
    /* S3-B1: the market context binding a bars read or an analysis used. */
    binding_ref: AiNativeRefSchema.optional(),
    analysis_id: AiNativeRefSchema.optional(),
    /* S4-B1: the workspace draft a `workspace_draft` read used (the revision id rides in `revision`). */
    draft_id: AiNativeRefSchema.optional(),
    /* S5-B1: the experiment a `workspace_experiment` read used (the plan revision id rides in `revision`, a linked run in `run_id`). */
    experiment_id: AiNativeRefSchema.optional(),
  }).strict(),
  read_at_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: z.string().min(1).max(2_048).nullable(),
  truncated: z.boolean(),
  row_count: z.number().int().nonnegative().max(1_000_000).optional(),
  absence: z.object({
    code: AiNativeReasonCodeSchema,
    detail: z.string().min(1).max(500),
    lane_state: AiNativeReadLaneStateSchema.optional(),
  }).strict().optional(),
  /* S7-B1 (DX-206, BR-31): the read carried a sourced PRESENT value of the profile or a readout (indirect evidence); its exposure always requires review. */
  indirect_evidence: z.boolean().optional(),
  /* A3-H (C1): the records of an `aiNativeProfileGetV1` read (profiles.read, research.diagnose); absent on every other read. */
  record_refs: AiNativeReceiptRecordRefsSchema.optional(),
}).strict().superRefine((value, context) => {
  if (value.complete && (value.truncated || value.continuation !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a truncated or continued read is never complete" });
  }
});

// ---------------------------------------------- S3-B1 shared analysis vocabulary

/**
 * S3-B1 (ANX-03, DX-91…DX-97): ids and enums shared by the analysis API
 * (block at the end of this file), the worker job / result contract
 * (`analysis/analysis.contract.ts`) and the `ANALYSIS_RECEIPT` card below.
 * `an_` is a two-letter prefix and `ana_` a four-letter one (frozen in
 * S3_COMMON), so these ids do not match the generic three-letter
 * `AiNativeIdPattern`.
 */
export const AiNativeMarketBindingIdSchema = z.string().regex(/^mkt_[a-z2-7]{20}$/);
export const AiNativeAnalysisIdSchema = z.string().regex(/^an_[a-z2-7]{20}$/);
export const AiNativeAnalysisAttemptIdSchema = z.string().regex(/^ana_[a-z2-7]{20}$/);
export const AiNativeArtifactIdSchema = z.string().regex(/^art_[a-z2-7]{20}$/);
export const AiNativeReservationIdSchema = z.string().regex(/^rsv_[a-z2-7]{20}$/);
/** A decimal as the source publishes it (prices, returns, feature values); never parsed for display. */
export const AiNativeDecimalStringSchema = z.string().min(1).max(64).regex(/^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$/);
export const AiNativeAnalysisKindSchema = z.enum(["CANDLE_FEATURES", "EPISODES", "EVENT_STUDY", "FORMULA"]);
/** Attempt status (DX-94); QUEUED until a worker or the in-process evaluator really starts it, never optimistic. */
export const AiNativeAnalysisStatusSchema = z.enum(["QUEUED", "RUNNING", "SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED"]);
export const AiNativeArtifactKindSchema = z.enum(["TABLE", "SERIES", "PLOT_SPEC", "TEXT", "CODE"]);
export const AiNativeArtifactStateSchema = z.enum(["STAGED", "READY", "NOT_PERSISTED"]);
export const AiNativeCoverageSchema = z.enum(["COMPLETE", "PARTIAL"]);
const AnalysisCountSchema = z.number().int().nonnegative().max(MAX_SAFE);

// ------------------------------------------------------------ A3 §9.3 Resume summary

/** A part of the summary the list did not read: its module is switched off or did not answer. Never a default in place of a fact. */
const AiNativeSessionSummaryNotReadSchema = z.object({
  state: z.literal("NOT_READ"),
  reason_code: z.enum(["NOT_ENABLED", "UNAVAILABLE"]),
}).strict();

/**
 * A3 §9.3: what a 00 Resume row needs of its session, read by the session
 * list in one bounded batch per module over the page's session ids (never a
 * read per row). A projection of the canonical rows the snapshot reads, at
 * the list's time; it carries no authority and is never stored. `pins` is
 * the first pin of each kind at the session's current context revision.
 */
export const AiNativeSessionSummarySchema = z.object({
  schema_version: z.literal("ai_native.session_summary.v1"),
  pins: z.object({ alpha: AiNativeRefSchema.nullable(), run: AiNativeRefSchema.nullable(), dataset: AiNativeRefSchema.nullable() }).strict(),
  /** The snapshot's draft rule: the last pinned DRAFT of this workspace, else the newest draft created in the session. */
  draft: z.discriminatedUnion("state", [
    z.object({
      state: z.literal("READ"),
      draft: z.object({
        draft_id: AiNativeDraftIdSchema,
        head_revision_id: AiNativeDraftRevisionIdSchema,
        head_seq: z.number().int().min(1).max(INT32),
        registration_state: z.enum(["NOT_REGISTERED", "DRAFT"]),
        validation: AiNativeDraftValidationAxisSchema,
      }).strict().nullable(),
    }).strict(),
    AiNativeSessionSummaryNotReadSchema,
  ]),
  /** The newest experiment's head plan revision. `derived` is null when the head has an approval: its command is not read here. */
  plan: z.discriminatedUnion("state", [
    z.object({
      state: z.literal("READ"),
      plan: z.object({
        experiment_id: AiNativeExperimentIdSchema,
        plan_revision_id: AiNativePlanRevisionIdSchema,
        seq: z.number().int().min(1).max(INT32),
        compilation_status: AiNativePlanCompilationStatusSchema,
        derived: AiNativePlanDerivedSchema.nullable(),
        approval: AiNativeApprovalAxisSchema,
      }).strict().nullable(),
    }).strict(),
    AiNativeSessionSummaryNotReadSchema,
  ]),
  /** Every analysis of the session (internal previews excluded, as in the analyses list); `newest_status` of the newest one, null when none. */
  analyses: z.discriminatedUnion("state", [
    z.object({ state: z.literal("READ"), count: AnalysisCountSchema, newest_status: AiNativeAnalysisStatusSchema.nullable() }).strict(),
    AiNativeSessionSummaryNotReadSchema,
  ]),
}).strict();

/** Usage of one attempt as the worker measured it (`resource.getrusage`); never an estimate. */
export const AiNativeAnalysisUsageSchema = z.object({
  elapsed_ms: AnalysisCountSchema,
  cpu_ms: AnalysisCountSchema,
  rss_peak_bytes: AnalysisCountSchema,
  io_read_bytes: AnalysisCountSchema.nullable(),
  io_write_bytes: AnalysisCountSchema.nullable(),
}).strict();

/** The governor's upper bound before a run (V11 §19.4: estimate ≠ actual). */
export const AiNativeAnalysisEstimateSchema = z.object({
  cpu_ms: AnalysisCountSchema,
  wall_ms: AnalysisCountSchema,
  memory_bytes: AnalysisCountSchema,
  output_bytes: AnalysisCountSchema,
  bars: AnalysisCountSchema.nullable(),
}).strict();

/**
 * S3-B1 (DX-94): the card `analysis.execute` and `market.find_episodes`
 * persist on `tool.call.completed`. It names the analysis, the attempt and
 * its honest status (QUEUED when nothing ran yet), the binding it read and a
 * summary of the artifact manifests; numbers stay as the worker reported them.
 */
export const AiNativeAnalysisReceiptSchema = z.object({
  kind: z.literal("ANALYSIS_RECEIPT"),
  analysis_id: AiNativeAnalysisIdSchema,
  attempt_id: AiNativeAnalysisAttemptIdSchema,
  analysis_kind: AiNativeAnalysisKindSchema,
  status: AiNativeAnalysisStatusSchema,
  terminal_reason: AiNativeReasonCodeSchema.nullable(),
  source_kind: AiNativeEvidenceSourceKindSchema,
  binding_ref: AiNativeMarketBindingIdSchema.nullable(),
  coverage: AiNativeCoverageSchema.nullable(),
  truncated: z.boolean(),
  queue_position: z.number().int().min(1).max(10_000).nullable(),
  artifacts: z.array(z.object({
    artifact_id: AiNativeArtifactIdSchema,
    kind: AiNativeArtifactKindSchema,
    state: AiNativeArtifactStateSchema,
    rows_count: AnalysisCountSchema.nullable(),
  }).strict()).max(16),
  estimate: AiNativeAnalysisEstimateSchema,
  usage: AiNativeAnalysisUsageSchema.nullable(),
  read_at_utc_ms: UtcMsSchema,
}).strict().superRefine((value, context) => {
  if (value.status === "QUEUED" && value.queue_position === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["queue_position"], message: "a QUEUED attempt names its queue position" });
  }
  if (value.status !== "QUEUED" && value.queue_position !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["queue_position"], message: "only a QUEUED attempt has a queue position" });
  }
  if (value.truncated && value.coverage === "COMPLETE") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["coverage"], message: "a truncated result is never COMPLETE" });
  }
});

// ------------------------------------------------- S4-B1 shared authoring vocabulary

/** S4-B1 (DX-123): the four preview modes; TARGET draws the entrypoint, the three others are E2 tests (`vt_`). */
export const AiNativePreviewModeSchema = z.enum(["TARGET", "OVERLAP", "PREFIX_INVARIANCE", "REFACTOR_PARITY"]);
/** S4-B1 (DX-119): a preview's status is its attempt status (S3 vocabulary) or SUPERSEDED (a newer request of the scope won, DX-122). */
export const AiNativePreviewStatusSchema = z.enum(["QUEUED", "RUNNING", "SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT", "CANCELLED", "SUPERSEDED"]);
/** HF-V1-21: every preview read and card carries this label and no metric. */
export const AI_NATIVE_PREVIEW_LABEL = "Preview \u2014 not a QuantBT result" as const;
const ProposalSummaryLineSchema = z.string().min(1).max(200);

/**
 * S4-B1 (DX-126): the card `draft.propose_change` persists on
 * `tool.call.completed`. It names the proposal and the exact base it was
 * computed on; it never carries source bytes, a metric or a link (HF-V1-21).
 * `state` is the state when the card was written (PROPOSED for a new one, or
 * the stored state of a deduplicated identical proposal).
 */
export const AiNativeProposalCardSchema = z.object({
  kind: z.literal("PROPOSAL"),
  proposal_id: AiNativeProposalIdSchema,
  draft_id: AiNativeDraftIdSchema,
  base_revision_id: AiNativeDraftRevisionIdSchema,
  payload_digest: AiNativeDigestSchema,
  title: ProposalSummaryLineSchema,
  adds: z.array(ProposalSummaryLineSchema).max(16),
  keeps: z.array(ProposalSummaryLineSchema).max(16),
  state: AiNativeProposalStateSchema,
}).strict();

/**
 * S4-B1 (DX-127; S4-B2 owns preview semantics and may re-export it): the card
 * `preview.request` persists. A preview is never a QuantBT result and carries
 * no metric field (HF-V1-21).
 */
export const AiNativePreviewReceiptCardSchema = z.object({
  kind: z.literal("PREVIEW_RECEIPT"),
  preview_id: AiNativeAnyPreviewIdSchema,
  draft_id: AiNativeDraftIdSchema,
  mode: AiNativePreviewModeSchema,
  status: AiNativePreviewStatusSchema,
  current: z.boolean(),
  source_digest: AiNativeDigestSchema,
  label: z.literal(AI_NATIVE_PREVIEW_LABEL),
}).strict().superRefine((value, context) => {
  if ((value.mode === "TARGET") !== value.preview_id.startsWith("pv_")) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["preview_id"], message: "a TARGET preview is pv_, an E2 test preview is vt_" });
  }
});

/**
 * S5-B1 (DX-153, HF-V1-21): the card `experiments.prepare` persists. It names
 * the experiment and the plan revision the agent wrote (always DRAFT from the
 * agent: compile is the user's `Check plan`), what the plan keeps, changes and
 * would run; it never carries a metric, an href or an upstream run id.
 */
const PlanCardLineSchema = z.string().min(1).max(200);
export const AiNativeExperimentPlanCardSchema = z.object({
  kind: z.literal("EXPERIMENT_PLAN"),
  experiment_id: AiNativeExperimentIdSchema,
  plan_revision_id: AiNativePlanRevisionIdSchema,
  compilation_status: AiNativePlanCompilationStatusSchema,
  question: z.string().min(1).max(2_000),
  keeps: z.array(PlanCardLineSchema).max(16),
  changes: z.array(PlanCardLineSchema).max(16),
  will_run: PlanCardLineSchema,
  counts: z.object({
    planned_nodes: z.number().int().nonnegative().max(64),
    new_runs: z.number().int().nonnegative().max(64),
    reused_runs: z.number().int().nonnegative().max(64),
  }).strict(),
  runtime: AiNativeExperimentRuntimeSchema,
  /* S6-B1 (DX-185): a batch plan card and the steer / remaining derivation it shows (no metric, no href). */
  kind_detail: z.enum(["PROBE", "BATCH"]).optional(),
  steer: z.object({
    mode: z.enum(["STEER_ONLY", "STEER_FIRST", "STEER_CHEAPEST_ONLY", "STEER_CHEAPEST_FIRST", "REMAINING"]),
    from_plan_revision_id: AiNativePlanRevisionIdSchema,
    node_keys: z.array(z.string().regex(/^(probe|[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,31})$/)).max(9).nullable(),
  }).strict().nullable().optional(),
}).strict();

/**
 * S7-B1 (DX-204, DX-206): the card `observations.propose`, `decisions.propose`
 * and `reviews.submit` persist. It names the AGENT PROPOSED records written and
 * the deterministic checks that admitted them; it never carries a metric value,
 * an href or prose (prose stays `not machine-checked` on the review output).
 * Record ids use their own grammar here because the profile id schemas are
 * declared further down this file.
 */
export const AiNativeMemoryProposalCardSchema = z.object({
  kind: z.literal("MEMORY_PROPOSAL"),
  records: z.array(z.object({
    record_id: z.string().length(24).regex(/^(obs|asm|dcn)_[a-z2-7]{20}$/),
    kind: z.enum(["OBSERVATION", "ASSESSMENT", "DECISION"]),
    review_status: z.enum(["RECORDED", "PROPOSED"]),
    state: z.enum(["PROPOSED", "ACCEPTED", "SUPERSEDED", "REJECTED"]).nullable(),
  }).strict()).max(10),
  review_id: AiNativeReviewIdSchema.nullable(),
  checks: z.array(z.object({
    check: AiNativeFindingCheckSchema,
    outcome: z.enum(["PASS", "REFUSED"]),
    code: AiNativeReasonCodeSchema.nullable(),
  }).strict()).max(32),
}).strict();

/** What a `tool.call.completed` event may carry as `card` (additive union on `kind`; S3-B1 adds `ANALYSIS_RECEIPT`, S4-B1 `PROPOSAL` and `PREVIEW_RECEIPT`, S5-B1 `EXPERIMENT_PLAN`). */
/* S7-B1 (DX-206): `MEMORY_PROPOSAL` appended last. */
export const AiNativeToolCardSchema = z.union([AiNativeEvidenceCardSchema, AiNativeReadReceiptSchema, AiNativeAnalysisReceiptSchema,
  AiNativeProposalCardSchema, AiNativePreviewReceiptCardSchema, AiNativeExperimentPlanCardSchema, AiNativeMemoryProposalCardSchema]);

export const AiNativeUsageSummaryLineSchema = z.object({
  availability: AiNativeUsageAvailabilitySchema,
  input_total_tokens: TokenCountSchema.nullable(),
  output_tokens: TokenCountSchema.nullable(),
}).strict();

export const AiNativeSessionSnapshotSchema = z.object({
  schema_version: z.literal("ai_native.session_snapshot.v1"),
  session_id: AiNativeSessionIdSchema,
  view_context_id: AiNativeViewContextIdSchema.nullable(),
  snapshot_revision: SnapshotRevisionSchema,
  event_cursor: SequenceSchema,
  server_time_utc_ms: UtcMsSchema,
  observed_at_utc_ms: UtcMsSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  context: AiNativeSessionContextSchema,
  selected: AiNativeSelectedSchema,
  axes: AiNativeSnapshotAxesSchema,
  counts: AiNativeSessionCountsSchema,
  available_actions: z.array(AiNativeActionAffordanceSchema).max(64),
  pending_attention: z.array(AiNativePendingAttentionSchema).max(32),
  artifact_refs: z.array(AiNativeRefSchema).max(64),
  usage_summary: AiNativeUsageSummaryLineSchema,
  /** NA-05: the evidence reader this deployment binds; absent when no reader is bound. */
  evidence_source: AiNativeEvidenceSourceKindSchema.optional(),
}).strict();

// ------------------------------------------------------------- context patch

export const AiNativeContextPatchRequestSchema = z.object({
  expected_revision: RevisionSchema,
  pin: z.array(AiNativeContextRefSchema).min(1).max(32).optional(),
  unpin: z.array(AiNativeContextRefSchema).min(1).max(32).optional(),
  mode: AiNativeSessionModeSchema.optional(),
  /* S11-C4 (BR-34, F5-30): the evidence lane screen 05 reads; stored as the one `UI_SELECTION lane:<LANE>` pin (none = historical). Readout on only. */
  lane: AiNativeReadLaneSchema.optional(),
}).strict().superRefine((value, context) => {
  if (value.pin === undefined && value.unpin === undefined && value.mode === undefined && value.lane === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "one of pin, unpin, mode or lane is required" });
  }
  // S11-C4 (BR-34): a lane is set by `lane` or by lane pins, never both in one patch.
  if (value.lane !== undefined && [...(value.pin ?? []), ...(value.unpin ?? [])].some((item) => item.ref_kind === "UI_SELECTION" && item.ref.startsWith("lane:"))) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["lane"], message: "lane and a lane pin cannot be sent in one patch" });
  }
  const key = (item: { ref_kind: string; ref: string }) => `${item.ref_kind}\u0000${item.ref}`;
  const pinned = new Set((value.pin ?? []).map(key));
  if ((value.unpin ?? []).some((item) => pinned.has(key(item)))) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["unpin"], message: "a ref cannot be pinned and unpinned in one patch" });
  }
});

export const AiNativeContextPatchResultSchema = z.object({
  schema_version: z.literal("ai_native.context_patch.v1"),
  session_id: AiNativeSessionIdSchema,
  context_revision: RevisionSchema,
  manifest: AiNativeContextManifestSchema,
  pinned_refs: PinnedRefsSchema,
}).strict();

// ------------------------------------------------------- task / turn / message

export const AiNativeTaskBindingSchema = z.object({
  context_revision: RevisionSchema,
  context_manifest_id: AiNativeContextManifestIdSchema,
  mode: AiNativeSessionModeSchema,
  pinned_refs: PinnedRefsSchema,
}).strict();

export const AiNativeTaskSchema = z.object({
  task_id: AiNativeTaskIdSchema,
  session_id: AiNativeSessionIdSchema,
  kind: AiNativeTaskKindSchema,
  state: AiNativeTaskStateSchema,
  state_reason: AiNativeReasonCodeSchema.nullable(),
  binding: AiNativeTaskBindingSchema,
  created_at_utc_ms: UtcMsSchema,
  updated_at_utc_ms: UtcMsSchema,
  stopped_at_utc_ms: UtcMsSchema.nullable(),
}).strict();

export const AiNativeTurnSchema = z.object({
  turn_id: AiNativeTurnIdSchema,
  task_id: AiNativeTaskIdSchema,
  session_id: AiNativeSessionIdSchema,
  role: AiNativeTurnRoleSchema,
  client_message_id: AiNativeClientMessageIdSchema.nullable(),
  text: z.string().min(1).max(65_536).nullable(),
  context_manifest_id: AiNativeContextManifestIdSchema,
  status: AiNativeTurnStatusSchema,
  created_at_utc_ms: UtcMsSchema,
  completed_at_utc_ms: UtcMsSchema.nullable(),
}).strict();

export const AiNativeTurnAttemptSchema = z.object({
  attempt_id: AiNativeAttemptIdSchema,
  turn_id: AiNativeTurnIdSchema,
  ordinal: z.number().int().min(1).max(1_000),
  bridge_version: AiNativeRefSchema.nullable(),
  status: AiNativeAttemptStatusSchema,
  terminal_reason: AiNativeReasonCodeSchema.nullable(),
  prefix_fingerprint: AiNativeDigestSchema.nullable(),
  started_at_utc_ms: UtcMsSchema.nullable(),
  ended_at_utc_ms: UtcMsSchema.nullable(),
}).strict();

// S10-C1 (BR-94): the user action a send came from; the server maps it to a task kind (`gateway/policy.ts` classifySendAction), never the model.
export const AI_NATIVE_SEND_ACTIONS = ["conversation.send", "analysis.request", "authoring.request", "experiment.request"] as const;
export const AiNativeSendActionSchema = z.enum(AI_NATIVE_SEND_ACTIONS);
export type AiNativeSendAction = z.infer<typeof AiNativeSendActionSchema>;

export const AiNativeMessageSendRequestSchema = z.object({
  client_message_id: AiNativeClientMessageIdSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
  text: z.string().min(1).max(16_000),
  mode: AiNativeSessionModeSchema,
  attachments: z.array(AiNativeContextRefSchema).max(8).optional(),
  context_revision: RevisionSchema,
  /* S10-C1 (BR-94): optional; absent = `conversation.send` (CHAT). */
  action_id: AiNativeSendActionSchema.optional(),
}).strict();

/**
 * One message is two turns (DX-35): `turn` is the USER turn as sent; `attempt`
 * hangs on the AGENT turn, so `attempt.turn_id` is the agent turn id and never
 * equals `turn.turn_id`. After a retry, `attempt` is the new attempt.
 */
export const AiNativeTurnReceiptSchema = z.object({
  schema_version: z.literal("ai_native.turn_receipt.v1"),
  turn: AiNativeTurnSchema,
  task: AiNativeTaskSchema,
  attempt: AiNativeTurnAttemptSchema,
  replayed: z.boolean(),
}).strict();

/** Retry the last attempt of a turn (DX-30): only a key; everything else is already stored. */
export const AiNativeTurnRetryRequestSchema = z.object({
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeTaskControlRequestSchema = z.object({
  control: AiNativeTaskControlSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
  note: z.string().min(1).max(2_000).optional(),
}).strict();

export const AiNativeTaskControlResultSchema = z.object({
  schema_version: z.literal("ai_native.task_control.v1"),
  task: AiNativeTaskSchema,
  applied: z.boolean(),
  reason_code: AiNativeReasonCodeSchema.nullable(),
  replayed: z.boolean(),
}).strict();

// --------------------------------------------------------------- interaction

export const AiNativeInteractionOptionSchema = z.object({
  id: AiNativeRefSchema,
  label: z.string().min(1).max(120),
  description: z.string().max(300).optional(),
}).strict();

export const AiNativeInteractionQuestionSchema = z.object({
  id: AiNativeRefSchema,
  type: z.enum(["single_choice", "multi_choice", "free_text"]),
  prompt: z.string().max(500).optional(),
  options: z.array(AiNativeInteractionOptionSchema).max(8),
  allow_free_text: z.boolean(),
  required: z.boolean(),
}).strict();

export const AiNativeInteractionAnswerSchema = z.object({
  question_id: AiNativeRefSchema,
  option_ids: z.array(AiNativeRefSchema).max(8).refine((ids) => new Set(ids).size === ids.length, "option_ids must not repeat"),
  free_text: z.string().min(1).max(4_000).nullable(),
}).strict();

/**
 * S3-B1 (DX-97): what an analysis approval shows. The estimate is the
 * governor's upper bound for the one analysis the approval would create;
 * `allowance` is the session budget it exceeds. The stored request itself
 * stays server-side.
 */
export const AiNativeInteractionApprovalSchema = z.object({
  subject: z.literal("ANALYSIS_ALLOWANCE"),
  analysis_kind: AiNativeAnalysisKindSchema,
  request_summary: z.string().min(1).max(300),
  estimate: AiNativeAnalysisEstimateSchema,
  allowance: z.object({
    analyses_used: z.number().int().nonnegative().max(10_000),
    analyses_limit: z.number().int().nonnegative().max(10_000),
    cpu_ms_used: z.number().int().nonnegative().max(MAX_SAFE),
    cpu_ms_limit: z.number().int().nonnegative().max(MAX_SAFE),
  }).strict(),
}).strict();

/**
 * S11-K2 (A: 5.5): why and when an AWAITING_USER card expired (it stayed
 * unanswered for AI_NATIVE_INTERACTION_TTL_MS). The task stops
 * (`INTERACTION_EXPIRED`), no answer is recorded and nothing is granted.
 */
export const AiNativeInteractionExpirySchema = z.object({
  reason_code: z.literal("INTERACTION_TTL_ELAPSED"),
  expired_at_utc_ms: UtcMsSchema,
}).strict();

/** Handoff §10.2 `ai_native.user_interaction.v1` as the Portal persists it. */
export const AiNativeInteractionSchema = z.object({
  schema_version: z.literal("ai_native.user_interaction.v1"),
  interaction_id: AiNativeInteractionIdSchema,
  task_id: AiNativeTaskIdSchema,
  turn_id: AiNativeTurnIdSchema,
  revision: PositiveRevisionSchema,
  context_revision: RevisionSchema,
  /* S3-B1 (DX-97): `approval` is opened by the server only, never by the bridge, when an analysis exceeds the session allowance. */
  kind: z.enum(["clarification", "suggestion", "approval"]),
  status: z.enum(["AWAITING_USER", "ANSWERED", "SKIPPED", "SUPERSEDED", /* S11-K2 (A: 5.5): no answer within AI_NATIVE_INTERACTION_TTL_MS */ "EXPIRED",
    /* S12-P2A (QF-SH-13): the person cancelled the card; no answer recorded, no default action, nothing granted */ "CANCELLED"]),
  title: z.string().min(1).max(200),
  questions: z.array(AiNativeInteractionQuestionSchema).min(1).max(5),
  /* S3-B1: an `approval` answered `approve` grants exactly the one analysis it describes (GRANT_ONE_ANALYSIS); nothing else ever grants compute. */
  effect: z.enum(["CONTEXT_ONLY", "GRANT_ONE_ANALYSIS"]),
  answers: z.array(AiNativeInteractionAnswerSchema).min(1).max(5).nullable(),
  answered_at_utc_ms: UtcMsSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
  /** S3-B1: present exactly on an `approval`: the estimate of the one analysis it would grant and the allowance it exceeds. */
  approval: AiNativeInteractionApprovalSchema.optional(),
  /** S11-K2 (A: 5.5): present exactly on an EXPIRED card: why and when it expired (no answer recorded, nothing granted). */
  expiry: AiNativeInteractionExpirySchema.optional(),
  /** S12-P2A (QF-SH-13): present exactly on a CANCELLED card: when the person cancelled it (no answer recorded, nothing granted). */
  cancellation: z.object({ cancelled_at_utc_ms: UtcMsSchema }).strict().optional(),
}).strict().superRefine((value, context) => {
  const approval = value.kind === "approval";
  if (approval !== (value.effect === "GRANT_ONE_ANALYSIS") || approval !== (value.approval !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["effect"], message: "only an approval grants one analysis and carries its estimate" });
  }
  // S11-K2 (A: 5.5)
  if ((value.status === "EXPIRED") !== (value.expiry !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["expiry"], message: "expiry is present exactly on an EXPIRED card" });
  }
  // S12-P2A (QF-SH-13)
  if ((value.status === "CANCELLED") !== (value.cancellation !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["cancellation"], message: "cancellation is present exactly on a CANCELLED card" });
  }
});

export const AiNativeInteractionReplyRequestSchema = z.object({
  revision: PositiveRevisionSchema,
  answers: z.array(AiNativeInteractionAnswerSchema).min(1).max(5).optional(),
  skipped: z.boolean().default(false),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict().superRefine((value, context) => {
  if (value.skipped && value.answers !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["answers"], message: "a skipped reply carries no answers" });
  }
  if (!value.skipped && value.answers === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["answers"], message: "answers are required unless skipped" });
  }
  const ids = (value.answers ?? []).map((answer) => answer.question_id);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["answers"], message: "one answer per question id" });
  }
  for (const [index, answer] of (value.answers ?? []).entries()) {
    if (answer.option_ids.length === 0 && answer.free_text === null) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["answers", index], message: "an answer needs an option or free text" });
    }
  }
});

export const AiNativeInteractionReplyResultSchema = z.object({
  schema_version: z.literal("ai_native.interaction_reply.v1"),
  interaction: AiNativeInteractionSchema,
  turn: AiNativeTurnSchema.nullable(),
  replayed: z.boolean(),
}).strict();

// --------------------------------------------------------------------- usage

export const AiNativeUsageCountersSchema = z.object({
  ordinary_input_tokens: TokenCountSchema.nullable(),
  cache_read_input_tokens: TokenCountSchema.nullable(),
  cache_write_input_tokens: TokenCountSchema.nullable(),
  input_total_tokens: TokenCountSchema.nullable(),
  output_tokens: TokenCountSchema.nullable(),
}).strict();

/**
 * S7-B1 (DX-219, schema owner B1, semantics S7-B2): the context facts of one
 * attempt as compiled (pack, skills, tool subset, prefix diagnostics, cache
 * policy hint, compaction block). Estimates are chars / 4 and say so; the
 * fingerprint is a diagnostic, never a cache-hit claim. Declared here because
 * `AiNativeAttemptUsageSchema` carries it; `context/context.contract.ts`
 * re-exports it.
 */
export const AiNativeAttemptContextSchema = z.object({
  instruction_pack_ref: AiNativeRefSchema,
  skill_refs: z.array(AiNativeRefSchema).max(8),
  runtime_pack_ref: AiNativeRefSchema.nullable(),
  tool_subset_ref: AiNativeRefSchema,
  prefix_fingerprint: AiNativeDigestSchema.nullable(),
  prefix_change: z.enum(["FIRST_ATTEMPT", "NONE", "POLICY_PACK", "TOOL_SUBSET", "SKILLS", "REFERENCE_DATA", "COMPACTION"]),
  cache_policy_ref: AiNativeRefSchema,
  reuse_intent: z.enum(["NORMAL_WORKFLOW_ONLY", "NO_REUSE"]),
  compaction_checkpoint_id: AiNativeCheckpointIdSchema.nullable(),
  token_estimate_total: TokenCountSchema,
  estimate: z.literal(true),
}).strict();

// ------------------------------------------------- S8-B1 usage v2 vocabulary (DX-248, schema owner B1, semantics S8-D1)

/** A non-negative decimal string at the pricing snapshot's scale (BigInt fixed point, H:1186); never a float. */
export const AiNativeDecimalAmountSchema = z.string().regex(/^[0-9]{1,30}(\.[0-9]{1,18})?$/);
/** S8-B1 (DX-247): why a cost is not PRICED (not an HTTP code). S8-D1-F1: PRICING_NOT_EFFECTIVE appended (snapshot effective after the receipt time). */
export const AiNativeCostReasonSchema = z.enum(["PRICING_NOT_CONFIGURED", "PRICING_REF_MISMATCH", "COUNTER_UNKNOWN", "SUBSCRIPTION_QUOTA", "PRICING_NOT_EFFECTIVE"]);

/**
 * S8-B1 (DX-248): cost of an attempt, a task, a session or an actor window.
 * PRICED only when every needed counter is known and priced by the configured
 * snapshot; subscription quota is SUBSCRIPTION_QUOTA_NOT_PRICED, never 0;
 * aggregates are PARTIAL with `priced_attempts` / `attempts` when only some
 * attempts are priced. Declared here because the usage summary carries it;
 * `usage/usage-v2.contract.ts` re-exports it.
 */
export const AiNativeUsageCostSchema = z.object({
  state: z.enum(["PRICED", "UNKNOWN", "SUBSCRIPTION_QUOTA_NOT_PRICED", "PARTIAL"]),
  amount: AiNativeDecimalAmountSchema.nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  pricing_ref: AiNativeRefSchema.nullable(),
  pricing_version: AiNativeRefSchema.nullable(),
  reason: AiNativeCostReasonSchema.nullable(),
  priced_attempts: z.number().int().nonnegative().max(1_000_000).optional(),
  attempts: z.number().int().nonnegative().max(1_000_000).optional(),
}).strict().superRefine((value, context) => {
  if ((value.state === "PRICED") !== (value.amount !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["amount"], message: "an amount exactly when PRICED" });
  }
});

/** S8-B1 (DX-248): one metric with its denominator; integers only, no percent, no float (H:1194). */
export const AiNativeUsageMetricSchema = z.object({
  state: z.enum(["MEASURED", "NOT_APPLICABLE", "UNKNOWN"]),
  numerator: z.number().int().nonnegative().max(MAX_SAFE).nullable(),
  denominator: z.number().int().nonnegative().max(MAX_SAFE).nullable(),
}).strict().superRefine((value, context) => {
  if (value.state === "MEASURED" && (value.numerator === null || value.denominator === null || value.denominator === 0)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["denominator"], message: "MEASURED needs a numerator and a positive denominator" });
  }
});

export const AiNativeUsageMetricsSchema = z.object({
  token_cache_read_rate: AiNativeUsageMetricSchema,
  request_cache_hit_rate: AiNativeUsageMetricSchema,
  usage_observability: AiNativeUsageMetricSchema,
}).strict();

/** S8-B1 (DX-237, DX-248): which profile answered an attempt (from its binding); `connection_ref` is never projected. */
export const AiNativeAttemptProviderSchema = z.object({
  model_profile_ref: AiNativeRefSchema,
  runtime_label: AiNativeRuntimeLabelSchema,
  selection_source: AiNativeProviderSelectionSourceSchema,
  capability_revision: AiNativeRefSchema.nullable(),
  bridge_version: AiNativeRefSchema.nullable(),
}).strict();

/** S8-B1 (DX-246, DX-248): the receipt facts of an attempt's latest final receipt, verbatim. */
export const AiNativeReceiptFactsSchema = z.object({
  mapping_version: AiNativeRefSchema,
  cache_outcome: z.enum(["NO_CACHE_SUPPORT", "USAGE_NOT_REPORTED", "COLD_WRITE", "PARTIAL_READ", "WARM_READ", "CACHE_OPTION_REJECTED", "NO_READ_NO_WRITE", "UNKNOWN"]),
  receipt_availability: z.enum(["REPORTED", "PARTIAL", "NOT_REPORTED", "ESTIMATED"]),
}).strict();

export const AiNativeAttemptUsageSchema = z.object({
  attempt_id: AiNativeAttemptIdSchema,
  turn_id: AiNativeTurnIdSchema,
  availability: AiNativeUsageAvailabilitySchema,
  final: z.boolean(),
  receipts: CountSchema,
  counters: AiNativeUsageCountersSchema,
  /* S7-B1 (DX-219): the attempt's compiled context facts; absent while FEATURE_AI_NATIVE_CONTEXT_V1 is off or the plan predates it. */
  context: AiNativeAttemptContextSchema.optional(),
  /* S8-B1 (DX-248): provider binding, receipt facts and cost; absent while FEATURE_AI_NATIVE_USAGE_V2 is off. */
  provider: AiNativeAttemptProviderSchema.nullable().optional(),
  facts: AiNativeReceiptFactsSchema.nullable().optional(),
  cost: AiNativeUsageCostSchema.optional(),
}).strict();

export const AiNativeTaskUsageSchema = z.object({
  task_id: AiNativeTaskIdSchema,
  availability: AiNativeUsageAvailabilitySchema,
  counters: AiNativeUsageCountersSchema,
  attempts: z.array(AiNativeAttemptUsageSchema).max(200),
  /* S8-B1 (DX-248): absent while FEATURE_AI_NATIVE_USAGE_V2 is off. */
  cost: AiNativeUsageCostSchema.optional(),
  metrics: AiNativeUsageMetricsSchema.optional(),
}).strict();

export const AiNativeUsageSummarySchema = z.object({
  schema_version: z.literal("ai_native.usage_summary.v1"),
  session_id: AiNativeSessionIdSchema,
  availability: AiNativeUsageAvailabilitySchema,
  counters: AiNativeUsageCountersSchema,
  tasks: z.array(AiNativeTaskUsageSchema).max(200),
  as_of_utc_ms: UtcMsSchema,
  /* S8-B1 (DX-248): absent while FEATURE_AI_NATIVE_USAGE_V2 is off. */
  cost: AiNativeUsageCostSchema.optional(),
  metrics: AiNativeUsageMetricsSchema.optional(),
}).strict();

// -------------------------------------------------------------------- events

const StepIndexSchema = z.number().int().nonnegative().max(1_000);

/** The USER turn as accepted at send (DX-29); the envelope's turn_id is this turn, attempt_id null. */
export const AiNativeTurnAcceptedPayloadSchema = z.object({
  turn_id: AiNativeTurnIdSchema,
  task_id: AiNativeTaskIdSchema,
  client_message_id: AiNativeClientMessageIdSchema,
  text: z.string().min(1).max(16_000),
  mode: AiNativeSessionModeSchema,
  created_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeTurnStartedPayloadSchema = z.object({
  step_index: StepIndexSchema,
  model_profile_ref: AiNativeRefSchema,
  runtime_label: AiNativeRuntimeLabelSchema,
  capability_revision: AiNativeRefSchema,
  bridge_version: AiNativeRefSchema,
  continuation_of: z.enum(["NONE", "TOOL_RESULTS", "INTERACTION_RESULT"]),
}).strict();

export const AiNativeTextDeltaPayloadSchema = z.object({
  step_index: StepIndexSchema,
  block_index: z.number().int().nonnegative().max(1_000),
  text: z.string().min(1).max(65_536),
}).strict();

/** Bridge `tool.call.completed` after validation + checkpoint; never partial (HF-V1-06). */
export const AiNativeToolCallRequestedPayloadSchema = z.object({
  tool_call_id: AiNativeRefSchema,
  name: ToolNameSchema,
  effect_class: AiNativeEffectClassSchema,
  arguments_complete: z.literal(true),
  checkpoint_id: AiNativeCheckpointIdSchema,
  summary: z.string().min(1).max(500).nullable(),
}).strict();

export const AiNativeToolCallCompletedPayloadSchema = z.object({
  tool_call_id: AiNativeRefSchema,
  name: ToolNameSchema,
  outcome: z.enum(["SUCCEEDED", "FAILED", "DENIED", "CANCELLED", "TIMED_OUT"]),
  operation_receipt_ref: AiNativeRefSchema.nullable(),
  truncated: z.boolean(),
  failure_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).nullable(),
  summary: z.string().min(1).max(500).nullable(),
  /** NA-05: present only on a SUCCEEDED `research.read_evidence`; a reload rebuilds the card from this event. S2: or a `READ_RECEIPT` of a research reader (DX-70). */
  card: AiNativeToolCardSchema.optional(),
}).strict();

export const AiNativeInteractionRequestedPayloadSchema = z.object({
  interaction: AiNativeInteractionSchema,
}).strict();

export const AiNativeInteractionAnsweredPayloadSchema = z.object({
  interaction_id: AiNativeInteractionIdSchema,
  revision: PositiveRevisionSchema,
  /* S11-K2 (A: 5.5): EXPIRED = the card closed with no answer (answered_at_utc_ms is then the expiry time; nothing recorded or granted). */
  status: z.enum(["ANSWERED", "SKIPPED", "EXPIRED", /* S12-P2A (QF-SH-13): the person cancelled the card (answered_at_utc_ms = the cancel time) */ "CANCELLED"]),
  answered_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeUsageUpdatedPayloadSchema = z.object({
  usage_id: AiNativeUsageIdSchema,
  usage_revision: PositiveRevisionSchema,
  final: z.boolean(),
  availability: AiNativeUsageAvailabilitySchema,
  counters: AiNativeUsageCountersSchema,
}).strict();

export const AiNativeTurnCompletedPayloadSchema = z.object({
  terminal_reason: z.enum(["END_TURN", "AWAITING_TOOL_RESULTS", "AWAITING_INTERACTION", "MAX_OUTPUT_TOKENS", "BUDGET_REACHED"]),
  pending_interaction_id: AiNativeInteractionIdSchema.nullable(),
  notices: z.array(z.enum(["CACHE_OPTION_REJECTED", "CACHE_UNAVAILABLE_CONTINUED", "USAGE_NOT_REPORTED"]))
    .max(3)
    .refine((items) => new Set(items).size === items.length, "notices must not repeat"),
}).strict();

export const AiNativeTurnFailedPayloadSchema = z.object({
  code: z.enum([
    "PROVIDER_UNAVAILABLE",
    "QUOTA_EXCEEDED",
    "TIMEOUT",
    "MALFORMED_TOOL_CALL",
    "CANCELLED",
    "CONTEXT_TOO_LARGE",
    "CAPABILITY_UNSUPPORTED",
    "AUTH_REVOKED",
    /* S8-B1 (DX-242): consumer-side refusals before any byte leaves (public enum only, never the bridge contract). */
    "EGRESS_CONSENT_REQUIRED",
    "EGRESS_POLICY_DENIED",
    "PROVIDER_PROFILE_UNAVAILABLE",
    "PROVIDER_CONTRACT_INCOMPATIBLE",
    "EGRESS_CLASS_UNKNOWN",
  ]),
  retryable: z.boolean(),
  consumer_action: z.enum([
    "RETRY_SAME_ATTEMPT",
    "RECONCILE_RECEIPTS_FIRST",
    "NEW_ATTEMPT",
    "WAIT_USER",
    "SHRINK_CONTEXT",
    "RECONNECT_CONNECTION",
    "NONE",
  ]),
  side_effect_state: z.enum(["NONE_DISPATCHED", "TOOL_RESULTS_COMMITTED", "UNKNOWN"]),
  retry_after_seconds: z.number().int().nonnegative().max(86_400).nullable(),
  message_safe: z.string().min(1).max(500),
}).strict();

export const AiNativeTurnCancelledPayloadSchema = z.object({
  requested_by: z.enum(["USER", "POLICY", "BUDGET", "SYSTEM"]),
  provider_stop: z.enum(["CONFIRMED", "BEST_EFFORT", "UNSUPPORTED"]),
  quantbt_effect: z.literal("NONE_MODEL_TURN_ONLY"),
}).strict();

export const AiNativeTaskStateChangedPayloadSchema = z.object({
  task_id: AiNativeTaskIdSchema,
  from: AiNativeTaskStateSchema.nullable(),
  to: AiNativeTaskStateSchema,
  reason_code: AiNativeReasonCodeSchema.nullable(),
}).strict();

export const AiNativeContextUpdatedPayloadSchema = z.object({
  context_revision: RevisionSchema,
  changed_components: z.array(AiNativeContextComponentKeySchema)
    .max(10)
    .refine((items) => new Set(items).size === items.length, "changed_components must not repeat"),
}).strict();

/**
 * Why a snapshot went out of date (F2-04, F3 N3): a context patch, an
 * interaction created / answered / superseded, a Task-axis move, the end of a
 * model attempt. Closed; the first that applies in this order names the append.
 */
export const AI_NATIVE_INVALIDATION_REASONS = [
  "CONTEXT_UPDATED",
  "INTERACTION_CHANGED",
  "TASK_STATE_CHANGED",
  "ATTEMPT_ENDED",
  /* S4-B1 (DX-127): a draft, proposal, preview, validation or registration write that names the session; never a new event type. */
  "AUTHORING_CHANGED",
  /* S5-B1 (DX-145): an experiment, plan revision, approval or dispatch command write that names the session; never a new event type. */
  "EXPERIMENT_CHANGED",
  /* S7-B1 (DX-202, DX-213): a review attempt, finding submission, decision rejection, retraction or relation write that names the session. */
  "REVIEW_CHANGED",
  /* S8-B1 (DX-240, DX-239): a session provider preference or an egress consent / revocation that names the session. */
  "PROVIDER_CHANGED",
  "CONSENT_CHANGED",
  /* S10-B1 (BR-40, DX-S10-B1-1): an analysis attempt moved (QUEUED, RUNNING, a terminal state); never a new event type. */
  "ANALYSIS_CHANGED",
  /* S10-B1 (BR-78): the persisted view-context selection of the session changed. */
  "SELECTION_CHANGED",
  /* S11-C2 (B4-F15-05): a research branch of this session was created (subject BRANCH: id = branch, parent_id = child session). */
  "BRANCH_CHANGED",
] as const;
export const AiNativeInvalidationReasonSchema = z.enum(AI_NATIVE_INVALIDATION_REASONS);

/**
 * F2-04: emitted in the same append as a context patch, an interaction change
 * (F3 N3), a Task-axis move or the end of a model attempt; `components` names
 * the context components a context change touched (absent otherwise).
 */
/**
 * S10-B1 (BR-40, BR-68, BR-78; DX-293): the one entity a `snapshot.invalidated`
 * announces — its id, its parent (the analysis of an attempt, the experiment
 * of a command), the new revision (attempt state seq, command state seq,
 * selection seq) and the state verbatim. Facts for an ETag re-read only,
 * never a copy of the read.
 */
export const AiNativeInvalidationSubjectSchema = z.object({
  /* S11-B3 (BR-53 / F7-04): PREVIEW = a preview's attempt moved (id = the preview, parent = its draft, revision = attempt state seq). */
  kind: z.enum(["ANALYSIS_ATTEMPT", "EXPERIMENT", "COMMAND", "VIEW_SELECTION", /* S11-B3 */ "PREVIEW", /* S11-C2 (B4-F15-05) */ "BRANCH"]),
  id: z.string().regex(/^[a-z]{2,4}_[a-z2-7]{20}$/),
  parent_id: z.string().regex(/^[a-z]{2,4}_[a-z2-7]{20}$/).nullable(),
  revision: z.number().int().min(1).max(INT32).nullable(),
  state: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).nullable(),
}).strict();

export const AiNativeSnapshotInvalidatedPayloadSchema = z.object({
  snapshot_revision: SnapshotRevisionSchema,
  reason_code: AiNativeInvalidationReasonSchema,
  components: z.array(AiNativeContextComponentKeySchema)
    .min(1)
    .max(10)
    .refine((items) => new Set(items).size === items.length, "components must not repeat")
    .optional(),
  /* S10-B1 (DX-293): optional; absent on every reason written before S10 and on the ANX-01 reasons. */
  subject: AiNativeInvalidationSubjectSchema.optional(),
}).strict();

const EventEnvelopeShape = {
  schema_version: z.literal("ai_native.event.v1"),
  event_id: AiNativeEventIdSchema,
  session_id: AiNativeSessionIdSchema,
  sequence: z.number().int().min(1).max(MAX_SAFE),
  task_id: AiNativeTaskIdSchema.nullable(),
  turn_id: AiNativeTurnIdSchema.nullable(),
  attempt_id: AiNativeAttemptIdSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
};

function eventSchema<T extends (typeof AI_NATIVE_EVENT_TYPES)[number], P extends z.ZodTypeAny>(type: T, payload: P) {
  return z.object({ ...EventEnvelopeShape, type: z.literal(type), payload }).strict();
}

/** Payload schema per event type; the single source for the union below. */
export const AI_NATIVE_EVENT_PAYLOAD_SCHEMAS = {
  "turn.accepted": AiNativeTurnAcceptedPayloadSchema,
  "turn.started": AiNativeTurnStartedPayloadSchema,
  "text.delta": AiNativeTextDeltaPayloadSchema,
  "tool.call.requested": AiNativeToolCallRequestedPayloadSchema,
  "tool.call.completed": AiNativeToolCallCompletedPayloadSchema,
  "interaction.requested": AiNativeInteractionRequestedPayloadSchema,
  "interaction.answered": AiNativeInteractionAnsweredPayloadSchema,
  "usage.updated": AiNativeUsageUpdatedPayloadSchema,
  "turn.completed": AiNativeTurnCompletedPayloadSchema,
  "turn.failed": AiNativeTurnFailedPayloadSchema,
  "turn.cancelled": AiNativeTurnCancelledPayloadSchema,
  "task.state_changed": AiNativeTaskStateChangedPayloadSchema,
  "context.updated": AiNativeContextUpdatedPayloadSchema,
  "snapshot.invalidated": AiNativeSnapshotInvalidatedPayloadSchema,
} as const satisfies Record<(typeof AI_NATIVE_EVENT_TYPES)[number], z.ZodTypeAny>;

export const AiNativeEventSchema = z.discriminatedUnion("type", [
  eventSchema("turn.accepted", AiNativeTurnAcceptedPayloadSchema),
  eventSchema("turn.started", AiNativeTurnStartedPayloadSchema),
  eventSchema("text.delta", AiNativeTextDeltaPayloadSchema),
  eventSchema("tool.call.requested", AiNativeToolCallRequestedPayloadSchema),
  eventSchema("tool.call.completed", AiNativeToolCallCompletedPayloadSchema),
  eventSchema("interaction.requested", AiNativeInteractionRequestedPayloadSchema),
  eventSchema("interaction.answered", AiNativeInteractionAnsweredPayloadSchema),
  eventSchema("usage.updated", AiNativeUsageUpdatedPayloadSchema),
  eventSchema("turn.completed", AiNativeTurnCompletedPayloadSchema),
  eventSchema("turn.failed", AiNativeTurnFailedPayloadSchema),
  eventSchema("turn.cancelled", AiNativeTurnCancelledPayloadSchema),
  eventSchema("task.state_changed", AiNativeTaskStateChangedPayloadSchema),
  eventSchema("context.updated", AiNativeContextUpdatedPayloadSchema),
  eventSchema("snapshot.invalidated", AiNativeSnapshotInvalidatedPayloadSchema),
]);

export const AiNativeStreamTerminalFrameSchema = z.object({
  schema_version: z.literal("ai_native.event_stream.v1"),
  event_type: z.enum(["ai_native.gap", "auth.expired"]),
  terminal: z.literal(true),
  reconnect_required: z.literal(false),
  reason_code: AiNativeReasonCodeSchema,
  last_sequence: SequenceSchema,
}).strict();

export const AiNativeStreamHeartbeatSchema = z.object({
  schema_version: z.literal("ai_native.event_stream.v1"),
  event_type: z.literal("ai_native.heartbeat"),
  terminal: z.literal(false),
}).strict();

/** SSE frame names (`event:` line). */
export const AI_NATIVE_SSE_EVENT_NAMES = ["ai_native.event", "ai_native.heartbeat", "ai_native.gap", "auth.expired"] as const;

export const AiNativeActivityPageSchema = z.object({
  schema_version: z.literal("ai_native.activity_page.v1"),
  session_id: AiNativeSessionIdSchema,
  items: z.array(AiNativeEventSchema).max(200),
  next_after_seq: SequenceSchema.nullable(),
  has_more: z.boolean(),
  event_cursor: SequenceSchema,
  as_of_utc_ms: UtcMsSchema,
}).strict();

// --------------------------------------------------------------------- error

export const AiNativeErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1).max(160),
    message: z.string().min(1).max(1_024),
  }).strict(),
  request_id: z.string().min(1).max(128),
}).strict();

// ------------------------------------------- per-operation request / response

const AfterSeqSchema = z.coerce.number().int().nonnegative().max(MAX_SAFE).default(0);

/** `GET /sessions` query. */
export const AiNativeSessionListV1RequestSchema = z.object({
  workspace_id: AiNativeWorkspaceIdSchema.optional(),
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();
export const AiNativeSessionListV1ResponseSchema = AiNativeSessionListPageSchema;

export const AiNativeSessionCreateV1RequestSchema = AiNativeSessionCreateRequestSchema;
export const AiNativeSessionCreateV1ResponseSchema = AiNativeSessionCreateResultSchema;

/** `GET /sessions/{sessionId}/snapshot` query. */
export const AiNativeSessionSnapshotGetV1RequestSchema = z.object({
  view_context_id: AiNativeViewContextIdSchema.optional(),
  /* S6-B1 (DX-184): explicit selected scope, checked server-side (membership + session ownership); unreadable falls back. */
  experiment_id: AiNativeExperimentIdSchema.optional(),
  node_id: AiNativePlanNodeIdSchema.optional(),
}).strict();
export const AiNativeSessionSnapshotGetV1ResponseSchema = AiNativeSessionSnapshotSchema;

/** `GET /sessions/{sessionId}/events` query; Last-Event-ID is read from the header only when after_seq is absent. */
export const AiNativeSessionEventsStreamV1RequestSchema = z.object({
  after_seq: z.coerce.number().int().nonnegative().max(MAX_SAFE).optional(),
}).strict();
/** Data of one `ai_native.event` SSE frame. */
export const AiNativeSessionEventsStreamV1ResponseSchema = AiNativeEventSchema;
export const AiNativeLastEventIdSchema = z.string().regex(/^[0-9]{1,16}$/);

export const AiNativeSessionContextPatchV1RequestSchema = AiNativeContextPatchRequestSchema;
export const AiNativeSessionContextPatchV1ResponseSchema = AiNativeContextPatchResultSchema;

export const AiNativeMessageSendV1RequestSchema = AiNativeMessageSendRequestSchema;
export const AiNativeMessageSendV1ResponseSchema = AiNativeTurnReceiptSchema;

export const AiNativeTurnRetryV1RequestSchema = AiNativeTurnRetryRequestSchema;
export const AiNativeTurnRetryV1ResponseSchema = AiNativeTurnReceiptSchema;

export const AiNativeTaskControlV1RequestSchema = AiNativeTaskControlRequestSchema;
export const AiNativeTaskControlV1ResponseSchema = AiNativeTaskControlResultSchema;

export const AiNativeInteractionReplyV1RequestSchema = AiNativeInteractionReplyRequestSchema;
export const AiNativeInteractionReplyV1ResponseSchema = AiNativeInteractionReplyResultSchema;

/** `GET /sessions/{sessionId}/usage` takes no query. */
export const AiNativeUsageGetV1RequestSchema = z.object({}).strict();
export const AiNativeUsageGetV1ResponseSchema = AiNativeUsageSummarySchema;

/** `GET /sessions/{sessionId}/activity` query. */
export const AiNativeActivityListV1RequestSchema = z.object({
  after_seq: AfterSeqSchema,
  limit: z.coerce.number().int().min(1).max(200).default(100),
}).strict();
export const AiNativeActivityListV1ResponseSchema = AiNativeActivityPageSchema;

// --------------------------------------------------------------------- types

export type AiNativeSessionMode = z.infer<typeof AiNativeSessionModeSchema>;
export type AiNativeTaskState = z.infer<typeof AiNativeTaskStateSchema>;
export type AiNativeTaskControl = z.infer<typeof AiNativeTaskControlSchema>;
export type AiNativeEffectClass = z.infer<typeof AiNativeEffectClassSchema>;
export type AiNativeUsageAvailability = z.infer<typeof AiNativeUsageAvailabilitySchema>;
export type AiNativeContextComponentKey = z.infer<typeof AiNativeContextComponentKeySchema>;
export type AiNativeContextRef = z.infer<typeof AiNativeContextRefSchema>;
export type AiNativeContextComponent = z.infer<typeof AiNativeContextComponentSchema>;
export type AiNativeContextManifest = z.infer<typeof AiNativeContextManifestSchema>;
export type AiNativeSessionContext = z.infer<typeof AiNativeSessionContextSchema>;
export type AiNativeSession = z.infer<typeof AiNativeSessionSchema>;
export type AiNativeSessionListPage = z.infer<typeof AiNativeSessionListPageSchema>;
export type AiNativeSessionSummary = z.infer<typeof AiNativeSessionSummarySchema>; // A3 §9.3
export type AiNativeSessionCreateRequest = z.infer<typeof AiNativeSessionCreateRequestSchema>;
export type AiNativeSessionCreateResult = z.infer<typeof AiNativeSessionCreateResultSchema>;
export type AiNativeActionAffordance = z.infer<typeof AiNativeActionAffordanceSchema>;
export type AiNativeSessionSnapshot = z.infer<typeof AiNativeSessionSnapshotSchema>;
export type AiNativeContextPatchRequest = z.infer<typeof AiNativeContextPatchRequestSchema>;
export type AiNativeContextPatchResult = z.infer<typeof AiNativeContextPatchResultSchema>;
export type AiNativeTask = z.infer<typeof AiNativeTaskSchema>;
export type AiNativeTurn = z.infer<typeof AiNativeTurnSchema>;
export type AiNativeTurnAttempt = z.infer<typeof AiNativeTurnAttemptSchema>;
export type AiNativeMessageSendRequest = z.infer<typeof AiNativeMessageSendRequestSchema>;
export type AiNativeTurnReceipt = z.infer<typeof AiNativeTurnReceiptSchema>;
export type AiNativeTurnRetryRequest = z.infer<typeof AiNativeTurnRetryRequestSchema>;
export type AiNativeActionReasonCode = z.infer<typeof AiNativeActionReasonCodeSchema>;
export type AiNativeInvalidationReason = z.infer<typeof AiNativeInvalidationReasonSchema>;
export type AiNativeTaskControlRequest = z.infer<typeof AiNativeTaskControlRequestSchema>;
export type AiNativeTaskControlResult = z.infer<typeof AiNativeTaskControlResultSchema>;
export type AiNativeInteraction = z.infer<typeof AiNativeInteractionSchema>;
export type AiNativeInteractionAnswer = z.infer<typeof AiNativeInteractionAnswerSchema>;
export type AiNativeInteractionReplyRequest = z.infer<typeof AiNativeInteractionReplyRequestSchema>;
export type AiNativeInteractionReplyResult = z.infer<typeof AiNativeInteractionReplyResultSchema>;
export type AiNativeUsageCounters = z.infer<typeof AiNativeUsageCountersSchema>;
export type AiNativeUsageSummary = z.infer<typeof AiNativeUsageSummarySchema>;
export type AiNativeEvent = z.infer<typeof AiNativeEventSchema>;
export type AiNativeEvidenceSourceKind = z.infer<typeof AiNativeEvidenceSourceKindSchema>;
export type AiNativeEvidenceCard = z.infer<typeof AiNativeEvidenceCardSchema>;
export type AiNativeReadGroup = z.infer<typeof AiNativeReadGroupSchema>;
export type AiNativeReadLane = z.infer<typeof AiNativeReadLaneSchema>;
export type AiNativeReadLaneState = z.infer<typeof AiNativeReadLaneStateSchema>;
export type AiNativeReadReceipt = z.infer<typeof AiNativeReadReceiptSchema>;
export type AiNativeReceiptRecordRefs = z.infer<typeof AiNativeReceiptRecordRefsSchema>; // A3-H (C1)
export type AiNativeToolCard = z.infer<typeof AiNativeToolCardSchema>;
export type AiNativeEventType = z.infer<typeof AiNativeEventTypeSchema>;
export type AiNativeStreamTerminalFrame = z.infer<typeof AiNativeStreamTerminalFrameSchema>;
export type AiNativeStreamHeartbeat = z.infer<typeof AiNativeStreamHeartbeatSchema>;
export type AiNativeActivityPage = z.infer<typeof AiNativeActivityPageSchema>;
export type AiNativeErrorBody = z.infer<typeof AiNativeErrorSchema>;
export type AiNativeSessionListQuery = z.infer<typeof AiNativeSessionListV1RequestSchema>;
export type AiNativeActivityListQuery = z.infer<typeof AiNativeActivityListV1RequestSchema>;

// ------------------------------------------- S2-B3 · profile records, decisions, exposure ledger

/**
 * S2 wave 2 frozen contract (S2_W2_COMMON, V11 §17.3–§17.6): append-only
 * observation / assessment / decision records of one alpha, the decision state
 * log with an expected profile revision (no last-write-wins), and the exposure
 * ledger written server-side when a persisted `tool.call.completed` carries a
 * card. What these shapes never do: carry a number parsed from a decimal string
 * (`value_decimal` stays the string the source published), let a user
 * acceptance change any evidence or claim state, or let the browser choose an
 * id, an author, a review status or a decision state.
 */
export const AiNativeObservationIdSchema = aiNativeId("obs");
export const AiNativeAssessmentIdSchema = aiNativeId("asm");
export const AiNativeDecisionIdSchema = aiNativeId("dcn");
export const AiNativeProfileRevisionIdSchema = aiNativeId("prv");
export const AiNativeExposureIdSchema = aiNativeId("exp");
/** An alpha id as Research publishes it, kept opaque (the bridge `ref` grammar). */
export const AiNativeAlphaIdSchema = AiNativeRefSchema;
/* S3-B1: widened like the receipt (a market or analysis receipt names an `aiNative…` operation). */
const ProfileReadOperationIdSchema = z.string().regex(/^(research|aiNative)[A-Za-z0-9]{2,120}$/);
const ProfileCursorSchema = z.string().min(1).max(2_048);

/** The target a record cites: the same keys as a `READ_RECEIPT` ref, at least one of run_id / alpha_id resolvable on write. */
export const AiNativeProfileRefTargetSchema = z.object({
  run_id: AiNativeRefSchema.optional(),
  alpha_id: AiNativeRefSchema.optional(),
  lane: AiNativeReadLaneSchema.optional(),
  revision: z.string().min(1).max(200).optional(),
  etag: z.string().min(1).max(200).optional(),
  /* S3-B1: the receipt ref keys of a market read or an analysis (same keys as `AiNativeReadReceipt.ref`). */
  binding_ref: AiNativeRefSchema.optional(),
  analysis_id: AiNativeRefSchema.optional(),
  /* S4-B1: the receipt ref key of a `workspace_draft` read (same keys as `AiNativeReadReceipt.ref`). */
  draft_id: AiNativeRefSchema.optional(),
  /* S5-B1: the receipt ref key of a `workspace_experiment` read (same keys as `AiNativeReadReceipt.ref`). */
  experiment_id: AiNativeRefSchema.optional(),
}).strict();

/** A ref a record cites; `receipt_read_at_utc_ms` is the `read_at_utc_ms` of the receipt it was copied from, null when it was not. */
export const AiNativeProfileRefSchema = z.object({
  operation_id: ProfileReadOperationIdSchema,
  ref: AiNativeProfileRefTargetSchema,
  receipt_read_at_utc_ms: UtcMsSchema.nullable(),
}).strict();

// S9-F12 (F5-36, BR-35 residual): the C06 `evidence_ref` grammar `<run>@<revision or UNREVISIONED>#<lane>/<registry>/<metric>`
// (the form `AN/context/readers/evidence.ts` publishes and `memory.ports.ts` parses). It is checked on a new observation write
// while FEATURE_AI_NATIVE_READOUT is on (400 AI_NATIVE_PROFILE_INVALID); a stored row is read with the S2 bound below, so old
// rows stay readable. Longest published shape: 37 (run) + 70 (p13r1_ revision) + 14 (lane) + 15 (registry) + 4 separators =
// 140 characters, leaving 60 for the metric id inside the 200 bound.
export const AI_NATIVE_EVIDENCE_REF_PATTERN =
  "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}@[A-Za-z0-9_]{1,200}#(HISTORICAL|CURRENT_SOURCE)/(metrics|oos_performance)/[A-Za-z0-9_.:-]{1,160}$";
export const AiNativeEvidenceRefSchema = z.string().min(1).max(200).regex(new RegExp(AI_NATIVE_EVIDENCE_REF_PATTERN));

/** V11 §27.7 C06: a sourced decimal string, never a parsed number; `"0"` is a valid PRESENT value. */
export const AiNativeEvidenceValuePresentSchema = z.object({
  state: z.literal("PRESENT"),
  metric_id: z.string().min(1).max(160),
  value_decimal: z.string().max(96).regex(/^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$/),
  unit: z.string().min(1).max(64),
  evidence_ref: z.string().min(1).max(200),
}).strict();
/** V11 §27.7 C06 typed absence: no value field at all (a PENDING value with a number is refused). */
export const AiNativeEvidenceValueAbsentSchema = z.object({
  state: z.enum(["PENDING", "NOT_PUBLISHED", "NOT_APPLICABLE"]),
  metric_id: z.string().min(1).max(160),
  native_reason_code: z.string().min(1).max(160),
  source_ref: z.string().min(1).max(200),
}).strict();
export const AiNativeEvidenceValueSchema = z.union([AiNativeEvidenceValuePresentSchema, AiNativeEvidenceValueAbsentSchema]);

export const AiNativeRecordScopeSchema = z.object({
  lane: AiNativeReadLaneSchema.nullable(),
  window: z.string().min(1).max(120).nullable(),
  fold: z.number().int().nonnegative().max(10_000).nullable(),
}).strict();

export const AiNativeRecordAuthorSchema = z.object({
  actor_user_id: z.string().min(1).max(256),
  source: z.enum(["USER", "AGENT"]),
}).strict();

export const AiNativeRecordReviewStatusSchema = z.enum(["RECORDED", "PROPOSED"]);
export const AiNativeAssessmentEvidenceStatusSchema = z.enum(["PENDING", "INCONCLUSIVE", "SUPPORTED_IN_SCOPE", "CONTRADICTED_IN_SCOPE"]);
export const AiNativeDecisionKindSchema = z.enum(["CONTINUE", "PAUSE", "DEPRIORITIZE", "REVISE", "ACCEPT_FOR_NEXT_TEST"]);
/* S7-B1 (DX-207): REJECTED appended (terminal, no profile revision, optional reason). */
export const AiNativeDecisionStateSchema = z.enum(["PROPOSED", "ACCEPTED", "SUPERSEDED", "REJECTED"]);
export const AiNativeExposureChannelSchema = z.enum(["TOOL", "PROMPT", "CARD", "SUMMARY"]);
export const AiNativeExposurePolicySchema = z.enum(["EXPOSED", "EXPOSURE_REQUIRES_REVIEW"]);

const ProfileRefsSchema = z.array(AiNativeProfileRefSchema).max(16);
const ObservationRefsSchema = z.array(AiNativeProfileRefSchema).min(1).max(16);
const uniqueIds = (ids: readonly string[]) => new Set(ids).size === ids.length;

// ------------------------------------------- S7-B1 · record widenings (DX-205, DX-207…DX-209, DX-212)

/** S7-B1 (DX-209): what an observation is to the profile; STRENGTH needs PRESENT evidence (body field, no column). */
export const AiNativeObservationRoleSchema = z.enum(["FINDING", "STRENGTH", "LIMIT"]);
/** S7-B1 (DX-205): how a stored PRESENT value was admitted (Hub re-read at the same revision, or the S2 receipt rule). */
export const AiNativeValueCheckSchema = z.object({
  method: z.enum(["HUB_REVISION_MATCH", "RECEIPT_READ_AT"]),
  revision: z.string().min(1).max(200).nullable(),
  checked_at_utc_ms: UtcMsSchema.nullable(),
}).strict();
/** S7-B1 (DX-208): the retraction of a record as the user projection shows it (model-facing reads get a tombstone instead). */
export const AiNativeRecordRetractedSchema = z.object({
  retraction_id: AiNativeRetractionIdSchema,
  actor_user_id: z.string().min(1).max(256),
  reason: z.string().min(1).max(500),
  at_utc_ms: UtcMsSchema,
}).strict();
/** S7-B1 (DX-207): the rejection of a PROPOSED decision (terminal; nothing about the assessment changes). */
export const AiNativeDecisionRejectedSchema = z.object({
  actor_user_id: z.string().min(1).max(256),
  reason: z.string().min(1).max(500).nullable(),
  at_utc_ms: UtcMsSchema,
}).strict();
/** S7-B1 (DX-207, C07): derived, read-only constants; never accepted from a client (I14). */
export const AiNativeDecisionProposedEffectsSchema = z.object({
  update_research_priority: z.literal(true),
  mark_hypothesis_rejected: z.literal(false),
  mutate_alpha_source: z.literal(false),
  start_new_runs: z.literal(false),
}).strict();
/**
 * S7-B1 (DX-212): one evaluation unit = one (run, lane) of the ledger; the
 * policy is REQUIRES_REVIEW when any row of the unit requires it; the holdout
 * is NOT_TRACKED (never "untouched", BR-31). `inherited_from` names the
 * ancestor source a unit was reached through; nothing is copied.
 */
export const AiNativeExposureUnitSchema = z.object({
  run_id: AiNativeRefSchema,
  lane: AiNativeReadLaneSchema.nullable(),
  rows: z.number().int().min(1).max(1_000_000),
  policy: z.enum(["EXPOSED", "EXPOSURE_REQUIRES_REVIEW"]),
  holdout: z.literal("NOT_TRACKED"),
  inherited_from: z.object({
    alpha_id: AiNativeRefSchema.nullable(),
    alpha_version_id: z.string().min(1).max(200).nullable(),
    draft_id: z.string().length(24).regex(/^dft_[a-z2-7]{20}$/).nullable(),
  }).strict().nullable(),
}).strict();

// ------------------------------------------- S10-B2 · exposure facts, record acceptance, core idea / invariants (BR-31, BR-33, BR-84, DX-295)

export const AiNativeRecordAcceptanceIdSchema = aiNativeId("rac");
export const AiNativeCoreEntryIdSchema = aiNativeId("cor");
export const AiNativeCoreRevisionIdSchema = aiNativeId("crv");

/** S10-B2 (BR-31): a guide §17.6 fact no reader publishes yet: no value and a typed absence, never an inferred value. */
export const AiNativeExposureFactAbsentSchema = z.object({
  value: z.null(),
  absence: z.literal("NOT_PUBLISHED_BY_READER"),
}).strict();
/** S10-B2 (BR-31): why the content was delivered: the task kind of the delivering turn (UNKNOWN when it was not recorded). */
export const AiNativeExposurePurposeSchema = z.enum(["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT", "REVIEW", "UNKNOWN"]);
/** S10-B2 (BR-31): what reached the model: a ref only (prompt manifest), a read result (card), an uncarded tool output, a summary closure. */
export const AiNativeExposureInformationSetSchema = z.enum(["REF_IDENTITY", "READ_RESULT", "TOOL_OUTPUT", "SUMMARY_CLOSURE"]);
/**
 * S10-B2 (BR-31): the additive guide §17.6 facts of one exposure row, written
 * for rows delivered under `FEATURE_AI_NATIVE_CONTEXT_V1`. The evaluation unit
 * is the (run, lane) the ref names; coverage, source availability time and
 * branch are typed absences until a reader publishes them (BR-85 for the
 * branch); the holdout touch therefore stays the conservative
 * `EXPOSURE_REQUIRES_REVIEW`, never "untouched".
 */
export const AiNativeExposureFactsSchema = z.object({
  schema_version: z.literal("ai_native.exposure_facts.v1"),
  purpose: AiNativeExposurePurposeSchema,
  information_set: AiNativeExposureInformationSetSchema,
  evaluation_unit: z.object({ run_id: AiNativeRefSchema, lane: AiNativeReadLaneSchema.nullable() }).strict().nullable(),
  dataset_coverage: AiNativeExposureFactAbsentSchema,
  window_coverage: AiNativeExposureFactAbsentSchema,
  label_coverage: AiNativeExposureFactAbsentSchema,
  source_availability: AiNativeExposureFactAbsentSchema,
  /* S11-B4 (BR-85): widened additively; a row written in a branch child names its branch (exactly one of ref / absence is set). */
  branch: z.union([
    z.object({ ref: z.null(), absence: z.literal("NO_BRANCH_OBJECT") }).strict(),
    z.object({ ref: z.string().length(24).regex(/^brn_[a-z2-7]{20}$/), absence: z.null() }).strict(),
  ]),
  holdout_touch: z.literal("EXPOSURE_REQUIRES_REVIEW"),
}).strict();
/** S10-B2 (BR-33, DX-295): the user acceptance of an AGENT proposal as the user projection shows it (append-only row). */
export const AiNativeRecordAcceptedSchema = z.object({
  acceptance_id: AiNativeRecordAcceptanceIdSchema,
  actor_user_id: z.string().min(1).max(256),
  at_utc_ms: UtcMsSchema,
}).strict();
/** S10-B2 (BR-84): the core idea of an alpha or one of its invariants (guide §17.3 first group); a draft until a user approves it. */
export const AiNativeCoreEntryKindSchema = z.enum(["CORE_IDEA", "INVARIANT"]);
export const AiNativeCoreEntrySchema = z.object({
  entry_id: AiNativeCoreEntryIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  kind: AiNativeCoreEntryKindSchema,
  text: z.string().min(1).max(2_000),
  refs: z.array(AiNativeProfileRefSchema).max(16),
  author: AiNativeRecordAuthorSchema,
  session_id: AiNativeSessionIdSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
}).strict();
/**
 * S10-B2 (BR-84, DX-295): the approved core idea and invariants of an alpha
 * (one gapless revision chain per alpha, CAS on approve) plus the drafts not
 * yet approved. `absence` is `NOT_RECORDED` exactly when no revision exists.
 */
export const AiNativeProfileCoreSchema = z.object({
  core_revision: AiNativeCoreRevisionIdSchema.nullable(),
  revision_seq: z.number().int().min(1).max(1_000_000).nullable(),
  core_idea: AiNativeCoreEntrySchema.nullable(),
  invariants: z.array(AiNativeCoreEntrySchema).max(16),
  approved_by: z.string().min(1).max(256).nullable(),
  approved_at_utc_ms: UtcMsSchema.nullable(),
  drafts: z.array(AiNativeCoreEntrySchema).max(32),
  absence: z.literal("NOT_RECORDED").nullable(),
}).strict().superRefine((value, context) => {
  const recorded = value.core_revision !== null && value.revision_seq !== null && value.approved_by !== null && value.approved_at_utc_ms !== null;
  const none = value.core_revision === null && value.revision_seq === null && value.approved_by === null && value.approved_at_utc_ms === null
    && value.core_idea === null && value.invariants.length === 0;
  if (value.absence === null ? !recorded : !none) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["absence"], message: "NOT_RECORDED exactly when no core revision exists" });
  }
});

/** V11 §17.4 Observation: assertion + typed value or absence, refs, method, scope. */
export const AiNativeObservationSchema = z.object({
  kind: z.literal("OBSERVATION"),
  record_id: AiNativeObservationIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  run_id: AiNativeRefSchema.nullable(),
  session_id: AiNativeSessionIdSchema.nullable(),
  assertion: z.string().min(1).max(2_000),
  value: AiNativeEvidenceValueSchema.nullable(),
  method: z.string().min(1).max(500).nullable(),
  scope: AiNativeRecordScopeSchema,
  refs: ObservationRefsSchema,
  author: AiNativeRecordAuthorSchema,
  review_status: AiNativeRecordReviewStatusSchema,
  created_at_utc_ms: UtcMsSchema,
  /* S7-B1 (DX-209, DX-205, DX-208): emitted only while FEATURE_AI_NATIVE_READOUT is on (S2 bodies stay byte for byte otherwise). */
  role: AiNativeObservationRoleSchema.optional(),
  check: AiNativeValueCheckSchema.nullable().optional(),
  retracted: AiNativeRecordRetractedSchema.nullable().optional(),
  /* S10-B2 (BR-33, DX-295): emitted only while FEATURE_AI_NATIVE_READOUT is on; an accepted AGENT proposal reads review_status RECORDED. */
  accepted: AiNativeRecordAcceptedSchema.nullable().optional(),
}).strict();

/** V11 §17.4 Assessment: SUPPORTED / CONTRADICTED only with a PRESENT observation (checked on write, 422). */
export const AiNativeAssessmentSchema = z.object({
  kind: z.literal("ASSESSMENT"),
  record_id: AiNativeAssessmentIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  hypothesis: z.string().min(1).max(2_000),
  rivals: z.array(z.string().min(1).max(2_000)).max(8),
  observation_ids: z.array(AiNativeObservationIdSchema).min(1).max(32).refine(uniqueIds, "observation_ids must not repeat"),
  evidence_status: AiNativeAssessmentEvidenceStatusSchema,
  review_status: AiNativeRecordReviewStatusSchema,
  reasoning_summary: z.string().min(1).max(4_000),
  scope: AiNativeRecordScopeSchema,
  refs: ProfileRefsSchema,
  author: AiNativeRecordAuthorSchema,
  created_at_utc_ms: UtcMsSchema,
  /* S7-B1 (DX-208): emitted only while FEATURE_AI_NATIVE_READOUT is on. */
  retracted: AiNativeRecordRetractedSchema.nullable().optional(),
  /* S10-B2 (BR-33, DX-295): emitted only while FEATURE_AI_NATIVE_READOUT is on. */
  accepted: AiNativeRecordAcceptedSchema.nullable().optional(),
}).strict();

/** V11 §17.4 Decision: a research-direction choice; acceptance never changes an evidence or claim state. */
export const AiNativeDecisionSchema = z.object({
  kind: z.literal("DECISION"),
  record_id: AiNativeDecisionIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  decision: AiNativeDecisionKindSchema,
  rationale: z.string().min(1).max(4_000),
  refs: ProfileRefsSchema,
  assessment_ids: z.array(AiNativeAssessmentIdSchema).max(16).refine(uniqueIds, "assessment_ids must not repeat"),
  state: AiNativeDecisionStateSchema,
  proposed_by: AiNativeRecordAuthorSchema,
  accepted_by: AiNativeRecordAuthorSchema.nullable(),
  accepted_at_utc_ms: UtcMsSchema.nullable(),
  profile_revision: AiNativeProfileRevisionIdSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
  /* S7-B1 (DX-207, DX-208): emitted only while FEATURE_AI_NATIVE_READOUT is on; `proposed_effects` and `would_supersede_decision_id` are derived. */
  rejected: AiNativeDecisionRejectedSchema.nullable().optional(),
  proposed_effects: AiNativeDecisionProposedEffectsSchema.optional(),
  would_supersede_decision_id: z.string().length(24).regex(/^dcn_[a-z2-7]{20}$/).nullable().optional(),
  retracted: AiNativeRecordRetractedSchema.nullable().optional(),
}).strict().superRefine((value, context) => {
  const accepted = value.accepted_by !== null && value.accepted_at_utc_ms !== null && value.profile_revision !== null;
  const proposed = value.accepted_by === null && value.accepted_at_utc_ms === null && value.profile_revision === null;
  // S7-B1 (DX-207): a REJECTED decision is shaped like a PROPOSED one (no acceptance) and is the only state with a rejection.
  const unaccepted = value.state === "PROPOSED" || value.state === "REJECTED";
  if (unaccepted ? !proposed : !accepted) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["state"], message: "a PROPOSED or REJECTED decision has no acceptance; an ACCEPTED or SUPERSEDED one has all of it" });
  }
  if ((value.state === "REJECTED") !== (value.rejected !== undefined && value.rejected !== null) && value.rejected !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["rejected"], message: "only a REJECTED decision carries its rejection" });
  }
});

/** V11 §17.6: one delivery of a read into a model context, written at delivery time, never from the UI. */
export const AiNativeExposureSchema = z.object({
  exposure_id: AiNativeExposureIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  session_id: AiNativeSessionIdSchema,
  task_id: AiNativeTaskIdSchema.nullable(),
  turn_id: AiNativeTurnIdSchema.nullable(),
  tool_call_id: AiNativeRefSchema.nullable(),
  channel: AiNativeExposureChannelSchema,
  operation_id: ProfileReadOperationIdSchema,
  group: AiNativeReadGroupSchema,
  source_kind: AiNativeEvidenceSourceKindSchema,
  ref: AiNativeProfileRefTargetSchema,
  complete: z.boolean(),
  truncated: z.boolean(),
  lane_state: AiNativeReadLaneStateSchema.nullable(),
  delivered_at_utc_ms: UtcMsSchema,
  policy: AiNativeExposurePolicySchema,
  /* S10-B2 (BR-31): emitted only while FEATURE_AI_NATIVE_CONTEXT_V1 is on; null for a row delivered without the facts. */
  facts: AiNativeExposureFactsSchema.nullable().optional(),
  /* S11-B4 (BR-85): present only on a row a branch child inherits from an ancestor session (FEATURE_AI_NATIVE_BRANCHES on); never on own rows. */
  inherited_from_branch: z.object({
    branch_id: z.string().length(24).regex(/^brn_[a-z2-7]{20}$/),
    parent_session_id: AiNativeSessionIdSchema,
  }).strict().optional(),
}).strict().superRefine((value, context) => {
  if (value.policy === "EXPOSED" && (!value.complete || value.truncated || value.lane_state !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["policy"], message: "an incomplete, truncated or lane-refused delivery requires review" });
  }
});

// S11-K1 (A: §4.2, R2): open hypotheses and rivals of an alpha, projected from its live assessments (stored records with sources and scope).
/** Why a hypothesis is still open: its evidence is pending or inconclusive, or the assessment is a proposal nobody recorded (never a fact). */
export const AiNativeOpenHypothesisReasonSchema = z.enum(["EVIDENCE_PENDING", "INCONCLUSIVE", "PROPOSAL_NOT_RECORDED"]);
/** One open hypothesis: the newest live assessment of a (hypothesis, scope) with every assessment and observation it rests on. */
export const AiNativeOpenHypothesisSchema = z.object({
  hypothesis_id: AiNativeAssessmentIdSchema,
  hypothesis: z.string().min(1).max(2_000),
  scope: AiNativeRecordScopeSchema,
  evidence_status: AiNativeAssessmentEvidenceStatusSchema,
  review_status: AiNativeRecordReviewStatusSchema,
  open_reason: AiNativeOpenHypothesisReasonSchema,
  sources: z.object({
    assessment_ids: z.array(AiNativeAssessmentIdSchema).min(1).max(50),
    observation_ids: z.array(AiNativeObservationIdSchema).max(64),
    refs: z.array(AiNativeProfileRefSchema).max(32),
  }).strict(),
  author_source: z.enum(["USER", "AGENT"]),
  created_at_utc_ms: UtcMsSchema,
}).strict();
/** One rival of a hypothesis; a supported hypothesis never refutes its rivals, so a rival is UNTESTED until an assessment of its own exists. */
export const AiNativeRivalSchema = z.object({
  rival: z.string().min(1).max(2_000),
  of_hypothesis_id: AiNativeAssessmentIdSchema,
  scope: AiNativeRecordScopeSchema,
  state: z.enum(["UNTESTED", "ASSESSED"]),
  assessed_hypothesis_id: AiNativeAssessmentIdSchema.nullable(),
  assessed_evidence_status: AiNativeAssessmentEvidenceStatusSchema.nullable(),
  sources: z.object({ assessment_ids: z.array(AiNativeAssessmentIdSchema).min(1).max(50) }).strict(),
}).strict().superRefine((value, context) => {
  if ((value.state === "ASSESSED") !== (value.assessed_hypothesis_id !== null && value.assessed_evidence_status !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["state"], message: "an ASSESSED rival names its assessment and status; an UNTESTED one names neither" });
  }
});
// S11-K1 end

/** The profile projection of one alpha, newest first, at most 50 per list per page. */
export const AiNativeAlphaProfileSchema = z.object({
  schema_version: z.literal("ai_native.alpha_profile.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  alpha_id: AiNativeAlphaIdSchema,
  profile_revision: AiNativeProfileRevisionIdSchema.nullable(),
  observations: z.array(AiNativeObservationSchema).max(50),
  assessments: z.array(AiNativeAssessmentSchema).max(50),
  decisions: z.array(AiNativeDecisionSchema).max(50),
  exposures: z.array(AiNativeExposureSchema).max(50),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: ProfileCursorSchema.nullable(),
  etag: z.string().min(1).max(160),
  /* S7-B1 (DX-209, DX-212): emitted only while FEATURE_AI_NATIVE_READOUT is on; units derived from the ledger, never copied. */
  strengths: z.array(AiNativeObservationIdSchema).max(50).optional(),
  limits: z.array(AiNativeObservationIdSchema).max(50).optional(),
  exposure_units: z.array(AiNativeExposureUnitSchema).max(64).optional(),
  inherited_exposures: z.array(AiNativeExposureUnitSchema).max(64).optional(),
  /* S10-B2 (BR-84): emitted only while FEATURE_AI_NATIVE_READOUT is on. */
  core: AiNativeProfileCoreSchema.optional(),
  /* S11-K1 (A: §4.2, R2): emitted only while FEATURE_AI_NATIVE_READOUT is on; from the newest 50 assessments (`hypotheses_truncated` when more exist). */
  open_hypotheses: z.array(AiNativeOpenHypothesisSchema).max(50).optional(),
  rivals: z.array(AiNativeRivalSchema).max(64).optional(),
  hypotheses_truncated: z.boolean().optional(),
}).strict().superRefine((value, context) => {
  if (value.complete && value.continuation !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a continued page is never complete" });
  }
});

/** One page of a session's exposure ledger (same page rules as the profile). */
export const AiNativeExposurePageSchema = z.object({
  schema_version: z.literal("ai_native.exposure_page.v1"),
  session_id: AiNativeSessionIdSchema,
  items: z.array(AiNativeExposureSchema).max(50),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: ProfileCursorSchema.nullable(),
  etag: z.string().min(1).max(160),
}).strict().superRefine((value, context) => {
  if (value.complete && value.continuation !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a continued page is never complete" });
  }
});

/**
 * Write bodies: the record minus the fields the server owns (kind, record_id,
 * workspace_id, author, review_status, state, acceptance, created_at_utc_ms).
 * `idempotency_key` is optional (DX-S2-B3-3): when sent, a replay answers the
 * stored record and a different body under the same key is a 409.
 */
export const AiNativeObservationCreateRequestSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  run_id: AiNativeRefSchema.nullable(),
  session_id: AiNativeSessionIdSchema.nullable(),
  assertion: z.string().min(1).max(2_000),
  value: AiNativeEvidenceValueSchema.nullable(),
  method: z.string().min(1).max(500).nullable(),
  scope: AiNativeRecordScopeSchema,
  refs: ObservationRefsSchema,
  idempotency_key: AiNativeIdempotencyKeySchema.optional(),
  /* S7-B1 (DX-209): default FINDING; refused 404 AI_NATIVE_READOUT_NOT_ENABLED while the readout flag is off. */
  role: AiNativeObservationRoleSchema.optional(),
}).strict();

export const AiNativeAssessmentCreateRequestSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  hypothesis: z.string().min(1).max(2_000),
  rivals: z.array(z.string().min(1).max(2_000)).max(8),
  observation_ids: z.array(AiNativeObservationIdSchema).min(1).max(32).refine(uniqueIds, "observation_ids must not repeat"),
  evidence_status: AiNativeAssessmentEvidenceStatusSchema,
  reasoning_summary: z.string().min(1).max(4_000),
  scope: AiNativeRecordScopeSchema,
  refs: ProfileRefsSchema,
  idempotency_key: AiNativeIdempotencyKeySchema.optional(),
}).strict();

export const AiNativeDecisionCreateRequestSchema = z.object({
  alpha_id: AiNativeAlphaIdSchema,
  decision: AiNativeDecisionKindSchema,
  rationale: z.string().min(1).max(4_000),
  refs: ProfileRefsSchema,
  assessment_ids: z.array(AiNativeAssessmentIdSchema).max(16).refine(uniqueIds, "assessment_ids must not repeat"),
  idempotency_key: AiNativeIdempotencyKeySchema.optional(),
}).strict();

/** V11 §17.5: the profile revision the user decided against; null when the alpha has no accepted decision yet. */
export const AiNativeDecisionAcceptRequestSchema = z.object({
  expected_profile_revision: AiNativeProfileRevisionIdSchema.nullable(),
  idempotency_key: AiNativeIdempotencyKeySchema.optional(),
}).strict();

export const AiNativeDecisionAcceptResultSchema = z.object({
  schema_version: z.literal("ai_native.decision_accept.v1"),
  decision: AiNativeDecisionSchema,
  profile_revision: AiNativeProfileRevisionIdSchema,
}).strict();

/** 409 of `decisions/{id}/accept`: the merge view rides only on PROFILE_REVISION_CONFLICT, never on DECISION_NOT_PROPOSED. */
export const AiNativeProfileConflictErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1).max(160),
    message: z.string().min(1).max(1_024),
  }).strict(),
  request_id: z.string().min(1).max(128),
  current_profile_revision: AiNativeProfileRevisionIdSchema.nullable().optional(),
  merge_view: z.object({ accepted_since: z.array(AiNativeDecisionSchema).max(50) }).strict().optional(),
}).strict().superRefine((value, context) => {
  const conflict = value.error.code === "PROFILE_REVISION_CONFLICT";
  if (conflict !== (value.merge_view !== undefined) || conflict !== (value.current_profile_revision !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["merge_view"], message: "the merge view rides on PROFILE_REVISION_CONFLICT only" });
  }
});

/** `GET /profiles/{alpha_id}` query. */
export const AiNativeProfileGetV1RequestSchema = z.object({ cursor: ProfileCursorSchema.optional() }).strict();
export const AiNativeProfileGetV1ResponseSchema = AiNativeAlphaProfileSchema;
export const AiNativeObservationCreateV1RequestSchema = AiNativeObservationCreateRequestSchema;
export const AiNativeObservationCreateV1ResponseSchema = AiNativeObservationSchema;
export const AiNativeAssessmentCreateV1RequestSchema = AiNativeAssessmentCreateRequestSchema;
export const AiNativeAssessmentCreateV1ResponseSchema = AiNativeAssessmentSchema;
export const AiNativeDecisionCreateV1RequestSchema = AiNativeDecisionCreateRequestSchema;
export const AiNativeDecisionCreateV1ResponseSchema = AiNativeDecisionSchema;
export const AiNativeDecisionAcceptV1RequestSchema = AiNativeDecisionAcceptRequestSchema;
export const AiNativeDecisionAcceptV1ResponseSchema = AiNativeDecisionAcceptResultSchema;
/** `GET /sessions/{sessionId}/exposures` query. */
export const AiNativeExposureListV1RequestSchema = z.object({ cursor: ProfileCursorSchema.optional() }).strict();
export const AiNativeExposureListV1ResponseSchema = AiNativeExposurePageSchema;

export type AiNativeProfileRefTarget = z.infer<typeof AiNativeProfileRefTargetSchema>;
export type AiNativeProfileRef = z.infer<typeof AiNativeProfileRefSchema>;
export type AiNativeEvidenceValue = z.infer<typeof AiNativeEvidenceValueSchema>;
export type AiNativeRecordScope = z.infer<typeof AiNativeRecordScopeSchema>;
export type AiNativeRecordAuthor = z.infer<typeof AiNativeRecordAuthorSchema>;
export type AiNativeObservation = z.infer<typeof AiNativeObservationSchema>;
export type AiNativeAssessment = z.infer<typeof AiNativeAssessmentSchema>;
export type AiNativeDecision = z.infer<typeof AiNativeDecisionSchema>;
export type AiNativeDecisionState = z.infer<typeof AiNativeDecisionStateSchema>;
export type AiNativeExposure = z.infer<typeof AiNativeExposureSchema>;
export type AiNativeExposurePolicy = z.infer<typeof AiNativeExposurePolicySchema>;
export type AiNativeAlphaProfile = z.infer<typeof AiNativeAlphaProfileSchema>;
export type AiNativeOpenHypothesis = z.infer<typeof AiNativeOpenHypothesisSchema>; // S11-K1
export type AiNativeRival = z.infer<typeof AiNativeRivalSchema>; // S11-K1
export type AiNativeExposurePage = z.infer<typeof AiNativeExposurePageSchema>;
export type AiNativeObservationCreateRequest = z.infer<typeof AiNativeObservationCreateRequestSchema>;
export type AiNativeAssessmentCreateRequest = z.infer<typeof AiNativeAssessmentCreateRequestSchema>;
export type AiNativeDecisionCreateRequest = z.infer<typeof AiNativeDecisionCreateRequestSchema>;
export type AiNativeDecisionAcceptRequest = z.infer<typeof AiNativeDecisionAcceptRequestSchema>;
export type AiNativeDecisionAcceptResult = z.infer<typeof AiNativeDecisionAcceptResultSchema>;
export type AiNativeProfileConflictError = z.infer<typeof AiNativeProfileConflictErrorSchema>;

// ------------------------------------------- S3-B1 · market context, analyses, governor (ANX-03)

/**
 * S3 frozen contract (S3_COMMON DX-91…DX-97, V11 §11.2, §11.4, §11.6, §15.2–15.4,
 * §19.2): market context bindings, bounded bars pages, synchronous episode
 * scans, analysis jobs with attempts / artifact manifests / usage, the rows
 * pager and the list. What these shapes never do: carry a price or a return as
 * a parsed number (decimals stay the strings the source published), expose a
 * storage path, a worker lease or a credential, report RUNNING before a worker
 * or the in-process evaluator really started, or call a partial or truncated
 * result COMPLETE. The worker job / result documents live in
 * `analysis/analysis.contract.ts`.
 */
export const AiNativeMarketSourceKindSchema = z.enum(["VENUE", "DATASET", "FIXTURE"]);
export const AiNativeMarketVenueSchema = z.enum(["BINANCE", "OKX"]);
export const AiNativeMarketTimeframeSchema = z.enum(["1m", "5m", "15m", "30m", "1h", "4h", "1d"]);
export const AiNativeMarketSymbolSchema = z.string().regex(/^[A-Z0-9][A-Z0-9._-]{0,63}$/);
export const AiNativeDatasetIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
/** Bars cursor: `t:` + the open time (UTC ms) of the first bar not yet read. Opaque to the browser; documented for the worker. */
export const AiNativeBarsCursorSchema = z.string().regex(/^t:[0-9]{1,16}$/);
/** V1 never resamples (DX-93); a later sampling mode is an additive value. */
export const AiNativeBarsSamplingSchema = z.enum(["NONE"]);

/**
 * candle_features.v1 (DX-91, V11 §15.3). Exact definitions, shared by the
 * synchronous TypeScript scan and the Python worker; every value is an
 * IEEE-754 double computed from the decimal strings and emitted as its
 * shortest round-trip decimal string, or absent (`null`) when undefined:
 * body = c - o; range = h - l; body_ratio = |c - o| / (h - l);
 * upper_wick_ratio = (h - max(o, c)) / (h - l); lower_wick_ratio = (min(o, c) - l) / (h - l)
 * (the three ratios are undefined when h = l); return = c / c_prev - 1;
 * gap = o - c_prev; gap_pct = o / c_prev - 1; true_range = max(h, c_prev) - min(l, c_prev)
 * (c_prev is the close of the immediately preceding bar, undefined across a gap or at the
 * first bar of a scan; ratios over c_prev = 0 are undefined);
 * rolling_volatility = population standard deviation (ddof 0) of `return` over the last
 * `window` bars ending at the bar; rolling_volume_mean = mean volume over the last `window`
 * bars ending at the bar; volume_ratio = v / mean volume of the `window` bars before the bar;
 * range_ratio = range / mean range of the `window` bars before the bar (both undefined when the
 * mean is 0). A rolling feature needs `window` contiguous bars inside the scan (no warmup
 * across a cursor boundary, no window across a gap). `window` defaults to 20 (2…512).
 */
export const AI_NATIVE_CANDLE_FEATURES = [
  "body",
  "range",
  "body_ratio",
  "upper_wick_ratio",
  "lower_wick_ratio",
  "return",
  "gap",
  "gap_pct",
  "true_range",
  "rolling_volatility",
  "rolling_volume_mean",
  "volume_ratio",
  "range_ratio",
] as const;
export const AiNativeCandleFeatureSchema = z.enum(AI_NATIVE_CANDLE_FEATURES);
export const AiNativePredicateOpSchema = z.enum([">", "<", ">=", "<=", "=="]);
/** DX-98: default NON_OVERLAPPING_FIRST_WINS; event overlap makes observations dependent (V11 §15.4). */
export const AiNativeOverlapPolicySchema = z.enum(["NON_OVERLAPPING_FIRST_WINS", "ALLOW_OVERLAP"]);
/** Versioned definitions of the four declared kinds (DX-91); the worker package version is the "image". */
export const AI_NATIVE_ANALYSIS_DEFINITION_VERSIONS = {
  CANDLE_FEATURES: "candle_features.v1",
  EPISODES: "episodes.v1",
  EVENT_STUDY: "event_study.v1",
  FORMULA: "formula.v1",
} as const;
/** DX-91 FORMULA: the only callable names. */
export const AI_NATIVE_FORMULA_FUNCTIONS = [
  "abs", "min", "max", "mean", "std", "sum", "log", "exp", "sqrt", "pct_change", "rolling_mean", "rolling_std", "shift",
] as const;
/** V11 §19.2 analysis_v1 profile: hard upper bounds of one attempt. */
export const AI_NATIVE_ANALYSIS_LIMITS = Object.freeze({
  cpuMs: 30_000,
  wallMs: 60_000,
  memoryBytes: 536_870_912,
  outputBytes: 16_777_216,
  barsPageDefault: 512,
  barsPageMax: 2_048,
  scanBarsMax: 8_192,
  eventsMax: 2_048,
  inlineRowsMax: 2_000,
  inlineBytesMax: 262_144,
  tailChars: 8_192,
});

const AnalysisNameSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
const BindingUtcMsSchema = z.number().int().nonnegative().max(MAX_SAFE);

/** `[start_inclusive_utc_ms, end_exclusive_utc_ms)`, UTC (the selection of a binding, V11 §15.4). */
export const AiNativeUtcRangeSchema = z.object({
  start_inclusive_utc_ms: BindingUtcMsSchema,
  end_exclusive_utc_ms: BindingUtcMsSchema,
}).strict().superRefine((value, context) => {
  if (value.end_exclusive_utc_ms <= value.start_inclusive_utc_ms) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["end_exclusive_utc_ms"], message: "a range ends after it starts" });
  }
});

/** Missing bars inside a range; never filled (V11 §15.4 excluded gaps). */
export const AiNativeBarGapSchema = z.object({
  start_inclusive_utc_ms: BindingUtcMsSchema,
  end_exclusive_utc_ms: BindingUtcMsSchema,
  missing_bars: z.number().int().min(1).max(10_000_000),
}).strict();

/** One OHLCV bar; prices and volume stay the decimal strings the source published. */
export const AiNativeBarSchema = z.object({
  t_open_utc_ms: BindingUtcMsSchema,
  open: AiNativeDecimalStringSchema,
  high: AiNativeDecimalStringSchema,
  low: AiNativeDecimalStringSchema,
  close: AiNativeDecimalStringSchema,
  volume: AiNativeDecimalStringSchema,
  source_kind: AiNativeMarketSourceKindSchema,
}).strict();

export const AiNativeMarketAvailabilitySchema = z.object({
  state: z.enum(["AVAILABLE", "PARTIAL", "UNAVAILABLE", "NOT_AVAILABLE_IN_PROCESS"]),
  first_available_utc_ms: BindingUtcMsSchema.nullable(),
  last_available_utc_ms: BindingUtcMsSchema.nullable(),
  expected_bars: z.number().int().nonnegative().max(10_000_000),
  gaps_known: z.boolean(),
  gaps: z.array(AiNativeBarGapSchema).max(256),
  reason_code: AiNativeReasonCodeSchema.nullable(),
}).strict();

/**
 * DX-92: a persisted market context binding. `snapshot` names what the bars
 * come from (`fixture-600 · seed 20261008`, a venue endpoint, a dataset id) and
 * its digest when one exists; `resolver` lists the operations used to resolve
 * it; `acl` is the workspace and the actor who resolved it.
 */
export const AiNativeMarketBindingSchema = z.object({
  schema_version: z.literal("ai_native.market_binding.v1"),
  binding_ref: AiNativeMarketBindingIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  source_kind: AiNativeMarketSourceKindSchema,
  venue: AiNativeMarketVenueSchema.nullable(),
  dataset_id: AiNativeDatasetIdSchema.nullable(),
  symbol: AiNativeMarketSymbolSchema,
  timeframe: AiNativeMarketTimeframeSchema,
  interval_ms: z.number().int().min(60_000).max(86_400_000),
  range: AiNativeUtcRangeSchema,
  clock: z.literal("UTC"),
  cutoff_utc_ms: BindingUtcMsSchema.nullable(),
  selection_label: z.string().min(1).max(120).nullable(),
  snapshot: z.object({ ref: z.string().min(1).max(200), digest: AiNativeDigestSchema.nullable() }).strict(),
  availability: AiNativeMarketAvailabilitySchema,
  resolver: z.object({ operation_ids: z.array(z.string().regex(/^[a-zA-Z][A-Za-z0-9]{2,120}$/)).min(1).max(8) }).strict(),
  acl: z.object({ workspace_id: AiNativeWorkspaceIdSchema, actor_user_id: z.string().min(1).max(256) }).strict(),
  resolved_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeMarketResolveRequestSchema = z.object({
  source_kind: AiNativeMarketSourceKindSchema,
  venue: AiNativeMarketVenueSchema.optional(),
  dataset_id: AiNativeDatasetIdSchema.optional(),
  symbol: AiNativeMarketSymbolSchema,
  timeframe: AiNativeMarketTimeframeSchema,
  range: AiNativeUtcRangeSchema,
  cutoff_utc_ms: BindingUtcMsSchema.optional(),
  selection_label: z.string().min(1).max(120).optional(),
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict().superRefine((value, context) => {
  if ((value.source_kind === "VENUE") !== (value.venue !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["venue"], message: "a VENUE binding names its venue and only it does" });
  }
  if ((value.source_kind === "DATASET") !== (value.dataset_id !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["dataset_id"], message: "a DATASET binding names its dataset and only it does" });
  }
});

/** DX-93: one bounded page of bars (≤ 2 048, default 512); a page with a next cursor or a gap is PARTIAL. */
export const AiNativeBarsPageSchema = z.object({
  schema_version: z.literal("ai_native.bars_page.v1"),
  binding_ref: AiNativeMarketBindingIdSchema,
  source_kind: AiNativeMarketSourceKindSchema,
  symbol: AiNativeMarketSymbolSchema,
  timeframe: AiNativeMarketTimeframeSchema,
  interval_ms: z.number().int().min(60_000).max(86_400_000),
  range: AiNativeUtcRangeSchema,
  cursor: AiNativeBarsCursorSchema.nullable(),
  bars: z.array(AiNativeBarSchema).max(2_048),
  coverage: AiNativeCoverageSchema,
  next_cursor: AiNativeBarsCursorSchema.nullable(),
  sampling: AiNativeBarsSamplingSchema,
  gaps: z.array(AiNativeBarGapSchema).max(256),
  reason_code: AiNativeReasonCodeSchema.nullable(),
  as_of_utc_ms: UtcMsSchema,
  etag: z.string().min(1).max(160),
}).strict().superRefine((value, context) => {
  if (value.coverage === "COMPLETE" && (value.next_cursor !== null || value.gaps.length > 0)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["coverage"], message: "a continued or gapped page is never COMPLETE" });
  }
});

export const AiNativeEpisodePredicateSchema = z.object({
  feature: AiNativeCandleFeatureSchema,
  op: AiNativePredicateOpSchema,
  value: AiNativeDecimalStringSchema,
  /* S3-C1 note adopted: `window` is the only parameter episodes.v1 reads, so no other key is accepted (never silently ignored). */
  params: z.object({ window: z.union([z.string().regex(/^[0-9]{1,3}$/), z.number().int().min(2).max(512)]).optional() }).strict().optional(),
}).strict();

/** V11 §15.4 predicate + scan scope; `labels_allowed` is a wish the server may narrow (causal authoring, cutoff). */
export const AiNativeEpisodeRequestSchema = z.object({
  predicate: AiNativeEpisodePredicateSchema,
  scan: z.object({
    binding_ref: AiNativeMarketBindingIdSchema,
    cursor_from: AiNativeBarsCursorSchema.optional(),
    max_bars: z.number().int().min(1).max(8_192).optional(),
  }).strict(),
  overlap_policy: AiNativeOverlapPolicySchema.default("NON_OVERLAPPING_FIRST_WINS"),
  horizon_bars: z.number().int().min(1).max(512).optional(),
  labels_allowed: z.boolean().default(false),
  /** When named, the scan is persisted as an `EPISODES` analysis of that session and counts toward its allowance. */
  session_id: AiNativeSessionIdSchema.optional(),
  idempotency_key: AiNativeIdempotencyKeySchema.optional(),
  /* S11-F2 (A 3.4): `Find counterexamples` names the finished analysis whose predicate it negates; the server re-checks the
     `analysis.find_counterexamples` gate on that analysis (same session, terminal, negated predicate, same binding = the session's market pin). */
  counter_of_analysis_id: AiNativeAnalysisIdSchema.optional(),
}).strict();

export const AiNativeEpisodeForwardSchema = z.object({
  horizon_bars: z.number().int().min(1).max(512),
  price_definition: z.literal("CLOSE_TO_CLOSE"),
  return: AiNativeDecimalStringSchema.nullable(),
  label_available: z.boolean(),
}).strict().superRefine((value, context) => {
  if (value.label_available !== (value.return !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["return"], message: "a return exists exactly when its label is available" });
  }
});

export const AiNativeEpisodeEventSchema = z.object({
  t_utc_ms: BindingUtcMsSchema,
  /** Bar ordinal inside the binding range: (t - range start) / interval. */
  index: z.number().int().nonnegative().max(10_000_000),
  feature_value: AiNativeDecimalStringSchema,
  forward: AiNativeEpisodeForwardSchema.optional(),
}).strict();

export const AiNativeEpisodeCountsSchema = z.object({
  candidate: AnalysisCountSchema,
  matched: AnalysisCountSchema,
  eligible: AnalysisCountSchema,
  labeled: AnalysisCountSchema,
  censored: AnalysisCountSchema,
  overlap_dropped: AnalysisCountSchema,
}).strict().superRefine((value, context) => {
  if (value.matched > value.candidate || value.eligible !== value.matched - value.overlap_dropped
    || value.censored > value.eligible || value.labeled > value.eligible - value.censored) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "matched ≤ candidate, eligible = matched - overlap_dropped, censored ≤ eligible, labeled ≤ eligible - censored" });
  }
});

/** V11 §15.4 return set of one scan (episodes.v1). Censored events are counted, never shown as a zero return. */
export const AiNativeEpisodeSetSchema = z.object({
  schema_version: z.literal("ai_native.episode_set.v1"),
  binding_ref: AiNativeMarketBindingIdSchema,
  definition_version: z.literal("episodes.v1"),
  predicate: AiNativeEpisodePredicateSchema,
  overlap_policy: AiNativeOverlapPolicySchema,
  horizon_bars: z.number().int().min(1).max(512).nullable(),
  labels_allowed: z.boolean(),
  counts: AiNativeEpisodeCountsSchema,
  scanned_range: z.object({
    start_inclusive_utc_ms: BindingUtcMsSchema,
    end_exclusive_utc_ms: BindingUtcMsSchema,
    bars_scanned: z.number().int().nonnegative().max(8_192),
  }).strict(),
  excluded_gaps: z.array(AiNativeBarGapSchema).max(256),
  events: z.array(AiNativeEpisodeEventSchema).max(2_048),
  coverage: AiNativeCoverageSchema,
  next_cursor: AiNativeBarsCursorSchema.nullable(),
  analysis_id: AiNativeAnalysisIdSchema.nullable(),
  as_of_utc_ms: UtcMsSchema,
}).strict().superRefine((value, context) => {
  if (value.coverage === "COMPLETE" && (value.next_cursor !== null || value.excluded_gaps.length > 0)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["coverage"], message: "a continued or gapped scan is never COMPLETE" });
  }
  if (value.events.length !== value.counts.eligible) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["events"], message: "every eligible event is listed" });
  }
});

/** One attempt's budget; each bound is capped by the analysis_v1 profile (V11 §19.2). */
export const AiNativeAnalysisBudgetSchema = z.object({
  cpu_ms: z.number().int().min(1).max(30_000),
  wall_ms: z.number().int().min(1).max(60_000),
  memory_bytes: z.number().int().min(1_048_576).max(536_870_912),
  output_bytes: z.number().int().min(1).max(16_777_216),
}).strict();

const FormulaSeriesSchema = z.record(AnalysisNameSchema, z.array(AiNativeDecimalStringSchema).max(8_192))
  .refine((value) => Object.keys(value).length <= 16, "at most 16 series");
const FormulaScalarsSchema = z.record(AnalysisNameSchema, AiNativeDecimalStringSchema)
  .refine((value) => Object.keys(value).length <= 32, "at most 32 scalars");

/**
 * Inputs of a job (V11 §15.2): the binding and the scan it will read (the
 * bars are fetched and digested at dispatch), plus named series / scalars for
 * FORMULA. When a FORMULA names a binding, the bar columns are also available
 * as the series `open`, `high`, `low`, `close`, `volume`.
 */
export const AiNativeAnalysisInputsSchema = z.object({
  binding_ref: AiNativeMarketBindingIdSchema.nullable(),
  cursor_from: AiNativeBarsCursorSchema.nullable(),
  max_bars: z.number().int().min(1).max(8_192).nullable(),
  series: FormulaSeriesSchema,
  scalars: FormulaScalarsSchema,
}).strict();

const SpecCommon = {
  question: z.string().min(1).max(2_000),
  inputs: AiNativeAnalysisInputsSchema,
  budget: AiNativeAnalysisBudgetSchema,
  seed: z.number().int().nonnegative().max(INT32).nullable(),
  cutoff_utc_ms: BindingUtcMsSchema.nullable(),
  /** A wish: the server sets the effective value false for causal authoring tasks and for horizons past the cutoff. */
  labels_allowed: z.boolean(),
};

export const AiNativeCandleFeaturesParametersSchema = z.object({
  features: z.array(AiNativeCandleFeatureSchema).min(1).max(AI_NATIVE_CANDLE_FEATURES.length)
    .refine((items) => new Set(items).size === items.length, "features must be distinct"),
  window: z.number().int().min(2).max(512),
  events: z.array(z.object({
    name: AnalysisNameSchema,
    feature: AiNativeCandleFeatureSchema,
    op: AiNativePredicateOpSchema,
    value: AiNativeDecimalStringSchema,
  }).strict()).max(8),
}).strict();

export const AiNativeEpisodesParametersSchema = z.object({
  predicate: AiNativeEpisodePredicateSchema,
  overlap_policy: AiNativeOverlapPolicySchema,
  horizon_bars: z.number().int().min(1).max(512).nullable(),
}).strict();

export const AiNativeEventStudyParametersSchema = z.object({
  predicate: AiNativeEpisodePredicateSchema,
  overlap_policy: AiNativeOverlapPolicySchema,
  horizon_bars: z.number().int().min(1).max(512),
  pre_bars: z.number().int().min(0).max(512),
  price_definition: z.literal("CLOSE_TO_CLOSE"),
}).strict();

export const AiNativeFormulaParametersSchema = z.object({
  expression: z.string().min(1).max(2_000),
  output_name: AnalysisNameSchema,
}).strict();

const CandleFeaturesSpecSchema = z.object({
  ...SpecCommon,
  kind: z.literal("CANDLE_FEATURES"),
  definition_version: z.literal("candle_features.v1"),
  parameters: AiNativeCandleFeaturesParametersSchema,
}).strict();
const EpisodesSpecSchema = z.object({
  ...SpecCommon,
  kind: z.literal("EPISODES"),
  definition_version: z.literal("episodes.v1"),
  parameters: AiNativeEpisodesParametersSchema,
}).strict();
const EventStudySpecSchema = z.object({
  ...SpecCommon,
  kind: z.literal("EVENT_STUDY"),
  definition_version: z.literal("event_study.v1"),
  parameters: AiNativeEventStudyParametersSchema,
}).strict();
const FormulaSpecSchema = z.object({
  ...SpecCommon,
  kind: z.literal("FORMULA"),
  definition_version: z.literal("formula.v1"),
  parameters: AiNativeFormulaParametersSchema,
}).strict();

/**
 * V11 §11.5 `AnalysisSpec` for the four declared kinds (DX-91). V11 §11.4
 * minimum binding: a candle kind needs a binding (data snapshot, range,
 * clock, selection, cutoff); FORMULA needs none and never a registered alpha.
 */
export const AiNativeAnalysisSpecSchema = z.discriminatedUnion("kind", [
  CandleFeaturesSpecSchema,
  EpisodesSpecSchema,
  EventStudySpecSchema,
  FormulaSpecSchema,
]).superRefine((value, context) => {
  if (value.kind !== "FORMULA" && value.inputs.binding_ref === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["inputs", "binding_ref"], message: "a candle analysis needs a market binding" });
  }
  if (value.kind !== "FORMULA" && (Object.keys(value.inputs.series).length > 0 || Object.keys(value.inputs.scalars).length > 0)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["inputs"], message: "named series and scalars belong to FORMULA" });
  }
});

export const AiNativeAnalysisReproducibilitySchema = z.object({
  worker_package: z.string().min(1).max(64),
  worker_version: z.string().min(1).max(64),
  worker_digest: AiNativeDigestSchema,
  job_digest: AiNativeDigestSchema,
  code_digest: AiNativeDigestSchema,
  definitions_version: z.string().min(1).max(64),
  seed: z.number().int().nonnegative().max(INT32).nullable(),
  python_version: z.string().min(1).max(64),
  numpy: z.string().min(1).max(64).nullable(),
}).strict();

export const AiNativeAnalysisTransitionSchema = z.object({
  status: AiNativeAnalysisStatusSchema,
  at_utc_ms: UtcMsSchema,
  reason_code: AiNativeReasonCodeSchema.nullable(),
}).strict();

/** One attempt: a rerun is a new attempt and never replaces an old one's artifacts (DX-94). */
/**
 * S3-B1-F1: how each limit was enforced on the worker host for one attempt
 * (`rlimit_as`, `rlimit_cpu`, `wall_alarm`, `network`, `container`, …), as the
 * worker reported it in its result. Null for an in-process attempt, a
 * control-side terminal state and attempts ingested before B1-F1.
 */
export const AiNativeAnalysisEnforcementSchema = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/), z.enum(["ENFORCED", "BEST_EFFORT", "NOT_ENFORCED", "NOT_APPLICABLE"]))
  .refine((value) => Object.keys(value).length <= 16, "at most 16 limits");

export const AiNativeAnalysisAttemptSchema = z.object({
  attempt_id: AiNativeAnalysisAttemptIdSchema,
  ordinal: z.number().int().min(1).max(1_000),
  runner: z.enum(["WORKER", "IN_PROCESS_TS"]),
  status: AiNativeAnalysisStatusSchema,
  terminal_reason: AiNativeReasonCodeSchema.nullable(),
  queue_position: z.number().int().min(1).max(10_000).nullable(),
  reservation_ref: AiNativeReservationIdSchema.nullable(),
  transitions: z.array(AiNativeAnalysisTransitionSchema).min(1).max(32),
  stdout_tail: z.string().max(8_192).nullable(),
  stderr_tail: z.string().max(8_192).nullable(),
  usage: AiNativeAnalysisUsageSchema.nullable(),
  reproducibility: AiNativeAnalysisReproducibilitySchema.nullable(),
  coverage: z.object({
    state: AiNativeCoverageSchema,
    bars_scanned: AnalysisCountSchema.nullable(),
    next_cursor: AiNativeBarsCursorSchema.nullable(),
  }).strict().nullable(),
  bars_digest: AiNativeDigestSchema.nullable(),
  /* S3-B1-F1: the worker's limit enforcement for this attempt; absent or null when not reported. */
  enforcement: AiNativeAnalysisEnforcementSchema.nullable().optional(),
  created_at_utc_ms: UtcMsSchema,
  started_at_utc_ms: UtcMsSchema.nullable(),
  ended_at_utc_ms: UtcMsSchema.nullable(),
}).strict();

const ArtifactCellSchema = z.union([z.string().max(4_096), z.number().int().min(-MAX_SAFE).max(MAX_SAFE), z.boolean(), z.null()]);
/** One artifact row: strings (decimals stay strings), integers, booleans or null; at most 64 columns. */
export const AiNativeArtifactRowSchema = z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/), ArtifactCellSchema)
  .refine((value) => Object.keys(value).length <= 64, "at most 64 columns");

/** V11 §10.2 artifact manifest: READY only after the bytes are hashed and finalized; NOT_PERSISTED is typed. */
/**
 * S3-B1-F1: the one row of a PLOT_SPEC artifact (`schema_version`
 * `ai_native.artifact.plot_spec.v1`), mirroring what the worker writes
 * (`run_job.py`, EVENT_STUDY `mean_path_plot`). It is declarative only: it
 * names the sibling SERIES / TABLE artifact of the same attempt that holds
 * the data (`data_ref` = its artifact_key) and the columns to plot; it never
 * carries values, HTML or script. `rule_x` draws a vertical reference rule at
 * that x (the event bar, 0); `null_policy: "gap"` leaves a null y as a gap,
 * never 0. When the data artifact is NOT_PERSISTED the plot has no data.
 */
export const AiNativePlotSpecRowSchema = z.object({
  spec_version: z.literal("ai_native.plot.v1"),
  mark: z.enum(["line"]),
  data_ref: AnalysisNameSchema,
  x_field: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/),
  x_title: z.string().min(1).max(200),
  y_field: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/),
  y_title: z.string().min(1).max(200),
  rule_x: z.number().int().min(-512).max(512).nullable().optional(),
  null_policy: z.enum(["gap"]),
  title: z.string().min(1).max(200),
}).strict();
export const AI_NATIVE_PLOT_SPEC_SCHEMA_VERSION = "ai_native.artifact.plot_spec.v1" as const;

export const AiNativeArtifactManifestSchema = z.object({
  artifact_id: AiNativeArtifactIdSchema,
  attempt_id: AiNativeAnalysisAttemptIdSchema,
  artifact_key: AnalysisNameSchema,
  kind: AiNativeArtifactKindSchema,
  schema_version: z.string().regex(/^[a-z][a-z0-9_.]{2,63}$/),
  title: z.string().min(1).max(200),
  state: AiNativeArtifactStateSchema,
  columns: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/)).max(64).nullable(),
  rows_count: AnalysisCountSchema.nullable(),
  digest: AiNativeDigestSchema.nullable(),
  size_bytes: AnalysisCountSchema.nullable(),
  inline_rows: z.array(AiNativeArtifactRowSchema).max(2_000).nullable(),
  next_cursor: z.string().min(1).max(512).nullable(),
  coverage: AiNativeCoverageSchema,
  truncated: z.boolean(),
  not_persisted_reason: AiNativeReasonCodeSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
  // S11-B3 (F14-01, migration 160): additive optional; absent when the worker did not count (every manifest written before S11).
  /** Rows the output cap cut from this artifact (STAGED: rows not in the file; truncated INLINE: rows past the inline prefix). */
  rows_dropped: AnalysisCountSchema.optional(),
}).strict().superRefine((value, context) => {
  /* S11-B3 (F14-01): the migration 160 CHECK — never on NOT_PERSISTED; a count above zero only on a truncated artifact. */
  if (value.rows_dropped !== undefined && (value.state === "NOT_PERSISTED" || (value.rows_dropped > 0 && !value.truncated))) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["rows_dropped"], message: "rows_dropped is never on NOT_PERSISTED and above zero only when truncated" });
  }
  if ((value.state === "NOT_PERSISTED") !== (value.not_persisted_reason !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["not_persisted_reason"], message: "NOT_PERSISTED exactly when a reason is given" });
  }
  if (value.state === "NOT_PERSISTED" && (value.digest !== null || value.inline_rows !== null || value.next_cursor !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["state"], message: "a NOT_PERSISTED artifact has no digest, rows or cursor" });
  }
  if (value.truncated && value.coverage === "COMPLETE") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["coverage"], message: "a truncated artifact is never COMPLETE" });
  }
  /* S3-B1-F1: a persisted PLOT_SPEC carries exactly the typed declarative row(s). */
  if (value.kind === "PLOT_SPEC" && value.inline_rows !== null
    && !value.inline_rows.every((row) => AiNativePlotSpecRowSchema.safeParse(row).success)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["inline_rows"], message: "PLOT_SPEC rows follow AiNativePlotSpecRow" });
  }
});

/** DX-94 `GET analyses/{aid}`: spec, attempts (old ones kept), artifact manifests of every attempt, usage vs estimate. */
export const AiNativeAnalysisSchema = z.object({
  schema_version: z.literal("ai_native.analysis.v1"),
  analysis_id: AiNativeAnalysisIdSchema,
  workspace_id: AiNativeWorkspaceIdSchema,
  session_id: AiNativeSessionIdSchema,
  task_id: AiNativeTaskIdSchema.nullable(),
  origin: z.enum(["USER", "AGENT", "APPROVAL"]),
  spec: AiNativeAnalysisSpecSchema,
  spec_digest: AiNativeDigestSchema,
  code: z.object({
    definition_version: z.string().min(1).max(64),
    digest: AiNativeDigestSchema,
    image: z.string().min(1).max(120),
    /* S3-B1-F1: the canonical JSON the job carried as its code (kind + definition_version + parameters); sha256 of it is `digest`. */
    rendered: z.string().min(1).max(16_384).optional(),
  }).strict(),
  source_kind: AiNativeEvidenceSourceKindSchema,
  labels_allowed: z.boolean(),
  status: AiNativeAnalysisStatusSchema,
  attempts: z.array(AiNativeAnalysisAttemptSchema).min(1).max(50),
  artifacts: z.array(AiNativeArtifactManifestSchema).max(256),
  estimate: AiNativeAnalysisEstimateSchema,
  usage: AiNativeAnalysisUsageSchema.nullable(),
  coverage: AiNativeCoverageSchema.nullable(),
  episode_set: AiNativeEpisodeSetSchema.nullable(),
  /** Rows cursor of the latest attempt's first artifact with persisted rows beyond its inline rows (`GET analyses/{aid}/rows`). */
  cursor: z.string().min(1).max(512).nullable(),
  created_at_utc_ms: UtcMsSchema,
  updated_at_utc_ms: UtcMsSchema,
  etag: z.string().min(1).max(160),
  /**
   * S11-K4 (F2 leftover, DX-304): the per-analysis affordances — `analysis.find_counterexamples` on THIS analysis
   * against the session's market pin (the gate the scan naming `counter_of_analysis_id` re-checks). Optional: a
   * reader of an older server sees none and offers nothing.
   */
  available_actions: z.array(AiNativeActionAffordanceSchema).max(4).optional(),
}).strict();

export const AiNativeAnalysisCreateRequestSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  spec: AiNativeAnalysisSpecSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeAnalysisRerunRequestSchema = z.object({
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();

export const AiNativeAnalysisSummarySchema = z.object({
  analysis_id: AiNativeAnalysisIdSchema,
  kind: AiNativeAnalysisKindSchema,
  question: z.string().min(1).max(2_000),
  status: AiNativeAnalysisStatusSchema,
  attempts: z.number().int().min(1).max(1_000),
  binding_ref: AiNativeMarketBindingIdSchema.nullable(),
  created_at_utc_ms: UtcMsSchema,
  updated_at_utc_ms: UtcMsSchema,
}).strict();

export const AiNativeAnalysisListPageSchema = z.object({
  schema_version: z.literal("ai_native.analysis_list.v1"),
  session_id: AiNativeSessionIdSchema,
  items: z.array(AiNativeAnalysisSummarySchema).max(50),
  as_of_utc_ms: UtcMsSchema,
  complete: z.boolean(),
  continuation: z.string().min(1).max(512).nullable(),
  etag: z.string().min(1).max(160),
}).strict().superRefine((value, context) => {
  if (value.complete && value.continuation !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["complete"], message: "a continued page is never complete" });
  }
});

/** Persisted rows beyond the inline rows of one READY artifact (spec 02 `Next page`). */
export const AiNativeArtifactRowsPageSchema = z.object({
  schema_version: z.literal("ai_native.artifact_rows.v1"),
  analysis_id: AiNativeAnalysisIdSchema,
  artifact_id: AiNativeArtifactIdSchema,
  offset: AnalysisCountSchema,
  rows: z.array(AiNativeArtifactRowSchema).max(2_000),
  rows_count: AnalysisCountSchema,
  next_cursor: z.string().min(1).max(512).nullable(),
  coverage: AiNativeCoverageSchema,
  etag: z.string().min(1).max(160),
}).strict();

/**
 * V11 §11.6 error envelope of the analysis routes: the module envelope plus
 * typed `details` (queue position and retry time on 503, the available range
 * on 409 MARKET_RANGE_UNAVAILABLE, the approval interaction on 409
 * ANALYSIS_ALLOWANCE_EXHAUSTED). Never a database text or a path.
 */
export const AiNativeAnalysisErrorSchema = z.object({
  error: z.object({ code: z.string().min(1).max(160), message: z.string().min(1).max(1_024) }).strict(),
  request_id: z.string().min(1).max(128),
  details: z.object({
    queue_position: z.number().int().min(1).max(10_000).optional(),
    retry_after_ms: z.number().int().nonnegative().max(86_400_000).optional(),
    available_range: AiNativeUtcRangeSchema.nullable().optional(),
    interaction_id: AiNativeInteractionIdSchema.nullable().optional(),
    next_action_id: z.enum(["conversation.send", "interactions.reply", "analysis.rescope"]).optional(),
    estimate: AiNativeAnalysisEstimateSchema.optional(),
    /* S11-B4 (BR-112): the facts of a 409 AI_NATIVE_ANALYSIS_CUTOFF_REFUSED (a causal task asked past its cutoff). */
    cutoff: z.object({
      rule: z.literal("T_OPEN_PLUS_INTERVAL_LE_CUTOFF"),
      task_kind: AiNativeTaskKindSchema,
      scope_mode: z.literal("CAUSAL"),
      scope_id: z.string().length(24).regex(/^esc_[a-z2-7]{20}$/).nullable(),
      binding_ref: AiNativeMarketBindingIdSchema,
      cutoff_utc_ms: UtcMsSchema,
      interval_ms: z.number().int().min(60_000).max(86_400_000),
      requested_end_utc_ms: UtcMsSchema.nullable(),
      requested_cutoff_utc_ms: UtcMsSchema.nullable(),
    }).strict().optional(),
  }).strict().optional(),
}).strict();

/** `POST /market-context/resolve`. */
export const AiNativeMarketContextResolveV1RequestSchema = AiNativeMarketResolveRequestSchema;
export const AiNativeMarketContextResolveV1ResponseSchema = AiNativeMarketBindingSchema;
/** `GET /market-context/{binding_ref}` takes no query. */
export const AiNativeMarketContextGetV1RequestSchema = z.object({}).strict();
export const AiNativeMarketContextGetV1ResponseSchema = AiNativeMarketBindingSchema;
/** `GET /market-context/{binding_ref}/bars` query. */
export const AiNativeMarketContextBarsV1RequestSchema = z.object({
  cursor: AiNativeBarsCursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(2_048).default(512),
}).strict();
export const AiNativeMarketContextBarsV1ResponseSchema = AiNativeBarsPageSchema;
/** `POST /market-context/{binding_ref}/episodes`. */
export const AiNativeMarketContextEpisodesV1RequestSchema = AiNativeEpisodeRequestSchema;
export const AiNativeMarketContextEpisodesV1ResponseSchema = AiNativeEpisodeSetSchema;
/** `POST /analyses`. */
export const AiNativeAnalysisCreateV1RequestSchema = AiNativeAnalysisCreateRequestSchema;
export const AiNativeAnalysisCreateV1ResponseSchema = AiNativeAnalysisSchema;
/** `GET /analyses/{analysis_id}` takes no query. */
export const AiNativeAnalysisGetV1RequestSchema = z.object({}).strict();
export const AiNativeAnalysisGetV1ResponseSchema = AiNativeAnalysisSchema;
/** `GET /analyses?session_id=` query. */
export const AiNativeAnalysisListV1RequestSchema = z.object({
  session_id: AiNativeSessionIdSchema,
  cursor: z.string().min(1).max(512).optional(),
}).strict();
export const AiNativeAnalysisListV1ResponseSchema = AiNativeAnalysisListPageSchema;
/** `POST /analyses/{analysis_id}/attempts` (Rerun · same binding). */
export const AiNativeAnalysisRerunV1RequestSchema = AiNativeAnalysisRerunRequestSchema;
export const AiNativeAnalysisRerunV1ResponseSchema = AiNativeAnalysisSchema;
/** `GET /analyses/{analysis_id}/rows?cursor=`. */
export const AiNativeAnalysisRowsV1RequestSchema = z.object({ cursor: z.string().min(1).max(512) }).strict();
export const AiNativeAnalysisRowsV1ResponseSchema = AiNativeArtifactRowsPageSchema;

/*
 * S10-B1 (BR-43, DX-294): `POST /analyses/{analysis_id}/attempts/{attempt_ordinal}/cancel`.
 * Naturally idempotent (no key): a second cancel of a CANCELLED attempt answers
 * ALREADY_CANCELLED; any other terminal state is 409 ANALYSIS_ATTEMPT_TERMINAL.
 * CANCELLED = the control side wrote the terminal row (a QUEUED attempt);
 * CANCEL_REQUESTED = the runner sent SIGTERM and the attempt ends through the
 * worker's CANCELLED path (re-read with the ETag or wait for ANALYSIS_CHANGED).
 */
export const AiNativeAnalysisAttemptOrdinalSchema = z.coerce.number().int().min(1).max(1_000);
export const AiNativeAnalysisCancelRequestSchema = z.object({}).strict();
export const AiNativeAnalysisCancelResultSchema = z.object({
  schema_version: z.literal("ai_native.analysis_cancel.v1"),
  analysis_id: AiNativeAnalysisIdSchema,
  attempt_id: AiNativeAnalysisAttemptIdSchema,
  attempt_ordinal: z.number().int().min(1).max(1_000),
  outcome: z.enum(["CANCELLED", "CANCEL_REQUESTED", "ALREADY_CANCELLED"]),
  replayed: z.boolean(),
  analysis: AiNativeAnalysisSchema,
}).strict();
export const AiNativeAnalysisCancelV1RequestSchema = AiNativeAnalysisCancelRequestSchema;
export const AiNativeAnalysisCancelV1ResponseSchema = AiNativeAnalysisCancelResultSchema;

/*
 * S10-B1 (BR-78, DX-S10-B1-6): `POST /sessions/{session_id}/view-contexts/{view_context_id}/selection`
 * behind FEATURE_AI_NATIVE_CONTEXT_V1. The user's own selection call writes one
 * append-only row (a selection equal to the current one writes nothing and
 * answers `replayed: true`); both null clears it. The snapshot of that view
 * context then selects it when its query names none; the agent reads the
 * session's newest selection as UI_SELECTION refs (scope only).
 */
export const AiNativeViewSelectionRequestSchema = z.object({
  experiment_id: AiNativeExperimentIdSchema.nullable(),
  node_id: AiNativePlanNodeIdSchema.nullable(),
}).strict().refine((value) => value.node_id === null || value.experiment_id !== null, "a node is selected inside an experiment");
/** `selection_id` null and `seq` 0: nothing is stored for the view context (a clear of an empty one writes nothing). */
export const AiNativeViewSelectionSchema = z.object({
  schema_version: z.literal("ai_native.view_selection.v1"),
  selection_id: AiNativeViewSelectionIdSchema.nullable(),
  session_id: AiNativeSessionIdSchema,
  view_context_id: AiNativeViewContextIdSchema,
  seq: z.number().int().min(0).max(INT32),
  experiment_id: AiNativeExperimentIdSchema.nullable(),
  node_id: AiNativePlanNodeIdSchema.nullable(),
  selected_at_utc_ms: UtcMsSchema.nullable(),
  replayed: z.boolean(),
}).strict().refine((value) => (value.selection_id === null) === (value.seq === 0) && (value.selection_id === null) === (value.selected_at_utc_ms === null),
  "an absent selection has no id, seq 0 and no time");
export const AiNativeViewSelectionSetV1RequestSchema = AiNativeViewSelectionRequestSchema;
export const AiNativeViewSelectionSetV1ResponseSchema = AiNativeViewSelectionSchema;

export type AiNativeMarketSourceKind = z.infer<typeof AiNativeMarketSourceKindSchema>;
export type AiNativeMarketTimeframe = z.infer<typeof AiNativeMarketTimeframeSchema>;
export type AiNativeCandleFeature = z.infer<typeof AiNativeCandleFeatureSchema>;
export type AiNativePredicateOp = z.infer<typeof AiNativePredicateOpSchema>;
export type AiNativeOverlapPolicy = z.infer<typeof AiNativeOverlapPolicySchema>;
export type AiNativeUtcRange = z.infer<typeof AiNativeUtcRangeSchema>;
export type AiNativeBarGap = z.infer<typeof AiNativeBarGapSchema>;
export type AiNativeBar = z.infer<typeof AiNativeBarSchema>;
export type AiNativeMarketAvailability = z.infer<typeof AiNativeMarketAvailabilitySchema>;
export type AiNativeMarketBinding = z.infer<typeof AiNativeMarketBindingSchema>;
export type AiNativeMarketResolveRequest = z.infer<typeof AiNativeMarketResolveRequestSchema>;
export type AiNativeBarsPage = z.infer<typeof AiNativeBarsPageSchema>;
export type AiNativeEpisodePredicate = z.infer<typeof AiNativeEpisodePredicateSchema>;
export type AiNativeEpisodeRequest = z.infer<typeof AiNativeEpisodeRequestSchema>;
export type AiNativeEpisodeEvent = z.infer<typeof AiNativeEpisodeEventSchema>;
export type AiNativeEpisodeCounts = z.infer<typeof AiNativeEpisodeCountsSchema>;
export type AiNativeEpisodeSet = z.infer<typeof AiNativeEpisodeSetSchema>;
export type AiNativeAnalysisKind = z.infer<typeof AiNativeAnalysisKindSchema>;
export type AiNativeAnalysisStatus = z.infer<typeof AiNativeAnalysisStatusSchema>;
export type AiNativeArtifactKind = z.infer<typeof AiNativeArtifactKindSchema>;
export type AiNativeArtifactState = z.infer<typeof AiNativeArtifactStateSchema>;
export type AiNativeAnalysisBudget = z.infer<typeof AiNativeAnalysisBudgetSchema>;
export type AiNativeAnalysisInputs = z.infer<typeof AiNativeAnalysisInputsSchema>;
export type AiNativeAnalysisSpec = z.infer<typeof AiNativeAnalysisSpecSchema>;
export type AiNativeAnalysisUsage = z.infer<typeof AiNativeAnalysisUsageSchema>;
export type AiNativeAnalysisEstimate = z.infer<typeof AiNativeAnalysisEstimateSchema>;
export type AiNativeAnalysisReproducibility = z.infer<typeof AiNativeAnalysisReproducibilitySchema>;
export type AiNativeAnalysisTransition = z.infer<typeof AiNativeAnalysisTransitionSchema>;
export type AiNativeAnalysisAttempt = z.infer<typeof AiNativeAnalysisAttemptSchema>;
export type AiNativeArtifactRow = z.infer<typeof AiNativeArtifactRowSchema>;
export type AiNativeArtifactManifest = z.infer<typeof AiNativeArtifactManifestSchema>;
export type AiNativeAnalysis = z.infer<typeof AiNativeAnalysisSchema>;
export type AiNativeAnalysisCreateRequest = z.infer<typeof AiNativeAnalysisCreateRequestSchema>;
export type AiNativeAnalysisSummary = z.infer<typeof AiNativeAnalysisSummarySchema>;
export type AiNativeAnalysisListPage = z.infer<typeof AiNativeAnalysisListPageSchema>;
export type AiNativeArtifactRowsPage = z.infer<typeof AiNativeArtifactRowsPageSchema>;
export type AiNativeAnalysisReceipt = z.infer<typeof AiNativeAnalysisReceiptSchema>;
export type AiNativeComputeAxis = z.infer<typeof AiNativeComputeAxisSchema>;
export type AiNativeInteractionApproval = z.infer<typeof AiNativeInteractionApprovalSchema>;
export type AiNativeAnalysisEnforcement = z.infer<typeof AiNativeAnalysisEnforcementSchema>;
export type AiNativePlotSpecRow = z.infer<typeof AiNativePlotSpecRowSchema>;
export type AiNativeAnalysisErrorBody = z.infer<typeof AiNativeAnalysisErrorSchema>;

// ------------------------------------------- S4-B1 · authoring vocabulary types (ANX-04)

/*
 * S4 frozen contract (S4_COMMON DX-111…DX-132): the ids, effect classes,
 * action ids, affordance reasons, error codes, cards, snapshot axes and the
 * `AUTHORING_CHANGED` invalidation reason above are shared by the drafts API
 * (`drafts/drafts.contract.ts`, S4-B1) and the preview / validation /
 * registration API (`authoring/authoring.contract.ts`, S4-B2).
 */
export type AiNativeProposalState = z.infer<typeof AiNativeProposalStateSchema>;
export type AiNativeProposalAxisState = z.infer<typeof AiNativeProposalAxisStateSchema>;
export type AiNativeProposalAxis = z.infer<typeof AiNativeProposalAxisSchema>;
export type AiNativeDraftValidationAxis = z.infer<typeof AiNativeDraftValidationAxisSchema>;
export type AiNativeDraftAxis = z.infer<typeof AiNativeDraftAxisSchema>;
export type AiNativePreviewAxis = z.infer<typeof AiNativePreviewAxisSchema>;
export type AiNativeSnapshotAxes = z.infer<typeof AiNativeSnapshotAxesSchema>;
export type AiNativePreviewMode = z.infer<typeof AiNativePreviewModeSchema>;
export type AiNativePreviewStatus = z.infer<typeof AiNativePreviewStatusSchema>;
export type AiNativeProposalCard = z.infer<typeof AiNativeProposalCardSchema>;
export type AiNativePreviewReceiptCard = z.infer<typeof AiNativePreviewReceiptCardSchema>;
export type AiNativeActionId = z.infer<typeof AiNativeActionIdSchema>;

// ------------------------------------------- S5-B1 · experiment vocabulary types (ANX-05)

/*
 * S5 frozen contract (S5_COMMON DX-139…DX-158): the ids, effect classes,
 * action ids, affordance reasons, error codes, the EXPERIMENT ref kind, the
 * `EXPERIMENT_PLAN` card, the widened approval / plan / node / run / evidence
 * axes, the optional `experiment` axis, the `workspace_experiment` read group
 * and the `EXPERIMENT_CHANGED` invalidation reason above are shared by the
 * experiments API (`experiments/experiments.contract.ts`, S5-B1) and the
 * dispatch / reconcile / command read (`experiments/dispatch/**`, S5-B2).
 */
export type AiNativePlanCompilationStatus = z.infer<typeof AiNativePlanCompilationStatusSchema>;
export type AiNativePlanDerived = z.infer<typeof AiNativePlanDerivedSchema>;
export type AiNativeApprovalEffective = z.infer<typeof AiNativeApprovalEffectiveSchema>;
export type AiNativeApprovalAxis = z.infer<typeof AiNativeApprovalAxisSchema>;
export type AiNativeCommandState = z.infer<typeof AiNativeCommandStateSchema>;
export type AiNativeNodeState = z.infer<typeof AiNativeNodeStateSchema>;
export type AiNativeExperimentRuntime = z.infer<typeof AiNativeExperimentRuntimeSchema>;
export type AiNativePlanAxis = z.infer<typeof AiNativePlanAxisSchema>;
export type AiNativeNodeAxis = z.infer<typeof AiNativeNodeAxisSchema>;
export type AiNativeRunAxis = z.infer<typeof AiNativeRunAxisSchema>;
export type AiNativeEvidenceAxis = z.infer<typeof AiNativeEvidenceAxisSchema>;
export type AiNativeEvidenceDetail = z.infer<typeof AiNativeEvidenceDetailSchema>; // S11-C4 (BR-34)
export type AiNativeEffortLevel = z.infer<typeof AiNativeEffortLevelSchema>; // S11-F1
export type AiNativeExperimentAxis = z.infer<typeof AiNativeExperimentAxisSchema>;
export type AiNativeFullVerificationProtocol = z.infer<typeof AiNativeFullVerificationProtocolSchema>; // A3 W2D
export type AiNativeExperimentFullVerificationAxis = z.infer<typeof AiNativeExperimentFullVerificationAxisSchema>; // A3 W2D
export type AiNativeExperimentPlanCard = z.infer<typeof AiNativeExperimentPlanCardSchema>;

// ------------------------------------------- S6-B1 · batch vocabulary types (ANX-06)

/*
 * S6 frozen contract (S6_COMMON DX-166…DX-190): the ids `ruv ctl rvk pcr rcx`,
 * the RUN_CONTROL effect class, seven action ids, ten affordance reasons, the
 * NEW_APPROVAL_BEFORE_DISPATCH requirement, the widened selected scope, run
 * and experiment axes, the EXPERIMENT attention kind and eighteen error codes
 * above are shared by the batch API (`experiments/experiments.contract.ts`,
 * S6-B1) and the dispatch side (`experiments/dispatch/**`, S6-B2).
 */
export type AiNativeSelected = z.infer<typeof AiNativeSelectedSchema>;
export type AiNativePendingAttention = z.infer<typeof AiNativePendingAttentionSchema>;
export type AiNativeExperimentTaskState = NonNullable<AiNativeExperimentAxis["task_state"]>;

// ------------------------------------------- S7-B1 · memory vocabulary types (ANX-07)

/*
 * S7 frozen contract (S7_COMMON DX-199…DX-225): the ids `rvw rel rtr cap`, the
 * ACCEPT_DECISION / EXPORT_NEW_PROVIDER effect classes, seven action ids, eight
 * affordance reasons, twenty error codes, the review state on the snapshot, the
 * `MEMORY_PROPOSAL` card, the REJECTED decision state, the record widenings and
 * the `REVIEW_CHANGED` invalidation reason above are shared by the memory API
 * (`memory/memory.contract.ts`, S7-B1) and the context / capsule API
 * (`context/context.contract.ts`, `capsules/capsules.contract.ts`, S7-B2).
 */
export type AiNativeReviewState = z.infer<typeof AiNativeReviewStateSchema>;
export type AiNativeFindingCheck = z.infer<typeof AiNativeFindingCheckSchema>;
export type AiNativeMemoryProposalCard = z.infer<typeof AiNativeMemoryProposalCardSchema>;
export type AiNativeObservationRole = z.infer<typeof AiNativeObservationRoleSchema>;
export type AiNativeValueCheck = z.infer<typeof AiNativeValueCheckSchema>;
export type AiNativeRecordRetracted = z.infer<typeof AiNativeRecordRetractedSchema>;
export type AiNativeDecisionRejected = z.infer<typeof AiNativeDecisionRejectedSchema>;
export type AiNativeDecisionProposedEffects = z.infer<typeof AiNativeDecisionProposedEffectsSchema>;
export type AiNativeExposureUnit = z.infer<typeof AiNativeExposureUnitSchema>;
/* S10-B2 */
export type AiNativeExposureFacts = z.infer<typeof AiNativeExposureFactsSchema>;
export type AiNativeRecordAccepted = z.infer<typeof AiNativeRecordAcceptedSchema>;
export type AiNativeCoreEntry = z.infer<typeof AiNativeCoreEntrySchema>;
export type AiNativeProfileCore = z.infer<typeof AiNativeProfileCoreSchema>;
export type AiNativeAttemptContext = z.infer<typeof AiNativeAttemptContextSchema>;

// ------------------------------------------- S8-B1 · provider vocabulary types (ANX-08)

/*
 * S8 frozen contract (S8_COMMON DX-233…DX-256): the ids `acx egc egr prf`,
 * three action ids, five affordance reasons, seven error codes, the
 * EGRESS_CONSENT attention kind, the PROVIDER_CHANGED / CONSENT_CHANGED
 * invalidation reasons, five consumer-side turn-failed codes, the optional
 * `provider` snapshot axis and the optional usage v2 widenings above are
 * shared by the provider API (`provider/provider.contract.ts`, S8-B1), the
 * materializer (`provider/materialize/**`, S8-B2), usage v2
 * (`usage/usage-v2.contract.ts`, S8-D1) and the frontend (S8-A1).
 */
export type AiNativeEgressClass = z.infer<typeof AiNativeEgressClassSchema>;
export type AiNativeEgressRule = z.infer<typeof AiNativeEgressRuleSchema>;
export type AiNativeProviderSelectionSource = z.infer<typeof AiNativeProviderSelectionSourceSchema>;
export type AiNativeProviderAxis = z.infer<typeof AiNativeProviderAxisSchema>;
export type AiNativeUsageCost = z.infer<typeof AiNativeUsageCostSchema>;
export type AiNativeUsageMetric = z.infer<typeof AiNativeUsageMetricSchema>;
export type AiNativeUsageMetrics = z.infer<typeof AiNativeUsageMetricsSchema>;
export type AiNativeAttemptProvider = z.infer<typeof AiNativeAttemptProviderSchema>;
export type AiNativeReceiptFacts = z.infer<typeof AiNativeReceiptFactsSchema>;
export type AiNativeCostReason = z.infer<typeof AiNativeCostReasonSchema>;

// ------------------------------------------- S10-B1 · live state and control types

export type AiNativeInvalidationSubject = z.infer<typeof AiNativeInvalidationSubjectSchema>;
export type AiNativeAnalysisCancelResult = z.infer<typeof AiNativeAnalysisCancelResultSchema>;
export type AiNativeViewSelectionRequest = z.infer<typeof AiNativeViewSelectionRequestSchema>;
export type AiNativeViewSelection = z.infer<typeof AiNativeViewSelectionSchema>;

// ------------------------------------------- S12-P2A · interaction cancel (QF-SH-13) and Loop Map summary (QF-00-07)

/**
 * `POST interactions/{interactionId}/cancel` (`aiNativeInteractionCancelV1`):
 * the person closes an AWAITING_USER card at the revision they read. No
 * answer is recorded, no default action runs and nothing is granted; the held
 * model attempt is cancelled (USER) and the task stops
 * (`INTERACTION_CANCELLED`). A stale or answered card → 409
 * AI_NATIVE_INTERACTION_SUPERSEDED; an expired one → 409
 * AI_NATIVE_INTERACTION_EXPIRED. Offered exactly when `interactions.reply`
 * is offered for the same card.
 */
export const AiNativeInteractionCancelRequestSchema = z.object({
  revision: PositiveRevisionSchema,
  idempotency_key: AiNativeIdempotencyKeySchema,
}).strict();
export const AiNativeInteractionCancelResultSchema = z.object({
  schema_version: z.literal("ai_native.interaction_cancel.v1"),
  interaction: AiNativeInteractionSchema,
  task: AiNativeTaskSchema,
  replayed: z.boolean(),
}).strict();
export const AiNativeInteractionCancelV1RequestSchema = AiNativeInteractionCancelRequestSchema;
export const AiNativeInteractionCancelV1ResponseSchema = AiNativeInteractionCancelResultSchema;

/**
 * `GET loop/summary` (`aiNativeLoopSummaryGetV1`): the Loop Map's counts of
 * the reader's own rows in a workspace (never a workspace total). A part
 * whose feature is off is null and named in `absent` (never 0). Definitions:
 * `loop/loop-summary.service.ts`.
 */
const NullableCountSchema = CountSchema.nullable();
export const AiNativeLoopSummaryPartSchema = z.enum(["jobs.analyses", "jobs.previews", "jobs.experiment_nodes", "approvals.plans_ready", "attention.experiments"]);
export const AiNativeLoopSummarySchema = z.object({
  schema_version: z.literal("ai_native.loop_summary.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  scope: z.literal("ACTOR"),
  sessions: z.object({ total: CountSchema, active: CountSchema }).strict(),
  jobs: z.object({ analyses: NullableCountSchema, previews: NullableCountSchema, experiment_nodes: NullableCountSchema, experiment_nodes_unobserved: NullableCountSchema }).strict(),
  approvals: z.object({ analysis_approvals: CountSchema, plans_ready: NullableCountSchema }).strict(),
  attention: z.object({ failed: CountSchema, expired: CountSchema, needs_action: CountSchema }).strict(),
  absent: z.array(z.object({ part: AiNativeLoopSummaryPartSchema, reason_code: z.literal("FLAG_OFF") }).strict()).max(5),
  as_of_utc_ms: UtcMsSchema,
}).strict();
export const AiNativeLoopSummaryGetV1RequestSchema = z.object({ workspace_id: AiNativeWorkspaceIdSchema.optional() }).strict();
export const AiNativeLoopSummaryGetV1ResponseSchema = AiNativeLoopSummarySchema;
export type AiNativeInteractionCancelRequest = z.infer<typeof AiNativeInteractionCancelRequestSchema>;
export type AiNativeInteractionCancelResult = z.infer<typeof AiNativeInteractionCancelResultSchema>;
export type AiNativeLoopSummary = z.infer<typeof AiNativeLoopSummarySchema>;
export type AiNativeLoopSummaryPart = z.infer<typeof AiNativeLoopSummaryPartSchema>;
// end S12-P2A

// A3-G (A3 §12.1 B4, F57) · `GET availability` (`aiNativeAvailabilityGetV1`): the runtime state of
// FEATURE_AI_NATIVE and the runtime off switch, read by the shell (sidebar, palette, Journey, deep link).
// The one AI Native route the module gate does not close: off, it says why instead of a bare 404.
export const AiNativeAvailabilityReasonSchema = z.enum(["AI_NATIVE_NOT_ENABLED", "AI_NATIVE_RUNTIME_OFF"]);
export const AiNativeAvailabilitySchema = z.object({
  schema_version: z.literal("ai_native.availability.v1"),
  feature_id: z.literal("AI_NATIVE_LOOP"),
  state: z.enum(["AVAILABLE", "UNAVAILABLE"]),
  reason_code: AiNativeAvailabilityReasonSchema.nullable(),
}).strict();
export const AiNativeAvailabilityGetV1RequestSchema = z.object({}).strict();
export const AiNativeAvailabilityGetV1ResponseSchema = AiNativeAvailabilitySchema;
export type AiNativeAvailability = z.infer<typeof AiNativeAvailabilitySchema>;

// A3-G (A3 §12.1 B1) · `GET run-origins` (`aiNativeRunOriginsGetV1`): which of a page of Research runs an AI
// Native command of the workspace admitted, its experiment, and its session when the reader owns it.
export const AI_NATIVE_RUN_ORIGINS_MAX = 50;
const RunOriginRunIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
export const AiNativeRunOriginsGetV1RequestSchema = z.object({
  /** Comma-separated, 1–50 distinct run ids (a page of the Run Library). */
  run_ids: z.string().min(1).max(AI_NATIVE_RUN_ORIGINS_MAX * 129).transform((value) => value.split(","))
    .pipe(z.array(RunOriginRunIdSchema).min(1).max(AI_NATIVE_RUN_ORIGINS_MAX).refine((ids) => new Set(ids).size === ids.length)),
  workspace_id: AiNativeWorkspaceIdSchema.optional(),
}).strict();
export const AiNativeRunOriginSchema = z.object({
  run_id: RunOriginRunIdSchema,
  /** AI_NATIVE: a REAL command of this workspace admitted the run. NO_AI_NATIVE_COMMAND: none did (it may still be discussed). */
  origin: z.enum(["AI_NATIVE", "NO_AI_NATIVE_COMMAND"]),
  experiment_id: AiNativeExperimentIdSchema.nullable(),
  command_id: AiNativeCommandIdSchema.nullable(),
  /** Set only when the reader owns the experiment's session; sessions are owner-only. */
  session_id: AiNativeSessionIdSchema.nullable(),
  /** OWNER: `session_id` opens. NOT_OWNER: another member's session (not named). NO_SESSION: the experiment has none. Null when not AI Native. */
  session_access: z.enum(["OWNER", "NOT_OWNER", "NO_SESSION"]).nullable(),
}).strict();
export const AiNativeRunOriginsSchema = z.object({
  schema_version: z.literal("ai_native.run_origins.v1"),
  workspace_id: AiNativeWorkspaceIdSchema,
  items: z.array(AiNativeRunOriginSchema).max(AI_NATIVE_RUN_ORIGINS_MAX),
}).strict();
export const AiNativeRunOriginsGetV1ResponseSchema = AiNativeRunOriginsSchema;
export type AiNativeRunOrigin = z.infer<typeof AiNativeRunOriginSchema>;
export type AiNativeRunOrigins = z.infer<typeof AiNativeRunOriginsSchema>;
// end A3-G
