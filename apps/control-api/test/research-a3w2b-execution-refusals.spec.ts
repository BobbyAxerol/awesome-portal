/**
 * S12-A3 W2B · F10b (A3 §7.4): the engine's order refusals, from the p17 child's
 * P13 source receipt to the Evidence Hub's optional `core.execution_refusals`.
 *
 * - the source block is strict and self-consistent at ingress (PUBLISHED carries
 *   counts, NOT_PUBLISHED carries none, no code without a refusal);
 * - the projection keeps it verbatim and the Hub publishes it as stored;
 * - a run whose source did not publish it (every run before this change, every
 *   other adapter) has no `core.execution_refusals`: the consumer's typed absence,
 *   never a zero; historical projections and their revisions are untouched;
 * - a stored block this reader can no longer validate degrades to one typed
 *   NOT_PUBLISHED instead of failing the Hub read;
 * - the AI Native consumer reads the field as known (C4 strict layer), not as drift.
 */

import { describe, expect, it, vi } from "vitest";

import { hubOfProducer } from "../src/ai-native/context/evidence-reader";
import { producerDrift, resetProducerDrift } from "../src/ai-native/context/producer-compat";
import { ResearchEvidenceService } from "../src/research/evidence.service";
import { sha256ResearchJson } from "../src/research/preflight.service";
import { ResearchEvidenceSourceSchema, type ResearchProgressIngress } from "../src/research/progress.contract";
import { p13EvidenceSourceFixture } from "./research-evidence.fixture";
import { openApiValidator } from "./research-rf05-openapi";

const scope = { workspaceId: "w2b-workspace", actorUserId: "w2b-user" };
const ingressScope = { ...scope, jobId: "job_w2b", workerAttemptId: "attempt_w2b", leaseEpoch: 1 };

/** What `research_child._execution_refusals` writes for the template-1.0.0 run on the golden tape. */
export function everyOrderRefused() {
  return {
    schema_version: "research.p13.execution-refusals.v1" as const,
    state: "PUBLISHED" as const,
    reason_code: null,
    scope: "FULL_CHILD_TAPE" as const,
    source_locator: "quantbt.result.diagnostics" as const,
    rejected_orders: "498",
    rejected_bars: "498",
    filled_bars: "0",
    reject_codes: [{ code: 1, name: "REJECT_INSUFFICIENT_MARGIN" }],
  };
}

async function hubOf(evidence: Record<string, unknown>, mutate?: (projection: Record<string, unknown>) => void) {
  const repository = { persist: vi.fn().mockResolvedValue(undefined), inputBinding: vi.fn().mockResolvedValue(null), hub: vi.fn() };
  const service = new ResearchEvidenceService(repository as never, { FEATURE_RESEARCH_EVIDENCE: "true" } as never);
  const digest = sha256ResearchJson(evidence);
  await service.ingest(ingressScope, {
    run_id: "run_w2b", event: { event_type: "run_completed", sequence: 9, payload: { evidence_digest: digest } }, evidence,
  } as unknown as ResearchProgressIngress);
  const write = repository.persist.mock.calls[0]![1];
  const projection = structuredClone(write.projection);
  mutate?.(projection);
  repository.hub.mockResolvedValue({
    kind: "DURABLE", runId: "run_w2b", requestedSpec: { data: { dataset_id: "ds_w2b", symbol: "BTCUSDT", timeframe: "1h" } },
    requestedSpecDigest: "a".repeat(64), effectiveSpecDigest: "b".repeat(64), datasetBindingDigest: "c".repeat(64), manifestDigest: "d".repeat(64),
    progressSnapshot: null, jobState: "SUCCEEDED", revision: write.projectionRevision, projection, readiness: write.readiness,
    sourceEvidenceDigest: digest, receivedAt: new Date(), asOfUtcMs: 1_725_000_000_000,
  });
  return { hub: await service.hub(scope, "run_w2b"), write };
}

describe("S12-A3 W2B · F10b execution refusals through the Evidence Hub", () => {
  it("publishes the child's refusal facts verbatim on core.execution_refusals", async () => {
    const baseline = p13EvidenceSourceFixture();
    const evidence = { ...baseline, source: { ...baseline.source, execution_adapter_id: "p17.imported-signal-notional.v1" as const },
      execution_refusals: everyOrderRefused() };
    const { hub, write } = await hubOf(evidence);
    expect(write.projection.execution_refusals).toEqual(everyOrderRefused());
    expect(hub.core.execution_refusals).toEqual(everyOrderRefused());
    // The run's computation facts are what the engine returned: nothing is rewritten around the refusal.
    expect(hub.core.source_adapter_id).toBe("p17.imported-signal-notional.v1");
    openApiValidator("research-evidence.openapi.json", "EvidenceHub").assert(hub);
  });

  it("leaves a source that did not publish refusals without the field, and its revision unchanged", async () => {
    const evidence = p13EvidenceSourceFixture();
    const { hub, write } = await hubOf(evidence);
    expect(hub.core).not.toHaveProperty("execution_refusals");
    expect(write.projection).not.toHaveProperty("execution_refusals");
    openApiValidator("research-evidence.openapi.json", "EvidenceHub").assert(hub);
    // Same source bytes → same projection revision as before this change: history is not re-identified.
    const again = await hubOf(structuredClone(evidence));
    expect(again.write.projectionRevision).toBe(write.projectionRevision);
  });

  it("degrades a stored block it can no longer validate to one typed absence", async () => {
    const evidence = { ...p13EvidenceSourceFixture(), execution_refusals: everyOrderRefused() };
    const { hub } = await hubOf(evidence, (projection) => {
      projection.execution_refusals = { ...everyOrderRefused(), rejected_orders: -1 };
    });
    expect(hub.core.execution_refusals).toEqual({
      schema_version: "research.p13.execution-refusals.v1", state: "NOT_PUBLISHED",
      reason_code: "P13_EXECUTION_REFUSALS_ARE_INCOMPATIBLE", scope: "FULL_CHILD_TAPE",
      source_locator: "quantbt.result.diagnostics", rejected_orders: null, rejected_bars: null, filled_bars: null, reject_codes: [],
    });
    openApiValidator("research-evidence.openapi.json", "EvidenceHub").assert(hub);
  });

  it.each([
    ["PUBLISHED without counts", { rejected_orders: null }],
    ["NOT_PUBLISHED with counts", { state: "NOT_PUBLISHED", reason_code: "ENGINE_DID_NOT_PUBLISH_ORDER_DIAGNOSTICS" }],
    ["a code without a refusal", { rejected_orders: "0", rejected_bars: "0" }],
    ["more refused bars than refusals", { rejected_bars: "499" }],
    ["codes out of order", { reject_codes: [{ code: 2, name: null }, { code: 1, name: "REJECT_INSUFFICIENT_MARGIN" }] }],
    ["an unknown key", { first_rejected_at_utc_ms: 1 }],
    ["a number for a count", { filled_bars: 0 }],
  ])("refuses an inconsistent source block at ingress: %s", (_label, patch) => {
    const evidence = { ...p13EvidenceSourceFixture(), execution_refusals: { ...everyOrderRefused(), ...patch } };
    expect(ResearchEvidenceSourceSchema.safeParse(evidence).success).toBe(false);
    expect(ResearchEvidenceSourceSchema.safeParse({ ...evidence, execution_refusals: everyOrderRefused() }).success).toBe(true);
  });

  it("is read by the AI Native consumer as a known field, not as producer drift", async () => {
    const evidence = { ...p13EvidenceSourceFixture(), execution_refusals: everyOrderRefused() };
    const { hub } = await hubOf(evidence);
    resetProducerDrift();
    const read = hubOfProducer(JSON.parse(JSON.stringify(hub)), "run_w2b");
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.data.core.execution_refusals).toEqual(everyOrderRefused());
    expect(JSON.stringify(producerDrift())).not.toContain("execution_refusals");
  });
});
