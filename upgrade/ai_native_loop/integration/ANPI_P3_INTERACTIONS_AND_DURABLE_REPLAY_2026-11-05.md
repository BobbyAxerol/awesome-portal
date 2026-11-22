# ANPI-P3 — Human interaction and basic durable replay

Status: `NATIVE_INTERACTION_CONTINUATION_PASS / NATIVE_C4_PASS`;
source gate `NORMAL_HOOK_ENFORCED_AT_LANDING` (acceptance open until its receipt).

## Authority and scope

Bobby assigned P3 on `chore/ai-native-integration-20261104`, parent
`fb6faffacdee3e9645b041d739ad79c049bd0c22`. He separately approved USD3,
at most two inference requests using `claude-haiku-5-5`, the same official
workspace-scoped key. P1/P2 allowances and markers remain consumed. No
P4–P7 assignment, shared activation, deployment, push or source-branch change.

Authority: Unified §15.2/§15.5, A4 §7.3 and the received provider kit.
Thanhvuong retains gateway, authorization, card/reply persistence, expiry,
domain operations, materializer and UI ownership. Provider changes live in
`apps/control-api/src/ai-native/bridge/provider/**`, focused tests and the
documented server input template. OpenAI/DeepSeek remain text-only.

Private evidence root: `/tmp/anpi-p3-t5t5p7vz`. No credentials in Git,
logs, capability documents or qualification receipts.

## Implementation under verification

- `interactions_enabled` is a separate per-connection opt-in, false/absent by
  default, for the Anthropic API-key transport only. `portal_ask_user` is a
  client control tool; it maps complete native arguments to a clarification
  or suggestion card. It never invokes a domain executor. The gateway persists
  the card before publication and the answer before its private callback.
- Cards and answers bind task, turn, attempt, interaction, revision and actor.
  Every reply remains `CONTEXT_ONLY`. Required questions cannot be skipped;
  unknown question/option IDs, changed/duplicate answer payloads and
  approval-shaped cards are refused. The adapter does not reimplement the
  domain's database expiry/CAS or query its rows directly.
- Fresh materialization rechecks conversation egress and consent; actor and
  connection are rechecked before native continuation. Exact active-result
  duplicates acknowledge without another continuation. Stop closes only the
  model turn; no QuantBT cancellation is asserted.
- Optional local journal: existing owner-only directory and separate raw
  32-byte key file. AES-256-GCM, authenticated ciphertext, atomic replacement,
  file/directory fsync and exclusive owner lock. No API key, plaintext history
  or signed thinking enters a journal file. The directory is not a source or
  production mount in qualification cells.
- Events persist before delivery; full request/spend reservations persist
  before native dispatch. Safe-point native history, accepted submissions and
  receipt revisions survive owner handoff. Replay never regenerates IDs or
  reexecutes domain actions. A request with an unknown native outcome is
  reconciled, not automatically sent again.
- Bounds: 128 turns, 2,048 durable events per turn, 8 MiB journal plaintext,
  eight native tool/interaction steps and one pending call per step. Capacity
  exhaustion refuses work; no silent eviction resets idempotency or budget.
- One process on one host. The journal refuses a competing or stale owner
  lock; bounded operator reconciliation is needed after an unclean owner exit.
  Multi-replica leases and automated crash/failover recovery remain P6.

## Evidence ledger — only observed results

| Gate | Required observation | Current result |
|---|---|---|
| Focused source/build | P1/P2 regression, P3 protocol/lifecycle/journal negatives | Build PASS; 10 files, 388 passed / 2 existing skips. Full source + focused-test typecheck PASS; affected P3 retake 36/36 PASS |
| Real-PG gateway host | Card/answer commit before continuation; CAS, expiry, wrong owner, revoked membership/session; no approval/domain action | Five disposable cells PASS: positive, expired, Stop, logout, membership loss. Scripted provider transport; native NOT_RUN |
| Native question/reply | At most two actual POSTs; one card, real answer transaction, continuation END_TURN, persisted usage | PASS: exactly 2 HTTP 200 SSE POSTs, one card, END_TURN; canonical L1–L4 all PASS (20 checks); 6 PG usage revisions/facts and 2 final request receipts |
| Resume | Replay from durable cursor without an extra POST; unknown native outcome refuses resend | PASS: no-network protocol/OS-process handoff and real-PG consumer-cut/replay, including native; one resume, no third POST |
| Normal source gate | Existing hook, fresh/upgrade/restore and exact landed candidate | Enforced at landing; actual commit/log and final C4 recorded separately, not self-attested here |
| C4 | Exact-resource teardown, read-only capacity and secret scan | Native/offline C4 PASS: resources remaining [], secret scan PASS, root free 44.72%; final post-hook C4 still required |

The materializer currently exposes conversation and tool messages, not
interaction database rows. The adapter accepts answers only from the private
gateway callback and independently checks their bindings and current egress;
qualification must prove the actual transaction committed before the callback
and before native POST 2. No broader persistence proof is inferred from a
provider unit test.

## Retakes and evidence limits

The first offline cell built successfully but Vitest could not create its
cache under read-only dependencies. The retake used bounded, cell-owned
writable tmpfs overlays and passed; dependency bytes stayed read-only.
The first PG host incorrectly expected a card for the deliberately denied
no-consent turn. Negative-host receipt collection also used a nonexistent
`turn_attempts.created_at` column. Both qualification-only defects were fixed;
failed receipts remain alongside their passing retakes. Domain source was
unchanged. The additional test typecheck caught a self-referential mock's
missing return annotation; only that test annotation changed after the build.
Its full-source/focused-test typecheck and affected-file 36/36 retake passed before native dispatch.

The PG host uses real migrations, authentication/session cookies, gateway,
materializer, card/reply routes, persistence and usage facts. Its membership
fault removes one exact row only in its disposable DB. Provider production
code does not query or mutate domain rows. Native qualification reused the
same host with the official transport instead of scripted SSE.

The consumer-cut proof drops an already persisted terminal event at a completed
native safe point. It proves gateway resume/replay without a repeated POST;
it does not claim vendor TCP resumption. A separate no-network OS-process
handoff test restores the encrypted question and continues after its exact
answer. Mid-request uncertainty returns typed reconciliation without resend.

## Observed native qualification

Exactly two `claude-haiku-5-5` requests returned HTTP 200 SSE. The first
requested one clarification card; the real authenticated reply route committed
its answer and `CONTEXT_ONLY` checkpoint before POST 2. Continuation streamed
text and ended `END_TURN`. Wrong-owner and stale/closed replies were refused;
the exact duplicate reply returned its stored receipt without a second answer.
The injected consumer cut triggered one durable resume, with no extra POST or
duplicate card/event. No business tool, approval, source change or compute ran.
L4 used a configured revoked connection; it is not vendor-key revocation proof.

| Request | Input tokens | Output tokens | Cache read/write | Cost/cache outcome |
|---|---:|---:|---|---|
| Question | 4,175 | 229 | Reported 0 / 0 | UNKNOWN / UNKNOWN |
| Answer continuation | 4,502 | 21 | Reported 0 / 0 | UNKNOWN / UNKNOWN |

USD2.01024000 was reserved conservatively under the USD3 grant, using full
model-context and output bounds; it is not an invoice. Both request slots are
consumed. The two `dispatch-*-consumed.json` markers remain immutable: no P3
retry, reset or reuse of P1/P2 allowances is authorized.

Frozen provider code digest:
`a3bdf2b067c47dbe5864e9a65a5b8182afb82a1ceb9799a7acb3206b7efc202f`.
Compiled digest (1,037 files):
`7f4026e9e25f287d2faa2f6292cca359bb7d806394abfff0a3eed6e4fe52ba0f`.
The provider, gateway and materializer bytes used by the PG host stayed
unchanged across its passing cases; the final test-only return annotation
was typechecked and retested before native dispatch.

Private receipts under `/tmp/anpi-p3-t5t5p7vz/checks/`:

- `offline.result.json` / `.log`, `types.result.json` / `.log`: source build,
  focused regressions, focused-test types and final 36-test retake.
- `offline-positive/`, `offline-expired/`, `offline-stop/`,
  `offline-revoked-session/`, `offline-revoked-membership/`: real PG with
  scripted transport and exact-cell teardown; native NOT_RUN in each.
- `native/qualification.json`, `live-checks.json`, `consumer-cut.json`,
  `consumer-resume.json`, `interaction-checkpoints-before-continuation.json`,
  `final-usage.json`, `usage-receipts.json`, HTTP and consumed-slot receipts.
- `P3_NATIVE_C4_CLOSEOUT.json`: all owned cells removed and secret scan passed.
- `normal-commit.result.json`, `P3_FINAL_C4_CLOSEOUT.json`,
  `P3_PHASE_CLOSEOUT.json`: normal landing and final acceptance, produced
  separately from the committed tree. Until these pass, source acceptance is open.

## Exit

P3 closes only after its source/build, assigned native question/reply,
applicable lifecycle/negative gates, persisted receipts and final C4 pass.
Evidence reuse requires unchanged dependency hashes. Record every skip,
NOT_RUN, provider limitation and actual billing unknown honestly. P4 requires
a separate Bobby assignment; no native request can reuse the P1/P2 allowance.

## Official protocol references

- [How tool use works](https://platform.claude.com/docs/en/agents-and-tools/tool-use/how-tool-use-works)
- [Handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls)
- [Streaming](https://platform.claude.com/docs/en/build-with-claude/streaming)
