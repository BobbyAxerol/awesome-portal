/**
 * ANPI-P7-UI-02 (A4 integrated acceptance, IQ2): the registered-version list of
 * the 01 source picker (`Open existing alpha`) is a bounded surface. Fixture
 * browser evidence only: the core stub publishes `registeredVersions` entries
 * through `GET authoring/sources`, 200 a page, `total` and `next_cursor` set.
 * Populations: 201 (one past the first page — the boundary), 500 and 5000
 * (labelled stress). Reader state only: filtering, local windows and paging write
 * nothing.
 *
 * Asserted at 390 / 660 / 1280 / 1440 / 1680: the first page is 200 loaded and
 * 50 shown, the count line names shown / loaded / total / "more on the server";
 * the rows box scrolls inside a bounded height (≤ min(40vh, 360px)) and no row
 * leaves it; Previous/Next replace the 50-row local window; the filter narrows
 * the loaded rows and says so, a miss says later pages are not searched; the
 * keyboard reaches the list from the filter; no mutation; no horizontal page
 * overflow; axe clean. At every width explicit server reads append one page
 * each while preserving the person's filter/window/focus. The last version
 * is reachable after all explicit reads; no server cursor is auto-walked.
 */
import { expect, test } from "@playwright/test";
import { axe, lane, open, outDir, quiet, ROOT, writeJson } from "./harness";
import { providerScenario } from "./sc-provider";
import { contractFixture, ok } from "./stubs";

const DATASET_CATALOG_PATH = "/api/v1/research/datasets/catalog-v2";

const WIDTHS = [[390, 844], [660, 900], [1280, 800], [1440, 900], [1680, 1050]] as const;
const POPULATIONS = [
  { n: 201, tag: "boundary" },
  { n: 500, tag: "stress" },
  { n: 5000, tag: "stress" },
] as const;

for (const population of POPULATIONS) {
  test(`ANPI-P7-UI-02 · source picker stays bounded with ${population.n} registered versions (${population.tag})`, async ({ browser }) => {
    const base = providerScenario({ name: `ui02-${population.n}` });
    const l = await lane(browser, {
      ...base,
      world: { ...base.world, registeredVersions: population.n },
      route(ctx) {
        if (ctx.method === "GET" && ctx.path === DATASET_CATALOG_PATH) {
          return ok(contractFixture("research-dataset-catalog.v2.healthy"), "CONTRACT research-dataset-catalog.v2.healthy (N3 positive picker)");
        }
        return base.route?.(ctx) ?? null;
      },
    });
    const rows: unknown[] = [];
    const diagnostic = { responses: [] as { method: string; origin: string; path: string; status: number }[], console: [] as { kind: string; origin: string | null; path: string | null; line: number; column: number }[] };
    l.page.on("response", (response) => {
      const url = new URL(response.url());
      diagnostic.responses.push({ method: response.request().method(), origin: url.origin, path: url.pathname, status: response.status() });
    });
    l.page.on("console", (message) => {
      if (message.type() !== "error" && message.type() !== "warning") return;
      const location = message.location();
      const url = location.url ? new URL(location.url) : null;
      diagnostic.console.push({ kind: message.type(), origin: url?.origin ?? null, path: url?.pathname ?? null, line: location.lineNumber, column: location.columnNumber });
    });
    l.page.on("pageerror", () => {
      diagnostic.console.push({ kind: "pageerror", origin: null, path: null, line: 0, column: 0 });
    });
    let releaseHeld: (() => void) | undefined;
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
        if (index > 0) await l.page.reload(); // independent first page at every width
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
        await expect(count).toContainText(`showing 1–50 of 200 matching loaded · 200 loaded · ${population.n} registered in this workspace`);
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
        /* Stable local controls: replace the window with no read or write. */
        const reads = l.stub.net.count("GET", "authoring/sources");
        const writes = l.stub.net.writes().length;
        expect(writes, `${width}: no mutation on opening the picker`).toBe(0);
        const nextWindow = list.locator("[data-registered-next]");
        const previous = list.locator("[data-registered-previous]");
        const nextPage = list.locator("[data-registered-next-page]");
        await expect(previous).toHaveAttribute("aria-disabled", "true");
        await nextWindow.focus();
        await nextWindow.press("Enter");
        await expect.poll(shown, { message: `${width}: next window stays at 50 rows` }).toBe(50);
        await expect(list.getByRole("listitem").first()).toContainText("stress-alpha-050");
        await expect(count).toContainText("showing 51–100 of 200 matching loaded");
        await expect(nextWindow).toBeFocused();
        await previous.click();
        await expect(count).toContainText("showing 1–50 of 200 matching loaded");
        expect(l.stub.net.count("GET", "authoring/sources"), `${width}: local windows read nothing`).toBe(reads);
        /* Filter: over the loaded rows only, and it says so; a miss names the pages it did not search. */
        await filter.fill("alpha-19");
        await expect.poll(shown, { message: `${width}: filter narrows to the ten 19x rows` }).toBe(10);
        await expect(count).toContainText("showing 1–10 of 10 matching loaded · 200 loaded");
        await expect(count).toContainText("filter applies to loaded rows only");
        await filter.fill("no-such-alpha");
        await expect(list.locator("[data-registered-no-match]"), `${width}: a miss is named`).toContainText("more pages on the server are not searched");
        await filter.fill("");
        await expect.poll(shown).toBe(50);
        expect(l.stub.net.count("GET", "authoring/sources"), `${width}: local filters read nothing`).toBe(reads);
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
        // Hold one real fixture GET while the person changes filter and window.
        // The route falls back to the existing DTO fixture after release.
        const heldPage = new Promise<void>((resolve) => { releaseHeld = resolve; });
        let holdOnce = true;
        const routePattern = "**/api/v1/quantbt/ai-native/authoring/sources?*";
        await l.page.route(routePattern, async (route) => {
          if (holdOnce && new URL(route.request().url()).searchParams.has("registered_cursor")) {
            holdOnce = false;
            await heldPage;
          }
          await route.fallback();
        });
        await nextPage.click();
        await expect(nextPage).toHaveAttribute("aria-busy", "true");
        await nextPage.press("Enter"); // pending aria-disabled click guard
        await filter.fill("1.0.0");
        await nextWindow.focus();
        await nextWindow.press("Enter");
        await expect(count).toContainText("showing 51–100 of 200 matching loaded");
        releaseHeld!();
        const secondLoaded = Math.min(population.n, 400);
        await expect.poll(loaded, { message: `${width}: exactly one server page appended` }).toBe(secondLoaded);
        await expect(nextPage).not.toHaveAttribute("aria-busy", "true");
        await expect(filter).toHaveValue("1.0.0");
        await expect(nextWindow).toBeFocused();
        await expect.poll(shown).toBe(50);
        await expect(list.getByRole("listitem").first()).toContainText("stress-alpha-050");
        await expect(count).toContainText(`showing 51–100 of ${secondLoaded} matching loaded · ${secondLoaded} loaded`);
        expect(l.stub.net.count("GET", "authoring/sources"), `${width}: pending double click did not duplicate GET`).toBe(reads + 1);
        await l.page.unroute(routePattern);
        releaseHeld = undefined;
        await filter.fill("");
        // Item 201 is reachable using only local windows, still capped at 50.
        for (let start = 50; start <= 200; start += 50) {
          await nextWindow.click();
          await expect(list.getByRole("listitem")).toHaveCount(Math.min(50, secondLoaded - start));
        }
        await expect(list.getByRole("listitem").first()).toContainText(population.n === 201 ? "sma-regime-example" : "stress-alpha-200");
        expect(l.stub.net.count("GET", "authoring/sources"), `${width}: item 201 local navigation did not fetch`).toBe(reads + 1);
        // Further pages each require their own explicit click. No automatic walk.
        for (let target = 600; target < population.n + 200; target += 200) {
          const before = l.stub.net.count("GET", "authoring/sources");
          await nextPage.click();
          await expect.poll(loaded).toBe(Math.min(target, population.n));
          await expect(nextPage).not.toHaveAttribute("aria-busy", "true");
          expect(l.stub.net.count("GET", "authoring/sources")).toBe(before + 1);
          expect(await shown(), `${width}: server append still mounts at most 50`).toBeLessThanOrEqual(50);
        }
        await expect(nextPage).toHaveAttribute("aria-disabled", "true");
        await expect(count).not.toContainText("more on the server");
        await expect(count).toContainText("no further server page published");
        await filter.fill("sma-regime-example"); // final version 201 / 500 / 5000
        await expect(list.getByRole("listitem")).toHaveCount(1);
        await expect(list.getByRole("listitem").first()).toContainText("sma-regime-example");
        await filter.focus();
        await l.page.keyboard.press("Tab"); // the exact final version's native action
        await expect(list.getByRole("listitem").first().getByRole("button")).toBeFocused();
        expect(l.stub.net.writes().length, `${width}: paging/filtering/keyboard emit no mutation`).toBe(writes);
        const finalOverflow = await l.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(finalOverflow, `${width}: paged horizontal page overflow`).toBeLessThanOrEqual(1);
        const finalAccessibility = await axe(l.page);
        expect(finalAccessibility.violations, `${width}: paged axe`).toEqual([]);
        const catalogResponses = diagnostic.responses.filter((r) => r.method === "GET" && r.path === DATASET_CATALOG_PATH);
        expect(catalogResponses.length, `${width}: positive catalog was actually read`).toBeGreaterThan(0);
        expect(catalogResponses.every((r) => r.status === 200), `${width}: every catalog read is the positive fixture`).toBe(true);
        expect(l.stub.net.api((r) => r.method === "GET" && r.path === DATASET_CATALOG_PATH).every((r) => r.origin === "CONTRACT research-dataset-catalog.v2.healthy (N3 positive picker)"), `${width}: canonical catalog provenance`).toBe(true);
        expect(l.console, `${width}: console and page errors`).toEqual([]);
        const paging = { loaded: await loaded(), count: await count.textContent(), finalOverflow, axe_violations: finalAccessibility.violations.length };
        rows.push({ population: population.n, width, height, geometry, count: await count.textContent(), overflow, axe_violations: accessibility.violations.length, paging });
        await picker.scrollIntoViewIfNeeded();
        await picker.screenshot({ path: `${outDir()}/a4-ui-02-source-picker-${population.n}-${width}.png` });
      }
    } finally {
      releaseHeld?.();
      writeJson(`a4-ui-02-source-picker-${population.n}.json`, { spec: "ANPI-P7-UI-02", basis: "fixture browser", population: population.n, tag: population.tag, rows, diagnostic, network: l.stub.net.api().map(({ method, path, status, origin }) => ({ method, path, status, origin })) });
      await l.close();
    }
  });
}
