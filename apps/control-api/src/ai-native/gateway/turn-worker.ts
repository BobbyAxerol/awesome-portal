/**
 * AiNativeTurnWorker: claims `ai_native.outbox` rows and hands each to the
 * gateway (send → TURN_START, interaction reply → TURN_CONTINUE_INTERACTION).
 *
 * A write route only commits its outbox row and kicks this worker; the model
 * exchange never runs inside a request transaction. Claims are leased: a row
 * whose run crashed is reclaimed after the lease and the gateway resumes from
 * the persisted bridge cursor. The worker never retries in a tight loop,
 * never runs when `FEATURE_AI_NATIVE` is off, and keeps no state that is not
 * in PostgreSQL.
 */

import { Inject, Injectable, Logger, Optional, type BeforeApplicationShutdown, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { AiNativeRuntimeSwitch } from "../runtime-switch";
import { AI_NATIVE_OPS_METRICS } from "../metrics/ops-metrics"; // S11-C3 (BR-108)
import type { AiNativeStore } from "../session.store";
import { AgentGateway } from "./agent-gateway";
import { AiNativeInteractionExpiry } from "./interaction-expiry"; // S11-K2 (A: 5.5)

export const AI_NATIVE_OUTBOX_LEASE_MS = 120_000;
export const AI_NATIVE_OUTBOX_SWEEP_MS = 5_000;
/** Rows claimed per pass; S9-F12 (F12-L1-01): also the most rows one process holds, so the cap of turns in flight. */
const CLAIM_BATCH = 4;
/**
 * A3-E (A3 §11.5, F12): how long a planned shutdown waits for the turns in flight to reach their next durable boundary. Docker
 * stops with 10 s before SIGKILL; a turn still open after this keeps its claim and the next process resumes it from the persisted
 * bridge cursor after the lease (an unplanned crash takes the same path), so nothing is acked early and nothing is replayed twice.
 */
export const AI_NATIVE_TURN_DRAIN_MS = 6_000;

@Injectable()
export class AiNativeTurnWorker implements OnApplicationBootstrap, OnModuleDestroy, BeforeApplicationShutdown {
  private readonly logger = new Logger("AiNativeTurnWorker");
  private running: Promise<number> | null = null;
  private again = false;
  /** S9-F12 (F12-L1-01): wakes the running pass when a write kicks the worker; null between passes. */
  private wake: (() => void) | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** A3-E (F12): set by a planned shutdown; no row is claimed after it. */
  private closing = false;

  constructor(
    @Inject(AI_NATIVE_STORE) private readonly store: AiNativeStore,
    @Inject(AgentGateway) private readonly gateway: AgentGateway,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE">,
    /* S11-K2 (A: 5.5): the question card expiry sweep, run once per pass on this existing tick; absent → no sweep (old wirings byte for byte). */
    @Optional() @Inject(AiNativeInteractionExpiry) private readonly expiry: Pick<AiNativeInteractionExpiry, "sweep"> | null = null,
    /* S12-P10 (DX-344): the runtime off switch; while off no pass runs (nothing claimed, nothing swept). */
    @Optional() @Inject(AiNativeRuntimeSwitch) private readonly runtime: Pick<AiNativeRuntimeSwitch, "off"> | null = null,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.FEATURE_AI_NATIVE !== "true") return;
    this.timer = setInterval(() => this.kick(), AI_NATIVE_OUTBOX_SWEEP_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * A3-E (A3 §11.5, F12): planned drain. Stop claiming, then wait up to `drainMs` for the pass in flight (its held rows finish and are
   * acked as usual). Returns whether it drained; false = turns still open, left claimed for the next process (never acked here).
   */
  async beforeApplicationShutdown(): Promise<void> {
    await this.drainForShutdown(AI_NATIVE_TURN_DRAIN_MS);
  }

  /** A3-E (F12): the drain itself, with its bound (tests pass a short one). */
  async drainForShutdown(drainMs: number): Promise<boolean> {
    this.closing = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const running = this.running;
    if (!running) return true;
    let timer: NodeJS.Timeout | undefined;
    const bounded = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), drainMs); });
    try {
      return await Promise.race([running.then(() => true, () => true), bounded]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Fire-and-forget drain after a write commits. */
  kick(): void {
    void this.drain().catch((error) => this.logger.error(error));
  }

  /** Drain until no claimable row remains; concurrent callers share one pass. */
  drain(): Promise<number> {
    if (this.runtime?.off() || this.closing) return Promise.resolve(0);
    if (this.running) {
      this.again = true;
      this.wake?.(); // S9-F12 (F12-L1-01): a send that commits while turns run is claimed at once, not after them.
      return this.running;
    }
    this.running = (async () => {
      try {
        if (this.expiry) await this.expiry.sweep(this.clock.now()); // S11-K2 (A: 5.5): never throws; only wirings that bind the sweep read the clock here
        return await this.pump(); // S9-F12 (F12-L1-01)
      } finally {
        this.running = null;
        this.wake = null;
      }
    })();
    return this.running;
  }

  /**
   * S9-F12 (F12-L1-01, FINDING-L1-01): at most `CLAIM_BATCH` rows are held at
   * once (so at most that many turns in flight per process); every free slot
   * is claimed again as soon as a row settles or a write kicks the worker.
   * Rows of one session run serially in claim order on one lane; lanes of
   * different sessions run concurrently; each row is acked after its own
   * turn. A row this pass already holds is never processed twice (its lease
   * renewed by a re-claim is ignored). A failed row stops its own lane (it and
   * the rest of that lane stay unacked for the lease), no new row is claimed,
   * the other lanes finish, then the drain rejects as before. No executor, no
   * timer: the loop waits only on its own lanes and on `kick`.
   */
  private async pump(): Promise<number> {
    const lanes = new Map<string, Promise<void>>();
    const held = new Set<string>();
    let processed = 0;
    const outcome: { failure: { error: unknown } | null } = { failure: null };
    let changed!: Promise<void>;
    let signal!: () => void;
    const arm = () => {
      changed = new Promise<void>((resolve) => { signal = resolve; });
      this.wake = () => signal();
    };
    arm();
    for (;;) {
      this.again = false;
      if (outcome.failure === null && held.size < CLAIM_BATCH && !this.closing /* A3-E (F12): a planned drain claims nothing new */) {
        const now = this.clock.now();
        const claimed = await this.store.withSystem((tx) => tx.claimOutbox(CLAIM_BATCH - held.size, now - AI_NATIVE_OUTBOX_LEASE_MS, now));
        for (const row of claimed) {
          if (held.has(row.outbox_id)) continue;
          held.add(row.outbox_id);
          if (now >= row.created_at) AI_NATIVE_OPS_METRICS.observe("queue_wait_ms", now - row.created_at, { queue: "TURN" }); // S11-C3 (BR-108)
          const lane = (lanes.get(row.session_id) ?? Promise.resolve()).then(async () => {
            await this.gateway.process(row);
            await this.store.withSystem((tx) => tx.ackOutbox(row.outbox_id, this.clock.now()));
            processed += 1;
          });
          lanes.set(row.session_id, lane);
          void lane.then(() => undefined, (error: unknown) => { outcome.failure ??= { error }; }).finally(() => {
            held.delete(row.outbox_id);
            if (lanes.get(row.session_id) === lane) lanes.delete(row.session_id);
            signal();
          });
        }
      }
      if (held.size === 0) {
        if (outcome.failure !== null) throw outcome.failure.error;
        if (!this.again) return processed;
        continue;
      }
      await changed;
      arm();
    }
  }
}
