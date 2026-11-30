# S11-B2 as-built · gateway, policy and affordances (control-api + frontend send plumbing)

Tree: private APFS clone of 5939a3a5 at `scratchpad/sb_s11_b2`. No git writes, no installs, no listeners, no network.
Scope guard: `IMPL/scope_check.py` over `scratchpad/s11b2_scope/{ns.txt,patch.diff}` → rows=14 failed=0 result=PASS (all `editable`).
Whitespace: every A/M file ends with exactly one newline and has no trailing whitespace.
OpenAPI: hand patch (3 enum values + one description sentence on `ActionId`), then `../s7b1/tools/post_patch.py` (no-op). d.ts and contracts snapshot NOT regenerated (lead).

## Files (14: 3 A · 11 M · 0 D)

- control-api src (M): `gateway/policy.ts`, `gateway/agent-gateway.ts`, `message.service.ts`, `session.service.ts` (affordance hunk + config Pick),
  `session.contract.ts` (shared hunk `S11-B2 (BR-114)` in `AiNativeActionIdSchema`, after `profile_core.approve`, before the S6 block),
  `provider/materialize/render.ts` (one-line marked hunk; outside the brief's list, see Discrepancies 2).
- control-api tests (A): `test/ai-native-s11-b2.spec.ts` (17).
- control-api tests (M): `test/ai-native-session.contract.spec.ts` (ActionId list, marked `S11-B2`), `test/ai-native-flag-off.spec.ts` (pure append, 2 rows).
- contracts (M): `openapi/ai-native-session.openapi.json`. The JSON hunk is contiguous: the `ActionId` description sentence "S11-B2 (BR-114) inserts …" and
  the three enum lines `analysis.request`, `authoring.request`, `experiment.request` after `profile_core.approve`.
- frontend (A): `state/sendAction.ts`, `__tests__/s11B2SendAction.test.tsx` (6).
- frontend (M): `api/actionDispatcher.ts` (optional `sendAction` on `conversation.send` → request `action_id`), `state/ConversationStore.tsx` (screen send kind via `useLocation`, carried only when offered enabled).

## Items

Failing-first evidence: `scratchpad/s11b2_ff/` = APFS clone of `../pushed` (5939a3a5) `apps/control-api`, `apps/portal/frontend` and `packages/contracts`, with only the new and edited test files copied in.
- control-api: `scratchpad/s11b2_failing_first_api.txt`: 18 failed / 47 passed over the s11-b2, flag-off and contract specs. On the final spec: 16 failed / 1 passed. The one pass is the guard row "context v1 off publishes nothing", which is unchanged behaviour.
- frontend: `s11b2_failing_first_fe.txt` fails because the module does not exist. `s11b2_failing_first_fe2.txt` (only `sendAction.ts` added): the dispatcher and store plumbing rows fail 2 / 6.

| id | what was built | failing-first test | result |
|---|---|---|---|
| BR-114 | `policy.sendKindAffordances` publishes `analysis.request`, `authoring.request` and `experiment.request` as affordances (effect CHAT, `required_inputs ["text"]`, no target). Each reason comes from the table the send re-checks: `classifySendAction` → `FLAG_OFF` (detail names the missing flags), same busy rule as `conversation.send` → `TASK_BUSY`. Permission is the snapshot read itself (owner + membership) and is checked again by the send's `ownedSession`. `session.service.snapshot` appends them only with `FEATURE_AI_NATIVE_CONTEXT_V1` on, and they join the ETag facts. Zod enum + OpenAPI `ActionId`. FE: `screenSendAction` (02 write → analysis, 03 refine → authoring, 04 verify → experiment) + `offeredSendAction` (listed **and** enabled). The store passes `sendAction` and the dispatcher puts `action_id` on the request; otherwise no `action_id` (CHAT) | s11-b2 "BR-114" (4), FE `s11B2SendAction` (6), contract spec ActionId | FAIL→PASS |
| F14-02 | `checkToolCall(call, mode, taskKind?)`: the gateway always names the kind and gets typed `TOOL_NOT_IN_TASK_KIND` (an unknown kind is refused for a kind-scoped tool). `checkToolFlags`: typed `TOOL_NOT_ENABLED` when config is bound (`AgentGateway` 7th optional ctor arg `CONTROL_API_CONFIG`). `AgentGateway.gate` runs membership → kind/schema → recorded subset → flags, then egress, on **every** path; a retry's reuse of an earlier receipt now passes the same gate (before, reuse skipped every check except egress). Revocation (A: §7.3): a lost membership refuses a new tool (`MEMBERSHIP_REVOKED`, nothing dispatched). Without provider hooks it also cancels the model turn by POLICY before start / recover / continuation / resume / tool-result submission (`memberOrCancel`, the DX-239 c rule) | s11-b2 "F14-02" (7) | FAIL→PASS |
| F14-03 | `message.service.send`: the `AI_NATIVE_SEND_ACTION_NOT_ENABLED` refusal moved after `ownedSession` + `priorReceipt`. A replay after the flags turned off returns the original receipt (`replayed: true`); a new send is still refused 409 with nothing written. Side effect: a refused kind on a foreign session is now the neutral 404 first | s11-b2 "F14-03" (2: ANALYSIS off, CONTEXT_V1 off) | FAIL→PASS |
| F6-06 / BR-41 | `toolsForConfig(mode, flags, kind?)`: the ANX-01 compile drops the four analysis tools while the config says `FEATURE_AI_NATIVE_ANALYSIS="false"`. With the flag on, or not named, the list is `toolsForMode` byte for byte. The planner (`toolsForTask`) drops the same tools. The materializer reconstructs the analysis-off plan (`anx01ToolCandidates`). A call is still refused typed (gateway `TOOL_NOT_ENABLED`, then the executor) | s11-b2 "F6-06" (2), flag-off row 2 | FAIL→PASS |
| F7-07 / BR-58 | 502 status, Import 502 → 502 and FE `BAD_GATEWAY` were already closed by S9-F12 (pinned, unchanged). New: on the tool path an untyped `AiNativeError` 502 / 503 thrown by an executor keeps its code (FAILED `<code>`, its fixed sentence) instead of `TOOL_EXECUTION_FAILED` (`upstreamFailure` in the gateway catch). No sample references 502, so none changed | s11-b2 "F7-07" (2) | FAIL→PASS |
| Audit A: §7.3 | the path table below. Fixed in AN/gateway: reuse gate, task kind on v0, flag gate, membership on tools and on the non-provider start / resume / continuation / submission. Not fixed here: cutoff (B4, BR-112) | listed per path | see table |

## Execution paths audited (AN/gateway + message service), with tests

| path | actor / workspace | capability checks | cutoff | budget | egress | revocation | tests |
|---|---|---|---|---|---|---|---|
| send / retry / reply / control (`message.service`) | `ownedSession` (owner + membership, write tx) | send: send-kind flags after the replay (F14-03), `TASK_BUSY`, revision CAS; retry: retryable states; reply: CONTEXT_ONLY / one-analysis approval | none (BR-112 → B4) | none here | n/a (no bridge call in the request) | membership in `ownedSession` | send-action, s11-b2 F14-03, gateway spec |
| turn start (`start` → `selectProfile` / `prepareProvider START`) | session row (owner, workspace), never args | `modelMayInvoke(CHAT, mode)` | none | none at the gateway | provider: selection/binding/egress | **new:** non-provider path cancels on lost membership (POLICY) | s11-b2 "revocation before the turn starts" |
| recover / continuation / stream-lost resume | same | `CONTEXT_ONLY` on continuation | none | none | provider CONTINUE | provider re-check (S8); **new:** non-provider `memberOrCancel` | s11-b2 mid-turn row (submission), provider spec |
| tool call, fresh (`onToolCall`) | session owner + workspace into the executor | **one gate:** membership → catalog / mode matrix / tool modes / **task kind (v0 incl.)** / strict schema → recorded subset → **flags (config bound)** → egress; executor pin gate | none | executor level: analysis allowance + governor (`analysis.service`), review budget (`reviews.service`), run budget (experiments) | provider `checkTool` | **new:** `MEMBERSHIP_REVOKED` DENIED, nothing dispatched | s11-b2 F14-02 rows, context spec BR-41, provider spec |
| tool call, retry reuse (`reuseToolResult`) | same | **new:** the same gate (before: egress only) | none | n/a (nothing runs) | provider `checkTool` | **new:** gated | s11-b2 two reuse rows |
| same-attempt replay after resume (prior TOOL_RESULT) | n/a | already gated when written | — | — | submission re-checked | **new:** submission `memberOrCancel` | s11-b2 mid-turn row |
| tool results submission (`drive`) | — | — | — | — | provider CONTINUE | **new:** non-provider `memberOrCancel` | s11-b2 mid-turn row |
| Stop (`gateway.stop` via `control`) | `ownedSession` | user act only | — | — | cancel only, never a QuantBT run | — | gateway spec |

## Migrations
None. B2 had no migration number.

## Flags (DX-302: no new flag)
- Send-kind affordances: published only with `FEATURE_AI_NATIVE_CONTEXT_V1` on. Their enabled state reads the same flags as `classifySendAction` (CONTEXT_V1 + ANALYSIS / DRAFTS / EXPERIMENTS). Off or no config gives the S10 snapshot (body, ETag); see the flag-off row.
- ANX-01 catalog: changes only when `FEATURE_AI_NATIVE_ANALYSIS="false"` is in the config (the parsed config always has the key, default `"false"`). Harness wirings without the key keep the pinned list.
- Gateway flag gate: only when `CONTROL_API_CONFIG` is bound (the module binds it; old harnesses do not).

## Routes added (R2 ledger)
None. FE `r2Ledger.test.ts` passes unchanged.

## Decisions
- DX-S11-B2-1: send kinds are three new `ActionId` values on the existing affordance shape (no new field). They are published only with context v1, the only compile that has kind packs and subsets. An absent affordance means "not offered", so the FE sends no `action_id`.
- DX-S11-B2-2: the FE kind comes from the screen route (02 / 03 / 04), never from text. It is carried only when the affordance is listed **and** enabled. It is matched as a string, so the current generated `ActionId` type (not regenerated yet) compiles before and after the lead's regen.
- DX-S11-B2-3: new tool failure codes (free strings on `tool.call.completed.failure_code`, not `AiNativeErrorCode`): `TOOL_NOT_IN_TASK_KIND`, `TOOL_NOT_ENABLED`, `MEMBERSHIP_REVOKED`. No new HTTP error code.
- DX-S11-B2-4: the kind check runs only when the caller names the kind (3-arg `checkToolCall`). The two-argument ANX-01 callers and tests are unchanged.
- DX-S11-B2-5: F6-06 removes exactly the four analysis tools (the item's scope). Other flagged families stay in the ANX-01 list and are refused at the gateway (`TOOL_NOT_ENABLED`) and by their executors.
- DX-S11-B2-6: revocation without a provider follows DX-239 c: cancel the model turn by POLICY (reason `MEMBERSHIP_REVOKED`) rather than keep streaming with refused tools.

## Proposal blocks
None. No item needed a protected producer change.

## Verification (Mac, Node from the repo)
- control-api: `npm run build` exit 0; `npx tsc --noEmit -p tsconfig.build.json` exit 0; `npx vitest run test/ai-native`: 39 files passed and 18 skipped, 865 passed / 101 skipped / 1 todo (baseline 38 + 18 skipped files, 846 / 101 / 1).
- frontend: `npx tsc -b`: 0 errors in ai-native. 22 errors elsewhere, all in `src/research/**` (TS1149 / TS1261 casing `DataDeclaration.ts` vs `dataDeclaration.ts` on a case-insensitive FS, plus their follow-ons). These are protected, untouched baseline files. `npx vitest run src/features/ai-native src/execution/r2Ledger.test.ts src/execution/disabledReason.test.ts src/styles/tokens.test.ts` ×2: 33 files, 554 / 554 both runs.
- contracts: `npm test`: 77 files, 1147 passed.
- DB lane: NOT_RUN (no `TEST_DATABASE_URL`; owner lead, server). The new membership read runs at turn start, before submissions and on every tool call. The DB specs that drain turns (`profile`, `provider`, `usage-v2`) seed `workspace_members` and create sessions through the service.

## Leftovers (owner)
- Lead: regenerate `generated/ai-native-session.d.ts` and the contracts snapshot from the patched openapi. Write the amendment lines (BR-114, F14-02, F14-03, F6-06 / BR-41, F7-07 / BR-58) in `INTEGRATION_GAPS.md` / `F6_TODO` / `F7_TODO` / `F14_TODO`.
- T (B4): `memory/reviews.service.ts:137` ANX-01 REVIEW fallback `toolsForMode(session.mode, "REVIEW")` is not config-filtered. Executing those tools is gated by the gateway (`TOOL_NOT_ENABLED` / `TOOL_NOT_IN_TASK_KIND`). For full catalog parity switch it to `toolsForConfig(session.mode, config, "REVIEW")`.
- T (B4, BR-112): cutoff refusal at the gateway is not part of B2.
- T (later): no per-attempt budget at the gateway. Budgets live in the services (analysis allowance / governor, review, run budget).

## Discrepancies
1. BR-58 / F7-07 were already CLOSED by S9-F12 (amendment at `INTEGRATION_GAPS.md:1445`, `ai-native.error.ts:18`, `authoring.logic.ts:292`, FE `aiNativeRefusal.ts:640`), while `F7_TODO.md:13` still says OPEN. B2 pinned them and closed the remaining tool-path gap only.
2. `provider/materialize/render.ts` is outside the brief's file list. Without the one-line candidate hunk the materializer refuses every ANX-01 plan compiled with analysis off ("tool catalog block mismatch"). The hunk is marked `S11-B2 (F6-06)`, guard class `editable`.
3. The brief says the analysis tools are absent "while ANALYSIS is off". Executors read an absent key as off, but the ANX-01 filter acts only on an explicit `"false"`. Production config always has the key, so the result is the same there. The choice keeps every unit/DB wiring that omits the key byte-identical to 5939a3a5 (DB specs cannot run here).
4. `F14_TODO.md` lists F14-02 as `B (codex)`; `S11_REMAP.md` re-homes it to S11-B2 (A: §6.2), so it was implemented here.

## Lead audit (2026-10-25)
- Accepted. Read the gateway / message-service / materializer diffs: the gate now precedes receipt reuse (reuse of a refused call is impossible), task kind on v0 is enforced, flags gate is config-bound and optional, membership is read live per tool call (one extra system read per call, accepted). The `render.ts` hunk is required by F6-06 and accepted as an in-scope edit.
- Merged into `../sandbox3` by `../s11merge.py` (14 paths, 0 conflicts). DB lane on the server after the wave-1 merge; d.ts + snapshot regenerated by the lead. F7-07 closure is recorded against S9-F12 plus this tool-path fix.
