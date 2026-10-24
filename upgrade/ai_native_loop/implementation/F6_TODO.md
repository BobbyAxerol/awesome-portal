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
