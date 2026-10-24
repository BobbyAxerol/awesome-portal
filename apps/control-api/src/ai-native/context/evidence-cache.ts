/**
 * S11-C1 (A: §4.5) · the application evidence cache: a bounded in-process
 * cache of structured reads keyed by who read what, at which revision, under
 * which evaluation scope, with the checks that must pass again before reuse.
 *
 * Key = sha256 of (workspace, actor, operation, ref, revision / etag, scope
 * mode, cutoff). Before an entry is returned:
 * - ACL: the caller's `allowed()` port answers again for this actor and ref
 *   (membership, pin); a refusal evicts the entry (`ACL_DENIED`);
 * - cutoff: a causal lookup never reuses an entry whose data runs past its
 *   cutoff (`PAST_CUTOFF`) or whose time is unknown (`CUTOFF_UNKNOWN`);
 * - age: past `ttlMs` the entry is gone (`EXPIRED`).
 * Invalidation drops every entry of a ref or revision (an upstream change),
 * of a session's scope switch, or of an actor (membership change).
 *
 * What it never does: share an entry across actors or workspaces (both are in
 * the key), warm itself, call a reader, or report a hit as evidence of
 * correctness or of a lower cost (A: §4.5). V1 wiring: reads stay live (the
 * gateway reuses a receipt only on a retry of the same call); this cache is
 * the component a read path binds when one is admitted to reuse.
 */

import { canonicalJson, sha256Digest } from "./canonical";
import type { EvaluationScopeMode } from "./cutoff";

export interface EvidenceCacheKeyInput {
  workspaceId: string;
  actorUserId: string;
  operationId: string;
  ref: string;
  /** Revision or ETag of the source read; a different revision is a different entry. */
  revision: string;
  scope: { mode: EvaluationScopeMode; cutoffUtcMs: number | null };
}

export interface EvidenceCacheEntry<T> {
  key: string;
  input: EvidenceCacheKeyInput;
  value: T;
  /** Latest market time the value depends on (null = not known). */
  dataThroughUtcMs: number | null;
  storedAtUtcMs: number;
  sessionId: string | null;
}

export type EvidenceCacheMiss = "ABSENT" | "ACL_DENIED" | "PAST_CUTOFF" | "CUTOFF_UNKNOWN" | "EXPIRED";

export type EvidenceCacheLookup<T> = { hit: true; value: T; stored_at_utc_ms: number } | { hit: false; reason: EvidenceCacheMiss };

export function evidenceCacheKey(input: EvidenceCacheKeyInput): string {
  return sha256Digest(canonicalJson({ w: input.workspaceId, a: input.actorUserId, o: input.operationId, r: input.ref, v: input.revision, s: input.scope }));
}

export class AiNativeEvidenceCache<T> {
  private readonly entries = new Map<string, EvidenceCacheEntry<T>>();

  constructor(private readonly options: { maxEntries: number; ttlMs: number; now: () => number }) {}

  get size(): number {
    return this.entries.size;
  }

  set(input: EvidenceCacheKeyInput, value: T, facts: { dataThroughUtcMs: number | null; sessionId: string | null }): void {
    const key = evidenceCacheKey(input);
    this.entries.delete(key);
    this.entries.set(key, { key, input, value, dataThroughUtcMs: facts.dataThroughUtcMs, storedAtUtcMs: this.options.now(), sessionId: facts.sessionId });
    while (this.entries.size > this.options.maxEntries) this.entries.delete(this.entries.keys().next().value as string);
  }

  /** The entry for exactly this key, after the ACL, cutoff and age checks; a failed check evicts (ACL, age) or refuses (cutoff). */
  async get(input: EvidenceCacheKeyInput, allowed: (input: EvidenceCacheKeyInput) => Promise<boolean>, causal: boolean): Promise<EvidenceCacheLookup<T>> {
    const key = evidenceCacheKey(input);
    const entry = this.entries.get(key);
    if (!entry) return { hit: false, reason: "ABSENT" };
    if (this.options.now() - entry.storedAtUtcMs > this.options.ttlMs) {
      this.entries.delete(key);
      return { hit: false, reason: "EXPIRED" };
    }
    if (!(await allowed(input))) {
      this.entries.delete(key);
      return { hit: false, reason: "ACL_DENIED" };
    }
    if (causal && input.scope.mode === "CAUSAL" && input.scope.cutoffUtcMs !== null) {
      if (entry.dataThroughUtcMs === null) return { hit: false, reason: "CUTOFF_UNKNOWN" };
      if (entry.dataThroughUtcMs > input.scope.cutoffUtcMs) return { hit: false, reason: "PAST_CUTOFF" };
    }
    // Recency for the bound: a hit moves to the end.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return { hit: true, value: entry.value, stored_at_utc_ms: entry.storedAtUtcMs };
  }

  /** Upstream change: every entry of the ref (any revision), or only of one revision. Returns how many were dropped. */
  invalidateRef(workspaceId: string, ref: string, revision?: string): number {
    return this.drop((entry) => entry.input.workspaceId === workspaceId && entry.input.ref === ref && (revision === undefined || entry.input.revision === revision));
  }

  /** A scope switch of a session drops what that session stored (a retrospective read never serves the causal scope). */
  invalidateSession(sessionId: string): number {
    return this.drop((entry) => entry.sessionId === sessionId);
  }

  /** Membership change: every entry of the actor in the workspace. */
  invalidateActor(workspaceId: string, actorUserId: string): number {
    return this.drop((entry) => entry.input.workspaceId === workspaceId && entry.input.actorUserId === actorUserId);
  }

  private drop(match: (entry: EvidenceCacheEntry<T>) => boolean): number {
    let dropped = 0;
    for (const [key, entry] of [...this.entries]) {
      if (!match(entry)) continue;
      this.entries.delete(key);
      dropped += 1;
    }
    return dropped;
  }
}
