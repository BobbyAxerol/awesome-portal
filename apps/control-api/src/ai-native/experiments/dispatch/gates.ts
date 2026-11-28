/**
 * S6-B2 · the own dispatch gates of new work (DX-173, DX-174, DX-177…DX-179):
 * the approval effective with its revocation (EXPIRED / REVOKED), the
 * approval's revision still the head of its experiment (PLAN_SUPERSEDED) and
 * the experiment's dispatch control (DISPATCH_PAUSED). One predicate, read
 * inside the caller's transaction, used by dispatcher steps D0 and D3 (under
 * the experiment lock, then the command lock), by route 12 and by route 9;
 * the reconcile replay uses the approval and pause parts only (a replay
 * resends an intent that is already out, never new work).
 *
 * A3-D (A3 §6.3) · the same predicate as the dispatch PERMIT: an ordered list
 * of checks (`DISPATCH_PERMIT_CHECKS`), each `(facts, now, scope) → reason |
 * null`, the first refusal wins. Added here: the approved binding (when the
 * caller read the command and its node, as D0 and D3 do): the approval's
 * manifest digest is still its revision's, the command's node is one the
 * approval names and the command's requested-spec digest is the node's
 * (`PLAN_BINDING_CHANGED`). Current actor / workspace authorization is the
 * caller's transaction itself (`withActor` re-reads the membership in every
 * unit, so a removed member's D3 fails before the send); the runtime binding
 * is D0's own check. Extension point (A3-E session / grant revalidation,
 * effective budget): `readGateFacts(…, { extensions })` carries extra facts
 * and `dispatchPermitRefusal(…, checks)` takes an extended list; a check
 * reads only `facts` and never writes.
 *
 * W2A (A3 §6.3, §10.2, §11.2) · two checks appended, both reading facts the
 * dispatcher read just before the transaction (never a network or pool call
 * inside it):
 * - `authority` (A3-E §2): the work's own authority binding, when the caller
 *   carries one (the batch runner's DURABLE_GRANT), through the one shared
 *   rule `authorityRefusal(binding, facts, "DISPATCH", now, expect)`; a
 *   page-driven dispatch carries none (its Portal session is the guarded
 *   request itself) and the check does not apply;
 * - `resource`: the workspace's compute occupancy (`COMPUTE_CAPACITY_HELD`
 *   when no unit is there for a new HEAVY job, `COMPUTE_OCCUPANCY_NOT_READABLE`
 *   when the read was refused or failed, `COMPUTE_OCCUPANCY_STALE` when it is
 *   older than `PERMIT_OCCUPANCY_MAX_AGE_MS`). The Research HEAVY claim stays
 *   the canonical decision; this check keeps a send from queueing behind (or
 *   jumping) the authority it already read. A resource refusal is not a
 *   failure of the command: the dispatcher leaves it READY (`WAIT_PERMIT_REASONS`).
 *
 * What it never does: write, call upstream, or decide anything the run
 * authority decides (it never sees this permit, BR-75).
 */

import { authorityRefusal, type AiNativeAuthorityBinding, type AuthorityFacts } from "../../authority/session-authority"; // W2A (A3-E §2)
import type { ResearchComputeOccupancy } from "../../../research/compute-occupancy"; // W2A U-R4
import { approvalEffectiveWithRevocation, dispatchControlOf } from "../batch.logic";
import type { AiNativeExperimentsTx, ApprovalRow, CommandRow, PlanNodeRow } from "../experiments.store";

export type OwnGateReason = "APPROVAL_EXPIRED" | "APPROVAL_REVOKED" | "PLAN_SUPERSEDED" | "DISPATCH_PAUSED"
  /* A3-D (A3 §6.3) */ | "PLAN_BINDING_CHANGED";

/** NEW_WORK = a dispatch (D0, D3, route 9, route 12); REPLAY = a reconcile resend of an intent already out. */
export type PermitScope = "NEW_WORK" | "REPLAY";

export interface DispatchGateFacts {
  approval: ApprovalRow;
  revokedAtUtcMs: number | null;
  paused: boolean;
  controlSeq: number;
  headPlanRevisionId: string | null;
  /** A3-D: the approval's own revision digest as stored now (null: the revision could not be read). Absent: not read. */
  approvalRevisionDigest?: string | null;
  /** A3-D: the command and node about to be sent (D0 / D3); absent where the caller decides for an experiment, not a command. */
  binding?: { command: Pick<CommandRow, "node_id" | "requested_spec_digest">; node: Pick<PlanNodeRow, "node_id" | "requested_spec_digest"> | null };
  /** A3-D: facts an extending check reads (A3-E: session / grant revalidation, effective budget); never read by the base checks. */
  extensions?: Readonly<Record<string, unknown>>;
}

/** W2A: the authority facts of the work's own binding (A3-E), read just before the transaction, or not readable. */
export type PermitAuthorityFact =
  | { state: "READ"; binding: AiNativeAuthorityBinding | null; facts: AuthorityFacts; expect: { actorUserId: string; workspaceId: string } }
  | { state: "NOT_READABLE" };

/** W2A U-R4: the compute occupancy read just before the transaction (OK body), or why it is not readable. */
export type PermitResourceFact =
  | { state: "READ"; occupancy: Pick<ResearchComputeOccupancy, "heavy_eligible" | "heavy_refusal" | "observed_at_utc_ms"> }
  | { state: "NOT_READABLE"; reason_code: string };

/** W2A U-R4: an occupancy read older than this at the permit is refused (stale, read it again). */
export const PERMIT_OCCUPANCY_MAX_AGE_MS = 15_000;

/**
 * W2A: the permit refusals that leave a command READY (a wait, never a failure of the command): the resource ones, and
 * authority facts that could not be read at that moment (a transient read, not a refusal of the person).
 */
export const WAIT_PERMIT_REASONS: ReadonlySet<string> = new Set(["COMPUTE_CAPACITY_HELD", "COMPUTE_OCCUPANCY_NOT_READABLE", "COMPUTE_OCCUPANCY_STALE",
  "AUTHORITY_FACTS_UNAVAILABLE"]);

/** One permit check: the reason it refuses, or null. Pure; `scopes` lists where it applies. */
export interface DispatchPermitCheck {
  readonly id: string;
  readonly scopes: readonly PermitScope[];
  refusal(facts: DispatchGateFacts, nowUtcMs: number): string | null;
}

const BOTH: readonly PermitScope[] = ["NEW_WORK", "REPLAY"];

/** The base checks in order (S6-B2 order kept: approval, head, pause; then the A3-D binding). */
export const DISPATCH_PERMIT_CHECKS: readonly DispatchPermitCheck[] = Object.freeze([
  {
    id: "approval",
    scopes: BOTH,
    refusal: (facts, now) => {
      const effective = approvalEffectiveWithRevocation(facts.approval, now, facts.revokedAtUtcMs);
      if (effective === "REVOKED") return "APPROVAL_REVOKED";
      return effective !== "VALID" ? "APPROVAL_EXPIRED" : null;
    },
  },
  { id: "head", scopes: ["NEW_WORK"], refusal: (facts) => (facts.headPlanRevisionId !== facts.approval.plan_revision_id ? "PLAN_SUPERSEDED" : null) },
  { id: "pause", scopes: BOTH, refusal: (facts) => (facts.paused ? "DISPATCH_PAUSED" : null) },
  {
    id: "binding",
    scopes: ["NEW_WORK"],
    refusal: (facts) => {
      if (facts.approvalRevisionDigest !== undefined && facts.approvalRevisionDigest !== facts.approval.execution_manifest_digest) return "PLAN_BINDING_CHANGED";
      const binding = facts.binding;
      if (!binding) return null;
      if (!facts.approval.node_ids.includes(binding.command.node_id)) return "PLAN_BINDING_CHANGED";
      if (!binding.node || binding.node.node_id !== binding.command.node_id || binding.node.requested_spec_digest !== binding.command.requested_spec_digest) {
        return "PLAN_BINDING_CHANGED";
      }
      return null;
    },
  },
  {
    // W2A (A3-E §2): the same session / grant rule as the gateway and the runner, just before the side effect.
    id: "authority",
    scopes: ["NEW_WORK"],
    refusal: (facts, now) => {
      const authority = facts.extensions?.authority as PermitAuthorityFact | undefined;
      if (!authority) return null;
      if (authority.state === "NOT_READABLE") return "AUTHORITY_FACTS_UNAVAILABLE";
      return authorityRefusal(authority.binding, authority.facts, "DISPATCH", now, authority.expect);
    },
  },
  {
    // W2A U-R4: resource eligibility from the one occupancy authority.
    id: "resource",
    scopes: ["NEW_WORK"],
    refusal: (facts, now) => {
      const resource = facts.extensions?.resource as PermitResourceFact | undefined;
      if (!resource) return null;
      if (resource.state === "NOT_READABLE") return "COMPUTE_OCCUPANCY_NOT_READABLE";
      if (now - resource.occupancy.observed_at_utc_ms > PERMIT_OCCUPANCY_MAX_AGE_MS) return "COMPUTE_OCCUPANCY_STALE";
      return resource.occupancy.heavy_eligible ? null : "COMPUTE_CAPACITY_HELD";
    },
  },
] satisfies DispatchPermitCheck[]);

/**
 * The facts of the gate for one approval (inside the caller's transaction, after its locks). `options.binding` (D0 / D3)
 * adds the command / node binding and the approval revision's stored digest; `options.extensions` rides along for
 * extending checks.
 */
export async function readGateFacts(tx: AiNativeExperimentsTx, approval: ApprovalRow,
  options: { binding?: DispatchGateFacts["binding"]; extensions?: DispatchGateFacts["extensions"] } = {}): Promise<DispatchGateFacts> {
  const revocation = (await tx.revocationsOfApprovals([approval.approval_id]))[0] ?? null;
  const control = dispatchControlOf(await tx.controlsOfExperiment(approval.experiment_id, 1));
  const head = await tx.headPlanRevision(approval.experiment_id);
  const facts: DispatchGateFacts = { approval, revokedAtUtcMs: revocation?.at_utc_ms ?? null, paused: control.state === "PAUSED", controlSeq: control.seq,
    headPlanRevisionId: head?.plan_revision_id ?? null };
  if (options.binding) {
    const revision = head?.plan_revision_id === approval.plan_revision_id ? head : await tx.getPlanRevision(approval.plan_revision_id);
    facts.binding = options.binding;
    facts.approvalRevisionDigest = revision?.execution_manifest_digest ?? null;
  }
  if (options.extensions) facts.extensions = options.extensions;
  return facts;
}

/** A3-D: the first permit check that refuses now, or null (`checks` defaults to the base list; an extension appends to it). */
export function dispatchPermitRefusal(facts: DispatchGateFacts, nowUtcMs: number, scope: PermitScope = "NEW_WORK",
  checks: readonly DispatchPermitCheck[] = DISPATCH_PERMIT_CHECKS): string | null {
  for (const check of checks) {
    if (!check.scopes.includes(scope)) continue;
    const reason = check.refusal(facts, nowUtcMs);
    if (reason !== null) return reason;
  }
  return null;
}

/**
 * The first own gate that refuses new work now, or null. `scope: "REPLAY"` checks the approval and the pause only.
 * W2A: callers that pass no `extensions` (routes 9 / 12, continuation, reconcile) never meet the `authority` / `resource`
 * checks, so their answer stays an `OwnGateReason`; the dispatcher's D0 / D3 use `dispatchPermitRefusal` directly.
 */
export function dispatchGateRefusal(facts: DispatchGateFacts, nowUtcMs: number, scope: PermitScope = "NEW_WORK"): OwnGateReason | null {
  return dispatchPermitRefusal(facts, nowUtcMs, scope) as OwnGateReason | null;
}
