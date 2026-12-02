import { describe, expect, it, vi } from "vitest";
import { OperationQueueQuerySchema } from "../src/operations/contracts";
import { operationalQueueQuery } from "../src/operations/operational-read.contract";
import { OperationsWorkflowService } from "../src/operations/workflow.service";

describe("Operation queue query target_id filtering", () => {
  it("accepts target_type and target_id on both legacy OperationQueueQuerySchema and SCOPED_V2 operationalQueueQuery", () => {
    const legacy = OperationQueueQuerySchema.safeParse({
      target_type: "PORTFOLIO",
      target_id: "pm-v220-acceptance-paper",
      limit: "10",
    });
    expect(legacy.success).toBe(true);
    if (legacy.success) {
      expect(legacy.data.target_type).toBe("PORTFOLIO");
      expect(legacy.data.target_id).toBe("pm-v220-acceptance-paper");
      expect(legacy.data.limit).toBe(10);
    }

    const scoped = operationalQueueQuery.safeParse({
      target_type: "PORTFOLIO",
      target_id: "pm-v220-acceptance-paper",
      limit: "10",
    });
    expect(scoped.success).toBe(true);

    expect(OperationQueueQuerySchema.safeParse({ unknown_key: "x" }).success).toBe(false);
  });

  it("forwards target_type and target_id SQL equality predicates in OperationsWorkflowService.list", async () => {
    const sqlCalls: Array<{ sql: string; params: unknown[] }> = [];
    const client = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        sqlCalls.push({ sql, params });
        if (/SELECT\s+COUNT\(/i.test(sql)) return { rows: [{ count: "0" }] };
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn(async () => client) };
    const service = new OperationsWorkflowService(
      { pool } as never,
      {
        QUERY_CURSOR_ACTIVE_KEY_ID: "test-k1",
        QUERY_CURSOR_KEYS_JSON: JSON.stringify({ "test-k1": "TEST_ONLY_key_material_at_least_32_chars" }),
        QUERY_CURSOR_TTL_SECONDS: 300,
      } as never,
    );

    const parsed = OperationQueueQuerySchema.parse({
      target_type: "PORTFOLIO",
      target_id: "pm-v220-acceptance-paper",
      limit: "10",
    });
    await service.list(
      { userId: "usr_admin", username: "bobby", role: "ADMIN" } as never,
      "ws_default",
      parsed,
    );

    const filteredQuery = sqlCalls.find(
      (c) => c.sql.includes("execution_operation_queue_read") && !/SELECT\s+COUNT\(/i.test(c.sql),
    );
    expect(filteredQuery).toBeDefined();
    expect(filteredQuery!.sql).toContain("target_type");
    expect(filteredQuery!.sql).toContain("target_id");
    expect(filteredQuery!.params).toContain("PORTFOLIO");
    expect(filteredQuery!.params).toContain("pm-v220-acceptance-paper");
  });
});
