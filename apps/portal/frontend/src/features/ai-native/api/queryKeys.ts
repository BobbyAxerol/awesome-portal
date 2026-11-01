/**
 * AI Native Loop — query-key scoping (HF-V1-14, 01_IA §19.1).
 *
 * The Research rule, applied to this module: every key begins with
 * `["ai-native", actor, workspace]`, so a second identity in the same browser
 * can never be served the sessions, snapshot or turns another identity read.
 * Switching identity changes every key at once; the old entries become
 * unreachable without a cache-clear call anyone could forget.
 *
 * The workspace segment is the workspace the server published for this view
 * when it is known, and the explicit sentinel `SESSION_WORKSPACE` when the
 * request leaves it to the server's session default — never an empty string,
 * which would collide across scopes.
 *
 * What this module never does: read actor or workspace from browser storage.
 * Both come from the Portal session and the server's own payloads.
 */

export type ActorId = string;
export type WorkspaceKey = string;

/** The server resolves the workspace from the Portal session (`workspace_id` omitted). */
export const SESSION_WORKSPACE = "@session-workspace";

export type AiNativeQueryKey = readonly (string | number | null)[];

function root(actor: ActorId, workspace: WorkspaceKey): AiNativeQueryKey {
  if (!actor || !workspace) {
    throw new Error("ai-native query keys require both an actor and a workspace");
  }
  return ["ai-native", actor, workspace] as const;
}

export const aiNativeKeys = {
  /** Everything for one actor in one workspace — the invalidation root. */
  scope: (actor: ActorId, workspace: WorkspaceKey) => root(actor, workspace),

  sessions: (actor: ActorId, workspace: WorkspaceKey) => [...root(actor, workspace), "sessions"] as const,

  /** One read model per session + view context (API_AND_TOOL §4). */
  snapshot: (actor: ActorId, workspace: WorkspaceKey, sessionId: string, viewContextId: string) =>
    [...root(actor, workspace), "snapshot", sessionId, viewContextId] as const,

  usage: (actor: ActorId, workspace: WorkspaceKey, sessionId: string) =>
    [...root(actor, workspace), "usage", sessionId] as const,

  activity: (actor: ActorId, workspace: WorkspaceKey, sessionId: string) =>
    [...root(actor, workspace), "activity", sessionId] as const,

  /** S2 wave 2: one alpha's research profile (observations, assessments, decisions). */
  profile: (actor: ActorId, workspace: WorkspaceKey, alphaId: string) =>
    [...root(actor, workspace), "profile", alphaId] as const,

  /** S2 wave 2: the exposure ledger of one session. */
  exposures: (actor: ActorId, workspace: WorkspaceKey, sessionId: string) =>
    [...root(actor, workspace), "exposures", sessionId] as const,

  /** 05: the browser's own Research reads of one run (Evidence Hub, current-source evidence, requested spec). */
  research: (actor: ActorId, workspace: WorkspaceKey, which: "hub" | "current-source" | "requested-spec" | "equity-sample" /* S12-P24 */ | "transitions" /* S12-P29 */, runId: string) =>
    [...root(actor, workspace), "research", which, runId] as const,

  /** Capability reads 00 borrows from Research (Atlas, dataset catalog). */
  capability: (actor: ActorId, workspace: WorkspaceKey, which: "atlas" | "datasets") =>
    [...root(actor, workspace), "capability", which] as const,

  /* S3 · 02 Write indicator, Path B (analysis). */

  /** One market context binding (`mkt_…`), as the server persisted it. */
  marketBinding: (actor: ActorId, workspace: WorkspaceKey, bindingRef: string) =>
    [...root(actor, workspace), "market", bindingRef] as const,

  /** One bounded bars page of a binding; `@first` is the page without a cursor. */
  marketBars: (actor: ActorId, workspace: WorkspaceKey, bindingRef: string, cursor: string | null) =>
    [...root(actor, workspace), "market", bindingRef, "bars", cursor ?? "@first"] as const,

  /** The analyses of one session (newest first, one page). */
  analyses: (actor: ActorId, workspace: WorkspaceKey, sessionId: string) =>
    [...root(actor, workspace), "analyses", sessionId] as const,

  /** One analysis with its attempts, artifacts, usage and coverage. */
  analysis: (actor: ActorId, workspace: WorkspaceKey, analysisId: string) =>
    [...root(actor, workspace), "analysis", analysisId] as const,

  /** One persisted rows page of an analysis artifact, by the cursor the server published. */
  analysisRows: (actor: ActorId, workspace: WorkspaceKey, analysisId: string, cursor: string) =>
    [...root(actor, workspace), "analysis", analysisId, "rows", cursor] as const,

  // S5-A1 · 04 Verify with QuantBT (experiments, plans, commands)
  /** The experiments of one session (newest first, one page); `@workspace` when no session. */
  experiments: (actor: ActorId, workspace: WorkspaceKey, sessionId: string | null) =>
    [...root(actor, workspace), "experiments", sessionId ?? "@workspace"] as const,

  /** One experiment with its revision headers, approvals, command summaries and probe allowance. */
  experiment: (actor: ActorId, workspace: WorkspaceKey, experimentId: string) =>
    [...root(actor, workspace), "experiment", experimentId] as const,

  /** One immutable plan revision. */
  plan: (actor: ActorId, workspace: WorkspaceKey, planRevisionId: string) =>
    [...root(actor, workspace), "plan", planRevisionId] as const,

  /** One dispatch command read with its live observation (polled with ETag). */
  command: (actor: ActorId, workspace: WorkspaceKey, commandId: string) =>
    [...root(actor, workspace), "command", commandId] as const,
  // end S5-A1

  // S6-A1 · 04 batch (DX-184 explicit selection)
  /** The snapshot of one session + view context read with an explicit selected experiment / node (never persisted, BR-78). */
  selectionSnapshot: (actor: ActorId, workspace: WorkspaceKey, sessionId: string, viewContextId: string, experimentId: string, nodeId: string | null) =>
    [...root(actor, workspace), "snapshot", sessionId, viewContextId, "selection", experimentId, nodeId ?? "@default-node"] as const,
  // end S6-A1

  // S7-A2 · 05 / 06 readout, reviews, lineage, capsules, compactions
  /** The readout of one session scope; `@default` parts mean the server's own selection (DX-184 / DX-200). */
  readout: (actor: ActorId, workspace: WorkspaceKey, sessionId: string, scope: { experimentId: string | null; nodeId: string | null; runId: string | null }) =>
    [...root(actor, workspace), "readout", sessionId, scope.experimentId ?? "@default", scope.nodeId ?? "@default-node", scope.runId ?? "@default-run"] as const,

  /** One review attempt (polled with ETag while GENERATING). */
  review: (actor: ActorId, workspace: WorkspaceKey, reviewId: string) => [...root(actor, workspace), "review", reviewId] as const,

  /** The research lineage of one alpha. */
  lineage: (actor: ActorId, workspace: WorkspaceKey, alphaId: string) => [...root(actor, workspace), "lineage", alphaId] as const,

  /** One capsule manifest (creator only). */
  capsule: (actor: ActorId, workspace: WorkspaceKey, capsuleId: string) => [...root(actor, workspace), "capsule", capsuleId] as const,

  /** The compaction checkpoints of one session. */
  compactions: (actor: ActorId, workspace: WorkspaceKey, sessionId: string) => [...root(actor, workspace), "compactions", sessionId] as const,
  // end S7-A2

  // S11-B4 · capsule list / selection / import, research branches, evaluation scope (06)
  /** The creator's capsules of one session (one page per cursor). */
  capsules: (actor: ActorId, workspace: WorkspaceKey, sessionId: string, cursor: string | null) => [...root(actor, workspace), "capsules", sessionId, cursor ?? "@first"] as const,
  /** The server-bounded capsule selection of one session and alpha. */
  capsuleSelection: (actor: ActorId, workspace: WorkspaceKey, sessionId: string, alphaId: string) => [...root(actor, workspace), "capsule-selection", sessionId, alphaId] as const,
  /** The branches, lineage and branch affordance of one session. */
  branches: (actor: ActorId, workspace: WorkspaceKey, sessionId: string) => [...root(actor, workspace), "branches", sessionId] as const,
  /** The evaluation scope of one session. */
  evaluationScope: (actor: ActorId, workspace: WorkspaceKey, sessionId: string) => [...root(actor, workspace), "evaluation-scope", sessionId] as const,
  // end S11-B4
  // S11-F1 · the session brief (01) and the baseline comparability read (05)
  /** The research brief of one session (head revision, history, `brief.save`). */
  brief: (actor: ActorId, workspace: WorkspaceKey, sessionId: string) => [...root(actor, workspace), "brief", sessionId] as const,
  /** The baseline comparability of one session scope. */
  baselineComparability: (actor: ActorId, workspace: WorkspaceKey, sessionId: string, scope: string) =>
    [...root(actor, workspace), "baseline-comparability", sessionId, scope] as const,
  // end S11-F1

  // S8-A1 · provider capability, consents, actor usage (every screen's Context panel and Details)
  /** Every provider read of one actor in one workspace: the prefix a consent, revoke or switch invalidates. */
  provider: (actor: ActorId, workspace: WorkspaceKey) => [...root(actor, workspace), "provider"] as const,

  /** S8-1: the actor's sanitized capability read for one session (read while Details is open or the switch is offered). */
  providerCapabilities: (actor: ActorId, workspace: WorkspaceKey, sessionId: string) =>
    [...root(actor, workspace), "provider", "capabilities", sessionId] as const,

  /** S8-5: the actor's egress consents in the session's workspace (read while Details is open). */
  providerConsents: (actor: ActorId, workspace: WorkspaceKey, sessionId: string) =>
    [...root(actor, workspace), "provider", "consents", sessionId] as const,

  /** S8-6: the actor's own usage in one workspace (read while Details is open). */
  actorUsage: (actor: ActorId, workspace: WorkspaceKey, workspaceId: string) =>
    [...root(actor, workspace), "provider", "actor-usage", workspaceId] as const,
  // S11-A1 (B4 BR-101): usage totals of one workspace for the scope asked (the server says which scope it applied).
  usageTotals: (actor: ActorId, workspace: WorkspaceKey, workspaceId: string, scope: "ACTOR" | "WORKSPACE") =>
    [...root(actor, workspace), "provider", "usage-totals", workspaceId, scope] as const,
  // end S11-A1
  // end S8-A1

  // S12-P4B
  /** QF-00-07: the Loop Map counts of the reader's own rows in one workspace. */
  loopSummary: (actor: ActorId, workspace: WorkspaceKey) => [...root(actor, workspace), "loop-summary"] as const,
  /** QF-04-14: the continuation runner status of one experiment (polled with ETag while the continuation can move). */
  runnerStatus: (actor: ActorId, workspace: WorkspaceKey, experimentId: string) => [...root(actor, workspace), "runner-status", experimentId] as const,
  /** QF-BE-12: the reader's own preferences (per user, never per workspace: the `USER_SCOPE` sentinel). */
  preferences: (actor: ActorId) => [...root(actor, USER_SCOPE), "preferences"] as const,
  // end S12-P4B
} as const;

/** S12-P4B: the workspace segment of a per-user read (preferences belong to the user, not to a workspace). */
export const USER_SCOPE = "@user";

/** True when a cached key still belongs to the current identity. */
export function belongsToScope(key: AiNativeQueryKey, actor: ActorId, workspace: WorkspaceKey): boolean {
  return key[0] === "ai-native" && key[1] === actor && key[2] === workspace;
}

/** The actor segment: the principal id, or an explicit marker when none is signed in. */
export function actorKey(principalId: string | null | undefined): ActorId {
  return principalId ? principalId : "@no-principal";
}
