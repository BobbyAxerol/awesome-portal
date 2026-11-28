# I0–I2 source intake and Research merge — 2026-11-04

Historical initial-attempt receipt. Current approved retakes and the reproduced
I3 migration blocker are recorded in
[the combined-baseline packet](./I0_I3_COMBINED_BASELINE_2026-11-04.md).
The initial failures below are retained unchanged as evidence of that attempt.

Status: **SOURCE_MERGE_PENDING / I2_GATES_NOT_MET / NATIVE_PROVIDER_NOT_RUN**.
This packet records source reception and merge resolution on Bobby's isolated
branch. It does not accept the contributor's remaining scope/QA rows, qualify
a running combined cell, or authorize promotion to Research, dev/main or production.

I1 is received. I2 has no unresolved index entries, but its merge is **not
committed**: frontend regressions and the normal whitespace gate still need
disposition. HEAD is T_RECEIVED and MERGE_HEAD is R_INITIAL. Neither source
branch is a destination of this operation. I3 and provider P1 have not started.

## 1. Assignment and immutable sources

Bobby authorized receipt of the latest Research checkpoint and Thanhvuong's
handoff into the integration branch, conflict resolution there, and provider
work only after the combined baseline passes. Unified §15 is the phase index.

| Item | Pin / observation |
|---|---|
| Integration worktree | `/home/bobby/portal-ai-native-integration` |
| Writable branch | `chore/ai-native-integration-20261104` |
| Before intake | `adaa3b42fcc8f107c78241710679a827c22c183c` |
| `T_RECEIVED` | `404d5f0c76e520650be3e11c61f3342eac63b71a` |
| Verified source | `primus-origin/feat/ai-native/anx-00-01-thanhvuong`; remote head matched `git ls-remote`, fetched without writing FETCH_HEAD |
| `R_INITIAL` | `4b8622e50dc84e26886ecfdeb050968a1c245d3e` |
| Research source | Owner-designated local `docs/research-loop-plan`, committed checkpoint only |
| Research on origin | `d3d99f26e531c0003415797b932cf2377215a478`; verified remote/fetched head |
| Ancestry | Origin Research is an ancestor of R_INITIAL; local Research is 2,185 commits ahead, not divergent |
| Shared approved ancestor | `7818d5631e0da37563bca5715fd46d40b66ef1de` |
| I1 operation | Fast-forward B to T_RECEIVED; 177 commits, 854 changed files, +133,182/−2,484 from the S11 starting point |
| I2 operation | `git merge --no-ff --no-commit R_INITIAL` on B; 22 conflicted paths reviewed below |
| Provider / credentials | No native adapter, credentials, connection or live provider calls introduced |

Research had staged work belonging to another session when inspected. Its
working tree and index were not copied or edited. No local Research branch ref
or contributor branch was checked out, reset, rebased or pushed. Only B receives
the source commits. Remote-tracking refs were refreshed by fetch, not pushed.

The pending Unified plan was saved outside the checkout before intake:
`/tmp/portal-ai-native-intake-ktb4irm3/`, with its original bytes and patch.
Its SHA256 was `7c4b7ce655382e0fc5ad7629bdec668bbaad83278184bf44cbd6f3fbdf4b049c`;
the identical plan was reapplied after I1, then carried onto the **complete**
Research Unified journal after I2. This backup is local recovery material,
not a dependency that a future checkout must download.

The owner-supplied A4 input is retained unchanged alongside this packet:
`02_BOBBY_PROVIDER_INTEGRATION_RESEARCH_LOOP_PLAN_NEXT_ACTION_V1_1_A4_VI.md`,
SHA256 `32753e2a475478a6495bfabf84293d862d5d5d370dea29387801383ea223e395`.

## 2. Handoff review and acceptance limits

Read at T_RECEIVED: `HANDOFF_TO_BOBBY_PRE_PROVIDER.md` §0,
`S12_FINAL_SCOPE_AND_IMPACT.md`, `CLOSING_MANIFEST.json`, and the updated
`PROVIDER_INTEGRATION_KIT.md`, including host-observed smoke assertions.

- The handoff describes closing-4 images and receipts, 209 core rows reported
  PASS, and native provider NOT_RUN. These are contributor reports, not new
  integration runtime receipts.
- Its scope report still names 15 guard failures: the 14 DX-446 rows and
  migration 198. QE-T101 remains blocked on owner review; the draft-PR row is
  separate. Source reception does not close these rows or widen the guard.
- Visual baselines/AP-02, the declared extra protected-script/n29 hunks, F77,
  native imported profiles, multi-replica/resource/Access cases and the manual/AI
  shared-occupancy browser receipt retain their recorded owner/disposition.
- Raw restricted receipts and the contributor's mutable dev cell were not
  accessed or reused as an integration test cell. No services were restarted.

Consequently this is **B-RECEIVE**, not T-CLOSE, B-QUALIFY or R-PROMOTE.

## 3. Conflict resolutions

No blanket ours/theirs resolution was used. Registry revision **10** identifies
the combined navigation: T's independent revision 8 adds AI Native; R's revision
9 carries self-access and Compare. Neither source branch is changed.

| Conflicted path | Resolution |
|---|---|
| `apps/portal/frontend/src/app/PortalRoutes.tsx` | Keep AI Native module error boundary plus Research's context/self-entry/Compare wiring |
| `apps/portal/frontend/src/app/PortalShell.tsx` | Keep AI Native availability/OFF state and Research V2 command bar, self-navigation, owner entries and counts; pass both sets of sidebar props |
| `apps/portal/frontend/src/app/Sidebar.tsx` | Compose runtime OFF labels with V2 rail groups, self/owner entries, counts and context links; suppress only actual ancestor-prefix highlighting so virtual self/Compare entries keep their own active state |
| `apps/portal/frontend/src/execution/execution.test.tsx` | Pin combined revision 10 while preserving existing delivery-policy assertions |
| `apps/portal/backend/tests/test_frontend_handoff.py` | Pin revision 10; preserve the exact Execution screen-contract assertions |
| `apps/portal/backend/tests/test_portal_registry_api.py` | Pin revision 10 and retain AI Native route/navigation assertions |
| `apps/portal/backend/tests/test_portal_registry_contract.py` | Retain AI Native navigation tests and Research contract cases against combined revision 10 |
| `apps/portal/backend/tests/test_portal_registry_navigation_revision7.py` | Keep revision-7 compatibility exercise and test the combined current revision |
| `apps/portal/backend/tests/test_portal_summary_service.py` | Preserve Research's fourth AVAILABLE feature and AI Native's sixth PROTOTYPE |
| `apps/portal/registry/registry.json` | Preserve both sources' rows and intended navigation changes; revision 10 |
| `apps/portal/registry/fixtures/registry.public.json` | Regenerate from the validated combined registry/service |
| `apps/portal/registry/fixtures/summary.denied.json` | Regenerate with canonical exporter |
| `apps/portal/registry/fixtures/summary.empty.json` | Regenerate with canonical exporter |
| `apps/portal/registry/fixtures/summary.healthy.json` | Regenerate with canonical exporter |
| `apps/portal/registry/fixtures/summary.partial.json` | Regenerate with canonical exporter |
| `apps/portal/registry/fixtures/summary.stale.json` | Regenerate with canonical exporter |
| `apps/portal/registry/fixtures/summary.unavailable.json` | Regenerate with canonical exporter |
| `packages/contracts/contracts-snapshot.json` | Regenerate with the merged snapshot tooling; do not select a stale source digest map |
| `scripts/execution-n29-product-acceptance.py` | Exact revision-10 pin; preserve scope/replacement/delivery semantic checks |
| `services/portal-execution-edge-rs/contracts/n29-product-acceptance-v1/product-acceptance.v1.json` | Revision-10 metadata and generated evidence digests; no delivery/authority grant |
| `services/portal-execution-edge-rs/contracts/n29-product-acceptance-v1/MANIFEST.sha256` | Refresh through the existing N29 evidence tool after semantic validation |
| `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json` | Keep both AI Native and current Research/Execution route records; recount 376 ledger rows |

Additional integration-only updates: carry Unified §15 onto R's existing
§§1–14; refresh `upgrade/research_loop/evidence/P01/route-inventory.live.json`
with its existing generator to 437 repository-wide static routes. The R2 ledger
has a different published denominator and is not relabelled as that census.

The old S11 hook failure was a stale route inventory. The checker was retained;
its generator checked collisions and the protected kernel before writing the
new ledger. No expected visual snapshots were re-recorded.

## 4. Checks and reproducible environment

These checks run on the source-resolution working tree, not a clean final C or
installed runtime. Final candidate qualification remains I3/P7 work.

| Check | Actual result |
|---|---|
| Remote reads and ancestry | PASS for the exact pins in §1 |
| Conflicted paths | All 22 resolved and marked resolved; no unresolved index entries |
| Screen-contract/delivery preservation | PASS: every incoming screen row from T and R is present unchanged in the combined registry |
| Canonical registry exporter | PASS; generated fixtures validated against their schemas |
| N29 evidence refresh | PASS; 39 evidence inputs, runtime effect NONE, semantic checks retained |
| Static route ledger generator | PASS; 437 routes, collision/kernel validation retained |
| Contracts snapshot verification | PASS; all 892 tracked inputs match the regenerated snapshot |
| Python impacted regression | PASS: 101 tests across the five conflicted registry/handoff/summary test files |
| Frontend full typecheck | PASS on the bounded retake; the initial lower-heap attempt exited 134 before diagnostics |
| Frontend focused navigation/entry regression | FAIL: 603/608 assertions passed across 12 files; five failures in Sidebar and shell flag-off digest tests (NAV-I2-05) |
| Immutable migrations and kernel | PASS: all 171 migration paths from T and 152 from R retain their bytes; protected kernel matches both sources |
| Whitespace precondition | FAIL: 570 findings in 42 incoming Research files, all byte-identical to R_INITIAL |
| Normal pre-commit/workspace gate | FAIL: real `git commit` exited 1 at the whitespace guard; full workspace verifier was not reached, and no merge commit was created |
| Fresh/target-upgrade DB compatibility | NOT_RUN; remains an I3 blocker |
| Combined runtime/browser/visual receipt | NOT_RUN |
| Native provider | NOT_RUN |

All verification containers are disposable with explicit unique names, CPU and
memory limits. Source tests have no network; Python test source is mounted
read-only. Package preparation has network but only temporary package metadata
and dependency directories, no repository source, credentials or runtime mounts.

- Python dependency image:
  `sha256:20da76618efb92e1b8930339a6797aba3b5bc72849bdf5173c62617cf554b2b5`.
  Run source from this checkout, not the image's application source. Pytest
  `8.4.2` is installed only into the disposable test dependency directory.
- Node image:
  `node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32`.
  Frontend and Planning dependencies are prepared from their actual lockfiles.
- Generator's first attempt was refused by the read-only root at the image's
  default artifact path. Retake used container tmpfs paths, not host data.
  The Python test image lacked pytest; only the temporary dependency directory
  was extended. Neither issue was hidden as a successful first attempt.
- Initial combined typecheck/test command exhausted the default Node heap
  (exit 134); it did not run Vitest. Typecheck was repeated alone with a 4 GiB
  container / 3 GiB Node heap and exited 0. Focused tests ran separately with
  a JSON result file so failures and denominators remain inspectable locally.

Commands for impacted checks (inside the declared container, with artifact
paths in tmpfs):

```bash
python apps/portal/scripts/export_handoff_contract.py
python scripts/execution-n29-product-acceptance.py --refresh-evidence --write
python packages/contracts/tooling/snapshot.py
node scripts/research-loop-v11/p01-baseline.mjs --write-live-routes
python -m pytest -c apps/portal/backend/pyproject.toml \
  apps/portal/backend/tests/test_frontend_handoff.py \
  apps/portal/backend/tests/test_portal_registry_api.py \
  apps/portal/backend/tests/test_portal_registry_contract.py \
  apps/portal/backend/tests/test_portal_registry_navigation_revision7.py \
  apps/portal/backend/tests/test_portal_summary_service.py \
  -o cache_dir=/tmp/pytest-cache --disable-warnings
```

## 5. I2/I3 blockers and next actions

I2 must be closed before entering I3. Its exact outstanding requests are:

1. **HOOK-I2-04 — incoming whitespace / preserved evidence.** The configured
   normal hook begins with `git diff --cached --check`. It reports 564 trailing
   whitespace lines and six new blank EOF lines across 42 files: 34 original
   audit TXT receipts and eight TypeScript/TSX sources/tests. Every flagged
   file is byte-identical to R_INITIAL. Examples: `alpha-fleet-realtime.contract.ts:123`,
   `bffWorldGovernance.ts:24`, and `UXM-07/ux-audit-A-2026-10-20/acc-activity.txt:69`
   (full prefixes are in the incoming tree). The integration owner must choose
   a compliant handling of source-format debt and literal evidence before a
   merge commit can pass. Do not strip captured evidence, widen attributes,
   disable hooks, override whitespace configuration, or use `--no-verify` to
   manufacture a pass. Source owners' branches remain untouched; any authorized
   resolution belongs on B with explicit evidence-integrity review.
2. **NAV-I2-05 — combined navigation regression review.** The repeated
   two-file diagnostic run passed 25/30 assertions; the complete focused retake
   passed 603/608 across 12 files (10 files green, two red). Five failed: three historic
   flag-off shell digests for `/`, `/execution`, and `/governance/approvals`;
   the flag-off prefix test expected two active entries on `/execution/operations`
   but T's owner-aware matching yields one; and a test expected the
   `/research/alphas` rail entry which T's registry hides. These are not
   automatically accepted as harmless. Review the changed DOM/navigation
   against both source contracts and required browser/visual evidence, then
   correct the implementation or the justified test inputs/expectations on B.
   No digest, expected visual image, or failing assertion was rewritten in
   this intake. Do not call source resolution or typecheck a UI acceptance.

The focused result is saved locally as
`/tmp/portal-ai-native-intake-ktb4irm3/checks/focused-final.json` for diagnostic
recovery. Its intentional AI entry ErrorBoundary negative cases emit errors
to stderr; that file still passed all 35 assertions. The five actual failures
above are the JSON reporter's failures, not those expected console messages.

The actual normal commit used Bobby's required author identity. Its configured
hook rejected the staged merge at `git diff --cached --check` (exit 1).
HEAD remained T_RECEIVED. This is a repository-hook failure, not an automatic
approval-review rejection. No gate was bypassed. Its local log and exit receipt
are in `checks/normal-commit-hook.log` and `checks/normal-commit-hook-result.json`
inside the same recovery directory. The full workspace verifier and all later
hook checks are **NOT_REACHED**, not PASS. The resolved candidate remains staged
only in B for review; it must not be promoted or used as a qualified runtime.

After I2 closes, I3 still requires:

1. **MIG-I3-01 — target upgrade:** 14 prefixes `1723680000145`…`0158` are used
   for different AI Native and Execution migration filenames. All original
   migration bytes are preserved. Inventory the actual applied ledgers before
   choosing a repository-compliant upgrade path; test fresh and disposable
   target-upgrade state. The runner uses `pgmigrations` and delegates ordering
   to the migration library; duplicate numeric prefixes alone do not prove
   an applied-ledger collision or a runtime failure. Do not rename applied migrations, patch a shared
   ledger, delete volumes or infer DB compatibility from this source merge.
2. **SCOPE-I3-02 — contributor residual review:** review the exact DX-446 and
   migration-198 guard rows plus declared protected-hunk/visual obligations.
   Receiving the source does not accept or conceal the reported scope failures.
3. **CELL-I3-03 — combined reception smoke:** allocate a separate cell or an
   explicit sequential lease, keep provider OFF/test adapter, verify auth,
   snapshot/read evidence and workflow smoke. Do not use the active Research
   preview or contributor cell without that allocation.
4. **P1 entry:** I3 must be green, then bind the approved provider/mode,
   credential custody, egress and native-call budget. No native implementation
   or live calls started in this intake slice.

Before eventual promotion, recheck target movement into R_FINAL on B and rerun
affected checks. No automatic Research push/merge or dev/main promotion is
included. Code rollback and database rollback are separate decisions; for this
source-only intake no runtime or DB was changed.

## 6. Reviewed conflict-path line counts

Counts below are the staged source result against each exact parent (T and R),
not a claim that all imported lines were authored during conflict resolution.
The original 22 conflict paths are listed even when a resolution matches a parent.
Plan/packet/input-document counts are reported separately from the final diff.

| Path | Versus T (+/−) | Versus R (+/−) |
|---|---:|---:|
| `apps/portal/frontend/src/app/PortalRoutes.tsx` | +80/−8 | +7/−1 |
| `apps/portal/frontend/src/app/PortalShell.tsx` | +82/−4 | +13/−1 |
| `apps/portal/frontend/src/app/Sidebar.tsx` | +164/−14 | +27/−6 |
| `apps/portal/frontend/src/execution/execution.test.tsx` | +3/−2 | +3/−3 |
| `apps/portal/backend/tests/test_frontend_handoff.py` | +2/−2 | +2/−1 |
| `apps/portal/backend/tests/test_portal_registry_api.py` | +1/−1 | +5/−1 |
| `apps/portal/backend/tests/test_portal_registry_contract.py` | +54/−5 | +39/−2 |
| `apps/portal/backend/tests/test_portal_registry_navigation_revision7.py` | +3/−3 | +21/−3 |
| `apps/portal/backend/tests/test_portal_summary_service.py` | +4/−4 | +3/−2 |
| `apps/portal/registry/registry.json` | +74/−2 | +42/−8 |
| `apps/portal/registry/fixtures/registry.public.json` | +75/−3 | +43/−9 |
| `apps/portal/registry/fixtures/summary.denied.json` | +2/−2 | +2/−2 |
| `apps/portal/registry/fixtures/summary.empty.json` | +2/−2 | +2/−2 |
| `apps/portal/registry/fixtures/summary.healthy.json` | +2/−2 | +2/−2 |
| `apps/portal/registry/fixtures/summary.partial.json` | +2/−2 | +2/−2 |
| `apps/portal/registry/fixtures/summary.stale.json` | +2/−2 | +2/−2 |
| `apps/portal/registry/fixtures/summary.unavailable.json` | +2/−2 | +2/−2 |
| `packages/contracts/contracts-snapshot.json` | +292/−70 | +185/−18 |
| `scripts/execution-n29-product-acceptance.py` | +5/−7 | +4/−2 |
| `services/portal-execution-edge-rs/contracts/n29-product-acceptance-v1/product-acceptance.v1.json` | +20/−20 | +3/−3 |
| `services/portal-execution-edge-rs/contracts/n29-product-acceptance-v1/MANIFEST.sha256` | +1/−1 | +1/−1 |
| `upgrade/upgrade_frontend_plan_hifi/hifi_execution_loop/r2_ledger/capability-inventory.v1.json` | +507/−47 | +2685/−1233 |

Both parents remain immutable inputs. Source-import volume is distinct from
the integration-specific diff, and neither is a runtime acceptance receipt.
