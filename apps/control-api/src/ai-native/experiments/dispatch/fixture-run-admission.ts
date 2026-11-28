/**
 * S5-B2 · FIXTURE binding of `AI_NATIVE_RUN_ADMISSION` (DX-156), bound only
 * when `FEATURE_AI_NATIVE_FIXTURE_RUNS` is "true" (dev cells). It serves the
 * canonical files of `packages/contracts/fixtures/` verbatim and invents no
 * body:
 *
 * - preflight / preflightGet → `research-preflight.response.valid.json`
 *   (201 / 200). That canonical body says `may_create_run: false`, carries no
 *   `run_admission` and expired at `expires_at_utc_ms: 0`, so a FIXTURE
 *   dispatch ends `FAILED_BEFORE_ADMISSION` before any attempt and a FIXTURE
 *   reconcile never replays (DX-S5-B2-2);
 * - the canonical quota refusal `research-preflight.quota.valid.json` (503,
 *   `details` verbatim) is reachable through the constructor option only,
 *   which tests use (no fixture switcher in product code);
 * - create, requested-spec, progress and evidence have no canonical response
 *   body (`research-run-create.reproduction.valid.json` is a request) →
 *   `ABSENT` with `FIXTURE_BODY_NOT_PUBLISHED`, or `NOT_VERIFIED_FIXTURE` for
 *   link verify; `canCreate` is false so nothing is ever recorded as sent.
 *
 * S6-B2 (DX-180, DX-188): no canonical cancel answer exists (BR-77), so
 * `cancel` is not bound here: cancel stays not available in FIXTURE runtime.
 *
 * What it never does: read a PortalUser, call an upstream service, or mix
 * into a REAL command (the dispatcher refuses a runtime mismatch first).
 */

import type { PortalUser } from "../../../domain";
import type { ResearchScope } from "../../../research/contracts";
import type { ResearchRequestedSpec } from "../../../research/preflight.contract";
import type { ResearchRunRequestedSpecResponse } from "../../../research/progress.service";
import type { ResearchRunCreateRequest, ResearchRunCreateResponse } from "../../../research/run-create.contract";
import { DEFAULT_CONTRACT_FIXTURE_DIR, readContractFixture } from "../../context/readers/receipt";
import type { AiNativeRunAdmission, EvidenceAvailabilityBody, PreflightBody, UpstreamResult } from "./run-admission.port";

export const FIXTURE_PREFLIGHT_RESPONSE = "research-preflight.response.valid.json";
export const FIXTURE_PREFLIGHT_QUOTA = "research-preflight.quota.valid.json";
export const FIXTURE_BODY_NOT_PUBLISHED = "FIXTURE_BODY_NOT_PUBLISHED";
export const NOT_VERIFIED_FIXTURE = "NOT_VERIFIED_FIXTURE";

export interface FixtureRunAdmissionOptions {
  /** Test-only: answer preflight with the canonical quota refusal instead of the canonical response. */
  preflight?: "RESPONSE" | "QUOTA";
  dir?: string;
}

export class FixtureRunAdmission implements AiNativeRunAdmission {
  readonly runtime = "FIXTURE" as const;
  readonly canCreate = false;
  private readonly mode: "RESPONSE" | "QUOTA";
  private readonly dir: string;

  constructor(options: FixtureRunAdmissionOptions = {}) {
    this.mode = options.preflight ?? "RESPONSE";
    this.dir = options.dir ?? DEFAULT_CONTRACT_FIXTURE_DIR;
  }

  async preflight(_user: PortalUser, _scope: ResearchScope, _requestedSpec: ResearchRequestedSpec, _requestId: string): Promise<UpstreamResult<PreflightBody>> {
    return this.mode === "QUOTA" ? this.quota() : this.response(201);
  }

  async preflightGet(_scope: ResearchScope, _token: string): Promise<UpstreamResult<PreflightBody>> {
    return this.response(200);
  }

  async create(_user: PortalUser, _scope: ResearchScope, _body: ResearchRunCreateRequest, _requestId: string): Promise<UpstreamResult<ResearchRunCreateResponse>> {
    return { kind: "ABSENT", reason_code: FIXTURE_BODY_NOT_PUBLISHED };
  }

  async requestedSpec(_scope: ResearchScope, _runId: string): Promise<UpstreamResult<ResearchRunRequestedSpecResponse>> {
    return { kind: "ABSENT", reason_code: NOT_VERIFIED_FIXTURE };
  }

  async progress(_user: PortalUser, _scope: ResearchScope, _runId: string): Promise<UpstreamResult<Record<string, unknown>>> {
    return { kind: "ABSENT", reason_code: FIXTURE_BODY_NOT_PUBLISHED };
  }

  async evidenceAvailability(_scope: ResearchScope, _runId: string): Promise<UpstreamResult<EvidenceAvailabilityBody>> {
    return { kind: "ABSENT", reason_code: FIXTURE_BODY_NOT_PUBLISHED };
  }

  private response(status: number): UpstreamResult<PreflightBody> {
    try {
      return { kind: "OK", status, body: readContractFixture(FIXTURE_PREFLIGHT_RESPONSE, this.dir) as PreflightBody };
    } catch {
      return { kind: "FAILED" };
    }
  }

  private quota(): UpstreamResult<never> {
    try {
      const body = readContractFixture(FIXTURE_PREFLIGHT_QUOTA, this.dir) as { error: { code: string; message: string }; details?: Record<string, unknown> };
      return { kind: "REFUSED", status: 503, code: body.error.code, message: body.error.message, details: body.details ?? null };
    } catch {
      return { kind: "FAILED" };
    }
  }
}
