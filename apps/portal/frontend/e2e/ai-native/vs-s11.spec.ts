/**
 * S11-A1 · the S11 journeys on the wave-2 samples at 1280 / 1440 / 1680:
 * entry resolver + 02 cold entry + evaluation scope switch (BR-09/18/19/86
 * AI side, BR-49, BR-112), 06 Check from 06 + branch list + BRANCH_CHANGED
 * (F10-05, BR-85, B4-F15-05), 04 default selection (F9-07), 05 chart /
 * Replay / Expand / picker / Source / Plots (F5-21, F5-22), and the provider
 * absent / unsupported states with usage totals (C2, BR-101). Label
 * `PASS · fixture`; real backends stay NOT_RUN on this lane.
 */
import { test } from "@playwright/test";

import { guide, runJourney } from "./harness";
import { S11_JOURNEYS } from "./journeys-s11";
import { WIDTHS } from "./widths";

test.describe("S11 · fixture", () => {
  for (const width of WIDTHS) {
    for (const journey of S11_JOURNEYS) {
      test(`${journey.id} at ${width.width}`, async ({ browser }) => {
        guide("S11-A1");
        await runJourney(browser, journey, width);
      });
    }
  }
});
