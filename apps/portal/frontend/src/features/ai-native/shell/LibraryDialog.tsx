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
 * What this never does: list a library the server does not publish, pick a
 * ref for the reader, or read anything.
 */

import { useId, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";

import type { ContextRef } from "../api/types";
import { HELPER_NOT_COMPUTED } from "../state/drafts";
import { resolveNavigationTarget, type NavigationTargetKey } from "../routes";
import { reasonKindOf } from "../state/disabledReason"; // S12-P4A
import { navigationState, useResolveNavigation } from "../state/navigation"; // S12-P4A
import { useOptionalWorkspace } from "../state/WorkspaceStore"; // S12-P4A
import { Drawer, DrawerSection } from "./Drawer";

export const LIBRARY_DIALOG = "Indicators, helpers and alphas";
export const LIBRARY_NOT_PUBLISHED = "portal library · NOT_PUBLISHED · no library read exists for AI Native";

/**
 * A button that opens one AI Native focus (or an allowlisted Research route) by target key; never a free path.
 * S12-P4A: the click goes through `navigation.resolve` (the server's row for that target gates it); a refusal is said beside it.
 */
export function OpenFocusButton({
  label,
  target,
  sessionRef,
  does,
  variant = "quiet",
  state,
}: {
  label: string;
  target: NavigationTargetKey;
  sessionRef: string | null;
  does: string;
  variant?: "quiet" | "accent" | "default";
  /** S12-P4A: history state the target reads (never in the URL). */
  state?: unknown;
}) {
  const go = useResolveNavigation();
  const snapshot = useOptionalWorkspace()?.snapshot ?? null;
  const reasonId = useId();
  const [refused, setRefused] = useState<string | null>(null);
  const path = resolveNavigationTarget(target, sessionRef);
  const gate = navigationState(snapshot?.available_actions, target);
  const reason = path === null ? "opens from a session" : gate.reason ?? refused;
  return (
    <>
      <button
        type="button"
        className={`an-btn ${variant === "default" ? "" : variant}`.trim()}
        title={does}
        disabled={path === null || !gate.enabled}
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
        <span id={reasonId} className="an-reason mono" role={refused && reason === refused ? "alert" : undefined} data-reason data-reason-kind={path === null ? "PRECONDITION" : gate.reasonCode ? reasonKindOf(gate.reasonCode) : "NOT_ENABLED"}>
          {label} · {reason}
        </span>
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
  state,
  className,
  title,
  children,
  style,
  ...data
}: {
  target: NavigationTargetKey;
  targetRef: string | null;
  state?: unknown;
  className?: string;
  title?: string;
  children: ReactNode;
  style?: CSSProperties;
  [dataAttribute: `data-${string}`]: string | boolean | undefined;
}) {
  const go = useResolveNavigation();
  const [refused, setRefused] = useState<string | null>(null);
  const reasonId = useId();
  const path = resolveNavigationTarget(target, targetRef);
  if (path === null) return null;
  return (
    <>
      <a
        href={path}
        className={className}
        title={title}
        style={style}
        aria-describedby={refused ? reasonId : undefined}
        {...data}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
          event.preventDefault();
          setRefused(null);
          void go(target, targetRef, state === undefined ? {} : { state }).then((outcome) => {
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

function refsOf(pins: readonly ContextRef[], kinds: readonly ContextRef["ref_kind"][]): ContextRef[] {
  return pins.filter((pin) => kinds.includes(pin.ref_kind));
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
  const alphas = refsOf(pins, ["ALPHA", "ALPHA_VERSION"]);
  const drafts = refsOf(pins, ["DRAFT"]);
  const runs = refsOf(pins, ["RUN"]);
  const line = (pin: ContextRef) => (
    <div key={`${pin.ref_kind}:${pin.ref}`} className="mono an-note" data-library-ref={pin.ref_kind}>
      {pin.ref_kind.toLowerCase()} · {pin.ref}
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
            {alphas.length > 0 ? alphas.map(line) : <div className="mono an-absent">no alpha pinned in this session</div>}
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
