/**
 * S12-A3 closing 3 (QF-03-14, `qe-w3c-refine-03`): a REFACTOR_PARITY preview is a `vt_` row (preview.service.ts mints `vt` for every
 * non-TARGET mode) and `GET previews/:previewId` must read it. On 1f39275e the route's id gate accepted `pv_` only, so the parity preview
 * 03 just created answered 400 to its own read (the cell, closing 3) and the E2 card could never load. Same harness as the W3B specs
 * (real preview service, FIXTURE bars, Fastify `inject`).
 */
import { afterEach, describe, expect, it } from "vitest";

import { bootP3Cell, p3Actor, type P3Cell } from "./ai-native-s12-p3.harness";

const WS = "ws_a3c3parity";
const A = p3Actor("a3c3par", WS);
const START = Date.UTC(2024, 1, 20);
const END = Date.UTC(2024, 1, 24);
const H = 3_600_000;
const PINS = { fast: 5, slow: 24, gate: { decimal: "0.002" }, notional: 1000 };

const cells: P3Cell[] = [];
afterEach(async () => {
  while (cells.length > 0) await cells.pop()!.close();
});

describe("A3 closing 3 · a REFACTOR_PARITY preview (vt_) is readable by id through the same route as a TARGET preview (pv_)", () => {
  it("POST previews REFACTOR_PARITY → 202 with a vt_ id; GET previews/{vt_} → 200, the same row; the list filtered by mode names it", async () => {
    const cell = await bootP3Cell({ actors: [A], flags: { FEATURE_AI_NATIVE_PREVIEW: "true" } });
    cells.push(cell);
    const session = await cell.openSession(A, "BUILD");
    const made = await cell.call(A, "POST", "/drafts", { origin: { kind: "TEMPLATE", template_id: "sma-regime-example@1.0.0" }, session_id: session, idempotency_key: cell.key("draft") });
    expect(made.status, made.body.slice(0, 300)).toBe(201);
    const draft = made.json<{ draft_id: string; head: { revision_id: string } }>();
    const template = (await cell.call(A, "GET", `/drafts/${draft.draft_id}/revisions/${draft.head.revision_id}`)).json<{ source_text: string }>().source_text;
    const save = async (expected: string, text: string) => {
      const written = await cell.call(A, "POST", `/drafts/${draft.draft_id}/revisions`, { expected_head_revision_id: expected, source_text: text, idempotency_key: cell.key("rev") });
      expect(written.status, written.body.slice(0, 300)).toBeLessThan(300);
      return written.json<{ revision: { revision_id: string } }>().revision.revision_id;
    };
    const parent = await save(draft.head.revision_id, `# a3 closing 3: parent\n${template}`);
    const head = await save(parent, `# a3 closing 3: comment-only refactor\n# a3 closing 3: parent\n${template}`);
    const bound = await cell.call(A, "POST", "/market-context/resolve", { source_kind: "FIXTURE", symbol: "BTCUSDT", timeframe: "1h",
      range: { start_inclusive_utc_ms: START, end_exclusive_utc_ms: END }, idempotency_key: cell.key("mkt") });
    expect(bound.status, bound.body.slice(0, 300)).toBeLessThan(300);
    const body = bound.json<{ binding?: { binding_ref: string }; binding_ref?: string }>();
    const binding = (body.binding ?? (body as { binding_ref: string })).binding_ref;
    await cell.pin(A, session, [{ ref_kind: "DRAFT", ref: draft.draft_id }, { ref_kind: "MARKET", ref: binding }]);
    const window = { cursor_from: `t:${START + 24 * H}`, max_bars: 48, lead_in_bars: 24 };
    const posted = await cell.call(A, "POST", "/previews", { draft_id: draft.draft_id, session_id: session, mode: "REFACTOR_PARITY",
      target: { kind: "WORKSPACE_REVISION", revision_id: head }, baseline_revision_id: parent, pins: PINS, baseline_pins: PINS, binding_ref: binding, window,
      idempotency_key: cell.key("parity") });
    expect(posted.status, posted.body.slice(0, 300)).toBe(202);
    const preview = posted.json<{ preview_id: string; mode: string }>();
    expect(preview.preview_id).toMatch(/^vt_[a-z2-7]{20}$/);
    expect(preview.mode).toBe("REFACTOR_PARITY");
    const read = await cell.call(A, "GET", `/previews/${preview.preview_id}`);
    expect(read.status, read.body.slice(0, 300)).toBe(200);
    expect(read.json<{ preview_id: string; mode: string }>()).toMatchObject({ preview_id: preview.preview_id, mode: "REFACTOR_PARITY" });
    expect(read.body, "the row names the head it compares").toContain(head);
    const listed = await cell.call(A, "GET", `/drafts/${draft.draft_id}/previews?mode=REFACTOR_PARITY`);
    expect(listed.status).toBe(200);
    expect(listed.json<{ items: Array<{ preview_id: string }> }>().items.map((item) => item.preview_id)).toContain(preview.preview_id);
    const unknown = await cell.call(A, "GET", "/previews/vt_aaaaaaaaaaaaaaaaaaaa");
    expect(unknown.status, "an unknown vt_ id is not readable, not malformed").toBe(404);
  });
});
