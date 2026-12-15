/**
 * Profile & Access — who may decide what (A4-3/A4-4).
 *
 * This is a policy surface, not an RBAC editor. The difference shows in what
 * it refuses to offer: there is no free-form role, no route pattern, no
 * permission string to type. There are four Governance gates, two things a
 * person can be trusted with at each — **see it** and **decide it** — and a
 * finite list of people who already have accounts.
 *
 * The matrix is the whole design. An owner's real question is not "what
 * permissions exist" but "who can approve R2 while I am away", and a grid of
 * people against gates answers that in one look. Read and Decide are separate
 * cells rather than a three-way selector, because §20.2 rule 4 makes them
 * genuinely separate grants: somebody can watch a gate for months without ever
 * being able to move it.
 *
 * Two things this screen says out loud that a permissions UI usually leaves
 * implicit:
 *
 *  - **Deciding a gate here changes nothing outside the Portal.** Every
 *    response carries `external_effect: NONE`, and the screen repeats it, so
 *    nobody reads a granted capability as a promotion or a command.
 *  - **The owner is not in the grid.** Their authority is the anchor, not a
 *    row, so there is no checkbox to accidentally clear.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck, ShieldOff, Eye, Gavel, Play } from "lucide-react";
import { Fragment, useMemo, useState } from "react";

import { AuthRequestError } from "../../auth/authApi";
import { isOwnerAccess, useSession } from "../../auth/session";
import { Callout, Panel, SectionHeading } from "../../components/surface";
import { StateView } from "../../components/ui";
import { StepUpPrompt } from "./StepUpPrompt";
import { stepUp } from "./accountApi";
import {
  executionGrants,
  GRANT_ENVIRONMENTS,
  newIdempotencyKey,
  type GrantEnvironment,
} from "./executionGrantsApi";
import { researchVisibility, type ResearchVisibilityGrant } from "./researchVisibilityApi";
import {
  ADMIN_CAPABILITIES,
  GOVERNANCE_GATES,
  capabilityOf,
  profileAccess,
  type GovernanceGateId,
  type GovernanceMode,
  type PolicyAccount,
} from "./profileAccessApi";

type PendingChange =
  | {
      kind: "governance";
      account: PolicyAccount;
      gate: GovernanceGateId;
      mode: GovernanceMode;
      /** Present when the click would REMOVE an existing grant. */
      grantId: string | null;
      grantRevision: number | null;
    }
  | {
      kind: "admin";
      account: PolicyAccount;
      capability: string;
      label: string;
      /** Present when the click would REMOVE an existing grant. */
      grantId: string | null;
      grantRevision: number | null;
    }
  | {
      kind: "execution";
      account: PolicyAccount;
      environment: GrantEnvironment;
      currentEnvironments: readonly GrantEnvironment[];
      nextEnvironments: readonly GrantEnvironment[];
      hasActiveGrant: boolean;
      maxTermDays: number;
    }
  | {
      kind: "research";
      account: PolicyAccount;
      targetMode: "NONE" | "READ_ONLY" | "FULL_ACCESS";
      currentGrant: ResearchVisibilityGrant | null;
    };

type DomainFilter = "all" | "execution" | "research" | "governance" | "admin";

const EXEC_ENV_LABEL: Record<GrantEnvironment, string> = {
  paper: "Paper",
  sandbox: "Sandbox",
  live: "Live",
};

function pendingCapability(change: PendingChange): string {
  if (change.kind === "admin") return change.capability;
  if (change.kind === "execution") {
    return change.nextEnvironments.length === 0
      ? "DEFAULT_EXECUTION_READ_ONLY (revoke)"
      : `DEFAULT_EXECUTION_READ_ONLY (${change.nextEnvironments.join(", ")})`;
  }
  if (change.kind === "research") {
    return change.targetMode === "NONE"
      ? "OWN_WORKSPACE_ONLY (revoke)"
      : `ALL_WORKSPACES · ${change.targetMode}`;
  }
  return capabilityOf(change.gate, change.mode);
}

export function ProfileAccess() {
  const { access } = useSession();
  const owner =
    isOwnerAccess(access) ||
    (access.kind === "ready" &&
      access.access.rolePreset === "MANAGER" &&
      access.access.capabilities.includes("administration.profile_access.manage"));
  const selfUserId = access.kind === "ready" ? access.access.userId : null;
  const selfIsOwner = access.kind === "ready" && access.access.isOwner;
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [hideWithdrawn, setHideWithdrawn] = useState(true);
  const [domainFilter, setDomainFilter] = useState<DomainFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [failure, setFailure] = useState<AuthRequestError | null>(null);
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpFailure, setStepUpFailure] = useState<string | null>(null);

  const policy = useQuery({
    queryKey: ["profile-access-policy"],
    queryFn: profileAccess.policy,
    enabled: owner,
    retry: 1,
  });

  const stepUpState = useQuery({
    queryKey: ["owner-step-up"],
    queryFn: stepUp.state,
    enabled: owner,
    retry: 1,
  });

  const activity = useQuery({
    queryKey: ["profile-access-activity", selected],
    queryFn: () => profileAccess.activity(selected!),
    enabled: owner && selected !== null,
    retry: 1,
  });

  const execGrants = useQuery({
    queryKey: ["profile-access-exec-grants"],
    queryFn: executionGrants.list,
    enabled: owner,
    retry: false,
  });

  const researchVis = useQuery({
    queryKey: ["profile-access-research-vis"],
    queryFn: researchVisibility.list,
    enabled: owner,
    retry: false,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["profile-access-policy"] });
    void queryClient.invalidateQueries({ queryKey: ["profile-access-activity"] });
    void queryClient.invalidateQueries({ queryKey: ["owner-step-up"] });
    void queryClient.invalidateQueries({ queryKey: ["profile-access-exec-grants"] });
    void queryClient.invalidateQueries({ queryKey: ["profile-access-research-vis"] });
  };

  const stepUpMutation = useMutation({
    mutationFn: (password: string) => stepUp.grant(password),
    onSuccess: () => {
      setStepUpFailure(null);
      setStepUpOpen(false);
      refresh();
    },
    onError: (error: unknown) =>
      setStepUpFailure(
        error instanceof AuthRequestError ? error.message : "That password was not accepted.",
      ),
  });

  const changeMutation = useMutation({
    mutationFn: async (change: PendingChange) => {
      if (change.kind === "execution") {
        const key = newIdempotencyKey();
        if (change.nextEnvironments.length === 0) {
          return executionGrants.revoke(change.account.username, key);
        }
        if (change.hasActiveGrant) {
          return executionGrants.renew(
            {
              username: change.account.username,
              environments: change.nextEnvironments,
              termDays: change.maxTermDays,
            },
            key,
          );
        }
        return executionGrants.grant(
          {
            username: change.account.username,
            environments: change.nextEnvironments,
            termDays: change.maxTermDays,
          },
          key,
        );
      }
      if (change.kind === "research") {
        const key = newIdempotencyKey();
        if (change.targetMode === "NONE") {
          return researchVisibility.revoke(change.account.username, key);
        }
        return researchVisibility.upsert(
          {
            username: change.account.username,
            scope: "ALL_WORKSPACES",
            accessLevel: change.targetMode,
          },
          key,
        );
      }
      return change.grantId
        ? profileAccess.revoke(change.grantId, change.grantRevision ?? 0)
        : profileAccess.grant(change.account.userId, pendingCapability(change));
    },
    onSuccess: () => {
      setFailure(null);
      setPending(null);
      refresh();
    },
    onError: (error: unknown) =>
      setFailure(error instanceof AuthRequestError ? error : null),
  });

  const { rows, activeCount, withdrawnCount } = useMemo(() => {
    const all = policy.data ?? [];
    const needle = search.trim().toLowerCase();
    // The owner is deliberately absent from the grid, and a delegated manager cannot edit their own grants.
    const delegable = all.filter(
      (account) => !account.isOwner && (selfIsOwner || account.userId !== selfUserId),
    );
    const isWithdrawn = (account: PolicyAccount) =>
      account.accountState === "DISABLED" || account.accountState === "ARCHIVED";
    const active = delegable.filter((a) => !isWithdrawn(a)).length;
    const withdrawn = delegable.length - active;
    const filtered = needle
      ? delegable.filter(
          (account) =>
            account.username.toLowerCase().includes(needle) ||
            account.displayName.toLowerCase().includes(needle),
        )
      : hideWithdrawn && active > 0 && withdrawn > 0
        ? delegable.filter((account) => !isWithdrawn(account))
        : delegable;
    const sorted = [...filtered].sort(
      (a, b) => Number(isWithdrawn(a)) - Number(isWithdrawn(b)) || a.username.localeCompare(b.username),
    );
    return { rows: sorted, activeCount: active, withdrawnCount: withdrawn };
  }, [policy.data, search, hideWithdrawn, selfIsOwner, selfUserId]);

  const showExecution = execGrants.data !== undefined;
  const showResearch = researchVis.data !== undefined;
  const activeDomain: DomainFilter =
    (domainFilter === "execution" && !showExecution) ||
    (domainFilter === "research" && !showResearch)
      ? "all"
      : domainFilter;
  const showExecCols = showExecution && (activeDomain === "all" || activeDomain === "execution");
  const showResearchCols = showResearch && (activeDomain === "all" || activeDomain === "research");
  const showGovCols = activeDomain === "all" || activeDomain === "governance";
  const showAdminCols = activeDomain === "all" || activeDomain === "admin";

  const ownerRow = (policy.data ?? []).find((account) => account.isOwner) ?? null;
  const current = stepUpState.data ?? { state: "REQUIRED" as const, expiresAt: null };

  if (access.kind === "loading") {
    return (
      <div className="space-y-4">
        <SectionHeading title="Profile & Access" />
        <StateView kind="loading" message="Checking your Portal access…" />
      </div>
    );
  }

  if (access.kind === "unavailable") {
    return (
      <div className="space-y-4">
        <SectionHeading title="Profile & Access" />
        <StateView
          kind="unavailable"
          code={access.requestId ?? undefined}
          message="Your Portal access could not be read, so this screen cannot say what you may do. This is not a refusal — try again, and quote the request ID if it persists."
          onRetry={() => window.location.reload()}
        />
      </div>
    );
  }

  if (!owner) {
    return (
      <div className="space-y-4">
        <SectionHeading title="Profile & Access" />
        <StateView
          kind="denied"
          code={access.access.ownerState}
          message={
            access.access.ownerState === "OWNER_ANCHOR_UNCLAIMED"
              ? "No Portal owner has been established on this deployment, so Governance delegation is closed to everyone."
              : "Deciding who may govern belongs to the Portal owner. A role is not ownership, so no change to your role would open this screen."
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="profile-access">
      <SectionHeading
        title="Profile & Access"
        description="Unified access matrix across Execution View (read-only), Research (view/run), Governance gates (See/Decide), and Admin delegation. Granting a capability here changes nothing outside the Portal."
      />

      <div className="admin-desk-bar">
        <label className="admin-search">
          <span className="sr-only">Search accounts</span>
          <input
            className="input"
            placeholder="Search by username or name"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            data-testid="access-search"
          />
        </label>
        {withdrawnCount > 0 && activeCount > 0 ? (
          <label className="admin-filter-toggle" data-testid="access-hide-withdrawn-label">
            <input
              type="checkbox"
              checked={hideWithdrawn}
              onChange={(event) => setHideWithdrawn(event.target.checked)}
              data-testid="access-hide-withdrawn"
            />
            <span>Hide disabled / archived ({withdrawnCount})</span>
          </label>
        ) : null}
        <span
          className="admin-stepup-chip"
          data-state={current.state}
          data-testid="access-step-up-chip"
        >
          {current.state === "ACTIVE" ? (
            <>
              <ShieldCheck size={13} aria-hidden="true" /> Step-up active
            </>
          ) : (
            <>
              <ShieldOff size={13} aria-hidden="true" /> Step-up required
            </>
          )}
        </span>
        {current.state !== "ACTIVE" ? (
          <button
            type="button"
            className="btn-primary"
            data-testid="access-unlock-step-up"
            onClick={() => setStepUpOpen(true)}
          >
            Unlock step-up
          </button>
        ) : null}
      </div>

      {ownerRow ? (
        <Callout tone="muted" title="The Portal owner is not in this grid">
          <p>
            <span className="mono">{ownerRow.username}</span> holds every capability through the
            owner anchor rather than through a grant, so there is no cell here that could change
            it. That is deliberate: a Portal whose owner can be un-granted has no way back.
          </p>
        </Callout>
      ) : null}

      {stepUpOpen ? (
        <StepUpPrompt
          pending={stepUpMutation.isPending}
          failure={stepUpFailure}
          onSubmit={(password) => stepUpMutation.mutate(password)}
          onCancel={() => {
            setStepUpOpen(false);
            setStepUpFailure(null);
          }}
        />
      ) : null}

      {pending ? (
        <section
          className="admin-confirm"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm access change"
          data-testid="access-confirm"
        >
          <header className="admin-confirm-head">
            <p className="mono-label">
              {pending.kind === "execution"
                ? pending.nextEnvironments.length < pending.currentEnvironments.length
                  ? "Remove Execution view"
                  : "Grant Execution view"
                : pending.kind === "research"
                  ? pending.targetMode === "NONE"
                    ? "Revoke Research access"
                    : "Update Research access"
                  : pending.grantId
                    ? "Revoke a capability"
                    : "Grant a capability"}
            </p>
            <h3 className="admin-confirm-target">
              <span className="mono">{pending.account.username}</span>
              <span className="admin-confirm-display">
                {pending.kind === "execution"
                  ? `Execution View · ${EXEC_ENV_LABEL[pending.environment]}`
                  : pending.kind === "research"
                    ? pending.targetMode === "FULL_ACCESS"
                      ? "Research · Run all"
                      : pending.targetMode === "READ_ONLY"
                        ? "Research · View all"
                        : "Research · Own workspace only"
                    : pending.kind === "admin"
                      ? `Admin · ${pending.label}`
                      : `${GOVERNANCE_GATES.find((g) => g.id === pending.gate)?.label} · ${pending.mode === "decide" ? "Decide" : "See"}`}
              </span>
            </h3>
          </header>
          <p className="admin-confirm-consequence">
            {pending.kind === "execution"
              ? pending.nextEnvironments.length === 0
                ? `${pending.account.username} loses read-only Execution Loop V2 viewing across shared environments (Overview, Portfolios, Alpha Fleet, Accounts, Blotter). No Governance or Operations rights are changed.`
                : `${pending.account.username} will be able to view read-only Execution Loop V2 screens (Overview, Portfolios, Alpha Fleet, Accounts, Blotter, Compare) for: ${pending.nextEnvironments.map((e) => EXEC_ENV_LABEL[e]).join(", ")}. This grants no Governance decision or command authority.`
              : pending.kind === "research"
                ? pending.targetMode === "NONE"
                  ? `${pending.account.username} returns to seeing only their own personal Research workspace.`
                  : pending.targetMode === "FULL_ACCESS"
                    ? `${pending.account.username} will view and run Research & QuantBT across all workspaces. Newly imported or Bobby/Stan-restricted/archived alphas remain enforced behind Bobby/Stan controls, with no Governance decision power.`
                    : `${pending.account.username} will have read-only Research access across all workspaces.`
                : pending.kind === "admin"
                  ? pending.grantId
                    ? `${pending.account.username} stops holding Portal-wide ${pending.label} administration (${pending.capability}) from the very next request.`
                    : `${pending.account.username} will hold Portal-wide ${pending.label} administration (${pending.capability}). Delegated Managers remain subject to owner-only account creation/disablement and administration-grant boundaries.`
                  : pending.grantId
                    ? `${pending.account.username} stops being able to ${
                        pending.mode === "decide" ? "record a decision on" : "see"
                      } this gate from the very next request. Any sessions they hold keep working — only this capability is withdrawn.`
                    : pending.mode === "decide"
                      ? `${pending.account.username} will be able to record a Portal decision on this gate, and to see it. Evidence, quorum, expiry and self-approval rules still apply to every decision they make — a grant never bypasses them.`
                      : `${pending.account.username} will be able to see this gate. They get no decision affordance at all.`}
          </p>
          <dl className="admin-confirm-facts">
            <div>
              <dt>Capability</dt>
              <dd className="mono">{pendingCapability(pending)}</dd>
            </div>
            <div>
              <dt>External effect</dt>
              <dd className="mono">NONE</dd>
            </div>
            <div>
              <dt>Step-up</dt>
              <dd className="mono" data-testid="access-confirm-step-up">
                {current.state}
              </dd>
            </div>
          </dl>
          {current.state !== "ACTIVE" ? (
            <Callout tone="warning" title="Confirm it is you">
              <p>Changing who may govern needs your password again.</p>
              <button type="button" className="btn-primary" onClick={() => setStepUpOpen(true)}>
                Re-enter password
              </button>
            </Callout>
          ) : null}
          {failure ? (
            <Callout tone="danger" title="The server refused this">
              <p className="mono admin-confirm-code">{failure.code}</p>
              <p>{failure.message}</p>
            </Callout>
          ) : null}
          <div className="admin-confirm-foot">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setPending(null);
                setFailure(null);
              }}
              disabled={changeMutation.isPending}
              title={
                changeMutation.isPending
                  ? "The request is with the server; wait for its answer."
                  : undefined
              }
            >
              Cancel
            </button>
            <button
              type="button"
              className={
                (pending.kind === "execution" && pending.nextEnvironments.length < pending.currentEnvironments.length) ||
                (pending.kind === "research" && pending.targetMode === "NONE") ||
                ((pending.kind === "governance" || pending.kind === "admin") && pending.grantId)
                  ? "btn-danger"
                  : "btn-primary"
              }
              onClick={() => changeMutation.mutate(pending)}
              disabled={changeMutation.isPending || current.state !== "ACTIVE"}
              title={
                changeMutation.isPending
                  ? "The request is with the server; wait for its answer."
                  : current.state !== "ACTIVE"
                    ? "Re-enter your password to confirm an access change."
                    : undefined
              }
              data-testid="access-confirm-submit"
            >
              {changeMutation.isPending
                ? "Working…"
                : pending.kind === "execution"
                  ? pending.nextEnvironments.length === 0
                    ? "Revoke view"
                    : "Save Execution view"
                  : pending.kind === "research"
                    ? pending.targetMode === "NONE"
                      ? "Revoke Research"
                      : "Save Research access"
                    : pending.grantId
                      ? "Revoke capability"
                      : "Grant capability"}
            </button>
          </div>
        </section>
      ) : null}

      {policy.isPending ? (
        <StateView kind="loading" message="Reading the access policy…" />
      ) : policy.isError ? (
        <StateView kind="failed" message="Could not read the access policy." onRetry={refresh} />
      ) : rows.length === 0 ? (
        <StateView
          kind="empty"
          message={
            search
              ? `No account matches “${search}”.`
              : "There is nobody to delegate to yet. Create an account in Users & Access first."
          }
        />
      ) : (
        <>
        <div className="access-domain-bar">
          <div className="access-domain-filters" role="group" aria-label="Filter matrix domains" data-testid="access-domain-filters">
            {(
              [
                { id: "all", label: "All domains", visible: true },
                { id: "execution", label: "Execution View", visible: showExecution },
                { id: "research", label: "Research", visible: showResearch },
                { id: "governance", label: "Governance", visible: true },
                { id: "admin", label: "Admin", visible: true },
              ] as const
            )
              .filter((item) => item.visible)
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="access-domain-btn"
                  data-testid={`access-domain-${item.id}`}
                  aria-pressed={activeDomain === item.id}
                  onClick={() => setDomainFilter(item.id)}
                >
                  {item.label}
                </button>
              ))}
          </div>
          <div className="access-legend" data-testid="access-matrix-legend">
            <span className="access-legend-item">
              <span className="access-legend-swatch" data-state="true" aria-hidden="true" />
              Granted
            </span>
            <span className="access-legend-item">
              <span className="access-legend-swatch" data-state="implied" aria-hidden="true" />
              Implied
            </span>
            <span className="access-legend-item">
              <span className="access-legend-swatch" data-state="false" aria-hidden="true" />
              Not granted
            </span>
            <span className="access-legend-item">
              <span className="access-legend-swatch" data-state="locked" aria-hidden="true" />
              Owner only (Admin)
            </span>
          </div>
        </div>
        <div className="access-matrix-wrap">
        <table className="admin-table access-matrix" data-testid="access-matrix">
          <thead>
            <tr>
              <th rowSpan={2}>Account</th>
              {showExecCols ? (
                <th key="exec-view" colSpan={GRANT_ENVIRONMENTS.length} className="access-gate-head access-gate-head--exec" data-domain="execution">
                  Execution View
                </th>
              ) : null}
              {showResearchCols ? (
                <th key="research" colSpan={2} className="access-gate-head" data-domain="research">
                  Research
                </th>
              ) : null}
              {showGovCols
                ? GOVERNANCE_GATES.map((gate) => (
                    <th key={gate.id} colSpan={2} className="access-gate-head" data-domain="governance">
                      {gate.label}
                    </th>
                  ))
                : null}
              {showAdminCols ? (
                <th key="admin" colSpan={2} className="access-gate-head" data-domain="admin">
                  Admin
                </th>
              ) : null}
            </tr>
            <tr>
              {showExecCols ? (
                <Fragment key="exec-sub">
                  {GRANT_ENVIRONMENTS.map((env, idx) => (
                    <th key={`exec-${env}`} className={`access-mode-head${idx === 0 ? " access-group-start" : ""}`}>
                      {EXEC_ENV_LABEL[env]}
                    </th>
                  ))}
                </Fragment>
              ) : null}
              {showResearchCols ? (
                <Fragment key="research-sub">
                  <th key="research-view" className="access-mode-head access-group-start">
                    View
                  </th>
                  <th key="research-run" className="access-mode-head">
                    Run
                  </th>
                </Fragment>
              ) : null}
              {showGovCols
                ? GOVERNANCE_GATES.map((gate) => (
                    <Fragment key={gate.id}>
                      <th key={`${gate.id}-read`} className="access-mode-head access-group-start">
                        See
                      </th>
                      <th key={`${gate.id}-decide`} className="access-mode-head">
                        Decide
                      </th>
                    </Fragment>
                  ))
                : null}
              {showAdminCols ? (
                <Fragment key="admin">
                  {ADMIN_CAPABILITIES.map((item, idx) => (
                    <th key={`admin-${item.id}`} className={`access-mode-head${idx === 0 ? " access-group-start" : ""}`}>
                      {item.label}
                    </th>
                  ))}
                </Fragment>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((account) => {
              const withdrawn =
                account.accountState === "DISABLED" || account.accountState === "ARCHIVED";
              const activeExecGrant = showExecution
                ? execGrants.data!.grants.find((g) => g.userId === account.userId && g.status === "ACTIVE") ?? null
                : null;
              const currentExecEnvs = activeExecGrant?.environments ?? [];
              const maxExecDays = execGrants.data?.maxTermDays ?? 366;

              const activeResearch = showResearch
                ? researchVis.data!.grants.find((g) => g.userId === account.userId && g.state === "ACTIVE") ?? null
                : null;
              const hasAllFull = activeResearch?.scope === "ALL_WORKSPACES" && activeResearch.accessLevel === "FULL_ACCESS";
              const hasAllRead = activeResearch?.scope === "ALL_WORKSPACES" && activeResearch.accessLevel === "READ_ONLY";
              const hasCustomResearch = activeResearch?.scope === "SPECIFIC_WORKSPACES";

              const hasAdminCap = account.capabilities.some((c) => c.capability.startsWith("administration."));
              const govDecideCount = GOVERNANCE_GATES.filter((g) =>
                account.capabilities.some((c) => c.capability === capabilityOf(g.id, "decide")),
              ).length;
              const govSeeCount = GOVERNANCE_GATES.filter((g) =>
                account.capabilities.some(
                  (c) => c.capability === capabilityOf(g.id, "decide") || c.capability === capabilityOf(g.id, "read"),
                ),
              ).length;
              const postureParts = [
                hasAdminCap ? "Manager" : null,
                showExecution && currentExecEnvs.length > 0 ? `Exec ${currentExecEnvs.length}/${GRANT_ENVIRONMENTS.length}` : null,
                showResearch
                  ? hasAllFull
                    ? "Research Run"
                    : hasAllRead
                      ? "Research View"
                      : hasCustomResearch
                        ? "Research Scoped"
                        : null
                  : null,
                govDecideCount > 0 ? `Gov ${govDecideCount}/${GOVERNANCE_GATES.length} decide` : govSeeCount > 0 ? `Gov ${govSeeCount}/${GOVERNANCE_GATES.length} see` : null,
              ].filter((part): part is string => part !== null);
              const posture = postureParts.length > 0 ? postureParts.join(" · ") : "No grants";

              return (
                <tr
                  key={account.userId}
                  data-testid={`access-row-${account.username}`}
                  data-selected={selected === account.userId ? "true" : undefined}
                >
                  <td>
                    <button
                      type="button"
                      className="admin-account-name"
                      onClick={() =>
                        setSelected(selected === account.userId ? null : account.userId)
                      }
                      aria-expanded={selected === account.userId}
                    >
                      <span className="mono">{account.username}</span>
                      <span className="admin-account-display">{account.displayName}</span>
                    </button>
                    <span className="access-posture mono" data-testid={`access-posture-${account.username}`}>
                      {posture}
                    </span>
                    {withdrawn ? (
                      <span className="admin-flag">{account.accountState.toLowerCase()}</span>
                    ) : null}
                  </td>
                  {showExecCols
                    ? GRANT_ENVIRONMENTS.map((env, idx) => {
                        const held = currentExecEnvs.includes(env);
                        const nextEnvs = held
                          ? currentExecEnvs.filter((e) => e !== env)
                          : GRANT_ENVIRONMENTS.filter((e) => e === env || currentExecEnvs.includes(e));
                        return (
                          <td key={`exec-${env}`} className={`access-cell${idx === 0 ? " access-group-start" : ""}`}>
                            <button
                              type="button"
                              className="access-toggle"
                              data-held={held ? "true" : "false"}
                              data-testid={`access-cell-${account.username}-exec-${env}`}
                              aria-label={`Execution ${env} view for ${account.username}`}
                              aria-pressed={held}
                              disabled={withdrawn}
                              title={
                                withdrawn
                                  ? "This account has no access to the Portal, so an execution view grant would mean nothing."
                                  : undefined
                              }
                              onClick={() => {
                                setFailure(null);
                                setPending({
                                  kind: "execution",
                                  account,
                                  environment: env,
                                  currentEnvironments: currentExecEnvs,
                                  nextEnvironments: nextEnvs,
                                  hasActiveGrant: activeExecGrant !== null,
                                  maxTermDays: maxExecDays,
                                });
                              }}
                            >
                              <Eye size={13} aria-hidden="true" />
                            </button>
                          </td>
                        );
                      })
                    : null}
                  {showResearchCols ? (
                    <>
                      <td className="access-cell access-group-start">
                        <button
                          type="button"
                          className="access-toggle"
                          data-held={hasAllRead ? "true" : hasAllFull || hasCustomResearch ? "implied" : "false"}
                          data-testid={`access-cell-${account.username}-research-view`}
                          aria-label={`Research view all for ${account.username}`}
                          aria-pressed={hasAllRead || hasAllFull || hasCustomResearch}
                          disabled={withdrawn || hasAllFull}
                          title={
                            withdrawn
                              ? "This account has no access to the Portal."
                              : hasAllFull
                                ? "Included with Run all. Revoke Run all to narrow or remove it."
                                : hasCustomResearch
                                  ? "Workspace-specific Research access active (manage in Users); click to switch to View all."
                                  : undefined
                          }
                          onClick={() => {
                            setFailure(null);
                            setPending({
                              kind: "research",
                              account,
                              targetMode: hasAllRead ? "NONE" : "READ_ONLY",
                              currentGrant: activeResearch,
                            });
                          }}
                        >
                          <Eye size={13} aria-hidden="true" />
                        </button>
                      </td>
                      <td className="access-cell">
                        <button
                          type="button"
                          className="access-toggle"
                          data-held={
                            hasAllFull
                              ? "true"
                              : hasCustomResearch && activeResearch?.accessLevel === "FULL_ACCESS"
                                ? "implied"
                                : "false"
                          }
                          data-testid={`access-cell-${account.username}-research-run`}
                          aria-label={`Research view and run all for ${account.username}`}
                          aria-pressed={hasAllFull}
                          disabled={withdrawn}
                          title={
                            withdrawn
                              ? "This account has no access to the Portal."
                              : hasCustomResearch && activeResearch?.accessLevel === "FULL_ACCESS"
                                ? "Workspace-specific FULL_ACCESS active (manage in Users); click to switch to Run all."
                                : undefined
                          }
                          onClick={() => {
                            setFailure(null);
                            setPending({
                              kind: "research",
                              account,
                              targetMode: hasAllFull ? "NONE" : "FULL_ACCESS",
                              currentGrant: activeResearch,
                            });
                          }}
                        >
                          <Play size={13} aria-hidden="true" />
                        </button>
                      </td>
                    </>
                  ) : null}
                  {showGovCols
                    ? GOVERNANCE_GATES.flatMap((gate) =>
                        (["read", "decide"] as const).map((mode) => {
                          const capability = capabilityOf(gate.id, mode);
                          const held = account.capabilities.find((c) => c.capability === capability);
                          /*
                           * A `.decide` grant implies `.read` on the server, so the
                           * See cell shows as covered — but it is NOT independently
                           * revocable, and saying so is the difference between a
                           * grid that explains itself and one that looks broken
                           * when a click does nothing.
                           */
                          const impliedByDecide =
                            mode === "read" &&
                            account.capabilities.some(
                              (c) => c.capability === capabilityOf(gate.id, "decide"),
                            );
                          return (
                            <td key={`${gate.id}-${mode}`} className={`access-cell${mode === "read" ? " access-group-start" : ""}`}>
                              <button
                                type="button"
                                className="access-toggle"
                                data-held={held ? "true" : impliedByDecide ? "implied" : "false"}
                                data-testid={`access-cell-${account.username}-${gate.id}-${mode}`}
                                aria-label={`${mode === "decide" ? "Decide" : "See"} ${gate.label} for ${account.username}`}
                                aria-pressed={Boolean(held) || impliedByDecide}
                                disabled={withdrawn || impliedByDecide}
                                title={
                                  withdrawn
                                    ? "This account has no access to the Portal, so a capability would mean nothing."
                                    : impliedByDecide
                                      ? "Included with Decide. Revoke Decide to withdraw it."
                                      : undefined
                                }
                                onClick={() => {
                                  setFailure(null);
                                  setPending({
                                    kind: "governance",
                                    account,
                                    gate: gate.id,
                                    mode,
                                    grantId: held?.grantId ?? null,
                                    grantRevision: held?.grantRevision ?? null,
                                  });
                                }}
                              >
                                {mode === "decide" ? (
                                  <Gavel size={13} aria-hidden="true" />
                                ) : (
                                  <Eye size={13} aria-hidden="true" />
                                )}
                              </button>
                            </td>
                          );
                        }),
                      )
                    : null}
                  {showAdminCols
                    ? ADMIN_CAPABILITIES.map((item, idx) => {
                        const held = account.capabilities.find(
                          (c) => c.capability === item.capability && c.workspaceId === null,
                        );
                        const disabled = withdrawn || !selfIsOwner;
                        return (
                          <td key={`admin-${item.id}`} className={`access-cell${idx === 0 ? " access-group-start" : ""}`}>
                            <button
                              type="button"
                              className="access-toggle"
                              data-held={held ? "true" : "false"}
                              data-testid={`access-cell-${account.username}-admin-${item.id}`}
                              aria-label={`${item.label} admin for ${account.username}`}
                              aria-pressed={Boolean(held)}
                              disabled={disabled}
                              title={
                                withdrawn
                                  ? "This account has no access to the Portal, so a capability would mean nothing."
                                  : !selfIsOwner
                                    ? "Only the Portal owner may grant or revoke administration capabilities."
                                    : undefined
                              }
                              onClick={() => {
                                setFailure(null);
                                setPending({
                                  kind: "admin",
                                  account,
                                  capability: item.capability,
                                  label: item.label,
                                  grantId: held?.grantId ?? null,
                                  grantRevision: held?.grantRevision ?? null,
                                });
                              }}
                            >
                              {held ? (
                                <ShieldCheck size={13} aria-hidden="true" />
                              ) : (
                                <ShieldOff size={13} aria-hidden="true" />
                              )}
                            </button>
                          </td>
                        );
                      })
                    : null}
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
        </>
      )}

      {selected ? (
        <Panel title="Access history">
          {activity.isPending ? (
            <StateView kind="loading" message="Reading this account's access history…" />
          ) : activity.isError ? (
            <StateView kind="failed" message="Could not read the history." onRetry={refresh} />
          ) : (activity.data?.length ?? 0) === 0 ? (
            <StateView kind="empty" message="No capability has ever been granted to this account." />
          ) : (
            <ul className="admin-history" data-testid="access-activity">
              {activity.data!.map((entry) => (
                <li key={entry.eventId} data-outcome={entry.outcome}>
                  <span className="mono admin-history-action">{entry.action}</span>
                  <span className="mono admin-history-outcome">{entry.outcome}</span>
                  <span className="mono admin-history-reason">{entry.capability}</span>
                  {/* A refused attempt is listed beside an applied one: a trail
                      of only what worked cannot answer "why does this person
                      still not have it". */}
                  <span className="admin-history-rollback">
                    {entry.reasonCode ?? "Applied."}
                  </span>
                  <span className="mono admin-history-when">{entry.occurredAt}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : null}
    </div>
  );
}
