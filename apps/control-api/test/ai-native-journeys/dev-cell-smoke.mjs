#!/usr/bin/env node
/**
 * S11-C3 (BR-04 / BR-66, A: §7.1) · AI Native dev-cell readiness smoke.
 *
 * Reads `dev-cell.manifest.json` beside this file and prints one typed
 * verdict per prerequisite: READY, MISSING_SERVICE, MISSING_FLAG,
 * MISSING_PERMISSION or NOT_REACHABLE, then the exact blockers of journeys
 * A / B / C. It starts nothing, installs nothing and writes nothing.
 *
 * Modes:
 * - default OFFLINE: flags and settings from the environment (or
 *   `--env-file <path>`), service URLs from configuration only; no socket is
 *   opened, so a declared service is NOT_REACHABLE NETWORK_PROBE_DISABLED
 *   (readiness unproven), the identity and the adapter binding stay
 *   MISSING_PERMISSION (not probed);
 * - `--probe-network`: HTTP GET of each declared health path and a TCP
 *   open / close for PostgreSQL, only towards loopback or the compose service
 *   names the manifest declares; the identity probe sends the operator's
 *   session token to the control-api URL only.
 *
 * Secret values (INTERNAL_PRINCIPAL_SECRET, the session token) are read as
 * presence only and never appear in the report. Exit code: 0 when every
 * prerequisite is READY, 2 otherwise, 64 on a usage error.
 *
 * S11-K2 (A: 7.3f): with `researcher_identity` declared, the report adds a
 * `negatives` section: the researcher (a non-ADMIN member) is probed like
 * the ADMIN identity, and each `negative_rows` GET runs as the researcher
 * and must be refused as declared (PASS), never answered (FAIL), or is
 * NOT_RUN with its reason (offline, researcher not READY, an input or flag
 * missing, or a write row the smoke never issues). A FAIL makes the
 * verdict NOT_READY; NOT_RUN never does.
 *
 * Usage: node dev-cell-smoke.mjs [--env-file <path>] [--manifest <path>] [--probe-network] [--json]
 */

import { existsSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SCHEMA_VERSION = "ai_native.dev_cell_smoke.v1";
export const VERDICTS = Object.freeze(["READY", "MISSING_SERVICE", "MISSING_FLAG", "MISSING_PERMISSION", "NOT_REACHABLE"]);

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_MANIFEST = join(HERE, "dev-cell.manifest.json");
const DEFAULT_REPO_ROOT = resolve(HERE, "../../../..");
const PROBE_TIMEOUT_MS = 3_000;

const answer = (verdict, reason_code = null, extra = {}) => ({ verdict, reason_code, ...extra });

export function loadManifest(path = DEFAULT_MANIFEST) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** KEY=VALUE lines; `#` comments, optional `export`, single or double quotes; malformed lines are skipped. */
export function parseEnvFile(text) {
  const env = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith("'") && value.endsWith("'") && value.length >= 2) || (value.startsWith("\"") && value.endsWith("\"") && value.length >= 2)) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    env[match[1]] = value;
  }
  return env;
}

/** The prerequisites in a stable order: flags, must-stay-off flags, settings, services, identity, binding. */
export function prerequisitesOf(manifest) {
  return [
    ...manifest.flags.research.map((flag) => ({ id: `flag.${flag.name}`, kind: "FLAG", name: flag.name, expect: "true" })),
    ...manifest.flags.ai_native.map((flag) => ({ id: `flag.${flag.name}`, kind: "FLAG", name: flag.name, expect: "true" })),
    ...manifest.flags.must_stay_off.map((flag) => ({ id: `flag.${flag.name}`, kind: "FLAG", name: flag.name, expect: "false" })),
    ...manifest.settings.map((setting) => ({ id: `setting.${setting.name}`, kind: "SETTING", name: setting.name, setting })),
    ...manifest.services.map((service) => ({ id: `service.${service.id}`, kind: "SERVICE", name: service.id, service })),
    { id: manifest.identity.id, kind: "IDENTITY", name: manifest.identity.id },
    { id: manifest.adapter_binding.id, kind: "BINDING", name: manifest.adapter_binding.id },
  ];
}

function flagVerdict(item, env) {
  const value = env[item.name];
  if (item.expect === "false") {
    return value === "true" ? answer("MISSING_FLAG", "MUST_BE_OFF", { observed: "true" }) : answer("READY", null, { observed: value === undefined ? "absent" : String(value) });
  }
  if (value === undefined) return answer("MISSING_FLAG", "FLAG_ABSENT", { observed: "absent" });
  if (value !== "true") return answer("MISSING_FLAG", "FLAG_NOT_TRUE", { observed: String(value) });
  return answer("READY", null, { observed: "true" });
}

function settingVerdict(item, env) {
  const value = env[item.name];
  const present = typeof value === "string" && value.trim() !== "";
  // Presence only: a setting value (a secret or a path) is never copied into the report.
  return present ? answer("READY", null, { observed: "present" }) : answer("MISSING_FLAG", "SETTING_ABSENT", { observed: "absent" });
}

async function guarded(call) {
  try {
    const result = await call();
    if (!result || !VERDICTS.includes(result.verdict)) return answer("NOT_REACHABLE", "PROBE_FAILED");
    return { verdict: result.verdict, reason_code: result.reason_code ?? null };
  } catch {
    return answer("NOT_REACHABLE", "PROBE_FAILED");
  }
}

/**
 * Runs every prerequisite through the probes and derives the journeys.
 * `probes` = { mode, service(service, env), identity(manifest, env), binding(manifest, env) }.
 */
export async function runSmoke({ manifest, env, probes }) {
  const prerequisites = [];
  for (const item of prerequisitesOf(manifest)) {
    let result;
    if (item.kind === "FLAG") result = flagVerdict(item, env);
    else if (item.kind === "SETTING") result = settingVerdict(item, env);
    else if (item.kind === "SERVICE") result = await guarded(() => probes.service(item.service, env));
    else if (item.kind === "IDENTITY") result = await guarded(() => probes.identity(manifest, env));
    else result = await guarded(() => probes.binding(manifest, env));
    prerequisites.push({ id: item.id, kind: item.kind, ...result });
  }
  const verdictOf = new Map(prerequisites.map((item) => [item.id, item.verdict]));
  const journeys = {};
  for (const [name, journey] of Object.entries(manifest.journeys)) {
    const blocked = journey.requires.filter((id) => verdictOf.get(id) !== "READY");
    const order = new Map(prerequisites.map((item, index) => [item.id, index]));
    blocked.sort((left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0));
    journeys[name] = { ready: blocked.length === 0, blocked_by: blocked };
  }
  const summary = Object.fromEntries(VERDICTS.map((verdict) => [verdict, prerequisites.filter((item) => item.verdict === verdict).length]));
  const negatives = await runNegatives({ manifest, env, probes }); // S11-K2 (A: 7.3f)
  return {
    schema_version: SCHEMA_VERSION,
    mode: probes.mode,
    started_nothing: true,
    prerequisites,
    journeys,
    summary,
    ...(negatives ? { negatives } : {}),
    verdict: prerequisites.every((item) => item.verdict === "READY") && !(negatives?.rows ?? []).some((row) => row.status === "FAIL") ? "READY" : "NOT_READY",
  };
}

// ------------------------------------------------------------------ S11-K2 (A: 7.3f) researcher identity and negative rows

export const NEGATIVE_STATUSES = Object.freeze(["PASS", "FAIL", "NOT_RUN"]);

/** The researcher identity, then every negative row as PASS / FAIL / NOT_RUN with a reason; null when the manifest declares none. */
async function runNegatives({ manifest, env, probes }) {
  const researcher = manifest.researcher_identity;
  if (!researcher) return null;
  const identity = typeof probes.researcher === "function" ? await guarded(() => probes.researcher(manifest, env)) : answer("MISSING_PERMISSION", "PROBE_NOT_PROVIDED");
  const rows = [];
  for (const row of manifest.negative_rows ?? []) {
    const notRun = (reason_code) => rows.push({ id: row.id, status: "NOT_RUN", reason_code });
    if (row.probe === "JOURNEY_ONLY" || row.method !== "GET") { notRun("WRITE_NOT_PROBED_BY_SMOKE"); continue; }
    const off = (row.flags ?? []).find((flag) => env[flag] !== "true");
    if (off) { notRun(`FLAG_OFF_${off}`); continue; }
    if (identity.verdict !== "READY") { notRun(`RESEARCHER_${identity.reason_code ?? identity.verdict}`); continue; }
    if (typeof probes.negative !== "function") { notRun("PROBE_NOT_PROVIDED"); continue; }
    try {
      const result = await probes.negative(row, manifest, env);
      rows.push({ id: row.id, status: NEGATIVE_STATUSES.includes(result?.status) ? result.status : "NOT_RUN", reason_code: result?.reason_code ?? null });
    } catch {
      notRun("PROBE_FAILED");
    }
  }
  return { identity: { id: researcher.id, verdict: identity.verdict, reason_code: identity.reason_code ?? null }, rows };
}

/** A dotted path of a JSON body (`error.code`). */
function at(body, path) {
  return path.split(".").reduce((value, key) => (value !== null && typeof value === "object" ? value[key] : undefined), body);
}

function serviceUrl(service, env) {
  if (service.url_key && typeof env[service.url_key] === "string" && env[service.url_key].trim() !== "") return env[service.url_key].trim();
  return service.default_url ?? null;
}

function onPath(command, dirs, exists) {
  if (command.includes("/")) return exists(command);
  return dirs.some((dir) => dir !== "" && exists(join(dir, command)));
}

function localStatic(service, env, options) {
  const python = env[service.health.python_key] || service.health.python_default;
  const dir = env[service.health.dir_key] || service.health.dir_default;
  const exists = options.exists ?? existsSync;
  const dirs = options.pathDirs ?? String(process.env.PATH ?? "").split(delimiter);
  if (!onPath(python, dirs, exists)) return answer("MISSING_SERVICE", "PYTHON_NOT_ON_PATH");
  const absolute = dir.startsWith("/") ? dir : join(options.repoRoot ?? DEFAULT_REPO_ROOT, dir);
  if (!exists(absolute)) return answer("MISSING_SERVICE", "WORKER_DIR_ABSENT");
  return answer("READY", "STATIC_CHECK_ONLY");
}

/** Default probes: configuration only, no socket, no process. */
export function offlineProbes(options = {}) {
  return {
    mode: "OFFLINE",
    service: async (service, env) => {
      if (service.health.kind === "LOCAL_STATIC") return localStatic(service, env, options);
      if (service.health.kind === "NONE") return answer("NOT_REACHABLE", "WORKER_HEALTH_NOT_OBSERVABLE");
      if (serviceUrl(service, env) === null) return answer("MISSING_SERVICE", "URL_NOT_CONFIGURED");
      return answer("NOT_REACHABLE", "NETWORK_PROBE_DISABLED");
    },
    identity: async () => answer("MISSING_PERMISSION", "IDENTITY_NOT_PROBED"),
    binding: async (manifest, env) => {
      if (env[manifest.adapter_binding.flag] !== "true") return answer("MISSING_FLAG", "BINDING_FLAG_OFF");
      return answer("MISSING_PERMISSION", "BINDING_NOT_PROBED");
    },
    researcher: async () => answer("MISSING_PERMISSION", "IDENTITY_NOT_PROBED"), // S11-K2 (A: 7.3f)
  };
}

function tcpOpenClose(host, port, timeoutMs) {
  return new Promise((resolveOpen, rejectOpen) => {
    const socket = connect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      rejectOpen(new Error("TIMEOUT"));
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.end();
      resolveOpen(true);
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      rejectOpen(error);
    });
  });
}

async function httpGet(fetchImpl, url, headers, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { method: "GET", headers, signal: controller.signal, redirect: "manual" });
  } finally {
    clearTimeout(timer);
  }
}

/** `--probe-network`: health GETs and one TCP open / close, only to declared hosts. */
export function networkProbes(manifest, options = {}) {
  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const connectImpl = options.connectImpl ?? ((host, port, timeoutMs) => tcpOpenClose(host, port, timeoutMs));
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;
  const hosts = new Set(manifest.probe_hosts);
  const parse = (raw) => {
    try {
      return new URL(raw);
    } catch {
      return null;
    }
  };
  const hostOf = (url) => url.hostname.replace(/^\[|\]$/g, "");
  const controlApi = (env) => {
    const service = manifest.services.find((item) => item.id === "control-api");
    const url = parse(serviceUrl(service, env) ?? "");
    return url && hosts.has(hostOf(url)) ? url : null;
  };
  const sessionHeaders = (env) => ({ cookie: `__Host-portal_session=${env[manifest.identity.session_token_key]}`, accept: "application/json" });
  return {
    mode: "NETWORK",
    service: async (service, env) => {
      if (service.health.kind === "LOCAL_STATIC") return localStatic(service, env, options);
      if (service.health.kind === "NONE") return answer("NOT_REACHABLE", "WORKER_HEALTH_NOT_OBSERVABLE");
      const raw = serviceUrl(service, env);
      if (raw === null) return answer("MISSING_SERVICE", "URL_NOT_CONFIGURED");
      const url = parse(raw);
      if (!url) return answer("MISSING_SERVICE", "URL_INVALID");
      if (!hosts.has(hostOf(url))) return answer("NOT_REACHABLE", "HOST_NOT_DECLARED");
      if (service.health.kind === "TCP") {
        try {
          await connectImpl(hostOf(url), Number(url.port || service.port), timeoutMs);
          return answer("READY");
        } catch {
          return answer("NOT_REACHABLE", "CONNECT_FAILED");
        }
      }
      try {
        const response = await httpGet(fetchImpl, `${url.origin}${service.health.path}`, { accept: "application/json" }, timeoutMs);
        return response.status === service.health.expect_status ? answer("READY") : answer("NOT_REACHABLE", `HTTP_STATUS_${response.status}`);
      } catch {
        return answer("NOT_REACHABLE", "HTTP_FAILED");
      }
    },
    identity: async (_manifest, env) => {
      const token = env[manifest.identity.session_token_key];
      const workspace = env[manifest.identity.workspace_key];
      if (!token || !workspace) return answer("MISSING_PERMISSION", "IDENTITY_NOT_CONFIGURED");
      const base = controlApi(env);
      if (!base) return answer("NOT_REACHABLE", "HOST_NOT_DECLARED");
      try {
        const context = await httpGet(fetchImpl, `${base.origin}/api/auth/context`, sessionHeaders(env), timeoutMs);
        if (context.status !== 200) return answer("MISSING_PERMISSION", `HTTP_STATUS_${context.status}`);
        const body = await context.json();
        if (body?.principal?.role !== manifest.identity.role) return answer("MISSING_PERMISSION", "ROLE_NOT_ADMIN");
        const entry = await httpGet(fetchImpl, `${base.origin}/api/v1/quantbt/ai-native/drafts/cold-entry?workspace_id=${encodeURIComponent(workspace)}`,
          sessionHeaders(env), timeoutMs);
        return entry.status === 200 ? answer("READY") : answer("MISSING_PERMISSION", `WORKSPACE_HTTP_STATUS_${entry.status}`);
      } catch {
        return answer("NOT_REACHABLE", "HTTP_FAILED");
      }
    },
    binding: async (_manifest, env) => {
      if (env[manifest.adapter_binding.flag] !== "true") return answer("MISSING_FLAG", "BINDING_FLAG_OFF");
      const version = env[manifest.adapter_binding.alpha_version_key];
      const token = env[manifest.identity.session_token_key];
      if (!version || !token) return answer("MISSING_PERMISSION", "BINDING_NOT_CONFIGURED");
      const base = controlApi(env);
      if (!base) return answer("NOT_REACHABLE", "HOST_NOT_DECLARED");
      try {
        const path = manifest.adapter_binding.probe.path.replace("{alpha_version_id}", encodeURIComponent(version));
        const response = await httpGet(fetchImpl, `${base.origin}${path}`, sessionHeaders(env), timeoutMs);
        return response.status === 200 ? answer("READY") : answer("MISSING_PERMISSION", `HTTP_STATUS_${response.status}`);
      } catch {
        return answer("NOT_REACHABLE", "HTTP_FAILED");
      }
    },
    // S11-K2 (A: 7.3f): the researcher (a non-ADMIN member) and its refusals; GET only, the researcher's own cookie, the control-api URL only.
    researcher: async (_manifest, env) => {
      const researcher = manifest.researcher_identity;
      const token = env[researcher.session_token_key];
      const workspace = env[researcher.workspace_key];
      if (!token || !workspace) return answer("MISSING_PERMISSION", "IDENTITY_NOT_CONFIGURED");
      const base = controlApi(env);
      if (!base) return answer("NOT_REACHABLE", "HOST_NOT_DECLARED");
      const headers = { cookie: `__Host-portal_session=${token}`, accept: "application/json" };
      try {
        const context = await httpGet(fetchImpl, `${base.origin}/api/auth/context`, headers, timeoutMs);
        if (context.status !== 200) return answer("MISSING_PERMISSION", `HTTP_STATUS_${context.status}`);
        const body = await context.json();
        if (body?.principal?.role !== researcher.role) return answer("MISSING_PERMISSION", "ROLE_NOT_RESEARCHER");
        const entry = await httpGet(fetchImpl, `${base.origin}/api/v1/quantbt/ai-native/drafts/cold-entry?workspace_id=${encodeURIComponent(workspace)}`, headers, timeoutMs);
        return entry.status === 200 ? answer("READY") : answer("MISSING_PERMISSION", `WORKSPACE_HTTP_STATUS_${entry.status}`);
      } catch {
        return answer("NOT_REACHABLE", "HTTP_FAILED");
      }
    },
    negative: async (row, _manifest, env) => {
      const researcher = manifest.researcher_identity;
      const base = controlApi(env);
      if (!base) return { status: "NOT_RUN", reason_code: "HOST_NOT_DECLARED" };
      const missing = (row.inputs ?? []).find((key) => !env[key]);
      if (missing) return { status: "NOT_RUN", reason_code: `INPUT_NOT_CONFIGURED_${missing}` };
      const values = { workspace_id: env[researcher.workspace_key], other_session_id: env.AI_NATIVE_DEV_CELL_OTHER_SESSION_ID };
      const path = row.path.replace(/\{([a-z_]+)\}/g, (_match, name) => encodeURIComponent(values[name] ?? ""));
      const headers = { cookie: `__Host-portal_session=${env[researcher.session_token_key]}`, accept: "application/json" };
      try {
        const response = await httpGet(fetchImpl, `${base.origin}${path}`, headers, timeoutMs);
        if (response.status !== row.expect.status) return { status: "FAIL", reason_code: `HTTP_STATUS_${response.status}` };
        const body = await response.json();
        const wrong = Object.entries(row.expect.json ?? {}).find(([key, value]) => JSON.stringify(at(body, key) ?? null) !== JSON.stringify(value));
        return wrong ? { status: "FAIL", reason_code: `FIELD_${wrong[0].toUpperCase().replace(/[^A-Z0-9]+/g, "_")}` } : { status: "PASS", reason_code: null };
      } catch {
        return { status: "NOT_RUN", reason_code: "HTTP_FAILED" };
      }
    },
  };
}

export function formatReport(report) {
  const width = Math.max(...VERDICTS.map((verdict) => verdict.length));
  const lines = [`${report.schema_version} · mode ${report.mode} · started nothing · verdict ${report.verdict}`];
  for (const item of report.prerequisites) {
    const extra = [item.reason_code, item.observed ? `observed ${item.observed}` : null].filter(Boolean).join(" · ");
    lines.push(`${item.verdict.padEnd(width)}  ${item.id}${extra ? `  (${extra})` : ""}`);
  }
  for (const [name, journey] of Object.entries(report.journeys)) {
    lines.push(`journey ${name}: ${journey.ready ? "READY" : `BLOCKED by ${journey.blocked_by.join(", ")}`}`);
  }
  // S11-K2 (A: 7.3f): the researcher and the negative rows (prefixed, so a prerequisite line count is unchanged).
  if (report.negatives) {
    const identity = report.negatives.identity;
    lines.push(`researcher ${identity.verdict}  ${identity.id}${identity.reason_code ? `  (${identity.reason_code})` : ""}`);
    for (const row of report.negatives.rows) lines.push(`negative ${row.status.padEnd(7)}  ${row.id}${row.reason_code ? `  (${row.reason_code})` : ""}`);
  }
  lines.push(`summary ${VERDICTS.map((verdict) => `${verdict} ${report.summary[verdict]}`).join(" · ")}`);
  return lines;
}

/** CLI entry; `io` lets tests inject the environment, the output and the probes. */
export async function main(argv, io = {}) {
  const write = io.write ?? ((line) => process.stdout.write(`${line}\n`));
  let envFile = null;
  let manifestPath = DEFAULT_MANIFEST;
  let network = false;
  let json = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--env-file" && argv[index + 1]) envFile = argv[++index];
    else if (arg === "--manifest" && argv[index + 1]) manifestPath = argv[++index];
    else if (arg === "--probe-network") network = true;
    else if (arg === "--json") json = true;
    else {
      write(`usage: dev-cell-smoke.mjs [--env-file <path>] [--manifest <path>] [--probe-network] [--json] (unknown argument ${JSON.stringify(arg)})`);
      return 64;
    }
  }
  const manifest = loadManifest(manifestPath);
  const env = envFile ? parseEnvFile(readFileSync(envFile, "utf8")) : (io.env ?? process.env);
  const probes = io.probes ?? (network ? networkProbes(manifest) : offlineProbes());
  const report = await runSmoke({ manifest, env, probes });
  if (json) write(JSON.stringify(report, null, 2));
  else for (const line of formatReport(report)) write(line);
  return report.verdict === "READY" ? 0 : 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }, (error) => {
    process.stderr.write(`dev-cell-smoke failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
