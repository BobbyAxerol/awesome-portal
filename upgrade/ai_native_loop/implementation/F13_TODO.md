# F13 · items left after ANX-09 (S9)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · opened 2026-10-24 by S9-D1 from the S9_F12A lead audit and PV13_REPORT. Owner T unless noted.

| # | Item | Source | Status (2026-10-24) |
|---|---|---|---|
| F13-01 | 01 Conversation tab without a provider axis has no live region: turn activity is announced only while the Activity tab is open (S1 design); an always-mounted 01 region would be a product change | S9_F12A leftovers and lead audit (P2) | OPEN (P2, product choice by the lead) |
| F13-02 | The 04 batch node announcement prints the command state verbatim into the live region (`apps/portal/frontend/src/features/ai-native/state/verifyBatch.ts:542`, `nodeAnnouncement`); an unknown value should read the typed `unknown state` words | S9_F12A leftovers and lead audit | OPEN |
| F13-03 | The 05 Context `review` row prints the review axis verbatim (`apps/portal/frontend/src/features/ai-native/screens/ReadResults.tsx:984`); same rule as F13-02 | S9_F12A leftovers and lead audit | OPEN |
| F13-04 | Pristine side-by-side of the manual QuantBT pages with AI Native on and off; PV13 only checked that they render at 1440 | PV13_REPORT rounds 1 and 2, NOT_RUN | NOT_RUN |
| F13-05 | Contrast at 1280 and 1680: PV13 round 2 measured 1 971 text elements in 10 states at 1440 only; the 33-state × 3-width sweep with contrast did not finish on dist19 | PV13_REPORT rounds 1 and 2 | NOT_RUN |

## S10 amendments (append-only, 2026-10-24, S10 closeout)

Status corrections for rows closed or re-routed by S10; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Receipts: `phase-reports/S10_CLOSEOUT.md`.

- amend F13-01 · **CLOSED · S10-A1 (DX-296 as DX-S10-A1-1)** · one always-mounted sr-only polite region fed by streamed Activity rows, announced on every 01 tab; the Activity list itself has no `aria-live`; tests `s10Followups.test.tsx`, `s9F12a.test.tsx` (Q-1 updated)
- amend F13-02 · **CLOSED · S10-A1** · an unknown command or node state is announced as `unknown state · not supported by this client`; test `s10Followups.test.tsx`
- amend F13-03 · **CLOSED · S10-A1** · the 05 review row reads the typed words for an unknown value (`reviewAxisText`); tests `s10Followups.test.tsx`, `readResults.test.tsx`

## S10 amendments (append-only, 2026-10-24, PV14)

- amend F13-02 · **CLOSED · S10 (A1 + lead PV14 fix)** · node and command live lines say `unknown state · not supported by this client` (`state/verifyBatch.ts` `announcedState`, `state/verify.ts` `announcedCommandState`); test `__tests__/unknownEnum.test.tsx`
- amend F13-03 · **CLOSED · S10 (A1 + lead PV14 fix)** · the 05 review row reads the typed words (`state/readout.ts` `reviewRow` via `reviewAxisText`); test `__tests__/unknownEnum.test.tsx`
- amend F13-04 · **CLOSED · PV14** · manual QuantBT pages (/research/quantbt, /runs, /research/alphas, /mining, /composer, /research/quantbt/atlas) identical `main` text outside `.an-root` with AI Native on and off at 1440; shots `landing-1440-f13-04-on-*`, `flag_off-1440-f13-04-off-*` (not committed)
- amend F13-05 · **CLOSED · PV14** · contrast by the ACC method, 19 states × 1280 / 1440 / 1680, 3 848 text nodes per width, 0 pairs below 4.5 / 3.0
