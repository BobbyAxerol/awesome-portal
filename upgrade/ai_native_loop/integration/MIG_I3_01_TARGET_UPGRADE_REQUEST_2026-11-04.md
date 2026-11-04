# MIG-I3-01 — Research-to-combined migration ordering

Status: **CANDIDATE_RESOLVED / NORMAL_MERGE_GATE_OPEN**.
The reproduction below is preserved; current implementation and evidence are
in the integration follow-through section.

Owner: Bobby's platform migration/backend lead. Consumer: AI Native provider
integration. This request does not authorize edits to either source branch,
an installed cell, immutable SQL, or the migration ledger.

## Read first

1. Root `AGENTS.md`, `CLAUDE.md` §9 and Unified Plan §15, especially §15.4.1.
2. A4 integration guide §12 (both data baselines and rollback).
3. `apps/control-api/src/cli/migrate.ts`, its existing narrow historical
   compatibility cases, and migration regression tests.
4. This packet and `I0_I3_COMBINED_BASELINE_2026-11-04.md`.

## Exact inputs and observed failure

| Input | Value |
|---|---|
| Research baseline | `4b8622e50dc84e26886ecfdeb050968a1c245d3e` |
| Thanhvuong handoff | `404d5f0c76e520650be3e11c61f3342eac63b71a` |
| Research SQL inventory | 152 files |
| Combined SQL inventory | 185 files |
| Production runner SHA256 | `2c7921d06a650c0f84e15cbf90244657681a31f4b86d70616c0dbcdd47149c72` |
| Runtime | locked TypeScript 5.9.3, pinned Node 22, disposable PostgreSQL 16 |

Fresh combined installation passes all 185 migrations. On a second empty
disposable database, apply the exact 152 Research migrations, create a test-only
Portal user/workspace, then call the **unchanged production runner** with the
combined directory. It refuses:

```text
Not run migration 1723680000145_ai-native-session-v1 is preceding already run migration 1723680000145_execution-incident-links-operation-lookup-index
```

The old 152 ledger rows and the existing workspace remain byte-equivalent.
There are 14 duplicate numeric prefixes, 0145–0158, for distinct AI/Execution
filenames; full filenames are different. Every SQL file received from either
source remains byte-identical. This is not a duplicate filename or fresh-DDL
failure. It is the normal applied-history ordering gate on an existing target.

## Reproduction

`scripts/ai-native-integration/i3-migration-probe.cjs` invokes the production
runner, using the locked compiler/runtime. It requires an explicitly declared
disposable PostgreSQL hostname (`anpi-i3-pg-<digits>`), pinned Research SQL
export and filename/SHA256 manifest. It refuses an undeclared database host.

The local driver and exact manifests/logs are retained under
`/tmp/portal-ai-native-intake-ktb4irm3/`; `checks/i3-migration-result.json`
contains the observed result. It is a diagnostic, not a migration repair;
exit **2** means qualification failed. Both temporary databases, the PostgreSQL
container and its private network were removed after the check.

## Requested resolution and acceptance

Produce a narrowly scoped, reviewed upgrade design/patch with explicit
ownership and a declared policy for both Research and contributor histories.
Preserve historical SQL bytes and real applied records. Do not substitute
`checkOrder: false`, blanket timestamp edits, fake applied rows, renamed
already-applied files, or deletion/recreation of the target as qualification.
Existing historical compatibility cases are context, not general permission
to copy ledger-repair behavior into this intake.

Required evidence before I3/provider entry:

- Fresh combined install, Research-to-combined and contributor-to-combined
  upgrade, then an idempotent second run.
- Real pre-existing user/workspace data, constraints, migrations and relevant
  AI/Research/Execution records preserved; no synthetic canonical run/evidence.
- Failure/partial-state behavior, concurrency/lock ownership and an explicit
  code/schema rollback limitation appropriate to the selected design.
- Existing migration, auth/isolation and restore regression gates remain
  unchanged and pass. Provider/runtime flags remain OFF.

Return an exact source commit, affected hunks and runnable evidence to the
integration owner. Receive that patch on the integration branch only after
scope/compatibility review; do not modify the concurrently active Research
worktree. I3 and provider P1 remain open until this blocker is resolved.


## Integration follow-through and consumer retake

Bobby subsequently assigned the integration prerequisites directly. The
original failure above remains historical evidence. The integration owner has
implemented forward join 0205 on B; no source branch or historical SQL/ledger
was edited. See [history-join receipt](./I3_HISTORY_JOIN_V1_2026-11-04.md):
fresh/R/T, rerun, preservation, faults/locking and schema equivalence qualify
at **19/19**. Status is now **CANDIDATE_RESOLVED / NORMAL_MERGE_GATE_OPEN**;
no installed target upgrade, source-policy waiver or native-provider PASS is
claimed. The original producer request no longer implies that this session
must stop when it can implement Bobby's follow-through scope itself.
