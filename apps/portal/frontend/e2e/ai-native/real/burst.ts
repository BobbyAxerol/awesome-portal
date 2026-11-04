/**
 * S12-A3 W3E (F69, F70, F75, F76; A3 §9.1, §9.2, §9.4) · what a burst spec records and how it classifies it.
 *
 * Observation only: nothing here routes, fulfils or alters a request. Two recorders:
 *
 * - `recordReads(page, kinds)`: the lifecycle of every request of the named kinds (request, response, finish or failure),
 *   kept raw, and a class for each one. Chromium reports a fetch answered 304 as failed `net::ERR_ABORTED` with no abort
 *   (F75), so a request is classified by what it got first (a status) and only then by how it ended:
 *     OK_200 · CACHE_304_VALID (If-None-Match equals the ETag a 200 of the same URL gave this page, same signed-in context) ·
 *     CACHE_304_INVALID · HTTP_4XX · HTTP_503 · HTTP_5XX · NETWORK_CHANGED (F70) · TIMEOUT (`ERR_TIMED_OUT`, or no end by the
 *     close of the run) · NAVIGATION_ABORT (the page navigated while it was open: a user abort) · SCOPE_SWITCH (the page shows
 *     another session than the request's) · APP_CANCELLED (`ERR_ABORTED`, no status, same page, same session: the app cancelled
 *     a read it had started, the case the word "never" is about) · OTHER_FAILURE.
 * - `recordStream(context, actor, sessionId, afterSeq)`: the session's own event stream read beside the page (a second
 *   subscriber from Node, so it takes no browser connection): sequence, type, reason, announced snapshot revision and the
 *   local receive time of every frame.
 *
 * Both are kept in the receipt as recorded (`burst.request_lifecycle`, `burst.stream_events`), so a failure can be re-read.
 */
import type { BrowserContext, Page, Request, Response } from "@playwright/test";

import { ORIGIN, devEmail, type Actor } from "./cell";

export type ReadClass =
  | "OK_200"
  | "CACHE_304_VALID"
  | "CACHE_304_INVALID"
  | "HTTP_4XX"
  | "HTTP_503"
  | "HTTP_5XX"
  | "NETWORK_CHANGED"
  | "TIMEOUT"
  | "NAVIGATION_ABORT"
  | "SCOPE_SWITCH"
  | "APP_CANCELLED"
  | "OTHER_FAILURE"
  | "OPEN";

export interface ReadRecord {
  n: number;
  kind: string;
  method: string;
  /** Path and query, as the page sent it. */
  url: string;
  /** The session the request names (`ses_…` in its path or `session_id`), or null. */
  session: string | null;
  started_ms: number;
  if_none_match: string | null;
  status: number | null;
  etag: string | null;
  answered_ms: number | null;
  ended_ms: number | null;
  failure: string | null;
  /** The session the page showed when the request failed (null while it did not fail). */
  page_session_at_failure: string | null;
  /** The page's main frame navigated between this request and its failure (null while it did not fail). */
  navigated_while_open: boolean | null;
  class: ReadClass;
}

export interface StreamEventRecord {
  sequence: number;
  type: string;
  reason_code: string | null;
  snapshot_revision: number | null;
  received_ms: number;
}

/** What a burst receipt keeps beside its assertions (typed: `cell.ts` `Receipt.burst`). */
export interface BurstEvidence {
  workload: number;
  workload_source: string;
  parallel: number;
  started_ms: number;
  ended_ms: number;
  quiet_reached: boolean;
  acknowledged: { n: number; ack_ms: number }[];
  class_counts: Record<string, Partial<Record<ReadClass, number>>>;
  request_lifecycle: ReadRecord[];
  stream_events: StreamEventRecord[];
  stream_terminal: string | null;
}

const SESSION = /\bses_[a-z2-7]{20}\b/;
const sessionOfUrl = (url: string): string | null => SESSION.exec(decodeURIComponent(url))?.[0] ?? null;
const local = (url: string) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

export interface ReadLog {
  records: ReadRecord[];
  /** Records of one kind. */
  of: (kind: string) => ReadRecord[];
  /** Requests of these kinds with no status and no end yet. */
  inFlight: (kinds: readonly string[]) => ReadRecord[];
  /** The 200 body this page holds for a URL under an ETag (the representation a valid 304 keeps). */
  bodyFor: (url: string, etag: string | null) => unknown;
  /** Classifies every record (open ones as OPEN, or TIMEOUT when `closing`) and returns the counts by kind. */
  classify: (closing: boolean) => Record<string, Partial<Record<ReadClass, number>>>;
  stop: () => void;
}

/**
 * Records the lifecycle of every request whose kind `kindOf` names. A 200 of a `withBody` kind keeps its JSON body by URL and
 * ETag, so the final check can compare the payload the page holds, not a header.
 */
/** Entity tags compared weakly: `W/"x"` and `"x"` name the same representation (RFC 9110 §8.8.3.2). */
const sameEntity = (a: string | null, b: string | null): boolean => a !== null && b !== null && a.replace(/^W\//, "") === b.replace(/^W\//, "");

export function recordReads(page: Page, kindOf: (method: string, path: string) => string | null, withBody: readonly string[] = []): ReadLog {
  const records: ReadRecord[] = [];
  const byRequest = new Map<Request, ReadRecord>();
  const bodies = new Map<string, unknown>();
  let navigations = 0;
  const navigationsAtStart = new Map<ReadRecord, number>();
  const pageSession = () => sessionOfUrl(page.url());

  const onRequest = (request: Request) => {
    const kind = kindOf(request.method(), new URL(request.url()).pathname);
    if (kind === null) return;
    const record: ReadRecord = {
      n: records.length + 1, kind, method: request.method(), url: local(request.url()), session: sessionOfUrl(request.url()), started_ms: Date.now(),
      if_none_match: request.headers()["if-none-match"] ?? null, status: null, etag: null, answered_ms: null, ended_ms: null, failure: null, page_session_at_failure: null,
      navigated_while_open: null, class: "OPEN",
    };
    records.push(record);
    navigationsAtStart.set(record, navigations);
    byRequest.set(request, record);
  };
  const onResponse = (response: Response) => {
    const record = byRequest.get(response.request());
    if (!record) return;
    record.status = response.status();
    record.etag = response.headers().etag ?? null;
    record.answered_ms = Date.now();
    if (record.status === 200 && withBody.includes(record.kind)) {
      void response.json().then((body: unknown) => bodies.set(`${record.url}\n${record.etag ?? ""}`, body), () => undefined);
    }
  };
  const onFinished = (request: Request) => {
    const record = byRequest.get(request);
    if (record) record.ended_ms = Date.now();
  };
  const onFailed = (request: Request) => {
    const record = byRequest.get(request);
    if (!record) return;
    record.ended_ms = Date.now();
    record.failure = request.failure()?.errorText ?? "failed";
    record.page_session_at_failure = pageSession();
    record.navigated_while_open = navigations !== navigationsAtStart.get(record);
  };
  const onNavigated = (frame: { parentFrame: () => unknown }) => {
    if (frame.parentFrame() === null) navigations += 1;
  };
  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("requestfinished", onFinished);
  page.on("requestfailed", onFailed);
  page.on("framenavigated", onNavigated);

  const classOf = (record: ReadRecord, closing: boolean): ReadClass => {
    if (record.status !== null) {
      if (record.status === 200) return "OK_200";
      if (record.status === 304) {
        /* Weak comparison (RFC 9110 §8.8.3.2): the cell's 304 answers a weak `W/"an-snap-…"` with the same tag without `W/` (closing 3, stability run 3). */
        const held = records.some((other) => other.n < record.n && other.url === record.url && other.status === 200 && other.etag !== null && sameEntity(other.etag, record.if_none_match));
        return held && (record.etag === null || sameEntity(record.etag, record.if_none_match)) ? "CACHE_304_VALID" : "CACHE_304_INVALID";
      }
      if (record.status === 503) return "HTTP_503";
      return record.status >= 500 ? "HTTP_5XX" : "HTTP_4XX";
    }
    if (record.failure === null) return closing && record.kind !== "events" ? "TIMEOUT" : "OPEN";
    if (record.failure.includes("ERR_NETWORK_CHANGED")) return "NETWORK_CHANGED";
    if (record.failure.includes("ERR_TIMED_OUT")) return "TIMEOUT";
    if (record.failure.includes("ERR_ABORTED")) {
      if (record.navigated_while_open) return "NAVIGATION_ABORT";
      if (record.session !== null && record.page_session_at_failure !== record.session) return "SCOPE_SWITCH";
      return "APP_CANCELLED";
    }
    return "OTHER_FAILURE";
  };

  return {
    records,
    of: (kind) => records.filter((record) => record.kind === kind),
    inFlight: (kinds) => records.filter((record) => kinds.includes(record.kind) && record.status === null && record.failure === null),
    bodyFor: (url, etag) => bodies.get(`${url}\n${etag ?? ""}`) ?? null,
    classify: (closing) => {
      const counts: Record<string, Partial<Record<ReadClass, number>>> = {};
      for (const record of records) {
        record.class = classOf(record, closing);
        const kind = (counts[record.kind] ??= {});
        kind[record.class] = (kind[record.class] ?? 0) + 1;
      }
      return counts;
    },
    stop: () => {
      page.off("request", onRequest);
      page.off("response", onResponse);
      page.off("requestfinished", onFinished);
      page.off("requestfailed", onFailed);
      page.off("framenavigated", onNavigated);
    },
  };
}

export interface StreamLog {
  events: StreamEventRecord[];
  /** The terminal frame's reason when the server ended the stream (`ai_native.gap`, `auth.expired`), else null. */
  terminal: () => string | null;
  /** Local time of the last frame of any event, or of the open when none came. */
  lastAt: () => number;
  stop: () => void;
}

/**
 * Reads the session's event stream from `afterSeq`, beside the page, with the context's own cookies and dev identity (the
 * same signed-in user, so the same ACL). Never writes. Resolves once the stream answered 200.
 */
export async function recordStream(context: BrowserContext, actor: Actor, sessionId: string, afterSeq: number): Promise<StreamLog> {
  /* Unfiltered, then by host: a URL filter can leave out the `__Host-` Secure cookies on http://localhost. */
  const host = new URL(ORIGIN).hostname;
  const cookie = (await context.cookies())
    .filter((entry) => entry.domain.replace(/^\./, "") === host)
    .map((entry) => `${entry.name}=${entry.value}`)
    .join("; ");
  const controller = new AbortController();
  const events: StreamEventRecord[] = [];
  let terminal: string | null = null;
  let lastAt = Date.now();
  const response = await fetch(`${ORIGIN}/api/v1/quantbt/ai-native/sessions/${sessionId}/events?after_seq=${afterSeq}`, {
    headers: { cookie, accept: "text/event-stream", "x-dev-access-email": devEmail(actor) },
    signal: controller.signal,
  });
  if (response.status !== 200 || !response.body) throw new Error(`the session's stream answered ${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  void (async () => {
    let buffer = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const name = /^event: (.+)$/m.exec(frame)?.[1] ?? "message";
          const data = /^data: (.+)$/m.exec(frame)?.[1];
          if (!data || name === "ai_native.heartbeat") continue;
          const body = JSON.parse(data) as { sequence?: number; type?: string; reason_code?: string; payload?: { reason_code?: unknown; snapshot_revision?: unknown } };
          if (name !== "ai_native.event") {
            terminal = `${name} · ${body.reason_code ?? "no reason"}`;
            continue;
          }
          lastAt = Date.now();
          events.push({
            sequence: body.sequence ?? -1,
            type: body.type ?? "unknown",
            reason_code: typeof body.payload?.reason_code === "string" ? body.payload.reason_code : null,
            snapshot_revision: typeof body.payload?.snapshot_revision === "number" ? body.payload.snapshot_revision : null,
            received_ms: lastAt,
          });
        }
      }
    } catch {
      /* stopped by the spec, or the stream ended: what was read is kept */
    }
  })();
  return { events, terminal: () => terminal, lastAt: () => lastAt, stop: () => controller.abort() };
}

/** Largest gap between consecutive times, and the times themselves bounded by [from, to]. */
export function largestGap(times: number[], from: number, to: number): number {
  const points = [from, ...times.filter((at) => at > from && at < to).sort((a, b) => a - b), to];
  let gap = 0;
  for (let index = 1; index < points.length; index += 1) gap = Math.max(gap, points[index]! - points[index - 1]!);
  return gap;
}
