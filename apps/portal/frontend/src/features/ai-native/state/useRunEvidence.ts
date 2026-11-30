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
 *    `useRunIdentity` makes), read field by field with `walkForwardOf`;
 *    S12-P7 (DX-335, walk-through #28): an AI Native run's protocol
 *    `three_window_decay` publishes `requested_spec.windows.{is,oos,holdout}`
 *    instead of `walk_forward`, read here by `fixedWindowsOf` (the Research
 *    helper stays as it is); S12-P24 (QF-05-12): its pins, read by `pinsOf`.
 *
 * S12-P24 (QF-05-12): one read more, the Hub's EQUITY_OOS series, for its
 * `source_sample` only (how the series was sampled, as the source says); the
 * points are never used here.
 *
 * S12-P29 (QF-05-12): on the current-source lane, one read more, the retained
 * transition ledger (`replayApi.currentSourceTransitions`), for its count and
 * semantics only; the rows are read on Replay.
 *
 * Why not the hooks themselves: `useEvidence` needs a run id at mount and
 * keeps its copy in component state, and `useRunIdentity` caches in a module
 * map keyed by workspace and run only. These reads go under this module's
 * keys instead, `["ai-native", actor, workspace, "research", which, runId]`,
 * so a second identity in the same browser is never served the first one's
 * evidence (HF-V1-14).
 *
 * A4 T_FIX (F89): while the Hub says the run is still in progress
 * (`lifecycle.phase === "IN_PROGRESS"`, F88's pending state), the Hub read is
 * revalidated with its ETag on Screen 04's cadence (`commandPollDelay`: 2 s,
 * doubling while nothing changes, capped at 10 s) and stops at the first
 * answer that is no longer in progress. The session stream announces no run
 * or evidence subject (DX-293: a poll stops only for a kind the stream
 * announced), so without this read the pinned run stayed `evidence pending`
 * on 05 until a reload, long after its evidence was published (closing 7,
 * QE-A4B-dock-05-pending). `hubKeepsReading` is the predicate.
 *
 * What this hook never does: write, read a run that is not pinned, poll a
 * run that is not in progress, or turn a refusal into a value.
 */

import { useRef } from "react"; // A4 T_FIX (F89)
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  evidenceApi,
  NOT_MODIFIED as EVIDENCE_NOT_MODIFIED,
  seriesMatchesHub, // S12-P24
  type CurrentSourceEvidence,
  type CurrentSourceNotApplicable,
  type EvidenceHub,
  type EvidenceSeries, // S12-P24
} from "../../../research/evidenceClient";
import { progressApi, type RunRequestedSpec } from "../../../research/progressClient";
import { replayApi, type CurrentSourceLaneNotApplicable, type ReplayTransitions } from "../../../research/replayClient"; // S12-P29
import { walkForwardOf, type WalkForwardWindow } from "../../../research/retainedLane";
import { ResearchLaneConflictError, toResearchRefusal, type ResearchRefusal } from "../../../research/researchRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type { ReadLane } from "../api/types";
import { commandPollDelay } from "./verify"; // A4 T_FIX (F89): Screen 04's poll cadence

export type CurrentSourceRead =
  | { kind: "evidence"; answer: CurrentSourceEvidence | CurrentSourceNotApplicable }
  | { kind: "conflict"; code: string | null; laneState: string };

export type ReadSlot<T> =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "refused"; refusal: ResearchRefusal }
  | { state: "ready"; value: T };

// S12-P7 (DX-335, walk-through #28)
/** One fixed window of the requested spec, its strings verbatim (`end_exclusive` is exclusive). */
export interface FixedWindow {
  start: string;
  endExclusive: string;
}

/** The walk-forward fields plus the fixed IS / OOS / holdout windows, when the requested spec publishes all three. */
export interface RunWindow extends WalkForwardWindow {
  fixed: { is: FixedWindow; oos: FixedWindow; holdout: FixedWindow } | null;
  /** S12-P24 (QF-05-12): the pins the run was admitted with. */
  pins: RunPin[];
}

/** S12-P24 (QF-05-12): one `kind: "pin"` entry of `requested_spec.parameter_space_overrides`, its value as published. */
export interface RunPin {
  name: string;
  value: string;
}

/** S12-P24: the pins of the admitted requested spec, in the order it publishes them (a plan's pins become these at compile); a sweep is not a pin. */
export function pinsOf(requested: RunRequestedSpec | null): RunPin[] {
  const spec = (requested?.requested_spec ?? null) as Record<string, unknown> | null;
  const overrides = Array.isArray(spec?.parameter_space_overrides) ? (spec.parameter_space_overrides as Record<string, unknown>[]) : [];
  return overrides.flatMap((entry) => {
    const { kind, name, value } = entry;
    return kind === "pin" && typeof name === "string" && (typeof value === "string" || typeof value === "number") ? [{ name, value: String(value) }] : [];
  });
}

/** `requested_spec.windows.{is,oos,holdout}.{start,end_exclusive}` as published, or null when any part is missing. */
export function fixedWindowsOf(requested: RunRequestedSpec | null): RunWindow["fixed"] {
  const spec = (requested?.requested_spec ?? null) as Record<string, unknown> | null;
  const windows = (spec?.windows ?? null) as Record<string, unknown> | null;
  const one = (key: string): FixedWindow | null => {
    const value = (windows?.[key] ?? null) as Record<string, unknown> | null;
    const start = value?.start;
    const end = value?.end_exclusive;
    return typeof start === "string" && start.length > 0 && typeof end === "string" && end.length > 0 ? { start, endExclusive: end } : null;
  };
  const is = one("is");
  const oos = one("oos");
  const holdout = one("holdout");
  return is && oos && holdout ? { is, oos, holdout } : null;
}
// end S12-P7

/** S12-P24 (QF-05-12): the EQUITY_OOS series as far as this screen reads it, or that it answered at another revision than the Hub. */
export type SeriesSampleRead = { kind: "sample"; sample: EvidenceSeries["source_sample"] | null } | { kind: "other-revision" };

/** S12-P29 (QF-05-12): the ledger's answer, or the lane's typed not-applicable (a fixed run has no retained lane). */
export type TransitionsRead = ReplayTransitions | CurrentSourceLaneNotApplicable;

/**
 * A4 T_FIX (F89): true while the Hub's own lifecycle says the run is still in
 * progress — the only state in which the Hub is read again without an event.
 * A Hub with no lifecycle block, or one that is terminal or needs attention,
 * is read once (an event or a reload reads it again).
 */
export function hubKeepsReading(hub: EvidenceHub | undefined): boolean {
  return hub?.lifecycle?.phase === "IN_PROGRESS";
}

/** A4 T_FIX (F89): the next Hub read's delay while the run is in progress (Screen 04's cadence), or `false`. */
export function hubReadDelay(hub: EvidenceHub | undefined, unchanged: number): number | false {
  return hubKeepsReading(hub) ? commandPollDelay(unchanged) : false;
}

export interface RunEvidenceReads {
  hub: ReadSlot<EvidenceHub>;
  currentSource: ReadSlot<CurrentSourceRead>;
  window: ReadSlot<RunWindow>; // S12-P7 (DX-335): walk-forward fields plus the fixed windows
  equitySample: ReadSlot<SeriesSampleRead>; // S12-P24
  transitions: ReadSlot<TransitionsRead>; // S12-P29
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
  /** S12-P24 (QF-05-12): the readout card draws sampling; with the readout off nothing asks for the series. */
  readSample: boolean;
}): RunEvidenceReads {
  const { actor, workspaceKey, runId, lane, readSample } = input;
  const workspaceId = input.workspaceId ?? undefined;
  const client = useQueryClient();
  const run = runId ?? "@none";

  const hubKey = aiNativeKeys.research(actor, workspaceKey, "hub", run);
  // A4 T_FIX (F89): how many reads in a row answered 304 for this key (the backoff input, never shown).
  const hubUnchanged = useRef<{ key: string; count: number }>({ key: run, count: 0 });
  if (hubUnchanged.current.key !== run) hubUnchanged.current = { key: run, count: 0 };
  const hubQuery = useQuery({
    queryKey: hubKey,
    enabled: runId !== null,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (query: { state: { data: EvidenceHub | undefined } }) => hubReadDelay(query.state.data, hubUnchanged.current.count), // A4 T_FIX (F89)
    queryFn: async ({ signal }): Promise<EvidenceHub> => {
      const held = client.getQueryData<EvidenceHub>(hubKey);
      const answer = await evidenceApi.hub(runId as string, { workspaceId, etag: held?.etag ?? null, signal });
      if (answer !== EVIDENCE_NOT_MODIFIED) {
        hubUnchanged.current.count = 0;
        return answer;
      }
      hubUnchanged.current.count += 1;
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
    queryFn: async ({ signal }): Promise<RunWindow> => {
      const requested: RunRequestedSpec = await progressApi.requestedSpec(runId as string, workspaceId, signal);
      return { ...walkForwardOf(requested), fixed: fixedWindowsOf(requested), pins: pinsOf(requested) }; // S12-P7 (DX-335); S12-P24: pins
    },
  });

  // S12-P24 (QF-05-12): asked only when the Hub says the series exists; a read per Hub revision, never polled.
  const heldHub = hubQuery.data ?? null;
  const equityOffered = readSample && lane === "HISTORICAL" && heldHub?.series.find((link) => link.kind === "EQUITY_OOS")?.availability.state === "AVAILABLE";
  const sampleQuery = useQuery({
    queryKey: [...aiNativeKeys.research(actor, workspaceKey, "equity-sample", run), heldHub?.revision ?? "@none"],
    enabled: heldHub !== null && equityOffered,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<SeriesSampleRead> => {
      const answer = await evidenceApi.series(runId as string, "EQUITY_OOS", { workspaceId, signal });
      if (answer === EVIDENCE_NOT_MODIFIED) throw new Error("The series read answered 304 without a validator.");
      return seriesMatchesHub(heldHub as EvidenceHub, answer) ? { kind: "sample", sample: answer.source_sample ?? null } : { kind: "other-revision" };
    },
  });

  // S12-P29 (QF-05-12): the ledger belongs to the current-source lane, so the historical view never asks; one row is enough for its count.
  const transitionsEnabled = readSample && currentEnabled;
  const transitionsQuery = useQuery({
    queryKey: aiNativeKeys.research(actor, workspaceKey, "transitions", run),
    enabled: transitionsEnabled,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }): Promise<TransitionsRead> => replayApi.currentSourceTransitions(runId as string, { workspaceId, limit: 1, signal }),
  });

  return {
    hub: slot(runId !== null, hubQuery),
    currentSource: slot(currentEnabled, currentQuery),
    window: slot(runId !== null, specQuery),
    equitySample: slot(heldHub !== null && equityOffered, sampleQuery),
    transitions: slot(transitionsEnabled, transitionsQuery),
  };
}
