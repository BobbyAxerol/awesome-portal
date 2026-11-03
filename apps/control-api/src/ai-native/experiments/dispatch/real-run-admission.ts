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
 *   user, availability facts only;
 * - cancel (S6-B2, DX-180) = `ResearchProgressService.cancel(user, scope, …)`
 *   after the route's own `ResearchProgressCancelRequestSchema.safeParse`
 *   (`RS/progress.controller.ts:281-298`), the body verbatim.
 *
 * Membership of `scope.workspaceId` is re-checked by the caller's experiments
 * store transaction before any call here (the routes' `isMember` is mirrored
 * by `withActor`, never skipped).
 *
 * What it never does: keep the PortalUser (an argument of one call), retry,
 * parse a message, cancel outside route 15 (S6-B2), or edit anything under
 * `src/research/**`.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { PortalUser } from "../../../domain";
import type { ResearchScope } from "../../../research/contracts";
import { ResearchEvidenceService } from "../../../research/evidence.service";
import { admissionFieldPath } from "../../../research/preflight-gates";
import { ResearchRequestedSpecSchema, type ResearchRequestedSpec } from "../../../research/preflight.contract";
import { asResearchPreflightError, ResearchPreflightService } from "../../../research/preflight.service";
import { ResearchProgressService, type ResearchRunRequestedSpecResponse } from "../../../research/progress.service";
// S6-B2 (DX-180): the upstream cancel route's request schema.
import { ResearchProgressCancelRequestSchema } from "../../../research/progress.contract";
import { ResearchRunAdmissionService } from "../../../research/run-admission.service";
import { ResearchRunCreateRequestSchema, type ResearchRunCreateRequest, type ResearchRunCreateResponse } from "../../../research/run-create.contract";
import { ResearchRunCreateService } from "../../../research/run-create.service";
import type { ResearchComputeOccupancy } from "../../../research/compute-occupancy"; // W2A U-R4
import {
  upstreamRefusal,
  type AiNativeRunAdmission,
  type EvidenceAvailabilityBody,
  type PreflightBody,
  type UpstreamResult,
} from "./run-admission.port";
// S12-P2B (BR-80, BR-89, BR-14, BR-72): the scope-only Run Library reads and Hub core facts.
import { ResearchRunLibraryQuerySchema, type ResearchRunLibraryResponse } from "../../../research/run-library.contract";
import { ResearchRunLibraryService } from "../../../research/run-library.service";
import { RUN_LIBRARY_IDS_MAX, type HubCoreFacts, type RunLibraryStatusFact } from "./run-admission.port";

/** S12-P2B: a Run Library page's rows as status facts (verbatim; rows other than LOGICAL_RUN keep their own status). */
export function runLibraryFacts(page: ResearchRunLibraryResponse): RunLibraryStatusFact[] {
  return page.items.map((item) => ({
    run_id: item.run_id,
    status: item.status,
    status_basis: item.status_basis.kind,
    alpha_id: item.binding?.alpha_id ?? null,
    alpha_version_id: item.binding?.alpha_version_id ?? null,
    created_at_utc_ms: item.created_at_utc_ms,
  }));
}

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
    @Inject(ResearchRunCreateService) private readonly runs: Pick<ResearchRunCreateService, "create"> & /* W2A U-R4 */ Partial<Pick<ResearchRunCreateService, "occupancy">>,
    @Inject(ResearchProgressService) private readonly progressService: Pick<ResearchProgressService, "read" | "requestedSpec">
      /* S6-B2 (DX-180) */ & Partial<Pick<ResearchProgressService, "cancel">>,
    @Inject(ResearchEvidenceService) private readonly evidence: Pick<ResearchEvidenceService, "hub">,
    /* S12-P2B (BR-80, BR-89, BR-14): the scope-only Run Library reads; absent → `runStatuses` / `runsOfAlpha` answer ABSENT. */
    @Optional() @Inject(ResearchRunLibraryService) private readonly library: Pick<ResearchRunLibraryService, "list"> | null = null,
  ) {}

  /** S12-P2B (BR-80, BR-89): the Run Library `ids` poll exactly as the route parses it (≤ 50 ids, exclusive with filters), scope-only. */
  async runStatuses(scope: ResearchScope, runIds: readonly string[]): Promise<UpstreamResult<RunLibraryStatusFact[]>> {
    if (!this.library) return { kind: "ABSENT", reason_code: "RUN_LIBRARY_NOT_BOUND" };
    const ids = [...new Set(runIds)];
    if (ids.length === 0) return { kind: "OK", status: 200, body: [] };
    if (ids.length > RUN_LIBRARY_IDS_MAX) return { kind: "ABSENT", reason_code: "RUN_LIBRARY_IDS_OVER_LIMIT" };
    const query = ResearchRunLibraryQuerySchema.safeParse({ ids, limit: RUN_LIBRARY_IDS_MAX });
    if (!query.success) return { kind: "REFUSED", status: 400, code: "RESEARCH_RUN_LIBRARY_INVALID", message: "Invalid Research run library query.", details: null };
    try {
      return { kind: "OK", status: 200, body: runLibraryFacts(await this.library.list(scope, query.data)) };
    } catch (error) {
      return upstreamRefusal(error);
    }
  }

  /** S12-P2B (BR-14 consumer half): the newest Run Library page of one alpha (route parse, scope-only); candidates only, never a link. */
  async runsOfAlpha(scope: ResearchScope, alphaId: string, limit: number): Promise<UpstreamResult<RunLibraryStatusFact[]>> {
    if (!this.library) return { kind: "ABSENT", reason_code: "RUN_LIBRARY_NOT_BOUND" };
    const query = ResearchRunLibraryQuerySchema.safeParse({ alpha: [alphaId], limit: Math.max(1, Math.min(limit, RUN_LIBRARY_IDS_MAX)) });
    if (!query.success) return { kind: "REFUSED", status: 400, code: "RESEARCH_RUN_LIBRARY_INVALID", message: "Invalid Research run library query.", details: null };
    try {
      return { kind: "OK", status: 200, body: runLibraryFacts(await this.library.list(scope, query.data)) };
    } catch (error) {
      return upstreamRefusal(error);
    }
  }

  /** S12-P2B (BR-72): Hub core digests, engine version and readiness, verbatim (no user, no methodology claims). */
  async hubCore(scope: ResearchScope, runId: string): Promise<UpstreamResult<HubCoreFacts>> {
    try {
      const hub = await this.evidence.hub(scope, runId);
      const core = hub.core;
      return { kind: "OK", status: 200, body: {
        run_id: hub.run_id, revision: hub.revision, readiness: hub.readiness, availability_state: hub.availability.state,
        requested_spec_digest: core.requested_spec_digest, effective_spec_digest: core.effective_spec_digest, dataset_binding_digest: core.dataset_binding_digest,
        manifest_digest: core.manifest_digest, source_transform_digest: core.source_transform_digest, engine_version: core.engine_version,
        source_adapter_id: core.source_adapter_id,
      } };
    } catch (error) {
      return upstreamRefusal(error);
    }
  }

  /** W2A U-R4: the scope-only compute occupancy, verbatim (no user); a refusal (403 non-member, 503 producer off) is typed. */
  async occupancy(scope: ResearchScope): Promise<UpstreamResult<ResearchComputeOccupancy>> {
    if (!this.runs.occupancy) return { kind: "ABSENT", reason_code: "OCCUPANCY_NOT_BOUND" };
    try {
      return { kind: "OK", status: 200, body: await this.runs.occupancy(scope) };
    } catch (error) {
      return upstreamRefusal(error);
    }
  }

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

  /** S6-B2 (DX-180): the same parse as the upstream cancel route, then the service on the request's PortalUser; the body verbatim. */
  async cancel(user: PortalUser, scope: ResearchScope, input: { runId: string; reason: string; requestId: string }): Promise<UpstreamResult<Record<string, unknown>>> {
    if (!this.progressService.cancel) return { kind: "ABSENT", reason_code: "CANCEL_NOT_BOUND" };
    const parsed = ResearchProgressCancelRequestSchema.safeParse({ reason: input.reason });
    if (!parsed.success) return { kind: "REFUSED", status: 400, code: "RESEARCH_PROGRESS_INVALID", message: "Invalid Research progress request.", details: null };
    try {
      const body = await this.progressService.cancel(user, scope, { runId: input.runId, reason: parsed.data.reason, requestId: input.requestId });
      return { kind: "OK", status: 202, body: body as unknown as Record<string, unknown> };
    } catch (error) {
      return upstreamRefusal(error);
    }
  }

  async evidenceAvailability(scope: ResearchScope, runId: string): Promise<UpstreamResult<EvidenceAvailabilityBody>> {
    try {
      const hub = await this.evidence.hub(scope, runId);
      return {
        kind: "OK", status: 200,
        body: { availability: hub.availability, readiness: hub.readiness, revision: hub.revision, as_of_utc_ms: hub.as_of_utc_ms,
          execution_refusals: hub.core.execution_refusals ?? null },
      };
    } catch (error) {
      return upstreamRefusal(error);
    }
  }
}
