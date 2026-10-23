# Phase report ANX-08 · V11 §18.1 template · S8 · provider bridge, consumer side (boundary, consent, materializer, usage v2, benchmark, provider UI)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · 2026-10-23 · written by the lead from the S8-PLAN design, the S8-B1 (+B1-F1), S8-B2, S8-D1 (+D1-F1) and S8-A1 package reports, the PV12 browser round and the lead's lane facts. **Consumer complete; exit gate NOT_MET**: Bobby's provider bridge does not exist at 7818d563 or a5f1fe97 (no provider code under apps / packages / services / deploy; `AN/bridge/provider/**` and `AN/bridge/contract/**` absent; contract `1.0.0-proposed`), so every real-provider lane stays NOT_RUN (BR-10, BR-95…BR-104).

**Phase / title:**
ANX-08 · consumer side of the real provider bridge · a validating boundary that wraps whichever bridge is bound (fixture today, Bobby's adapter later) under `FEATURE_AI_NATIVE_PROVIDER` (off = S7 byte for byte); capability read, model profile selection with no fallback, per-attempt binding `acx_…` as the actor context; eight egress classes, a first-match deployment policy (unset → nothing real admitted) and per-(actor, workspace, profile, classes) consent bound to the policy digest, checked before the turn, before each tool and before every continuation; provider switch only between turns; the context materializer pull port (blocks, messages, tool JSON Schemas, egress and digest re-checked); usage facts v2, cost only from a configured pricing snapshot (typed UNKNOWN otherwise), metrics as numerator / denominator, actor usage; a deterministic benchmark on the fixture lane with `COST_AND_RAG_BENCHMARK.md`; the provider row, switch, consent card and Details Provider drawer.

**Base / HEAD:** pushed head `a5f1fe97` before this sprint. `patches/s8-over-a5f1fe97.patch` (sha256-16 `a7d6da89f1a4a9a0`, 119 `diff` headers, +24 933 −94) lands as 6 commits `aa7d8414..3ea1b8fd` from `commit_plan_s8.py` (guard over the range 128 rows PASS). HEAD after S8: recorded in `COMMIT_PLAN.md`.

**Scope:** control-api `provider/**` (boundary, capability, selection, binding, actor context, egress, consent, axis, gateway hooks, conformance support) and `provider/materialize/**` (port, render, zod → JSON Schema converter, tool schemas), `usage/**` (facts, pricing, metrics, service, controller); migrations 155 and 156; additive `session.contract.ts`, `ids.ts`, `commands.ts`, `session.service.ts`, `session.store/repository/memory-store.ts`, `usage-consumer.ts`, `gateway/agent-gateway.ts`, `ai-native.module.ts`, `config.ts`; contracts openapi (+6 paths), d.ts, snapshot, `ai-native/provider/{samples,fixtures}`, two JSON Schemas, `ai-native/benchmark/*`; frontend `state/provider.ts`, `shell/ProviderPanel.tsx`, one Context hunk per screen, shell mount, maps / client / keys; R2 ledger +6 rows consumed, route_count 323 → 329 (1 existing line changed, DX-263). `AN/bridge/**` untouched; Bobby's folders not created; protected files changed = 0.

**Lanes (server, S8 tree):**

| Lane | Result |
|---|---|
| control-api ai-native specs with the test DB | 39 files, 779 passed, 4 skipped (sample writers / provider lane), 1 todo, 0 DB skipped (migrations 145–156 in order) |
| control-api build `tsc -p tsconfig.build.json` | pass |
| contracts snapshot check | 516 tracked files match |
| frontend ai-native + r2Ledger | 450 passed (after A-F1 and the lead's PV12 round 2 fixes) |
| frontend build | `npx vite build` pass (dist17, dist18) |
| conformance, lane `fixture` | PASS (20 transcripts through the boundary and the real gateway; zod and ajv agree on every fixture and 17 negative probes) |
| benchmark, lane `fixture` | 19 / 19 cases PASS, deterministic, all optimization verdicts NOT_MEASURED (no savings claim) |

Mac: control-api 713 passed / 70 skipped (DB) / 1 todo; every catalog tool (34) converts to JSON Schema and compiles under strict ajv; frontend 450; tsc 0 in ai-native.

**Findings fixed during the sprint:** invalid bridge events kept the S7 handling with the flag on (DX-258); unclassed egress fails closed (DX-259); the S7 usage aggregate collapsed reused provider refs across attempts — two sends read 1 200 tokens instead of 2 400 (DX-260); a pricing snapshot priced receipts recorded before its effective date (DX-261); screen 05 said `provider unavailable` while consent was pending (DX-262); four negative fixtures carried the old expected outcome (regenerated).

**Browser evidence (PV12, stub API on 127.0.0.1:4418, headless Chrome, dist17):**
- Round 1 (dist17): 74 PASS at 1280 / 1440 / 1680 — flag off identical to S7 on 01–06 with zero provider calls; provider row on every screen (`test adapter · scripted, in process`, connections by index); switch only while offered, one POST, 409 TASK_BUSY copy; consent one POST with the shown digest, re-ask on 409 EGRESS_POLICY_CHANGED, no `provider unavailable` on 05 while consent pends; Details drawer (capabilities states, VALID / STALE / REVOKED, Revoke aria-modal with `session_id`, no read while closed); cost and metrics verbatim (PRICED · 0.002210 USD, PARTIAL · 1/2 priced, UNKNOWN reasons, 8200/8600); AUTH_REVOKED / QUOTA / PROVIDER_UNAVAILABLE cards; regression PASS. 2 BUGs → S8-A-F1 (consent heading cut; switch / consent / revoke receipts not announced and the revoke receipt never shown), plus the duplicate generic failure card suppressed when the provider card draws the same failure. Stub zod 720 ok / 0 fail.
- Round 2 (dist18): consent heading wraps at the three widths with a title starting with the question; switch / consent / revoke receipts said once each in the one polite region, the revoke receipt stays visible; AUTH_REVOKED / QUOTA_EXCEEDED show only the provider card with one Retry on 01 / 02 / 05; flag off identical to dist16. Two residuals fixed by the lead with tests (no further round): 01 Activity carried a second polite region beside the provider region (the S1 activity list is no longer live while the provider axis exists, DX-136), and long Details drawer keys ran into their values (`[data-provider-panel] .an-kv .k` wraps). Regression at 1440 PASS; stub zod 523 ok / 0 fail. NOT_RUN: failure cards on 03 / 04 / 06, REAL runtime.

**Lead answers:** Q-01…Q-18 in `S8_OPEN_QUESTIONS` (DX-257). **For Bobby (Q-19…Q-26, none blocks; safe defaults in place):** contract v1.1.0-proposed incl. CI-13 materializer port, CI-14 actor-context resolver, CI-15 `budget_ref`; adapter location + the two-line registration hunk in his PR; egress policy owner and defaults; pricing snapshot; first real provider, dev connection and native fixtures; `budget_ref` enforcement; logout signal; the adapter offers exactly the materializer's tool list (BR-88).

**Gaps:** BR-95…BR-104 open (Bobby / platform); BR-105, BR-106 closed. Follow-ups `F11_TODO.md`. Cost and benchmark: `COST_AND_RAG_BENCHMARK.md` (fixture lane only).

**Reuse report:** the S1 bridge port and FixtureBridge (wrapped, never edited), the ANX-01 gateway / turn worker / retry rules, S7 context plans and packs (the materializer renders them), S2 usage receipts (side table, 145 untouched), the S2-D1 report-generator pattern, the interaction-card grammar for consent, the shell Details drawer and Context panel, `runLabel`-style verbatim values; no new dependency.

**NOT_RUN:** a real adapter, conformance lane `provider`, benchmark provider lane, real receipts and prices, cold / warm / expiry / concurrent cohorts, quality and latency (BR-10, BR-98, BR-102).

**Next:** S9 = ANX-09 acceptance (plan v2).
