import { useEffect, useState } from "react";

import { researchVisibility, type ResearchVisibilitySelf } from "../../../../features/admin/researchVisibilityApi";
import { PanelHead } from "../../blocks";
import { CardsTable } from "../../cardsTable";
import { Flag } from "../../Flag";

type Load =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "off" }
  | { phase: "ready"; data: ResearchVisibilitySelf };

export function ResearchSelfVisibilityPanel({
  headingId,
  enabled = true,
  readSelf = researchVisibility.self,
}: {
  headingId: string;
  enabled?: boolean;
  readSelf?: () => Promise<ResearchVisibilitySelf>;
}) {
  const [load, setLoad] = useState<Load>({ phase: enabled ? "loading" : "idle" });

  useEffect(() => {
    if (!enabled) {
      setLoad({ phase: "idle" });
      return;
    }
    let active = true;
    setLoad({ phase: "loading" });
    readSelf().then(
      (data) => {
        if (active) setLoad({ phase: "ready", data });
      },
      () => {
        if (active) setLoad({ phase: "off" });
      },
    );
    return () => {
      active = false;
    };
  }, [enabled, readSelf]);

  if (load.phase === "idle" || load.phase === "off") return null;

  return (
    <section
      className="exec-acc-panel"
      aria-labelledby={`${headingId}-research-visibility`}
      data-testid="acc-research-visibility"
    >
      <PanelHead level={2} id={`${headingId}-research-visibility`} title="Cross-workspace Research visibility" />
      {load.phase === "loading" ? (
        <p className="exec-acc-state" role="status">
          Loading effective Research workspace access.
        </p>
      ) : (
        <>
          <dl className="exec-acc-facts">
            <dt>Effective scope</dt>
            <dd>
              <Flag
                kind={load.data.scope === "ALL_WORKSPACES" ? "ok" : load.data.scope === "SPECIFIC_WORKSPACES" ? "approval" : "neutral"}
                size="sm"
                label={
                  load.data.scope === "ALL_WORKSPACES"
                    ? "All workspaces"
                    : load.data.scope === "SPECIFIC_WORKSPACES"
                      ? "Selected workspaces"
                      : "Own workspace only"
                }
              />{" "}
              {load.data.isOwnerAnchor ? <span className="exec-acc-meta">(Owner anchor authority)</span> : null}
            </dd>
            <dt>Access level</dt>
            <dd>
              <Flag
                kind={load.data.accessLevel === "FULL_ACCESS" ? "ok" : load.data.accessLevel === "READ_ONLY" ? "paused" : "na"}
                size="sm"
                label={
                  load.data.accessLevel === "FULL_ACCESS"
                    ? "Full access (read & execute)"
                    : load.data.accessLevel === "READ_ONLY"
                      ? "Read only"
                      : "Personal workspace only"
                }
              />
            </dd>
          </dl>
          {load.data.accessibleWorkspaces.length > 0 ? (
            <CardsTable
              label="Accessible Research workspaces"
              rows={load.data.accessibleWorkspaces}
              rowKey={(w) => w.workspaceId}
              columns={[
                { key: "name", label: "Workspace", render: (w) => <span>{w.name}</span> },
                {
                  key: "owner",
                  label: "Owner",
                  render: (w) => <span className="exec-acc-id">{w.ownerUsername ?? w.ownerUserId}</span>,
                },
                {
                  key: "source",
                  label: "Basis",
                  render: (w) => (
                    <span className="exec-acc-meta">
                      {w.accessSource === "MEMBERSHIP"
                        ? "Member"
                        : w.accessSource === "OWNER_ANCHOR"
                          ? "Owner anchor"
                          : "Visibility grant"}
                    </span>
                  ),
                },
                {
                  key: "level",
                  label: "Access",
                  render: (w) => (
                    <Flag
                      kind={w.accessLevel === "FULL_ACCESS" ? "ok" : "paused"}
                      size="sm"
                      label={w.accessLevel === "FULL_ACCESS" ? "Full" : "Read"}
                    />
                  ),
                },
                {
                  key: "counts",
                  label: "Research data",
                  render: (w) => `${w.runCount} runs · ${w.alphaCount} alphas`,
                },
              ]}
            />
          ) : null}
        </>
      )}
    </section>
  );
}
