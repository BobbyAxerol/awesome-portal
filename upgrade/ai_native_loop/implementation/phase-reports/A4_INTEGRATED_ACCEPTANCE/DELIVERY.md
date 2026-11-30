# DELIVERY — A4 integrated acceptance at C (consumer thanhvuong, 2026-11-09)

## Commits on `feat/ai-native/a4-integrated-acceptance-thanhvuong` (`primus-origin`), author Vuong <thanhvuong11052003@gmail.com>, trailer `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`
| Server sha | Packet | Subject | Hook | scope_check vs C | snapshot |
|---|---|---|---|---|---|
| `3f1bb296` | pkt01 | docs: IQ0 START_ACK | `.githooks/pre-commit` exit 0 | PASS | 892 OK |
| `7cbc48e2` | pkt02 | fix: ANPI-A4-UI-01 Choose Data symbol cards readable at 390 px | exit 0 | PASS | OK |
| `7f208bea` | pkt03 | fix: ANPI-P7-UI-02 bounded registered-version list | exit 0 | PASS rows=12 failed=0 | OK |
| `07bd440d` | pkt03 | docs: requests R-01…R-10 | exit 0 | (same run) | OK |
| `10478099` | pkt04 | test: compact panes — zoom a11y + qe-w5 #26 open the pane first | exit 0 | PASS rows=16 | OK |
| `cf0644bd` | pkt04 | docs: AR packets, provider coverage, R-11 | exit 0 | (same run) | OK |
| `72c97fb4` | pkt05 | test: F30 module boundary consumer proof | exit 0 | PASS rows=17 | OK |
| `f59ebf4e` | pkt05 | docs: R-12 | exit 0 | (same run) | OK |
| `d53fe44d` | pkt06 | docs: dossier — receipt, test results, register, run identity, impact/reuse, rollback, manifest + matrix snapshot, findings, R-13…R-15, delivery | exit 0 | PASS rows=29 failed=0 | 892 OK |
| `e70b313c` | pkt07 | docs: DELIVERY sha closure — pkt06 sha recorded, remote tip after pkt06 | exit 0 | PASS rows=29 failed=0 | 892 OK |
| `38f3902e` | pkt08 | fix: BR-110 drill restores public refs without TRIGGER entries; cell README visual-lane deps (F-G4-01, F-G1-06; R-14/R-15 closed) | exit 0 | PASS rows=31 failed=0 | 892 OK |
| `6017780d` | pkt08 | docs: dossier update — br110 rerun PASS, register/requests/receipt/board | exit 0 | (same run) | OK |
| `9dc29d63` | pkt09 | test: real specs read the tool body under the CITED_READ_RESULT envelope; p13a accepts the schema-feedback sentence (F-G8-01/02, closes F-G1-05 / R-13) | exit 0 | PASS rows=43 failed=0 | 892 OK |
| (this packet) | pkt10 | docs: full closings on C_QA (6017780d 183/192 → 9dc29d63 192/192), CLOSING_MANIFEST_CQA, R-01/R-03/R-09/R-13 replies, F-G8/F-G9 findings, register 36 rows, run identity, impact, board, delivery | normal hook | docs only | OK |
Each packet replays on the server checkout from a clean index, commits with the normal hook (never `--no-verify`), runs `scope_check.py` against C and `snapshot.py --check`, then pushes to `primus-origin` only. No merge, rebase, cherry-pick, amend, force-push, tag or branch deletion. Remote tip before pkt06: `f59ebf4ec2b75208b5a943b178c3cc3fb3c93eb3` = local HEAD, `git status --porcelain` empty. Remote tip after pkt06: `d53fe44d073d9fdcb2d7957baa6483bf023b7a3b` (`git ls-remote --heads primus-origin` = local HEAD, porcelain empty). pkt06/pkt07 are docs-only, so the C_QA source tip named in the receipt stays `f59ebf4e`.

## Index / worktree
Server contributor checkout: clean after every replay. Mac lead worktree: one untracked local file `apps/portal/frontend/vite.live.config.mjs` and `.claude/launch.json` changes (dev preview wiring, never committed) plus the scratchpad; the Mac mirror commits carry different shas (same content) and are not pushed.

## Review target / PR
NOT_YET_OPENED — target decided by the consumer on 2026-11-10 after Bobby (via Vuong) delegated R-03: `chore/ai-native/a4-integrated-baseline-20261109` (= C `f50ffde7`, Bobby's published baseline), so the PR diff is exactly this campaign's commits; review-only, Bobby merges/promotes. Compare: https://github.com/PrimusSparkQuant/awesome-primus-portal/compare/chore/ai-native/a4-integrated-baseline-20261109...feat/ai-native/a4-integrated-acceptance-thanhvuong — Vuong opens it with the prepared body (no `gh` on either machine) and records the URL + remote sha here.

## Redacted artifact pack (separate, approved location)
`review_pack_a5_cqa` on `primus-research` under the thanhvuong account: `~/a5lanes/review_pack_a5_cqa/` — `cell/export_review_pack.sh` on `receipts/9dc29d63b1ff` with the closing `9dc29d63b1ff-20261110T191224Z` (pack_manifest.json, digests.json, raw_evidence_access.json, leak scan; counts in RUN_IDENTITY.json#pack). Raw receipts (602 files), traces and the six closing dirs of 9dc29d63 stay host-only.

Earlier C working pack: `review_pack_a5` on `primus-research` under the thanhvuong account: `~/a5lanes/review_pack_a5/` — 331 files, 12 MB: `pack_manifest.json`, `digests.json` (sha256 per file), `leak_scan.json` (9 files had credential-shaped lines redacted at copy time: reset logs' `change-password` status lines, two spec logs, the findings log; 0 hits after redaction), fixture screenshots (UI-01/UI-02/F30 + full Mac lane), lane summaries/steps/logs of the three C closings (sanitized), the G1/G3/G4/G6 working files, the new manifest. Download: `scp -r primus-research:~/a5lanes/review_pack_a5 .` from an account Bobby grants read access to, or ask thanhvuong for the tarball. Raw credential-bearing artifacts (receipts, traces, reset logs) stay host-only under `~/.config/ai-native-cell/` (owner thanhvuong). The earlier A4 (T) pack, refs10 and run_identity stay where they were: `~/a4lanes/review_pack_a4/` (redacted), separate from this C_QA proof.

## Consumer requests
R-01 … R-15 in BACKEND_AND_OWNER_REQUESTS.md (+ the carried upstream table). Replies recorded 2026-11-10: R-01 GRANTED_VIA_VUONG (verbal, Bobby confirms at review), R-03 DECIDED_BY_CONSUMER (target above), R-13 CLOSED_BY_CONSUMER (cause = B's CITED_READ_RESULT envelope, specs adapted in pkt09), R-14/R-15 CLOSED_BY_CONSUMER (pkt08). Still Bobby's: R-09 (shared lane DB 55432), the carried upstream requests, review of pkt08/pkt09 at merge.

## Final status
**PARTIAL_ACCEPTANCE_WITH_NAMED_EXTERNAL_BLOCKERS** — see INTEGRATED_ACCEPTANCE_RECEIPT.md §5.
