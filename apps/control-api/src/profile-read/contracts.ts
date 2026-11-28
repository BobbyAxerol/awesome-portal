import { z } from "zod";

export const ProfileOverviewQuerySchema = z.object({
  workspace_id: z.string().trim().min(1).max(96).optional(),
}).strict();

export const AccountBrokerQuerySchema = z.object({
  workspace_id: z.string().trim().min(1).max(96).optional(),
  environment: z.enum(["paper", "sandbox", "live"]).optional(),
  /** Optional Paper profile (the Paper selector); the allow-list is enforced in the controller, never by this grammar. */
  profile_id: z.string().trim().regex(/^PAPER_[A-Z0-9_]{2,120}$/).optional(),
}).strict();
