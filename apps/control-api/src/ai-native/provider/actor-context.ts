/**
 * S8-B1 · `AI_NATIVE_ACTOR_CONTEXT` (DX-237, proposed CI-14): the scope-only
 * resolver an in-process adapter calls with the request's
 * `actor_context_ref` to pick the actor's own connection (H:1046-1048).
 *
 * Two kinds of ref: an attempt binding id (`acx_…`, written by the turn
 * worker before `startTurn`), live only while the attempt is not terminal and
 * its actor is still a member; and the transient context of one capability
 * read, registered for the duration of that bounded call only.
 *
 * What it never does: hold or return a PortalUser, a session cookie or a
 * credential; resolve a ref it did not mint; or keep a capability context
 * after its call returned.
 */

import { randomBytes } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";

import { TERMINAL_ATTEMPT_STATUSES } from "../session.store";
import type { AiNativeActorContext } from "./provider.contract";
import { AI_NATIVE_PROVIDER_STORE } from "./provider.tokens";
import type { AiNativeProviderStore } from "./provider.store";

export interface AiNativeActorContextResolver {
  resolve(actorContextRef: string): Promise<AiNativeActorContext | null>;
}

const BINDING_REF = /^acx_[a-z2-7]{20}$/;

@Injectable()
export class AiNativeActorContextService implements AiNativeActorContextResolver {
  private readonly transient = new Map<string, { workspaceId: string; actorUserId: string }>();

  constructor(@Inject(AI_NATIVE_PROVIDER_STORE) private readonly store: AiNativeProviderStore) {}

  async resolve(actorContextRef: string): Promise<AiNativeActorContext | null> {
    const capability = this.transient.get(actorContextRef);
    if (capability) {
      return {
        schema_version: "ai_native.actor_context.v1", actor_context_ref: actorContextRef, kind: "CAPABILITY_READ",
        workspace_id: capability.workspaceId, actor_user_id: capability.actorUserId, attempt_id: null, model_profile_ref: null, live: true,
      };
    }
    if (!BINDING_REF.test(actorContextRef)) return null;
    return this.store.withSystem(async (unit) => {
      const binding = await unit.provider.getBinding(actorContextRef);
      if (!binding) return null;
      const attempt = await unit.session.getAttempt(binding.attempt_id);
      const member = await unit.session.isMember(binding.workspace_id, binding.actor_user_id);
      return {
        schema_version: "ai_native.actor_context.v1", actor_context_ref: binding.binding_id, kind: "ATTEMPT",
        workspace_id: binding.workspace_id, actor_user_id: binding.actor_user_id, attempt_id: binding.attempt_id,
        model_profile_ref: binding.model_profile_ref, live: attempt !== null && !TERMINAL_ATTEMPT_STATUSES.has(attempt.status) && member,
      };
    });
  }

  /** Run one capability read with a transient actor context; the ref resolves only while `call` runs. */
  async withCapabilityContext<T>(workspaceId: string, actorUserId: string, call: (actorContextRef: string) => Promise<T>): Promise<T> {
    const ref = `actor_context:capability:${randomBytes(12).toString("hex")}`;
    this.transient.set(ref, { workspaceId, actorUserId });
    try {
      return await call(ref);
    } finally {
      this.transient.delete(ref);
    }
  }
}
