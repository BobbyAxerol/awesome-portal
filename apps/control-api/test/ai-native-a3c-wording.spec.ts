/**
 * A3-C item 5 (A3 §13.2 rows that live in readout / tools).
 *
 * - `research.read_search` on a fixed run: on the 6f305579 cell 18 of 36 calls failed READ_UNAVAILABLE ("unavailable right
 *   now"). Cause: the reader always sent `native_limit`, and the Search detail refuses a native page bound on a run without a
 *   native ledger (400 `RESEARCH_SEARCH_INVALID`, `search.service.ts` "Native ledger is not retained for this run"). The
 *   producer's own default page is the same 200 rows (`native-read.service.ts` `search(…, limit = 200)`), so the bound is dropped;
 *   a fixed profile (`source_profile.state FIXED_PROFILE_NO_SEARCH`) is now the typed absence NOT_APPLICABLE, complete, 0 rows.
 *   Proven with the real `ResearchSearchService` over the P15 fixed-profile row (`research-search.service.spec.ts`).
 * - Series count: `research.read_evidence_bundle` names the kinds it was asked for and the kinds that are present, so a missing
 *   kind is never read as "no evidence".
 * - ETag rule: an agent evidence card's `etag` is the Hub's own full-Hub ETag, verbatim (`W/"p13h1_…"`); the readout and the
 *   snapshot carry AI Native's own ETags over a different representation (`"an-…"`), and the two are never compared as one
 *   payload's.
 */

import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { DEFAULT_EVIDENCE_FIXTURE_FILE } from "../src/ai-native/context/evidence-reader";

import { buildManifest } from "../src/ai-native/context/manifest";
import { AI_NATIVE_EVIDENCE_BUNDLE_READER } from "../src/ai-native/context/readers/evidence";
import { AI_NATIVE_SEARCH_READER, ResearchSearchReader } from "../src/ai-native/context/readers/search";
import { type ToolReaderResolver } from "../src/ai-native/gateway/tool-registry";
import { AiNativeToolExecutor, type ToolExecutionContext, type ToolExecutionOutput } from "../src/ai-native/gateway/tools";
import { AiNativeReadReceiptSchema, type AiNativeContextRef } from "../src/ai-native/session.contract";
import { ResearchSearchService } from "../src/research/search.service";
import { P04_DELTA_ADAPTER_CONTRACT_DIGEST, P04_DELTA_FIXED_PARAMETERS } from "../src/research/p04-delta.binding";
import { sha256ResearchJson } from "../src/research/preflight.service";
import { p14SplitSourceFixture } from "./research-split.fixture";

const RUN = "run_p15";
const MEMBER = { isMember: vi.fn(async () => true) };

function context(pins: AiNativeContextRef[] = [{ ref_kind: "RUN", ref: RUN }]): ToolExecutionContext {
  return { contextRevision: 2, manifest: buildManifest({ actorUserId: "usr_a", workspaceId: "ws_a", mode: "ASK", pinnedRefs: pins }), pinnedRefs: pins,
    actorUserId: "usr_a", workspaceId: "ws_a", nowUtcMs: 1_790_600_000_000 };
}
const executor = (map: Record<symbol, unknown>) => new AiNativeToolExecutor(null, { get: <T>(token: symbol) => (map[token] as T | undefined) ?? null } as ToolReaderResolver);
const receiptOf = (output: ToolExecutionOutput) => AiNativeReadReceiptSchema.parse(output.card);

/** The P15 fixed-profile row of `research-search.service.spec.ts` (a P04 fixed run: no search was executed). */
function fixedRow() {
  const original = p14SplitSourceFixture();
  const source = { ...original, protocol: { ...original.protocol, selection: { ...original.protocol.selection, parameter_bundle_digest: sha256ResearchJson(P04_DELTA_FIXED_PARAMETERS) } } };
  return {
    kind: "DURABLE" as const, runId: RUN, adapterContractDigest: P04_DELTA_ADAPTER_CONTRACT_DIGEST, requestedSpecDigest: "1".repeat(64), effectiveSpecDigest: "2".repeat(64),
    datasetBindingDigest: "3".repeat(64), manifestDigest: "b".repeat(64),
    legacyRequest: { research: { requested_spec: { optimization_mode: "mode_1_decay", optimization_schedule: "global" } } },
    progressSnapshot: null, jobState: "SUCCEEDED", revision: "p14r1_" + "f".repeat(64), projection: { schema_version: "research.split-projection.v1", source },
    readiness: "PARTIAL" as const, sourceSplitDigest: sha256ResearchJson(source), receivedAt: new Date("2026-09-22T00:00:00.000Z"),
    sourceAsOfUtcMs: Date.parse("2026-09-22T00:00:00.000Z"), sourceAsOfBasis: "P14_PROJECTION_RECEIVED_AT" as const, datasetBinding: null, asOfUtcMs: 1_727_000_000_000,
  };
}

describe("A3-C · read_search on a fixed run is NOT_APPLICABLE, not 'unavailable right now'", () => {
  it("the producer refuses a native page bound on a run without a native ledger (the cause), and answers the fixed profile without one", async () => {
    const service = new ResearchSearchService({ hub: vi.fn().mockResolvedValue(fixedRow()) } as never, { FEATURE_RESEARCH_SEARCH: "true" } as never);
    await expect(service.detail({ workspaceId: "ws_a", actorUserId: "usr_a" }, RUN, { native_limit: 200 })).rejects.toMatchObject({ code: "RESEARCH_SEARCH_INVALID", status: 400 });
    expect(await service.detail({ workspaceId: "ws_a", actorUserId: "usr_a" }, RUN, {})).toMatchObject({ source_profile: { state: "FIXED_PROFILE_NO_SEARCH" } });
  });

  it("the historical read of a fixed run succeeds with the typed absence NOT_APPLICABLE and 0 rows", async () => {
    const service = new ResearchSearchService({ hub: vi.fn().mockResolvedValue(fixedRow()) } as never, { FEATURE_RESEARCH_SEARCH: "true" } as never);
    const detail = vi.spyOn(service, "detail");
    const reader = new ResearchSearchReader(service, { search: vi.fn() } as never, MEMBER as never);
    const output = await executor({ [AI_NATIVE_SEARCH_READER]: reader }).execute("research.read_search", { run_id: RUN, lane: "HISTORICAL" }, context());
    expect(detail.mock.calls[0]![2]).not.toHaveProperty("native_limit");
    const receipt = receiptOf(output);
    expect(receipt).toMatchObject({ row_count: 0, absence: { code: "FIXED_PROFILE_NO_SEARCH" } }); // complete follows the inline budget of the sections, not the absence
    expect(receipt.absence!.detail).toMatch(/^historical search: NOT_APPLICABLE/);
    expect(output.summary).not.toMatch(/unavailable/i);
  });
});

describe("A3-C · series count names the requested and the present kinds", () => {
  it("a bundle asked for two kinds with one present says 1 of 2 present and names the missing kind", async () => {
    const hub = { ...JSON.parse(readFileSync(DEFAULT_EVIDENCE_FIXTURE_FILE, "utf8")), run_id: RUN };
    const reader = {
      kind: "REAL",
      read: vi.fn(async (input: { runId: string; nowUtcMs: number }) => ({
        receipt: AiNativeReadReceiptSchema.parse({ kind: "READ_RECEIPT", operation_id: "researchEvidenceHubGetV1", group: "evidence_claims", source_kind: "REAL",
          ref: { run_id: input.runId, lane: "HISTORICAL" }, read_at_utc_ms: input.nowUtcMs, complete: false, continuation: null, truncated: false }),
        data: { lane: "HISTORICAL", hub: hub as never, candle_overview: { state: "NOT_PUBLISHED" },
          series: [
            { kind: "EQUITY_OOS", availability: { state: "AVAILABLE", reason_code: null }, source_sample: { source_observation_count: 10, emitted_point_count: 10, sampling: "FULL" }, revision: null },
            { kind: "MONTHLY_RETURNS", availability: { state: "NOT_PUBLISHED", reason_code: "P13_SOURCE_EVIDENCE_NOT_PUBLISHED" }, source_sample: null, revision: null },
          ] },
      })),
    };
    const output = await executor({ [AI_NATIVE_EVIDENCE_BUNDLE_READER]: reader })
      .execute("research.read_evidence_bundle", { run_id: RUN, lane: "HISTORICAL", series_kinds: ["EQUITY_OOS", "MONTHLY_RETURNS"] }, context());
    expect(output.summary).toMatch(/series kinds requested 2, present 1 \(EQUITY_OOS\); not present: MONTHLY_RETURNS NOT_PUBLISHED/);
    expect(output.summary).not.toMatch(/\b0 series\b/);
  });
});
