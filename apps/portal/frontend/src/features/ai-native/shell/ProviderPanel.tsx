/**
 * AI Native Loop — provider capability, egress consent, provider switch and
 * usage cost in the shared shell (S8-A1, DX-250; hi-fi `S01:57-58`,
 * `S01:118`, `S06:123`; Q-16, Q-17).
 *
 * Three mounts, one source of truth (the snapshot's `axes.provider` and its
 * affordances):
 *
 *  - `ProviderContext` — every screen's Context panel: the `provider` row
 *    (opens the Details `Provider` section), the `policy` row, and
 *    `Switch provider` as a select only while `provider.select` is enabled,
 *    otherwise the drawn note with the server's reason as its title;
 *  - `ProviderPanel` — the drawer body: connections by index (never a
 *    connection_ref), profiles with admission and reasons, contract, optional
 *    integrations NOT_ENABLED, the consent list with `Revoke`, usage per
 *    attempt with provider, cache outcome and cost, and the actor's totals;
 *  - `ProviderConversation` — the conversation: one egress consent card in
 *    the interaction-card grammar on attention `EGRESS_CONSENT`, and the
 *    provider error card (`AUTH_REVOKED`, `QUOTA_EXCEEDED`, the consumer
 *    refusals) with the server's `turns.retry` affordance.
 *
 * With the provider flag off the axis is absent and every mount renders
 * nothing (06 keeps its drawn note), so the S7 screens stay byte for byte.
 *
 * What this module never does: decide that a switch, a consent or a retry is
 * possible (the server's affordances do), show "allowed" or a new profile
 * before the 2xx and the next snapshot, format or add a number, read
 * anything while its panel is closed, or suggest another provider.
 */

import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"; // S9-F12: useLayoutEffect, useMemo
import { PREFERENCE_PROFILE_ADMITTED, useOptionalPreferences } from "../state/preferences"; // S12-P4B (QF-BE-12)

import { findAffordance } from "../api/actionDispatcher";
import { aiNativeApi, newClientKey, NOT_MODIFIED, providerApi, type Fresh, type Revalidated } from "../api/aiNativeClient";
import { aiNativeRefusalState, toAiNativeRefusal, type AiNativeRefusal } from "../api/aiNativeRefusal";
import { aiNativeKeys } from "../api/queryKeys";
import type {
  ActionAffordance,
  AiNativeActorUsageSummary,
  AiNativeUsageTotals, // S11-A1
  AiNativeEgressConsent,
  AiNativeEgressConsentPage,
  AiNativeProviderCapabilities,
  AiNativeProviderPreference,
  SessionSnapshot,
  UsageSummary,
} from "../api/types";
import { countersLine, failureLabel, reasonText } from "../state/axes";
import { useConversation } from "../state/ConversationStore";
import { SWITCH_PROVIDER_NOTE } from "../state/nextVersion";
import {
  actorUsageHead,
  admittedProfiles,
  attemptProviderText,
  capabilityHead,
  connectionLine,
  consentCardModel,
  consentView,
  contractLine,
  costLine,
  factsText,
  metricsRows,
  policyRow,
  profileView,
  PROVIDER_TEXT,
  providerFailureLine,
  providerRow,
  revokeReceiptLine,
  selectedLine,
  type ConsentCardModel,
} from "../state/provider";
import { digestHead } from "../state/drafts";
import { useWorkspace } from "../state/WorkspaceStore";
import { ActionButton } from "./ActionButton";
import { trapTab } from "./AiNativeShell";
import { Drawer, DrawerSection } from "./Drawer";
import { StateNotice } from "./StateNotice";
import { LOCAL_DISABLED_REASON } from "../state/disabledReason"; // S9-F12

// S8-A-F1
/* --------------------------------------------------------- live receipts */

const ProviderAnnounceContext = createContext<(line: string, key: string) => void>(() => undefined);

/** Says one provider receipt once (by key) in the screen's polite live region. */
function useProviderAnnounce(): (line: string, key: string) => void {
  return useContext(ProviderAnnounceContext);
}

/**
 * The provider receipts' path into the screen's one always-mounted polite
 * live region (DX-136): the shell passes the screen's own setter. A screen
 * with no such region (01; 05 without the readout) gets one here, drawn only
 * while the provider axis exists, so a flag-off screen is unchanged. Each
 * receipt is said once: two mounts of a card (inline and Expand) share it.
 */
export function ProviderAnnounce({ announce, children }: { announce?: (line: string) => void; children: ReactNode }) {
  const { snapshot } = useWorkspace();
  const seen = useRef(new Set<string>());
  const target = useRef(announce);
  target.current = announce;
  const [fallback, setFallback] = useState("");
  const once = useCallback((line: string, key: string) => {
    if (seen.current.has(key)) return;
    seen.current.add(key);
    (target.current ?? setFallback)(line);
  }, []);
  // S9-F12 (F11-01): which mounts of the provider conversation draw a consent card right now.
  const [consentMounts, setConsentMounts] = useState<readonly string[]>([]);
  const markConsent = useCallback((id: string, shown: boolean) => {
    setConsentMounts((current) => (shown ? (current.includes(id) ? current : [...current, id]) : current.includes(id) ? current.filter((item) => item !== id) : current));
  }, []);
  const consentRetry = useMemo(() => ({ shown: consentMounts.length > 0, mark: markConsent }), [consentMounts.length, markConsent]);
  // end S9-F12
  // S10-A1 (F11-03): one consent card state (Not now, receipt) for every mount of the screen (inline and Expand).
  const [consentDismissed, setConsentDismissed] = useState<readonly string[]>([]);
  const [consentReceipt, setConsentReceipt] = useState<ConsentReceipt | null>(null);
  const consentState = useMemo(
    () => ({ dismissed: consentDismissed, dismiss: (key: string) => setConsentDismissed((current) => (current.includes(key) ? current : [...current, key])), receipt: consentReceipt, setReceipt: setConsentReceipt }),
    [consentDismissed, consentReceipt],
  );
  // end S10-A1
  return (
    <ProviderAnnounceContext.Provider value={once}>
    <ConsentRetryContext.Provider value={consentRetry} /* S9-F12 */>
    <ConsentStateContext.Provider value={consentState} /* S10-A1 */>
      {children}
      {!announce && snapshot?.axes.provider ? (
        <div className="an-sr" role="status" aria-live="polite" aria-atomic="true" data-live-region data-provider-live>
          {fallback}
        </div>
      ) : null}
    </ConsentStateContext.Provider>
    </ConsentRetryContext.Provider>
    </ProviderAnnounceContext.Provider>
  );
}
// end S8-A-F1

// S9-F12 (F11-01)
/**
 * One Retry per failure: while the consent card is drawn it owns the Retry
 * (shown there once the classes are allowed), so the screen's recover card
 * keeps the reason and offers none. With no consent card (flag off, Not now,
 * a consent already given elsewhere) the recover card keeps its Retry.
 */
const ConsentRetryContext = createContext<{ shown: boolean; mark: (id: string, shown: boolean) => void }>({ shown: false, mark: () => undefined });

/** The Retry slot of a screen's recover card: the server's Retry, or the note that the consent card holds it. */
export function RecoverRetry({ children }: { children: ReactNode }) {
  const { shown } = useContext(ConsentRetryContext);
  if (!shown) return <>{children}</>;
  return (
    <span className="mono an-note" data-recover-retry-owner>
      {PROVIDER_TEXT.retryOnConsentCard}
    </span>
  );
}
// end S9-F12

/* ------------------------------------------------------------------ parts */

function Row({ k, v, absent = false, title, width }: { k: string; v: string; absent?: boolean; title?: string; width?: number }) {
  return (
    <div className="an-kv">
      <span className="k" style={width ? { width } : undefined}>
        {k}
      </span>
      <span className={`v ${absent ? "absent" : ""}`.trim()} title={title ?? v}>
        {v}
      </span>
    </div>
  );
}

/** A revalidatable read with ETag, the ModelUsage pattern: enabled only while its panel needs it. */
function useRevalidated<T>(key: QueryKey, enabled: boolean, fetcher: (etag: string | null, signal: AbortSignal) => Promise<Fresh<T>>) {
  const client = useQueryClient();
  return useQuery({
    queryKey: key,
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<Revalidated<T>> => {
      const held = client.getQueryData<Revalidated<T>>(key);
      const answer = await fetcher(held?.etag ?? null, signal);
      if (answer !== NOT_MODIFIED) return answer;
      if (held) return held;
      const again = await fetcher(null, signal);
      if (again === NOT_MODIFIED) throw new Error("The read answered 304 with no copy held.");
      return again;
    },
  });
}

/** After a provider write: the provider reads and the snapshot are read again; nothing is painted before they answer. */
function useAfterProviderWrite(): () => void {
  const client = useQueryClient();
  const workspace = useWorkspace();
  return () => {
    void client.invalidateQueries({ queryKey: aiNativeKeys.provider(workspace.actor, workspace.workspaceKey) });
    void workspace.refetchSnapshot();
  };
}

function RefusalLine({ head, refusal, data }: { head: string; refusal: AiNativeRefusal; data: string }) {
  return (
    <div className="an-reason mono" role="alert" {...{ [`data-${data}`]: true }}>
      {head} · {refusal.message}
      {refusal.detail ? (
        <details className="an-reason-detail mono" data-reason-detail>
          <summary>details</summary>
          {refusal.detail}
        </details>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------- Context panel */

/**
 * The provider block of a Context panel. `rows="none"` on 01, whose curated
 * rows already read the axis (`curatedContextRows`); `absentNote` on 06,
 * which draws `Switch provider · …` with the flag off as it always did.
 */
export function ProviderContext({ width, rows = "all", absentNote = false }: { width: number; rows?: "all" | "none"; absentNote?: boolean }) {
  const { snapshot, sessionId } = useWorkspace();
  const axis = snapshot?.axes.provider;
  if (!axis || !snapshot || !sessionId) {
    return absentNote ? <span className="mono an-note">Switch provider · {SWITCH_PROVIDER_NOTE}</span> : null;
  }
  return <ProviderContextBody width={width} rows={rows} snapshot={snapshot} sessionId={sessionId} />;
}

function ProviderContextBody({ width, rows, snapshot, sessionId }: { width: number; rows: "all" | "none"; snapshot: SessionSnapshot; sessionId: string }) {
  const { actor, workspaceKey } = useWorkspace();
  const axis = snapshot.axes.provider!;
  const [open, setOpen] = useState(false);
  const select = findAffordance(snapshot.available_actions, "provider.select");
  const switchable = select !== null && select.enabled;
  const capabilities = useRevalidated<AiNativeProviderCapabilities>(
    aiNativeKeys.providerCapabilities(actor, workspaceKey, sessionId),
    open || switchable,
    (etag, signal) => providerApi.capabilities(sessionId, { etag, signal }),
  );
  const provider = providerRow(axis);
  const policy = policyRow(axis);
  return (
    <div data-provider-context>
      {rows === "all" ? (
        <>
          <div className="an-kv" data-context-row="provider">
            <span className="k" style={{ width }}>
              provider
            </span>
            <button
              type="button"
              className={`v an-kv-open ${provider.absent ? "absent" : ""}`.trim()}
              title={`${provider.title} · ${PROVIDER_TEXT.openDetailsTitle}`}
              onClick={() => setOpen(true)}
              data-provider-open
            >
              {provider.value}
            </button>
          </div>
          <div data-context-row="policy">
            <Row k="policy" v={policy.value} title={policy.title} width={width} />
          </div>
        </>
      ) : (
        <button type="button" className="an-btn quiet mono" style={{ marginTop: 4 }} title={PROVIDER_TEXT.openDetailsTitle} onClick={() => setOpen(true)} data-provider-open>
          {PROVIDER_TEXT.openDetails}
        </button>
      )}
      {switchable ? (
        <ProviderSwitch width={width} sessionId={sessionId} current={axis.model_profile_ref} capabilities={capabilities.data?.body ?? null} error={capabilities.error} />
      ) : (
        <SwitchNote affordance={select} />
      )}
      {open ? (
        <Drawer label={PROVIDER_TEXT.drawerLabel} title={`Provider · ${provider.value}`} onClose={() => setOpen(false)}>
          <ProviderPanel snapshot={snapshot} sessionId={sessionId} capabilities={capabilities.data?.body ?? null} capabilitiesError={capabilities.error} />
        </Drawer>
      ) : null}
    </div>
  );
}

/** The drawn note (S06:123) with the server's reason as its title; the reason is read out too. */
function SwitchNote({ affordance }: { affordance: ActionAffordance | null }) {
  const reason = affordance
    ? `${reasonText(affordance.reason_code)}${affordance.reason_detail ? ` · ${affordance.reason_detail}` : ""}`
    : "provider.select is not offered in this session";
  return (
    <span className="mono an-note" title={reason} data-switch-note>
      {PROVIDER_TEXT.switchLabel} · {SWITCH_PROVIDER_NOTE}
      <span className="an-sr"> · {reason}</span>
    </span>
  );
}

/** `Switch provider` (S8-2): admitted profiles only, a confirmation, one POST, nothing painted before the snapshot. */
function ProviderSwitch({
  width,
  sessionId,
  current,
  capabilities,
  error,
}: {
  width: number;
  sessionId: string;
  current: string | null;
  capabilities: AiNativeProviderCapabilities | null;
  error: unknown;
}) {
  const selectId = useId();
  const after = useAfterProviderWrite();
  const announce = useProviderAnnounce(); // S8-A-F1
  const inFlight = useRef(false);
  const [choice, setChoice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [recorded, setRecorded] = useState<AiNativeProviderPreference | null>(null);
  const [refusal, setRefusal] = useState<AiNativeRefusal | null>(null);
  const profiles = admittedProfiles(capabilities);
  /* S12-P4B (QF-BE-12): the saved default model profile is only a pre-fill — once, when no profile is bound, the server said
     ADMITTED on the reader's last capability read and this capability read lists it; Confirm still sends the switch, re-checked there. */
  const preferred = useOptionalPreferences()?.preferences?.model_profile ?? null;
  const prefilled = useRef(false);
  const [prefillNote, setPrefillNote] = useState<string | null>(null);
  useEffect(() => {
    if (prefilled.current || current !== null || preferred === null || preferred.ref === null || capabilities === null) return;
    prefilled.current = true;
    if (preferred.state === PREFERENCE_PROFILE_ADMITTED && profiles.some((profile) => profile.model_profile_ref === preferred.ref)) {
      setChoice(preferred.ref);
      setPrefillNote(`pre-filled from your preferences · ${preferred.ref} · nothing switches until you confirm`);
    } else {
      setPrefillNote(`your default model profile ${preferred.ref} · ${preferred.state}${preferred.reason ? ` · ${preferred.reason}` : ""} · not pre-filled`);
    }
  }, [capabilities, current, preferred, profiles]);
  const confirm = async () => {
    if (choice === null || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setRefusal(null);
    try {
      const preference = await providerApi.setPreference(sessionId, { model_profile_ref: choice, idempotency_key: newClientKey() });
      setRecorded(preference);
      setChoice(null);
      announce(PROVIDER_TEXT.switchRecorded(preference.preference_id, preference.model_profile_ref), `switch:${preference.preference_id}`); // S8-A-F1
      after();
    } catch (failure) {
      setRefusal(toAiNativeRefusal(failure));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  return (
    <div className="an-provider-switch" data-provider-switch>
      <div className="an-kv">
        <label className="k" style={{ width }} htmlFor={selectId}>
          {PROVIDER_TEXT.switchLabel}
        </label>
        <select
          id={selectId}
          className="mono"
          value={choice ?? current ?? ""}
          disabled={capabilities === null || pending}
          onChange={(event) => {
            setRefusal(null);
            setRecorded(null);
            setChoice(event.target.value === current ? null : event.target.value);
          }}
        >
          {current === null || profiles.some((profile) => profile.model_profile_ref === current) ? null : <option value={current}>{current}</option>}
          {current === null ? <option value="">no profile bound</option> : null}
          {profiles.map((profile) => (
            <option key={profile.model_profile_ref} value={profile.model_profile_ref}>
              {profile.model_profile_ref}
            </option>
          ))}
        </select>
      </div>
      {error ? <StateNotice title="Provider capabilities" state={aiNativeRefusalState(toAiNativeRefusal(error))} /> : capabilities === null ? <span className="mono an-note">{PROVIDER_TEXT.readingCapabilities}</span> : null}
      {choice !== null ? (
        <div className="an-provider-confirm" role="group" aria-label={PROVIDER_TEXT.switchLabel} data-switch-confirm>
          <span className="mono an-confirm-line">{PROVIDER_TEXT.switchConfirm(choice)}</span>
          <span className="an-next-action-row">
            <button type="button" className="an-btn accent" disabled={pending} title={pending ? LOCAL_DISABLED_REASON.pending : undefined} aria-busy={pending || undefined} onClick={() => void confirm()} data-switch-go>
              {PROVIDER_TEXT.switchGo}
            </button>
            <button type="button" className="an-btn quiet" disabled={pending} title={pending ? LOCAL_DISABLED_REASON.pending : undefined} onClick={() => setChoice(null)}>
              {PROVIDER_TEXT.switchKeep}
            </button>
          </span>
        </div>
      ) : null}
      {prefillNote ? (
        <span className="mono an-note" data-switch-prefill>
          {prefillNote}
        </span>
      ) : null}
      {recorded ? (
        <span className="mono an-note" data-switch-recorded>
          {PROVIDER_TEXT.switchRecorded(recorded.preference_id, recorded.model_profile_ref)}
        </span>
      ) : null}
      {refusal ? <RefusalLine head={PROVIDER_TEXT.switchRefused} refusal={refusal} data="switch-refusal" /> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- drawer */

/** The Details `Provider` section (DX-250): reads only while the drawer is open. */
export function ProviderPanel({
  snapshot,
  sessionId,
  capabilities,
  capabilitiesError,
}: {
  snapshot: SessionSnapshot;
  sessionId: string;
  capabilities: AiNativeProviderCapabilities | null;
  capabilitiesError: unknown;
}) {
  const { actor, workspaceKey } = useWorkspace();
  const consents = useRevalidated<AiNativeEgressConsentPage>(aiNativeKeys.providerConsents(actor, workspaceKey, sessionId), true, (etag, signal) =>
    providerApi.consents(sessionId, { etag, signal }),
  );
  const usage = useRevalidated<UsageSummary>(aiNativeKeys.usage(actor, workspaceKey, sessionId), true, (etag, signal) => aiNativeApi.usage(sessionId, { etag, signal }));
  const usageBody = usage.data?.body ?? null;
  /* The actor totals exist only with usage v2 (the session read carries `cost`): no read that would answer 404. */
  const actorUsage = useRevalidated<AiNativeActorUsageSummary>(
    aiNativeKeys.actorUsage(actor, workspaceKey, snapshot.workspace_id),
    usageBody !== null && usageBody.cost !== undefined,
    (etag, signal) => providerApi.actorUsage(snapshot.workspace_id, { etag, signal }),
  );
  const { refetch: refetchUsage } = usage;
  /* A new snapshot revision may carry new receipts: read usage again while open (ModelUsage rule). */
  const revision = snapshot.snapshot_revision;
  const seen = useRef(revision);
  useEffect(() => {
    if (seen.current === revision) return;
    seen.current = revision;
    void refetchUsage();
  }, [revision, refetchUsage]);
  const axis = snapshot.axes.provider!;

  return (
    <div data-provider-panel>
      <DrawerSection title="selected">
        <Row k="axis" v={providerRow(axis).value} absent={providerRow(axis).absent} width={96} />
        {capabilities ? <Row k="capability" v={capabilityHead(capabilities).value} absent={capabilityHead(capabilities).absent} width={96} /> : null}
        {capabilities ? <Row k="selected" v={selectedLine(capabilities).value} absent={selectedLine(capabilities).absent} width={96} /> : null}
        {capabilitiesError ? (
          <StateNotice title="Provider capabilities" state={aiNativeRefusalState(toAiNativeRefusal(capabilitiesError))} />
        ) : capabilities === null ? (
          <span className="mono an-note">{PROVIDER_TEXT.readingCapabilities}</span>
        ) : null}
      </DrawerSection>
      {capabilities ? (
        <>
          <DrawerSection title="connections">
            {capabilities.connections.length === 0 ? (
              <Row k="connections" v="none · no connection published" absent width={96} />
            ) : (
              capabilities.connections.map((connection) => (
                <div key={connection.index} data-provider-connection={connection.index}>
                  <Row k="connection" v={connectionLine(connection)} absent={connection.state !== "CONNECTED"} width={96} />
                </div>
              ))
            )}
          </DrawerSection>
          <DrawerSection title="profiles">
            {capabilities.profiles.length === 0 ? <Row k="profiles" v="none · no profile published" absent width={96} /> : null}
            {capabilities.profiles.map((profile) => {
              const view = profileView(profile);
              return (
                <div key={view.ref} className="an-provider-profile" data-provider-profile={view.ref} data-admitted={view.admitted ? "true" : "false"}>
                  <div className="mono an-provider-profile-head">{view.head}</div>
                  {view.rows.map((row) => (
                    <Row key={row.k} k={row.k} v={row.v} absent={row.absent} width={96} />
                  ))}
                </div>
              );
            })}
          </DrawerSection>
          <DrawerSection title="contract">
            <Row k="contract" v={contractLine(capabilities).value} absent={contractLine(capabilities).absent} width={96} />
            <Row k="capability rev" v={capabilities.capability_revision ?? "not published"} absent={capabilities.capability_revision === null} width={96} />
            <Row k="policy rev" v={capabilities.policy_revision ?? "not published"} absent={capabilities.policy_revision === null} width={96} />
            <Row k="egress policy" v={digestHead(capabilities.egress_policy_digest, 16)} title={`${digestHead(capabilities.egress_policy_digest, 16)} · ${capabilities.egress_policy_digest}`} width={96} />
          </DrawerSection>
          <DrawerSection title="optional integrations">
            {capabilities.optional_integrations.map((item) => (
              <Row key={item.id} k={item.id} v={item.state} absent width={96} />
            ))}
          </DrawerSection>
        </>
      ) : null}
      <DrawerSection title="consents">
        <ConsentList snapshot={snapshot} sessionId={sessionId} page={consents.data?.body ?? null} error={consents.error} />
      </DrawerSection>
      <DrawerSection title="usage">
        {usage.error ? (
          <StateNotice title="Usage" state={aiNativeRefusalState(toAiNativeRefusal(usage.error))} />
        ) : usageBody === null ? (
          <span className="mono an-note">{PROVIDER_TEXT.readingUsage}</span>
        ) : (
          <SessionUsage body={usageBody} />
        )}
      </DrawerSection>
      {usageBody !== null && usageBody.cost !== undefined ? (
        <DrawerSection title="your usage in this workspace">
          {actorUsage.error ? (
            <StateNotice title="Your usage" state={aiNativeRefusalState(toAiNativeRefusal(actorUsage.error))} />
          ) : actorUsage.data ? (
            <div data-actor-usage>
              <Row k="window" v={actorUsageHead(actorUsage.data.body)} absent={!actorUsage.data.body.complete} width={96} />
              <Row k="counters" v={countersLine(actorUsage.data.body.counters, actorUsage.data.body.availability)} width={96} />
              <Row k="cost" v={costLine(actorUsage.data.body.cost).value} absent={costLine(actorUsage.data.body.cost).absent} width={96} />
              {metricsRows(actorUsage.data.body.metrics).map((row) => (
                <Row key={row.k} k={row.k} v={row.v} absent={row.absent} width={96} />
              ))}
            </div>
          ) : (
            <span className="mono an-note">{PROVIDER_TEXT.readingUsage}</span>
          )}
        </DrawerSection>
      ) : null}
      {/* S11-A1 (B4 BR-101): totals by an existing capability, same usage v2 condition as the actor read. */}
      {usageBody !== null && usageBody.cost !== undefined ? (
        <DrawerSection title="usage totals by capability">
          <UsageTotalsBlock workspaceId={snapshot.workspace_id} />
        </DrawerSection>
      ) : null}
    </div>
  );
}

/** Usage per task and attempt with provider, cache outcome and cost (DX-248), then the session totals. */
function SessionUsage({ body }: { body: UsageSummary }) {
  return (
    <div data-session-usage>
      {body.tasks.length === 0 ? <span className="mono an-note">{PROVIDER_TEXT.noAttempts}</span> : null}
      {body.tasks.map((task) => (
        <div key={task.task_id} className="an-usage-task">
          <Row k="task" v={`${task.task_id} · ${countersLine(task.counters, task.availability)}`} width={96} />
          {task.attempts.map((attempt, index) => (
            <div key={attempt.attempt_id} className="an-provider-attempt" data-usage-attempt={attempt.attempt_id}>
              <Row k={`attempt ${index + 1}`} v={`${attempt.attempt_id} · ${countersLine(attempt.counters, attempt.availability)}`} width={96} />
              <Row k="provider" v={attemptProviderText(attempt.provider)} absent={!attempt.provider} width={96} />
              <Row k="receipt" v={factsText(attempt.facts)} absent={!attempt.facts} width={96} />
              <div data-cost>
                <Row k="cost" v={costLine(attempt.cost).value} absent={costLine(attempt.cost).absent} width={96} />
              </div>
            </div>
          ))}
          <div data-task-cost>
            <Row k="task cost" v={costLine(task.cost).value} absent={costLine(task.cost).absent} width={96} />
          </div>
        </div>
      ))}
      <Row k="session" v={countersLine(body.counters, body.availability)} width={96} />
      <div data-session-cost>
        <Row k="session cost" v={costLine(body.cost).value} absent={costLine(body.cost).absent} width={96} />
      </div>
      <div data-session-metrics>
        {metricsRows(body.metrics).map((row) => (
          <Row key={row.k} k={row.k} v={row.v} absent={row.absent} width={96} />
        ))}
      </div>
    </div>
  );
}

/** The actor's consents with `Revoke` per valid one (S8-4): a confirmation, one POST, the list read again. */
function ConsentList({ snapshot, sessionId, page, error }: { snapshot: SessionSnapshot; sessionId: string; page: AiNativeEgressConsentPage | null; error: unknown }) {
  const [confirming, setConfirming] = useState<AiNativeEgressConsent | null>(null);
  const [revoked, setRevoked] = useState<AiNativeEgressConsent | null>(null); // S8-A-F1: the receipt stays visible after the dialog closes
  if (error) return <StateNotice title="Consents" state={aiNativeRefusalState(toAiNativeRefusal(error))} />;
  if (page === null) return <span className="mono an-note">{PROVIDER_TEXT.readingConsents}</span>;
  return (
    <div data-consent-list>
      {page.items.length === 0 ? <Row k="consents" v={PROVIDER_TEXT.noConsents} absent width={96} /> : null}
      {page.items.map((consent) => {
        const view = consentView(consent);
        const affordance =
          findAffordance(snapshot.available_actions, "provider.consent_revoke", consent.consent_id) ?? findAffordance(snapshot.available_actions, "provider.consent_revoke");
        return (
          <div key={view.id} className="an-provider-consent" data-consent={view.id} data-consent-state={view.state}>
            <Row k="consent" v={view.line} absent={view.state !== "VALID"} width={96} />
            <Row k="state" v={view.detail} absent={view.state !== "VALID"} width={96} />
            {view.revocable ? (
              <ActionButton
                affordance={affordance}
                label={PROVIDER_TEXT.revokeLabel}
                reasonLabel={PROVIDER_TEXT.revokeLabel}
                absentReason="provider.consent_revoke is not offered in this session"
                does="provider.consent_revoke · blocks future turns only · nothing already sent is recalled"
                variant="quiet"
                onClick={() => setConfirming(consent)}
              />
            ) : null}
          </div>
        );
      })}
      {page.next_cursor ? <span className="mono an-note">older consents not loaded · cursor {page.next_cursor}</span> : null}
      {revoked ? (
        <span className="mono an-note" data-revoke-receipt>
          {revokeReceiptLine(revoked)}
        </span>
      ) : null}
      {confirming ? <RevokeConfirm consent={confirming} sessionId={sessionId} onClose={() => setConfirming(null)} onRevoked={setRevoked} /> : null}
    </div>
  );
}

function RevokeConfirm({
  consent,
  sessionId,
  onClose,
  onRevoked,
}: {
  consent: AiNativeEgressConsent;
  sessionId: string;
  onClose: () => void;
  onRevoked: (receipt: AiNativeEgressConsent) => void;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const safe = useRef<HTMLButtonElement | null>(null);
  const inFlight = useRef(false);
  const after = useAfterProviderWrite();
  const announce = useProviderAnnounce(); // S8-A-F1
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<AiNativeRefusal | null>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    safe.current?.focus();
    return () => {
      /* Focus returns to the `Revoke` that opened it. */
      if (opener && opener.isConnected) opener.focus();
    };
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    /* The drawer under this dialog has its own trap; keep both keys here. */
    event.stopPropagation();
    if (event.key === "Escape") {
      onClose();
      return;
    }
    trapTab(event, panel.current);
  };
  const revoke = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setRefusal(null);
    try {
      const receipt = await providerApi.revokeConsent(consent.consent_id, { session_id: sessionId, idempotency_key: newClientKey() });
      // S8-A-F1: the receipt is said once and stays visible under the list.
      onRevoked(receipt);
      announce(revokeReceiptLine(receipt), `revoke:${receipt.revoked?.revocation_id ?? receipt.consent_id}`);
      after();
      onClose();
    } catch (failure) {
      setRefusal(toAiNativeRefusal(failure));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  return (
    <div className="an-expand an-confirm" data-confirm="Revoke consent">
      <div className="an-expand-backdrop" onClick={onClose} aria-hidden="true" />
      <div ref={panel} className="an-confirm-panel" role="dialog" aria-modal="true" aria-label="Revoke consent" onKeyDown={onKeyDown}>
        <div className="an-confirm-title mono">{`${PROVIDER_TEXT.revokeLabel} ${consent.consent_id} · ${consent.classes.join(" · ")} · ${consent.model_profile_ref}`}</div>
        <div className="an-confirm-line mono">{PROVIDER_TEXT.revokeLine}</div>
        {refusal ? <RefusalLine head={PROVIDER_TEXT.revokeRefused} refusal={refusal} data="revoke-refusal" /> : null}
        <div className="an-verify-actions">
          <button ref={safe} type="button" className="an-btn primary" onClick={onClose} data-confirm-safe>
            {PROVIDER_TEXT.revokeKeep}
          </button>
          <button type="button" className="an-btn quiet" disabled={pending} title={pending ? LOCAL_DISABLED_REASON.pending : undefined} aria-busy={pending || undefined} onClick={() => void revoke()} data-confirm-go>
            {PROVIDER_TEXT.revokeLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------- conversation */

/** The conversation's provider cards; nothing with the flag off. */
export function ProviderConversation() {
  const { snapshot, sessionId } = useWorkspace();
  if (!snapshot?.axes.provider || !sessionId) return null;
  return <ProviderConversationBody snapshot={snapshot} sessionId={sessionId} />;
}

interface ConsentReceipt {
  model: ConsentCardModel;
  consentId: string;
  /** The snapshot revision the POST answered at: "allowed" waits for a newer one. */
  revision: number;
}

// S10-A1 (F11-03)
interface ConsentState {
  dismissed: readonly string[];
  dismiss: (key: string) => void;
  receipt: ConsentReceipt | null;
  setReceipt: (receipt: ConsentReceipt) => void;
}
/** The consent card state the shell's provider scope holds for every mount; null outside a shell (each mount keeps its own). */
const ConsentStateContext = createContext<ConsentState | null>(null);
// end S10-A1

function ProviderConversationBody({ snapshot, sessionId }: { snapshot: SessionSnapshot; sessionId: string }) {
  const conversation = useConversation();
  const failure = conversation.projection.lastFailure;
  const model = consentCardModel(snapshot.axes.provider, snapshot.pending_attention, failure ? { attemptId: failure.attemptId, code: failure.payload.code } : null);
  // S10-A1 (F11-03): the shell's shared state when there is one (inline and Expand show the same card state), else this mount's own.
  const shared = useContext(ConsentStateContext);
  const [ownDismissed, setOwnDismissed] = useState<readonly string[]>([]);
  const [ownReceipt, setOwnReceipt] = useState<ConsentReceipt | null>(null);
  const dismissed = shared ? shared.dismissed : ownDismissed;
  const receipt = shared ? shared.receipt : ownReceipt;
  const setReceipt = shared ? shared.setReceipt : setOwnReceipt;
  const dismiss = (key: string) => (shared ? shared.dismiss(key) : setOwnDismissed((current) => [...current, key]));
  // end S10-A1
  /* A receipt belongs to the card it answered; a new ask (another attempt, profile or class set) gets its own card. */
  const activeReceipt = receipt && (model === null || model.key === receipt.model.key) ? receipt : null;
  const shownModel = activeReceipt?.model ?? (model && !dismissed.includes(model.key) ? model : null);
  // S9-F12 (F11-01): tell the screen's recover card that this consent card holds the Retry.
  const mountId = useId();
  const { mark: markConsent } = useContext(ConsentRetryContext);
  const consentShown = shownModel !== null;
  useLayoutEffect(() => {
    markConsent(mountId, consentShown);
    return () => markConsent(mountId, false);
  }, [consentShown, markConsent, mountId]);
  // end S9-F12
  const failureLine = failure ? providerFailureLine(failure.payload) : null;
  // S12-P24 (F49): the provider said no retry. A row the session closed keeps the session's own reason (AUTH_REVOKED says reconnect).
  // A3-W3B (QF-SH-33): EGRESS_CONSENT_REQUIRED waits for the person (WAIT_USER), not the provider: once allowed, the server's turns.retry row decides.
  const notRetryable = failure !== null && !failure.payload.retryable && failure.payload.code !== "EGRESS_CONSENT_REQUIRED";
  const retry = (
    <ActionButton
      affordance={conversation.retryAffordance}
      label={PROVIDER_TEXT.retryLabel}
      reasonLabel={PROVIDER_TEXT.retryLabel}
      absentReason={notRetryable ? PROVIDER_TEXT.retryNotRetryable : PROVIDER_TEXT.retryAbsent}
      does={PROVIDER_TEXT.retryDoes}
      variant="accent"
      pending={conversation.sending}
      localReason={notRetryable && conversation.retryAffordance?.enabled ? PROVIDER_TEXT.retryNotRetryable : null}
      onClick={() => void conversation.retryTurn()}
    />
  );
  return (
    <>
      {shownModel ? (
        <ConsentCard
          key={shownModel.key}
          model={shownModel}
          snapshot={snapshot}
          sessionId={sessionId}
          receipt={activeReceipt}
          onReceipt={setReceipt}
          onNotNow={() => dismiss(shownModel.key)}
          retry={retry}
        />
      ) : null}
      {failure && failureLine ? (
        <div className="an-msg" data-entry="provider-failure">
          <div className="who">
            <span className="agent">agent</span>
            <span className="an-chip red">{failureLabel(failure.payload.code)}</span>
          </div>
          <div className="an-acard" data-provider-failure={failure.payload.code}>
            <div className="ab">
              <span className="mono" data-provider-failure-line>
                {failureLine}
              </span>
              <span className="mono an-note">your message was stored · the model turn was not produced · no other provider is tried</span>
            </div>
            <div className="af">{retry}</div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function ConsentCard({
  model,
  snapshot,
  sessionId,
  receipt,
  onReceipt,
  onNotNow,
  retry,
}: {
  model: ConsentCardModel;
  snapshot: SessionSnapshot;
  sessionId: string;
  receipt: ConsentReceipt | null;
  onReceipt: (receipt: ConsentReceipt) => void;
  onNotNow: () => void;
  retry: ReactNode;
}) {
  const after = useAfterProviderWrite();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<AiNativeRefusal | null>(null);
  const affordance = findAffordance(snapshot.available_actions, "provider.consent", model.profile) ?? findAffordance(snapshot.available_actions, "provider.consent");
  const allowed = receipt !== null && snapshot.snapshot_revision > receipt.revision;
  const digest16 = digestHead(model.digest, 16);
  // S8-A-F1: `allowed · egc_…` is said once, when the next snapshot makes it true.
  const announce = useProviderAnnounce();
  const allowedLine = allowed && receipt ? PROVIDER_TEXT.consentAllowed(receipt.consentId) : null;
  useEffect(() => {
    if (allowedLine && receipt) announce(allowedLine, `consent:${receipt.consentId}`);
  }, [allowedLine, announce, receipt]);
  const title = PROVIDER_TEXT.consentTitle(model.classes, model.profile);
  const allow = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setRefusal(null);
    const revision = snapshot.snapshot_revision;
    try {
      const consent = await providerApi.createConsent({
        session_id: sessionId,
        model_profile_ref: model.profile,
        classes: model.classes,
        egress_policy_digest: model.digest,
        idempotency_key: newClientKey(),
      });
      onReceipt({ model, consentId: consent.consent_id, revision });
      after();
    } catch (failure) {
      const refused = toAiNativeRefusal(failure);
      setRefusal(refused);
      /* 409 EGRESS_POLICY_CHANGED: the card asks again with the digest and classes the next snapshot shows. */
      if (refused.code === "EGRESS_POLICY_CHANGED") after();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  return (
    <div className="an-msg" data-entry="egress-consent">
      <div className="who">
        <span className="agent">agent</span>
        <span className="mono an-note">{PROVIDER_TEXT.consentKind}</span>
      </div>
      <div className="an-acard" data-consent-card={model.profile}>
        <div className="ah">
          <span className="an-chip teal">{PROVIDER_TEXT.consentKind}</span>
          <span className="t" title={`${title} · ${model.digest}`}>
            {title}
          </span>
          <span className={`an-chip ${allowed ? "" : "gold"}`.trim()}>{allowed ? "allowed" : receipt ? "sent" : "waiting for you"}</span>
        </div>
        <div className="ab">
          <span className="mono an-note" title={`${PROVIDER_TEXT.consentBody(digest16)} · ${model.digest}`} data-consent-body>
            {PROVIDER_TEXT.consentBody(digest16)}
          </span>
        </div>
        <div className="af">
          {allowed && receipt ? (
            <>
              <span className="an-reason mono" data-consent-allowed>
                {PROVIDER_TEXT.consentAllowed(receipt.consentId)}
              </span>
              {retry}
            </>
          ) : receipt ? (
            <span className="mono an-note" data-consent-sent>
              {PROVIDER_TEXT.consentSent}
            </span>
          ) : (
            <>
              <ActionButton
                affordance={affordance}
                label={PROVIDER_TEXT.consentAllow}
                reasonLabel={PROVIDER_TEXT.consentAllow}
                absentReason="provider.consent is not offered in this session"
                does={PROVIDER_TEXT.consentAllowTitle}
                variant="accent"
                pending={pending}
                onClick={() => void allow()}
              />
              <button type="button" className="an-btn quiet" title={PROVIDER_TEXT.consentNotNowTitle} disabled={pending} onClick={onNotNow} data-consent-not-now>
                {PROVIDER_TEXT.consentNotNow}
              </button>
            </>
          )}
        </div>
        {refusal ? <RefusalLine head={PROVIDER_TEXT.consentRefused} refusal={refusal} data="consent-refusal" /> : null}
      </div>
    </div>
  );
}

// S11-A1 (B4 BR-101)
/** The words of a totals read: the scope the server applied, why it differs from the one asked, and completeness. */
export function usageTotalsHead(totals: AiNativeUsageTotals): { value: string; absent: boolean } {
  const reason = totals.scope_reason === "WORKSPACE_TOTALS_NOT_PERMITTED" ? " · workspace totals are not permitted for your role · your own sessions shown" : "";
  const window = `${totals.workspace_id} · ${totals.scope_applied} · sessions ${totals.sessions} · actors ${totals.actors} · ${totals.availability}`;
  return { value: `${window}${reason}${totals.complete ? "" : " · incomplete · beyond 200 sessions"}`, absent: totals.scope_reason !== null || !totals.complete };
}

/** Usage totals for the scope the reader picks (ACTOR / WORKSPACE); the server decides what it answers. */
function UsageTotalsBlock({ workspaceId }: { workspaceId: string }) {
  const { actor, workspaceKey } = useWorkspace();
  const [scope, setScope] = useState<"ACTOR" | "WORKSPACE">("ACTOR");
  const totals = useRevalidated<AiNativeUsageTotals>(aiNativeKeys.usageTotals(actor, workspaceKey, workspaceId, scope), true, (etag, signal) =>
    providerApi.usageTotals(workspaceId, { scope, etag, signal }),
  );
  const body = totals.data?.body ?? null;
  return (
    <div data-usage-totals={scope}>
      <span className="an-seg" role="group" aria-label="Totals scope">
        <button type="button" className="an-btn quiet" aria-pressed={scope === "ACTOR"} onClick={() => setScope("ACTOR")}>
          your sessions
        </button>
        <button type="button" className="an-btn quiet" aria-pressed={scope === "WORKSPACE"} title="answered only to the existing Portal ADMIN role · otherwise your own totals with the reason" onClick={() => setScope("WORKSPACE")}>
          workspace
        </button>
      </span>
      {totals.error ? (
        <StateNotice title="Usage totals" state={aiNativeRefusalState(toAiNativeRefusal(totals.error))} />
      ) : body === null ? (
        <span className="mono an-note">{PROVIDER_TEXT.readingUsage}</span>
      ) : (
        <>
          <Row k="scope" v={usageTotalsHead(body).value} absent={usageTotalsHead(body).absent} width={96} />
          <Row k="counters" v={countersLine(body.counters, body.availability)} width={96} />
          <Row k="cost" v={costLine(body.cost).value} absent={costLine(body.cost).absent} width={96} />
          {metricsRows(body.metrics).map((row) => (
            <Row key={row.k} k={row.k} v={row.v} absent={row.absent} width={96} />
          ))}
        </>
      )}
    </div>
  );
}
// end S11-A1
