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
 * What this component never does: accept a decision, upgrade an assessment,
 * or count anything into a verdict.
 */

import type { AiNativeAlphaProfile, AiNativeAssessment, AiNativeDecision, AiNativeObservation, AiNativeProfileRef } from "../api/types";
import { c06Text } from "../state/readResults";
import { timestampText } from "./EvidenceCard";
import { Kv } from "./StartResearch";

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

export function ObservationCard({ record }: { record: AiNativeObservation }) {
  return (
    <div className="an-acard" data-record={record.record_id} data-record-kind="OBSERVATION">
      <div className="ah">
        <span className="an-chip green">Evidence finding</span>
        <span className="t mono">{record.record_id}</span>
        <span className="an-chip" title="review status of this observation">
          {record.review_status === "PROPOSED" ? "proposed" : "recorded"}
        </span>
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
        <Refs refs={record.refs} />
        <Kv k="author" v={`${record.author.source} · ${timestampText(record.created_at_utc_ms)}`} width={104} />
      </div>
    </div>
  );
}

export function AssessmentCard({ record }: { record: AiNativeAssessment }) {
  return (
    <div className="an-acard" data-record={record.record_id} data-record-kind="ASSESSMENT">
      <div className="ah">
        <span className="an-chip teal">Assessment</span>
        <span className="t mono">{record.record_id}</span>
        <span className="an-chip" title="review status · an AI draft keeps PROPOSED beside the evidence status">
          review · {record.review_status}
        </span>
      </div>
      <div className="ab">
        <Kv k="hypothesis" v={record.hypothesis} width={104} />
        <Kv k="assessment" v={record.evidence_status} title="evidence status in this scope · never upgraded here" width={104} />
        <Kv k="rivals" v={record.rivals.length > 0 ? record.rivals.join(" · ") : "no rival named"} absent={record.rivals.length === 0} width={104} />
        <Kv k="observations" v={record.observation_ids.join(" · ")} width={104} />
        <Kv k="reasoning" v={record.reasoning_summary} width={104} />
        <Refs refs={record.refs} />
      </div>
    </div>
  );
}

export function DecisionCard({ record }: { record: AiNativeDecision }) {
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
      </div>
      <div className="af">
        <span className="mono an-note">acceptance happens on 06 Next · accepting never changes evidence</span>
      </div>
    </div>
  );
}

/** The profile's three lists, newest first as published; a cut page says what was not loaded. */
export function ProfileRecords({ profile }: { profile: AiNativeAlphaProfile }) {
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
      {profile.observations.map((record) => (
        <ObservationCard key={record.record_id} record={record} />
      ))}
      {profile.assessments.map((record) => (
        <AssessmentCard key={record.record_id} record={record} />
      ))}
      {profile.decisions.map((record) => (
        <DecisionCard key={record.record_id} record={record} />
      ))}
      {profile.complete ? null : (
        <span className="mono an-note" data-profile-partial>
          older records not loaded · continuation {profile.continuation ?? "not published"}
        </span>
      )}
    </div>
  );
}
