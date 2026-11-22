/**
 * S4-B2 · the sources picker (DX-129; route 19; hi-fi `06_HANDOFF.md:146`,
 * guide `G:988`).
 *
 * Two sections, never merged: `registered` = the upstream Research Alpha
 * registry page (`ResearchAlphaImportService.listPage(user, scope, alphaId,
 * cursor)`, user route, `request.portalUser` passed through) with every entry
 * verbatim (the built-in Delta stays as upstream lists it); `drafts` = this
 * workspace's AI Native drafts with head and registration state (S4-B1
 * `AiNativeDraftsService.list`). An upstream refusal leaves the registered
 * section `UNAVAILABLE` with its native code and the drafts section intact.
 *
 * What it never does: fabricate a PortalUser, merge a draft into the registry
 * list (`dr_*` is never shown as `av_*`), read source bytes, or call parse,
 * gates, register or activate.
 */

import { Inject, Injectable } from "@nestjs/common";

import type { PortalUser } from "../../domain";
import { ResearchAlphaImportError } from "../../research/alpha-import.error";
import { ResearchAlphaImportService } from "../../research/alpha-import.service";
import { AiNativeClock } from "../clock";
import { AiNativeDraftsService } from "../drafts/drafts.service";
import { AiNativeAuthoringSourcesSchema, type AiNativeAuthoringSources } from "./authoring.contract";
import { etagOfAuthoring } from "./authoring.logic";
import type { AuthoringActor } from "./validation.service";

@Injectable()
export class AiNativeSourcesService {
  constructor(
    @Inject(ResearchAlphaImportService) private readonly imports: Pick<ResearchAlphaImportService, "listPage">,
    @Inject(AiNativeDraftsService) private readonly drafts: Pick<AiNativeDraftsService, "list">,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
  ) {}

  async list(user: PortalUser, actor: AuthoringActor, query: { registered_cursor?: string; drafts_cursor?: string; alpha_id?: string }): Promise<AiNativeAuthoringSources> {
    // Drafts first: membership is checked there (neutral 404) before anything upstream is asked.
    const drafts = await this.drafts.list(actor, { ...(query.alpha_id ? { alpha_id: query.alpha_id } : {}), ...(query.drafts_cursor ? { cursor: query.drafts_cursor } : {}) });
    let registered: AiNativeAuthoringSources["registered"];
    try {
      const page = await this.imports.listPage(user, { workspaceId: actor.workspaceId, actorUserId: actor.actorUserId }, query.alpha_id, query.registered_cursor);
      registered = {
        availability: "AVAILABLE",
        entries: page.entries.map((entry) => ({ ...entry }) as Record<string, unknown>),
        total: page.total,
        next_cursor: page.next_cursor,
        absence: null,
      };
    } catch (error) {
      if (!(error instanceof ResearchAlphaImportError)) throw error;
      registered = {
        availability: "UNAVAILABLE",
        entries: [],
        total: null,
        next_cursor: null,
        absence: { code: error.status >= 500 ? "VALIDATION_UNAVAILABLE" : "VALIDATION_UPSTREAM_REFUSED", native_code: error.code, message: error.message.slice(0, 500) },
      };
    }
    const body = {
      schema_version: "ai_native.authoring_sources.v1" as const,
      workspace_id: actor.workspaceId,
      registered,
      drafts: { entries: drafts.items, next_cursor: drafts.continuation },
      as_of_utc_ms: this.clock.now(),
    };
    return AiNativeAuthoringSourcesSchema.parse({
      ...body,
      etag: etagOfAuthoring("src", [registered.entries.map((entry) => [entry.alpha_version_id, entry.alpha_revision]), registered.availability,
        drafts.etag, query, actor.actorUserId]),
    });
  }
}
