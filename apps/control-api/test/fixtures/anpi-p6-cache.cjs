// Independent capability-cache process. Real PostgreSQL; SCRIPTED test adapter.
const path = require("node:path");
const readline = require("node:readline");
const { Pool } = require("pg");
const base = path.join(process.cwd(), "dist/ai-native");
const { AiNativeProviderRepository } = require(path.join(base, "provider/provider.repository.js"));
const { AiNativeSessionRepository } = require(path.join(base, "session.repository.js"));
const { AiNativeActorContextService } = require(path.join(base, "provider/actor-context.js"));
const { AiNativeCapabilityService } = require(path.join(base, "provider/capability.service.js"));
const { ProviderTestAdapter } = require(path.join(base, "provider/conformance/test-adapter.js"));
let pool, service, adapter, time;
const output = value => process.stdout.write(JSON.stringify(value) + "\n");
let pending = Promise.resolve();
readline.createInterface({ input: process.stdin }).on("line", line => {
  pending = pending.then(async () => {
    const x = JSON.parse(line);
    if (x.action === "init") {
      pool = new Pool({ connectionString: x.url, max: 3, connectionTimeoutMillis: 3000 });
      const store = new AiNativeProviderRepository(pool, new AiNativeSessionRepository(pool));
      adapter = new ProviderTestAdapter(() => []); time = x.time;
      service = new AiNativeCapabilityService(adapter, new AiNativeActorContextService(store), { now: () => time }, {
        FEATURE_AI_NATIVE_PROVIDER: "true", AI_NATIVE_EGRESS_POLICY: "", AI_NATIVE_DEFAULT_MODEL_PROFILE: "",
        AI_NATIVE_CAPABILITY_TTL_MS: 3600000, AI_NATIVE_BRIDGE_CALL_TIMEOUT_MS: 3000,
      }, store);
      output({ status: "READY", pid: process.pid });
    } else if (x.action === "read") {
      const read = await service.read(x.workspace, x.actor);
      output({ status: "PASS", pid: process.pid, queries: adapter.capabilityQueries.length,
        source: read.source, absence: read.absence, as_of: read.asOfUtcMs });
    } else if (x.action === "invalidate") {
      time = x.time;
      await service.invalidatePersisted({ workspaceId: x.workspace, actorUserId: x.actor }, x.reason);
      output({ status: "INVALIDATED", pid: process.pid });
    } else if (x.action === "close") { await pool.end(); output({ status: "CLOSED" }); process.exit(0); }
    else throw new Error("unknown action");
  }).catch(() => { output({ status: "FAILED" }); process.exitCode = 1; });
});
process.on("SIGTERM", () => { pool?.end().finally(() => process.exit(0)); });
setTimeout(() => process.exit(99), 60000).unref();
