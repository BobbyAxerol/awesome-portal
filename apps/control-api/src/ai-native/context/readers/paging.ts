/**
 * S2-B2 helpers shared by the readers of V11 §12 groups 7–12 (search,
 * freeze, replay, series, compare/lineage, reports) and the lexical index:
 * the opaque continuation token of a bounded read, the dotted contracts
 * fixture loader, and the absence a reader carries for an upstream
 * availability that is not AVAILABLE.
 *
 * A continuation token (`anc1.<base64url JSON>`) names the tool, the pinned
 * ref, the view and the exact upstream positioning (an upstream opaque
 * cursor is carried verbatim, never decoded) plus a row offset inside that
 * upstream page and, for a section read, the sections still to deliver. It
 * is not signed: it can only select rows of a ref the session already has
 * pinned, the pin gate and the membership re-check run on every call, and
 * an upstream cursor inside it is still verified by the upstream keyring.
 *
 * What it never does: it never reads a file outside
 * `packages/contracts/fixtures`, never reads a fixture that is not
 * `research-*.valid.json`, never rewrites a value of a fixture other than
 * the identity the caller asks it to bind, and never turns a typed absence
 * into zero.
 */

import type { WorkspacesRepository } from "../../../repos/workspaces";
import {
  AiNativeReadError,
  assertReaderMember,
  classifyResearchReadError,
  type ReadAbsence,
  readContractFixture,
} from "./receipt";

/** Longest continuation a receipt may carry (AiNativeReadReceipt.continuation max). */
export const MAXIMUM_CONTINUATION_CHARS = 2_048;

const TOKEN_PREFIX = "anc1.";

/** Upstream positioning carried verbatim between pages (cursors stay opaque). */
export type UpstreamQuery = Record<string, string | number>;

export interface ContinuationState {
  /** Tool name the token was minted for. */
  tool: string;
  /** The pinned run id or alpha id the token reads. */
  ref: string;
  /** Lane or view of the tool (`HISTORICAL`, `CURRENT_SOURCE`, `TRANSITIONS`, …). */
  view: string;
  /** Upstream query of the page the offset points into. */
  query: UpstreamQuery;
  /** First row of that upstream page not yet delivered. */
  offset: number;
  /** Sections still to deliver, in order; the offset applies to the first one when it is an array. */
  sections?: string[];
  /** Upstream query of the next upstream page, carried while sections of this page are still being delivered. */
  next?: UpstreamQuery;
}

/** A continuation that does not belong to this tool, ref and view, or is malformed. */
export class ContinuationMismatchError extends Error {
  constructor() {
    super("continuation does not match this read");
    this.name = "ContinuationMismatchError";
  }
}

/** `anc1.` token, or null when it would not fit a receipt (the caller then reports the read incomplete without a token). */
export function encodeContinuation(state: ContinuationState): string | null {
  const body = Buffer.from(JSON.stringify({
    t: state.tool,
    r: state.ref,
    v: state.view,
    q: state.query,
    o: state.offset,
    ...(state.sections ? { s: state.sections } : {}),
    ...(state.next ? { n: state.next } : {}),
  }), "utf8").toString("base64url");
  const token = `${TOKEN_PREFIX}${body}`;
  return token.length <= MAXIMUM_CONTINUATION_CHARS ? token : null;
}

/** Decode and bind a token to the expected tool/ref/view; anything else is a mismatch. */
export function decodeContinuation(token: string, expected: { tool: string; ref: string; view: string }): ContinuationState {
  if (!token.startsWith(TOKEN_PREFIX) || token.length > MAXIMUM_CONTINUATION_CHARS) throw new ContinuationMismatchError();
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(token.slice(TOKEN_PREFIX.length), "base64url").toString("utf8"));
  } catch {
    throw new ContinuationMismatchError();
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new ContinuationMismatchError();
  const value = raw as Record<string, unknown>;
  if (value.t !== expected.tool || value.r !== expected.ref || value.v !== expected.view) throw new ContinuationMismatchError();
  const offset = value.o;
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > 2_000_000) throw new ContinuationMismatchError();
  const cleanQuery = cleanUpstreamQuery(value.q);
  const next = value.n === undefined ? undefined : cleanUpstreamQuery(value.n);
  let sections: string[] | undefined;
  if (value.s !== undefined) {
    if (!Array.isArray(value.s) || value.s.length === 0 || value.s.length > 64
      || !value.s.every((item) => typeof item === "string" && /^[A-Za-z_][A-Za-z0-9_.:-]{0,160}$/.test(item))) {
      throw new ContinuationMismatchError();
    }
    sections = value.s as string[];
  }
  return {
    tool: expected.tool, ref: expected.ref, view: expected.view, query: cleanQuery, offset,
    ...(sections ? { sections } : {}), ...(next ? { next } : {}),
  };
}

function cleanUpstreamQuery(query: unknown): UpstreamQuery {
  if (query === null || typeof query !== "object" || Array.isArray(query)) throw new ContinuationMismatchError();
  const clean: UpstreamQuery = {};
  for (const [key, entry] of Object.entries(query as Record<string, unknown>)) {
    if (!/^[a-z_]{1,32}$/.test(key)) throw new ContinuationMismatchError();
    if (typeof entry === "string" && entry.length <= 4_096) clean[key] = entry;
    else if (typeof entry === "number" && Number.isSafeInteger(entry)) clean[key] = entry;
    else throw new ContinuationMismatchError();
  }
  return clean;
}

/** The shared fixture loader of receipt.ts (one loader for every FIXTURE reader; the dotted-name rule lives there). */
export const readResearchFixture = readContractFixture;

/** A shallow copy with one identity field rebound (FIXTURE only, DX-63 pattern of the evidence fixture). */
export function rebind(raw: unknown, key: string, value: string): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
  return { ...(raw as Record<string, unknown>), [key]: value };
}

const REASON = /^[A-Z][A-Z0-9_]{2,159}$/;

/**
 * The typed absence of an upstream availability object that is not
 * AVAILABLE: its reason code verbatim when it has one, else its state.
 * Returns null for AVAILABLE (nothing is absent).
 */
export function absenceOf(availability: { state: string; reason_code?: string | null } | null | undefined, what: string): ReadAbsence | null {
  if (!availability || availability.state === "AVAILABLE") return null;
  const code = availability.reason_code && REASON.test(availability.reason_code) ? availability.reason_code : availability.state;
  if (!REASON.test(code)) return null;
  return { code, detail: `${what}: ${availability.state}`.slice(0, 500) };
}

/** Typed absence of a reader that cannot run in-process or has no fixture (S2_COMMON, BR-20). */
export function notAvailable(code: "NOT_AVAILABLE_IN_PROCESS" | "NOT_AVAILABLE_IN_FIXTURE", detail: string): ReadAbsence {
  return { code, detail: detail.slice(0, 500) };
}

/**
 * What a reader of groups 7–12 hands to its tool: the validated upstream
 * body verbatim, where its paged rows live (if it is a row page), the
 * upstream positioning of the next upstream page and the source row count.
 * The tool slices rows and sections into the 8 192-character budget and
 * re-derives the receipt's `complete`/`continuation` from what it emitted.
 */
export interface ReaderPage {
  body: Record<string, unknown>;
  /** Path of the paged row array inside `body` (absent for a section read). */
  rowsPath?: readonly string[];
  /** Upstream query of the page that was read (so a budget cut can resume inside it). */
  query?: UpstreamQuery;
  /** Upstream query of the next upstream page; null when the upstream said this page is the last. */
  next?: UpstreamQuery | null;
  /** Rows the source holds for this relation, verbatim; null when not published. */
  sourceRowCount?: number | null;
}

/** Membership re-check, then the upstream call; a `Research*Error` becomes a typed read failure (DX-65). */
export async function guardedRead<T>(
  workspaces: Pick<WorkspacesRepository, "isMember">,
  input: { workspaceId: string; actorUserId: string },
  work: (scope: { workspaceId: string; actorUserId: string }) => Promise<T>,
): Promise<T> {
  await assertReaderMember(workspaces, input);
  try {
    return await work({ workspaceId: input.workspaceId, actorUserId: input.actorUserId });
  } catch (error) {
    throw classifyResearchReadError(error) ?? error;
  }
}

/** Upstream body → plain record, or UNAVAILABLE when the upstream schema refuses it (never repaired). */
export function validated<S extends { safeParse(value: unknown): { success: true; data: unknown } | { success: false } }>(
  schema: S,
  raw: unknown,
): Record<string, unknown> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success || parsed.data === null || typeof parsed.data !== "object" || Array.isArray(parsed.data)) {
    throw new AiNativeReadError("UNAVAILABLE");
  }
  return parsed.data as Record<string, unknown>;
}

/** Read a nested array by path; an absent path is an empty relation (the absence is carried by the body). */
export function rowsAt(body: Record<string, unknown>, path: readonly string[]): unknown[] {
  let cursor: unknown = body;
  for (const key of path) {
    if (cursor === null || typeof cursor !== "object" || Array.isArray(cursor)) return [];
    cursor = (cursor as Record<string, unknown>)[key];
  }
  return Array.isArray(cursor) ? cursor : [];
}
