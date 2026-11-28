/**
 * AI Native Loop — alpha research profile records on 05 (spec 05 §3 step 6,
 * §4 Proposal / Assessment axes; S2_W2_COMMON, RV45-03).
 *
 * Observation, assessment and decision are three objects with their own
 * status, drawn as three card kinds in the agent-card frame: an observation
 * (`Evidence finding`) with its assertion, C06 value or typed absence, method,
 * scope and the receipts it cites; an assessment with `evidence_status` and,
 * beside it, `review_status` (an AI draft stays `PROPOSED`); a decision
 * proposal with its state — accepted on 06, never here.
 *
 * Values are the profile's, verbatim: `value_decimal` is shown as the string
 * it is, ids are mono, a missing method or rival is a typed absence. Newest
 * first as the server ordered them; a cut page says so.
 *
 * S7-A2 (additive, DX-207…DX-209): an observation shows its `role` and the
 * `check` that admitted its value when the server sends them; a decision
 * shows REJECTED with its reason, the derived effects (`rejects nothing ·
 * source unchanged · no new run` for the C07 constants), `would supersede`,
 * and `Review decision` (navigation to 06 Next, never an accept); the
 * actor's own records offer `Retract` (reason dialog, `aria-modal`) and a
 * retracted record keeps its body with a tombstone row. Every one of these
 * appears only when the caller passes `actions` (the readout flag is on):
 * without it the S2 cards render byte for byte.
 *
 * S10-A1 (DX-295, S10-B2): an AGENT record still PROPOSED is drawn as a
 * proposal (`agent proposal` chip) with `Accept proposal` (`records.accept`,
 * user only, confirmation dialog) beside Retract; an accepted record keeps
 * its body and shows the acceptance row; the core idea and the invariants
 * have their own panel (approved set, drafts, one CAS approval). Both appear
 * only when the caller passes the S10 actions.
 *
 * What this component never does: accept a decision, upgrade an assessment,
 * or count anything into a verdict.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import type { AiNativeRefusal } from "../api/aiNativeRefusal";
import type {
  ActionAffordance,
  AiNativeAlphaProfile,
  AiNativeCoreEntry,
  AiNativeProfileCore,
  AiNativeAssessment,
  AiNativeDecision,
  AiNativeDecisionProposedEffects,
  AiNativeObservation,
  AiNativeProfileRef,
  AiNativeRecordRetracted,
} from "../api/types";
import { trapTab } from "../shell/AiNativeShell";
import { actionState } from "../shell/ActionButton";
import { c06Text } from "../state/readResults";
import { NO_EFFECTS, REVIEW_DECISION, REVIEW_DECISION_TITLE, ROLE_WORD } from "../state/readout";
import { timestampText } from "./EvidenceCard";
import { ResolveLink } from "../shell/LibraryDialog";
import { NO_METRIC_LOCATOR, parseEvidenceRef } from "../state/returnContext"; // A3-G F48
import { Kv } from "./StartResearch";
// S10-A1
import {
  ACCEPT_KEEP,
  ACCEPT_LABEL,
  ACCEPT_TITLE,
  acceptable,
  acceptedText,
  AGENT_PROPOSAL,
  approvedSelection,
  CORE_ADD,
  CORE_ADD_TITLE,
  CORE_APPROVE,
  CORE_APPROVE_TITLE,
  CORE_HEAD,
  CORE_NO_TEXT,
  coreCandidates,
  coreIdeaText,
  coreRevisionText,
  INVARIANTS_MAX,
  invariantTexts,
  type AcceptableRecord,
  type CoreSelection,
  type ProfileWrites,
} from "../state/profileWrites";
// end S10-A1

function refText(ref: AiNativeProfileRef): string {
  const parts = [ref.operation_id, ref.ref.run_id, ref.ref.lane, ref.ref.revision].filter((part) => part !== undefined);
  return parts.join(" · ");
}

function Refs({ refs }: { refs: readonly AiNativeProfileRef[] }) {
  return (
    <Kv
      k="refs"
      v={refs.length > 0 ? refs.map(refText).join(" | ") : "no ref cited"}
      absent={refs.length === 0}
      title="the receipts this record cites"
      width={104}
    />
  );
}

function scopeText(scope: AiNativeObservation["scope"]): string {
  return [
    scope.lane ? `lane ${scope.lane}` : "lane not scoped",
    scope.window ? `window ${scope.window}` : "window not scoped",
    scope.fold !== null ? `fold ${scope.fold}` : "no fold",
  ].join(" · ");
}

export function ObservationCard({ record, actions, runtime }: { record: AiNativeObservation; actions?: RecordActions; /** The session's evidence source: a record publishes none of its own, and a fixture run names nothing in QuantBT. */ runtime: string | null }) {
  const citedRun = runtime === "FIXTURE" ? null : record.run_id;
  return (
    <div
      className="an-acard"
      data-record={record.record_id}
      data-record-kind="OBSERVATION"
      aria-current={actions?.focusedRecord === record.record_id ? "true" : undefined}
      data-focused={actions?.focusedRecord === record.record_id ? "" : undefined}
    >
      <div className="ah">
        <span className="an-chip green">Evidence finding</span>
        <span className="t mono">{record.record_id}</span>
        <span className="an-chip" title="review status of this observation">
          {record.review_status === "PROPOSED" ? "proposed" : "recorded"}
        </span>
        <ProposalChip record={record} />
      </div>
      <div className="ab">
        <Kv k="finding" v={record.assertion} width={104} />
        <Kv
          k="value"
          v={record.value ? c06Text(record.value) : "no value · assertion only"}
          absent={record.value === null || record.value.state !== "PRESENT"}
          title={record.value?.state === "PRESENT" ? "C06 value · as recorded with its evidence ref" : "typed absence · never a zero"}
          width={104}
        />
        <Kv k="method" v={record.method ?? "no method stated"} absent={record.method === null} width={104} />
        <Kv k="scope" v={scopeText(record.scope)} width={104} />
        <Kv k="run" v={record.run_id ?? "no run cited"} absent={record.run_id === null} width={104} />
        {/* S12-P24 (QF-05-13): the finding opens the run it cites; only where the caller reads a run (05). */}
        {!actions?.onOpenSource ? (
          <ResolveLink target="evidence_hub" targetRef={citedRun} className="an-btn quiet mono an-drawer-link" aria-label={`open source of ${record.record_id}`} title={`${record.record_id} · cites ${record.run_id ?? ""} · opens the Evidence Hub of that run`} data-record-source={record.record_id}>
            open ›
          </ResolveLink>
        ) : citedRun ? (
          <button
            type="button"
            className="an-btn quiet mono an-drawer-link"
            aria-label={`open source of ${record.record_id}`}
            title={`${record.record_id} · cites ${citedRun} · opens the Evidence Hub of that run · Back returns here with this finding marked${record.value?.state === "PRESENT" && parseEvidenceRef(record.value.evidence_ref) ? ` · at ${record.value.evidence_ref}` : ` · ${NO_METRIC_LOCATOR}`}`}
            data-locator={record.value?.state === "PRESENT" && parseEvidenceRef(record.value.evidence_ref) ? record.value.evidence_ref : "NONE"}
            onClick={() => actions.onOpenSource?.(record.record_id, citedRun, record.value?.state === "PRESENT" ? record.value.evidence_ref : null)}
            data-record-source={record.record_id}
          >
            open ›
          </button>
        ) : null}
        <Refs refs={record.refs} />
        <Kv k="author" v={`${record.author.source} · ${timestampText(record.created_at_utc_ms)}`} width={104} />
        {/* S7-A2 */}
        {record.role !== undefined ? <Kv k="role" v={ROLE_WORD[record.role] ?? record.role} title={`${record.role} · what this observation is to the profile`} width={104} /> : null}
        {record.check !== undefined ? (
          <Kv
            k="check"
            v={record.check ? `${record.check.method} · ${record.check.revision ?? "revision not published"}` : "no value check · assertion only"}
            absent={record.check === null}
            title={record.check ? `${record.check.method} · how the server admitted the value` : "no value check · nothing to check without a value"}
            width={104}
          />
        ) : null}
        {/* end S7-A2 */}
      </div>
      <RecordFoot record={record} actions={actions} />
    </div>
  );
}

export function AssessmentCard({ record, actions }: { record: AiNativeAssessment; actions?: RecordActions }) {
  return (
    <div className="an-acard" data-record={record.record_id} data-record-kind="ASSESSMENT">
      <div className="ah">
        <span className="an-chip teal">Assessment</span>
        <span className="t mono">{record.record_id}</span>
        <span className="an-chip" title="review status · an AI draft keeps PROPOSED beside the evidence status">
          review · {record.review_status}
        </span>
        <ProposalChip record={record} />
      </div>
      <div className="ab">
        <Kv k="hypothesis" v={record.hypothesis} width={104} />
        <Kv k="assessment" v={record.evidence_status} title="evidence status in this scope · never upgraded here" width={104} />
        <Kv k="rivals" v={record.rivals.length > 0 ? record.rivals.join(" · ") : "no rival named"} absent={record.rivals.length === 0} width={104} />
        <Kv k="observations" v={record.observation_ids.join(" · ")} width={104} />
        <Kv k="reasoning" v={record.reasoning_summary} width={104} />
        <Refs refs={record.refs} />
      </div>
      <RecordFoot record={record} actions={actions} />
    </div>
  );
}

export function DecisionCard({ record, actions }: { record: AiNativeDecision; actions?: RecordActions }) {
  return (
    <div className="an-acard" data-record={record.record_id} data-record-kind="DECISION">
      <div className="ah">
        <span className="an-chip gold">Decision proposal</span>
        <span className="t mono">{record.record_id}</span>
        <span className="an-chip" title="decision state · accepted on 06 Next, never on this screen">
          {record.state}
        </span>
      </div>
      <div className="ab">
        <Kv k="decision" v={record.decision} width={104} />
        <Kv k="rationale" v={record.rationale} width={104} />
        <Kv
          k="assessments"
          v={record.assessment_ids.length > 0 ? record.assessment_ids.join(" · ") : "no assessment cited"}
          absent={record.assessment_ids.length === 0}
          width={104}
        />
        <Kv k="revision" v={record.profile_revision ?? "no profile revision yet"} absent={record.profile_revision === null} width={104} />
        <Refs refs={record.refs} />
        {/* S7-A2 · DX-207: rejection, derived effects and would-supersede, as the server derived them. */}
        {record.rejected ? (
          <Kv
            k="rejected"
            v={`${record.rejected.reason ?? "no reason given"} · ${record.rejected.actor_user_id} · ${timestampText(record.rejected.at_utc_ms)}`}
            title={`${record.rejected.reason ?? "no reason given"} · rejected proposal · nothing about the assessment changed`}
            width={104}
          />
        ) : null}
        {record.proposed_effects !== undefined ? (
          <Kv k="effects" v={effectsText(record.proposed_effects)} title={`${effectsText(record.proposed_effects)} · derived by the server · a decision updates research priority only`} width={104} />
        ) : null}
        {record.would_supersede_decision_id !== undefined ? (
          <Kv
            k="supersedes"
            v={record.would_supersede_decision_id ? `${record.would_supersede_decision_id} on accept` : "nothing · no accepted decision yet"}
            absent={record.would_supersede_decision_id === null}
            title={`${record.would_supersede_decision_id ?? "nothing"} · the decision accepted now would be superseded on accept · history kept`}
            width={104}
          />
        ) : null}
        {/* end S7-A2 */}
      </div>
      <div className="af">
        {actions?.onReviewDecision && record.state === "PROPOSED" && !record.retracted ? (
          <button type="button" className="an-btn quiet" title={`${REVIEW_DECISION_TITLE} · ${record.record_id}`} onClick={() => actions.onReviewDecision?.(record.record_id)} data-review-decision>
            {REVIEW_DECISION}
          </button>
        ) : null}
        {actions?.decisionActions ? actions.decisionActions(record) : null}
        <span className="mono an-note">acceptance happens on 06 Next · accepting never changes evidence</span>
      </div>
      <RecordFoot record={record} actions={actions} />
    </div>
  );
}

/* ------------------------------------------------------------ S7-A2 parts */

export type ProfileRecord = AiNativeObservation | AiNativeAssessment | AiNativeDecision;

/**
 * What a screen lets the cards do (S7-A2). Absent → the S2 cards. Retract is
 * a user route (`records.retract`): the dialog asks a reason, the caller
 * posts it once (one idempotency key per intent) and returns the refusal or
 * null; nothing is struck through before the server answers.
 */
export interface RecordActions {
  /** The signed-in actor: only their records offer Retract (the server checks again). */
  actor: string;
  // S10-A1 (DX-295): the user's acceptance of an AGENT proposal; absent → no Accept control (the S7 cards).
  /** The snapshot's `records.accept` affordance (null when not offered). */
  acceptAffordance?: ActionAffordance | null;
  onAccept?: (record: AcceptableRecord) => Promise<AiNativeRefusal | null>;
  /** The snapshot's `profile_core.approve` affordance and the writes behind it; absent → the core panel reads only. */
  coreAffordance?: ActionAffordance | null;
  coreWrites?: ProfileWrites;
  // end S10-A1
  /** The snapshot's `records.retract` affordance (null when not offered). */
  retractAffordance: ActionAffordance | null;
  onRetract: (record: ProfileRecord, reason: string) => Promise<AiNativeRefusal | null>;
  /** `Review decision` → 06 Next with the decision id (navigation only). */
  onReviewDecision?: (decisionId: string) => void;
  /** Extra decision controls a screen adds (06: Accept / Reject); 05 passes none. */
  decisionActions?: (record: AiNativeDecision) => ReactNode;
  /** S12-P24 (QF-05-13): an observation opens the run it cites (05 only); `focusedRecord` is the one a Back returned to. */
  onOpenSource?: (recordId: string, runId: string, evidenceRef?: string | null) => void;
  focusedRecord?: string | null;
}

function effectsText(effects: AiNativeDecisionProposedEffects): string {
  if (effects.update_research_priority && !effects.mark_hypothesis_rejected && !effects.mutate_alpha_source && !effects.start_new_runs) return NO_EFFECTS;
  return [
    `research priority ${effects.update_research_priority ? "updated" : "unchanged"}`,
    `hypothesis ${effects.mark_hypothesis_rejected ? "marked rejected" : "unchanged"}`,
    `source ${effects.mutate_alpha_source ? "changed" : "unchanged"}`,
    effects.start_new_runs ? "new runs" : "no new run",
  ].join(" · ");
}

function authorOf(record: ProfileRecord): string {
  return record.kind === "DECISION" ? record.proposed_by.actor_user_id : record.author.actor_user_id;
}

/** Presentation only (the server decides, 409 RECORD_NOT_RETRACTABLE): own record, not yet retracted, never an accepted / superseded decision. */
export function retractable(record: ProfileRecord, actor: string): boolean {
  if (record.retracted) return false;
  if (authorOf(record) !== actor) return false;
  return record.kind !== "DECISION" || record.state === "PROPOSED" || record.state === "REJECTED";
}

/** `[SUY RA]` the retract words. */
export const RETRACT_LABEL = "Retract";
export const RETRACT_TITLE = "records.retract · keeps the body for you · the model sees a tombstone · once per record";
export const RETRACT_KEEP = "Keep record";
export const RETRACT_NO_REASON = "write why you retract it first";

/** The tombstone row a retracted record keeps after its receipt (DX-208). */
export function tombstoneText(retracted: AiNativeRecordRetracted): string {
  return `retracted · ${retracted.retraction_id} · ${retracted.reason} · ${retracted.actor_user_id} · ${timestampText(retracted.at_utc_ms)}`;
}

/** S7-A1 (additive export): 06 draws its own decision rows (`S06:220`) and reuses this foot for Retract and the tombstone. */
export function RecordFoot({ record, actions }: { record: ProfileRecord; actions?: RecordActions }) {
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  if (record.retracted) {
    return (
      <div className="an-tombstone mono" data-tombstone={record.record_id} title={`${tombstoneText(record.retracted)} · the body stays for you · model-facing reads get a tombstone`}>
        {tombstoneText(record.retracted)}
      </div>
    );
  }
  /* S10-A1: the acceptance row of an accepted proposal, and Accept on a proposal still open. */
  const acceptedRow = record.kind !== "DECISION" && record.accepted ? <AcceptedRow accepted={record.accepted} recordId={record.record_id} /> : null;
  const accept = actions?.onAccept && record.kind !== "DECISION" && acceptable(record) ? <AcceptControl record={record} affordance={actions.acceptAffordance ?? null} onAccept={actions.onAccept} /> : null;
  if (!actions || !retractable(record, actions.actor)) {
    return acceptedRow || accept ? (
      <div className="an-record-foot">
        {acceptedRow}
        {accept}
      </div>
    ) : null;
  }
  const state = actionState(actions.retractAffordance, "retract is not offered in this session");
  return (
    <div className="an-record-foot">
      {acceptedRow}
      {accept}
      <button
        type="button"
        className="an-btn quiet"
        disabled={!state.enabled}
        aria-describedby={state.reason ? reasonId : undefined}
        title={`${RETRACT_TITLE} · ${record.record_id}`}
        onClick={() => setOpen(true)}
        data-retract={record.record_id}
      >
        {RETRACT_LABEL}
      </button>
      {state.reason ? (
        <span id={reasonId} className="an-reason mono" data-reason>
          {RETRACT_LABEL} · {state.reason}
        </span>
      ) : null}
      {open ? <RetractDialog record={record} onRetract={actions.onRetract} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

/** The reason dialog of a retraction: `aria-modal`, focus on the safe button, Tab trapped, Esc returns focus. */
function RetractDialog({
  record,
  onRetract,
  onClose,
}: {
  record: ProfileRecord;
  onRetract: RecordActions["onRetract"];
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const safe = useRef<HTMLButtonElement | null>(null);
  const [reason, setReason] = useState("");
  const [blocked, setBlocked] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<AiNativeRefusal | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    safe.current?.focus();
    return () => {
      if (opener && opener.isConnected) opener.focus();
    };
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    trapTab(event, panel.current);
  };
  const submit = async () => {
    if (pending) return;
    if (reason.trim().length === 0) {
      setBlocked(RETRACT_NO_REASON);
      return;
    }
    setBlocked(null);
    setPending(true);
    try {
      const refused = await onRetract(record, reason.trim());
      if (refused === null) onClose();
      else setRefusal(refused);
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="an-expand an-confirm" data-confirm="Retract record">
      <div className="an-expand-backdrop" onClick={onClose} aria-hidden="true" />
      <div ref={panel} className="an-confirm-panel" role="dialog" aria-modal="true" aria-label="Retract record" onKeyDown={onKeyDown}>
        <div className="an-confirm-title mono">{`${RETRACT_LABEL} ${record.record_id} · ${record.kind}`}</div>
        <div className="an-confirm-line mono">keeps the body for you · the model sees a tombstone · nothing else changes</div>
        <label className="an-lesson-field">
          <span className="an-lbl">reason</span>
          <textarea rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        {blocked ? (
          <div className="an-reason mono" role="alert" data-retract-blocked>
            {blocked}
          </div>
        ) : null}
        {refusal ? (
          <div className="an-reason mono" role="alert" data-retract-refusal>
            not retracted · {refusal.message}
          </div>
        ) : null}
        <div className="an-verify-actions">
          <button ref={safe} type="button" className="an-btn primary" onClick={onClose} data-confirm-safe>
            {RETRACT_KEEP}
          </button>
          <button type="button" className="an-btn quiet" disabled={pending} aria-busy={pending || undefined} onClick={() => void submit()} data-confirm-go>
            {RETRACT_LABEL}
          </button>
        </div>
      </div>
    </div>
  );
}
/* end S7-A2 */

/* ------------------------------------------------------------ S10-A1 parts */

/** `agent proposal` on an AGENT record still PROPOSED (presentation; the review status is the server's). */
function ProposalChip({ record }: { record: AiNativeObservation | AiNativeAssessment }) {
  if (!acceptable(record)) return null;
  return (
    <span className="an-chip gold" title={`${AGENT_PROPOSAL} · written by the agent · yours only once you accept it`} data-agent-proposal={record.record_id}>
      {AGENT_PROPOSAL}
    </span>
  );
}

function AcceptedRow({ accepted, recordId }: { accepted: NonNullable<AiNativeObservation["accepted"]>; recordId: string }) {
  const text = acceptedText(accepted, timestampText);
  return (
    <div className="mono an-note" data-accepted={recordId} title={`${text} · the agent's body is kept as written`}>
      {text}
    </div>
  );
}

/** Accept on one proposal: the affordance decides; the dialog asks once; nothing reads accepted before the receipt. */
function AcceptControl({ record, affordance, onAccept }: { record: AcceptableRecord; affordance: ActionAffordance | null; onAccept: (record: AcceptableRecord) => Promise<AiNativeRefusal | null> }) {
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  const state = actionState(affordance, "accept is not offered in this session");
  return (
    <>
      <button
        type="button"
        className="an-btn quiet"
        disabled={!state.enabled}
        aria-describedby={state.reason ? reasonId : undefined}
        title={`${ACCEPT_TITLE} · ${record.record_id}`}
        onClick={() => setOpen(true)}
        data-accept={record.record_id}
      >
        {ACCEPT_LABEL}
      </button>
      {state.reason ? (
        <span id={reasonId} className="an-reason mono" data-reason>
          {ACCEPT_LABEL} · {state.reason}
        </span>
      ) : null}
      {open ? <AcceptDialog record={record} onAccept={onAccept} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function AcceptDialog({ record, onAccept, onClose }: { record: AcceptableRecord; onAccept: (record: AcceptableRecord) => Promise<AiNativeRefusal | null>; onClose: () => void }) {
  const panel = useRef<HTMLDivElement | null>(null);
  const safe = useRef<HTMLButtonElement | null>(null);
  const [refusal, setRefusal] = useState<AiNativeRefusal | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    safe.current?.focus();
    return () => {
      if (opener && opener.isConnected) opener.focus();
    };
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    trapTab(event, panel.current);
  };
  const submit = async () => {
    if (pending) return;
    setPending(true);
    try {
      const refused = await onAccept(record);
      if (refused === null) onClose();
      else setRefusal(refused);
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="an-expand an-confirm" data-confirm={ACCEPT_LABEL}>
      <div className="an-expand-backdrop" onClick={onClose} aria-hidden="true" />
      <div ref={panel} className="an-confirm-panel" role="dialog" aria-modal="true" aria-label={ACCEPT_LABEL} onKeyDown={onKeyDown}>
        <div className="an-confirm-title mono">{`${ACCEPT_LABEL} ${record.record_id} · ${record.kind}`}</div>
        <div className="an-confirm-line mono">records it as yours · the agent's body is kept as written · evidence is unchanged</div>
        {refusal ? (
          <div className="an-reason mono" role="alert" data-accept-refusal>
            not accepted · {refusal.message}
          </div>
        ) : null}
        <div className="an-verify-actions">
          <button ref={safe} type="button" className="an-btn primary" onClick={onClose} data-confirm-safe>
            {ACCEPT_KEEP}
          </button>
          <button type="button" className="an-btn quiet" disabled={pending} aria-busy={pending || undefined} onClick={() => void submit()} data-confirm-go>
            {ACCEPT_LABEL}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The core idea and invariants of the alpha (S10-B2 BR-84): the approved set
 * as published (or `NOT_RECORDED`), the drafts written since, a selection
 * that starts from the approved set, and one approval against the revision
 * read. Writes appear only with the caller's `writes` and the snapshot's
 * `profile_core.approve` affordance.
 */
export function CorePanel({ core, approveAffordance, writes }: { core: AiNativeProfileCore; approveAffordance: ActionAffordance | null; writes?: ProfileWrites }) {
  const [selection, setSelection] = useState<CoreSelection>(() => approvedSelection(core));
  const revision = core.core_revision;
  /* A new approved revision restarts the selection from it; a re-read of the same revision keeps the user's ticks. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setSelection(approvedSelection(core)), [revision]);
  const [kind, setKind] = useState<AiNativeCoreEntry["kind"]>("CORE_IDEA");
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const reasonId = useId();
  const groupName = useId();
  const state = actionState(approveAffordance, "core approval is not offered in this session", pending ? "one request per click" : null);
  const candidates = coreCandidates(core);
  const idea = coreIdeaText(core);
  const toggleInvariant = (entryId: string) =>
    setSelection((current) =>
      current.invariants.includes(entryId) ? { ...current, invariants: current.invariants.filter((id) => id !== entryId) } : { ...current, invariants: [...current.invariants, entryId] },
    );
  const save = async () => {
    if (!writes || pending) return;
    if (text.trim().length === 0) {
      setNote(CORE_NO_TEXT);
      return;
    }
    setPending(CORE_ADD);
    setNote(null);
    try {
      const refused = await writes.createCoreEntry({ kind, text: text.trim() });
      if (refused) setNote(`not saved · ${refused.message}`);
      else setText("");
    } finally {
      setPending(null);
    }
  };
  const approve = async () => {
    if (!writes || pending) return;
    setPending(CORE_APPROVE);
    setNote(null);
    try {
      const refused = await writes.approveCore(revision, selection);
      if (refused) setNote(`not approved · ${refused.refusal.message}${refused.currentRevision ? ` · current ${refused.currentRevision}` : ""}`);
    } finally {
      setPending(null);
    }
  };
  return (
    <div className="an-acard" data-core-panel={core.core_revision ?? "NOT_RECORDED"}>
      <div className="ah">
        <span className="an-chip teal">{CORE_HEAD}</span>
        <span className="t mono" title="core revision · one gapless chain per alpha">
          {coreRevisionText(core, timestampText)}
        </span>
      </div>
      <div className="ab">
        <Kv k="core idea" v={idea.v} absent={idea.absent} width={104} />
        {invariantTexts(core).map((row, index) => (
          <Kv key={`${row.v}-${index}`} k="invariant" v={row.v} absent={row.absent} width={104} />
        ))}
      </div>
      {writes ? (
        <div className="af an-core-edit" data-core-edit>
          {candidates.length > 0 ? (
            <fieldset className="an-core-choices">
              <legend className="an-lbl">approve these</legend>
              {candidates.map((entry) =>
                entry.kind === "CORE_IDEA" ? (
                  <label key={entry.entry_id} className="mono an-note" data-core-choice={entry.entry_id}>
                    <input type="radio" name={groupName} checked={selection.coreIdea === entry.entry_id} onChange={() => setSelection((current) => ({ ...current, coreIdea: entry.entry_id }))} />
                    {` core idea · ${entry.text} · ${entry.entry_id}`}
                  </label>
                ) : (
                  <label key={entry.entry_id} className="mono an-note" data-core-choice={entry.entry_id}>
                    <input
                      type="checkbox"
                      checked={selection.invariants.includes(entry.entry_id)}
                      disabled={!selection.invariants.includes(entry.entry_id) && selection.invariants.length >= INVARIANTS_MAX}
                      title={!selection.invariants.includes(entry.entry_id) && selection.invariants.length >= INVARIANTS_MAX ? `at most ${INVARIANTS_MAX} invariants per approval` : undefined}
                      onChange={() => toggleInvariant(entry.entry_id)}
                    />
                    {` invariant · ${entry.text} · ${entry.entry_id}`}
                  </label>
                ),
              )}
            </fieldset>
          ) : null}
          <label className="an-lesson-field">
            <span className="an-lbl">new entry</span>
            <select value={kind} onChange={(event) => setKind(event.target.value === "INVARIANT" ? "INVARIANT" : "CORE_IDEA")}>
              <option value="CORE_IDEA">core idea</option>
              <option value="INVARIANT">invariant</option>
            </select>
            {/* S12-P11 w5 (QE-T047): the label names only its first control (the select); the textarea is named on its own. */}
            <textarea rows={2} maxLength={1000} value={text} onChange={(event) => setText(event.target.value)} aria-label={kind === "INVARIANT" ? "invariant text" : "core idea text"} />
          </label>
          <div className="an-verify-actions">
            <button type="button" className="an-btn quiet" disabled={!state.enabled} aria-describedby={state.reason ? reasonId : undefined} aria-busy={pending === CORE_ADD || undefined} title={CORE_ADD_TITLE} onClick={() => void save()} data-core-add>
              {CORE_ADD}
            </button>
            <button type="button" className="an-btn accent" disabled={!state.enabled} aria-describedby={state.reason ? reasonId : undefined} aria-busy={pending === CORE_APPROVE || undefined} title={`${CORE_APPROVE_TITLE} · against ${revision ?? "no revision yet"}`} onClick={() => void approve()} data-core-approve>
              {CORE_APPROVE}
            </button>
            {state.reason ? (
              <span id={reasonId} className="an-reason mono" data-reason>
                {CORE_APPROVE} · {state.reason}
              </span>
            ) : null}
          </div>
          {note ? (
            <div className="an-reason mono" role="alert" data-core-note>
              {note}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
/* end S10-A1 */

/** The profile's three lists, newest first as published; a cut page says what was not loaded. */
export function ProfileRecords({ profile, actions, runtime }: { profile: AiNativeAlphaProfile; actions?: RecordActions; runtime: string | null }) {
  const empty = profile.observations.length === 0 && profile.assessments.length === 0 && profile.decisions.length === 0;
  return (
    <div className="an-msg" data-profile={profile.alpha_id}>
      <div className="who">
        <span className="agent">research memory</span>
        <span className="mono">{profile.alpha_id}</span>
        <span className="mono an-note" title="profile revision · the id of the latest accepted decision's revision">
          {profile.profile_revision ?? "no accepted decision yet"}
        </span>
      </div>
      {empty ? <div className="txt an-absent">no observation, assessment or decision recorded for this alpha</div> : null}
      {/* S10-A1: the core panel, only when the server publishes `core` (readout flag on). */}
      {profile.core !== undefined ? <CorePanel core={profile.core} approveAffordance={actions?.coreAffordance ?? null} writes={actions?.coreWrites} /> : null}
      {profile.observations.map((record) => (
        <ObservationCard key={record.record_id} record={record} actions={actions} runtime={runtime} />
      ))}
      {profile.assessments.map((record) => (
        <AssessmentCard key={record.record_id} record={record} actions={actions} />
      ))}
      {profile.decisions.map((record) => (
        <DecisionCard key={record.record_id} record={record} actions={actions} />
      ))}
      {profile.complete ? null : (
        <span className="mono an-note" data-profile-partial>
          older records not loaded · continuation {profile.continuation ?? "not published"}
        </span>
      )}
    </div>
  );
}
