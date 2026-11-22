import { StrictMode, useState } from "react";

import { redo, undo, undoDepth } from "@codemirror/commands";
import { EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SourceInput } from "../sourceInput/SourceInput";

afterEach(cleanup);

/** Public view lookup for UNIT transactions, not browser input/performance evidence. */
function view(label = "Source") {
  const found = EditorView.findFromDOM(screen.getByRole("textbox", { name: label }));
  if (!found) throw new Error("Mounted SourceInput view missing");
  return found;
}

function edit(target: EditorView, text: string) {
  act(() => target.dispatch({
    changes: { from: 0, to: target.state.doc.length, insert: text },
    annotations: Transaction.userEvent.of("input.type"),
  }));
}

describe("H5/S1 SourceInput — React/model boundary only", () => {
  it("mounts one public editor, exposes its complete document and emits nothing", () => {
    const onChange = vi.fn();
    const { container, rerender } = render(<SourceInput value={"a\nb\n"} onChange={onChange} />);
    const first = view();
    expect(first.state.doc.toString()).toBe("a\nb\n");
    expect(container.querySelectorAll(".cm-editor")).toHaveLength(1);
    expect(container.querySelector("textarea")).toBeNull();
    rerender(<SourceInput value={"a\nb\n"} onChange={onChange} />);
    expect(view()).toBe(first);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("serializes only document changes, never a selection-only transaction", () => {
    const onChange = vi.fn();
    render(<SourceInput value="abcdef" onChange={onChange} />);
    const target = view();
    const serialize = vi.spyOn(target.state.doc, "toString");
    act(() => target.dispatch({ selection: EditorSelection.single(5, 1) }));
    expect(serialize).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    edit(target, "changed\n");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("changed\n");
  });

  it("uses the latest callback without remounting", () => {
    const old = vi.fn(), next = vi.fn();
    const { rerender } = render(<SourceInput value="seed" onChange={old} />);
    const first = view();
    rerender(<SourceInput value="seed" onChange={next} />);
    edit(first, "new");
    expect(view()).toBe(first);
    expect(old).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledExactlyOnceWith("new");
  });

  it("preserves the same view, backward selection and undo across the parent's echo", () => {
    function Echo() {
      const [value, setValue] = useState("seed");
      return <SourceInput value={value} onChange={setValue} />;
    }
    render(<Echo />);
    const first = view();
    edit(first, "Việt 😀");
    act(() => first.dispatch({ selection: EditorSelection.single(6, 1) }));
    expect(view()).toBe(first);
    expect(first.state.selection.main.anchor).toBe(6);
    expect(first.state.selection.main.head).toBe(1);
    expect(undoDepth(first.state)).toBe(1);
    act(() => { expect(undo(first)).toBe(true); });
    expect(first.state.doc.toString()).toBe("seed");
    act(() => { expect(redo(first)).toBe(true); });
    expect(first.state.doc.toString()).toBe("Việt 😀");
  });

  it("keeps history/caret on mode flips, including a saving-style lock", () => {
    const onChange = vi.fn();
    const { rerender } = render(<SourceInput value="seed" onChange={onChange} />);
    const first = view();
    edit(first, "seed!");
    act(() => first.dispatch({ selection: { anchor: 2 } }));
    rerender(<SourceInput value="seed!" readOnly onChange={onChange} />);
    expect(view()).toBe(first);
    expect(first.state.readOnly).toBe(true);
    expect(first.state.facet(EditorView.editable)).toBe(false);
    expect(first.contentDOM.getAttribute("contenteditable")).toBe("false");
    expect(undoDepth(first.state)).toBe(1);
    expect(first.state.selection.main.head).toBe(2);
    rerender(<SourceInput value="seed!" onChange={onChange} />);
    expect(first.state.readOnly).toBe(false);
    expect(first.state.facet(EditorView.editable)).toBe(true);
    expect(first.state.selection.main.head).toBe(2);
    expect(undoDepth(first.state)).toBe(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("locks both facets, retains focus and does not bind Tab or Shift-Tab", () => {
    const onChange = vi.fn();
    render(<SourceInput value="registered" readOnly onChange={onChange} />);
    const target = view();
    expect(target.state.facet(EditorState.readOnly)).toBe(true);
    expect(target.state.facet(EditorView.editable)).toBe(false);
    expect(target.contentDOM.getAttribute("aria-readonly")).toBe("true");
    act(() => target.focus());
    expect(document.activeElement).toBe(target.contentDOM);
    expect(target.contentDOM.tabIndex).toBe(0);
    expect(target.state.facet(keymap).flat().some((binding) => /(^|-)Tab$/.test(binding.key ?? ""))).toBe(false);
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    fireEvent(target.contentDOM, tab);
    expect(tab.defaultPrevented).toBe(false);
    expect(target.state.doc.toString()).toBe("registered");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("updates custom accessible names/descriptions without replacing the view", () => {
    const onChange = vi.fn();
    const { rerender } = render(<SourceInput value="source" onChange={onChange} />);
    const first = view();
    rerender(<SourceInput value="source" onChange={onChange} label="Source of v2" describedBy="source-status" readOnly />);
    expect(view("Source of v2")).toBe(first);
    expect(first.contentDOM.getAttribute("aria-describedby")).toBe("source-status");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("adopts controlled external text silently; explicit reset clears history even for equal bytes", () => {
    const onChange = vi.fn();
    const { rerender } = render(<SourceInput value="seed" onChange={onChange} resetKey="initial" />);
    const first = view();
    edit(first, "local");
    onChange.mockClear();
    rerender(<SourceInput value={"server\r\n"} onChange={onChange} resetKey="reload-1" readOnly />);
    expect(view()).toBe(first);
    expect(first.state.doc.toString()).toBe("server\n");
    expect(undoDepth(first.state)).toBe(0);
    expect(first.state.readOnly).toBe(true);
    expect(first.state.facet(EditorView.editable)).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    rerender(<SourceInput value={"server\r\n"} onChange={onChange} resetKey="reload-1" />);
    edit(first, "server!");
    expect(undoDepth(first.state)).toBe(1);
    onChange.mockClear();
    rerender(<SourceInput value="server!" onChange={onChange} resetKey="reload-2" />);
    expect(undoDepth(first.state)).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not emit an external replacement when reset intent is unchanged", () => {
    const onChange = vi.fn();
    const { rerender } = render(<SourceInput value="seed" onChange={onChange} />);
    const first = view();
    rerender(<SourceInput value="parent replacement" onChange={onChange} />);
    expect(view()).toBe(first);
    expect(first.state.doc.toString()).toBe("parent replacement");
    expect(onChange).not.toHaveBeenCalled();
    expect(undoDepth(first.state)).toBe(0);
  });

  it.each(["a\nb\n", "a\r\nb\r\n", "a\r\nb\rc\n", "\n", ""])("retains parent raw bytes and only emits editable LF after a user edit: %j", (raw) => {
    const onChange = vi.fn();
    const { rerender } = render(<SourceInput value={raw} onChange={onChange} />);
    const target = view();
    const normalized = raw.replace(/\r\n?|\n/g, "\n");
    expect(target.state.doc.toString()).toBe(normalized);
    expect(onChange).not.toHaveBeenCalled();
    rerender(<SourceInput value={raw} onChange={onChange} readOnly />);
    expect(onChange).not.toHaveBeenCalled();
    rerender(<SourceInput value={raw} onChange={onChange} />);
    act(() => target.dispatch({ changes: { from: target.state.doc.length, insert: "!" }, userEvent: "input.type" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(normalized + "!");
  });

  it("destroys the view on unmount and balances StrictMode's setup/cleanup", () => {
    const destroy = vi.spyOn(EditorView.prototype, "destroy");
    const { container, unmount } = render(<StrictMode><SourceInput value="seed" onChange={vi.fn()} /></StrictMode>);
    expect(container.querySelectorAll(".cm-editor")).toHaveLength(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    unmount();
    expect(destroy).toHaveBeenCalledTimes(2);
    expect(container.querySelector(".cm-editor")).toBeNull();
  });
});
