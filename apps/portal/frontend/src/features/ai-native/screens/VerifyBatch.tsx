/**
 * AI Native Loop — 04 Verify with QuantBT, batch pieces (S6-A1; spec
 * `docs/screens/04_verify_with_quantbt.md` §3 A2 / A3, §8.4 `Expand` node
 * table and plan JSON, Details drawer; hi-fi views `agent` / `recover`,
 * layout only; S6_COMMON DX-166…DX-184; lead answers Q-05, Q-06, Q-07).
 *
 * Presentational parts `VerifyProbe` composes when the head plan is a
 * `FIXED_WINDOW_BATCH`: the node table (a real table with a caption, one
 * selection button per row), the attention list, the plan JSON in the C03
 * shape, the per-window comparisons and the grant section of Details, and
 * one confirm dialog (revoke, cancel) that moves focus to the safe button and
 * gives it back to the opener on `Esc`.
 *
 * What these parts never do: fetch, write, decide whether an action is
 * allowed (they render the affordance state they are given), show a run the
 * server did not name, or claim that a revoke or a pause cancels a run.
 */

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

import type { AiNativeApproval, AiNativeApprovalRevocation, AiNativeCommandRead, AiNativeDispatchRemainingResult, AiNativeNodeAttention, AiNativeNodeView, AiNativePlanRevision } from "../api/types";
import { trapTab } from "../shell/AiNativeShell";
import { DrawerSection } from "../shell/Drawer";
import { runLabel, utcFull, utcTime } from "../state/verify";
import { nodeLabel, planJson, revokeScope, STAGE_INTENT } from "../state/verifyBatch";
import { Kv } from "./StartResearch";
import { LOCAL_DISABLED_REASON } from "../state/disabledReason"; // S9-F12

/* ------------------------------------------------------------ node table */

function runCell(node: AiNativeNodeView, read: AiNativeCommandRead | null, dispatched: AiNativeDispatchRemainingResult | null, runtime: string | null): { text: string; absent: boolean } {
  const command = read && node.command && read.command_id === node.command.command_id && read.seq >= node.command.seq ? read : node.command;
  if (command?.run_id) return { text: runLabel(command.run_id, runtime), absent: false };
  if (node.state === "REUSED" && node.reuse) return { text: `${runLabel(node.reuse.run_id, runtime)} · reused`, absent: false };
  if (node.reuse) return { text: `reuse ${runLabel(node.reuse.run_id, runtime)} · ${node.reuse.verification.outcome}`, absent: true };
  if (dispatched && (command === null || command.state === "READY" || command.state === "DISPATCHING")) return { text: STAGE_INTENT, absent: false };
  if (command?.state === "OUTCOME_UNKNOWN") return { text: "UNBOUND · submit outcome unknown · reconcile first", absent: true };
  return { text: "UNBOUND", absent: true };
}

export function BatchNodeTable({
  plan,
  nodes,
  selectedId,
  cheapestId,
  reads,
  dispatched,
  runtime,
  onSelect,
}: {
  plan: AiNativePlanRevision;
  nodes: readonly AiNativeNodeView[];
  selectedId: string | null;
  cheapestId: string | null;
  reads: Record<string, AiNativeCommandRead>;
  dispatched: Record<string, AiNativeDispatchRemainingResult>;
  runtime: string | null;
  onSelect: (nodeId: string) => void;
}) {
  const configLabel = (key: string | null | undefined): string => {
    if (!key) return "config not published";
    const spec = plan.spec as { configs?: { config_key: string; label: string | null }[] };
    const config = spec.configs?.find((item) => item.config_key === key);
    return config?.label ? `${key} · ${config.label}` : key;
  };
  return (
    <div className="an-batch-table-wrap" data-batch-nodes>
      <table className="an-table an-batch-table">
        <caption className="mono">
          {plan.plan_revision_id} · {nodes.length} nodes · one trial each · fixed windows · no folds
        </caption>
        <thead>
          <tr>
            <th scope="col">node</th>
            <th scope="col">config</th>
            <th scope="col">window</th>
            <th scope="col">operation</th>
            <th scope="col">state</th>
            <th scope="col">run</th>
          </tr>
        </thead>
        <tbody>
          {nodes.map((node, index) => {
            const read = node.command ? reads[node.command.command_id] ?? null : null;
            const run = runCell(node, read, dispatched[node.node_id] ?? null, runtime);
            const selected = node.node_id === selectedId;
            return (
              <tr key={node.node_id} data-node-row={node.node_key} data-selected={selected ? "" : undefined}>
                <td>
                  <button
                    type="button"
                    className="an-btn quiet mono an-batch-select"
                    aria-pressed={selected}
                    title={`${nodeLabel(node)} · node ${index + 1} of ${nodes.length} · header, Results, Context and @run read this node`}
                    onClick={() => onSelect(node.node_id)}
                    data-select-node={node.node_key}
                  >
                    {index + 1} · {nodeLabel(node)}
                  </button>
                </td>
                <td className="mono">{configLabel(node.config_key)}</td>
                <td className="mono">{node.window_key ?? "window not published"}</td>
                <td className="mono">
                  {node.operation}
                  {node.node_id === cheapestId ? " · cheapest check" : ""}
                  {node.disposition === "CARRIED" ? " · carried · same command key" : ""}
                </td>
                <td className="mono">
                  {node.state}
                  {node.reason_code ? ` · ${node.reason_code}` : ""}
                </td>
                <td className={`mono${run.absent ? " an-absent" : ""}`} title={run.text}>
                  {run.text}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------- attention */

export interface AttentionAction {
  label: string;
  enabled: boolean;
  reason: string | null;
  onClick: () => void;
}

export function BatchAttention({
  rows,
  nodes,
  actionFor,
  onSelect,
}: {
  rows: readonly AiNativeNodeAttention[];
  nodes: readonly AiNativeNodeView[];
  actionFor: (actionId: string, nodeId: string) => AttentionAction | null;
  onSelect: (nodeId: string) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <div className="an-batch-attention" data-batch-attention>
      <div className="an-lbl">attention</div>
      {rows.map((row) => {
        const node = nodes.find((item) => item.node_id === row.node_id) ?? null;
        const label = node ? nodeLabel(node) : row.node_id;
        return (
          <div key={`${row.node_id}-${row.reason_code}`} className="an-batch-attention-row mono" data-attention-node={node?.node_key ?? row.node_id}>
            <button type="button" className="an-btn quiet mono" title={`select ${label}`} onClick={() => onSelect(row.node_id)}>
              {label}
            </button>
            <span>{row.reason_code}</span>
            {row.next_action_ids.map((id) => {
              const action = actionFor(id, row.node_id);
              if (action === null) return <span key={id} className="an-absent">{id} · not offered here</span>;
              return (
                <span key={id} className="an-action">
                  <button type="button" className="an-btn quiet" disabled={!action.enabled} title={id} onClick={action.onClick}>
                    {action.label}
                  </button>
                  {action.reason ? <span className="an-reason mono">{action.reason}</span> : null}
                </span>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------------------- plan JSON */

export function BatchPlanJson({ plan }: { plan: AiNativePlanRevision }) {
  return (
    <details className="an-batch-json" data-batch-plan-json>
      <summary className="mono">plan JSON · {plan.schema_version}</summary>
      <pre className="mono">{planJson(plan)}</pre>
    </details>
  );
}

/* ------------------------------------------------------------ comparisons */

export function ComparisonsSection({ plan }: { plan: AiNativePlanRevision }) {
  const rows = plan.comparisons ?? [];
  return (
    <DrawerSection title="comparisons">
      {rows.length === 0 ? <Kv k="comparisons" v={plan.comparability_absence_reason ?? "NOT_PUBLISHED"} absent width={96} /> : null}
      {rows.map((row) => (
        <div key={`${row.window_key}-${row.candidate_node_key}`} className="an-batch-comparison" data-comparison={row.window_key}>
          <Kv k={row.window_key} v={`${row.baseline_node_key} vs ${row.candidate_node_key} · ${row.comparability.status}`} width={96} />
          <Kv k="same" v={row.comparability.same_axes.join(" · ") || "none"} absent={row.comparability.same_axes.length === 0} width={96} />
          <Kv k="intended" v={row.comparability.intended_differences.join(" · ") || "none"} absent={row.comparability.intended_differences.length === 0} width={96} />
          <Kv k="uncontrolled" v={row.comparability.uncontrolled_differences.join(" · ") || "none"} absent={row.comparability.uncontrolled_differences.length === 0} width={96} />
          <Kv k="missing" v={row.comparability.missing_axes.join(" · ") || "none"} absent={row.comparability.missing_axes.length === 0} width={96} />
        </div>
      ))}
    </DrawerSection>
  );
}

/* ----------------------------------------------------------------- grant */

export function GrantSection({
  approval,
  revocation,
  revoke,
}: {
  approval: AiNativeApproval | null;
  revocation: AiNativeApprovalRevocation | null;
  revoke: ReactNode;
}) {
  return (
    <DrawerSection title="grant">
      <Kv k="approval" v={approval ? `${approval.approval_id} · ${approval.node_ids.length} nodes · approved ${utcTime(approval.issued_at_utc_ms)}` : "NONE"} absent={approval === null} title={approval ? `${approval.approval_id} · issued ${utcFull(approval.issued_at_utc_ms)} · expires ${utcFull(approval.expires_at_utc_ms)}` : undefined} width={96} />
      <Kv k="effective" v={approval ? `${approval.effective} · until ${utcTime(approval.expires_at_utc_ms)}` : "NONE"} absent={approval === null} width={96} />
      <Kv k="revocation" v={revocation ? `${revocation.revocation_id} · ${revocation.actor_user_id} · ${utcTime(revocation.at_utc_ms)}${revocation.reason ? ` · ${revocation.reason}` : ""}` : "none"} absent={revocation === null} width={96} />
      <div className="an-verify-actions">{revoke}</div>
    </DrawerSection>
  );
}

/** The confirm text of a revoke: what stops, what does not (Q-06, DX-179). */
export function revokeBody(nodes: readonly AiNativeNodeView[]): { stops: string; continues: string } {
  const scope = revokeScope(nodes);
  return {
    stops: scope.stops.length > 0 ? `stops · ${scope.stops.length} undispatched nodes · ${scope.stops.map(nodeLabel).join(" · ")}` : "stops · no undispatched node",
    continues: scope.continues.length > 0 ? `does not stop · runs already sent or admitted · ${scope.continues.map(nodeLabel).join(" · ")}` : "does not stop · admitted runs (none yet)",
  };
}

/* ---------------------------------------------------------- confirm dialog */

export function ConfirmDialog({
  label,
  title,
  lines,
  confirmLabel,
  safeLabel,
  pending,
  onConfirm,
  onCancel,
}: {
  label: string;
  title: string;
  lines: readonly string[];
  confirmLabel: string;
  safeLabel: string;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const safe = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    safe.current?.focus();
    return () => {
      if (opener && opener.isConnected) opener.focus();
    };
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onCancel();
      return;
    }
    trapTab(event, panel.current);
  };
  return (
    <div className="an-expand an-confirm" data-confirm={label}>
      <div className="an-expand-backdrop" onClick={onCancel} aria-hidden="true" />
      <div ref={panel} className="an-confirm-panel" role="dialog" aria-modal="true" aria-label={label} onKeyDown={onKeyDown}>
        <div className="an-confirm-title mono">{title}</div>
        {lines.map((line) => (
          <div key={line} className="an-confirm-line mono">
            {line}
          </div>
        ))}
        <div className="an-verify-actions">
          <button ref={safe} type="button" className="an-btn primary" onClick={onCancel} data-confirm-safe>
            {safeLabel}
          </button>
          <button type="button" className="an-btn quiet" disabled={pending} title={pending ? LOCAL_DISABLED_REASON.pending : undefined} aria-busy={pending || undefined} onClick={onConfirm} data-confirm-go>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
