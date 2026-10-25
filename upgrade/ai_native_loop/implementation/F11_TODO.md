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

## S11 amendments (append-only, 2026-10-25, S11 closeout CL-08)

Status corrections for rows S11 closed, re-homed (DX-299, `phase-reports/S11_REMAP.md`) or kept open; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Owner class in the status: `T`, `Q · PROPOSAL` (consumer done, protected producer change in `UPSTREAM_PROPOSALS.md`), `Q · Q-ACCESS` (Bobby grants a privilege, service, host, install or policy value), `P` (provider-native). Commits: wave 1 `b3a562a1..4fd147ee`, wave 2 `2601281c..ae716bbe`, wave 3 `b75dbf3a..839e2f02`. Receipts: `phase-reports/S11_CLOSEOUT.md`.

- amend F11-04 · **CLOSED · S11-C2** · `AUTH_REVOKED` fails the task, the retry is refused (S7 rule), every cache is invalidated (migration 164 row), a reconnect on a REVOKED connection is refused typed with no `startTurn`; test `apps/control-api/test/ai-native-s11-c2.spec.ts` "S11-C2 · revocation at the gateway between events (F11-04, BR-104 consumer, A: §7.3)"; the live bridge check belongs to BR-102 (P); wave 2
- amend F11-06 · **NOT_RUN · P (BR-10, BR-98, BR-102)** · harness ready: smoke runner test adapter lane PASS 18 · FAIL 0 · NOT_RUN 0, bridge lane without a module NOT_RUN 18 (`PROVIDER_INTEGRATION_KIT.md` §7); live conformance, cohorts, quality and latency need the real provider
- amend F11-07 · **CLOSED · S11-C2** · capability cache with explicit TTL, a bound of 1 024 entries and a shared invalidation key (newest `ai_native.provider_cache_invalidations` row, migration 164; unreadable key → bypass, DX-S11-C2-5); tests `ai-native-s11-c2.spec.ts` "S11-C2 · capability cache TTL, bound and shared invalidation key…" (two instances), `ai-native-s11-c2.db.spec.ts`; wave 2

## S11 wave 5 amendments (append-only, 2026-10-25, S11-D3)

- amend F11-06 · **NOT_RUN · P (BR-10, BR-98, BR-102)** · S11-K3 added live-capable unscripted checks L1 capability, L2 usage receipt, L3 cache receipt, L4 revoked connection (`AN/provider/conformance/live-checks.ts`, switched on by `AI_NATIVE_SMOKE_LIVE_CHECKS`; test adapter self-test PASS 22) and one loader for the smoke and the benchmark provider lane; bridge lane without a module `PASS 0 · FAIL 0 · NOT_RUN 22`, exit 3; test adapter lane 16 `PASS · test adapter`, S02 and S13 `PASS · fixture` (S11-K2); a live run stays P (tests `ai-native-s11-k3-live.spec.ts` ×9)
- amend F11-07 · **CLOSED · S11-C2 (key tightened S11-K3)** · the shared invalidation key of (workspace, actor) is `<row count>:<greatest invalidation_id>` (`cacheInvalidationKey`, repository SQL + memory; the newest-row id stays the fallback), so a revoke stamped by a replica whose clock is behind still moves it (C-L6, DX-S11-K3-5); migration 170 guards the row target; tests `ai-native-s11-k3.spec.ts` "a revoke stamped by a replica…", `ai-native-s11-k3.db.spec.ts`
