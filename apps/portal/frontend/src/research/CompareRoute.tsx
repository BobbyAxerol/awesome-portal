/**
 * Screen 13 Compare routes.
 *
 *  - `/research/quantbt/alphas/:alphaId/compare?mode=&runs=` — the canonical
 *    route (VD-P20-09): the contract reads inside one Alpha, so the Alpha is
 *    in the path. `mode` is the URL's; without one, two named runs mean
 *    `pair` and nothing means `attempts`. An unknown mode is sent as written:
 *    the 400 is the server's to give. A segment click pushes history (the
 *    reader may go back to the previous question) and drops `runs=` outside
 *    pair mode.
 *  - `/research/quantbt/compare?runs=&alpha=` — the route spec 13 names,
 *    kept as a resolver: with `alpha=` it redirects to the canonical route;
 *    without it nothing is sent and the screen says compare reads inside one
 *    Alpha.
 *
 * A pair that does not name exactly two runs is never sent (VD-P20-12).
 * Keying the container on the Alpha makes a different Alpha a fresh read.
 */

import { useCallback, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { alphaImportApi, type RegistryEntry } from "./alphaImportClient";

import { CompareScreen, PAIR_NEEDS_TWO, RESOLVER_NEEDS_ALPHA } from "./CompareDetail";
import { compareHref, isCompareMode, pairRuns, splitRuns, type CompareMode } from "./compareClient";
import { useCompare, type CompareQuery } from "./useCompare";
import { useWindowCompare } from "./useWindowCompare";
import { isWindowName } from "./WindowCompareSection";
import type { WindowScope } from "./windowExecutionClient";
import { withWorkspace } from "./runLinks";

function CompareContainer({ alphaId }: { alphaId: string | null }) {
  const [params, setParams] = useSearchParams();
  const runs = splitRuns(params.get("runs"));
  const rawMode = params.get("mode");
  const requested = rawMode ?? (runs ? "pair" : "attempts");
  const mode: CompareMode | null = isCompareMode(requested) ? requested : null;
  const pairIncomplete = requested === "pair" && pairRuns(runs) === null;

  const query: CompareQuery | null = alphaId && !pairIncomplete ? { mode: requested, runs: requested === "pair" ? runs : null } : null;
  const workspaceId = params.get("workspace_id") || undefined;
  const controller = useCompare(alphaId, query, { workspaceId });

  /* §44: the window the two runs are compared on. It lives in the URL beside `runs`; nothing is requested until one is chosen. */
  const pair = requested === "pair" ? pairRuns(runs) : null;
  const rawWindow = params.get("window");
  const rawFold = params.get("fold_id");
  const windowScope: WindowScope | null = pair !== null && isWindowName(rawWindow) ? { window: rawWindow, foldId: rawWindow === "IS" && rawFold ? rawFold : null } : null;
  const windowState = useWindowCompare(pair, windowScope, workspaceId);
  const onScope = useCallback(
    (next: WindowScope | null) => {
      setParams(
        (current) => {
          const updated = new URLSearchParams(current);
          if (next === null) updated.delete("window");
          else updated.set("window", next.window);
          if (next === null || next.foldId === null || next.foldId === undefined || next.window !== "IS") updated.delete("fold_id");
          else updated.set("fold_id", next.foldId);
          return updated;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const onMode = useCallback(
    (next: CompareMode) => {
      setParams((current) => {
        const updated = new URLSearchParams(current);
        updated.set("mode", next);
        if (next !== "pair") {
          updated.delete("runs");
          updated.delete("window");
          updated.delete("fold_id");
        }
        return updated;
      });
    },
    [setParams],
  );

  const idleReason = !alphaId ? RESOLVER_NEEDS_ALPHA : pairIncomplete ? PAIR_NEEDS_TWO : null;

  return (
    <CompareScreen
      alphaId={alphaId}
      mode={mode}
      runs={requested === "pair" ? runs : null}
      controller={controller}
      onMode={onMode}
      idleReason={idleReason}
      windowCompare={pair === null ? undefined : { runs: pair, scope: windowScope, state: windowState, onScope }}
    />
  );
}

export function CompareRoute() {
  const { alphaId = "" } = useParams();
  const [params] = useSearchParams();
  return <CompareContainer key={`${params.get("workspace_id") ?? ""}|${alphaId}`} alphaId={alphaId || null} />;
}

function AlphaComparePicker({ workspaceId }: { workspaceId?: string }) {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [alphas, setAlphas] = useState<Array<{ alphaId: string; name: string; versions: number }> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typedAlpha, setTypedAlpha] = useState("");

  const loadWorkspaceAlphas = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await alphaImportApi.registry(workspaceId);
      const map = new Map<string, { alphaId: string; name: string; versions: number }>();
      for (const entry of res.entries as readonly RegistryEntry[]) {
        const prev = map.get(entry.alpha_id);
        if (prev) {
          prev.versions += 1;
        } else {
          map.set(entry.alpha_id, { alphaId: entry.alpha_id, name: entry.display_name || entry.alpha_id, versions: 1 });
        }
      }
      setAlphas([...map.values()]);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not read workspace alphas.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section
      className="mt-3 rounded-[6px] border p-3.5"
      style={{ borderColor: "var(--line)", background: "var(--paper-raised)" }}
      data-compare-alpha-picker
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <span className="mono text-[10px] font-semibold uppercase tracking-[.06em]" style={{ color: "var(--ink-faint)" }}>
            Choose an Alpha to compare
          </span>
          <span className="text-[11px]" style={{ color: "var(--ink-soft)" }}>
            Load registered workspace Alphas or enter an Alpha ID directly.
          </span>
        </div>
        <button
          type="button"
          data-load-compare-alphas
          onClick={() => void loadWorkspaceAlphas()}
          disabled={loading}
          title={loading ? "Loading workspace Alphas…" : alphas ? "Refresh workspace Alphas" : "Browse workspace Alphas"}
          className="mono rounded-[5px] border px-2.5 py-1 text-[10.5px] font-medium"
          style={{ borderColor: "var(--accent)", background: "var(--accent-soft)", color: "var(--accent)" }}
        >
          {loading ? "Loading Alphas…" : alphas ? "Refresh Alphas" : "Browse workspace Alphas"}
        </button>
      </div>

      <form
        className="mt-2.5 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = typedAlpha.trim();
          if (trimmed) navigate(withWorkspace(compareHref(trimmed), workspaceId));
        }}
      >
        <input
          value={typedAlpha}
          onChange={(e) => setTypedAlpha(e.target.value)}
          placeholder="alpha_id (e.g. delta-rsi-polynomial-alpha)"
          aria-label="Alpha ID to compare"
          className="mono min-w-[260px] flex-1 rounded-[5px] border px-2.5 py-1 text-[11px]"
          style={{ borderColor: "var(--line)", background: "var(--paper)", color: "var(--ink)" }}
        />
        <button
          type="submit"
          className="mono rounded-[5px] border px-2.5 py-1 text-[10.5px]"
          style={{ borderColor: "var(--line-strong)", color: "var(--ink)" }}
        >
          Open Compare →
        </button>
      </form>

      {loadError ? (
        <p className="mono mt-2 text-[10px]" style={{ color: "var(--bad)" }}>{loadError}</p>
      ) : null}

      {alphas ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5" data-compare-alpha-list>
          {alphas.length === 0 ? (
            <span className="mono text-[10px]" style={{ color: "var(--ink-faint)" }}>No registered Alphas in this workspace yet.</span>
          ) : (
            alphas.map((a) => (
              <Link
                key={a.alphaId}
                to={withWorkspace(compareHref(a.alphaId), workspaceId)}
                data-compare-alpha-link={a.alphaId}
                className="mono rounded-[5px] border px-2.5 py-1 text-[10.5px]"
                style={{ borderColor: "var(--line)", background: "var(--paper)", color: "var(--accent)" }}
              >
                {a.name} ({a.versions}v) →
              </Link>
            ))
          )}
        </div>
      ) : null}
    </section>
  );
}

/** `/research/quantbt/compare` — resolves to the canonical route when the URL names an Alpha. */
export function CompareResolverRoute() {
  const [params] = useSearchParams();
  const alpha = params.get("alpha");
  const workspaceId = params.get("workspace_id") || undefined;
  if (alpha) {
    const runs = splitRuns(params.get("runs"));
    const mode = params.get("mode");
    /* A mode the client does not know is passed through untouched: the
       server owns the 400, and the resolver must not hide it (audit A10). */
    const href = isCompareMode(mode) || mode === null
      ? compareHref(alpha, { mode: isCompareMode(mode) ? mode : runs ? "pair" : undefined, runs })
      : `${compareHref(alpha, { runs })}${runs ? "&" : "?"}mode=${encodeURIComponent(mode)}`;
    return <Navigate replace to={withWorkspace(href, workspaceId)} />;
  }
  return (
    <>
      <CompareContainer alphaId={null} />
      <AlphaComparePicker workspaceId={workspaceId} />
    </>
  );
}
