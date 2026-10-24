/**
 * S8-B1 · DI tokens of the provider consumer side (DX-234, DX-237, DX-244).
 * They name in-process ports, never a transport, a URL or a credential.
 *
 * Adapter registration (Q-20, proposed CI-09; Bobby's PR, not ours): his
 * adapter lives in `AN/bridge/provider/**` and exports
 * `AI_NATIVE_PROVIDER_ADAPTERS: Provider[]` binding `AI_NATIVE_PROVIDER_ADAPTER`
 * to his `AgentBridgePort`. The pre-agreed two-line additive hunk in
 * `AN/ai-native.module.ts` is:
 *
 *   import { AI_NATIVE_PROVIDER_ADAPTERS } from "./bridge/provider/adapter.module";
 *   ...AI_NATIVE_PROVIDER_ADAPTERS,            // inside AI_NATIVE_PROVIDERS
 *
 * With `FEATURE_AI_NATIVE_PROVIDER_ADAPTER` on, the `AI_NATIVE_BRIDGE`
 * factory injects the token `@Optional()`; nothing registered = the
 * UnavailableBridge and the capability absence `PROVIDER_ADAPTER_NOT_REGISTERED`.
 * S8 never creates a file under `AN/bridge/**`.
 */

/** Bobby's in-process `AgentBridgePort` (registered by his PR; optional). */
export const AI_NATIVE_PROVIDER_ADAPTER = Symbol("AI_NATIVE_PROVIDER_ADAPTER");
/** Scope-only resolver of an `actor_context_ref` (`acx_…` binding id or a capability-read context), proposed CI-14. */
export const AI_NATIVE_ACTOR_CONTEXT = Symbol("AI_NATIVE_ACTOR_CONTEXT");
/** S8-B2's content materializer pull port (proposed CI-13); bound by B2 in `AN/provider/materialize/**`. */
export const AI_NATIVE_CONTEXT_MATERIALIZER = Symbol("AI_NATIVE_CONTEXT_MATERIALIZER");
/** The provider persistence port (migration 155): PostgreSQL in the app, an in-memory fake in tests. */
export const AI_NATIVE_PROVIDER_STORE = Symbol("AI_NATIVE_PROVIDER_STORE");
/** The gateway's provider hooks (capability selection, binding, egress); absent → the S7 gateway path. */
export const AI_NATIVE_PROVIDER_GATEWAY = Symbol("AI_NATIVE_PROVIDER_GATEWAY");
/** The snapshot provider axis reader; absent → no `axes.provider`. */
export const AI_NATIVE_PROVIDER_AXIS = Symbol("AI_NATIVE_PROVIDER_AXIS");
/**
 * S11-C2 (BR-103 consumer prep, proposed CI-14): an optional resolver of the
 * actor's own `connection_ref` for a capability read made before any binding
 * exists. Bobby's adapter may bind it next to `AI_NATIVE_PROVIDER_ADAPTER`;
 * unbound (or answering null) → the capability read keeps `"default"` with
 * its transient actor context (S8-B1 DX-3). It returns a handle only, never a
 * secret, and the handle never reaches a browser.
 */
export const AI_NATIVE_CONNECTION_RESOLVER = Symbol("AI_NATIVE_CONNECTION_RESOLVER");
