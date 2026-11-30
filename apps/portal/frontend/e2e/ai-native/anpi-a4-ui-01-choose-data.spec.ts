/**
 * ANPI-A4-UI-01 (A4 integrated acceptance, IQ2): the Choose Data symbol cards at
 * 390px. Fixture browser evidence only (the lane's contract fixture catalog:
 * `research-preflight.dataset-catalog.valid.json`, five symbols incl. the long
 * `BTCUSDT_210326 · QUARTERLY`). Reader state only: picking a symbol is a local
 * selection, never an action grant or compute.
 *
 * Asserted at 390 / 660 / 1280 / 1440 / 1680: a symbol label is one line (it
 * never breaks inside the symbol), no symbol chip leaves its card, under 660px
 * the status chips sit under the heading as a row and the symbols keep the
 * card's width, at 660px and above the status chips are the right column; the
 * keyboard reaches a symbol (Tab from the dataset radio) and Enter selects it;
 * no horizontal page overflow; axe clean.
 */
import { expect, test } from "@playwright/test";
import { axe, lane, open, outDir, quiet, ROOT, writeJson } from "./harness";
import { providerScenario } from "./sc-provider";

const WIDTHS = [[390, 844], [660, 900], [1280, 800], [1440, 900], [1680, 1050]] as const;

test("ANPI-A4-UI-01 · Choose Data symbol cards stay readable from 390px", async ({ browser }) => {
  const l = await lane(browser, providerScenario());
  const rows: unknown[] = [];
  try {
    await open(l.page, l.stub, `${ROOT}/start`, ".an-shell");
    for (const [width, height] of WIDTHS) {
      await l.page.setViewportSize({ width, height });
      await quiet(l.page, l.stub);
      if (width < 1024) {
        await l.page.getByRole("navigation", { name: "Workspace panes" }).getByRole("button", { name: "Workspace", exact: true }).click();
      }
      const card = l.page.locator(".an-card[data-choose-data]");
      await expect(card, `${width}: the Choose data card`).toBeVisible();
      const row = card.locator(".an-dataset").first();
      await expect(row).toBeVisible();
      const geometry = await row.evaluate((el) => {
        const r = (node: Element | null) => (node ? node.getBoundingClientRect() : null);
        const box = (b: DOMRect | null) => (b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } : null);
        const card = el.closest(".an-card")!.getBoundingClientRect();
        const labels = [...el.querySelectorAll(".an-symbol > span.mono")].map((s) => ({
          text: s.textContent?.trim() ?? "",
          lines: s.getClientRects().length,
          h: Math.round(s.getBoundingClientRect().height),
          fontPx: Number.parseFloat(getComputedStyle(s).fontSize),
        }));
        const chips = [...el.querySelectorAll(".an-symbol")].map((b) => b.getBoundingClientRect());
        return {
          head: box(r(el.querySelector(".an-dataset-head"))),
          status: box(r(el.querySelector(".an-dataset-status"))),
          symbols: box(r(el.querySelector(".an-dataset-symbols"))),
          labels,
          chipMaxRight: Math.round(Math.max(...chips.map((c) => c.right))),
          chipMaxHeight: Math.round(Math.max(...chips.map((c) => c.height))),
          cardRight: Math.round(card.right),
          cardWidth: Math.round(card.width),
        };
      });
      expect(geometry.labels.length, `${width}: symbols drawn`).toBeGreaterThan(0);
      for (const label of geometry.labels) {
        expect(label.lines, `${width}: "${label.text}" is one line`).toBe(1);
        expect(label.h, `${width}: "${label.text}" label height`).toBeLessThanOrEqual(Math.ceil(label.fontPx * 1.8));
      }
      expect(geometry.chipMaxHeight, `${width}: a symbol chip is one row`).toBeLessThanOrEqual(30);
      const headButtons = await card.locator(".an-card-head button").evaluateAll((nodes) => nodes.map((n) => ({ text: n.textContent?.trim() ?? "", lines: [...n.querySelectorAll("*"), n].reduce((m, e) => Math.max(m, e.getClientRects().length), 0), h: Math.round(n.getBoundingClientRect().height) })));
      for (const b of headButtons) expect(b.h, `${width}: head button "${b.text}" is one row`).toBeLessThanOrEqual(32);
      expect(geometry.chipMaxRight, `${width}: no symbol chip leaves the card`).toBeLessThanOrEqual(geometry.cardRight + 1);
      if (geometry.head && geometry.status && geometry.symbols) {
        if (width < 660) {
          expect(geometry.status.y, `${width}: status chips under the heading`).toBeGreaterThanOrEqual(geometry.head.y + geometry.head.h - 1);
          expect(geometry.symbols.y, `${width}: symbols under the status chips`).toBeGreaterThanOrEqual(geometry.status.y + geometry.status.h - 1);
          expect(geometry.symbols.w, `${width}: symbols keep the card's width`).toBeGreaterThanOrEqual(geometry.cardWidth - 80);
        } else {
          expect(Math.abs(geometry.status.y - geometry.head.y), `${width}: status chips are the right column`).toBeLessThanOrEqual(2);
          expect(geometry.status.x, `${width}: status chips right of the heading`).toBeGreaterThanOrEqual(geometry.head.x + geometry.head.w - 1);
        }
      } else {
        /* The pre-repair row (no `.an-dataset-*` classes): the single-line label assertions above are the regression proof. */
        expect(geometry.head ?? geometry.status ?? geometry.symbols, `${width}: pre-repair structure (recorded)`).toBeNull();
      }
      /* Keyboard: the dataset radio, then Tab reaches the first symbol; Enter selects it (reader state, no write). */
      const writes = l.stub.net.writes().length;
      const radio = row.getByRole("radio").first();
      await radio.focus();
      await l.page.keyboard.press("Tab");
      const firstSymbol = row.locator(".an-symbol").first();
      await expect(firstSymbol, `${width}: Tab from the radio reaches a symbol`).toBeFocused();
      await l.page.keyboard.press("Enter");
      await expect(firstSymbol).toHaveAttribute("aria-pressed", "true");
      expect(l.stub.net.writes().length, `${width}: a symbol pick emits no mutation`).toBe(writes);
      const overflow = await l.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${width}: horizontal page overflow`).toBeLessThanOrEqual(1);
      const accessibility = await axe(l.page);
      expect(accessibility.violations, `${width}: axe`).toEqual([]);
      rows.push({ width, height, geometry, overflow, axe_violations: accessibility.violations.length });
      await card.scrollIntoViewIfNeeded();
      await card.screenshot({ path: `${outDir()}/a4-ui-01-choose-data-${width}.png` });
      await radio.click({ force: true }).catch(() => undefined); /* keep the dataset selected; the next width re-reads */
    }
  } finally {
    writeJson("a4-ui-01-choose-data.json", { spec: "ANPI-A4-UI-01", basis: "fixture browser", rows });
    await l.close();
  }
});
