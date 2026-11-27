/**
 * The per-domain chips of the fleet read (parity with the research portal's domain line): one chip per economic domain with its own
 * count of alphas and the read's own "As of". The fleet read is ONE read, so its source time is the same for every domain and is
 * printed on each chip as that read's time, never as a per-profile time the read does not carry. A count the summary does not state
 * is "Not available", never 0. Nothing is added across domains (Real-funded is the Canary + Live sum the tab already marks `~`).
 */
import { formatInstant } from "../../boundary";
import type { LensCount } from "./fleetModel";

import "./partitionFigures.css";

const DOMAINS = [
  { id: "real", short: "REAL", label: "Real-funded" },
  { id: "paper", short: "PAPER", label: "Paper" },
  { id: "sandbox", short: "SIM", label: "Sandbox" },
] as const;

export const DOMAIN_LEGEND = "Real-funded · Paper · Sandbox. Never added across domains.";

export function FleetDomainChips({ counts, asOf }: { counts: Readonly<Record<"real" | "paper" | "sandbox", LensCount>>; asOf: string | null }) {
  return (
    <section className="exec-fleet-envs" aria-label="Domains in this view" data-testid="domain-chips">
      <ul role="list" className="exec-fleet-envlist">
        {DOMAINS.map((domain) => {
          const count = counts[domain.id];
          const text = count.text === null ? "Not available" : `${count.approximate ? "~" : ""}${count.text} ${count.text === "1" ? "alpha" : "alphas"}`;
          return (
            <li key={domain.id} className="exec-fleet-envitem" data-domain={domain.id}>
              <span className="exec-fleet-env-name">{domain.label}</span>
              <span className="exec-fleet-env-count" data-testid={`domain-count-${domain.id}`}>{text}</span>
              <span className="exec-fleet-env-asof">{asOf ? `As of ${formatInstant(asOf)}` : "Source time not published"}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
