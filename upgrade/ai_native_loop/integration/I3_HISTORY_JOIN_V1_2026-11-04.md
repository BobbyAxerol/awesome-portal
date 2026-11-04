# I3 history join v1 — integration-only compatibility

Status: **IMPLEMENTED / FOCUSED_QUALIFIED / NORMAL_MERGE_GATE_OPEN**.

Authority: Bobby's follow-through “Tiếp theo nên là gì để vào P1 nhỉ? bạn k
làm luôn đi”, recorded in Unified §15.10. MIG-I3-01 implementation is transferred
to the integration owner on B only. Research, Thanhvuong, shared databases,
release branches and runtime/provider flags are unchanged.

## Exact scope and invariants

- R_INITIAL: `4b8622e50dc84e26886ecfdeb050968a1c245d3e`, 152 SQL files.
- T_RECEIVED: `404d5f0c76e520650be3e11c61f3342eac63b71a`, 171 SQL files.
- Their union: **185 byte-identical historical SQL files**, pinned by SHA256
  in `apps/control-api/migrations/support/history-join-v1.json`.
- New genuine forward migration: `1723680000205_integration-history-join-v1.js`.
  No historical filename, SQL byte, applied id/name/run_on is rewritten.

The production runner takes node-pg-migrate's actual session advisory lock
before choosing a catalog. It retains that session through the normal runner,
which takes its own reentrant lock and keeps its normal order check enabled.
Static immutable-file verification precedes even the existing narrow N09
preflights. No `checkOrder:false`, `fake`, `noLock` override, shadow ledger or
manufactured historical row is used.

For an exact full R/T history, 0205 queues the missing source Up SQL in the
library's original order and parser semantics. SQL without a Down delimiter is
valid, matching the locked loader. The queued DDL, immutable join receipt and
library-generated **real 0205 ledger insert share one transaction**. Old
migration names executed within 0205 are recorded as that receipt's contents,
not falsely inserted into `pgmigrations` as if they ran in their old positions.

On rerun, the runner verifies the committed receipt against the pinned catalog
and historical prefix. Unknown/partial branch histories, missing definitions,
changed SQL and receipt/ledger disagreement fail closed. Fresh and ordinary
combined prefixes follow the normal full catalog. Later forward migrations
still run under normal ordering. This version intentionally does not accept
arbitrary historical states or an unreviewed future retroactive branch import.

## Qualified layouts

| Entry | Existing ledger | Work represented by 0205 | Final ledger |
|---|---:|---|---:|
| Fresh | 0 | No missing source SQL after normal 185 migrations | 186 |
| Exact Research | 152 | 33 AI source migrations | 153 |
| Exact contributor | 171 | 14 Execution source migrations | 172 |

The ledger counts legitimately differ: the join receipt declares the SQL
actually executed by 0205. They must never be forced to 186 by fake records.

## Actual evidence and retakes

First focused run: 13/15 PASS; two Research-path cases exposed an incorrect
Down-delimiter assumption for immutable AI migration 0181. Fixed the parser
to match the locked SQL loader; the original failure log remains retained.
Second run: **17/17 PASS**, application build PASS, versioned PostgreSQL restore
drill PASS, exit 0. Includes fresh, both source upgrades, exact historical ledger
and data preservation, idempotence, atomic DDL failure/retry, partial history,
source tampering, missing receipt, lock ownership and future forward migration.
Existing S7 row/read/catalog/append-only checks and narrow N09 recovery pass.

Independent diagnostic invokes the latest production function with the locked
TypeScript compiler: fresh 186 PASS; Research upgrade 152→153 PASS; existing
workspace and all old ledger rows preserved; cleanup PASS; native provider
NOT_RUN. Original failing diagnostic is not overwritten.

Final-source regression: **19/19 PASS across four files**. Fresh/R/T schema
columns, constraints, indexes, functions, triggers and grants are identical.
The old preview-067 data/auth upgrade and all preservation assertions pass.
No test is skipped in this denominator. Normal full repository hook and the final
source merge remain separate gates.

Logs/JSON: `/tmp/portal-ai-native-intake-ktb4irm3/checks/`:
`i3-history-join-focused.*`, `i3-history-join-retake.*`,
`i3-migration-result.json` (original failure), `i3-migration-qualified.*`,
`i3-final-migration-tests.*`. Exact disposable resources are removed by the
owning harness. No installed or peer database is borrowed.

## Consumer compatibility retake

The production migration helper retains relative-directory support by resolving
the caller's directory before loading the join module. Its actual rerun is
covered by the fresh-install test; the four migration suites remain 19/19.

Native ROOT previously required migration 0152's individual ledger row. On a
T-to-combined upgrade its SQL is genuinely executed within 0205. The existing
registered-schema, custody-table, guard-function and enabled-trigger checks
remain mandatory. A missing historical row can now be justified by the exact
pinned, committed join receipt in one read-only repeatable-read snapshot.
Duplicates, unknown sources, absent/changed receipts and missing permissions
remain refusals. The helper grants nothing and never repairs a ledger. A
restricted runtime role without receipt SELECT remains refused; this patch
is not commissioning evidence or a new metadata-reader permission policy.
The persistence ledger records this additional reader and migration-only writer.

Five-suite PostgreSQL/ROOT retake: **46/46 PASS**, no skips, in
`i3-provenance-migration-tests.json`. The real restricted-role test proves
SELECT is still denied both before and after provenance verification. ROOT
factory tests prove the join cannot replace any schema guard, accept duplicate
ledger rows or make a source call while constructing the inert application.

The normal merge attempt at tree `c29554a6e38dc08a3b898944a9c3ab1dff0ca92e`
exposed missing AI Native fixture inputs in the disposable test cell and was
stopped after failures, exit 1; no commit was created. Its log is retained as
`i3-normal-source-commit.*`, not credited as a completed full suite. The harness
now copies five exact non-secret accepted inputs: UI evidence-card fixture,
RAG field manifest, upstream example, Python transport bounds and the live
qualification runner (read as text only). Tests and assertions remain
unchanged. The first targeted retake built successfully and passed 216 tests,
with one
inherited Python skip; one remaining failure identified the missing live
qualification runner text. That fifth input is now explicit too. This tests
its source provenance without executing a live runner or permitting model
calls. The corrected harness retake passes **5/5**, application build and both
versioned PostgreSQL restore comparisons, exit 0 in 243.02 seconds
(`i3-qualification-input-retake.*`). The first targeted failure remains in
`i3-test-input-retake.*`. Updated ownership assertions pass **22/22**. The full
normal source-merge gate remains a distinct receipt, never inferred from a
focused retake.

## Rollback and remaining entry gates

The normal attempt at tree `9179a16ba3bc29a6517118c7324c8b318d67b77b`
passed contracts (113 files / 1,942 tests), generated types and application
build. It was stopped after confirmed failures in two historical migration
ordinal assertions: 99 backend file results, two failures, remaining files
NOT_RUN. Exit 1 and its complete log are retained under
`i3-final-normal-source-commit.catalog-assertions-failure.*`.

Historical order assertions now check the exact Research lineage after the
production verifier validates every physical catalog hash. The three 0146–0148
tests retain their original uniqueness/adjacency/continuity requirements in
that lineage. Negative tests reject an extra historical collision, changed AI
SQL and a missing definition; the accepted three-way 0012 N09 history is
preserved. The first new guard test incorrectly demanded global uniqueness
inside that legacy lineage: 92/93 passed, four original suites passed. That
failed retake is retained as `i3-catalog-assertion-retake.legacy-012-assertion-failure.*`.
A schema source check reads SQL files rather than attempting to read the new
support directory as a file. No SQL, migration ledger, runtime guard or
permission is changed by these test compatibility fixes. Corrected retake:
**93/93 across five files**, no skips, application build and both versioned
PostgreSQL restore comparisons PASS, exit 0 in 283.43 seconds
(`i3-catalog-assertion-retake.*`). The final normal-hook result remains a
separate gate; no full-suite result is inferred from this retake.

0205 explicitly refuses automatic Down. Stop the migrator and restore a
verified pre-join backup **with its matching source release** if schema rollback
is needed; rehearse that on a disposable restore target. An old migrator must
not run against the joined ledger. Application rollback/read compatibility is
not inferred from extra tables or provider-OFF behavior.

MIG-I3-01's original ordering failure is resolved by this candidate; source
qualification is not a deployed upgrade. I2/I3 still require the normal hook,
source QA dispositions and a clean qualified B_BASE. The reviewed 22-case
Account golden candidate is owner-approved and applied exactly (22 entries,
871 unchanged); unchanged equivalence/HTTP-schema/bundle checks pass 200/200
across three files with no skips (`i3-approved-golden-parity.*`).
OpenAI, Anthropic and DeepSeek are selected; the empty connection template and
official account-route findings are prepared. P1 additionally requires the
selected model, exact permitted connection/custody and numerical test budget;
no credentials or model spending are inferred from this patch.

## Worker qualification environment follow-through

The normal attempt at tree `f5748d47544e241b5f041140d90df603cae554a1`
exposed another missing test prerequisite: W3b's real preview requires Python
and its launcher, neither present in the Node-only disposable cell. A separate
offline replay reproduced the unchanged assertion failure (7 PASS / 1 FAIL:
preview status FAILED, current false). Adding the actual Python package and
the unchanged upstream loader inputs, with Python installed, passes **8/8**.
No assertion, worker implementation or production image was changed.

`scripts/control-api-test.sh` now builds a test-only image from the pinned
Node base with an exact Python package version. The builder receives only its
Dockerfile on stdin, with an empty context. The disposable cell receives the
explicit stdlib worker package, `research_child.py` AST input and production
definition loader. It receives no ignored provider file, Portal dependency
environment, QuantBT installation or credentials. Existing Python-capable
suites become executable too. Their focused PostgreSQL/build/restore retake
and the final normal hook remain distinct gates; neither is inferred from
the 8-test replay. Receipts: `i3-w3b-*.log`,
`i3-w3b-worker-retake.result.json`, `i3-worker-harness-retake.*` in the
private checks directory. The first expanded retake passes **217/217 across
11 files**, including the real workers and memory/PostgreSQL journeys, but
ends exit 2 before restore: editing the invoked harness during its execution
shifted the shell's read position. This is an integration execution error,
not test or restore PASS. Its log is retained; reruns use a frozen source
export whose script cannot change beneath the running shell.

The same full run exposes a public-pack path mismatch: E4 and six related
consumers resolve the repository-relative `/cell/services/...` path, whereas
the cell mounted the maximum-data pack only at `/services/...`. An offline
replay reproduces both E4 ENOENT failures. A second read-only mount of the
same unchanged pack passes **16/16 across all seven consumers**; no contract,
test expectation or production mount changes. The final build/PG/restore
retake uses this alias as well (`i3-maximum-data-pack-retake.log`).
The previous normal attempt completed on its frozen tree: contracts
113 files/1,942 PASS; backend 730 files PASS, 9 failed, 9 skipped (748 total),
14,252 tests PASS, 16 failed, 49 skipped and 1 todo. Exit 1 after 5,046.81
seconds; helper HEAD stayed R_INITIAL and no commit was created. All 16
failures map to the three prerequisite/compatibility fixes in this packet.
Retain `i3-final-normal-source-commit.f5748-full-failure.*` unchanged. The next
normal-hook run must qualify the corrected tree independently.

Corrected frozen-source retake: **233/233 across 18 files**, no skips, exit 0
in 428.27 seconds. Application build, legacy count/access row-digest restore
and versioned identity/session/command/custody preservation all PASS. The
harness digest is identical before and after execution; the export contains
versioned source only, excluding the private provider file. Receipt:
`i3-worker-frozen-retake.result.json` and its complete log.

## Shared error contract reconciliation

The combined generic filter carries T's `HttpException503` mapping to
`SERVICE_UNAVAILABLE`, while R's closed Access/Pending Recall enums omit it.
R-QA-I3-03 transfers this bounded compatibility repair to integration on B.
The existing generator publishes that already-emitted code in both OpenAPI
documents and generated declarations; the strict Pending Recall reader adds
the same member and safe English copy. No filter, endpoint, permission,
automatic retry, financial meaning or success interpretation changes.
Unknown codes still fail closed, and server free text remains discarded.

Unchanged retakes pass producer/readiness **16/16**, contracts **110/110** and
frontend reader **814/814**. Normal snapshot regeneration checks all 892 files.
Receipts: `i3-vocabulary-{generate,contract-retake,producer-retake,frontend-retake}.*`.
Neither these scoped checks nor a passing worker retake replaces the final
normal source-merge gate. The actual qualified two-parent commit must anchor
B before source-baseline closure; provider, T-CLOSE and promotion remain separate.

## Resource ownership and closure

The normal hook owns its uniquely named disposable Node/PostgreSQL/network
cell and tears it down on exit. Only an already failing, mount-confirmed owned
cell was stopped; peer/runtime resources were not targeted. After the qualified
commit anchors B, remove the private helper worktree and empty mountpoint
directories created by this session, then record the read-only capacity and
exact-resource absence checks. No shared Docker/cache pruning is permitted.

The named local evidence/recovery root is retained for Bobby's integration
review and recovery, with cleanup after that review/archive. The owner-only
ignored provider-input file is intentionally retained for Bobby to fill; it
is user input, not a disposable test artifact. It is never mounted into the
fixture parity cell or staged by the Control API harness.
