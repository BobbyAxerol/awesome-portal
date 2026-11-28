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

import { runAcceptance } from "./quantbt-e2e-acceptance.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
const FINGERPRINT_SCRIPT = resolve(__dirname, "quantbt-surface-fingerprint.py");
const SECRET_SENTINEL = "TEST_ONLY_NEVER_LEAK_SECRET_987654";

function startMockServer({ buildCommit, buildDirty = false }) {
  let runSeq = 0;
  let loggedOut = false;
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
        if (String(body.source_text).includes("subprocess")) {
          return send(422, { error: { code: "FORBIDDEN_IMPORT" } });
        }
        return send(201, { source_file_ref: "src_ref_001", valid: true });
      }
      if (url.pathname === "/api/v1/research/alphas/import/gates") {
        return send(200, { status: "PASS", gate_receipt_id: "gate_001" });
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
    // Test 1: Happy path on v1.5.0 commit -> emits receipt & inherits to f6b77218a (6/6 REUSED_VERIFIED)
    const mock1 = await startMockServer({ buildCommit: "fed6cdfd1", buildDirty: false });
    try {
      const { receipt, selfVerify } = await runAcceptance({
        baseUrl: mock1.baseUrl,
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
      assert.equal(receipt.flow_verdicts["QB-F1"], "PASS");
      assert.equal(receipt.flow_verdicts["QB-F6"], "PASS");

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

    // Test 2: Fail-closed when server reports build_dirty=true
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

    console.log("PASS: test_quantbt_e2e_acceptance (2/2 suites, 6-flow contract + v1.5.0/f6b77218a inheritance + zero-leak + fail-closed dirty check)");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
