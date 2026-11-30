/**
 * AI Native Loop — 06 Next version selectors and copy (pure; spec
 * `docs/screens/06_next_version.md` §3, §4, §5, §8.4 verbatim; S7_COMMON
 * DX-207…DX-213, DX-220; guide `G:479-499`).
 *
 * Screen 06 reads the session snapshot, the alpha profile (`GET
 * profiles/{alpha}`), the research lineage (S7-6), the child draft and its
 * revisions, the registration receipt and, on demand, compactions and a
 * capsule manifest. These functions turn those facts into the rows of the
 * lineage dock, the decision cards, the registered card and Context: every
 * row is a value the server sent or the typed absence it sent (`UNBOUND`,
 * `NOT_RECORDED`, `NOT_COMPUTED`, `NOT_TRACKED`), never `0`, `-` or `N/A`;
 * every run id goes through `runLabel`.
 *
 * Words marked `[SUY RA]` are inferred (the hi-fi draws no such state:
 * accepted decision, CAS conflict, reject dialog, note form, capsule dialog,
 * NOT_COMPUTED diff); the others are spec 06 §8.4 verbatim with the server's
 * ids in place of the hi-fi samples.
 *
 * What this module never does: count or compare numbers, say a hypothesis is
 * "rejected" or "verified", call registry `supersedes` a research parent, say
 * a child inherits results, or read a run the session did not bind.
 */

import { iso } from "../../../research/utcMinute";
import type {
  AiNativeAlphaProfile,
  AiNativeAssessment,
  AiNativeCapsuleExportReceipt,
  AiNativeCompactionPage,
  // S11-B4
  AiNativeBranchList,
  AiNativeCapsuleImportReceipt,
  AiNativeCapsuleSelection,
  AiNativeCapsuleManifest, // S12-P24
  AiNativeCapsuleSummary,
  AiNativeEvaluationScope,
  AiNativeMemoryErrorDetails,
  // end S11-B4
  AiNativeDecision,
  AiNativeDraft,
  AiNativeExposureUnit,
  AiNativeObservation,
  AiNativeRegistrationReceipt,
  AiNativeResearchEdge,
  AiNativeResearchLineage,
} from "../api/types";
import { digestHead } from "./drafts";
import { NO_EFFECTS } from "./readout";
import { c06Text } from "./researchEvidence";
import { runLabel } from "./verify";

/* ---------------------------------------------------------- copy (§8.4) */

export const SCREEN_TITLE = "Next version";
export const REGISTER_CTA_TITLE = "alpha.register_draft · opens the confirmation with the diff · gates and permission re-checked · no evidence needed";
export const REGISTER_CARD_TITLE = "alpha.register_draft · opens the confirmation with the diff · no evidence needed";
export const IDENTITY_TITLE = "switch alpha · opens the workspace picker · this conversation stays with this workspace";
export const PREPARE_NEXT = "Prepare next experiment";
export const CREATE_NEXT = "Create next draft";
export const READ_ONLY = "READ-ONLY";
export const LINEAGE_RELATION_TITLE = "research relation derived_from_source · separate from registry supersedes";
export const REGISTER_LEAD = "review the diff, then register";
export const REGISTER_STEPS = "parse → Import gates → register · a failed gate registers nothing and names its reason · no evidence is needed";
export const REGISTER_GO = "Register DRAFT";
export const REGISTER_GO_TITLE = "alpha.register_draft · this click is the registration consent";
export const REGISTER_RESULT = "registry DRAFT · the id comes from the Import receipt";
export const CANCEL = "Cancel";
export const RECEIPT_ROW = "canonical Import receipt · parse · gates · register";
export const BYTES_ROW = "read-only · edits need a next draft";
export const LIFECYCLE_ROW = "DRAFT · no activation or publish here";
export const NEXT_REGISTERED = "Next: prepare the experiment → 04 Verify";
export const PREVIEW_LABEL = "Preview — not a QuantBT result";
export const CANCEL_RUN_NOTE = "cancel run · NOT_AVAILABLE · Run Progress only";
export const SWITCH_PROVIDER_NOTE = "admitted providers only · policy decided by admin";
export const ACTIONS_HEAD = "shortcuts · the agent also understands plain requests";

/* `source` view (S06:218) */
export const NO_EVIDENCE_YET = "no evidence yet";
export const ASSESSMENT_NONE = "none · nothing to assess yet";
export const ALLOWED = "DEPRIORITIZE · PAUSE · note-based, with a reason";
export const NOT_ALLOWED = "SUPPORTED_IN_SCOPE · CONTRADICTED_IN_SCOPE · they need evidence refs";
export const DEPRIORITIZE = "Deprioritize with a reason";
export const DEPRIORITIZE_TITLE = "POST /decisions · kind DEPRIORITIZE · reason required · nothing rejected";
export const STOP_HERE = "Stop research here";
export const STOP_HERE_TITLE = "POST /decisions · kind PAUSE · reason required · the draft stays";

/* decision cards (S06:220, :222) */
export const ACCEPT = "Accept decision";
export const REJECT = "Reject";
export const EXPORT_CAPSULE = "Export capsule";
export const EFFECTS_TITLE = "proposed effects · mark_hypothesis_rejected false · mutate_alpha_source false · start_new_runs false";

/* Actions popover (S06:224) */
export const PREPARED_IN_04 = "experiments are prepared in 04 Verify";
export const NO_NEW_QUESTION = "no new question";
export const RUN_FIRST = "run first · no published results to search against";
export const NO_OPEN_PLAN = "no open plan";
export const NEEDS_REGISTERED = "needs a registered version";
/**
 * S12-P4A (QF-06-15, DX proposal): the words say exactly what the handler does — a child draft of the exact parent (`drafts.create`);
 * no invariant is pinned by this row and no branch is opened (Branch is its own control). Was: "pins the invariants · opens an
 * unexecuted branch", which the handler never did.
 */
export const KEEP_TITLE = "creates a child draft from the exact parent · nothing executed · run bytes untouched · invariants are not pinned here · a branch is the Branch control";

/* `[SUY RA]` words of states the hi-fi does not draw. */
export const CREATE_CHILD = "Create child draft";
export const REGISTER_NO_VERSION = "Register draft";
export const DIFF_NOT_COMPUTED = "NOT_COMPUTED";
export const BRANCH_REASON = "tasks.control branch · NOT_AVAILABLE · use Create child draft";
export const MEMORY_OFF = "research memory is not enabled here · nothing is recorded";
export const NO_ALPHA_DECISION = "no alpha pinned · decisions belong to an alpha profile";
export const RELOAD_REVIEW = "Reload and review";
export const RELOAD_REVIEW_TITLE = "reads the profile again · decide on the new head · nothing is re-sent";
export const CONFLICT_BLOCK = "reload and review first · the profile moved since you read it";
export const CONFLICT_HEAD = "profile moved · not accepted · nothing overwritten";
export const KEEP_PROPOSAL = "Keep proposal";
export const NOTE_REASON_BLOCK = "write the reason first · a note-based decision needs one";
export const NOTE_RECORDED = "recorded PROPOSED · accept it on its card";
export const CAPSULE_TARGET = "target · workspace download";
export const CAPSULE_EGRESS = "provider egress · none";
export const CAPSULE_ACL = "ACL · each ref re-checked for you · unreadable or retracted refs are redacted and counted";
export const CORE_IDEA_ABSENT = "NOT_RECORDED · BR-84";
export const ANALYZE_REASON = "analysis.execute runs on 02 Write · not on this screen";
export const COMPARE_REASON = "compare reads two runs · 05 Read Results";
export const SAVE_LESSON_REASON = "Save lesson records on 05 Read Results";
/* S12-P4A (QF-06-16, DX proposal): each 06 composer row runs here or opens the focus where it runs, carrying the session. */
export const ANALYZE_OPENS = "opens 02 Write on this session · analysis.execute runs there · no alpha needed";
export const COUNTER_OPENS = "opens 02 Write on this session · market.find_episodes runs from a finished episode analysis there";
export const COMPARE_OPENS = "opens 05 Read on this session · Compare with baseline and Open in Compare read there";
export const BATCH_OPENS = "opens 04 Verify on this session · Run the rest sends one node per click there";
export const LESSON_OPENS = "opens 05 Read on this session · Save lesson records an observation with its refs there";
export const PROBE_TITLE = "experiments.prepare · a probe of the registered version · opens 04 Verify bound";
export const NO_SESSION_ROUTE = "no session yet · ask first";
/** S12-P4A (QF-06-03): an absent drafts.create row is not an offer. */
export const DRAFTS_NOT_OFFERED = "drafts.create is not offered in this session";
/** S12-P4A (QF-06-11): back to the newer page of capsules (the cursor stack; each page is the server's answer). */
export const CAPSULES_NEWER = "Newer capsules";
export const PREPARING = "preparing · one experiment per click";
// S7-A-F1 B5: the capsule flag's own sentence (`AI_NATIVE_REASON_FLAG_OFF` reads "AI Native is switched off" while AI Native is on).
export const CAPSULES_OFF = "capsules are not enabled here";
// end S7-A-F1

// S12-A3I (owner's A→Z demo 2026-11-03): why 06 Register is off when the check on the head bytes cannot register this draft.
/** The head's bytes are a registered version already (an unedited child of it): registering would only name that version again. */
export function registeredBytesReason(versionId: string): string {
  return `already registered · ${versionId} · these are its exact bytes · edit and save the child, check it, then register a new version`;
}
/** The check on these bytes belongs to another draft, and a registration names the draft its check belongs to. */
export function checkedElsewhereReason(draftId: string): string {
  return `checked on draft ${draftId} · that check registers ${draftId}, not this draft · edit and save this draft and check it, or register ${draftId} on 03 Refine`;
}
// end S12-A3I

export function registerLabel(version: string | null): string {
  return version ? `Register ${version}` : REGISTER_NO_VERSION;
}

export function prepareNextTitle(versionId: string): string {
  return `experiments.prepare via navigation.resolve · 04 Verify opens with ${versionId} bound · no re-pin`;
}

export function createNextTitle(versionId: string): string {
  return `POST /drafts · parent ${versionId} · opens a new workspace draft`;
}

/** `[SUY RA]` the child-draft title (spec 06 §5 row `Create child`). */
export function createChildTitle(parent: string, decisionId: string | null): string {
  return `drafts.create · parent ${parent} · exact revision · ${parent} stays read-only${decisionId ? ` · research context ${decisionId}` : ""}`;
}

export function testClaimTitle(versionId: string): string {
  return `experiments.prepare · opens 04 Verify with ${versionId} bound`;
}

/** S12-P4A (QF-06-15): `Send to full verification` opens New Run bound to the registered version (navigation.resolve · new_run); it submits nothing. */
export function fullVerificationTitle(versionId: string): string {
  return `navigation.resolve · new_run · opens New Run bound to ${versionId} · protocol reviewed by you · nothing submitted`;
}

export function exportTitle(alphaId: string): string {
  return `capsules.prepare_export · ${alphaId} · refs only · ACL, egress and redaction checked`;
}

export const digest16 = (digest: string | null | undefined): string => digestHead(digest, 16);

export function utcTime(at: number | null | undefined): string | null {
  return at === null || at === undefined ? null : `${iso(at).slice(11, 16)}Z`;
}

/* --------------------------------------------------------------- parent */

export interface SourceParent {
  kind: "REGISTERED_VERSION" | "PARENT_REVISION";
  id: string;
}

/** The exact parent a draft was opened from (its origin), never "the latest". */
export function parentOf(draft: Pick<AiNativeDraft, "origin"> | null): SourceParent | null {
  if (!draft) return null;
  if (draft.origin.kind === "REGISTERED_VERSION") return { kind: "REGISTERED_VERSION", id: draft.origin.alpha_version_id };
  if (draft.origin.kind === "PARENT_REVISION") return { kind: "PARENT_REVISION", id: draft.origin.parent_revision_id };
  return null;
}

/* ------------------------------------------------------- dock and dialog */

/** S7-A-F1 B4: every title starts with the exact value shown. */
export function dockNote(input: { registered: AiNativeRegistrationReceipt | null; dr: string | null; parent: string | null }): { text: string; title: string } {
  if (input.registered) {
    return { text: "registered bytes · edits need a next draft", title: `registered bytes · edits need a next draft · ${input.registered.alpha_version_id} read-only · Create next draft opens a new workspace draft` };
  }
  if (input.dr) {
    return { text: `edits go to ${input.dr}`, title: `edits go to ${input.dr} · ${input.parent ?? "the parent"} read-only` };
  }
  return { text: "no child draft yet · pick a parent", title: "no child draft yet · pick a parent · nothing to edit · the parent stays read-only" };
}

export function evidenceNotRequired(dr: string): string {
  return `not required · ${dr} has no run`;
}

export function registeredMessage(version: string, parent: string | null): string {
  return parent
    ? `Registered ${version} from the Import receipt. ${parent} and its run are unchanged; ${version} has no run yet. The next step is the experiment in 04.`
    : `Registered ${version} from the Import receipt. ${version} has no run yet. The next step is the experiment in 04.`;
}

export function registrationLine(receipt: AiNativeRegistrationReceipt): string {
  return `${receipt.alpha_version_id} · ${receipt.lifecycle_state} · canonical Import receipt`;
}

/* -------------------------------------------------------------- lineage */

export interface LineageNodeRow {
  key: string;
  kind: "REGISTERED_VERSION" | "WORKSPACE_DRAFT" | "RUN";
  id: string;
  /** The state chip, in words (never colour alone). */
  state: string;
  digest: string | null;
  /** Research edges leaving this node, `<relation> <target>`; the run line for a RUN node. */
  line: string;
  title: string;
  child: boolean;
}

const EDGE_WORD: Record<AiNativeResearchEdge["kind"], string> = {
  DERIVED_FROM_SOURCE: "derived_from_source",
  REGISTERED_AS: "registered_as",
  TESTED_BY_RUN: "tested_by_run",
  MOTIVATED_BY_DECISION: "motivated_by_decision",
  MOTIVATED_BY_OBSERVATION: "motivated_by_observation",
};

function nodeState(node: AiNativeResearchLineage["nodes"][number]): string {
  if (node.kind === "RUN") return "run";
  if (node.kind === "REGISTERED_VERSION") return "registered";
  return node.registration_state === "DRAFT" ? "registered draft" : "unregistered";
}

/**
 * The lineage nodes as rows: research edges only (DERIVED_FROM_SOURCE,
 * REGISTERED_AS, TESTED_BY_RUN, MOTIVATED_BY_*), each named by its kind; the
 * registry lifecycle never enters here. A run the child is not tested by
 * reads `not selected · not inherited` (VS-D).
 */
export function lineageRows(lineage: AiNativeResearchLineage, childDraftId: string | null, runtime: string | null): LineageNodeRow[] {
  const edgesFrom = (id: string) => lineage.research_edges.filter((edge) => edge.from.id === id);
  const childRuns = new Set(childDraftId ? edgesFrom(childDraftId).filter((edge) => edge.kind === "TESTED_BY_RUN").map((edge) => edge.to.id) : []);
  return lineage.nodes.map((node) => {
    const child = node.id === childDraftId;
    if (node.kind === "RUN") {
      const testers = lineage.research_edges.filter((edge) => edge.kind === "TESTED_BY_RUN" && edge.to.id === node.id).map((edge) => edge.from.id);
      const selected = childRuns.has(node.id);
      const line = `${testers.length > 0 ? `tested_by_run of ${testers.join(" · ")}` : "no tester linked"}${childDraftId && !selected ? " · not selected · not inherited" : ""}`;
      return { key: `${node.kind}:${node.id}`, kind: node.kind, id: runLabel(node.id, runtime), state: nodeState(node), digest: null, line, title: `${line} · a run stays with the source it tested`, child: false };
    }
    const edges = edgesFrom(node.id);
    const line = edges.length > 0 ? edges.map((edge) => `${EDGE_WORD[edge.kind]} ${edge.to.kind === "RUN" ? runLabel(edge.to.id, runtime) : edge.to.id}`).join(" · ") : "no research relation";
    const derived = edges.some((edge) => edge.kind === "DERIVED_FROM_SOURCE");
    const title = derived ? `${line} · ${LINEAGE_RELATION_TITLE}` : `${line} · ${nodeState(node)}${node.label ? ` · ${node.label}` : ""}`;
    return { key: `${node.kind}:${node.id}`, kind: node.kind, id: node.id, state: nodeState(node), digest: node.digest, line, title, child };
  });
}

export interface RegistryRow {
  key: string;
  text: string;
}

/**
 * The registry lifecycle, verbatim and apart (UXB-T072): the S2 lineage
 * receipt's versions with their `supersedes`, or its typed absence. Never a
 * research parent.
 */
export function registryRows(lineage: AiNativeResearchLineage): { rows: RegistryRow[]; head: string } {
  const lifecycle = lineage.registry_lifecycle;
  if ("absence" in lifecycle) return { rows: [], head: `registry lifecycle · ${lifecycle.absence} · ${lifecycle.detail}` };
  const body = lifecycle.body as { versions?: unknown };
  const versions = Array.isArray(body.versions) ? body.versions : [];
  const rows: RegistryRow[] = [];
  versions.forEach((item, index) => {
    if (!item || typeof item !== "object") return;
    const row = item as { alpha_version_id?: unknown; supersedes?: unknown };
    if (typeof row.alpha_version_id !== "string") return;
    const supersedes = typeof row.supersedes === "string" ? `registry supersedes ${row.supersedes}` : "registry supersedes nothing";
    rows.push({ key: `${row.alpha_version_id}-${index}`, text: `${row.alpha_version_id} · ${supersedes}` });
  });
  const receipt = lifecycle.receipt;
  return { rows, head: `registry lifecycle · ${receipt.operation_id} · read ${utcTime(receipt.read_at_utc_ms) ?? "time not published"} · separate from the research parent` };
}

/* ------------------------------------------------------------ decisions */

/**
 * The decision in focus (spec 06 §2): the one 05 handed over when this
 * profile holds it, else the newest PROPOSED (not retracted), else the newest
 * ACCEPTED; `entryMissing` when the handed id is not in this profile.
 */
export function focusDecision(profile: AiNativeAlphaProfile | null, entryId: string | null): { decision: AiNativeDecision | null; entryMissing: boolean } {
  if (!profile) return { decision: null, entryMissing: false };
  const entry = entryId ? profile.decisions.find((item) => item.record_id === entryId) ?? null : null;
  if (entry) return { decision: entry, entryMissing: false };
  const proposed = profile.decisions.find((item) => item.state === "PROPOSED" && !item.retracted) ?? null;
  const accepted = profile.decisions.find((item) => item.state === "ACCEPTED") ?? null;
  return { decision: proposed ?? accepted, entryMissing: entryId !== null };
}

export function assessmentsOf(decision: AiNativeDecision, profile: AiNativeAlphaProfile | null): AiNativeAssessment[] {
  if (!profile) return [];
  return decision.assessment_ids.map((id) => profile.assessments.find((item) => item.record_id === id)).filter((item): item is AiNativeAssessment => item !== undefined);
}

function observationsOf(assessments: readonly AiNativeAssessment[], profile: AiNativeAlphaProfile | null): AiNativeObservation[] {
  if (!profile) return [];
  const ids = [...new Set(assessments.flatMap((item) => item.observation_ids))];
  return ids.map((id) => profile.observations.find((item) => item.record_id === id)).filter((item): item is AiNativeObservation => item !== undefined);
}

export interface CardRow {
  k: string;
  v: string;
  absent: boolean;
  /** Starts with the value. */
  title: string;
}

function row(k: string, v: string, absent = false, more?: string): CardRow {
  return { k, v, absent, title: more ? `${v} · ${more}` : v };
}

/** `expected revision <prv>` or the typed absence of a profile with no accepted decision yet. */
export function expectedRevisionText(revision: string | null): string {
  return revision ? `expected revision ${revision}` : "expected revision NONE · no accepted decision yet";
}

/** The rows of a decision card (S06:220): kind, proposal, observation, assessment, rivals, effects, supersedes, profile. */
export function decisionRows(decision: AiNativeDecision, profile: AiNativeAlphaProfile | null, runtime: string | null): CardRow[] {
  const assessments = assessmentsOf(decision, profile);
  const observations = observationsOf(assessments, profile);
  const rows: CardRow[] = [row("kind", decision.decision), row("proposal", decision.rationale, false, "rationale as recorded")];
  rows.push(
    observations.length > 0
      ? row(
          "observation",
          observations
            .map((item) => `${item.record_id} · ${item.run_id ? runLabel(item.run_id, runtime) : "no run cited"} · ${item.value ? c06Text(item.value) : "no value · assertion only"}`)
            .join(" | "),
          false,
          "observations the assessment cites",
        )
      : row("observation", "none cited", true, "no observation behind this decision"),
  );
  rows.push(
    assessments.length > 0
      ? row("assessment", assessments.map((item) => `${item.record_id} · ${item.evidence_status} · review ${item.review_status}`).join(" | "), false, "accepting never changes it")
      : decision.assessment_ids.length > 0
        ? row("assessment", `${decision.assessment_ids.join(" · ")} · not on this profile page`, true)
        : row("assessment", ASSESSMENT_NONE, true),
  );
  const rivals = assessments.flatMap((item) => item.rivals);
  rows.push(rivals.length > 0 ? row("rivals", `${rivals.join(" · ")} · none rejected`, false, "a decision never rejects a rival") : row("rivals", "no rival named", true));
  if (decision.proposed_effects !== undefined) {
    const constants =
      decision.proposed_effects.update_research_priority &&
      !decision.proposed_effects.mark_hypothesis_rejected &&
      !decision.proposed_effects.mutate_alpha_source &&
      !decision.proposed_effects.start_new_runs;
    rows.push(row("effects", constants ? NO_EFFECTS : "effects not the C07 constants · read the record", !constants, EFFECTS_TITLE));
  }
  if (decision.would_supersede_decision_id !== undefined) {
    rows.push(
      decision.would_supersede_decision_id
        ? row("supersedes", `${decision.would_supersede_decision_id} · on accept`, false, "decision supersession · history kept · not registry supersedes")
        : row("supersedes", "nothing · no accepted decision yet", true),
    );
  }
  if (decision.state === "PROPOSED") rows.push(row("profile", expectedRevisionText(profile?.profile_revision ?? null), false, "the accept is checked against this revision"));
  if (decision.rejected) rows.push(row("rejected", `${decision.rejected.reason ?? "no reason given"} · ${decision.rejected.actor_user_id}`, false, "rejected proposal · nothing about the assessment changed"));
  return rows;
}

function hypothesisOf(decision: AiNativeDecision, profile: AiNativeAlphaProfile | null): { id: string; status: string } | null {
  const first = assessmentsOf(decision, profile)[0];
  return first ? { id: first.record_id, status: first.evidence_status } : null;
}

/** The Accept title (S06:220 / :222 patterns with the server's ids). */
export function acceptTitle(decision: AiNativeDecision, profile: AiNativeAlphaProfile | null): string {
  const revision = profile?.profile_revision ?? "NONE";
  if (decision.would_supersede_decision_id) {
    return `decisions.accept · against profile revision ${revision} · records ${decision.record_id} with you as actor · ${decision.would_supersede_decision_id} stays in history as superseded · assessments unchanged`;
  }
  const hy = hypothesisOf(decision, profile);
  return hy
    ? `decisions.accept · against profile revision ${revision} · records you as actor · ${hy.id} stays ${hy.status}`
    : `decisions.accept · against profile revision ${revision} · records you as actor · no assessment changes`;
}

export function rejectTitle(decision: AiNativeDecision, profile: AiNativeAlphaProfile | null): string {
  if (decision.would_supersede_decision_id) return `rejects this proposal only · ${decision.would_supersede_decision_id} stays as it is`;
  const hy = hypothesisOf(decision, profile);
  return `rejects this proposal only · nothing about ${hy ? hy.id : "the hypothesis"} is recorded`;
}

/**
 * `[SUY RA]` the accepted state (S06:257, not drawn): actor, new profile
 * revision, the superseded decision kept with its reason, the assessment
 * unchanged; a DEPRIORITIZE / PAUSE says the hypothesis is not rejected.
 */
export function acceptedRows(input: {
  decision: AiNativeDecision;
  profileRevision: string;
  /** From the accept receipt; undefined when the accepted state is read from the profile (no receipt in this view): the row is left out. */
  superseded: string | null | undefined;
  profile: AiNativeAlphaProfile | null;
  actor: string;
}): CardRow[] {
  const { decision } = input;
  const by = decision.accepted_by;
  const rows: CardRow[] = [
    row("state", "ACCEPTED", false, "the server's receipt"),
    row("actor", by ? `${by.actor_user_id === input.actor ? "you" : by.actor_user_id} · ${by.source}` : "actor not published", by === null),
    row("profile", `revision ${input.profileRevision} · ${decision.record_id} appended`),
  ];
  if (input.superseded !== undefined) {
    rows.push(
      input.superseded
        ? row("superseded", `${input.superseded} · SUPERSEDED · kept in history · reason: ${decision.record_id} accepted at ${input.profileRevision}`)
        : row("superseded", "nothing · no decision was accepted before", true),
    );
  }
  const assessments = assessmentsOf(decision, input.profile);
  rows.push(
    assessments.length > 0
      ? row("assessment", `${assessments.map((item) => `${item.record_id} · ${item.evidence_status}`).join(" | ")} · unchanged`, false, "a decision changes direction only")
      : row("assessment", "none · nothing assessed · unchanged", true),
  );
  if (decision.decision === "DEPRIORITIZE" || decision.decision === "PAUSE") {
    rows.push(row("hypothesis", `unchanged · ${decision.decision} is not a rejection`, false, "mark_hypothesis_rejected false"));
  }
  return rows;
}

export function acceptReceiptLine(decision: AiNativeDecision, profileRevision: string): string {
  return `decision ${decision.record_id} · ${decision.decision} · ACCEPTED · profile revision ${profileRevision} · assessments unchanged`;
}

export function rejectReceiptLine(decision: AiNativeDecision): string {
  return `decision ${decision.record_id} · REJECTED · this proposal only · nothing about the hypothesis is recorded`;
}

/* --------------------------------------------------------------- capsule */

export interface CapsuleSelection {
  record_ids: string[];
  run_ids: string[];
  decisions: number;
}

/** The refs a capsule names: the profile's non-retracted records (≤ 32) and the runs its observations cite (≤ 9). Ids only. */
export function capsuleSelection(profile: AiNativeAlphaProfile | null): CapsuleSelection {
  if (!profile) return { record_ids: [], run_ids: [], decisions: 0 };
  const live = <T extends { record_id: string; retracted?: unknown }>(items: readonly T[]) => items.filter((item) => !item.retracted).map((item) => item.record_id);
  const decisions = live(profile.decisions);
  const record_ids = [...decisions, ...live(profile.assessments), ...live(profile.observations)].slice(0, 32);
  const runs = [...new Set(profile.observations.filter((item) => !item.retracted && item.run_id).map((item) => item.run_id as string))].slice(0, 9);
  return { record_ids, run_ids: runs, decisions: decisions.length };
}

export function capsuleRefsLine(selection: CapsuleSelection): string {
  return `refs only · ${selection.record_ids.length} records · ${selection.run_ids.length} runs · decisions included · nothing copied`;
}

/** `<cap> · <n> refs redacted · provider egress NONE · actor you` (S06:222 pattern; D-9 no egress receipt id). */
export function capsuleReceiptLine(receipt: AiNativeCapsuleExportReceipt, actor: string): string {
  return `${receipt.capsule_id} · ${receipt.redacted_count} refs redacted · provider egress ${receipt.egress.provider_egress} · actor ${receipt.actor_user_id === actor ? "you" : receipt.actor_user_id}`;
}

/* --------------------------------------------------------------- context */

/** STRENGTH observations with their owner (D-10): `assertion · protect · user|agent`. */
export function strengthLines(profile: AiNativeAlphaProfile | null): string[] {
  if (!profile) return [];
  const ids = profile.strengths ?? profile.observations.filter((item) => item.role === "STRENGTH").map((item) => item.record_id);
  return ids
    .map((id) => profile.observations.find((item) => item.record_id === id))
    .filter((item): item is AiNativeObservation => item !== undefined && !item.retracted)
    .map((item) => `${item.assertion} · protect · ${item.author.source === "USER" ? "user" : "agent"}`);
}

/** An inherited unit: `carried from <parent>` (06-A04, UXB-T076); never "untouched" (D-11). */
export function inheritedText(unit: AiNativeExposureUnit, runtime: string | null): string {
  const from = unit.inherited_from?.alpha_version_id ?? unit.inherited_from?.draft_id ?? unit.inherited_from?.alpha_id ?? "a parent source";
  const lane = unit.lane === "CURRENT_SOURCE" ? "current-source" : unit.lane === "HISTORICAL" ? "historical" : "lane not scoped";
  return `${runLabel(unit.run_id, runtime)} · ${lane} · ${unit.rows} rows · ${unit.policy} · holdout · ${unit.holdout} · carried from ${from} · per evaluation unit`;
}

/** `[SUY RA]` the Context `context` row from the compaction page (ids and counts only). */
export function compactionLine(page: AiNativeCompactionPage): { text: string; absent: boolean } {
  if (page.items.length === 0) return { text: "no turns compacted yet", absent: true };
  const newest = page.items[0];
  const policy = page.items.some((item) => item.exposure_closure.policy === "EXPOSURE_REQUIRES_REVIEW" || item.exposure_closure.truncated) ? "EXPOSURE_REQUIRES_REVIEW" : newest.exposure_closure.policy;
  return {
    text: `${newest.covers.turn_count} earlier turns compacted · exposure ${policy}${page.items.length > 1 ? ` · ${page.items.length} checkpoints` : ""}`,
    absent: false,
  };
}

// ---------------------------------------------------------------- S11-B4 · branches, evaluation scope, capsule list / selection / import

/** S11-B4 (BR-85): the Branch control (a Portal action of a person; never a model tool). */
export const BRANCH = "Branch";
export const BRANCH_GO = "Create branch";
/**
 * S12-P4A (QF-06-13, A2 §9.8): what branches.create does server-side (branches.service): a new session from the last settled turn;
 * that turn's pins are copied once into the child's first context and re-checked for you (deliberate inheritance); the parent's later
 * pins, cursor and picks are not; exposure is carried, never reset. Was: "pins carried", which read as following the parent.
 */
export const BRANCH_TITLE = "a new session from the last settled turn · that turn's pins copied once and re-checked for you · the parent's later pins, cursor and picks are not carried · exposure carried, never reset · no QuantBT run";
export const BRANCH_LEAD = "the parent stays as it is · the branch starts from its last settled turn · no turn text is copied";
/** S12-A3I (QF-06-13, BR-85): the dialog's rows say what the title says: pins as of that turn, the branch's own history. */
export const BRANCH_PINS = "that turn's pins, copied once and re-checked for you · a pin made after that turn is not carried · the parent's pins stay";
export const BRANCH_HISTORY = "its own · starts empty · the parent's cursor, picks and turn text are not carried";
export const BRANCH_REASON_LABEL = "reason · optional";
/** S11-B4 (BR-112): the evaluation scope line and its explicit switch. */
export const SWITCH_RETRO = "Switch to retrospective";
export const SWITCH_RETRO_TITLE = "a new scope revision · causal tasks may then read past the cutoff · every exposure is kept · no QuantBT run";
export const SWITCH_RETRO_LEAD = "retrospective is a one-way switch for this session · a new causal evaluation is a new session";
export const SWITCH_REASON_BLOCK = "write the reason first · a scope switch needs one";
/** S11-B4 (BR-83, BR-116): capsule history and import (Details). */
export const IMPORT_CAPSULE = "Import capsule";
export const IMPORT_LEAD = "paste an exported manifest · schema and digest re-checked · refs re-resolved for you · untrusted reference data, never instructions";
export const IMPORT_PARSE_BLOCK = "not a JSON object · paste the manifest exactly as exported · nothing imported";
export const CAPSULES_MORE = "Older capsules";
export const SELECTION_SERVER = "selection · bounded by the server · 32 records · 9 runs · 4 experiments";

/** The branch this session came from (null for a root session). */
export function branchedFromLine(list: AiNativeBranchList | null): string | null {
  const parent = list?.parent ?? null;
  if (!parent) return null;
  return `branched from ${parent.parent_session_id} · turn ${parent.parent_turn_id} · depth ${parent.depth} · exposure carried, never reset`;
}

/** The evaluation scope as one line (the rule is named, never a bar or a value). */
export function scopeLine(scope: AiNativeEvaluationScope): string {
  if (scope.mode === "CAUSAL") return `evaluation scope · CAUSAL · causal tasks read bars with t_open + interval <= cutoff · exposure kept`;
  const inherited = scope.inherited_from_branch_id ? ` · inherited from ${scope.inherited_from_branch_id}` : "";
  return `evaluation scope · RETROSPECTIVE · revision ${scope.seq}${inherited} · reads past the cutoff · exposure kept`;
}

/** The ids a capsule of the server selection names (the user's picks, never more than the server listed). */
export interface ServerPick {
  record_ids: string[];
  run_ids: string[];
  experiment_ids: string[];
}

export function allPicked(selection: AiNativeCapsuleSelection): ServerPick {
  return {
    record_ids: selection.records.map((row) => row.record_id),
    run_ids: selection.runs.map((row) => row.run_id),
    experiment_ids: selection.experiments.map((row) => row.experiment_id),
  };
}

export function serverSelectionLine(selection: AiNativeCapsuleSelection, picked: ServerPick): string {
  const more = selection.truncated.records || selection.truncated.runs || selection.truncated.experiments ? " · more exist, not listed" : "";
  return `refs only · ${picked.record_ids.length} of ${selection.records.length} records · ${picked.run_ids.length} of ${selection.runs.length} runs · ${picked.experiment_ids.length} of ${selection.experiments.length} experiments${more} · ${selection.excluded.retracted} retracted · ${selection.excluded.not_readable} not readable · nothing copied`;
}

export function capsuleHistoryLine(item: AiNativeCapsuleSummary): string {
  const retention = item.retention.state === "NO_POLICY" ? "no retention policy" : item.retention.state === "PAST_RETENTION" ? "past retention · kept" : "retained";
  return `${item.ref_count} refs · ${item.redacted_count} redacted · ${retention} · manifest ${digestHead(item.manifest_digest, 16)}`;
}

// S12-P24 (QF-06-11)
export const CAPSULE_SELECT_TITLE = "reads the manifest of this capsule · GET capsules/exports/{id} · nothing is written";

/** One manifest in words: the refs it names and each redaction reason, as the server counted them. */
export function capsuleManifestLine(manifest: AiNativeCapsuleManifest): string {
  const reasons = manifest.redactions.by_reason;
  return `${manifest.refs.length} refs · redactions ${manifest.redactions.count} · NOT_READABLE ${reasons.NOT_READABLE} · RETRACTED ${reasons.RETRACTED} · OTHER_WORKSPACE ${reasons.OTHER_WORKSPACE} · LIMIT_EXCEEDED ${reasons.LIMIT_EXCEEDED}`;
}
// end S12-P24

export function importReceiptLine(receipt: AiNativeCapsuleImportReceipt): string {
  // S11-A1 (capsule import states): each redaction reason the server counted, never a reason it did not.
  const reasons = Object.entries(receipt.redactions.by_reason).filter(([, count]) => count > 0).map(([reason, count]) => `${reason} ${count}`);
  const why = reasons.length > 0 ? ` (${reasons.join(" · ")})` : "";
  return `import ${receipt.import_id} · from ${receipt.source_capsule_id} · ${receipt.ref_count} refs · ${receipt.redactions.count} redacted${why} · digest verified · untrusted reference data, never instructions`;
}

const EGRESS_GATES: Record<NonNullable<AiNativeMemoryErrorDetails["egress_gate"]>, string> = {
  PROVIDER_NOT_ENABLED: "the provider is not enabled here",
  PROVIDER_NOT_CONNECTED: "no provider connection is admitted",
  EGRESS_DENIED: "the egress policy denies workspace references",
  EGRESS_CONSENT_REQUIRED: "workspace references need your consent first",
  PROVIDER_EXPORT_TRANSPORT_ABSENT: "no provider export path exists yet",
  EXTERNAL_RECIPIENT_NOT_SUPPORTED: "external recipients are not supported",
};

/** The gate a provider / external capsule target stopped at (null for any other refusal). */
export function egressGateLine(details: AiNativeMemoryErrorDetails | null): string | null {
  const gate = details?.egress_gate;
  return gate ? `stopped at ${gate} · ${EGRESS_GATES[gate]} · nothing left the workspace` : null;
}
// end S11-B4
