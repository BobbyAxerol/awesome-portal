# AI Native Loop · ANX-00 Runtime Inventory (Research Loop surfaces)

```yaml
status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22)
package: A1 (re-diffed by R2)
artifact: RUNTIME_INVENTORY.md
baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
baseline_ref: primus-origin/docs/research-loop-plan
previous_snapshot: d3d99f26 (git archive, used for the 2026-10-19 draft)
design_sources: PACK upgrade/ai_native_loop/hifi v5.0-P4 · V11 handoff V1.1
date: 2026-10-22
runtime_tested: false   # static read of the baseline tree only; no endpoint was called, no server started
```

Baseline: 7818d5631e0da37563bca5715fd46d40b66ef1de (primus-origin/docs/research-loop-plan), re-diffed 2026-10-22 from d3d99f26

This draft is a static read of the baseline source tree. No runtime receipt exists. Between d3d99f26 and 7818d563 there are 541 commits and 3582 changed files (`git rev-list --count d3d99f26..7818d563` = 541; `git diff --shortstat d3d99f26 7818d563` = 3582 files). Every row below was re-verified on 7818d563.

Locator form: `SNAP:<path>:<line>` or `SNAP:<openapi file>#<operationId>`, where `SNAP` now means the baseline tree at 7818d563. A fact that only held on the old snapshot is written `d3d99f26:<path>:<line>`. `[SUY RA]` = inferred, no direct locator. `[ĐỀ XUẤT]` = proposal. `CORRECTED` = the 2026-10-19 row was already wrong on d3d99f26; both values are given.

Surface ids used in the "AI Native use" column follow the row order of the V11 §11.1 table:

| id | V11 §11.1 surface |
|---|---|
| S1 | Dataset catalog / metadata |
| S2 | Source / registry / Import |
| S3 | Engine Atlas / setup capabilities |
| S4 | Preflight / run admission |
| S5 | Progress / events / requested-spec |
| S6 | Evidence / Split / Search / Freeze |
| S7 | Replay / event projection |
| S8 | Compare / Lineage / Report |
| S9 | Navigation |

---

## 0. Moved since d3d99f26

What changed for AI Native consumers. Counts come from commands on the baseline tree; the command or locator is in the last column.

| # | movement | d3d99f26 | 7818d563 | locator |
|---|---|---|---|---|
| M01 | Research openapi files | 17 | 23; added child-audit-companion, dataset-index, final-audit, fixed-replay-companion, run-setup, window-execution; all 17 old files modified | `ls SNAP:packages/contracts/openapi/research-*.openapi.json` = 23; `git diff --name-only d3d99f26 7818d563 -- packages/contracts/openapi` research files = 23 |
| M02 | Research operations | 47 | 63; 16 added, 0 removed, old method and path unchanged | operationId count over the 23 files; §2.24 |
| M03 | Research controllers | 21 | 28, all registered unconditionally | `ls SNAP:apps/control-api/src/research/*.controller.ts` = 28; `SNAP:apps/control-api/src/app.module.ts:355-382` |
| M04 | Dataset index reads for RAG | `GET /research/datasets` only | `catalog-v2`, `{dataset_id}/symbols`, `{dataset_id}/bar-metadata` unflagged; `bar-metadata.bars` is a count, no OHLCV values | `SNAP:packages/contracts/openapi/research-dataset-index.openapi.json`; `SNAP:apps/control-api/src/research/dataset-index.controller.ts:143`, `:151`, `:187`; added in 8829f7a03dad10d650b5be01067feb7205e78ddb |
| M05 | Declaration estimate | absent | `POST /research/datasets/declaration-estimates`, CSRF, returns `ready_for_preflight` | `SNAP:apps/control-api/src/research/dataset-index.controller.ts:71-75` |
| M06 | Run setup reads | absent | `GET runs/version-options`, `GET runs/setup-options`, `POST runs/window-suggestions`, unflagged, `no-store` | `SNAP:apps/control-api/src/research/run-setup.controller.ts:31`, `:46`, `:54`; added in 7cfdcecbcf0086ce1d43dc8dc80c0e304a016aaf |
| M07 | Window execution reads | absent | `windows/analytics`, `windows/observations`, `execution/records`, `windows/compare`; REPLAY or COMPARE flag | `SNAP:apps/control-api/src/research/window-execution.controller.ts:14-20`; `window-execution.service.ts:33`, `:75` |
| M08 | Final audit | absent | `GET` and `POST runs/{run_id}/final-audit`; flags RUN_PRODUCER + WFO_PROFILE + RETAINED_ARTIFACTS; create needs `ADMIN` | `SNAP:apps/control-api/src/research/final-audit.controller.ts:30`, `:35`; `final-audit.service.ts:27-32` |
| M09 | Companion reads | absent | `current-source/child-audit-companion` (CURRENT_SOURCE), `replay/observations` (REPLAY) | `SNAP:apps/control-api/src/research/child-audit-companion.controller.ts:20`; `fixed-replay-companion.controller.ts:16` |
| M10 | Alpha version publication read | absent | `GET /research/alpha-versions/{alphaVersionId}/publication`; typed `NOT_PUBLISHED` without flag, positive body behind RELEASE_CANDIDATES | `SNAP:apps/control-api/src/research/alpha-version-publication.controller.ts:24`; `release-candidate-publication.service.ts:63-66`, `:107-122` |
| M11 | Native read blocks | absent | optional `native_search` on SearchDetail, `native_freeze` on FreezeDetail and FreezeVerification, `native_report` on FrozenCoreV2; Python `POST /internal/research/native-read/prepare` | `SNAP:packages/contracts/openapi/research-search.openapi.json:150`; `research-freeze.openapi.json:84`, `:90`; `research-report.openapi.json:1538`; `SNAP:apps/portal/backend/src/portal_api/api/routes_research_internal.py:84`; migrations 127, 128 |
| M12 | Replay continuity | absent | retained replay derives fold continuity from the seal and fails closed with `RESEARCH_CURRENT_SOURCE_SEQUENCE_GAP`; `equity_continuity` published | `SNAP:apps/control-api/src/research/replay-continuity.ts:1`, `:13-14`; `SNAP:packages/contracts/openapi/research-current-source.openapi.json:248` |
| M13 | Alpha-select journey | no `requires_alpha` | descriptor revision 4 adds `requires_alpha`, true only for card `alpha-version`; picker opens alpha scope with `&group=1` | `SNAP:apps/control-api/src/research/journey.descriptor.v4.ts:12-14`, `:31`; `SNAP:apps/portal/frontend/src/research/screenRoutes.ts:190-193`; added in a293b4a2e6622ef80527778e87fb6b2fb922e82d |
| M14 | Journey descriptor revision | 3 | 5, sha256 `7e408074…c9be`, served by foundation service | `SNAP:apps/control-api/src/research/journey.descriptor.v5.ts:11`; `SNAP:apps/control-api/migrations/1723680000092_research-journey-descriptor-v5.sql:7-8`; `foundation.service.ts:24-26`, `:45-48`; added in d1e0b83986055fadf6876ee9241cee6cb9397cc1 |
| M15 | Retained-review context | absent | Execution-owned `execution-retained-review.openapi.json` with 3 GET ops and `execution-v2/retained-context.contract.ts`; excluded by V11 §11.6 | `SNAP:packages/contracts/openapi/execution-retained-review.openapi.json`; `SNAP:apps/control-api/src/execution/retained-review.controller.ts`; `SNAP:apps/control-api/src/execution-v2/retained-context.contract.ts` |
| M16 | Imported alpha execution | P04 Delta only | adapters `p04.delta-rsi.v1`, `p17.imported-signal-notional.v1`, `full03.delta-rsi.v1`; imported AlphaVersion admitted only with FEATURE_RESEARCH_IMPORTED_EXECUTION and a restricted adapter binding | `SNAP:apps/control-api/src/research/run-admission.service.ts:68`, `:186-235`; added in 5a5c79b7fa5f871ae0f2f01dd5b6ce6e133d3619 |
| M17 | Run intent kinds | `NEW` only | `NEW`, parent-bound `CLONE_FOR_EXPERIMENT` and `REPRODUCE_EXISTING` | `SNAP:apps/control-api/src/research/run-create.service.ts:72-77` |
| M18 | Feature flags `FEATURE_RESEARCH_*` in control-api config | 18 | 26, all `.default("false")`; added FULL02…FULL06_PROFILE, VN_OBSERVED_PROFILE, IMPORTED_EXECUTION, PREVIEW_LONG_WFO | `grep -o 'FEATURE_RESEARCH_[A-Z0-9_]*' SNAP:apps/control-api/src/config.ts \| sort -u` = 26; d3d99f26 = 18 |
| M19 | OpenAPI CSRF header name | 8 writes declared `x-csrf-token` | 0 `x-csrf-token`; 12 writes declare `x-portal-csrf`; 5 protected writes still undeclared | §1 F09; fixed in 659bcf6b3dfc823601e58be1c00da5a3b685e48d |
| M20 | ETag behaviour | report and freeze strong exact; RC compose and pack ETag without 304 | report and freeze weak via `sendRevalidatable`; RC compose and pack send no ETag | `SNAP:apps/control-api/src/research/report.controller.ts:49`; `freeze.controller.ts:49`; `release-candidate.controller.ts:53`, `:107` |
| M21 | Internal progress ingress | 6 POST routes | 14 POST routes | `SNAP:apps/control-api/src/research/progress-ingress.controller.ts:36-300` |
| M22 | Python internal producer routes | 6 | 12 | `SNAP:apps/portal/backend/src/portal_api/api/routes_research_internal.py:84-364` |
| M23 | Migrations | 69 files, 30 research, highest 069 | 138 files, 84 research, highest research 128, highest overall 144; old 068 and 069 renumbered to 075 and 076 | `ls SNAP:apps/control-api/migrations` = 138; research = 84; renumbered in merge decb5f6c |
| M24 | Changed files per consumer area | n/a | control-api `src/research` 177, portal_api research files 54, frontend `src/research` 415 | `git diff --name-only d3d99f26 7818d563 -- apps/control-api/src/research \| wc -l` = 177; same for `apps/portal/backend/src/portal_api` grep research = 54; `apps/portal/frontend/src/research` = 415 |

---

## 1. Stack facts

| # | Fact | Value in SNAP | Locator |
|---|---|---|---|
| F01 | control-api framework | NestJS 11 on Fastify adapter, `trustProxy: true` | `SNAP:apps/control-api/src/app.ts:1`, `:25-27`; `SNAP:apps/control-api/package.json:23` |
| F02 | DB driver / validation | `pg` ^8.13, `zod` ^3.24 | `SNAP:apps/control-api/package.json:28`, `:31` |
| F03 | Research controllers registered | 28 controllers including the internal ingress, unconditional registration in `app.module.ts`; flags gate inside services, not at mount | `SNAP:apps/control-api/src/app.module.ts:355-382` |
| F04 | Session guard | `SessionGuard` reads the session cookie token, requires session `ACTIVE`, user `ACTIVE`, no `mustChangePassword`; resolves the human workspace through `currentHumanWorkspace.ensure`; Execution reads get `private, no-store` | `SNAP:apps/control-api/src/facade/session.guard.ts:37-80` |
| F05 | Workspace ACL | Every research controller except the internal ingress resolves `workspace_id` query or the personal workspace and calls `WorkspacesRepository.isMember`; non-member gets typed 404 | e.g. `SNAP:apps/control-api/src/research/evidence.controller.ts:97-103`; 27 of 28 controllers contain `isMember` (grep -L lists only `progress-ingress.controller.ts`) |
| F06 | Role ACL | `ADMIN` required for alpha activate, run create admission, P04 binding install and final-audit create; run cancel allowed for run requester or `ADMIN` | `SNAP:apps/control-api/src/research/alpha-import.service.ts:51-53`; `run-admission.service.ts:161`; `p04-delta-binding.service.ts:38`; `final-audit.service.ts:32`; `progress.service.ts:832-835` |
| F07 | OpenAPI security scheme | `portalSession` = cookie `portal_session` on all 23 research files | each `SNAP:packages/contracts/openapi/research-*.openapi.json` `components.securitySchemes` (grep `"portalSession"` hits 23 of 23) |
| F08 | CSRF | Header name in code is `x-portal-csrf`: header equals CSRF cookie, `sha256(header)` equals session `csrfSecretHash`, Origin allowed. Research controllers carry a local copy of the check | `SNAP:apps/control-api/src/auth/cookies.ts:5`; e.g. `SNAP:apps/control-api/src/research/run-create.controller.ts:59-70`; `SNAP:apps/control-api/src/auth/mutation-security.ts:1-29` |
| F09 | CSRF contract drift | OpenAPI now declares `x-portal-csrf` for 12 writes: alpha parse, gates, register, activate, preflight create, run cancel, run create, P04 install, what-if, freeze verify, RC publish, declaration estimate. 5 writes are protected in code but declare no header: report export create, RC draft PATCH, RC seal, final-audit create, window suggestions. See GAP-A1-11 | header params per operation; `SNAP:apps/control-api/src/research/report.controller.ts:60`, `:146-156`; `release-candidate.controller.ts:64`, `:84`, `:135-140`; `final-audit.controller.ts:39-43`; `run-setup.controller.ts:57-61` |
| F10 | ETag helper | `sendRevalidatable`: `cache-control: private, no-cache`, weak `If-None-Match` compare, 304 on match. Used by evidence, split, search, freeze, lineage, report and the current-source controller | `SNAP:apps/control-api/src/research/etag.ts:13-29`; callers `evidence.controller.ts:74`, `split.controller.ts:40`, `search.controller.ts:46`, `freeze.controller.ts:49`, `lineage.controller.ts:51`, `report.controller.ts:49`, `current-source.controller.ts:141` |
| F11 | ETag variants | Strong exact compare + 304: journey and atlas with `private, max-age=0, must-revalidate`; compare with `private, no-store`. No ETag: alpha import, preflight, both dataset catalogs, symbols, bar metadata, run setup, progress, run library, replay, what-if, report exports, RC compose, RC pack, publication, final audit, companions, window execution | `SNAP:apps/control-api/src/research/foundation.controller.ts:73-81`; `compare.controller.ts:47-53`; `release-candidate.controller.ts:53`, `:107`; `replay.controller.ts:54`; `window-execution.controller.ts:29`, `:42` |
| F12 | Feature flags | 26 `FEATURE_RESEARCH_*` flags, every one `.default("false")`: RUN_PRODUCER, PROGRESS, RETAINED_ARTIFACTS, RUN_LIBRARY, EVIDENCE, SPLIT, SEARCH, FREEZE, REPLAY, CURRENT_SOURCE, WFO_PROFILE, FULL02_PROFILE, FULL03_PROFILE, FULL04_PROFILE, FULL05_PROFILE, FULL06_PROFILE, VN_OBSERVED_PROFILE, IMPORTED_EXECUTION, ARTIFACT_BYTE_VERIFY, WHATIF, PREVIEW_LONG_WFO, REPORTS, LINEAGE, COMPARE, RELEASE_CANDIDATES, RELEASE_CANDIDATE_PUBLICATION | `SNAP:apps/control-api/src/config.ts:86`, `:96`, `:99`, `:107`, `:112`, `:117`, `:122`, `:127`, `:131`, `:137`, `:143`, `:144-148`, `:155`, `:160`, `:166`, `:171`, `:177`, `:183`, `:190`, `:195`, `:200`, `:206` |
| F13 | Flag dependency checks at boot | Old rules kept. New: FULL02, FULL03 and FULL06 need WFO_PROFILE; FULL04 needs FULL03; FULL05 needs WFO_PROFILE + IMPORTED_EXECUTION; VN_OBSERVED needs RUN_PRODUCER, PROGRESS, RETAINED_ARTIFACTS; IMPORTED_EXECUTION needs RUN_PRODUCER, PROGRESS, RETAINED_ARTIFACTS, EVIDENCE, INTERNAL_PRINCIPAL_SECRET; PREVIEW_LONG_WFO only with AUTH_MODE dev, PORTAL_ENV local and WFO_PROFILE | `SNAP:apps/control-api/src/config.ts:533-661` |
| F14 | Flag-off behavior | Each flagged service throws typed 503 `RESEARCH_*_UNAVAILABLE`; what-if returns an inert body `state NOT_ENABLED` instead of 503 | e.g. `SNAP:apps/control-api/src/research/evidence.service.ts:1218-1221`; `whatif.service.ts:108`, `:419` |
| F15 | Unflagged research routes | alpha import 5, preflight 2, dataset catalog 1, journey + atlas 2, P04 install 1, dataset index 4, run setup 3 = 18. P04 install installs FULL03 or FULL06 bindings only when those flags are on; setup options report disabled profiles through a precheck that reads the config | grep `FEATURE_RESEARCH` = 0 in `SNAP:apps/control-api/src/research/alpha-import.service.ts`, `foundation.service.ts`, `dataset-catalog.controller.ts`, `dataset-index.*`, `run-setup.*`; `p04-delta-binding.controller.ts:44-45`; `run-setup.ts:35-38`, `:64-69` |
| F16 | Flags in compose vs preview | `compose.yaml` sets no `FEATURE_RESEARCH_*` (count 0), so local compose runs every flagged route dark. `scripts/research-preview/preview.sh` now sets 20 control-api flags true and FULL02…FULL06 false, 7 portal flags true and FULL02…FULL06 false; VN_OBSERVED_PROFILE is not set | `SNAP:compose.yaml` (grep 0); `SNAP:scripts/research-preview/preview.sh:106-144` |
| F17 | Outbox / scheduler | `ResearchSchedulerOutboxService.flush` claims `research.job_outbox` rows, limit 16, publishes an ID-only payload to subject `research.scheduler.v1`, acks after publish; failure leaves the lease to expire | `SNAP:apps/control-api/src/research/scheduler-outbox.service.ts:11-49`; tables `SNAP:apps/control-api/migrations/1723680000039_research-durable-scheduler.sql:61` (`scheduler_fairness`), `:69` (`job_outbox`), `:104` (`job_events`) |
| F18 | Run dispatch path | Run create builds deterministic ids from a command digest, then proxies `POST /api/runs` to portal-api with `idempotencyKey research-run:<client_intent_id>` | `SNAP:apps/control-api/src/research/run-create.service.ts:106-116`, `:393-405` |
| F19 | Progress ingress (internal) | `/internal/research/progress` with 14 POST routes: events, window-execution batches and seal, artifacts reserve and seal, audit seal, sources/imported, current-source batches and seal, what-if seal, child-audit batches and seal, fixed-replay batches and seal; signed internal principal with `ADMIN` role | `SNAP:apps/control-api/src/research/progress-ingress.controller.ts:36`, `:51`, `:62`, `:71`, `:81`, `:112`, `:155`, `:169`, `:203`, `:218`, `:237`, `:261`, `:274`, `:287`, `:300`, `:334-346` |
| F20 | SSE / fan-out | `GET /research/runs/{id}/events` is `text/event-stream`, resumes from `after_seq` or `Last-Event-ID`, heartbeat `research.progress.heartbeat`, re-checks session lease and membership on a 5 s tick and ends with `auth.expired`. In-process fan-out caps 20 viewers per run | `SNAP:apps/control-api/src/research/progress.controller.ts:115-237`, `:240-256`, `:322`; `progress.fanout.ts:28-41`, `:37` (both files unchanged since d3d99f26) |
| F21 | Python internal producer API | `routes_research_internal.py` prefix `/internal/research`, hidden from schema, 12 routes: native-read/prepare, alpha-analysis, engine-atlas, datasets, datasets-v2, dataset-window-suggestion, dataset-declaration-estimate, dataset-bar-metadata, preflight-snapshots, artifacts/observe, final-audit/prepare, progress/{run_id}/cancel | `SNAP:apps/portal/backend/src/portal_api/api/routes_research_internal.py:36`, `:84`, `:117`, `:134`, `:151`, `:174`, `:209`, `:231`, `:257`, `:285`, `:313`, `:341`, `:364` |
| F22 | Python run producer | Private intake model `ResearchRunProducerRequest`; executor class `ResearchRunProducerExecutor`; public `/api/runs` accepts it only for an `ADMIN` principal carrying `research_run_producer` authn | `SNAP:apps/portal/backend/src/portal_api/domain/research_run_producer.py:1-8`; `services/research_run_producer.py:331`; `api/routes_runs.py:225` |
| F23 | Child sandbox | `research_child.py` still documents two server-installed operations, but the baseline also carries the P17 imported signal-notional runner and FULL03, FULL05 strategy paths; separate PID, mount, user and network namespaces; env prefixes `AWS_ DATABASE_ EXECUTION_ NATS_ PORTAL_ REDIS_` blocked; rlimits recorded | `SNAP:apps/portal/backend/src/portal_api/workers/research_child.py:1-9`, `:27-34`, `:797-810`, `:1069`, `:1733`, `:1785` |
| F24 | Postgres | `postgres:16.15-alpine` pinned by digest, control-api `DATABASE_URL` → `portal_control`; schema `research`, runtime role `portal_research_runtime`; research DB budget inside the shared pool | `SNAP:compose.yaml:16`, `:230-243`, `:231`; `SNAP:apps/control-api/migrations/1723680000037_research-schema-foundation.sql:11`, `:24`; `SNAP:apps/control-api/src/research/contracts.ts:14-50` |
| F25 | NATS | `nats:2.10-alpine` with JetStream `-js`; `quant-worker-py` consumes it via `NATS_URL` | `SNAP:compose.yaml:257-262`, `:301-306` |
| F26 | MinIO | S3-compatible object store pinned by digest, local/CI only | `SNAP:compose.yaml:275-287` |
| F27 | Artifact roots | portal-api and quant-worker-py share `PORTAL_ARTIFACT_ROOT /var/lib/portal/artifacts/runs`, `PORTAL_ALPHA_IMPORT_ROOT …/alpha-imports`, `PORTAL_ALPHA_ARTIFACT_ROOT …/alpha-inbox` | `SNAP:compose.yaml:69-71`, `:307-309` |
| F28 | Migrations | 138 files, numbers `1723680000000…144`, gaps at 048, 058, 059, 068, 069, 110, 111, 122, 131, three files share 012. Research migrations 037…128: 84 files. Highest research migration = `1723680000128_research-native-read-transform-version.sql`; 129…144 are Execution and governance. Next free number = 145 `[ĐỀ XUẤT]`. Old 068 and 069 were renumbered to 075 and 076, so numbers on this branch are not append-only across merges | `SNAP:apps/control-api/migrations/` listing; `git log d3d99f26..7818d563 -- …075…` = decb5f6c |
| F29 | Command dedup table exists but unused | `research.command_dedup (workspace_id, command_key, request_payload_hash, response_ref)` created; no `src/` reference | `SNAP:apps/control-api/migrations/1723680000037_research-schema-foundation.sql:431-438`; grep `command_dedup` in `SNAP:apps/control-api/src` = 0 |
| F30 | Exposure facts table exists | `research.exposure_facts` written and read by research repository and lineage | `SNAP:apps/control-api/migrations/1723680000037_research-schema-foundation.sql:350`; `SNAP:apps/control-api/src/research/repository.ts:4433`, `:5256`; `lineage.repository.ts:334` |
| F31 | Run admission scope | Intents `NEW`, parent-bound `CLONE_FOR_EXPERIMENT`, parent-bound `REPRODUCE_EXISTING`; admission requires a fresh preflight manifest and `ADMIN`; adapters P04 Delta, P17 imported signal-notional, FULL03 Delta; imported AlphaVersion refused with `RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE` unless IMPORTED_EXECUTION is on and the version is bound to the restricted adapter contract | `SNAP:apps/control-api/src/research/run-create.service.ts:72-77`; `run-admission.service.ts:68`, `:130`, `:161`, `:186-235`, `:246` |
| F32 | External JSON schemas | 13 `$ref` to `../schemas/research-alpha-import.v1.schema.json` and `research-requested-spec.v1/v2.schema.json` from alpha-import, preflight, run-create and dataset-index; the files exist in the baseline tree. CORRECTED: they also existed at d3d99f26; the old archive omitted `packages/contracts/schemas/` | `SNAP:packages/contracts/schemas/research-alpha-import.v1.schema.json`; `git cat-file -e d3d99f26:packages/contracts/schemas/research-alpha-import.v1.schema.json` = exists |

Corrections to the 2026-10-19 rows:

| row | 2026-10-19 value | correct value | evidence |
|---|---|---|---|
| F11 journey ETag lines | `foundation.controller.ts:74-83` | `:73-81`; the file has 82 lines on both commits | `wc -l` = 82 on d3d99f26 and 7818d563 |
| §2.7 freeze verify | "persists nothing" | the action persists a byte-verification receipt; the controller comment said otherwise while the service persisted | `d3d99f26:apps/control-api/src/research/freeze.service.ts:154`; `SNAP:apps/control-api/src/research/freeze.service.ts:177-178`; `artifact-verify.repository.ts:5-6` |
| F32 schema files | absent from the branch | present at d3d99f26 and at 7818d563 | `git cat-file -e` on both commits |
| §3 pack card count | pack says 29 cards | revision 5 has 28 cards; the pack phase list itself sums to 28 | `SNAP:apps/control-api/src/research/journey.descriptor.v3.ts:68-113`; `PACK:docs/04_PORTAL_WIRING.md §1` row `/research/quantbt` and line on phases |

---

## 2. Operations by OpenAPI file

23 files, 63 operations. Every operation has a matching controller route, so no row is `BOBBY_UPSTREAM_GAP` here. Status rule: `EXISTING_CONFIRMED` = controller route exists and no flag gate; `NOT_ENABLED` = route exists but its service is behind a `FEATURE_RESEARCH_*` flag that defaults to `false` (F12). Controller paths are under `SNAP:apps/control-api/src/research/`. "member" = SessionGuard + workspace `isMember` (F04, F05). "CSRF" = `x-portal-csrf` + Origin check (F08). "+" in a response cell lists top-level fields added since d3d99f26, all additive.

### 2.1 research-alpha-import.openapi.json (v1.0.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchAlphaRegistryListV1 | GET /api/v1/research/alphas | member | none | q: workspace_id, alpha_id | schema_version `research.alpha-registry.v1`, entries[alpha_id, alpha_version_id, version_label, lifecycle_state, source_digest, declaration, alpha_revision, may_activate, supersedes] | none | alpha-import.controller.ts:38 | S2 pick alpha / version list (pack T02) | EXISTING_CONFIRMED |
| researchAlphaImportParseV1 | POST /api/v1/research/alphas/import/parse | member + CSRF, openapi `x-portal-csrf`; per-actor active source cap 8 | none | workspace_id, original_filename `*.py`, source_text ≤256 KiB, expected_source_digest? | source_file_ref, source_digest, analysis_digest, parse_ok, expires_at_utc_ms, mirror[≤16] | none | alpha-import.controller.ts:55 | S2 parse an AI draft source | EXISTING_CONFIRMED |
| researchAlphaImportGatesV1 | POST /api/v1/research/alphas/import/gates | member + CSRF | none | workspace_id, source_file_ref | gate_receipt_id, gates[n 1–7, name, state, message, ms], all_pass, expires_at_utc_ms, static_scan_disclosure | none | alpha-import.controller.ts:74 | S2 7 fail-closed gates | EXISTING_CONFIRMED |
| researchAlphaImportRegisterV1 | POST /api/v1/research/alphas/import/register | member + CSRF | none | workspace_id, source_file_ref, alpha_id, gate_receipt_id? | alpha_id, alpha_version_id, version_label, source_digest, lifecycle_state `DRAFT`, supersedes, alpha_revision, replayed, may_activate | none | alpha-import.controller.ts:93 | S2 register DRAFT | EXISTING_CONFIRMED |
| researchAlphaActivateV1 | POST /api/v1/research/alphas/{alpha_version_id}/activate | member + CSRF + `ADMIN` | none | workspace_id, expected_alpha_revision | lifecycle_state `ACTIVE`, superseded_alpha_version_id, alpha_revision, replayed | none | alpha-import.controller.ts:116 | S2 human-only promotion; not an agent tool `[ĐỀ XUẤT]` | EXISTING_CONFIRMED |

Key fields from zod: `SNAP:apps/control-api/src/research/alpha-import.contract.ts:15-44`, `:140-225`; JSON schema `SNAP:packages/contracts/schemas/research-alpha-import.v1.schema.json` (F32).

### 2.2 research-attempt-lineage.openapi.json (v1.1.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchAttemptLineageGetV1 | GET /api/v1/research/alphas/{alphaId}/lineage | member | weak, 304 (F10) | q: workspace_id, limit, cursor | read_authority `PORTAL_PERSISTED_RESEARCH`, alpha, attempts, counts, counts_definitions, coverage, source_absences, lineage_revision, etag | LINEAGE + RUN_LIBRARY | lineage.controller.ts:34 | S8 history / research parent | NOT_ENABLED |

### 2.3 research-compare.openapi.json (v1.1.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchCompareGetV1 | GET /api/v1/research/alphas/{alphaId}/compare | member | strong exact, 304, `no-store` | q: workspace_id, mode, runs | read_authority, alpha, revision `p20r1_…`, availability, result, source_absences, etag | COMPARE + RUN_LIBRARY + EVIDENCE + SPLIT | compare.controller.ts:31 | S8 compare pair within one alpha | NOT_ENABLED |

### 2.4 research-current-source.openapi.json (v1.9.0)

All nine rows: member; flag CURRENT_SOURCE (`SNAP:apps/control-api/src/research/current-source.service.ts:1916-1919`); responses are a `oneOf` of a retained-lane envelope or a typed `lane` absence. Every envelope now also carries `optimizer_disclosure, presentation_revision, protocol_disclosure, run_declaration, source_revision`.

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchCurrentSourceEvidenceGetV1 | GET /api/v1/quantbt/runs/{runId}/current-source/evidence | member | weak, 304 | q: workspace_id | envelope + passport, series; + enriched_analysis, summary_analytics, summary_analytics_v2, window_views, source_series_artifact | CURRENT_SOURCE | current-source.controller.ts:34 | S6 retained-lane evidence | NOT_ENABLED |
| researchCurrentSourceEvidenceSeriesGetV1 | GET …/current-source/evidence/series | member | weak, 304 | q: workspace_id, kind | envelope + kind, availability, samples | CURRENT_SOURCE | current-source.controller.ts:42 | S6 series | NOT_ENABLED |
| researchCurrentSourceSplitGetV1 | GET …/current-source/split | member | weak, 304 | q: workspace_id | envelope + fold_plan, data coverage | CURRENT_SOURCE | current-source.controller.ts:50 | S6 folds | NOT_ENABLED |
| researchCurrentSourceSearchGetV1 | GET …/current-source/search | member | none, `no-store` | q: workspace_id, cursor, before, at, limit, fold | envelope + selection, ledger page; + sampler_evidence, stage_events, surfaces_by_study | CURRENT_SOURCE | current-source.controller.ts:58 | S6 trials | NOT_ENABLED |
| researchCurrentSourceFreezeGetV1 | GET …/current-source/freeze | member | weak, 304 | q: workspace_id | envelope + integrity, source parameters | CURRENT_SOURCE | current-source.controller.ts:69 | S6 selection authority | NOT_ENABLED |
| researchCurrentSourceWhatIfEvaluatePostV1 | POST …/current-source/freeze/what-if/evaluate | member + CSRF | none | q: workspace_id; body schema_version, grid_key | run_id, outcome, grid_key, job | WHATIF (+WFO_PROFILE, FREEZE); inert `NOT_ENABLED` body when off | whatif.controller.ts:41 | S6 upstream what-if job; not an agent tool in V1 `[ĐỀ XUẤT]` | NOT_ENABLED |
| researchCurrentSourceReplayGetV1 | GET …/current-source/replay | member | none, `no-store` | q: workspace_id, cursor, before, at, limit | envelope + replay, route capabilities; + is_window, oos_window, holdout_window, identity, presentation_digest; `equity_continuity` (M12) | CURRENT_SOURCE | current-source.controller.ts:77 | S7 retained replay | NOT_ENABLED |
| researchCurrentSourceReplayTransitionsGetV1 | GET …/current-source/replay/transitions | member | none, `no-store` | q: workspace_id, cursor, before, limit | envelope + semantics, availability, transitions | CURRENT_SOURCE | current-source.controller.ts:89 | S7 event projection | NOT_ENABLED |
| researchCurrentSourceReplayChildAuditGetV1 | GET …/current-source/replay/child-audit | member | weak, 304 | q: workspace_id, fold | envelope + fold_id, reason | CURRENT_SOURCE | current-source.controller.ts:99 | S7 per-fold child audit | NOT_ENABLED |

### 2.5 research-evidence.openapi.json (v1.0.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchEvidenceHubGetV1 | GET /api/v1/quantbt/runs/{runId}/evidence | member | weak, 304 | q: workspace_id | read_authority, run_id, revision, availability, readiness, metric_registry_version, core, metrics, oos_performance?, lifecycle?, revision_binding?, claim, stages, series, warnings, source_absences, etag; + claims, run_declaration, enriched_analysis, summary_analytics, summary_analytics_v2 | EVIDENCE | evidence.controller.ts:30 | S6 metrics, claim, stages (pack T07) | NOT_ENABLED |
| researchEvidenceSeriesGetV1 | GET /api/v1/quantbt/runs/{runId}/evidence/series | member | weak, 304 | q: workspace_id, kind | run_id, revision, kind, availability, source_sample, values, etag | EVIDENCE | evidence.controller.ts:47 | S6 series for charts / RAG | NOT_ENABLED |

### 2.6 research-foundation.openapi.json (v1.0.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchJourneyGetV1 | GET /api/v1/research/journey | member | strong exact, 304, `max-age=0, must-revalidate` | q: workspace_id, run_id, stage, fold, study, trial, pick, params, trade, seq, event_seq, mode, schedule, route, playback_ordinal | schema_version `research.journey-response.v1`, descriptor revision 5, inspection, etag | none | foundation.controller.ts:24 | S9 cards, inspection cursor | EXISTING_CONFIRMED |
| researchEngineAtlasGetV1 | GET /api/v1/research/quantbt/atlas | member, payload per user | strong exact, 304 | q: workspace_id, release_id, route, mode | selected_release_id, selected_release_kind, atlas, historical_identity, etag; + portal_admission | none; upstream timeout `RESEARCH_FOUNDATION_ATLAS_TIMEOUT_MS` | foundation.controller.ts:44 | S3 route/mode/claim knowledge (pack X01) | EXISTING_CONFIRMED |

Upstream: Python `GET /internal/research/engine-atlas` (`SNAP:apps/portal/backend/src/portal_api/api/routes_research_internal.py:134`); config `SNAP:apps/control-api/src/config.ts:82`.

### 2.7 research-freeze.openapi.json (v1.1.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchFreezeDetailGetV1 | GET /api/v1/quantbt/runs/{runId}/freeze | member | weak, 304 (changed from strong) | q: workspace_id, fold | read_authority, revision, availability, readiness, provenance, freeze, artifact_bytes, stage4_binding?, parameter_authority?, source_absences, etag; + engine_pin, imported_alpha, native_freeze | FREEZE | freeze.controller.ts:35 | S6 selected params, parameter authority | NOT_ENABLED |
| researchFreezeVerifyPostV1 | POST /api/v1/quantbt/runs/{runId}/freeze/verify | member + CSRF; appends a byte-verification receipt (CORRECTED, §1) | none | q: workspace_id, fold; no body | freeze_revision, verified_at_utc_ms, result, verification_scope, integrity, artifact_bytes; + native_freeze | FREEZE; byte check sub-state needs ARTIFACT_BYTE_VERIFY | freeze.controller.ts:56 | S6 user-requested re-verify | NOT_ENABLED |

Receipt note: `SNAP:apps/control-api/src/research/freeze.service.ts:177-178`; utility slot `freeze.controller.ts:51-54`.

### 2.8 research-preflight.openapi.json (v1.0.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchPreflightCreateV1 | POST /api/v1/research/preflights | member + CSRF; per-actor manifest cap 8; TTL 600 s | none | workspace_id, requested_spec (v1/v2 schema, F32) | preflight_token, expires_at_utc_ms, may_create_run, requested/effective/dataset_binding/manifest digests, effective_spec, dataset_binding, snapshot, topology, resource_estimate, capability, gates?, run_admission? | none; VN observed source sub-path reads VN_OBSERVED_PROFILE | preflight.controller.ts:40 | S4 prepare with real declaration | EXISTING_CONFIRMED |
| researchPreflightGetV1 | GET /api/v1/research/preflights/{preflight_token} | member; token is actor-scoped | none | q: workspace_id | same as create | none | preflight.controller.ts:67 | S4 re-read admission facts | EXISTING_CONFIRMED |
| researchDatasetCatalogGetV1 | GET /api/v1/research/datasets | member, payload not workspace-scoped | none | q: workspace_id | schema_version, coverage_rule, datasets[≤16: dataset_id, venue, availability, source_class, usage_scopes, source_timezone, calendar_policy, timeframes, symbols] | none | dataset-catalog.controller.ts:25 | S1 data choice; v2 in §2.19 | EXISTING_CONFIRMED |

Config: `SNAP:apps/control-api/src/config.ts:77-79`. Upstream: `routes_research_internal.py:151`, `:285`. VN sub-path: `SNAP:apps/control-api/src/research/preflight.service.ts:339`.

### 2.9 research-progress.openapi.json (v1.0.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchProgressGetV1 | GET /api/v1/research/runs/{runId}/progress | member | none | q: workspace_id | run_id, run?, queue?, attempts?, availability, current, progress, retained_artifacts?, denied_artifacts?; + claims, native_execution, run_declaration | PROGRESS | progress.controller.ts:66 | S5 run status snapshot | NOT_ENABLED |
| researchProgressStreamV1 | GET /api/v1/research/runs/{runId}/events | member, re-checked every 5 s (F20) | none; resume by `Last-Event-ID` / after_seq | q: workspace_id, after_seq, limit | SSE events with `id:` sequence, heartbeat, `auth.expired` | PROGRESS | progress.controller.ts:115 | S5 live events | NOT_ENABLED |
| researchProgressConsoleGetV1 | GET /api/v1/research/runs/{runId}/console | member | none | q: workspace_id, after_seq, limit | after_seq, source_latest_sequence, retention_floor_sequence, lines | PROGRESS | progress.controller.ts:97 | S5 console page | NOT_ENABLED |
| researchRunRequestedSpecGetV1 | GET /api/v1/research/runs/{runId}/requested-spec | member | none | q: workspace_id | requested_spec, requested_spec_digest, alpha_id, alpha_version_id, execution_profile_id, created_at_utc_ms, clone | RUN_PRODUCER | progress.controller.ts:84 | S5 restore exact spec | NOT_ENABLED |
| researchProgressCancelV1 | POST /api/v1/research/runs/{runId}/cancel | member + CSRF; requester or `ADMIN` | none | workspace_id, reason? | run_id, status, source_marker (202) | PROGRESS | progress.controller.ts:281 | S5 cancel a run the actor owns | NOT_ENABLED |

Flag sites: `SNAP:apps/control-api/src/research/progress.service.ts:266`, `:363`, `:389`, `:537`, `:552`, `:614`, `:664`, `:674`, `:1020-1021`.

### 2.10 research-release-candidate-publication.openapi.json (v1.1.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchReleaseCandidatePublicationGetV1 | GET /api/v1/research/release-candidates/{releaseCandidateId}/publication | member | none | q: workspace_id | release_candidate_id, run_id, alpha_version_id, pack_digest, state, may_publish, blocked_reason, published, approval_read, approval, replayed; + attempt_count, blocked_action, claim_candidates, promotion_pick, reconcile_allowed, intent_actor | RELEASE_CANDIDATES; intake by PUBLICATION | release-candidate-publication.controller.ts:32 | S8 deep link only (pack X06) | NOT_ENABLED |
| researchReleaseCandidatePublishV1 | POST /api/v1/research/release-candidates/{releaseCandidateId}/publish | member + CSRF; `no-store` | none | q: workspace_id; schema_version, expected_pack_digest, request_key?, methodology_claim_id, summary? | same as GET | PUBLICATION | release-candidate-publication.controller.ts:47 | none; promotion to Execution is out of AI Native scope (V11 §11.6) | NOT_ENABLED |
| researchAlphaVersionPublicationGetV1 | GET /api/v1/research/alpha-versions/{alphaVersionId}/publication | member; id `^av_…` | none, `no-store` | q: workspace_id | schema_version `research.alpha-version-publication.v1`, alpha_version_id, availability, reason_code, publication, as_of_utc_ms | none for typed `NOT_PUBLISHED`; positive body reads the pack behind RELEASE_CANDIDATES | alpha-version-publication.controller.ts:24 | S8 "was this version published" fact for RAG | NOT_ENABLED |

### 2.11 research-release-candidate.openapi.json (v1.0.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchReleaseCandidateComposeGetV1 | GET /api/v1/quantbt/runs/{runId}/release-candidate | member | none, `no-store` (ETag removed) | q: workspace_id | state, availability, source_fingerprint, run, rail, taxonomy, certification_axes, gate_verdict, draft, fields, pack, local_seal, actions, mirror, source_absences; + display_label, final_audit_applicable, linked_final_audit, report_sealed, run_status, selected_params | RELEASE_CANDIDATES | release-candidate.controller.ts:42 | S8 deep link only | NOT_ENABLED |
| researchReleaseCandidateDraftPatchV1 | PATCH …/release-candidate/draft | member + CSRF (code; not in openapi) | none | q: workspace_id; expected_revision, expected_source_fingerprint, known_limitations, proposed_use_restrictions | same as compose | RELEASE_CANDIDATES | release-candidate.controller.ts:57 | none (human promotion path) | NOT_ENABLED |
| researchReleaseCandidateLocalSealCreateV1 | POST …/release-candidate/seal | member + CSRF (code; not in openapi) | none | q: workspace_id; draft_id, expected_draft_revision, expected_source_fingerprint | release_candidate_id, pack_digest, sealed_at_utc_ms, delivery_state, approval_state | RELEASE_CANDIDATES | release-candidate.controller.ts:76 | none | NOT_ENABLED |
| researchReleaseCandidatePackGetV1 | GET /api/v1/research/release-candidates/{releaseCandidateId} | member | none, `no-store` (ETag removed) | q: workspace_id | release_candidate_id, run_id, pack_digest, sealed_at_utc_ms, frozen_core, delivery; + display_label | RELEASE_CANDIDATES | release-candidate.controller.ts:96 | S8 read sealed pack as evidence | NOT_ENABLED |

### 2.12 research-replay.openapi.json (v1.0.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchReplayDetailGetV1 | GET /api/v1/quantbt/runs/{runId}/execute/replay | member; `no-store` | none | q: workspace_id, cursor, before, at, at_ordinal, limit | read_authority, revision `p17r1_…`, availability, readiness, provenance, route, equity_replay, candle_overview, route_capabilities, source_absences; + execution, market_overview, is_window, oos_window, holdout_window, identity, presentation_digest | REPLAY (+EVIDENCE) | replay.controller.ts:25 | S7 markers / inspector from published source events (pack X04) | NOT_ENABLED |

### 2.13 research-report.openapi.json (v1.4.0, was v1.3.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchReportDetailGetV1 | GET /api/v1/quantbt/runs/{runId}/report | member | weak, 304, `private, no-cache` (changed from strong) | q: workspace_id | report_revision, sealed_at_utc_ms, presentation_revision, frozen_core, approval_annotation, exports, etag; + availability, run_state, may_export, linked_final_audit, enriched_analysis, execution_profile; FrozenCoreV2 + native_report, final_audit | REPORTS; RS02 lane also CURRENT_SOURCE | report.controller.ts:38 | S8 frozen report | NOT_ENABLED |
| researchReportExportCreateV1 | POST …/report/exports | member + CSRF (code; not in openapi); export ≤512 KiB | none | q: workspace_id; format | job_id, report_revision, format, state, size_bytes, sha256, content_type, filename, download_href, failure_code (202) | REPORTS | report.controller.ts:52 | S8 EXPORT of a real artifact | NOT_ENABLED |
| researchReportExportStatusGetV1 | GET …/report/exports/{jobId} | member | none | q: workspace_id | same as create | REPORTS | report.controller.ts:72 | S8 poll export | NOT_ENABLED |
| researchReportExportDownloadGetV1 | GET …/report/exports/{jobId}/download | member | none; `Content-Disposition`, `X-Content-Type-Options` | q: workspace_id | bytes `application/json` or `text/csv` | REPORTS | report.controller.ts:87 | S8 download for capsule/RAG artifact reader | NOT_ENABLED |

Config: `SNAP:apps/control-api/src/config.ts:183-185`. Lane flags: `SNAP:apps/control-api/src/research/report.service.ts:109`, `:118`.

### 2.14 research-run-create.openapi.json (v1.0.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchRunCreateV1 | POST /api/v1/research/runs | member + CSRF + `ADMIN`; intents per F31 | none | schema_version, workspace_id, client_intent_id, preflight_token, requested_spec, intent_kind?, lineage? | run_id, status, replayed, requested/effective/dataset_binding/manifest digests, legacy (202); + reproduction | RUN_PRODUCER; imported lane IMPORTED_EXECUTION | run-create.controller.ts:32 | S4 REQUEST_RUN, one door shared with manual New Run | NOT_ENABLED |
| researchP04DeltaBindingInstallV1 | POST /api/v1/research/run-producer/p04-delta/install | member + CSRF + `ADMIN` | none | workspace_id | alpha_id, alpha_version_id, execution_adapter_id, adapter_contract_digest, alpha_revision, replayed | none at service level; FULL03/FULL06 bindings follow their flags | p04-delta-binding.controller.ts:34 | none (platform install) | EXISTING_CONFIRMED |

### 2.15 research-run-library.openapi.json (v1.1.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchRunLibraryListV1 | GET /api/v1/quantbt/runs | member | none | q: workspace_id, q, status, mode, alpha, ids, cursor, before, limit | read_authority, items, page, counters, status_counts, claim_ledger, filter_catalog, as_of_utc_ms | RUN_LIBRARY | run-library.controller.ts:38 | S6 run index, S9 run picker (pack X02) | NOT_ENABLED |
| researchRunLibrarySparklineV1 | GET /api/v1/quantbt/runs/{runId}/sparkline | member | none | q: workspace_id | run_id, values, availability, source_revision, source; + points | RUN_LIBRARY | run-library.controller.ts:51 | S6 thumbnail series | NOT_ENABLED |

### 2.16 research-search.openapi.json (v1.0.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchSearchDetailGetV1 | GET /api/v1/quantbt/runs/{runId}/search | member | weak, 304 | q: workspace_id, fold | revision `p15r1_…`, availability, readiness, as_of_basis, provenance, source_profile, requested_optimizer, claim_row, fixed_profile, selection, inspection, ledger, diagnostics, source_absences, etag; + imported_alpha, native_search | SEARCH | search.controller.ts:26 | S6 trials, selection | NOT_ENABLED |

### 2.17 research-split.openapi.json (v1.0.0)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchSplitDetailGetV1 | GET /api/v1/quantbt/runs/{runId}/split | member | weak, 304 | q: workspace_id | revision, availability, readiness, as_of_basis, dataset, provenance, timeline, protocol, windows, actions, absence_authority, absence_index, source_absences, etag; + run_declaration | SPLIT | split.controller.ts:26 | S6 folds, IS/OOS windows | NOT_ENABLED |

### 2.18 research-child-audit-companion.openapi.json (v1.0.0, new)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchChildAuditCompanionGetV1 | GET /api/v1/quantbt/runs/{run_id}/current-source/child-audit-companion | member | none, `no-store` | q: workspace_id, fold_id, context, audit_ordinal, limit, cursor | oneOf page: schema_version `research.child-audit-companion-page.v1`, run_id, availability, custody `FULL_SOURCE_RETAINED`, revision, manifest, scope, counts, rows, next_cursor; or typed absence | CURRENT_SOURCE | child-audit-companion.controller.ts:20 | S7 paged per-fold child audit rows | NOT_ENABLED |

Flag: `SNAP:apps/control-api/src/research/child-audit-companion.service.ts:19`.

### 2.19 research-dataset-index.openapi.json (v1.0.0, new)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchDatasetCatalogGetV2 | GET /api/v1/research/datasets/catalog-v2 | member, payload per user | none | q: workspace_id | schema_version, catalog_revision, as_of_utc_ms, index_availability, datasets, coverage_rule | none | dataset-index.controller.ts:143 | S1 indexed catalog with revision | EXISTING_CONFIRMED |
| researchDatasetSymbolsGetV1 | GET /api/v1/research/datasets/{dataset_id}/symbols | member; signed keyset cursor bound to workspace and query | none | q: workspace_id, q, kind, timeframe, cursor, limit | schema_version `research.dataset-symbols.v1`, dataset_id, catalog_revision, as_of_utc_ms, availability, items, total, next_cursor | none | dataset-index.controller.ts:151 | S1 symbol search | EXISTING_CONFIRMED |
| researchDatasetBarMetadataGetV1 | GET /api/v1/research/datasets/{dataset_id}/bar-metadata | member; window alignment checked | none | q: workspace_id, symbol, timeframe, start_utc_ms, end_exclusive_utc_ms, warmup_bars | catalog_revision, availability, reason_code, bars (count), first_bar_utc_ms, last_bar_utc_ms, warmup_bars_required, warmup_bars_available_before_start, verified_range, earliest_start_with_warmup_utc_ms, clock_basis, source_timezone | none | dataset-index.controller.ts:187 | S1 coverage and warmup facts; no OHLCV values | EXISTING_CONFIRMED |
| researchDeclarationEstimatePostV1 | POST /api/v1/research/datasets/declaration-estimates | member + CSRF, openapi `x-portal-csrf` | none | workspace_id, requested_spec | schema_version, metadata, profile_id, conditions, ready_for_preflight | none | dataset-index.controller.ts:71 | S4 pre-preflight estimate, ANALYZE effect `[SUY RA]` | EXISTING_CONFIRMED |

Upstream: `SNAP:apps/portal/backend/src/portal_api/api/routes_research_internal.py:174`, `:231`, `:257`.

### 2.20 research-final-audit.openapi.json (v1.0.0, new)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchLinkedFinalAuditGetV1 | GET /api/v1/quantbt/runs/{run_id}/final-audit | member | none, `no-store` | q: workspace_id | schema_version, parent_run_id, state, target_digest, profile_id, profile_digest, may_create, child_run_id, progress_href, verification | RUN_PRODUCER + WFO_PROFILE + RETAINED_ARTIFACTS | final-audit.controller.ts:30 | S8 audit state as evidence | NOT_ENABLED |
| researchLinkedFinalAuditCreateV1 | POST /api/v1/quantbt/runs/{run_id}/final-audit | member + CSRF (code; not in openapi) + `ADMIN` | none | q: workspace_id; client_intent_id, target_digest | same as GET (202) | same as GET | final-audit.controller.ts:35 | none; a compute request, human path `[ĐỀ XUẤT]` | NOT_ENABLED |

### 2.21 research-fixed-replay-companion.openapi.json (v1.0.0, new)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchFixedReplayObservationsGetV1 | GET /api/v1/quantbt/runs/{runId}/replay/observations | member | none, `no-store` | q: workspace_id, source_ordinal, limit, cursor | schema_version, run_id, availability, custody, execution_profile, scope, revision, manifest, counts, rows, next_cursor | REPLAY | fixed-replay-companion.controller.ts:16 | S7 fixed OOS observation pages | NOT_ENABLED |

Flag: `SNAP:apps/control-api/src/research/fixed-replay-companion.service.ts:19`.

### 2.22 research-run-setup.openapi.json (v1.1.0, new)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchRunVersionOptionsGetV1 | GET /api/v1/research/runs/version-options | member; 503 unless atlas release kind is CURRENT | none, `no-store` | q: workspace_id, alpha_id, alpha_version_id | schema_version, scope, context, source_revision, recipe_revision, presentation_revision, lifecycle_state, declared_timeframes, routes, preflight_required | none | run-setup.controller.ts:31 | S3 routes a version can take | EXISTING_CONFIRMED |
| researchRunSetupOptionsGetV1 | GET /api/v1/research/runs/setup-options | member | none, `no-store` | q: workspace_id, alpha_id, alpha_version_id, dataset_id, symbol, timeframe | schema_version, context, scope, source_revision, catalog_revision, warmup_bars, source_timezone, profiles, preflight_required, engine_options, recipe_revision, presentation_revision, preflight_policy | none | run-setup.controller.ts:46 | S3 setup capability snapshot | EXISTING_CONFIRMED |
| researchRunWindowSuggestionPostV1 | POST /api/v1/research/runs/window-suggestions | member + CSRF (code; not in openapi); 409 on stale `options_revision` | none | workspace_id, alpha_id, alpha_version_id, dataset_id, symbol, timeframe, profile_id, options_revision, start_utc_ms, end_exclusive_utc_ms, frequency, window_mode, train_window, initial_train_bars | schema_version, context, profile_id, options_revision, scope, policy, metadata, fold_authority, preflight_required | none | run-setup.controller.ts:54 | S3 read-only window suggestion; creates no job | EXISTING_CONFIRMED |

Read-only note: `SNAP:apps/control-api/src/research/run-setup.controller.ts:21`; stale check `:67-68`.

### 2.23 research-window-execution.openapi.json (v1.0.1, new)

| operationId | method path | auth/ACL note | ETag/304 | request key fields | response key fields | feature flag | controller file:line | AI Native use | status |
|---|---|---|---|---|---|---|---|---|---|
| researchWindowAnalyticsGetV1 | GET /api/v1/quantbt/runs/{runId}/windows/analytics | member | none, `no-store` | q: workspace_id, window, fold_id | WindowExecutionPage: schema_version, run_id, availability, revision, window, fold_id, descriptor, counts, rows, next_cursor, authority | REPLAY | window-execution.controller.ts:14 | S6 per-window analytics IS/OOS/HOLDOUT | NOT_ENABLED |
| researchWindowObservationsGetV1 | GET /api/v1/quantbt/runs/{runId}/windows/observations | member | none, `no-store` | q: workspace_id, window, fold_id, limit, cursor, at_utc_ms | WindowExecutionPage | REPLAY | window-execution.controller.ts:16 | S7 window observation pages | NOT_ENABLED |
| researchNativeExecutionRecordsGetV1 | GET /api/v1/quantbt/runs/{runId}/execution/records | member | none, `no-store` | q: workspace_id, window, fold_id, limit, cursor, at_utc_ms, record_kind ∈ ORDER, FILL, TRADE, COMMAND, ORDER_REPORT, LIFECYCLE | WindowExecutionPage | REPLAY | window-execution.controller.ts:18 | S7 native execution records for "why no trades" | NOT_ENABLED |
| researchWindowCompareGetV1 | GET /api/v1/quantbt/windows/compare | member; exactly two `rrun_` ids | none, `no-store` | q: runs, workspace_id, window, fold_id | schema_version, window, fold_id, basis, alignment, revision, runs, correlation | COMPARE | window-execution.controller.ts:20 | S8 two-run window compare | NOT_ENABLED |

Flags: `SNAP:apps/control-api/src/research/window-execution.service.ts:33`, `:75`.

### 2.24 Count

| status | ops |
|---|---|
| EXISTING_CONFIRMED | 18 (alpha import 5, preflight 2, datasets 1, journey 1, atlas 1, P04 install 1, dataset index 4, run setup 3) |
| NOT_ENABLED | 45 |
| BOBBY_UPSTREAM_GAP | 0 within openapi files; see §5 |
| total | 63 (d3d99f26: 47 = 11 + 36) |

`NOT_ENABLED` here means "dark under the checked-in default"; the deployed server may set the flags. `preview.sh` turns on 20 of the 26 control-api flags (F16). A receipt from the baseline environment must replace this column at NA-02 (V11 §5 NA-02).

---

## 3. Journey descriptor

| Item | SNAP fact | Locator |
|---|---|---|
| Revision 1 source | `journey.descriptor.ts`, revision 1 | `SNAP:apps/control-api/src/research/journey.descriptor.ts:13` |
| Revision 3 source | `journey.descriptor.v3.ts`, byte-identical to the old `journey.descriptor.v2.ts` after a rename apart from the file name token; `RESEARCH_JOURNEY_DESCRIPTOR_REVISION = 3` | `SNAP:apps/control-api/src/research/journey.descriptor.v3.ts:5`; `d3d99f26:apps/control-api/src/research/journey.descriptor.v2.ts` |
| Revision 4 source | `journey.descriptor.v4.ts`, revision 4, adds `requires_alpha: boolean`, true only for `alpha-version` | `SNAP:apps/control-api/src/research/journey.descriptor.v4.ts:12-14`, `:31` |
| Current source | `journey.descriptor.v5.ts`, `descriptor_id quantbt_journey`, `schema_version research.journey.v1`, `RESEARCH_JOURNEY_DESCRIPTOR_REVISION = 5`; remaps four shipped cards to canonical targets `alpha_import`, `run_library`, `new_run`, `run_progress` | `SNAP:apps/control-api/src/research/journey.descriptor.v5.ts:11`, `:20-25` |
| Served revision | foundation service imports the v5 module and refuses to serve when the newest registry row sha256 differs: `RESEARCH_FOUNDATION_DESCRIPTOR_MISMATCH` | `SNAP:apps/control-api/src/research/foundation.service.ts:24-26`, `:45-48`; `foundation.contract.ts:2` |
| Card fields | `card_id, title, description, target_kind ∈ {SHIPPED, RESEARCH_SCREEN, EXECUTION_HANDOFF}, target_key, availability ∈ {AVAILABLE, PLANNED, DEPENDENCY_REQUIRED}, requires_run, target_fragment, requires_alpha` | `SNAP:apps/control-api/src/research/journey.descriptor.v3.ts:7-18`; `journey.descriptor.v4.ts:14` |
| Phases / cards | 8 phases, 28 cards (3+3+2+2+2+9+3+4), 12 cards with `requires_run true`, 1 card with `requires_alpha true`, 6 mapping rows | `SNAP:apps/control-api/src/research/journey.descriptor.v3.ts:68-113` (count of card rows = 28, `true` in requires_run = 12) |
| AI Native cards | none (grep `ai-native`, `ai_native` = 0 in the descriptor files) | grep in `SNAP:apps/control-api/src/research/journey.descriptor*.ts` |
| Migrations | 056 revision 2, 067 revision 3, 078 revision 4, 092 revision 5 with sha256 `7e408074d63ee35cf3074de84a70d98d5481472df31d38c8a6c3ab91da01c9be` | `SNAP:apps/control-api/migrations/1723680000092_research-journey-descriptor-v5.sql:4-8`; listing grep `journey` = 4 files |
| Immutability | registry rows are insert-only; migration 092 says revisions 1-4 stay immutable | `SNAP:apps/control-api/migrations/1723680000042_research-foundation-v1.sql:8`, `:26`; `1723680000092_research-journey-descriptor-v5.sql:1-3` |

Where AI Native cards would go `[ĐỀ XUẤT]`: phase `ai_native_loop` at ordinal 3 with 7 cards, as in `PACK:docs/04_PORTAL_WIRING.md §2 D1`, with `ai-native-next requires_run false` per `PACK:docs/04_PORTAL_WIRING.md §8.5`. The `requires_alpha` field the pack needs now exists in the baseline, so the edit shrinks to a descriptor revision 6 module that extends v5, migration `1723680000145_…` inserting revision 6 with the module's exported sha256, and the frontend resolver keys. These files sit in `apps/control-api/src/research/**`, which V11 §4.1 does not grant; V11 §4.2 allows an additive "AI Native Journey descriptor" change only when the file is listed in `SCOPE_MANIFEST.yaml`. Owner of the edit stays open, see GAP-A1-08.

The pack scanned the live server at descriptor revision 5 with sha256 `7e408074…c9be` and a `requires_alpha` field (`PACK:docs/04_PORTAL_WIRING.md §1`). The baseline matches that sha256, so the live server and 7818d563 serve the same descriptor; GAP-A1-09 is closed.

---

## 4. Navigation and resolver

| Item | SNAP fact | Locator |
|---|---|---|
| Frontend resolver | `research/screenRoutes.ts` is the only place a `target_key` becomes a path. `SCREEN_ROUTES` 12 keys (journey_map, engine_atlas, alpha_import, new_run, command_center, run_library, run_library_legacy, alpha_imports_legacy, new_run_legacy, compare_runs, portal_map, portal_access); `RUN_SCREEN_SUFFIX` 14 keys, was 9; `ALPHA_SCREEN_SUFFIX` 2; `ALPHA_VERSION_SCREEN_KEYS` 1 | `SNAP:apps/portal/frontend/src/research/screenRoutes.ts:30-51`, `:52-78`, `:79-93`, `:94` |
| Safety rules | keys containing `/ \ :` are refused; unknown key → `null`; ids must match `^[A-Za-z0-9_-]{1,128}$` | `SNAP:apps/portal/frontend/src/research/screenRoutes.ts:108-129` |
| Run picker | `pickRunHref(key, scope)` = `/research/quantbt/runs?to=<key>`, plus `&group=1` for alpha scope; `needsRunToOpen`, `needsAlphaToOpen` | `SNAP:apps/portal/frontend/src/research/screenRoutes.ts:140-153`, `:190-193` |
| QuantBT root and sub-routes | `QUANTBT_ROOT = /research/quantbt`; module route list unchanged since d3d99f26: journey, atlas, runs/new, runs/:runId/{progress,evidence,split,search,freeze,execute,report,release-candidate}, release-candidates/:id, alpha-import, imports, alphas/:alphaId/{lineage,compare}, compare, alphas/:alphaId/:version, runs, runs/legacy; `runs/legacy` now redirects to `runs` | `SNAP:apps/portal/frontend/src/features/quantbt/routes.ts:16`; `SNAP:apps/portal/frontend/src/features/quantbt/QuantBTModule.tsx:400-449`, `:443` |
| Shell navigation | `portal/navigation.ts` renders sidebar, command palette and breadcrumbs from `GET /api/v1/portal/registry`; file unchanged since d3d99f26; no research target keys | `SNAP:apps/portal/frontend/src/portal/navigation.ts:111`, `:145-160`, `:200`, `:231`; `SNAP:apps/portal/frontend/src/portal/client.ts:116` |
| Route mount | `QUANTBT_RESEARCH` → `QuantBTModule` with wildcard | `SNAP:apps/portal/frontend/src/app/PortalRoutes.tsx:106` |
| `/navigation/resolve` | absent: no controller, no openapi path, no frontend client (grep `navigation/resolve`, `return_context` = 0) | grep in `SNAP:apps`, `SNAP:packages` |

PACK asks for a server resolver with allowlisted keys, identity refs and `return_context_ref` (`PACK:docs/04_PORTAL_WIRING.md §8.1–§8.3`; V11 §11.1 row Navigation). The baseline has only the client-side map, which follows the "no server string becomes a URL" rule. AI Native resolver work is GAP-A1-08.

---

## 5. Gaps

Each gap = something a V11 §11.1 surface or a PACK dependency names that has no operation in SNAP. Category per V11 §15.4. Candidate status per V11 §11.1. Column "on 7818d563" records whether the gap still holds on the baseline.

| gap id | surface | missing capability | evidence searched | candidate status | category | owner | on 7818d563 |
|---|---|---|---|---|---|---|---|
| GAP-A1-01 | S2 | Authorized source read for editor and agent; registry entries carry `source_digest` only and parse returns `source_file_ref` + ≤16-field `mirror`, never text (gate G1) | `SNAP:packages/contracts/schemas/research-alpha-import.v1.schema.json` `$defs/SourceResponse` keys; 5 alpha-import ops unchanged; `PACK:docs/03_BACKEND_DEPENDENCIES.md §6` N16 | BOBBY_UPSTREAM_GAP | Q_UPSTREAM_REQUEST | Q | yes |
| GAP-A1-02 | S1 | Bar / OHLCV values for market context. Narrowed: `catalog-v2`, `/symbols`, `/bar-metadata` now exist, but `bar-metadata.bars` is a count and no research operation returns bar values | §2.19; `SNAP:packages/contracts/openapi/research-dataset-index.openapi.json` `BarMetadata.bars` integer; `PACK:docs/02_SOURCE_BASIS.md` K15 | BOBBY_UPSTREAM_GAP for the values reader; AI Native market-context module itself is T (V11 §8.1) | Q_UPSTREAM_REQUEST | Q (reader) / T (module) | partly: metadata closed in 8829f7a03dad10d650b5be01067feb7205e78ddb, values still absent |
| GAP-A1-03 | S3 | Setup capability reads `version-options`, `setup-options`, `window-suggestions` | §2.22 | CLOSED_UPSTREAM | Q_UPSTREAM_REQUEST | Q | no; closed in 7cfdcecbcf0086ce1d43dc8dc80c0e304a016aaf |
| GAP-A1-04 | S4 | Command lookup by identity (gate G2). `client_intent_id` is unique per workspace and replay returns `replayed true`, but no GET by command identity exists and admission runs before replay detection, so a retry after preflight TTL fails first | `SNAP:apps/control-api/migrations/1723680000043_research-run-producer-v1.sql:81`; `SNAP:apps/control-api/src/research/run-create.service.ts:89`, `:446-449`; `run-admission.service.ts:130`; F29; no GET parameter named `*intent*`, `request_key` or `command*` in 23 files | BOBBY_UPSTREAM_GAP | Q_UPSTREAM_REQUEST | Q | yes |
| GAP-A1-05 | S4 | Run admission for imported or AI-authored alphas. Narrowed: imported AlphaVersions admit through the restricted P17 adapter when IMPORTED_EXECUTION is on; clone and reproduce intents exist; `ADMIN` still required; AI-authored source still goes through import first | F31; M16; M17 | BOBBY_UPSTREAM_GAP for non-ADMIN and for the flag posture | Q_UPSTREAM_REQUEST | Q | partly: imported lane added in 5a5c79b7fa5f871ae0f2f01dd5b6ce6e133d3619 |
| GAP-A1-06 | S4 | Aggregate / shared resource admission read (gate G3): no operation exposes queue position, slots or a typed `WAITING_RESOURCE`; progress `queue` and the freeze utility slot are per-run | grep `WAITING_RESOURCE`, `queue_position` over 23 research files = 0; `SNAP:apps/control-api/migrations/1723680000039_research-durable-scheduler.sql:61`; `SNAP:apps/control-api/src/research/utility-verify-admission.service.ts`; V11 §14.3 | BOBBY_UPSTREAM_GAP (governor); AI-side adapter is T | Q_UPSTREAM_REQUEST | Q | yes |
| GAP-A1-07 | S6 | Revision-pinned evidence read (gate G5): reads return `revision` + ETag but no GET parameter names a revision | no GET parameter containing `revision` in 23 files | CONSUMER_EXTENSION (pin revision, compare on read, typed `STALE`); historical read would be BOBBY_UPSTREAM_GAP | T_IN_SCOPE (+ optional Q_UPSTREAM_REQUEST) | T / Q | yes |
| GAP-A1-08 | S9 | Server resolver `POST /navigation/resolve`, `return_context_ref`, AI Native journey cards (gate G4). `requires_alpha` now exists | §3, §4; `PACK:docs/04_PORTAL_WIRING.md §8` | CONSUMER_EXTENSION for the AI Native resolver; descriptor revision 6 + migration 145 is additive wiring needing a scope-manifest entry (V11 §4.2) | T_IN_SCOPE + Q_UPSTREAM_REQUEST (descriptor) | T / Q | partly: `requires_alpha` added in a293b4a2e6622ef80527778e87fb6b2fb922e82d; resolver and AI Native cards absent |
| GAP-A1-09 | S9 | Baseline mismatch: live server descriptor revision 5 vs snapshot revision 3 | §3 | CLOSED_UPSTREAM | Q_UPSTREAM_REQUEST | Q | no; baseline serves revision 5, added in d1e0b83986055fadf6876ee9241cee6cb9397cc1 |
| GAP-A1-10 | S5 | SSE fan-out caps 20 viewers per run; an AI Native backend that subscribes once per chat session could exhaust it. `[ĐỀ XUẤT]` one server-side subscription per run inside AI Native, re-fanned to its sessions | `SNAP:apps/control-api/src/research/progress.fanout.ts:37` | CONSUMER_EXTENSION | T_IN_SCOPE | T | yes |
| GAP-A1-11 | all writes | OpenAPI CSRF drift (F09): header name fixed; 5 protected writes still declare no header | F08, F09 | BOBBY_UPSTREAM_GAP (contract hygiene) | Q_UPSTREAM_REQUEST | Q | partly: name fixed in 659bcf6b3dfc823601e58be1c00da5a3b685e48d |
| GAP-A1-12 | S2, S4 | External schemas `research-alpha-import.v1`, `research-requested-spec.v1/v2` | F32 | CORRECTED: never a gap, the files were in the branch at d3d99f26 | Q_UPSTREAM_REQUEST | Q | no |
| GAP-A1-13 | S5 | Flag posture: every progress, evidence, compare and window surface is dark under defaults and in `compose.yaml`; consumer slice VS-* needs the baseline flag set and a dev receipt | F12, F16 | NOT_ENABLED until Bobby states the dev flag set | P_CONTRACT_DEPENDENCY | Q | yes; 26 flags default false |

Not gaps, recorded so they are not re-raised:
- `GET /api/v1/research/alphas?workspace_id=…` exists in the research API, see §2.1; pack row T02 can read EXISTING_CONFIRMED on the research path (`PACK:docs/04_PORTAL_WIRING.md §2` v3.2 note).
- Replay publishes `route_capabilities` and `source_absences`, and native execution records now publish typed ORDER and FILL rows, so markers can follow source events without inferring fills (V11 §11.1 row Replay; §2.23).
- Execution `GET /api/v1/execution/market/venue-candles` exists but belongs to Execution and is excluded by V11 §11.6 (`SNAP:apps/control-api/src/execution/market-candles.controller.ts:57`, `:66`; file unchanged since d3d99f26). The same exclusion applies to the retained-review context of M15.

---

## 6. Locators not resolved in SNAP

- Committed live-route ledger used by `SNAP:scripts/research-loop-v11/test-route-inventory.sh` (`p01-baseline.mjs --live-routes`).
- Deployed flag values on the server; only `compose.yaml` defaults and `preview.sh` are in SNAP.
- Resolved since d3d99f26: `packages/contracts/schemas/research-*.schema.json` and `packages/contracts/generated/portal-api.d.ts` exist in the baseline tree and also existed at d3d99f26 (`git cat-file -e` on both commits).
