/**
 * S2 reader · V11 §12 group `alpha_source_version`: the Research Alpha
 * registry rows (versions, declaration, lifecycle) of one alpha.
 *
 * The upstream `ResearchAlphaImportService.listPage(user, scope, …)` needs a
 * PortalUser (it evaluates `may_activate` and the run admission precheck
 * from the caller's role). S12-P30 (BR-20): after the membership re-check the
 * REAL reader re-reads the session owner (`readerPerson`) and asks for the
 * first page in that person's own name, so the answer is the one the person's
 * route gives. No readable person → a typed `NOT_AVAILABLE_IN_PROCESS` absence
 * and nothing read. Source bytes are never readable through any Research
 * operation (GAP-A2-09, BR-11): every answer says so as `source: NOT_PUBLISHED`.
 *
 * S12-P30 (BR-11, thanhvuong half): a version registered through AI Native has
 * its bytes in a draft revision of this workspace. `draft_sources` names that
 * revision while its digest, the registration's and the registry's all agree;
 * the text itself is read with `draft.read`, which is the SOURCE egress class
 * and needs the draft pinned, never through this WORKSPACE_REFERENCE tool. A
 * version imported elsewhere stays `NOT_PUBLISHED` (R3 for Bobby). A list cut
 * at its cap or a failed lookup leaves the receipt incomplete, so a version not
 * listed never reads as having no draft.
 *
 * The FIXTURE reader serves `research-alpha-import.registry.valid.json`
 * (validated, entries filtered to the asked alpha) labelled FIXTURE.
 *
 * What it never does: it never calls parse, gates, register or activate,
 * never reads source text, never fabricates or keeps a user, and never caches
 * across actors.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";
import { z } from "zod";

import { WorkspacesRepository } from "../../../repos/workspaces";
import { ResearchAlphaImportService } from "../../../research/alpha-import.service";
import { upstreamHex } from "../../authoring/authoring.logic";
import { AI_NATIVE_AUTHORING_STORE, REGISTRATIONS_OF_ALPHA_LIMIT, type AiNativeAuthoringStore, type AiNativeAuthoringTx } from "../../authoring/authoring.store";
import { AI_NATIVE_RUNNER_ACTOR_RESOLVER, type AiNativeRunnerActorResolver } from "../../experiments/dispatch/runner-actor";
import { readerPerson } from "./reader-person";
import {
  AiNativeReadError,
  assertReaderMember,
  classifyResearchReadError,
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
  lifecycle_state: z.enum(["DRAFT", "ACTIVE", "SUPERSEDED", "ABANDONED", "ARCHIVED", "RETIRED"]),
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
  /** The ref judge asks whether the alpha exists here, nothing else: `draft_sources` are not looked up. */
  existenceOnly?: boolean;
}

/** BR-11: the draft revision that holds a registered version's exact bytes; the text is `draft.read`'s to hand. */
export interface AlphaDraftSource {
  alpha_version_id: string;
  draft_id: string;
  revision_id: string;
  source_digest: string;
}

/** At most this many `draft_sources` in one answer, newest registration first (they sit in the head of the tool output). */
const DRAFT_SOURCES_MAX = 12;

export interface AlphaReadData {
  alpha_id: string;
  /** Registry page of this alpha, or null when the registry was not read (typed in the receipt absence). */
  registry: AlphaRegistryPage | null;
  /** Source bytes are never published by a Research read (GAP-A2-09). */
  source: { state: "NOT_PUBLISHED"; reason_code: "SOURCE_READ_NOT_PUBLISHED" };
  /** BR-11: null = not looked up (no registry, or the lookup failed). [] = no version of this page has a matching draft revision, unless `draft_sources_cut`. */
  draft_sources: AlphaDraftSource[] | null;
  /** More versions match than the cap: a version not listed may still have a draft revision. */
  draft_sources_cut: boolean;
}

type DraftLookup = { sources: AlphaDraftSource[] | null; cut: boolean; failed: boolean };

const DRAFTS_NOT_LOOKED_UP: DraftLookup = { sources: null, cut: false, failed: false };

function draftLookupAbsence(lookup: DraftLookup): { code: string; detail: string } | undefined {
  if (lookup.failed) return { code: "DRAFT_SOURCES_NOT_READ", detail: "The registry was read; the draft revisions of its versions were not looked up." };
  if (lookup.cut) return { code: "DRAFT_SOURCES_CUT", detail: `The first ${DRAFT_SOURCES_MAX} matching draft revisions are listed; a version not listed may still have one.` };
  return undefined;
}

export interface AiNativeAlphaReader {
  readonly kind: ReaderSourceKind;
  read(input: AlphaReadInput): Promise<ReadResult<AlphaReadData>>;
}

const SOURCE_NOT_PUBLISHED = { state: "NOT_PUBLISHED", reason_code: "SOURCE_READ_NOT_PUBLISHED" } as const;

@Injectable()
export class ResearchAlphaReader implements AiNativeAlphaReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
    /* S12-P30 (BR-20): the person's own registry read; either absent → the typed absence, nothing read. */
    @Optional() @Inject(ResearchAlphaImportService) private readonly imports: Pick<ResearchAlphaImportService, "listPage"> | null = null,
    @Optional() @Inject(AI_NATIVE_RUNNER_ACTOR_RESOLVER) private readonly actors: Pick<AiNativeRunnerActorResolver, "resolve"> | null = null,
    /* S12-P30 (BR-11): this workspace's registrations; absent → `draft_sources` null. */
    @Optional() @Inject(AI_NATIVE_AUTHORING_STORE) private readonly authoring: Pick<AiNativeAuthoringStore, "withActor"> | null = null,
  ) {}

  async read(input: AlphaReadInput): Promise<ReadResult<AlphaReadData>> {
    await assertReaderMember(this.workspaces, input);
    const person = this.imports ? await readerPerson(this.actors, input.actorUserId) : null;
    if (!this.imports || !person) {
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
        data: { alpha_id: input.alphaId, registry: null, source: SOURCE_NOT_PUBLISHED, draft_sources: null, draft_sources_cut: false },
      };
    }
    let raw: unknown;
    try {
      raw = await this.imports.listPage(person, { workspaceId: input.workspaceId, actorUserId: input.actorUserId }, input.alphaId);
    } catch (error) {
      throw classifyResearchReadError(error) ?? error;
    }
    const parsed = AlphaRegistryPageSchema.safeParse(raw);
    if (!parsed.success) throw new AiNativeReadError("UNAVAILABLE");
    const registry = parsed.data;
    const lookup = input.existenceOnly ? DRAFTS_NOT_LOOKED_UP : await this.draftSources(input, registry);
    const absence = draftLookupAbsence(lookup);
    return {
      receipt: makeReadReceipt({
        operation_id: ALPHA_REGISTRY_OPERATION_ID,
        group: "alpha_source_version",
        source_kind: "REAL",
        ref: { alpha_id: input.alphaId, revision: registry.entries[0] ? String(registry.entries[0].alpha_revision) : null },
        read_at_utc_ms: input.nowUtcMs,
        complete: registry.next_cursor === null && !lookup.failed,
        truncated: lookup.cut,
        row_count: registry.entries.length,
        ...(absence ? { absence } : {}),
      }),
      data: { alpha_id: input.alphaId, registry, source: SOURCE_NOT_PUBLISHED, draft_sources: lookup.sources, draft_sources_cut: lookup.cut },
    };
  }

  /** BR-11: a registration counts only when the registry row and the stored revision both still carry its digest. */
  private async draftSources(input: AlphaReadInput, registry: AlphaRegistryPage): Promise<DraftLookup> {
    if (!this.authoring) return DRAFTS_NOT_LOOKED_UP;
    const registered = new Map(registry.entries.map((entry) => [entry.alpha_version_id, entry.source_digest]));
    if (registered.size === 0) return { sources: [], cut: false, failed: false };
    let rows: Awaited<ReturnType<AiNativeAuthoringTx["registrationsOfAlpha"]>>;
    try {
      rows = await this.authoring.withActor({ actorUserId: input.actorUserId, workspaceId: input.workspaceId }, "read",
        (tx) => tx.registrationsOfAlpha(input.workspaceId, input.alphaId));
    } catch {
      return { sources: null, cut: false, failed: true };
    }
    const found = new Map<string, AlphaDraftSource>();
    let cut = rows.length === REGISTRATIONS_OF_ALPHA_LIMIT;
    for (const row of rows) {
      if (found.has(row.alpha_version_id) || registered.get(row.alpha_version_id) !== upstreamHex(row.source_digest)) continue;
      if (row.revision_draft_id !== row.draft_id || row.revision_source_digest !== row.source_digest) continue;
      if (found.size === DRAFT_SOURCES_MAX) {
        cut = true;
        break;
      }
      found.set(row.alpha_version_id, { alpha_version_id: row.alpha_version_id, draft_id: row.draft_id, revision_id: row.revision_id, source_digest: row.source_digest });
    }
    return { sources: [...found.values()], cut, failed: false };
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
      data: { alpha_id: input.alphaId, registry, source: SOURCE_NOT_PUBLISHED, draft_sources: null, draft_sources_cut: false },
    };
  }
}
