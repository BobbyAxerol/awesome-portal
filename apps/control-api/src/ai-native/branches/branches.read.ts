/**
 * S11-B4 (BR-85, BR-112) · the pure reads of branches and evaluation scopes
 * that other units call inside their own transaction (the context planner,
 * the exposure ledger, the analysis cutoff hook): the effective scope of a
 * session, the ancestors whose exposure a branch child inherits, and the
 * public projection of a branch row.
 *
 * Kept free of services so any module can import it without a cycle. What it
 * never does: write, read outside the given statements, or widen an
 * inherited bound.
 */

import { effectiveScope, EVALUATION_SCOPE_READ_LIMIT, type EffectiveScope } from "../context/cutoff";
import type { AiNativeTx, BranchRow } from "../session.store";
import { AI_NATIVE_BRANCH_MAX_DEPTH, type AiNativeBranch } from "./branches.contract";

/** The public projection of a branch row. */
export function toPublicBranch(row: BranchRow): AiNativeBranch {
  return { schema_version: "ai_native.branch.v1", ...row };
}

/** The effective scope of a session read in `tx` (no statement → CAUSAL, the S10 behaviour). */
export async function scopeIn(tx: Pick<AiNativeTx, "evaluationScopes">, sessionId: string): Promise<EffectiveScope> {
  return effectiveScope(tx.evaluationScopes ? await tx.evaluationScopes(sessionId, EVALUATION_SCOPE_READ_LIMIT) : []);
}

/** One ancestor whose exposure a session inherits: rows of `session_id` delivered at or before `through_utc_ms`. */
export interface InheritedSession {
  session_id: string;
  branch_id: string;
  depth: number;
  through_utc_ms: number;
}

/**
 * The ancestors of a session, nearest first, each bounded by the through of
 * the branch below it (a grandparent row reaches a grandchild only if it was
 * delivered before the parent branched). ≤ 8 levels; [] without the statement.
 */
export async function inheritedSessions(tx: Pick<AiNativeTx, "branchOfSession">, sessionId: string): Promise<InheritedSession[]> {
  if (!tx.branchOfSession) return [];
  const chain: InheritedSession[] = [];
  let current = sessionId;
  let bound = Number.MAX_SAFE_INTEGER;
  for (let level = 0; level < AI_NATIVE_BRANCH_MAX_DEPTH; level += 1) {
    const branch = await tx.branchOfSession(current);
    if (!branch) break;
    bound = Math.min(bound, branch.parent_through_utc_ms);
    chain.push({ session_id: branch.parent_session_id, branch_id: branch.branch_id, depth: branch.depth, through_utc_ms: bound });
    current = branch.parent_session_id;
  }
  return chain;
}
