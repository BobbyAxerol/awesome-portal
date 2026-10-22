/**
 * AI Native ANX-01 wiring lists, spread into `AppModule.register` (additive
 * hunk). Registering them mounts the routes behind `FEATURE_AI_NATIVE`
 * (default off, 404 `AI_NATIVE_NOT_ENABLED`) and starts no worker, socket or
 * provider connection while the flag is off. The fixture bridge is selected
 * only by `FEATURE_AI_NATIVE_FIXTURE_BRIDGE`; otherwise every turn fails typed
 * with `PROVIDER_UNAVAILABLE` until a Bobby-owned provider adapter exists.
 *
 * NA-05: exactly one evidence reader is bound for `research.read_evidence`.
 * `FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` "true" binds the labelled
 * `FixtureEvidenceReader`; otherwise `ResearchEvidenceReader` reads the
 * Research Evidence Hub through the already-provided `ResearchEvidenceService`
 * (read-only), so a session never mixes REAL and FIXTURE evidence.
 */

import type { Provider, Type } from "@nestjs/common";

import type { ControlApiConfig } from "../config";
import { CONTROL_API_CONFIG } from "../tokens";
import { AiNativeEnabledGuard } from "./ai-native-enabled.guard";
import { AI_NATIVE_BRIDGE, AI_NATIVE_STORE } from "./ai-native.tokens";
import type { AgentBridgePort } from "./bridge/contract";
import { FixtureBridge } from "./bridge/fixture-bridge";
import { UnavailableBridge } from "./bridge/port";
import { AiNativeClock } from "./clock";
import { AI_NATIVE_EVIDENCE_READER, type AiNativeEvidenceReader, FixtureEvidenceReader, ResearchEvidenceReader } from "./context/evidence-reader";
import { AdmitAllRefAccess, AI_NATIVE_REF_ACCESS } from "./context/ref-access";
import { AiNativeEventsFanout } from "./events.fanout";
import { AgentGateway } from "./gateway/agent-gateway";
import { AiNativeToolExecutor } from "./gateway/tools";
import { AiNativeTurnWorker } from "./gateway/turn-worker";
import { AiNativeMessageService } from "./message.service";
import { AiNativeSessionController } from "./session.controller";
import { AiNativeSessionRepository } from "./session.repository";
import { AiNativeSessionService } from "./session.service";

export const AI_NATIVE_CONTROLLERS: Type<unknown>[] = [AiNativeSessionController];

export const AI_NATIVE_PROVIDERS: Provider[] = [
  AiNativeEnabledGuard,
  AiNativeClock,
  AiNativeEventsFanout,
  AiNativeSessionRepository,
  { provide: AI_NATIVE_STORE, useExisting: AiNativeSessionRepository },
  {
    provide: AI_NATIVE_BRIDGE,
    useFactory: (config: ControlApiConfig): AgentBridgePort =>
      config.FEATURE_AI_NATIVE === "true" && config.FEATURE_AI_NATIVE_FIXTURE_BRIDGE === "true"
        ? new FixtureBridge()
        : new UnavailableBridge(),
    inject: [CONTROL_API_CONFIG],
  },
  /* F2-07: ANX-01 resolves no pin against Research; a real resolver replaces this binding. */
  { provide: AI_NATIVE_REF_ACCESS, useClass: AdmitAllRefAccess },
  ResearchEvidenceReader,
  {
    provide: AI_NATIVE_EVIDENCE_READER,
    useFactory: (config: ControlApiConfig, research: ResearchEvidenceReader): AiNativeEvidenceReader =>
      config.FEATURE_AI_NATIVE_FIXTURE_EVIDENCE === "true" ? new FixtureEvidenceReader() : research,
    inject: [CONTROL_API_CONFIG, ResearchEvidenceReader],
  },
  AiNativeToolExecutor,
  AgentGateway,
  AiNativeTurnWorker,
  AiNativeSessionService,
  AiNativeMessageService,
];
