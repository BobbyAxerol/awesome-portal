/**
 * VS-G partial (guide §22.7, `G:1493`) at 1280 / 1440 / 1680 on the S7
 * memory samples plus a BUILT `AiNativeExposureUnit` (zod-checked): the
 * exposure of the parent run stays on the child draft (inherited, never
 * reset) and Branch offers no reset path; the 05 cutoff is a typed absence.
 * The cutoff refusal and the explicit retrospective switch are UNREACHABLE
 * from the contract samples (recorded as notes with the missing sample).
 * Label `PASS · fixture`; real VS-G stays NOT_RUN (BR-66).
 */
import { test } from "@playwright/test";

import { guide, runJourney } from "./harness";
import { VS_G } from "./journeys";
import { WIDTHS } from "./widths";

test.describe("VS-G partial · fixture", () => {
  for (const width of WIDTHS) {
    test(`VS-G partial walk at ${width.width}`, async ({ browser }) => {
      guide("VS-G");
      await runJourney(browser, VS_G, width);
    });
  }
});
