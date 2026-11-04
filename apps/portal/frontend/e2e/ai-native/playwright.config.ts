import { defineConfig } from "@playwright/test";

/**
 * AI Native Loop · rerunnable browser lane (S9-A1, ANX-09, DX-266).
 *
 * Fixture lane on the Mac: system Chrome (`channel: "chrome"`) launched by
 * Playwright over a pipe, no debugging port, no bundled browser, no web
 * server. Every `/api/**` request is answered in the test process by
 * `stubs.ts` from the contract samples (`packages/contracts/ai-native/**`),
 * each body checked with the control-api zod. The built bundle comes either
 * from the stub the operator already serves on 127.0.0.1:4418 (the base URL)
 * or, when `AI_NATIVE_E2E_DIST` names a `vite build` output directory, from
 * that directory through `page.route` (no listener at all).
 *
 *   AI_NATIVE_E2E_BASE_URL  e.g. http://127.0.0.1:4418
 *   AI_NATIVE_E2E_OUT       directory for the JSON receipts and test results
 *   AI_NATIVE_E2E_DIST      optional: serve this build through page.route
 *
 * Results are labelled `PASS · fixture` / `CLIENT_COST_STUB`; nothing here
 * runs a real model, a real QuantBT run or a real evidence read.
 */
const baseURL = process.env.AI_NATIVE_E2E_BASE_URL;
const outDir = process.env.AI_NATIVE_E2E_OUT;

if (!baseURL) {
  throw new Error(
    "e2e/ai-native/playwright.config.ts: AI_NATIVE_E2E_BASE_URL is not set (e.g. http://127.0.0.1:4418, the stub that serves the build, or any origin together with AI_NATIVE_E2E_DIST).",
  );
}
if (!outDir) {
  throw new Error(
    "e2e/ai-native/playwright.config.ts: AI_NATIVE_E2E_OUT is not set (directory for the JSON receipts, load-client.json and test results).",
  );
}

export default defineConfig({
  testDir: ".",
  testMatch: ["**/*.spec.ts"],
  outputDir: `${outDir}/test-results`,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["json", { outputFile: `${outDir}/playwright-report.json` }]],
  use: {
    baseURL,
    channel: "chrome",
    headless: true,
    actionTimeout: 20_000,
    locale: "en-US",
    timezoneId: "UTC",
    viewport: { width: 1440, height: 900 },
    trace: "off",
    video: "off",
    screenshot: "off",
  },
  projects: [{ name: "chrome", use: { channel: "chrome" } }],
});
