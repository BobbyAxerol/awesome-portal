/**
 * AI Native Loop — the session research brief (S11-F1; 01 `Edit brief`,
 * spec 01 §2 "Save brief", 01-A08) and the Context `level` row (snapshot
 * `axes.effort_level`).
 *
 * The brief is the server's versioned session artifact: the read gives the
 * head revision (seq 0 = none yet), the history and the `brief.save`
 * affordance; a save sends the four fields against the revision read and the
 * card is drawn from the re-read, never from what was typed. A read the
 * server refuses (context v1 off) keeps the control disabled with the
 * server's code.
 *
 * What this never does: write a brief from model text, pin it (pinning stays
 * `context.update`), edit a past revision or a turn, or show a guessed level.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { memoryApi, NOT_MODIFIED } from "../api/aiNativeClient";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeBrief, AiNativeBriefFields, AiNativeEffortLevel } from "../api/types";

/** The four brief fields in the hi-fi card order, with their row label and length bound. */
export const BRIEF_FIELDS = [
  { key: "question", label: "question", max: 2000 },
  { key: "data", label: "data", max: 500 },
  { key: "keep_unchanged", label: "keep unchanged", max: 2000 },
  { key: "scope", label: "scope", max: 2000 },
] as const satisfies ReadonlyArray<{ key: keyof AiNativeBriefFields; label: string; max: number }>;

export const BRIEF_NO_SESSION = "no session yet · the first Send creates the session; a brief is saved on it";
export const BRIEF_SAVE_DOES = "edit the four fields · saving writes a brief revision · brief.save";
export const BRIEF_UNCHANGED = "nothing changed · the fields are the same as the revision read";
export const BRIEF_NOT_PINNED = "a saved brief is not pinned · pinning stays context.update";

interface Held {
  body: AiNativeBrief;
  etag: string | null;
}

/** The session brief read (ETag revalidation); `refusal` names the server's code when the read is refused. */
export function useSessionBrief(actor: string, workspaceKey: string, sessionId: string | null) {
  const client = useQueryClient();
  const key = aiNativeKeys.brief(actor, workspaceKey, sessionId ?? "@none");
  const query = useQuery({
    queryKey: key,
    enabled: sessionId !== null,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<Held> => {
      const held = client.getQueryData<Held>(key);
      const answer = await memoryApi.brief(sessionId as string, { etag: held?.etag ?? null, signal });
      if (answer !== NOT_MODIFIED) return answer;
      if (held) return held;
      const again = await memoryApi.brief(sessionId as string, { signal });
      if (again === NOT_MODIFIED) throw new Error("The read answered 304 with no copy held.");
      return again;
    },
  });
  const held = query.data?.body ?? null;
  const brief = held && held.schema_version === "ai_native.session_brief.v1" && held.session_id === sessionId ? held : null;
  const refusal = query.error ? toAiNativeRefusal(query.error) : null;
  return { key, brief, refusal, loading: sessionId !== null && query.isPending };
}

/** The value of one brief row: the head's text, or `not set` (typed absence, never a dash). */
export function briefValue(brief: AiNativeBrief | null, field: keyof AiNativeBriefFields): { value: string; absent: boolean } {
  const text = brief?.head?.fields[field] ?? null;
  return text === null ? { value: "not set", absent: true } : { value: text, absent: false };
}

/** The card's status chip: the head revision, or empty. */
export function briefChip(brief: AiNativeBrief | null): { label: string; tone: string } {
  return brief && brief.seq > 0 ? { label: `revision ${brief.seq}`, tone: "teal" } : { label: "empty", tone: "grey" };
}

/** The form's fields from text inputs: trimmed, an empty field is `null` (not set). */
export function fieldsOf(form: Record<keyof AiNativeBriefFields, string>): AiNativeBriefFields {
  const one = (text: string) => (text.trim().length === 0 ? null : text.trim());
  return { question: one(form.question), data: one(form.data), keep_unchanged: one(form.keep_unchanged), scope: one(form.scope) };
}

/** True when the fields equal the head (or all empty without a head): saving would add a revision that changes nothing. */
export function sameAsHead(brief: AiNativeBrief | null, fields: AiNativeBriefFields): boolean {
  const head = brief?.head?.fields ?? { question: null, data: null, keep_unchanged: null, scope: null };
  return BRIEF_FIELDS.every(({ key }) => head[key] === fields[key]);
}

/** The Context `brief` row (01 Context, hi-fi `brief`): the head revision and its question, or why there is none. */
export function briefContextRow(input: { sessionId: string | null; brief: AiNativeBrief | null; refusal: { code: string | null; message: string } | null }) {
  if (input.sessionId === null) return { key: "brief", value: "empty · no session yet", absent: true, title: BRIEF_NO_SESSION };
  if (input.refusal) {
    return { key: "brief", value: `NOT_READABLE · ${input.refusal.code ?? "refused"}`, absent: true, title: `the brief read was refused · ${input.refusal.message}` };
  }
  if (input.brief === null) return { key: "brief", value: "reading", absent: true, title: "the brief read is in flight" };
  if (input.brief.head === null) return { key: "brief", value: "empty · not saved", absent: true, title: `no brief revision yet · ${BRIEF_NOT_PINNED}` };
  const question = input.brief.head.fields.question;
  return {
    key: "brief",
    value: `revision ${input.brief.seq} · ${question ?? "question not set"}`,
    absent: false,
    title: `the session brief · revision ${input.brief.seq} by ${input.brief.head.author_user_id} · ${BRIEF_NOT_PINNED}`,
  };
}

/** The Context `level` row from the snapshot's effort level (guide §2.3); a typed absence names why. */
export function levelContextRow(level: AiNativeEffortLevel) {
  if (level.level === null) {
    const why = level.absence === "NO_TASK" ? "no task yet · nothing ran" : `the ${level.task_kind ?? "experiment"} task has no stored plan`;
    return { key: "level", value: `${level.absence ?? "NOT_STORED"} · ${why}`, absent: true, title: "effort level · derived only from what AI Native stores · never a guess" };
  }
  const from = level.source === "PLAN_KIND" ? `the head plan kind · ${level.plan_revision_id ?? ""}` : `the latest task's kind · ${level.task_kind ?? ""}`;
  return { key: "level", value: `${level.level} · ${level.label ?? ""}`, absent: false, title: `effort level from ${from} · task ${level.task_id ?? "none"} · levels are not a sequence` };
}
