/**
 * VS-A (guide §22.1, `ACC:161-180`) on fixtures at 1280 / 1440 / 1680:
 * 02 Path B resolver → range → Analyze this → QUEUED → RUNNING → terminal →
 * Expand → counterexamples → lesson gate, then 05; no Import, experiment or
 * run request. Result label `PASS · fixture` (real VS-A NOT_RUN: no real
 * market data or worker behind the stub).
 */
import { test } from "@playwright/test";

import { guide, runJourney } from "./harness";
import { VS_A, VS_A_LESSON } from "./journeys";
import { WIDTHS } from "./widths";

test.describe("VS-A · fixture", () => {
  for (const width of WIDTHS) {
    test(`VS-A walk at ${width.width}`, async ({ browser }) => {
      guide("VS-A");
      guide("UXB-T015");
      await runJourney(browser, VS_A, width);
    });
    test(`VS-A lesson with an alpha pinned at ${width.width}`, async ({ browser }) => {
      guide("VS-A");
      await runJourney(browser, VS_A_LESSON, width);
    });
  }
});
