/**
 * S12-P13 · the 02 dock at the shortest approved viewport (1280 × 800) and the Save reason right after a create
 * (walk-through findings of P12 / P13; A2 §11.4–§11.5). Lane BROWSER_DOMAIN_REAL; no QuantBT run.
 *
 * The person starts a BUILD session on 02 and presses Start from template. From the first frame the draft is on screen,
 * Save never reads "no draft yet" (the snapshot read before the create may still say so: the control reads a pending line
 * until it catches up), then reads the editor's own "nothing to save". At 1280 × 800 Save and the dock toolbar's Check lie
 * inside the dock body's visible rectangle without scrolling it; the same at 1440 × 900 and 1680 × 1050.
 */
import { expect, test } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const NO_DRAFT = "no draft yet · create one or pick a source";

test("QE-P13-dock-1280: on 02 Save and Check stay in view at 1280 × 800, and Save never says there is no draft while one is open", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  const network = observe(page);
  const assertions: string[] = [];
  await page.goto(`${ROOT}/write`);
  await expect(page.locator("[data-screen='02 Write Indicator']")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("group", { name: "Mode" }).getByRole("button", { name: "Build" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill(`QE-P13 dock ${Date.now().toString(36)}`);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForURL(/\/write\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
  await page.getByRole("group", { name: "Cold entry" }).getByRole("button", { name: "Start from template" }).click();
  const bar = page.locator(".an-src-bar");
  await expect(bar).toBeVisible({ timeout: 30_000 });

  /* Sample the Save reason every 100 ms until the editor's own reason shows. */
  const seen = new Set<string>();
  const until = Date.now() + 20_000;
  let settled = "";
  while (Date.now() < until) {
    const reason = ((await bar.locator(".an-action .an-reason").first().textContent().catch(() => "")) ?? "").trim();
    if (reason) seen.add(reason);
    if (reason === "nothing to save · buffer equals the revision") { settled = reason; break; }
    await page.waitForTimeout(100);
  }
  assertions.push(`Save reasons seen after Start from template: ${[...seen].map((r) => `"${r}"`).join(" → ")}`);
  expect([...seen]).not.toContain(NO_DRAFT);
  expect(settled).toBe("nothing to save · buffer equals the revision");

  for (const [width, height] of [[1280, 800], [1440, 900], [1680, 1050]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const dock = document.querySelector(".an-dock:has([data-path-a-dock])") as HTMLElement;
      const body = dock.querySelector(".an-dock-body") as HTMLElement;
      const b = body.getBoundingClientRect();
      const inside = (el: Element | undefined) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5 && r.bottom <= innerHeight + 0.5;
      };
      const save = Array.from(dock.querySelectorAll(".an-src-bar button")).find((x) => x.textContent?.trim() === "Save");
      const check = Array.from(dock.querySelectorAll(".an-dock-tools button, .an-dock-tools a")).find((x) => x.textContent?.trim() === "Check");
      return { dock: dock.offsetHeight, client: body.clientHeight, scroll: body.scrollHeight, top: body.scrollTop, save: inside(save), check: inside(check), page: document.scrollingElement!.scrollHeight - innerHeight };
    });
    assertions.push(`${width}×${height}: dock ${m.dock} px, body ${m.client} of ${m.scroll} px (scrollTop ${m.top}), Save inside ${m.save}, Check inside ${m.check}, page overflow ${m.page} px`);
    expect(m.top).toBe(0);
    expect(m.save, `Save in view at ${width}×${height}`).toBe(true);
    expect(m.check, `Check in view at ${width}×${height}`).toBe(true);
    expect(m.page).toBeLessThanOrEqual(0);
  }

  writeReceipt({
    test_id: "QE-P13-dock-1280",
    mapped_requirement_ids: ["QE-T046"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin"], actor_roles: ["ADMIN"], provider_mode: "TEST_ADAPTER",
    assertions, network: network.entries, canonical_run_refs: [],
    persistence_assertion_refs: ["the draft created by Start from template (POST /ai-native/drafts) is the one the editor shows"],
    expected_source_refs: ["GET /ai-native/sessions/{id}/snapshot (drafts.save_revision affordance)", "the editor's own buffer state"],
    limitation: "the 02 chart has no bars on the cell (R5): the chart height the dock rule leaves at 1280 × 800 (580 px column) is not measured with a drawn plot",
  });
  await context.close();
});
