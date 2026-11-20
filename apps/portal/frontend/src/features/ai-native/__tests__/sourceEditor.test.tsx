/**
 * SourceEditor (shared with 03): accessible source input + viewport gutter,
 * unsaved buffer indicator, Save with the CAS base, 409 head conflict keeps
 * the buffer and offers reload, registered bytes read-only.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { redo, undo, undoDepth } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SourceEditor, type SourceSaveOutcome } from "../screens/SourceEditor";
import { DR, S4_SOURCE_BASE, sha } from "./fixtures";
import { changeSource, sourceReadOnly, sourceText, sourceView } from "./sourceEditorTestUtils";

afterEach(cleanup);

const REV = { revision_id: DR(1), source_text: S4_SOURCE_BASE, source_digest: sha(S4_SOURCE_BASE) };

function textbox(): HTMLElement {
  return screen.getByRole("textbox", { name: "Source" });
}

describe("SourceEditor", () => {
  it("opens the exact bytes with a line gutter and a saved indicator; Save waits for an edit", () => {
    render(<SourceEditor revision={REV} mode="EDIT" onSave={vi.fn()} />);
    expect(sourceText(textbox())).toBe(S4_SOURCE_BASE);
    expect(textbox().getAttribute("aria-label")).toBe("Source");
    expect(sourceView(textbox()).state.doc.lines).toBe(S4_SOURCE_BASE.split("\n").length);
    expect(document.querySelector(".cm-lineNumbers")).not.toBeNull();
    expect(screen.getByText(`saved · ${DR(1)}`)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("nothing to save · buffer equals the revision")).toBeTruthy();
  });

  it("saves the buffer on the revision it was opened from (CAS base)", async () => {
    const onSave = vi.fn(async (): Promise<SourceSaveOutcome> => ({ kind: "SAVED", revisionId: DR(2) }));
    render(<SourceEditor revision={REV} mode="EDIT" onSave={onSave} />);
    changeSource(textbox(), `${S4_SOURCE_BASE}# note\n`);
    expect(screen.getByText("unsaved · local buffer")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(`${S4_SOURCE_BASE}# note\n`, DR(1));
  });

  it("keeps the buffer on a head conflict, names the current head and reloads only on the user's click", async () => {
    const onSave = vi.fn(async (): Promise<SourceSaveOutcome> => ({ kind: "CONFLICT", currentHeadRevisionId: DR(3), currentHeadSeq: 3, currentHeadDigest: `sha256:${"ab".repeat(32)}` }));
    const onReload = vi.fn();
    const { rerender } = render(<SourceEditor revision={REV} mode="EDIT" onSave={onSave} onReloadHead={onReload} />);
    const edited = `${S4_SOURCE_BASE}# mine\n`;
    changeSource(textbox(), edited);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(screen.getByRole("alert").textContent).toContain(`head moved · current ${DR(3)} · seq 3 · sha256:abababab… · your buffer is kept · nothing was overwritten`);
    expect(sourceText(textbox())).toBe(edited);
    /* The read model moves to dr3: the dirty buffer is still kept. */
    rerender(<SourceEditor revision={{ revision_id: DR(3), source_text: "other\n", source_digest: sha("other\n") }} mode="EDIT" onSave={onSave} onReloadHead={onReload} />);
    expect(sourceText(textbox())).toBe(edited);
    fireEvent.click(screen.getByRole("button", { name: `Reload ${DR(3)}` }));
    await waitFor(() => expect(sourceText(textbox())).toBe("other\n"));
  });

  it("shows registered bytes read-only with the banner and a child-draft branch", () => {
    const onBranch = vi.fn();
    render(<SourceEditor revision={REV} mode="READ_ONLY" onBranch={onBranch} />);
    expect(screen.getByText(/read-only · registered bytes · edits open a child draft/)).toBeTruthy();
    expect(sourceReadOnly(textbox())).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Branch to edit" }));
    expect(onBranch).toHaveBeenCalledTimes(1);
  });

  it("says source UNBOUND when no revision is pinned", () => {
    render(<SourceEditor revision={null} mode="EDIT" />);
    expect(screen.getByText("source UNBOUND · no draft")).toBeTruthy();
  });
});

describe("H5/S2 SourceEditor — adoption/history and raw-source boundary", () => {
  it("preserves view, selection and undo when Save acknowledgement advances the CAS base", async () => {
    const changed = `${S4_SOURCE_BASE}# edit\n`;
    const onSave = vi.fn(async (): Promise<SourceSaveOutcome> => ({ kind: "SAVED", revisionId: DR(2) }));
    const rendered = render(<SourceEditor revision={REV} mode="EDIT" onSave={onSave} />);
    const input = sourceView(textbox());
    changeSource(textbox(), changed);
    act(() => input.dispatch({ selection: EditorSelection.single(8, 2) }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    rendered.rerender(<SourceEditor revision={{ revision_id: DR(2), source_text: changed, source_digest: sha(changed) }} mode="EDIT" onSave={onSave} />);
    expect(sourceView(textbox())).toBe(input);
    expect(input.state.selection.main.anchor).toBe(8);
    expect(input.state.selection.main.head).toBe(2);
    expect(undoDepth(input.state)).toBe(1);
    expect(screen.getByText(`saved · ${DR(2)}`)).toBeTruthy();
    act(() => { expect(undo(input)).toBe(true); });
    expect(sourceText(textbox())).toBe(S4_SOURCE_BASE);
    act(() => { expect(redo(input)).toBe(true); });
    expect(sourceText(textbox())).toBe(changed);
    expect(onSave).toHaveBeenCalledExactlyOnceWith(changed, DR(1));
  });

  it("keeps newer typing and undo history when the saved head arrives late", async () => {
    const savedText = `${S4_SOURCE_BASE}# saved\n`;
    const laterText = `${savedText}# later\n`;
    const onSave = vi.fn(async (): Promise<SourceSaveOutcome> => ({ kind: "SAVED", revisionId: DR(2) }));
    const rendered = render(<SourceEditor revision={REV} mode="EDIT" onSave={onSave} />);
    changeSource(textbox(), savedText);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    changeSource(textbox(), laterText);
    const input = sourceView(textbox());
    const depth = undoDepth(input.state);
    rendered.rerender(<SourceEditor revision={{ revision_id: DR(2), source_text: savedText, source_digest: sha(savedText) }} mode="EDIT" onSave={onSave} />);
    expect(sourceText(textbox())).toBe(laterText);
    expect(undoDepth(input.state)).toBe(depth);
    expect(undoDepth(input.state)).toBeGreaterThan(0);
    expect(document.querySelector("[data-source-base]")?.textContent).toContain(DR(2));
    expect(document.querySelector("[data-buffer-state]")?.getAttribute("data-buffer-state")).toBe("UNSAVED");
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("external adoption discards old undo history even when the adopted head has equal text", () => {
    const rendered = render(<SourceEditor revision={REV} mode="EDIT" onSave={vi.fn()} />);
    changeSource(textbox(), "different\n");
    changeSource(textbox(), S4_SOURCE_BASE);
    const input = sourceView(textbox());
    expect(undoDepth(input.state)).toBeGreaterThan(0);
    const next = { ...REV, revision_id: DR(3) };
    // An independently adopted head with equal bytes is still a new document.
    rendered.rerender(<SourceEditor revision={next} mode="EDIT" onSave={vi.fn()} />);
    expect(sourceText(textbox())).toBe(S4_SOURCE_BASE);
    expect(undoDepth(input.state)).toBe(0);
    act(() => { expect(undo(input)).toBe(false); });
  });

  it("conflict Reload adopts the server head and cannot undo back to discarded edits", async () => {
    const onSave = vi.fn(async (): Promise<SourceSaveOutcome> => ({ kind: "CONFLICT", currentHeadRevisionId: DR(3), currentHeadSeq: 3, currentHeadDigest: sha("remote\n") }));
    const onReloadHead = vi.fn();
    const rendered = render(<SourceEditor revision={REV} mode="EDIT" onSave={onSave} onReloadHead={onReloadHead} />);
    changeSource(textbox(), "discarded edit\n");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    fireEvent.click(screen.getByRole("button", { name: `Reload ${DR(3)}` }));
    expect(onReloadHead).toHaveBeenCalledTimes(1);
    rendered.rerender(<SourceEditor revision={{ revision_id: DR(3), source_text: "remote\n", source_digest: sha("remote\n") }} mode="EDIT" onSave={onSave} />);
    const input = sourceView(textbox());
    expect(sourceText(textbox())).toBe("remote\n");
    expect(undoDepth(input.state)).toBe(0);
    act(() => { expect(undo(input)).toBe(false); });
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("same-head mode changes preserve history while both read-only locks are applied", () => {
    const rendered = render(<SourceEditor revision={REV} mode="EDIT" onSave={vi.fn()} />);
    changeSource(textbox(), "local\n");
    const input = sourceView(textbox());
    rendered.rerender(<SourceEditor revision={REV} mode="READ_ONLY" />);
    expect(sourceReadOnly(textbox())).toBe(true);
    expect(textbox().getAttribute("contenteditable")).toBe("false");
    expect(() => changeSource(textbox(), "forbidden")).toThrow("source is locked");
    expect(undoDepth(input.state)).toBe(1);
    rendered.rerender(<SourceEditor revision={REV} mode="EDIT" onSave={vi.fn()} />);
    expect(sourceView(textbox())).toBe(input);
    expect(sourceReadOnly(textbox())).toBe(false);
    expect(sourceText(textbox())).toBe("local\n");
    expect(undoDepth(input.state)).toBe(1);
  });

  it.each(["a\r\nb\r\n", "a\rb\n", "a\r\nb\rc\n"])("raw bytes remain clean until a genuine edit: %j", async (raw) => {
    const onSave = vi.fn(async (): Promise<SourceSaveOutcome> => ({ kind: "SAVED", revisionId: DR(2) }));
    const rawRevision = { ...REV, source_text: raw, source_digest: sha(raw) };
    render(<SourceEditor revision={rawRevision} mode="EDIT" onSave={onSave} />);
    const normalized = raw.replace(/\r\n?|\n/g, "\n");
    expect(sourceText(textbox())).toBe(normalized);
    expect(screen.getByText(`${normalized.split("\n").length} lines`)).toBeTruthy();
    expect(document.querySelector("[data-buffer-state]")?.getAttribute("data-buffer-state")).toBe("SAVED");
    expect(onSave).not.toHaveBeenCalled();
    changeSource(textbox(), `${normalized}# edit\n`);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(`${normalized}# edit\n`, DR(1));
    expect(rawRevision.source_text).toBe(raw);
    expect(rawRevision.source_digest).toBe(sha(raw));
  });
});
