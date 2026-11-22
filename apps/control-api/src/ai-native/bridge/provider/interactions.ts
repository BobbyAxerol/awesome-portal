import { z } from "zod";
import type { InteractionResult, TurnHandle, UserInteractionV1 } from "../contract";
import { sha256Digest, canonicalJson } from "../../context/canonical";
import { AiNativeInteractionQuestionSchema } from "../../session.contract";
import { BridgeUserInteractionSchema } from "../../provider/bridge.schemas";
import { WireError, type Json } from "./wire";

/** A client-side control tool. It asks the gateway for context; it never runs a domain operation. */
export const ASK_USER_TOOL = "portal_ask_user";
const Input = z.object({
  kind: z.enum(["clarification", "suggestion"]), title: z.string().min(1).max(200),
  questions: z.array(AiNativeInteractionQuestionSchema).min(1).max(5),
}).strict();
export const askUserTool = {
  name: ASK_USER_TOOL,
  description: "Ask the session owner for clarification or a suggestion using a question card. Wait for the answer. CONTEXT_ONLY: no approval, permission, source change or compute is granted.",
  input_schema: {
    type: "object", additionalProperties: false, required: ["kind", "title", "questions"],
    properties: {
      kind: { type: "string", enum: ["clarification", "suggestion"] }, title: { type: "string", minLength: 1, maxLength: 200 },
      questions: { type: "array", minItems: 1, maxItems: 5, items: {
        type: "object", additionalProperties: false,
        required: ["id", "type", "options", "allow_free_text", "required"],
        properties: {
          id: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$" },
          type: { type: "string", enum: ["single_choice", "multi_choice", "free_text"] },
          prompt: { type: "string", maxLength: 500 }, allow_free_text: { type: "boolean" }, required: { type: "boolean" },
          options: { type: "array", maxItems: 8, items: {
            type: "object", additionalProperties: false, required: ["id", "label"],
            properties: { id: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$" },
              label: { type: "string", minLength: 1, maxLength: 120 }, description: { type: "string", maxLength: 300 } },
          } },
        },
      } },
    },
  },
};
const refuse = (): never => { throw new WireError("MALFORMED_TOOL_CALL"); };
export function interactionCard(input: Json, id: string, taskId: string): UserInteractionV1 {
  const parsed = Input.safeParse(input);
  if (!parsed.success) refuse();
  const value = parsed.data!;
  if (new Set(value.questions.map(q => q.id)).size !== value.questions.length
    || value.questions.some(q => new Set(q.options.map(o => o.id)).size !== q.options.length)) refuse();
  return BridgeUserInteractionSchema.parse({ ...value, schema_version: "ai_native.user_interaction.v1", interaction_id: id,
    task_id: taskId, revision: 1, status: "AWAITING_USER", effect: "CONTEXT_ONLY" }) as UserInteractionV1;
}
export function verifyInteractionResult(card: UserInteractionV1, handle: TurnHandle, actorRef: string, result: InteractionResult): void {
  if (result.interaction_id !== card.interaction_id || result.task_id !== card.task_id
    || result.turn_id !== handle.turnId || result.attempt_id !== handle.attemptId || result.actor_context_ref !== actorRef
    || result.expected_revision !== card.revision || result.request_key !== `${card.interaction_id}:${card.revision}`
    || result.effect !== "CONTEXT_ONLY") refuse();
  if (result.response.kind === "SKIPPED") {
    if (card.questions.some(q => q.required)) refuse();
    return;
  }
  const answers = result.response.answers;
  if (answers.length > card.questions.length || new Set(answers.map(a => a.question_id)).size !== answers.length) refuse();
  for (const answer of answers) {
    const question = card.questions.find(q => q.id === answer.question_id);
    if (!question || answer.option_ids.some(id => !question.options.some(o => o.id === id))
      || new Set(answer.option_ids).size !== answer.option_ids.length
      || (question.type === "single_choice" && answer.option_ids.length > 1)
      || (question.type === "free_text" && answer.option_ids.length > 0)
      || (answer.free_text !== null && !question.allow_free_text && question.type !== "free_text")) refuse();
  }
  if (card.questions.some(q => q.required && !answers.some(a => a.question_id === q.id))) refuse();
}
export const interactionResultDigest = (result: InteractionResult) => sha256Digest(result);
export const interactionResultContent = (result: InteractionResult) => canonicalJson({
  effect: "CONTEXT_ONLY", trust: "USER_TEXT", response: result.response,
});
