/**
 * AI Native Loop — 04 batch continuation runner status (S12-P4B; QF-04-14, QE-T036, A2 §9.6)
 * from `GET experiments/{id}/continuation/runner`.
 *
 * Three axes the server keeps apart, shown apart: the person's consent (`consent_state`), what
 * the continuation is doing (`execution_state`), and whether a backend runner process heartbeats
 * (`runner_presence`). `driver` tells the page who steps: BACKEND_RUNNER — the page must not;
 * PAGE_FALLBACK — the S11-B5 page driver steps while this page is open (not durable); NONE.
 * Consent ACTIVE never means a backend is running; only presence says that.
 *
 * Page-driver rule (DX-P4B-04): the page steps only when the runner read answered PAGE_FALLBACK,
 * or when the read was refused / failed (typed, shown) — then the S11-B5 page path stays the
 * fallback. While the read is in flight the page waits, so the page and the runner never both
 * drive. Both send the same key `continue:<cid>:<node>`, so a race replays instead of creating.
 *
 * What this file never does: start or stop a continuation, step a node, or infer presence from
 * consent.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { expectSchema } from "../api/aiNativeClient";
import { experimentsApi } from "../api/experimentsClient";
import { aiNativeKeys } from "../api/queryKeys";
import type { AiNativeBatchRunnerStatus } from "../api/types";
import { readOptions } from "./verify";

/** Poll the runner status while the continuation can move (consent ACTIVE, not DONE); ETag keeps it cheap. */
export function runnerKeepPolling(status: AiNativeBatchRunnerStatus): boolean {
  return status.consent_state === "ACTIVE" && status.execution_state !== "DONE";
}

export function useRunnerStatus(actor: string, workspace: string, experimentId: string | null, enabled: boolean) {
  const client = useQueryClient();
  return useQuery(
    readOptions<AiNativeBatchRunnerStatus>(
      client,
      aiNativeKeys.runnerStatus(actor, workspace, experimentId ?? "@none"),
      enabled && experimentId !== null,
      (etag, signal) => expectSchema(experimentsApi.runnerStatus(experimentId as string, { etag, signal }), "ai_native.batch_runner_status.v1"),
      runnerKeepPolling,
    ),
  );
}

/** Who may step this continuation from the page: the runner status decides; in flight → nobody yet; refused → the page fallback. */
export type PageDriver = "PAGE" | "RUNNER" | "WAIT" | "NONE";

export function pageDriver(status: AiNativeBatchRunnerStatus | null, readState: "loading" | "answered" | "refused"): PageDriver {
  if (readState === "refused") return "PAGE";
  if (readState === "loading" || status === null) return "WAIT";
  if (status.driver === "BACKEND_RUNNER") return "RUNNER";
  if (status.driver === "PAGE_FALLBACK") return "PAGE";
  return "NONE";
}

export const RUNNER_FALLBACK_COPY = "fallback · continues while this page is open · not durable";
export const RUNNER_BACKEND_COPY = "the server runner steps it · closing this page does not stop it · this page does not step";

/** The three axes and the driver as chips (the server's codes verbatim, with words). */
export function runnerChips(status: AiNativeBatchRunnerStatus): { axis: string; value: string; tone: string; title: string }[] {
  const presence = status.runner_presence;
  return [
    {
      axis: "consent",
      value: `${status.consent_state}${status.consent_reason_code ? ` · ${status.consent_reason_code}` : ""}`,
      tone: status.consent_state === "ACTIVE" ? "teal" : status.consent_state === "NONE" ? "grey" : "gold",
      title: "your consent to continue the approved nodes · never a new approval",
    },
    {
      axis: "execution",
      value: `${status.execution_state}${status.execution_reason_code ? ` · ${status.execution_reason_code}` : ""}`,
      tone: status.execution_state === "FAILED" ? "red" : status.execution_state === "DONE" ? "green" : status.execution_state === "STEPPING" ? "teal" : status.execution_state === "IDLE" ? "grey" : "gold",
      title: "what the continuation is doing now, as the server derived it",
    },
    {
      axis: "runner",
      value: `${presence.state}${presence.reason_code ? ` · ${presence.reason_code}` : ""}`,
      tone: presence.state === "PRESENT" ? "green" : "grey",
      title: presence.heartbeat_at_utc_ms !== null ? `newest runner heartbeat ${new Date(presence.heartbeat_at_utc_ms).toISOString()}` : "no runner heartbeat read",
    },
    {
      axis: "driver",
      value: status.driver,
      tone: status.driver === "BACKEND_RUNNER" ? "green" : status.driver === "PAGE_FALLBACK" ? "gold" : "grey",
      title: status.driver === "BACKEND_RUNNER" ? RUNNER_BACKEND_COPY : status.driver === "PAGE_FALLBACK" ? RUNNER_FALLBACK_COPY : "nobody steps this continuation now",
    },
  ];
}

/** The runner's last attempt on this experiment, in one line; null when it never tried. */
export function runnerLastStepLine(status: AiNativeBatchRunnerStatus): string | null {
  const step = status.last_step;
  if (!step) return null;
  return `last runner step ${step.outcome}${step.reason_code ? ` · ${step.reason_code}` : ""}${step.node_id ? ` · ${step.node_id}` : ""} · ${new Date(step.at_utc_ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
