import type { EdgeManagerPublicationOutcome, EdgeManagerReadPort } from "./edge-manager-read-client";
import type { ManagerPublicationBody } from "./edge-manager-publication-contract";
import type { ManagerConsumerDelivery, ManagerProjectionSource } from "./manager-consumer";
import { adaptManagerPublication, isValidManagerFieldPolicyRef, type ManagerPublicationContext } from "./manager-publication-adapter";
import type { OrdinaryManagerDomain } from "./ordinary-manager-source";
import type { ManagerModelDocument } from "./manager-model.contract";
import type { DatasetPublication } from "./publication.contract";
import type { ExecutionReadPublicationRequest } from "./read-publication";

/**
 * S4/S6 carrier (SOURCE-DARK, default OFF): pulls the TS Manager publication through the Edge client's `publication()`,
 * reads it twice (equal `publication_revision` + `page_digest`; the volatile `observed_at_ms` is excluded from the digest),
 * maps it with the stored head (`manager-publication-adapter.ts`) and hands the pair to the existing consumer, whose
 * `prepareManagerProjection` + `persistManagerProjection` stay the only writers. Edge is pull-only: acknowledge is a no-op.
 * Any refusal throws; the previous head keeps being served. Not wired into app.module; no route.
 */
export const managerPublicationReadEnabled = (config: { FEATURE_EXECUTION_MANAGER_PUBLICATION_READ?: string }): boolean =>
  config.FEATURE_EXECUTION_MANAGER_PUBLICATION_READ === "true";

export type ManagerPublicationSourceErrorCode =
  | "MANAGER_PUBLICATION_READ_DISABLED" | "MANAGER_PUBLICATION_SOURCE_REFUSED" | "MANAGER_PUBLICATION_READ_UNSTABLE"
  | "MANAGER_PUBLICATION_SCOPE_INVALID" | "MANAGER_PUBLICATION_DOCUMENT_BOUND";
export class ManagerPublicationSourceError extends Error {
  constructor(readonly code: ManagerPublicationSourceErrorCode, readonly detail: string | null = null) { super(code); }
}
export interface ManagerPublicationSourceOptions {
  /** managerPublicationReadEnabled(config); false = construction refuses and no socket is ever opened. */
  enabled: boolean;
  context: ManagerPublicationContext;
  port: Pick<EdgeManagerReadPort, "publication">;
  repository: { document(workspace: string, environment: string, profile: string, revision: string): Promise<ManagerModelDocument | null> };
  now?: () => number;
}
export interface ManagerPublicationSourceInstallation {
  readonly source: ManagerProjectionSource;
  readonly publication: (request: ExecutionReadPublicationRequest, signal: AbortSignal) => Promise<DatasetPublication | null>;
  readonly ordinary_domain?: OrdinaryManagerDomain;
}
interface Capture { revision: string; publication: DatasetPublication; deadline: number }

const publicationDomains = new WeakMap<
  ManagerProjectionSource,
  { publication: ManagerPublicationSourceInstallation["publication"]; domain: OrdinaryManagerDomain }
>();

/** Runtime composition can verify an S7 Manager publication factory's paired source/publication ordinary domain. */
export function managerPublicationOrdinaryDomain(
  source: ManagerProjectionSource,
  publication: (request: ExecutionReadPublicationRequest, signal: AbortSignal) => Promise<unknown | null>,
): OrdinaryManagerDomain | null {
  const registered = publicationDomains.get(source);
  return registered?.publication === publication ? registered.domain : null;
}

async function fetchDocument(port: Pick<EdgeManagerReadPort, "publication">): Promise<Extract<EdgeManagerPublicationOutcome, { kind: "AVAILABLE" }>> {
  const outcome = await port.publication();
  if (outcome.kind !== "AVAILABLE") {
    throw new ManagerPublicationSourceError("MANAGER_PUBLICATION_SOURCE_REFUSED", outcome.kind === "EDGE_PROBLEM" ? outcome.code : outcome.kind === "EDGE_UNAVAILABLE" ? outcome.reason_code :
      outcome.kind === "EDGE_REFUSED" ? outcome.code : outcome.reason);
  }
  return outcome;
}
const sameRead = (a: ManagerPublicationBody, b: ManagerPublicationBody) =>
  a.page.publication_revision === b.page.publication_revision && a.page.page_digest === b.page.page_digest &&
  a.page.document_digest === b.page.document_digest;

export function createManagerPublicationSource(options: ManagerPublicationSourceOptions): ManagerPublicationSourceInstallation {
  if (options.enabled !== true) throw new ManagerPublicationSourceError("MANAGER_PUBLICATION_READ_DISABLED");
  const { context, port, repository } = options, scope = context.scope, now = options.now ?? Date.now;
  if (context.field_policy_ref !== undefined && !isValidManagerFieldPolicyRef(context.field_policy_ref, context.seals.field_policy_sha256)) {
    throw new ManagerPublicationSourceError("MANAGER_PUBLICATION_SCOPE_INVALID");
  }
  const ordinaryDomain: OrdinaryManagerDomain | undefined = context.field_policy_ref === undefined
    ? undefined
    : Object.freeze({
      environment: scope.environment,
      domain: Object.freeze({
        profile_id: scope.profile_id,
        catalogue_sha256: context.seals.catalogue_sha256,
        profile_sha256: context.seals.profile_sha256,
        field_policy_sha256: context.seals.field_policy_sha256,
      }),
      field_policy_ref: context.field_policy_ref,
    });
  let capture: Capture | null = null;
  const sameScope = (s: { workspace_id: string; environment: string; profile_id: string }) =>
    s.workspace_id === scope.workspace_id && s.environment === scope.environment && s.profile_id === scope.profile_id;
  const source: ManagerProjectionSource = Object.freeze<ManagerProjectionSource>({
    async read(input) {
      if (!sameScope(input.scope)) throw new ManagerPublicationSourceError("MANAGER_PUBLICATION_SCOPE_INVALID");
      if (input.signal.aborted) throw new ManagerPublicationSourceError("MANAGER_PUBLICATION_SOURCE_REFUSED", "ABORTED");
      const first = await fetchDocument(port), second = await fetchDocument(port);
      if (!sameRead(first.data, second.data)) throw new ManagerPublicationSourceError("MANAGER_PUBLICATION_READ_UNSTABLE");
      const wire = second.data, head = input.head;
      const stored = head !== null && head.revision === wire.page.publication_revision
        ? await repository.document(scope.workspace_id, scope.environment, scope.profile_id, head.revision) : null;
      const at = now();
      const adapted = adaptManagerPublication(wire, context, head, at, stored);
      if (Buffer.byteLength(JSON.stringify(adapted.document)) > input.maximum_bytes ||
        adapted.document.members.length + adapted.document.facts.length > input.maximum_rows)
        throw new ManagerPublicationSourceError("MANAGER_PUBLICATION_DOCUMENT_BOUND");
      capture = { revision: adapted.document.revision, publication: adapted.publication, deadline: adapted.publication.expires_at_ms };
      const delivery: ManagerConsumerDelivery = { document: adapted.document, publication: adapted.publication };
      return delivery;
    },
    async recheck(input) {
      if (!sameScope(input.scope)) throw new ManagerPublicationSourceError("MANAGER_PUBLICATION_SCOPE_INVALID");
      const third = await fetchDocument(port);
      if (third.data.page.publication_revision !== input.document.revision) throw new ManagerPublicationSourceError("MANAGER_PUBLICATION_READ_UNSTABLE");
      return {};
    },
    async acknowledge() { /* Edge is pull-only: nothing to acknowledge. */ },
  });
  const publication = async (request: ExecutionReadPublicationRequest): Promise<DatasetPublication | null> => {
    const c = capture;
    if (!c || !sameScope(request) || request.binding.dataset_id !== "alpha_fleet_overview" ||
      request.binding.source_revision !== c.revision || now() >= c.deadline) return null;
    return structuredClone(c.publication);
  };
  if (ordinaryDomain !== undefined) {
    publicationDomains.set(source, { publication, domain: ordinaryDomain });
  }
  return Object.freeze({
    source,
    publication,
    ...(ordinaryDomain === undefined ? {} : { ordinary_domain: ordinaryDomain }),
  });
}
