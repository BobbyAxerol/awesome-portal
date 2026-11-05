# ANPI-P5 — actual SSE truncation and explicit Haiku thinking

Status: `IN_PROGRESS / NATIVE_REVIEW_PENDING / NORMAL_HOOK_ENFORCED_AT_LANDING`.
Owner: Bobby. Integration only; P6 remains unassigned.
Date: 2026-11-06 Asia/Saigon; wire timestamps remain UTC.

## Current authority and immutable history

Bobby approved a replacement total P5 ceiling of **14 requests / USD14.15**.
Twelve dispatch markers are consumed; slots 13–14 are unused. Conservative
reservation: **USD12.09216**. Actual billed/cache cost remains UNKNOWN.
Earlier 5/6/7/9-call allowances are superseded, never reset or added together.
No new QuantBT compute, acceptance, deployment or source-branch write is allowed.

| Slots | Actual result |
|---|---|
| 1–2 | Native DRAFT preparation and receipt-before-continuation passed. |
| 3–4 | Evidence read, then END_TURN without submission; retained instructions were reference data. Review failed honestly. |
| 5–6 | Approved current-USER instruction reached the model; output ended at the 2048-token cap. No partial finding executed. |
| 7–8 | Two 200 SSE responses; a legitimate repeated read was rejected by the rigid qualification harness. Preserve the harness failure, not a provider-outage claim. |
| 9–10 | Flexible-read harness reached MALFORMED_TOOL_CALL. Raw SSE was not retained; the exact trigger remains unconfirmed. |
| 11–12 | Raw SSE retained owner-only. Slot 12 explicitly reports max_tokens, output 4096 and thinking_tokens 2850; incomplete tool JSON has no content_block_stop. No review output exists. |

Latest actual snapshot: `recovery-v1/checks/native-retry-remaining/post-review.dump`
under `/tmp/anpi-p5-ng2kjz_1`, checksum-bound. The same ordinal 3 review/task/turn
and all three model attempts remain retained. A future user-path retry creates
model attempt 4, not a fourth review or a replacement session.

The two approved actual QuantBT runs remain COMPLETED / COMPLETE / sealed.
Canonical counts remain one approval, one command and zero acceptances.
No additional compute was required for diagnosis or fixture rehearsals.

## Integration defect and bounded source correction

The integration missed Haiku 5.5's default adaptive thinking inside max_tokens.
The parser also tried to validate unfinished tool input before retaining the
final truncation reason and usage. This is an integration defect, not proof of
a provider outage or a successful review.

- Add optional server-held `anthropic_thinking=adaptive|disabled`, qualified
  only for `claude-haiku-5-5` official API-key connections. Omission preserves
  provider defaults; the setting grants no tool or permission. Capability
  revision binds it.
- Defer tool JSON parsing until a complete `tool_use` terminal. Explicit
  max_tokens may end an unfinished tool block without content_block_stop;
  retain final usage and return MAX_OUTPUT_TOKENS with no executable input.
  Other malformed/missing terminal cases remain refusals, and byte bounds stay.
- Record reported thinking_tokens as reasoning already included in output.
  Unknown remains null, reported zero remains zero; do not double-count.
- Bridge revision `anpi-p5.2`, usage mapping `anpi-p5.usage.1`; public provider
  contract remains 1.1.0. OpenAI/DeepSeek remain text-only.
- Preserve the middle-dot delimiter before the approved current-USER review
  instructions. The old appended period was consumed as part of a run_id by
  the S12 fixture, causing three correct scope refusals. Do not weaken the
  evidence/READY/output assertions to accommodate a malformed reference.

Official sources checked 2026-11-05UTC:
[Haiku 5.5](https://platform.claude.com/docs/en/models/haiku-5-5/overview),
[thinking](https://platform.claude.com/docs/en/build-with-claude/thinking),
[fine-grained tool streaming](https://platform.claude.com/docs/en/agents-and-tools/tool-use/fine-grained-tool-streaming).

## Qualification and source status

The full normal hook returned exit1: 1,942 contract tests passed; backend
14,461 passed / three failed / 27 skipped / one todo. The three failures are
in S12 review/retry fixtures. No commit landed, and this is not a passed source
gate. Retain `recovery-v1/checks/normal-commit.result.json` and its log.

The output-budget candidate lives in the owner-only
`recovery-v1/output-budget-fix/` cell. Exact wire replay has passed on slots 11
and12: valid call remains valid; slot 12 becomes MAX_OUTPUT_TOKENS with no
executable partial arguments. Source build and targeted test types passed. The affected 12 suites passed
373 tests with three existing skips. The focused S12 retake passed all three
previous failures, including actual PostgreSQL output persistence; 72 unrelated
cases were excluded by test selection. The delimiter-fix rebuild also passed. A fresh rehearsal from the latest
actual snapshot passed 14 checks using four SCRIPTED responses, zero new native
or compute calls, same review/task/turn and model attempt 4. Exact owned
cleanup passed. Frozen 3,560 source files and 1,037 compiled files bind the candidate
to code digest `a24729d9e94d0f43972233e68daea5e5cdeada98a935c5a6f7da139e50a19ccf`.
Initial test/type/replay failures remain retained separately.

Required receipts before another native call: `checks/final-qualification.result.json`,
`checks/actual-sse-replay.json`, `checks/review-format-regression/cell-result.json`,
the refreshed source/compiled manifests and a real-PG scripted retry from the
latest actual snapshot. Scripted responses must never be labelled native.

The full source hook must pass again on the combined final source/docs tree.
`NORMAL_HOOK_ENFORCED_AT_LANDING` means acceptance requires its captured exit 0,
exact landed tree, Bobby identity and source-only C4; it is not a current PASS.
No hook bypass, test suppression, contract/schema change or engine edit is used.

## Concrete additional allowance proposal — not authorized

Two approved slots alone cannot cover a fresh evidence read, submit and
continuation after the committed receipt. Hold slots 13–14 rather than start a
sequence that cannot finish under the current ceiling.

After the candidate gates pass, request a replacement total P5 cap of **17
requests / USD17.15**, allowing at most five remaining slots 13–17, same Haiku,
key/workspace and 4096 output cap, with explicit thinking disabled. Conservative
full reservation: USD12.09216 + 5 × USD1.01024 = **USD17.14336**; not an invoice.
Stop immediately when the actual review and post-receipt END_TURN pass.
The runner refuses before dispatch unless that exact new allowance is approved.
The current 14-request approval does not authorize 17.

No automatic network retry, extra compute, forced tool choice, finding
acceptance, production activation or P6 assignment is included.

## Exit and resource ownership

P5 remains open until native submission/committed receipt/continuation, actual
browser readout, the normal exact-tree source landing and final phase-wide C4
all pass. C4 must inventory base, recovery-v1 and output-budget-fix resources,
not just the earlier source cell. Retain evidence through P7 reconciliation;
bounded tmpfs PGDATA, HMD read-only, no public ports or shared-service mutation.
