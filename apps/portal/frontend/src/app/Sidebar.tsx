/**
 * Primary navigation — rendered entirely from the Feature Registry.
 *
 * There is no hard-coded nav item here. Group order, feature order, labels,
 * routes, icons and maturity all come from `portal.registry.v1`, so a new
 * commissioned module appears by adding a registry entry (U03 exit gate).
 */
import { NavLink, useLocation } from "react-router-dom";

import { MaturityBadge } from "../components/semantic";
import { maturityPresentation, maturityStateName } from "../lib/portalState";
import {
  EXECUTION_PREVIEW_ENABLED,
  EXECUTION_PREVIEW_FEATURE_DEFAULTS,
} from "../execution/previewRegistry";
import type { PortalRegistryDocument } from "../portal/contracts";
import { featureForPath, sidebarGroups, type NavOptions } from "../portal/navigation";
import { iconFor } from "./icons";
import { usePresentationChrome } from "./presentation";

/**
 * A3-G (B4, F57): features the server reports as not serving right now, by
 * feature id, with the sentence that says why. The entry stays (the registry
 * is the navigation) but reads as off, so it never invites into a refusal.
 */
export type RuntimeOff = Readonly<Record<string, string>>;
export const RUNTIME_OFF_BADGE = "OFF";

export function Sidebar({
  registry,
  options,
  collapsed,
  onNavigate,
  runtimeOff = {},
}: {
  registry: PortalRegistryDocument;
  options: NavOptions;
  collapsed: boolean;
  /** Called after a nav click so the mobile drawer can close itself. */
  onNavigate?: () => void;
  runtimeOff?: RuntimeOff;
}) {
  const groups = sidebarGroups(registry, options);
  const owner = featureForPath(registry, useLocation().pathname);
  const badge = usePresentationChrome()?.chrome.navBadge ?? null;

  return (
    <nav className="portal-sidebar" aria-label="Primary navigation" data-collapsed={collapsed}>
      {groups.map(({ group, features }) => (
        <div key={group.id} className="portal-navgroup">
          {collapsed ? (
            <div className="portal-navgroup-rule" aria-hidden="true" />
          ) : (
            <div className="portal-navgroup-label">{group.label}</div>
          )}
          <ul>
            {features.map((feature) => {
              const presentation = maturityPresentation(feature.maturity);
              const Icon = iconFor(feature.navigation.icon_key);
              // A route the user can open RIGHT NOW as a fixture preview must
              // not say "SOON" beside itself (handoff §4.3): one truthful
              // state. Only the execution features the preview actually
              // mounts; unrelated future routes keep their maturity badge.
              const previewMounted =
                EXECUTION_PREVIEW_ENABLED &&
                (feature.id in EXECUTION_PREVIEW_FEATURE_DEFAULTS ||
                  feature.id.startsWith("EXECUTION_"));
              /* W3A: SOON / PROTOTYPE are no longer drawn as chips in the rail
                 (Bobby, 2026-10-02). The dimmed row stays, and the state moves to
                 the link's accessible name so it is still announced. */
              const stateName = previewMounted ? null : maturityStateName(feature.maturity);
              const off = runtimeOff[feature.id] ?? null; // A3-G (B4)
              /* NavLink matches by prefix, so the parent of a nested canonical
                 route also reads as active. One current entry: the feature that
                 owns the path, the same answer the breadcrumb gives. */
              const shadowed = owner !== null && owner.id !== feature.id;
              return (
                <li key={feature.id}>
                  <NavLink
                    to={feature.canonical_route}
                    end={feature.canonical_route === "/"}
                    className={({ isActive }) => `portal-navitem${isActive && !shadowed ? " portal-navitem-active" : ""}`}
                    aria-current={shadowed ? "false" : undefined}
                    style={{ opacity: off !== null ? 0.55 : previewMounted ? 1 : presentation.opacity }}
                    title={off !== null ? `${feature.label} — ${off}` : collapsed ? `${feature.label} — ${feature.description}` : feature.description}
                    data-maturity={feature.maturity}
                    data-runtime={off !== null ? "off" : undefined}
                    aria-label={
                      off !== null ? `${feature.label}, off on this server` : collapsed || stateName === null ? undefined : `${feature.label}, ${stateName}`
                    }
                    onClick={onNavigate}
                  >
                    <Icon size={15} aria-hidden="true" className="shrink-0" />
                    {collapsed ? (
                      <span className="sr-only">{feature.label}</span>
                    ) : (
                      <>
                        <span className="portal-navitem-label">{feature.label}</span>
                        {badge && badge.route === feature.canonical_route && badge.count > 0 ? (
                          <span className="portal-navbadge" data-tone={badge.tone}>{badge.count}</span>
                        ) : null}
                        {off !== null ? (
                          <span className="badge-maturity badge-maturity-dashed" data-runtime-badge>{RUNTIME_OFF_BADGE}</span>
                        ) : previewMounted ? (
                          <span className="badge-maturity badge-maturity-preview">PREVIEW</span>
                        ) : stateName === null ? (
                          <MaturityBadge maturity={feature.maturity} />
                        ) : null}
                      </>
                    )}
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
