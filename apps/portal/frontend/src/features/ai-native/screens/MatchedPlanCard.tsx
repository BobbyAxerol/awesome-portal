/**
 * AI Native Loop — 03 recover card `not comparable` with `Align and re-check`
 * (A3-I, QF-03-16; the rules are in `state/matchedPlan.ts`).
 *
 * Drawn only while the session's head plan is a CONFOUNDED probe. The click
 * first re-reads and checks the draft head when it moved (the existing
 * re-check, `onRecheck`), then compiles the matched plan on the same
 * experiment and opens 04 on it, where compute is approved. A refusal stays
 * on this card with its code; nothing is shown as comparable before the
 * compiler says so.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import { findAffordance } from "../api/actionDispatcher";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import { experimentsApi, experimentsDetails } from "../api/experimentsClient";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeDraftRevisionContract, AiNativePlanRevision } from "../api/types";
import { progressApi } from "../../../research/progressClient";
import type { VerifyEntryState } from "../routes";
import { reasonText } from "../state/axes";
import { isTransit, useIntentKeys } from "../state/drafts";
import {
  alignmentOf,
  baselineInputsOf,
  baselineWords,
  confoundedProbe,
  fixedPinsOf,
  GROUP_WORD,
  MATCHED_BASELINE_READING,
  MATCHED_COMPILING,
  MATCHED_DOES,
  MATCHED_LABEL,
  MATCHED_NONE_CHOSEN,
  MATCHED_NOT_OFFERED,
  matchedSpec,
  staysLines,
  type AlignGroup,
} from "../state/matchedPlan";
import { useResolveNavigation } from "../state/navigation";
import { heldCopy } from "../state/refine";
import { usePlan } from "../state/verify";
import { useWorkspace } from "../state/WorkspaceStore";

/** The head plan if it is a CONFOUNDED probe (one plan read, the snapshot names it). */
export function useConfoundedPlan() {
  const { snapshot, actor, workspaceKey } = useWorkspace();
  const planId = snapshot?.axes.plan?.plan_revision_id ?? null;
  const planQuery = usePlan(actor, workspaceKey, planId);
  const held = planQuery.data?.body ?? null;
  return confoundedProbe(held && held.plan_revision_id === planId ? held : null);
}

function refusalLine(error: unknown): string {
  const refusal = toAiNativeRefusal(error);
  const details = experimentsDetails(error);
  const native = details?.native_code ? `${details.native_status ?? refusal.status} ${details.native_code} · ` : "";
  return `experiments.prepare · not done · ${native}${refusal.code ? `${refusal.code} · ` : ""}${refusal.message}`;
}

export function MatchedPlanCard({ confounded, onRecheck, recheckBusy, contract = null }: {
  confounded: NonNullable<ReturnType<typeof confoundedProbe>>;
  /** A4-C: the contract read of the draft head; when it describes the plan's bytes, its FIXED pins are listed as staying different. */
  contract?: AiNativeDraftRevisionContract | null;
  /** The head re-read + Check, when the draft head moved since its last check; null otherwise. */
  onRecheck: (() => Promise<void>) | null;
  recheckBusy: boolean;
}) {
  const workspace = useWorkspace();
  const { snapshot, sessionId, actor, workspaceKey } = workspace;
  const client = useQueryClient();
  const keys = useIntentKeys();
  const go = useResolveNavigation();
  const { plan, spec, comparability } = confounded;
  const { groups, initial, pins, stays } = alignmentOf(comparability, fixedPinsOf(spec, contract));
  const [chosen, setChosen] = useState<AlignGroup[]>(initial);
  const [compiling, setCompiling] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [answer, setAnswer] = useState<AiNativePlanRevision | null>(null);
  const inFlight = useRef(false);
  const workspaceId = snapshot?.workspace_id;
  const baselineQuery = useQuery({
    queryKey: aiNativeKeys.research(actor, workspaceKey, "requested-spec", comparability.baseline_run_id),
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => progressApi.requestedSpec(comparability.baseline_run_id, workspaceId ?? undefined, signal),
  });
  const inputs = baselineInputsOf(baselineQuery.data ?? null);
  const affordance = findAffordance(snapshot?.available_actions ?? [], "experiments.prepare");
  const live = chosen.filter((group) => groups.includes(group));
  const built = matchedSpec(spec, inputs, live, pins);
  const blockedReason: string | null = affordance === null
    ? MATCHED_NOT_OFFERED
    : !affordance.enabled
      ? reasonText(affordance.reason_code)
      : compiling || recheckBusy
        ? MATCHED_COMPILING
        : baselineQuery.error
          ? `baseline ${comparability.baseline_run_id} · ${toAiNativeRefusal(baselineQuery.error).message}`
          : !baselineQuery.data
            ? MATCHED_BASELINE_READING
            : live.length === 0
              ? MATCHED_NONE_CHOSEN
              : "missing" in built
                ? `the baseline run publishes no ${GROUP_WORD[built.missing]} · nothing to align it to`
                : null;

  const align = useCallback(async () => {
    if (inFlight.current || sessionId === null || "missing" in built) return;
    inFlight.current = true;
    setCompiling(true);
    setRefusal(null);
    const intent = `matched:${plan.plan_revision_id}:${JSON.stringify(built.spec)}`;
    try {
      if (onRecheck) await onRecheck();
      const written = await experimentsApi.compile(plan.experiment_id, { expected_head_plan_revision_id: plan.plan_revision_id, spec: built.spec, idempotency_key: keys.keyFor(intent) });
      keys.settle(intent);
      client.setQueryData(aiNativeKeys.plan(actor, workspaceKey, written.body.plan_revision_id), heldCopy(written.body));
      setAnswer(written.body);
      void workspace.refetchSnapshot();
      const state: VerifyEntryState = { experiment_id: plan.experiment_id };
      await go("ai_native_verify", sessionId, { state });
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      setRefusal(refusalLine(error));
    } finally {
      inFlight.current = false;
      setCompiling(false);
    }
  }, [actor, built, client, go, keys, onRecheck, plan, sessionId, workspace, workspaceKey]);

  return (
    <div className="an-msg" data-entry="confounded">
      <div className="an-acard" data-card="confounded" aria-label="not comparable">
        <div className="an-card-title">
          not comparable · {plan.plan_revision_id}
          <span className="an-chip gold" style={{ marginLeft: 6 }}>CONFOUNDED</span>
        </div>
        <div className="mono an-note" title="comparability code from the experiment compiler">comparability · CONFOUNDED · baseline {comparability.baseline_run_id}</div>
        <div className="mono an-note" data-confounded-differs>differs · {comparability.uncontrolled_differences.join(" · ")}</div>
        <div className="mono an-note" data-confounded-same>same · {comparability.same_axes.length > 0 ? comparability.same_axes.join(" · ") : "none published"}</div>
        <fieldset className="an-confirm-line" data-align-groups>
          <legend className="an-lbl">align on the baseline</legend>
          {groups.map((group) => (
            <label key={group} className="mono an-note" style={{ display: "block" }}>
              <input
                type="checkbox"
                checked={chosen.includes(group)}
                onChange={(event) => setChosen((prev) => (event.target.checked ? [...prev, group] : prev.filter((item) => item !== group)))}
                data-align-group={group}
              />{" "}
              {GROUP_WORD[group]} · {baselineQuery.data ? baselineWords(group, inputs, { names: pins, spec }) ?? "not published by the baseline run" : MATCHED_BASELINE_READING}
            </label>
          ))}
          {groups.length === 0 ? <span className="mono an-absent">no probe input differs · nothing a probe plan can align</span> : null}
        </fieldset>
        {stays.length > 0 ? (
          <div className="mono an-note" data-confounded-stays>
            {staysLines(stays).map((line) => (
              <div key={line.reason} data-stays-reason={line.reason}>{line.text}</div>
            ))}
          </div>
        ) : null}
        <div className="mono an-note">next · matched plan · {live.length > 0 ? live.map((group) => GROUP_WORD[group]).join(", ") : "nothing chosen"} from {comparability.baseline_run_id} · existing runs never re-pinned · compute approved on 04</div>
        <div className="an-refine-card-actions" role="group" aria-label="Align">
          <button
            type="button"
            className="an-btn accent"
            title={MATCHED_DOES}
            disabled={blockedReason !== null}
            aria-busy={compiling || undefined}
            onClick={() => void align()}
            data-action-id="experiments.prepare"
            data-matched-go
          >
            {MATCHED_LABEL}
          </button>
          {blockedReason !== null ? (
            <span className="an-reason mono" data-reason data-matched-reason>
              {MATCHED_LABEL} · {blockedReason}
            </span>
          ) : null}
        </div>
        {answer ? (
          <div className="mono an-note" role="status" data-matched-answer>
            matched plan · {answer.plan_revision_id} · {answer.compilation_status} · comparability {answer.comparability?.status ?? "not published"} · approve compute on 04
          </div>
        ) : null}
        {refusal ? (
          <div className="an-reason mono" role="alert" data-matched-refusal>
            {refusal}
          </div>
        ) : null}
      </div>
    </div>
  );
}
