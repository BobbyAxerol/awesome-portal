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
