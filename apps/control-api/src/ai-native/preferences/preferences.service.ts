/**
 * S12-P2B · server-side user preferences (A2 §13.7; DX-P2B-05).
 *
 * The preferences of the authenticated actor: one read, one keyed save. The
 * key of every row is the actor's user id, so a user switch or a logout
 * (another Portal session) can never answer user A's values to user B; the
 * ETag folds the user id in, so a cached body never validates across users.
 *
 * Bounds of a save (never a grant):
 * - budget defaults: inside the analysis_v1 profile caps and today's
 *   `AI_NATIVE_BATCH_MAX_NODES`; above a limit is 422
 *   `AI_NATIVE_PREFERENCE_OUT_OF_LIMIT` with the field and the limit. A read
 *   reports `budget_effective` = min(saved, today's limit) and names the
 *   clamped fields when a limit was lowered after the save;
 * - model profile: only a profile the capability read admits for this actor
 *   now (the same selection rule as a session preference); provider off or a
 *   profile not admitted is 409 `PROVIDER_PROFILE_NOT_ADMITTED`. A read
 *   reports the saved profile against the actor's last capability read
 *   (`lastRead`, no bridge call); the profile is never applied to a session
 *   server-side (the session preference route re-checks it when the browser
 *   pre-fills it).
 *
 * What it never does: widen a limit, grant or infer a permission, select a
 * provider profile for a session, read or write another user's revision,
 * update or delete a revision, or keep a PortalUser.
 */

import type { AnalysisBudgetPreference } from "../analysis/effective-budget"; // A3-E
import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { sha256Digest } from "../context/canonical";
import { newAiNativeId } from "../ids";
import { AiNativeMemoryError } from "../memory/memory.http";
import { AiNativeCapabilityService } from "../provider/capability.service";
import { etagOf } from "../session.service";
import {
  AI_NATIVE_EMPTY_PREFERENCE_VALUES,
  AI_NATIVE_PREFERENCE_BUDGET_CEILINGS,
  AI_NATIVE_PREFERENCE_BUDGET_FIELDS,
  type AiNativePreferenceBudgetField,
  type AiNativeUserPreferences,
  type AiNativeUserPreferencesSaveRequest,
  type AiNativeUserPreferencesSaveResult,
  AiNativeUserPreferencesSaveResultSchema,
  AiNativeUserPreferencesSchema,
  type AiNativeUserPreferenceValues,
} from "./preferences.contract";
import { AI_NATIVE_PREFERENCES_STORE, type AiNativePreferencesStore, type UserPreferenceRevisionRow } from "./preferences.store";

const SAVE_OPERATION_ID = "aiNativeUserPreferencesSaveV1" as const;

export type PreferencesConfig = Partial<Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_PROVIDER" | "AI_NATIVE_BATCH_MAX_NODES">>;

export interface PreferencesActor {
  actorUserId: string;
  /** The Portal session's workspace (capability reads are per workspace + actor; the row key stays the user). */
  workspaceId: string;
}

/** The request digest of a save (operation, user and the body without its key). */
export function preferencesRequestDigest(userId: string, request: AiNativeUserPreferencesSaveRequest): string {
  return sha256Digest({ operation_id: SAVE_OPERATION_ID, target: userId, body: { expected_seq: request.expected_seq, values: request.values } });
}

@Injectable()
export class AiNativePreferencesService {
  constructor(
    @Inject(AI_NATIVE_PREFERENCES_STORE) private readonly store: AiNativePreferencesStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(CONTROL_API_CONFIG) private readonly config: PreferencesConfig | null = null,
    /* Absent, or its flag off → a saved model profile reads UNKNOWN / PROVIDER_NOT_ENABLED and a non-null save is refused. */
    @Optional() @Inject(AiNativeCapabilityService) private readonly capabilities: Pick<AiNativeCapabilityService, "enabled" | "read" | "lastRead" | "select"> | null = null,
  ) {}

  enabled(): boolean {
    return this.config?.FEATURE_AI_NATIVE === "true";
  }

  /** Today's limits of each budget default (never above the profile caps). */
  limits(): Record<AiNativePreferenceBudgetField, number> {
    const nodes = this.config?.AI_NATIVE_BATCH_MAX_NODES ?? AI_NATIVE_PREFERENCE_BUDGET_CEILINGS.batch_max_nodes;
    return {
      analysis_cpu_ms: AI_NATIVE_PREFERENCE_BUDGET_CEILINGS.analysis_cpu_ms,
      analysis_wall_ms: AI_NATIVE_PREFERENCE_BUDGET_CEILINGS.analysis_wall_ms,
      analysis_max_bars: AI_NATIVE_PREFERENCE_BUDGET_CEILINGS.analysis_max_bars,
      batch_max_nodes: Math.min(nodes, AI_NATIVE_PREFERENCE_BUDGET_CEILINGS.batch_max_nodes),
    };
  }

  /**
   * A3-E (A3 §11.3, `AI_NATIVE_BUDGET_PREFERENCES`): the analysis bounds the analysis service resolves every request against, as a
   * read reports them (`budget_effective` = min(saved, today's limit), null = not set) with the revision seq. Never a grant.
   */
  async analysisBudgetOf(actorUserId: string): Promise<AnalysisBudgetPreference> {
    const head = await this.store.head(actorUserId);
    const limits = this.limits();
    const saved = (head?.values ?? AI_NATIVE_EMPTY_PREFERENCE_VALUES).budget_defaults;
    const bound = (field: "analysis_cpu_ms" | "analysis_wall_ms" | "analysis_max_bars") => saved[field] === null ? null : Math.min(saved[field]!, limits[field]);
    return { seq: head?.seq ?? 0, analysis_cpu_ms: bound("analysis_cpu_ms"), analysis_wall_ms: bound("analysis_wall_ms"), analysis_max_bars: bound("analysis_max_bars") };
  }

  async read(actor: PreferencesActor): Promise<{ body: AiNativeUserPreferences; etag: string }> {
    if (!this.enabled()) throw AiNativeError.notFound("AI_NATIVE_NOT_ENABLED");
    const head = await this.store.head(actor.actorUserId);
    const body = this.project(actor, head);
    return { body, etag: body.etag };
  }

  async save(actor: PreferencesActor, request: AiNativeUserPreferencesSaveRequest): Promise<AiNativeUserPreferencesSaveResult> {
    if (!this.enabled()) throw AiNativeError.notFound("AI_NATIVE_NOT_ENABLED");
    const digest = preferencesRequestDigest(actor.actorUserId, request);
    const replay = await this.replayOf(actor, request.idempotency_key, digest);
    if (replay) return replay;
    this.assertWithinLimits(request.values);
    await this.assertProfileAdmitted(actor, request.values.model_profile_ref);
    const head = await this.store.head(actor.actorUserId);
    const current = head?.seq ?? 0;
    if (request.expected_seq !== current) throw this.conflict(current);
    const row: UserPreferenceRevisionRow = {
      revision_id: newAiNativeId("upr"),
      user_id: actor.actorUserId,
      workspace_id: actor.workspaceId,
      seq: current + 1,
      values: request.values,
      idempotency_key: request.idempotency_key,
      request_digest: digest,
      created_at_utc_ms: this.clock.now(),
    };
    const appended = await this.store.append(row);
    if (appended !== "APPENDED") {
      // A concurrent save took the seq or the key: an identical concurrent save is a replay, anything else the CAS conflict.
      const raced = await this.replayOf(actor, request.idempotency_key, digest);
      if (raced) return raced;
      throw this.conflict((await this.store.head(actor.actorUserId))?.seq ?? current);
    }
    return AiNativeUserPreferencesSaveResultSchema.parse({ schema_version: "ai_native.user_preferences_save.v1", preferences: this.project(actor, row), replayed: false });
  }

  /** The stored revision of an earlier identical save (projected as of now), a typed 409 for the same key with another body, or null. */
  private async replayOf(actor: PreferencesActor, key: string, digest: string): Promise<AiNativeUserPreferencesSaveResult | null> {
    const prior = await this.store.byKey(actor.actorUserId, key);
    if (!prior) return null;
    if (prior.request_digest !== digest) {
      throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
    }
    return AiNativeUserPreferencesSaveResultSchema.parse({ schema_version: "ai_native.user_preferences_save.v1", preferences: this.project(actor, prior), replayed: true });
  }

  private conflict(current: number): AiNativeMemoryError {
    return new AiNativeMemoryError("AI_NATIVE_PREFERENCES_REVISION_CONFLICT", "Your preferences changed since you read them; reload and save again.", 409,
      { current_preferences_seq: current });
  }

  private assertWithinLimits(values: AiNativeUserPreferenceValues): void {
    const limits = this.limits();
    for (const field of AI_NATIVE_PREFERENCE_BUDGET_FIELDS) {
      const value = values.budget_defaults[field];
      if (value !== null && value > limits[field]) {
        throw new AiNativeMemoryError("AI_NATIVE_PREFERENCE_OUT_OF_LIMIT", "A budget default is above today's limit.", 422,
          { field_path: `budget_defaults.${field}`, limit: limits[field] });
      }
    }
  }

  private async assertProfileAdmitted(actor: PreferencesActor, ref: string | null): Promise<void> {
    if (ref === null) return;
    const refused = () => new AiNativeError("PROVIDER_PROFILE_NOT_ADMITTED", "This provider profile is not admitted for you in this workspace.", 409);
    if (!this.capabilities || !this.capabilities.enabled()) throw refused();
    const read = await this.capabilities.read(actor.workspaceId, actor.actorUserId);
    const selection = this.capabilities.select(read, ref);
    if (!selection.ok) throw refused();
  }

  private modelProfileOf(actor: PreferencesActor, ref: string | null): AiNativeUserPreferences["model_profile"] {
    if (ref === null) return { ref: null, state: "NOT_SET", reason: null };
    if (!this.capabilities || !this.capabilities.enabled()) return { ref, state: "UNKNOWN", reason: "PROVIDER_NOT_ENABLED" };
    const read = this.capabilities.lastRead(actor.workspaceId, actor.actorUserId);
    if (!read) return { ref, state: "UNKNOWN", reason: "CAPABILITIES_NOT_READ" };
    return read.profiles.some((entry) => entry.admitted && entry.profile.model_profile_ref === ref)
      ? { ref, state: "ADMITTED", reason: null }
      : { ref, state: "NOT_ADMITTED", reason: "NOT_IN_ADMITTED_PROFILES" };
  }

  private project(actor: PreferencesActor, row: UserPreferenceRevisionRow | null): AiNativeUserPreferences {
    const values = row?.values ?? AI_NATIVE_EMPTY_PREFERENCE_VALUES;
    const limits = this.limits();
    const effective = {} as Record<AiNativePreferenceBudgetField, number | null>;
    const clamped: AiNativePreferenceBudgetField[] = [];
    for (const field of AI_NATIVE_PREFERENCE_BUDGET_FIELDS) {
      const saved = values.budget_defaults[field];
      effective[field] = saved === null ? null : Math.min(saved, limits[field]);
      if (saved !== null && saved > limits[field]) clamped.push(field);
    }
    const stable = {
      schema_version: "ai_native.user_preferences.v1" as const,
      user_id: actor.actorUserId,
      seq: row?.seq ?? 0,
      values,
      model_profile: this.modelProfileOf(actor, values.model_profile_ref),
      budget_limits: limits,
      budget_effective: effective,
      budget_clamped: clamped,
      grants: "NONE" as const,
      updated_at_utc_ms: row?.created_at_utc_ms ?? null,
    };
    return AiNativeUserPreferencesSchema.parse({ ...stable, etag: etagOf("preferences", [actor.actorUserId, stable]), as_of_utc_ms: this.clock.now() });
  }
}
