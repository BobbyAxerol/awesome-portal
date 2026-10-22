/**
 * S2 reader · V11 §12 group `alpha_source_version`: the Research Alpha
 * registry rows (versions, declaration, lifecycle) of one alpha.
 *
 * The upstream `ResearchAlphaImportService.listPage(user, scope, …)` needs a
 * PortalUser (it evaluates `may_activate` and the run admission precheck
 * from the caller's role), and this module never fabricates one. So the
 * REAL reader answers, after the membership re-check, a typed
 * `NOT_AVAILABLE_IN_PROCESS` absence and reads nothing (backend request
 * BR-20). Source bytes are never readable through any Research operation
 * (GAP-A2-09, BR-11): every answer says so as `source: NOT_PUBLISHED`.
 *
 * The FIXTURE reader serves `research-alpha-import.registry.valid.json`
 * (validated, entries filtered to the asked alpha) labelled FIXTURE.
 *
 * What it never does: it never calls parse, gates, register or activate,
 * never reads source text, never fabricates a user, and never caches across
 * actors.
 */

import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { WorkspacesRepository } from "../../../repos/workspaces";
import {
  AiNativeReadError,
  assertReaderMember,
  makeReadReceipt,
  readContractFixture,
  type ReaderInput,
  type ReaderSourceKind,
  type ReadResult,
} from "./receipt";

export const AI_NATIVE_ALPHA_READER = Symbol("AI_NATIVE_ALPHA_READER");

/** Upstream alpha id grammar (`run-library.contract.ts` AlphaIdSchema), repeated because it is not exported. */
export const AiNativeAlphaIdSchema = z.string().regex(/^[a-z][a-z0-9-]{2,63}$/);
export const ALPHA_REGISTRY_OPERATION_ID = "researchAlphaRegistryListV1";

/**
 * The upstream registry list is a TypeScript interface with no zod schema, so
 * the reader validates the envelope and the fields it relies on and keeps
 * every entry verbatim (passthrough).
 */
const RegistryEntrySchema = z.object({
  alpha_id: z.string().min(1).max(200),
  alpha_version_id: z.string().min(1).max(200),
  version_label: z.string().min(1).max(200),
  lifecycle_state: z.enum(["DRAFT", "ACTIVE", "SUPERSEDED", "ABANDONED"]),
  source_digest: z.string().regex(/^[0-9a-f]{64}$/),
  alpha_revision: z.number().int().nonnegative(),
  registered_at_utc_ms: z.number().int().nonnegative(),
}).passthrough();
export const AlphaRegistryPageSchema = z.object({
  schema_version: z.literal("research.alpha-registry.v1"),
  entries: z.array(RegistryEntrySchema).max(200),
  total: z.number().int().nonnegative(),
  next_cursor: z.string().min(1).nullable(),
}).strict();
export type AlphaRegistryPage = z.infer<typeof AlphaRegistryPageSchema>;

export interface AlphaReadInput extends ReaderInput {
  alphaId: string;
}

export interface AlphaReadData {
  alpha_id: string;
  /** Registry page of this alpha, or null when the registry was not read (typed in the receipt absence). */
  registry: AlphaRegistryPage | null;
  /** Source bytes are never published by a Research read (GAP-A2-09). */
  source: { state: "NOT_PUBLISHED"; reason_code: "SOURCE_READ_NOT_PUBLISHED" };
}

export interface AiNativeAlphaReader {
  readonly kind: ReaderSourceKind;
  read(input: AlphaReadInput): Promise<ReadResult<AlphaReadData>>;
}

const SOURCE_NOT_PUBLISHED = { state: "NOT_PUBLISHED", reason_code: "SOURCE_READ_NOT_PUBLISHED" } as const;

@Injectable()
export class ResearchAlphaReader implements AiNativeAlphaReader {
  readonly kind = "REAL" as const;

  constructor(@Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">) {}

  async read(input: AlphaReadInput): Promise<ReadResult<AlphaReadData>> {
    await assertReaderMember(this.workspaces, input);
    // BR-20: the registry list needs a PortalUser; nothing is read without one.
    return {
      receipt: makeReadReceipt({
        operation_id: ALPHA_REGISTRY_OPERATION_ID,
        group: "alpha_source_version",
        source_kind: "REAL",
        ref: { alpha_id: input.alphaId },
        read_at_utc_ms: input.nowUtcMs,
        complete: false,
        absence: {
          code: "NOT_AVAILABLE_IN_PROCESS",
          detail: "The alpha registry needs a signed-in user context that the agent does not carry; nothing was read.",
        },
      }),
      data: { alpha_id: input.alphaId, registry: null, source: SOURCE_NOT_PUBLISHED },
    };
  }
}

export const ALPHA_REGISTRY_FIXTURE = "research-alpha-import.registry.valid.json";

export class FixtureAlphaReader implements AiNativeAlphaReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly dir?: string) {}

  async read(input: AlphaReadInput): Promise<ReadResult<AlphaReadData>> {
    const parsed = AlphaRegistryPageSchema.safeParse(readContractFixture(ALPHA_REGISTRY_FIXTURE, this.dir));
    if (!parsed.success) throw new AiNativeReadError("UNAVAILABLE");
    const entries = parsed.data.entries.filter((entry) => entry.alpha_id === input.alphaId);
    const registry: AlphaRegistryPage = { ...parsed.data, entries, total: entries.length, next_cursor: null };
    return {
      receipt: makeReadReceipt({
        operation_id: ALPHA_REGISTRY_OPERATION_ID,
        group: "alpha_source_version",
        source_kind: "FIXTURE",
        ref: { alpha_id: input.alphaId, revision: entries[0] ? String(entries[0].alpha_revision) : null },
        read_at_utc_ms: input.nowUtcMs,
        complete: true,
        row_count: entries.length,
      }),
      data: { alpha_id: input.alphaId, registry, source: SOURCE_NOT_PUBLISHED },
    };
  }
}
