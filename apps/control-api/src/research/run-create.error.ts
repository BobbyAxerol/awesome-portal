/** P10's fixed same-origin command vocabulary. */
export class ResearchRunCreateError extends Error {
  constructor(
    readonly code:
      | "RESEARCH_RUN_CREATE_INVALID"
      | "RESEARCH_RUN_CREATE_FORBIDDEN"
      | "RESEARCH_RUN_PREFLIGHT_NOT_READY"
      | "RESEARCH_RUN_PREFLIGHT_STALE"
      | "RESEARCH_RUN_ALPHA_NOT_ACTIVE"
      | "RESEARCH_RUN_EXECUTION_ADAPTER_UNAVAILABLE"
      | "RESEARCH_RUN_PRODUCER_UNAVAILABLE"
      | "RESEARCH_RUN_TRANSPORT_UNKNOWN"
      | "RESEARCH_RUN_UPSTREAM_REJECTED"
      | "RESEARCH_RUN_NOT_FOUND"
      | "RESEARCH_RUN_REPRODUCTION_CONFLICT"
      // A3 U-R1 (BR-67): the client intent is already bound to a different request (was collapsed into CREATE_INVALID).
      | "RESEARCH_RUN_INTENT_CONFLICT",
    message: string,
    readonly status: 400 | 403 | 404 | 409 | 502 | 503,
  ) {
    super(message);
    this.name = "ResearchRunCreateError";
  }
}
