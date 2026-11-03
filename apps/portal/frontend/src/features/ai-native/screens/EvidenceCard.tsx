/**
 * AI Native Loop — evidence card (NA-05 slice).
 *
 * One card per `research.read_evidence` tool result that carried a `card`:
 * the run the agent read, the evidence revision it read at, the readiness and
 * availability the Evidence Hub published, the data facts of the run and a
 * link to the Evidence Hub of that run. It reuses the agent-card frame of the
 * conversation (`an-acard`, hi-fi 05 `Evidence finding`) and the chip tones
 * the module already draws with.
 *
 * Where the evidence came from is always printed in the header: `REAL run`
 * for a QuantBT run read, `FIXTURE` (warning tone) for a fixture read. The
 * session-level notice says the same for the whole session.
 *
 * What this card never does: format, round or default a value. Every value is
 * the persisted payload's; a null is a typed absence with its reason
 * (`not published`, `revision not published`), never `0`, `-` or `N/A`. It
 * reads nothing, offers no action besides the link, and does not claim the
 * methodology claims were checked: the slice does not read them.
 */


import type { AiNativeEvidenceCard, EvidenceSourceKind } from "../api/types";
import type { ChipTone } from "../state/axes";
import { StateNotice } from "../shell/StateNotice";
import { ResolveLink } from "../shell/LibraryDialog"; // S12-P4A (QF-SH-38)

/** Shown in place of a value the evidence read did not publish. */
export const NOT_PUBLISHED = "not published";
export const REVISION_ABSENT = "revision not published";
export const ETAG_ABSENT = "etag not published";
/**
 * A3-C item 5 (A3 §13.2): the rule an evidence ETag follows. It is the full-Hub ETag of this read's representation, and the agent
 * reads without methodology claims, so the Evidence Hub page (which carries the person's claims) shows another ETag at the same
 * revision. The same evidence is the same revision; ETags compare only reads of one representation.
 */
export const ETAG_RULE = "ETag of the agent's read (no methodology claims) · the Evidence Hub page has another ETag at the same revision · compare revisions, not ETags";
export const CLAIMS_NOT_READ = "not read in this slice";
export const FIXTURE_NOTICE = "Evidence in this session comes from fixtures";

/** The header label: the source is printed on every card. */
export function evidenceSourceLabel(kind: EvidenceSourceKind): string {
  return kind === "REAL" ? "Evidence · REAL run" : "Evidence · FIXTURE";
}

const READINESS_TONE: Record<AiNativeEvidenceCard["readiness"], ChipTone> = {
  COMPLETE: "green",
  PARTIAL: "gold",
  NOT_READY: "grey",
};

/** A server timestamp as an exact ISO string: a string is shown as sent, UTC ms through the Date ISO form (no locale, no rounding). */
export function timestampText(at: string | number): string {
  return typeof at === "string" ? at : new Date(at).toISOString();
}

/** A count as the server sent it, or null when it sent none. No digit grouping, no rounding. */
function countText(value: number | null): string | null {
  return value === null ? null : String(value);
}

export function EvidenceCard({ card }: { card: AiNativeEvidenceCard }) {
  const fixture = card.source_kind === "FIXTURE";
  const availability = card.availability.state === "AVAILABLE";
  return (
    <div className="an-acard an-evidence" data-evidence-card={card.run_id} data-source-kind={card.source_kind}>
      <div className="ah">
        <span className={`an-chip ${fixture ? "gold" : "teal"}`} data-evidence-source>
          {evidenceSourceLabel(card.source_kind)}
        </span>
        <span className="t mono" title={`run ${card.run_id} · workspace ${card.workspace_id}`}>
          {card.run_id}
        </span>
        <span className={`an-chip ${READINESS_TONE[card.readiness]}`} title="evidence readiness · as the Evidence Hub published it">
          readiness {card.readiness}
        </span>
        <span
          className={`an-chip ${availability ? "green" : "grey"}`}
          title={card.availability.reason_code ? `availability · ${card.availability.reason_code}` : "availability · as the Evidence Hub published it"}
        >
          availability {card.availability.state}
        </span>
      </div>
      <div className="ab">
        <Row k="revision" v={card.revision} absent={REVISION_ABSENT} />
        <Row k="agent etag" v={card.etag} absent={ETAG_ABSENT} title={card.etag ? `${card.etag} · ${ETAG_RULE}` : ETAG_RULE} />
        {card.availability.reason_code ? <Row k="reason" v={card.availability.reason_code} absent={NOT_PUBLISHED} /> : null}
        <Row k="dataset" v={card.data.dataset_id} absent={NOT_PUBLISHED} />
        <Row k="symbol" v={card.data.symbol} absent={NOT_PUBLISHED} />
        <Row k="timeframe" v={card.data.timeframe} absent={NOT_PUBLISHED} />
        <Row k="oos obs." v={countText(card.data.oos_observation_count)} absent={NOT_PUBLISHED} title="oos_observation_count · as published" />
        <Row k="claims" v={null} absent={CLAIMS_NOT_READ} title="methodology claims are not read by this tool" />
        <Row k="as of" v={timestampText(card.as_of_utc_ms)} absent={NOT_PUBLISHED} />
        <Row k="read at" v={timestampText(card.read_at_utc_ms)} absent={NOT_PUBLISHED} />
      </div>
      <div className="af">
        {/* S12-P4A (QF-SH-38): the route comes from the allowlisted builder for the card's run id, never from the server's `open_path` string; the click goes through navigation.resolve. */}
        <ResolveLink className="an-btn" target="evidence_hub" targetRef={card.run_id} title={`open the Evidence Hub of ${card.run_id}`}>
          Open evidence
        </ResolveLink>
        <span className="mono an-note">workspace {card.workspace_id}</span>
      </div>
    </div>
  );
}

function Row({ k, v, absent, title }: { k: string; v: string | null; absent: string; title?: string }) {
  return (
    <div className="an-kv">
      <span className="k" style={{ width: 72 }}>
        {k}
      </span>
      <span className={`v ${v === null ? "absent" : ""}`.trim()} title={title}>
        {v ?? absent}
      </span>
    </div>
  );
}

/** The session-level label (NA-05): only a FIXTURE session draws it; REAL or unsaid draws nothing. */
export function EvidenceSourceNotice({ source }: { source: EvidenceSourceKind | null }) {
  if (source !== "FIXTURE") return null;
  return (
    <div className="an-evidence-notice" data-evidence-source-notice>
      <StateNotice
        title="Evidence source · FIXTURE"
        state={{ state: "partial", reason: FIXTURE_NOTICE, mayRetry: false, retainsContent: true }}
      />
    </div>
  );
}
