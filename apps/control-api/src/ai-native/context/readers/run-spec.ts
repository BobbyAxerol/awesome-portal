/**
 * S2 reader · V11 §12 group `data_requested_spec`: the immutable requested
 * spec of one run (dataset, symbol, timeframe, windows, parameters as the
 * user asked them), read through `ResearchProgressService.requestedSpec`
 * (scope-only, no PortalUser).
 *
 * The live progress read (`ResearchProgressService.read(user, …)`) needs a
 * PortalUser and is never called with a fabricated one: the data says
 * `progress: NOT_AVAILABLE_IN_PROCESS` (backend request BR-20); the
 * per-run lifecycle facts the Run Library publishes stay readable through
 * `research.list_runs` with `ids`.
 *
 * FIXTURE: no contracts fixture validates as a requested-spec response, so
 * the fixture reader answers a typed `FIXTURE_NOT_PUBLISHED` absence and
 * reads nothing.
 *
 * What it never does: it never starts, clones or preflights a run (the
 * spec's `clone` block is upstream data, not an action), never rewrites a
 * spec value, and never caches across actors.
 */

import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { ResearchProgressService } from "../../../research/progress.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import {
  AiNativeReadError,
  assertReaderMember,
  classifyResearchReadError,
  makeReadReceipt,
  type ReaderInput,
  type ReaderSourceKind,
  type ReadResult,
} from "./receipt";

export const AI_NATIVE_RUN_SPEC_READER = Symbol("AI_NATIVE_RUN_SPEC_READER");
export const REQUESTED_SPEC_OPERATION_ID = "researchRunRequestedSpecGetV1";

/** `ResearchRunRequestedSpecResponse` is an interface upstream; the reader validates it as published. */
export const RequestedSpecResponseSchema = z.object({
  schema_version: z.literal("research.run-requested-spec.v1"),
  run_id: z.string().min(1).max(128),
  requested_spec: z.record(z.unknown()),
  requested_spec_digest: z.string().regex(/^[0-9a-f]{64}$/),
  alpha_id: z.string().min(1).max(200),
  alpha_version_id: z.string().min(1).max(200),
  execution_profile_id: z.string().min(1).max(200),
  created_at_utc_ms: z.number().int().nonnegative(),
  clone: z.object({ intent_kind: z.literal("NEW"), requires_fresh_preflight: z.literal(true) }).strict(),
}).strict();
export type RequestedSpecResponse = z.infer<typeof RequestedSpecResponseSchema>;

export interface RunSpecReadInput extends ReaderInput {
  runId: string;
}

export interface RunSpecReadData {
  spec: RequestedSpecResponse | null;
  /** Live progress is not read in process (BR-20). */
  progress: { state: "NOT_AVAILABLE_IN_PROCESS"; reason: string };
}

export interface AiNativeRunSpecReader {
  readonly kind: ReaderSourceKind;
  read(input: RunSpecReadInput): Promise<ReadResult<RunSpecReadData>>;
}

const PROGRESS_ABSENCE = {
  state: "NOT_AVAILABLE_IN_PROCESS",
  reason: "Live progress needs a signed-in user context that the agent does not carry; read the Run Library row instead.",
} as const;

@Injectable()
export class ResearchRunSpecReader implements AiNativeRunSpecReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchProgressService) private readonly progress: Pick<ResearchProgressService, "requestedSpec">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: RunSpecReadInput): Promise<ReadResult<RunSpecReadData>> {
    await assertReaderMember(this.workspaces, input);
    let raw: unknown;
    try {
      raw = await this.progress.requestedSpec({ workspaceId: input.workspaceId, actorUserId: input.actorUserId }, input.runId);
    } catch (error) {
      throw classifyResearchReadError(error) ?? error;
    }
    const parsed = RequestedSpecResponseSchema.safeParse(raw);
    if (!parsed.success || parsed.data.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
    return {
      receipt: makeReadReceipt({
        operation_id: REQUESTED_SPEC_OPERATION_ID,
        group: "data_requested_spec",
        source_kind: "REAL",
        ref: { run_id: input.runId, alpha_id: parsed.data.alpha_id, revision: parsed.data.requested_spec_digest },
        read_at_utc_ms: input.nowUtcMs,
        complete: true,
      }),
      data: { spec: parsed.data, progress: PROGRESS_ABSENCE },
    };
  }
}

export class FixtureRunSpecReader implements AiNativeRunSpecReader {
  readonly kind = "FIXTURE" as const;

  async read(input: RunSpecReadInput): Promise<ReadResult<RunSpecReadData>> {
    return {
      receipt: makeReadReceipt({
        operation_id: REQUESTED_SPEC_OPERATION_ID,
        group: "data_requested_spec",
        source_kind: "FIXTURE",
        ref: { run_id: input.runId },
        read_at_utc_ms: input.nowUtcMs,
        complete: false,
        absence: { code: "FIXTURE_NOT_PUBLISHED", detail: "No contracts fixture publishes a requested spec; nothing was read." },
      }),
      data: { spec: null, progress: PROGRESS_ABSENCE },
    };
  }
}
