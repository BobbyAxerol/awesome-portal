/**
 * AI Native Loop — 00 Resume row facts (S12-P30A, walk-through #23, #24).
 *
 * The session list row carries task state and counts only. The hi-fi draws
 * Resume rows in the session snapshot shape, so a row reads its session's own
 * snapshot and first analyses page: the reads every screen of that session
 * already makes, ACL-checked by the server, writing nothing. No view context
 * is named, so a row's read touches no persisted selection and no tab's cache.
 * The snapshot copy is keyed by the revision the list row reports, so its facts
 * never sit beside a newer `snapshot N` printed on the same row.
 *
 * What this file never does: read past `RESUME_ROW_READS` rows, infer a state
 * from a failed read, or count anything itself (the count is the rows the
 * server returned, and `complete` says whether that is all of them).
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { aiNativeApi } from "../api/aiNativeClient";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { SessionSnapshot } from "../api/types";
import type { ResumeAnalyses, ResumeFacts } from "./axes";
import { analysisListOf, useRereadOnRevision, useSessionAnalyses } from "./useAnalysis";
import { readOptions } from "./verify";

/** The key segment of a Resume row's snapshot read: not a view context, so no screen shares this copy. */
const resumeView = (revision: number) => `@resume:${revision}`;

export type ResumeRead = { kind: "not_read" } | { kind: "reading" } | { kind: "refused"; reason: string } | { kind: "read"; facts: ResumeFacts };

/** A list being read again reads as reading: its rows may be older than the revision on this row. */
function analysesOf(held: Parameters<typeof analysisListOf>[0], error: unknown, fetching: boolean): ResumeAnalyses {
  if (fetching || (held === undefined && !error)) return { kind: "reading" };
  if (error) return { kind: "refused", reason: toAiNativeRefusal(error).message };
  const page = analysisListOf(held);
  if (page === null) return { kind: "refused", reason: "the answer is not an analysis list" };
  return { kind: "listed", count: page.items.length, complete: page.complete, newest: page.items[0]?.status ?? null };
}

/** One Resume row's facts at the revision its list row reports; `read` false (a row past the bound) makes no request. */
export function useResumeRead(actor: string, workspaceKey: string, sessionId: string, read: boolean, revision: number): ResumeRead {
  const client = useQueryClient();
  const snapshot = useQuery(readOptions<SessionSnapshot>(client, aiNativeKeys.snapshot(actor, workspaceKey, sessionId, resumeView(revision)), read, (etag, signal) => aiNativeApi.snapshot(sessionId, { etag, signal })));
  const list = useSessionAnalyses(actor, workspaceKey, read ? sessionId : null);
  useRereadOnRevision(read ? sessionId : null, revision, list.refetch, list.isFetching);
  if (!read) return { kind: "not_read" };
  if (snapshot.error) return { kind: "refused", reason: toAiNativeRefusal(snapshot.error).message };
  if (!snapshot.data) return { kind: "reading" };
  /* A refused or pending analyses list leaves the snapshot's rows and says so; it is never "no analyses". */
  return { kind: "read", facts: { snapshot: snapshot.data.body, analyses: analysesOf(list.data, list.error, list.isFetching) } };
}
