import { z } from "zod";
import type { AiNativeActorContextResolver } from "../../provider/actor-context";

export const ProviderFamily = z.enum(["openai", "anthropic", "deepseek"]);
const ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/);
const usd = z.string().regex(/^(?:0|[1-9]\d{0,7})(?:\.\d{1,8})?$/);
export const DispatchGrantSchema = z.object({
  revision: ref, budget_ref: ref, egress_policy_ref: ref,
  max_spend_usd: usd.refine(v => /[1-9]/.test(v)),
  // Owner-approved, model-specific upper rates including every billable input category.
  // Missing/expired pricing refuses dispatch; unknown prices never become zero.
  pricing_ceiling: z.object({ snapshot_ref: ref, source_ref: ref, expires_at: z.string().datetime(),
    model_context_tokens: z.number().int().min(1).max(10_000_000),
    input_usd_per_million: usd, output_usd_per_million: usd,
  }).strict().optional(),
  max_requests: z.number().int().min(1).max(100),
  max_output_tokens: z.number().int().min(1).max(4096),
  max_input_bytes: z.number().int().min(1).max(262144),
  expires_at: z.string().datetime(),
}).strict();
export const ConnectionSchema = z.object({
  connection_ref: ref.refine(v => v !== "default"), workspace_id: ref, actor_user_id: ref,
  provider: ProviderFamily, model: ref, model_profile_ref: ref, policy_revision: ref,
  connection_owner: z.enum(["USER", "WORKSPACE", "PLATFORM"]),
  credential_owner_ref: ref, billing_owner_ref: ref,
  state: z.enum(["CONNECTED", "DISCONNECTED", "REVOKED"]),
  auth_mode: z.enum(["SERVER_HELD_API_KEY", "OFFICIAL_ACCOUNT_CONNECTION"]),
  // Explicit connection opt-in. Never infer a tool permission from a profile/model name.
  read_tools_enabled: z.boolean().optional(),
  interactions_enabled: z.boolean().optional(),
  proposals_enabled: z.boolean().optional(),
  experiments_enabled: z.boolean().optional(),
  reviews_enabled: z.boolean().optional(),
  // Explicit server-side Haiku 5.5 budget control; omission preserves provider defaults.
  anthropic_thinking: z.enum(["adaptive", "disabled"]).optional(),
  dispatch_grant: DispatchGrantSchema.optional(),
}).strict().refine(c => (!c.read_tools_enabled && !c.interactions_enabled && !c.proposals_enabled && !c.experiments_enabled && !c.reviews_enabled) || (c.provider === "anthropic" && c.auth_mode === "SERVER_HELD_API_KEY"),
  { message: "Native tools and interactions require the Anthropic API-key transport." })
  .refine(c => c.anthropic_thinking === undefined || (c.provider === "anthropic" && c.model === "claude-haiku-5-5"
    && c.auth_mode === "SERVER_HELD_API_KEY"),
  { message: "Explicit thinking configuration is qualified only for the Haiku 5.5 API-key transport." });
export type ProviderFamily = z.infer<typeof ProviderFamily>;
export type ProviderConnection = z.infer<typeof ConnectionSchema>;
export interface CredentialCustody {
  /** Selected provider only. Never return a credential in an event or capability. */
  apiKey(connection: ProviderConnection): Promise<string | null>;
}

/** An explicit owner-scoped registry. Empty/ambiguous/default never selects a global key. */
export class ProviderConnections {
  private readonly records: readonly ProviderConnection[];
  constructor(records: unknown, readonly actors: AiNativeActorContextResolver, readonly custody: CredentialCustody) {
    this.records = z.array(ConnectionSchema).max(64).parse(records);
    if (new Set(this.records.map(r => r.connection_ref)).size !== this.records.length) {
      throw new Error("Provider connection references must be unique.");
    }
  }
  async scoped(connectionRef: string, actorRef: string): Promise<ProviderConnection | null> {
    const actor = await this.actors.resolve(actorRef);
    if (!actor?.live || actor.actor_context_ref !== actorRef) return null;
    const c = this.records.find(r => r.connection_ref === connectionRef);
    if (!c || c.workspace_id !== actor.workspace_id || c.actor_user_id !== actor.actor_user_id) return null;
    if (actor.kind === "ATTEMPT" && actor.model_profile_ref !== c.model_profile_ref) return null;
    return structuredClone(c);
  }
  connectionRefFor(scope: { workspaceId: string; actorUserId: string }): string | null {
    const matches = this.records.filter(c => c.workspace_id === scope.workspaceId
      && c.actor_user_id === scope.actorUserId && c.state === "CONNECTED" && c.auth_mode === "SERVER_HELD_API_KEY");
    return matches.length === 1 ? matches[0].connection_ref : null;
  }
}
