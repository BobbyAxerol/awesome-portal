/**
 * AI Native Loop — S12-A3 W3E (F76, A3 §9.1) · a re-read asked by an event never replaces the read in flight.
 *
 * F72 (`3d130e7c`) gave the snapshot this rule (`WorkspaceStore.readAfterEvent`); this module gives it to every other read an
 * event or a new revision asks for (the subject reads of `live.ts`, 01's analyses list). TanStack's `invalidateQueries` and
 * `refetch` cancel a read in flight by default, so a burst faster than one read answered none of them.
 *
 * - With nothing in flight the read starts at once. With a read in flight, that read is left to answer and one read is owed
 *   after it, whatever number of events came meanwhile: a burst costs one read at a time, and the owed read starts after the
 *   last of its events, so its answer is at least that new (the read barrier the snapshot has).
 * - The copy is marked stale either way: a read nobody shows reads on its next mount, so no invalidation is dropped.
 * - The debt is per query, and a query's key carries actor, workspace and session: another scope never pays it, and an old
 *   scope nobody shows any more sends nothing.
 * - A write's own re-read (a receipt invalidating its read) still replaces the read in flight, as the snapshot's does; a read
 *   owed during it follows it.
 */

import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";

const debts = new WeakMap<QueryClient, Set<string>>();

/** The queries of this client that owe one read after the one in flight, by hash; watched from the cache once per client. */
function debtsOf(client: QueryClient): Set<string> {
  const held = debts.get(client);
  if (held) return held;
  const owed = new Set<string>();
  debts.set(client, owed);
  client.getQueryCache().subscribe((event) => {
    const hash = event.query.queryHash;
    if (!owed.has(hash)) return;
    if (event.type === "removed") owed.delete(hash);
    /* The read in flight ended (answered, refused or cancelled with nothing after it): pay the debt outside the cache's own notification. */
    else if (event.type === "updated" && event.query.state.fetchStatus === "idle") {
      owed.delete(hash);
      queueMicrotask(() => readOrOwe(client, event.query));
    }
  });
  return owed;
}

function readOrOwe(client: QueryClient, query: Query): void {
  if (query.state.fetchStatus !== "idle") debtsOf(client).add(query.queryHash);
  else if (query.isActive()) void client.refetchQueries({ queryKey: query.queryKey, exact: true, type: "active" }, { cancelRefetch: false });
}

/** One read of the cached reads under `queryKey` (exact by default) after any read in flight; never a cancel. */
export function readAfterRead(client: QueryClient, queryKey: QueryKey, options: { exact?: boolean } = {}): void {
  const exact = options.exact ?? true;
  void client.invalidateQueries({ queryKey, exact, refetchType: "none" });
  for (const query of client.getQueryCache().findAll({ queryKey, exact, type: "active" })) readOrOwe(client, query);
}
