/**
 * S2-B2 reader of V11 §12 group `freeze_selection`: the Freeze screen of one
 * pinned run, as a historical read (`researchFreezeDetailGetV1`) or a
 * retained current-source read (`researchCurrentSourceFreezeGetV1`), plus the
 * current-source what-if basis (the sealed θ* and the retained parent trials
 * the what-if lane is built from).
 *
 * `ResearchFreezeReader` calls `ResearchFreezeService.detail`,
 * `ResearchCurrentSourceService.freeze` and
 * `ResearchCurrentSourceService.whatIfBasis` in-process (read-only import).
 * It never calls `ResearchFreezeService.verify` (a byte re-read with its own
 * receipt) and never the what-if evaluate action. The what-if basis has no
 * public schema upstream; it is checked here against its TypeScript shape
 * (exact decimal strings, the byte receipt by its upstream schema) and its
 * trials are the paged rows.
 *
 * `FixtureFreezeReader` serves `research-current-source.freeze-binding.valid.json`
 * bound to the pinned run (FIXTURE); the historical lane and the what-if
 * basis have no validating fixture and answer NOT_AVAILABLE_IN_FIXTURE.
 *
 * What it never does: it never writes, never verifies or re-reads bytes,
 * never evaluates a what-if, never rounds a parameter or an objective, never
 * merges the two lanes, and never tells a forbidden run from a missing one.
 */

import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { ArtifactByteVerificationSchema } from "../../../research/artifact-verify.contract";
import {
  ResearchCurrentSourceFreezeResponseSchema,
  ResearchCurrentSourceNotApplicableResponseSchema,
} from "../../../research/current-source.contract";
import { ResearchCurrentSourceService } from "../../../research/current-source.service";
import { ResearchFreezeReadQuerySchema, ResearchFreezeResponseSchema } from "../../../research/freeze.contract";
import { ResearchFreezeService } from "../../../research/freeze.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import { absenceOf, guardedRead, notAvailable, readResearchFixture, rebind, validated, type ReaderPage, type UpstreamQuery } from "./paging";
import { AiNativeReadError, makeReadReceipt, type ReaderInput, type ReaderSourceKind, type ReadResult } from "./receipt";
import type { ResearchLane } from "./search";

export const AI_NATIVE_FREEZE_READER = Symbol("AI_NATIVE_FREEZE_READER");

export const FREEZE_CURRENT_SOURCE_FIXTURE = "research-current-source.freeze-binding.valid.json";

export type FreezeView = "FREEZE" | "WHAT_IF_BASIS";

export interface FreezeReadInput extends ReaderInput {
  runId: string;
  lane: ResearchLane;
  view: FreezeView;
  /** HISTORICAL `{ fold?: number }`; otherwise empty. */
  query: UpstreamQuery;
}

export interface AiNativeFreezeReader {
  readonly kind: ReaderSourceKind;
  read(input: FreezeReadInput): Promise<ReadResult<ReaderPage>>;
}

const Decimal = z.string().regex(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/).max(96);
const ParameterMap = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), Decimal);

/** The upstream `WhatIfBasis` (whatif.service.ts) re-checked field by field; values stay the exact strings it holds. */
export const WhatIfBasisSchema = z.object({
  runId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
  frozen: ParameterMap,
  trials: z.array(z.object({
    trialId: z.string().min(1).max(160),
    state: z.string().min(1).max(64),
    objective: Decimal.nullable(),
    parameters: ParameterMap,
  }).strict()).max(6_400),
  bytes: ArtifactByteVerificationSchema,
}).strict();

function freezeReceipt(input: FreezeReadInput, kind: ReaderSourceKind, operation: string, body: Record<string, unknown>, extra: {
  complete: boolean; row_count?: number; absence?: { code: string; detail: string } | null;
}) {
  return makeReadReceipt({
    operation_id: operation,
    group: "freeze_selection",
    source_kind: kind,
    ref: {
      run_id: input.runId,
      lane: input.lane,
      revision: typeof body.revision === "string" ? body.revision : null,
      etag: typeof body.etag === "string" ? body.etag : null,
    },
    read_at_utc_ms: input.nowUtcMs,
    ...extra,
  });
}

/** Freeze body (either lane, or the NOT_APPLICABLE answer) → a section read. */
export function freezePage(body: Record<string, unknown>, input: FreezeReadInput, kind: ReaderSourceKind): ReadResult<ReaderPage> {
  const historical = input.lane === "HISTORICAL";
  const operation = historical ? "researchFreezeDetailGetV1" : "researchCurrentSourceFreezeGetV1";
  let absence: { code: string; detail: string } | null;
  if (body.schema_version === "research.current-source-not-applicable.v1") {
    const lane = body.lane as { reason_code: string; run_profile: string };
    absence = { code: lane.reason_code, detail: `current-source freeze not applicable: run profile ${lane.run_profile}` };
  } else {
    absence = absenceOf(body.availability as { state: string; reason_code: string | null }, historical ? "historical freeze" : "current-source freeze");
  }
  return { receipt: freezeReceipt(input, kind, operation, body, { complete: true, absence }), data: { body, next: null } };
}

/** What-if basis → page over its retained parent trials (one upstream read; the tool pages by offset). */
export function whatIfBasisPage(basis: z.infer<typeof WhatIfBasisSchema>, input: FreezeReadInput, kind: ReaderSourceKind): ReadResult<ReaderPage> {
  const body: Record<string, unknown> = {
    schema_version: "ai_native.what_if_basis_read.v1",
    run_id: basis.runId,
    frozen_selection_parameters: basis.frozen,
    byte_verification: basis.bytes,
    trials: basis.trials,
  };
  return {
    receipt: freezeReceipt(input, kind, "researchCurrentSourceFreezeGetV1", body, { complete: true, row_count: basis.trials.length }),
    data: { body, rowsPath: ["trials"], query: input.query, next: null, sourceRowCount: basis.trials.length },
  };
}

@Injectable()
export class ResearchFreezeReader implements AiNativeFreezeReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchFreezeService) private readonly freeze: Pick<ResearchFreezeService, "detail">,
    @Inject(ResearchCurrentSourceService) private readonly currentSource: Pick<ResearchCurrentSourceService, "freeze" | "whatIfBasis">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: FreezeReadInput): Promise<ReadResult<ReaderPage>> {
    if (input.view === "WHAT_IF_BASIS") {
      const raw = await guardedRead(this.workspaces, input, (scope) => this.currentSource.whatIfBasis(scope, input.runId, input.signal));
      const parsed = WhatIfBasisSchema.safeParse(raw);
      if (!parsed.success || parsed.data.runId !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
      return whatIfBasisPage(parsed.data, input, this.kind);
    }
    if (input.lane === "HISTORICAL") {
      const query = ResearchFreezeReadQuerySchema.safeParse(input.query);
      if (!query.success) throw new AiNativeReadError("UNAVAILABLE");
      const raw = await guardedRead(this.workspaces, input, (scope) => this.freeze.detail(scope, input.runId, query.data));
      const body = validated(ResearchFreezeResponseSchema, raw);
      if (body.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
      return freezePage(body, input, this.kind);
    }
    const raw = await guardedRead(this.workspaces, input, (scope) => this.currentSource.freeze(scope, input.runId, input.signal));
    const body = (raw as { schema_version?: string }).schema_version === "research.current-source-not-applicable.v1"
      ? validated(ResearchCurrentSourceNotApplicableResponseSchema, raw)
      : validated(ResearchCurrentSourceFreezeResponseSchema, raw);
    if (body.run_id !== input.runId) throw new AiNativeReadError("UNAVAILABLE");
    return freezePage(body, input, this.kind);
  }
}

export class FixtureFreezeReader implements AiNativeFreezeReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly dir?: string) {}

  async read(input: FreezeReadInput): Promise<ReadResult<ReaderPage>> {
    if (input.view === "FREEZE" && input.lane === "CURRENT_SOURCE") {
      const body = validated(ResearchCurrentSourceFreezeResponseSchema, rebind(readResearchFixture(FREEZE_CURRENT_SOURCE_FIXTURE, this.dir), "run_id", input.runId));
      return freezePage(body, input, this.kind);
    }
    const operation = input.lane === "HISTORICAL" && input.view === "FREEZE" ? "researchFreezeDetailGetV1" : "researchCurrentSourceFreezeGetV1";
    return {
      receipt: freezeReceipt(input, this.kind, operation, {}, {
        complete: true,
        row_count: 0,
        absence: notAvailable("NOT_AVAILABLE_IN_FIXTURE", input.view === "WHAT_IF_BASIS"
          ? "the what-if basis has no contracts fixture"
          : "no contracts fixture validates as a whole historical Freeze response"),
      }),
      data: { body: {}, next: null },
    };
  }
}
