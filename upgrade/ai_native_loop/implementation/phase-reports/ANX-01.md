# Phase report ANX-01 · V11 §18.1 template

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · 2026-10-19 · written by package PD. Code lives as uncommitted changes in the sandbox; nothing ran against a server, a real provider or real QuantBT. Test results below come from PD reruns in the sandbox on 2026-10-19 at about 18:21 local. Locators: `SB:` sandbox root; aliases `SB:BE/` = `apps/control-api/src/ai-native/`, `SB:FE/` = `apps/portal/frontend/src/features/ai-native/`, `SB:BT/` = `apps/control-api/test/`, `SB:FT/` = `SB:FE/__tests__/`, `IMPL:` = `tmp/ai-native-impl/`.

**Phase / title:**
ANX-01 · session and task, stores, Ask / Build, focus composer, auth consumer, stream and reconnect, test bridge, versioned instruction and context compiler v0, usage consumer · V11 §15.1 row ANX-01; design authority `IMPL:API_AND_TOOL.md`.

**Base approved SHA / current branch / HEAD SHA:**
- Base approved SHA: 7818d5631e0da37563bca5715fd46d40b66ef1de (primus-origin/docs/research-loop-plan, Bobby 2026-10-22 via Vuong; exception baseline, not an ancestor of dev; BR-00 ANSWERED).
- Current branch: none. Work sits in the sandbox, a detached worktree of `origin/docs/research-loop-plan` at `d3d99f26e531c0003415797b932cf2377215a478`, with uncommitted changes; per RULES_CODE it is copied to the real branch later.
- HEAD SHA: f7a5f592 (branch `feat/ai-native/anx-00-01-thanhvuong`, 15 commits from `15c1d128` to `f7a5f592`, server workspace, 2026-10-22).

**HiFi/spec version / upstream contract snapshot / bridge version:**
- Hi-fi v5.0-P4: `AI Native 00 Loop Map.dc.html`, `AI Native 01 Start Research.dc.html`, specs `PACK:docs/screens/00_loop_map.md`, `PACK:docs/screens/01_start_research.md`.
- Upstream contract snapshot: SNAP `d3d99f26` research contracts, read only.
- AI Native contract: `SB:packages/contracts/openapi/ai-native-session.openapi.json`, 11 operations, 110 component schemas; generated `SB:packages/contracts/generated/ai-native-session.d.ts`.
- Bridge version: `BRIDGE_CONTRACT_VERSION = "1.0.0-proposed"` `SB:BE/bridge/contract.ts:35`; schemas copied to `SB:packages/contracts/ai-native/bridge/` per DX-19.

**Scope: allowed files, wiring exceptions, protected files changed = 0:**
- New files: control-api `SB:BE/` 28 files · 6 156 lines; migration `1723680000100_ai-native-session-v1.sql` 1 file · 259 lines; control-api tests 4 files · 1 678 lines; frontend product 21 files · 5 476 lines; frontend tests 10 files · 1 421 lines; contracts bridge 28 files · 3 586 lines; openapi + generated 2 files · 5 258 lines.
- Wiring hunks, `git -C SB diff --stat HEAD`: 6 files, 23 insertions, 3 deletions.

| File | Change | Decision |
|---|---|---|
| `apps/control-api/src/app.module.ts` | +6 · import + spread in `controllers` and `providers` | API_AND_TOOL §1 |
| `apps/control-api/src/config.ts` | +6 · `FEATURE_AI_NATIVE`, `FEATURE_AI_NATIVE_FIXTURE_BRIDGE`, both default `"false"` | API_AND_TOOL §1, §6 |
| `apps/portal/frontend/src/features/quantbt/QuantBTModule.tsx` | +4 −2 · lazy import, `ai-native/*` route before `:tab`, `RESEARCH_SCREEN` regex | DX-21, DX-34 |
| `apps/portal/frontend/src/features/quantbt/QuantBTSubnav.tsx` | +2 · `AI Native` link | DX-21, DX-33 |
| `apps/portal/frontend/tsconfig.json` | +3 · `@portal/contracts-ai-native-session` alias | API_AND_TOOL §1 |
| `packages/contracts/package.json` | +2 −1 · `generate:ai-native-session` and its call in `generate` | API_AND_TOOL §1 |

- Scope guard rerun by PD: `{ git diff --name-status HEAD; untracked as A; } | python3 -I IMPL/scope_check.py --manifest IMPL/SCOPE_MANIFEST.yaml --diff - --root SB --allow-hunks IMPL/scope/approved_hunks.json --patch <(git diff HEAD)` → 100 rows, 99 PASS, 1 FAIL: `QuantBTModule.tsx` deletes 2 lines > cap 0. The two deleted lines are the old comment and the old `RESEARCH_SCREEN` regex that DX-34 replaces. Open item OI-01.
- Protected files changed = 0: no row in class `protected_shared`, `bobby_owned_provider` or `read_only`.

**Goal and acceptance IDs:**
Exit gate V11 §15.1 ANX-01: refresh does not lose the task · fixture tools and replies run through the gateway · user A and B do not mix. Acceptance ids `IMPL:API_AND_TOOL.md` §10:

| Id | Covered by | Result |
|---|---|---|
| HF-V1-04 chat without alpha | `SB:BT/ai-native-gateway.spec.ts::chats without an alpha: plain text streams, completes and is fully typed (HF-V1-04)`; `SB:FT/screens.test.tsx::creates the session at the first Send, then posts the message with the same text` | PASS · fixture |
| HF-V1-06 partial tool args never dispatched | `ai-native-gateway.spec.ts::never dispatches a malformed tool call (HF-V1-06, fixture malformed_tool)`; `::refuses incomplete arguments from a misbehaving bridge and answers FAILED without running anything (HF-V1-06)`; `ai-native-session.contract.spec.ts::narrows events by type and refuses partial tool arguments, run effects and unknown types` | PASS · fixture |
| HF-V1-07 option, free text, skip | `ai-native-gateway.spec.ts::asks a question, waits durably, and an answer resumes the model without granting compute (HF-V1-07)`; `::accepts free text and skip, and refuses an option that is not on the card`; `ai-native-session.contract.spec.ts::accepts option, free text or skip on a question reply, and nothing that looks like approval` | PASS · fixture |
| HF-V1-08 reply from a stale tab | `ai-native-gateway.spec.ts::refuses a reply from a stale tab with 409 and replays an identical reply (HF-V1-08)`; `SB:FT/actionDispatcher.test.ts::returns a stale-tab reply's 409 SUPERSEDED as a conflict (HF-V1-08)`; `SB:FT/screens.test.tsx::answers a reply from a stale tab (409 SUPERSEDED) with a reload notice and keeps the choice` | PASS · fixture |
| HF-V1-11 timeout after a completed tool | `ai-native-gateway.spec.ts::retries a failed turn as attempt 2 of the same agent turn and reuses the tool receipt (DX-30, HF-V1-11 analogue)`; `::closes in-band cancel, quota and timeout transcripts typed, with no fallback` | PASS as analogue: a model READ tool, not a QuantBT mutation or run; the run case is ANX-05 |
| HF-V1-14 user A / B isolation | `ai-native-gateway.spec.ts::never lets user B see or act on user A's session (HF-V1-14, in-memory half)` PASS; `SB:BT/ai-native-session.db.spec.ts::never lets user B read user A's session (HF-V1-14)` NOT_RUN (needs TEST_DATABASE_URL on the server cell); `SB:FT/queryKeys.test.ts::differ per actor for every key family`, `::let a cache sweep keep only the current identity's keys` PASS | PARTIAL · DB half NOT_RUN |
| HF-V11-01 no baseline → docs only | no test; evidence: Start Receipt PENDING, sandbox only, no branch or commit · `IMPL:START_RECEIPT.md` | respected |
| HF-V11-14 deterministic prefix | `ai-native-gateway.spec.ts::is deterministic for the same inputs and stable-first ordered`; `::changes the prefix fingerprint when a stable block digest changes, and not for the user message`; `::gives two sends on the same context the same fingerprint` | PASS · application side only |
| HF-V11-23 usage idempotent on reconnect | `ai-native-gateway.spec.ts::totals the reconnect transcript to 2950, not 6250, and replays nothing twice`; `::keeps unreported usage null and only confirmed absence as 0`; `ai-native-session.db.spec.ts::refuses UPDATE / DELETE on usage receipts` NOT_RUN (needs TEST_DATABASE_URL on the server cell) | PASS in memory · DB guard NOT_RUN |

UXB rows of screens 00 and 01 stay MOCKED in `PACK:docs/05_ACCEPTANCE.md` until the update commit; proposed per-row status in `IMPL:ACCEPTANCE_UPDATE_ANX01.md`.

**Implemented FE:**
- Module `SB:FE/AiNativeModule.tsx` with routes `/` 00 Loop Map, `start` and `s/:sessionId` 01 Start research; flag probe via the session list renders one neutral panel on `404 AI_NATIVE_NOT_ENABLED`.
- Stores `SB:FE/state/WorkspaceStore.tsx` 195, `ConversationStore.tsx` 412, `conversation.ts` 347, `ViewStateStore.tsx` 120, `axes.ts` 402.
- API `SB:FE/api/aiNativeClient.ts` 212, `aiNativeRefusal.ts` 182, `actionDispatcher.ts` 248, `eventStream.ts` 286, `queryKeys.ts` 63, `types.ts` 73; `SB:FE/routes.ts` 46.
- Screens and shell `SB:FE/screens/LoopMap.tsx` 338, `StartResearch.tsx` 750, `ChooseDataCard.tsx` 175, `InteractionCard.tsx` 180, `SB:FE/shell/AiNativeShell.tsx` 316, `ActionButton.tsx` 116, `StateNotice.tsx` 69; styles `SB:FE/aiNative.css` 879.
- Behaviour DX-28…DX-41 as listed in `IMPL:API_AND_TOOL.md` §9; state map in `IMPL:STATE_AND_CONTEXT.md` §6, §7.

**Implemented AI Native BE:**
- Controller, 11 routes under `/api/v1/quantbt/ai-native`, guarded by `AiNativeEnabledGuard` + `SessionGuard`, module-local error filter · `SB:BE/session.controller.ts:88-90`, DX-26.
- Services `session.service.ts` 316, `message.service.ts` 514; store port `session.store.ts` 339, PostgreSQL `session.repository.ts` 365, in-memory `session.memory-store.ts` 292; projection `projection.ts` 214; contract `session.contract.ts` 888.
- Gateway `gateway/agent-gateway.ts` 853, `gateway/policy.ts` 225, `gateway/tools.ts` 49, `gateway/turn-worker.ts` 85; bridge `bridge/contract.ts` 536, `bridge/port.ts` 86, `bridge/fixture-bridge.ts` 218.
- Context `context/manifest.ts` 114, `context/compiler.ts` 177, `context/canonical.ts` 21; usage `usage/usage-consumer.ts` 166; fan-out `events.fanout.ts` 55.
- Migration: schema `ai_native`, 12 tables, append-only triggers on `events` and `usage_receipts`, grants to `portal_research_runtime` without DELETE · `SB:apps/control-api/migrations/1723680000100_ai-native-session-v1.sql`.

**Reused existing components/services:**
BE: `SessionGuard` `facade/session.guard`, `ifNoneMatchWeakly` and `sendRevalidatable` `research/etag`, `BoundedResearchReadAdmission` and `acquireResearchPoolClient` `research/bounded-read`, `RESEARCH_DB_RUNTIME_ROLE` `research/contracts`, `CSRF_HEADER`, `csrfCookieFrom`, `originAllowed` `auth/cookies`, `AuthService`, `CONTROL_API_POOL`, `CONTROL_API_CONFIG`. FE: `ResearchState` and `researchState` `research/state`, `REFUSAL_COPY`, `refusalDetail`, `stateOfStatus` `research/researchRefusal`, `ResearchPanel`, `readDatasetCatalog` and `catalogFailureState` `research/datasetClient`, `foundationApi` `research/foundationClient`, `iso` `research/utcMinute`, `CSRF_HEADER` `auth/authApi`, `reportSessionExpired`, `useSession`, `PortalApiError`, `QUANTBT_ROOT`. No research file edited.

**Tests: command, PASS/FAIL/NOT_RUN/NOT_APPLICABLE, evidence refs:**

Case counts from the files: control-api 68 `it(` · gateway 32, contract 28, db 6, routes 2; frontend 79 `it(` literals in 9 test files, 84 at run time because `boundary.test.ts` builds 6 cases in a loop · actionDispatcher 12, axes 14, screens 12, conversation 9, eventStream 9, actionButton 7, refusal 6, queryKeys 5, boundary 5 literal / 10 run.

| Check | Command | Result | Evidence |
|---|---|---|---|
| control-api AI Native specs | `cd SB/apps/control-api && npx vitest run test/ai-native` | PASS · 62 passed, 6 skipped, 4 files | the 6 skipped are `ai-native-session.db.spec.ts`: NOT_RUN (needs TEST_DATABASE_URL on the server cell) |
| control-api typecheck | `npx tsc --noEmit -p tsconfig.build.json` | PASS · exit 0 | |
| control-api build | `npm run build` | NOT_RUN by PD · writes `dist/` | RULES_CODE verification of PB / F1 |
| frontend AI Native tests | `cd SB/apps/portal/frontend && npx vitest run src/features/ai-native` | PASS · 84 passed, 9 files | |
| frontend shared gates | `npx vitest run src/styles/tokens.test.ts src/portal/navigation.test.ts` | FAIL · 50 passed, 1 failed: `tokens.test.ts` raw colour gate, 6 offenders all in research-owned `src/research/AlphaImport.tsx`, 0 under `features/ai-native` | baseline debt DX-27 |
| frontend typecheck | `npx tsc --noEmit -p tsconfig.json` | PASS · exit 0 | `tsc -b` and `vite build` NOT_RUN by PD |
| contracts | `cd SB/packages/contracts && npx vitest run` | PASS · 191 passed, 16 files | |
| contracts snapshot | `python3 -I tooling/snapshot.py --check` | FAIL · `drifted: package.json` | regeneration on the real branch per DX-24, OI-02 |
| scope guard | see Scope | FAIL · 1 of 100 rows | OI-01 |
| PostgreSQL migration, gapless sequence, append-only guards, replay, retry, A / B | `ai-native-session.db.spec.ts` | NOT_RUN (needs TEST_DATABASE_URL on the server cell) | `SB:BT/ai-native-session.db.spec.ts:43` |
| browser 00 / 01 at 1280 / 1440 / 1680 | packages PV (round 1) and PV2 (round 2 after F2) | PASS with findings: round 1 = 8 BUG, 15 VISUAL_DECISION, 14 ANX-01 limits (119 PNG); round 2 = 8/8 BUG FIXED, DX-43…50 APPLIED, 3 regressions N1–N3 (139 PNG) fixed in F3; round 3 = N1/N3 FIXED, N2 chip fixed and toolbar scroll kept per VD-V50-P3-3 (DX-55), `turns.retry` observed 6/6, 0 new bugs (21 PNG); stub API replayed the bridge fixtures, provider FIXTURE, no QuantBT read | `tmp/shots/anx01/REPORT.md`, `tmp/shots/anx01-r2/REPORT.md`, `tmp/shots/anx01-r3/REPORT.md` (PNG digests inside; PNGs not committed) |

**Real vs fixture: provider / QuantBT / data / browser:**
- Provider: FIXTURE · `FixtureBridge` replays `bridge/fixtures/transcript_*.json` behind `FEATURE_AI_NATIVE_FIXTURE_BRIDGE`; without it every turn fails typed `PROVIDER_UNAVAILABLE` · `SB:BE/ai-native.module.ts:40`.
- QuantBT: NOT_RUN · the 00 capability card and the Choose data card call existing Atlas and dataset catalog clients; never run against a cell.
- Data: fixture · test fixtures in `SB:FT/fixtures.ts`; no bar is read in ANX-01.
- Browser: real Chrome (headless, CDP) over a stub API on 127.0.0.1:4418 replaying the bridge fixtures; the Portal shell is the real built frontend; see the two QA reports above.

**Resource measurements and limits:**
Measurements NOT_RUN. Limits in code: ≤ 20 SSE viewers per session `SB:BE/events.fanout.ts:15`; session list ≤ 50, Activity page 200, browser reads ≤ 20 pages `SB:FE/api/aiNativeClient.ts:45-46`, `SB:FE/state/ConversationStore.tsx:49`; event payload ≤ 128 KiB, context plan ≤ 64 KiB, checkpoint ≤ 64 KiB, manifest ≤ 16 KiB in the migration; ≤ 32 pins `SB:BE/session.service.ts:194`; ≤ 32 pending attention items `SB:BE/projection.ts:206`; retained turns ≤ 40 and ≤ 6 000 estimated tokens `SB:BE/context/compiler.ts:22-24`; SSE reconnect backoff 1 s, 3 s, 10 s `SB:FE/api/eventStream.ts:188`.

**RAG field/retrieval coverage; unsupported fields and Bobby gap refs:**
NOT_IN_ANX01. One tool, `research.read_session_context`, effect `READ_AUTHORIZED`, reads the session's own context components · `SB:BE/gateway/policy.ts:88-95`. Field coverage stays as in `IMPL:QUANTBT_RAG_DATA_COVERAGE.md`; retrieval is ANX-02.

**Instruction/skill/context-layout versions; invalidation/compaction tests:**
- Instruction pack `core-policy:0.1.0`, label `core-policy@0.1.0` · `SB:BE/context/manifest.ts:23-35`; its content digest, computed offline by PD from that text, is `sha256:4b7052f8cc8011f00201ae2ef4bb4dc7174aa9bdca768896bf947994b25a0c1d`, 430 characters · not a runtime receipt.
- Prompt layout `ai_native.prompt_layout.v0`, plan schema `ai_native.context_delivery_plan.v1`, cache policy ref `cache_policy:normal_workflow` · `SB:BE/context/compiler.ts:21`, `SB:BE/context/compiler.ts:144-154`. No skill pack in ANX-01.
- Invalidation tests: prefix fingerprint changes with a stable digest and not with the user message; context CAS and no retarget · `ai-native-gateway.spec.ts::patches context under CAS, binds the pinned component, and never retargets a running task`. Compaction: NOT_IN_ANX01 · `IMPL:STATE_AND_CONTEXT.md` SC-05.

**API usage/cache telemetry: simulated vs real, cold/warm, total cost per valid task:**
Simulated only. Usage consumer upserts by `(attempt_id, provider_request_ref, usage_revision)`, keeps unknown counters `null`, totals the reconnect transcript to 2 950 · `SB:BE/usage/usage-consumer.ts:1-15`. Cold / warm cache: fixtures exist, real NOT_RUN. Total cost per valid task: NOT_RUN, receipts carry `pricing_ref` only and nothing is priced.

**Quality/grounding before vs after optimization; pricing/mapping refs:**
NOT_APPLICABLE in ANX-01 · no retrieval and no real model output. Pricing mapping NOT_RUN per DX-18.

**Security/ACL/egress checks:**
- Every route behind the flag guard and `SessionGuard` · `SB:BT/ai-native-routes.spec.ts::answers 404 AI_NATIVE_NOT_ENABLED on every route when the flag is off`, `::requires a Portal session on every route when the flag is on` PASS.
- CSRF `x-portal-csrf` on every write and nowhere else · `ai-native-session.contract.spec.ts::requires the x-portal-csrf header on every write and nowhere else` PASS.
- Owner + workspace membership on every session read and write, neutral `404` · `SB:BE/commands.ts:69-75`; 403 and 404 read the same · `SB:FT/refusal.test.ts::does not tell a 403 from a 404` PASS.
- Browser never sends actor or provider fields · `ai-native-session.contract.spec.ts::bounds a message and never accepts actor or provider fields from the browser` PASS.
- Model never self-grants approval, apply, register or export · `ai-native-gateway.spec.ts::never lets the model self-grant approval, apply, register or export, in either mode` PASS.
- No provider egress in ANX-01: FixtureBridge only. Surface sweep: no number formatting, no `scrollIntoView`, no tab order, no raw colour, no third-party chart name, `localStorage` only in `ViewStateStore` · `SB:FT/boundary.test.ts` PASS.
- DB least privilege and append-only guards: NOT_RUN (needs TEST_DATABASE_URL on the server cell).

**Compatibility changes received from Bobby:**
None. Bridge stays the T-drafted `1.0.0-proposed` until BR-03.

**Open issues: owner, action blocked, safe behavior, independent work:**

| Id | Issue | Owner | Blocked | Safe behaviour | Independent work |
|---|---|---|---|---|---|
| OI-01 | scope guard: `QuantBTModule.tsx` deletes 2 lines, manifest cap 0 | T | push gate | none needed in the sandbox | raise the cap for DX-34 in `SCOPE_MANIFEST.yaml` or reshape the hunk as a new constant |
| OI-02 | `contracts-snapshot.json` drifts on `package.json` | T on the real branch | contracts snapshot check | none | run `snapshot.py` without flags after the DX-24 hunk |
| OI-03 | PostgreSQL specs never ran | T on the server cell, BR-04 | DB evidence for HF-V1-14 and HF-V11-23 | in-memory store tests | none |
| OI-04 | real provider | P Bobby, BR-03 / BR-10 | provider-dependent tests | FIXTURE label | ANX-02 |
| OI-05 | `navigation.resolve` key `loop_map` not in the browser allowlist | T | nothing yet | latent | `IMPL:STATE_AND_CONTEXT.md` SC-03 |
| OI-06 | Ask / Build toggle resets to `ASK` on reload | T | none | server keeps the last mode | SC-02 |
| OI-07 | `snapshot.invalidated` has no producer | T | none | refetch list | SC-01 |
| OI-08 | browser evidence | PV | UXB rows that need a browser | MOCKED stays | `tmp/shots/anx01/` |

**Technical debt: none within exited scope, or explicit exception pending:**
Exception pending: OI-01, OI-02, OI-05, OI-06, OI-07; baseline debt DX-27 outside T scope.

**Dev build URL/ref and isolated environment:**
No dev build URL. Isolated environment: sandbox worktree at `d3d99f26` + uncommitted changes, Mac, no Docker, no server; PV runs a stub server for screenshots separately.

**Rollback procedure and tested result:**
Set `FEATURE_AI_NATIVE=false`: every route answers `404 AI_NATIVE_NOT_ENABLED`, the turn worker does not run, the browser shows one neutral panel and the subnav link stays · `SB:apps/control-api/src/config.ts` hunk, `SB:BE/ai-native-enabled.guard.ts:19`, `SB:BE/gateway/turn-worker.ts:9`. Schema `ai_native` is additive with no foreign key into `research.*` and can stay in place. Tested: flag-off route test PASS, `SB:FT/screens.test.tsx::renders one neutral unavailable panel when the feature flag is off` PASS; DB rollback NOT_RUN.

**Next phase / handoff artifacts:**
ANX-02 · structured RAG and field coverage. Handoff: `IMPL:API_AND_TOOL.md`, `IMPL:STATE_AND_CONTEXT.md`, `IMPL:ACCEPTANCE_UPDATE_ANX01.md`, `git -C SB status` and `git -C SB diff` for the copy to the real branch.

## Sprint R addendum (2026-10-22) · rebase onto Bobby's baseline `7818d563`

Baseline received: `primus-origin/docs/research-loop-plan` @ `7818d5631e0da37563bca5715fd46d40b66ef1de` (BR-00 ANSWERED, exception baseline: not in `dev`). The ANX-01 code above was written against `d3d99f26`; this addendum records the re-application and re-verification on the real baseline (sandbox2 on the Mac, no server run yet).

| Item | Result | Evidence |
|---|---|---|
| Patch re-application | 3 of 6 approved hunks needed hand re-insertion (`app.module.ts` after `ResearchAlphaVersionPublicationController`; `QuantBTModule.tsx` RESEARCH_SCREEN regex, now `…\|runs\|ai-native(\/.*)?)\/?$)`; `packages/contracts/package.json` generate chain); single patch of 107 files applies clean on a pristine checkout | `patches/anx01-tracked-7818d563.patch` sha256-16 in the daily note |
| F4-01 retry refusal (DX-54) | `message.service.ts` refuses `AI_NATIVE_TURN_NOT_RETRYABLE` unless the task is `WAITING_INPUT` or `STOPPED` (same set as `policy.ts RETRY_FROM`); assertion added to the F2 non-recoverable test | `ai-native-gateway.spec.ts::keeps FAILED for a non-recoverable failure` PASS |
| F4-02 snapshot tooling (DX-24) | 29 TRACKED entries, `verify-generated.sh` + 1 line, snapshot regenerated | `snapshot.py --check` → "matches all 516 tracked files" |
| R2-0 ledger gate (new on this baseline) | `src/execution/r2Ledger.test.ts` fails on any control-api route missing from the capability inventory; 11 rows appended, `route_count` 264 (DX-57, BR-19) | 22 / 22 PASS |
| control-api | build 0 errors (`tsc -p tsconfig.build.json`); ai-native specs 73 passed, 6 skipped (DB, NOT_RUN until the server cell) | sandbox2 |
| contracts | 1 147 passed; bridge fixtures 19 / 19, 9 / 9 negative probes rejected | sandbox2 |
| frontend | ai-native 114 / 114; `tokens.test.ts` 26 / 26 (DX-27 closed, DX-58); whole suite 265 failed / 27 494 passed on the Mac, pristine baseline 264 / 27 381 with the same 19 files (import casing on a case-insensitive filesystem; `engineAtlas.f3` flaky): none in ai-native, Mac-only debt recorded in START_RECEIPT | sandbox2 vs pristine7818 |
| Forbidden patterns in ai-native | 0 hits for `toFixed`, `Intl.`, `toLocaleString`, `scrollIntoView`, `tabindex`, hex literals, "TradingView/Pine/QuantView", fixture switchers, ids on screen; `localStorage` only in `ViewStateStore` for view preferences | grep scan |
| Scope guard | simulated day-N run on a throwaway worktree: 131 rows, 0 FAIL, hunk caps honoured, after the precedence change of DX-56 (applied by Vuong by hand, F4-07); `test_scope_check` 36 / 36 | `scope_check.py --patch` |
| F4-04 inventory re-diff (package R2) | RUNTIME_INVENTORY, INTEGRATION_MATRIX, field manifest and BR-11…18 now describe `7818d563`: research openapi 17 → 23 files, 47 → 63 operations, controllers 21 → 28, research migrations 30 → 84, `FEATURE_RESEARCH_*` 18 → 26, journey descriptor revision 3 → 5, manifest 5 158 → 12 378 fields (mapping 0.2.0); GAP-A1-03/09 CLOSED_UPSTREAM; BR-13/15/16/17 partly closed; five pre-baseline rows CORRECTED | `IMPL:RUNTIME_INVENTORY.md` §0, `IMPL:QUANTBT_RAG_DATA_COVERAGE.md` §2.0 |
| Pack docs and branch CLAUDE.md (package PD-R, commits 6 and 7 inputs) | 13 pack docs edited per DOCS_UPDATE_PLAN (owner sentence, V1.1 owner/status columns, baseline `7818d563`), verifier ALL_OK: no id or heading lost, 15 planned replacements, one changelog line per doc; `CLAUDE.branch.md` adds §9 AI Native Loop only (§0–8 byte-identical) | `IMPL:DOCS_UPDATE_PLAN.md` §Applied 2026-10-22 |
| Server run (day N, 2026-10-22, `bootstrap.sh` on `/home/thanhvuong/awesome-primus-portal`) | branch `feat/ai-native/anx-00-01-thanhvuong` from `7818d563`; verify-contributor-workspace OK; pack sha OK; patch OK (10 modified, 149 new); scope guard 131 rows / 0 FAIL; contracts 1 147 pass, snapshot 516 files, fixtures 19 / 19; control-api build OK; **F4-03 DB spec on the test cell 127.0.0.1:55432: 6 / 6 PASS** after one fixture correction (the retry test parked the task as `FAILED` with a doubled code; a recoverable failure is `WAITING_INPUT` with the bare code per DX-47, so the fixture now says so and the F4-01 refusal holds); control-api ai-native lane 79 / 79; frontend ai-native lane 162 / 162 (incl. r2Ledger 22, tokens 26); frontend `tsc -b` 8 errors, all in `src/research/*.test.tsx` (`axe-core` types absent on the server checkout), 0 in ai-native | `tmp/bootstrap-server.log` (not committed) |
| Still NOT_RUN | browser pass on the server preview; `verify-generated.sh` end to end (runs every generator) | next sprint |

## NA-05 slice addendum (S1b, 2026-10-23) · one thin end-to-end cut

Scope (V1.1 §NA-05): login → chat → snapshot/SSE persisted → tool reads one QuantBT run the actor may read → evidence card with a source ref → reload keeps the state. Provider: FixtureBridge. Evidence source: REAL path implemented, FIXTURE path labelled; one session never mixes them (DX-63).

| Item | Result | Evidence |
|---|---|---|
| Backend | `research.read_evidence` tool, pin gate, `AiNativeEvidenceReader` (REAL + FIXTURE), membership re-check per read, card persisted in `tool.call.completed`; contract additive (3 components, 2 optional fields) | `API_AND_TOOL.md` §12, DX-62…68 |
| control-api lane | build 0 errors; gateway 46 + routes 2 + contract 31 + evidence 8 = 87 pass (Mac; DB spec unchanged, 6 / 6 on the server cell at sprint R) | `test/ai-native-evidence.spec.ts` |
| contracts | 1 147 pass; `snapshot.py --check` 516 files; bridge fixtures 20 / 20, 9 / 9 negative probes | validator `tools/validate_bridge_fixtures.py` |
| Frontend | `EvidenceCard`, `ChooseRunCard`, fixture-session notice; conversation rebuilt from Activity (reload) | `screens/EvidenceCard.tsx`, `screens/ChooseRunCard.tsx` |
| frontend lane | 13 files, 173 pass (incl. r2Ledger 22, tokens 26); `tsc -b` 0 errors in ai-native (22 Mac-only research errors unchanged); forbidden-pattern scan 0 | `__tests__/evidence.test.tsx` |
| Scope guard on the S1b change set | 28 rows, 0 FAIL (`config.ts` one approved FEATURE_FLAG line) | `scope_check.py --patch` |
| Browser / API (PV5, stub API replaying the bridge fixtures on 127.0.0.1:4418, headless Chrome, 1280 / 1440 / 1680) | Choose run loading → list → Pin run → context tab `run · 1 pinned ref(s)` → evidence card labelled REAL run / FIXTURE → reload rebuilds the card from Activity → Open evidence routes to `/research/quantbt/runs/<id>/evidence` (neutral not-found there because the stub has no research reads): PASS at every width; unpinned send → DENIED `TOOL_REF_NOT_PINNED`, no card, Activity row; flag_off and landing unchanged; 0 console errors from app code; a11y: every button named, FIXTURE notice role=status, no tabindex | 59 PNG `tmp/shots/s1b/` (not committed) |
| PV5 bugs fixed before commit | BUG-1 (blocker, Fable's rebase error): the AI Native route was not mounted on the pushed branch — the `QuantBTModule.tsx` re-application kept only the RESEARCH_SCREEN regex; the lazy import and `<Route path="ai-native/*">` are back (approved ROUTE_MOUNT hunk, 2 added lines). BUG-2 evidence card header overflow → `.an-evidence .ah` wraps, run id on its own line. BUG-3 run id under the status chip at 1280 → `overflow-wrap: anywhere`. BUG-4 focus lost after Pin run → the same button stays, reads `Pinned` with `aria-pressed`; round 2 still lost focus because `disabled` during the pending pin drops focus in Chrome, so pending is now `aria-disabled` + `aria-busy` with clicks ignored; round 3 (stub PATCH held 900 ms): focus stays on the button at 1280 / 1440 and a second click sends no second context update. VD-4 etag now carries its full value as title. Re-checks: round 2 steps 02/04/05/06 at 1280 / 1440 and both routes without any shim PASS; round 3 PASS | `aiNative.css`, `ChooseRunCard.tsx`, `EvidenceCard.tsx`, `QuantBTModule.tsx` |
| PV5 visual decisions kept (for Bobby) | VD-S1B-1 Pin run needs a session (first send creates it), so a fresh path starts with one DENIED turn (DX-S1B-A-4); VD-S1B-2 the FIXTURE notice sits at the top of the conversation and scrolls with it; VD-S1B-3 a DENIED tool call is an Activity row, not a conversation entry; BUG-0 baseline: `vite build` fails on macOS (`NewRun.tsx` imports `./DataDeclaration`, case-insensitive disk), owner Q, not S1b | PV5 report |
| Real QuantBT run read (integration) | NOT_RUN · no dev cell with a readable run (BR-04); REAL reader tested with a stubbed service and with the real service feature-off | `INTEGRATION_GAPS.md` BR-04 |
| Hi-fi gaps | screen 01 hi-fi has no run picker and no tool evidence card; both are slice extensions modelled on 05 "Evidence finding" (VISUAL_DECISION, recorded for Bobby) | S1B-A report |

