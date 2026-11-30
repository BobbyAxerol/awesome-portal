# ANPI-P7 C2 native review — bounded failure and citation-delivery request

Status: **NATIVE_Q3_NOT_QUALIFIED / ALLOWANCE_EXHAUSTED**. P7 remains open.
Owner: Bobby integration. No promotion, runtime activation or new phase.

## Exact candidate and owner allowance

Native candidate C2 is `375a45e8dbf3e0ba7a0a4e60823d9d13917af760`, tree
`a84a5cc6d7fbf1d86e753490740017ddf1bb54c9`; both identities are
`BobbyAxerol <vugioan11022002@gmail.com>`. Its normal source hook passed:
1,942 contract tests and14,561 backend tests, retaining27 skips/1todo.
All4,610 runtime inputs match the compiled rehearsal snapshot. Compilation
was reused from that matching snapshot, not rebuilt for the native case.

Bobby approved the exact C2 packet on2026-11-07: at most7 additional Q3-only
Haiku5.5 requests, replacing the total allowance with25 requests/USD25.30,
no compute. Approval binds the source commit/tree, packet/proposal and both
runner hashes. Original18 slots and their raw responses remain byte-identical.
The packet's historical PROPOSED status is superseded by the separate approval
record; the approved immutable packet itself is not edited retroactively.

## Actual native result, not an offline substitute

The fresh C2 review used exactly7 native HTTP200 responses, slots19–25:

| New request | Actual model action / durable domain result |
|---|---|
| 1 | `research.read_evidence`, SUCCEEDED |
| 2 | `research.read_run_spec`, SUCCEEDED |
| 3 | `research.read_evidence`, SUCCEEDED |
| 4 | `profiles.read`, DENIED/EGRESS_POLICY_DENIED for PRIVATE_NOTES; no effect |
| 5 | `readouts.read`, SUCCEEDED |
| 6 | `reviews.submit`, FAILED/TOOL_ARGUMENTS_INVALID before effect |
| 7 | Corrected `reviews.submit`, still FAILED/TOOL_ARGUMENTS_INVALID before effect |

Request6 supplied null for five optional non-null observation links. The next
actual native submission omitted all five after receiving C2's safe feedback.
That is observed native correction, not proof of general model reliability.
Request7 retained `readoutsGetV1` in two observation refs. Those IDs violate the
advertised `^(research|aiNative)[A-Za-z0-9]{2,120}$` pattern. The actual canonical
Zod parser and the advertised schema agree; do not loosen either to admit them.

Both invalid submissions were durably FAILED/nonretryable/no-effect, without
a `reviews.submit` operation request or saved finding. The native model saw
the first validation failure; the cap then blocked the eighth local send
before HTTP. No response8, HTTP8 receipt or slot26 exists. Harness `body_count=8`
counts that blocked local attempt; actual native requests are7, not8.

Final review `rvw_u63fa5heob6l4v4634uo` is FAILED_PROVIDER/REVIEW_TURN_FAILED,
output null, not READY. The attempt's PROVIDER_UNAVAILABLE terminal label is
caused by the local allowance guard, not evidence of an Anthropic outage.
Source checks, saved AGENT/PROPOSED findings and post-receipt END_TURN were
**not reached**. The typed DENIED/FAILED continuation guard did not regress.

## ANPI-CITATION-01 — canonical read citation is not delivered to the model

Owner/action: Bobby integration/provider + accepted AI Native gateway owner;
Codex should read this request before another paid Q3 or a source correction.
Implementation is **not applied** by this receipt. Preserve the source branches.

Minimal repro at C2:

1. `memory/memory.tools.ts`, `readReadout`, creates a validated READ_RECEIPT card
   with `operation_id: aiNativeReadoutGetV1` and the actual scoped ref/time.
2. `gateway/agent-gateway.ts`, successful ToolResult assembly, forwards
   `output.content` to the model; the canonical card is persisted separately.
3. The captured native readout tool result contains no `aiNativeReadoutGetV1`.
   The checkpoint card does contain it. Review refs require a valid operation ID.
4. Native invented `readoutsGetV1`; both exact canonical parser and advertised
   pattern reject it. A schema-only replay changing just the two IDs to the
   actual card's operation ID parses successfully. Source checks on that
   corrected payload are NOT_RUN; it is not a successful native review.

The metadata omission is directly observed; whether it caused the model to
guess is an inference, not established by a controlled native comparison.

Expected: authorized read results expose a bounded, explicit citation derived
from their **actual validated READ_RECEIPT**, so the model can copy rather than
guess operation/ref/time. Do not generate a second handwritten operation map,
invent provenance, infer missing refs or silently repair native submissions.

Smallest proposed source change: supply a typed, bounded citation beside the
existing tool-result content at the gateway/provider boundary, using only the
validated card's operation ID, ref, read time and completeness/truncation
metadata. Exact hunk/contract compatibility needs review before implementation.
No schema/permission/egress widening, new read, new effect or new provider call.
Do not blindly serialize the whole card, use model-supplied IDs as authority,
mark the added text trusted instructions, or displace content bounds.

Required tests before a new candidate/native allowance:

- Same committed receipt/citation reaches native continuation and durable replay.
- IDs/refs come from the actual validated card, never native arguments or guesses.
- Existing egress/consent/scope checks still run first; denied PRIVATE_NOTES
  yields its typed refusal, not a leaked profile/card or fabricated citation.
- Missing/non-read cards stay honestly absent; content remains untrusted and
  bounded, including truncation, nulls and hostile retrieved text.
- No argument repair, executor invocation on failed args, duplicate effects,
  source-check weakening or token/usage counter reset.
- Rehearse the actual captured C2 payload offline, then pin a clean source
  successor through the normal hook before any separately approved native run.

Current fallback: Q3 is unavailable/not qualified, no retry or budget escalation.
This is not a request to repeat the unchanged paid chain or approve a new cap.

## Usage, safety and evidence

All25 raw native responses reconcile to75 cumulative durable usage rows,
deduplicated to25 provider requests. Every old failed attempt remains included.
Reserve USD25.25600 is below the approved USD25.30 cap. Official-rate token
estimate USD0.0540219 is **not an invoice**; invoice/cache outcome UNKNOWN.
The rate basis is the checked official Haiku5.5 standard/global pricing; native
cache quantities were zero and thinking disabled. No savings claim.

New QuantBT compute, Apply, acceptance, approval and dispatch:0. Only the
isolated review/session/consent and existing sealed P5 evidence were used.
The run producer stayed disabled in the metadata service; no production flag
or source worktree was touched. No automatic retry, slot26 or further allowance.
An independent read-only before/after dump comparison confirms identical
row counts and row hashes across seven effect-bearing tables: profile records,
profile revisions, decision states, approvals, dispatch commands, Research runs
and Research jobs. The first comparison guessed wrong table names and failed;
the migration-derived exact-name retake passed, not silently treated as first-pass.

Private evidence root `/tmp/anpi-p7-kzguozp2/qualification/`:

- `q3-c2-v1/owner-q3-c2-allowance-approval.json`, immutable packet/proposal,
  `NATIVE_Q3_RESULT.json`, `NATIVE_FAILURE_ANALYSIS.json`.
- `q3-c2-v1/USAGE_C2_RECONCILED.json`, `SECRET_SCAN_C2.json`,
  `C4_NATIVE_C2.json`, `SNAPSHOT_NO_EFFECT.json` and their diagnostic scripts.
- `native-q3-c2-owner25-v1/` contains original SSE, HTTP receipts, checkpoints,
  final review/attempt, the pre-HTTP cap refusal and the failure DB snapshot.
- Earlier C2 offline acceptance remains OFFLINE_ONLY, not native qualification.

Native-slice C4 and provider-key value scan PASS: exact owned containers and
networks absent, no public ports, cookie/CSRF removed and ephemeral journal key
destroyed; root38.2% free at teardown, NO_ACTION_NEEDED. Retain owner-only
evidence through review; never commit keys, raw logs, snapshots or generated
reports. Phase-wide C4 is not closed while native Q3 remains unqualified.

## Tracking, rollback and remaining gate

This follow-through changes tracking only; C2 runtime/kernel/engine and both
source branches remain unchanged. Its tracking commit requires the normal
hook, exact landed tree/identity and cleanup receipts; a running hook is not
PASS. Native receipts remain bound to C2, not relabeled for a later source.

P7 closes only after native READY -> all required source checks PASS -> durable
submit receipt -> native END_TURN, then normal tracking/handoff and final C4.
No new phase, Research promotion, push or activation is authorized. The B to
Research handoff stays draft/unqualified. Preserve source T98257712/R2faa8968
and reconcile any future target delta only for separately authorized promotion.
