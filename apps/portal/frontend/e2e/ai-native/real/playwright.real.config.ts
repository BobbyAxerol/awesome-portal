import { defineConfig } from "@playwright/test";

/**
 * AI Native · real browser lanes (S12 P5, A2 §11.1–§11.2).
 *
 * BROWSER_DOMAIN_REAL / BROWSER_QUANTBT_REAL against the self-hosted AI Native
 * dev cell (upgrade/ai_native_loop/implementation/cell, loopback :18490). No
 * webServer, no stubs, no route.fulfill, no HAR: every request reaches the
 * cell's real BFF, Control API, portal-api / worker and PostgreSQL. Only model
 * inference is replaced, server-side, by the provider test adapter.
 *
 * Specs end in `.real-spec.ts` so the fixture lane (e2e/ai-native/
 * playwright.config.ts, testMatch *.spec.ts) never picks them up.
 *
 *   AI_NATIVE_CELL_ORIGIN    default http://localhost:18490
 *   AI_NATIVE_CELL_HOME      default ~/.config/ai-native-cell (identities, receipts; owner-only)
 *
 * Run on the cell host from apps/portal/frontend:
 *   npx playwright test -c e2e/ai-native/real/playwright.real.config.ts
 */
const home = process.env.AI_NATIVE_CELL_HOME ?? `${process.env.HOME}/.config/ai-native-cell`;

export default defineConfig({
  testDir: ".",
  testMatch: ["**/*.real-spec.ts"],
  outputDir: `${home}/receipts/test-results`,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 20_000 },
  // receipt-reporter.ts keeps every attempt's trace and screenshots in the owner-only cell home (A2 §11.6).
  reporter: [["list"], ["json", { outputFile: `${home}/receipts/playwright-real-report.json` }], ["./receipt-reporter.ts"]],
  use: {
    baseURL: process.env.AI_NATIVE_CELL_ORIGIN ?? "http://localhost:18490",
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: "on",
    screenshot: "on",
    actionTimeout: 20_000,
  },
});
