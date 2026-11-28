/**
 * S10-A1 · the S10 journeys on the wave-1 samples at 1280 / 1440 / 1680:
 * 02 Cancel analysis with the ANALYSIS_ATTEMPT event re-read (BR-43, DX-293)
 * and 05 agent proposals → Accept / Retract → core idea approval (BR-33,
 * BR-84, DX-295). Label `PASS · fixture`; the real worker cancel and a real
 * profile write stay NOT_RUN on this lane.
 */
import { test } from "@playwright/test";

import { guide, runJourney } from "./harness";
import { S10_CANCEL, S10_PROPOSALS } from "./journeys";
import { WIDTHS } from "./widths";

test.describe("S10 · fixture", () => {
  for (const width of WIDTHS) {
    test(`S10 cancel at ${width.width}`, async ({ browser }) => {
      guide("S10-B1 BR-43 / DX-293");
      await runJourney(browser, S10_CANCEL, width);
    });
    test(`S10 proposals at ${width.width}`, async ({ browser }) => {
      guide("S10-B2 BR-33 / BR-84 / DX-295");
      await runJourney(browser, S10_PROPOSALS, width);
    });
  }
});
