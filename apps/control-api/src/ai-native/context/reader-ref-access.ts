/**
 * S9-F12 (BR-29, F5-29, Q-10): the reader-backed `AI_NATIVE_REF_ACCESS`.
 *
 * A RUN or ALPHA ref is admitted only when the actor is a member of the
 * workspace (re-checked on every call) and the ref resolves through the same
 * in-process, scope-only readers the agent tools use: a RUN through the
 * `research.read_evidence` reader (`AI_NATIVE_EVIDENCE_READER`) or, when the
 * Hub does not answer it, through the Run Library reader with `ids`
 * (`research.list_runs`); an ALPHA through this workspace's own AI Native
 * registration of it (S12-P19, F20), the Run Library reader with an `alpha`
 * filter, or the alpha registry reader (`AI_NATIVE_ALPHA_READER`; S12-P30, BR-20),
 * cheapest first; a DRAFT through the drafts store, the read the drafts
 * service answers with (S12-P17, DX-369 a). Unknown, unreadable, another
 * workspace's, or not confirmable → denied, and every caller keeps its existing neutral answer
 * (404 `AI_NATIVE_NOT_READABLE` on a read, 422 `PROFILE_REF_NOT_RESOLVABLE`
 * on a record write, a `DENIED` component on a pin). Other ref kinds are not
 * judged here and keep the S8 behaviour (admitted as opaque refs).
 * A3-W2C (B3): `versionAlphas` answers the alpha the registry pairs an
 * ALPHA_VERSION with (the registered-version read, by version id), which a pin
 * then carries; it does not judge the version itself.
 *
 * The module binds it only while `FEATURE_AI_NATIVE_READOUT` is on
 * (`refAccessFor`); off, `AdmitAllRefAccess` stays bound, so a flag-off
 * deployment behaves byte for byte as S8 (DX-271).
 *
 * What it never does: hold or fabricate a PortalUser (a reader that needs one
 * re-reads it per call), tell a denied ref from a missing one, read another workspace,
 * write, retry, start a timer or an executor, or cache across calls.
 */

import { Inject, Injectable, Optional } from "@nestjs/common";

import type { ControlApiConfig } from "../../config";
import { WorkspacesRepository } from "../../repos/workspaces";
import { canAccessResolvedResearchWorkspace } from "../../research/workspace-access";
import { AiNativeClock } from "../clock";
import { AI_NATIVE_AUTHORING_STORE, type AiNativeAuthoringStore } from "../authoring/authoring.store";
import { AI_NATIVE_DRAFTS_STORE, type AiNativeDraftsStore } from "../drafts/drafts.store";
import type { AiNativeContextRef } from "../session.contract";
import { AI_NATIVE_EVIDENCE_READER, type AiNativeEvidenceReader } from "./evidence-reader";
import { refKey } from "./manifest";
import { AI_NATIVE_ALPHA_READER, type AiNativeAlphaReader } from "./readers/alpha";
import { AI_NATIVE_REGISTERED_SOURCE_READER, type AiNativeRegisteredSourceReader } from "./readers/alpha-source"; // A3-W2C (B3)
import { AiNativeReadError } from "./readers/receipt";
import { AI_NATIVE_RUN_LIBRARY_READER, type AiNativeRunLibraryReader, type RunLibraryFilters } from "./readers/run-library";
import { AdmitAllRefAccess, type AiNativeRefAccess } from "./ref-access";

/** The ref kinds a reader can confirm; every other kind is passed through unjudged. */
export const READER_JUDGED_REF_KINDS: ReadonlySet<AiNativeContextRef["ref_kind"]> = new Set(["RUN", "ALPHA", "DRAFT"]);

/** At most this many reads at once per call (pins are ≤ 32, record refs ≤ 18). */
const READ_CONCURRENCY = 4;

type Scope = { actorUserId: string; workspaceId: string };

@Injectable()
export class ReaderRefAccess implements AiNativeRefAccess {
  constructor(
    @Inject(WorkspacesRepository) private readonly workspaces: Pick<WorkspacesRepository, "isMember"> & Partial<Pick<WorkspacesRepository, "canAccessResearchWorkspace">>,
    @Inject(AiNativeClock) private readonly clock: AiNativeClock,
    @Optional() @Inject(AI_NATIVE_EVIDENCE_READER) private readonly evidence: Pick<AiNativeEvidenceReader, "read"> | null = null,
    @Optional() @Inject(AI_NATIVE_RUN_LIBRARY_READER) private readonly library: Pick<AiNativeRunLibraryReader, "read"> | null = null,
    @Optional() @Inject(AI_NATIVE_ALPHA_READER) private readonly alphas: Pick<AiNativeAlphaReader, "read"> | null = null,
    /* S12-P17 (F19, DX-369 a): the DRAFT judge; absent → a DRAFT ref stays admitted as an opaque ref. */
    @Optional() @Inject(AI_NATIVE_DRAFTS_STORE) private readonly drafts: Pick<AiNativeDraftsStore, "withActor"> | null = null,
    /* S12-P19 (F20, DX-388): the alpha a workspace registered itself, before its first run. */
    @Optional() @Inject(AI_NATIVE_AUTHORING_STORE) private readonly authoring: Pick<AiNativeAuthoringStore, "withActor"> | null = null,
    /* A3-W2C (B3): the registered-version read (`research.read_alpha_source`'s reader); absent → no version pin gets an alpha. */
    @Optional() @Inject(AI_NATIVE_REGISTERED_SOURCE_READER) private readonly versions: Pick<AiNativeRegisteredSourceReader, "kind" | "read"> | null = null,
  ) {}

  /**
   * A3-W2C (B3): the registry's version → alpha pairing, one exact read per version (`registeredSource`, by version id
   * in this workspace; with a claimed alpha a version of another alpha is not readable). A FIXTURE reader names no
   * registered version, so it confirms none. Membership is re-checked first; nothing is cached.
   */
  async versionAlphas(input: { actorUserId: string; workspaceId: string; versions: readonly { alpha_version_id: string; alpha_id: string | null }[] }) {
    const alphas = new Map<string, string>();
    if (input.versions.length === 0 || !this.versions || this.versions.kind !== "REAL") return { alphas, unavailable: false };
    const scope: Scope = { actorUserId: input.actorUserId, workspaceId: input.workspaceId };
    if (!(await canAccessResolvedResearchWorkspace(this.workspaces, scope.workspaceId, scope.actorUserId, "READ"))) return { alphas, unavailable: false };
    let unavailable = false;
    for (let start = 0; start < input.versions.length; start += READ_CONCURRENCY) {
      await Promise.all(input.versions.slice(start, start + READ_CONCURRENCY).map(async (version) => {
        try {
          const read = await this.versions!.read({ ...scope, nowUtcMs: this.clock.now(), alphaId: version.alpha_id, alphaVersionId: version.alpha_version_id });
          if (read.alpha_id !== null && read.alpha_version_id === version.alpha_version_id && (version.alpha_id === null || read.alpha_id === version.alpha_id)) {
            alphas.set(version.alpha_version_id, read.alpha_id);
          }
        } catch (error) {
          if (!(error instanceof AiNativeReadError && error.reason === "NOT_READABLE")) unavailable = true;
        }
      }));
    }
    return { alphas, unavailable };
  }

  async deniedRefs(input: { actorUserId: string; workspaceId: string; refs: readonly AiNativeContextRef[] }): Promise<ReadonlySet<string>> {
    const judged = [...new Map(input.refs.filter((ref) => READER_JUDGED_REF_KINDS.has(ref.ref_kind)).map((ref) => [refKey(ref), ref])).values()];
    if (judged.length === 0) return new Set<string>();
    const scope: Scope = { actorUserId: input.actorUserId, workspaceId: input.workspaceId };
    // A revoked member resolves nothing (DX-68), whatever the kind.
    if (!(await canAccessResolvedResearchWorkspace(this.workspaces, scope.workspaceId, scope.actorUserId, "READ"))) return new Set(input.refs.map(refKey));
    const denied = new Set<string>();
    for (let start = 0; start < judged.length; start += READ_CONCURRENCY) {
      const slice = judged.slice(start, start + READ_CONCURRENCY);
      const readable = await Promise.all(slice.map((ref) => (ref.ref_kind === "RUN" ? this.runReadable(scope, ref.ref)
        : ref.ref_kind === "DRAFT" ? this.draftReadable(scope, ref.ref) : this.alphaReadable(scope, ref.ref))));
      slice.forEach((ref, index) => { if (!readable[index]) denied.add(refKey(ref)); });
    }
    return denied;
  }

  /** The Hub read of `research.read_evidence`; otherwise a Run Library row with this id. */
  private async runReadable(scope: Scope, runId: string): Promise<boolean> {
    if (this.evidence) {
      try {
        const read = await this.evidence.read({ ...scope, runId });
        if (read.hub.run_id === runId) return true;
      } catch {
        // NOT_READABLE or UNAVAILABLE: the Run Library is asked under the same scope; nothing is told apart.
      }
    }
    return this.listed(scope, { ids: [runId], limit: 1 }, (item) => item.run_id === runId);
  }

  /**
   * S12-P30: any one of three confirms the alpha, so the order changes no answer, only the cost: one indexed row, then one Run Library row,
   * and the registry page (a person read, up to 200 rows) only for what neither knows. A ref is judged per pin, and `research.read_alpha`
   * judges before it reads, so with the registry first one call read it twice and 32 pins 32 times. Membership was re-checked by `deniedRefs`.
   */
  private async alphaReadable(scope: Scope, alphaId: string): Promise<boolean> {
    // The upstream applies the alpha filter; any row of the page is a run of this alpha in this workspace.
    if (await this.registeredHere(scope, alphaId) || await this.listed(scope, { alpha: [alphaId], limit: 1 }, () => true)) return true;
    if (!this.alphas) return false;
    try {
      const read = await this.alphas.read({ ...scope, alphaId, nowUtcMs: this.clock.now(), existenceOnly: true });
      return read.data.registry?.entries.some((entry) => entry.alpha_id === alphaId) ?? false;
    } catch {
      return false;
    }
  }

  /** This workspace's own registration of the alpha (F20): the registry may not have been read (BR-20) and a new alpha has no run. */
  private async registeredHere(scope: Scope, alphaId: string): Promise<boolean> {
    if (!this.authoring) return false;
    try {
      return await this.authoring.withActor(scope, "read", (tx) => tx.registrationOfAlpha(scope.workspaceId, alphaId)) !== null;
    } catch {
      return false;
    }
  }

  /** A draft of this workspace; a read that fails is not a confirmation. */
  private async draftReadable(scope: Scope, draftId: string): Promise<boolean> {
    if (!this.drafts) return true;
    try {
      const draft = await this.drafts.withActor(scope, "read", (tx) => tx.getDraft(draftId));
      return draft?.workspace_id === scope.workspaceId;
    } catch {
      return false;
    }
  }

  private async listed(scope: Scope, filters: RunLibraryFilters, match: (item: { run_id?: unknown }) => boolean): Promise<boolean> {
    if (!this.library) return false;
    try {
      const read = await this.library.read({ ...scope, nowUtcMs: this.clock.now(), filters });
      const items = (read.data as { items?: Array<{ run_id?: unknown }> } | null)?.items ?? [];
      return items.some(match);
    } catch {
      return false;
    }
  }
}

/**
 * S9-F12 (Q-10, DX-271): the `AI_NATIVE_REF_ACCESS` binding. The reader-backed
 * resolver while `FEATURE_AI_NATIVE_READOUT` (with `FEATURE_AI_NATIVE`) is on;
 * otherwise the S8 `AdmitAllRefAccess`.
 */
export function refAccessFor(config: Pick<ControlApiConfig, "FEATURE_AI_NATIVE" | "FEATURE_AI_NATIVE_READOUT">, readers: AiNativeRefAccess): AiNativeRefAccess {
  return config.FEATURE_AI_NATIVE === "true" && config.FEATURE_AI_NATIVE_READOUT === "true" ? readers : new AdmitAllRefAccess();
}
