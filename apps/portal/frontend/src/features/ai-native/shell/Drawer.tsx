/**
 * AI Native Loop — the side drawer dialog (hi-fi 05 `Details`, spec 05 §8.5).
 *
 * The same modal pattern as the shell's Expand dialog, narrower (460 px):
 * `role="dialog"` with `aria-modal`, focus moves to `Close` on open, Tab stays
 * inside (`trapTab`), `Esc` or `Close` closes it and focus goes back to the
 * control that opened it.
 *
 * What the drawer never does: fetch, decide what it shows, or keep anything
 * after it closes. It is view state only; no compute runs when it opens.
 */

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

import { trapTab } from "./AiNativeShell";

export function Drawer({
  label,
  title,
  onClose,
  children,
}: {
  /** Accessible name of the dialog (`Details`). */
  label: string;
  /** Head line (`Details · run_…`). */
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const close = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    close.current?.focus();
    return () => {
      /* Focus returns to the opener (drawer first, then the layout). */
      if (opener && opener.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    /* S12-P22: a focused control that turns disabled leaves focus on the body, where the panel's handler hears nothing. */
    const stranded = (event: globalThis.KeyboardEvent) => {
      if (document.activeElement !== document.body) return;
      if (event.key === "Escape") onClose();
      if (event.key === "Tab") {
        event.preventDefault();
        close.current?.focus();
      }
    };
    document.addEventListener("keydown", stranded);
    return () => document.removeEventListener("keydown", stranded);
  }, [onClose]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    trapTab(event, panel.current);
  };

  return (
    <div className="an-expand" data-drawer={label}>
      <div className="an-expand-backdrop" onClick={onClose} aria-hidden="true" />
      <div ref={panel} className="an-drawer-panel" role="dialog" aria-modal="true" aria-label={label} onKeyDown={onKeyDown}>
        <div className="an-expand-head">
          <span className="mono an-drawer-title">{title}</span>
          <span style={{ flex: 1 }} />
          <span className="mono an-note">Esc</span>
          <button ref={close} type="button" className="an-btn quiet" aria-label="Close" title="close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="an-drawer-body">{children}</div>
      </div>
    </div>
  );
}

/** One titled section of a drawer (`binding`, `receipts`, `exposure`…). */
export function DrawerSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="an-lbl an-drawer-section">{title}</div>
      {children}
    </section>
  );
}
