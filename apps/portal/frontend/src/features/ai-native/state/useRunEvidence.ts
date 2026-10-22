/**
 * AI Native Loop — the browser's own Research reads for 05 (spec 05 §6, §7;
 * F-01 follow-up of S2-A1).
 *
 * Three reads of the pinned run, made by the reader under their own ACL
 * through the existing Research clients, imported as they are:
 *
 *  - the Evidence Hub (`evidenceApi.hub`, the read Screen 04's `useEvidence`
 *    makes), revalidated with its ETag: a `304` keeps the copy in hand;
 *  - the current-source evidence (`evidenceApi.currentSource`, the read
 *    `useEvidence.ensurePassport` makes), only while the view reads that
 *    lane; a `409` is a `ResearchLaneConflictError` carrying `lane_state`,
 *    kept as data, never thrown at the screen;
 *  - the admitted requested spec (`progressApi.requestedSpec`, the read
 *    `useRunIdentity` makes), read field by field with `walkForwardOf`.
 *
 * Why not the hooks themselves: `useEvidence` needs a run id at mount and
 * keeps its copy in component state, and `useRunIdentity` caches in a module
 * map keyed by workspace and run only. These reads go under this module's
 * keys instead, `["ai-native", actor, workspace, "research", which, runId]`,
 * so a second identity in the same browser is never served the first one's
 * evidence (HF-V1-14).
 *
 * What this hook never does: poll, write, read a run that is not pinned, or
 * turn a refusal into a value.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  evidenceApi,
  NOT_MODIFIED as EVIDENCE_NOT_MODIFIED,
  type CurrentSourceEvidence,
  type CurrentSourceNotApplicable,
  type EvidenceHub,
} from "../../../research/evidenceClient";
import { progressApi, type RunRequestedSpec } from "../../../research/progressClient";
import { walkForwardOf, type WalkForwardWindow } from "../../../research/retainedLane";
import { ResearchLaneConflictError, toResearchRefusal, type ResearchRefusal } from "../../../research/researchRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { ReadLane } from "../api/types";

export type CurrentSourceRead =
  | { kind: "evidence"; answer: CurrentSourceEvidence | CurrentSourceNotApplicable }
  | { kind: "conflict"; code: string | null; laneState: string };

export type ReadSlot<T> =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "refused"; refusal: ResearchRefusal }
  | { state: "ready"; value: T };

export interface RunEvidenceReads {
  hub: ReadSlot<EvidenceHub>;
  currentSource: ReadSlot<CurrentSourceRead>;
  window: ReadSlot<WalkForwardWindow>;
}

function slot<T>(enabled: boolean, query: { data?: T; error: unknown; isPending: boolean }): ReadSlot<T> {
  if (!enabled) return { state: "idle" };
  if (query.error) return { state: "refused", refusal: toResearchRefusal(query.error) };
  if (query.data !== undefined) return { state: "ready", value: query.data };
  return { state: "loading" };
}

export function useRunEvidence(input: {
  actor: string;
  workspaceKey: string;
  /** The workspace the session published; the research reads name it so they read the session's workspace. */
  workspaceId: string | null;
  runId: string | null;
  lane: ReadLane;
}): RunEvidenceReads {
  const { actor, workspaceKey, runId, lane } = input;
  const workspaceId = input.workspaceId ?? undefined;
  const client = useQueryClient();
  const run = runId ?? "@none";

  const hubKey = aiNativeKeys.research(actor, workspaceKey, "hub", run);
  const hubQuery = useQuery({
    queryKey: hubKey,
    enabled: runId !== null,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<EvidenceHub> => {
      const held = client.getQueryData<EvidenceHub>(hubKey);
      const answer = await evidenceApi.hub(runId as string, { workspaceId, etag: held?.etag ?? null, signal });
      if (answer !== EVIDENCE_NOT_MODIFIED) return answer;
      if (held) return held;
      const again = await evidenceApi.hub(runId as string, { workspaceId, signal });
      if (again === EVIDENCE_NOT_MODIFIED) throw new Error("The Evidence Hub answered 304 with no copy held.");
      return again;
    },
  });

  const currentEnabled = runId !== null && lane === "CURRENT_SOURCE";
  const currentQuery = useQuery({
    queryKey: aiNativeKeys.research(actor, workspaceKey, "current-source", run),
    enabled: currentEnabled,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<CurrentSourceRead> => {
      try {
        const answer = await evidenceApi.currentSource(runId as string, { workspaceId, signal });
        if (answer === EVIDENCE_NOT_MODIFIED) throw new Error("The current-source read answered 304 without a validator.");
        return { kind: "evidence", answer };
      } catch (error) {
        /* RF-05 CG-P13-09: a 409 names its lane state; it is this lane's answer, not a failure. */
        if (error instanceof ResearchLaneConflictError) return { kind: "conflict", code: error.code, laneState: error.laneState };
        throw error;
      }
    },
  });

  const specQuery = useQuery({
    queryKey: aiNativeKeys.research(actor, workspaceKey, "requested-spec", run),
    enabled: runId !== null,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<WalkForwardWindow> => {
      const requested: RunRequestedSpec = await progressApi.requestedSpec(runId as string, workspaceId, signal);
      return walkForwardOf(requested);
    },
  });

  return {
    hub: slot(runId !== null, hubQuery),
    currentSource: slot(currentEnabled, currentQuery),
    window: slot(runId !== null, specQuery),
  };
}
