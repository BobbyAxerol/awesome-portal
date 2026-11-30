/**
 * A3-G B3: an ALPHA_VERSION pin opens Attempt Lineage once the server's registered pages pair it with its alpha.
 * The alpha is read (the next page, then the next), never guessed; past the bound, or with no page left, the row says so.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LibraryButton, VERSION_ALPHA_NOT_READ } from "../shell/LibraryDialog";

const pages = vi.hoisted(() => ({ first: [] as unknown[], firstCursor: null as string | null, later: [] as { entries: unknown[]; next: string | null }[], calls: 0 }));
vi.mock("../state/drafts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/drafts")>()),
  useAuthoringSources: () => ({
    data: { body: { workspace_id: "ws1", etag: "e1", registered: { availability: "AVAILABLE", entries: pages.first, next_cursor: pages.firstCursor, total: null, absence: null } } },
    error: null,
  }),
}));
vi.mock("../api/draftsClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/draftsClient")>();
  return {
    ...actual,
    draftsApi: {
      ...actual.draftsApi,
      sources: vi.fn(async () => {
        const page = pages.later[pages.calls++]!;
        return { etag: `p${pages.calls}`, body: { workspace_id: "ws1", registered: { availability: "AVAILABLE", entries: page.entries, next_cursor: page.next, total: null, absence: null } } };
      }),
    },
  };
});

afterEach(() => {
  cleanup();
  pages.first = [];
  pages.firstCursor = null;
  pages.later = [];
  pages.calls = 0;
});

const open = () => {
  render(
    <MemoryRouter>
      <LibraryButton label="Indicators" pins={[{ ref_kind: "ALPHA_VERSION", ref: "av_far" }]} sessionId="ses_a3g" />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  return screen.getByRole("dialog");
};

describe("A3-G B3 · a version pin's alpha is read, not guessed", () => {
  it("reads the next registered page until it names the version, then links Attempt Lineage", async () => {
    pages.first = [{ alpha_id: "alpha_near", alpha_version_id: "av_near" }];
    pages.firstCursor = "c1";
    pages.later = [
      { entries: [{ alpha_id: "alpha_mid", alpha_version_id: "av_mid" }], next: "c2" },
      { entries: [{ alpha_id: "alpha_far", alpha_version_id: "av_far" }], next: "c3" },
    ];
    const dialog = open();
    await waitFor(() => expect(dialog.querySelector('[data-library-open-alpha="av_far"]')?.getAttribute("href")).toBe("/research/quantbt/alphas/alpha_far/lineage?av=av_far"));
    expect(pages.calls).toBe(2);
    expect(dialog.querySelector("[data-library-version-unresolved]")).toBeNull();
  });

  it("with no page left the row links nowhere and says why", async () => {
    pages.first = [{ alpha_id: "alpha_near", alpha_version_id: "av_near" }];
    const dialog = open();
    const word = dialog.querySelector('[data-library-version-unresolved="av_far"]');
    expect(word?.textContent).toBe("alpha not read");
    expect(word?.getAttribute("title")).toBe(VERSION_ALPHA_NOT_READ);
    expect(dialog.querySelector('[data-library-open-alpha="av_far"]')).toBeNull();
    expect(pages.calls).toBe(0);
  });
});
