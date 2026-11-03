import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";

import { PrincipalService } from "../auth/principal";
import { ControlApiConfig } from "../config";
import type { PortalUser } from "../domain";
import { CONTROL_API_CONFIG } from "../tokens";
import { DATASET_BARS_SECTION_MAX, ResearchDatasetBarsSchema, type ResearchDatasetBars, type ResearchDatasetBarsQuery } from "./dataset-bars.contract";

/** A typed refusal of one bounded bar read; `status` 503 is retryable, the others are not. */
export class ResearchDatasetBarsError extends Error {
  constructor(readonly reasonCode: string, readonly status: 400 | 404 | 409 | 502 | 503, message: string) {
    super(message);
    this.name = "ResearchDatasetBarsError";
  }
}

const MAX_RESPONSE_BYTES = 1_048_576;
const PRODUCER_REASONS = new Set([
  "DATASET_BARS_RANGE_INVALID", "DATASET_BARS_REQUEST_TOO_LARGE", "DATASET_BARS_DATASET_NOT_FOUND", "DATASET_BARS_SOURCE_UNAVAILABLE",
  "DATASET_BARS_CLOCK_NOT_SUPPORTED", "DATASET_BARS_SOURCE_REVISION_UNPUBLISHED", "DATASET_BARS_SOURCE_REVISION_CHANGED",
  "DATASET_BARS_QUERY_REFUSED", "DATASET_BARS_BUSY",
]);

function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${sortedJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * A3 U-R5 · fixed-origin, signed read of `research.dataset-bars.v1` from the
 * private portal-api adapter, the same deployment-bound boundary as the
 * dataset index client: an HMAC internal principal of the person, a URL the
 * caller never chooses, a byte cap, a deadline and a strict schema. The read
 * is echoed back field by field and its content digest is recomputed, so a
 * drifted or mixed-up answer is refused (502) rather than shown.
 */
@Injectable()
export class ResearchDatasetBarsClient {
  constructor(@Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig) {}

  async read(user: PortalUser, query: ResearchDatasetBarsQuery, signal?: AbortSignal): Promise<ResearchDatasetBars> {
    if (!Number.isSafeInteger(query.max_bars) || query.max_bars < 1 || query.max_bars > DATASET_BARS_SECTION_MAX
      || !Number.isSafeInteger(query.warmup_bars) || query.warmup_bars < 0 || query.warmup_bars > DATASET_BARS_SECTION_MAX) {
      throw new ResearchDatasetBarsError("DATASET_BARS_REQUEST_TOO_LARGE", 400, `At most ${DATASET_BARS_SECTION_MAX} bars per section.`);
    }
    if (!this.config.INTERNAL_PRINCIPAL_SECRET) throw new ResearchDatasetBarsError("DATASET_BARS_SOURCE_UNAVAILABLE", 503, "The dataset bar read is not configured.");
    const principal = new PrincipalService(this.config.INTERNAL_PRINCIPAL_SECRET).sign({
      principalId: user.userId, username: user.username, accessSubject: null, accessEmail: null, role: user.role,
      authnMethods: ["portal_session", "research_preflight"], sessionId: "research-dataset-bars",
      mustChangePassword: user.mustChangePassword, issuedAt: new Date().toISOString(),
    });
    const url = new URL("/internal/research/dataset-bars", this.config.PORTAL_API_BASE_URL);
    for (const key of ["dataset_id", "symbol", "timeframe", "start_utc_ms", "end_exclusive_utc_ms", "warmup_bars", "max_bars"] as const) {
      url.searchParams.set(key, String(query[key]));
    }
    if (query.expected_source_digest !== null) url.searchParams.set("expected_source_digest", query.expected_source_digest);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.RESEARCH_PREFLIGHT_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await fetch(url, { method: "GET", headers: { accept: "application/json", "x-portal-principal": principal },
        redirect: "manual", signal: controller.signal });
      const body = await this.boundedBody(response);
      if (!response.ok) throw this.refusal(response.status, body);
      let decoded: unknown;
      try { decoded = JSON.parse(body.toString("utf8")); } catch { throw this.drift(); }
      const parsed = ResearchDatasetBarsSchema.safeParse(decoded);
      if (!parsed.success) throw this.drift();
      const read = parsed.data;
      if (read.dataset_id !== query.dataset_id || read.symbol !== query.symbol || read.timeframe !== query.timeframe
        || read.viewport.start_utc_ms !== query.start_utc_ms || read.viewport.end_exclusive_utc_ms > query.end_exclusive_utc_ms
        || read.viewport.bars.length > query.max_bars || read.warmup.requested_bars !== query.warmup_bars
        || query.expected_source_digest !== null && read.source.source_digest !== query.expected_source_digest
        || `sha256:${createHash("sha256").update(sortedJson([read.warmup.bars, read.viewport.bars])).digest("hex")}` !== read.content_digest) {
        throw this.drift();
      }
      return read;
    } catch (error) {
      if (error instanceof ResearchDatasetBarsError) throw error;
      throw new ResearchDatasetBarsError("DATASET_BARS_SOURCE_UNAVAILABLE", 503, "The dataset bar read did not answer in time.");
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  private async boundedBody(response: Response): Promise<Buffer> {
    const reader = response.body?.getReader();
    if (!reader) return Buffer.alloc(0);
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_RESPONSE_BYTES) {
          await reader.cancel();
          throw new ResearchDatasetBarsError("DATASET_BARS_RESPONSE_TOO_LARGE", 502, "The dataset bar read is oversized.");
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks);
  }

  private refusal(status: number, body: Buffer): ResearchDatasetBarsError {
    let reason: string | null = null;
    try {
      const detail = (JSON.parse(body.toString("utf8")) as { detail?: { reason_code?: unknown } }).detail;
      reason = typeof detail?.reason_code === "string" && PRODUCER_REASONS.has(detail.reason_code) ? detail.reason_code : null;
    } catch { /* an unreadable refusal body keeps the status class only */ }
    if (status === 401 || status === 403) return new ResearchDatasetBarsError("DATASET_BARS_SOURCE_UNAVAILABLE", 503, "Dataset bar service authentication is unavailable.");
    if (status === 503) return new ResearchDatasetBarsError(reason ?? "DATASET_BARS_SOURCE_UNAVAILABLE", 503, "The historical source cannot be read right now.");
    if ((status === 400 || status === 422) && reason !== "DATASET_BARS_SOURCE_REVISION_CHANGED") {
      return new ResearchDatasetBarsError(reason ?? "DATASET_BARS_RANGE_INVALID", 400, "The dataset bar request was refused.");
    }
    if (status === 404) {
      // A 404 without the adapter's reason is a portal-api that does not serve this read yet, not a missing dataset.
      return reason === "DATASET_BARS_DATASET_NOT_FOUND" ? new ResearchDatasetBarsError(reason, 404, "Dataset not found.")
        : new ResearchDatasetBarsError("DATASET_BARS_READ_NOT_DEPLOYED", 503, "The dataset bar read is not deployed with this portal-api.");
    }
    if (status === 409 && reason) return new ResearchDatasetBarsError(reason, 409, reason === "DATASET_BARS_SOURCE_REVISION_CHANGED"
      ? "The historical source changed since this context was bound." : "This dataset is not readable as UTC bars.");
    return this.drift();
  }

  private drift(): ResearchDatasetBarsError {
    return new ResearchDatasetBarsError("DATASET_BARS_REJECTED", 502, "The dataset bar read was rejected by its contract.");
  }
}
