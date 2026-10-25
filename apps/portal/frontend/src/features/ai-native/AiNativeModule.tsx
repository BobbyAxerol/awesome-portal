/**
 * AI Native Loop — module root (ANX-01, API_AND_TOOL §9).
 *
 * Mounted by the QuantBT module at `ai-native/*` (one additive route line,
 * lazy like every other screen there). Routes:
 *
 *   /research/quantbt/ai-native              00 Loop Map
 *   /research/quantbt/ai-native/start        01 Start research, no session
 *   /research/quantbt/ai-native/s/:sessionId 01 bound to one session
 *   /research/quantbt/ai-native/read-results            05 Read results, cold entry
 *   /research/quantbt/ai-native/read-results/:sessionId 05 bound to one session
 *   /research/quantbt/ai-native/write                   02 Write indicator, cold entry (Path B, S3)
 *   /research/quantbt/ai-native/write/:sessionId        02 bound to one session
 *   /research/quantbt/ai-native/refine                  03 Refine candidate, cold entry (S4-A2)
 *   /research/quantbt/ai-native/refine/:sessionId       03 bound to one session (S4-A2)
 *   /research/quantbt/ai-native/verify                  04 Verify with QuantBT, cold entry (S5-A1)
 *   /research/quantbt/ai-native/verify/:sessionId       04 bound to one session (S5-A1)
 *   /research/quantbt/ai-native/next                    06 Next version, cold entry (S7-A1)
 *   /research/quantbt/ai-native/next/:sessionId         06 bound to one session (S7-A1)
 *   /research/quantbt/ai-native/enter?target=…          entry resolver: allowlisted screen + return context (S11-A1)
 *
 * The stores live above the routes, so the first Send — which creates the
 * session and moves `/start` to `/s/:id` — keeps its conversation state.
 *
 * When the server's flag is off every route answers `404
 * AI_NATIVE_NOT_ENABLED`; the module then renders one typed `unavailable`
 * panel with the neutral sentence instead of a screen that cannot work.
 *
 * What this module never does: read authority from storage, render a fixture
 * switcher, or build a route from a string it was sent.
 */

import { Navigate, Route, Routes, useMatch } from "react-router-dom";

import { useSession } from "../../auth/session";
import { toAiNativeRefusal } from "./api/aiNativeRefusal";
import { actorKey, SESSION_WORKSPACE } from "./api/queryKeys";
import { AI_NATIVE_ROOT, readResultsPath, sessionPath, writePath } from "./routes";
// S4-A2
import { refinePath } from "./routes";
import { RefineCandidate } from "./screens/RefineCandidate";
// end S4-A2
// S5-A1
import { verifyPath } from "./routes";
import { VerifyProbe } from "./screens/VerifyProbe";
// end S5-A1
// S7-A1
import { nextPath } from "./routes";
import { NextVersion } from "./screens/NextVersion";
// end S7-A1
import { EntryResolver } from "./screens/EntryResolver"; // S11-A1 (BR-09 / BR-86 AI side)
import { LoopMap } from "./screens/LoopMap";
import { ReadResults } from "./screens/ReadResults";
import { StartResearch } from "./screens/StartResearch";
import { WriteIndicator } from "./screens/WriteIndicator";
import { NeutralUnavailable } from "./shell/StateNotice";
import { ConversationProvider } from "./state/ConversationStore";
import { ViewStateProvider } from "./state/ViewStateStore";
import { useSessionList, WorkspaceProvider } from "./state/WorkspaceStore";
import "./aiNative.css";

export function AiNativeModule() {
  const { principal } = useSession();
  const actor = actorKey(principal?.principalId);
  const startMatch = useMatch(`${AI_NATIVE_ROOT}/s/:sessionId`);
  const readMatch = useMatch(`${AI_NATIVE_ROOT}/read-results/:sessionId`);
  const onRead = useMatch(`${AI_NATIVE_ROOT}/read-results/*`) !== null;
  const writeMatch = useMatch(`${AI_NATIVE_ROOT}/write/:sessionId`);
  const onWrite = useMatch(`${AI_NATIVE_ROOT}/write/*`) !== null;
  // S4-A2 · 03 Refine candidate
  const refineMatch = useMatch(`${AI_NATIVE_ROOT}/refine/:sessionId`);
  const onRefine = useMatch(`${AI_NATIVE_ROOT}/refine/*`) !== null;
  // end S4-A2
  // S5-A1 · 04 Verify with QuantBT
  const verifyMatch = useMatch(`${AI_NATIVE_ROOT}/verify/:sessionId`);
  const onVerify = useMatch(`${AI_NATIVE_ROOT}/verify/*`) !== null;
  // end S5-A1
  // S7-A1 · 06 Next version
  const nextMatch = useMatch(`${AI_NATIVE_ROOT}/next/:sessionId`);
  const onNext = useMatch(`${AI_NATIVE_ROOT}/next/*`) !== null;
  // end S7-A1
  const sessionId =
    startMatch?.params.sessionId ?? readMatch?.params.sessionId ?? writeMatch?.params.sessionId ?? refineMatch?.params.sessionId ?? verifyMatch?.params.sessionId ?? nextMatch?.params.sessionId ?? null;

  /* The list read is also the flag probe: one GET, shared with 00's Resume. */
  const list = useSessionList(actor);
  const refusal = list.error ? toAiNativeRefusal(list.error) : null;
  if (refusal?.notEnabled) {
    return (
      <div className="an-root">
        <NeutralUnavailable refusal={refusal} title="AI Native Loop" />
      </div>
    );
  }

  return (
    <ViewStateProvider actor={actor}>
      <WorkspaceProvider actor={actor} sessionId={sessionId}>
        <ConversationProvider sessionRoute={onRead ? readResultsPath : onWrite ? writePath : onRefine ? refinePath : onVerify ? verifyPath : onNext ? nextPath : sessionPath}>
          <Routes>
            <Route index element={<LoopMap actor={actor} workspaceKey={SESSION_WORKSPACE} />} />
            <Route path="start" element={<StartResearch />} />
            <Route path="s/:sessionId" element={<StartResearch />} />
            <Route path="read-results" element={<ReadResults />} />
            <Route path="read-results/:sessionId" element={<ReadResults />} />
            <Route path="write" element={<WriteIndicator />} />
            <Route path="write/:sessionId" element={<WriteIndicator />} />
            {/* S4-A2 · 03 Refine candidate, cold entry and bound to a session */}
            <Route path="refine" element={<RefineCandidate />} />
            <Route path="refine/:sessionId" element={<RefineCandidate />} />
            {/* S5-A1 · 04 Verify with QuantBT, cold entry and bound to a session */}
            <Route path="verify" element={<VerifyProbe />} />
            <Route path="verify/:sessionId" element={<VerifyProbe />} />
            {/* S7-A1 · 06 Next version, cold entry and bound to a session */}
            <Route path="next" element={<NextVersion />} />
            {/* S11-F2 (C-L4): keyed by the session, so a branch child never inherits the parent's capsule cursor, picks or local rows */}
            <Route path="next/:sessionId" element={<NextVersion key={`next:${nextMatch?.params.sessionId ?? ""}`} />} />
            {/* S11-A1 · entry resolver: allowlisted target + return context, then replace */}
            <Route path="enter" element={<EntryResolver />} />
            <Route path="*" element={<Navigate to={AI_NATIVE_ROOT} replace />} />
          </Routes>
        </ConversationProvider>
      </WorkspaceProvider>
    </ViewStateProvider>
  );
}
