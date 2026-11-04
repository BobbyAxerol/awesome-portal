/**
 * Refusal mapping: AI_NATIVE_* codes through the Research rules; 403 and 404
 * share one neutral sentence (F-04).
 */
import { describe, expect, it } from "vitest";

import { PortalApiError } from "../../../lib/api";
import { REFUSAL_COPY } from "../../../research/researchRefusal";
import { AI_NATIVE_CODES, AI_NATIVE_COPY, EXPERIMENT_COPY, toAiNativeRefusal } from "../api/aiNativeRefusal";

describe("AI Native refusals", () => {
  it("a preview refused for its binding speaks of the preview, not of a receipt (QF-02-01)", () => {
    const refusal = toAiNativeRefusal(new PortalApiError("server text", 422, "PREVIEW_BINDING_REQUIRED", null));
    expect(refusal.message).toBe("a preview needs readable bars · pin a VENUE or FIXTURE context · nothing was queued");
    expect(refusal.message).not.toContain("receipt");
  });

  it("classifies every contract code", () => {
    /* 23 ANX-01 codes + 7 of S2 wave 2 (profile records, exposure ledger) + 14 of S3-B1 (market context, analysis jobs) + 36 of S4 (DX-127 drafts, proposals, preview, validation, registration) + 21 of S5-B1 (experiments, plans, approvals, commands) + 18 of S6-B1 (batch, pacing, controls, revoke, cancel) + 20 of S7-B1 (readout, reviews, memory checks, retraction, capsules) + 7 of S8-B1 (provider, consent, actor usage) + 9 of S10 wave 1 (C1 send action, read gate; B1 cancel, selection; B2 acceptance, core) + 2 of S11-B1 (analysis origin not citable, preview pins required). */
    expect(AI_NATIVE_CODES).toHaveLength(157 + 10 + 2 + 2 + 3 + 5); // A3 W2D: + five full verification refusals; S12-P2B: + preferences invalid, revision conflict, out of limit; S11-B1 (was 155, S10-A1); S11-B4: + cutoff, scope (2), branches (3), capsule import (3), egress; S11-F1: + brief conflict, brief not writable; S11-K2: + interaction expired; S11-F2: + counterexample not offered
  });

  it("reads the wave-2 refusals in their own words, 403/404 still one neutral sentence", () => {
    const unsourced = toAiNativeRefusal(new PortalApiError("value cites no receipt", 422, "OBSERVATION_VALUE_UNSOURCED", null));
    expect(unsourced).toMatchObject({ state: "terminal", message: AI_NATIVE_COPY.valueUnsourced, conflict: null });
    const hidden = toAiNativeRefusal(new PortalApiError("x", 404, "AI_NATIVE_NOT_READABLE", null));
    expect(hidden).toMatchObject({ state: "denied", notFound: true, message: REFUSAL_COPY.denied });
    const moved = toAiNativeRefusal(new PortalApiError("rev", 409, "PROFILE_REVISION_CONFLICT", null));
    expect(moved).toMatchObject({ state: "stale", conflict: null, message: AI_NATIVE_COPY.profileConflict });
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

  // S5-A1
  it("reads the experiment codes in their own words: 403/404 neutral, expiry and dependency not retryable, quota retryable", () => {
    const hidden = toAiNativeRefusal(new PortalApiError("x", 404, "COMMAND_NOT_READABLE", null));
    expect(hidden).toMatchObject({ state: "denied", notFound: true });
    expect(toAiNativeRefusal(new PortalApiError("x", 403, "EXPERIMENT_NOT_READABLE", null)).message).toBe(hidden.message);
    const expired = toAiNativeRefusal(new PortalApiError("expired", 409, "APPROVAL_EXPIRED", null));
    expect(expired).toMatchObject({ state: "stale", message: EXPERIMENT_COPY.approvalExpired });
    expect(expired.message).toContain("APPROVAL_EXPIRED");
    const dependency = toAiNativeRefusal(new PortalApiError("flags", 409, "DISPATCH_DEPENDENCY_REQUIRED", null));
    expect(dependency).toMatchObject({ state: "unavailable", mayRetry: false, message: EXPERIMENT_COPY.dependencyRequired });
    expect(toAiNativeRefusal(new PortalApiError("off", 404, "AI_NATIVE_DISPATCH_NOT_ENABLED", null))).toMatchObject({ notEnabled: true, mayRetry: false, notFound: false });
    expect(toAiNativeRefusal(new PortalApiError("soon", 409, "RETRY_NOT_YET", null))).toMatchObject({ state: "failed-retryable", message: EXPERIMENT_COPY.retryNotYet });
    expect(toAiNativeRefusal(new PortalApiError("head", 409, "PLAN_HEAD_CONFLICT", null))).toMatchObject({ state: "stale", conflict: "REVISION" });
    expect(toAiNativeRefusal(new PortalApiError("seq", 409, "COMMAND_SEQ_CONFLICT", null)).conflict).toBe("REVISION");
    expect(toAiNativeRefusal(new PortalApiError("pins", 422, "PROBE_PINS_INVALID", null)).state).toBe("terminal");
    expect(toAiNativeRefusal(new PortalApiError("setup", 503, "PLAN_SETUP_UNAVAILABLE", null))).toMatchObject({ state: "unavailable", mayRetry: true });
    for (const code of AI_NATIVE_CODES) {
      expect(toAiNativeRefusal(new PortalApiError("server words", 409, code, null)).message).not.toContain("server words");
    }
  });
  // end S5-A1
});
