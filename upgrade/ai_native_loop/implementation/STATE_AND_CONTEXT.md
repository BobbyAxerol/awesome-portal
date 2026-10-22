# STATE_AND_CONTEXT · AI Native Loop state axes, snapshot, invalidation, context and memory, ANX-01 as implemented

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · 2026-10-19 · the V11 §16.2 document `STATE_AND_CONTEXT.md`. It maps the normative rules of PACK `docs/01_IA_AND_WIRING.md` §16.4, §17, §19 and V11 §12.11 onto the ANX-01 code in the sandbox. Nothing here was run against a server; every runtime statement is about code and unit tests in the sandbox only.

Normative rules live in the pack and in `API_AND_TOOL.md`; this file only says where each rule is produced and consumed in code, and what ANX-01 leaves out. It does not restate the state machines.

Locator legend. `SB` = sandbox worktree of `origin/docs/research-loop-plan` `d3d99f26` plus the uncommitted ANX-01 files. Aliases used in the tables:

| Alias | Expands to |
|---|---|
| `SB:BE/` | `SB:apps/control-api/src/ai-native/` |
| `SB:MIG` | `SB:apps/control-api/migrations/1723680000145_ai-native-session-v1.sql` (named `1723680000100_…` until 2026-10-23; renamed to 145/146/147 on 2026-10-23, DX-87) |
| `SB:FE/` | `SB:apps/portal/frontend/src/features/ai-native/` |
| `SB:BT/` | `SB:apps/control-api/test/` |
| `SB:FT/` | `SB:apps/portal/frontend/src/features/ai-native/__tests__/` |
| `PACK:` | `upgrade/ai_native_loop/hifi/` |

## 1. Nine state axes (PACK:docs/01_IA_AND_WIRING.md §17.1)

The contract pins eight of the nine axes to a literal in ANX-01; only Task varies. Pinning is a schema rule, so a producer bug that sends another value fails validation instead of painting a guessed state.

| Axis | Values in the pack | ANX-01 producer | Values ANX-01 can emit | Contract pin | Frontend consumer | Shown on |
|---|---|---|---|---|---|---|
| Task | `IDLE` `RUNNING` `WAITING_INPUT` `WAITING_APPROVAL` `WAITING_RESOURCE` `PAUSED` `STOPPED` `COMPLETED` `FAILED` | latest task row → `SB:BE/projection.ts:185`; `IDLE` only when the session has no task | `IDLE` `RUNNING` `WAITING_INPUT` `COMPLETED` `FAILED` `STOPPED` | enum `SB:BE/session.contract.ts:63`, axis `SB:BE/session.contract.ts:316`; DB check `SB:MIG:60` | `taskChip` `SB:FE/state/axes.ts:87`; unknown value kept raw `SB:FE/state/axes.ts:91-97` | 01 header and Activity `SB:FE/screens/StartResearch.tsx:119-120`; 00 Resume row `SB:FE/screens/LoopMap.tsx:229-232` |
| Approval effective | `NONE` `VALID` `EXPIRED` `REVOKED` `SCOPE_MISMATCH` `AUTH_REQUIRED` | literal `SB:BE/projection.ts:186` | `NONE` | `z.literal("NONE")` `SB:BE/session.contract.ts:317` | chip `SB:FE/state/axes.ts:118` | 01 axes row |
| Plan | `DRAFT` `INCOMPLETE` `READY_TO_APPROVE` `SUPERSEDED` `CLOSED` | `null` `SB:BE/projection.ts:187` | none | `z.null()` `SB:BE/session.contract.ts:318` | typed absence `NO_PLAN` `SB:FE/state/axes.ts:104` | not on 01 `SB:FE/state/axes.ts:130` |
| Node | nine node values | `null` `SB:BE/projection.ts:188` | none | `z.null()` `SB:BE/session.contract.ts:319` | `NO_NODE` `SB:FE/state/axes.ts:105` | not on 01 |
| Run state | Research schema, never re-mapped | `null` `SB:BE/projection.ts:189` | none | `z.null()` `SB:BE/session.contract.ts:320` | `UNBOUND` `SB:FE/state/axes.ts:106` | not on 01 |
| Evidence readiness | `UNBOUND` `PENDING` `AVAILABLE` `PARTIAL` `UNAVAILABLE_IN_LANE` `SOURCE_CONFLICT` | literal `SB:BE/projection.ts:190` | `UNBOUND` | `z.literal("UNBOUND")` `SB:BE/session.contract.ts:321` | chip, `absent` true `SB:FE/state/axes.ts:122` | 01 axes row |
| Review | `NOT_REQUESTED` `WAITING_EVIDENCE` `GENERATING` `READY` `FAILED_PROVIDER` `STALE` | literal `SB:BE/projection.ts:191` | `NOT_REQUESTED` | `SB:BE/session.contract.ts:322` | chip `SB:FE/state/axes.ts:123` | 01 axes row |
| Proposal | `PROPOSED` `ACCEPTED` `REJECTED` `STALE` `SUPERSEDED` | `null` `SB:BE/projection.ts:192` | none | `z.null()` `SB:BE/session.contract.ts:323` | `NO_PROPOSAL` `SB:FE/state/axes.ts:107` | not on 01 in ANX-01 |
| Draft validation | `NOT_CHECKED` `CHECKING` `PASS` `FAIL` `STALE` | literal `SB:BE/projection.ts:193` | `NOT_CHECKED` | `SB:BE/session.contract.ts:324` | chip `SB:FE/state/axes.ts:125` | 01 axes row |

Rules kept and where they are tested:

| Rule | Source | Code | Test |
|---|---|---|---|
| nine chips, never one merged enum | PACK:docs/01_IA_AND_WIRING.md §17.1 | `SB:FE/state/axes.ts:111-127` | `SB:FT/axes.test.ts:24` |
| `null` axis → typed absence, never `0` `-` `N/A` | V11 §8.4; PACK:docs/01_IA_AND_WIRING.md §17.1 | `SB:FE/state/axes.ts:112-115` | `SB:FT/axes.test.ts:40` |
| unknown enum value kept raw `· not supported by this client` | PACK:docs/01_IA_AND_WIRING.md §16.8 | `SB:FE/state/axes.ts:83-85` | `SB:FT/axes.test.ts:55` |
| 01 shows no plan, node or run axis | PACK:docs/screens/01_start_research.md §4 | `SB:FE/state/axes.ts:130` | `SB:FT/axes.test.ts:61` |
| header chip = last Activity row, one axis per label | PACK:docs/01_IA_AND_WIRING.md §17.5 | `SB:FE/state/axes.ts:281-287` | `SB:FT/axes.test.ts:73`, `SB:FT/axes.test.ts:81` |
| the server pins eight axes | API_AND_TOOL §4 | `SB:BE/session.contract.ts:314-325` | `SB:BT/ai-native-session.contract.spec.ts:306` |

### 1.1 Task axis transitions produced in ANX-01

| From → to | Trigger | Event | Code |
|---|---|---|---|
| none → `RUNNING` | `aiNativeMessageSendV1` creates task, USER turn, AGENT turn, attempt 1 | `turn.accepted`, then gateway events | `SB:BE/message.service.ts:115-131`, `SB:BE/message.service.ts:195-200` |
| `RUNNING` → `WAITING_INPUT` | bridge interaction persisted | `task.state_changed` reason `AWAITING_USER_ANSWER` | `SB:BE/gateway/agent-gateway.ts:651` |
| `WAITING_INPUT` → `RUNNING` | `aiNativeInteractionReplyV1` | `interaction.answered` | `SB:BE/message.service.ts:439` |
| `RUNNING` → `COMPLETED` | terminal `turn.completed` | `task.state_changed` | `SB:BE/gateway/agent-gateway.ts:660` |
| `RUNNING` → `FAILED` | terminal `turn.failed` | reason `PROVIDER_<code>` | `SB:BE/gateway/agent-gateway.ts:704` |
| any controllable → `STOPPED` | `aiNativeTaskControlV1` `STOP`; in-band cancel | `turn.cancelled`, reason `USER_STOP` | `SB:BE/message.service.ts:365`, `SB:BE/gateway/agent-gateway.ts:723` |
| `WAITING_INPUT` → `STOPPED` | a new message supersedes the open question | reason `SUPERSEDED_BY_NEW_MESSAGE` | `SB:BE/message.service.ts:107-108`, `SB:BE/message.service.ts:484` |
| `FAILED` or `STOPPED` → `RUNNING` | `aiNativeTurnRetryV1`, attempt n+1 of the same agent turn | `task.state_changed` reason `USER_RETRY` | `SB:BE/message.service.ts:304` |
| a `STOPPED` task never moves again except by retry | gateway guard | none | `SB:BE/gateway/agent-gateway.ts:727-737` |

`WAITING_APPROVAL`, `WAITING_RESOURCE` and `PAUSED` are never produced in ANX-01; `PAUSE` answers `applied: false` with `PAUSE_NO_DISPATCH_IN_SCOPE` `SB:BE/message.service.ts:61-66`. They stay in the enum because the busy rule already names them `SB:BE/message.service.ts:54`, `SB:BE/gateway/policy.ts:142`.

## 2. SessionSnapshot read model: API_AND_TOOL §4 vs `projection.ts`

One projection per `session_id + view_context_id`, built in one read transaction from persisted facts `SB:BE/session.service.ts:158-181`, `SB:BE/projection.ts:154-214`. It is not a second authority `SB:BE/projection.ts:1-9`.

| §4 field | Implemented as | Locator | Note |
|---|---|---|---|
| `schema_version` | literal `ai_native.session_snapshot.v1` | `SB:BE/projection.ts:164` | |
| `session_id`, `workspace_id` | session row | `SB:BE/projection.ts:165`, `SB:BE/projection.ts:171` | read only after owner + membership check `SB:BE/commands.ts:69-75` |
| `view_context_id` | echoed, nullable | `SB:BE/projection.ts:166`; `SB:BE/session.contract.ts:341` | the browser mints one per mounted module `SB:FE/state/WorkspaceStore.tsx:103` |
| `snapshot_revision` | `sessions.snapshot_revision` | `SB:BE/projection.ts:167` | +1 on every event append `SB:BE/session.repository.ts:293-296` |
| `event_cursor` | max event sequence | `SB:BE/projection.ts:168` | |
| `server_time_utc_ms` | clock at read | `SB:BE/projection.ts:169` | not part of the ETag, so a `304` keeps the earlier value · SC-07 |
| `observed_at_utc_ms` | `sessions.updated_at` | `SB:BE/projection.ts:170` | moves with every event append, so it means last persisted fact |
| `context.revision`, `context.manifest`, `context.pinned_refs` | current `session_context` row | `SB:BE/projection.ts:172-176` | ten components always present `SB:BT/ai-native-session.contract.spec.ts:316` |
| `selected.task_id`, `selected.turn_id` | latest task, its AGENT turn | `SB:BE/projection.ts:177-179` | |
| `selected.run_ref`, `lane`, `revision` | always `null` | `SB:BE/projection.ts:180-182` | ANX-05 |
| `axes` | §1 | `SB:BE/projection.ts:184-194` | |
| `counts.turns`, `tasks_active`, `interactions_awaiting` | store tallies | `SB:BE/projection.ts:195-199` | printed verbatim `SB:FE/state/axes.ts:400-402` |
| `available_actions[]` | policy table, five ANX-01 actions | `SB:BE/projection.ts:200-205`, `SB:BE/gateway/policy.ts:155-225` | `NONE` exactly when enabled `SB:BE/session.contract.ts:300-304` |
| `pending_attention[]` | `INTERACTION` per awaiting card, `PROVIDER_FAILED` on a failed last attempt, `STOPPED` on a stopped task; cap 32 | `SB:BE/projection.ts:157-161`, `SB:BE/projection.ts:206` | |
| `artifact_refs` | always `[]` | `SB:BE/projection.ts:207` | ANX-03 onward |
| `usage_summary` | `aggregateUsage` over the session's receipts | `SB:BE/projection.ts:162`, `SB:BE/projection.ts:208-212`, `SB:BE/usage/usage-consumer.ts:89` | `null` counters stay `null` `SB:FE/state/axes.ts:360-366` |

Read path and freshness:

| Item | Code |
|---|---|
| ETag `snap` over `session_id`, `snapshot_revision`, `event_cursor`, `view_context_id`, actor | `SB:BE/session.service.ts:179` |
| `private, no-cache` + `If-None-Match` through `sendTagged`, which reuses the research `ifNoneMatchWeakly`; the list read uses research `sendRevalidatable` | `SB:BE/session.controller.ts:81-86`, `SB:BE/session.controller.ts:118-125`, `SB:BE/session.controller.ts:106` |
| browser key `["ai-native", actor, workspace, "snapshot", sessionId, viewContextId]` | `SB:FE/api/queryKeys.ts:41-42` |
| browser revalidation, `304` keeps the held copy | `SB:FE/state/WorkspaceStore.tsx:119-135` |
| one snapshot feeds header, conversation cards, Activity and Context | `SB:FE/state/WorkspaceStore.tsx:1-22`, `SB:FE/screens/StartResearch.tsx:119-126` |

## 3. Invalidation (PACK:docs/01_IA_AND_WIRING.md §17.4, V11 §12.11)

### 3.1 The pack table mapped to ANX-01

| Change | Pack: becomes stale | ANX-01 mechanism | Event | Browser reaction | Status | Locators |
|---|---|---|---|---|---|---|
| source bytes | validation, preview, proposals on the old base | no source or draft in ANX-01; `source` component is bound only by an opaque pin | none | none | NOT_IN_ANX01 · ANX-04 | `SB:BE/context/manifest.ts:45-47` |
| pins / data / window | preview, comparability, unapproved plan | `context.update` writes a new immutable `session_context` revision under CAS; stale `expected_revision` → `409 AI_NATIVE_REVISION_CONFLICT`; a send on an old revision is refused; the running task keeps its binding; the stable prefix changes because the reference block digests manifest + pins + mode | `context.updated` with `changed_components` | refetch snapshot; Activity row `context updated`; dispatcher fence drops answers for an older revision | IMPLEMENTED for pins and mode; preview, comparability, plan NOT_IN_ANX01 | `SB:BE/session.service.ts:183-231`, `SB:BE/message.service.ts:97-99`, `SB:BE/message.service.ts:121-126`, `SB:BE/context/compiler.ts:89-90`, `SB:BE/context/compiler.ts:121-129`, `SB:FE/state/ConversationStore.tsx:52-61`, `SB:FE/state/ConversationStore.tsx:208`, `SB:FE/state/axes.ts:257-263`, `SB:FE/api/actionDispatcher.ts:208-215`; tests `SB:BT/ai-native-gateway.spec.ts:649`, `SB:FT/actionDispatcher.test.ts:140` |
| runtime / recipe / cost | plan execution digest, validation | no runtime component bound; an instruction pack or tool catalog change changes the `TRUSTED_POLICY` or `TRUSTED_RUNTIME_REFERENCE` digest and so the prefix fingerprint of the next attempt | none | none | PARTIAL · fingerprint only | `SB:BE/context/compiler.ts:94-110`, `SB:BE/context/compiler.ts:142-143`; test `SB:BT/ai-native-gateway.spec.ts:588` |
| colour / width / pane only | chart scene revision | reader preference in `localStorage`; no request, no context revision | none | re-render only | IMPLEMENTED · no server effect by design | `SB:FE/state/ViewStateStore.tsx:1-12`, `SB:FE/state/ViewStateStore.tsx:77-85` |
| grant revoked / expired | dispatch not started | approval axis is literal `NONE`; no grant exists | none | none | NOT_IN_ANX01 · ANX-05 | `SB:BE/session.contract.ts:317` |
| evidence lane / revision | finding bound to another lane | evidence axis is literal `UNBOUND` | none | none | NOT_IN_ANX01 · ANX-02 / ANX-05 | `SB:BE/session.contract.ts:321` |
| ACL revoked | new reads, model context, exports | every read and write re-checks owner + workspace membership → neutral `404`; `auth.expired` closes the stream for good; every browser key carries actor and workspace | none · `auth.expired` frame | stream closed, sign-in path | PARTIAL · no push invalidation when membership is revoked mid-session; the next read refuses | `SB:BE/commands.ts:69-75`, `SB:FE/api/eventStream.ts:23-24`, `SB:FE/api/queryKeys.ts:27-32`; tests `SB:BT/ai-native-gateway.spec.ts:614`, `SB:FT/queryKeys.test.ts:11` |

### 3.2 Extra invalidations V11 §12.11 names

| Change | ANX-01 behaviour | Locators |
|---|---|---|
| Ask ↔ Build mode | `context.update` with `mode` changes the `intent` component digest → new revision, `context.updated` lists `intent`; the next task binds the new mode | `SB:BE/context/manifest.ts:80-85`, `SB:BE/session.service.ts:195-197` |
| user or workspace switch | browser keys change with actor and workspace; view and draft storage keys carry the actor; selection is cleared on session change | `SB:FE/api/queryKeys.ts:1-17`, `SB:FE/state/ViewStateStore.tsx:46-48`, `SB:FE/state/ConversationStore.tsx:63-65`, `SB:FE/state/WorkspaceStore.tsx:110-117` |
| unresolved tool call at retry | the TOOL_RESULT checkpoint of an earlier attempt is reused, keeps `tool_call_id` and `operation_receipt_ref`, never re-run | `SB:BE/gateway/agent-gateway.ts:431`, `SB:BE/gateway/agent-gateway.ts:561-564`; test `SB:BT/ai-native-gateway.spec.ts:706` |
| archived session | send refused `409 AI_NATIVE_REVISION_CONFLICT` | `SB:BE/message.service.ts:94-96` |
| response for an old context arrives late | dispatcher compares the revision the action was offered at with the current one and returns `applied: false` | `SB:FE/api/actionDispatcher.ts:22-25`, `SB:FE/api/actionDispatcher.ts:208-215` |

### 3.3 Events that make the browser read the snapshot again

| Event type | Refetch snapshot | Activity row | Locator |
|---|---|---|---|
| `turn.completed`, `turn.failed`, `turn.cancelled`, `task.state_changed`, `context.updated`, `interaction.requested`, `interaction.answered`, `snapshot.invalidated` | yes | yes, except `snapshot.invalidated` | `SB:FE/state/ConversationStore.tsx:52-61`, `SB:FE/state/axes.ts:196-270` |
| `turn.accepted`, `text.delta`, `usage.updated` | no | no · conversation and Context row | `SB:FE/state/axes.ts:264-268` |
| `turn.started`, `tool.call.requested`, `tool.call.completed` | no | yes | `SB:FE/state/axes.ts:199-219` |
| stream hole or `ai_native.gap` | snapshot + Activity after the cursor, then reopen; never a replayed command | n/a | `SB:FE/state/ConversationStore.tsx:211-226`, `SB:FE/api/eventStream.ts:14-19`, `SB:FE/api/eventStream.ts:97` |

`snapshot.invalidated` is in the contract `SB:BE/session.contract.ts:160`, `SB:BE/session.contract.ts:698-701`, the DB check `SB:MIG:118` and the browser handler, but no ANX-01 producer emits it: a grep over `SB:BE/` finds no writer. Snapshot freshness rests on the `snapshot_revision` bump per append and on the refetch list above. See SC-01.

## 4. ContextManifest and the context compiler

### 4.1 Ten components (PACK:docs/01_IA_AND_WIRING.md §16.4) → `context/manifest.ts`

Every component always carries `{state, ref, digest, summary}`; states `UNBOUND` `BOUND` `STALE` `DENIED` `SB:BE/session.contract.ts:103`, `SB:BE/session.contract.ts:203-208`. ANX-01 produces only `UNBOUND` and `BOUND`. A pin binds its component with the opaque ref and a digest, never resolved against Research `SB:BE/context/manifest.ts:6-9`.

| Component | Pack content | ANX-01 binding | Ref / digest | Browser row | Locator |
|---|---|---|---|---|---|
| actor | actor, workspace, permission / egress policy version | always `BOUND` from the Portal session | `workspace:<id>` · sha256 of workspace + actor | `actor` | `SB:BE/context/manifest.ts:74-79` |
| intent | session, task question, Ask / Build | always `BOUND` from mode | `mode:ask` or `mode:build` · sha256 of mode | `intent` | `SB:BE/context/manifest.ts:80-85` |
| source | draft revision or registered version | pins `ALPHA`, `ALPHA_VERSION`, `DRAFT` | first ref · sha256 of the group | `source` | `SB:BE/context/manifest.ts:45-47`, `SB:BE/context/manifest.ts:92-106` |
| data | dataset, snapshot, instrument, clock, range | pins `DATASET`, `SYMBOL`, `CLOCK`, `RANGE` per DX-32 | first ref · sha256 of the group · summary `n refs pinned, not resolved yet` | `data`, selected-work chip | `SB:BE/context/manifest.ts:38-41`, `SB:FE/state/WorkspaceStore.tsx:81-88`, `SB:FE/state/axes.ts:310-316` |
| runtime | engine, schema, loader, route, recipe | never bound | `UNBOUND` | `runtime` | `SB:BE/context/manifest.ts:51`, `SB:BE/context/manifest.ts:72-73` |
| parameter | declared space, pins, sizing | never bound | `UNBOUND` | `parameter` | same |
| evaluation | protocol, window, cutoff, exposure | never bound | `UNBOUND` | `evaluation` | same |
| evidence | run / lane / revision refs | pins `RUN`, `EVIDENCE`, `ARTIFACT` | first ref · sha256 | `evidence` | `SB:BE/context/manifest.ts:42-44` |
| ui | selected series / bar / range | pin `UI_SELECTION` | first ref · sha256 | `ui` | `SB:BE/context/manifest.ts:48` |
| instruction | policy / skill pack / provider config + digests | always `BOUND` to `core-policy:0.1.0` | ref `core-policy:0.1.0` · digest of the pack text | `instruction` and Context `model` row | `SB:BE/context/manifest.ts:23-35`, `SB:BE/context/manifest.ts:86-91` |

Storage: one immutable row per revision, primary key `(session_id, context_revision)`, `context_manifest_ref` unique `SB:MIG:43-53`; pins normalised, deduplicated and sorted so digests are order-free `SB:BE/context/manifest.ts:64-69`; at most 32 pins `SB:BE/session.service.ts:194`. A task copies `{context_revision, context_manifest_id, mode, pinned_refs}` at creation and never follows a later patch `SB:BE/message.service.ts:121-126`, `SB:MIG:63-64`. The browser renders all ten rows with a typed reason for `UNBOUND` `SB:FE/state/axes.ts:325-357`; test `SB:FT/axes.test.ts:94`.

### 4.2 Context compiler v0 → `context/compiler.ts`

Called once per send inside the send transaction, result stored on the attempt `SB:BE/message.service.ts:157-188`; a retry reuses the stored plan and fingerprint unchanged `SB:BE/message.service.ts:298-300`.

| Order | Block kind | Stability | ref | Digest input | In prefix fingerprint | Sensitivity | Locator |
|---|---|---|---|---|---|---|---|
| 1 | `TRUSTED_POLICY` | `VERSIONED` | `core-policy:0.1.0` | pack content digest | yes | `PUBLIC_IN_WORKSPACE` | `SB:BE/context/compiler.ts:95-102` |
| 2 | `TRUSTED_RUNTIME_REFERENCE` | `VERSIONED` | `tool_catalog:anx01` | canonical JSON of the mode's tools, sorted by name | yes | `PUBLIC_IN_WORKSPACE` | `SB:BE/context/compiler.ts:87-88`, `SB:BE/context/compiler.ts:103-110` |
| 3…n | `APPROVED_SKILL` | `VERSIONED` | skill ref | skill digest | yes | `PUBLIC_IN_WORKSPACE` | `SB:BE/context/compiler.ts:111-120` · no skill passed in ANX-01 |
| next | `UNTRUSTED_REFERENCE_DATA` | `PINNED_REVISION` | `context_manifest:r<revision>` | canonical JSON of manifest + pinned refs + mode | yes | `WORKSPACE_PRIVATE` | `SB:BE/context/compiler.ts:89-90`, `SB:BE/context/compiler.ts:121-129` |
| last | `CURRENT_TASK_DATA` | `DYNAMIC` | `current_task` | retained turns + current message | no | `USER_PRIVATE` | `SB:BE/context/compiler.ts:91-92`, `SB:BE/context/compiler.ts:130-138` |

| Property | Value | Locator |
|---|---|---|
| order guard | `assertStableFirst` throws on any other order | `SB:BE/context/compiler.ts:140`, `SB:BE/context/compiler.ts:170-177` |
| `prefix_fingerprint` | sha256 of the stable blocks' digests joined by newline | `SB:BE/context/compiler.ts:142-143` |
| canonical JSON | sorted keys, no whitespace, `undefined` dropped | `SB:BE/context/canonical.ts:9-16` |
| token estimate | `ceil(chars/4)`, `estimate: true`, method `CHARS_DIV_4` | `SB:BE/context/compiler.ts:62-66`, `SB:BE/context/compiler.ts:71` |
| retained turns | newest first until 6 000 estimated tokens, at most 40, then oldest first | `SB:BE/context/compiler.ts:22-24`, `SB:BE/context/compiler.ts:76-85`; read 40 `SB:BE/message.service.ts:59` |
| plan fields | `prompt_layout_version ai_native.prompt_layout.v0`, `cache_policy_ref cache_policy:normal_workflow`, `reuse_intent NORMAL_WORKFLOW_ONLY`, `on_cache_unavailable CONTINUE_WITHIN_BUDGET` | `SB:BE/context/compiler.ts:21`, `SB:BE/context/compiler.ts:144-154` |
| persisted | `turn_attempts.prefix_fingerprint`, `turn_attempts.context_plan` ≤ 64 KiB | `SB:MIG:101-102` |

What never enters the stable prefix, each with its guard:

| Excluded | Why it cannot get in | Locator / test |
|---|---|---|
| the user's message and retained turns | only in `CURRENT_TASK_DATA`, `DYNAMIC`, filtered out of the fingerprint | `SB:BE/context/compiler.ts:73`, `SB:BE/context/compiler.ts:142`; `SB:BT/ai-native-gateway.spec.ts:588` |
| `now`, request id, attempt id, idempotency key | not an input of `compileContext` | `SB:BE/context/compiler.ts:44-57`, header `SB:BE/context/compiler.ts:10-13` |
| `context_manifest_ref` id and the revision number | carried as `ref`; only digests enter the fingerprint | `SB:BE/context/compiler.ts:122`, `SB:BE/context/compiler.ts:142` |
| provider cache knobs | the compiler reads none | header `SB:BE/context/compiler.ts:10-13` |
| tool output, raw provider payload | live only in checkpoints, never in a block | `SB:MIG:7-11` |

Determinism tests: same inputs give the same plan byte for byte `SB:BT/ai-native-gateway.spec.ts:577`; two sends on the same context give the same fingerprint `SB:BT/ai-native-gateway.spec.ts:601`.

## 5. Three memories (V11 §12.11)

| Memory | V11 §12.11 rule | What ANX-01 implements | Not in ANX-01 | Locators |
|---|---|---|---|---|
| Durable research memory | profile, decisions, observations; refs and digests, exact ids from the structured store | none of profile / decision / observation; the conversation itself is durable: sessions, turns, append-only events, interactions, checkpoints, usage receipts | profile, decision, observation, assessment stores · ANX-02, ANX-07 | `SB:MIG:23-53`, `SB:MIG:106-123`, `SB:MIG:229-236` |
| Current working set | keep near: current request, decision to answer, exact ids, open tool calls; keep far: long tables, logs, candles as refs; budget with output reserve; compaction at checkpoint | ContextManifest per revision with refs + digests; immutable task binding; retained turns by estimated budget; the context plan per attempt; checkpoints keep `tool_call_id` and the receipt so an open call is never turned into prose | output-token and tool-round reservation, a pre-send guard against the model limit, retrieval recall, compaction: checkpoint kind `COMPACTION` is accepted by the schema but nothing writes it · SC-05 | `SB:BE/context/manifest.ts:71-108`, `SB:BE/message.service.ts:121-126`, `SB:BE/context/compiler.ts:76-85`, `SB:BE/gateway/agent-gateway.ts:454-480`, `SB:MIG:151`, `SB:BE/session.store.ts:164` |
| Provider prompt cache | not the memory of the alpha; stable prefix; no stale prefix kept for hit rate | stable-first layout, `prefix_fingerprint`, cache policy fields on the plan; usage receipts keep `cache_read` and `cache_write` separately and never price | real provider cache, hit-rate denominator, pricing table · ANX-08 with BR-03 / BR-10 | `SB:BE/context/compiler.ts:142-154`, `SB:BE/usage/usage-consumer.ts:1-15` |

Working-set rules of V11 §12.11, one by one:

| Rule | ANX-01 | Locator |
|---|---|---|
| refs and digests instead of full artifacts per message | yes: pins are opaque refs, manifest stores digests | `SB:BE/context/manifest.ts:97-106` |
| exact ids / params from the structured store, not a model summary | yes: binding and manifest come from DB rows | `SB:BE/message.service.ts:112-126` |
| do not compact an unresolved tool call into prose | yes: checkpoints keep `tool_call_id`; retry reuses the receipt | `SB:BE/gateway/agent-gateway.ts:431`, `SB:BE/gateway/agent-gateway.ts:561-564` |
| token budget per real model profile, estimate flagged, guard before send | PARTIAL: chars/4 estimate flagged; retained-turn budget only; no per-profile limit or output reserve | `SB:BE/context/compiler.ts:22-24`, `SB:BE/context/compiler.ts:62-66` |
| near-limit order: dedupe, shrink, drop retrieval, then compaction at a checkpoint | NOT_IN_ANX01 | none |
| evidence pack keeps contradictions and unresolved issues | NOT_IN_ANX01 · no evidence pack | none |
| invalidation on source, alpha, workspace, user, policy, instruction, tool, engine, lane change | PARTIAL: see §3 | §3 |
| no arbitrary cap on visible history | yes: Activity read up to 20 pages of 200 events, `activityTruncated` shown when hit | `SB:FE/state/ConversationStore.tsx:48-49`, `SB:FE/state/ConversationStore.tsx:84-100` |

## 6. Frontend stores (PACK:docs/01_IA_AND_WIRING.md §19.1) → `features/ai-native`

| Pack store | ANX-01 file | Holds | Never holds, as checked in code | Locators |
|---|---|---|---|---|
| `ResearchWorkspaceStore` | `state/WorkspaceStore.tsx` | snapshot query, view context id, conflict notice, pre-session data selection, the dispatcher | run lifecycle, permission, a guessed state; workspace id comes only from server payloads | `SB:FE/state/WorkspaceStore.tsx:1-22`, `SB:FE/state/WorkspaceStore.tsx:90-188` |
| `ConversationStore` | `state/ConversationStore.tsx` + pure projection `state/conversation.ts` | turns, partial text from `text.delta`, Activity load then stream from its cursor, composer draft, mode for the next send, send / retry / control / reply | dispatch permission, approval validity, a turn status the server did not send | `SB:FE/state/ConversationStore.tsx:1-21`, `SB:FE/state/ConversationStore.tsx:134-230`, `SB:FE/state/conversation.ts:163`, `SB:FE/state/conversation.ts:337` |
| `ViewStateStore` | `state/ViewStateStore.tsx` | agent / dock / left tab, focus chat, three pane sizes | pin, mode, draft revision, selected run, anything a request is authorised by | `SB:FE/state/ViewStateStore.tsx:1-12`, `SB:FE/state/ViewStateStore.tsx:20-40` |
| `ActionDispatcher` | `api/actionDispatcher.ts` | five allowlisted action ids, double-click lock, idempotency key reuse on retry, context revision fence | actions built from model JSON; optimistic `APPROVED` `REGISTERED` `ADMITTED` `EVIDENCE_AVAILABLE` | `SB:FE/api/actionDispatcher.ts:1-28`, `SB:FE/api/actionDispatcher.ts:107-113`; `SB:FT/boundary.test.ts:61` |
| `EventStream` · API_AND_TOOL §9 | `api/eventStream.ts` | named SSE listeners, `after_seq` resume, duplicate drop, hole → gap, bounded backoff 1 s / 3 s / 10 s | a replayed command; native EventSource reconnect | `SB:FE/api/eventStream.ts:1-25`, `SB:FE/api/eventStream.ts:188` |
| client | `api/aiNativeClient.ts`, `api/aiNativeRefusal.ts`, `api/queryKeys.ts` | eleven named operations, ETag / `304`, refusal mapping, actor + workspace scoped keys | authority in browser storage | `SB:FE/api/aiNativeClient.ts:120-212`, `SB:FE/api/queryKeys.ts:27-53` |
| `NavigationResolver` | `routes.ts` | three allowlisted target keys built from `QUANTBT_ROOT` | a route built from a server or model string | `SB:FE/routes.ts:28-46` · key mismatch SC-03 |
| `ArtifactStore` | none | | | NOT_IN_ANX01 · ANX-02 / ANX-04 |
| `ExperimentStore` | none | | | NOT_IN_ANX01 · ANX-05 |
| `ChartAdapter` | none · chart column is a typed `UNBOUND` placeholder | | | NOT_IN_ANX01 · ANX-03 |

Provider nesting: `ViewStateProvider` → `WorkspaceProvider` → `ConversationProvider` → routes `/`, `start`, `s/:sessionId` `SB:FE/AiNativeModule.tsx:53-66`. The actor key is the Portal principal id `SB:FE/AiNativeModule.tsx:37-38`, `SB:FE/api/queryKeys.ts:61-63`. The session list read doubles as the flag probe: a `404 AI_NATIVE_NOT_ENABLED` renders one neutral panel `SB:FE/AiNativeModule.tsx:42-51`.

## 7. Where each state lives on reload (PACK:docs/01_IA_AND_WIRING.md §19.2)

| State | Pack says | Actual storage in ANX-01 | Key / table | On reload | Locators |
|---|---|---|---|---|---|
| session, task, turns, attempts, interactions, checkpoints, usage, receipts | backend | PostgreSQL schema `ai_native` | twelve tables | read again by identity: snapshot + Activity pages | `SB:MIG:20-226`, `SB:FE/state/ConversationStore.tsx:176-199` |
| user turn text | backend | `turn.accepted` event, DX-29 | `ai_native.events` | restored from the Activity read | `SB:BE/message.service.ts:194-200`; `SB:FT/conversation.test.ts:127` |
| partial provider stream | UI transient + checkpoint | in-memory projection; every `text.delta` is a persisted event | `ai_native.events` | partial text rebuilt from events; a failed attempt is retried as attempt n+1, never re-sent | `SB:FE/state/conversation.ts:180`, `SB:FT/conversation.test.ts:80`, `SB:FT/conversation.test.ts:147` |
| context pins and mode of the session | backend | `session_context` revision rows | `(session_id, context_revision)` | read in the snapshot | `SB:MIG:43-53` |
| data selection before the first Send | request input | React state in `WorkspaceStore`, sent as `initial_context` | none | lost on reload before Send; after Send it is backend context | `SB:FE/state/WorkspaceStore.tsx:105`, `SB:FE/state/WorkspaceStore.tsx:107-117` |
| Ask / Build choice for the next send | backend intent component | React state, default `ASK` | none | resets to `ASK`; not read back from `session.mode` or the `intent` component · SC-02 | `SB:FE/state/ConversationStore.tsx:152` |
| unsent composer | local per session / user, `Unsaved` | `sessionStorage` | `ai-native:draft:<actor>:<sessionId or new>` | restored in the same tab; marked `Unsaved` while non-empty | `SB:FE/state/ConversationStore.tsx:63-82`, `SB:FE/state/ConversationStore.tsx:390`; `SB:FT/screens.test.tsx:112` |
| tabs, pane sizes | local preference | `localStorage`, values validated and clamped | `ai-native:view:<actor>` | restored; focus chat is not persisted | `SB:FE/state/ViewStateStore.tsx:46-85`; `SB:FT/boundary.test.ts:56` |
| pending HTTP request | transient + server command receipt | dispatcher lock in memory; `ai_native.command_receipts` by `(workspace_id, idempotency_key)` | `SB:MIG:208` | a refused write keeps its key so a retry asks by identity; a reload starts a new key | `SB:FE/api/actionDispatcher.ts:16-21`; `SB:FT/actionDispatcher.test.ts:157` |
| shared / resumable view context | small backend metadata | `view_context_id` minted per mount, echoed by the snapshot, not stored | none | a new id per mount | `SB:FE/state/WorkspaceStore.tsx:102-103` |

## 8. Discrepancies and open items

| Id | Finding | Locator | Proposed handling |
|---|---|---|---|
| SC-01 | `snapshot.invalidated` is defined, stored-type-checked and consumed but never produced | `SB:BE/session.contract.ts:160`; no writer under `SB:BE/` | [ĐỀ XUẤT] keep as reserved in ANX-01 docs, or emit it when a projection changes without a domain event; decide before ANX-02 |
| SC-02 | the Ask / Build toggle is browser state that resets to `ASK` on reload while the session and the `intent` component keep the last mode | `SB:FE/state/ConversationStore.tsx:152`, `SB:BE/context/manifest.ts:80-85` | [ĐỀ XUẤT] initialise the toggle from `snapshot.context.manifest.intent` |
| SC-03 | the `navigation.resolve` affordance names target key `loop_map`, the browser allowlist knows `ai_native_loop`, `ai_native_start`, `ai_native_session`; a dispatch of the server target would be rejected | `SB:BE/gateway/policy.ts:222`, `SB:FE/routes.ts:33-37` | latent, no screen dispatches it yet; align one vocabulary in the openapi |
| SC-04 | `STALE` and `DENIED` component states are never produced; the browser shows `DENIED` as absent | `SB:BE/session.contract.ts:103`, `SB:FE/state/axes.ts:353` | expected until resolution against Research exists · ANX-02 |
| SC-05 | `COMPACTION` checkpoint kind and an output reserve are absent from the compiler | `SB:MIG:151`, `SB:BE/context/compiler.ts:22-24` | ANX-07 long-context item |
| SC-06 | `aiNativeUsageGetV1` has a client call but no screen uses it; the Context `model` row reads `snapshot.usage_summary` | `SB:FE/api/aiNativeClient.ts:191-192`, `SB:FE/screens/StartResearch.tsx:478` | fine for ANX-01; Details drawer later |
| SC-07 | snapshot ETag omits `server_time_utc_ms`, so a `304` shows the time of the first read | `SB:BE/session.service.ts:179` | acceptable; document that `server_time_utc_ms` is the time of the representation |
| SC-08 | usage counters in the snapshot refresh only on a terminal or state event, not on `usage.updated` | `SB:FE/state/ConversationStore.tsx:52-61` | acceptable for ANX-01 |
