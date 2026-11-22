/**
 * AI Native Loop — the one workspace shell (01_IA §19.1; hi-fi 01 frame).
 *
 * Header rows (identity line, route chip, activity chip), left rail
 * (Layers / Tools), the centre column (toolbar, chart or data card, range
 * bar, dock), the agent column (Conversation / Activity / Context, composer)
 * and the 28 px footer. Widths and heights are spec 01 §8 / the hi-fi CSS:
 * Layers 232, Agent 380, dock 300, toolbar 40, range bar 30.
 *
 * Screens 00–06 are focuses of this shell, so it owns only the frame and the
 * view state (tabs, focus chat); every fact inside comes from the stores
 * through the slots a screen passes in.
 *
 * What the shell never does: fetch, decide a state, or render a fixture
 * switcher. Focus chat (`Expand`) is a dialog with the same conversation and
 * the same composer draft; `Esc` closes it and focus returns to the element
 * that opened it (`useExpandOpener`), else to `Expand conversation`.
 */

import { LibraryButton, ResolveLink } from "./LibraryDialog"; // S12-P4A (QF-SH-23, navigation.resolve)
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom"; // S11-A1: useLocation (return context)

import type { ChipTone } from "../state/axes";
import { useViewState, type AgentTab, type DockTab, type LeftTab } from "../state/ViewStateStore";
import { resolveNavigationTarget, type NavigationTargetKey } from "../routes";
// S11-A1 (sweep, BR-09 / BR-86 AI side): session-aware step links and the entry resolver's return link
import { returnContextOf, returnLinkOf } from "../state/returnContext";
import { useWorkspace } from "../state/WorkspaceStore";
// end S11-A1
// S8-A1
import { ProviderAnnounce, ProviderConversation } from "./ProviderPanel";
import { SettingsButton } from "./PreferencesDialog"; // S12-P4B (QF-BE-12)
// end S8-A1

/**
 * Inside the Expand dialog the composer draws `Back to layout` in its own row
 * (DX-45, hi-fi expanded composer); outside it this is null.
 */
const ExpandCloseContext = createContext<(() => void) | null>(null);

export function useExpandClose(): (() => void) | null {
  return useContext(ExpandCloseContext);
}

/**
 * PV7 F-04: the element that opened focus chat. A control that opens the
 * Expand dialog (02 `Open code`) names itself here before it opens it, so
 * `Esc` returns focus to it; the header `Expand conversation` names itself.
 * When the named element is gone on close, focus falls back to `Expand
 * conversation`.
 */
const ExpandOpenerContext = createContext<((opener: HTMLElement | null) => void) | null>(null);

export function useExpandOpener(): ((opener: HTMLElement | null) => void) | null {
  return useContext(ExpandOpenerContext);
}

export interface StepLink {
  n: string;
  label: string;
  title: string;
  /** The cold-entry route; null when the focus opens only from a session (S9-F12). */
  to: string | null;
}

/** Spec 01 §8.4 step strip. Navigation only, no required order. */
export const STEPS: readonly StepLink[] = [
  // S11-A1 (sweep): 01 / 02 / 05 have cold entries (`start`, `write`, `read-results`); with a session every step opens that session (`stepPath`).
  { n: "01", label: "Start", title: "01 Start Research", to: resolveNavigationTarget("ai_native_start", null) },
  { n: "02", label: "Write", title: "02 Write Indicator", to: resolveNavigationTarget("ai_native_write", null) },
  // S4-A1 F-05a: 03 exists in S4 (target key `ai_native_refine`, cold entry; 02's Next line carries the revision).
  { n: "03", label: "Refine", title: "03 Refine Candidate", to: resolveNavigationTarget("ai_native_refine", null) },
  // S5-A1: 04 exists in S5 (target key `ai_native_verify`, cold entry; 03 `Prepare experiment` carries the experiment).
  { n: "04", label: "Verify", title: "04 Verify with QuantBT", to: resolveNavigationTarget("ai_native_verify", null) },
  { n: "05", label: "Read", title: "05 Read Results", to: resolveNavigationTarget("ai_native_read", null) },
  // S7-A1: 06 exists in S7 (target key `ai_native_next`, cold entry; 05 `Next:` / `Review decision` carry the session and the decision in focus).
  { n: "06", label: "Next", title: "06 Next Version", to: resolveNavigationTarget("ai_native_next", null) },
];

// S11-A1 (sweep): the target key of each step; with a session the step opens it bound to that session, else its cold entry.
const STEP_TARGETS: Record<string, string> = {
  "01": "ai_native_session", "02": "ai_native_write", "03": "ai_native_refine", "04": "ai_native_verify", "05": "ai_native_read", "06": "ai_native_next",
};
/** S12-P4A: the cold-entry target key of each step (no session). */
const COLD_STEP_TARGETS: Record<string, string> = {
  "01": "ai_native_start", "02": "ai_native_write", "03": "ai_native_refine", "04": "ai_native_verify", "05": "ai_native_read", "06": "ai_native_next",
};
export function stepPath(step: StepLink, sessionId: string | null): string | null {
  if (sessionId === null) return step.to;
  return resolveNavigationTarget(STEP_TARGETS[step.n] ?? "", sessionId) ?? step.to;
}
// end S11-A1

export interface AiNativeShellProps {
  screenTitle: string;
  /** `data-screen` of the frame (`01 Start Research` when omitted). */
  screenId?: string;
  /** The header CTA after the selected-work chip (05 `Open in Evidence Hub`); none when omitted. */
  headerCta?: ReactNode;
  currentStep: string;
  /** The header chip: a lowercase Task label (DX-44); `title` keeps the raw value. */
  activity: { label: string; tone: ChipTone; title?: string };
  selectedWork: string;
  identityHead: string;
  identityRest: string;
  routeChip: ReactNode;
  layers: ReactNode;
  tools: ReactNode;
  inspector: ReactNode;
  toolbar: ReactNode;
  centre: ReactNode;
  dockStatus: string;
  /** The dock tabs this screen has, in order (01's five when omitted). */
  dockTabs?: readonly { id: DockTab; label: string }[];
  /**
   * The static label in front of the dock tabs (01: `Alpha Editor — Python`).
   * `null` draws none (05: the hi-fi dock starts at `QuantBT Results`).
   */
  dockLead?: ReactNode | null;
  /** The dock tab this focus opens on (05 opens on `QuantBT Results`); the reader's pick wins after that. */
  initialDockTab?: DockTab;
  dock: Partial<Record<DockTab, ReactNode>>;
  conversation: ReactNode;
  activityPanel: ReactNode;
  contextPanel: ReactNode;
  composer: ReactNode;
  footerLeft: ReactNode;
  footerRight: ReactNode;
  /** A dialog the screen owns (05 Details drawer), drawn over the frame. */
  overlay?: ReactNode;
  // S8-A-F1
  /** The setter of the screen's one always-mounted polite live region; provider receipts are said there. */
  announce?: (line: string) => void;
  // end S8-A-F1
}

const AGENT_TABS: { id: AgentTab; label: string }[] = [
  { id: "conversation", label: "Conversation" },
  { id: "activity", label: "Activity" },
  { id: "context", label: "Context" },
];
const DOCK_TABS: { id: DockTab; label: string }[] = [
  { id: "source", label: "Source" },
  { id: "inputs", label: "Inputs" },
  { id: "problems", label: "Problems" },
  { id: "plots", label: "Plots" },
  { id: "console", label: "Console" },
];
const LEFT_TABS: { id: LeftTab; label: string }[] = [
  { id: "layers", label: "Layers" },
  { id: "tools", label: "Tools" },
];

function Tabs<T extends string>({
  label,
  tabs,
  value,
  onPick,
  idPrefix,
}: {
  label: string;
  tabs: { id: T; label: string }[];
  value: T;
  onPick: (id: T) => void;
  idPrefix: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="an-tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={`${idPrefix}-tab-${tab.id}`}
          aria-selected={value === tab.id}
          aria-controls={`${idPrefix}-panel`}
          className="an-tab"
          onClick={() => onPick(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

// S9-F12 (F12-A1-1, F12-A1-2)
/**
 * The last control of a scrolling tabpanel: shown when focused, it returns
 * focus to the panel's active tab. It is what makes a panel of text alone
 * reachable by keyboard (axe `scrollable-region-focusable`): with it focused,
 * the arrow keys scroll the panel. A real button, never a tab-order attribute.
 */
export function PanelReturn({ label, tabId }: { label: string; tabId?: string }) {
  return (
    <button type="button" className="an-panel-return mono" onClick={() => {
      const tab = tabId ? document.getElementById(tabId) : document.querySelector<HTMLElement>('[aria-label="Dock"] [aria-selected="true"]');
      tab?.focus();
    }} data-panel-return>
      {`back to the ${label} tabs`}
    </button>
  );
}
// end S9-F12

// A4-B (F77, DX-477)
/**
 * A pane's h3, visually hidden: the hi-fi draws no pane title (the tabs say what each pane holds), so the heading exists for the
 * outline and names its landmark (`aria-labelledby`), with the words the landmark's label had.
 */
function PaneHeading({ id, children }: { id: string; children: string }) {
  return (
    <h3 className="an-sr" id={id} data-pane-heading>
      {children}
    </h3>
  );
}
// end A4-B

export const FOCUSABLE = 'button:not([disabled]), a[href], textarea:not([disabled]), input:not([disabled]), select:not([disabled])';

/** Keeps Tab inside a modal panel (first ↔ last focusable), the one trap every dialog of the module uses. */
export function trapTab(event: KeyboardEvent<HTMLElement>, panel: HTMLElement | null): void {
  if (event.key !== "Tab" || !panel) return;
  const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)];
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function ExpandDialog({
  conversation,
  composer,
  onClose,
}: {
  conversation: ReactNode;
  composer: ReactNode;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const close = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    close.current?.focus();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    trapTab(event, panel.current);
  };

  return (
    <div className="an-expand" data-expand-dialog>
      <div className="an-expand-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        ref={panel}
        className="an-expand-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Conversation · expanded"
        onKeyDown={onKeyDown}
      >
        <div className="an-expand-head">
          <span className="mono" style={{ fontSize: 11, fontWeight: 600 }}>
            Conversation · expanded
          </span>
          <span style={{ flex: 1 }} />
          <span className="mono an-note">Esc</span>
          <button ref={close} type="button" className="an-btn quiet" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="an-agent-body">{conversation}</div>
        <ExpandCloseContext.Provider value={onClose}>{composer}</ExpandCloseContext.Provider>
      </div>
    </div>
  );
}

export function AiNativeShell(props: AiNativeShellProps) {
  const { view, update } = useViewState();
  // P7: narrow screens select a pane; all panes stay mounted so draft, scroll and provider state survive.
  // This local view choice never changes scope, permissions or desktop pane preferences.
  const [compactPane, setCompactPane] = useState<"workspace" | "layers" | "agent">("workspace");
  const pendingConversationFocus = useRef<HTMLElement | null>(null);
  // S11-A1: the session the steps open, and the return context the entry resolver handed over (history state only).
  const { sessionId, snapshot } = useWorkspace();
  const back = returnLinkOf(returnContextOf(useLocation().state));
  // end S11-A1
  const idBase = useId(); // A4-B (F77): the heading ids the panes are named by
  const expandOpener = useRef<HTMLButtonElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const rememberOpener = useCallback((element: HTMLElement | null) => {
    opener.current = element;
  }, []);

  /* A4-B follow-up (QA-03, UXB-T015; F86): a bypass block for the keyboard. The inline picker on 03 lists every workspace draft
     and registered version (two buttons a row) before the agent column, so Tab alone can take hundreds of stops to reach the
     composer on a busy workspace. This link is the first stop inside the shell, drawn only while focused (the Portal shell's own
     `.portal-skip-link`), and moves focus to the composer, which every focus 01–06 keeps under the agent column whatever tab is
     open. P7 compact panes reveal Agent before focusing; a disabled composer
     falls back to the selected Agent tab without changing its permission. */
  const skipToConversation = useCallback((event: MouseEvent<HTMLAnchorElement>) => {
    const shell = event.currentTarget.closest(".an-shell");
    const target = shell?.querySelector<HTMLElement>('[data-composer] textarea[aria-label="Message"]:not(:disabled)')
      ?? shell?.querySelector<HTMLElement>('.an-agent [role="tab"][aria-selected="true"]');
    if (target) {
      event.preventDefault();
      if (compactPane === "agent") target.focus();
      else {
        pendingConversationFocus.current = target;
        setCompactPane("agent");
      }
    }
  }, [compactPane]);

  useEffect(() => {
    if (compactPane === "agent" && pendingConversationFocus.current) {
      const target = pendingConversationFocus.current;
      pendingConversationFocus.current = null;
      if (target.isConnected) target.focus();
    }
  }, [compactPane]);

  useEffect(() => {
    if (wasOpen.current && !view.focusChat) {
      const target = opener.current && opener.current.isConnected ? opener.current : expandOpener.current;
      opener.current = null;
      target?.focus();
    }
    wasOpen.current = view.focusChat;
  }, [view.focusChat]);

  /* Once per mount: a focus that names its dock tab opens on it. */
  const initialDockTab = props.initialDockTab;
  useEffect(() => {
    if (initialDockTab) update({ dockTab: initialDockTab });
  }, [initialDockTab, update]);

  // S8-A1: the provider cards (egress consent, provider failure) close the conversation on every screen; nothing with the flag off.
  const conversation = (
    <>
      {props.conversation}
      <ProviderConversation />
    </>
  );
  // end S8-A1
  const agentPanel =
    view.agentTab === "conversation" ? conversation : view.agentTab === "activity" ? props.activityPanel : props.contextPanel;
  const dockTabs = props.dockTabs ?? DOCK_TABS;
  /* A tab another screen left selected (01 `Inputs` on 05) falls back to this screen's first tab. */
  const dockTab = dockTabs.some((tab) => tab.id === view.dockTab) ? view.dockTab : dockTabs[0].id;

  return (
    <ProviderAnnounce announce={props.announce} /* S8-A-F1 */>
    <ExpandOpenerContext.Provider value={rememberOpener}>
    <div className="an-root an-shell" data-screen={props.screenId ?? "01 Start Research"} data-compact-pane={compactPane}>
      <a href="#an-agent-panel" className="portal-skip-link" data-skip-to-conversation onClick={skipToConversation}>
        Skip to conversation
      </a>
      <header className="an-header">
        <div className="an-header-row1">
          <div className="an-header-crumb" style={{ flex: "none", display: "flex", alignItems: "center", gap: 8 }}>
            <ResolveLink target="ai_native_loop" targetRef={null} style={{ fontSize: 11 }} /* S12-P4A: through navigation.resolve */>
              Loop Map
            </ResolveLink>
            <span className="an-faint" aria-hidden="true">
              /
            </span>
            {/* A4-B (F77): the focus's one h2, under the module's h1; the panes below are its h3s. */}
            <h2 className="an-header-title" id={`${idBase}-title`} data-screen-heading>
              {props.screenTitle}
            </h2>
            {/* S11-A1 (BR-09 / BR-86 AI side): `Back to …` only for an allowlisted origin the entry resolver accepted. */}
            {back ? (
              <Link to={back.path} className="an-btn quiet" style={{ fontSize: 11 }} title={back.title} data-return-link>
                {back.label}
              </Link>
            ) : null}
          </div>
          <nav className="an-steps" aria-label="AI Native focus">
            {STEPS.map((step) =>
              step.n === props.currentStep ? (
                <span key={step.n} className="an-step" aria-current="page" title={step.title}>
                  {step.n} {step.label}
                </span>
              ) : stepPath(step, sessionId) ? (
                <ResolveLink
                  key={step.n}
                  className="an-step"
                  target={(sessionId ? STEP_TARGETS[step.n] : COLD_STEP_TARGETS[step.n]) as NavigationTargetKey}
                  targetRef={sessionId}
                  title={sessionId ? `${step.title} · this session` : step.title} /* S11-A1 · S12-P4A: through navigation.resolve */
                >
                  {step.n} {step.label}
                </ResolveLink>
              ) : (
                // S9-F12 (PV13 r1): 01 / 02 / 05 exist but have no cold entry; they open from a session.
                <span key={step.n} className="an-step off" title={`${step.title} · opens from a session`}>
                  {step.n} {step.label}
                  <span className="an-sr"> · opens from a session</span>
                </span>
              ),
            )}
          </nav>
          <span style={{ flex: 1 }} />
          <span className={`an-chip ${props.activity.tone}`} title={props.activity.title ?? "last Activity row · task state"} data-activity-chip>
            {props.activity.label}
          </span>
          <span
            className="an-chip"
            style={{ minWidth: 60, maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis" }}
            title="selected work · what the next turn and actions read · no gate in this header"
            data-selected-work
          >
            {props.selectedWork}
          </span>
          {props.headerCta ?? null}
          <SettingsButton /* S12-P4B (QF-BE-12): the reader's own preferences */ />
        </div>
        <div className="an-header-row2">
          {/* S12-P4A (QF-SH-23): the identity bar opens the source picker (what the session pins, Pick a source on 02, Refine on 03, Alpha Import). */}
          <LibraryButton
            label={`Switch source · ${props.identityHead}`}
            pins={snapshot?.context.pinned_refs ?? []}
            sessionId={sessionId}
            className="an-identity-btn"
            title={`${props.identityHead} ${props.identityRest} · opens the source picker · nothing changes until you pick there`}
            content={
              <>
                <span className="an-identity-head">{props.identityHead}</span>
                <span className="an-identity-rest">{props.identityRest}</span>
              </>
            }
          />
          {props.routeChip}
        </div>
      </header>

      <nav className="an-compact-nav" aria-label="Workspace panes">
        {([
          ["workspace", "Workspace", "centre"],
          ["layers", "Layers & tools", "left"],
          ["agent", "Agent", "agent"],
        ] as const).map(([pane, label, target]) => (
          <button
            key={pane}
            type="button"
            className="an-btn quiet"
            aria-pressed={compactPane === pane}
            aria-controls={`${idBase}-${target}-pane`}
            onClick={() => setCompactPane(pane)}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="an-body">
        <aside id={`${idBase}-left-pane`} className="an-left" style={{ width: view.layersWidth }} aria-labelledby={`${idBase}-left`}>
          <PaneHeading id={`${idBase}-left`}>Layers and tools</PaneHeading>
          <div className="an-tabs">
            <Tabs label="Left panel" tabs={LEFT_TABS} value={view.leftTab} onPick={(id) => update({ leftTab: id })} idPrefix="an-left" />
          </div>
          <div className="an-left-body" role="tabpanel" id="an-left-panel" aria-labelledby={`an-left-tab-${view.leftTab}`}>
            {view.leftTab === "layers" ? props.layers : props.tools}
          </div>
          <div className="an-inspector">{props.inspector}</div>
        </aside>

        <section id={`${idBase}-centre-pane`} className="an-centre" aria-labelledby={`${idBase}-centre`}>
          <PaneHeading id={`${idBase}-centre`}>Chart and dock</PaneHeading>
          <div className="an-toolbar" data-chart-toolbar>
            {props.toolbar}
          </div>
          {props.centre}
          <div className="an-dock" style={{ height: view.dockHeight }}>
            <div className="an-tabs" style={{ gap: 8 }}>
              {props.dockLead === undefined ? <span className="an-tab an-tab-static">Alpha Editor — Python</span> : props.dockLead}
              <Tabs label="Dock" tabs={[...dockTabs]} value={dockTab} onPick={(id) => update({ dockTab: id })} idPrefix="an-dock" />
              <span className="an-dock-status">{props.dockStatus}</span>
            </div>
            <div className="an-dock-body" role="tabpanel" id="an-dock-panel" aria-labelledby={`an-dock-tab-${dockTab}`}>
              {props.dock[dockTab] ?? null}
              <PanelReturn label="Dock" tabId={`an-dock-tab-${dockTab}`} /> {/* S9-F12 */}
            </div>
          </div>
        </section>

        <aside id={`${idBase}-agent-pane`} className="an-agent" style={{ width: view.agentWidth }} aria-labelledby={`${idBase}-agent`}>
          <PaneHeading id={`${idBase}-agent`}>Agent</PaneHeading>
          <div className="an-tabs">
            <Tabs label="Agent" tabs={AGENT_TABS} value={view.agentTab} onPick={(id) => update({ agentTab: id })} idPrefix="an-agent" />
            <span style={{ flex: 1 }} />
            <button
              ref={expandOpener}
              type="button"
              className="an-btn quiet"
              style={{ padding: "2px 6px" }}
              aria-label="Expand conversation"
              title="Expand conversation · long-form answers, code and tables"
              onClick={() => {
                opener.current = expandOpener.current;
                update({ focusChat: true, agentTab: "conversation" });
              }}
            >
              ⤢
            </button>
          </div>
          <div className="an-agent-body" role="tabpanel" id="an-agent-panel" aria-labelledby={`an-agent-tab-${view.agentTab}`}>
            {agentPanel}
            <PanelReturn label="Agent" tabId={`an-agent-tab-${view.agentTab}`} /> {/* S9-F12 */}
          </div>
          {view.focusChat ? null : props.composer}
        </aside>
      </div>

      <footer className="an-footer">
        <span className="mono">{props.footerLeft}</span>
        <span style={{ flex: 1 }} />
        <span className="mono">{props.footerRight}</span>
      </footer>

      {view.focusChat ? (
        <ExpandDialog conversation={conversation} composer={props.composer} onClose={() => update({ focusChat: false })} />
      ) : null}
      {props.overlay ?? null}
    </div>
    </ExpandOpenerContext.Provider>
    </ProviderAnnounce>
  );
}
