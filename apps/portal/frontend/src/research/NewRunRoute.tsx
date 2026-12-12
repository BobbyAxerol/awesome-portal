/**
 * Screen 02 on its product route (P10).
 *
 * `/research/quantbt/runs/new`. The declaration's constraints come from the
 * installed release's Atlas, so the route grid, the trial ceiling and the
 * blocked-route reasons are all the engine's facts rather than a local copy.
 * A route the release adds appears with no frontend change.
 *
 * When the Atlas cannot be read the form still renders — the reader's
 * declaration is theirs and does not disappear because a dependency did — but
 * no route is offered, and the step says why.
 */

import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { NewRun } from "./NewRun";
import { REGISTRY_MAX_PAGES, type RegistryEntry, alphaImportApi, toRefusal } from "./alphaImportClient";
import type { AtlasDocument } from "./atlas";
import { type AtlasResponse, foundationApi, toFoundationRefusal } from "./foundationClient";
import { STEPS, type StepId, type DraftConstraints, type ParameterEntry, type RunDraft, RECEIPT_ALPHA, applyCoveragePrefillFor, coveragePrefillAllowed, applyOverrides, draftFromRequestedSpec, draftIsEmpty, firstIncompleteStep, parameterEntriesFrom, planCoverage, serializeRequestedSpec, usesSpecV2 } from "./runDraft";
import { type DatasetCatalog, catalogFailureState, readDatasetCatalog } from "./datasetClient";
import { admitsSpecV2, mergeEstimates, profileTrialDefault, readCatalogIndex, readPreflightEstimate, readProfiles, seedPinned, selectProfile, specVersionOf, symbolListing } from "./dataDeclaration";
import { useWindowMetadata } from "./useWindowMetadata";
import { clearRunDraft, restoreRunDraft, runDraftScope, saveRunDraft, type RunDraftScope } from "./runDraftStore";
import { useSession } from "../auth/session";
import { useDeclarationEstimate } from "./useDeclarationEstimate";
import { setupContextFrom, setupProfilesOr, unopenedCombination, useRunSetup } from "./useRunSetup";
import { runLibraryApi, type RunLibraryItem } from "./runLibraryClient";
import { type RunRequestedSpec, cloneFailureState, readRunRequestedSpec } from "./runCloneClient";
import { runLineageFor, useNewRun, type RunLineage } from "./useNewRun";
import { useRunLabelRead } from "./useRunLabelRead";
import { NOT_MODIFIED, freezeApi, isFreezeLaneNotApplicable } from "./freezeClient";
import { isWhatIf } from "./WhatIfCard";
import type { ForkSource } from "./NewRun";
import { researchState, type ResearchState } from "./state";
import { withWorkspace } from "./runLinks";
import { AiNativeReturnLink } from "../features/ai-native/shell/ReturnLink";
import { returnContextOf } from "../features/ai-native/state/returnContext";
import { linkProtocolOf, linkedRecipe, protocolPatch, walkForwardSpanOf, type PrefillStage, type SpanResult } from "./newRunPrefill"; // A3 W2D
import { applyRecipe, recipesFromSetup } from "./runRecipes"; // A3 W2D

/** An empty declaration. Every field is the reader's to fill. */
export function emptyDraft(): RunDraft {
  return {
    bound: true,
    alphaId: "",
    alphaVersionId: "",
    strategyId: "",
    protocol: "three_window_decay",
    executionRoute: "signal_notional",
    routeParams: {},
    datasetId: "",
    symbol: "",
    /* No version is chosen yet, so no timeframe is declared; the version's first declared one is adopted once it is. */
    timeframe: "",
    windows: {
      is: { start: "", endExclusive: "" },
      oos: { start: "", endExclusive: "" },
      holdout: { start: "", endExclusive: "" },
    },
    walkForward: { start: "", endExclusive: "", splitMode: "", frequency: "", windowMode: "" },
    optimizationMode: "",
    optimizationSchedule: "",
    parameters: [],
    optunaTrials: "",
    earlyStopping: "",
    randomSeed: "",
    optimizationConfigOverrides: {},
    engineReleaseId: "",
    configDigest: "",
  };
}

/**
 * Constraints from the two typed reads.
 *
 * Every field is `null` until a response supplies it. There is no fallback —
 * the earlier `Infinity` ceiling read as "no limit", which is a claim about the
 * release that no response supported. A rule the browser could not read is a
 * rule it does not enforce, and the step says so; the server still enforces its
 * own at preflight.
 *
 * The version is located by an exact `alpha_version_id` match. An entrypoint is
 * never inferred from an identifier, and a near-match is not a match: if the
 * selected version is not in the registry, nothing is declared.
 */
export function constraintsFrom(
  atlas: AtlasDocument | null,
  registry: readonly RegistryEntry[],
  alphaVersionId: string,
  data?: {
    catalog: DatasetCatalog | null;
    datasetId: string;
    /** A symbol the server's own search said the dataset does not list. */
    unlistedSymbol?: string | null;
    /** The Atlas's served profiles; with one that admits requested-spec v2, Advanced walk-forward requires the temporal guards. */
    profiles?: ReturnType<typeof readProfiles>;
    /**
     * The draft really is a requested-spec v2 declaration (`usesSpecV2(draft)`). The temporal guards are required only
     * then: a v1 declaration (a cloned v1 run) carries none, and another enabled profile admitting v2 does not make it v2.
     */
    usesSpecV2?: boolean;
    /**
     * Routes the Alpha-bound setup serves an ENABLED recipe for (this version, dataset, symbol and timeframe). Only the fallback for an Atlas that
     * does not publish `recipes_enabled`: the Atlas now says which routes a qualified recipe opens.
     */
    openedRoutes?: ReadonlySet<string>;
  },
): DraftConstraints {
  const blocked: Record<string, string> = {};
  for (const route of atlas?.routes ?? []) {
    /* The Atlas names the current ENABLED recipes of a route (`recipes_enabled`): a route with one is opened by a qualified recipe, whatever the pinned
       engine axes say (they are the catalogue, not runtime admission). A server that predates the field is read through the Alpha-bound setup. */
    const opened = route.recipes_enabled !== undefined ? route.recipes_enabled.length > 0 : (data?.openedRoutes?.has(route.route_id) ?? false);
    if (route.axes.admission !== "P04_BASELINE_ONLY" && !opened) blocked[route.route_id] = route.reason;
  }

  const bound = registry.find((entry) => entry.alpha_version_id === alphaVersionId) ?? null;
  const declaration = bound?.declaration ?? null;

  return {
    declaredTimeframes: declaration ? declaration.timeframes : null,
    seedRequired: declaration ? declaration.determinism.seed_required : null,
    trialCeiling: atlas ? atlas.current_release.trial_ceiling : null,
    entrypoint: declaration ? declaration.entrypoint : null,
    /* E4 (audit 02-12): already in the registry response, never read until now. */
    requiredColumns: declaration?.required_columns ?? null,
    warmupBars: declaration?.warmup_bars ?? null,
    blockedRoutes: blocked,
    /* CG-P08-05: the release's own sweep ceiling; null when unpublished. */
    sweepCeiling: atlas ? (atlas.current_release.preflight_limits?.sweep_dimension_ceiling.value ?? null) : null,
    listedSymbols: data ? listedSymbolsFor(data.catalog, data.datasetId) : null,
    unlistedSymbol: data?.unlistedSymbol ?? null,
    temporalGuardsRequired: atlas?.current_release.walk_forward_options?.temporal_guards != null
      && data?.usesSpecV2 === true
      && (data?.profiles == null || data.profiles.some((profile) => profile.protocol === "advanced" && admitsSpecV2(profile))),
  };
}

/**
 * The symbols the chosen dataset lists, when the catalog served the whole list; null when it did not (no dataset, no
 * catalog, no published list, or a partial one that only the server's search can answer for).
 */
export function listedSymbolsFor(catalog: DatasetCatalog | null, datasetId: string): readonly string[] | null {
  const dataset = catalog?.datasets.find((item) => item.dataset_id === datasetId) ?? null;
  if (dataset === null || dataset.symbols.state !== "PUBLISHED") return null;
  if (symbolListing(dataset)?.partial !== false) return null;
  return dataset.symbols.items.map((item) => item.symbol.toUpperCase());
}

/** The declared parameter space of the bound version, or none. */
export function parametersFor(
  registry: readonly RegistryEntry[],
  alphaVersionId: string,
): readonly ParameterEntry[] {
  const bound = registry.find((entry) => entry.alpha_version_id === alphaVersionId);
  return bound ? parameterEntriesFrom(bound.declaration.parameter_space) : [];
}

/**
 * HiFi 02-4: when the registry holds exactly one ACTIVE version, that is the
 * only thing a bound run could be about, so the form opens on it instead of on
 * two empty selects. Zero or several ACTIVE entries preselect nothing — the
 * reader chooses; a near-match is never a match.
 */
export function soleActiveEntry(registry: readonly RegistryEntry[]): RegistryEntry | null {
  /* The receipt alphas the platform's own checks leave behind cannot create runs and are not offered. */
  const active = registry.filter((entry) => entry.lifecycle_state === "ACTIVE" && !RECEIPT_ALPHA.test(entry.alpha_id));
  return active.length === 1 ? active[0]! : null;
}

/**
 * The route. "Start over" drops the saved draft and rebuilds the whole form from blank by changing the key, so no
 * adoption ref or loaded copy of the old declaration survives it.
 */
export function NewRunRoute() {
  const { principal } = useSession();
  const [search] = useSearchParams();
  const workspaceId = search.get("workspace_id") || undefined;
  const actorId = principal?.principalId ?? null;
  const draftScope = useMemo(() => runDraftScope(actorId, workspaceId), [actorId, workspaceId]);
  const [epoch, setEpoch] = useState(0);
  const navigate = useNavigate();
  const startOver = useCallback(() => {
    clearRunDraft(draftScope);
    navigate(withWorkspace("/research/quantbt/runs/new", workspaceId), { replace: true });
    setEpoch((value) => value + 1);
  }, [navigate, workspaceId, draftScope]);
  return <NewRunRouteBody key={JSON.stringify([actorId, workspaceId ?? null, epoch])} workspaceId={workspaceId} draftScope={draftScope} onStartOver={startOver} />;
}

function NewRunRouteBody({ onStartOver, workspaceId, draftScope }: { onStartOver: () => void; workspaceId?: string; draftScope: RunDraftScope | null }) {
  const location = useLocation();
  /* A3 §7.6: opened from an AI Native focus (`Send to full verification`), the way back rides in history state. */
  const returnContext = useMemo(() => returnContextOf(location.state), [location.state]);
  const [atlas, setAtlas] = useState<AtlasResponse | null>(null);
  const [atlasState, setAtlasState] = useState<ResearchState>(() =>
    researchState({ kind: "in-flight", hasAcceptedResponse: false }),
  );

  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    foundationApi
      .atlas(workspaceId ? { workspace_id: workspaceId } : {}, controller.signal)
      .then((response) => {
        if (!live) return;
        setAtlas(response);
        setAtlasState(researchState({ kind: "ok", rowCount: 1 }));
      })
      .catch((error: unknown) => {
        if (!live || controller.signal.aborted) return;
        const refusal = toFoundationRefusal(error);
        setAtlasState({
          state: refusal.state,
          reason: refusal.message,
          mayRetry: refusal.mayRetry,
          retainsContent: false,
        });
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, []);

  const [registry, setRegistry] = useState<readonly RegistryEntry[]>([]);
  const [registryState, setRegistryState] = useState<ResearchState>(() =>
    researchState({ kind: "in-flight", hasAcceptedResponse: false }),
  );
  /* A3 C3: whether the registry read reached its last page; null until it answered. */
  const [registryComplete, setRegistryComplete] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    /* A3 C3 (DX-374): every page, not the first 200 rows; a bound reached is partial and says what was not read. */
    alphaImportApi
      .registryAll(workspaceId)
      .then((response) => {
        if (!live) return;
        setRegistry(response.entries);
        setRegistryState(researchState({ kind: "ok", rowCount: response.entries.length, declaredUnavailable: response.complete ? [] : [`registry pages past the first ${REGISTRY_MAX_PAGES}`] }));
        setRegistryComplete(response.complete);
      })
      .catch((error: unknown) => {
        if (!live) return;
        const refusal = toRefusal(error);
        setRegistryState({
          state: refusal.state,
          reason: refusal.message,
          mayRetry: refusal.mayRetry,
          retainsContent: false,
        });
      });
    return () => {
      live = false;
    };
  }, []);

  /* CG-P08-04: the research dataset catalog; the form works without it. */
  const [catalog, setCatalog] = useState<DatasetCatalog | null>(null);
  const [catalogReason, setCatalogReason] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    readDatasetCatalog(workspaceId, controller.signal)
      .then((response) => setCatalog(response))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setCatalogReason(catalogFailureState(error).reason);
      });
    return () => controller.abort();
  }, []);

  const document = atlas?.atlas ?? null;
  const [draft, setDraft] = useState<RunDraft>(() => restoreRunDraft(emptyDraft(), location.search, draftScope) ?? emptyDraft());
  const restoredOverrides = useRef({ alphaVersionId: draft.alphaVersionId, overrides: serializeRequestedSpec(draft).parameter_space_overrides });
  /* LW-07: the served profiles, read once: they decide the trial default and whether the temporal guards are required. */
  const profiles = useMemo(
    () => (atlas?.selected_release_kind === "CURRENT" ? readProfiles(atlas.portal_admission?.profiles ?? null) : null),
    [atlas],
  );
  /* A symbol the server's own search answered "not listed" for (a partial symbol list), reported by the Market data step. */
  const [symbolMiss, setSymbolMiss] = useState<string | null>(null);
  const draftUsesV2 = usesSpecV2(draft);
  /* The routes the setup serves an enabled recipe for (set from the setup read below): they are not blocked by the Atlas catalogue. */
  const [openedRoutes, setOpenedRoutes] = useState<ReadonlySet<string>>(() => new Set());
  const limits = useMemo(
    () => constraintsFrom(document, registry, draft.alphaVersionId, { catalog, datasetId: draft.datasetId, unlistedSymbol: symbolMiss, profiles, usesSpecV2: draftUsesV2, openedRoutes }),
    [document, registry, draft.alphaVersionId, catalog, draft.datasetId, symbolMiss, profiles, draftUsesV2, openedRoutes],
  );
  /*
   * W5a · `?from=<run>&fork=<cell>` (spec 07 §2.5 / §15.5): Screen 07's
   * "create sibling attempt →". The node's two values are read from the
   * server's own what-if grid for that run, never from the URL, and pinned on
   * top of the copied declaration; the submission carries SIBLING_OF so the
   * server links the new attempt to the frozen run's attempt.
   */
  const forkCell = new URLSearchParams(location.search).get("fork");
  const forkRun = new URLSearchParams(location.search).get("from");
  const [fork, setFork] = useState<ForkSource | null>(null);
  useEffect(() => {
    if (!forkRun || !forkCell) return;
    const controller = new AbortController();
    setFork({ runId: forkRun, cellId: forkCell, state: "loading", parameters: null, reason: null });
    freezeApi
      .currentSource(forkRun, { workspaceId, signal: controller.signal })
      .then((answer) => {
        if (answer === NOT_MODIFIED || isFreezeLaneNotApplicable(answer)) {
          setFork({ runId: forkRun, cellId: forkCell, state: "missing", parameters: null, reason: "That run has no what-if grid — nothing was pinned." });
          return;
        }
        const whatIf = (answer as { what_if?: unknown }).what_if;
        const cell = isWhatIf(whatIf) ? whatIf.grid?.cells.find((entry) => entry.cell_id === forkCell) ?? null : null;
        setFork(cell
          ? { runId: forkRun, cellId: forkCell, state: "ready", parameters: cell.parameters, reason: null }
          : { runId: forkRun, cellId: forkCell, state: "missing", parameters: null, reason: `Node ${forkCell} is not on that run's what-if grid — nothing was pinned.` });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFork({ runId: forkRun, cellId: forkCell, state: "missing", parameters: null, reason: "The what-if grid could not be read — nothing was pinned." });
      });
    return () => controller.abort();
  }, [forkRun, forkCell, workspaceId]);
  /*
   * `?from=<runId>` (CG-P11-07): copy the run's admitted declaration into a
   * NEW draft. The copy is only the declaration — a fresh preflight is owed,
   * and none of the original run's admission (its token, manifest, lease or
   * digests) is reused by the new submission.
   *
   * E13: the submission does now *name* the run it was copied from, as
   * `CLONE_OF`. That is a provenance edge, not a dependency — it is the only
   * thing that gives the new attempt a `parent_attempt_id`. Without it every
   * clone landed as a root: all 33 attempts on the preview read
   * `parent_state: ROOT`, Screen 10's tree never nested, and "diff vs parent"
   * was always empty.
   */
  const fromRun = new URLSearchParams(location.search).get("from");
  /* D4 walk: the "copied from" / "sibling of" banners name the run `R-WFO-020`,
     not `rrun_…`. A cold link has no list read to learn the label from, so ask. */
  useRunLabelRead(fromRun, workspaceId);
  const [clone, setClone] = useState<{ runId: string; state: ResearchState; spec: RunRequestedSpec | null } | null>(null);
  useEffect(() => {
    if (!fromRun) return;
    const controller = new AbortController();
    setClone({ runId: fromRun, state: researchState({ kind: "in-flight", hasAcceptedResponse: false }), spec: null });
    readRunRequestedSpec(fromRun, controller.signal, workspaceId)
      .then((response) => {
        setClone({ runId: fromRun, state: researchState({ kind: "ok", rowCount: 1 }), spec: response });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setClone({ runId: fromRun, state: cloneFailureState(fromRun, error), spec: null });
      });
    return () => controller.abort();
  }, [fromRun, workspaceId]);
  /* Which parent, if any, this draft may name. The rule lives beside the
     lineage types so it can be read and tested without the route. */
  const forkReady = fork?.state === "ready";
  const forkRunId = fork?.runId ?? null;
  const forkCellId = fork?.cellId ?? null;
  const cloneCopied = clone?.spec != null;
  const cloneRunId = clone?.runId ?? null;
  const lineage = useMemo<RunLineage | null>(
    () => runLineageFor(
      forkRunId && forkCellId ? { runId: forkRunId, cellId: forkCellId, ready: forkReady } : null,
      cloneRunId ? { runId: cloneRunId, copied: cloneCopied } : null,
    ),
    [forkReady, forkRunId, forkCellId, cloneCopied, cloneRunId],
  );
  const selectedAlphaEntry = useMemo(
    () =>
      registry.find((entry) => entry.alpha_version_id === draft.alphaVersionId) ??
      (draft.alphaId !== ""
        ? registry.find((entry) => entry.alpha_id === draft.alphaId && entry.lifecycle_state === "ACTIVE") ??
          registry.find((entry) => entry.alpha_id === draft.alphaId)
        : null) ??
      null,
    [registry, draft.alphaVersionId, draft.alphaId],
  );
  const effectiveWorkspaceId = workspaceId ?? selectedAlphaEntry?.workspace_id;
  const run = useNewRun(draft, limits, effectiveWorkspaceId, lineage);
  /* S02 linked-window setup: the runnable options for this exact Alpha / dataset / symbol / timeframe, read when that context settles. */
  const setup = useRunSetup(setupContextFrom(run.draft, effectiveWorkspaceId));
  useEffect(() => {
    const routes = new Set((setup.options?.profiles ?? []).filter((profile) => profile.state === "ENABLED").map((profile) => profile.execution_route));
    setOpenedRoutes((previous) => (previous.size === routes.size && [...routes].every((route) => previous.has(route)) ? previous : routes));
  }, [setup.options]);
  /* A combination no enabled profile opens cannot run: said before Run, with the server's own reason, and Run stays off. */
  const unopened = useMemo(() => unopenedCombination(run.draft, setup.options), [run.draft, setup.options]);

  const clonedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!clone?.spec || clonedFor.current === clone.runId) return;
    clonedFor.current = clone.runId;
    const copied = draftFromRequestedSpec(clone.spec.requested_spec, run.draft);
    run.patch({ ...copied, parameters: run.draft.parameters });
  }, [clone, run]);
  const prefilledFor = useRef<string | null>(null);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const alpha = query.get("alpha");
    const version = query.get("av");
    if (!alpha || !version || prefilledFor.current === version) return;
    const entry = registry.find((candidate) => candidate.alpha_id === alpha && candidate.alpha_version_id === version);
    if (!entry) return;
    prefilledFor.current = version;
    run.patch({ alphaId: entry.alpha_id, alphaVersionId: entry.alpha_version_id, strategyId: entry.strategy_id ?? entry.alpha_id });
  }, [location.search, registry, run]);

  /* HiFi 02-4: a registry with one ACTIVE version opens on it. Only for a plain
     visit: a `?alpha=`/`?av=` link, a `?from=` copy or a `?fork=` own the binding,
     and once the reader has touched the alpha or version this never runs again. */
  const preselectedFor = useRef<string | null>(null);
  useEffect(() => {
    if (preselectedFor.current !== null || registry.length === 0) return;
    const query = new URLSearchParams(location.search);
    if (query.get("alpha") || query.get("av") || query.get("from") || query.get("fork")) return;
    const only = soleActiveEntry(registry);
    if (!only) return;
    preselectedFor.current = only.alpha_version_id;
    if (run.draft.alphaId !== "" || run.draft.alphaVersionId !== "") return;
    run.patch({ alphaId: only.alpha_id, alphaVersionId: only.alpha_version_id, strategyId: only.strategy_id ?? only.alpha_id });
  }, [location.search, registry, run]);

  /* Once a version is chosen its first declared timeframe fills an empty field
     (the chip row already shows the declared set). Only an empty field: a
     copied run or the reader's own pick is never overwritten. */
  useEffect(() => {
    const first = limits.declaredTimeframes?.[0];
    if (run.draft.timeframe !== "" || run.draft.alphaVersionId === "" || first === undefined) return;
    /* A prefill already placed from month edges is re-placed on the adopted timeframe's exact bar edges
       (only values still holding the prefill; nothing new is filled here). */
    const placed = run.draft.coveragePrefill?.source ?? null;
    run.patch({
      timeframe: first,
      ...(placed ? applyCoveragePrefillFor(run.draft, planCoverage(catalog, run.draft.datasetId, run.draft.symbol, first), setup.status) : {}),
    });
  }, [limits.declaredTimeframes, run, catalog, setup.status]);

  /* While the setup read is asked the suggestion owns the windows, so a pick made then fills nothing. When the read
     answers "absent" or fails, the coverage fallback applies what that pick skipped (empty or still-prefilled fields
     only; a served setup keeps owning them). Only the pending -> fallback turn: nothing else re-fills a field. */
  const previousSetup = useRef(setup.status);
  useEffect(() => {
    const before = previousSetup.current;
    previousSetup.current = setup.status;
    if (before !== "pending" || !coveragePrefillAllowed(setup.status)) return;
    const draftNow = run.draft;
    const change = applyCoveragePrefillFor(draftNow, planCoverage(catalog, draftNow.datasetId, draftNow.symbol, draftNow.timeframe), setup.status);
    const same = JSON.stringify(change) === JSON.stringify({ windows: draftNow.windows, walkForward: draftNow.walkForward, coveragePrefill: draftNow.coveragePrefill });
    if (!same) run.patch(change);
    // Only the status turn matters; `run` and `catalog` are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setup.status]);

  /* S02_DATA: when the catalog serves exactly one available dataset it is the
     only choice, so a plain visit opens on it (with its coverage prefill). Done
     here, once, in the same way as the sole ACTIVE version: a `?from=` copy owns
     its dataset, and a dataset the reader (or a copy) already holds is kept. */
  const datasetPreselected = useRef(false);
  useEffect(() => {
    if (datasetPreselected.current || catalog === null) return;
    if (new URLSearchParams(location.search).get("from")) return;
    const available = catalog.datasets.filter((item) => item.availability === "available");
    if (available.length !== 1) return;
    datasetPreselected.current = true;
    if (run.draft.datasetId !== "") return;
    const only = available[0]!;
    run.patch({
      datasetId: only.dataset_id,
      ...applyCoveragePrefillFor(run.draft, planCoverage(catalog, only.dataset_id, run.draft.symbol, run.draft.timeframe), setup.status),
    });
  }, [catalog, location.search, run, setup.status]);

  /*
   * Binding a version adopts its declared parameter space, once.
   *
   * The browser never adds, removes or widens an entry — it adopts the surface
   * the server projected and then lets the reader narrow within it. Re-running
   * on every render would throw away those narrowings, so this fires only when
   * the selected version changes.
   */
  const adoptedFor = useRef<string | null>(null);
  useEffect(() => {
    /* A what-if fork's node arrives after the version binds; its arrival
       re-adopts once so the pins land (W5a · P16-T08). */
    const forkKey = fork?.state === "ready" ? `${fork.runId}@${fork.cellId}` : "";
    const adoptionKey = `${run.draft.alphaVersionId}|${forkKey}`;
    if (adoptedFor.current === adoptionKey) return;
    /* A restored draft can have parameters before the registry arrives. Do
       not mark an unavailable declaration adopted or erase those values. */
    if (!registry.some(entry => entry.alpha_version_id === run.draft.alphaVersionId)) return;
    const declared = parametersFor(registry, run.draft.alphaVersionId);
    adoptedFor.current = adoptionKey;
    /* A clone re-applies the copied overrides on the version's own table;
       a what-if fork then pins its node's two values on top. */
    const copied = clone?.spec?.requested_spec.parameter_space_overrides
      ?? (restoredOverrides.current.alphaVersionId === run.draft.alphaVersionId ? restoredOverrides.current.overrides : []);
    const pins = fork?.state === "ready" && fork.parameters
      ? Object.entries(fork.parameters).map(([name, value]) => ({ name, kind: "pin" as const, value: Number(value) }))
      : [];
    const merged = [...copied.filter((entry) => !pins.some((pin) => pin.name === entry.name)), ...pins];
    run.patch({ parameters: merged.length > 0 ? applyOverrides(declared, merged) : declared });
  }, [registry, run, clone, fork]);

  /*
   * The release the form was built from travels with the declaration.
   *
   * `client.engine_release_id` is the identity of the manifest whose routes,
   * ceilings and defaults this draft was declared against — so it is adopted
   * from the Atlas rather than left empty. `config_digest` is adopted the same
   * way (CG-P10-01, closed in RF-02): the Atlas publishes the digest of the
   * release configuration this form renders, and the browser sends it
   * unchanged. It never computes one; with no published digest it stays empty
   * and preflight refuses, which is the honest outcome.
   */
  useEffect(() => {
    const releaseId = document?.current_release.release_id;
    const configDigest = document?.current_release.config_digest ?? "";
    if (releaseId && (run.draft.engineReleaseId !== releaseId || run.draft.configDigest !== configDigest)) {
      run.patch({ engineReleaseId: releaseId, configDigest });
    }
  }, [document, run]);

  /*
   * An empty trials field is filled with the count the release's
   * submission profile accepts (`accepted_trial_count`), so a fresh draft is
   * one the server admits. The reader can still change it; it is never
   * overwritten after that.
   */
  /* LW-07: when the Atlas serves `portal_admission`, the profile the draft falls under fixes the trial
     count (or serves a default) and the seed; the single-profile `submission_constraints` (1 trial, no
     seed) is then not the source. Without profiles the old behaviour stands. */
  const effectiveProfiles = useMemo(() => setupProfilesOr(setup.options, profiles), [setup.options, profiles]);
  const profile = selectProfile(effectiveProfiles, {
    protocol: run.draft.protocol,
    executionRoute: run.draft.executionRoute,
    optimizationMode: run.draft.optimizationMode,
    optimizationSchedule: run.draft.optimizationSchedule,
    trials: run.draft.optunaTrials,
    /* Two advanced profiles can be enabled (v1 and v2): the one whose requested-spec version the draft serializes as. */
    specVersion: specVersionOf(usesSpecV2(run.draft)),
  });
  const staleAccepted = document?.current_release.submission_constraints?.accepted_trial_count;
  const accepted = effectiveProfiles !== null ? (profileTrialDefault(profile) ?? undefined) : staleAccepted;
  const pinnedSeed = seedPinned(profile);
  const autoSeed = pinnedSeed !== null
    ? String(pinnedSeed)
    : (limits.seedRequired === true || profile?.seedRequirement === "required") && profile?.seed.state !== "forbidden"
      ? "42"
      : null;
  /* A `?from=` copy owns the trial count. Until the read of that run has
     settled — and for good once it landed — this default must not run: it fired
     in the same commit as the copy, saw the still-empty field, and wrote the
     profile's 1 over the copied 400, so a 400-trial run came back as a 1-trial
     draft with nothing to say so. Only a copy that failed gets the default. */
  const cloneOwnsTrials = fromRun !== null
    && !(clone !== null && clone.runId === fromRun && clone.spec === null && clone.state.state !== "loading");
  /* The profile can change under a declaration (three-window → advanced, v1 → v2): a value this default
     placed follows the new profile; a value the reader typed, or a copied run's, is never replaced. */
  const placedTrials = useRef<string | null>(null);
  const placedSeed = useRef<string | null>(null);
  useEffect(() => {
    if (cloneOwnsTrials || accepted === undefined) return;
    const current = run.draft.optunaTrials;
    if (current !== "" && current !== placedTrials.current) return;
    const next = String(accepted);
    if (current !== next) run.patch({ optunaTrials: next });
    placedTrials.current = next;
  }, [accepted, run, cloneOwnsTrials]);
  useEffect(() => {
    if (cloneOwnsTrials) return;
    const current = run.draft.randomSeed;
    if (autoSeed !== null) {
      if (current !== "" && current !== placedSeed.current) return;
      if (current !== autoSeed) run.patch({ randomSeed: autoSeed });
      placedSeed.current = autoSeed;
    } else if (placedSeed.current !== null && current === placedSeed.current && (profile !== null || limits.seedRequired === false)) {
      /* The new profile or version requires/pins no seed: the value an earlier profile placed goes with it. */
      run.patch({ randomSeed: "" });
      placedSeed.current = null;
    }
  }, [autoSeed, profile, limits.seedRequired, run, cloneOwnsTrials]);

  /*
   * Spec 02 T26 / §outbound: a created run leaves the form for its own
   * progress screen. The form used to stay put with the run id in a panel and
   * no way forward — a dead end after the one action the screen exists for.
   */
  const navigate = useNavigate();
  const createdId = run.created?.run_id ?? null;
  useEffect(() => {
    if (!createdId) return;
    /* The declaration became a run: it is no longer a draft to continue. */
    clearRunDraft(draftScope);
    /* A3 §7.6: opened from an AI Native focus, the run's Progress keeps the way back (and hands this run back there). */
    const progress = withWorkspace(`/research/quantbt/runs/${encodeURIComponent(createdId)}/progress`, effectiveWorkspaceId);
    if (returnContext) navigate(progress, { state: { return_context: returnContext } });
    else navigate(progress);
  }, [createdId, navigate, effectiveWorkspaceId, draftScope, returnContext]);

  /* `?route=` from the Atlas "declare →" link preselects an offered route. */
  const routeFromQuery = new URLSearchParams(location.search).get("route");
  const routedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!routeFromQuery || routedFor.current === routeFromQuery || !document) return;
    routedFor.current = routeFromQuery;
    if (document.routes.some((route) => route.route_id === routeFromQuery) && !limits.blockedRoutes[routeFromQuery]) {
      run.patch({ executionRoute: routeFromQuery as RunDraft["executionRoute"] });
    }
  }, [routeFromQuery, document, limits, run]);

  /* QA S12 UX-2 (additive): the Atlas "declare →" link carries `?mode=&schedule=`; A3 W2D: 05 `Send to full verification` adds
     `?protocol=&profile=` over a `?from=` copy. One ordered walk (`newRunPrefill.ts`: copy → protocol → recipe → span), one stage
     per render, each starting once the one before it landed, so the copy can no longer overwrite the protocol the link names. */
  const linkProtocol = useMemo(() => linkProtocolOf(location.search), [location.search]);
  const cloneSettled = fromRun === null || (clone !== null && clone.runId === fromRun && (clone.spec === null ? clone.state.state !== "loading" : clonedFor.current === clone.runId));
  const recipes = useMemo(
    () => recipesFromSetup(setup.options, {
      atlasModes: document?.modes,
      frequencyDefault: document?.current_release.walk_forward_options?.frequency_default,
      windowModeDefault: document?.current_release.walk_forward_options?.window_mode_default,
    }),
    [setup.options, document],
  );
  const prefillStage = useRef<PrefillStage>("copy");
  const [linkedSpan, setLinkedSpan] = useState<SpanResult | null>(null);
  const [linkedPair, setLinkedPair] = useState<{ named: string; applied: boolean } | null>(null);
  useEffect(() => {
    const stage = prefillStage.current;
    if (stage === "done") return;
    if (linkProtocol === null) {
      prefillStage.current = "done";
      return;
    }
    if (stage === "copy") {
      if (!document || !cloneSettled) return;
      const change = protocolPatch(linkProtocol, document);
      prefillStage.current = "protocol";
      setLinkedPair({ named: [linkProtocol.protocol, linkProtocol.mode, linkProtocol.schedule].filter(Boolean).join(" × "), applied: change.optimizationMode !== undefined || change.protocol !== undefined });
      if (Object.keys(change).length > 0) run.patch(change);
      return;
    }
    if (stage === "protocol") {
      /* The setup answers for the copied binding; with no full context, or an answer that is absent or failed, there is no recipe to fill. */
      if (setupContextFrom(run.draft, effectiveWorkspaceId) !== null && (setup.status === "idle" || setup.status === "pending")) return;
      prefillStage.current = "recipe";
      const recipe = setup.status === "served" ? linkedRecipe(recipes, linkProtocol, run.draft) : null;
      if (recipe) run.patch(applyRecipe(recipe, run.draft));
      return;
    }
    if (stage === "recipe") {
      prefillStage.current = "done";
      if (fromRun === null) return;
      const recipe = setup.status === "served" ? linkedRecipe(recipes, linkProtocol, run.draft) : null;
      const span = walkForwardSpanOf(run.draft, recipe?.profile?.maxSpanDays ?? null);
      setLinkedSpan(span);
      if (span.kind === "derived") run.patch({ walkForward: span.walkForward });
    }
  }, [linkProtocol, document, cloneSettled, run, setup.status, recipes, fromRun, effectiveWorkspaceId]);

  /* HiFi 02-18, extended: the wizard step is written to the address and every step is one history entry, so the
     browser Back and Forward buttons walk the steps (and only the first step's Back leaves the wizard). `context` is
     the default and leaves the address clean; every other parameter is kept. */
  const locationRef = useRef(location);
  locationRef.current = location;
  const writeStep = useCallback((step: StepId, replace = false) => {
    const here = locationRef.current;
    const query = new URLSearchParams(here.search);
    const current = query.get("step");
    if (step === "context" ? current === null : current === step) return;
    if (step === "context") query.delete("step");
    else query.set("step", step);
    const text = query.toString();
    /* A3 §7.6: a step is a history entry of the same screen; it keeps the entry's state (the AI Native return context). */
    navigate({ pathname: here.pathname, search: text ? `?${text}` : "", hash: here.hash }, { replace, state: here.state });
  }, [navigate]);

  /* Keeps this component's copy of the draft in step with the controller's. */
  useEffect(() => setDraft(run.draft), [run.draft]);
  /* Autosave: every edit is kept for the session, so a reload, Back or any link out and back brings the declaration back. */
  useEffect(() => saveRunDraft(run.draft, draftScope), [run.draft, draftScope]);

  /* An address never opens Review on a declaration with nothing in it (a stale link, a Back past the draft): it opens
     the first step still to fill in. A copied or forked run fills its draft a moment after the first render, so those wait. */
  const stepFromAddress = STEPS.find((step) => step.id === new URLSearchParams(location.search).get("step"))?.id ?? "context";
  const addressQuery = new URLSearchParams(location.search);
  const ownedByLink = fromRun !== null || forkRun !== null || ["av", "mode", "route"].some((key) => addressQuery.get(key));
  const shownStep: StepId = stepFromAddress === "review" && !ownedByLink && draftIsEmpty(run.draft) ? firstIncompleteStep(run.draft, limits) : stepFromAddress;
  const [stepSyncKey, setStepSyncKey] = useState(0);
  useEffect(() => {
    if (shownStep === stepFromAddress) return;
    writeStep(shownStep, true);
    setStepSyncKey((value) => value + 1);
  }, [shownStep, stepFromAddress, writeStep]);


  /* The optional `preflight_estimate` of the answer on screen; absent means nothing new renders. */
  const preflightEstimate = useMemo(() => readPreflightEstimate(run.preflight.preflight), [run.preflight.preflight]);
  /* B7: bars per declared window and the warmup from the index, only against a v2 catalog; the preflight's own numbers win. */
  const indexServed = readCatalogIndex(catalog) !== null;
  /* The declaration-estimate route answers the whole declaration (windows, warmup, folds, conditions) in one call. */
  const declared = useDeclarationEstimate(run.draft, indexServed, undefined, undefined, effectiveWorkspaceId);
  /* The per-window bar metadata is the fallback: the route is absent (older server), failed, or the declaration is not complete enough to ask. */
  const barMetadataFallback = indexServed && (declared.status.kind === "idle" || declared.status.kind === "absent" || declared.status.kind === "error");
  const metadataEstimate = useWindowMetadata(run.draft, limits.warmupBars, barMetadataFallback, undefined, undefined, effectiveWorkspaceId);

  const [alphaRuns, setAlphaRuns] = useState<readonly RunLibraryItem[]>([]);
  useEffect(() => {
    if (!run.draft.bound || run.draft.alphaId === "") {
      setAlphaRuns([]);
      return;
    }
    const controller = new AbortController();
    let live = true;
    runLibraryApi
      .list(
        {
          ...(workspaceId ? { workspace_id: workspaceId } : { scope: "all" as const }),
          alpha: [run.draft.alphaId],
          limit: 50,
        },
        controller.signal,
      )
      .then((res) => {
        if (!live || controller.signal.aborted) return;
        setAlphaRuns(Array.isArray(res?.items) ? res.items : []);
      })
      .catch(() => {
        if (!live || controller.signal.aborted) return;
        setAlphaRuns([]);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [run.draft.bound, run.draft.alphaId, workspaceId]);
  const estimate = useMemo(
    () => mergeEstimates(preflightEstimate, declared.estimate ?? metadataEstimate),
    [preflightEstimate, declared.estimate, metadataEstimate],
  );

  /* A3 C3: a `?alpha=&av=` link to a version the registry does not serve this workspace (never registered here, retired, or
     access lost) binds nothing; it is said, with the bound the read stopped at when it did not reach the last page. */
  const linkQuery = new URLSearchParams(location.search);
  const linkedAlpha = linkQuery.get("alpha");
  const linkedVersion = linkQuery.get("av");
  const linkedMissing = linkedAlpha !== null && linkedVersion !== null && registryComplete !== null
    && !registry.some((entry) => entry.alpha_id === linkedAlpha && entry.alpha_version_id === linkedVersion);
  /* A3 C3: the draft's own version (a copied run, a restored draft) that the registry no longer serves here is said too. */
  const draftVersionMissing = !linkedMissing && run.draft.bound && run.draft.alphaVersionId !== "" && registryComplete !== null
    && !registry.some((entry) => entry.alpha_version_id === run.draft.alphaVersionId);

  return (
    <>
    <AiNativeReturnLink />
    {registryComplete === false ? (
      <div className="no-print mono mx-auto w-full max-w-[1440px] px-7 pt-3 text-[10.5px]" role="status" data-registry-partial style={{ color: "var(--ink-soft)" }}>
        Alpha list partial · the server did not return registry pages past the first {REGISTRY_MAX_PAGES} · versions past them are not offered here
      </div>
    ) : null}
    {linkedMissing ? (
      <div className="no-print mono mx-auto w-full max-w-[1440px] px-7 pt-3 text-[10.5px]" role="status" data-linked-version-missing style={{ color: "var(--ink-soft)" }}>
        linked version {linkedVersion} of {linkedAlpha} · not in the registry this workspace serves · nothing was bound
        {registryComplete ? "" : ` · the registry read stopped after ${REGISTRY_MAX_PAGES} pages`}
      </div>
    ) : null}
    {linkedPair !== null && linkedPair.applied && unopened !== null && linkProtocol !== null
      && (linkProtocol.mode === null || run.draft.optimizationMode === linkProtocol.mode) && (linkProtocol.protocol === null || run.draft.protocol === linkProtocol.protocol) ? (
      /* A3 W2D: the protocol the link named is placed, and refused here with the server's own reason; Run stays off. */
      <div className="no-print mono mx-auto w-full max-w-[1440px] px-7 pt-3 text-[10.5px]" role="status" data-linked-protocol-refused style={{ color: "var(--role-holdout)" }}>
        linked protocol {linkedPair.named} · not admitted for this binding · {unopened}
      </div>
    ) : null}
    {linkedSpan?.kind === "derived" ? (
      <div className="no-print mono mx-auto w-full max-w-[1440px] px-7 pt-3 text-[10.5px]" role="status" data-walk-forward-derived style={{ color: "var(--ink-soft)" }}>
        {linkedSpan.note} · change it on Walk-forward
      </div>
    ) : null}
    {linkedSpan?.kind === "needed" && run.draft.protocol === "advanced" && (run.draft.walkForward.start === "" || run.draft.walkForward.endExclusive === "" || run.draft.walkForward.splitMode === "") ? (
      <div className="no-print mono mx-auto w-full max-w-[1440px] px-7 pt-3 text-[10.5px]" role="status" data-walk-forward-span-needed style={{ color: "var(--ink-soft)" }}>
        walk-forward span not derived · {linkedSpan.reason} · enter Analysis start, Analysis end exclusive and First OOS instant on Walk-forward
      </div>
    ) : null}
    {draftVersionMissing ? (
      <div className="no-print mono mx-auto w-full max-w-[1440px] px-7 pt-3 text-[10.5px]" role="status" data-selected-version-missing style={{ color: "var(--ink-soft)" }}>
        selected version {run.draft.alphaVersionId} · not in the registry this workspace serves · it cannot be bound here · pick a listed version
        {registryComplete ? "" : ` · the registry read stopped after ${REGISTRY_MAX_PAGES} pages`}
      </div>
    ) : null}
    <NewRun
      workspaceId={effectiveWorkspaceId}
      initialStep={shownStep}
      stepSyncKey={stepSyncKey}
      onStepChange={writeStep}
      onSymbolMiss={setSymbolMiss}
      onStartOver={onStartOver}
      draftPersistenceAvailable={draftScope !== null}
      draft={run.draft}
      patch={run.patch}
      limits={limits}
      atlas={document}
      atlasState={atlasState}
      declarationState={registryState}
      declarationBound={registry.some((e) => e.alpha_version_id === run.draft.alphaVersionId)}
      registry={registry}
      alphaRuns={alphaRuns}
      preflight={run.preflight.preflight}
      preflightState={run.preflight.preflightState}
      clearedBecause={run.preflight.clearedBecause}
      onRunPreflight={run.preflight.runPreflight}
      preflightRefusal={run.preflight.refusal}
      preflightPending={run.preflight.pending}
      catalog={catalog}
      catalogReason={catalogReason}
      portalAdmission={atlas?.selected_release_kind === "CURRENT" ? (atlas.portal_admission?.profiles ?? null) : null}
      estimate={estimate}
      estimateStatus={declared.status}
      setup={setup}
      onRetryEstimate={declared.retry}
      cloneSource={clone ? { runId: clone.runId, state: clone.state } : null}
      forkSource={fork}
      mayCreateRun={run.mayCreateRun}
      canSubmit={run.canSubmit && unopened === null}
      unopenedCombination={unopened}
      created={run.created}
      createState={run.createState}
      outcomeUnknown={run.outcomeUnknown}
      onSubmit={run.submit}
      onRecheck={run.recheck}
    />
    </>
  );
}
