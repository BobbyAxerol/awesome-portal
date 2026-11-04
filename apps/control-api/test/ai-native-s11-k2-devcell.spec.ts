/**
 * S11-K2 (A: 7.3f) · the dev-cell manifest declares a non-ADMIN researcher
 * identity and real-cell negative rows; the smoke reports them apart from the
 * prerequisites (PASS = refused as declared, FAIL = answered, NOT_RUN with a
 * reason), never issues a write and never prints a session token. The ADMIN
 * identity rows of S11-C3 are unchanged.
 */

import { describe, expect, it } from "vitest";

import {
  formatReport,
  loadManifest,
  networkProbes,
  offlineProbes,
  prerequisitesOf,
  runSmoke,
  type SmokeEnv,
} from "./ai-native-journeys/dev-cell-smoke.mjs";

const manifest = loadManifest();
const CONTROL = "http://control-api:4000";

function readyEnv(): SmokeEnv {
  const env: SmokeEnv = {};
  for (const flag of [...manifest.flags.research, ...manifest.flags.ai_native]) env[flag.name] = "true";
  for (const flag of manifest.flags.must_stay_off) env[flag.name] = "false";
  env.FEATURE_AI_NATIVE_USAGE_V2 = "true";
  env.INTERNAL_PRINCIPAL_SECRET = "not-a-real-secret-value-0001";
  env.AI_NATIVE_ARTIFACT_ROOT = "/var/lib/portal/ai-native";
  env.DATABASE_URL = "postgres://cell@portal-postgres:5432/portal_control";
  env.AI_NATIVE_DEV_CELL_SESSION_TOKEN = "tok-admin-never-printed";
  env.AI_NATIVE_DEV_CELL_RESEARCHER_SESSION_TOKEN = "tok-researcher-never-printed";
  env.AI_NATIVE_DEV_CELL_WORKSPACE_ID = "ws_cell";
  env.AI_NATIVE_DEV_CELL_OTHER_SESSION_ID = "ses_aaaaaaaaaaaaaaaaaaaa";
  env.AI_NATIVE_DEV_CELL_ALPHA_VERSION_ID = "av_cell_1";
  return env;
}

type Answer = { status: number; body: unknown };

/** A fetch double: the researcher cookie gets `researcher`, the admin cookie `admin`; every call is recorded with its method. */
function fetchDouble(researcher: Record<string, Answer>, role = "USER") {
  const calls: Array<{ url: string; method: string; cookie: string | undefined }> = [];
  const fetchImpl = async (url: string, init: { method: string; headers?: Record<string, string> }) => {
    calls.push({ url, method: init.method, cookie: init.headers?.cookie });
    const isResearcher = init.headers?.cookie === "__Host-portal_session=tok-researcher-never-printed";
    if (url === `${CONTROL}/api/auth/context`) return { status: 200, json: async () => ({ principal: { role: isResearcher ? role : "ADMIN" } }) };
    if (isResearcher) {
      const path = url.slice(CONTROL.length).split("?")[0]!;
      const hit = researcher[path];
      if (hit) return { status: hit.status, json: async () => hit.body };
    }
    return { status: 200, json: async () => ({}) };
  };
  return { fetchImpl, calls };
}

const REFUSED: Record<string, Answer> = {
  "/api/v1/quantbt/ai-native/usage/totals": { status: 200, body: { scope_requested: "WORKSPACE", scope_applied: "ACTOR", scope_reason: "WORKSPACE_TOTALS_NOT_PERMITTED" } },
  "/api/v1/quantbt/ai-native/sessions/ses_aaaaaaaaaaaaaaaaaaaa/snapshot": { status: 404, body: { error: { code: "AI_NATIVE_SESSION_NOT_FOUND", message: "AI Native resource was not found." } } },
  "/api/v1/quantbt/ai-native/ops/metrics": { status: 200, body: { access: { state: "NOT_PERMITTED", reason_code: "PORTAL_ADMIN_REQUIRED" }, metrics: null } },
};

const network = (fetchImpl: ReturnType<typeof fetchDouble>["fetchImpl"]) =>
  networkProbes(manifest, { fetchImpl, connectImpl: async () => true, pathDirs: [], exists: () => false });

describe("S11-K2 · A 7.3f a researcher identity and real-cell negative rows", () => {
  it("the manifest declares a USER researcher (never ADMIN) next to the ADMIN identity, and the four negative rows; the prerequisites are unchanged", () => {
    expect(manifest.identity).toMatchObject({ id: "identity.ai_native_admin", role: "ADMIN" });
    expect(manifest.researcher_identity).toMatchObject({ id: "identity.ai_native_researcher", role: "USER" });
    expect(manifest.researcher_identity!.session_token_key).not.toBe(manifest.identity.session_token_key);
    expect(manifest.negative_rows!.map((row) => row.id)).toEqual(["negative.workspace_totals_denied", "negative.other_session_not_found",
      "negative.ops_metrics_admin_only", "negative.run_create_admin_only"]);
    for (const row of manifest.negative_rows!) expect(row.identity).toBe("identity.ai_native_researcher");
    expect(manifest.negative_rows!.filter((row) => row.method !== "GET").every((row) => row.probe === "JOURNEY_ONLY")).toBe(true);
    expect(prerequisitesOf(manifest).map((item) => item.id)).not.toContain("identity.ai_native_researcher");
  });

  it("offline: the researcher is not probed and every row is NOT_RUN with its reason; the verdict depends on the prerequisites only", async () => {
    const report = await runSmoke({ manifest, env: readyEnv(), probes: offlineProbes({ pathDirs: [], exists: () => false }) });
    expect(report.negatives?.identity).toEqual({ id: "identity.ai_native_researcher", verdict: "MISSING_PERMISSION", reason_code: "IDENTITY_NOT_PROBED" });
    expect(report.negatives?.rows.map((row) => [row.id, row.status, row.reason_code])).toEqual([
      ["negative.workspace_totals_denied", "NOT_RUN", "RESEARCHER_IDENTITY_NOT_PROBED"],
      ["negative.other_session_not_found", "NOT_RUN", "RESEARCHER_IDENTITY_NOT_PROBED"],
      ["negative.ops_metrics_admin_only", "NOT_RUN", "RESEARCHER_IDENTITY_NOT_PROBED"],
      ["negative.run_create_admin_only", "NOT_RUN", "WRITE_NOT_PROBED_BY_SMOKE"],
    ]);
  });

  it("network: every GET row is refused as declared (PASS) for the researcher's own cookie; the write row is never issued; no token is printed", async () => {
    const { fetchImpl, calls } = fetchDouble(REFUSED);
    const report = await runSmoke({ manifest, env: readyEnv(), probes: network(fetchImpl) });
    expect(report.negatives?.identity.verdict).toBe("READY");
    expect(report.negatives?.rows.map((row) => [row.id, row.status])).toEqual([["negative.workspace_totals_denied", "PASS"], ["negative.other_session_not_found", "PASS"],
      ["negative.ops_metrics_admin_only", "PASS"], ["negative.run_create_admin_only", "NOT_RUN"]]);
    expect(calls.every((call) => call.method === "GET")).toBe(true);
    expect(calls.some((call) => call.url.endsWith("/api/v1/research/runs"))).toBe(false);
    const researcherCalls = calls.filter((call) => call.cookie?.includes("tok-researcher"));
    expect(researcherCalls.every((call) => call.url.startsWith(CONTROL))).toBe(true);
    expect(researcherCalls.map((call) => call.url)).toContain(`${CONTROL}/api/v1/quantbt/ai-native/usage/totals?workspace_id=ws_cell&scope=WORKSPACE`);
    const text = formatReport(report).join("\n");
    expect(text).toContain("negative PASS     negative.ops_metrics_admin_only");
    expect(text).not.toContain("tok-researcher-never-printed");
    expect(text).not.toContain("tok-admin-never-printed");
  });

  it("network: an answered row is FAIL (a permission leak) and the verdict is NOT_READY; an ADMIN researcher is refused and its rows are NOT_RUN", async () => {
    const leak = fetchDouble({ ...REFUSED,
      "/api/v1/quantbt/ai-native/usage/totals": { status: 200, body: { scope_requested: "WORKSPACE", scope_applied: "WORKSPACE", scope_reason: null } },
      "/api/v1/quantbt/ai-native/sessions/ses_aaaaaaaaaaaaaaaaaaaa/snapshot": { status: 200, body: {} } });
    const leaked = await runSmoke({ manifest, env: readyEnv(), probes: network(leak.fetchImpl) });
    expect(leaked.negatives?.rows.map((row) => [row.id, row.status, row.reason_code])).toEqual([
      ["negative.workspace_totals_denied", "FAIL", "FIELD_SCOPE_APPLIED"], ["negative.other_session_not_found", "FAIL", "HTTP_STATUS_200"],
      ["negative.ops_metrics_admin_only", "PASS", null], ["negative.run_create_admin_only", "NOT_RUN", "WRITE_NOT_PROBED_BY_SMOKE"]]);
    expect(leaked.verdict).toBe("NOT_READY");

    const admin = fetchDouble(REFUSED, "ADMIN");
    const shared = await runSmoke({ manifest, env: readyEnv(), probes: network(admin.fetchImpl) });
    expect(shared.negatives?.identity).toMatchObject({ verdict: "MISSING_PERMISSION", reason_code: "ROLE_NOT_RESEARCHER" });
    expect(shared.negatives?.rows.slice(0, 3).every((row) => row.status === "NOT_RUN" && row.reason_code === "RESEARCHER_ROLE_NOT_RESEARCHER")).toBe(true);

    // A row whose flag is off, or whose input is absent, is NOT_RUN with that reason (never FAIL).
    const env = readyEnv();
    env.FEATURE_AI_NATIVE_USAGE_V2 = "false";
    delete env.AI_NATIVE_DEV_CELL_OTHER_SESSION_ID;
    const partial = await runSmoke({ manifest, env, probes: network(fetchDouble(REFUSED).fetchImpl) });
    expect(partial.negatives?.rows.slice(0, 2).map((row) => [row.status, row.reason_code])).toEqual([
      ["NOT_RUN", "FLAG_OFF_FEATURE_AI_NATIVE_USAGE_V2"], ["NOT_RUN", "INPUT_NOT_CONFIGURED_AI_NATIVE_DEV_CELL_OTHER_SESSION_ID"]]);
  });
});
