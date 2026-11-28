# DOCS_UPDATE_PLAN · first docs commit on the implementation branch

status: PROPOSED · BASELINE_RECEIVED 7818d563 (2026-10-22) · 2026-10-19 · package B. This is a plan only; nothing in `PACK` is edited by it. It applies after the Start Receipt exists and the pack has entered the baseline; see sibling INTEGRATION_GAPS BR-02.

Scope: the files of V11 §16.1. Owner values come from `tmp/ai-native-impl/OWNERSHIP_AND_GAPS.md` §2–§5, read row by row. V11 §16.1 forbids a global `codex → thanhvuong` replace, so every row below names the exact section or line and its own new owner.

Global rules for the commit:

| Rule | Locator |
|---|---|
| Add a V1.1 changelog entry per file; never rewrite a P1–P4 history entry | V11 §16.1 lead sentence |
| Keep every id: AN-BE-01…10, items 1–34, VD-*, OD-1…6, UXB-T001…T100, VS-A…G, ANX-00…09, CL-*, C01–C08 | V11 §6.2, §8.1, §17.1 |
| Keep P4 counts, shas, digests and verdict MOCK_ACCEPTED as history; runtime results go in new columns or sections | V11 §1.4, §17.1 |
| A new owner value is written only where the row in OWNERSHIP_AND_GAPS gives it; a mixed row is written `T (+Q)` etc. | V11 §5 NA-03 |
| Proposed new ids are written with `[ĐỀ XUẤT]` until Bobby accepts them: AN-BE-11…14 | OWNERSHIP_AND_GAPS §1 |
| `codex` stays where the text is history; it is replaced only in normative or current-status cells | V11 §1.3 |

## 1. `docs/06_HANDOFF.md`

V11 §16.1 row: owner by module, exact base receipt, backend not handed wholesale to codex, drop the rule that a missing mock state waits for a Bobby request.

| Section / row | Change | New wording, one line | Must NOT change |
|---|---|---|---|
| L3 Status line | owner sentence | "Owner of the AI Native Loop FE and domain BE: thanhvuong; provider bridge, QuantBT, Execution and final acceptance: Bobby, per V11 §2.1." | "accepted at the MOCKED level", MOCK_ACCEPTED |
| §1 Branch row, L11 | add a row below it | "Implementation baseline: see START_RECEIPT.md; status PENDING_BOBBY_BASELINE until Bobby sends the full SHA." | the existing Branch, Commits, Earlier commits rows |
| §1 Coverage / Acceptance rows | add "runtime" note | "Runtime columns live in 05_ACCEPTANCE §10; these counts are the P4 mock record." | the P4 numbers |
| §3 Reading rule, L34 | owner of presentation rows | "Presentation-only rows are closed by thanhvuong and reported in the phase report, per V11 §16.3; token values, permission, authority and execution semantics stay with Bobby." | the list of token ids |
| §3 tables (a)–(e) | add column `Owner V1.1` and `Status V1.1` | values from OWNERSHIP_AND_GAPS §4b, one per row | existing columns, row order, 49 rows |
| §3 Counts | add a per-owner line | "V1.1 owners: T 42 · Q 7; status: T closes 35 · Bobby decides 7 · V11 answers 7." | the P4 counts table |
| §3 "If Bobby decides nothing" (b), (c) | two bullets | (b) "cold entry is required by V11 §16.3; requires_run moves to actions"; (c) "owner per V11 §2.1" | (a) and (d) bullets |
| §4 title and Rule, L129–L131 | rename | "Backend index, owner T / P / Q per V1.1" | the source-row column and the 49 ids |
| §4 header, L133 | column rename and two columns | "What must be delivered"; add `Owner V1.1`, `Category V1.1` from OWNERSHIP_AND_GAPS §3 and §4a | the ≤ 25-word cells |
| §4 Counts, L187 | add one bullet | "V1.1 owners: T 42 · Q 6 · per §2 1; Bobby decides 5." | the P4 count bullets |
| §5 each ANX block, rows `Decisions` and `Backend request` | value `CODEX` | owner letter per item from OWNERSHIP_AND_GAPS §3 | hi-fi input tables, UXB counts, roll-up |
| §5 ANX-00 "Hi-fi gives", L217 | one clause | "codex-owned schemas" becomes "T-owned AI Native schemas and Bobby-owned producer contracts" | the counts in the sentence |
| §5 Roll-up "Blocking decisions" | mark answered ids | OD-1, OD-4, OD-6 "answered by V11 §13.1 / §8.1 / §2.1" | other cells |
| §7 row "Backend behaviour is proposed", L493 | last cell | "thanhvuong decides AI Native contracts; Bobby owns producer and bridge contracts; V11 §2.1." | first two cells |
| §7 row "Hi-fi gaps kept ABSENT", L495 | last cell | "Closing in-scope empty / no-op / recovery states is implementation work, no Bobby request needed; V11 §6.4." | the list of ABSENT examples |
| §9 Next step, L524–L527 | rewrite items 2–4 | 2 "thanhvuong: ANX-00 inventory at the baseline SHA"; 3 "Bobby: provider bridge contract, descriptor patch, G1–G3 gaps"; 4 "PR into dev after ANX-00/01, Bobby reviews" | item 1 token decisions |
| new §10 | add | "V1.1 ownership remap: pointer to OWNERSHIP_AND_GAPS.md and the changelog of this commit." | §1–§9 numbering |
| untouched | none | none | §2, §6 Reuse report, §8 digests and rollback |

## 2. `docs/03_BACKEND_DEPENDENCIES.md`

V11 §16.1 row: every AN-BE and new capability mapped to T / P / Q; EXISTING / GAP re-inventoried from code, no default "missing".

| Section / row | Change | New wording, one line | Must NOT change |
|---|---|---|---|
| L5 header note | replace sentence | "AI Native backend: thanhvuong; provider bridge and QuantBT producer: Bobby, per V11 §2.1; items are T tasks or Bobby requests, typed per V11 §15.4." | v2…v5.0 change notes L7–L27 |
| §1 table, L31 | add columns `Owner V1.1`, `Category`, `ANX` | values from OWNERSHIP_AND_GAPS §2 | the five existing columns, AN-BE ids |
| §1 v4.0 notes, L58–L61 | append to each bullet | "V1.1 proposal: AN-BE-11 / 12 / 13 / 14 [ĐỀ XUẤT], owner per OWNERSHIP_AND_GAPS §2." | the label `AN-BE-NEW (codex to number)` kept as history |
| §1 Order and Handoff lists | none | none | H1–H9 checks |
| §2 Existing endpoints | add column `SNAP status` | cancel, Atlas, datasets, preflights, runs, evidence, replay, lineage, compare: EXISTING_CONFIRMED candidate with SNAP operationId; `catalog-v2`, `symbols`, `bar-metadata`, `version-options`, `setup-options`: "not found in SNAP d3d99f26, re-inventory at baseline" | the K08–K38 pointer |
| §3 OD table, L113 | add column `V1.1 status` | OD-1 "V11 §13.1"; OD-2, OD-3 "Bobby decides"; OD-4 "V11 §8.1 server-side"; OD-5 "T for E1 read, Bobby for execution scope"; OD-6 "V11 §2.1" | the "How the hi-fi renders it today" cells |
| §3 VD rows L121–L134 | add `V1.1 status` | values from OWNERSHIP_AND_GAPS §4b | measured values, closures by VD-V50-X-6 |
| §4.1–§4.10 | none | none | all history tables |
| §4.11 Status key paragraph | add one sentence | "V1.1: CODEX rows read as T or Q per OWNERSHIP_AND_GAPS §4a; OWNER rows per §4b." | the status cells themselves |
| §4.5 rows L260, L278 | append | VD-F00-4 "closed: researchEngineAtlasGetV1 found"; VD-F05-1 "T resolver, Q only if route lacks run param" | the v5.0 notes |
| §5 heading, L761 | rename | "Backend requests still open, owner per V1.1" | items 1–16 text and proposed schemas |
| §5 each `@codex` block header | add owner tag per item | e.g. "Backend request (v4.0) · item 1 T (+P)" | block bodies |
| §5 v1 cancel block | add note | "SNAP has researchProgressCancelV1, ADMIN-only; re-check at baseline." | block text |
| §5 picker summary L23 | add note | "SNAP researchAlphaRegistryListV1 takes workspace_id and alpha_id; drafts stay AI Native N04." | the original observation of `/api/v1/alphas` |
| §6 index L916 | add column `V11 status` | EXISTING_CONFIRMED / CONSUMER_EXTENSION / BOBBY_UPSTREAM_GAP / NOT_ENABLED after inventory | the EXISTING / EXTEND / NEW / OPTIONAL column, 38 rows |
| §6 `Owner` column | value per row | `codex` → T; `codex + Research` → T (+Q); `codex + infra` → T (+Q infra grant); `codex + AI engineer` → T (+P where the bridge is touched); `Research` → Q | Gate column G1–G5 |
| §7 L961 lead paragraph | replace | "Documents 17–23 are written by thanhvuong; gates 24–26 are Bobby requests; 27–34 are T with dependencies named." | item numbering 17–34 |
| §7 block headers L964, L1008, L1040 | `@codex` | owner per item, from OWNERSHIP_AND_GAPS §3 | item bodies |

## 3. `docs/01_IA_AND_WIRING.md`

V11 §16.1 row: action / scope / event / revision / resolver; a card available differs from an action that requires binding; matrix from screenshot number to test.

| Section / row | Change | New wording, one line | Must NOT change |
|---|---|---|---|
| §13, §14, §14.1 | none | none | coverage matrices, counts L532 |
| §16.7 Authority pointers | add pointer | "Owner per module: V11 §2.1; backlog owner: OWNERSHIP_AND_GAPS.md." | I01–I16 |
| §18.2 row "Review remaining work", L958 | naming cell | "action id chosen by thanhvuong, VD-V50-04-2 T closes" | operation description |
| §19.3, L1014 | resolver owner | "Resolver: AI Native, thanhvuong; entry actions inside QuantBT screens: Bobby patch, V11 §4.2." | allowlist rules |
| §19 new §19.6 | add table | "Traceability: screen + fixture + label → spec action → action_id → FE handler → backend operation → test; V11 §6.2." | none, new section |
| §19 new §19.7 | add rule | "Card AVAILABLE is navigation; requires_run / requires_alpha are action-level; REQUIRED_BY_V11 §16.3." | 04_PW §8.5 table remains the detail |
| §17 | add event / revision line | "Each event carries event_id, scope, sequence, schema version; V11 §8.3." | nine axes |
| §20 ladder | add columns `IMPLEMENTED`, `INTEGRATION_TESTED` evidence ref and `Owner V1.1` | values stay 0 until runtime evidence | SPECIFIED / CONTRACT_DEFINED / MOCKED counts |

## 4. `docs/04_PORTAL_WIRING.md`

V11 §16.1 row: exact allowed mount files, true routes and return refs; protected Backtest entry-action patches by Bobby.

| Section / row | Change | New wording, one line | Must NOT change |
|---|---|---|---|
| L3 Status | replace | "PROPOSAL; mount files come from SCOPE_MANIFEST.yaml; protected descriptor or screen patches by Bobby, V11 §4.2." | `[ĐÃ KIỂM]` scan date |
| §1 scan | add a dated note | "SNAP d3d99f26 descriptor revision 3 without AI Native cards; deployed revision 5 seen 2026-10-08; re-scan at baseline." | the 2026-10-08 observations |
| §2 descriptor diff L54 | owner | "illustrative; file owner per SCOPE_MANIFEST, default Bobby" | the JSON proposal |
| §6 Backend request | split by owner | descriptor and registry: Q; resolver: T; entry actions on QuantBT screens: Q; picker: T | Vietnamese block text kept as history |
| §8.1–§8.3 | owner | "Resolver and return_context_ref implemented by thanhvuong in the AI Native namespace." | rules and allowlist |
| §8.4 entry actions | add column `Owner` | Q patch or extension point, T consumer | the six rows |
| §8.5 table | add column `V1.1` | `ai-native-read` and `ai-native-next`: "cold entry REQUIRED_BY_V11 §16.3" | other card rows |
| §8.6 | none | none | no-duplicate-run rules |

## 5. `docs/05_ACCEPTANCE.md`

V11 §16.1 row: real results added, mocked history kept; QA / backend owner = thanhvuong in scope; Bobby final acceptance.

| Section / row | Change | New wording, one line | Must NOT change |
|---|---|---|---|
| L3 Status | append | "Runtime results: §10; owner of QA and backend tests: thanhvuong in scope; final acceptance: Bobby." | MOCKED vocabulary |
| §1 table | add columns `Runtime status`, `Evidence ref`, `Commit / build`, `Run by` | NOT_RUN for every row at first | the mock columns and 100 ids |
| §1.1 L137 owner line | add V1.1 line | "V1.1 owners: codex rows → T; infra T086–T090 → T within granted resources, Q for new grants; T099 / T100 → T runs, Bobby accepts." | the P3 line |
| §1.3 | none | none | the five spec-only rows |
| §7 DoD | add column `Owner V1.1` | per group from OWNERSHIP_AND_GAPS §3 items 17–34 | P3 status cells |
| §8 phase report | none | none | P3 template row values |
| §8.2 | none | none | 614-row double-check record |
| §9.3 L506 | split | "With Bobby: VD-V43-X-1, VD-V50-P3-1 … P3-3, descriptor patch. With thanhvuong: CODEX rows of P2." | ids |
| new §10 | add | "Runtime acceptance: UXB-T001…T100, VS-A…G, HF-V1-01…24, HF-V11-01…32 with PASS / FAIL / NOT_RUN / NOT_APPLICABLE and receipts; V11 §17.1, §17.6." | none, new section |

## 6. `docs/00_README.md` and the bundle README

V11 §16.1 row: reading order, deployed dev build ref, provider fixture / real label, how to try each vertical slice.

| Section / row | Change | New wording, one line | Must NOT change |
|---|---|---|---|
| top status block L22 | add bullet | "V1.1 2026-10-19: ownership remap; read OWNERSHIP_AND_GAPS.md after this file." | earlier bullets |
| §3 L111 | wording | "decision register, backend index with owners" | file list |
| new §3.1 | add | "Reading order for implementation: V11 handoff → START_RECEIPT → SCOPE_MANIFEST → this README → 06_HANDOFF → specs." | §3 |
| new §2.1 | add | "Dev build: <ref from receipt>; provider label FIXTURE or the real adapter name; never unlabeled." | §2 static-server recipe |
| new §2.2 | add | "Try VS-A…VS-G on the dev build: entry URL per slice, when runtime exists; NOT_RUN until then." | none |
| §12 | add `12.x V1.1` entry | "ownership remap, no html change" | 12.x history |
| §13 file table | recompute only changed rows | digests of edited docs | html and support.js rows |
| bundle README | same three additions in Vietnamese | as above | reading paths 4b–4e |

## 7. Screen specs 00–06

V11 §16.1 row: current behaviour kept clear; implementation state, data, actions, errors stay with the approved UX; old changelog never overrides.

| File · section | Change | New wording, one line | Must NOT change |
|---|---|---|---|
| all seven · L7 `Owners` row | replace | "Bobby: owner, provider bridge, QuantBT; thanhvuong: AI Native FE and domain BE; V11 §2.1." | other header rows |
| 02–06 · L8 `Contract refs` | append | "owners per OWNERSHIP_AND_GAPS §3" | guide section list |
| all · §7 Backend calls | add column `Owner V1.1` | per family from OWNERSHIP_AND_GAPS §3 | call list |
| all · §11 | add column `Runtime` | NOT_RUN at first | Mock column and ids |
| all · §12 | add one V1.1 line | "V1.1: owner remap; §3 current behaviour wins over this changelog." | superseded-rules lists |
| 00 · §11 L254 00-T22 | owner | "flag toggle + browser, T" | test text |
| 00 · §12 L271, L284 | status | VD-V50-00-1 "T"; VD-F00-3 "T resolver"; VD-F00-4 "closed, Atlas found" | ids |
| 01 · §3 L70, §8 L184, §11 L259 | status | VD-V50-01-1 "T for E1 read; execution admission Bobby" | drawn behaviour |
| 01 · §12 L321, L323 | status | VD-V50-01-1 "T (+Q)"; VD-V50-01-3 "T" | |
| 01, 02 · §11 L301 / L349 | owner | T094 / T097 "T" | test text |
| 03 · §3 L55, §9 L244, §11 L283, §12 L341 | status | VD-V50-03-6 "Bobby producer reasons; T renders" | placeholder wording |
| 03 · §11 L323 | owner | T099 "T runs, Bobby accepts" | |
| 03 · §12 L334 | add | "no-source cold entry REQUIRED_BY_V11" | other still-open items |
| 04 · §4 L94, §5 L102, L112 | status | counts and action ids "T closes" | C05 shape |
| 04 · §11 L319, §12 L341–L344 | owner | 04-T13 "T (+Q)"; VD-V50-04-1, 04-2, 04-4 "T" | |
| 05 · §10 L256 | replace | "ai-native-read opens cold with an in-screen picker, REQUIRED_BY_V11 §16.3" | §10 other bullets |
| 05 · §11 L300, §12 L330, L342, L345 | status | 05-T14 "T runs"; X-11 "V11 answers"; VD-F05-1 "T (+Q)"; VD-F05-4 "T (+Q)" | |
| 06 · §12 L337 | status | VD-V50-X-11 "REQUIRED_BY_V11; descriptor patch by Bobby if protected" | |
| 06 · §5 / §10 | add | "direct-to-verify after Register: REQUIRED_BY_V11 §16.3" | Register dialog behaviour |

## 8. Guide v1.1

File: `upgrade/ai_native_loop/AI_NATIVE_LOOP_V4_5_UX_BACKEND_CONTRACT_UPGRADE_GUIDE_V1_1_VI.md`. V11 §16.1 row: revision note and links only; authority or scope changes need Bobby.

| Section / row | Change | New wording, one line | Must NOT change |
|---|---|---|---|
| after the header block | add revision note | "Revision note 2026-10-19: ownership per handoff V1.1 §2.1; backlog owners in OWNERSHIP_AND_GAPS.md; this guide's text is unchanged." | every section body, sha256 recorded in 03_BE header |

The guide sha `be754e69b7a53935` will change with this note; 03_BE L25 and 06_HANDOFF §1 keep the old sha as the P4 input and gain the new one beside it.

## 9. Files outside V11 §16.1

| File | Plan |
|---|---|
| `docs/02_SOURCE_BASIS.md` | no change; its one `codex` mention at §4 L189 is history |
| html screens, `index.html`, `support.js` | no change in the docs commit; `requires_run` in `index.html` changes only with the descriptor patch |

## 10. Order inside the commit

1. 03_BE and 06_HANDOFF owner columns, from OWNERSHIP_AND_GAPS.
2. 04_PW and 01_IA resolver and traceability rows.
3. 05_ACC runtime columns, all NOT_RUN.
4. Specs 00–06 header and status cells.
5. 00_README, bundle README, guide revision note, §13 digests last.

Open questions for Bobby: same list as OWNERSHIP_AND_GAPS §8, plus one: does the docs commit go on the implementation branch from the baseline SHA, or on `docs/ai-native-loop-hifi` first, sibling BR-02?

## Applied 2026-10-22 (package PD-R, commit 6 input `pack_docs_v11/hifi/docs/**`)

Baseline named in the edits: `7818d5631e0da37563bca5715fd46d40b66ef1de`. Verifier (`verify.py`, scratchpad): ALL_OK on 13 / 13 docs: no line deleted except the planned replacements, no id lost (AN-BE, VD, OD, UXB, T, VS, ANX, HF, CL, C0n, RV45), headings kept in order, every table row at its header width, 0 `PENDING_BOBBY_BASELINE`, one changelog line per doc.

| Doc | Plan rows applied | Lines | sha256-16 before → after |
|---|---|---|---|
| 00_README.md | 7 / 8 (bundle README row not applicable: not in the pack) | 407 → 456 | cf62cee7017f84c7 → cbb0f0948ecfe052 |
| 01_IA_AND_WIRING.md | 7 / 7 | 1100 → 1127 | 9a381f127a7903a5 → 3e5cf67710b99d83 |
| 03_BACKEND_DEPENDENCIES.md | 16 / 16 | 1082 → 1096 | a82761ad76b0a722 → 5b98c0803dc05200 |
| 04_PORTAL_WIRING.md | 7 / 7 | 243 → 257 | 3c067cd9400e3970 → f27032f43d1b31d0 |
| 05_ACCEPTANCE.md | 6 / 6 | 508 → 527 | 0d8ea1a09f00815f → d8c88dfbd0995e11 |
| 06_HANDOFF.md | 17 / 17 | 527 → 544 | 0cea13ead8e37e6e → fff9443c11c01174 |
| screens/00 … 06 | all | 292 → 293, 368 → 371, 379 → 380, 352 → 354, 362 → 367, 350 → 351, 357 → 359 | see commit 6 |
| 02_SOURCE_BASIS.md, html, index.html, support.js | none planned | unchanged | not copied |

Deviations from the plan (all deliberate, recorded here instead of in the docs):
- Heading renames (06 §4, 03 §5) became a "V1.1 title" line under the unchanged heading; the 06 §4 column rename became a reading note (headings and ids stay byte-identical).
- 00 §13 digests: added as a separate V1.1 table; the P4 table untouched.
- 03 §2: the five endpoints the plan expected missing (`catalog-v2`, `symbols`, `bar-metadata`, `version-options`, `setup-options`) exist on `7818d563` and are marked EXISTING_CONFIRMED with `7818d563:packages/contracts/openapi/<file>:<line>` locators; `window-suggestions` also exists (cited in §6).
- 03 picker note applied at L783 (the plan's L23 locator was wrong); 03 §6 gained an `Owner V1.1` column (O02 → Q, O04 → T (+Q)).
- 01 §20 already had IMPLEMENTED / INTEGRATION_TESTED columns; `Evidence ref` and `Owner V1.1` were added instead.
- Spec 04 VD-V50-04-4 written T (+Q) per OWNERSHIP §4a; 04-T13 and 05-T14 owner appended to the Checks cell; spec 01 §8 L184 got a note line (the line is a verbatim html copy); spec 06 direct-to-verify added in §10 only.
- Not applied: the guide revision note (outside `hifi/docs`; adding it would change the guide digest be754e69b7a53935; Bobby decides).
- 15 pristine lines were replaced rather than extended: the status lines of 06 L3, 04 L3, 03 L5, 00 L111; 06 §9 items 2–4 and the §5 ANX-00 clause; 03 §7 lead and its three block headers; the 04-T13 / 05-T14 rows and the spec 05 VD-V50-X-11 bullet. Each replacement keeps the original wording as history where the plan said so.

Noticed while applying (not fixed, outside this package): pristine 06_HANDOFF §8 lists 05_ACCEPTANCE as `2771aa65d60be0aa` while 00_README §13 and the file itself give `0d8ea1a09f00815f`.
