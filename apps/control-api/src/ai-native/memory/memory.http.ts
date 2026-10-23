/**
 * S7-B1 · HTTP plumbing of the memory routes (S7-1…S7-3; the profile routes
 * S7-4…S7-6 keep the profile controller's): the flag guards, the memory error
 * envelope (the module envelope plus typed `details`, never database text),
 * the ETag responder and the origin + CSRF proof of a write.
 */

import { type ArgumentsHost, Catch, type CanActivate, type ExceptionFilter, Inject, Injectable } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { constantTimeEqual, sha256 } from "../../auth/argon";
import { csrfCookieFrom, CSRF_HEADER, originAllowed } from "../../auth/cookies";
import type { ControlApiConfig } from "../../config";
import type { AuthSession, PortalUser } from "../../domain";
import { ifNoneMatchWeakly } from "../../research/etag";
import { CONTROL_API_CONFIG } from "../../tokens";
import { aiNativeErrorBody } from "../ai-native-error.filter";
import { AiNativeError, type AiNativeErrorStatus } from "../ai-native.error";
import { AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, type AiNativeErrorCode } from "../session.contract";
import type { AiNativeMemoryErrorBody } from "./memory.contract";

export interface AiNativeMemoryHttpRequest extends FastifyRequest {
  portalUser: PortalUser;
  portalWorkspaceId: string;
  portalSession: AuthSession & { csrfSecretHash: string };
}

export type AiNativeMemoryErrorDetails = NonNullable<AiNativeMemoryErrorBody["details"]>;

/** An `AiNativeError` with typed details for the memory envelope. */
export class AiNativeMemoryError extends AiNativeError {
  constructor(code: AiNativeErrorCode, message: string, status: AiNativeErrorStatus, readonly details: AiNativeMemoryErrorDetails = {}) {
    super(code, message, status);
    this.name = "AiNativeMemoryError";
  }
}

/** The details an error carries (memory errors and the profile's finding refusals), with undefined keys dropped. */
export function memoryDetailsOf(exception: AiNativeError): AiNativeMemoryErrorDetails | null {
  const raw = (exception as { details?: Record<string, unknown> }).details;
  if (!raw || typeof raw !== "object") return null;
  const kept = Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== undefined));
  return Object.keys(kept).length > 0 ? (kept as AiNativeMemoryErrorDetails) : null;
}

@Catch(AiNativeError)
export class AiNativeMemoryErrorFilter implements ExceptionFilter {
  catch(exception: AiNativeError, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const reply = context.getResponse<FastifyReply>();
    const request = context.getRequest<FastifyRequest>();
    const details = exception.status === 403 || exception.status === 404 ? null : memoryDetailsOf(exception);
    void reply.status(exception.status).send({ ...aiNativeErrorBody(exception, request), ...(details ? { details } : {}) });
  }
}

function notEnabled(code: "AI_NATIVE_READOUT_NOT_ENABLED" | "AI_NATIVE_REVIEWS_NOT_ENABLED"): AiNativeError {
  return new AiNativeError(code, AI_NATIVE_NEUTRAL_NOT_FOUND_MESSAGE, 404);
}

/** DX-199: `FEATURE_AI_NATIVE_READOUT` off → 404 `AI_NATIVE_READOUT_NOT_ENABLED` before the session guard. */
@Injectable()
export class AiNativeReadoutEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_READOUT">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_READOUT !== "true") throw notEnabled("AI_NATIVE_READOUT_NOT_ENABLED");
    return true;
  }
}

/** DX-199: reviews need the readout too; either off → 404 `AI_NATIVE_REVIEWS_NOT_ENABLED`. */
@Injectable()
export class AiNativeReviewsEnabledGuard implements CanActivate {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_READOUT" | "FEATURE_AI_NATIVE_REVIEWS">) {}

  canActivate(): boolean {
    if (this.config.FEATURE_AI_NATIVE_READOUT !== "true" || this.config.FEATURE_AI_NATIVE_REVIEWS !== "true") throw notEnabled("AI_NATIVE_REVIEWS_NOT_ENABLED");
    return true;
  }
}

export function sendTagged(reply: FastifyReply, request: FastifyRequest, etag: string, body: unknown) {
  reply.header("cache-control", "private, no-cache");
  reply.header("etag", etag);
  if (ifNoneMatchWeakly(request.headers["if-none-match"], etag)) return reply.code(304).send();
  return reply.send(body);
}

/** The same origin + double-submit CSRF proof as the session and profile controllers' writes. */
export function assertMemoryMutation(request: AiNativeMemoryHttpRequest, config: Pick<ControlApiConfig, "PORTAL_PUBLIC_ORIGIN">): void {
  const origin = request.headers.origin;
  if (typeof origin !== "string" || !originAllowed(request, config.PORTAL_PUBLIC_ORIGIN)) {
    throw new AiNativeError("AI_NATIVE_CSRF_REJECTED", "Request origin is not allowed.", 403);
  }
  const rawHeader = request.headers[CSRF_HEADER];
  const header = typeof rawHeader === "string" ? rawHeader : undefined;
  const cookie = csrfCookieFrom(request);
  if (!header || !cookie || !constantTimeEqual(header, cookie) || !constantTimeEqual(sha256(header), request.portalSession.csrfSecretHash)) {
    throw new AiNativeError("AI_NATIVE_CSRF_REJECTED", "CSRF token is invalid.", 403);
  }
}

export function invalidMemoryRequest(code: "REVIEW_SCOPE_INVALID" | "AI_NATIVE_PROFILE_INVALID" = "AI_NATIVE_PROFILE_INVALID"): never {
  throw new AiNativeError(code, "Invalid AI Native request.", code === "REVIEW_SCOPE_INVALID" ? 422 : 400);
}
