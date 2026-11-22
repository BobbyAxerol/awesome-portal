/**
 * S12-P2A (QF-04-14, A2 §5.1 / §9.6) · who the background runner acts for.
 *
 * The runner continues a person's consented batch (their START row) while no
 * page is open. It never fabricates a PortalUser and never impersonates
 * anyone: at each step it re-reads that same person, by id, from the Portal
 * user store through the existing public read the auth and admin services
 * use (`UsersRepository.findById`, `src/repos/users.ts`, read-only, current
 * role / status / archive / password-change state), and passes the result
 * to the one route-12 call of that step only (nothing keeps it, like Q-02).
 * `runnerActorRefusal` (runner.logic.ts) refuses a person who is gone,
 * inactive, archived, pending a password change, or not ADMIN where REAL run
 * admission requires it; workspace membership is re-checked by the
 * experiments unit of the step (neutral 404 → `ACTOR_NOT_MEMBER`), and the
 * continuation rule 1b stops a consent whose membership ended.
 *
 * Binding: `AI_NATIVE_RUNNER_ACTOR_RESOLVER` → `PortalUserRunnerActorResolver`
 * over the Control API pool. Unbound → the runner reports NOT_DEPLOYED
 * `RUNNER_ACTOR_RESOLVER_ABSENT` and never steps (fail-closed).
 */

import { Inject, Injectable } from "@nestjs/common";
import type { Pool } from "pg";

import type { PortalUser } from "../../../domain";
import { UsersRepository } from "../../../repos/users";
import { CONTROL_API_POOL } from "../../../tokens";

/** DI token of the runner's actor resolver (optional; unbound = background runner NOT_DEPLOYED). */
export const AI_NATIVE_RUNNER_ACTOR_RESOLVER = Symbol("AI_NATIVE_RUNNER_ACTOR_RESOLVER");

export interface AiNativeRunnerActorResolver {
  /** The Portal user with this id as it is now (read-only), or null when there is none. */
  resolve(userId: string): Promise<PortalUser | null>;
}

@Injectable()
export class PortalUserRunnerActorResolver implements AiNativeRunnerActorResolver {
  private readonly users: UsersRepository;

  constructor(@Inject(CONTROL_API_POOL) pool: Pool) {
    this.users = new UsersRepository(pool);
  }

  resolve(userId: string): Promise<PortalUser | null> {
    return this.users.findById(userId);
  }
}
