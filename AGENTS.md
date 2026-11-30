# Portal Monorepo Agent Rules

`portal/` is the shared source repository and deployable mother Portal. Source
under `apps/` and `features/` is intentionally tracked in this Git history; do
not create nested Git repositories, submodules, or independent lockfiles there.
The Portal deploys as one Compose-managed stack, even when its modules retain
their own private runtime services.

## Agent roles

### Execution Loop V2 campaign directive — Bobby, 2026-10-15

For assigned Execution V2 work, start at
`upgrade/UNIFIED_IMPLEMENTATION_PLAN.md#execution-loop-v2` and read
`upgrade/execution_loop/README.md` plus `AGENT_WORKING_RULES.md` there.
These scoped rules incorporate Bobby's latest authority order and Prompt B/C/D:
Codex backend-first, Claude UI/UX-first; creative manager-first refinement
must preserve financial/permission semantics and accepted shared surfaces.
Use Unified §14 as the live index and phase evidence packets for details;
older §12 tracker/scope instructions remain historical for the old campaign.
Do not infer implementation or runtime authority from receiving the guides.
HK access is read-only until the exact change package is approved; current PM
R2 in its own worktree wins over stale copies. Preserve contributor controls,
normal hooks, protected data and dev/main/release gates. The onboarding package
is Markdown-only; a commit hook that builds/tests is pending separate scope,
not bypassed. Do not overwrite concurrent Research or frontend work.

V2 workflow addendum (Bobby, 2026-10-16): obey campaign rules §§7–8 and
`upgrade/execution_loop/PHASE_PACKET_TEMPLATE.md`. Every phase needs its own
assignment; report backend next-ready phases, remaining debt, Claude next-ready
consumers and bidirectional requests/acknowledgements. Delegate only independent
approved subtasks with disjoint write ownership; primary owns integration,
shared docs/contracts, resource scheduling and receipt review. Dependency-ready
is not approval to begin the next phase; producer delivery is not consumer acceptance.

### Research Loop campaign override — Bobby, 2026-09-19

For Research Loop only, read `upgrade/UNIFIED_IMPLEMENTATION_PLAN.md#research-loop-v11`
and `upgrade/research_loop/CLAUDE-FOR-thanhvuong.md#research-working-rules`
before a phase. The Unified Plan is the single live phase index; the 24-phase
guide and hi-fi/specs remain the detailed implementation/design sources.
Codex is backend-first and Claude frontend-first, not an exclusive permission
split: either can implement both when assigned. Before changing the other's
accepted design, contract, implementation or visual baseline, explain the
proposed change and obtain Bobby's specific approval/confirmed handoff; do not
overwrite concurrent work. This scoped directive supersedes the older
frontend-only prohibition and duplicate tracking instructions below, not
contributor access controls, protected Execution code or release safeguards.
The contributor-only parts of the Thanhvuong rules do not restrict Bobby.
Research UI is English; reports are Vietnamese; QuantBT 1.1.1 is a P04 target,
not a claim that the current installed engine has already been upgraded.

| Role | Agent | Authority |
|---|---|---|
| Owner/maintainer | Bobby | Merge decisions, version releases, workspace provisioning |
| Backend lead | codex | Backend authority: services, contracts, infra, migrations |
| Member (backend + frontend) | opencode agent | Implements alongside both leads, keeps the contract bridge |
| Frontend lead / UIUX | Claude | U02–U05, U07 frontend and design system; see `CLAUDE.md` |
| Frontend sparring & reviewer | Antigravity | Supports Claude on frontend, independent reviewer (contracts, 7 states, scale refine, design tokens), strict approval gate (no edits without Bobby approval); see `.agents/rules/antigravity.md` |

Rules for these agents:

- codex owns backend changes; opencode implements backend slices under the
  BAR deep-dive discipline and supports frontend work.
- Claude owns UI/UX and frontend; backend needs go through a Backend request
  to codex, never direct edits (full handoff context in `CLAUDE.md`).
- Antigravity supports Claude on frontend and serves as an independent sparring
  and review partner (verifying contracts, 7 UI states, scale refine, design tokens,
  and test evidence). Antigravity operates under a strict approval gate: never
  mutate or edit files without explicit approval from Bobby.
- opencode works both sides, commits coherent slices on the assigned branch
  and keeps `FRONTEND_HANDOFF.md` and the BAR docs up to date.
- opencode agent is a backend team member: may implement, test and verify
  backend slices under codex's BAR deep-dive discipline (and frontend slices
  under Claude), and is trusted to run the full backend/frontend gate suite.
- Cross-boundary changes (contracts, schemas, registry data) are reviewed by
  codex before merge; UI copy is Vietnamese with English technical terms.
- All agents follow the contributor/branch rules below; only Bobby merges.
- All agents must read the architecture supplement
  `upgrade/RESEARCH_EXECUTION_DUAL_CELL_AND_INSTITUTIONAL_UIUX_ADJUSTMENT_GUIDE_v0.5_vi.md`
  (dual-cell Research SGP / Execution AWS HK, release flow, BAR-17→BAR-20
  runway, UI synthesis from `Design/`). It supplements, never replaces, the
  v0.4 guide; its authority order (section 2) is binding when documents
  conflict.
- Paper-flow onwards follows two further supplements, also non-replacing:
  `upgrade/PAPER_TO_LIVE_EXECUTION_PORTAL_BACKEND_UIUX_ADJUSTMENT_SPEC_v0.6_vi.md`
  (paper→live backend/UIUX adjustment spec) and
  `upgrade/DB_ALPHA_PORTFOLIO_ACCOUNT_SCHEMA_GUIDE.md` (trading DB schema
  guide: 88 tables / 2 views across 6 layers).
- Strategy import (U14) follows the design note
  `upgrade/STRATEGY_IMPORT_AND_RUNTIME_CONTRACT.md`: imported strategies enter
  through the same adapter port as the built-in `delta-rsi-polynomial-alpha`
  and must mirror its spec/output/endpoint contract; browser never executes
  arbitrary source.

## Source layout and boundaries

- `apps/portal/` is the public Portal application. Its first delivered domain
  is QuantBT Research, but it is the shell that later portal domains extend.
- `features/roadmap-task-board/` is a tracked Portal feature embedded at
  `/roadmap-task-board/`. Its optional FastAPI/SQLite companion remains private
  behind the Portal gateway.
- Future domains belong in a clearly named `apps/`, `features/`, or `packages/`
  boundary, with explicit API and UI contracts. Do not turn route handlers into
  cross-domain import hubs.
- `quantbt-engine==1.0.8` is installed from PyPI. Do not add a sibling QuantBT
  engine checkout or vendor its source.
- `apps/portal/strategy/main.py` is a protected strategy kernel. Never edit it;
  validate `strategy/PROTECTED_SHA256` whenever touching the QuantBT app.

## Branch model (required)

- `main` is the stable deployable baseline. Bobby should normally promote a
  reviewed release rather than commit there directly. Contributor hooks reject
  direct commits, merge commits, rebases and patch applies; the isolated
  checkout and restricted Primus-only push protect the canonical branch from
  all other accounts.
- `dev` is the shared development branch. Start every `feat/*`, `fix/*`,
  `chore/*`, or `docs/*` branch from current `dev` and merge through
  review. Contributor hooks and the isolated workspace protect it from all
  non-bobby accounts.
- Merge validated work into `dev`; promote `dev` to `main` only through a
  release-ready pull request. Do not force-push, rewrite shared history, or
  bypass hooks. Bobby retains emergency authority when explicitly needed.
- GitHub branch protection is recommended as defense in depth for both `main`
  and `dev`. On primus-origin, do not give a contributor bypass or protected
  branch update permission.

## Contributor identity and authority (required)

- The bobby Linux account is the sole local maintainer and retains full
  authority over the canonical checkout and the BobbyAxerol origin. Actual
  permissions on primus-origin are governed by PrimusSparkQuant; its protected
  branch ruleset gives BobbyAxerol the configured maintainer bypass, never a
  contributor bypass.
- Thanh Vuong and every unknown local account are contributors. They may work
  only in a separate workspace on the explicit feat, fix, chore, or docs branch
  Bobby requested. They must not commit, merge, rebase, or apply a patch on
  main or dev. They may push only that feature branch to primus-origin.
- Contributor agents must read CONTRIBUTOR_AGENT_RULES.md and begin work with
  its explicit confirmation. They may make normal local commits on their
  assigned branch; they may push and open or update a dev pull request only
  when Bobby has asked for the handoff.
- Do not give contributors access to /home/bobby, the canonical Portal .git
  directory, Bobby's SSH keys, sudo, or GitHub write permission on origin.
  Their workspace contains only the primus-origin remote, configured for their
  own GitHub identity. Hooks are guardrails; account isolation and remote
  branch protection are the security boundary.
- Only Bobby provisions a workspace with
  scripts/provision-contributor-workspace.sh. Contributors may create a Primus
  pull request to dev but must never merge it.

## Remote policy (required)

- `origin` (`BobbyAxerol/awesome-portal`) is the canonical working remote.
  Push normal feature branches, reviewed promotions and ongoing development
  there.
- `primus-origin` (`PrimusSpark/awesome-primus-portal`) is an intermittent
  source-preservation mirror, not a development upstream. Do not set local
  branches to track it and do not mirror every ordinary change there.
- Mirror only when explicitly requested. First fetch and compare refs; then
  push all local Portal branches and archive/release tags atomically, without
  `--force` and without deleting remote refs that are absent locally. If a
  remote ref is not a fast-forward, stop and report it rather than rewriting
  history.

## Commit discipline

- Bobby must validate and commit every completed coherent change immediately.
  Keep commits small, single-purpose and descriptive; never leave finished
  unrelated work uncommitted. A contributor commits coherent work normally on
  their assigned feature branch and hands it off through a Primus pull request.
- Owner clarification (Bobby, 2026-11-18): commit each independently completed
  sub-slice as soon as it is ready; do not accumulate work until the whole
  phase, browser matrix, external dependency or product acceptance passes.
  A source-preservation commit is not phase acceptance. Record the exact
  validation already run and every remaining FAIL/BLOCKED/NOT_RUN gate in the
  same change's tracking; keep the phase open until its exit gates pass.
  Partial-phase work must still form a reviewable, single-purpose commit;
  never sweep unrelated or another session's changes into it.
- Normal hooks remain mandatory for each such commit: no bypass, lowered
  assertion or fabricated PASS. If the installed hook fails or the build slot
  is busy, retain the slice and report that concrete delivery blocker rather
  than silently postponing it until phase closeout. Do not edit staging while
  a hook is running. Commit authority does not grant push/deploy authority.
- For Bobby's AI Native integration work, both author and committer must be
  `BobbyAxerol <vugioan11022002@gmail.com>`; preserve existing contributors'
  identities and history. This does not replace their assigned identities.
- Do not commit credentials, market data, artifacts, databases, virtual
  environments, dependency caches, generated reports, or local configuration.
  Version only documented examples/templates.
- Every slice or locked decision must be noted in the canonical tracking
  markdowns in the same change: frontend slices in
  `apps/portal/registry/FRONTEND_HANDOFF.md` (Claude's tracking), backend
  state in `upgrade/BACKEND_ARCHITECTURE_IMPLEMENTATION_GUIDE.md` §14.1 and
  `upgrade/backend/README.md` (codex's tracking), so both agents read the
  same current status without re-deriving it.

## Self-hosted CI/publication runner hygiene

- `portal-ci-publish-sgp1` is a separate, non-root, rootless-Docker runner for
  CI, browser tests, CodeQL and image publication. It must never receive the
  deployment label, deployment SSH credentials, host Docker socket, Portal
  volumes, database credentials or a generic `self-hosted` workflow selector.
- `portal-deploy-sgp1` remains deployment-only. Do not route CI, security or
  publication to it merely because GitHub-hosted minutes are unavailable.
- Preserve the checked-in completion-cleanup contract: clean only the finished
  CI workspace and bounded cache owned by `/srv/portal-ci-runner`; never
  delete Docker volumes, rootful Docker resources, `/srv/portal`, backups,
  evidence, data or an execution runtime as part of build cleanup.
- Never restart a self-hosted runner while GitHub reports an active job. Check
  that the job is terminal and no `Runner.Worker` remains; use the supplied
  `runsvc.sh` systemd wrapper, then verify exactly one listener and one online
  GitHub registration before returning the runner to service.

## Owner-authorized phase closeout

- Parallel campaigns report separate independent implementation and connected
  acceptance rounds. When owned runnable work is complete, register genuine
  cross-owner integration debt in the original phase with owner, exact input,
  affected scope, evidence and second-round exit; continue approved independent
  work instead of treating an unmet full-phase exit as a blanket next-phase ban.
  An available input makes its owned binding/tests runnable immediately. Never
  relabel unfinished code/failed tests as debt or infer runtime/phase approval.
  Every final report must recommend the next concrete action and state whether
  next-phase implementation may proceed versus connected acceptance/release.
- Scope blockers to their actual dependencies. During an approved implementation
  turn, execute every safe, authorized, independently runnable item immediately;
  do not merely report it as a next step, wait for an unrelated return, ask for
  the same phase approval again, or move it into a new phase. Before a blocked
  handoff or proposed phase transition, finish the runnable work and record the
  genuinely blocked remainder with evidence, owner and exact unblock action.
  In particular, independent budget sizing, instrumentation and isolated
  target/harness preparation do not wait for source publication. Keep owned
  unfinished work distinct from external technical debt. This does not widen
  phase/runtime/peer authority, override measurement locks, invent numerical
  budgets or upgrade isolated evidence into production acceptance.
- An explicit Bobby approval to promote a named phase/scope is the owner
  decision for that exact phase; do not ask for the same approval again under
  a different label. Run the shortest declared evidence profile that still
  exercises every required safety category, persist the real result, perform
  the bounded activation/rollback rehearsal, and close the phase in the same
  change window when the gates pass. A monitored background container is
  allowed when the evidence window outlives an interactive agent turn.
- Do not leave a phase at “Portal implementation complete / owner promotion
  pending” after Bobby has already approved that promotion. Either finish the
  operational gate or identify one concrete non-owner dependency in a single
  consolidated action packet.
- In particular, do not repeat the stale N07 claim “Portal complete but blocked
  by N06 real 24-hour evidence and owner promotion”. Bobby approved the named
  Paper-shadow promotion on 2026-08-26; N07/N08 now wait only for the real v2
  source and the declared Paper-fast evidence profile. `EXTENDED_24H` remains
  separate release-confidence evidence, not a Paper development activation
  prerequisite.
- “Fast” never means synthetic evidence presented as real, skipped negative
  tests, or weakened source/command authority. Paper-shadow qualification may
  use its bounded fast profile; extended 24-hour soak remains a distinct
  release/long-running confidence profile. Missing external source bytes,
  credentials or owner-owned implementation must fail closed and be reported
  once, not rediscovered phase by phase.

## Self-hosted runner and resource hygiene (required for every phase)

- Before closing any phase, follow the per-phase cleanup decision in
  `docs/production-feature-profile-and-cleanup.md` C4: execute the phase's
  bounded teardown, take a read-only capacity snapshot, and record either
  `NO_ACTION_NEEDED` or one named follow-up with retention/ownership proof.
  Passing tests alone is not a resource-clean closeout.
- Treat `portal-deploy-sgp1` as deploy-only: it remains non-root, without the
  Docker socket/group and without a public listener.  Do not turn it into a
  build worker, an unrestricted shell host or a Docker garbage collector.
- Every workflow/phase which creates SSH keys, archives, test stacks, release
  staging or temporary evidence must clean only its exact documented paths in
  an `always()`/trap path.  Shred transient private key material.  Do not use
  broad `rm -rf`, `git clean`, `docker system prune -a`, `docker volume prune`,
  or unqualified image pruning as a convenience cleanup.
- Never prune images, BuildKit cache, containers, volumes, release bundles,
  backups or database rows while a build, signed deployment, migration,
  backup, restore drill or evidence collection is active.  Inventory first and
  protect active images, current/previous rollback releases and all mounted
  volumes.  Run destructive cache cleanup only in its own quiet maintenance
  action with before/after evidence.
- At less than 20% root filesystem free, do not begin a disk-intensive local
  build or release without a documented capacity decision.  Prefer bounded
  TTL cleanup of recomputable application cache rows over deleting data,
  backups or volumes.  `VACUUM FULL` is never routine cleanup.

## Execution Manager N18–N29 campaign rules

- Use the single campaign branch `feat/execution-manager-campaign` for every
  approved N18–N29 phase. Do not create one branch per N phase unless Bobby
  explicitly changes this campaign rule.
- Bobby has approved the campaign direction: adapt and use the maximum
  semantically valid capability already published by the Trading System across
  Paper, Sandbox and Live. Paper is an evidence order, not a product ceiling.
- Campaign direction is not permission to start every phase automatically.
  Begin N18–N29 only when Bobby names that phase. After approval, finish its
  declared code, tests, evidence, tracking and coherent commit without asking
  for the same generic approval again.
- Source-as-is comes first. Request a Trading System change only in N28 and
  only after the N18/N19/N27 evidence proves the semantic capability is truly
  absent from current Manager, Gateway, market/data or command sources.
- Rust is the versioned compatibility/query/projection/realtime authority;
  TypeScript owns actor, workspace, RBAC, governance and screen composition.
  Do not add Python except for an unavoidable quant-compute adapter.
- Never expose raw Manager relations, SQL, Redis, shell, generic URLs or
  arbitrary upstream payloads to the browser. Keep mTLS/delegated JWT, Portal
  session/RBAC and typed command controls as separate boundaries.
- Horizontal admission, cache isolation, bounds, retention, backpressure,
  restart, restore and rollback belong to the phase exit gate. Do not label
  them future cleanup or create an unnamed phase for already-known work.
- Use the shortest real evidence profile that exercises the phase risk. An
  extended soak is required only where the release gate names it; synthetic
  evidence is never presented as real.
- N18 freezes the whole known campaign, including Claude BR-EX-41–71. N29 must
  close every frozen entry as served, intentionally internal or honestly
  unavailable with one N28 owner record; a new phase requires genuinely new
  scope or a new owner contract revision.

## Commands

All stack operations go through `./scripts/portal` (mirrored in `make`):

```bash
cp .env.example .env
./scripts/portal verify
./scripts/portal up        # or run/down/logs/status/build/config
./scripts/portal smoke     # isolated stack, port 18080, tears itself down
```

- Docker Compose commands use `--project-directory <repo>` and `compose.yaml`
  through the helper script.
- `verify` checks tracked source boundaries, protected strategy integrity,
  shell syntax, JSON contracts and both rendered Compose definitions. It
  requires the Docker CLI.
- The normal CI gate is: verify -> actionlint -> Python tests -> frontend
  tests/builds -> roadmap browser e2e -> composed smoke test.

## Local tests (CI-equivalent)

- Portal backend:

  ```bash
  python -m pip install --constraint constraints/portal.txt -e './apps/portal/backend[dev]'
  PYTHONPATH=apps/portal/backend/src:apps/portal \
    python -m pytest -c apps/portal/backend/pyproject.toml apps/portal/backend/tests
  ```

- Roadmap backend:

  ```bash
  python -m pip install -r features/roadmap-task-board/backend/requirements-dev.txt
  PYTHONPATH=features/roadmap-task-board python -m pytest features/roadmap-task-board/backend/tests
  ```

- Frontends: `npm ci && npm test && npm run build` in `apps/portal/frontend`
  and `features/roadmap-task-board/frontend`. Roadmap e2e also needs
  `npx playwright install --with-deps chromium` before `npm run e2e`.
- Protected kernel check: `sha256sum -c strategy/PROTECTED_SHA256` from
  `apps/portal/`.

## Git hooks

- Enable the root hook set with `./scripts/install-git-hooks.sh` (or `make
  hooks`); it sets `core.hooksPath=.githooks`. The pre-commit hook runs the
  full `verify-workspace.sh` on every commit, so commits need Docker and
  Python available. Hooks reject staged secrets, edits to
  `apps/portal/strategy/main.py`, and control-plane changes from contributors.

## Runtime data and deployment

- Historical Market Data is a read-only input for backtest/research and any
  future module explicitly granted that capability. It is **not** the source
  for realtime market feeds, paper orders/fills, paper account state or live
  execution; those belong to separate bounded contexts/services.
- Historical consumers install the checksum-verified code-only
  `primus-historical-market-data==0.1.0rc3` wheel and mount only
  `${PORTAL_HISTORICAL_DATA_DIR}:/data:ro` with
  `HISTORICAL_MARKET_DATA_ROOT=/data`. Never add/mount a local `data_loader.py`,
  the Historical Market Data source checkout, collectors, state, logs or
  secrets. Never commit reader wheels or market data.
- QuantBT artifacts and Roadmap SQLite state use named volumes. A public web
  gateway is the single entry point; backend services must not add public ports
  unless an approved architecture change requires one.
- Before modifying a domain, read its local `AGENTS.md`, architecture document
  and tests. Keep domain/backend contracts ahead of presentation changes.
- Backend or cross-service architecture work from U02 onward must also read
  `upgrade/BACKEND_ARCHITECTURE_IMPLEMENTATION_GUIDE.md`. The `BAR-*` slices
  refine sequencing but never authorize skipping a Unified Plan phase or
  introducing a future datastore/service early.
- When an active `BAR-*` slice has a deep dive under `upgrade/backend/`, read
  that document before editing contracts or code. BAR-01 work must follow
  `upgrade/backend/BAR_01_FEATURE_REGISTRY_AND_SUMMARY_CONTRACT.md`; frontend
  and backend agents must not create separate feature registries.
