# F13 · items left after ANX-09 (S9)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · opened 2026-10-24 by S9-D1 from the S9_F12A lead audit and PV13_REPORT. Owner T unless noted.

| # | Item | Source | Status (2026-10-24) |
|---|---|---|---|
| F13-01 | 01 Conversation tab without a provider axis has no live region: turn activity is announced only while the Activity tab is open (S1 design); an always-mounted 01 region would be a product change | S9_F12A leftovers and lead audit (P2) | OPEN (P2, product choice by the lead) |
| F13-02 | The 04 batch node announcement prints the command state verbatim into the live region (`apps/portal/frontend/src/features/ai-native/state/verifyBatch.ts:542`, `nodeAnnouncement`); an unknown value should read the typed `unknown state` words | S9_F12A leftovers and lead audit | OPEN |
| F13-03 | The 05 Context `review` row prints the review axis verbatim (`apps/portal/frontend/src/features/ai-native/screens/ReadResults.tsx:984`); same rule as F13-02 | S9_F12A leftovers and lead audit | OPEN |
| F13-04 | Pristine side-by-side of the manual QuantBT pages with AI Native on and off; PV13 only checked that they render at 1440 | PV13_REPORT rounds 1 and 2, NOT_RUN | NOT_RUN |
| F13-05 | Contrast at 1280 and 1680: PV13 round 2 measured 1 971 text elements in 10 states at 1440 only; the 33-state × 3-width sweep with contrast did not finish on dist19 | PV13_REPORT rounds 1 and 2 | NOT_RUN |
