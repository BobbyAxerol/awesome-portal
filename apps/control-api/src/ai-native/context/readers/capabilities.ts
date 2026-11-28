/**
 * S2 reader · V11 §12 group `runtime_capabilities`: what the Research
 * runtime can do, as far as it is readable without a signed-in user.
 *
 * REAL calls `ResearchFoundationService.journey(scope, { workspace_id })`
 * in-process (descriptor phases and mapping, inspection cursor, ETag). The
 * engine atlas (`atlas(user, …)`: engine releases, route and mode facts)
 * needs a PortalUser and is never called with a fabricated one. S12-P30
 * (BR-20): the reader re-reads the session owner (`readerPerson`) and asks in
 * that person's name; the document is some 150 kB and the tool hands 8, so the
 * agent gets a bounded summary (release, routes, modes, admission profiles)
 * that names what it leaves out. Every receipt stays `complete: false`:
 * `ENGINE_ATLAS_SUMMARY`, `ENGINE_ATLAS_UNAVAILABLE` (the journey stands), or
 * `NOT_AVAILABLE_IN_PROCESS` with no readable person.
 *
 * FIXTURE serves `research-foundation.journey-v5.valid.json` labelled
 * FIXTURE.
 *
 * What it never does: it never reads the atlas without a user, never keeps
 * one, never resolves a navigation, never caches across actors, and never
 * presents the journey descriptor or a route of the atlas as an execution
 * capability (the atlas says `PINNED_ENGINE_CATALOGUE_NOT_RUNTIME_ADMISSION`).
 */

import { Inject, Injectable, Optional } from "@nestjs/common";
import { z } from "zod";

import { ResearchFoundationService } from "../../../research/foundation.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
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

/** `ResearchAtlasResponse` is an interface upstream; validate the fields of the summary, ignore the rest. */
const EngineAtlasResponseSchema = z.object({
  schema_version: z.literal("research.engine-atlas-response.v1"),
  selected_release_id: z.string().min(1).max(200),
  selected_release_kind: z.string().min(1).max(40),
  atlas: z.object({
    manifest_revision: z.number().int().nonnegative(),
    current_release: z.object({
      release_id: z.string().min(1).max(200),
      package: z.string().min(1).max(200),
      installed_version: z.string().min(1).max(80).nullable(),
      native_installed_version: z.string().min(1).max(80).nullable(),
      verified: z.boolean(),
      trial_ceiling: z.number().int().nonnegative(),
    }).passthrough(),
    routes: z.array(z.object({
      route_id: z.string().min(1).max(200),
      family: z.string().min(1).max(120),
      execution_contract: z.string().min(1).max(200),
      status_word: z.string().min(1).max(120),
      default_for_new_runs: z.boolean(),
    }).passthrough()).max(64),
    modes: z.array(z.object({
      mode_id: z.string().min(1).max(200),
      display_name: z.string().min(1).max(200),
      default_schedule: z.string().min(1).max(120),
    }).passthrough()).max(32),
  }).passthrough(),
  portal_admission: z.object({
    profiles: z.array(z.object({
      profile_id: z.string().min(1).max(200),
      state: z.string().min(1).max(120),
      execution_route: z.string().min(1).max(200),
      optimization_mode: z.string().min(1).max(200),
    }).passthrough()).max(32),
  }).passthrough(),
  etag: z.string().min(1).max(200),
}).passthrough();

const ATLAS_NOT_HANDED = ["current_release.optimizer_defaults", "current_release.walk_forward_options", "current_release.preflight_limits", "routes[].engine_facts", "modes[].facts", "claims", "historical_releases"] as const;

/** What the tool hands of the atlas: enough to name what exists, nothing a run could be admitted on. */
export interface EngineAtlasSummary {
  state: "SUMMARY";
  selected_release_id: string;
  selected_release_kind: string;
  manifest_revision: number;
  etag: string;
  current_release: { release_id: string; package: string; installed_version: string | null; native_installed_version: string | null; verified: boolean; trial_ceiling: number };
  routes: Array<{ route_id: string; family: string; execution_contract: string; status_word: string; default_for_new_runs: boolean }>;
  modes: Array<{ mode_id: string; display_name: string; default_schedule: string }>;
  admission_profiles: Array<{ profile_id: string; state: string; execution_route: string; optimization_mode: string }>;
  not_handed: readonly string[];
  note: "CATALOGUE_FACTS_ONLY_PREFLIGHT_AND_RUN_ADMISSION_ARE_AUTHORITATIVE";
}

export type EngineAtlasRead = EngineAtlasSummary | { state: "NOT_AVAILABLE_IN_PROCESS" | "UNAVAILABLE"; reason: string };

export interface CapabilitiesReadData {
  journey: JourneyResponse;
  /** Engine releases, route and mode facts: a summary read as the person, or why not (BR-20). */
  engine_atlas: EngineAtlasRead;
}

export interface AiNativeCapabilitiesReader {
  readonly kind: ReaderSourceKind;
  read(input: ReaderInput): Promise<ReadResult<CapabilitiesReadData>>;
}

const ATLAS_ABSENCE = {
  state: "NOT_AVAILABLE_IN_PROCESS",
  reason: "The engine atlas needs a signed-in user context that the agent does not carry; it was not read.",
} as const;

const ATLAS_UNAVAILABLE = { state: "UNAVAILABLE", reason: "The engine atlas could not be read just now; the journey above is whole." } as const;

function summaryOf(raw: unknown): EngineAtlasRead {
  const parsed = EngineAtlasResponseSchema.safeParse(raw);
  if (!parsed.success) return ATLAS_UNAVAILABLE;
  const { atlas, portal_admission: admission } = parsed.data;
  const release = atlas.current_release;
  return {
    state: "SUMMARY",
    selected_release_id: parsed.data.selected_release_id,
    selected_release_kind: parsed.data.selected_release_kind,
    manifest_revision: atlas.manifest_revision,
    etag: parsed.data.etag,
    current_release: { release_id: release.release_id, package: release.package, installed_version: release.installed_version,
      native_installed_version: release.native_installed_version, verified: release.verified, trial_ceiling: release.trial_ceiling },
    routes: atlas.routes.map(({ route_id, family, execution_contract, status_word, default_for_new_runs }) => ({ route_id, family, execution_contract, status_word, default_for_new_runs })),
    modes: atlas.modes.map(({ mode_id, display_name, default_schedule }) => ({ mode_id, display_name, default_schedule })),
    admission_profiles: admission.profiles.map(({ profile_id, state, execution_route, optimization_mode }) => ({ profile_id, state, execution_route, optimization_mode })),
    not_handed: ATLAS_NOT_HANDED,
    note: "CATALOGUE_FACTS_ONLY_PREFLIGHT_AND_RUN_ADMISSION_ARE_AUTHORITATIVE",
  };
}

const ATLAS_ABSENCE_OF: Record<EngineAtlasRead["state"], { code: string; detail: string }> = {
  SUMMARY: { code: "ENGINE_ATLAS_SUMMARY", detail: "Journey read in full; the engine atlas is a summary: release, routes, modes, admission profiles." },
  UNAVAILABLE: { code: "ENGINE_ATLAS_UNAVAILABLE", detail: "Journey read in full; the engine atlas could not be read." },
  NOT_AVAILABLE_IN_PROCESS: { code: "NOT_AVAILABLE_IN_PROCESS", detail: "Journey read in full; the engine atlas was not read without a signed-in user." },
};

function receiptFor(source: ReaderSourceKind, journey: JourneyResponse, nowUtcMs: number, atlas: EngineAtlasRead) {
  return makeReadReceipt({
    operation_id: JOURNEY_OPERATION_ID,
    group: "runtime_capabilities",
    source_kind: source,
    ref: { revision: String(journey.descriptor.revision), etag: journey.etag },
    read_at_utc_ms: nowUtcMs,
    // The journey is whole, the atlas half of this group is at best a summary: never complete.
    complete: false,
    absence: ATLAS_ABSENCE_OF[atlas.state],
  });
}

@Injectable()
export class ResearchCapabilitiesReader implements AiNativeCapabilitiesReader {
  readonly kind = "REAL" as const;

  constructor(
    @Inject(ResearchFoundationService) private readonly foundation: Pick<ResearchFoundationService, "journey" | "atlas">,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
    /* S12-P30 (BR-20): absent → the atlas keeps its typed absence. */
    @Optional() @Inject(AI_NATIVE_RUNNER_ACTOR_RESOLVER) private readonly actors: Pick<AiNativeRunnerActorResolver, "resolve"> | null = null,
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
    const engineAtlas = await this.engineAtlas(input);
    return { receipt: receiptFor("REAL", parsed.data, input.nowUtcMs, engineAtlas), data: { journey: parsed.data, engine_atlas: engineAtlas } };
  }

  /** The atlas half, read as the person; a refusal of it leaves the journey standing. */
  private async engineAtlas(input: ReaderInput): Promise<EngineAtlasRead> {
    try {
      const person = await readerPerson(this.actors, input.actorUserId);
      if (!person) return ATLAS_ABSENCE;
      return summaryOf(await this.foundation.atlas(person, {}));
    } catch (error) {
      if (classifyResearchReadError(error)) return ATLAS_UNAVAILABLE;
      throw error;
    }
  }
}

export const JOURNEY_FIXTURE = "research-foundation.journey-v5.valid.json";

export class FixtureCapabilitiesReader implements AiNativeCapabilitiesReader {
  readonly kind = "FIXTURE" as const;

  constructor(private readonly dir?: string) {}

  async read(input: ReaderInput): Promise<ReadResult<CapabilitiesReadData>> {
    const parsed = JourneyResponseSchema.safeParse(readContractFixture(JOURNEY_FIXTURE, this.dir));
    if (!parsed.success) throw new AiNativeReadError("UNAVAILABLE");
    return { receipt: receiptFor("FIXTURE", parsed.data, input.nowUtcMs, ATLAS_ABSENCE), data: { journey: parsed.data, engine_atlas: ATLAS_ABSENCE } };
  }
}
