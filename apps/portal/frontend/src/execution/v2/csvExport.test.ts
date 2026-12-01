import { afterEach, describe, expect, it, vi } from "vitest";
import { csvCell, downloadCsv, formatCsv } from "./csvExport";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("csvExport", () => {
  it("quotes commas, quotes, and newlines per RFC-4180 and neutralizes formula prefixes", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell('Carry, "A"')).toBe('"Carry, ""A"""');
    expect(csvCell("=CMD()")).toBe("'=CMD()");
    expect(csvCell("+1+1")).toBe("'+1+1");
    expect(csvCell("-0.12")).toBe("'-0.12");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
  });

  it("formats headers and rows with CRLF line endings", () => {
    const csv = formatCsv(["Alpha", "Health"], [["Carry A", "Ready"], ["Alpha, B", "=bad"]]);
    expect(csv).toBe('Alpha,Health\r\nCarry A,Ready\r\n"Alpha, B",\'=bad');
  });

  it("triggers a browser download and revokes the object URL", () => {
    const create = vi.fn(() => "blob:csv-test");
    const revoke = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    downloadCsv("fleet.csv", ["Alpha"], [["Carry A"]]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith("blob:csv-test");
  });
});
