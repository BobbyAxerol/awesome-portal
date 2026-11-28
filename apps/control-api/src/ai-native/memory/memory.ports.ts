/**
 * S7-B1 ports of the memory module (DX-202, DX-204, DX-205, Q-02):
 *
 * - `AI_NATIVE_FINDING_CHECK`: the deterministic Hub value check of a PRESENT
 *   C06 value and the evidence readiness read of a review request, both built
 *   on the scope-only `AI_NATIVE_EVIDENCE_READER` (membership re-checked by
 *   the reader, no PortalUser). One bounded read per distinct run per request
 *   or tool call; a read that does not answer within
 *   `AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS` is UNAVAILABLE, never a pass.
 * - `AI_NATIVE_PROFILE_ANCESTRY`: the ancestor sources of an alpha reached
 *   through draft origins and registrations (DX-212), for inherited exposure
 *   units; bound to the lineage service.
 *
 * What these ports never do: write, retry, read another workspace, read a
 * value from a card, a chart or a model text, parse `value_decimal` into a
 * number (strings are compared verbatim), or tell a forbidden run from a
 * missing one.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import type { ResearchEvidenceHubResponse } from "../../research/evidence.contract";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeClock } from "../clock";
import { AI_NATIVE_EVIDENCE_READER, AiNativeEvidenceReadError, type AiNativeEvidenceReader } from "../context/evidence-reader";
import { hubMetricCells, hubOosPerformance, type C06MetricCell } from "../context/readers/evidence";
import type { AiNativeEvidenceSourceKind } from "../session.contract";
import type { AiNativeReviewEvidenceRead } from "./memory.contract";

export const AI_NATIVE_FINDING_CHECK = Symbol("AI_NATIVE_FINDING_CHECK");
export const AI_NATIVE_PROFILE_ANCESTRY = Symbol("AI_NATIVE_PROFILE_ANCESTRY");

export interface FindingCheckScope {
  actorUserId: string;
  workspaceId: string;
}

/** A PRESENT C06 value as submitted (decimal string verbatim). */
export interface PresentValue {
  metric_id: string;
  value_decimal: string;
  unit: string;
  evidence_ref: string;
}

export type FindingValueRefusalCode = "FINDING_REVISION_STALE" | "FINDING_VALUE_MISMATCH" | "FINDING_VALUE_UNSOURCED" | "FINDING_REF_NOT_RESOLVABLE";

export type FindingValueVerdict =
  | { outcome: "PASS"; run_id: string; revision: string; checked_at_utc_ms: number; source_kind: AiNativeEvidenceSourceKind }
  | { outcome: "REFUSED"; code: FindingValueRefusalCode; check: "HUB_REVISION_MATCH" | "VALUE_MATCH" | "REF_RESOLVABLE"; expected_revision: string | null;
    read_revision: string | null; metric_id: string }
  | { outcome: "UNAVAILABLE"; metric_id: string };

export interface AiNativeFindingCheckPort {
  /** Check (2) of DX-204 for each value; runs not in `citedRunIds` are refused REF_RESOLVABLE without a read. */
  checkValues(scope: FindingCheckScope, values: readonly PresentValue[], citedRunIds: readonly string[], signal?: AbortSignal): Promise<FindingValueVerdict[]>;
  /** One readiness read per distinct run (DX-202), verbatim; NOT_READABLE / UNAVAILABLE when the reader refused or timed out. */
  evidenceRead(scope: FindingCheckScope, runIds: readonly string[], signal?: AbortSignal): Promise<AiNativeReviewEvidenceRead[]>;
}

/** DX-212: one ancestor source of an alpha (the child is never given the ancestor's evidence as its own). */
export interface AncestorSource {
  alpha_id: string | null;
  alpha_version_id: string | null;
  draft_id: string | null;
}

export interface AiNativeProfileAncestryPort {
  ancestors(scope: FindingCheckScope, alphaId: string): Promise<AncestorSource[]>;
}

/** `<run>@<revision>#<lane>/<registry>/<metric>` (`AN/context/readers/evidence.ts` evidenceRef). */
export interface ParsedEvidenceRef {
  run_id: string;
  revision: string | null;
  lane: "HISTORICAL" | "CURRENT_SOURCE";
  registry: "metrics" | "oos_performance";
  metric_id: string;
}

const EVIDENCE_REF = /^([A-Za-z0-9][A-Za-z0-9._-]{0,127})@([A-Za-z0-9_]{1,200})#(HISTORICAL|CURRENT_SOURCE)\/(metrics|oos_performance)\/([A-Za-z0-9_.:-]{1,160})$/;

export function parseEvidenceRef(ref: string): ParsedEvidenceRef | null {
  const match = EVIDENCE_REF.exec(ref);
  if (!match) return null;
  return {
    run_id: match[1],
    revision: match[2] === "UNREVISIONED" ? null : match[2],
    lane: match[3] as ParsedEvidenceRef["lane"],
    registry: match[4] as ParsedEvidenceRef["registry"],
    metric_id: match[5],
  };
}

/** The cell a parsed ref names in one Hub read, or null (OOS cells only when the responder publishes registry v3). */
export function cellOf(hub: ResearchEvidenceHubResponse, ref: ParsedEvidenceRef): C06MetricCell | null {
  const cells = ref.registry === "metrics"
    ? hubMetricCells(hub)
    : ((hubOosPerformance(hub).metrics as C06MetricCell[] | undefined) ?? []);
  return cells.find((cell) => cell.metric_id === ref.metric_id) ?? null;
}

/** Pure verdict of one value against one Hub read (exported for tests). */
export function verdictOf(value: PresentValue, ref: ParsedEvidenceRef, hub: ResearchEvidenceHubResponse, sourceKind: AiNativeEvidenceSourceKind, nowUtcMs: number): FindingValueVerdict {
  const refused = (code: FindingValueRefusalCode, check: "HUB_REVISION_MATCH" | "VALUE_MATCH" | "REF_RESOLVABLE"): FindingValueVerdict =>
    ({ outcome: "REFUSED", code, check, expected_revision: ref.revision, read_revision: hub.revision, metric_id: value.metric_id });
  if (hub.run_id !== ref.run_id) return refused("FINDING_REF_NOT_RESOLVABLE", "REF_RESOLVABLE");
  if (ref.revision === null || hub.revision !== ref.revision) return refused("FINDING_REVISION_STALE", "HUB_REVISION_MATCH");
  const cell = cellOf(hub, ref);
  if (!cell || cell.value_decimal === null) return refused("FINDING_VALUE_UNSOURCED", "VALUE_MATCH");
  if (cell.value_decimal !== value.value_decimal || cell.unit !== value.unit || cell.evidence_ref !== value.evidence_ref) return refused("FINDING_VALUE_MISMATCH", "VALUE_MATCH");
  return { outcome: "PASS", run_id: ref.run_id, revision: ref.revision, checked_at_utc_ms: nowUtcMs, source_kind: sourceKind };
}

type BoundedRead = { ok: true; hub: ResearchEvidenceHubResponse; source_kind: AiNativeEvidenceSourceKind } | { ok: false; reason: "NOT_READABLE" | "UNAVAILABLE" };

@Injectable()
export class AiNativeEvidenceFindingCheck implements AiNativeFindingCheckPort {
  constructor(
    @Optional() @Inject(AI_NATIVE_EVIDENCE_READER) private readonly reader: AiNativeEvidenceReader | null = null,
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS"> | null = null,
    @Optional() @Inject(AiNativeClock) private readonly clock: AiNativeClock | null = null,
  ) {}

  private now(): number {
    return this.clock ? this.clock.now() : Date.now();
  }

  async checkValues(scope: FindingCheckScope, values: readonly PresentValue[], citedRunIds: readonly string[], signal?: AbortSignal): Promise<FindingValueVerdict[]> {
    const parsed = values.map((value) => ({ value, ref: parseEvidenceRef(value.evidence_ref) }));
    const runs = [...new Set(parsed.flatMap(({ ref }) => (ref && ref.lane === "HISTORICAL" && citedRunIds.includes(ref.run_id) ? [ref.run_id] : [])))];
    const reads = new Map<string, BoundedRead>();
    await Promise.all(runs.map(async (runId) => { reads.set(runId, await this.read(scope, runId, signal)); }));
    return parsed.map(({ value, ref }): FindingValueVerdict => {
      const unsourced: FindingValueVerdict = { outcome: "REFUSED", code: "FINDING_VALUE_UNSOURCED", check: "VALUE_MATCH", expected_revision: ref?.revision ?? null, read_revision: null, metric_id: value.metric_id };
      // An unparseable ref, a current-source lane (the scope-only reader reads the Hub only) or another metric cannot be sourced.
      if (!ref || ref.lane !== "HISTORICAL" || ref.metric_id !== value.metric_id) return unsourced;
      if (!citedRunIds.includes(ref.run_id)) {
        return { outcome: "REFUSED", code: "FINDING_REF_NOT_RESOLVABLE", check: "REF_RESOLVABLE", expected_revision: ref.revision, read_revision: null, metric_id: value.metric_id };
      }
      const read = reads.get(ref.run_id);
      if (!read || !read.ok) {
        return read && read.reason === "NOT_READABLE"
          ? { outcome: "REFUSED", code: "FINDING_REF_NOT_RESOLVABLE", check: "REF_RESOLVABLE", expected_revision: ref.revision, read_revision: null, metric_id: value.metric_id }
          : { outcome: "UNAVAILABLE", metric_id: value.metric_id };
      }
      return verdictOf(value, ref, read.hub, read.source_kind, this.now());
    });
  }

  async evidenceRead(scope: FindingCheckScope, runIds: readonly string[], signal?: AbortSignal): Promise<AiNativeReviewEvidenceRead[]> {
    const distinct = [...new Set(runIds)];
    const reads = await Promise.all(distinct.map(async (runId) => [runId, await this.read(scope, runId, signal)] as const));
    return reads.map(([runId, read]) => read.ok
      ? { run_id: runId, revision: read.hub.revision, readiness: read.hub.readiness, availability_state: read.hub.availability.state }
      : { run_id: runId, revision: null, readiness: read.reason, availability_state: null });
  }

  /** One read with a deadline; the reader's typed refusals keep their meaning, anything else is UNAVAILABLE. */
  private async read(scope: FindingCheckScope, runId: string, signal?: AbortSignal): Promise<BoundedRead> {
    if (!this.reader) return { ok: false, reason: "UNAVAILABLE" };
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    let timer: NodeJS.Timeout | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new AiNativeEvidenceReadError("UNAVAILABLE"));
        }, this.config?.AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS ?? 5_000);
      });
      const read = await Promise.race([this.reader.read({ actorUserId: scope.actorUserId, workspaceId: scope.workspaceId, runId, signal: controller.signal }), deadline]);
      if (read.hub.run_id !== runId) return { ok: false, reason: "UNAVAILABLE" };
      return { ok: true, hub: read.hub, source_kind: read.source_kind };
    } catch (error) {
      if (error instanceof AiNativeEvidenceReadError && error.reason === "NOT_READABLE") return { ok: false, reason: "NOT_READABLE" };
      return { ok: false, reason: "UNAVAILABLE" };
    } finally {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      controller.abort();
    }
  }
}
