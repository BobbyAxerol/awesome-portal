/**
 * VS-F (guide §22.6, `ACC:273-293`) at 1280 / 1440 / 1680 on the live stub
 * engine and the S8-B1 provider samples: the provider fails after a
 * completed tool call → reload keeps the evidence card and the failure with
 * one Retry → Retry turn is one POST of a new attempt with no compute → the
 * provider switch is offered only while `provider.select` is enabled.
 * Label `PASS · fixture`; a real provider outage stays NOT_RUN (BR-04).
 */
import { test } from "@playwright/test";

import { guide, runJourney } from "./harness";
import { VS_F } from "./journeys";
import { WIDTHS } from "./widths";

test.describe("VS-F · fixture", () => {
  for (const width of WIDTHS) {
    test(`VS-F walk at ${width.width}`, async ({ browser }) => {
      guide("VS-F");
      await runJourney(browser, VS_F, width);
    });
  }
});
