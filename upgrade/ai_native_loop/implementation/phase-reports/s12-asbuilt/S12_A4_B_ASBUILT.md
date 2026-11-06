# A4-B as-built — QA-03 / F77 headings · QA-04 / F63 dock tools 01 / 05

> Lead note (A4 wave 1, DX-481): this packet's files were integrated by the lead and replayed on the server checkout through the hooks as commit `16af3482` on `feat/ai-native/anx-00-01-thanhvuong`; the packet-worktree shas named below are the agent's local history, not on the branch. The integrated lane results and the W1 register updates are in DX-481; QA-02 / QA-03 follow-ups in DX-482 and `VISUAL_BASELINES_A4.md`.

Branch `a4-B` (base 404d5f0c), worktree `SP/a4w/B`. Commits:
- `6193b1f2` feat(ai-native): F77 heading outline — one module h1, an h2 per focus 00–06, pane and 00 card h3s
- `c93f3ae1` feat(ai-native): F63 dock tools on 01 and 05 enabled exactly when their action row is
- `cb69faad` test(ai-native): A4-B real specs — headings / axe / keyboard on 00–06, dock tools 01 / 05 against their rows
- `5fb99937` test(ai-native): real specs that clicked every dock tool follow each tool's action row (F63)

All four end with `Co-Authored-By: Claude Fable 5.1`. Hooks ran (no `--no-verify`). Nothing pushed.

## 1. F77 — headings

### Discrepancy with the request
The request says the Portal shell owns the page `h1`. It does not. `PortalShell.tsx`, `TopBar.tsx` and `PortalRoutes.tsx` render no `h1`. In this repo the page `h1` comes from each module's own `ModuleHeader` (or from Research's `PageHeader`). AI Native renders no ModuleHeader, so on base its pages had zero `h1`. To get "exactly one `h1` in the document", AI Native now renders that one `h1` itself, at the module root: `AiNativeModule`, visually hidden, text `AI Native Loop`, which is the registry label of `AI_NATIVE_LOOP`. This is the closest the code allows to "the shell owns the h1". If Bobby wants the Portal shell to draw it instead, that is a shell change and goes to packet/lead.

### Heading decision per screen
| Screen | h1 (document) | h2 (inside main) | visible? | h3 |
|---|---|---|---|---|
| 00 Loop Map | AI Native Loop (module, visually hidden) | `Loop Map` | visually hidden: the hi-fi draws only the module title `AI Native Loop`, which stays as it is | the 6 cards are h3s, in their existing styles: Start a conversation · Discuss a run · Explore capabilities · Your work · Resume · Engine has… |
| 01 Start Research | same | `Start research` (the shell header title, now an `h2`) | visible, no visual change | panes (below) |
| 02 Write Indicator | same | `Write indicator` / `Ask about a range` | visible | panes |
| 03 Refine Candidate | same | `Refine candidate` | visible | panes |
| 04 Verify with QuantBT | same | `Verify with QuantBT` | visible | panes |
| 05 Read Results | same | `Read Results` | visible | panes |
| 06 Next Version | same | `Next version` | visible | panes |

- **Panes on 01–06:** three visually hidden `h3`s: `Layers and tools`, `Chart and dock`, `Agent`. The landmarks are now named by them through `aria-labelledby` and keep the same accessible names the old `aria-label` gave them. The hi-fi draws no pane titles.
- **Cards on 01–06:** they get no headings. They are dock or agent content, not page sections, and adding them would be "an h1 on every widget".
- **Styling:** `.an-header-title` keeps its own type tokens, and Tailwind preflight resets heading margins. The 00 card titles get `font-family: inherit`, so the base `h3` display face does not apply.
- **Focus return after dialogs and drawers:** untouched.
- **Not covered:** early-return states (flag-off `NeutralUnavailable`, session ended, 04's StateNotice-only return) have the `h1` but no `h2`.

### Visual snapshots (for packet F)
No snapshot changes. `e2e/visual.spec.ts` has no AI Native path, and no `*-snapshots` directory holds an AI Native image (confirmed). The only visible changes are tag changes with the same computed style.

## 2. F63 — dock tools on 01 and 05

### Tools, conditions and reason sources
| Tool | Screen | Enabled when | Reason source when disabled | Before A4-B |
|---|---|---|---|---|
| Check | 01, 05 | a session exists, its snapshot has been read, the navigation row (if any) allows it, and the row `authoring.validate` is enabled | the server row: `reasonText(reason_code)` plus `reason_detail` in the `details` disclosure. Local reasons: `opens from a session` (no session), `session not read yet` (`DOCK_SESSION_WAIT`). A missing row reads `<action> is not offered in this session` | enabled on PRECONDITION / SOURCE_INVALID rows such as NO_DRAFT, and enabled cold |
| Update chart | 01, 05 | same, with `preview.request` | same | same |
| Review changes | 01, 05 | same, with `proposal.apply` | same | same |
| Run with QuantBT | 01, 05 | same, with `experiments.approve` | same | same |
| Open in Compare | 05 | an alpha and a run are pinned and the run's evidence is readable (not PENDING / NOT_READ) | local precondition: `COMPARE_NO_ALPHA`, `COMPARE_NO_RUN`, then the header CTA's `EVIDENCE_PENDING_REASON` / `NO_RUN_REASON` with the same kind | enabled while evidence was pending |
| Expand (results table) | 05 | a run is pinned and its evidence is readable | the same as the header CTA | always enabled |

- **Why the server row covers all four inputs:** it already folds in the four the request names. Affordance: the flag/flag-off rows. Runtime: dispatch flags. Permission: `AI_NATIVE_REASON_PERMISSION`. Context: NO_DRAFT, NO_PROPOSAL, NO_EXPERIMENT, CHART_CURRENT, already checked.
- **No hard-coded hi-fi strings:** the hi-fi's `sealed evidence · nothing to check` is not used.
- **Locators unchanged:** `data-open-focus`, the group names `Dock tools` / `Results toolbar` and the button names stay as they were. The reason span gains `data-reason-for`.
- **Expand when disabled:** it is drawn by `ToolbarAbsent`, so `[data-expand-table]` exists only when Expand is enabled. The `qe-w5-layout-keyboard` dialog case already skips when the trigger is absent.
- **01 dock status line:** with no draft it now reads `no draft on this session yet · nothing to check · start a draft below or pick a source`.
- **Code:** `requiredGate` is now exported from `shell/LibraryDialog.tsx`.

### Draft matrix notes for the two rows (the lead edits the matrix)
- **QF-01-14:** "A4-B (F63, QA-04): the four dock tools on 01 are enabled exactly when the session's row for the action their target performs (`authoring.validate`, `preview.request`, `proposal.apply`, `experiments.approve`) is enabled. Otherwise they are disabled with that row's reason and detail; cold, they open from a session, and while the snapshot is read they wait. An enabled tool still opens 03 / 02 / 02 / 04 through navigation.resolve. 'nothing to check' now sits beside a disabled Check. This supersedes the always-open routing of DX-P4A-11. Unit: a4bDock.test.tsx (5 tests on 01), s12P4a01 F63 test. Real: QE-A4B-dock-01-05 (cold → fresh NO_DRAFT → Start from template → Check enabled → 03), QE-P20A-start-dock rewritten. The spec_locator 'all disabled with title reason' is met for the states the rows disable; tools the rows enable stay enabled."
- **QF-05-21:** "A4-B (F63, QA-04): Check / Update chart / Review changes / Run with QuantBT on 05 follow the same rows as 01. The readout tools Open in Compare and Expand are disabled with the header CTA's reason until the pinned run's evidence is readable, then enabled; Expand opens Results table and Escape returns focus. Snapshot is still absent. Unit: a4bDock.test.tsx (4 tests on 05), readResults.test (Compare on pending evidence). Real: QE-A4B-dock-01-05 (no run → disabled; COMPLETED run pinned → enabled), QE-P20A-read-dock rewritten. Brush and legend are still R5. DX-P4A-22's always-open routing is superseded."

## 3. Tests (red then green)
| Test file | Tests | Red on base sources | Green |
|---|---|---|---|
| `__tests__/a4bHeadings.test.tsx` (new) | 7: 00 and 01–06 — one h1, the h2 text, pane h3s naming their landmarks, no skipped level | 7/7 red (base source files swapped in) | green |
| `__tests__/a4bDock.test.tsx` (new) | 9 | 5 red on the pre-F63 sources: cold, snapshot wait, fresh rows, 05 routed rows, 05 pending readout | green |
| `s12P4a01.test.tsx` F63 test (changed) | asserted the old "no-draft keeps the route" | — | now asserts Check disabled with the NO_DRAFT reason |
| `readResults.test.tsx` "draws every action…" (changed) | Compare on pending evidence | — | now disabled with `EVIDENCE_PENDING_REASON` |

### Local (Mac)
`npx vitest run src/features/ai-native`: 99 files, 1 356 passed, 0 failed (base 98 files / 1 347 plus 16 new, minus nothing).

### Server lane `~/a4lanes/B` (files copied with tar)
| Lane | Result | vs base |
|---|---|---|
| contracts vitest | 77 files, 1 148 passed, rc=0 | = base |
| control-api tsc | rc=0 | — |
| control-api DB lane | **not run** | — |
| FE vitest (`src/features/ai-native src/research src/app src/portal src/execution/execution.test.tsx`, run directly while the DB lane queued) | 5 853 passed, 3 skipped, 2 failed tests; 4 failed files | see below |
| FE tsc | 8 errors (FoldTimeline 3, LinkedWindowCalendar 5) | = base |
| e2e strict tsc | 3 errors (qe-p14-worker-result, qe-p15-load, qe-w5-walkthrough-recheck) | = base |

- **DB lane:** B changes no control-api file. I stopped my own queued `flock` waiter (pid 659972) after more than an hour behind other packets, and the lane script then ended with rc=143. That is honest, but it is not a run.
- **FE vitest failures:**
  - Two failed files are the axe-core base files (FoldTimeline, LinkedWindowCalendar).
  - The two failed tests are `searchSurface.x2.test.tsx` T09 and `workspaceRoutes.test.tsx` "New Run foundation…". Both files are untouched by B, and both passed alone right after (2 files, 23 passed). They ran while other packets' DB lanes loaded the host (one failure is an act() warning, the other a null under load).
  - Ask the lead to confirm against their own base FE run.
- **FE pass count:** 5 853 = the base 5 839 plus 14. The 16 new tests are in that count, with the 2 load-failures out of it.

## 4. Real specs (compiled; the lead runs them at closing 5)

### New
- **`qe-a4b-a11y-headings.real-spec.ts`**, `QE-A4B-a11y-headings`, mapped `A4-QA-03, F77, DX-477, QE-T047`, lane BROWSER_DOMAIN_REAL. On 00–06 of one session at 1440×900 it asserts:
  - exactly one `h1` (`AI Native Loop`) and exactly one visible `main h2` with the expected name;
  - the DOM outline has no skipped level;
  - the panes are named landmarks.
  - axe runs through a guarded dynamic import of `@axe-core/playwright` (a non-literal specifier, so tsc never resolves it) with color-contrast and region off, as in the repo's unit a11y tests. Heading and landmark rules (heading-order, page-has-heading-one, empty-heading, landmark-unique, aria-allowed-attr, aria-valid-attr-value) fail the test; other findings are listed in the receipt. When axe is absent the receipt records "axe not run" and why.
  - Tab from the skip link reaches the composer, Send and an enabled header CTA on 01–06.
  - On 05, Context › `Details ›` opened with Enter takes focus into the dialog; Escape closes it and focus returns to the opener.
- **`qe-a4b-dock-01-05.real-spec.ts`**, mapped `QF-01-14, QF-05-21, A4-QA-04, F63`.
  - `QE-A4B-dock-01-05` (BROWSER_QUANTBT_REAL):
    - cold 01: all four tools disabled with `opens from a session`;
    - fresh session: the server's `authoring.validate` row is NO_DRAFT, and every tool equals its row;
    - a forced Check click sends nothing;
    - after the person's `Start from template`, Check is enabled and opens 03 with no write;
    - 05 with no run: Compare and Expand are disabled;
    - a COMPLETED run and its alpha pinned (API setup, labelled): both enabled, Expand → Results table, Escape returns focus;
    - the routed tools on 05 match their rows;
    - a second context re-reads the draft and pins.
  - `QE-A4B-dock-01-05-provider-off`: runs only in the adapter-off slot. On the ON half's session, the tools on 01 and 05 still follow their rows and none carries "no AI provider is connected".
- **`dockTools.ts`** (shared helper): `toolState`, `actionRows`, `expectToolsMatchRows`. They compare the page with GET snapshot only (observe only).

### Changed
- **`qe-a3-walk-viewports`:** the landmark now also asserts that `main h2` is visible and that the document has exactly one `h1`; the h2 text goes into the assertions.
- **`qe-p20a-start-dock` (QE-P20A-start-dock), `qe-p20a-read-rows` (read-dock and read-nav's Run with QuantBT), `qe-p29c-nav-rows`, `qe-w5-walkthrough-recheck` #8 on 05:** they assumed every tool is always open. They now compare each tool with its row and click only the enabled ones. Without this they would fail at closing 5 on the new product.

## 5. Open items and missing clauses
1. **Shell `h1` ownership.** The Portal shell draws no `h1`, so AI Native draws its own (visually hidden). If the owner rules that the shell must own it, a PortalShell / ModuleHeader change is needed. VD-V43-X-3 ("shell h1 stays Bobby") is still the owner's call.
2. **Pending-evidence state of the readout tools on the cell.** Missing clause: "a pinned run whose evidence is not yet published draws Compare / Expand disabled with `evidence pending · lane not published` on the real cell". This is proven in unit only; the real spec does not create an active run.
3. **axe on the cell host.** `@axe-core/playwright` / axe-core are absent on the lane host, so the axe half will record "not run" unless the cell host has the package. Missing clause: "axe-core heading rules pass on 00–06 in Chromium on the cell".
4. **Early-return states without an `h2`:** flag-off, session ended, and 04's StateNotice-only return.
5. **Stub journey not run here.** `e2e/ai-native/journeys-s11.ts` R3 clicks `[data-expand-table]` in a stub scenario, which is not in my lanes. If that scenario's evidence is not AVAILABLE, Expand is now disabled there. Please check in the journey lane.
6. **Control-api DB lane** was not completed for B (see §3); no control-api file changed.
7. **Scope manifest.** No new paths outside `apps/portal/frontend/src/features/ai-native/**` and `apps/portal/frontend/e2e/ai-native/real/**`. If the manifest enumerates real-spec files, add `qe-a4b-a11y-headings.real-spec.ts`, `qe-a4b-dock-01-05.real-spec.ts` and `dockTools.ts`. No deletions beyond the replaced test bodies.

## 6. Lead follow-up after closing 5 (F86, DX-484)
`qe-a4b-a11y-headings` failed on 03 at closing 5 (383d1e22): with no source picked the inline picker lists every workspace draft (`Open`) and every registered version (`opens a child draft`, `View source`) before the agent column, and the closing cell held 50 drafts and 169 versions after 190 specs, so Tab alone did not reach the composer in 400 stops. The lead added a bypass block to `AiNativeShell.tsx` — `Skip to conversation`, the first stop inside the shell, the Portal shell's `.portal-skip-link` reused, no tab-index attribute, focusing the composer — two unit tests in `a4bHeadings.test.tsx`, and rewrote the keyboard half of the spec: the bypass lands on the composer, Send follows within eight stops, the header CTA is reached by Tab alone, and the Tab-alone count to the composer is recorded as evidence. The picker's length on a busy workspace stays an owner's call (F86).

