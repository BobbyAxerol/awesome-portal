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
import { CitedMetricScope, citedMetricTarget, useCitedPlaced } from "./citedMetric"; // A3-W2C F48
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
  /* A3-W2C F48: the scope holds the cited metric of this run (keyed with the run, like the reader). */
  return <CitedMetricScope key={`${workspaceId ?? ""}|${runId}`} runId={runId}><EvidenceFlowRun runId={runId} workspaceId={workspaceId} /></CitedMetricScope>;
}

/* S12-P29 R1: the way back to the AI Native focus a link left from (history state: a reload keeps it, a cold URL draws nothing).
   A3 §7.6: from an AI Native focus it also hands this run back (`AiNativeReturnLink`). */

/** A3-W2C F48: the fixed fallback when the cited metric is not placed. */
export const HUB_OPENS_AT_HEAD = "the Hub opens at the run's head";

/**
 * A3-G F48: a finding opened from AI Native names the metric it cites, and the line says so as the finding wrote it.
 * A3-W2C F48: a HISTORICAL `metrics` / `oos_performance` locator of this run is the Hub's focus key (`citedMetric.tsx`):
 * the line says whether its tile was placed (focused below), is still being read, or is not drawn here; anything else
 * is the fixed fallback, the Hub opens at the run's head. A locator for another run is said, never placed.
 */
export function CitedEvidenceLine({ runId, hubRead = false, hubRevision = null }: {
  runId: string;
  /** The Hub read has answered (a body or a refusal). */
  hubRead?: boolean;
  /** The revision the Hub read, when it has one. */
  hubRevision?: string | null;
}) {
  const cited = citedEvidenceOf(useLocation().state);
  const placed = useCitedPlaced();
  if (cited === null) return null;
  const target = citedMetricTarget(cited, runId);
  const state = target.kind === "OTHER_RUN" ? "OTHER_RUN" : target.kind === "NOT_ON_SUMMARY" ? "NOT_ON_SUMMARY" : placed ? "FOCUSED" : hubRead ? "NOT_PLACED" : "PENDING";
  const moved = state === "FOCUSED" && hubRevision !== null && cited.revision !== "UNREVISIONED" && cited.revision !== hubRevision;
  const tail = state === "FOCUSED" ? `focused below${moved ? ` · the Hub now reads revision ${hubRevision}, the value shown is that revision's` : ""}`
    : state === "PENDING" ? "placing it once the Hub is read"
    : state === "NOT_PLACED" ? `not drawn on this screen · ${HUB_OPENS_AT_HEAD}`
    : `not a tile of the Hub's summary · ${HUB_OPENS_AT_HEAD}`;
  return (
    <div className="no-print mono mx-auto w-full max-w-[1440px] px-7 pt-1 text-[10.5px]" data-cited-evidence={cited.evidence_ref} data-cited-state={state} title={cited.evidence_ref}
      role={state === "PENDING" ? undefined : "status"}>
      <span style={{ color: "var(--ink-mute)" }}>cited by the finding · </span>
      {state === "OTHER_RUN" ? (
        <span>locator names run {cited.run_id}, not this run · nothing is placed</span>
      ) : (
        <span>
          lane {cited.lane} · {cited.registry} · metric {cited.metric} · revision {cited.revision} · {tail}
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
      <CitedEvidenceLine runId={runId} hubRead={evidence.hub !== null || Boolean(evidence.refusal)} hubRevision={evidence.hub?.revision ?? null} />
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
