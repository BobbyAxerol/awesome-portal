/**
 * S4-A1 · SourceEditor (shared with 03): textarea `Source` + mono gutter,
 * unsaved buffer indicator, Save with the CAS base, 409 head conflict keeps
 * the buffer and offers reload, registered bytes read-only.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SourceEditor, type SourceSaveOutcome } from "../screens/SourceEditor";
import { DR, S4_SOURCE_BASE, sha } from "./fixtures";

afterEach(cleanup);

const REV = { revision_id: DR(1), source_text: S4_SOURCE_BASE, source_digest: sha(S4_SOURCE_BASE) };

function textarea(): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name: "Source" }) as HTMLTextAreaElement;
}

describe("SourceEditor", () => {
  it("opens the exact bytes with a line gutter and a saved indicator; Save waits for an edit", () => {
    render(<SourceEditor revision={REV} mode="EDIT" onSave={vi.fn()} />);
    expect(textarea().value).toBe(S4_SOURCE_BASE);
    expect(textarea().name).toBe("Source");
    expect(document.querySelector(".an-src-gutter")?.textContent?.split("\n").length).toBe(S4_SOURCE_BASE.split("\n").length);
    expect(screen.getByText(`saved · ${DR(1)}`)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("nothing to save · buffer equals the revision")).toBeTruthy();
  });

  it("saves the buffer on the revision it was opened from (CAS base)", async () => {
    const onSave = vi.fn(async (): Promise<SourceSaveOutcome> => ({ kind: "SAVED", revisionId: DR(2) }));
    render(<SourceEditor revision={REV} mode="EDIT" onSave={onSave} />);
    fireEvent.change(textarea(), { target: { value: `${S4_SOURCE_BASE}# note\n` } });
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
    fireEvent.change(textarea(), { target: { value: edited } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(screen.getByRole("alert").textContent).toContain(`head moved · current ${DR(3)} · seq 3 · sha256:abababab… · your buffer is kept · nothing was overwritten`);
    expect(textarea().value).toBe(edited);
    /* The read model moves to dr3: the dirty buffer is still kept. */
    rerender(<SourceEditor revision={{ revision_id: DR(3), source_text: "other\n", source_digest: sha("other\n") }} mode="EDIT" onSave={onSave} onReloadHead={onReload} />);
    expect(textarea().value).toBe(edited);
    fireEvent.click(screen.getByRole("button", { name: `Reload ${DR(3)}` }));
    await waitFor(() => expect(textarea().value).toBe("other\n"));
  });

  it("shows registered bytes read-only with the banner and a child-draft branch", () => {
    const onBranch = vi.fn();
    render(<SourceEditor revision={REV} mode="READ_ONLY" onBranch={onBranch} />);
    expect(screen.getByText(/read-only · registered bytes · edits open a child draft/)).toBeTruthy();
    expect(textarea().readOnly).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Branch to edit" }));
    expect(onBranch).toHaveBeenCalledTimes(1);
  });

  it("says source UNBOUND when no revision is pinned", () => {
    render(<SourceEditor revision={null} mode="EDIT" />);
    expect(screen.getByText("source UNBOUND · no draft")).toBeTruthy();
  });
});
