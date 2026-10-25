# F6 · items left after ANX-03 S3 wave 1 (backend and worker)

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · opened 2026-10-23 by S3-PD1 from the S3-B1 and S3-C1 reports and the lead's facts. Owner T unless noted. F5 stays open for its own rows (`F5_TODO.md`). Locators: `AN/` = `apps/control-api/src/ai-native/analysis/`, `WK/` = `apps/portal/backend/src/portal_api/ai_native/`.

| # | Item | Source | Status (2026-10-23) |
|---|---|---|---|
| F6-01 | Deployment transport adapter for `AI_NATIVE_ANALYSIS_TRANSPORT`: stage the job file under `AI_NATIVE_ARTIFACT_ROOT` and publish ids only, because an inline job of 8 192 bars may exceed a 1 MB message; compose service for the worker with Bobby | BR-36, DX-S3-B1-7 | OPEN · T drafts, Q wires |
| F6-02 | `JobBars` gains `as_of_utc_ms` (the time the bars were read), additive optional in zod, JSON Schema, samples and the worker | BR-42, `AN/analysis.contract.ts:55-62` | OPEN |
| F6-03 | STAGED artifact manifests gain `rows_dropped` so a truncated staged file states how many rows were cut | BR-42, `AN/analysis.contract.ts:141-156` | OPEN |
| F6-04 | SSE event for analysis attempt transitions, or a `snapshot_revision` bump when `compute` changes; screen 02 polls with ETag until then | BR-40 | OPEN |
| F6-05 | Cancel route for an attempt and a task `STOP` hook that cancels the task's analyses; the worker already maps SIGTERM to CANCELLED with partial artifacts | BR-43 | OPEN |
| F6-06 | Tool catalog aware of config: hide the four analysis tools while `FEATURE_AI_NATIVE_ANALYSIS` is off instead of failing them typed | BR-41, `apps/control-api/src/ai-native/gateway/policy.ts:138` | OPEN |
| F6-07 | DATASET bars: ask Bobby for a bounded dataset bars read, or a worker-side reader a job can name; until then DATASET is metadata only on the user routes | BR-39 | OPEN · Q |
| F6-08 | `packages/contracts/tooling/snapshot.py` tracks `packages/contracts/ai-native/analysis/*` (2 schemas, 9 samples) | BR-44, DX-S3-B1-1 | OPEN |
| F6-09 | Backend wheel packaging of `portal_api/ai_native` for a worker image: decide wheel or source-tree image, add package data for `contract/*.json`, build and list the wheel | BR-47, DX-101 | OPEN · T + Q |
| F6-10 | Container enforcement of the analysis limits (non-root, no egress, read-only mounts, pids, cgroup memory); `RLIMIT_AS` is not enforced on darwin | BR-38, BR-46 | OPEN · Q |
| F6-11 | Run the worker tests under pytest in backend CI on a cell with the dev extras installed; record the receipt in `phase-reports/ANX-03.md` | BR-48 | OPEN |
| F6-12 | `ANALYSIS_KIND_UNSUPPORTED` is declared in the error codes but never thrown; either raise it for a known-but-disabled kind or drop it from the vocabulary in a later additive-safe step | `apps/control-api/src/ai-native/session.contract.ts:212`, OI-S3-08 | OPEN |
| F6-13 | Cutoff rule `t_open + interval ≤ cutoff` adopted by the TS engine and the worker; carry it into the screen 02 copy and the guide patch map | DX-S3-B1-13 | DONE in code · docs OPEN |
| F6-14 | Runner wall-clock kill path: a test that lets a job overrun wall + 10 s and asserts SIGTERM, SIGKILL after 2 s and `TIMED_OUT` `WALL_TIME_LIMIT` | NOT_RUN in wave 1, `AN/local-runner.ts:113-115` | OPEN |
| F6-15 | Live Nest boot with `FEATURE_AI_NATIVE_ANALYSIS=true` and the local runner on the server cell, one real job end to end through the ingress | NOT_RUN in wave 1 | OPEN |
| F6-16 | Lead confirms the DX-S3-C1-10 join (`--running-out` after validation + exit codes) in `ANX-00_DECISIONS.md` | numbering note S3 wave 1 | OPEN |
| F6-17 | Wave 2 S3-A1: screen 02 Write Indicator Path B on the S3 operations | BR-45, DX-99 | DONE S3 wave 2 |
| F6-18 | Wave 2 PV7 browser round on screen 02, then F fixes; S3-PD2 docs | S3 plan | DONE: PV7 rounds 1–3, F-04, phase report wave 2 |
| F6-19 | `commit_plan_s3w1.py` commit 5 subject says `decisions DX-91..99, gaps BR-36..`; the docs carry DX-91…DX-103 and BR-36…BR-48; commit 1 globs name `ai-native.error.ts`, which this wave does not change | `COMMIT_PLAN.md` "S3 wave 1" | OPEN · lead's call |
| F6-20 | Session-less navigation affordance so screen 02 cold entry can offer Import source | BR-49, DX-110 | OPEN · B |
| F6-21 | Dataset catalog v2 read: the client falls back to v1 on 404 (seen in every PV7 flow); confirm which catalog the cell serves | PV7 console/network | OPEN · Q |
| F6-22 | Screen 01 unbound range-bar note `no bars read · pin a dataset first` ellipses at 1280 without a title on the note (the reason is on each 1D…All button); add the title | PV7 round 3 | OPEN · T |

## S9 amendments (append-only, 2026-10-24, ANX-09)

Status corrections for rows closed by S9-F12; the rows above are not rewritten (DX-278). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines.

- amend F6-22 · **CLOSED · S9-F12-A** · the unbound range-bar note carries its title; test `__tests__/s9F12a.test.tsx`

## S10 amendments (append-only, 2026-10-24, S10 closeout)

Status corrections for rows closed or re-routed by S10; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Receipts: `phase-reports/S10_CLOSEOUT.md`.

- amend F6-02 · **CLOSED · S10-C1 (BR-42)** · job bars carry `as_of_utc_ms` from the scan clock; test `ai-native-job-contract.spec.ts`
- amend F6-03 · **CLOSED · S10-C1 (BR-42)** · worker manifests carry `rows_dropped` (job / result contract only); worker test `test_ai_native_analysis_rows_dropped.py`; residual F14-01
- amend F6-04 · **CLOSED · S10-B1 (BR-40)** · `snapshot.invalidated` `ANALYSIS_CHANGED` with `subject {ANALYSIS_ATTEMPT}`; test `ai-native-s10-b1.spec.ts` "BR-40"; the FE stops the analysis poll only while an event covers it (S10-A1)
- amend F6-05 · **CLOSED · S10-B1 (BR-43)** · analysis cancel route and task STOP cancel; test `ai-native-s10-b1.spec.ts` "BR-43 / F6-05"; FE 02 `Cancel analysis` (S10-A1)
- amend F6-08 · **CLOSED · lead (DX-298, BR-44)** · contracts snapshot TRACKED covers every `packages/contracts/ai-native/**` file (516 → 631)
- amend F6-12 · **CLOSED · S10-B1** · `assertKindRunnable` refuses an undeclared definition version with 422 `ANALYSIS_KIND_UNSUPPORTED` before any write (DX-S10-B1-4); test `ai-native-s10-b1.spec.ts` "F6-12"
- amend F6-14 · **CLOSED · S10-B1** · injectable `LOCAL_RUNNER_TIMING`, one terminate path SIGTERM then one SIGKILL; tests with a real `/bin/sh` child, `ai-native-s10-b1.spec.ts` "F6-14"

## S11 amendments (append-only, 2026-10-25, S11 closeout CL-08)

Status corrections for rows S11 closed, re-homed (DX-299, `phase-reports/S11_REMAP.md`) or kept open; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Owner class in the status: `T`, `Q · PROPOSAL` (consumer done, protected producer change in `UPSTREAM_PROPOSALS.md`), `Q · Q-ACCESS` (Bobby grants a privilege, service, host, install or policy value), `P` (provider-native). Commits: wave 1 `b3a562a1..4fd147ee`, wave 2 `2601281c..ae716bbe`, wave 3 `b75dbf3a..839e2f02`. Receipts: `phase-reports/S11_CLOSEOUT.md`.

- amend F6-01 · **OPEN · Q · PROPOSAL (P1 compose; T adapter done S11-B3)** · `FileStagingAnalysisTransport` (`FILE_STAGING`, DX-S11-B3-1) + `transport_worker.py`; tests `apps/control-api/test/ai-native-s11-b3.spec.ts` "S11-B3 · BR-36 / F6-01 file staging transport", `runtime_worker/test_ai_native_runtime_transport.py`; compose service proposed (`UPSTREAM_PROPOSALS.md` §3 P1); wave 1
- amend F6-06 · **CLOSED · S11-B2 (BR-41)** · `toolsForConfig` drops the four analysis tools from the ANX-01 compile and the planner while `FEATURE_AI_NATIVE_ANALYSIS="false"`; the gateway still refuses a call typed `TOOL_NOT_ENABLED` (DX-S11-B2-5); test `ai-native-s11-b2.spec.ts` "S11-B2 · F6-06 / BR-41 the ANX-01 catalog reflects FEATUR…"; review fallback by config (S11-E1); waves 1 and 3
- amend F6-07 · **OPEN · Q · PROPOSAL (BR-39)** · bounded dataset bars read proposed (`UPSTREAM_PROPOSALS.md` §1 BR-39 / F6-07)
- amend F6-09 · **OPEN · Q · PROPOSAL (P2 image; T manifest done S11-B3)** · source-tree image decided (DX-S11-B3-5), `WK/pyproject.toml` + `package_check.py`; test `runtime_worker/test_ai_native_runtime_package.py`; image build proposed (`UPSTREAM_PROPOSALS.md` §3 P2); wave 1
- amend F6-10 · **OPEN · Q · Q-ACCESS (container runtime, BR-38 / BR-46)** · sandbox profiles and negative tests done in S11-B3 (`runtime_worker/test_ai_native_runtime_sandbox.py`, 13); container isolation NOT_PROVEN; profile P3 proposed
- amend F6-11 · **OPEN · Q · Q-ACCESS (BR-48)** · pytest install forbidden in this work; the stdlib unittest lane stands
- amend F6-13 · **CLOSED · S11-B4 + S11-C1 + S11-A1** · rule `t_open + interval ≤ cutoff` in `AN/context/cutoff.ts` and in the worker (`episodes.py`, `event_study.py`: `forward_t + interval_ms ≤ cutoff`, job sends the raw cutoff); 02 evaluation scope banner names the rule; tests `ai-native-s11-b4.spec.ts` "S11-B4 · BR-112 / F6-13 causal cutoff rule", `analysis_worker/test_ai_native_analysis_episodes.py`, `test_ai_native_analysis_event_study.py`, `s11A1.test.tsx` "says CAUSAL and the cutoff rule…"; the guide patch map is an immutable input and was not edited; waves 1–3
- amend F6-15 · **CLOSED IN SCOPE · S11-C3 (in process, characterization)** · the real Python worker through the HTTP ingress with a signed worker principal (`[200 RUNNING, 200 SUCCEEDED]`, READY artifacts with digest); test `apps/control-api/test/ai-native-s11-c3-boots.spec.ts`; the same on a server cell stays with BR-66 (Q-ACCESS); wave 2
- amend F6-16 · **CLOSED · RECORD (lead, S11 remap)** · DX-S3-C1-10 (`--running-out` after validation, exit codes) is present in `ANX-00_DECISIONS.md`
- amend F6-19 · **CLOSED · RECORD (lead, S11 remap)** · the committed subject of `commit_plan_s3w1.py` commit 5 stays as history; the docs carry DX-91…DX-103 and BR-36…BR-48
- amend F6-20 · **CLOSED · S11-B1 (BR-49)** · `GET drafts/cold-entry` session-less affordances; 02 cold entry offers `Import source` through `navigation.resolve`; tests `ai-native-s11-b1.spec.ts` "S11-B1 · BR-49 the session-less cold-entry affordances", `writeIndicator.test.tsx` "Import source"; wave 1
- amend F6-21 · **CLOSED IN SCOPE · S11-C4** · decided from the public contract: v2 `researchDatasetCatalogGetV2` and v1 `researchDatasetCatalogGetV1` are both published, the fallback in `research/datasetClient.ts` is kept; FE tests for both paths (`s11C4ReadInputs.test.ts` "F6-21", characterization); which catalog a live cell serves stays with BR-66; wave 2
