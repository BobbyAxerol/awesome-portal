# Visual baselines · A4 QA-02 (2026-11-06)

What was photographed, what differed from the committed baselines, why each difference is the product and not a
regression, which baselines were re-recorded, and the comparison run that accepts them. The rule of A4 §4 QA-02: a
baseline is re-recorded only after a before / after reading with a stated reason, and only a normal comparison run
(no update mode) is the acceptance. Nothing here is a `--update-snapshots` run taken as a pass.

## 1. Environment (pinned)

| Part | Value |
|---|---|
| Runner | `scripts/portal-web-visual.sh` (run as is, not edited): `mcr.microsoft.com/playwright:v1.62.1-noble`, Node 24 inside the image, rootless Docker (container user `0:0`), repo mounted at `/repo` |
| Server | primus-research, lane `~/a4lanes/F` = the wave-1 tree (712bf56e) plus the lead's QA-02 files (the visual spec with the AI Native entry stubs, `ExecuteRoute.tsx`) |
| Dependencies | `npm ci` from the lock files inside the image (the host's shared `node_modules` lacked `axe-core`, DX-481); `apps/control-api/node_modules` copied from the host checkout because the AI Native spec helpers import the control-api zod |
| Builds | the two production-true webServers of `playwright.config.ts` (`VITE_EXECUTION_PREVIEW_ENABLED=false` on 4174), built fresh for every run |
| Research Loop cells | `RESEARCH_LOOP_VISUAL=1` (the spec is opt-in until its baselines are committed) |
| Threshold | `maxDiffPixelRatio: 0.002`, animations disabled, fonts awaited (the config, unchanged) |

## 2. Runs

| Run | Command | Result | Reading |
|---|---|---|---|
| 1, 2 | `portal-web-visual.sh e2e/visual.spec.ts e2e/research-loop.visual.spec.ts e2e/ai-native/vs-s11.spec.ts e2e/ai-native/a11y.spec.ts` | webServer build failed | `axe-core` absent from the host `node_modules` copied into the lane → `npm ci` in the image (run 2 then failed on `zod` for the AI Native helpers → control-api `node_modules` copied) |
| 3 | same | 92 passed / 104 failed | `visual.spec`: 9 failed, all `portal-map` (§3). `research-loop.visual`: 30 / 30 failed on `unstubbed routes` — the lane's 501 catch-all answered the two AI Native entry reads the Research screens make since S12-A3 (`availability`, `run-origins`), a spec gap, not a baseline (F81). `a11y` 44 / `vs-s11` 21 failed in 10–30 ms: they belong to the AI Native fixture lane (`e2e/ai-native/playwright.config.ts`, `AI_NATIVE_E2E_*`), not to the visual runner — a wrong invocation, recorded here so nobody reads those rows as findings |
| 4 | `research-loop.visual.spec.ts` only, with the entry stubs (comparison, no write) | 19 passed / 11 failed | the 11 cells where the AI Native entries change the frame (§4); the other 19 cells compare equal to the 2026-10-06 baselines |
| 5a | `--update e2e/visual.spec.ts -g portal-map` | 9 re-recorded | §3 |
| 5b | `--update e2e/research-loop.visual.spec.ts -g "<the 11 cells>"` | 11 re-recorded | §4, after the F82 fix of the S07/S08 entry row |
| 6 | `portal-web-visual.sh e2e/visual.spec.ts e2e/research-loop.visual.spec.ts` (comparison) | **131 passed / 0 failed** (`F_RUN6_RC=0`; 100 `visual.spec` + 30 `research-loop.visual` + the fixture-recording check) | the acceptance: every baseline, re-recorded or not, compares equal in a normal run |

Before / after images of every differing cell (expected, actual, diff) are kept on the host under
`~/a4lanes/F_keep/test-results-run3` and `…-run4`; the pre-A4 baselines under `~/a4lanes/F_keep/{visual,rl}-before`.
They are not committed (screenshots are evidence, A4 §9).

## 3. `visual.spec.ts` — the nine Portal Map baselines

Every one of the 9 `portal-map-*` baselines differed (ratio 0.02–0.05; laptop 1280×915 → 1280×944, mobile
390×1915 → 390×1944, tablet 834×1208 → 834×1237). Read on the research laptop pair and the operations mobile pair:

- card 03 Research gains the chip `AI Native Loop · PROTOTYPE` (one row, +29 px);
- the sidebar's Research group is the registry revision 8 group (`QuantBT Backtest`, `AI Native Loop`; `Alpha Pool`,
  `Alpha Mining`, `Strategy Composer` gone) and a `Data & Operations › Data Catalog` group follows;
- the source line reads `registry revision 8 · digest sha256:1aa8fbb0b848…` instead of revision 6 / `761f85a75d6c…`.

Nothing else moved. These are the registry revision 8 changes of S12 (the A3-G as-built, §2 6b, said these baselines
dated from 2026-10-03 and would differ exactly so). The other 91 `visual.spec` baselines compared equal.

Re-recorded (9): `portal-map-{research,operations}-{mobile,tablet,laptop,workstation}-chromium-linux.png`,
`portal-map-print-chromium-linux.png`.

## 4. `research-loop.visual.spec.ts` — the eleven Research Loop cells

The lane answers the entry reads as a server with the module on and no AI Native command answers (`AVAILABLE`,
`NO_AI_NATIVE_COMMAND` for every run) — the state the cell's closing runs in. The 11 cells that differ, each read on
its before / after pair:

| Cell | What the frame gains | Reason |
|---|---|---|
| S01 run library @ laptop, @ mobile | `DISCUSS THIS RUN` on every row's action line (`RunEntryLink`, run_library) and the revision 8 sidebar | S12-A3 U-R7 |
| S02 new run (data declaration) @ mobile, (linked window calendar) @ mobile | `Plan the next version in AI Native` in the header action row; `Start over` wraps to the next line at 390 px | S12-A3 C3 |
| S04 evidence hub, retained WFO @ laptop, @ mobile; fixed P04 profile @ laptop, @ mobile | `Discuss this run →` in the run header; at 1440 the dataset chip row wraps under it (+4 px) | S12-A3 U-R7; the wrap is the header's own flex-wrap |
| S07/S08 execute replay @ laptop, @ mobile | `DISCUSS THIS RUN` above the breadcrumb | S12-A3 U-R7 — **as first photographed the row sat flush to the viewport edge and was clipped at 390 px (F82); fixed before re-recording (`ExecuteRoute.tsx`, the row takes the screen frame's width and gutter)** |
| S10 lineage @ mobile | `Next version` in the version toolbar (a third row at 390 px) | S12-A3 (lineage entry) |

The 19 other cells (S00, S03, S05, S06, S09, S11, S13, S14 at both widths; S02 at laptop; S10 at laptop) compare
equal to their 2026-10-06 baselines and were not re-recorded.

## 5. The AI Native fixture lane (a11y, vs-s11)

Run on the Mac the way the lane is documented (`HANDOFF_TO_BOBBY_PRE_PROVIDER.md`: system Chrome, the build served
through `page.route`, `AI_NATIVE_E2E_STRICT=1`), after `npm ci` of the four packages and the macOS exact-case build
(`evidence/browser/s11-w5-final/build_a1.mjs`, run from the frontend directory).

- Run 1 (committed lane, 404d5f0c + wave 1): 37 of the first 51 failed on `every request answered by a stub route` —
  the lane never answered five reads the shell makes since S12-P30 / S12-P2A / S12-A3: `availability` (56 tests),
  `preferences` (57), `analyses` (13), `loop/summary` (3), `experiments/{id}/continuation/runner` (3), plus a sixth at
  1680 px only (`authoring/sources`). F83: the committed fixture lane lagged the product; closed by the six neutral
  answers in `stubs.ts` (+ the preferences zod module in `zodcheck.ts`).
- Run 2 (with the stubs): axe `scrollable-region-focusable` (serious) on `.an-cs-plot` (02 chart, every settled state)
  and `.an-dock-tools` (05 with every tool disabled). F84, real: a region that scrolls had no focusable content. A
  `tabIndex={0}` on the plot and the three toolbars passed axe but five unit guards forbid it (guide §26.4), reverted; a
  wrapping toolbar (CSS) passed axe but closing 5 failed `qe-p13-dock-1280` (Save pushed below the 1280 × 800 frame),
  reverted. F84 stays open for an owner ruling with F85.
- Run 3 (rebuilt, toolbar wrap — since reverted, so the 05 toolbar row of F84 returns to the strict count): **123 passed / 16 failed** of 139 in 20.7 min. The 16: 11 are F85 (5 axe `.an-cs-plot`, 3 plot height 60 < 110, 3 `data-chart-fit=scroll`, in a11y `vs-a`, `vs-b-fixture`, `s11-write`, `s11-path-b`, `s11-read`, `s11f2-import`, `s11f2-inputs` and vs-s11 `s11-write` / `s11-read` at 1280 and 1440); 1 was the S11-F1 journey's FIXED pin (fixed before the run ended, passes on rerun); 1 was a sixth missing read, `authoring/sources`, which only a 1680 px 05 makes (added to the core, passes on rerun); 3 (`VS-D walk` / `VS-D reject` at 1680, readout stayed GENERATING for 20 s; `s11-next` at 1680, the BRANCH_CHANGED re-read past 10 s) pass on an immediate rerun (11.8 s / 11.3 s / 1.8 s) — timing under the 20-minute single-worker run, not product.
- Rerun of the 13 affected specs with the fixes: 11 passed, 2 failed (`s11f2-import`, `s11f2-inputs` — F85). **Net: 139 − 11 (F85) = 128 pass; the 11 are one open finding with an owner ruling.** Non-strict, the a11y findings go to `findings.txt` and the lane passes; the strict figure is the one reported here.

## 6. Findings opened here

| Id | What | State |
|---|---|---|
| F81 | `research-loop.visual.spec.ts` had no answer for the AI Native entry reads of S12-A3; every cell failed on the catch-all | closed: `aiNativeEntries` (lead, DX-482) |
| F82 | S07/S08 `Discuss this run` row flush to the viewport edge, clipped at 390 px (`ExecuteRoute.tsx`, S12-A3 U-R7) | closed: the row takes the screen frame's width and gutter (1 line replaced, cap 1, DX-482) |
| F83 | the committed AI Native fixture lane answered none of five shell reads added since S12-P30 / P2A / A3 | closed: five neutral answers in `stubs.ts`, `PreferencesZ` in `zodcheck.ts` |
| F84 | axe `scrollable-region-focusable` on the 02 chart plot and the 05 toolbar with every tool disabled | open, owner ruling: tab-stop attribute (guards) and wrapping toolbar (`qe-p13-dock-1280` at 1280 × 800) both tried and reverted |

## 7. Scope

`e2e/research-loop.visual.spec.ts`: `additive_wiring` (hunk A4_QA02, 0 deletions, approval `BOBBY-2026-11-04-A4`).
`e2e/visual.spec.ts-snapshots/portal-map-*.png`, `e2e/research-loop.visual.spec.ts-snapshots/rl-*.png`: `editable`
patterns (binary, no hunk; this register is their reason). `ExecuteRoute.tsx`: the A3 wiring entry, cap raised 0 → 1
for the one replaced line. `features/ai-native/**`, `e2e/ai-native/**`: editable. Guard: 15 FAIL = base.
