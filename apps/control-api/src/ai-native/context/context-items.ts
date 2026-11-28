/**
 * S11-E1 (C1 leftover, A: §4.4) · the context item path: notes, attachments,
 * screenshots and summaries that a user action adds to one task, through the
 * one causal admission rule (`causalAdmission`, S11-C1 / S11-B4) and with a
 * fixed trust label.
 *
 * V1 has one producer: the `attachments` of a message send (context refs,
 * ids only; no file content exists in V1 and the ATTACHMENTS egress class
 * stays DENIED for content). They become ATTACHMENT items, deduplicated, at
 * most 8, each marked with whether the ref is also pinned (reads still go
 * through the pin-gated tools). A NOTE / SCREENSHOT / SUMMARY item with a
 * value carries the latest market time its content depends on and is
 * admitted only when that time closed by the cutoff (unknown → excluded,
 * never assumed); a retrospective scope admits with its label.
 *
 * The admitted items ride the current task block (`context_items`, recorded
 * with the plan so the materializer re-renders the same digest); every
 * refused item is a ledger exclusion with its reason. Trust is always
 * UNTRUSTED_DATA: an item is data for the model, never policy.
 *
 * What it never does: read a store, a clock or a file; resolve a ref; copy
 * content into a stable block; or promote an item's trust.
 */

import type { AiNativeContextRef } from "../session.contract";
import { type CausalAdmission, causalAdmission, type ContextItem, type ContextItemKind, type ContextLedgerExclusion } from "./context-ledger";

/** At most this many items per task (the send request's attachment bound). */
export const AI_NATIVE_CONTEXT_ITEMS_MAX = 8;

export interface ContextItemInput extends ContextItem {
  /** The ref kind of an ATTACHMENT (a context ref); null for content items. */
  ref_kind: AiNativeContextRef["ref_kind"] | null;
  /** Whether the ref is also pinned in the session context; null for content items. */
  pinned: boolean | null;
}

/** One admitted item as the current task block carries it. */
export interface DeliveredContextItem {
  kind: ContextItemKind;
  ref_kind: AiNativeContextRef["ref_kind"] | null;
  ref: string;
  trust: "UNTRUSTED_DATA";
  admission: Extract<CausalAdmission, { admitted: true }>["reason"];
  pinned: boolean | null;
  data_through_utc_ms: number | null;
}

/** The attachments of a send as ATTACHMENT items (ids only), in request order, without duplicates, at most 8. */
export function attachmentItems(attachments: readonly AiNativeContextRef[] | undefined, pins: readonly AiNativeContextRef[]): ContextItemInput[] {
  const pinned = new Set(pins.map((pin) => `${pin.ref_kind}\u0000${pin.ref}`));
  const seen = new Set<string>();
  const items: ContextItemInput[] = [];
  for (const attachment of attachments ?? []) {
    const key = `${attachment.ref_kind}\u0000${attachment.ref}`;
    if (seen.has(key) || items.length >= AI_NATIVE_CONTEXT_ITEMS_MAX) continue;
    seen.add(key);
    items.push({ kind: "ATTACHMENT", ref_kind: attachment.ref_kind, ref: attachment.ref, data_through_utc_ms: null, ids_only: true, pinned: pinned.has(key) });
  }
  return items;
}

/** The admitted items (input order) and one ledger exclusion per refused item. Pure. */
export function admitContextItems(items: readonly ContextItemInput[], scope: Parameters<typeof causalAdmission>[1]): { delivered: DeliveredContextItem[]; exclusions: ContextLedgerExclusion[] } {
  const delivered: DeliveredContextItem[] = [];
  const exclusions: ContextLedgerExclusion[] = [];
  for (const item of items) {
    const verdict = causalAdmission(item, scope);
    if (!verdict.admitted) {
      exclusions.push({ source: "ITEM", ref: `${item.kind}:${item.ref}`, reason: verdict.reason, count: 1 });
      continue;
    }
    delivered.push({ kind: item.kind, ref_kind: item.ref_kind, ref: item.ref, trust: "UNTRUSTED_DATA", admission: verdict.reason, pinned: item.pinned,
      data_through_utc_ms: item.data_through_utc_ms });
  }
  return { delivered, exclusions };
}

/** The attachment refs a stored plan delivered (`context_plan.context_items`), for a retry of the same message; malformed rows are skipped. */
export function attachmentsOfPlan(contextPlan: unknown): AiNativeContextRef[] {
  const items = (contextPlan as { context_items?: unknown } | null)?.context_items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    const row = item as { kind?: unknown; ref_kind?: unknown; ref?: unknown };
    return row.kind === "ATTACHMENT" && typeof row.ref_kind === "string" && typeof row.ref === "string"
      ? [{ ref_kind: row.ref_kind as AiNativeContextRef["ref_kind"], ref: row.ref }] : [];
  });
}
