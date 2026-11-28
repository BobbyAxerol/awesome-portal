/**
 * VS-B · fixture path (guide §22.2, `ACC:182-201`) at 1280 / 1440 / 1680:
 * 03 Check → Register DRAFT → 04 Prepare → Approve & run on the FIXTURE run
 * authority; every run id carries `· FIXTURE`. Label `PASS · fixture`.
 * Real VS-B (real Import parse / gates / register / preflight / run, evidence
 * read through the API) is NOT_RUN until BR-04 / BR-66 (owner Q).
 */
import { test } from "@playwright/test";

import { guide, runJourney } from "./harness";
import { VS_B_FIXTURE } from "./journeys";
import { WIDTHS } from "./widths";

test.describe("VS-B · fixture path", () => {
  for (const width of WIDTHS) {
    test(`VS-B fixture path at ${width.width}`, async ({ browser }) => {
      guide("VS-B (fixture path; real NOT_RUN · BR-04)");
      await runJourney(browser, VS_B_FIXTURE, width);
    });
  }
});
