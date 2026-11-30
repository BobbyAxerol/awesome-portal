/**
 * AI Native Loop — Choose run card (NA-05 slice), next to Choose data.
 *
 * Lists the first page of the workspace's QuantBT runs through the existing
 * Research run library read (`useRunLibrary`, imported as it is) and lets the
 * reader pin one run to the session's context, so the agent's evidence tool
 * may read it: the tool reads only a run pinned as a `RUN` ref. One run is
 * pinned at a time; pinning another unpins the previous one in the same
 * `context.update` (the same rule as the range presets).
 *
 * Values are the run library's own: run id in mono, the status it publishes,
 * the creation time as an exact ISO string. S12-P7 (DX-335, walk-through
 * #16): each row leads with what tells two runs apart — the bound alpha and
 * version, the instrument, the protocol — and keeps the run id visible,
 * mono, secondary; an unpublished field says so in words. Loading, empty, denied,
 * unavailable and stale are drawn exactly as the Choose data card draws them.
 *
 * S12-P29 (R4): `alphaScope`, the alpha a QuantBT screen handed a cold 05, asks
 * the same library read for that alpha only (its `alpha` filter). The list is
 * the server's; the alpha is named on the card and stays unpinned.
 *
 * What the card never does: start, cancel or open a run, read its evidence,
 * poll, or create a session. Without a session there is nothing to pin to and
 * the buttons say so; the pin itself is the screen's dispatch, and the card
 * shows a run as pinned only once the session snapshot holds the ref.
 */

import { useEffect, useId, useState } from "react";

import { refusalState } from "../../../research/researchRefusal";
import { runLibraryApi, toLibraryRefusal, type LibraryRefusal, type RunLibraryItem, type RunLibraryResponse } from "../../../research/runLibraryClient";
import { researchState, type ResearchState } from "../../../research/state";
import { useRunLibrary, type RunLibraryController } from "../../../research/useRunLibrary";
import type { ContextRef } from "../api/types";
import { ResolveLink } from "../shell/LibraryDialog";
import { StateNotice } from "../shell/StateNotice";
import type { ChipTone } from "../state/axes";

/** At most this many runs are listed: the card is a picker, the Run Library is the list. */
export const RUN_PICK_LIMIT = 20;
/** The reason every `Pin run` carries before a session exists. */
export const RUN_PIN_NO_SESSION = "send a first message · a run is pinned to a session";

/** The RUN ref a session pins now, if any. */
export function pinnedRunOf(pins: readonly ContextRef[] | null | undefined): string | null {
  return pins?.find((ref) => ref.ref_kind === "RUN")?.ref ?? null;
}

/**
 * The `context.update` refs that pin `runId` and unpin every other RUN ref the
 * session holds. Null when `runId` is already the only pinned run.
 */
export function runPinPatch(pins: readonly ContextRef[], runId: string): { pin: ContextRef[]; unpin: ContextRef[] } | null {
  const runs = pins.filter((ref) => ref.ref_kind === "RUN");
  const unpin = runs.filter((ref) => ref.ref !== runId).map((ref) => ({ ref_kind: ref.ref_kind, ref: ref.ref }));
  const already = runs.some((ref) => ref.ref === runId);
  if (already && unpin.length === 0) return null;
  return { pin: already ? [] : [{ ref_kind: "RUN", ref: runId }], unpin };
}

// S12-P7 (DX-335)
/** `SMA regime · av 1.1.0 · BTCUSDT 1h · three_window_decay`, each part as the run library publishes it, or its typed absence. */
export function runPickHead(item: Pick<RunLibraryItem, "binding" | "instrument" | "mode">): string {
  const alpha = item.binding ? `${item.binding.alpha_name || item.binding.alpha_id} · av ${item.binding.av}` : "alpha not published";
  const instrument = item.instrument?.display ?? "instrument not published";
  return [alpha, instrument, item.mode?.protocol ?? null].filter((part): part is string => part !== null).join(" · ");
}
// end S12-P7

/** The screen a run row opens, by the row (RunLibrary `openTarget`): a legacy run has only its workspace, a run with no sealed evidence is read on Progress. */
export function runOpenTarget(item: Pick<RunLibraryItem, "source_kind" | "status">): "evidence_hub" | "run_progress" | "run_overview_legacy" {
  if (item.source_kind === "LEGACY_1_0_8_METADATA") return "run_overview_legacy";
  return item.status === "RUNNING" || item.status === "QUEUED" || item.status === "RECOVERY_REQUIRED" || item.status === "FAILED" || item.status === "CANCELLED" ? "run_progress" : "evidence_hub";
}

const STATUS_TONE: Partial<Record<RunLibraryItem["status"], ChipTone>> = {
  COMPLETED: "green",
  RUNNING: "teal",
  FAILED: "red",
  RECOVERY_REQUIRED: "red",
};

/** The page answered in the run library's own shape (a stray body is not a list of runs). */
function isRunLibraryPage(response: unknown): boolean {
  return (
    typeof response === "object" &&
    response !== null &&
    (response as { schema_version?: unknown }).schema_version === "research.run-library.v1" &&
    Array.isArray((response as { items?: unknown }).items)
  );
}

const UNKNOWN_SHAPE: ResearchState = {
  state: "unavailable",
  reason: "The run list did not answer in its published shape.",
  mayRetry: true,
  retainsContent: false,
};

interface ChooseRunProps {
  /** S12-P4A (QF-00-03): the row button's word (00 Discuss a run says `Discuss`). */
  pinLabel?: string;
  /** The session's workspace (snapshot); null before a session: the server's session default. */
  workspaceId: string | null;
  /** The RUN ref the session snapshot holds now. */
  pinnedRunId: string | null;
  /** Why `Pin run` cannot be pressed right now (no session, no `context.update` offered), or null. */
  pinBlockedReason: string | null;
  /** A pin is in flight: the buttons wait for its answer. */
  pending: boolean;
  onPin: (runId: string) => void;
  /** S12-P29 (R4): list this alpha's runs only; null or absent lists the workspace's. */
  alphaScope?: string | null;
  /** The workspace the run read answers for, to name it on an empty scoped list (the entry does not carry a Research address's scope). */
  readWorkspace?: string | null;
}

type RunList = Pick<RunLibraryController, "response" | "state" | "items" | "reload">;

/** One read of the run library for one alpha; the Library's own hook takes its filter from the address, and an entry never writes the alpha there. */
function useAlphaRuns(alphaId: string, workspaceId: string | null): RunList {
  const [response, setResponse] = useState<RunLibraryResponse | null>(null);
  const [refusal, setRefusal] = useState<LibraryRefusal | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setRefusal(null);
    runLibraryApi
      .list({ workspace_id: workspaceId ?? undefined, alpha: [alphaId] }, controller.signal)
      .then(setResponse)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setRefusal(toLibraryRefusal(error));
      });
    return () => controller.abort();
  }, [alphaId, nonce, workspaceId]);
  const items = response?.items ?? [];
  const state = refusal ? refusalState(refusal, false) : response === null ? researchState({ kind: "in-flight", hasAcceptedResponse: false }) : researchState({ kind: "ok", rowCount: items.length });
  return { response, state, items, reload: () => setNonce((value) => value + 1) };
}

export function ChooseRunCard({ alphaScope = null, readWorkspace = null, ...props }: ChooseRunProps) {
  return alphaScope === null ? <WorkspaceRunCard {...props} /> : <AlphaRunCard {...props} alpha={alphaScope} readWorkspace={readWorkspace} />;
}

function WorkspaceRunCard(props: Omit<ChooseRunProps, "alphaScope" | "readWorkspace">) {
  return <RunCard {...props} library={useRunLibrary(props.workspaceId ?? undefined)} alpha={null} readWorkspace={null} />;
}

function AlphaRunCard({ alpha, ...props }: Omit<ChooseRunProps, "alphaScope"> & { alpha: string }) {
  return <RunCard {...props} library={useAlphaRuns(alpha, props.workspaceId)} alpha={alpha} />;
}

function RunCard({
  library,
  alpha,
  readWorkspace = null,
  pinnedRunId,
  pinBlockedReason,
  pending,
  onPin,
  pinLabel = "Pin run",
}: Omit<ChooseRunProps, "alphaScope" | "workspaceId"> & { library: RunList; alpha: string | null }) {
  const readIn = readWorkspace ? `workspace ${readWorkspace}` : "your default workspace";
  const reasonId = useId();
  const shaped = library.response === null || isRunLibraryPage(library.response);
  const state = shaped ? library.state : UNKNOWN_SHAPE;
  const rows = shaped ? library.items.slice(0, RUN_PICK_LIMIT) : [];
  const more = shaped && (library.items.length > RUN_PICK_LIMIT || library.response?.page.has_more === true);

  const list = (
    <div role="list" aria-label="Runs">
      {rows.map((item) => (
        <RunRow
          key={item.run_id}
          item={item}
          pinned={item.run_id === pinnedRunId}
          blockedReason={pinBlockedReason}
          reasonId={reasonId}
          pending={pending}
          onPin={onPin}
          pinLabel={pinLabel}
        />
      ))}
      {more ? (
        <span className="mono an-note an-run-more">
          first {RUN_PICK_LIMIT} {alpha === null ? "runs" : "runs of this alpha"} · the{" "}
          <ResolveLink target="run_library" targetRef={alpha} title={alpha === null ? "opens the QuantBT Run Library" : `opens the QuantBT Run Library filtered to ${alpha}`} data-run-library-link>
            Run Library
          </ResolveLink>{" "}
          lists the rest
        </span>
      ) : null}
    </div>
  );

  return (
    <div className="an-card an-run-card" style={{ overflow: "hidden" }} data-choose-run>
      <div className="an-card-head" style={{ alignItems: "center" }}>
        <span className="an-lbl">Choose run</span>
        <span style={{ flex: 1 }} />
        <span className="mono an-note">{pinnedRunId ? `pinned: ${pinnedRunId}` : "no run pinned"}</span>
      </div>
      {alpha !== null ? (
        <div className="mono an-note an-run-reason" title="the alpha the QuantBT screen held · the list is the run library's for this alpha · nothing is pinned" data-run-scope={alpha}>
          alpha {alpha} · not pinned
        </div>
      ) : null}
      {pinBlockedReason ? (
        <div id={reasonId} className="an-reason mono an-run-reason" data-reason>
          Pin run · {pinBlockedReason}
        </div>
      ) : null}
      {state.state === "available" ? (
        list
      ) : state.state === "empty" && alpha !== null ? (
        <div className="an-empty-row" data-run-scope-empty>
          <span className="an-chip grey">no run</span>
          <span style={{ fontSize: 12 }}>no run of {alpha} is listed in {readIn}, the one AI Native read · it has no run there, or it is not an alpha of that workspace</span>
        </div>
      ) : state.state === "empty" ? (
        <div className="an-empty-row">
          <span className="an-chip grey">empty · not a failure</span>
          <span style={{ fontSize: 12 }}>The run library lists no run in this workspace.</span>
        </div>
      ) : (
        <div style={{ padding: 10 }}>
          <StateNotice
            title="Run library"
            state={state}
            recovery={
              <button type="button" className="an-btn" onClick={library.reload}>
                Read again
              </button>
            }
          >
            {state.retainsContent ? list : null}
          </StateNotice>
        </div>
      )}
    </div>
  );
}

function RunRow({
  item,
  pinned,
  blockedReason,
  reasonId,
  pending,
  onPin,
  pinLabel,
}: {
  pinLabel: string;
  item: RunLibraryItem;
  pinned: boolean;
  blockedReason: string | null;
  reasonId: string;
  pending: boolean;
  onPin: (runId: string) => void;
}) {
  const tone = STATUS_TONE[item.status] ?? "grey";
  return (
    <div className={`an-dataset ${pinned ? "on" : ""}`.trim()} role="listitem" data-run-row={item.run_id}>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
          <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, overflowWrap: "anywhere" }} data-run-head>
            {runPickHead(item)}
          </span>
          {item.display_label ? <span className="mono an-note">{item.display_label}</span> : null}
        </div>
        <span className="mono an-note">created {new Date(item.created_at_utc_ms).toISOString()}</span>
        {/* S12-P7 (DX-335): the identity stays visible, secondary. */}
        <span className="mono an-note" style={{ overflowWrap: "anywhere" }} data-run-id>
          {item.run_id}
        </span>
      </div>
      <span style={{ flex: "none", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
        <span className={`an-chip ${tone}`} title={`run status · ${item.status_basis.kind} · as the run library publishes it`}>
          {item.status}
        </span>
        <ResolveLink target={runOpenTarget(item)} targetRef={item.run_id} className="an-btn quiet mono an-drawer-link" aria-label={`open run ${item.run_id}`} title={`opens ${item.run_id} in QuantBT · pins nothing`} data-run-open={item.run_id}>
          open ›
        </ResolveLink>
        <button
          type="button"
          className={`an-btn quiet ${pinned ? "on" : ""}`.trim()}
          style={{ padding: "1px 6px", fontSize: 10.5 }}
          aria-label={pinned ? `Run ${item.run_id} pinned` : `${pinLabel} ${item.run_id}`}
          aria-pressed={pinned}
          aria-describedby={!pinned && blockedReason ? reasonId : undefined}
          /* `disabled` only for a real block: a pending pin keeps the button focusable (Chrome drops focus from a disabled element, PV5 BUG-4). */
          disabled={!pinned && blockedReason !== null}
          aria-disabled={!pinned && pending ? true : undefined}
          aria-busy={!pinned && pending ? true : undefined}
          title={pinned
            ? "the session context holds this run · the evidence tool may read it · pin another run to replace it"
            : "pins this run to the context the next turn reads · unpins the previous run"}
          onClick={pinned || pending ? undefined : () => onPin(item.run_id)}
        >
          {pinned ? "Pinned" : pinLabel}
        </button>
      </span>
    </div>
  );
}
