import { useEffect, useState } from "react";

import { reportSessionExpired } from "../auth/sessionExpiry";
import { PortalApiError } from "../lib/api";

export interface RunAttribution {
  schema_version: "research.run-attribution.v1";
  run_id: string;
  workspace_id: string;
  workspace_name: string | null;
  alpha_id: string | null;
  alpha_version_id: string | null;
  created_by: {
    user_id: string | null;
    username: string | null;
    display_name: string | null;
  };
  submitted_at_utc_ms: number;
}

function attributionPath(runId: string, workspaceId?: string): string {
  const base = `/api/v1/quantbt/runs/${encodeURIComponent(runId)}/attribution`;
  if (!workspaceId) return base;
  const params = new URLSearchParams({ workspace_id: workspaceId });
  return `${base}?${params.toString()}`;
}

export const runAttributionApi = {
  async get(runId: string, workspaceId?: string, signal?: AbortSignal): Promise<RunAttribution> {
    const response = await fetch(attributionPath(runId, workspaceId), {
      credentials: "same-origin",
      signal,
    });
    if (response.status === 401) reportSessionExpired();
    if (!response.ok) {
      let code: string | null = null;
      let message = `${response.status} ${response.statusText}`;
      let requestId: string | null = response.headers.get("x-request-id");
      try {
        const body = (await response.json()) as {
          error?: { code?: string; message?: string };
          request_id?: string;
        };
        code = body?.error?.code ?? null;
        message = body?.error?.message ?? message;
        requestId = body?.request_id ?? requestId;
      } catch {
        /* Keep status fallback. */
      }
      throw new PortalApiError(message, response.status, code, requestId);
    }
    const data = (await response.json()) as Partial<RunAttribution> | null;
    if (
      !data ||
      data.schema_version !== "research.run-attribution.v1" ||
      typeof data.run_id !== "string" ||
      !data.created_by ||
      typeof data.created_by !== "object"
    ) {
      throw new PortalApiError("Invalid attribution payload", 502, null, null);
    }
    return data as RunAttribution;
  },
};

export interface RunAttributionState {
  data: RunAttribution | null;
  loading: boolean;
  unavailable: boolean;
}

export function useRunAttribution(
  runId: string | null | undefined,
  workspaceId?: string,
): RunAttributionState {
  const [state, setState] = useState<RunAttributionState>({
    data: null,
    loading: Boolean(runId),
    unavailable: false,
  });

  useEffect(() => {
    if (!runId) {
      setState({ data: null, loading: false, unavailable: false });
      return;
    }
    const controller = new AbortController();
    let active = true;
    setState({ data: null, loading: true, unavailable: false });
    runAttributionApi
      .get(runId, workspaceId, controller.signal)
      .then((data) => {
        if (!active || controller.signal.aborted) return;
        setState({ data, loading: false, unavailable: false });
      })
      .catch(() => {
        if (!active || controller.signal.aborted) return;
        setState({ data: null, loading: false, unavailable: true });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [runId, workspaceId]);

  return state;
}
