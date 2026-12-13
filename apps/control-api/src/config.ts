import { readFileSync } from "fs";
import { z } from "zod";
import { AUTH_MODES } from "./domain";
import {executionRecipes} from "./research/execution-recipes";
// S8-B1 (DX-238): the egress policy setting is parsed at boot.
import { refineEgressPolicySetting } from "./ai-native/provider/egress";
import { refineTestAdapterEgressPolicySetting } from "./ai-native/provider/egress"; // A3-W3B (QF-SH-33)

const ServiceOriginSchema = z
  .string()
  .url()
  .refine((value) => {
    const url = new URL(value);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === ""
    );
  }, "service base URL must be an HTTP(S) origin without credentials, path, query or fragment");

const OptionalServiceOriginSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  ServiceOriginSchema.optional(),
);

const EnvSchema = z.object({
  NODE_ENV: z.string().default("development"),
  PORTAL_ENV: z.enum(["local", "research", "paper", "sandbox", "live"]).default("research"),
  AUTH_MODE: z.enum(AUTH_MODES).default("cloudflare_access_local_password"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  EXECUTION_DATABASE_URL: z.preprocess(v => v === "" ? undefined : v,
    z.string().url().refine(v => ["postgres:", "postgresql:"].includes(new URL(v).protocol)).optional()),
  EXECUTION_DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(10).default(6),
  EXECUTION_DATABASE_POOL_QUEUE_MAX: z.coerce.number().int().min(0).max(32).default(12),
  PORTAL_PUBLIC_ORIGIN: z.string().min(1).default("http://localhost:8080"),
  /**
   * Research preview only (research-portal): the user a browser without a
   * session is signed in as, so a quick-look build has no login screen.
   * Refused at startup unless PORTAL_ENV=local and AUTH_MODE=dev.
   */
  PREVIEW_AUTO_LOGIN_USERNAME: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^[a-z][a-z0-9._-]{1,63}$/).optional(),
  ),
  CLOUDFLARE_TEAM_DOMAIN: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  CLOUDFLARE_ACCESS_ISSUER: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  CLOUDFLARE_ACCESS_AUD: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  CLOUDFLARE_ACCESS_JWKS_URI: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  CLOUDFLARE_ALLOWED_EMAIL_DOMAIN: z.string().default("azdag.com"),
  INTERNAL_PRINCIPAL_SECRET: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(16).optional(),
  ),
  // P07 source custody remains in Control API PostgreSQL; the Python service
  // is a short-lived private AST analyser only.  These limits bound that
  // adapter path without adding a worker, runtime container or browser-held
  // source credential.
  RESEARCH_ALPHA_IMPORT_TTL_SECONDS: z.coerce.number().int().min(60).max(3_600).default(10 * 60),
  RESEARCH_ALPHA_IMPORT_ANALYSIS_TIMEOUT_MS: z.coerce.number().int().min(250).max(5_000).default(1_500),
  RESEARCH_ALPHA_IMPORT_MAXIMUM_ACTIVE_SOURCES_PER_ACTOR: z.coerce.number().int().min(1).max(32).default(8),
  // P08 writes only immutable preflight-manifest metadata to PostgreSQL. The
  // source snapshot stays private to the Portal API content-addressed store;
  // these settings bound the short private adapter call and actor-local token
  // lease without starting a worker or changing any execution profile.
  RESEARCH_PREFLIGHT_TTL_SECONDS: z.coerce.number().int().min(60).max(3_600).default(10 * 60),
  RESEARCH_PREFLIGHT_TIMEOUT_MS: z.coerce.number().int().min(250).max(15_000).default(5_000),
  RESEARCH_PREFLIGHT_MAXIMUM_ACTIVE_MANIFESTS_PER_ACTOR: z.coerce.number().int().min(1).max(16).default(8),
  // P09 has one bounded, read-only private Atlas request. It neither imports
  // an engine per browser view nor starts a worker/runner.
  RESEARCH_FOUNDATION_ATLAS_TIMEOUT_MS: z.coerce.number().int().min(250).max(5_000).default(1_500),
  // P10 is dark by default. A release can expose all preceding Research reads
  // without accepting a browser-originated run until the bounded producer,
  // Portal private route and durable worker are deployed as one approved unit.
  FEATURE_RESEARCH_RUN_PRODUCER: z.enum(["true", "false"]).default("false"),
  // P23 only: exact old-wheel compatibility binding, never a current default.
  RESEARCH_ENGINE_QUALIFICATION_VERSION: z.preprocess(value => value === "" ? undefined : value,
    z.literal("1.1.0").optional()),
  RESEARCH_RUN_PRODUCER_LEASE_SECONDS: z.coerce.number().int().min(15).max(300).default(90),
  // P11 is an explicitly deployed, additive callback/read plane.  It stays
  // dark until the Python worker journal, shared durable volume and Control
  // API migration are deployed as one compatibility unit.  The short timeout
  // bounds the private cancellation marker hop; worker journal persistence
  // remains the source recovery authority if that hop is unavailable.
  FEATURE_RESEARCH_PROGRESS: z.enum(["true", "false"]).default("false"),
  // P05 writer registration is separate from P11 progress.  A release must
  // deploy the worker's P05 store and private reserve/seal callback together.
  FEATURE_RESEARCH_RETAINED_ARTIFACTS: z.enum(["true", "false"]).default("false"),

  RESEARCH_PROGRESS_PRIVATE_TIMEOUT_MS: z.coerce.number().int().min(250).max(5_000).default(1_500),
  // P12 is a persisted, same-origin history reader. It is deliberately
  // independent of the P10 producer/P11 callback flags: old and completed
  // Research rows remain safely browsable after workers are stopped, while a
  // release can still keep this new BFF route dark until its migration and
  // generated contract are deployed together.
  FEATURE_RESEARCH_RUN_LIBRARY: z.enum(["true", "false"]).default("false"),
  // P13 reader activation is independent from source materialisation. A
  // deployed worker can durably relay a bounded terminal evidence receipt
  // while the browser Hub remains dark until the same release's migration and
  // generated contract have been reviewed.
  FEATURE_RESEARCH_EVIDENCE: z.enum(["true", "false"]).default("false"),
  // P14 is a separately gated read-only chronology surface. Source terminal
  // receipts may be persisted for recovery while browser Split reads remain
  // dark; this flag never enables a producer, worker, holdout value or
  // holdout-unlock mutation.
  FEATURE_RESEARCH_SPLIT: z.enum(["true", "false"]).default("false"),
  // P15 reads only the immutable P14/P10 current-P04 receipt and its pinned
  // static declaration. It starts no search, does not scan artifacts/Parquet
  // and cannot turn the fixed qualification into an optimizer. Keep it dark
  // until its generated contract and Screen-06 consumer are accepted.
  FEATURE_RESEARCH_SEARCH: z.enum(["true", "false"]).default("false"),
  // P16 is a feature-dark, retained-fact verifier. It only compares the
  // immutable P04/P10/P14 digest bindings already held by Portal; it never
  // opens an artifact, starts a worker or diagnostic job, reads a source data
  // store, or changes frozen parameters.
  FEATURE_RESEARCH_FREEZE: z.enum(["true", "false"]).default("false"),
  // P17 is a feature-dark, read-only replay view over P13's bounded sealed
  // equity samples. It neither replays QuantBT nor derives orders/fills from
  // equity; its signed cursors remain Portal-local and evidence-bound.
  FEATURE_RESEARCH_REPLAY: z.enum(["true", "false"]).default("false"),
  // RS-02 is a separate current-engine lane. It can read only an already
  // sealed local artifact/revision, never starts QuantBT, calls an artifact
  // path, or changes P04/P13--P17 fixed-run routing. Keep it dark until the
  // bounded importer, generated client and Screen 04--08 acceptance land as
  // one reviewed dev slice.
  FEATURE_RESEARCH_CURRENT_SOURCE: z.enum(["true", "false"]).default("false"),
  // W1 admits the one locked Delta signal-notional walk-forward execution
  // profile (P10) and its private RS-02 ingest. It only widens P10 admission
  // to that exact profile; the P04 fixed qualification wire is unchanged.
  // Requires the producer, progress, retained-artifact and current-source
  // lanes, because a WFO run is complete only once its artifact is sealed.
  FEATURE_RESEARCH_WFO_PROFILE: z.enum(["true", "false"]).default("false"),
  FEATURE_RESEARCH_FULL02_PROFILE: z.enum(["true", "false"]).default("false"),
  FEATURE_RESEARCH_FULL03_PROFILE: z.enum(["true", "false"]).default("false"),
  FEATURE_RESEARCH_FULL04_PROFILE: z.enum(["true", "false"]).default("false"),
  FEATURE_RESEARCH_FULL05_PROFILE: z.enum(["true", "false"]).default("false"),
  FEATURE_RESEARCH_FULL06_PROFILE: z.enum(["true", "false"]).default("false"),
  // QuantBT 1.3.0 full route unlocking across setup, preflight and Atlas presentation.
  FEATURE_RESEARCH_Q130_ROUTES: z.enum(["true", "false"]).default("false"),
  // Require Bobby/Stan Alpha Admission Letter approval before DRAFT imported alphas can run.
  FEATURE_RESEARCH_ALPHA_ADMISSION_APPROVAL: z.enum(["true", "false"]).default("false"),
  // One exact owner qualification recipe; never valid outside the isolated local cell.
  RESEARCH_RECIPE_QUALIFICATION_PROFILE_ID: z.preprocess(v => v === "" ? undefined : v,
    z.string().max(191).refine(v=>executionRecipes.some(row=>row.profile_id===v &&
      (row.feature_flags as readonly string[]).some(flag=>flag==="FEATURE_RESEARCH_FULL02_PROFILE"||flag==="FEATURE_RESEARCH_FULL03_PROFILE"||flag==="FEATURE_RESEARCH_FULL04_PROFILE"||flag==="FEATURE_RESEARCH_FULL05_PROFILE"||flag==="FEATURE_RESEARCH_FULL06_PROFILE")),
      "One exact installed qualification recipe is required").optional()),
  // Source-qualified FPT observed daily research only; not a generic VN venue.
  FEATURE_RESEARCH_VN_OBSERVED_PROFILE: z.enum(["true", "false"]).default("false"),
  // E17: execute only a digest-bound DRAFT/ACTIVE P07 AlphaVersion through
  // the installed restricted signal-notional adapter. Publication still
  // requires ACTIVE; execution needs the producer/progress/evidence foundation
  // plus an internal principal for exact-digest source custody.
  FEATURE_RESEARCH_IMPORTED_EXECUTION: z.enum(["true", "false"]).default("false"),
  // W5a · A10a: an explicit P16 verify re-reads the sealed P05 artifact's
  // bytes through the private Portal observer and appends one immutable,
  // bounded receipt. It never rewrites an expected digest, never repairs a
  // file and never runs on a GET. Needs Freeze, retained artifacts and the
  // private principal.
  FEATURE_RESEARCH_ARTIFACT_BYTE_VERIFY: z.enum(["true", "false"]).default("false"),
  // W5a · A10c: the Screen-07 what-if grid for a sealed Delta WFO run. The
  // read serves exact existing evaluations only; the one explicit "evaluate
  // grid" action admits one bounded diagnostic Research job through P10/P06.
  // Nothing is evaluated on a GET, on mount or on a slider move.
  FEATURE_RESEARCH_WHATIF: z.enum(["true", "false"]).default("false"),
  // Research preview only (Bobby 2026-09-30): the Delta WFO profile admits
  // 2..400 Optuna trials (seed 42, everything else locked) with preview child
  // limits of 1800 CPU-s / 3600 wall-s. The profile identity and digest do
  // not change; the run's requested spec records its real trial count.
  // Refused at startup unless AUTH_MODE=dev and PORTAL_ENV=local.
  FEATURE_RESEARCH_PREVIEW_LONG_WFO: z.enum(["true", "false"]).default("false"),
  // P18 is a persisted Report/Export projection.  It is independently dark
  // until the source readers, the additive migration and the generated
  // consumer contract are accepted together.  Enabling it never starts
  // QuantBT, a renderer daemon, a source adapter or an export worker: the
  // one-shot bounded worker is invoked explicitly by deployment automation.
  FEATURE_RESEARCH_REPORTS: z.enum(["true", "false"]).default("false"),
  RESEARCH_REPORT_EXPORT_MAXIMUM_BYTES: z.coerce.number().int().min(16 * 1024).max(512 * 1024).default(512 * 1024),
  RESEARCH_REPORT_EXPORT_LEASE_SECONDS: z.coerce.number().int().min(15).max(300).default(90),
  // P19 is a separately admitted, persisted-only Screen-10 reader.  It is
  // intentionally independent from active workers and can render historical
  // evidence after a worker stop, but requires the retained P12 Library lane
  // so the two screens keep one truthful definition of a logical run/retry.
  FEATURE_RESEARCH_LINEAGE: z.enum(["true", "false"]).default("false"),
  // P20 is an independently dark, persisted-only Compare reader. It can
  // calculate one bounded exact-timestamp correlation only from already
  // sealed local observations; it never triggers QuantBT, source I/O,
  // selection, approval, publication or an Execution command.
  FEATURE_RESEARCH_COMPARE: z.enum(["true", "false"]).default("false"),
  // P21 composes a Portal-local immutable Release Candidate evidence pack
  // from already retained facts. It has no publish, approval, Execution,
  // worker, artifact-byte, or source-data transport authority. P22 alone
  // may later deliver an already sealed pack to Governance.
  FEATURE_RESEARCH_RELEASE_CANDIDATES: z.enum(["true", "false"]).default("false"),
  // P22 publication intake: a NEW publish intent (the first POST for a sealed
  // candidate) goes to the existing R1 create service only when this is true.
  // Compose, local seal, the publication read/mirror and the replay of an
  // intent already recorded (PENDING/UNKNOWN reconciliation) keep running
  // with it off, so intake can be stopped without stranding an outcome.
  FEATURE_RESEARCH_RELEASE_CANDIDATE_PUBLICATION: z.enum(["true", "false"]).default("false"),
  // AI Native ANX-01 conversation workflow (sessions, turns, events). Off:
  // every /api/v1/quantbt/ai-native route answers 404 AI_NATIVE_NOT_ENABLED
  // and no outbox worker runs. It never creates, approves or cancels a run.
  FEATURE_AI_NATIVE: z.enum(["true", "false"]).default("false"),
  // Dev only: replay the bridge contract fixtures instead of a provider.
  FEATURE_AI_NATIVE_FIXTURE_BRIDGE: z.enum(["true", "false"]).default("false"),
  // Dev only: serve labelled FIXTURE reads instead of Research. Since S2
  // (DX-75) it governs every AI Native research reader, not only evidence;
  // a deployment is REAL or FIXTURE as a whole, never mixed per session.
  FEATURE_AI_NATIVE_FIXTURE_EVIDENCE: z.enum(["true", "false"]).default("false"),
  // S3-B1 (ANX-03): market context bindings, bounded bars, episode scans and
  // analysis jobs. Off independently of FEATURE_AI_NATIVE: every analysis
  // route answers 404 AI_NATIVE_ANALYSIS_NOT_ENABLED, the four analysis tools
  // refuse, and no outbox flush or worker runs. It never reads a registered
  // alpha, never opens a network socket for a job and never grants compute.
  FEATURE_AI_NATIVE_ANALYSIS: z.enum(["true", "false"]).default("false"),
  // Dev / test cells only: run the Python worker package as a local
  // subprocess (`python3 -I -m ai_native_analysis.run_job`) instead of
  // publishing jobs to a transport. The container is the real sandbox (BR).
  FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER: z.enum(["true", "false"]).default("false"),
  AI_NATIVE_ANALYSIS_WORKER_DIR: z.string().min(1).max(1_024).default("apps/portal/backend/src/portal_api/ai_native"),
  AI_NATIVE_ANALYSIS_PYTHON: z.string().regex(/^[A-Za-z0-9_./-]{1,256}$/).default("python3"),
  // Root of finalized analysis artifacts (staging under `<root>/staging`).
  // Empty: staged artifacts are recorded NOT_PERSISTED; inline rows still land.
  AI_NATIVE_ARTIFACT_ROOT: z.string().max(1_024).default(""),
  // A4-D (QA-07): the claim fence of two or more separate worker replicas on the file staging transport (migration 205):
  // a stale holder's claim is taken over by another fresh replica and its late result is refused. Off: the S11 single claim.
  AI_NATIVE_WORKER_TAKEOVER: z.enum(["true", "false"]).default("false"),
  // DX-97 per-session allowance; beyond it an `approval` interaction is opened.
  AI_NATIVE_ANALYSIS_ALLOWANCE_ANALYSES: z.coerce.number().int().min(0).max(100).default(5),
  AI_NATIVE_ANALYSIS_ALLOWANCE_CPU_MS: z.coerce.number().int().min(0).max(3_600_000).default(300_000),
  // DX-96 analysis_v1 profile: active attempts per cell (V11 §19.2 default 1).
  AI_NATIVE_ANALYSIS_MAX_ACTIVE: z.coerce.number().int().min(1).max(8).default(1),
  // S4-B1 (ANX-04, DX-128): workspace drafts, immutable revisions, proposals
  // and restore, plus the draft.read / draft.propose_change tools. Needs
  // FEATURE_AI_NATIVE. Off: every drafts route answers 404
  // AI_NATIVE_DRAFTS_NOT_ENABLED and both tools refuse typed. It never
  // registers, activates or previews anything and never reads research bytes.
  FEATURE_AI_NATIVE_DRAFTS: z.enum(["true", "false"]).default("false"),
  // S4-B2 (ANX-04, DX-119…DX-123, DX-128): previews of a draft revision or
  // proposal through the S3 job machinery and the preview sandbox, plus the
  // preview.request tool. Needs FEATURE_AI_NATIVE and FEATURE_AI_NATIVE_DRAFTS.
  // Off: routes 12-14 answer 404 AI_NATIVE_PREVIEW_NOT_ENABLED and the tool
  // refuses typed; editor and history keep working. Never a QuantBT result.
  FEATURE_AI_NATIVE_PREVIEW: z.enum(["true", "false"]).default("false"),
  // S4-B2 (DX-124, DX-125, DX-129): Check candidate (upstream parse + gates),
  // Register DRAFT (upstream register, never activate) and the sources picker,
  // plus authoring.read_validation. Needs FEATURE_AI_NATIVE and
  // FEATURE_AI_NATIVE_DRAFTS. Off: routes 15-19 answer 404
  // AI_NATIVE_AUTHORING_NOT_ENABLED and the tool refuses typed.
  FEATURE_AI_NATIVE_AUTHORING: z.enum(["true", "false"]).default("false"),
  // S4-B2 (DX-120, Q-01): interpreter of the preview launcher. Empty (default)
  // = AI_NATIVE_ANALYSIS_PYTHON and the DEFINITION_FILE loader only; set it to
  // the portal backend runtime to let the job prefer RESEARCH_CHILD (BR-50).
  AI_NATIVE_PREVIEW_PYTHON: z.union([z.literal(""), z.string().regex(/^[A-Za-z0-9_./-]{1,256}$/)]).default(""),
  // S4-B2 (DX-119, Q-05 [SUY RA]): preview jobs per session (a reused preview runs no job and is not counted).
  AI_NATIVE_PREVIEW_ALLOWANCE: z.coerce.number().int().min(0).max(1_000).default(30),
  // S5-B1 (ANX-05, DX-155): experiments, immutable plan revisions, compile
  // (user route), the experiments.prepare / experiments.read tools and the
  // snapshot plan / approval / node / run / evidence axes. Needs
  // FEATURE_AI_NATIVE. Off: routes 1-5 answer 404
  // AI_NATIVE_EXPERIMENTS_NOT_ENABLED and both tools refuse typed. It never
  // creates, approves or dispatches a QuantBT run by itself.
  FEATURE_AI_NATIVE_EXPERIMENTS: z.enum(["true", "false"]).default("false"),
  // S5-B1 (DX-145, DX-155): approve (route 6), retry_dispatch and the replay
  // step of reconcile. Needs FEATURE_AI_NATIVE_EXPERIMENTS. Off: those answer
  // 404 AI_NATIVE_DISPATCH_NOT_ENABLED; reads, run-id verify and lookup keep
  // working, so admitted runs stay monitored. In REAL runtime approve also
  // needs FEATURE_RESEARCH_RUN_PRODUCER, _IMPORTED_EXECUTION and _PROGRESS
  // (409 DISPATCH_DEPENDENCY_REQUIRED, nothing persisted).
  FEATURE_AI_NATIVE_DISPATCH: z.enum(["true", "false"]).default("false"),
  // Dev only (DX-156): dispatch serves the canonical packages/contracts
  // fixtures labelled FIXTURE instead of the run authority; a session never
  // mixes REAL and FIXTURE plans.
  FEATURE_AI_NATIVE_FIXTURE_RUNS: z.enum(["true", "false"]).default("false"),
  // DX-145, Q-05 [SUY RA]: server bound of an approval (a request can only shorten it).
  AI_NATIVE_APPROVAL_TTL_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(1_800_000),
  // DX-151, Q-05 [SUY RA]: approvals per session; refunded only for FAILED_BEFORE_ADMISSION with nothing sent.
  AI_NATIVE_PROBE_ALLOWANCE: z.coerce.number().int().min(0).max(100).default(3),
  // Q-02, Q-05 [SUY RA]: the approve request awaits the synchronous dispatch at most this long, then answers OUTCOME_UNKNOWN.
  AI_NATIVE_DISPATCH_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(30_000),
  // DX-146, Q-05 [SUY RA]: lease of a dispatch command (fencing token CAS); no principal is held with it (Q-02).
  AI_NATIVE_DISPATCH_LEASE_MS: z.coerce.number().int().min(5_000).max(600_000).default(60_000),
  // S6-B1 (ANX-06, DX-187): batch compile, steer, remaining plan (routes 10, 11),
  // Run the rest, pause / resume, revoke (routes 12-14, S6-B2) and AI-side
  // pacing of every approve / dispatch. Needs FEATURE_AI_NATIVE_EXPERIMENTS
  // (dispatch parts also FEATURE_AI_NATIVE_DISPATCH). Off: those answer 404
  // AI_NATIVE_BATCH_NOT_ENABLED and S5 behaviour holds; batch history stays
  // readable and reconcilable. It never continues a batch by itself.
  FEATURE_AI_NATIVE_BATCH: z.enum(["true", "false"]).default("false"),
  // S6-B1 (DX-180, lead answer Q-05): in-04 cancel of a linked run (route 15,
  // REAL runtime only). Needs FEATURE_AI_NATIVE_EXPERIMENTS. Off: 404
  // AI_NATIVE_RUN_CANCEL_NOT_ENABLED and the S5 copy `cancel run ·
  // NOT_AVAILABLE · Run Progress only`. Turning it on is an owner decision.
  FEATURE_AI_NATIVE_RUN_CANCEL: z.enum(["true", "false"]).default("false"),
  // Q-02 (S6 lead answer) [SUY RA]: active AI runs per actor per workspace before a new node waits (never the governor, BR-74).
  AI_NATIVE_BATCH_MAX_ACTIVE: z.coerce.number().int().min(1).max(8).default(1),
  // Q-08 [SUY RA]: nodes of one batch revision (3 configs x 3 window sets); more is 422 BATCH_SPEC_INVALID.
  AI_NATIVE_BATCH_MAX_NODES: z.coerce.number().int().min(1).max(9).default(9),
  // Q-09 [SUY RA]: session run budget, reserved + charged new runs (derived from rows); over it approve refuses with nothing persisted.
  AI_NATIVE_BATCH_RUN_BUDGET: z.coerce.number().int().min(0).max(100).default(8),
  // DX-187 [SUY RA]: bound of each progress.read(user) a pacing verdict makes in the request; unreadable counts as active.
  AI_NATIVE_PACING_READ_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(5_000),
  // S7-B1 (ANX-07, DX-199): readout read, research lineage, decision reject,
  // record retract, the agent proposal tools, the Hub value check of a saved
  // lesson, observation roles and exposure units. Needs FEATURE_AI_NATIVE.
  // Off: those answer 404 AI_NATIVE_READOUT_NOT_ENABLED and the S2 profile
  // behaviour holds byte for byte. It never accepts a decision by itself.
  FEATURE_AI_NATIVE_READOUT: z.enum(["true", "false"]).default("false"),
  // S7-B1 (DX-202…DX-204): Request / Retry review (a model turn on the
  // existing turn worker, zero QuantBT runs) and the reviews.submit tool.
  // Needs FEATURE_AI_NATIVE_READOUT. Off: 404 AI_NATIVE_REVIEWS_NOT_ENABLED.
  // There is no automatic review (Q-03).
  FEATURE_AI_NATIVE_REVIEWS: z.enum(["true", "false"]).default("false"),
  // S7-B2 (DX-214…DX-219): instruction packs v0.2, task tool subsets,
  // compaction, cache policy hints and prefix diagnostics. Off: the ANX-01
  // context plan byte for byte.
  FEATURE_AI_NATIVE_CONTEXT_V1: z.enum(["true", "false"]).default("false"),
  // S7-B2 (DX-220): refs-only capsule export to the workspace. Needs
  // FEATURE_AI_NATIVE_READOUT. Off: 404 AI_NATIVE_CAPSULES_NOT_ENABLED.
  FEATURE_AI_NATIVE_CAPSULES: z.enum(["true", "false"]).default("false"),
  // Q-16 [SUY RA]: review attempts per (session, scope); over it 409 REVIEW_BUDGET_EXHAUSTED with nothing written.
  AI_NATIVE_REVIEW_MAX_ATTEMPTS_PER_SCOPE: z.coerce.number().int().min(1).max(20).default(3),
  // DX-202 [SUY RA]: bound of the evidence readiness reads a review request (and a value check) makes in the request.
  AI_NATIVE_REVIEW_EVIDENCE_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(5_000),
  // DX-216 [SUY RA] (S7-B2): eligible dropped turns since the last compaction before a COMPACTION checkpoint is written.
  AI_NATIVE_COMPACTION_MIN_DROPPED_TURNS: z.coerce.number().int().min(1).max(200).default(8),
  // DX-220 [SUY RA] (S7-B2): refs of one capsule manifest; more is 422 CAPSULE_TOO_LARGE.
  AI_NATIVE_CAPSULE_MAX_REFS: z.coerce.number().int().min(1).max(256).default(64),
  // S8-B1 (ANX-08, DX-233): the validating boundary on the bound bridge, the
  // capability read, the provider snapshot axis, per-attempt provider binding
  // and actor context, the egress policy + consent + provider switch and the
  // typed provider failures. Needs FEATURE_AI_NATIVE. Off: the S7 behaviour
  // byte for byte and every S8 route answers 404 AI_NATIVE_PROVIDER_NOT_ENABLED.
  FEATURE_AI_NATIVE_PROVIDER: z.enum(["true", "false"]).default("false"),
  // S8-B1 (DX-234): bind the in-process adapter registered under
  // AI_NATIVE_PROVIDER_ADAPTER (Bobby's PR). Needs FEATURE_AI_NATIVE_PROVIDER
  // and refuses boot together with FEATURE_AI_NATIVE_FIXTURE_BRIDGE
  // (AI_NATIVE_BRIDGE_CONFLICT); on with no adapter = typed absence.
  FEATURE_AI_NATIVE_PROVIDER_ADAPTER: z.enum(["true", "false"]).default("false"),
  // S8-D1 (DX-246…DX-248): usage facts, cost-or-unknown, metrics and actor
  // totals. Needs FEATURE_AI_NATIVE. Off: the S7 usage read byte for byte.
  FEATURE_AI_NATIVE_USAGE_V2: z.enum(["true", "false"]).default("false"),
  // DX-238 [SUY RA]: ai_native.egress_policy.v1 JSON (ordered first-match rules); "" = no
  // operator rule, so no REAL_PROVIDER profile is admitted. Invalid → boot refuses with the parse path.
  AI_NATIVE_EGRESS_POLICY: z.string().max(65_536).default("").superRefine(refineEgressPolicySetting),
  // DX-236 [SUY RA]: deployment default model profile ("" = none); never a fallback when it is not admitted.
  AI_NATIVE_DEFAULT_MODEL_PROFILE: z.union([z.literal(""), z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/)]).default(""),
  // DX-236 [SUY RA]: capability cache per (workspace, actor, egress digest); dropped on AUTH_REVOKED, consent or preference change.
  AI_NATIVE_CAPABILITY_TTL_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
  // DX-235 [SUY RA]: bound of every non-stream bridge call; a timeout is PROVIDER_UNAVAILABLE and the boundary never retries.
  AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(15_000),
  // DX-247 [SUY RA]: Bobby-configured ai_native.pricing_snapshot.v1 file ("" = every cost UNKNOWN PRICING_NOT_CONFIGURED).
  AI_NATIVE_PRICING_SNAPSHOT_PATH: z.string().max(1_024).default(""),
  // DX-248 [SUY RA]: window of the actor usage read (31 days).
  AI_NATIVE_USAGE_ACTOR_WINDOW_MS: z.coerce.number().int().min(60_000).max(31_622_400_000).default(2_678_400_000),
  // S11-B4 (BR-85): research branches (a child session from a settled turn
  // of a parent, exposure inherited, never reset). Needs FEATURE_AI_NATIVE
  // and FEATURE_AI_NATIVE_CONTEXT_V1. Off: 404 AI_NATIVE_BRANCHES_NOT_ENABLED
  // and every exposure read stays the S10 read byte for byte.
  FEATURE_AI_NATIVE_BRANCHES: z.enum(["true", "false"]).default("false"),
  // S11-B4 (BR-83): capsule manifest import (validated, digest-checked,
  // redacted, stored as untrusted reference data, never instructions). Needs
  // FEATURE_AI_NATIVE_CAPSULES. Off: 404 AI_NATIVE_CAPSULE_IMPORT_NOT_ENABLED.
  FEATURE_AI_NATIVE_CAPSULE_IMPORT: z.enum(["true", "false"]).default("false"),
  // S11-B4 (BR-116) [SUY RA]: capsule retention window the list reports against (0 = no retention policy configured; nothing is ever deleted).
  AI_NATIVE_CAPSULE_RETENTION_MS: z.coerce.number().int().min(0).max(31_622_400_000).default(0),
  // S11-K2 (A: 5.5): a question card (clarification, suggestion, analysis approval) left AWAITING_USER this long expires: status EXPIRED, its
  // task STOPPED (INTERACTION_EXPIRED), no answer recorded, nothing granted. Swept on the turn worker tick and re-checked on reply. 0 = no expiry.
  AI_NATIVE_INTERACTION_TTL_MS: z.coerce.number().int().min(0).max(2_678_400_000).default(86_400_000),
  // S12 P3 (A2 §12.1, §12.5): what fills the provider adapter slot behind the validating boundary while FEATURE_AI_NATIVE_PROVIDER_ADAPTER is on.
  // NATIVE (default) = the native adapter module's registration (none → typed PROVIDER_ADAPTER_NOT_REGISTERED); TEST_ADAPTER = the scripted
  // test adapter (inference replaced, no egress; boot-refused without the adapter flag, in paper / live and with an egress policy set).
  AI_NATIVE_PROVIDER_ADAPTER_MODE: z.enum(["NATIVE", "TEST_ADAPTER"]).default("NATIVE"),
  // S12-P10 (F12, DX-344): the no-restart off switch: while this absolute path exists, AI Native answers as with the flag off and its
  // background passes stop; nothing restarts, so a run in flight keeps posting to control-api. Empty = no switch.
  AI_NATIVE_RUNTIME_OFF_FILE: z.string().max(512).regex(/^(\/[A-Za-z0-9._\/-]+)?$/).default(""),
  // S12-P10 (DX-340): a dev-cell hook of the test adapter only: the first review of a pinned ALPHA whose id starts with this prefix plays the
  // scripted model failure (review_model_error), so the browser lane can drive Retry review. Empty = off; boot-refused outside TEST_ADAPTER.
  AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX: z.string().regex(/^([a-z0-9][a-z0-9-]{0,39})?$/).default(""),
  // S12-P23 (QF-GW-38, the kit's O1): a dev-cell hook of the test adapter only: its capability document declares this exchange loop, so the
  // refusal of a second orchestrator is reached on a real cell. Empty = off; boot-refused outside TEST_ADAPTER.
  AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE: z.enum(["", "SDK_LOOP_WITH_GATEWAY_CALLBACK"]).default(""),
  // A3-W3B (QF-SH-32): a dev-cell hook of the test adapter only: its capability document also lists this second scripted TEST_ADAPTER
  // profile (own entry, same in-process connection), so provider.select has two admitted profiles. Empty = off; boot-refused outside TEST_ADAPTER.
  AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE: z.enum(["", "profile_test_adapter_b"]).default(""),
  // A3-W3B (QF-SH-33, QF-SH-34): a dev-cell hook of the test adapter only: an egress policy whose every rule names runtime_label TEST_ADAPTER
  // (it can only narrow the in-process rule, e.g. one class CONSENT_REQUIRED), so the person's consent and revoke are reached on a cell.
  // AI_NATIVE_EGRESS_POLICY stays empty under TEST_ADAPTER. Empty = off; boot-refused outside TEST_ADAPTER.
  AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY: z.string().max(65_536).default("").superRefine(refineTestAdapterEgressPolicySetting),
  QUERY_CURSOR_ACTIVE_KEY_ID: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/).default("query-k1"),
  QUERY_CURSOR_KEYS_JSON: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().default('{"query-k1":"local-only-query-signing-key-32-bytes-minimum"}'),
  ),
  QUERY_CURSOR_KEYS_FILE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  QUERY_CURSOR_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(15 * 60),
  GOVERNANCE_APPLY_ACTIVE_KEY_ID: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/).default("governance-k1"),
  GOVERNANCE_APPLY_KEYS_JSON: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().default('{"governance-k1":"local-only-governance-apply-key-32-bytes-minimum"}'),
  ),
  GOVERNANCE_APPLY_KEYS_FILE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  GOVERNANCE_PLAN_TTL_SECONDS: z.coerce.number().int().min(30).max(15 * 60).default(5 * 60),
  SESSION_IDLE_SECONDS: z.coerce.number().int().positive().default(30 * 60),
  SESSION_ABSOLUTE_SECONDS: z.coerce.number().int().positive().default(8 * 3600),
  ACTIVATION_TTL_SECONDS: z.coerce.number().int().positive().default(24 * 3600),
  ARGON2_MEMORY_KIB: z.coerce.number().int().min(19 * 1024).default(19 * 1024),
  ARGON2_ITERATIONS: z.coerce.number().int().min(2).default(2),
  ARGON2_PARALLELISM: z.coerce.number().int().min(1).default(1),
  LOGIN_FAILED_DELAY_ATTEMPTS: z.coerce.number().int().positive().default(5),
  LOGIN_LOCK_ATTEMPTS: z.coerce.number().int().positive().default(10),
  LOGIN_LOCK_SECONDS: z.coerce.number().int().positive().default(15 * 60),
  /*
   * A4-2 · how long an owner step-up stays valid.
   *
   * Bounded at both ends on purpose. Too short and the owner re-enters a
   * password between every action in one sitting, which is how a prompt
   * becomes something people type through without reading; too long and it
   * stops being a re-authentication at all. Five minutes covers a run of
   * related actions and expires well inside one session.
   */
  OWNER_STEP_UP_TTL_SECONDS: z.coerce.number().int().min(30).max(30 * 60).default(5 * 60),
  JWKS_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  PORTAL_API_BASE_URL: ServiceOriginSchema.default("http://portal-api:8000"),
  PLANNING_API_BASE_URL: ServiceOriginSchema.default("http://roadmap-task-board-api:8000"),
  FEATURE_PROXY_PORTAL: z
    .enum(["true", "false"])
    .default("true"),
  FEATURE_PROXY_PLANNING: z.enum(["true", "false"]).default("true"),
  FEATURE_NATIVE_WORKSPACES: z.enum(["true", "false"]).default("true"),
  PORTAL_SSE_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(250).max(10_000).default(3_000),
  FEATURE_EXECUTION_EDGE: z.enum(["true", "false"]).default("false"),
  FEATURE_EXECUTION_REALTIME_SSE: z.enum(["true", "false"]).default("false"),
  EXECUTION_REALTIME_AUTHORITY_MODE: z
    .enum(["legacy_shadow", "manager_projection"])
    .default("legacy_shadow"),
  FEATURE_EXECUTION_ANALYTICS_QUERY: z.enum(["true", "false"]).default("false"),
  /** Core-observed lane (never TS-qualified): /api/v1/execution/observed/*. Default OFF; see observed-read.contract.ts. */
  FEATURE_EXECUTION_OBSERVED_READ: z.enum(["true", "false"]).default("false"),
  FEATURE_EXECUTION_SHADOW_QUERY: z.enum(["true", "false"]).default("false"),
  /** S6 (source-dark): Core reads the Edge-carried TS Manager publication. Default OFF; nothing in app.module consumes it yet. */
  FEATURE_EXECUTION_MANAGER_PUBLICATION_READ: z.enum(["true", "false"]).default("false"),
  /** Ordinary-core profile authority for PAPER_OKX_SWAP (`/api/v1/execution/manager/*` SCOPED_V2). Default OFF; requires pinned runtime manifest. */
  FEATURE_EXECUTION_ORDINARY_PROFILE_AUTHORITY: z.enum(["true", "false"]).default("false"),
  FEATURE_EXECUTION_PAPER_WORKBENCH_SHADOW: z.enum(["true", "false"]).default("false"),
  FEATURE_EXECUTION_COMMAND_CENTER_SNAPSHOT: z.enum(["true", "false"]).default("false"),
  FEATURE_EXECUTION_LOCAL_R0_TASKS: z.enum(["true", "false"]).default("false"),
  FEATURE_EXECUTION_COMMAND_RELAY: z.enum(["true", "false"]).default("false"),
  FEATURE_EXECUTION_CURRENT_SOURCE_PAPER: z.enum(["true", "false"]).default("false"),
  // P4-D taxonomy (Bobby approved 2026-09-03): the DNSE/VN paper family gets
  // its own profile home. Off until the Edge publishes the N13B origin.
  FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_DNSE: z.enum(["true", "false"]).default("false"),
  // OKX Paper profile (owner decision 2026-11-18, staged): PAPER_OKX_SWAP is a
  // third Paper family beside BINANCE and DNSE. Off until the Edge instance,
  // Manager and catalogue for it exist; Core wiring is groundwork only.
  FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: z.enum(["true", "false"]).default("false"),
  // Which Paper profile the product READ side serves. Unset = PAPER_OKX_SWAP when
  // the OKX profile is enabled and wired, otherwise the BINANCE Paper profile
  // (owner, 2026-11-18). Write-side paths are never moved by this setting.
  EXECUTION_PAPER_READ_PROFILE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(["PAPER_BINANCE_USDM", "PAPER_OKX_SWAP"]).optional(),
  ),
  // Paper profiles a client may SELECT per request (`profile_id` query on the Paper
  // screens), comma separated. Unset = only the profile above, so behaviour is
  // identical until an owner-approved env change. Never widens write paths.
  EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS: z.preprocess(
    (value) => (typeof value === "string"
      ? value.split(",").map((item) => item.trim()).filter(Boolean)
      : value),
    z.array(z.enum(["PAPER_BINANCE_USDM", "PAPER_OKX_SWAP"])).max(2).optional(),
  ),
  FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX: z.enum(["true", "false"]).default("false"),
  // OKX Sandbox profile (OKX-first default when wired alongside BINANCE):
  FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX_OKX: z.enum(["true", "false"]).default("false"),
  EXECUTION_SANDBOX_READ_PROFILE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(["SANDBOX_BINANCE_USDM", "SANDBOX_OKX_SWAP"]).optional(),
  ),
  EXECUTION_SANDBOX_READ_ALLOWED_PROFILE_IDS: z.preprocess(
    (value) => (typeof value === "string"
      ? value.split(",").map((item) => item.trim()).filter(Boolean)
      : value),
    z.array(z.enum(["SANDBOX_BINANCE_USDM", "SANDBOX_OKX_SWAP"])).max(2).optional(),
  ),
  FEATURE_EXECUTION_CURRENT_SOURCE_LIVE: z.enum(["true", "false"]).default("false"),
  // OKX Live profile (OKX-first default when wired alongside BINANCE):
  FEATURE_EXECUTION_CURRENT_SOURCE_LIVE_OKX: z.enum(["true", "false"]).default("false"),
  EXECUTION_LIVE_READ_PROFILE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(["LIVE_BINANCE_USDM", "LIVE_OKX_SWAP"]).optional(),
  ),
  EXECUTION_LIVE_READ_ALLOWED_PROFILE_IDS: z.preprocess(
    (value) => (typeof value === "string"
      ? value.split(",").map((item) => item.trim()).filter(Boolean)
      : value),
    z.array(z.enum(["LIVE_BINANCE_USDM", "LIVE_OKX_SWAP"])).max(2).optional(),
  ),
  // EDS-11R4 remains separately dark even when a current-source profile is
  // active.  The checked-in owner-return intake is the first gate; this flag
  // is the second, deployment-review gate after that intake is accepted.
  FEATURE_EXECUTION_MARKET_CONTEXT: z.enum(["true", "false"]).default("false"),
  FEATURE_EXECUTION_LOCAL_PROJECTION: z.enum(["true", "false"]).default("false"),
  /** DR-30: read-only default execution workspace for users holding a scoped review grant. Off = today's behaviour. */
  FEATURE_EXECUTION_DEFAULT_WORKSPACE_GRANTS: z.enum(["true", "false"]).default("false"),
  /** S7: opt-in delegated Portal Manager authority (`stan`), dark by default until owner activation. */
  FEATURE_EXECUTION_DELEGATED_MANAGER_ADMIN: z.enum(["true", "false"]).default("false"),
  EXECUTION_READ_PROFILE: z.enum(["source_current_v1", "retained_review_v1", "native_manager_review_v1"]).default("source_current_v1"),
  // EDS-06 stays storage/change-window gated even when the source projection
  // itself is active. Browser reads are a later, per-screen cutover.
  FEATURE_EXECUTION_DURABLE_MIRROR: z.enum(["true", "false"]).default("false"),
  FEATURE_EXECUTION_DURABLE_MIRROR_READS: z.enum(["true", "false"]).default("false"),
  // Opt-in rollback/sequence-reset supersede ONLY for simulated environments
  // (paper / sandbox) when incoming.ts >= existing.ts. Hard-coded forbidden for
  // live, which always strictly quarantines on any range digest conflict.
  EXECUTION_DURABLE_MIRROR_SIMULATED_SUPERSEDE: z.enum(["true", "false"]).default("false"),
  // Bounded retention window (seconds) for non-current durable mirror
  // observations and unreferenced historical batches/revisions.
  EXECUTION_DURABLE_MIRROR_OBSERVATION_RETENTION_SECONDS: z.coerce.number().int().min(3_600).max(2_592_000).default(86_400),
  // Venue public klines for the Trade Replay market context (BR-EX-50 gap).
  // Off by default: an outbound call to a public venue endpoint is an operator
  // decision, and the envelope always names it VENUE_PUBLIC_MARKET_DATA.
  FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES: z.enum(["true", "false"]).default("false"),
  EXECUTION_PUBLIC_MARKET_CANDLES_ORIGIN: z.string().url().default("https://fapi.binance.com"),
  EXECUTION_PUBLIC_MARKET_CANDLES_OKX_ORIGIN: z.string().url().default("https://www.okx.com"),
  /** candle source behind /market/candles: venue_public (wired) | data_layer (typed not-wired until BR-EX-50) */
  EXECUTION_MARKET_CANDLES_SOURCE: z.enum(["venue_public", "data_layer"]).default("venue_public"),
  EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^[A-Za-z0-9._-]{1,128}$/).optional(),
  ),
  EXECUTION_LOCAL_PROJECTION_POLL_INTERVAL_MS: z.coerce.number().int().min(1_000).max(300_000).default(15_000),
  EXECUTION_LOCAL_PROJECTION_LEASE_TTL_MS: z.coerce.number().int().min(5_000).max(600_000).default(120_000),
  EXECUTION_LOCAL_PROJECTION_STALE_CEILING_MS: z.coerce.number().int().min(30_000).max(3_600_000).default(300_000),
  /** Snapshot age (seconds since last_successful_refresh_at) above which the lag signal reads LAGGING / STALE. Signal only: never affects readiness. */
  EXECUTION_PROJECTION_LAG_LAGGING_SECONDS: z.coerce.number().int().min(30).max(86_400).default(300),
  EXECUTION_PROJECTION_LAG_STALE_SECONDS: z.coerce.number().int().min(60).max(172_800).default(900),
  EXECUTION_LOCAL_PROJECTION_JOURNAL_RETENTION_SECONDS: z.coerce.number().int().min(300).max(604_800).default(86_400),
  EXECUTION_LOCAL_PROJECTION_MAXIMUM_JOURNAL_ENTRIES: z.coerce.number().int().min(32).max(100_000).default(10_000),
  COMMAND_CENTER_MAX_RESPONSE_BYTES: z.coerce.number().int().min(16 * 1024).max(512 * 1024).default(128 * 1024),
  EXECUTION_EDGE_ORIGIN: ServiceOriginSchema.default("https://portal-execution-edge:8443"),
  EXECUTION_EDGE_ENVIRONMENT: z.enum(["paper", "sandbox", "live"]).default("paper"),
  EXECUTION_EDGE_MANAGER_V2_PROFILE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^(?:PAPER|SANDBOX|LIVE)_[A-Z0-9_]{2,120}$/).optional(),
  ),
  EXECUTION_EDGE_PROJECTION_WORKSPACE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^[A-Za-z0-9._-]{1,128}$/).optional(),
  ),
  EXECUTION_EDGE_PRIVATE_KEY_FILE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  EXECUTION_EDGE_KEY_ID: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/).default("execution-k1"),
  EXECUTION_EDGE_DELEGATION_ISSUER: z.string().min(1).default("portal-control-api"),
  EXECUTION_EDGE_DELEGATION_AUDIENCE: z.string().min(1).default("portal-execution-edge"),
  EXECUTION_EDGE_PAPER_ORIGIN: OptionalServiceOriginSchema,
  EXECUTION_EDGE_PAPER_PROFILE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^PAPER_[A-Z0-9_]{2,120}$/).optional(),
  ),
  EXECUTION_EDGE_PAPER_AUDIENCE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).max(160).optional(),
  ),
  EXECUTION_EDGE_PAPER_DNSE_ORIGIN: OptionalServiceOriginSchema,
  EXECUTION_EDGE_PAPER_DNSE_PROFILE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^PAPER_[A-Z0-9_]{2,120}$/).optional(),
  ),
  EXECUTION_EDGE_PAPER_DNSE_AUDIENCE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).max(160).optional(),
  ),
  EXECUTION_EDGE_PAPER_OKX_ORIGIN: OptionalServiceOriginSchema,
  EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^PAPER_[A-Z0-9_]{2,120}$/).optional(),
  ),
  EXECUTION_EDGE_PAPER_OKX_AUDIENCE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).max(160).optional(),
  ),
  EXECUTION_EDGE_SANDBOX_ORIGIN: OptionalServiceOriginSchema,
  EXECUTION_EDGE_SANDBOX_PROFILE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^SANDBOX_[A-Z0-9_]{2,120}$/).optional(),
  ),
  EXECUTION_EDGE_SANDBOX_AUDIENCE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).max(160).optional(),
  ),
  EXECUTION_EDGE_SANDBOX_OKX_ORIGIN: OptionalServiceOriginSchema,
  EXECUTION_EDGE_SANDBOX_OKX_PROFILE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^SANDBOX_[A-Z0-9_]{2,120}$/).optional(),
  ),
  EXECUTION_EDGE_SANDBOX_OKX_AUDIENCE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).max(160).optional(),
  ),
  EXECUTION_EDGE_LIVE_ORIGIN: OptionalServiceOriginSchema,
  EXECUTION_EDGE_LIVE_PROFILE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^LIVE_[A-Z0-9_]{2,120}$/).optional(),
  ),
  EXECUTION_EDGE_LIVE_AUDIENCE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).max(160).optional(),
  ),
  EXECUTION_EDGE_LIVE_OKX_ORIGIN: OptionalServiceOriginSchema,
  EXECUTION_EDGE_LIVE_OKX_PROFILE_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^LIVE_[A-Z0-9_]{2,120}$/).optional(),
  ),
  EXECUTION_EDGE_LIVE_OKX_AUDIENCE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).max(160).optional(),
  ),
  EXECUTION_EDGE_DELEGATION_TTL_SECONDS: z.coerce.number().int().min(1).max(60).default(45),
  EXECUTION_EDGE_CA_FILE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  EXECUTION_EDGE_CLIENT_CERT_FILE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  EXECUTION_EDGE_CLIENT_KEY_FILE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  EXECUTION_EDGE_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(250).max(10_000).default(3_000),
  EXECUTION_EDGE_ANALYTICS_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(250).max(30_000).default(5_000),
  EXECUTION_EDGE_ANALYTICS_MAXIMUM_CONCURRENCY: z.coerce.number().int().min(1).max(512).default(64),
  EXECUTION_EDGE_ANALYTICS_MAXIMUM_QUEUE: z.coerce.number().int().min(0).max(2_048).default(128),
  EXECUTION_EDGE_ANALYTICS_QUEUE_TIMEOUT_MS: z.coerce.number().int().min(10).max(5_000).default(250),
  EXECUTION_EDGE_CURRENT_SOURCE_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(250).max(30_000).default(5_000),
  // The published Market Context candle contract is bounded at 8 MiB.  It is
  // still constrained by per-operation admission (2) and does not widen the
  // default 2 MiB limit used by existing current-page operations.
  EXECUTION_EDGE_CURRENT_SOURCE_MAX_RESPONSE_BYTES: z.coerce.number().int().min(64 * 1024).max(8 * 1024 * 1024).default(2 * 1024 * 1024),
  EXECUTION_EDGE_CURRENT_SOURCE_MAXIMUM_CONCURRENCY: z.coerce.number().int().min(1).max(512).default(64),
  EXECUTION_EDGE_CURRENT_SOURCE_MAXIMUM_QUEUE: z.coerce.number().int().min(0).max(2_048).default(128),
  EXECUTION_EDGE_CURRENT_SOURCE_QUEUE_TIMEOUT_MS: z.coerce.number().int().min(10).max(5_000).default(250),
  // The current Manager-v2 source proxy is bounded at 20 r/s. N17B keeps a
  // safety margin and intentionally permits no burst above 15 r/s.
  EXECUTION_EDGE_CURRENT_SOURCE_MAX_REQUESTS_PER_SECOND: z.coerce.number().int().min(1).max(15).default(15),
  EXECUTION_EDGE_CURRENT_SOURCE_MAXIMUM_PACE_WAIT_MS: z.coerce.number().int().min(10).max(5_000).default(1_000),
  // N21 cache/coalescing is deliberately shorter than a normal UI refresh.
  // It suppresses replica stampedes without becoming an execution authority.
  EXECUTION_EDGE_CURRENT_SOURCE_CACHE_TTL_MS: z.coerce.number().int().min(50).max(5_000).default(750),
  EXECUTION_EDGE_CURRENT_SOURCE_COALESCE_WAIT_MS: z.coerce.number().int().min(10).max(5_000).default(750),
  EXECUTION_EDGE_CURRENT_SOURCE_LEASE_TTL_MS: z.coerce.number().int().min(500).max(35_000).default(7_000),
  // BE-R2-1: lifecycle is deliberately independent from source activation.
  // A disabled source can still have expired, recomputable cache rows from an
  // earlier accepted read window; a Portal-owned worker may remove only those
  // rows.  It is off and dry-run by default so a deployment has an explicit
  // kill switch and cannot silently turn a cache cleanup into a release side
  // effect.
  FEATURE_EXECUTION_SHARED_READ_CACHE_SWEEPER: z.enum(["true", "false"]).default("false"),
  EXECUTION_SHARED_READ_CACHE_SWEEPER_DRY_RUN: z.enum(["true", "false"]).default("true"),
  EXECUTION_SHARED_READ_CACHE_SWEEPER_INTERVAL_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
  EXECUTION_SHARED_READ_CACHE_SWEEPER_STARTUP_JITTER_MS: z.coerce.number().int().min(0).max(60_000).default(5_000),
  EXECUTION_SHARED_READ_CACHE_SWEEPER_MAX_RUNTIME_MS: z.coerce.number().int().min(50).max(30_000).default(2_000),
  EXECUTION_SHARED_READ_CACHE_SWEEPER_BATCH_ROWS: z.coerce.number().int().min(1).max(1_000).default(128),
  EXECUTION_SHARED_READ_CACHE_SWEEPER_BATCH_BYTES: z.coerce.number().int().min(64 * 1024).max(64 * 1024 * 1024).default(8 * 1024 * 1024),
  // This is a reservation ceiling over active cache rows plus active source
  // flights.  It never evicts a fresh value (which would break coalesced
  // callers); instead a new miss is denied before it can create an
  // uncacheable flight.  Expired rows are handled only by the worker below.
  EXECUTION_SHARED_READ_CACHE_MAXIMUM_ROWS: z.coerce.number().int().min(128).max(500_000).default(20_000),
  EXECUTION_SHARED_READ_CACHE_MAXIMUM_BYTES: z.coerce.number().int().min(8 * 1024 * 1024).max(1024 * 1024 * 1024).default(256 * 1024 * 1024),
  // Physical-size guard: ordinary VACUUM never returns file space, so a burst once left this recomputable cache at 92 GB.
  // When the table's on-disk size exceeds this and holds no live entry, the sweeper reclaims it (TRUNCATE). 0 disables.
  EXECUTION_SHARED_READ_CACHE_PHYSICAL_LIMIT_BYTES: z.coerce.number().int().min(0).max(1024 * 1024 * 1024 * 1024).default(1024 * 1024 * 1024),
  OUTBOX_MAX_RESPONSE_BYTES: z.coerce.number().int().positive().default(64 * 1024),
});

export type ControlApiConfig = z.infer<typeof EnvSchema>;

export const PAPER_OKX_PROFILE_ID = "PAPER_OKX_SWAP";
export const SANDBOX_OKX_PROFILE_ID = "SANDBOX_OKX_SWAP";
export const LIVE_OKX_PROFILE_ID = "LIVE_OKX_SWAP";

type PaperReadProfileConfig = Partial<Pick<ControlApiConfig,
  | "EXECUTION_EDGE_PAPER_PROFILE_ID"
  | "EXECUTION_PAPER_READ_PROFILE_ID"
  | "EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS"
  | "FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX"
  | "EXECUTION_EDGE_PAPER_OKX_PROFILE_ID">>;

type SandboxReadProfileConfig = Partial<Pick<ControlApiConfig,
  | "EXECUTION_EDGE_SANDBOX_PROFILE_ID"
  | "EXECUTION_SANDBOX_READ_PROFILE_ID"
  | "EXECUTION_SANDBOX_READ_ALLOWED_PROFILE_IDS"
  | "FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX_OKX"
  | "EXECUTION_EDGE_SANDBOX_OKX_PROFILE_ID">>;

type LiveReadProfileConfig = Partial<Pick<ControlApiConfig,
  | "EXECUTION_EDGE_LIVE_PROFILE_ID"
  | "EXECUTION_LIVE_READ_PROFILE_ID"
  | "EXECUTION_LIVE_READ_ALLOWED_PROFILE_IDS"
  | "FEATURE_EXECUTION_CURRENT_SOURCE_LIVE_OKX"
  | "EXECUTION_EDGE_LIVE_OKX_PROFILE_ID">>;

export type EnvironmentReadProfileConfig = PaperReadProfileConfig & SandboxReadProfileConfig & LiveReadProfileConfig;

function okxReadyFor(feature: string | undefined, profileId: string | undefined, expected: string): boolean {
  return feature === "true" && profileId === expected;
}

function readProfileFor(
  explicit: string | undefined,
  okxId: string,
  okxReady: boolean,
  fallbackId: string | undefined,
): string | undefined {
  const choice = explicit ?? (okxReady ? okxId : undefined);
  return choice === okxId && okxReady ? okxId : fallbackId;
}

function profileServableFor(
  requestedId: string,
  okxId: string,
  okxReady: boolean,
  fallbackId: string | undefined,
): boolean {
  return requestedId === okxId ? okxReady : fallbackId === requestedId;
}

function allowedProfilesFor(
  base: string | undefined,
  allowed: readonly string[] | undefined,
  servable: (id: string) => boolean,
): readonly string[] {
  const out: string[] = base ? [base] : [];
  for (const id of allowed ?? []) {
    if (!out.includes(id) && servable(id)) out.push(id);
  }
  return out;
}

/** True when the OKX Paper profile is enabled and its profile id is wired. */
export function paperOkxReady(config: PaperReadProfileConfig): boolean {
  return okxReadyFor(config.FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX, config.EXECUTION_EDGE_PAPER_OKX_PROFILE_ID, PAPER_OKX_PROFILE_ID);
}

/**
 * The Paper profile every product READ resolves to. One function so a screen
 * and its sources can never disagree about which Paper profile they describe.
 */
export function paperReadProfileId(config: PaperReadProfileConfig): string | undefined {
  return readProfileFor(
    config.EXECUTION_PAPER_READ_PROFILE_ID,
    PAPER_OKX_PROFILE_ID,
    paperOkxReady(config),
    config.EXECUTION_EDGE_PAPER_PROFILE_ID,
  );
}

/** True when this Paper profile is wired well enough to be served. */
function paperProfileServable(config: PaperReadProfileConfig, profileId: string): boolean {
  return profileServableFor(profileId, PAPER_OKX_PROFILE_ID, paperOkxReady(config), config.EXECUTION_EDGE_PAPER_PROFILE_ID);
}

/**
 * The ALLOW-LIST of Paper profiles a request may select. The default read
 * profile is always first and always present; further entries exist only when
 * EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS names them and they are wired.
 * Unset = just the default (nothing changes until an owner env change).
 */
export function paperReadAllowedProfileIds(config: PaperReadProfileConfig): readonly string[] {
  return allowedProfilesFor(
    paperReadProfileId(config),
    config.EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS,
    (id) => paperProfileServable(config, id),
  );
}

/**
 * Resolve the Paper profile for one request. Absent = the default read profile
 * (today's behaviour). Present = must be on the allow-list, else `null`: the
 * caller refuses with a typed 4xx and never falls through to the default.
 */
export function resolvePaperReadProfile(
  config: PaperReadProfileConfig, requested: string | undefined,
): string | undefined | null {
  if (requested === undefined) return paperReadProfileId(config);
  return paperReadAllowedProfileIds(config).includes(requested) ? requested : null;
}

/** True when the OKX Sandbox profile is enabled and its profile id is wired. */
export function sandboxOkxReady(config: SandboxReadProfileConfig): boolean {
  return okxReadyFor(config.FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX_OKX, config.EXECUTION_EDGE_SANDBOX_OKX_PROFILE_ID, SANDBOX_OKX_PROFILE_ID);
}

/** The Sandbox profile product READs resolve to (OKX-first when wired, retaining BINANCE fallback). */
export function sandboxReadProfileId(config: SandboxReadProfileConfig): string | undefined {
  return readProfileFor(
    config.EXECUTION_SANDBOX_READ_PROFILE_ID,
    SANDBOX_OKX_PROFILE_ID,
    sandboxOkxReady(config),
    config.EXECUTION_EDGE_SANDBOX_PROFILE_ID,
  );
}

function sandboxProfileServable(config: SandboxReadProfileConfig, profileId: string): boolean {
  return profileServableFor(profileId, SANDBOX_OKX_PROFILE_ID, sandboxOkxReady(config), config.EXECUTION_EDGE_SANDBOX_PROFILE_ID);
}

export function sandboxReadAllowedProfileIds(config: SandboxReadProfileConfig): readonly string[] {
  return allowedProfilesFor(
    sandboxReadProfileId(config),
    config.EXECUTION_SANDBOX_READ_ALLOWED_PROFILE_IDS,
    (id) => sandboxProfileServable(config, id),
  );
}

export function resolveSandboxReadProfile(
  config: SandboxReadProfileConfig, requested: string | undefined,
): string | undefined | null {
  if (requested === undefined) return sandboxReadProfileId(config);
  return sandboxReadAllowedProfileIds(config).includes(requested) ? requested : null;
}

/** True when the OKX Live profile is enabled and its profile id is wired. */
export function liveOkxReady(config: LiveReadProfileConfig): boolean {
  return okxReadyFor(config.FEATURE_EXECUTION_CURRENT_SOURCE_LIVE_OKX, config.EXECUTION_EDGE_LIVE_OKX_PROFILE_ID, LIVE_OKX_PROFILE_ID);
}

/** The Live profile product READs resolve to (OKX-first when wired, retaining BINANCE fallback). */
export function liveReadProfileId(config: LiveReadProfileConfig): string | undefined {
  return readProfileFor(
    config.EXECUTION_LIVE_READ_PROFILE_ID,
    LIVE_OKX_PROFILE_ID,
    liveOkxReady(config),
    config.EXECUTION_EDGE_LIVE_PROFILE_ID,
  );
}

function liveProfileServable(config: LiveReadProfileConfig, profileId: string): boolean {
  return profileServableFor(profileId, LIVE_OKX_PROFILE_ID, liveOkxReady(config), config.EXECUTION_EDGE_LIVE_PROFILE_ID);
}

export function liveReadAllowedProfileIds(config: LiveReadProfileConfig): readonly string[] {
  return allowedProfilesFor(
    liveReadProfileId(config),
    config.EXECUTION_LIVE_READ_ALLOWED_PROFILE_IDS,
    (id) => liveProfileServable(config, id),
  );
}

export function resolveLiveReadProfile(
  config: LiveReadProfileConfig, requested: string | undefined,
): string | undefined | null {
  if (requested === undefined) return liveReadProfileId(config);
  return liveReadAllowedProfileIds(config).includes(requested) ? requested : null;
}

/** Unified default read profile resolver across paper, sandbox, and live (OKX-first when wired, preserving Binance). */
export function environmentReadProfileId(
  config: EnvironmentReadProfileConfig,
  environment: "paper" | "sandbox" | "live",
): string | undefined {
  switch (environment) {
    case "paper": return paperReadProfileId(config);
    case "sandbox": return sandboxReadProfileId(config);
    case "live": return liveReadProfileId(config);
  }
}

function signingKeysFromFile(
  env: NodeJS.ProcessEnv,
  jsonName: "QUERY_CURSOR_KEYS_JSON" | "GOVERNANCE_APPLY_KEYS_JSON",
  fileName: "QUERY_CURSOR_KEYS_FILE" | "GOVERNANCE_APPLY_KEYS_FILE",
): NodeJS.ProcessEnv {
  const path = env[fileName];
  if (!path) return env;
  if (env[jsonName]) {
    throw new Error(`${jsonName} and ${fileName} are mutually exclusive`);
  }
  let serialized: string;
  try {
    serialized = readFileSync(path, { encoding: "utf8" });
  } catch {
    throw new Error(`${fileName} could not be read`);
  }
  if (Buffer.byteLength(serialized, "utf8") > 16 * 1024) {
    throw new Error(`${fileName} exceeds 16384 bytes`);
  }
  return { ...env, [jsonName]: serialized.trim() };
}

function parseSigningKeys(serialized: string, activeKeyId: string, name: string): Record<string, string> {
  let keys: unknown;
  try {
    keys = JSON.parse(serialized);
  } catch {
    throw new Error(`${name} must be a JSON object`);
  }
  if (
    !keys ||
    typeof keys !== "object" ||
    Array.isArray(keys) ||
    Object.keys(keys).length === 0 ||
    Object.entries(keys).some(
      ([keyId, secret]) =>
        !/^[A-Za-z0-9_-]{1,32}$/.test(keyId) ||
        typeof secret !== "string" ||
        Buffer.byteLength(secret, "utf8") < 32,
    ) ||
    !(activeKeyId in keys)
  ) {
    throw new Error(`${name} requires 32-byte-or-longer values and the active key`);
  }
  return keys as Record<string, string>;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ControlApiConfig {
  const resolved = signingKeysFromFile(
    signingKeysFromFile(
      { ...env },
      "QUERY_CURSOR_KEYS_JSON",
      "QUERY_CURSOR_KEYS_FILE",
    ),
    "GOVERNANCE_APPLY_KEYS_JSON",
    "GOVERNANCE_APPLY_KEYS_FILE",
  );
  if (env.EXECUTION_DATABASE_URL_FILE) {
    if (env.EXECUTION_DATABASE_URL || !/^\/run\/secrets\/[A-Za-z0-9_./-]+$/.test(env.EXECUTION_DATABASE_URL_FILE)
        || env.EXECUTION_DATABASE_URL_FILE.includes("..")) throw new Error("EXECUTION_DATABASE_FILE_INVALID");
    resolved.EXECUTION_DATABASE_URL = readFileSync(env.EXECUTION_DATABASE_URL_FILE, "utf8").trim();
  }
  const config = EnvSchema.parse(resolved);
  if (config.EXECUTION_PAPER_READ_PROFILE_ID === PAPER_OKX_PROFILE_ID && !paperOkxReady(config)) {
    throw new Error(
      "EXECUTION_PAPER_READ_PROFILE_ID=PAPER_OKX_SWAP requires FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX=true " +
      "and EXECUTION_EDGE_PAPER_OKX_PROFILE_ID=PAPER_OKX_SWAP",
    );
  }
  for (const id of config.EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS ?? []) {
    if (!paperProfileServable(config, id)) {
      throw new Error(`EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS names ${id}, which is not enabled and wired on this stack`);
    }
  }
  if (config.EXECUTION_SANDBOX_READ_PROFILE_ID === SANDBOX_OKX_PROFILE_ID && !sandboxOkxReady(config)) {
    throw new Error(
      "EXECUTION_SANDBOX_READ_PROFILE_ID=SANDBOX_OKX_SWAP requires FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX_OKX=true " +
      "and EXECUTION_EDGE_SANDBOX_OKX_PROFILE_ID=SANDBOX_OKX_SWAP",
    );
  }
  for (const id of config.EXECUTION_SANDBOX_READ_ALLOWED_PROFILE_IDS ?? []) {
    if (!sandboxProfileServable(config, id)) {
      throw new Error(`EXECUTION_SANDBOX_READ_ALLOWED_PROFILE_IDS names ${id}, which is not enabled and wired on this stack`);
    }
  }
  if (config.EXECUTION_LIVE_READ_PROFILE_ID === LIVE_OKX_PROFILE_ID && !liveOkxReady(config)) {
    throw new Error(
      "EXECUTION_LIVE_READ_PROFILE_ID=LIVE_OKX_SWAP requires FEATURE_EXECUTION_CURRENT_SOURCE_LIVE_OKX=true " +
      "and EXECUTION_EDGE_LIVE_OKX_PROFILE_ID=LIVE_OKX_SWAP",
    );
  }
  for (const id of config.EXECUTION_LIVE_READ_ALLOWED_PROFILE_IDS ?? []) {
    if (!liveProfileServable(config, id)) {
      throw new Error(`EXECUTION_LIVE_READ_ALLOWED_PROFILE_IDS names ${id}, which is not enabled and wired on this stack`);
    }
  }
  // S8-B1 (DX-233, DX-234): a deployment never mixes fixture and real turns, and no adapter egress exists without the provider policy.
  if (config.FEATURE_AI_NATIVE_PROVIDER_ADAPTER === "true" && config.FEATURE_AI_NATIVE_FIXTURE_BRIDGE === "true") {
    throw new Error("AI_NATIVE_BRIDGE_CONFLICT: FEATURE_AI_NATIVE_PROVIDER_ADAPTER and FEATURE_AI_NATIVE_FIXTURE_BRIDGE are mutually exclusive");
  }
  if (config.FEATURE_AI_NATIVE_PROVIDER_ADAPTER === "true" && config.FEATURE_AI_NATIVE_PROVIDER !== "true") {
    throw new Error("FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true requires FEATURE_AI_NATIVE_PROVIDER=true");
  }
  // S12 P3 (A2 §12.1, QE-T076): the test adapter mode rides the adapter slot, only in an isolated local cell (S12-P9, DX-337: not
  // research / sandbox / paper / live), never with an egress policy.
  if (config.AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX !== "" && config.AI_NATIVE_PROVIDER_ADAPTER_MODE !== "TEST_ADAPTER") {
    throw new Error("AI_NATIVE_TEST_ADAPTER_HOOK_WITHOUT_TEST_ADAPTER: AI_NATIVE_TEST_ADAPTER_REVIEW_FAIL_FIRST_ALPHA_PREFIX needs AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER");
  }
  if (config.AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE !== "" && config.AI_NATIVE_PROVIDER_ADAPTER_MODE !== "TEST_ADAPTER") {
    throw new Error("AI_NATIVE_TEST_ADAPTER_HOOK_WITHOUT_TEST_ADAPTER: AI_NATIVE_TEST_ADAPTER_EXCHANGE_LOOP_MODE needs AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER");
  }
  // A3-W3B (QF-SH-32, QF-SH-33): the two hooks of this round, like the two above.
  if (config.AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE !== "" && config.AI_NATIVE_PROVIDER_ADAPTER_MODE !== "TEST_ADAPTER") {
    throw new Error("AI_NATIVE_TEST_ADAPTER_HOOK_WITHOUT_TEST_ADAPTER: AI_NATIVE_TEST_ADAPTER_SECOND_PROFILE needs AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER");
  }
  if (config.AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY !== "" && config.AI_NATIVE_PROVIDER_ADAPTER_MODE !== "TEST_ADAPTER") {
    throw new Error("AI_NATIVE_TEST_ADAPTER_HOOK_WITHOUT_TEST_ADAPTER: AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY needs AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER");
  }
  if (config.AI_NATIVE_PROVIDER_ADAPTER_MODE === "TEST_ADAPTER") {
    if (config.FEATURE_AI_NATIVE_PROVIDER_ADAPTER !== "true") {
      throw new Error("AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER requires FEATURE_AI_NATIVE_PROVIDER_ADAPTER=true");
    }
    if (config.PORTAL_ENV !== "local") {
      throw new Error(`AI_NATIVE_TEST_ADAPTER_NOT_ALLOWED: AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER is refused in PORTAL_ENV=${config.PORTAL_ENV}`);
    }
    if (config.AI_NATIVE_EGRESS_POLICY !== "") {
      throw new Error("AI_NATIVE_TEST_ADAPTER_EGRESS_POLICY_SET: AI_NATIVE_PROVIDER_ADAPTER_MODE=TEST_ADAPTER needs AI_NATIVE_EGRESS_POLICY empty (no egress)");
    }
  }
  if (config.EXECUTION_DATABASE_URL) {
    const core = new URL(config.DATABASE_URL), domain = new URL(config.EXECUTION_DATABASE_URL);
    // Changing a role, URL spelling or omitted default port is not isolation.
    if (core.hostname === domain.hostname && (core.port || "5432") === (domain.port || "5432") &&
        decodeURIComponent(core.pathname) === decodeURIComponent(domain.pathname)) {
      throw new Error("EXECUTION_DATABASE_MUST_BE_ISOLATED");
    }
  }
  if (config.RESEARCH_ENGINE_QUALIFICATION_VERSION !== undefined
      && (config.PORTAL_ENV !== "local" || config.AUTH_MODE !== "dev")) {
    throw new Error("RESEARCH_ENGINE_QUALIFICATION_VERSION is isolated-only (PORTAL_ENV=local and AUTH_MODE=dev)");
  }
  if (config.PORTAL_ENV !== "local") {
    const missingSigningKeys = ["QUERY_CURSOR_KEYS_JSON", "GOVERNANCE_APPLY_KEYS_JSON"]
      .filter((name) => !resolved[name]);
    if (missingSigningKeys.length > 0) {
      throw new Error(
        `non-local Portal environments require: ${missingSigningKeys.join(", ")}`,
      );
    }
  }
  const queryKeys = parseSigningKeys(
    config.QUERY_CURSOR_KEYS_JSON,
    config.QUERY_CURSOR_ACTIVE_KEY_ID,
    "QUERY_CURSOR_KEYS_JSON",
  );
  const governanceKeys = parseSigningKeys(
    config.GOVERNANCE_APPLY_KEYS_JSON,
    config.GOVERNANCE_APPLY_ACTIVE_KEY_ID,
    "GOVERNANCE_APPLY_KEYS_JSON",
  );
  const querySecrets = new Set(Object.values(queryKeys));
  if (Object.values(governanceKeys).some((secret) => querySecrets.has(secret))) {
    throw new Error("query cursor and governance apply keyrings must not share secret values");
  }
  if (config.AUTH_MODE !== "dev") {
    const missing = [
      "CLOUDFLARE_TEAM_DOMAIN",
      "CLOUDFLARE_ACCESS_ISSUER",
      "CLOUDFLARE_ACCESS_AUD",
      "CLOUDFLARE_ACCESS_JWKS_URI",
      "INTERNAL_PRINCIPAL_SECRET",
    ].filter((key) => config[key as keyof ControlApiConfig] === undefined);
    if (missing.length > 0) {
      throw new Error(
        `AUTH_MODE=${config.AUTH_MODE} requires: ${missing.join(", ")}`,
      );
    }
  }
  if (config.AUTH_MODE === "dev" && !["local"].includes(config.PORTAL_ENV)) {
    throw new Error("AUTH_MODE=dev is only allowed with PORTAL_ENV=local");
  }
  if (config.PREVIEW_AUTO_LOGIN_USERNAME && (config.AUTH_MODE !== "dev" || config.PORTAL_ENV !== "local")) {
    throw new Error("PREVIEW_AUTO_LOGIN_USERNAME is only allowed with AUTH_MODE=dev and PORTAL_ENV=local");
  }
  if (config.FEATURE_RESEARCH_PROGRESS === "true") {
    if (config.FEATURE_RESEARCH_RUN_PRODUCER !== "true") {
      throw new Error("FEATURE_RESEARCH_PROGRESS=true requires FEATURE_RESEARCH_RUN_PRODUCER=true");
    }
    if (!config.INTERNAL_PRINCIPAL_SECRET) {
      throw new Error("FEATURE_RESEARCH_PROGRESS=true requires INTERNAL_PRINCIPAL_SECRET");
    }
  }
  if (config.FEATURE_RESEARCH_RETAINED_ARTIFACTS === "true" && config.FEATURE_RESEARCH_PROGRESS !== "true") {
    throw new Error("FEATURE_RESEARCH_RETAINED_ARTIFACTS=true requires FEATURE_RESEARCH_PROGRESS=true");
  }
  if (config.FEATURE_RESEARCH_WFO_PROFILE === "true") {
    const missing = [
      ["FEATURE_RESEARCH_RUN_PRODUCER", config.FEATURE_RESEARCH_RUN_PRODUCER],
      ["FEATURE_RESEARCH_PROGRESS", config.FEATURE_RESEARCH_PROGRESS],
      ["FEATURE_RESEARCH_RETAINED_ARTIFACTS", config.FEATURE_RESEARCH_RETAINED_ARTIFACTS],
      ["FEATURE_RESEARCH_CURRENT_SOURCE", config.FEATURE_RESEARCH_CURRENT_SOURCE],
    ].filter(([, value]) => value !== "true").map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(`FEATURE_RESEARCH_WFO_PROFILE=true requires: ${missing.join(", ")}`);
    }
  }
  if (config.FEATURE_RESEARCH_FULL02_PROFILE === "true" && config.FEATURE_RESEARCH_WFO_PROFILE !== "true") {
    throw new Error("FEATURE_RESEARCH_FULL02_PROFILE requires the complete WFO retention/read foundation");
  }
  if (config.FEATURE_RESEARCH_FULL03_PROFILE === "true" && config.FEATURE_RESEARCH_WFO_PROFILE !== "true") {
    throw new Error("FEATURE_RESEARCH_FULL03_PROFILE requires the complete WFO retention/read foundation");
  }
  if (config.FEATURE_RESEARCH_FULL04_PROFILE === "true" && config.FEATURE_RESEARCH_FULL03_PROFILE !== "true") {
    throw new Error("FEATURE_RESEARCH_FULL04_PROFILE requires the indexed source/retention foundation");
  }
  if(config.FEATURE_RESEARCH_FULL05_PROFILE==="true"&&(config.FEATURE_RESEARCH_WFO_PROFILE!=="true"||config.FEATURE_RESEARCH_IMPORTED_EXECUTION!=="true")){
    throw new Error("FEATURE_RESEARCH_FULL05_PROFILE requires confined imported execution and the complete WFO foundation");
  }
  if(config.FEATURE_RESEARCH_FULL06_PROFILE==="true"&&config.FEATURE_RESEARCH_WFO_PROFILE!=="true"){
    throw new Error("FEATURE_RESEARCH_FULL06_PROFILE requires the complete WFO retention/read foundation");
  }
  if (config.RESEARCH_RECIPE_QUALIFICATION_PROFILE_ID !== undefined && (
      config.FEATURE_RESEARCH_FULL02_PROFILE !== "true" && config.FEATURE_RESEARCH_FULL03_PROFILE !== "true" && config.FEATURE_RESEARCH_FULL05_PROFILE !== "true" && config.FEATURE_RESEARCH_FULL06_PROFILE !== "true"
      || config.PORTAL_ENV !== "local" || config.AUTH_MODE !== "dev")) {
    throw new Error("Recipe qualification requires one exact local/dev owner cell");
  }
  if (config.FEATURE_RESEARCH_VN_OBSERVED_PROFILE === "true") {
    const missing = [
      ["FEATURE_RESEARCH_RUN_PRODUCER", config.FEATURE_RESEARCH_RUN_PRODUCER],
      ["FEATURE_RESEARCH_PROGRESS", config.FEATURE_RESEARCH_PROGRESS],
      ["FEATURE_RESEARCH_RETAINED_ARTIFACTS", config.FEATURE_RESEARCH_RETAINED_ARTIFACTS],
    ].filter(([, value]) => value !== "true").map(([name]) => name);
    if (missing.length > 0) throw new Error(`FEATURE_RESEARCH_VN_OBSERVED_PROFILE=true requires: ${missing.join(", ")}`);
  }
  if (config.FEATURE_RESEARCH_IMPORTED_EXECUTION === "true") {
    const missing = [
      ["FEATURE_RESEARCH_RUN_PRODUCER", config.FEATURE_RESEARCH_RUN_PRODUCER],
      ["FEATURE_RESEARCH_PROGRESS", config.FEATURE_RESEARCH_PROGRESS],
      ["FEATURE_RESEARCH_RETAINED_ARTIFACTS", config.FEATURE_RESEARCH_RETAINED_ARTIFACTS],
      ["FEATURE_RESEARCH_EVIDENCE", config.FEATURE_RESEARCH_EVIDENCE],
    ].filter(([, value]) => value !== "true").map(([name]) => name);
    if (!config.INTERNAL_PRINCIPAL_SECRET) missing.push("INTERNAL_PRINCIPAL_SECRET");
    if (missing.length > 0) {
      throw new Error(`FEATURE_RESEARCH_IMPORTED_EXECUTION=true requires: ${missing.join(", ")}`);
    }
  }
  if (config.FEATURE_RESEARCH_ARTIFACT_BYTE_VERIFY === "true") {
    const missing = [
      ["FEATURE_RESEARCH_FREEZE", config.FEATURE_RESEARCH_FREEZE],
      ["FEATURE_RESEARCH_RETAINED_ARTIFACTS", config.FEATURE_RESEARCH_RETAINED_ARTIFACTS],
    ].filter(([, value]) => value !== "true").map(([name]) => name);
    if (!config.INTERNAL_PRINCIPAL_SECRET) missing.push("INTERNAL_PRINCIPAL_SECRET");
    if (missing.length > 0) {
      throw new Error(`FEATURE_RESEARCH_ARTIFACT_BYTE_VERIFY=true requires: ${missing.join(", ")}`);
    }
  }
  if (config.FEATURE_RESEARCH_WHATIF === "true") {
    const missing = [
      ["FEATURE_RESEARCH_WFO_PROFILE", config.FEATURE_RESEARCH_WFO_PROFILE],
      ["FEATURE_RESEARCH_FREEZE", config.FEATURE_RESEARCH_FREEZE],
    ].filter(([, value]) => value !== "true").map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(`FEATURE_RESEARCH_WHATIF=true requires: ${missing.join(", ")}`);
    }
  }
  if (config.FEATURE_RESEARCH_PREVIEW_LONG_WFO === "true") {
    if (config.AUTH_MODE !== "dev" || config.PORTAL_ENV !== "local") {
      throw new Error("FEATURE_RESEARCH_PREVIEW_LONG_WFO is only allowed with AUTH_MODE=dev and PORTAL_ENV=local");
    }
    if (config.FEATURE_RESEARCH_WFO_PROFILE !== "true") {
      throw new Error("FEATURE_RESEARCH_PREVIEW_LONG_WFO=true requires FEATURE_RESEARCH_WFO_PROFILE=true");
    }
  }
  if (config.FEATURE_RESEARCH_REPLAY === "true" && config.FEATURE_RESEARCH_EVIDENCE !== "true") {
    throw new Error("FEATURE_RESEARCH_REPLAY=true requires FEATURE_RESEARCH_EVIDENCE=true");
  }
  if (config.FEATURE_RESEARCH_REPORTS === "true") {
    const missing = [
      ["FEATURE_RESEARCH_EVIDENCE", config.FEATURE_RESEARCH_EVIDENCE],
      ["FEATURE_RESEARCH_SPLIT", config.FEATURE_RESEARCH_SPLIT],
      ["FEATURE_RESEARCH_SEARCH", config.FEATURE_RESEARCH_SEARCH],
      ["FEATURE_RESEARCH_FREEZE", config.FEATURE_RESEARCH_FREEZE],
      ["FEATURE_RESEARCH_REPLAY", config.FEATURE_RESEARCH_REPLAY],
    ].filter(([, value]) => value !== "true").map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(`FEATURE_RESEARCH_REPORTS=true requires: ${missing.join(", ")}`);
    }
  }
  if (config.FEATURE_RESEARCH_LINEAGE === "true" && config.FEATURE_RESEARCH_RUN_LIBRARY !== "true") {
    throw new Error("FEATURE_RESEARCH_LINEAGE=true requires FEATURE_RESEARCH_RUN_LIBRARY=true");
  }
  if (config.FEATURE_RESEARCH_COMPARE === "true") {
    const missing = [
      ["FEATURE_RESEARCH_RUN_LIBRARY", config.FEATURE_RESEARCH_RUN_LIBRARY],
      ["FEATURE_RESEARCH_EVIDENCE", config.FEATURE_RESEARCH_EVIDENCE],
      ["FEATURE_RESEARCH_SPLIT", config.FEATURE_RESEARCH_SPLIT],
    ].filter(([, value]) => value !== "true").map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(`FEATURE_RESEARCH_COMPARE=true requires: ${missing.join(", ")}`);
    }
  }
  if (config.FEATURE_RESEARCH_RELEASE_CANDIDATES === "true") {
    const missing = [
      ["FEATURE_RESEARCH_REPORTS", config.FEATURE_RESEARCH_REPORTS],
      ["FEATURE_RESEARCH_LINEAGE", config.FEATURE_RESEARCH_LINEAGE],
    ].filter(([, value]) => value !== "true").map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(`FEATURE_RESEARCH_RELEASE_CANDIDATES=true requires: ${missing.join(", ")}`);
    }
  }
  if (config.FEATURE_RESEARCH_RELEASE_CANDIDATE_PUBLICATION === "true"
    && config.FEATURE_RESEARCH_RELEASE_CANDIDATES !== "true") {
    throw new Error("FEATURE_RESEARCH_RELEASE_CANDIDATE_PUBLICATION=true requires FEATURE_RESEARCH_RELEASE_CANDIDATES=true");
  }
  if (config.FEATURE_EXECUTION_EDGE === "true" && !config.EXECUTION_EDGE_PRIVATE_KEY_FILE) {
    throw new Error(
      "FEATURE_EXECUTION_EDGE=true requires EXECUTION_EDGE_PRIVATE_KEY_FILE",
    );
  }
  if (config.EXECUTION_SHARED_READ_CACHE_MAXIMUM_BYTES < config.EXECUTION_EDGE_CURRENT_SOURCE_MAX_RESPONSE_BYTES) {
    throw new Error(
      "EXECUTION_SHARED_READ_CACHE_MAXIMUM_BYTES must cover one bounded current-source response",
    );
  }
  if (config.FEATURE_EXECUTION_COMMAND_RELAY === "true") {
    throw new Error("FEATURE_EXECUTION_COMMAND_RELAY is not commissioned in EX-BE-05b/F0");
  }
  if (config.EXECUTION_READ_PROFILE === "native_manager_review_v1") {
    if (config.PORTAL_ENV !== "local" || config.AUTH_MODE !== "dev" || !config.EXECUTION_DATABASE_URL ||
      config.EXECUTION_DATABASE_URL === config.DATABASE_URL || !config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID ||
      config.FEATURE_EXECUTION_EDGE !== "true" || config.FEATURE_EXECUTION_CURRENT_SOURCE_PAPER !== "true" ||
      config.FEATURE_EXECUTION_LOCAL_PROJECTION !== "true" || config.EXECUTION_EDGE_PAPER_PROFILE_ID !== "PAPER_BINANCE_USDM")
      throw new Error("NATIVE_RESEARCH_REVIEW_REQUIRES_ISOLATED_PAPER_PROFILE");
    const forbidden = ["FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_DNSE", "FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX",
      "FEATURE_EXECUTION_CURRENT_SOURCE_LIVE", "FEATURE_EXECUTION_DURABLE_MIRROR", "FEATURE_EXECUTION_DURABLE_MIRROR_READS",
      "FEATURE_EXECUTION_REALTIME_SSE", "FEATURE_EXECUTION_ANALYTICS_QUERY", "FEATURE_EXECUTION_SHADOW_QUERY",
      "FEATURE_EXECUTION_PAPER_WORKBENCH_SHADOW", "FEATURE_EXECUTION_MARKET_CONTEXT", "FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES",
      "FEATURE_EXECUTION_COMMAND_RELAY", "FEATURE_EXECUTION_LOCAL_R0_TASKS"] as const;
    if (forbidden.some(key => config[key] === "true") || config.EXECUTION_EDGE_SANDBOX_PROFILE_ID || config.EXECUTION_EDGE_LIVE_PROFILE_ID)
      throw new Error("NATIVE_RESEARCH_REVIEW_FORBIDS_OTHER_PROFILES_AND_LEGACY_WORKERS");
  }
  if (config.EXECUTION_READ_PROFILE === "retained_review_v1") {
    if (config.PORTAL_ENV !== "local" || config.AUTH_MODE !== "dev" || !config.EXECUTION_DATABASE_URL ||
      config.FEATURE_EXECUTION_LOCAL_PROJECTION !== "true" || !config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID ||
      !config.EXECUTION_EDGE_PAPER_PROFILE_ID || !config.EXECUTION_EDGE_SANDBOX_PROFILE_ID || !config.EXECUTION_EDGE_LIVE_PROFILE_ID) {
      throw new Error("UDB_RETAINED_REVIEW_REQUIRES_ISOLATED_LOCAL_PROFILE");
    }
    const forbidden = ["FEATURE_EXECUTION_EDGE", "FEATURE_EXECUTION_CURRENT_SOURCE_PAPER",
      "FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_DNSE", "FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX",
      "FEATURE_EXECUTION_CURRENT_SOURCE_LIVE", "FEATURE_EXECUTION_DURABLE_MIRROR",
      "FEATURE_EXECUTION_DURABLE_MIRROR_READS", "FEATURE_EXECUTION_REALTIME_SSE",
      "FEATURE_EXECUTION_ANALYTICS_QUERY", "FEATURE_EXECUTION_SHADOW_QUERY",
      "FEATURE_EXECUTION_PAPER_WORKBENCH_SHADOW", "FEATURE_EXECUTION_MARKET_CONTEXT",
      "FEATURE_EXECUTION_PUBLIC_MARKET_CANDLES", "FEATURE_EXECUTION_COMMAND_RELAY", "FEATURE_EXECUTION_LOCAL_R0_TASKS"] as const;
    if (forbidden.some(key => config[key] === "true")) throw new Error("UDB_RETAINED_REVIEW_FORBIDS_SOURCE_STREAM_AND_MUTATION");
    if (config.EXECUTION_EDGE_PAPER_PROFILE_ID !== "PAPER_BINANCE_USDM" ||
      config.EXECUTION_EDGE_SANDBOX_PROFILE_ID !== "SANDBOX_BINANCE_USDM" ||
      config.EXECUTION_EDGE_LIVE_PROFILE_ID !== "LIVE_BINANCE_USDM") throw new Error("UDB_RETAINED_REVIEW_PROFILE_MISMATCH");
  }
  if (config.FEATURE_EXECUTION_LOCAL_R0_TASKS === "true") {
    const missing = [
      ["EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID", config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID],
      ["EXECUTION_EDGE_PAPER_PROFILE_ID", config.EXECUTION_EDGE_PAPER_PROFILE_ID],
      ["EXECUTION_EDGE_SANDBOX_PROFILE_ID", config.EXECUTION_EDGE_SANDBOX_PROFILE_ID],
      ["EXECUTION_EDGE_LIVE_PROFILE_ID", config.EXECUTION_EDGE_LIVE_PROFILE_ID],
    ].filter(([, value]) => value === undefined).map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(`local R0 tasks require: ${missing.join(", ")}`);
    }
  }
  const currentSourceProfiles = [
    {
      environment: "paper",
      keyPrefix: "PAPER",
      feature: config.FEATURE_EXECUTION_CURRENT_SOURCE_PAPER,
      origin: config.EXECUTION_EDGE_PAPER_ORIGIN,
      profileId: config.EXECUTION_EDGE_PAPER_PROFILE_ID,
      audience: config.EXECUTION_EDGE_PAPER_AUDIENCE,
      expectedProfileId: "PAPER_BINANCE_USDM",
      expectedAudience: "portal-execution-edge-paper",
    },
    {
      environment: "paper",
      keyPrefix: "PAPER_DNSE",
      feature: config.FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_DNSE,
      origin: config.EXECUTION_EDGE_PAPER_DNSE_ORIGIN,
      profileId: config.EXECUTION_EDGE_PAPER_DNSE_PROFILE_ID,
      audience: config.EXECUTION_EDGE_PAPER_DNSE_AUDIENCE,
      expectedProfileId: "PAPER_DNSE_VNM",
      expectedAudience: "portal-execution-edge-paper-dnse",
    },
    {
      environment: "paper",
      keyPrefix: "PAPER_OKX",
      feature: config.FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX,
      origin: config.EXECUTION_EDGE_PAPER_OKX_ORIGIN,
      profileId: config.EXECUTION_EDGE_PAPER_OKX_PROFILE_ID,
      audience: config.EXECUTION_EDGE_PAPER_OKX_AUDIENCE,
      expectedProfileId: "PAPER_OKX_SWAP",
      expectedAudience: "portal-execution-edge-paper-okx",
    },
    {
      environment: "sandbox",
      keyPrefix: "SANDBOX",
      feature: config.FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX,
      origin: config.EXECUTION_EDGE_SANDBOX_ORIGIN,
      profileId: config.EXECUTION_EDGE_SANDBOX_PROFILE_ID,
      audience: config.EXECUTION_EDGE_SANDBOX_AUDIENCE,
      expectedProfileId: "SANDBOX_BINANCE_USDM",
      expectedAudience: "portal-execution-edge-sandbox",
    },
    {
      environment: "sandbox",
      keyPrefix: "SANDBOX_OKX",
      feature: config.FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX_OKX,
      origin: config.EXECUTION_EDGE_SANDBOX_OKX_ORIGIN,
      profileId: config.EXECUTION_EDGE_SANDBOX_OKX_PROFILE_ID,
      audience: config.EXECUTION_EDGE_SANDBOX_OKX_AUDIENCE,
      expectedProfileId: "SANDBOX_OKX_SWAP",
      expectedAudience: "portal-execution-edge-sandbox-okx",
    },
    {
      environment: "live",
      keyPrefix: "LIVE",
      feature: config.FEATURE_EXECUTION_CURRENT_SOURCE_LIVE,
      origin: config.EXECUTION_EDGE_LIVE_ORIGIN,
      profileId: config.EXECUTION_EDGE_LIVE_PROFILE_ID,
      audience: config.EXECUTION_EDGE_LIVE_AUDIENCE,
      expectedProfileId: "LIVE_BINANCE_USDM",
      expectedAudience: "portal-execution-edge-live",
    },
    {
      environment: "live",
      keyPrefix: "LIVE_OKX",
      feature: config.FEATURE_EXECUTION_CURRENT_SOURCE_LIVE_OKX,
      origin: config.EXECUTION_EDGE_LIVE_OKX_ORIGIN,
      profileId: config.EXECUTION_EDGE_LIVE_OKX_PROFILE_ID,
      audience: config.EXECUTION_EDGE_LIVE_OKX_AUDIENCE,
      expectedProfileId: "LIVE_OKX_SWAP",
      expectedAudience: "portal-execution-edge-live-okx",
    },
  ] as const;
  for (const profile of currentSourceProfiles) {
    if (profile.feature !== "true") continue;
    if (config.FEATURE_EXECUTION_EDGE !== "true") {
      throw new Error(
        `current-source ${profile.environment} delivery requires FEATURE_EXECUTION_EDGE=true`,
      );
    }
    const missing = [
      ["EXECUTION_EDGE_CA_FILE", config.EXECUTION_EDGE_CA_FILE],
      ["EXECUTION_EDGE_CLIENT_CERT_FILE", config.EXECUTION_EDGE_CLIENT_CERT_FILE],
      ["EXECUTION_EDGE_CLIENT_KEY_FILE", config.EXECUTION_EDGE_CLIENT_KEY_FILE],
      [`EXECUTION_EDGE_${profile.keyPrefix}_ORIGIN`, profile.origin],
      [`EXECUTION_EDGE_${profile.keyPrefix}_PROFILE_ID`, profile.profileId],
      [`EXECUTION_EDGE_${profile.keyPrefix}_AUDIENCE`, profile.audience],
    ].filter(([, value]) => value === undefined).map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(
        `current-source ${profile.environment} delivery requires: ${missing.join(", ")}`,
      );
    }
    if (new URL(profile.origin!).protocol !== "https:") {
      throw new Error(`current-source ${profile.environment} origin must use HTTPS`);
    }
    if (
      profile.profileId !== profile.expectedProfileId ||
      profile.audience !== profile.expectedAudience
    ) {
      throw new Error(
        `current-source ${profile.environment} profile and audience must match the N13B pins`,
      );
    }
  }
  if (config.FEATURE_EXECUTION_MARKET_CONTEXT === "true") {
    if (config.FEATURE_EXECUTION_EDGE !== "true") {
      throw new Error("FEATURE_EXECUTION_MARKET_CONTEXT=true requires FEATURE_EXECUTION_EDGE=true");
    }
    if (!currentSourceProfiles.some((profile) => profile.feature === "true")) {
      throw new Error("FEATURE_EXECUTION_MARKET_CONTEXT=true requires at least one current-source profile");
    }
  }
  if (config.FEATURE_EXECUTION_DEFAULT_WORKSPACE_GRANTS === "true" && !config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID) {
    throw new Error("FEATURE_EXECUTION_DEFAULT_WORKSPACE_GRANTS=true requires EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID");
  }
  if (config.EXECUTION_PROJECTION_LAG_STALE_SECONDS <= config.EXECUTION_PROJECTION_LAG_LAGGING_SECONDS) {
    throw new Error("EXECUTION_PROJECTION_LAG_STALE_SECONDS must exceed EXECUTION_PROJECTION_LAG_LAGGING_SECONDS");
  }
  if (config.FEATURE_EXECUTION_LOCAL_PROJECTION === "true") {
    if (config.EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID === undefined) {
      throw new Error(
        "FEATURE_EXECUTION_LOCAL_PROJECTION=true requires EXECUTION_LOCAL_PROJECTION_WORKSPACE_ID",
      );
    }
    if (config.EXECUTION_READ_PROFILE !== "retained_review_v1" && !currentSourceProfiles.some((profile) => profile.feature === "true")) {
      throw new Error("local execution projection requires at least one current-source profile");
    }
    if (
      config.EXECUTION_LOCAL_PROJECTION_LEASE_TTL_MS <=
      config.EXECUTION_LOCAL_PROJECTION_POLL_INTERVAL_MS
    ) {
      throw new Error("local execution projection lease must exceed its poll interval");
    }
  }
  if (
    config.FEATURE_EXECUTION_DURABLE_MIRROR === "true" &&
    config.FEATURE_EXECUTION_LOCAL_PROJECTION !== "true"
  ) {
    throw new Error("FEATURE_EXECUTION_DURABLE_MIRROR=true requires FEATURE_EXECUTION_LOCAL_PROJECTION=true");
  }
  if (
    config.FEATURE_EXECUTION_DURABLE_MIRROR_READS === "true" &&
    config.FEATURE_EXECUTION_DURABLE_MIRROR !== "true"
  ) {
    throw new Error("FEATURE_EXECUTION_DURABLE_MIRROR_READS=true requires FEATURE_EXECUTION_DURABLE_MIRROR=true");
  }
  if (
    config.FEATURE_EXECUTION_REALTIME_SSE === "true" ||
    config.FEATURE_EXECUTION_ANALYTICS_QUERY === "true" ||
    config.FEATURE_EXECUTION_SHADOW_QUERY === "true"
  ) {
    if (config.FEATURE_EXECUTION_EDGE !== "true") {
      throw new Error("execution edge delivery requires FEATURE_EXECUTION_EDGE=true");
    }
    const missing = [
      "EXECUTION_EDGE_CA_FILE",
      "EXECUTION_EDGE_CLIENT_CERT_FILE",
      "EXECUTION_EDGE_CLIENT_KEY_FILE",
    ].filter((key) => config[key as keyof ControlApiConfig] === undefined);
    if (missing.length > 0) {
      throw new Error(`execution edge mTLS requires: ${missing.join(", ")}`);
    }
    if (new URL(config.EXECUTION_EDGE_ORIGIN).protocol !== "https:") {
      throw new Error("execution edge origin must use HTTPS");
    }
  }
  if (
    config.FEATURE_EXECUTION_PAPER_WORKBENCH_SHADOW === "true" &&
    config.FEATURE_EXECUTION_SHADOW_QUERY !== "true"
  ) {
    throw new Error(
      "FEATURE_EXECUTION_PAPER_WORKBENCH_SHADOW=true requires FEATURE_EXECUTION_SHADOW_QUERY=true",
    );
  }
  if (
    config.FEATURE_EXECUTION_REALTIME_SSE === "true" &&
    config.EXECUTION_REALTIME_AUTHORITY_MODE === "legacy_shadow" &&
    (config.FEATURE_EXECUTION_SHADOW_QUERY !== "true" ||
      config.FEATURE_EXECUTION_PAPER_WORKBENCH_SHADOW !== "true")
  ) {
    throw new Error(
      "FEATURE_EXECUTION_REALTIME_SSE=true requires FEATURE_EXECUTION_SHADOW_QUERY=true and FEATURE_EXECUTION_PAPER_WORKBENCH_SHADOW=true",
    );
  }
  if (
    config.FEATURE_EXECUTION_REALTIME_SSE === "true" &&
    config.EXECUTION_REALTIME_AUTHORITY_MODE === "manager_projection" &&
    (config.FEATURE_EXECUTION_ANALYTICS_QUERY !== "true" ||
      config.EXECUTION_EDGE_MANAGER_V2_PROFILE_ID === undefined)
  ) {
    throw new Error(
      "manager-projection realtime requires analytics Query and a Manager-v2 profile binding",
    );
  }
  if (
    config.FEATURE_EXECUTION_REALTIME_SSE === "true" &&
    config.EXECUTION_REALTIME_AUTHORITY_MODE === "manager_projection" &&
    config.EXECUTION_EDGE_MANAGER_V2_PROFILE_ID !== undefined &&
    !config.EXECUTION_EDGE_MANAGER_V2_PROFILE_ID.startsWith(
      `${config.EXECUTION_EDGE_ENVIRONMENT.toUpperCase()}_`,
    )
  ) {
    throw new Error("manager-projection realtime profile must match the edge environment");
  }
  if (
    config.FEATURE_EXECUTION_ANALYTICS_QUERY === "true" &&
    config.EXECUTION_EDGE_MANAGER_V2_PROFILE_ID === undefined
  ) {
    throw new Error("manager-projection analytics requires an exact Manager-v2 profile binding");
  }
  if (
    config.FEATURE_EXECUTION_ANALYTICS_QUERY === "true" &&
    config.EXECUTION_EDGE_PROJECTION_WORKSPACE_ID === undefined
  ) {
    throw new Error("manager-projection analytics requires an exact projection workspace binding");
  }
  if (
    config.FEATURE_EXECUTION_ANALYTICS_QUERY === "true" &&
    config.EXECUTION_EDGE_MANAGER_V2_PROFILE_ID !== undefined &&
    !config.EXECUTION_EDGE_MANAGER_V2_PROFILE_ID.startsWith(
      `${config.EXECUTION_EDGE_ENVIRONMENT.toUpperCase()}_`,
    )
  ) {
    throw new Error("manager-projection analytics profile must match the edge environment");
  }
  return config;
}

export function querySigningKeys(config: ControlApiConfig): Record<string, string> {
  return parseSigningKeys(
    config.QUERY_CURSOR_KEYS_JSON,
    config.QUERY_CURSOR_ACTIVE_KEY_ID,
    "QUERY_CURSOR_KEYS_JSON",
  );
}

export function governanceApplySigningKeys(config: ControlApiConfig): Record<string, string> {
  return parseSigningKeys(
    config.GOVERNANCE_APPLY_KEYS_JSON,
    config.GOVERNANCE_APPLY_ACTIVE_KEY_ID,
    "GOVERNANCE_APPLY_KEYS_JSON",
  );
}
