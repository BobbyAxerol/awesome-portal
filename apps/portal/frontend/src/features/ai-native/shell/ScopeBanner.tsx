/**
 * AI Native Loop — the evaluation scope banner (S11-A1, B4 BR-112 on 02).
 *
 * 02 Write is where causal analyses run, so it says the session's scope in
 * one line under the toolbar: CAUSAL (causal tasks read only bars with
 * `t_open + interval <= cutoff`) or RETROSPECTIVE (revision, inheritance).
 * `Switch to retrospective` is the user's explicit, versioned action: the
 * server's `evaluation_scope.switch_retrospective` affordance, a reason, one
 * POST against the revision read; every exposure is kept. Nothing is drawn
 * while the scope read is absent (context v1 off, an older server).
 *
 * What this never does: switch by itself, switch back, or guess the scope.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { MemoryApiError, memoryApi, NOT_MODIFIED, newClientKey } from "../api/aiNativeClient";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeEvaluationScope } from "../api/types";
import { findAffordance } from "../api/actionDispatcher";
import { scopeLine, SWITCH_REASON_BLOCK, SWITCH_RETRO, SWITCH_RETRO_LEAD, SWITCH_RETRO_TITLE } from "../state/nextVersion";
import { AbsentAction, actionState } from "./ActionButton";
import { Drawer } from "./Drawer";

interface Held {
  body: AiNativeEvaluationScope;
  etag: string | null;
}

export function EvaluationScopeBanner({ actor, workspaceKey, sessionId, announce }: { actor: string; workspaceKey: string; sessionId: string | null; announce?: (line: string) => void }) {
  const client = useQueryClient();
  const key = aiNativeKeys.evaluationScope(actor, workspaceKey, sessionId ?? "@none");
  const query = useQuery({
    queryKey: key,
    enabled: sessionId !== null,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<Held> => {
      const held = client.getQueryData<Held>(key);
      const answer = await memoryApi.evaluationScope(sessionId as string, { etag: held?.etag ?? null, signal });
      if (answer !== NOT_MODIFIED) return answer;
      if (held) return held;
      const again = await memoryApi.evaluationScope(sessionId as string, { signal });
      if (again === NOT_MODIFIED) throw new Error("The read answered 304 with no copy held.");
      return again;
    },
  });
  const held = query.data?.body ?? null;
  const scope = held && held.schema_version === "ai_native.evaluation_scope.v1" && held.session_id === sessionId ? held : null;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const intentKey = useRef<{ intent: string; key: string } | null>(null);
  if (scope === null) return null;

  const affordance = findAffordance(scope.available_actions, "evaluation_scope.switch_retrospective");
  const state = actionState(scope.mode === "RETROSPECTIVE" ? null : affordance, scope.mode === "RETROSPECTIVE" ? "already retrospective · a new causal evaluation is a new session" : "the scope switch is not offered in this session");
  const switchScope = async () => {
    const text = reason.trim();
    if (text.length === 0) {
      setRefusal(SWITCH_REASON_BLOCK);
      return;
    }
    const intent = `scope:${scope.session_id}:${scope.seq}`;
    if (intentKey.current?.intent !== intent) intentKey.current = { intent, key: newClientKey() };
    setPending(true);
    setRefusal(null);
    try {
      const answer = await memoryApi.switchRetrospective(scope.session_id, { expected_seq: scope.seq, reason: text, idempotency_key: intentKey.current.key });
      intentKey.current = null;
      setOpen(false);
      setReason("");
      announce?.(`evaluation scope · RETROSPECTIVE · revision ${answer.revision.seq} · exposure kept`);
      void client.invalidateQueries({ queryKey: key });
    } catch (error) {
      const answer = toAiNativeRefusal(error);
      setRefusal(`not switched · ${answer.code ? `${answer.code} · ` : ""}${answer.message} · the scope is unchanged`);
      if (error instanceof MemoryApiError && error.code === "AI_NATIVE_SCOPE_REVISION_CONFLICT") {
        intentKey.current = null;
        void client.invalidateQueries({ queryKey: key });
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="an-chart-status mono" data-scope-banner={scope.mode}>
      <span className={`an-chip ${scope.mode === "CAUSAL" ? "teal" : "gold"}`} title="the session's evaluation scope · the server's read">
        {scope.mode === "CAUSAL" ? "causal" : "retrospective"}
      </span>
      <span className="an-note" title={scopeLine(scope)}>
        {scopeLine(scope)}
      </span>
      {state.enabled ? (
        <button type="button" className="an-btn quiet" title={SWITCH_RETRO_TITLE} onClick={() => setOpen(true)} data-scope-switch>
          {SWITCH_RETRO}
        </button>
      ) : (
        <AbsentAction kind={state.kind ?? "NOT_ENABLED"} label={SWITCH_RETRO} reason={state.reason ?? "not offered"} does={SWITCH_RETRO_TITLE} variant="quiet" detail={state.detail} />
      )}
      {open ? (
        <Drawer label={SWITCH_RETRO} title={`${SWITCH_RETRO} · revision ${scope.seq + 1}`} onClose={() => setOpen(false)}>
          <div className="mono an-note">{scopeLine(scope)}</div>
          <div className="mono an-note">{SWITCH_RETRO_LEAD}</div>
          <label className="an-lesson-field">
            <span className="an-lbl">reason · required</span>
            <textarea rows={2} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          {refusal ? (
            <div className="an-reason mono" role="alert" data-scope-refusal>
              {refusal}
            </div>
          ) : null}
          <div className="an-verify-actions">
            <button type="button" className="an-btn primary" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="button" className="an-btn quiet" title={SWITCH_RETRO_TITLE} disabled={pending} aria-busy={pending || undefined} onClick={() => void switchScope()} data-scope-go>
              {SWITCH_RETRO}
            </button>
          </div>
        </Drawer>
      ) : null}
    </div>
  );
}
