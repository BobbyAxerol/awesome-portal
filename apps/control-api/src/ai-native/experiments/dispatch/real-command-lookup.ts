/**
 * A3 U-R1 (BR-14, BR-63, BR-67) · REAL binding of `AI_NATIVE_RUN_COMMAND_LOOKUP`:
 * the producer's own server-only intent lookup
 * (`ResearchRunCreateService.intentOutcome`, read under the intent lock the
 * P10 acceptance takes), called scope-only with the tokens this command sent.
 *
 * Mapping: BOUND → FOUND (run id + dispatch state verbatim); FOREIGN →
 * NOT_ADMITTED `INTENT_BOUND_ELSEWHERE`; INCOMPLETE → NOT_ADMITTED
 * `INTENT_HELD_WITHOUT_RUN`; NOT_BOUND closed → NOT_ADMITTED `INTENT_CLOSED`;
 * NOT_BOUND open → OPEN with the latest live expiry. A 403 (the actor is no
 * longer a member) → UNAVAILABLE `LOOKUP_NOT_AUTHORIZED`; a 409 / 503 →
 * UNAVAILABLE `LOOKUP_RETRY`; anything untyped → UNAVAILABLE `LOOKUP_FAILED`.
 * "Not readable" is never "not created".
 *
 * What it never does: take a PortalUser, write, retry, or answer for a
 * command of the other runtime (the module binds it for REAL only).
 */

import { Inject, Injectable } from "@nestjs/common";

import type { ResearchScope } from "../../../research/contracts";
import { ResearchRunCreateService } from "../../../research/run-create.service";
import { upstreamRefusal, type AiNativeRunCommandLookup, type CommandLookupResult } from "./run-admission.port";

/** The tokens one lookup names at most (`RESEARCH_RUN_INTENT_LOOKUP_TOKENS_MAX`). */
export const COMMAND_LOOKUP_TOKENS_MAX = 32;

@Injectable()
export class RealCommandLookup implements AiNativeRunCommandLookup {
  constructor(@Inject(ResearchRunCreateService) private readonly runs: Pick<ResearchRunCreateService, "intentOutcome">) {}

  async byClientIntent(scope: ResearchScope, clientIntentId: string, sent?: { preflightTokens: readonly string[] }): Promise<CommandLookupResult> {
    const tokens = [...new Set(sent?.preflightTokens ?? [])];
    if (tokens.length > COMMAND_LOOKUP_TOKENS_MAX) return { kind: "UNAVAILABLE", reason_code: "LOOKUP_TOKENS_OVER_LIMIT" };
    try {
      const answer = await this.runs.intentOutcome(scope, { clientIntentId, preflightTokens: tokens });
      switch (answer.state) {
        case "BOUND":
          return { kind: "FOUND", run_id: answer.runId, dispatch_state: answer.dispatchState };
        case "FOREIGN":
          return { kind: "NOT_ADMITTED", proof: "INTENT_BOUND_ELSEWHERE" };
        case "INCOMPLETE":
          return { kind: "NOT_ADMITTED", proof: "INTENT_HELD_WITHOUT_RUN" };
        case "NOT_BOUND":
          return answer.closed || answer.openUntilUtcMs === null
            ? { kind: "NOT_ADMITTED", proof: "INTENT_CLOSED" }
            : { kind: "OPEN", open_until_utc_ms: answer.openUntilUtcMs };
      }
    } catch (error) {
      const refused = upstreamRefusal(error);
      if (refused.kind === "REFUSED") return { kind: "UNAVAILABLE", reason_code: refused.status === 403 ? "LOOKUP_NOT_AUTHORIZED" : "LOOKUP_RETRY" };
      return { kind: "UNAVAILABLE", reason_code: "LOOKUP_FAILED" };
    }
  }
}
