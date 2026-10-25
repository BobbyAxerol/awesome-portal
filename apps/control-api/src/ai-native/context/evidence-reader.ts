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
import type { AiNativeEvidenceSourceKind } from "../session.contract";
// S11-E1 (C1 leftover): the cache facts a tool read carries (`evidence-cache-reader.ts`).
import type { EvidenceCacheFacts } from "./evidence-cache-reader";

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

/** A typed evidence read failure: NOT_READABLE (404 and 403 alike) or UNAVAILABLE. */
export class AiNativeEvidenceReadError extends Error {
  constructor(readonly reason: "NOT_READABLE" | "UNAVAILABLE") {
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

@Injectable()
export class ResearchEvidenceReader implements AiNativeEvidenceReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchEvidenceService) private readonly evidence: ResearchEvidenceService,
    /** Re-checked on every read, like the Evidence controller does per request: a membership revoked after the session was created closes the tool (DX-68). */
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: AiNativeEvidenceReadInput): Promise<AiNativeEvidenceRead> {
    if (!(await this.workspaces.isMember(input.workspaceId, input.actorUserId))) throw new AiNativeEvidenceReadError("NOT_READABLE");
    let hub: ResearchEvidenceHubResponse;
    try {
      hub = await this.evidence.hub({ workspaceId: input.workspaceId, actorUserId: input.actorUserId }, input.runId, input.signal);
    } catch (error) {
      throw classifyUpstreamEvidenceError(error) ?? error;
    }
    if (hub.run_id !== input.runId) throw new AiNativeEvidenceReadError("UNAVAILABLE");
    return { source_kind: "REAL", hub };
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
    const parsed = ResearchEvidenceHubResponseSchema.safeParse(
      raw !== null && typeof raw === "object" ? { ...(raw as Record<string, unknown>), run_id: input.runId } : raw,
    );
    if (!parsed.success) throw new AiNativeEvidenceReadError("UNAVAILABLE");
    return { source_kind: "FIXTURE", hub: parsed.data };
  }
}
