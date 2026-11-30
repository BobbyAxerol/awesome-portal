/**
 * S11-C1 (BR-24) · the owner-role retention job of superseded lexical builds:
 * the call an operator runs (migration 163
 * `ai_native.prune_superseded_lexical_builds`) and the pure rule it applies,
 * mirrored here so the plan of a run can be checked without a database.
 *
 * Rule: a build is a candidate when a newer build of its workspace exists and
 * it was built more than `retainMs` before `nowUtcMs`; the newest build of a
 * workspace is never a candidate; at most `maxBuilds` per run, oldest first.
 * Dry run is the default; `apply` deletes the candidates' entries and rows.
 *
 * What it never does: run from the application (nothing in the module binds
 * it; the runtime role has no DELETE and cannot change a trigger), pick a
 * build that a search could still be served from, or run on a shared cell
 * without the owner's go-ahead (runbook in CONTEXT_AND_CACHE_POLICY.md §7).
 */

export const LEXICAL_RETENTION_DEFAULTS = Object.freeze({ retainMs: 24 * 60 * 60 * 1000, maxBuilds: 1_000, minimumRetainMs: 60 * 60 * 1000 });

export interface LexicalBuildFacts {
  build_id: string;
  workspace_id: string;
  built_at_utc_ms: number;
  entry_count: number;
}

export interface LexicalRetentionRow {
  pruned_build_id: string;
  pruned_workspace_id: string;
  pruned_built_at_utc_ms: number;
  pruned_entry_count: number;
  action: "WOULD_DELETE" | "DELETED";
}

export interface LexicalRetentionOptions {
  nowUtcMs: number;
  retainMs?: number;
  maxBuilds?: number;
  apply?: boolean;
}

function bounds(options: LexicalRetentionOptions): { now: number; retain: number; max: number; apply: boolean } {
  const retain = options.retainMs ?? LEXICAL_RETENTION_DEFAULTS.retainMs;
  const max = options.maxBuilds ?? LEXICAL_RETENTION_DEFAULTS.maxBuilds;
  if (!Number.isSafeInteger(options.nowUtcMs) || options.nowUtcMs < 0) throw new RangeError("nowUtcMs must be a safe non-negative integer");
  if (!Number.isSafeInteger(retain) || retain < LEXICAL_RETENTION_DEFAULTS.minimumRetainMs) throw new RangeError("retainMs must be at least one hour");
  if (!Number.isSafeInteger(max) || max < 1 || max > 10_000) throw new RangeError("maxBuilds must be in 1 … 10 000");
  return { now: options.nowUtcMs, retain, max, apply: options.apply === true };
}

const newer = (left: LexicalBuildFacts, right: LexicalBuildFacts) =>
  left.built_at_utc_ms > right.built_at_utc_ms || (left.built_at_utc_ms === right.built_at_utc_ms && left.build_id > right.build_id);

/** The candidates the SQL function would list for these builds (same order, same bound). */
export function planLexicalRetention(builds: readonly LexicalBuildFacts[], options: LexicalRetentionOptions): LexicalRetentionRow[] {
  const { now, retain, max, apply } = bounds(options);
  return builds
    .filter((build) => build.built_at_utc_ms < now - retain && builds.some((other) => other.workspace_id === build.workspace_id && newer(other, build)))
    .sort((left, right) => left.built_at_utc_ms - right.built_at_utc_ms || (left.build_id < right.build_id ? -1 : left.build_id > right.build_id ? 1 : 0))
    .slice(0, max)
    .map((build) => ({ pruned_build_id: build.build_id, pruned_workspace_id: build.workspace_id, pruned_built_at_utc_ms: build.built_at_utc_ms,
      pruned_entry_count: build.entry_count, action: apply ? "DELETED" : "WOULD_DELETE" }));
}

/** The statement and parameters of one run (the operator passes them to a client logged in as the schema owner). */
export function lexicalRetentionStatement(options: LexicalRetentionOptions): { text: string; values: [number, number, number, boolean] } {
  const { now, retain, max, apply } = bounds(options);
  return {
    text: "SELECT pruned_build_id, pruned_workspace_id, pruned_built_at_utc_ms::text AS pruned_built_at_utc_ms, pruned_entry_count, action"
      + " FROM ai_native.prune_superseded_lexical_builds($1::bigint, $2::bigint, $3::integer, $4::boolean)",
    values: [now, retain, max, apply],
  };
}

/** Runs the job on a client the operator owns (owner role); dry run unless `apply` is true. */
export async function runLexicalRetention(client: { query: (text: string, values: unknown[]) => Promise<{ rows: unknown[] }> }, options: LexicalRetentionOptions): Promise<LexicalRetentionRow[]> {
  const statement = lexicalRetentionStatement(options);
  const result = await client.query(statement.text, statement.values);
  return (result.rows as Array<Record<string, unknown>>).map((row) => ({
    pruned_build_id: String(row.pruned_build_id),
    pruned_workspace_id: String(row.pruned_workspace_id),
    pruned_built_at_utc_ms: Number(row.pruned_built_at_utc_ms),
    pruned_entry_count: Number(row.pruned_entry_count),
    action: row.action === "DELETED" ? "DELETED" : "WOULD_DELETE",
  }));
}
