/**
 * S5-B2 · REAL binding of `AI_NATIVE_RUN_ADMISSION` (DX-156): the in-process
 * upstream services the flat AppModule already provides
 * (`app.module.ts:475-492`), called exactly as their same-origin routes call
 * them, so an AI Native dispatch and a New Run click reach the same authority:
 *
 * - preflight = `ResearchPreflightService.create(user, …)` + the caller-
 *   specific `run_admission` the preflight route adds from
 *   `ResearchRunAdmissionService.admissionFacts(user, …)`
 *   (`RS/preflight.controller.ts:42-115`; mirrored composition, a copy risk
 *   like BR-65: only `may_create_run` and `run_admission` are added, the
 *   `gates` list is left as the service returned it); refusals through the
 *   exported `asResearchPreflightError` exactly like the route;
 * - preflightGet = `ResearchPreflightService.get(scope, token)` (scope-only);
 * - create = `ResearchRunCreateService.create(user, …)` after the route's own
 *   `ResearchRunCreateRequestSchema.safeParse` (`RS/run-create.controller.ts:33-45`);
 * - requestedSpec = `ResearchProgressService.requestedSpec(scope, run)` (scope-only);
 * - progress = `ResearchProgressService.read(user, scope, run)` (PortalUser, BR-20);
 * - evidenceAvailability = `ResearchEvidenceService.hub(scope, run)` without a
 *   user, availability facts only.
 *
 * Membership of `scope.workspaceId` is re-checked by the caller's experiments
 * store transaction before any call here (the routes' `isMember` is mirrored
 * by `withActor`, never skipped).
 *
 * What it never does: keep the PortalUser (an argument of one call), retry,
 * parse a message, call cancel, or edit anything under `src/research/**`.
 */

import { Inject, Injectable } from "@nestjs/common";

import type { PortalUser } from "../../../domain";
import type { ResearchScope } from "../../../research/contracts";
import { ResearchEvidenceService } from "../../../research/evidence.service";
import { admissionFieldPath } from "../../../research/preflight-gates";
import { ResearchRequestedSpecSchema, type ResearchRequestedSpec } from "../../../research/preflight.contract";
import { asResearchPreflightError, ResearchPreflightService } from "../../../research/preflight.service";
import { ResearchProgressService, type ResearchRunRequestedSpecResponse } from "../../../research/progress.service";
import { ResearchRunAdmissionService } from "../../../research/run-admission.service";
import { ResearchRunCreateRequestSchema, type ResearchRunCreateRequest, type ResearchRunCreateResponse } from "../../../research/run-create.contract";
import { ResearchRunCreateService } from "../../../research/run-create.service";
import {
  upstreamRefusal,
  type AiNativeRunAdmission,
  type EvidenceAvailabilityBody,
  type PreflightBody,
  type UpstreamResult,
} from "./run-admission.port";

function preflightRefusal(error: unknown): UpstreamResult<never> {
  try {
    asResearchPreflightError(error);
  } catch (mapped) {
    return upstreamRefusal(mapped);
  }
  return { kind: "FAILED" };
}

@Injectable()
export class RealRunAdmission implements AiNativeRunAdmission {
  readonly runtime = "REAL" as const;
  readonly canCreate = true;

  constructor(
    @Inject(ResearchPreflightService) private readonly preflights: Pick<ResearchPreflightService, "create" | "get">,
    @Inject(ResearchRunAdmissionService) private readonly admission: Pick<ResearchRunAdmissionService, "admissionFacts">,
    @Inject(ResearchRunCreateService) private readonly runs: Pick<ResearchRunCreateService, "create">,
    @Inject(ResearchProgressService) private readonly progressService: Pick<ResearchProgressService, "read" | "requestedSpec">,
    @Inject(ResearchEvidenceService) private readonly evidence: Pick<ResearchEvidenceService, "hub">,
  ) {}

  async preflight(user: PortalUser, scope: ResearchScope, requestedSpec: ResearchRequestedSpec, requestId: string): Promise<UpstreamResult<PreflightBody>> {
    const parsed = ResearchRequestedSpecSchema.safeParse(requestedSpec);
    if (!parsed.success) return { kind: "REFUSED", status: 400, code: "RESEARCH_PREFLIGHT_INVALID", message: "Invalid Research preflight request.", details: null };
    try {
      const response = await this.preflights.create(user, scope, parsed.data, requestId);
      const facts = await this.admission.admissionFacts(user, scope, response.preflight_token);
      const run_admission = {
        may_create_run: facts.allowed,
        code: facts.allowed ? null : facts.code,
        message: facts.allowed ? null : facts.message,
        field_path: facts.allowed ? [] : admissionFieldPath(facts.message),
      };
      return { kind: "OK", status: 201, body: { ...response, may_create_run: facts.allowed, run_admission } };
    } catch (error) {
      return preflightRefusal(error);
    }
  }

  async preflightGet(scope: ResearchScope, preflightToken: string): Promise<UpstreamResult<PreflightBody>> {
    try {
      return { kind: "OK", status: 200, body: await this.preflights.get(scope, preflightToken) };
    } catch (error) {
      return preflightRefusal(error);
    }
  }

  async create(user: PortalUser, scope: ResearchScope, body: ResearchRunCreateRequest, requestId: string): Promise<UpstreamResult<ResearchRunCreateResponse>> {
    const parsed = ResearchRunCreateRequestSchema.safeParse(body);
    if (!parsed.success) return { kind: "REFUSED", status: 400, code: "RESEARCH_RUN_CREATE_INVALID", message: "Invalid Research run creation request.", details: null };
    try {
      return { kind: "OK", status: 202, body: await this.runs.create(user, scope, parsed.data, requestId) };
    } catch (error) {
      return upstreamRefusal(error);
    }
  }

  async requestedSpec(scope: ResearchScope, runId: string): Promise<UpstreamResult<ResearchRunRequestedSpecResponse>> {
    try {
      return { kind: "OK", status: 200, body: await this.progressService.requestedSpec(scope, runId) };
    } catch (error) {
      return upstreamRefusal(error);
    }
  }

  async progress(user: PortalUser, scope: ResearchScope, runId: string): Promise<UpstreamResult<Record<string, unknown>>> {
    try {
      return { kind: "OK", status: 200, body: (await this.progressService.read(user, scope, runId)) as unknown as Record<string, unknown> };
    } catch (error) {
      return upstreamRefusal(error);
    }
  }

  async evidenceAvailability(scope: ResearchScope, runId: string): Promise<UpstreamResult<EvidenceAvailabilityBody>> {
    try {
      const hub = await this.evidence.hub(scope, runId);
      return { kind: "OK", status: 200, body: { availability: hub.availability, readiness: hub.readiness, revision: hub.revision, as_of_utc_ms: hub.as_of_utc_ms } };
    } catch (error) {
      return upstreamRefusal(error);
    }
  }
}
