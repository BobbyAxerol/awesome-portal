import { Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { act } from "@testing-library/react";

/** UNIT-only public model access. Neither native input nor browser performance evidence. */
export function sourceView(control: HTMLElement): EditorView {
  const view = EditorView.findFromDOM(control);
  if (!view) throw new Error("SourceInput is not mounted on this textbox");
  return view;
}

export function sourceText(control: HTMLElement): string {
  return sourceView(control).state.doc.toString();
}

export function sourceReadOnly(control: HTMLElement): boolean {
  const view = sourceView(control);
  return view.state.readOnly && !view.state.facet(EditorView.editable);
}

export function changeSource(control: HTMLElement, text: string): void {
  const view = sourceView(control);
  if (view.state.readOnly || !view.state.facet(EditorView.editable)) {
    throw new Error("Unit edit refused: source is locked");
  }
  act(() => view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    annotations: Transaction.userEvent.of("input.type"),
  }));
}
