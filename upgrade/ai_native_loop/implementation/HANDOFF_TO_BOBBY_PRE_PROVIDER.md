# Hand-off to Bobby before the provider (addendum V1.1-A1 §12)

status: FINAL · written 2026-10-25 by S11-D1 (CL-08, docs only), amended by the lead after wave 4 (F1, G1), CA-23 and the push · single entry point (A: §12.1); every row points to an existing file. Paths are relative to `upgrade/ai_native_loop/implementation/` (this directory, mirror of the IMPL docs) unless they start with `apps/`, `packages/` or `upgrade/`. `AN/` = `apps/control-api/src/ai-native/`, `FE/` = `apps/portal/frontend/src/features/ai-native/`, `WK/` = `apps/portal/backend/src/portal_api/ai_native/`, `A:` = the addendum `AI_NATIVE_LOOP_THANHVUONG_COMPLETE_ALL_EXCEPT_PROVIDER_ADDENDUM_V1_1_VI.md`.

## 1. Summary (A: §12.2)

```text
Handoff status: MODULES_READY_WITH_EXTERNAL_BLOCKERS (2026-10-25, CL-08)
                Every thanhvuong-owned item is implemented and tested on fixture / test adapter /
                test-DB lanes: S11-F1 and S11-G1 landed in wave 4 and the T column of the open-item
                count is 0 + 0 (§4, §5.3). What remains is Q-ACCESS / PROPOSAL / P work for Bobby.
                Not DOMAIN_READY_PROVIDER_PENDING: no real QuantBT integration has run
                (journey B live steps BLOCKED on BR-66; CA-12 / CA-13 / CA-14 upstream halves
                are protected-producer proposals).
Branch / approved base / full HEAD:
                primus-origin/feat/ai-native/anx-00-01-thanhvuong
                base 7818d5631e0da37563bca5715fd46d40b66ef1de (BR-00)
                S11 start 5939a3a5f654b54763207bcfa9b95c3cd8dd161c
                S11 code head cb9577f9995f7eb4d91663835aef0eed89ed5911 (waves 1-4); this hand-off is in the docs commit after it
                (full SHAs per commit: COMMIT_PLAN.md "S11")
Merged to dev/main: NO (Draft PR into dev: body ready in the lead's report; thanhvuong opens it from
                the GitHub compare page because no `gh` CLI exists on the hosts; never merge, DX-308)
AI Native FE + domain backend implemented:
                yes for screens 00-06 and every AI Native domain (§3)
RAG + instructions + context + cache implemented:
                yes: coverage registry, reasoning pipeline, 5 skill packs + 1 runtime pack with
                digests and evals, context ledger, causal admission, compaction, evidence cache
                (wired, REAL reads only), usage invariants (§3.3); model-quality evals NOT_RUN (P)
Provider consumer + test adapter implemented:
                yes: validating boundary, one orchestrator, one egress verdict, revocation between
                events, capability cache with shared invalidation, content pull port, connection
                resolver token; test adapter conformance 18 / 18 PASS · test adapter on the memory
                stores; the same 18 scenarios on the repository stores are a DB spec
                (ai-native-s11-e1.db.spec.ts) that runs only in the server lane; smoke runner swaps
                the adapter by configuration only
QuantBT real integration executed / blocked cases:
                executed: none on a real cell.
                blocked: journey B 1 PASS / 0 FAIL / 7 BLOCKED (Q_ACCESS, BR-66); real Import parse /
                gates / register (F7-10), real dispatch (F8-09), REAL batch paths (F9-05), REAL Hub
                and lineage reads (F10-08), real readout (F5-12), worker cancel on a real runner
                (F14-11); authority lookup / permit / reuse are proposals (BR-14, BR-75, BR-72/73)
Module tests and browser lanes:
                control-api AI Native server lane 1 241 passed / 16 skipped / 1 todo (wave 4, DB specs included);
                frontend lane 646 passed x2; contracts 1 147 passed; snapshot 651; ledger 351;
                journeys A / B / C on the repositories 2 / 2 (ai-native-s11-g1-journeys.db.spec.ts);
                CA-23 same-environment sheet: protected diff 0, research specs 1 799 = 1 799;
                strict browser lane 123 / 123 PASS · fixture (Mac, Q-24);
                worker stdlib unittest (Mac) analysis 96 / preview 56 / runtime 31 OK;
                per-lane CA rows in phase-reports/S11_ACCEPTANCE_CA.md (lanes never summed)
Live provider: NOT_RUN (no receipts; bridge lane of the smoke runner NOT_RUN 18)
Protected diff / policy changes:
                DX-298 (snapshot.py TRACKED + 6 manifest lines) awaiting Bobby's review;
                full-range guard 965 rows at the code head and 1 021 at the docs head 2de007c4, 14 FAIL = the expected policy / immutable-input rows;
                every product path PASS; no protected producer edited (proposals only)
Remaining T-owned defects:
                none: no known open defect, no open T row (§5.3)
Remaining provider-native work for Bobby:
                §5.1 (11 gaps, 2 follow-ups)
Remaining protected upstream/access dependencies, if any:
                §5.2: 43 PROPOSAL gaps + 17 follow-ups; 9 Q-ACCESS gaps + 11 follow-ups
                (F7-16 ledger flag flip needs a manifest approval, DX-313)
Run / test / smoke / rollback entry points: §6
```

Nothing above says only the provider remains: real QuantBT integration is blocked on access (BR-66) and on protected producers.

## 2. Assets (A: §12.1 table)

| Component | Where |
|---|---|
| Git / build | Refs and the DX-298 diff: `phase-reports/S11_CL01_BASELINE.md` §1–§3. Commits and lanes per wave: `phase-reports/S11_CLOSEOUT.md` (base / HEAD line, §3). Commit plans `commit_plan_s11w1.py` … `commit_plan_s11w4.py` (five commits each), `COMMIT_PLAN.md`. Scope policy `SCOPE_MANIFEST.yaml` + `scope_check.py`. Build: control-api `npm run build`; frontend `npx vite build` (server); build IDs are in the lead's server logs, not in this file. Merged to `dev` / `main`: NO |
| Functional completion | §3 below; per item `INTEGRATION_GAPS.md` / `F5…F14_TODO.md` "S11 amendments", `F15_TODO.md`; acceptance `phase-reports/S11_ACCEPTANCE_CA.md` (CA-01…CA-24, Q1 draft at ae716bbe, see `S11_CLOSEOUT.md` §3 for what changed since), `ACCEPTANCE_MATRIX.md` (UXB / VS / HF families, S11-Q1 locators merged; the CA family stays in `S11_ACCEPTANCE_CA.md`, DX-309) |
| Ownership closure | `phase-reports/S11_REMAP.md` (DX-299), `ANX-00_DECISIONS.md` (DX-299…DX-314, DX-S11-<pkg>-n), open items by owner `phase-reports/ANX-09.md` §7 (generated) |
| Provider integration kit | `PROVIDER_INTEGRATION_KIT.md` (ports, registration point, three config modes, egress policy shape, request / event / error fixtures, callback lifecycle, content pull, capability and usage mapping, smoke runner, NOT_RUN list); contract `PROVIDER_BRIDGE_CONTRACT_V1.md`; fixtures `packages/contracts/ai-native/bridge/` |
| RAG / instructions / context | `QUANTBT_RAG_DATA_COVERAGE.md` + `quantbt_rag_field_manifest.json` (mapping 0.4.0), `RAG_COVERAGE_REPORT.md` (generator `tools/gen_coverage_report.py`), `CONTEXT_AND_CACHE_POLICY.md` (context ledger, causal admission, compaction, caches, budget, lexical retention runbook §7), evals `packages/contracts/ai-native/evals/` (`diagnostic-retrieval.v1.json`, `pack-evals.v1.json`, `rag-coverage.v1.json`, `packs-manifest.v1.json`), packs `AN/context/packs/**`, `COST_AND_RAG_BENCHMARK.md` (S8) |
| Runtime / dev | `DEV_CELL_MANIFEST.md` (services, ports, health, flags, settings, identity, smoke verdicts), `apps/control-api/test/ai-native-journeys/dev-cell.manifest.json` + `dev-cell-smoke.mjs`, `JOURNEYS_REPORT.md`, worker runtime and sandbox bounds `WK/README.md` "Worker runtime (S11-B3)" + `WK/ai_native_runtime/config/sandbox.json`, `ACCEPTANCE_AND_RUNBOOK.md` §1–§3 (prerequisites, flags, enable order; S11 state), `RUNTIME_INVENTORY.md`. No secret in the repository: provider credentials, connection handles and the egress policy are configuration Bobby supplies (kit §3) |
| Evidence | Test commands §6; lane results `phase-reports/S11_CLOSEOUT.md` §3; browser receipts `evidence/browser/` (S9, S10, S11 final run `s11-final/` with its build helper); fixture vs real: every PASS in S11 is `PASS · fixture`, `PASS · test adapter`, a Mac worker run or the server test DB; no canonical QuantBT run, no real provider (§8); benchmark environment `COST_AND_RAG_BENCHMARK.md` |
| Operations | Flags and rollback order `ACCEPTANCE_AND_RUNBOOK.md` §2, §4 + §7 below; stop / recovery incident cards `ACCEPTANCE_AND_RUNBOOK.md` §6; backup / restore `BACKUP_RESTORE_DRILL_BR110.md` (drill NOT_RUN); metrics `OPS_METRICS_BR108.md` + ADMIN-only `GET /api/v1/quantbt/ai-native/ops/metrics`; retention runbooks (lexical builds `CONTEXT_AND_CACHE_POLICY.md` §7, staging cleanup `WK/README.md`); rollback never deletes canonical runs (down sections retain data) |
| Remaining work | §5.1 provider-native, §5.2 protected upstream / access, §5.3 T-owned, each listed apart |

## 3. What is implemented and tested (module view)

Labels follow A: §10.1; the per-item receipts are in the S11 amendments. Every screen action below is published as a server affordance with a typed reason and re-checked at the execution path (DX-304).

### 3.1 Screens 00–06 (`FE/**`)

- **00 Loop map:** `Discuss a run` opens 05 cold entry; step strip session-aware.
- **01 Start research:** draft controls open 02; `+ Actions` nine rows with spec reasons; one `Indicators, helpers and alphas` dialog; `Edit brief` saves an append-only brief revision against the revision read (F15-25, F1).
- **02 Write:** cold-entry `Import source` (BR-49), declared version (BR-59), Path B draft from an analysis (BR-115), send kinds from server affordances (BR-114), evaluation scope banner + retrospective switch with reason (BR-112), queued previews (F7-09), truncation note (F14-01), plot body at 1280 (F7-21), analysis cancel (S10); effort level row from `axes.effort_level` with typed absence (F15-27, F1).
- **03 Refine:** Inputs provenance and required pins (BR-60, no default invented), latest Check after reload (BR-61), Problems lines from the AI Native parse (F7-18 AI side), one Check module shared with 06.
- **04 Verify:** person-only plan inputs → READY (BR-71), batch window sets, contract pins, consented continuation START / STOP driven by the open page (BR-76), stranded intent state and manual reconcile (F8-10), run-status projection row (F14-05), recover default node (F9-07); e2e of plan inputs → READY → continuation on the strict lane (F15-24, F1).
- **05 Read results:** evidence axis and lane from receipts (BR-34 T half), one Replay (F5-21), chart from the MARKET pin, Indicators / Plots / Source / Expand table (F5-22), Retry review and prepare (F5-27), units shown only when published (F5-18 / F5-19); `Compare with baseline` reads five comparability facts, values NOT_COMPUTED (F15-26, F1).
- **06 Next version:** branches (BR-85), capsule list / server selection / import with redaction receipt (BR-116, BR-83), Check from 06 (F10-05), usage totals by capability (BR-101); 06 capsule list / import e2e on the strict lane (F15-24, F1).
- **Cross-cutting:** required no-op sweep (no shipped string blames a wave or a backend), entry resolver `/research/quantbt/ai-native/enter` with return context, provider-absent / incompatible states, Q-23 contrast inside AI Native, flag-off pages (04 hook-order bug fixed).

### 3.2 Domain backend (`AN/**`, migrations 159–164, 166, 167)

Drafts / authoring (static contract parse, contract read, latest validation, ANALYSIS origin, cold entry) · gateway (one gate on every attempt path incl. retry reuse and v0, task kinds, flags, membership revocation, replay before flag refusal, config-aware catalog) · worker runtime (file staging transport, durable cancel, run-status projection, preview SSE, sandbox profiles, package check, staging cleanup) · memory (causal cutoff refusal, evaluation scopes, research branches, capsule list / selection / import, usage totals) · experiments (human-only READY, consented continuation, stranded sweep) · readers (evidence axis from receipts, public-shape checks, consumer fixtures with provenance, AI-side fair share) · operations (metrics registry + ADMIN read, committed-write counter, dev-cell manifest / smoke, in-process boots and journeys).

### 3.3 RAG, instructions, context, cache (A: §4)

Coverage measured three ways from code (`AN/context/rag-coverage.ts`, 12 groups, every read operation has a tool or a typed state); reasoning pipeline with comparability axes (`AN/context/reasoning.ts`, cases DR-01…05); 5 skill packs + `builtin_delta_rsi_v1` runtime pack with version, digest, changelog and eval refs, verified at load (`AN/context/packs/**`), prompt-injection negatives; context ledger on every plan (trust, scope, cutoff, inclusion, tokens, exclusions, budget 32 000 reported, never silently truncating), alpha-switch and user isolation, causal admission for 5 item kinds, attachments / notes as refs under the cutoff; compaction inherited by branches; evidence cache on REAL reads (membership re-check, revision invalidation, causal reads live); usage dedupe on `(request, usage_revision)` with a property test, UNKNOWN never 0. Quality with a real model: NOT_RUN (A: §10.3, F15-16).

### 3.4 Provider consumer (A: §5)

`PROVIDER_INTEGRATION_KIT.md` §1–§7. Conformance scenarios S01…S15 + O1…O3 through `ProviderTestAdapter` → `ValidatingBridge` → real gateway and services on the memory stores; since S11-E1 the same scenarios also run on the repository stores in `ai-native-s11-e1.db.spec.ts` (server lane only, skipped on the Mac). Smoke runner `node dist/ai-native/provider/conformance/smoke.cli.js`: test adapter lane PASS 18 · FAIL 0 · NOT_RUN 0; bridge lane NOT_RUN 18 until Bobby's module exists.

## 4. Ownership closure

- CL-01 re-homed 79 gaps and 67 follow-ups (DX-299). After S11 (`tools/gen_open_items.py --check`): gaps 120 rows, 57 closed, 63 open (P 11, PROPOSAL 43, Q-ACCESS 9, DECISION 0, T 0); follow-ups 30 open (P 2, PROPOSAL 17, Q-ACCESS 11, T 0); S11 closed 19 gaps and 73 follow-ups.
- Every former B_CONTRACT row is closed by T code (BR-49, BR-59, BR-60, BR-61, BR-112, BR-113, BR-114, BR-115, BR-116); every former DECISION row is closed or re-homed (BR-71, BR-76, BR-83, BR-85, BR-97, BR-101 closed; BR-109 DECIDED by A: §8 Q-24; BR-111 → Q-ACCESS by A: §8 Q-18).
- Decisions taken without asking (A: §8): `S11_CL01_BASELINE.md` §5; S11 decisions DX-299…DX-314 and 99 package decisions in `ANX-00_DECISIONS.md` (S11 section).

## 5. Remaining work, in three separate lists

### 5.1 Provider-native (Bobby, P)

| Id | What Bobby does | Consumer already done |
|---|---|---|
| BR-10 | Real adapter module under `AN/bridge/provider/**` exporting `AI_NATIVE_PROVIDER_ADAPTERS`; two additive lines in `AN/ai-native.module.ts` (kit §2) | port, validating boundary, registration point, smoke runner |
| BR-96 | Credential custody, connection lifecycle, CI-01…CI-15 acceptance | capability service, typed absences |
| BR-102 | First real provider, dev connection, native fixtures; run the smoke runner bridge lane | 18 scenarios with the test adapter |
| BR-82, BR-88, BR-98, BR-99 | Real qualification / cost / latency, native usage and cache-token mapping, pricing / quota / billing signals, `budget_ref` enforcement | usage v2 upsert per revision, `fixtures/native_usage_*_shaped.json`, `fixtures/cache_*.json` |
| BR-95 | The adapter calls the content pull port after `startTurn` (kit §5) | `AiNativeContentPullPort`, `pullContent`, refusal mapping |
| BR-103 (PB-C2-2) | Optionally bind `{ provide: AI_NATIVE_CONNECTION_RESOLVER, useClass: <resolver> }` in the adapter providers | token, `"default"` fallback, invalid handle → typed absence |
| BR-117 | A bridge operation `exportCapsule(binding, manifest_ref, classes)` returning a receipt id | gates external → connection → rule → consent, typed refusal `PROVIDER_EXPORT_TRANSPORT_ABSENT` |
| BR-118 (PB-C2-1) | Add the five-row pull refusal → bridge error table of kit §5 to the bridge contract (CI-13b) | `materializeRefusalToBridgeError`, every row `NONE_DISPATCHED` |
| Egress policy for a real profile (BR-97 residual) | Set `AI_NATIVE_EGRESS_POLICY` with a rule for the real `REAL_PROVIDER` profile (kit §3) | one verdict on every send path; without a rule nothing leaves |
| F11-06, F15-16 | Live conformance cohorts, quality and latency; model quality of packs, diagnostic retrieval and compaction | harness, rubric cases and budget-config interface |

### 5.2 Protected upstream and access blockers (Bobby, minimal requests)

**PROPOSAL** (AI Native consumer finished and fail-closed; the minimum producer change, with path, reproduction and safe behaviour, is in `UPSTREAM_PROPOSALS.md` unless marked *here*):

| Id(s) | Minimum producer change | Where |
|---|---|---|
| BR-14 / BR-63 (F8-10 AI side done) | `GET research/runs?client_intent_id=` owner-scoped, or a lookup step before admission | §5 |
| BR-75 (+ BR-64 for a server-side continuation) | optional `permit {approval_id, expires_at_utc_ms, digest}` checked in the run-create transaction | §5 |
| BR-72 / BR-73 | authority-confirmed reuse read; workspace lookup by requested-spec digest | §5 |
| BR-64 / F8-11, BR-65 / F8-12 | actor-scoped setup-options / catalog / progress entries; run-setup composition exported as a service | §5 |
| BR-67 / F8-13, BR-70 / F8-08, BR-13 | keep the native intent-conflict code; `create(…, { signal })`; admission scope beyond p17 | §5 |
| BR-20, BR-21, BR-22, BR-23, BR-57 / F7-06, BR-81, BR-87 | scope-only research reads; `readStored`; `WhatIfBasisSchema` export; Run Library revision / ETag; scope-only analysis digest; evidence-ready read or event; Hub read of a stated revision | §1 |
| BR-11, BR-52, BR-50 / F7-01, BR-51 / F7-02, BR-62 / F7-18 | scope-only source text; scope-only parse / gates; stdlib-only loader; bound-helper call; `span` on the analyser gate row | §1, §2 |
| BR-17 / BR-39 / F6-07 | scope-only bounded dataset bars read | §1 |
| BR-25 / F5-04, BR-69 / F8-07, BR-77 | publish the 17 NOT_PUBLISHED canonical fixtures | §1 |
| BR-12 / BR-74 (F9-06 AI side done) | scope-only occupancy / queue read and one admission charging AI reservations to the same slots | §1 |
| BR-34 / F5-30, F5-18 / F5-19 | `lane` / `revision` query on the Evidence route; `target_notional_currency` and a `unit` beside each passport / v2 value | §1 |
| BR-80 / BR-89 (P6) | scope-only native run status read or status-change event | §3 |
| BR-36 / F6-01 (P1), BR-47 / F6-09 (P2), BR-54 / F7-05 (P4), BR-37 (P5, optional) | compose service `ai-native-worker`; worker image from the source tree; templates copy in the control-api image; remote-worker ingress only if wanted | §3 |
| BR-15 (optional), BR-16 (confirm), BR-113 (optional zod export) | no V1 change needed; confirm or close | §1 |
| BR-09 | one journey descriptor row in `apps/control-api/src/research/foundation.service.ts` (`research.journey_descriptor_registry` row + SHA) linking `/research/quantbt/ai-native/enter?target=ai_native_loop&from=quantbt` (`requires_run false`) | *here* (S11-A1) |
| BR-18 | one feature entry in `apps/portal/registry/registry.json` + `links.v1.json`, route `/research/quantbt/ai-native`, availability from the AI Native flag | *here* (S11-A1) |
| BR-86 | one link per protected run screen (`apps/portal/frontend/src/research/` Run Library, Run Progress, Execute Replay, Evidence Hub, Alpha Import, New Run), e.g. Evidence Hub `…/enter?target=ai_native_read&from=evidence_hub&from_ref=<runId>`; 05 then shows `Back to Evidence Hub` | *here* (S11-A1) |
| BR-19 | confirm or re-home the owner labels (`claude`) of the AI Native rows in `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json` (348 rows, 14 added by S11); no code depends on them | *here* (S11-A1) |
| BR-100 (PB-C2-3) | a platform logout / identity-change signal calls `AiNativeCapabilityService.invalidatePersisted(scope, "IDENTITY_CHANGED")`; today the server-detected actor mismatch and `AUTH_REVOKED` invalidate | *here* (S11-C2) |

**Q-ACCESS** (a grant, not code):

| Id(s) | Minimal grant | Unblocks |
|---|---|---|
| BR-66 (F5-12, F7-10, F8-09, F9-05, F10-08, F14-11, F15-18) | a dev cell: the five research flags, a dispatching portal-api / NATS / worker, an ADMIN test identity in the AI Native workspace, an imported alpha binding (p17); the smoke (`DEV_CELL_MANIFEST.md` §5) lists every missing row | journey B, CA-12 / CA-13 / CA-14 real halves, every real QuantBT row, live executors B4 / B6–B8 |
| BR-38, BR-46 (F6-10), F15-03 | a container runtime for the worker / preview (profile P3) and replicas or a deployed worker | isolation proof (now NOT_PROVEN), real multi-replica cancel |
| BR-24, BR-107, BR-119 | owners, window values and permission to run the dry-run-by-default retention / cleanup jobs on a cell; the capsule retention value | retention enforcement (nothing is deleted today) |
| BR-110 | pg client tools and a disposable database for the drill | backup / restore proof |
| BR-111 | a resource envelope for a server load run | test-DB load profile |
| BR-48 (F6-11) | pytest with the dev extras on a CI cell | the pytest worker lane (the stdlib lane stands) |
| F7-16 | approval to flip existing R2 ledger rows (`unused_capability`) beyond the append-only rule | ledger accuracy for the consumed S4 routes |

### 5.3 Remaining T-owned work (thanhvuong, not hidden)

None open. The rows the draft listed here were closed in wave 4 and CL-08 (details in `F15_TODO.md`):

| Id | Item | Closed by |
|---|---|---|
| F15-24 | e2e on the strict lane: 04 plan inputs → READY → continuation; 06 capsule list / import | S11-F1 walkers `s11f-*`, 123 / 123 PASS · fixture |
| F15-25 | brief revision write for 01 `Edit brief` | S11-F1, migration 167 |
| F15-26 | baseline comparability read for 05 `Compare with baseline` | S11-F1 |
| F15-27 | effort level on the session snapshot | S11-F1 |
| F15-30, F15-31, F15-32 | Q1 observations OBS-1 / OBS-2 / OBS-3 | decisions DX-S11-F1-6 / 7; OBS-3 implemented (sticky STOP `APPROVER_MEMBERSHIP_ENDED`) |
| F15-34 | CA-23 same-environment regression sheet on the server | lead, `phase-reports/S11_CA23_RESULT.md` (real-run half stays BR-66 / BR-04) |
| F15-35 | acceptance fragment | lead: locators merged, CA family kept apart (DX-309) |
| F15-36 | S11 strict-lane receipts and the macOS build helper | lead: `evidence/browser/s11-final/` |
| F15-21 | DB-lane variant of the journeys harness | S11-G1, server test DB 2 / 2 |
| F15-23 | cutoff binding for evidence reads | DECIDED DX-311 (causal evidence reads stay live) |
| F15-28 | stale `VS_G` journey note | lead (text) |
| F15-02 | per-attempt budget at the gateway | DECIDED DX-310 (one authority per execution service) |
| F15-22 | screen for the ops metrics read | DECIDED DX-312 (no hi-fi screen; API-only) |
| docs | `ACCEPTANCE_MATRIX.md`, `ACCEPTANCE_AND_RUNBOOK.md`, `COMPATIBILITY_MATRIX.md`, `UPSTREAM_PROPOSALS.md` | lead + S11-D2 (S11 state; A1 / C2 blocks appended as §6 / §7) |

## 6. Run, test, smoke and rollback entry points

No command needs a cookie, a key or a personal path. Commands that need a database name a fresh test database; nothing below listens on a port or reaches a provider.

```bash
# control-api (Node 20)
cd apps/control-api
npm ci
npm run build
npx tsc --noEmit -p tsconfig.build.json
npx vitest run test/ai-native                                   # memory lane; DB specs skip
TEST_DATABASE_URL=<fresh test database URL> npx vitest run test/ai-native   # DB specs, upgrade 154 -> latest, flag-off DB (route total 98), journeys on PostgreSQL
npx vitest run test/ai-native-flag-off.spec.ts test/ai-native-flag-off.db.spec.ts test/ai-native-upgrade.db.spec.ts   # rollback / flag-off lane

# migrations: the existing runner apps/control-api/src/cli/migrate.ts (ACCEPTANCE_AND_RUNBOOK.md §1 row 2), up only;
# S11 adds 1723680000159 … 164, 166 and 167 (165 unused, never applied, DX-314); down sections retain data

# provider conformance smoke (after npm run build)
node dist/ai-native/provider/conformance/smoke.cli.js                       # test adapter lane, expect PASS 18 · FAIL 0 · NOT_RUN 0
node dist/ai-native/provider/conformance/smoke.cli.js --only=S14_USER_REVOKED,O3_PROVIDER_RETRY_NEVER_RERUNS --json
AI_NATIVE_SMOKE_ADAPTER=bridge AI_NATIVE_SMOKE_BRIDGE_MODULE=<built adapter module> AI_NATIVE_EGRESS_POLICY='<policy JSON>' \
  node dist/ai-native/provider/conformance/smoke.cli.js                     # Bobby's bridge lane (kit §7)

# dev-cell smoke (offline by default; never starts anything)
node test/ai-native-journeys/dev-cell-smoke.mjs                             # typed READY / MISSING_* / NOT_REACHABLE, exit 2 while NOT_READY
node test/ai-native-journeys/dev-cell-smoke.mjs --probe-network             # probes declared hosts only
npx vitest run test/ai-native-s11-c3-journeys.spec.ts test/ai-native-s11-e1-journeys.spec.ts   # journeys A / B / C in process

# frontend
cd apps/portal/frontend
npm ci
npx tsc -b                                                                  # 0 errors in features/ai-native
npx vitest run src/features/ai-native src/execution/r2Ledger.test.ts src/execution/disabledReason.test.ts src/styles/tokens.test.ts
npx vite build --outDir <dist dir>                                          # case-sensitive FS; on macOS use evidence/browser/s11-final/build_a1.mjs
AI_NATIVE_E2E_STRICT=1 AI_NATIVE_E2E_BASE_URL=http://127.0.0.1:4418 AI_NATIVE_E2E_OUT=<out dir> AI_NATIVE_E2E_DIST=<dist dir> \
  npx playwright test -c e2e/ai-native/playwright.config.ts                 # strict lane, serves the build through page.route, expect 123 / 123

# contracts and worker
cd packages/contracts && npm test                                           # 1 147 passed
cd apps/portal/backend/tests/ai_native/analysis_worker && python3 -I -B -m unittest discover -s . -t .   # likewise preview_worker, runtime_worker
```

- Enable order and smoke checks: `ACCEPTANCE_AND_RUNBOOK.md` §3; S11: `FEATURE_AI_NATIVE_BRANCHES` needs `FEATURE_AI_NATIVE_CONTEXT_V1` on; `FEATURE_AI_NATIVE_CAPSULE_IMPORT` gates the capsule import routes only.
- Rollback: flags only, never a down migration (`ACCEPTANCE_AND_RUNBOOK.md` §4). S11 delta: turn `FEATURE_AI_NATIVE_CAPSULE_IMPORT` and `FEATURE_AI_NATIVE_BRANCHES` off first (rows kept, reads gone), then the §4 order; a continuation stays ACTIVE in the database but nothing steps without an open page and route 12 (`FEATURE_AI_NATIVE_BATCH` off stops it). Flag off is byte-identical to 5939a3a5 (flag-off specs).
- Server commands of earlier lanes: `evidence/lanes/SERVER_COMMANDS.md`; CA-23 sheet: `phase-reports/S11_CA23_REGRESSION_PLAN.md`.

## 7. Operations deltas of S11 (also folded into `ACCEPTANCE_AND_RUNBOOK.md`)

- Flags: `FEATURE_AI_NATIVE_BRANCHES`, `FEATURE_AI_NATIVE_CAPSULE_IMPORT` (default `"false"`); setting `AI_NATIVE_CAPSULE_RETENTION_MS` (0 = NO_POLICY).
- Worker: `FILE_STAGING` transport is bound when the analysis or preview flag is on, `AI_NATIVE_ARTIFACT_ROOT` is set and the local runner is off; without a fresh worker heartbeat it is unavailable (503 typed). Sandbox limits `WK/ai_native_runtime/config/sandbox.json`.
- Stop / recovery: analysis cancel works across runners through durable cancel requests; stranded dispatch intents become OUTCOME_UNKNOWN and are reconciled by a person; a continuation stops for good on steer, supersede, expiry, revoke, pause or a node failure.
- Backup / restore: `BACKUP_RESTORE_DRILL_BR110.md`, drill NOT_RUN; its expected counts (67 tables / 105 triggers, C3's base) predate migrations 164 and 167, which add one table each (static count 69): recount when the drill runs (D2-…, `ACCEPTANCE_AND_RUNBOOK.md`).
- Retention: lexical builds (migration 163, dry run, owner-only), staging cleanup (`cleanup_staging.py`, dry run), capsules reported only; nothing deletes by itself.
- Metrics: in-process registry, ADMIN-only read, `db_write_rate` counter; no platform export.

## 8. Evidence: fixture versus real

| Kind | What it proves | Where |
|---|---|---|
| `PASS · fixture` | contract / service / UI behaviour on labelled fixtures, memory stores or the scripted run authority (labelled a test double) | control-api specs, FE vitest, strict browser lane |
| `PASS · test adapter` | scripted model events through the real gateway, services and stores | `ai-native-s11-c2.spec.ts`, `ai-native-s11-e1.db.spec.ts`, smoke runner |
| server test DB | migrations, constraints, repositories on PostgreSQL | server AI Native lane per wave (`S11_CLOSEOUT.md` §3) |
| Mac worker run | the real stdlib Python worker and sandbox on the Mac (memory cap skipped on darwin) | worker unittest, `ai-native-s11-c3-boots.spec.ts` F6-15 |
| real QuantBT / real provider | nothing yet | NOT_RUN, §5.1 / §5.2 |

## 9. DX-298 transparency (A: §2.4)

`phase-reports/S11_CL01_BASELINE.md` §2 gives the manifest before / after (one 6-line hunk making `packages/contracts/tooling/snapshot.py` editable for additive `TRACKED` entries of `packages/contracts/ai-native/**`), the basis (thanhvuong's approval of 2026-10-24, the DX-24 TRACKED_LIST hunk already approved since ANX-00) and what reopens if Bobby rejects it (BR-44, F6-08, F7-08, F10-09, F11-05). S11 used the same scope for its new contract files (snapshot 631 → 637 → 646 → 651). §3 gives the full-range guard with the policy included (no directory excluded) and the table of the 14 expected FAIL rows. Bobby has not reviewed DX-298.

## 10. A: §14 checklist, as it stands

| Check | State |
|---|---|
| In-scope backend / UI / AI-side work owned by thanhvuong, none waits for codex | yes (DX-299; no B_CONTRACT row open) |
| RAG, packs, context, memory, causal controls, cache-aware consumer with code, content and tests | yes; model-quality NOT_RUN (P) |
| Part B requests and follow-ups reconciled, producer dependencies split out | yes (S11 amendments, §5.2) |
| Flows without a real provider run by tools / manual path | yes in process (journeys A, C; B in process to its first live step); real cell blocked (BR-66) |
| Native QuantBT receipts vs fixture evidence kept apart; partial gate never called core PASS | yes (§8; no native receipt exists) |
| No-op / required-disabled / empty / recovery states complete | yes (the three F1 controls landed in wave 4) |
| Sandbox / permission / gateway / idempotency / rollback evidence, no blanket P1 exception | yes for the in-process sandbox and gateway; container isolation NOT_PROVEN (Q-ACCESS) |
| One read model; reload / reconnect / late responses never duplicate or mix users | yes (fencing tests, Q1 CA-18, Q1-D1 fixed) |
| Provider kit sufficient without rewriting domain / RAG / UI | yes (`PROVIDER_INTEGRATION_KIT.md`) |
| Provider work, upstream / access blockers and T debt in three groups | yes (§5.1–§5.3) |
| Full HEAD / build / tests / diff / scope recorded; DX-298 permission stated | yes: code head cb9577f9995f7eb4d91663835aef0eed89ed5911, per-commit SHAs in `COMMIT_PLAN.md`, lanes in `S11_CLOSEOUT.md` §3; build IDs stay in the lead's server logs; DX-298 in §9 |
| Not merged into `dev` / `main`; no production / live provider enabled | yes |
