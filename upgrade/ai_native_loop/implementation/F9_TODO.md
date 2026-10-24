# F9 · items left after ANX-06 (S6)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · opened 2026-10-23 by the lead. Owner T unless noted.

| # | Item | Source | Status (2026-10-23) |
|---|---|---|---|
| F9-01 | Samples for route 12 (202 / 409), route 13 resume and route 15 (202 / 409 / 503) so screen 04 tests stop building those bodies from zod | S6-A1 report | OPEN |
| F9-02 | The approve pause text appears only for a batch head, not for a probe head under the batch flag | DX-193, S6-B2-F1 | OPEN |
| F9-03 | Two reuse checks in the same millisecond tie-break on the random row id, not creation order | S6-B2-F1 #4 | OPEN |
| F9-04 | Routes 10–15 over HTTP with a real session (in-process and gating tests only) | S6-B1 / B2 NOT_RUN | NOT_RUN |
| F9-05 | REAL progress / cancel / create / preflightGet for batch paths | BR-04, BR-66 | NOT_RUN |
| F9-06 | UXB-T088…T092 (fair share, queue position) recorded as `it.todo` | BR-74 | NOT_RUN |
| F9-07 | Recover view needs an explicit node click; the default selection is the first attention node | S6-A1 discrepancy | OPEN (product) |
| F9-08 | `npm run build` on the server stops at `src/research/FoldTimeline.test.tsx` (`axe-core` missing); outside ai-native, `npx vite build` passes | lead, server lane | OPEN (baseline debt) |

## S10 amendments (append-only, 2026-10-24, S10 closeout)

Status corrections for rows closed or re-routed by S10; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Receipts: `phase-reports/S10_CLOSEOUT.md`.

- amend F9-01 · **CLOSED · S10-C1** · route 12 / 13 / 15 dispatch samples generated from the S6-B2 services under `ai-native/experiments/samples/dispatch/`; test `ai-native-dispatch-samples.spec.ts`; FE fixtures rebuilt from them (S10-A1)
- amend F9-02 · **CLOSED · S10-A1** · a probe head READY with `DISPATCH_PAUSED` (or a PAUSED control) reads the batch pause text; test `verifyProbe.test.tsx`
- amend F9-03 · **CLOSED · S10-B1** · side table `reuse_verification_order` (migration 157) orders the latest check deterministically (DX-S10-B1-5); tests `ai-native-s10-b1.spec.ts` "F9-03", `ai-native-s10-b1.db.spec.ts`
