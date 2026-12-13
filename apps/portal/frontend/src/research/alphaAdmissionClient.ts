/**
 * Research Loop — Alpha Admission Approval Letters client.
 *
 * Connects the Approval Inbox (`?view=alpha-admissions`), Alpha Import registry,
 * and New Run UI to `/api/v1/research/alpha-admissions/*` with same-origin CSRF.
 */

import { CSRF_HEADER, csrfTokenFromCookie } from "../auth/authApi";
import { reportSessionExpired } from "../auth/sessionExpiry";
import { PortalApiError } from "../lib/api";

export type AlphaAdmissionLetterStatus =
  | "PENDING"
  | "ACCEPTED"
  | "REJECTED"
  | "WITHDRAWN";

export type AlphaLifecycleAuditAction =
  | "REQUEST_ADMISSION"
  | "ACCEPT_ADMISSION"
  | "REJECT_ADMISSION"
  | "WITHDRAW_ADMISSION"
  | "ARCHIVE_VERSION"
  | "RETIRE_VERSION";

export type AlphaVersionLifecycleState =
  | "DRAFT"
  | "ACTIVE"
  | "SUPERSEDED"
  | "ABANDONED"
  | "ARCHIVED"
  | "RETIRED";

export interface AlphaAdmissionTechnicalChecklist {
  alpha_id: string;
  alpha_name: string;
  version_label: string;
  source_digest_prefix: string;
  entrypoint: string;
  schema_version: string;
  declared_timeframes: readonly string[];
  required_columns: readonly string[];
  warmup_bars: number | null;
  parameter_count: number;
  ast_classes: readonly string[];
}

export interface AlphaAdmissionLetterDto {
  letter_id: string;
  workspace_id: string;
  workspace_name: string | null;
  alpha_id: string;
  alpha_name: string;
  version_id: string;
  version_label: string;
  version_lifecycle_state: AlphaVersionLifecycleState;
  status: AlphaAdmissionLetterStatus;
  requested_by_user_id: string;
  requested_by_username: string;
  request_summary: string;
  technical_checklist: AlphaAdmissionTechnicalChecklist;
  decided_by_user_id: string | null;
  decided_by_username: string | null;
  decision_note: string | null;
  created_at_utc_ms: number;
  decided_at_utc_ms: number | null;
  updated_at_utc_ms: number;
}

export interface AlphaLifecycleAuditEventDto {
  event_id: string;
  workspace_id: string;
  alpha_id: string;
  version_id: string;
  action: AlphaLifecycleAuditAction;
  actor_user_id: string;
  actor_username: string;
  note: string | null;
  letter_id: string | null;
  created_at_utc_ms: number;
}

export interface ResearchAlphaAdmissionInboxResponse {
  schema_version: "research.alpha-admission-inbox.v1";
  reviewer_authority: boolean;
  approval_gate_enabled: boolean;
  letters: readonly AlphaAdmissionLetterDto[];
  audit_events: readonly AlphaLifecycleAuditEventDto[];
}

export interface ResearchAlphaAdmissionDecisionResponse {
  schema_version: "research.alpha-admission-decision.v1";
  letter: AlphaAdmissionLetterDto;
}

export interface ResearchAlphaLifecycleTransitionResponse {
  schema_version: "research.alpha-lifecycle-transition.v1";
  workspace_id: string;
  alpha_id: string;
  alpha_version_id: string;
  lifecycle_state: "ARCHIVED" | "RETIRED";
  withdrawn_letter_id: string | null;
  event: AlphaLifecycleAuditEventDto;
}

const BASE = "/api/v1/research/alpha-admissions";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const isWrite = (init?.method ?? "GET").toUpperCase() !== "GET";
  const csrf = isWrite ? csrfTokenFromCookie() : null;
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(csrf ? { [CSRF_HEADER]: csrf } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    },
  });

  if (!response.ok) {
    if (response.status === 401) reportSessionExpired();
    let message = `${response.status} ${response.statusText}`;
    let code: string | null = null;
    const requestId: string | null = response.headers.get("x-request-id");
    try {
      const body = (await response.json()) as { error?: { message?: string; code?: string }; request_id?: string };
      if (body?.error?.message) message = body.error.message;
      code = body?.error?.code ?? null;
    } catch {
      /* non-JSON body */
    }
    throw new PortalApiError(message, response.status, code, requestId);
  }
  return (await response.json()) as T;
}

export interface AlphaAdmissionPort {
  listLetters(query?: {
    status?: AlphaAdmissionLetterStatus;
    alpha_id?: string;
    limit?: number;
  }): Promise<ResearchAlphaAdmissionInboxResponse>;
  requestLetter(body: {
    workspace_id?: string;
    alpha_version_id: string;
    request_summary: string;
  }): Promise<ResearchAlphaAdmissionDecisionResponse>;
  acceptLetter(letterId: string, note?: string): Promise<ResearchAlphaAdmissionDecisionResponse>;
  rejectLetter(letterId: string, note: string): Promise<ResearchAlphaAdmissionDecisionResponse>;
  archiveVersion(alphaVersionId: string, note: string): Promise<ResearchAlphaLifecycleTransitionResponse>;
  retireVersion(alphaVersionId: string, note: string): Promise<ResearchAlphaLifecycleTransitionResponse>;
}

export const alphaAdmissionApi: AlphaAdmissionPort = {
  listLetters: (query) => {
    const params = new URLSearchParams();
    if (query?.status) params.set("status", query.status);
    if (query?.alpha_id) params.set("alpha_id", query.alpha_id);
    if (query?.limit !== undefined) params.set("limit", String(query.limit));
    const qs = params.toString();
    return call<ResearchAlphaAdmissionInboxResponse>(`${BASE}/letters${qs ? `?${qs}` : ""}`);
  },

  requestLetter: (body) =>
    call<ResearchAlphaAdmissionDecisionResponse>(`${BASE}/letters`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  acceptLetter: (letterId, note) => {
    const trimmed = note?.trim();
    const payload = trimmed && trimmed.length >= 4 ? { note: trimmed } : {};
    return call<ResearchAlphaAdmissionDecisionResponse>(
      `${BASE}/letters/${encodeURIComponent(letterId)}/accept`,
      { method: "POST", body: JSON.stringify(payload) },
    );
  },

  rejectLetter: (letterId, note) =>
    call<ResearchAlphaAdmissionDecisionResponse>(
      `${BASE}/letters/${encodeURIComponent(letterId)}/reject`,
      { method: "POST", body: JSON.stringify({ note: note.trim() }) },
    ),

  archiveVersion: (alphaVersionId, note) =>
    call<ResearchAlphaLifecycleTransitionResponse>(
      `${BASE}/versions/${encodeURIComponent(alphaVersionId)}/archive`,
      { method: "POST", body: JSON.stringify({ note: note.trim() }) },
    ),

  retireVersion: (alphaVersionId, note) =>
    call<ResearchAlphaLifecycleTransitionResponse>(
      `${BASE}/versions/${encodeURIComponent(alphaVersionId)}/retire`,
      { method: "POST", body: JSON.stringify({ note: note.trim() }) },
    ),
};
