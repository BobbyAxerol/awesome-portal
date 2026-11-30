/**
 * Bounded in-process fan-out of already-committed AI Native events.
 *
 * PostgreSQL stays the recovery authority: this is only a live acceleration
 * path after a transaction commits. It keeps no history and no per-viewer
 * queue, never polls, never retries, and caps viewers per session at 20; a
 * browser that reconnects resumes from the persisted sequence (`after_seq`).
 */

import { Injectable } from "@nestjs/common";

import { AiNativeError } from "./ai-native.error";
import type { AiNativeEvent } from "./session.contract";

export const AI_NATIVE_MAXIMUM_VIEWERS_PER_SESSION = 20;

type Listener = (event: AiNativeEvent) => void;

@Injectable()
export class AiNativeEventsFanout {
  private readonly listeners = new Map<string, Set<Listener>>();

  subscribe(sessionId: string, listener: Listener): () => void {
    const listeners = this.listeners.get(sessionId) ?? new Set<Listener>();
    if (listeners.size >= AI_NATIVE_MAXIMUM_VIEWERS_PER_SESSION) {
      throw new AiNativeError("AI_NATIVE_EVENTS_CAPACITY", "This session has reached its live viewer limit; read the snapshot instead.", 503);
    }
    listeners.add(listener);
    this.listeners.set(sessionId, listeners);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(listener);
      if (listeners.size === 0) this.listeners.delete(sessionId);
    };
  }

  publish(sessionId: string, events: readonly AiNativeEvent[]): void {
    const listeners = [...(this.listeners.get(sessionId) ?? [])];
    for (const event of events) {
      for (const listener of listeners) {
        try {
          listener(event);
        } catch {
          // A browser connection owns its own close path; it never affects persisted work.
        }
      }
    }
  }

  viewers(sessionId: string): number {
    return this.listeners.get(sessionId)?.size ?? 0;
  }
}
