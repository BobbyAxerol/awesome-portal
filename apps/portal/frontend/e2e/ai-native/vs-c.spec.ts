/**
 * VS-C (guide §22.3, `ACC:203-223`) at 1280 / 1440 / 1680 on the S6 batch
 * samples: OUTCOME_UNKNOWN → the screen's reconciles (UNKNOWN, FOUND, none
 * after) → the same run on header, Results and card → EXPIRED → Review
 * remaining work → re-approve; carried and reused ids unchanged, nothing
 * dispatched by itself. Label `PASS · fixture`; the real fault-injection
 * timeline on a run authority stays NOT_RUN (BR-04, BR-66).
 */
import { test } from "@playwright/test";

import { guide, runJourney } from "./harness";
import { VS_C } from "./journeys";
import { WIDTHS } from "./widths";

test.describe("VS-C · fixture", () => {
  for (const width of WIDTHS) {
    test(`VS-C walk at ${width.width}`, async ({ browser }) => {
      guide("VS-C");
      await runJourney(browser, VS_C, width);
    });
  }
});
