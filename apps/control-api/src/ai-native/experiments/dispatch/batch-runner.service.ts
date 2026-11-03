/**
 * S12-P2A (QF-04-14, QE-T036, A2 §9.6) · the durable backend runner of the
 * consented continuation of a finite approved batch (S11-B5, BR-76).
 *
 * The S11-B5 continuation only advanced while a page held the session and
 * asked route 12 for each node. This runner takes the same steps in the
 * background, so closing the page does not stop a consented batch:
 *
 * - Pattern: the turn worker's (`gateway/turn-worker.ts`): a pass on an
 *   unref'ed interval (`RUNNER_TICK_MS`), a `kick` after a START commits,
 *   concurrent callers share one pass, no state outside PostgreSQL. It starts
 *   only when deployed (AI Native, experiments, dispatch and batch flags on,
 *   the upstream dependency flags of the REAL runtime on, an actor resolver
 *   bound); otherwise it never starts and the projection says NOT_DEPLOYED
 *   with its reason (the page-driven path then stays, labelled fallback).
 * - Each pass: one heartbeat (`batch_runner_instances`), then at most
 *   `RUNNER_PASS_LIMIT` candidates (newest continuation row a START, lease
 *   free, last step on that START not final). For each: claim the
 *   experiment's lease (fencing token + 1; a live lease of another runner →
 *   skipped), step once, settle the lease under the same token with the
 *   outcome. A process that dies mid-step leaves the lease to expire; the
 *   next runner claims it with a higher token.
 * - One step = exactly the page's step: the continuation is derived under
 *   the START person's own experiments unit (membership re-checked; a
 *   non-member → ACTOR_INELIGIBLE `ACTOR_NOT_MEMBER`); anything but ACTIVE
 *   settles HELD / STOPPED / DONE and sends nothing; the person is re-read
 *   from the Portal user store (`runner-actor.ts`) and re-checked
 *   (`runnerActorRefusal`); then ONE route-12 call
 *   (`AiNativeDispatchRemainingService.dispatchRemaining`) with the
 *   continuation id, the page driver's key `continue:<cid>:<node>` and a
 *   fence that re-reads this lease FOR UPDATE inside route 12's claim
 *   transaction (under the experiment lock), so a runner whose lease moved
 *   on writes nothing. Route 12 re-checks at the moment of the side effect:
 *   the continuation ACTIVE for this approval, the approval neither expired
 *   nor revoked, not paused, the run budget, pacing, the next eligible node
 *   (never an admitted or sent one), and the dispatcher re-checks the gates
 *   at D0 / D3. A replay whose node is still a READY command never sent (a
 *   process died between the claim and the send) is re-leased once under
 *   `continue:<cid>:<node>:r<token>`.
 * - Stop continuation (a STOP row), expiry, revocation, a pause, a superseded
 *   plan, a node needing review, an exhausted budget or the person leaving
 *   the workspace all derive a non-ACTIVE continuation, so the next step
 *   sends nothing. A run already admitted continues under its authority; the
 *   runner never cancels a run.
 *
 * What it never does: fabricate or keep a PortalUser (the resolved person is
 * an argument of one route-12 call), act for anyone but the START's person,
 * re-dispatch an OUTCOME_UNKNOWN or sent node, approve, extend or widen an
 * approval or a budget, or call upstream outside route 12.
 */

import { authorityRefusal } from "../../authority/session-authority"; // A3-E
import { Inject, Injectable, Logger, Optional, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";

import type { ControlApiConfig } from "../../../config";
import { CONTROL_API_CONFIG } from "../../../tokens";
import { AiNativeError } from "../../ai-native.error";
import { AiNativeClock } from "../../clock";
import { AiNativeRuntimeSwitch } from "../../runtime-switch";
import { newAiNativeId } from "../../ids";
import { readContinuation } from "../continuation.read";
import type { AiNativeBatchContinuation, AiNativeBatchRunnerStatus } from "../experiments.contract";
import { readableExperiment } from "../experiments.service";
import { AI_NATIVE_EXPERIMENTS_STORE, experimentNotReadable, type AiNativeExperimentsStore, type AiNativeExperimentsTx } from "../experiments.store";
import {
  continuationReleaseKey,
  continuationStepKey,
  RUNNER_PASS_LIMIT,
  RUNNER_TICK_MS,
  RunnerLeaseLost,
  runnerActorRefusal,
  runnerStatusOf,
  type RunnerDeployment,
} from "../runner.logic";
import { AiNativeDispatchRemainingService } from "./dispatch-remaining.service";
import { AiNativeDispatcherService, type DispatchActor } from "./dispatcher.service";
import { AI_NATIVE_RUNNER_ACTOR_RESOLVER, type AiNativeRunnerActorResolver } from "./runner-actor";
import { AI_NATIVE_BATCH_RUNNER_STORE, type AiNativeBatchRunnerStore, type RunnerCandidate, type RunnerStepOutcome } from "./runner.store";

export type BatchRunnerConfig = Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_EXPERIMENTS" | "FEATURE_AI_NATIVE_DISPATCH"
  | "FEATURE_AI_NATIVE_BATCH" | "AI_NATIVE_BATCH_RUN_BUDGET" | "AI_NATIVE_DISPATCH_TIMEOUT_MS" | "AI_NATIVE_PACING_READ_TIMEOUT_MS">>;

/** A3-E (A3 §11.5, F12): the most a planned stop waits for the step in flight. */
export const RUNNER_DRAIN_MS = 6_000;

/** A lease covers one step: the pacing read, the bounded synchronous dispatch and a margin. */
const LEASE_MARGIN_MS = 30_000;

export { RunnerLeaseLost };

export interface RunnerStepResult {
  outcome: RunnerStepOutcome;
  reasonCode: string | null;
  nodeId: string | null;
}

@Injectable()
export class AiNativeBatchRunnerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger("AiNativeBatchRunner");
  /** This process's runner id (one per process start). */
  readonly runnerId = newAiNativeId("bri");
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;
  private again = false;
  /** A3-E (A3 §11.5, F12): set by a planned shutdown; no new step starts after it (a step in flight finishes under its lease). */
  private closing = false;

  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly experiments: AiNativeExperimentsStore,
    @Inject(AI_NATIVE_BATCH_RUNNER_STORE) private readonly store: AiNativeBatchRunnerStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: BatchRunnerConfig,
    @Inject(AiNativeDispatchRemainingService) private readonly remaining: Pick<AiNativeDispatchRemainingService, "dispatchRemaining">,
    @Inject(AiNativeDispatcherService) private readonly dispatcher: Pick<AiNativeDispatcherService, "missingDependencyFlags" | "admission">,
    @Optional() @Inject(AI_NATIVE_RUNNER_ACTOR_RESOLVER) private readonly actors: AiNativeRunnerActorResolver | null = null,
    /* S12-P10 (DX-344): the runtime off switch; while off a pass steps nothing and does not heartbeat (presence goes stale, as on a stop). */
    @Optional() @Inject(AiNativeRuntimeSwitch) private readonly runtime: Pick<AiNativeRuntimeSwitch, "off"> | null = null,
  ) {}

  /** Whether this deployment may run the background runner, and why not (fail-closed). */
  deployment(): RunnerDeployment {
    const c = this.config;
    if (c.FEATURE_AI_NATIVE !== "true" || c.FEATURE_AI_NATIVE_EXPERIMENTS !== "true" || c.FEATURE_AI_NATIVE_DISPATCH !== "true" || c.FEATURE_AI_NATIVE_BATCH !== "true") {
      return { deployed: false, reason_code: "RUNNER_FLAGS_OFF" };
    }
    if (this.dispatcher.missingDependencyFlags().length > 0 || !this.dispatcher.admission.canCreate) return { deployed: false, reason_code: "RUNNER_DEPENDENCY_REQUIRED" };
    if (!this.actors) return { deployed: false, reason_code: "RUNNER_ACTOR_RESOLVER_ABSENT" };
    return { deployed: true };
  }

  leaseMs(): number {
    return (this.config.AI_NATIVE_DISPATCH_TIMEOUT_MS ?? 30_000) + (this.config.AI_NATIVE_PACING_READ_TIMEOUT_MS ?? 5_000) + LEASE_MARGIN_MS;
  }

  onApplicationBootstrap(): void {
    if (!this.deployment().deployed) return;
    this.timer = setInterval(() => this.kick(), RUNNER_TICK_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true; // A3-E (F12)
    if (this.timer) clearInterval(this.timer);
    const started = this.timer !== null;
    this.timer = null;
    // A3-E (F12): a planned stop lets the step in flight settle its lease, at most RUNNER_DRAIN_MS (inside Docker's 10 s); a step still
    // open keeps its lease and the next process takes it over after expiry with a higher token (the S12-P2A restart path).
    if (this.running) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([this.running.catch(() => 0), new Promise((resolve) => { timer = setTimeout(resolve, RUNNER_DRAIN_MS); })]);
      if (timer) clearTimeout(timer);
    }
    if (started) await this.store.retire(this.runnerId, this.clock.now()).catch(() => undefined);
  }

  /** Fire-and-forget pass (after a START commits, and on every tick). */
  kick(): void {
    if (!this.deployment().deployed) return;
    void this.pass().catch((error: unknown) => this.logger.warn(`batch runner pass skipped: ${error instanceof Error ? error.name : "error"}`));
  }

  /** One pass; concurrent callers share it (a call during a pass schedules one more). Returns the experiments stepped. */
  pass(): Promise<number> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      let total = 0;
      try {
        do {
          this.again = false;
          total += await this.once();
        } while (this.again);
        return total;
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async once(): Promise<number> {
    if (!this.deployment().deployed || this.runtime?.off() || this.closing) return 0;
    await this.store.heartbeat(this.runnerId, this.clock.now());
    const candidates = await this.store.candidates(this.clock.now(), RUNNER_PASS_LIMIT);
    let stepped = 0;
    for (const candidate of candidates) {
      if (this.closing) break; // A3-E (F12): a planned drain starts no further step
      const claimedAt = this.clock.now();
      const token = await this.store.claim({ candidate, runnerId: this.runnerId, nowUtcMs: claimedAt, leaseMs: this.leaseMs() });
      if (token === null) continue;
      let result: RunnerStepResult;
      try {
        result = await this.step(candidate, token);
      } catch (error) {
        result = { outcome: "REFUSED", reasonCode: error instanceof AiNativeError ? error.code : "RUNNER_STEP_FAILED", nodeId: null };
      }
      await this.store.settle({ experimentId: candidate.experiment_id, runnerId: this.runnerId, token, outcome: result.outcome, reasonCode: result.reasonCode,
        nodeId: result.nodeId, nowUtcMs: this.clock.now() });
      stepped += 1;
      await this.store.heartbeat(this.runnerId, this.clock.now());
    }
    return stepped;
  }

  /** One step of one candidate under the lease `token` (rules in the file header). */
  async step(candidate: RunnerCandidate, token: number): Promise<RunnerStepResult> {
    const actor: DispatchActor = { actorUserId: candidate.actor_user_id, workspaceId: candidate.workspace_id };
    let continuation: AiNativeBatchContinuation | null;
    try {
      continuation = await this.experiments.withActor(actor, "read", async (tx) => {
        const experiment = await tx.getExperiment(candidate.experiment_id);
        if (!experiment || experiment.workspace_id !== candidate.workspace_id) throw experimentNotReadable();
        return readContinuation(tx, experiment, this.clock.now(), this.config.AI_NATIVE_BATCH_RUN_BUDGET ?? 8);
      });
    } catch (error) {
      if (error instanceof AiNativeError && (error.status === 404 || error.status === 403)) return { outcome: "ACTOR_INELIGIBLE", reasonCode: "ACTOR_NOT_MEMBER", nodeId: null };
      throw error;
    }
    if (!continuation || continuation.continuation_id !== candidate.continuation_id) return { outcome: "STOPPED", reasonCode: "CONTINUATION_SUPERSEDED", nodeId: null };
    if (continuation.state === "HELD") return { outcome: "HELD", reasonCode: continuation.reason_code, nodeId: continuation.next_node_id };
    if (continuation.state === "STOPPED") return { outcome: "STOPPED", reasonCode: continuation.reason_code, nodeId: null };
    if (continuation.state === "DONE" || continuation.state === "NONE") return { outcome: "DONE", reasonCode: continuation.reason_code, nodeId: null };
    const nodeId = continuation.next_node_id;
    if (nodeId === null || continuation.plan_revision_id === null) return { outcome: "DONE", reasonCode: "NOTHING_REMAINING", nodeId: null };

    const user = await (this.actors as AiNativeRunnerActorResolver).resolve(candidate.actor_user_id);
    const refusal = runnerActorRefusal(user, this.dispatcher.admission.runtime);
    if (refusal || !user) return { outcome: "ACTOR_INELIGIBLE", reasonCode: refusal ?? "ACTOR_NOT_FOUND", nodeId };
    // A3-E (A3 §10.2): a START from a Portal session is a DURABLE_GRANT: DISPATCH only, its approval's expiry and the account generation
    // at consent (a revoke-all or a password change ends it). Logout does not; the session is never read here. Membership: the unit above.
    if (candidate.authority_binding) {
      const grant = authorityRefusal(candidate.authority_binding, { user }, "DISPATCH", this.clock.now(),
        { actorUserId: candidate.actor_user_id, workspaceId: candidate.workspace_id });
      if (grant) return { outcome: "ACTOR_INELIGIBLE", reasonCode: grant, nodeId };
    }

    const fence = async (tx: AiNativeExperimentsTx, nowUtcMs: number) => {
      if (!tx.runnerLeaseHolds || !(await tx.runnerLeaseHolds(candidate.experiment_id, this.runnerId, token, nowUtcMs))) throw new RunnerLeaseLost();
    };
    const send = (key: string) => this.remaining.dispatchRemaining(user, actor, candidate.experiment_id,
      { plan_revision_id: continuation!.plan_revision_id!, continuation_id: candidate.continuation_id, idempotency_key: key },
      `runner:${this.runnerId}:${token}`, fence,
      /* W2A: the same grant again in the dispatch permit, at D0 and just before the send */ candidate.authority_binding ? { authorityBinding: candidate.authority_binding } : {});
    try {
      let { result, replayed } = await send(continuationStepKey(candidate.continuation_id, nodeId));
      if (replayed && result.command.state === "READY") ({ result, replayed } = await send(continuationReleaseKey(candidate.continuation_id, nodeId, token)));
      return { outcome: replayed ? "REPLAYED" : "STEPPED", reasonCode: result.dispatch.reason_code, nodeId: result.command.node_id };
    } catch (error) {
      if (error instanceof RunnerLeaseLost) return { outcome: "LEASE_LOST", reasonCode: "RUNNER_LEASE_LOST", nodeId };
      if (!(error instanceof AiNativeError)) throw error;
      if (error.code === "DISPATCH_PACING_ACTIVE") return { outcome: "DEFERRED", reasonCode: "DISPATCH_PACING_ACTIVE", nodeId };
      if (error.status === 404 || error.status === 403) return { outcome: "ACTOR_INELIGIBLE", reasonCode: "ACTOR_NOT_MEMBER", nodeId };
      if (error.code === "CONTROL_NOT_APPLICABLE" || error.code === "NOTHING_TO_DISPATCH") return { outcome: "HELD", reasonCode: error.code, nodeId };
      // S12-P10 (recheck LOW-5): a 5xx is transient (authority or database unavailable for a moment): retried on the next tick, not backed off 60 s.
      if (error.status >= 500) return { outcome: "DEFERRED", reasonCode: error.code, nodeId };
      return { outcome: "REFUSED", reasonCode: error.code, nodeId };
    }
  }

  /** The three-axis projection of one experiment for a reader of it (workspace membership via the experiments unit). */
  async status(actor: DispatchActor, experimentId: string): Promise<AiNativeBatchRunnerStatus> {
    const now = this.clock.now();
    const continuation = await this.experiments.withActor(actor, "read", async (tx) => {
      // Members read an experiment (the experiment read's rule, `readableExperiment`); the continuation itself is the same derived object.
      const experiment = await readableExperiment(tx, actor.workspaceId, experimentId);
      return readContinuation(tx, experiment, now, this.config.AI_NATIVE_BATCH_RUN_BUDGET ?? 8);
    });
    const deployment = this.deployment();
    const [lease, heartbeat] = deployment.deployed ? await Promise.all([this.store.leaseOf(experimentId), this.store.newestHeartbeat()]) : [null, null];
    return runnerStatusOf({ experimentId, continuation, lease, newestHeartbeatUtcMs: heartbeat, deployment, nowUtcMs: now });
  }
}
