import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BridgeEvent, BridgeRequest, InteractionResult, TurnHandle } from "../src/ai-native/bridge/contract";
import { NativeProviderBridge } from "../src/ai-native/bridge/provider/adapter";
import { configuredJournal } from "../src/ai-native/bridge/provider/adapter.module";
import { ProviderConnections, type ProviderConnection } from "../src/ai-native/bridge/provider/connections";
import { ASK_USER_TOOL } from "../src/ai-native/bridge/provider/interactions";
import { EncryptedProviderJournal, type ProviderJournal } from "../src/ai-native/bridge/provider/journal";
import { sha256Digest } from "../src/ai-native/context/canonical";
import { BridgeEventSchema } from "../src/ai-native/provider/bridge.schemas";
import type { AiNativeContextMaterialization } from "../src/ai-native/provider/materializer.contract";
import { ValidatingBridge } from "../src/ai-native/provider/validating-bridge";
import { AiNativeMaterializeRefusalError } from "../src/ai-native/provider/materialize/render";

const TURN = "trn_bbbbbbbbbbbbbbbbbbbb", ATTEMPT = "att_bbbbbbbbbbbbbbbbbbbb";
const NOW = Date.parse("2026-11-05T00:00:00Z");
const request: BridgeRequest = { schema_version: "ai_native.agent_bridge.request.v1", task_id: "task_1", turn_id: TURN,
  attempt_id: ATTEMPT, request_key: `${TURN}:${ATTEMPT}`, actor_context_ref: "acx_1", connection_ref: "conn_1",
  model_profile_ref: "profile_1", instruction_pack_ref: "policy_1", context_manifest_ref: "context_1",
  message_bundle_ref: "messages_1", tool_catalog_ref: "tools_1", budget_ref: "budget_1", policy_revision: "policy_1" };
const question = { kind: "clarification", title: "Choose the review focus", questions: [
  { id: "focus", type: "single_choice", prompt: "Which focus?", options: [{ id: "risk", label: "Risk" }, { id: "cost", label: "Cost" }],
    allow_free_text: true, required: true },
] };
function connection(): ProviderConnection {
  return { connection_ref: "conn_1", workspace_id: "ws_1", actor_user_id: "actor_1", provider: "anthropic", model: "test-model",
    model_profile_ref: "profile_1", policy_revision: "policy_1", state: "CONNECTED", connection_owner: "USER",
    credential_owner_ref: "owner_1", billing_owner_ref: "billing_1", auth_mode: "SERVER_HELD_API_KEY", interactions_enabled: true,
    dispatch_grant: { revision: "grant_p3", budget_ref: "budget_1", egress_policy_ref: "egress_1", max_spend_usd: "1",
      max_requests: 10, max_output_tokens: 512, max_input_bytes: 262144, expires_at: "2026-11-07T00:00:00Z",
      pricing_ceiling: { snapshot_ref: "fixture_price", source_ref: "offline_only", expires_at: "2026-11-07T00:00:00Z",
        model_context_tokens: 16000, input_usd_per_million: "1", output_usd_per_million: "1" } } };
}
function materialized(): AiNativeContextMaterialization {
  const text = "Ask for clarification. A reply is context only, never approval.";
  const body = { schema_version: "ai_native.context_materialization.v1" as const, request_key: request.request_key,
    prompt_layout_version: "layout_1", blocks: [{ ref: "policy_1", kind: "TRUSTED_POLICY" as const, stability: "VERSIONED" as const,
      digest: sha256Digest(text), data_class: "PLATFORM_INSTRUCTIONS" as const, content: text, token_estimate: 20, estimate: true as const }],
    messages: [{ seq: 1, role: "USER" as const, turn_id: TURN, tool_call_id: null, data_class: "CONVERSATION" as const,
      content_trust: "USER_TEXT" as const, content: "Ask which review focus I want." }], tools: [], truncated: false as const };
  return { ...body, digest: sha256Digest(body) };
}
const frame = (d: Record<string, unknown>) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`;
function transcript(ask = true, input: unknown = question, name = ASK_USER_TOOL): string {
  return [
    { type: "message_start", message: { id: ask ? "msg_question" : "msg_answer", model: "test-model", content: [], usage: {
      input_tokens: ask ? 20 : 50, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: ask ? { type: "tool_use", name, id: "toolu_question", input: {} } : { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: ask ? { type: "input_json_delta", partial_json: JSON.stringify(input) }
      : { type: "text_delta", text: "I will focus on risk; no approval was granted." } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: ask ? "tool_use" : "end_turn" }, usage: { output_tokens: 30 } },
    { type: "message_stop" },
  ].map(frame).join("");
}
const response = (text: string) => new Response(text, { headers: { "content-type": "text/event-stream" } });
class MemoryJournal implements ProviderJournal {
  value: unknown = null;
  fail = false;
  load() { return structuredClone(this.value); }
  save(value: unknown) { if (this.fail) throw new Error("fixture journal unavailable"); this.value = structuredClone(value); }
  close() { /* Explicit in-memory test double. */ }
}
const roots: string[] = [], cores: NativeProviderBridge[] = [];
afterEach(() => {
  for (const core of cores.splice(0)) core.onModuleDestroy();
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true });
  vi.restoreAllMocks();
});
function disk() {
  const directory = mkdtempSync(join(tmpdir(), "anpi-p3-test-")); roots.push(directory);
  chmodSync(directory, 0o700);
  const keyFile = join(directory, "journal.key"); writeFileSync(keyFile, randomBytes(32), { mode: 0o600 });
  return { directory, keyFile, open: () => new EncryptedProviderJournal(directory, keyFile) };
}
function harness(options: { journal?: ProviderJournal; timeoutMs?: number; edit?: (c: ProviderConnection) => void } = {}) {
  let live = true, now = NOW, contentValue = materialized();
  const c = connection(); options.edit?.(c);
  const actors = { resolve: async () => ({ schema_version: "ai_native.actor_context.v1" as const, actor_context_ref: "acx_1", kind: "ATTEMPT" as const,
    workspace_id: "ws_1", actor_user_id: "actor_1", attempt_id: ATTEMPT, model_profile_ref: "profile_1", live }) };
  const connections = new ProviderConnections([c], actors, { apiKey: async () => "offline-unit-key" });
  const content = { materialize: vi.fn(async () => contentValue) };
  const fetcher = vi.fn<typeof fetch>(async (): Promise<Response> => response(transcript(fetcher.mock.calls.length === 1)));
  const open = (journal = options.journal) => {
    const core = new NativeProviderBridge({ connections, content, journal, fetch: fetcher, now: () => now, timeoutMs: options.timeoutMs ?? 2000 });
    cores.push(core); return core;
  };
  const core = open(), port = new ValidatingBridge(core, { origin: "ADAPTER", timeoutMs: 3000 });
  return { core, port, open, c, connections, fetcher, content, revoke: () => { live = false; }, advance: (ms: number) => { now += ms; },
    alter: () => { const { digest: _, ...body } = contentValue; body.messages[0].content = "changed"; contentValue = { ...body, digest: sha256Digest(body) }; } };
}
async function collect(port: Pick<NativeProviderBridge, "streamTurn">, handle: TurnHandle, afterSequence = 0) {
  const events: BridgeEvent[] = [];
  for await (const event of port.streamTurn(handle, { afterSequence })) { BridgeEventSchema.parse(event); events.push(event); }
  return events;
}
async function first(h: ReturnType<typeof harness>) {
  const handle = await h.port.startTurn(request), events = await collect(h.port, handle);
  const card = events.find(e => e.type === "interaction.requested");
  if (!card || card.type !== "interaction.requested") throw new Error("No question card");
  const result: InteractionResult = { schema_version: "ai_native.agent_bridge.interaction_result.v1", interaction_id: card.payload.interaction_id,
    task_id: request.task_id, turn_id: TURN, attempt_id: ATTEMPT, actor_context_ref: request.actor_context_ref,
    expected_revision: card.payload.revision, request_key: `${card.payload.interaction_id}:${card.payload.revision}`,
    effect: "CONTEXT_ONLY", response: { kind: "ANSWERED", answers: [{ question_id: "focus", option_ids: ["risk"], free_text: null }] } };
  return { handle, events, card, result, last: events.at(-1)! };
}

describe("ANPI-P3 question/reply and turn lifecycle", () => {
  it("asks then continues only after the exact context-only answer is pushed", async () => {
    const h = harness(), f = await first(h);
    expect(f.card.payload).toMatchObject({ task_id: "task_1", effect: "CONTEXT_ONLY", status: "AWAITING_USER", kind: "clarification" });
    expect(f.last).toMatchObject({ type: "turn.completed", payload: { terminal_reason: "AWAITING_INTERACTION", pending_interaction_id: f.card.payload.interaction_id, pending_tool_call_ids: [] } });
    expect(await h.core.getTurnStatus(f.handle)).toMatchObject({ state: "AWAITING_INTERACTION", resumable: false });
    await expect(collect(h.core, f.handle, f.last.sequence)).rejects.toThrow();
    expect(h.fetcher).toHaveBeenCalledTimes(1);
    expect(await h.port.submitInteractionResult(f.handle, f.result)).toEqual({ accepted: true, duplicate: false });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
    const next = await collect(h.port, f.handle, f.last.sequence);
    expect(next[0]).toMatchObject({ type: "turn.started", step_index: 1, payload: { continuation_of: "INTERACTION_RESULT" } });
    expect(next.at(-1)).toMatchObject({ type: "turn.completed", payload: { terminal_reason: "END_TURN" } });
    const all = [...f.events, ...next]; expect(all.map(e => e.sequence)).toEqual(all.map((_, i) => i + 1));
    const body = JSON.parse(String(h.fetcher.mock.calls[1][1]?.body));
    expect(body.messages.at(-1).content[0]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_question", is_error: false });
    expect(JSON.parse(body.messages.at(-1).content[0].content)).toEqual({ effect: "CONTEXT_ONLY", trust: "USER_TEXT", response: f.result.response });
    expect(JSON.stringify(all)).not.toMatch(/toolu_question|offline-unit-key/);
  });
  it("offers no control tool unless explicitly opted in, and leaves other providers text-only", async () => {
    const h = harness({ edit: c => { delete c.interactions_enabled; } });
    const cap = await h.core.getCapabilities({ connectionRef: "conn_1", actorContextRef: "acx_1" });
    expect(cap.model_profiles[0].features.tool_calling).toBe(false);
    expect(() => harness({ edit: c => { c.provider = "openai"; } })).toThrow();
    expect(() => harness({ edit: c => { c.provider = "deepseek"; } })).toThrow();
    const active = harness(), f = await first(active);
    const body = JSON.parse(String(active.fetcher.mock.calls[0][1]?.body));
    expect(body.tools.map((t: { name: string }) => t.name)).toEqual([ASK_USER_TOOL]);
    expect(await active.core.getTurnStatus(f.handle)).toMatchObject({ state: "AWAITING_INTERACTION" });
  });
  it.each(["interaction_id", "task_id", "turn_id", "attempt_id", "actor_context_ref", "request_key"] as const)("refuses reply with wrong %s", async field => {
    const h = harness(), f = await first(h);
    expect(await h.core.submitInteractionResult(f.handle, { ...f.result, [field]: "wrong" })).toMatchObject({ code: "MALFORMED_TOOL_CALL" });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(["revision", "unknown-question", "unknown-option", "multiple-single", "skip-required", "approval", "duplicate-answer"])("refuses %s reply without egress", async mode => {
    const h = harness(), f = await first(h), bad = structuredClone(f.result);
    if (mode === "revision") bad.expected_revision++;
    if (mode === "approval") (bad as unknown as { effect: string }).effect = "GRANT_ONE_ANALYSIS";
    if (mode === "skip-required") bad.response = { kind: "SKIPPED" };
    else if (bad.response.kind === "ANSWERED") {
      if (mode === "unknown-question") bad.response.answers[0].question_id = "other";
      if (mode === "unknown-option") bad.response.answers[0].option_ids = ["approve"];
      if (mode === "multiple-single") bad.response.answers[0].option_ids = ["risk", "cost"];
      if (mode === "duplicate-answer") bad.response.answers.push(structuredClone(bad.response.answers[0]));
    }
    expect(await h.core.submitInteractionResult(f.handle, bad)).toMatchObject({ code: "MALFORMED_TOOL_CALL" });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it("acknowledges an identical active submission once and refuses a differing replay", async () => {
    const h = harness(), f = await first(h);
    expect(await h.core.submitInteractionResult(f.handle, f.result)).toMatchObject({ accepted: true, duplicate: false });
    expect(await h.core.submitInteractionResult(f.handle, f.result)).toMatchObject({ accepted: true, duplicate: true });
    const changed = structuredClone(f.result); if (changed.response.kind === "ANSWERED") changed.response.answers[0].option_ids = ["cost"];
    expect(await h.core.submitInteractionResult(f.handle, changed)).toMatchObject({ code: "MALFORMED_TOOL_CALL" });
    await collect(h.core, f.handle, f.last.sequence); expect(h.fetcher).toHaveBeenCalledTimes(2);
    expect(await h.core.submitInteractionResult(f.handle, f.result)).not.toMatchObject({ accepted: true });
  });
  it("accepts a genuinely optional skipped clarification", async () => {
    const h = harness(), input = structuredClone(question); input.questions[0].required = false;
    h.fetcher.mockImplementationOnce(async () => response(transcript(true, input)));
    const f = await first(h);
    expect(await h.core.submitInteractionResult(f.handle, { ...f.result, response: { kind: "SKIPPED" } })).toMatchObject({ accepted: true });
    await collect(h.core, f.handle, f.last.sequence); expect(h.fetcher).toHaveBeenCalledTimes(2);
  });
  it("Stop while waiting closes only the model turn and rejects late answers", async () => {
    const h = harness(), f = await first(h);
    expect(await h.core.cancelModelTurn(f.handle, "USER")).toMatchObject({ provider_stop: "BEST_EFFORT", quantbt_effect: "NONE_MODEL_TURN_ONLY" });
    expect(await h.core.getTurnStatus(f.handle)).toMatchObject({ state: "CANCELLED" });
    expect(await h.core.submitInteractionResult(f.handle, f.result)).not.toMatchObject({ accepted: true });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it("refuses expired suspension, revoked actor and changed context without a new request", async () => {
    const expired = harness(), f = await first(expired); expired.advance(3_600_001);
    expect(await expired.core.submitInteractionResult(f.handle, f.result)).toMatchObject({ code: "TIMEOUT" });
    const revoked = harness(), r = await first(revoked); revoked.revoke();
    expect(await revoked.core.submitInteractionResult(r.handle, r.result)).toMatchObject({ code: "AUTH_REVOKED" });
    expect(await revoked.core.getTurnStatus(r.handle)).toMatchObject({ state: "UNKNOWN", last_sequence: 0 });
    const changed = harness(), c = await first(changed); changed.alter();
    expect(await changed.core.submitInteractionResult(c.handle, c.result)).not.toMatchObject({ accepted: true });
    for (const h of [expired, revoked, changed]) expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it("times out a stuck transport once, preserving unknown request outcome and usage", async () => {
    const h = harness({ timeoutMs: 20 });
    h.fetcher.mockImplementation(async () => new Promise<Response>(() => undefined));
    const handle = await h.core.startTurn(request), events = await collect(h.core, handle);
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", payload: { error: { code: "TIMEOUT", side_effect_state: "UNKNOWN", consumer_action: "RECONCILE_RECEIPTS_FIRST" } } });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it("serializes submission and does not accept a reply after Stop during its pull", async () => {
    const h = harness(), f = await first(h);
    let release!: () => void, entered!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    h.content.materialize.mockImplementationOnce(async () => { entered(); await new Promise<void>(resolve => { release = resolve; }); return materialized(); });
    const firstSubmit = h.core.submitInteractionResult(f.handle, f.result); await waiting;
    expect(await h.core.submitInteractionResult(f.handle, f.result)).not.toMatchObject({ accepted: true });
    await h.core.cancelModelTurn(f.handle, "USER"); release();
    expect(await firstSubmit).not.toMatchObject({ accepted: true });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it("rechecks conversation consent before accepting an answer and before its dispatch", async () => {
    const h = harness(), f = await first(h);
    h.content.materialize.mockRejectedValueOnce(new AiNativeMaterializeRefusalError("EGRESS_CONSENT_REQUIRED", "fixture consent revoked"));
    expect(await h.core.submitInteractionResult(f.handle, f.result)).toMatchObject({ code: "CAPABILITY_UNSUPPORTED", consumer_action: "WAIT_USER" });
    expect(await h.core.submitInteractionResult(f.handle, f.result)).toMatchObject({ accepted: true });
    h.content.materialize.mockRejectedValueOnce(new AiNativeMaterializeRefusalError("EGRESS_CONSENT_REQUIRED", "fixture consent revoked"));
    expect((await collect(h.core, f.handle, f.last.sequence)).at(-1)).toMatchObject({ type: "turn.failed", payload: { error: { consumer_action: "WAIT_USER" } } });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(["approval-kind", "approval-effect", "duplicate-question", "unknown-tool"])("rejects %s native card", async mode => {
    const h = harness(), input = structuredClone(question) as Record<string, unknown>;
    if (mode === "approval-kind") input.kind = "approval";
    if (mode === "approval-effect") input.effect = "GRANT_ONE_ANALYSIS";
    if (mode === "duplicate-question") input.questions = [question.questions[0], question.questions[0]];
    h.fetcher.mockImplementationOnce(async () => response(transcript(true, input, mode === "unknown-tool" ? "execute_anything" : ASK_USER_TOOL)));
    const events = await collect(h.core, await h.core.startTurn(request));
    expect(events.some(e => e.type === "interaction.requested" || e.type === "tool.call.completed")).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: "turn.failed", payload: { error: { code: "MALFORMED_TOOL_CALL" } } });
  });
});

describe("ANPI-P3 encrypted durable sequence and budget", () => {
  it("persists a reservation before dispatch, replays without another request, and resumes after owner handoff", async () => {
    const files = disk(), journal = files.open(), h = harness({ journal }), f = await first(h);
    expect(await h.core.getTurnStatus(f.handle)).toMatchObject({ state: "AWAITING_INTERACTION", resumable: true });
    const cipher = readFileSync(join(files.directory, "turns.enc"), "utf8");
    expect(cipher).not.toMatch(/Choose the review focus|offline-unit-key|toolu_question|input_tokens/);
    h.core.onModuleDestroy();
    const restored = h.open(files.open());
    await restored.resumeTurn({ ...request, resume: { after_sequence: f.last.sequence - 1, reason: "CONSUMER_RESTART" } });
    expect(await collect(restored, f.handle, f.last.sequence - 1)).toEqual([f.last]);
    expect(h.fetcher).toHaveBeenCalledTimes(1);
    expect(await restored.submitInteractionResult(f.handle, f.result)).toMatchObject({ accepted: true, duplicate: false });
    await collect(restored, f.handle, f.last.sequence);
    expect(h.fetcher).toHaveBeenCalledTimes(2);
  });
  it("does not refund or reuse a dispatch allowance after restart", async () => {
    const journal = new MemoryJournal(), h = harness({ journal, edit: c => { c.dispatch_grant!.max_requests = 1; } }), f = await first(h);
    const saved = journal.value as { reservations: [string, { requests: number }][] };
    expect(saved.reservations[0][1].requests).toBe(1);
    h.core.onModuleDestroy(); const restored = h.open(journal);
    expect(await restored.submitInteractionResult(f.handle, f.result)).toMatchObject({ accepted: true });
    const next = await collect(restored, f.handle, f.last.sequence);
    expect(next.at(-1)).toMatchObject({ type: "turn.failed", payload: { error: { code: "QUOTA_EXCEEDED" } } });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it("restores the encrypted pending question in a different OS process without repeating its first request", async () => {
    const files = disk(), h = harness({ journal: files.open() }), f = await first(h);
    h.core.onModuleDestroy();
    const script = `
      const assert=require('node:assert/strict'),fs=require('node:fs');
      const x=JSON.parse(fs.readFileSync(0,'utf8'));
      const {NativeProviderBridge}=require(x.base+'/adapter');
      const {ProviderConnections}=require(x.base+'/connections');
      const {EncryptedProviderJournal}=require(x.base+'/journal');
      let calls=0;
      const actors={resolve:async()=>({schema_version:'ai_native.actor_context.v1',actor_context_ref:'acx_1',kind:'ATTEMPT',workspace_id:'ws_1',actor_user_id:'actor_1',attempt_id:x.request.attempt_id,model_profile_ref:'profile_1',live:true})};
      const core=new NativeProviderBridge({connections:new ProviderConnections([x.connection],actors,{apiKey:async()=>'offline-child-key'}),content:{materialize:async()=>x.content},journal:new EncryptedProviderJournal(x.directory,x.keyFile),now:()=>x.now,
        fetch:async(_url,init)=>{calls++;const body=JSON.parse(init.body);assert.equal(body.messages.at(-1).content[0].tool_use_id,'toolu_question');return new Response(x.response,{headers:{'content-type':'text/event-stream'}});}});
      (async()=>{
        await core.resumeTurn({...x.request,resume:{after_sequence:x.cursor,reason:'CONSUMER_RESTART'}});
        const replay=[];for await(const e of core.streamTurn(x.handle,{afterSequence:x.cursor}))replay.push(e);
        assert.equal(calls,0);assert.equal(replay.length,1);assert.equal(replay[0].payload.terminal_reason,'AWAITING_INTERACTION');
        assert.equal((await core.submitInteractionResult(x.handle,x.result)).accepted,true);
        let last;for await(const e of core.streamTurn(x.handle,{afterSequence:replay[0].sequence}))last=e;
        assert.equal(calls,1);assert.equal(last.payload.terminal_reason,'END_TURN');core.onModuleDestroy();
        console.log(JSON.stringify({status:'PASS',replayed:replay.length,new_requests:calls}));
      })().catch(e=>{core.onModuleDestroy();console.error(e);process.exitCode=1;});
    `;
    const child = spawnSync(process.execPath, ["-e", script], { timeout: 10000, encoding: "utf8", input: JSON.stringify({
      base: join(process.cwd(), "dist/ai-native/bridge/provider"), request, connection: h.c, content: materialized(),
      directory: files.directory, keyFile: files.keyFile, now: NOW, handle: f.handle, result: f.result,
      cursor: f.last.sequence - 1, response: transcript(false),
    }) });
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual({ status: "PASS", replayed: 1, new_requests: 1 });
  });
  it("continues an accepted reply from the durable READY boundary after restart", async () => {
    const journal = new MemoryJournal(), h = harness({ journal }), f = await first(h);
    expect(await h.core.submitInteractionResult(f.handle, f.result)).toMatchObject({ accepted: true });
    h.core.onModuleDestroy(); const restored = h.open(journal);
    await restored.resumeTurn({ ...request, resume: { after_sequence: f.last.sequence, reason: "CONSUMER_RESTART" } });
    const events = await collect(restored, f.handle, f.last.sequence);
    expect(events[0]).toMatchObject({ type: "turn.started", step_index: 1, payload: { continuation_of: "INTERACTION_RESULT" } });
    expect(events.at(-1)).toMatchObject({ type: "turn.completed", payload: { terminal_reason: "END_TURN" } });
    expect(h.fetcher).toHaveBeenCalledTimes(2);
  });
  it("marks an interrupted native request unknown and replays a typed reconcile instead of resending", async () => {
    const journal = new MemoryJournal(), h = harness({ journal });
    const handle = await h.core.startTurn(request), stream = h.core.streamTurn(handle)[Symbol.asyncIterator]();
    const firstEvent = (await stream.next()).value!;
    await stream.return?.(undefined);
    h.core.onModuleDestroy(); const restored = h.open(journal);
    await restored.resumeTurn({ ...request, resume: { after_sequence: firstEvent.sequence, reason: "CONSUMER_RESTART" } });
    const replay = await collect(restored, handle, firstEvent.sequence);
    expect(replay.at(-1)).toMatchObject({ type: "turn.failed", payload: { error: { code: "TIMEOUT", consumer_action: "RECONCILE_RECEIPTS_FIRST" } } });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it("refuses changed request, future cursor, revoked actor and context drift during resume", async () => {
    const h = harness({ journal: new MemoryJournal() }), f = await first(h);
    const resume = { ...request, resume: { after_sequence: f.last.sequence - 1, reason: "STREAM_LOST" as const } };
    await expect(h.core.resumeTurn({ ...resume, context_manifest_ref: "different" })).rejects.toThrow();
    await expect(h.core.resumeTurn({ ...resume, resume: { ...resume.resume, after_sequence: 999 } })).rejects.toThrow();
    h.revoke(); await expect(h.core.resumeTurn(resume)).rejects.toThrow();
    const drift = harness({ journal: new MemoryJournal() }), d = await first(drift); drift.alter();
    await expect(drift.core.resumeTurn({ ...request, resume: { after_sequence: d.last.sequence, reason: "STREAM_LOST" } })).rejects.toThrow();
  });
  it("fails closed before fetch when durable reservation storage fails", async () => {
    const journal = new MemoryJournal(), h = harness({ journal });
    const handle = await h.core.startTurn(request); journal.fail = true;
    await expect(collect(h.core, handle)).rejects.toThrow(); expect(h.fetcher).not.toHaveBeenCalled();
  });
  it("serializes resume with a pending reply and emits no private replay after revocation", async () => {
    const h = harness({ journal: new MemoryJournal() }), f = await first(h);
    let release!: () => void, entered!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    h.content.materialize.mockImplementationOnce(async () => { entered(); await new Promise<void>(resolve => { release = resolve; }); return materialized(); });
    const input = { ...request, resume: { after_sequence: 0, reason: "STREAM_LOST" as const } };
    const firstResume = h.core.resumeTurn(input); await waiting;
    await expect(h.core.resumeTurn(input)).rejects.toThrow();
    expect(await h.core.submitInteractionResult(f.handle, f.result)).not.toMatchObject({ accepted: true });
    release(); await firstResume; h.revoke();
    const events = await collect(h.core, f.handle, 0);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "turn.failed", payload: { error: { code: "AUTH_REVOKED" } } });
    expect(h.fetcher).toHaveBeenCalledTimes(1);
  });
  it("rejects another owner and tampered ciphertext, and does no journal IO when OFF", () => {
    const files = disk(), first = files.open();
    expect(() => files.open()).toThrow();
    first.save({ private: "not plaintext" }); first.close();
    const path = join(files.directory, "turns.enc"), stored = JSON.parse(readFileSync(path, "utf8"));
    stored.tag = randomBytes(16).toString("base64"); writeFileSync(path, JSON.stringify(stored), { mode: 0o600 });
    const reopened = files.open(); expect(() => reopened.load()).toThrow(); reopened.close();
    const env = new Proxy({}, { get: () => { throw new Error("unexpected environment read"); } });
    expect(configuredJournal(null, env)).toBeUndefined();
  });
  it("rejects permissive custody and wrong journal key", () => {
    const files = disk(); chmodSync(files.keyFile, 0o644); expect(() => files.open()).toThrow(); chmodSync(files.keyFile, 0o600);
    const journal = files.open(); journal.save({ private: "cipher only" }); journal.close();
    writeFileSync(files.keyFile, randomBytes(32));
    const wrong = files.open(); expect(() => wrong.load()).toThrow(); wrong.close();
  });
});
