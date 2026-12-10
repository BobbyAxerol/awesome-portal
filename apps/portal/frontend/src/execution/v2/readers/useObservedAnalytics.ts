import { useEffect, useState } from "react";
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

function useObservedFetch<T>(
  enabled: boolean,
  depsKey: string,
  fetcher: (scoped: ExecutionApi) => Promise<Result<T>> | undefined,
  api: ExecutionApi,
): ObservedAsync<T> {
  const [state, setState] = useState<ObservedAsync<T>>({ phase: "idle", value: null });
  useEffect(() => {
    if (!enabled) {
      setState({ phase: "idle", value: null });
      return undefined;
    }
    const controller = new AbortController();
    let cancelled = false;
    setState((prev) => ({ phase: "loading", value: prev.value }));
    const scoped = api.withReadSignal?.(controller.signal) ?? api;
    let promise: Promise<Result<T>> | undefined;
    try {
      promise = fetcher(scoped);
    } catch {
      setState({ phase: "unavailable", value: null });
      return () => { controller.abort(); };
    }
    if (!promise) {
      setState({ phase: "unavailable", value: null });
      return () => { controller.abort(); };
    }
    promise.then(
      (res) => {
        if (cancelled) return;
        if (res.ok) setState({ phase: "ready", value: res.value });
        else setState((prev) => ({ phase: "unavailable", value: prev.value }));
      },
      () => {
        if (!cancelled) setState((prev) => ({ phase: "unavailable", value: prev.value }));
      },
    );
    return () => {
      cancelled = true;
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
