# F9 · items left after ANX-06 (S6)

status: PROPOSED · BASELINE_RECEIVED 7818d563 · opened 2026-10-23 by the lead. Owner T unless noted.

| # | Item | Source | Status (2026-10-23) |
|---|---|---|---|
| F9-01 | Samples for route 12 (202 / 409), route 13 resume and route 15 (202 / 409 / 503) so screen 04 tests stop building those bodies from zod | S6-A1 report | OPEN |
| F9-02 | The approve pause text appears only for a batch head, not for a probe head under the batch flag | DX-193, S6-B2-F1 | OPEN |
| F9-03 | Two reuse checks in the same millisecond tie-break on the random row id, not creation order | S6-B2-F1 #4 | OPEN |
| F9-04 | Routes 10–15 over HTTP with a real session (in-process and gating tests only) | S6-B1 / B2 NOT_RUN | NOT_RUN |
| F9-05 | REAL progress / cancel / create / preflightGet for batch paths | BR-04, BR-66 | NOT_RUN |
| F9-06 | UXB-T088…T092 (fair share, queue position) recorded as `it.todo` | BR-74 | NOT_RUN |
| F9-07 | Recover view needs an explicit node click; the default selection is the first attention node | S6-A1 discrepancy | OPEN (product) |
| F9-08 | `npm run build` on the server stops at `src/research/FoldTimeline.test.tsx` (`axe-core` missing); outside ai-native, `npx vite build` passes | lead, server lane | OPEN (baseline debt) |

## S10 amendments (append-only, 2026-10-24, S10 closeout)

Status corrections for rows closed or re-routed by S10; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Receipts: `phase-reports/S10_CLOSEOUT.md`.

- amend F9-01 · **CLOSED · S10-C1** · route 12 / 13 / 15 dispatch samples generated from the S6-B2 services under `ai-native/experiments/samples/dispatch/`; test `ai-native-dispatch-samples.spec.ts`; FE fixtures rebuilt from them (S10-A1)
- amend F9-02 · **CLOSED · S10-A1** · a probe head READY with `DISPATCH_PAUSED` (or a PAUSED control) reads the batch pause text; test `verifyProbe.test.tsx`
- amend F9-03 · **CLOSED · S10-B1** · side table `reuse_verification_order` (migration 157) orders the latest check deterministically (DX-S10-B1-5); tests `ai-native-s10-b1.spec.ts` "F9-03", `ai-native-s10-b1.db.spec.ts`

## S11 amendments (append-only, 2026-10-25, S11 closeout CL-08)

Status corrections for rows S11 closed, re-homed (DX-299, `phase-reports/S11_REMAP.md`) or kept open; the rows above are not rewritten (DX-289). Format: `- amend <id> · **<status>** · <evidence>`; `tools/gen_open_items.py` reads these lines. Owner class in the status: `T`, `Q · PROPOSAL` (consumer done, protected producer change in `UPSTREAM_PROPOSALS.md`), `Q · Q-ACCESS` (Bobby grants a privilege, service, host, install or policy value), `P` (provider-native). Commits: wave 1 `b3a562a1..4fd147ee`, wave 2 `2601281c..ae716bbe`, wave 3 `b75dbf3a..839e2f02`. Receipts: `phase-reports/S11_CLOSEOUT.md`.

- amend F9-04 · **CLOSED IN SCOPE · S11-C3 (in-process HTTP, characterization)** · routes 10–15 through Fastify `app.inject` with the real SessionGuard (cookie + CSRF + Origin): create / compile / approve / dispatch-remaining / pause / resume / revoke / run cancel, 401 / 403 write nothing; run authority = the S6 scripted double, labelled a test double (never a canonical run); test `apps/control-api/test/ai-native-s11-c3-boots.spec.ts` "S11-C3 · F9-04 routes 10-15 over HTTP with a real session (scripted run authority)"; the REAL half is F9-05; wave 2
- amend F9-05 · **NOT_RUN · Q · Q-ACCESS (BR-66)** · REAL progress / cancel / create / preflightGet need a cell (`DEV_CELL_MANIFEST.md` §5)
- amend F9-06 · **CLOSED IN SCOPE · S11-C4** · UXB-T088…T092 AI side real tests (fair share by person, backpressure, queue position from the AI governor); tests `apps/control-api/test/ai-native-s11-c4-governor.spec.ts` "S11-C4 · BR-12 / BR-74 / F9-06 …" (7), `ai-native-s11-c4.db.spec.ts`; the shared manual + AI half stays `it.todo` in `ai-native-batch-faults.spec.ts` under BR-12 / BR-74 (Q · PROPOSAL); wave 2
- amend F9-07 · **CLOSED · S11-A1** · 04 batch selects `recoverDefaultNode` (attention first, else the node whose command moved last with a run) through the selection read only; an explicit pick posts once (DX-S11-A1-4); tests `s11B5.test.tsx` "F9-07", lane `s11-verify` V2 / V3; wave 3
- amend F9-08 · **CLOSED · RECORD (lead, S11 remap)** · baseline debt outside AI Native: `src/research/FoldTimeline.test.tsx` needs `axe-core` on the server build; not an AI Native item, the debt itself remains in the repository
