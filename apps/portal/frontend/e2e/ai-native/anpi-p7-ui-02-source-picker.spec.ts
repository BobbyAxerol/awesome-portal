/**
 * ANPI-P7-UI-02 (A4 integrated acceptance, IQ2): the registered-version list of
 * the 01 source picker (`Open existing alpha`) is a bounded surface. Fixture
 * browser evidence only: the core stub publishes `registeredVersions` entries
 * through `GET authoring/sources`, 200 a page, `total` and `next_cursor` set.
 * Two populations: 201 (one past the first page — the boundary) and 500
 * (labelled stress). Reader state only: filtering, revealing and paging write
 * nothing.
 *
 * Asserted at 390 / 660 / 1280 / 1440 / 1680: the first page is 200 loaded and
 * 50 shown, the count line names shown / loaded / total / "more on the server";
 * the rows box scrolls inside a bounded height (≤ min(40vh, 360px)) and no row
 * leaves it; `Show more` reveals 50 more of the loaded rows; the filter narrows
 * the loaded rows and says so, a miss says later pages are not searched; the
 * keyboard reaches the list from the filter; no mutation; no horizontal page
 * overflow; axe clean. At the widest step one `Next page` click appends the
 * second server page (201 → 201 loaded, nothing more on the server; 500 → 400
 * loaded, more on the server) and the appended rows are shown at once.
 */
import { expect, test } from "@playwright/test";
import { axe, lane, open, outDir, quiet, ROOT, writeJson } from "./harness";
import { providerScenario } from "./sc-provider";

const WIDTHS = [[390, 844], [660, 900], [1280, 800], [1440, 900], [1680, 1050]] as const;
const POPULATIONS = [
  { n: 201, tag: "boundary" },
  { n: 500, tag: "stress" },
] as const;

for (const population of POPULATIONS) {
  test(`ANPI-P7-UI-02 · source picker stays bounded with ${population.n} registered versions (${population.tag})`, async ({ browser }) => {
    const base = providerScenario({ name: `ui02-${population.n}` });
    const l = await lane(browser, { ...base, world: { ...base.world, registeredVersions: population.n } });
    const rows: unknown[] = [];
    try {
      await open(l.page, l.stub, `${ROOT}/start`, ".an-shell");
      const picker = l.page.locator("[data-source-picker]");
      const list = picker.locator("[data-registered-list]");
      const count = list.locator("[data-registered-count]");
      const filter = list.locator("input[type=search]");
      const shown = async () => Number(await list.getAttribute("data-registered-shown"));
      const loaded = async () => Number(await list.getAttribute("data-registered-loaded"));
      for (const [index, [width, height]] of WIDTHS.entries()) {
        await l.page.setViewportSize({ width, height });
        await quiet(l.page, l.stub);
        if (width < 1024) {
          await l.page.getByRole("navigation", { name: "Workspace panes" }).getByRole("button", { name: "Workspace", exact: true }).click();
        }
        /* `Open existing alpha` reveals the picker (a local toggle; it reads `authoring/sources` once, no write). */
        const toggle = l.page.getByRole("button", { name: "Open existing alpha", exact: true });
        if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
        await expect(list, `${width}: the registered list`).toBeVisible({ timeout: 15_000 });
        await list.scrollIntoViewIfNeeded();
        /* The first page, bounded: 200 loaded, 50 shown, the count line honest about the rest. */
        expect(await loaded(), `${width}: first page loaded`).toBe(200);
        await filter.fill("");
        await expect.poll(shown, { message: `${width}: 50 shown after a filter reset` }).toBe(50);
        await expect(count).toContainText(`showing 50 of 200 · 200 loaded · ${population.n} registered in this workspace`);
        await expect(count).toContainText("more on the server");
        const geometry = await list.evaluate((el) => {
          const box = (b: DOMRect) => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) });
          const rowsEl = el.querySelector(".an-registered-rows") as HTMLElement;
          const items = [...el.querySelectorAll(".an-registered-item")].map((i) => i.getBoundingClientRect());
          return {
            list: box(el.getBoundingClientRect()),
            rowsBox: box(rowsEl.getBoundingClientRect()),
            rowsClientHeight: rowsEl.clientHeight,
            rowsScrollHeight: rowsEl.scrollHeight,
            rowsOverflowY: getComputedStyle(rowsEl).overflowY,
            itemMaxRight: Math.round(Math.max(...items.map((i) => i.right))),
            items: items.length,
            viewportHeight: window.innerHeight,
          };
        });
        expect(geometry.items, `${width}: 50 rows drawn`).toBe(50);
        expect(geometry.rowsOverflowY, `${width}: the rows box scrolls`).toBe("auto");
        expect(geometry.rowsClientHeight, `${width}: rows box bounded (360px)`).toBeLessThanOrEqual(362);
        expect(geometry.rowsClientHeight, `${width}: rows box bounded (40vh)`).toBeLessThanOrEqual(Math.ceil(geometry.viewportHeight * 0.4) + 2);
        expect(geometry.rowsScrollHeight, `${width}: the rows scroll inside the box`).toBeGreaterThan(geometry.rowsClientHeight);
        expect(geometry.itemMaxRight, `${width}: no row leaves the list`).toBeLessThanOrEqual(geometry.list.x + geometry.list.w + 1);
        /* Show more: the next 50 of what is already loaded; no read, no write. */
        const reads = l.stub.net.count("GET", "authoring/sources");
        const writes = l.stub.net.writes().length;
        await list.locator("[data-registered-show-more]").click();
        await expect.poll(shown, { message: `${width}: Show more reveals 50 more` }).toBe(100);
        await expect(count).toContainText("showing 100 of 200");
        expect(l.stub.net.count("GET", "authoring/sources"), `${width}: Show more reads nothing`).toBe(reads);
        /* Filter: over the loaded rows only, and it says so; a miss names the pages it did not search. */
        await filter.fill("alpha-19");
        await expect.poll(shown, { message: `${width}: filter narrows to the ten 19x rows` }).toBe(10);
        await expect(count).toContainText("showing 10 of 10 matching · 200 loaded");
        await expect(count).toContainText("filter applies to loaded rows only");
        await filter.fill("no-such-alpha");
        await expect(list.locator("[data-registered-no-match]"), `${width}: a miss is named`).toContainText("more pages on the server are not searched");
        await filter.fill("");
        await expect.poll(shown).toBe(50);
        /* Keyboard: Tab from the filter lands inside the list (a row, or the foot control when rows are gated). */
        await filter.focus();
        await l.page.keyboard.press("Tab");
        const focusInside = await list.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== el);
        expect(focusInside, `${width}: Tab from the filter stays in the list`).toBe(true);
        expect(l.stub.net.writes().length, `${width}: the picker emits no mutation`).toBe(writes);
        const overflow = await l.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${width}: horizontal page overflow`).toBeLessThanOrEqual(1);
        const accessibility = await axe(l.page);
        expect(accessibility.violations, `${width}: axe`).toEqual([]);
        let paging: unknown = null;
        if (index === WIDTHS.length - 1) {
          /* One server page on one click, appended and shown at once. */
          for (let i = 0; i < 3; i += 1) await list.locator("[data-registered-show-more]").click();
          await expect.poll(shown).toBe(200);
          const next = list.locator("[data-registered-next-page]");
          await expect(next, `${width}: Next page offered once all loaded rows are shown`).toBeVisible();
          await next.click();
          const expectLoaded = Math.min(population.n, 400);
          await expect.poll(loaded, { message: `${width}: the second page appended` }).toBe(expectLoaded);
          await expect.poll(shown, { message: `${width}: appended rows shown at once` }).toBe(expectLoaded);
          await expect(count).toContainText(`showing ${expectLoaded} of ${expectLoaded} · ${expectLoaded} loaded · ${population.n} registered in this workspace · 2 pages read`);
          if (population.n > 400) await expect(count).toContainText("more on the server");
          else await expect(count).not.toContainText("more on the server");
          expect(l.stub.net.writes().length, `${width}: paging emits no mutation`).toBe(writes);
          paging = { loaded: expectLoaded, count: await count.textContent() };
        }
        rows.push({ population: population.n, width, height, geometry, count: await count.textContent(), overflow, axe_violations: accessibility.violations.length, paging });
        await picker.scrollIntoViewIfNeeded();
        await picker.screenshot({ path: `${outDir()}/a4-ui-02-source-picker-${population.n}-${width}.png` });
      }
    } finally {
      writeJson(`a4-ui-02-source-picker-${population.n}.json`, { spec: "ANPI-P7-UI-02", basis: "fixture browser", population: population.n, tag: population.tag, rows });
      await l.close();
    }
  });
}
