/**
 * Screen 03 on its product route (P11).
 *
 * `/research/quantbt/runs/:runId/progress`. Mounted as a sibling of the legacy
 * `runs/:runId/*` workspace rather than inside it: a P11 run id is not a
 * legacy run, so routing it through `RunWorkspace` would fetch a run that does
 * not exist and render a mismatch before this screen ever drew.
 */

import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";

import { RouteCursorNotice } from "./CursorNotice";
import { parseCursorProblems } from "./evidenceCursor";

import { AiNativeReturnLink } from "../features/ai-native/shell/ReturnLink";
import { RunProgress } from "./RunProgress";
import { useRunProgress } from "./useRunProgress";
import { useAiNativeAvailability } from "../features/ai-native/state/entryAvailability"; // A3-G (U-R7)

export function RunProgressRoute() {
  const { runId = "" } = useParams<{ runId: string }>();
  const [search] = useSearchParams();
  const workspaceId = search.get("workspace_id") || undefined;
  return <RunProgressContainer key={`${workspaceId ?? ""}|${runId}`} runId={runId} workspaceId={workspaceId} />;
}

function RunProgressContainer({ runId, workspaceId }: { runId: string; workspaceId?: string }) {
  /*
   * X7: the workspace a link carries (`?workspace_id=`, the journey address key)
   * goes to every read of this screen — snapshot, console, stream and cancel.
   * Without it the reads fall to the actor's default workspace, exactly as
   * before; nothing is guessed here.
   */
  const progress = useRunProgress(runId, workspaceId);
  const aiNative = useAiNativeAvailability();
  /* A hand-edited hash is named once, on arrival; the address is rewritten without it. */
  const [problems] = useState(() => (typeof window === "undefined" ? [] : parseCursorProblems(window.location.hash)));

  return (
    <>
    {/* A3 §7.6: a run New Run created from an AI Native focus goes back there with this run (history state, never a pin). */}
    <AiNativeReturnLink runId={runId} />
    <RouteCursorNotice problems={problems} notes={progress.foldNotes} frame={1440} />
    <RunProgress
      runId={runId}
      read={progress.read}
      snapshot={progress.snapshot}
      state={progress.state}
      transport={progress.transport}
      lines={progress.lines}
      olderLines={progress.olderLines}
      linesDropped={progress.linesDropped}
      onLoadOlder={progress.loadOlder}
      canLoadOlder={progress.canLoadOlder}
      refusal={progress.refusal}
      foldTrials={progress.foldTrials}
      foldTrialIds={progress.foldTrialIds}
      foldCursor={progress.foldCursor}
      onPinFold={progress.pinFold}
      bestObjective={progress.bestObjective}
      liveRate={progress.liveRate}
      cancelResult={progress.cancelResult}
      cancelling={progress.cancelling}
      onCancel={progress.cancel}
      onRetry={progress.retry}
      retrying={progress.retrying}
      consoleRefusal={progress.consoleRefusal}
      onRetryConsole={progress.retryConsole}
      aiNative={aiNative}
    />
    </>
  );
}
