import { createHash } from "node:crypto";

import { history, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { EditorSelection, EditorState, type Transaction } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { bulkTransaction, checkedRange, eligibleBulkInput, MIN_BULK_CODE_UNITS, type InputFacts } from "../sourceInput/bulkInput";

const good: InputFacts = {
  isTrusted: true, cancelable: true, defaultPrevented: false,
  inputType: "insertText", data: "x".repeat(MIN_BULK_CODE_UNITS), isComposing: false,
};
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

describe("H5/S1 bulk input — pure semantics, not native browser qualification", () => {
  it("accepts exactly the trusted cancelable insertText threshold", () => {
    expect(eligibleBulkInput(good, false, true, false)).toBe(true);
    expect(eligibleBulkInput({ ...good, data: "😀".repeat(MIN_BULK_CODE_UNITS / 2) }, false, true, false)).toBe(true);
  });

  it.each<[string, Partial<InputFacts>]>([
    ["untrusted", { isTrusted: false }], ["noncancelable", { cancelable: false }],
    ["prevented", { defaultPrevented: true }], ["composition", { isComposing: true }],
    ["null data", { data: null }], ["small input", { data: "x".repeat(MIN_BULK_CODE_UNITS - 1) }],
    ["paste", { inputType: "insertFromPaste" }], ["composition commit", { inputType: "insertFromComposition" }],
    ["deletion", { inputType: "deleteContentBackward" }],
  ])("leaves %s to the ordinary library path", (_name, override) => {
    expect(eligibleBulkInput({ ...good, ...override }, false, true, false)).toBe(false);
  });

  it("refuses either lock and an already-active composition", () => {
    expect(eligibleBulkInput(good, true, true, false)).toBe(false);
    expect(eligibleBulkInput(good, false, false, false)).toBe(false);
    expect(eligibleBulkInput(good, false, true, true)).toBe(false);
  });

  it.each([[-1, 1], [0, 4], [2, 1], [NaN, 1], [0, Infinity], [0, 1.5]])("refuses invalid range %s..%s without clamping", (from, to) => {
    const state = EditorState.create({ doc: "abc" });
    expect(checkedRange(3, from, to)).toBe(false);
    expect(bulkTransaction(state, "x", from, to)).toBeNull();
    expect(state.doc.toString()).toBe("abc");
  });

  it("accepts empty/full boundary ranges, rejects an invalid length", () => {
    expect(checkedRange(0, 0, 0)).toBe(true);
    expect(checkedRange(3, 0, 3)).toBe(true);
    expect(checkedRange(-1, 0, 0)).toBe(false);
    expect(checkedRange(Infinity, 0, 0)).toBe(false);
  });

  it("keeps the complete 369388-byte synthetic fixture and caret, not just visible lines", () => {
    const original = [
      'ALPHA_CONTRACT = {"schema_version": "research.alpha-source.v1", "version": "1.1.0"}',
      "", "def generate_signals(context):", '    close = context["history"]["close"]',
      "    known = close[:-1]", "    slow = 48", "    vol_len = 24", '    return {"signal_notional": 0.0}', "",
    ].join("\n");
    const bulk = original + "\n" + Array.from({ length: 2452 }, (_, i) =>
      `# H5 unsaved fixture line ${i} · long_identifier_${"x".repeat(100)}`).join("\n");
    const next = bulkTransaction(EditorState.create({ doc: "seed" }), bulk, 0, 4)!.state;
    expect(Buffer.byteLength(bulk)).toBe(369388);
    expect(hash(next.doc.toString())).toBe("090644a04cdb4d9c6c2f01af9a87e716b356903b0f33c907cbb0fad05489630c");
    expect(next.doc.lines).toBe(2461);
    expect(next.selection.main.head).toBe(next.doc.length);
  });

  it("cannot construct an edit for a readonly state", () => {
    const state = EditorState.create({ doc: "seed", extensions: EditorState.readOnly.of(true) });
    expect(bulkTransaction(state, good.data!, 0, 4)).toBeNull();
  });

  it("preserves Unicode, combining, bidi, untouched prefix/suffix and backward selection", () => {
    const state = EditorState.create({ doc: "abcdef", selection: EditorSelection.single(5, 1) });
    const value = "Việt e\u0301 😀 עברית\n";
    const next = bulkTransaction(state, value, 1, 5)!.state;
    expect(next.doc.toString()).toBe(`a${value}f`);
    expect(next.selection.main.head).toBe(1 + value.length);
  });

  it("isolates one bulk operation from prior typing for real library undo/redo", () => {
    let state = EditorState.create({ doc: "seed", extensions: history() });
    state = state.update({ changes: { from: 4, insert: "!" }, userEvent: "input.type" }).state;
    state = bulkTransaction(state, good.data!, 0, 5)!.state;
    expect(undoDepth(state)).toBe(2);
    const target = { get state() { return state; }, dispatch(tr: Transaction) { state = tr.state; } };
    expect(undo(target)).toBe(true);
    expect(state.doc.toString()).toBe("seed!");
    expect(redoDepth(state)).toBe(1);
    expect(redo(target)).toBe(true);
    expect(state.doc.toString()).toBe(good.data);
  });

  it.each(["a\nb\n", "a\r\nb\r\n", "a\r\nb\rc\n", "\n", ""])("normalizes editable display like textarea without dropping trailing lines: %j", (raw) => {
    const next = bulkTransaction(EditorState.create({ doc: "seed" }), raw, 0, 4)!.state;
    expect(next.doc.toString()).toBe(raw.replace(/\r\n?|\n/g, "\n"));
  });

  it("respects an explicit library line separator without claiming raw mixed-byte reconstruction", () => {
    const state = EditorState.create({ doc: "seed", extensions: EditorState.lineSeparator.of("\r\n") });
    expect(bulkTransaction(state, "a\r\nb\r\n", 0, 4)!.state.sliceDoc()).toBe("a\r\nb\r\n");
  });
});
