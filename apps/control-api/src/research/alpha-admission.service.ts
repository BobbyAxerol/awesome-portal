import { Inject, Injectable } from "@nestjs/common";
import type { Pool, PoolClient } from "pg";

import type { ControlApiConfig } from "../config";
import type { PortalUser } from "../domain";
import { newUlid } from "../id";
import { CONTROL_API_CONFIG, CONTROL_API_POOL } from "../tokens";
import { WorkspacesRepository } from "../repos/workspaces";
import type { ResearchScope } from "./contracts";
import {
  IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
  IMPORTED_ALPHA_ADAPTER_ID,
} from "./imported-alpha.profile";
import {
  type AlphaAdmissionLetterDto,
  type AlphaAdmissionLetterStatus,
  type AlphaAdmissionTechnicalChecklist,
  type AlphaLifecycleAuditAction,
  type AlphaLifecycleAuditEventDto,
  type ResearchAlphaAdmissionDecisionResponse,
  type ResearchAlphaAdmissionInboxResponse,
  type ResearchAlphaLifecycleTransitionResponse,
} from "./alpha-admission.contract";
import { isAlphaGovernanceReviewer } from "./alpha-governance-authority";
import { ResearchAlphaImportError } from "./alpha-import.error";

interface LetterJoinRow {
  letter_id: string;
  workspace_id: string;
  workspace_name: string | null;
  alpha_id: string;
  alpha_name: string;
  version_id: string;
  version_label: string;
  version_lifecycle_state: "DRAFT" | "ACTIVE" | "SUPERSEDED" | "ABANDONED" | "ARCHIVED" | "RETIRED";
  status: AlphaAdmissionLetterStatus;
  requested_by_user_id: string;
  requested_by_username: string;
  request_summary: string;
  technical_checklist_json: Record<string, unknown> | string;
  declared_contract?: Record<string, unknown> | string | null;
  decided_by_user_id: string | null;
  decided_by_username: string | null;
  decision_note: string | null;
  created_at: Date;
  decided_at: Date | null;
  updated_at: Date;
}

interface AuditEventRow {
  event_id: string;
  workspace_id: string;
  alpha_id: string;
  version_id: string;
  action: AlphaLifecycleAuditAction;
  actor_user_id: string;
  actor_username: string;
  note: string | null;
  letter_id: string | null;
  created_at: Date;
}

function extractAstClasses(rawContract: Record<string, unknown> | string | null | undefined): string[] {
  const c = typeof rawContract === "string"
    ? (JSON.parse(rawContract) as Record<string, unknown>)
    : (rawContract ?? {});
  const prov = c.provenance && typeof c.provenance === "object" && !Array.isArray(c.provenance)
    ? (c.provenance as Record<string, unknown>)
    : {};
  const structural = c.structural_contract && typeof c.structural_contract === "object" && !Array.isArray(c.structural_contract)
    ? (c.structural_contract as Record<string, unknown>)
    : {};
  const candidate = prov.ast_classes ?? structural.ast_classes ?? structural.classes ?? c.ast_classes;
  return Array.isArray(candidate) ? candidate.filter((x): x is string => typeof x === "string") : [];
}

function asChecklist(raw: Record<string, unknown> | string | null | undefined, fallback: {
  alphaId: string;
  alphaName: string;
  versionLabel: string;
  entrypoint: string;
  sourceDigest: string;
  declaredContract?: Record<string, unknown> | string | null;
}): AlphaAdmissionTechnicalChecklist {
  const obj = typeof raw === "string" ? (JSON.parse(raw) as Record<string, unknown>) : (raw ?? {});
  const strArr = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  const storedClasses = strArr(obj.ast_classes);
  return {
    alpha_id: typeof obj.alpha_id === "string" ? obj.alpha_id : fallback.alphaId,
    alpha_name: typeof obj.alpha_name === "string" ? obj.alpha_name : fallback.alphaName,
    version_label: typeof obj.version_label === "string" ? obj.version_label : fallback.versionLabel,
    source_digest_prefix: typeof obj.source_digest_prefix === "string"
      ? obj.source_digest_prefix
      : fallback.sourceDigest.slice(0, 12),
    entrypoint: typeof obj.entrypoint === "string" ? obj.entrypoint : fallback.entrypoint,
    schema_version: typeof obj.schema_version === "string" ? obj.schema_version : "research.alpha-source.v1",
    declared_timeframes: strArr(obj.declared_timeframes),
    required_columns: strArr(obj.required_columns),
    warmup_bars: typeof obj.warmup_bars === "number" ? obj.warmup_bars : null,
    parameter_count: typeof obj.parameter_count === "number" ? obj.parameter_count : 0,
    ast_classes: storedClasses.length > 0 ? storedClasses : extractAstClasses(fallback.declaredContract),
  };
}

function buildChecklistFromContract(row: {
  alpha_id: string;
  alpha_name: string;
  version_label: string;
  entrypoint: string;
  code_digest: string;
  declared_contract: Record<string, unknown> | string;
}): AlphaAdmissionTechnicalChecklist {
  const c = typeof row.declared_contract === "string"
    ? (JSON.parse(row.declared_contract) as Record<string, unknown>)
    : (row.declared_contract ?? {});
  const params = c.parameter_space && typeof c.parameter_space === "object" && !Array.isArray(c.parameter_space)
    ? Object.keys(c.parameter_space as Record<string, unknown>).length
    : 0;
  const strArr = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  return {
    alpha_id: row.alpha_id,
    alpha_name: row.alpha_name,
    version_label: row.version_label,
    source_digest_prefix: row.code_digest.slice(0, 12),
    entrypoint: row.entrypoint,
    schema_version: typeof c.schema_version === "string" ? c.schema_version : "research.alpha-source.v1",
    declared_timeframes: strArr(c.timeframes),
    required_columns: strArr(c.required_columns),
    warmup_bars: typeof c.warmup_bars === "number" ? c.warmup_bars : null,
    parameter_count: params,
    ast_classes: extractAstClasses(c),
  };
}

function mapLetterRow(row: LetterJoinRow): AlphaAdmissionLetterDto {
  return {
    letter_id: row.letter_id,
    workspace_id: row.workspace_id,
    workspace_name: row.workspace_name,
    alpha_id: row.alpha_id,
    alpha_name: row.alpha_name,
    version_id: row.version_id,
    version_label: row.version_label,
    version_lifecycle_state: row.version_lifecycle_state,
    status: row.status,
    requested_by_user_id: row.requested_by_user_id,
    requested_by_username: row.requested_by_username,
    request_summary: row.request_summary,
    technical_checklist: asChecklist(row.technical_checklist_json, {
      alphaId: row.alpha_id,
      alphaName: row.alpha_name,
      versionLabel: row.version_label,
      entrypoint: "",
      sourceDigest: "",
      declaredContract: row.declared_contract,
    }),
    decided_by_user_id: row.decided_by_user_id,
    decided_by_username: row.decided_by_username,
    decision_note: row.decision_note,
    created_at_utc_ms: row.created_at.getTime(),
    decided_at_utc_ms: row.decided_at ? row.decided_at.getTime() : null,
    updated_at_utc_ms: row.updated_at.getTime(),
  };
}

function mapAuditRow(row: AuditEventRow): AlphaLifecycleAuditEventDto {
  return {
    event_id: row.event_id,
    workspace_id: row.workspace_id,
    alpha_id: row.alpha_id,
    version_id: row.version_id,
    action: row.action,
    actor_user_id: row.actor_user_id,
    actor_username: row.actor_username,
    note: row.note,
    letter_id: row.letter_id,
    created_at_utc_ms: row.created_at.getTime(),
  };
}

@Injectable()
export class ResearchAlphaAdmissionService {
  constructor(
    @Inject(CONTROL_API_POOL) private readonly pool: Pool,
    private readonly workspaces: WorkspacesRepository,
    @Inject(CONTROL_API_CONFIG) private readonly config: ControlApiConfig,
  ) {}

  async listLetters(
    user: PortalUser,
    scope: ResearchScope,
    opts?: { status?: AlphaAdmissionLetterStatus; alphaId?: string; limit?: number },
  ): Promise<ResearchAlphaAdmissionInboxResponse> {
    const reviewer = await isAlphaGovernanceReviewer(this.pool, user);
    const limit = Math.min(200, Math.max(1, opts?.limit ?? 100));
    let workspaceFilterSql = "";
    const params: unknown[] = [opts?.status ?? null, opts?.alphaId ?? null, limit];

    if (!reviewer) {
      const accessible = typeof this.workspaces.listAccessibleResearchWorkspaces === "function"
        ? await this.workspaces.listAccessibleResearchWorkspaces(user.userId)
        : [];
      const wsIds = accessible.length > 0
        ? Array.from(new Set(accessible.map((w) => w.workspaceId)))
        : [scope.workspaceId];
      params.push(wsIds);
      workspaceFilterSql = `AND l.workspace_id = ANY($4::text[])`;
    }

    const lettersRes = await this.pool.query<LetterJoinRow>(
      `SELECT l.letter_id, l.workspace_id, ws.name AS workspace_name,
              l.alpha_id, a.name AS alpha_name, l.version_id,
              COALESCE('av_' || replace(v.declared_contract->>'version', '.', '_'), v.alpha_version_id) AS version_label,
              v.lifecycle_state AS version_lifecycle_state,
              l.status, l.requested_by_user_id, l.requested_by_username,
              l.request_summary, l.technical_checklist_json, v.declared_contract,
              l.decided_by_user_id, l.decided_by_username, l.decision_note,
              l.created_at, l.decided_at, l.updated_at
         FROM research.alpha_admission_letters l
         JOIN research.alpha_versions v
           ON v.workspace_id = l.workspace_id AND v.alpha_id = l.alpha_id AND v.alpha_version_id = l.version_id
         JOIN research.alphas a
           ON a.workspace_id = l.workspace_id AND a.alpha_id = l.alpha_id
         LEFT JOIN public.workspaces ws
           ON ws.workspace_id = l.workspace_id
        WHERE ($1::text IS NULL OR l.status = $1)
          AND ($2::text IS NULL OR l.alpha_id = $2)
          ${workspaceFilterSql}
        ORDER BY CASE WHEN l.status = 'PENDING' THEN 0 ELSE 1 END, l.created_at DESC
        LIMIT $3`,
      params,
    );

    const auditParams: unknown[] = [opts?.alphaId ?? null, limit];
    const auditWsSql = !reviewer
      ? (() => {
          auditParams.push(params[3]);
          return `AND e.workspace_id = ANY($3::text[])`;
        })()
      : "";
    const eventsRes = await this.pool.query<AuditEventRow>(
      `SELECT e.event_id, e.workspace_id, e.alpha_id, e.version_id, e.action,
              e.actor_user_id, e.actor_username, e.note, e.letter_id, e.created_at
         FROM research.alpha_lifecycle_audit_events e
        WHERE ($1::text IS NULL OR e.alpha_id = $1)
          ${auditWsSql}
        ORDER BY e.created_at DESC
        LIMIT $2`,
      auditParams,
    );

    return {
      schema_version: "research.alpha-admission-inbox.v1",
      reviewer_authority: reviewer,
      approval_gate_enabled: this.config.FEATURE_RESEARCH_ALPHA_ADMISSION_APPROVAL === "true",
      letters: lettersRes.rows.map(mapLetterRow),
      audit_events: eventsRes.rows.map(mapAuditRow),
    };
  }

  async requestLetter(
    user: PortalUser,
    scope: ResearchScope,
    input: { alphaVersionId: string; requestSummary: string },
  ): Promise<ResearchAlphaAdmissionDecisionResponse> {
    if (user.role !== "ADMIN" || user.status !== "ACTIVE") {
      throw new ResearchAlphaImportError(
        "RESEARCH_ALPHA_ADMISSION_FORBIDDEN",
        "Only an ACTIVE workspace admin may submit an Alpha Admission Letter.",
        403,
      );
    }

    return this.withRuntimeTxn(scope.workspaceId, user.userId, async (client) => {
      const versionRes = await client.query<{
        alpha_id: string;
        alpha_name: string;
        alpha_version_id: string;
        version_label: string;
        code_digest: string;
        entrypoint: string;
        declared_contract: Record<string, unknown> | string;
        lifecycle_state: string;
        source_file_ref: string | null;
      }>(
        `SELECT v.alpha_id, a.name AS alpha_name, v.alpha_version_id,
                COALESCE('av_' || replace(v.declared_contract->>'version', '.', '_'), v.alpha_version_id) AS version_label,
                v.code_digest, v.entrypoint, v.declared_contract, v.lifecycle_state, v.source_file_ref
           FROM research.alpha_versions v
           JOIN research.alphas a
             ON a.workspace_id = v.workspace_id AND a.alpha_id = v.alpha_id
          WHERE v.workspace_id = $1 AND v.alpha_version_id = $2
          FOR UPDATE OF v`,
        [scope.workspaceId, input.alphaVersionId],
      );
      const version = versionRes.rows[0];
      if (!version || version.source_file_ref === null) {
        throw new ResearchAlphaImportError(
          "RESEARCH_ALPHA_ADMISSION_NOT_FOUND",
          "Imported Alpha version was not found in this workspace.",
          404,
        );
      }
      if (version.lifecycle_state !== "DRAFT") {
        throw new ResearchAlphaImportError(
          "RESEARCH_ALPHA_ADMISSION_CONFLICT",
          `Alpha Admission Letters may only be submitted for DRAFT versions (current state: ${version.lifecycle_state}).`,
          409,
        );
      }

      const existingPending = await client.query<{ letter_id: string }>(
        `SELECT letter_id FROM research.alpha_admission_letters
          WHERE workspace_id = $1 AND version_id = $2 AND status = 'PENDING'`,
        [scope.workspaceId, input.alphaVersionId],
      );
      if ((existingPending.rowCount ?? 0) > 0) {
        throw new ResearchAlphaImportError(
          "RESEARCH_ALPHA_ADMISSION_CONFLICT",
          "A pending Alpha Admission Letter already exists for this version.",
          409,
        );
      }

      const letterId = newUlid("aal");
      const checklist = buildChecklistFromContract(version);
      await client.query(
        `INSERT INTO research.alpha_admission_letters (
           letter_id, workspace_id, alpha_id, version_id, status,
           requested_by_user_id, requested_by_username, request_summary,
           technical_checklist_json
         ) VALUES ($1, $2, $3, $4, 'PENDING', $5, $6, $7, $8::jsonb)`,
        [
          letterId,
          scope.workspaceId,
          version.alpha_id,
          version.alpha_version_id,
          user.userId,
          user.username,
          input.requestSummary.trim(),
          JSON.stringify(checklist),
        ],
      );

      await client.query(
        `INSERT INTO research.alpha_lifecycle_audit_events (
           event_id, workspace_id, alpha_id, version_id, action,
           actor_user_id, actor_username, note, letter_id
         ) VALUES ($1, $2, $3, $4, 'REQUEST_ADMISSION', $5, $6, $7, $8)`,
        [
          newUlid("ale"),
          scope.workspaceId,
          version.alpha_id,
          version.alpha_version_id,
          user.userId,
          user.username,
          input.requestSummary.trim(),
          letterId,
        ],
      );

      const loaded = await this.loadLetterById(client, letterId);
      return { schema_version: "research.alpha-admission-decision.v1", letter: loaded };
    });
  }

  async acceptLetter(
    user: PortalUser,
    letterId: string,
    input: { note?: string },
  ): Promise<ResearchAlphaAdmissionDecisionResponse> {
    await this.assertReviewer(user);
    const meta = await this.lookupLetterWorkspace(letterId);
    const note = input.note?.trim() || "Approved by Portal Governance reviewer.";

    return this.withRuntimeTxn(meta.workspaceId, user.userId, async (client) => {
      const lockedRes = await client.query<{
        letter_id: string;
        workspace_id: string;
        alpha_id: string;
        version_id: string;
        status: AlphaAdmissionLetterStatus;
      }>(
        `SELECT letter_id, workspace_id, alpha_id, version_id, status
           FROM research.alpha_admission_letters
          WHERE workspace_id = $1 AND letter_id = $2
          FOR UPDATE`,
        [meta.workspaceId, letterId],
      );
      const letter = lockedRes.rows[0];
      if (!letter) {
        throw new ResearchAlphaImportError("RESEARCH_ALPHA_ADMISSION_NOT_FOUND", "Admission letter was not found.", 404);
      }
      if (letter.status !== "PENDING") {
        throw new ResearchAlphaImportError(
          "RESEARCH_ALPHA_ADMISSION_CONFLICT",
          `Admission letter is already ${letter.status}.`,
          409,
        );
      }

      const alphaRes = await client.query<{ active_version_id: string | null }>(
        `SELECT active_version_id FROM research.alphas
          WHERE workspace_id = $1 AND alpha_id = $2
          FOR UPDATE`,
        [letter.workspace_id, letter.alpha_id],
      );
      const alphaRow = alphaRes.rows[0];
      if (!alphaRow) {
        throw new ResearchAlphaImportError("RESEARCH_ALPHA_ADMISSION_NOT_FOUND", "Alpha was not found.", 404);
      }

      const verRes = await client.query<{ lifecycle_state: string }>(
        `SELECT lifecycle_state FROM research.alpha_versions
          WHERE workspace_id = $1 AND alpha_version_id = $2
          FOR UPDATE`,
        [letter.workspace_id, letter.version_id],
      );
      const verRow = verRes.rows[0];
      if (!verRow || verRow.lifecycle_state !== "DRAFT") {
        throw new ResearchAlphaImportError(
          "RESEARCH_ALPHA_ADMISSION_CONFLICT",
          `Target AlphaVersion must be DRAFT to accept (current state: ${verRow?.lifecycle_state ?? "MISSING"}).`,
          409,
        );
      }

      if (alphaRow.active_version_id && alphaRow.active_version_id !== letter.version_id) {
        await client.query(
          `UPDATE research.alpha_versions
              SET lifecycle_state = 'SUPERSEDED', metadata_revision = metadata_revision + 1
            WHERE workspace_id = $1 AND alpha_version_id = $2 AND lifecycle_state = 'ACTIVE'`,
          [letter.workspace_id, alphaRow.active_version_id],
        );
      }

      await client.query(
        `UPDATE research.alpha_versions
            SET lifecycle_state = 'ACTIVE', metadata_revision = metadata_revision + 1
          WHERE workspace_id = $1 AND alpha_version_id = $2 AND lifecycle_state = 'DRAFT'`,
        [letter.workspace_id, letter.version_id],
      );

      await client.query(
        `UPDATE research.alphas
            SET active_version_id = $3, revision = revision + 1, updated_at = now()
          WHERE workspace_id = $1 AND alpha_id = $2`,
        [letter.workspace_id, letter.alpha_id, letter.version_id],
      );

      await client.query(
        `INSERT INTO research.execution_adapter_bindings
           (workspace_id, alpha_version_id, adapter_id, contract_digest, installed_by_user_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, alpha_version_id) DO NOTHING`,
        [
          letter.workspace_id,
          letter.version_id,
          IMPORTED_ALPHA_ADAPTER_ID,
          IMPORTED_ALPHA_ADAPTER_CONTRACT_DIGEST,
          user.userId,
        ],
      );

      await client.query(
        `UPDATE research.alpha_admission_letters
            SET status = 'ACCEPTED',
                decided_by_user_id = $3,
                decided_by_username = $4,
                decision_note = $5,
                decided_at = now(),
                updated_at = now()
          WHERE workspace_id = $1 AND letter_id = $2`,
        [letter.workspace_id, letterId, user.userId, user.username, note],
      );

      await client.query(
        `INSERT INTO research.alpha_lifecycle_audit_events (
           event_id, workspace_id, alpha_id, version_id, action,
           actor_user_id, actor_username, note, letter_id
         ) VALUES ($1, $2, $3, $4, 'ACCEPT_ADMISSION', $5, $6, $7, $8)`,
        [
          newUlid("ale"),
          letter.workspace_id,
          letter.alpha_id,
          letter.version_id,
          user.userId,
          user.username,
          note,
          letterId,
        ],
      );

      const loaded = await this.loadLetterById(client, letterId);
      return { schema_version: "research.alpha-admission-decision.v1", letter: loaded };
    });
  }

  async rejectLetter(
    user: PortalUser,
    letterId: string,
    input: { note: string },
  ): Promise<ResearchAlphaAdmissionDecisionResponse> {
    await this.assertReviewer(user);
    const meta = await this.lookupLetterWorkspace(letterId);
    const note = input.note.trim();

    return this.withRuntimeTxn(meta.workspaceId, user.userId, async (client) => {
      const lockedRes = await client.query<{
        letter_id: string;
        workspace_id: string;
        alpha_id: string;
        version_id: string;
        status: AlphaAdmissionLetterStatus;
      }>(
        `SELECT letter_id, workspace_id, alpha_id, version_id, status
           FROM research.alpha_admission_letters
          WHERE workspace_id = $1 AND letter_id = $2
          FOR UPDATE`,
        [meta.workspaceId, letterId],
      );
      const letter = lockedRes.rows[0];
      if (!letter) {
        throw new ResearchAlphaImportError("RESEARCH_ALPHA_ADMISSION_NOT_FOUND", "Admission letter was not found.", 404);
      }
      if (letter.status !== "PENDING") {
        throw new ResearchAlphaImportError(
          "RESEARCH_ALPHA_ADMISSION_CONFLICT",
          `Admission letter is already ${letter.status}.`,
          409,
        );
      }

      await client.query(
        `UPDATE research.alpha_admission_letters
            SET status = 'REJECTED',
                decided_by_user_id = $3,
                decided_by_username = $4,
                decision_note = $5,
                decided_at = now(),
                updated_at = now()
          WHERE workspace_id = $1 AND letter_id = $2`,
        [letter.workspace_id, letterId, user.userId, user.username, note],
      );

      await client.query(
        `INSERT INTO research.alpha_lifecycle_audit_events (
           event_id, workspace_id, alpha_id, version_id, action,
           actor_user_id, actor_username, note, letter_id
         ) VALUES ($1, $2, $3, $4, 'REJECT_ADMISSION', $5, $6, $7, $8)`,
        [
          newUlid("ale"),
          letter.workspace_id,
          letter.alpha_id,
          letter.version_id,
          user.userId,
          user.username,
          note,
          letterId,
        ],
      );

      const loaded = await this.loadLetterById(client, letterId);
      return { schema_version: "research.alpha-admission-decision.v1", letter: loaded };
    });
  }

  async archiveOrRetireVersion(
    user: PortalUser,
    alphaVersionId: string,
    targetState: "ARCHIVED" | "RETIRED",
    input: { note: string },
  ): Promise<ResearchAlphaLifecycleTransitionResponse> {
    await this.assertReviewer(user);
    const meta = await this.lookupVersionWorkspace(alphaVersionId);
    const note = input.note.trim();

    return this.withRuntimeTxn(meta.workspaceId, user.userId, async (client) => {
      const verRes = await client.query<{
        workspace_id: string;
        alpha_id: string;
        alpha_version_id: string;
        lifecycle_state: string;
      }>(
        `SELECT workspace_id, alpha_id, alpha_version_id, lifecycle_state
           FROM research.alpha_versions
          WHERE workspace_id = $1 AND alpha_version_id = $2
          FOR UPDATE`,
        [meta.workspaceId, alphaVersionId],
      );
      const ver = verRes.rows[0];
      if (!ver) {
        throw new ResearchAlphaImportError("RESEARCH_ALPHA_ADMISSION_NOT_FOUND", "Alpha version was not found.", 404);
      }

      const alphaRes = await client.query<{ active_version_id: string | null }>(
        `SELECT active_version_id FROM research.alphas
          WHERE workspace_id = $1 AND alpha_id = $2
          FOR UPDATE`,
        [ver.workspace_id, ver.alpha_id],
      );
      if (alphaRes.rows[0]?.active_version_id === ver.alpha_version_id) {
        await client.query(
          `UPDATE research.alphas
              SET active_version_id = NULL, revision = revision + 1, updated_at = now()
            WHERE workspace_id = $1 AND alpha_id = $2`,
          [ver.workspace_id, ver.alpha_id],
        );
      }

      await client.query(
        `UPDATE research.alpha_versions
            SET lifecycle_state = $3, metadata_revision = metadata_revision + 1
          WHERE workspace_id = $1 AND alpha_version_id = $2`,
        [ver.workspace_id, ver.alpha_version_id, targetState],
      );

      const withdrawnRes = await client.query<{ letter_id: string }>(
        `UPDATE research.alpha_admission_letters
            SET status = 'WITHDRAWN',
                decided_by_user_id = $3,
                decided_by_username = $4,
                decision_note = $5,
                decided_at = now(),
                updated_at = now()
          WHERE workspace_id = $1 AND version_id = $2 AND status = 'PENDING'
          RETURNING letter_id`,
        [
          ver.workspace_id,
          ver.alpha_version_id,
          user.userId,
          user.username,
          `Withdrawn due to ${targetState} by ${user.username}: ${note}`,
        ],
      );
      const withdrawnLetterId = withdrawnRes.rows[0]?.letter_id ?? null;

      const eventId = newUlid("ale");
      const action: AlphaLifecycleAuditAction = targetState === "RETIRED" ? "RETIRE_VERSION" : "ARCHIVE_VERSION";
      const insertedEvent = await client.query<AuditEventRow>(
        `INSERT INTO research.alpha_lifecycle_audit_events (
           event_id, workspace_id, alpha_id, version_id, action,
           actor_user_id, actor_username, note, letter_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING event_id, workspace_id, alpha_id, version_id, action,
                   actor_user_id, actor_username, note, letter_id, created_at`,
        [
          eventId,
          ver.workspace_id,
          ver.alpha_id,
          ver.alpha_version_id,
          action,
          user.userId,
          user.username,
          note,
          withdrawnLetterId,
        ],
      );

      return {
        schema_version: "research.alpha-lifecycle-transition.v1",
        workspace_id: ver.workspace_id,
        alpha_id: ver.alpha_id,
        alpha_version_id: ver.alpha_version_id,
        lifecycle_state: targetState,
        withdrawn_letter_id: withdrawnLetterId,
        event: mapAuditRow(insertedEvent.rows[0]!),
      };
    });
  }

  private async assertReviewer(user: PortalUser): Promise<void> {
    const ok = await isAlphaGovernanceReviewer(this.pool, user);
    if (!ok) {
      throw new ResearchAlphaImportError(
        "RESEARCH_ALPHA_ADMISSION_FORBIDDEN",
        "Only Portal Owner Bobby or delegated full-access reviewer Stan may perform this governance decision.",
        403,
      );
    }
  }

  private async lookupLetterWorkspace(letterId: string): Promise<{ workspaceId: string }> {
    const res = await this.pool.query<{ workspace_id: string }>(
      `SELECT workspace_id FROM research.alpha_admission_letters WHERE letter_id = $1`,
      [letterId],
    );
    if (!res.rows[0]) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_ADMISSION_NOT_FOUND", "Admission letter was not found.", 404);
    }
    return { workspaceId: res.rows[0].workspace_id };
  }

  private async lookupVersionWorkspace(alphaVersionId: string): Promise<{ workspaceId: string }> {
    const res = await this.pool.query<{ workspace_id: string }>(
      `SELECT workspace_id FROM research.alpha_versions WHERE alpha_version_id = $1 LIMIT 1`,
      [alphaVersionId],
    );
    if (!res.rows[0]) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_ADMISSION_NOT_FOUND", "Alpha version was not found.", 404);
    }
    return { workspaceId: res.rows[0].workspace_id };
  }

  private async loadLetterById(client: PoolClient, letterId: string): Promise<AlphaAdmissionLetterDto> {
    const res = await client.query<LetterJoinRow>(
      `SELECT l.letter_id, l.workspace_id, ws.name AS workspace_name,
              l.alpha_id, a.name AS alpha_name, l.version_id,
              COALESCE('av_' || replace(v.declared_contract->>'version', '.', '_'), v.alpha_version_id) AS version_label,
              v.lifecycle_state AS version_lifecycle_state,
              l.status, l.requested_by_user_id, l.requested_by_username,
              l.request_summary, l.technical_checklist_json, v.declared_contract,
              l.decided_by_user_id, l.decided_by_username, l.decision_note,
              l.created_at, l.decided_at, l.updated_at
         FROM research.alpha_admission_letters l
         JOIN research.alpha_versions v
           ON v.workspace_id = l.workspace_id AND v.alpha_id = l.alpha_id AND v.alpha_version_id = l.version_id
         JOIN research.alphas a
           ON a.workspace_id = l.workspace_id AND a.alpha_id = l.alpha_id
         LEFT JOIN public.workspaces ws
           ON ws.workspace_id = l.workspace_id
        WHERE l.letter_id = $1`,
      [letterId],
    );
    if (!res.rows[0]) {
      throw new ResearchAlphaImportError("RESEARCH_ALPHA_ADMISSION_NOT_FOUND", "Admission letter was not found.", 404);
    }
    return mapLetterRow(res.rows[0]);
  }

  private async withRuntimeTxn<T>(
    workspaceId: string,
    actorUserId: string,
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    let began = false;
    try {
      await client.query("BEGIN");
      began = true;
      try {
        await client.query("SET LOCAL ROLE portal_research_runtime");
      } catch {
        throw new ResearchAlphaImportError(
          "RESEARCH_ALPHA_IMPORT_ANALYSIS_UNAVAILABLE",
          "Research database runtime role is unavailable.",
          503,
        );
      }
      await client.query("SELECT set_config('statement_timeout', '5000ms', true)");
      await client.query("SELECT set_config('lock_timeout', '2000ms', true)");
      await client.query("SELECT set_config('research.workspace_id', $1, true)", [workspaceId]);
      await client.query("SELECT set_config('research.actor_user_id', $1, true)", [actorUserId]);
      const result = await work(client);
      await client.query("COMMIT");
      began = false;
      return result;
    } catch (error) {
      if (began) await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
