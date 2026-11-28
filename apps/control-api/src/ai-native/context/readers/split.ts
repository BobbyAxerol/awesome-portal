/**
 * S2 reader · V11 §12 group `split_folds`: the split / chronology of one run
 * (warmup, IS, outer OOS, holdout, protocol, absence index) in one lane.
 *
 * HISTORICAL calls `ResearchSplitService.detail(scope, run)`;
 * CURRENT_SOURCE calls `ResearchCurrentSourceService.split(scope, run)`.
 * They are separate operations with separate receipts and never merged
 * (HF-V11-05). A current-source NOT_APPLICABLE response and the named
 * terminal absence (`NOT_RETAINED_TERMINAL`) are typed absences carried in
 * the receipt; a 409 lane refusal becomes LANE_CONFLICT with its
 * `lane_state`.
 *
 * FIXTURE: CURRENT_SOURCE serves `research-current-source.split.valid.json`
 * (validated, run id rewritten to the asked run like the NA-05 fixture);
 * no contracts fixture validates as a historical split, so that lane
 * answers `FIXTURE_NOT_PUBLISHED`.
 *
 * What it never does: it never unlocks a holdout, never presents a plan as
 * an execution, never computes a window, and never caches across actors.
 */

import { Inject, Injectable } from "@nestjs/common";

import {
  ResearchCurrentSourceNotApplicableResponseSchema,
  ResearchCurrentSourceSplitResponseSchema,
  ResearchCurrentSourceSplitTerminalAbsenceResponseSchema,
  type ResearchCurrentSourceNotApplicableResponse,
  type ResearchCurrentSourceSplitResponse,
  type ResearchCurrentSourceSplitTerminalAbsenceResponse,
} from "../../../research/current-source.contract";
import { ResearchCurrentSourceService } from "../../../research/current-source.service";
import { ResearchSplitResponseSchema, type ResearchSplitResponse } from "../../../research/split.contract";
import { ResearchSplitService } from "../../../research/split.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import type { AiNativeReadLane } from "../../session.contract";
import {
  AiNativeReadError,
  assertReaderMember,
  classifyResearchReadError,
  makeReadReceipt,
  readContractFixture,
  type ReadAbsence,
  type ReaderInput,
  type ReaderSourceKind,
  type ReadResult,
} from "./receipt";

export const AI_NATIVE_SPLIT_READER = Symbol("AI_NATIVE_SPLIT_READER");
export const SPLIT_OPERATION_ID = "researchSplitDetailGetV1";
export const CURRENT_SOURCE_SPLIT_OPERATION_ID = "researchCurrentSourceSplitGetV1";

export interface SplitReadInput extends ReaderInput {
  runId: string;
  lane: AiNativeReadLane;
}

export type CurrentSourceSplit =
  | ResearchCurrentSourceSplitResponse
  | ResearchCurrentSourceNotApplicableResponse
  | ResearchCurrentSourceSplitTerminalAbsenceResponse;

export type SplitReadData =
  | { lane: "HISTORICAL"; split: ResearchSplitResponse | null }
  | { lane: "CURRENT_SOURCE"; split: CurrentSourceSplit | null };

export interface AiNativeSplitReader {
  readonly kind: ReaderSourceKind;
  read(input: SplitReadInput): Promise<ReadResult<SplitReadData>>;
}

/** Classify a current-source split body: the retained split, or one of its two typed absences. */
export function parseCurrentSourceSplit(raw: unknown): { split: CurrentSourceSplit; absence: ReadAbsence | null } | null {
  const notApplicable = ResearchCurrentSourceNotApplicableResponseSchema.safeParse(raw);
  if (notApplicable.success) {
    return {
      split: notApplicable.data,
      absence: { code: notApplicable.data.availability.reason_code, detail: `current-source split is NOT_APPLICABLE for profile ${notApplicable.data.lane.run_profile}` },
    };
  }
  const terminal = ResearchCurrentSourceSplitTerminalAbsenceResponseSchema.safeParse(raw);
  if (terminal.success) {
    return {
      split: terminal.data,
      absence: {
        code: terminal.data.availability.reason_code,
        detail: `no sealed split was retained: effective status ${terminal.data.lane.effective_status}`,
        lane_state: "NOT_RETAINED_TERMINAL",
      },
    };
  }
  const split = ResearchCurrentSourceSplitResponseSchema.safeParse(raw);
  return split.success ? { split: split.data, absence: null } : null;
}

@Injectable()
export class ResearchSplitReader implements AiNativeSplitReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchSplitService) private readonly splits: Pick<ResearchSplitService, "detail">,
    @Inject(ResearchCurrentSourceService) private readonly currentSource: Pick<ResearchCurrentSourceService, "split">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: SplitReadInput): Promise<ReadResult<SplitReadData>> {
    await assertReaderMember(this.workspaces, input);
    const scope = { workspaceId: input.workspaceId, actorUserId: input.actorUserId };
    let raw: unknown;
    try {
      raw = input.lane === "CURRENT_SOURCE"
        ? await this.currentSource.split(scope, input.runId, input.signal)
        : await this.splits.detail(scope, input.runId, input.signal);
    } catch (error) {
      throw classifyResearchReadError(error) ?? error;
    }
    if (input.lane === "CURRENT_SOURCE") {
      const parsed = parseCurrentSourceSplit(raw);
      if (!parsed || parsed.split.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
      return {
        receipt: makeReadReceipt({
          operation_id: CURRENT_SOURCE_SPLIT_OPERATION_ID,
          group: "split_folds",
          source_kind: "REAL",
          ref: { run_id: input.runId, lane: "CURRENT_SOURCE", revision: parsed.split.revision, etag: parsed.split.etag },
          read_at_utc_ms: input.nowUtcMs,
          complete: true,
          absence: parsed.absence,
        }),
        data: { lane: "CURRENT_SOURCE", split: parsed.split },
      };
    }
    const parsed = ResearchSplitResponseSchema.safeParse(raw);
    if (!parsed.success || parsed.data.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
    return {
      receipt: makeReadReceipt({
        operation_id: SPLIT_OPERATION_ID,
        group: "split_folds",
        source_kind: "REAL",
        ref: { run_id: input.runId, lane: "HISTORICAL", revision: parsed.data.revision, etag: parsed.data.etag },
        read_at_utc_ms: input.nowUtcMs,
        complete: true,
      }),
      data: { lane: "HISTORICAL", split: parsed.data },
    };
  }
}

export const CURRENT_SOURCE_SPLIT_FIXTURE = "research-current-source.split.valid.json";

export class FixtureSplitReader implements AiNativeSplitReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly dir?: string) {}

  async read(input: SplitReadInput): Promise<ReadResult<SplitReadData>> {
    if (input.lane === "HISTORICAL") {
      return {
        receipt: makeReadReceipt({
          operation_id: SPLIT_OPERATION_ID,
          group: "split_folds",
          source_kind: "FIXTURE",
          ref: { run_id: input.runId, lane: "HISTORICAL" },
          read_at_utc_ms: input.nowUtcMs,
          complete: false,
          absence: { code: "FIXTURE_NOT_PUBLISHED", detail: "No contracts fixture publishes a historical split; nothing was read." },
        }),
        data: { lane: "HISTORICAL", split: null },
      };
    }
    const raw = readContractFixture(CURRENT_SOURCE_SPLIT_FIXTURE, this.dir);
    const parsed = parseCurrentSourceSplit(raw !== null && typeof raw === "object" ? { ...(raw as Record<string, unknown>), run_id: input.runId } : raw);
    if (!parsed) throw new AiNativeReadError("UNAVAILABLE");
    return {
      receipt: makeReadReceipt({
        operation_id: CURRENT_SOURCE_SPLIT_OPERATION_ID,
        group: "split_folds",
        source_kind: "FIXTURE",
        ref: { run_id: input.runId, lane: "CURRENT_SOURCE", revision: parsed.split.revision, etag: parsed.split.etag },
        read_at_utc_ms: input.nowUtcMs,
        complete: true,
        absence: parsed.absence,
      }),
      data: { lane: "CURRENT_SOURCE", split: parsed.split },
    };
  }
}
