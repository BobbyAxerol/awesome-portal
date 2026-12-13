import { useMemo, useState } from "react";
import { Link as RouterLink, useInRouterContext } from "react-router-dom";

import type { RegistryEntry } from "./alphaImportClient";
import { formatMetric, shortId } from "./researchFormat";
import { RECEIPT_ALPHA, type RunDraft } from "./runDraft";
import { hubHref, withWorkspace } from "./runLinks";
import type { RunLibraryItem } from "./runLibraryClient";
import type { VersionOptions } from "./setupClient";
import { compatibleRoutes } from "./useVersionOptions";
import { routeWord } from "./nativeFacts";

export interface AlphaProfilesPickerProps {
  draft: Pick<RunDraft, "bound" | "alphaId" | "alphaVersionId">;
  registry: readonly RegistryEntry[];
  bindingsByVersion: ReadonlyMap<string, VersionOptions>;
  workspaceId?: string;
  onSelectAlpha: (alphaId: string) => void;
  onUseProfile: (entry: RegistryEntry) => void;
  /** Optional preloaded runs for unit tests; skips live library fetch when passed. */
  runsForAlpha?: readonly RunLibraryItem[];
}

function SafeLink({ to, children, ...rest }: { to: string; children: React.ReactNode } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const inRouter = useInRouterContext();
  return inRouter ? <RouterLink to={to} {...rest}>{children}</RouterLink> : <a href={to} {...rest}>{children}</a>;
}

function versionRunability(entry: RegistryEntry, bindingsByVersion?: ReadonlyMap<string, VersionOptions>) {
  if (entry.lifecycle_state === "ARCHIVED" || entry.lifecycle_state === "RETIRED") {
    return { known: true, runnable: false, recipes: 0, routes: [] as readonly string[] };
  }
  const options = bindingsByVersion?.get(entry.alpha_version_id);
  if (!options) return { known: false, runnable: entry.lifecycle_state === "ACTIVE", recipes: 0, routes: [] as readonly string[] };
  const compat = compatibleRoutes(options, null);
  return {
    known: true,
    runnable: compat.recipes > 0 && compat.routes.length > 0,
    recipes: compat.recipes,
    routes: compat.routes,
  };
}

export function primaryVersionIdFor(
  versions: readonly RegistryEntry[],
  bindingsByVersion?: ReadonlyMap<string, VersionOptions>,
): string | null {
  if (versions.length === 0) return null;
  const active = [...versions]
    .filter((entry) => entry.lifecycle_state === "ACTIVE")
    .sort((a, b) => {
      const ra = versionRunability(a, bindingsByVersion);
      const rb = versionRunability(b, bindingsByVersion);
      if (ra.runnable !== rb.runnable) return ra.runnable ? -1 : 1;
      if (ra.recipes !== rb.recipes) return rb.recipes - ra.recipes;
      return (b.declaration?.timeframes?.length ?? 0) - (a.declaration?.timeframes?.length ?? 0) || b.registered_at_utc_ms - a.registered_at_utc_ms;
    });
  if (active.length > 0) return active[0]!.alpha_version_id;
  return [...versions].sort((a, b) => b.registered_at_utc_ms - a.registered_at_utc_ms)[0]!.alpha_version_id;
}

const LIFECYCLE_ORDER: Record<RegistryEntry["lifecycle_state"], number> = {
  ACTIVE: 0,
  DRAFT: 1,
  SUPERSEDED: 2,
  ABANDONED: 3,
  ARCHIVED: 4,
  RETIRED: 5,
};

function sortedVersionsFor(
  versions: readonly RegistryEntry[],
  bindingsByVersion?: ReadonlyMap<string, VersionOptions>,
): readonly RegistryEntry[] {
  return [...versions].sort((a, b) => {
    const ra = versionRunability(a, bindingsByVersion);
    const rb = versionRunability(b, bindingsByVersion);
    if (ra.runnable !== rb.runnable) return ra.runnable ? -1 : 1;
    const rank = (LIFECYCLE_ORDER[a.lifecycle_state] ?? 9) - (LIFECYCLE_ORDER[b.lifecycle_state] ?? 9);
    if (rank !== 0) return rank;
    if (ra.recipes !== rb.recipes) return rb.recipes - ra.recipes;
    return b.registered_at_utc_ms - a.registered_at_utc_ms;
  });
}

function servedStat(item: RunLibraryItem, role: "OOS_SHARPE" | "DECAY" | "TRADE_COUNT"): { raw: string; numeric: number | null } | null {
  const cell = item.stats.find((s) => s.role === role);
  if (cell && cell.availability.state === "AVAILABLE" && cell.value !== null) {
    const parsed = Number(cell.value);
    return { raw: cell.value, numeric: Number.isFinite(parsed) ? parsed : null };
  }
  return null;
}

function extractSharpe(item: RunLibraryItem): { numeric: number; display: string } | null {
  const fromCell = servedStat(item, "OOS_SHARPE");
  if (fromCell && fromCell.numeric !== null) {
    return { numeric: fromCell.numeric, display: formatMetric(fromCell.raw, "ratio") ?? fromCell.raw };
  }
  const sharpe = item.analytics_all_time?.sharpe;
  if (sharpe?.state === "AVAILABLE" && sharpe.value !== null) {
    const parsed = Number(sharpe.value);
    if (Number.isFinite(parsed)) {
      return { numeric: parsed, display: formatMetric(sharpe.value, "ratio") ?? sharpe.value };
    }
  }
  return null;
}

export function pickBestCompletedRun(runs: readonly RunLibraryItem[]): RunLibraryItem | null {
  const completed = runs.filter((row) => row.status === "COMPLETED");
  if (completed.length === 0) return null;
  return [...completed].sort((a, b) => {
    const sa = extractSharpe(a);
    const sb = extractSharpe(b);
    if (sa !== null && sb !== null && sa.numeric !== sb.numeric) return sb.numeric - sa.numeric;
    if ((sa !== null) !== (sb !== null)) return sb !== null ? -1 : 1;
    return b.created_at_utc_ms - a.created_at_utc_ms;
  })[0]!;
}

function bestMetricsSummary(item: RunLibraryItem): string[] {
  const parts: string[] = [];
  const sharpe = extractSharpe(item);
  if (sharpe) parts.push(`OOS Sharpe ${sharpe.display}`);
  const allTime = item.analytics_all_time;
  if (allTime?.state === "AVAILABLE" && allTime.return_fraction !== null) {
    const formatted = formatMetric(allTime.return_fraction, "fraction");
    if (formatted) parts.push(`Return ${formatted}`);
  }
  if (allTime?.state === "AVAILABLE" && allTime.max_drawdown_fraction !== null) {
    const formatted = formatMetric(allTime.max_drawdown_fraction, "fraction");
    if (formatted) parts.push(`MaxDD ${formatted}`);
  }
  const decay = servedStat(item, "DECAY");
  if (decay && parts.every((p) => !p.startsWith("Return"))) {
    const formatted = formatMetric(decay.raw, "ratio");
    if (formatted) parts.push(`Decay ${formatted}`);
  }
  const trades = servedStat(item, "TRADE_COUNT");
  if (trades) {
    const formatted = formatMetric(trades.raw, "count");
    if (formatted) parts.push(`${formatted} trades`);
  }
  return parts;
}

export function AlphaProfilesPicker({
  draft,
  registry,
  bindingsByVersion,
  onSelectAlpha,
  onUseProfile,
  runsForAlpha = [],
}: AlphaProfilesPickerProps) {
  const [showNonRunnable, setShowNonRunnable] = useState(false);
  const alphaRuns = runsForAlpha;

  const parents = useMemo(() => {
    const byAlpha = new Map<string, RegistryEntry[]>();
    for (const entry of registry) {
      if (RECEIPT_ALPHA.test(entry.alpha_id)) continue;
      const list = byAlpha.get(entry.alpha_id) ?? [];
      list.push(entry);
      byAlpha.set(entry.alpha_id, list);
    }
    return [...byAlpha.entries()].map(([alphaId, versions]) => {
      const sorted = sortedVersionsFor(versions, bindingsByVersion);
      const primaryId = primaryVersionIdFor(versions, bindingsByVersion);
      const primary = sorted.find((v) => v.alpha_version_id === primaryId) ?? sorted[0]!;
      return {
        alphaId,
        displayName: primary.display_name ?? alphaId,
        primary,
        totalProfiles: versions.length,
        activeCount: versions.filter((v) => v.lifecycle_state === "ACTIVE").length,
      };
    });
  }, [registry, bindingsByVersion]);

  const versions = useMemo(() => {
    if (!draft.alphaId) return [];
    return sortedVersionsFor(registry.filter((entry) => entry.alpha_id === draft.alphaId), bindingsByVersion);
  }, [registry, draft.alphaId, bindingsByVersion]);

  const primaryId = useMemo(() => primaryVersionIdFor(versions, bindingsByVersion), [versions, bindingsByVersion]);

  const runsByVersion = useMemo(() => {
    const grouped = new Map<string, RunLibraryItem[]>();
    for (const run of alphaRuns) {
      const avId = run.binding?.alpha_version_id;
      if (!avId) continue;
      const bucket = grouped.get(avId) ?? [];
      bucket.push(run);
      grouped.set(avId, bucket);
    }
    return grouped;
  }, [alphaRuns]);

  if (!draft.bound || registry.length === 0) return null;

  if (draft.alphaId === "") {
    if (parents.length === 0) return null;
    return (
      <div className="flex flex-col gap-2" data-alpha-parents-catalog>
        <div className="flex items-baseline justify-between">
          <span className="mono text-[10px] font-semibold uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
            Available alphas &amp; primary profiles ({parents.length})
          </span>
          <span className="text-[10.5px]" style={{ color: "var(--ink-soft)" }}>
            Select a parent alpha to inspect its executable profiles and best historical runs
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-3">
          {parents.map(({ alphaId, displayName, primary, totalProfiles, activeCount }) => {
            const owner = primary.registered_by?.username ? `@${primary.registered_by.username}` : null;
            const ws = primary.workspace_name ?? primary.workspace_id ?? null;
            return (
              <div
                key={alphaId}
                data-alpha-parent-card={alphaId}
                className="flex flex-col justify-between gap-2 rounded-[6px] border px-3 py-2.5"
                style={{ borderColor: "var(--line)", background: "var(--paper)" }}
              >
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="mono truncate text-[11px] font-semibold" style={{ color: "var(--ink)" }} title={alphaId}>
                      {displayName}
                    </span>
                    <span className="mono rounded border px-1.5 py-0.5 text-[9px] uppercase" style={{ borderColor: "var(--good)", color: "var(--good)" }}>
                      {activeCount > 0 ? `${activeCount} active` : `${totalProfiles} profile${totalProfiles === 1 ? "" : "s"}`}
                    </span>
                  </div>
                  <div className="mono flex flex-wrap gap-x-2 gap-y-0.5 text-[9.5px]" style={{ color: "var(--ink-faint)" }}>
                    <span>Primary: {primary.version_label}</span>
                    {primary.declaration?.timeframes?.length ? <span>{primary.declaration.timeframes.join("/")}</span> : null}
                    {owner ? <span>{owner}</span> : null}
                    {ws ? <span>{ws}</span> : null}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="mono text-[9.5px]" style={{ color: "var(--ink-faint)" }}>
                    {totalProfiles} version{totalProfiles === 1 ? "" : "s"}
                  </span>
                  <button
                    type="button"
                    data-select-alpha={alphaId}
                    onClick={() => onSelectAlpha(alphaId)}
                    className="mono rounded-[5px] border px-2.5 py-1 text-[10px] font-medium"
                    style={{ borderColor: "var(--accent)", background: "var(--accent-soft)", color: "var(--accent)" }}
                  >
                    Inspect profiles →
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (versions.length === 0) return null;

  const isNonRunnable = (entry: RegistryEntry) => {
    const runability = versionRunability(entry, bindingsByVersion);
    return runability.known && !runability.runnable;
  };
  const runnableVersions = versions.filter((entry) => !isNonRunnable(entry));
  const nonRunnableCount = versions.length - runnableVersions.length;
  const displayedVersions =
    showNonRunnable || runnableVersions.length === 0
      ? versions
      : versions.filter((entry) => !isNonRunnable(entry) || entry.alpha_version_id === draft.alphaVersionId);

  return (
    <div className="flex flex-col gap-2" data-alpha-profiles-picker={draft.alphaId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="mono text-[10px] font-semibold uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
          Executable profiles for {versions[0]?.display_name ?? draft.alphaId} ({runnableVersions.length} runnable / {versions.length} total)
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10.5px]" style={{ color: "var(--ink-soft)" }}>
            Compare declared parameters, historical run count, and top OOS result before running
          </span>
          {nonRunnableCount > 0 && runnableVersions.length > 0 ? (
            <button
              type="button"
              data-toggle-non-runnable
              onClick={() => setShowNonRunnable((prev) => !prev)}
              className="mono rounded-[5px] border px-2 py-0.5 text-[9.5px]"
              style={{ borderColor: "var(--line-strong)", background: "var(--paper-raised)", color: "var(--ink-soft)" }}
            >
              {showNonRunnable ? `Hide ${nonRunnableCount} non-runnable` : `Show ${nonRunnableCount} non-runnable`}
            </button>
          ) : null}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {displayedVersions.map((entry) => {
          const isPrimary = entry.alpha_version_id === primaryId;
          const isSelected = entry.alpha_version_id === draft.alphaVersionId;
          const versionRuns = runsByVersion.get(entry.alpha_version_id) ?? [];
          const completedCount = versionRuns.filter((r) => r.status === "COMPLETED").length;
          const bestRun = pickBestCompletedRun(versionRuns);
          const bestSummary = bestRun ? bestMetricsSummary(bestRun) : [];
          const runability = versionRunability(entry, bindingsByVersion);
          const knownNonRunnable = runability.known && !runability.runnable;
          const routes = runability.routes.map(routeWord);
          const paramCount = Object.keys(entry.declaration?.parameter_space ?? {}).length;
          const timeframes = entry.declaration?.timeframes ?? [];
          const owner = entry.registered_by?.username ? `@${entry.registered_by.username}` : null;
          const ws = entry.workspace_name ?? entry.workspace_id ?? null;
          const bestWs = bestRun?.workspace_id ?? entry.workspace_id;
          const bestEvidenceUrl = bestRun
            ? (bestWs ? withWorkspace(hubHref(bestRun.run_id), bestWs) : hubHref(bestRun.run_id))
            : null;
          const cloneUrl = bestRun
            ? (bestWs
                ? withWorkspace(`/research/quantbt/runs/new?from=${encodeURIComponent(bestRun.run_id)}`, bestWs)
                : `/research/quantbt/runs/new?from=${encodeURIComponent(bestRun.run_id)}`)
            : null;
          const lifecycleColor =
            knownNonRunnable
              ? "var(--ink-faint)"
              : entry.lifecycle_state === "ACTIVE"
                ? "var(--good)"
                : entry.lifecycle_state === "DRAFT"
                  ? "var(--role-holdout)"
                  : "var(--ink-faint)";

          return (
            <article
              key={entry.alpha_version_id}
              data-alpha-profile={entry.alpha_version_id}
              data-primary-profile={isPrimary ? "true" : undefined}
              data-selected-profile={isSelected ? "true" : undefined}
              data-non-runnable-profile={knownNonRunnable ? "true" : undefined}
              className="flex flex-col justify-between gap-2 rounded-[6px] border px-3 py-2.5"
              style={{
                borderColor: isSelected ? "var(--accent)" : knownNonRunnable ? "var(--line-soft)" : "var(--line)",
                background: isSelected ? "var(--accent-soft)" : "var(--paper)",
                opacity: knownNonRunnable && !isSelected ? 0.72 : 1,
              }}
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mono text-[11px] font-bold" style={{ color: "var(--ink)" }}>
                      {entry.version_label}
                    </span>
                    <span className="mono rounded border px-1.5 py-0.5 text-[9px]" style={{ borderColor: lifecycleColor, color: lifecycleColor }}>
                      {knownNonRunnable ? `registry: ${entry.lifecycle_state}` : entry.lifecycle_state}
                    </span>
                    {entry.latest_admission_letter?.status === "PENDING" ? (
                      <span
                        data-profile-admission-pending={entry.alpha_version_id}
                        className="mono rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase"
                        style={{ borderColor: "var(--role-holdout)", color: "var(--role-holdout)" }}
                      >
                        PENDING APPROVAL
                      </span>
                    ) : entry.lifecycle_state === "ARCHIVED" || entry.lifecycle_state === "RETIRED" ? (
                      <span
                        data-profile-halted={entry.alpha_version_id}
                        className="mono rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase"
                        style={{ borderColor: "var(--bad)", color: "var(--bad)" }}
                      >
                        {entry.lifecycle_state}
                      </span>
                    ) : null}
                    {runability.known && runability.runnable ? (
                      <span
                        data-profile-runnable={entry.alpha_version_id}
                        className="mono rounded border px-1.5 py-0.5 text-[9px] font-medium"
                        style={{ borderColor: "var(--good)", color: "var(--good)" }}
                      >
                        RUNNABLE · {runability.recipes} {runability.recipes === 1 ? "recipe" : "recipes"}
                      </span>
                    ) : knownNonRunnable ? (
                      <span
                        data-profile-non-runnable={entry.alpha_version_id}
                        className="mono rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase"
                        style={{ borderColor: "var(--bad)", color: "var(--bad)" }}
                      >
                        NO RUNNABLE MODE
                      </span>
                    ) : null}
                    {isPrimary ? (
                      <span
                        data-profile-primary-badge={entry.alpha_version_id}
                        className="mono rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase"
                        style={{ background: "var(--accent)", color: "var(--accent-contrast)" }}
                      >
                        PRIMARY
                      </span>
                    ) : null}
                    {isSelected ? (
                      <span className="mono rounded border px-1.5 py-0.5 text-[9px] font-semibold" style={{ borderColor: "var(--accent)", color: "var(--accent)" }}>
                        Selected
                      </span>
                    ) : null}
                  </div>
                  <span className="mono text-[9.5px]" style={{ color: "var(--ink-faint)" }}>
                    {entry.source_digest_prefix}
                  </span>
                </div>

                <div className="mono flex flex-wrap gap-x-3 gap-y-0.5 text-[10px]" style={{ color: "var(--ink-soft)" }}>
                  {routes.length > 0 ? (
                    <span>Routes: {routes.join(" + ")}</span>
                  ) : knownNonRunnable ? (
                    <span style={{ color: "var(--bad)" }}>No runnable mode/route bound for this version</span>
                  ) : null}
                  <span>TF: {timeframes.join(" · ") || "none"}</span>
                  {entry.declaration?.warmup_bars !== undefined ? <span>Warmup: {entry.declaration.warmup_bars}</span> : null}
                  <span>{entry.declaration?.determinism?.seed_required ? "Seed required" : "Seed optional"}</span>
                  <span>{paramCount} params</span>
                </div>

                <div className="mono flex flex-wrap gap-x-3 gap-y-0.5 text-[9.5px]" style={{ color: "var(--ink-faint)" }}>
                  {owner ? <span>Owner: {owner}</span> : null}
                  {ws ? <span title={entry.workspace_id}>Workspace: {ws}</span> : null}
                  <span>
                    Runs: {versionRuns.length} ({completedCount} completed)
                  </span>
                </div>

                {bestRun && bestEvidenceUrl ? (
                  <div
                    className="flex flex-col gap-0.5 rounded-[5px] border px-2.5 py-1.5"
                    style={{ borderColor: "var(--line-soft)", background: "var(--paper-raised)" }}
                    data-profile-best-run={bestRun.run_id}
                  >
                    <div className="mono flex flex-wrap items-center justify-between gap-2 text-[10px]">
                      <span>
                        Best run:{" "}
                        <SafeLink
                          to={bestEvidenceUrl}
                          className="font-semibold underline-offset-2 hover:underline"
                          style={{ color: "var(--accent)" }}
                        >
                          {bestRun.display_label ?? shortId(bestRun.run_id)}
                        </SafeLink>
                      </span>
                      {bestRun.created_by?.username ? (
                        <span style={{ color: "var(--ink-faint)" }}>by @{bestRun.created_by.username}</span>
                      ) : null}
                    </div>
                    {bestSummary.length > 0 ? (
                      <div className="mono text-[9.5px]" style={{ color: "var(--ink-soft)" }}>
                        {bestSummary.join(" · ")}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="mono text-[9.5px] italic" style={{ color: "var(--ink-faint)" }}>
                    No completed run yet on this profile
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  data-use-profile={entry.alpha_version_id}
                  disabled={isSelected || knownNonRunnable}
                  title={knownNonRunnable && !isSelected ? "This version has no compatible execution/optimization mode to run." : undefined}
                  onClick={() => onUseProfile(entry)}
                  className="mono rounded-[5px] border px-2.5 py-1 text-[10px] font-medium"
                  style={{
                    borderColor: isSelected || knownNonRunnable ? "var(--line)" : "var(--accent)",
                    background: isSelected || knownNonRunnable ? "var(--paper-raised)" : "var(--accent)",
                    color: isSelected || knownNonRunnable ? "var(--ink-faint)" : "var(--accent-contrast)",
                    cursor: isSelected ? "default" : knownNonRunnable ? "not-allowed" : "pointer",
                  }}
                >
                  {isSelected ? "Active selection" : knownNonRunnable ? "No runnable mode" : "Use profile"}
                </button>
                {cloneUrl && bestRun ? (
                  <SafeLink
                    to={cloneUrl}
                    data-clone-best-run={bestRun.run_id}
                    className="mono rounded-[5px] border px-2.5 py-1 text-[10px] font-medium"
                    style={{
                      borderColor: "var(--line-strong)",
                      background: "var(--paper-raised)",
                      color: "var(--ink)",
                      textDecoration: "none",
                    }}
                  >
                    Clone best run →
                  </SafeLink>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
