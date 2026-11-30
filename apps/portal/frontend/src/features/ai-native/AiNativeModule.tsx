/**
 * AI Native Loop — module root (ANX-01, API_AND_TOOL §9).
 *
 * Mounted from the registry as feature `AI_NATIVE_LOOP` (`MODULES` in
 * `app/PortalRoutes.tsx`, lazy like the other modules), so the shell's sidebar
 * and breadcrumb name this module. The URL stays under QuantBT; the
 * `ai-native/*` route in the QuantBT module is unreachable and is the one-line
 * rollback. Routes:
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
 * panel that names the server's switch instead of a screen that cannot work.
 *
 * What this module never does: read authority from storage, render a fixture
 * switcher, or build a route from a string it was sent.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Link, Navigate, Route, Routes, useMatch } from "react-router-dom";

/* The frame the QuantBT module used to supply (see `AiNativeModule`). First, so aiNative.css still cascades after it. */
import "../../research/researchScreen.css";
import "../../research/researchScreenTouch.css";
import "../../research/researchPrint.css";
import { useSession } from "../../auth/session";
import { onSessionEnded } from "../../auth/sessionExpiry"; // S12-P4A (auth.expired, logout)
import { toAiNativeRefusal } from "./api/aiNativeRefusal";
import { actorKey, SESSION_WORKSPACE } from "./api/queryKeys";
import { AI_NATIVE_ROOT, readResultsPath, sessionPath, writePath } from "./routes";
import { QUANTBT_ROOT } from "../quantbt/routes"; // A3-G (B4)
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
import { useAiNativeAvailability } from "./state/entryAvailability"; // A3-G (B4)
import { ConversationProvider } from "./state/ConversationStore";
import { useViewState, ViewStateProvider } from "./state/ViewStateStore";
import { PreferencesProvider, useOptionalPreferences } from "./state/preferences"; // S12-P4B (QF-BE-12)
import { useSessionList, WorkspaceProvider } from "./state/WorkspaceStore";
import "./aiNative.css";

// S12-P4A (A2 §6.3, QE-T084): a session that ends (401 → auth expired, or logout) leaves no AI Native data in this tab.
/** Every AI Native entry this tab keeps in sessionStorage (composer drafts, view contexts, S12-P7 unsaved source buffers) — for one actor, or for all. */
export function clearAiNativeStorage(actor?: string): void {
  try {
    const prefix = actor === undefined ? "ai-native:" : null;
    const doomed: string[] = [];
    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const key = window.sessionStorage.key(index);
      if (key === null || !key.startsWith("ai-native:")) continue;
      if (prefix !== null || key.split(":")[2] === actor) doomed.push(key);
    }
    for (const key of doomed) window.sessionStorage.removeItem(key);
  } catch {
    /* storage unavailable: nothing was kept there */
  }
}

/** What the module shows once the Portal session ended: a typed state, no AI Native data, and the sign-in path. */
export const SESSION_ENDED_COPY = "Your Portal session ended · AI Native shows nothing until you sign in again · unsent text and view state in this tab were cleared";

function SessionEnded() {
  return (
    <div className="an-root" data-session-ended>
      <div className="an-banner" role="alert">
        <span className="an-chip red">session expired</span>
        <span>{SESSION_ENDED_COPY}</span>
        {/* The Portal's own sign-in (AuthGate Frame 01D / 01B) owns the re-login; a reload walks it from the current URL. */}
        <button type="button" className="an-btn accent" onClick={() => window.location.reload()}>
          Sign in again
        </button>
      </div>
    </div>
  );
}

/** A4-B (F77): the module's page heading, the registry title of feature `AI_NATIVE_LOOP`. */
export const MODULE_HEADING = "AI Native Loop";

/**
 * Registry-mounted, so this module brings the one thing the QuantBT module put
 * around it: `.research-screen` (DX-34, the 13 px type scale and the shell's
 * 24 px gutter), without `data-own-frame`. That module rendered no provider
 * this tree needs, its header was already off here, and
 * `useResearchDocumentTitle` names no AI Native path, so nothing else moves.
 */
export function AiNativeModule() {
  return (
    <div className="research-screen">
      {/* A4-B (F77, DX-477): the page's one h1. The Portal shell draws none for a registry module (ModuleHeader is each module's own),
          and AI Native draws no ModuleHeader, so the module names the page once, visually hidden; each focus 00–06 draws its h2. */}
      <h1 className="an-sr" data-module-heading>
        {MODULE_HEADING}
      </h1>
      <AiNativeRoot />
    </div>
  );
}

function AiNativeRoot() {
  const { principal } = useSession();
  const actor = actorKey(principal?.principalId);
  // S12-P4A: auth expired / logout → drop every AI Native query and tab copy, then render the typed state only.
  const queryClient = useQueryClient();
  const [ended, setEnded] = useState(false);
  useEffect(
    () =>
      onSessionEnded(() => {
        /* A 401 is reported while a refusal is read (in a render): the clean-up runs right after it, never inside it. */
        queueMicrotask(() => {
          queryClient.removeQueries({ queryKey: ["ai-native"] });
          clearAiNativeStorage();
          setEnded(true);
        });
      }),
    [queryClient],
  );
  /* Another identity in the same tab (logout → sign in as someone else): the previous actor's queries and copies go. */
  const previousActor = useRef(actor);
  useEffect(() => {
    const previous = previousActor.current;
    previousActor.current = actor;
    if (previous === actor) return;
    queryClient.removeQueries({ queryKey: ["ai-native", previous] });
    clearAiNativeStorage(previous);
    setEnded(false);
  }, [actor, queryClient]);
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
  const list = useSessionList(actor, { enabled: !ended });
  const refusal = list.error ? toAiNativeRefusal(list.error) : null;
  if (ended) return <SessionEnded />;
  if (refusal?.notEnabled) {
    return (
      <div className="an-root">
        <NeutralUnavailable refusal={refusal} title="AI Native Loop" />
        <OffReason />
      </div>
    );
  }

  return (
    <PreferencesProvider actor={actor} /* S12-P4B (QF-BE-12): the reader's own preferences, read once per mount */>
    <ViewStateProvider actor={actor}>
      <ContextPanelPreference />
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
    </PreferencesProvider>
  );
}

/**
 * A3-G (B4, F57): a deep link into AI Native while the server does not serve it says which switch is off (the flag, read
 * at boot, or the runtime off switch) and leads back to QuantBT. Not read (an older server): the refusal above stands alone.
 */
function OffReason() {
  const availability = useAiNativeAvailability();
  if (availability.state !== "unavailable") return null;
  return (
    <p className="mono an-note" data-off-reason={availability.reason}>
      {availability.words} <Link to={QUANTBT_ROOT}>Back to QuantBT</Link>
    </p>
  );
}

/**
 * S12-P4B (QF-BE-12, DX-P4B-05): `layout.context_panel` applied once per module mount when the preferences answer —
 * OPEN opens the agent column on its Context tab; COLLAPSED leaves Context for Conversation. The reader's picks win after that.
 */
function ContextPanelPreference() {
  const preferences = useOptionalPreferences()?.preferences ?? null;
  const { view, update } = useViewState();
  const applied = useRef(false);
  useEffect(() => {
    if (applied.current || preferences === null) return;
    applied.current = true;
    const panel = preferences.values.layout.context_panel;
    if (panel === "OPEN" && view.agentTab !== "context") update({ agentTab: "context" });
    if (panel === "COLLAPSED" && view.agentTab === "context") update({ agentTab: "conversation" });
  }, [preferences, update, view.agentTab]);
  return null;
}
