/**
 * AI Native Loop — 01 `Analyze this` as a formula analysis (S12-P4A, QF-01-09; A2 §9.3, QE-T013).
 *
 * A2 §9.3: a formula analysis needs code, environment and budget — no alpha,
 * no market data. 01 therefore offers it without a data pick: the reader
 * writes the expression and the output name, the form builds the same
 * `FORMULA` spec 02 builds (`buildSpec`, binding null) and sends one
 * `POST analyses` with an idempotency key kept for this exact input. What the
 * page shows afterwards is the server's analysis (id and status as
 * answered); the result is read on 02 Write, where analysis cards live.
 *
 * What this form never does: evaluate the expression in the browser, invent
 * a status, retry by itself, or send without a session (the first Send
 * creates it).
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { newClientKey } from "../api/aiNativeClient";
import { analysisApi } from "../api/analysisClient";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import type { AiNativeAnalysis } from "../api/types";
import { OpenFocusButton } from "../shell/LibraryDialog";
import { buildSpec, EMPTY_FORM, formulaHelp } from "../state/writeIndicator";
import { AnalysisBudgetRow, useAnalysisBudget } from "./AnalysisBudget"; // S12-P30B (QF-BE-12)

export const FORMULA_NO_SESSION = "send a first message · an analysis belongs to a session";
export const FORMULA_DOES = "POST analyses · FORMULA · no alpha and no market data needed · one job per click · read the result on 02 Write";

/* S12-P7 (DX-335, walk-through #3): 01 names no binding, so the placeholder and help are those of a formula without inputs. */
const HELP = formulaHelp(null);

export function FormulaAnalyzeForm({ sessionId, draft, onClose, announce }: { sessionId: string | null; draft: string; onClose: () => void; announce?: (line: string) => void }) {
  const [question, setQuestion] = useState(draft.trim());
  const [expression, setExpression] = useState("");
  const [outputName, setOutputName] = useState("value");
  const [blocked, setBlocked] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState<AiNativeAnalysis | null>(null);
  /* One key per exact input: a retry of the same input reuses it, an edit starts a new one. */
  const [key, setKey] = useState(newClientKey);
  const budget = useAnalysisBudget(useCallback(() => setKey(newClientKey()), []));
  const formRef = useRef<HTMLFormElement | null>(null);
  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("input")?.focus();
  }, []);
  const edit = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setKey(newClientKey());
  };

  const submit = async () => {
    setRefusal(null);
    if (sessionId === null) {
      setBlocked(FORMULA_NO_SESSION);
      return;
    }
    const chosen = budget.choice(false);
    if (chosen.kind === "blocked") {
      setBlocked(chosen.reason);
      return;
    }
    const built = buildSpec({ ...EMPTY_FORM, kind: "FORMULA", question, expression, outputName }, null, null, chosen.budget);
    if (built.kind === "blocked") {
      setBlocked(built.reason);
      return;
    }
    setBlocked(null);
    setPending(true);
    try {
      const analysis = await analysisApi.create({ session_id: sessionId, spec: built.spec, idempotency_key: key });
      setCreated(analysis);
      announce?.(`Analyze this · ${analysis.analysis_id} · ${analysis.status}`);
    } catch (error) {
      setRefusal(toAiNativeRefusal(error).message);
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      ref={formRef}
      className="an-acard an-inline-form"
      aria-label="Analyze a formula"
      data-formula-form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <label className="mono an-note">
        question
        <input type="text" value={question} onChange={(event) => edit(setQuestion)(event.target.value)} />
      </label>
      <label className="mono an-note">
        formula
        <input type="text" className="mono" value={expression} placeholder={HELP.placeholder} onChange={(event) => edit(setExpression)(event.target.value)} />
      </label>
      <label className="mono an-note">
        output name
        <input type="text" className="mono" value={outputName} onChange={(event) => edit(setOutputName)(event.target.value)} />
      </label>
      <span className="mono an-note" data-formula-help>
        {HELP.inputs} · {HELP.functions}
      </span>
      <AnalysisBudgetRow budget={budget} scansWhole={false} />
      <button type="submit" className="an-btn primary" disabled={pending} aria-busy={pending || undefined} title={FORMULA_DOES}>
        Run formula
      </button>
      <button type="button" className="an-btn quiet" onClick={onClose}>
        Close
      </button>
      {blocked ? (
        <span className="an-reason mono" role="status" data-reason data-reason-kind="PRECONDITION">
          Run formula · {blocked}
        </span>
      ) : null}
      {refusal ? (
        <span className="an-reason mono" role="alert" data-formula-refusal>
          not created · {refusal}
        </span>
      ) : null}
      {created ? (
        <span className="mono an-note" data-formula-created>
          analysis <span className="mono">{created.analysis_id}</span> · {created.status} · as the server answered
          <OpenFocusButton label="Read it on 02 Write" target="ai_native_write" sessionRef={sessionId} does="opens 02 Write on this session · the analysis card reads this job" />
        </span>
      ) : null}
    </form>
  );
}
