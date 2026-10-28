/**
 * AI Native Loop — the 01 research brief card (S11-F1; spec 01 §2 "Save
 * brief", hi-fi `Research brief` card: `question`, `data`, `keep unchanged`,
 * `scope`; `Edit brief` "edit the four fields · saving writes a brief
 * revision").
 *
 * The rows read the server's head revision (`not set` when a field is null);
 * `Edit brief` is the server's `brief.save` affordance and opens one dialog
 * with the four fields; Save sends one request against the revision read and
 * the card redraws from the re-read. A moved brief (409) keeps what was typed,
 * says which revision is current and reads it again. `Use template` and
 * `Start blank` open 02 Write (S11-A1).
 *
 * What this never does: save by itself, edit a past revision or a turn, pin
 * the brief (pinning stays `context.update`), or show typed text as saved.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ReactElement } from "react";

import { findAffordance } from "../api/actionDispatcher";
import { MemoryApiError, memoryApi, newClientKey } from "../api/aiNativeClient";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import type { AiNativeBrief, AiNativeBriefFields } from "../api/types";
import { AbsentAction, actionState } from "../shell/ActionButton";
import { Drawer } from "../shell/Drawer";
import { OpenFocusButton } from "../shell/LibraryDialog";
import { BRIEF_NOT_WRITABLE } from "../state/axes";
import { BRIEF_FIELDS, BRIEF_NOT_PINNED, BRIEF_SAVE_DOES, BRIEF_UNCHANGED, briefChip, briefValue, fieldsOf, sameAsHead } from "../state/brief";

/** What the 01 draft controls do (they open 02 Write; the create itself is 02's server-gated action). */
const OPEN_WRITE_DOES = "opens 02 Write · Blank study, Start from template, Pick a source and Import source are drafts.create there · nothing is created here";

type Form = Record<keyof AiNativeBriefFields, string>;

export interface BriefRead {
  key: readonly unknown[];
  brief: AiNativeBrief | null;
  refusal: { code: string | null; message: string } | null;
  loading: boolean;
}

function formOf(brief: AiNativeBrief | null): Form {
  const head = brief?.head?.fields;
  return { question: head?.question ?? "", data: head?.data ?? "", keep_unchanged: head?.keep_unchanged ?? "", scope: head?.scope ?? "" };
}

export function BriefCard({
  dataLabel,
  sessionId,
  read,
  announce,
  Row,
}: {
  dataLabel: string | null;
  sessionId: string | null;
  read: BriefRead;
  announce: (line: string) => void;
  /** The screen's key / value row (StartResearch `Kv`). */
  Row: (props: { k: string; v: string; absent?: boolean; title?: string; width?: number }) => ReactElement;
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(formOf(null));
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const intentKey = useRef<{ intent: string; key: string } | null>(null);
  const brief = read.brief;
  const chip = briefChip(brief);

  // DX-304: the server's affordance decides; without a session, a refused read or an in-flight read the reason says which.
  const absentReason = sessionId === null
    ? BRIEF_NOT_WRITABLE
    : read.refusal
      ? `${read.refusal.code ? `${read.refusal.code} · ` : ""}${read.refusal.message}`
      : "reading the brief";
  const state = actionState(brief ? findAffordance(brief.available_actions, "brief.save") : null, absentReason);

  const edit = () => {
    setForm(formOf(brief));
    setRefusal(null);
    setOpen(true);
  };
  const save = async () => {
    if (brief === null || sessionId === null || pending) return;
    const fields = fieldsOf(form);
    if (sameAsHead(brief, fields)) {
      setRefusal(BRIEF_UNCHANGED);
      return;
    }
    const intent = `brief:${sessionId}:${brief.seq}:${JSON.stringify(fields)}`;
    if (intentKey.current?.intent !== intent) intentKey.current = { intent, key: newClientKey() };
    setPending(true);
    setRefusal(null);
    try {
      const answer = await memoryApi.saveBrief(sessionId, { expected_seq: brief.seq, fields, idempotency_key: intentKey.current.key });
      intentKey.current = null;
      setOpen(false);
      announce(`brief saved · revision ${answer.revision.seq} · ${BRIEF_NOT_PINNED}`);
      void client.invalidateQueries({ queryKey: read.key });
    } catch (error) {
      const answer = toAiNativeRefusal(error);
      const current = error instanceof MemoryApiError ? (error.details as { current_brief_seq?: number } | null)?.current_brief_seq : undefined;
      setRefusal(`not saved · ${answer.code ? `${answer.code} · ` : ""}${answer.message}${current !== undefined ? ` · revision ${current} is current · read again` : ""} · your text is kept`);
      if (error instanceof MemoryApiError && error.code === "AI_NATIVE_BRIEF_REVISION_CONFLICT") {
        intentKey.current = null;
        void client.invalidateQueries({ queryKey: read.key });
      }
    } finally {
      setPending(false);
    }
  };

  const data = briefValue(brief, "data");
  return (
    <div className="an-acard" data-brief-card data-brief-seq={brief?.seq ?? 0}>
      <div className="ah">
        <span className="an-chip teal">Research brief</span>
        <span className="t">{brief?.head ? "Session brief" : "New research"}</span>
        <span className={`an-chip ${chip.tone}`} title={brief?.head ? `the server's head revision · ${BRIEF_NOT_PINNED}` : "no brief revision yet"}>
          {chip.label}
        </span>
      </div>
      <div className="ab">
        <Row k="question" {...vOf(briefValue(brief, "question"))} width={104} />
        {data.absent ? (
          <Row k="data" v={dataLabel ?? "UNBOUND"} absent={dataLabel === null} title={dataLabel ? "the data selection · not part of the saved brief" : "nothing selected · optional for chat"} width={104} />
        ) : (
          <Row k="data" v={data.value} title="the saved brief's data field" width={104} />
        )}
        <Row k="keep unchanged" {...vOf(briefValue(brief, "keep_unchanged"))} width={104} />
        <Row k="scope" {...vOf(briefValue(brief, "scope"))} width={104} />
      </div>
      <div className="af">
        <OpenFocusButton label="Use template" target="ai_native_write" sessionRef={sessionId} variant="accent" does={`${OPEN_WRITE_DOES} · template sma-regime-example 1.0.0`} />
        {state.enabled ? (
          <button type="button" className="an-btn quiet" title={BRIEF_SAVE_DOES} onClick={edit} data-brief-edit>
            Edit brief
          </button>
        ) : (
          <AbsentAction kind={state.kind ?? "NOT_ENABLED"} label="Edit brief" reason={state.detail ? `${state.reason ?? ""} · ${state.detail}` : state.reason ?? absentReason} variant="quiet" does={BRIEF_SAVE_DOES} />
        )}
        <OpenFocusButton label="Start blank" target="ai_native_write" sessionRef={sessionId} does={`${OPEN_WRITE_DOES} · blank`} />
      </div>
      {open && brief ? (
        <Drawer label="Edit brief" title={`Edit brief · revision ${brief.seq + 1}`} onClose={() => setOpen(false)}>
          <div className="mono an-note">saving writes revision {brief.seq + 1} against revision {brief.seq} · {BRIEF_NOT_PINNED} · an empty field is not set</div>
          {BRIEF_FIELDS.map((field) => (
            <label key={field.key} className="an-lesson-field">
              <span className="an-lbl">{field.label}</span>
              <textarea
                rows={field.key === "data" ? 1 : 2}
                maxLength={field.max}
                value={form[field.key]}
                onChange={(event) => setForm({ ...form, [field.key]: event.target.value })}
                data-brief-field={field.key}
              />
            </label>
          ))}
          {refusal ? (
            <div className="an-reason mono" role="alert" data-brief-refusal>
              {refusal}
            </div>
          ) : null}
          <div className="an-verify-actions">
            <button type="button" className="an-btn" onClick={() => setOpen(false)}>
              Cancel
            </button>
            {/* aria-disabled, not disabled: a disabled button drops focus out of the dialog and Esc would no longer reach it. */}
            <button type="button" className="an-btn primary" title={BRIEF_SAVE_DOES} aria-disabled={pending || undefined} aria-busy={pending || undefined} onClick={() => void save()} data-brief-save>
              Save brief
            </button>
          </div>
        </Drawer>
      ) : null}
    </div>
  );
}

function vOf(value: { value: string; absent: boolean }) {
  return { v: value.value, absent: value.absent, title: value.absent ? "not set in the saved brief" : "the saved brief" };
}
