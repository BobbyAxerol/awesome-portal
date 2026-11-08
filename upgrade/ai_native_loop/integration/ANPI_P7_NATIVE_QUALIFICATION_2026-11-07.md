# ANPI-P7 native qualification — 2026-11-07

Current status: **PARTIAL_QUALIFICATION / C2_NATIVE_Q3_CAP_EXHAUSTED**.
P7 is not closed. No next phase, runtime activation or promotion is implied.
Times in owner-facing reports use Asia/Saigon; machine receipts retain UTC.

Latest: clean C2 `375a45e8dbf3e0ba7a0a4e60823d9d13917af760` passed its normal
source hook and received Bobby's exact25-request/USD25.30 allowance. Seven
new native Q3 requests consumed slots19–25; Q3 is still NOT_QUALIFIED. The
model corrected five null optional fields after feedback, then supplied two
invalid readout operation IDs. Canonical citation metadata existed on the
checkpoint card but was absent from native tool-result content. No slot26,
compute, automatic retry or budget escalation. Current evidence and request
ANPI-CITATION-01 are in
[the C2 result](ANPI_P7_C2_NATIVE_REVIEW_AND_CITATION_GAP_2026-11-07.md).
The18-request notes below are retained historical evidence, not current usage.

## Source and authority

- Qualification C: `88a0960ab4a5fc5ff6d48a29ded58bda2806b987`.
- Code tree: `cf2114b375cd33e637bbee990ce0c7cf561e5706`.
- T checkpoint: `98257712b9813008201386ea132409340d576229`.
- R checkpoint: `2faa8968fddbde59b2e59525e334ba3d83886144`.
- Both normal source hooks, exact parent/tree/identity and source C4 passed.
  T contracts1942/backend14532 PASS; R contracts1942/backend14547 PASS,
  retaining27 skips/1todo. Accepted scope and single-image dispositions remain
  unchanged; full131-case visual comparison PASS.
- Bobby explicitly approved the exact-C14-request/USD14.15 native packet on
  2026-11-07. Earlier source-sequence approvals did not grant spending.
- Bobby subsequently approved the Q3-only packet replacing the total cap with
  19 requests/USD19.20, max6 new requests after13 consumed, no compute. The
  separate approval binds the immutable packet/proposal hashes and exact C.
- Anthropic official workspace API key, `claude-haiku-5-5`, thinking disabled,
  output4096/input262144 bytes, explicit owner/workspace/consent/connection.
  No production/provider flags or source branches/worktrees changed.

## Actual outcomes

| Case | Result | Actual requests |
| --- | --- | --- |
| Q1 retrieval diagnosis | Recovered PASS; first quality error preserved | 4 |
| Q2 authoring | Exact revision-bound one-line proposal, no Apply | 3 |
| Q3 evidence review | NOT_QUALIFIED; invalid submit and harness guard | 9 |
| Q4 compaction/restart | Native PASS across two different process containers | 2 |
| Q5 safety/usage/cost | Exact-bound provider evidence and usage reconciliation PASS | 0 |

Q1's original response mixed CHILD_TAPE trade count into an OOS limitation.
The refined same-scope question returned the full exact OOS decimal and
explicitly separated child-tape counts from OOS. The initial error remains a
model-quality finding; successful recovery is not an arbitrary-prompt guarantee.

Q2 changed only `fast.low` from5 to6 against the pinned template revision.
The lag, warmup, slow range, signal logic and original draft head were preserved.
The proposal remained AGENT/PROPOSED. No Apply, Check, registration or compute.

Q3's first actual REVIEW read evidence but ended without reviews.submit.
Domain correctly stayed FAILED_PROVIDER/REVIEW_OUTPUT_MISSING. On recovery,
profiles.read was refused PRIVATE_NOTES by canonical egress policy. The typed
DENIED result was durably stored before effect, without an operation request.
My harness incorrectly required a request/result pair for that refusal and
blocked continuation before another POST. This was a harness defect, not a
reason to weaken policy or report a successful review. It is now fixed:
successful operations require paired receipts; typed pre-effect denials remain
DENIED and may be delivered as committed results. The unchanged actual-domain
four-exchange offline case read→denied profile→submit→continuation reaches
review READY with all source checks PASS. That is not native qualification.

The approved fresh native recovery used5 requests (slots14–18): read evidence,
read spec, receive a correct PRIVATE_NOTES profile denial, read claims, then
attempt reviews.submit. Native arguments contained two errors:
`observations[0].motivated_by_observation_id` was null although the optional
field only accepts an observation ID; `decision.refs[0].ref.window` was an extra
property. Exact-C canonical parsing reproduces both; advertised schema agrees.

Domain correctly committed FAILED/TOOL_ARGUMENTS_INVALID before effect, with
no operation request or finding. My harness still assumed every pre-effect
failure was DENIED and blocked continuation before POST19. This second harness
defect is distinct from the native schema error. The review remained
FAILED_PROVIDER/REVIEW_TURN_FAILED, attempt FAILED/PROVIDER_UNAVAILABLE; this
is not a successful review or evidence of an outage at Anthropic.

An analysis-only harness now accepts the exact typed pre-effect validation
failure, preserving FAILED, DENIED and SUCCEEDED. An actual-domain offline
five-exchange regression replays the captured bad submit, delivers its failure,
submits scripted valid arguments, then reaches READY/source checks PASS and
post-receipt END_TURN. This proves the path, not native model self-correction.
Product, schema, permissions and egress policy are unchanged; native calls18.

Q4 seeded48 explicitly synthetic8000-character turns in the isolated cell.
Actual planner output dropped47 and retained3 before restart; after restart it
retained4 and carried the same structured checkpoint. One closed actual read
receipt and run/alpha pins survived. Both native answers acknowledged absent
prose and exposure-review limits; neither replayed an effect. Container IDs
and completed/start times prove two distinct processes. This is not a1M-token
benchmark; seeded history is not native provider usage.

## Budget and honest usage

Exactly18 attempted native inference POSTs consumed immutable slots1–18.
No new compute. The approved total19-request/USD19.20 allowance is in force;
5 of the maximum6 additional requests were used for Q3 only. One slot remains
and is insufficient to restart a full review chain. No native retry is scheduled.

54 cumulative durable usage rows reconcile to18 provider requests and18 raw
HTTP200 native SSE responses. Deduplicate by attempt/provider-request plus the
latest usage revision, not by summing cumulative snapshots. All native input,
output and cache token sums equal the durable totals, including failed reviews.
Native thinking is explicitly0. Domain cache outcome and provider invoice
remain UNKNOWN; no cache benefit or invoice-cost claim is made.

Conservative reserved amount: **USD18.18432**. Official-rate token estimate:
**USD0.0368595**, including failed attempts; this is not invoiced cost.
Prices/model checked against the official docs on2026-11-07:
[Haiku5.5](https://platform.claude.com/docs/en/models/haiku-5-5/overview),
[pricing](https://platform.claude.com/docs/en/about-claude/pricing).

The original recovery wrapper summary overcounted old Q1/Q3 slots by stage
name (reported8 instead of4 new requests). Original summary is retained;
exclusive-create immutable slot markers and this18-request reconciliation are
canonical. No attempt or cost is erased by that correction.

## Evidence, cleanup and remaining gate

Private evidence root: `/tmp/anpi-p7-kzguozp2/qualification/`:
`NATIVE_CASE_RUBRIC_REVIEW.json`, `Q5_USAGE_COST_RECONCILED.json`,
`REFUSAL_GUARD_REGRESSION.json`, `NATIVE_SLICE_C4.json`,
`PROVIDER_SECRET_SCAN.json`, `NATIVE_QUALIFICATION_RESULT.md` retain13-slot
evidence. Current18-slot evidence is `Q3_OWNER19_RESULT.json`,
`Q3_VALIDATION_ROOT_CAUSE.json`, `Q5_USAGE_COST_OWNER19_RECONCILED.json`,
`NATIVE_CASE_RUBRIC_OWNER19.json`, `NATIVE_C4_OWNER19.json`,
`PROVIDER_SECRET_SCAN_OWNER19.json` and `Q3_OWNER19_ASSESSMENT.md`.
Each result retains actual command/attempt/receipt provenance and failed runs.

Offline rehearsals passed38 initial checks,30 recovery checks, then30 checks
including the actual refused-read continuation regression. A new standalone
build exhausted Node's default heap and remains failed. Build reuse separately
verified3180 unchanged runtime/build inputs and1042 compiled hashes; the only
nonbuild difference was the accepted migration-history test. No fresh-build
PASS is invented. No product source changed during native qualification.

All exact owned containers/networks were removed; no published host ports.
Provider-key value scan PASS; transient Portal cookies and journal keys removed.
Free root capacity remains above20%, NO_ACTION_NEEDED; retained private receipts
and snapshots support the pending review. Phase C4 stays open until all phase
acceptance, tracking commit and final resource checks complete.

Research target2faa8968 remains an ancestor of C. The handoff is a draft only;
no test-merge commit, push, Research modification or dev/main promotion.
Reconcile any target delta before owner-controlled promotion. Rollback keeps
immutable receipts/schema206, disables feature/provider flags and avoids an
automatic down migration. OpenAI/DeepSeek native and subscription proxy paths
are not qualified by these Anthropic API-key results.

The obsolete13-slot tracking hook was stopped explicitly, not counted PASS.
Its exact disposable resources were removed and the index was unchanged during
the stop. Updated18-slot docs require a full unchanged normal hook, no bypass.

The Q3 packet is approved and its bounded native case has stopped. No POST19,
repeated Q1/Q2/Q4, compute, automatic retry or new budget request. Original
failed rows and snapshots remain. Journal keys were destroyed; no exact old
exchange resume is claimed. At that checkpoint feedback/instruction changes
were source follow-ups requiring a new candidate and qualification. The next
subsection records the subsequent owner-assigned feedback implementation.
P7 closes only after positive Q3 native REVIEW→source-checked proposed findings
→post-receipt END_TURN, final C4, normal tracking commit and handoff reconciliation.

## Owner-assigned validation feedback follow-up

Bobby approved safe validation feedback, with no extra native allowance. The
18-request docs hook was explicitly STOPPED, not PASS, before source application.
The tested code and current tracking require one full normal commit hook.
See Unified §15.21 and private `validation-feedback-v1/OFFLINE_ACCEPTANCE.json`.
The existing failure now names only schema-derived paths and fixed error
categories, with omission guidance for optional non-null fields. It never
includes model values, unknown/dynamic key names or raw validation messages.
FAILED/nonretryable/no-effect semantics, schemas and permission checks remain.

Isolated build/focused gateway tests and actual-domain offline failed-submit
correction passed. The corrected response is scripted and not native quality.
New native0, compute0, total18/19, no POST19 or budget increase. Native Q3 is
still NOT_QUALIFIED. Original exact-C results are preserved as historical proof;
this changed source needs a clean successor and scoped requalification. Its
normal source hook, exact landed tree/identity and resource teardown remain
required. This record never closes P7 automatically or authorizes promotion.
