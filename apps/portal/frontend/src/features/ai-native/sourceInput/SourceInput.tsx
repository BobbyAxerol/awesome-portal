import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { Annotation, Compartment, EditorState, Transaction, type Extension } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { useLayoutEffect, useRef } from "react";

import { bulkInput } from "./bulkInput";
import "./sourceInput.css";

export interface SourceInputProps {
  /** Raw parent buffer remains authoritative. Display/editing uses textarea-equivalent LF. */
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  label?: string;
  describedBy?: string;
  /** Explicit adoption/Reload intent, NOT the revision id or saving/read-only flag. */
  resetKey?: string | number;
}

const external = Annotation.define<boolean>();

function inputAttributes(readOnly: boolean, label: string, describedBy: string | undefined) {
  return [
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorView.contentAttributes.of({
      "aria-label": label,
      "aria-readonly": String(readOnly),
      "aria-multiline": "true",
      ...(describedBy === undefined ? {} : { "aria-describedby": describedBy }),
      role: "textbox", tabindex: "0", spellcheck: "false",
      autocapitalize: "off", autocomplete: "off", autocorrect: "off",
    }),
  ];
}

/**
 * Input-only foundation. No Save, storage, revision/digest, network or permissions.
 * S1 deliberately has no production caller; SourceEditor still owns all CAS/buffer rules.
 */
export function SourceInput(props: SourceInputProps) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  const runtime = useRef<{
    view: EditorView;
    locks: Compartment;
    extensions: Extension[];
    previous: SourceInputProps;
  } | null>(null);

  // Commit the latest callback before mounting/reconciling the imperative view.
  useLayoutEffect(() => { latest.current = props; });

  useLayoutEffect(() => {
    const initial = latest.current;
    const locks = new Compartment();
    const extensions = [
      history(),
      // Deliberately omit indentWithTab: Tab/Shift-Tab leave the control.
      keymap.of([...defaultKeymap, ...historyKeymap]),
      lineNumbers(), bulkInput,
      locks.of(inputAttributes(initial.readOnly ?? false, initial.label ?? "Source", initial.describedBy)),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || update.transactions.every((tr) => tr.annotation(external))) return;
        latest.current.onChange(update.state.doc.toString());
      }),
    ];
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({ doc: initial.value, extensions }),
    });
    runtime.current = { view, locks, extensions, previous: initial };
    return () => { runtime.current = null; view.destroy(); };
  }, []);

  useLayoutEffect(() => {
    const current = runtime.current;
    if (!current) return;
    const { view, locks, previous } = current;
    if ((props.readOnly ?? false) !== (previous.readOnly ?? false) ||
        props.label !== previous.label || props.describedBy !== previous.describedBy) {
      view.dispatch({ effects: locks.reconfigure(inputAttributes(props.readOnly ?? false, props.label ?? "Source", props.describedBy)) });
    }
    if (!Object.is(props.resetKey ?? 0, previous.resetKey ?? 0)) {
      // Intentional new history boundary, including when the bytes did not change.
      view.setState(EditorState.create({ doc: props.value, extensions: current.extensions }));
      // extensions contains the initial compartment value; apply current locks after reset.
      view.dispatch({ effects: locks.reconfigure(inputAttributes(props.readOnly ?? false, props.label ?? "Source", props.describedBy)) });
    } else if (props.value !== previous.value) {
      const next = view.state.toText(props.value);
      if (!view.state.doc.eq(next)) {
        // Controlled non-echo replacement is not a user edit. Server/Reload callers
        // must additionally change resetKey to discard the previous undo boundary.
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: next },
          annotations: [external.of(true), Transaction.addToHistory.of(false)],
        });
      }
    }
    current.previous = props;
  });

  return <div ref={host} className="an-source-input" data-read-only={props.readOnly || undefined} />;
}
