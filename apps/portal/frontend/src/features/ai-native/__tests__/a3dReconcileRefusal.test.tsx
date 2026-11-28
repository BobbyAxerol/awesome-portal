/**
 * A3-D (U-R1, F41) · 04 reads the reconcile answer and the preflight refusal
 * receipts as the server stored them: a proven non-admission says so (no
 * run, slot released), an open lookup names its deadline, a non-answer is
 * never "not created", and a refused preflight shows its native status,
 * code, gate and retry-after from the receipt (absent values named, never
 * invented), with every earlier receipt kept.
 */

import { describe, expect, it } from "vitest";

import type { AiNativeCommandRead, AiNativePreflightRefusal, AiNativeReconcileReceipt } from "../api/types";
import { LOOKUP_UNAVAILABLE, NOT_ADMITTED_LINE, PREFLIGHT_REFUSED_LINE, latestRefusal, preflightRefusalLine, quotaFacts, reconcileNote, resultRows, utcTime } from "../state/verify";
import { s5Command } from "./fixtures";

const AT = Date.UTC(2026, 10, 3, 9, 30, 0);
const receipt = (over: Partial<AiNativeReconcileReceipt>): AiNativeReconcileReceipt => ({
  reconcile_id: "rcl_aaaaaaaaaaaaaaaaaaaa", command_id: "cmd_aaaaaaaaaaaaaaaaaaaa", method: "COMMAND_LOOKUP", answer: "UNKNOWN", created_on_reconcile: false,
  attempt_id: null, run_id: null, reason_code: null, at_utc_ms: AT, ...over,
});
const refusal = (over: Partial<AiNativePreflightRefusal>): AiNativePreflightRefusal => ({
  refusal_id: "pfr_aaaaaaaaaaaaaaaaaaaa", at_utc_ms: AT, plan_revision_id: "pl_aaaaaaaaaaaaaaaaaaaa", http_status: 503, native_code: "RESEARCH_PREFLIGHT_UNAVAILABLE",
  native_message: "Research preflight is temporarily unavailable.", gate: "preflight_manifest_quota", retry_after_seconds: 30, settled_state: "WAITING_RESOURCE",
  reason_code: "RESEARCH_PREFLIGHT_UNAVAILABLE", correlation_id: "req-a3d", ...over,
});

describe("A3-D U-R1 · reconcile notes", () => {
  it("names the proof, the open deadline and the unreadable reason; BR-14 only when no lookup is bound", () => {
    expect(reconcileNote(receipt({ answer: "CONFIRMED_NOT_ACCEPTED", reason_code: "NOT_ADMITTED_INTENT_CLOSED" }))).toBe(`${NOT_ADMITTED_LINE} · NOT_ADMITTED_INTENT_CLOSED`);
    expect(reconcileNote(receipt({ reason_code: "INTENT_OPEN_UNTIL_PREFLIGHT_EXPIRY", next_check_not_before_utc_ms: AT + 600_000 })))
      .toBe(`lookup open · a sent request may still be admitted until ${utcTime(AT + 600_000)} · reconcile again after it`);
    expect(reconcileNote(receipt({ reason_code: "LOOKUP_NOT_AUTHORIZED" }))).toBe("lookup not authorized · not readable is not \"not created\" · the slot stays held");
    expect(reconcileNote(receipt({ reason_code: "LOOKUP_RETRY" }))).toBe("lookup not readable · LOOKUP_RETRY · the slot stays held");
    expect(reconcileNote(receipt({ reason_code: "LOOKUP_UNAVAILABLE_BR14", method: "NONE" }))).toBe(LOOKUP_UNAVAILABLE);
    expect(reconcileNote(receipt({ answer: "FOUND", run_id: "rrun_x", reason_code: null }))).toBe("");
  });

  it("a command settled not-admitted by a reconcile reads the reconcile row on Results, never a run refusal it did not get", () => {
    const read = { ...s5Command("failed"), state: "FAILED_BEFORE_ADMISSION", reason_code: "NOT_ADMITTED_INTENT_CLOSED" } as AiNativeCommandRead;
    read.attempts = read.attempts.map((attempt) => ({ ...attempt, outcome: attempt.outcome ? { ...attempt.outcome, outcome: "OUTCOME_UNKNOWN", native_status: null, native_code: null } : null }));
    const rows = resultRows({ view: "rejected", command: read, lastReconcile: receipt({ answer: "CONFIRMED_NOT_ACCEPTED", reason_code: "NOT_ADMITTED_INTENT_CLOSED" }) });
    expect(rows[0]).toMatchObject({ k: "reconcile", v: "CONFIRMED_NOT_ACCEPTED · COMMAND_LOOKUP", tone: "red" });
    expect(rows.find((row) => row.k === "run_id")).toMatchObject({ v: "UNBOUND", note: "no run created" });
  });
});

describe("A3-D F41 · preflight refusal receipts on 04", () => {
  it("the receipt line carries status, code, gate, retry-after, time and correlation; an untyped failure names what is absent", () => {
    expect(preflightRefusalLine(refusal({}))).toBe(`${PREFLIGHT_REFUSED_LINE} · 503 RESEARCH_PREFLIGHT_UNAVAILABLE · gate preflight_manifest_quota · retry after 30 s · ${utcTime(AT)} · req-a3d`);
    expect(preflightRefusalLine(refusal({ http_status: null, native_code: null, native_message: null, gate: null, retry_after_seconds: null, settled_state: "READY",
      reason_code: "PREFLIGHT_FAILED_UNTYPED" }))).toBe(`${PREFLIGHT_REFUSED_LINE} · untyped failure · PREFLIGHT_FAILED_UNTYPED · gate not published · retry-after not published · ${utcTime(AT)} · req-a3d`);
  });

  it("quota facts come from the newest receipt when no attempt carries them (the gate now has a carrier)", () => {
    const read = { ...s5Command("waiting"), attempts: [], preflight_refusals: [refusal({ at_utc_ms: AT + 1 }), refusal({ gate: "older_gate", at_utc_ms: AT })] } as AiNativeCommandRead;
    expect(latestRefusal(read)?.at_utc_ms).toBe(AT + 1);
    expect(quotaFacts(read)).toEqual({ hasOutcome: true, status: "503", code: "RESEARCH_PREFLIGHT_UNAVAILABLE", gate: "preflight_manifest_quota", retryAfter: 30, at: AT + 1 });
    const rows = resultRows({ view: "quota", command: read, lastReconcile: null });
    expect(rows.find((row) => row.k === "details.gate")).toMatchObject({ v: "preflight_manifest_quota", absent: false });
    expect(rows.find((row) => row.k === "retry_after_seconds")).toMatchObject({ v: "30" });
  });

  it("refused at the preflight with a 4xx: Results reads the receipt (preflight refused · no run created), not an outcome that never existed", () => {
    const read = { ...s5Command("failed"), attempts: [], preflight_refusals: [refusal({ http_status: 403, native_code: "RESEARCH_PREFLIGHT_FORBIDDEN", gate: null, retry_after_seconds: null,
      settled_state: "FAILED_BEFORE_ADMISSION", reason_code: "RESEARCH_PREFLIGHT_FORBIDDEN" })] } as AiNativeCommandRead;
    const rows = resultRows({ view: "rejected", command: read, lastReconcile: null });
    expect(rows[0]).toMatchObject({ k: "preflight", v: "403 RESEARCH_PREFLIGHT_FORBIDDEN", note: PREFLIGHT_REFUSED_LINE });
    expect(rows.find((row) => row.k === "details.gate")).toMatchObject({ v: "not published", absent: true });
    expect(rows.find((row) => row.k === "run_id")).toMatchObject({ v: "UNBOUND", note: "no run created" });
  });

  it("a read without receipts (older server) keeps the S12 reading: no invented gate", () => {
    const read = { ...s5Command("waiting"), attempts: [] } as AiNativeCommandRead;
    delete (read as { preflight_refusals?: unknown }).preflight_refusals;
    expect(latestRefusal(read)).toBeNull();
    expect(quotaFacts(read).hasOutcome).toBe(false);
  });
});
