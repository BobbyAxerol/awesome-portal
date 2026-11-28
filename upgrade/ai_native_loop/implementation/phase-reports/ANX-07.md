# Phase report ANX-07 · V11 §18.1 template · S7 · readout / lineage (reviews, decisions, lineage, packs, compaction, capsules, screens 05 and 06)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · 2026-10-23 · written by the lead from the S7-PLAN design, the S7-B1, S7-B2 (+B2-F1), S7-A2 and S7-A1 package reports, the PV11 browser round and the lead's lane facts. **Exit gate NOT_MET**: a real data-backed conclusion needs the dev cell (BR-04, BR-66) and the real bridge (BR-10, BR-82); everything below runs against stubbed upstream services, the scripted bridge and labelled fixtures.

**Phase / title:**
ANX-07 · readout / lineage · deterministic readout and diagnosis from persisted rows; reviews requested by the user, checked for evidence readiness, then run as REVIEW tasks on the existing ANX-01 turn worker with scope-only tools (no PortalUser held, zero runs created, ≤ 3 attempts per scope); finding values and Save lesson values re-read from the Hub (same revision, value, unit) under the readout flag; decision lifecycle with REJECTED, note-based PAUSE / DEPRIORITIZE, acceptance with the profile revision CAS; record retraction; research lineage (stated motivations stored, derived relations, registry lifecycle separate); child drafts with research context and inherited exposure; instruction packs (core-policy 0.2.0 wording-only behind its flag), per-task tool subsets, deterministic COMPACTION checkpoints, cache hints, usage context; WORKSPACE_DOWNLOAD refs-only capsules; screen 05 readout / review / lesson / decision card; screen 06 Next version.

**Base / HEAD:** pushed head `80107131` before this sprint. `patches/s7-over-80107131.patch` (sha256-16 `8e8feee65793fe07`, 112 `diff` headers, +23 969 −250) lands as 6 commits `bfaf943d..6ee11aaa` from `commit_plan_s7.py` (guard over the range 119 rows PASS). HEAD after S7: recorded in `COMMIT_PLAN.md`.

**Scope:** control-api `memory/**` (contract, store / repository / memory store, readout, reviews, proposals, lineage, findings, axis, tools), `context/**` (packs, planner, compaction, cache policy, store, controller), `capsules/**`, widened `profile/**` and `drafts/**`; migrations 153 and 154; additive `session.contract.ts`, `ids.ts`, `commands.ts` (`openAgentTurn`), `session.service.ts`, `session.controller.ts`, `gateway/{policy,tool-registry,agent-gateway,compiler,canonical}.ts`, `message.service.ts`, `ai-native.module.ts`, `config.ts`; contracts openapi (+9 paths), d.ts, snapshot, `ai-native/memory/samples/*` (15), `ai-native/evals/*` (2); frontend `state/readout.ts`, `state/nextVersion.ts`, `screens/NextVersion.tsx`, `screens/LineageDock.tsx`, S7 mode in `screens/ReadResults.tsx`, shared maps / client / query keys, `routes.ts` target `ai_native_next`; R2 ledger +9 rows consumed, route_count 314 → 323 (1 existing line changed, DX-232). Protected files changed = 0; `AN/bridge/**` untouched.

**Lanes (server, S7 tree):**

| Lane | Result |
|---|---|
| control-api ai-native specs with the test DB | 31 files, 598 passed, 1 skipped (sample writer), 1 todo, 0 DB skipped (migrations 145–154 in order; retraction append-only; COMPACTION trigger) |
| control-api build `tsc -p tsconfig.build.json` | pass |
| contracts snapshot check | 516 tracked files match |
| frontend ai-native + r2Ledger | 25 files, 420 passed (three times, after A-F1) |
| frontend build | `npx vite build` pass (dist15, dist16) |

Mac: control-api 539 passed / 60 skipped (DB) / 1 todo; frontend 420; tsc 0 in ai-native. The policy matrix (15 effect classes × ASK / BUILD) is pinned unchanged by a test (Q-11).

**Findings fixed during the sprint:** the PostgreSQL retraction case bypassed the request schema (DX-231); the bridge request kept constant pack / catalog refs, reviews compiled the ANX-01 way, and the manifest showed the wrong pack under v1 (BR-91…93 closed in scope, DX-227); the readout node lacked a skip reason (DX-228); the `drafts.create` affordance pointed 06 at an alpha id and A2's `Review decision` sent a decision id to the session route (DX-229); A1's route change broke one A2 test (lead updated the wait to 06).

**Browser evidence (PV11, stub API on 127.0.0.1:4418, headless Chrome, dist15):**
- Round 1 (dist15): 106 steps; 05 readout / Request review (one POST per double click, polling 2 / 6 / 14 s with If-None-Match, nothing after READY / FAILED_PROVIDER / STALE) / 409 facts / Save lesson 422 inline / decision card / `Review decision` → 06 / Retract dialog / flags off = S2, and 06 cold / decision strand (accept, 409 merge view, reject, note DEPRIORITIZE) / source strand (lineage, diff, Register, Prepare next) / capsule refs-only egress NONE / no polling, all PASS; 4 BUGs + 1 copy BUG → S7-A-F1 (values cut instead of wrapped on 05 and 06; GET authoring/sources on every 06 session load; three 06 titles not starting with the value; capsule FLAG_OFF said AI Native is off), plus `UNVERIFIED` shown verbatim and a synchronous Request review guard. Stub zod 642 ok / 0 fail; regression 02 / 03 / 04 PASS.
- Round 2 (dist16, after A-F1): B2–B5 PASS (06 cards / Context / records wrap at the three widths; zero GET authoring/sources on session load, one after Switch; every 06 title starts with the value; capsule FLAG_OFF reads `capsules are not enabled here`), `UNVERIFIED` verbatim and one POST for two synchronous clicks PASS; the 05 readout wraps, but the profile records under it were still cut — the lead extended the wrap rule to `[data-screen="05 Read Results"] [data-profile]` with a CSS test (CSS only, no further round). Regression at 1440 PASS; stub zod 410 ok / 0 fail; no JS errors. NOT_RUN: `unsourced number blocked` (not reachable from the UI), REAL runtime, regression at 1280 / 1680.

**Lead answers:** Q-01…Q-18 in `S7_OPEN_QUESTIONS` (DX-226). core-policy 0.2.0 is wording-only: no authority, permission or cutoff rule changed.

**Gaps:** BR-81…BR-89 and BR-94 open (BR-88 Bobby confirms the bridge's REVIEW subset); BR-90…BR-93 closed. Follow-ups `F10_TODO.md`.

**Reuse report:** S2 profile records, observations, assessments, decisions and exposure ledger (no second record model), the ANX-01 turn worker and outbox for reviews, the S4 drafts create path for children, the S5 prepare wiring for `Test this claim` / `Quick QuantBT probe` / `Prepare next experiment`, the reserved COMPACTION kind of `checkpoints`, the S2 screen 05 cards (`ProfileRecords` gains an optional `actions` prop), `runLabel`, the shell drawer / dialogs / live region; no new dependency.

**NOT_RUN:** every REAL Hub read, a review on a real provider, the real lineage reader and registry lifecycle, native cache receipts and cost per task (BR-04, BR-10, BR-82), HF-V11-20…24 / 27…29.

**Next:** S8 = ANX-08 real bridge (plan v2).
