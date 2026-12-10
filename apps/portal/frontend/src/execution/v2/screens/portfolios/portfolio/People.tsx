/**
 * People and Activity: attribution, approvals and incidents scoped to this
 * portfolio, and the activity feed and configuration log the backend has not
 * published.
 *
 * Approvals and Incidents are embeds, not tabs (decision 5). Incidents come
 * from the operations queue filtered to this portfolio as the target, with the
 * incident links the queue publishes (FE-042); a short list never proves there
 * is no other incident. The approvals read cannot be scoped to a portfolio, so
 * that panel says so and links to the whole queue instead of guessing from a
 * subject string.
 */
import { useSession } from "../../../../../auth/session";
import type { UtcEpochMs } from "../../../../screenDataContract";
import { SectionPanel } from "../../../blocks";
import { CardsTable, type CardsColumn } from "../../../cardsTable";
import { Flag } from "../../../Flag";
import type { FlagKind } from "../../../flagKinds";
import { formatAsOf } from "../../../boundary";
import type { IncidentLinkV2, OperationV2 } from "../../../readers/operationalQueue";
import type { AuditFeedRow } from "../../../readers/incidentChildren";
import { ENV_LABEL } from "../../../urlState";
import { PF_FE } from "../fe";
import { joinQuery } from "../routes";
import { Absent, Money, Np, humanize } from "../format";
import type { TabCtx } from "./ctx";
import { groupAlphas } from "./model";
import { InternalLink, ReadGate } from "./parts";

import "../../../css/portfolios.css";

/**
 * The incident drawer route over the operations queue. An incident id is not an operation id, so it never
 * rides `?sel=` (that selects an operation row); it has its own path under the queue.
 */
export function incidentRoute(operations: string, incidentId: string): string {
  const queryAt = operations.indexOf("?");
  const path = queryAt < 0 ? operations : operations.slice(0, queryAt);
  const query = queryAt < 0 ? "" : operations.slice(queryAt);
  return `${path}/incidents/${encodeURIComponent(incidentId)}${query}`;
}

const FE_INCIDENT_LINKS = { fe: "FE-042", what: "Operation-to-incident links" } as const;

const SEVERITY_KIND: Readonly<Record<string, FlagKind>> = { CRITICAL: "incident", ERROR: "incident", WARNING: "attention", INFO: "neutral" };

interface PersonRow { key: string; person: string | null; role: string; basis: string }

function Attribution({ ctx }: { ctx: TabCtx }) {
  const { principal, access } = useSession();
  const sessionOwner = access.kind === "ready" && access.access.isOwner ? (principal?.username ?? "Workspace owner") : null;
  const portfolioOwner = ctx.identity.owner ?? sessionOwner;
  const ownerBasis = ctx.identity.owner !== null ? "Portfolio record" : sessionOwner !== null ? "Workspace owner" : "Portfolio record";
  const groups = groupAlphas(ctx.deployments);
  const rows: PersonRow[] = [
    { key: "owner", person: portfolioOwner, role: "Portfolio owner", basis: ownerBasis },
    ...groups.map((g) => ({ key: `alpha:${g.key}`, person: g.owner, role: `Alpha owner · ${g.label}`, basis: "Attribution" })),
  ];
  const columns: CardsColumn<PersonRow>[] = [
    { key: "person", label: "Person", render: (r) => r.person ?? <Absent reason="owner not published" /> },
    { key: "role", label: "Role here", render: (r) => r.role },
    { key: "basis", label: "Basis", render: (r) => <Flag kind="neutral" label={r.basis} size="sm" /> },
  ];
  return (
    <SectionPanel title="Attribution">
      <CardsTable label="Attribution" columns={columns} rows={rows} rowKey={(r) => r.key} />
      <p className="exec-pf-note">Who holds the portfolio-manager grant and who may act as a delegate is not published here. <InternalLink to={ctx.routes.access} search={ctx.search}>See your own access</InternalLink>.</p>
    </SectionPanel>
  );
}

const linkedIncidents = (operations: readonly OperationV2[]) => {
  const seen = new Map<string, Extract<IncidentLinkV2, { state: "LINKED" }>>();
  let notAttested = 0;
  for (const op of operations) {
    for (const link of op.incidentLinks?.items ?? []) {
      if (link.state === "LINKED") {
        if (!seen.has(link.incidentId)) seen.set(link.incidentId, link);
      } else notAttested += 1;
    }
  }
  return { incidents: [...seen.values()], notAttested };
};

function matchNeedles(ctx: TabCtx): string[] {
  const needles = new Set<string>();
  needles.add(ctx.portfolioId.toLowerCase());
  needles.add(ctx.identity.name.toLowerCase());
  for (const d of ctx.deployments) {
    needles.add(d.deploymentId.toLowerCase());
    needles.add(d.alphaLabel.toLowerCase());
    if (d.strategyId) needles.add(d.strategyId.toLowerCase());
    if (d.accountId) needles.add(d.accountId.toLowerCase());
  }
  return [...needles].filter((s) => s.length > 0);
}

function matchesAny(text: string | null | undefined, needles: readonly string[]): boolean {
  if (!text) return false;
  const low = text.toLowerCase();
  return needles.some((n) => low.includes(n));
}

function OperationsPanel({ ctx }: { ctx: TabCtx }) {
  const needles = matchNeedles(ctx);
  return (
    <ReadGate state={ctx.reads.operations} idle={<p className="exec-pf-note">Read when this tab opens.</p>}>
      {(read) => {
        if (read.kind !== "queue") return <p className="exec-pf-note"><Absent reason={`the operations read answered a shape this screen does not read (${read.schemaVersion ?? "no schema_version"})`} /></p>;
        const primaryRows = read.queue.page.rows;
        const memberRows = primaryRows.length === 0 && ctx.reads.memberOperations.phase === "ready" && ctx.reads.memberOperations.value.kind === "queue"
          ? ctx.reads.memberOperations.value.queue.page.rows.filter((op) => matchesAny(op.targetId, needles) || matchesAny(op.commandKey, needles))
          : [];
        const rows = primaryRows.length > 0 ? primaryRows : memberRows;
        const filteredCount = primaryRows.length > 0 ? read.queue.page.filteredCount : rows.length;
        const published = rows.some((op) => op.incidentLinks !== undefined);
        const { incidents, notAttested } = linkedIncidents(rows);
        const opColumns: CardsColumn<OperationV2>[] = [
          { key: "when", label: "When · UTC", render: (op) => formatAsOf(op.createdAt.ms) },
          { key: "command", label: "Operation", render: (op) => <InternalLink to={joinQuery(ctx.routes.operations, `operation=${encodeURIComponent(op.operationId)}`)} search={ctx.search}>{humanize(op.commandKey.replace(/[/.]/g, " "))}</InternalLink> },
          { key: "environment", label: "Environment", render: (op) => ENV_LABEL[op.environment] },
          { key: "severity", label: "Severity", render: (op) => <Flag kind={SEVERITY_KIND[op.severity] ?? "unknown"} label={humanize(op.severity)} size="sm" /> },
          { key: "source", label: "Queue state", render: (op) => humanize(op.sourceStatus) },
          { key: "verification", label: "Verification", render: (op) => humanize(op.verificationResult) },
        ];
        return (
          <div className="exec-pf-stack">
            <SectionPanel title="Incidents" aside={<InternalLink to={ctx.routes.operations} search={ctx.search}>Operations</InternalLink>}>
              <div id="incidents">
                {!published ? (
                  <p className="exec-pf-note"><Np fact={FE_INCIDENT_LINKS}>The queue publishes no incident links, so no incident can be attached to this portfolio.</Np></p>
                ) : incidents.length === 0 ? (
                  <p className="exec-pf-note">No incident is linked to the latest {rows.length} operations on this portfolio. A short list never proves there is no other incident.</p>
                ) : (
                  <ul className="exec-pf-list" aria-label="Linked incidents">
                    {incidents.map((link) => (
                      <li key={link.incidentId}>
                        <Flag kind={link.incident.workflowState === "OPEN" ? "incident" : "neutral"} label={humanize(link.incident.workflowState)} size="sm" />{" "}
                        <InternalLink to={incidentRoute(ctx.routes.operations, link.incidentId)} search={ctx.search}>{link.incidentId}</InternalLink>
                        <span className="exec-pf-dim"> · {humanize(link.incident.severity)} · {humanize(link.relationship)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {notAttested > 0 ? <p className="exec-pf-note">{notAttested} {notAttested === 1 ? "link is" : "links are"} not attested and name no incident.</p> : null}
              </div>
            </SectionPanel>
            <SectionPanel title="Operations on this portfolio" aside={`${rows.length} of ${filteredCount}`}>
              {rows.length === 0 ? (
                <p className="exec-pf-note">The operations queue published no operation that targets this portfolio.</p>
              ) : (
                <CardsTable label="Operations on this portfolio" columns={opColumns} rows={rows} rowKey={(op) => op.operationId} />
              )}
            </SectionPanel>
          </div>
        );
      }}
    </ReadGate>
  );
}

interface ActivityItem {
  key: string;
  tsMs: number;
  kind: string;
  kindTone: FlagKind;
  detail: string;
  amount: string | null;
  currency: string | null;
}

function ActivityPanel({ ctx }: { ctx: TabCtx }) {
  const needles = matchNeedles(ctx);
  const items: ActivityItem[] = [];
  const obs = ctx.observedPortfolio ?? null;

  for (const [idx, ev] of (obs?.capitalFlow.events ?? []).entries()) {
    items.push({
      key: `cf-${ev.tsMs}-${ev.kind}-${ev.alphaId ?? ""}-${idx}`,
      tsMs: ev.tsMs,
      kind: ev.kind === "INITIAL" ? "Initial funding" : ev.kind === "ADDED" ? "Capital added" : "Capital returned",
      kindTone: ev.kind === "RETURNED" ? "neutral" : "applied",
      detail: `${ev.alphaLabel ?? ev.alphaId ?? ctx.identity.name} · ${ev.detail}`,
      amount: ev.amount,
      currency: obs?.baseCurrency ?? null,
    });
  }

  for (const envKey of ["live", "paper", "sandbox"] as const) {
    const lr = ctx.reads.ledgers[envKey];
    if (lr.phase !== "ready") continue;
    for (const bucket of lr.value.ledger.buckets) {
      for (const entry of bucket.entries) {
        const tsMs = entry.occurredAt ? Date.parse(entry.occurredAt) : NaN;
        if (!Number.isFinite(tsMs)) continue;
        items.push({
          key: `ldg-${envKey}-${entry.ledgerId}`,
          tsMs,
          kind: humanize(entry.movementType),
          kindTone: entry.direction === "DECREASE" ? "neutral" : "ok",
          detail: `${ENV_LABEL[envKey]} · account ${entry.accountId}`,
          amount: entry.amount,
          currency: bucket.currency,
        });
      }
    }
  }

  if (ctx.reads.operations.phase === "ready" && ctx.reads.operations.value.kind === "queue") {
    for (const op of ctx.reads.operations.value.queue.page.rows) {
      items.push({
        key: `op-${op.operationId}`,
        tsMs: op.createdAt.ms,
        kind: humanize(op.commandKey.replace(/[/.]/g, " ")),
        kindTone: op.verificationResult === "FAILED" ? "incident" : "neutral",
        detail: `${ENV_LABEL[op.environment]} · ${humanize(op.sourceStatus)}`,
        amount: null,
        currency: null,
      });
    }
  }

  if (ctx.reads.audit.phase === "ready") {
    for (const row of ctx.reads.audit.value.items) {
      if (!matchesAny(row.subject.id, needles) && !matchesAny(row.action, needles)) continue;
      items.push({
        key: `aud-${row.auditId}`,
        tsMs: row.atMs,
        kind: humanize(row.action),
        kindTone: "neutral",
        detail: `${row.actor} · ${humanize(row.subject.type)} ${row.subject.id}`,
        amount: null,
        currency: null,
      });
    }
  }

  if (items.length === 0) {
    return (
      <SectionPanel title="Activity" aside="Receipt and display are separate">
        <p className="exec-pf-note"><Np fact={PF_FE.activity}>There is no feed of what happened to this portfolio yet.</Np></p>
      </SectionPanel>
    );
  }

  const sorted = [...items].sort((a, b) => b.tsMs - a.tsMs).slice(0, 50);
  const columns: CardsColumn<ActivityItem>[] = [
    { key: "when", label: "When · UTC", render: (r) => formatAsOf(r.tsMs as UtcEpochMs) },
    { key: "kind", label: "Event", render: (r) => <Flag kind={r.kindTone} label={r.kind} size="sm" /> },
    { key: "detail", label: "Details", render: (r) => r.detail },
    { key: "amount", label: "Amount", numeric: true, render: (r) => (r.amount ? <Money value={r.amount} currency={r.currency} /> : <span className="exec-pf-dim">—</span>) },
  ];
  return (
    <SectionPanel title="Activity" aside={`${sorted.length} events`}>
      <CardsTable label="Portfolio activity" columns={columns} rows={sorted} rowKey={(r) => r.key} />
    </SectionPanel>
  );
}

interface MatchedApproval {
  key: string;
  id: string;
  gate: string;
  subject: string;
  status: string;
  when: string | null;
}

function ApprovalsPanel({ ctx }: { ctx: TabCtx }) {
  const needles = matchNeedles(ctx);
  const state = ctx.reads.approvals;
  if (state.phase === "ready") {
    const pending: MatchedApproval[] = state.value.page.rows
      .filter((r) => matchesAny(r.subject, needles) || matchesAny(r.target, needles))
      .map((r) => ({
        key: `p-${r.id}`,
        id: r.id,
        gate: r.gate,
        subject: r.subject,
        status: r.blockerSummary ?? (r.needsYou ? "Needs decision" : "Pending"),
        when: null,
      }));
    const decided: MatchedApproval[] = (state.value.decided?.rows ?? [])
      .filter((r) => matchesAny(r.subject, needles))
      .map((r) => ({
        key: `d-${r.id}`,
        id: r.approvalId ?? r.id,
        gate: r.gate,
        subject: r.subject,
        status: humanize(r.outcome),
        when: r.decidedAt,
      }));
    const rows = [...pending, ...decided];
    const cols: CardsColumn<MatchedApproval>[] = [
      { key: "id", label: "Request", render: (r) => <InternalLink to={joinQuery(ctx.routes.approvals, `sel=${encodeURIComponent(r.id)}`)} search={ctx.search}>{r.id}</InternalLink> },
      { key: "gate", label: "Gate", render: (r) => <Flag kind="neutral" label={humanize(r.gate)} size="sm" /> },
      { key: "subject", label: "Subject", render: (r) => r.subject },
      { key: "status", label: "Status", render: (r) => r.status },
    ];
    return (
      <SectionPanel title="Approvals" aside={<InternalLink to={ctx.routes.approvals} search={ctx.search}>All approvals</InternalLink>}>
        <div id="approvals">
          {rows.length === 0 ? (
            <p className="exec-pf-note">No approval request currently names {ctx.identity.name} or its member alphas.</p>
          ) : (
            <CardsTable label="Portfolio approvals" columns={cols} rows={rows} rowKey={(r) => r.key} />
          )}
        </div>
      </SectionPanel>
    );
  }
  return (
    <SectionPanel title="Approvals" aside={<InternalLink to={ctx.routes.approvals} search={ctx.search}>All approvals</InternalLink>}>
      <div id="approvals">
        <p className="exec-pf-note"><Absent reason="the approvals read cannot be limited to one portfolio" /></p>
        <p className="exec-pf-note">Open the approval queue to see requests that name {ctx.identity.name}.</p>
      </div>
    </SectionPanel>
  );
}

function AuditPanel({ ctx }: { ctx: TabCtx }) {
  const needles = matchNeedles(ctx);
  if (ctx.reads.audit.phase === "ready") {
    const matched = ctx.reads.audit.value.items.filter(
      (row) => matchesAny(row.subject.id, needles) || row.subject.type === "PORTFOLIO" || row.subject.type === "CAPITAL_COMMAND",
    );
    if (matched.length > 0) {
      const cols: CardsColumn<AuditFeedRow>[] = [
        { key: "when", label: "When · UTC", render: (r) => formatAsOf(r.atMs) },
        { key: "actor", label: "Actor", render: (r) => r.actor },
        { key: "action", label: "Action", render: (r) => humanize(r.action) },
        { key: "subject", label: "Subject", render: (r) => `${humanize(r.subject.type)} · ${r.subject.id}` },
      ];
      return (
        <SectionPanel title="Configuration log" aside={`${matched.length} entries`}>
          <CardsTable label="Configuration log" columns={cols} rows={matched.slice(0, 50)} rowKey={(r) => r.auditId} />
        </SectionPanel>
      );
    }
  }
  return (
    <SectionPanel title="Configuration log">
      <p className="exec-pf-note"><Np fact={PF_FE.audit}>Who changed the allocation lock or the approved budget, and when, has no source yet.</Np></p>
    </SectionPanel>
  );
}

export function PeopleTab({ ctx }: { ctx: TabCtx }) {
  return (
    <div className="exec-pf-stack">
      <div className="exec-pf-grid2 exec-pf-grid2--tables">
        <ActivityPanel ctx={ctx} />
        <Attribution ctx={ctx} />
      </div>
      <div className="exec-pf-grid2 exec-pf-grid2--tables">
        <ApprovalsPanel ctx={ctx} />
        <OperationsPanel ctx={ctx} />
      </div>
      <AuditPanel ctx={ctx} />
    </div>
  );
}
