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
| BR-28 | Migration prefix collision: the ai-native files `1723680000100/101/102` shared prefixes with three research migrations and sorted before them, so node-pg-migrate refuses a database that already ran the research files | before any shared database | every ai-native migration | **RESOLVED 2026-10-23 by rename (DX-87)**: `1723680000145/146/147`; residual risk for Bobby: a later upstream file taking 145–147 |
| BR-29 | `AI_NATIVE_REF_ACCESS` is still bound to `AdmitAllRefAccess`; profile ref resolution and the ALPHA check of `GET profiles/{alpha_id}` fall back to it | ANX-02 exit gate | `POST observations` / `assessments` / `decisions`, `GET profiles/{alpha_id}` | **OPEN · T_IN_SCOPE**: membership checked first; refs pinned in the actor's own session resolve; anything else is admitted by the port (DX-S2-B3-5, DX-S2-B3-14) |
| BR-30 | Exposure ledger writes only the TOOL channel: no PROMPT, CARD or SUMMARY rows, no context blocks, no summary closure, no row for a tool output without a card | before compaction or summaries reach the model | holdout bookkeeping, HF-V11-11 | **OPEN · T_IN_SCOPE**: the ledger is a lower bound of what the model saw; nothing on screen or in a record claims "untouched" |
| BR-31 | Guide v1.1 §17.6 fields missing from the frozen exposure contract: dataset, window and label coverage, source availability time, exposure purpose, evaluation unit and information set, branch; holdout touch per evaluation unit is not derivable | ANX-07 | exposure-aware answers, compaction | **OPEN · T_IN_SCOPE**: conservative `EXPOSURE_REQUIRES_REVIEW` on any incomplete, truncated or absent read |
| BR-32 | `receipt_read_at_utc_ms` of a profile ref is taken from the request and never checked against the session's event log | ANX-02 exit gate | `OBSERVATION_VALUE_UNSOURCED` guard | **OPEN · T_IN_SCOPE**: the ref must still resolve (BR-29); a client could cite a read time that has no persisted receipt |
| BR-33 | No agent write path, no retract, no tombstone for profile records (guide v1.1 §17.5) | ANX-07 | agent-proposed observations, user corrections | **OPEN · T_IN_SCOPE**: user writes only, `RECORDED`; `AGENT` / `PROPOSED` exist in the contract but no route writes them |
| BR-34 | Screen 05 inputs the backend does not publish yet: `SnapshotAxes.evidence` / `review` are constants `UNBOUND` / `NOT_REQUESTED`; `ContextPatchRequest` has no lane field; receipts and cards carry no C06 values; no run-bound Evidence Hub deep link with lane and cursor (VD-F05-1, VD-F05-2) | ANX-02 wave 3 | 05 readiness chip, lane select, C06 cells, `Open in Evidence Hub` | **OPEN · T_IN_SCOPE + Q_UPSTREAM_REQUEST (deep link)**: lane as a `UI_SELECTION` pin, C06 cells read from the Hub in the browser (DX-82), CTA opens the run's Evidence route |
| BR-35 | Verification: the server must accept the FE-composed `evidence_ref` `<run>@<revision>#<lane>/metrics/<metric>` on `POST observations` | before PV6 | `Save lesson` | **RESOLVED 2026-10-23 by test (amended 2026-10-23, PV6)**: `ai-native-profile.spec.ts` describe `S2-B3 · BR-35 screen 05 Save lesson with a browser-composed evidence_ref`, 3 tests, and PV6 Save lesson POST 201; residual for the AI Native backend owner: the rule is `session.contract.ts:1090` `z.string().min(1).max(200)` with no grammar check (F5-36) |
| BR-36 | No deployment transport adapter and no compose wiring for the analysis worker; a job of 8 192 bars inline may exceed a 1 MB NATS message | before analysis runs outside a dev cell | `Analyze this`, `Find counterexamples` beyond in-process scans, `Rerun · same binding` | **OPEN · T drafts, Q wires**: `UnavailableAnalysisTransport` → `POST analyses` 503 `ANALYSIS_RESOURCE_UNAVAILABLE`; `LocalSubprocessRunner` only on dev and test cells behind its flag; stage the job file instead of inlining it (F6-01) |
| BR-37 | Worker → control-api result route through the gateway / BFF is missing; Fastify keeps its 1 MiB body limit | before a deployed worker | worker result ingress | **OPEN · Q_UPSTREAM_REQUEST**: ingress flag-gated, signed principal, body ≤ 1 000 000 bytes, loopback only |
| BR-38 | Real enforcement of the analysis limits needs a container (non-root, no egress, read-only mounts, pids, cgroup memory) | ANX-03 exit gate on a deployed cell | every analysis job | **OPEN · Q_UPSTREAM_REQUEST**: in-process rlimits and stubs; every result carries `enforcement` with container `NOT_PROVEN` |
| BR-39 | DATASET bars are not readable in control-api; only dataset metadata through `ResearchDatasetIndexClient` on the user routes | before DATASET analyses | data resolver on a dataset, analyses over dataset bars | **OPEN · Q_UPSTREAM_REQUEST**: DATASET binding metadata only; agent path 422 `MARKET_BINDING_NOT_RESOLVABLE`; a DATASET page carries no bars |
| BR-40 | No SSE event for analysis transitions; the snapshot ETag includes `compute` but `snapshot_revision` does not move | screen 02 wave 2 | analysis card live state | **OPEN · T_IN_SCOPE**: poll `GET analyses/{aid}` with ETag (F6-04) |
| BR-41 | Tool catalog is not config-aware: the four analysis tools are listed while `FEATURE_AI_NATIVE_ANALYSIS` is off | before a provider sees the catalog | agent tool choice | **OPEN · T_IN_SCOPE**: the executor fails typed `AI_NATIVE_ANALYSIS_NOT_ENABLED` (F6-06) |
| BR-42 | Job contract gaps: `JobBars` has no `as_of_utc_ms`; STAGED manifests have no `rows_dropped`; worker enforcement record (filled by S3-C1) | ANX-03 wave 2 | reproducibility of a job, honest row counts | **OPEN · T_IN_SCOPE**, enforcement part **RESOLVED 2026-10-23** by S3-C1: F6-02, F6-03 |
| BR-43 | No cancel route for an analysis; task `STOP` does not cancel analyses | screen 02 wave 2 | `Stop agent` during an analysis | **OPEN · T_IN_SCOPE**: the attempt runs to its wall limit and the governor releases the slot (F6-05) |
| BR-44 | `tooling/snapshot.py` does not track `packages/contracts/ai-native/analysis/*` | before the worker schemas change | contract drift detection | **OPEN · T_IN_SCOPE**: the worker's drift test compares its bundled copies to the repo schemas (F6-08) |
| BR-45 | Screen 02 Path B consumer of the S3 operations is the FE package of wave 2 | S3 wave 2 | all 02 Path B rows | **OPEN · T_IN_SCOPE, in progress**: S3-A1; R2 rows `unused_capability: true` meanwhile |
| BR-46 | Worker limits in containers are not enforced by anything in this work; `RLIMIT_AS` is refused or ignored on darwin | ANX-03 exit gate | memory cap | **OPEN · T + Q**: Linux test enforces `RLIMIT_AS`; darwin reports `NOT_ENFORCED`; container `NOT_PROVEN` (F6-10) |
| BR-47 | Backend wheel packaging of `portal_api/ai_native` for a worker image: the directory has no `__init__.py` and the wheel was never built with it | before a worker image | worker deployment | **OPEN · T drafts, Q builds**: run from the source tree with `python3 -I worker.py` (F6-09) |
| BR-48 | The pytest lane for the worker in backend CI never ran: pytest is installed neither on the Mac nor on the server | before the backend CI lane is claimed | worker CI evidence | **OPEN · T_IN_SCOPE**: stdlib `unittest` lane ran on Mac 3.13 / 3.12 / 3.9.6 and server 3.10.12 (F6-11) |
| BR-49 | Screen 02 cold entry (no session) cannot offer `Import source`: the navigation affordance reaches the frontend only through a session snapshot, so before a session exists the button is disabled with `navigation.resolve is not offered yet`; spec 02 §9 asks cold entry to offer create/pick | before screen 02 cold entry is accepted | cold-entry import affordance | **OPEN · B_CONTRACT**: disabled with the reason (PV7 VISUAL_DECISION, DX-110) |
| BR-50 | Stdlib-only public loader: move `_load_imported_entrypoint` and its bounds out of `portal_api/workers/research_child.py` into a dependency-free module that does not import the `portal_api.services` package `__init__` (pydantic v2 + jsonschema today), so the preview sandbox can call the exact loader | before ANX-04 is accepted | S4 authoring | **OPEN · Q_UPSTREAM_REQUEST** (Bobby): DEFINITION_FILE only for multi-definition sources; single-function sources answer PREVIEW_LOADER_UNAVAILABLE unless `AI_NATIVE_PREVIEW_PYTHON` names the backend runtime (DX-120, Q-01, DX-S4-C1-3) |
| BR-51 | Helper binding API: call a bound helper with declared arguments/slice (`G:1105` Study from alpha); the loader returns only the entrypoint | before ANX-04 is accepted | S4 authoring | **OPEN · Q_UPSTREAM_REQUEST** (Bobby): helper layers NOT_COMPUTED with `BINDING_HELPER_NOT_SUPPORTED` (D-3) |
| BR-52 | Scope-only parse/gates entry plus public scope-only reads for the digest claim and version list, so the agent path can run Check candidate without a PortalUser | before ANX-04 is accepted | S4 authoring | **OPEN · Q_UPSTREAM_REQUEST** (Bobby): Check candidate and Register are user actions; the agent reads `val_` and offers the action (D-6, Q-09) |
| BR-53 | Preview sandbox container enforcement and preview SSE: extend BR-38 and BR-40 to subject `ai_native.preview.v1` | before ANX-04 is accepted | S4 authoring | **OPEN · T_IN_SCOPE** (thanhvuong): rlimits as S3 (RLIMIT_AS not enforced on darwin), every preview result carries `enforcement`; the frontend polls with ETag |
| BR-54 | The control-api image does not copy `packages/contracts/ai-native/templates`, so the TEMPLATE draft origin answers 503 in a container | before ANX-04 is accepted | S4 authoring | **OPEN · B_DEPLOY** (Bobby): override with `AI_NATIVE_DRAFT_TEMPLATE_DIR`; BLANK and PARENT_REVISION origins unaffected |
| BR-55 | A registration could land between the drafts headGate and a draft insert | before ANX-04 is accepted | S4 authoring | **CLOSED in code · T_IN_SCOPE** (thanhvuong): registration takes the draft advisory lock `hashtextextended('ai_native.draft:<id>',149)` (S4-B2); closed with BR-56 |
| BR-56 | Drafts headGate read the registration outside its locked transaction | before ANX-04 is accepted | S4 authoring | **CLOSED in code · T_IN_SCOPE** (thanhvuong): draft writes re-check the registered head inside the same advisory lock (B1-F1) |
| BR-57 | Scope-only read of the registered version's analysis digest, for the long Q-08 sentence `structural validation passed; registry already contains these bytes` | before ANX-04 is accepted | S4 authoring | **OPEN · Q_UPSTREAM_REQUEST** (Bobby): the short form `registry already contains these bytes` always (DX-S4-B2-3) |
| BR-58 | `AiNativeErrorStatus` has no 502, so an upstream bad gateway is mapped to 503 | before ANX-04 is accepted | S4 authoring | **OPEN · T_IN_SCOPE** (thanhvuong): 503 with `details.native_status` carrying the real code (DX-S4-B2-8) |
| BR-59 | `version_label` parsed from ALPHA_CONTRACT on `AiNativeDraftRevisionHeader` (or the draft axis), so screen 02 shows the version without a preview | before ANX-04 is accepted | screens 02/03 | **OPEN · B_CONTRACT** (thanhvuong): identity shows `version not read` unless a preview contract was read on the head bytes |
| BR-60 | Default pins or a per-revision contract read (`GET drafts/{id}/revisions/{rid}/contract`), so the first preview does not send `{}` and Inputs are evaluated before a preview | before ANX-04 is accepted | screens 02/03 | **OPEN · B_CONTRACT** (thanhvuong): first preview sends `{}`; Inputs NOT_EVALUATED before any preview |
| BR-61 | Read the latest validation of a revision (`GET authoring/validations?draft_id&revision_id`, or `validation_id` on the draft_validation axis) | before ANX-04 is accepted | screens 02/03 | **OPEN · B_CONTRACT** (thanhvuong): after a reload a FAIL / EXPIRED record shows a typed absence plus the server reason |
| BR-62 | Structured line/span on a FAIL gate from the analyser | before ANX-04 is accepted | screens 02/03 | **OPEN · Q_UPSTREAM_REQUEST** (Bobby): the line appears only inside the verbatim upstream message |
| BR-63 | Stranded durable intent: after 503 TRANSPORT_UNKNOWN / 502 UPSTREAM_REJECTED / a crash after the intent insert, the upstream run row exists QUEUED but its id was never returned; a same-intent re-POST recovers it only inside the 600 s preflight TTL because admission runs before the replay lookup | before ANX-05 is accepted | S5 experiments / dispatch | **OPEN · Q_UPSTREAM_REQUEST** (Bobby): reconcile replays while the stored preflight is fresh, else UNKNOWN `LOOKUP_UNAVAILABLE_BR14` (F8-10) |
| BR-64 | Agent-path admission reads (setup options, atlas, catalog, progress) without a PortalUser, or a reviewed bounded delegated permit | before ANX-05 is accepted | S5 experiments / dispatch | **OPEN · Q_UPSTREAM_REQUEST** (Bobby): agent writes DRAFT plans only; the user compiles; snapshot evidence NOT_OBSERVED |
| BR-65 | Service entry for run setup options and window suggestions (controller-private today) | before ANX-05 is accepted | S5 experiments / dispatch | **OPEN · Q_UPSTREAM_REQUEST** (Bobby): the compiler and the REAL preflight mirror the controller composition behind parity tests |
| BR-66 | Dev cell for VS-B: five research flags on, a dispatching portal-api / NATS / worker, an ADMIN test identity in the AI Native workspace, the imported adapter binding | before ANX-05 is accepted | S5 experiments / dispatch | **CLOSED for the qualification (S12, superseded note)**: thanhvuong self-hosted the cell (DX-319, DX-328; `cell/README.md`) with the research flags, portal-api / NATS / worker, the test identities and the imported adapter binding; real VS-B steps ran there (`REAL_BROWSER_E2E_REPORT.md`). History: **OPEN · Q_UPSTREAM_REQUEST + B_DEPLOY** (Bobby): FIXTURE runtime; every real row NOT_RUN; ANX-05 exit gate NOT_MET |
| BR-67 | Distinct native code for an intent conflict (today collapsed into RESEARCH_RUN_CREATE_INVALID) | before ANX-05 is accepted | S5 experiments / dispatch | **OPEN · Q_UPSTREAM_REQUEST** (Bobby): classified OUTCOME_UNKNOWN; messages never parsed |
| BR-68 | SSE for experiment and command transitions | before ANX-05 is accepted | S5 experiments / dispatch | **OPEN · T_IN_SCOPE** (thanhvuong): the frontend polls GET commands/{id} with ETag |
| BR-69 | Canonical fixtures for an admitting preflight, a run-create response and a full progress read | before ANX-05 is accepted | S5 experiments / dispatch | **OPEN · Q_UPSTREAM_REQUEST** (Bobby): the FIXTURE runtime always ends FAILED_BEFORE_ADMISSION |
| BR-70 | AbortSignal (or a delegated create) on upstream run create, so no PortalUser stays referenced by an in-flight create after our timeout | before ANX-05 is accepted | S5 experiments / dispatch | **OPEN · Q_UPSTREAM_REQUEST** (Bobby): we store nothing and start no new call after the abort |
| BR-71 | A human-only path to a READY plan: a windows input on screen 04 or upstream window suggestions | before ANX-05 is accepted | S5 experiments / dispatch | **OPEN · DECISION** (thanhvuong + Bobby): every 03 / 02 / picker entry lands INCOMPLETE PROBE_WINDOWS_REQUIRED; only an agent DRAFT with windows reaches READY (F8-01) |
| BR-72 | Authority-confirmed exact reuse: a read that confirms requested/effective spec digests, dataset snapshot, engine release and evidence readiness for a run | before batch reuse is claimed beyond `declared` | S6 compile / approve reuse re-check | **OPEN · Q_UPSTREAM_REQUEST**: declared exact reuse labelled `snapshot not re-resolved` (interpretation limit) |
| BR-73 | Lookup of runs by requested-spec digest inside a workspace (reuse candidates, `G:443` step 4) | before automatic reuse suggestions | S6 compiler | **OPEN · Q_UPSTREAM_REQUEST**: reuse is declared per node by the author or agent |
| BR-74 | Shared governor read (heavy-slot occupancy, queue position, ACL-filtered holder, memory reservation) and fair share with manual jobs (extends BR-12) | before a queue position is shown | S6 pacing / screen 04 | **OPEN · Q_UPSTREAM_REQUEST**: AI-side pacing (1 active AI run per actor), queue `NOT_PUBLISHED · BR-12`; UXB-T088…T092 NOT_RUN |
| BR-75 | Bounded permit check at run admission (approval id, expiry, revocation at the authority commit boundary; extends BR-14, BR-63) | before revoke/expiry are claimed authority-linearized | S6 gates | **OPEN · Q_UPSTREAM_REQUEST**: D3 gate under experiment + command locks; receipts list any run admitted before the boundary |
| BR-76 | Background continuation of an approved batch without a click (needs BR-14, BR-63, BR-75 and a delegated-execution review, OD-1) | product decision | S6 Run the rest | **OPEN · DECISION (thanhvuong + Bobby)**: one node per user request; copy never says the batch continues by itself |
| BR-77 | Canonical fixtures for a COMPLETED progress read with SEALED evidence and for a cancel answer (extends BR-69) | before FIXTURE can show REUSED or cancel | S6 FIXTURE runtime | **OPEN · Q_UPSTREAM_REQUEST**: FIXTURE reuse `NOT_VERIFIED_FIXTURE` (INCOMPLETE); cancel disabled |
| BR-78 | Persisted view-context selection (session + view_context_id → selected experiment/node; agent `UI_SELECTION` component) | before the agent reads the user's selected node | S6 selection | **OPEN · T_IN_SCOPE**: selection by snapshot query only; agent scope by pins |
| BR-80 | Bounded run-status list or stored terminal marker for the actor's AI runs | before pacing runs on long histories | S6 pacing | **OPEN · Q_UPSTREAM_REQUEST**: pacing reads every ADMITTED AI command of the actor (cost grows with history) |
| BR-79 | Store read of the actor's leased READY commands for pacing | — | S6 pacing | **CLOSED IN SCOPE** (DX-194, 2026-10-23) |
| BR-81 | Evidence-ready signal for AI Native (scope-only progress / evidence event or read) so a review can be triggered without a held PortalUser (extends BR-20) | before automatic reviews | S7 reviews | **OPEN · Q_UPSTREAM_REQUEST**: reviews only on the user's request once a session read reports evidence AVAILABLE |
| BR-82 | Real bridge for model-written compaction summaries, review quality evaluation, native cache receipts and cost per task (extends BR-10) | S8 | S7 context / reviews | **OPEN · P_CONTRACT_DEPENDENCY**: deterministic compaction; review prose UNVERIFIED; cache counters null + UNKNOWN |
| BR-83 | Capsule export to a provider or external recipient, and capsule import | ANX-08 | S7 capsules | **OPEN · DECISION (thanhvuong + Bobby)**: WORKSPACE_DOWNLOAD refs-only manifest, provider egress NONE |
| BR-84 | Core idea and invariant profile entries with user approval and revision | before 05 / 06 show core idea | S7 profile | **OPEN · T_IN_SCOPE**: `NOT_RECORDED` rows on 05 / 06 |
| BR-85 | Research branch object (session branch with context, exposure across threads, `tasks.control BRANCH`) | before Branch is offered | S7 06 | **OPEN · T_IN_SCOPE**: child draft + inherited exposure; Branch disabled with its reason |
| BR-86 | VS-E entry actions inside the protected Research screens (`Discuss this run`, `Review this branch`, return context) | before Research hands off to AI Native | S7 entries | **OPEN · Q_UPSTREAM_REQUEST**: AI Native entries only from its own screens |
| BR-87 | Hub read of a stated evidence revision (or revision history) | before older findings can be re-checked | S7 finding checks | **OPEN · Q_UPSTREAM_REQUEST**: `FINDING_REVISION_STALE` for a moved revision |
| BR-88 | Bobby confirms the real bridge offers `reviews.submit` to REVIEW tasks (task-kind tool subsets on the bridge side) | S8 | S7 reviews | **OPEN · P_CONTRACT_DEPENDENCY**: the plan carries the REVIEW subset and its ref (DX-227); the executor and the gateway subset check refuse it elsewhere |
| BR-89 | Scope-only native run status read so the EXECUTION diagnosis can report OK | before EXECUTION can read OK | S7 readout | **OPEN · Q_UPSTREAM_REQUEST**: EXECUTION diagnosis never OK, typed reason |
| BR-94 | Product paths for ANALYSIS / AUTHORING / EXPERIMENT task kinds (every user send is a CHAT task) | before those packs are live | S7 context packs | **OPEN · T_IN_SCOPE**: CHAT pack and full catalog for sends; REVIEW pack for reviews |
| BR-95 | Content delivery: the bridge request carries refs only; a real adapter needs the prompt content and tool schemas (consumer pull port `AI_NATIVE_CONTEXT_MATERIALIZER`, proposed CI-13) | before a real adapter can answer | S8 materializer | **OPEN · P_CONTRACT_DEPENDENCY**: materializer bound in-process behind the provider flag; no real adapter calls it |
| BR-96 | Bridge contract v1.1.0-proposed acceptance (CI-01…CI-15), adapter registration hunk and actor-context resolver | before an adapter is registered | S8 provider boundary | **OPEN · P_CONTRACT_DEPENDENCY**: contract 1.0.0-proposed; no adapter registered by us; conformance lane `provider` NOT_RUN |
| BR-97 | Egress policy owner, per-deployment defaults and the permission allowed to change them | before a real profile is admitted | S8 egress | **OPEN · DECISION (Bobby)**: `AI_NATIVE_EGRESS_POLICY` unset → no REAL profile admitted; TEST_ADAPTER rule only |
| BR-98 | Pricing snapshot format, location and owner | before any cost is priced | S8 usage | **OPEN · P_CONTRACT_DEPENDENCY**: every cost `UNKNOWN · PRICING_NOT_CONFIGURED` |
| BR-99 | Meaning and enforcement of `budget_ref` | before token budgets are claimed | S8 provider | **OPEN · P_CONTRACT_DEPENDENCY**: constant ref; attempt / review caps only |
| BR-100 | Logout / account-switch signal from Portal auth for capability and connection invalidation | before long-lived capability caches | S8 capability cache | **OPEN · Q_UPSTREAM_REQUEST**: per-actor capability cache, 60 s TTL, dropped on AUTH_REVOKED |
| BR-101 | Workspace-level usage totals need an existing permission | before workspace totals are shown | S8 usage/actor | **OPEN · DECISION (thanhvuong + Bobby)**: actor's own totals only |
| BR-102 | First real provider, dev connection, native response fixtures per model + transport, operational receipt | before any real-provider lane | S8 conformance / benchmark | **OPEN · P_CONTRACT_DEPENDENCY**: fixture and scripted lanes only; provider lanes NOT_RUN |
| BR-103 | The capability read needs a `connectionRef` before any binding exists (consumer sends "default") | before per-user connections | S8 capability | **OPEN · P_CONTRACT_DEPENDENCY**: "default" with a transient capability actor context |
| BR-104 | Membership or consent revocation is caught only at the next continuation or resume, not inside one long streaming step | before long streaming steps on a real provider | S8 egress gates | **OPEN · P_CONTRACT_DEPENDENCY**: gates at turn start, before each tool and before every continuation |
| BR-105 | Invalid bridge events with the provider flag on | — | S8 boundary | **CLOSED** (DX-258: S7 handling kept) |
| BR-106 | `EGRESS_CLASS_UNKNOWN` refusal at materialize time | — | S8 materializer | **CLOSED** (DX-259: fail closed as DENIED) |
| BR-107 | AI Native artifact / staging retention and orphan cleanup: owner and policy (H:1499); no deletion path exists under `AN/analysis` or `AN/authoring`, lexical builds are append-only (BR-24) | before production enable | analysis artifacts, preview staging, lexical builds | **OPEN · Q_UPSTREAM_REQUEST (T drafts the policy)**: nothing is deleted; disk growth bounded by per-job caps; the runbook lists the paths |
| BR-108 | Metrics export for the H:1096 measures (queue wait, model latency, TTFT, tool / preview latency, sandbox RSS, DB write rate, artifact IO, admission and review delay); control-api has no metrics library | before production enable | operations, ANX-09 observability | **OPEN · Q_UPSTREAM_REQUEST**: Nest logs + S9 harness distributions, labelled `IN_PROCESS_FIXTURE_*` |
| BR-109 | Browser lane on the server or in CI (no Chrome on the server, installs forbidden) | before server-side browser evidence is required | A1 lane, PV rounds | **OPEN · DECISION (Bobby)**: Mac-only browser evidence on a server-built bundle; server browser NOT_RUN |
| BR-110 | pg client tools or Bobby's window for the backup / restore drill (`pg_dump -n ai_native`, restore into a disposable database, read check) | before production enable | rollback proof, DX-272 drill | **OPEN · B_DEPLOY**: retention by design (down sections keep data); drill NOT_RUN |
| BR-111 | Resource envelope for load runs on the shared server (HV1-D09, H:1643, G:1914): ≤ 20 sessions, ≤ 2 Python workers, ≤ 15 min, test DB only, at a time Bobby names | before the test-DB load profile runs | L1 test-DB load profile | **OPEN · DECISION (Bobby, HV1-D09)**: Mac memory-store load lane only; test-DB load NOT_RUN |
| BR-112 | Causal tasks have no typed cutoff refusal and no retrospective switch: the contract has no refusal or result for a cutoff, every `label_available` sample is true, and no retrospective action, mode or field exists (S9 A1 Q-5, Backend request @codex) | before VS-G is accepted | VS-G causal scope and retrospective research | **OPEN · B_CONTRACT** (Backend request @codex): VS-G stays partial, exposure half only; the frontend invents no refusal, action or field |
| BR-113 | No zod schema is exported for the upstream `ResearchProgressConsoleResponse` (`research/progress.service.ts`) or the window-compare response; the S10-C1 readers check local strict / passthrough shapes (`context/readers/run-progress.ts:49-61`, `replay.ts` `WindowCompareShapeSchema`) and never repair a body (S10-C1, Backend request @codex) | before the console / window-compare reads are qualified on a real run | `research.read_run_progress` CONSOLE, `research.read_replay` WINDOW_COMPARE | **OPEN · B_CONTRACT** (Backend request @codex): local shape check, a mismatch is a typed absence |
| BR-114 | The send `action_id` (`analysis.request` and the other closed values) has no server affordance naming it; the server classifies it (`AN/message.service.ts:114`, `AN/gateway/policy.ts:595`) and a blind send gets 409 `AI_NATIVE_SEND_ACTION_NOT_ENABLED` where CONTEXT_V1 is off (S10-A1 Backend request 1 @codex) | before screens 02 / 03 / 04 pass `action_id` | send from the 02 / 03 / 04 affordances | **OPEN · B_CONTRACT** (Backend request @codex): the FE sends no `action_id`; CHAT default unchanged |
| BR-115 | No ANALYSIS draft origin: `AN/drafts/drafts.contract.ts:175` offers BLANK / TEMPLATE / PARENT_REVISION / REGISTERED_VERSION only, so 02 Path B `Draft a source from this` cannot create a draft from an analysis (F7-15; S10-A1 Backend request 2 @codex) | before 02 Path B drafts from an analysis | 02 Path B | **OPEN · B_CONTRACT** (Backend request @codex): the control stays disabled and its reason points to Blank study / a template |
| BR-116 | No capsule selection read: `AN/capsules/capsules.controller.ts:48` POST exports and `:57` GET one capsule, nothing lists or selects capsules for a scope (F10-06; S10-A1 Backend request 3 @codex) | before 06 offers a capsule picker | 06 capsule selection | **OPEN · B_CONTRACT** (Backend request @codex): no picker drawn; capsules open from their own links only |
| BR-90 | R2 rows for the S7 routes | — | S7 ledger | **CLOSED** (lead task, DX-232) |
| BR-91 | Bridge request pack / catalog refs follow the compiled plan | — | S7 gateway | **CLOSED IN SCOPE** (DX-227) |
| BR-92 | REVIEW packs and subset live for reviews | — | S7 reviews | **CLOSED IN SCOPE** (DX-227) |
| BR-93 | Manifest / snapshot show the pack actually used | — | S7 context | **CLOSED IN SCOPE** (DX-227) |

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
  upstream_contract_ref: S2W1:apps/control-api/migrations/1723680000101_ai-native-rag-v1.sql:76-87 (renamed to 145/146/147 on 2026-10-23, DX-87) append-only guards, GRANT SELECT, INSERT to portal_research_runtime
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

## S2 wave 2 blocks (2026-10-23, ANX-02 profile records, exposure ledger, screen 05)

Locators: `S2W2:` = the branch after `patches/s2w2-over-ae463ed0.patch` (sha256-16 `a534d626750d142d`, 53 `diff` headers, on `ae463ed0`, amended 2026-10-23, PV6); `BE/` = `apps/control-api/src/ai-native/`, `FE/` = `apps/portal/frontend/src/features/ai-native/`. Profile and exposure rules cite guide v1.1 §17.3–§17.6 (`GUIDE11`). Every block is `baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de`.

```yaml
- gap_id: BR-28
  status: RESOLVED
  resolved_at: 2026-10-23
  resolution: rename (DX-87)
  reported_by: thanhvuong
  upstream_owner: thanhvuong; bobby (Q, platform) for the residual note
  category: T_IN_SCOPE
  upstream_contract_ref:
    - 7818d563:apps/control-api/migrations/1723680000100_research-full03-product-qualification.sql
    - 7818d563:apps/control-api/migrations/1723680000101_research-full04-mode-recipes.sql
    - 7818d563:apps/control-api/migrations/1723680000102_research-full04-full-sample-exposure.sql
    - newest upstream file 1723680000144_execution-pending-recall-control.sql
  consumer_operation: node-pg-migrate up on any database that already ran the research files
  expected_capability: ai-native migrations sort after every upstream migration already applied
  observed_response_or_missing_contract: "the ai-native files 100/101/102 sort before the research files of the same prefix (`ai` < `research`); node-pg-migrate answers `Not run migration … is preceding already run migration` (the migrate CLI has an N09 preflight precedent)"
  minimal_reproduction: "[SUY RA] apply the research migrations, then the ai-native 100 file, on one database; not reproduced on a shared database because none ever ran the old names"
  requested_upstream_change: "[ĐỀ XUẤT] Bobby: keep 145…147 free upstream, or tell thanhvuong before an upstream file takes them; DX-20's reserved range 100…199 never held"
  affected_actions: []
  safety_behavior_until_resolved: "renamed to S2W2:apps/control-api/migrations/1723680000145_ai-native-session-v1.sql, 1723680000146_ai-native-rag-v1.sql, 1723680000147_ai-native-profile-v1.sql; only disposable test databases ever applied the old names (ANX-01 and wave 1 harness)"
  residual_risk: a later upstream migration numbered 145, 146 or 147 collides again
  acceptance_test_ref: server DB lane of wave 2, PASS (amended 2026-10-23, PV6): 11 files, 245 passed, 0 skipped; migrations 145–147 applied in order on a disposable database of the server test cell
- gap_id: BR-29
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S2W2:apps/control-api/src/ai-native/ai-native.module.ts:98 { provide: AI_NATIVE_REF_ACCESS, useClass: AdmitAllRefAccess }
    - S2W2:apps/control-api/src/ai-native/context/ref-access.ts:28 AdmitAllRefAccess
  consumer_operation: aiNativeObservationCreateV1, aiNativeAssessmentCreateV1, aiNativeDecisionCreateV1 ref resolution; aiNativeProfileGetV1 ALPHA check
  expected_capability: a resolver that answers from the research read ACL of the actor for a run or alpha that is not pinned in the cited session
  observed_response_or_missing_contract: the port admits every ref; ANX-01 F2-07 already noted that `DENIED` is unreachable until ANX-02 binds a resolver
  minimal_reproduction: 'test `ai-native-profile.spec.ts::refuses an unresolvable ref: nothing named, another alpha, a foreign session, or a run the ref-access port denies` uses a denying stub; the module binding admits all'
  requested_upstream_change: "[ĐỀ XUẤT] T: bind a resolver over the in-process readers (membership + a scope read of the run or alpha), no new upstream contract"
  affected_actions: [Save lesson, record assessment, propose decision, open profile]
  safety_behavior_until_resolved: membership re-checked first; a ref pinned in the actor's own session of the same workspace resolves; the record keeps the ref verbatim
  acceptance_test_ref: HF-V11-12
- gap_id: BR-30
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - GUIDE11 §17.6 channels tool, prompt, chart, attachment, summary; summary inherits the closure of its sources
    - S2W2:apps/control-api/src/ai-native/profile/exposure.service.ts:97 exposureRowsFor (TOOL rows from persisted cards only)
  consumer_operation: exposure ledger
  expected_capability: rows for PROMPT (context blocks), CARD, SUMMARY (closure of the sources a summary used) and for tool outputs without a card
  observed_response_or_missing_contract: only TOOL rows for persisted `tool.call.completed` events whose card parses
  minimal_reproduction: 'test `ai-native-profile.spec.ts::writes one row per persisted tool.call.completed that carries a card, and none otherwise`'
  requested_upstream_change: "[ĐỀ XUẤT] T: write PROMPT rows from the context compiler manifest, SUMMARY rows with the union of source exposures when compaction lands (ANX-07)"
  affected_actions: [compaction, holdout-aware answers]
  safety_behavior_until_resolved: the ledger is read as a lower bound; no `holdout_untouched` flag exists anywhere
  acceptance_test_ref: HF-V11-11
- gap_id: BR-31
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - GUIDE11 §17.6 branch/task, resource/ref/revision, dataset/window/label coverage, source availability time, delivery/usage time, channel, exposure purpose, policy decision; per evaluation unit and information set
    - S2W2:apps/control-api/migrations/1723680000147_ai-native-profile-v1.sql:69-90 exposure_events columns
  consumer_operation: exposure ledger, future compaction
  expected_capability: the §17.6 fields on each row
  observed_response_or_missing_contract: the frozen contract carries no coverage, source availability time, purpose, evaluation unit or information set, or branch; holdout touch per evaluation unit cannot be derived
  minimal_reproduction: compare `AiNativeExposure` in the openapi with GUIDE11 §17.6
  requested_upstream_change: "[ĐỀ XUẤT] T: `ai_native.exposure.v2` additive columns once readers publish coverage and availability time; until then no row claims them"
  affected_actions: [holdout-aware answers]
  safety_behavior_until_resolved: policy `EXPOSURE_REQUIRES_REVIEW` whenever the read is incomplete, truncated or has an absence
  acceptance_test_ref: HF-V11-11
- gap_id: BR-32
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref: S2W2:apps/control-api/src/ai-native/profile/profile.service.ts OBSERVATION_VALUE_UNSOURCED guard (DX-S2-B3-4)
  consumer_operation: aiNativeObservationCreateV1
  expected_capability: a PRESENT value counts as sourced only when one of its refs matches a persisted READ_RECEIPT or EVIDENCE card of the cited session (operation, ref, read time)
  observed_response_or_missing_contract: any non-null `receipt_read_at_utc_ms` satisfies the guard
  minimal_reproduction: "[SUY RA] POST observations with a PRESENT value and a ref whose read time has no matching event"
  requested_upstream_change: "[ĐỀ XUẤT] T: match against the event log inside the write transaction"
  affected_actions: [Save lesson]
  safety_behavior_until_resolved: the browser cites only receipts it rendered (DX-83); the ref must resolve
  acceptance_test_ref: 05-A02
- gap_id: BR-33
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref: GUIDE11 §17.5 the user can edit or withdraw a note; retention keeps a tombstone
  consumer_operation: profile records
  expected_capability: an agent write path that stores `AGENT` / `PROPOSED` records through the gateway, a retract operation and a tombstone row
  observed_response_or_missing_contract: routes write user records only (`USER`, `RECORDED`); nothing retracts or tombstones
  minimal_reproduction: openapi lists six operations, none retracts
  requested_upstream_change: "[ĐỀ XUẤT] T, ANX-07: agent tool `profile.propose_observation` (PROPOSE_CHANGE, user acceptance), `POST records/{id}/retract` appending a tombstone row"
  affected_actions: [agent observations on 05, corrections]
  safety_behavior_until_resolved: records are append-only and user-authored; an agent observation on screen stays proposed and is not saved
  acceptance_test_ref: HF-V11-30
- gap_id: BR-34
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong for the axes, the lane field and C06 values on receipts; codex / bobby (Q) for the run-bound Hub deep link
  category: T_IN_SCOPE + Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S2W2:packages/contracts/openapi/ai-native-session.openapi.json SnapshotAxes.evidence, SnapshotAxes.review literals
    - S2W2:packages/contracts/openapi/ai-native-session.openapi.json ContextPatchRequest (no lane)
    - PACK:docs/screens/05_read_results.md §12 VD-F05-1, VD-F05-2
  consumer_operation: screen 05 readiness chip, lane select, C06 cells, Open in Evidence Hub
  expected_capability: axes that follow the receipts; a lane field on context patches; C06 values on the receipt or card; a deep link that lands on the run, lane and revision
  observed_response_or_missing_contract: axes constant; lane recorded as `UI_SELECTION` pin `lane:<LANE>`; values read from the Hub in the browser; CTA opens the run's Evidence route without lane or cursor
  minimal_reproduction: 'tests `readResults.test.tsx::records the lane as one UI_SELECTION pin, historical by default`, `::opens the Evidence Hub and replay through the allowlisted resolver, header and card alike`'
  requested_upstream_change: "[ĐỀ XUẤT] T: derive axes from the receipts, add `lane` to ContextPatchRequest, carry C06 cells on the READ_RECEIPT card; Q: run-bound Hub route with lane and revision (VD-F05-1)"
  affected_actions: [Open in Evidence Hub, lane select, Read historical lane, readiness chip]
  safety_behavior_until_resolved: browser reads under the user's own access, keyed by actor and workspace; a read may upgrade readiness, never downgrade
  acceptance_test_ref: 05-A07, 05-A12
- gap_id: BR-35
  status: RESOLVED   # (amended 2026-10-23, PV6)
  resolved_at: 2026-10-23
  resolution: "closed by test: S2W2:apps/control-api/test/ai-native-profile.spec.ts:829 describe `S2-B3 · BR-35 screen 05 Save lesson with a browser-composed evidence_ref`, 3 tests: zod and OpenAPI accept `#HISTORICAL`, `#CURRENT_SOURCE` and `@UNREVISIONED#HISTORICAL/oos_performance/…`; a POST built from the FE `available` fixture answers 201 with value and evidence_ref verbatim; the same POST with `receipt_read_at_utc_ms: null` answers 422 OBSERVATION_VALUE_UNSOURCED and stores nothing. Refs may omit `lane`; the `available` fixture receipt now carries `lane: HISTORICAL`. PV6 Save lesson POST 201 in the browser over the stub"
  residual_risk: "evidence_ref is only z.string().min(1).max(200) at session.contract.ts:1090, no grammar check; residual for the AI Native backend owner (F5-36)"
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S2W2:apps/portal/frontend/src/features/ai-native/state/researchEvidence.ts:49 evidenceRefOf = `${runId}@${revision ?? "UNREVISIONED"}#${lane}/${path}`
    - S2W2:apps/control-api/src/ai-native/context/readers/evidence.ts:87 evidenceRef, same grammar
    - S2W2:apps/control-api/src/ai-native/session.contract.ts:1090 evidence_ref z.string().min(1).max(200)
  consumer_operation: aiNativeObservationCreateV1 from Save lesson
  expected_capability: a server spec posts the FE grammar with a realistic run id and revision and gets 201
  observed_response_or_missing_contract: profile specs post `ev_<run>` only (`ai-native-profile.spec.ts:103`, `ai-native-profile.db.spec.ts:75`); static check matches the grammar and the zod bound
  minimal_reproduction: add a case to `ai-native-profile.spec.ts` with `rrun_<32 hex>@<revision>#HISTORICAL/metrics/sharpe`
  requested_upstream_change: "[ĐỀ XUẤT] T: that spec case; check the 200-character bound against the longest published revision"
  affected_actions: [Save lesson]
  safety_behavior_until_resolved: a 400 `AI_NATIVE_PROFILE_INVALID` would surface through the refusal mapper; nothing is stored
  acceptance_test_ref: 05-A02 · PASS (amended 2026-10-23, PV6)
```

## S3 wave 1 blocks (2026-10-23, ANX-03 market context, analysis jobs, governor, worker)

Locators: `S3W1:` = the branch after `patches/s3w1-over-f17ab8e4.patch` (sha256-16 `8847db0e6ec90b27`, 90 `diff` headers, on `f17ab8e4`); `BE/` = `apps/control-api/src/ai-native/`, `AN/` = `BE/analysis/`, `WK/` = `apps/portal/backend/src/portal_api/ai_native/`; `GUIDE11` = guide v1.1. Every block is `baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de`. BR-36…BR-45 come from the S3-B1 report, BR-46 from S3-C1, BR-47 and BR-48 from the lead.

```yaml
- gap_id: BR-36
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong drafts the adapter; bobby (Q, platform) owns compose and the message bus
  category: T_IN_SCOPE + Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S3W1:apps/control-api/src/ai-native/analysis/analysis.ports.ts:26 AI_NATIVE_ANALYSIS_TRANSPORT
    - S3W1:apps/control-api/src/ai-native/analysis/analysis.ports.ts:66-72 UnavailableAnalysisTransport throws AI_NATIVE_ANALYSIS_TRANSPORT_NOT_CONFIGURED
    - S3W1:apps/control-api/src/ai-native/ai-native.module.ts:184-190 LocalSubprocessRunner or UnavailableAnalysisTransport
  consumer_operation: aiNativeAnalysisCreateV1, aiNativeAnalysisRerunV1, analysis.execute
  expected_capability: a transport that delivers `ai_native.analysis.v1` jobs to a worker on a deployed cell
  observed_response_or_missing_contract: only the local subprocess runner exists; the full job travels inline with up to 8 192 bars (DX-S3-B1-7), which may exceed a 1 MB NATS message `[SUY RA]`
  minimal_reproduction: start control-api with FEATURE_AI_NATIVE_ANALYSIS=true and FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER=false, then POST analyses → 503
  requested_upstream_change: "[ĐỀ XUẤT] T: an adapter that stages the job file under AI_NATIVE_ARTIFACT_ROOT and publishes ids only; Q: compose service for the worker and the subject on the bus"
  affected_actions: [Analyze this, Rerun · same binding, Find counterexamples beyond the in-process scan]
  safety_behavior_until_resolved: 503 ANALYSIS_RESOURCE_UNAVAILABLE with Retry-After; nothing is queued as RUNNING
  acceptance_test_ref: ANX-03 exit gate; BT/ai-native-analysis.spec.ts transport cases
- gap_id: BR-37
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: bobby (Q, platform)
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S3W1:apps/control-api/src/ai-native/analysis/analysis-ingress.controller.ts:37 AI_NATIVE_ANALYSIS_INGEST_MAX_BODY_BYTES = 1_000_000
    - S3W1:apps/control-api/src/ai-native/analysis/analysis-ingress.controller.ts:40-78 signed principal check
  consumer_operation: POST /internal/ai-native/analysis/{analysisId}/attempts/{attemptId}
  expected_capability: a gateway or BFF route that lets a worker in another container reach the ingress with the signed principal
  observed_response_or_missing_contract: the ingress is reachable in process and on loopback only; Fastify's 1 MiB body limit stays
  minimal_reproduction: none on a deployed cell; the spec posts in process
  requested_upstream_change: "[ĐỀ XUẤT] Q: route the worker to the ingress like /internal/research/progress"
  affected_actions: [every analysis result]
  safety_behavior_until_resolved: flag-gated 404; no secret → 503 ANALYSIS_INGRESS_UNAVAILABLE; foreign principal → 403
  acceptance_test_ref: BT/ai-native-analysis.spec.ts ingress cases
- gap_id: BR-38
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: bobby (Q, platform)
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - GUIDE11 §19.2 analysis sandbox 1 active, 512 MiB, 30 s CPU, 60 s wall
    - S3W1:apps/portal/backend/src/portal_api/ai_native/README.md "Limits" row container NOT_PROVEN
  consumer_operation: every analysis job
  expected_capability: a worker container with non-root user, no egress, read-only mounts, pids and memory limits
  observed_response_or_missing_contract: in-process rlimits and stubs only; network and subprocess stubs are best effort
  minimal_reproduction: inspect the `enforcement` record of any result
  requested_upstream_change: "[ĐỀ XUẤT] Q: the versioned analysis image and its runtime profile"
  affected_actions: [Analyze this, Find counterexamples, Rerun · same binding]
  safety_behavior_until_resolved: the result says NOT_PROVEN; no claim of isolation on screen or in docs
  acceptance_test_ref: ANX-03 exit gate "resource cap enforced"
- gap_id: BR-39
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: bobby (Q, research data)
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S3W1:apps/control-api/src/ai-native/analysis/market-context.service.ts:9-12 dataset metadata only, bars not readable
    - S3W1:apps/control-api/src/ai-native/analysis/market-context.service.ts:79-81, :192 agent path refused
    - S3W1:apps/control-api/src/ai-native/ai-native.module.ts:178 AI_NATIVE_DATASET_METADATA → ResearchDatasetIndexClient
  consumer_operation: aiNativeMarketContextResolveV1 and aiNativeMarketContextBarsV1 with source_kind DATASET; market.resolve_context
  expected_capability: a bounded bars read of a research dataset for a symbol, timeframe and range
  observed_response_or_missing_contract: control-api reads dataset metadata only, and only with a PortalUser
  minimal_reproduction: market.resolve_context with source_kind DATASET → 422 MARKET_BINDING_NOT_RESOLVABLE
  requested_upstream_change: "[ĐỀ XUẤT] Q: a bounded dataset bars read, or a worker-side reader the job can name"
  affected_actions: [data resolver on a dataset, Analyze this over dataset bars]
  safety_behavior_until_resolved: VENUE and FIXTURE only for bars; DATASET binding metadata on the user routes
  acceptance_test_ref: 02-A05
- gap_id: BR-40
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S3W1:apps/control-api/src/ai-native/session.service.ts:90-91 compute axis reader
    - S3W1:apps/control-api/src/ai-native/projection.ts:192 snapshot_revision from the session row
  consumer_operation: aiNativeAnalysisGetV1, session SSE
  expected_capability: an event when an attempt changes state, or a snapshot revision that moves with `compute`
  observed_response_or_missing_contract: no analysis event type; the snapshot ETag covers `compute` but `snapshot_revision` stays
  minimal_reproduction: watch the session stream while an attempt goes QUEUED → RUNNING → SUCCEEDED
  requested_upstream_change: "[ĐỀ XUẤT] T: an `analysis.attempt.changed` event or a revision bump"
  affected_actions: [analysis card state on 02]
  safety_behavior_until_resolved: poll with If-None-Match
  acceptance_test_ref: 02-A08
- gap_id: BR-41
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S3W1:apps/control-api/src/ai-native/gateway/policy.ts:138 AI_NATIVE_TOOL_CATALOG static
    - S3W1:apps/control-api/src/ai-native/gateway/policy.ts:263-290 four analysis tools
  consumer_operation: bridge tool list
  expected_capability: tools offered only when their flag is on
  observed_response_or_missing_contract: the catalog is a frozen constant
  minimal_reproduction: FEATURE_AI_NATIVE_ANALYSIS=false and read the catalog
  requested_upstream_change: "[ĐỀ XUẤT] T: filter the catalog by config at compile time of the context"
  affected_actions: [agent tool choice]
  safety_behavior_until_resolved: the executor fails typed AI_NATIVE_ANALYSIS_NOT_ENABLED
  acceptance_test_ref: BT/ai-native-analysis.spec.ts:848
- gap_id: BR-42
  status: OPEN
  partially_resolved_at: 2026-10-23
  resolution_part: worker enforcement record filled by S3-C1
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S3W1:apps/control-api/src/ai-native/analysis/analysis.contract.ts:55-62 AiNativeAnalysisJobBarsSchema without as_of_utc_ms
    - S3W1:apps/control-api/src/ai-native/analysis/analysis.contract.ts:141-156 STAGED manifest without rows_dropped
    - S3W1:apps/control-api/src/ai-native/analysis/analysis.contract.ts:200 enforcement record
  consumer_operation: worker job, aiNativeAnalysisGetV1
  expected_capability: a job names the time its bars were read; a staged manifest says how many rows were dropped
  observed_response_or_missing_contract: both fields absent
  minimal_reproduction: read CT/samples/job.episodes.json and result.partial.truncated.json
  requested_upstream_change: "[ĐỀ XUẤT] T: additive optional fields"
  affected_actions: [Rerun · same binding, Next page]
  safety_behavior_until_resolved: binding `resolved_at_utc_ms` and coverage PARTIAL carry the facts
  acceptance_test_ref: 02-A19
- gap_id: BR-43
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S3W1:apps/control-api/src/ai-native/analysis/analysis.controller.ts:123-215 no cancel route
  consumer_operation: tasks.control STOP during analysis.execute
  expected_capability: cancel an attempt; STOP cancels the analyses of the task
  observed_response_or_missing_contract: no route; the worker supports SIGTERM → CANCELLED
  minimal_reproduction: STOP a task waiting in analysis.execute
  requested_upstream_change: "[ĐỀ XUẤT] T: POST analyses/{aid}/attempts/{attempt}/cancel and a STOP hook"
  affected_actions: [Stop agent]
  safety_behavior_until_resolved: the attempt ends at its wall limit; the slot is released
  acceptance_test_ref: none yet
- gap_id: BR-44
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S3W1:packages/contracts/tooling/snapshot.py:22 TRACKED static list, ai-native entries at :511-517
  consumer_operation: contracts snapshot check
  expected_capability: the two analysis schemas and their samples are tracked
  observed_response_or_missing_contract: not in the list (DX-S3-B1-1)
  minimal_reproduction: change CT/job.schema.json and run snapshot.py --check → still PASS
  requested_upstream_change: "[ĐỀ XUẤT] T: add the paths to TRACKED"
  affected_actions: []
  safety_behavior_until_resolved: worker drift test against its bundled copies
  acceptance_test_ref: none yet
- gap_id: BR-45
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S3W1:upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json nine rows unused_capability true
  consumer_operation: the nine public analysis operations
  expected_capability: screen 02 Path B consumes them
  observed_response_or_missing_contract: no screen in wave 1
  minimal_reproduction: none
  requested_upstream_change: "T: S3-A1 in wave 2"
  affected_actions: [02 Path B rows]
  safety_behavior_until_resolved: no browser entry point
  acceptance_test_ref: 02-A03, 02-A07, 02-A08
- gap_id: BR-46
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong (tests) and bobby (Q, container)
  category: T_IN_SCOPE + Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S3W1:apps/portal/backend/src/portal_api/ai_native/README.md "Limits" memory row NOT_ENFORCED on darwin
    - S3W1:apps/portal/backend/tests/ai_native/analysis_worker/test_ai_native_analysis_limits.py:188-194 darwin expectation and Linux-only test
  consumer_operation: every analysis job
  expected_capability: memory cap enforced wherever the worker runs
  observed_response_or_missing_contract: darwin refuses or ignores RLIMIT_AS; nothing in this work enforces limits inside a container
  minimal_reproduction: run the limits test on the Mac → 1 skipped
  requested_upstream_change: "[ĐỀ XUẤT] Q: cgroup memory limit in the worker container"
  affected_actions: [every analysis job]
  safety_behavior_until_resolved: enforcement record NOT_ENFORCED on darwin; Linux server ENFORCED
  acceptance_test_ref: ANX-03 exit gate
- gap_id: BR-47
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong drafts; bobby (Q, platform) builds images
  category: T_IN_SCOPE + Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S3W1:apps/portal/backend/pyproject.toml:36-37 [tool.setuptools.packages.find] where = ["src"]
    - S3W1:apps/portal/backend/src/portal_api/ai_native/README.md metadata row "Location", no __init__.py
  consumer_operation: worker image build
  expected_capability: the worker and its bundled schema JSON files ship in an installable artifact
  observed_response_or_missing_contract: "the lead records the directory as outside find_packages today; setuptools' default `namespaces = true` for `packages.find` may still pick up a directory without `__init__.py`, and the JSON files would need package data; the wheel was never built [SUY RA]"
  minimal_reproduction: build the backend wheel and list portal_api/ai_native/**
  requested_upstream_change: "[ĐỀ XUẤT] T: decide wheel or source-tree image; Q: image build"
  affected_actions: [worker deployment]
  safety_behavior_until_resolved: run from the source tree with python3 -I worker.py
  acceptance_test_ref: none yet
- gap_id: BR-48
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S3W1:apps/portal/backend/src/portal_api/ai_native/README.md "Tests" backend CI form with pytest
    - S3W1:apps/portal/backend/pyproject.toml pytest optional dependency, testpaths tests
  consumer_operation: backend CI
  expected_capability: the worker tests run under pytest in backend CI
  observed_response_or_missing_contract: pytest is not installed on the Mac or the server; only the stdlib unittest lane ran
  minimal_reproduction: python3 -m pytest → No module named pytest
  requested_upstream_change: "[ĐỀ XUẤT] T: run the pytest lane on a cell with the dev extras installed"
  affected_actions: []
  safety_behavior_until_resolved: unittest 83 tests on Mac 3.13 / 3.12 / 3.9.6 and server 3.10.12
  acceptance_test_ref: none yet
- gap_id: BR-49
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: codex
  category: B_CONTRACT
  upstream_contract_ref:
    - S3W2:apps/portal/frontend/src/features/ai-native/screens/WriteIndicator.tsx dock action Import source (affordance from the snapshot)
    - hifi docs/screens/02_write_indicator.md §9 cold entry
  consumer_operation: screen 02 cold entry, no session
  expected_capability: a session-less read that says whether navigation.resolve (import source) is offered for the actor
  observed_response_or_missing_contract: the capability is only carried by GET sessions/{id}/snapshot
  minimal_reproduction: open /research/quantbt/ai-native/write with no session → Import source disabled, reason "navigation.resolve is not offered yet"
  requested_upstream_change: "[ĐỀ XUẤT] B: expose the navigation affordance on a session-less capability read (or on the dataset catalog), additive"
  affected_actions: [import_source]
  safety_behavior_until_resolved: disabled with the reason; enabled once a session exists
  acceptance_test_ref: PV7 r02_cold
- gap_id: BR-50
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S4W1: see phase-reports/ANX-04.md
  consumer_operation: S4 drafts / previews / authoring
  expected_capability: "Stdlib-only public loader: move `_load_imported_entrypoint` and its bounds out of `portal_api/workers/research_child.py` into a dependency-free module that does not import the `portal_api.services` package `__init__` (pydantic v2 + jsonschema today), so the preview sandbox can call the exact loader"
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "DEFINITION_FILE only for multi-definition sources; single-function sources answer PREVIEW_LOADER_UNAVAILABLE unless `AI_NATIVE_PREVIEW_PYTHON` names the backend runtime (DX-120, Q-01, DX-S4-C1-3)"
  acceptance_test_ref: S4 wave 1 specs
- gap_id: BR-51
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S4W1: see phase-reports/ANX-04.md
  consumer_operation: S4 drafts / previews / authoring
  expected_capability: "Helper binding API: call a bound helper with declared arguments/slice (`G:1105` Study from alpha); the loader returns only the entrypoint"
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "helper layers NOT_COMPUTED with `BINDING_HELPER_NOT_SUPPORTED` (D-3)"
  acceptance_test_ref: S4 wave 1 specs
- gap_id: BR-52
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S4W1: see phase-reports/ANX-04.md
  consumer_operation: S4 drafts / previews / authoring
  expected_capability: "Scope-only parse/gates entry plus public scope-only reads for the digest claim and version list, so the agent path can run Check candidate without a PortalUser"
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "Check candidate and Register are user actions; the agent reads `val_` and offers the action (D-6, Q-09)"
  acceptance_test_ref: S4 wave 1 specs
- gap_id: BR-53
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S4W1: see phase-reports/ANX-04.md
  consumer_operation: S4 drafts / previews / authoring
  expected_capability: "Preview sandbox container enforcement and preview SSE: extend BR-38 and BR-40 to subject `ai_native.preview.v1`"
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "rlimits as S3 (RLIMIT_AS not enforced on darwin), every preview result carries `enforcement`; the frontend polls with ETag"
  acceptance_test_ref: S4 wave 1 specs
- gap_id: BR-54
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: B_DEPLOY
  upstream_contract_ref:
    - S4W1: see phase-reports/ANX-04.md
  consumer_operation: S4 drafts / previews / authoring
  expected_capability: "The control-api image does not copy `packages/contracts/ai-native/templates`, so the TEMPLATE draft origin answers 503 in a container"
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "override with `AI_NATIVE_DRAFT_TEMPLATE_DIR`; BLANK and PARENT_REVISION origins unaffected"
  acceptance_test_ref: S4 wave 1 specs
- gap_id: BR-55
  status: CLOSED
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S4W1: see phase-reports/ANX-04.md
  consumer_operation: S4 drafts / previews / authoring
  expected_capability: "A registration could land between the drafts headGate and a draft insert"
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "registration takes the draft advisory lock `hashtextextended('ai_native.draft:<id>',149)` (S4-B2); closed with BR-56"
  acceptance_test_ref: S4 wave 1 specs
- gap_id: BR-56
  status: CLOSED
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S4W1: see phase-reports/ANX-04.md
  consumer_operation: S4 drafts / previews / authoring
  expected_capability: "Drafts headGate read the registration outside its locked transaction"
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "draft writes re-check the registered head inside the same advisory lock (B1-F1)"
  acceptance_test_ref: S4 wave 1 specs
- gap_id: BR-57
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S4W1: see phase-reports/ANX-04.md
  consumer_operation: S4 drafts / previews / authoring
  expected_capability: "Scope-only read of the registered version's analysis digest, for the long Q-08 sentence `structural validation passed; registry already contains these bytes`"
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "the short form `registry already contains these bytes` always (DX-S4-B2-3)"
  acceptance_test_ref: S4 wave 1 specs
- gap_id: BR-58
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S4W1: see phase-reports/ANX-04.md
  consumer_operation: S4 drafts / previews / authoring
  expected_capability: "`AiNativeErrorStatus` has no 502, so an upstream bad gateway is mapped to 503"
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "503 with `details.native_status` carrying the real code (DX-S4-B2-8)"
  acceptance_test_ref: S4 wave 1 specs
- gap_id: BR-59
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: B_CONTRACT
  upstream_contract_ref:
    - S4W2: see phase-reports/ANX-04.md wave 2
  consumer_operation: screens 02 Path A / 03 Refine
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md wave 2
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: see the table row
  acceptance_test_ref: S4 wave 2 frontend tests
- gap_id: BR-60
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: B_CONTRACT
  upstream_contract_ref:
    - S4W2: see phase-reports/ANX-04.md wave 2
  consumer_operation: screens 02 Path A / 03 Refine
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md wave 2
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: see the table row
  acceptance_test_ref: S4 wave 2 frontend tests
- gap_id: BR-61
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: B_CONTRACT
  upstream_contract_ref:
    - S4W2: see phase-reports/ANX-04.md wave 2
  consumer_operation: screens 02 Path A / 03 Refine
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md wave 2
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: see the table row
  acceptance_test_ref: S4 wave 2 frontend tests
- gap_id: BR-62
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S4W2: see phase-reports/ANX-04.md wave 2
  consumer_operation: screens 02 Path A / 03 Refine
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-04.md wave 2
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: see the table row
  acceptance_test_ref: S4 wave 2 frontend tests
- gap_id: BR-63
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S5: see phase-reports/ANX-05.md
  consumer_operation: S5 experiments / dispatch / screen 04
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-05.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "reconcile replays while the stored preflight is fresh, else UNKNOWN `LOOKUP_UNAVAILABLE_BR14` (F8-10)"
  acceptance_test_ref: S5 specs
- gap_id: BR-64
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S5: see phase-reports/ANX-05.md
  consumer_operation: S5 experiments / dispatch / screen 04
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-05.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "agent writes DRAFT plans only; the user compiles; snapshot evidence NOT_OBSERVED"
  acceptance_test_ref: S5 specs
- gap_id: BR-65
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S5: see phase-reports/ANX-05.md
  consumer_operation: S5 experiments / dispatch / screen 04
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-05.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "the compiler and the REAL preflight mirror the controller composition behind parity tests"
  acceptance_test_ref: S5 specs
- gap_id: BR-66
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST + B_DEPLOY
  upstream_contract_ref:
    - S5: see phase-reports/ANX-05.md
  consumer_operation: S5 experiments / dispatch / screen 04
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-05.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "FIXTURE runtime; every real row NOT_RUN; ANX-05 exit gate NOT_MET"
  acceptance_test_ref: S5 specs
- gap_id: BR-67
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S5: see phase-reports/ANX-05.md
  consumer_operation: S5 experiments / dispatch / screen 04
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-05.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "classified OUTCOME_UNKNOWN; messages never parsed"
  acceptance_test_ref: S5 specs
- gap_id: BR-68
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S5: see phase-reports/ANX-05.md
  consumer_operation: S5 experiments / dispatch / screen 04
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-05.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "the frontend polls GET commands/{id} with ETag"
  acceptance_test_ref: S5 specs
- gap_id: BR-69
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S5: see phase-reports/ANX-05.md
  consumer_operation: S5 experiments / dispatch / screen 04
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-05.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "the FIXTURE runtime always ends FAILED_BEFORE_ADMISSION"
  acceptance_test_ref: S5 specs
- gap_id: BR-70
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S5: see phase-reports/ANX-05.md
  consumer_operation: S5 experiments / dispatch / screen 04
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-05.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "we store nothing and start no new call after the abort"
  acceptance_test_ref: S5 specs
- gap_id: BR-71
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong + Bobby
  category: DECISION
  upstream_contract_ref:
    - S5: see phase-reports/ANX-05.md
  consumer_operation: S5 experiments / dispatch / screen 04
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-05.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "every 03 / 02 / picker entry lands INCOMPLETE PROBE_WINDOWS_REQUIRED; only an agent DRAFT with windows reaches READY (F8-01)"
  acceptance_test_ref: S5 specs
- gap_id: BR-72
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: QUANTBT
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S6: see phase-reports/ANX-06.md
  consumer_operation: S6 compile / approve reuse re-check
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-06.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "declared exact reuse labelled `snapshot not re-resolved` (interpretation limit)"
  acceptance_test_ref: S6 specs
- gap_id: BR-73
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: QUANTBT
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S6: see phase-reports/ANX-06.md
  consumer_operation: S6 compiler
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-06.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "reuse is declared per node by the author or agent"
  acceptance_test_ref: S6 specs
- gap_id: BR-74
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: QUANTBT
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S6: see phase-reports/ANX-06.md
  consumer_operation: S6 pacing / screen 04
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-06.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "AI-side pacing (1 active AI run per actor), queue `NOT_PUBLISHED · BR-12`; UXB-T088…T092 NOT_RUN"
  acceptance_test_ref: S6 specs
- gap_id: BR-75
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: QUANTBT
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S6: see phase-reports/ANX-06.md
  consumer_operation: S6 gates
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-06.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "D3 gate under experiment + command locks; receipts list any run admitted before the boundary"
  acceptance_test_ref: S6 specs
- gap_id: BR-76
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong + Bobby
  category: DECISION
  upstream_contract_ref:
    - S6: see phase-reports/ANX-06.md
  consumer_operation: S6 Run the rest
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-06.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "one node per user request; copy never says the batch continues by itself"
  acceptance_test_ref: S6 specs
- gap_id: BR-77
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: QUANTBT
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S6: see phase-reports/ANX-06.md
  consumer_operation: S6 FIXTURE runtime
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-06.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "FIXTURE reuse `NOT_VERIFIED_FIXTURE` (INCOMPLETE); cancel disabled"
  acceptance_test_ref: S6 specs
- gap_id: BR-78
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S6: see phase-reports/ANX-06.md
  consumer_operation: S6 selection
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-06.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "selection by snapshot query only; agent scope by pins"
  acceptance_test_ref: S6 specs
- gap_id: BR-80
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: QUANTBT
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S6: see phase-reports/ANX-06.md
  consumer_operation: S6 pacing
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-06.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "pacing reads every ADMITTED AI command of the actor (cost grows with history)"
  acceptance_test_ref: S6 specs
- gap_id: BR-81
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: QUANTBT
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S7: see phase-reports/ANX-07.md
  consumer_operation: S7 reviews
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-07.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "reviews only on the user's request once a session read reports evidence AVAILABLE"
  acceptance_test_ref: S7 specs
- gap_id: BR-82
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: P_CONTRACT_DEPENDENCY
  upstream_contract_ref:
    - S7: see phase-reports/ANX-07.md
  consumer_operation: S7 context / reviews
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-07.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "deterministic compaction; review prose UNVERIFIED; cache counters null + UNKNOWN"
  acceptance_test_ref: S7 specs
- gap_id: BR-83
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong + Bobby
  category: DECISION
  upstream_contract_ref:
    - S7: see phase-reports/ANX-07.md
  consumer_operation: S7 capsules
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-07.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "WORKSPACE_DOWNLOAD refs-only manifest, provider egress NONE"
  acceptance_test_ref: S7 specs
- gap_id: BR-84
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S7: see phase-reports/ANX-07.md
  consumer_operation: S7 profile
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-07.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "`NOT_RECORDED` rows on 05 / 06"
  acceptance_test_ref: S7 specs
- gap_id: BR-85
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S7: see phase-reports/ANX-07.md
  consumer_operation: S7 06
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-07.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "child draft + inherited exposure; Branch disabled with its reason"
  acceptance_test_ref: S7 specs
- gap_id: BR-86
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: QUANTBT
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S7: see phase-reports/ANX-07.md
  consumer_operation: S7 entries
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-07.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "AI Native entries only from its own screens"
  acceptance_test_ref: S7 specs
- gap_id: BR-87
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: QUANTBT
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S7: see phase-reports/ANX-07.md
  consumer_operation: S7 finding checks
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-07.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "`FINDING_REVISION_STALE` for a moved revision"
  acceptance_test_ref: S7 specs
- gap_id: BR-88
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: P_CONTRACT_DEPENDENCY
  upstream_contract_ref:
    - S7: see phase-reports/ANX-07.md
  consumer_operation: S7 reviews
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-07.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "the plan carries the REVIEW subset and its ref (DX-227); the executor and the gateway subset check refuse it elsewhere"
  acceptance_test_ref: S7 specs
- gap_id: BR-89
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: QUANTBT
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S7: see phase-reports/ANX-07.md
  consumer_operation: S7 readout
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-07.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "EXECUTION diagnosis never OK, typed reason"
  acceptance_test_ref: S7 specs
- gap_id: BR-94
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong
  category: T_IN_SCOPE
  upstream_contract_ref:
    - S7: see phase-reports/ANX-07.md
  consumer_operation: S7 context packs
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-07.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "CHAT pack and full catalog for sends; REVIEW pack for reviews"
  acceptance_test_ref: S7 specs
- gap_id: BR-95
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: P_CONTRACT_DEPENDENCY
  upstream_contract_ref:
    - S8: see phase-reports/ANX-08.md
  consumer_operation: S8 materializer
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-08.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "materializer bound in-process behind the provider flag; no real adapter calls it"
  acceptance_test_ref: S8 specs
- gap_id: BR-96
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: P_CONTRACT_DEPENDENCY
  upstream_contract_ref:
    - S8: see phase-reports/ANX-08.md
  consumer_operation: S8 provider boundary
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-08.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "contract 1.0.0-proposed; no adapter registered by us; conformance lane `provider` NOT_RUN"
  acceptance_test_ref: S8 specs
- gap_id: BR-97
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: DECISION
  upstream_contract_ref:
    - S8: see phase-reports/ANX-08.md
  consumer_operation: S8 egress
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-08.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "`AI_NATIVE_EGRESS_POLICY` unset → no REAL profile admitted; TEST_ADAPTER rule only"
  acceptance_test_ref: S8 specs
- gap_id: BR-98
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: P_CONTRACT_DEPENDENCY
  upstream_contract_ref:
    - S8: see phase-reports/ANX-08.md
  consumer_operation: S8 usage
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-08.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "every cost `UNKNOWN · PRICING_NOT_CONFIGURED`"
  acceptance_test_ref: S8 specs
- gap_id: BR-99
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: P_CONTRACT_DEPENDENCY
  upstream_contract_ref:
    - S8: see phase-reports/ANX-08.md
  consumer_operation: S8 provider
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-08.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "constant ref; attempt / review caps only"
  acceptance_test_ref: S8 specs
- gap_id: BR-100
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: platform
  category: Q_UPSTREAM_REQUEST
  upstream_contract_ref:
    - S8: see phase-reports/ANX-08.md
  consumer_operation: S8 capability cache
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-08.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "per-actor capability cache, 60 s TTL, dropped on AUTH_REVOKED"
  acceptance_test_ref: S8 specs
- gap_id: BR-101
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: thanhvuong + Bobby
  category: DECISION
  upstream_contract_ref:
    - S8: see phase-reports/ANX-08.md
  consumer_operation: S8 usage/actor
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-08.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "actor's own totals only"
  acceptance_test_ref: S8 specs
- gap_id: BR-102
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: P_CONTRACT_DEPENDENCY
  upstream_contract_ref:
    - S8: see phase-reports/ANX-08.md
  consumer_operation: S8 conformance / benchmark
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-08.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "fixture and scripted lanes only; provider lanes NOT_RUN"
  acceptance_test_ref: S8 specs
- gap_id: BR-103
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: P_CONTRACT_DEPENDENCY
  upstream_contract_ref:
    - S8: see phase-reports/ANX-08.md
  consumer_operation: S8 capability
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-08.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "\"default\" with a transient capability actor context"
  acceptance_test_ref: S8 specs
- gap_id: BR-104
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: P_CONTRACT_DEPENDENCY
  upstream_contract_ref:
    - S8: see phase-reports/ANX-08.md
  consumer_operation: S8 egress gates
  expected_capability: see the table row
  observed_response_or_missing_contract: see the table row
  minimal_reproduction: see phase-reports/ANX-08.md
  requested_upstream_change: "[ĐỀ XUẤT] see the table row"
  affected_actions: []
  safety_behavior_until_resolved: "gates at turn start, before each tool and before every continuation"
  acceptance_test_ref: S8 specs
```

## S9 amendments (append-only, 2026-10-23, ANX-09)

Status corrections for summary rows whose last cell went stale. The rows and blocks above are not rewritten (DX-278, S9 Q-14); `tools/gen_open_items.py` reads these lines. Format: `- amend <gap_id> · **<status>** · <evidence>`. Code locators are relative to the branch head `7fa9910b`.

- amend BR-41 · **CLOSED IN SCOPE · T_IN_SCOPE (S7, DX-215)** · with `FEATURE_AI_NATIVE_CONTEXT_V1` on, the task tool subset is catalog ∩ mode ∩ task allowlist ∩ enabled flags (`apps/control-api/src/ai-native/gateway/policy.ts:479`, `:533`; `context/context-planner.ts:148`), test `apps/control-api/test/ai-native-context.spec.ts::BR-41 / HF-V11-16: a flagged-off tool leaves the next subset, is refused if called (TOOL_NOT_IN_TASK_SUBSET, nothing runs) and that attempt is scope_reset` (line 385, S7 commit `ca8595ed`, server lane `phase-reports/ANX-07.md:16`); residual: with the flag off the ANX-01 compile stays byte for byte (`message.service.ts:21-25`) and the executor's typed refusal `AI_NATIVE_ANALYSIS_NOT_ENABLED` (F6-06) stays the guard
- amend BR-45 · **CLOSED · T_IN_SCOPE (delivered S3 wave 2)** · screen 02 Write Indicator Path B consumes the S3 analysis operations: `phase-reports/ANX-03.md:236-245` (S3 wave 2 report, commits `17dc85a7..c2f91cf5`), browser rounds PV7 1–3 `phase-reports/ANX-03.md:274-278`
- amend BR-29 · **CLOSED · T_IN_SCOPE (S9 F12-B, behind `FEATURE_AI_NATIVE_READOUT`)** · `ReaderRefAccess` bound when `FEATURE_AI_NATIVE` and `FEATURE_AI_NATIVE_READOUT` are on, `AdmitAllRefAccess` otherwise (Q-10); tests `apps/control-api/test/ai-native-ref-access.spec.ts` lines 152, 169, 178, 198 and `ai-native-ref-access.db.spec.ts::BR-29: own pinned ref and a readable unpinned ref resolve; an unreadable ref of the same workspace and another workspace's ref are refused, nothing stored` (line 153); server AI Native DB lane 46 passed / 1 skipped files, 848 passed (lead audit 2026-10-24, `phase-reports/ANX-09.md` §2); residual: with the readout flag off ref access stays admit-all
- amend BR-32 · **CLOSED · T_IN_SCOPE (S9 F12-B, behind `FEATURE_AI_NATIVE_READOUT`)** · in the record write transaction every timed ref must match a persisted READ_RECEIPT / EVIDENCE card of the cited session, else 422 `OBSERVATION_VALUE_UNSOURCED`; tests `apps/control-api/test/ai-native-ref-access.spec.ts` lines 225, 231, 243, 260, 269 and `ai-native-ref-access.db.spec.ts::BR-32: a lesson citing a READ_RECEIPT persisted in ai_native.events is stored; a forged read time is 422 and writes nothing` (line 165); same server lane; residual: with the readout flag off the S8 rule applies byte for byte
- amend BR-58 · **CLOSED · T_IN_SCOPE (S9 F12-B)** · `AiNativeErrorStatus` carries 502 (`apps/control-api/src/ai-native/ai-native.error.ts:18`); an Import 502 maps to 502 with `details.native_status` 502, other 5xx stay 503 (`authoring/authoring.logic.ts:292`); tests under `apps/control-api/test/ai-native-authoring.spec.ts::S9-F12 · BR-58 upstream 502 keeps its status (no more 503 for a bad gateway)` (line 967); same server lane

## S9 blocks (append-only, 2026-10-24, ANX-09 final pass 1)

BR-107…BR-111 confirmed by the lead (S9-D1 lead audit, Q1) with the groupings of S9_OPEN_QUESTIONS, applied from `s9_staged/INTEGRATION_GAPS_S9_ROWS.md`; BR-112 is the Backend request @codex from the A1 lane (Q-5). Summary rows are appended after BR-106 in the table at the top of this file.

```yaml
- gap_id: BR-107
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby (Q) + thanhvuong (policy draft)
  category: Q_UPSTREAM_REQUEST
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - H:1499 artifact retention and orphan cleanup need an owner and a policy
    - apps/control-api/migrations/1723680000145_ai-native-session-v1.sql:258 down section retains data by design
  consumer_operation: analysis artifacts, preview staging, lexical index builds
  expected_capability: a named owner and a retention / orphan cleanup policy for AI Native artifacts
  observed_response_or_missing_contract: no rm / unlink under AN/analysis or AN/authoring; lexical builds append-only (BR-24)
  minimal_reproduction: grep -rn "unlink\|rmSync\|rm(" apps/control-api/src/ai-native/analysis apps/control-api/src/ai-native/authoring → none
  requested_upstream_change: "[ĐỀ XUẤT] Q names the owner; T drafts the policy (paths, age, size caps, never workspace data without the owner)"
  affected_actions: [artifact growth, dev cleanup]
  safety_behavior_until_resolved: "nothing deleted; per-job caps bound growth; runbook lists the paths"
  acceptance_test_ref: none yet
- gap_id: BR-108
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby (Q, platform)
  category: Q_UPSTREAM_REQUEST
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - H:1094-1098 observability measures
    - apps/control-api/package.json has no prom-client or OpenTelemetry dependency
  consumer_operation: operations of every AI Native capability
  expected_capability: a platform metrics pipeline that AI Native can publish the H:1096 measures to
  observed_response_or_missing_contract: control-api logs through Nest Logger only (AN/analysis/outbox.service.ts:56)
  minimal_reproduction: grep prom-client apps/control-api/package.json → none
  requested_upstream_change: "[ĐỀ XUẤT] Q provides the metrics pipeline; T publishes the measures behind it"
  affected_actions: [operations dashboards, alerting]
  safety_behavior_until_resolved: "Nest logs + S9 harness distributions, labelled"
  acceptance_test_ref: none yet
- gap_id: BR-109
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: DECISION
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - S9 Q-24 browser evidence on the server
  consumer_operation: A1 browser lane, PV rounds
  expected_capability: a server or CI browser, or a written acceptance of Mac browser evidence
  observed_response_or_missing_contract: no Chrome on the server; installs forbidden
  minimal_reproduction: command -v google-chrome chromium on the server → none [SUY RA]
  requested_upstream_change: "[ĐỀ XUẤT] Bobby accepts Mac browser evidence for S9 or provides a CI browser"
  affected_actions: [server-side browser lanes]
  safety_behavior_until_resolved: "Mac-only browser evidence on a server-built bundle"
  acceptance_test_ref: A1 lane (Mac)
- gap_id: BR-110
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby (deploy)
  category: B_DEPLOY
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - G:1813 restore; H:1499 backup before enable
  consumer_operation: rollback proof, backup / restore drill (DX-272)
  expected_capability: pg client tools where the drill runs, or Bobby's window
  observed_response_or_missing_contract: no pg_dump / psql on the Mac (command -v empty); server [SUY RA]
  minimal_reproduction: command -v pg_dump psql → empty on the Mac
  requested_upstream_change: "[ĐỀ XUẤT] Bobby runs the runbook drill in his window"
  affected_actions: [restore proof]
  safety_behavior_until_resolved: "retention by design; drill NOT_RUN"
  acceptance_test_ref: ACCEPTANCE_AND_RUNBOOK.md backup / restore section
- gap_id: BR-111
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: Bobby
  category: DECISION
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - H:1643 HV1-D09 dev identity, environment, resource caps
    - G:1914 dev infrastructure only, no load test on production from an agent
  consumer_operation: L1 test-DB load profile
  expected_capability: an approved envelope (≤ 20 sessions, ≤ 2 Python workers, ≤ 15 min, test DB 127.0.0.1:55432 only, no port) and a time window
  observed_response_or_missing_contract: shared server also serves Bobby's services
  minimal_reproduction: none (resource decision)
  requested_upstream_change: "[ĐỀ XUẤT] Bobby approves the envelope once and names a window"
  affected_actions: [UXB-T090 test-DB half]
  safety_behavior_until_resolved: "Mac memory-store load lane only; the server load profile is opt-in behind an env switch nobody sets"
  acceptance_test_ref: apps/control-api/test/ai-native-load.db.spec.ts (L1; NOT_RUN until the envelope is approved)
- gap_id: BR-112
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: codex
  category: B_CONTRACT
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - G:1493 VS-G causal scope and retrospective research
    - S9 A1 Q-5 (lane report S9_A1_ASBUILT, findings on VS-G)
  consumer_operation: VS-G cutoff refusal and retrospective switch
  expected_capability: a typed refusal or typed result when a causal task asks for data past its label cutoff, and a retrospective switch action, mode or field
  observed_response_or_missing_contract: no typed refusal or result for a cutoff in the contract; every label_available sample is true; no retrospective action, mode or field
  minimal_reproduction: A1 walker vs-g at 1280 / 1440 / 1680 covers 3 steps, the exposure half only (implementation/evidence/browser/s9-a1/vs-g.json)
  requested_upstream_change: "[ĐỀ XUẤT] codex: an additive typed cutoff refusal for causal tasks and a retrospective switch action or field; codex decides the schema"
  affected_actions: [VS-G cutoff refusal, VS-G retrospective switch]
  safety_behavior_until_resolved: "VS-G stays partial (exposure half); the frontend invents no refusal, action or field"
  acceptance_test_ref: apps/portal/frontend/e2e/ai-native/vs-g.spec.ts (partial)
```

## S10 amendments (append-only, 2026-10-24, S10 closeout)

Status corrections for rows closed by S10 (packages B1, B2, C1, A1 and the lead's DX-298); the rows and blocks above are not rewritten. Format as the S9 amendments; `tools/gen_open_items.py` reads these lines. Code locators relative to the S10 merged tree (`aa9a9939` + S10); package receipts in `phase-reports/S10_CLOSEOUT.md`.

- amend BR-26 · **CLOSED · T_IN_SCOPE (S10-C1)** · continuation token `anc2.` = base64url of raw DEFLATE level 9, used only when `anc1.` exceeds 2 048 characters, canonical check and 16 KiB inflate cap; `anc1.` tokens stay byte-identical and still decode (DX-S10-C1-1); test `apps/control-api/test/ai-native-continuation.spec.ts` (8, 5 failed first)
- amend BR-27 · **CLOSED IN SCOPE · T_IN_SCOPE (S10-C1)** · `research.read_replay` views WINDOW_ANALYTICS, WINDOW_COMPARE, CHILD_AUDIT_COMPANION, FIXED_OBSERVATIONS and the new tool `research.read_run_progress` (CONSOLE, SPARKLINE), all behind the CONTEXT_V1 read gate (DX-S10-C1-2, -3); test `ai-native-read-views.spec.ts` (10); residual: the operations that need a PortalUser, a user-minted token, a stream, a job list or a binary body stay uncovered (BR-20; 20 → 14 uncovered operations in `RAG_COVERAGE_REPORT.md`)
- amend BR-30 · **CLOSED · T_IN_SCOPE (S10-B2)** · PROMPT rows (identity only, one per pinned ref the ledger can key, deduped per turn and source by a partial unique index), uncarded TOOL rows for SUCCEEDED read tools of v1 attempts and SUMMARY rows with `SUMMARY_CLOSURE` facts, all under CONTEXT_V1; CARD writes no row (DX-S10-B2-1…3); tests `ai-native-s10-memory.spec.ts`, migration 158 `ai_native_exposure_events_prompt_once_idx`
- amend BR-31 · **CLOSED · T_IN_SCOPE (S10-B2)** · optional `facts` (`ai_native.exposure_facts.v1`) on v1 TOOL / PROMPT / SUMMARY rows with typed absences and `holdout_touch: EXPOSURE_REQUIRES_REVIEW` pinned by a CHECK; projected only with CONTEXT_V1 on (DX-S10-B2-4); tests `ai-native-s10-memory.spec.ts`; residual: a holdout-coverage reader does not exist, so touch is never derived as untouched
- amend BR-33 · **CLOSED · T_IN_SCOPE (S10-B2)** · agent `proposeObservation`, `proposeDecision` and `submitReview` pass the S9 ref-access and receipt read-time checks; `POST profile-records/{id}/accept` writes one append-only `record_acceptances` row, retract stays the S7 tombstone (DX-295, DX-S10-B2-5, -9); tests `ai-native-s10-memory.spec.ts`, FE `readout.test.tsx` (S10-A1)
- amend BR-40 · **CLOSED · T_IN_SCOPE (S10-B1)** · `snapshot.invalidated` reason `ANALYSIS_CHANGED` with an optional `subject {ANALYSIS_ATTEMPT}` on every analysis state write, published on the fan-out, never for replays or with the flag off (DX-S10-B1-1); test `apps/control-api/test/ai-native-s10-b1.spec.ts` "BR-40"; FE consumes it (`state/live.ts`, S10-A1)
- amend BR-42 · **CLOSED · T_IN_SCOPE (S10-C1)** · job bars `as_of_utc_ms` from the scan clock on every job; INLINE / STAGED manifests carry `rows_dropped` in the worker job / result contract (DX-S10-C1-6); tests `ai-native-job-contract.spec.ts`, worker `test_ai_native_analysis_rows_dropped.py`; residual F14-01 (public manifest field)
- amend BR-43 · **CLOSED · T_IN_SCOPE (S10-B1)** · `POST analyses/{id}/attempts/{n}/cancel`: QUEUED → CANCELLED with the slot released once, RUNNING → runner SIGTERM (202 CANCEL_REQUESTED), replay 200 ALREADY_CANCELLED, typed 409s; task STOP cancels the task's live attempts (DX-294, DX-S10-B1-3); test `ai-native-s10-b1.spec.ts` "BR-43 / F6-05"; FE 02 `Cancel analysis` (S10-A1); residual F14-04 (cancel only through the local runner)
- amend BR-44 · **CLOSED · T_IN_SCOPE (lead, DX-298)** · `packages/contracts/tooling/snapshot.py` TRACKED covers the 115 untracked `packages/contracts/ai-native/**` files; the contracts snapshot goes 516 → 631 `file_digests`; scope exception recorded in `SCOPE_MANIFEST.yaml` (thanhvuong approval 2026-10-24)
- amend BR-68 · **CLOSED · T_IN_SCOPE (S10-B1)** · experiment writes carry `subject {EXPERIMENT}`; the dispatcher announces every committed command state row (`EXPERIMENT_CHANGED`, `subject {COMMAND}`) after commit, best effort (DX-S10-B1-2); test `ai-native-s10-b1.spec.ts` "BR-68"; residual F14-05 (upstream progress is never stored)
- amend BR-78 · **CLOSED · T_IN_SCOPE (S10-B1)** · `POST sessions/{id}/view-contexts/{vc}/selection` (CONTEXT_V1), append-only `view_selections` (migration 157), `SELECTION_CHANGED`; the planner records the newest selection as `ui_selection` ids only (DX-S10-B1-6); tests `ai-native-s10-b1.spec.ts` "BR-78", `ai-native-s10-b1.db.spec.ts`; FE posts it on a node click (S10-A1)
- amend BR-84 · **CLOSED · T_IN_SCOPE (S10-B2)** · `POST profiles/{alphaId}/core-entries` and `POST profiles/{alphaId}/core/approve` with `expected_core_revision` CAS, gapless revision chain, `core` reads `NOT_RECORDED` until approved (DX-295, DX-S10-B2-6, -7); tests `ai-native-s10-memory.spec.ts`; FE `CorePanel` on 05, core rows on 05 / 06 (S10-A1)
- amend BR-85 · **OPEN · DECISION (Bobby / codex review)** · contract proposal and design note only, `BR-85_BRANCH_PROPOSAL.md` (S10-B2); no route; exposure facts reserve `branch: NO_BRANCH_OBJECT`; the proposal names a new flag, which an S11 brief must name (DX-292)
- amend BR-94 · **CLOSED · T_IN_SCOPE (S10-C1)** · send `action_id` classified by a server table keyed by a closed enum (`classifySendAction`, `AN/gateway/policy.ts`); ANALYSIS / AUTHORING / EXPERIMENT need CONTEXT_V1 + the family flag, else 409 `AI_NATIVE_SEND_ACTION_NOT_ENABLED` before any write (DX-S10-C1-4); test `ai-native-send-action.spec.ts` (5); residual BR-114 (no affordance names the action) and F14-03 (replay after a flag turned off)

## S10 blocks (append-only, 2026-10-24, S10 closeout)

BR-113 is the S10-C1 Backend request; BR-114…BR-116 are the S10-A1 Backend requests 1–3. Summary rows are appended after BR-112 in the table at the top of this file.

```yaml
- gap_id: BR-113
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: codex
  category: B_CONTRACT
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - apps/control-api/src/research/progress.service.ts ResearchProgressConsoleResponse (TypeScript interface, no zod export)
    - window-compare response of the research replay service (TypeScript interface, no zod export)
  consumer_operation: research.read_run_progress CONSOLE, research.read_replay WINDOW_COMPARE
  expected_capability: exported zod schemas for both responses
  observed_response_or_missing_contract: local strict / passthrough shapes in context/readers/run-progress.ts:49-61 and replay.ts WindowCompareShapeSchema
  minimal_reproduction: grep -n "ResearchProgressConsoleResponse" apps/control-api/src/research/progress.service.ts → interface only
  requested_upstream_change: "[ĐỀ XUẤT] codex exports the two zod schemas (additive); AI Native imports them in place of the local shapes"
  affected_actions: [read_run_progress CONSOLE, read_replay WINDOW_COMPARE]
  safety_behavior_until_resolved: "local shape check; a mismatch is a typed absence, never a repaired body"
  acceptance_test_ref: apps/control-api/test/ai-native-read-views.spec.ts
- gap_id: BR-114
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: codex
  category: B_CONTRACT
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - apps/control-api/src/ai-native/message.service.ts:114 and gateway/policy.ts:595 classify the send action
  consumer_operation: send from the 02 / 03 / 04 affordances with action_id
  expected_capability: the snapshot affordances publish the send action (required_inputs or a send_action field) so the FE passes it only when offered
  observed_response_or_missing_contract: no affordance names action_id; a blind send gets 409 AI_NATIVE_SEND_ACTION_NOT_ENABLED where CONTEXT_V1 is off
  minimal_reproduction: POST a message with action_id analysis.request on a cell with CONTEXT_V1 off → 409
  requested_upstream_change: "[ĐỀ XUẤT] codex publishes the send action in the snapshot affordances (additive); codex decides the schema"
  affected_actions: [send action_id from 02 / 03 / 04]
  safety_behavior_until_resolved: "the FE sends no action_id; CHAT behaviour unchanged"
  acceptance_test_ref: none yet
- gap_id: BR-115
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: codex
  category: B_CONTRACT
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - apps/control-api/src/ai-native/drafts/drafts.contract.ts:175 draft origins BLANK, TEMPLATE, PARENT_REVISION, REGISTERED_VERSION
  consumer_operation: 02 Path B Draft a source from this (F7-15)
  expected_capability: an ANALYSIS draft origin naming the analysis attempt
  observed_response_or_missing_contract: no origin names an analysis
  minimal_reproduction: read the draft origin enum at drafts.contract.ts:175
  requested_upstream_change: "[ĐỀ XUẤT] codex adds an ANALYSIS origin (additive)"
  affected_actions: [02 Path B draft from analysis]
  safety_behavior_until_resolved: "the control stays disabled; its reason points to Blank study or a template"
  acceptance_test_ref: apps/portal/frontend/src/features/ai-native/__tests__/s10Followups.test.tsx (F7-15 wording)
- gap_id: BR-116
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: codex
  category: B_CONTRACT
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - apps/control-api/src/ai-native/capsules/capsules.controller.ts:48 POST exports, :57 GET one capsule
  consumer_operation: 06 capsule selection (F10-06)
  expected_capability: a read that lists or selects capsules for a scope
  observed_response_or_missing_contract: no list or selection read exists
  minimal_reproduction: read the routes of capsules.controller.ts
  requested_upstream_change: "[ĐỀ XUẤT] codex adds a scope-only capsule list read (additive)"
  affected_actions: [06 capsule picker]
  safety_behavior_until_resolved: "no picker drawn; capsules open from their own links only"
  acceptance_test_ref: none yet
```

## S11 amendments (append-only, 2026-10-25, S11 closeout CL-08)

Status lines for every gap S11 closed, re-homed (DX-299, `phase-reports/S11_REMAP.md`) or kept open; the rows and blocks above are not rewritten. Owner class inside each status: `T` (thanhvuong), `PROPOSAL` (AI Native consumer done and fail-closed; the minimal protected-producer change is written in `UPSTREAM_PROPOSALS.md`, including the S11-A1 and S11-C2 blocks appended as its §6 / §7 at CL-08, D-S11-2), `P` (provider-native, Bobby), `Q-ACCESS` (a privilege, service, host, install or policy value Bobby grants). `tools/gen_open_items.py` groups PROPOSAL and Q-ACCESS under Bobby's Q group (`Q_UPSTREAM_REQUEST` / `B_DEPLOY`) and P under `P_CONTRACT_DEPENDENCY`. Commits on `feat/ai-native/anx-00-01-thanhvuong`: wave 1 (B1…B5) `b3a562a1..4fd147ee`, wave 2 (C1…C4) `2601281c..ae716bbe`, wave 3 (A1, E1, Q1, lead fixes) `b75dbf3a..839e2f02`, wave 4 (F1, G1) `6d5b18c1..cb9577f9` + docs `2de007c4`; wave 5 (K1, K2, K3, F2, K4) in the "S11 wave 5 amendments" below. Test paths are relative to `apps/control-api/test/` (control-api), `apps/portal/frontend/src/features/ai-native/__tests__/` (FE), `apps/portal/frontend/e2e/ai-native/` (strict browser lane) and `apps/portal/backend/tests/ai_native/` (worker) unless a path says otherwise; labels `PASS · fixture` / `PASS · test adapter` as DX-306. Receipts: `phase-reports/S11_CLOSEOUT.md`. S11-F1 landed in wave 4; the former `PENDING F1` marks are replaced by the F1 receipts. YAML blocks above whose status an S11 amendment line changes are superseded by that line (the last amendment wins, `tools/gen_open_items.py`); a block still saying `upstream_owner: codex` is historical: after DX-299 no AI Native item is codex-owned (B_CONTRACT rows closed by T code, provider rows owner P = Bobby).

- amend BR-04 · **SELF_DECIDED within the thanhvuong account (unchanged); S11-C3 delivered the dev-cell manifest and smoke** · `apps/control-api/test/ai-native-journeys/dev-cell.manifest.json` (schema `ai_native.dev_cell_manifest.v1`) and `dev-cell-smoke.mjs` (offline by default, typed READY / MISSING_SERVICE / MISSING_FLAG / MISSING_PERMISSION / NOT_REACHABLE); tests `ai-native-s11-c3-smoke.spec.ts` (13); offline run NOT_READY (READY 3 · MISSING_FLAG 23 · NOT_REACHABLE 5 · MISSING_SERVICE 1 · MISSING_PERMISSION 1, `DEV_CELL_MANIFEST.md`); a running cell stays BR-66 (Q-ACCESS); wave 2 `2601281c..ae716bbe`
- amend BR-09 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (AI side done S11-A1)** · entry resolver `/research/quantbt/ai-native/enter?target=…&from=…` with allowlisted targets / origins and `Back to <origin>` (`FE/state/returnContext.ts`, `FE/screens/EntryResolver.tsx`, DX-S11-A1-8); tests `s11A1.test.tsx` "resolves only allowlisted targets and origins…", lane `s11-write` W1 / W3 (123 / 123 `PASS · fixture` after S11-F1; 107 / 107 at wave 3); producer hunk: one journey descriptor row in `apps/control-api/src/research/foundation.service.ts` (`HANDOFF_TO_BOBBY_PRE_PROVIDER.md` §5.2); wave 3 `b75dbf3a..839e2f02`
- amend BR-10 · **OPEN · P_CONTRACT_DEPENDENCY · P (Bobby, live integration package; A: §8 Q-21)** · consumer side complete: `PROVIDER_INTEGRATION_KIT.md` §1–§7, smoke runner `AN/provider/conformance/smoke.cli.ts` (test adapter lane PASS 18 · FAIL 0 · NOT_RUN 0; bridge lane without a module NOT_RUN 18); real adapter under `AN/bridge/provider/**` NOT_RUN; wave 2 `2601281c..ae716bbe`
- amend BR-11 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · scope-only `sourceText(scope, alphaVersionId)` proposed (`UPSTREAM_PROPOSALS.md` §1 BR-11); consumer: static parse of workspace drafts (S11-B1), registered-version source is a typed absence on the agent path
- amend BR-12 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (AI side done S11-C4)** · AI-side fair share by person, backpressure 8 waiting, queue position from the AI governor only (migration 166 index); tests `ai-native-s11-c4-governor.spec.ts` (7), `ai-native-s11-c4.db.spec.ts`; shared manual + AI admission proposed (`UPSTREAM_PROPOSALS.md` §1 BR-12 / BR-74 / F9-06); wave 2 `2601281c..ae716bbe`
- amend BR-13 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · admission scope (imported versions only through p17 with ADMIN) kept typed `ADMISSION_NOT_OPEN` / `DISPATCH_DEPENDENCY_REQUIRED`; the S11-B5 continuation START checks the same dependency flags (`UPSTREAM_PROPOSALS.md` §5)
- amend BR-14 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · `GET research/runs?client_intent_id=` (or a lookup before admission) proposed (`UPSTREAM_PROPOSALS.md` §5 BR-14 / BR-63); consumer: S11-B5 stranded sweep then reconcile UNKNOWN `LOOKUP_UNAVAILABLE_BR14`, never a re-submit; tests `ai-native-s11-b5.spec.ts` "S11-B5 · F8-10 stranded intents past the preflight window"
- amend BR-15 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (optional; Bobby may close)** · S11-C4 finding: the descriptor mismatch half is closed upstream (`RS/journey.descriptor.v5.ts:11`), no `navigation/resolve` exists and V1 needs none (client-side allowlisted `navigation.resolve`); `UPSTREAM_PROPOSALS.md` §1 BR-15
- amend BR-16 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (confirm CLOSED_UPSTREAM)** · S11-C4 scan of `packages/contracts/openapi/research-*.json`: all 5 protected writes now declare `x-portal-csrf`; proposed close after Bobby confirms (`UPSTREAM_PROPOSALS.md` §1 BR-16)
- amend BR-17 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · bounded bar-values read for research datasets, same request as BR-39 (`UPSTREAM_PROPOSALS.md` §1 BR-17); DATASET bars never synthesised
- amend BR-18 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (AI side done S11-A1)** · registry entry route `/research/quantbt/ai-native` proposed for `apps/portal/registry/registry.json` + `links.v1.json`; AI side: the S11-A1 entry resolver (see BR-09); `HANDOFF_TO_BOBBY_PRE_PROVIDER.md` §5.2
- amend BR-19 · **OPEN · Q_UPSTREAM_REQUEST (confirm) · PROPOSAL** · S11 appended 17 rows (334 → 351: B1 3, B4 9, B5 1, E1 1, F1 3; 98 AI Native rows) with owner `claude`; Bobby confirms or re-home the owner labels of the AI Native rows (S11-A1 block, `HANDOFF_TO_BOBBY_PRE_PROVIDER.md` §5.2); no code depends on the labels
- amend BR-20 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · scope-only variants of the PortalUser-only research reads (`UPSTREAM_PROPOSALS.md` §1 BR-20); readers answer `NOT_AVAILABLE_IN_PROCESS`, `complete=false`; S11-C1 types every such operation `PROTECTED_PRODUCER` in `AN/context/rag-coverage.ts`
- amend BR-21 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · `readStored(scope, runId)` proposed (`UPSTREAM_PROPOSALS.md` §1 BR-21)
- amend BR-22 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · export `WhatIfBasisSchema` proposed (`UPSTREAM_PROPOSALS.md` §1 BR-22); fixture index entry `what-if-basis` proof NONE in `packages/contracts/ai-native/fixtures/consumer-fixtures.manifest.json`
- amend BR-23 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · Run Library page revision / ETag proposed (`UPSTREAM_PROPOSALS.md` §1 BR-23)
- amend BR-24 · **OPEN · Q_UPSTREAM_REQUEST · Q-ACCESS (T mechanism done S11-C1)** · migration 163 owner-only `prune_superseded_lexical_builds` (dry run by default, newest build kept) + `AN/context/readers/lexical-retention.ts`, runbook `CONTEXT_AND_CACHE_POLICY.md` §7 (DX-S11-C1-6); tests `ai-native-s11-c1.spec.ts` "S11-C1 · lexical observe flush (F14-07) and retention (BR-24)", `ai-native-s11-c1.db.spec.ts`; running it on a cell and its window value are Bobby's (A: §8 Q-19, nothing deleted); wave 2 `2601281c..ae716bbe`
- amend BR-25 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (consumer index done S11-C4)** · 3 AVAILABLE producer fixtures served verbatim with provenance, 17 NOT_PUBLISHED scan-proven (`packages/contracts/ai-native/fixtures/consumer-fixtures.manifest.json`); tests `ai-native-s11-c4.spec.ts` "S11-C4 · F5-04 / BR-25 / BR-69 / BR-77 consumer fixtures…"; live comparison NOT_RUN (no `AI_NATIVE_LIVE_CELL_URL`); wave 2 `2601281c..ae716bbe`
- amend BR-34 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (deep link; T half closed S11-C4 + S11-A1)** · `axes.evidence` / `evidence_detail` derived from persisted receipts, `lane` on the context patch (DX-S11-C4-1…3); 05 wiring `evidenceViewFor` / `laneContextPatch`; tests `ai-native-s11-c4.spec.ts` "S11-C4 · BR-34 / F5-30 screen 05 inputs…", `s11C4ReadInputs.test.ts`, `readResults.test.tsx` "S11-A1 · 05" lane switch; open: optional `lane` / `revision` query on the Research Evidence route (`UPSTREAM_PROPOSALS.md` §1 BR-34); waves 2 and 3
- amend BR-36 · **OPEN · B_DEPLOY · PROPOSAL (T adapter done S11-B3)** · `FileStagingAnalysisTransport` + `transport_worker.py` (claim by rename, sandboxed launch, heartbeat gate); tests `ai-native-s11-b3.spec.ts` "S11-B3 · BR-36 / F6-01 file staging transport" (incl. one real end-to-end job), `runtime_worker/test_ai_native_runtime_transport.py` (8); compose service P1 proposed (`UPSTREAM_PROPOSALS.md` §3); without a worker heartbeat the transport stays unavailable (503 typed); wave 1 `b3a562a1..4fd147ee`
- amend BR-37 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (optional)** · S11-B3 P5: not needed for the file transport (results ingested in-process from the shared root); keep only for a remote worker without the shared volume (`UPSTREAM_PROPOSALS.md` §3)
- amend BR-38 · **OPEN · Q_UPSTREAM_REQUEST · Q-ACCESS (container runtime; T sandbox done S11-B3)** · `sandbox.json` profiles + `sandbox_exec.py` (uid drop, `RLIMIT_NPROC` 1, audit guard on sockets / DNS / spawn / ctypes / outside writes); negative tests `runtime_worker/test_ai_native_runtime_sandbox.py` (13, memory cap skipped on darwin); container profile P3 proposed; isolation NOT_PROVEN; wave 1 `b3a562a1..4fd147ee`
- amend BR-39 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · scope-only bounded dataset bars read proposed (`UPSTREAM_PROPOSALS.md` §1 BR-39 / F6-07); DATASET analysis refused typed `MARKET_BINDING_NOT_RESOLVABLE`
- amend BR-46 · **OPEN · Q_UPSTREAM_REQUEST · Q-ACCESS (container runtime; T sandbox done S11-B3)** · same evidence as BR-38; enforcement keys report host truth; container acceptance = the runtime_worker negative tests inside the image (P3)
- amend BR-47 · **OPEN · B_DEPLOY · PROPOSAL (T manifest done S11-B3)** · source-tree image decided (DX-S11-B3-5): `WK/pyproject.toml` + `package_check.py` (3.10-safe TOML subset reader); tests `runtime_worker/test_ai_native_runtime_package.py` (3); image P2 proposed (`UPSTREAM_PROPOSALS.md` §3); wave 1 `b3a562a1..4fd147ee`
- amend BR-48 · **OPEN · Q_UPSTREAM_REQUEST · Q-ACCESS (pytest install)** · installs are forbidden in this work; the stdlib lane stands (worker `python3 -I -B -m unittest discover`: analysis 96 OK / 1 skip, preview 56 OK / 3 skip, runtime 31 OK / 1 skip at S11-C1); pytest in backend CI needs a cell with the dev extras
- amend BR-49 · **CLOSED · T_IN_SCOPE (S11-B1)** · `GET drafts/cold-entry` (`aiNativeDraftColdEntryGetV1`, drafts flag, workspace membership checked) publishes session-less `navigation.resolve → alpha_import` and `drafts.create` in the existing `ActionAffordance` shape (DX-S11-B1-8); 02 cold entry reads it for `Import source`, a 404 / disabled answer keeps the button disabled with its reason; tests `ai-native-s11-b1.spec.ts` "S11-B1 · BR-49 the session-less cold-entry affordances", `writeIndicator.test.tsx` "Import source"; wave 1 `b3a562a1..4fd147ee`
- amend BR-50 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · stdlib-only loader module proposed (`UPSTREAM_PROPOSALS.md` §1 BR-50 / F7-01); `PREVIEW_LOADER_UNAVAILABLE` typed
- amend BR-51 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · bound-helper call in the loader proposed (`UPSTREAM_PROPOSALS.md` §1 BR-51); helper layers `NOT_COMPUTED BINDING_HELPER_NOT_SUPPORTED` (S11-B1 F7-02)
- amend BR-52 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (agent prerequisites read done S11-B1)** · scope-only parse / gates proposed (`UPSTREAM_PROPOSALS.md` §1 BR-52); the gateway read carries `prerequisites {performed_by USER, check_candidate, register_draft}`; test `ai-native-s11-b1.spec.ts` "S11-B1 · F7-03 agent prerequisites…"; Check / Register stay user actions
- amend BR-53 · **CLOSED IN SCOPE · T_IN_SCOPE (S11-B3)** · preview transitions announce `AUTHORING_CHANGED` with subject `PREVIEW` (owner only, nothing with the flag off); preview limits = `sandbox.json` profile `preview_v1`; FE re-reads (`state/live.ts`, `s11LivePreview.test.ts`); test `ai-native-s11-b3.spec.ts` "S11-B3 · BR-53 / F7-04 preview attempt transitions…"; residual: container enforcement stays BR-38 / BR-46 (Q-ACCESS); wave 1 `b3a562a1..4fd147ee`
- amend BR-54 · **OPEN · B_DEPLOY · PROPOSAL** · S11-B3 P4: `COPY packages/contracts/ai-native/templates …` in `deploy/images/control-api.Dockerfile` (`UPSTREAM_PROPOSALS.md` §3); TEMPLATE origin 503 until then, override `AI_NATIVE_DRAFT_TEMPLATE_DIR`
- amend BR-57 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · scope-only `analysisDigest(scope, alphaVersionId)` proposed (`UPSTREAM_PROPOSALS.md` §1 BR-57 / F7-06)
- amend BR-59 · **CLOSED · T_IN_SCOPE (S11-B1)** · `parseAlphaContract` static literal reader (64 KiB, depth 16, 4 096 nodes, never executed); optional `version_label` + `contract_parse` on the revision header stored in `draft_revisions.contract_summary` (migration 159, DX-S11-B1-1); tests `ai-native-s11-b1.spec.ts` "S11-B1 · BR-59 the static ALPHA_CONTRACT read…", `s11B1.test.tsx`, `writeIndicatorPathA.test.tsx`; wave 1 `b3a562a1..4fd147ee`
- amend BR-60 · **CLOSED · T_IN_SCOPE (S11-B1 + lead fix Q1-D1)** · `GET drafts/{id}/revisions/{rev}/contract` (`aiNativeDraftRevisionContractGetV1`): parse, Import projection, per-parameter `fixed` / `default NOT_DECLARED` / `suggested` / `user_selected`, `required_pins`; preview refuses 422 `AI_NATIVE_PREVIEW_PINS_REQUIRED` before queueing (DX-S11-B1-3); tests `ai-native-s11-b1.spec.ts` "S11-B1 · BR-60 per-revision contract read…", `s11B1.test.tsx`; the reader's own previews only (`AN/authoring/preview.service.ts` `latestPins`, `ai-native-s11-q1.spec.ts` "CA-04 Q1-D1…", plain `it` after the fix); waves 1 and 3
- amend BR-61 · **CLOSED · T_IN_SCOPE (S11-B1)** · `GET authoring/validations?draft_id&revision_id?` (`aiNativeAuthoringValidationLatestGetV1`): newest record of the exact bytes (FAIL / EXPIRED survive a reload), other bytes only as facts; tests `ai-native-s11-b1.spec.ts` "S11-B1 · BR-61 the latest validation of a revision surviv…", `ai-native-s11-b1.db.spec.ts`, `refineCandidate.test.tsx` "reload"; wave 1 `b3a562a1..4fd147ee`
- amend BR-62 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (AI-side spans done S11-B1)** · optional `span {start_line, end_line}` on the analyser gate row proposed (`UPSTREAM_PROPOSALS.md` §2); Problems lines from the AI Native parse labelled `located by the AI Native parse` (DX-S11-B1-7)
- amend BR-63 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (AI side done S11-B5)** · bounded stranded sweep → one OUTCOME_UNKNOWN `STRANDED_REPLAY_WINDOW_CLOSED` row, then reconcile UNKNOWN BR-14 (DX-S11-B5-4); tests `ai-native-s11-b5.spec.ts` "S11-B5 · F8-10 stranded intents…" (6, CA-13 rows); producer lookup = BR-14 (`UPSTREAM_PROPOSALS.md` §5); wave 1 `b3a562a1..4fd147ee`
- amend BR-64 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · actor-scoped setup-options / catalog / progress entries proposed (`UPSTREAM_PROPOSALS.md` §5); the agent writes DRAFT plans only, the person compiles (BR-71 model-free path)
- amend BR-65 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · export the run-setup composition as a service (`UPSTREAM_PROPOSALS.md` §5); no window is suggested on 04
- amend BR-66 · **OPEN · Q_UPSTREAM_REQUEST + B_DEPLOY · Q-ACCESS (dev cell)** · S11-C3 manifest + smoke name every missing prerequisite (`DEV_CELL_MANIFEST.md` §5); journeys: A 5 / 0 / 0, B 1 / 0 / 7, C 4 / 0 / 2 at S11-C3 (PASS / FAIL / BLOCKED), every live step BLOCKED `Q_ACCESS`; E1 journey C with context v1: C1–C4 PASS, C5 / C6 BLOCKED; real QuantBT rows NOT_RUN
- amend BR-67 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · keep the native intent-conflict code (`UPSTREAM_PROPOSALS.md` §5); classified OUTCOME_UNKNOWN, reconcile first
- amend BR-69 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (consumer index done S11-C4)** · admitting preflight, run-create response and full progress fixtures listed NOT_PUBLISHED (`UPSTREAM_PROPOSALS.md` §1 BR-25 / BR-69 / BR-77)
- amend BR-70 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · `create(…, { signal })` proposed (`UPSTREAM_PROPOSALS.md` §5); after our timeout nothing is stored or started, a late answer only links with the same token (S11-B5 timeout row)
- amend BR-71 · **CLOSED · T_IN_SCOPE (S11-B5)** · person-typed windows (`PROBE_WINDOW_FORMAT_INVALID` / `_EMPTY` / `PROBE_WINDOWS_ORDER_INVALID` / `_SPAN_EXCEEDED`), pins and seed reach READY_TO_APPROVE through compile alone, no model, no draft (DX-S11-B5-5); 04 plan-inputs form (S11-B5; contract pins S11-C4 state + S11-A1 wiring); tests `ai-native-s11-b5.spec.ts` "S11-B5 · BR-71 person-typed probe windows…", `s11B5.test.tsx`; e2e CLOSED by S11-F1 (F15-24): strict-lane walkers `s11f-verify-inputs`, `s11f-verify-continuation`, 123 / 123 `PASS · fixture`; waves 1–4
- amend BR-72 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · authority-confirmed reuse read proposed (`UPSTREAM_PROPOSALS.md` §5); declared reuse labelled `snapshot not re-resolved`; the continuation never dispatches a REUSE or CARRIED node
- amend BR-73 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · workspace lookup by requested-spec digest proposed (`UPSTREAM_PROPOSALS.md` §5)
- amend BR-74 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (AI side done S11-C4)** · same evidence as BR-12; shared governor read proposed; the shared half of UXB-T088…T092 stays `it.todo` in `ai-native-batch-faults.spec.ts`
- amend BR-75 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · optional `permit {approval_id, expires_at_utc_ms, digest}` at run create proposed (`UPSTREAM_PROPOSALS.md` §5); D3 gate + page-driven continuation now (DX-S11-B5-1)
- amend BR-76 · **CLOSED IN SCOPE · T_IN_SCOPE (S11-B5)** · consented continuation without a click per node: append-only `batch_continuations` (migration 162), derived state NONE / ACTIVE / HELD / STOPPED / DONE, `POST experiments/{id}/continuation`, route 12 `continuation_id`, affordances `experiments.start_continuation` / `stop_continuation`; the open page steps one node at a time (DX-S11-B5-1…3); tests `ai-native-s11-b5.spec.ts` "S11-B5 · BR-76 …" (13), `ai-native-s11-q1.spec.ts` CA-13 / CA-14, `s11B5.test.tsx`; residual: a server-side loop without an open page needs BR-64 / BR-75 (PROPOSAL); wave 1 `b3a562a1..4fd147ee`
- amend BR-77 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (consumer index done S11-C4)** · COMPLETED progress with SEALED evidence and the cancel answer listed NOT_PUBLISHED (`UPSTREAM_PROPOSALS.md` §1)
- amend BR-80 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (AI side done S11-B3)** · `run_status_observations` projection (migration 160, `authority: PROJECTION`, written only on a user's command read, ≤ 64 per command); pacing counts a stored terminal projection as inactive without a live read; tests `ai-native-s11-b3.spec.ts` "S11-B3 · F14-05 stored run status projection (+ BR-80 pac…", `ai-native-s11-b3.db.spec.ts`; producer status read / event P6 proposed (`UPSTREAM_PROPOSALS.md` §3)
- amend BR-81 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · scope-only `evidenceReadiness(scope, runId)` or an outbox event on SEALED proposed (`UPSTREAM_PROPOSALS.md` §1 BR-81); reviews start on the person's request
- amend BR-82 · **OPEN · P_CONTRACT_DEPENDENCY · P** · real provider qualification, cost and latency (`PROVIDER_INTEGRATION_KIT.md` §8); model quality of packs, diagnostic retrieval and compaction NOT_RUN (A: §10.3, F15-16)
- amend BR-83 · **CLOSED IN SCOPE · T_IN_SCOPE (S11-B4)** · `POST capsules/imports` + `GET capsules/imports/{id}` behind `FEATURE_AI_NATIVE_CAPSULE_IMPORT`: strict manifest, digest recomputed, refs re-resolved for the importer, UNTRUSTED_REFERENCE_DATA with `instructions: NONE`; PROVIDER / EXTERNAL targets refused typed `AI_NATIVE_CAPSULE_EGRESS_NOT_ALLOWED` (DX-S11-B4-6, -10); tests `ai-native-s11-b4.spec.ts` "S11-B4 · BR-83 capsule import, redaction and egress", `s11B4.test.tsx`, `s11A1.test.tsx` capsule import receipt; residual: the provider export transport is BR-117 (P); waves 1 and 3
- amend BR-85 · **CLOSED · T_IN_SCOPE (S11-B4, flag `FEATURE_AI_NATIVE_BRANCHES`)** · `POST/GET sessions/{id}/branches` from a settled turn, pins re-checked, parent immutable, depth ≤ 8, inherited exposure computed on read (DX-S11-B4-7, -13 deviations from `BR-85_BRANCH_PROPOSAL.md`); `BRANCH_CHANGED` re-read (S11-C2); tests `ai-native-s11-b4.spec.ts` "S11-B4 · BR-85 research branches", `ai-native-s11-b4.db.spec.ts`, `ai-native-s11-q1.spec.ts` CA-09, `s11C2Branch.test.ts`, lane `s11-next` N5; waves 1–3
- amend BR-86 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (AI side done S11-A1)** · one link per protected run screen to `…/enter?target=ai_native_read&from=evidence_hub&from_ref=<runId>` proposed (`HANDOFF_TO_BOBBY_PRE_PROVIDER.md` §5.2); 05 shows `Back to Evidence Hub` (s11A1 "an entry opens the screen with `Back to Evidence Hub`…")
- amend BR-87 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL** · optional `revision` on the Hub read proposed (`UPSTREAM_PROPOSALS.md` §1 BR-87); `FINDING_REVISION_STALE` now
- amend BR-88 · **OPEN · P_CONTRACT_DEPENDENCY · P** · native usage / cache-token mapping against a live account (`PROVIDER_INTEGRATION_KIT.md` §6, §8); fixtures only
- amend BR-89 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (AI side done S11-B3)** · projection is never authority; readout EXECUTION stays NOT_EVALUATED typed until the P6 scope-only status read / event exists (`UPSTREAM_PROPOSALS.md` §3)
- amend BR-95 · **OPEN · P_CONTRACT_DEPENDENCY · P (consumer prep done S11-C2)** · `AiNativeContentPullPort` + `pullContent` + `materializeRefusalToBridgeError` (`AN/provider/content-port.ts`); test `ai-native-s11-c2.spec.ts` "S11-C2 · content pull and connection handles for a real adapter (BR-95, BR-103 …"; a real adapter must call it (kit §5); wave 2 `2601281c..ae716bbe`
- amend BR-96 · **OPEN · P_CONTRACT_DEPENDENCY · P** · credential custody, connection lifecycle and CI-01…CI-15 acceptance with a real adapter (`PROVIDER_INTEGRATION_KIT.md` §8)
- amend BR-97 · **CLOSED IN SCOPE · T_IN_SCOPE (S11-C2, A: §8)** · one verdict `egressSendVerdict` (not configured → DENIED → CONSENT) at attempt start, each tool, results before submit, content pull and capsule export; a real profile without a rule is never admitted (DX-S11-C2-4, -6); test `ai-native-s11-c2.spec.ts` "S11-C2 · one egress send verdict on every path (BR-97)"; residual: the policy JSON for a real profile is set by Bobby with the adapter (kit §3); wave 2 `2601281c..ae716bbe`
- amend BR-98 · **OPEN · P_CONTRACT_DEPENDENCY · P** · pricing snapshot / provider quota and billing signals (`PROVIDER_INTEGRATION_KIT.md` §8)
- amend BR-99 · **OPEN · P_CONTRACT_DEPENDENCY · P** · `budget_ref` meaning and enforcement with a real provider (`PROVIDER_INTEGRATION_KIT.md` §8)
- amend BR-100 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (consumer done S11-C2)** · a binding whose actor / workspace differs from the session is refused `PROVIDER_ACTOR_MISMATCH` with `IDENTITY_CHANGED` invalidation rows (migration 164); test `ai-native-s11-c2.spec.ts` "S11-C2 · capability cache TTL, bound and shared invalidation key (F11-07, BR-100)"; platform logout / identity signal calling `invalidatePersisted(scope, "IDENTITY_CHANGED")` proposed (PB-C2-3, `HANDOFF_TO_BOBBY_PRE_PROVIDER.md` §5.2)
- amend BR-101 · **CLOSED · T_IN_SCOPE (S11-B4, A: §8)** · `GET usage/totals` ACTOR / WORKSPACE, WORKSPACE only with the existing Portal ADMIN predicate (DX-S11-B4-5); 06 / provider toggle (S11-A1, DX-S11-A1-10); tests `ai-native-s11-b4.spec.ts` "S11-B4 · BR-101 usage totals by the existing capability", `ai-native-s11-q1.spec.ts` CA-19, `s11A1.test.tsx` "usage totals say the scope applied…"; waves 1 and 3
- amend BR-102 · **OPEN · P_CONTRACT_DEPENDENCY · P** · first real provider, dev connection, native fixtures; bridge lane of the smoke runner gives `PASS · live bridge (unscripted checks only)` on S01 / S10 at most, the other 16 rows NOT_RUN (`PROVIDER_INTEGRATION_KIT.md` §7)
- amend BR-103 · **OPEN · P_CONTRACT_DEPENDENCY · P (consumer prep done S11-C2)** · optional `AI_NATIVE_CONNECTION_RESOLVER` token (unbound → `"default"`, invalid handle → typed absence, no bridge call); Bobby binds it beside the adapter (PB-C2-2, kit §1); same C2 test as BR-95
- amend BR-104 · **CLOSED IN SCOPE · T_IN_SCOPE (S11-C2 consumer)** · membership lost between events cancels the model turn at once (`cancelModelTurn(POLICY)`, `CANCELLED_BY_POLICY`, nothing more dispatched or submitted); consent revoked after a tool keeps results in; resume after the loss cancelled before any bridge call (DX-S11-C2-3, -4); test `ai-native-s11-c2.spec.ts` "S11-C2 · revocation at the gateway between events (F11-04, BR-104 consumer, A: §7.3)", `ai-native-s11-c2.db.spec.ts`; residual: behaviour inside one long native streaming step on a real provider is checked under BR-102 (P); wave 2 `2601281c..ae716bbe`
- amend BR-107 · **OPEN · Q_UPSTREAM_REQUEST · Q-ACCESS (T mechanism done S11-B3)** · `cleanup_staging.py` (dry run default, `--apply` explicit, min age 72 h, caps, skips live claims and symlinks, never lists workspace artifacts) + runbook in `WK/README.md`; tests `runtime_worker/test_ai_native_runtime_cleanup.py` (5); not run on any cell; owner + retention policy on a shared cell are Bobby's (A: §8 Q-19)
- amend BR-108 · **CLOSED IN SCOPE · T_IN_SCOPE (S11-C3 + S11-E1)** · in-process registry of the 10 H:1096 measures (NOT_OBSERVED never 0), hooks in 5 services, committed-write counter in all 10 AI Native stores, ADMIN-only `GET ops/metrics` (`aiNativeOpsMetricsGetV1`, typed `NOT_PERMITTED` otherwise, ledger row 348); tests `ai-native-s11-c3-metrics.spec.ts` "S11-C3 · BR-108 …", `ai-native-s11-e1.spec.ts` "S11-E1 · db_write_rate counter and the scope-only metrics read…", `ai-native-s11-e1.db.spec.ts`; residual: no export to a platform metrics system (none in scope), no screen consumes the read (F15-22); waves 2 and 3
- amend BR-109 · **CLOSED · DECIDED (A: §8 Q-24)** · the Mac browser lane is accepted with OS / browser / build / data source recorded: strict lane 123 / 123 `PASS · fixture` after S11-F1 (107 / 107 at wave 3; macOS 26.5.1, Chrome 156.0.8078.47 system, Playwright 1.62.1, Node v24.11.1, vite production build, `page.route` stubs zod-checked); server / CI browser lane NOT_RUN
- amend BR-110 · **OPEN · B_DEPLOY · Q-ACCESS (runbook done S11-C3)** · `BACKUP_RESTORE_DRILL_BR110.md` (`pg_dump -n ai_native -Fc`, restore into a disposable database, count diff, append-only check; expected counts recounted statically by S11-D3 at migration 170: 69 tables, 25 functions, 116 triggers, confirm on the drill DB); drill NOT_RUN (no pg client tools, no drill database)
- amend BR-111 · **OPEN · Q_UPSTREAM_REQUEST · Q-ACCESS (A: §8 Q-18)** · no server load run without a granted envelope; the S9 in-process L1 lane stands; test-DB load NOT_RUN
- amend BR-111 (S12-P15) · **CLOSED · DECIDED (DX-378)** · envelope approved under Vuong's delegation, written in `cell/README.md` before any run; Bobby may withdraw it; DB lane 8 of 8, cell lane `QE-P15-load` PASS on `f73fdb09`
- amend BR-112 · **CLOSED · T_IN_SCOPE (S11-B4 + S11-C1)** · `context/cutoff.ts` rule `t_open + interval ≤ cutoff`; a causal AUTHORING task past the binding cutoff is refused 409 `AI_NATIVE_ANALYSIS_CUTOFF_REFUSED` before the allowance in `create`, `episodes` and `market.read_bars`; `GET/POST sessions/{id}/evaluation-scope[/retrospective]` (gapless revisions, exposure kept); worker applies `forward_t + interval ≤ cutoff` (S11-C1 F15-01); scope reaches the model as a scope SKILL pack (DX-S11-C1-1); 02 scope banner (S11-A1); tests `ai-native-s11-b4.spec.ts` "S11-B4 · BR-112 / F6-13 causal cutoff rule" and "… evaluation scope…", `ai-native-s11-c1.spec.ts`, `analysis_worker/test_ai_native_analysis_episodes.py`, `s11A1.test.tsx` "says CAUSAL and the cutoff rule…", lane `s11-write` W4 / W6; waves 1–3
- amend BR-113 · **CLOSED IN SCOPE · T_IN_SCOPE (S11-C4)** · strict consumer schemas from the public contracts (`AN/context/readers/public-shapes.ts`, key for key with ConsolePage / ConsoleLine / WindowCompare); test `ai-native-s11-c4.spec.ts` "S11-C4 · BR-113 consumer schemas from the public contract…"; residual (optional): producer zod export (`UPSTREAM_PROPOSALS.md` §1 BR-113); wave 2 `2601281c..ae716bbe`
- amend BR-114 · **CLOSED · T_IN_SCOPE (S11-B2)** · `analysis.request`, `authoring.request`, `experiment.request` published as affordances with typed reasons from the send's own table (CONTEXT_V1 only), FE sends `action_id` only when listed and enabled (DX-S11-B2-1, -2); tests `ai-native-s11-b2.spec.ts` "S11-B2 · BR-114 send kinds as server affordances", `s11B2SendAction.test.tsx` (6); wave 1 `b3a562a1..4fd147ee`
- amend BR-115 · **CLOSED · T_IN_SCOPE (S11-B1)** · draft origin `{kind ANALYSIS, analysis_id, attempt_ordinal}`, permission through the S3 analysis read, 409 `AI_NATIVE_DRAFT_ORIGIN_NOT_CITABLE` for a non-terminal attempt, migration 159 origin CHECK superset (DX-S11-B1-2); 02 Path B `Draft a source from this`; tests `ai-native-s11-b1.spec.ts` "S11-B1 · BR-115 a draft from an analysis attempt (Path B)", `ai-native-s11-q1.spec.ts` CA-07, `writeIndicator.test.tsx` "Path B", lane `s11-path-b`; waves 1 and 3
- amend BR-116 · **CLOSED · T_IN_SCOPE (S11-B4)** · `GET capsules/exports?session_id&cursor` (20 per page, keyset, retention facts) and `GET capsules/selection` (server bound 32 / 9 / 4, DX-S11-B4-9); 06 picker; tests `ai-native-s11-b4.spec.ts` "S11-B4 · BR-116 / F10-06 capsule list and server selection", `s11B4.test.tsx`; 06 capsule e2e CLOSED by S11-F1 (F15-24): strict-lane walker `s11f-next-capsules`, 123 / 123 `PASS · fixture`; waves 1, 3 and 4

## S11 gaps (append-only, 2026-10-25, S11 closeout CL-08)

New gaps from the S11 as-built notes, numbered BR-117… across packages (DX-307). Owner class in the status as in the S11 amendments above.

| gap_id | title | needed by | affected actions | safe behaviour until resolved |
|---|---|---|---|---|
| BR-117 | Provider capsule export transport: no bridge operation delivers a capsule to an admitted connection, so a PROVIDER capsule target always ends refused at `PROVIDER_EXPORT_TRANSPORT_ABSENT` even when its egress rule allows it (S11-B4 proposal block) | before capsules are sent to a real provider | capsule export to a PROVIDER target (`AN/capsules/capsules.service.ts` `refuseEgress`) | **OPEN · P_CONTRACT_DEPENDENCY · P (Bobby)**: refused with a typed gate, nothing leaves the workspace (test `ai-native-s11-b4.spec.ts` "S11-B4 · BR-83 capsule import, redaction and egress", last gate) |
| BR-118 | The bridge contract does not name the error an adapter ends a turn with after a refused content pull (CI-13b): `PROVIDER_BRIDGE_CONTRACT_V1.md` and `AN/bridge/contract.ts` (read-only for T) leave it unspecified (S11-C2 PB-C2-1) | before a real adapter pulls content | content pull refusals (`CONTEXT_TOO_LARGE`, `ACTOR_CONTEXT_NOT_LIVE`, `EGRESS_CONSENT_REQUIRED`, `EGRESS_POLICY_DENIED`, `CONTEXT_DIGEST_MISMATCH`) | **OPEN · P_CONTRACT_DEPENDENCY · P (Bobby)**: consumer helper `materializeRefusalToBridgeError` maps the five refusals, every row `NONE_DISPATCHED`, `auto_fallback: false` (`PROVIDER_INTEGRATION_KIT.md` §5) |
| BR-119 | Capsule retention window value: `AI_NATIVE_CAPSULE_RETENTION_MS` defaults to 0 = NO_POLICY; the capsule list reports RETAINED / PAST_RETENTION / NO_POLICY and never deletes (DX-S11-B4-12) | before capsule retention is reported against a policy | capsule list retention facts (06) | **OPEN · Q_UPSTREAM_REQUEST · Q-ACCESS (policy value Bobby sets)**: retention reported only, nothing deleted; `NO_POLICY` shown while the value is 0 |

```yaml
- gap_id: BR-117
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: bobby
  category: P_CONTRACT_DEPENDENCY
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - apps/control-api/src/ai-native/bridge/contract.ts AgentBridgePort (no export operation)
    - apps/control-api/src/ai-native/capsules/capsules.service.ts refuseEgress (last gate PROVIDER_EXPORT_TRANSPORT_ABSENT)
  consumer_operation: capsule export to a PROVIDER target
  expected_capability: a bridge operation that delivers a capsule manifest to an admitted connection once egress and consent allow it, returning a receipt id
  observed_response_or_missing_contract: no bridge operation exports a capsule
  minimal_reproduction: apps/control-api/test/ai-native-s11-b4.spec.ts "S11-B4 · BR-83 capsule import, redaction and egress", last gate
  requested_upstream_change: "[ĐỀ XUẤT] exportCapsule(binding, manifest_ref, classes) → receipt id on the provider adapter; the service calls it in place of the last refusal"
  affected_actions: [capsule export PROVIDER]
  safety_behavior_until_resolved: "typed refusal naming the gate; nothing leaves the workspace"
  acceptance_test_ref: apps/control-api/test/ai-native-s11-b4.spec.ts
- gap_id: BR-118
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: bobby
  category: P_CONTRACT_DEPENDENCY
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - upgrade/ai_native_loop/implementation/PROVIDER_BRIDGE_CONTRACT_V1.md (CI-13)
    - apps/control-api/src/ai-native/bridge/contract.ts (read-only for T)
  consumer_operation: content pull by a real adapter (AiNativeContentPullPort)
  expected_capability: the contract names the bridge error for each pull refusal
  observed_response_or_missing_contract: unspecified in the contract
  minimal_reproduction: compare PROVIDER_INTEGRATION_KIT.md §5 table with PROVIDER_BRIDGE_CONTRACT_V1.md CI-13
  requested_upstream_change: "[ĐỀ XUẤT] add the five-row refusal → bridge error table of PROVIDER_INTEGRATION_KIT.md §5 to the bridge contract (CI-13b)"
  affected_actions: [content pull refusal handling in a real adapter]
  safety_behavior_until_resolved: "materializeRefusalToBridgeError maps every refusal to NONE_DISPATCHED with auto_fallback false"
  acceptance_test_ref: apps/control-api/test/ai-native-s11-c2.spec.ts
- gap_id: BR-119
  status: OPEN
  reported_by: thanhvuong
  upstream_owner: bobby
  category: Q_UPSTREAM_REQUEST
  baseline_commit: 7818d5631e0da37563bca5715fd46d40b66ef1de
  upstream_contract_ref:
    - apps/control-api/src/config.ts AI_NATIVE_CAPSULE_RETENTION_MS (default 0 = NO_POLICY)
  consumer_operation: GET capsules/exports retention facts
  expected_capability: a retention window value set by the owner
  observed_response_or_missing_contract: 0 (NO_POLICY)
  minimal_reproduction: GET /api/v1/quantbt/ai-native/capsules/exports with the default config → retention NO_POLICY
  requested_upstream_change: "[ĐỀ XUẤT] Bobby names the capsule retention window (a config value, no code change)"
  affected_actions: [06 capsule list retention line]
  safety_behavior_until_resolved: "reported only, never enforced; nothing deleted"
  acceptance_test_ref: apps/control-api/test/ai-native-s11-b4.spec.ts
```

## S11 wave 5 amendments (append-only, 2026-10-25, S11-D3 after waves K1 / K2 / K3 / F2)

Status lines for the gaps the wave-5 packages changed (audits A addendum, B docs, C code of `b621d17e`); same owner classes and path conventions as the S11 amendments above; the last line for an id wins. Package notes: S11-K1 (RAG / context / profile / budget), S11-K2 (gateway / questions / review / journeys / dev cell), S11-K3 (provider boundary, bridge candidate, capsules, worker cleanup), S11-F2 (frontend), S11-K4 (last leftovers: worker 0.1.0 ingest refusal, pack, per-analysis affordance, WK README). Commits: `COMMIT_PLAN.md` "S11" (`ac193076..322f1308` (code) + S11-26 docs + S11-27 record; full SHAs in `COMMIT_PLAN.md`). Server lane at the wave-5 head: 1 337 passed / 17 skipped / 1 todo, vitest exit 0.

- amend BR-04 · **SELF_DECIDED within the thanhvuong account (unchanged); S11-K2 added a non-ADMIN researcher identity and four negative rows to the dev-cell manifest and smoke** · `researcher_identity` (USER, own token key, an ADMIN token refused `ROLE_NOT_RESEARCHER`), `negative_rows` workspace totals / other session / ops metrics / run create (`JOURNEY_ONLY`, never probed); report section `negatives`; tests `ai-native-s11-k2-devcell.spec.ts` (4); offline run: researcher `MISSING_PERMISSION`, negatives NOT_RUN (`DEV_CELL_MANIFEST.md` §3, §3b); granting the identity on a cell stays BR-66 (F15-67)
- amend BR-10 · **OPEN · P_CONTRACT_DEPENDENCY · P (Bobby, live integration package; A: §8 Q-21)** · consumer side complete; S11-K3 added four live-capable unscripted checks (L1 capability, L2 usage receipt, L3 cache receipt, L4 revoked connection, `AI_NATIVE_SMOKE_LIVE_CHECKS`) and one loader for smoke and benchmark; smoke: test adapter lane PASS 18 (16 `PASS · test adapter`, S02 and S13 `PASS · fixture`), with live checks PASS 22; bridge lane without a module `NOT_RUN 22`, exit 3 (`PROVIDER_INTEGRATION_KIT.md` §7); real adapter NOT_RUN
- amend BR-21 · **OPEN · Q_UPSTREAM_REQUEST · PROPOSAL (consumer refusal done S11-K2)** · `research.read_report` is refused typed `REPORT_READ_HAS_SIDE_EFFECT` at the gateway and in the executor wherever the REAL report reader is bound (`FEATURE_AI_NATIVE_FIXTURE_EVIDENCE` not "true"), dropped from offered catalogs when the deployment names the REAL binding, and shown in the RAG coverage as `PROTECTED_PRODUCER`; tests `ai-native-s11-k2.spec.ts` read_report ×4, `ai-native-readers-2.spec.ts` REAL rows; producer change unchanged: `readStored(scope, runId)` (`UPSTREAM_PROPOSALS.md` §1 BR-21); when it exists the reader switches to it and the refusal entry is removed (DX-S11-K2-1)
- amend BR-66 · **OPEN · Q_UPSTREAM_REQUEST + B_DEPLOY · Q-ACCESS (dev cell)** · journeys after S11-K2: A 5 / 0 / 0, B 1 / 0 / 7, C 8 / 0 / 2 (PASS / FAIL / BLOCKED: C1 C2 C3 C4 C4P C4R C5F C6F PASS, C5 / C6 live halves BLOCKED Q_ACCESS); DB lane `ai-native-s11-g1-journeys.db.spec.ts` with the new C rows (1 337 passed / 17 skipped / 1 todo, vitest exit 0); the cell also unblocks the researcher negative rows (F15-67); real QuantBT rows NOT_RUN
- amend BR-76 · **CLOSED IN SCOPE · T_IN_SCOPE (S11-B5)** · limit stated (audit A 6.17): the continuation is page-driven: each step is a route-12 request sent by the open 04 page of the approving person (DX-S11-B5-1); closing the page stops stepping, the consent row stays ACTIVE and resumes only when the page is open again; a server-side loop without an open page needs BR-64 / BR-75 (PROPOSAL, `UPSTREAM_PROPOSALS.md` §5)
- amend BR-96 · **OPEN · P_CONTRACT_DEPENDENCY · P (candidate written S11-K3)** · `PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` (K11-01…K11-11, changelog against 1.0.0, compatibility report, five fixtures in `packages/contracts/ai-native/bridge/fixtures/`, validator rows and rule 7: `PASS (0 failure(s), 25 fixture(s))`, probes 9 / 9; tests `ai-native-s11-k3-bridge.spec.ts` ×12); acceptance, `BRIDGE_CONTRACT_VERSION` bump in `AN/bridge/contract.ts` (protected), credential custody and connection lifecycle stay P (PB-K3-1)
- amend BR-99 · **OPEN · P_CONTRACT_DEPENDENCY · P** · S11-K1: `budget_ref` now names a recorded authority (`budget:v1:<16 hex>` = digest of `ai_native.budget_authority.v1`: ledger budget + service caps, DX-310) on every context v1 attempt; ANX-01 plans keep `budget:anx01_default`; native enforcement and what the bridge derives from the ref stay P (candidate K11-06)
- amend BR-102 · **OPEN · P_CONTRACT_DEPENDENCY · P** · bridge lane of the smoke runner: S01 / S10 with unscripted checks plus the four S11-K3 live checks when switched on; the other 16 scenarios NOT_RUN (`PROVIDER_INTEGRATION_KIT.md` §7)
- amend BR-118 · **OPEN · P_CONTRACT_DEPENDENCY · P (Bobby; candidate written S11-K3)** · the five-row pull refusal → bridge error table is clause K11-03 of `PROVIDER_BRIDGE_CONTRACT_V1_1_0_PROPOSED.md` §3 with fixture `transcript_pull_refused.json`; owner P (Bobby) alone, no codex role (DX-299); acceptance with the candidate (PB-K3-1)
- amend BR-83 · **CLOSED IN SCOPE · T_IN_SCOPE (S11-B4; tightened S11-K3)** · capsule export and import judge each record's runs in a read unit under ownership (named records, included decisions, manifest records) and redact NOT_READABLE when a run is denied or appeared between the units (C-L2); the provider / external target checks ownership before any egress gate, neutral 404 (C-L3); tests `ai-native-s11-k3.spec.ts` (export / import / ownership rows); residual BR-117 (P)
- amend BR-85 · **CLOSED · T_IN_SCOPE (S11-B4, flag `FEATURE_AI_NATIVE_BRANCHES`; tightened S11-K2, S11-K3)** · the write unit settles the turn the read unit checked (C-L1, tests `ai-native-s11-k2-branches.spec.ts` ×2); migration 170 insert guards (scope actor = session owner, inherited row = seq 1 RETROSPECTIVE, parent checkpoint a COMPACTION of the parent, C-L11); `BR-85_BRANCH_PROPOSAL.md` marked SUPERSEDED by S11-B4
- amend BR-107 · **OPEN · Q_UPSTREAM_REQUEST · Q-ACCESS (T mechanism done S11-B3; rule tightened S11-K3)** · `cleanup.py` deletes only acked attempts (`transport/acked/<attempt>.json`); QUEUED / LIVE_CLAIM / RESULT_NOT_INGESTED / NOT_ACKED are reported and never deleted, an acked marker stays while its staging does (C-L9, DX-S11-K3-7; tests `runtime_worker/test_ai_native_runtime_cleanup_k3.py` ×4); the `WK/README.md` runbook step 1 states the rule since S11-K4 (F15-66, `test_ai_native_runtime_cleanup_k4.py` ×2); running it on a cell stays Q-ACCESS
- amend BR-20 · **PARTIAL · T_IN_SCOPE (S12-P30, DX-431; Bobby reviews)** · the alpha registry and engine atlas readers re-read the session owner with the runner's resolver, per read, kept nowhere; progress, methodology claims and final audit stay open; the Run Library half of F20 is a Research read model
- amend BR-11 · **PARTIAL · T_IN_SCOPE (S12-P30, DX-432)** · `research.read_alpha` names the draft revision of a version registered through AI Native when three digests agree, and the text comes only through `draft.read`; versions registered elsewhere stay NOT_PUBLISHED (R3)
