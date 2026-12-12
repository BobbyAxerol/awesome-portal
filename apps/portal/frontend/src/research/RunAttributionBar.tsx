import { Link as RouterLink, useInRouterContext } from "react-router-dom";

import { useRunAttribution, type RunAttribution } from "./runAttribution";
import { formatUtc } from "./researchFormat";

export interface RunAttributionBarProps {
  runId: string;
  workspaceId?: string;
  compact?: boolean;
  /** Optional preloaded attribution (primarily for standalone unit tests). */
  attribution?: RunAttribution | null;
}

function ownerLabel(createdBy: RunAttribution["created_by"]): string {
  const username = createdBy.username?.trim() || null;
  const displayName = createdBy.display_name?.trim() || null;
  if (username && displayName && displayName !== username) {
    return `@${username} (${displayName})`;
  }
  if (username) return `@${username}`;
  if (displayName) return displayName;
  return "Unknown owner";
}

function OwnerLibraryLink({ username }: { username: string }) {
  const inRouter = useInRouterContext();
  const href = `/research/quantbt/runs?owner=${encodeURIComponent(username)}`;
  const style = { color: "var(--accent)", textDecoration: "none" } as const;
  if (inRouter) {
    return (
      <RouterLink
        to={href}
        className="mono underline-offset-2 hover:underline"
        style={style}
        title={`Open Run Library filtered to @${username}`}
        data-attribution-owner-link
      >
        View owner runs →
      </RouterLink>
    );
  }
  return (
    <a
      href={href}
      className="mono underline-offset-2 hover:underline"
      style={style}
      title={`Open Run Library filtered to @${username}`}
      data-attribution-owner-link
    >
      View owner runs →
    </a>
  );
}

export function RunAttributionBar({
  runId,
  workspaceId,
  compact = false,
  attribution,
}: RunAttributionBarProps) {
  const fetched = useRunAttribution(attribution === undefined ? runId : null, workspaceId);
  const data = attribution !== undefined ? attribution : fetched.data;

  if (!data || !data.created_by) return null;

  const owner = ownerLabel(data.created_by);
  const workspace = data.workspace_name?.trim() || data.workspace_id;
  const submitted = data.submitted_at_utc_ms > 0 ? formatUtc(data.submitted_at_utc_ms) : null;
  const username = data.created_by.username?.trim() || null;

  return (
    <div
      className={
        compact
          ? "flex flex-wrap items-center gap-x-3 gap-y-1 rounded border px-2.5 py-1 text-[10.5px]"
          : "mx-auto flex w-full max-w-[1440px] flex-wrap items-center gap-x-4 gap-y-1 border-b px-7 py-1.5 text-[11px]"
      }
      style={{
        borderColor: "var(--line-soft)",
        background: compact ? "var(--paper)" : "var(--paper-raised)",
        color: "var(--ink-soft)",
      }}
      data-run-attribution-bar
      data-run-id={data.run_id}
      data-workspace-id={data.workspace_id}
    >
      <span className="inline-flex items-baseline gap-1.5" data-attribution-owner>
        <span className="mono text-[9.5px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
          Owner
        </span>
        <strong className="mono font-semibold" style={{ color: "var(--ink)" }}>
          {owner}
        </strong>
      </span>
      <span className="inline-flex items-baseline gap-1.5" data-attribution-workspace>
        <span className="mono text-[9.5px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
          Workspace
        </span>
        <span className="mono font-medium" style={{ color: "var(--ink)" }} title={data.workspace_id}>
          {workspace}
        </span>
      </span>
      {submitted ? (
        <span className="inline-flex items-baseline gap-1.5" data-attribution-submitted>
          <span className="mono text-[9.5px] uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
            Submitted
          </span>
          <span className="mono">{submitted}</span>
        </span>
      ) : null}
      {username ? (
        <span className="no-print ml-auto">
          <OwnerLibraryLink username={username} />
        </span>
      ) : null}
    </div>
  );
}
