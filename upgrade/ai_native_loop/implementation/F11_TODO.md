# F11 · items left after ANX-08 (S8)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · opened 2026-10-23 by the lead. Owner T unless noted.

| # | Item | Source | Status (2026-10-23) |
|---|---|---|---|
| F11-01 | On 01, 02 and 05 the screen's own recover card and the provider card both show Retry (same server affordance) | DX-S8-A1-2 | OPEN |
| F11-02 | No exhaustive FE map of invalidation reasons or attention kinds; PROVIDER_CHANGED / CONSENT_CHANGED refetch generically | DX-S8-A1-3 | OPEN |
| F11-03 | Consent card local state is per mount (inline vs Expand do not share it) | DX-S8-A1-5 | OPEN |
| F11-04 | AUTH_REVOKED is not retryable under the S7 retry rules; reconnect path waits for the real bridge | DX-S8-B1-12 | OPEN (BR-10) |
| F11-05 | `tooling/snapshot.py` does not track `transcript_read_evidence.json`, the bridge README, `bridge/evidence/*`, `ai-native/evals/*`, `ai-native/benchmark/*` | S8-PLAN §Facts, S8-D1 | OPEN |
| F11-06 | Conformance lane `provider`, benchmark provider lane, cold / warm / expiry / concurrent cohorts, quality and latency | BR-10, BR-98, BR-102 | NOT_RUN |
| F11-07 | Capability cache is per instance (memo in process); a multi-instance deployment re-reads per instance | DX-S8-B1-4 | OPEN |

## S9 amendments (append-only, 2026-10-24, ANX-09)

Status corrections for rows closed by S9-F12; the rows above are not rewritten (DX-278). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines.

- amend F11-01 · **CLOSED · S9-F12-A** · one Retry per failure: the consent / provider card owns it, the screen recover card shows the reason only (01, 05); test `__tests__/s9F12a.test.tsx`; PV13 round 2 F11-01 PASS

## S10 amendments (append-only, 2026-10-24, S10 closeout)

Status corrections for rows closed or re-routed by S10; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Receipts: `phase-reports/S10_CLOSEOUT.md`.

- amend F11-02 · **CLOSED · S10-A1** · exhaustive FE maps of invalidation reasons and attention kinds (`state/live.ts`); test `s10Live.test.tsx`
- amend F11-03 · **CLOSED · S10-A1** · one consent card state per shell, shared by inline and Expand; test `provider.test.tsx`
- amend F11-05 · **CLOSED · lead (DX-298, BR-44)** · contracts snapshot TRACKED covers every `packages/contracts/ai-native/**` file (516 → 631)
