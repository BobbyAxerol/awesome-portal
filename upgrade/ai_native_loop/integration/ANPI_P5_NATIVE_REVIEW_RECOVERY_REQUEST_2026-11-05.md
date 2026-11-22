# ANPI-P5 native review recovery — concrete owner decision

Status: `SOURCE_COMMITTED / NATIVE_REVIEW_PASS / FINAL_CLOSEOUT_ENFORCED_AT_LANDING`.
Worktree: `portal-ai-native-integration`, branch
`chore/ai-native-integration-20261104`, parent
`fb11cee18d04b999d63416b7f1e80430b455b500`.


> Current result (2026-11-06 Asia/Saigon): source `b53704565…` passed the
> full normal hook. Bobby approved 17 requests/USD17.15 total; native review
> passed on slots 13–15, so15 are consumed and16–17 remain unused. Reservation
> USD15.12288; actual bill UNKNOWN. The dated entries below remain historical,
> not dispatch authority. See the [final closeout packet](ANPI_P5_NATIVE_REVIEW_AND_PHASE_CLOSEOUT_2026-11-06.md)
> for 13 native checks, 41 receipts/facts, 7 functional browser checks and the
> final docs-hook/C4 acceptance predicate. Mobile debt ANPI-P7-UI-01 remains
> open for P7; P6 is unassigned. No more native or compute calls are needed.


## Observed result, not an inferred transport failure

The approved manual baseline and exact-plan QuantBT runs completed with sealed,
complete evidence. The native DRAFT and its continuation passed. The first
native review then used two requests (slots 3 and 4):

1. Haiku called `research.read_evidence` for
   `rrun_c853eb71619fcad18771b9148d6965ee`. The real gateway committed its result.
2. On continuation, Haiku ended without `reviews.submit`. The attempt is
   `COMPLETED / END_TURN`, but the review is correctly
   `FAILED_PROVIDER / REVIEW_OUTPUT_MISSING`, with no output or proposed record.

Review: `rvw_ha7yh4wrbfplnckp5lxz`; task:
`tsk_a7a3tkjsosulpc3bwea3`. The model explicitly said it treated the retained
submission instructions as task data rather than a direct user request.
The qualification harness's stopped setup message was therefore not a valid
way to deliver the intended instruction. It dispatched no provider request.
This failed attempt is retained and is not relabelled as a successful review.

Evidence: `/tmp/anpi-p5-ng2kjz_1/checks/review/` and
`checks/diagnose/model-end-turn.json`; four native slots consumed in total,
actual billed cost unknown. Slot 5 is unused. No new run, approval or command
was created by review. Existing domain refusal behavior worked correctly.

## Owner-approved integration correction

Bobby explicitly approved this `reviewTurnText` hunk and then authorized
correcting received implementation in integration. This records the concrete
handoff under `CLAUDE.md` §9 and Unified §15. The Research and Thanhvuong source
branches are unchanged. Only this function changes in the received domain;
policy, skill, tool schemas, evidence checks and permissions retain their bytes.

Owner-approved target:
`apps/control-api/src/ai-native/memory/reviews.service.ts`, `reviewTurnText` only.
Keep the existing action label and exact experiment/plan/run scope. Append to
that current, server-generated USER turn:

> Read canonical evidence for this review scope, then use reviews.submit to
> store source-checked proposed findings. After its committed receipt arrives,
> acknowledge the proposal and end the turn. Do not approve, dispatch or rerun
> QuantBT, and do not accept findings or upgrade claims. Missing evidence is
> an absence, never an invented value.

This clarifies the existing user action; it grants no new tool or permission.
It does not promote retained conversation, source, tool output, logs or
reference blocks into trusted policy. Do not edit core policy, skill versions,
tool schemas, review acceptance, finding checks, run admission or the engine.
Do not force a tool choice in the native adapter or inject post-hoc evidence.

Validation for the candidate: actual PG review request retains exact scope;
normal user action supplies the current text; foreign actor and missing evidence
still fail closed; scripted gateway submits a value checked against the real
revision; wrong decimal/revision are refused; proposals stay AGENT/PROPOSED and
prose UNVERIFIED; receipt precedes continuation; browser reload shows the state.
Then run the affected review/provider tests and the normal source hook.

## Native allowance required after the candidate passes

A clean review attempt needs at least three requests: read actual evidence,
submit findings, continue after the persisted receipt. Four calls are already
consumed. Do not reuse/reset them and do not make a sixth call under the
existing five-call ceiling.

Bobby approved the replacement P5 ceiling: **at most seven native requests total and
$7.10 total**, same `claude-haiku-5-5`, workspace and custody. The conservative
full-context reservations are seven × $1.00512 = **$7.03584**. This is a
reservation ceiling, not an assertion of actual charges. No new compute,
automatic retry, production activation, source-branch write or P6 is included.

## Actual recovery after owner approval

The exact appended instruction reached the current USER turn. Slot 5 read
canonical evidence successfully; slot 6 returned HTTP 200 SSE and terminated
at MAX_OUTPUT_TOKENS under the configured 2048-token output cap. Review
`rvw_kbovam65jrvv2kw4tn7y` (ordinal 2) correctly remains
FAILED_PROVIDER / REVIEW_OUTPUT_MISSING. No partial tool argument or review
output was committed. Six phase slots are consumed; slot 7 remains unused.

Affected build/tests: 347 passed, 3 skipped. Source/test typecheck and 25 P5
provider tests passed. PG refusal/no-write/scripted review passed 19 checks;
negative evidence unavailability uses a controlled reader on actual PG scope
units, never a replacement for the actual positive/native reader. The actual
MAX_OUTPUT snapshot passed seven desktop/mobile/reload browser checks. Its
18 usage receipts and 18 facts are retained. No new compute/acceptance occurred.
Evidence: `/tmp/anpi-p5-ng2kjz_1/recovery-v1/checks/`.

Two zero-native harness preflights are retained: an HTTP-only fault did not
cover PG-retained evidence, and an overly strict guard rejected legitimate
`tool_choice: auto`. Both were corrected and rehearsed without consuming a
native slot. Automatic selection is permitted; forced tool choice is refused.

The earlier full source hook was CANCELLED_SUPERSEDED, without landing a
commit, because it did not include this approved correction. It is not a
passed gate. A full normal hook must run on the combined reviewed candidate;
its authoritative result is `recovery-v1/checks/normal-commit.result.json`.

## Historical nine-request proposal (superseded by later approvals)

One remaining slot cannot complete canonical read → reviews.submit → native
continuation after a committed receipt. A concrete new request is pending:
**at most nine requests / USD 9.10 total**, with only slots 7–9 remaining and
4096 output tokens for that private connection. This is the existing schema
ceiling, not a schema/default/production change. Six prior reservations total
USD 6.03072; three at 4096 would reserve USD 3.03072; full-phase ceiling
USD 9.06144. Actual billed/cache cost remains UNKNOWN.

The 4096 configuration already passed a separate 19-check offline rehearsal.
Do not dispatch slot 7 without the actual replacement-budget approval. A
future attempt must retain the failed ordinal-2 snapshot and exact evidence,
keep all existing checks and leave findings AGENT/PROPOSED with UNVERIFIED
prose. No new compute, force-tool, finding acceptance, source-branch write or
P6 is included.


## Final native qualification and closeout — 2026-11-06

The replacement 17-request/USD17.15 approval was recorded before dispatch.
Source `b53704565f305db73e4d40a74ba671332a31cf0c` passed 1,942 contract and 14,490
backend tests under the full normal hook; earlier cancelled/failed hooks remain
historical evidence. Slots 13–15 read actual canonical evidence, submit a
source-checked proposed observation and reach END_TURN after committed receipt.
Review `rvw_gsjgqlu7h7mnflsg5qsi` is READY; 13 native checks PASS,41 usage
receipts/facts persisted. No new compute or finding acceptance occurred.

The actual native snapshot passed 7 browser functional checks. This does not
accept the 390px layout: unchanged pane widths crop review/composer, recorded
as ANPI-P7-UI-01 for P7 frontend qualification. All native/browser owned cells
were removed; operational C4 PASS at43.41% root free. Stop at 15/17 native calls,
USD15.12288 reserved, bill UNKNOWN. Slots16–17 remain unused.

The [final packet](ANPI_P5_NATIVE_REVIEW_AND_PHASE_CLOSEOUT_2026-11-06.md) records exact run/revision, source tree,
normal docs-hook/final C4 receipts, mobile debt and next-phase boundary. A
started docs hook is not phase closure; only the final PASS receipt closes P5.
