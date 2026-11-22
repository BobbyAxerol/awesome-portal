/**
 * S8-D1 (DX-248) · the usage v2 reader the session service takes optionally
 * (a token, so `session.service.ts` never imports the service module).
 * Absent, or `enabled()` false (FEATURE_AI_NATIVE_USAGE_V2 off) → the S7
 * usage body and ETag byte for byte.
 */

import type { AiNativeUsageSummary } from "../session.contract";
import type { AiNativeTx, SessionRow, SessionUsageRow, UsageAttemptRow, UsageReceiptFactsRow } from "../session.store";

export const AI_NATIVE_USAGE_V2 = Symbol("AI_NATIVE_USAGE_V2");

/** What the usage read loads in its own transaction when usage v2 is on. */
export interface UsageV2SessionFacts {
  facts: UsageReceiptFactsRow[];
  attempts: UsageAttemptRow[];
}

export interface AiNativeUsageV2Reader {
  enabled(): boolean;
  /** Called inside the usage read transaction, after the ownership check. */
  readSession(tx: AiNativeTx, sessionId: string): Promise<UsageV2SessionFacts>;
  /** Adds attempt `provider` / `facts` / `cost` and task / session `cost` / `metrics`; counters stay untouched. */
  widen(actor: { actorUserId: string }, session: Pick<SessionRow, "session_id" | "workspace_id">, rows: readonly SessionUsageRow[], body: AiNativeUsageSummary,
    etag: string, read: UsageV2SessionFacts): Promise<{ body: AiNativeUsageSummary; etag: string }>;
}
