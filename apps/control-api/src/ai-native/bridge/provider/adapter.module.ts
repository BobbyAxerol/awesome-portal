import type { Provider } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import type { ControlApiConfig } from "../../../config";
import { CONTROL_API_CONFIG } from "../../../tokens";
import type { AgentBridgePort } from "../contract";
import { UnavailableBridge } from "../port";
import type { AiNativeActorContextResolver } from "../../provider/actor-context";
import type { AiNativeContentPullPort } from "../../provider/content-port";
import type { AiNativeConnectionResolver } from "../../provider/capability.service";
import { AI_NATIVE_ACTOR_CONTEXT, AI_NATIVE_CONTEXT_MATERIALIZER, AI_NATIVE_CONNECTION_RESOLVER,
  AI_NATIVE_PROVIDER_ADAPTER } from "../../provider/provider.tokens";
import { NativeProviderBridge, type ProviderAdapterOptions } from "./adapter";
import { ProviderConnections } from "./connections";
import { EncryptedProviderJournal } from "./journal";

const REGISTRY = Symbol("ANPI_PROVIDER_CONNECTIONS");
type Switches = Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_PROVIDER" | "FEATURE_AI_NATIVE_PROVIDER_ADAPTER" | "AI_NATIVE_PROVIDER_ADAPTER_MODE">;

/** Lazy server-only configuration. Flag OFF/test mode reads neither registry nor keys. */
export function configuredConnections(config: Switches, actors: AiNativeActorContextResolver,
  env: NodeJS.ProcessEnv = process.env): ProviderConnections | null {
  if (config.FEATURE_AI_NATIVE !== "true" || config.FEATURE_AI_NATIVE_PROVIDER !== "true"
    || config.FEATURE_AI_NATIVE_PROVIDER_ADAPTER !== "true" || config.AI_NATIVE_PROVIDER_ADAPTER_MODE !== "NATIVE") return null;
  const text = env.ANPI_PROVIDER_CONNECTIONS_JSON;
  if (!text) return null;
  try {
    if (Buffer.byteLength(text) > 131072) throw new Error("registry bound");
    return new ProviderConnections(JSON.parse(text), actors, {
      async apiKey(c) {
        const name = { openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY", deepseek: "DEEPSEEK_API_KEY" }[c.provider];
        return env[name]?.trim() || null;
      },
    });
  } catch { throw new Error("Invalid ANPI provider connection registry; values have been withheld."); }
}

/** Local, single-owner durability is opt-in; no filesystem/key read when the provider is OFF. */
export function configuredJournal(connections: ProviderConnections | null, env: NodeJS.ProcessEnv = process.env): EncryptedProviderJournal | undefined {
  if (!connections) return undefined;
  const directory = env.ANPI_PROVIDER_JOURNAL_DIRECTORY, keyFile = env.ANPI_PROVIDER_JOURNAL_KEY_FILE;
  if (!directory && !keyFile) return undefined;
  if (!directory || !keyFile) throw new Error("The private provider journal needs both directory and key-file configuration.");
  return new EncryptedProviderJournal(directory, keyFile);
}

export const AI_NATIVE_PROVIDER_ADAPTERS: Provider[] = [
  { provide: REGISTRY, useFactory: configuredConnections, inject: [CONTROL_API_CONFIG, AI_NATIVE_ACTOR_CONTEXT] },
  { provide: AI_NATIVE_CONNECTION_RESOLVER, useFactory: (connections: ProviderConnections | null): AiNativeConnectionResolver => ({
    connectionRefFor: async (scope) => connections?.connectionRefFor(scope) ?? null,
  }), inject: [REGISTRY] },
  { provide: AI_NATIVE_PROVIDER_ADAPTER,
    // Materializer -> capabilities -> bridge. Resolve only during a pull to avoid
    // a constructor cycle, including when the native feature is OFF.
    useFactory: (connections: ProviderConnections | null, moduleRef: ModuleRef): AgentBridgePort | null =>
      connections ? new NativeProviderBridge({ connections, journal: configuredJournal(connections), content: {
        materialize: (request, signal) => moduleRef.get<AiNativeContentPullPort>(AI_NATIVE_CONTEXT_MATERIALIZER, { strict: false }).materialize(request, signal),
      } }) : null,
    inject: [REGISTRY, ModuleRef] },
];

/** Same core as Nest. Standalone smoke has no authority to fabricate actor/content ports. */
export function createSmokeBridge(options?: ProviderAdapterOptions): AgentBridgePort {
  return options ? new NativeProviderBridge(options) : new UnavailableBridge();
}
