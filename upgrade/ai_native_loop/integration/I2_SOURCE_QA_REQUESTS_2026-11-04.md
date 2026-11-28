# I2 source QA requests — isolated baseline comparisons

Status: **REPRODUCED_SOURCE_DEBT / NOT_WAIVED / NO_SOURCE_BRANCH_WRITES**.

Read root rules, Unified §15, the A4 integration guide and
`I0_I3_COMBINED_BASELINE_2026-11-04.md` first. Source reception is not T-CLOSE,
provider qualification or permission to change an accepted visual baseline.

## T-UX-I2-01 — PlotHelperForm disabled reasons

Owner: Thanhvuong's AI Native UI agent.

The combined full frontend run and the exact T handoff
`404d5f0c76e520650be3e11c61f3342eac63b71a` both fail the unchanged
`src/execution/disabledReason.test.ts` on these two controls:

- `features/ai-native/screens/PlotHelperForm.tsx:78`: Add argument, disabled
  when there is no contract option or the helper argument limit is reached.
- Same file, line 82: Remove argument, disabled when there is no argument.

Requested patch: give the actual disabled control an English reason through
the existing accessible-description/title convention. Cover missing contract,
argument maximum and zero arguments. Preserve helper semantics and bounds;
do not add a guard exclusion or move the controls out of the scan. No AI Native
UI/domain source was edited by this integration session. This is an inherited
UX/source-quality obligation, not a newly introduced provider or auth failure.

Acceptance: the existing repo-wide guard and focused PlotHelperForm tests pass;
return an exact source commit/hunk for reviewed receipt on integration.

## R-QA-I2-02 — Account fixture golden drift

Owner: Research/Execution fixture-BFF maintainer.

Both the exact Research export
`4b8622e50dc84e26886ecfdeb050968a1c245d3e` and the combined candidate fail the
same two `src/fixtureBff/equivalence.test.ts` assertions on the same 22 Account
screen/resource matrix keys. The 893-case matrix still has the expected shape.
This is not registry revision-10 drift. No golden bytes were re-recorded or
assertions excluded by integration.

Requested review: compare the old recorded Account answers with current
producer/fixture semantics, identify the concrete changed fields and either
correct a regression or obtain an explicit baseline-change decision. Preserve
both original and reviewed evidence. Re-recording 22 digests alone is not a fix.

Acceptance: both golden-equivalence assertions pass with the intended answer
semantics, and real fixture-server bundle parity stays green.

## R-QA-I2-03 — Formula async test lifecycle

Owner: Research frontend test maintainer.

The full combined run reported React `act(...)` console-guard failures in two
`src/research/engineAtlas.f3.test.tsx` cases (selection-input cells and release
block width). They pass in the isolated exact-Research comparison. Record the
bounded combined retake separately; do not call a flaky retake proof that the
initial full run was green. These source files were not edited by integration.

Requested review: make Formula's async completion and teardown deterministic
under the existing console guard. Do not suppress console errors or weaken
that guard. Acceptance includes repeated focused runs under the declared
toolchain and a load-appropriate retake.

## Integration-owned findings

The missing four A3 controller rows were added to the shared capability ledger
(380 exact routes), retaining producer ownership and existing gates. The V2
navigation test now follows AP-01: AI Native replaces the commissioned Alpha
Pool/Mining/Composer rail entries, with Research context behavior unchanged.
The bundled fixture-server suite passes when its generated bundle has an
explicitly writable disposable directory; the read-only-source run's suite
startup error is retained as an environment failure, not a product defect.

Exact logs/results live under
`/tmp/portal-ai-native-intake-ktb4irm3/checks/`. This request records residual
ownership only; it does not approve source-policy exceptions or close the
critical `MIG-I3-01` target-upgrade blocker.


## Integration follow-through

Bobby's subsequent prerequisite assignment transfers bounded T-UX-I2-01 repair
to B only: Add/Remove arguments now expose the actual English disabled reason.
The unchanged repo-wide guard plus helper state tests pass **10/10**. No source
branch, helper bound, save semantics or guard exclusion changes.

R-QA-I2-02 now has a [complete field review and proposed 22-case candidate](./I2_ACCOUNT_GOLDEN_REVIEW_2026-11-04.md).
All 22 historical SHA responses are reconstructed by changing only the pinned
Account canonical input. The three added fields explain every difference;
871 cases remain identical. Candidate is prepared outside Git pending the
exact owner baseline decision; accepted goldens remain unchanged. R-QA-I2-03
retains its initial full-run failure and passing focused retakes; no console
suppression is introduced.

## Integration test-cell inputs

The real normal source-merge attempt reached the full Control API suite and
found the cell lacked accepted UI evidence fixtures, the RAG field manifest,
the pinned upstream example, Python transport bounds and qualification runner
text. The affected suites
therefore failed reads before testing their intended boundary. The run was
stopped after these failures and remains exit 1, not a full-suite PASS.
`scripts/control-api-test.sh` now stages only those five explicit non-secret
files at their accepted repository-relative paths. No domain, assertion,
provider flag or scope policy is changed. A targeted harness retake and then
the unchanged normal merge gate must validate the correction.

Corrected qualification-input retake passes 5/5, application build and both
versioned PostgreSQL restore comparisons, exit 0. The initial targeted run
(216 passed, one failed missing-runner check, one inherited skip) is retained;
no result is overwritten or relabelled as full-suite evidence.

## Owner-approved baseline closure on integration

Bobby approved the exact 22-case Account candidate on 2026-11-04. Only its
SHA/byte-length entries were applied, with 871 entries and all visual images
unchanged. The unchanged equivalence, real HTTP/schema and shipped-bundle
checks pass **200/200 across three files**, no skips. R-QA-I2-02 is closed on
B only; this does not edit the source branch's copy or close T-CLOSE.
See [the exact approval and hashes](./I2_ACCOUNT_GOLDEN_REVIEW_2026-11-04.md).

The migration compatibility retake passes **93/93 across five files**, build
and both PostgreSQL restore comparisons. Historical 0146–0148 order assertions
now use their original lineage only after the full immutable catalog is
verified; new collisions, changed AI SQL and missing definitions are tested
refusals. The accepted N09 0012 triple remains intact. The failed intermediate
assertion and interrupted normal gate are retained, not counted as PASS.

## Further I3 harness prerequisites

The full gate also exposes the missing real Python preview runtime/package
and the repository-relative maximum-data pack mount. These are integration
test-cell inputs, not permission to edit protected source branches. Unchanged
offline retakes pass W3b 8/8 and the seven pack consumers 16/16. An expanded
worker run passes 217 tests, then exits 2 before restore because this session
edited its running shell script. Preserve that failed receipt. Rerun from a
frozen source export before crediting build/PG/restore or the normal hook.
See the [I3 packet](./I3_HISTORY_JOIN_V1_2026-11-04.md).

## R-QA-I3-03 — shared 503 vocabulary reconciliation on B

Transfer: integration owner, under Bobby's bounded I3 prerequisite assignment.
The T filter adds `SERVICE_UNAVAILABLE` for a generic `HttpException503`;
the R closed Access/Pending Recall problem enums omit it. The unchanged
producer scan therefore fails twice. Preserve the filter's behavior and
publish the existing code through the single vocabulary generator, both
OpenAPI documents/generated declarations and the strict Pending Recall
consumer. Its English copy remains client-owned; unknown codes and raw
server words remain refused/dropped. No new action, permission, response
success, automatic retry or money computation is introduced.

Retakes: producer/readiness **16/16**, canonical contracts **110/110** and
Pending Recall reader **814/814**. All assertions remain unchanged; the
892-file contract snapshot is regenerated/checked by its normal tool. These
are scoped receipts, not full frontend/backend qualification or T-CLOSE.
Only B changes; source owners retain their own branch closure obligations.
