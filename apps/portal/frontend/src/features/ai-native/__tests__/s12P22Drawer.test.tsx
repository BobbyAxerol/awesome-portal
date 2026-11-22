/**
 * S12-P22 (found by QE-P22B-alpha-pin): a control that turns disabled while it
 * has focus leaves focus on the body, outside the Drawer's own key handler.
 * The dialog stays reachable: Esc closes it and Tab goes back into it.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Drawer } from "../shell/Drawer";

afterEach(cleanup);

function open() {
  const onClose = vi.fn();
  render(
    <div>
      <input aria-label="outside" />
      <Drawer label="Library" title="Library" onClose={onClose}>
        <button type="button">Pin to session</button>
      </Drawer>
    </div>,
  );
  return onClose;
}

const stranded = () => {
  (document.activeElement as HTMLElement).blur();
  expect(document.activeElement).toBe(document.body);
};

describe("S12-P22 · a Drawer whose focused control went away", () => {
  it("Esc still closes it", () => {
    const onClose = open();
    stranded();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Tab goes back into the dialog", () => {
    open();
    stranded();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
  });

  it("a key pressed with focus on another element is that element's own", () => {
    const onClose = open();
    screen.getByRole("textbox", { name: "outside", hidden: true }).focus();
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });
});
