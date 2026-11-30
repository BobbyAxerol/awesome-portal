/**
 * S11-C3 (BR-04 / BR-66, A: §7.1) · dev-cell manifest and the readiness
 * smoke script, with injected probes only.
 *
 * Proves: the manifest names five verdicts, every journey requirement is a
 * declared prerequisite, every port is one compose.yaml already exposes (no
 * new port) and every flag / setting is a real `config.ts` key; the smoke
 * script prints one typed verdict per prerequisite (READY / MISSING_SERVICE /
 * MISSING_FLAG / MISSING_PERMISSION / NOT_REACHABLE) and the exact blockers of
 * each journey; the default (offline) mode never calls a network probe; the
 * network mode only reaches loopback or the declared compose hosts; a secret
 * or a session token never reaches the report; the CLI exits 0 only when
 * everything is READY. Nothing here opens a socket or starts a process.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { testConfig } from "./harness";
import {
  formatReport,
  loadManifest,
  main,
  networkProbes,
  offlineProbes,
  parseEnvFile,
  prerequisitesOf,
  runSmoke,
  VERDICTS,
  type SmokeEnv,
  type SmokeProbes,
} from "./ai-native-journeys/dev-cell-smoke.mjs";

const REPO_ROOT = resolve(__dirname, "../../..");
const manifest = loadManifest();

/** Every flag and setting the manifest names, set to a ready value. */
function readyEnv(): SmokeEnv {
  const env: SmokeEnv = {};
  for (const flag of [...manifest.flags.research, ...manifest.flags.ai_native]) env[flag.name] = "true";
  for (const flag of manifest.flags.must_stay_off) env[flag.name] = "false";
  env.INTERNAL_PRINCIPAL_SECRET = "not-a-real-secret-value-0001";
  env.AI_NATIVE_ARTIFACT_ROOT = "/var/lib/portal/ai-native";
  env.DATABASE_URL = "postgres://cell@portal-postgres:5432/portal_control";
  return env;
}

/** Probes that answer from a table and count their calls; none of them touches a socket. */
function tableProbes(answers: Partial<Record<string, { verdict: string; reason_code: string | null }>> = {}) {
  const calls: string[] = [];
  const probes: SmokeProbes = {
    mode: "INJECTED",
    service: async (service) => {
      calls.push(`service.${service.id}`);
      return answers[`service.${service.id}`] ?? { verdict: "READY", reason_code: null };
    },
    identity: async () => {
      calls.push("identity");
      return answers["identity.ai_native_admin"] ?? { verdict: "READY", reason_code: null };
    },
    binding: async () => {
      calls.push("binding");
      return answers["binding.imported_alpha"] ?? { verdict: "READY", reason_code: null };
    },
  };
  return { probes, calls };
}

describe("S11-C3 · dev-cell manifest (BR-04, BR-66)", () => {
  it("declares exactly the five verdicts, and every journey requirement is a declared prerequisite", () => {
    expect(VERDICTS).toEqual(["READY", "MISSING_SERVICE", "MISSING_FLAG", "MISSING_PERMISSION", "NOT_REACHABLE"]);
    expect(manifest.verdicts).toEqual([...VERDICTS]);
    const ids = new Set(prerequisitesOf(manifest).map((item) => item.id));
    for (const [name, journey] of Object.entries(manifest.journeys)) {
      for (const id of journey.requires) expect(ids.has(id), `${name} → ${id}`).toBe(true);
    }
    expect(Object.keys(manifest.journeys)).toEqual(["A", "B", "C"]);
    expect(manifest.flags.research.map((flag) => flag.name)).toEqual([
      "FEATURE_RESEARCH_IMPORTED_EXECUTION", "FEATURE_RESEARCH_RUN_PRODUCER", "FEATURE_RESEARCH_PROGRESS", "FEATURE_RESEARCH_RETAINED_ARTIFACTS", "FEATURE_RESEARCH_EVIDENCE",
    ]);
  });

  it("opens no new port: each declared port is one compose.yaml already exposes for that service", () => {
    const compose = readFileSync(resolve(REPO_ROOT, "compose.yaml"), "utf8");
    for (const service of manifest.services) {
      if (service.port === null) continue;
      const block = compose.split(/\n(?=  [a-z][a-z0-9-]+:\n)/).find((chunk) => chunk.startsWith(`  ${service.compose_service}:\n`));
      expect(block, service.id).toBeDefined();
      expect(block!, service.id).toMatch(new RegExp(`- "${service.port}"`));
    }
  });

  it("names only real config keys: every flag and setting parses in config.ts and defaults to off / empty", () => {
    const parsed = testConfig({}) as unknown as Record<string, unknown>;
    for (const flag of [...manifest.flags.research, ...manifest.flags.ai_native, ...manifest.flags.must_stay_off]) {
      expect(parsed[flag.name], flag.name).toBe("false");
    }
    for (const setting of manifest.settings) expect(setting.name in parsed || setting.name === "INTERNAL_PRINCIPAL_SECRET", setting.name).toBe(true);
    expect(parsed.PORTAL_API_BASE_URL).toBe("http://portal-api:8000");
  });
});

describe("S11-C3 · smoke verdicts with injected probes", () => {
  it("READY everywhere: every prerequisite READY, every journey ready, exit 0, and the probes were the only calls", async () => {
    const { probes, calls } = tableProbes();
    const report = await runSmoke({ manifest, env: readyEnv(), probes });
    expect(report.verdict).toBe("READY");
    expect(report.started_nothing).toBe(true);
    expect(report.prerequisites.every((item) => item.verdict === "READY")).toBe(true);
    expect(Object.values(report.journeys).map((journey) => [journey.ready, journey.blocked_by])).toEqual([[true, []], [true, []], [true, []]]);
    expect(calls).toEqual([...manifest.services.map((service) => `service.${service.id}`), "identity", "binding"]);
    expect(report.summary).toEqual({ READY: report.prerequisites.length, MISSING_SERVICE: 0, MISSING_FLAG: 0, MISSING_PERMISSION: 0, NOT_REACHABLE: 0 });
  });

  it("types each gap and lists the exact blockers per journey", async () => {
    const env = readyEnv();
    env.FEATURE_RESEARCH_PROGRESS = "false";
    delete env.FEATURE_AI_NATIVE_FIXTURE_BRIDGE;
    delete env.INTERNAL_PRINCIPAL_SECRET;
    const { probes } = tableProbes({
      "service.portal-api": { verdict: "NOT_REACHABLE", reason_code: "HTTP_STATUS_503" },
      "service.quant-worker-py": { verdict: "MISSING_SERVICE", reason_code: "SERVICE_NOT_DECLARED" },
      "identity.ai_native_admin": { verdict: "MISSING_PERMISSION", reason_code: "ROLE_NOT_ADMIN" },
    });
    const report = await runSmoke({ manifest, env, probes });
    const by = Object.fromEntries(report.prerequisites.map((item) => [item.id, [item.verdict, item.reason_code]]));
    expect(by["flag.FEATURE_RESEARCH_PROGRESS"]).toEqual(["MISSING_FLAG", "FLAG_NOT_TRUE"]);
    expect(by["flag.FEATURE_AI_NATIVE_FIXTURE_BRIDGE"]).toEqual(["MISSING_FLAG", "FLAG_ABSENT"]);
    expect(by["setting.INTERNAL_PRINCIPAL_SECRET"]).toEqual(["MISSING_FLAG", "SETTING_ABSENT"]);
    expect(by["service.portal-api"]).toEqual(["NOT_REACHABLE", "HTTP_STATUS_503"]);
    expect(by["service.quant-worker-py"]).toEqual(["MISSING_SERVICE", "SERVICE_NOT_DECLARED"]);
    expect(by["identity.ai_native_admin"]).toEqual(["MISSING_PERMISSION", "ROLE_NOT_ADMIN"]);
    expect(report.verdict).toBe("NOT_READY");
    expect(report.journeys.A).toEqual({ ready: false, blocked_by: ["identity.ai_native_admin"] });
    expect(report.journeys.B.blocked_by).toEqual(["flag.FEATURE_RESEARCH_PROGRESS", "setting.INTERNAL_PRINCIPAL_SECRET", "service.portal-api", "service.quant-worker-py",
      "identity.ai_native_admin"]);
    expect(report.journeys.C.blocked_by).toEqual(["flag.FEATURE_RESEARCH_PROGRESS", "flag.FEATURE_AI_NATIVE_FIXTURE_BRIDGE", "setting.INTERNAL_PRINCIPAL_SECRET",
      "service.portal-api", "service.quant-worker-py", "identity.ai_native_admin"]);
  });

  it("a must-stay-off flag that is on is reported MISSING_FLAG MUST_BE_OFF (FIXTURE runs never count for B)", async () => {
    const env = readyEnv();
    env.FEATURE_AI_NATIVE_FIXTURE_RUNS = "true";
    const report = await runSmoke({ manifest, env, probes: tableProbes().probes });
    expect(report.prerequisites.find((item) => item.id === "flag.FEATURE_AI_NATIVE_FIXTURE_RUNS")).toMatchObject({ verdict: "MISSING_FLAG", reason_code: "MUST_BE_OFF" });
    expect(report.journeys.B.blocked_by).toEqual(["flag.FEATURE_AI_NATIVE_FIXTURE_RUNS"]);
    expect(report.journeys.C.blocked_by).toEqual(["flag.FEATURE_AI_NATIVE_FIXTURE_RUNS"]);
    expect(report.journeys.A.ready).toBe(true);
  });

  it("a probe that throws is NOT_REACHABLE PROBE_FAILED, never READY", async () => {
    const { probes } = tableProbes();
    const report = await runSmoke({ manifest, env: readyEnv(), probes: { ...probes, binding: async () => { throw new Error("boom"); } } });
    expect(report.prerequisites.find((item) => item.id === "binding.imported_alpha")).toMatchObject({ verdict: "NOT_REACHABLE", reason_code: "PROBE_FAILED" });
  });
});

describe("S11-C3 · offline and network probes", () => {
  const forbidden = {
    fetchImpl: async () => { throw new Error("network call in offline mode"); },
    connectImpl: async () => { throw new Error("socket in offline mode"); },
  };

  it("offline (default): no network call; a declared URL is NOT_REACHABLE NETWORK_PROBE_DISABLED, an absent one MISSING_SERVICE; identity / binding unproven", async () => {
    const env = readyEnv();
    delete env.DATABASE_URL;
    const report = await runSmoke({ manifest, env, probes: offlineProbes({ ...forbidden, pathDirs: [], exists: () => false }) });
    const by = Object.fromEntries(report.prerequisites.map((item) => [item.id, [item.verdict, item.reason_code]]));
    expect(report.mode).toBe("OFFLINE");
    expect(by["service.portal-api"]).toEqual(["NOT_REACHABLE", "NETWORK_PROBE_DISABLED"]);
    expect(by["service.portal-postgres"]).toEqual(["MISSING_SERVICE", "URL_NOT_CONFIGURED"]);
    expect(by["service.quant-worker-py"]).toEqual(["NOT_REACHABLE", "WORKER_HEALTH_NOT_OBSERVABLE"]);
    expect(by["service.ai-native-analysis-worker"]).toEqual(["MISSING_SERVICE", "PYTHON_NOT_ON_PATH"]);
    expect(by["identity.ai_native_admin"]).toEqual(["MISSING_PERMISSION", "IDENTITY_NOT_PROBED"]);
    expect(by["binding.imported_alpha"]).toEqual(["MISSING_PERMISSION", "BINDING_NOT_PROBED"]);
  });

  it("offline: the analysis worker is READY only when the interpreter is on PATH and the worker directory exists (static check, never executed)", async () => {
    const seen: string[] = [];
    const exists = (path: string) => { seen.push(path); return path === "/usr/bin/python3" || path.endsWith("apps/portal/backend/src/portal_api/ai_native"); };
    const report = await runSmoke({ manifest, env: readyEnv(), probes: offlineProbes({ ...forbidden, pathDirs: ["/opt/none", "/usr/bin"], exists, repoRoot: "/repo" }) });
    expect(report.prerequisites.find((item) => item.id === "service.ai-native-analysis-worker")).toMatchObject({ verdict: "READY", reason_code: "STATIC_CHECK_ONLY" });
    expect(seen).toContain("/repo/apps/portal/backend/src/portal_api/ai_native");
  });

  it("never prints a secret or a session token", async () => {
    const env = readyEnv();
    env.INTERNAL_PRINCIPAL_SECRET = "very-secret-principal-value-42";
    env.AI_NATIVE_DEV_CELL_SESSION_TOKEN = "session-token-value-should-not-appear";
    const report = await runSmoke({ manifest, env, probes: offlineProbes({ ...forbidden, pathDirs: [], exists: () => false }) });
    const text = JSON.stringify(report) + formatReport(report).join("\n");
    expect(text).not.toContain("very-secret-principal-value-42");
    expect(text).not.toContain("session-token-value-should-not-appear");
    expect(report.prerequisites.find((item) => item.id === "setting.INTERNAL_PRINCIPAL_SECRET")).toMatchObject({ verdict: "READY", observed: "present" });
  });

  it("network: refuses an undeclared host without a call; maps 200 / 503 / connect errors; checks the identity role and membership", async () => {
    const fetched: string[] = [];
    const fetchImpl = async (url: string, init: { headers?: Record<string, string> }) => {
      fetched.push(url);
      if (url === "http://control-api:4000/api/auth/context") {
        expect(init.headers?.cookie).toBe("__Host-portal_session=tok-admin");
        return { status: 200, json: async () => ({ state: "AUTHENTICATED", principal: { role: "ADMIN" } }) };
      }
      if (url.startsWith("http://control-api:4000/api/v1/quantbt/ai-native/drafts/cold-entry")) return { status: 200, json: async () => ({}) };
      if (url === "http://portal-api:8000/api/ready") return { status: 503, json: async () => ({}) };
      if (url.startsWith("http://control-api:4000/api/v1/research/alpha-versions/av_cell_1/publication")) return { status: 404, json: async () => ({}) };
      return { status: 200, json: async () => ({}) };
    };
    const connects: string[] = [];
    const connectImpl = async (host: string, port: number) => {
      connects.push(`${host}:${port}`);
      throw new Error("ECONNREFUSED");
    };
    const env = readyEnv();
    env.AI_NATIVE_DEV_CELL_NATS_MONITOR_URL = "http://nats.example.com:8222";
    env.AI_NATIVE_DEV_CELL_SESSION_TOKEN = "tok-admin";
    env.AI_NATIVE_DEV_CELL_WORKSPACE_ID = "ws_cell";
    env.AI_NATIVE_DEV_CELL_ALPHA_VERSION_ID = "av_cell_1";
    const report = await runSmoke({ manifest, env, probes: networkProbes(manifest, { fetchImpl, connectImpl, pathDirs: [], exists: () => false }) });
    const by = Object.fromEntries(report.prerequisites.map((item) => [item.id, [item.verdict, item.reason_code]]));
    expect(report.mode).toBe("NETWORK");
    expect(by["service.control-api"]).toEqual(["READY", null]);
    expect(by["service.portal-api"]).toEqual(["NOT_REACHABLE", "HTTP_STATUS_503"]);
    expect(by["service.portal-nats"]).toEqual(["NOT_REACHABLE", "HOST_NOT_DECLARED"]);
    expect(by["service.portal-postgres"]).toEqual(["NOT_REACHABLE", "CONNECT_FAILED"]);
    expect(by["identity.ai_native_admin"]).toEqual(["READY", null]);
    expect(by["binding.imported_alpha"]).toEqual(["MISSING_PERMISSION", "HTTP_STATUS_404"]);
    expect(fetched.some((url) => url.includes("nats.example.com"))).toBe(false);
    expect(connects).toEqual(["portal-postgres:5432"]);
    const user = await runSmoke({ manifest, env, probes: networkProbes(manifest, {
      fetchImpl: async (url: string) => ({ status: 200, json: async () => (url.endsWith("/api/auth/context") ? { principal: { role: "USER" } } : {}) }),
      connectImpl: async () => true, pathDirs: [], exists: () => false }) });
    expect(user.prerequisites.find((item) => item.id === "identity.ai_native_admin")).toMatchObject({ verdict: "MISSING_PERMISSION", reason_code: "ROLE_NOT_ADMIN" });
  });
});

describe("S11-C3 · env file and CLI", () => {
  it("parses KEY=VALUE lines with comments, export and quotes", () => {
    expect(parseEnvFile("# c\nexport FEATURE_AI_NATIVE=true\nA='x y'\nB=\"q\"\n\nBAD LINE\nC=1 # tail\n")).toEqual({ FEATURE_AI_NATIVE: "true", A: "x y", B: "q", C: "1" });
  });

  it("main: offline by default, prints one line per prerequisite, exits 2 when not ready and 0 when ready; --json prints the report", async () => {
    const out: string[] = [];
    const notReady = await main([], { env: {}, write: (line: string) => out.push(line), probes: offlineProbes({ pathDirs: [], exists: () => false }) });
    expect(notReady).toBe(2);
    expect(out[0]).toMatch(/^ai_native\.dev_cell_smoke\.v1 · mode OFFLINE · started nothing/);
    expect(out.filter((line) => /^(READY|MISSING_SERVICE|MISSING_FLAG|MISSING_PERMISSION|NOT_REACHABLE) +\S/.test(line))).toHaveLength(prerequisitesOf(manifest).length);
    const json: string[] = [];
    const ready = await main(["--json"], { env: readyEnv(), write: (line: string) => json.push(line), probes: tableProbes().probes });
    expect(ready).toBe(0);
    expect(JSON.parse(json.join("\n")).verdict).toBe("READY");
    const refused: string[] = [];
    expect(await main(["--bogus"], { env: {}, write: (line: string) => refused.push(line) })).toBe(64);
  });
});
