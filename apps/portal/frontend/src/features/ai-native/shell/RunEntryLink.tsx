/**
 * A3-G (A3 §12.1 B1, §12.2 AP-03, U-R7) · the AI Native entry a Research screen
 * draws on one run: Run Library rows, Run Progress, Execute Replay.
 *
 *  - The run's own AI Native session, when an AI Native command admitted it and
 *    the reader owns that session: `Open in AI Native` (04 Verify on that
 *    session, Back to the origin screen).
 *  - Otherwise `Discuss this run` (01 Start with the run in scope; nothing is
 *    created before the first Send), with the origin fact beside it when the
 *    run came from AI Native but its session is not the reader's.
 *  - AI Native off on this server: a word with the reason, never a link.
 *  - W3A (QF-05-14) `target="read"` (Attempt Lineage): the reader's own session
 *    opens on 05 Read Results instead, with the run offered there (05 pins it
 *    only when the person says so); everything else is as above.
 *
 * Every id travels through `aiNativeEntryPath` (percent-encoded, allowlisted
 * target and origin); the server checks access when the screen opens. AI Native
 * itself is bound to the Portal session's workspace (DX-P2B-06).
 */

import type { CSSProperties } from "react";

/* The Research screens' own link: an explicit `?workspace_id=` scope travels with it, as on every Research link. */
import { ResearchScopedLink as Link } from "../../../research/ResearchScopedLink";
import type { AiNativeAvailabilityView, RunOriginsView } from "../state/entryAvailability";
import { aiNativeEntryPath, ENTRY_LINK_TITLES, type ReturnOrigin } from "../state/returnContext";

const LINK: CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 10, textTransform: "uppercase", letterSpacing: ".05em", color: "var(--accent)" };
const WORD: CSSProperties = { ...LINK, color: "var(--ink-faint)", fontStyle: "italic" };

export const RUN_ENTRY_COPY = {
  open: "Open in AI Native",
  discuss: "Discuss this run",
  off: "AI Native off",
  otherWorkspace: "AI Native · other workspace",
  notOwner: "from AI Native · another member's session",
  noSession: "from AI Native · no session",
  openTitle: "opens 04 Verify on the AI Native session that ran this run · the server checks access then",
  openRead: "Open in 05 Read",
  openReadTitle: "opens 05 Read Results on the AI Native session that ran this run · its run and evidence lane are the session's · this run is offered to pin if the session pins another · the server checks access then",
  notOwnerTitle: "an AI Native command of this workspace admitted this run; its session belongs to another member, so it is not named here",
  noSessionTitle: "an AI Native command of this workspace admitted this run; its experiment has no session to open",
} as const;

export function RunEntryLink({ runId, availability, origins, from, fromRef, target = "verify" }: {
  runId: string;
  /** W3A (QF-05-14): where the reader's own session opens; `read` = 05 Read Results with the run offered (Attempt Lineage). */
  target?: "verify" | "read";
  availability: AiNativeAvailabilityView;
  /** Absent: this screen reads no origins (a single-run screen), so only `Discuss this run` is offered. */
  origins?: RunOriginsView;
  from: ReturnOrigin;
  /** The origin's own ref (the run for the per-run screens; none for the Run Library). */
  fromRef?: string | null;
}) {
  if (availability.state === "unavailable") {
    return <span data-ai-native-entry="off" data-reason-code={availability.reason} title={availability.words} style={WORD}>{RUN_ENTRY_COPY.off}</span>;
  }
  if (origins?.state === "other-workspace") {
    /* A3-G F20: no link that would open a session whose run read answers 404; the reason instead. */
    return <span data-ai-native-entry="other-workspace" title={origins.words} style={WORD}>{RUN_ENTRY_COPY.otherWorkspace}</span>;
  }
  const origin = origins?.state === "read" ? origins.byRun.get(runId) ?? null : null;
  const discuss = (
    <Link to={aiNativeEntryPath("ai_native_start", { run: runId, from, fromRef: fromRef ?? null })} data-ai-native-entry="discuss" data-action="discuss-run"
      title={ENTRY_LINK_TITLES.discuss_run} style={LINK}>
      {RUN_ENTRY_COPY.discuss}
    </Link>
  );
  if (origin?.origin === "AI_NATIVE" && origin.session_access === "OWNER" && origin.session_id && target === "read") {
    return (
      <Link to={aiNativeEntryPath("ai_native_read", { ref: origin.session_id, run: runId, from, fromRef: fromRef ?? null })} data-ai-native-entry="session-read"
        data-action="open-ai-native-read" data-experiment={origin.experiment_id ?? undefined} title={RUN_ENTRY_COPY.openReadTitle} style={LINK}>
        {RUN_ENTRY_COPY.openRead}
      </Link>
    );
  }
  if (origin?.origin === "AI_NATIVE" && origin.session_access === "OWNER" && origin.session_id) {
    return (
      <Link to={aiNativeEntryPath("ai_native_verify", { ref: origin.session_id, from, fromRef: fromRef ?? null })} data-ai-native-entry="session"
        data-action="open-ai-native-session" data-experiment={origin.experiment_id ?? undefined} title={RUN_ENTRY_COPY.openTitle} style={LINK}>
        {RUN_ENTRY_COPY.open}
      </Link>
    );
  }
  const fact = origin?.origin === "AI_NATIVE"
    ? origin.session_access === "NOT_OWNER" ? [RUN_ENTRY_COPY.notOwner, RUN_ENTRY_COPY.notOwnerTitle] : [RUN_ENTRY_COPY.noSession, RUN_ENTRY_COPY.noSessionTitle]
    : null;
  return (
    <span className="inline-flex items-baseline" style={{ gap: 8 }} data-run-origin={origin?.origin ?? (origins === undefined ? undefined : origins.state)}
      title={origins?.state === "not-read" ? origins.words : undefined}>
      {fact ? <span data-ai-native-origin={origin?.session_access ?? undefined} title={fact[1]} style={WORD}>{fact[0]}</span> : null}
      {discuss}
    </span>
  );
}
