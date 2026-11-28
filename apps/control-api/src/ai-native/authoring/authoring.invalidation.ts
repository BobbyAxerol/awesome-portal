/**
 * S4-B2 · `snapshot.invalidated` (`AUTHORING_CHANGED`) after a committed
 * preview, validation or registration that names a session (DX-127; the same
 * event the S4-B1 drafts service appends, `drafts.service.ts:522-541`).
 *
 * A separate provider so the preview / validation / registration services,
 * which S4-B1 reads through its lookup ports, never depend on
 * `AiNativeDraftsService` (no constructor cycle).
 *
 * What it never does: fail the write it follows (best effort, the next
 * snapshot read is correct anyway), append to another actor's session, or
 * invent a new event type.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import { AI_NATIVE_STORE } from "../ai-native.tokens";
import { AiNativeClock } from "../clock";
import { AiNativeEventsFanout } from "../events.fanout";
import { toPublicEvent } from "../projection";
import type { AiNativeStore } from "../session.store";

@Injectable()
export class AiNativeAuthoringInvalidation {
  constructor(
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(AI_NATIVE_STORE) private readonly sessions: AiNativeStore | null = null,
    @Optional() @Inject(AiNativeEventsFanout) private readonly fanout: AiNativeEventsFanout | null = null,
  ) {}

  async invalidate(actor: { actorUserId: string; workspaceId: string }, sessionId: string): Promise<number | null> {
    if (!this.sessions) return null;
    try {
      const outcome = await this.sessions.withActor({ actorUserId: actor.actorUserId, workspaceId: actor.workspaceId }, "write", async (tx) => {
        const session = await tx.lockSession(sessionId);
        if (!session || session.owner_user_id !== actor.actorUserId || session.workspace_id !== actor.workspaceId) return null;
        const revision = session.snapshot_revision + 1;
        const appended = await tx.appendEvents(sessionId, [{
          task_id: null, turn_id: null, attempt_id: null, type: "snapshot.invalidated",
          payload: { snapshot_revision: revision, reason_code: "AUTHORING_CHANGED" },
        }], this.clock.now());
        return { revision, events: appended.map(toPublicEvent) };
      });
      if (!outcome) return null;
      this.fanout?.publish(sessionId, outcome.events);
      return outcome.revision;
    } catch {
      return null;
    }
  }
}
