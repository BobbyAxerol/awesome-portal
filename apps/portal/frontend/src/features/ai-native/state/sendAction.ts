/**
 * S11-B2 (BR-114) · which send action a composer Send carries.
 *
 * The screen a message is written on names the kind of request it is: 02
 * Write indicator asks for an analysis, 03 Refine candidate for authoring
 * help, 04 Verify with QuantBT for an experiment. The browser passes that
 * `action_id` only while the snapshot offers the matching affordance enabled
 * (the server publishes it with context v1 and refuses a kind whose flags are
 * off); otherwise the Send is the plain conversation message it always was.
 *
 * What this file never does: invent an action the server did not list, treat
 * `enabled` as a licence (the server checks again on send), or choose a kind
 * from the message text.
 */

import { AI_NATIVE_REFINE, AI_NATIVE_VERIFY, AI_NATIVE_WRITE } from "../routes";
import type { ActionAffordance, MessageSendActionId } from "../api/types";

/** The send kinds a screen may ask for (never `conversation.send`, the default that needs no `action_id`). */
export type ScreenSendAction = Exclude<MessageSendActionId, "conversation.send">;

const SCREEN_ACTIONS: ReadonlyArray<readonly [string, ScreenSendAction]> = [
  [AI_NATIVE_WRITE, "analysis.request"],
  [AI_NATIVE_REFINE, "authoring.request"],
  [AI_NATIVE_VERIFY, "experiment.request"],
];

/** The send kind of the screen at `pathname` (cold entry or bound to a session), or null on 00 / 01 / 05 / 06. */
export function screenSendAction(pathname: string): ScreenSendAction | null {
  for (const [root, action] of SCREEN_ACTIONS) {
    if (pathname === root || pathname.startsWith(`${root}/`)) return action;
  }
  return null;
}

/**
 * The `action_id` a Send carries: the screen's kind when the snapshot lists
 * its affordance enabled, else null (a plain message). Matched as a string so
 * an affordance id this client's types do not name yet reads as not offered.
 */
export function offeredSendAction(actions: readonly ActionAffordance[] | null | undefined, action: ScreenSendAction | null): ScreenSendAction | null {
  if (action === null || !actions) return null;
  const listed = actions.find((row) => (row.action_id as string) === action);
  return listed?.enabled === true ? action : null;
}
