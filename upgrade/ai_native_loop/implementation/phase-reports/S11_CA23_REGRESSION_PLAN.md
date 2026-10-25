# S11 · CA-23 regression plan (manual Backtest, Delta baseline, flag-off) for the lead on the server

status: READY_FOR_LEAD · written 2026-10-25 by S11-Q1 on the Mac · nothing below was run on the server by Q1 · addendum A: §10.4 (`A:472-476`) and CA-23 (`A:515`).

What this proves when it runs: the S11 candidate leaves manual QuantBT Research, the built-in Delta pipeline and Execution V1 / V2 as they were on the baseline, in the same environment; AI Native off answers like never configured. What it never proves: a real built-in run or a real Import (BR-66), the provider (BR-10), capacity (BR-111). No kernel change, no install, no new port, no production touch; kill by PID only; credentials stay in the shell.

Baseline `BASE=5939a3a5` (S11 start, pushed, pre-S11 code). Candidate `CAND` = the S11 head the lead commits at CL-08 (ae716bbe + wave 3). Both trees run on the same server, the same Node, the same test cell, each on its own fresh database.

## 0 · Variables and pre-flight (read-only)

```bash
export REPO=/home/thanhvuong/awesome-primus-portal          # server checkout at the candidate head
export CELL='postgres://<user>:<password>@127.0.0.1:55432'   # test cell, a role allowed to CREATE DATABASE
export BASE=5939a3a5f654b54763207bcfa9b95c3cd8dd161c
export CAND=$(git -C "$REPO" rev-parse HEAD)
export RUN_ID=s11ca23_$(date -u +%Y%m%d%H%M%S)
export OUT=$REPO/tmp/s11-ca23                                # raw logs, not committed
export LR="python3 -I $REPO/upgrade/ai_native_loop/implementation/tools/lane_receipts.py"
mkdir -p "$OUT"
node -v; python3 -V; git -C "$REPO" status --short | head; echo "BASE=$BASE CAND=$CAND"
```

## 1 · Baseline tree beside the candidate (read-only git, no install)

```bash
mkdir -p "$OUT/base"
git -C "$REPO" archive "$BASE" apps/control-api apps/portal packages upgrade/ai_native_loop/implementation | tar -x -C "$OUT/base"
for d in apps/control-api apps/portal/frontend packages/contracts; do
  cmp "$REPO/$d/package-lock.json" "$OUT/base/$d/package-lock.json" && ln -s "$REPO/$d/node_modules" "$OUT/base/$d/node_modules" \
    || echo "LOCKFILE DIFFERS in $d: stop, the baseline needs its own install (lead decision)"
done
```

Expected: the three lockfiles are byte-identical (S11 added no dependency), three symlinks. Remove the symlinks in step 8.

## 2 · Protected code unchanged (kernel, research, Execution V1 / V2)

```bash
cd "$REPO"
(cd apps/portal && shasum -a 256 -c strategy/PROTECTED_SHA256)                                   # expect strategy/main.py: OK
for range in "$BASE..$CAND" "7818d563..$CAND"; do
  echo "$range research/strategy/portal_api:"; git diff --numstat "$range" -- apps/control-api/src/research apps/portal/frontend/src/research apps/portal/strategy \
    apps/portal/backend/src/portal_api ':(exclude)apps/portal/backend/src/portal_api/ai_native' | wc -l                     # expect 0
  echo "$range execution v1/v2:"; git diff --numstat "$range" -- apps/control-api/src/execution apps/control-api/src/execution-v2 \
    apps/portal/frontend/src/execution | grep -v 'r2Ledger' | wc -l                                                         # expect 0 (R2 ledger rows are the lead's appends)
done
```

## 3 · Flag-off and migrations on PostgreSQL (candidate)

```bash
cd "$REPO/apps/control-api"
node -e 'const {Pool}=require("pg");const u=new URL(process.env.CELL);u.pathname="/postgres";const p=new Pool({connectionString:u.toString(),connectionTimeoutMillis:5000});p.query(`CREATE DATABASE portal_${process.env.RUN_ID}_cand`).then(()=>p.end(),e=>{console.error(e.message);process.exit(1)})'
TEST_DATABASE_URL="$CELL/portal_${RUN_ID}_cand" npx vitest run test/ai-native-flag-off.spec.ts test/ai-native-flag-off.db.spec.ts test/ai-native-upgrade.db.spec.ts \
  --reporter=default --reporter=json --outputFile.json="$OUT/flagoff.cand.json" > "$OUT/flagoff.cand.txt" 2>&1; echo "exit=$?" >> "$OUT/flagoff.cand.txt"; tail -6 "$OUT/flagoff.cand.txt"
```

Mac reference on ae716bbe + Q1 (no DB): 1 file passed, 2 skipped; 27 passed / 11 skipped. Expected on the server: 3 files passed, 0 skipped; the DB halves prove global off + every sub-flag gate exactly their routes with a typed 404 and no `ai_native.*` row change, research / core reads byte-identical with AI Native all on, all off and never configured, fresh `1…latest` and `154 → latest` upgrade.

## 4 · Manual Backtest smoke, same environment, baseline vs candidate (control-api research specs)

Each tree gets its own fresh database (setupApp specs truncate the database `TEST_DATABASE_URL` names; research DB specs create and drop their own).

```bash
for tree in base cand; do
  root=$([ "$tree" = base ] && echo "$OUT/base" || echo "$REPO")
  node -e 'const {Pool}=require("pg");const u=new URL(process.env.CELL);u.pathname="/postgres";const p=new Pool({connectionString:u.toString(),connectionTimeoutMillis:5000});p.query(`CREATE DATABASE portal_${process.env.RUN_ID}_r_${process.argv[1]}`).then(()=>p.end(),e=>{console.error(e.message);process.exit(1)})' "$tree"
  (cd "$root/apps/control-api" && TEST_DATABASE_URL="$CELL/portal_${RUN_ID}_r_$tree" npx vitest run test/research \
     --maxWorkers=1 --no-file-parallelism --reporter=default --reporter=json --outputFile.json="$OUT/research.$tree.json" > "$OUT/research.$tree.txt" 2>&1; echo "exit=$?" >> "$OUT/research.$tree.txt")
  $LR --input "$OUT/research.$tree.json" --lane CA23-research --tree "$tree" --command "npx vitest run test/research (TEST_DATABASE_URL fresh)" \
     --exit-code "$(tail -1 "$OUT/research.$tree.txt" | cut -d= -f2)" --root "$root/" --machine "server $(uname -sm) node-$(node -v)" --out "$OUT/research.$tree.receipt.json"
done
$LR --receipt "$OUT/research.cand.receipt.json" --diff "$OUT/research.base.receipt.json"     # expect: added 0
```

`test/research` selects the 194 `research*.spec.ts` files of the control-api suite (ae716bbe) (run create, lineage, progress, preflight, W1 WFO, evidence, P04 golden). A file in `added` is an S11 finding until the DX-270 rules of step 7 say otherwise.

## 5 · Delta baseline through the public read pipeline

```bash
cd "$REPO/apps/control-api"
for tree in base cand; do
  root=$([ "$tree" = base ] && echo "$OUT/base" || echo "$REPO")
  (cd "$root/apps/control-api" && npx vitest run test/research-w7-release-candidate-p04-golden.spec.ts 2>&1 | tail -3)                 # P04 golden: output → persist → API, expect 1 passed on both
  (cd "$root/apps/portal/frontend" && TZ=UTC npx vitest run src/research/{freezeDetail,searchDetail,newRun,runLibrary.fidelity,compareDetail}.test.tsx \
     --reporter=default --reporter=json --outputFile.json="$OUT/delta-fe.$tree.json" > "$OUT/delta-fe.$tree.txt" 2>&1; echo "exit=$?" >> "$OUT/delta-fe.$tree.txt")
  $LR --input "$OUT/delta-fe.$tree.json" --lane CA23-delta-fe --tree "$tree" --command "npx vitest run src/research/{5 Delta files}" \
     --exit-code "$(tail -1 "$OUT/delta-fe.$tree.txt" | cut -d= -f2)" --root "$root/" --out "$OUT/delta-fe.$tree.receipt.json"
done
$LR --receipt "$OUT/delta-fe.cand.receipt.json" --diff "$OUT/delta-fe.base.receipt.json"        # expect: added 0, removed 0
```

S9 reference (Mac): P04 golden 1 / 1 on both trees; Delta FE 266 passed / 24 failed on both, all 24 in `newRun.test.tsx` (macOS casing; on the server the casing debt differs, compare the two server receipts only).

Real built-in Delta run (UXB-T100 real, HF-V1-23 real): only when Bobby grants the dev cell (BR-66). Then: `cd apps/control-api && node test/ai-native-journeys/dev-cell-smoke.mjs --env-file <cell env file>` must print READY for journey B before any run is started from the Research UI by a person; record the run id, the evidence revision and the readout source; otherwise the row stays `NOT_RUN · BR-66`.

## 6 · Frontend regression, same environment

```bash
for tree in base cand; do
  root=$([ "$tree" = base ] && echo "$OUT/base" || echo "$REPO")
  (cd "$root/apps/portal/frontend" && TZ=UTC npx vitest run --reporter=default --reporter=json --outputFile.json="$OUT/fe.$tree.json" > "$OUT/fe.$tree.txt" 2>&1; echo "exit=$?" >> "$OUT/fe.$tree.txt"
   npx tsc -b 2>&1 | grep "error TS" | sed "s#$root/##" | sort > "$OUT/tsc.$tree.txt")
  $LR --input "$OUT/fe.$tree.json" --lane CA23-fe --tree "$tree" --command "TZ=UTC npx vitest run" --exit-code "$(tail -1 "$OUT/fe.$tree.txt" | cut -d= -f2)" --root "$root/" --out "$OUT/fe.$tree.receipt.json"
done
$LR --receipt "$OUT/fe.cand.receipt.json" --diff "$OUT/fe.base.receipt.json"                     # expect: added 0 outside src/features/ai-native
diff <(grep -v 'features/ai-native' "$OUT/tsc.base.txt") <(grep -v 'features/ai-native' "$OUT/tsc.cand.txt") && echo "tsc outside ai-native identical"
grep -c 'features/ai-native' "$OUT/tsc.cand.txt"                                                   # expect 0
```

Widths and keyboard (1280 / 1440 / 1680, Tab order, dialogs, 200 % zoom, axe): the A1 strict browser lane on the Mac (Q-24 accepted, OS / browser / build / data source recorded), exactly as `S10_A1_ASBUILT.md` and the S11-A1 as-built print it: `node ../a1/build_a1.mjs <frontend> ../a1/dist_s11`, then `AI_NATIVE_E2E_STRICT=1 npx playwright test -c e2e/ai-native/playwright.config.ts` with output in `../a1/out_s11`. Pending A1: re-check `SCR/impl/briefs/S11_A1_ASBUILT.md`.

## 7 · Classification of a candidate-only failure (DX-270, unchanged)

A failing file in `added` is **baseline debt** only when all hold, else an **S11 finding** (T if in AI Native files, a Bobby gap otherwise): (1) step 2 shows 0 lines in research / strategy / portal_api and Execution V1 / V2; (2) the spec imports nothing under `apps/control-api/src/ai-native/` and is not an `ai-native*` spec; (3) its failure does not go through the shared wiring touched since `7818d563` (`app.module.ts`, `config.ts`, `QuantBTModule.tsx`, `QuantBTSubnav.tsx`, frontend `tsconfig.json`, contracts `package.json`, the R2 ledger, `contracts-snapshot.json`); (4) it fails the same way on a second run. Write per row: spec, first failing assertion, rule verdicts, label, owner.

## 8 · Clean-up

```bash
cd "$REPO/apps/control-api"
for db in "portal_${RUN_ID}_cand" "portal_${RUN_ID}_r_base" "portal_${RUN_ID}_r_cand"; do
  node -e 'const {Pool}=require("pg");const u=new URL(process.env.CELL);u.pathname="/postgres";const p=new Pool({connectionString:u.toString(),connectionTimeoutMillis:5000});p.query(`DROP DATABASE IF EXISTS ${process.argv[1]} WITH (FORCE)`).then(()=>p.end())' "$db"
done
find "$OUT/base" -maxdepth 4 -type l -name node_modules -delete
unset TEST_DATABASE_URL CELL
```

## 9 · What stays NOT_RUN after this sheet

Real built-in Delta run and real manual Backtest on a granted cell (BR-66, BR-04); provider lanes (BR-10); load on the test DB (BR-111); restore drill (BR-110); server browser (BR-109 decided: Mac lane accepted, Q-24).
