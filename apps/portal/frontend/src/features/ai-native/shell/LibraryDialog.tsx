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

import { useState } from "react";
import { useNavigate } from "react-router-dom";

import type { ContextRef } from "../api/types";
import { HELPER_NOT_COMPUTED } from "../state/drafts";
import { resolveNavigationTarget, type NavigationTargetKey } from "../routes";
import { Drawer, DrawerSection } from "./Drawer";

export const LIBRARY_DIALOG = "Indicators, helpers and alphas";
export const LIBRARY_NOT_PUBLISHED = "portal library · NOT_PUBLISHED · no library read exists for AI Native";

/** A button that opens one AI Native focus (or an allowlisted Research route) by target key; never a free path. */
export function OpenFocusButton({
  label,
  target,
  sessionRef,
  does,
  variant = "quiet",
}: {
  label: string;
  target: NavigationTargetKey;
  sessionRef: string | null;
  does: string;
  variant?: "quiet" | "accent" | "default";
}) {
  const navigate = useNavigate();
  const path = resolveNavigationTarget(target, sessionRef);
  return (
    <button
      type="button"
      className={`an-btn ${variant === "default" ? "" : variant}`.trim()}
      title={does}
      disabled={path === null}
      data-open-focus={target}
      onClick={() => (path ? navigate(path) : undefined)}
    >
      {label}
    </button>
  );
}

function refsOf(pins: readonly ContextRef[], kinds: readonly ContextRef["ref_kind"][]): ContextRef[] {
  return pins.filter((pin) => kinds.includes(pin.ref_kind));
}

/** The toolbar button and its dialog. */
export function LibraryButton({ label, pins, sessionId }: { label: string; pins: readonly ContextRef[]; sessionId: string | null }) {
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
      <button type="button" className="an-btn quiet" aria-haspopup="dialog" title={`${LIBRARY_DIALOG} · what this session pins and where each is worked on`} onClick={() => setOpen(true)} data-library-open={label}>
        {label}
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
