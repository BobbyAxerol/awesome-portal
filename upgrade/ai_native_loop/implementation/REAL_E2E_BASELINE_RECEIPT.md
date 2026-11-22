# REAL_E2E_BASELINE_RECEIPT · start of the V1.1-A2 qualification (S12, gate QE-0)

```text
status:      CLOSED for S12 · written 2026-10-28 by S12-P1, final values in §7 (P9, 2026-10-29)
authority:   A2 = AI_NATIVE_LOOP_QUANTBT_REAL_E2E_FULL_FEATURE_ACCEPTANCE_V1_1_A2_VI.md (2026-10-27, sha256-16 efb8ecb8c024f01d, kept on thanhvuong's Mac, not in the branch) §3.1–§3.3, §16.2
continues:   ANX / CL / CA / UXB / HF ids unchanged; S12 = the A2 qualification waves P1…P9 (A2 §16.1 gates QE-0…QE-5)
```

§1–§6 are the QE-0 values, kept as written; §7 holds the measured final values. Values not measured stay `NOT_RUN` / `UNVERIFIED`. No cookie, key, token, DB password or session value is written here (A2 §3.1).

## 1. Git

| Item | Value | How read |
|---|---|---|
| Repo / remote | `git@github.com:PrimusSparkQuant/awesome-primus-portal.git` (`primus-origin`) | `git remote get-url primus-origin` on primus-research |
| Branch | `feat/ai-native/anx-00-01-thanhvuong` | `git branch --show-current` |
| Approved base | `7818d5631e0da37563bca5715fd46d40b66ef1de` (BR-00, tip of `docs/research-loop-plan`; `docs/research-loop-plan` is 906 commits ahead of `dev` `53316263`) | `START_RECEIPT.md`; `git rev-list --count primus-origin/dev..primus-origin/docs/research-loop-plan` |
| Checked-out HEAD at QE-0 | `adaa3b42fcc8f107c78241710679a827c22c183c` | `git rev-parse HEAD` (server and Mac sandbox) |
| Remote branch HEAD at QE-0 | `adaa3b42fcc8f107c78241710679a827c22c183c` (2026-10-27, 0 unpushed) | `git fetch primus-origin` then `git rev-parse primus-origin/feat/ai-native/anx-00-01-thanhvuong` |
| Dirty status | clean (0 porcelain lines, 0 stash) | `git status --porcelain`, `git stash list` |
| Base is ancestor of HEAD | yes; 128 contributor commits | `git merge-base --is-ancestor`; `git rev-list --count 7818d563..HEAD` |

## 2. Code tree versus docs commits

| Item | Value |
|---|---|
| Code head | `322f13085b1aa6bb37368382c086c061f2966936` (tree `005ab962a05dd7fbdd334e8cfa9a59c96c74de49`) |
| Docs heads after it | the P10 docs commit (docs only) |
| Files changed code head → HEAD | 133, all under `upgrade/ai_native_loop/implementation/**` (docs, evidence, as-built notes, commit plans); no file under `apps/`, `packages/`, `services/`, `deploy/`, `compose*.yaml`. HEAD is code-identical to `322f1308`. |

## 3. Builds (wave-5 tree, code-identical to HEAD)

| Build | Digest | Note |
|---|---|---|
| control-api `dist` | `463c8b99038a1c4f` (sha256-16 over the sorted file list + contents) | built on primus-research, Node v20.20.2 (`HANDOFF_TO_BOBBY_PRE_PROVIDER.md` build IDs) |
| frontend `vite build` `dist` | `bbff704b70e2906b` | same |
| AI Native worker package | `apps/portal/backend/src/portal_api/ai_native/pyproject.toml` sha256-16 `70a82ab7829402aa` (package 0.2.0; no image) | image / digest: NOT_BUILT (P5) |
| portal-api / quant-worker-py image | NOT_BUILT (P5) | built from `deploy/images/portal-api.Dockerfile` |

Dependency inputs (sha256-16 at HEAD): `apps/control-api/package-lock.json` `81f9975ea19b321a` · `apps/portal/frontend/package-lock.json` `43f7388ff2e2dad1` · `packages/contracts/package-lock.json` `e20b366ecbc7bf76` · `apps/portal/backend/pyproject.toml` `3abd375cbb990276` · `constraints/portal.txt` (engine pin) — Python side has no lockfile (`QUANTBT_E2E_READINESS.md` Q1).

## 4. Upstream (QuantBT)

| Item | Value | Status |
|---|---|---|
| Engine pin in code | PyPI `quantbt-engine==1.1.1` (`constraints/portal.txt:13`); native `0.4.2` wheels only for linux x86_64 | code read; the running cell's engine = NOT_RUN |
| Built-in profile | `p04.delta-rsi.v1` / alpha version `av_delta_rsi_polynomial_alpha_1_0_0` (no migration seeds it; an ADMIN install call is needed once) | code read |
| Imported profile | `p17.imported-signal-notional.v1` (gated by `FEATURE_RESEARCH_IMPORTED_EXECUTION`) | code read |
| Recipes / protocol | 326 recipes; protocol `three_window_decay` and `advanced` | code read; recipe digest at runtime NOT_RUN |
| Public contract digests | `packages/contracts/contracts-snapshot.json` matches 658 tracked files at HEAD | lane receipt S11 final |

## 5. Cell

| Item | Value |
|---|---|
| Cell ID | none yet (P5). Decision DX-319: self-hosted cell on primus-research (linux x86_64, rootless Docker 29.7.2 of user thanhvuong), own ports / DB / namespace, none of the reserved host ports (4317–4320, 8080, 8081, 8090, 8095, 8096, 8098, 18081, 55432, 55437, 55438, 80, 443, 2000) |
| Market data | `/srv/primus/historical-market-data` (group `primus-market-data-readers`); bounded snapshot copied into the cell namespace in P5 |
| Actors | ADMIN, researcher (same workspace), user outside the workspace, revoked / expired session (A2 §6.3) — seeded in P5 |
| Provider mode | `OFF` until P3; then `TEST_ADAPTER` (FIXTURE_BRIDGE + PROVIDER with an empty egress policy, `FEATURE_AI_NATIVE_PROVIDER_ADAPTER` off) |
| Feature snapshot | `FEATURE_ACTIVATION_MATRIX.md` §cell column (proposed); effective values recorded when the cell boots |

## 6. Evidence and scope

| Item | Value |
|---|---|
| Test runs | none real yet; S11 lanes (fixture, test DB, in-process) stay as reported and are not relabelled (A2 §11.1) |
| Clock | UTC for every instant; UI local time is display only |
| Scope guard | 1 258 rows, 14 FAIL, the same read_only / protected_shared rows (DX-298 review pending) |
| Protected diff | 0 in protected areas; approved hunks only (`packages/contracts/tooling/snapshot.py`, `verify-generated.sh`) |
| Draft PR | not opened yet (QE-T105): thanhvuong opens it into `dev` from the compare page |

## 7. Final values (S12 P10, DX-339…347, 2026-10-29)

| Item | Value |
|---|---|
| Code head tested on the cell | `45b95065aeeb4f4b9f89ff7033dcb55e3513c038` (P10; it carries the real specs that wrote the receipts), then two J06 spec-only commits `d1ac46d7`, `afcb7d88` (J06 rerun on the same images); full SHAs of every S12 commit in `COMMIT_PLAN.md` §S12; the receipts on `247c5f18`, `fa03cb8b`, `8d3a4586` and `e2ef9889` are superseded |
| Docs heads after it | the P10 docs commit (docs only) |
| Cell | `ai-native-cell`, rootless Docker on primus-research, port 18490, identity file in the cell home (commit, images, last migration `1723680000180`) |
| Images | control-api `sha256:0f7e4be9b5eaef7041a146a67c2757d7e68131e7328a86904bd101118534ebe2` · portal-api / quant-worker-py `sha256:45ddd0e6631349512dec11643414a8616379d3079812ba91748b58ece59a0b3b` · portal-web `sha256:d8f523ea2323d2bd4776753640090569ca5105ce7b7ae0f61f77b18a6e29d481` · postgres `sha256:cf78e766…` · nats `sha256:b83efabe…` |
| Engine | quant-worker-py: quantbt-engine 1.1.1, native 0.4.2 (read in the container) |
| Market data | bit-exact snapshot of the canonical historical data, manifest sha256-16 `1f16db3544a9fb59`; research dataset index published by `cell.sh index` |
| Actors | cell-admin (ADMIN, owner), cell-researcher (USER, member), cell-outsider (non-member), cell-revoked (membership removed by J09) |
| Provider mode | TEST_ADAPTER (scripted adapter, empty egress, review select hook for `qe-j05-` alphas); fixture runs / evidence forced off; `FEATURE_AI_NATIVE_RUN_CANCEL` on in the cell only |
| Real-lane receipts | 15 browser + 2 API-check (QE-T004, lane DOMAIN_API_REAL) + 1 BR-110 drill, receipt status PASS on 45b95065; 3 of 12 journeys meet their A2 Pass line (`REAL_BROWSER_E2E_REPORT.md`, sha256-16 each) |
| Matrix | 34 / 236 rows at real PASS (+24 partial) after P10 (`FEATURE_ACTION_TEST_MATRIX.json`) |
| Scope guard | 1 258 rows, 14 FAIL, the same read_only / protected_shared rows (DX-298 review pending) |
| Draft PR | not opened (no `gh` on the hosts); thanhvuong opens it from the compare page, see `HANDOFF_TO_BOBBY_PRE_PROVIDER.md` §0 |
