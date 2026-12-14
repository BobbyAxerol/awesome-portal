/**
 * Approvals cockpit (Execution Loop V2, S1b, flag key `cockpit`).
 *
 * One Approvals screen with three panes: queue, evidence, decision rail. It
 * shows what the backend publishes today: the five gate kinds the inbox serves
 * (R1, R2, exit review, live review) and the waiver register as its own lane.
 * Archive, Reactivation and Capital are selectable panels that read only what the contract
 * publishes (nothing is listed; their request control is off with one reason): `FamilyPanel`.
 *
 * It is a preview. Every decision control is disabled with
 * "Preview · not recorded" (UXM-09), and this module never calls a plan, an
 * apply or a decision write on the port: the reads are `listApprovals`,
 * `getApprovalHistory`, `getGateR1/R2`, `getLiveReview`, `getPaperExit`,
 * `getWaivers` and `getReviewCaptureCapabilities`.
 *
 * The one thing it can open is a form: "New request" shows the request drawer
 * (`?compose=request`, S3 W-REQUEST). The drawer is the only code here that
 * writes, and only on an explicit Submit click; the server decides whether the
 * write is allowed (`writeBlockedReason` is the delivery policy's word, not a
 * permission). While it is open it owns the keyboard: j/k/n/Esc do not drive the queue.
 *
 * Mount contract (the primary wires it): default export, props `{ api,
 * workspaceId?, pathSelection?, onClearPathSelection?, accessHref? }`. The V1
 * review URLs (`/governance/approvals/:id/{r1,r2,live}`,
 * `/governance/exit-reviews/:id`) can mount this same component with
 * `pathSelection` set from the route; the evidence frame links back to them.
 *
 * URL: `sel` (the open request), `view` (lane: r1, r2, exit-reviews, live, waiver; All is the default),
 * `lens` (needs, yours, closed; Open is the default) and `waiver` (the register's state filter). Lane, lens
 * and filter are written with replace, so a reload restores them and Back leaves the page (`viewUrl.ts`).
 * A researcher who opens `/governance/approvals/:id/r1` sees that one request read-only, not the list.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";

import type { ConditionRow, ExecutionApi, InboxResult } from "../../../api/ports";
import { useSession } from "../../../../auth/session";
import { PanelSkeleton, PanelState } from "../../../components/states";
import type { PanelStatus } from "../../../contracts";
import { reviewRouteFor, type DecidedRow } from "../../../screens/ApprovalInbox";
import { formatAsOf, readAsOf } from "../../boundary";
import { CardsTable, type CardsColumn } from "../../cardsTable";
import { useDockMode } from "../../Drawer";
import { Flag } from "../../Flag";
import { useExecUrlState, withContext } from "../../urlState";
import { RequestDrawer } from "../request/RequestDrawer";
import "../../css/cockpit.css";
import { useApprovalEvidence } from "./evidenceExtra";
import { EvidenceFrame, useEvidenceRead, WaiverEvidence, type EvidenceHeader, type EvidenceTarget } from "./EvidenceFrame";
import { mergeInboxRows, readRawRows, type InboxRowV2 } from "./inboxRowV2";
import {
  DECISION_KEYS,
  decidedToday as decidedTodayOf,
  deriveAccess,
  gateItems,
  kindOfGate,
  lensCounts as countLenses,
  NOT_PUBLISHED,
  ownRequests,
  PREVIEW_REASON,
  principalOf,
  serverViewFor,
  settledPanel,
  isClosedRow,
  slaView,
  statusClassOf,
  stepSelection,
  quorumText,
  waiverItems,
  type EvidenceKind,
  type FamilyLane,
  type Lane,
  type Lens,
  type Principal,
  type QueueItem,
} from "./laneModel";
import { KeysHelp } from "./KeysHelp";
import { AlphaAdmissionLane } from "./AlphaAdmissionLane";
import { familyFromView, laneFromView, lensFromUrl, waiverFromUrl, writeView, type CockpitView } from "./viewUrl";
import { FamilyPanel, FamilyRail } from "./FamilyPanel";
import { Queue, MAX_QUEUE_DOM, type WaiverFilter } from "./Queue";
import { Rail, type RailTarget } from "./Rail";

export interface CockpitProps {
  api: ExecutionApi;
  /** The workspace the URL named; omitted means the caller's own. */
  workspaceId?: string;
  /** A selection taken from a V1 review path, for requests that are not on the loaded page. */
  pathSelection?: { id: string; kind: EvidenceKind } | null;
  /** Called by Esc when the selection came from the path and not from `?sel=`. */
  onClearPathSelection?: () => void;
  /** Where "My access" goes when the page is denied (D9). */
  accessHref?: string;
  /** Why the delivery policy does not allow a governance write (`governanceWriteBlocked(policy)`), or null; forwarded to the New request drawer. */
  writeBlockedReason?: string | null;
  /** The port the New request drawer posts through: bound to the New-request screen's delivery policy (the inbox's own policy refuses writes). Falls back to `api`. */
  requestApi?: ExecutionApi;
  /** The clock for the freshness chip and "Decided today" (UTC epoch ms); injected so a test is not a race with the minute. */
  now?: () => number;
}

export const PAGE_SIZE = 50;
/** The three panes sit side by side above 1100px; cockpit.css stacks them at 1100px and below. */
const AUTO_SELECT_QUERY = "(min-width: 1101px)";
const STACKED_QUERY = "(max-width: 1100px)";
/** Rows kept in memory across pages; the queue shows at most `MAX_QUEUE_DOM` of them. */
export const MAX_LOADED_ROWS = 150;

/* ── reads ────────────────────────────────────────────────────────────────── */

type Failure = { panel: Exclude<PanelStatus, "ok" | "loading">; reason: string };

interface InboxLoad {
  status: "idle" | "loading" | "ready" | "failed";
  failure: Failure | null;
  rows: InboxRowV2[];
  warnings: string[];
  counts: InboxResult["counts"];
  totalCount: number | null;
  filteredCount: number | null;
  hasMore: boolean;
  nextCursor: string | null;
  moreBusy: boolean;
  moreError: string | null;
  /** The read this state belongs to (`inboxScope`); null before any read. A render right after the view or workspace changes still holds the previous one's state. */
  scope: string | null;
  /** The browser's clock when the first page arrived (the freshness chip's time): the Portal publishes no as-of for the inbox. */
  receivedAt: number | null;
}

/** What one inbox read is for: the server view and the workspace. */
const inboxScope = (view: string | null, workspaceId: string | undefined): string | null => (view === null ? null : `${view}\u0000${workspaceId ?? ""}`);

const IDLE_INBOX: InboxLoad = {
  status: "idle", failure: null, rows: [], warnings: [], counts: null, totalCount: null, filteredCount: null, hasMore: false, nextCursor: null, moreBusy: false, moreError: null, scope: null, receivedAt: null,
};

function useInbox(api: ExecutionApi, view: string | null, workspaceId: string | undefined, now: () => number = Date.now): InboxLoad & { loadMore(): void } {
  const clock = useRef(now);
  clock.current = now;
  const [state, setState] = useState<InboxLoad>(IDLE_INBOX);
  const latest = useRef(state);
  latest.current = state;
  const generation = useRef(0);

  useEffect(() => {
    const mine = ++generation.current;
    const scope = inboxScope(view, workspaceId);
    if (view === null) {
      setState(IDLE_INBOX);
      return;
    }
    setState({ ...IDLE_INBOX, status: "loading", scope });
    void api
      .listApprovals({ filter: view, limit: PAGE_SIZE, ...(workspaceId ? { workspaceId } : {}) })
      .then((result) => {
        if (generation.current !== mine) return;
        if (!result.ok) {
          setState({ ...IDLE_INBOX, status: "failed", scope, failure: { panel: settledPanel(result.status), reason: result.reason } });
          return;
        }
        const page = result.value.page;
        setState({
          ...IDLE_INBOX,
          status: "ready",
          scope,
          receivedAt: result.value.readAt ?? null,
          rows: mergeInboxRows(page.rows, readRawRows(result.value)),
          warnings: [...(result.warnings ?? [])],
          counts: result.value.counts,
          totalCount: page.totalCount,
          filteredCount: page.filteredCount ?? null,
          hasMore: page.hasMore === true,
          nextCursor: page.nextCursor ?? null,
        });
      })
      .catch(() => {
        if (generation.current === mine) setState({ ...IDLE_INBOX, status: "failed", scope, failure: { panel: "unavailable", reason: "The queue read did not complete." } });
      });
  }, [api, view, workspaceId]);

  const loadMore = useCallback(() => {
    const cursor = latest.current.nextCursor;
    if (view === null || cursor === null || latest.current.moreBusy) return;
    const mine = generation.current;
    setState((s) => ({ ...s, moreBusy: true, moreError: null }));
    void api
      .listApprovals({ filter: view, after: cursor, limit: PAGE_SIZE, ...(workspaceId ? { workspaceId } : {}) })
      .then((result) => {
        if (generation.current !== mine) return;
        setState((s) => {
          if (!result.ok) return { ...s, moreBusy: false, moreError: result.reason };
          const seen = new Set(s.rows.map((row) => row.id));
          const fresh = mergeInboxRows(result.value.page.rows, readRawRows(result.value)).filter((row) => !seen.has(row.id));
          return {
            ...s,
            rows: [...s.rows, ...fresh],
            warnings: [...s.warnings, ...(result.warnings ?? [])],
            hasMore: result.value.page.hasMore === true,
            nextCursor: result.value.page.nextCursor ?? null,
            moreBusy: false,
          };
        });
      })
      .catch(() => {
        if (generation.current === mine) setState((s) => ({ ...s, moreBusy: false, moreError: "The next page did not load." }));
      });
  }, [api, view, workspaceId]);

  return { ...state, loadMore };
}

interface DecidedLoad {
  rows: readonly DecidedRow[];
  note: string | null;
}

function useDecided(api: ExecutionApi, enabled: boolean, workspaceId: string | undefined): DecidedLoad {
  const [state, setState] = useState<DecidedLoad>({ rows: [], note: null });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void api
      .getApprovalHistory(workspaceId)
      .then((result) => {
        if (cancelled) return;
        setState(result.ok ? { rows: result.value.rows, note: null } : { rows: [], note: `Decision history not read: ${result.reason}` });
      })
      .catch(() => {
        if (!cancelled) setState({ rows: [], note: "Decision history not read: the read did not complete." });
      });
    return () => {
      cancelled = true;
    };
  }, [api, enabled, workspaceId]);
  return state;
}

interface WaiverLoad {
  status: "idle" | "loading" | "ready" | "failed";
  failure: Failure | null;
  rows: readonly ConditionRow[];
  total: number | null;
  hasMore: boolean;
  /** The register's own read time (`read_at`): the anchor of every lapse clock. `null` when the read states none. */
  readAt: string | null;
}

function useWaivers(api: ExecutionApi, enabled: boolean, filter: WaiverFilter): WaiverLoad {
  const [state, setState] = useState<WaiverLoad>({ status: "idle", failure: null, rows: [], total: null, hasMore: false, readAt: null });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setState({ status: "loading", failure: null, rows: [], total: null, hasMore: false, readAt: null });
    void api
      .getWaivers({ limit: PAGE_SIZE, ...(filter === "ALL" ? {} : { state: filter }) })
      .then((result) => {
        if (cancelled) return;
        setState(
          result.ok
            ? { status: "ready", failure: null, rows: result.value.rows, total: result.value.filteredCount ?? result.value.totalCount, hasMore: result.value.hasMore, readAt: result.value.readAt }
            : { status: "failed", failure: { panel: settledPanel(result.status), reason: result.reason }, rows: [], total: null, hasMore: false, readAt: null },
        );
      })
      .catch(() => {
        if (!cancelled) setState({ status: "failed", failure: { panel: "unavailable", reason: "The waiver register read did not complete." }, rows: [], total: null, hasMore: false, readAt: null });
      });
    return () => {
      cancelled = true;
    };
  }, [api, enabled, filter]);
  return state;
}

/* ── header ───────────────────────────────────────────────────────────────── */

function CountLine({ counts, status }: { counts: InboxResult["counts"]; status: InboxLoad["status"] }) {
  if (counts === null) {
    return <span className="exec-ck-counts">{status === "loading" ? "Counting" : "Queue size not published"}</span>;
  }
  return (
    <span className="exec-ck-counts">
      <strong>{counts.pending}</strong> pending
      {counts.overdue === null ? " · overdue not counted" : ` · ${counts.overdue} overdue`}
      {counts.dueSoon === null ? " · due soon not counted" : ` · ${counts.dueSoon} due soon`}
    </span>
  );
}

function Denied({ accessHref }: { accessHref?: string }) {
  const [params] = useSearchParams();
  return (
    <div className="exec-ck-denied" role="alert">
      <h1 className="exec-ck-h">You can't open this page.</h1>
      <p>Your access does not include any approval read, so no request is shown here.</p>
      {accessHref ? <Link className="exec-ck-link" to={withContext(accessHref, params)}>My access</Link> : null}
    </div>
  );
}

/* ── researcher: own requests only ────────────────────────────────────────── */

function OwnRequests({
  api,
  workspaceId,
  principal,
  pathSelection,
  onClearPathSelection,
  writeBlockedReason,
  requestApi,
}: {
  api: ExecutionApi;
  workspaceId?: string;
  principal: Principal;
  pathSelection?: CockpitProps["pathSelection"];
  onClearPathSelection?: () => void;
  writeBlockedReason?: string | null;
  requestApi?: ExecutionApi;
}) {
  const [params, setParams] = useSearchParams();
  const alphaAdmissionsOpen = params.get("view") === "alpha-admissions";
  const setAlphaAdmissionsOpen = useCallback(
    (open: boolean) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (open) {
            next.set("view", "alpha-admissions");
            next.delete("sel");
          } else {
            next.delete("view");
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  const url = useExecUrlState();
  const composing = url.value.compose === "request";
  const composeRef = useRef(false);
  composeRef.current = composing;
  const inbox = useInbox(api, "ALL", workspaceId);
  const { own, unknownOwner } = useMemo(() => ownRequests(inbox.rows, principal), [inbox.rows, principal]);

  // A request named by the path (`/governance/approvals/:id/r1`) is shown read-only, in place of the list. The page the
  // server returned says whether it is the reader's: a row on that page that is not listed as theirs is not opened. A
  // request off the page cannot be told apart here, so the evidence read (the server's own boundary) decides.
  const wanted = pathSelection ?? null;
  const onPage = wanted === null ? undefined : inbox.rows.find((row) => row.id === wanted.id);
  const isOwn = wanted !== null && own.some((row) => row.id === wanted.id);
  const settled = inbox.status === "ready" || inbox.status === "failed";
  const refused = wanted !== null && inbox.status === "ready" && onPage !== undefined && !isOwn;
  const evidenceTarget: EvidenceTarget | null = wanted !== null && settled && !refused ? { kind: wanted.kind, id: wanted.id } : null;
  const evidence = useEvidenceRead(api, evidenceTarget, workspaceId);
  const extra = useApprovalEvidence(api, evidenceTarget === null ? null : evidenceTarget.id, workspaceId);
  const header: EvidenceHeader | null =
    wanted === null || evidenceTarget === null
      ? null
      : onPage
        ? itemHeader({ kind: "gate", key: onPage.id, row: onPage })
        : { id: wanted.id, title: null, context: null, gate: null };

  const clearRef = useRef(onClearPathSelection);
  clearRef.current = onClearPathSelection;
  useEffect(() => {
    if (wanted === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;
      // The New request drawer owns Esc while it is open.
      if (composeRef.current) return;
      clearRef.current?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [wanted]);

  const columns: CardsColumn<InboxRowV2>[] = [
    {
      key: "request",
      label: "Request",
      render: (row) => (
        <span>
          <Link className="exec-ck-link" to={withContext(reviewRouteFor({ id: row.id, gate: row.gate }), params)}>{row.id}</Link>{" "}
          <b>{row.subject}</b>
          <span className="exec-ck-note"> {row.gate.replace(/_/g, " ")}</span>
        </span>
      ),
    },
    {
      key: "status",
      label: "Status",
      render: (row) =>
        row.status === null ? <span className="exec-ck-np">Status not published</span> : row.status === "PENDING" ? <Flag kind="pending" label="Awaiting approval" size="sm" /> : <Flag kind={statusClassOf(row) === "closed" ? "neutral" : "unknown"} label={row.status} size="sm" />,
    },
    { key: "approvers", label: "Approvers", numeric: true, render: (row) => quorumText(row.quorumMet, row.quorumRequired) ?? <span className="exec-ck-np">{NOT_PUBLISHED.approvers}</span> },
    { key: "clock", label: "Clock", render: (row) => slaView(row.sla)?.phrase ?? <span className="exec-ck-np">{NOT_PUBLISHED.clock}</span> },
  ];

  const drawer = <RequestDrawer api={requestApi ?? api} open={composing} onClose={() => url.set({ compose: null }, { replace: true })} writeBlockedReason={writeBlockedReason} />;

  if (wanted !== null) {
    return (
      <div className="exec-ck-page" data-screen="own-request">
        <div className="exec-ck-mast">
          <div>
            {onClearPathSelection ? (
              <button type="button" className="exec-ck-btn" onClick={onClearPathSelection}>← My requests</button>
            ) : null}
            <h1 className="exec-ck-h">My request</h1>
            <p className="exec-ck-sub">Read only · decisions are made by reviewers</p>
          </div>
        </div>
        <DockRow open={composing} drawer={drawer}>
          {!settled ? <PanelSkeleton label="Loading your request" /> : null}
          {refused ? (
            <PanelState status="denied" title="Not listed as yours" reason={`${wanted.id} is on the page the server returned, but it is not listed as created by you, so it is not opened here.`} />
          ) : null}
          {evidenceTarget !== null ? (
            <section className="exec-ck-main" aria-label="Evidence">
              <EvidenceFrame kind={evidenceTarget.kind} header={header} evidence={evidence} extra={extra} />
            </section>
          ) : null}
        </DockRow>
      </div>
    );
  }

  return (
    <div className="exec-ck-page">
      <div className="exec-ck-mast">
        <div>
          <h1 className="exec-ck-h">My requests</h1>
          <p className="exec-ck-sub">Read only · decisions are made by reviewers</p>
        </div>
        <div className="exec-ck-ctrls">
          <button
            type="button"
            className="exec-ck-btn"
            aria-pressed={alphaAdmissionsOpen}
            data-testid="ck-alpha-admissions-toggle"
            onClick={() => setAlphaAdmissionsOpen(!alphaAdmissionsOpen)}
          >
            Alpha Admissions
          </button>
          <button type="button" className="exec-ck-btn" aria-haspopup="dialog" onClick={() => url.set({ compose: "request" })}>New request</button>
        </div>
      </div>
      <DockRow open={composing} drawer={drawer}>
      {alphaAdmissionsOpen ? (
        <AlphaAdmissionLane onBack={() => setAlphaAdmissionsOpen(false)} />
      ) : (
        <>
          {inbox.status === "loading" ? <PanelSkeleton label="Loading your requests" /> : null}
          {inbox.failure ? <PanelState status={inbox.failure.panel} reason={inbox.failure.reason} /> : null}
          {inbox.status === "ready" ? (
            <section className="exec-ck-panel" aria-label="Your requests">
              <div className="exec-ck-ph"><h2 className="exec-ck-pt">Your requests</h2><span className="exec-ck-pr">Decisions are made by reviewers</span></div>
              <CardsTable
                columns={columns}
                rows={own}
                rowKey={(row) => row.id}
                label="Your requests"
                empty={<PanelState status="empty" title="No requests of yours" reason="The page the server returned holds none that you created." />}
              />
              {unknownOwner > 0 ? (
                <p className="exec-ck-note exec-ck-pad">{unknownOwner} rows on this page do not say who created them, so they are not listed as yours. Creator: {NOT_PUBLISHED.decisionCall}</p>
              ) : null}
            </section>
          ) : null}
        </>
      )}
      </DockRow>
    </div>
  );
}

/* ── the cockpit ──────────────────────────────────────────────────────────── */

function itemHeader(item: QueueItem): EvidenceHeader | null {
  if (item.kind === "waiver") return null;
  const row = item.row;
  const context = item.kind === "gate" ? [item.row.target, item.row.releaseCandidate].filter((part) => part !== null).join(" · ") : "";
  if (item.kind !== "gate") return { id: row.id, title: row.subject, context: context || null, gate: row.gate, requestedBy: null, quorum: null, left: null, closed: true };
  // The queue row publishes who asked, the approver count and the review clock; the evidence header says them again (hi-fi).
  const asked = item.row.requester ?? item.row.creator;
  return {
    id: row.id,
    title: row.subject,
    context: context || null,
    gate: row.gate,
    requestedBy: asked === null ? null : asked.username ?? asked.userId,
    quorum: item.row.quorumMet !== null && item.row.quorumRequired !== null ? { met: item.row.quorumMet, required: item.row.quorumRequired } : null,
    left: slaView(item.row.sla)?.phrase ?? null,
    closed: isClosedRow(item.row),
  };
}

/**
 * The page body and the New request drawer in one row. Docked (wider than 1500px, `useDockMode`) the open drawer is a
 * 380px column on the right, the way the shared Drawer sits beside the Fleet and Operations tables; at 1500px and below
 * it overlays the page and the row is a single column. The drawer stays a child of the row either way, so it keeps its
 * mount and its draft.
 */
function DockRow({ open, drawer, children }: { open: boolean; drawer: ReactNode; children: ReactNode }) {
  const mode = useDockMode();
  return (
    <div className="exec-ck-dockrow" data-docked={open && mode === "dock" ? "true" : "false"}>
      <div className="exec-ck-dockbody">{children}</div>
      {drawer}
    </div>
  );
}

/**
 * The freshness chip. The time is the instant the Portal published for the read (`read_at`), never this browser's clock; when the
 * Portal publishes none the chip says so. It is never "Fresh". While the read is out, or when it failed, the chip says that instead.
 */
function FreshnessChip({ status, receivedAt }: { status: InboxLoad["status"]; receivedAt: number | null }) {
  const at = receivedAt === null ? null : readAsOf(receivedAt);
  const text = status === "failed" ? "Queue not read" : status === "ready" ? (at !== null ? `Queue read ${formatAsOf(at)}` : "Queue read time not published") : "Reading the queue";
  return (
    <span className="exec-ck-fresh" data-testid="ck-fresh" data-state={status === "ready" ? "read" : status === "failed" ? "failed" : "reading"} title={status === "ready" ? "The instant the Portal states it read the queue." : undefined}>
      {text}
    </span>
  );
}

function DecisionCockpit({ api, workspaceId, pathSelection, onClearPathSelection, writeBlockedReason, requestApi, principal, now = Date.now }: CockpitProps & { principal: Principal }) {
  const url = useExecUrlState();
  // The New request drawer (`?compose=request`) owns the keyboard while it is open: j/k/n/Esc inside it do not drive the queue.
  const composing = url.value.compose === "request";
  const composeRef = useRef(false);
  composeRef.current = composing;
  const [params, setParams] = useSearchParams();
  const alphaAdmissionsOpen = params.get("view") === "alpha-admissions";
  // Lane, lens and waiver filter are the URL's (M9): a reload and Back restore them; a bad value reads as the default.
  const lane: Lane = laneFromView(url.value.view);
  // Archive, Reactivation and Capital are panels, not gate lanes: the gate lane then reads as All and keeps its counts.
  const family = familyFromView(url.value.view);
  const lens: Lens = lensFromUrl(params.get("lens"));
  const waiverFilter: WaiverFilter = waiverFromUrl(params.get("waiver"));
  const setAlphaAdmissionsOpen = useCallback(
    (open: boolean) => {
      const next = new URLSearchParams(params);
      if (open) {
        next.set("view", "alpha-admissions");
        next.delete("sel");
        next.delete("lens");
        next.delete("waiver");
      } else {
        next.delete("view");
      }
      setParams(next, { replace: true });
    },
    [params, setParams],
  );
  const setView = useCallback((patch: CockpitView) => setParams(writeView(params, patch), { replace: true }), [params, setParams]);
  const setLane = useCallback((next: Lane) => setView({ lane: next }), [setView]);
  const setFamily = useCallback((next: FamilyLane) => setView({ family: next }), [setView]);
  const setLens = useCallback((next: Lens) => setView({ lens: next }), [setView]);
  const setWaiverFilter = useCallback((next: WaiverFilter) => setView({ waiver: next }), [setView]);
  useEffect(() => {
    if (alphaAdmissionsOpen) return;
    const canonical = writeView(params, { lane, lens, waiver: waiverFilter, family });
    if (canonical.toString() !== params.toString()) setParams(canonical, { replace: true });
  }, [alphaAdmissionsOpen, params, setParams, lane, lens, waiverFilter, family]);
  const [announcement, setAnnouncement] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);

  // The waiver lane keeps the gate queue loaded (all gates) so the header counts and any selected gate stay honest.
  const inbox = useInbox(api, serverViewFor(lane === "waiver" ? "all" : lane), workspaceId, now);
  const decided = useDecided(api, true, workspaceId);
  const waivers = useWaivers(api, lane === "waiver", waiverFilter);
  // The decisions of the history read made today (UTC), counted at the clock of the page. Re-read with the history, never polled.
  const decidedNow = inbox.receivedAt ?? now();
  const decidedTodayRows = useMemo(() => decidedTodayOf(decided.rows, decidedNow), [decided.rows, decidedNow]);

  const items: QueueItem[] = useMemo(
    () =>
      lane === "waiver"
        ? waiverItems(waivers.rows)
        : gateItems({ rows: inbox.rows, decided: decided.rows, lane, lens, principal }),
    [lane, lens, inbox.rows, decided.rows, waivers.rows, principal],
  );
  const counts = useMemo(() => (lane === "waiver" ? null : countLenses(inbox.rows, lane, principal)), [lane, inbox.rows, principal]);

  // Lane chips carry a count (HIFI). The server publishes no per-lane count, so it is taken from the last page the
  // All lane loaded and kept while another lane is open; it is an at-least number when that page had more.
  const [allPage, setAllPage] = useState<{ rows: readonly InboxRowV2[]; more: boolean } | null>(null);
  const allScope = inboxScope(serverViewFor("all"), workspaceId);
  // A new workspace, or a new api for the same one, owns none of the old page: drop it before anything else can read it.
  useEffect(() => {
    setAllPage(null);
  }, [api, workspaceId]);
  useEffect(() => {
    // Only the All read counts, and only the state that belongs to it: on the render where the lane flips, `inbox`
    // still holds the previous lane's rows (its scope differs), and they must not become the chips' numbers.
    if (lane !== "all" || inbox.scope !== allScope) return;
    if (inbox.status === "ready") setAllPage({ rows: inbox.rows, more: inbox.hasMore });
    else if (inbox.status === "loading" || inbox.status === "failed") setAllPage(null);
  }, [lane, allScope, inbox.scope, inbox.status, inbox.rows, inbox.hasMore]);
  const laneCounts = useMemo(() => {
    if (allPage === null) return null;
    const open = (id: Exclude<Lane, "waiver">) => gateItems({ rows: allPage.rows, decided: [], lane: id, lens: "open", principal }).length;
    return { all: open("all"), r1: open("r1"), r2: open("r2"), exit: open("exit"), live: open("live") };
  }, [allPage, principal]);

  // A link that interpolated a missing id (`?sel=undefined`) names nothing: it is no selection, and the page never prints the word.
  const rawSel = url.value.sel;
  const selectedKey = (rawSel !== null && rawSel !== "undefined" && rawSel !== "null" && rawSel.trim() !== "" ? rawSel : null) ?? pathSelection?.id ?? null;

  // The reads this lane waits for have answered (the first-load effect below uses the same word).
  const settled = lane === "waiver" ? waivers.status === "ready" || waivers.status === "failed" : inbox.status === "ready" || inbox.status === "failed";

  // The selection is found among everything loaded, not only what the lens shows, so changing lens keeps the evidence open.
  const selected: QueueItem | null = useMemo(() => {
    if (selectedKey === null) return null;
    const visible = items.find((item) => item.key === selectedKey);
    if (visible) return visible;
    const row = inbox.rows.find((candidate) => candidate.id === selectedKey);
    if (row) return { kind: "gate", key: row.id, row };
    const old = decided.rows.find((candidate) => candidate.id === selectedKey);
    if (old) return { kind: "decided", key: old.id, row: old };
    const waiver = waivers.rows.find((candidate) => candidate.conditionId === selectedKey);
    return waiver ? { kind: "waiver", key: waiver.conditionId, row: waiver } : null;
  }, [selectedKey, items, inbox.rows, decided.rows, waivers.rows]);

  let evidenceTarget: EvidenceTarget | null = null;
  let header: EvidenceHeader | null = null;
  let unknownReason: string | null = null;
  let pendingId: string | null = null;
  if (family !== null) {
    // A family panel reads nothing of a gate: no evidence read for a leftover selection.
  } else if (selected && selected.kind !== "waiver") {
    evidenceTarget = { kind: kindOfGate(selected.row.gate), id: selected.row.id };
    header = itemHeader(selected);
  } else if (selectedKey !== null && !selected) {
    if (pathSelection && pathSelection.id === selectedKey) {
      evidenceTarget = { kind: pathSelection.kind, id: selectedKey };
      header = { id: selectedKey, title: null, context: null, gate: null };
    } else if (!settled) {
      // The queue is still being read: the request the address names may be on it. Say that, not "not on this page" (UI review D9).
      pendingId = selectedKey;
    } else {
      unknownReason = `${selectedKey} is not among the requests loaded here (the queue loads ${PAGE_SIZE} at a time), so it cannot be opened from this list. Open it from its own review link, or press Esc to clear it.`;
    }
  }
  const evidence = useEvidenceRead(api, evidenceTarget, workspaceId);
  const extra = useApprovalEvidence(api, evidenceTarget === null ? null : evidenceTarget.id, workspaceId);

  const target = evidenceTarget;
  const railTarget: RailTarget | null =
    selected?.kind === "waiver"
      ? { kind: "waiver", id: selected.key, row: null, decided: null, waiver: selected.row }
      : target
        ? {
            kind: target.kind,
            id: target.id,
            row: selected?.kind === "gate" ? selected.row : inbox.rows.find((row) => row.id === target.id) ?? null,
            // A decided request opened by its approval id (a review path) is found through the history row's `approvalId`, not only its decision id.
            decided: decided.rows.find((row) => row.id === target.id || row.approvalId === target.id) ?? null,
            waiver: null,
          }
        : null;

  /* keys: J/K move, Esc clears, A/R/N announce why they do nothing */
  const keyState = useRef({ keys: [] as string[], selectedKey: null as string | null, hadSel: false });
  keyState.current = { keys: alphaAdmissionsOpen || family !== null ? [] : items.slice(0, MAX_QUEUE_DOM).map((item) => item.key), selectedKey, hadSel: url.value.sel !== null };
  // While the shortcut list is open it owns the keyboard (it closes itself on Esc).
  const helpRef = useRef(false);
  helpRef.current = helpOpen;
  const urlSet = url.set;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;
      if (composeRef.current) return;
      const { keys, selectedKey: current, hadSel } = keyState.current;
      const key = event.key.toLowerCase();
      if (helpRef.current) return;
      if (event.key === "?") {
        event.preventDefault();
        setHelpOpen(true);
      } else if (key === "j" || key === "k") {
        event.preventDefault();
        const next = stepSelection(keys, current, key === "j" ? "next" : "previous");
        if (next !== null && next !== current) urlSet({ sel: next }, { replace: true });
      } else if (event.key === "Escape") {
        setAnnouncement("");
        if (hadSel) urlSet({ sel: null }, { replace: true });
        else onClearPathSelection?.();
      } else if (key === "a" || key === "r" || key === "n") {
        event.preventDefault();
        setAnnouncement(`${DECISION_KEYS[key]} (${key.toUpperCase()}): ${PREVIEW_REASON}`);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [urlSet, onClearPathSelection]);

  // Stacked, the evidence sits below the whole queue: bring it into view when a request is picked.
  // The scroll waits for the new selection to be in the page (the evidence column re-renders), then brings the detail to the top: a tap on a
  // card changes what the reader sees (QA1 I-23). Wide, the detail is already beside the queue and nothing scrolls.
  const wantDetail = useRef(false);
  const select = useCallback(
    (key: string) => {
      urlSet({ sel: key });
      if (typeof window.matchMedia === "function" && window.matchMedia(STACKED_QUERY).matches) wantDetail.current = true;
    },
    [urlSet],
  );
  useEffect(() => {
    if (!wantDetail.current || selectedKey === null) return;
    wantDetail.current = false;
    requestAnimationFrame(() => document.querySelector(".exec-ck-main")?.scrollIntoView?.({ block: "start" }));
  }, [selectedKey]);

  // First load on a wide screen opens the request that most needs the reader, so the evidence and the decision
  // rail are not an empty page (HIFI selects one). Once per mount: Esc still clears, and a link's `sel` wins.
  // At 1100px and below the panes stack, so an unasked-for selection would push the queue away: nothing is chosen there.
  const firstLoadDone = useRef(false);
  useEffect(() => {
    if (firstLoadDone.current || !settled) return;
    firstLoadDone.current = true;
    if (alphaAdmissionsOpen || selectedKey !== null || items.length === 0 || family !== null) return;
    const wide = typeof window.matchMedia === "function" ? window.matchMedia(AUTO_SELECT_QUERY).matches : true;
    if (!wide) return;
    const first = items.find((item) => item.kind === "gate" && item.row.needsYou === true) ?? items[0]!;
    urlSet({ sel: first.key }, { replace: true });
  }, [alphaAdmissionsOpen, settled, selectedKey, items, urlSet, family]);

  const total = inbox.filteredCount ?? inbox.totalCount;
  const footer =
    lane === "waiver"
      ? `${waivers.rows.length} loaded${waivers.total !== null ? ` of ${waivers.total}` : " · total not published"}${waivers.hasMore ? " · more exist" : ""}`
      : `${items.length} shown · ${inbox.rows.length} loaded${total !== null ? ` of ${total}` : " · total not published"}${inbox.rows.length >= MAX_LOADED_ROWS && inbox.hasMore ? ` · top ${MAX_LOADED_ROWS} kept, narrow the lane for the rest` : ""}`;

  const loading = lane === "waiver" ? waivers.status === "loading" : inbox.status === "loading";
  const failure = lane === "waiver" ? waivers.failure : inbox.failure;
  const partialNote = lane === "waiver" ? null : inbox.warnings.length > 0 ? `Some rows could not be read: ${inbox.warnings.join("; ")}` : null;

  return (
    <div className="exec-ck-page">
      <div className="exec-ck-mast">
        <div>
          <h1 className="exec-ck-h">Approvals</h1>
          <p className="exec-ck-sub" data-testid="ck-subtitle">Every decision, sorted by SLA</p>
        </div>
        <div className="exec-ck-ctrls">
          <CountLine counts={inbox.counts} status={inbox.status} />
          <FreshnessChip status={inbox.status} receivedAt={inbox.receivedAt} />
          <button
            type="button"
            className="exec-ck-btn"
            aria-pressed={alphaAdmissionsOpen}
            data-testid="ck-alpha-admissions-toggle"
            onClick={() => setAlphaAdmissionsOpen(!alphaAdmissionsOpen)}
          >
            Alpha Admissions
          </button>
          <button type="button" className="exec-ck-btn" aria-haspopup="dialog" onClick={() => setHelpOpen(true)}>
            <kbd>?</kbd> Keys
          </button>
          {/* Pushes a history entry, so Back closes the drawer; the drawer's own close replaces. */}
          <button type="button" className="exec-ck-btn" aria-haspopup="dialog" onClick={() => url.set({ compose: "request" })}>New request</button>
        </div>
      </div>
      <p className="exec-ck-banner" role="note">Preview build. Decisions are shown here, not recorded.</p>

      <DockRow
        open={composing}
        drawer={
          /* Always mounted and driven by `open`: the draft survives Back, and the Run Library is read on first open only. */
          <RequestDrawer api={requestApi ?? api} open={composing} onClose={() => url.set({ compose: null }, { replace: true })} writeBlockedReason={writeBlockedReason} />
        }
      >
      {alphaAdmissionsOpen ? (
        <AlphaAdmissionLane onBack={() => setAlphaAdmissionsOpen(false)} />
      ) : (
      <div className="exec-ck">
        <Queue
          lane={lane}
          onLane={setLane}
          family={family}
          onFamily={setFamily}
          lens={lens}
          onLens={setLens}
          waiverFilter={waiverFilter}
          onWaiverFilter={setWaiverFilter}
          items={items}
          selectedKey={selectedKey}
          onSelect={select}
          loading={loading}
          failure={failure}
          partialNote={partialNote}
          lensCounts={counts}
          laneCounts={laneCounts}
          laneCountsAtLeast={allPage?.more === true}
          onHelp={() => setHelpOpen(true)}
          moreAvailable={lane !== "waiver" && inbox.hasMore && inbox.rows.length < MAX_LOADED_ROWS}
          onMore={inbox.loadMore}
          moreBusy={inbox.moreBusy}
          moreError={inbox.moreError}
          footer={footer}
          principal={principal}
          historyNote={decided.note}
          decidedToday={{ rows: decidedTodayRows, note: decided.note }}
          waiverReadAt={waivers.readAt}
        />
        <section className="exec-ck-main" aria-label="Evidence">
          {/* Where the panes stack the decision is below the evidence: two jumps, up to the queue and down to the decision (QA1 I-19). */}
          {/* With nothing selected there is no decision to go to (QA2 R3-25) and nothing to go back from: the queue is what is right above.
              Both jumps exist only while a request is open (UI review D9). */}
          {selectedKey !== null && family === null ? (
            <div className="exec-ck-jumps">
              <button type="button" className="exec-ck-backq" onClick={() => document.querySelector(".exec-ck-q")?.scrollIntoView?.({ block: "start" })}>Back to the queue</button>
              <button type="button" className="exec-ck-backq" onClick={() => document.querySelector(".exec-ck-rail")?.scrollIntoView?.({ block: "start" })}>Go to the decision</button>
            </div>
          ) : null}
          {family !== null ? (
            <FamilyPanel family={family} />
          ) : selected?.kind === "waiver" ? (
            <WaiverEvidence row={selected.row} register={waivers.rows} readAt={waivers.readAt} onSelect={select} />
          ) : (
            <EvidenceFrame
              kind={evidenceTarget?.kind ?? null}
              header={header}
              evidence={evidence}
              unknownReason={unknownReason}
              pendingId={pendingId}
              extra={extra}
            />
          )}
        </section>
        <aside className="exec-ck-rail" aria-label="Decision">
          {family !== null ? (
            <FamilyRail family={family} />
          ) : (
            <Rail api={api} target={railTarget} evidence={evidence} principal={principal} workspaceId={workspaceId} extra={extra} />
          )}
        </aside>
      </div>
      )}
      </DockRow>

      <p className="exec-ck-live" role="status" aria-live="polite">{announcement}</p>
      {helpOpen ? <KeysHelp onClose={() => setHelpOpen(false)} /> : null}
    </div>
  );
}

/* ── entry ────────────────────────────────────────────────────────────────── */

export default function ApprovalsCockpit(props: CockpitProps) {
  const { access, principal } = useSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const alphaAdmissionsOpen = searchParams.get("view") === "alpha-admissions";
  const who = useMemo(
    () => principalOf({ principalId: principal?.principalId, userId: access.kind === "ready" ? access.access.userId : null, username: principal?.username }),
    [principal, access],
  );
  const capabilities = useMemo(() => new Set(access.kind === "ready" ? access.access.capabilities : []), [access]);

  if (access.kind === "loading") return <div className="exec-ck-page"><PanelSkeleton label="Reading your access" /></div>;
  if (access.kind === "unavailable") {
    return (
      <div className="exec-ck-page">
        <PanelState status="unavailable" title="Access not read" reason="Your access could not be read, so this page cannot tell what you may open. This is not a denial." />
      </div>
    );
  }
  const mode = deriveAccess(capabilities).mode;
  if (mode === "denied") {
    if (alphaAdmissionsOpen) {
      return (
        <div className="exec-ck-page">
          <AlphaAdmissionLane
            onBack={() => {
              const next = new URLSearchParams(searchParams);
              next.delete("view");
              setSearchParams(next, { replace: true });
            }}
          />
        </div>
      );
    }
    return <div className="exec-ck-page"><Denied accessHref={props.accessHref} /></div>;
  }
  if (mode === "own") {
    return (
      <OwnRequests
        api={props.api}
        workspaceId={props.workspaceId}
        principal={who}
        pathSelection={props.pathSelection}
        onClearPathSelection={props.onClearPathSelection}
        writeBlockedReason={props.writeBlockedReason}
        requestApi={props.requestApi}
      />
    );
  }
  return <DecisionCockpit {...props} principal={who} />;
}
