import { createHash, randomBytes } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EncryptedProviderJournal } from "../src/ai-native/bridge/provider/journal";
import { reconcileAbandonedProviderJournal } from "../src/ai-native/bridge/provider/recovery";
import { REQUEST, NOW, connection, materialized, frames, frame } from "./anpi-p6-fixtures";

const script = join(process.cwd(), "test/fixtures/anpi-p6-owner.cjs");
const roots: string[] = [], children: ChildProcess[] = [];
const hash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
afterEach(async () => {
  for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) {
    const exit = once(child, "exit"); child.kill("SIGKILL"); await exit;
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function disk() {
  const directory = mkdtempSync(join(tmpdir(), "anpi-p6-recovery-")); roots.push(directory); chmodSync(directory, 0o700);
  const keyFile = join(directory, "journal.key"); writeFileSync(keyFile, randomBytes(32), { mode: 0o600 });
  return { directory, keyFile };
}
function payload(files: ReturnType<typeof disk>, mode: string) {
  return { ...files, mode, request: REQUEST, now: NOW, content: materialized(), connection: connection(), wire: frames().map(frame).join("") };
}
async function hold(input: ReturnType<typeof payload>) {
  const child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "pipe"] }); children.push(child);
  const first = new Promise<Record<string, any>>((resolve, reject) => {
    let output = "";
    child.stdout!.on("data", chunk => { output += chunk; if (output.includes("\n")) resolve(JSON.parse(output.split("\n")[0])); });
    child.on("error", reject); child.on("exit", code => { if (!output.includes("\n")) reject(new Error(`Owner probe exited ${code}`)); });
  });
  child.stdin!.end(JSON.stringify(input));
  return { child, first: await first };
}
function run(input: ReturnType<typeof payload> & { handle?: unknown; cursor?: number }) {
  const p = spawnSync(process.execPath, [script], { input: JSON.stringify(input), encoding: "utf8", timeout: 10000 });
  expect(p.status, p.stderr).toBe(0); return JSON.parse(p.stdout);
}
async function stop(child: ChildProcess, signal: NodeJS.Signals) {
  const exited = once(child, "exit"); child.kill(signal); await exited;
}

describe("ANPI-P6 real OS-process restart, fencing and bounded operator recovery", () => {
  it("R01/R03: a second process cannot own a live journal; a graceful handoff replays exact IDs without another POST", async () => {
    const files = disk(), input = payload(files, "terminal"), owner = await hold(input);
    expect(owner.first).toMatchObject({ status: "PASS", posts: 1 });
    const probe = run({ ...input, mode: "probe" });
    expect(probe).toMatchObject({ status: "OWNER_REFUSED" }); expect(probe.pid).not.toBe(owner.first.pid);
    const before = hash(join(files.directory, "turns.enc"));
    expect(() => reconcileAbandonedProviderJournal({ directory: files.directory, expectedOwnerDigest: hash(join(files.directory, "owner.lock")),
      expectedJournalDigest: before, acknowledgeUnknownOutcome: true })).toThrow(/recovery refused/);
    expect(hash(join(files.directory, "turns.enc"))).toBe(before);
    await stop(owner.child, "SIGTERM");
    const replay = run({ ...input, mode: "replay", handle: owner.first.handle });
    expect(replay).toMatchObject({ status: "PASS", posts: 0 });
    expect(replay.events).toEqual(owner.first.events);
  }, 15000);
  it("R01: a committed context-only answer survives process restart and continues once from READY", async () => {
    const files = disk(), input = payload(files, "accepted"); input.connection.interactions_enabled = true;
    const f = frames(), question = { kind: "clarification", title: "Choose focus", questions: [{ id: "focus", type: "single_choice",
      prompt: "Which focus?", options: [{ id: "risk", label: "Risk" }], required: true, allow_free_text: false }] };
    input.wire = [f[0], { type: "content_block_start", index: 0, content_block: { type: "tool_use", name: "portal_ask_user", id: "toolu_p6", input: {} } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(question) } },
      f[3], { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 5 } }, f[5]].map(frame).join("");
    const owner = await hold(input);
    expect(owner.first).toMatchObject({ status: "PASS", posts: 1, accepted: { accepted: true } });
    await stop(owner.child, "SIGTERM");
    const cursor = owner.first.events.at(-1).sequence;
    const continued = run({ ...input, mode: "continue", handle: owner.first.handle, cursor, wire: frames().map(frame).join("") });
    expect(continued).toMatchObject({ status: "PASS", posts: 1 });
    expect(continued.events[0]).toMatchObject({ sequence: cursor + 1, step_index: 1, payload: { continuation_of: "INTERACTION_RESULT" } });
    expect(continued.events.at(-1)).toMatchObject({ type: "turn.completed", payload: { terminal_reason: "END_TURN" } });
  }, 15000);
  it("R02: SIGKILL preserves dispatch/budget; exact dead-owner recovery yields UNKNOWN without resending", async () => {
    const files = disk(), input = payload(files, "inflight"); input.connection.dispatch_grant!.max_requests = 1;
    const owner = await hold(input); expect(owner.first).toMatchObject({ status: "IN_FLIGHT_RESERVED", posts: 1 });
    const ownerHash = hash(join(files.directory, "owner.lock")), stateHash = hash(join(files.directory, "turns.enc"));
    await stop(owner.child, "SIGKILL");
    expect(() => new EncryptedProviderJournal(files.directory, files.keyFile)).toThrow();
    expect(() => reconcileAbandonedProviderJournal({ directory: files.directory, expectedOwnerDigest: "0".repeat(64),
      expectedJournalDigest: stateHash, acknowledgeUnknownOutcome: true })).toThrow();
    expect(existsSync(join(files.directory, "owner.lock"))).toBe(true);
    const recovered = reconcileAbandonedProviderJournal({ directory: files.directory, expectedOwnerDigest: ownerHash,
      expectedJournalDigest: stateHash, acknowledgeUnknownOutcome: true });
    expect(recovered.status).toBe("OWNER_LOCK_RELEASED");
    expect(hash(join(files.directory, "turns.enc"))).toBe(stateHash);
    const unknown = run({ ...input, mode: "unknown", handle: { turnId: REQUEST.turn_id, attemptId: REQUEST.attempt_id, requestKey: REQUEST.request_key } });
    expect(unknown).toMatchObject({ status: "PASS", posts: 0 });
    expect(unknown.events.at(-1)).toMatchObject({ type: "turn.failed", payload: { error: { code: "TIMEOUT", side_effect_state: "UNKNOWN", consumer_action: "RECONCILE_RECEIPTS_FIRST" } } });
    const different = { ...REQUEST, turn_id: "trn_dddddddddddddddddddd", attempt_id: "att_dddddddddddddddddddd",
      request_key: "trn_dddddddddddddddddddd:att_dddddddddddddddddddd" };
    const exhausted = run({ ...input, mode: "new", request: different, content: materialized(different) });
    expect(exhausted).toMatchObject({ status: "PASS", posts: 0 });
    expect(exhausted.events.at(-1)).toMatchObject({ type: "turn.failed", payload: { error: { code: "QUOTA_EXCEEDED", side_effect_state: "NONE_DISPATCHED" } } });
  }, 15000);
  it("R03: recovery refuses remote/changed owner, permissive custody and missing unknown-outcome acknowledgement", () => {
    const files = disk(), journal = new EncryptedProviderJournal(files.directory, files.keyFile); journal.save({ reservations: "preserved" }); journal.close();
    const lock = join(files.directory, "owner.lock");
    writeFileSync(lock, JSON.stringify({ host: "foreign-host", pid: 2147483647, id: "00000000-0000-0000-0000-000000000000" }), { mode: 0o600 });
    const input = { directory: files.directory, expectedOwnerDigest: hash(lock), expectedJournalDigest: hash(join(files.directory, "turns.enc")), acknowledgeUnknownOutcome: true as const };
    expect(() => reconcileAbandonedProviderJournal(input)).toThrow();
    expect(() => reconcileAbandonedProviderJournal({ ...input, acknowledgeUnknownOutcome: false as unknown as true })).toThrow();
    chmodSync(lock, 0o644); expect(() => reconcileAbandonedProviderJournal(input)).toThrow();
    expect(existsSync(lock)).toBe(true);
  });
});
