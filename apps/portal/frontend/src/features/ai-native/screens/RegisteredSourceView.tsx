/**
 * A3 U-R3 (BR-11, A3 §5.4) — the registered bytes of one version in the
 * read-only editor, for screens 02 and 03, also for a version registered
 * outside AI Native (Alpha Import). Opening it creates nothing: the bytes
 * are read through `aiNativeRegisteredSourceGetV1`; `Branch to edit` is the
 * user's click and creates a child draft (`drafts.create` origin
 * REGISTERED_VERSION), the registered bytes never change.
 *
 * States are kept apart: reading… · not readable (the neutral refusal) ·
 * NOT_PUBLISHED / REFUSED with the server's reason and the version's digest
 * (no text) · the text with its digest, size, retention and provenance.
 */

import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import { useRegisteredSource } from "../state/drafts";
import { shortDigest, SourceEditor } from "./SourceEditor";

const ABSENT_WORDS: Record<string, string> = {
  SOURCE_NOT_STORED: "no stored bytes for this version (built-in kernel or a pre-import registration)",
  SOURCE_RETENTION_GONE: "the stored bytes of this version are gone",
  SOURCE_DIGEST_MISMATCH: "the stored bytes do not match the version's digest; not shown",
  SOURCE_TOO_LARGE: "the stored bytes exceed the read bound",
  SOURCE_NOT_UTF8: "the stored bytes are not UTF-8 text",
};

export interface RegisteredSourceViewProps {
  actor: string;
  workspace: string;
  alphaId: string;
  alphaVersionId: string;
  /** `drafts.create` origin REGISTERED_VERSION of this version; absent = not offered here. */
  onBranch?: () => void;
  branchBlockedReason?: string | null;
  onClose: () => void;
}

export function RegisteredSourceView({ actor, workspace, alphaId, alphaVersionId, onBranch, branchBlockedReason, onClose }: RegisteredSourceViewProps) {
  const query = useRegisteredSource(actor, workspace, { alphaId, alphaVersionId });
  const body = query.data?.body ?? null;
  return (
    <section className="an-registered-source" aria-label={`Registered source of ${alphaVersionId}`} data-registered-source={alphaVersionId}>
      <div className="an-lbl">
        <span className="mono">{`${alphaId} · ${alphaVersionId}`}</span>
        <span className="mono an-note"> · registered · read-only</span>
        <button type="button" className="an-btn quiet" onClick={onClose}>Close</button>
      </div>
      {query.error ? (
        <span className="mono an-reason" role="alert" data-registered-source-state="NOT_READABLE">
          {`source not read · ${toAiNativeRefusal(query.error).message}`}
        </span>
      ) : body === null ? (
        <span className="mono an-note" data-registered-source-state="LOADING">reading the registered source…</span>
      ) : body.state === "AVAILABLE" ? (
        <>
          <span className="mono an-note" data-registered-source-state="AVAILABLE">
            {`${shortDigest(body.source_digest)} · ${body.byte_length} bytes · ${body.line_count} lines · ${body.origin === "ALPHA_IMPORT" ? "Alpha Import" : body.origin} · ${body.lifecycle_state} · retained with the version`}
          </span>
          <SourceEditor
            revision={{ revision_id: body.alpha_version_id, source_text: body.source_text, source_digest: body.source_digest }}
            mode="READ_ONLY"
            onBranch={onBranch}
            branchBlockedReason={branchBlockedReason ?? null}
            label={`Source of ${body.alpha_version_id}`}
          />
        </>
      ) : (
        <span className="mono an-absent" data-registered-source-state={body.state} data-reason={body.reason_code}>
          {`${body.state === "NOT_PUBLISHED" ? "not published" : "refused"} · ${ABSENT_WORDS[body.reason_code] ?? body.reason_code} · ${body.reason_code} · version digest ${shortDigest(body.code_digest)}`}
        </span>
      )}
    </section>
  );
}
