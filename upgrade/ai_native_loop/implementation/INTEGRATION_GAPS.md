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
