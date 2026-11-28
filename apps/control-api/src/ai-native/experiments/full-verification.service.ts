/**
 * A3 W2D (A3 §7.1, §7.2, §7.6) · the full verification an experiment records
 * for the run its probe linked.
 *
 * `Send to full verification` (05) opens New Run with the probe run's
 * declaration; the person chooses the native protocol there and Research
 * creates the run with `lineage: CLONE_OF <probe run>`. Back on 05 the person
 * records that run on the experiment (`POST experiments/{id}/full-verifications`).
 * The experiment axis, the experiment read and the agent's `experiments.read`
 * then name it as the experiment's verification, and its evidence is read in
 * the recorded lane like any other run.
 *
 * Before anything is written the server reads, as the actor and in this order:
 *  1. the experiment (owner only, the V1 write rule) and that `parent_run_id`
 *     is a run one of its commands linked (`linkedRunsOfExperiment`), with the
 *     revision and node of that command;
 *  2. both runs' requested specs (`AI_NATIVE_RUN_ADMISSION.requestedSpec`, the
 *     scope-only read the dispatcher's link verify uses): the run exists, the
 *     actor reads it, it binds the same AlphaVersion as the probe run, and its
 *     protocol / mode / schedule / execution profile are copied verbatim;
 *  3. the Research attempt lineage of that Alpha (`ResearchLineageService.read`,
 *     newest page first, at most `LINEAGE_PAGES` pages): the run's attempt is a
 *     child of the probe run's attempt with no SIBLING_OF / REPRODUCTION
 *     relation, i.e. the CLONE_OF edge Research stored at create.
 * A refusal at any step writes nothing. A repeat for the same (experiment, run)
 * answers the row already recorded (`replayed: true`); the idempotency key is
 * the experiments' command receipt, as on every other write.
 *
 * What it never does: create, start, cancel or change a run; choose a lane or
 * protocol for the person; read evidence (the axis derives that from persisted
 * read receipts only); or record a run whose relation it could not read.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { ResearchLineageService } from "../../research/lineage.service";
import { CONTROL_API_CONFIG } from "../../tokens";
import { AiNativeError, type AiNativeErrorStatus } from "../ai-native.error";
import { AiNativeClock } from "../clock";
import { newAiNativeId } from "../ids";
import { sha256Digest } from "../context/canonical";
import { AI_NATIVE_EXPERIMENT_LIMITS, type AiNativeFullVerificationReceipt, type AiNativeFullVerificationRecordRequest } from "./experiments.contract";
import { experimentSubject } from "./experiments.events";
import { AiNativeExperimentsService, writableExperiment } from "./experiments.service";
import { AI_NATIVE_EXPERIMENTS_STORE, AiNativeExperimentsConcurrentWrite, type AiNativeExperimentsStore, type FullVerificationRow } from "./experiments.store";
import { AI_NATIVE_RUN_ADMISSION, type AiNativeRunAdmission } from "./dispatch/run-admission.port";
import { LINEAGE_PAGES, protocolOf, relationIn, toFullVerification } from "./full-verification.logic";

const OPERATION_ID = "aiNativeExperimentFullVerificationRecordV1" as const;

type Actor = { actorUserId: string; workspaceId: string };
type Protocol = FullVerificationRow["protocol"];

/** The facts of one requested-spec read the record needs, or why it could not be read. */
type SpecFacts = { alphaId: string | null; alphaVersionId: string | null; protocol: Protocol | null };

function refuse(code: "FULL_VERIFICATION_RUN_NOT_READABLE" | "FULL_VERIFICATION_PARENT_NOT_LINKED" | "FULL_VERIFICATION_NOT_A_CLONE"
  | "FULL_VERIFICATION_VERSION_MISMATCH" | "FULL_VERIFICATION_LINEAGE_NOT_READABLE", message: string, status: AiNativeErrorStatus): AiNativeError {
  return new AiNativeError(code, message, status);
}

@Injectable()
export class AiNativeFullVerificationService {
  constructor(
    @Inject(AI_NATIVE_EXPERIMENTS_STORE) private readonly store: AiNativeExperimentsStore,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Inject(CONTROL_API_CONFIG) private readonly config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_EXPERIMENTS">,
    @Inject(AiNativeExperimentsService) private readonly experiments: Pick<AiNativeExperimentsService, "invalidate">,
    /* The scope-only requested-spec read (absent → the run is not readable here, nothing is recorded). */
    @Optional() @Inject(AI_NATIVE_RUN_ADMISSION) private readonly admission: Pick<AiNativeRunAdmission, "requestedSpec"> | null = null,
    /* The Research attempt lineage (absent or off → the relation is not readable, nothing is recorded). */
    @Optional() @Inject(ResearchLineageService) private readonly lineage: Pick<ResearchLineageService, "read"> | null = null,
  ) {}

  async record(actor: Actor, experimentId: string, request: AiNativeFullVerificationRecordRequest): Promise<{ receipt: AiNativeFullVerificationReceipt; replayed: boolean }> {
    if (this.config.FEATURE_AI_NATIVE !== "true" || this.config.FEATURE_AI_NATIVE_EXPERIMENTS !== "true") {
      throw new AiNativeError("AI_NATIVE_EXPERIMENTS_NOT_ENABLED", "AI Native resource was not found.", 404);
    }
    const digest = sha256Digest({ operation: OPERATION_ID, experiment_id: experimentId, run_id: request.run_id, parent_run_id: request.parent_run_id, lane: request.lane });
    if (request.run_id === request.parent_run_id) throw refuse("FULL_VERIFICATION_NOT_A_CLONE", "A run cannot verify itself.", 409);

    /* 1 · the experiment, its link of the parent run, and anything already recorded (database only). */
    const linked = await this.store.withActor(actor, "read", async (tx) => {
      const prior = await tx.findCommandReceipt(actor.workspaceId, request.idempotency_key);
      if (prior) {
        if (prior.operation_id !== OPERATION_ID || prior.request_digest !== digest) {
          throw new AiNativeError("AI_NATIVE_IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request.", 409);
        }
        return { replay: prior.response as AiNativeFullVerificationReceipt };
      }
      const experiment = await writableExperiment(tx, actor, experimentId);
      const existing = (await tx.fullVerificationsOfExperiments?.([experimentId], AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax)) ?? [];
      const same = existing.find((row) => row.run_id === request.run_id) ?? null;
      if (same) return { recorded: same };
      if (!tx.insertFullVerification) throw refuse("FULL_VERIFICATION_LINEAGE_NOT_READABLE", "Full verifications are not recordable in this deployment.", 503);
      const link = (await tx.linkedRunsOfExperiment(experimentId)).find((row) => row.run_id === request.parent_run_id) ?? null;
      if (link === null) throw refuse("FULL_VERIFICATION_PARENT_NOT_LINKED", "That parent run is not a run this experiment linked.", 409);
      const command = await tx.getCommand(link.command_id);
      const node = command ? await tx.getPlanNode(command.node_id) : null;
      if (!command || !node) throw refuse("FULL_VERIFICATION_PARENT_NOT_LINKED", "That parent run is not a run this experiment linked.", 409);
      return { link: { command_id: command.command_id, node_id: node.node_id, plan_revision_id: node.plan_revision_id }, sessionId: experiment.session_id };
    });
    if ("replay" in linked && linked.replay) return { receipt: { ...linked.replay, replayed: true }, replayed: true };
    if ("recorded" in linked && linked.recorded) return { receipt: this.receiptOf(linked.recorded, true), replayed: true };
    const { link, sessionId } = linked as { link: { command_id: string; node_id: string; plan_revision_id: string }; sessionId: string | null };

    /* 2 · both requested specs, as the actor (scope only). */
    const [run, parent] = await Promise.all([this.specFacts(actor, request.run_id), this.specFacts(actor, request.parent_run_id)]);
    if (run.alphaVersionId === null || run.alphaId === null) throw refuse("FULL_VERIFICATION_RUN_NOT_READABLE", "AI Native resource was not found.", 404);
    if (parent.alphaVersionId === null) throw refuse("FULL_VERIFICATION_LINEAGE_NOT_READABLE", "The probe run's requested spec is not readable right now.", 503);
    if (run.alphaVersionId !== parent.alphaVersionId) throw refuse("FULL_VERIFICATION_VERSION_MISMATCH", "That run binds another AlphaVersion than the probe run.", 409);
    if (run.protocol === null) throw refuse("FULL_VERIFICATION_RUN_NOT_READABLE", "That run's requested spec names no protocol, mode and schedule.", 422);

    /* 3 · the CLONE_OF edge Research stored, read from its attempt lineage. */
    const relation = await this.relationOf(actor, run.alphaId, request.run_id, request.parent_run_id);
    if (relation === "NOT_FOUND") throw refuse("FULL_VERIFICATION_LINEAGE_NOT_READABLE", "The Research lineage of those runs is not readable right now.", 503);
    if (relation === "OTHER") throw refuse("FULL_VERIFICATION_NOT_A_CLONE", "That run is not a copy of the probe run.", 409);

    /* 4 · one row, under the experiment lock; a concurrent record of the same run answers the row it wrote. */
    const row: FullVerificationRow = {
      verification_id: newAiNativeId("fvr"), workspace_id: actor.workspaceId, experiment_id: experimentId, ...link,
      parent_run_id: request.parent_run_id, run_id: request.run_id, relation: "CLONE_OF", alpha_version_id: run.alphaVersionId,
      lane: request.lane, protocol: run.protocol, actor_user_id: actor.actorUserId, recorded_at_utc_ms: this.clock.now(),
    };
    try {
      await this.store.withActor(actor, "write", async (tx) => {
        await tx.lockExperiment(experimentId);
        await writableExperiment(tx, actor, experimentId);
        await tx.insertFullVerification!(row);
        const receipt = this.receiptOf(row, false);
        await tx.insertCommandReceipt({ workspace_id: actor.workspaceId, idempotency_key: request.idempotency_key, operation_id: OPERATION_ID,
          actor_user_id: actor.actorUserId, request_digest: digest, response: receipt as unknown as Record<string, unknown>, created_at_utc_ms: row.recorded_at_utc_ms });
        await tx.insertAudit({ audit_id: newAiNativeId("aud"), workspace_id: actor.workspaceId, actor_user_id: actor.actorUserId, operation_id: OPERATION_ID,
          effect_class: "RECORD_FULL_VERIFICATION", target_ref: `${experimentId}/${request.run_id}`.slice(0, 200), outcome: "APPLIED", reason_code: null,
          created_at: row.recorded_at_utc_ms });
      });
    } catch (error) {
      if (!(error instanceof AiNativeExperimentsConcurrentWrite)) throw error;
      const won = await this.store.withActor(actor, "read", async (tx) =>
        ((await tx.fullVerificationsOfExperiments?.([experimentId], AI_NATIVE_EXPERIMENT_LIMITS.revisionHeadersMax)) ?? []).find((item) => item.run_id === request.run_id) ?? null);
      if (won === null) throw error;
      return { receipt: this.receiptOf(won, true), replayed: true };
    }
    if (sessionId) await this.experiments.invalidate(actor, sessionId, experimentSubject(experimentId));
    return { receipt: this.receiptOf(row, false), replayed: false };
  }

  private receiptOf(row: FullVerificationRow, replayed: boolean): AiNativeFullVerificationReceipt {
    return { schema_version: "ai_native.full_verification_record.v1", verification: toFullVerification(row), replayed };
  }

  private async specFacts(actor: Actor, runId: string): Promise<SpecFacts> {
    const none: SpecFacts = { alphaId: null, alphaVersionId: null, protocol: null };
    if (!this.admission) return none;
    const read = await this.admission.requestedSpec({ workspaceId: actor.workspaceId, actorUserId: actor.actorUserId }, runId).catch(() => ({ kind: "FAILED" as const }));
    if (read.kind !== "OK" || read.body.run_id !== runId) return none;
    const body = read.body;
    return {
      alphaId: body.alpha_id ?? null,
      alphaVersionId: body.alpha_version_id ?? null,
      protocol: protocolOf(body.requested_spec as Record<string, unknown> | null, body.execution_profile_id ?? null),
    };
  }

  private async relationOf(actor: Actor, alphaId: string, runId: string, parentRunId: string): Promise<"CLONE_OF" | "OTHER" | "NOT_FOUND"> {
    if (!this.lineage) return "NOT_FOUND";
    const scope = { workspaceId: actor.workspaceId, actorUserId: actor.actorUserId };
    let cursor: string | undefined;
    /* Both attempts may sit on different pages: they are gathered across the pages read, then judged once. */
    const seen: Parameters<typeof relationIn>[0][number][] = [];
    for (let page = 0; page < LINEAGE_PAGES; page += 1) {
      const body = await this.lineage.read(scope, alphaId, { limit: 128, ...(cursor ? { cursor } : {}) }).catch(() => null);
      if (body === null) return "NOT_FOUND";
      seen.push(...body.attempts);
      const verdict = relationIn(seen, runId, parentRunId);
      if (verdict !== "NOT_FOUND") return verdict;
      cursor = body.coverage.older_cursor ?? undefined;
      if (!cursor) return "NOT_FOUND";
    }
    return "NOT_FOUND";
  }
}
