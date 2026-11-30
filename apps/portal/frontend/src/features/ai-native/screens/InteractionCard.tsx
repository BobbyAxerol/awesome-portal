/**
 * AI Native Loop — question / suggestion card (handoff §10.2, DX-23).
 *
 * Renders an `ai_native.user_interaction.v1` as the Portal's own component:
 * options by stable id, free text where the question allows it, and Skip when
 * no question is required. The reply is `{ question_id, option_ids[],
 * free_text }` per answered question, or `skipped: true` with no answers.
 *
 * What a reply never does: grant compute or approval (effect CONTEXT_ONLY).
 * A reply from a stale tab gets 409 SUPERSEDED, which the store turns into a
 * reload notice; this card keeps what the reader chose.
 *
 * The card stays where it was asked and keeps its state after the answer
 * (B1); its options are then disabled with an inline reason linked by
 * `aria-describedby` — `answered · <labels>`, `skipped` or `replaced by a
 * newer question` (B7). A question with no prompt shows no prompt line
 * rather than repeating the title (DX-49).
 */

import { useId, useState } from "react";

import { ActionButton } from "../shell/ActionButton";
import type { AiNativeRefusal } from "../api/aiNativeRefusal";
import type { ActionAffordance, Interaction, InteractionAnswer, InteractionQuestion as InteractionQuestionView } from "../api/types";
// S12-P4B (QF-SH-13): the card's own cancel, through the conversation store (same reply affordance, idempotency key, CSRF).
import { iso } from "../../../research/utcMinute";
import { useConversation } from "../state/ConversationStore";
import { CANCEL_QUESTION_CONFIRM, CANCEL_QUESTION_DOES, CANCELLED_LABEL } from "../state/taskControls";

interface Choice {
  optionIds: string[];
  freeText: string;
}

/** The answers to send, or a reason in words why they cannot be sent yet. */
export function buildAnswers(
  questions: readonly InteractionQuestionView[],
  choices: Record<string, Choice>,
): { answers: InteractionAnswer[]; missing: string | null } {
  const answers: InteractionAnswer[] = [];
  for (const question of questions) {
    const choice = choices[question.id] ?? { optionIds: [], freeText: "" };
    const text = choice.freeText.trim();
    const answered = choice.optionIds.length > 0 || text.length > 0;
    if (!answered) {
      if (question.required) return { answers: [], missing: "answer every required question" };
      continue;
    }
    answers.push({ question_id: question.id, option_ids: choice.optionIds, free_text: text.length > 0 ? text : null });
  }
  if (answers.length === 0) return { answers, missing: "pick an option or write an answer" };
  return { answers, missing: null };
}

/**
 * Why a closed card's options are disabled, in words (B7): the recorded
 * answer's option labels when this view holds them (the server's copy, else
 * the reader's own choice), otherwise the typed fact that it was answered.
 */
/** S11-K2 (A: 5.5): the label of a card that expired with no answer. */
export const EXPIRED_LABEL = "Expired · no answer in time";

/** S11-K2 (A: 5.5): matched as a string so the type compiles before and after the generated union gains EXPIRED. */
export function isExpired(interaction: Pick<Interaction, "status">): boolean {
  return (interaction.status as string) === "EXPIRED";
}

export function closedReason(interaction: Interaction, chosen: Record<string, readonly string[]>): string {
  if (interaction.status === "SKIPPED") return "skipped";
  // S12-P4B (QF-SH-13): the person cancelled the card; the server recorded no answer, ran no default and stopped the task.
  if (interaction.status === "CANCELLED") {
    const at = interaction.cancellation?.cancelled_at_utc_ms;
    return at !== undefined ? `${CANCELLED_LABEL} · ${iso(at)}` : CANCELLED_LABEL;
  }
  if (interaction.status === "SUPERSEDED") return "replaced by a newer question";
  // S11-K2 (A: 5.5): the server closed the card with no answer (AI_NATIVE_INTERACTION_TTL_MS); nothing was recorded or granted.
  if ((interaction.status as string) === "EXPIRED") return EXPIRED_LABEL;
  const labels: string[] = [];
  for (const question of interaction.questions) {
    const recorded = interaction.answers?.find((answer) => answer.question_id === question.id);
    const ids = recorded ? recorded.option_ids : chosen[question.id] ?? [];
    for (const id of ids) {
      const option = question.options.find((item) => item.id === id);
      if (option) labels.push(option.label);
    }
    if (recorded?.free_text) labels.push(`"${recorded.free_text}"`);
  }
  return labels.length > 0 ? `answered · ${labels.join(" · ")}` : "answered · the recorded choice is not in this view";
}

export function InteractionCard({
  interaction,
  affordance,
  onReply,
  onCancel,
  cancelRefusal = null,
  cancelPending = false,
}: {
  interaction: Interaction;
  affordance: ActionAffordance | null;
  onReply: (answers: InteractionAnswer[] | null) => Promise<unknown>;
  /** S12-P4B (QF-SH-13): cancel this open card (offered exactly when the reply is); absent = no cancel on this surface. */
  onCancel?: () => Promise<unknown>;
  /** S12-P4B: the server's refusal of a cancel (expired, superseded) or the browser's, shown as a typed reason. */
  cancelRefusal?: AiNativeRefusal | null;
  cancelPending?: boolean;
}) {
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [pending, setPending] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false); // S12-P4B
  const groupId = useId();
  const closedId = useId();
  const open = interaction.status === "AWAITING_USER";
  const closed = open
    ? null
    : closedReason(
        interaction,
        Object.fromEntries(Object.entries(choices).map(([questionId, choice]) => [questionId, choice.optionIds])),
      );
  const { answers, missing } = buildAnswers(interaction.questions, choices);
  const anyRequired = interaction.questions.some((question) => question.required);

  const choose = (question: InteractionQuestionView, optionId: string) => {
    setChoices((current) => {
      const prior = current[question.id] ?? { optionIds: [], freeText: "" };
      const optionIds =
        question.type === "multi_choice"
          ? prior.optionIds.includes(optionId)
            ? prior.optionIds.filter((id) => id !== optionId)
            : [...prior.optionIds, optionId]
          : [optionId];
      return { ...current, [question.id]: { ...prior, optionIds } };
    });
  };

  const submit = async (value: InteractionAnswer[] | null) => {
    setPending(true);
    try {
      await onReply(value);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="an-acard" data-interaction={interaction.interaction_id}>
      <div className="ah">
        <span className="an-chip teal">{interaction.kind}</span>
        <span className="t">{interaction.title}</span>
        <span className={`an-chip ${open ? "gold" : ""}`}>{interaction.status}</span>
      </div>
      <div className="ab">
        {interaction.questions.map((question, index) => {
          const choice = choices[question.id] ?? { optionIds: [], freeText: "" };
          const labelId = `${groupId}-q${index}`;
          return (
            <div key={question.id} className="an-question">
              {question.prompt ? (
                <span id={labelId} style={{ color: "var(--ink)" }}>
                  {question.prompt}
                  {question.required ? <span className="mono an-note"> · required</span> : null}
                </span>
              ) : question.required ? (
                <span id={labelId} className="mono an-note">
                  required
                </span>
              ) : null}
              {question.options.length > 0 ? (
                <div
                  role={question.type === "multi_choice" ? "group" : "radiogroup"}
                  aria-labelledby={question.prompt || question.required ? labelId : undefined}
                  aria-label={question.prompt || question.required ? undefined : interaction.title}
                  style={{ display: "flex", flexWrap: "wrap", gap: 4 }}
                >
                  {question.options.map((option) => {
                    const on = choice.optionIds.includes(option.id);
                    return (
                      <button
                        key={option.id}
                        type="button"
                        className={`an-btn ${on ? "accent" : ""}`.trim()}
                        role={question.type === "multi_choice" ? undefined : "radio"}
                        aria-checked={question.type === "multi_choice" ? undefined : on}
                        aria-pressed={question.type === "multi_choice" ? on : undefined}
                        disabled={!open}
                        aria-describedby={closed ? closedId : undefined}
                        title={option.description}
                        onClick={() => choose(question, option.id)}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {question.allow_free_text || question.type === "free_text" ? (
                <input
                  type="text"
                  className="mono"
                  aria-label={`Free text answer · ${question.prompt ?? interaction.title}`}
                  aria-describedby={closed ? closedId : undefined}
                  disabled={!open}
                  value={choice.freeText}
                  onChange={(event) => {
                    const freeText = event.target.value;
                    setChoices((current) => ({
                      ...current,
                      [question.id]: { ...(current[question.id] ?? { optionIds: [], freeText: "" }), freeText },
                    }));
                  }}
                  style={{ border: "1px solid var(--line)", borderRadius: 6, padding: "4px 6px", fontSize: 11 }}
                />
              ) : null}
            </div>
          );
        })}
        <span className="mono an-note">effect CONTEXT_ONLY · an answer never starts compute or grants approval</span>
      </div>
      {open ? (
        <div className="af">
          <ActionButton
            affordance={affordance}
            label="Send answer"
            reasonLabel="Send answer"
            does="interactions.reply · records the answer as context only"
            variant="accent"
            pending={pending}
            localReason={missing}
            onClick={() => void submit(answers)}
          />
          {anyRequired ? null : (
            <ActionButton
              affordance={affordance}
              label="Skip"
              reasonLabel="Skip"
              does="interactions.reply · skipped · the agent continues without an answer"
              variant="quiet"
              pending={pending}
              onClick={() => void submit(null)}
            />
          )}
          {/* S12-P4B (QF-SH-13): cancel asks once more (the task stops), then sends one request; the card changes only with the server's row. */}
          {onCancel && !confirmingCancel ? (
            <ActionButton
              affordance={affordance}
              label="Cancel question"
              reasonLabel="Cancel question"
              does={CANCEL_QUESTION_DOES}
              variant="quiet"
              pending={pending || cancelPending}
              onClick={() => setConfirmingCancel(true)}
            />
          ) : null}
        </div>
      ) : (
        <div className="af">
          <span id={closedId} className="an-reason mono" data-reason data-closed-reason>
            {closed}
          </span>
          {interaction.status === "SUPERSEDED" || interaction.status === "CANCELLED" || isExpired(interaction) /* S11-K2 · S12-P4B */ ? null : <span className="mono an-note">recorded · revision {interaction.revision}</span>}
        </div>
      )}
      {open && onCancel && confirmingCancel ? (
        <CancelConfirm affordance={affordance} pending={cancelPending} onCancel={onCancel} onKeep={() => setConfirmingCancel(false)} />
      ) : null}
      <CancelRefusalLine refusal={cancelRefusal} />
    </div>
  );
}

/** S12-P4B (QF-SH-13): the card as every conversation draws it — reply and cancel through the session's conversation store. */
export function SessionInteractionCard({ interaction }: { interaction: Interaction }) {
  const conversation = useConversation();
  return (
    <InteractionCard
      interaction={interaction}
      affordance={conversation.replyAffordance(interaction)}
      onReply={(answers) => conversation.reply(interaction, answers)}
      onCancel={() => conversation.cancelInteraction(interaction)}
      cancelRefusal={conversation.cancelRefusal(interaction.interaction_id)}
      cancelPending={conversation.cancelPending(interaction.interaction_id)}
    />
  );
}

/** S12-P4B (QF-SH-13): the second step of a cancel — the task stops, so the reader confirms; one request, the card changes with the server's row. */
export function CancelConfirm({ affordance, pending, onCancel, onKeep }: { affordance: ActionAffordance | null; pending: boolean; onCancel: () => Promise<unknown>; onKeep: () => void }) {
  return (
    <div className="af" role="group" aria-label="Cancel question" data-cancel-confirm>
      <span className="mono an-confirm-line">{CANCEL_QUESTION_CONFIRM}</span>
      <button
        type="button"
        className="an-btn accent"
        disabled={pending || affordance === null || !affordance.enabled}
        aria-busy={pending || undefined}
        title={CANCEL_QUESTION_DOES}
        onClick={() => {
          void onCancel().finally(onKeep);
        }}
        data-cancel-go
      >
        Cancel question
      </button>
      <button type="button" className="an-btn quiet" disabled={pending} onClick={onKeep}>
        Keep question
      </button>
    </div>
  );
}

/** S12-P4B (QF-SH-13): a refused cancel as a typed reason (the code verbatim, the screen's words; never the server's sentence). */
export function CancelRefusalLine({ refusal }: { refusal: AiNativeRefusal | null }) {
  if (!refusal) return null;
  return (
    <span className="an-reason mono" role="alert" data-reason data-reason-kind="UPSTREAM" data-cancel-refusal>
      Cancel question · not applied · {refusal.code ?? "no code"} · {refusal.message}
    </span>
  );
}
