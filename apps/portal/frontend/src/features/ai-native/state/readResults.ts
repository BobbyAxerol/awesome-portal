/**
 * AI Native Loop — 05 Read results selectors (pure; spec 05 §4, §6; DX-82).
 *
 * Screen 05 reads evidence through the session: the read receipts and the
 * NA-05 evidence cards the agent's research tools persisted on
 * `tool.call.completed`, and the alpha profile (`GET profiles/{alpha_id}`).
 * These functions turn those server facts into the words of one panel at one
 * scope (run + lane). They never compute a metric, never round or format a
 * value, and never merge a historical read with a current-source read.
 *
 * Evidence readiness (spec 05 §4) is read from the latest receipt of the
 * `evidence_claims` group for exactly this run and lane, or from the latest
 * NA-05 card of the run for the historical lane, whichever came later:
 *
 *  - no run pinned → `UNBOUND`; a run pinned but nothing read → `NOT_READ`
 *    (never `UNBOUND` again once a run exists, spec 05 §4);
 *  - an absence with `lane_state` → `UNAVAILABLE_IN_LANE` (the 409);
 *  - an absence whose code starts `PENDING` → `PENDING`;
 *  - any other absence → `ABSENT` with the code verbatim (`NOT_PUBLISHED`…);
 *  - a receipt that is not complete, or truncated → `PARTIAL`;
 *  - otherwise `AVAILABLE`.
 *
 * The lane the reader looks at is a `UI_SELECTION` pin (`lane:HISTORICAL`,
 * `lane:CURRENT_SOURCE`) in the session context: a view-context change sent
 * through `context.update` (spec 05 §5), restored by reload and Back, and
 * never an authority. With no lane pin the panel reads the historical lane.
 *
 * What this module never does: parse a decimal, count a metric, invent a ref,
 * or treat a receipt of one lane as a receipt of the other.
 */

import type { EvidenceHub } from "../../../research/evidenceClient";
import type {
  AiNativeC06Value,
  AiNativeExposure,
  AiNativeObservationCreateRequest,
  AiNativeProfileRef,
  ContextRef,
  ReadGroup,
  ReadLane,
} from "../api/types";
import type { SessionSnapshot } from "../api/types"; // S11-C4 (BR-34, F5-30)
import type { NewRunBinding } from "../routes"; // S12-P24 (QF-05-16)
import type { ConversationProjection, EvidenceEntry, ReceiptEntry } from "./conversation";
import { currentSourceRows, HUB_CELLS, hubRows, type ResultRow } from "./researchEvidence";
import type { CurrentSourceRead, ReadSlot } from "./useRunEvidence";

export { c06Text, type ResultRow } from "./researchEvidence";

export const LANES: readonly ReadLane[] = ["HISTORICAL", "CURRENT_SOURCE"] as const;
const LANE_PREFIX = "lane:";

/** The lane select's option words (hi-fi dock). */
export const LANE_WORD: Record<ReadLane, string> = { HISTORICAL: "historical", CURRENT_SOURCE: "current-source" };

/** The `UI_SELECTION` ref that records which lane this view reads. */
export function laneRef(lane: ReadLane): ContextRef {
  return { ref_kind: "UI_SELECTION", ref: `${LANE_PREFIX}${lane}` };
}

function laneOfRef(ref: ContextRef): ReadLane | null {
  if (ref.ref_kind !== "UI_SELECTION" || !ref.ref.startsWith(LANE_PREFIX)) return null;
  const value = ref.ref.slice(LANE_PREFIX.length);
  return (LANES as readonly string[]).includes(value) ? (value as ReadLane) : null;
}

/** The lane the session's view context pins; the historical lane when it pins none. */
export function pinnedLane(pins: readonly ContextRef[] | null | undefined): ReadLane {
  for (const ref of pins ?? []) {
    const lane = laneOfRef(ref);
    if (lane !== null) return lane;
  }
  return "HISTORICAL";
}

/** The `context.update` that moves the view to `lane`: pin it, unpin every other lane pin. Null when already there. */
export function lanePatch(pins: readonly ContextRef[], lane: ReadLane): { pin: ContextRef[]; unpin: ContextRef[] } | null {
  const lanes = pins.filter((ref) => laneOfRef(ref) !== null);
  const unpin = lanes.filter((ref) => laneOfRef(ref) !== lane).map((ref) => ({ ref_kind: ref.ref_kind, ref: ref.ref }));
  const already = lanes.some((ref) => laneOfRef(ref) === lane);
  /* The historical lane is the default: switching back needs only the unpin. */
  const pin = already || lane === "HISTORICAL" ? [] : [laneRef(lane)];
  if (pin.length === 0 && unpin.length === 0) return null;
  return { pin, unpin };
}

/** The ALPHA ref the session pins, if any (the profile is read for it). */
export function pinnedAlphaOf(pins: readonly ContextRef[] | null | undefined): string | null {
  return pins?.find((ref) => ref.ref_kind === "ALPHA")?.ref ?? null;
}

/** A receipt's lane. A historical read may leave it out; a current-source read always names it (S2_COMMON). */
export function receiptLane(entry: ReceiptEntry): ReadLane {
  return entry.receipt.ref.lane ?? "HISTORICAL";
}

/** Receipts of one run (and lane, and group), newest last. */
export function receiptsOf(
  receipts: readonly ReceiptEntry[],
  runId: string | null,
  lane?: ReadLane,
  group?: ReadGroup,
): ReceiptEntry[] {
  if (runId === null) return [];
  return receipts.filter(
    (entry) =>
      entry.receipt.ref.run_id === runId &&
      (lane === undefined || receiptLane(entry) === lane) &&
      (group === undefined || entry.receipt.group === group),
  );
}

export type Readiness = "UNBOUND" | "NOT_READ" | "PENDING" | "AVAILABLE" | "PARTIAL" | "UNAVAILABLE_IN_LANE" | "ABSENT";

export interface EvidenceView {
  readiness: Readiness;
  /** The typed absence code verbatim, when the read carried one. */
  code: string | null;
  laneState: string | null;
  revision: string | null;
  /** The receipt the readiness was read from (null when it came from an NA-05 card or nothing). */
  receipt: ReceiptEntry | null;
  card: EvidenceEntry | null;
}

const UNBOUND_VIEW: EvidenceView = { readiness: "UNBOUND", code: null, laneState: null, revision: null, receipt: null, card: null };

/** Evidence readiness of exactly this run and lane (spec 05 §4). */
export function evidenceView(projection: ConversationProjection, runId: string | null, lane: ReadLane): EvidenceView {
  if (runId === null) return UNBOUND_VIEW;
  const receipt = receiptsOf(projection.receipts, runId, lane, "evidence_claims").at(-1) ?? null;
  /* NA-05 cards read the Evidence Hub: the persisted, historical lane only. */
  const card = lane === "HISTORICAL" ? projection.evidence.filter((entry) => entry.card.run_id === runId).at(-1) ?? null : null;
  if (card !== null && (receipt === null || card.sequence > receipt.sequence)) {
    const available = card.card.availability.state === "AVAILABLE";
    const code = available ? null : card.card.availability.reason_code ?? card.card.availability.state;
    return {
      readiness: available ? (card.card.readiness === "COMPLETE" ? "AVAILABLE" : "PARTIAL") : code !== null && code.startsWith("PENDING") ? "PENDING" : "ABSENT",
      code,
      laneState: null,
      revision: card.card.revision,
      receipt: null,
      card,
    };
  }
  if (receipt === null) return { ...UNBOUND_VIEW, readiness: "NOT_READ" };
  const { absence, complete, truncated, ref } = receipt.receipt;
  const revision = ref.revision ?? null;
  if (absence) {
    if (absence.lane_state) {
      return { readiness: "UNAVAILABLE_IN_LANE", code: absence.code, laneState: absence.lane_state, revision, receipt, card: null };
    }
    return { readiness: absence.code.startsWith("PENDING") ? "PENDING" : "ABSENT", code: absence.code, laneState: null, revision, receipt, card: null };
  }
  return { readiness: !complete || truncated ? "PARTIAL" : "AVAILABLE", code: null, laneState: null, revision, receipt, card: null };
}

/** The Context `evidence` row and the identity line: the readiness with its code or revision. */
export function readinessText(view: EvidenceView): string {
  switch (view.readiness) {
    case "UNBOUND":
      return "UNBOUND · no run selected";
    case "NOT_READ":
      return "NOT_READ · not read in this session";
    case "PENDING":
      return `PENDING · ${view.code}`;
    case "ABSENT":
      return `${view.code}`;
    case "UNAVAILABLE_IN_LANE":
      return "UNAVAILABLE_IN_LANE · 409";
    case "PARTIAL":
      return `PARTIAL · revision ${view.revision ?? "not published"}`;
    case "AVAILABLE":
      return `AVAILABLE · revision ${view.revision ?? "not published"}`;
  }
}

/** Dock status line (hi-fi `sealed · read-only · evidence pending`): the run's native status from the Hub lifecycle, never re-mapped. */
export function dockStatusText(view: EvidenceView, runStatus: string | null = null): string {
  const lead = runStatus ? `${runStatus} · ` : "";
  switch (view.readiness) {
    case "UNBOUND":
      return "no run selected";
    case "NOT_READ":
      return `${lead}read-only · evidence not read in this session`;
    case "PENDING":
      return `${lead}read-only · evidence pending`;
    case "ABSENT":
      return `${lead}read-only · ${view.code}`;
    case "UNAVAILABLE_IN_LANE":
      return `${lead}lane not readable`;
    case "PARTIAL":
      return `${lead}read-only · evidence partial`;
    case "AVAILABLE":
      return `${lead}read-only · evidence available`;
  }
}

/** Shown on a metric cell while the browser's own evidence read is in flight or refused: typed, with its reason. */
export const NOT_IN_SESSION = "NOT_IN_SESSION";
export const NOT_IN_SESSION_LOADING = `${NOT_IN_SESSION} · reading the evidence`;
export const NOT_IN_SESSION_REFUSED = `${NOT_IN_SESSION} · evidence read refused`;

/** The metric cells a lane shows before (or without) a browser read. */
const PLACEHOLDER_CELLS: readonly { key: string; label: string }[] = HUB_CELLS.map(({ key, label }) => ({ key, label }));

/** The browser's read of the selected lane, as the dock consumes it. */
export type LaneRead =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "refused"; reason: string }
  | { state: "rows"; rows: ResultRow[]; revision: string | null; readiness: Readiness; code: string | null }
  | { state: "conflict"; code: string | null; laneState: string };

/** The historical lane read: the Hub's rows, its readiness and revision. */
export function hubLaneRead(slot: ReadSlot<EvidenceHub>, runId: string | null): LaneRead {
  if (slot.state === "idle" || runId === null) return { state: "idle" };
  if (slot.state === "loading") return { state: "loading" };
  if (slot.state === "refused") return { state: "refused", reason: slot.refusal.message };
  const hub = slot.value;
  const available = hub.availability.state === "AVAILABLE";
  const code = available ? null : hub.availability.reason_code ?? hub.availability.state;
  /* A4 T_FIX (F88, QE-A4B-dock-05-pending): while the run is still in progress (the Hub's own lifecycle phase IN_PROGRESS: QUEUED,
     RUNNING, SEALING) the Hub answers NOT_PUBLISHED · P13_SOURCE_EVIDENCE_NOT_PUBLISHED; that is evidence pending, not evidence
     absent — the readout tools stay disabled with the evidence reason until the lane is published. A run no longer in progress
     with nothing published stays ABSENT. The phase is the Hub's published field; nothing is inferred from RUNNING alone. */
  const inProgress = hub.lifecycle?.phase === "IN_PROGRESS";
  return {
    state: "rows",
    rows: hubRows(hub, runId),
    revision: hub.revision,
    readiness: available ? (hub.readiness === "COMPLETE" ? "AVAILABLE" : "PARTIAL") : code !== null && (code.startsWith("PENDING") || inProgress) ? "PENDING" : "ABSENT",
    code,
  };
}

/** The current-source lane read: the passport's rows, the not-applicable answer, or the 409 with its lane state. */
export function currentLaneRead(slot: ReadSlot<CurrentSourceRead>, runId: string | null): LaneRead {
  if (slot.state === "idle" || runId === null) return { state: "idle" };
  if (slot.state === "loading") return { state: "loading" };
  if (slot.state === "refused") return { state: "refused", reason: slot.refusal.message };
  const read = slot.value;
  if (read.kind === "conflict") return { state: "conflict", code: read.code, laneState: read.laneState };
  const answer = read.answer;
  const notApplicable = answer.schema_version === "research.current-source-not-applicable.v1";
  const available = !notApplicable && answer.availability.state === "AVAILABLE";
  const code = available ? null : answer.availability.reason_code ?? answer.availability.state;
  return { state: "rows", rows: currentSourceRows(answer, runId), revision: answer.revision, readiness: available ? "AVAILABLE" : "ABSENT", code };
}

const RANK: Record<Readiness, number> = { UNBOUND: 0, NOT_READ: 1, PENDING: 2, ABSENT: 2, UNAVAILABLE_IN_LANE: 2, PARTIAL: 3, AVAILABLE: 4 };

/**
 * DX-S2-A1-3 + F-01: readiness comes from the receipts; the browser's own read
 * may upgrade it (to AVAILABLE / PARTIAL) or fill a lane nothing has read yet,
 * and never downgrades it. A 409 is UNAVAILABLE_IN_LANE for that lane only.
 */
export function mergeReadiness(view: EvidenceView, read: LaneRead): EvidenceView {
  if (view.readiness === "UNBOUND") return view;
  if (read.state === "conflict") {
    if (RANK[view.readiness] > RANK.UNAVAILABLE_IN_LANE) return view;
    return { ...view, readiness: "UNAVAILABLE_IN_LANE", code: read.code ?? view.code, laneState: read.laneState };
  }
  if (read.state !== "rows") return view;
  const upgrade = RANK[read.readiness] > RANK[view.readiness] || view.readiness === "NOT_READ";
  if (!upgrade) return view;
  return { ...view, readiness: read.readiness, code: read.code, laneState: null, revision: read.revision ?? view.revision };
}

// S12-P24 (QF-05-16, F33)
export const NO_BINDING = "no alpha version to bind";
export const BINDING_READING = "reading the alpha version of this run from the Evidence Hub";

/**
 * The alpha and version New Run binds to (`?alpha=&av=`): the Hub's `core.run_identity.binding` of the run this
 * screen reads, both opaque, or why there is none. A run the Hub binds to nothing never opens New Run empty.
 */
export function newRunBindingOf(slot: ReadSlot<EvidenceHub>): { binding: NewRunBinding | null; reason: string | null } {
  if (slot.state === "idle" || slot.state === "loading") return { binding: null, reason: BINDING_READING };
  if (slot.state === "refused") return { binding: null, reason: `${NO_BINDING} · Evidence Hub not readable · ${slot.refusal.message}` };
  const published = slot.value.core.run_identity?.binding ?? null;
  if (published === null) return { binding: null, reason: `${NO_BINDING} · run_identity not published by this Hub` };
  const { alpha_id, alpha_version_id, availability } = published;
  if (availability.state === "AVAILABLE" && alpha_id && alpha_version_id) return { binding: { alpha_id, alpha_version_id }, reason: null };
  return { binding: null, reason: `${NO_BINDING} · ${availability.reason_code ?? availability.state}` };
}
// end S12-P24

/** The dock's `QuantBT Results` rows for one run and lane (spec 05 §6, §8.4). */
export function resultRows(input: {
  view: EvidenceView;
  historical: EvidenceView;
  runId: string | null;
  read: LaneRead;
  protocol: string | null;
}): ResultRow[] {
  const { view, runId, read } = input;
  if (view.readiness === "UNBOUND" || runId === null) {
    return [{ key: "run", label: "run", value: "UNBOUND · no run selected", absent: true, title: "pick a run · the panel never reads the latest run by itself" }];
  }
  if (view.readiness === "UNAVAILABLE_IN_LANE") {
    const historicalReadable = input.historical.readiness === "AVAILABLE" || input.historical.readiness === "PARTIAL";
    return [
      { key: "status", label: "status", value: `409 ${view.code ?? "lane conflict"}`, absent: false, title: "current-source lane refused · no fallback to another lane", conflict: true },
      { key: "lane_state", label: "details.lane_state", value: view.laneState ?? "not published", absent: view.laneState === null, title: "lane state as the source published it" },
      { key: "hidden", label: "metrics · claims · series", value: "not shown for this lane", absent: true, title: "lanes are never combined" },
      {
        key: "historical",
        label: "historical lane",
        value: historicalReadable ? "readable" : readinessText(input.historical),
        absent: !historicalReadable,
        title: "the historical lane is a different read · switch to it explicitly",
      },
    ];
  }
  let rows: ResultRow[];
  if (read.state === "rows") {
    rows = [...read.rows];
  } else {
    /* No browser read in hand: the receipts' absence when they carry one, else NOT_IN_SESSION with why. */
    rows = PLACEHOLDER_CELLS.map(({ key, label }) => {
      if (view.readiness === "PENDING" || view.readiness === "ABSENT") {
        return { key, label, value: view.code ?? "not published", absent: true, title: "native reason · as the agent's evidence read published it", c06: null };
      }
      const value = read.state === "refused" ? NOT_IN_SESSION_REFUSED : NOT_IN_SESSION_LOADING;
      return { key, label, value, absent: true, title: read.state === "refused" ? read.reason : "the evidence read is in flight", c06: null };
    });
  }
  rows.push({
    key: "protocol",
    label: "protocol",
    value: input.protocol ?? "not published in the requested spec",
    absent: input.protocol === null,
    title: "protocol of the admitted requested spec · fixed windows are never folds",
  });
  const receipt = view.receipt?.receipt ?? null;
  if (receipt) {
    rows.push({
      key: "receipt",
      label: "receipt",
      value: `${receipt.operation_id} · ${receipt.source_kind}`,
      absent: false,
      title: `read at ${new Date(receipt.read_at_utc_ms).toISOString()}`,
    });
    if (!receipt.complete || receipt.truncated) {
      rows.push({
        key: "partial",
        label: "complete",
        value: `false${receipt.truncated ? " · truncated" : ""}${receipt.continuation ? ` · continuation ${receipt.continuation}` : ""}`,
        absent: true,
        title: "a page, a budget cut or a section drop happened · the read never says complete when it was cut",
      });
    }
  }
  rows.push({ key: "revision", label: "revision", value: view.revision ?? "revision not published", absent: view.revision === null, title: "evidence revision of the read" });
  return rows;
}

/** The PRESENT C06 cells of the rows, for the readout's `sourced` line. */
export function presentCells(rows: readonly ResultRow[]): ResultRow[] {
  return rows.filter((row) => row.c06?.state === "PRESENT");
}

/** Profile refs a record cites: the receipts shown on the card the reader saved from (DX-83), at most 16. */
export function profileRefsOf(receipts: readonly ReceiptEntry[]): AiNativeProfileRef[] {
  return receipts.slice(-16).map((entry) => {
    const { run_id, alpha_id, lane, revision, etag } = entry.receipt.ref;
    return {
      operation_id: entry.receipt.operation_id,
      ref: {
        ...(run_id !== undefined ? { run_id } : {}),
        ...(alpha_id !== undefined ? { alpha_id } : {}),
        ...(lane !== undefined ? { lane } : {}),
        ...(revision !== undefined ? { revision } : {}),
        ...(etag !== undefined ? { etag } : {}),
      },
      receipt_read_at_utc_ms: entry.receipt.read_at_utc_ms,
    };
  });
}

/** Shown inline, and nothing is sent, when a value has no receipt to cite (spec 05 §5 `Save lesson`, DX-83). */
export const UNSOURCED_BLOCKED = "unsourced number blocked";
export const LESSON_NO_ASSERTION = "write what you observed first";
export const LESSON_NO_RECEIPT = "no receipt on this card · nothing to cite";
export const LESSON_NO_ALPHA = "no alpha pinned · a lesson belongs to an alpha profile";
export interface LessonInput {
  alphaId: string | null;
  runId: string | null;
  sessionId: string | null;
  lane: ReadLane;
  assertion: string;
  method: string;
  /** The dock cell the lesson cites, if any: its C06 value as read, or `null` when that cell was not read. */
  cell: { label: string; c06: AiNativeC06Value | null } | null;
  receipts: readonly ReceiptEntry[];
}

/**
 * The `POST observations` body for a lesson, or why it is blocked (DX-83,
 * F-01). A cited cell's value is the C06 value exactly as the browser's
 * evidence read published it (value string and evidence ref untouched); a
 * cell that was not read cannot be cited (`unsourced number blocked`), and a
 * value needs at least one receipt in `refs`, as the contract requires.
 */
export function buildLesson(input: LessonInput):
  | { kind: "ok"; body: AiNativeObservationCreateRequest }
  | { kind: "blocked"; reason: string } {
  if (input.alphaId === null) return { kind: "blocked", reason: LESSON_NO_ALPHA };
  const assertion = input.assertion.trim();
  if (assertion.length === 0) return { kind: "blocked", reason: LESSON_NO_ASSERTION };
  const refs = profileRefsOf(input.receipts);
  let value: AiNativeC06Value | null = null;
  if (input.cell !== null) {
    if (input.cell.c06 === null || refs.length === 0) return { kind: "blocked", reason: UNSOURCED_BLOCKED };
    value = input.cell.c06;
  }
  if (refs.length === 0) return { kind: "blocked", reason: LESSON_NO_RECEIPT };
  const method = input.method.trim();
  return {
    kind: "ok",
    body: {
      alpha_id: input.alphaId,
      run_id: input.runId,
      session_id: input.sessionId,
      assertion,
      value,
      method: method.length > 0 ? method : null,
      scope: { lane: input.lane, window: null, fold: null },
      refs,
    },
  };
}

/** Exposure ledger summary for the Context row: what was delivered and what needs review, never a guess. */
export function exposureSummary(exposures: readonly AiNativeExposure[], complete: boolean): string {
  if (exposures.length === 0) return complete ? "nothing delivered to the model yet" : "older rows not loaded";
  const review = exposures.filter((row) => row.policy === "EXPOSURE_REQUIRES_REVIEW").length;
  return `${exposures.length} delivered · ${review} EXPOSURE_REQUIRES_REVIEW${complete ? "" : " · older rows not loaded"}`;
}

// S10-A1 (S10-B2 BR-31): the guide v1.1 §17.6 facts of one exposure row, for the Details drawer.
/**
 * The facts line of one exposure row: `null` when the server sends no `facts`
 * key (context v1 off, an older server: nothing is drawn), else the facts as
 * the server derived them, every unpublished fact as its typed absence. A
 * row the server publishes with `facts: null` reads `facts not recorded`.
 */
export function exposureFactsText(row: Pick<AiNativeExposure, "facts">): { text: string; absent: boolean } | null {
  if (row.facts === undefined) return null;
  if (row.facts === null) return { text: "facts not recorded for this row", absent: true };
  const facts = row.facts;
  const unit = facts.evaluation_unit ? `unit ${facts.evaluation_unit.run_id} · ${facts.evaluation_unit.lane ?? "lane not named"}` : "no evaluation unit";
  const absent = (name: string, fact: { absence: string }) => `${name} ${fact.absence}`;
  return {
    text: [
      `purpose ${facts.purpose}`,
      `information ${facts.information_set}`,
      unit,
      absent("dataset", facts.dataset_coverage),
      absent("window", facts.window_coverage),
      absent("label", facts.label_coverage),
      absent("source", facts.source_availability),
      `branch ${facts.branch.absence}`,
      `holdout ${facts.holdout_touch}`,
    ].join(" · "),
    absent: false,
  };
}
// end S10-A1

// S11-C4 (BR-34, F5-30)
/** The snapshot's derived evidence axis in this module's readiness words (readout on; `NOT_OBSERVED` = nothing read). */
const SERVER_READINESS: Partial<Record<SessionSnapshot["axes"]["evidence"], Readiness>> = {
  NOT_OBSERVED: "NOT_READ", PENDING: "PENDING", AVAILABLE: "AVAILABLE", PARTIAL: "PARTIAL", UNAVAILABLE_IN_LANE: "UNAVAILABLE_IN_LANE", ABSENT: "ABSENT",
};

/**
 * The server's evidence readiness for exactly this run and lane: the snapshot
 * axis derived from the persisted receipts (readout on), only when the
 * snapshot's `selected` names this run and lane. Null otherwise (the S10
 * snapshot selects nothing; another lane or run is not what the server read).
 */
export function serverEvidenceView(snapshot: Pick<SessionSnapshot, "selected" | "axes"> | null, runId: string | null, lane: ReadLane): EvidenceView | null {
  if (snapshot === null || runId === null) return null;
  if (snapshot.selected.run_ref !== runId || snapshot.selected.lane !== lane) return null;
  const readiness = SERVER_READINESS[snapshot.axes.evidence];
  if (readiness === undefined) return null;
  const detail = snapshot.axes.evidence_detail ?? null;
  return { readiness, code: detail?.code ?? null, laneState: detail?.lane_state ?? null, revision: snapshot.selected.revision, receipt: null, card: null };
}

/** Screen 05's readiness: the server's derived axis when it read this run and lane (the receipt / card refs kept from the projection for Details), else `evidenceView`. */
export function evidenceViewFor(projection: ConversationProjection, snapshot: Pick<SessionSnapshot, "selected" | "axes"> | null, runId: string | null, lane: ReadLane): EvidenceView {
  const local = evidenceView(projection, runId, lane);
  const server = serverEvidenceView(snapshot, runId, lane);
  return server === null ? local : { ...local, readiness: server.readiness, code: server.code, laneState: server.laneState, revision: server.revision };
}

/**
 * The `context.update` body of a lane switch: `{ lane }` when the server names
 * a selected lane (it then stores the one lane pin itself), else the S2 pin
 * edit (`lanePatch`). Null when the view already reads that lane.
 */
export function laneContextPatch(snapshot: Pick<SessionSnapshot, "selected" | "context">, lane: ReadLane): { lane: ReadLane } | { pin: ContextRef[]; unpin: ContextRef[] } | null {
  if (snapshot.selected.lane !== null) return pinnedLane(snapshot.context.pinned_refs) === lane ? null : { lane };
  return lanePatch(snapshot.context.pinned_refs, lane);
}
// end S11-C4
