/**
 * VS-D (guide §22.4, `ACC:225-251`) at 1280 / 1440 / 1680 on the S7 memory
 * samples: 05 readout → Request review (one POST, polled to READY, the loop
 * stops, no QuantBT run) → decision draft PROPOSED → Review decision → 06
 * accept against the profile revision on screen (or reject with a reason) →
 * Create child draft → Register DRAFT → Prepare next experiment opens 04
 * with the run UNBOUND. Label `PASS · fixture`; a real review on a provider
 * stays NOT_RUN (BR-04).
 */
import { test } from "@playwright/test";

import { guide, runJourney } from "./harness";
import { VS_D, VS_D_REJECT } from "./journeys";
import { WIDTHS } from "./widths";

test.describe("VS-D · fixture", () => {
  for (const width of WIDTHS) {
    test(`VS-D walk at ${width.width}`, async ({ browser }) => {
      guide("VS-D");
      await runJourney(browser, VS_D, width);
    });
    test(`VS-D reject at ${width.width}`, async ({ browser }) => {
      guide("VS-D");
      await runJourney(browser, VS_D_REJECT, width);
    });
  }
});
