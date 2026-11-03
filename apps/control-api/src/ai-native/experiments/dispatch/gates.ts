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
 * What it never does: write, call upstream, or decide anything the run
 * authority decides (it never sees this permit, BR-75).
 */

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

/** The first own gate that refuses new work now, or null. `scope: "REPLAY"` checks the approval and the pause only. */
export function dispatchGateRefusal(facts: DispatchGateFacts, nowUtcMs: number, scope: PermitScope = "NEW_WORK"): OwnGateReason | null {
  return dispatchPermitRefusal(facts, nowUtcMs, scope) as OwnGateReason | null;
}
