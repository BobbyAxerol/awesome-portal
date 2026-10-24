/**
 * S2-B2 readers of V11 §12 group `reports_artifacts_metadata`, both keyed by
 * a pinned run:
 *
 * - `research.read_report` → `researchReportDetailGetV1` through
 *   `ResearchReportService.read(scope, runId)`: the sealed Report detail or
 *   its typed `research.report-unavailable.v1` answer; a 409
 *   `RESEARCH_REPORT_NOT_READY` (repair retrying) is carried as a pending
 *   absence, never as a report;
 * - `research.read_release_candidate` → `researchReleaseCandidateComposeGetV1`
 *   through `ResearchReleaseCandidateService.detail(scope, runId)`, and with
 *   view `PACK` the locally sealed pack (`researchReleaseCandidatePackGetV1`,
 *   `pack(scope, releaseCandidateId)`) whose id the compose read names in
 *   `local_seal.release_candidate_id`; an unsealed candidate has no pack.
 *
 * Upstream note (BR-21): `ResearchReportService.read` may itself repair a
 * missing WFO report (claim + materialize) when the current-source feature
 * is on; this reader calls the same read the Report screen's GET calls and
 * adds no effect of its own, but it cannot opt out of that repair.
 *
 * `FixtureReportReader` / `FixtureReleaseCandidateReader` serve
 * `research-report.wfo-retained.valid.json` and
 * `research-release-candidate.wfo-retained.valid.json` bound to the pinned
 * run (FIXTURE); a sealed pack has no fixture (NOT_AVAILABLE_IN_FIXTURE).
 *
 * What it never does: it never materializes, exports, downloads, patches a
 * draft, seals or publishes; never rounds a metric; never turns an unsealed
 * candidate into a pack; and never tells a forbidden run from a missing one.
 */

import { Inject, Injectable } from "@nestjs/common";

import { ResearchReleaseCandidateComposeResponseSchema, ResearchReleaseCandidatePackResponseSchema } from "../../../research/release-candidate.contract";
import { ResearchReleaseCandidateService } from "../../../research/release-candidate.service";
import { ResearchReportReadResponseSchema } from "../../../research/report.contract";
import { ResearchReportError } from "../../../research/report.error";
import { ResearchReportService } from "../../../research/report.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import { absenceOf, guardedRead, notAvailable, readResearchFixture, rebind, validated, type ReaderPage } from "./paging";
import { AiNativeReadError, assertReaderMember, classifyResearchReadError, makeReadReceipt, type ReaderInput, type ReaderSourceKind, type ReadResult } from "./receipt";

export const AI_NATIVE_REPORT_READER = Symbol("AI_NATIVE_REPORT_READER");
export const AI_NATIVE_RELEASE_CANDIDATE_READER = Symbol("AI_NATIVE_RELEASE_CANDIDATE_READER");

export const REPORT_FIXTURE = "research-report.wfo-retained.valid.json";
export const RELEASE_CANDIDATE_FIXTURE = "research-release-candidate.wfo-retained.valid.json";
/**
 * S11-C4 (F5-04, BR-25): the one canonical pack (`pack` of the service-generated consumer fixtures). Its `pack_digest` seals its
 * own run, so it is served only for that run id and never re-bound (DX-S10-C1-7); consumer-fixtures.manifest.json pins it.
 */
export const RELEASE_CANDIDATE_PACK_FIXTURE = { file: "research-release-candidate.consumer.fixtures.json", member: "pack" } as const;

export type ReleaseCandidateView = "COMPOSE" | "PACK";

export interface ReportReadInput extends ReaderInput {
  runId: string;
}

export interface ReleaseCandidateReadInput extends ReaderInput {
  runId: string;
  view: ReleaseCandidateView;
}

export interface AiNativeReportReader {
  readonly kind: ReaderSourceKind;
  read(input: ReportReadInput): Promise<ReadResult<ReaderPage>>;
}

export interface AiNativeReleaseCandidateReader {
  readonly kind: ReaderSourceKind;
  read(input: ReleaseCandidateReadInput): Promise<ReadResult<ReaderPage>>;
}

export function reportPage(body: Record<string, unknown>, input: ReportReadInput, kind: ReaderSourceKind): ReadResult<ReaderPage> {
  const detail = body.schema_version === "research.report-detail.v1";
  return {
    receipt: makeReadReceipt({
      operation_id: "researchReportDetailGetV1",
      group: "reports_artifacts_metadata",
      source_kind: kind,
      ref: {
        run_id: input.runId,
        revision: detail ? (body.report_revision as string) : null,
        etag: typeof body.etag === "string" ? body.etag : null,
      },
      read_at_utc_ms: input.nowUtcMs,
      complete: true,
      absence: detail ? null : absenceOf(body.availability as { state: string; reason_code: string | null }, `report of a ${String(body.run_state)} run`),
    }),
    data: { body, next: null },
  };
}

function pendingReport(input: ReportReadInput, kind: ReaderSourceKind): ReadResult<ReaderPage> {
  return {
    receipt: makeReadReceipt({
      operation_id: "researchReportDetailGetV1",
      group: "reports_artifacts_metadata",
      source_kind: kind,
      ref: { run_id: input.runId },
      read_at_utc_ms: input.nowUtcMs,
      complete: true,
      absence: { code: "RESEARCH_REPORT_NOT_READY", detail: "report materialization is retrying upstream; no report exists yet" },
    }),
    data: { body: {}, next: null },
  };
}

function rcReceipt(input: ReleaseCandidateReadInput, kind: ReaderSourceKind, operation: string, body: Record<string, unknown>, absence: { code: string; detail: string } | null) {
  return makeReadReceipt({
    operation_id: operation,
    group: "reports_artifacts_metadata",
    source_kind: kind,
    ref: { run_id: input.runId, revision: typeof body.pack_digest === "string" ? body.pack_digest : typeof body.source_fingerprint === "string" ? body.source_fingerprint : null },
    read_at_utc_ms: input.nowUtcMs,
    complete: true,
    absence,
  });
}

export function composePage(body: Record<string, unknown>, input: ReleaseCandidateReadInput, kind: ReaderSourceKind): ReadResult<ReaderPage> {
  return {
    receipt: rcReceipt(input, kind, "researchReleaseCandidateComposeGetV1", body,
      absenceOf(body.availability as { state: string; reason_code: string | null }, "release candidate composition")),
    data: { body, next: null },
  };
}

@Injectable()
export class ResearchReportReader implements AiNativeReportReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchReportService) private readonly reports: Pick<ResearchReportService, "read">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: ReportReadInput): Promise<ReadResult<ReaderPage>> {
    await assertReaderMember(this.workspaces, input);
    let raw: unknown;
    try {
      raw = await this.reports.read({ workspaceId: input.workspaceId, actorUserId: input.actorUserId }, input.runId);
    } catch (error) {
      // Only the upstream's own pending answer becomes data; every other failure keeps its typed mapping (DX-65).
      if (error instanceof ResearchReportError && error.code === "RESEARCH_REPORT_NOT_READY") return pendingReport(input, this.kind);
      throw classifyResearchReadError(error) ?? error;
    }
    const body = validated(ResearchReportReadResponseSchema, raw);
    if (body.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
    return reportPage(body, input, this.kind);
  }
}

@Injectable()
export class ResearchReleaseCandidateReader implements AiNativeReleaseCandidateReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchReleaseCandidateService) private readonly candidates: Pick<ResearchReleaseCandidateService, "detail" | "pack">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: ReleaseCandidateReadInput): Promise<ReadResult<ReaderPage>> {
    const raw = await guardedRead(this.workspaces, input, (scope) => this.candidates.detail(scope, input.runId));
    const compose = validated(ResearchReleaseCandidateComposeResponseSchema, raw);
    if (compose.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
    if (input.view === "COMPOSE") return composePage(compose, input, this.kind);
    const seal = compose.local_seal as { state: string; release_candidate_id: string | null };
    if (seal.state !== "SEALED_LOCAL" || !seal.release_candidate_id) {
      return {
        receipt: rcReceipt(input, this.kind, "researchReleaseCandidatePackGetV1", {}, {
          code: "RELEASE_CANDIDATE_NOT_SEALED_LOCAL",
          detail: `the candidate is ${seal.state}; only a locally sealed candidate has a pack`,
        }),
        data: { body: {}, next: null },
      };
    }
    const packId = seal.release_candidate_id;
    const packRaw = await guardedRead(this.workspaces, input, (scope) => this.candidates.pack(scope, packId));
    const pack = validated(ResearchReleaseCandidatePackResponseSchema, packRaw);
    if (pack.run_id !== input.runId || pack.release_candidate_id !== packId) throw new AiNativeReadError("UNAVAILABLE");
    return { receipt: rcReceipt(input, this.kind, "researchReleaseCandidatePackGetV1", pack, null), data: { body: pack, next: null } };
  }
}

export class FixtureReportReader implements AiNativeReportReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly dir?: string) {}

  async read(input: ReportReadInput): Promise<ReadResult<ReaderPage>> {
    const body = validated(ResearchReportReadResponseSchema, rebind(readResearchFixture(REPORT_FIXTURE, this.dir), "run_id", input.runId));
    return reportPage(body, input, this.kind);
  }
}

export class FixtureReleaseCandidateReader implements AiNativeReleaseCandidateReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly dir?: string) {}

  async read(input: ReleaseCandidateReadInput): Promise<ReadResult<ReaderPage>> {
    if (input.view === "PACK") {
      // S11-C4 (F5-04): the canonical pack for its own run, verbatim; any other run keeps the typed absence.
      const raw = readResearchFixture(RELEASE_CANDIDATE_PACK_FIXTURE.file, this.dir) as Record<string, unknown>;
      const pack = validated(ResearchReleaseCandidatePackResponseSchema, raw[RELEASE_CANDIDATE_PACK_FIXTURE.member]);
      if (pack.run_id === input.runId) return { receipt: rcReceipt(input, this.kind, "researchReleaseCandidatePackGetV1", pack, null), data: { body: pack, next: null } };
      return {
        receipt: rcReceipt(input, this.kind, "researchReleaseCandidatePackGetV1", {},
          notAvailable("NOT_AVAILABLE_IN_FIXTURE", "no contracts fixture holds a sealed release candidate pack")),
        data: { body: {}, next: null },
      };
    }
    const raw = rebind(readResearchFixture(RELEASE_CANDIDATE_FIXTURE, this.dir), "run_id", input.runId);
    const withRun = raw && typeof raw === "object" && (raw as { run?: unknown }).run && typeof (raw as { run?: unknown }).run === "object"
      ? { ...(raw as Record<string, unknown>), run: { ...((raw as { run: Record<string, unknown> }).run), id: input.runId } }
      : raw;
    return composePage(validated(ResearchReleaseCandidateComposeResponseSchema, withRun), input, this.kind);
  }
}
