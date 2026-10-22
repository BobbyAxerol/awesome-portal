# INTEGRATION_GAPS — requests to Bobby (V1.1 §11.5 schema)

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · 2026-10-19. **Bobby 2026-10-19 (via Vuong):** BR-01…BR-09 are thanhvuong's own call, no Bobby decision needed; only BR-00 (SHA/ref) and pushing to primus-origin wait for Bobby. BR-10 stays with Bobby's own schedule. One block per request; `gap_id` BR-nn; `baseline_commit` is filled at day N. Resolved rows move to the bottom with the answer and date.

| gap_id | title | needed by | affected actions | safe behaviour until resolved |
|---|---|---|---|---|
| BR-00 | Full SHA + ref; promote `docs/research-loop-plan` into `dev` or write the baseline exception | day N | all | **ANSWERED 2026-10-22**: `primus-origin/docs/research-loop-plan` @ `7818d5631e0da37563bca5715fd46d40b66ef1de` (head of the branch, not an ancestor of `dev`); recorded in START_RECEIPT as Bobby's exception baseline |
| BR-01 | Keep the server checkout and `git switch -c` | day N | bootstrap | **SELF_DECIDED**: switch in the existing checkout once clean |
| BR-02 | Hi-fi pack P4 enters the implementation branch | day N | §16.1 docs updates | **SELF_DECIDED**: copy the 24 pack files from bundle `9f8aef86a269849c` into `upgrade/ai_native_loop/hifi/` as the first commit on the branch (immutable input), then the §16.1 doc updates as separate commits |
| BR-03 | Bridge contract v1 | N+2 | ANX-01 chat turn | **SELF_DECIDED**: in-process TypeScript interface in control-api (`AgentBridgePort`) with an HTTP binding spec kept in the contract doc; exchange loop owned by the AI Native gateway (bridge = one model exchange per call); Bobby implements a provider adapter behind the same port later; FixtureBridge ships first |
| BR-04 | Dev cell for real QuantBT reads/runs | N+8 (NA-05) | every real QuantBT read/run | **SELF_DECIDED within the thanhvuong account**: disposable Postgres cell via `scripts/control-api-test.sh`, rootless compose cell on a free loopback port for control-api + portal-api + worker (no AppArmor, no sudo), identity test created through the API seed path, no DNS hostname (loopback + SSH tunnel only); anything needing sudo/DNS stays `NOT_RUN` with a note · **NA-05 status 2026-10-23:** the REAL path (`ResearchEvidenceReader`) is implemented and unit-tested against a stubbed upstream service; no cell with a QuantBT run readable by the thanhvuong actor exists yet, so the real integration row stays NOT_RUN and the slice is exercised on the labelled FIXTURE path (`FEATURE_AI_NATIVE_FIXTURE_EVIDENCE=true`, one session never mixes the two). Needs: a dev cell with at least one completed Delta run in a workspace where thanhvuong is a member |
| BR-05 | Preview/analysis loader | N+19 | preview, E1 analysis | **SELF_DECIDED**: OD-4 option A, server-side in the Python worker; the loader is consumed through a thin AI Native wrapper module that imports the existing analyzer without modifying it |
| BR-06 | Admission reconcile | N+25 | Approve & run, Run the rest | **SELF_DECIDED** consumer side: idempotency key + lookup by request key on the run-create/progress contracts; if the producer lacks lookup, typed `UNKNOWN_ADMISSION` and a Q_UPSTREAM_REQUEST row at that time |
| BR-07 | Chart library, DB prefix, MinIO prefix | N+3 | chart shell, migrations | **SELF_DECIDED**: echarts (existing dependency) behind `ChartAdapter`; tables `ai_native_*`; artifact prefix `ai-native/<workspace>/` in the existing artifact store |
| BR-08 | Scope guard | N+2 | PR gate | **SELF_DECIDED**: `scope_check.py` run by hand before every push and from `npm test` of the AI Native packages; CI wiring offered to Bobby as an optional patch (control-plane) |
| BR-09 | Journey descriptor AI Native cards (`requires_run false`, VD-V50-X-11): descriptor is code + immutable `research.journey_descriptor_registry` row + SHA check (`foundation.service.ts:43`), Backtest-owned | N+10 | Loop Map card on the Journey | **Q_UPSTREAM_REQUEST** (re-classified after package C, DX-21): Bobby patches descriptor + registry row when convenient; fallback: AI Native routes reachable through the QuantBT module tab and subnav link |
| BR-18 | Feature Registry nav entry for AI Native (`apps/portal/registry/*.json`, protected). **Still true on 7818d563: yes**; grep `ai-native\|ai_native` over `7818d563:apps/portal/registry/*.json` = 0; only `QUANTBT_RESEARCH` is registered (`7818d563:apps/portal/registry/registry.json:76`, `links.v1.json:8`) | N+10 | sidebar/command palette entry | **Q_UPSTREAM_REQUEST**: Bobby adds the registry entry; fallback: QuantBT subnav link (additive hunk) |
| BR-19 | R2-0 capability inventory rows for the 11 AI Native routes (`upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json`, execution-loop ledger owned by codex/Bobby). The gate `apps/portal/frontend/src/execution/r2Ledger.test.ts` re-derives every control-api route and fails on a missing one, so the rows are appended (owner/test_owner `claude`, `route_count` 253 → 264) as an approved additive hunk (DX-57) | day N | frontend test suite green | **Q_UPSTREAM_REQUEST (confirm)**: Bobby/codex confirm the owner labels or re-home the rows; no code depends on them |
| BR-10 | Minimal real bridge (milestone B) | ASAP | provider-dependent tests | FixtureBridge |
| BR-11 | G1 authorized source read for the agent (server-side, never raw bytes to the browser; `research-foundation.openapi.json:6`). **Still true on 7818d563: yes**; the 5 alpha-import operations are unchanged and `$defs/SourceResponse` returns `source_file_ref`, `source_digest`, `analysis_digest`, `parse_ok`, `expires_at_utc_ms`, `mirror`, no text (`7818d563:packages/contracts/schemas/research-alpha-import.v1.schema.json`); no other of the 63 research operations returns source | N+10 | 02/03 read source, 06 diff | T reads source inside the Python worker through the existing analyzer path; browser gets AST/summary only |
| BR-12 | G3 shared manual+AI resource admission in Research (only an execution shared-admission table exists). **Still true on 7818d563: yes**; execution tables `7818d563:apps/control-api/migrations/1723680000014_execution-shared-admission.sql`, `1723680000033_execution-profile-wide-shared-admission.sql`; research has `research.scheduler_fairness` (`1723680000039_research-durable-scheduler.sql:61`) and a per-run utility slot for freeze verify (`apps/control-api/src/research/utility-verify-admission.service.ts`), no read of queue position or `WAITING_RESOURCE` (grep over 23 research openapi files = 0) | N+29 | ANX-06 fairness | T counts AI jobs in `ai_native_budget` and serialises AI dispatch to one heavy job; manual jobs unaffected |
| BR-13 | Run admission accepts only built-in P04 Delta alpha, intent NEW, role ADMIN (GAP-A1 run admission). **Still true on 7818d563: partly**; imported AlphaVersions now admit through the restricted adapter `p17.imported-signal-notional.v1` when `FEATURE_RESEARCH_IMPORTED_EXECUTION=true` (default false), added in 5a5c79b7fa5f871ae0f2f01dd5b6ce6e133d3619 (`7818d563:apps/control-api/src/research/run-admission.service.ts:68`, `:186-235`); intents `CLONE_FOR_EXPERIMENT` and `REPRODUCE_EXISTING` accepted when parent-bound (`run-create.service.ts:72-77`); `ADMIN` still required (`run-admission.service.ts:161`) | N+25 | ANX-05 canonical run for imported/AI-written alphas | Quick Probe runs only on the Delta built-in in dev; imported alphas typed `ADMISSION_NOT_OPEN` (matches OD-2 `PROFILE_NOT_OPENED`) unless the dev cell turns IMPORTED_EXECUTION on and the actor is ADMIN |
| BR-14 | Command lookup by identity on run create (`research.command_dedup` table unused; replay only inside the 600 s preflight window). **Still true on 7818d563: yes**; grep `command_dedup` in `7818d563:apps/control-api/src` = 0 (table at `migrations/1723680000037_research-schema-foundation.sql:431`); admission with preflight freshness runs before replay detection (`apps/control-api/src/research/run-create.service.ts:89`, `:446-449`; `run-admission.service.ts:130`); no GET parameter named `*intent*`, `request_key` or `command*` in any research contract | N+25 | reconcile after lost response | `client_intent_id` re-POST within window; outside window typed `UNKNOWN_ADMISSION`, user reads Run Library (extends BR-06) |
| BR-15 | Journey descriptor revision 5 + `requires_alpha` on the live server vs revision 3 in d3d99f26; no `/navigation/resolve`. **Still true on 7818d563: partly**; the mismatch half is CLOSED_UPSTREAM: revision 5 with sha256 `7e408074…c9be`, the value the pack scanned, added in d1e0b83986055fadf6876ee9241cee6cb9397cc1 (`7818d563:apps/control-api/src/research/journey.descriptor.v5.ts:11`; `migrations/1723680000092_research-journey-descriptor-v5.sql:7-8`), and `requires_alpha` in revision 4, added in a293b4a2e6622ef80527778e87fb6b2fb922e82d (`journey.descriptor.v4.ts:14`, `:31`); the resolver half stays true: grep `navigation/resolve`, `return_context` over `apps` and `packages` = 0 | N | Start Receipt, cold entry, resolver | T builds the AI Native resolver client-side like `screenRoutes.ts`; descriptor rows additive on revision 5 as revision 6 |
| BR-16 | Openapi drift: CSRF header `x-csrf-token` declared vs `x-portal-csrf` used; three writes undocumented; schema files `schemas/research-alpha-import.v1`, `research-requested-spec.v1/v2` absent from the branch. **Still true on 7818d563: partly**; header name CLOSED_UPSTREAM in 659bcf6b3dfc823601e58be1c00da5a3b685e48d, 0 `x-csrf-token` left and 12 writes declare `x-portal-csrf`; undocumented protected writes grew from 3 to 5: report export create, RC draft PATCH, RC seal, final-audit create, window suggestions (`7818d563:apps/control-api/src/research/report.controller.ts:60`, `release-candidate.controller.ts:64`, `:84`, `final-audit.controller.ts:39-43`, `run-setup.controller.ts:57-61`); schema files CORRECTED: present at d3d99f26 and at 7818d563, only the old archive omitted them (`git cat-file -e d3d99f26:packages/contracts/schemas/research-alpha-import.v1.schema.json`) | N+3 | contract codegen, consumer tests | consumer uses the code header on all 17 writes; requested_spec typed from the schema files |
| BR-17 | No bar/OHLCV viewport reader for research (only `GET /api/v1/research/datasets` with symbols). **Still true on 7818d563: partly**; metadata reads now exist, unflagged: `datasets/catalog-v2`, `{dataset_id}/symbols`, `{dataset_id}/bar-metadata`, added in 8829f7a03dad10d650b5be01067feb7205e78ddb (`7818d563:apps/control-api/src/research/dataset-index.controller.ts:143`, `:151`, `:187`); `BarMetadata.bars` is an integer count, so no research operation returns bar values (`packages/contracts/openapi/research-dataset-index.openapi.json` `BarMetadata`) | N+16 | ANX-03 candle context, preview bars | T reads coverage and warmup from `bar-metadata`, and adds a consumer extension in the Python worker reading bar values through the existing dataset loader (read-only, ACL from workspace), exposed as `ai-native/market/bars` |
| BR-20 | PortalUser-only research reads: `ResearchAlphaImportService.list` / `listPage`, `ResearchProgressService.read`, `ResearchFoundationService.atlas`, the methodology `claims[]` of `ResearchEvidenceService.hub(…, user)` and `ResearchFinalAuditService.read` take a `PortalUser`; the AI Native readers hold only `{ workspaceId, actorUserId }` and never fabricate a user | ANX-02 exit gate | `research.read_alpha`, `research.read_capabilities` (atlas half), progress facts of `research.read_run_spec`, methodology claims of `research.read_evidence`, final audit | **OPEN · Q_UPSTREAM_REQUEST**: readers answer typed `NOT_AVAILABLE_IN_PROCESS` with `complete=false`; alpha facts in the lexical index come from Run Library rows (DX-S2-B1-4, DX-S2-B2-7) |
| BR-21 | `ResearchReportService.read` is not a pure read: it may claim and materialize a missing WFO report (LW-02 repair) on the `FEATURE_RESEARCH_CURRENT_SOURCE` path and on the native-profile absence path; an AI read inherits that side effect | ANX-02 | `research.read_report` | **OPEN · Q_UPSTREAM_REQUEST**: the AI reader keeps parity with the Portal GET and the tool documentation states the side effect (DX-77); QuantBT is never invoked by it |
| BR-22 | `WhatIfBasis` has no exported zod schema; the AI reader validates through a local mirror | ANX-02 | `research.read_freeze` view `WHAT_IF_BASIS` | **OPEN · Q_UPSTREAM_REQUEST**: local `WhatIfBasisSchema` in `freeze.ts`; a drift fails validation and answers `READ_UNAVAILABLE`, never a partial value |
| BR-23 | Run Library has no content revision or ETag; `as_of_utc_ms` is a transaction clock | ANX-02 | `research.list_runs` receipt `ref.revision`, lexical index invalidation (HF-V11-19) | **OPEN · Q_UPSTREAM_REQUEST**: content fingerprint of the first page, rebuild at most once a minute, `LEXICAL_INDEX_STALE` meanwhile (DX-S2-B2-4) |
| BR-24 | Retention of superseded lexical index builds: builds are append-only and the runtime role has SELECT and INSERT only | before the index grows on a shared cell | none at runtime | **OPEN · T drafts, Q runs**: no deletion; growth bounded by 5 000 entries per build and one rebuild per minute per workspace |
| BR-25 | No validating contracts fixture for the DX-S2-B2-3 cases: historical search and freeze, what-if basis, evidence series, `WINDOW_EXECUTION`, release-candidate pack | wave 2 fixture views | FIXTURE sessions of those reads | **OPEN · Q_UPSTREAM_REQUEST**: typed `NOT_AVAILABLE_IN_FIXTURE`, never an invented fixture |
| BR-26 | Current-source upstream cursors reach about 650 characters while the AI continuation is capped at 2 048; a continuation that must carry two upstream cursors may not encode | ANX-02 | paged current-source reads in `read-tools-2.ts` | **OPEN · T_IN_SCOPE**: the read answers `CONTINUATION_NOT_ENCODABLE` with `complete=false` and asks for narrower arguments; F5-03 |
| BR-27 | Read operations without an S2 tool: the generator's first `[SUY RA]` map listed 21; the lead checked the map against the executors on 2026-10-23 and regenerated the report, which now lists 20 uncovered in code (list in the BR-27 block) | later ANX-02 wave | questions on datasets, preflight, setup options, progress stream and console, window analytics and compare, companions, publications, report export | **OPEN · T_IN_SCOPE**: candidate tools for a later wave; until then those fields are not reachable by the agent and the report says so |

## Blocks (schema `ai_native.integration_gap.v1`)

```yaml
- gap_id: BR-00
  reported_by: thanhvuong
  upstream_owner: bobby
  baseline_commit: PENDING
  upstream_contract_ref: primus-origin/dev 53316263 vs primus-origin/docs/research-loop-plan d3d99f26
  consumer_operation: bootstrap
  expected_capability: base SHA on the ancestry of primus-origin/dev (V1.1 §3.2) that contains the Research Loop contracts
  observed_response_or_missing_contract: dev has no apps/control-api/src/research; research-loop-plan is not an ancestor of dev
  minimal_reproduction: git merge-base --is-ancestor origin/docs/research-loop-plan origin/dev → exit 1
  requested_upstream_change: promote docs/research-loop-plan into dev, or name it as the exceptional baseline in the SHA message
  affected_actions: [all]
  unblocked_work: [ANX-00 drafts in tmp/ai-native-impl]
  safety_behavior_until_resolved: no implementation branch
  acceptance_test_ref: HF-V1-01, HF-V11-01
- gap_id: BR-03
  reported_by: thanhvuong
  upstream_owner: bobby
  baseline_commit: PENDING
  upstream_contract_ref: none published
  consumer_operation: ai_native.turn.start / stream / submit_tool_results / submit_interaction_result / cancel / resume
  expected_capability: V1.1 §9.3 ports, §9.4 request, §9.5 events, §9.8 context delivery / cache capability / usage receipt
  observed_response_or_missing_contract: no bridge contract in SNAP d3d99f26
  minimal_reproduction: PROVIDER_BRIDGE_CONTRACT_V1.md + bridge/fixtures (consumer proposal)
  requested_upstream_change: Bobby publishes contract version + changelog + capabilities fixture + transcripts + auth instructions + harness + safe-tools policy + operational receipt (§9.7)
  affected_actions: [chat turn, question card, Stop agent, Retry review, usage rows]
  unblocked_work: [session/task/stream, gateway, FixtureBridge, context compiler, usage consumer]
  safety_behavior_until_resolved: provider label FIXTURE; integration status NOT_RUN
  acceptance_test_ref: HF-V1-05, HF-V1-10, HF-V11-32
- gap_id: BR-04
  reported_by: thanhvuong
  upstream_owner: bobby
  baseline_commit: PENDING
  upstream_contract_ref: scripts/research-preview/preview.sh, deploy/research-preview/* (baseline only, needs sudo apparmor_parser)
  consumer_operation: every research.* read and run request against a real cell
  expected_capability: a contributor-runnable research-preview cell (portal-api + control-api + Postgres + NATS + MinIO + quant-worker-py) with a test identity
  observed_response_or_missing_contract: FG-07 / P23 record: NEEDS_GRANT (G1–G7), rootless Docker not allowed as escape (rule A7.2)
  minimal_reproduction: upgrade/research_loop/evidence/FG/FG-runtime-activation-request.md
  requested_upstream_change: grant the cell, identity, AppArmor profile, HMD wheel, hostname (A7.3), resource caps
  affected_actions: [NA-05 slice, ANX-02 real readout, ANX-05 canonical run, ANX-09 qualification]
  unblocked_work: [domain, FE, unit/contract tests with labelled fixtures]
  safety_behavior_until_resolved: NOT_RUN for real integration
  acceptance_test_ref: VS-B, VS-F, HF-V1-23
```
(BR-01, 02, 05…17 use the same schema; blocks are added when each becomes current. BR-11…17 come from the A1/A2/B inventories of 2026-10-19 and are Q_UPSTREAM_REQUEST rows with a T fallback; per Bobby's delegation they are not blocking, they are recorded so the typed fallback is explicit.)

## S2 wave 1 blocks (2026-10-23, ANX-02 readers)

Locators: `7818d563:` = Bobby's baseline tree (research code is read-only and unchanged on the branch); `S2W1:` = the branch after `patches/s2w1-over-bb6d3165.patch` (sha256-16 `a54b6c232494c0e0`, 37 files, on `bb6d3165`). `status` is an additive key of this schema. Every block is `baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de`.

```yaml
- gap_id: BR-20
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: bobby (Q, Research)
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - 7818d563:apps/control-api/src/research/alpha-import.service.ts:240 ResearchAlphaImportService.list(user, scope, alphaId)
    - 7818d563:apps/control-api/src/research/alpha-import.service.ts:248 ResearchAlphaImportService.listPage(user, scope, alphaId, cursor)
    - 7818d563:apps/control-api/src/research/progress.service.ts:362 ResearchProgressService.read(user, scope, runId)
    - 7818d563:apps/control-api/src/research/foundation.service.ts:69 ResearchFoundationService.atlas(user, query)
    - 7818d563:apps/control-api/src/research/evidence.service.ts:391 ResearchEvidenceService.hub(scope, runId, signal, user) methodology claims[] only with a user
    - 7818d563:apps/control-api/src/research/final-audit.service.ts:57 ResearchFinalAuditService.read(user, scope, runId)
  consumer_operation: research.read_alpha, research.read_capabilities, research.read_run_spec, research.read_evidence (claims), final audit (no tool)
  expected_capability: a scope-only read for each, as `requestedSpec(scope, runId)` and `journey(scope, query)` already are
  observed_response_or_missing_contract: the in-process readers hold `{ workspaceId, actorUserId }` only; S2_COMMON forbids a fabricated PortalUser
  minimal_reproduction: 'S2W1:apps/control-api/src/ai-native/context/readers/alpha.ts NOT_AVAILABLE_IN_PROCESS branch; test `ai-native-readers-1.spec.ts::read_alpha: re-checks membership and answers NOT_AVAILABLE_IN_PROCESS without fabricating a user (BR-20)`'
  requested_upstream_change: "[ĐỀ XUẤT] either a scope-only read variant per method (preferred), or an approved server-side PortalUser resolver for an actor id that a member check already passed"
  affected_actions: [read source and versions, engine atlas facts, live progress, methodology claims, final audit]
  safety_behavior_until_resolved: typed NOT_AVAILABLE_IN_PROCESS, complete=false; lexical alpha facts from Run Library rows
  acceptance_test_ref: HF-V11-02, HF-V11-13
- gap_id: BR-21
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: bobby (Q, Research)
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref: 7818d563:apps/control-api/src/research/report.service.ts:382 ResearchReportService.read; :395 repository.claimMissingWfo then materialize (LW-02 repair)
  consumer_operation: research.read_report
  expected_capability: a read that never claims or materializes
  observed_response_or_missing_contract: the read may seal a missing WFO report as a bounded local repair; it never invokes QuantBT and is the same side effect as the Portal GET (DX-77)
  minimal_reproduction: call research.read_report on a SUCCEEDED profile-bound WFO run with no stored report while FEATURE_RESEARCH_CURRENT_SOURCE=true
  requested_upstream_change: "[ĐỀ XUẤT] `readStored(scope, runId)` that returns the stored report or its typed absence without repair"
  affected_actions: [read report]
  safety_behavior_until_resolved: parity with the Portal GET; tool documentation states the side effect (API_AND_TOOL §13.1)
  acceptance_test_ref: HF-V11-03
- gap_id: BR-22
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: bobby (Q, Research)
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref: 7818d563:apps/control-api/src/research/whatif.service.ts:57 interface WhatIfBasis (TypeScript only); 7818d563:apps/control-api/src/research/current-source.service.ts:1009 whatIfBasis(scope, runId)
  consumer_operation: research.read_freeze view WHAT_IF_BASIS
  expected_capability: an exported zod schema next to the type
  observed_response_or_missing_contract: S2W1:apps/control-api/src/ai-native/context/readers/freeze.ts:65 local mirror WhatIfBasisSchema
  minimal_reproduction: grep `WhatIfBasisSchema` over 7818d563:apps/control-api/src/research → 0
  requested_upstream_change: "[ĐỀ XUẤT] export `WhatIfBasisSchema` from `whatif.contract.ts`; the reader switches to it and drops the mirror"
  affected_actions: [read what-if basis]
  safety_behavior_until_resolved: mirror validation; a drift answers READ_UNAVAILABLE
  acceptance_test_ref: HF-V11-06
- gap_id: BR-23
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: bobby (Q, Research)
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref: 7818d563:apps/control-api/src/research/run-library.service.ts:510 as_of_utc_ms = page.asOfUtcMs (transaction clock); researchRunLibraryListV1 publishes no content revision or ETag
  consumer_operation: research.list_runs, research.search_lexical (index invalidation)
  expected_capability: a content revision or weak ETag per query page
  observed_response_or_missing_contract: the AI side derives a content fingerprint from the first page (DX-S2-B2-4)
  minimal_reproduction: two reads of an unchanged library give different as_of_utc_ms
  requested_upstream_change: "[ĐỀ XUẤT] `revision` field or ETag on the Run Library list response"
  affected_actions: [list runs, lexical search]
  safety_behavior_until_resolved: fingerprint rebuild at most once a minute; LEXICAL_INDEX_STALE complete=false in between
  acceptance_test_ref: HF-V11-19
- gap_id: BR-24
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong drafts the SQL, bobby (Q, platform) schedules it under the owner role
  category: T_IN_SCOPE
  upstream_contract_ref: S2W1:apps/control-api/migrations/1723680000101_ai-native-rag-v1.sql:76-87 append-only guards, GRANT SELECT, INSERT to portal_research_runtime
  consumer_operation: research.search_lexical
  expected_capability: an owner-role job that deletes builds superseded for longer than a retention window
  observed_response_or_missing_contract: no job; superseded builds stay
  minimal_reproduction: count rows of ai_native.lexical_index_builds per workspace after N rebuilds
  requested_upstream_change: "[ĐỀ XUẤT] daily owner-role job keeping the newest build plus builds younger than 24 h per workspace"
  affected_actions: []
  safety_behavior_until_resolved: growth bounded by 5 000 entries per build and one rebuild per minute per workspace
  acceptance_test_ref: none
- gap_id: BR-25
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: bobby (Q, Research contracts)
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref: 7818d563:packages/contracts/fixtures/research-*.valid.json has no validating fixture for historical search, historical freeze, what-if basis, evidence series, window native execution records, release-candidate pack
  consumer_operation: FIXTURE path of research.read_search, read_freeze, read_series, read_replay (WINDOW_EXECUTION), read_release_candidate (PACK)
  expected_capability: one `*.valid.json` per read that the upstream zod accepts
  observed_response_or_missing_contract: typed NOT_AVAILABLE_IN_FIXTURE (DX-S2-B2-3)
  minimal_reproduction: test `ai-native-readers-2.spec.ts::FIXTURE series is a typed absence (no validating fixture)`
  requested_upstream_change: "[ĐỀ XUẤT] publish those fixtures with the contracts; the AI side never invents one"
  affected_actions: [fixture views of screen 05 in wave 2]
  safety_behavior_until_resolved: NOT_AVAILABLE_IN_FIXTURE
  acceptance_test_ref: HF-V11-07
- gap_id: BR-26
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref: S2W1:apps/control-api/src/ai-native/context/readers/paging.ts:33 MAXIMUM_CONTINUATION_CHARS = 2048; S2W1:apps/control-api/src/ai-native/gateway/read-tools-2.ts:356 CONTINUATION_NOT_ENCODABLE
  consumer_operation: paged current-source reads
  expected_capability: a continuation that can carry two upstream cursors of about 650 characters each plus the row offset and binding
  observed_response_or_missing_contract: the encoded token can exceed 2 048 characters
  minimal_reproduction: "[SUY RA] a current-source read whose next page needs both an upstream cursor and a nested cursor"
  requested_upstream_change: "[ĐỀ XUẤT] T-side: keep long cursors server-side under a short handle, or raise the cap in the receipt contract; no upstream change"
  affected_actions: [deep paging of current-source reads]
  safety_behavior_until_resolved: CONTINUATION_NOT_ENCODABLE with complete=false; the model is told to narrow the arguments
  acceptance_test_ref: HF-V11-04
- gap_id: BR-27
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref: RAG_COVERAGE_REPORT.md §3.1 (generated, manifest sha256-16 3bfccbd0f7369fc1)
  consumer_operation: none yet
  expected_capability: a reader or an explicit NOT_IN_SCOPE decision per read operation
  observed_response_or_missing_contract: |
    The first generated report (map inferred from S2_COMMON) listed 21 read operations with no S2 tool:
    researchAlphaVersionPublicationGetV1, researchChildAuditCompanionGetV1, researchDatasetBarMetadataGetV1,
    researchDatasetCatalogGetV1, researchDatasetCatalogGetV2, researchDatasetSymbolsGetV1, researchDeclarationEstimatePostV1,
    researchFixedReplayObservationsGetV1, researchNativeExecutionRecordsGetV1, researchPreflightGetV1,
    researchProgressConsoleGetV1, researchProgressStreamV1, researchReleaseCandidatePublicationGetV1,
    researchReportExportDownloadGetV1, researchReportExportStatusGetV1, researchRunSetupOptionsGetV1,
    researchRunVersionOptionsGetV1, researchRunWindowSuggestionPostV1, researchWindowAnalyticsGetV1,
    researchWindowCompareGetV1, researchWindowObservationsGetV1.
    The report's tool to operation map is inferred from S2_COMMON (tools/gen_coverage_report.py TOOL_OPERATIONS, marked [SUY RA]).
    Read against the executors it is off by three: research.read_replay views WINDOW_OBSERVATIONS and WINDOW_EXECUTION
    read researchWindowObservationsGetV1 and researchNativeExecutionRecordsGetV1 (S2W1:context/readers/replay.ts:75 REPLAY_OPERATIONS),
    so those two are covered; research.list_runs never calls the sparkline, so researchRunLibrarySparklineV1 is uncovered.
    Two more rows of the map differ without changing the count: research.read_evidence reads researchEvidenceHubGetV1 only,
    and researchCurrentSourceEvidenceGetV1 is read by research.read_evidence_bundle lane CURRENT_SOURCE (S2W1:gateway/read-tools-1.ts:242).
    Uncovered in code: 20 operations = the 21 above minus the two window reads plus researchRunLibrarySparklineV1. The generator map was corrected on 2026-10-23 and the regenerated RAG_COVERAGE_REPORT.md §3.1 lists these 20.
  minimal_reproduction: python3 -I tools/gen_coverage_report.py --check; compare TOOL_OPERATIONS with the operation_id literals in read-tools-1.ts, read-tools-2.ts and replay.ts
  requested_upstream_change: "[ĐỀ XUẤT] T: align TOOL_OPERATIONS with the executors and regenerate (F5-07); then pick candidate tools by group: datasets (catalog v1/v2, symbols, bar metadata, declaration estimate), run setup (setup options, version options, window suggestion, preflight GET), progress (stream, console), window execution (analytics, compare), companions (child audit, fixed replay observations), publications (alpha version, release candidate), report export (status, download). Each needs its own ACL and side-effect check; researchRunWindowSuggestionPostV1 and researchDeclarationEstimatePostV1 are POST reads and need a no-write proof first"
  affected_actions: [agent answers that need those fields]
  safety_behavior_until_resolved: the fields stay unreachable by the agent; the report states the reachable share per group
  acceptance_test_ref: HF-V11-02, HF-V11-03
```
