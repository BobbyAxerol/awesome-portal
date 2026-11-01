/**
 * AI Native Loop — ActionDispatcher (01_IA §17.3, §19.1, §19.4).
 *
 * The one way a click becomes a command. Dispatch goes by `action_id` through
 * an allowlist; the button label is presentation. A header CTA and a card
 * button that open the same action reach the same handler here, with the same
 * preconditions.
 *
 * Rules kept here:
 *
 *  - **Allowlist.** Only the six ANX-01 action ids (API_AND_TOOL §4, with
 *    `turns.retry` of DX-52) map to a client call. Anything else — including a string a model produced — is
 *    rejected without a request.
 *  - **`enabled` is not a licence.** A disabled affordance is refused locally
 *    so the reader sees its reason, but an enabled one still goes to the server,
 *    which checks again.
 *  - **One command per click.** A second click while the first is pending is
 *    `locked`; the backend's idempotency key stays mandatory anyway. Keys are
 *    `crypto.randomUUID()` unless the caller retries the same command, in
 *    which case it passes the key it already used (ask by identity, never a
 *    blind new POST).
 *  - **Context revision fence.** The revision the action was offered at is
 *    compared with the current one when the answer arrives; an answer for an
 *    older revision is returned as `applied: false`, so the caller reloads
 *    instead of painting it over newer state (UXB-T009).
 *  - **Send kinds (S11-B2, BR-114).** `conversation.send` may carry the send
 *    kind the snapshot offered enabled as its `action_id`; the dispatch key,
 *    lock and affordance stay those of `conversation.send`.
 *  - **Never optimistic.** Nothing here marks APPROVED, REGISTERED, ADMITTED
 *    or EVIDENCE_AVAILABLE; the outcome is whatever the server answered.
 */

import { resolveNavigationTarget, type ComparePair, type NewRunBinding } from "../routes";
import { aiNativeApi, newClientKey } from "./aiNativeClient";
import { toAiNativeRefusal, type AiNativeRefusal } from "./aiNativeRefusal";
import type {
  ActionAffordance,
  ActionId,
  ContextPatchResult,
  ContextRef,
  InteractionAnswer,
  InteractionReplyResult,
  MessageSendActionId,
  SessionMode,
  TaskControl,
  TaskControlResult,
  TurnReceipt,
} from "./types";
import type { ReadLane } from "./types"; // S11-C4 (BR-34)

export type DispatchInput =
  | {
      action_id: "conversation.send";
      sessionId: string;
      text: string;
      mode: SessionMode;
      attachments?: ContextRef[];
      clientMessageId?: string;
      idempotencyKey?: string;
      /* S11-B2 (BR-114): the send kind the snapshot offered enabled (`state/sendAction.ts`); absent = a plain message (CHAT). */
      sendAction?: Exclude<MessageSendActionId, "conversation.send">;
    }
  | {
      action_id: "context.update";
      sessionId: string;
      pin?: ContextRef[];
      unpin?: ContextRef[];
      mode?: SessionMode;
      /* S11-C4 (BR-34, F5-30): the evidence lane, sent only when the server names a selected lane (readout on). */
      lane?: ReadLane;
    }
  | { action_id: "tasks.control"; taskId: string; control: TaskControl; note?: string; idempotencyKey?: string }
  | {
      action_id: "interactions.reply";
      interactionId: string;
      revision: number;
      answers?: InteractionAnswer[];
      skipped?: boolean;
      idempotencyKey?: string;
    }
  | {
      action_id: "navigation.resolve";
      targetKey: string;
      ref: string | null;
      /* S12-P4A: history state the target screen reads (a decision or experiment in focus, the return context); never in the URL. */
      state?: unknown;
      /* S12-P4A (QF-03-18, QF-04-21): the registered version `new_run` binds New Run to. */
      binding?: NewRunBinding | null;
      /* S12-P4A (QF-05-05): the alpha and two runs `research_compare` opens. */
      pair?: ComparePair | null;
    }
  /* `Retry turn` (spec 01 §5, DX-52): its own action, answered by a new attempt
     of the failed or stopped agent turn (DX-30) — never the text as a new message. */
  | { action_id: "turns.retry"; turnId: string; idempotencyKey?: string };

interface ResultOf {
  "conversation.send": TurnReceipt;
  "context.update": ContextPatchResult;
  "tasks.control": TaskControlResult;
  "interactions.reply": InteractionReplyResult;
  "navigation.resolve": { path: string };
  "turns.retry": TurnReceipt;
}

export type RejectReason =
  | "NOT_ALLOWLISTED"
  | "ACTION_MISMATCH"
  | "AFFORDANCE_DISABLED"
  | "TARGET_NOT_ALLOWLISTED";

export type DispatchOutcome<T> =
  | { kind: "ok"; value: T; applied: boolean; idempotencyKey: string | null }
  | { kind: "refused"; refusal: AiNativeRefusal; idempotencyKey: string | null }
  | { kind: "conflict"; refusal: AiNativeRefusal }
  | { kind: "locked" }
  | { kind: "rejected"; reason: RejectReason; reasonCode: string | null };

export interface DispatcherDeps {
  api?: Pick<typeof aiNativeApi, "sendMessage" | "retryTurn" | "patchContext" | "controlTask" | "replyInteraction">;
  /** S12-P4A: the history state travels with the path (never in the URL). */
  navigate: (path: string, state?: unknown) => void;
  /** The session's current context revision, or null when no snapshot is held. */
  currentContextRevision: () => number | null;
  newKey?: () => string;
}

/** The ANX-01 allowlist (API_AND_TOOL §4, DX-52). Later phases append. */
export const ACTION_ALLOWLIST: readonly ActionId[] = [
  "conversation.send",
  "context.update",
  "tasks.control",
  "interactions.reply",
  "navigation.resolve",
  "turns.retry",
] as const;

function targetOf(input: DispatchInput): string {
  switch (input.action_id) {
    case "conversation.send":
    case "context.update":
      return input.sessionId;
    case "tasks.control":
      return input.taskId;
    case "interactions.reply":
      return input.interactionId;
    case "navigation.resolve":
      return input.targetKey;
    case "turns.retry":
      return input.turnId;
  }
}

export interface ActionDispatcher {
  dispatch: <I extends DispatchInput>(
    affordance: ActionAffordance | null,
    input: I,
    contextRevision?: number | null,
  ) => Promise<DispatchOutcome<ResultOf[I["action_id"]]>>;
  isPending: (actionId: ActionId, target: string) => boolean;
}

export function createActionDispatcher(deps: DispatcherDeps): ActionDispatcher {
  const api = deps.api ?? aiNativeApi;
  const newKey = deps.newKey ?? newClientKey;
  const pending = new Set<string>();
  /* S12-P27 (F52): a context write answers with the new revision, and the snapshot re-read lands after that answer. Until it does, the
     next action of the session starts from the answered revision; the stale one is refused as if another view had moved the context. */
  const answeredRevision = new Map<string, number>();
  const known = (input: DispatchInput, revision: number | null): number | null => {
    const answered = input.action_id === "conversation.send" || input.action_id === "context.update" ? answeredRevision.get(input.sessionId) : undefined;
    return answered === undefined ? revision : Math.max(revision ?? answered, answered);
  };

  async function run(input: DispatchInput, revisionAtDispatch: number | null, key: string): Promise<unknown> {
    switch (input.action_id) {
      case "conversation.send":
        return api.sendMessage(input.sessionId, {
          client_message_id: input.clientMessageId ?? newKey(),
          idempotency_key: key,
          text: input.text,
          mode: input.mode,
          ...(input.attachments && input.attachments.length > 0 ? { attachments: input.attachments } : {}),
          context_revision: revisionAtDispatch ?? 0,
          ...(input.sendAction ? { action_id: input.sendAction } : {}), // S11-B2 (BR-114)
        });
      case "context.update":
        return api.patchContext(input.sessionId, {
          expected_revision: revisionAtDispatch ?? 0,
          ...(input.pin ? { pin: input.pin } : {}),
          ...(input.unpin ? { unpin: input.unpin } : {}),
          ...(input.mode ? { mode: input.mode } : {}),
          ...(input.lane ? { lane: input.lane } : {}), // S11-C4 (BR-34)
        });
      case "tasks.control":
        return api.controlTask(input.taskId, {
          control: input.control,
          idempotency_key: key,
          ...(input.note ? { note: input.note } : {}),
        });
      case "interactions.reply":
        return api.replyInteraction(input.interactionId, {
          revision: input.revision,
          skipped: input.skipped === true,
          ...(input.skipped ? {} : { answers: input.answers ?? [] }),
          idempotency_key: key,
        });
      case "navigation.resolve":
        return null;
      case "turns.retry":
        return api.retryTurn(input.turnId, { idempotency_key: key });
    }
  }

  async function dispatch(
    affordance: ActionAffordance | null,
    input: DispatchInput,
    contextRevision?: number | null,
  ): Promise<DispatchOutcome<unknown>> {
    if (!ACTION_ALLOWLIST.includes(input.action_id)) {
      return { kind: "rejected", reason: "NOT_ALLOWLISTED", reasonCode: null };
    }
    if (affordance !== null) {
      if (affordance.action_id !== input.action_id) {
        return { kind: "rejected", reason: "ACTION_MISMATCH", reasonCode: null };
      }
      if (!affordance.enabled) {
        return { kind: "rejected", reason: "AFFORDANCE_DISABLED", reasonCode: affordance.reason_code };
      }
    }

    if (input.action_id === "navigation.resolve") {
      /* S12-P4A: an affordance published for another target never opens this one. */
      if (affordance !== null && affordance.navigation_target && affordance.navigation_target.target_key !== input.targetKey) {
        return { kind: "rejected", reason: "ACTION_MISMATCH", reasonCode: null };
      }
      const path = resolveNavigationTarget(input.targetKey, input.ref, input.binding ?? null, input.pair ?? null);
      if (path === null) return { kind: "rejected", reason: "TARGET_NOT_ALLOWLISTED", reasonCode: null };
      if (input.state === undefined) deps.navigate(path);
      else deps.navigate(path, input.state);
      return { kind: "ok", value: { path }, applied: true, idempotencyKey: null };
    }

    const lock = `${input.action_id}|${targetOf(input)}`;
    if (pending.has(lock)) return { kind: "locked" };
    pending.add(lock);

    const revisionAtDispatch = known(input, contextRevision ?? affordance?.context_revision ?? deps.currentContextRevision());
    /* context.update is fenced by its expected revision, not by a key. */
    const key =
      input.action_id === "context.update" ? null : ("idempotencyKey" in input && input.idempotencyKey) || newKey();
    try {
      const value = await run(input, revisionAtDispatch, key ?? "");
      const now = known(input, deps.currentContextRevision());
      /* The answer belongs to the revision the action was offered at. If the
         session moved meanwhile (another tab, an event), do not apply it. */
      const applied = now === null || revisionAtDispatch === null || now === revisionAtDispatch;
      if (input.action_id === "context.update") {
        const answered = (value as { context_revision?: unknown } | null)?.context_revision;
        if (typeof answered === "number") answeredRevision.set(input.sessionId, answered);
      }
      return { kind: "ok", value, applied, idempotencyKey: key };
    } catch (error) {
      const refusal = toAiNativeRefusal(error);
      if (refusal.conflict !== null) return { kind: "conflict", refusal };
      /* The key travels back so a retry of THIS command reuses it. */
      return { kind: "refused", refusal, idempotencyKey: key };
    } finally {
      pending.delete(lock);
    }
  }

  return {
    isPending: (actionId, target) => pending.has(`${actionId}|${target}`),
    /* One implementation; the public signature narrows the result by action id. */
    dispatch: dispatch as ActionDispatcher["dispatch"],
  };
}

/** The affordance for `actionId` (optionally on one target), if the snapshot offers it. */
export function findAffordance(
  actions: readonly ActionAffordance[] | null | undefined,
  actionId: ActionId,
  targetRef?: string | null,
): ActionAffordance | null {
  if (!actions) return null;
  return (
    actions.find(
      (action) => action.action_id === actionId && (targetRef === undefined || action.target_ref === targetRef),
    ) ?? null
  );
}
