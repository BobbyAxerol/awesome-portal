# OKX Manager projection: memory ceiling and retention with an absence proof (design, 2026-11-25)

Status: DESIGN ONLY. Nothing here is applied. Written for the Edge/TS owner to decide.

## 1. Measured facts (commands run 2026-11-25 ~09:05Z)

- OKX worker (image g, limit 3 GiB): 2.489 GiB steady (`docker stats`, 3 samples 40 s apart), cgroup peak 2.55 GiB (`memory.peak` 2,739,372,032 B). 0 restarts, OOMKilled=false.
- Epoch = 12,958 records (worker log `rows_retained`), 75 pages read per cycle, load 19-25 s, build ~5 s, commit ~10 s, one cycle per ~2 min.
- Average CPU over 120 s from cgroup `cpu.stat` = 8% of one core. `docker stats` shows ~100% only when sampled inside a cycle; CPU is not the cost, memory is.
- Memory per record = 2.489 GiB / 12,958 = ~190 KB (measured ratio; the earlier "13.5 KB x 6.5 copies" model explains only ~88 KB, so ~half of the cost is not modelled: INFERENCE, not verified).
- Source rows (whole DB `trading_system`, all profiles): orders 3,039; fills 2,576; command_journal 4,515; account_equity_snapshots 4,950; performance_snapshots 2,580; positions_v2 102.
- Headroom at 3 GiB: ~0.45 GiB, about 2,600 more records at 190 KB (INFERENCE). Heavy E2E adds 2,200-2,900 events/day (earlier measurement), so the ceiling can arrive in about a day, before the 20,000-per-feed cap.
- Host: 31 GB, ~0.6-1.3 GB free, 3.6 GB available, load ~24 (shared). Edge-owned containers hold ~3.2 GiB of ~27.5 GiB used; the largest hogs are DL redis (5.6 GiB) and market_cache (5.4 GiB), not the Edge.

## 2. Why the 7-day window failed closed (verified in code)

`commit_manager_projection_poll_without_absence_authority` (projection-store-pg/src/manager_projection.rs:~690) rejects any poll where a prior entity of the kind is missing from the new poll (`ManagerProjectionMissingAbsenceAuthority`, :741). The window filtered rows out of the poll, so the store saw them as vanished. The store has no way to tell "left the window" from "deleted at source".

## 3. Options

A. Window with a derivable absence proof (recommended first step).
   The commit input carries `retention_cutoff` (UTC) per kind. For each missing prior entity the store accepts the absence only if the entity's own STORED fields satisfy `manager_projection::outside_retention_window(feed, fields, cutoff)` (timestamp older than cutoff, terminal status for orders). No trust in the source is needed; the rule is deterministic and replayable. Anything missing that does NOT satisfy the predicate still fails closed. Needs verification before build: that the store keeps the prior entity fields (`load_manager_current_tx` return type), and that the digest/state chain stays consistent when entities are retired (`removed_count`, `state_digest`).
   Expected gain: today only ~1,250 of 12,958 records are older than 7 d (earlier measurement), ~10%, so A alone does not solve the ceiling now; it bounds growth afterwards. A shorter window (3 d) would remove more but changes what Core can show (Core itself caps at 2,000 rows per relation, taken ascending, i.e. the OLDEST 2,000: so Core would see a different slice).
B. Stop holding the whole epoch in memory per cycle (structural fix; the real lever).
   Memory is ~190 KB/record, so the fix is the per-cycle model, not the limit: commit per kind (already per-kind commits) and drop each kind's decoded rows before loading the next, instead of holding all kinds. Needs a phase probe of what stays resident across kinds (agent probe in docs/ at commit 4985e53e4 modelled only part of it). Gain unknown until measured.
C. Skip unchanged cycles: if the source digest of a kind is unchanged (cursor + count + last updated_at), skip load/build/commit for that kind. Saves CPU and cycle time, not steady memory.
D. Raise the limit to 4 GiB (docker update, in place, reversible). Only a stopgap, ~1.5x records; host RAM is tight, owner asked for a model rather than limits. Use only if the ceiling is about to be hit.

## 4. Recommendation

1. Now: keep 3 GiB, add an alert for worker memory > 85% (already 83%) and decide D as the fallback if > 90% (needs owner approval).
2. Build B first behind the existing image-g flow (measure per-kind residency; one variable at a time), then A (absence proof + 7 d window), C last.
3. Each step: offline build, probe, hashes, one recreate of the OKX worker only, rollback = image g compose `455a3fd8...` (r10).

## 5. Not verified / open

- Why per-record cost is 190 KB (copies inside commit, sqlx buffers, allocator fragmentation).
- Whether Core wants the newest 2,000 rows instead of the oldest 2,000 (Core-side question, in the coverage matrix D2).
