/**
 * Pin access port (F2-07): may this actor pin these refs in this workspace?
 *
 * A pin the port refuses (ACL or not found — one answer for both, F-04) is
 * kept in the session's pin list so the reader can see and unpin it, and its
 * context component turns `DENIED` with no ref and a neutral summary, so the
 * manifest never confirms that the ref exists.
 *
 * ANX-01 never resolves a pinned ref against Research (API_AND_TOOL §1, no
 * `research.*` read), so the registered default admits every ref; a resolver
 * that reads the dataset catalog or the run library replaces it later through
 * the `AI_NATIVE_REF_ACCESS` token. What this port never does: return a
 * reason that tells a denied ref from a missing one, or hold a transaction
 * across a network call (implementations answer from in-process facts).
 */

import type { AiNativeContextRef } from "../session.contract";
import { refKey } from "./manifest";

export const AI_NATIVE_REF_ACCESS = Symbol("AI_NATIVE_REF_ACCESS");

export interface AiNativeRefAccess {
  /** The `refKey`s of the refs this actor may not pin; empty when every ref is admitted. */
  deniedRefs(input: { actorUserId: string; workspaceId: string; refs: readonly AiNativeContextRef[] }): Promise<ReadonlySet<string>>;
  /**
   * A3-W2C (B3): the alpha the registry pairs each version with in this workspace (`alpha_version_id → alpha_id`),
   * asked with the claimed alpha when there is one; a version it does not confirm is absent. `unavailable` = some read
   * failed for a reason other than not readable. A port without this method confirms nothing (no alpha is stored).
   */
  versionAlphas?(input: { actorUserId: string; workspaceId: string; versions: readonly { alpha_version_id: string; alpha_id: string | null }[] }):
    Promise<{ alphas: ReadonlyMap<string, string>; unavailable: boolean }>;
}

/** ANX-01 default: no resolver is wired, every pin is admitted as an opaque ref. */
export class AdmitAllRefAccess implements AiNativeRefAccess {
  async deniedRefs(): Promise<ReadonlySet<string>> {
    return new Set<string>();
  }
}

/** A fixed deny list (tests and local reasoning); never registered in the module. */
export class DenyListRefAccess implements AiNativeRefAccess {
  private readonly denied: ReadonlySet<string>;

  constructor(refs: readonly AiNativeContextRef[]) {
    this.denied = new Set(refs.map(refKey));
  }

  async deniedRefs(input: { refs: readonly AiNativeContextRef[] }): Promise<ReadonlySet<string>> {
    return new Set(input.refs.map(refKey).filter((key) => this.denied.has(key)));
  }
}
