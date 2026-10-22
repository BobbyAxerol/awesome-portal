# ANX-00 pre-baseline set — index

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · prepared 2026-10-19 on the Mac mirror from `origin/docs/research-loop-plan` `d3d99f26` (read-only snapshot). Target location on the implementation branch: `upgrade/ai_native_loop/implementation/`. Nothing here was run against a server. Bobby (2026-10-19, via Vuong) delegated every decision except the base SHA and the push to primus-origin.

| File | Package | What it is | Checks run |
|---|---|---|---|
| `START_RECEIPT.md` | Fable | receipt (PENDING), observations, day-N bootstrap | — |
| `INTEGRATION_GAPS.md` | Fable | BR-00…BR-18 with typed fallbacks; §11.5 blocks | — |
| `ANX-00_DECISIONS.md` | Fable | DX-01…DX-22 decisions taken under the delegation | — |
| `RUNTIME_INVENTORY.md`, `INTEGRATION_MATRIX.md` | A1 | 47 operations of 17 research contracts, flags, CSRF, admission, descriptor, GAP-A1-01…13 | 47 operationIds cross-checked with A2 and D: 0 unknown |
| `quantbt_rag_field_manifest.json`, `QUANTBT_RAG_DATA_COVERAGE.md`, `tools/build_manifest.py`, `tools/denominator.py` | A2 | 12 groups, 5 158 schema paths classified (4 047 READY_STRUCTURED, 1 045 PUBLISHED_BUT_SEMANTICS_PENDING, 57 READY_ARTIFACT_READER, 8 NOT_PUBLISHED_IN_SCOPE, 1 DEPRECATED), 42 unresolved with reasons, GAP-A2-01…18 | JSON valid, field_id unique |
| `OWNERSHIP_AND_GAPS.md`, `DOCS_UPDATE_PLAN.md`, `tools/gen_own.py` | B | AN-BE-01…14, 34 backend items, 49 + 49 pack rows re-owned (T 42 / Q 7), §16.1 docs edit plan | counts generated |
| `SCOPE_MANIFEST.yaml`, `scope_check.py`, `test_scope_check.py` | C | allowlist classes, migration/secret rules, guard | 35/35 unit tests PASS; synthetic diff classified as expected |
| `PROVIDER_BRIDGE_CONTRACT_V1.md`, `bridge/*.v1.json`, `bridge/fixtures/*`, `bridge/validate_fixtures.py` | C | ports, envelopes, 8 schemas, 9 transcripts + 6 cache cases + 3 native usage shapes | 19/19 fixtures PASS, 9/9 negative probes rejected |
| `ACTION_TRACEABILITY.md` | D | 40 views, 463 labels → 148 action rows, 83 state carriers, 36 operations, D-01…D-12 | every label placed; 22 upstream ids all in A1 |

Day-N steps: bootstrap (START_RECEIPT), copy this folder to `upgrade/ai_native_loop/implementation/`, set status READY, re-run inventory diff against Bobby's SHA (descriptor revision, flags), commit in this order: pack import (BR-02) → ANX-00 set → docs updates (DOCS_UPDATE_PLAN) → CLAUDE.md.

## ANX-01 (sandbox, pre-baseline) — added 2026-10-20

| File | Package | What it is | Checks run |
|---|---|---|---|
| `API_AND_TOOL.md` (+§11 F2, F3 amendments), `STATE_AND_CONTEXT.md` | Fable, F1–F3, PD | design authority for ANX-01: 11 operations, schema `ai_native`, SSE events, bridge port, context compiler, usage consumer, stores | — |
| `patches/anx01-tracked.patch`, `patches/anx01-untracked.tgz` + `.list` | Fable | the whole ANX-01 work from the sandbox (`origin/docs/research-loop-plan` d3d99f26): 6 wiring files (+23 −3) and the new files; re-applied on Bobby's SHA at day N (`git apply` + untar), never as git history | build/tsc/tests below |
| control-api `src/ai-native/**` (31 files), `migrations/1723680000100_ai-native-session-v1.sql`, `test/ai-native-*.spec.ts` (4) | P0, PB, F1–F3 | session/task/turn/events/interactions/checkpoints/usage/outbox, gateway + policy, context compiler v0, usage consumer, FixtureBridge, SSE | `npm run build` 0 errors; `tsc` 0; 73 tests pass, 6 DB tests skip without Postgres |
| frontend `src/features/ai-native/**` (22 files + 10 test files), route hunk, subnav link | PA, F1–F3 | shell, 00 Loop Map, 01 Start research, client, stores, SSE resume, dispatcher | `tsc -b` 0; 114 ai-native tests, 270 with the neighbouring suites |
| `packages/contracts/openapi/ai-native-session.openapi.json`, `generated/ai-native-session.d.ts`, `ai-native/bridge/**` | P0, F1–F3 | 11 operations, 110+ schemas, 8 bridge schemas, 19 fixtures | contracts 191 tests; snapshot rewrite pending (F4-02) |
| `tmp/shots/anx01/`, `anx01-r2/`, `anx01-r3/` + `REPORT.md` each | PV, PV2, PV3 | real Chrome over a stub API replaying the fixtures, 1280/1440/1680, hi-fi beside; round 1 found 8 bugs + 15 visual decisions, round 2 confirmed 8/8 fixed + 3 regressions, round 3 confirms N1–N3 | digests inside the reports; PNGs never committed |
| `phase-reports/ANX-00.md`, `phase-reports/ANX-01.md`, `ACCEPTANCE_UPDATE_ANX01.md`, `F4_TODO.md`, `COMMIT_PLAN.md` | PD, Fable | §18.1 reports, acceptance rows for 05_ACC, day-N leftovers, commit order | — |

Decisions taken under Bobby's delegation: `ANX-00_DECISIONS.md` DX-01…DX-54. Gaps for Bobby: `INTEGRATION_GAPS.md` BR-00…BR-18 (only BR-00 blocks).

## ANX-02 S2 wave 1 · added 2026-10-23 · readers, receipts, lexical index, evaluation cases

| File | Package | What it is | Checks run |
|---|---|---|---|
| `patches/s2w1-over-bb6d3165.patch` | Fable (merge of S2-B1, S2-B2, S2-D1) | 37 files over `bb6d3165`: 15 readers, 5 gateway files, migration 101, 4 new specs, 2 specs changed, 6 shared ai-native files additive, `config.ts` comment, 3 contracts files; sha256-16 `a54b6c232494c0e0` | `git apply --check -p1` clean on `bb6d3165`; scope guard 37 rows / 0 FAIL |
| control-api `src/ai-native/context/readers/*.ts`, `gateway/tool-registry.ts`, `gateway/read-tools-{1,2}{,.args}.ts`, `migrations/1723680000101_ai-native-rag-v1.sql` | S2-B1, S2-B2 | one reader per V11 group, `ReadReceipt`, 16 QuantBT read tools, lexical index | build exit 0; ai-native lane 203 passed / 10 skipped |
| `test/ai-native-readers-1.spec.ts`, `ai-native-readers-2.spec.ts`, `ai-native-rag-eval.spec.ts`, `ai-native-rag.db.spec.ts` | S2-B1, S2-B2, S2-D1 | 22 + 38 + 56 tests; DB spec 4 tests | DB spec NOT_RUN until the server cell |
| `quantbt_rag_field_manifest.json` 0.3.0, `RAG_COVERAGE_REPORT.md`, `tools/gen_coverage_report.py`, `tools/build_manifest.py` (`--keep-evaluation-cases`) | S2-D1 | 52 evaluation cases, generated coverage view | `gen_coverage_report.py --check` OK; manifest sha256-16 `3bfccbd0f7369fc1` |
| `phase-reports/ANX-02.md`, `ACCEPTANCE_UPDATE_ANX02.md`, `API_AND_TOOL.md` §13, `QUANTBT_RAG_DATA_COVERAGE.md` §5.5, `ACTION_TRACEABILITY.md` §7, `F5_TODO.md`, `COMMIT_PLAN.md` "S2 wave 1", `commit_plan_s2.py` | S2-PD, Fable | phase report, acceptance rows, tool catalog, coverage receipts, follow-ups, commit order | — |

Decisions: `ANX-00_DECISIONS.md` DX-01…DX-78 plus DX-S1B-*, DX-S2-B1-1…10, DX-S2-B2-1…15, DX-S2-D1-1…6. Gaps for Bobby: `INTEGRATION_GAPS.md` BR-00…BR-27 (BR-20…BR-27 OPEN; none blocks wave 2).
