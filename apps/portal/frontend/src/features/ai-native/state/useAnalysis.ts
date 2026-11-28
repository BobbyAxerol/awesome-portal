/**
 * AI Native Loop — 02 reads of market context and analyses (S3-B1 routes;
 * spec 02 §7 rows Data and Analysis).
 *
 * Every read goes under this module's keys, `["ai-native", actor, workspace,
 * …]`, so a second identity in the same browser is never served the first
 * one's binding, bars or analyses (HF-V1-14). Every read is revalidated with
 * its ETag: a `304` keeps the copy in hand, and a `304` with no copy held is
 * read again without a validator (never an empty document).
 *
 * The one poll loop (BR-40: before S10 there was no SSE for analysis
 * transitions; S10-A1: an analysis whose session stream is open and whose
 * server announces attempt moves, `snapshot.invalidated` ANALYSIS_CHANGED
 * with a subject, is read on that event instead, `state/live.ts`): an
 * analysis whose newest attempt is QUEUED or RUNNING is read again with
 * `If-None-Match`, 1 s → 2 s → 4 s → 5 s while the answer does not change
 * (a `304` or the same `etag`), back to 1 s when it does, and not at all once
 * the newest attempt is terminal. The count of unchanged answers rides with
 * the cached copy, so every view of the same analysis shares one cadence.
 *
 * What these hooks never do: write, mark a status the server did not send,
 * poll a terminal analysis, or keep a copy outside the query cache.
 */

import { useQueries, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react"; // S12-P30A

import { analysisApi, BARS_PAGE_MAX } from "../api/analysisClient";
import { aiNativeApi, NOT_MODIFIED, type Fresh, type Revalidated } from "../api/aiNativeClient";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeAnalysis, AiNativeAnalysisListPage, AiNativeBarsPage, AiNativeExposurePage, AiNativeMarketBinding } from "../api/types";
import { liveCovers } from "./live"; // S10-A1
import { readAfterRead } from "./readAfterRead"; // S12-A3 W3E (F76)
import { barsReadable, isActive, pollDelay } from "./writeIndicator";

/** A revalidated copy plus how many reads in a row returned it unchanged (the poll back-off). */
export interface Polled<T> extends Revalidated<T> {
  unchanged: number;
}

interface ReadOptions<T> {
  refetchInterval?: (data: Polled<T> | undefined) => number | false;
  same?: (held: T, next: T) => boolean;
}

function readOptions<T>(
  client: QueryClient,
  key: readonly unknown[],
  enabled: boolean,
  read: (etag: string | null, signal: AbortSignal) => Promise<Fresh<T>>,
  options: ReadOptions<T> = {},
) {
  return {
    queryKey: key,
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: options.refetchInterval
      ? (query: { state: { data: Polled<T> | undefined } }) => options.refetchInterval?.(query.state.data) ?? false
      : undefined,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Polled<T>> => {
      const held = client.getQueryData<Polled<T>>(key);
      const answer = await read(held?.etag ?? null, signal);
      if (answer !== NOT_MODIFIED) {
        const same = held !== undefined && options.same !== undefined && options.same(held.body, answer.body);
        return { ...answer, unchanged: same && held ? held.unchanged + 1 : 0 };
      }
      if (held) return { ...held, unchanged: held.unchanged + 1 };
      const again = await read(null, signal);
      if (again === NOT_MODIFIED) throw new Error("The read answered 304 with no copy held.");
      return { ...again, unchanged: 0 };
    },
  };
}

function useRevalidated<T>(
  key: readonly unknown[],
  enabled: boolean,
  read: (etag: string | null, signal: AbortSignal) => Promise<Fresh<T>>,
  options: ReadOptions<T> = {},
) {
  const client = useQueryClient();
  return useQuery(readOptions(client, key, enabled, read, options));
}

/** The pinned binding (`GET market-context/{ref}`). */
export function useMarketBinding(actor: string, workspaceKey: string, bindingRef: string | null) {
  return useRevalidated<AiNativeMarketBinding>(aiNativeKeys.marketBinding(actor, workspaceKey, bindingRef ?? "@none"), bindingRef !== null, (etag, signal) =>
    analysisApi.binding(bindingRef as string, { etag, signal }),
  );
}

/** One bars page of the binding (≤ 2048 bars). A DATASET binding without a pinned source revision carries no bars, so it is not read (A3 U-R5). */
export function useBarsPage(actor: string, workspaceKey: string, binding: AiNativeMarketBinding | null, cursor: string | null) {
  const ref = binding?.binding_ref ?? null;
  return useRevalidated<AiNativeBarsPage>(
    aiNativeKeys.marketBars(actor, workspaceKey, ref ?? "@none", cursor),
    binding !== null && barsReadable(binding),
    (etag, signal) => analysisApi.bars(ref as string, { cursor, limit: BARS_PAGE_MAX, etag, signal }),
  );
}

/** The session's analyses (one page, newest first). */
export function useSessionAnalyses(actor: string, workspaceKey: string, sessionId: string | null) {
  return useRevalidated<AiNativeAnalysisListPage>(aiNativeKeys.analyses(actor, workspaceKey, sessionId ?? "@none"), sessionId !== null, (etag, signal) =>
    analysisApi.list(sessionId as string, { etag, signal }),
  );
}

/**
 * S12-P30A (review 8, 11): reads again when a session's revision moves. Never on mount, and never for the revision
 * arriving after mount: that read is the mount's own, and a refetch would cancel and send it a second time.
 * S12-P31: a revision during a read is owed one read after it answers, as the snapshot does since F72.
 * S12-A3 W3E (F76): the read goes through `readAfterRead`, which asks the cache whether a read is in flight when it is asked
 * (was: the render's `isFetching` and a cancelling `refetch`, so a read an event started after the render was replaced).
 */
export function useRereadOnRevision(sessionId: string | null, revision: number | null, queryKey: readonly unknown[]): void {
  const client = useQueryClient();
  const seen = useRef<{ sessionId: string | null; revision: number | null }>({ sessionId, revision });
  const keyRef = useRef(queryKey);
  keyRef.current = queryKey;
  useEffect(() => {
    const before = seen.current;
    seen.current = { sessionId, revision };
    if (sessionId === null || before.sessionId !== sessionId || before.revision === null || revision === null || revision === before.revision) return;
    readAfterRead(client, keyRef.current);
  }, [client, revision, sessionId]);
}

/** S12-P30A: the list page of a `useSessionAnalyses` read, for a surface that draws its rows outside 02; any other body has no rows to draw. */
export function analysisListOf(held: { body: AiNativeAnalysisListPage } | undefined): AiNativeAnalysisListPage | null {
  return held?.body.schema_version === "ai_native.analysis_list.v1" ? held.body : null;
}

/**
 * The poll of one analysis: while its newest attempt is QUEUED or RUNNING,
 * unless an event covers it (S10-A1: the session's stream is open and the
 * server announced an attempt move in this session; a closed stream re-reads
 * it, which puts the poll back).
 */
export function analysisPoll(client: QueryClient, actor: string, workspaceKey: string): ReadOptions<AiNativeAnalysis> {
  return {
    refetchInterval: (data) =>
      data && isActive(data.body) && !liveCovers(client, actor, workspaceKey, data.body.session_id, "ANALYSIS_ATTEMPT") ? pollDelay(data.unchanged) : false,
    same: (held, next) => held.etag === next.etag,
  };
}

/** One analysis, polled while its newest attempt is QUEUED or RUNNING, never after it is terminal. */
export function useAnalysisRead(actor: string, workspaceKey: string, analysisId: string | null) {
  const client = useQueryClient();
  return useRevalidated<AiNativeAnalysis>(
    aiNativeKeys.analysis(actor, workspaceKey, analysisId ?? "@none"),
    analysisId !== null,
    (etag, signal) => analysisApi.get(analysisId as string, { etag, signal }),
    analysisPoll(client, actor, workspaceKey),
  );
}

/**
 * Every analysis the screen lists (session list + agent receipts), under the
 * same keys and the same poll as the cards, so the Activity rows and the
 * header chip read the transitions the cards show (one request per key).
 */
export function useAnalysesRead(actor: string, workspaceKey: string, analysisIds: readonly string[]): AiNativeAnalysis[] {
  const client = useQueryClient();
  const results = useQueries({
    queries: analysisIds.map((id) =>
      readOptions<AiNativeAnalysis>(client, aiNativeKeys.analysis(actor, workspaceKey, id), true, (etag, signal) => analysisApi.get(id, { etag, signal }), analysisPoll(client, actor, workspaceKey)),
    ),
  });
  return results.flatMap((result) => (result.data ? [result.data.body] : []));
}

/** The session's exposure ledger (S2 wave 2), read like 05 reads it. */
export function useSessionExposures(actor: string, workspaceKey: string, sessionId: string | null) {
  return useRevalidated<AiNativeExposurePage>(aiNativeKeys.exposures(actor, workspaceKey, sessionId ?? "@none"), sessionId !== null, (etag, signal) =>
    aiNativeApi.exposures(sessionId as string, { etag, signal }),
  );
}

/** What a write answered, as the cached copy: the server's own document (QUEUED stays QUEUED), with no validator yet. */
export function asPolled<T>(body: T): Polled<T> {
  return { body, etag: null, unchanged: 0 };
}
