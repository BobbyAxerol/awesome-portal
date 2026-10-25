# S11 · CL-01 ownership and baseline (addendum V1.1-A1)

status: COMPLETE (lead, 2026-10-25) · input: addendum `AI_NATIVE_LOOP_THANHVUONG_COMPLETE_ALL_EXCEPT_PROVIDER_ADDENDUM_V1_1_VI.md` (not in the branch, kept on thanhvuong's Mac; sha256 prefix `eb9e6f057997d925`, 659 lines), plan approved by thanhvuong 2026-10-25.

## 1. Git refs (read from Git, not from the 24/10 report)

| Ref | Full SHA | Source |
|---|---|---|
| Approved base (BR-00) | `7818d5631e0da37563bca5715fd46d40b66ef1de` | `git rev-parse 7818d563` on primus-research |
| S11 start HEAD | `5939a3a5f654b54763207bcfa9b95c3cd8dd161c` | `git rev-parse HEAD` on primus-research |
| primus-origin/feat/ai-native/anx-00-01-thanhvuong | `5939a3a5f654b54763207bcfa9b95c3cd8dd161c` | same, tree clean |
| Merged to `dev` / `main` | NO | no merge, no PR before CL-08 |

The Mac clean checkout used for package clones is byte-identical to that HEAD for `apps/` and `packages/`.

## 2. DX-298 (snapshot.py in the scope manifest)

The policy files were committed once at ANX-00 (`76d28a958078a48c3a2db4afc3ab2b64b2e9257a`) and changed once since, in `b41fb199d459b85470ff095a6dd90c2e073507b5` (S10 docs): `git diff --stat 76d28a95 HEAD -- upgrade/ai_native_loop/implementation/scope` = `SCOPE_MANIFEST.yaml | 6 ++++++`, nothing else. The full hunk:

```diff
@@ -88,6 +88,12 @@ editable:
+  - pattern: "packages/contracts/tooling/snapshot.py"
+    owner: T
+    category: T_IN_SCOPE
+    exists_in_snap: true
+    note: "S10 scope exception approved by thanhvuong 2026-10-24: additive TRACKED entries for packages/contracts/ai-native/** only (BR-44, F6-08, F7-08, F10-09, F11-05); no other change to the tool."
+    locator: "S10_COMMON DX-298"
```

Basis: thanhvuong's approval in chat on 2026-10-24 ("Làm luôn"). The same file already carried an approved `additive_wiring` TRACKED_LIST hunk since ANX-00 (DX-24, `approved_hunks.json`), so the product change in `snapshot.py` (115 `ai-native/**` paths added to `TRACKED`, snapshot 516 → 631) is of the kind DX-24 already allowed; DX-298 made the file editable for those entries only. **Bobby has not reviewed DX-298**; it is listed for him in the hand-off. If he rejects it, the six manifest lines and the TRACKED additions revert together, and BR-44, F6-08, F7-08, F10-09 and F11-05 reopen. Nothing else depends on it.

## 3. Scope guard over the full range, policy included

Command (primus-research, HEAD 5939a3a5, no path excluded):

```text
git diff --name-status -M -z 7818d563...HEAD > ns_full
git diff 7818d563...HEAD > patch_full
python3 -I upgrade/ai_native_loop/implementation/scope/scope_check.py \
  --manifest upgrade/ai_native_loop/implementation/scope/SCOPE_MANIFEST.yaml \
  --diff ns_full --patch patch_full --root . \
  --allow-hunks upgrade/ai_native_loop/implementation/scope/approved_hunks.json
```

Result: `rows=800 failed=14 result=FAIL` (exit 1). The 14 rows, all additions (`A`):

| Rows | Class | Why it fails | Status |
|---|---|---|---|
| 9 hi-fi files `upgrade/ai_native_loop/hifi/**` + `AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md` | read_only | immutable design input imported in `15c1d128` (hi-fi v5.0-P4 and guide v1.1, Bobby-designated baseline) | expected; never edited after import |
| `implementation/scope/{SCOPE_MANIFEST.yaml, approved_hunks.json, scope_check.py, test_scope_check.py}` | protected_shared | the guard and its policy, added at ANX-00 (`76d28a95`); the manifest carries the DX-298 hunk above | expected; reported here instead of excluded |

Every product path (`apps/`, `packages/`, R2 ledger) passes. Earlier sprint reports ran the guard with these two directories excluded; from S11 on the full-range run is reported as is, with this table.

## 4. Ownership remap

Every open gap / follow-up at 5939a3a5 is re-homed in the S11 remap (DX-299; copy in `S11_COMMON` notes): T codes now (packages B1…B5, C1…C4, A1), PROPOSAL (consumer finished, protected producer hunk proposed), P (provider-native), Q-ACCESS (privilege / service / host / install), DECIDED (A: §8), RECORD. No row says "codex decides" any more; the nine B_CONTRACT rows (BR-49, BR-59, BR-60, BR-61, BR-112…BR-116) are T work in B1, B2, B4 and C4.

## 5. Decisions applied without asking (A: §8)

Q-15 module acceptance prepared, Draft PR into `dev` at CL-08, no merge · Q-16 no blanket P1 exception · Q-17 dev-cell manifest / smoke by T (C3) · Q-18 / BR-111 no server load without a granted envelope · Q-19 retention / backup mechanisms + runbooks, no deletion run · Q-20 harness evidence labelled as such · Q-21 provider milestone moved to Bobby's live-integration package · Q-22 AI Native side done, protected hooks proposed · Q-23 tokens with passing contrast inside AI Native only · Q-24 / BR-109 Mac browser lane accepted with environment recorded · BR-97 enforcement + consent tested, no external export without a real policy · BR-101 existing capability only.
