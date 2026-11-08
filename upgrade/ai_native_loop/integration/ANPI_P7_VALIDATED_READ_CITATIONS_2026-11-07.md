# ANPI-P7 — owner-approved validated read citation delivery

Owner: Bobby integration. Assignment: ANPI-CITATION-01, approved 2026-11-07.
Scope: integration B only, `chore/ai-native-integration-20261104`.
P7 remains open; no native allowance, compute, push or activation is implied.

## Boundary and compatibility

The gateway's successful READ_AUTHORIZED path now wraps an actual
READ_RECEIPT-bearing result in a bounded `CITED_READ_RESULT` JSON envelope
inside the existing bridge-v1 `output.content` string. It contains the verbatim
prior tool content, plus a typed citation with exactly:

- `operation_id` and `ref` from the actual validated READ_RECEIPT;
- `receipt_read_at_utc_ms`, copied from its `read_at_utc_ms`;
- `complete`, `truncated` and `continuation`, preserving partial/page facts.

The whole receipt is validated, but only those allowlisted fields are copied.
No hand-written operation mapping, argument-derived authority, whole-card
serialization, record ids/bodies, absence text, invented refs or repaired model
submission. Citation text remains UNTRUSTED_TOOL_OUTPUT, not instructions.

Bridge v1, strict wire schemas, OpenAPI and public UI card contracts are unchanged:
`content` was and remains an opaque bounded string. Both materializer and native
codec forward the same committed result. Missing/non-read cards preserve old
bytes; failed/denied tools carry only their existing typed failure. No unsupported
provider capability is advertised. Consumers of READ_RECEIPT-bearing content
must distinguish the envelope from its verbatim inner content; no reader is
entitled to assume every legacy bounded tool string is valid JSON.

The total envelope, including JSON escaping, fits the existing 32,768-character
wire bound. Oversize is TOOL_RESULT_TOO_LARGE rather than silent clipping. An
invalid receipt, or complete receipt attached to truncated output, is
TOOL_RESULT_INVALID_RECEIPT. The result is FAILED/nonretryable with no output or
invalid card. Its read did run (`dispatched=true`): delivery failure is not a
claim of no execution. No automatic read retry or other effect is introduced.

## Authorization, persistence and replay

Existing membership, scope, catalog, task/mode/subset, strict argument, feature
flag, permission, consent and egress checks still precede execution. Existing
result-time egress/consent revocation still prevents continuation. PRIVATE_NOTES
remains DENIED without an executor call, profile leak or fabricated citation.

The gateway commits citation and tool result together before provider submission.
Same-attempt replay and a retry's reuse preserve those exact bytes, read timestamp
and operation receipt; they never regenerate provenance or execute the read
again. Existing native journal serialization retains the same cited result.
Source checks, money/engine authority, token accounting and native counters are
unchanged. Research T/R refs and the protected kernel remain read-only.

## Offline acceptance and retained failures

Acceptance authority is the final private `OFFLINE_ACCEPTANCE.json` in
`/tmp/anpi-citation-01-B1uxXK/`, including exact source hashes, gate commands,
exit codes, test totals and cleanup. The source landing is separately bound to
that accepted snapshot and requires its own complete normal hook, clean tree,
BobbyAxerol author/committer, protected-ref/counter checks and C4 receipt.
A running hook, or prepared private patch, is not an accepted source commit.

Tests cover receipt-only field origin; unknown/invalid/null and inconsistent
receipt rejection; missing/non-read preservation; hostile text and JSON escaping;
inclusive size boundary; typed delivery failures; same/cross-attempt replay;
materializer/native journal bytes; no execution on invalid arguments; denied
PRIVATE_NOTES; and consent revoked after commitment but before submission.

The PostgreSQL/Nest rehearsal uses the actual C2 failure snapshot and captured
second submit. Original invalid operation IDs still fail before effect. Only
inside the explicitly scripted offline response are those two IDs replaced by
the canonical operation ID actually delivered in the new citation. Production
does not repair arguments. The real domain then checks the unchanged finding
values/refs, writes AGENT/PROPOSED findings with UNVERIFIED prose and continues
only after its durable receipt. Scripted READY/END_TURN is not native quality,
model self-correction or P7 qualification. No new QuantBT work is requested.

The first test startup's read-only Vitest cache failure, two corrected test
assumptions, and the first rehearsal's invalid legacy-JSON assumption are retained
privately. No policy, operation-ID regex, source check or bound changed to pass
them. Full source/test typecheck initially exhausted its 2,304 MiB V8 heap;
that failed result is retained, not accepted. The final retake uses a bounded
6 GiB container / 5,120 MiB V8 heap with recorded host headroom, without changing
tsconfig, suppressing diagnostics, excluding tests or changing the normal hook.
Only owned disposable resources are torn down, with no public ports.
Journal key/cookies are removed; owner-only logs/snapshots remain through review,
never committed. No broad Docker pruning or production service change.

## Remaining gate and rollback

All 25 historical native slots/responses and allowance remain immutable and
exhausted. New native requests and compute for this slice are zero. No paid retry,
budget escalation or slot26 is authorized/requested here. A clean successor's
native qualification would need a separately approved exact-candidate allowance;
the historical C2 native failure is never relabeled as this source's success.

P7 closes only on actual native READY -> required source checks PASS -> durable
submit receipt -> native END_TURN, then normal tracking/handoff and phase C4.
Handoff remains draft/unqualified. Source rollback is a reviewed normal revert
of this single-purpose commit: no migration, DB rollback, profile/grant change,
engine update or shared runtime activation is involved. Existing persisted
citations remain immutable historical data and continue to fit bridge v1.

## Approved test-only recovery and actual offline gates —2026-11-07

The earlier source-delivery service stopped on15 pre-existing test compiler
diagnostics; a separate byte-verified C2 compiler produced identical output.
The previous tracking hook also failed a random-ciphertext substring assertion.
Both raw failures and prior cleanup receipts remain intact. Bobby then approved
the exact12-test scope in SOURCE_GATE_RECOVERY_REQUEST.md, not a runtime waiver.
Canonical imports/types/fixture/constructor bindings were repaired; both draft
locks are asserted. The cursor test now authenticates the actual encoded source
and rejects it as a plain source coordinate. Production cursor code unchanged.

Final evidence is now /tmp/anpi-source-gate-envfix-cpXTc5/OFFLINE_ACCEPTANCE.json:
full strict and cross-loop typecheck, build,21 suites467 PASS/8 existing SKIP,
including all3 affected DB specs on real isolated PostgreSQL. The final rebuilt
Nest/PG replay passed7 harness/six source checks and receipt-bound END_TURN;
offline-only READY/prose UNVERIFIED, never native quality. No tests were dropped.
The12 test repairs are +34/-21; citation runtime/test bytes match the prior
approved snapshot. Only documentation changes follow those immutable checks.

Exactly19 paths carry the approved recovery/citation plus the pending tracking
docs into one normal BobbyAxerol commit. Source acceptance still requires its
terminal normal-hook/identity/tree/clean-state/C4 receipts, not this preparation.
Native25/25 unchanged, no extra request/compute/allowance; P7 remains open and
handoff draft. Rollback is a reviewed normal revert, with no data/schema change.

### Owner-approved citation consumer compatibility —2026-11-08

The preceding19-path normal hook stopped with exit1 after5066.86s: diagnosis
assertion and scripted draft-page consumers still expected the uncited body.
Three suites failed, including the real-PG preview. Focused unchanged-source
retake reproduced25 PASS/2 FAIL/1 SKIP. That interrupted hook remains FAIL;
no prior commit/C3 or complete backend aggregate is inferred. Owned C4 PASS.

Bobby approved exactly3 additional paths: sourceFromDraftReads and its comment
in provider-test-adapter/scenarios.ts; the diagnosis assertion in
test/ai-native-s11-k1.spec.ts; regression coverage in test/ai-native-a3-w3b.spec.ts.
This is one TEST_ADAPTER implementation hunk plus tests, not an assertion-only
repair. Existing source pin validation and DB preview test remain unchanged.
The consumer accepts legacy pages or one bounded cited layer, never recursive;
source bytes alone yield pins. Citation metadata is not permission or source.
The diagnosis test asserts the actual receipt citation before inspecting the
verbatim body; all existing diagnostic checks are retained.24 new cases cover
source-derived non-template pins, pagination/order, inclusive32768 boundary,
malformed/failed/oversized/nested output and immutable inputs.

Focused67 PASS/1 existing SKIP. Exact source passed full strict/cross-loop
typechecks, build, fresh migration and27 real-PG/scenario/replay/citation suites.
Final rebuilt actual Nest/PG replay passed offline READY/prose UNVERIFIED,
six source checks and receipt-bound END_TURN, with owned cleanup PASS. This
does not qualify native Q3. First private admission missed two pending tracking
copies; it stopped before Docker and was corrected from unchanged index bytes,
without weakening the hash gate. Raw admission/previous failures are retained.

Receipt root: /tmp/anpi-p7-consumer-repair-nvWnrY; OFFLINE_ACCEPTANCE.json and VALIDATION_RESULT.json.
The22-path coherent slice preserves the previous19 paths; only these3 new
consumer paths plus additive notes in the two existing docs are delivered.
Source acceptance/C3 still requires its own normal hook, BobbyAxerol author AND
committer, exact tree, clean worktree and source-C4/SOURCE_CLOSEOUT receipts.
No staging/source edits while hook runs. Native25/25 unchanged; new native0,
compute0, allowance0, no budget request, source T/R write, push or activation.
P7 remains OPEN/native-unqualified pending actual READY -> checks PASS ->
durable receipt -> END_TURN, final handoff and whole-phase C4.
