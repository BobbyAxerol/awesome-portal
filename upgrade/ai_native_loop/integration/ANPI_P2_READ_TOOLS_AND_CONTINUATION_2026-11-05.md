# ANPI-P2 — Anthropic read tools and stepwise continuation

Status: `NATIVE_READ_CONTINUATION_PASS / C4_PASS / NORMAL_HOOK_ENFORCED_AT_LANDING`.

This packet records observed focused/native evidence. Source acceptance is
conditional on the normal-hook commit landing with unchanged provider inputs;
`/tmp/anpi-p2-5s9z45ps/checks/normal-commit.result.json` and
`P2_PHASE_CLOSEOUT.json` attest that separately after the transaction. An
uncommitted candidate or missing/failed landing receipt does not close P2.

## Assignment and frozen boundary

Bobby assigned P2 on `chore/ai-native-integration-20261104` after P1 closed at
`15f6632e04c2cd107a623b233cbfef74e77efd08`. He separately approved **USD3,
at most two inference requests**, using `claude-haiku-5-5` and the existing
workspace-scoped official Anthropic key. This is a new grant; P1's consumed
marker and allowance remain untouched. No P3–P7 assignment, source-branch
write, shared-cell activation, deployment, push or Research promotion follows.

Authority: Unified §15.2/§15.4, the A4 next-action guide §§6–7/11 and the
received `PROVIDER_INTEGRATION_KIT.md`. Thanhvuong retains gateway, catalog,
materializer, authorization, checkpoints, domain tools and UI ownership.

Private evidence root: `/tmp/anpi-p2-5s9z45ps`. Its disposable PostgreSQL and
Node cells have no published ports, no production mounts, and exact owned
resource cleanup. Only the selected credential enters the native cell over
stdin. The environment file is neither copied into a test cell nor versioned.

## Implementation

- `read_tools_enabled` is an optional boolean on an individual connection,
  absent/false by default. Only the Anthropic API-key transport accepts true.
  Capability revisions include adapter/policy/opt-in identity. OpenAI and
  DeepSeek retain their P1 text-only behavior.
- Only `READ_AUTHORIZED` entries in the current materializer output become
  native tools. Dotted catalog names map to deterministic native aliases;
  aliases resolve only inside that attempt's offered subset. The gateway
  still validates arguments, scope, pins, task/mode, consent and flags. The
  provider imports its existing pure argument parser read-only to compare
  canonical checkpoint arguments (for example, trimmed search text); no domain
  parser or executor is copied or changed.
- At most one call per step and eight tool steps per process-local turn.
  Partial JSON, malformed/parallel calls, unknown aliases, truncated tool
  responses and EOF cannot emit `tool.call.completed`.
- A native `tool_use` response becomes `AWAITING_TOOL_RESULTS`, not completion.
  The same handle continues with the exact previous event sequence and the
  next step index. Signed/redacted thinking stays in private native history,
  never in bridge events or usage receipts.
- `submitToolResults` checks complete batch identity and freshly pulled
  committed request/result content. A successful result needs a receipt ref.
  The private gateway callback supplies that ref; the materializer port does
  not expose checkpoint IDs, so the adapter does not independently query a
  database to validate it. The native host verifies actual receipt/checkpoint
  linkage in PostgreSQL before the second POST.
  Results remain `UNTRUSTED_TOOL_OUTPUT`; failed/denied reads become native
  error results. Partial/truncated evidence is preserved verbatim.
- During an active turn, an identical accepted submission is acknowledged as
  duplicate without reopening a step; closed/revoked turns refuse submission. A differing replay is refused. This does not implement
  durable provider replay, restart recovery, resume or an automatic retry.
- Each continuation rechecks actor/connection and pulls content again at
  the final egress boundary. It consumes a new request and full pricing
  reservation. Tool-result-committed failures require receipt reconciliation;
  they never claim no side effect. There is no fallback provider/model.
- Usage receipts keep distinct provider-request refs and globally increasing
  revisions/receipt IDs; quantities remain cumulative per native request.
  Cost and cache evidence retain truthful P1 unknowns.

## Verification and native trial

Observed on the frozen candidate code digest
`88bd5eb43321bef8f17461358a9a0727039a2ba5fc3daa3dc64a7601618e4c40`:

| Gate | Result / precise scope |
|---|---|
| P1 regression + P2 protocol tests | 59 + 32 tests PASS |
| Shared gateway/materializer/provider/continuation/conformance | Combined focused run: 9 files, 297 PASS / 2 existing skips; no new skip |
| TypeScript application build | PASS with the repository's 2,304 MiB Node heap setting |
| Real PostgreSQL host, scripted provider transport | Positive read, invalid arguments and unavailable reader: each PASS; native NOT_RUN in these three cells |
| Native Anthropic roundtrip | Exactly 2 POSTs, both HTTP 200 SSE; one `research.list_runs`, one continuation, `END_TURN` |
| Canonical native L1–L4 | All PASS, reused existing host checks; L4 uses a configured revoked connection, not vendor-key revocation |
| Checkpoint ordering | Actual TOOL_REQUEST and TOOL_RESULT committed before POST 2; operation receipt points to the request checkpoint |
| Usage persistence | 6 cumulative/final revisions and 6 typed fact rows; 2 distinct FINAL native-request receipts |
| Native cell C4 | PASS; all exact owned cells/networks removed, no key in receipts; root 44.87% free at this snapshot |
| Normal source landing | Enforced by the existing commit hook; the external receipt records the actual result, never inferred from the native trial |

The native read used the real Run Library reader and fresh PostgreSQL scope:
`source_kind=REAL`, operation `researchRunLibraryListV1`, 0 rows,
`complete=true`. No QuantBT run or historical performance was fabricated.
No inference retry was performed. Both P2 dispatch markers remain consumed;
P1 markers remain unchanged. No more P2 inference allowance remains.

The native policy explicitly required session consent for CONVERSATION,
WORKSPACE_REFERENCE and AGGREGATE_METRICS. SOURCE, BAR_WINDOWS, PRIVATE_NOTES
and ATTACHMENTS stayed denied. Run Library belongs to AGGREGATE_METRICS: the
first offline composition correctly refused the inherited P1 policy until
the dedicated P2 policy and session consent used that received classification.
No shared policy or domain classification changed.

Final usage per native request:

| Step | Ordinary input | Output | Cache read/write | Cost / reasoning detail |
|---|---:|---:|---|---|
| Read request | 10,663 | 74 | Reported 0 / 0 | UNKNOWN / UNKNOWN |
| Result continuation | 11,339 | 167 | Reported 0 / 0 | UNKNOWN / UNKNOWN |

The USD3 cap reserved USD2.01024000 conservatively for the two requests using
the full 1M context and 2,048 output tokens each, with the maximum reviewed
cache-write/input and output rates. This reservation is not actual billed
cost. Cache support/outcome stay UNKNOWN; no cache-hit benefit is claimed.
Signed thinking preservation is covered by protocol fixtures; no claim that
the native model necessarily emitted a thinking block is inferred from them.

An initial standalone build hit Node's default heap limit before tests; the
repository's existing heap setting resolved that. One new-code narrowing
error was corrected before the frozen PASS build. Failed offline host setup
receipts are retained beside the passing runs. They consumed no native POSTs.

Private receipts under `/tmp/anpi-p2-5s9z45ps/checks/`:

- `offline-final.result.json`, `offline-final.log`: focused source/build proof
  and compiled JavaScript hashes; no provider key or network.
- `offline-positive/`, `offline-invalid-args/`, `offline-unavailable/`:
  canonical host rows, real-PG checkpoints and exact-cell cleanup receipts.
- `native/qualification.json`, `native/live-checks.json`,
  `native/tool-checkpoints-before-continuation.json`, `native/final-usage.json`,
  `native/usage-receipts.json`, `native/native-http-1.json` and `native-http-2.json`.
- `native/dispatch-1-consumed.json`, `native/dispatch-2-consumed.json`:
  durable consumed slots, never removed/reset for a retry.
- `P2_NATIVE_C4_CLOSEOUT.json`: exact-resource, capacity and secret-scan receipt.
- `normal-commit.result.json`, `P2_PHASE_CLOSEOUT.json`: normal landing and final
  phase acceptance, produced separately from the committed tree.


## Official protocol references

- [Define tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools)
- [Handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls)
- [Streaming](https://platform.claude.com/docs/en/build-with-claude/streaming)
- [Thinking with tool use](https://platform.claude.com/docs/en/build-with-claude/thinking#thinking-with-tool-use)
- [Haiku 5.5](https://platform.claude.com/docs/en/models/haiku-5-5/overview)

## Exit and coordination

P2 closes only after source tests/build and the normal hook pass, the assigned
native read/continuation and persisted receipts pass, and exact-resource C4
passes. Report remaining limitations explicitly. P3 remains a separate Bobby
assignment. No accepted Thanhvuong or Research implementation is modified by
this provider-owned slice.
