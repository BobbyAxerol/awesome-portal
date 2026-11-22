import { describe, expect, it } from "vitest";
import { AiNativeCapabilityService } from "../src/ai-native/provider/capability.service";
import type { AiNativeActorContextService } from "../src/ai-native/provider/actor-context";
import type { AiNativeProviderStore } from "../src/ai-native/provider/provider.store";
import { ProviderTestAdapter } from "../src/ai-native/provider/conformance/test-adapter";

describe("ANPI-P6 shared invalidation failure", () => {
  it("R04/S01: an unreadable invalidation key never reuses a cached permission when two reads have the same clock", async () => {
    let revoked = false;
    const adapter = new ProviderTestAdapter(() => []), original = adapter.getCapabilities.bind(adapter);
    adapter.getCapabilities = async query => {
      const caps = await original(query);
      return revoked ? { ...caps, connections: caps.connections.map(c => ({ ...c, state: "REVOKED" as const })) } : caps;
    };
    const actors = { withCapabilityContext: async <T>(_workspace: string, _actor: string, fn: (ref: string) => Promise<T>) => fn("acx_p6") };
    const store = { withSystem: async () => { throw new Error("scripted invalidation database read unavailable"); } };
    const service = new AiNativeCapabilityService(adapter, actors as unknown as AiNativeActorContextService,
      { now: () => 1000 }, { FEATURE_AI_NATIVE_PROVIDER: "true", AI_NATIVE_EGRESS_POLICY: "",
        AI_NATIVE_DEFAULT_MODEL_PROFILE: "", AI_NATIVE_CAPABILITY_TTL_MS: 60000 }, store as unknown as AiNativeProviderStore);
    expect((await service.read("ws_p6", "usr_p6")).absence).toBeNull(); revoked = true;
    expect((await service.read("ws_p6", "usr_p6")).absence).toBe("PROVIDER_NOT_CONNECTED");
    expect(adapter.capabilityQueries).toHaveLength(2);
  });
});
