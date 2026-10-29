/**
 * S12-P9 (DX-337, code review #4 / #5 / #6) · the tab copy of an unsaved
 * source buffer, three edges the review found after DX-335 / DX-336.
 *
 * #4  02 mounts the editor READ_ONLY while the draft read is in flight
 *     (origin unknown), then flips to EDIT: the kept buffer must come back,
 *     not be removed by the clean read-only buffer.
 * #5  Save sends the buffer it holds; text typed while that save is in
 *     flight would be replaced by the saved head, so the editor is read-only
 *     until the save answers.
 * #6  Reload after a conflict is the user dropping their edits: the tab copy
 *     goes at once, so a remount before the head read returns does not bring
 *     them back.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SourceEditor } from "../screens/SourceEditor";
import { DFT, DR, S4_SOURCE_BASE, sha } from "./fixtures";

const HEAD = { revision_id: DR(2), source_text: S4_SOURCE_BASE, source_digest: sha(S4_SOURCE_BASE) };
const KEY = { actor: "usr_a", draftId: DFT };
const BUFFER_KEY = `ai-native:source-buffer:usr_a:${DFT}`;
const EDITED = `${S4_SOURCE_BASE}# my edit\n`;

function box(): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name: "Source" }) as HTMLTextAreaElement;
}

beforeEach(() => {
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
});

describe("S12-P9 · source buffer edges (DX-337)", () => {
  it("#4 a kept buffer survives the editor mounting READ_ONLY and flipping to EDIT once the draft read answers", () => {
    const first = render(<SourceEditor revision={HEAD} mode="EDIT" onSave={vi.fn()} bufferKey={KEY} />);
    fireEvent.change(box(), { target: { value: EDITED } });
    first.unmount();
    const view = render(<SourceEditor revision={HEAD} mode="READ_ONLY" onSave={vi.fn()} bufferKey={KEY} />);
    expect(box().value).toBe(S4_SOURCE_BASE); // read-only shows the saved bytes, never the local copy
    expect(window.sessionStorage.getItem(BUFFER_KEY)).not.toBeNull();
    view.rerender(<SourceEditor revision={HEAD} mode="EDIT" onSave={vi.fn()} bufferKey={KEY} />);
    expect(box().value).toBe(EDITED);
    expect(document.querySelector("[data-buffer-state]")?.getAttribute("data-buffer-state")).toBe("UNSAVED");
    expect(window.sessionStorage.getItem(BUFFER_KEY)).not.toBeNull();
  });

  it("#5 the buffer is read-only while a save is in flight, so nothing typed then is replaced by the saved head", async () => {
    let resolve: (value: { kind: "SAVED"; revisionId: string }) => void = () => undefined;
    const onSave = vi.fn(() => new Promise<{ kind: "SAVED"; revisionId: string }>((r) => (resolve = r)));
    render(<SourceEditor revision={HEAD} mode="EDIT" onSave={onSave} bufferKey={KEY} />);
    fireEvent.change(box(), { target: { value: EDITED } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(box().readOnly).toBe(true);
    await act(async () => resolve({ kind: "SAVED", revisionId: DR(3) }));
    expect(box().readOnly).toBe(false);
  });

  // S12-P9 (DX-338, recheck MEDIUM-1): the save answered, the head read has not landed yet.
  it("#5b text typed after the save answers but before the saved head is read stays in the buffer, on top of the saved head", async () => {
    const saved = { revision_id: DR(3), source_text: EDITED, source_digest: sha(EDITED) };
    const onSave = vi.fn(async () => ({ kind: "SAVED" as const, revisionId: DR(3) }));
    const view = render(<SourceEditor revision={HEAD} mode="EDIT" onSave={onSave} bufferKey={KEY} />);
    fireEvent.change(box(), { target: { value: EDITED } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    const later = `${EDITED}# typed while the head was read\n`;
    fireEvent.change(box(), { target: { value: later } });
    view.rerender(<SourceEditor revision={saved} mode="EDIT" onSave={onSave} bufferKey={KEY} />);
    expect(box().value).toBe(later);
    expect(document.querySelector("[data-buffer-state]")?.getAttribute("data-buffer-state")).toBe("UNSAVED");
    expect(JSON.parse(window.sessionStorage.getItem(BUFFER_KEY) ?? "null")).toMatchObject({ base: { revision_id: DR(3) }, text: later });
  });

  it("#6 Reload after a conflict drops the tab copy at once; a remount before the head read does not restore the dropped edits", async () => {
    const onSave = vi.fn(async () => ({ kind: "CONFLICT" as const, currentHeadRevisionId: DR(5), currentHeadSeq: 5, currentHeadDigest: sha("other") }));
    const onReloadHead = vi.fn();
    const first = render(<SourceEditor revision={HEAD} mode="EDIT" onSave={onSave} onReloadHead={onReloadHead} bufferKey={KEY} />);
    fireEvent.change(box(), { target: { value: EDITED } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    fireEvent.click(screen.getAllByRole("button", { name: `Reload ${DR(5)}` })[0]);
    expect(onReloadHead).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(BUFFER_KEY)).toBeNull();
    first.unmount();
    render(<SourceEditor revision={HEAD} mode="EDIT" onSave={onSave} bufferKey={KEY} />);
    expect(box().value).toBe(S4_SOURCE_BASE);
  });
});
