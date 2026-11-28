# Agent action qualification (A2 §12) · S12 P3

Purpose: show that every action an agent can request is received, permission-checked, executed, persisted and shown by the Portal, with **only model inference replaced**. The replacement is a server-side scripted adapter that sits at the same validating provider boundary a native adapter will use. This document says nothing about how a real model chooses actions or how good its answers are (A2 §12.1).

Paths are relative to `apps/control-api/` unless they start with `upgrade/` or `packages/`. `AN/` = `src/ai-native/`.

## 1. What is scripted, what is real

| Layer | In these tests | Label |
|---|---|---|
| Model inference (which text, which tool call, which interaction, usage, errors) | **Scripted** by `AN/provider-test-adapter/` scenarios | `PASS · test adapter` |
| Bridge boundary: `ValidatingBridge` (origin `ADAPTER`), capability document, event/tool/interaction/usage/error schemas, versioning, connection ref, actor context ref | Real (`AN/provider/validating-bridge.ts`, `AN/ai-native.module.ts` `providerBridge`) | real |
| Content pull (CI-13: start / continuation / resume), egress gate, provider binding row | Real (`AI_NATIVE_CONTEXT_MATERIALIZER`, `AiNativeProviderGateway`) | real |
| Gateway: catalog, argument schemas, task-kind subsets, pin discipline, membership right before each tool, receipts, reuse across attempts (DX-30) | Real (`AN/gateway/**`) | real |
| Domain services (drafts, proposals, experiments, approvals, dispatcher, batch, reviews, memory/profile, analysis + outbox + local Python worker, usage v2, interaction expiry) | Real, memory stores (groups spec) or PostgreSQL repositories (DB spec) | real |
| HTTP routes, Portal cookie + CSRF + Origin | Real controllers via Fastify `inject`; identity lookups are an `IdentityDouble` | real routes, identity double |
| Research readers (run spec, Search, Freeze, replay, series, lineage, compare, report, ...) | FIXTURE readers (validated contract fixtures) | `PASS · fixture` |
| Run authority / compile facts | S6 `BatchScriptedRunAuthority`, `ScriptedCompileFacts` — never QuantBT | `PASS · fixture` |
| Review readiness | `ReviewReadyFixtureEvidence` | `PASS · fixture` |
| Native provider, its auth, its model, its network | **Not exercised** | NOT_RUN |

The adapter never writes a row and never calls a domain service: `test/ai-native-s12-p3-adapter.spec.ts` scans the package and fails on any store / repository / service / controller / `pg` / `node:http` import, `process.env`, `fetch`, `new Pool`, or file read/write.

## 2. Selection and safety

- Setting `AI_NATIVE_PROVIDER_ADAPTER_MODE` (`NATIVE` default | `TEST_ADAPTER`), appended to `src/config.ts`.
- `TEST_ADAPTER` is refused at boot unless `FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true`, refused unless `PORTAL_ENV=local` (`AI_NATIVE_TEST_ADAPTER_NOT_ALLOWED`; research, sandbox, paper and live are refused since DX-337), and refused with a non-empty `AI_NATIVE_EGRESS_POLICY` (`AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY_SET`). So the test mode can never sit next to an egress rule and can never widen the policy (QE-T076).
- The test adapter has its own token, `AI_NATIVE_PROVIDER_TEST_ADAPTER`, so a native registration under `AI_NATIVE_PROVIDER_ADAPTER` can stay in place. `providerAdapterFor(config, native, test)` picks one, and `providerBridge` wraps whichever it picks in the same `ValidatingBridge`. With `FEATURE_AI_NATIVE_PROVIDER=false` the S7 `UnavailableBridge` is used and no adapter is consulted.
- Two more TEST_ADAPTER-only keys (S12-A3 W3B, DX-467), both empty by default and both refused at boot in any other mode: `AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE` (`profile_test_adapter_b` admits a second scripted profile so Switch provider has two choices, QF-SH-32) and `AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY` (a policy whose every rule names `runtime_label: TEST_ADAPTER`, so it can only narrow the in-process rule; the cell's consent slot uses CONVERSATION `CONSENT_REQUIRED`, QF-SH-33/34). `AI_NATIVE_EGRESS_POLICY` itself stays refused with the test adapter (S12-P3). The scripted `preview.request` carries the contract pins (QF-GW-26) and the smoke kit is pipeable with `--json` (`notes`, `basis`; DX-464).
- The capability document is a byte mirror of `packages/contracts/ai-native/bridge/fixtures/capabilities.json`, embedded because the image has no `packages/contracts`. A test asserts equality with the fixture and with `BridgeCapabilitiesSchema`.
- Scenario selection: a test hook first, then a `scenario:<name> k=v …` directive in the pulled user message, then the server-composed review text (`review_submit`), then `general`. The adapter reads only what it pulled through the content port. If there is no port, or the pull is refused, the turn fails typed `CAPABILITY_UNSUPPORTED` with `NONE_DISPATCHED`.
- Tool call ids are deterministic: `tc_<scenario>_<step>_<n>`. A retry therefore asks for the same call, which is what QE-T058 needs.

## 3. Scenario table (A2 §12.2, fourteen groups)

Lane: **A** = scripted model through the real gateway. **D** = real domain services and stores (memory). **DB** = PostgreSQL repositories (NOT_RUN locally at P3; run on the server test DB since S12 P2–P4). **F** = fault / refusal. Test refs: `G` = `test/ai-native-s12-p3-groups.spec.ts`, `K` = `test/ai-native-s12-p3-kit.spec.ts`, `B` = `test/ai-native-s12-p3.db.spec.ts`, `AD` = `test/ai-native-s12-p3-adapter.spec.ts`.

| # | Group | Script(s) | Expected server effects (asserted) | Test refs | Lane |
|---|---|---|---|---|---|
| 1 | General discussion | `general` | Turn created, streamed, COMPLETED. No tool call. The context manifest records why nothing was retrieved. | G:88 | A D |
| 2 | Read context | `read_context`, `read_evidence`, `read_more`, `read_history` (S12-P14), `read_lanes` (S12-P15), `compaction_probe` (S12-P23) | 19 read tools, each a READ_RECEIPT with refs, an operation receipt and an exposure row. Outputs go back to the model as `UNTRUSTED_TOOL_OUTPUT`. An unpinned run is refused `TOOL_REF_NOT_PINNED`. Another member gets a neutral 404. `read_history` pages one read (series, search or lineage) with each previous page's continuation until a page is complete, a page fails or 40 pages. `read_history lane=CURRENT_SOURCE` pages the current-source search; `read_lanes` reads the evidence bundle in each lane on its own and sends one lane's continuation to the other, which the gateway refuses `READ_CONTINUATION_INVALID` (S12-P15). | G:120, G:142, G:151, G:169, G:179 | A D F |
| 3 | Diagnose | `diagnose` | `research.diagnose` runs from an ANALYSIS task and records nothing. In a CHAT task it is refused (task kind / subset). | G:193, G:205 | A D F |
| 4 | Question | `question` (`required=false`) | Card with choices and free text. Reload before reply returns the same card. The reply continues the same attempt as CONTEXT_ONLY. A required skip is refused 400; an optional skip reaches the model as SKIPPED. TTL: EXPIRED, task STOPPED `INTERACTION_EXPIRED`, late reply 409. Stale revision 409, foreign 404, a new message does not answer the card. Explicit cancel: P2A pending. | G:219, G:245, G:264, G:281, G:299 (P2A), B:99 | A D F DB |
| 5 | Suggestions | `suggestion` | Scoped card. The click reaches the model as context only. No approval, plan, command or analysis. | G:317 | A D |
| 6 | Analysis | `analysis_formula` | Request, then allowance, then the local Python worker, then an ANALYSIS_RECEIPT (origin AGENT) with a READY artifact and digest. Rerun gives attempt 2; cancel is 202 and attempt 1 cancel is 409. With the allowance spent: a GRANT_ONE_ANALYSIS approval card, then origin APPROVAL. | G:338, G:366 (need Python ≥ 3.10) | A D |
| 7 | Authoring | `authoring_propose` (`base=`, `line=`) | `draft.read`, then `draft.propose_change`: an AGENT PROPOSAL card, head unchanged. Person's Apply (CAS) creates a new revision; Reject gives REJECTED. Stale Apply is 409. A stale base is refused at the tool. Ask mode is refused `BUILD_MODE_REQUIRED`. | G:396, G:405, G:426, G:444, B:119 | A D F DB |
| 8 | Experiment | `experiment_prepare` | DRAFT plan only; the agent's approve request is refused. Compile reaches READY_TO_APPROVE. Dispatch before approval is 409. The approval creates exactly one command on the scripted authority. | G:478, G:487, B:153 | A D F DB |
| 9 | Batch | `batch_steer`, `batch_review_remaining`, `batch_overreach` | Finite plan: exact reuse is not re-run, one node per Run the rest. Steer creates a new DRAFT. A tool output asking for budget is treated as data (bounded DRAFT). Revoke is 409. Expiry is 409 `APPROVAL_EXPIRED`, followed by a review_remaining DRAFT. | G:532, G:550, G:568, G:579 | A D F |
| 10 | Evidence → review | `review_submit`, `review_model_error` | A model error fails the attempt typed with no output. Retry review creates a new attempt that completes READY. No run is created or re-run. `reviews.submit` outside a REVIEW task is refused. | G:599, G:622, B:189 | A D F DB |
| 11 | Memory | `memory_propose`, `review_submit assess=inconclusive` | Observation, assessment (INCONCLUSIVE, citing the observation) and decision all stay PROPOSED. Only the owner can accept (`RECORD_NOT_ACCEPTABLE` for another member); reject gives REJECTED. An unpinned alpha is refused. | G:635, G:655, G:676 | A D F |
| 12 | Control | `long_stream`, `late_events`, `once_then_fail`, `revoke_before_side_effect`, `pause_point`, `steer_echo`, `revoke_window` and `release_window` (S12-P23: a hold another pull releases, no timer), `bridge_probe` (S12-P25: the adapter states its calls for an attempt) | Stop cancels the model turn only; delayed events after Stop are dropped; Retry is ordinal 2. Events after a terminal event are ignored. **QE-T058**: the retry reuses the receipt (`dispatched:false`), one proposal. **A2 §12.4**: membership is revoked right before the side effect, giving `MEMBERSHIP_REVOKED`, `CANCELLED_BY_POLICY`, nothing written. Cross-user is a neutral 404. BRANCH is not applied. PAUSE / RESUME / STEER: P2A pending. | G:689, G:715, G:723, G:742, G:761, G:770, G:779 (P2A), G:798 (P2A), B:79, B:226 | A D F DB |
| 13 | Error protocol | `err_*` (15, with `err_auth_revoked` from S12-P23), `cut_before_tool`, `cut_after_tool` (S12-P23: a replaying cut around a tool call) | Bad, stale or oversized args: FAILED `TOOL_ARGUMENTS_INVALID`. Partial args: `TOOL_ARGUMENTS_INCOMPLETE` (never dispatched). Unknown tool or injection: DENIED `TOOL_NOT_IN_CATALOG`. Unknown event or broken schema: `CAPABILITY_UNSUPPORTED`. Partial finish, broken stream or repeated event: `TIMEOUT · RECONCILE_RECEIPTS_FIRST`. Quota: `QUOTA_EXCEEDED`, not retryable. Repeated ids: one side effect. Provider unavailable: typed, then Retry on the same provider (no fallback). | G:860, G:869, G:880, AD | A F |
| 14 | Usage | `usage_missing`, `usage_cumulative`, `usage_revisioned`, `usage_reported_zero`, `usage_cut` (S12-P25: a receipt replayed after a resume) | Missing: availability UNKNOWN, counters null (never 0), cost UNKNOWN. Cumulative: FINAL counted once (300, not 600), unknown cache stays null. A revisioned FINAL replaces the earlier one. A reported 0 is shown as 0. | G:908–908, B:208 | A D DB |

Provider kit / QE-T076 (A2 §12.5):

| Check | Effect | Ref |
|---|---|---|
| TEST_ADAPTER | Turn answered by the scripted adapter; binding row with `profile_test_adapter_a` | K:62 |
| NATIVE, nothing registered | Typed absence `PROVIDER_ADAPTER_NOT_REGISTERED`; Send fails `PROVIDER_UNAVAILABLE` / `NONE_DISPATCHED` | K:71 |
| NATIVE + registered stand-in + egress rule | Same routes and domain; `turn.started` REAL_PROVIDER on the stand-in profile; `request.v1` carries refs only (no message text, user or workspace id) | K:83 |
| Provider OFF | No `turn.started`, no binding row, typed failure | K:109 |
| TEST_ADAPTER never widens the policy | A connected REAL_PROVIDER profile with no rule is listed `EGRESS_NOT_ADMITTED`; choosing it gives 409 `PROVIDER_PROFILE_NOT_ADMITTED`; turns keep running on TEST_ADAPTER | K:118 |
| S11 smoke runner, bridge lane, no module | Exit `NOTHING_RAN`, prints NOT_RUN, never green | K:139 |

The stand-in in K:83 is the scripted adapter relabelled REAL_PROVIDER. It has no vendor, no network and no credential. It proves only that the slot switches by configuration.

## 4. Switching (configuration only, no UI or domain edits)

```bash
# scripted model (dev / test only; boot refuses it outside PORTAL_ENV=local or with an egress policy)
FEATURE_AI_NATIVE_PROVIDER=true FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true \
AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER AI_NATIVE_EGRESS_POLICY=

# native bridge (Bobby, lane P): register AI_NATIVE_PROVIDER_ADAPTERS (PROVIDER_INTEGRATION_KIT.md §2) and give a policy rule
FEATURE_AI_NATIVE_PROVIDER=true FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true \
AI_NATIVE_PROVIDER_ADAPTER_MODE=NATIVE AI_NATIVE_EGRESS_POLICY='{"schema_version":"ai_native.egress_policy.v1","rules":[...]}'

# native smoke (unchanged S11-K3 runner)
AI_NATIVE_SMOKE_ADAPTER=bridge AI_NATIVE_SMOKE_BRIDGE_MODULE=<built adapter module> node dist/ai-native/provider/conformance/smoke.cli.js
```

## 5. Limits

- No claim about model quality, tool choice or reasoning. Every action sequence is scripted.
- Research pages, run authority, compile facts and review readiness are FIXTURE or scripted doubles. No QuantBT run happens here (the Q / B lanes are separate).
- The DB spec (`B`) skips without `TEST_DATABASE_URL`. It was not run on the Mac (no local PostgreSQL; no listeners allowed). It was NOT_RUN at P3; since S12 P2–P4 it runs in the server AI Native + DB lane (`ai-native-s12-p3.db.spec.ts`, `S12_P2_P4.md` §3).
- PAUSE / RESUME / STEER and the explicit interaction cancel (`G:299`, `G:779`, `G:798`) are written against `P2A_CONTRACT_DELTA.md`. They run only when the P2A contract is in the tree (`AiNativeInteractionCancelRequestSchema` exported), and are pending until then.
- Not scripted in P3: `market.resolve_context`, `market.read_bars`, `market.find_episodes`, `preview.request`, `authoring.read_validation` (QF-GW-20/21/22/26/27). Their existing unit refs are unchanged.
- Native authentication, model, protocol and network checks remain NOT_RUN (Bobby, BR-10 / BR-102).

## 6. On the cell (S12 P7–P8, real lane)

§5 is the P3 status, kept as written; since then the ai-native DB lane ran on the server (S12_P2_P4.md §3) and Pause / Resume / Steer / card cancel landed with P2A.

On the cell the readers, the run authority and the review readiness are **real** (research authority, QuantBT worker, PostgreSQL); only the scripted adapter replaces inference. The table in §1 describes the unit / DB lanes.

| Scenario (group) | Browser receipt | What the real services did |
|---|---|---|
| `general` (GENERAL_DISCUSSION) | J01 / J02 / J10 / J11 | reply streamed, labelled TEST_ADAPTER |
| `question` (QUESTION) | J05 / J09 / J10 | card persisted; answer CONTEXT_ONLY, nothing approved or run; survives a control-api restart (F11 for the continuation) |
| `read_context`, `read_evidence`, `read_more` (READ_CONTEXT) | J05 / J07 / J11 | gateway reads with typed outcomes (SUCCEEDED, `FAILED READ_UNAVAILABLE`, `DENIED TOOL_NOT_IN_TASK_SUBSET`), exposure rows per operation |
| `read_history` (READ_CONTEXT, S12-P14) | QE-P14-history-paging | an alpha's lineage paged to its end at one entry per page through the gateway (every page REAL, the same alpha, a continuation until the complete last page); the series of a run read whole; the trial search of a fixed-profile run fails typed on its first page and the scenario stops |
| `read_history lane=CURRENT_SOURCE`, `read_lanes` (READ_CONTEXT, S12-P15) | QE-P15-gateway-lanes | the current-source search of a WFO Delta run paged to its complete last page (10 pages at limit 1); spec, search, freeze and lineage revisions of `read_context lane=CURRENT_SOURCE` = the sources; each lane's bundle read on its own, a continuation of one lane refused in the other with no card; a member's and an outsider's outcomes = their own direct Research reads (READ_NOT_READABLE, no card) |
| `authoring_propose`, `err_repeated_ids` (AUTHORING, ERROR_PROTOCOL) | J05 | one proposal; the person's Apply moves the head; a repeated call id adds none |
| `experiment_prepare` (EXPERIMENT) | J05 | DRAFT plan; `experiments.approve` from the agent DENIED (not a tool) |
| `memory_propose`, `review_submit` (MEMORY, EVIDENCE_REVIEW) | J05 / J08 | PROPOSED records for the person; review READY with zero runs |
| `once_then_fail` (CONTROL) | J10 | model fails after the committed proposal; Retry turn reuses it (1 proposal before and after) |
| `usage_missing`, `usage_cumulative`, `usage_revisioned`, `usage_reported_zero` (USAGE) | J11 | FINAL counted once, higher revision replaces, reported zero ≠ unknown, missing stays null |
| `review_model_error` (EVIDENCE_REVIEW) | REAL PASS on the cell (`QE-J05-agent-actions` `e036d67c14abd2f8`) | the cell's select hook (`AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX=qe-j05-`, TEST_ADAPTER only, DX-340) fails the first review → FAILED_PROVIDER → reload → Retry review → READY, runs unchanged; also `ai-native-reviews.spec.ts`, `ai-native-s12-p3-adapter.spec.ts` |
| `cut_before_tool`, `cut_after_tool` (ERROR_PROTOCOL, S12-P23) | QE-P23-kit-cut | a replaying cut before and after `draft.propose_change` on 03: one attempt, one request, one SUCCEEDED result, one proposal, the replayed text stored once; the resume count is the adapter's own, stated in its text |
| `compaction_probe` (READ_CONTEXT, S12-P23) | QE-P23-kit-compaction | six turns state no compaction block in the pull; the seventh names the checkpoint `GET compactions` lists, and the attempt records it |
| `err_auth_revoked` (ERROR_PROTOCOL, S12-P23) | QE-P23-kit-auth-revoked | AUTH_REVOKED, RECONNECT_CONNECTION, retryable false; provider card and closed Retry; POST retry 409; one cache invalidation row |
| `revoke_window`, `release_window` (CONTROL, S12-P23) | QE-P23-kit-member-revoked | `cell-revoked`'s stream holds; its membership is removed; another person's Send releases it; the tool after the revoke is DENIED MEMBERSHIP_REVOKED, the attempt CANCELLED_BY_POLICY, the revoked person's POST retry 404 |
| exchange loop hook (S12-P23, switched cell) | QE-P23-one-orchestrator | a bridge declaring `SDK_LOOP_WITH_GATEWAY_CALLBACK`: PROVIDER_CONTRACT_INCOMPATIBLE, nothing dispatched, no turn.started, on screen and after a reload |
| `bridge_probe` (CONTROL, S12-P25) | QE-J05-agent-actions, QE-P20B-kit-map, QE-P23-kit-order, QE-P23-kit-revoked, QE-P23-kit-compaction | states the bridge calls the adapter took for `attempt=<id>` and the time of each submit: the adapter's word, the cell has no row for a bridge call |
| `usage_cut` (USAGE, S12-P25) | QE-P20B-kit-map | two CUMULATIVE_SNAPSHOT receipts, a cut replaying the second after the resume, then the FINAL; the replayed receipt is not counted again |

The remaining scenarios of §3 are covered in the unit / DB lanes only (labelled there); none is counted as a real-lane PASS.
