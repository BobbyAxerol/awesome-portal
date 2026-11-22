/**
 * AI Native Loop — screen 04 Verify with QuantBT: the one selector of the
 * screen state, the header CTA, the stage chips, QuantBT Results, the
 * Experiment card, the Budget summary, the reads, the poll and the copy
 * (S5-A1; spec `docs/screens/04_verify_with_quantbt.md` §3–§5, §8.4
 * verbatim, §9; S5_COMMON DX-139…DX-155; lead answers Q-02, Q-06, Q-08).
 *
 * Business states, read from the server models, never from a fixture
 * switch: `cold` (no experiment), `draft` (an agent DRAFT plan: `Check plan`
 * compiles it on the reader's session), `incomplete`, `review`
 * (READY_TO_APPROVE, no approval), `intent` (approval VALID, command READY /
 * DISPATCHING, no run), `running` (the command names a run from the 202),
 * `quota` (WAITING_RESOURCE), `unknown` (OUTCOME_UNKNOWN → reconcile),
 * `rejected` (FAILED_BEFORE_ADMISSION), `expired` (the approval expired
 * before dispatch) and `mismatch` (RUN_LINK_MISMATCH, attention only).
 *
 * A run id is read only from a command the server returned (`run_id`), a
 * native status only from the progress read, an approval only from the
 * approval receipt or the experiment read. Approve, retry and reconcile each
 * carry one idempotency key per intent; nothing is shown before the server
 * answers it.
 *
 * What this file never does: mint or guess a run id, link a run by time,
 * add the four budget facts into one number, retry WAITING_RESOURCE on its
 * own, format a number or a time with a library, or name a performance
 * metric.
 */

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { iso } from "../../../research/utcMinute";
import { NOT_MODIFIED, type Fresh, type Revalidated } from "../api/aiNativeClient";
import { experimentsApi } from "../api/experimentsClient";
import { aiNativeKeys } from "../api/queryKeys";
import type {
  AiNativeApproval,
  AiNativeAuthoringSources,
  AiNativeCommandEvidenceState,
  AiNativeCommandRead,
  AiNativeCommandState,
  AiNativeCommandSummary,
  AiNativeDispatchAttempt,
  AiNativeExperimentAxis,
  AiNativeExperimentDetail,
  AiNativeExperimentListPage,
  AiNativeMarketBinding,
  AiNativePacingReceipt,
  AiNativePlanRevision,
  AiNativePreflightRefusal,
  AiNativePreviewPins,
  AiNativeProbeSpec,
  AiNativeProbeSpecInput,
  AiNativeReconcileReceipt,
  AiNativeRegistrationReceipt,
  AiNativeBatchSpec,
} from "../api/types";
import type { ChipTone } from "./axes";
import { unsupported } from "./axes";
import { pinsText } from "./drafts";

/* ------------------------------------------------------------------ copy */

export const SCREEN_TITLE = "Verify with QuantBT";
export const CTA_APPROVE = "Approve & run";
export const CTA_CHECK_PLAN = "Check plan";
/** D-7 [SUY RA]: the extra user step after an agent DRAFT plan (BR-64). */
export const CHECK_PLAN_TITLE = "experiments.prepare · compiles this plan on your session · no preflight, no run";
export const INTENT_LABEL = "202 · dispatch intent · not a run";
export const REASON_INTENT = "approved · 202 intent · not a run";
export const REASON_RUNNING = "approved · run admitted";
export const REASON_QUOTA = "approved · JIT 503 · retry after TTL";
/* [SUY RA]: the hi-fi draws no single-probe CTA line for these three. */
export const REASON_UNKNOWN = "approved · submit outcome unknown · reconcile first";
export const REASON_REJECTED = "approved · run blocked · prepare the experiment again";
/** S12-P29: a probe's revoked approval when the server's row carries no sentence; `Review remaining work` is a batch control. */
export const REASON_REVOKED = "APPROVAL_REVOKED · Prepare experiment again · new revision";
export const REASON_MISMATCH = "approved · run link mismatch · read Details";
// S9-F12 (F12-A1-6): a command state this client does not know; the raw state is in the Details drawer only.
export const UNSUPPORTED_COMMAND = "unknown state · not supported by this client";
export const REASON_UNSUPPORTED = "the command is in a state this client does not know · read Details · nothing is sent from here";
// end S9-F12
export const REASON_INCOMPLETE = "PLAN_INCOMPLETE · resolve the missing inputs";
// S12-P7 (DX-335, walk-through #12)
/**
 * A compiled plan that carries refusals is refused, not incomplete: no input
 * the reader adds and no approval makes it run. The words name each refusal
 * code verbatim with a plain sentence where this client knows the code; an
 * unknown code reads the neutral sentence (never classified by its suffix).
 */
const PLAN_REFUSAL_WORDS: Record<string, string> = {
  RESEARCH_RUN_CREATE_FORBIDDEN: "your role cannot create research runs here",
};
const PLAN_REFUSAL_NEUTRAL = "the run authority refused this plan";

/** True when the compiled plan carries refusals (a DRAFT is not compiled yet). */
export function planRefused(plan: Pick<AiNativePlanRevision, "compilation_status" | "refusals"> | null): boolean {
  /* A partial read model without the array (older callers, unit fixtures) carries no refusal. */
  return plan !== null && plan.compilation_status !== "DRAFT" && Array.isArray(plan.refusals) && plan.refusals.length > 0;
}

/** `RESEARCH_RUN_CREATE_FORBIDDEN · your role cannot create research runs here` for each distinct refusal code, joined. */
export function planRefusalText(plan: Pick<AiNativePlanRevision, "refusals">): string {
  const codes = [...new Set(plan.refusals.map((row) => row.reason_code))];
  return codes.map((code) => `${code} · ${PLAN_REFUSAL_WORDS[code] ?? PLAN_REFUSAL_NEUTRAL}`).join(" · ");
}

/** The header CTA reason of a refused plan. */
export function refusedReason(plan: Pick<AiNativePlanRevision, "refusals">): string {
  return `refused · ${planRefusalText(plan)} · nothing will run`;
}
// end S12-P7
export const REASON_COMPILING = "checking the plan · one compile per click";
export const REASON_APPROVING = "approving · one request per click";
export const REASON_NO_SESSION = "no session yet · approvals are counted per session · send a message first";
export const STOP_DOES = "stops the agent reply — does not cancel the run";
export const STOP_NOTE = "Stop agent does not cancel the run";
export const CANCEL_LINE = "cancel run · NOT_AVAILABLE · Run Progress only";
export const LOOKUP_UNAVAILABLE = "lookup unavailable · BR-14";
// A3-D (U-R1, F41): what a reconcile answer and a refused preflight say, from the server's receipt fields only.
export const PREFLIGHT_REFUSED_LINE = "preflight refused · no run created";
export const NOT_ADMITTED_LINE = "not admitted · proven at the run source · no run created · slot released";

/** A3-D U-R1: the note of a reconcile receipt (typed reason, the deadline of an open lookup), never "not created" from a non-answer. */
export function reconcileNote(receipt: Pick<AiNativeReconcileReceipt, "answer" | "reason_code" | "next_check_not_before_utc_ms">): string {
  if (receipt.answer === "CONFIRMED_NOT_ACCEPTED") return `${NOT_ADMITTED_LINE} · ${receipt.reason_code ?? "reason not published"}`;
  if (receipt.answer !== "UNKNOWN") return receipt.reason_code ?? "";
  if (receipt.reason_code === "LOOKUP_UNAVAILABLE_BR14" || receipt.reason_code === null) return LOOKUP_UNAVAILABLE;
  if (receipt.next_check_not_before_utc_ms !== undefined) {
    return `lookup open · a sent request may still be admitted until ${utcTime(receipt.next_check_not_before_utc_ms)} · reconcile again after it`;
  }
  if (receipt.reason_code === "LOOKUP_NOT_AUTHORIZED") return "lookup not authorized · not readable is not \"not created\" · the slot stays held";
  return `lookup not readable · ${receipt.reason_code} · the slot stays held`;
}

/** A3-D F41: one refused preflight, its native facts verbatim; an absent value is named, never invented. */
export function preflightRefusalLine(refusal: AiNativePreflightRefusal): string {
  const native = refusal.http_status !== null ? `${refusal.http_status} ${refusal.native_code ?? "code not published"}` : `untyped failure · ${refusal.reason_code}`;
  const gate = refusal.gate !== null ? `gate ${refusal.gate}` : "gate not published";
  const retry = refusal.retry_after_seconds !== null ? `retry after ${refusal.retry_after_seconds} s` : "retry-after not published";
  return `${PREFLIGHT_REFUSED_LINE} · ${native} · ${gate} · ${retry} · ${utcTime(refusal.at_utc_ms)} · ${refusal.correlation_id}`;
}

/** A3-D F41: the newest refusal receipt of a command read (null for a summary, or when none was kept). */
export function latestRefusal(command: AiNativeCommandSummary | AiNativeCommandRead | null): AiNativePreflightRefusal | null {
  return command && "preflight_refusals" in command ? command.preflight_refusals?.[0] ?? null : null;
}
export const OPEN_LIBRARY = "Open Run Library";
// S12-P4A (VD-F04-1 closed, QF-04-21): New Run opens bound to the plan's registered version (New Run prefills; it submits nothing).
/** `Review setup` / `Send to full verification` without a registered source: the typed reason (SOURCE_INVALID). */
export const REVIEW_SETUP_REASON = "needs a registered version · a workspace draft is registered on 03 first";
export const REVIEW_SETUP_TITLE = "navigation.resolve · new_run · opens New Run bound to this registered version · you review the protocol there · nothing is submitted";
/** `Send to full verification` on 04 (composer Actions): same route as Review setup. */
export function fullVerificationTitle(versionId: string, fromRunId: string | null = null): string {
  /* A3 §7.1 (DX-339): from a run, New Run copies its declaration and opens on Optimization, where the protocol is chosen. */
  if (fromRunId) return `opens New Run with ${versionId} and a copy of ${fromRunId}'s declaration (data, windows, route, pins) on Optimization · you choose the protocol there · preflight and Run are New Run's · navigation.resolve · new_run · nothing is submitted`;
  return `opens New Run with ${versionId} to review · protocol reviewed by you · navigation.resolve · new_run · nothing is submitted`;
}
/** QF-04-05: the dock `Run with QuantBT` (the same experiments.approve as Approve & run). */
export const DOCK_RUN_LABEL = "Run with QuantBT";
export const DOCK_RUN_TITLE = "experiments.approve · the same approval as Approve & run · a 202 is a dispatch intent, not a run";
/** QF-04-05: why the dock button waits when the header CTA is Check plan / Review remaining work. */
export const DOCK_RUN_NEEDS_CHECK = "check the plan first · Check plan compiles it";
export const DOCK_RUN_NEEDS_REVIEW = "review remaining work first · a new revision asks a new approval";
/** QF-04-19: a compile or approve that lost the plan head (409 PLAN_HEAD_CONFLICT and its siblings). */
export const PLAN_HEAD_CODES: ReadonlySet<string> = new Set(["PLAN_HEAD_CONFLICT", "PLAN_SUPERSEDED", "PLAN_NOT_READY", "PLAN_DIGEST_MISMATCH"]);
export const PLAN_HEAD_LINE = "plan head moved · another tab or the agent wrote a newer revision · nothing was approved or compiled · reload the plan, then decide again";
export const RELOAD_PLAN_LABEL = "Reload plan";
export const RELOAD_PLAN_TITLE = "re-reads the experiment, its head plan and the session snapshot · sends nothing · no automatic retry";
/** QF-04-06: the register stage of a workspace-draft source opens 03 on the exact revision (registration lives there). */
export const REGISTER_ON_03 = "Register on 03";
export const REGISTER_ON_03_TITLE = "opens 03 Refine on this exact revision · Check candidate, then Register DRAFT there · nothing is registered here";
/** QF-04-22: the batch Activity Steer is the card's Cheapest check only. */
export const ACTIVITY_STEER_TITLE = "experiments.steer CHEAPEST_ONLY · same as Cheapest check only on the Experiment card · a new revision asks a new approval";
export const ASK_TITLE = "conversation.send · ask about this plan · nothing runs";
export const PAST_TITLE = "reading history does not use preflight quota";
export const COUNTS_TITLE = "canonical counts · compute and reuse nodes only · validation / review nodes not counted"; // S11-F2 (A 3.10): a scope statement, no party blamed
export const ESTIMATE_TITLE = "estimate · not a receipt";
export const NO_RETRY = "no automatic retry";
export const NO_RUN_CREATED = "no run created";
export const QUEUE_ABSENT = "NOT_PUBLISHED · BR-12";
export const PREFLIGHT_NOT_CREATED = "NOT_CREATED · JIT at dispatch";
export const RESULTS_STATUS = {
  review: "nothing runs until you approve",
  intent: "approved · not a run yet",
  running: "published fields only",
  quota: "no run created",
  refused: "refused · nothing will run", // S12-P7 (DX-335)
} as const;

export const NEXT = {
  cold: "Next: pick a registered version, then prepare an experiment",
  draft: "Next: Check plan, then approve → 05 Read",
  registration: "Next: Review registration → 03 Refine",
  incomplete: "Next: resolve the missing inputs, then prepare the experiment again",
  refused: "Next: nothing will run · the plan is refused · read the refusal on the Experiment card", // S12-P7 (DX-335): nextLine names the codes
  review: "Next: approve → 05 Read",
  intent: "Next: wait for admission → 05 Read",
  running: "Next: wait for evidence → 05 Read",
  quota: "Next: retry after TTL → 04 Verify",
  unknown: "Next: reconcile with the run source before any retry",
  rejected: "Next: Prepare experiment again → new revision",
  expired: "Next: Prepare experiment again → new revision",
  revoked: "Next: Prepare experiment again → new revision", // S12-P29
  mismatch: "Next: read Details · no automatic action",
  unsupported: "Next: read Details · this client does not know the command state · no automatic action", // S9-F12
} as const;

/* ------------------------------------------------- probe pacing deferral */

/** W2A (U-R4, A3 §6.3): the reasons the dispatch permit or pacing leaves a command READY on (a wait, nothing sent). */
export const COMPUTE_WAIT_REASONS: readonly string[] = Object.freeze(["COMPUTE_CAPACITY_HELD", "COMPUTE_OCCUPANCY_NOT_READABLE", "COMPUTE_OCCUPANCY_STALE",
  "AUTHORITY_FACTS_UNAVAILABLE"]);

/*
 * S12-P12 (p12b, A2 §11.4 "2 jobs in parallel"): an approve taken while
 * another AI Native run of the same person is in flight leaves the probe's
 * command READY with the pacing reason and no lease (DX-171, DX-S6-B1-6).
 * Nothing sends it by itself: route 9 (`commands.retry_dispatch`) asks
 * again, and the server re-checks pacing then. 04 names the server's reason
 * and what its pacing receipt observed; it never promises a start time.
 */
const PROBE_PACING_REASONS: ReadonlySet<string> = new Set(["PACING_RUN_ACTIVE", "PACING_STATUS_NOT_READABLE",
  /* W2A (U-R4, the dispatch permit): the workspace's compute, its occupancy read, the batch grant's facts — waits, never failures */
  ...COMPUTE_WAIT_REASONS]);

/** W2A: why a compute / authority wait waits, keyed by the server's reason (the code itself is shown verbatim next to it). */
const COMPUTE_WAIT_WHY: Readonly<Record<string, string>> = {
  COMPUTE_CAPACITY_HELD: "the workspace's compute was in use or another create was waiting for its turn",
  COMPUTE_OCCUPANCY_NOT_READABLE: "the workspace's compute occupancy was not readable",
  COMPUTE_OCCUPANCY_STALE: "the workspace's compute occupancy read was too old to send on",
  AUTHORITY_FACTS_UNAVAILABLE: "the batch's grant could not be checked",
};

/** The server's pacing reason of a probe command that waits (READY, a pacing `reason_code`), else null. */
export function probePacingReason(command: Pick<AiNativeCommandSummary, "state" | "reason_code"> | null): string | null {
  if (command === null || command.state !== "READY" || command.reason_code === null) return null;
  return PROBE_PACING_REASONS.has(command.reason_code) ? command.reason_code : null;
}

/** What the newest DEFER pacing receipt of a node observed: when, and each active run as `<run or command> <native status or state>`. */
export interface PacingObserved {
  at: number;
  active: string[];
}

/**
 * The newest DEFER pacing receipt of `nodeId`; null when the experiment read publishes no such receipt (typed absence,
 * never an empty list). It is the observation of that moment: the runs it names may have ended since.
 */
export function pacingActiveOf(
  pacing: readonly AiNativePacingReceipt[] | null | undefined,
  nodeId: string,
  label: (runId: string) => string,
): PacingObserved | null {
  if (!pacing) return null;
  const defers = pacing.filter((item) => item.node_id === nodeId && item.decision === "DEFER").sort((left, right) => left.at_utc_ms - right.at_utc_ms);
  const last = defers[defers.length - 1];
  if (!last) return null;
  return { at: last.at_utc_ms, active: last.active.map((item) => `${item.run_id ? label(item.run_id) : item.command_id} ${item.native_status ?? item.state}`) };
}

/** `waiting · another run of yours was in flight at 13:58Z · rrun_… RUNNING · PACING_RUN_ACTIVE · nothing submitted` (past tense: a receipt of that moment). */
export function pacingWaitLine(reason: string, observed: PacingObserved | null): string {
  const why = reason === "PACING_RUN_ACTIVE" ? "another run of yours was in flight"
    : COMPUTE_WAIT_WHY[reason] ?? "the status of your other run was not readable"; // W2A
  const runs = observed === null ? "active run not published" : observed.active.length > 0 ? observed.active.join(" · ") : "no active run listed";
  return `waiting · ${why}${observed !== null ? ` at ${utcTime(observed.at)}` : ""} · ${runs} · ${reason} · nothing submitted`;
}

/** W2A: when to ask again for a compute / authority wait (the S12 pacing waits keep "once that run has ended"). */
const COMPUTE_WAIT_UNTIL: Readonly<Record<string, string>> = {
  COMPUTE_CAPACITY_HELD: "once the workspace's compute is free",
  COMPUTE_OCCUPANCY_NOT_READABLE: "in a moment",
  COMPUTE_OCCUPANCY_STALE: "in a moment",
  AUTHORITY_FACTS_UNAVAILABLE: "in a moment",
};

/** The message of the experiment receipt while the probe waits on pacing (W2A: `reason` picks when to ask again). */
export function pacingWaitText(line: string, reason?: string): string {
  const until = (reason !== undefined ? COMPUTE_WAIT_UNTIL[reason] : undefined) ?? "once that run has ended";
  return `Approved, not sent: ${line}. Nothing is sent by itself; Retry dispatch asks the server again ${until}.`;
}

export const PACING_WAIT_NEXT = "Next: Retry dispatch once your other run has ended → 05 Read";

/** W2A: the Next line of a wait; the S12 pacing waits keep `PACING_WAIT_NEXT`. */
export function pacingWaitNext(reason: string): string {
  const until = COMPUTE_WAIT_UNTIL[reason];
  return until === undefined ? PACING_WAIT_NEXT : `Next: Retry dispatch ${until} → 05 Read`;
}
export const PACING_WAIT_CHIP: { label: string; tone: ChipTone; title: string } = {
  label: "waiting · pacing",
  tone: "gold",
  title: "last Activity row · approved · deferred by pacing · nothing submitted",
};
export const PACING_WAIT_REASON = "approved · waiting on pacing · nothing submitted";

/** Q-08 timings (the poll backs off 2 s → 10 s; reconcile tries 2 s, 5 s, 15 s). Mutable only so tests can shorten them. */
export const VERIFY_TIMING = { pollFirstMs: 2000, pollMaxMs: 10000, reconcileMs: [2000, 5000, 15000] as number[] };

/* ---------------------------------------------------------------- helpers */

export function utcTime(at: number | null | undefined): string {
  return at === null || at === undefined ? "time not published" : iso(at).slice(11);
}

export function utcFull(at: number | null | undefined): string {
  return at === null || at === undefined ? "time not published" : iso(at);
}

/** A string or integer field of an upstream body, verbatim; null when absent or another shape. */
export function nativeField(body: unknown, path: readonly string[]): string | null {
  let value: unknown = body;
  for (const key of path) {
    if (value === null || typeof value !== "object") return null;
    value = (value as Record<string, unknown>)[key];
  }
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isInteger(value)) return String(value);
  return null;
}

/* ------------------------------------------------------------ run label */

/** S5-A1 F2 #3: the one way a run id is printed: verbatim, plus `· FIXTURE` in a FIXTURE session. */
export function runLabel(runId: string, runtime: string | null | undefined): string {
  return runtime === "FIXTURE" ? `${runId} · FIXTURE` : runId;
}

/* ------------------------------------------------------------- the view */

export type VerifyView = "cold" | "draft" | "incomplete" | "review" | "intent" | "running" | "quota" | "unknown" | "rejected" | "expired" | "revoked" | "mismatch"
  | "unsupported" // S9-F12 (F12-A1-6): a command state this client does not know
  | "refused"; // S12-P7 (DX-335): a compiled plan with refusals — nothing will run, nothing to approve

/** Command state → view (exhaustive; an approval that expired before dispatch overrides READY / WAITING_RESOURCE). */
const COMMAND_VIEW: Record<AiNativeCommandState, VerifyView> = {
  READY: "intent",
  DISPATCHING: "intent",
  WAITING_RESOURCE: "quota",
  OUTCOME_UNKNOWN: "unknown",
  ADMITTED: "running",
  FAILED_BEFORE_ADMISSION: "rejected",
  RUN_LINK_MISMATCH: "mismatch",
};
const UNDISPATCHED: Record<AiNativeCommandState, boolean> = {
  READY: true,
  DISPATCHING: false,
  WAITING_RESOURCE: true,
  OUTCOME_UNKNOWN: false,
  ADMITTED: false,
  FAILED_BEFORE_ADMISSION: false,
  RUN_LINK_MISMATCH: false,
};
/** Command states after which the poll stops (nothing more will change without a user action). */
const COMMAND_SETTLED: Record<AiNativeCommandState, boolean> = {
  READY: false,
  DISPATCHING: false,
  WAITING_RESOURCE: false,
  OUTCOME_UNKNOWN: false,
  ADMITTED: false,
  FAILED_BEFORE_ADMISSION: true,
  RUN_LINK_MISMATCH: true,
};

export function commandView(state: string): VerifyView {
  return (COMMAND_VIEW as Record<string, VerifyView>)[state] ?? "unsupported"; // S9-F12 (F12-A1-6): was "mismatch"
}

// S5-A1 F2 #1 (DX-160): the server settles an expired, never-sent command to FAILED_BEFORE_ADMISSION `APPROVAL_EXPIRED` on any read.
export const APPROVAL_EXPIRED_CODE = "APPROVAL_EXPIRED";

/**
 * True for a command the server settled because its approval expired before
 * anything was sent: FAILED_BEFORE_ADMISSION with reason (or last native code)
 * `APPROVAL_EXPIRED`, no run and no attempt marked sent. Nothing reached the
 * run authority, so it is the `expired` view, never a refusal.
 */
export function expiredUnsent(command: Pick<AiNativeCommandSummary, "state" | "reason_code" | "run_id"> & { attempts?: readonly AiNativeDispatchAttempt[] }): boolean {
  if (command.state !== "FAILED_BEFORE_ADMISSION" || command.run_id !== null) return false;
  const attempts = command.attempts ?? [];
  const code = command.reason_code ?? attemptFacts(attempts).last?.outcome?.native_code ?? null;
  return code === APPROVAL_EXPIRED_CODE && !attempts.some((attempt) => attempt.sent_at_utc_ms !== null);
}

// S12-P29: revoke settles a never-sent command the same way, with its own code (`APPROVAL_REVOKED_REASON`, revoke.service.ts).
export const APPROVAL_REVOKED_CODE = "APPROVAL_REVOKED";

/** As `expiredUnsent`, for a revoke: nothing reached the run authority, so it is the `revoked` view, never a refusal. */
export function revokedUnsent(command: Pick<AiNativeCommandSummary, "state" | "reason_code" | "run_id"> & { attempts?: readonly AiNativeDispatchAttempt[] }): boolean {
  if (command.state !== "FAILED_BEFORE_ADMISSION" || command.run_id !== null) return false;
  const attempts = command.attempts ?? [];
  const code = command.reason_code ?? attemptFacts(attempts).last?.outcome?.native_code ?? null;
  return code === APPROVAL_REVOKED_CODE && !attempts.some((attempt) => attempt.sent_at_utc_ms !== null);
}

export function verifyView(input: {
  plan: AiNativePlanRevision | null;
  approval: AiNativeApproval | null;
  command: (Pick<AiNativeCommandSummary, "state"> & Partial<Pick<AiNativeCommandSummary, "reason_code" | "run_id">> & { attempts?: readonly AiNativeDispatchAttempt[] }) | null;
}): VerifyView {
  const { plan, approval, command } = input;
  if (plan === null) return "cold";
  if (command !== null) {
    if (approval !== null && approval.effective === "EXPIRED" && (UNDISPATCHED as Record<string, boolean>)[command.state]) return "expired";
    if (expiredUnsent({ state: command.state, reason_code: command.reason_code ?? null, run_id: command.run_id ?? null, attempts: command.attempts })) return "expired";
    /* S12-P29: a revoke leaves a command with a sent attempt as it stood; READY or WAITING_RESOURCE then promise a run the approval no longer covers. A settled rejection stays `rejected`: the run authority said that. */
    if (approval !== null && approval.effective === "REVOKED" && (UNDISPATCHED as Record<string, boolean>)[command.state]) return "revoked";
    if (revokedUnsent({ state: command.state, reason_code: command.reason_code ?? null, run_id: command.run_id ?? null, attempts: command.attempts })) return "revoked";
    return commandView(command.state);
  }
  if (approval !== null) return approval.effective === "VALID" ? "intent" : approval.effective === "REVOKED" ? "revoked" : "expired";
  if (planRefused(plan)) return "refused"; // S12-P7 (DX-335)
  switch (plan.compilation_status) {
    case "DRAFT":
      return "draft";
    case "INCOMPLETE":
      return "incomplete";
    case "READY_TO_APPROVE":
      return "review";
    default:
      return "incomplete";
  }
}

/**
 * The newest copy of the command: the live read or a write's summary,
 * whichever the server sequenced later. A newer summary keeps the read's
 * attempts, reconciles and last observation (A-F1: a reconcile answer must
 * not blank the evidence row until the next poll lands).
 */
export function newestCommand(read: AiNativeCommandRead | null, summaries: readonly (AiNativeCommandSummary | null)[]): AiNativeCommandSummary | AiNativeCommandRead | null {
  let best: AiNativeCommandSummary | AiNativeCommandRead | null = read;
  for (const summary of summaries) {
    if (summary === null) continue;
    if (best === null || (summary.command_id === best.command_id && summary.seq > best.seq)) best = summary;
  }
  if (best !== null && read !== null && best !== read && best.command_id === read.command_id) return { ...read, ...best };
  return best;
}

/** The command of the plan's node, from the experiment read (or null). */
export function commandOfPlan(detail: AiNativeExperimentDetail | null, plan: AiNativePlanRevision | null): AiNativeCommandSummary | null {
  if (!detail || !plan) return null;
  return detail.commands.find((command) => plan.nodes.some((node) => node.node_id === command.node_id)) ?? null;
}

export function approvalOfPlan(detail: AiNativeExperimentDetail | null, plan: AiNativePlanRevision | null): AiNativeApproval | null {
  if (!detail || !plan) return null;
  return detail.approvals.find((approval) => approval.plan_revision_id === plan.plan_revision_id) ?? null;
}

/** True while the command read should keep polling (Q-08: never because of WAITING_RESOURCE alone retrying anything). */
export function keepPolling(read: AiNativeCommandRead): boolean {
  if ((COMMAND_SETTLED as Record<string, boolean>)[read.state]) return false;
  if (read.run_id !== null) {
    const status = runStatus(read);
    const terminal = status !== null && TERMINAL_RUN.has(status);
    return !(terminal && read.observation.evidence.state === "AVAILABLE");
  }
  return true;
}

const TERMINAL_RUN = new Set(["COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT"]);

/** The poll delay: 2 s, then doubling while nothing changes, capped at 10 s. */
export function commandPollDelay(unchanged: number): number {
  return Math.min(VERIFY_TIMING.pollMaxMs, VERIFY_TIMING.pollFirstMs * 2 ** Math.max(0, Math.min(unchanged, 3)));
}

/* ------------------------------------------------------- header activity */

const CHIP: Record<VerifyView, { label: string; tone: ChipTone; title: string }> = {
  cold: { label: "waiting for input", tone: "gold", title: "last Activity row · no experiment yet" },
  draft: { label: "composing proposal", tone: "teal", title: "last Activity row · an agent DRAFT plan · Check plan compiles it" },
  incomplete: { label: "plan incomplete", tone: "gold", title: "last Activity row · the compiled plan lists missing inputs" },
  refused: { label: "plan refused", tone: "red", title: "last Activity row · the compiled plan carries refusals · nothing will run" }, // S12-P7 (DX-335)
  review: { label: "awaiting approval", tone: "gold", title: "last Activity row · Approve & run · nothing dispatched before approval" },
  intent: { label: "approved", tone: "teal", title: "last Activity row · 202 · dispatch intent · not a run" },
  running: { label: "running QuantBT", tone: "teal", title: "last Activity row · the run authority admitted the run" },
  quota: { label: "quota limited", tone: "gold", title: "last Activity row · JIT preflight refused · no automatic retry" },
  unknown: { label: "submit outcome unknown", tone: "gold", title: "last Activity row · request sent · reconciling" },
  rejected: { label: "run blocked", tone: "red", title: "last Activity row · refused before admission · native code verbatim" },
  expired: { label: "approval expired", tone: "gold", title: "last Activity row · the approval expired before dispatch" },
  revoked: { label: "approval revoked", tone: "gold", title: "last Activity row · the approval was revoked before an admission" }, // S12-P29
  mismatch: { label: "run link mismatch", tone: "red", title: "last Activity row · the linked run does not match the plan" },
  unsupported: { label: UNSUPPORTED_COMMAND, tone: "grey", title: "last Activity row · a command state this client does not know · the server's value is in Details" }, // S9-F12
};

export function headerChip(view: VerifyView): { label: string; tone: ChipTone; title: string } {
  return CHIP[view];
}

/* ------------------------------------------------------------ header CTA */

export interface VerifyCta {
  label: string;
  action: "APPROVE" | "COMPILE" | "NONE";
  actionId: "experiments.approve" | "experiments.prepare";
  title: string;
  enabled: boolean;
  reason: string | null;
}

// S10-A1 (F8-05): `Experiment #n` is the experiment's ordinal when the detail publishes one (S6-B1); a published null reads its typed absence.
// S12-P30A (walk-through #14): a detail without the field names the plan revision as a revision. It was `Experiment #<plan seq>`, so Check plan
// turned "#1" into "#2" on the same experiment.
/** The experiment's label: `Experiment #<ordinal>`, else `Experiment · rev <plan seq>`, else `Experiment · ordinal not published`. */
export function experimentLabel(ordinal: number | null | undefined, plan: Pick<AiNativePlanRevision, "seq"> | null): string {
  if (typeof ordinal === "number") return `Experiment #${ordinal}`;
  if (ordinal === null) return "Experiment · ordinal not published";
  return plan ? `Experiment · rev ${plan.seq}` : "Experiment · no plan";
}
// end S10-A1

/** `approve Experiment #<n> · probe <profile> · <trials> trial · returns a dispatch intent, not a run` from the plan itself. */
export function approveTitle(plan: AiNativePlanRevision | null, ordinal?: number | null): string {
  if (plan === null) return "approve · no plan · returns a dispatch intent, not a run";
  return `approve ${experimentLabel(ordinal, plan)} · probe ${plan.budget.profile_id} · ${plan.budget.max_trials} trial · returns a dispatch intent, not a run`;
}

export function ctaModel(input: {
  view: VerifyView;
  plan: AiNativePlanRevision | null;
  /** The server's typed reason against approve (closed sentence), or a local block; null when it may run. */
  approveBlocked: string | null;
  compileBlocked: string | null;
  approving: boolean;
  compiling: boolean;
  /** S10-A1 (F8-05): the experiment's ordinal from the detail (absent: the S5 label). */
  ordinal?: number | null;
  /** S12-P29: the server's sentence for a revoked probe approval, for the `revoked` view. */
  revoked?: string | null;
}): VerifyCta {
  const approve = (enabled: boolean, reason: string | null): VerifyCta => ({
    label: CTA_APPROVE,
    action: "APPROVE",
    actionId: "experiments.approve",
    title: approveTitle(input.plan, input.ordinal),
    enabled,
    reason,
  });
  switch (input.view) {
    case "cold":
      return approve(false, input.approveBlocked ?? "no experiment yet · pick a registered version or Prepare experiment on 03");
    case "draft": {
      const reason = input.compiling ? REASON_COMPILING : input.compileBlocked;
      return { label: CTA_CHECK_PLAN, action: "COMPILE", actionId: "experiments.prepare", title: CHECK_PLAN_TITLE, enabled: reason === null, reason };
    }
    case "incomplete":
      return approve(false, REASON_INCOMPLETE);
    case "refused": // S12-P7 (DX-335)
      return approve(false, input.plan ? refusedReason(input.plan) : "refused · nothing will run");
    case "review": {
      const reason = input.approving ? REASON_APPROVING : input.approveBlocked;
      return approve(reason === null, reason);
    }
    case "intent":
      return approve(false, REASON_INTENT);
    case "running":
      return approve(false, REASON_RUNNING);
    case "quota":
      return approve(false, REASON_QUOTA);
    case "unknown":
      return approve(false, REASON_UNKNOWN);
    case "rejected":
      return approve(false, REASON_REJECTED);
    case "expired":
      return approve(false, "APPROVAL_EXPIRED · Prepare experiment again · new revision");
    case "revoked":
      return approve(false, input.revoked ?? REASON_REVOKED);
    case "mismatch":
      return approve(false, REASON_MISMATCH);
    case "unsupported": // S9-F12
      return approve(false, REASON_UNSUPPORTED);
  }
}

export function nextLine(view: VerifyView, plan: AiNativePlanRevision | null): string {
  if (view === "refused" && plan) return `Next: nothing will run · refused · ${planRefusalText(plan)}`; // S12-P7 (DX-335)
  if (view === "incomplete" && plan && plan.missing.some((row) => row.field_path.join(".") === "source.registration")) return NEXT.registration;
  return NEXT[view];
}

/* ----------------------------------------------------------- stage chips */

export interface StageChip {
  key: "parse" | "gates" | "register" | "options" | "preflight" | "run" | "plan";
  label: string;
  tone: ChipTone;
  /** The endpoint the step calls (hi-fi title). */
  endpoint: string;
  detail: string;
}

/** The latest attempt that carried a preflight token, and the latest outcome (verbatim). */
export function attemptFacts(attempts: readonly AiNativeDispatchAttempt[]): { preflightToken: string | null; last: AiNativeDispatchAttempt | null } {
  const sorted = [...attempts].sort((left, right) => left.ordinal - right.ordinal);
  const withToken = [...sorted].reverse().find((attempt) => attempt.preflight_token !== null) ?? null;
  return { preflightToken: withToken?.preflight_token ?? null, last: sorted.length > 0 ? sorted[sorted.length - 1] : null };
}

/** The quota facts of a WAITING_RESOURCE command, verbatim from the outcome (D-3: the body value, no header claim). */
export function quotaFacts(command: AiNativeCommandSummary | AiNativeCommandRead | null): {
  status: string | null;
  code: string | null;
  gate: string | null;
  /** S12-P22B (F41): whether a carrier of `details.gate` was read. A3-D: the refusal receipt is that carrier (a refused preflight writes no outcome row). */
  hasOutcome: boolean;
  retryAfter: number | null;
  at: number | null;
} {
  const attempts = command && "attempts" in command ? command.attempts : [];
  const outcome = attemptFacts(attempts).last?.outcome ?? null;
  // A3-D F41: the newest refusal receipt, when the read carries one, is the preflight's own facts (verbatim).
  const refusal = latestRefusal(command);
  if (refusal && (outcome === null || refusal.at_utc_ms >= outcome.at_utc_ms)) {
    return {
      hasOutcome: true,
      status: refusal.http_status !== null ? String(refusal.http_status) : null,
      code: refusal.native_code ?? refusal.reason_code,
      gate: refusal.gate,
      retryAfter: refusal.retry_after_seconds,
      at: refusal.at_utc_ms,
    };
  }
  return {
    hasOutcome: outcome !== null,
    status: outcome?.native_status !== null && outcome?.native_status !== undefined ? String(outcome.native_status) : null,
    code: outcome?.native_code ?? command?.reason_code ?? null,
    gate: nativeField(outcome?.upstream ?? null, ["details", "gate"]),
    retryAfter: outcome?.retry_after_seconds ?? command?.retry_after_seconds ?? null,
    at: outcome?.at_utc_ms ?? command?.updated_at_utc_ms ?? null,
  };
}

/** The native run status from the progress read, verbatim; null when the read publishes none. S10-A1 (F8-02): `native_status` (the progress read's own `status`, carried verbatim by S6-B1) first. */
export function runStatus(read: AiNativeCommandRead | null): string | null {
  if (!read || !("native" in read.observation.progress)) return null;
  const carried = read.observation.progress.native_status;
  if (typeof carried === "string" && carried.length > 0) return carried;
  return nativeField(read.observation.progress.native, ["status"]);
}

// S11-A1 (B3 F14-05): the stored run-status projection of a command read, labelled PROJECTION: never the run's own word (the live progress is).
export const PROJECTION_NOTE = "PROJECTION · last status a command read observed · never the run authority";
export function projectionText(read: AiNativeCommandRead | null): string | null {
  const projection = read?.observation.projection ?? null;
  if (projection === null) return null;
  return `${projection.native_status}${projection.terminal ? " · terminal" : ""} · observed ${utcTime(projection.observed_at_utc_ms)} · seq ${projection.seq}`;
}
// end S11-A1

// S10-A1 (F8-03): the preflight resource facts of the latest attempt that carried a token, verbatim (expiry, estimate), typed absences otherwise.
export function preflightFactsText(attempts: readonly AiNativeDispatchAttempt[]): string | null {
  const sorted = [...attempts].sort((left, right) => left.ordinal - right.ordinal).reverse();
  const withToken = sorted.find((attempt) => attempt.preflight_token !== null) ?? null;
  if (withToken === null || withToken.preflight === undefined) return null;
  const facts = withToken.preflight;
  if (facts === null) return "preflight facts not published";
  const expiry = facts.expires_at_utc_ms !== null ? `expires ${utcTime(facts.expires_at_utc_ms)}` : "expiry not published";
  const estimate = facts.resource_estimate
    ? Object.entries(facts.resource_estimate)
        .map(([key, value]) => `${key} ${typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : "not a scalar"}`)
        .join(" · ") || "resource estimate empty"
    : "resource estimate not published";
  return `${expiry} · ${estimate}`;
}
// end S10-A1

/**
 * S12-P19 (p19c, QF-04-06): the version a compiled plan binds, from the node's requested spec (the compiler writes it from the registry).
 * A plan of a workspace draft keeps `WORKSPACE_REVISION` as its source after the bytes are registered; this is what says they are.
 */
export function planBoundVersion(plan: Pick<AiNativePlanRevision, "nodes"> | null): { alpha_id: string; alpha_version_id: string } | null {
  const spec = plan?.nodes[0]?.requested_spec ?? null;
  const alphaId = nativeField(spec, ["alpha_binding", "alpha_id"]);
  const versionId = nativeField(spec, ["alpha_binding", "alpha_version_id"]);
  return alphaId !== null && versionId !== null ? { alpha_id: alphaId, alpha_version_id: versionId } : null;
}

export function stageChips(input: {
  view: VerifyView;
  plan: AiNativePlanRevision | null;
  command: AiNativeCommandSummary | AiNativeCommandRead | null;
  registration: Pick<AiNativeRegistrationReceipt, "alpha_version_id" | "lifecycle_state" | "replayed"> | null;
  /** S5-A1 F2 #3: the session runtime, so a run id reads `· FIXTURE` here too. */
  runtime?: string | null;
}): StageChip[] {
  const { view, plan, command, registration } = input;
  /* S5-A1 F2: no plan yet → one typed absence, no register / run steps of a plan that does not exist. */
  if (plan === null) return [{ key: "plan", label: "no plan yet", tone: "grey", endpoint: "no plan · nothing to call", detail: "no plan yet · pick a registered version or Prepare experiment on 03" }];
  const source = plan ? specSource(plan.spec) : null; // S6-A1: a batch reads its baseline config's source
  const bound = source?.kind === "WORKSPACE_REVISION" ? planBoundVersion(plan) : null; // S12-P19 (p19c)
  const attempts = command && "attempts" in command ? command.attempts : [];
  const facts = attemptFacts(attempts);
  const quota = quotaFacts(command);
  const chips: StageChip[] = [
    {
      key: "parse",
      label: "parse NOT_RUN",
      tone: "grey",
      endpoint: "POST /research/alphas/import/parse",
      detail: "parse · NOT_RUN on 04 · checked on 03 · no Check receipt carried here",
    },
    {
      key: "gates",
      label: "gates NOT_RUN",
      tone: "grey",
      endpoint: "POST /research/alphas/import/gates",
      detail: "gates · NOT_RUN on 04 · checked on 03 · names, order and count come from the receipt",
    },
    registration
      ? {
          key: "register",
          label: `register ${registration.lifecycle_state}`,
          tone: "green",
          endpoint: "POST /research/alphas/import/register",
          detail: `register · ${registration.alpha_version_id} · ${registration.lifecycle_state} · replayed: ${registration.replayed ? "true" : "false"}`,
        }
      : source && source.kind === "REGISTERED_ALPHA_VERSION"
        ? {
            key: "register",
            label: "register",
            tone: "plain",
            endpoint: "POST /research/alphas/import/register",
            detail: `register · ${source.alpha_version_id} · registered version · lifecycle not carried to 04`,
          }
        : bound
          ? {
              key: "register",
              label: "register",
              tone: "plain",
              endpoint: "POST /research/alphas/import/register",
              detail: `register · ${bound.alpha_version_id} · registered version · the plan compiled on these bytes · lifecycle not carried to 04`,
            }
          : {
            key: "register",
            label: "register NOT_REGISTERED",
            tone: "gold",
            endpoint: "POST /research/alphas/import/register",
            detail: source ? `register · ${source.revision_id} · workspace draft · Review registration on 03` : "register · no source",
          },
    plan && plan.compilation_status !== "DRAFT"
      ? {
          key: "options",
          label: "options",
          tone: plan.refusals.length > 0 ? "red" : "green",
          endpoint: "GET /research/runs/version-options · GET /research/runs/setup-options",
          detail:
            plan.refusals.length > 0
              ? `options · ${plan.refusals.map((row) => row.reason_code).join(" · ")}`
              : "options · version-options / setup-options loaded",
        }
      : {
          key: "options",
          label: "options NOT_RUN",
          tone: "grey",
          endpoint: "GET /research/runs/version-options · GET /research/runs/setup-options",
          detail: plan ? "options · NOT_RUN · Check plan reads them on your session" : "options · no plan",
        },
  ];
  if (view === "quota") {
    chips.push({
      key: "preflight",
      label: `preflight ${quota.status ?? "refused"}`,
      tone: "red",
      endpoint: "POST /research/preflights",
      detail: `preflight · JIT at dispatch · ${quota.status ?? "status not published"} · ${quota.gate ?? quota.code ?? "gate not published"}`,
    });
  } else if (facts.preflightToken !== null) {
    const preflight = preflightFactsText(attempts); // S10-A1 (F8-03)
    chips.push({ key: "preflight", label: "preflight", tone: "green", endpoint: "POST /research/preflights", detail: `preflight · JIT at dispatch · ${facts.preflightToken}${preflight ? ` · ${preflight}` : ""}` });
  } else {
    chips.push({ key: "preflight", label: "preflight · JIT", tone: "grey", endpoint: "POST /research/preflights", detail: "preflight · not created · the dispatcher takes it at dispatch, after approval" });
  }
  const runId = command?.run_id ?? null;
  const outcome = facts.last?.outcome ?? null;
  const run = (label: string, tone: ChipTone, detail: string): StageChip => ({ key: "run", label, tone, endpoint: "POST /research/runs", detail });
  switch (view) {
    case "running":
      chips.push(run("run admitted", "teal", `run · ${runId ? runLabel(runId, input.runtime) : "run id not published"} admitted · ${runStatus(command && "observation" in command ? command : null) ?? "status NOT_PUBLISHED"}`));
      break;
    case "intent":
      chips.push(run("run · intent", "gold", "run · 202 · dispatch intent · not a run · admission next"));
      break;
    case "quota":
      chips.push(run("run blocked", "grey", "run · not attempted — preflight refused"));
      break;
    case "unknown":
      chips.push(run("run · intent", "gold", "run · submit outcome unknown · reconcile with the run source before any retry"));
      break;
    case "rejected":
      chips.push(run("run blocked", "red", `run · ${outcome?.native_status ?? "status not published"} ${outcome?.native_code ?? command?.reason_code ?? "code not published"} · ${NO_RUN_CREATED}`));
      break;
    case "mismatch":
      chips.push(run("run blocked", "red", `run · ${runId ? runLabel(runId, input.runtime) : "run id not published"} · RUN_LINK_MISMATCH · no automatic action`));
      break;
    case "unsupported": // S9-F12 (F12-A1-6)
      chips.push(run(`run · ${UNSUPPORTED_COMMAND}`, "grey", `run · ${UNSUPPORTED_COMMAND} · the server's value is in Details · no automatic action`));
      break;
    case "expired":
      /* S5-A1 F2 #1: nothing was sent, so nothing was blocked by the run authority. */
      chips.push(run("run · not sent", "grey", `run · not attempted — ${command?.reason_code ?? APPROVAL_EXPIRED_CODE} · nothing was sent`));
      break;
    case "revoked": // S12-P29
      if (attempts.some((attempt) => attempt.sent_at_utc_ms !== null)) chips.push(run("run · no link", "gold", "run · a request went out before the revoke · no run linked"));
      else chips.push(run("run · not sent", "grey", `run · not attempted — ${APPROVAL_REVOKED_CODE} · nothing was sent`));
      break;
    case "refused": // S12-P7 (DX-335)
      chips.push(run("run · refused", "red", `run · ${plan.refusals.map((row) => row.reason_code).join(" · ")} · nothing will run`));
      break;
    default:
      chips.push(run("run", "gold", "run · awaiting your approval"));
  }
  return chips;
}

/* --------------------------------------------------------- QuantBT Results */

export interface ResultRow {
  /** True for a run id or a preflight token: a FIXTURE session labels these values. */
  labelled?: boolean;
  k: string;
  v: string;
  note: string;
  absent: boolean;
  tone?: "accent" | "red" | "plain";
  title?: string;
}

const NOSEL = "UNBOUND · no run selected";

const EVIDENCE_WORDS: Record<AiNativeCommandEvidenceState, { v: string; note: string; absent: boolean }> = {
  UNBOUND: { v: "UNBOUND", note: "no run bound", absent: true },
  PENDING: { v: "PENDING_RUN_EVIDENCE", note: "readable after seal", absent: true },
  AVAILABLE: { v: "AVAILABLE", note: "read it on 05", absent: false },
  PARTIAL: { v: "PARTIAL", note: "read it on 05 · some artifacts missing", absent: false },
  UNAVAILABLE_IN_LANE: { v: "UNAVAILABLE_IN_LANE", note: "not readable in this lane", absent: true },
  NOT_READABLE: { v: "NOT_READABLE", note: "the evidence read did not answer", absent: true },
};

export function evidenceWords(state: string): { v: string; note: string; absent: boolean } {
  return (EVIDENCE_WORDS as Record<string, { v: string; note: string; absent: boolean }>)[state] ?? { v: unsupported(state), note: "", absent: true };
}

export function resultRows(input: {
  view: VerifyView;
  command: AiNativeCommandSummary | AiNativeCommandRead | null;
  lastReconcile: AiNativeReconcileReceipt | null;
}): ResultRow[] {
  const { view, command } = input;
  const read = command && "observation" in command ? command : null;
  const facts = attemptFacts(read?.attempts ?? []);
  const outcome = facts.last?.outcome ?? null;
  const cancel: ResultRow = { k: "cancel run", v: "NOT_AVAILABLE", note: STOP_NOTE, absent: true };
  const preflight: ResultRow = facts.preflightToken
    ? { k: "preflight", v: facts.preflightToken, note: "JIT at dispatch", absent: false, labelled: true }
    : { k: "preflight", v: "NOT_CREATED", note: view === "review" ? "JIT at dispatch, after approval" : "JIT by the dispatcher", absent: true, title: "preflight is taken at dispatch, after approval" };
  switch (view) {
    case "intent":
      return [
        { k: "approval", v: "202 · dispatch intent", note: "not a run · admission comes later", absent: false, tone: "accent" },
        preflight,
        { k: "run_id", v: "UNBOUND", note: "admission pending", absent: true, title: NOSEL },
        { k: "evidence", v: "UNBOUND", note: "no run bound", absent: true, title: NOSEL },
      ];
    case "running":
    case "mismatch": {
      const status = runStatus(read);
      const evidence = evidenceWords(read?.observation.evidence.state ?? "NOT_READABLE");
      return [
        { k: "run_id", v: command?.run_id ?? "run id not published", note: status ?? "status NOT_PUBLISHED", absent: false, tone: "accent", labelled: true, title: `${command?.run_id ?? ""} · from the run authority receipt` },
        preflight,
        { k: "evidence", v: evidence.v, note: evidence.note, absent: evidence.absent },
        ...(projectionText(read) !== null ? [{ k: "projection", v: projectionText(read) as string, note: PROJECTION_NOTE, absent: false, title: PROJECTION_NOTE }] : []), // S11-A1 (B3 F14-05)
        ...(view === "mismatch" ? [{ k: "link", v: "RUN_LINK_MISMATCH", note: "the run's requested spec differs from the plan · no automatic action", absent: false, tone: "red" as const }] : []),
        cancel,
      ];
    }
    case "quota": {
      const quota = quotaFacts(command);
      return [
        { k: "preflight", v: `${quota.status ?? "status not published"} ${quota.code ?? "code not published"}`, note: "JIT at dispatch", absent: false, tone: "red" },
        ...(quota.hasOutcome ? [{ k: "details.gate", v: quota.gate ?? "not published", note: "", absent: quota.gate === null }] : []),
        { k: "retry_after_seconds", v: quota.retryAfter !== null ? String(quota.retryAfter) : "not published", note: NO_RETRY, absent: quota.retryAfter === null },
        { k: "run_id", v: "UNBOUND", note: NO_RUN_CREATED, absent: true, title: NOSEL },
      ];
    }
    case "unknown": {
      const last = input.lastReconcile;
      return [
        { k: "submit", v: "OUTCOME_UNKNOWN", note: outcome ? `${outcome.native_status ?? "no status"} ${outcome.native_code ?? "no code"} · request sent` : "request sent · no receipt", absent: false, tone: "red" },
        preflight,
        { k: "run_id", v: "UNBOUND", note: "not linked · reconcile first · never by time", absent: true, title: "no run linked to this command yet" },
        last
          ? { k: "reconcile", v: `${last.answer} · ${last.method}`, note: reconcileNote(last), absent: false } /* A3-D U-R1 */
          : { k: "reconcile", v: "NOT_RUN", note: "reconcile with the run source before any retry", absent: true },
      ];
    }
    case "unsupported": // S9-F12 (F12-A1-6)
      return [
        { k: "command", v: UNSUPPORTED_COMMAND, note: "the server's value is in Details · no automatic action", absent: true, title: "a command state this client does not know" },
        preflight,
        { k: "run_id", v: command?.run_id ?? "UNBOUND", note: command?.run_id ? "from the run authority receipt" : "not linked", absent: !command?.run_id, title: command?.run_id ? undefined : NOSEL },
      ];
    case "rejected": {
      // A3-D F41: refused at the preflight (no attempt was sent): the refusal receipt, not a run outcome that never existed.
      const refused = latestRefusal(command);
      if (refused && refused.settled_state === "FAILED_BEFORE_ADMISSION" && outcome === null) {
        return [
          { k: "preflight", v: `${refused.http_status ?? "status not published"} ${refused.native_code ?? refused.reason_code}`, note: PREFLIGHT_REFUSED_LINE, absent: false, tone: "red",
            title: preflightRefusalLine(refused) },
          { k: "details.gate", v: refused.gate ?? "not published", note: "", absent: refused.gate === null },
          { k: "run_id", v: "UNBOUND", note: NO_RUN_CREATED, absent: true, title: NOSEL },
        ];
      }
      // A3-D U-R1: settled not-admitted by a reconcile (proof at the run source), not a refusal of the create.
      const lastAnswer = input.lastReconcile;
      if (lastAnswer && lastAnswer.answer === "CONFIRMED_NOT_ACCEPTED" && outcome?.outcome !== "FAILED_BEFORE_ADMISSION") {
        return [
          { k: "reconcile", v: `${lastAnswer.answer} · ${lastAnswer.method}`, note: reconcileNote(lastAnswer), absent: false, tone: "red" },
          preflight,
          { k: "run_id", v: "UNBOUND", note: NO_RUN_CREATED, absent: true, title: NOSEL },
        ];
      }
      return [
        { k: "run", v: `${outcome?.native_status ?? "status not published"} ${outcome?.native_code ?? command?.reason_code ?? "code not published"}`, note: outcome?.native_message ?? "", absent: false, tone: "red" },
        preflight,
        { k: "run_id", v: "UNBOUND", note: NO_RUN_CREATED, absent: true, title: NOSEL },
      ];
    }
    case "expired":
      /* S5-A1 F2 #1: the server's code (or the approval's effective value), never an invented status. */
      return [
        { k: "approval", v: command?.state === "FAILED_BEFORE_ADMISSION" ? command.reason_code ?? APPROVAL_EXPIRED_CODE : "EXPIRED", note: "nothing was sent · prepare again for a new approval", absent: false, tone: "red" },
        preflight,
        { k: "run_id", v: "UNBOUND", note: NO_RUN_CREATED, absent: true, title: NOSEL },
      ];
    case "revoked": { // S12-P29: revoke is not cancel; what went out stays said
      const sent = (read?.attempts ?? []).some((attempt) => attempt.sent_at_utc_ms !== null);
      return [
        { k: "approval", v: "REVOKED", note: sent ? "a request was sent before the revoke · no run linked · prepare again for a new approval" : "nothing was sent · prepare again for a new approval", absent: false, tone: "red" },
        preflight,
        { k: "run_id", v: "UNBOUND", note: sent ? "not linked" : NO_RUN_CREATED, absent: true, title: NOSEL },
      ];
    }
    case "refused": // S12-P7 (DX-335)
      return [
        { k: "plan", v: "refused", note: "nothing will run · read the refusal on the Experiment card", absent: false, tone: "red" },
        { k: "run_id", v: "UNBOUND", note: NO_RUN_CREATED, absent: true, title: NOSEL },
      ];
    default:
      return [
        { k: "preflight", v: "NOT_CREATED", note: "JIT at dispatch, after approval", absent: true, title: "no preflight before approval · the dispatcher takes it at dispatch" },
        { k: "run_id", v: "UNBOUND", note: "awaiting your approval", absent: true, title: NOSEL },
        { k: "progress", v: "UNBOUND", note: "no run admitted", absent: true, title: NOSEL },
        { k: "evidence", v: "UNBOUND", note: "no run bound", absent: true, title: NOSEL },
      ];
  }
}

export function resultsStatus(view: VerifyView): string {
  if (view === "intent") return RESULTS_STATUS.intent;
  if (view === "running") return RESULTS_STATUS.running;
  if (view === "quota" || view === "rejected" || view === "expired" || view === "revoked") return RESULTS_STATUS.quota;
  if (view === "refused") return RESULTS_STATUS.refused; // S12-P7 (DX-335)
  return RESULTS_STATUS.review;
}

/* --------------------------------------------------------- Experiment card */

/** `planned 1 · reused 0 · admitted 0 · not started 1 · skipped 0` from the server's counts, verbatim. */
export function countsLine(counts: AiNativeExperimentAxis["counts"]): string {
  return `planned ${counts.planned_nodes} · reused ${counts.reused_nodes} · admitted ${counts.admitted_new_runs} · not started ${counts.not_started_nodes} · skipped ${counts.skipped_nodes}`;
}

/** What the plan keeps and changes, from its own spec (the server's EXPERIMENT_PLAN card lines, mirrored). */
export function planLines(spec: AiNativeProbeSpec): { keeps: string; changes: string } {
  const keeps: string[] = [];
  keeps.push(spec.source.kind === "REGISTERED_ALPHA_VERSION" ? `source ${spec.source.alpha_version_id}` : `source ${spec.source.revision_id} · not registered yet`);
  keeps.push(spec.data ? `${spec.data.dataset_id} · ${spec.data.symbol} ${spec.data.timeframe}` : "data NOT_RESOLVED");
  keeps.push(spec.windows ? `windows ${spec.windows.is.start} → ${spec.windows.holdout.end_exclusive} · fixed windows · no folds` : "windows NOT_RESOLVED");
  const changes: string[] = [pinsText(spec.pins as AiNativePreviewPins)];
  if (spec.random_seed !== null) changes.push(`seed ${spec.random_seed}`);
  if (spec.baseline_run_id !== null) changes.push(`compare with ${spec.baseline_run_id}`);
  return { keeps: keeps.join(" · "), changes: changes.join(" · ") };
}

/** `1 new run · <profile> fixed · 1 trial` from the plan budget (no CPU estimate is published). */
export function willRun(plan: AiNativePlanRevision): string {
  return `${plan.budget.new_runs} new run · ${plan.budget.profile_id} fixed · ${plan.budget.max_trials} trial`;
}

/* ---------------------------------------------------------- live region */

// S10 lead (PV14, F13-02): the live region says the typed words for a command state this client does not know.
function announcedCommandState(state: string): string {
  return Object.prototype.hasOwnProperty.call(COMMAND_VIEW, state) ? state : UNSUPPORTED_COMMAND;
}

export function approvalAnnouncement(approval: AiNativeApproval, command: AiNativeCommandSummary, runtime: string | null): string {
  return `${approval.approval_id} · ${INTENT_LABEL} · ${command.command_id} ${announcedCommandState(command.state)}${command.run_id ? ` · ${runLabel(command.run_id, runtime)}` : ""}`;
}

/** What makes a command transition (state and linked run), so a reason or sequence change alone is not said again. */
export function commandTransitionKey(command: Pick<AiNativeCommandSummary, "command_id" | "state" | "run_id">): string {
  return `${command.command_id}:${command.state}:${command.run_id ?? ""}`;
}

export function commandAnnouncement(command: AiNativeCommandSummary, runtime: string | null): string {
  return `${command.command_id} · ${announcedCommandState(command.state)}${command.run_id ? ` · ${runLabel(command.run_id, runtime)}` : ""}${command.reason_code ? ` · ${command.reason_code}` : ""}`;
}

export function reconcileAnnouncement(receipt: AiNativeReconcileReceipt, runtime: string | null): string {
  return `${receipt.reconcile_id} · reconcile ${receipt.answer} · ${receipt.method}${receipt.run_id ? ` · ${runLabel(receipt.run_id, runtime)}` : ""}${receipt.reason_code ? ` · ${receipt.reason_code}` : ""}`;
}

/* ------------------------------------------------------- prepare (entry) */

/** The probe a registered version asks for, from what the reader already chose: no window, seed or fee is invented (`G:885`). */
export function probeSpecFrom(input: {
  receipt: Pick<AiNativeRegistrationReceipt, "alpha_id" | "alpha_version_id" | "source_digest">;
  binding: Pick<AiNativeMarketBinding, "dataset_id" | "symbol" | "timeframe"> | null;
  pins: AiNativePreviewPins | null;
}): AiNativeProbeSpecInput {
  const { receipt, binding } = input;
  return {
    source: { kind: "REGISTERED_ALPHA_VERSION", alpha_id: receipt.alpha_id, alpha_version_id: receipt.alpha_version_id, digest: receipt.source_digest },
    data: binding && binding.dataset_id ? { dataset_id: binding.dataset_id, symbol: binding.symbol, timeframe: binding.timeframe } : null,
    windows: null,
    random_seed: null,
    baseline_run_id: null,
    pins: input.pins ?? {},
  };
}

/** The question a prepared probe carries [SUY RA]: names the version and the profile, nothing more. */
export function probeQuestion(alphaVersionId: string): string {
  return `Quick QuantBT probe of ${alphaVersionId} on the fixed imported profile`;
}

/** One registered version of the cold-entry picker (registered section only; upstream fields verbatim). */
export interface ProbeSourceRow {
  key: string;
  alphaId: string;
  versionId: string | null;
  label: string;
  lifecycle: string;
  /** `sha256:<hex>` of the registered bytes, from the upstream row's `source_digest`; null when it is not published. */
  digest: string | null;
}

/** The registered section of `GET authoring/sources`, never merged with drafts; a row without a version id is a built-in. */
export function probeSources(sources: AiNativeAuthoringSources | null): ProbeSourceRow[] {
  if (!sources || sources.registered.availability !== "AVAILABLE") return [];
  return sources.registered.entries.flatMap((entry, index) => {
    const alphaId = nativeField(entry, ["alpha_id"]);
    if (alphaId === null) return [];
    const versionId = nativeField(entry, ["alpha_version_id"]);
    const raw = nativeField(entry, ["source_digest"]);
    const digest = raw === null ? null : /^[0-9a-f]{64}$/.test(raw) ? `sha256:${raw}` : /^sha256:[0-9a-f]{64}$/.test(raw) ? raw : null;
    return [
      {
        key: `${alphaId}:${versionId ?? index}`,
        alphaId,
        versionId,
        label: nativeField(entry, ["version_label"]) ?? "version not published",
        lifecycle: nativeField(entry, ["lifecycle_state"]) ?? "lifecycle not published",
        digest,
      },
    ];
  });
}

/* ----------------------------------------------------------------- reads */

interface Held<T> extends Revalidated<T> {
  unchanged: number;
}

/** A write's answer as the cached copy (no validator yet). */
export function heldCopy<T>(body: T): Held<T> {
  return { body, etag: null, unchanged: 0 };
}

/** S6-A1: the options of one revalidatable read (ETag, `304` keeps the held copy, S5 backoff), shared by `useRead` and the batch command reads. */
export function readOptions<T>(client: QueryClient, key: readonly unknown[], enabled: boolean, read: (etag: string | null, signal: AbortSignal) => Promise<Fresh<T>>, poll?: (body: T) => boolean) {
  return {
    queryKey: key,
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: poll
      ? (query: { state: { data: Held<T> | undefined } }) => {
          const data = query.state.data;
          return data && poll(data.body) ? commandPollDelay(data.unchanged) : false;
        }
      : undefined,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Held<T>> => {
      const held = client.getQueryData<Held<T>>(key);
      const answer = await read(held?.etag ?? null, signal);
      if (answer !== NOT_MODIFIED) return { ...answer, unchanged: held && held.etag !== null && held.etag === answer.etag ? held.unchanged + 1 : 0 };
      if (held) return { ...held, unchanged: held.unchanged + 1 };
      const again = await read(null, signal);
      if (again === NOT_MODIFIED) throw new Error("The read answered 304 with no copy held.");
      return { ...again, unchanged: 0 };
    },
  };
}

function useRead<T>(key: readonly unknown[], enabled: boolean, read: (etag: string | null, signal: AbortSignal) => Promise<Fresh<T>>, poll?: (body: T) => boolean) {
  const client = useQueryClient();
  return useQuery(readOptions(client, key, enabled, read, poll));
}

export function useExperimentList(actor: string, workspace: string, sessionId: string | null, enabled: boolean) {
  return useRead<AiNativeExperimentListPage>(aiNativeKeys.experiments(actor, workspace, sessionId), enabled && sessionId !== null, (etag, signal) =>
    experimentsApi.list({ sessionId, etag, signal }),
  );
}

export function useExperiment(actor: string, workspace: string, experimentId: string | null) {
  return useRead<AiNativeExperimentDetail>(aiNativeKeys.experiment(actor, workspace, experimentId ?? "@none"), experimentId !== null, (etag, signal) =>
    experimentsApi.get(experimentId as string, { etag, signal }),
  );
}

export function usePlan(actor: string, workspace: string, planRevisionId: string | null) {
  return useRead<AiNativePlanRevision>(aiNativeKeys.plan(actor, workspace, planRevisionId ?? "@none"), planRevisionId !== null, (etag, signal) =>
    experimentsApi.plan(planRevisionId as string, { etag, signal }),
  );
}

/** The command read, polled with ETag while it can still change (2 s → 10 s, stop when settled). */
export function useCommandRead(actor: string, workspace: string, commandId: string | null) {
  return useRead<AiNativeCommandRead>(
    aiNativeKeys.command(actor, workspace, commandId ?? "@none"),
    commandId !== null,
    (etag, signal) => experimentsApi.command(commandId as string, { etag, signal }),
    keepPolling,
  );
}

// S6-A1
/* ------------------------------------------------------ plan spec kinds */

/** True for a `FIXED_WINDOW_BATCH` spec (S6-B1 DX-166); the S5 probe spec has no `kind`. */
export function isBatchSpec(spec: AiNativePlanRevision["spec"]): spec is AiNativeBatchSpec {
  return (spec as { kind?: unknown }).kind === "FIXED_WINDOW_BATCH";
}

/** The probe spec of a plan, or null for a batch. */
export function probeSpecOf(plan: AiNativePlanRevision | null): AiNativeProbeSpec | null {
  return plan && !isBatchSpec(plan.spec) ? plan.spec : null;
}

/** The source a plan binds: the probe's, or the batch baseline config's (else its first config). */
export function specSource(spec: AiNativePlanRevision["spec"]): AiNativeProbeSpec["source"] | null {
  if (!isBatchSpec(spec)) return spec.source;
  const baseline = spec.configs.find((config) => config.config_key === spec.baseline_config_key) ?? spec.configs[0] ?? null;
  return baseline ? baseline.source : null;
}
// end S6-A1
