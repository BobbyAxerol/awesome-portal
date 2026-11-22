/**
 * S11-E1 (C3 leftover, BR-108 `db_write_rate`) · the write counter every AI
 * Native repository applies to its unit of work.
 *
 * A repository hands its statement builder a counting view of the pooled
 * client (`countWriteStatements`); after COMMIT it records the number of
 * write statements the unit made (`recordCommittedWrites`) under its store
 * name. A unit that rolls back records nothing, so the counter is committed
 * write statements, per store, in this process. The transaction frame
 * (BEGIN, SET LOCAL ROLE, set_config, COMMIT) runs on the raw client and is
 * never counted.
 *
 * A write statement is one that starts with INSERT, UPDATE, DELETE or MERGE,
 * or a WITH query whose body runs one of them. A function that writes inside
 * a SELECT (none on the request path; the owner-only retention function of
 * migration 163) is not counted: the counter names statements, not rows.
 *
 * What it never does: read the injected AiNativeClock, change a statement or
 * its parameters, or record a value for a unit that did not commit.
 */

import type { PoolClient } from "pg";

import { AI_NATIVE_OPS_METRICS, type AiNativeOpsMetrics } from "./ops-metrics";

/** The store label of each AI Native repository (one per repository; the composites name their own unit). */
export const AI_NATIVE_DB_STORES = ["session", "analysis", "memory", "experiments", "drafts", "authoring", "profile", "context", "provider", "capsules"] as const;
export type AiNativeDbStore = (typeof AI_NATIVE_DB_STORES)[number];

const LEADING = /^(?:\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)*/;
const WRITE_HEAD = /^(?:INSERT|UPDATE|DELETE|MERGE)\b/i;
const WITH_BODY_WRITE = /\b(?:INSERT\s+INTO|UPDATE\s+[\w."]+\s+SET|DELETE\s+FROM|MERGE\s+INTO)\b/i;

/** True for a statement that writes (see the file header). */
export function isWriteStatement(sql: string): boolean {
  const text = sql.replace(LEADING, "");
  if (WRITE_HEAD.test(text)) return true;
  return /^WITH\b/i.test(text) && WITH_BODY_WRITE.test(text);
}

/** A view of `client` whose `query` counts write statements; everything else is the client itself. */
export function countWriteStatements<C extends Pick<PoolClient, "query">>(client: C): { client: C; writes: () => number } {
  let writes = 0;
  const counted = new Proxy(client, {
    get(target, property, receiver) {
      if (property === "query") {
        return (...args: unknown[]) => {
          const first = args[0] as string | { text?: unknown } | undefined;
          const text = typeof first === "string" ? first : typeof first?.text === "string" ? first.text : "";
          if (isWriteStatement(text)) writes += 1;
          return (target.query as (...rest: unknown[]) => unknown).apply(target, args);
        };
      }
      const value = Reflect.get(target, property, receiver) as unknown;
      return typeof value === "function" ? (value as (...rest: unknown[]) => unknown).bind(target) : value;
    },
  });
  return { client: counted, writes: () => writes };
}

/** After COMMIT: the unit's write statements under its store (nothing for zero). */
export function recordCommittedWrites(store: AiNativeDbStore, writes: number, registry: AiNativeOpsMetrics = AI_NATIVE_OPS_METRICS): void {
  if (writes > 0) registry.countWrites(store, writes);
}
