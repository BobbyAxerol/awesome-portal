import { describe, expect, it } from "vitest";
import { decodeTaggedManagerObject } from "../src/paper-read/manager-records";

function taggedNull() {
  return { kind: "NULL", value: null } as const;
}

function nestObjectDepth(levels: number): Record<string, unknown> {
  let inner: Record<string, unknown> = taggedNull();
  for (let i = 0; i < levels; i += 1) {
    inner = { kind: "OBJECT", value: { child: inner } };
  }
  return inner;
}

function nestArrayInsideObject(arrayLevels: number): Record<string, unknown> {
  let inner: Record<string, unknown> = taggedNull();
  for (let i = 0; i < arrayLevels; i += 1) {
    inner = { kind: "ARRAY", value: [inner] };
  }
  return { kind: "OBJECT", value: { items: inner } };
}

describe("decodeTaggedManagerObject (Seal 74 OKX OBJECT wire preparation)", () => {
  it("decodes tagged OBJECT with primitives, nested structures, and preserves keys whose empty strings arrive as NULL", () => {
    const rawResponse = {
      kind: "OBJECT",
      value: {
        code: { kind: "TEXT", value: "0" },
        msg: taggedNull(),
        tag: taggedNull(),
        ts: { kind: "TIMESTAMP", value: "2026-12-06T14:00:00.123Z" },
        ordId: { kind: "INTEGER", value: "9007199254740993123" },
        fillPx: { kind: "DECIMAL", value: "97420.5" },
        reduceOnly: { kind: "BOOLEAN", value: false },
        data: {
          kind: "ARRAY",
          value: [
            {
              kind: "OBJECT",
              value: {
                clOrdId: { kind: "TEXT", value: "c-001" },
                sMsg: taggedNull(),
              },
            },
          ],
        },
      },
    };

    const decoded = decodeTaggedManagerObject(rawResponse);
    expect(decoded.withheldKeys).toBe(0);
    expect(Object.hasOwn(decoded.value, "msg")).toBe(true);
    expect(Object.hasOwn(decoded.value, "tag")).toBe(true);
    expect(decoded.value.msg).toBeNull();
    expect(decoded.value.tag).toBeNull();
    expect(decoded.value).toEqual({
      code: "0",
      msg: null,
      tag: null,
      ts: "2026-12-06T14:00:00.123Z",
      ordId: "9007199254740993123",
      fillPx: "97420.5",
      reduceOnly: false,
      data: [{ clOrdId: "c-001", sMsg: null }],
    });
  });

  it("enforces Edge depth bound: accepts depth 16 and refuses depth 17", () => {
    const okObject = decodeTaggedManagerObject(nestObjectDepth(16));
    expect(okObject.withheldKeys).toBe(0);

    const okArray = decodeTaggedManagerObject(nestArrayInsideObject(15));
    expect(okArray.withheldKeys).toBe(0);

    expect(() => decodeTaggedManagerObject(nestObjectDepth(17), "N22")).toThrow(
      "N22_MANAGER_OBJECT_DEPTH_EXCEEDED",
    );
    expect(() => decodeTaggedManagerObject(nestArrayInsideObject(16), "N23")).toThrow(
      "N23_MANAGER_OBJECT_DEPTH_EXCEEDED",
    );
  });

  it("rejects empty TEXT strings, control characters, oversized keys, and >1600 members", () => {
    expect(() =>
      decodeTaggedManagerObject({
        kind: "OBJECT",
        value: { msg: { kind: "TEXT", value: "" } },
      }),
    ).toThrow("N22_MANAGER_VALUE_KIND_NOT_ACCEPTED");

    expect(() =>
      decodeTaggedManagerObject({
        kind: "OBJECT",
        value: { bad: { kind: "TEXT", value: "abc\u0000def" } },
      }),
    ).toThrow("N22_MANAGER_VALUE_KIND_NOT_ACCEPTED");

    expect(() =>
      decodeTaggedManagerObject({
        kind: "OBJECT",
        value: { bad: { kind: "TEXT", value: "abc\u007f" } },
      }),
    ).toThrow("N22_MANAGER_VALUE_KIND_NOT_ACCEPTED");

    expect(() =>
      decodeTaggedManagerObject({
        kind: "OBJECT",
        value: { ["k\u001f"]: taggedNull() },
      }),
    ).toThrow("N22_MANAGER_TAGGED_VALUE_INVALID");

    expect(() =>
      decodeTaggedManagerObject({
        kind: "OBJECT",
        value: { ["x".repeat(513)]: taggedNull() },
      }),
    ).toThrow("N22_MANAGER_TAGGED_VALUE_INVALID");

    const tooManyEntries: Record<string, unknown> = {};
    for (let i = 0; i < 1601; i += 1) tooManyEntries[`k_${i}`] = { kind: "INTEGER", value: i };
    expect(() => decodeTaggedManagerObject({ kind: "OBJECT", value: tooManyEntries })).toThrow(
      "N22_MANAGER_VALUE_KIND_NOT_ACCEPTED",
    );

    const exactLimitEntries: Record<string, unknown> = {};
    for (let i = 0; i < 1600; i += 1) exactLimitEntries[`k_${i}`] = { kind: "INTEGER", value: i };
    const decodedLimit = decodeTaggedManagerObject({ kind: "OBJECT", value: exactLimitEntries });
    expect(Object.keys(decodedLimit.value)).toHaveLength(1600);
  });

  it("scrubs secret-shaped keys recursively and counts withheldKeys", () => {
    const decoded = decodeTaggedManagerObject({
      kind: "OBJECT",
      value: {
        ordId: { kind: "TEXT", value: "ord-1" },
        apiKey: { kind: "TEXT", value: "should-not-appear" },
        secret_key: { kind: "TEXT", value: "should-not-appear" },
        "OK-ACCESS-SIGN": { kind: "TEXT", value: "should-not-appear" },
        "x-mbx-apikey": { kind: "TEXT", value: "should-not-appear" },
        nested: {
          kind: "OBJECT",
          value: {
            credential_id: { kind: "TEXT", value: "should-not-appear" },
            token: { kind: "TEXT", value: "should-not-appear" },
            state: { kind: "TEXT", value: "filled" },
          },
        },
        list: {
          kind: "ARRAY",
          value: [
            {
              kind: "OBJECT",
              value: {
                auth_header: { kind: "TEXT", value: "should-not-appear" },
                side: { kind: "TEXT", value: "buy" },
              },
            },
          ],
        },
      },
    });

    expect(decoded.withheldKeys).toBe(7);
    expect(decoded.value).toEqual({
      ordId: "ord-1",
      nested: { state: "filled" },
      list: [{ side: "buy" }],
    });
    expect(JSON.stringify(decoded.value)).not.toMatch(/should-not-appear/);
  });

  it("rejects non-OBJECT tagged values", () => {
    expect(() =>
      decodeTaggedManagerObject({ kind: "TEXT", value: '{"raw":"string"}' }, "N22"),
    ).toThrow("N22_MANAGER_VALUE_KIND_NOT_ACCEPTED");
  });
});
