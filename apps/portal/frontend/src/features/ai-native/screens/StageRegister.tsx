/**
 * AI Native Loop — 04 stage strip, inline step `register DRAFT` (A3-I,
 * QF-04-06; spec 04 §5 row `register DRAFT (inline step 3)`, 04-A01,
 * UXB-T023; reopens DX-P4A-17 / DX-400).
 *
 * When the plan's source is a workspace revision that is the session draft's
 * head, the stage registers it here through the same request as 03's
 * `Register DRAFT`: `alpha.register_draft` (`POST authoring/registrations`)
 * with the PASS validation the server's affordance names and the digest of
 * the bytes it checked, after one confirmation. The receipt is the server's;
 * nothing is shown as registered before it answers.
 *
 * When the server does not offer it here (no row, a disabled row, a check on
 * other bytes, no alpha id), the button stays drawn, disabled with its reason,
 * and `Register on 03` stays the way to Check and register there.
 *
 * What it never does: check, compile, prepare, approve or run anything
 * (Register ≠ Run: the plan is checked again by the person on 04), name an
 * alpha id, or register bytes other than the ones the plan names.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useId, useRef, useState, type ReactNode } from "react";

import { findAffordance } from "../api/actionDispatcher";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import { authoringApi, authoringDetails } from "../api/authoringClient";
import type { ActionAffordance, AiNativeDraft, AiNativeRegistrationReceipt, AiNativeValidation, SessionSnapshot } from "../api/types";
import { blocked, type ActionState } from "../shell/ActionButton";
import { reasonKindOf } from "../state/disabledReason";
import { reasonText } from "../state/axes";
import { digestHead, isTransit, useDraft, useIntentKeys } from "../state/drafts";
import { registrationLine, REGISTER_GO, REGISTER_RESULT, REGISTER_STEPS } from "../state/nextVersion";
import { heldCopy, refineKeys, useValidationRecord } from "../state/refine";
import { useWorkspace } from "../state/WorkspaceStore";
import { ConfirmDialog } from "./VerifyBatch";

export const STAGE_REGISTER_LABEL = "Register DRAFT";
export const STAGE_REGISTER_DOES = "alpha.register_draft · registers the plan's exact bytes as DRAFT after one confirmation · nothing is checked, compiled or run";
export const STAGE_REGISTER_NOT_OFFERED = "registration is not offered in this session · Register on 03";
export const STAGE_REGISTER_NOT_HEAD = "the plan's bytes are not the session draft's head · Register on 03";
export const STAGE_REGISTER_OTHER_BYTES = "the gate receipt is for other bytes · check these bytes on 03";
export const STAGE_REGISTER_NO_ALPHA = "this draft has no alpha id · name it on 03 · Register on 03";
export const STAGE_REGISTER_PENDING = "registering · one registration per click";
export const STAGE_REGISTERED_NEXT = "Check plan again to bind it · nothing ran";

/** The workspace revision a plan names (only this source is registered here). */
export interface StageRegisterSource {
  draft_id: string;
  revision_id: string;
  digest: string;
}

/**
 * Whether the inline step may register the plan's bytes (pure). Order: the
 * server's row (absent, disabled), the bytes (session head, checked bytes),
 * the alpha id the server needs, then this view's own pending request.
 */
export function stageRegisterState(input: {
  source: StageRegisterSource;
  axisDraft: SessionSnapshot["axes"]["draft"] | null | undefined;
  affordance: ActionAffordance | null;
  validation: AiNativeValidation | null;
  validationRead: "reading" | "refused" | "read" | "none";
  draft: Pick<AiNativeDraft, "alpha_id"> | null;
  pending: boolean;
}): ActionState {
  const { source, axisDraft, affordance, validation } = input;
  if (affordance === null) return blocked(STAGE_REGISTER_NOT_OFFERED, "NOT_ENABLED");
  if (axisDraft == null || axisDraft.draft_id !== source.draft_id || axisDraft.head_revision_id !== source.revision_id || axisDraft.head_digest !== source.digest) {
    return blocked(STAGE_REGISTER_NOT_HEAD, "PRECONDITION");
  }
  if (!affordance.enabled) {
    return { enabled: false, reason: reasonText(affordance.reason_code), detail: affordance.reason_detail ?? null, kind: reasonKindOf(affordance.reason_code) };
  }
  if (input.validationRead === "reading") return blocked("reading the gate receipt", "PRECONDITION");
  if (validation === null || validation.draft_id !== source.draft_id || validation.source_digest !== source.digest) return blocked(STAGE_REGISTER_OTHER_BYTES, "PRECONDITION");
  if (input.draft === null) return blocked("reading the draft", "PRECONDITION");
  if (input.draft.alpha_id === null) return blocked(STAGE_REGISTER_NO_ALPHA, "PRECONDITION");
  if (input.pending) return blocked(STAGE_REGISTER_PENDING, "PRECONDITION");
  return { enabled: true, reason: null, detail: null, kind: null };
}

function refusalLine(error: unknown): string {
  const refusal = toAiNativeRefusal(error);
  const details = authoringDetails(error);
  const native = details?.native_code ? `${details.native_status ?? refusal.status} ${details.native_code} · ` : "";
  return `not registered · ${native}${refusal.code ? `${refusal.code} · ` : ""}${refusal.message} · nothing registered`;
}

/**
 * The inline step. `fallback` is the `Register on 03` control, drawn whenever
 * this step cannot register here.
 */
export function StageRegister({ source, fallback }: { source: StageRegisterSource; fallback: ReactNode }) {
  const workspace = useWorkspace();
  const { snapshot, actor, workspaceKey } = workspace;
  const client = useQueryClient();
  const keys = useIntentKeys();
  const affordance = snapshot ? findAffordance(snapshot.available_actions, "alpha.register_draft") : null;
  const validationId = affordance?.enabled ? affordance.target_ref : null;
  const validationQuery = useValidationRecord(actor, workspaceKey, validationId);
  const validation = validationQuery.data?.body ?? null;
  const draftQuery = useDraft(actor, workspaceKey, source.draft_id);
  const draft = draftQuery.data?.body ?? null;
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<AiNativeRegistrationReceipt | null>(null);
  const inFlight = useRef(false);
  const reasonId = useId();

  const state = stageRegisterState({
    source,
    axisDraft: snapshot?.axes.draft,
    affordance,
    validation,
    validationRead: validationId === null ? "none" : validationQuery.error ? "refused" : validationQuery.data ? "read" : "reading",
    draft,
    pending,
  });

  const register = useCallback(async () => {
    if (validation === null || inFlight.current) return;
    const intent = `stage-register:${validation.validation_id}:${validation.source_digest}`;
    inFlight.current = true;
    setPending(true);
    setRefusal(null);
    try {
      const written = await authoringApi.createRegistration({ validation_id: validation.validation_id, acknowledged_source_digest: validation.source_digest, idempotency_key: keys.keyFor(intent) });
      keys.settle(intent);
      client.setQueryData(refineKeys.registration(actor, workspaceKey, written.registration_id), heldCopy(written));
      setReceipt(written);
      setOpen(false);
      void draftQuery.refetch();
      void workspace.refetchSnapshot();
    } catch (error) {
      if (!isTransit(error)) keys.settle(intent);
      setRefusal(refusalLine(error));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, [actor, client, draftQuery, keys, validation, workspace, workspaceKey]);

  if (receipt !== null && receipt.draft_id === source.draft_id) {
    return (
      <div className="an-verify-actions" data-stage-register data-stage-registered>
        <span className="mono an-note" role="status">
          registered · {receipt.registration_id} · {registrationLine(receipt)} · replayed {receipt.replayed ? "true" : "false"} · {STAGE_REGISTERED_NEXT}
        </span>
      </div>
    );
  }

  return (
    <div className="an-verify-actions" data-stage-register>
      <span className="an-action" data-action-id="alpha.register_draft">
        <button
          type="button"
          className="an-btn accent"
          disabled={!state.enabled}
          aria-describedby={state.reason ? reasonId : undefined}
          aria-busy={pending || undefined}
          title={STAGE_REGISTER_DOES}
          onClick={() => {
            setRefusal(null);
            setOpen(true);
          }}
          data-stage-register-go
        >
          {STAGE_REGISTER_LABEL}
        </button>
        {state.reason ? (
          <span id={reasonId} className="an-reason mono" data-reason data-reason-kind={state.kind ?? undefined}>
            {STAGE_REGISTER_LABEL} · {state.reason}
          </span>
        ) : null}
        {state.detail ? (
          <details className="an-reason-detail mono" data-reason-detail>
            <summary>details</summary>
            {state.detail}
          </details>
        ) : null}
      </span>
      {state.enabled ? null : fallback}
      {refusal && !open ? (
        <span className="an-reason mono" role="alert" data-stage-register-refusal>
          {refusal}
        </span>
      ) : null}
      {open && validation ? (
        <ConfirmDialog
          label={STAGE_REGISTER_LABEL}
          title={`${STAGE_REGISTER_LABEL} · ${source.revision_id} · ${digestHead(validation.source_digest, 16)}`}
          lines={[
            `source · ${source.draft_id} · ${source.revision_id} · the plan's exact bytes`,
            `gates · ${validation.upstream_gates?.gate_receipt_id ?? validation.validation_id} · ${validation.outcome}`,
            `alpha · ${draft?.alpha_id ?? "not named"}`,
            REGISTER_RESULT,
            REGISTER_STEPS,
            "nothing is compiled, approved or run · Check plan on 04 binds the version",
            ...(refusal ? [refusal] : []),
          ]}
          confirmLabel={REGISTER_GO}
          safeLabel="Cancel"
          pending={pending}
          onConfirm={() => void register()}
          onCancel={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
