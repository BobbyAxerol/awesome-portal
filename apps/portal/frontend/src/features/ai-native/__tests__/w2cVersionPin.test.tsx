/**
 * A3-W2C B3: a version pin the server confirmed carries its alpha (`alpha_id`), so the Library links Attempt Lineage
 * at once, past any page bound, without reading a registered page; a pin without one keeps A3-G's bounded page read
 * and its stated absence.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ContextRef } from "../api/types";
import { LibraryButton, VERSION_ALPHA_NOT_READ } from "../shell/LibraryDialog";

const pages = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../state/drafts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/drafts")>()),
  useAuthoringSources: () => ({
    /* A first page that does not name the version and says more pages exist. */
    data: { body: { etag: "e1", registered: { availability: "AVAILABLE", entries: [{ alpha_id: "alpha-near", alpha_version_id: "av_near" }], next_cursor: "c1", total: null, absence: null } } },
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
        pages.calls += 1;
        return { etag: `p${pages.calls}`, body: { registered: { availability: "AVAILABLE", entries: [], next_cursor: null, total: null, absence: null } } };
      }),
    },
  };
});

afterEach(() => {
  cleanup();
  pages.calls = 0;
});

const open = (pins: ContextRef[]) => {
  render(
    <MemoryRouter>
      <LibraryButton label="Indicators" pins={pins} sessionId="ses_w2c" />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  return screen.getByRole("dialog");
};

describe("A3-W2C B3 · a confirmed version pin links its alpha", () => {
  it("links Attempt Lineage from the pin's own alpha and reads no registered page", async () => {
    const dialog = open([{ ref_kind: "ALPHA_VERSION", ref: "av_far", alpha_id: "alpha-far" }]);
    expect(dialog.querySelector('[data-library-open-alpha="av_far"]')?.getAttribute("href")).toBe("/research/quantbt/alphas/alpha-far/lineage?av=av_far");
    expect(dialog.querySelector('[data-library-version-alpha="alpha-far"]')?.textContent).toBe("alpha alpha-far");
    expect(dialog.querySelector("[data-library-version-unresolved]")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pages.calls).toBe(0);
  });

  it("a pin without a confirmed alpha still reads the pages and, with none naming it, says why it links nowhere", async () => {
    const dialog = open([{ ref_kind: "ALPHA_VERSION", ref: "av_far" }]);
    await waitFor(() => expect(pages.calls).toBe(1));
    await waitFor(() => expect(dialog.querySelector('[data-library-version-unresolved="av_far"]')?.textContent).toBe("alpha not read"));
    expect(dialog.querySelector('[data-library-version-unresolved="av_far"]')?.getAttribute("title")).toBe(VERSION_ALPHA_NOT_READ);
    expect(dialog.querySelector('[data-library-open-alpha="av_far"]')).toBeNull();
    expect(dialog.querySelector("[data-library-version-alpha]")).toBeNull();
  });
});
