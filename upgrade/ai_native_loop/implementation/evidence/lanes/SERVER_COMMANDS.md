# S9-Q2 server lane sheet (DX-270 … DX-273, for the lead)

status: READY_FOR_LEAD · written 2026-10-23 by S9-Q2 on the Mac · nothing here was run on the server by Q2.

Scope: the same lanes as the Mac receipts in this folder, on the server checkout of the S9 tree, with `TEST_DATABASE_URL` on the test cell 127.0.0.1:55432 only. Nothing below opens a port, installs a package, pulls an image or touches 4317–4320, 8080, 8081, 8090, 8095, 8096, 8098, 18081, 55437/8, 80/443, 2000. Kill by PID only. Credentials stay in the shell, never in a file.

Variables used below (set by the lead in the shell):

```bash
export REPO=/home/thanhvuong/awesome-primus-portal        # server checkout of the S9 tree
export CELL='postgres://<user>:<password>@127.0.0.1:55432' # test cell, a role allowed to CREATE DATABASE / CREATE ROLE
export RUN_ID=s9q2_$(date -u +%Y%m%d%H%M%S)
export OUT=$REPO/tmp/s9q2-server                          # raw logs, not committed
mkdir -p "$OUT"
```

## 0 · Pre-flight (read-only, BR-110)

```bash
command -v pg_dump psql docker; echo "exit=$?"            # record which exist; restore drill stays NOT_RUN without a pg client (BR-110)
node -v; python3 -V
cd "$REPO" && git rev-parse HEAD && git status --short | head
```

## 1 · A fresh disposable database for the whole suite (R2)

The per-file DB specs (`*.db.spec.ts`, research DB specs) create and drop their own `portal_*` databases through the `postgres` maintenance database of `TEST_DATABASE_URL`; the specs that use `setupApp` truncate the database `TEST_DATABASE_URL` names, so it must be a fresh one. No psql needed:

```bash
cd "$REPO/apps/control-api"
node -e 'const {Pool}=require("pg");const u=new URL(process.env.CELL);u.pathname="/postgres";const p=new Pool({connectionString:u.toString()});p.query(`CREATE DATABASE portal_${process.env.RUN_ID}`).then(()=>p.end(),e=>{console.error(e.message);process.exit(1)})'
export TEST_DATABASE_URL="$CELL/portal_$RUN_ID"
```

Drop it at the end (step 9).

## 2 · R1 protected and scope proof (no DB)

```bash
cd "$REPO"
X=(':(exclude)upgrade/ai_native_loop/hifi' ':(exclude)upgrade/ai_native_loop/AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md' ':(exclude)upgrade/ai_native_loop/implementation/scope')
git diff --name-status -M -z 7818d563..HEAD -- . "${X[@]}" > "$OUT/r1.ns"
git diff 7818d563..HEAD -- . "${X[@]}" > "$OUT/r1.patch"
python3 -I upgrade/ai_native_loop/implementation/scope/scope_check.py \
  --manifest upgrade/ai_native_loop/implementation/scope/SCOPE_MANIFEST.yaml \
  --allow-hunks upgrade/ai_native_loop/implementation/scope/approved_hunks.json \
  --diff "$OUT/r1.ns" --patch "$OUT/r1.patch" | tail -3            # expect result=PASS, failed=0
(cd apps/portal && shasum -a 256 -c strategy/PROTECTED_SHA256)       # expect strategy/main.py: OK
git diff --numstat 7818d563..HEAD -- apps/control-api/src/research apps/portal/frontend/src/research apps/portal/strategy \
  apps/portal/backend/src/portal_api ':(exclude)apps/portal/backend/src/portal_api/ai_native' | wc -l   # expect 0
```

Mac reference: 588 rows / 0 FAIL on `7818d563..7fa9910b`, kernel OK, protected numstat 0. After the S9 commits the row count grows by the S9 files only.

## 3 · R2 control-api whole suite with the test DB (includes R6 / R7 / R8 / R10-P04)

```bash
cd "$REPO/apps/control-api"
npm run build 2>&1 | tail -3
PYTHONDONTWRITEBYTECODE=1 npm test -- --reporter=default --reporter=json --outputFile.json="$OUT/r2.json" > "$OUT/r2.txt" 2>&1; echo "exit=$?" >> "$OUT/r2.txt"
tail -6 "$OUT/r2.txt"
# lane_receipts.py is IMPL/tools/lane_receipts.py on the Mac; on the branch it lands at upgrade/ai_native_loop/implementation/tools/ with the docs copy.
python3 -I "$REPO/upgrade/ai_native_loop/implementation/tools/lane_receipts.py" --input "$OUT/r2.json" --lane R2 --tree "server@$(git rev-parse --short HEAD)" \
  --command "npm test (TEST_DATABASE_URL=<cell>/portal_$RUN_ID)" --exit-code "$(tail -1 "$OUT/r2.txt" | cut -d= -f2)" --root "$REPO/" \
  --machine "server $(uname -sm) node-$(node -v)" --out "$OUT/R2.server.json"
```

Focused reruns of the S9-Q2 DB specs (each creates and drops its own database):

```bash
cd "$REPO/apps/control-api"
npx vitest run test/ai-native-flag-off.spec.ts test/ai-native-flag-off.db.spec.ts test/ai-native-upgrade.db.spec.ts \
  --reporter=default --reporter=json --outputFile.json="$OUT/r6r7.json" 2>&1 | tail -8
```

Expected: `ai-native-flag-off.spec.ts` 8 passed; `ai-native-flag-off.db.spec.ts` 5 passed (R6, 21 boots of the whole app, about 2 to 6 minutes); `ai-native-upgrade.db.spec.ts` 6 passed (R7: fresh 1…156 and 154 → 156 with S7 rows). These two DB files were written blind on the Mac (no PostgreSQL there); a failure in them is a spec defect until proven otherwise, see "Classification".

## 4 · R8 fault matrices on the server DB (subset of R2, rerun alone for a clean receipt)

```bash
cd "$REPO/apps/control-api"
npx vitest run test/ai-native-experiments.db.spec.ts test/ai-native-batch.db.spec.ts test/ai-native-experiments-faults.spec.ts \
  test/ai-native-batch-faults.spec.ts test/ai-native-dispatch.spec.ts test/ai-native-batch-dispatch.spec.ts test/ai-native-bridge-conformance.spec.ts \
  --reporter=default --reporter=json --outputFile.json="$OUT/r8.json" 2>&1 | tail -8
```

| Spec | What it carries | Tests (Mac: run / skipped) |
|---|---|---|
| `ai-native-experiments.db.spec.ts` | S5-B1 PG round trip + S5-D1 approval race, fencing CAS, append-only, crash windows W1–W5 | 13 (0 / 13, DB) |
| `ai-native-batch.db.spec.ts` | S6-B1 batch on PG + S6-B2 VS-C lane on PostgreSQL | 7 (0 / 7, DB) |
| `ai-native-experiments-faults.spec.ts` | S5-D1 fault matrix in memory (W1–W5 scripted authority) | 21 (21 / 0) |
| `ai-native-batch-faults.spec.ts` | S6 batch fault matrix | 12 (11 passed / 0 skipped, 1 todo) |
| `ai-native-dispatch.spec.ts` | S5-B2 dispatch / reconcile | 29 (27 / 2) |
| `ai-native-batch-dispatch.spec.ts` | S6-B2 pacing / Run the rest / revoke | 24 (24 / 0) |
| `ai-native-bridge-conformance.spec.ts` | S8 conformance lane `fixture` (lane `provider` NOT_RUN, BR-10) | 69 (68 / 1) |

## 5 · R4 contracts and R5 worker suites (no DB)

```bash
cd "$REPO/packages/contracts" && npm test 2>&1 | tail -4 && python3 -I -B tooling/snapshot.py --check
python3 -I -B "$REPO/upgrade/ai_native_loop/implementation/tools/validate_bridge_fixtures.py" "$REPO/packages/contracts/ai-native/bridge" | tail -3
for w in analysis_worker preview_worker; do (cd "$REPO/apps/portal/backend/tests/ai_native/$w" && python3 -I -B -m unittest discover -s . -t . 2>&1 | tail -3); done
find "$REPO/apps/portal/backend" -name __pycache__ | wc -l    # expect 0
```

Mac reference: contracts 1 147 passed, snapshot 516 files, bridge 20 fixtures + 9 / 9 probes; analysis 83 (1 skipped), preview 52 (3 skipped on the Mac; 4 on Linux per `PR:ANX-04.md:25-26`). pytest suites NOT_RUN (BR-48).

## 6 · R3 frontend (server debt differs from the Mac)

```bash
cd "$REPO/apps/portal/frontend"
npx vitest run --reporter=default --reporter=json --outputFile.json="$OUT/r3.json" > "$OUT/r3.txt" 2>&1; tail -5 "$OUT/r3.txt"
npx tsc -b 2>&1 | grep -c "error TS"          # known server debt: 8, all src/research/*.test.tsx (axe-core types, F9-08)
npx vite build --outDir "$OUT/dist" --emptyOutDir 2>&1 | tail -3   # passes on the server (PR:ANX-06.md:20)
```

Known S9 finding (not baseline debt): `src/execution/disabledReason.test.ts` fails on any filesystem because ten AI Native buttons have `disabled` without a reason (F12-Q2-1 in `S9_Q2_ASBUILT.md`).

## 7 · R9 research P23 probes

Mac only (no Chrome on the server, BR-109); run in PV13, not here.

## 8 · Classification of a server-only failure (DX-270)

There is no pristine tree on the server. A failing file is **baseline debt** only when all of these hold, else it is an **S9 finding** (F12 if the cause is in thanhvuong's files, a Bobby gap otherwise):
1. R1 is PASS on the same checkout (research, strategy and portal_api code identical to 7818d563).
2. The spec imports nothing under `apps/control-api/src/ai-native/` and is not an `ai-native*` spec.
3. Its failure does not go through the shared wiring touched since 7818d563: `apps/control-api/src/app.module.ts` (+6), `apps/control-api/src/config.ts` (+162), `apps/portal/frontend/src/features/quantbt/QuantBTModule.tsx` (+2 / −2), `QuantBTSubnav.tsx` (+2), `apps/portal/frontend/tsconfig.json` (+3), `packages/contracts/package.json` (+2 / −1), plus the R2 ledger and `contracts-snapshot.json`. Check: `git diff 7818d563..HEAD -- <file>` against the stack and the assertion; a failure in module resolution, DI or config parsing is never baseline debt.
4. It fails the same way on a second run (flakes are named, with both runs' logs).
For every row write: spec, first failing assertion, rule 1–4 verdict, label (`BASELINE_DEBT` / `S9_FINDING`), owner.

## 9 · Clean-up

```bash
cd "$REPO/apps/control-api"
node -e 'const {Pool}=require("pg");const u=new URL(process.env.CELL);u.pathname="/postgres";const p=new Pool({connectionString:u.toString()});p.query(`DROP DATABASE IF EXISTS portal_${process.env.RUN_ID} WITH (FORCE)`).then(()=>p.end())'
node -e 'const {Pool}=require("pg");const u=new URL(process.env.CELL);u.pathname="/postgres";const p=new Pool({connectionString:u.toString()});p.query("SELECT datname FROM pg_database WHERE datname LIKE $1",["portal_ainative_%"]).then(r=>{console.log(r.rows.map(x=>x.datname).join("\n")||"none left");return p.end()})'
unset TEST_DATABASE_URL CELL
```

A `portal_ainative_*` database left behind means a DB spec died before its `afterAll`; drop it by name after reading its spec log.

## 10 · NOT_RUN kept as is

Backup / restore drill (`pg_dump -n ai_native` → disposable restore → read check) without a pg client (BR-110); load profile on the test DB (BR-111, L1); real QuantBT and real provider lanes (BR-04, BR-66, BR-10); UXB-T100 and HF-V1-23 (BR-66); pytest (BR-48); server browser (BR-109).
