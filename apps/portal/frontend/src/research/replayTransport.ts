/**
 * Screen 08's transport — the one clock every panel reads (spec 08 §4).
 *
 * A small external store, read through `useSyncExternalStore`, so a tick
 * re-renders only the components that look at the playhead and never the
 * screen around them. It moves over samples that are already loaded and over
 * nothing else: reaching the end of the window stops playback. It never
 * fetches — asking for another window is a separate, explicit reader action.
 *
 * D7 (play across folds) adds two read-only facts here and nothing else: the
 * loop announces when it *itself* ran out of loaded samples (`subscribeEnd`),
 * and the store counts the reader's own transport actions (`userActions`). A
 * step, a seek, a pause, a hidden tab or a new window are never an "end", so
 * nothing that listens to it can be woken by anything but playback running
 * dry. The transport still never fetches; whoever listens decides.
 */

import { useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";

export const SPEEDS = [1, 4, 16, 64] as const;
export type Speed = (typeof SPEEDS)[number];

/** Samples per second at 1×. A sample is not a bar, so the rate is a pace, not time. */
export const BASE_RATE = 4;
/** The HiFi (H08) opens at 4×; the replay contract states no default of its own. */
export const DEFAULT_SPEED: Speed = 4;
export const JUMP = 10;

export interface ReplayPacingHint {
  /** Slow or speed up bar advance while traversing this bar (e.g. 0.45 in open position). */
  rateScale?: number;
  /** Optional pause (ms) when stepping onto a notable trade event (ENTRY / EXIT / FLIP). */
  dwellMs?: number;
  /** Event label for pulse feedback. */
  eventKind?: string;
}

export type ReplayPacingFn = (index: number) => ReplayPacingHint | null;

export interface TransportSnapshot {
  playing: boolean;
  speed: Speed;
  /** Index into the loaded window, not a public ordinal. */
  index: number;
  /** Number of loaded samples; 0 means there is nothing to play. */
  length: number;
  /** Set when the page hid itself mid-play; cleared by the next explicit action. */
  pausedHidden: boolean;
  /** True once the reader has stepped, sought, played, paused or changed speed; a load and the arrival seek are not the reader. */
  moved: boolean;
  /** True while temporarily lingering on a trade transition under trade-aware pacing. */
  dwelling: boolean;
  /** Bar index currently pulsed by trade-aware playback, if any. */
  pulseIndex: number | null;
}

type Listener = () => void;

export interface TransportScheduler {
  request: (callback: (now: number) => void) => number;
  cancel: (handle: number) => void;
  now: () => number;
}

const browserScheduler: TransportScheduler = {
  request: (callback) => window.requestAnimationFrame(callback),
  cancel: (handle) => window.cancelAnimationFrame(handle),
  now: () => performance.now(),
};

export class ReplayTransport {
  private snapshot: TransportSnapshot = {
    playing: false,
    speed: DEFAULT_SPEED,
    index: 0,
    length: 0,
    pausedHidden: false,
    moved: false,
    dwelling: false,
    pulseIndex: null,
  };
  private listeners = new Set<Listener>();
  private endListeners = new Set<Listener>();
  private actions = 0;
  private frame: number | null = null;
  private last = 0;
  private carry = 0;
  private dwellUntil = 0;
  private lastDwelledIndex: number | null = null;
  private pacing: ReplayPacingFn | null = null;

  constructor(private readonly scheduler: TransportScheduler = browserScheduler) {}

  setPacing(pacing?: ReplayPacingFn | null): void {
    this.pacing = pacing ?? null;
    if (!this.pacing) {
      this.dwellUntil = 0;
      this.lastDwelledIndex = null;
      this.set({ dwelling: false, pulseIndex: null });
    }
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): TransportSnapshot => this.snapshot;

  /**
   * Called once each time the playback loop reaches the last loaded sample by
   * itself. Not called for a step, a seek, a pause, a hidden tab or a load.
   */
  subscribeEnd = (listener: Listener): (() => void) => {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  };

  /** How many times the reader has played, paused, stepped or sought. The loop, a load and a hidden tab are not the reader. */
  get userActions(): number {
    return this.actions;
  }

  private set(patch: Partial<TransportSnapshot>): void {
    const next = { ...this.snapshot, ...patch };
    if (
      next.playing === this.snapshot.playing &&
      next.speed === this.snapshot.speed &&
      next.index === this.snapshot.index &&
      next.length === this.snapshot.length &&
      next.pausedHidden === this.snapshot.pausedHidden &&
      next.moved === this.snapshot.moved &&
      next.dwelling === this.snapshot.dwelling &&
      next.pulseIndex === this.snapshot.pulseIndex
    ) {
      return;
    }
    this.snapshot = next;
    this.listeners.forEach((listener) => listener());
  }

  private clamp(index: number): number {
    return Math.max(0, Math.min(index, Math.max(0, this.snapshot.length - 1)));
  }

  /** A new window arrived. Playback stops; the playhead lands where the caller says. */
  load(length: number, index: number): void {
    this.stopLoop();
    this.dwellUntil = 0;
    this.lastDwelledIndex = null;
    const clamped = Math.max(0, Math.min(index, Math.max(0, length - 1)));
    this.set({ index: clamped, length, playing: false, dwelling: false, pulseIndex: null });
  }

  seek(index: number): void {
    this.pause();
    this.dwellUntil = 0;
    this.lastDwelledIndex = null;
    this.set({ index: this.clamp(index), pausedHidden: false, moved: true, dwelling: false, pulseIndex: null });
  }

  step(delta: number): void {
    this.seek(this.snapshot.index + delta);
  }

  setSpeed(speed: Speed): void {
    this.set({ speed, moved: true });
  }

  play(): void {
    this.actions += 1;
    if (this.snapshot.length < 2) return;
    /* Play from the end starts over, as a player does. */
    const index = this.snapshot.index >= this.snapshot.length - 1 ? 0 : this.snapshot.index;
    this.dwellUntil = 0;
    this.lastDwelledIndex = index;
    this.set({ playing: true, index, pausedHidden: false, moved: true, dwelling: false, pulseIndex: null });
    this.last = this.scheduler.now();
    this.carry = 0;
    this.loop();
  }

  pause(): void {
    this.actions += 1;
    this.stopLoop();
    this.dwellUntil = 0;
    this.set({ playing: false, moved: true, dwelling: false, pulseIndex: null });
  }

  toggle(): void {
    if (this.snapshot.playing) this.pause();
    else this.play();
  }

  /** The page was hidden. Stop and say why; resuming is the reader's choice. */
  hide(): void {
    if (!this.snapshot.playing) return;
    this.stopLoop();
    this.dwellUntil = 0;
    this.set({ playing: false, pausedHidden: true, dwelling: false, pulseIndex: null });
  }

  dispose(): void {
    this.stopLoop();
    this.listeners.clear();
    this.endListeners.clear();
  }

  private stopLoop(): void {
    if (this.frame !== null) this.scheduler.cancel(this.frame);
    this.frame = null;
  }

  private loop(): void {
    this.frame = this.scheduler.request((now) => {
      this.frame = null;
      if (!this.snapshot.playing) return;
      const elapsed = Math.max(0, now - this.last);
      this.last = now;
      if (this.pacing && this.dwellUntil > now) {
        this.loop();
        return;
      }
      if (this.snapshot.dwelling) {
        this.set({ dwelling: false, pulseIndex: null });
      }
      const hint = this.pacing ? this.pacing(this.snapshot.index) : null;
      const rateScale = hint && typeof hint.rateScale === "number" && hint.rateScale > 0 ? hint.rateScale : 1;
      this.carry += (elapsed / 1000) * BASE_RATE * this.snapshot.speed * rateScale;
      const advance = Math.floor(this.carry);
      if (advance > 0) {
        this.carry -= advance;
        const last = this.snapshot.length - 1;
        let nextIndex = Math.min(last, this.snapshot.index + advance);
        let dwellMs = 0;
        if (this.pacing && nextIndex > this.snapshot.index) {
          for (let probe = this.snapshot.index + 1; probe <= nextIndex; probe += 1) {
            const h = probe !== this.lastDwelledIndex ? this.pacing(probe) : null;
            if (h && h.dwellMs && h.dwellMs > 0) {
              nextIndex = probe;
              dwellMs = h.dwellMs;
              this.lastDwelledIndex = probe;
              this.carry = 0;
              break;
            }
          }
        }
        const stillPlaying = nextIndex < last;
        if (stillPlaying && dwellMs > 0) {
          this.dwellUntil = now + dwellMs;
          this.set({ index: nextIndex, playing: true, dwelling: true, pulseIndex: nextIndex });
        } else {
          this.set({ index: nextIndex, playing: stillPlaying, dwelling: false, pulseIndex: null });
        }
        if (!stillPlaying) {
          this.endListeners.forEach((listener) => listener());
          return;
        }
      }
      this.loop();
    });
  }
}

export function useTransport(transport: ReplayTransport): TransportSnapshot {
  return useSyncExternalStore(transport.subscribe, transport.getSnapshot, transport.getSnapshot);
}

/**
 * Space toggles, ←/→ step one sample, Shift+←/→ jump ten (spec 08 §2.4).
 * Keys typed into a field are the field's. Meant for the replay section's own
 * `onKeyDown` (never `window`): elsewhere on the page the keys scroll as usual.
 * A key the chart region already handled (`defaultPrevented`) is not done twice.
 */
export function transportKey(
  transport: ReplayTransport,
  event: { key: string; code?: string; shiftKey: boolean; target: EventTarget | null; defaultPrevented?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean },
): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return false;
  const target = event.target as HTMLElement | null;
  const tag = target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
    /* The seek slider is an input, but its arrows should still move the transport. */
    if (!(tag === "INPUT" && (target as HTMLInputElement).type === "range")) return false;
  }
  if (event.key === " " || event.code === "Space") {
    if (tag === "BUTTON") return false;
    transport.toggle();
    return true;
  }
  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    const direction = event.key === "ArrowRight" ? 1 : -1;
    transport.step(direction * (event.shiftKey ? JUMP : 1));
    return true;
  }
  return false;
}

/**
 * The replay section's own `onKeyDown` (W5 §2.3): Space and the arrows act only
 * while focus is inside the section; elsewhere on the page they scroll and move
 * focus as usual (WCAG 2.1.4). A key the chart region already handled is not repeated.
 */
export function replayKeyDown(transport: ReplayTransport): (event: ReactKeyboardEvent<HTMLElement>) => void {
  return (event) => {
    if (transportKey(transport, event)) event.preventDefault();
  };
}
