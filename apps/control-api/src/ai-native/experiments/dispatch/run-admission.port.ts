/**
 * S5-B2 · the run authority as AI Native sees it (DX-156): one port for
 * preflight, preflight read, run create, requested-spec read (link verify),
 * progress read and evidence availability, plus a second port for a command
 * lookup by client intent that the authority does not publish yet (BR-14).
 *
 * Bindings: REAL (`real-run-admission.ts`, the in-process upstream services
 * called with the request's own PortalUser where upstream takes one) and
 * FIXTURE (`fixture-run-admission.ts`, canonical `packages/contracts/fixtures/`
 * bodies verbatim behind `FEATURE_AI_NATIVE_FIXTURE_RUNS`). One deployment is
 * one runtime; a command of the other runtime is never sent through it.
 *
 * Every call RESOLVES, never rejects: an upstream refusal is `REFUSED` with
 * its HTTP status, native code, fixed message and typed details; an untyped
 * exception is `FAILED` with nothing parsed out of it; a call the binding has
 * no canonical body for is `ABSENT` (nothing was sent). Callers classify by
 * status + native code only, never by message text (DX-148).
 *
 * What this port never does: keep a PortalUser beyond one call, mint or
 * derive an upstream id (`rpft_…`, `rrun_…` arrive verbatim; the private
 * `stableId` is never re-implemented, Q-03), retry, or open SQL of its own.
 */

import type { PortalUser } from "../../../domain";
import type { ResearchScope } from "../../../research/contracts";
import type { ResearchExecutionRefusals } from "../../../research/evidence.contract";
import type { ResearchPreflightResponse, ResearchRequestedSpec } from "../../../research/preflight.contract";
import type { ResearchRunRequestedSpecResponse } from "../../../research/progress.service";
import type { ResearchRunCreateRequest, ResearchRunCreateResponse } from "../../../research/run-create.contract";
import type { AiNativeExperimentRuntime } from "../../session.contract";
import type { ResearchComputeOccupancy } from "../../../research/compute-occupancy"; // W2A U-R4

/** DI token of the run authority port (REAL or FIXTURE, one per deployment). */
export const AI_NATIVE_RUN_ADMISSION = Symbol("AI_NATIVE_RUN_ADMISSION");
/** DI token of the command lookup by client intent (BR-14); bound to `UnavailableCommandLookup` until the authority publishes one. */
export const AI_NATIVE_RUN_COMMAND_LOOKUP = Symbol("AI_NATIVE_RUN_COMMAND_LOOKUP");

/** The outcome of one upstream call; never a thrown error. */
export type UpstreamResult<T> =
  | { kind: "OK"; status: number; body: T }
  | {
    kind: "REFUSED";
    status: number;
    code: string;
    /** The upstream fixed-vocabulary message, stored verbatim and never parsed. */
    message: string | null;
    /** Typed upstream details (`gate`, `retry_after_seconds`, `field_path(s)`), verbatim. */
    details: Record<string, unknown> | null;
  }
  | { kind: "FAILED" }
  | { kind: "ABSENT"; reason_code: string };

/** `run_admission` exactly as the preflight route composes it (`RS/preflight.controller.ts:93-115`). */
export interface RunAdmissionFacts {
  may_create_run: boolean;
  code: string | null;
  message: string | null;
  field_path: readonly string[];
}

export type PreflightBody = ResearchPreflightResponse & { run_admission?: RunAdmissionFacts };

/** The evidence availability facts of a run, verbatim from the Evidence Hub (`RS/evidence.contract.ts:257-266, :573-575`). */
export interface EvidenceAvailabilityBody {
  availability: { state: string; reason_code: string | null };
  readiness: string;
  revision: string | null;
  as_of_utc_ms: number;
  /** S12-A3 W2B (F10b): the Hub's `core.execution_refusals` verbatim; null when the run's source did not publish it. */
  execution_refusals?: ResearchExecutionRefusals | null;
}

/**
 * S12-P2B (BR-80, BR-89, BR-14 consumer half): one Run Library row's status facts, verbatim
 * (`RS/run-library.contract.ts` item `status`, `status_basis.kind`, `binding.alpha_*`, `created_at_utc_ms`).
 * A status of a LEGACY_RECORDED_STATUS row is never live (callers treat it as unreadable).
 */
export interface RunLibraryStatusFact {
  run_id: string;
  status: string;
  status_basis: "DURABLE_LIFECYCLE" | "LEGACY_RECORDED_STATUS";
  alpha_id: string | null;
  alpha_version_id: string | null;
  created_at_utc_ms: number;
}

/** S12-P2B (BR-72): the Hub core facts an exact reuse compares, verbatim (`RS/evidence.contract.ts` core, scope-only read). */
export interface HubCoreFacts {
  run_id: string;
  revision: string | null;
  readiness: string;
  availability_state: string;
  requested_spec_digest: string | null;
  effective_spec_digest: string | null;
  dataset_binding_digest: string | null;
  manifest_digest: string | null;
  source_transform_digest: string | null;
  engine_version: string | null;
  source_adapter_id: string | null;
}

/** S12-P2B: the Run Library `ids` poll bound of one read (`RS/run-library.contract.ts:45-46`). */
export const RUN_LIBRARY_IDS_MAX = 50;

export interface AiNativeRunAdmission {
  readonly runtime: AiNativeExperimentRuntime;
  /** False when the binding has no canonical run-create answer (FIXTURE): the dispatcher stops before an attempt is recorded. */
  readonly canCreate: boolean;
  preflight(user: PortalUser, scope: ResearchScope, requestedSpec: ResearchRequestedSpec, requestId: string): Promise<UpstreamResult<PreflightBody>>;
  /** Scope-only read of a stored preflight (its expiry), `RS/preflight.service.ts:209`. */
  preflightGet(scope: ResearchScope, preflightToken: string): Promise<UpstreamResult<PreflightBody>>;
  create(user: PortalUser, scope: ResearchScope, body: ResearchRunCreateRequest, requestId: string): Promise<UpstreamResult<ResearchRunCreateResponse>>;
  /** Scope-only, `RS/progress.service.ts:673-693`. */
  requestedSpec(scope: ResearchScope, runId: string): Promise<UpstreamResult<ResearchRunRequestedSpecResponse>>;
  /** PortalUser read (BR-20), `RS/progress.service.ts:362`. */
  progress(user: PortalUser, scope: ResearchScope, runId: string): Promise<UpstreamResult<Record<string, unknown>>>;
  /** Scope-only, `RS/evidence.service.ts:391` without a user. */
  evidenceAvailability(scope: ResearchScope, runId: string): Promise<UpstreamResult<EvidenceAvailabilityBody>>;
  /**
   * S6-B2 (DX-180, Q-05): the upstream cooperative cancel on the request's
   * PortalUser (`RS/progress.service.ts:604-616`, requester or ADMIN); the
   * `research.progress-cancel.v1` body verbatim. Optional: a binding without
   * it (FIXTURE has no canonical cancel answer, BR-77; S5 test stubs) means
   * cancel is not available, never an invented body.
   */
  cancel?(user: PortalUser, scope: ResearchScope, input: { runId: string; reason: string; requestId: string }): Promise<UpstreamResult<Record<string, unknown>>>;
  /**
   * S12-P2B (BR-80, BR-89): scope-only status of up to `RUN_LIBRARY_IDS_MAX` runs through the Run Library `ids` poll
   * (`ResearchRunLibraryService.list(scope, { ids })`), no PortalUser. Optional: absent (FIXTURE, S5 stubs) → callers
   * fall back to the per-run `progress(user, …)` read; a run missing from the answer is unreadable, never absent.
   */
  runStatuses?(scope: ResearchScope, runIds: readonly string[]): Promise<UpstreamResult<RunLibraryStatusFact[]>>;
  /**
   * S12-P2B (BR-14 consumer half): one scope-only Run Library page of one alpha, newest first (≤ `RUN_LIBRARY_IDS_MAX`).
   * Used only to list unproven candidates after the preflight TTL; a candidate is never linked.
   */
  runsOfAlpha?(scope: ResearchScope, alphaId: string, limit: number): Promise<UpstreamResult<RunLibraryStatusFact[]>>;
  /** S12-P2B (BR-72): scope-only Hub core facts of a run (`ResearchEvidenceService.hub(scope, run)` without a user). */
  hubCore?(scope: ResearchScope, runId: string): Promise<UpstreamResult<HubCoreFacts>>;
  /**
   * W2A U-R4 (A3 §6.2, §11.2): the scope-only compute occupancy of the workspace (`ResearchRunCreateService.occupancy`,
   * no PortalUser), the same counts the Research HEAVY claim decides on. Pacing and the dispatch permit consult it before
   * a send; the claim stays the canonical decision. Optional: absent (FIXTURE, older stubs) → not consulted (S12 behaviour).
   */
  occupancy?(scope: ResearchScope): Promise<UpstreamResult<ResearchComputeOccupancy>>;
}

/**
 * What a lookup by `(workspace_id, client_intent_id)` can answer. A NOT_FOUND is never proof of absence here (UXB-T045).
 *
 * A3 U-R1 (BR-14, BR-63): with the producer lookup bound (`real-command-lookup.ts`), absence is answered only with its
 * proof: NOT_ADMITTED names why no send of this command can be (or have been) admitted under the intent; OPEN says a
 * send may still be admitted until `open_until_utc_ms` (the latest live preflight of the sent tokens); UNAVAILABLE is
 * "not readable" (refused, lost membership, producer off), never "not created".
 */
export type CommandLookupResult =
  | { kind: "FOUND"; run_id: string; dispatch_state?: "PENDING" | "DISPATCHED" }
  | { kind: "NOT_FOUND" }
  | { kind: "NOT_ADMITTED"; proof: CommandLookupProof }
  | { kind: "OPEN"; open_until_utc_ms: number }
  | { kind: "UNAVAILABLE"; reason_code: string };

/**
 * A3 U-R1: INTENT_CLOSED = nothing holds the intent and every sent preflight is expired or gone (the producer accepts a new
 * intent only with a live preflight under the intent lock); INTENT_BOUND_ELSEWHERE = the intent holds another actor's or
 * another request's run, so this command's request was never accepted under it; INTENT_HELD_WITHOUT_RUN = an attempt row
 * without a producer row holds the intent (not a P10 acceptance), so no create under it can be accepted.
 */
export type CommandLookupProof = "INTENT_CLOSED" | "INTENT_BOUND_ELSEWHERE" | "INTENT_HELD_WITHOUT_RUN";

export interface AiNativeRunCommandLookup {
  /** `sent.preflightTokens`: every preflight token this command sent under the intent (its attempt rows). */
  byClientIntent(scope: ResearchScope, clientIntentId: string, sent?: { preflightTokens: readonly string[] }): Promise<CommandLookupResult>;
}

/** BR-14: the run authority publishes no command lookup; every reconcile skips this step with `LOOKUP_UNAVAILABLE_BR14`. */
export class UnavailableCommandLookup implements AiNativeRunCommandLookup {
  async byClientIntent(): Promise<CommandLookupResult> {
    return { kind: "UNAVAILABLE", reason_code: "LOOKUP_UNAVAILABLE_BR14" };
  }
}

/** A typed upstream failure (`Research*Error`: stable `code`, HTTP `status`, optional typed `details`); its message is kept, never parsed. */
export function upstreamRefusal(error: unknown): UpstreamResult<never> {
  if (typeof error === "object" && error !== null) {
    const { code, status, name, message, details } = error as { code?: unknown; status?: unknown; name?: unknown; message?: unknown; details?: unknown };
    if (typeof code === "string" && typeof status === "number" && typeof name === "string" && name.startsWith("Research")) {
      return {
        kind: "REFUSED",
        status,
        code,
        message: typeof message === "string" && message.length > 0 ? message.slice(0, 1_024) : null,
        details: typeof details === "object" && details !== null && !Array.isArray(details) ? { ...(details as Record<string, unknown>) } : null,
      };
    }
  }
  return { kind: "FAILED" };
}
