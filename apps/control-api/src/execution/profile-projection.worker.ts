import { randomUUID } from "node:crypto";
import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from "@nestjs/common";
import { ControlApiConfig } from "../config";
import { ManagerPage, ManagerReadContext, managerPage } from "../paper-read/manager-records";
import { CONTROL_API_CONFIG } from "../tokens";
import { CurrentSourceProxyError, ExecutionCurrentSourceProxy } from "./current-source.proxy";
import { enforceProfileLineage } from "./profile-lineage";
import { profileProjectionCatalog, ProfileProjectionBinding, WARM_WINDOW_DAYS, WARM_WINDOW_MAX_ROWS, COMMAND_JOURNAL_MAX_ROWS, COMMAND_JOURNAL_RELATION_KEY } from "./profile-projection.catalog";
import { MAXIMUM_DATA_INTAKE_V1 } from "./maximum-data-intake";
import { acceptCatalogueDigest } from "./catalogue-digest-allowlist";
import {
  ExecutionProfileProjectionRepository,
  ProfileProjectionDocument,
  ProjectionCompleteness,
  ProjectionEnvironment,
  projectionDigest, ProjectionRow } from "./profile-projection.repository";
import { DurableMirrorConflictSummary, DurableMirrorRelationCursor, DurableMirrorRetainedRangeRows } from "./durable-mirror.contract";
import {
  managerRelationOperationByRelation,
  managerRelationOperationPolicy,
} from "./eds11r-manager-relation.registry";
import { legacyHistoryWriteEnabled } from "./durable-mirror-mode";
import { retainedReview } from "./retained-read-profile";
import { nativeResearchReview } from "./native-review-profile";

const SOURCE_CONTRACT_REVISION = MAXIMUM_DATA_INTAKE_V1.returnPack.managerContractRevision;
// The catalogue seal is NOT a Core constant: each cycle records the seal the Edge
// actually answered with for that profile (see admitCatalogueSeal). The legacy
// October digest is only ever stored when the Edge itself served it.
// Owner directive 2026-09-03 ("call hết dữ liệu có thể"): every relation
// drains to the snapshot document's own 2,000-row invariant — ten pages of
// two hundred — inside the unchanged paced source admission. Larger source
// populations stay declared PARTIAL hot windows, exactly as before.
const MAXIMUM_SOURCE_PAGES = 10;
// P4-D follow-on: time-series (ladder) relations resume from a persisted
// cursor and may take a deeper page budget per cycle — that is what lets a
// 600k-row append-only relation actually reach its recent rows. The page
// budget stays inside the shared 15 r/s source admission.
// 50 pages/cycle: a backfill over a ~600k-row scoped stream completes in
// under an hour instead of days, while every page still rides the shared
// paced source admission — the budget is spent, never widened.
const LADDER_MAXIMUM_SOURCE_PAGES = 50;
const SOURCE_PAGE_LIMIT = 200;
const ACCOUNT_EQUITY_INITIAL_PAGE_LIMIT = 200;

/**
 * Initial source page limit per relation. `account_equity_snapshots` is stepped up
 * from 10 -> 50 -> 200 following PAPER_OKX_SWAP TERMINAL_PASS on combined facade image
 * sha256:ea81e272b192249567514543a18f8abe9fa0f9cd04151862b223f9e32ec12405 (IDR-652
 * CPU-bounded pages, per EDGE_TS_TO_CORE_FINAL_HANDOFF_MANAGER_READ_SCOPE_20261207.md)
 * and stopping competing preview poller `portal-research-preview-control-api-ordinary-1`.
 * Adaptive halving down to 1 on 413 (`N17B_SOURCE_RESPONSE_TOO_LARGE`) and
 * non-ladder carry-forward remain active.
 */
export function initialSourcePageLimit(relation: string): number {
  return relation === "account_equity_snapshots" ? ACCOUNT_EQUITY_INITIAL_PAGE_LIMIT : SOURCE_PAGE_LIMIT;
}
// command_journal only. Edge's primary key is a random UUIDv4 (not time
// ordered: 2,762 of 5,497 adjacent pairs go backwards in accepted_at), the
// facade serves limit+cursor only, ascending PK, no sort/filter/reverse, and
// the table holds 5,497 rows today (+ a few hundred per day). A time-series
// ladder by PK cursor would therefore be wrong; the only complete read is a
// full walk, sorted newest-first by Core. 40 pages x 200 = 8,000 rows
// (COMMAND_JOURNAL_MAX_ROWS). If the source still has a next page after that,
// the relation stays PARTIAL with COMMAND_JOURNAL_PAGE_CAP_REASON, never a
// silent truncation. Every other relation keeps MAXIMUM_SOURCE_PAGES.
const COMMAND_JOURNAL_MAXIMUM_SOURCE_PAGES = COMMAND_JOURNAL_MAX_ROWS / SOURCE_PAGE_LIMIT;
export const COMMAND_JOURNAL_PAGE_CAP_REASON = "N31_COMMAND_JOURNAL_PAGE_CAP_REACHED";

@Injectable()
export class ExecutionProfileProjectionWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ExecutionProfileProjectionWorker.name);
  private readonly ownerId = `control-api-${randomUUID()}`;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private running: Promise<void> | null = null;

  constructor(
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
    @Inject(ExecutionCurrentSourceProxy) private readonly source: ExecutionCurrentSourceProxy,
    @Inject(ExecutionProfileProjectionRepository) private readonly repository: ExecutionProfileProjectionRepository,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.enabled()) return;
    this.running = this.runOnce().catch((error: unknown) => this.logCycleFailure(error)).finally(() => {
      this.running = null;
      this.schedule();
    });
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running?.catch(() => undefined);
  }

  async runOnce(): Promise<void> {
    if (!this.enabled()) return;
    const failures: string[] = [];
    for (const profile of enabledProfiles(this.config)) {
      try {
        await this.refreshProfile(profile.environment, profile.profileId);
      } catch (error) {
        if (isTransientSourceFailure(error)) {
          await this.deferProfile(profile.environment, profile.profileId, error).catch((deferError: unknown) => {
            const code = safeFailureCode(deferError);
            failures.push(`${profile.environment}:${code}`);
            this.logger.warn(JSON.stringify({
              event: "execution_profile_projection_degradation_record_failed",
              environment: profile.environment,
              profile_id: profile.profileId,
              error_code: code,
            }));
          });
          continue;
        }
        const code = safeFailureCode(error);
        failures.push(`${profile.environment}:${code}`);
        this.logger.warn(JSON.stringify({
          event: "execution_profile_projection_refresh_failed",
          environment: profile.environment,
          profile_id: profile.profileId,
          error_code: code,
          ...(safeDetail(error) ? { detail: safeDetail(error) } : {}),
        }));
      }
    }
    if (failures.length > 0) {
      throw new Error(`N31_PROFILE_PROJECTION_CYCLE_FAILED:${failures.join(",")}`);
    }
  }

  private async refreshProfile(environment: ProjectionEnvironment, profileId: string): Promise<void> {
    const workspaceId = this.config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID!;
    const recovery = await this.repository.refreshHealth(workspaceId, environment, profileId);
    if (recovery.state === "RECOVERING" && recovery.retryNotBefore !== null &&
        recovery.retryNotBefore.valueOf() > Date.now()) {
      // No lease and no source read while the durable circuit gate is open.
      // Other profiles continue normally in this cycle.
      return;
    }
    const acquired = await this.repository.tryAcquireLease(
      workspaceId, environment, profileId, this.ownerId,
      this.config.EXECUTION_LOCAL_PROJECTION_LEASE_TTL_MS,
    );
    if (!acquired) return;
    try {
      // P4-D window ladder: the previous committed snapshot seeds the merged
      // time-series windows, so history accumulates locally without a second
      // request-side read — the served snapshot stays one atomic row.
      const previous = await this.repository.snapshot(workspaceId, environment, profileId).catch(() => null);
      const context: ManagerReadContext = {
        profileId: profileId as ManagerReadContext["profileId"],
        mode: environment,
        errorPrefix: environment === "paper" ? "N22" : "N23",
      };
      const previousRelations = previous?.document.relations ?? {};
      const results: Array<Parameters<typeof enforceProfileLineage>[0][number] & {
        spec: { key: string; binding: ProfileProjectionBinding };
        carryForward?: ProfileProjectionDocument["relations"][string];
      }> = [];
      const relationCursors: DurableMirrorRelationCursor[] = [];
      // The one seal every relation of this cycle was answered under.
      let observedSeal: string | null = null;
      const previousRelationCursors = new Map<string, string | null>();
      for (const binding of profileProjectionCatalog(environment)) {
        let page: ManagerPage;
        let capped = false;
        let resumePoint: string | null = null;
        const resumeCursor = binding.ladder
          ? await this.repository.relationCursor(workspaceId, environment, profileId, `${binding.sourceId}:${binding.relation}`)
          : null;
        if (binding.ladder) previousRelationCursors.set(`${binding.sourceId}:${binding.relation}`, resumeCursor);
        try {
          const drained = await this.drain(workspaceId, environment, binding, context, resumeCursor);
          page = drained.page;
          capped = drained.capped;
          resumePoint = drained.resumePoint;
          const answered = drained.page.provenance?.catalogueSha256 ?? null;
          if (answered !== null && observedSeal !== null && answered !== observedSeal) {
            throw sealRejection("N31_SOURCE_CATALOGUE_SEAL_INCONSISTENT");
          }
          observedSeal = answered ?? observedSeal;
        } catch (error) {
          if (resumeCursor !== null) {
            // A persisted cursor can outlive its signature (catalogue digest
            // rotation, TTL). Clear it so the next cycle restarts a clean
            // pass instead of failing this relation forever.
            await this.repository.saveRelationCursor(
              workspaceId, environment, profileId,
              `${binding.sourceId}:${binding.relation}`, null,
            ).catch(() => undefined);
          }
          this.logger.warn(JSON.stringify({
            event: "execution_profile_projection_relation_failed",
            environment,
            profile_id: profileId,
            source_id: binding.sourceId,
            relation: binding.relation,
            error_code: safeFailureCode(error),
            source_reason_code: safeSourceReasonCode(error),
          }));
          // A transport/pacing incident is profile-coordinator truth, not an
          // honest per-relation absence.  Let the outer cycle persist its
          // retry-not-before gate so a 429/502/503 cannot be disguised as a
          // newly partial snapshot and immediately retried by the next loop.
          // Contract-declared absence remains below as the intentionally
          // relation-local, typed partial/unavailable case.
          if (isTransientSourceFailure(error)) throw error;
          // An accumulated time-series window is a local mirror of rows the
          // source already accepted — one failed refresh (cursor expiry,
          // transient rejection) must defer the refresh, never erase the
          // mirror. A relation that never delivered rows keeps its honest
          // UNAVAILABLE envelope.
          const carried = binding.ladder || shouldDeferNonLadderRefresh(error)
            ? previousRelations[`${binding.sourceId}:${binding.relation}`]
            : undefined;
          if (carried && carried.items.length > 0) {
            results.push({
              spec: { key: binding.key, binding }, page: null,
              state: "PARTIAL" as const,
              reasonCode: binding.ladder ? "N31_LADDER_REFRESH_DEFERRED" : "N31_RELATION_REFRESH_DEFERRED",
              carryForward: carried,
            });
            continue;
          }
          if (isSourceContractUnavailable(error)) {
            results.push({
              spec: { key: binding.key, binding }, page: null,
              state: "UNAVAILABLE" as const,
              reasonCode: safeSourceReasonCode(error) ?? safeFailureCode(error),
            });
            continue;
          }
          throw error;
        }
        if (binding.ladder) {
          // Drain observability: rows-per-pass is the one number that says
          // whether a backfill is actually moving or just walking cursors.
          this.logger.log(JSON.stringify({
            event: "execution_profile_projection_ladder_drained",
            environment,
            profile_id: profileId,
            relation: binding.relation,
            items: page.items.length,
            resumed: resumeCursor !== null,
            next_cursor_present: page.nextCursor !== null,
          }));
          // Mid-pass: the source cursor continues next cycle. Tail: keep the
          // last held cursor and follow the (ts, id)-ordered stream forward —
          // new rows land strictly after it, and the final page's overlap is
          // deduplicated by the ladder merge.
          relationCursors.push({
            relationKey: `${binding.sourceId}:${binding.relation}`,
            sourceCursor: page.nextCursor ?? resumePoint,
          });
        }
        results.push({
          spec: { key: binding.key, binding }, page,
          state: page.items.length === 0 ? "EMPTY" as const
            : page.completeness === "PARTIAL" ? "PARTIAL" as const : "AVAILABLE" as const,
          reasonCode: capped ? COMMAND_JOURNAL_PAGE_CAP_REASON
            : page.completeness === "PARTIAL" ? "SOURCE_PARTIAL" : null,
        });
      }
      // No relation produced a page, so nothing physical was proven for this
      // profile: never fall back to a constant, keep the last committed head.
      if (observedSeal === null) throw sealRejection("N31_SOURCE_CATALOGUE_SEAL_ABSENT");
      const catalogueSeal: string = observedSeal;
      // The lineage guard passes every entry through by spread, so the
      // carry-forward association survives it at runtime; its signature just
      // does not model extra fields.
      const isolated = enforceProfileLineage(results, "N30") as typeof results;
      const unaccountedRelations = new Set(isolated.flatMap((item) =>
        item.spec.binding.ladder && item.lineageRejects && Object.values(item.lineageRejects).some((count) => count > 0)
          ? [`${item.spec.binding.sourceId}:${item.spec.binding.relation}`] : []));
      // Rows rejected against an incomplete parent are not proven foreign.
      // Advancing their durable source position would skip them permanently
      // when that parent later becomes visible. Commit the prior position in
      // the same transaction as the partial snapshot/mirror; genuinely scoped
      // out rows (lineageScopedOut) do not hold progress.
      const safeRelationCursors = relationCursors.map((cursor) => unaccountedRelations.has(cursor.relationKey)
        ? { ...cursor, sourceCursor: previousRelationCursors.get(cursor.relationKey) ?? null } : cursor);
      const retainedRangeRows: DurableMirrorRetainedRangeRows = Object.fromEntries(isolated.flatMap((item) => {
        const binding = item.spec.binding;
        if (!binding.ladder || !item.page) return [];
        const relationKey = `${binding.sourceId}:${binding.relation}`;
        return [[relationKey, item.page.items.map((fields) => ({
          lineage: {
            workspace_id: workspaceId,
            profile_id: profileId,
            source_contract_revision: SOURCE_CONTRACT_REVISION,
            source_catalogue_sha256: catalogueSeal,
          },
          fields,
        }))]];
      }));
      // During the explicit writer-only warm-up both durable stores receive
      // the same accepted rows. Product reads remain on the compatible history
      // table until the independently qualified READS cutover, so a backfill
      // cannot silently make existing panels stale.
      if (legacyHistoryWriteEnabled(this.config)) {
        for (const item of isolated) {
          const binding = item.spec.binding;
          if (!binding.ladder || !item.page) continue;
          const rows = item.page.items.flatMap((fields) => {
            const rawId = fields[binding.ladder!.idField];
            const rowId = typeof rawId === "string" && rawId.length > 0 ? rawId
              : typeof rawId === "number" && Number.isSafeInteger(rawId) ? String(rawId) : null;
            const ts = fields[binding.ladder!.timestampField];
            return rowId !== null && typeof ts === "string" && !Number.isNaN(Date.parse(ts))
              ? [{ rowId, ts, fields }] : [];
          });
          await this.repository.appendTimeSeriesHistory(
            workspaceId, environment, profileId,
            `${binding.sourceId}:${binding.relation}`, rows,
          ).catch((error: unknown) => {
            this.logger.warn(JSON.stringify({
              event: "execution_profile_projection_history_append_failed",
              environment,
              profile_id: profileId,
              relation: binding.relation,
              error_code: safeFailureCode(error),
            }));
          });
        }
      }
      const relations = Object.fromEntries(isolated.map((item) => {
        const binding = item.spec.binding;
        const key = `${binding.sourceId}:${binding.relation}`;
        const carried = item.carryForward;
        if (carried) {
          // Keep the retained row provenance intact.  The enclosing
          // document gets the newly accepted catalogue and therefore a new
          // local epoch, but a failed refresh may not relabel older source
          // facts as though they arrived under that newer catalogue — rows
          // that cannot stand next to it are left out, and the relation
          // itself names the document's catalogue as every relation does.
          const kept = provenanceCompatibleRows(carried.items, catalogueSeal);
          return [key, {
            ...carried,
            source_catalogue_sha256: catalogueSeal,
            items: kept.rows,
            reason_code: item.reasonCode ?? (binding.ladder ? "N31_LADDER_REFRESH_DEFERRED" : "N31_RELATION_REFRESH_DEFERRED"),
            completeness: "PARTIAL" as const,
          }];
        }
        const fresh = (item.page?.items ?? []).map((fields) => ({
          lineage: {
            workspace_id: workspaceId,
            profile_id: profileId,
            source_contract_revision: SOURCE_CONTRACT_REVISION,
            source_catalogue_sha256: catalogueSeal,
          },
          fields,
        }));
        // Rows retained from the previous document are re-admitted only when
        // their provenance fits this document's catalogue; a row written before
        // the catalogue existed is dropped (the ladder re-reads it), never
        // relabelled. Dev 2026-09-07: without this the paper projection was
        // refused every cycle, and a refused document is never replaced.
        const retained = binding.ladder && item.page
          ? provenanceCompatibleRows(previous?.document.relations[key]?.items ?? [], catalogueSeal)
          : { rows: [], dropped: 0 };
        if (retained.dropped > 0) {
          this.logger.warn(JSON.stringify({
            event: "execution_profile_projection_window_rows_dropped",
            environment,
            profile_id: profileId,
            relation: binding.relation,
            dropped: retained.dropped,
            reason: "LINEAGE_CATALOGUE_DOES_NOT_FIT_DOCUMENT",
          }));
        }
        const merged = binding.ladder && item.page
          ? mergeTimeSeriesWindow(fresh, retained.rows, binding.ladder)
          : { items: fresh, truncated: false };
        return [key, {
          source_id: binding.sourceId,
          relation: binding.relation,
          availability: item.page ? "AVAILABLE" as const : "UNAVAILABLE" as const,
          reason_code: item.reasonCode,
          as_of: item.page?.asOf ?? null,
          freshness: item.page?.freshness ?? "UNKNOWN" as const,
          completeness: item.page?.completeness ?? "UNKNOWN" as const,
          source_catalogue_sha256: catalogueSeal,
          items: merged.items,
          ...(binding.ladder && item.page ? {
            window: {
              days: WARM_WINDOW_DAYS,
              max_rows: WARM_WINDOW_MAX_ROWS,
              basis: "MERGED_SNAPSHOT_LADDER" as const,
              truncated: merged.truncated,
            },
          } : {}),
          // P4-D lineage observability: exported on the snapshot envelope so a
          // lineage storm is a counted, visible fact for the operator view.
          ...(item.lineageRejects && Object.keys(item.lineageRejects).length > 0
            ? { lineage_rejects: item.lineageRejects } : {}),
          // Kept beside the rejects and never merged into them: one means we
          // could not account for a row, the other means it was never ours.
          ...(item.lineageScopedOut && Object.keys(item.lineageScopedOut).length > 0
            ? { lineage_scoped_out: item.lineageScopedOut } : {}),
        }];
      }));
      const document: ProfileProjectionDocument = {
        schema_version: "portal.execution.profile-projection.v1",
        workspace_id: workspaceId,
        environment,
        profile_id: profileId,
        source_contract_revision: SOURCE_CONTRACT_REVISION,
        source_catalogue_sha256: catalogueSeal,
        relations,
      };
      const sourceAsOf = oldestAsOf(isolated.flatMap((item) => item.page ? [item.page] : []));
      const completeness: ProjectionCompleteness = isolated.some((item) =>
        item.page?.completeness === "PARTIAL" || item.state === "PARTIAL" || item.state === "UNAVAILABLE")
        ? "PARTIAL"
        : isolated.some((item) => item.page?.completeness === "UNKNOWN") ? "UNKNOWN" : "COMPLETE";
      const sourceCursor = projectionDigest(relations);
      const receipt = await this.repository.commit(document, {
        sourceEpoch: `manager-v2:${profileId}:${SOURCE_CONTRACT_REVISION}:${catalogueSeal}`,
        sourceCursor,
        sourceAsOf,
        receivedAt: new Date(),
        completeness,
        retentionSeconds: this.config.EXECUTION_LOCAL_PROJECTION_JOURNAL_RETENTION_SECONDS,
        maximumJournalEntries: this.config.EXECUTION_LOCAL_PROJECTION_MAXIMUM_JOURNAL_ENTRIES,
        relationCursors: safeRelationCursors,
        retainedRangeRows,
      });
      if (receipt.outcome === "QUARANTINED") {
        // A retained current/range fact changed beneath the same source key.
        // The forensic batch is committed, but it must not refresh the
        // browser-visible projection or revision stream. Record a durable
        // recovery cooldown before throwing so the worker stops hammering Edge
        // every poll interval while still failing closed on runOnce().
        const detail = formatConflictSummary(receipt.conflictSummary);
        const quarantineError = Object.assign(
          new Error(receipt.reasonCode ?? "EDS09B_DURABLE_OBSERVATION_QUARANTINED"),
          detail ? { detail } : {},
        );
        await this.deferProfile(environment, profileId, quarantineError).catch(() => undefined);
        throw quarantineError;
      }
      // Clear a persisted recovery gate only after the snapshot/epoch/journal
      // transaction has committed.  A successful source read that cannot be
      // committed is not recovery and must not re-open browser pressure.
      await this.repository.confirmRefreshHealthy(workspaceId, environment, profileId);
    } finally {
      await this.repository.releaseLease(workspaceId, environment, profileId, this.ownerId)
        .catch(() => undefined);
    }
  }

  private async drain(
    workspaceId: string,
    environment: ProjectionEnvironment,
    binding: ReturnType<typeof profileProjectionCatalog>[number],
    context: ManagerReadContext,
    resumeCursor: string | null = null,
  ): Promise<{ page: ManagerPage; resumePoint: string | null; capped: boolean }> {
    // A projection binding is itself checked in, but older N13B source-screen
    // bindings predate the complete EDS-11R Manager registry.  Prefer the
    // generated named operation whenever it covers this relation; retain the
    // legacy projection-only route for the relations deliberately outside that
    // static browser-safe catalogue.
    const operation = managerRelationOperationByRelation(binding.relation);
    const operationPolicy = operation
      ? managerRelationOperationPolicy(operation, environment)
      : undefined;
    const items: ManagerPage["items"] = [];
    const cursors = new Set<string>();
    let cursor: string | undefined = resumeCursor ?? undefined;
    // Time-series relations page by (ts, id) ascending, so the last cursor we
    // ever held IS the tail position: keeping it lets the next cycle follow
    // new rows incrementally instead of re-walking the whole history.
    let lastHeldCursor: string | null = resumeCursor;
    let asOf: string | null = null;
    let freshness: ManagerPage["freshness"] = "FRESH";
    let completeness: ManagerPage["completeness"] = "COMPLETE";
    let sawUnknown = false;
    let catalogueSeal: string | null = null;
    const provenanceOf = (nextCursor: string | null): ManagerPage["provenance"] => ({
      contractVersion: null, catalogueSha256: catalogueSeal, relation: binding.relation, asOf,
      declaredCompleteness: completeness, hasMore: nextCursor !== null,
      partial: nextCursor !== null || completeness !== "COMPLETE",
    });
    const journal = `${binding.sourceId}:${binding.relation}` === COMMAND_JOURNAL_RELATION_KEY;
    const pageBudget = binding.ladder ? LADDER_MAXIMUM_SOURCE_PAGES
      : journal ? COMMAND_JOURNAL_MAXIMUM_SOURCE_PAGES : MAXIMUM_SOURCE_PAGES;
    // Journal rows arrive in random-UUID order: newest-first is Core's job.
    const finish = (rows: ManagerPage["items"]) => journal ? sortJournalNewestFirst(rows) : rows;
    // Journal-only walk facts. Dev 2026-11-25: a fully drained 28-page walk was
    // still SOURCE_PARTIAL because Edge DECLARES completeness per page; the
    // snapshot keeps only the merged value, so this names pages, rows, the
    // per-page declarations and the source's own total (counts only, no rows).
    const declaredCounts: Record<string, number> = {};
    let pagesRead = 0;
    let sourceTotal: number | null = null;
    const logWalk = (outcome: "DRAINED" | "PAGE_CAP") => {
      if (!journal) return;
      this.logger.log(JSON.stringify({
        event: "execution_profile_projection_journal_walk", environment: context.mode,
        profile_id: context.profileId, outcome, pages: pagesRead, rows: items.length,
        declared_completeness: declaredCounts, source_projected_total: sourceTotal,
      }));
    };
    const initialLimit = initialSourcePageLimit(binding.relation);
    for (let pageNumber = 0; pageNumber < pageBudget; pageNumber += 1) {
      const response = await this.source.relationForProjection(
        workspaceId, environment, binding.screenId, binding.sourceId, binding.relation,
        { limit: initialLimit, ...(cursor ? { cursor } : {}) },
        operationPolicy,
        context.profileId,
      );
      const page = managerPage(response, binding.relation, binding.fields, context);
      catalogueSeal = admitCatalogueSeal(context.profileId, page, catalogueSeal);
      items.push(...page.items);
      pagesRead += 1;
      declaredCounts[page.provenance?.declaredCompleteness ?? page.completeness] =
        (declaredCounts[page.provenance?.declaredCompleteness ?? page.completeness] ?? 0) + 1;
      sourceTotal = page.exactTotal ?? sourceTotal;
      // Paired with `worseFreshness` below: the oldest page, not the newest.
      asOf = [asOf, page.asOf].filter((value): value is string => value !== null).sort().at(0) ?? null;
      freshness = worseFreshness(freshness, page.freshness);
      completeness = worseCompleteness(completeness, page.completeness);
      if (page.completeness === "UNKNOWN") sawUnknown = true;
      if (!page.nextCursor) {
        // Edge declares completeness PER PAGE ("PARTIAL" while a next_cursor
        // exists, "COMPLETE" on the last page: manager_facade.py ~l.964), so
        // every earlier page of a multi-page walk is PARTIAL by construction.
        // A non-ladder walk that started at the head and ended on a cursor-less
        // page took the whole population: its completeness is the LAST page's
        // declaration (a last page that is itself PARTIAL stays PARTIAL; any
        // UNKNOWN page keeps it UNKNOWN). Ladder walks resume mid-stream and
        // keep the worst-of-pages merge exactly as before.
        if (!binding.ladder) completeness = sawUnknown && page.completeness === "COMPLETE" ? "UNKNOWN" : page.completeness;
        // Tail dwell: the source's cursors expire five minutes after issue,
        // and a tail page issues none — so a held position would age out and
        // force a full head re-walk. When the final page carries K > 1 rows,
        // re-reading the same position with limit K-1 forces has_more and a
        // freshly issued cursor, keeping the held position young forever at
        // the cost of one extra bounded request per cycle.
        let tailCursor = lastHeldCursor;
        if (binding.ladder && cursor && page.items.length > 1) {
          try {
            const refresh = await this.source.relationForProjection(
              workspaceId, environment, binding.screenId, binding.sourceId, binding.relation,
              { limit: page.items.length - 1, cursor },
              operationPolicy,
              context.profileId,
            );
            const refreshed = managerPage(refresh, binding.relation, binding.fields, context);
            if (refreshed.nextCursor) tailCursor = refreshed.nextCursor;
          } catch {
            // The dwell keeps the older cursor; recovery handles expiry.
          }
        }
        logWalk("DRAINED");
        return {
          page: { items: finish(items), asOf, freshness, completeness, nextCursor: null, provenance: provenanceOf(null) },
          resumePoint: tailCursor,
          capped: false,
        };
      }
      if (cursors.has(page.nextCursor)) throw new Error("N31_SOURCE_CURSOR_CYCLE");
      cursors.add(page.nextCursor);
      cursor = page.nextCursor;
      lastHeldCursor = page.nextCursor;
    }
    // A hot Portal projection is deliberately bounded. A larger source
    // population is not a failed cycle: retain the newest accepted window and
    // label it PARTIAL so product screens never confuse the window with an
    // exact historical population. The next reconciliation starts again from
    // the authoritative head; cold/full-history reads remain a later, explicit
    // query-plane concern.
    logWalk("PAGE_CAP");
    return {
      page: { items: finish(items), asOf, freshness, completeness: "PARTIAL", nextCursor: cursor ?? null, provenance: provenanceOf(cursor ?? null) },
      resumePoint: lastHeldCursor,
      capped: journal,
    };
  }

  private enabled(): boolean { return this.config.FEATURE_EXECUTION_LOCAL_PROJECTION === "true" &&
    !retainedReview(this.config) && !nativeResearchReview(this.config); }

  /**
   * A transient upstream rejection never restarts this profile's whole cycle.
   * The last committed snapshot remains the browser truth while the next
   * worker cycle observes a durable, bounded retry-not-before gate.  The gate
   * is keyed by profile and survives a Control API restart, so a restart does
   * not accidentally become a retry storm.
   */
  private async deferProfile(
    environment: ProjectionEnvironment,
    profileId: string,
    error: unknown,
  ): Promise<void> {
    const workspaceId = this.config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID!;
    const previous = await this.repository.refreshHealth(workspaceId, environment, profileId);
    const failedAt = new Date();
    const consecutiveFailures = Math.max(1, previous.consecutiveFailures + 1);
    const delayMs = projectionRecoveryDelayMs(
      this.config.EXECUTION_LOCAL_PROJECTION_POLL_INTERVAL_MS,
      this.config.EXECUTION_LOCAL_PROJECTION_STALE_CEILING_MS,
      consecutiveFailures,
      `${environment}\u0000${profileId}`,
    );
    const retryNotBefore = new Date(failedAt.valueOf() + delayMs);
    const reasonCode = safeFailureCode(error);
    await this.repository.deferRefresh(workspaceId, environment, profileId, {
      reasonCode,
      failedAt,
      retryNotBefore,
    });
    this.logger.warn(JSON.stringify({
      event: "execution_profile_projection_refresh_deferred",
      environment,
      profile_id: profileId,
      error_code: reasonCode,
      consecutive_failures: consecutiveFailures,
      retry_not_before: retryNotBefore.toISOString(),
      retry_delay_ms: delayMs,
    }));
  }

  private schedule(): void {
    if (this.stopped || !this.enabled()) return;
    this.timer = setTimeout(() => {
      this.running = this.runOnce().catch((error: unknown) => this.logCycleFailure(error)).finally(() => {
        this.running = null;
        this.schedule();
      });
    }, this.config.EXECUTION_LOCAL_PROJECTION_POLL_INTERVAL_MS);
    this.timer.unref();
  }

  private logCycleFailure(error: unknown): void {
    this.logger.warn(JSON.stringify({
      event: "execution_profile_projection_cycle_failed",
      error_code: safeFailureCode(error),
    }));
  }
}

/**
 * P4-D: merge the fresh time-series page with the previously committed
 * window — dedup by the relation's id field (timestamp+entity as fallback),
 * drop points older than the declared window, keep the newest rows when the
 * cap bites, ascending by timestamp. The window declares its own truncation.
 */
export function mergeTimeSeriesWindow(
  fresh: ProjectionRow[],
  previous: readonly ProjectionRow[],
  ladder: NonNullable<ProfileProjectionBinding["ladder"]>,
): { items: ProjectionRow[]; truncated: boolean } {
  const horizon = Date.now() - WARM_WINDOW_DAYS * 86_400_000;
  const keyOf = (row: { fields: Record<string, unknown> }) => {
    const id = row.fields[ladder.idField];
    if (typeof id === "string" && id.length > 0) return `id:${id}`;
    if (typeof id === "number" && Number.isSafeInteger(id)) return `id:${id}`;
    return `ts:${String(row.fields[ladder.timestampField] ?? "")}:${String(row.fields.account_id ?? row.fields.portfolio_id ?? row.fields.deployment_id ?? "")}`;
  };
  const stampOf = (row: { fields: Record<string, unknown> }) => {
    const value = row.fields[ladder.timestampField];
    const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
    return Number.isNaN(parsed) ? null : parsed;
  };
  const byKey = new Map<string, { row: typeof fresh[number]; at: number }>();
  for (const row of [...previous, ...fresh]) {
    const at = stampOf(row);
    if (at === null || at < horizon) continue;
    byKey.set(keyOf(row), { row, at });
  }
  const ordered = [...byKey.values()].sort((left, right) => left.at - right.at);
  const truncated = ordered.length > WARM_WINDOW_MAX_ROWS;
  return { items: ordered.slice(-WARM_WINDOW_MAX_ROWS).map((entry) => entry.row), truncated };
}

/** accepted_at descending (unparseable last), command_id ascending as the tie-break; stable and total. */
export function sortJournalNewestFirst(rows: ManagerPage["items"]): ManagerPage["items"] {
  const keyed = rows.map((row) => {
    const parsed = typeof row.accepted_at === "string" ? Date.parse(row.accepted_at) : Number.NaN;
    return { row, at: Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed, id: String(row.command_id ?? "") };
  });
  keyed.sort((left, right) => (right.at === left.at ? 0 : right.at > left.at ? 1 : -1) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return keyed.map((entry) => entry.row);
}

export function enabledProfiles(config: ControlApiConfig): Array<{ environment: ProjectionEnvironment; profileId: string }> {
  return [
    { environment: "paper" as const, enabled: config.FEATURE_EXECUTION_CURRENT_SOURCE_PAPER, profileId: config.EXECUTION_EDGE_PAPER_PROFILE_ID },
    // P4-D taxonomy: the DNSE/VN paper family projects under its own profile.
    // Inert until the Edge publishes the origin and the flag turns on; its
    // transport activation is the named follow-on slice.
    { environment: "paper" as const, enabled: config.FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_DNSE, profileId: config.EXECUTION_EDGE_PAPER_DNSE_PROFILE_ID },
    // OKX Paper family (owner decision 2026-11-18, staged): projects under its
    // own profile through its own Edge transport. Inert while the flag is off.
    { environment: "paper" as const, enabled: config.FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX, profileId: config.EXECUTION_EDGE_PAPER_OKX_PROFILE_ID },
    { environment: "sandbox" as const, enabled: config.FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX, profileId: config.EXECUTION_EDGE_SANDBOX_PROFILE_ID },
    { environment: "sandbox" as const, enabled: config.FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX_OKX, profileId: config.EXECUTION_EDGE_SANDBOX_OKX_PROFILE_ID },
    { environment: "live" as const, enabled: config.FEATURE_EXECUTION_CURRENT_SOURCE_LIVE, profileId: config.EXECUTION_EDGE_LIVE_PROFILE_ID },
    { environment: "live" as const, enabled: config.FEATURE_EXECUTION_CURRENT_SOURCE_LIVE_OKX, profileId: config.EXECUTION_EDGE_LIVE_OKX_PROFILE_ID },
  ].filter((item) => item.enabled === "true").map((item) => ({
    environment: item.environment, profileId: item.profileId!,
  }));
}

/**
 * PHASE 3 (round 2) · the aggregate age must belong to the tier beside it.
 *
 * `freshness` here is the WORST of the parts; publishing the NEWEST instant
 * next to it described a different part than the tier did — a reader saw
 * "STALE" with an age of seconds and could not reconcile the two. An
 * aggregate never borrows a newer timestamp from a fresher contributor.
 */
function oldestAsOf(pages: readonly ManagerPage[]): Date | null {
  const value = pages.map((page) => page.asOf).filter((item): item is string => item !== null).sort().at(0);
  return value ? new Date(value) : null;
}

function worseFreshness(left: ManagerPage["freshness"], right: ManagerPage["freshness"]): ManagerPage["freshness"] {
  const rank = { FRESH: 0, AGING: 1, STALE: 2, UNKNOWN: 3 };
  return rank[right] > rank[left] ? right : left;
}

function worseCompleteness(left: ManagerPage["completeness"], right: ManagerPage["completeness"]): ManagerPage["completeness"] {
  const rank = { COMPLETE: 0, PARTIAL: 1, UNKNOWN: 2 };
  return rank[right] > rank[left] ? right : left;
}

/** A validator's named reason, kept to a plain character set and 200 characters — never a row, a value or a secret. */
function safeDetail(error: unknown): string | undefined {
  const detail = typeof error === "object" && error !== null && "detail" in error ? (error as { detail?: unknown }).detail : undefined;
  return typeof detail === "string" && detail.length > 0 ? detail.replace(/[^A-Za-z0-9 _:.,()=-]/g, "").slice(0, 200) : undefined;
}

function formatConflictSummary(summary: DurableMirrorConflictSummary | undefined): string | undefined {
  if (!summary || summary.total <= 0) return undefined;
  const parts = Object.entries(summary.relations)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([relationKey, count]) => `${relationKey.split(":").pop() ?? relationKey}=${count}`);
  return `conflicts=${summary.total}${parts.length > 0 ? ` ${parts.join(" ")}` : ""}`;
}

/**
 * Rows retained from an earlier document may enter a new one only when their
 * provenance fits it: under an accepted catalogue every row must name a
 * catalogue (any accepted one — rotation keeps older rows), and without one no
 * row may claim one. Rows that do not fit are dropped, not relabelled; the
 * ladder reads them again from the source.
 */
export function provenanceCompatibleRows<T extends { lineage: { source_catalogue_sha256?: string } }>(rows: readonly T[], catalogue: string | undefined): { rows: T[]; dropped: number } {
  const kept = rows.filter((row) => catalogue === undefined
    ? row.lineage.source_catalogue_sha256 === undefined
    : typeof row.lineage.source_catalogue_sha256 === "string" && /^sha256:[0-9a-f]{64}$/.test(row.lineage.source_catalogue_sha256));
  return { rows: kept, dropped: rows.length - kept.length };
}

/**
 * Checks the seal one Edge page answered with. Absent, outside the profile's
 * exact allow-list, or different from an earlier page of the same relation are
 * all typed 502 rejections: the profile is deferred and the last committed
 * snapshot stays the truth. The legacy constant is accepted by the allow-list
 * but is recorded only because the Edge served it.
 */
export function admitCatalogueSeal(profileId: string, page: ManagerPage, current: string | null): string {
  const answered = page.provenance?.catalogueSha256 ?? null;
  if (answered === null) throw sealRejection("N31_SOURCE_CATALOGUE_SEAL_ABSENT");
  if (acceptCatalogueDigest(profileId, "relations", answered) === undefined) {
    throw sealRejection("N31_SOURCE_CATALOGUE_SEAL_MISMATCH");
  }
  if (current !== null && current !== answered) throw sealRejection("N31_SOURCE_CATALOGUE_SEAL_INCONSISTENT");
  return answered;
}

function sealRejection(code: string): CurrentSourceProxyError {
  return new CurrentSourceProxyError(code, 502, {
    availability: "UNAVAILABLE", reason_code: "SOURCE_CONTRACT_REJECTED", retryable: false,
  });
}

function safeFailureCode(error: unknown): string {
  const candidate = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code ?? "")
    : error instanceof Error ? error.message.split(":", 1)[0] : "";
  return /^[0-9A-Z]{5}$/.test(candidate)
    ? `POSTGRES_${candidate}`
    : /^[A-Z][A-Z0-9_]{1,95}$/.test(candidate) ? candidate : "N31_SOURCE_REFRESH_FAILED";
}

function safeSourceReasonCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("details" in error)) return null;
  const details = (error as { details?: unknown }).details;
  if (typeof details !== "object" || details === null || !("reason_code" in details)) return null;
  const reason = String((details as { reason_code?: unknown }).reason_code ?? "");
  return /^[A-Z][A-Z0-9_]{1,95}$/.test(reason) ? reason : null;
}

/**
 * Deterministic capped exponential backoff for a single local profile
 * coordinator.  A small stable jitter de-phases Paper/Sandbox/Live after a
 * shared transient incident without allowing a retry sooner than one second
 * or later than the stale ceiling.  It is intentionally not a browser
 * backoff: browsers never call the source in this design.
 */
export function projectionRecoveryDelayMs(
  pollIntervalMs: number,
  staleCeilingMs: number,
  consecutiveFailures: number,
  seed: string,
): number {
  const base = Math.max(1_000, Math.min(pollIntervalMs, staleCeilingMs));
  const ceiling = Math.max(base, Math.min(staleCeilingMs, 300_000));
  const exponent = Math.min(8, Math.max(0, consecutiveFailures - 1));
  const unjittered = Math.min(ceiling, base * (2 ** exponent));
  const spread = Math.max(1, Math.floor(unjittered * 0.1));
  const hash = stableHash(`${seed}:${consecutiveFailures}`);
  const signedJitter = (hash % (spread * 2 + 1)) - spread;
  return Math.max(1_000, Math.min(ceiling, unjittered + signedJitter));
}

function stableHash(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

function isTransientSourceFailure(error: unknown): boolean {
  // A relation that the checked-in source contract explicitly says is absent
  // is a stable product truth, even when the gateway represents it with a
  // 502-sized response.  It must remain a typed per-relation state rather
  // than opening a profile-wide recovery circuit.
  if (isSourceContractUnavailable(error)) return false;
  if (error instanceof CurrentSourceProxyError) {
    return [429, 502, 503, 504].includes(error.status);
  }
  return new Set([
    "N17B_SOURCE_RATE_LIMITED",
    "N13B_UPSTREAM_UNAVAILABLE",
    "N13B_UPSTREAM_REJECTED",
    "N13B_UPSTREAM_TIMEOUT",
    "N13B_CONNECT_FAILED",
    "N13B_CONNECT_TIMEOUT",
    "N17B_RATE_LIMIT_QUEUE_TIMEOUT",
  ]).has(safeFailureCode(error));
}

function shouldDeferNonLadderRefresh(error: unknown): boolean {
  const code = safeFailureCode(error);
  const reason = safeSourceReasonCode(error);
  // Explicit source/relation absence (N17B_SOURCE_RELATION_UNAVAILABLE, N22/N23
  // profile-read not accepted, or MANAGER_V2_SOURCE_UNAVAILABLE) must stay
  // honestly UNAVAILABLE on non-ladder current relations. Only carry forward
  // prior non-ladder rows on transient contract/cursor/page-size rejections.
  return (code === "N17B_SOURCE_REJECTED" && (
    reason === "MANAGER_V2_SOURCE_CONTRACT_REJECTED" ||
    reason === "CURSOR_REJECTED"
  )) || (
    code === "N17B_SOURCE_RESPONSE_TOO_LARGE" &&
    reason === "MANAGER_V2_SOURCE_RESPONSE_TOO_LARGE"
  );
}

function isSourceContractUnavailable(error: unknown): boolean {
  const code = safeFailureCode(error);
  const reason = safeSourceReasonCode(error);
  // DR-16: a relation the proxy/edge does not accept for this screen yet is a
  // per-relation typed gap, never a whole-profile failure — a newly added
  // catalog binding must not stale-out every other relation of the profile.
  return code === "N17B_SOURCE_RELATION_UNAVAILABLE" ||
    code === "N22_PROFILE_READ_NOT_ACCEPTED" ||
    code === "N23_PROFILE_READ_NOT_ACCEPTED" ||
    (code === "N17B_SOURCE_REJECTED" && (
      reason === "MANAGER_V2_SOURCE_CONTRACT_REJECTED" ||
      // A source can be healthy while a particular optional relation is not
      // published for the selected profile.  Keep that truth relation-local;
      // it must not abort the whole projection cycle.
      reason === "MANAGER_V2_SOURCE_UNAVAILABLE" ||
      // Persisted Manager cursors are intentionally disposable.  Once the
      // source rejects an expired cursor, the worker has already cleared it
      // and the next cycle can seek from the authoritative head.
      reason === "CURSOR_REJECTED"
    )) ||
    // A source-owned row can remain larger than the immutable 1 MiB page
    // budget even after the bounded 200→1 reduction.  Keep that relation's
    // truth typed and isolated; one oversized relation must not discard the
    // other accepted relations in the same profile projection cycle.
    (code === "N17B_SOURCE_RESPONSE_TOO_LARGE" &&
      reason === "MANAGER_V2_SOURCE_RESPONSE_TOO_LARGE");
}
