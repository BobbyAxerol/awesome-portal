/**
 * S11-E1 (C1 leftover, A: §4.5) · the application evidence cache wired into
 * the evidence read path: a decorator of the bound `AiNativeEvidenceReader`
 * that reuses one run's Evidence Hub for the same reader under the rules of
 * `AiNativeEvidenceCache` (S11-C1).
 *
 * Only a read that carries cache facts (`input.cache`: the session, its
 * evaluation scope and whether the task is causal) may reuse; that is the
 * `research.read_evidence` tool path. Every other caller (memory ports, ref
 * access, the snapshot) reads live, exactly as before.
 *
 * Reuse rules, checked in this order:
 * - the key is (workspace, actor, run, revision, scope mode, cutoff); the
 *   revision is the run's last revision a live read observed, so a lookup
 *   without an observed revision is a live read;
 * - a causal task (`causal: true` in a CAUSAL scope) without a cutoff never
 *   reuses (the read stays live, `BYPASS`); with a cutoff an entry whose data
 *   ends past it, or whose end is not published, is refused (`PAST_CUTOFF`,
 *   `CUTOFF_UNKNOWN`);
 * - membership is asked again before reuse; a refusal evicts the entry and
 *   the read goes live (where the bound reader refuses it typed);
 * - past `ttlMs` the entry is gone.
 * Only a COMPLETE hub with a revision is stored (`revision` pins immutable
 * evidence vectors); PARTIAL / NOT_READY hubs and hubs without a revision are
 * always read live. S11-K1 (C-L8): only a sealed hub (also an ETag and a
 * TERMINAL / COMPLETED lifecycle) is stored, the observed version is the
 * revision with the full-Hub ETag, and the age bound is 120 s.
 * Invalidation: any live read (with or without cache facts)
 * that observes a revision other than the run's last one drops every entry of
 * the run, for every actor; the scope mode is part of the key, so a
 * retrospective entry never serves the causal scope.
 *
 * What it never does: share an entry across actors or workspaces, warm itself,
 * read without the caller's request, change a byte of the hub, cache a
 * FIXTURE reader, or count a hit as evidence of quality or of a lower cost.
 * Behind `FEATURE_AI_NATIVE_CONTEXT_V1` (`evidenceReaderFor`); off, the S10
 * binding is returned unchanged.
 */

import type { ControlApiConfig } from "../../config";
import type { WorkspacesRepository } from "../../repos/workspaces";
import { canAccessResolvedResearchWorkspace } from "../../research/workspace-access";
import type { ResearchEvidenceHubResponse } from "../../research/evidence.contract";
import type { EvaluationScopeMode } from "./cutoff";
import { AiNativeEvidenceCache, type EvidenceCacheKeyInput } from "./evidence-cache";
import { FixtureEvidenceReader, type AiNativeEvidenceRead, type AiNativeEvidenceReader, type AiNativeEvidenceReadInput } from "./evidence-reader";

/** The upstream operation the Evidence Hub read names (RAG coverage registry). */
export const EVIDENCE_CACHE_OPERATION = "researchEvidenceHubGetV1" as const;

/**
 * Bounds of the process cache: entries and age. S11-K1 (C-L8): the age is 120 s (was 600 s): it bounds how long a
 * sealed hub can be reused while no live read looks at the run (a durable fact changed or the run went away).
 */
export const AI_NATIVE_EVIDENCE_CACHE_LIMITS = Object.freeze({ maxEntries: 256, ttlMs: 120_000, maxHeads: 1_024 });

/** What a cache-capable read carries (the tool path); absent → a live read. */
export interface EvidenceCacheFacts {
  sessionId: string;
  scopeMode: EvaluationScopeMode;
  /** A causal task in a CAUSAL scope (labels narrowed, cutoff enforced). */
  causal: boolean;
  /** The cutoff that binds the read; null = none carried (a causal read then stays live). */
  cutoffUtcMs: number | null;
}

export type EvidenceCacheStats = Record<"HIT" | "MISS" | "BYPASS" | "INVALIDATED", number>;

/**
 * A hub that may be stored. S11-K1 (C-L8): `revision` pins only the evidence vectors (the producer says so); the Hub
 * also carries current durable lifecycle / identity / claim facts, which its full-Hub weak ETag names. So only a
 * sealed read is reusable: COMPLETE, a revision AND an ETag, and a run TERMINAL with outcome COMPLETED (nothing left to
 * progress); an in-progress, failed, cancelled or recovery-required run is always read live.
 */
export function reusableHub(hub: Pick<ResearchEvidenceHubResponse, "readiness" | "revision" | "etag" | "lifecycle">): boolean {
  return hub.readiness === "COMPLETE" && hub.revision !== null && hub.etag !== null
    && hub.lifecycle?.phase === "TERMINAL" && hub.lifecycle.terminal_outcome === "COMPLETED";
}

/** S11-K1 (C-L8): the version a live read observed: the evidence revision and the full-Hub ETag together (either moving is a change). */
export function hubVersionOf(hub: Pick<ResearchEvidenceHubResponse, "revision" | "etag">): string | null {
  return hub.revision === null ? null : `${hub.revision}|${hub.etag ?? "no-etag"}`;
}

/** The latest market time the hub's data depends on: the published dataset coverage end (exclusive), else null (not published). */
export function hubDataThroughUtcMs(hub: ResearchEvidenceHubResponse): number | null {
  const coverage = hub.core.dataset_coverage;
  if (!coverage || coverage.availability.state !== "AVAILABLE" || coverage.range === null) return null;
  return coverage.range.end_exclusive_utc_ms;
}

/** The evaluation scope an attempt's plan recorded (`context_plan.evaluation_scope`, S11-B4); null when absent or malformed. */
export function evaluationScopeOfPlan(contextPlan: unknown): { mode: EvaluationScopeMode; causal: boolean; cutoffUtcMs: number | null } | null {
  const scope = (contextPlan as { evaluation_scope?: { mode?: unknown; causal?: unknown; cutoff_utc_ms?: unknown } } | null)?.evaluation_scope;
  if (!scope || (scope.mode !== "CAUSAL" && scope.mode !== "RETROSPECTIVE") || typeof scope.causal !== "boolean") return null;
  return { mode: scope.mode, causal: scope.causal, cutoffUtcMs: typeof scope.cutoff_utc_ms === "number" ? scope.cutoff_utc_ms : null }; // S12-P16 (F29)
}

export class CachedEvidenceReader implements AiNativeEvidenceReader {
  readonly kind: AiNativeEvidenceReader["kind"];
  readonly stats: EvidenceCacheStats = { HIT: 0, MISS: 0, BYPASS: 0, INVALIDATED: 0 };
  private readonly cache: AiNativeEvidenceCache<AiNativeEvidenceRead>;
  /** `workspace \0 run` → the last revision a live read observed (bounded, oldest first out). */
  private readonly heads = new Map<string, string>();

  constructor(
    private readonly inner: AiNativeEvidenceReader,
    /** Membership of the actor in the workspace, asked again before every reuse. */
    private readonly member: (workspaceId: string, actorUserId: string) => Promise<boolean>,
    options: { maxEntries: number; ttlMs: number; now: () => number },
  ) {
    this.kind = inner.kind;
    this.cache = new AiNativeEvidenceCache<AiNativeEvidenceRead>(options);
  }

  async read(input: AiNativeEvidenceReadInput): Promise<AiNativeEvidenceRead> {
    const facts = input.cache;
    if (!facts || (facts.causal && facts.scopeMode === "CAUSAL" && facts.cutoffUtcMs === null)) {
      if (facts) this.stats.BYPASS += 1;
      const live = await this.inner.read(input);
      this.observe(input, live, null);
      return live;
    }
    const head = this.heads.get(headKey(input));
    if (head !== undefined) {
      const lookup = await this.cache.get(keyOf(input, head, facts), (key) => this.member(key.workspaceId, key.actorUserId), facts.causal);
      if (lookup.hit) {
        this.stats.HIT += 1;
        return lookup.value;
      }
    }
    this.stats.MISS += 1;
    const live = await this.inner.read(input);
    this.observe(input, live, facts);
    return live;
  }

  /**
   * A live read: a new version (revision or full-Hub ETag, S11-K1 C-L8) drops every entry of the run, and so does a read
   * that sees no revision at all; a sealed hub (`reusableHub`) is stored for this key.
   */
  private observe(input: AiNativeEvidenceReadInput, read: AiNativeEvidenceRead, facts: EvidenceCacheFacts | null): void {
    const revision = hubVersionOf(read.hub);
    const head = headKey(input);
    const previous = this.heads.get(head);
    if (revision === null) {
      // S11-K1 (C-L8): the run no longer publishes a revision: nothing of it may be served again.
      if (previous !== undefined) {
        this.stats.INVALIDATED += this.cache.invalidateRef(input.workspaceId, input.runId);
        this.heads.delete(head);
      }
      return;
    }
    if (previous !== undefined && previous !== revision) this.stats.INVALIDATED += this.cache.invalidateRef(input.workspaceId, input.runId);
    this.heads.delete(head);
    this.heads.set(head, revision);
    while (this.heads.size > AI_NATIVE_EVIDENCE_CACHE_LIMITS.maxHeads) this.heads.delete(this.heads.keys().next().value as string);
    if (facts && reusableHub(read.hub)) {
      this.cache.set(keyOf(input, revision, facts), read, { dataThroughUtcMs: hubDataThroughUtcMs(read.hub), sessionId: facts.sessionId });
    }
  }
}

const headKey = (input: Pick<AiNativeEvidenceReadInput, "workspaceId" | "runId">): string => `${input.workspaceId}\u0000${input.runId}`;

function keyOf(input: AiNativeEvidenceReadInput, revision: string, facts: EvidenceCacheFacts): EvidenceCacheKeyInput {
  return {
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    operationId: EVIDENCE_CACHE_OPERATION,
    ref: input.runId,
    revision,
    scope: { mode: facts.scopeMode, cutoffUtcMs: facts.cutoffUtcMs },
  };
}

/**
 * The module binding of `AI_NATIVE_EVIDENCE_READER`: FIXTURE as before when the fixture flag is on; the REAL reader as
 * before with context v1 off; the REAL reader behind the cache with context v1 on.
 */
export function evidenceReaderFor(
  config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_FIXTURE_EVIDENCE"> & Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CONTEXT_V1">>,
  research: AiNativeEvidenceReader,
  workspaces: Pick<WorkspacesRepository, "isMember"> & Partial<Pick<WorkspacesRepository, "canAccessResearchWorkspace">>,
  /** The process monotonic clock for the age bound (never the injected AiNativeClock, whose reads tests and benchmarks count). */
  now: () => number = () => performance.now(),
): AiNativeEvidenceReader {
  if (config.FEATURE_AI_NATIVE_FIXTURE_EVIDENCE === "true") return new FixtureEvidenceReader();
  if (config.FEATURE_AI_NATIVE_CONTEXT_V1 !== "true" || research.kind !== "REAL") return research;
  return new CachedEvidenceReader(research, (workspaceId, actorUserId) => canAccessResolvedResearchWorkspace(workspaces, workspaceId, actorUserId, "READ"),
    { maxEntries: AI_NATIVE_EVIDENCE_CACHE_LIMITS.maxEntries, ttlMs: AI_NATIVE_EVIDENCE_CACHE_LIMITS.ttlMs, now });
}
