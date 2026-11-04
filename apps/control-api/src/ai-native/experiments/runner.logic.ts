/**
 * S12-P2A (QF-04-14, QE-T036, A2 §9.6) · the batch runner's pure rules: the
 * three-axis projection, the actor re-check and the step keys.
 *
 * Projection (`runnerStatusOf`), first rule that applies:
 * - consent: NONE without a row; ACTIVE for an ACTIVE / HELD / DONE
 *   continuation; EXPIRED for STOPPED `APPROVAL_EXPIRED`; REVOKED for STOPPED
 *   `APPROVAL_REVOKED` / `APPROVER_MEMBERSHIP_ENDED`; STOPPED otherwise (its
 *   reason: `USER_STOPPED`, `PLAN_SUPERSEDED`, `DISPATCH_PAUSED`,
 *   `NODE_NEEDS_REVIEW`, `RUN_BUDGET_EXHAUSTED`).
 * - execution: DONE for DONE; WAITING_APPROVAL for STOPPED
 *   `APPROVAL_EXPIRED` and HELD `RECONCILE_REQUIRED` (the person must act);
 *   FAILED for STOPPED `NODE_NEEDS_REVIEW`; WAITING_RESOURCE for HELD
 *   `NODE_WAITING_RESOURCE`; for ACTIVE: STEPPING while a runner lease of
 *   this continuation is live, WAITING_RESOURCE after a DEFERRED step,
 *   FAILED after an ACTOR_INELIGIBLE / REFUSED step (its reason), else IDLE;
 *   IDLE otherwise.
 * - runner presence: NOT_DEPLOYED with the deployment's reason; ABSENT
 *   (`RUNNER_NEVER_SEEN` / `RUNNER_HEARTBEAT_STALE`) when no live runner beat
 *   within `RUNNER_PRESENCE_WINDOW_MS`; PRESENT otherwise.
 * - driver: BACKEND_RUNNER when consent is ACTIVE, the continuation is
 *   ACTIVE or HELD and a runner is PRESENT; PAGE_FALLBACK for the same
 *   continuation without a present runner; NONE otherwise.
 *
 * What it never does: write, read a store, or treat consent as proof that a
 * backend is running.
 */

import type { PortalUser } from "../../domain";
import type { AiNativeBatchContinuation, AiNativeBatchRunnerStatus } from "./experiments.contract";
import type { RunnerLeaseRow, RunnerStepOutcome } from "./dispatch/runner.store";

/**
 * Thrown inside route 12's claim transaction when this runner's lease moved on (another token, expired): nothing is written.
 * It lives here (no runtime imports) so the PostgreSQL unit can pass it through untyped-error mapping without a cycle.
 */
export class RunnerLeaseLost extends Error {
  constructor() {
    super("runner lease lost");
    this.name = "RunnerLeaseLost";
  }
}

/** Runner pass interval (the turn worker's sweep pattern). */
export const RUNNER_TICK_MS = 5_000;
/** A runner whose newest beat is older than this is ABSENT (covers one bounded pass: a few steps of dispatch timeout + pacing read). */
export const RUNNER_PRESENCE_WINDOW_MS = 90_000;
/** Experiments one pass may step. */
export const RUNNER_PASS_LIMIT = 4;
// S12-P9 (DX-337, code review #3)
/**
 * How long a START whose last step could not progress waits before it is a candidate again. Without it a HELD node, a refusal or an
 * ineligible person is stepped on every tick and keeps one of the pass's slots; the derived continuation still decides each step.
 */
export const RUNNER_RETRY_AFTER_MS: Readonly<Partial<Record<RunnerStepOutcome, number>>> = { HELD: 15_000, REFUSED: 60_000, ACTOR_INELIGIBLE: 60_000 };
// end S12-P9

export type RunnerDeployment =
  | { deployed: true }
  | { deployed: false; reason_code: "RUNNER_FLAGS_OFF" | "RUNNER_DEPENDENCY_REQUIRED" | "RUNNER_ACTOR_RESOLVER_ABSENT" };

export interface RunnerStatusFacts {
  experimentId: string;
  continuation: AiNativeBatchContinuation | null;
  lease: RunnerLeaseRow | null;
  newestHeartbeatUtcMs: number | null;
  deployment: RunnerDeployment;
  nowUtcMs: number;
}

const REVOKED = new Set(["APPROVAL_REVOKED", "APPROVER_MEMBERSHIP_ENDED"]);

export function runnerStatusOf(facts: RunnerStatusFacts): AiNativeBatchRunnerStatus {
  const c = facts.continuation;
  const lease = facts.lease && c && c.continuation_id !== null && facts.lease.continuation_id === c.continuation_id ? facts.lease : null;
  const lastStep = lease && lease.last_outcome !== null && lease.last_step_at_utc_ms !== null
    ? { at_utc_ms: lease.last_step_at_utc_ms, outcome: lease.last_outcome, reason_code: lease.last_reason_code, node_id: lease.last_node_id }
    : null;

  let consent: AiNativeBatchRunnerStatus["consent_state"] = "NONE";
  let consentReason: string | null = null;
  let execution: AiNativeBatchRunnerStatus["execution_state"] = "IDLE";
  let executionReason: string | null = null;
  if (c && c.state !== "NONE") {
    if (c.state === "STOPPED") {
      consentReason = c.reason_code;
      consent = c.reason_code === "APPROVAL_EXPIRED" ? "EXPIRED" : REVOKED.has(c.reason_code ?? "") ? "REVOKED" : "STOPPED";
      if (c.reason_code === "APPROVAL_EXPIRED") [execution, executionReason] = ["WAITING_APPROVAL", "APPROVAL_EXPIRED"];
      else if (c.reason_code === "NODE_NEEDS_REVIEW") [execution, executionReason] = ["FAILED", "NODE_NEEDS_REVIEW"];
    } else {
      consent = "ACTIVE";
      if (c.state === "DONE") execution = "DONE";
      else if (c.state === "HELD") {
        executionReason = c.reason_code;
        execution = c.reason_code === "RECONCILE_REQUIRED" ? "WAITING_APPROVAL" : "WAITING_RESOURCE";
      } else if (lease && lease.lease_expires_at_utc_ms > facts.nowUtcMs) execution = "STEPPING";
      else if (lastStep?.outcome === "DEFERRED") [execution, executionReason] = ["WAITING_RESOURCE", lastStep.reason_code ?? "DISPATCH_PACING_ACTIVE"];
      else if (lastStep && (lastStep.outcome === "ACTOR_INELIGIBLE" || lastStep.outcome === "REFUSED")) [execution, executionReason] = ["FAILED", lastStep.reason_code];
    }
  }

  let presence: AiNativeBatchRunnerStatus["runner_presence"];
  if (!facts.deployment.deployed) presence = { state: "NOT_DEPLOYED", heartbeat_at_utc_ms: null, reason_code: facts.deployment.reason_code };
  else if (facts.newestHeartbeatUtcMs === null) presence = { state: "ABSENT", heartbeat_at_utc_ms: null, reason_code: "RUNNER_NEVER_SEEN" };
  else if (facts.nowUtcMs - facts.newestHeartbeatUtcMs > RUNNER_PRESENCE_WINDOW_MS) {
    presence = { state: "ABSENT", heartbeat_at_utc_ms: facts.newestHeartbeatUtcMs, reason_code: "RUNNER_HEARTBEAT_STALE" };
  } else presence = { state: "PRESENT", heartbeat_at_utc_ms: facts.newestHeartbeatUtcMs, reason_code: null };

  const steppable = consent === "ACTIVE" && (c?.state === "ACTIVE" || c?.state === "HELD");
  return {
    schema_version: "ai_native.batch_runner_status.v1",
    experiment_id: facts.experimentId,
    continuation: c,
    consent_state: consent,
    consent_reason_code: consentReason,
    execution_state: execution,
    execution_reason_code: executionReason,
    runner_presence: presence,
    driver: !steppable ? "NONE" : presence.state === "PRESENT" ? "BACKEND_RUNNER" : "PAGE_FALLBACK",
    last_step: lastStep,
    as_of_utc_ms: facts.nowUtcMs,
  };
}

/**
 * The step re-check of the START's person, read fresh from the Portal user store at each step (A2 §5.1, §9.6): the person exists, is
 * ACTIVE, not archived, has no password change pending, and — when the runtime creates REAL runs — holds the role run admission
 * requires (`ResearchRunAdmissionService`: ADMIN). Null = may step. Membership is re-checked by the experiments unit of the step itself.
 */
export function runnerActorRefusal(user: PortalUser | null, runtime: "REAL" | "FIXTURE"): string | null {
  if (user === null) return "ACTOR_NOT_FOUND";
  if (user.status !== "ACTIVE" || (user.archivedAt !== null && user.archivedAt !== undefined)) return "ACTOR_NOT_ACTIVE";
  if (user.mustChangePassword) return "ACTOR_PASSWORD_CHANGE_REQUIRED";
  if (runtime === "REAL" && user.role !== "ADMIN") return "ACTOR_ROLE_NOT_PERMITTED";
  return null;
}

/** The route-12 key of a continuation step: the same key the S11-B5 page driver sends, so either driver replays the other. */
export function continuationStepKey(continuationId: string, nodeId: string): string {
  return `continue:${continuationId}:${nodeId}`;
}

/** The one-time key of a stranded, never-sent READY command's re-lease under this runner lease (eligibility re-checks it is never sent). */
export function continuationReleaseKey(continuationId: string, nodeId: string, leaseToken: number): string {
  return `continue:${continuationId}:${nodeId}:r${leaseToken}`;
}
