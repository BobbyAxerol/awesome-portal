# AI Native dev cell (S12 P5, gate QE-1)

```text
status:    first bring-up 2026-10-28 on primus-research (rootless Docker 29.7.2, compose v5.4.0) · DX-319, DX-328
authority: A2 §6.1–§6.4, §11.2 · decision of thanhvuong 2026-10-28 (self-hosted, no wait on BR-66)
```

A real cell for the A2 real lanes: the branch's own images (control-api, portal-api / quant-worker-py, portal-web), its own PostgreSQL and NATS, the real QuantBT engine pinned by `constraints/portal.txt`, a bit-exact snapshot of the canonical historical market data, four test identities and every AI Native core flag. Only model inference is replaced: the provider slot is the fixture bridge or the S12 P3 scripted test adapter (`cell.sh adapter fixture|test`, DX-325), never a native provider, so no AI lane PASS comes from this cell. Fixture runs and fixture evidence are forced off by the overlay.

## Files

| File | Role |
|---|---|
| `cell.sh` | lifecycle: `init`, `export <commit>`, `snapshot`, `build`, `up`, `activate`, `seed`, `adapter fixture\|test`, `index`, `status`, `down`, `teardown`, `compose …` |
| `compose.ai-native-cell.yaml` | last overlay on `compose.yaml` + `deploy/compose.research-progress.yaml` + `deploy/research-preview/compose.research-preview.yaml` (all used read-only) |
| `control-api-python.Containerfile` | control-api image of the same build + `python3`, the AI Native worker package and the contract files the module resolves at runtime |
| `bootstrap-users.cell.yaml` | `cell-admin` (ADMIN, owner), `cell-researcher`, `cell-outsider`, `cell-revoked` (USER) |
| `identities.py` | one-time credential → random password (owner-only store), personal workspace provisioning, `check` |
| `seed-identities.sql` | labelled identity seed: `cell-researcher` becomes MEMBER of `cell-admin`'s workspace; nothing else |

## Bring-up (on the cell host, as the contributor; no sudo)

Every path has a default under `$HOME` and an override, so the runbook names no personal path:

| Variable | Default | What |
|---|---|---|
| `AI_NATIVE_CELL_CHECKOUT` | `$HOME/awesome-primus-portal` | the checkout `export` archives from |
| `AI_NATIVE_CELL_SRC` | `$HOME/s12cell/src` | the build context (replaced by every `export`) |
| `AI_NATIVE_CELL_HOME` | `$HOME/.config/ai-native-cell` | owner-only env, credentials, identity, receipts |
| `AI_NATIVE_CELL_SNAPSHOT_DIR` | `$HOME/s12cell/hmd-snapshot` | the bit-exact market-data snapshot |
| `AI_NATIVE_CELL_HMD_WHEEL` | `$HOME/pool_alpha/wheels/primus_historical_market_data-0.1.0rc3-py3-none-any.whl` | the approved reader wheel (sha-checked) |

`cell/runbook_check.sh` runs the read-only commands below from `/` (any working directory works) and records the result in the cell home (S12-P11, QE-T084 / QE-T104).

```bash
CELL="$(git -C "${AI_NATIVE_CELL_CHECKOUT:-$HOME/awesome-primus-portal}" rev-parse --show-toplevel)/upgrade/ai_native_loop/implementation/cell"
bash $CELL/cell.sh init                 # ~/.config/ai-native-cell/cell.env (600), port 18490
bash $CELL/cell.sh export <full-sha>    # git archive of the commit under test + approved reader wheel (sha-checked)
bash $CELL/cell.sh snapshot             # bit-exact manifest + crypto / vn datasets, readable by the containers
bash $CELL/cell.sh build
bash $CELL/cell.sh up                   # waits for /api/control/readyz and /api/ready; records image ids
bash $CELL/cell.sh activate             # one-time credentials -> ~/.config/ai-native-cell (600), nothing printed
python3 -I $CELL/identities.py setup    # passwords -> identities.json (600); provisions personal workspaces
bash $CELL/cell.sh seed
bash $CELL/cell.sh index                # research dataset index (BTC/ETH 1h/4h) the New Run setup needs
python3 -I $CELL/identities.py check
```

Real-lane switches (S12-P10, dev cell only):

```bash
bash $CELL/cell.sh adapter test         # scripted test adapter; also sets the review select hook for `qe-j05-` alphas (DX-340)
bash $CELL/cell.sh flag FEATURE_AI_NATIVE_RUN_CANCEL true   # one flag in the cell env, then `cell.sh up` (QF-04-15, DX-339)
bash $CELL/cell.sh ai-native off        # AI Native answers 404 without a control-api restart; a QuantBT run in flight continues (DX-344)
bash $CELL/cell.sh ai-native on
bash $CELL/cell.sh identity             # re-record commit, images, data snapshot, engine release and flags for the receipts
bash $CELL/cell.sh worker separate      # analysis / preview in the isolated ai-native-worker (no network, read-only root, own limits; DX-357), then `up`
bash $CELL/cell.sh worker local         # back to the subprocess runner inside control-api, then `up`
```

Evidence hygiene (S12-P11): `receipt-reporter.ts` passes every kept trace through `cell/redact_trace.py` (session / CSRF cookies, the CSRF header and the sign-in credential become `<redacted>`; a trace that cannot be redacted is deleted). `python3 -I $CELL/secret_scan.py <commit12>` scans the container logs, receipts, shareable copies, traces and the walk-through folder for the cell's secret values and secret-shaped strings and writes counts only to `receipts/secret-scan/<commit12>.txt`. Run Playwright with `--output` under a directory of mode 700: the raw output keeps the unredacted trace until the reporter copies it.

Browser (Mac): `ssh -N -L 18490:127.0.0.1:18490 primus-research`, then `http://localhost:18490` (the `__Host-` Secure cookies work on localhost). In `AUTH_MODE=dev` every request of an identity carries `x-dev-access-email: <username>@azdag.com` (the only form `verifyAccessIdentity` accepts); the Playwright real lanes set it per browser context.

## Limits of this cell (kept, not hidden)

| Limit | Why | Effect on claims |
|---|---|---|
| CPU quotas not enforced | the rootless daemon is delegated only the `memory` and `pids` cgroup controllers | memory / pids limits hold; CPU limits NOT_ENFORCED |
| No AppArmor on `quant-worker-py` | rootless Docker cannot attach a host AppArmor profile; the reviewed seccomp policy stays | research child confinement NOT_PROVEN here; only trusted test sources run |
| Market data is a snapshot | canonical storage is readable only via the host group ACL, which rootless containers never carry | snapshot path + manifest digest in `REAL_E2E_BASELINE_RECEIPT.md`; reader still verifies the manifest |
| MinIO not started | no code path uses object storage; the pinned quay.io digest no longer resolves anonymously | none |
| Artifact volume owned by `node` (DX-331) | the image creates `/var/lib/ai-native` as `node`; a named volume takes that owner only when first created | a cell created before DX-331: `cell.sh compose stop control-api`, `cell.sh compose rm -f control-api`, `docker volume rm ai-native-cell_ai-native-artifacts`, `cell.sh up` (the volume is empty until an analysis succeeds) |
| Analysis / preview run in the control-api container (`FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER`) | the config's dev / test-cell runner; the file transport worker has no deployed service | worker isolation stays NOT_PROVEN until the negative sandbox tests (QE-T077/T078) |

## Teardown

`bash $CELL/cell.sh teardown` removes only the `ai-native-cell` containers and volumes. The snapshot directory and `~/.config/ai-native-cell` are removed by hand.
