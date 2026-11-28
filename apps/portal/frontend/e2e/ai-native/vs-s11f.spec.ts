/**
 * S11-F1 · the last T journeys on the published samples at 1280 / 1440 /
 * 1680: 04 plan inputs (WORKSPACE_REVISION contract) → READY, 04 batch
 * continuation STOPPED → Continue the rest → steps → DONE, 06 capsule list /
 * import, and 01 Edit brief + 05 Compare with baseline. Label
 * `PASS · fixture`; real backends stay NOT_RUN on this lane.
 */
import { test } from "@playwright/test";

import { guide, runJourney } from "./harness";
import { S11F_JOURNEYS } from "./journeys-s11f";
import { WIDTHS } from "./widths";

test.describe("S11-F1 · fixture", () => {
  for (const width of WIDTHS) {
    for (const journey of S11F_JOURNEYS) {
      test(`${journey.id} at ${width.width}`, async ({ browser }) => {
        guide("S11-F1");
        await runJourney(browser, journey, width);
      });
    }
  }
});
