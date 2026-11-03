/**
 * Screen 04 on its product route (P13).
 *
 * Spec 04 §1 gives the hub `/research/quantbt/runs/{id}`. That address is held
 * by the approved legacy run workspace, so this screen mounts beside it at
 * `/research/quantbt/runs/:runId/evidence` — the address Screen 01's
 * `open evidence →` already names. Taking the root would displace a screen
 * that is not mine to move; the swap is one line if Bobby wants it.
 */

import { useCallback, useEffect } from "react";
import { useLocation, useParams, useSearchParams } from "react-router-dom";

import { AiNativeReturnLink } from "../features/ai-native/shell/ReturnLink";
import { citedEvidenceOf } from "../features/ai-native/state/returnContext";
import { EvidenceFlow } from "./EvidenceFlow";
import { RouteCursorNotice } from "./CursorNotice";
import { useEvidenceCursor } from "./evidenceCursor";
import { useEvidence } from "./useEvidence";
import { useWindowAnalytics } from "./useWindowAnalytics";
import type { EvidenceWindow } from "./evidenceWindow";
import { useHandoffCursor } from "./handoffCursor";

/**
 * VD-P23-04/05 (X3 2026-09-26): the hub is keyed by its run. Moving from run
 * A to run B mounts a fresh reader, so nothing of A — hub, series, passport,
 * or A's ETag on B's first read — stays on screen or on the wire while B loads.
 */
export function EvidenceFlowRoute() {
  const { runId = "" } = useParams<{ runId: string }>();
  const [search] = useSearchParams();
  const workspaceId = search.get("workspace_id") || undefined;
  return <EvidenceFlowRun key={`${workspaceId ?? ""}|${runId}`} runId={runId} workspaceId={workspaceId} />;
}

/* S12-P29 R1: the way back to the AI Native focus a link left from (history state: a reload keeps it, a cold URL draws nothing).
   A3 §7.6: from an AI Native focus it also hands this run back (`AiNativeReturnLink`). */

/**
 * A3-G F48: a finding opened from AI Native names the metric it cites. The Hub's cursor has no metric key, so the
 * locator is shown as the finding wrote it and the Hub opens at the run's head; a locator for another run says so.
 */
export function CitedEvidenceLine({ runId }: { runId: string }) {
  const cited = citedEvidenceOf(useLocation().state);
  if (cited === null) return null;
  const other = cited.run_id !== runId;
  return (
    <div className="no-print mono mx-auto w-full max-w-[1440px] px-7 pt-1 text-[10.5px]" data-cited-evidence={cited.evidence_ref} title={cited.evidence_ref}>
      <span style={{ color: "var(--ink-mute)" }}>cited by the finding · </span>
      {other ? (
        <span>locator names run {cited.run_id}, not this run · nothing is placed</span>
      ) : (
        <span>
          lane {cited.lane} · {cited.registry} · metric {cited.metric} · revision {cited.revision} · the Hub opens at the run's head, find the metric in that lane
        </span>
      )}
    </div>
  );
}

function EvidenceFlowRun({ runId, workspaceId }: { runId: string; workspaceId?: string }) {
  /* W5 §3.3: the run's hand-off (θ*) seeds a hash-less arrival and is the target of "reset to θ*". One progress read, shared with the stage summaries. */
  const handoffRead = useHandoffCursor(runId, true, workspaceId);
  const runIdentity = handoffRead.identity;
  const { cursor, setStage, setFold, update, reset, problems, notes, clampToObserved, handoff, atHandoff } = useEvidenceCursor(
    {},
    { handoff: handoffRead.cursor },
  );
  const evidence = useEvidence(runId, workspaceId);
  /* §44: IS / Holdout / Walk-forward-fold analytics, asked once per selector the reader opens. */
  const windowAnalytics = useWindowAnalytics(runId, workspaceId);
  const onWindow = useCallback((next: EvidenceWindow) => update({ window: next }), [update]);

  /* RF-06 FE-S04-06: a linked fold the run never observed is moved to the
     nearest observed one, with a notice — not kept with both steppers dead and
     carried into every deep-dive link. Only a published observed set clamps. */
  const navigation = evidence.hub?.core.fold_navigation;
  const observed =
    navigation && navigation.availability.state === "AVAILABLE" ? navigation.observed_folds : null;
  const observedKey = observed ? observed.join(",") : null;
  useEffect(() => {
    if (observed && observed.length > 0) clampToObserved(observed);
    // The key captures the set; the array identity changes on every read.
  }, [observedKey, clampToObserved]);

  return (
    <>
      <AiNativeReturnLink runId={runId} />
      <CitedEvidenceLine runId={runId} />
      <RouteCursorNotice problems={problems} notes={notes} />
      <EvidenceFlow
        runId={runId}
        hub={evidence.hub}
        state={evidence.state}
        notFound={evidence.refusal?.notFound ?? false}
        cursor={cursor}
        onStage={setStage}
        onFold={setFold}
        onResetCursor={reset}
        handoff={handoff}
        atHandoff={atHandoff}
        onWindow={onWindow}
        series={evidence.series}
        ensureSeries={evidence.ensureSeries}
        passport={evidence.passport}
        ensurePassport={evidence.ensurePassport}
        retainedSeries={evidence.retainedSeries}
        ensureRetainedSeries={evidence.ensureRetainedSeries}
        retainedKinds={evidence.retainedKinds}
        ensureRetainedKind={evidence.ensureRetainedKind}
        runIdentity={runIdentity}
        onReread={evidence.reread}
        windowAnalytics={windowAnalytics}
      />
    </>
  );
}
