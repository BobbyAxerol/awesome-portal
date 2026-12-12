/**
 * Evidence source port of the NA-05 slice: read one QuantBT run's Evidence
 * Hub for the `research.read_evidence` tool.
 *
 * Exactly one reader is bound per deployment, so the evidence of a session is
 * either REAL (the Research Evidence Hub of a run the actor may read) or a
 * clearly labelled FIXTURE, never both inside one session. The module binds
 * `ResearchEvidenceReader` unless `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` is
 * "true", and the snapshot names the bound kind as `evidence_source`.
 *
 * `ResearchEvidenceReader` calls the upstream `ResearchEvidenceService.hub`
 * (read-only import) with the session's workspace and actor and no
 * PortalUser, so methodology claims are not read in this slice. Upstream
 * failures become two typed answers: NOT_READABLE (404 and 403 alike, one
 * neutral message, F-04) and UNAVAILABLE (feature off, incompatible or
 * incomplete evidence).
 *
 * `FixtureEvidenceReader` returns the Hub body in
 * `packages/contracts/ai-native/bridge/evidence/research_evidence_hub.fixture.json`
 * with its `run_id` rewritten to the requested one. That body is the
 * `hub_evidence` of the frontend W3b fixture (a Research preview response
 * captured 2026-09-24) minus the optional `core.run_identity`, which the
 * current Hub schema no longer accepts in that captured form; no file under
 * `packages/contracts/fixtures` validates as a whole Hub response.
 *
 * What it never does: it never writes, never retries, never reads another
 * workspace, never widens the actor, never caches across actors, and never
 * tells a forbidden run from a missing one.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { Inject, Injectable } from "@nestjs/common";

import { ResearchEvidenceHubResponseSchema, type ResearchEvidenceHubResponse } from "../../research/evidence.contract";
import { ResearchEvidenceError } from "../../research/evidence.error";
import { ResearchEvidenceService } from "../../research/evidence.service";
import { WorkspacesRepository } from "../../repos/workspaces";
import { canAccessResolvedResearchWorkspace } from "../../research/workspace-access";
import type { AiNativeEvidenceSourceKind } from "../session.contract";
// S11-E1 (C1 leftover): the cache facts a tool read carries (`evidence-cache-reader.ts`).
import type { EvidenceCacheFacts } from "./evidence-cache-reader";
// A3-C item 2 (C4): the layered consumer read of the Hub (additive fields quarantined, critical fields fail closed).
import { readProducerPayload, type ProducerCompatResult, type ProducerRefusalCode } from "./producer-compat";

export const AI_NATIVE_EVIDENCE_READER = Symbol("AI_NATIVE_EVIDENCE_READER");

export interface AiNativeEvidenceReadInput {
  actorUserId: string;
  workspaceId: string;
  runId: string;
  signal?: AbortSignal;
  /* S11-E1 (C1 leftover): present on the tool path only; absent → a live read (every reader ignores it, the cache decorator reads it). */
  cache?: EvidenceCacheFacts;
}

export interface AiNativeEvidenceRead {
  source_kind: AiNativeEvidenceSourceKind;
  hub: ResearchEvidenceHubResponse;
}

export interface AiNativeEvidenceReader {
  /** The one kind this reader ever returns; the snapshot publishes it as `evidence_source`. */
  readonly kind: AiNativeEvidenceSourceKind;
  read(input: AiNativeEvidenceReadInput): Promise<AiNativeEvidenceRead>;
}

/** A typed evidence read failure: NOT_READABLE (404 and 403 alike) or UNAVAILABLE (A3-C: with the producer refusal when the payload was refused). */
export class AiNativeEvidenceReadError extends Error {
  constructor(readonly reason: "NOT_READABLE" | "UNAVAILABLE", readonly compat: { code: ProducerRefusalCode; path: string } | null = null) {
    super(reason === "NOT_READABLE" ? "evidence not readable" : "evidence unavailable");
    this.name = "AiNativeEvidenceReadError";
  }
}

/** Upstream Research error → the two answers the tool may give. Anything else is rethrown untouched. */
export function classifyUpstreamEvidenceError(error: unknown): AiNativeEvidenceReadError | null {
  if (!(error instanceof ResearchEvidenceError)) return null;
  if (error.status === 404 || error.status === 403 || error.code === "RESEARCH_EVIDENCE_NOT_FOUND" || error.code === "RESEARCH_EVIDENCE_FORBIDDEN") {
    return new AiNativeEvidenceReadError("NOT_READABLE");
  }
  return new AiNativeEvidenceReadError("UNAVAILABLE");
}

const HUB_SHAPE = ResearchEvidenceHubResponseSchema.shape;
/** A3-C item 2 (C4): the Hub's envelope and critical fields; any other key is a known field, an optional component or drift. */
export const HUB_CRITICAL_FIELDS = Object.freeze({
  schema_version: HUB_SHAPE.schema_version,
  read_authority: HUB_SHAPE.read_authority,
  metric_registry_version: HUB_SHAPE.metric_registry_version,
  run_id: HUB_SHAPE.run_id,
  revision: HUB_SHAPE.revision,
  etag: HUB_SHAPE.etag,
  availability: HUB_SHAPE.availability,
  readiness: HUB_SHAPE.readiness,
  as_of_utc_ms: HUB_SHAPE.as_of_utc_ms,
});

/**
 * A3-C item 2 (A3 §8.3, C4): the consumer read of one Hub body for the run asked for. Unknown keys go to the quarantine and
 * the drift count, an optional component that does not validate is removed (its typed absence), and a breaking version,
 * a provenance mismatch, an unknown critical state or an invalid required field refuses the whole body.
 */
export function hubOfProducer(raw: unknown, runId: string): ProducerCompatResult<ResearchEvidenceHubResponse> {
  return readProducerPayload(ResearchEvidenceHubResponseSchema, raw, {
    operationId: "researchEvidenceHubGetV1",
    critical: HUB_CRITICAL_FIELDS,
    versionKeys: ["schema_version", "read_authority", "metric_registry_version"],
    expectedRunId: runId,
    quarantineOptional: true,
  });
}

/** The Hub of `hubOfProducer`, or the typed UNAVAILABLE carrying the refusal. */
export function hubOrRefusal(raw: unknown, runId: string): ResearchEvidenceHubResponse {
  const read = hubOfProducer(raw, runId);
  if (!read.ok) throw new AiNativeEvidenceReadError("UNAVAILABLE", { code: read.code, path: read.path });
  return read.data;
}

@Injectable()
export class ResearchEvidenceReader implements AiNativeEvidenceReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchEvidenceService) private readonly evidence: ResearchEvidenceService,
    /** Re-checked on every read, like the Evidence controller does per request: a membership revoked after the session was created closes the tool (DX-68). */
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember"> & Partial<Pick<WorkspacesRepository, "canAccessResearchWorkspace">>,
  ) {}

  async read(input: AiNativeEvidenceReadInput): Promise<AiNativeEvidenceRead> {
    if (!(await canAccessResolvedResearchWorkspace(this.workspaces, input.workspaceId, input.actorUserId, "READ"))) throw new AiNativeEvidenceReadError("NOT_READABLE");
    let hub: ResearchEvidenceHubResponse;
    try {
      hub = await this.evidence.hub({ workspaceId: input.workspaceId, actorUserId: input.actorUserId }, input.runId, input.signal);
    } catch (error) {
      throw classifyUpstreamEvidenceError(error) ?? error;
    }
    // A3-C item 2: the consumer's own layered read of the producer body (provenance included).
    return { source_kind: "REAL", hub: hubOrRefusal(hub, input.runId) };
  }
}

/** Repository default: `<repo>/packages/contracts/ai-native/bridge/evidence` (same depth from src/ and dist/). */
export const DEFAULT_EVIDENCE_FIXTURE_FILE = resolve(
  __dirname,
  "../../../../../packages/contracts/ai-native/bridge/evidence/research_evidence_hub.fixture.json",
);

export class FixtureEvidenceReader implements AiNativeEvidenceReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly file: string = DEFAULT_EVIDENCE_FIXTURE_FILE) {}

  async read(input: AiNativeEvidenceReadInput): Promise<AiNativeEvidenceRead> {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      throw new AiNativeEvidenceReadError("UNAVAILABLE");
    }
    return { source_kind: "FIXTURE", hub: hubOrRefusal(raw !== null && typeof raw === "object" ? { ...(raw as Record<string, unknown>), run_id: input.runId } : raw, input.runId) };
  }
}
