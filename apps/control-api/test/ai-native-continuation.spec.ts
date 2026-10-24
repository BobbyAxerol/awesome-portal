/**
 * S10-C1 (BR-26, F5-03) · a continuation that carries two long upstream
 * cursors fits the 2 048-character receipt cap, no database.
 *
 * Proves: two real signed current-source cursors of 650–700 characters each
 * (the upstream `KeysetCursorCodec`, carried verbatim) encode into one
 * continuation of at most 2 048 characters that decodes to the same state; a
 * state that already fit keeps its exact `anc1.` token (old tokens and
 * flag-off output unchanged); the compressed `anc2.` token is bound to its
 * tool / ref / view like `anc1.` and refuses a tampered, non-canonical or
 * inflating body; an incompressible oversized state still answers
 * `CONTINUATION_NOT_ENCODABLE` with `complete: false`; the bounded read
 * writes the long two-cursor continuation instead of that absence.
 */

import { randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import {
  ContinuationMismatchError,
  type ContinuationState,
  decodeContinuation,
  encodeContinuation,
  MAXIMUM_CONTINUATION_CHARS,
} from "../src/ai-native/context/readers/paging";
import { makeReadReceipt } from "../src/ai-native/context/readers/receipt";
import { writeBoundedRead } from "../src/ai-native/gateway/read-tools-2";
import { KeysetCursorCodec } from "../src/query/cursor";

const RUN = `rrun_${"0a05".repeat(8)}`;
const codec = new KeysetCursorCodec({ activeKeyId: "k2026a", keys: { k2026a: "x".repeat(48) } });

/** A signed current-source cursor as `ResearchCurrentSourceService.encodeCursor` mints it, padded to `length` by the workspace id. */
function upstreamCursor(table: string, ordinal: number, length = 700): string {
  const make = (workspace: string) => codec.encode({
    resource_id: `research.current-source.search.v1:${RUN}:sha256:${"9f3c".repeat(16)}:${table}`,
    workspace_id: workspace, direction: "after", query_fingerprint: `${"Zk3".repeat(14)}q`, boundary: [ordinal],
  });
  let workspace = "ws_research_main";
  while (make(workspace).length < length) workspace += "x";
  return make(workspace);
}

const expected = { tool: "research.read_search", ref: RUN, view: "CURRENT_SOURCE" };
const twoCursorState = (): ContinuationState => ({
  ...expected,
  query: { cursor: upstreamCursor("CANDIDATE", 1_234), limit: 200 },
  offset: 17,
  sections: ["trials", "folds"],
  next: { cursor: upstreamCursor("CANDIDATE", 98_765), limit: 200 },
});

describe("S10-C1 · two-cursor continuation (BR-26)", () => {
  it("cursors of about 700 characters would not fit the old encoding", () => {
    const state = twoCursorState();
    expect((state.query.cursor as string).length).toBeGreaterThanOrEqual(700);
    expect((state.next!.cursor as string).length).toBeGreaterThanOrEqual(700);
    const legacy = `anc1.${Buffer.from(JSON.stringify({ t: state.tool, r: state.ref, v: state.view, q: state.query, o: state.offset, s: state.sections, n: state.next }), "utf8").toString("base64url")}`;
    expect(legacy.length).toBeGreaterThan(MAXIMUM_CONTINUATION_CHARS);
  });

  it("encodes within the cap and decodes to the same state", () => {
    const state = twoCursorState();
    const token = encodeContinuation(state);
    expect(token).not.toBeNull();
    expect(token!.length).toBeLessThanOrEqual(MAXIMUM_CONTINUATION_CHARS);
    expect(token!.startsWith("anc2.")).toBe(true);
    expect(decodeContinuation(token!, expected)).toEqual(state);
  });

  it("encodes a pair of 650-character cursors with room left, and a pair of 1 000", () => {
    for (const length of [650, 1_000]) {
      const state = { ...twoCursorState(), query: { cursor: upstreamCursor("FOLD", 7, length), limit: 200 }, next: { cursor: upstreamCursor("FOLD", 4_096, length), limit: 200 } };
      const token = encodeContinuation(state);
      expect(token, String(length)).not.toBeNull();
      expect(token!.length, String(length)).toBeLessThanOrEqual(MAXIMUM_CONTINUATION_CHARS);
      expect(decodeContinuation(token!, expected)).toEqual(state);
    }
  });

  it("keeps the exact anc1 token of a state that already fit", () => {
    const state: ContinuationState = { ...expected, query: { cursor: "kc1.short", limit: 50 }, offset: 3, sections: ["trials"] };
    const legacy = `anc1.${Buffer.from(JSON.stringify({ t: state.tool, r: state.ref, v: state.view, q: state.query, o: state.offset, s: state.sections }), "utf8").toString("base64url")}`;
    expect(encodeContinuation(state)).toBe(legacy);
    expect(decodeContinuation(legacy, expected)).toEqual(state);
  });

  it("binds anc2 to its tool, ref and view", () => {
    const token = encodeContinuation(twoCursorState())!;
    expect(() => decodeContinuation(token, { ...expected, view: "HISTORICAL" })).toThrow(ContinuationMismatchError);
    expect(() => decodeContinuation(token, { ...expected, tool: "research.read_freeze" })).toThrow(ContinuationMismatchError);
    expect(() => decodeContinuation(token, { ...expected, ref: `rrun_${"f".repeat(32)}` })).toThrow(ContinuationMismatchError);
  });

  it("refuses a tampered, non-canonical or inflating anc2 body", () => {
    const token = encodeContinuation(twoCursorState())!;
    const body = token.slice(5);
    const flipped = `anc2.${body.slice(0, 40)}${body[40] === "A" ? "B" : "A"}${body.slice(41)}`;
    expect(() => decodeContinuation(flipped, expected)).toThrow(ContinuationMismatchError);
    expect(() => decodeContinuation(`${token}=`, expected)).toThrow(ContinuationMismatchError);
    const bomb = `anc2.${deflateRawSync(Buffer.from(`{"t":"research.read_search","pad":"${" ".repeat(200_000)}"}`), { level: 9 }).toString("base64url")}`;
    expect(bomb.length).toBeLessThanOrEqual(MAXIMUM_CONTINUATION_CHARS);
    expect(() => decodeContinuation(bomb, expected)).toThrow(ContinuationMismatchError);
    expect(() => decodeContinuation("anc2.", expected)).toThrow(ContinuationMismatchError);
  });

  it("still answers null for an incompressible oversized state", () => {
    const noise = (n: number) => randomBytes(n).toString("base64url");
    expect(encodeContinuation({ ...expected, query: { cursor: noise(1_200) }, offset: 0, next: { cursor: noise(1_200) } })).toBeNull();
  });

  it("the bounded read writes the two-cursor continuation instead of CONTINUATION_NOT_ENCODABLE", () => {
    const state = twoCursorState();
    const output = writeBoundedRead({
      tool: expected.tool, ref: RUN, view: expected.view, state: null,
      read: {
        receipt: makeReadReceipt({ operation_id: "researchCurrentSourceSearchGetV1", group: "search_trials", source_kind: "REAL", ref: { run_id: RUN, lane: "CURRENT_SOURCE" },
          read_at_utc_ms: 1_790_000_000_000, complete: true, row_count: 1 }),
        data: { body: { run_id: RUN, trials: [{ trial: 1 }], notes: "n".repeat(7_000) }, rowsPath: ["trials"], query: state.query, next: state.next!, sourceRowCount: 1 },
      },
      headKeys: ["run_id"], priority: ["trials"], rowLimit: 25, what: "search trials",
    });
    const receipt = output.card as { continuation: string | null; complete: boolean; absence?: { code: string } };
    expect(receipt.complete).toBe(false);
    expect(receipt.absence?.code).not.toBe("CONTINUATION_NOT_ENCODABLE");
    expect(receipt.continuation).not.toBeNull();
    const decoded = decodeContinuation(receipt.continuation!, expected);
    expect(decoded.query).toEqual(state.query);
    expect(decoded.next).toEqual(state.next);
    expect(decoded.sections).toEqual(["notes"]);
  });
});
