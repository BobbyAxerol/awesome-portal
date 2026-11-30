/**
 * AI Native Loop — what `Send to full verification` can open for the run 05 reads (A3 §7.1–7.2, DX-339).
 *
 * Before the button opens New Run, 05 asks Research which run profiles this release admits for the run's own binding:
 * the run's requested spec names the dataset, symbol and timeframe, and `GET research/runs/setup-options` for that
 * alpha version and data context answers each profile ENABLED or DISABLED with its reason, plus the mode × schedule
 * pairs the engine catalogue lists and which of them no profile opens. 05 says it next to the button in the server's
 * words; New Run (the native setup) stays the place that binds, preflights and submits.
 *
 * A search profile is an ENABLED `advanced` profile (walk-forward folds, a native study per run or per outer fold);
 * a fixed profile is `three_window_decay`. Nothing here calls a walk-forward result independent OOS: the run's own
 * claim says what it is, on its Split and Freeze screens.
 *
 * What this never does: choose a profile, open a mode the server did not enable, infer one from an engine catalogue
 * row, or read the run's evidence.
 */

import { useQuery } from "@tanstack/react-query";

import { progressApi } from "../../../research/progressClient";
import { getRunSetupOptions, type SetupOptions, type SetupOptionsResult, type SetupProfile } from "../../../research/setupClient";
import { aiNativeKeys } from "../api/queryKeys";
import type { NewRunBinding } from "../routes";

export interface VerificationProfile {
  profile_id: string;
  protocol: SetupProfile["protocol"];
  mode: string;
  schedule: string;
  trials: { min: number; max: number };
  trial_scope: SetupProfile["trial_scope"];
}

export type FullVerificationOffer =
  | { state: "idle" }
  | { state: "reading" }
  /** The release's answer for this binding: the search profiles it enables, the fixed ones, and the mode × schedule pairs nothing opens. */
  | { state: "ready"; context: string; searches: VerificationProfile[]; fixed: VerificationProfile[]; notOpened: { pair: string; reason: string }[] }
  | { state: "unread"; reason: string };

function profileOf(profile: SetupProfile): VerificationProfile {
  return {
    profile_id: profile.profile_id,
    protocol: profile.protocol,
    mode: profile.optimization_mode,
    schedule: profile.optimization_schedule,
    trials: { min: profile.trial_count.min, max: profile.trial_count.max },
    trial_scope: profile.trial_scope,
  };
}

/** The served setup options read as an offer: ENABLED profiles only, split by protocol; DISABLED pairs keep their reason code. */
export function fullVerificationOffer(options: SetupOptions): Extract<FullVerificationOffer, { state: "ready" }> {
  const enabled = options.profiles.filter((profile) => profile.state === "ENABLED").map(profileOf);
  const notOpened = (options.engine_options?.optimization_pairs ?? [])
    .filter((pair) => pair.state === "DISABLED")
    .map((pair) => ({ pair: `${pair.optimization_mode} · ${pair.optimization_schedule}`, reason: pair.reason_code ?? "DISABLED" }));
  const { dataset_id, symbol, timeframe } = options.context as { dataset_id?: string; symbol?: string; timeframe?: string };
  return {
    state: "ready",
    context: [dataset_id, symbol, timeframe].filter((part): part is string => typeof part === "string" && part !== "").join(" · "),
    searches: enabled.filter((profile) => profile.protocol === "advanced"),
    fixed: enabled.filter((profile) => profile.protocol !== "advanced"),
    notOpened,
  };
}

function trialsText(profile: VerificationProfile): string {
  const count = profile.trials.min === profile.trials.max ? `${profile.trials.max}` : `${profile.trials.min}–${profile.trials.max}`;
  return `${count} trials${profile.trial_scope === "PER_OUTER_FOLD_STUDY" ? " per outer fold" : ""}`;
}

/**
 * A3 W2D: the search profile the link names — the one the person picked among the admitted searches, else the first the server
 * listed; null when none is admitted (the copy then opens without a protocol, as a fixed-only version must).
 */
export function verificationTarget(offer: FullVerificationOffer, chosen: string | null): VerificationProfile | null {
  if (offer.state !== "ready") return null;
  return offer.searches.find((profile) => profile.profile_id === chosen) ?? offer.searches[0] ?? null;
}

/** One line next to the button: what New Run will be able to admit for this binding, in the server's ids and codes. */
export function fullVerificationNote(offer: FullVerificationOffer, chosen: string | null = null): string | null {
  if (offer.state === "idle") return null;
  if (offer.state === "reading") return "full verification · reading what this release admits for the run";
  if (offer.state === "unread") return `full verification · admitted profiles not read · ${offer.reason} · New Run says what it admits`;
  const searches = offer.searches.map((profile) => `${profile.profile_id} (${profile.mode} · ${profile.schedule} · ${trialsText(profile)})`);
  const head = searches.length > 0
    ? `full verification on ${offer.context} · search profiles admitted: ${searches.join(", ")}`
    : `full verification on ${offer.context} · no search profile admitted for this version · fixed only: ${offer.fixed.map((profile) => profile.profile_id).join(", ") || "none"}`;
  const closed = offer.notOpened.length > 0 ? ` · not opened here: ${offer.notOpened.map((row) => `${row.pair} ${row.reason}`).join(", ")}` : "";
  /* A3 W2D: the one the link names arrives selected in New Run (when the cell still admits it there). */
  const target = verificationTarget(offer, chosen);
  const opens = target ? ` · opens New Run on ${target.profile_id}` : "";
  return `${head}${closed}${opens} · walk-forward is not independent OOS unless the run's own claim says so`;
}

function unreadReason(result: SetupOptionsResult): string {
  switch (result.state) {
    case "refused":
      return `${result.code} · ${result.status}`;
    case "absent":
      return "setup options not served by this server";
    case "network":
      return "network";
    case "stale-options":
      return result.code ?? "stale options";
    case "client-error":
    case "server-error":
      return `${result.code ?? "error"} · ${result.status}`;
    default:
      return "not read";
  }
}

/** The offer for the run 05 reads, read once per run and binding (two Research reads: requested spec, setup options). */
export function useFullVerificationOffer(input: {
  actor: string;
  workspaceKey: string;
  workspaceId: string | null;
  runId: string | null;
  binding: NewRunBinding | null;
  enabled: boolean;
}): FullVerificationOffer {
  const { actor, workspaceKey, runId, binding, enabled } = input;
  const workspaceId = input.workspaceId ?? undefined;
  const on = enabled && runId !== null && binding !== null;
  const query = useQuery({
    queryKey: [...aiNativeKeys.research(actor, workspaceKey, "requested-spec", runId ?? "@none"), "full-verification", binding?.alpha_version_id ?? "@none"],
    enabled: on,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<FullVerificationOffer> => {
      const requested = await progressApi.requestedSpec(runId as string, workspaceId, signal);
      const data = ((requested.requested_spec ?? {}) as { data?: { dataset_id?: unknown; symbol?: unknown; timeframe?: unknown } }).data ?? {};
      if (typeof data.dataset_id !== "string" || typeof data.symbol !== "string" || typeof data.timeframe !== "string") {
        return { state: "unread", reason: "the run's requested spec names no dataset, symbol and timeframe" };
      }
      const result = await getRunSetupOptions({
        workspaceId, alphaId: (binding as NewRunBinding).alpha_id, alphaVersionId: (binding as NewRunBinding).alpha_version_id,
        datasetId: data.dataset_id, symbol: data.symbol, timeframe: data.timeframe,
      }, signal);
      return result.state === "served" ? fullVerificationOffer(result.body) : { state: "unread", reason: unreadReason(result) };
    },
  });
  if (!on) return { state: "idle" };
  if (query.error) return { state: "unread", reason: "the run's requested spec was not readable" };
  return query.data ?? { state: "reading" };
}
