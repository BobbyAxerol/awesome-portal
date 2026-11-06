# Scope resolution pack — A4 §4 QA-10, §4.2 (the 15 guard FAIL rows, DX-298, migration 1723680000198)

```text
status:    draft for Bobby's one-time decision · 2026-11-05 · guard on 7818d563..404d5f0c: 1 724 rows, 1 709 PASS, 15 FAIL
authority: A3 §17.3 (every FAIL row named and reviewed), A4 §4 QA-10 / §4.2 (one small pack, exact hunks, no fake approval)
rule:      a scope FAIL is a policy row, never a functional test FAIL; "expected FAIL" is not an approval — each row below cites the
           authority it rests on or the exact hunk Bobby decides
```

The 15 rows are all status `A` (files added on this branch); no modified file fails the guard. They fall into three classes.

## 1. `read_only` inputs added as frozen copies (10 rows)

| # | Path | Added by | Content check | Authority / decision needed |
|---|---|---|---|---|
| 1 | `upgrade/ai_native_loop/AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` | `15c1d128` (bundle 9f8aef86a269849c) | identical to `docs/ai-native-loop-hifi` @ `ae3977b9` | the guide is an input of V1.1 (handoff §1); the row fails only because `read_only` forbids *adding* it on this branch. **Decision:** accept as frozen input (DX-446 a) — or Bobby moves it to `docs/research-loop-plan` and the branch drops it |
| 2 | `upgrade/ai_native_loop/hifi/index.html` | `15c1d128` | identical to `ae3977b9` | same as 1 |
| 3 | `upgrade/ai_native_loop/hifi/support.js` | `15c1d128` | identical | same |
| 4 | `upgrade/ai_native_loop/hifi/AI Native 00 Loop Map.dc.html` | `15c1d128` | identical | same |
| 5 | `… 01 Start Research.dc.html` | `15c1d128` | identical | same |
| 6 | `… 02 Write Indicator.dc.html` | `15c1d128` | identical | same |
| 7 | `… 03 Refine Candidate.dc.html` | `15c1d128` | identical | same |
| 8 | `… 04 Verify with QuantBT.dc.html` | `15c1d128` | identical | same |
| 9 | `… 05 Read Results.dc.html` | `15c1d128` | identical | same |
| 10 | `… 06 Next Version.dc.html` | `15c1d128` | bundle bytes less one trailing space (DX-61); differs from the hi-fi follow-up `683b9b95` and from the `docs/ai-native-loop-hifi` tip | a bundle-vs-branch discrepancy, not an edit on this branch. **Decision:** accept the bundle bytes as the frozen input of V1.1, or refresh from `683b9b95` as a docs-only commit (the P4 strings changed in that follow-up are recorded in DX-61) |

None of the ten was edited after `15c1d128` (`git log --follow` shows one commit each). The frontend did not read these files at runtime; they are the design authority the specs quote.

## 2. `protected_shared` — the guard itself (4 rows)

| # | Path | Added by | Authority |
|---|---|---|---|
| 11 | `upgrade/ai_native_loop/implementation/scope/SCOPE_MANIFEST.yaml` | `76d28a95` (ANX-00 start) then per-path entries | the guard's own files are `protected_shared` so that an edit is always visible as a FAIL row. Every A3 / A4 entry carries `approver`, `approval_ref` (`BOBBY-2026-11-03-A3`, or the chat approval of Vuong named in the entry) and a measured deletion cap; no wildcard. **Decision:** Bobby reviews the entries whose `approval_ref` names a chat approval (list in §4) |
| 12 | `scope/approved_hunks.json` | `76d28a95` + A3 hunks | 89 hunks `BOBBY-2026-11-03-A3`; each hunk is one file range with a requirement id |
| 13 | `scope/scope_check.py` | `76d28a95` | the checker; one commit on the branch, unchanged since ANX-00 (`--patch` / `--allow-hunks` were in it from the start) |
| 14 | `scope/test_scope_check.py` | `76d28a95`, `87e4d02d` (A3 wave 1: per-path entry tests) | its tests; `approved_hunks.json` has 7 commits, all A3 hunk batches |

## 3. Migration outside the `ai_native` schema (1 row)

| # | Path | Reason | Invariants and tests | Authority |
|---|---|---|---|---|
| 15 | `apps/control-api/migrations/1723680000198_ai-native-journey-descriptor-v6.sql` | `INSERT INTO research.journey_descriptor_registry` | append-only registry: revisions 1–5 and their content hashes untouched (`research-journey-v5.spec.ts` keeps the v5 content checks); revision 6 = `research/journey.descriptor.v6.ts` with `content_sha256 291b1e13…37ba`, served as the only revision (`research-journey-v6.spec.ts` reads the migration file and refuses a revision-5 or any other pin); rollback keeps history (`SELECT 1`); A3-G entry hooks tested in `ai-native-a3g-entry.db.spec.ts`; closing-4 receipt `QE-A3G-journey` (descriptor revision 6 with the four `ai_native_*` cards) | A3 §12.1 B2 + AP-03 + U-R7 (Bobby approved the Research Journey cards); the same shape as Bobby's own v5 migration. **Decision:** confirm the named exception |

## 4. DX-298 and the entries resting on a chat approval

- DX-298 (`packages/contracts/tooling/snapshot.py`): additive TRACKED entries only; the A3 diff is 171 added lines (`openapi/ai-native-*`, `generated/ai-native-*`, `ai-native/**`) plus 2 comment lines, `verify-generated.sh` +1 `generate_and_compare` line; nothing removed (DX-446). QE-T101 stays BLOCKED until Bobby reads this list.
- Manifest entries approved in chat by Vuong on 2026-11-03 (recorded in the entries' `why`): `scripts/research-loop-v11/p09-foundation.spec.ts`, `scripts/research-p23/w1-w2-read-receipt.mjs` (Journey pin 5 → 6), `services/portal-execution-edge-rs/contracts/n29-product-acceptance-v1/*` (registry revision 7 → 8 + two digests). A3 §1 granted AP-01…04 only; DX-443 said n29 is run, not edited. **Decision:** Bobby confirms these three edits or asks for a revert (HANDOFF §0.3).
- A4 entries (this round), each on Bobby's A4 assignment (2026-11-04, §2.1 / §4) and Vuong's chat approval of the manifest edit on 2026-11-06 (AP-A4-1, "duyệt tất cả"); approval_ref `BOBBY-2026-11-04-A4`; Bobby reviews at merge:

| Path | Class · hunk | What | Deletions | Where |
|---|---|---|---|---|
| `apps/portal/frontend/src/research/runLibrary.test.tsx` | additive_wiring · A4_QA01 | three regression guards appended (QUEUED row, no READY, the chip list), tests only | 0 | DX-481, A4-A as-built |
| `apps/portal/frontend/e2e/research-loop.visual.spec.ts` | additive_wiring · A4_QA02 | `aiNativeEntries`: the lane answers the AI Native availability / run-origins reads of S12-A3 (F81) | 0 | DX-482, `VISUAL_BASELINES_A4.md` §4 |
| `apps/portal/frontend/e2e/visual.spec.ts-snapshots/portal-map-*.png` (9) | editable pattern | re-recorded for registry revision 8 after a before / after review, accepted by a normal comparison (131 / 131) | binary | `VISUAL_BASELINES_A4.md` §3 |
| `apps/portal/frontend/e2e/research-loop.visual.spec.ts-snapshots/rl-*.png` (11 of 30) | editable pattern | re-recorded for the AI Native entries after a before / after review | binary | `VISUAL_BASELINES_A4.md` §4 |
| `apps/portal/frontend/src/research/ExecuteRoute.tsx` | additive_wiring · A3_U_R7 (cap 0 → 1) | the entry row's one className line replaced so it takes the screen frame's width and gutter (F82) | 1 | DX-482, `approved_hunks.json` `a4_note` |

The guard on `7818d563..ef21fd61`: 1 779 rows, 15 FAIL — the same 15 as above (none of the A4 paths fails).

## 5. What this pack does not do

It does not remove the `read_only` / `protected_shared` classes from the guard, does not relabel a FAIL as PASS, and does not turn a scope row into a functional result. After Bobby's decision the guard output is unchanged (the rows stay FAIL by policy) and `QE-T101` moves to PASS with this pack as its evidence.
