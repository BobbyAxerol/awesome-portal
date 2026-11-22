# ROLLBACK_AND_C4 — A4 integrated acceptance at C (consumer thanhvuong, 2026-11-09)

## 1. Feature / provider OFF path and compatibility at C
Rollback is flags, never a down migration (runbook §4, DX-271). Order at C (unchanged by this campaign): 1 `FEATURE_AI_NATIVE_CAPSULE_IMPORT` → `_BRANCHES`; 2 `_DISPATCH` (no new approve / retry / replay / continuation); 3 `_BATCH`; 4 `_EXPERIMENTS`; 5 `FEATURE_AI_NATIVE` (every route refuses 404 `AI_NATIVE_DISABLED`, the shell draws one neutral panel). Provider OFF = `cell.sh ai-native off` / `AI_NATIVE_PROVIDER_MODE=OFF` without restart. Proven at C in this campaign by: fixture `fonts-routes.spec.ts` flag-off case (every AI Native route refuses, reads 404), lane slots `context-off` (`qe-p22b-tool-flag-off` PASS) and `analysis-off` (`qe-p30e-analysis-off` PASS), adapter-off slot not run (visual_shared lane is Bobby's), flag_off pair not run (compute, R-01). Byte-identical reads under the flags: the slot+/slot- steps restored each prior value (steps.tsv).

Schema compatibility: the disposable cell at C migrates fresh volumes to head `1723680000205_ai-native-worker-fences-v1.sql` (run_identity of the no-compute closing: `migration_head` recorded as the ledger's last applied entry). The shared lane database, which had applied `…013_execution-staged-activation` before the C tree's `…012_z_n09-governance-workflow-legacy-compatibility` existed, refuses the C migration set (R-09) — a forward-migration ordering fact on a pre-existing DB, not a rollback test. B's `…153_execution-native-current-relations-custody` adds a guard trigger on `public.portal_users` that the BR-110 restore recipe does not carry (F-G4-01, R-15).

## 2. Owned resources (exact) and teardown
| Resource | Identity | Owner | Teardown |
|---|---|---|---|
| Disposable cell compose project | `ai-native-cell` on `ubuntu-s-8vcpu-32gb-640gb-intel-sgp1`: portal-web, control-api (+ bootstrap/migrate one-shots), portal-api, quant-worker-py, ai-native-worker, portal-postgres 16.15-alpine, portal-nats 2.x, roadmap-task-board-api; volumes `ai-native-cell_portal-postgres-data`, `ai-native-cell_roadmap-task-board-data`; listener 127.0.0.1:18490 only | thanhvuong | **done 2026-11-09T11:38Z**: `cell.sh teardown` → 0 containers, 0 volumes of the project; images kept |
| Lane checkout | `~/a5lanes/cleanC` at C (frontend/roadmap `node_modules` installed by the visual script, control-api `node_modules` hardlinked from the contributor checkout, same lock) | thanhvuong | kept until Bobby's review; `rm -rf ~/a5lanes/cleanC` afterwards |
| Closing outputs | `~/.config/ai-native-cell/closing/f50ffde76530-20261109T091615Z` (no-compute), `…T110133Z` (a3f), `…T111837Z` (ops_fault); receipts `~/.config/ai-native-cell/receipts/f50ffde76530` (357 files, mode 600) | thanhvuong (host-only; the reset logs and receipts contain test credentials) | retained; redacted pack is the transferable form |
| Manifest work dir | `~/a5lanes/manifest_c` (tool copy + refs + generated manifest) | thanhvuong | removable after review |
| Mac artefacts | scratchpad `a5/` (fixture screenshots, JSON, packets, pack), lead worktree `a5w/lead` | thanhvuong | not committed; removed after DELIVERY is accepted |
No listener added; no Bobby-owned container, volume, network, cache or checkout touched; no host Node/npm install (hardlinked copy of an existing `node_modules`).

## 3. Capacity (root `/`, 621 G)
| When | Used | Free | Note |
|---|---|---|---|
| 2026-11-09 during the no-compute lane | 458 G (74 %) | 163 G | above the 20 % floor |
| before cleanup (after a3f + visual + ops_fault) | 462 G (75 %) | 159 G | docker: images 6.0 GB (11), build cache 25.9 GB (22.6 GB reclaimable, shared host state, not pruned) |
| after cleanup (teardown) | 462 G (75 %) | 159 G | containers 0, volumes 0; the 95 MB of cell volumes freed; images kept for a possible R-13/R-01 rerun |

## 4. Limitations
- Fault drills run inside one compose project (two workers, one host); no host restart, no production custody; BR-110 did not complete at C on 2026-11-09 (F-G4-01) and completed on 2026-11-10 with the pkt08 drill repair (fresh C cell, 77/77 tables, counts/facts/content diff 0).
- The OFF path is proven by route refusals and restored flag values in the lane, not by a deployment.
- Native provider never on (TEST_ADAPTER); the P7 native evidence is reused by citation with one named provider-file delta (IMPACT_AND_REUSE.md).
- 69 compute specs and the `visual_shared` lane are NOT_RUN (envelope / Bobby's lane).

## 5. Retained evidence and cleanup decision
Retained (host-only, owner thanhvuong, TTL until Bobby's acceptance decision + 30 days unless Bobby says otherwise): the three closing out-dirs, the receipts dir, the lane checkout, the manifest work dir. Transferable: the redacted pack `review_pack_a5` (see DELIVERY.md) and this dossier. Cleanup decision taken: the disposable cell was torn down (containers + volumes) once the last lane finished; images and the build cache stay because a rerun under R-01/R-13 would rebuild them from the same tree and the cache is shared host state.
