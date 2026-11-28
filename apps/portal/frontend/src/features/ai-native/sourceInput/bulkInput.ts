import { isolateHistory } from "@codemirror/commands";
import { EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/** UTF-16 units, not the backend's independent UTF-8 source byte cap. */
export const MIN_BULK_CODE_UNITS = 32768;

export interface InputFacts {
  isTrusted: boolean;
  cancelable: boolean;
  defaultPrevented: boolean;
  inputType: string;
  data: string | null;
  isComposing: boolean;
}

export function eligibleBulkInput(
  event: InputFacts, readOnly: boolean, editable: boolean, composing: boolean,
): event is InputFacts & { data: string } {
  return event.isTrusted && event.cancelable && !event.defaultPrevented &&
    !readOnly && editable && !composing && !event.isComposing &&
    event.inputType === "insertText" && typeof event.data === "string" &&
    event.data.length >= MIN_BULK_CODE_UNITS;
}

export function checkedRange(length: number, from: number, to: number): boolean {
  return Number.isSafeInteger(length) && Number.isSafeInteger(from) &&
    Number.isSafeInteger(to) && length >= 0 && from >= 0 && from <= to && to <= length;
}

/** One normal, isolated history item; invalid offsets are refused, never clamped. */
export function bulkTransaction(state: EditorState, data: string, from: number, to: number): Transaction | null {
  if (state.readOnly || !checkedRange(state.doc.length, from, to)) return null;
  const insert = state.toText(data);
  return state.update({
    changes: { from, to, insert },
    selection: EditorSelection.cursor(from + insert.length),
    annotations: [Transaction.userEvent.of("input.type"), isolateHistory.of("full")],
    scrollIntoView: true,
  });
}

function targetRange(event: InputEvent, view: EditorView): { from: number; to: number } | null {
  const ranges = event.getTargetRanges();
  let start: Node, end: Node, startOffset: number, endOffset: number;
  if (ranges.length === 1) {
    const range = ranges[0];
    start = range.startContainer; startOffset = range.startOffset;
    end = range.endContainer; endOffset = range.endOffset;
  } else if (ranges.length === 0) {
    const selection = view.contentDOM.ownerDocument.getSelection();
    if (!selection || selection.rangeCount !== 1) return null;
    const range = selection.getRangeAt(0);
    start = range.startContainer; startOffset = range.startOffset;
    end = range.endContainer; endOffset = range.endOffset;
  } else return null;
  if (!view.contentDOM.contains(start) || !view.contentDOM.contains(end)) return null;
  try {
    const from = view.posAtDOM(start, startOffset), to = view.posAtDOM(end, endOffset);
    return checkedRange(view.state.doc.length, from, to) ? { from, to } : null;
  } catch { return null; }
}

/** Small input, paste, composition and noncancelable input keep the library path. */
export const bulkInput = EditorView.domEventHandlers({
  beforeinput(event: InputEvent, view: EditorView) {
    const state = view.state;
    if (!eligibleBulkInput(event, state.readOnly, state.facet(EditorView.editable), view.composing)) return false;
    const range = targetRange(event, view);
    if (!range || view.state !== state) return false;
    const transaction = bulkTransaction(state, event.data, range.from, range.to);
    if (!transaction) return false;
    view.dispatch(transaction);
    // Returning true is the public domEventHandlers contract for preventing native mutation.
    return true;
  },
});
