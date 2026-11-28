/**
 * S12-P30 (BR-20, DX-323) · the person a reader answers for.
 *
 * Two Research reads take a `PortalUser`: the alpha registry (the role decides
 * `may_activate` and the run admission precheck) and the engine atlas (the
 * private client signs the person's principal). The agent runs for one person,
 * so the reader re-reads that person by id, from the Portal user store, through
 * the resolver the batch runner already uses (`UsersRepository.findById`,
 * read-only) and passes the result to that one call. A person who is gone, not
 * ACTIVE, archived or pending a password change reads nothing. A resolver that
 * cannot answer is a typed UNAVAILABLE.
 *
 * What is checked is the account, not a sign-in. Neither the tool context nor
 * the resolver knows a Portal session, so a turn still running after the person
 * logged out, or after that session expired, reads as the person with their
 * current role, as the batch runner and every scope-only reader do. Nothing
 * reaches that person that their own routes refuse; whether such a turn should
 * stop is the owner's ruling (DX-P30C-5).
 *
 * What it never does: fabricate a user, keep one past the call, widen a role
 * (no read here asks for ADMIN; the upstream decides what the role may see), or
 * take the id from anything but the session owner in the tool context.
 */

import type { PortalUser } from "../../../domain";
import type { AiNativeRunnerActorResolver } from "../../experiments/dispatch/runner-actor";
import { runnerActorRefusal } from "../../experiments/runner.logic";
import { AiNativeReadError } from "./receipt";

/** The person as they are now, or null when no read may be made for them or no resolver is bound. */
export async function readerPerson(actors: Pick<AiNativeRunnerActorResolver, "resolve"> | null, actorUserId: string): Promise<PortalUser | null> {
  if (!actors) return null;
  let person: PortalUser | null;
  try {
    person = await actors.resolve(actorUserId);
  } catch {
    throw new AiNativeReadError("UNAVAILABLE");
  }
  // "FIXTURE": the runtime that needs no ADMIN, a read creates no run.
  return runnerActorRefusal(person, "FIXTURE") === null ? person : null;
}
