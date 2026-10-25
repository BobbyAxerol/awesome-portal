/**
 * S11-F2 · the strict-lane walkers of the audit fixes (CA-03 / CA-04 /
 * CA-05) on the published samples at 1280 / 1440 / 1680: 02 cold entry
 * Import source + the declared version / parse state, 03 Inputs by
 * provenance + 02 missing pin blocks + a non-empty preview body, and 03
 * Check FAIL / EXPIRED read again after a reload. Label `PASS · fixture`;
 * real backends stay NOT_RUN on this lane.
 */
import { test } from "@playwright/test";

import { guide, runJourney } from "./harness";
import { S11F2_JOURNEYS } from "./journeys-s11f2";
import { WIDTHS } from "./widths";

test.describe("S11-F2 · fixture", () => {
  for (const width of WIDTHS) {
    for (const journey of S11F2_JOURNEYS) {
      test(`${journey.id} at ${width.width}`, async ({ browser }) => {
        guide("S11-F2");
        await runJourney(browser, journey, width);
      });
    }
  }
});
