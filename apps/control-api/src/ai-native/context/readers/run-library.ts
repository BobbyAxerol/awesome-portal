/**
 * S2 reader · V11 §12 group `run_library_progress`: one page of the Research
 * Run Library (rows, lifecycle and stage cells, counters, filter catalog)
 * with its watermark `as_of_utc_ms` (HF-V11-04).
 *
 * REAL calls `ResearchRunLibraryService.list(scope, query)` in-process with
 * a query built by the upstream `ResearchRunLibraryQuerySchema` (read-only
 * import), so filters, cursor and limit obey exactly the published URL
 * grammar. The receipt is complete only on the last page: a page with
 * `has_more` returns `complete: false` and the upstream `next_cursor` as
 * `continuation`, so the model cannot claim "all runs" from one page.
 *
 * FIXTURE: no contracts fixture validates as a Run Library page, so the
 * fixture reader answers a typed `FIXTURE_NOT_PUBLISHED` absence.
 *
 * What it never does: it never reads progress with a fabricated user, never
 * merges pages, never recomputes a counter or a cell, and never caches
 * across actors.
 */

import { Inject, Injectable } from "@nestjs/common";

import {
  ResearchRunLibraryQuerySchema,
  ResearchRunLibraryResponseSchema,
  type ResearchRunLibraryResponse,
} from "../../../research/run-library.contract";
import { ResearchRunLibraryService } from "../../../research/run-library.service";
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

export const AI_NATIVE_RUN_LIBRARY_READER = Symbol("AI_NATIVE_RUN_LIBRARY_READER");
export const RUN_LIBRARY_OPERATION_ID = "researchRunLibraryListV1";

export interface RunLibraryFilters {
  q?: string;
  status?: string[];
  mode?: string[];
  alpha?: string[];
  ids?: string[];
  cursor?: string;
  limit?: number;
}

export interface RunLibraryReadInput extends ReaderInput {
  filters: RunLibraryFilters;
}

export interface AiNativeRunLibraryReader {
  readonly kind: ReaderSourceKind;
  read(input: RunLibraryReadInput): Promise<ReadResult<ResearchRunLibraryResponse | null>>;
}

@Injectable()
export class ResearchRunLibraryReader implements AiNativeRunLibraryReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchRunLibraryService) private readonly library: Pick<ResearchRunLibraryService, "list">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: RunLibraryReadInput): Promise<ReadResult<ResearchRunLibraryResponse>> {
    await assertReaderMember(this.workspaces, input);
    const query = ResearchRunLibraryQuerySchema.safeParse({
      workspace_id: input.workspaceId,
      ...(input.filters.q !== undefined ? { q: input.filters.q } : {}),
      ...(input.filters.status ? { status: input.filters.status } : {}),
      ...(input.filters.mode ? { mode: input.filters.mode } : {}),
      ...(input.filters.alpha ? { alpha: input.filters.alpha } : {}),
      ...(input.filters.ids ? { ids: input.filters.ids } : {}),
      ...(input.filters.cursor !== undefined ? { cursor: input.filters.cursor } : {}),
      ...(input.filters.limit !== undefined ? { limit: input.filters.limit } : {}),
    });
    // A query the published grammar refuses (for example ids with a cursor) is not read.
    if (!query.success) throw new AiNativeReadError("UNAVAILABLE", { code: "RUN_LIBRARY_QUERY_INVALID", detail: "The filters do not form a valid Run Library query; nothing was read." });
    let raw: unknown;
    try {
      raw = await this.library.list({ workspaceId: input.workspaceId, actorUserId: input.actorUserId }, query.data);
    } catch (error) {
      throw classifyResearchReadError(error) ?? error;
    }
    const parsed = ResearchRunLibraryResponseSchema.safeParse(raw);
    if (!parsed.success) throw new AiNativeReadError("UNAVAILABLE");
    const page = parsed.data.page;
    return {
      receipt: makeReadReceipt({
        operation_id: RUN_LIBRARY_OPERATION_ID,
        group: "run_library_progress",
        source_kind: "REAL",
        ref: {},
        read_at_utc_ms: input.nowUtcMs,
        complete: !page.has_more,
        continuation: page.has_more ? page.next_cursor : null,
        row_count: parsed.data.items.length,
      }),
      data: parsed.data,
    };
  }
}

export class FixtureRunLibraryReader implements AiNativeRunLibraryReader {
  readonly kind = "FIXTURE" as const;

  async read(input: RunLibraryReadInput): Promise<ReadResult<null>> {
    return {
      receipt: makeReadReceipt({
        operation_id: RUN_LIBRARY_OPERATION_ID,
        group: "run_library_progress",
        source_kind: "FIXTURE",
        ref: {},
        read_at_utc_ms: input.nowUtcMs,
        complete: false,
        absence: { code: "FIXTURE_NOT_PUBLISHED", detail: "No contracts fixture publishes a Run Library page; nothing was read." },
      }),
      data: null,
    };
  }
}
