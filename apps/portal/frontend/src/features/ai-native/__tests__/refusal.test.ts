/**
 * Refusal mapping: AI_NATIVE_* codes through the Research rules; 403 and 404
 * share one neutral sentence (F-04).
 */
import { describe, expect, it } from "vitest";

import { PortalApiError } from "../../../lib/api";
import { REFUSAL_COPY } from "../../../research/researchRefusal";
import { AI_NATIVE_CODES, AI_NATIVE_COPY, toAiNativeRefusal } from "../api/aiNativeRefusal";

describe("AI Native refusals", () => {
  it("classifies every contract code", () => {
    expect(AI_NATIVE_CODES).toHaveLength(23);
  });

  it("does not tell a 403 from a 404", () => {
    const forbidden = toAiNativeRefusal(new PortalApiError("x", 403, null, null));
    const missing = toAiNativeRefusal(new PortalApiError("y", 404, "AI_NATIVE_SESSION_NOT_FOUND", null));
    expect(forbidden.message).toBe(REFUSAL_COPY.denied);
    expect(missing.message).toBe(REFUSAL_COPY.denied);
    expect(forbidden.state).toBe("denied");
    expect(missing.state).toBe("denied");
    expect(missing.notFound && forbidden.notFound).toBe(true);
  });

  it("reads the flag-off 404 as unavailable, not as a denial, and does not retry it", () => {
    const off = toAiNativeRefusal(new PortalApiError("off", 404, "AI_NATIVE_NOT_ENABLED", null));
    expect(off).toMatchObject({ state: "unavailable", notEnabled: true, mayRetry: false, notFound: false });
  });

  it("marks the two CAS conflicts and keeps the server text as detail only", () => {
    const cas = toAiNativeRefusal(new PortalApiError("revision 3 != 2", 409, "AI_NATIVE_REVISION_CONFLICT", "req-9"));
    expect(cas.conflict).toBe("REVISION");
    expect(cas.detail).toBe("revision 3 != 2");
    expect(cas.message).not.toContain("revision 3");
    expect(toAiNativeRefusal(new PortalApiError("s", 409, "AI_NATIVE_INTERACTION_SUPERSEDED", null)).conflict).toBe("SUPERSEDED");
  });

  it("reads a busy task and a turn that cannot be retried in their own words (DX-37, DX-30)", () => {
    const busy = toAiNativeRefusal(new PortalApiError("task running", 409, "AI_NATIVE_TASK_BUSY", "req-4"));
    expect(busy).toMatchObject({ state: "failed-retryable", mayRetry: true, conflict: null, message: AI_NATIVE_COPY.taskBusy, detail: "task running" });
    const gone = toAiNativeRefusal(new PortalApiError("not failed", 409, "AI_NATIVE_TURN_NOT_RETRYABLE", null));
    expect(gone).toMatchObject({ state: "stale", conflict: null, message: AI_NATIVE_COPY.notRetryable });
    expect(toAiNativeRefusal(new PortalApiError("x", 404, "AI_NATIVE_TURN_NOT_FOUND", null)).message).toBe(REFUSAL_COPY.denied);
  });

  it("treats a capacity 503 as retryable and an expired session as the session's problem", () => {
    expect(toAiNativeRefusal(new PortalApiError("full", 503, "AI_NATIVE_EVENTS_CAPACITY", null)).state).toBe("failed-retryable");
    const expired = toAiNativeRefusal(new PortalApiError("expired", 401, "SESSION_REQUIRED", null));
    expect(expired.sessionExpired).toBe(true);
    expect(expired.message).toBe(REFUSAL_COPY.session);
  });
});
