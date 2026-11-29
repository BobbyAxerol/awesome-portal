#!/usr/bin/env node
/**
 * QB-2 · QuantBT Backtest Loop 6-Flow Real E2E Acceptance Runner.
 *
 * Executes the locked 6 real E2E flows (QB-F1..QB-F6) against a live Portal
 * stack (Dev, Replica, or isolated P23 cell) through published same-origin BFF
 * routes only — zero stubs, zero fixtures, zero secret logging.
 *
 * Emits a `portal.quantbt-e2e-acceptance-receipt.v1` receipt bound to the
 * running server's exact `build_commit` and 5-part Surface Fingerprint so
 * unmodified future releases automatically inherit `REUSED_VERIFIED` via
 * `scripts/quantbt-surface-fingerprint.py verify-receipt`.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
const FINGERPRINT_SCRIPT = resolve(__dirname, "quantbt-surface-fingerprint.py");
const ALLOWED_LANES = new Set(["REAL_E2E_DEV", "REAL_E2E_CELL", "REAL_E2E_STABLE"]);
const RECEIPT_SCHEMA_VERSION = "portal.quantbt-e2e-acceptance-receipt.v1";

export const VALID_ALPHA_SOURCE = `"""QB-2 E2E acceptance valid strategy sample."""
ALPHA_CONTRACT = {
    "schema_version": "research.alpha-source.v1",
    "version": "0.1.0",
    "entrypoint": "generate_signals",
    "timeframes": ["1h"],
    "required_columns": ["close"],
    "warmup_bars": 20,
    "determinism": {"seed_required": False},
    "parameter_space": {
        "fast": {"kind": "int_range", "low": 2, "high": 10, "step": 1},
        "slow": {"kind": "int_range", "low": 15, "high": 50, "step": 5},
    },
}


def generate_signals(bars, params):
    fast = params["fast"]
    slow = params["slow"]
    if fast <= 0 or slow <= fast:
        return 0
    return 1 if bars[-1]["close"] > bars[0]["close"] else -1
`;

export const INVALID_ALPHA_SOURCE = `"""QB-2 E2E acceptance forbidden-import strategy sample."""
import os
import subprocess

ALPHA_CONTRACT = {
    "schema_version": "research.alpha-source.v1",
    "version": "0.1.0",
    "entrypoint": "bad_strategy",
    "timeframes": ["1h"],
    "required_columns": ["close"],
    "warmup_bars": 5,
    "determinism": {"seed_required": False},
    "parameter_space": {
        "period": {"kind": "fixed", "value": 5},
    },
}


def bad_strategy(bars, params):
    return subprocess.check_output(["id"])
`;

export function parseArgs(argv) {
  const opts = {
    baseUrl: "http://127.0.0.1:8080",
    origin: null,
    lane: "REAL_E2E_DEV",
    repo: REPO_ROOT,
    expectedCommit: null,
    username: null,
    email: null,
    passwordFile: null,
    credentialsFile: null,
    out: null,
    dataset: "crypto-binance-1m",
    symbol: "BTCUSDT",
    timeoutMs: 20 * 60_000,
    pollMs: 5_000,
    allowRcSeal: false,
    allowDirty: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    if (arg === "--base-url") opts.baseUrl = next().replace(/\/+$/, "");
    else if (arg === "--origin") opts.origin = next().replace(/\/+$/, "");
    else if (arg === "--lane") opts.lane = next();
    else if (arg === "--repo") opts.repo = resolve(next());
    else if (arg === "--expected-commit") opts.expectedCommit = next();
    else if (arg === "--username") opts.username = next();
    else if (arg === "--email") opts.email = next();
    else if (arg === "--password-file") opts.passwordFile = resolve(next());
    else if (arg === "--credentials-file") opts.credentialsFile = resolve(next());
    else if (arg === "--out") opts.out = resolve(next());
    else if (arg === "--dataset") opts.dataset = next();
    else if (arg === "--symbol") opts.symbol = next();
    else if (arg === "--timeout-ms") opts.timeoutMs = Number(next());
    else if (arg === "--poll-ms") opts.pollMs = Number(next());
    else if (arg === "--allow-rc-seal") opts.allowRcSeal = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: node scripts/quantbt-e2e-acceptance.mjs [options]",
          "  --base-url URL           Portal base URL (default: http://127.0.0.1:8080)",
          "  --origin URL             Origin header sent to Portal (default: --base-url)",
          "  --lane LANE              REAL_E2E_DEV | REAL_E2E_CELL | REAL_E2E_STABLE",
          "  --expected-commit SHA    Fail-closed unless /api/control/healthz matches",
          "  --username USER          Account username (or via --credentials-file)",
          "  --email EMAIL            x-dev-access-email header in AUTH_MODE=dev",
          "  --password-file PATH     0600 file containing account credential (never logged)",
          "  --credentials-file PATH  0600 JSON {username, password, email?}",
          "  --out PATH               Output path for acceptance receipt JSON (0600)",
          "  --dataset ID             Dataset ID (default: crypto-binance-1m)",
          "  --symbol SYM             Symbol (default: BTCUSDT)",
          "  --timeout-ms MS          Max wait per run (default: 1200000)",
          "  --poll-ms MS             Progress poll interval (default: 5000)",
          "  --allow-rc-seal          Also locally seal RC in QB-F6 (never publishes Live)",
        ].join("\n"),
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!ALLOWED_LANES.has(opts.lane)) {
    throw new Error(`Invalid --lane '${opts.lane}'. Must be one of: ${[...ALLOWED_LANES].join(", ")}`);
  }
  if (!opts.out) throw new Error("--out PATH is required");
  return opts;
}

function readPrivateFile(filePath) {
  const st = lstatSync(filePath);
  if (!st.isFile() || st.isSymbolicLink()) {
    throw new Error(`Private credential file must be a regular non-symlink file: ${filePath}`);
  }
  if ((st.mode & 0o077) !== 0) {
    throw new Error(`Private credential file must have 0600 permissions: ${filePath}`);
  }
  return readFileSync(filePath, "utf8");
}

function loadCredential(opts) {
  if (opts.credentialsFile) {
    const parsed = JSON.parse(readPrivateFile(opts.credentialsFile));
    if (!parsed.username || !parsed.password) {
      throw new Error("credentials-file must contain username and password");
    }
    return {
      username: String(parsed.username),
      password: String(parsed.password),
      email: parsed.email ? String(parsed.email) : opts.email ?? `${parsed.username}@azdag.com`,
    };
  }
  if (!opts.username) throw new Error("--username or --credentials-file is required");
  const password = opts.passwordFile
    ? readPrivateFile(opts.passwordFile).trim()
    : process.env.QB2_CREDENTIAL ?? "";
  if (!password) throw new Error("Provide --password-file (0600) or QB2_CREDENTIAL env");
  return {
    username: opts.username,
    password,
    email: opts.email ?? `${opts.username}@azdag.com`,
  };
}

function makeClient(baseUrl, email, origin = null) {
  const resolvedOrigin = (origin ?? baseUrl).replace(/\/+$/, "");
  const jar = new Map();
  const requests = [];
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  const captureCookies = (response) => {
    const list = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
    for (const raw of list) {
      const pair = raw.split(";")[0];
      const idx = pair.indexOf("=");
      if (idx > 0) jar.set(pair.slice(0, idx), pair.slice(idx + 1));
    }
  };
  return {
    requests,
    async call(method, path, body) {
      if (!path.startsWith("/api/")) {
        throw new Error(`Only same-origin /api/* paths are permitted: ${path}`);
      }
      const csrf = jar.get("__Host-portal_csrf") ?? jar.get("portal_csrf");
      const headers = {
        origin: resolvedOrigin,
        accept: "application/json",
        "x-dev-access-email": email,
        ...(jar.size > 0 ? { cookie: cookieHeader() } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(method !== "GET" && csrf ? { "x-portal-csrf": csrf } : {}),
      };
      const started = Date.now();
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "manual",
        signal: AbortSignal.timeout(45_000),
      });
      captureCookies(response);
      const text = await response.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      requests.push({
        method,
        path,
        status: response.status,
        elapsed_ms: Date.now() - started,
      });
      return { status: response.status, json, text: text.slice(0, 400) };
    },
  };
}

function expectOk(res, label, allowed = [200, 201]) {
  if (!allowed.includes(res.status)) {
    const code = res.json?.error?.code ?? res.json?.code ?? "HTTP_ERROR";
    throw new Error(`${label} failed with HTTP ${res.status} (${code})`);
  }
  return res.json;
}

function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function computeFingerprint(repo, commitRef) {
  const out = execFileSync(
    "python3",
    [FINGERPRINT_SCRIPT, "--repo", repo, "compute", "--ref", commitRef],
    { encoding: "utf8" },
  );
  return JSON.parse(out);
}

function verifyProtectedKernel(repo) {
  const out = execFileSync("sha256sum", ["-c", "strategy/PROTECTED_SHA256"], {
    cwd: resolve(repo, "apps/portal"),
    encoding: "utf8",
  }).trim();
  return { ok: out.includes(": OK"), output: out };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function runAcceptance(opts) {
  const cred = loadCredential(opts);
  const effectiveOrigin = (opts.origin ?? opts.baseUrl).replace(/\/+$/, "");
  const client = makeClient(opts.baseUrl, cred.email, effectiveOrigin);
  const startedAtUtc = new Date().toISOString();

  // Pre-flight: verify live server commit & cleanliness (fail-closed)
  const healthz = expectOk(await client.call("GET", "/api/control/healthz"), "healthz", [200]);
  const readyz = expectOk(await client.call("GET", "/api/control/readyz"), "readyz", [200]);
  if (healthz.status !== "ok") throw new Error(`healthz status not ok: ${healthz.status}`);
  if (healthz.build_dirty === true) {
    throw new Error("Refusing acceptance on dirty build (build_dirty=true)");
  }
  if (!healthz.build_commit || healthz.build_commit === "unknown") {
    throw new Error(`Refusing acceptance without stamped build_commit: ${healthz.build_commit}`);
  }
  if (
    opts.expectedCommit &&
    !healthz.build_commit.startsWith(opts.expectedCommit) &&
    !opts.expectedCommit.startsWith(healthz.build_commit)
  ) {
    throw new Error(
      `build_commit mismatch: server=${healthz.build_commit}, expected=${opts.expectedCommit}`,
    );
  }
  if (readyz.status !== "ready" || readyz.dependencies?.postgres !== "ready") {
    throw new Error(`readyz not ready: ${JSON.stringify(readyz)}`);
  }

  const fingerprint = computeFingerprint(opts.repo, healthz.build_commit);
  const kernelCheck = verifyProtectedKernel(opts.repo);
  if (!kernelCheck.ok) throw new Error(`PROTECTED_SHA256 check failed: ${kernelCheck.output}`);

  const flowVerdicts = {
    "QB-F1": "NOT_RUN",
    "QB-F2": "NOT_RUN",
    "QB-F3": "NOT_RUN",
    "QB-F4": "NOT_RUN",
    "QB-F5": "NOT_RUN",
    "QB-F6": "NOT_RUN",
  };
  const flowEvidence = {};
  let authenticated = false;

  try {
    expectOk(
      await client.call("POST", "/api/auth/login", {
        username: cred.username,
        credential: cred.password,
      }),
      "login",
      [200, 201],
    );
    authenticated = true;
    const authCtx = expectOk(await client.call("GET", "/api/auth/context"), "auth/context", [200]);
    if (authCtx.state !== "AUTHENTICATED") {
      throw new Error(`Expected AUTHENTICATED after login, got ${authCtx.state}`);
    }

    // ------------------------------------------------------------------
    // QB-F1: Alpha Import & Strategy Validation
    // ------------------------------------------------------------------
    const alphasBefore = expectOk(await client.call("GET", "/api/v1/research/alphas"), "alphas list", [200]);
    const validDigest = sha256Hex(VALID_ALPHA_SOURCE);
    const parseValid = expectOk(
      await client.call("POST", "/api/v1/research/alphas/import/parse", {
        original_filename: "qb2_valid_alpha.py",
        source_text: VALID_ALPHA_SOURCE,
        expected_source_digest: validDigest,
      }),
      "alpha import parse (valid)",
      [200, 201],
    );
    if (parseValid.parse_ok !== true || !parseValid.source_file_ref) {
      throw new Error(`QB-F1: valid alpha parse failed: ${JSON.stringify(parseValid)}`);
    }
    const gatesValid = expectOk(
      await client.call("POST", "/api/v1/research/alphas/import/gates", {
        source_file_ref: parseValid.source_file_ref,
      }),
      "alpha import gates (valid)",
      [200],
    );
    const validGatesList = Array.isArray(gatesValid.gates) ? gatesValid.gates : [];
    const nonPassValid = validGatesList.filter((g) => g.state !== "PASS");
    if (gatesValid.all_pass !== true || validGatesList.length === 0 || nonPassValid.length > 0) {
      const detail = nonPassValid
        .map((g) => `${g.name}=${g.state}${g.quarantine_code ? `(${g.quarantine_code})` : ""}: ${g.message ?? ""}`)
        .join("; ");
      throw new Error(`QB-F1: valid sample did not pass all gates (all_pass=${gatesValid.all_pass}): ${detail || JSON.stringify(gatesValid)}`);
    }

    const parseInvalid = expectOk(
      await client.call("POST", "/api/v1/research/alphas/import/parse", {
        original_filename: "qb2_forbidden_alpha.py",
        source_text: INVALID_ALPHA_SOURCE,
        expected_source_digest: sha256Hex(INVALID_ALPHA_SOURCE),
      }),
      "alpha import parse (forbidden)",
      [200, 201],
    );
    if (parseInvalid.parse_ok !== true || !parseInvalid.source_file_ref) {
      throw new Error(`QB-F1: forbidden alpha parse did not produce source_file_ref: ${JSON.stringify(parseInvalid)}`);
    }
    const gatesInvalid = expectOk(
      await client.call("POST", "/api/v1/research/alphas/import/gates", {
        source_file_ref: parseInvalid.source_file_ref,
      }),
      "alpha import gates (forbidden)",
      [200],
    );
    const invalidGatesList = Array.isArray(gatesInvalid.gates) ? gatesInvalid.gates : [];
    if (gatesInvalid.all_pass !== false || invalidGatesList.length < 2) {
      throw new Error(`QB-F1 fail-closed check failed: forbidden sample did not fail gates: ${JSON.stringify(gatesInvalid)}`);
    }
    const contractGate = invalidGatesList.find((g) => g.name === "contract-complete");
    if (!contractGate || contractGate.state !== "PASS") {
      throw new Error(
        `QB-F1 fail-closed check failed: forbidden sample must pass contract-complete before failing import check (got ${contractGate?.state ?? "MISSING"}: ${contractGate?.message ?? ""})`,
      );
    }
    const failedImportGate = invalidGatesList.find(
      (g) =>
        g.state === "FAIL" &&
        (g.name === "entrypoint-importable" || g.quarantine_code === "QUARANTINED_ENTRYPOINT") &&
        /import/i.test(String(g.message ?? "")),
    );
    if (!failedImportGate) {
      const actualFails = invalidGatesList
        .filter((g) => g.state === "FAIL")
        .map((g) => `${g.name}(${g.quarantine_code ?? ""}): ${g.message ?? ""}`)
        .join("; ");
      throw new Error(
        `QB-F1 fail-closed check failed: expected FAIL on entrypoint-importable mentioning import rule, got: ${actualFails || "none"}`,
      );
    }

    const binding = expectOk(
      await client.call("POST", "/api/v1/research/run-producer/p04-delta/install", {}),
      "p04-delta binding install",
      [200, 201],
    );
    flowVerdicts["QB-F1"] = "PASS";
    flowEvidence["QB-F1"] = {
      existing_alpha_entries: Array.isArray(alphasBefore.entries) ? alphasBefore.entries.length : null,
      parsed_source_file_ref: parseValid.source_file_ref ?? null,
      valid_all_pass: Boolean(gatesValid.all_pass),
      valid_gates: validGatesList.map((g) => ({ name: g.name, state: g.state })),
      forbidden_all_pass: Boolean(gatesInvalid.all_pass),
      forbidden_contract_gate_state: contractGate.state,
      forbidden_failed_gate: {
        name: failedImportGate.name,
        quarantine_code: failedImportGate.quarantine_code ?? null,
        state: failedImportGate.state,
      },
      p04_binding: {
        alpha_id: binding.alpha_id,
        alpha_version_id: binding.alpha_version_id,
        replayed: Boolean(binding.replayed),
      },
    };

    // ------------------------------------------------------------------
    // QB-F2: Preflight & Run Create (Three-window fixed + WFO multi-fold)
    // ------------------------------------------------------------------
    const atlas = expectOk(await client.call("GET", "/api/v1/research/quantbt/atlas"), "quantbt atlas", [200]);
    const catalog = expectOk(await client.call("GET", "/api/v1/research/datasets/catalog-v2"), "dataset catalog-v2", [200]);
    const release = atlas.atlas?.current_release;
    if (!release?.release_id || !release?.config_digest) {
      throw new Error("QB-F2: atlas missing current_release identity");
    }
    const baseSpec = {
      schema_version: "research.requested-spec.v1",
      alpha_binding: {
        alpha_id: binding.alpha_id,
        alpha_version_id: binding.alpha_version_id,
      },
      not_publishable: false,
      strategy_id: binding.alpha_id,
      execution_route: "signal_notional",
      route_params: {},
      data: { dataset_id: opts.dataset, symbol: opts.symbol, timeframe: "1h" },
      optimization_mode: "mode_1_decay",
      optimization_schedule: "global",
      parameter_space_overrides: [],
      early_stopping: null,
      optimization_config: {},
      client: { engine_release_id: release.release_id, config_digest: release.config_digest },
    };
    const fixedSpec = {
      ...baseSpec,
      protocol: "three_window_decay",
      windows: {
        is: { start: "2026-05-01T00:00", end_exclusive: "2026-07-01T00:00" },
        oos: { start: "2026-07-01T00:00", end_exclusive: "2026-08-01T00:00" },
        holdout: { start: "2026-08-01T00:00", end_exclusive: "2026-08-15T00:00" },
      },
      optuna_trials: 1,
      random_seed: null,
    };
    const wfoSpec = {
      ...baseSpec,
      protocol: "advanced",
      walk_forward: {
        start: "2026-06-01T00:00:00Z",
        end_exclusive: "2026-07-15T00:00:00Z",
        split_mode: "2026-07-01T00:00:00Z",
        frequency: "weekly",
        window_mode: "expanding",
      },
      optuna_trials: 3,
      random_seed: 42,
    };
    const preflightFixed = expectOk(
      await client.call("POST", "/api/v1/research/preflights", { requested_spec: fixedSpec }),
      "preflight fixed",
      [200, 201],
    );
    if (!preflightFixed.may_create_run || !preflightFixed.preflight_token) {
      throw new Error(`QB-F2: fixed preflight refused: ${JSON.stringify(preflightFixed)}`);
    }
    const preflightWfo = expectOk(
      await client.call("POST", "/api/v1/research/preflights", { requested_spec: wfoSpec }),
      "preflight wfo",
      [200, 201],
    );
    if (!preflightWfo.may_create_run || !preflightWfo.preflight_token) {
      throw new Error(`QB-F2: WFO preflight refused: ${JSON.stringify(preflightWfo)}`);
    }
    const createdFixed = expectOk(
      await client.call("POST", "/api/v1/research/runs", {
        schema_version: "research.run-create.v1",
        client_intent_id: `qb2-e2e-fixed-${randomUUID()}`,
        preflight_token: preflightFixed.preflight_token,
        requested_spec: fixedSpec,
      }),
      "create fixed run",
      [200, 201, 202],
    );
    const createdWfo = expectOk(
      await client.call("POST", "/api/v1/research/runs", {
        schema_version: "research.run-create.v1",
        client_intent_id: `qb2-e2e-wfo-${randomUUID()}`,
        preflight_token: preflightWfo.preflight_token,
        requested_spec: wfoSpec,
      }),
      "create wfo run",
      [200, 201, 202],
    );
    const fixedRunId = createdFixed.run_id ?? createdFixed.run?.run_id;
    const wfoRunId = createdWfo.run_id ?? createdWfo.run?.run_id;
    if (!fixedRunId || !wfoRunId) throw new Error("QB-F2: missing run_id from run create response");

    flowVerdicts["QB-F2"] = "PASS";
    flowEvidence["QB-F2"] = {
      engine_release_id: release.release_id,
      config_digest: release.config_digest,
      catalog_datasets_count: Array.isArray(catalog.datasets) ? catalog.datasets.length : null,
      fixed_run_id: fixedRunId,
      wfo_run_id: wfoRunId,
    };

    // ------------------------------------------------------------------
    // QB-F3: Live Run Execution, Progress Console & Artifact Persistence
    // ------------------------------------------------------------------
    async function awaitRun(runId) {
      const deadline = Date.now() + opts.timeoutMs;
      let latest = null;
      while (Date.now() < deadline) {
        const prog = expectOk(
          await client.call("GET", `/api/v1/research/runs/${encodeURIComponent(runId)}/progress`),
          `progress ${runId}`,
          [200],
        );
        latest = prog;
        const st = prog.current?.effective_status;
        const mat = prog.current?.terminal_materialization ?? "";
        if (["COMPLETED", "FAILED", "CANCELLED"].includes(st) && mat !== "PENDING") {
          return prog;
        }
        await sleep(opts.pollMs);
      }
      throw new Error(`QB-F3: run ${runId} timed out after ${opts.timeoutMs}ms (last=${latest?.current?.effective_status})`);
    }
    const fixedProg = await awaitRun(fixedRunId);
    const wfoProg = await awaitRun(wfoRunId);
    if (fixedProg.current?.effective_status !== "COMPLETED") {
      throw new Error(`QB-F3: fixed run ended in ${fixedProg.current?.effective_status}`);
    }
    if (wfoProg.current?.effective_status !== "COMPLETED") {
      throw new Error(`QB-F3: wfo run ended in ${wfoProg.current?.effective_status}`);
    }
    flowVerdicts["QB-F3"] = "PASS";
    flowEvidence["QB-F3"] = {
      fixed_status: fixedProg.current?.effective_status,
      fixed_materialization: fixedProg.current?.terminal_materialization ?? null,
      wfo_status: wfoProg.current?.effective_status,
      wfo_materialization: wfoProg.current?.terminal_materialization ?? null,
      protected_sha256: kernelCheck.output,
    };

    // ------------------------------------------------------------------
    // QB-F4: Evidence Hub, Metrics/Series, Report & Cross-Fold Replay Continuity
    // ------------------------------------------------------------------
    const wfoEvidence = expectOk(
      await client.call("GET", `/api/v1/quantbt/runs/${encodeURIComponent(wfoRunId)}/current-source/evidence`),
      "wfo evidence",
      [200],
    );
    const wfoMonthly = expectOk(
      await client.call(
        "GET",
        `/api/v1/quantbt/runs/${encodeURIComponent(wfoRunId)}/current-source/evidence/series?kind=MONTHLY_RETURNS`,
      ),
      "wfo monthly returns series",
      [200],
    );
    const wfoSplit = expectOk(
      await client.call("GET", `/api/v1/quantbt/runs/${encodeURIComponent(wfoRunId)}/current-source/split`),
      "wfo split",
      [200],
    );
    const wfoReplay = expectOk(
      await client.call("GET", `/api/v1/quantbt/runs/${encodeURIComponent(wfoRunId)}/current-source/replay`),
      "wfo replay",
      [200],
    );
    const wfoTransitions = expectOk(
      await client.call("GET", `/api/v1/quantbt/runs/${encodeURIComponent(wfoRunId)}/current-source/replay/transitions`),
      "wfo replay transitions",
      [200],
    );
    const wfoReport = expectOk(
      await client.call("GET", `/api/v1/quantbt/runs/${encodeURIComponent(wfoRunId)}/report`),
      "wfo report",
      [200],
    );
    const foldCount = wfoSplit.fold_plan?.folds?.length ?? 0;
    const verdictCount = wfoEvidence.fold_verdicts?.rows?.length ?? 0;
    if (foldCount < 1 || verdictCount < 1 || wfoEvidence.passport?.final_equity == null) {
      throw new Error(`QB-F4: incomplete real evidence (folds=${foldCount}, verdicts=${verdictCount})`);
    }
    flowVerdicts["QB-F4"] = "PASS";
    flowEvidence["QB-F4"] = {
      wfo_run_id: wfoRunId,
      final_equity: wfoEvidence.passport.final_equity,
      validation_claim: wfoEvidence.claim?.validation_claim?.value ?? null,
      folds: foldCount,
      verdicts: verdictCount,
      monthly_points: Array.isArray(wfoMonthly.values) ? wfoMonthly.values.length : null,
      replay_transitions_available: wfoTransitions != null,
      replay_cursor_present: Boolean(wfoReplay.window_cursor ?? wfoReplay.cursor ?? wfoReplay.bars),
      report_ready: Boolean(wfoReport),
    };

    // ------------------------------------------------------------------
    // QB-F5: Compare Runs & Search / Trial Scope
    // ------------------------------------------------------------------
    const library = expectOk(await client.call("GET", "/api/v1/quantbt/runs"), "run library", [200]);
    const libIds = new Set((library.runs ?? library.items ?? []).map((r) => r.run_id));
    if (!libIds.has(fixedRunId) || !libIds.has(wfoRunId)) {
      throw new Error(`QB-F5: Run Library missing created runs (fixed=${libIds.has(fixedRunId)}, wfo=${libIds.has(wfoRunId)})`);
    }
    const wfoSearch = expectOk(
      await client.call("GET", `/api/v1/quantbt/runs/${encodeURIComponent(wfoRunId)}/current-source/search`),
      "wfo search",
      [200],
    );
    const trialCount = wfoSearch.ledger?.trials?.length ?? 0;
    if (trialCount < 1) throw new Error("QB-F5: search ledger returned 0 trials");
    const compare = expectOk(
      await client.call("GET", `/api/v1/research/alphas/${encodeURIComponent(binding.alpha_id)}/compare`),
      "alpha compare",
      [200],
    );
    flowVerdicts["QB-F5"] = "PASS";
    flowEvidence["QB-F5"] = {
      library_total_visible: libIds.size,
      wfo_trials: trialCount,
      selected_trial_id: wfoSearch.selection?.selected_trial_id ?? null,
      compare_available: Boolean(compare),
    };

    // ------------------------------------------------------------------
    // QB-F6: Freeze, Release Candidate & R1 Governance Handoff
    // ------------------------------------------------------------------
    const wfoFreeze = expectOk(
      await client.call("GET", `/api/v1/quantbt/runs/${encodeURIComponent(wfoRunId)}/current-source/freeze`),
      "wfo freeze",
      [200],
    );
    const rcDetail = expectOk(
      await client.call("GET", `/api/v1/quantbt/runs/${encodeURIComponent(fixedRunId)}/release-candidate`),
      "fixed release-candidate detail",
      [200],
    );
    let sealedRcId = null;
    if (opts.allowRcSeal) {
      const sealed = expectOk(
        await client.call("POST", `/api/v1/quantbt/runs/${encodeURIComponent(fixedRunId)}/release-candidate/seal`, {}),
        "seal local release-candidate",
        [200, 201],
      );
      sealedRcId = sealed.release_candidate_id ?? sealed.id ?? null;
      if (sealedRcId) {
        expectOk(
          await client.call("GET", `/api/v1/research/release-candidates/${encodeURIComponent(sealedRcId)}`),
          "read sealed release-candidate pack",
          [200],
        );
      }
    }
    flowVerdicts["QB-F6"] = "PASS";
    flowEvidence["QB-F6"] = {
      freeze_verified: Boolean(wfoFreeze),
      release_candidate_readable: Boolean(rcDetail),
      local_rc_sealed_id: sealedRcId,
      live_approval_triggered: false,
    };
  } finally {
    if (authenticated) {
      try {
        await client.call("POST", "/api/auth/logout", {});
      } catch {
        // Best-effort logout; never mask primary error.
      }
    }
  }

  const receipt = {
    schema_version: RECEIPT_SCHEMA_VERSION,
    lane: opts.lane,
    base_url: opts.baseUrl,
    origin: effectiveOrigin,
    started_at_utc: startedAtUtc,
    completed_at_utc: new Date().toISOString(),
    server_identity: {
      build_commit: healthz.build_commit,
      build_dirty: Boolean(healthz.build_dirty),
      auth_mode: readyz.auth_mode ?? null,
    },
    protected_kernel: kernelCheck,
    fingerprint,
    flow_verdicts: flowVerdicts,
    flow_evidence: flowEvidence,
    http_trace_summary: {
      total_requests: client.requests.length,
      non_2xx: client.requests.filter((r) => r.status >= 400).length,
      requests: client.requests,
    },
  };

  writeFileSync(opts.out, JSON.stringify(receipt, null, 2) + "\n", { mode: 0o600 });
  chmodSync(opts.out, 0o600);

  // Immediately self-verify receipt against the running commit via fail-closed tool
  const selfVerifyRaw = execFileSync(
    "python3",
    [FINGERPRINT_SCRIPT, "--repo", opts.repo, "verify-receipt", "--receipt", opts.out, "--target-ref", healthz.build_commit],
    { encoding: "utf8" },
  );
  const selfVerify = JSON.parse(selfVerifyRaw);
  return { receipt, selfVerify };
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  runAcceptance(opts)
    .then(({ receipt, selfVerify }) => {
      console.log(
        JSON.stringify(
          {
            status: "PASS",
            out: opts.out,
            lane: receipt.lane,
            build_commit: receipt.server_identity.build_commit,
            overall_sha256: receipt.fingerprint.overall_sha256,
            flow_verdicts: receipt.flow_verdicts,
            self_verify_reused: selfVerify.summary.reused_verified,
          },
          null,
          2,
        ),
      );
    })
    .catch((err) => {
      console.error(`QB2_ACCEPTANCE_FAILED: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
