import { useEffect, useState } from "react";

import { isOwnerAccess, useSession } from "../../../../auth/session";

const DESK_ENV_LABEL: Readonly<Record<string, string>> = {
  live: "Real-funded",
  paper: "Paper",
  sandbox: "Sandbox",
};

export interface DeskGreetingProfile {
  tier: "principal" | "executive" | "operator";
  badge: string;
  headline: string;
  subtitle: string;
  scopes: readonly string[];
}

function utcSalutation(hourUtc: number): string {
  if (hourUtc >= 5 && hourUtc < 12) return "Good morning";
  if (hourUtc >= 12 && hourUtc < 18) return "Good afternoon";
  return "Good evening";
}

function formatUtcDeskClock(ms: number): string {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(11, 16)} UTC`;
}

export function buildDeskGreeting(
  username: string,
  role: string,
  isOwner: boolean,
  environment: string,
  nowMs: number,
): DeskGreetingProfile {
  const hourUtc = new Date(nowMs).getUTCHours();
  const salutation = utcSalutation(hourUtc);
  const normalized = username.trim().toLowerCase();
  const envLabel = DESK_ENV_LABEL[environment] ?? (environment || "Paper");

  if (normalized === "bobby") {
    return {
      tier: "principal",
      badge: "Principal Desk · Owner Anchor",
      headline: `${salutation}, Bobby`,
      subtitle:
        `Unrestricted command across Paper, Sandbox & Live books, capital governance, and all Research workspaces (${envLabel} active).`,
      scopes: [
        "Owner Authority",
        "All Execution Books",
        "All Research Workspaces",
        "Grants & Governance",
      ],
    };
  }

  if (normalized === "stan") {
    return {
      tier: "executive",
      badge: "Executive Desk · Full Authority",
      headline: `${salutation}, Stan`,
      subtitle:
        `Full cross-workspace Research visibility and executive portfolio supervision standing by (${envLabel} telemetry).`,
      scopes: [
        "Executive Authority",
        "All Research Workspaces",
        "Portfolio & Risk Oversight",
        `${envLabel} Desk`,
      ],
    };
  }

  const isAdmin = role.toUpperCase() === "ADMIN";
  return {
    tier: isOwner ? "principal" : "operator",
    badge: isOwner ? "Owner Desk" : isAdmin ? "Administrator Desk" : "Operator Desk",
    headline: `${salutation}, ${username}`,
    subtitle: isOwner
      ? `Full workspace governance and live telemetry active on ${envLabel}.`
      : `Monitoring ${envLabel} portfolio telemetry within your authorized Execution and Research scope.`,
    scopes: [
      isOwner ? "Owner Authority" : isAdmin ? "Administrator Role" : "Operator Role",
      isOwner || isAdmin ? "Cross-Workspace Read" : "Workspace Scoped",
      `${envLabel} Focus`,
    ],
  };
}

export function OverviewDeskGreeting({
  environment,
  autoRefresh,
  nowMs,
}: {
  environment: string;
  autoRefresh: boolean;
  nowMs?: number;
}) {
  const { principal, access } = useSession();
  const [tickMs, setTickMs] = useState<number>(() => nowMs ?? Date.now());

  useEffect(() => {
    if (nowMs !== undefined) {
      setTickMs(nowMs);
      return undefined;
    }
    const timer = window.setInterval(() => setTickMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [nowMs]);

  if (principal === null) return null;

  const owner = isOwnerAccess(access);
  const desk = buildDeskGreeting(
    principal.username,
    principal.role,
    owner,
    environment,
    nowMs ?? tickMs,
  );

  return (
    <section
      className="exec-ov-greeting"
      data-testid="exec-ov-greeting"
      data-desk-tier={desk.tier}
      aria-label="Desk session greeting and authority scope"
    >
      <div className="exec-ov-greeting-main">
        <div className="exec-ov-greeting-top">
          <span className="exec-ov-greeting-badge">
            <span className="exec-ov-greeting-pulse" data-live={autoRefresh ? "true" : "false"} aria-hidden="true" />
            {desk.badge}
          </span>
          <h2 className="exec-ov-greeting-title">{desk.headline}</h2>
        </div>
        <p className="exec-ov-greeting-sub">{desk.subtitle}</p>
      </div>
      <div className="exec-ov-greeting-aside">
        <span className="exec-ov-greeting-clock" title="Desk clock in UTC">
          {formatUtcDeskClock(nowMs ?? tickMs)}
        </span>
        <div className="exec-ov-greeting-pills" aria-label="Authorized scope">
          {desk.scopes.map((scope) => (
            <span key={scope} className="exec-ov-greeting-pill">
              {scope}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
