/**
 * S12-P2B (BR-64, BR-65, F8-11, F8-12; DX-P2B-03) · the run-setup producer AI Native calls instead of a copy.
 *
 * `AiNativeExperimentCompileService.setupOptions` used to mirror the private
 * `ResearchRunSetupController.load` (copy risk BR-65). With this producer bound
 * it calls the Research route's own handler `ResearchRunSetupController.options`
 * in process, with the request's own PortalUser and the bound workspace: the
 * same `RunSetupContextSchema` parse, the same membership check, the same
 * eligibility, atlas, catalog, CURRENT-release and temporal-guard composition,
 * the same refusals (`ResearchPreflightError`). The controller instance is the
 * one Nest built for the route (looked up through `ModuleRef`, `strict: false`),
 * never a second construction.
 *
 * What it never does: keep the PortalUser (an argument of one call), take a
 * workspace from the caller other than the bound one, call the CSRF write
 * `window-suggestions` (the browser calls it with the person's session, B4),
 * or catch and reshape a refusal (the caller maps it).
 */

import { Inject, Injectable, Optional } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";

import type { PortalUser } from "../../domain";
import { ResearchRunSetupController } from "../../research/run-setup.controller";
import type { RunSetupOptions } from "../../research/run-setup.contract";

export const AI_NATIVE_RUN_SETUP_PRODUCER = Symbol("AI_NATIVE_RUN_SETUP_PRODUCER");

export interface AiNativeRunSetupContext {
  alpha_id: string;
  alpha_version_id: string;
  dataset_id: string;
  symbol: string;
  timeframe: string;
}

export interface AiNativeRunSetupProducer {
  /** The Research `GET runs/setup-options` handler's answer for this context, in process, on the request's PortalUser. */
  setupOptions(user: PortalUser, scope: { workspaceId: string; actorUserId: string }, context: AiNativeRunSetupContext): Promise<RunSetupOptions>;
}

/** The handler surface this producer uses (the route method, as Nest calls it). */
type SetupRouteHandler = Pick<ResearchRunSetupController, "options">;

/** The request shape the handler reads (`portalUser`, `portalWorkspaceId`); nothing else of a request is forwarded. */
function requestOf(user: PortalUser, workspaceId: string): Parameters<ResearchRunSetupController["options"]>[0] {
  return { portalUser: user, portalWorkspaceId: workspaceId, headers: {} } as unknown as Parameters<ResearchRunSetupController["options"]>[0];
}

/** A reply that records headers only (`cache-control: private, no-store` is the handler's; nothing is sent). */
function replyOf(): Parameters<ResearchRunSetupController["options"]>[2] {
  const reply = { header: () => reply };
  return reply as unknown as Parameters<ResearchRunSetupController["options"]>[2];
}

@Injectable()
export class ResearchRouteRunSetupProducer implements AiNativeRunSetupProducer {
  private handler: SetupRouteHandler | null = null;

  constructor(@Optional() @Inject(ModuleRef) private readonly moduleRef: Pick<ModuleRef, "get"> | null = null) {}

  /** Tests (and a host that builds the controller itself) hand the route handler directly. */
  static forHandler(handler: SetupRouteHandler): ResearchRouteRunSetupProducer {
    const producer = new ResearchRouteRunSetupProducer(null);
    producer.handler = handler;
    return producer;
  }

  private route(): SetupRouteHandler {
    if (this.handler) return this.handler;
    if (!this.moduleRef) throw new Error("Research run setup route is not registered.");
    return this.moduleRef.get(ResearchRunSetupController, { strict: false });
  }

  async setupOptions(user: PortalUser, scope: { workspaceId: string; actorUserId: string }, context: AiNativeRunSetupContext): Promise<RunSetupOptions> {
    const query = { alpha_id: context.alpha_id, alpha_version_id: context.alpha_version_id, dataset_id: context.dataset_id, symbol: context.symbol,
      timeframe: context.timeframe, workspace_id: scope.workspaceId };
    return await this.route().options(requestOf(user, scope.workspaceId), query, replyOf()) as RunSetupOptions;
  }
}
