/**
 * S8-B2 · the content materializer an in-process provider adapter pulls
 * (DX-244, proposed CI-13), bound to `AI_NATIVE_CONTEXT_MATERIALIZER`.
 *
 * `materialize({ actor_context_ref, turn_id, attempt_id, request_key })`:
 * 1. resolves the binding through `AI_NATIVE_ACTOR_CONTEXT` (scope-only);
 *    an unknown ref, a capability-read context, a terminal attempt, a lost
 *    membership or another attempt → `ACTOR_CONTEXT_NOT_LIVE`;
 * 2. reads, in one read unit keyed by the binding's actor id, the attempt
 *    (its `request_key` and turn must match, it must not be terminal), the
 *    membership again (`isMember`), the turn, task, session, the context
 *    revision, the retained turns, the current message, the compaction
 *    checkpoint the plan names and the turn's tool checkpoints;
 * 3. classes every block and message (`egress-classes.ts`) and re-checks
 *    egress against the binding's profile under the current policy and the
 *    actor's valid consents: DENIED → `EGRESS_POLICY_DENIED`, a missing
 *    consent → `EGRESS_CONSENT_REQUIRED`; nothing is rendered before that;
 * 4. renders every block from its versioned source and re-digests it
 *    (`CONTEXT_DIGEST_MISMATCH` returns nothing), the messages, and the
 *    attempt's recorded tool subset with JSON schemas, recorded order;
 * 5. estimates tokens (chars / 4, `estimate: true`); above the profile's
 *    `limits.max_context_tokens` (when the bridge reports one) or the
 *    per-block / per-materialization bounds → `CONTEXT_TOO_LARGE`;
 * 6. digests the canonical JSON; the same attempt always gives the same bytes.
 *
 * What it never does: hold or receive a PortalUser (every read is scope-only,
 * the actor is the binding's id string), recompile a plan, resolve a ref the
 * plan does not hold, return a partial context, put `now`, a uuid or a secret
 * into the content, write anything, or call the bridge except the bounded,
 * cached capability read the profile's rules and limits come from.
 */

import { Inject, Injectable } from "@nestjs/common";

import { sha256Digest } from "../../context/canonical";
import { AI_NATIVE_CONTEXT_STORE, type AiNativeContextStore } from "../../context/context.store";
import type { AiNativeEgressClass, AiNativeSessionMode } from "../../session.contract";
import { type CheckpointRow, type SessionContextRow, type TaskKind, TERMINAL_ATTEMPT_STATUSES, type TurnRow } from "../../session.store";
import type { AiNativeActorContextResolver } from "../actor-context";
import { AiNativeCapabilityService } from "../capability.service";
import { EGRESS_NOT_CONFIGURED_MESSAGE, egressSendVerdict } from "../egress"; // S11-C2 (BR-97): the shared send verdict
import { coverage, validConsentsOf } from "../gateway-hooks";
import {
  type AiNativeContextMaterialization,
  AiNativeContextMaterializationSchema,
  type AiNativeContextMaterializer,
  type AiNativeMaterializedMessage,
  type AiNativeMaterializeRequest,
  AiNativeMaterializeRequestSchema,
  AI_NATIVE_MATERIALIZED_BLOCK_MAX_CHARS,
} from "../materializer.contract";
import type { AiNativeActorContext } from "../provider.contract";
import { AI_NATIVE_ACTOR_CONTEXT, AI_NATIVE_PROVIDER_STORE } from "../provider.tokens";
import type { AiNativeProviderStore } from "../provider.store";
import { blockClasses, estimateTokens, type MessageDraft, refuse, renderBlocks, retainedTurnIds, storedPlan, toolMessages } from "./render";
import { catalogTool, copyTool } from "./tool-schemas";

/** Bound of one materialization (all block, message and tool text), chars. */
export const AI_NATIVE_MATERIALIZATION_MAX_CHARS = 2_097_152;
/** Bound of the messages one materialization carries (contract `messages ≤ 200`). */
export const AI_NATIVE_MATERIALIZATION_MAX_MESSAGES = 200;
/** Pages of COMPACTION checkpoints scanned for the one a plan names (newest first). */
const COMPACTION_PAGES = 20;
const COMPACTION_PAGE = 50;

interface Loaded {
  attemptId: string;
  contextPlan: unknown;
  prefixFingerprint: string | null;
  mode: AiNativeSessionMode;
  taskKind: TaskKind;
  userTurn: TurnRow;
  context: SessionContextRow | null;
  retained: TurnRow[];
  compactions: Map<string, CheckpointRow>;
  checkpoints: CheckpointRow[];
}

const NOT_LIVE = "This actor context is not live for that attempt; nothing was returned.";

@Injectable()
export class AiNativeContextMaterializerService implements AiNativeContextMaterializer {
  constructor(
    @Inject(AI_NATIVE_ACTOR_CONTEXT) private readonly actorContexts: AiNativeActorContextResolver,
    @Inject(AI_NATIVE_CONTEXT_STORE) private readonly contextStore: AiNativeContextStore,
    @Inject(AI_NATIVE_PROVIDER_STORE) private readonly providerStore: AiNativeProviderStore,
    @Inject(AiNativeCapabilityService) private readonly capabilities: AiNativeCapabilityService,
  ) {}

  async materialize(request: AiNativeMaterializeRequest, signal?: AbortSignal): Promise<AiNativeContextMaterialization> {
    const parsed = AiNativeMaterializeRequestSchema.safeParse(request);
    if (!parsed.success) return refuse("ACTOR_CONTEXT_NOT_LIVE", "The materialization request is not well formed; nothing was returned.");
    if (!this.capabilities.enabled()) return refuse("ACTOR_CONTEXT_NOT_LIVE", "Provider egress is not enabled; nothing was returned.");
    const req = parsed.data;
    signal?.throwIfAborted();
    const actor = await this.actorContexts.resolve(req.actor_context_ref);
    if (!actor || actor.kind !== "ATTEMPT" || !actor.live || actor.attempt_id !== req.attempt_id || actor.model_profile_ref === null) {
      return refuse("ACTOR_CONTEXT_NOT_LIVE", NOT_LIVE);
    }
    signal?.throwIfAborted();
    const loaded = await this.load(actor, req);
    signal?.throwIfAborted();

    // Classes from metadata only; nothing is rendered before egress passed (DX-238, DX-244).
    const plan = storedPlan(loaded.contextPlan);
    const classes = blockClasses(plan);
    const drafts: MessageDraft[] = [
      { role: "USER", turn_id: loaded.userTurn.turn_id, tool_call_id: null, data_class: "CONVERSATION", content_trust: "USER_TEXT", render: () => loaded.userTurn.text ?? "" },
      ...toolMessages(loaded.attemptId, loaded.checkpoints),
    ];
    if (drafts.length > AI_NATIVE_MATERIALIZATION_MAX_MESSAGES) refuse("CONTEXT_TOO_LARGE", "This attempt carries more messages than one materialization may; nothing was returned.");
    const limit = await this.checkEgress(actor, [...classes, ...drafts.map((draft) => draft.data_class)]);
    signal?.throwIfAborted();

    const { blocks, tools: toolNames } = renderBlocks({
      plan,
      contextPlan: loaded.contextPlan,
      mode: loaded.mode,
      taskKind: loaded.taskKind,
      context: loaded.context,
      retained: loaded.retained,
      currentMessage: loaded.userTurn.text ?? "",
      compactions: loaded.compactions,
      prefixFingerprint: loaded.prefixFingerprint,
    }, classes);
    const messages: AiNativeMaterializedMessage[] = drafts.map((draft, index) => {
      const content = draft.render();
      if (content.length > AI_NATIVE_MATERIALIZED_BLOCK_MAX_CHARS) refuse("CONTEXT_TOO_LARGE", "One message is larger than a message may be; nothing was returned.");
      return { seq: index + 1, role: draft.role, turn_id: draft.turn_id, tool_call_id: draft.tool_call_id, data_class: draft.data_class, content_trust: draft.content_trust, content };
    });
    const tools = toolNames.map((name) => {
      const entry = catalogTool(name);
      if (!entry) return refuse("CONTEXT_DIGEST_MISMATCH", "The recorded tool subset names a tool outside the catalog; nothing was returned.");
      return copyTool(entry.tool);
    });

    const chars = blocks.reduce((sum, block) => sum + block.content.length, 0) + messages.reduce((sum, message) => sum + message.content.length, 0)
      + tools.reduce((sum, tool) => sum + JSON.stringify(tool).length, 0);
    if (chars > AI_NATIVE_MATERIALIZATION_MAX_CHARS) refuse("CONTEXT_TOO_LARGE", "This context is larger than one materialization may be; nothing was returned.");
    const tokens = blocks.reduce((sum, block) => sum + block.token_estimate, 0) + messages.reduce((sum, message) => sum + estimateTokens(message.content), 0)
      + tools.reduce((sum, tool) => sum + estimateTokens(JSON.stringify(tool)), 0);
    if (limit !== null && tokens > limit) refuse("CONTEXT_TOO_LARGE", "The estimated context is larger than this model profile accepts; nothing was returned.");

    const body = {
      schema_version: "ai_native.context_materialization.v1" as const,
      request_key: req.request_key,
      prompt_layout_version: plan.prompt_layout_version,
      blocks,
      messages,
      tools,
      truncated: false as const,
    };
    return AiNativeContextMaterializationSchema.parse({ ...body, digest: sha256Digest(body) });
  }

  /** One scope-only read unit (the binding's actor id, never a PortalUser); the attempt check is its first read. */
  private load(actor: AiNativeActorContext, req: AiNativeMaterializeRequest): Promise<Loaded> {
    return this.contextStore.withActor({ actorUserId: actor.actor_user_id }, "read", async (unit) => {
      const tx = unit.session;
      const attempt = await tx.getAttempt(req.attempt_id);
      if (!attempt || TERMINAL_ATTEMPT_STATUSES.has(attempt.status) || attempt.request_key !== req.request_key || attempt.turn_id !== req.turn_id) {
        return refuse("ACTOR_CONTEXT_NOT_LIVE", NOT_LIVE);
      }
      if (!(await tx.isMember(actor.workspace_id, actor.actor_user_id))) return refuse("ACTOR_CONTEXT_NOT_LIVE", NOT_LIVE);
      const agentTurn = await tx.getTurn(attempt.turn_id);
      const task = agentTurn ? await tx.getTask(agentTurn.task_id) : null;
      const session = task ? await tx.getSession(task.session_id) : null;
      if (!agentTurn || !task || !session || session.workspace_id !== actor.workspace_id || session.owner_user_id !== actor.actor_user_id) {
        return refuse("ACTOR_CONTEXT_NOT_LIVE", NOT_LIVE);
      }
      const userTurn = await tx.userTurnOfTask(task.task_id);
      if (!userTurn) return refuse("CONTEXT_DIGEST_MISMATCH", "The current message of this attempt is not readable; nothing was returned.");
      const plan = storedPlan(attempt.context_plan);
      const manifestBlock = plan.blocks.find((block) => block.kind === "UNTRUSTED_REFERENCE_DATA" && block.ref.startsWith("context_manifest:r"));
      const revision = manifestBlock ? Number(manifestBlock.ref.slice("context_manifest:r".length)) : NaN;
      const context = Number.isSafeInteger(revision) ? await tx.getContext(session.session_id, revision) : null;
      const retained: TurnRow[] = [];
      for (const turnId of retainedTurnIds(attempt.context_plan)) {
        const turn = await tx.getTurn(turnId);
        if (!turn || turn.session_id !== session.session_id || typeof turn.text !== "string") {
          return refuse("CONTEXT_DIGEST_MISMATCH", "A retained turn of this plan is not readable; nothing was returned.");
        }
        retained.push(turn);
      }
      const wanted = new Set(plan.blocks.filter((block) => block.ref.startsWith("compaction:")).map((block) => block.ref.slice("compaction:".length)));
      const compactions = new Map<string, CheckpointRow>();
      let before: { createdAt: number; checkpointId: string } | null = null;
      for (let page = 0; page < COMPACTION_PAGES && compactions.size < wanted.size; page += 1) {
        const rows = await unit.context.compactionsOf(session.session_id, before, COMPACTION_PAGE);
        for (const row of rows) if (wanted.has(row.checkpoint_id)) compactions.set(row.checkpoint_id, row);
        if (rows.length < COMPACTION_PAGE) break;
        const last = rows[rows.length - 1];
        before = { createdAt: last.created_at, checkpointId: last.checkpoint_id };
      }
      const checkpoints = await unit.context.turnToolCheckpoints([agentTurn.turn_id]);
      return {
        attemptId: attempt.attempt_id,
        contextPlan: attempt.context_plan,
        prefixFingerprint: attempt.prefix_fingerprint ?? null,
        mode: task.binding.mode,
        taskKind: task.kind,
        userTurn,
        context,
        retained,
        compactions,
        checkpoints,
      };
    });
  }

  /**
   * DX-239 at the moment the adapter reads: every class ⊆ ALLOWED ∪ validly
   * consented for the binding's profile under the current policy. Returns the
   * profile's `max_context_tokens` (null = not reported, no ceiling invented).
   */
  private async checkEgress(actor: AiNativeActorContext, wanted: readonly AiNativeEgressClass[]): Promise<number | null> {
    const read = await this.capabilities.read(actor.workspace_id, actor.actor_user_id);
    const entry = read.profiles.find((item) => item.profile.model_profile_ref === actor.model_profile_ref) ?? null;
    if (read.absence !== null || !entry || entry.connection === null || entry.profile.runtime_label === "NOT_ENABLED") {
      return refuse("ACTOR_CONTEXT_NOT_LIVE", "The provider profile of this attempt is not available; nothing was returned.");
    }
    const classes = new Set(wanted);
    const needed = new Set([...classes].filter((name) => entry.rules[name] === "CONSENT_REQUIRED"));
    const consents = needed.size === 0 ? [] : await this.providerStore.withSystem((unit) =>
      validConsentsOf(unit.provider, actor.workspace_id, actor.actor_user_id, entry.profile.model_profile_ref, this.capabilities.policy.digest));
    // S11-C2 (BR-97): an external profile without a configured rule receives nothing, then DENIED, then consent (same verdict as the gateway).
    const verdict = egressSendVerdict(this.capabilities.policy, entry.profile, entry.rules, classes, coverage(consents, needed).classes);
    if (!verdict.ok && verdict.gate === "EGRESS_POLICY_NOT_CONFIGURED") refuse("EGRESS_POLICY_DENIED", EGRESS_NOT_CONFIGURED_MESSAGE.replace("nothing was sent", "nothing was returned"));
    if (!verdict.ok && verdict.gate === "EGRESS_POLICY_DENIED") refuse("EGRESS_POLICY_DENIED", `The egress policy does not allow ${verdict.classes.join(", ")} for this provider; nothing was returned.`);
    if (!verdict.ok && verdict.gate === "EGRESS_CONSENT_REQUIRED") refuse("EGRESS_CONSENT_REQUIRED", `Allow ${verdict.classes.join(", ")} for this provider first; nothing was returned.`);
    return entry.profile.limits.max_context_tokens;
  }
}
