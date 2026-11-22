# I0–I3 approved integration baseline — 2026-11-04

Status: **PINNED_INTAKE / MIGRATION_QUALIFIED / SOURCE_CLOSURE_BY_NORMAL_MERGE_RECEIPT / PROVIDER_NOT_STARTED**.
The original failed upgrade below is historical evidence; the follow-through
and consumer retake at the end record the current candidate.

Latest I3 follow-through: the exact owner-approved Account candidate passes
200/200. The corrected frozen Node/Python qualification cell passes 233/233
across 18 unchanged worker/public-pack suites, application build and both
PostgreSQL preservation/restore comparisons. R-QA-I3-03 reconciles T's existing
generic503 code with R's closed enums and strict Pending Recall consumer;
producer16/16, contract110/110 and reader814/814 pass. Earlier failed runs
remain retained in the [I3 packet](./I3_HISTORY_JOIN_V1_2026-11-04.md).
Only the actual unchanged normal-hook two-parent commit can qualify B_BASE.
No fixture result counts as a native provider/QuantBT result.

At 18:22 UTC Research was observed at
`aca3632500ea0a04bd04c309b178db982396b20f`; it adds no migration relative to
R_INITIAL. This is a read-only observation, not a new intake. Source pins
below remain fixed; no automatic pull or source-branch writes are performed.

## Assignment and boundaries

Bobby explicitly approved **I0, I1, I2 and I3 together**: verify/pin sources,
receive Thanhvuong, resolve the Research merge on integration, then validate
the combined baseline with fresh/upgrade migration and an isolated reception
smoke. This supersedes the earlier pause for these four phases only. Provider
P1–P7, promotion back to Research, dev/main and production remain outside it.

The writable product branch remains `chore/ai-native-integration-20261104`,
worktree `/home/bobby/portal-ai-native-integration`. Source branches, their
workspaces/indexes and concurrent Research WIP remain read-only.

| Source | Immutable pin |
|---|---|
| T_RECEIVED | `404d5f0c76e520650be3e11c61f3342eac63b71a` |
| R_INITIAL | `4b8622e50dc84e26886ecfdeb050968a1c245d3e` |
| Approved common ancestor | `7818d5631e0da37563bca5715fd46d40b66ef1de` |

Ancestry and the current local Research ref were rechecked after this approval.
Research still matched R_INITIAL. Latest means the verified intake checkpoint;
future source deltas require a new pin/impact record, not an automatic pull.

A later read-only observation found Research had advanced to
`b9d77bd1b58fe31fef56ae9ff8ec09b42185440b` (two new approval-custody commits).
R_INITIAL remains its ancestor. Those six source paths are not received into
this frozen intake; no source ref/index/worktree was changed by this session.

The [initial intake packet](./I0_I2_SOURCE_INTAKE_2026-11-04.md) retains the
22-conflict ledger, first test results and failed normal commit attempt.
This packet records the approved follow-up and its retakes.

## I2 — navigation compatibility

The exact R_INITIAL export passed the two original navigation files, 30/30.
The combined tree's five failures were all investigated:

- Three opaque shell digests depended on the old registry population. The
  original six expected hashes are retained. Their test now uses the exact
  public registry bytes from R_INITIAL, copied to a historical **test-only**
  fixture (`registry.research-pre-ai-native.json`, SHA256
  `1879aab444c9b247690353633b6157235910f51b69a9dc332e44bed2a0c88c57`).
  The current registry is still the only production authority. Three additional
  tests cover the combined registry, existing QuantBT entry, AI Native entry,
  commissioned predecessors' navigation opt-outs and V1 command palette.
- AP-02 explicitly tests one current entry on `/execution/operations` in the
  contributor handoff. The inherited Research expectation of two active V1
  entries is reconciled to the incoming owner-aware behavior, without changing
  the V2 overlay, self-access or Compare behavior.
- AP-01 explicitly hides the commissioned ALPHA_POOL, ALPHA_MINING and
  STRATEGY_COMPOSER entries in rail/palette. The inherited test now checks
  those exact opt-outs and the added AI entry instead of requiring Alpha Pool.
  Their feature definitions and routes are retained.

First focused retake: **33/33 PASS**, without re-recording an expected visual
image or replacing a historical chrome digest. The full frontend run later
found one further V2 navigation expectation for the retired Alpha Pool entry
and four A3 routes missing from the union capability inventory. The nav test
now asserts the actual AI Native entry and all three explicit predecessor
opt-outs. The ledger adds those four existing controller routes with producer
ownership/evidence (380 routes), without changing permissions or endpoints.
The six-file final retake passes **94/94**; it is not a claim that the entire
frontend baseline is green.

## I2 — immutable evidence and merge ancestry

The first T-first merge attempt made the normal whitespace hook recheck 42
files already present byte-for-byte in Research, including 34 raw audit TXT
receipts. The same resolved index has **no whitespace errors against
R_INITIAL**. Existing raw evidence must stay byte-identical.

The disposable detached integration helper prepared Research as first parent
and T as its other parent, then applied the exact reviewed resolution tree.
Tree identity and the unchanged normal whitespace guard passed. The real
normal-hook commit attempt reached contracts/generated-type PASS and the full
Control API suite. When the separate full frontend run exposed the findings
above, the owned test container was stopped before any commit; Git exited 1
and helper HEAD stayed R_INITIAL. Its full verifier is **NOT_COMPLETED**, not
PASS. No hook or configuration was disabled. The helper is disposable; B
retains its reviewed pending merge, with HEAD=T and MERGE_HEAD=R, and no source
merge commit. Research-first reconstruction remains available from the exact
recovery tree once the required gates pass; B can then receive it by
fast-forward without rewriting either source history.

Before reconstructing the pending merge, preserve its staged tree and recovery
patch. Do not hard-reset B or discard source/WIP. The 570 historical whitespace
findings remain disclosed; passing a new delta does not claim the whole
Research tree was reformatted. No `.gitattributes`, hook, scope checker or
whitespace configuration is relaxed.

## I2 — generated integrity chain

Combining registry revision 10 requires canonical fixtures, N29 metadata and
contract digests to match. The unchanged workspace verifier additionally
identified the N29-dependent EDS-12 static input ledger as stale. The existing
`refresh-static-input-digests --write` command refreshes its generated digest
and manifest only (42 inputs, runtime effect NONE). It does not change
qualification decisions, delivery/authority flags or deployed evidence.

## I3 — verification profile and evidence

| Check | Current result |
|---|---|
| I0 ancestry / source ref recheck | PASS |
| Immutable migrations / protected kernel | PASS in initial intake; recheck at final tree |
| Original R navigation baseline | 30/30 PASS |
| Reconciled two-file navigation retake | 33/33 PASS |
| Full frontend suite | 89,352 PASS / 7 FAIL / 29 skipped; one additional suite startup error |
| Final focused reconciliation/runtime-bundle retake | 94/94 PASS across six files |
| Frontend typecheck / production build | PASS, offline pinned Node, exit 0 |
| Control API build / focused suites / restore | PASS, 107/107, restore comparisons and cleanup; final exit 0 |
| Normal workspace verifier / merge commit | NOT_COMPLETED; real helper commit attempt stopped after new frontend findings, exit 1; no merge commit |
| Fresh combined migration | PASS, 185 migrations on isolated PostgreSQL 16 |
| Target-schema upgrade rehearsal | FAIL, MIG-I3-01; old 152-row ledger and workspace preserved |
| Combined reception runtime smoke | PASS within the real-app HTTP-injection/fixture scope below; browser/gateway NOT_RUN |
| Native provider / real model | NOT_RUN, outside I0–I3 |

N29 validation, EDS-12 static qualification, contracts snapshot check, shell
syntax and all 36 scope-checker unit tests pass on the corrected candidate.
The interrupted verifier's exit 137 is a deliberate stop of the obsolete
owned test container, not an out-of-memory diagnosis or a passing gate.

### Control API harness correction

The first isolated run built the app but passed only 94/107 tests: a flat
`/cell/work` layout made repo-relative bridge/template/compose reads resolve
outside their staged inputs. Preserve `apps/control-api`, `apps/portal`,
`packages/contracts` and root `compose.yaml` in the disposable cell instead.
The retake passes **107/107** and both restore comparisons, without changing
any domain code or test assertion. Its exit was still 1 because Docker created
a root-owned nested mountpoint at cleanup. Precreating that owned test path
fixes cleanup. The final retake exited **0** in 377.63 seconds, including app
build, 107 tests, dump/restore comparisons and bounded teardown.
The active restore comparison now also runs inside pinned offline Node rather
than using host Node. Optional qualified-image export behavior is unchanged.

The DB flag-off suite boots the real combined Nest/Fastify app against its
private PostgreSQL, creates a real test Portal session, exercises fixture
workflow/snapshot/usage and compares Research journey/run/evidence/workspace
reads with AI flags on, off and absent. This is isolated HTTP-injection runtime
evidence with fixture producers, not a browser/gateway or real-provider claim.

### Full frontend failure classification

The complete run is retained as a failed run, not overwritten by focused
success. Ledger/navigation integration failures are corrected and pass in the
94-test retake. The fixture-server bundle suite passes with its own writable
temporary build directory; repository source stays read-only.

Two Account golden-equivalence failures reproduce on the exact R_INITIAL
export (same 22 request keys, 62/64 baseline assertions passed). One disabled-
reason assertion reproduces on exact T (same two PlotHelperForm controls,
1/2 assertions passed). These are inherited source obligations, not waived
checks. Two Formula `act(...)` console failures from the long run do not
reproduce in either the isolated R comparison or the combined final retake;
their async-lifecycle obligation remains recorded. No golden, console guard,
disabled-reason guard or producer UI/domain source is changed to erase them.

[Source QA requests](./I2_SOURCE_QA_REQUESTS_2026-11-04.md) assign the exact
repros and acceptance to their producers. This baseline is not globally green
and is not T-CLOSE or provider qualification. The earlier 101 impacted Python
passes and frontend build/typecheck remain valid for their unchanged source
inputs; the final changes add only test assertions, route metadata and receipts.

Tests use explicit disposable containers/networks and temporary dependency
metadata. No shared Portal volume, production identity, provider key, live
provider egress or mutable contributor/Research cell is borrowed. Full commands,
exit codes and intermediate diagnostic JSON are retained in the local recovery
directory `/tmp/portal-ai-native-intake-ktb4irm3/checks/`; final outcomes and
reproduction commands belong in this versioned packet.

## Scope review and remaining boundaries

### MIG-I3-01 — confirmed target-upgrade blocker

The unchanged production migration runner refuses the combined directory on
the exact Research schema with `Not run migration
1723680000145_ai-native-session-v1 is preceding already run migration
1723680000145_execution-incident-links-operation-lookup-index`. Both the
152-row applied ledger and a pre-existing test workspace are unchanged after
refusal. Fresh installation passes all 185 migrations. The production runner
source and all received SQL bytes remain unchanged; no ordering bypass or
applied-history rewrite is introduced.

The [producer request](./MIG_I3_01_TARGET_UPGRADE_REQUEST_2026-11-04.md)
contains exact inputs, reproduction and acceptance criteria. This blocks I3
and provider entry; fresh-install/restore success cannot waive it.

The unmodified contributor scope checker was rerun on the exact T diff from
the approved ancestor: **1,724 rows / 15 FAIL**, matching the handoff. Fourteen
are the self-protected scope/input-guide/hi-fi paths, and one is migration 198's
append-only Journey-v6 insertion into Research. These are received source
review obligations; no policy or guard was widened to erase them. I3 must
record their precise review and disposition rather than declaring T-CLOSE from
its headline. Provider/native quality/cost and R promotion retain their own gates.

All 15 flagged paths are additions relative to the approved common ancestor:
one input guide, nine hi-fi assets, four guard/bootstrap files and migration
198. Thus the 14 self-protected rows are received policy/input bootstrapping,
not edits to an earlier version of that guard in this diff. Migration 198 is
an append-only insert of the compiled Journey-v6 digest and retains older
descriptor revisions; the existing Journey-v6 tests pass. Intake review does
not grant contributor policy approval or close QE-T101/T-CLOSE. Original
scope verdicts remain FAIL and the source QA owner retains that obligation.

## Cleanup and exit gate

At close, record exact source/tree/merge pins, affected validation results,
known limitations, resource ownership and bounded teardown. Remove only this
assignment's disposable test resources. Retain the named recovery material
until the source merge and its receipts are committed safely.

The I3 PostgreSQL databases/container/network and focused test cells were torn
down. The detached helper's own pending merge was aborted only after its
recovery patch and B's final tree/index/patch were preserved; the clean helper
worktree was removed through Git. B's pending source merge is unchanged.
A read-only C4 observation recorded 302,953,140,224 available filesystem
bytes (55% used), Docker storage and the active deploy runner; that runner was
not used or restarted. Shared pruning is NONE. Named follow-up owner is Bobby
integration: retain `/tmp/portal-ai-native-intake-ktb4irm3` (source manifests,
tree/index/patch recovery, diagnostic logs and lockfile-keyed dependencies)
until the safe source commit and MIG-I3-01 disposition; archive receipts before
removing exact local caches. Re-review retention if the blocker is prolonged.

I2 closes only after reviewed source resolution, unchanged normal hooks and a
coherent integration commit. I3 closes only after required build/contract,
fresh/target-upgrade and isolated runtime/permission evidence on the combined
baseline, with critical blockers closed and unrelated residuals disclosed.
Completion of I3 does not authorize implementation or calls in provider P1.


## Follow-through retake — migration prerequisite resolved on B

The earlier blocker/results above are retained, not rewritten. Bobby's next
assignment authorized the integration prerequisite fix, recorded in Unified
§15.10. [Forward history join 0205](./I3_HISTORY_JOIN_V1_2026-11-04.md) preserves
all 185 historical SQL hashes and existing ledger rows. Build/restore plus
17/17 pass; final-source migration regression reaches **19/19**, including
fresh/R/T schema equivalence and preview-067 auth/data preservation. Independent
production-function probe fresh 186 and Research 152→153 pass with cleanup.

T-UX-I2-01 repair on B passes guard/helper 10/10. The [reviewed Account golden
candidate](./I2_ACCOUNT_GOLDEN_REVIEW_2026-11-04.md) remains outside Git pending
its exact owner decision. Normal source-merge hook/B_BASE remains a separate
gate; no source QA, contributor-policy, provider or Research promotion waiver
is inferred. P1 [entry handoff](./ANPI_P1_ENTRY_HANDOFF_2026-11-04.md) is prepared,
with provider/model, permitted connection and budget still required.

## Consumer and test-cell follow-through

Migration-directory compatibility and the native ROOT join-provenance reader
pass **46/46** tests across five PostgreSQL/runtime suites. Existing schema
guards, ledger preservation and denied-role behavior remain enforced. See the
[history-join packet](./I3_HISTORY_JOIN_V1_2026-11-04.md#consumer-compatibility-retake).
The source-merge attempt on the earlier tree was stopped after missing-input
failures in the isolated test cell; its exit 1 is retained. The harness now
stages five exact non-secret AI Native test inputs. The final normal gate and
clean source commit remain open until their actual result is recorded.

Account golden review is disclosed inherited, non-provider QA debt. Its
pending baseline decision is not evidence of a provider failure or a waiver
of T-CLOSE/promotion. No elapsed time or preselected answer approves a golden.

## Frozen source and closure receipt

A later read-only observation found Research at
`53aadef2c34fedc87b22f58c80d5f97ccf6dea70`. That moving source remains outside
this exact intake; R_INITIAL is still `4b8622e50dc84e26886ecfdeb050968a1c245d3e`.
Only B and its private helper are writable in this assignment.

The qualified source merge must have R_INITIAL first parent, T_RECEIVED second
parent and the exact reviewed B tree. Its unchanged normal hook executes the
full backend/contract gate. Until that commit exists, source closure is open;
this packet does not pre-record PASS. Once it exists and B fast-forwards to
that exact commit, it is the I2/I3 source-closure receipt, subject to the listed
non-provider residuals. The owning driver records the actual exit, SHA, tree,
parents, final B ref and bounded cleanup under the retained local checks root.
No source branch, acceptance baseline or production state is promoted.

Corrected qualification input retake: 5/5, application build and versioned
PostgreSQL restore comparisons PASS, exit 0. Ownership reader ledger: 22/22
PASS. These focused results do not substitute for the normal full merge gate.

## Latest approved compatibility retakes

Bobby approved the exact 22-case Account golden candidate. Applied only on B;
871 cases and all visual snapshots are unchanged. The unchanged equivalence,
HTTP/schema and bundled-server checks pass **200/200 across three files**, no
skips. This closes R-QA-I2-02 on integration without changing a source branch.

The subsequent normal hook reached 99 backend file results and found two
legacy ordinal assertions that assumed the two source histories shared no
number. That stopped attempt is retained as exit 1, not a completed suite.
Three lineage order checks now validate the full immutable physical catalog
before selecting the pinned Research sequence; four negative/legacy tests
prevent silent filtering. A SQL-only schema scan avoids reading the support
directory as a file. Corrected focused retake: **93/93**, five files, no skips,
application build and both versioned PostgreSQL restore comparisons PASS.

The [history-join packet](./I3_HISTORY_JOIN_V1_2026-11-04.md) records exact
failure/retake receipts and bounded resource cleanup. Final source closure
still requires the normal two-parent commit and B's exact fast-forward receipt
described above. T-CLOSE, native provider acceptance and promotion remain
separate. Bobby selected three providers and requested private empty key
inputs; [connection research](./ANPI_PROVIDER_CONNECTION_RESEARCH_2026-11-04.md)
records official route limits and the remaining model/budget/custody inputs.
