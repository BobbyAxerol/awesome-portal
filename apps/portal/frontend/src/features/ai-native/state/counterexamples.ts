/**
 * S11-F2 (A 3.4, C-M2) · `Find counterexamples` from the server's
 * `analysis.find_counterexamples` affordance (01 Start, 02 Write, 03 Refine).
 *
 * The snapshot names the finished analysis (`target_ref`) whose predicate a
 * counterexample scan negates, or says why there is none (typed reason). A
 * click reads that analysis, then posts one episode scan with the negated
 * predicate on the same binding and `counter_of_analysis_id`, which the
 * server re-checks. The row the screen draws comes from the answer only.
 *
 * What this never does: pick a predicate itself, enable the row without the
 * server's affordance, or say a scan ran before the server answered.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import { findAffordance } from "../api/actionDispatcher";
import { analysisApi } from "../api/analysisClient";
import { NOT_MODIFIED } from "../api/aiNativeClient";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { ActionAffordance, AiNativeAnalysis, AiNativeEpisodeSet, SessionSnapshot } from "../api/types";
import { actionState, type ActionState } from "../shell/ActionButton";
import { isTransit, useIntentKeys } from "./drafts";
import { negatePredicate, predicateOf } from "./writeIndicator";

export const COUNTER_ACTION_ID = "analysis.find_counterexamples" as const;
/** The row's title: what a click does (spec 02 §5, hi-fi 03 actions table). */
export const COUNTER_DOES = "episodes where the claim fails · the finished analysis's predicate negated on the same binding · market.find_episodes · analysis.find_counterexamples";
/** The typed absence when the snapshot publishes no row (analysis off, or no session yet). */
export const COUNTER_NOT_OFFERED = "analysis.find_counterexamples is not offered in this session";

/** The episode request of a counterexample scan of `analysis`, or null when it has nothing to negate. */
export function counterexampleRequest(analysis: AiNativeAnalysis, sessionId: string, idempotencyKey: string) {
  const predicate = predicateOf(analysis.spec);
  const counter = predicate ? negatePredicate(predicate) : null;
  const binding = analysis.spec.inputs.binding_ref;
  if (!counter || !binding) return null;
  return {
    binding,
    body: {
      predicate: counter,
      scan: {
        binding_ref: binding,
        ...(analysis.spec.inputs.cursor_from ? { cursor_from: analysis.spec.inputs.cursor_from } : {}),
        ...(analysis.spec.inputs.max_bars !== null ? { max_bars: analysis.spec.inputs.max_bars } : {}),
      },
      overlap_policy: "NON_OVERLAPPING_FIRST_WINS" as const,
      labels_allowed: false,
      session_id: sessionId,
      idempotency_key: idempotencyKey,
      counter_of_analysis_id: analysis.analysis_id,
    },
  };
}

/** The answer line: the persisted scan and its counts, verbatim. */
export function counterexampleLine(set: AiNativeEpisodeSet, of: string): string {
  return `counterexamples of ${of} · ${set.analysis_id ?? "not persisted"} · matched ${set.counts.matched} · eligible ${set.counts.eligible} · read it on 02 Write`;
}

/** The row state from the affordance (server reason first), then a local block. */
export function counterexampleState(affordance: ActionAffordance | null, sessionId: string | null, pending: boolean): ActionState {
  return actionState(affordance, sessionId === null ? "no session yet · the first Send creates it" : COUNTER_NOT_OFFERED, pending ? "scanning · one request per click" : null);
}

export function useCounterexamples(input: { actor: string; workspaceKey: string; sessionId: string | null; snapshot: SessionSnapshot | null; onDone?: () => void }) {
  const { actor, workspaceKey, sessionId, snapshot, onDone } = input;
  const client = useQueryClient();
  const affordance = snapshot ? findAffordance(snapshot.available_actions, COUNTER_ACTION_ID) : null;
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<{ line: string; refused: boolean } | null>(null);
  const inFlight = useRef(false);
  const keys = useIntentKeys();
  const state = counterexampleState(affordance, sessionId, pending);
  const target = affordance?.enabled ? affordance.target_ref : null;

  const run = useCallback(async () => {
    if (inFlight.current || sessionId === null || target === null) return;
    const intent = `counter:${target}`;
    inFlight.current = true;
    setPending(true);
    setNote(null);
    try {
      const read = await analysisApi.get(target);
      if (read === NOT_MODIFIED) throw new Error("the analysis read answered 304 with no copy held");
      const request = counterexampleRequest(read.body, sessionId, keys.keyFor(intent));
      if (request === null) {
        setNote({ line: `Find counterexamples · not done · ${target} has no predicate with a single negation`, refused: true });
        return;
      }
      const set = await analysisApi.episodes(request.binding, request.body);
      keys.settle(intent);
      setNote({ line: counterexampleLine(set, target), refused: false });
      void client.invalidateQueries({ queryKey: aiNativeKeys.analyses(actor, workspaceKey, sessionId) });
      onDone?.();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      const refusal = toAiNativeRefusal(error);
      setNote({ line: `Find counterexamples · not done · ${refusal.message}${refusal.detail && refusal.detail !== refusal.message ? ` · ${refusal.detail}` : ""}`, refused: true });
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, [actor, client, keys, onDone, sessionId, target, workspaceKey]);

  return { affordance, state, run, pending, note };
}
