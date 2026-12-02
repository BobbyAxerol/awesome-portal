import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  environmentReadProfileId,
  liveReadAllowedProfileIds,
  liveReadProfileId,
  loadConfig,
  paperReadAllowedProfileIds,
  paperReadProfileId,
  resolveLiveReadProfile,
  resolvePaperReadProfile,
  resolveSandboxReadProfile,
  sandboxReadAllowedProfileIds,
  sandboxReadProfileId,
} from "../src/config";

const folders: string[] = [];

function baseEnv(): NodeJS.ProcessEnv {
  return {
    PORTAL_ENV: "research",
    AUTH_MODE: "cloudflare_access_local_password",
    DATABASE_URL: "postgres://portal:portal@postgres:5432/portal",
    PORTAL_PUBLIC_ORIGIN: "https://portal.primusspark.com",
    CLOUDFLARE_TEAM_DOMAIN: "https://primussparkquant.cloudflareaccess.com",
    CLOUDFLARE_ACCESS_ISSUER: "https://primussparkquant.cloudflareaccess.com",
    CLOUDFLARE_ACCESS_AUD: "portal-audience",
    CLOUDFLARE_ACCESS_JWKS_URI:
      "https://primussparkquant.cloudflareaccess.com/cdn-cgi/access/certs",
    INTERNAL_PRINCIPAL_SECRET: "independent-internal-principal-secret",
  };
}

/** P11 is a non-local feature guard, so exercise it with the same independent
 * signing-key precondition production requires rather than weakening that
 * global configuration invariant in a unit test. */
function p11Env(): NodeJS.ProcessEnv {
  return {
    ...baseEnv(),
    QUERY_CURSOR_KEYS_JSON:
      '{"query-k1":"query-progress-test-key-that-is-longer-than-thirty-two-bytes"}',
    GOVERNANCE_APPLY_KEYS_JSON:
      '{"governance-k1":"governance-progress-test-key-longer-than-thirty-two-bytes"}',
  };
}

function keyFile(name: string, keyId: string, secret: string): string {
  const folder = mkdtempSync(join(tmpdir(), "portal-control-api-config-"));
  folders.push(folder);
  const path = join(folder, name);
  writeFileSync(path, JSON.stringify({ [keyId]: secret }), { mode: 0o600 });
  return path;
}

afterEach(() => {
  while (folders.length > 0) rmSync(folders.pop()!, { recursive: true, force: true });
});

describe("Control API non-local signing keyrings", () => {
  it("loads independent cursor and governance keyrings from mounted files", () => {
    const queryPath = keyFile(
      "query.json",
      "query-k1",
      "query-file-secret-that-is-longer-than-thirty-two-bytes",
    );
    const governancePath = keyFile(
      "governance.json",
      "governance-k1",
      "governance-file-secret-that-is-longer-than-thirty-two-bytes",
    );
    const config = loadConfig({
      ...baseEnv(),
      QUERY_CURSOR_KEYS_FILE: queryPath,
      GOVERNANCE_APPLY_KEYS_FILE: governancePath,
    });

    expect(config.QUERY_CURSOR_KEYS_FILE).toBe(queryPath);
    expect(config.GOVERNANCE_APPLY_KEYS_FILE).toBe(governancePath);
    expect(JSON.parse(config.QUERY_CURSOR_KEYS_JSON)).toHaveProperty("query-k1");
    expect(JSON.parse(config.GOVERNANCE_APPLY_KEYS_JSON)).toHaveProperty("governance-k1");
  });

  it("rejects ambiguous inline and file-backed key material", () => {
    const queryPath = keyFile(
      "query.json",
      "query-k1",
      "query-file-secret-that-is-longer-than-thirty-two-bytes",
    );
    expect(() => loadConfig({
      ...baseEnv(),
      QUERY_CURSOR_KEYS_FILE: queryPath,
      QUERY_CURSOR_KEYS_JSON:
        '{"query-k1":"inline-query-secret-that-is-longer-than-thirty-two-bytes"}',
      GOVERNANCE_APPLY_KEYS_JSON:
        '{"governance-k1":"inline-governance-secret-longer-than-thirty-two-bytes"}',
    })).toThrow(/mutually exclusive/);
  });

  it("fails closed when a configured keyring file cannot be read", () => {
    expect(() => loadConfig({
      ...baseEnv(),
      QUERY_CURSOR_KEYS_FILE: "/run/secrets/control-api/missing-query.json",
      GOVERNANCE_APPLY_KEYS_JSON:
        '{"governance-k1":"inline-governance-secret-longer-than-thirty-two-bytes"}',
    })).toThrow(/QUERY_CURSOR_KEYS_FILE could not be read/);
  });
});

describe("P11 Research Progress activation guard", () => {
  it("stays dark by default and requires the complete P10 producer tuple when enabled", () => {
    expect(loadConfig(p11Env()).FEATURE_RESEARCH_PROGRESS).toBe("false");
    expect(() => loadConfig({
      ...p11Env(),
      FEATURE_RESEARCH_PROGRESS: "true",
    })).toThrow(/FEATURE_RESEARCH_PROGRESS=true requires FEATURE_RESEARCH_RUN_PRODUCER=true/);
    expect(loadConfig({
      ...p11Env(),
      FEATURE_RESEARCH_RUN_PRODUCER: "true",
      FEATURE_RESEARCH_PROGRESS: "true",
    }).RESEARCH_PROGRESS_PRIVATE_TIMEOUT_MS).toBe(1_500);
  });
});

describe("P12 Run Library activation guard", () => {
  it("stays dark independently while preserving the existing signed cursor precondition", () => {
    expect(loadConfig(p11Env()).FEATURE_RESEARCH_RUN_LIBRARY).toBe("false");
    expect(loadConfig({
      ...p11Env(),
      FEATURE_RESEARCH_RUN_LIBRARY: "true",
    }).FEATURE_RESEARCH_RUN_LIBRARY).toBe("true");
  });
});

describe("P13 Evidence Flow activation guard", () => {
  it("keeps the browser reader dark by default while allowing a reviewed retained-evidence read rollout", () => {
    // P13 materialisation is bound to a P11 terminal callback. The reader can
    // safely be enabled later for already immutable receipts, so it must not
    // force a new P10/P11 worker activation merely to browse retained facts.
    expect(loadConfig(p11Env()).FEATURE_RESEARCH_EVIDENCE).toBe("false");
    expect(loadConfig({
      ...p11Env(),
      FEATURE_RESEARCH_EVIDENCE: "true",
    }).FEATURE_RESEARCH_EVIDENCE).toBe("true");
  });
});

describe("P14 Split truth activation guard", () => {
  it("keeps the read-only chronology BFF dark independently of source-side terminal receipts", () => {
    expect(loadConfig(p11Env()).FEATURE_RESEARCH_SPLIT).toBe("false");
    expect(loadConfig({
      ...p11Env(),
      FEATURE_RESEARCH_SPLIT: "true",
    }).FEATURE_RESEARCH_SPLIT).toBe("true");
  });
});

describe("P15 Search truth activation guard", () => {
  it("keeps the fixed-profile Search reader dark independently of P10/P11 worker flags", () => {
    expect(loadConfig(p11Env()).FEATURE_RESEARCH_SEARCH).toBe("false");
    expect(loadConfig({
      ...p11Env(),
      FEATURE_RESEARCH_SEARCH: "true",
    }).FEATURE_RESEARCH_SEARCH).toBe("true");
  });
});

describe("P16 Freeze / integrity activation guard", () => {
  it("stays dark independently while allowing only a retained immutable-binding reader", () => {
    expect(loadConfig(p11Env()).FEATURE_RESEARCH_FREEZE).toBe("false");
    expect(loadConfig({
      ...p11Env(),
      FEATURE_RESEARCH_FREEZE: "true",
    }).FEATURE_RESEARCH_FREEZE).toBe("true");
  });
});

describe("P17 route-aware Replay activation guard", () => {
  it("stays dark by default and cannot expose its retained evidence reader without P13", () => {
    expect(loadConfig(p11Env()).FEATURE_RESEARCH_REPLAY).toBe("false");
    expect(() => loadConfig({
      ...p11Env(),
      FEATURE_RESEARCH_REPLAY: "true",
    })).toThrow(/FEATURE_RESEARCH_REPLAY=true requires FEATURE_RESEARCH_EVIDENCE=true/);
    expect(loadConfig({
      ...p11Env(),
      FEATURE_RESEARCH_EVIDENCE: "true",
      FEATURE_RESEARCH_REPLAY: "true",
    }).FEATURE_RESEARCH_REPLAY).toBe("true");
  });
});

describe("P18 Report / reproducible export activation guard", () => {
  it("stays dark by default and requires every sealed P13--P17 reader before its report surface can be admitted", () => {
    expect(loadConfig(p11Env()).FEATURE_RESEARCH_REPORTS).toBe("false");
    expect(() => loadConfig({
      ...p11Env(), FEATURE_RESEARCH_REPORTS: "true",
    })).toThrow(/FEATURE_RESEARCH_REPORTS=true requires/);
    const config = loadConfig({
      ...p11Env(), FEATURE_RESEARCH_EVIDENCE: "true", FEATURE_RESEARCH_SPLIT: "true",
      FEATURE_RESEARCH_SEARCH: "true", FEATURE_RESEARCH_FREEZE: "true",
      FEATURE_RESEARCH_REPLAY: "true", FEATURE_RESEARCH_REPORTS: "true",
    });
    expect(config.RESEARCH_REPORT_EXPORT_MAXIMUM_BYTES).toBe(512 * 1024);
    expect(config.RESEARCH_REPORT_EXPORT_LEASE_SECONDS).toBe(90);
  });
});

describe("P20 Compare activation guard", () => {
  it("stays dark by default and requires the retained Library, Evidence and Split readers", () => {
    expect(loadConfig(p11Env()).FEATURE_RESEARCH_COMPARE).toBe("false");
    expect(() => loadConfig({
      ...p11Env(), FEATURE_RESEARCH_COMPARE: "true",
    })).toThrow(/FEATURE_RESEARCH_COMPARE=true requires/);
    expect(loadConfig({
      ...p11Env(),
      FEATURE_RESEARCH_RUN_LIBRARY: "true",
      FEATURE_RESEARCH_EVIDENCE: "true",
      FEATURE_RESEARCH_SPLIT: "true",
      FEATURE_RESEARCH_COMPARE: "true",
    }).FEATURE_RESEARCH_COMPARE).toBe("true");
  });
});

describe("P21 Release Candidate local-seal activation guard", () => {
  it("stays dark by default and requires retained Report plus Lineage definitions", () => {
    expect(loadConfig(p11Env()).FEATURE_RESEARCH_RELEASE_CANDIDATES).toBe("false");
    expect(() => loadConfig({
      ...p11Env(), FEATURE_RESEARCH_RELEASE_CANDIDATES: "true",
    })).toThrow(/FEATURE_RESEARCH_RELEASE_CANDIDATES=true requires/);
    expect(loadConfig({
      ...p11Env(),
      FEATURE_RESEARCH_EVIDENCE: "true", FEATURE_RESEARCH_SPLIT: "true",
      FEATURE_RESEARCH_SEARCH: "true", FEATURE_RESEARCH_FREEZE: "true",
      FEATURE_RESEARCH_REPLAY: "true", FEATURE_RESEARCH_REPORTS: "true",
      FEATURE_RESEARCH_RUN_LIBRARY: "true", FEATURE_RESEARCH_LINEAGE: "true",
      FEATURE_RESEARCH_RELEASE_CANDIDATES: "true",
    }).FEATURE_RESEARCH_RELEASE_CANDIDATES).toBe("true");
  });

  it("keeps P22 publication intake dark by default and only behind the P21 composer", () => {
    const p21 = {
      ...p11Env(),
      FEATURE_RESEARCH_EVIDENCE: "true", FEATURE_RESEARCH_SPLIT: "true",
      FEATURE_RESEARCH_SEARCH: "true", FEATURE_RESEARCH_FREEZE: "true",
      FEATURE_RESEARCH_REPLAY: "true", FEATURE_RESEARCH_REPORTS: "true",
      FEATURE_RESEARCH_RUN_LIBRARY: "true", FEATURE_RESEARCH_LINEAGE: "true",
      FEATURE_RESEARCH_RELEASE_CANDIDATES: "true",
    };
    expect(loadConfig(p21).FEATURE_RESEARCH_RELEASE_CANDIDATE_PUBLICATION).toBe("false");
    expect(() => loadConfig({
      ...p11Env(), FEATURE_RESEARCH_RELEASE_CANDIDATE_PUBLICATION: "true",
    })).toThrow(/FEATURE_RESEARCH_RELEASE_CANDIDATE_PUBLICATION=true requires FEATURE_RESEARCH_RELEASE_CANDIDATES=true/);
    expect(loadConfig({ ...p21, FEATURE_RESEARCH_RELEASE_CANDIDATE_PUBLICATION: "true" })
      .FEATURE_RESEARCH_RELEASE_CANDIDATE_PUBLICATION).toBe("true");
  });
});

describe("Execution realtime feature dependencies", () => {
  const executionEdgeEnv = (): NodeJS.ProcessEnv => ({
    ...baseEnv(),
    QUERY_CURSOR_KEYS_JSON:
      '{"query-k1":"query-realtime-test-key-that-is-longer-than-thirty-two-bytes"}',
    GOVERNANCE_APPLY_KEYS_JSON:
      '{"governance-k1":"governance-realtime-test-key-longer-than-thirty-two-bytes"}',
    FEATURE_EXECUTION_EDGE: "true",
    EXECUTION_EDGE_PRIVATE_KEY_FILE: "/run/secrets/execution-edge/delegation.pem",
    EXECUTION_EDGE_CA_FILE: "/run/secrets/execution-edge/ca.crt",
    EXECUTION_EDGE_CLIENT_CERT_FILE: "/run/secrets/execution-edge/client.crt",
    EXECUTION_EDGE_CLIENT_KEY_FILE: "/run/secrets/execution-edge/client.key",
  });

  it("rejects realtime when the commissioned shadow query and screen are not active", () => {
    expect(() => loadConfig({
      ...executionEdgeEnv(),
      FEATURE_EXECUTION_REALTIME_SSE: "true",
    })).toThrow(/requires FEATURE_EXECUTION_SHADOW_QUERY=true/);
  });

  it("accepts realtime only with the complete N07 read path", () => {
    const config = loadConfig({
      ...executionEdgeEnv(),
      FEATURE_EXECUTION_REALTIME_SSE: "true",
      FEATURE_EXECUTION_SHADOW_QUERY: "true",
      FEATURE_EXECUTION_PAPER_WORKBENCH_SHADOW: "true",
    });

    expect(config.FEATURE_EXECUTION_REALTIME_SSE).toBe("true");
  });
});

describe("P4-D DNSE paper-profile taxonomy config (owner-approved 2026-09-03)", () => {
  const edgeCommon = {
    QUERY_CURSOR_KEYS_JSON:
      '{"query-k1":"query-taxonomy-test-key-that-is-longer-than-thirty-two-bytes"}',
    GOVERNANCE_APPLY_KEYS_JSON:
      '{"governance-k1":"governance-taxonomy-test-key-longer-than-thirty-two-b"}',
    FEATURE_EXECUTION_EDGE: "true",
    EXECUTION_EDGE_PRIVATE_KEY_FILE: "/tmp/delegation.pem",
    EXECUTION_EDGE_CA_FILE: "/tmp/ca.pem",
    EXECUTION_EDGE_CLIENT_CERT_FILE: "/tmp/client.pem",
    EXECUTION_EDGE_CLIENT_KEY_FILE: "/tmp/client-key.pem",
  };

  it("fails closed when the DNSE flag is on without its own origin, profile and audience", () => {
    expect(() => loadConfig({
      ...baseEnv(),
      ...edgeCommon,
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_DNSE: "true",
    })).toThrow(/EXECUTION_EDGE_PAPER_DNSE_ORIGIN.*EXECUTION_EDGE_PAPER_DNSE_PROFILE_ID.*EXECUTION_EDGE_PAPER_DNSE_AUDIENCE/);
  });

  it("pins the DNSE profile and audience to the published taxonomy words", () => {
    expect(() => loadConfig({
      ...baseEnv(),
      ...edgeCommon,
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_DNSE: "true",
      EXECUTION_EDGE_PAPER_DNSE_ORIGIN: "https://paper-dnse.execution.internal",
      EXECUTION_EDGE_PAPER_DNSE_PROFILE_ID: "PAPER_DNSE_OTHER",
      EXECUTION_EDGE_PAPER_DNSE_AUDIENCE: "portal-execution-edge-paper-dnse",
    })).toThrow(/profile and audience must match the N13B pins/);
  });

  it("loads a complete DNSE profile configuration beside the BINANCE paper profile", () => {
    const config = loadConfig({
      ...baseEnv(),
      ...edgeCommon,
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_DNSE: "true",
      EXECUTION_EDGE_PAPER_DNSE_ORIGIN: "https://paper-dnse.execution.internal",
      EXECUTION_EDGE_PAPER_DNSE_PROFILE_ID: "PAPER_DNSE_VNM",
      EXECUTION_EDGE_PAPER_DNSE_AUDIENCE: "portal-execution-edge-paper-dnse",
    });
    expect(config.EXECUTION_EDGE_PAPER_DNSE_PROFILE_ID).toBe("PAPER_DNSE_VNM");
    expect(config.FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_DNSE).toBe("true");
  });

  it("stays inert by default — the flag defaults off", () => {
    expect(loadConfig({ ...baseEnv(), ...edgeCommon, FEATURE_EXECUTION_EDGE: "false" }).FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_DNSE).toBe("false");
  });
});

describe("OKX Paper profile config (owner decision 2026-11-18, staged groundwork, flag off)", () => {
  const edgeCommon = {
    QUERY_CURSOR_KEYS_JSON:
      '{"query-k1":"query-taxonomy-test-key-that-is-longer-than-thirty-two-bytes"}',
    GOVERNANCE_APPLY_KEYS_JSON:
      '{"governance-k1":"governance-taxonomy-test-key-longer-than-thirty-two-b"}',
    FEATURE_EXECUTION_EDGE: "true",
    EXECUTION_EDGE_PRIVATE_KEY_FILE: "/tmp/delegation.pem",
    EXECUTION_EDGE_CA_FILE: "/tmp/ca.pem",
    EXECUTION_EDGE_CLIENT_CERT_FILE: "/tmp/client.pem",
    EXECUTION_EDGE_CLIENT_KEY_FILE: "/tmp/client-key.pem",
  };

  it("fails closed when the OKX flag is on without its own origin, profile and audience", () => {
    expect(() => loadConfig({
      ...baseEnv(),
      ...edgeCommon,
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "true",
    })).toThrow(/EXECUTION_EDGE_PAPER_OKX_ORIGIN.*EXECUTION_EDGE_PAPER_OKX_PROFILE_ID.*EXECUTION_EDGE_PAPER_OKX_AUDIENCE/);
  });

  it("pins the OKX profile and audience to PAPER_OKX_SWAP / portal-execution-edge-paper-okx", () => {
    expect(() => loadConfig({
      ...baseEnv(),
      ...edgeCommon,
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "true",
      EXECUTION_EDGE_PAPER_OKX_ORIGIN: "https://paper-okx.execution.internal",
      EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: "PAPER_OKX_OTHER",
      EXECUTION_EDGE_PAPER_OKX_AUDIENCE: "portal-execution-edge-paper-okx",
    })).toThrow(/profile and audience must match the N13B pins/);
    expect(() => loadConfig({
      ...baseEnv(),
      ...edgeCommon,
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "true",
      EXECUTION_EDGE_PAPER_OKX_ORIGIN: "https://paper-okx.execution.internal",
      EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: "PAPER_OKX_SWAP",
      EXECUTION_EDGE_PAPER_OKX_AUDIENCE: "portal-execution-edge-paper",
    })).toThrow(/profile and audience must match the N13B pins/);
  });

  it("loads a complete OKX profile configuration and stays inert by default", () => {
    const config = loadConfig({
      ...baseEnv(),
      ...edgeCommon,
      FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "true",
      EXECUTION_EDGE_PAPER_OKX_ORIGIN: "https://paper-okx.execution.internal",
      EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: "PAPER_OKX_SWAP",
      EXECUTION_EDGE_PAPER_OKX_AUDIENCE: "portal-execution-edge-paper-okx",
    });
    expect(config.EXECUTION_EDGE_PAPER_OKX_PROFILE_ID).toBe("PAPER_OKX_SWAP");
    expect(config.FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX).toBe("true");
    expect(loadConfig({ ...baseEnv(), ...edgeCommon, FEATURE_EXECUTION_EDGE: "false" }).FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX).toBe("false");
  });
});

describe("Paper read profile (owner decision 2026-11-18: OKX is the Paper default where it exists)", () => {
  const okx = {
    FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "true",
    EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: "PAPER_OKX_SWAP",
    EXECUTION_EDGE_PAPER_PROFILE_ID: "PAPER_BINANCE_USDM",
  } as const;

  it("defaults to OKX when the OKX profile is enabled and wired", () => {
    expect(paperReadProfileId(okx)).toBe("PAPER_OKX_SWAP");
  });

  it("stays on the BINANCE Paper profile where OKX is off or unwired", () => {
    expect(paperReadProfileId({ ...okx, FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "false" })).toBe("PAPER_BINANCE_USDM");
    expect(paperReadProfileId({ ...okx, EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: undefined })).toBe("PAPER_BINANCE_USDM");
    expect(paperReadProfileId({})).toBeUndefined();
  });

  it("lets an explicit choice move the read side back to BINANCE", () => {
    expect(paperReadProfileId({ ...okx, EXECUTION_PAPER_READ_PROFILE_ID: "PAPER_BINANCE_USDM" })).toBe("PAPER_BINANCE_USDM");
  });

  it("refuses an explicit OKX read profile without the OKX profile wired", () => {
    expect(() => loadConfig({
      ...baseEnv(),
      EXECUTION_PAPER_READ_PROFILE_ID: "PAPER_OKX_SWAP",
    })).toThrow(/EXECUTION_PAPER_READ_PROFILE_ID=PAPER_OKX_SWAP requires/);
  });

  it("rejects a profile id that is not a known Paper family", () => {
    expect(() => loadConfig({ ...baseEnv(), EXECUTION_PAPER_READ_PROFILE_ID: "PAPER_DNSE_VNM" })).toThrow();
  });
});

describe("Paper read allow-list (option B: per-request profile selection)", () => {
  const both = {
    FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "true",
    EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: "PAPER_OKX_SWAP",
    EXECUTION_EDGE_PAPER_PROFILE_ID: "PAPER_BINANCE_USDM",
    EXECUTION_PAPER_READ_PROFILE_ID: "PAPER_BINANCE_USDM",
  } as const;

  it("defaults to only the current read profile, so nothing changes until an env change", () => {
    expect(paperReadAllowedProfileIds(both)).toEqual(["PAPER_BINANCE_USDM"]);
    expect(resolvePaperReadProfile(both, undefined)).toBe("PAPER_BINANCE_USDM");
    expect(resolvePaperReadProfile(both, "PAPER_OKX_SWAP")).toBeNull();
  });

  it("serves both profiles once the allow-list names them, default first", () => {
    const config = { ...both, EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS: ["PAPER_OKX_SWAP" as const, "PAPER_BINANCE_USDM" as const] };
    expect(paperReadAllowedProfileIds(config)).toEqual(["PAPER_BINANCE_USDM", "PAPER_OKX_SWAP"]);
    expect(resolvePaperReadProfile(config, "PAPER_OKX_SWAP")).toBe("PAPER_OKX_SWAP");
    expect(resolvePaperReadProfile(config, "PAPER_DNSE_VNM")).toBeNull();
    expect(resolvePaperReadProfile(config, undefined)).toBe("PAPER_BINANCE_USDM");
  });

  it("ignores an unwired profile at resolve time and refuses it at load time", () => {
    const off = { ...both, FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "false" as const, EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS: ["PAPER_OKX_SWAP" as const] };
    expect(paperReadAllowedProfileIds(off)).toEqual(["PAPER_BINANCE_USDM"]);
    expect(() => loadConfig({ ...baseEnv(), EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS: "PAPER_OKX_SWAP" }))
      .toThrow(/EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS names PAPER_OKX_SWAP/);
  });

  it("parses a comma list and rejects unknown families", () => {
    expect(() => loadConfig({ ...baseEnv(), EXECUTION_PAPER_READ_ALLOWED_PROFILE_IDS: "PAPER_DNSE_VNM" })).toThrow();
  });
});

describe("Sandbox and Live OKX-first read profiles (Binance retained)", () => {
  const sandbox = {
    FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX_OKX: "true",
    EXECUTION_EDGE_SANDBOX_OKX_PROFILE_ID: "SANDBOX_OKX_SWAP",
    EXECUTION_EDGE_SANDBOX_PROFILE_ID: "SANDBOX_BINANCE_USDM",
  } as const;
  const live = {
    FEATURE_EXECUTION_CURRENT_SOURCE_LIVE_OKX: "true",
    EXECUTION_EDGE_LIVE_OKX_PROFILE_ID: "LIVE_OKX_SWAP",
    EXECUTION_EDGE_LIVE_PROFILE_ID: "LIVE_BINANCE_USDM",
  } as const;

  it("defaults Sandbox and Live to OKX when wired, while staying on Binance if OKX is off", () => {
    expect(sandboxReadProfileId(sandbox)).toBe("SANDBOX_OKX_SWAP");
    expect(liveReadProfileId(live)).toBe("LIVE_OKX_SWAP");
    expect(sandboxReadProfileId({ ...sandbox, FEATURE_EXECUTION_CURRENT_SOURCE_SANDBOX_OKX: "false" })).toBe("SANDBOX_BINANCE_USDM");
    expect(liveReadProfileId({ ...live, FEATURE_EXECUTION_CURRENT_SOURCE_LIVE_OKX: "false" })).toBe("LIVE_BINANCE_USDM");
    expect(environmentReadProfileId({ ...paperConfigFixture(), ...sandbox, ...live }, "sandbox")).toBe("SANDBOX_OKX_SWAP");
    expect(environmentReadProfileId({ ...paperConfigFixture(), ...sandbox, ...live }, "live")).toBe("LIVE_OKX_SWAP");
  });

  it("retains explicit Binance fallback and dual-venue allow-lists", () => {
    const sCfg = {
      ...sandbox,
      EXECUTION_SANDBOX_READ_PROFILE_ID: "SANDBOX_BINANCE_USDM" as const,
      EXECUTION_SANDBOX_READ_ALLOWED_PROFILE_IDS: ["SANDBOX_OKX_SWAP" as const, "SANDBOX_BINANCE_USDM" as const],
    };
    const lCfg = {
      ...live,
      EXECUTION_LIVE_READ_PROFILE_ID: "LIVE_BINANCE_USDM" as const,
      EXECUTION_LIVE_READ_ALLOWED_PROFILE_IDS: ["LIVE_OKX_SWAP" as const, "LIVE_BINANCE_USDM" as const],
    };
    expect(sandboxReadAllowedProfileIds(sCfg)).toEqual(["SANDBOX_BINANCE_USDM", "SANDBOX_OKX_SWAP"]);
    expect(liveReadAllowedProfileIds(lCfg)).toEqual(["LIVE_BINANCE_USDM", "LIVE_OKX_SWAP"]);
    expect(resolveSandboxReadProfile(sCfg, "SANDBOX_OKX_SWAP")).toBe("SANDBOX_OKX_SWAP");
    expect(resolveLiveReadProfile(lCfg, "LIVE_OKX_SWAP")).toBe("LIVE_OKX_SWAP");
  });

  it("refuses explicit Sandbox or Live OKX read profiles without OKX wired", () => {
    expect(() => loadConfig({ ...baseEnv(), EXECUTION_SANDBOX_READ_PROFILE_ID: "SANDBOX_OKX_SWAP" }))
      .toThrow(/EXECUTION_SANDBOX_READ_PROFILE_ID=SANDBOX_OKX_SWAP requires/);
    expect(() => loadConfig({ ...baseEnv(), EXECUTION_LIVE_READ_PROFILE_ID: "LIVE_OKX_SWAP" }))
      .toThrow(/EXECUTION_LIVE_READ_PROFILE_ID=LIVE_OKX_SWAP requires/);
  });
});

function paperConfigFixture() {
  return {
    FEATURE_EXECUTION_CURRENT_SOURCE_PAPER_OKX: "true",
    EXECUTION_EDGE_PAPER_OKX_PROFILE_ID: "PAPER_OKX_SWAP",
    EXECUTION_EDGE_PAPER_PROFILE_ID: "PAPER_BINANCE_USDM",
  } as const;
}
