import { EventEmitter } from "node:events";
import type { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StreamRevocationHints } from "../src/auth/stream-revocation-hints";
import {
  notifyStreamRevocationHint,
  parseStreamRevocationNotification,
  PgStreamRevocationBridge,
  STREAM_REVOCATION_CHANNEL,
  STREAM_REVOCATION_PAYLOAD_BYTES,
} from "../src/auth/stream-revocation-pg";

class FakeListenClient extends EventEmitter {
  query = vi.fn(async () => ({ rows: [] }));
  release = vi.fn();
}

const bridges: PgStreamRevocationBridge[] = [];
afterEach(async () => {
  for (const bridge of bridges.splice(0)) await bridge.close();
});

describe("DEBT-UXM07-027: cross-process CLI stream revocation notify", () => {
  it("emits a parseable versioned id-only pg_notify payload on STREAM_REVOCATION_CHANNEL", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const sent = await notifyStreamRevocationHint({ query }, "SESSION_ENDED", "ses_cli_acceptance_01");
    expect(sent).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);

    const statement = query.mock.calls[0]![0] as { text: string; values: [string, string] };
    expect(statement.text).toBe("SELECT pg_notify($1, $2)");
    expect(statement.values[0]).toBe(STREAM_REVOCATION_CHANNEL);

    const parsed = parseStreamRevocationNotification(statement.values[1]);
    expect(parsed).toMatchObject({
      version: 1,
      kind: "SESSION_ENDED",
      subject_id: "ses_cli_acceptance_01",
    });
    expect(parsed!.origin).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(Buffer.byteLength(statement.values[1], "utf8")).toBeLessThanOrEqual(STREAM_REVOCATION_PAYLOAD_BYTES);
  });

  it("drops invalid, control-character, or overlong subject identifiers without hitting PostgreSQL", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    for (const bad of ["", "ses\nbad", "ses\u0000bad", "x".repeat(257), "😀".repeat(256)]) {
      await expect(notifyStreamRevocationHint({ query }, "SESSION_ENDED", bad)).resolves.toBe(false);
    }
    expect(query).not.toHaveBeenCalled();
  });

  it("never throws when PostgreSQL notification fails", async () => {
    const query = vi.fn(async () => {
      throw new Error("PG_NOTIFY_UNAVAILABLE");
    });
    await expect(notifyStreamRevocationHint({ query }, "USER_AUTHORITY_CHANGED", "usr_owner")).resolves.toBe(false);
  });

  it("delivers CLI-emitted SESSION_ENDED notifications across processes into PgStreamRevocationBridge listeners", async () => {
    const client = new FakeListenClient();
    const bridgePool = {
      options: { max: 2, connectionTimeoutMillis: 1_000, query_timeout: 1_000 },
      connect: vi.fn(async () => client),
      query: vi.fn(async () => ({ rows: [] })),
    };
    const hints = new StreamRevocationHints();
    const sessionEnded = vi.fn();
    hints.subscribe({ sessionEnded, userAuthorityChanged: vi.fn() });
    const bridge = new PgStreamRevocationBridge(bridgePool as unknown as Pool, hints);
    bridges.push(bridge);
    await bridge.start();

    const cliPool = {
      query: vi.fn(async (stmt: { text: string; values: [string, string] }) => {
        client.emit("notification", { channel: stmt.values[0], payload: stmt.values[1] });
        return { rows: [] };
      }),
    };
    const sent = await notifyStreamRevocationHint(cliPool, "SESSION_ENDED", "ses_cli_remote_42");
    expect(sent).toBe(true);
    expect(sessionEnded).toHaveBeenCalledExactlyOnceWith("ses_cli_remote_42");
    expect(bridge.diagnostics()).toMatchObject({ received: 1, invalid: 0 });
  });

  it("delivers CLI-emitted USER_AUTHORITY_CHANGED notifications across processes into PgStreamRevocationBridge listeners", async () => {
    const client = new FakeListenClient();
    const bridgePool = {
      options: { max: 2, connectionTimeoutMillis: 1_000, query_timeout: 1_000 },
      connect: vi.fn(async () => client),
      query: vi.fn(async () => ({ rows: [] })),
    };
    const hints = new StreamRevocationHints();
    const sessionEnded = vi.fn();
    const userAuthorityChanged = vi.fn();
    hints.subscribe({ sessionEnded, userAuthorityChanged });
    const bridge = new PgStreamRevocationBridge(bridgePool as unknown as Pool, hints);
    bridges.push(bridge);
    await bridge.start();

    const cliPool = {
      query: vi.fn(async (stmt: { text: string; values: [string, string] }) => {
        expect(stmt.text).toBe("SELECT pg_notify($1, $2)");
        expect(stmt.values[0]).toBe(STREAM_REVOCATION_CHANNEL);
        expect(parseStreamRevocationNotification(stmt.values[1])).toMatchObject({
          version: 1,
          kind: "USER_AUTHORITY_CHANGED",
          subject_id: "usr_manager_revoked_07",
        });
        client.emit("notification", { channel: stmt.values[0], payload: stmt.values[1] });
        return { rows: [] };
      }),
    };
    const sent = await notifyStreamRevocationHint(cliPool, "USER_AUTHORITY_CHANGED", "usr_manager_revoked_07");
    expect(sent).toBe(true);
    expect(userAuthorityChanged).toHaveBeenCalledExactlyOnceWith("usr_manager_revoked_07");
    expect(sessionEnded).not.toHaveBeenCalled();
    expect(bridge.diagnostics()).toMatchObject({ received: 1, invalid: 0 });
  });
});
