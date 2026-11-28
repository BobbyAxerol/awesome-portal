/**
 * AI Native Loop — 02 Write indicator, Path A reads and selectors (S4-A1;
 * spec 02 §3 Path A, §4, §5, §8.4, §9; S4_COMMON DX-111…DX-122, DX-127).
 *
 * Reads: the session's draft (the snapshot `draft` axis, else the draft a
 * create receipt named), its head revision (exact bytes + plot binding), the
 * proposal the snapshot `proposal` axis names (with its candidate text), the
 * draft's TARGET previews (list with `current_preview_id` and
 * `running_preview_id`) and the previews the chart draws, and the picker
 * (`GET authoring/sources`). Every key starts with `["ai-native", actor,
 * workspace]` (HF-V1-14); every read revalidates with its ETag.
 *
 * Poll (BR-40 extended by BR-53: no SSE for previews): a preview whose status
 * is QUEUED or RUNNING, and the preview list while it names a running
 * preview, are read again 1 s → 2 s → 4 s → 5 s while the answer does not
 * change, and not at all once terminal.
 *
 * Selectors: one function, `pathAView`, turns the snapshot axes (`proposal`,
 * `draft`, `preview`) and the reads into every word the header chip, the CTA,
 * the proposal card, the dock status and the legend print (RV45-01), so they
 * can never disagree. Copy is verbatim from spec 02 §8.4 where the spec has
 * a string; anything else is marked `[SUY RA]` in the report.
 *
 * What this module never does: write, mark a proposal applied or a checkpoint
 * created before the server's receipt says so (`dr_0002` exists only from the
 * apply receipt), make an older preview current, compute or round a value,
 * or turn a missing value into `0`.
 */

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { NOT_MODIFIED, newClientKey, type Fresh } from "../api/aiNativeClient";
import { toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal"; // S12-P29A (F47) · S12-P30A: the type
import { draftsApi, draftsDetails } from "../api/draftsClient";
import { aiNativeKeys } from "../api/queryKeys";
import type {
  AiNativeAuthoringSources,
  AiNativeDraft,
  AiNativeDraftAxis,
  AiNativeDraftColdEntry, // S11-B1
  AiNativeDraftContractParameter, // S11-B1
  AiNativeDraftParameterDeclaration, // S11-B1
  AiNativeDraftRevision,
  AiNativeDraftRevisionContract, // S11-B1
  AiNativeDraftRevisionHeader, // S11-B1
  AiNativeMarketBinding,
  AiNativePlotBinding,
  AiNativePreview,
  AiNativeRegisteredSource, // A3 U-R3
  AiNativePreviewAxis,
  AiNativePreviewListPage,
  AiNativePreviewPins, // S11-B1
  AiNativePreviewPinValue,
  AiNativeProposalAxis,
  AiNativeProposalDetail,
  ActionAffordance,
} from "../api/types";
import type { SourceSaveOutcome } from "../screens/SourceEditor";
import type { ActivityRow, ChipTone } from "./axes";
import type { DisabledKind } from "./disabledReason"; // S12-P30A
import { AWAITING_CONFIRMATION, reasonText } from "./axes";
import type { Polled } from "./useAnalysis";
import { pollDelay } from "./writeIndicator";

/**
 * The template 01 and 02 offer (`packages/contracts/ai-native/templates/index.json`). A3-C (F10a): 1.1.0, sized by weight 1 on the
 * imported route (2 000 USD); 1.0.0 (fixed 1 000, refused for margin on every bar) stays in the catalog for drafts that pin it.
 */
export const TEMPLATE_ID = "sma-regime-example@1.1.0"; // S12-P24: here so 01 and 02 name one template

/* ------------------------------------------------- spec 02 §8.4 verbatim */

export const APPLY_LABEL = "Apply change";
export const APPLY_REASON_APPLIED = "applied · next: check in 03";
export const APPLY_REASON_ANSWER = "answer pending";
export const APPLY_REASON_NONE = "nothing to apply · analysis only";
export const APPLY_REASON_RESTORED = "restored · nothing to apply";
export const STALE_TEXT = "source edited while proposal pending · re-check required";
export const UPDATE_ASK = "Ask never edits · switch to Build";
export const UPDATE_NO_SOURCE = "no source · nothing bound to redraw";
/** S12-P30A (walk-through #9): the one no-source word per dock tool, so 02 and 03 say the same thing (hi-fi 02 and 03 titles). */
export const DOCK_NO_SOURCE = { check: "no source · nothing to check", update: UPDATE_NO_SOURCE, review: "no source · no changes" } as const;
export const DOCK_DRAFT_READING = "reading the draft…";
export const DOCK_SESSION_WAIT = "session not read yet";

/**
 * S12-P30A: why the dock cannot yet say whether there is a source, or null when it can. "No source" is
 * only true once the session is read and names no draft: a known draft still reading or refused, and a
 * session whose snapshot has no answer, keep their own state.
 */
export function dockSourceWait(input: { draftId: string | null; draftHeld: boolean; sessionId: string | null; snapshotHeld: boolean; draftRefusal: Pick<AiNativeRefusal, "state" | "message"> | null }): { reason: string; kind: DisabledKind } | null {
  if (input.draftId !== null) {
    if (input.draftHeld) return null;
    if (input.draftRefusal === null) return { reason: DOCK_DRAFT_READING, kind: "PRECONDITION" };
    const { state, message } = input.draftRefusal;
    return { reason: message, kind: state === "denied" ? "NOT_PERMITTED" : state === "unavailable" || state === "failed-retryable" ? "UPSTREAM" : "PRECONDITION" };
  }
  return input.sessionId !== null && !input.snapshotHeld ? { reason: DOCK_SESSION_WAIT, kind: "PRECONDITION" } : null;
}
// S12-P4A (NOTES §7 "absent affordance must not mean enabled"): a write the snapshot does not offer is disabled with these words (kind NOT_ENABLED).
export const NOT_OFFERED = {
  apply: "proposal.apply not offered in this session",
  reject: "proposal.reject not offered in this session",
  restore: "draft.restore not offered in this session",
  save: "drafts.save_revision not offered in this session",
  create: "drafts.create not offered here",
  preview: "preview.request not offered in this session",
  register: "alpha.register_draft not offered in this session",
} as const;
export const CARD_TITLE = "Source change";
export const GATES_ROW = "not run · Check in 03";
export const REVIEW_DIFF_TITLE = "show the diff hunks in Source";
export const INPUTS_HEAD = "Inputs · from parameter_space";
export const EXAMPLE_PINS = "example pins · not tuned";
export const PLOTS_HEAD = "binding is workspace metadata · source file unchanged";
export const HELPER_NOT_COMPUTED = "NOT_COMPUTED · helper plots need a reviewed helper binding (BR-51)";
export const PREVIEW_LABEL = "Preview — not a QuantBT result";
export const TARGET_PANE = "signal_notional — target preview";
export const CONSOLE_GATES = "gates · NOT_RUN";
export const READ_ONLY_BANNER = "read-only · registered bytes · edits open a child draft";
export const WORKSPACE_DRAFT = "workspace draft";
export const NEXT_APPLY = "Next: apply the change → 03 Refine";
export const NEXT_CHECK = "Next: check the candidate → 03 Refine";
export const NEXT_RESTORED = (dr: string) => `Next: build again, or check ${dr} → 03 Refine`;
export const NEXT_ANSWER = "Next: answer, then apply → 03 Refine";

export function applyTitle(pp: string, dr: string): string {
  return `proposal.apply · ${pp} on base ${dr} · one checkpoint for source and plot refs · not registered`;
}
export function cardApplyTitle(pp: string, dr: string): string {
  return `proposal.apply · ${pp} on base ${dr} · checkpoint kept for undo`;
}
export function updateTitle(dr: string, supersedes: string | null): string {
  return supersedes
    ? `preview.request · ${dr} on the current binding · a newer request supersedes ${supersedes} · never applies source`
    : `preview.request · ${dr} on the current binding · never applies source`;
}
export function rejectTitle(dr: string): string {
  return `keeps ${dr} unchanged`;
}
export function proposalRowTitle(dr: string): string {
  return `proposal id and payload digest · applies only while ${dr} is the head (CAS)`;
}

/* ------------------------------------------------------------- digests */

/** `sha256:` + the first `n` hex characters + `…` (mono chips; the full digest stays in the title). */
/**
 * S12-P7 (DX-334): registered bytes lock the draft that registered them (the server's DX-118 lock). A head's registration is read by digest,
 * so an unedited child of a registered version reads as registered under that very version; it is the child, stays editable and registers
 * its own version once its bytes change.
 */
export function lockedByRegistration(
  registration: { state: string; alpha_version_id: string | null; locked?: boolean } | null | undefined,
  origin: AiNativeDraft["origin"] | null | undefined,
): boolean {
  if (registration?.state !== "DRAFT") return false;
  // S12-P9 (DX-338): the server says which draft registered the bytes (`locked`); origin is only the fallback for an older producer.
  if (typeof registration.locked === "boolean") return registration.locked;
  return !(origin?.kind === "REGISTERED_VERSION" && origin.alpha_version_id === registration.alpha_version_id);
}

// S12-P9 (DX-338, recheck MEDIUM-2)
/** The draft when its registration is its own (the registering draft), else null: what 02 may probe or verify. */
export function registeredDraftOf<T extends Pick<AiNativeDraft, "registration" | "origin">>(draft: T | null | undefined): T | null {
  return draft && lockedByRegistration(draft.registration, draft.origin) ? draft : null;
}
// end S12-P9

export function digestHead(digest: string | null | undefined, n = 8): string {
  if (!digest) return "digest not published";
  const hex = digest.startsWith("sha256:") ? digest.slice(7) : digest;
  return `sha256:${hex.slice(0, n)}…`;
}

/* ------------------------------------------------------------------ keys */

/** Every Path A read under `["ai-native", actor, workspace, "drafts", …]`. */
export const draftKeys = {
  root: (actor: string, workspace: string) => [...aiNativeKeys.scope(actor, workspace), "drafts"] as const,
  draft: (actor: string, workspace: string, draftId: string) => [...draftKeys.root(actor, workspace), "draft", draftId] as const,
  revision: (actor: string, workspace: string, draftId: string, revisionId: string) =>
    [...draftKeys.root(actor, workspace), "revision", draftId, revisionId] as const,
  proposal: (actor: string, workspace: string, proposalId: string) => [...draftKeys.root(actor, workspace), "proposal", proposalId] as const,
  previews: (actor: string, workspace: string, draftId: string) => [...draftKeys.root(actor, workspace), "previews", draftId] as const,
  preview: (actor: string, workspace: string, previewId: string) => [...draftKeys.root(actor, workspace), "preview", previewId] as const,
  sources: (actor: string, workspace: string) => [...draftKeys.root(actor, workspace), "sources"] as const,
  // S11-B1
  contract: (actor: string, workspace: string, draftId: string, revisionId: string) =>
    [...draftKeys.root(actor, workspace), "contract", draftId, revisionId] as const,
  coldEntry: (actor: string, workspace: string) => [...draftKeys.root(actor, workspace), "cold-entry"] as const,
  // end S11-B1
};

/* ------------------------------------------------------------- reads */

interface ReadOptions<T> {
  refetchInterval?: (data: Polled<T> | undefined) => number | false;
  same?: (held: T, next: T) => boolean;
}

function readQuery<T>(
  client: QueryClient,
  key: readonly unknown[],
  enabled: boolean,
  read: (etag: string | null, signal: AbortSignal) => Promise<Fresh<T>>,
  options: ReadOptions<T> = {},
) {
  return {
    queryKey: key,
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: options.refetchInterval
      ? (query: { state: { data: Polled<T> | undefined } }) => options.refetchInterval?.(query.state.data) ?? false
      : undefined,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Polled<T>> => {
      const held = client.getQueryData<Polled<T>>(key);
      const answer = await read(held?.etag ?? null, signal);
      if (answer !== NOT_MODIFIED) {
        const same = held !== undefined && options.same !== undefined && options.same(held.body, answer.body);
        return { ...answer, unchanged: same && held ? held.unchanged + 1 : 0 };
      }
      if (held) return { ...held, unchanged: held.unchanged + 1 };
      const again = await read(null, signal);
      if (again === NOT_MODIFIED) throw new Error("The read answered 304 with no copy held.");
      return { ...again, unchanged: 0 };
    },
  };
}

function useRead<T>(key: readonly unknown[], enabled: boolean, read: (etag: string | null, signal: AbortSignal) => Promise<Fresh<T>>, options: ReadOptions<T> = {}) {
  const client = useQueryClient();
  return useQuery(readQuery(client, key, enabled, read, options));
}

const ACTIVE_PREVIEW = new Set(["QUEUED", "RUNNING"]);

/** Poll a preview while its attempt is QUEUED or RUNNING; never after a terminal status. */
export function previewActive(preview: Pick<AiNativePreview, "status"> | null | undefined): boolean {
  return preview !== null && preview !== undefined && ACTIVE_PREVIEW.has(preview.status);
}

export function useDraft(actor: string, workspace: string, draftId: string | null) {
  return useRead<AiNativeDraft>(draftKeys.draft(actor, workspace, draftId ?? "@none"), draftId !== null, (etag, signal) =>
    draftsApi.get(draftId as string, { etag, signal }),
  );
}

/** One immutable revision (exact bytes): read once per id. */
export function useRevision(actor: string, workspace: string, draftId: string | null, revisionId: string | null) {
  return useRead<AiNativeDraftRevision>(
    draftKeys.revision(actor, workspace, draftId ?? "@none", revisionId ?? "@none"),
    draftId !== null && revisionId !== null,
    (etag, signal) => draftsApi.revision(draftId as string, revisionId as string, { etag, signal }),
  );
}

export function useProposal(actor: string, workspace: string, proposalId: string | null) {
  return useRead<AiNativeProposalDetail>(draftKeys.proposal(actor, workspace, proposalId ?? "@none"), proposalId !== null, (etag, signal) =>
    draftsApi.proposal(proposalId as string, { etag, signal }),
  );
}

export function usePreviewList(actor: string, workspace: string, draftId: string | null) {
  return useRead<AiNativePreviewListPage>(
    draftKeys.previews(actor, workspace, draftId ?? "@none"),
    draftId !== null,
    (etag, signal) => draftsApi.previews(draftId as string, { mode: "TARGET", etag, signal }),
    {
      refetchInterval: (data) => (data && data.body.running_preview_id !== null ? pollDelay(data.unchanged) : false),
      same: (held, next) => held.etag === next.etag,
    },
  );
}

export function usePreview(actor: string, workspace: string, previewId: string | null) {
  return useRead<AiNativePreview>(draftKeys.preview(actor, workspace, previewId ?? "@none"), previewId !== null, (etag, signal) => draftsApi.preview(previewId as string, { etag, signal }), {
    refetchInterval: (data) => (data && previewActive(data.body) ? pollDelay(data.unchanged) : false),
    same: (held, next) => held.etag === next.etag,
  });
}

export function useAuthoringSources(actor: string, workspace: string, enabled: boolean) {
  return useRead<AiNativeAuthoringSources>(draftKeys.sources(actor, workspace), enabled, (etag, signal) => draftsApi.sources({ etag, signal }));
}

/** S12-P29 (R3): the same route under its `alpha_id` filter: one alpha's versions, whatever page of the workspace's list they sit on. */
export function useAlphaSources(actor: string, workspace: string, alphaId: string | null, enabled: boolean) {
  return useRead<AiNativeAuthoringSources>([...draftKeys.sources(actor, workspace), alphaId ?? "@none"], enabled && alphaId !== null, (etag, signal) => draftsApi.sources({ alphaId, etag, signal }));
}

/** A3 U-R3 (BR-11): the registered bytes of one version for the read-only editor (null id = not asked). */
export function useRegisteredSource(actor: string, workspace: string, version: { alphaId: string; alphaVersionId: string } | null) {
  return useRead<AiNativeRegisteredSource>([...draftKeys.sources(actor, workspace), "registered-source", version?.alphaVersionId ?? "@none"], version !== null,
    (etag, signal) => draftsApi.registeredSource(version!.alphaVersionId, version!.alphaId, { etag, signal }));
}

// S12-P29A (F47)
/** The registered section across the pages read so far, in the server's order; the rest of the body stays the first page's. */
export function mergeRegisteredPages(first: AiNativeAuthoringSources, later: readonly AiNativeAuthoringSources[]): AiNativeAuthoringSources {
  if (later.length === 0) return first;
  const pages = [first];
  for (const page of later) {
    // A foreign page cannot contribute rows or advance this workspace's cursor.
    if (page.workspace_id !== first.workspace_id) break;
    pages.push(page);
  }
  return { ...first, registered: { ...pages[pages.length - 1].registered, entries: pages.flatMap((page) => page.registered.entries) } };
}

/**
 * The registered versions past the first page. The first page stays the shared `authoring/sources` read; each later
 * page is one read of the server's `registered_cursor` on one click, appended in the server's order. A page that is
 * refused, or whose section answers UNAVAILABLE, adds nothing and keeps the cursor, so the next click asks for that
 * page again. A first page that changed starts over: its cursor no longer leads to the pages held.
 */
export function useRegisteredPages(first: AiNativeAuthoringSources | null, alphaId: string | null = null /* S12-P29: a cursor binds the filter it was issued for */) {
  // Object identity fences A → B → A too. ETags bind actor/query, but a later
  // page legitimately has a different ETag: compare only the first-page scope.
  const scope = useMemo(() => ({ workspace: first?.workspace_id ?? null, etag: first?.etag ?? null, alphaId }), [first?.workspace_id, first?.etag, alphaId]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [held, setHeld] = useState<{ scope: typeof scope; pages: AiNativeAuthoringSources[]; pending: boolean; refusal: string | null } | null>(null);
  const flight = useRef<{ scope: typeof scope; controller: AbortController } | null>(null);
  useEffect(() => () => {
    if (flight.current?.scope === scope) {
      const obsolete = flight.current;
      flight.current = null;
      obsolete.controller.abort();
    }
  }, [scope]);
  const pages = useMemo(() => (held?.scope === scope ? held.pages : []), [held, scope]);
  const sources = useMemo(() => (first === null ? null : mergeRegisteredPages(first, pages)), [first, pages]);
  const cursor = sources?.registered.next_cursor ?? null;
  const next = useCallback(async () => {
    if (first === null || cursor === null || currentScope.current !== scope || flight.current !== null) return;
    const controller = new AbortController();
    const request = { scope, controller };
    flight.current = request;
    const ownsFlight = () => currentScope.current === scope && flight.current === request && !controller.signal.aborted;
    setHeld({ scope, pages, pending: true, refusal: null });
    try {
      const answer = await draftsApi.sources({ registeredCursor: cursor, alphaId, signal: controller.signal });
      if (!ownsFlight()) return;
      if (answer === NOT_MODIFIED) {
        setHeld({ scope, pages, pending: true, refusal: "next page not read · response 304 without a held copy" });
        return;
      }
      if (answer.body.workspace_id !== scope.workspace) {
        setHeld({ scope, pages, pending: true, refusal: "next page not read · response workspace mismatch" });
        return;
      }
      const { registered } = answer.body;
      if (registered.availability !== "AVAILABLE") {
        setHeld({ scope, pages, pending: true, refusal: ["next page not read", registered.absence?.code ?? "UNAVAILABLE", registered.absence?.native_code].filter(Boolean).join(" · ") });
        return;
      }
      setHeld({ scope, pages: [...pages, answer.body], pending: true, refusal: null });
    } catch (error) {
      if (!ownsFlight()) return;
      const refused = toAiNativeRefusal(error);
      setHeld({ scope, pages, pending: true, refusal: `next page not read · ${refused.code ?? "no code"} · ${refused.message}` });
    } finally {
      // A fetch may ignore abort. Its finalizer must not free a newer request.
      if (ownsFlight()) {
        flight.current = null;
        setHeld((value) => value?.scope === scope ? { ...value, pending: false } : value);
      }
    }
  }, [alphaId, cursor, first, pages, scope]);
  return { sources, pageCount: pages.length + 1, pending: held?.scope === scope && held.pending, refusal: held?.scope === scope ? held.refusal : null, next, scope };
}
// end S12-P29A

// S11-B1
/** BR-60: the static `ALPHA_CONTRACT` read of one revision (declarations, value sources, required pins, spans); revalidated with its ETag. */
export function useRevisionContract(actor: string, workspace: string, draftId: string | null, revisionId: string | null) {
  return useRead<AiNativeDraftRevisionContract>(
    draftKeys.contract(actor, workspace, draftId ?? "@none", revisionId ?? "@none"),
    draftId !== null && revisionId !== null,
    (etag, signal) => draftsApi.contract(draftId as string, revisionId as string, { etag, signal }),
  );
}

/** The contract read of a revision the screen has not drawn yet (a fresh apply / restore receipt), through the same cache entry. */
export async function fetchRevisionContract(client: QueryClient, actor: string, workspace: string, draftId: string, revisionId: string): Promise<AiNativeDraftRevisionContract | null> {
  const key = draftKeys.contract(actor, workspace, draftId, revisionId);
  const held = await client.fetchQuery(readQuery(client, key, true, (etag, signal) => draftsApi.contract(draftId, revisionId, { etag, signal })));
  return contractOf(held.body);
}

/** BR-49: screen 02 without a session reads its cold-entry affordances (Import source, New draft) from the server. */
export function useColdEntry(actor: string, workspace: string, enabled: boolean) {
  return useRead<AiNativeDraftColdEntry>(draftKeys.coldEntry(actor, workspace), enabled, (etag, signal) => draftsApi.coldEntry({ etag, signal }));
}

/** A contract read only when the body is one (an answer of another shape is "not read", never a guess). */
export function contractOf(body: unknown): AiNativeDraftRevisionContract | null {
  return body !== null && typeof body === "object" && (body as { schema_version?: unknown }).schema_version === "ai_native.draft_revision_contract.v1"
    ? (body as AiNativeDraftRevisionContract)
    : null;
}

/** A cold-entry read only when the body is one. */
export function coldEntryOf(body: unknown): AiNativeDraftColdEntry | null {
  return body !== null && typeof body === "object" && (body as { schema_version?: unknown }).schema_version === "ai_native.draft_cold_entry.v1"
    ? (body as AiNativeDraftColdEntry)
    : null;
}
// end S11-B1

/* ------------------------------------------------- one key per click intent */

/**
 * One idempotency key per click intent (DX-116): the same intent (same
 * action, same target, same expected head) reuses its key on a retry, so a
 * network failure followed by a second click yields one effect and the
 * stored receipt. `settle` forgets the key once the server answered.
 */
export function useIntentKeys() {
  const keys = useRef(new Map<string, string>());
  return useMemo(
    () => ({
      keyFor(intent: string): string {
        let key = keys.current.get(intent);
        if (key === undefined) {
          key = newClientKey();
          keys.current.set(intent, key);
        }
        return key;
      },
      settle(intent: string): void {
        keys.current.delete(intent);
      },
    }),
    [],
  );
}

/** A refusal is final (settle the key) unless it may be the same request failing in transit. */
export function isTransit(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  return status === undefined || status === 0 || status >= 500;
}

/** Map a `drafts.save_revision` failure onto the editor's outcome: a CAS conflict keeps the buffer and names the head. */
export function saveOutcomeOf(error: unknown, message: string): SourceSaveOutcome {
  const code = (error as { code?: string | null } | null)?.code ?? null;
  if (code === "DRAFT_HEAD_CONFLICT") {
    const details = draftsDetails(error);
    return {
      kind: "CONFLICT",
      currentHeadRevisionId: details?.current_head_revision_id ?? null,
      currentHeadSeq: details?.current_head_seq ?? null,
      currentHeadDigest: details?.current_head_digest ?? null,
    };
  }
  return { kind: "REFUSED", code, message };
}

/* ------------------------------------------------------------- previews */

export interface PreviewFacts {
  currentId: string | null;
  runningId: string | null;
  /** The preview the chart keeps: the current one, else the newest SUCCEEDED / PARTIAL one that was not superseded. */
  lastGoodId: string | null;
  /** Older requests that were superseded (their late responses never became current). */
  droppedIds: string[];
  /** The newest TARGET preview of the draft (any status). */
  newestId: string | null;
}

export function previewFacts(list: AiNativePreviewListPage | null): PreviewFacts {
  if (list === null) return { currentId: null, runningId: null, lastGoodId: null, droppedIds: [], newestId: null };
  const items = [...list.items].filter((item) => item.mode === "TARGET").sort((a, b) => b.request_seq - a.request_seq);
  const good = items.find((item) => item.status === "SUCCEEDED" || item.status === "PARTIAL");
  const lastGoodId = list.current_preview_id ?? good?.preview_id ?? null;
  const last = items.find((item) => item.preview_id === lastGoodId);
  const droppedIds = items.filter((item) => item.status === "SUPERSEDED" && (last === undefined || item.request_seq < last.request_seq)).map((item) => item.preview_id);
  return { currentId: list.current_preview_id, runningId: list.running_preview_id, lastGoodId, droppedIds, newestId: items[0]?.preview_id ?? null };
}

/** The revision or proposal a preview ran on (`dr_…` / `pp_…`). */
export function previewTargetRef(preview: Pick<AiNativePreview, "spec">): string {
  const target = preview.spec.target;
  return target.kind === "PROPOSAL" ? target.proposal_id : target.revision_id;
}

/** One pin value as published: integer or string verbatim, a decimal as its string. Never re-rendered. */
export function pinText(value: AiNativePreviewPinValue): string {
  return typeof value === "object" ? value.decimal : String(value);
}

/** `pins fast 12 · slow 48 · …` in the server's key order. */
export function pinsText(pins: Readonly<Record<string, AiNativePreviewPinValue>> | null): string {
  if (pins === null) return "pins not read";
  const entries = Object.entries(pins);
  return entries.length === 0 ? "no pins" : `pins ${entries.map(([name, value]) => `${name} ${pinText(value)}`).join(" · ")}`;
}

/** The contract's version, only when the contract was read from these exact bytes. */
export function versionOf(preview: AiNativePreview | null, digest: string | null): string | null {
  if (preview === null || digest === null || preview.source_digest !== digest || preview.contract === null) return null;
  const version = preview.contract.version;
  return typeof version === "string" ? version : null;
}

export interface InputRow {
  name: string;
  kind: string;
  range: string;
  pin: string | null;
}

/** Inputs from the preview contract's `parameter_space`, verbatim (`5–20 step 1`, `value 1000`); null when no contract was read. */
export function inputRows(preview: AiNativePreview | null): InputRow[] | null {
  const space = preview?.contract?.parameter_space;
  if (preview === null || space === null || typeof space !== "object" || Array.isArray(space)) return null;
  return Object.entries(space as Record<string, Record<string, unknown>>).map(([name, entry]) => {
    const kind = typeof entry?.kind === "string" ? entry.kind : "kind not published";
    const has = (key: string) => entry?.[key] !== undefined && entry?.[key] !== null;
    const range =
      has("low") && has("high")
        ? `${String(entry.low)}–${String(entry.high)}${has("step") ? ` step ${String(entry.step)}` : ""}`
        : has("value")
          ? `value ${String(entry.value)}`
          : "range not published";
    const pin = preview.spec.pins[name];
    return { name, kind, range, pin: pin === undefined ? null : pinText(pin) };
  });
}

/** Plot binding rows (DX-117): every field verbatim, the presentation apart. */
export function bindingRows(binding: AiNativePlotBinding | null): string[] {
  if (binding === null) return [];
  return binding.layers.map(
    (layer) => `${layer.layer_id} · pane ${layer.pane} · ${layer.call_site} · ${layer.output_field} · ${layer.unit} · ${layer.timestamp_rule} · ${layer.alignment} · step`,
  );
}

/* ------------------------------------------------------------- the view */

export type ProposalWord = "PROPOSED" | "STALE" | "APPLIED" | "REJECTED" | "SUPERSEDED";

export interface ButtonState {
  enabled: boolean;
  reason: string | null;
  title: string;
}

export interface PathAInput {
  axes: { proposal: AiNativeProposalAxis | null; draft?: AiNativeDraftAxis; preview?: AiNativePreviewAxis } | null;
  mode: string | null;
  draft: AiNativeDraft | null;
  proposal: AiNativeProposalDetail | null;
  previews: PreviewFacts;
  /** Previews the screen read (current / running / last good), by id. */
  previewDocs: ReadonlyMap<string, AiNativePreview>;
  interactionPending: boolean;
  applying: boolean;
  applyAffordance: ActionAffordance | null;
  previewAffordance: ActionAffordance | null;
  marketPinned: boolean;
  /** S11-B1 (BR-60): why the head's declared pins cannot be sent (a required range pin with no value); null = sendable or not read. */
  pinsBlocked?: string | null;
}

export interface PathAView {
  hasDraft: boolean;
  headId: string | null;
  headEmpty: boolean;
  registered: boolean;
  /** The head is a RESTORE checkpoint: the revision it copied. */
  restoredFrom: string | null;
  proposalWord: ProposalWord | null;
  proposalTone: ChipTone;
  apply: ButtonState;
  update: ButtonState;
  dockStatus: string;
  nextLine: string | null;
  /** Set when a proposal is open on a base that is no longer the head. */
  stale: boolean;
}

const WORD_TONE: Record<ProposalWord, ChipTone> = { PROPOSED: "gold", STALE: "red", APPLIED: "green", REJECTED: "grey", SUPERSEDED: "grey" };

function proposalWordOf(axis: AiNativeProposalAxis | null, proposal: AiNativeProposalDetail | null): ProposalWord | null {
  const state = axis?.state ?? (proposal ? (proposal.derived_stale && proposal.state === "PROPOSED" ? "STALE" : proposal.state) : null);
  if (state === null) return null;
  return state === "ACCEPTED" ? "APPLIED" : state;
}

/**
 * The one Path A selector (RV45-01): header CTA, card status, dock status,
 * `Update chart` and the Next line from the snapshot axes and the reads.
 */
export function pathAView(input: PathAInput): PathAView {
  const head = input.draft?.head ?? null;
  const headId = input.axes?.draft?.head_revision_id ?? head?.revision_id ?? null;
  const registered = lockedByRegistration(input.axes?.draft?.registration ?? input.draft?.registration, input.draft?.origin); // S12-P7 (DX-334)
  const headEmpty = head !== null && head.byte_length === 0;
  const restoredFrom = head !== null && head.kind === "RESTORE" ? head.restored_from_revision_id : null;
  const word = proposalWordOf(input.axes?.proposal ?? null, input.proposal);
  const proposal = input.proposal;
  const pp = proposal?.proposal_id ?? input.axes?.proposal?.proposal_id ?? null;
  const base = proposal?.base_revision_id ?? null;

  /* Header CTA `Apply change` (spec 02 §5). */
  let apply: ButtonState;
  const title = pp && base ? applyTitle(pp, base) : "proposal.apply · one checkpoint for source and plot refs · not registered";
  if (word === "APPLIED" && restoredFrom !== null) apply = { enabled: false, reason: APPLY_REASON_RESTORED, title };
  else if (word === "APPLIED") apply = { enabled: false, reason: APPLY_REASON_APPLIED, title };
  else if (input.interactionPending && word === "PROPOSED") apply = { enabled: false, reason: APPLY_REASON_ANSWER, title };
  else if (word === "STALE") apply = { enabled: false, reason: STALE_TEXT, title };
  else if (word === "PROPOSED" && pp && base) {
    const affordance = input.applyAffordance;
    const blocked = affordance === null ? NOT_OFFERED.apply : !affordance.enabled ? reasonText(affordance.reason_code) : null; // S12-P4A: absent is not enabled
    apply = blocked ? { enabled: false, reason: blocked, title } : { enabled: !input.applying, reason: null, title };
  } else if (restoredFrom !== null) apply = { enabled: false, reason: APPLY_REASON_RESTORED, title };
  else apply = { enabled: false, reason: APPLY_REASON_NONE, title };

  /* Dock `Update chart` (spec 02 §5; title kept, chart-shell chrome). */
  const facts = input.previews;
  const current = facts.currentId ? input.previewDocs.get(facts.currentId) ?? null : null;
  const supersedes = facts.runningId ?? facts.currentId;
  let update: ButtonState;
  if (input.draft === null || headEmpty || headId === null) update = { enabled: false, reason: UPDATE_NO_SOURCE, title: UPDATE_NO_SOURCE };
  else if (input.mode === "ASK") update = { enabled: false, reason: UPDATE_ASK, title: UPDATE_ASK };
  else if (facts.runningId === null && current !== null && current.spec.target.kind === "PROPOSAL") {
    const reason = `chart already shows ${current.preview_id} · Apply change writes the source`;
    update = { enabled: false, reason, title: reason };
  } else if (facts.runningId === null && current !== null && previewTargetRef(current) === headId) {
    const reason = `chart already shows ${headId}`;
    update = { enabled: false, reason, title: reason };
  } else if (!input.marketPinned) {
    const reason = reasonText("AI_NATIVE_REASON_NO_MARKET_BINDING");
    update = { enabled: false, reason, title: reason };
  } else if (input.pinsBlocked && facts.runningId === null) {
    update = { enabled: false, reason: input.pinsBlocked, title: input.pinsBlocked }; // S11-B1 (BR-60)
  } else {
    const affordance = input.previewAffordance;
    const blocked =
      affordance === null
        ? NOT_OFFERED.preview // S12-P4A: absent is not enabled
        : !affordance.enabled && facts.runningId === null
          ? affordance.reason_detail ?? reasonText(affordance.reason_code)
          : null;
    update = blocked ? { enabled: false, reason: blocked, title: blocked } : { enabled: true, reason: null, title: updateTitle(headId, supersedes) };
  }

  /* Dock status (spec 02 §8.4 Dock). */
  let dockStatus: string;
  if (input.draft === null || headId === null) dockStatus = "source UNBOUND · no draft";
  else if (word === "PROPOSED" && pp && base) dockStatus = `${pp} · base ${base} · proposed`;
  else if (word === "STALE" && pp && base) dockStatus = `${pp} · base ${base} · stale · head ${headId}`;
  else if (word === "APPLIED" && base && proposal?.resulting_revision_id) {
    dockStatus = `${base} → ${proposal.resulting_revision_id} · ${input.applying ? "pending" : "applied"}${restoredFrom !== null ? ` · restored as ${headId}` : ""}`;
  } else if (registered) dockStatus = `${headId} · registered bytes · read-only`;
  else dockStatus = `${headId} · ${WORKSPACE_DRAFT}`;

  let nextLine: string | null = null;
  if (input.draft !== null) {
    if (word === "PROPOSED") nextLine = input.interactionPending ? NEXT_ANSWER : NEXT_APPLY;
    else if (restoredFrom !== null && headId) nextLine = NEXT_RESTORED(headId);
    else if (word === "APPLIED") nextLine = NEXT_CHECK;
  }

  return {
    hasDraft: input.draft !== null,
    headId,
    headEmpty,
    registered,
    restoredFrom,
    proposalWord: word,
    proposalTone: word ? WORD_TONE[word] : "plain",
    apply,
    update,
    dockStatus,
    nextLine,
    stale: word === "STALE",
  };
}

/** The identity line of a draft (spec 02 §8.4): `<alpha> · <dr> · <version> · workspace draft · [<pp>] · [restored] · <data> · <pins> · example pins · not tuned`. */
export function draftIdentity(input: {
  draft: AiNativeDraft;
  headId: string;
  version: string | null;
  proposalId: string | null;
  restored: boolean;
  binding: AiNativeMarketBinding | null;
  pins: Readonly<Record<string, AiNativePreviewPinValue>> | null;
}): { head: string; rest: string } {
  const data = input.binding
    ? `${input.binding.source_kind === "FIXTURE" ? input.binding.snapshot.ref : input.binding.venue ?? input.binding.dataset_id ?? "source not published"} · ${input.binding.symbol} ${input.binding.timeframe}`
    : "data UNBOUND";
  const parts = [
    input.headId,
    input.version ?? "version not read",
    WORKSPACE_DRAFT,
    ...(input.proposalId ? [input.proposalId] : []),
    ...(input.restored ? ["restored"] : []),
    data,
    pinsText(input.pins),
    EXAMPLE_PINS,
  ];
  return { head: input.draft.alpha_id ?? "unnamed draft", rest: `· ${parts.join(" · ")}` };
}

/* --------------------------------------------------- Activity / Console */

const PREVIEW_ROW: Record<string, { label: string; tone: ChipTone }> = {
  QUEUED: { label: "computing preview", tone: "teal" },
  RUNNING: { label: "computing preview", tone: "teal" },
  SUCCEEDED: { label: "preview ready", tone: "green" },
  PARTIAL: { label: "preview ready", tone: "gold" },
  FAILED: { label: "preview failed", tone: "red" },
  TIMED_OUT: { label: "preview failed", tone: "red" },
  CANCELLED: { label: "preview cancelled", tone: "plain" },
  SUPERSEDED: { label: "computing preview", tone: "plain" },
};

/** Activity rows from the Path A reads, each at its own server time (never a transition the reads do not carry). */
export function pathAActivityRows(input: {
  draft: AiNativeDraft | null;
  proposal: AiNativeProposalDetail | null;
  previews: AiNativePreviewListPage | null;
  facts: PreviewFacts;
}): ActivityRow[] {
  const rows: ActivityRow[] = [];
  const { proposal } = input;
  if (proposal) {
    rows.push({
      sequence: proposal.created_at_utc_ms,
      type: "draft.proposal",
      atUtcMs: proposal.created_at_utc_ms,
      label: proposal.state === "PROPOSED" ? (proposal.derived_stale ? "waiting for input" : AWAITING_CONFIRMATION) : "composing proposal", // S12-A3I (A3 §13.2)
      tone: proposal.state === "PROPOSED" ? "gold" : "plain",
      detail: proposal.state === "PROPOSED" ? `${APPLY_LABEL} · ${proposal.proposal_id}` : `${CARD_TITLE} · ${proposal.proposal_id} on base ${proposal.base_revision_id}`,
      title: `proposal ${proposal.proposal_id} · ${proposal.state}${proposal.derived_stale ? " · STALE" : ""}`,
    });
  }
  const head = input.draft?.head ?? null;
  if (head && head.kind === "APPLY" && head.proposal_id) {
    rows.push({
      sequence: head.created_at_utc_ms,
      type: "draft.apply",
      atUtcMs: head.created_at_utc_ms,
      label: "approved",
      tone: "teal",
      detail: `${APPLY_LABEL} · ${head.proposal_id} · checkpoint ${head.revision_id}`,
      title: `revision ${head.revision_id} · APPLY`,
    });
  }
  if (head && head.kind === "RESTORE") {
    rows.push({
      sequence: head.created_at_utc_ms,
      type: "draft.restore",
      atUtcMs: head.created_at_utc_ms,
      label: "approved",
      tone: "teal",
      detail: `Undo · draft.restore · checkpoint ${head.revision_id}`,
      title: `revision ${head.revision_id} · RESTORE of ${head.restored_from_revision_id ?? "revision not named"}`,
    });
  }
  const items = [...(input.previews?.items ?? [])].filter((item) => item.mode === "TARGET").sort((a, b) => a.request_seq - b.request_seq);
  for (const item of items) {
    const words = PREVIEW_ROW[item.status] ?? { label: "computing preview", tone: "plain" as ChipTone };
    const ref = item.target.kind === "PROPOSAL" ? item.target.proposal_id : item.target.revision_id;
    const tail = item.reused_from_preview_id ? " · preview reused" : item.preview_id === input.facts.currentId ? " · current" : item.status === "SUPERSEDED" ? " · superseded" : "";
    rows.push({
      sequence: item.created_at_utc_ms,
      type: "preview.status",
      atUtcMs: item.created_at_utc_ms,
      label: words.label,
      tone: words.tone,
      detail: `${item.preview_id} · ${ref}${tail}`,
      title: `preview ${item.preview_id} · ${item.status} · ${PREVIEW_LABEL}`,
    });
  }
  return rows.sort((a, b) => (a.atUtcMs ?? 0) - (b.atUtcMs ?? 0));
}

/** Console rows (spec 02 §8.4 Dock Console), from the preview list and the previews read. */
export function consoleRows(input: {
  previews: AiNativePreviewListPage | null;
  facts: PreviewFacts;
  docs: ReadonlyMap<string, AiNativePreview>;
  binding: AiNativeMarketBinding | null;
}): string[] {
  const rows: string[] = [];
  const items = [...(input.previews?.items ?? [])].filter((item) => item.mode === "TARGET").sort((a, b) => a.request_seq - b.request_seq);
  const barsWord = input.binding?.source_kind === "FIXTURE" ? "fixture" : input.binding?.source_kind === "VENUE" ? "venue" : "bound";
  for (const item of items) {
    const ref = item.target.kind === "PROPOSAL" ? item.target.proposal_id : item.target.revision_id;
    if (item.reused_from_preview_id) {
      const from = items.find((other) => other.preview_id === item.reused_from_preview_id);
      const fromRef = from ? (from.target.kind === "PROPOSAL" ? from.target.proposal_id : from.target.revision_id) : item.reused_from_preview_id;
      rows.push(`preview · ${ref} · same digest as ${fromRef} · reused`);
      continue;
    }
    if (item.status === "QUEUED" || item.status === "RUNNING") {
      rows.push(
        input.facts.lastGoodId && input.facts.lastGoodId !== item.preview_id
          ? `preview · ${item.preview_id} · ${ref} · running · last good ${input.facts.lastGoodId} kept`
          : `preview · ${item.preview_id} · ${ref} · ${item.status}`,
      );
      continue;
    }
    if (item.status === "SUCCEEDED" || item.status === "PARTIAL") {
      const doc = input.docs.get(item.preview_id);
      const candidate = doc?.series.find((series) => series.role === "CANDIDATE");
      const count = candidate ? candidate.points_page.rows_count ?? candidate.points_page.points.length : null;
      const dropped = item.preview_id === input.facts.lastGoodId && input.facts.droppedIds.length > 0 ? ` · ${input.facts.droppedIds.join(", ")} response dropped` : "";
      const proposalTail = item.target.kind === "PROPOSAL" ? " · proposal digest" : "";
      rows.push(`preview · ${item.preview_id}${proposalTail} · ${ref} · ${barsWord} ${count === null ? "bars" : `${count} bars`} · ${item.status === "PARTIAL" ? "partial" : "ok"}${dropped}`);
      continue;
    }
    if (item.status === "SUPERSEDED") {
      rows.push(`preview · ${item.preview_id} · ${ref} · SUPERSEDED · never current`);
      continue;
    }
    const doc = input.docs.get(item.preview_id);
    rows.push(`preview · ${item.preview_id} · ${ref} · ${item.status}${doc?.failure ? ` · ${doc.failure.code}` : ""}`);
  }
  return rows;
}

/* ------------------------------------------------------------- S4-A1 F-05a */

const GOOD_PREVIEW = new Set(["SUCCEEDED", "PARTIAL"]);

/**
 * PV8 F-05a #1: the list and the preview document move at different times.
 * The list may already name a preview current while the cached document is
 * still RUNNING (or not read yet). The freshest fact wins per field: the
 * list decides which preview is current, the document decides whether it
 * can be drawn. Until the document of the list's current preview reads
 * SUCCEEDED / PARTIAL, it counts as running and the chart keeps the last
 * preview it drew (never STALE for the head's own preview); `refetchId`
 * names the document to read again at once.
 */
export function reconcilePreviews(
  raw: PreviewFacts,
  docs: ReadonlyMap<string, Pick<AiNativePreview, "preview_id" | "status">>,
  lastDrawnId: string | null,
): { facts: PreviewFacts; shownId: string | null; refetchId: string | null } {
  const good = (id: string | null) => {
    const doc = id ? docs.get(id) : undefined;
    return doc !== undefined && GOOD_PREVIEW.has(doc.status) ? doc : null;
  };
  const listed = raw.lastGoodId;
  const doc = listed ? docs.get(listed) : undefined;
  const behind = listed !== null && (doc === undefined || !GOOD_PREVIEW.has(doc.status));
  const shown = good(listed) ?? (lastDrawnId !== null && lastDrawnId !== listed ? good(lastDrawnId) : null);
  const runningId = raw.runningId ?? (behind ? listed : null);
  return {
    facts: { ...raw, runningId, lastGoodId: shown?.preview_id ?? null },
    shownId: shown?.preview_id ?? null,
    refetchId: behind && doc !== undefined ? listed : null,
  };
}

/**
 * PV8 F-05a #6a: the header chip reads the proposal axis first (spec 02 §8.4 `awaiting approval` while PROPOSED; S12-A3I, A3 §13.2:
 * `awaiting confirmation`, since Apply confirms a source change and runs nothing; "approval" is the compute approval of 04).
 */
export function proposalChip(word: ProposalWord | null, proposalId: string | null): { label: string; tone: ChipTone; title: string } | null {
  if (word === "PROPOSED") return { label: AWAITING_CONFIRMATION, tone: "gold", title: `proposal axis · ${proposalId ?? "proposal"} · PROPOSED · your confirmation · Apply change or Reject · runs nothing · not a compute approval` };
  if (word === "STALE") return { label: "waiting for input", tone: "gold", title: `proposal axis · ${proposalId ?? "proposal"} · STALE · regenerate on the head` };
  return null;
}

/** One subject the live region may announce: a preview transition or a write receipt (PV8 F-05a #3). */
export interface LiveSubject {
  key: string;
  text: string;
  /** What a change is measured on (F-06 #3): a preview's own status, never its role or current-ness; a receipt's text. */
  state: string;
  /** Said when first seen (a receipt, an active preview); a terminal preview first seen on load is history. */
  news: boolean;
}

/** Preview transitions in the server's words: `preview <pv> · <ref> · RUNNING`, `… · current`, `… · FAILED · <reason>`. */
export function previewLiveSubjects(
  list: AiNativePreviewListPage | null,
  facts: PreviewFacts,
  docs: ReadonlyMap<string, AiNativePreview>,
): LiveSubject[] {
  const items = [...(list?.items ?? [])].filter((item) => item.mode === "TARGET").sort((a, b) => a.request_seq - b.request_seq);
  return items.map((item) => {
    const ref = item.target.kind === "PROPOSAL" ? item.target.proposal_id : item.target.revision_id;
    const head = `preview ${item.preview_id} · ${ref}`;
    const key = `preview:${item.preview_id}`;
    const doc = docs.get(item.preview_id);
    if (item.preview_id === facts.runningId) {
      /* The list may already say SUCCEEDED while the document is behind: until it is drawable it is still running here. */
      const status = doc && ACTIVE_PREVIEW.has(doc.status) ? doc.status : item.status === "QUEUED" ? "QUEUED" : "RUNNING";
      return { key, text: `${head} · ${status}`, state: status, news: true };
    }
    if (item.status === "FAILED" || item.status === "TIMED_OUT" || item.status === "CANCELLED") {
      const reason = doc?.terminal_reason ?? doc?.failure?.code ?? "reason not published";
      return { key, text: `${head} · ${item.status} · ${reason}`, state: item.status, news: false };
    }
    const current = item.preview_id === facts.lastGoodId && item.preview_id === facts.currentId;
    return { key, text: `${head} · ${current ? "current" : item.status}`, state: item.status, news: false };
  });
}

/** What changed since the last look, each change said once; a subject is said again only when its `state` changes. `seen` is updated in place. */
export function liveChanges(seen: Map<string, string>, subjects: readonly LiveSubject[]): string[] {
  const lines: string[] = [];
  for (const subject of subjects) {
    const before = seen.get(subject.key);
    if (before === undefined ? subject.news : before !== subject.state) lines.push(subject.text);
    seen.set(subject.key, subject.state);
  }
  return lines;
}

/* end S4-A1 F-05a */

/* ------------------------------------------------------- S11-B1 · BR-59 / BR-60 */

/** BR-59: why a revision header names no declared version; the label itself is printed `declared <label>`, never as a registered version. */
export const VERSION_NOT_READ = "version not read";
export const VERSION_TITLE = "ALPHA_CONTRACT version as this draft declares it · static parse, never executed · not a registered version";

/** The identity word of a revision's version (BR-59): `declared 1.0.0`, or why there is none. An older header without the field reads "not read". */
export function declaredVersionText(head: Pick<AiNativeDraftRevisionHeader, "version_label" | "contract_parse"> | null | undefined): string {
  if (!head || head.version_label === undefined || head.contract_parse === undefined) return VERSION_NOT_READ;
  if (head.version_label !== null) return `declared ${head.version_label}`;
  const parse = head.contract_parse;
  if (parse.state === "NOT_PARSED") return VERSION_NOT_READ;
  if (parse.state === "NO_CONTRACT") return "no ALPHA_CONTRACT · version not declared";
  if (parse.state === "PARSE_FAILED") return `contract not parsed · ${parse.reason_code ?? "reason not published"}`;
  return "version not declared";
}

// S12-P7 (DX-335, walk-through #10)
/**
 * The words of one workspace-draft picker row, so two rows can be told
 * apart: the alpha (or `unnamed draft`), the declared version, when the head
 * was written (exact UTC) and whether its bytes are registered. Ids are kept
 * apart (`draftPickIds`), mono and secondary.
 */
export function draftPickHead(draft: Pick<AiNativeDraft, "alpha_id" | "head" | "registration" | "origin">): string {
  const registered = lockedByRegistration(draft.registration, draft.origin) ? "registered DRAFT · read-only" : "workspace draft"; // S12-P9 (DX-337): an unedited child stays editable
  return `${draft.alpha_id ?? "unnamed draft"} · ${declaredVersionText(draft.head)} · head ${new Date(draft.head.created_at_utc_ms).toISOString()} · ${registered}`;
}

/** `dft_… · dr_… · av_…` of one picker row (the registered version only when the registration names it). */
export function draftPickIds(draft: Pick<AiNativeDraft, "draft_id" | "head" | "registration">): string {
  return [draft.draft_id, draft.head.revision_id, draft.registration.alpha_version_id].filter((part): part is string => typeof part === "string").join(" · ");
}
// end S12-P7

/** One declaration as published (`int_range 5–20 step 1`, `fixed 1000`, `categorical a | b`); a decimal is its string. */
export function declarationText(declaration: AiNativeDraftParameterDeclaration): string {
  const scalar = (value: unknown): string =>
    value !== null && typeof value === "object" && "decimal" in (value as object) ? String((value as { decimal: string }).decimal) : value === null ? "None" : String(value);
  switch (declaration.kind) {
    case "fixed":
      return `fixed ${scalar(declaration.value)}`;
    case "int_range":
    case "float_range":
      return `${declaration.kind} ${declaration.low}–${declaration.high} step ${declaration.step}`;
    case "categorical":
      return `categorical ${declaration.values.map(scalar).join(" | ")}`;
  }
}

/** A declared fixed value as a pin, when the pin vocabulary can carry it (integer, string or decimal); a bool / None cannot. */
function fixedPin(parameter: AiNativeDraftContractParameter): AiNativePreviewPinValue | null {
  const value = parameter.fixed?.value;
  if (typeof value === "number" || typeof value === "string") return value;
  if (value !== null && typeof value === "object" && "decimal" in value) return { decimal: value.decimal };
  return null;
}

export interface PreviewPinsPlan {
  /** The pins to send; null when a required pin has no value (nothing is sent). */
  pins: AiNativePreviewPins | null;
  /** Declared names with no fixed value, no user selection on these bytes and no pin the chart carries. */
  missing: string[];
  /** Why the plan cannot be sent, verbatim on `Update chart`. */
  reason: string | null;
  /** Where each sent pin came from. */
  sources: Record<string, "FIXED" | "USER_SELECTED" | "CARRIED">;
}

/**
 * BR-60: the pins a preview of one revision carries, from its contract read.
 * A fixed parameter sends its declared value; any other parameter sends the
 * user's selection on these bytes, else the pin the chart already carries
 * (the server checks it against the declaration again). An agent suggestion
 * is never sent as the user's, and a range never gets an invented default:
 * a declared name with no value blocks the request with its reason. When the
 * contract is not read or does not parse, the carried pins go as before and
 * the server's loader stays the authority.
 */
export function previewPinsPlan(contract: AiNativeDraftRevisionContract | null, carried: Readonly<AiNativePreviewPins> | null): PreviewPinsPlan {
  if (contract === null || contract.parse.state !== "PARSED" || contract.declaration?.state !== "VALID") {
    return { pins: { ...(carried ?? {}) }, missing: [], reason: null, sources: Object.fromEntries(Object.keys(carried ?? {}).map((name) => [name, "CARRIED" as const])) };
  }
  const pins: AiNativePreviewPins = {};
  const sources: PreviewPinsPlan["sources"] = {};
  const missing: string[] = [];
  for (const name of contract.required_pins) {
    const parameter = contract.parameters.find((item) => item.name === name);
    if (parameter === undefined) {
      missing.push(name);
      continue;
    }
    if (parameter.role === "FIXED") {
      const value = fixedPin(parameter);
      if (value === null) missing.push(name);
      else {
        pins[name] = value;
        sources[name] = "FIXED";
      }
      continue;
    }
    const chosen = parameter.user_selected?.value ?? null;
    const held = carried?.[name] ?? null;
    if (chosen !== null) {
      pins[name] = chosen;
      sources[name] = "USER_SELECTED";
    } else if (held !== null) {
      pins[name] = held;
      sources[name] = "CARRIED";
    } else missing.push(name);
  }
  if (missing.length > 0) {
    return { pins: null, missing, reason: `pins required · ${missing.join(", ")} · no value selected · a range gets no invented default`, sources };
  }
  return { pins, missing, reason: null, sources };
}

export interface ContractInputRow {
  name: string;
  declaration: string;
  /** fixed / user / agent / default kept apart, each with the preview it came from. */
  provenance: string[];
  span: string | null;
}

/** BR-60: Inputs with provenance, from the contract read of these exact bytes only. */
export function contractInputRows(contract: AiNativeDraftRevisionContract | null, digest: string | null): ContractInputRow[] | null {
  if (contract === null || digest === null || contract.source_digest !== digest || contract.declaration?.state !== "VALID") return null;
  return contract.parameters.map((parameter) => ({
    name: parameter.name,
    declaration: declarationText(parameter.declaration),
    provenance: [
      parameter.fixed ? "fixed · declared" : "default · not declared",
      parameter.user_selected ? `user ${pinText(parameter.user_selected.value)} · ${parameter.user_selected.preview_id}` : "user · not selected",
      parameter.suggested ? `agent ${pinText(parameter.suggested.value)} · ${parameter.suggested.preview_id}` : "agent · no suggestion",
    ],
    span: parameter.span ? lineSpanText(parameter.span) : null,
  }));
}

/** `lines 3–17` / `line 14`, 1-based as the server published them. */
export function lineSpanText(span: { start_line: number; end_line: number }): string {
  return span.start_line === span.end_line ? `line ${span.start_line}` : `lines ${span.start_line}–${span.end_line}`;
}
/* end S11-B1 */
