/**
 * AI Native Loop — the `Indicators, helpers and alphas` picker and the
 * open-a-focus button (S11-A1, required no-op sweep · F5-22 picker popover).
 *
 * The toolbar `Indicators` / `Alphas` of 01 and 05 open one dialog (the
 * hi-fi's `Indicators, helpers and alphas`, same modal pattern as Details):
 * what the session pins (alpha, version, draft, run) verbatim, helper plots
 * as the typed NOT_COMPUTED of BR-51, and the focus where each family is
 * worked on (02 Write for studies and drafts, 03 Refine for a draft, Alpha
 * Import). Every link goes through the module's allowlisted route builders.
 *
 * S12-P22B (QF-01-05): the alphas section also pins. It reads the registered
 * alphas (`GET authoring/sources`) while the dialog is open, one row per
 * alpha, with `Pin to session` or `Unpin` (`context.update` at the snapshot's
 * revision). A row changes only when the snapshot read says so.
 *
 * S12-P29A (F47): `Next page` follows the server's cursor, one click per page;
 * rows stay in the server's order and a refused page keeps what was read.
 *
 * What this never does: list a library the server does not publish, or pick a
 * ref for the reader.
 */

import { useEffect, useId, useMemo, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";

import { aiNativeRefusalState, toAiNativeRefusal } from "../api/aiNativeRefusal";
import type { ContextRef } from "../api/types";
import { DOCK_SESSION_WAIT, HELPER_NOT_COMPUTED, useAuthoringSources, useRegisteredPages } from "../state/drafts";
import { resolveNavigationTarget, type NavigationTargetKey, type NewRunBinding } from "../routes";
import { reasonKindOf } from "../state/disabledReason"; // S12-P4A
import { reasonText } from "../state/axes"; // S12-A3I
import { navigationState, useResolveNavigation } from "../state/navigation"; // S12-P4A
import { findAffordance } from "../api/actionDispatcher"; // S12-P22B
import { probeSources } from "../state/verify"; // S12-P22B
import { useOptionalWorkspace } from "../state/WorkspaceStore"; // S12-P4A
import { ActionButton } from "./ActionButton"; // S12-P22B
import { Drawer, DrawerSection } from "./Drawer";
import { StateNotice } from "./StateNotice"; // S12-P22B

export const LIBRARY_DIALOG = "Indicators, helpers and alphas";
export const LIBRARY_NOT_PUBLISHED = "portal library · NOT_PUBLISHED · no library read exists for AI Native";

/**
 * A button that opens one AI Native focus (or an allowlisted Research route) by target key; never a free path.
 * S12-P4A: the click goes through `navigation.resolve` (the server's row for that target gates it); a refusal is said beside it.
 */
/**
 * S12-A3I (F63): the block a target's own action puts on a route to it, or null when the route stays open.
 * A4-B (QA-04, F63): every disabled row blocks, a precondition too (no draft, no proposal, no plan): the server's row already
 * reads the affordance, the runtime, the actor's permission and the session's context, so a tool is open exactly when it is.
 */
export function requiredGate(actions: readonly { action_id: string; enabled: boolean; reason_code: string; reason_detail?: string | null }[], actionId: string): ReturnType<typeof navigationState> | null {
  const row = actions.find((item) => item.action_id === actionId) ?? null;
  if (row === null) return { enabled: false, reason: `${actionId} is not offered in this session`, reasonCode: null, detail: null };
  if (row.enabled) return null;
  return { enabled: false, reason: reasonText(row.reason_code), reasonCode: row.reason_code, detail: row.reason_detail ?? null };
}

export function OpenFocusButton({
  label,
  target,
  sessionRef,
  does,
  variant = "quiet",
  state,
  requires,
}: {
  label: string;
  target: NavigationTargetKey;
  sessionRef: string | null;
  does: string;
  variant?: "quiet" | "accent" | "default";
  /** S12-P4A: history state the target reads (never in the URL). */
  state?: unknown;
  /**
   * S12-A3I (F63, A3 §13.2): the session action the target screen performs for this tool. Without it in the snapshot (switched
   * off here) or with a disabled row the tool is disabled with that row's reason. A4-B (QA-04): a precondition too (no draft yet,
   * no proposal yet): the tool is never open beside a reason that says there is nothing for it to do.
   */
  requires?: string;
}) {
  const go = useResolveNavigation();
  const snapshot = useOptionalWorkspace()?.snapshot ?? null;
  const reasonId = useId();
  const [refused, setRefused] = useState<string | null>(null);
  const path = resolveNavigationTarget(target, sessionRef);
  const routeGate = navigationState(snapshot?.available_actions, target);
  /* A4-B (QA-04): a tool that performs a session action needs the session (its action rows live in its snapshot): with none it
     opens from a session; with one whose snapshot is not read yet it cannot say its action's state, so it waits. Both are local. */
  const noSession = requires !== undefined && sessionRef === null;
  const waiting = routeGate.enabled && requires !== undefined && snapshot === null && sessionRef !== null;
  const gate = waiting ? { enabled: false, reason: DOCK_SESSION_WAIT, reasonCode: null, detail: null }
    : !routeGate.enabled || requires === undefined || snapshot === null ? routeGate
      : requiredGate(snapshot.available_actions, requires) ?? routeGate;
  const blocked = path === null || noSession;
  const reason = blocked ? "opens from a session" : gate.reason ?? refused;
  /* A local precondition; a server row keeps its typed kind; a missing row is NOT_ENABLED. */
  const kind = blocked || waiting ? "PRECONDITION" : gate.reasonCode ? reasonKindOf(gate.reasonCode) : "NOT_ENABLED";
  return (
    <>
      <button
        type="button"
        className={`an-btn ${variant === "default" ? "" : variant}`.trim()}
        title={does}
        disabled={blocked || !gate.enabled}
        aria-describedby={reason ? reasonId : undefined}
        data-open-focus={target}
        onClick={() => {
          setRefused(null);
          void go(target, sessionRef, state === undefined ? {} : { state }).then((outcome) => {
            if (outcome.kind === "refused") setRefused(outcome.reason);
          });
        }}
      >
        {label}
      </button>
      {reason ? (
        <span id={reasonId} className="an-reason mono" role={refused && reason === refused ? "alert" : undefined} data-reason data-reason-kind={kind} data-reason-for={label}>
          {label} · {reason}
        </span>
      ) : null}
      {/* A4-B: the server's own detail of the row, in the disclosure every action uses (`ActionButton`). */}
      {!blocked && !gate.enabled && gate.detail ? (
        <details className="an-reason-detail mono" data-reason-detail>
          <summary>details</summary>
          {gate.detail}
        </details>
      ) : null}
    </>
  );
}

/**
 * S12-P4A: a link (real `href`, so open-in-new-tab and the link role stay) whose plain click goes through
 * `navigation.resolve`; the href itself is built by the allowlisted route builder, never from a server string.
 * A modified click (new tab / window) is left to the browser. A refusal is said beside the link.
 */
export function ResolveLink({
  target,
  targetRef,
  binding = null,
  state,
  className,
  title,
  children,
  style,
  "aria-label": ariaLabel,
  ...data
}: {
  target: NavigationTargetKey;
  targetRef: string | null;
  /** The alpha + version a version-scoped target reads (`new_run`, `attempt_lineage`). */
  binding?: NewRunBinding | null;
  state?: unknown;
  className?: string;
  title?: string;
  children: ReactNode;
  style?: CSSProperties;
  /** Needed where several rows print the same `open ›`. */
  "aria-label"?: string;
  [dataAttribute: `data-${string}`]: string | boolean | undefined;
}) {
  const go = useResolveNavigation();
  const [refused, setRefused] = useState<string | null>(null);
  const reasonId = useId();
  const path = resolveNavigationTarget(target, targetRef, binding);
  if (path === null) return null;
  return (
    <>
      <a
        href={path}
        className={className}
        title={title}
        style={style}
        aria-label={ariaLabel}
        aria-describedby={refused ? reasonId : undefined}
        {...data}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
          event.preventDefault();
          setRefused(null);
          void go(target, targetRef, { ...(state === undefined ? {} : { state }), ...(binding ? { binding } : {}) }).then((outcome) => {
            if (outcome.kind === "refused") setRefused(outcome.reason);
          });
        }}
      >
        {children}
      </a>
      {refused ? (
        <span id={reasonId} className="an-reason mono" role="alert" data-reason data-reason-kind="NOT_ENABLED">
          not opened · {refused}
        </span>
      ) : null}
    </>
  );
}

/** A3-G B3: how many registered pages the Library reads to find a pinned version's alpha (a pin made before A3-W2C carries none). */
export const VERSION_SEEK_PAGES = 10;
export const VERSION_ALPHA_NOT_READ = "this version's pin carries no confirmed alpha and the registered pages read do not name it · Attempt Lineage needs the alpha · nothing is guessed from a name";

function refsOf(pins: readonly ContextRef[], kinds: readonly ContextRef["ref_kind"][]): ContextRef[] {
  return pins.filter((pin) => kinds.includes(pin.ref_kind));
}

/** S12-P22B (QF-01-05): the session's alpha pins and the registered alphas, each with its pin control. */
function AlphaPins({ pins, sessionId }: { pins: readonly ContextRef[]; sessionId: string | null }) {
  const workspace = useOptionalWorkspace();
  const snapshot = workspace?.snapshot ?? null;
  const sources = useAuthoringSources(workspace?.actor ?? "", workspace?.workspaceKey ?? "", workspace !== null && sessionId !== null);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const paged = useRegisteredPages(sources.data?.body ?? null); // S12-P29A (F47)
  const body = paged.sources;
  const pinned = refsOf(pins, ["ALPHA", "ALPHA_VERSION"]);
  const registered = useMemo(() => [...new Set(probeSources(body).map((row) => row.alphaId))], [body]);
  const rows: ContextRef[] = [...pinned, ...registered.filter((alphaId) => !pinned.some((pin) => pin.ref_kind === "ALPHA" && pin.ref === alphaId)).map((alphaId) => ({ ref_kind: "ALPHA" as const, ref: alphaId }))];
  const affordance = snapshot ? findAffordance(snapshot.available_actions, "context.update") : null;
  /* A3-W2C B3: the server confirms a version pin's alpha against the registry when it is pinned (`alpha_id`); that pairing
     is used as given. A pin without one (made before, or a version the registry did not answer) falls back to A3-G's read. */
  const versionBinding = (pin: ContextRef): NewRunBinding | null => {
    if (pin.alpha_id) return { alpha_id: pin.alpha_id, alpha_version_id: pin.ref };
    const row = probeSources(body).find((item) => item.versionId === pin.ref);
    return row ? { alpha_id: row.alphaId, alpha_version_id: pin.ref } : null;
  };
  /* A3-G B3: otherwise its alpha is read, never guessed: the server's registered pages pair each version with its alpha.
     While a pinned version is not on the pages held, the next page is read (at most VERSION_SEEK_PAGES pages, one at a
     time); past that, or with no page left, the row says why it links nowhere. */
  const unresolved = pinned.some((pin) => pin.ref_kind === "ALPHA_VERSION" && versionBinding(pin) === null);
  const seeking = unresolved && body?.registered.availability === "AVAILABLE" && Boolean(body.registered.next_cursor)
    && paged.refusal === null && paged.pageCount < VERSION_SEEK_PAGES;
  useEffect(() => {
    if (seeking && !paged.pending) void paged.next();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one read per page count; `next` changes identity each render
  }, [seeking, paged.pageCount, paged.pending]);
  const write = async (patch: { pin: ContextRef[] } | { unpin: ContextRef[] }) => {
    if (workspace === null || sessionId === null || snapshot === null || pending) return;
    setRefusal(null);
    setPending(true);
    try {
      const outcome = await workspace.dispatcher.dispatch(affordance, { action_id: "context.update", sessionId, ...patch });
      if (outcome.kind === "conflict") workspace.reportConflict(outcome.refusal);
      if (outcome.kind === "ok") {
        void workspace.refetchSnapshot();
        return;
      }
      setRefusal(`context not changed · ${outcome.kind === "refused" || outcome.kind === "conflict" ? outcome.refusal.message : "context.update is not offered here"}`);
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      {rows.map((ref) => {
        const isPinned = pinned.includes(ref);
        const label = isPinned ? "Unpin" : "Pin to session";
        return (
          <div key={`${ref.ref_kind}:${ref.ref}`} className="an-kv" data-library-alpha={ref.ref} data-library-ref={ref.ref_kind}>
            <span className="k mono" style={{ width: 96 }}>
              {ref.ref_kind.toLowerCase()}
            </span>
            <span className="v mono">{ref.ref}</span>
            {/* An alpha opens its Lineage; a version only when the registered list names its alpha (a version pin carries no alpha id). */}
            {ref.ref_kind === "ALPHA_VERSION" && ref.alpha_id ? (
              <span className="mono an-note" data-library-version-alpha={ref.alpha_id} title="the alpha the registry paired with this version when it was pinned">
                alpha {ref.alpha_id}
              </span>
            ) : null}
            {ref.ref_kind === "ALPHA_VERSION" && versionBinding(ref) === null ? (
              <span className="mono an-absent" data-library-version-unresolved={ref.ref} title={VERSION_ALPHA_NOT_READ}>
                {seeking ? "reading its alpha…" : "alpha not read"}
              </span>
            ) : null}
            <ResolveLink
              target="attempt_lineage"
              targetRef={ref.ref_kind === "ALPHA" ? ref.ref : null}
              binding={ref.ref_kind === "ALPHA_VERSION" ? versionBinding(ref) : null}
              className="an-btn quiet mono an-drawer-link"
              aria-label={`open ${ref.ref} in Attempt Lineage`}
              title={`opens ${ref.ref} in QuantBT Attempt Lineage · nothing is pinned or run`}
              data-library-open-alpha={ref.ref}
            >
              open ›
            </ResolveLink>
            <ActionButton
              affordance={affordance}
              label={label}
              reasonLabel={`${label} ${ref.ref}`}
              absentReason="context.update not offered in this session"
              does={`context.update · ${isPinned ? "unpins" : "pins"} ${ref.ref_kind} ${ref.ref} · the next turn ${isPinned ? "no longer reads it" : "reads it"} · nothing runs`}
              variant="quiet"
              pending={pending}
              onClick={() => void write(isPinned ? { unpin: [{ ref_kind: ref.ref_kind, ref: ref.ref }] } : { pin: [ref] })}
            />
          </div>
        );
      })}
      {pinned.length === 0 ? <div className="mono an-absent">no alpha pinned in this session</div> : null}
      {sessionId === null ? (
        <div className="mono an-absent">no session yet · a pin belongs to a session</div>
      ) : (
        <div data-library-registered>
          {sources.error ? <StateNotice title="Registered alphas" state={aiNativeRefusalState(toAiNativeRefusal(sources.error))} /> : null}
          {!sources.error && body === null ? <span className="mono an-note">reading the registered alphas…</span> : null}
          {body?.registered.availability === "UNAVAILABLE" ? <span className="mono an-absent">registered alphas · {body.registered.absence?.code ?? "UNAVAILABLE"}</span> : null}
          {body?.registered.availability === "AVAILABLE" && body.registered.entries.length === 0 ? <span className="mono an-absent">no registered alpha yet · register one on 03</span> : null}
          {body?.registered.next_cursor || paged.pageCount > 1 ? (
            <span className="mono an-note">
              {paged.pageCount === 1 ? "first page" : `${paged.pageCount} pages`} · {body?.registered.entries.length} of {body?.registered.total ?? "a total not published"} registered versions
            </span>
          ) : null}
          {body?.registered.next_cursor ? (
            <button type="button" className="an-btn quiet" title="reads the next page of registered versions · nothing is pinned" disabled={paged.pending} aria-busy={paged.pending || undefined} onClick={() => void paged.next()} data-library-next-page>
              Next page
            </button>
          ) : null}
          {paged.refusal ? (
            <span className="an-reason mono" role="alert" data-library-page-refusal>
              {paged.refusal}
            </span>
          ) : null}
        </div>
      )}
      {refusal ? (
        <span className="an-reason mono" role="alert" data-library-pin-refusal>
          {refusal}
        </span>
      ) : null}
    </>
  );
}

/** The toolbar button and its dialog. */
export function LibraryButton({
  label,
  pins,
  sessionId,
  content,
  className = "an-btn quiet",
  title,
}: {
  label: string;
  pins: readonly ContextRef[];
  sessionId: string | null;
  /** S12-P4A (QF-SH-23): what the opener shows instead of `label` (the shell's identity bar); `label` stays its accessible name. */
  content?: ReactNode;
  className?: string;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const drafts = refsOf(pins, ["DRAFT"]);
  const runs = refsOf(pins, ["RUN"]);
  const line = (pin: ContextRef) => (
    <div key={`${pin.ref_kind}:${pin.ref}`} className="mono an-note" data-library-ref={pin.ref_kind}>
      {pin.ref_kind.toLowerCase()} · {pin.ref}
      {pin.ref_kind === "RUN" ? (
        <ResolveLink target="evidence_hub" targetRef={pin.ref} className="an-btn quiet mono an-drawer-link" aria-label={`open ${pin.ref} in the Evidence Hub`} title={`opens ${pin.ref} in the QuantBT Evidence Hub · read-only`} data-library-open-run={pin.ref}>
          open ›
        </ResolveLink>
      ) : null}
    </div>
  );
  return (
    <>
      <button
        type="button"
        className={className}
        aria-haspopup="dialog"
        aria-label={content !== undefined ? label : undefined}
        title={title ?? `${LIBRARY_DIALOG} · what this session pins and where each is worked on`}
        onClick={() => setOpen(true)}
        data-library-open={label}
      >
        {content ?? label}
      </button>
      {open ? (
        <Drawer label={LIBRARY_DIALOG} title={LIBRARY_DIALOG} onClose={() => setOpen(false)}>
          <DrawerSection title="alphas">
            <AlphaPins pins={pins} sessionId={sessionId} />
            <OpenFocusButton label="Open Alpha Import" target="alpha_import" sessionRef={null} does="opens Alpha Import · nothing is carried" />
          </DrawerSection>
          <DrawerSection title="drafts">
            {drafts.length > 0 ? drafts.map(line) : <div className="mono an-absent">no draft pinned in this session</div>}
            <OpenFocusButton label="Open 02 Write" target="ai_native_write" sessionRef={sessionId} does="opens 02 Write · Blank study, Start from template, Pick a source and Import source are there" />
            {drafts.length > 0 ? <OpenFocusButton label="Open 03 Refine" target="ai_native_refine" sessionRef={sessionId} does="opens 03 Refine on this session's draft" /> : null}
          </DrawerSection>
          <DrawerSection title="indicators">
            <div className="mono an-note">indicator studies run as analyses on 02 Write · formula or code · no alpha needed</div>
            {runs.length > 0 ? runs.map(line) : null}
          </DrawerSection>
          <DrawerSection title="helpers">
            <div className="mono an-absent" data-library-helpers>
              {HELPER_NOT_COMPUTED}
            </div>
            <div className="mono an-absent">{LIBRARY_NOT_PUBLISHED}</div>
          </DrawerSection>
        </Drawer>
      ) : null}
    </>
  );
}
