/**
 * AI Native Loop — every in-module navigation goes through `navigation.resolve`
 * (S12-P4A, NOTES §7 "navigations bypassing navigation.resolve").
 *
 * A link or button that opens another focus (or an allowlisted Research
 * route) asks the dispatcher: the target key must be in `NAVIGATION_TARGETS`,
 * and when the snapshot publishes a `navigation.resolve` row for that target
 * (`navigation_target.target_key`) its `enabled` / `reason_code` gate the
 * click. A target the server publishes no row for opens through the local
 * allowlist only (navigation is not a write; nothing is created).
 *
 * What this never does: build a path from a string it was sent, carry state
 * in the URL, or open a target the server published as disabled.
 */

import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { type DispatchOutcome } from "../api/actionDispatcher";
import type { ActionAffordance } from "../api/types";
import { resolveNavigationTarget, type ComparePair, type NewRunBinding } from "../routes";
import { reasonText } from "./axes";
import { RESEARCH_TARGETS, returnContextAt } from "./returnContext";
import { useOptionalWorkspace } from "./WorkspaceStore";

/** The `navigation.resolve` row the server published for one target key, or null. */
export function navigationAffordance(actions: readonly ActionAffordance[] | null | undefined, targetKey: string): ActionAffordance | null {
  if (!actions) return null;
  return actions.find((action) => action.action_id === "navigation.resolve" && action.navigation_target?.target_key === targetKey) ?? null;
}

export type NavigationOutcome = { kind: "opened"; path: string } | { kind: "refused"; reason: string };

/** What a refused navigation says (visible next to the control that asked). */
export function navigationRefusal(outcome: DispatchOutcome<unknown>): string | null {
  if (outcome.kind === "ok") return null;
  if (outcome.kind === "rejected") {
    if (outcome.reason === "AFFORDANCE_DISABLED") return reasonText(outcome.reasonCode);
    if (outcome.reason === "TARGET_NOT_ALLOWLISTED") return "this target opens nothing here · not an AI Native route";
    return "not offered for this target";
  }
  return "not opened";
}

export interface NavigateOptions {
  state?: unknown;
  binding?: NewRunBinding | null;
  /** S12-P4A (QF-05-05): read by `research_compare` only. */
  pair?: ComparePair | null;
}

/** A link leaving for a Research screen carries the focus it left from (04_PORTAL_WIRING §8.3); a focus-to-focus link carries what its caller gave. */
export function withReturnContext(targetKey: string, pathname: string, state: unknown): unknown {
  if (!(RESEARCH_TARGETS as readonly string[]).includes(targetKey)) return state;
  const context = returnContextAt(pathname);
  if (context === null) return state;
  /* A3-G F48: a finding's evidence ref rides inside the return context, the one piece of entry state the Hub keeps. */
  const { cited_evidence: cited, ...rest } = ((state as { cited_evidence?: unknown } | null | undefined) ?? {}) as { cited_evidence?: unknown };
  return { ...rest, return_context: typeof cited === "string" ? { ...context, cited } : context };
}

/** The one navigation call of a screen: `go(target, ref, { state, binding })` → opened, or refused with words. */
export function useResolveNavigation(): (targetKey: string, ref: string | null, options?: NavigateOptions) => Promise<NavigationOutcome> {
  const workspace = useOptionalWorkspace();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const dispatcher = workspace?.dispatcher ?? null;
  const actions = workspace?.snapshot?.available_actions ?? null;
  return useCallback(
    async (targetKey, ref, options = {}) => {
      const state = withReturnContext(targetKey, pathname, options.state);
      /* Outside the module (a card rendered alone) no snapshot publishes rows: the allowlist alone decides. */
      if (dispatcher === null) {
        const path = resolveNavigationTarget(targetKey, ref, options.binding ?? null, options.pair ?? null);
        if (path === null) return { kind: "refused", reason: "this target opens nothing here · not an AI Native route" };
        if (state === undefined) navigate(path);
        else navigate(path, { state });
        return { kind: "opened", path };
      }
      const outcome = await dispatcher.dispatch(navigationAffordance(actions, targetKey), {
        action_id: "navigation.resolve",
        targetKey,
        ref,
        ...(state !== undefined ? { state } : {}),
        ...(options.binding ? { binding: options.binding } : {}),
        ...(options.pair ? { pair: options.pair } : {}),
      });
      if (outcome.kind === "ok") return { kind: "opened", path: outcome.value.path };
      return { kind: "refused", reason: navigationRefusal(outcome) ?? "not opened" };
    },
    [actions, dispatcher, navigate, pathname],
  );
}

/** The state a navigation control shows before a click: disabled with the server's reason when it published the target as disabled. */
export function navigationState(actions: readonly ActionAffordance[] | null | undefined, targetKey: string): { enabled: boolean; reason: string | null; reasonCode: string | null; detail: string | null } {
  const row = navigationAffordance(actions, targetKey);
  if (row === null || row.enabled) return { enabled: true, reason: null, reasonCode: null, detail: null };
  return { enabled: false, reason: reasonText(row.reason_code), reasonCode: row.reason_code, detail: row.reason_detail ?? null };
}
