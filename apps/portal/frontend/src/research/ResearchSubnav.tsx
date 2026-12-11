import { useLocation } from "react-router-dom";
import { QUANTBT_ROOT } from "../features/quantbt/routes";
import { aiNativeEntryPath } from "../features/ai-native/state/returnContext";
import { ResearchScopedLink } from "./ResearchScopedLink";

interface NavTab {
  id: string;
  label: string;
  to: string;
  isActive: (pathname: string) => boolean;
}

const PRIMARY_TABS: readonly NavTab[] = [
  {
    id: "journey",
    label: "Research Map",
    to: `${QUANTBT_ROOT}/journey`,
    isActive: (pathname) => pathname === QUANTBT_ROOT || pathname.startsWith(`${QUANTBT_ROOT}/journey`),
  },
  {
    id: "alpha-import",
    label: "Alpha Import",
    to: `${QUANTBT_ROOT}/alpha-import`,
    isActive: (pathname) => pathname.startsWith(`${QUANTBT_ROOT}/alpha-import`),
  },
  {
    id: "runs",
    label: "Run Library",
    to: `${QUANTBT_ROOT}/runs`,
    isActive: (pathname) => pathname === `${QUANTBT_ROOT}/runs` || pathname === `${QUANTBT_ROOT}/runs/`,
  },
  {
    id: "new-run",
    label: "New Run",
    to: `${QUANTBT_ROOT}/runs/new`,
    isActive: (pathname) => pathname.startsWith(`${QUANTBT_ROOT}/runs/new`),
  },
  {
    id: "compare",
    label: "Compare",
    to: `${QUANTBT_ROOT}/compare`,
    isActive: (pathname) => pathname.startsWith(`${QUANTBT_ROOT}/compare`) || /\/compare\/?$/.test(pathname),
  },
  {
    id: "atlas",
    label: "Engine Atlas",
    to: `${QUANTBT_ROOT}/atlas`,
    isActive: (pathname) => pathname.startsWith(`${QUANTBT_ROOT}/atlas`),
  },
];

/** Persistent sticky top navigation strip shared across redesigned QuantBT Research screens. */
export function ResearchSubnav() {
  const { pathname } = useLocation();
  const aiNativeActive = pathname.startsWith(`${QUANTBT_ROOT}/ai-native`);

  return (
    <nav
      aria-label="Research navigation"
      data-research-subnav
      className="no-print sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b px-6 py-2 text-[11px]"
      style={{ background: "var(--paper)", borderColor: "var(--line)" }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {PRIMARY_TABS.map((tab) => {
          const active = tab.isActive(pathname);
          return (
            <ResearchScopedLink
              key={tab.id}
              to={tab.to}
              data-subnav-tab={tab.id}
              aria-current={active ? "page" : undefined}
              className="rounded border px-2.5 py-1 transition-colors"
              style={{
                borderColor: active ? "var(--accent)" : "var(--line)",
                background: active ? "var(--paper-raised)" : "transparent",
                color: active ? "var(--accent)" : "var(--ink-soft)",
                fontWeight: active ? 600 : 500,
                textDecoration: "none",
              }}
            >
              {tab.label}
            </ResearchScopedLink>
          );
        })}
      </div>
      <ResearchScopedLink
        to={aiNativeEntryPath("ai_native_loop", { from: "quantbt" })}
        data-subnav-tab="ai-native"
        aria-current={aiNativeActive ? "page" : undefined}
        className="rounded border px-2.5 py-1 font-medium transition-colors"
        style={{
          borderColor: aiNativeActive ? "var(--accent)" : "var(--line-strong)",
          background: "var(--paper-raised)",
          color: aiNativeActive ? "var(--accent)" : "var(--ink)",
          textDecoration: "none",
        }}
      >
        AI Native Loop ⇄
      </ResearchScopedLink>
    </nav>
  );
}
