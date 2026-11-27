/**
 * The blotter prints exact decimals losslessly: every significant digit, no insignificant trailing zeros, thousands grouped.
 * The exact source string stays in the title; the CSV export keeps the raw source text.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { readProfileEnvelope } from "../../../api/profileRead";
import { loadCanonical } from "../../testkit/loadCanonical";
import type { Draft } from "../../testkit/matrix";
import { ExactText } from "./OrderDetail";
import { COLUMNS, blotterCsv, readBlotter, readExact, trimExact, type BlotterOrder } from "./blotterModel";

afterEach(cleanup);

describe("trimExact", () => {
  it.each([
    ["2.000000000000000000", "2"],
    ["58312.900000000000000000", "58,312.9"],
    ["0.001230000", "0.00123"],
    ["0.000", "0"],
    ["0", "0"],
    ["-1234.500", "-1,234.5"],
    ["-0.000000000000000001", "-0.000000000000000001"],
    ["1234567", "1,234,567"],
    ["100", "100"],
    ["100.000", "100"],
    // more than 18 significant digits: nothing is rounded
    ["123456789012345678.123456789012345678900", "123,456,789,012,345,678.1234567890123456789"],
    ["9007199254740993.0000000001", "9,007,199,254,740,993.0000000001"],
  ])("%s -> %s", (raw, shown) => expect(trimExact(raw)).toBe(shown));

  it("returns a non-decimal text as it is, never an invented number", () => {
    for (const raw of ["0E-18", "1e-5", "NaN", ""]) expect(trimExact(raw)).toBe(raw);
  });
});

describe("blotter cells", () => {
  const canonical = loadCanonical<Draft>("execution-full-blotter.partial");
  const order = (): BlotterOrder => readBlotter(readProfileEnvelope(structuredClone(canonical))!)!.orders[0]!;

  it("renders the 18-decimal source strings without insignificant zeros and keeps the exact text in the title", () => {
    const quantity = readExact("2.000000000000000000");
    const price = readExact("58312.900000000000000000");
    const { container } = render(<><ExactText value={quantity} /><ExactText value={price} /></>);
    const cells = [...container.querySelectorAll("span.exec-blt2-num")];
    expect(cells.map((c) => c.textContent)).toEqual(["2", "58,312.9"]);
    expect(cells.map((c) => c.getAttribute("title"))).toEqual(["2.000000000000000000", "58312.900000000000000000"]);
  });

  it("a stated absent or unreadable value is a muted dash with its reason in the tooltip, never 0", () => {
    const { container } = render(<><ExactText value={readExact(null)} /><ExactText value={readExact("0E-18")} /></>);
    expect(container.textContent).toBe("\u2014\u2014");
    expect([...container.querySelectorAll(".exec-absent")].map((d) => d.getAttribute("aria-label"))).toEqual([
      "Not available: The source published no value.", "Not available: The source published a value this screen cannot read.",
    ]);
  });

  it("the CSV keeps the raw source values byte for byte", () => {
    const row: BlotterOrder = {
      ...order(), orderId: "o1", submittedAt: null, status: null, side: null, orderType: null,
      quantity: readExact("2.000000000000000000"), price: readExact("58312.900000000000000000"),
    };
    const csv = blotterCsv([row], COLUMNS.filter((c) => ["order", "price", "qty"].includes(c.id)));
    expect(csv).toBe("Order,Price,Quantity\r\no1,58312.900000000000000000,2.000000000000000000\r\n");
  });
});

describe("a long decimal is displayed at its kind's scale and the exact value stays on the element", () => {
  const cells = (container: HTMLElement) => [...container.querySelectorAll("span.exec-xnum")];

  it("price and fee: at most 8 decimals, trailing zeros trimmed, thousands grouped; title and data-exact carry the exact string", () => {
    const { container } = render(<>
      <ExactText value={readExact("60890.123456789012345")} kind="price" />
      <ExactText value={readExact("0.000058400123456")} kind="fee" />
      <ExactText value={readExact("0.012721000")} kind="fee" />
    </>);
    expect(cells(container).map((c) => c.textContent)).toEqual(["60,890.12345679", "0.0000584", "0.012721"]);
    expect(cells(container).map((c) => c.getAttribute("data-exact"))).toEqual(["60890.123456789012345", "0.000058400123456", "0.012721000"]);
    expect(cells(container).map((c) => c.getAttribute("title"))).toEqual(["60890.123456789012345", "0.000058400123456", "0.012721000"]);
  });

  it("a real value that eight places would print as zero keeps its own scale, never 0", () => {
    const { container } = render(<ExactText value={readExact("0.000000001234")} kind="fee" />);
    expect(cells(container)[0]!.textContent).toBe("0.000000001234");
  });

  it("an absence is a muted dash with the reason in the tooltip and the accessible name, never a sentence or a zero", () => {
    const { container } = render(<><ExactText value={readExact(null)} /><ExactText value={readExact("0E-18")} /></>);
    const dashes = [...container.querySelectorAll(".exec-absent")];
    expect(dashes.map((d) => d.textContent)).toEqual(["\u2014", "\u2014"]);
    expect(dashes.map((d) => d.getAttribute("aria-label"))).toEqual([
      "Not available: The source published no value.", "Not available: The source published a value this screen cannot read.",
    ]);
    expect(container.textContent).not.toMatch(/Not available|Not published|\b0\b/);
  });
});

describe("the Blotter table keeps a pair of long figures inside its panel", () => {
  it("Filled / Quantity may stack at the slash (never inside a number) so the table does not outgrow the panel under the sticky Status column", () => {
    const css = readFileSync(resolve(process.cwd(), "src/execution/v2/css/blotter.css"), "utf8");
    const rule = /\.exec-blt2-fq\s*\{([^}]*)\}/.exec(css);
    expect(rule, "a Filled / Quantity rule").not.toBeNull();
    expect(rule![1]).toMatch(/white-space:\s*normal/);
    expect(css).not.toMatch(/text-overflow:\s*ellipsis/);
  });
});
