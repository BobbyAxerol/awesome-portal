/**
 * A3-W2C (B3, A3 §12.1) · the validated alpha of an ALPHA_VERSION pin.
 *
 * A version pin carries the alpha the registry pairs it with in the session's
 * workspace, so a reader (Library, Attempt Lineage, the agent) never has to
 * find it on a registered page or guess it from a name. For each requested
 * ALPHA_VERSION ref:
 *
 * - a held pin of the same version with an alpha keeps it: an echo (same
 *   alpha, or none named) reads nothing;
 * - otherwise the ref access port's `versionAlphas` reads the registry once per
 *   version (with the claimed alpha, if any);
 * - a claimed alpha the registry does not confirm (a version of another alpha,
 *   another workspace's version, an unknown version) refuses the whole request
 *   with the neutral 404 of an unreadable ref; an unavailable read refuses a
 *   claim with 503; with no port method (readout off) a claim is the strict 400
 *   the request was before this field existed;
 * - an unclaimed version the registry does not confirm stays an opaque ref with
 *   no alpha, exactly as before.
 *
 * What it never does: write, store an alpha the registry did not answer, tell a
 * forbidden version from a missing one, or judge any other ref kind.
 */

import { AiNativeError } from "../ai-native.error";
import type { AiNativeContextRef } from "../session.contract";
import type { AiNativeRefAccess } from "./ref-access";

/** One answer for a forged, foreign or unknown pair (F-04: existence is never disclosed). */
export const VERSION_ALPHA_NOT_CONFIRMED = "The alpha of a pinned version could not be confirmed here; nothing was pinned.";

export interface SettleVersionPinsInput {
  actorUserId: string;
  workspaceId: string;
  /** The refs of this request (pin, initial context or attachments). */
  requested: readonly AiNativeContextRef[];
  /** The pins the session holds now (none on create). */
  held: readonly AiNativeContextRef[];
  /** The strict-parse code of the request (`AI_NATIVE_CONTEXT_INVALID`, `AI_NATIVE_MESSAGE_INVALID`). */
  invalidCode: "AI_NATIVE_CONTEXT_INVALID" | "AI_NATIVE_MESSAGE_INVALID";
}

/** The requested refs with each ALPHA_VERSION ref's confirmed alpha set (or absent); throws as above. */
export async function settleVersionPins(access: AiNativeRefAccess | null | undefined, input: SettleVersionPinsInput): Promise<AiNativeContextRef[]> {
  const heldAlpha = new Map(input.held.flatMap((ref) => (ref.ref_kind === "ALPHA_VERSION" && ref.alpha_id !== undefined ? [[ref.ref, ref.alpha_id] as const] : [])));
  const open = input.requested.filter((ref) => ref.ref_kind === "ALPHA_VERSION"
    && !(heldAlpha.has(ref.ref) && (ref.alpha_id === undefined || ref.alpha_id === heldAlpha.get(ref.ref))));
  if (open.length === 0) return input.requested.map((ref) => withHeld(ref, heldAlpha));
  const claimed = open.some((ref) => ref.alpha_id !== undefined);
  if (!access?.versionAlphas) {
    if (claimed) throw new AiNativeError(input.invalidCode, "Invalid AI Native request.", 400);
    return input.requested.map((ref) => withHeld(ref, heldAlpha));
  }
  const unique = [...new Map(open.map((ref) => [`${ref.ref}\u0000${ref.alpha_id ?? ""}`, { alpha_version_id: ref.ref, alpha_id: ref.alpha_id ?? null }])).values()];
  const { alphas, unavailable } = await access.versionAlphas({ actorUserId: input.actorUserId, workspaceId: input.workspaceId, versions: unique });
  for (const ref of open) {
    if (ref.alpha_id === undefined || alphas.get(ref.ref) === ref.alpha_id) continue;
    if (unavailable) throw AiNativeError.unavailable("The alpha of a pinned version cannot be confirmed right now; nothing was pinned.");
    throw new AiNativeError("AI_NATIVE_NOT_READABLE", VERSION_ALPHA_NOT_CONFIRMED, 404);
  }
  return input.requested.map((ref) => {
    if (ref.ref_kind !== "ALPHA_VERSION") return ref;
    const alphaId = heldAlpha.get(ref.ref) ?? alphas.get(ref.ref);
    return alphaId !== undefined ? { ref_kind: ref.ref_kind, ref: ref.ref, alpha_id: alphaId } : { ref_kind: ref.ref_kind, ref: ref.ref };
  });
}

function withHeld(ref: AiNativeContextRef, heldAlpha: ReadonlyMap<string, string>): AiNativeContextRef {
  if (ref.ref_kind !== "ALPHA_VERSION") return ref;
  const alphaId = heldAlpha.get(ref.ref);
  return alphaId !== undefined ? { ref_kind: ref.ref_kind, ref: ref.ref, alpha_id: alphaId } : { ref_kind: ref.ref_kind, ref: ref.ref };
}
