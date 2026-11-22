/**
 * A3-G F35 (DEFECTS D5): Back pressed before the Hub has written its own hash used to carry the Hub's
 * hash onto the route Back lands on. The browser moves the address first (popstate, then hashchange)
 * and React unmounts the Hub a moment later; any cursor write in between wrote `pathname + Hub hash`
 * with the *new* pathname. The cursor only ever writes the address it was mounted on.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { forgetObservedFolds, useEvidenceCursor } from "./evidenceCursor";

afterEach(() => {
  cleanup();
  forgetObservedFolds();
  window.history.replaceState(null, "", "/");
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <MemoryRouter initialEntries={["/research/quantbt/runs/rrun_a/hub"]}>
    <Routes>
      <Route path="/research/quantbt/runs/:runId/hub" element={children} />
    </Routes>
  </MemoryRouter>
);

describe("A3-G F35 · the Hub writes only its own address", () => {
  it("a hashchange that lands on another route does not get the Hub's hash", () => {
    window.history.replaceState(null, "", "/research/quantbt/runs/rrun_a/hub");
    const hub = renderHook(() => useEvidenceCursor(), { wrapper });
    expect(window.location.hash).toContain("stage=");
    act(() => {
      /* Back: the browser is already on the Library (no hash) before React unmounts the Hub. */
      window.history.replaceState(null, "", "/research/quantbt/runs?page=2");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(window.location.pathname).toBe("/research/quantbt/runs");
    expect(window.location.search).toBe("?page=2");
    expect(window.location.hash).toBe("");
    hub.unmount();
  });

  it("a late cursor change (data clamp, hand-off) after the address moved writes nothing", () => {
    window.history.replaceState(null, "", "/research/quantbt/runs/rrun_a/hub#stage=summary&fold=2");
    const hub = renderHook(() => useEvidenceCursor(), { wrapper });
    act(() => {
      window.history.replaceState(null, "", "/research/quantbt/runs");
      hub.result.current.update({ fold: 5 }, { replace: true });
    });
    expect(window.location.pathname).toBe("/research/quantbt/runs");
    expect(window.location.hash).toBe("");
    hub.unmount();
  });

  it("on its own address the Hub still writes, and a hand-edited hash still moves the cursor", () => {
    window.history.replaceState(null, "", "/research/quantbt/runs/rrun_a/hub#stage=summary&fold=2");
    const hub = renderHook(() => useEvidenceCursor(), { wrapper });
    act(() => hub.result.current.update({ fold: 3 }, { replace: true }));
    expect(window.location.hash).toContain("fold=3");
    act(() => {
      window.history.replaceState(null, "", "/research/quantbt/runs/rrun_a/hub#stage=summary&fold=4");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(hub.result.current.cursor.fold).toBe(4);
  });
});
