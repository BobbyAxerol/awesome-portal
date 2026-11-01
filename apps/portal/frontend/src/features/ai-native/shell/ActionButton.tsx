/**
 * AI Native Loop — one rendered ActionAffordance (01_IA §17.3, §19.4).
 *
 * A disabled action always says why, in text on the page next to the button
 * and linked to it with `aria-describedby` — never only in a `title` a mouse
 * has to find (VD-V50-X-2). The reason is the server's typed `reason_code`
 * — one value of the closed `AI_NATIVE_REASON_*` enum (DX-31), read through
 * one copy table — or the caller's typed absence when the snapshot offers no
 * such action at all. The server's optional `reason_detail` sentence rides in
 * a details disclosure, never as the headline.
 *
 * What this component never does: decide that an action is allowed. It
 * renders what the affordance says; the dispatcher and the server decide.
 */

import { useId, type MouseEvent, type ReactNode } from "react";

import type { ActionAffordance } from "../api/types";
import { reasonText } from "../state/axes";
import { NOT_BUILT_PREFIX, reasonKindOf, type DisabledKind } from "../state/disabledReason"; // S12-P4A (A2 §2.1)

export interface ActionButtonProps {
  /** The snapshot's affordance for this action, or null when it offers none. */
  affordance: ActionAffordance | null;
  label: ReactNode;
  /** Text label for the reason line (`<label> · <reason>`). */
  reasonLabel: string;
  /** The typed reason shown when the snapshot offers no affordance at all. */
  absentReason?: string;
  /** What the action does, for the title. Never the only place a reason lives. */
  does?: string;
  onClick: () => void;
  pending?: boolean;
  variant?: "default" | "primary" | "quiet" | "accent";
  /** Extra local block (for example a missing input); shown like a disabled reason. */
  localReason?: string | null;
  /** S12-P4A: the kind of `absentReason` (default `NOT_ENABLED`: the session does not offer the action). */
  absentKind?: DisabledKind;
  /** S12-P4A: the kind of `localReason` (default `PRECONDITION`). */
  localKind?: DisabledKind;
}

/** What one affordance means on the page: enabled, the reason line, the detail disclosure. */
export interface ActionState {
  enabled: boolean;
  reason: string | null;
  detail: string | null;
  /** S12-P4A (A2 §2.1): the kind of `reason`; null when enabled. Hard-coded disabled states must name one (guard). */
  kind?: DisabledKind | null;
}

/** S12-P4A: a disabled state with its reason and kind (the only way a screen writes a hard-coded disabled control). */
export function blocked(reason: string, kind: DisabledKind): ActionState {
  return { enabled: false, reason, detail: null, kind };
}

/** S12-P4A: the words a reason is shown with (a `NOT_BUILT` reason says it is missing work). */
export function reasonWords(reason: string, kind: DisabledKind | null | undefined): string {
  return kind === "NOT_BUILT" ? `${NOT_BUILT_PREFIX} · ${reason}` : reason;
}

/**
 * The one reading of an affordance every control uses (DX-31): a local block
 * first, then the snapshot's typed reason, then the caller's typed absence.
 */
export function actionState(
  affordance: ActionAffordance | null,
  absentReason: string,
  localReason: string | null = null,
  kinds: { absentKind?: DisabledKind; localKind?: DisabledKind } = {},
): ActionState {
  const enabled = affordance !== null && affordance.enabled && localReason === null;
  const reason = localReason ?? (affordance === null ? absentReason : affordance.enabled ? null : reasonText(affordance.reason_code));
  const detail = localReason === null && affordance !== null && !affordance.enabled ? affordance.reason_detail ?? null : null;
  const kind: DisabledKind | null =
    reason === null
      ? null
      : localReason !== null
        ? kinds.localKind ?? "PRECONDITION"
        : affordance === null
          ? kinds.absentKind ?? "NOT_ENABLED"
          : reasonKindOf(affordance.reason_code);
  return { enabled, reason, detail, kind };
}

export function ActionButton({
  affordance,
  label,
  reasonLabel,
  absentReason = "not offered in this session",
  does,
  onClick,
  pending = false,
  variant = "default",
  localReason = null,
  absentKind,
  localKind,
}: ActionButtonProps) {
  const reasonId = useId();
  const { enabled, reason, detail, kind } = actionState(affordance, absentReason, localReason, { absentKind, localKind });
  const disabled = !enabled || pending;
  return (
    <span className="an-action" data-action-id={affordance?.action_id ?? "absent"}>
      <button
        type="button"
        className={`an-btn ${variant === "default" ? "" : variant}`.trim()}
        disabled={disabled}
        aria-describedby={reason ? reasonId : undefined}
        aria-busy={pending || undefined}
        title={does}
        onClick={onClick}
      >
        {label}
      </button>
      {reason ? (
        <span id={reasonId} className="an-reason mono" data-reason data-reason-kind={kind ?? undefined}>
          {reasonLabel} · {reasonWords(reason, kind)}
        </span>
      ) : null}
      {detail ? (
        <details className="an-reason-detail mono" data-reason-detail>
          <summary>details</summary>
          {detail}
        </details>
      ) : null}
    </span>
  );
}

/**
 * A control that exists on the hi-fi but has no affordance in ANX-01 (Pause,
 * Steer, Branch, Use template…). Rendered disabled with its typed reason, not
 * hidden, so the reader sees what exists and why it cannot be used yet.
 */
export function AbsentAction({
  label,
  reason,
  kind,
  does,
  variant = "default",
  detail = null,
}: {
  label: ReactNode;
  reason: string;
  /** S12-P4A (A2 §2.1): required — a disabled control names whether it is missing work or a typed rule. */
  kind: DisabledKind;
  does?: string;
  variant?: "default" | "primary" | "quiet" | "accent";
  /** S12-P29: the server's `reason_detail`, in the same disclosure as `ActionButton`; `reason` stays the headline. */
  detail?: string | null;
}) {
  const reasonId = useId();
  return (
    <span className="an-action" data-action-id="absent">
      <button
        type="button"
        className={`an-btn ${variant === "default" ? "" : variant}`.trim()}
        disabled
        aria-describedby={reasonId}
        title={does}
      >
        {label}
      </button>
      <span id={reasonId} className="an-reason mono" data-reason data-reason-kind={kind}>
        {typeof label === "string" ? `${label} · ` : ""}
        {reasonWords(reason, kind)}
      </span>
      {detail ? (
        <details className="an-reason-detail mono" data-reason-detail>
          <summary>details</summary>
          {detail}
        </details>
      ) : null}
    </span>
  );
}

/** One control of a compact row: its label, its state and what a click does. */
export interface RowControl {
  /** Stable key and the text label of the reason line. */
  name: string;
  label: ReactNode;
  /** Accessible name when the label is an icon. */
  ariaLabel?: string;
  state: ActionState;
  does?: string;
  pending?: boolean;
  variant?: "default" | "primary" | "quiet" | "accent";
  /** Receives the click (PV7 F-04: a control that opens a dialog names itself as the focus-return target). */
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  actionId?: string;
}

/**
 * A compact row of controls with ONE reason line and ONE details disclosure
 * (DX-43, DX-45): every disabled control is linked by `aria-describedby` to
 * the shared line, which names it (`Stop agent · agent idle · Pause · …`).
 * The line sits under the row and never wraps it (the composer's line wraps
 * to two lines at most, N1); server details sit in the disclosure below the
 * line, outside the row. `extra` renders inside the row between the leading
 * and trailing controls (the composer's mode switch and note).
 */
export function ActionRow({
  lead = [],
  trail,
  extra,
  className,
  label,
  reasonClassName = "an-row-reason",
}: {
  lead?: readonly RowControl[];
  trail: readonly RowControl[];
  extra?: ReactNode;
  className: string;
  label?: string;
  reasonClassName?: string;
}) {
  const reasonId = useId();
  const all = [...lead, ...trail];
  const reasons = all.filter((control) => control.state.reason !== null);
  const details = all.filter((control) => control.state.detail !== null);
  /* Controls that share a reason share one clause: `Pause · Steer · Branch · no experiment…` (hi-fi). */
  const groups: { names: string[]; reason: string; kind: DisabledKind }[] = [];
  for (const control of reasons) {
    const reason = control.state.reason as string;
    const kind = control.state.kind ?? "PRECONDITION";
    const group = groups.find((item) => item.reason === reason && item.kind === kind);
    if (group) group.names.push(control.name);
    else groups.push({ names: [control.name], reason, kind });
  }
  const line = groups.map((group) => `${group.names.join(" · ")} · ${reasonWords(group.reason, group.kind)}`).join(" · ");
  const lineKinds = [...new Set(groups.map((group) => group.kind))].join(" ");
  const button = (control: RowControl) => (
    <button
      key={control.name}
      type="button"
      className={`an-btn ${control.variant && control.variant !== "default" ? control.variant : ""}`.trim()}
      disabled={!control.state.enabled || control.pending === true}
      aria-label={control.ariaLabel}
      aria-describedby={control.state.reason ? reasonId : undefined}
      aria-busy={control.pending || undefined}
      title={control.does}
      data-action-id={control.actionId ?? "absent"}
      data-reason-kind={control.state.reason ? control.state.kind ?? "PRECONDITION" : undefined}
      onClick={control.onClick}
    >
      {control.label}
    </button>
  );
  return (
    <>
      <div className={className} role={label ? "group" : undefined} aria-label={label}>
        {lead.map(button)}
        {extra}
        {trail.map(button)}
      </div>
      <div id={reasonId} className={`${reasonClassName} mono`} title={line || undefined} data-reason={line ? "" : undefined} data-reason-kind={lineKinds || undefined}>
        {line}
      </div>
      {details.length > 0 ? (
        <details className="an-reason-detail mono" data-reason-detail>
          <summary>details</summary>
          {details.map((control) => (
            <div key={control.name}>
              {control.name} · {control.state.detail}
            </div>
          ))}
        </details>
      ) : null}
    </>
  );
}
