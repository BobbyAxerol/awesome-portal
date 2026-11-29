#!/usr/bin/env node
/**
 * Unit test for scripts/quantbt-e2e-acceptance.mjs using a local loopback mock
 * HTTP server. Proves ONLY runner contract correctness, fail-closed checks,
 * receipt schema compatibility with quantbt-surface-fingerprint.py, and zero
 * secret leakage — NEVER substitutes for a real Dev/Replica/Cell E2E run.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parseArgs, runAcceptance } from "./quantbt-e2e-acceptance.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
const FINGERPRINT_SCRIPT = resolve(__dirname, "quantbt-surface-fingerprint.py");
const SECRET_SENTINEL = "TEST_ONLY_NEVER_LEAK_SECRET_987654";

const VALID_GATES = [
  { n: 1, name: "contract-complete", state: "PASS", message: "Contract fields are complete.", ms: 1 },
  { n: 2, name: "entrypoint-importable", state: "PASS", message: "Restricted-definition sandbox loaded the entrypoint without calling strategy code.", ms: 1 },
  { n: 3, name: "digest-unique", state: "PASS", message: "Source digest is not registered in this workspace.", ms: 1 },
  { n: 4, name: "parameter-space-sane", state: "PASS", message: "parameter_space is sane (2 declared parameters, maximum 12).", ms: 1 },
  { n: 5, name: "determinism-declared", state: "PASS", message: "determinism.seed_required is declared.", ms: 1 },
  { n: 6, name: "data-contract-known", state: "PASS", message: "Data contract is within the published P04 candle columns and interval syntax.", ms: 1 },
  { n: 7, name: "no-lookahead-static-scan", state: "PASS", message: "Static scan found no configured future-data heuristic.", ms: 1 },
];

const FORBIDDEN_IMPORT_GATES = [
  { n: 1, name: "contract-complete", state: "PASS", message: "Contract fields are complete.", ms: 1 },
  {
    n: 2,
    name: "entrypoint-importable",
    state: "FAIL",
    quarantine_code: "QUARANTINED_ENTRYPOINT",
    message: "Top-level imports are not permitted in the single-file v1 contract.",
    ms: 1,
  },
  { n: 3, name: "digest-unique", state: "SKIPPED", message: "SKIPPED because a prior gate failed; no provisional registration is available.", ms: 0 },
  { n: 4, name: "parameter-space-sane", state: "SKIPPED", message: "SKIPPED because a prior gate failed; no provisional registration is available.", ms: 0 },
  { n: 5, name: "determinism-declared", state: "SKIPPED", message: "SKIPPED because a prior gate failed; no provisional registration is available.", ms: 0 },
  { n: 6, name: "data-contract-known", state: "SKIPPED", message: "SKIPPED because a prior gate failed; no provisional registration is available.", ms: 0 },
  { n: 7, name: "no-lookahead-static-scan", state: "SKIPPED", message: "SKIPPED because a prior gate failed; no provisional registration is available.", ms: 0 },
];

function startMockServer({
  buildCommit,
  buildDirty = false,
  expectedOrigin = null,
  validGateOverride = null,
  invalidGateOverride = null,
}) {
  let runSeq = 0;
  let sourceSeq = 0;
  let loggedOut = false;
  const parsedSources = new Map();
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : {};
      const url = new URL(req.url, "http://127.0.0.1");
      const send = (code, payload, extraHeaders = {}) => {
        res.writeHead(code, { "content-type": "application/json", ...extraHeaders });
        res.end(JSON.stringify(payload));
      };
      if (expectedOrigin && req.headers.origin !== expectedOrigin) {
        return send(403, { error: { code: "ORIGIN_DENIED", origin: req.headers.origin ?? null } });
      }
      if (url.pathname === "/api/control/healthz") {
        return send(200, { status: "ok", build_commit: buildCommit, build_dirty: buildDirty });
      }
      if (url.pathname === "/api/control/readyz") {
        return send(200, { status: "ready", auth_mode: "dev", dependencies: { postgres: "ready" } });
      }
      if (url.pathname === "/api/auth/login") {
        return send(
          201,
          { ok: true },
          { "set-cookie": ["__Host-portal_csrf=csrf_tok_1; Path=/", "__Host-portal_session=sess_1; Path=/"] },
        );
      }
      if (url.pathname === "/api/auth/logout") {
        loggedOut = true;
        return send(201, { ok: true });
      }
      if (url.pathname === "/api/auth/context") {
        return send(200, { state: "AUTHENTICATED", principal: { userId: "usr_test" } });
      }
      if (url.pathname === "/api/v1/research/alphas") {
        return send(200, { entries: [{ alpha_id: "alpha_delta" }] });
      }
      if (url.pathname === "/api/v1/research/alphas/import/parse") {
        const ref = `rasrc_${++sourceSeq}`;
        parsedSources.set(ref, String(body.source_text ?? ""));
        return send(201, {
          schema_version: "research.alpha-source.v1",
          source_file_ref: ref,
          parse_ok: true,
        });
      }
      if (url.pathname === "/api/v1/research/alphas/import/gates") {
        const src = parsedSources.get(body.source_file_ref) ?? "";
        const isForbidden = src.includes("subprocess") || src.includes("import os");
        if (isForbidden) {
          if (invalidGateOverride) return send(200, invalidGateOverride);
          return send(200, {
            schema_version: "research.alpha-import-gates.v1",
            gate_receipt_id: "rgate_forbidden_001",
            source_file_ref: body.source_file_ref,
            all_pass: false,
            gates: FORBIDDEN_IMPORT_GATES,
          });
        }
        if (validGateOverride) return send(200, validGateOverride);
        return send(200, {
          schema_version: "research.alpha-import-gates.v1",
          gate_receipt_id: "rgate_valid_001",
          source_file_ref: body.source_file_ref,
          all_pass: true,
          gates: VALID_GATES,
        });
      }
      if (url.pathname === "/api/v1/research/run-producer/p04-delta/install") {
        return send(200, { alpha_id: "alpha_delta", alpha_version_id: "av_delta_1", replayed: true });
      }
      if (url.pathname === "/api/v1/research/quantbt/atlas") {
        return send(200, {
          atlas: { current_release: { release_id: "quantbt-1.1.1", config_digest: "sha256:abc" } },
        });
      }
      if (url.pathname === "/api/v1/research/datasets/catalog-v2") {
        return send(200, { datasets: [{ dataset_id: "crypto-binance-1m" }] });
      }
      if (url.pathname === "/api/v1/research/preflights") {
        return send(201, { may_create_run: true, preflight_token: `pf_${++runSeq}` });
      }
      if (url.pathname === "/api/v1/research/runs") {
        const id = body.requested_spec.protocol === "advanced" ? "run_wfo_mock_1" : "run_fixed_mock_1";
        return send(201, { run_id: id });
      }
      if (/^\/api\/v1\/research\/runs\/[^/]+\/progress$/.test(url.pathname)) {
        return send(200, { current: { effective_status: "COMPLETED", terminal_materialization: "READY" } });
      }
      if (url.pathname === "/api/v1/quantbt/runs") {
        return send(200, { runs: [{ run_id: "run_fixed_mock_1" }, { run_id: "run_wfo_mock_1" }] });
      }
      if (url.pathname.endsWith("/current-source/evidence")) {
        return send(200, {
          passport: { final_equity: "10425.12" },
          fold_verdicts: { rows: [{ fold: 0, passed: true }] },
          claim: { validation_claim: { value: "selection_adjusted_outer_oos" } },
        });
      }
      if (url.pathname.endsWith("/current-source/evidence/series")) {
        return send(200, { values: [{ month: "2026-07", value: 0.04 }] });
      }
      if (url.pathname.endsWith("/current-source/split")) {
        return send(200, { fold_plan: { folds: [{ id: 0 }, { id: 1 }] } });
      }
      if (url.pathname.endsWith("/current-source/replay")) {
        return send(200, { window_cursor: "cur_01", bars: [1, 2, 3] });
      }
      if (url.pathname.endsWith("/current-source/replay/transitions")) {
        return send(200, { transitions: [{ fold: 1 }] });
      }
      if (url.pathname.endsWith("/report")) {
        return send(200, { status: "READY" });
      }
      if (url.pathname.endsWith("/current-source/search")) {
        return send(200, { ledger: { trials: [{ id: 0 }, { id: 1 }, { id: 2 }] }, selection: { selected_trial_id: 1 } });
      }
      if (url.pathname.endsWith("/compare")) {
        return send(200, { runs: ["run_fixed_mock_1", "run_wfo_mock_1"] });
      }
      if (url.pathname.endsWith("/current-source/freeze")) {
        return send(200, { digest: "sha256:freeze_ok" });
      }
      if (url.pathname.endsWith("/release-candidate")) {
        return send(200, { state: "DRAFT_READY" });
      }
      return send(404, { error: { code: "NOT_FOUND", path: url.pathname } });
    });
  });
  return new Promise((resolvePromise) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolvePromise({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        isLoggedOut: () => loggedOut,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

async function main() {
  const workDir = mkdtempSync(join(tmpdir(), "qb2-runner-test-"));
  const credFile = join(workDir, "cred.json");
  const outFile = join(workDir, "receipt.json");
  writeFileSync(
    credFile,
    JSON.stringify({ username: "qb2-tester", password: SECRET_SENTINEL, email: "qb2@azdag.com" }),
    { mode: 0o600 },
  );
  chmodSync(credFile, 0o600);

  try {
    // Test 1: parseArgs supports --origin (stripping trailing slash) and defaults to null
    const parsedDefault = parseArgs(["--out", outFile]);
    assert.equal(parsedDefault.origin, null);
    const parsedCustom = parseArgs(["--origin", "https://dev.portal.example///", "--out", outFile]);
    assert.equal(parsedCustom.origin, "https://dev.portal.example");

    // Test 2: Happy path with custom --origin on v1.5.0 commit -> emits receipt & inherits to f6b77218a (6/6 REUSED_VERIFIED)
    const mock1 = await startMockServer({
      buildCommit: "fed6cdfd1",
      buildDirty: false,
      expectedOrigin: "https://dev.portal.example",
    });
    try {
      const { receipt, selfVerify } = await runAcceptance({
        baseUrl: mock1.baseUrl,
        origin: "https://dev.portal.example",
        lane: "REAL_E2E_DEV",
        repo: REPO_ROOT,
        expectedCommit: "fed6cdfd1",
        credentialsFile: credFile,
        out: outFile,
        dataset: "crypto-binance-1m",
        symbol: "BTCUSDT",
        timeoutMs: 10_000,
        pollMs: 10,
        allowRcSeal: false,
      });
      assert.equal(mock1.isLoggedOut(), true, "runner must always logout session");
      assert.equal(selfVerify.summary.reused_verified, 6);
      assert.equal(receipt.origin, "https://dev.portal.example");
      assert.equal(receipt.flow_verdicts["QB-F1"], "PASS");
      assert.equal(receipt.flow_verdicts["QB-F6"], "PASS");
      assert.equal(receipt.flow_evidence["QB-F1"].valid_all_pass, true);
      assert.equal(receipt.flow_evidence["QB-F1"].forbidden_contract_gate_state, "PASS");
      assert.equal(receipt.flow_evidence["QB-F1"].forbidden_failed_gate?.name, "entrypoint-importable");

      // Cross-verify receipt directly against v1.5.0 (00e835b6c) and EX-1 (f6b77218a)
      for (const ref of ["00e835b6c", "f6b77218a"]) {
        const res = JSON.parse(
          execFileSync(
            "python3",
            [FINGERPRINT_SCRIPT, "--repo", REPO_ROOT, "verify-receipt", "--receipt", outFile, "--target-ref", ref],
            { encoding: "utf8" },
          ),
        );
        assert.equal(res.summary.reused_verified, 6, `expected 6/6 REUSED_VERIFIED for ${ref}`);
        assert.equal(res.summary.reverify_required, 0);
      }

      // Zero secret/cookie leakage in receipt
      const receiptText = readFileSync(outFile, "utf8");
      assert.equal(receiptText.includes(SECRET_SENTINEL), false, "receipt leaked password");
      assert.equal(receiptText.includes("sess_1"), false, "receipt leaked session cookie");
      assert.equal(receiptText.includes("csrf_tok_1"), false, "receipt leaked csrf cookie");
    } finally {
      await mock1.close();
    }

    // Test 3: Fail-closed when origin does not match server's expectedOrigin (HTTP 403 ORIGIN_DENIED)
    const mockOriginDenied = await startMockServer({
      buildCommit: "fed6cdfd1",
      buildDirty: false,
      expectedOrigin: "https://dev.portal.example",
    });
    try {
      await assert.rejects(
        () =>
          runAcceptance({
            baseUrl: mockOriginDenied.baseUrl,
            lane: "REAL_E2E_DEV",
            repo: REPO_ROOT,
            expectedCommit: "fed6cdfd1",
            credentialsFile: credFile,
            out: outFile,
            dataset: "crypto-binance-1m",
            symbol: "BTCUSDT",
            timeoutMs: 5_000,
            pollMs: 10,
            allowRcSeal: false,
          }),
        /HTTP 403 \(ORIGIN_DENIED\)/,
      );
    } finally {
      await mockOriginDenied.close();
    }

    // Test 4: Fail-closed when server reports build_dirty=true
    const mock2 = await startMockServer({ buildCommit: "fed6cdfd1", buildDirty: true });
    try {
      await assert.rejects(
        () =>
          runAcceptance({
            baseUrl: mock2.baseUrl,
            lane: "REAL_E2E_DEV",
            repo: REPO_ROOT,
            expectedCommit: "fed6cdfd1",
            credentialsFile: credFile,
            out: outFile,
            dataset: "crypto-binance-1m",
            symbol: "BTCUSDT",
            timeoutMs: 5_000,
            pollMs: 10,
            allowRcSeal: false,
          }),
        /build_dirty=true/,
      );
    } finally {
      await mock2.close();
    }

    // Test 5: Fail-closed when valid alpha sample fails any gate
    const mockValidFail = await startMockServer({
      buildCommit: "fed6cdfd1",
      buildDirty: false,
      validGateOverride: {
        schema_version: "research.alpha-import-gates.v1",
        gate_receipt_id: "rgate_valid_bad",
        all_pass: false,
        gates: [
          {
            n: 1,
            name: "contract-complete",
            state: "FAIL",
            quarantine_code: "QUARANTINED_CONTRACT",
            message: "ALPHA_CONTRACT is required.",
            ms: 1,
          },
        ],
      },
    });
    try {
      await assert.rejects(
        () =>
          runAcceptance({
            baseUrl: mockValidFail.baseUrl,
            lane: "REAL_E2E_DEV",
            repo: REPO_ROOT,
            expectedCommit: "fed6cdfd1",
            credentialsFile: credFile,
            out: outFile,
            dataset: "crypto-binance-1m",
            symbol: "BTCUSDT",
            timeoutMs: 5_000,
            pollMs: 10,
            allowRcSeal: false,
          }),
        /valid sample did not pass all gates/,
      );
    } finally {
      await mockValidFail.close();
    }

    // Test 6: Fail-closed when forbidden alpha fails only on contract-complete instead of forbidden import
    const mockContractOnlyFail = await startMockServer({
      buildCommit: "fed6cdfd1",
      buildDirty: false,
      invalidGateOverride: {
        schema_version: "research.alpha-import-gates.v1",
        gate_receipt_id: "rgate_bad_contract_only",
        all_pass: false,
        gates: [
          {
            n: 1,
            name: "contract-complete",
            state: "FAIL",
            quarantine_code: "QUARANTINED_CONTRACT",
            message: "ALPHA_CONTRACT is required.",
            ms: 1,
          },
          { n: 2, name: "entrypoint-importable", state: "SKIPPED", message: "SKIPPED", ms: 0 },
        ],
      },
    });
    try {
      await assert.rejects(
        () =>
          runAcceptance({
            baseUrl: mockContractOnlyFail.baseUrl,
            lane: "REAL_E2E_DEV",
            repo: REPO_ROOT,
            expectedCommit: "fed6cdfd1",
            credentialsFile: credFile,
            out: outFile,
            dataset: "crypto-binance-1m",
            symbol: "BTCUSDT",
            timeoutMs: 5_000,
            pollMs: 10,
            allowRcSeal: false,
          }),
        /contract-complete/,
      );
    } finally {
      await mockContractOnlyFail.close();
    }

    console.log(
      "PASS: test_quantbt_e2e_acceptance (6/6 suites: --origin + 6-flow contract + import/gates enforcement + v1.5.0/f6b77218a inheritance + zero-leak + fail-closed checks)",
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
