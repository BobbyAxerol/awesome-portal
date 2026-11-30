/** DI tokens of the AI Native module. They name ports, never a transport or a credential. */

/** The persistence port (`AiNativeStore`): PostgreSQL in the app, an in-memory fake in tests. */
export const AI_NATIVE_STORE = Symbol("AI_NATIVE_STORE");
/** The provider bridge port (`AgentBridgePort`): fixture bridge (dev flag) or the unavailable bridge. */
export const AI_NATIVE_BRIDGE = Symbol("AI_NATIVE_BRIDGE");
