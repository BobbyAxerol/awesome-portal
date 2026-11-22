/**
 * S6-B2 · the one synchronous dispatch of a user request (lead answer Q-02),
 * shared by approve (route 6), retry dispatch (route 9) and `Run the rest`
 * (route 12) so the timeout logic exists once.
 *
 * It awaits `AI_NATIVE_DISPATCHER.start(...)` inside the request, bounded by
 * `AI_NATIVE_DISPATCH_TIMEOUT_MS`; the signal aborts at the deadline and in
 * `finally`, so the dispatcher never uses `user` after this call returns. A
 * dispatcher that rejects is `SETTLED · DISPATCHER_FAILED`; a late settlement
 * after the deadline is ignored here (the dispatcher writes it under its own
 * fencing token).
 *
 * What it never does: keep the PortalUser, retry, or start a second dispatch.
 */

import type { PortalUser } from "../../../domain";
import type { AiNativeClock } from "../../clock";
import type { AiNativeDispatchRequestOutcome } from "../experiments.contract";
import type { AiNativeDispatcher } from "../experiments.ports";
import type { AiNativeAuthorityBinding } from "../../authority/session-authority"; // W2A

export interface DispatchWithinRequest {
  user: PortalUser;
  actor: { actorUserId: string; workspaceId: string };
  commandId: string;
  requestId: string;
  /** The fencing token of the lease the caller's transaction took. */
  fencingToken: number;
  timeoutMs: number;
  /** W2A (A3-E §2): the work's own binding (the runner's DURABLE_GRANT); absent for a person's request. */
  authorityBinding?: AiNativeAuthorityBinding;
}

export async function dispatchWithinRequest(dispatcher: AiNativeDispatcher, clock: AiNativeClock, input: DispatchWithinRequest)
  : Promise<{ outcome: AiNativeDispatchRequestOutcome; reason_code: string | null }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"TIMED_OUT">((resolve) => {
    timer = setTimeout(() => resolve("TIMED_OUT"), input.timeoutMs);
  });
  try {
    const started = dispatcher.start(input.commandId, input.user, input.requestId, {
      actor: input.actor, fencingToken: input.fencingToken, deadlineUtcMs: clock.now() + input.timeoutMs, signal: controller.signal,
      ...(input.authorityBinding ? { authorityBinding: input.authorityBinding } : {}), // W2A
    });
    started.catch(() => undefined);
    const settled = await Promise.race([started.then((value) => value, () => ({ outcome: "SETTLED" as const, reason_code: "DISPATCHER_FAILED" })), deadline]);
    if (settled === "TIMED_OUT") return { outcome: "TIMED_OUT", reason_code: "DISPATCH_TIMEOUT" };
    return settled;
  } finally {
    if (timer) clearTimeout(timer);
    controller.abort();
  }
}
