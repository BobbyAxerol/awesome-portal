# ANPI-P5 — actual SSE truncation and explicit Haiku thinking

Status: `SOURCE_COMMITTED / NATIVE_REVIEW_PASS / FINAL_CLOSEOUT_ENFORCED_AT_LANDING`.
Owner: Bobby. Integration only; P6 remains unassigned.
Date: 2026-11-06 Asia/Saigon; wire timestamps remain UTC.

## Current authority and immutable history

Bobby approved the replacement total P5 ceiling of **17 requests / USD17.15**
before new dispatch. Exactly **15** immutable markers are consumed; **16–17
remain unused**. Conservative reservation **USD15.12288**; billed/cache cost
UNKNOWN. Earlier ceilings are superseded, never reset or added together.
Native review passed and further calls are stopped. No new QuantBT compute,
acceptance, deployment or source-branch write is allowed.

| Slots | Actual result |
|---|---|
| 1–2 | Native DRAFT preparation and receipt-before-continuation passed. |
| 3–4 | Evidence read, then END_TURN without submission; retained instructions were reference data. Review failed honestly. |
| 5–6 | Approved current-USER instruction reached the model; output ended at the 2048-token cap. No partial finding executed. |
| 7–8 | Two 200 SSE responses; a legitimate repeated read was rejected by the rigid qualification harness. Preserve the harness failure, not a provider-outage claim. |
| 9–10 | Flexible-read harness reached MALFORMED_TOOL_CALL. Raw SSE was not retained; the exact trigger remains unconfirmed. |
| 11–12 | Raw SSE retained owner-only. Slot 12 explicitly reports max_tokens, output 4096 and thinking_tokens 2850; incomplete tool JSON has no content_block_stop. No review output exists. |
| 13–15 | After source hook and explicit allowance approval: read actual evidence → source-checked proposed submission → END_TURN after committed receipt. All three actual HTTP200 SSE responses; native 13/13 PASS, review READY. |

Latest successful actual snapshot:
`recovery-v1/output-budget-fix/checks/native-thinking-disabled/post-review.dump`
under `/tmp/anpi-p5-ng2kjz_1`, checksum-bound. The failed snapshot at
`recovery-v1/checks/native-retry-remaining/post-review.dump` remains retained.
Actual user-path retry kept ordinal 3, same review/task/turn and created model
attempt 4. It did not create a fourth review or a replacement session.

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

The earlier full normal hook returned exit1: 1,942 contract tests passed; backend
14,461 passed / three failed / 27 skipped / one todo. The three failures are
in S12 review/retry fixtures. No commit landed from that failed invocation; it is not a passed source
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

All dispatch prerequisites passed before slots 13–15: affected tests/types,
source build, actual SSE replay, focused S12 retake, real-PG scripted retry and
exact frozen source/compiled manifests. The subsequent unchanged full normal
hook landed **`b53704565f305db73e4d40a74ba671332a31cf0c`**, tree
`092714a57ad31673fceb17661c1cb539b4fee162`: **1,942 contract / 14,490 backend**
tests passed (27 skips, one todo), correct Bobby identity, clean tree and
source-only C4 PASS. The earlier failed hook is not substituted for this result.

## Approved replacement allowance and actual native result

Owner approval is persisted as OWNER_APPROVED in
`recovery-v1/output-budget-fix/checks/thinking-disabled-allowance.json`.
At most five new slots 13–17 were allowed, same Haiku/key/workspace, cap 4096,
explicit thinking disabled. The full 17-slot conservative reservation would be
USD17.14336; only three were needed. Final 15-slot reservation is USD15.12288;
actual billed/cache cost stays UNKNOWN. There is no automatic network retry.

Review `rvw_gsjgqlu7h7mnflsg5qsi` is READY. Observation
`obs_qgzmbvzt4coeghubnmgu` is AGENT/PROPOSED; five source checks PASS and prose
UNVERIFIED. All committed output/receipt bytes matched before continuation.
Native13/13 checks PASS; 41 usage receipts/facts persisted. Canonical counts stay
one approval, one command, zero acceptances. No more compute or native calls.

## Browser, resource ownership and exact final closeout

The actual successful native snapshot passed 7 functional browser checks,
reload and no page errors, with zero model/compute/accept POSTs. Visual review
also found ANPI-P7-UI-01: at 390px the unchanged Layers/Agent widths clip review
and composer. Mobile responsive gate NOT_ACCEPTED; owner Bobby
integration/frontend, required P7 qualification before final promotion.

Native/browser owned cleanup PASS. Phase-wide operational C4 removed all exact
owned cells across all three private roots; root 43.41% free, NO_ACTION_NEEDED.
Retain owner-only SSE, snapshots and artifacts through P7; no public ports,
shared-service mutation or broad pruning. HMD remains read-only.

The [final closeout packet](ANPI_P5_NATIVE_REVIEW_AND_PHASE_CLOSEOUT_2026-11-06.md) indexes the successful native
and browser receipts and source tree. P5 closes only when its docs-only commit
also passes the unchanged normal hook and `checks/P5_PHASE_CLOSEOUT.json`
records PASS/phase_closed=true on that clean exact tree. An absent or failed
receipt keeps the phase open. P6 is unassigned; unused slots 16–17 do not carry
to a new phase. Production stays off and source branches remain unchanged.
