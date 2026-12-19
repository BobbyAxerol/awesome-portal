import { defineConfig, devices } from "@playwright/test";

/**
 * Visual baseline for the Portal shell (U02 exit gate).
 *
 * Mirrors `features/roadmap-task-board/frontend/playwright.config.ts` — same
 * runner, same image — but on its own port so both suites can run without
 * fighting over 4173.
 *
 * Determinism is the whole point of a screenshot suite, so:
 *  - the served build is the production build, not the dev server;
 *  - Planning is forced local-only, so the embedded board renders its seeded
 *    tasks instead of whatever a companion API happens to hold;
 *  - every Portal endpoint is stubbed from the canonical registry fixtures in
 *    `e2e/fixtures.ts`, never from a live backend;
 *  - the clock is frozen per test (see `freezeClock`), because freshness ages
 *    and an aging label would rewrite the baseline on every run.
 */
export default defineConfig({
  // Execution fixture groups now carry dozens of charts that wait for fonts;
  // the default 30s per test was the flake, not the page.
  timeout: 60_000,
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // Missing baselines are failures too; only explicit e2e:update may write them.
  updateSnapshots: "none",
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  // A visual diff is meaningless if it trips on one antialiased pixel, and
  // useless if it ignores a real layout shift. 0.2% of the frame is the band
  // between those two failures.
  // The default 5 s assertion wait is not enough on the shared CI runner: the V2 screens lazy-load their chunks
  // after `page.goto`, and dev CI 45110337949 lost a different test of the chromium-v2 project in each of two runs
  // (alpha-scoped :275, then :298 and ra-fixture :46) with the element simply "not found" at 5 s. Only the wait
  // grows; no assertion is changed, and the screenshot tolerance is unchanged.
  expect: { timeout: 15_000, toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: "disabled" } },
  use: {
    trace: "retain-on-failure",
    // The suite sets its own viewport per breakpoint.
    ...devices["Desktop Chrome"],
  },
  /**
   * Two servers, two builds — EL-V2-01, retiring review finding F2.
   *
   * `VITE_EXECUTION_PREVIEW_ENABLED` is a BUILD-time flag. The config used to
   * set it for the single webServer, which meant the 101 QuantBT baselines —
   * the U02 exit gate, whose whole point is to freeze what SHIPS — were being
   * photographed against a dev-flagged build. That stayed invisible until a
   * sidebar change made the flag's presence visible in Research shots and 36
   * baselines went red at once.
   *
   * Port 4174 serves the production-true build (flag off): QuantBT visual
   * baselines, the execution fixtures suite and the surface audit run there.
   * Port 4175 serves the preview build (flag on): the preview smoke spec and
   * the EL-V2 evidence shots run there, because the preview UX is exactly
   * what they exist to photograph.
   */
  webServer: [
    {
      // tsc -b is enforced by `npm run build` in CI's application-verification job;
      // duplicating it in parallel with the other two Vite builds exceeds the 180s webServer budget on 3-CPU runners.
      command: "npx vite build && npm run preview -- --host 127.0.0.1 --port 4174",
      url: "http://127.0.0.1:4174",
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      env: {
        VITE_ROADMAP_TASK_BOARD_LOCAL_ONLY: "true",
        VITE_EXECUTION_PREVIEW_ENABLED: "false",
      },
    },
    {
      command:
        "npx vite build --outDir dist-preview && npx vite preview --outDir dist-preview --host 127.0.0.1 --port 4175",
      url: "http://127.0.0.1:4175",
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      env: {
        VITE_ROADMAP_TASK_BOARD_LOCAL_ONLY: "true",
        VITE_EXECUTION_PREVIEW_ENABLED: "true",
      },
    },
    {
      // UXM-07 S1: the V2 screens behind their manifest. Its own build and port
      // so the two builds above (and every V1 baseline) never see the flag.
      command:
        "npx vite build --outDir dist-v2 && npx vite preview --outDir dist-v2 --host 127.0.0.1 --port 4176",
      url: "http://127.0.0.1:4176",
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      env: {
        VITE_ROADMAP_TASK_BOARD_LOCAL_ONLY: "true",
        VITE_EXECUTION_PREVIEW_ENABLED: "true",
        VITE_EXECUTION_V2_SCREENS: "shell,fleet,cockpit,ops,profile,portfolios,compare,alpha,replay,account,overview,blotter,admin,users,workbench,sandbox,canary,live,request,scoped,command",
      },
    },
  ],
  projects: [
    {
      name: "chromium",
      // The Research real-API receipt reads the isolated preview stack and its
      // local credentials; it runs only through playwright.research-preview.config.ts.
      // `_preview-governance-c06` is the same kind of receipt (it needs GOV_WORKSPACE
      // and ~/.config/portal-research-preview/claude-preview.password, no stubs) and
      // is listed in that config's testMatch, so it is not part of this suite.
      // `e2e/ai-native/` runs under its own `e2e/ai-native/playwright.config.ts` and
      // imports `apps/control-api` zod contracts not installed in the visual baseline image.
      testIgnore: ["**/ai-native/**", "**/execution-v2-*.spec.ts", "**/execution-preview.spec.ts", "**/el-v2-evidence-shots.spec.ts", "**/execution-journeys.spec.ts", "**/_probe*.spec.ts", "**/_preview-research-*.spec.ts", "**/_preview-governance-c06.spec.ts"],
      use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:4174" },
    },
    {
      name: "chromium-preview",
      // `_probe*.spec.ts` are ad-hoc diagnostics: some deliberately write
      // local screenshots or crawl an intentionally partial fixture map. They
      // are useful when run explicitly by a maintainer, but are not product
      // journeys and must never participate in the immutable visual baseline.
      testMatch: ["**/execution-preview.spec.ts", "**/el-v2-evidence-shots.spec.ts", "**/execution-journeys.spec.ts"],
      use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:4175" },
    },
    {
      name: "chromium-v2",
      testMatch: ["**/execution-v2-*.spec.ts"],
      // Need the `fleet-stream` / `pending-preview` key ON (own build and port): playwright.fleet-stream.config.ts, playwright.pending-preview.config.ts.
      testIgnore: ["**/execution-v2-fleet-stream.spec.ts", "**/execution-v2-pending-preview.spec.ts"],
      use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:4176" },
    },
  ],
});
