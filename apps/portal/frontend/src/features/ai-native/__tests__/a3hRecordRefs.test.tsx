/**
 * A3-H · C1 (A3 §8.5): the profile read receipt names the records the agent was given, what it was not given and the coverage limit.
 *
 *  - the card stays compact: a count row, a coverage row, and the ids behind a disclosure;
 *  - each id opens 05 Read results of this session with that record in focus (05 re-reads the profile with the reader's access);
 *  - a cut read says so (not delivered, beyond the page), never "complete" and never a count from nothing;
 *  - a receipt without `record_refs` (every other read, older events) draws no records row at all.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import type { AiNativeReadReceipt } from "../api/types";
import { AI_NATIVE_ROOT, readResultsPath } from "../routes";
import { ReceiptCard } from "../screens/ReceiptCard";
import type { ReceiptEntry } from "../state/conversation";
import { SID } from "./fixtures";

afterEach(cleanup);

const O1 = "obs_aaaaaaaaaaaaaaaaaaaa";
const O2 = "obs_bbbbbbbbbbbbbbbbbbbb";
const A1 = "asm_aaaaaaaaaaaaaaaaaaaa";

function Arrived() {
  const location = useLocation();
  return <div data-testid="arrived" data-state={JSON.stringify(location.state ?? null)}>{location.pathname}</div>;
}

function mount(receipt: Partial<AiNativeReadReceipt>) {
  const entry = {
    key: "receipt:t/tc", toolCallId: "tc_1", toolName: "profiles.read", outcome: "SUCCEEDED", sequence: 4, atUtcMs: 1760000000000, taskId: null, turnId: null,
    receipt: { kind: "READ_RECEIPT", operation_id: "aiNativeProfileGetV1", group: "workspace_profile", source_kind: "REAL", ref: { alpha_id: "alpha_a" },
      read_at_utc_ms: 1760000000000, complete: true, continuation: null, truncated: false, ...receipt },
  } as unknown as ReceiptEntry;
  return render(
    <MemoryRouter initialEntries={[`${AI_NATIVE_ROOT}/s/${SID}`]}>
      <Routes>
        <Route path={`${AI_NATIVE_ROOT}/s/:sessionId`} element={<ReceiptCard entry={entry} />} />
        <Route path="*" element={<Arrived />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("A3-H C1 · record refs on the profile receipt", () => {
  it("counts what the model read and opens each record in 05 with this session and the record in focus", () => {
    mount({ row_count: 3, record_refs: { items: [
      { record_id: O1, kind: "OBSERVATION", delivery: "BODY" },
      { record_id: O2, kind: "OBSERVATION", delivery: "TOMBSTONE" },
      { record_id: A1, kind: "ASSESSMENT", delivery: "BODY" }], page_limit: 50, beyond_page: [], complete: true } });
    const card = document.querySelector("[data-receipt-records]")!;
    expect(card.textContent).toContain("2 read · 1 retracted (id only)");
    expect(document.querySelector("[data-receipt-coverage]")!.textContent).toContain("the whole page · at most 50 per kind");
    const rows = [...document.querySelectorAll("[data-receipt-record]")].map((row) => `${row.getAttribute("data-receipt-record")} ${row.getAttribute("data-delivery")}`);
    expect(rows).toEqual([`${O1} BODY`, `${O2} TOMBSTONE`, `${A1} BODY`]);
    const open = screen.getByRole("link", { name: `open ${O2} in Read results` });
    expect(open.getAttribute("href")).toBe(readResultsPath(SID));
    fireEvent.click(open);
    expect(screen.getByTestId("arrived").textContent).toBe(readResultsPath(SID));
    expect(JSON.parse(screen.getByTestId("arrived").getAttribute("data-state")!)).toEqual({ read_focus: O2 });
  });

  it("a cut read names what was not delivered and what lies beyond the page; nothing reads complete", () => {
    mount({ complete: false, truncated: true, row_count: 0, record_refs: { items: [{ record_id: O1, kind: "OBSERVATION", delivery: "NOT_DELIVERED" }],
      page_limit: 50, beyond_page: ["OBSERVATION"], complete: false } });
    expect(document.querySelector("[data-receipt-records]")!.textContent).toContain("0 read · 1 not delivered (tool budget)");
    const coverage = document.querySelector("[data-receipt-coverage]")!;
    expect(coverage.textContent).toContain("more OBSERVATION records than one page (50) · not read");
    expect(coverage.querySelector(".v.absent")).not.toBeNull();
    expect(document.querySelector(`[data-receipt-record="${O1}"]`)!.textContent).toContain("not delivered");
  });

  it("research.diagnose cites ids only; a receipt with no record_refs draws no records row", () => {
    mount({ row_count: 1, record_refs: { items: [{ record_id: A1, kind: "ASSESSMENT", delivery: "ID_ONLY" }], page_limit: 50, beyond_page: [], complete: true } });
    expect(document.querySelector("[data-receipt-records]")!.textContent).toContain("1 cited (id only)");
    cleanup();
    mount({ row_count: 2 });
    expect(document.querySelector("[data-receipt-records]")).toBeNull();
    expect(document.querySelector("[data-receipt-coverage]")).toBeNull();
  });
});
