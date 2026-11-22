/**
 * Event stream: resume with `after_seq`, drop duplicates, answer a gap by
 * reading (never by replaying), close on `auth.expired`, and never let the
 * native reconnect run.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  classifyAiNativeFrame,
  openEventStream,
  sequenceVerdict,
  useEventStream,
  RECONNECT_DELAYS_MS,
} from "../api/eventStream";
import { ev, SID } from "./fixtures";

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  closed = false;
  listeners = new Map<string, ((message: MessageEvent<string>) => void)[]>();
  onmessage: ((message: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  onopen: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  addEventListener(name: string, listener: (message: MessageEvent<string>) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
  close() {
    this.closed = true;
  }
  emit(name: string, data: unknown) {
    const message = { data: JSON.stringify(data) } as MessageEvent<string>;
    for (const listener of this.listeners.get(name) ?? []) listener(message);
  }
  static last(): FakeEventSource {
    return FakeEventSource.instances[FakeEventSource.instances.length - 1];
  }
}

const Impl = FakeEventSource as unknown as typeof EventSource;
const delta = (sequence: number, text = "x") => ev("text.delta", { step_index: 0, block_index: 0, text }, sequence);

beforeEach(() => {
  FakeEventSource.instances = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("frame classification", () => {
  it("knows events, heartbeats and the two terminal frames, and nothing else", () => {
    expect(classifyAiNativeFrame(JSON.stringify(delta(1)))?.kind).toBe("event");
    expect(classifyAiNativeFrame(JSON.stringify({ schema_version: "ai_native.event_stream.v1", event_type: "ai_native.heartbeat", terminal: false }))?.kind).toBe("heartbeat");
    expect(
      classifyAiNativeFrame(JSON.stringify({ schema_version: "ai_native.event_stream.v1", event_type: "ai_native.gap", terminal: true, reconnect_required: false, reason_code: "BACKPRESSURE", last_sequence: 3 }))?.kind,
    ).toBe("terminal");
    expect(classifyAiNativeFrame("not json")).toBeNull();
    expect(classifyAiNativeFrame(JSON.stringify({ hello: 1 }))).toBeNull();
  });

  it("keeps an unknown event type as a typed unknown row with its sequence", () => {
    const frame = classifyAiNativeFrame(JSON.stringify({ ...delta(5), type: "plan.compiled" }));
    expect(frame).toEqual({ kind: "unknown-event", sequence: 5, type: "plan.compiled" });
  });

  it("decides apply / duplicate / gap from the cursor", () => {
    expect(sequenceVerdict(4, 5)).toBe("apply");
    expect(sequenceVerdict(4, 4)).toBe("duplicate");
    expect(sequenceVerdict(4, 2)).toBe("duplicate");
    expect(sequenceVerdict(4, 7)).toBe("gap");
  });
});

describe("openEventStream", () => {
  it("resumes with after_seq and applies events in order, dropping duplicates", () => {
    const onEvent = vi.fn();
    const onGap = vi.fn();
    const stream = openEventStream({ sessionId: SID, afterSeq: 4, handlers: { onEvent, onGap }, onTransportError: vi.fn(), EventSourceImpl: Impl });
    const source = FakeEventSource.last();
    expect(source.url).toBe(`/api/v1/quantbt/ai-native/sessions/${SID}/events?after_seq=4`);
    source.emit("ai_native.event", delta(3));
    source.emit("ai_native.event", delta(4));
    source.emit("ai_native.event", delta(5));
    source.emit("ai_native.event", delta(5));
    source.emit("ai_native.heartbeat", { schema_version: "ai_native.event_stream.v1", event_type: "ai_native.heartbeat", terminal: false });
    source.emit("ai_native.event", delta(6));
    expect(onEvent.mock.calls.map(([event]) => event.sequence)).toEqual([5, 6]);
    expect(stream.lastApplied()).toBe(6);
    expect(onGap).not.toHaveBeenCalled();
  });

  it("closes on a hole in the sequence and asks for a snapshot instead of stitching", () => {
    const onEvent = vi.fn();
    const onGap = vi.fn();
    openEventStream({ sessionId: SID, afterSeq: 2, handlers: { onEvent, onGap }, onTransportError: vi.fn(), EventSourceImpl: Impl });
    const source = FakeEventSource.last();
    source.emit("ai_native.event", delta(3));
    source.emit("ai_native.event", delta(6));
    expect(source.closed).toBe(true);
    expect(onGap).toHaveBeenCalledWith(3, "CLIENT_SEQUENCE_GAP");
    expect(onEvent).toHaveBeenCalledTimes(1);
  });

  it("treats the server's ai_native.gap as terminal and never replays", () => {
    const onGap = vi.fn();
    openEventStream({ sessionId: SID, afterSeq: 0, handlers: { onEvent: vi.fn(), onGap }, onTransportError: vi.fn(), EventSourceImpl: Impl });
    const source = FakeEventSource.last();
    source.emit("ai_native.gap", { schema_version: "ai_native.event_stream.v1", event_type: "ai_native.gap", terminal: true, reconnect_required: false, reason_code: "BACKPRESSURE", last_sequence: 9 });
    expect(source.closed).toBe(true);
    expect(onGap).toHaveBeenCalledWith(9, "BACKPRESSURE");
  });

  it("closes for good on auth.expired", () => {
    const onAuthExpired = vi.fn();
    const onGap = vi.fn();
    openEventStream({ sessionId: SID, afterSeq: 0, handlers: { onEvent: vi.fn(), onGap, onAuthExpired }, onTransportError: vi.fn(), EventSourceImpl: Impl });
    const source = FakeEventSource.last();
    source.emit("auth.expired", { schema_version: "ai_native.event_stream.v1", event_type: "auth.expired", terminal: true, reconnect_required: false, reason_code: "SESSION_EXPIRED", last_sequence: 0 });
    expect(source.closed).toBe(true);
    expect(onAuthExpired).toHaveBeenCalledTimes(1);
    expect(onGap).not.toHaveBeenCalled();
  });

  it("closes on a transport error so the native reconnect never runs", () => {
    const onTransportError = vi.fn();
    openEventStream({ sessionId: SID, afterSeq: 0, handlers: { onEvent: vi.fn(), onGap: vi.fn() }, onTransportError, EventSourceImpl: Impl });
    const source = FakeEventSource.last();
    source.onerror?.();
    expect(source.closed).toBe(true);
    expect(onTransportError).toHaveBeenCalledTimes(1);
  });
});

describe("useEventStream", () => {
  it("reopens after a transport error from the last applied sequence", () => {
    vi.useFakeTimers();
    const onEvent = vi.fn();
    const { result } = renderHook(() => useEventStream(SID, 0, { onEvent, onGap: vi.fn() }, Impl));
    const first = FakeEventSource.last();
    act(() => {
      first.onopen?.();
      first.emit("ai_native.event", delta(1));
      first.emit("ai_native.event", delta(2));
    });
    expect(result.current.lastApplied).toBe(2);
    act(() => first.onerror?.());
    expect(result.current.transport).toBe("reconnecting");
    act(() => {
      vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0]);
    });
    const second = FakeEventSource.last();
    expect(second).not.toBe(first);
    expect(second.url).toContain("after_seq=2");
    act(() => second.emit("ai_native.event", delta(2)));
    expect(onEvent).toHaveBeenCalledTimes(2);
  });
});
