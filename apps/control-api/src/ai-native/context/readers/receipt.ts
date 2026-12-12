/**
 * S2 (ANX-02) reader port family: the shared `ReadReceipt` envelope, the
 * typed read failure, the upstream error mapping and the membership re-check
 * every research reader runs before it hydrates anything (V11 §12.5, DX-68).
 *
 * A reader (one per V11 §12 group, DX-69) calls one upstream Research
 * service in-process with `{ workspaceId, actorUserId }`, validates the
 * payload with the upstream zod schema, and returns `ReadResult<T>`: the
 * payload verbatim plus one `AiNativeReadReceipt` (DX-70). The zod contract
 * of the receipt lives in `session.contract.ts` (it is also the `card` of a
 * `tool.call.completed` event) and is re-exported here.
 *
 * What it never does: it never fabricates a PortalUser, never caches across
 * actors, never tells a forbidden resource from a missing one (one neutral
 * answer, F-04), never collapses a typed absence to zero, and never marks a
 * paged, budget-cut or section-dropped read as complete (V11 §12.7).
 */

import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";

import type { WorkspacesRepository } from "../../../repos/workspaces";
import { canAccessResolvedResearchWorkspace } from "../../../research/workspace-access";
import {
  AiNativeReadReceiptSchema,
  type AiNativeEvidenceSourceKind,
  type AiNativeReadGroup,
  type AiNativeReadLane,
  type AiNativeReadLaneState,
  type AiNativeReadReceipt,
} from "../../session.contract";

export {
  AI_NATIVE_READ_GROUPS,
  AiNativeReadGroupSchema,
  AiNativeReadLaneSchema,
  AiNativeReadLaneStateSchema,
  AiNativeReadReceiptSchema,
} from "../../session.contract";
export type { AiNativeReadGroup, AiNativeReadLane, AiNativeReadLaneState, AiNativeReadReceipt } from "../../session.contract";

/** REAL (in-process upstream read) or FIXTURE (contracts fixture, labelled); a session is one or the other (DX-63, DX-72). */
export type ReaderSourceKind = AiNativeEvidenceSourceKind;

/** What every reader receives; the session supplies actor and workspace, never the model. */
export interface ReaderInput {
  actorUserId: string;
  workspaceId: string;
  /** Server clock of the read (UTC ms); becomes `read_at_utc_ms`. */
  nowUtcMs: number;
  signal?: AbortSignal;
}

/** One read: the upstream payload verbatim plus its receipt (DX-70). */
export interface ReadResult<T> {
  receipt: AiNativeReadReceipt;
  data: T;
}
/** Alias kept for the S2_COMMON wording `read(input) → ReadReceipt<T>`. */
export type ReadReceipt<T> = ReadResult<T>;

/** Typed absence carried in a receipt (verbatim upstream code, short detail, lane state when the lane refused). */
export interface ReadAbsence {
  code: string;
  detail: string;
  lane_state?: AiNativeReadLaneState;
}

/**
 * The reasons a read can fail typed. NOT_READABLE: 404 and 403 alike, and a
 * membership revoked after the session started. LANE_CONFLICT: a 409 of the
 * retained current-source lane with its `lane_state`. UNAVAILABLE: any other
 * typed upstream failure, an incompatible payload, or no reader bound.
 */
export type AiNativeReadFailureReason = "NOT_READABLE" | "LANE_CONFLICT" | "UNAVAILABLE";

export class AiNativeReadError extends Error {
  constructor(
    readonly reason: AiNativeReadFailureReason,
    /** Upstream typed absence (only for LANE_CONFLICT and verbatim upstream codes); never a path or a table. */
    readonly absence: ReadAbsence | null = null,
  ) {
    super(reason === "NOT_READABLE" ? "research read not readable" : reason === "LANE_CONFLICT" ? "research lane conflict" : "research read unavailable");
    this.name = "AiNativeReadError";
  }
}

/** Shape every `Research*Error` of `src/research/*.error.ts` shares (read-only, duck-typed so no reader imports twenty classes). */
interface ResearchTypedError extends Error {
  code: string;
  status: number;
  details?: { lane_state?: string; effective_status?: string };
}

const LANE_STATES: ReadonlySet<string> = new Set(["PENDING_SOURCE", "PENDING_RETENTION", "NOT_RETAINED_LEGACY", "NOT_RETAINED_TERMINAL"]);

function isResearchTypedError(error: unknown): error is ResearchTypedError {
  if (!(error instanceof Error)) return false;
  const candidate = error as Partial<ResearchTypedError>;
  return /^Research[A-Za-z]*Error$/.test(error.name) && typeof candidate.code === "string" && typeof candidate.status === "number";
}

/**
 * DX-65 generalised: upstream `Research*Error` → typed read failure; anything
 * else returns null and the caller rethrows it untouched (the gateway then
 * answers `TOOL_EXECUTION_FAILED`).
 */
export function classifyResearchReadError(error: unknown): AiNativeReadError | null {
  if (error instanceof AiNativeReadError) return error;
  if (!isResearchTypedError(error)) return null;
  if (error.status === 404 || error.status === 403 || /_NOT_FOUND$|_FORBIDDEN$/.test(error.code)) return new AiNativeReadError("NOT_READABLE");
  const laneState = error.details?.lane_state;
  if (error.status === 409 && typeof laneState === "string" && LANE_STATES.has(laneState)) {
    const effective = typeof error.details?.effective_status === "string" ? error.details.effective_status.slice(0, 120) : "unknown";
    return new AiNativeReadError("LANE_CONFLICT", {
      code: error.code,
      detail: `current-source lane refused: lane_state ${laneState}, effective status ${effective}`,
      lane_state: laneState as AiNativeReadLaneState,
    });
  }
  return new AiNativeReadError("UNAVAILABLE");
}

/** Re-check membership on every read (DX-68): a revoked member reads nothing, answered like a missing resource. */
export async function assertReaderMember(
  workspaces: Pick<WorkspacesRepository, "isMember"> & Partial<Pick<WorkspacesRepository, "canAccessResearchWorkspace">>,
  input: Pick<ReaderInput, "workspaceId" | "actorUserId">,
): Promise<void> {
  if (!(await canAccessResolvedResearchWorkspace(workspaces, input.workspaceId, input.actorUserId, "READ"))) throw new AiNativeReadError("NOT_READABLE");
}

export interface ReceiptFields {
  operation_id: string;
  group: AiNativeReadGroup;
  source_kind: ReaderSourceKind;
  ref?: { run_id?: string; alpha_id?: string; lane?: AiNativeReadLane; revision?: string | null; etag?: string | null };
  read_at_utc_ms: number;
  /** Did the upstream answer everything that was asked (no page left, nothing dropped)? */
  complete: boolean;
  continuation?: string | null;
  truncated?: boolean;
  row_count?: number;
  absence?: ReadAbsence | null;
}

/**
 * Build and validate a receipt. `complete` is forced false when a
 * continuation exists or something was truncated, so a caller cannot claim
 * completeness by mistake. An invalid receipt is UNAVAILABLE, never repaired.
 */
export function makeReadReceipt(fields: ReceiptFields): AiNativeReadReceipt {
  const continuation = fields.continuation ?? null;
  const truncated = fields.truncated ?? false;
  const ref: Record<string, string> = {};
  if (fields.ref?.run_id) ref.run_id = fields.ref.run_id;
  if (fields.ref?.alpha_id) ref.alpha_id = fields.ref.alpha_id;
  if (fields.ref?.lane) ref.lane = fields.ref.lane;
  if (fields.ref?.revision) ref.revision = fields.ref.revision;
  if (fields.ref?.etag) ref.etag = fields.ref.etag;
  const parsed = AiNativeReadReceiptSchema.safeParse({
    kind: "READ_RECEIPT",
    operation_id: fields.operation_id,
    group: fields.group,
    source_kind: fields.source_kind,
    ref,
    read_at_utc_ms: fields.read_at_utc_ms,
    complete: fields.complete && continuation === null && !truncated,
    continuation,
    truncated,
    ...(fields.row_count !== undefined ? { row_count: fields.row_count } : {}),
    ...(fields.absence ? { absence: fields.absence } : {}),
  });
  if (!parsed.success) throw new AiNativeReadError("UNAVAILABLE");
  return parsed.data;
}

/** A copy of a receipt after the tool layer cut its content: never complete once truncated (V11 §12.7). */
export function markReceiptTruncated(receipt: AiNativeReadReceipt, truncated: boolean): AiNativeReadReceipt {
  if (!truncated) return receipt;
  return { ...receipt, truncated: true, complete: false };
}

/** Repository default: `<repo>/packages/contracts/fixtures` (same depth from src/ and dist/). */
export const DEFAULT_CONTRACT_FIXTURE_DIR = resolve(__dirname, "../../../../../../packages/contracts/fixtures");

/**
 * Read one contracts fixture (`research-*.valid.json`, S11-C4: or a `research-*.consumer.fixtures.json` set) for a FIXTURE
 * reader. A missing or unparsable file is UNAVAILABLE; the caller validates
 * it with the upstream schema and labels the result FIXTURE.
 */
export function readContractFixture(name: string, dir: string = DEFAULT_CONTRACT_FIXTURE_DIR): unknown {
  // S11-C4 (F5-04): also the service-generated `research-*.consumer.fixtures.json` sets (one member is served, never the file whole).
  if (!/^research-[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:valid|consumer\.fixtures)\.json$/.test(name) || basename(name) !== name || name.includes("..")) {
    throw new AiNativeReadError("UNAVAILABLE");
  }
  const file = resolve(dir, name);
  if (!existsSync(file)) throw new AiNativeReadError("UNAVAILABLE");
  try {
    return JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch {
    throw new AiNativeReadError("UNAVAILABLE");
  }
}
