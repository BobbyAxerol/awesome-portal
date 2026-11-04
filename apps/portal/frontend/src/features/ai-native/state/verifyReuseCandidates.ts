/**
 * AI Native Loop — 04 batch composer · reuse candidates (S12-P11, DX-349 draft; A2 §9.6, QE-T033, QE-T041).
 *
 * The runs a node may declare as an exact reuse are the ones the Run Library lists for that config's alpha:
 * `GET /api/v1/quantbt/runs?workspace_id=…&alpha=<alpha_id>&status=COMPLETED` (the published list operation,
 * imported as it is). One read per alpha the configs picked, only while the composer is open. The list is the
 * server's; this file never adds, ranks or guesses a run, and never decides that a run is exact — route 4 does.
 * A refused read is said verbatim and the person can still type a run id.
 */

import { useQueries } from "@tanstack/react-query";

import { LIST_LIMIT, runLibraryApi, type RunLibraryItem } from "../../../research/runLibraryClient";
import { toResearchRefusal } from "../../../research/researchRefusal";
import { utcTime } from "./verify";

export interface ReuseCandidateRead {
  state: "reading" | "answered" | "refused";
  items: readonly RunLibraryItem[];
  /** The server said more rows exist than one page holds. */
  more: boolean;
  /** The refusal verbatim (status, code, message) when the read was refused. */
  refusal: string | null;
}

const READING: ReuseCandidateRead = Object.freeze({ state: "reading", items: [], more: false, refusal: null });

/** The Run Library query a node's reuse choice reads (exactly the published filters). */
export function reuseCandidateQuery(workspaceId: string | null, alphaId: string) {
  return { ...(workspaceId ? { workspace_id: workspaceId } : {}), alpha: [alphaId], status: ["COMPLETED" as const], limit: LIST_LIMIT };
}

/** One option's words: the server's fields verbatim (run id, label, status, version, created). */
export function reuseCandidateLabel(item: RunLibraryItem): string {
  return [item.run_id, item.display_label ?? "no label", item.status, item.binding?.alpha_version_id ?? "version not published", `created ${utcTime(item.created_at_utc_ms)}`].join(" · ");
}

/** The note under a node's choice: reading, refused verbatim, nothing listed, or the page cap. */
export function reuseCandidateNote(read: ReuseCandidateRead | null, alphaId: string | null): string | null {
  if (alphaId === null) return "pick the config's source first · the Run Library lists that alpha's completed runs";
  if (read === null || read.state === "reading") return `Run Library · reading completed runs of ${alphaId}`;
  if (read.state === "refused") return `Run Library · not read · ${read.refusal ?? "refused"} · you can type a run id`;
  if (read.items.length === 0) return `Run Library · no completed run of ${alphaId} listed · you can type a run id`;
  return read.more ? `Run Library · first ${read.items.length} completed runs of ${alphaId} · type an older run id` : null;
}

export function useReuseCandidates(actor: string, workspaceId: string | null, alphaIds: readonly string[], enabled: boolean): ReadonlyMap<string, ReuseCandidateRead> {
  const results = useQueries({
    queries: alphaIds.map((alphaId) => ({
      queryKey: ["ai-native", actor, "batch-composer", "reuse-candidates", workspaceId ?? "@session", alphaId],
      enabled,
      retry: false,
      staleTime: 15_000,
      queryFn: ({ signal }: { signal: AbortSignal }) => runLibraryApi.list(reuseCandidateQuery(workspaceId, alphaId), signal),
    })),
  });
  const out = new Map<string, ReuseCandidateRead>();
  alphaIds.forEach((alphaId, index) => {
    const result = results[index];
    if (!result || (result.data === undefined && result.error === null)) {
      out.set(alphaId, READING);
    } else if (result.error) {
      const refusal = toResearchRefusal(result.error);
      out.set(alphaId, { state: "refused", items: [], more: false, refusal: `${refusal.status}${refusal.code ? ` ${refusal.code}` : ""} · ${refusal.detail ?? refusal.message}` });
    } else {
      const page = result.data as { schema_version?: unknown; items?: unknown; page?: { has_more?: unknown } } | undefined;
      /* An answer of another shape is not a list of runs: said as such, never read as rows. */
      if (page?.schema_version !== "research.run-library.v1" || !Array.isArray(page.items)) out.set(alphaId, { state: "refused", items: [], more: false, refusal: "the answer is not a Run Library page" });
      else out.set(alphaId, { state: "answered", items: page.items as RunLibraryItem[], more: page.page?.has_more === true, refusal: null });
    }
  });
  return out;
}
