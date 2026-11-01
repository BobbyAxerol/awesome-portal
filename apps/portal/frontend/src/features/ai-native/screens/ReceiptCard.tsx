/**
 * AI Native Loop — read receipt card (S2, DX-70; spec 05 §6 receipts).
 *
 * One card per research read the agent made, drawn where its
 * `tool.call.completed` sits in the conversation and listed again in the
 * Details drawer. It reuses the agent-card frame (`an-acard an-evidence`) and
 * the evidence card's source label: `REAL run` or `FIXTURE` on every card.
 *
 * What it prints: the operation that was read, the group, the ref (run,
 * alpha, lane, revision, etag) as published, whether the read was complete,
 * truncated or continued, and a typed absence verbatim (`PENDING_*`,
 * `NOT_PUBLISHED`, a lane conflict with its `lane_state`). What it never
 * prints: a value the receipt does not carry, a `0` for a missing count, or
 * "complete" for a read that was cut.
 */

import type { ReceiptEntry } from "../state/conversation";
import { ResolveLink } from "../shell/LibraryDialog";
import { receiptLane, LANE_WORD } from "../state/readResults";
import { evidenceSourceLabel, timestampText } from "./EvidenceCard";
import { Kv } from "./StartResearch";

export function ReceiptCard({ entry }: { entry: ReceiptEntry }) {
  const { receipt } = entry;
  const fixture = receipt.source_kind === "FIXTURE";
  const cut = !receipt.complete || receipt.truncated;
  /* A fixture read names no run or alpha QuantBT holds; an absent read opened nothing to go back to. */
  const linked = !fixture && !receipt.absence;
  return (
    <div className="an-acard an-evidence" data-receipt-card={entry.toolCallId} data-source-kind={receipt.source_kind}>
      <div className="ah">
        <span className={`an-chip ${fixture ? "gold" : "teal"}`} data-evidence-source>
          {evidenceSourceLabel(receipt.source_kind)}
        </span>
        <span className="t mono" title={`${entry.toolName} · ${receipt.group}`}>
          {receipt.operation_id}
        </span>
        <span className={`an-chip ${cut ? "gold" : "green"}`} title="complete is false whenever a page, a budget cut or a section drop happened">
          {cut ? "partial read" : "complete read"}
        </span>
        {receipt.absence ? (
          <span className={`an-chip ${receipt.absence.lane_state ? "red" : "grey"}`} title={receipt.absence.detail}>
            {receipt.absence.code}
          </span>
        ) : null}
      </div>
      <div className="ab">
        <Kv k="group" v={receipt.group} width={72} />
        <Kv k="run" v={receipt.ref.run_id ?? "no run in this read"} absent={receipt.ref.run_id === undefined} width={72} />
        {linked && receipt.ref.run_id !== undefined ? (
          <ResolveLink target="evidence_hub" targetRef={receipt.ref.run_id} className="an-btn quiet mono an-drawer-link" aria-label={`open ${receipt.ref.run_id} in the Evidence Hub`} title={`opens ${receipt.ref.run_id} in the QuantBT Evidence Hub · read-only`} data-receipt-run-link>
            open ›
          </ResolveLink>
        ) : null}
        {receipt.ref.alpha_id !== undefined ? <Kv k="alpha" v={receipt.ref.alpha_id} width={72} /> : null}
        {linked && receipt.ref.alpha_id !== undefined ? (
          <ResolveLink target="attempt_lineage" targetRef={receipt.ref.alpha_id} className="an-btn quiet mono an-drawer-link" aria-label={`open ${receipt.ref.alpha_id} in Attempt Lineage`} title={`opens ${receipt.ref.alpha_id} in QuantBT Attempt Lineage · read-only`} data-receipt-alpha-link>
            open ›
          </ResolveLink>
        ) : null}
        <Kv k="lane" v={LANE_WORD[receiptLane(entry)]} title={receipt.ref.lane ? "lane named by the read" : "historical read · lane not named"} width={72} />
        <Kv k="revision" v={receipt.ref.revision ?? "revision not published"} absent={receipt.ref.revision === undefined} width={72} />
        {receipt.absence?.lane_state ? <Kv k="lane_state" v={receipt.absence.lane_state} width={72} /> : null}
        {receipt.row_count !== undefined ? <Kv k="rows" v={String(receipt.row_count)} width={72} /> : null}
        {cut ? (
          <Kv
            k="complete"
            v={`false${receipt.truncated ? " · truncated" : ""}${receipt.continuation ? ` · continuation ${receipt.continuation}` : ""}`}
            absent
            width={72}
          />
        ) : null}
        <Kv k="read at" v={timestampText(receipt.read_at_utc_ms)} width={72} />
      </div>
    </div>
  );
}
