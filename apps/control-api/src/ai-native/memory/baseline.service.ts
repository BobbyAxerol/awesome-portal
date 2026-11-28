/**
 * S11-F1 · the baseline comparability read of 05 `Compare with baseline`
 * (`GET sessions/{sessionId}/baseline-comparability`).
 *
 * One REPEATABLE READ unit: the readout of the same selection (DX-184 via the
 * readout service, so scope, node runs and the neutral 404 are the readout's),
 * the head plan revision with its compiled comparison, and the newest
 * persisted evidence read of each run; `baseline.logic` builds the facts.
 *
 * What it never does: call upstream (no Hub, no QuantBT read), compute a
 * metric or a delta, write a row, hold a Portal user, or store the read.
 */

import { Inject, Injectable } from "@nestjs/common";

import { AiNativeClock } from "../clock";
import { batchRevisionExtras, isBatchSpec } from "../experiments/batch.logic";
import { readoutNotEnabled } from "../profile/profile.service";
import { type AiNativeBaselineComparability, AiNativeBaselineComparabilitySchema } from "./baseline.contract";
import { type BaselineHead, baselineComparability, baselineEvidenceOfEvents } from "./baseline.logic";
import { memoryEtag, parseToolCard, recentSessionEvents } from "./memory.read";
import { AI_NATIVE_MEMORY_STORE, type AiNativeMemoryStore } from "./memory.store";
import { type AiNativeReadoutQuery, AiNativeReadoutService } from "./readout.service";

@Injectable()
export class AiNativeBaselineComparabilityService {
  constructor(
    @Inject(AI_NATIVE_MEMORY_STORE) private readonly store: AiNativeMemoryStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(AiNativeReadoutService) private readonly readouts: AiNativeReadoutService,
  ) {}

  async read(actor: { actorUserId: string }, workspaceId: string, sessionId: string, query: AiNativeReadoutQuery = {})
    : Promise<{ body: AiNativeBaselineComparability; etag: string }> {
    if (!this.readouts.enabled()) throw readoutNotEnabled();
    const now = this.clock.now();
    const built = await this.store.withActor({ actorUserId: actor.actorUserId, workspaceId }, "read", async (unit) => {
      const readout = await this.readouts.readIn(unit, actor.actorUserId, workspaceId, sessionId, query, now);
      let head: BaselineHead | null = null;
      const plan = readout.scope.experiment_id ? await unit.experiments.headPlanRevision(readout.scope.experiment_id) : null;
      if (plan) {
        const nodes = "nodes" in readout.ran ? readout.ran.nodes : [];
        const batch = isBatchSpec(plan.spec);
        const probeBaseline = !batch ? (plan.spec as { baseline_run_id?: unknown }).baseline_run_id : null;
        head = {
          batch,
          probeBaselineRunId: typeof probeBaseline === "string" ? probeBaseline : null,
          probeComparability: batch ? null : plan.comparability,
          comparisons: batch ? batchRevisionExtras(plan, await unit.experiments.planNodes([plan.plan_revision_id]))?.comparisons ?? null : null,
          baselineDeclared: batch && isBatchSpec(plan.spec) && plan.spec.baseline_config_key !== null,
          nodeRuns: new Map(nodes.map((node) => [node.node_key, node.run_id])),
          selectedNodeKey: readout.scope.node_id ? nodes.find((node) => node.node_id === readout.scope.node_id)?.node_key ?? null : null,
        };
      }
      const { events, truncated } = await recentSessionEvents(unit.session, sessionId);
      return baselineComparability({
        sessionId,
        scope: readout.scope,
        head,
        evidence: baselineEvidenceOfEvents(events, parseToolCard),
        complete: readout.complete && !truncated,
        nowUtcMs: now,
      });
    });
    const { as_of_utc_ms: _asOf, ...stable } = built;
    const etag = memoryEtag("baseline", [actor.actorUserId, stable]);
    return { body: AiNativeBaselineComparabilitySchema.parse({ ...built, etag }), etag };
  }
}
