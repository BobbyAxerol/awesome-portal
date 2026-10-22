/**
 * S2 reader · V11 §12 group `runtime_capabilities`: what the Research
 * runtime can do, as far as it is readable without a signed-in user.
 *
 * REAL calls `ResearchFoundationService.journey(scope, { workspace_id })`
 * in-process (descriptor phases and mapping, inspection cursor, ETag). The
 * engine atlas (`atlas(user, …)`: engine releases, route and mode facts)
 * needs a PortalUser and is never called with a fabricated one, so every
 * receipt says `complete: false` with `NOT_AVAILABLE_IN_PROCESS` for it
 * (backend request BR-20).
 *
 * FIXTURE serves `research-foundation.journey-v5.valid.json` labelled
 * FIXTURE.
 *
 * What it never does: it never reads the atlas without a user, never
 * resolves a navigation, never caches across actors, and never presents the
 * journey descriptor as an execution capability.
 */

import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { ResearchFoundationService } from "../../../research/foundation.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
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

export const AI_NATIVE_CAPABILITIES_READER = Symbol("AI_NATIVE_CAPABILITIES_READER");
export const JOURNEY_OPERATION_ID = "researchJourneyGetV1";

/** `ResearchJourneyResponse` is an interface upstream; validate what the tool relies on, keep the rest verbatim. */
export const JourneyResponseSchema = z.object({
  schema_version: z.literal("research.journey-response.v1"),
  descriptor: z.object({
    schema_version: z.string().min(1).max(120),
    descriptor_id: z.string().min(1).max(200),
    revision: z.number().int().nonnegative(),
    content_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    phases: z.array(z.unknown()).max(64),
    mapping: z.unknown(),
  }).passthrough(),
  inspection: z.object({
    canonical_query: z.string().max(4_096),
    pick_effect: z.literal("INSPECTION_ONLY"),
  }).passthrough(),
  etag: z.string().min(1).max(200),
}).strict();
export type JourneyResponse = z.infer<typeof JourneyResponseSchema>;

export interface CapabilitiesReadData {
  journey: JourneyResponse;
  /** Engine releases, route and mode facts: not read in process (BR-20). */
  engine_atlas: { state: "NOT_AVAILABLE_IN_PROCESS"; reason: string };
}

export interface AiNativeCapabilitiesReader {
  readonly kind: ReaderSourceKind;
  read(input: ReaderInput): Promise<ReadResult<CapabilitiesReadData>>;
}

const ATLAS_ABSENCE = {
  state: "NOT_AVAILABLE_IN_PROCESS",
  reason: "The engine atlas needs a signed-in user context that the agent does not carry; it was not read.",
} as const;

function receiptFor(source: ReaderSourceKind, journey: JourneyResponse, nowUtcMs: number) {
  return makeReadReceipt({
    operation_id: JOURNEY_OPERATION_ID,
    group: "runtime_capabilities",
    source_kind: source,
    ref: { revision: String(journey.descriptor.revision), etag: journey.etag },
    read_at_utc_ms: nowUtcMs,
    // The journey is whole, the atlas half of this group is not read: never complete.
    complete: false,
    absence: { code: "NOT_AVAILABLE_IN_PROCESS", detail: "Journey read in full; the engine atlas was not read without a signed-in user." },
  });
}

@Injectable()
export class ResearchCapabilitiesReader implements AiNativeCapabilitiesReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchFoundationService) private readonly foundation: Pick<ResearchFoundationService, "journey">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
  ) {}

  async read(input: ReaderInput): Promise<ReadResult<CapabilitiesReadData>> {
    await assertReaderMember(this.workspaces, input);
    let raw: unknown;
    try {
      raw = await this.foundation.journey({ workspaceId: input.workspaceId, actorUserId: input.actorUserId }, { workspace_id: input.workspaceId });
    } catch (error) {
      throw classifyResearchReadError(error) ?? error;
    }
    const parsed = JourneyResponseSchema.safeParse(raw);
    if (!parsed.success) throw new AiNativeReadError("UNAVAILABLE");
    return { receipt: receiptFor("REAL", parsed.data, input.nowUtcMs), data: { journey: parsed.data, engine_atlas: ATLAS_ABSENCE } };
  }
}

export const JOURNEY_FIXTURE = "research-foundation.journey-v5.valid.json";

export class FixtureCapabilitiesReader implements AiNativeCapabilitiesReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly dir?: string) {}

  async read(input: ReaderInput): Promise<ReadResult<CapabilitiesReadData>> {
    const parsed = JourneyResponseSchema.safeParse(readContractFixture(JOURNEY_FIXTURE, this.dir));
    if (!parsed.success) throw new AiNativeReadError("UNAVAILABLE");
    return { receipt: receiptFor("FIXTURE", parsed.data, input.nowUtcMs), data: { journey: parsed.data, engine_atlas: ATLAS_ABSENCE } };
  }
}
