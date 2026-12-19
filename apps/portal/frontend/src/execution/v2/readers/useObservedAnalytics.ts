import { useEffect, useRef, useState } from "react";
import type { ExecutionApi, Result } from "../../api/ports";
import type { ExecEnv, ExecWindow } from "../urlState";
import {
  toObservedApiWindow,
  type ObservedAlphaDeep,
  type ObservedAlphaDetail,
  type ObservedAlphas,
  type ObservedArchivedAlphasResponse,
  type ObservedOverviewSeries,
  type ObservedPortfolioDeep,
  type ObservedPortfolios,
} from "./observedAnalytics";

export type ObservedAsync<T> =
  | { readonly phase: "idle"; readonly value: null }
  | { readonly phase: "loading"; readonly value: T | null }
  | { readonly phase: "ready"; readonly value: T }
  | { readonly phase: "unavailable"; readonly value: T | null };

function isTransientObservedFailure<T>(res: Result<T>): boolean {
  if (res.ok) return false;
  if (res.status === "denied") return false;
  if (res.httpStatus === undefined) return true;
  return res.httpStatus === 502 || res.httpStatus === 503 || res.httpStatus === 504;
}

function useObservedFetch<T>(
  enabled: boolean,
  depsKey: string,
  fetcher: (scoped: ExecutionApi) => Promise<Result<T>> | undefined,
  api: ExecutionApi,
): ObservedAsync<T> {
  const [state, setState] = useState<ObservedAsync<T>>({ phase: "idle", value: null });
  const lastQuestionRef = useRef<string | null>(null);
  useEffect(() => {
    const questionKey = depsKey.replace(/\|[^|]*$/, "");
    const questionChanged = lastQuestionRef.current !== questionKey;
    lastQuestionRef.current = questionKey;

    if (!enabled) {
      setState({ phase: "idle", value: null });
      return undefined;
    }
    const controller = new AbortController();
    let cancelled = false;
    let retryTimer: number | undefined;
    let initialValue: T | null = null;
    setState((prev) => {
      initialValue = questionChanged ? null : prev.value;
      return { phase: "loading", value: initialValue };
    });

    const run = (retried: boolean) => {
      const scoped = api.withReadSignal?.(controller.signal) ?? api;
      let promise: Promise<Result<T>> | undefined;
      try {
        promise = fetcher(scoped);
      } catch {
        if (!cancelled) setState({ phase: "unavailable", value: null });
        return;
      }
      if (!promise) {
        if (!cancelled) setState({ phase: "unavailable", value: null });
        return;
      }
      promise.then(
        (res) => {
          if (cancelled) return;
          if (res.ok) {
            setState({ phase: "ready", value: res.value });
            return;
          }
          if (!retried && initialValue === null && isTransientObservedFailure(res)) {
            retryTimer = window.setTimeout(() => {
              if (!cancelled) run(true);
            }, 250);
            return;
          }
          setState((prev) => ({ phase: "unavailable", value: questionChanged ? null : prev.value }));
        },
        () => {
          if (cancelled) return;
          if (!retried && initialValue === null) {
            retryTimer = window.setTimeout(() => {
              if (!cancelled) run(true);
            }, 250);
            return;
          }
          setState((prev) => ({ phase: "unavailable", value: questionChanged ? null : prev.value }));
        },
      );
    };

    run(false);
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      controller.abort();
    };
  }, [api, enabled, depsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

export function useObservedOverviewSeries(
  api: ExecutionApi,
  enabled: boolean,
  environment: ExecEnv | null,
  window: ExecWindow,
  nonce = 0,
): ObservedAsync<ObservedOverviewSeries> {
  const apiWin = toObservedApiWindow(window);
  return useObservedFetch(
    enabled && environment !== null && typeof api.getObservedOverviewSeries === "function",
    `overview-series|${environment}|${apiWin}|${nonce}`,
    (scoped) => scoped.getObservedOverviewSeries?.({ environment: environment!, window: apiWin }),
    api,
  );
}

export function useObservedPortfolios(
  api: ExecutionApi,
  enabled: boolean,
  environment: ExecEnv | null,
  window: ExecWindow,
  nonce = 0,
): ObservedAsync<ObservedPortfolios> {
  const apiWin = toObservedApiWindow(window);
  return useObservedFetch(
    enabled && environment !== null && typeof api.getObservedPortfolios === "function",
    `portfolios|${environment}|${apiWin}|${nonce}`,
    (scoped) => scoped.getObservedPortfolios?.({ environment: environment!, window: apiWin }),
    api,
  );
}

export function useObservedAlphas(
  api: ExecutionApi,
  enabled: boolean,
  environment: ExecEnv | null,
  window: ExecWindow,
  nonce = 0,
): ObservedAsync<ObservedAlphas> {
  const apiWin = toObservedApiWindow(window);
  return useObservedFetch(
    enabled && environment !== null && typeof api.getObservedAlphas === "function",
    `alphas|${environment}|${apiWin}|${nonce}`,
    (scoped) => scoped.getObservedAlphas?.({ environment: environment!, window: apiWin }),
    api,
  );
}

export function useObservedAlphaDetail(
  api: ExecutionApi,
  enabled: boolean,
  environment: ExecEnv | null,
  alphaId: string | null,
  window: ExecWindow,
  nonce = 0,
): ObservedAsync<ObservedAlphaDetail> {
  const apiWin = toObservedApiWindow(window);
  return useObservedFetch(
    enabled && environment !== null && alphaId !== null && typeof api.getObservedAlphaDetail === "function",
    `alpha-detail|${environment}|${alphaId}|${apiWin}|${nonce}`,
    (scoped) => scoped.getObservedAlphaDetail?.(alphaId!, { environment: environment!, window: apiWin }),
    api,
  );
}

export function useObservedAlphaDeep(
  api: ExecutionApi,
  enabled: boolean,
  environment: ExecEnv | null,
  alphaId: string | null,
  window: ExecWindow,
  nonce = 0,
): ObservedAsync<ObservedAlphaDeep> {
  const apiWin = toObservedApiWindow(window);
  return useObservedFetch(
    enabled && environment !== null && alphaId !== null && typeof api.getObservedAlphaDeep === "function",
    `alpha-deep|${environment}|${alphaId}|${apiWin}|${nonce}`,
    (scoped) => scoped.getObservedAlphaDeep?.(alphaId!, { environment: environment!, window: apiWin }),
    api,
  );
}

export function useObservedPortfolioDeep(
  api: ExecutionApi,
  enabled: boolean,
  environment: ExecEnv | null,
  portfolioId: string | null,
  window: ExecWindow,
  nonce = 0,
): ObservedAsync<ObservedPortfolioDeep> {
  const apiWin = toObservedApiWindow(window);
  return useObservedFetch(
    enabled && environment !== null && portfolioId !== null && typeof api.getObservedPortfolioDeep === "function",
    `portfolio-deep|${environment}|${portfolioId}|${apiWin}|${nonce}`,
    (scoped) => scoped.getObservedPortfolioDeep?.(portfolioId!, { environment: environment!, window: apiWin }),
    api,
  );
}

export function useObservedArchivedAlphas(
  api: ExecutionApi,
  enabled: boolean,
  nonce = 0,
): ObservedAsync<ObservedArchivedAlphasResponse> {
  return useObservedFetch(
    enabled && typeof api.getObservedArchivedAlphas === "function",
    `archived-alphas|${nonce}`,
    (scoped) => scoped.getObservedArchivedAlphas?.(),
    api,
  );
}
