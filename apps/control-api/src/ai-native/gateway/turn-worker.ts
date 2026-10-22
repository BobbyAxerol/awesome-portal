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

import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import type { AiNativeStore } from "../session.store";
import { AgentGateway } from "./agent-gateway";

export const AI_NATIVE_OUTBOX_LEASE_MS = 120_000;
export const AI_NATIVE_OUTBOX_SWEEP_MS = 5_000;
const CLAIM_BATCH = 4;

@Injectable()
export class AiNativeTurnWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger("AiNativeTurnWorker");
  private running: Promise<number> | null = null;
  private again = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(AI_NATIVE_STORE) private readonly store: AiNativeStore,
    @Inject(AgentGateway) private readonly gateway: AgentGateway,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE">,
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

  /** Fire-and-forget drain after a write commits. */
  kick(): void {
    void this.drain().catch((error) => this.logger.error(error));
  }

  /** Drain until no claimable row remains; concurrent callers share one pass. */
  drain(): Promise<number> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      let processed = 0;
      try {
        do {
          this.again = false;
          for (;;) {
            const now = this.clock.now();
            const claimed = await this.store.withSystem((tx) => tx.claimOutbox(CLAIM_BATCH, now - AI_NATIVE_OUTBOX_LEASE_MS, now));
            if (claimed.length === 0) break;
            for (const row of claimed) {
              await this.gateway.process(row);
              await this.store.withSystem((tx) => tx.ackOutbox(row.outbox_id, this.clock.now()));
              processed += 1;
            }
          }
        } while (this.again);
      } finally {
        this.running = null;
      }
      return processed;
    })();
    return this.running;
  }
}
