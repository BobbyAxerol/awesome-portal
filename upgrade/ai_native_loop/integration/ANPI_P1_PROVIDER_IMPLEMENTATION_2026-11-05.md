# ANPI-P1 — provider implementation and qualification

Owner: Bobby. Assignment: explicit P1 approval after the owner requested a
separate approval for each provider phase. Reporting date: 2026-11-05,
Asia/Saigon. Worktree: `/home/bobby/portal-ai-native-integration`; branch:
`chore/ai-native-integration-20261104`. P2–P7 remain unassigned.

Status: **SOURCE_COMMITTED / ANTHROPIC_NATIVE_L1_L4_PASS / C4_PASS**.
Source landed through the normal hook as
`ff9dd72b5e3607b778693e20bfa1fe1c3d88d303`. The native closeout below supersedes
the implementation-time pending statements retained in the historical test
record. Exactly one approved Anthropic inference ran in a disposable P1 cell;
shared runtime flags, source branches and production were unchanged.

## Baseline received

I0–I3 landed normally as `d238a370e17b66f36bdbb99f15fb684067f74834`, tree
`a0f0323bbd54ec2501d00bfa5d1e4dc852e4b3ea`. Exact parents are Research
`4b8622e50dc84e26886ecfdeb050968a1c245d3e` and Thanhvuong
`404d5f0c76e520650be3e11c61f3342eac63b71a`.

The unchanged normal merge hook passed: contracts 113 files / 1,942 tests;
backend 742 passed files, 6 skipped files, 14,290 passed tests, 27 skipped,
1 todo, zero failed. Real-PG restore preservation passed. Final frontend
typecheck/build passed against that exact tree. Account parity passed 200/200
after Bobby approved exactly 22 golden-case changes; 871 other cases remained
unchanged. Pending-reader retake passed 814/814.

This does not claim a green full frontend suite: the disclosed Formula async
lifecycle residual remains source-owned. T-CLOSE, final source intake and
Research promotion remain separate decisions. Observed Research
`c95f3e7c6857739df6b731b39e0f1ff2c15d3ada` was not received.

Private baseline receipt:
`/tmp/portal-ai-native-intake-ktb4irm3/checks/I3_BASELINE_CLOSEOUT.json`.
Historical failed attempts and receipts remain intact.

## Provider-owner contract decision

Accept the v1.1.0 candidate's applicable P1 clauses for this adapter:
STEPWISE_CONTINUATION; the existing content pull port; exact refusal mapping;
actor and connection resolver seams; budget authority refs; unchanged schema
fixtures; no tool dispatch or SDK orchestration outside the gateway.

The adapter advertises contract `1.1.0`, bridge `anpi-p1.1`. All existing
`.v1` schema names and eight `AgentBridgePort` signatures remain unchanged.
The inherited `BRIDGE_CONTRACT_VERSION = 1.0.0-proposed` stays unchanged for
legacy consumers/fixtures. Its existing major-version negotiation accepts the
adapter's 1.1.0 document; this is an explicit adapter acceptance, not a global
consumer schema/version rewrite. The historical candidate document stays
historical. No unsupported capability is implied by minor-version acceptance.

| Method | P1 behavior |
|---|---|
| `getCapabilities` | Exact actor/workspace connection; one provider/model; configured state, not a native auth probe |
| `startTurn` | Validate request and identity; stable process-local handle; duplicate request never dispatches twice inside that process |
| `streamTurn` | Pull and re-authorize content, one native POST, bounded SSE, normalized contiguous events |
| `submitToolResults` | Typed `CAPABILITY_UNSUPPORTED`; no tool dispatch |
| `submitInteractionResult` | Typed `CAPABILITY_UNSUPPORTED` |
| `cancelModelTurn` | Abort model exchange best effort; never cancels QuantBT; acknowledgement is not terminal confirmation |
| `getTurnStatus` | Process-local status; missing handle is `UNKNOWN`, never inferred success |
| `resumeTurn` | Typed unavailable; no replay or automatic new native POST |

Tool calling, parallel tools, files, images and durable resume are not
advertised. Context size and cache support remain unknown unless qualified.
`MAX_OUTPUT_TOKENS` stays distinct from `END_TURN`.

## Implementation boundary

Implementation lives under `apps/control-api/src/ai-native/bridge/provider/`.
Only the two pre-agreed additive registration hunks touch
`ai-native.module.ts`. No dependency or lockfile changes, migration changes,
domain/frontend rewrites, auth-system changes or source-branch writes.

The DI factory resolves the materializer lazily through Nest's `ModuleRef`.
Direct constructor injection creates a real cycle:
adapter → materializer → capability service → bridge → adapter. Flag OFF and
native-mode bootstrap must both pass the regression test for this cycle.

`createSmokeBridge(options)` uses the same core with explicitly supplied
authorized actor/materializer/custody ports. The standalone zero-argument
factory returns unavailable: it cannot invent actor bindings or approved
content. Native conformance must run against a real assigned DI qualification
host; a zero-argument smoke refusal is not native PASS.

## Connections, custody and budget

`ANPI_PROVIDER_CONNECTIONS_JSON` is a server-only registry, read lazily only
when the three provider feature flags are ON and mode is `NATIVE`. Absent
registry preserves the existing missing-adapter behavior. Flag OFF/test mode
does not parse the registry or look up keys. Invalid config fails with a
generic message, never echoed config or credentials.

Each of at most 64 records has exact workspace/actor, provider, model,
profile, policy revision, connection owner, credential owner and billing owner.
`default`, cross-scope refs and an ambiguous selection fail closed. The
credential custody reads only the selected provider's fixed server-side key
name. It never sends all keys to a child or accepts an arbitrary provider URL.

Dispatch additionally requires an unexpired grant matching the exact
consumer `budget_ref`, with request/input/output limits, egress-policy ref,
USD budget and an explicit unexpired model-specific pricing ceiling. No
pricing ceiling means no request. Rates must cover the highest billable input
category; no expected cache saving reduces the reservation. Before dispatch,
exact bigint arithmetic reserves the price of an entire approved model
context plus maximum requested output, rounded upward to 0.00000001 USD.
Insufficient USD balance or request allowance refuses before sending.
Ambiguous network failure never refunds this reservation automatically.

Pricing metadata must be approved against the exact model and official
pricing source before native qualification. Test pricing is synthetic and
cannot authorize real expenditure. The input ceiling is not a tokenizer
estimate; the operator must supply the model's actual maximum billable context
and rate ceiling. Invoice tax, external account charges and provider-side
billing limits are not inferred from this calculation.

**P1 limitation:** request/spend reservations, handles and status are
process-local. This is not a durable or multi-replica budget ledger. Native P1
qualification is one assigned process/boot with a single-request grant;
restart/reuse of that grant requires reconciliation. No automatic retry,
restart replay, parallel qualification instances or production activation is
qualified by these tests. P3/P6 retain durable recovery/topology ownership.

There are at most 128 retained turns and no in-process idempotency-record
eviction; capacity exhaustion refuses new starts. Restart returns missing
handles as unknown. No native continuation token is exposed.

## Authorization and transport fences

The adapter checks live attempt/actor/workspace/profile/policy bindings;
pulls only through the existing materializer; verifies request key, overall
digest, block digests and any declared context delivery plan. Refused pulls
produce exactly one failed event without a started event or provider send.
No cached text or ref-only fallback exists.

After asynchronous credential and scope checks, a fresh materializer pull
must still authorize identical content. There is no further await between
that final pull and dispatch. This fences consent revoked during credential
resolution. Actor liveness is checked again between normalized stream events.

The fixed official endpoints reject redirects. Only HTTP 200 with an SSE body
enters the native decoder; HTTP 202, EOF, malformed frames, provider errors
after HTTP 200 and nonterminal disconnects never become completed turns.
Error bodies/SDK messages are not forwarded. Provider request IDs become
opaque hashes; keys, raw native IDs and private thinking are not events.

OpenAI uses Responses streaming; Anthropic uses Messages streaming;
DeepSeek uses Chat Completions streaming with thinking explicitly disabled.
Explicit returned-model mismatch, Anthropic fallback blocks and unsolicited
tools are refused. Choose a model ID whose actual serving identity is approved;
alias resolution is not silently accepted as another model.

SSE framing is bounded to 4 MiB/stream and 256 KiB/frame/line, with incremental
UTF-8, LF/CRLF, comments and multiline data. A 60-second default deadline
(maximum configured 120 seconds) includes pull, credentials, dispatch and
streaming. Stop/deadline cancels a pending body reader. Terminal processing
aborts and releases the body; early consumer return does not allow redispatch.

## Usage facts

Provider counts are safe nonnegative integers; missing counts remain null.
OpenAI ordinary input is derived only from a reported total and cache read.
Anthropic's input/cache-read/cache-write categories are distinct; total is
derived only when all three are reported. DeepSeek hit/miss/total consistency
is checked. Reasoning is a subset of output, never added to output twice.

Reported interim counts become cumulative snapshots with increasing usage
revisions; final native termination emits a final receipt. Stop/EOF/error
retains already reported usage and a cancelled event references its latest
receipt. Unreported final usage remains explicit `NOT_REPORTED`; no zero
counts, costs, cache hits or estimates are invented. Runtime `cost` remains
`UNKNOWN`: a conservative authorization reserve is not an invoice or reported
provider cost.

## Account/subscription routes

API-key and official-account connections remain separate auth modes.
Account mode is unsupported in this P1 core and cannot fall back to API key.
No local CLI login/session extraction, shared browser token, generic proxy or
subscription-quota assumption is introduced. Provider-specific feasibility and
terms remain in the [connection research](./ANPI_PROVIDER_CONNECTION_RESEARCH_2026-11-04.md).

## Tests and review receipt

Focused offline corpus: `apps/control-api/test/anpi-p1-provider.spec.ts`.
The first frozen retake passed **57/57**. The final strict-wire retake passed
**191 tests / 2 inherited skips across five files**, including **59/59 P1**.
Coverage includes three wire
formats, real dispatch assertions, exact usage, 202/EOF/error handling, token
limits, scope/default/ambiguity/revocation, all five pull refusals, digest
tampering, no-key/no-grant/no-price/tiny-USD guards, consent revocation during
credential resolution, duplicate start, reservation retention, Stop/deadline,
partial usage and native ordering/fallback/tool/model refusals. Isolated Nest
bootstrap verifies both OFF and ON against the actual dependency cycle.

The initial corpus had 13 failures because fixture turn IDs did not satisfy
the domain materializer schema; corrected IDs and explicit fetch-call checks
prevent false-positive HTTP tests. The first typecheck exhausted a 3 GiB Node
heap; it is not a code PASS. A source-plus-P1-tests typecheck passed with a
6 GiB heap / 8 GiB container bound on the frozen predecessor (58 P1 cases).
The last changes omit empty messages and reject coerced finish reasons;
their 59-case test corpus passes. The final normal hook must compile that
exact latest source. Vite writes only to disposable
tmpfs caches; cached dependencies remain read-only. Network is disabled and
the private environment is absent from all cells.

Independent read-only review found the DI cycle, consent race, unenforced USD
limit, lost partial usage and unchecked native block ordering. All five have
corresponding fixes and regression coverage. Independent review's 16-check
retake reported no remaining blockers in this P1 scope. The required normal
hook must pass before source landing; no bypass is authorized.

The first normal hook subsequently found a sixth issue in the new registration:
`connectionRefFor` returned a synchronous value, while the capability consumer
chains `.catch()`. The unchanged `ai-native-flag-off.db.spec.ts` reproduced
missing `usage_receipts` (4 passed / 1 failed); removing only the two module
registration hunks restored 5/5 and the real PG restore drill. The provider
factory now declares `AiNativeConnectionResolver` and always returns a Promise.
The existing Nest ON/OFF tests exercise `.catch()` for valid and wrong scopes;
the full five-file offline retake again passes 191 / 2 inherited skips. The
unchanged database retake passes 5/5, final-source build and actual PostgreSQL
preservation/restore (exit 0, 285.83 seconds). A fresh normal hook remains
required. No consumer, test assertion or feature gate was weakened. Receipts:
`/tmp/anpi-p1-flagoff-08y7harp/`; fixed-source retakes:
`/tmp/anpi-p1-resolver-bjlr0ka2/`. The first full hook was stopped after its
known failure, with no restore credit and no commit; the exact owned node
container was stopped and the existing trap removed its PG/network.

Private first-retake evidence: `/tmp/anpi-p1-v2-5n8xgpyp/checks/offline.log`.
Prior failed attempts remain under `/tmp/anpi-p1-bu30cqwz/checks/`.
Final tests/source manifest:
`/tmp/anpi-p1-freeze-pw226i09/checks/offline-tests.log` and
`source-manifest.json`. The normal-hook driver writes its real exit status,
reviewed tree, resulting commit/author and resource receipt under that same
private `checks/` directory; pending is not PASS. No generated logs are added
to Git and no commit hash is self-certified inside its own tree.

## Consumer coordination and remaining acceptance

The consumer currently associates profiles with the first connection matching
auth/billing modes (`provider/capability.service.ts`), not a per-profile
connection binding. Therefore P1 deliberately exposes one selected connection
and profile per actor. Multiple connected records are ambiguous and denied;
the three transports are qualified sequentially, not silently merged.
**ANPI-CONSUMER-01:** before simultaneous multi-provider selection, Thanhvuong
must review an explicit profile↔connection selection contract. No consumer
code is changed here and this is not a request to start P2 automatically.

Bobby selected **Anthropic Claude Haiku**, resolved from official current
documentation to `claude-haiku-5-5`, and approved **one request, USD 2 maximum**.
He populated `ANTHROPIC_API_KEY` privately in
`/home/bobby/portal-ai-native-integration/.env.ai-native-provider.local`.
After he supplied a workspace-scoped key, the approved trial passed as recorded
below. The selected credential was transferred only over stdin into the
disposable cell; the environment file was not mounted. The existing approval
covers this exact P1 trial, not P2 or a production activation.

Qualification stays in the assigned isolated P1 workspace/actor, using real
materializer/consent and explicit connection, billing/egress ownership, a
model/rate ceiling and an expiring grant. Model access and rates must be
revalidated at dispatch time. Keys stay private. Offline transcript results
never count as real-provider L1–L4 receipts.

P1 requires offline/normal-hook gates, an actual short native turn,
capability/usage and revoked/denied evidence on the exact combination, C4
bounded resource closeout and a coherent normal-hook commit. These gates now
pass for the assigned Anthropic text-only combination. P2–P7 remain unassigned;
no endpoint, provider mode or Research candidate is labelled production-ready.

## Native closeout — 2026-11-05, 12:59 Asia/Saigon

Qualified source: `ff9dd72b5e3607b778693e20bfa1fe1c3d88d303`, tree
`9c355f6f04b1267a2ec39756ef0c94b74d06739d`. Its unchanged normal hook passed
contracts **113 files / 1,942 tests**, backend **743 passed files / 6 skipped**,
**14,349 passed tests / 27 skipped / 1 todo / zero failed**, build and real
PostgreSQL preservation/restore. Source C4 recorded `NO_ACTION_NEEDED`.
The disclosed inherited frontend Formula residual is not closed by this gate.

The Models API returned HTTP 200 for the exact `claude-haiku-5-5` identity.
Current official model/rate documentation was rechecked before dispatch.
The conservative full-context reservation was **USD 1.00128000**, within the
approved **USD 2** cap. This reservation is not reported or invoiced cost.

The native cell ran from **05:59:28 to 05:59:43 UTC** (12:59 Asia/Saigon).
It used real Nest registration, a fresh PostgreSQL schema, authenticated
synthetic actor, explicit connection/profile and real consent/materializer.
Only that cell enabled provider flags. It exposed no public port and did not
enable tools, research compute, Execution dispatch or fixture transport.

| Check | Actual evidence |
|---|---|
| L1 capability | PASS: typed adapter contract, explicit profile, schema-valid public projection, no auto-approved tools |
| L2 usage | PASS: actual completed turn, valid receipts, monotonic revisions and latest-revision accounting |
| L3 cache receipt | PASS: truthful schema/basis/outcome mapping; cache support/outcome remain `UNKNOWN`, not a cache-hit or performance qualification |
| L4 revoked connection | PASS: explicitly configured `REVOKED` connection refused before `startTurn`; no extra provider POST; the owner's actual API key was not revoked |
| Missing consent | `FAILED / EGRESS_CONSENT_REQUIRED`, zero POSTs at that point |
| Native text/terminal | HTTP 200 SSE, eight nonempty text-delta events, `turn.completed / END_TURN`; HTTP status alone was not acceptance |
| Dispatch bound | Exactly one inference POST; durable single-use marker retained; no retry or fallback |
| Persistence | Three usage revisions and three matching typed-fact rows in real PostgreSQL; final revision input **3,117**, output **131**, cache read/write **0** as reported |
| C4 | PASS: exact cell containers/network removed, no owned resources remaining; root **45.03%** free; receipt secret scan PASS |

Counts above use the final cumulative revision, not the sum of three
revisions. Reasoning-token detail and actual cost remain unknown; no invoice
amount is inferred. Canonical L2 and L3 share the same real positive turn.
L4 verifies local connection revocation, not provider-side key revocation.
OpenAI, DeepSeek and subscription/account routes have **no native qualification**
from this trial. Durable/multi-replica recovery remains outside P1.

Earlier metadata-only authentication refusals (401, then 400 requiring a
workspace) remain retained; they consumed no inference POST. Only the final
workspace-scoped key passed admission. No default external workspace was
guessed and no Portal workspace ID was substituted for an Anthropic ID.

Private receipts (not committed):

- Source: `/tmp/anpi-p1-freeze-pw226i09/checks/P1_SOURCE_CLOSEOUT.json`.
- Native: `/tmp/anpi-p1-native-12fphkym/checks/NATIVE_CLOSEOUT.json`.
- Canonical checks: `/tmp/anpi-p1-native-12fphkym/checks/native/live-checks.json`.
- Usage/events: `usage-receipts.json`, `bridge-usage.json` and
  `bridge-event-sequences.json` in that same private `native/` directory.
- C4: `/tmp/anpi-p1-native-12fphkym/checks/P1_NATIVE_C4_CLOSEOUT.json`.

Private evidence and the single-use marker are retained for owner review;
there is no residual running qualification cell. This tracking-only follow-up
changes no implementation bytes, schema, dependency, runtime flag or source
branch. Its commit uses the required normal hook; landing is recorded in the
external tracking-commit receipt rather than self-certified in this tree.
**Next:** Bobby may assign ANPI-P2 read-tool/continuation work. Dependency-ready
does not grant that assignment, new spend or promotion.

## Official references read

OpenAI Responses event handling follows its [streaming guide](https://developers.openai.com/api/docs/guides/streaming-responses)
and [event reference](https://developers.openai.com/api/reference/resources/responses/streaming-events).
Anthropic framing and cumulative usage follow its [streaming documentation](https://platform.claude.com/docs/en/build-with-claude/streaming).
The selected canonical model and rate ceiling follow the current
[Haiku 5.5 model documentation](https://platform.claude.com/docs/en/models/haiku-5-5/overview)
and [pricing table](https://platform.claude.com/docs/en/about-claude/pricing).
DeepSeek usage placement and mode fields follow its [Chat Completions reference](https://api-docs.deepseek.com/api/create-chat-completion/).
These sources support wire mappings, not Portal account-route eligibility or
owner authorization to spend money.
