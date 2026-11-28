/**
 * S3-B1 · private worker callback (DX-95): the analysis worker posts its
 * `ai_native.analysis_result.v1` document here. It is not a browser or façade
 * route and is not in the public openapi; the R2 ledger lists it as
 * INTENTIONALLY_UNEXPOSED.
 *
 * Authentication copies the mechanism of `/internal/research/progress` (no
 * research code is imported beyond `PrincipalService`): an
 * `x-portal-principal` token signed with `INTERNAL_PRINCIPAL_SECRET`, principal
 * and username `ai-native-analysis-worker`, role ADMIN, authn method
 * `ai_native_analysis_writer`. Without the secret the route answers 503
 * `ANALYSIS_INGRESS_UNAVAILABLE`; any other principal 403
 * `ANALYSIS_INGRESS_FORBIDDEN`. The path ids must equal the body ids, and the
 * fencing token must match the attempt (checked by the ingest service), so a
 * stale or replayed worker cannot write into a newer attempt.
 */

import { Body, Controller, HttpCode, Inject, Param, Post, Req, UseFilters } from "@nestjs/common";
import type { FastifyRequest } from "fastify";

import { PrincipalService } from "../../auth/principal";
import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeErrorFilter } from "../ai-native-error.filter";
import { AiNativeError } from "../ai-native.error";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE } from "../session.contract";
import { AiNativeAnalysisResultIngestSchema } from "./analysis.contract";
import { AiNativeAnalysisIngestService } from "./analysis.ingest";

export const AI_NATIVE_ANALYSIS_WORKER_PRINCIPAL = "ai-native-analysis-worker";
export const AI_NATIVE_ANALYSIS_WRITER_AUTHN = "ai_native_analysis_writer";
/**
 * The result document the worker may post: 1 000 000 bytes, below the Fastify
 * default body limit (1 MiB) the app keeps; larger tables travel as STAGED
 * files under the artifact root (the gateway / BFF route is BR-owned).
 */
export const AI_NATIVE_ANALYSIS_INGEST_MAX_BODY_BYTES = 1_000_000;

@UseFilters(AiNativeErrorFilter)
@Controller("/internal/ai-native/analysis")
export class AiNativeAnalysisIngressController {
  constructor(
    @Inject(AiNativeAnalysisIngestService) private readonly ingest: AiNativeAnalysisIngestService,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "INTERNAL_PRINCIPAL_SECRET" | "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_ANALYSIS">,
  ) {}

  @Post(":analysisId/attempts/:attemptId")
  @HttpCode(200)
  async result(@Req() request: FastifyRequest, @Param("analysisId") analysisId: string, @Param("attemptId") attemptId: string, @Body() body: unknown) {
    if (this.config.FEATURE_AI_NATIVE !== "true" || this.config.FEATURE_AI_NATIVE_ANALYSIS !== "true") {
      throw new AiNativeError("AI_NATIVE_ANALYSIS_NOT_ENABLED", AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
    }
    this.assertWorkerPrincipal(request);
    if (Buffer.byteLength(JSON.stringify(body ?? null), "utf8") > AI_NATIVE_ANALYSIS_INGEST_MAX_BODY_BYTES) this.invalid();
    const parsed = AiNativeAnalysisResultIngestSchema.safeParse(body);
    if (!parsed.success || parsed.data.analysis_id !== analysisId || parsed.data.attempt_id !== attemptId) this.invalid();
    return this.ingest.ingest(parsed.data);
  }

  private invalid(): never {
    throw new AiNativeError("ANALYSIS_RESULT_INVALID", "The analysis result does not match the contract.", 400);
  }

  private assertWorkerPrincipal(request: FastifyRequest): void {
    const secret = this.config.INTERNAL_PRINCIPAL_SECRET;
    const raw = request.headers["x-portal-principal"];
    if (!secret) throw new AiNativeError("ANALYSIS_INGRESS_UNAVAILABLE", "Analysis result ingress is not configured.", 503);
    if (Array.isArray(raw) || typeof raw !== "string") {
      throw new AiNativeError("ANALYSIS_INGRESS_FORBIDDEN", "Analysis result source is not authorized.", 403);
    }
    const principal = new PrincipalService(secret).verify(raw);
    if (
      !principal || principal.principalId !== AI_NATIVE_ANALYSIS_WORKER_PRINCIPAL
      || principal.username !== AI_NATIVE_ANALYSIS_WORKER_PRINCIPAL
      || principal.role !== "ADMIN" || principal.mustChangePassword
      || !principal.authnMethods.includes(AI_NATIVE_ANALYSIS_WRITER_AUTHN)
    ) {
      throw new AiNativeError("ANALYSIS_INGRESS_FORBIDDEN", "Analysis result source is not authorized.", 403);
    }
  }
}
