/**
 * Module-local filter for `AiNativeError` (DX-26): the same
 * `{ error: { code, message }, request_id }` envelope as the global
 * `HttpErrorFilter`, with `request_id` read from the same `x-request-id`
 * header. It never adds details, causes or database text, and it leaves
 * every other exception (401 session, 500) to the global filter.
 */

import { type ArgumentsHost, Catch, type ExceptionFilter } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { AiNativeError } from "./ai-native.error";

export function aiNativeRequestId(request: FastifyRequest): string {
  return (request.headers["x-request-id"] as string | undefined) ?? "unknown";
}

export function aiNativeErrorBody(error: AiNativeError, request: FastifyRequest) {
  return { error: { code: error.code, message: error.message }, request_id: aiNativeRequestId(request) };
}

@Catch(AiNativeError)
export class AiNativeErrorFilter implements ExceptionFilter {
  catch(exception: AiNativeError, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const reply = context.getResponse<FastifyReply>();
    const request = context.getRequest<FastifyRequest>();
    void reply.status(exception.status).send(aiNativeErrorBody(exception, request));
  }
}
