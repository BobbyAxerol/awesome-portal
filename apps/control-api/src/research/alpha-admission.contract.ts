import { z } from "zod";

const OpaqueId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/);

export const AlphaAdmissionLetterStatusSchema = z.enum([
  "PENDING",
  "ACCEPTED",
  "REJECTED",
  "WITHDRAWN",
]);
export type AlphaAdmissionLetterStatus = z.infer<typeof AlphaAdmissionLetterStatusSchema>;

export const AlphaLifecycleAuditActionSchema = z.enum([
  "REQUEST_ADMISSION",
  "ACCEPT_ADMISSION",
  "REJECT_ADMISSION",
  "WITHDRAW_ADMISSION",
  "ARCHIVE_VERSION",
  "RETIRE_VERSION",
]);
export type AlphaLifecycleAuditAction = z.infer<typeof AlphaLifecycleAuditActionSchema>;

export const ResearchAlphaAdmissionListQuerySchema = z.object({
  status: AlphaAdmissionLetterStatusSchema.optional(),
  alpha_id: z.string().regex(/^[a-z][a-z0-9-]{2,63}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
}).strict();

export const ResearchAlphaAdmissionRequestSchema = z.object({
  workspace_id: OpaqueId.optional(),
  alpha_version_id: OpaqueId,
  request_summary: z.string().trim().min(4).max(2000),
}).strict();

export const ResearchAlphaAdmissionDecisionSchema = z.object({
  note: z.string().trim().min(4).max(2000).optional(),
}).strict();

export const ResearchAlphaAdmissionRejectSchema = z.object({
  note: z.string().trim().min(4).max(2000),
}).strict();

export const ResearchAlphaLifecycleMutationSchema = z.object({
  note: z.string().trim().min(4).max(2000),
}).strict();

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
  version_lifecycle_state: "DRAFT" | "ACTIVE" | "SUPERSEDED" | "ABANDONED" | "ARCHIVED" | "RETIRED";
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
