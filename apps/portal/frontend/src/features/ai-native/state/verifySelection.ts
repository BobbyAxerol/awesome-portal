/**
 * AI Native Loop — 04 recover default selection (S11-A1, F9-07, decided).
 *
 * DX-184 selects the first node needing attention. In the recover view
 * (spec 04 §3 A3, C05 `selected_node`) the only attention left after a
 * reconcile is often the expired remaining scope: PLANNED nodes whose one
 * answer is `experiments.review_remaining`, an experiment-level action the
 * header CTA already offers. Selecting such a node shows nothing to act on
 * and forced a click on the node with the run. Rule (FE, view only):
 *
 *  1. a node whose attention names a node-level action → that node (DX-184);
 *  2. else, with only review-remaining attention, the node whose command
 *     moved last and carries a run id (the reconciled / admitted one);
 *  3. else nothing: the server's default stands.
 *
 * The pick is a snapshot read with `node_id` (the S6 selection read), never
 * the BR-78 POST: the person did not choose it, so nothing is stored.
 */

import type { AiNativeNodeAttention, AiNativeNodeView } from "../api/types";

const EXPERIMENT_LEVEL = new Set(["experiments.review_remaining"]);

function nodeLevel(row: Pick<AiNativeNodeAttention, "next_action_ids">): boolean {
  return row.next_action_ids.some((action) => !EXPERIMENT_LEVEL.has(action));
}

/** The recover default node, or null when DX-184's default already fits (or nothing applies). */
export function recoverDefaultNode(nodes: readonly AiNativeNodeView[], attention: readonly AiNativeNodeAttention[] | null | undefined): string | null {
  const rows = attention ?? [];
  if (rows.length === 0) return null;
  const actionable = rows.find(nodeLevel);
  if (actionable) return actionable.node_id;
  const moved = nodes
    .filter((node) => node.command !== null && node.command.run_id !== null)
    .sort((left, right) => (right.command?.updated_at_utc_ms ?? 0) - (left.command?.updated_at_utc_ms ?? 0));
  return moved[0]?.node_id ?? null;
}
