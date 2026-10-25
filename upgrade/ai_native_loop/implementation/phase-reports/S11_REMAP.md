# S11 · CL-01 ownership remap of every open item (DX-299)

Source: `gen_open_items.py` at 5939a3a5 (79 gaps / 67 follow-ups) re-read against A: §6–§8. Classes: `S11-<pkg>` T codes it now · `PROPOSAL` T builds / keeps the consumer fail-closed and writes the minimal protected-producer hunk · `P` provider-native (Bobby) · `Q-ACCESS` a privilege, service, host or install Bobby must grant · `DECIDED` closed by an A: §8 decision · `RECORD` record-only, the lead closes it.

| Item(s) | Class | Note |
|---|---|---|
| BR-49 / F6-20 | S11-B1 | session-less Import source affordance + handler |
| BR-59 / F7-13 | S11-B1 | `version_label` on the revision header (safe parse, no execution) |
| BR-60 / F7-14 | S11-B1 | per-revision contract read: declarations, defaults, pins; Inputs provenance |
| BR-61 / F7-17 | S11-B1 | latest validation read by draft + revision (+ source digest) |
| BR-115 / F7-15 | S11-B1 | draft origin `ANALYSIS` (Path B end to end) |
| F7-02, F7-03, F7-22 | S11-B1 | helper layers where the public loader allows (else PROPOSAL BR-51); agent-path Check / Register prerequisites; preview reuse after Apply decided |
| F7-18 / BR-62 | S11-B1 → PROPOSAL if the analyser span is producer-only | AI-side span from the AI Native parse if possible |
| BR-114 | S11-B2 | `available_actions` send kinds + `action_id` on 02 / 03 / 04 |
| F14-02 | S11-B2 | gateway enforces `task_kinds` on every attempt incl. v0 |
| F14-03 | S11-B2 | replay lookup before the flag classifier (fix, not record) |
| F6-06 / BR-41 | S11-B2 | catalog hides analysis tools while the flag is off |
| F7-07 / BR-58 | S11-B2 | 502 in `AiNativeErrorStatus` |
| F14-01 | S11-B3 | `rows_dropped` on the public artifact manifest (migration 160) |
| F14-04 | S11-B3 | cancel across replicas / transports (durable cancel request) |
| F14-05, BR-80, BR-89 (AI side) | S11-B3 | stored upstream status projection with bounded polling; producer event stays PROPOSAL |
| F14-06, F14-10, F7-09 | S11-B3 | full STOP scan; sample names; compute axis split decided |
| BR-53 / F7-04 | S11-B3 (+ Q-ACCESS container) | preview SSE + limits config; container proof needs a runtime |
| BR-36 / F6-01, BR-47 / F6-09 | S11-B3 (+ PROPOSAL compose / image) | deployment transport adapter, packaging manifest under `WK/` |
| BR-38, BR-46 / F6-10 | S11-B3 (+ Q-ACCESS) | sandbox config + negative tests; isolation stays NOT_PROVEN without a container runtime |
| BR-54 / F7-05, BR-37 | PROPOSAL (B3 writes) | Dockerfile copy hunk; worker result route through gateway |
| BR-107 | S11-B3 (+ Q runs) | orphan / staging cleanup mechanism, dry-run default, runbook |
| BR-116 / F10-06 (backend), BR-83 | S11-B4 | capsule list + selection; internal export, import validation, redaction |
| BR-85 | S11-B4 | research branch object behind `FEATURE_AI_NATIVE_BRANCHES` |
| BR-112, F6-13 | S11-B4 | typed cutoff refusal + retrospective switch; cutoff rule carried end to end |
| BR-101 | S11-B4 | usage totals by existing capability, no new aggregate permission |
| BR-71 / F8-01 | S11-B5 | human-only path to READY (windows, pins, validation, review) |
| BR-76 | S11-B5 | finite approved batch continues without a click while permits / budget hold |
| F5-27 | S11-B5 | Retry review + `experiments.prepare` wired |
| F8-10 / BR-63 (AI side) | S11-B5 | stranded intent sweep → OUTCOME_UNKNOWN + reconcile; producer lookup PROPOSAL BR-14 |
| BR-13, BR-14, BR-67, BR-70, BR-72, BR-73, BR-75, F8-08, F8-11, F8-12, F8-13, BR-64, BR-65 | PROPOSAL (B5 writes, consumer checked) | canonical admission / dedupe / permit / abort / setup options |
| F14-07, BR-24 | S11-C1 | lexical observe flush; retention mechanism (not run) |
| RAG field manifest, instruction / skill packs, context manifest, cache / usage invariants (A: §4) | S11-C1 | |
| F11-04, F11-07, BR-100 (consumer), BR-97 (enforcement), BR-95 / BR-103 / BR-104 consumer prep, integration kit (A: §5.5) | S11-C2 | |
| BR-04 / BR-66, F5-13, F6-15, F9-04, BR-108, BR-110 (runbook) | S11-C3 | dev-cell manifest / smoke / health, in-process boots, metrics registry, drill runbook |
| F5-12, F7-10, F8-09, F9-05, F10-08, F14-11 | Q-ACCESS (C3 records) | real cell rows NOT_RUN unless C3 proves a granted path |
| BR-48 / F6-11 | Q-ACCESS | pytest install forbidden; stdlib lane stands |
| F9-08 | RECORD | baseline debt outside AI Native (`FoldTimeline.test.tsx` axe-core) |
| BR-34 / F5-30, F5-18, F5-19 | S11-C4 | evidence / review axes from receipts + lane; reader values with units |
| F5-04 / BR-25, BR-69 / F8-07, BR-77, F6-21 | S11-C4 | consumer fixtures with provenance; catalog v2 fallback |
| BR-12, BR-74, F9-06 | S11-C4 (+ PROPOSAL shared governor) | AI-side fair share + queue position; UXB-T088…T092 real tests |
| BR-113 | S11-C4 | consumer schemas from public contracts if present, else PROPOSAL export |
| BR-11, BR-15, BR-16, BR-17, BR-20, BR-21, BR-22, BR-23, BR-39 / F6-07, BR-50 / F7-01, BR-51, BR-52, BR-57 / F7-06, BR-81, BR-87 | PROPOSAL (C4 writes) | protected producers |
| F5-21, F5-22, F7-21, F9-07, F10-05, Q-23 | S11-A1 | |
| BR-09, BR-18, BR-19, BR-86 | S11-A1 (AI side) + PROPOSAL | return-context / resolver; protected hooks proposed |
| BR-10, BR-82, BR-88, BR-96, BR-98, BR-99, BR-102 | P | provider-native (BR-95, BR-103, BR-104 consumer prep in C2) |
| BR-109 | DECIDED | A: §8 Q-24: Mac browser lane accepted with OS / browser / build / data source recorded |
| BR-111 | DECIDED → Q-ACCESS | A: §8 Q-18: no server load without a granted envelope; L1 in-process stands |
| F5-24, F6-16, F6-19 | RECORD | lead closes |
| F7-16 | lead → Q-ACCESS (DX-313) | R2 ledger `unused_capability` flags of consumed S4 routes |
