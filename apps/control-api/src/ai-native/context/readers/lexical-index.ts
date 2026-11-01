/**
 * S2-B2 lexical discovery (V11 §12 `lexical_discovery`, DX-71, HF-V11-19):
 * a bounded per-workspace index of identifiers a research conversation may
 * name — run ids and display labels, alpha ids and names, alpha version
 * ids, optimization modes and strategy ids, reason codes, and parameter
 * names seen in read receipts — searched by case-insensitive token/prefix
 * match, where a token also starts after each `-` of an id (F31). It is never
 * semantic, never embeds text and never reads a source that is not on the
 * allowlist below.
 *
 * Sources (allowlist): REAL `ResearchRunLibraryService.list` pages of the
 * session's workspace (`researchRunLibraryListV1`, at most 100 pages of 50
 * rows) and the terms the S2-B2 readers observed in receipts of the same
 * workspace (absence codes, parameter names); FIXTURE the labelled
 * `research-attempt-lineage.healthy.valid.json` and
 * `research-compare.attempts.valid.json` fixtures. The alpha registry list
 * needs a PortalUser and is not read in-process (BR-20); alpha ids, names
 * and version ids come from the run library rows and filter catalog.
 *
 * Build and invalidation: a build is an immutable set of at most 5 000
 * entries stored append-only (`ai_native.lexical_index_builds` +
 * `ai_native.lexical_index`, migration 146). Before each search the index
 * probes the first run-library page and computes a content fingerprint
 * (`lx1_<sha256>` over the row totals, status counts, claim ledger, filter
 * catalog, the first page's run ids with their source update times, and the
 * observed terms). The run library's `as_of_utc_ms` is a transaction clock,
 * so it is kept as the build watermark but not used as the fingerprint. The
 * index rebuilds when the fingerprint moved or the build is older than
 * 15 minutes, at most once a minute per workspace (single flight); a search
 * served from a build whose fingerprint already moved says so
 * (`LEXICAL_INDEX_STALE`, complete false).
 *
 * S11-C1 (F14-07): with persisted terms (context v1) `observe` starts a
 * background flush of the new terms (one per workspace at a time) and the
 * shutdown hook waits up to `LEXICAL_SHUTDOWN_FLUSH_MS` for the rest, so a
 * process that restarts before serving a search keeps what it observed.
 * Superseded builds are retired only by the owner-role retention job of
 * migration 163 (BR-24), never by the runtime.
 *
 * What it never does: it never searches or builds without re-checking the
 * actor's membership, never returns an entry of another workspace, never
 * caches a result across actors (only the workspace-scoped build is shared,
 * exactly like the run library it is built from), never updates or deletes
 * a stored entry, and never claims completeness for a capped build or a
 * capped hit list.
 */

import { createHash } from "node:crypto";

import { type BeforeApplicationShutdown, Inject, Injectable, Optional } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import { acquireResearchPoolClient, BoundedResearchReadAdmission } from "../../../research/bounded-read";
import { RESEARCH_DB_RUNTIME_ROLE } from "../../../research/contracts";
import { ResearchRunLibraryQuerySchema, ResearchRunLibraryResponseSchema } from "../../../research/run-library.contract";
import { ResearchRunLibraryService } from "../../../research/run-library.service";
import { WorkspacesRepository } from "../../../repos/workspaces";
import { CONTROL_API_CONFIG, CONTROL_API_POOL } from "../../../tokens";
import type { ControlApiConfig } from "../../../config"; // S10-B2 (F5-02)
import { AiNativeClock } from "../../clock";
import { newAiNativeId } from "../../ids";
import { readResearchFixture } from "./paging";
import {
  AiNativeReadError,
  assertReaderMember,
  classifyResearchReadError,
  makeReadReceipt,
  type ReaderInput,
  type ReaderSourceKind,
  type ReadResult,
} from "./receipt";

export const AI_NATIVE_LEXICAL_INDEX = Symbol("AI_NATIVE_LEXICAL_INDEX");
export const AI_NATIVE_LEXICAL_STORE = Symbol("AI_NATIVE_LEXICAL_STORE");
export const AI_NATIVE_LEXICAL_SOURCE = Symbol("AI_NATIVE_LEXICAL_SOURCE");

export const LEXICAL_MAXIMUM_ENTRIES = 5_000;
export const LEXICAL_MAXIMUM_HITS = 50;
export const LEXICAL_MAXIMUM_PAGES = 100;
export const LEXICAL_REBUILD_MIN_INTERVAL_MS = 60_000;
export const LEXICAL_MAXIMUM_BUILD_AGE_MS = 15 * 60_000;
export const LEXICAL_MAXIMUM_OBSERVED_TERMS = 500;
/** S11-C1 (F14-07): the longest a shutdown waits for observed terms to reach the store. */
export const LEXICAL_SHUTDOWN_FLUSH_MS = 2_000;
const CANDIDATE_LIMIT = 500;
const ENTRY_TEXT_MAX = 512;

export const LEXICAL_KINDS = ["RUN", "ALPHA", "ALPHA_VERSION", "MODE", "STRATEGY", "REASON_CODE", "PARAMETER"] as const;
export type LexicalKind = (typeof LEXICAL_KINDS)[number];
const KIND_RANK: Record<LexicalKind, number> = { RUN: 0, ALPHA: 1, ALPHA_VERSION: 2, PARAMETER: 3, REASON_CODE: 4, MODE: 5, STRATEGY: 6 };

export interface LexicalEntry {
  entry_key: string;
  kind: LexicalKind;
  text: string;
  source_operation: string;
  ref_run_id: string | null;
  ref_alpha_id: string | null;
}

export interface LexicalBuild {
  build_id: string;
  workspace_id: string;
  source_kind: ReaderSourceKind;
  source_revision: string;
  watermark_utc_ms: number;
  built_at_utc_ms: number;
  entry_count: number;
  /** False when the build hit the page or entry cap. */
  complete: boolean;
}

/** Append-only storage of builds and entries, always scoped by workspace. */
export interface LexicalIndexStore {
  latestBuild(workspaceId: string): Promise<LexicalBuild | null>;
  insertBuild(build: LexicalBuild, entries: readonly LexicalEntry[], builtBy: string): Promise<void>;
  /** Entries of that build (and workspace) whose lower-cased text contains every token; at most `limit`. */
  candidates(workspaceId: string, buildId: string, tokens: readonly string[], limit: number): Promise<LexicalEntry[]>;
  /* S10-B2 (F5-02, migration 158): observed terms persisted per workspace, append-only, at most 500; optional so S2 fakes still fit. */
  /** Append the terms not stored yet (a stored term is never rewritten); stops at the per-workspace cap. */
  insertObservedTerms?(workspaceId: string, terms: readonly ObservedTerm[], observedAtUtcMs: number): Promise<void>;
  /** The stored terms of the workspace, oldest first, at most `limit`. */
  observedTerms?(workspaceId: string, limit: number): Promise<ObservedTerm[]>;
}

/** What a source snapshot yields: a fingerprint, its watermark and (on demand) the entries. */
export interface LexicalSourceProbe {
  fingerprintInput: unknown;
  watermarkUtcMs: number;
}

export interface LexicalSourceSnapshot extends LexicalSourceProbe {
  entries: LexicalEntry[];
  complete: boolean;
}

export interface LexicalSource {
  readonly kind: ReaderSourceKind;
  readonly operationId: string;
  probe(scope: { workspaceId: string; actorUserId: string }, signal?: AbortSignal): Promise<LexicalSourceProbe>;
  snapshot(scope: { workspaceId: string; actorUserId: string }, signal?: AbortSignal): Promise<LexicalSourceSnapshot>;
}

// ------------------------------------------------------------------ entries

const TOKEN_SPLIT = /[^a-z0-9_.:-]+/;
const REASON = /^[A-Z][A-Z0-9_]{2,159}$/;
const PARAMETER = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export function tokensOf(text: string): string[] {
  return text.toLowerCase().split(TOKEN_SPLIT).filter((token) => token.length > 0);
}

/** Collects entries keyed by `entry_key`; the first source that names a key wins, the cap is enforced. */
export class LexicalEntryCollector {
  private readonly entries = new Map<string, LexicalEntry>();
  capped = false;

  add(kind: LexicalKind, key: string, parts: ReadonlyArray<string | null | undefined>, sourceOperation: string, ref: { run_id?: string | null; alpha_id?: string | null } = {}): void {
    const entryKey = `${kind.toLowerCase()}:${key}`.slice(0, 200);
    if (this.entries.has(entryKey)) return;
    if (this.entries.size >= LEXICAL_MAXIMUM_ENTRIES) {
      this.capped = true;
      return;
    }
    const text = [...new Set(parts.filter((part): part is string => typeof part === "string" && part.length > 0))].join(" ").slice(0, ENTRY_TEXT_MAX);
    if (text.length === 0) return;
    this.entries.set(entryKey, {
      entry_key: entryKey,
      kind,
      text,
      source_operation: sourceOperation,
      ref_run_id: ref.run_id ?? null,
      ref_alpha_id: ref.alpha_id ?? null,
    });
  }

  /** Reason codes anywhere under a value (`reason_code` keys only, the upstream's own codes). */
  addReasonCodes(value: unknown, sourceOperation: string, runId: string | null, depth = 0): void {
    if (depth > 8 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) this.addReasonCodes(item, sourceOperation, runId, depth + 1);
      return;
    }
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if ((key === "reason_code" || key.endsWith("_reason_code")) && typeof item === "string" && REASON.test(item)) {
        this.add("REASON_CODE", item, [item], sourceOperation, { run_id: runId });
      } else {
        this.addReasonCodes(item, sourceOperation, runId, depth + 1);
      }
    }
  }

  list(): LexicalEntry[] {
    return [...this.entries.values()];
  }
}

/** A term an S2-B2 reader saw in a receipt of this workspace (absence code or parameter name). */
export interface ObservedTerm {
  kind: "REASON_CODE" | "PARAMETER";
  term: string;
  source_operation: string;
  run_id: string | null;
}

// ------------------------------------------------------------------ sources

export const LEXICAL_RUN_LIBRARY_PAGE = 50;

/** REAL source: the workspace's run library pages, read in-process (`researchRunLibraryListV1`). */
@Injectable()
export class RunLibraryLexicalSource implements LexicalSource {
  readonly kind = "REAL" as const;
  readonly operationId = "researchRunLibraryListV1";

  constructor(@Inject(ResearchRunLibraryService) private readonly library: Pick<ResearchRunLibraryService, "list">) {}

  private async page(scope: { workspaceId: string; actorUserId: string }, cursor: string | null) {
    const query = ResearchRunLibraryQuerySchema.safeParse({ limit: LEXICAL_RUN_LIBRARY_PAGE, ...(cursor ? { cursor } : {}) });
    if (!query.success) throw new AiNativeReadError("UNAVAILABLE");
    let raw: unknown;
    try {
      raw = await this.library.list(scope, query.data);
    } catch (error) {
      throw classifyResearchReadError(error) ?? error;
    }
    const parsed = ResearchRunLibraryResponseSchema.safeParse(raw);
    if (!parsed.success) throw new AiNativeReadError("UNAVAILABLE");
    return parsed.data;
  }

  async probe(scope: { workspaceId: string; actorUserId: string }): Promise<LexicalSourceProbe> {
    const first = await this.page(scope, null);
    return {
      watermarkUtcMs: first.as_of_utc_ms,
      fingerprintInput: {
        total_rows: first.page.total_rows,
        counters: first.counters,
        status_counts: first.status_counts,
        claim_ledger: first.claim_ledger,
        filter_catalog: first.filter_catalog,
        head: first.items.map((item) => [item.run_id, item.status, item.source_updated_at_utc_ms]),
      },
    };
  }

  async snapshot(scope: { workspaceId: string; actorUserId: string }): Promise<LexicalSourceSnapshot> {
    const collector = new LexicalEntryCollector();
    let cursor: string | null = null;
    let probe: LexicalSourceProbe | null = null;
    let pages = 0;
    let exhausted = false;
    while (pages < LEXICAL_MAXIMUM_PAGES && !collector.capped) {
      const page = await this.page(scope, cursor);
      pages += 1;
      if (probe === null) {
        probe = {
          watermarkUtcMs: page.as_of_utc_ms,
          fingerprintInput: {
            total_rows: page.page.total_rows,
            counters: page.counters,
            status_counts: page.status_counts,
            claim_ledger: page.claim_ledger,
            filter_catalog: page.filter_catalog,
            head: page.items.map((item) => [item.run_id, item.status, item.source_updated_at_utc_ms]),
          },
        };
        for (const alpha of page.filter_catalog.alphas) {
          collector.add("ALPHA", alpha.alpha_id, [alpha.alpha_id, alpha.alpha_name], this.operationId, { alpha_id: alpha.alpha_id });
        }
        for (const mode of page.filter_catalog.modes) collector.add("MODE", mode.key, [mode.key, mode.display], this.operationId);
      }
      for (const item of page.items) {
        collector.add("RUN", item.run_id, [
          item.run_id, item.display_label, item.status, item.mode.key, item.mode.schedule, item.strategy_id.value,
          item.instrument.display, item.binding?.alpha_id, item.binding?.alpha_version_id,
        ], this.operationId, { run_id: item.run_id, alpha_id: item.binding?.alpha_id ?? null });
        if (item.binding) {
          collector.add("ALPHA", item.binding.alpha_id, [item.binding.alpha_id, item.binding.alpha_name], this.operationId, { alpha_id: item.binding.alpha_id });
          collector.add("ALPHA_VERSION", item.binding.alpha_version_id, [item.binding.alpha_version_id, item.binding.av, item.binding.alpha_id],
            this.operationId, { alpha_id: item.binding.alpha_id });
        }
        if (item.strategy_id.value) collector.add("STRATEGY", item.strategy_id.value, [item.strategy_id.value], this.operationId, { run_id: item.run_id });
        collector.addReasonCodes(item, this.operationId, item.run_id);
      }
      if (!page.page.has_more || !page.page.next_cursor) {
        exhausted = true;
        break;
      }
      cursor = page.page.next_cursor;
    }
    if (!probe) throw new AiNativeReadError("UNAVAILABLE");
    return { ...probe, entries: collector.list(), complete: exhausted && !collector.capped };
  }
}

export const LEXICAL_FIXTURES = ["research-attempt-lineage.healthy.valid.json", "research-compare.attempts.valid.json"] as const;

/** FIXTURE source: identifiers of two labelled contracts fixtures (DX-72); one fixed build per process. */
export class FixtureLexicalSource implements LexicalSource {
  readonly kind = "FIXTURE" as const;
  readonly operationId = "researchAttemptLineageGetV1";

  constructor(private readonly dir?: string) {}

  async probe(): Promise<LexicalSourceProbe> {
    return { watermarkUtcMs: 0, fingerprintInput: { fixtures: LEXICAL_FIXTURES } };
  }

  async snapshot(): Promise<LexicalSourceSnapshot> {
    const collector = new LexicalEntryCollector();
    for (const name of LEXICAL_FIXTURES) {
      const body = readResearchFixture(name, this.dir) as Record<string, unknown>;
      const operation = name.startsWith("research-compare") ? "researchCompareGetV1" : this.operationId;
      const alpha = body.alpha as { alpha_id?: string; name?: string; versions?: Array<{ alpha_version_id?: string }> } | undefined;
      if (alpha?.alpha_id) {
        collector.add("ALPHA", alpha.alpha_id, [alpha.alpha_id, alpha.name], operation, { alpha_id: alpha.alpha_id });
        for (const version of alpha.versions ?? []) {
          if (version.alpha_version_id) collector.add("ALPHA_VERSION", version.alpha_version_id, [version.alpha_version_id, alpha.alpha_id], operation, { alpha_id: alpha.alpha_id });
        }
      }
      walkRunIds(body, (runId, label) => collector.add("RUN", runId, [runId, label], operation, { run_id: runId, alpha_id: alpha?.alpha_id ?? null }));
      collector.addReasonCodes(body, operation, null);
    }
    return { watermarkUtcMs: 0, fingerprintInput: { fixtures: LEXICAL_FIXTURES }, entries: collector.list(), complete: !collector.capped };
  }
}

function walkRunIds(value: unknown, visit: (runId: string, label: string | null) => void, depth = 0): void {
  if (depth > 8 || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) walkRunIds(item, visit, depth + 1);
    return;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.run_id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(record.run_id)) {
    visit(record.run_id, typeof record.display_label === "string" ? record.display_label : null);
  }
  for (const item of Object.values(record)) walkRunIds(item, visit, depth + 1);
}

// ------------------------------------------------------------------ stores

/** In-memory store (tests and a deployment without PostgreSQL); same append-only semantics. */
export class AiNativeLexicalMemoryStore implements LexicalIndexStore {
  readonly builds: LexicalBuild[] = [];
  readonly entries = new Map<string, Array<LexicalEntry & { workspace_id: string }>>();
  /** S10-B2 (F5-02): observed terms per workspace in insertion order (the migration 158 key: workspace, kind, term). */
  readonly terms = new Map<string, ObservedTerm[]>();

  async insertObservedTerms(workspaceId: string, terms: readonly ObservedTerm[]): Promise<void> {
    const own = this.terms.get(workspaceId) ?? [];
    for (const term of terms) {
      if (own.length >= LEXICAL_MAXIMUM_OBSERVED_TERMS) break;
      if (!own.some((item) => item.kind === term.kind && item.term === term.term)) own.push({ ...term });
    }
    this.terms.set(workspaceId, own);
  }

  async observedTerms(workspaceId: string, limit: number): Promise<ObservedTerm[]> {
    return (this.terms.get(workspaceId) ?? []).slice(0, limit).map((term) => ({ ...term }));
  }

  async latestBuild(workspaceId: string): Promise<LexicalBuild | null> {
    const own = this.builds.filter((build) => build.workspace_id === workspaceId);
    return own.length === 0 ? null : own.reduce((latest, build) => (build.built_at_utc_ms >= latest.built_at_utc_ms ? build : latest));
  }

  async insertBuild(build: LexicalBuild, entries: readonly LexicalEntry[]): Promise<void> {
    this.builds.push({ ...build });
    this.entries.set(build.build_id, entries.map((entry) => ({ ...entry, workspace_id: build.workspace_id })));
  }

  async candidates(workspaceId: string, buildId: string, tokens: readonly string[], limit: number): Promise<LexicalEntry[]> {
    const rows = this.entries.get(buildId) ?? [];
    return rows
      .filter((row) => row.workspace_id === workspaceId && tokens.every((token) => row.text.toLowerCase().includes(token)))
      .slice(0, limit)
      .map(({ workspace_id: _w, ...entry }) => entry);
  }
}

/** Database budget of the index (inside the AI Native share of the pool). */
const LEXICAL_DB_BUDGET = Object.freeze({
  maximumConcurrent: 2,
  maximumQueued: 8,
  queueWaitMs: 1_000,
  acquireTimeoutMs: 1_000,
  statementTimeoutMs: 2_000,
});

/** PostgreSQL store over migration 146; runtime role `portal_research_runtime` (SELECT, INSERT only). */
@Injectable()
export class AiNativeLexicalIndexRepository implements LexicalIndexStore {
  private readonly admission = new BoundedResearchReadAdmission<AiNativeReadError>({
    maximumActive: LEXICAL_DB_BUDGET.maximumConcurrent,
    maximumQueued: LEXICAL_DB_BUDGET.maximumQueued,
    waitTimeoutMs: LEXICAL_DB_BUDGET.queueWaitMs,
    unavailable: () => new AiNativeReadError("UNAVAILABLE"),
  });

  constructor(@Inject(CONTROL_API_POOL) private readonly pool: Pool) {}

  private async run<T>(mode: "read" | "write", work: (client: PoolClient) => Promise<T>): Promise<T> {
    const release = await this.admission.acquire();
    let client: PoolClient | undefined;
    let began = false;
    try {
      client = await acquireResearchPoolClient(this.pool.connect(), LEXICAL_DB_BUDGET.acquireTimeoutMs, () => new AiNativeReadError("UNAVAILABLE"));
      await client.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN ISOLATION LEVEL READ COMMITTED");
      began = true;
      await client.query(`SET LOCAL ROLE ${RESEARCH_DB_RUNTIME_ROLE}`);
      await client.query("SELECT set_config('statement_timeout', $1, true)", [`${LEXICAL_DB_BUDGET.statementTimeoutMs}ms`]);
      const result = await work(client);
      await client.query("COMMIT");
      began = false;
      return result;
    } catch (error) {
      if (began && client) await client.query("ROLLBACK").catch(() => undefined);
      if (error instanceof AiNativeReadError) throw error;
      const typed = new AiNativeReadError("UNAVAILABLE");
      (typed as Error & { cause?: unknown }).cause = error;
      throw typed;
    } finally {
      client?.release();
      release();
    }
  }

  latestBuild(workspaceId: string): Promise<LexicalBuild | null> {
    return this.run("read", async (client) => {
      const result = await client.query(
        `SELECT build_id, workspace_id, source_kind, source_revision, watermark_utc_ms, built_at_utc_ms, entry_count, complete
           FROM ai_native.lexical_index_builds
          WHERE workspace_id = $1
          ORDER BY built_at_utc_ms DESC, build_id DESC
          LIMIT 1`,
        [workspaceId],
      );
      const row = result.rows[0] as Record<string, unknown> | undefined;
      if (!row) return null;
      return {
        build_id: String(row.build_id),
        workspace_id: String(row.workspace_id),
        source_kind: row.source_kind === "FIXTURE" ? "FIXTURE" : "REAL",
        source_revision: String(row.source_revision),
        watermark_utc_ms: Number(row.watermark_utc_ms),
        built_at_utc_ms: Number(row.built_at_utc_ms),
        entry_count: Number(row.entry_count),
        complete: row.complete === true,
      };
    });
  }

  insertBuild(build: LexicalBuild, entries: readonly LexicalEntry[], builtBy: string): Promise<void> {
    return this.run("write", async (client) => {
      await client.query(
        `INSERT INTO ai_native.lexical_index_builds
           (build_id, workspace_id, source_kind, source_revision, watermark_utc_ms, built_at_utc_ms, entry_count, complete, built_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [build.build_id, build.workspace_id, build.source_kind, build.source_revision, build.watermark_utc_ms,
          build.built_at_utc_ms, build.entry_count, build.complete, builtBy],
      );
      for (let start = 0; start < entries.length; start += 1_000) {
        const chunk = entries.slice(start, start + 1_000);
        await client.query(
          `INSERT INTO ai_native.lexical_index
             (build_id, workspace_id, entry_key, kind, text, source_operation, source_revision, ref_run_id, ref_alpha_id, watermark_utc_ms, built_at_utc_ms)
           SELECT $1, $2, entry_key, kind, text, source_operation, $3, ref_run_id, ref_alpha_id, $4, $5
             FROM unnest($6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[])
                  AS e(entry_key, kind, text, source_operation, ref_run_id, ref_alpha_id)`,
          [build.build_id, build.workspace_id, build.source_revision, build.watermark_utc_ms, build.built_at_utc_ms,
            chunk.map((entry) => entry.entry_key), chunk.map((entry) => entry.kind), chunk.map((entry) => entry.text),
            chunk.map((entry) => entry.source_operation), chunk.map((entry) => entry.ref_run_id), chunk.map((entry) => entry.ref_alpha_id)],
        );
      }
    });
  }

  /* S10-B2 (F5-02, migration 158): append-only, the cap counted in the same transaction (a racing writer may pass it by a few rows; reads stop at 500). */
  insertObservedTerms(workspaceId: string, terms: readonly ObservedTerm[], observedAtUtcMs: number): Promise<void> {
    return this.run("write", async (client) => {
      const counted = await client.query("SELECT count(*)::int AS n FROM ai_native.lexical_observed_terms WHERE workspace_id = $1", [workspaceId]);
      const room = LEXICAL_MAXIMUM_OBSERVED_TERMS - Number((counted.rows[0] as { n?: unknown } | undefined)?.n ?? 0);
      const chunk = terms.slice(0, Math.max(room, 0));
      if (chunk.length === 0) return;
      await client.query(
        `INSERT INTO ai_native.lexical_observed_terms (workspace_id, kind, term, source_operation, run_id, observed_at_utc_ms)
         SELECT $1, kind, term, source_operation, run_id, $2
           FROM unnest($3::text[], $4::text[], $5::text[], $6::text[]) AS t(kind, term, source_operation, run_id)
         ON CONFLICT (workspace_id, kind, term) DO NOTHING`,
        [workspaceId, observedAtUtcMs, chunk.map((term) => term.kind), chunk.map((term) => term.term), chunk.map((term) => term.source_operation),
          chunk.map((term) => term.run_id)],
      );
    });
  }

  observedTerms(workspaceId: string, limit: number): Promise<ObservedTerm[]> {
    return this.run("read", async (client) => {
      const result = await client.query(
        `SELECT kind, term, source_operation, run_id FROM ai_native.lexical_observed_terms
          WHERE workspace_id = $1 ORDER BY observed_at_utc_ms ASC, kind ASC, term ASC LIMIT $2`,
        [workspaceId, limit],
      );
      return result.rows.map((row: Record<string, unknown>) => ({
        kind: row.kind === "PARAMETER" ? "PARAMETER" as const : "REASON_CODE" as const,
        term: String(row.term),
        source_operation: String(row.source_operation),
        run_id: row.run_id === null || row.run_id === undefined ? null : String(row.run_id),
      }));
    });
  }

  candidates(workspaceId: string, buildId: string, tokens: readonly string[], limit: number): Promise<LexicalEntry[]> {
    return this.run("read", async (client) => {
      // Every token is a bound parameter matched with strpos (no LIKE pattern, nothing to escape).
      const clauses = tokens.map((_, index) => `strpos(lower(text), $${index + 4}) > 0`).join(" AND ");
      const result = await client.query(
        `SELECT entry_key, kind, text, source_operation, ref_run_id, ref_alpha_id
           FROM ai_native.lexical_index
          WHERE workspace_id = $1 AND build_id = $2 ${clauses ? `AND ${clauses}` : ""}
          ORDER BY entry_key
          LIMIT $3`,
        [workspaceId, buildId, limit, ...tokens],
      );
      return result.rows.map((row: Record<string, unknown>) => ({
        entry_key: String(row.entry_key),
        kind: row.kind as LexicalKind,
        text: String(row.text),
        source_operation: String(row.source_operation),
        ref_run_id: row.ref_run_id === null ? null : String(row.ref_run_id),
        ref_alpha_id: row.ref_alpha_id === null ? null : String(row.ref_alpha_id),
      }));
    });
  }
}

// ------------------------------------------------------------------ service

export interface LexicalSearchInput extends ReaderInput {
  query: string;
  kinds?: readonly LexicalKind[];
  limit?: number;
}

export interface LexicalHit {
  entry_key: string;
  kind: LexicalKind;
  text: string;
  source_operation: string;
  ref: { run_id?: string; alpha_id?: string };
}

export interface LexicalSearchData {
  hits: LexicalHit[];
  matched: number;
  build: { build_id: string; source_revision: string; watermark_utc_ms: number; built_at_utc_ms: number; entry_count: number; complete: boolean };
  stale: boolean;
}

/** `lx1_<sha256>` content fingerprint of a source probe plus the observed terms. */
export function lexicalFingerprint(input: unknown, observed: readonly ObservedTerm[]): string {
  const terms = observed.map((term) => `${term.kind}:${term.term}`).sort();
  return `lx1_${createHash("sha256").update(JSON.stringify({ input, terms })).digest("hex")}`;
}

export function normaliseQuery(query: string): string[] {
  return [...new Set(tokensOf(query).filter((token) => token.length >= 2).map((token) => token.slice(0, 64)))].slice(0, 8);
}

/**
 * Token/prefix match: every query token is a prefix of some token of the entry,
 * or (F31) starts right after a `-` inside one, so `rsi` and `rsi-poly` reach
 * `delta-rsi-polynomial-alpha`. Returns a rank, or -1. An entry every query token
 * reaches at a token start ranks by its exact-token count, ahead of any entry
 * that needs a part (ranked by its exact tokens and parts): the hits and the order
 * of the token match stay the head of the list, and part-only hits follow them.
 */
export function matchScore(entry: LexicalEntry, queryTokens: readonly string[]): number {
  const entryTokens = tokensOf(entry.text);
  const parts = entryTokens.flatMap((token) => token.split("-"));
  let exact = 0;
  let exactParts = 0;
  let needsPart = false;
  for (const token of queryTokens) {
    if (!entryTokens.some((candidate) => candidate.startsWith(token))) {
      if (!entryTokens.some((candidate) => candidate.includes(`-${token}`))) return -1;
      needsPart = true;
    }
    if (entryTokens.includes(token)) exact += 1;
    else if (parts.includes(token)) exactParts += 1;
  }
  return needsPart ? exact + exactParts : queryTokens.length + 1 + exact;
}

@Injectable()
export class AiNativeLexicalIndex implements BeforeApplicationShutdown {
  private readonly observed = new Map<string, Map<string, ObservedTerm>>();
  private readonly building = new Map<string, Promise<LexicalBuild>>();
  /** S10-B2 (F5-02): `kind:term` keys of each workspace already appended to the store by this process. */
  private readonly flushed = new Map<string, Set<string>>();
  /** S11-C1 (F14-07): the background flush of each workspace (single flight), started by `observe`. */
  private readonly flushing = new Map<string, Promise<void>>();

  constructor(
    @Inject(AI_NATIVE_LEXICAL_STORE) private readonly store: LexicalIndexStore,
    @Inject(AI_NATIVE_LEXICAL_SOURCE) private readonly source: LexicalSource,
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember">,
    @Optional() @Inject(AiNativeClock) private readonly clock: Pick<AiNativeClock, "now"> = new AiNativeClock(),
    /* S10-B2 (F5-02): with FEATURE_AI_NATIVE_CONTEXT_V1 on the observed terms persist per workspace; absent / off = the S2 in-process set. */
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE_CONTEXT_V1"> | null = null,
  ) {}

  get kind(): ReaderSourceKind {
    return this.source.kind;
  }

  /** Record terms a reader saw in a receipt of this workspace; they join the next build (bounded). */
  observe(workspaceId: string, terms: readonly ObservedTerm[]): void {
    let own = this.observed.get(workspaceId);
    if (!own) {
      own = new Map();
      this.observed.set(workspaceId, own);
    }
    for (const term of terms) {
      const valid = term.kind === "REASON_CODE" ? REASON.test(term.term) : PARAMETER.test(term.term);
      if (!valid || own.has(`${term.kind}:${term.term}`)) continue;
      if (own.size >= LEXICAL_MAXIMUM_OBSERVED_TERMS) break;
      own.set(`${term.kind}:${term.term}`, { ...term });
    }
    // S11-C1 (F14-07): with persistence the new terms start their way to the store now, not at the next search.
    if (this.persistsTerms()) this.scheduleFlush(workspaceId);
  }

  /** S11-C1 (F14-07): one background flush per workspace at a time; a failure leaves the terms pending for the next flush. */
  private scheduleFlush(workspaceId: string): void {
    if (this.flushing.has(workspaceId)) return;
    const work = this.appendPending(workspaceId).catch(() => undefined).finally(() => this.flushing.delete(workspaceId));
    this.flushing.set(workspaceId, work);
  }

  /**
   * S11-C1 (F14-07): appends the terms not yet in the store; they count as appended before the write (so two flushes
   * never send the same term) and go back to pending if the write fails.
   */
  private async appendPending(workspaceId: string): Promise<void> {
    const done = this.flushed.get(workspaceId) ?? new Set<string>();
    this.flushed.set(workspaceId, done);
    const pending = this.observedOf(workspaceId).filter((term) => !done.has(`${term.kind}:${term.term}`));
    if (pending.length === 0) return;
    for (const term of pending) done.add(`${term.kind}:${term.term}`);
    try {
      await this.store.insertObservedTerms!(workspaceId, pending, this.clock.now());
    } catch (error) {
      for (const term of pending) done.delete(`${term.kind}:${term.term}`);
      throw error;
    }
  }

  /**
   * S11-C1 (F14-07): waits for the running flushes and flushes what is still pending, bounded by `timeoutMs`; returns
   * whether everything observed reached the store. Never throws (a shutdown must not fail on it).
   */
  async flushObserved(timeoutMs: number = LEXICAL_SHUTDOWN_FLUSH_MS): Promise<boolean> {
    if (!this.persistsTerms()) return true;
    const work = (async () => {
      await Promise.all([...this.flushing.values()]);
      for (const workspaceId of this.observed.keys()) await this.appendPending(workspaceId);
      return true;
    })().catch(() => false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
      timer.unref?.();
    });
    try {
      return await Promise.race([work, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** S11-C1 (F14-07): Nest calls this before the pool closes (`enableShutdownHooks`), so a restart keeps the observed terms. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.flushObserved();
  }

  private observedOf(workspaceId: string): ObservedTerm[] {
    return [...(this.observed.get(workspaceId)?.values() ?? [])];
  }

  /** S10-B2 (F5-02): persistence is on with context v1 and a store that keeps terms. */
  private persistsTerms(): boolean {
    return this.config?.FEATURE_AI_NATIVE_CONTEXT_V1 === "true" && this.store.insertObservedTerms !== undefined && this.store.observedTerms !== undefined;
  }

  /**
   * S10-B2 (F5-02): the terms a build and its fingerprint use. With persistence
   * the terms seen since the last flush are appended first (run before a build
   * reads anything, after the membership check) and the stored set (≤ 500,
   * oldest first) is the answer, so a restart keeps them; a store that cannot
   * be reached falls back to this process's set, never to nothing.
   */
  private async observedFor(workspaceId: string): Promise<ObservedTerm[]> {
    if (!this.persistsTerms()) return this.observedOf(workspaceId);
    try {
      await this.flushing.get(workspaceId); // S11-C1 (F14-07): a background flush in flight finishes first
      await this.appendPending(workspaceId);
      return await this.store.observedTerms!(workspaceId, LEXICAL_MAXIMUM_OBSERVED_TERMS);
    } catch {
      return this.observedOf(workspaceId);
    }
  }

  /**
   * Make sure a usable build exists for the workspace: build when there is
   * none, rebuild when the fingerprint moved or the build is too old (at most
   * once a minute, single flight). Returns the build and whether it is stale.
   */
  async ensureBuild(input: ReaderInput): Promise<{ build: LexicalBuild; stale: boolean }> {
    await assertReaderMember(this.workspaces, input);
    const scope = { workspaceId: input.workspaceId, actorUserId: input.actorUserId };
    const latest = await this.store.latestBuild(input.workspaceId);
    const probe = await this.source.probe(scope, input.signal);
    const fingerprint = lexicalFingerprint(probe.fingerprintInput, await this.observedFor(input.workspaceId)); // S10-B2 (F5-02)
    const now = this.clock.now();
    const moved = latest === null || latest.source_revision !== fingerprint || latest.source_kind !== this.source.kind
      || now - latest.built_at_utc_ms > LEXICAL_MAXIMUM_BUILD_AGE_MS;
    if (!moved) return { build: latest, stale: false };
    if (latest !== null && now - latest.built_at_utc_ms < LEXICAL_REBUILD_MIN_INTERVAL_MS) {
      return { build: latest, stale: latest.source_revision !== fingerprint };
    }
    const build = await this.rebuild(input);
    return { build, stale: false };
  }

  private rebuild(input: ReaderInput): Promise<LexicalBuild> {
    const running = this.building.get(input.workspaceId);
    if (running) return running;
    const work = (async () => {
      // Membership again right before the build reads anything (V11 §12.5).
      await assertReaderMember(this.workspaces, input);
      const scope = { workspaceId: input.workspaceId, actorUserId: input.actorUserId };
      const snapshot = await this.source.snapshot(scope, input.signal);
      const observed = await this.observedFor(input.workspaceId); // S10-B2 (F5-02)
      const collector = new LexicalEntryCollector();
      for (const entry of snapshot.entries) {
        collector.add(entry.kind, entry.entry_key.slice(entry.entry_key.indexOf(":") + 1), [entry.text], entry.source_operation,
          { run_id: entry.ref_run_id, alpha_id: entry.ref_alpha_id });
      }
      for (const term of observed) collector.add(term.kind, term.term, [term.term], term.source_operation, { run_id: term.run_id });
      const entries = collector.list();
      const build: LexicalBuild = {
        build_id: newAiNativeId("lxb"),
        workspace_id: input.workspaceId,
        source_kind: this.source.kind,
        source_revision: lexicalFingerprint(snapshot.fingerprintInput, observed),
        watermark_utc_ms: snapshot.watermarkUtcMs,
        built_at_utc_ms: this.clock.now(),
        entry_count: entries.length,
        complete: snapshot.complete && !collector.capped,
      };
      await this.store.insertBuild(build, entries, input.actorUserId);
      return build;
    })();
    this.building.set(input.workspaceId, work);
    return work.finally(() => this.building.delete(input.workspaceId));
  }

  /** Search the workspace's index; membership is re-checked before the build and again before the search. */
  async search(input: LexicalSearchInput): Promise<ReadResult<LexicalSearchData>> {
    const tokens = normaliseQuery(input.query);
    if (tokens.length === 0) throw new AiNativeReadError("UNAVAILABLE");
    const { build, stale } = await this.ensureBuild(input);
    await assertReaderMember(this.workspaces, input);
    const limit = Math.min(Math.max(input.limit ?? LEXICAL_MAXIMUM_HITS, 1), LEXICAL_MAXIMUM_HITS);
    const kinds = input.kinds && input.kinds.length > 0 ? new Set(input.kinds) : null;
    const candidates = await this.store.candidates(input.workspaceId, build.build_id, tokens, CANDIDATE_LIMIT);
    const scored = candidates
      .filter((entry) => kinds === null || kinds.has(entry.kind))
      .map((entry) => ({ entry, score: matchScore(entry, tokens) }))
      .filter((item) => item.score >= 0)
      .sort((left, right) => right.score - left.score
        || KIND_RANK[left.entry.kind] - KIND_RANK[right.entry.kind]
        || (left.entry.entry_key < right.entry.entry_key ? -1 : left.entry.entry_key > right.entry.entry_key ? 1 : 0));
    const hits: LexicalHit[] = scored.slice(0, limit).map(({ entry }) => ({
      entry_key: entry.entry_key,
      kind: entry.kind,
      text: entry.text,
      source_operation: entry.source_operation,
      ref: { ...(entry.ref_run_id ? { run_id: entry.ref_run_id } : {}), ...(entry.ref_alpha_id ? { alpha_id: entry.ref_alpha_id } : {}) },
    }));
    const candidatesCapped = candidates.length >= CANDIDATE_LIMIT;
    const hitsCapped = scored.length > limit || candidatesCapped;
    const absence = stale
      ? { code: "LEXICAL_INDEX_STALE", detail: "the source changed after this build; the index rebuilds at most once a minute" }
      : !build.complete
        ? { code: "LEXICAL_INDEX_CAPPED", detail: `the build holds at most ${LEXICAL_MAXIMUM_ENTRIES} entries from at most ${LEXICAL_MAXIMUM_PAGES} run-library pages` }
        : hitsCapped
          ? { code: "LEXICAL_HITS_CAPPED", detail: `more entries matched than the ${limit} returned; narrow the query` }
          : null;
    return {
      receipt: makeReadReceipt({
        operation_id: this.source.operationId,
        group: "lexical_discovery",
        source_kind: build.source_kind,
        ref: { revision: build.source_revision, etag: `"${build.build_id}"` },
        read_at_utc_ms: input.nowUtcMs,
        complete: absence === null,
        row_count: hits.length,
        absence,
      }),
      data: {
        hits,
        matched: scored.length,
        build: {
          build_id: build.build_id,
          source_revision: build.source_revision,
          watermark_utc_ms: build.watermark_utc_ms,
          built_at_utc_ms: build.built_at_utc_ms,
          entry_count: build.entry_count,
          complete: build.complete,
        },
        stale,
      },
    };
  }
}
