/**
 * S10-C1 (BR-27, F5-01) · scope-only reads of BR-27 operations whose
 * upstream is an in-process research service, no database.
 *
 * Proves: `research.read_replay` gains WINDOW_ANALYTICS
 * (`researchWindowAnalyticsGetV1`, F5-01), WINDOW_COMPARE
 * (`researchWindowCompareGetV1`, both runs pinned), CHILD_AUDIT_COMPANION
 * (`researchChildAuditCompanionGetV1`) and FIXED_OBSERVATIONS
 * (`researchFixedReplayObservationsGetV1`); the new
 * `research.read_run_progress` reads CONSOLE (`researchProgressConsoleGetV1`)
 * and SPARKLINE (`researchRunLibrarySparklineV1`). Every one calls its service
 * with the scope only (workspace + actor, never a PortalUser), keeps the
 * upstream cursor opaque, writes its own receipt (operation id, group, typed
 * absence, honest `complete`), and answers the typed absence
 * `AI_NATIVE_CONTEXT_V1_NOT_ENABLED` without a call while
 * `FEATURE_AI_NATIVE_CONTEXT_V1` is off. The new tool is never offered to an
 * ANX-01 compile (flag-off plans unchanged), is offered to the v1 CHAT /
 * ANALYSIS / AUTHORING / EXPERIMENT subsets with the flag on and never to
 * REVIEW; argument rules agree with the upstream queries.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";
import { WindowExecutionPageSchema } from "../src/research/window-execution.contract";

import { buildManifest } from "../src/ai-native/context/manifest";
import { AI_NATIVE_REPLAY_READER, FixtureReplayReader, REPLAY_OPERATIONS, ResearchReplayReader } from "../src/ai-native/context/readers/replay";
import { AI_NATIVE_RUN_PROGRESS_READER, FixtureRunProgressReader, ResearchRunProgressReader } from "../src/ai-native/context/readers/run-progress";
import { AI_NATIVE_TOOL_CATALOG, checkToolCall, toolsForMode, toolsForTask } from "../src/ai-native/gateway/policy";
import { AI_NATIVE_READ_VIEWS_GATE } from "../src/ai-native/gateway/read-tools-3";
import type { ToolReaderResolver } from "../src/ai-native/gateway/tool-registry";
import { AiNativeToolExecutor, MAXIMUM_INLINE_TOOL_OUTPUT_CHARS, type ToolExecutionContext, type ToolExecutionOutput } from "../src/ai-native/gateway/tools";
import { TOOL_EGRESS_CLASSES } from "../src/ai-native/provider/egress-classes";
import { AiNativeReadReceiptSchema, type AiNativeContextRef, type AiNativeReadReceipt } from "../src/ai-native/session.contract";

const MEMBER = { isMember: vi.fn(async () => true) };
const RUN = "rrun_0c10000000000000000000000000cafe";
const OTHER_RUN = "rrun_0c10000000000000000000000000dead";
const NOW = 1_790_700_000_000;
const SCOPE = { workspaceId: "ws_a", actorUserId: "usr_a" };
const ON = { enabled: true };
const fixture = (name: string) => JSON.parse(readFileSync(resolve(__dirname, "../../../packages/contracts/fixtures", name), "utf8")) as Record<string, unknown>;
const CURSOR = "kc1.k1.cGFnZTI.c2ln";

function context(pins: AiNativeContextRef[] = [{ ref_kind: "RUN", ref: RUN }]): ToolExecutionContext {
  return { contextRevision: 2, manifest: buildManifest({ actorUserId: "usr_a", workspaceId: "ws_a", mode: "ASK", pinnedRefs: pins }), pinnedRefs: pins,
    actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: NOW };
}
function executor(map: Record<symbol, unknown>) {
  const readers: ToolReaderResolver = { get: <T>(token: symbol) => (map[token] as T | undefined) ?? null };
  return new AiNativeToolExecutor(null, readers);
}
function receiptOf(output: ToolExecutionOutput): AiNativeReadReceipt {
  expect(output.content.length).toBeLessThanOrEqual(MAXIMUM_INLINE_TOOL_OUTPUT_CHARS);
  return AiNativeReadReceiptSchema.parse(output.card);
}
const contentOf = (output: ToolExecutionOutput) => JSON.parse(output.content) as Record<string, unknown>;

/** A retained window page as the window-execution service returns it (the holdout fixture bound to the run). */
function windowPage(runId: string) {
  return { ...fixture("research-window-execution.holdout.synthetic.valid.json"), run_id: runId };
}

describe("S10-C1 · read_replay new views (BR-27, F5-01)", () => {
  it("WINDOW_ANALYTICS reads ResearchWindowExecutionService.read(…, ANALYTICS) with the scope only", async () => {
    const read = vi.fn(async () => windowPage(RUN));
    const reader = new ResearchReplayReader({} as never, {} as never, { read } as never, MEMBER);
    const output = await executor({ [AI_NATIVE_REPLAY_READER]: reader, [AI_NATIVE_READ_VIEWS_GATE]: ON })
      .execute("research.read_replay", { run_id: RUN, view: "WINDOW_ANALYTICS", window: "HOLDOUT", fold: "fold_1" }, context());
    expect(read).toHaveBeenCalledWith(SCOPE, RUN, expect.objectContaining({ window: "HOLDOUT", fold_id: "fold_1", limit: 200 }), "ANALYTICS", undefined);
    const receipt = receiptOf(output);
    expect(receipt).toMatchObject({ source_kind: "REAL", operation_id: "researchWindowAnalyticsGetV1", group: "evidence_claims", ref: { run_id: RUN } });
    const page = WindowExecutionPageSchema.parse(windowPage(RUN));
    expect(receipt.complete).toBe(page.next_cursor === null && page.rows.length <= 25 && !receipt.truncated);
    expect(REPLAY_OPERATIONS.WINDOW_ANALYTICS).toBe("researchWindowAnalyticsGetV1");
  });

  it("WINDOW_COMPARE needs the other run pinned and reads ResearchWindowExecutionService.compare with both", async () => {
    const compare = vi.fn(async () => ({ schema_version: "research.window-compare.v1", window: "OOS", fold_id: null, basis: "ALL_TIME_FULL_RETAINED_WINDOW",
      // S11-C4 (BR-113): the public WindowCompare revision is bare 64-hex (the reader now checks the contract); was `sha256:` prefixed.
      alignment: "INDEPENDENT_ACCOUNT_WINDOWS_NOT_FORWARD_FILLED", revision: "a".repeat(64),
      runs: [{ run_id: RUN, availability: { state: "AVAILABLE", reason_code: null }, revision: null, descriptor: null, analysis: null },
        { run_id: OTHER_RUN, availability: { state: "AVAILABLE", reason_code: null }, revision: null, descriptor: null, analysis: null }],
      correlation: { state: "NOT_PUBLISHED", reason_code: "WINDOW_COMPARE_SOURCE_NOT_RETAINED", value: null, matched_observation_count: null, basis: "EXACT_SHARED_UTC_MS_RETURN_FRACTIONS_NO_FORWARD_FILL" } }));
    const reader = new ResearchReplayReader({} as never, {} as never, { read: vi.fn(), compare } as never, MEMBER);
    const tools = executor({ [AI_NATIVE_REPLAY_READER]: reader, [AI_NATIVE_READ_VIEWS_GATE]: ON });
    const refused = await tools.execute("research.read_replay", { run_id: RUN, view: "WINDOW_COMPARE", other_run_id: OTHER_RUN }, context()).catch((error: unknown) => error);
    expect(refused).toMatchObject({ failureCode: "TOOL_REF_NOT_PINNED" });
    expect(compare).not.toHaveBeenCalled();
    const output = await tools.execute("research.read_replay", { run_id: RUN, view: "WINDOW_COMPARE", other_run_id: OTHER_RUN, window: "OOS" },
      context([{ ref_kind: "RUN", ref: RUN }, { ref_kind: "RUN", ref: OTHER_RUN }]));
    expect(compare).toHaveBeenCalledWith(SCOPE, [RUN, OTHER_RUN], expect.objectContaining({ window: "OOS" }), undefined);
    expect(receiptOf(output)).toMatchObject({ operation_id: "researchWindowCompareGetV1", group: "compare_lineage" });
    expect(contentOf(output).correlation).toMatchObject({ state: "NOT_PUBLISHED", value: null });
  });

  it("CHILD_AUDIT_COMPANION and FIXED_OBSERVATIONS read their companion services; the upstream cursor is carried verbatim", async () => {
    // The AVAILABLE audit page seals its run id into the manifest digest, so it is read under its own run id.
    const audited = fixture("research-child-audit-companion.full-source.valid.json");
    const auditRun = audited.run_id as string;
    const page = vi.fn(async () => ({ ...audited, next_cursor: CURSOR }));
    const observations = vi.fn(async () => ({ ...fixture("research-fixed-replay-companion.not-recorded.valid.json"), run_id: RUN }));
    const reader = new ResearchReplayReader({} as never, {} as never, {} as never, MEMBER, { page } as never, { observations } as never);
    const tools = executor({ [AI_NATIVE_REPLAY_READER]: reader, [AI_NATIVE_READ_VIEWS_GATE]: ON });
    const auditPins: AiNativeContextRef[] = [{ ref_kind: "RUN", ref: auditRun }];
    const audit = await tools.execute("research.read_replay", { run_id: auditRun, view: "CHILD_AUDIT_COMPANION", fold: "fold_0" }, context(auditPins));
    expect(page).toHaveBeenCalledWith(SCOPE, auditRun, expect.objectContaining({ fold_id: "fold_0", limit: 200 }), undefined);
    const auditReceipt = receiptOf(audit);
    expect(auditReceipt).toMatchObject({ operation_id: "researchChildAuditCompanionGetV1", group: "execution_replay_native", complete: false, ref: { lane: "CURRENT_SOURCE" } });
    expect(auditReceipt.continuation).not.toBeNull();
    await tools.execute("research.read_replay", { run_id: auditRun, view: "CHILD_AUDIT_COMPANION", continuation: auditReceipt.continuation! }, context(auditPins));
    expect(page).toHaveBeenLastCalledWith(SCOPE, auditRun, expect.objectContaining({ cursor: CURSOR, fold_id: "fold_0" }), undefined);
    const fixed = await tools.execute("research.read_replay", { run_id: RUN, view: "FIXED_OBSERVATIONS" }, context());
    expect(observations).toHaveBeenCalledWith(SCOPE, RUN, expect.objectContaining({ limit: 200 }), undefined);
    expect(receiptOf(fixed)).toMatchObject({ operation_id: "researchFixedReplayObservationsGetV1", absence: { code: "FIXED_OOS_CUSTODY_NOT_RECORDED" }, row_count: 0 });
  });

  it("answers AI_NATIVE_CONTEXT_V1_NOT_ENABLED without a call while the flag is off; old views are untouched", async () => {
    const read = vi.fn(async () => windowPage(RUN));
    const reader = new ResearchReplayReader({} as never, {} as never, { read } as never, MEMBER);
    for (const gate of [{ enabled: false }, undefined]) {
      const tools = executor({ [AI_NATIVE_REPLAY_READER]: reader, ...(gate ? { [AI_NATIVE_READ_VIEWS_GATE]: gate } : {}) });
      const off = await tools.execute("research.read_replay", { run_id: RUN, view: "WINDOW_ANALYTICS" }, context());
      expect(receiptOf(off)).toMatchObject({ operation_id: "researchWindowAnalyticsGetV1", source_kind: "REAL", complete: true, row_count: 0,
        absence: { code: "AI_NATIVE_CONTEXT_V1_NOT_ENABLED" } });
      expect(read).not.toHaveBeenCalled();
      await tools.execute("research.read_replay", { run_id: RUN, view: "WINDOW_OBSERVATIONS" }, context());
      expect(read).toHaveBeenLastCalledWith(SCOPE, RUN, expect.objectContaining({ limit: 200 }), "OBSERVATION", undefined);
      read.mockClear();
    }
  });

  // S11-C4 (F5-04): the holdout window fixture's ANALYTICS row now serves WINDOW_ANALYTICS (consumer-fixtures.manifest.json); compare stays absent.
  it("FIXTURE serves the companion fixtures bound to the pinned run; compare has no fixture", async () => {
    const tools = executor({ [AI_NATIVE_REPLAY_READER]: new FixtureReplayReader(), [AI_NATIVE_READ_VIEWS_GATE]: ON });
    const audit = receiptOf(await tools.execute("research.read_replay", { run_id: RUN, view: "CHILD_AUDIT_COMPANION" }, context()));
    expect(audit).toMatchObject({ source_kind: "FIXTURE", operation_id: "researchChildAuditCompanionGetV1", ref: { run_id: RUN } });
    const fixed = receiptOf(await tools.execute("research.read_replay", { run_id: RUN, view: "FIXED_OBSERVATIONS" }, context()));
    expect(fixed).toMatchObject({ source_kind: "FIXTURE", operation_id: "researchFixedReplayObservationsGetV1" });
    for (const view of ["WINDOW_COMPARE"]) { // S11-C4 (F5-04): WINDOW_ANALYTICS left this list
      const receipt = receiptOf(await tools.execute("research.read_replay", { run_id: RUN, view, ...(view === "WINDOW_COMPARE" ? { other_run_id: OTHER_RUN } : {}) },
        context([{ ref_kind: "RUN", ref: RUN }, { ref_kind: "RUN", ref: OTHER_RUN }])));
      expect(receipt.absence?.code, view).toBe("NOT_AVAILABLE_IN_FIXTURE");
    }
  });

  it("argument rules follow the upstream queries", () => {
    const ok = (args: Record<string, unknown>) => checkToolCall({ name: "research.read_replay", arguments: { run_id: RUN, ...args }, arguments_complete: true }, "ASK").ok;
    expect(ok({ view: "WINDOW_ANALYTICS", window: "IS", fold: "fold_2" })).toBe(true);
    expect(ok({ view: "WINDOW_ANALYTICS", cursor: CURSOR })).toBe(false);
    expect(ok({ view: "WINDOW_ANALYTICS", at_utc_ms: 5 })).toBe(false);
    expect(ok({ view: "WINDOW_COMPARE", other_run_id: OTHER_RUN, window: "HOLDOUT" })).toBe(true);
    expect(ok({ view: "WINDOW_COMPARE" })).toBe(false);
    expect(ok({ view: "WINDOW_COMPARE", other_run_id: RUN })).toBe(false);
    expect(ok({ view: "WINDOW_OBSERVATIONS", other_run_id: OTHER_RUN })).toBe(false);
    expect(ok({ view: "CHILD_AUDIT_COMPANION", fold: "fold_0", cursor: CURSOR })).toBe(true);
    expect(ok({ view: "CHILD_AUDIT_COMPANION", window: "OOS" })).toBe(false);
    expect(ok({ view: "FIXED_OBSERVATIONS", cursor: CURSOR })).toBe(true);
    expect(ok({ view: "FIXED_OBSERVATIONS", fold: "fold_0" })).toBe(false);
  });
});

describe("S10-C1 · research.read_run_progress (BR-27)", () => {
  const consoleBody = (lines: number[], latest: number) => ({ schema_version: "research.progress-console.v1", run_id: RUN, after_seq: 0, source_latest_sequence: latest,
    retention_floor_sequence: 0, lines: lines.map((sequence) => ({ sequence, occurred_at_utc_ms: NOW - 1_000 + sequence, tone: "INFO", text: `trial ${sequence} done`, trial: sequence, fold: null })) });

  it("CONSOLE reads ResearchProgressService.console with the scope only and pages by after_seq", async () => {
    const consoleRead = vi.fn(async () => consoleBody([1, 2, 3], 9));
    const reader = new ResearchRunProgressReader({ console: consoleRead } as never, {} as never, MEMBER);
    const tools = executor({ [AI_NATIVE_RUN_PROGRESS_READER]: reader, [AI_NATIVE_READ_VIEWS_GATE]: ON });
    const output = await tools.execute("research.read_run_progress", { run_id: RUN, view: "CONSOLE" }, context());
    expect(consoleRead).toHaveBeenCalledWith(SCOPE, RUN, 0, 200);
    const receipt = receiptOf(output);
    expect(receipt).toMatchObject({ source_kind: "REAL", operation_id: "researchProgressConsoleGetV1", group: "run_library_progress", complete: false, row_count: 3 });
    await tools.execute("research.read_run_progress", { run_id: RUN, view: "CONSOLE", continuation: receipt.continuation! }, context());
    expect(consoleRead).toHaveBeenLastCalledWith(SCOPE, RUN, 3, 200);
    consoleRead.mockResolvedValueOnce(consoleBody([4], 4));
    expect(receiptOf(await tools.execute("research.read_run_progress", { run_id: RUN, view: "CONSOLE", after_seq: 3 }, context()))).toMatchObject({ complete: true });
  });

  it("SPARKLINE reads ResearchRunLibraryService.sparkline; an absent series keeps its typed absence", async () => {
    const sparkline = vi.fn(async () => ({ schema_version: "research.run-sparkline.v1", run_id: RUN, values: [], points: [],
      availability: { state: "NOT_PUBLISHED", reason_code: "LEGACY_1_0_8_DOES_NOT_PUBLISH_SPARKLINE_SERIES" }, source_revision: null, source: null }));
    const reader = new ResearchRunProgressReader({} as never, { sparkline } as never, MEMBER);
    const output = await executor({ [AI_NATIVE_RUN_PROGRESS_READER]: reader, [AI_NATIVE_READ_VIEWS_GATE]: ON })
      .execute("research.read_run_progress", { run_id: RUN, view: "SPARKLINE" }, context());
    expect(sparkline).toHaveBeenCalledWith(SCOPE, RUN);
    expect(receiptOf(output)).toMatchObject({ operation_id: "researchRunLibrarySparklineV1", group: "run_library_progress", complete: true,
      absence: { code: "LEGACY_1_0_8_DOES_NOT_PUBLISH_SPARKLINE_SERIES" }, row_count: 0 });
  });

  it("is pinned, gated by the flag, and FIXTURE has no fixture", async () => {
    const consoleRead = vi.fn();
    const reader = new ResearchRunProgressReader({ console: consoleRead } as never, {} as never, MEMBER);
    const refused = await executor({ [AI_NATIVE_RUN_PROGRESS_READER]: reader, [AI_NATIVE_READ_VIEWS_GATE]: ON })
      .execute("research.read_run_progress", { run_id: OTHER_RUN, view: "CONSOLE" }, context()).catch((error: unknown) => error);
    expect(refused).toMatchObject({ failureCode: "TOOL_REF_NOT_PINNED" });
    const off = await executor({ [AI_NATIVE_RUN_PROGRESS_READER]: reader }).execute("research.read_run_progress", { run_id: RUN, view: "CONSOLE" }, context());
    expect(receiptOf(off).absence?.code).toBe("AI_NATIVE_CONTEXT_V1_NOT_ENABLED");
    expect(consoleRead).not.toHaveBeenCalled();
    const fixture = await executor({ [AI_NATIVE_RUN_PROGRESS_READER]: new FixtureRunProgressReader(), [AI_NATIVE_READ_VIEWS_GATE]: ON })
      .execute("research.read_run_progress", { run_id: RUN, view: "SPARKLINE" }, context());
    expect(receiptOf(fixture)).toMatchObject({ source_kind: "FIXTURE", absence: { code: "NOT_AVAILABLE_IN_FIXTURE" } });
  });

  it("is offered only to v1 subsets with the flag on, never to ANX-01 plans or REVIEW", () => {
    const tool = AI_NATIVE_TOOL_CATALOG.find((entry) => entry.name === "research.read_run_progress");
    expect(tool).toMatchObject({ effect_class: "READ_AUTHORIZED", arguments_schema_ref: "ai_native.tool.read_run_progress.args.v1" });
    expect(toolsForMode("ASK").map((entry) => entry.name)).not.toContain("research.read_run_progress");
    expect(toolsForMode("BUILD").map((entry) => entry.name)).not.toContain("research.read_run_progress");
    const flags = { FEATURE_AI_NATIVE_CONTEXT_V1: "true" } as never;
    for (const kind of ["CHAT", "ANALYSIS", "AUTHORING", "EXPERIMENT"] as const) {
      expect(toolsForTask(kind, "ASK", flags).map((entry) => entry.name), kind).toContain("research.read_run_progress");
      expect(toolsForTask(kind, "ASK", {}).map((entry) => entry.name), kind).not.toContain("research.read_run_progress");
    }
    expect(toolsForTask("REVIEW", "ASK", flags).map((entry) => entry.name)).not.toContain("research.read_run_progress");
    expect(TOOL_EGRESS_CLASSES["research.read_run_progress"]).toBe("AGGREGATE_METRICS");
    const ok = (args: Record<string, unknown>) => checkToolCall({ name: "research.read_run_progress", arguments: { run_id: RUN, ...args }, arguments_complete: true }, "ASK").ok;
    expect(ok({ view: "CONSOLE", after_seq: 10, limit: 50 })).toBe(true);
    expect(ok({ view: "SPARKLINE" })).toBe(true);
    expect(ok({ view: "SPARKLINE", after_seq: 1 })).toBe(false);
    expect(ok({ view: "STREAM" })).toBe(false);
  });
});
