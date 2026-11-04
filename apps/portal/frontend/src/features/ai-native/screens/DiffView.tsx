/**
 * AI Native Loop — line diff of two exact sources (S4-A1, DX-130; spec 02
 * §3 Path A step 4 "Review diff", §8.4 Dock "diff (candidate source, LCS,
 * context 0)"). Shared with screen 03 (S4-A2).
 *
 * The diff is computed here from the two texts the read models carry (the
 * base revision's `source_text` and the proposal's `candidate_text`, or two
 * revisions), with an in-house longest-common-subsequence over lines. Only
 * changed lines are shown (context 0), grouped into hunks; the header says
 * `+n −m lines`. Hunks are reachable from the keyboard through native
 * buttons (`previous hunk`, `next hunk`, one header button per hunk that
 * folds it); focus moves with `focus()`, never with a tab order hack or a
 * scroll call.
 *
 * What this file never does: apply, save or merge anything (display only),
 * fetch a source, guess a semantic change, or show a line the texts do not
 * contain. A pair too large for the in-browser LCS is said so in words.
 */

import { useMemo, useRef, useState } from "react";

import { LOCAL_DISABLED_REASON } from "../state/disabledReason"; // S9-F12

/** One line operation of the LCS walk: kept, removed from `before`, added in `after`. */
export interface DiffOp {
  kind: "KEEP" | "DEL" | "ADD";
  /** 1-based line in `before` (null for ADD). */
  a: number | null;
  /** 1-based line in `after` (null for DEL). */
  b: number | null;
  text: string;
}

/** A run of changed lines (context 0). */
export interface DiffHunk {
  index: number;
  /** First line of the hunk in `before` / `after` (the line it sits at when nothing was removed / added). */
  aStart: number;
  bStart: number;
  removed: number;
  added: number;
  ops: DiffOp[];
}

export interface DiffStats {
  added: number;
  removed: number;
}

/** Above this many LCS cells (after trimming the common prefix and suffix) the diff is refused in words. */
export const DIFF_CELL_LIMIT = 4_000_000;

function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  // A trailing newline ends the last line; it is not an extra empty line.
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * Line diff by LCS. The common prefix and suffix are kept without entering
 * the table, so a small edit in a long file stays cheap. Returns null when
 * the middle part is larger than `DIFF_CELL_LIMIT` cells.
 */
export function lineDiff(before: string, after: string): DiffOp[] | null {
  const a = splitLines(before);
  const b = splitLines(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  if (n * m > DIFF_CELL_LIMIT) return null;

  const ops: DiffOp[] = [];
  for (let i = 0; i < head; i += 1) ops.push({ kind: "KEEP", a: i + 1, b: i + 1, text: a[i] });

  const width = m + 1;
  const table = new Int32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[head + i] === b[head + j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[head + i] === b[head + j]) {
      ops.push({ kind: "KEEP", a: head + i + 1, b: head + j + 1, text: a[head + i] });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      ops.push({ kind: "DEL", a: head + i + 1, b: null, text: a[head + i] });
      i += 1;
    } else {
      ops.push({ kind: "ADD", a: null, b: head + j + 1, text: b[head + j] });
      j += 1;
    }
  }
  for (; i < n; i += 1) ops.push({ kind: "DEL", a: head + i + 1, b: null, text: a[head + i] });
  for (; j < m; j += 1) ops.push({ kind: "ADD", a: null, b: head + j + 1, text: b[head + j] });

  for (let k = 0; k < tail; k += 1) {
    ops.push({ kind: "KEEP", a: a.length - tail + k + 1, b: b.length - tail + k + 1, text: a[a.length - tail + k] });
  }
  return ops;
}

/** Changed lines grouped into hunks, context 0. */
export function diffHunks(ops: readonly DiffOp[]): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | null = null;
  let aLine = 1;
  let bLine = 1;
  for (const op of ops) {
    if (op.kind === "KEEP") {
      current = null;
      aLine = (op.a ?? aLine) + 1;
      bLine = (op.b ?? bLine) + 1;
      continue;
    }
    if (current === null) {
      current = { index: hunks.length, aStart: op.a ?? aLine, bStart: op.b ?? bLine, removed: 0, added: 0, ops: [] };
      hunks.push(current);
    }
    current.ops.push(op);
    if (op.kind === "DEL") {
      current.removed += 1;
      aLine = (op.a ?? aLine) + 1;
    } else {
      current.added += 1;
      bLine = (op.b ?? bLine) + 1;
    }
  }
  return hunks;
}

export function diffStats(ops: readonly DiffOp[]): DiffStats {
  let added = 0;
  let removed = 0;
  for (const op of ops) {
    if (op.kind === "ADD") added += 1;
    else if (op.kind === "DEL") removed += 1;
  }
  return { added, removed };
}

/** `+n −m lines` — the header of every diff (U+2212 minus). */
export function diffStatsText(stats: DiffStats): string {
  return `+${stats.added} −${stats.removed} lines`;
}

export interface DiffViewProps {
  /** Exact bytes of the base (for example the `dr_` revision's `source_text`). */
  before: string;
  /** Exact bytes of the other side (a proposal's `candidate_text`, or another revision). */
  after: string;
  /** Id of the base side, mono (for example `dr_0001`). */
  beforeLabel: string;
  /** Id of the other side, mono (for example `pp_0001` or `dr_0002`). */
  afterLabel: string;
  /** Accessible name of the region; default `Source diff`. */
  label?: string;
  /** A line of `before` to mark (for example the line a question pointed at). */
  markedBeforeLine?: number | null;
}

/**
 * The diff region. Props are stable for screen 02 and screen 03: two exact
 * texts and their ids; everything else is derived.
 */
export function DiffView({ before, after, beforeLabel, afterLabel, label = "Source diff", markedBeforeLine = null }: DiffViewProps) {
  const ops = useMemo(() => lineDiff(before, after), [before, after]);
  const hunks = useMemo(() => (ops ? diffHunks(ops) : []), [ops]);
  const stats = useMemo(() => (ops ? diffStats(ops) : null), [ops]);
  const [active, setActive] = useState(0);
  const [folded, setFolded] = useState<ReadonlySet<number>>(() => new Set());
  const headers = useRef<Array<HTMLButtonElement | null>>([]);

  const go = (next: number) => {
    const target = Math.max(0, Math.min(hunks.length - 1, next));
    setActive(target);
    headers.current[target]?.focus();
  };
  const toggle = (index: number) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <section className="an-diff" aria-label={label} data-diff-view>
      <div className="an-diff-head">
        <span className="mono" data-diff-sides>{`${beforeLabel} → ${afterLabel}`}</span>
        <span className="mono" data-diff-stats>
          {stats ? diffStatsText(stats) : "diff not computed"}
        </span>
        <span className="an-diff-note">LCS · context 0</span>
        {hunks.length > 1 ? (
          <span className="an-diff-nav">
            <button type="button" className="an-btn quiet" disabled={active <= 0} title={active <= 0 ? LOCAL_DISABLED_REASON.firstHunk : undefined} onClick={() => go(active - 1)}>
              previous hunk
            </button>
            <button type="button" className="an-btn quiet" disabled={active >= hunks.length - 1} title={active >= hunks.length - 1 ? LOCAL_DISABLED_REASON.lastHunk : undefined} onClick={() => go(active + 1)}>
              next hunk
            </button>
          </span>
        ) : null}
      </div>
      {ops === null ? (
        <p className="an-diff-absent mono" data-diff-absent="TOO_LARGE">
          diff too large for the in-browser LCS · open both revisions instead
        </p>
      ) : hunks.length === 0 ? (
        <p className="an-diff-absent mono" data-diff-absent="IDENTICAL">
          {`no line differs · ${beforeLabel} and ${afterLabel} have the same lines`}
        </p>
      ) : (
        <ol className="an-diff-hunks">
          {hunks.map((hunk) => {
            const isFolded = folded.has(hunk.index);
            return (
              <li key={hunk.index} className="an-diff-hunk" data-active={hunk.index === active || undefined}>
                <button
                  type="button"
                  className="an-diff-hunk-head mono"
                  ref={(el) => {
                    headers.current[hunk.index] = el;
                  }}
                  aria-expanded={!isFolded}
                  aria-current={hunk.index === active ? "true" : undefined}
                  onClick={() => {
                    setActive(hunk.index);
                    toggle(hunk.index);
                  }}
                >
                  {`hunk ${hunk.index + 1} · ${beforeLabel} line ${hunk.aStart} · ${afterLabel} line ${hunk.bStart} · +${hunk.added} −${hunk.removed}`}
                </button>
                {isFolded ? null : (
                  <div className="an-diff-lines mono">
                    {hunk.ops.map((op, k) => (
                      <div
                        key={k}
                        className={`an-diff-row ${op.kind === "ADD" ? "add" : "del"}`}
                        data-diff-op={op.kind}
                        data-marked={op.kind === "DEL" && op.a !== null && op.a === markedBeforeLine ? "true" : undefined}
                      >
                        <span className="ln" aria-hidden="true">{op.a ?? ""}</span>
                        <span className="ln" aria-hidden="true">{op.b ?? ""}</span>
                        <span className="sign">{op.kind === "ADD" ? "+" : "−"}</span>
                        <span className="t">{op.text}</span>
                      </div>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
