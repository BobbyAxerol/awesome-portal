/**
 * AI Native Loop — 06 lineage dock (spec 06 §3.1 steps 1 and 3, §6 lineage
 * row, §8.4 Dock; S7_COMMON DX-210; hi-fi `AI Native 06 Next Version.dc.html`
 * dock, layout only).
 *
 * Two dock panels of screen 06. `Lineage`: the research lineage of the alpha
 * (S7-6) as a list readable as text — one row per node (registered version,
 * workspace draft, run) with its state in words, id, digest and the research
 * relations it states (`derived_from_source <version>` on the child), then
 * the registry lifecycle in its own section, verbatim from the S2 lineage
 * receipt and never drawn as a parent (UXB-T072, 06-A10). `Diff`: the child
 * head against its origin bytes through the shared `DiffView`; when the two
 * sources are not both read the panel says `NOT_COMPUTED` and why.
 *
 * What this file never does: fetch, convert registry `supersedes` into a
 * research edge, draw a supports / contradicts edge, or give a run to a
 * source that did not test it.
 */

import type { ReactNode } from "react";

import type { AiNativeResearchLineage } from "../api/types";
import { ResolveLink } from "../shell/LibraryDialog";
import { DIFF_NOT_COMPUTED, lineageRows, READ_ONLY, registryRows, utcTime } from "../state/nextVersion";
import { DiffView } from "./DiffView";

export function DockHead({ note, noteTitle, children }: { note: string; noteTitle: string; children?: ReactNode }) {
  return (
    <div className="an-next-dock-head" data-dock-head>
      {children}
      <span style={{ flex: 1 }} />
      <span className="an-chip gold">{READ_ONLY}</span>
      <span className="mono an-note" title={noteTitle} data-dock-note>
        {note}
      </span>
    </div>
  );
}

export function LineageList({
  lineage,
  absence,
  childDraftId,
  runtime,
  alphaId,
}: {
  /** The pinned alpha: it scopes a registered version's link. Null draws none. */
  alphaId: string | null;
  lineage: AiNativeResearchLineage | null;
  /** Why no lineage is shown (no alpha, flag off, reading, refused): a typed sentence. */
  absence: string | null;
  childDraftId: string | null;
  runtime: string | null;
}) {
  if (!lineage) {
    return (
      <div className="an-next-lineage" data-lineage-absent>
        <span className="mono an-absent">{absence ?? "lineage not read"}</span>
      </div>
    );
  }
  const rows = lineageRows(lineage, childDraftId, runtime);
  const registry = registryRows(lineage);
  return (
    <div className="an-next-lineage" data-lineage>
      <ol className="an-next-nodes" aria-label="Research lineage">
        {rows.map((node) => (
          <li key={node.key} className={`an-next-node${node.child ? " child" : ""}`} data-lineage-node={node.id} data-node-kind={node.kind} title={node.title}>
            <span className="mono an-next-node-id">{node.id}</span>
            <span className={`an-chip ${node.state === "unregistered" ? "grey" : node.state === "run" ? "plain" : "green"}`}>{node.state}</span>
            {node.child ? <span className="an-chip teal">child draft</span> : null}
            {node.digest ? <span className="mono an-note">{`${node.digest.startsWith("sha256:") ? node.digest.slice(0, 23) : node.digest}…`}</span> : null}
            <span className="mono an-next-node-line" data-node-line>
              {node.line}
            </span>
            {/* A run and a registered version live in QuantBT, a workspace draft does not. A fixture lineage names nothing there. */}
            {node.kind === "RUN" && runtime !== "FIXTURE" ? (
              <ResolveLink target="evidence_hub" targetRef={node.id} className="an-btn quiet mono an-drawer-link" aria-label={`open ${node.id} in the Evidence Hub`} title={`opens ${node.id} in the QuantBT Evidence Hub · read-only`} data-lineage-open={node.id}>
                open ›
              </ResolveLink>
            ) : null}
            {node.kind === "REGISTERED_VERSION" && alphaId !== null && runtime !== "FIXTURE" ? (
              <ResolveLink target="attempt_lineage" targetRef={null} binding={{ alpha_id: alphaId, alpha_version_id: node.id }} className="an-btn quiet mono an-drawer-link" aria-label={`open ${node.id} in Attempt Lineage`} title={`opens ${node.id} in QuantBT Attempt Lineage · read-only`} data-lineage-open={node.id}>
                open ›
              </ResolveLink>
            ) : null}
          </li>
        ))}
        {rows.length === 0 ? <li className="mono an-absent">no node · nothing registered or drafted for this alpha yet</li> : null}
      </ol>
      <section className="an-next-registry" aria-label="Registry lifecycle" data-registry-lifecycle>
        <div className="mono an-lbl" title={`${registry.head} · verbatim from the lineage receipt · never the research parent`}>
          {registry.head}
        </div>
        {registry.rows.map((item) => (
          <div key={item.key} className="mono an-next-registry-row" data-registry-row>
            {item.text}
          </div>
        ))}
      </section>
      <div className="mono an-note" data-lineage-asof>
        as of {utcTime(lineage.as_of_utc_ms) ?? "time not published"} · {lineage.complete ? "complete" : `partial · continuation ${lineage.continuation ?? "not published"}`}
      </div>
    </div>
  );
}

export function SourceDiff({
  before,
  after,
  beforeLabel,
  afterLabel,
  absence,
}: {
  before: string | null;
  after: string | null;
  beforeLabel: string;
  afterLabel: string;
  /** Why the diff is not computed; shown as `NOT_COMPUTED · <reason>`. */
  absence: string | null;
}) {
  if (before === null || after === null || absence !== null) {
    return (
      <div className="an-next-diff" data-diff-absent>
        <span className="mono an-absent">
          {DIFF_NOT_COMPUTED} · {absence ?? "both sources are not read yet"}
        </span>
      </div>
    );
  }
  return (
    <div className="an-next-diff" data-diff>
      <div className="mono an-next-diff-head">
        diff · {afterLabel} against {beforeLabel}
      </div>
      <DiffView before={before} after={after} beforeLabel={beforeLabel} afterLabel={afterLabel} label={`diff ${afterLabel} against ${beforeLabel}`} />
    </div>
  );
}
