/**
 * S10-C1 (BR-27) reader of V11 §12 group `run_library_progress`: two
 * scope-only reads of one pinned run that no S2 tool covered.
 *
 * - `CONSOLE` → `researchProgressConsoleGetV1` through
 *   `ResearchProgressService.console(scope, runId, after_seq, limit)`: the
 *   run's console lines after a sequence (`lines`), paged by `after_seq`
 *   until `source_latest_sequence`; the text is the run's own output and is
 *   carried verbatim as untrusted data.
 * - `SPARKLINE` → `researchRunLibrarySparklineV1` through
 *   `ResearchRunLibraryService.sparkline(scope, runId)`: the Run Library card
 *   curve (≤ 24 display points, extrema kept by the upstream), with its own
 *   availability as the typed absence when no series is published.
 *
 * Both services take the scope (workspace + actor) only, never a PortalUser
 * (BR-20), and are read-only imports. `FixtureRunProgressReader` answers
 * NOT_AVAILABLE_IN_FIXTURE: no contracts fixture holds a console page or a
 * sparkline response.
 *
 * What it never does: it never reads the live progress state (that needs a
 * PortalUser), never subscribes to the progress stream, never reconciles a
 * run, never recomputes or resamples a point, and never tells a forbidden run
 * from a missing one.
 */

import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { ResearchProgressService } from "../../../research/progress.service";
import { ResearchRunLibrarySparklineResponseSchema } from "../../../research/run-library.contract";
import { ResearchRunLibraryService } from "../../../research/run-library.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import { absenceOf, guardedRead, notAvailable, rowsAt, validated, type ReaderPage, type UpstreamQuery } from "./paging";
import { AiNativeReadError, makeReadReceipt, type ReaderInput, type ReaderSourceKind, type ReadResult } from "./receipt";

export const AI_NATIVE_RUN_PROGRESS_READER = Symbol("AI_NATIVE_RUN_PROGRESS_READER");

export const RUN_PROGRESS_VIEWS = ["CONSOLE", "SPARKLINE"] as const;
export type RunProgressView = (typeof RUN_PROGRESS_VIEWS)[number];

export const RUN_PROGRESS_OPERATIONS: Record<RunProgressView, string> = {
  CONSOLE: "researchProgressConsoleGetV1",
  SPARKLINE: "researchRunLibrarySparklineV1",
};

/** Console lines per upstream page this reader asks for (the upstream maximum is 500). */
export const RUN_PROGRESS_CONSOLE_LIMIT = 200;

/**
 * The console response is a TypeScript interface upstream
 * (`progress.service.ts` `ResearchProgressConsoleResponse`, no zod export);
 * these are the facts this read relies on, checked and never repaired.
 */
const ConsoleShapeSchema = z.object({
  schema_version: z.literal("research.progress-console.v1"),
  run_id: z.string(),
  after_seq: z.number().int().nonnegative(),
  source_latest_sequence: z.number().int().nonnegative(),
  retention_floor_sequence: z.number().int().nonnegative(),
  lines: z.array(z.object({ sequence: z.number().int().nonnegative(), text: z.string() }).passthrough()).max(500),
}).strict();

export interface RunProgressReadInput extends ReaderInput {
  runId: string;
  view: RunProgressView;
  /** CONSOLE positioning: `after_seq` (default 0). */
  query: UpstreamQuery;
}

export interface AiNativeRunProgressReader {
  readonly kind: ReaderSourceKind;
  read(input: RunProgressReadInput): Promise<ReadResult<ReaderPage>>;
}

/** Upstream body of one view → page (rows path, next `after_seq`, typed absence, honest `complete`). */
export function runProgressPage(body: Record<string, unknown>, input: RunProgressReadInput, kind: ReaderSourceKind): ReadResult<ReaderPage> {
  if (input.view === "CONSOLE") {
    const lines = body.lines as Array<{ sequence: number }>;
    const last = lines.at(-1)?.sequence ?? null;
    const latest = body.source_latest_sequence as number;
    const next: UpstreamQuery | null = last !== null && last < latest ? { after_seq: last } : null;
    return {
      receipt: makeReadReceipt({
        operation_id: RUN_PROGRESS_OPERATIONS.CONSOLE, group: "run_library_progress", source_kind: kind, ref: { run_id: input.runId },
        read_at_utc_ms: input.nowUtcMs, complete: next === null, row_count: lines.length,
        absence: (body.retention_floor_sequence as number) > (body.after_seq as number)
          ? { code: "CONSOLE_RETENTION_FLOOR", detail: `lines up to sequence ${body.retention_floor_sequence as number} are no longer retained` } : null,
      }),
      data: { body, rowsPath: ["lines"], query: input.query, next, sourceRowCount: null },
    };
  }
  const availability = body.availability as { state: string; reason_code: string | null };
  return {
    receipt: makeReadReceipt({
      operation_id: RUN_PROGRESS_OPERATIONS.SPARKLINE, group: "run_library_progress", source_kind: kind,
      ref: { run_id: input.runId, revision: typeof body.source_revision === "string" ? body.source_revision : null },
      read_at_utc_ms: input.nowUtcMs, complete: true, row_count: rowsAt(body, ["values"]).length,
      absence: absenceOf(availability, "run sparkline"),
    }),
    data: { body, rowsPath: ["values"], query: input.query, next: null, sourceRowCount: null },
  };
}

@Injectable()
export class ResearchRunProgressReader implements AiNativeRunProgressReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchProgressService) private readonly progress: Pick<ResearchProgressService, "console">,
    @Inject(ResearchRunLibraryService) private readonly library: Pick<ResearchRunLibraryService, "sparkline">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: RunProgressReadInput): Promise<ReadResult<ReaderPage>> {
    const raw = await guardedRead(this.workspaces, input, async (scope) => {
      if (input.view === "SPARKLINE") return this.library.sparkline(scope, input.runId);
      const after = input.query.after_seq ?? 0;
      if (typeof after !== "number" || !Number.isSafeInteger(after) || after < 0) throw new AiNativeReadError("UNAVAILABLE");
      return this.progress.console(scope, input.runId, after, RUN_PROGRESS_CONSOLE_LIMIT);
    });
    const body = input.view === "SPARKLINE" ? validated(ResearchRunLibrarySparklineResponseSchema, raw) : validated(ConsoleShapeSchema, raw);
    if (body.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
    return runProgressPage(body, input, this.kind);
  }
}

export class FixtureRunProgressReader implements AiNativeRunProgressReader {
  readonly kind = "FIXTURE" as const;

  async read(input: RunProgressReadInput): Promise<ReadResult<ReaderPage>> {
    return {
      receipt: makeReadReceipt({
        operation_id: RUN_PROGRESS_OPERATIONS[input.view], group: "run_library_progress", source_kind: this.kind, ref: { run_id: input.runId },
        read_at_utc_ms: input.nowUtcMs, complete: true, row_count: 0,
        absence: notAvailable("NOT_AVAILABLE_IN_FIXTURE", `no contracts fixture holds a ${input.view === "CONSOLE" ? "console page" : "run sparkline"}`),
      }),
      data: { body: {}, next: null },
    };
  }
}
