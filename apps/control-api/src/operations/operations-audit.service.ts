import { createHash } from "crypto";
import { Inject, Injectable } from "@nestjs/common";
import { Pool } from "pg";
import { z } from "zod";
import { ControlApiConfig, querySigningKeys } from "../config";
import { GovernanceError } from "../governance/governance.service";
import { KeysetCursorCodec, QueryContractError } from "../query";
import { CONTROL_API_CONFIG, CONTROL_API_POOL } from "../tokens";

const RESOURCE_ID = "execution.operations-audit.v1";
const ID_RE = /^[A-Za-z0-9._:-]{1,191}$/;
const ACTION_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const SAFE_TEXT_RE = /^[^\u0000-\u001f\u007f]{1,256}$/u;
const SAFE_CURSOR_RE = /^[^\u0000-\u001f\u007f]{1,4096}$/u;
const WORKSPACE_ID_RE = /^[^\u0000-\u001f\u007f]{1,96}$/u;

const AUDIT_QUERY_SCHEMA = z.object({
  workspace_id: z.string().regex(WORKSPACE_ID_RE).optional(),
  limit: z.union([z.string(), z.number()]).optional(),
  after: z.string().regex(SAFE_CURSOR_RE).optional(),
  incident_id: z.string().regex(ID_RE).optional(),
}).strict();

export interface OperationsAuditItem {
  audit_id: string;
  at_ms: number;
  actor: string;
  action: string;
  subject: {
    type: "OPERATION" | "INCIDENT";
    id: string;
  };
  receipt_ref: string | null;
}

export interface OperationsAuditResponse {
  schema_version: "portal.execution.operations-audit.v1";
  workspace_id: string;
  record_authority: "PORTAL_PROJECTION";
  read_at_ms: number;
  items: OperationsAuditItem[];
  has_more: boolean;
  next_cursor: string | null;
}

interface RawAuditRow extends Record<string, unknown> {
  audit_id: string;
  at_ms: string | number;
  actor: string;
  action: string;
  subject_type: string;
  subject_id: string;
  receipt_ref: string | null;
}

function parseLimit(raw: string | number | undefined): number {
  if (raw === undefined) return 100;
  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else {
    if (!/^[1-9][0-9]{0,2}$/.test(raw)) {
      throw new GovernanceError("EXECUTION_READ_QUERY_INVALID", "limit must be an integer between 1 and 250.", 400);
    }
    value = Number.parseInt(raw, 10);
  }
  if (!Number.isSafeInteger(value) || value < 1 || value > 250) {
    throw new GovernanceError("EXECUTION_READ_QUERY_INVALID", "limit must be an integer between 1 and 250.", 400);
  }
  return value;
}

function queryDigest(workspaceId: string, incidentId: string | null): string {
  return createHash("sha256")
    .update(JSON.stringify({ workspace_id: workspaceId, incident_id: incidentId }), "utf8")
    .digest("hex");
}

function validateAuditRow(row: RawAuditRow): OperationsAuditItem {
  const atMs = typeof row.at_ms === "number" ? row.at_ms : Number(row.at_ms);
  if (
    typeof row.audit_id !== "string" || !ID_RE.test(row.audit_id) ||
    !Number.isSafeInteger(atMs) || atMs < 0 ||
    typeof row.actor !== "string" || !SAFE_TEXT_RE.test(row.actor) ||
    typeof row.action !== "string" || !ACTION_RE.test(row.action) ||
    (row.subject_type !== "OPERATION" && row.subject_type !== "INCIDENT") ||
    typeof row.subject_id !== "string" || !ID_RE.test(row.subject_id) ||
    (row.receipt_ref !== null && (typeof row.receipt_ref !== "string" || !ID_RE.test(row.receipt_ref)))
  ) {
    throw new GovernanceError("EXECUTION_READ_NOT_AVAILABLE", "Operations audit row does not match contract.", 503);
  }
  return {
    audit_id: row.audit_id,
    at_ms: atMs,
    actor: row.actor,
    action: row.action,
    subject: {
      type: row.subject_type,
      id: row.subject_id,
    },
    receipt_ref: row.receipt_ref,
  };
}

/**
 * Serves the Portal-owned operations workflow and incident audit feed
 * (`portal.execution.operations-audit.v1`) newest-first with signed keyset paging.
 */
@Injectable()
export class OperationsAuditService {
  private readonly cursorCodec: KeysetCursorCodec | null;

  constructor(
    @Inject(CONTROL_API_POOL) private readonly pool: Pool,
    @Inject(CONTROL_API_CONFIG) config: ControlApiConfig,
  ) {
    if (config.QUERY_CURSOR_KEYS_JSON) {
      const keys = querySigningKeys(config);
      this.cursorCodec = keys[config.QUERY_CURSOR_ACTIVE_KEY_ID]
        ? new KeysetCursorCodec({
            activeKeyId: config.QUERY_CURSOR_ACTIVE_KEY_ID,
            keys,
            ttlSeconds: config.QUERY_CURSOR_TTL_SECONDS,
          })
        : null;
    } else {
      this.cursorCodec = null;
    }
  }

  parseQuery(raw: unknown): { workspaceId?: string; limit: number; after?: string; incidentId: string | null } {
    const object = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : null;
    if (!object) {
      throw new GovernanceError("EXECUTION_READ_QUERY_INVALID", "Invalid operations audit query.", 400);
    }
    const parsed = AUDIT_QUERY_SCHEMA.safeParse(object);
    if (!parsed.success) {
      throw new GovernanceError("EXECUTION_READ_QUERY_INVALID", "Invalid operations audit query parameter.", 400);
    }
    const limit = parseLimit(parsed.data.limit);
    return {
      workspaceId: parsed.data.workspace_id,
      limit,
      after: parsed.data.after,
      incidentId: parsed.data.incident_id ?? null,
    };
  }

  async list(workspaceId: string, rawQuery: unknown): Promise<OperationsAuditResponse> {
    if (!WORKSPACE_ID_RE.test(workspaceId)) {
      throw new GovernanceError("EXECUTION_READ_QUERY_INVALID", "workspace_id is invalid.", 400);
    }
    const query = this.parseQuery(rawQuery);
    const fingerprint = queryDigest(workspaceId, query.incidentId);

    let cursorAtMs: number | null = null;
    let cursorAuditId: string | null = null;
    if (query.after !== undefined) {
      if (!this.cursorCodec) {
        throw new GovernanceError("EXECUTION_READ_NOT_AVAILABLE", "Audit pagination is unavailable.", 503);
      }
      let boundary: readonly (string | number | boolean)[];
      try {
        boundary = this.cursorCodec.decode(query.after, {
          resourceId: RESOURCE_ID,
          workspaceId,
          direction: "after",
          queryFingerprint: fingerprint,
          boundarySize: 2,
        });
      } catch (error) {
        if (error instanceof QueryContractError) {
          throw new GovernanceError("EXECUTION_READ_QUERY_INVALID", "The audit cursor is not valid for this query.", 400);
        }
        throw error;
      }
      if (
        typeof boundary[0] !== "number" ||
        !Number.isSafeInteger(boundary[0]) ||
        boundary[0] < 0 ||
        typeof boundary[1] !== "string" ||
        !ID_RE.test(boundary[1])
      ) {
        throw new GovernanceError("EXECUTION_READ_QUERY_INVALID", "The audit cursor is not valid for this query.", 400);
      }
      cursorAtMs = boundary[0];
      cursorAuditId = boundary[1];
    }

    const params: unknown[] = [workspaceId];
    let incidentFilterSql = "";
    let operationJoinSql = "";
    if (query.incidentId !== null) {
      params.push(query.incidentId);
      const idx = `$${params.length}`;
      incidentFilterSql = ` AND e.incident_id = ${idx}`;
      operationJoinSql = ` INNER JOIN execution_incident_operation_links l ON l.workspace_id = e.workspace_id AND l.operation_id = e.operation_id AND l.incident_id = ${idx}`;
    }

    let cursorFilterSql = "";
    if (cursorAtMs !== null && cursorAuditId !== null) {
      params.push(cursorAtMs);
      const atIdx = `$${params.length}`;
      params.push(cursorAuditId);
      const idIdx = `$${params.length}`;
      cursorFilterSql = ` WHERE (at_ms < ${atIdx} OR (at_ms = ${atIdx} AND audit_id < ${idIdx}))`;
    }

    params.push(query.limit + 1);
    const limitIdx = `$${params.length}`;

    const sql = `
      WITH audit_entries AS (
        SELECT
          ('inc:' || e.event_id) AS audit_id,
          CAST(floor(extract(epoch FROM e.created_at) * 1000) AS bigint) AS at_ms,
          COALESCE(NULLIF(btrim(u.username), ''), e.actor_user_id) AS actor,
          e.action AS action,
          'INCIDENT'::text AS subject_type,
          e.incident_id AS subject_id,
          e.event_id AS receipt_ref
        FROM execution_incident_events e
        LEFT JOIN portal_users u ON u.user_id = e.actor_user_id
        WHERE e.workspace_id = $1${incidentFilterSql}
        UNION ALL
        SELECT
          ('op:' || e.event_id) AS audit_id,
          CAST(floor(extract(epoch FROM e.created_at) * 1000) AS bigint) AS at_ms,
          COALESCE(NULLIF(btrim(u.username), ''), e.actor_user_id) AS actor,
          e.action AS action,
          'OPERATION'::text AS subject_type,
          e.operation_id AS subject_id,
          e.event_id AS receipt_ref
        FROM execution_operation_workflow_events e${operationJoinSql}
        LEFT JOIN portal_users u ON u.user_id = e.actor_user_id
        WHERE e.workspace_id = $1
      )
      SELECT audit_id, at_ms, actor, action, subject_type, subject_id, receipt_ref
      FROM audit_entries${cursorFilterSql}
      ORDER BY at_ms DESC, audit_id DESC
      LIMIT ${limitIdx}
    `;

    let rows: RawAuditRow[];
    try {
      const result = await this.pool.query<RawAuditRow>(sql, params);
      rows = result.rows;
    } catch (error) {
      if (error instanceof GovernanceError) throw error;
      throw new GovernanceError("EXECUTION_READ_NOT_AVAILABLE", "Operations audit feed is currently unavailable.", 503);
    }

    const hasMore = rows.length > query.limit;
    const pageRows = rows.slice(0, query.limit);
    const items = pageRows.map(validateAuditRow);
    const last = items[items.length - 1];
    let nextCursor: string | null = null;
    if (hasMore && last) {
      if (!this.cursorCodec) {
        throw new GovernanceError("EXECUTION_READ_NOT_AVAILABLE", "Audit pagination is unavailable.", 503);
      }
      nextCursor = this.cursorCodec.encode({
        resource_id: RESOURCE_ID,
        workspace_id: workspaceId,
        direction: "after",
        query_fingerprint: fingerprint,
        boundary: [last.at_ms, last.audit_id],
      });
    }

    return {
      schema_version: "portal.execution.operations-audit.v1",
      workspace_id: workspaceId,
      record_authority: "PORTAL_PROJECTION",
      read_at_ms: Date.now(),
      items,
      has_more: hasMore,
      next_cursor: nextCursor,
    };
  }
}
