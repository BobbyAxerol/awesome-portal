/**
 * AI Native Loop — screen 03 Refine candidate: the one selector of the
 * screen state, the gate strip, the gate line, Problems, the review and
 * registered cards, the header CTA, the reads and the copy (S4-A2; spec
 * `docs/screens/03_refine_candidate.md` §4, §5, §8.1, §8.4 verbatim, §9;
 * S4_COMMON DX-118, DX-123…DX-125; guide `G:408-430`).
 *
 * Business states, read from the models, never from a fixture switch:
 * `no_source` (no draft), `clean` (NOT_CHECKED), `checking` (the Check
 * request is in flight; browser-only, DX-124), `checked` (PASS), `problems`
 * (FAIL, or the source did not parse), `recover` (STALE: the head moved after
 * the check or after entry), `expired` (the gate receipt's TTL passed:
 * re-check the same bytes, 03-A16), `registered_bytes` (the registry already
 * holds these bytes, 03-A13) and `registered` (a DRAFT receipt on the head).
 *
 * Gate chips come only from the native receipt: names, order and count from
 * `upstream_gates.gates`; no receipt is one `NOT_RUN` chip. The gate line
 * prints the receipt's own counts and never a total of its own (03-A09).
 *
 * What this file never does: compute a digest it then claims, parse the
 * server's sentence, format a number or a time with a library, mark a
 * registration before the receipt says so, or name a performance metric.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { iso } from "../../../research/utcMinute";
import { NOT_MODIFIED, type Fresh, type Revalidated } from "../api/aiNativeClient";
import { authoringApi } from "../api/authoringClient";
import { draftsApi } from "../api/draftsClient";
import { aiNativeKeys } from "../api/queryKeys";
import type {
  AiNativeAuthoringErrorDetails,
  AiNativeAuthoringSources,
  AiNativeDraft,
  AiNativeDraftLineSpan, // S11-B1
  AiNativeDraftRevisionContract, // S11-B1
  AiNativeDraftValidationAxis,
  AiNativePreview,
  AiNativePreviewListPage,
  AiNativeRegistrationReceipt,
  AiNativeUpstreamGate,
  AiNativeValidation,
  AiNativeValidationLatest, // S11-B1
} from "../api/types";
import { AWAITING_CONFIRMATION, type ChipTone } from "./axes";
import { reasonKindOf, type DisabledKind } from "./disabledReason"; // S12-P30A
import { digestHead, lineSpanText, lockedByRegistration } from "./drafts";
import { pollDelay } from "./writeIndicator";

/* ------------------------------------------------------------------ copy */

export const SCREEN_TITLE = "Refine candidate";
export const CTA_CHECK = "Check candidate";
export const CTA_REVIEW = "Review registration";
export const CTA_PREPARE = "Prepare experiment";
export const CTA_FIX = "Fix problems";
/** S12-P4A (QF-03-12): what `Fix problems` does — one message to Build citing the draft; a proposal comes back as a card with Apply fix / Reject. */
export function fixTitle(dr: string | null): string {
  return `conversation.send · asks Build for a fix of the failing gate on ${dr ?? "the head"} · the fix comes back as a proposal · nothing is applied until you press Apply fix`;
}
/** The message `Fix problems` sends (the failing gate and the bytes it was checked on; the draft travels as a DRAFT ref). */
export function fixMessage(dr: string | null, failing: string | null): string {
  return `Propose a fix for ${failing ?? "the failing gate"} on ${dr ?? "the draft head"}; keep everything else unchanged.`;
}
/** S12-P4A (QF-03-17): the smaller question `Ask a smaller question` puts in the composer (never sent by itself). */
export function smallerQuestion(dr: string | null): string {
  return `What changed between the last checked bytes and ${dr ?? "the head"}, and which one gate should I check first?`;
}
/** S12-P4A (QF-03-06, QF-03-07): the refusals that have a dedicated next action on 03. */
/** The upstream codes of a version label the registry already holds (Alpha Import facade and the immutable registry). */
export const VERSION_CONFLICT_CODES: ReadonlySet<string> = new Set(["RESEARCH_ALPHA_IMPORT_VERSION_CONFLICT", "RESEARCH_IMMUTABLE_ALPHA_VERSION_CONFLICT"]);
export const BYTES_MOVED_CODES: ReadonlySet<string> = new Set(["VALIDATION_DIGEST_MISMATCH", "REGISTRATION_ACK_MISMATCH", "REGISTRATION_VALIDATION_STALE", "RESEARCH_ALPHA_IMPORT_DIGEST_MISMATCH"]);
export const VERSION_CONFLICT_NEXT = "the registry already holds this version label for the alpha · bump the declared version in Source, save, check again, then register";
export const BYTES_MOVED_NEXT = "the checked bytes and the head differ · the head was read again · check the current head before registering";
export const CONFIRM_IN_CARD = "confirm Register DRAFT in the card";
// S5-A1: ANX-05 enables `Prepare experiment`; this is now the reason when the session offers no `experiments.prepare` affordance (flag off or no session) [SUY RA].
export const PREPARE_REASON = "NOT_ENABLED · experiments.prepare is not offered in this session";
export const PREPARING_REASON = "preparing · one experiment per click";
// end S5-A1
export const NO_SOURCE_REASON = "no source · pick a draft or create a candidate";
export const EMPTY_SOURCE_REASON = "no source · nothing to check";
export const CHECKING_REASON = "checking · parse + gates run once per click";
export const RECEIPT_READING = "reading the gate receipt";
export const EXPIRED_NOTE = "gate receipt expired · check the same bytes again";

/* S4-A2 F-05b: every `<dr>` phrase is guarded; with no revision read nothing says "the no revision bytes". */
export function checkTitle(dr: string | null): string {
  if (dr === null) return "authoring.validate · parse + gates on the exact bytes · no source write";
  return `authoring.validate · parse + gates on the ${dr} bytes · no source write`;
}
export function reviewTitle(dr: string, gateReceipt: string): string {
  return `alpha.register_draft · review, then register the ${dr} bytes as DRAFT · gates passed (${gateReceipt}) · no evidence needed`;
}
/** Bytes the registry already holds: no gate ran, so the title names the registry instead ([SUY RA], 03-A13). */
export function reviewTitleHeld(dr: string): string {
  return `alpha.register_draft · review, then register the ${dr} bytes as DRAFT · registry already contains these bytes · no evidence needed`;
}
export function prepareTitle(versionId: string): string {
  return `experiments.prepare · draft plan for ${versionId} · you approve compute on 04`;
}

export const NOT_RUN_ARIA = "gates not run · no receipt";
export function notRunTitle(dr: string | null): string {
  if (dr === null) return "no gate receipt · no source selected · names, order and count come from the receipt";
  return `no gate receipt for the ${dr} bytes · names, order and count come from the receipt`;
}
export function lineNotChecked(dr: string | null): string {
  if (dr === null) return "not checked · gates NOT_RUN · no source selected";
  return `not checked · gates NOT_RUN · no receipt for the ${dr} bytes`;
}
export function pendingCheck(dr: string | null): string {
  if (dr === null) return "Check has not run · no source selected";
  return `Check has not run on ${dr}`;
}
/** Gate names whose PASS is a heuristic (guide §15.5): never a no-leakage certificate. */
export const HEURISTIC: Readonly<Record<string, string>> = { "no-lookahead-static-scan": "heuristic, not a causality certificate" };
export const SKIPPED_TEXT = "SKIPPED (fail-closed)";
export const REGISTER_BLOCKED = "register blocked → 409 RESEARCH_ALPHA_IMPORT_GATES_REQUIRED";

export function reviewMessage(dr: string): string {
  return `Registration review for the ${dr} bytes. Gates passed on these exact bytes and a DRAFT needs no evidence. Register only if this is the version you want.`;
}
export function registeredMessage(versionId: string, lifecycle: string, dr: string): string {
  return `Registered ${versionId} · ${lifecycle} from the ${dr} bytes. No evidence was needed; the registered bytes are read-only from here. Next: prepare an experiment; compute is approved on 04.`;
}
export const PARITY_NOT_RUN = "NOT_RUN · optional for a DRAFT";
export const EVIDENCE_NONE = "none required for a DRAFT";
export const SCOPE_REGISTRATION = "registration only · no run, no activation";
export const REGISTER_LABEL = "Register DRAFT";
export const REGISTER_TITLE = "alpha.register_draft · same Import facade, gates and permissions · a repeated command returns the same receipt";

/* S12-P6 (QE-J03): the server's alpha id grammar for a draft that has none (`registration.service.ts` ALPHA_ID); the server re-checks. */
const ALPHA_ID_GRAMMAR = /^[a-z][a-z0-9-]{2,63}$/;
const BUILT_IN_ALPHA_ID = "delta-rsi-polynomial-alpha";
/** Why the named alpha id cannot be sent yet, or null when it can. */
export function alphaIdRefusal(value: string): string | null {
  if (value.length === 0) return "alpha id required · this draft has none · name the alpha it registers under";
  if (!ALPHA_ID_GRAMMAR.test(value)) return "alpha id · a lowercase letter, then 2–63 of a–z, 0–9 or -";
  if (value === BUILT_IN_ALPHA_ID) return "alpha id · the built-in alpha is not a target for imported bytes";
  return null;
}
export const CANCEL_LABEL = "Cancel";
export const CANCEL_TITLE = "closes the review · nothing registered";
export const ACTIVATION_TEXT = "not on this screen";
export const BRANCH_LABEL = "Branch to edit";
export const BRANCH_TITLE = "opens a child draft · registered bytes stay immutable";
/** Q-08 short form: the long sentence prints only when the validation record itself says it (DX-124, DX-S4-B2-3). */
export const REUSED_SHORT = "registry already contains these bytes";
export const RUNTIME_PACK = "runtime pack · alpha-source v1 · analyzer current · loader current";
export const RUNTIME_PACK_TITLE =
  "runtime pack · selected on 03 · alpha schema research.alpha-source.v1 · analyzer and loader packs current · the recipe and engine build resolve on 04";
export const RUNTIME_UNRESOLVED = "runtime pack · NOT_RESOLVED";
export const RUNTIME_UNRESOLVED_TITLE = "no validation parse receipt and preview loader receipt on these bytes · the pack is not resolved here";
export const PREVIEW_LABEL = "Preview — not a QuantBT result";
export const PARITY_LANE = "preview lane · not a QuantBT result";
export const PARITY_TOLERANCE = "exact · bar for bar";
export const RUN_LOG = "run log · NOT_RUN · runs go through 04 Verify";
export const CONSOLE_HEAD = "published log only · source has no IO";

export const NEXT = {
  check: "Next: check the candidate, then review registration",
  review: "Next: review registration, then prepare an experiment",
  confirm: "Next: confirm Register DRAFT in the card",
  prepare: "Next: prepare an experiment → 04 Verify",
  fix: "Next: Apply fix, re-check",
  parity: "Next: run the parity check here, then check the candidate",
  /** No source yet ([SUY RA]: the hi-fi draws no cold entry). */
  pick: "Next: pick a draft or start a candidate, then check it",
} as const;

/* ---------------------------------------------------------------- helpers */

/** `sha256:<first 8 hex>…`, the digest chip of the hi-fi (`sha256:7c41e9a0…`): S4-A1's one helper. */
export const digest8 = (digest: string | null | undefined): string => digestHead(digest, 8);

/** A published UTC instant as `HH:mmZ` (the hi-fi `expires 14:32Z`); the date is kept in the title. */
export function utcTime(at: number | null | undefined): string {
  return at === null || at === undefined ? "time not published" : iso(at).slice(11);
}

export function utcFull(at: number | null | undefined): string {
  return at === null || at === undefined ? "time not published" : iso(at);
}

/** The revision id the screen names (`dr_…`), or the draft when no head is read yet. */
export function revisionLabel(draft: AiNativeDraft | null): string {
  return draft?.head.revision_id ?? "no revision";
}

/**
 * The declared version, from the upstream parse mirror only (`field: "version"`,
 * `state: "parsed"`); never read from the source text in the browser.
 */
export function declaredVersion(validation: AiNativeValidation | null): string | null {
  const mirror = validation?.upstream_parse?.mirror;
  if (!Array.isArray(mirror)) return null;
  for (const row of mirror) {
    if (row && typeof row === "object") {
      const item = row as { field?: unknown; state?: unknown; value?: unknown };
      if (item.field === "version" && item.state === "parsed" && typeof item.value === "string") return item.value;
    }
  }
  return null;
}

/** Mirror rows the analyser marked FAIL (shown when the source did not parse), verbatim. */
export function mirrorFailures(validation: AiNativeValidation | null): { field: string; note: string }[] {
  const mirror = validation?.upstream_parse?.mirror;
  if (!Array.isArray(mirror)) return [];
  const rows: { field: string; note: string }[] = [];
  for (const row of mirror) {
    if (row && typeof row === "object") {
      const item = row as { field?: unknown; check?: unknown; note?: unknown };
      if (item.check === "FAIL" && typeof item.field === "string") rows.push({ field: item.field, note: typeof item.note === "string" ? item.note : "" });
    }
  }
  return rows;
}

/* ------------------------------------------------------------ the state */

export type RefineView = "no_source" | "clean" | "checking" | "checked" | "problems" | "recover" | "expired" | "registered_bytes" | "registered";

export interface RefineFacts {
  draft: AiNativeDraft | null;
  /** The exact revision 02 handed over (same draft only), or null. */
  entryRevisionId: string | null;
  /** The newest Check record this view holds for the draft (its own POST, or the read of the snapshot's validation id). */
  validation: AiNativeValidation | null;
  /** The snapshot's `draft_validation` axis when the session's draft is this draft. */
  axis: AiNativeDraftValidationAxis | null;
  checking: boolean;
  registration: AiNativeRegistrationReceipt | null;
}

// S12-P9 (DX-337, code review #1)
/**
 * The registration receipt this draft may show. A head's registration is read by digest, so an unedited child of a registered version
 * reads its parent's receipt (same bytes, the parent's draft id); that receipt is the parent's, never the child's.
 */
export function receiptOfDraft(receipt: AiNativeRegistrationReceipt | null, draft: Pick<AiNativeDraft, "draft_id"> | null): AiNativeRegistrationReceipt | null {
  return receipt !== null && draft !== null && receipt.draft_id === draft.draft_id ? receipt : null;
}
// end S12-P9

/** The one selector every part of the screen reads (RV45-01): header chip, CTA, gate line, Problems, cards. */
export function refineView(facts: RefineFacts): RefineView {
  const { draft, validation } = facts;
  if (draft === null) return "no_source";
  if (lockedByRegistration(draft.registration, draft.origin)) return "registered"; // S12-P7 (DX-334): an unedited child is a candidate
  const registration = receiptOfDraft(facts.registration, draft); // S12-P9 (DX-337)
  if (registration !== null && registration.source_digest === draft.head.source_digest) return "registered";
  if (facts.checking) return "checking";
  if (validation !== null && validation.source_digest !== draft.head.source_digest) return "recover";
  if (validation !== null) {
    if (validation.outcome === "REGISTERED_BYTES") return "registered_bytes";
    if (validation.expired) return "expired";
    return validation.outcome === "PASS" ? "checked" : "problems";
  }
  if (facts.axis === "STALE") return "recover";
  if (facts.axis === "EXPIRED") return "expired";
  if (facts.axis === "FAIL") return "problems";
  if (facts.axis === "PASS") return "checked";
  if (facts.entryRevisionId !== null && facts.entryRevisionId !== draft.head.revision_id) return "recover";
  return "clean";
}

/* ------------------------------------------------------------ gate strip */

const GLYPH: Record<AiNativeUpstreamGate["state"], string> = { PASS: "✓", FAIL: "✗", SKIPPED: "–" };
const GATE_TONE: Record<AiNativeUpstreamGate["state"], ChipTone> = { PASS: "green", FAIL: "red", SKIPPED: "grey" };

export function gateStateText(state: AiNativeUpstreamGate["state"]): string {
  return state === "SKIPPED" ? SKIPPED_TEXT : state;
}

export interface GateChip {
  key: string;
  label: string;
  title: string;
  ariaLabel: string;
  tone: ChipTone;
  /** The gate number from the receipt; null for the single NOT_RUN chip. */
  n: number | null;
}

/** The gates of the receipt the view holds, in the receipt's order; nothing invented. */
export function receiptGates(validation: AiNativeValidation | null): AiNativeUpstreamGate[] {
  return validation?.upstream_gates?.gates ?? [];
}

export function gateChips(validation: AiNativeValidation | null, dr: string | null, view: RefineView): GateChip[] {
  const receipt = validation?.upstream_gates ?? null;
  if (receipt && receipt.gates.length > 0) {
    return receipt.gates.map((gate) => ({
      key: `gate-${gate.n}`,
      label: `${gate.n}${GLYPH[gate.state]}`,
      title: `gate ${gate.n} · ${gate.name} · ${gateStateText(gate.state)} · receipt ${receipt.gate_receipt_id}`,
      ariaLabel: `gate ${gate.n} ${gate.name} ${gateStateText(gate.state)}`,
      tone: GATE_TONE[gate.state],
      n: gate.n,
    }));
  }
  let title = notRunTitle(dr);
  if (validation?.outcome === "REGISTERED_BYTES") title = `${REUSED_SHORT} · no gate ran on the ${dr ?? "head"} bytes`;
  else if (validation?.outcome === "PARSE_FAILED") title = `the source did not parse · no gate ran on the ${dr ?? "head"} bytes`;
  else if (view === "checked" || view === "problems" || view === "expired") title = `draft_validation ${view === "checked" ? "PASS" : view === "problems" ? "FAIL" : "EXPIRED"} · this view holds no gate receipt for the ${dr ?? "head"} bytes`;
  return [{ key: "not-run", label: "NOT_RUN", title, ariaLabel: NOT_RUN_ARIA, tone: "grey", n: null }];
}

/** `<p> PASS · <f> FAIL · <s> SKIPPED`, only the states the receipt carries, in that order. */
export function gateCounts(gates: readonly AiNativeUpstreamGate[]): string {
  return (["PASS", "FAIL", "SKIPPED"] as const)
    .map((state) => [state, gates.filter((gate) => gate.state === state).length] as const)
    .filter(([, count]) => count > 0)
    .map(([state, count]) => `${count} ${state}`)
    .join(" · ");
}

export interface GateLine {
  text: string;
  tone: "ok" | "fail" | "plain";
}

/** The dock gate line (§8.4): unselected, the receipt summary; selected, one gate verbatim. */
export function gateLine(input: {
  view: RefineView;
  validation: AiNativeValidation | null;
  /** The head revision; null when no revision is read (never interpolated then). */
  dr: string | null;
  selected: number | null;
  /** The revision the held record was checked on, when it is not the head (recover). */
  checkedRevisionId: string | null;
}): GateLine {
  const { view, validation, selected } = input;
  /* Every branch below `!validation` has a draft, so a revision is read; the guard keeps a missing one out of the text. */
  const dr = input.dr ?? "head";
  const receipt = validation?.upstream_gates ?? null;
  if (receipt && selected !== null) {
    const gate = receipt.gates.find((item) => item.n === selected);
    if (gate) {
      const parts = [`gate ${gate.n}`, gate.name, gateStateText(gate.state)];
      if (gate.state === "FAIL" && gate.message) parts.push(gate.message);
      if (typeof gate.quarantine_code === "string") parts.push(gate.quarantine_code);
      if (HEURISTIC[gate.name]) parts.push(HEURISTIC[gate.name]);
      parts.push(receipt.gate_receipt_id);
      return { text: parts.join(" · "), tone: gate.state === "FAIL" ? "fail" : gate.state === "PASS" ? "ok" : "plain" };
    }
  }
  if (view === "recover" && validation) {
    return {
      text: `${receipt?.gate_receipt_id ?? validation.validation_id} · ${input.checkedRevisionId ?? validation.revision_id} · superseded · source changed · nothing ran on the ${dr} bytes`,
      tone: "plain",
    };
  }
  if (view === "recover") return { text: `superseded · source changed · ${lineNotChecked(input.dr)}`, tone: "plain" };
  if (!validation && view === "expired") return { text: `${EXPIRED_NOTE} · no receipt held for the ${input.dr === null ? "selected" : input.dr} bytes`, tone: "plain" };
  if (!validation && view === "checked") return { text: `${RECEIPT_READING} · ${dr}`, tone: "plain" };
  if (!validation && view === "problems") return { text: `draft_validation FAIL · the receipt is not held in this view · ${dr}`, tone: "fail" };
  if (!validation) return { text: lineNotChecked(input.dr), tone: "plain" };
  if (validation.outcome === "REGISTERED_BYTES") {
    return { text: `${REUSED_SHORT} · ${validation.registry_match?.alpha_version_id ?? "version not named"} · no gate ran on the ${dr} bytes`, tone: "ok" };
  }
  if (validation.outcome === "PARSE_FAILED" || !receipt) {
    return { text: `${validation.upstream_parse?.source_file_ref ?? validation.validation_id} · ${dr} · parse_ok false · gates NOT_RUN`, tone: "fail" };
  }
  const counts = gateCounts(receipt.gates);
  if (!receipt.all_pass) return { text: `${receipt.gate_receipt_id} · ${dr} · ${counts} · all_pass false`, tone: "fail" };
  const heuristic = receipt.gates.find((gate) => HEURISTIC[gate.name]);
  const bytes = `${receipt.gate_receipt_id} · ${dr} bytes ${digest8(validation.source_digest)}`;
  const heuristicNote = heuristic ? ` · gate ${heuristic.n} heuristic` : "";
  /* S12-P30A (S12-P13): an expired receipt leads with expired; the counts read as what the check was, not as a pass that still holds. */
  if (validation.expired) return { text: `${bytes} · expired ${utcTime(receipt.expires_at_utc_ms)} · was ${counts} · all_pass true${heuristicNote}`, tone: "plain" };
  return { text: `${bytes} · ${counts} · all_pass true · expires ${utcTime(receipt.expires_at_utc_ms)}${heuristicNote}`, tone: "ok" };
}

/* --------------------------------------------------------------- Problems */

export interface ProblemRow {
  key: string;
  chip: string;
  tone: ChipTone;
  text: string;
  title: string;
  /** The upstream native code, verbatim, when the receipt or the refusal carried one. */
  nativeCode: string | null;
  /** S11-B1 (F7-18): the source lines of a FAIL gate, located by the AI Native parse of the same bytes (never by the upstream analyser). */
  span?: AiNativeDraftLineSpan | null;
}

/** A refusal of Check or Register as the screen keeps it: the module code plus the upstream code verbatim. */
export interface RefineRefusal {
  action: "authoring.validate" | "alpha.register_draft" | "drafts.create" | "preview.request" | "experiments.prepare" | "proposal.apply" | "proposal.reject" | "conversation.send"; // S5-A1: + experiments.prepare · S12-P4A: + the fix proposal and the fix request
  code: string | null;
  message: string;
  status: number;
  details: AiNativeAuthoringErrorDetails | null;
  /** S4-A2 F-05b: `try again in <n> s` from Retry-After / `retry_after_ms`, when the refusal carried one. */
  retryHint?: string | null;
}

/**
 * S12-P22B (F43): what stays on screen after a Check the server answered: its
 * own refusal is over, and so is a register refused because the bytes moved
 * (that refusal asked for this check). Any other refusal stands.
 */
export function refusalsAfterCheck(refusals: readonly RefineRefusal[]): RefineRefusal[] {
  return refusals.filter((item) => {
    if (item.action === "authoring.validate") return false;
    if (item.action !== "alpha.register_draft") return true;
    const native = item.details?.native_code ?? null;
    return !((item.code !== null && BYTES_MOVED_CODES.has(item.code)) || (native !== null && BYTES_MOVED_CODES.has(native)));
  });
}

export function problemRows(input: {
  view: RefineView;
  validation: AiNativeValidation | null;
  dr: string | null;
  refusals: readonly RefineRefusal[];
  /** The server's sentence for a FAIL the view holds no record of (affordance `reason_detail`), verbatim. */
  failDetail: string | null;
  /** S11-B1 (F7-18): the contract read of the bytes the receipt checked; spans are drawn only when its digest is the receipt's. */
  contract?: AiNativeDraftRevisionContract | null;
}): ProblemRow[] {
  const { view, validation } = input;
  const dr = input.dr ?? "head";
  const rows: ProblemRow[] = [];
  const receipt = validation?.upstream_gates ?? null;
  if (view === "recover") {
    rows.push({
      key: "stale",
      chip: "STALE",
      tone: "gold",
      text: validation ? `the check ran on ${validation.revision_id} · nothing carries to the ${dr} bytes · check again` : `source changed since entry · ${pendingCheck(input.dr)}`,
      title: "receipts never carry to new bytes (guide §5.4)",
      nativeCode: null,
    });
  } else if (validation?.outcome === "PARSE_FAILED") {
    rows.push({ key: "parse", chip: "FAIL", tone: "red", text: `parse · ${validation.statement}`, title: validation.statement, nativeCode: null });
    for (const failure of mirrorFailures(validation)) {
      rows.push({ key: `mirror-${failure.field}`, chip: "FAIL", tone: "red", text: `${failure.field} · ${failure.note}`, title: failure.note, nativeCode: null });
    }
  } else if (receipt && !receipt.all_pass && view !== "registered") {
    for (const gate of receipt.gates.filter((item) => item.state === "FAIL")) {
      const code = typeof gate.quarantine_code === "string" ? gate.quarantine_code : null;
      const span = gateSpan(input.contract ?? null, validation?.source_digest ?? null, gate.n); // S11-B1 (F7-18)
      rows.push({
        key: `gate-${gate.n}`,
        chip: "FAIL",
        tone: "red",
        text: `gate ${gate.n} · ${gate.name} · ${gate.message}${span ? ` · ${lineSpanText(span)}` : ""}`,
        title: `${gate.message} · ${receipt.gate_receipt_id}${span ? ` · ${SPAN_LOCATED_BY}` : ""}`,
        nativeCode: code,
        ...(span ? { span } : {}),
      });
    }
    const skipped = receipt.gates.filter((item) => item.state === "SKIPPED");
    if (skipped.length > 0) {
      const first = skipped[0].n;
      const last = skipped[skipped.length - 1].n;
      rows.push({
        key: "skipped",
        chip: "SKIPPED",
        tone: "grey",
        text: `gates ${first === last ? String(first) : `${first}–${last}`} SKIPPED (fail-closed) · ${REGISTER_BLOCKED}`,
        title: `${skipped[0].message} · ${receipt.gate_receipt_id}`,
        nativeCode: null,
      });
    }
  } else if (validation?.outcome === "REGISTERED_BYTES") {
    rows.push({
      key: "held",
      chip: "IN_REGISTRY",
      tone: "teal",
      text: `${validation.statement} · ${validation.registry_match?.alpha_version_id ?? "version not named"}`,
      title: "the registry already holds these bytes · digest-unique is not run again (03-A13)",
      nativeCode: null,
    });
  } else if (receipt && receipt.all_pass) {
    rows.push({
      key: "pass",
      chip: "PASS",
      tone: "green",
      text: `no problems · ${receipt.gate_receipt_id} · ${gateCounts(receipt.gates)} on the ${dr} bytes`,
      title: receipt.static_scan_disclosure,
      nativeCode: null,
    });
  } else if (view === "problems") {
    rows.push({ key: "fail", chip: "FAIL", tone: "red", text: input.failDetail ?? "gates failed · the receipt is not held in this view", title: "draft_validation FAIL", nativeCode: null });
  } else if (view !== "registered") {
    rows.push({ key: "pending", chip: "PENDING_CHECK", tone: "grey", text: pendingCheck(input.dr), title: pendingCheck(input.dr), nativeCode: null });
  }
  for (const [index, refusal] of input.refusals.entries()) {
    const native = refusal.details?.native_code ?? null;
    const status = refusal.details?.native_status ?? null;
    rows.push({
      key: `refusal-${index}`,
      chip: "REFUSED",
      tone: "red",
      text: `${refusal.action} · ${native ? `${status ?? refusal.status} ${native}` : refusal.code ?? String(refusal.status)} · ${refusal.message}`,
      title: refusal.code ?? String(refusal.status),
      nativeCode: native,
    });
  }
  return rows;
}

/* ------------------------------------------------------------ header CTA */

export interface CtaModel {
  label: string;
  /* S12-P4A (QF-03-12): `FIX` asks Build for a fix proposal of the failing gate (conversation.send); no CTA is a decoration. */
  action: "CHECK" | "REVIEW" | "PREPARE" | "FIX";
  title: string;
  enabled: boolean;
  reason: string | null;
}

export function ctaModel(input: {
  view: RefineView;
  draft: AiNativeDraft | null;
  validation: AiNativeValidation | null;
  reviewOpen: boolean;
  /** Typed server reason against Check / Register (closed reason sentence), or a flag-off reason. */
  checkBlocked: string | null;
  registerBlocked: string | null;
  failDetail: string | null;
  registeredVersion: string | null;
  /** S5-A1: the block against `experiments.prepare` (null = it may run); undefined keeps the pre-S5 disabled reason. */
  prepareBlocked?: string | null;
  /** S12-P4A (QF-03-12): the block against `Fix problems` (no session, Send not offered…); null = it may send. */
  fixBlocked?: string | null;
}): CtaModel {
  const { view, draft, validation } = input;
  const dr = draft?.head.revision_id ?? null;
  const gateReceipt = validation?.upstream_gates?.gate_receipt_id ?? null;
  switch (view) {
    case "no_source":
      return { label: CTA_CHECK, action: "CHECK", title: checkTitle(null), enabled: false, reason: NO_SOURCE_REASON };
    case "checking":
      return { label: CTA_CHECK, action: "CHECK", title: checkTitle(dr), enabled: false, reason: CHECKING_REASON };
    case "clean":
    case "recover":
    case "expired": {
      const empty = draft !== null && draft.head.byte_length === 0;
      const reason = empty ? EMPTY_SOURCE_REASON : input.checkBlocked;
      return { label: CTA_CHECK, action: "CHECK", title: checkTitle(dr), enabled: reason === null, reason };
    }
    case "problems": {
      const blocked = input.fixBlocked ?? null;
      return { label: CTA_FIX, action: "FIX", title: fixTitle(dr), enabled: blocked === null, reason: blocked };
    }
    case "checked":
    case "registered_bytes": {
      const title = view === "registered_bytes" ? reviewTitleHeld(dr ?? "head") : reviewTitle(dr ?? "head", gateReceipt ?? "receipt not read");
      const reason = input.reviewOpen ? CONFIRM_IN_CARD : validation === null ? RECEIPT_READING : input.registerBlocked;
      return { label: CTA_REVIEW, action: "REVIEW", title, enabled: reason === null, reason };
    }
    case "registered": {
      // S5-A1: enabled only with a registered version and the session's `experiments.prepare` affordance.
      const reason = input.prepareBlocked === undefined ? PREPARE_REASON : input.registeredVersion === null ? "reading the registration receipt" : input.prepareBlocked;
      return { label: CTA_PREPARE, action: "PREPARE", title: prepareTitle(input.registeredVersion ?? "the registered version"), enabled: reason === null, reason };
      // end S5-A1
    }
  }
}

/**
 * S12-P30A (S12-P13): the kind of the header CTA's reason (A2 §2.1): a source
 * that is missing or empty, the server's typed refusal, a switched-off surface,
 * else a state of this screen the reader can reach (a check in flight, the card
 * to confirm in).
 */
export function ctaReasonKind(reason: string | null, input: { flagOff: boolean; server: readonly { reason: string | null; code: string | null }[] }): DisabledKind {
  if (input.flagOff) return "NOT_ENABLED";
  if (reason === NO_SOURCE_REASON || reason === EMPTY_SOURCE_REASON) return "SOURCE_INVALID";
  if (reason === PREPARE_REASON) return "NOT_ENABLED";
  const refused = input.server.find((item) => item.reason !== null && item.reason === reason);
  return refused ? reasonKindOf(refused.code) : "PRECONDITION";
}

/* -------------------------------------------------------- activity chip */

export function headerChip(view: RefineView, reviewOpen: boolean): { label: string; tone: ChipTone; title: string } {
  if (view === "registered") return { label: "registered", tone: "green", title: "last Activity row · registered · the receipt names the version" };
  /* S12-P30A (walk-through #11): the label is the hi-fi's closed chip word; the title says it waits for the reader, nobody else. */
  /* S12-A3I (A3 §13.2): the word names the action, a confirmation of a registration; "awaiting approval" stays the compute approval of 04. */
  if (reviewOpen) return { label: AWAITING_CONFIRMATION, tone: "gold", title: "last Activity row · your own confirmation · Register DRAFT · registers the checked bytes, runs nothing · not a compute approval" };
  if (view === "checking") return { label: "validating source", tone: "teal", title: "last Activity row · parse + gates on the exact bytes" };
  if (view === "problems") return { label: "blocked by contract", tone: "red", title: "last Activity row · the receipt names the failing gate" };
  if (view === "recover") return { label: "context stale", tone: "gold", title: "last Activity row · source changed since the last check" };
  return { label: "waiting for input", tone: "gold", title: "last Activity row · task state" };
}

export function nextLine(view: RefineView, reviewOpen: boolean): string {
  if (reviewOpen) return NEXT.confirm;
  switch (view) {
    case "no_source":
      return NEXT.pick;
    case "checked":
    case "registered_bytes":
      return NEXT.review;
    case "problems":
      return NEXT.fix;
    case "registered":
      return NEXT.prepare;
    default:
      return NEXT.check;
  }
}

/* --------------------------------------------------------- E2 parity card */

export interface ParityModel {
  previewId: string;
  verdict: string;
  tone: ChipTone;
  rows: { k: string; v: string; absent?: boolean }[];
}

/**
 * The E2 refactor parity receipt (DX-123). `PASS` is printed only for a
 * finished exact comparison with compared bars and zero differing bars; the
 * receipt itself carries no verdict field ([SUY RA] label). Never a metric.
 */
export function parityModel(preview: AiNativePreview): ParityModel {
  const e2 = preview.e2;
  const terminal = preview.status === "SUCCEEDED" || preview.status === "PARTIAL";
  const verdict =
    e2 && terminal && e2.compared_bars > 0 ? (e2.differing_bars === 0 ? "PASS" : "DIFFERS") : preview.status;
  const tone: ChipTone = verdict === "PASS" ? "green" : verdict === "DIFFERS" || preview.status === "FAILED" || preview.status === "TIMED_OUT" ? "red" : "grey";
  const rows: ParityModel["rows"] = [];
  if (e2) {
    rows.push({ k: "scope", v: e2.scope });
    rows.push({ k: "compared", v: `${e2.compared_bars} bars · target notional · ${e2.differing_bars} differ` });
    rows.push({ k: "tolerance", v: PARITY_TOLERANCE });
    if (e2.first_difference) {
      rows.push({ k: "first diff", v: `#${e2.first_difference.index} · ${utcFull(e2.first_difference.t_open_utc_ms)} · ${e2.first_difference.a ?? "null"} vs ${e2.first_difference.b ?? "null"}` });
    }
    rows.push({ k: "not covered", v: e2.not_covered.length > 0 ? e2.not_covered.join(" · ") : "not stated by the receipt", absent: e2.not_covered.length === 0 });
  } else {
    rows.push({ k: "compared", v: preview.failure ? `${preview.failure.code} · ${preview.failure.message}` : `${preview.status} · no E2 receipt yet`, absent: true });
  }
  rows.push({ k: "lane", v: PARITY_LANE });
  return { previewId: preview.preview_id, verdict, tone, rows };
}

/** The review / registered card `parity` row. */
export function parityRow(preview: AiNativePreview | null): { v: string; absent: boolean } {
  if (!preview) return { v: PARITY_NOT_RUN, absent: true };
  const model = parityModel(preview);
  return { v: `${preview.preview_id} · ${model.verdict}${preview.e2 ? ` · ${preview.e2.scope}` : ""}`, absent: false };
}

/* --------------------------------------------------------- runtime pack */

export function runtimePack(validation: AiNativeValidation | null, preview: AiNativePreview | null): { label: string; title: string; resolved: boolean } {
  const parse = validation?.upstream_parse ?? null;
  const loader = preview?.loader ?? null;
  if (parse && parse.schema_version === "research.alpha-source.v1" && loader && loader.strategy !== null) {
    return {
      label: RUNTIME_PACK,
      title: `${RUNTIME_PACK_TITLE} · analysis ${digest8(parse.analysis_digest)} · loader ${loader.strategy}${loader.python ? ` · python ${loader.python}` : ""}`,
      resolved: true,
    };
  }
  return { label: RUNTIME_UNRESOLVED, title: RUNTIME_UNRESOLVED_TITLE, resolved: false };
}

/* --------------------------------------------------------------- picker */

export interface RegisteredEntry {
  key: string;
  alphaId: string;
  versionId: string;
  label: string;
  lifecycle: string;
  builtIn: boolean;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Upstream registry rows are carried verbatim; the picker reads only the string fields it names. */
export function registeredEntries(sources: AiNativeAuthoringSources | null): RegisteredEntry[] {
  if (!sources || sources.registered.availability !== "AVAILABLE") return [];
  return sources.registered.entries.flatMap((entry, index) => {
    const alphaId = text(entry.alpha_id);
    const versionId = text(entry.alpha_version_id);
    if (!alphaId) return [];
    /* An upstream row without a version id is not an imported version (built-in alphas run in Backtest Loop only). */
    const builtIn = versionId === null;
    return [
      {
        key: `${alphaId}:${versionId ?? index}`,
        alphaId,
        versionId: versionId ?? "built-in",
        label: text(entry.version_label) ?? "version not published",
        lifecycle: text(entry.lifecycle_state) ?? "lifecycle not published",
        builtIn,
      },
    ];
  });
}

/* ----------------------------------------------------------------- reads */

export const refineKeys = {
  validation: (actor: string, workspace: string, validationId: string) => [...aiNativeKeys.scope(actor, workspace), "refine", "validation", validationId] as const,
  registration: (actor: string, workspace: string, registrationId: string) => [...aiNativeKeys.scope(actor, workspace), "refine", "registration", registrationId] as const,
  parityList: (actor: string, workspace: string, draftId: string) => [...aiNativeKeys.scope(actor, workspace), "refine", "parity", draftId] as const,
};

interface Held<T> extends Revalidated<T> {
  unchanged: number;
}

function useRead<T>(
  key: readonly unknown[],
  enabled: boolean,
  read: (etag: string | null, signal: AbortSignal) => Promise<Fresh<T>>,
  poll?: (body: T) => boolean,
) {
  const client = useQueryClient();
  return useQuery({
    queryKey: key,
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: poll
      ? (query: { state: { data: Held<T> | undefined } }) => {
          const data = query.state.data;
          return data && poll(data.body) ? pollDelay(data.unchanged) : false;
        }
      : undefined,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Held<T>> => {
      const held = client.getQueryData<Held<T>>(key);
      const answer = await read(held?.etag ?? null, signal);
      if (answer !== NOT_MODIFIED) return { ...answer, unchanged: held && held.etag !== null && held.etag === answer.etag ? held.unchanged + 1 : 0 };
      if (held) return { ...held, unchanged: held.unchanged + 1 };
      const again = await read(null, signal);
      if (again === NOT_MODIFIED) throw new Error("The read answered 304 with no copy held.");
      return { ...again, unchanged: 0 };
    },
  });
}

/** A write's answer as the cached copy (no validator yet). */
export function heldCopy<T>(body: T): Held<T> {
  return { body, etag: null, unchanged: 0 };
}

export function useValidationRecord(actor: string, workspace: string, validationId: string | null) {
  return useRead<AiNativeValidation>(refineKeys.validation(actor, workspace, validationId ?? "@none"), validationId !== null, (etag, signal) =>
    authoringApi.validation(validationId as string, { etag, signal }),
  );
}

export function useRegistrationReceipt(actor: string, workspace: string, registrationId: string | null) {
  return useRead<AiNativeRegistrationReceipt>(refineKeys.registration(actor, workspace, registrationId ?? "@none"), registrationId !== null, (etag, signal) =>
    authoringApi.registration(registrationId as string, { etag, signal }),
  );
}

/** The REFACTOR_PARITY previews of the draft (newest first). */
export function useParityList(actor: string, workspace: string, draftId: string | null) {
  return useRead<AiNativePreviewListPage>(
    refineKeys.parityList(actor, workspace, draftId ?? "@none"),
    draftId !== null,
    (etag, signal) => draftsApi.previews(draftId as string, { mode: "REFACTOR_PARITY", etag, signal }),
    (page) => page.items.some((item) => item.status === "QUEUED" || item.status === "RUNNING"),
  );
}

/** The newest parity preview whose candidate is the head revision (an older head's parity never carries, §5.4). */
export function parityForHead(page: AiNativePreviewListPage | null, headRevisionId: string | null): string | null {
  if (!page || headRevisionId === null) return null;
  const match = page.items.find(
    (item) => item.mode === "REFACTOR_PARITY" && item.target.kind === "WORKSPACE_REVISION" && item.target.revision_id === headRevisionId && item.status !== "SUPERSEDED",
  );
  return match?.preview_id ?? null;
}

/* ----------------------------------------------- S4-A2 F-05b · live region */

/** The validation word the live region says: the outcome, or EXPIRED / STALE as the server's record and the head make it. */
export function validationWord(validation: AiNativeValidation, headDigest: string | null): string {
  if (headDigest !== null && validation.source_digest !== headDigest) return "STALE";
  if (validation.expired) return "EXPIRED";
  return validation.outcome;
}

/** `<val> · PASS|FAIL|EXPIRED|STALE · <statement>` (the server's sentence verbatim). */
export function validationAnnouncement(validation: AiNativeValidation, headDigest: string | null): string {
  return `${validation.validation_id} · ${validationWord(validation, headDigest)} · ${validation.statement}`;
}

/** `<reg> · <alpha_version_id> · <lifecycle_state> · replayed <bool>` from the receipt only. */
export function registrationAnnouncement(receipt: AiNativeRegistrationReceipt): string {
  return `${receipt.registration_id} · ${receipt.alpha_version_id} · ${receipt.lifecycle_state} · replayed ${receipt.replayed ? "true" : "false"}`;
}

/** `<vt> · E2 parity · <status>` plus the receipt counts once they exist. */
export function parityAnnouncement(preview: AiNativePreview): string {
  const e2 = preview.e2;
  return `${preview.preview_id} · E2 parity · ${preview.status}${e2 ? ` · ${e2.differing_bars} of ${e2.compared_bars} bars differ` : ""}`;
}

/* ------------------------------------------------------------- S11-B1 · F7-18 / BR-61 */

/** BR-60: Inputs from the static `ALPHA_CONTRACT` read of the head bytes. */
export const INPUTS_DECLARED_HEAD = "Inputs · declared in ALPHA_CONTRACT · fixed / default / user / agent kept apart";

/** Spans come from the AI Native static parse of the same bytes; the upstream analyser publishes none (proposal BR-62). */
export const SPAN_LOCATED_BY = "lines located by the AI Native parse · not by the upstream analyser";

/**
 * The upstream gate → the `ALPHA_CONTRACT` part it reads (gate numbers as the
 * Import facade publishes them): 1 contract-complete → the whole literal,
 * 2 entrypoint-importable → the entrypoint, 4 parameter-space-sane →
 * `parameter_space`, 5 determinism-declared → `determinism`, 6
 * data-contract-known → `required_columns`. Gates 3 (digest-unique) and 7
 * (static scan) name no contract part.
 */
export function gateSpan(contract: AiNativeDraftRevisionContract | null, receiptDigest: string | null, gateNumber: number): AiNativeDraftLineSpan | null {
  if (contract === null || receiptDigest === null || contract.source_digest !== receiptDigest) return null;
  const spans = contract.spans;
  switch (gateNumber) {
    case 1:
      return spans.contract;
    case 2:
      return spans.entrypoint ?? spans.keys.entrypoint ?? null;
    case 4:
      return spans.keys.parameter_space ?? null;
    case 5:
      return spans.keys.determinism ?? null;
    case 6:
      return spans.keys.required_columns ?? null;
    default:
      return null;
  }
}

/** BR-61: the latest validation read of one revision, only when it is one and its record is on that revision's bytes. */
export function latestRecordOf(body: unknown, draft: AiNativeDraft | null): AiNativeValidation | null {
  if (draft === null || body === null || typeof body !== "object") return null;
  const latest = body as AiNativeValidationLatest;
  if (latest.schema_version !== "ai_native.validation_latest.v1" || latest.draft_id !== draft.draft_id || latest.revision_id !== draft.head.revision_id) return null;
  const record = latest.validation;
  return record !== null && record.source_digest === draft.head.source_digest ? record : null;
}

export const latestKeys = {
  latest: (actor: string, workspace: string, draftId: string, revisionId: string) => [...aiNativeKeys.scope(actor, workspace), "refine", "validation-latest", draftId, revisionId] as const,
};

/** BR-61: after a reload the screen holds no validation id; the server's newest record on the head bytes comes back (FAIL / EXPIRED included). */
export function useLatestValidation(actor: string, workspace: string, draftId: string | null, revisionId: string | null, enabled: boolean) {
  return useRead<AiNativeValidationLatest>(
    latestKeys.latest(actor, workspace, draftId ?? "@none", revisionId ?? "@none"),
    enabled && draftId !== null && revisionId !== null,
    (etag, signal) => authoringApi.latestValidation(draftId as string, { revisionId, etag, signal }),
  );
}
/* end S11-B1 */
