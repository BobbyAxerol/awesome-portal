/**
 * AI Native Loop — the session event stream (API_AND_TOOL §5).
 *
 * One bounded same-origin SSE stream per session. The stream is an
 * accelerator for projections the snapshot and the Activity read already
 * publish; nothing here is a second source of truth.
 *
 * Rules this file keeps, each one a way the stream goes wrong quietly:
 *
 *  - **Named frames reach named listeners only.** The server writes
 *    `ai_native.event`, `ai_native.heartbeat`, `ai_native.gap` and
 *    `auth.expired`; a stream read through `onmessage` alone receives nothing
 *    and freezes (the RF-04 lesson of the research progress stream).
 *  - **Resume by cursor.** `after_seq` carries the last applied sequence; an
 *    event at or below it is a duplicate and is dropped; an event above
 *    `last + 1` is a hole, which closes the stream and asks for a snapshot.
 *  - **A gap is answered by reading, never by replaying.** `onGap` makes the
 *    owner read the snapshot (and Activity after its cursor) again. No action
 *    is ever re-dispatched from an event: events update projections only.
 *  - **No native reconnect.** On a transport error the stream is closed and
 *    reopened by this module with `after_seq` after a bounded backoff, so an
 *    expired session cannot spin a reconnect loop.
 *  - **`auth.expired` closes for good** and hands the reader to the shell's
 *    sign-in path.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { reportSessionExpired } from "../../../auth/sessionExpiry";
import { aiNativeApi } from "./aiNativeClient";
import type { AiNativeEvent, EventType, StreamTerminalFrame } from "./types";

/** Every event type the contract publishes (EventType). An unknown type is kept raw. */
export const KNOWN_EVENT_TYPES: readonly EventType[] = [
  "turn.accepted",
  "turn.started",
  "text.delta",
  "tool.call.requested",
  "tool.call.completed",
  "interaction.requested",
  "interaction.answered",
  "usage.updated",
  "turn.completed",
  "turn.failed",
  "turn.cancelled",
  "task.state_changed",
  "context.updated",
  "snapshot.invalidated",
] as const;

/** The SSE event names the server writes. */
export const AI_NATIVE_STREAM_EVENTS = [
  "ai_native.event",
  "ai_native.heartbeat",
  "ai_native.gap",
  "auth.expired",
] as const;

export type StreamFrame =
  | { kind: "event"; event: AiNativeEvent }
  | { kind: "unknown-event"; sequence: number; type: string }
  | { kind: "heartbeat" }
  | { kind: "terminal"; frame: StreamTerminalFrame };

/**
 * Classifies one SSE payload. Returns `null` for anything the contract does
 * not describe: a frame this client does not recognise is ignored, never
 * guessed at. An event row whose `type` is unknown keeps its sequence (so the
 * cursor still advances) and is shown as a typed unknown row (01_IA §16.8).
 */
export function classifyAiNativeFrame(raw: string): StreamFrame | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object") return null;
  const value = parsed as Record<string, unknown>;

  if (value.event_type === "ai_native.heartbeat") return { kind: "heartbeat" };
  if (value.terminal === true && (value.event_type === "ai_native.gap" || value.event_type === "auth.expired")) {
    return { kind: "terminal", frame: value as unknown as StreamTerminalFrame };
  }
  if (value.schema_version === "ai_native.event.v1" && typeof value.sequence === "number" && typeof value.type === "string") {
    if ((KNOWN_EVENT_TYPES as readonly string[]).includes(value.type)) {
      return { kind: "event", event: value as unknown as AiNativeEvent };
    }
    return { kind: "unknown-event", sequence: value.sequence, type: value.type };
  }
  return null;
}

export type SequenceVerdict = "apply" | "duplicate" | "gap";

/** What to do with an event at `sequence` when `lastApplied` is the cursor. */
export function sequenceVerdict(lastApplied: number, sequence: number): SequenceVerdict {
  if (sequence <= lastApplied) return "duplicate";
  if (sequence > lastApplied + 1) return "gap";
  return "apply";
}

export interface EventStreamHandlers {
  onEvent: (event: AiNativeEvent) => void;
  /** An event type this client does not know; the cursor still advanced. */
  onUnknown?: (sequence: number, type: string) => void;
  /** A hole in the sequence or a server `ai_native.gap`: read the snapshot again. */
  onGap: (lastApplied: number, reasonCode: string) => void;
  onAuthExpired?: () => void;
}

export type TransportState = "idle" | "open" | "reconnecting" | "closed";

export interface OpenStreamOptions {
  sessionId: string;
  afterSeq: number;
  handlers: EventStreamHandlers;
  onTransportError: () => void;
  onOpen?: () => void;
  /** Injected in tests; the browser's EventSource otherwise. */
  EventSourceImpl?: typeof EventSource;
}

export interface OpenStream {
  close: () => void;
  lastApplied: () => number;
}

/** Opens one stream from `afterSeq`. The caller owns reconnection. */
export function openEventStream(options: OpenStreamOptions): OpenStream {
  const Impl = options.EventSourceImpl ?? EventSource;
  let last = options.afterSeq;
  let closed = false;
  const source = new Impl(aiNativeApi.eventsUrl(options.sessionId, options.afterSeq), { withCredentials: true });

  const close = () => {
    if (closed) return;
    closed = true;
    source.close();
  };

  const onFrame = (message: MessageEvent<string>) => {
    if (closed) return;
    const frame = classifyAiNativeFrame(message.data);
    if (frame === null || frame.kind === "heartbeat") return;
    if (frame.kind === "terminal") {
      close();
      if (frame.frame.event_type === "auth.expired") {
        reportSessionExpired();
        options.handlers.onAuthExpired?.();
        return;
      }
      options.handlers.onGap(Math.max(last, frame.frame.last_sequence), frame.frame.reason_code);
      return;
    }
    const sequence = frame.kind === "event" ? frame.event.sequence : frame.sequence;
    const verdict = sequenceVerdict(last, sequence);
    if (verdict === "duplicate") return;
    if (verdict === "gap") {
      close();
      options.handlers.onGap(last, "CLIENT_SEQUENCE_GAP");
      return;
    }
    last = sequence;
    if (frame.kind === "event") options.handlers.onEvent(frame.event);
    else options.handlers.onUnknown?.(frame.sequence, frame.type);
  };

  for (const name of AI_NATIVE_STREAM_EVENTS) {
    source.addEventListener(name, onFrame as EventListener);
  }
  source.onmessage = onFrame;
  source.onopen = () => {
    if (!closed) options.onOpen?.();
  };
  source.onerror = () => {
    if (closed) return;
    /* Never let the native reconnect run: close, and let the owner reopen
       with `after_seq` after its own backoff. */
    close();
    options.onTransportError();
  };

  return { close, lastApplied: () => last };
}

/** Reconnect delays after a transport error; the last one repeats. */
export const RECONNECT_DELAYS_MS = [1000, 3000, 10000] as const;

export interface EventStreamController {
  transport: TransportState;
  /** The last sequence applied from the stream (or the cursor it was opened at). */
  lastApplied: number;
  /** Reopen now from the last applied sequence (the `recover` banner's action). */
  reconnect: () => void;
}

/**
 * Keeps one stream open for `sessionId` from `cursor`, reopening after a
 * transport error. A `cursor` that moves forward (the owner read a snapshot
 * after a gap) reopens the stream from there.
 */
export function useEventStream(
  sessionId: string | null,
  cursor: number | null,
  handlers: EventStreamHandlers,
  EventSourceImpl?: typeof EventSource,
): EventStreamController {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const lastRef = useRef(0);
  const [transport, setTransport] = useState<TransportState>("idle");
  const [lastApplied, setLastApplied] = useState(0);
  const [generation, setGeneration] = useState(0);
  const attempts = useRef(0);

  useEffect(() => {
    if (cursor !== null) lastRef.current = Math.max(lastRef.current, cursor);
  }, [cursor]);

  useEffect(() => {
    lastRef.current = cursor ?? 0;
    attempts.current = 0;
    // A new session starts a new cursor; nothing carries over.
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId || cursor === null) {
      setTransport("idle");
      return;
    }
    const Impl = EventSourceImpl ?? (typeof EventSource === "undefined" ? undefined : EventSource);
    if (!Impl) {
      setTransport("closed");
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stream = openEventStream({
      sessionId,
      afterSeq: Math.max(lastRef.current, cursor),
      EventSourceImpl: Impl,
      onOpen: () => {
        attempts.current = 0;
        setTransport("open");
      },
      handlers: {
        onEvent: (event) => {
          lastRef.current = event.sequence;
          setLastApplied(event.sequence);
          handlersRef.current.onEvent(event);
        },
        onUnknown: (sequence, type) => {
          lastRef.current = sequence;
          setLastApplied(sequence);
          handlersRef.current.onUnknown?.(sequence, type);
        },
        onGap: (last, reason) => {
          setTransport("closed");
          handlersRef.current.onGap(last, reason);
        },
        onAuthExpired: () => {
          setTransport("closed");
          handlersRef.current.onAuthExpired?.();
        },
      },
      onTransportError: () => {
        setTransport("reconnecting");
        const delay = RECONNECT_DELAYS_MS[Math.min(attempts.current, RECONNECT_DELAYS_MS.length - 1)];
        attempts.current += 1;
        timer = setTimeout(() => setGeneration((n) => n + 1), delay);
      },
    });
    setTransport((current) => (current === "reconnecting" ? current : "open"));
    return () => {
      if (timer !== null) clearTimeout(timer);
      stream.close();
    };
  }, [EventSourceImpl, cursor, generation, sessionId]);

  const reconnect = useCallback(() => {
    attempts.current = 0;
    setGeneration((n) => n + 1);
  }, []);

  return { transport, lastApplied, reconnect };
}
