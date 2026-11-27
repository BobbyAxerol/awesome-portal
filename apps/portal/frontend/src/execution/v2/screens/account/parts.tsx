/**
 * Small pieces both Accounts screens print the same way: a labelled fact, an
 * absent value, a `Not published (id)` gap, a `Not computed` gap, an instant,
 * and the credential and state flags. Plain props in, markup out.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import type { UtcEpochMs } from "../../../screenDataContract";
import { formatAsOf, type Metric } from "../../boundary";
import { AbsentValue, GapWhy, MetricText, NaWhy } from "../../blocks";
import { Flag } from "../../Flag";
import { FE, credentialView, humanize, notPublished, portfolioReasonText, stateView, updatedAgo, type UnpublishedFact } from "./model";

import "../../css/account.css";

export const NOT_AVAILABLE = "Not available";

export function Na({ why }: { why?: string }) {
  // The reason sits behind a disclosure (RV-06), never only in a hover; the visible word is enough to decide.
  return <NaWhy reason={why} text={NOT_AVAILABLE} className="exec-acct-na" />;
}

/** A cell of the bindings list with no figure: the shared dash, its reason only in the tooltip and the accessible name. */
export function Dash({ why }: { why?: string }) {
  return <AbsentValue reason={why} className="exec-acct-na" />;
}

/** A figure the source has not published: the shared dash; the fact, the request that closes it and any note are in the tooltip only. */
export function Np({ fact, children }: { fact: UnpublishedFact; children?: ReactNode }) {
  const note = typeof children === "string" ? ` \u00b7 ${children}` : "";
  return (
    <span className="exec-acct-np" data-gap={fact.fe}>
      <AbsentValue reason={`${notPublished(fact)}: ${fact.what} is not published by the source yet.${note}`} gap={fact.fe} />
    </span>
  );
}

/** A figure the source deliberately does not split (R10): not a failure and not a zero. The reason is in the tooltip. */
export function NotComputed({ why }: { why: string }) {
  return (
    <span className="exec-acct-na" data-state="not-computed">
      <AbsentValue reason={`Not computed \u00b7 ${why}`} />
    </span>
  );
}

export function When({ at }: { at: UtcEpochMs | null | undefined }) {
  if (at === null || at === undefined) return <Na />;
  return <time dateTime={new Date(at).toISOString()}>{formatAsOf(at)}</time>;
}

/**
 * A row's last update as an age against the read (hi-fi accounts.html `age` + `ageW`): a square dot,
 * a hollow warn diamond (a different shape, not only a different colour) once it is 30 minutes or more, and the absolute instant on hover. With no usable age it
 * prints the instant itself.
 */
export function Updated({ at, readAt }: { at: UtcEpochMs | null | undefined; readAt: UtcEpochMs | null }) {
  if (at === null || at === undefined) return <Na />;
  const ago = updatedAgo(at, readAt);
  if (ago === null) return <When at={at} />;
  return (
    <time className="exec-acct-ago" dateTime={new Date(at).toISOString()} title={`Updated ${formatAsOf(at)}`}>
      <span className="exec-acct-dot" data-stale={ago.stale ? "true" : undefined} data-shape={ago.stale ? "diamond" : "square"} aria-hidden="true" />
      {ago.text}
      {ago.stale ? <span className="exec-acct-sr"> (stale)</span> : null}
    </time>
  );
}

export function Value({ metric, suffix, signed }: { metric: Metric | null | undefined; suffix?: string; signed?: boolean }) {
  return <MetricText metric={metric} suffix={suffix} signed={signed} />;
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="exec-acct-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function CredentialFlag({ word, size = "sm" }: { word: string | null | undefined; size?: "sm" | "md" }) {
  const view = credentialView(word);
  if (view.kind === "unknown" && (!word || view.label === "Not published")) {
    return <AbsentValue reason="The source published no credential state for this binding." />;
  }
  return <Flag kind={view.kind} label={view.label} size={size} />;
}

export function StateFlag({ word, size = "sm" }: { word: string | null | undefined; size?: "sm" | "md" }) {
  const view = stateView(word);
  if (!word) return <AbsentValue reason="The source published no state for this binding." />;
  return <Flag kind={view.kind} label={view.label} size={size} />;
}

/** The one sentence about the broker reference, so a reader knows its absence is deliberate. */
export const WITHHELD = "Withheld. The portal never shows the broker account reference.";

/** Product: the account row's own word, else the typed absence (A360-4). */
export function ProductWord({ product }: { product: string | null }) {
  return product !== null ? <>{product}</> : <Np fact={FE.product} />;
}

/** Environment with the proof of its network when the account row publishes one ("Real-funded · Mainnet · proof 17 Oct 09:12Z"). */
export function EnvironmentWord({ environment, network, proofAt }: { environment: string | null; network: string | null; proofAt: UtcEpochMs | null }) {
  if (environment === null && network === null) return <Na />;
  const words = [environment, network !== null ? humanize(network) : null].filter((part): part is string => part !== null).join(" · ");
  return (
    <>
      {words}
      {network !== null ? <>{" · "}{proofAt !== null ? <>proof <When at={proofAt} /></> : <Na why="The network proof time is not published" />}</> : null}
    </>
  );
}

/** What stands behind the native facts of the physical binding panel: where they come from, and what is withheld on purpose. */
export function PhysicalProvenance({ lines }: { lines: readonly { label: string; value: ReactNode }[] }) {
  return (
    <details className="exec-acct-prov">
      <summary>Provenance</summary>
      <dl className="exec-acct-facts">
        {lines.map((line) => <Fact key={line.label} label={line.label}>{line.value}</Fact>)}
      </dl>
      <p className="exec-acct-note">Native facts are the venue&apos;s report on the whole account. {WITHHELD}</p>
    </details>
  );
}

/**
 * A portfolio as the read names it: the name with the whole id on its own line; with no name, the id alone and the reason behind a
 * disclosure. The id is the identity either way. No name is looked up or guessed; a reason never implies a right.
 */
export function PortfolioName({ id, name, reason, to }: { id: string; name: string | null; reason: string | null; to?: string }) {
  const label = name ?? id;
  const head = to !== undefined ? <Link className="exec-acct-link" to={to}>{label}</Link> : <>{label}</>;
  if (name !== null) {
    return <span className="exec-acct-cell">{head}<span className="exec-acct-sub">{id}</span></span>;
  }
  return (
    <span className="exec-acct-cell">
      {head}
      {reason !== null ? <GapWhy name="Why the portfolio has no name" rows={[portfolioReasonText(reason)]} next={null} /> : null}
    </span>
  );
}
