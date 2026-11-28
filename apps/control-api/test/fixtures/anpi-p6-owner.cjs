// No-network OS-process journal probe. Native responses are explicitly SCRIPTED.
const fs = require("node:fs");
const path = require("node:path");
const input = JSON.parse(fs.readFileSync(0, "utf8"));
const base = path.join(process.cwd(), "dist/ai-native");
const { EncryptedProviderJournal } = require(path.join(base, "bridge/provider/journal.js"));
const { NativeProviderBridge } = require(path.join(base, "bridge/provider/adapter.js"));
const { ProviderConnections } = require(path.join(base, "bridge/provider/connections.js"));
const output = value => process.stdout.write(JSON.stringify(value) + "\n");
let core;
(async () => {
  let journal;
  try { journal = new EncryptedProviderJournal(input.directory, input.keyFile); }
  catch { output({ status: "OWNER_REFUSED", pid: process.pid }); return; }
  if (input.mode === "probe") { journal.close(); output({ status: "OWNER_ACQUIRED", pid: process.pid }); return; }
  let posts = 0;
  const r = input.request;
  const actors = { resolve: async () => ({ schema_version: "ai_native.actor_context.v1", actor_context_ref: r.actor_context_ref,
    kind: "ATTEMPT", workspace_id: input.connection.workspace_id, actor_user_id: input.connection.actor_user_id,
    attempt_id: r.attempt_id, model_profile_ref: r.model_profile_ref, live: true }) };
  core = new NativeProviderBridge({ journal, now: () => input.now,
    connections: new ProviderConnections([input.connection], actors, { apiKey: async () => "P6_OFFLINE_KEY" }),
    content: { materialize: async () => input.content }, fetch: async (_url, init) => {
      posts++;
      if (input.mode === "inflight") {
        output({ status: "IN_FLIGHT_RESERVED", pid: process.pid, posts });
        setInterval(() => undefined, 1000); return new Promise(() => undefined);
      }
      if (input.mode === "continue") {
        const body = JSON.parse(init.body);
        if (body.messages.at(-1)?.content[0]?.type !== "tool_result") throw new Error("missing persisted answer");
      }
      return new Response(input.wire, { headers: { "content-type": "text/event-stream" } });
    } });
  process.on("SIGTERM", () => { core.onModuleDestroy(); process.exit(0); });
  setTimeout(() => process.exit(99), 30000).unref();
  const handle = input.handle || await core.startTurn(r);
  if (["replay", "continue", "unknown"].includes(input.mode)) {
    await core.resumeTurn({ ...r, resume: { after_sequence: input.cursor || 0, reason: "CONSUMER_RESTART" } });
  }
  const events = [];
  for await (const event of core.streamTurn(handle, { afterSequence: input.cursor || 0 })) events.push(event);
  let accepted = null;
  if (input.mode === "accepted") {
    const card = events.find(e => e.type === "interaction.requested").payload;
    const result = { schema_version: "ai_native.agent_bridge.interaction_result.v1", interaction_id: card.interaction_id,
      task_id: r.task_id, turn_id: r.turn_id, attempt_id: r.attempt_id, actor_context_ref: r.actor_context_ref,
      expected_revision: card.revision, request_key: `${card.interaction_id}:${card.revision}`, effect: "CONTEXT_ONLY",
      response: { kind: "ANSWERED", answers: [{ question_id: "focus", option_ids: ["risk"], free_text: null }] } };
    accepted = await core.submitInteractionResult(handle, result);
    if (!accepted.accepted) throw new Error("answer not accepted");
  }
  output({ status: "PASS", pid: process.pid, posts, handle, events, accepted });
  if (["terminal", "accepted"].includes(input.mode)) setInterval(() => undefined, 1000);
  else core.onModuleDestroy();
})().catch(() => { try { core?.onModuleDestroy(); } catch {} output({ status: "PROBE_FAILED" }); process.exitCode = 1; });
