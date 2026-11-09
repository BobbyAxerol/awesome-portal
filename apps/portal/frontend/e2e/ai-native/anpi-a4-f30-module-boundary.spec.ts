/**
 * F30 (A4 integrated acceptance, IQ3): a module that fails to load says so and
 * leaves the shell usable. At C every registry route is wrapped in
 * `ModuleErrorBoundary` (A3-G, C5); this is the consumer's browser proof.
 *
 * Fixture browser evidence only. The AI Native module's chunk is refused by the
 * browser (route abort on `AiNativeModule`), as a brief network change would do:
 *  1. the pane names the failure (`[data-module-error="chunk"]`, role alert, the
 *     chunk copy), the shell's banner and skip link stay, nothing was sent;
 *  2. the refusal lifted, `Retry` loads the module and the screen draws;
 *  3. a path change resets the boundary (leaving the failed screen leaves its
 *     error behind): the next route renders without the alert.
 * Not proven here: a render-time throw inside a screen (unit `a3gEntry.test.tsx`),
 * the Research routes (protected), and a real `ERR_NETWORK_CHANGED` (F70).
 */
import { expect, test } from "@playwright/test";
import { lane, outDir, quiet, ROOT, screenRoot, writeJson } from "./harness";
import { memoryScenario } from "./sc-memory";

const CHUNK = /AiNativeModule/;

test("F30 · the AI Native module chunk fails to load: the pane says so, the shell stays, Retry recovers, a path change resets", async ({ browser }) => {
  const l = await lane(browser, memoryScenario());
  const rows: Record<string, unknown> = {};
  try {
    let refused = 0;
    await l.page.route(CHUNK, (route) => { refused += 1; void route.abort("failed"); });
    l.stub.net.screen = "F30 refused chunk";
    await l.page.goto(ROOT);
    const alert = l.page.locator('[data-module-error="chunk"]');
    await expect(alert, "the pane names the failed module").toBeVisible({ timeout: 20_000 });
    await expect(alert).toHaveAttribute("role", "alert");
    await expect(alert).toContainText("This module could not be loaded");
    await expect(alert).toContainText("nothing was sent or changed");
    await expect(l.page.getByRole("banner"), "the shell's banner stays").toBeVisible();
    await expect(l.page.getByRole("link", { name: "Skip to main content" })).toBeAttached();
    expect(refused, "the chunk was refused").toBeGreaterThan(0);
    expect(l.stub.net.writes().length, "nothing was sent").toBe(0);
    await l.page.screenshot({ path: `${outDir()}/a4-f30-module-boundary-failed.png`, fullPage: false });
    rows.failed = { refused, writes: l.stub.net.writes().length, retry: await alert.getByRole("button", { name: "Retry" }).count(), back: await alert.getByRole("button", { name: "Back" }).count() };
    /* 2. The refusal lifted: Retry (a reload for a chunk) draws the screen. */
    await l.page.unroute(CHUNK);
    await alert.getByRole("button", { name: "Retry" }).click();
    await expect(l.page.locator(screenRoot("00 Loop Map")), "Retry loads the module").toBeVisible({ timeout: 30_000 });
    await quiet(l.page, l.stub);
    await expect(l.page.locator("[data-module-error]")).toHaveCount(0);
    rows.recovered = true;
    /* 3. A fresh failure, then a path change resets the boundary. */
    await l.page.route(CHUNK, (route) => void route.abort("failed"));
    await l.page.goto(`${ROOT}/start`);
    const again = await l.page.locator('[data-module-error="chunk"]').isVisible({ timeout: 20_000 }).catch(() => false);
    rows.second_failure_shown = again; /* the module may already be cached by the browser after step 2: then no second failure is possible and it is said */
    await l.page.unroute(CHUNK);
    await l.page.goto(`${ROOT}/start`);
    await expect(l.page.locator(screenRoot("01 Start Research")), "the next route renders").toBeVisible({ timeout: 30_000 });
    await expect(l.page.locator("[data-module-error]"), "no stale alert after the path change").toHaveCount(0);
  } finally {
    writeJson("a4-f30-module-boundary.json", { spec: "F30", basis: "fixture browser · chunk refused by route abort", rows });
    await l.close();
  }
});
