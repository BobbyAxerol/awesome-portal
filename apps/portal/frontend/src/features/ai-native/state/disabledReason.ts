/**
 * S9-F12 (F12-Q2-1, F12-A1-5) · the local preconditions a disabled AI Native
 * control states when the server sent no reason for it (guard
 * `src/execution/disabledReason.test.ts`, §3.5). A control that has a server
 * affordance keeps the server's reason; these sentences cover only what the
 * browser itself knows: a request of this control in flight, or the edge of a
 * list the control steps through.
 */
export const LOCAL_DISABLED_REASON = {
  /** The control's own request was sent once; nothing is sent twice. */
  pending: "sent · waiting for the server's answer",
  noBars: "no bars drawn · nothing to step through",
  firstBar: "the cursor is on the first bar",
  lastBar: "the cursor is on the last bar",
  noCursor: "no bar selected · nothing to clear",
  firstHunk: "this is the first hunk",
  lastHunk: "this is the last hunk",
} as const;
