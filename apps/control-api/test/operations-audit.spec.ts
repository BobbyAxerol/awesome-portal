import { readFileSync } from "fs";
import { resolve } from "path";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it, vi } from "vitest";
import { GovernanceError } from "../src/governance/governance.service";
import { OperationsAuditController } from "../src/operations/operations-audit.controller";
import { OperationsAuditService } from "../src/operations/operations-audit.service";

const AUDIT_SCHEMA = JSON.parse(
  readFileSync(
    resolve(__dirname, "../../../packages/contracts/schemas/execution-operations-audit.v1.schema.json"),
    "utf8",
  ),
);
const ajv = new Ajv2020({ strict: false, allErrors: true });
const validateAudit = ajv.compile(AUDIT_SCHEMA);

function makeConfig() {
  return {
    QUERY_CURSOR_ACTIVE_KEY_ID: "test-k1",
    QUERY_CURSOR_KEYS_JSON: JSON.stringify({
      "test-k1": "TEST_ONLY_audit_cursor_key_material_32bytes",
    }),
    QUERY_CURSOR_TTL_SECONDS: 900,
  } as never;
}

describe("OperationsAuditService & OperationsAuditController", () => {
  it("returns valid empty page matching portal.execution.operations-audit.v1 schema", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const service = new OperationsAuditService({ query } as never, makeConfig());

    const result = await service.list("ws_06G19F61YB8CFR7TEWMS7HQ660", { limit: "100" });

    expect(validateAudit(result)).toBe(true);
    expect(result.schema_version).toBe("portal.execution.operations-audit.v1");
    expect(result.workspace_id).toBe("ws_06G19F61YB8CFR7TEWMS7HQ660");
    expect(result.record_authority).toBe("PORTAL_PROJECTION");
    expect(result.items).toEqual([]);
    expect(result.has_more).toBe(false);
    expect(result.next_cursor).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("execution_incident_events");
    expect(sql).toContain("execution_operation_workflow_events");
    expect(params).toEqual(["ws_06G19F61YB8CFR7TEWMS7HQ660", 101]);
  });

  it("combines incident + operation events, paginates cleanly with signed after cursor, and validates schema", async () => {
    const allRows = [
      {
        audit_id: "inc:incev_3",
        at_ms: "1764915000000",
        actor: "bobby",
        action: "RESOLVE",
        subject_type: "INCIDENT",
        subject_id: "inc_01",
        receipt_ref: "incev_3",
      },
      {
        audit_id: "op:opwev_2",
        at_ms: "1764914000000",
        actor: "usr_operator",
        action: "ACKNOWLEDGE",
        subject_type: "OPERATION",
        subject_id: "op_01",
        receipt_ref: "opwev_2",
      },
      {
        audit_id: "inc:incev_1",
        at_ms: "1764913000000",
        actor: "bobby",
        action: "CREATE",
        subject_type: "INCIDENT",
        subject_id: "inc_01",
        receipt_ref: "incev_1",
      },
    ];

    const query = vi.fn(async (_sql: string, params: unknown[]) => {
      // params = [ws, limit+1] or [ws, cursorAtMs, cursorAuditId, limit+1]
      if (params.length === 2) {
        return { rows: allRows.slice(0, Number(params[1])) };
      }
      const cursorAtMs = Number(params[1]);
      const cursorAuditId = String(params[2]);
      const limitPlusOne = Number(params[3]);
      const filtered = allRows.filter(
        (r) =>
          Number(r.at_ms) < cursorAtMs ||
          (Number(r.at_ms) === cursorAtMs && r.audit_id < cursorAuditId),
      );
      return { rows: filtered.slice(0, limitPlusOne) };
    });

    const service = new OperationsAuditService({ query } as never, makeConfig());

    const page1 = await service.list("ws_1", { limit: "2" });
    expect(validateAudit(page1)).toBe(true);
    expect(page1.items.map((i) => i.audit_id)).toEqual(["inc:incev_3", "op:opwev_2"]);
    expect(page1.has_more).toBe(true);
    expect(typeof page1.next_cursor).toBe("string");

    const page2 = await service.list("ws_1", { limit: "2", after: page1.next_cursor! });
    expect(validateAudit(page2)).toBe(true);
    expect(page2.items.map((i) => i.audit_id)).toEqual(["inc:incev_1"]);
    expect(page2.has_more).toBe(false);
    expect(page2.next_cursor).toBeNull();

    // Swapping cursor to an incident-filtered query must fail cleanly as 400
    await expect(
      service.list("ws_1", { limit: "2", incident_id: "inc_01", after: page1.next_cursor! }),
    ).rejects.toMatchObject({
      code: "EXECUTION_READ_QUERY_INVALID",
      status: 400,
    });
  });

  it("filters via execution_incident_operation_links when incident_id is given", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const service = new OperationsAuditService({ query } as never, makeConfig());

    await service.list("ws_1", { incident_id: "inc_99", limit: "25" });

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("execution_incident_operation_links");
    expect(sql).toContain("e.incident_id = $2");
    expect(params).toEqual(["ws_1", "inc_99", 26]);
  });

  it("rejects malformed query parameters with 400 EXECUTION_READ_QUERY_INVALID", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const service = new OperationsAuditService({ query } as never, makeConfig());

    for (const bad of [
      { limit: "0" },
      { limit: "251" },
      { limit: "abc" },
      { incident_id: "../escape" },
      { after: "invalid-token" },
      { unexpected: "1" },
    ]) {
      await expect(service.list("ws_1", bad)).rejects.toThrowError(GovernanceError);
      await expect(service.list("ws_1", bad)).rejects.toMatchObject({
        code: "EXECUTION_READ_QUERY_INVALID",
        status: 400,
      });
    }
    expect(query).not.toHaveBeenCalled();
  });

  it("enforces workspace membership in controller and returns 404 EXECUTION_READ_NOT_AVAILABLE when denied", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const service = new OperationsAuditService({ query } as never, makeConfig());
    const workspaces = {
      isMember: vi.fn(async (ws: string, userId: string) => ws === "ws_allowed" && userId === "usr_1"),
    };
    const controller = new OperationsAuditController(service, workspaces as never);

    const ok = await controller.list(
      { portalUser: { userId: "usr_1" }, portalWorkspaceId: "ws_allowed" } as never,
      { limit: "10" },
    );
    expect(ok.workspace_id).toBe("ws_allowed");

    await expect(
      controller.list(
        { portalUser: { userId: "usr_1" }, portalWorkspaceId: "ws_allowed" } as never,
        { workspace_id: "ws_foreign", limit: "10" },
      ),
    ).rejects.toMatchObject({
      code: "EXECUTION_READ_NOT_AVAILABLE",
      status: 404,
    });
  });
});
