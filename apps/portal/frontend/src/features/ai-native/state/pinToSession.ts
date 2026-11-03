/**
 * AI Native Loop — pins a person asks for without a per-kind picker (S12-A3I).
 *
 * QF-SH-16 (ACTION_TRACEABILITY 01…06 `Chip ngữ cảnh`: `context.update` on
 * Send, ctx: resolvable refs): a composer chip is a word in the message. On
 * Send, each chip the message mentions that resolves to a ref the session
 * does not pin yet is pinned by one `context.update`, and only then is the
 * message sent, at the revision that write answered (DX-411). A ref already
 * pinned writes nothing; a chip with nothing to resolve stays a word.
 *
 * QF-01-05 (01 `template` · `Pin to session` / `Unpin`): one control pins
 * any ref the screen already holds and the session does not pin (the
 * working draft, the linked run, the plan's alpha, a data pick), whatever
 * its kind; the Context tab's Unpin is the other half.
 *
 * What this never does: pin a ref the screen did not read, keep two pins of
 * a kind the session holds one of (the per-kind pickers' rule: the new ref
 * replaces the pinned one; W3A: an asked range likewise), or send a message
 * whose pin was refused.
 */

import type { ContextRef, SessionSnapshot } from "../api/types";

/** Kinds a session holds one of; a new ref of the kind replaces the pinned one (Choose run, the data card, the draft axis). */
const ONE_OF_KIND: ReadonlySet<ContextRef["ref_kind"]> = new Set(["DRAFT", "RUN", "MARKET", "DATASET", "SYMBOL", "CLOCK", "RANGE"]);

const same = (a: ContextRef, b: ContextRef) => a.ref_kind === b.ref_kind && a.ref === b.ref;
/* W3A (QF-SH-26): a session holds one asked range (02's `rangePinPatch` rule); a brushed @selected-range replaces it. */
const isRange = (ref: ContextRef) => ref.ref_kind === "UI_SELECTION" && ref.ref.startsWith("range:");

/** The patch that pins `refs` (refs already pinned dropped, a pin of a one-of kind replaced); null when nothing would change. */
export function pinPatch(pins: readonly ContextRef[], refs: readonly ContextRef[]): { pin: ContextRef[]; unpin: ContextRef[] } | null {
  const pin: ContextRef[] = [];
  for (const ref of refs) if (!pins.some((held) => same(held, ref)) && !pin.some((item) => same(item, ref))) pin.push({ ref_kind: ref.ref_kind, ref: ref.ref });
  if (pin.length === 0) return null;
  const unpin = pins
    .filter((held) => ((ONE_OF_KIND.has(held.ref_kind) && pin.some((item) => item.ref_kind === held.ref_kind)) || (isRange(held) && pin.some(isRange))) && !pin.some((item) => same(item, held)))
    .map((held) => ({ ref_kind: held.ref_kind, ref: held.ref }));
  return { pin, unpin };
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether the message names the chip as a word (`@run`, not `@running` or `me@run`). */
export function mentions(text: string, label: string): boolean {
  return new RegExp(`(^|\\s)${escape(label)}(?=$|[\\s.,;:!?)])`).test(text);
}

/** What one Send pins first: the patch, and the chips it is for; null = nothing to write, send as it is. */
export function chipPinPlan(
  text: string,
  chips: readonly { label: string; refs: readonly ContextRef[] }[],
  pins: readonly ContextRef[],
): { pin: ContextRef[]; unpin: ContextRef[]; chips: string[] } | null {
  const named = chips.filter((chip) => chip.refs.length > 0 && mentions(text, chip.label));
  const patch = pinPatch(pins, named.flatMap((chip) => chip.refs));
  if (patch === null) return null;
  return { ...patch, chips: named.filter((chip) => chip.refs.some((ref) => patch.pin.some((item) => same(item, ref)))).map((chip) => chip.label) };
}

/** The ref a chip's words add on Send (title tail): pinned already, or pinned first. */
export function chipRefWords(refs: readonly ContextRef[], pins: readonly ContextRef[]): string | null {
  if (refs.length === 0) return null;
  const fresh = refs.filter((ref) => !pins.some((held) => same(held, ref)));
  if (fresh.length === 0) return null;
  return `Send pins ${fresh.map((ref) => `${ref.ref_kind} ${ref.ref}`).join(", ")} first · context.update`;
}

export const PIN_TO_SESSION = "Pin to session";
export const PIN_CANDIDATES_EMPTY = "nothing else to pin · every ref this screen holds is pinned";

/** One ref the screen holds and the session does not pin, with where it came from. */
export interface PinCandidate {
  ref: ContextRef;
  from: string;
}

/**
 * QF-01-05: the refs 01 already holds that the session does not pin, in a fixed order: the working draft (the snapshot's draft
 * axis), the linked run (run axis), the alpha of the plan's registered source, then the data pick of this view.
 */
export function pinCandidates(snapshot: Pick<SessionSnapshot, "axes" | "context"> | null, selection: readonly ContextRef[]): PinCandidate[] {
  if (snapshot === null) return [];
  const pins = snapshot.context.pinned_refs;
  const held: PinCandidate[] = [];
  const add = (ref: ContextRef, from: string) => {
    if (!pins.some((pin) => same(pin, ref)) && !held.some((item) => same(item.ref, ref))) held.push({ ref, from });
  };
  const axes = snapshot.axes;
  if (axes.draft) add({ ref_kind: "DRAFT", ref: axes.draft.draft_id }, "the session's working draft");
  if (axes.run) add({ ref_kind: "RUN", ref: axes.run.run_id }, "the run linked to this session");
  const source = axes.plan?.registered_source ?? null;
  if (source) add({ ref_kind: "ALPHA", ref: source.alpha_id }, `the alpha of the plan's source ${source.alpha_version_id}`);
  for (const ref of selection) add({ ref_kind: ref.ref_kind, ref: ref.ref }, "the data picked in this view");
  return held;
}

/** The title of a candidate's Pin to session. */
export function pinCandidateDoes(candidate: PinCandidate, pins: readonly ContextRef[]): string {
  const replaced = pinPatch(pins, [candidate.ref])?.unpin ?? [];
  return `context.update · pins ${candidate.ref.ref_kind} ${candidate.ref.ref} (${candidate.from})${replaced.length > 0 ? ` · replaces ${replaced.map((ref) => `${ref.ref_kind} ${ref.ref}`).join(", ")}` : ""} · the next turn reads it · a running task is never retargeted`;
}
