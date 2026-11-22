/**
 * S4-A1 · DiffView (shared with 03): in-house LCS line diff, context 0,
 * `+n −m lines`, hunks reachable through native buttons, display only.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { DiffView, diffHunks, diffStats, diffStatsText, lineDiff } from "../screens/DiffView";
import { DR, PP, S4_SOURCE_BASE, S4_SOURCE_CANDIDATE } from "./fixtures";

afterEach(cleanup);

describe("lineDiff (LCS)", () => {
  it("keeps the common lines and marks only the changed ones", () => {
    const ops = lineDiff("a\nb\nc\n", "a\nB\nc\nd\n");
    expect(ops).not.toBeNull();
    expect(ops?.map((op) => `${op.kind}:${op.text}`)).toEqual(["KEEP:a", "DEL:b", "ADD:B", "KEEP:c", "ADD:d"]);
    expect(diffStats(ops ?? [])).toEqual({ added: 2, removed: 1 });
    expect(diffStatsText({ added: 2, removed: 1 })).toBe("+2 −1 lines");
  });

  it("groups changed lines into hunks with their first line on each side", () => {
    const hunks = diffHunks(lineDiff("a\nb\nc\nd\n", "a\nX\nc\nd\nY\n") ?? []);
    expect(hunks.map((hunk) => [hunk.aStart, hunk.bStart, hunk.removed, hunk.added])).toEqual([
      [2, 2, 1, 1],
      [5, 5, 0, 1],
    ]);
  });

  it("treats a trailing newline as the end of the last line and an empty side as no lines", () => {
    expect(lineDiff("", "a\n")?.map((op) => op.kind)).toEqual(["ADD"]);
    expect(lineDiff("a\n", "a")?.every((op) => op.kind === "KEEP")).toBe(true);
  });
});

describe("DiffView", () => {
  it("shows the candidate hunk with +n −m lines and both line numbers", () => {
    render(<DiffView before={S4_SOURCE_BASE} after={S4_SOURCE_CANDIDATE} beforeLabel={DR(1)} afterLabel={PP} />);
    const region = screen.getByRole("region", { name: "Source diff" });
    expect(within(region).getByText("+2 −1 lines")).toBeTruthy();
    expect(within(region).getByText(`${DR(1)} → ${PP}`)).toBeTruthy();
    expect(region.querySelectorAll('[data-diff-op="ADD"]').length).toBe(2);
    expect(region.querySelectorAll('[data-diff-op="DEL"]').length).toBe(1);
    expect([...region.querySelectorAll(".an-diff-row .t")].map((node) => node.textContent)).toContain("    vol_len = 24");
  });

  it("moves between hunks and folds one with native buttons", () => {
    render(<DiffView before={"a\nb\nc\nd\ne\n"} after={"A\nb\nc\nd\nE\n"} beforeLabel="dr_a" afterLabel="dr_b" />);
    const heads = screen.getAllByRole("button", { name: /^hunk / });
    expect(heads.length).toBe(2);
    expect(heads[0].getAttribute("aria-current")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "next hunk" }));
    expect(document.activeElement).toBe(heads[1]);
    expect(heads[1].getAttribute("aria-current")).toBe("true");
    fireEvent.click(heads[1]);
    expect(heads[1].getAttribute("aria-expanded")).toBe("false");
  });

  it("says when nothing differs, never an empty diff", () => {
    render(<DiffView before={"a\n"} after={"a\n"} beforeLabel="dr_a" afterLabel="dr_b" />);
    expect(screen.getByText("no line differs · dr_a and dr_b have the same lines")).toBeTruthy();
  });
});
