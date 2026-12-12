import { AuthRequestError, CSRF_HEADER, csrfTokenFromCookie } from "../../auth/authApi";
import { stepUp } from "./accountApi";

export { newIdempotencyKey } from "./accountApi";

export type ResearchVisibilityScope = "ALL_WORKSPACES" | "SPECIFIC_WORKSPACES";
export type ResearchVisibilityAccessLevel = "READ_ONLY" | "FULL_ACCESS";

export interface ResearchVisibilityGrant {
  grantId: string;
  userId: string;
  username: string;
  displayName: string | null;
  role: string;
  userStatus: string;
  isOwnerAnchor: boolean;
  scope: ResearchVisibilityScope;
  accessLevel: ResearchVisibilityAccessLevel;
  workspaceIds: readonly string[];
  state: "ACTIVE" | "REVOKED";
  note: string | null;
  grantedByUserId: string | null;
  grantedByUsername: string | null;
  grantedAt: string;
  updatedAt: string;
}

export interface ResearchVisibilityUser {
  userId: string;
  username: string;
  displayName: string | null;
  role: string;
  status: string;
  isOwnerAnchor: boolean;
}

export interface ResearchVisibilityWorkspace {
  workspaceId: string;
  name: string;
  ownerUserId: string;
  ownerUsername: string | null;
  runCount: number;
  alphaCount: number;
}

export interface ResearchVisibilityActivityEvent {
  eventId: string;
  grantId: string;
  userId: string;
  username: string | null;
  action: "GRANTED" | "UPDATED" | "REVOKED";
  scope: string | null;
  accessLevel: string | null;
  workspaceIds: readonly string[];
  actorUserId: string | null;
  actorUsername: string | null;
  note: string | null;
  createdAt: string;
}

export interface ResearchVisibilityAdminView {
  grants: readonly ResearchVisibilityGrant[];
  users: readonly ResearchVisibilityUser[];
  workspaces: readonly ResearchVisibilityWorkspace[];
  activity: readonly ResearchVisibilityActivityEvent[];
}

export interface ResearchVisibilityAccessibleWorkspace {
  workspaceId: string;
  name: string;
  ownerUserId: string;
  ownerUsername: string | null;
  accessSource: "MEMBERSHIP" | "OWNER_ANCHOR" | "GRANT";
  accessLevel: "READ_ONLY" | "FULL_ACCESS";
  runCount: number;
  alphaCount: number;
}

export interface ResearchVisibilitySelf {
  userId: string;
  username: string;
  isOwnerAnchor: boolean;
  scope: ResearchVisibilityScope | "OWN_ONLY";
  accessLevel: "NONE" | "READ_ONLY" | "FULL_ACCESS";
  canViewAllWorkspaces: boolean;
  workspaceIds: readonly string[];
  grant: {
    grantId: string;
    scope: ResearchVisibilityScope;
    accessLevel: ResearchVisibilityAccessLevel;
    workspaceIds: readonly string[];
    state: "ACTIVE" | "REVOKED";
    note: string | null;
    grantedAt: string;
    updatedAt: string;
  } | null;
  accessibleWorkspaces: readonly ResearchVisibilityAccessibleWorkspace[];
}

export interface ResearchVisibilityChange {
  outcome: "ISSUED" | "UPDATED" | "REVOKED" | "NO_CHANGE";
  grantId: string;
  username: string;
}

export interface UpsertResearchVisibilityPayload {
  username: string;
  scope: ResearchVisibilityScope;
  accessLevel: ResearchVisibilityAccessLevel;
  workspaceIds?: readonly string[];
  note?: string | null;
}

export interface ResearchVisibilityClient {
  list(): Promise<ResearchVisibilityAdminView>;
  self(): Promise<ResearchVisibilitySelf>;
  upsert(input: UpsertResearchVisibilityPayload, idempotencyKey: string): Promise<ResearchVisibilityChange>;
  revoke(username: string, idempotencyKey: string): Promise<ResearchVisibilityChange>;
  confirmPassword(password: string): Promise<void>;
}

const BASE = "/api/admin/research-visibility";

async function readError(response: Response): Promise<AuthRequestError> {
  let body: { error?: { code?: string; message?: string; request_id?: string }; message?: string; code?: string } | undefined;
  try {
    body = (await response.json()) as typeof body;
  } catch {
    /* non-json error response */
  }
  const code = body?.error?.code ?? body?.code ?? "RESEARCH_VISIBILITY_REQUEST_FAILED";
  const message = body?.error?.message ?? body?.message ?? "The research visibility request could not be completed.";
  const requestId = body?.error?.request_id ?? response.headers.get("x-request-id");
  return new AuthRequestError(response.status, code, message, requestId);
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function parseResearchVisibilityAdminView(raw: unknown): ResearchVisibilityAdminView {
  const root = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!Array.isArray(root.grants) || !Array.isArray(root.users) || !Array.isArray(root.workspaces)) {
    throw new AuthRequestError(502, "RESEARCH_VISIBILITY_MALFORMED", "Malformed research visibility payload.", null);
  }
  const grants = root.grants.map((item): ResearchVisibilityGrant => {
    const r = (item ?? {}) as Record<string, unknown>;
    return {
      grantId: asString(r.grant_id),
      userId: asString(r.user_id),
      username: asString(r.username),
      displayName: asStringOrNull(r.display_name),
      role: asString(r.role, "USER"),
      userStatus: asString(r.user_status, "ACTIVE"),
      isOwnerAnchor: r.is_owner_anchor === true,
      scope: r.scope === "ALL_WORKSPACES" ? "ALL_WORKSPACES" : "SPECIFIC_WORKSPACES",
      accessLevel: r.access_level === "FULL_ACCESS" ? "FULL_ACCESS" : "READ_ONLY",
      workspaceIds: asStringArray(r.workspace_ids),
      state: r.state === "REVOKED" ? "REVOKED" : "ACTIVE",
      note: asStringOrNull(r.note),
      grantedByUserId: asStringOrNull(r.granted_by_user_id),
      grantedByUsername: asStringOrNull(r.granted_by_username),
      grantedAt: asString(r.granted_at),
      updatedAt: asString(r.updated_at),
    };
  });
  const users = root.users.map((item): ResearchVisibilityUser => {
    const r = (item ?? {}) as Record<string, unknown>;
    return {
      userId: asString(r.user_id),
      username: asString(r.username),
      displayName: asStringOrNull(r.display_name),
      role: asString(r.role, "USER"),
      status: asString(r.status, "ACTIVE"),
      isOwnerAnchor: r.is_owner_anchor === true,
    };
  });
  const workspaces = root.workspaces.map((item): ResearchVisibilityWorkspace => {
    const r = (item ?? {}) as Record<string, unknown>;
    return {
      workspaceId: asString(r.workspace_id),
      name: asString(r.name),
      ownerUserId: asString(r.owner_user_id),
      ownerUsername: asStringOrNull(r.owner_username),
      runCount: Number(r.run_count) || 0,
      alphaCount: Number(r.alpha_count) || 0,
    };
  });
  const activity = Array.isArray(root.activity)
    ? root.activity.map((item): ResearchVisibilityActivityEvent => {
        const r = (item ?? {}) as Record<string, unknown>;
        const action = r.action === "REVOKED" || r.action === "UPDATED" ? r.action : "GRANTED";
        return {
          eventId: asString(r.event_id),
          grantId: asString(r.grant_id),
          userId: asString(r.user_id),
          username: asStringOrNull(r.username),
          action,
          scope: asStringOrNull(r.scope),
          accessLevel: asStringOrNull(r.access_level),
          workspaceIds: asStringArray(r.workspace_ids),
          actorUserId: asStringOrNull(r.actor_user_id),
          actorUsername: asStringOrNull(r.actor_username),
          note: asStringOrNull(r.note),
          createdAt: asString(r.created_at),
        };
      })
    : [];
  return { grants, users, workspaces, activity };
}

export function parseResearchVisibilitySelf(raw: unknown): ResearchVisibilitySelf {
  const root = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof root.user_id !== "string" || typeof root.scope !== "string") {
    throw new AuthRequestError(502, "RESEARCH_VISIBILITY_MALFORMED", "Malformed self research visibility payload.", null);
  }
  const scope: ResearchVisibilitySelf["scope"] =
    root.scope === "ALL_WORKSPACES" || root.scope === "SPECIFIC_WORKSPACES" ? root.scope : "OWN_ONLY";
  const accessLevel: ResearchVisibilitySelf["accessLevel"] =
    root.access_level === "FULL_ACCESS" || root.access_level === "READ_ONLY" ? root.access_level : "NONE";
  const g = root.grant && typeof root.grant === "object" ? (root.grant as Record<string, unknown>) : null;
  return {
    userId: root.user_id,
    username: asString(root.username),
    isOwnerAnchor: root.is_owner_anchor === true,
    scope,
    accessLevel,
    canViewAllWorkspaces: root.can_view_all_workspaces === true,
    workspaceIds: asStringArray(root.workspace_ids),
    grant: g
      ? {
          grantId: asString(g.grant_id),
          scope: g.scope === "ALL_WORKSPACES" ? "ALL_WORKSPACES" : "SPECIFIC_WORKSPACES",
          accessLevel: g.access_level === "FULL_ACCESS" ? "FULL_ACCESS" : "READ_ONLY",
          workspaceIds: asStringArray(g.workspace_ids),
          state: g.state === "REVOKED" ? "REVOKED" : "ACTIVE",
          note: asStringOrNull(g.note),
          grantedAt: asString(g.granted_at),
          updatedAt: asString(g.updated_at),
        }
      : null,
    accessibleWorkspaces: Array.isArray(root.accessible_workspaces)
      ? root.accessible_workspaces.map((item): ResearchVisibilityAccessibleWorkspace => {
          const r = (item ?? {}) as Record<string, unknown>;
          const source = r.access_source === "OWNER_ANCHOR" || r.access_source === "GRANT" ? r.access_source : "MEMBERSHIP";
          return {
            workspaceId: asString(r.workspace_id),
            name: asString(r.name),
            ownerUserId: asString(r.owner_user_id),
            ownerUsername: asStringOrNull(r.owner_username),
            accessSource: source,
            accessLevel: r.access_level === "FULL_ACCESS" ? "FULL_ACCESS" : "READ_ONLY",
            runCount: Number(r.run_count) || 0,
            alphaCount: Number(r.alpha_count) || 0,
          };
        })
      : [],
  };
}

async function mutate(
  path: string,
  method: "POST" | "DELETE",
  payload: Record<string, unknown> | null,
  idempotencyKey: string,
): Promise<ResearchVisibilityChange> {
  const csrf = csrfTokenFromCookie();
  if (!csrf) {
    throw new AuthRequestError(403, "CSRF_MISSING", "The session token is missing. Sign in again.", null);
  }
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      ...(payload ? { "Content-Type": "application/json" } : {}),
      [CSRF_HEADER]: csrf,
      "x-portal-idempotency-key": idempotencyKey,
    },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
  if (!response.ok) throw await readError(response);
  const body = (await response.json()) as Record<string, unknown>;
  const outcome =
    body.outcome === "ISSUED" || body.outcome === "UPDATED" || body.outcome === "REVOKED"
      ? body.outcome
      : "NO_CHANGE";
  return {
    outcome,
    grantId: asString(body.grant_id),
    username: asString(body.username),
  };
}

export const researchVisibility: ResearchVisibilityClient = {
  async list() {
    const response = await fetch(BASE, { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) throw await readError(response);
    return parseResearchVisibilityAdminView(await response.json());
  },
  async self() {
    const response = await fetch(`${BASE}/self`, { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) throw await readError(response);
    return parseResearchVisibilitySelf(await response.json());
  },
  async upsert(input, idempotencyKey) {
    return mutate(
      BASE,
      "POST",
      {
        username: input.username,
        scope: input.scope,
        access_level: input.accessLevel,
        ...(input.scope === "SPECIFIC_WORKSPACES" ? { workspace_ids: [...(input.workspaceIds ?? [])] } : {}),
        note: input.note ?? null,
      },
      idempotencyKey,
    );
  },
  async revoke(username, idempotencyKey) {
    return mutate(`${BASE}/${encodeURIComponent(username)}`, "DELETE", null, idempotencyKey);
  },
  async confirmPassword(password) {
    await stepUp.grant(password);
  },
};
