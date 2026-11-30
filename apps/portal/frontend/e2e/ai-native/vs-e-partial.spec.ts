/**
 * VS-E partial (guide §22.5, `ACC:253-271`) at 1280 / 1440 / 1680: an
 * evidence card on 01 → Open evidence → the Research Evidence Hub route →
 * browser Back keeps the session scope, its pins and the unsent composer
 * draft, with no write. Label `PASS · fixture`. The entries from inside
 * Research screens into AI Native are NOT_APPLICABLE (BR-86); the real VS-E
 * on a persisted run stays NOT_RUN (BR-04).
 */
import { test } from "@playwright/test";

import { guide, runJourney } from "./harness";
import { VS_E_PARTIAL } from "./journeys";
import { WIDTHS } from "./widths";

test.describe("VS-E partial · fixture", () => {
  for (const width of WIDTHS) {
    test(`VS-E partial walk at ${width.width}`, async ({ browser }) => {
      guide("VS-E");
      await runJourney(browser, VS_E_PARTIAL, width);
    });
  }
});
