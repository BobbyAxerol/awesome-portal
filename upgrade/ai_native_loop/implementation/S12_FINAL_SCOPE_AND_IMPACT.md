# S12 final scope and impact (A3 §3.3, §17)

```text
status:     OPEN · started 2026-11-03 on 9d618e51 (= primus-origin head, verified by ls-remote on the server checkout)
authority:  A3 (Bobby, 2026-11-03, sha256-16 d2392551b8c49c93) · DX-443 (owner split) · DX-444 (AP-01…04) · DX-446 (guard rows)
base:       7818d5631e0da37563bca5715fd46d40b66ef1de (approved base) · range reviewed: 7818d563..HEAD
guard:      scope/scope_check.py on 7818d563..9d618e51: 1 481 rows, 14 FAIL, all explained in DX-446
counts:     every count here and in the summaries comes from tools/closing_manifest.py (DX-445)
```

One row per changed file outside `apps/control-api/src/ai-native/**`, `apps/portal/frontend/src/features/ai-native/**`, their tests and the
cell, and per hunk where a file carries more than one reason. A row names the requirement, the A3 authority, what behaves differently,
the contract version it touches, the regression that covers it and how to roll it back. The scope manifest carries the same rows, one
entry per path with its A3 code; nothing is added as a wildcard (A3 §3.3, §17.3).

## 1. Approved before A3, approval now Bobby's (AP-01…04, DX-444)

| AP | Paths (as in `scope/SCOPE_MANIFEST.yaml` and `approved_hunks.json`) | First recorded | Regression still owed (A3 §1.2) |
|---|---|---|---|
| AP-01 | `apps/portal/registry/registry.json`, `links.v1.json`, `README.md`, `fixtures/*.public.json`, `fixtures/summary.*.json` | DX-415 (Vuong 2026-11-01) | revision 8 backend pins (DX-417), n29, FE consumers |
| AP-02 | `apps/portal/frontend/src/app/PortalRoutes.tsx`, `Sidebar.tsx`, `PortalShell.test.tsx`, `src/portal/navigation.test.ts` | DX-415 | Execution V1/V2 highlight and routes, visual baselines |
| AP-03 | `apps/portal/frontend/src/research/**` R1–R5 hunks | DX-419 | reverse links with return context, legacy rows |
| AP-04 | `apps/portal/frontend/src/execution/execution.test.tsx` (one pin) | DX-419 | behaviour of revision 8, not a renamed number |

## 2. A3 changes of this round

| File / hunk | Requirement | Authority | Behaviour change | Contract | Regression | Rollback |
|---|---|---|---|---|---|---|
| _filled at integration, one row per hunk from the packet as-builts A3-A…I_ | | | | | | |

## 3. Not changed, and why

| Item | Reason |
|---|---|
| `scripts/execution-n29-product-acceptance.py` | `scripts/**` is control-plane; run and reported, not edited, until the owner answers (DX-443) |
| `upgrade/backend/bar05/m0-freeze-manifest.json` | `upgrade/**` docs of another owner; the `links_sidecar` drift is reported with the exact diff |
| QuantBT engine, accounting, WFO maths, Delta kernel, Execution trading, `ai-native/bridge/**` | excluded by A3 §3.2, §14.1, §17.4 |
