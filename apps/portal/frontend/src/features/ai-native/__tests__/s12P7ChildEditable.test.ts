/**
 * S12-P7 (DX-334) · an unedited child of a registered version stays editable.
 *
 * The registration of a draft head is looked up by digest, so a child created
 * from a registered version reads `registration.state DRAFT` under its
 * parent's version until its bytes change. The server locks a head only for
 * the draft that registered it (DX-118); the child must stay editable on 02
 * and checkable on 03, or the next version can never be written. Found by the
 * real lane (QE-J08).
 */
import { describe, expect, it } from "vitest";

import { draftPickHead, lockedByRegistration, pathAView, previewFacts, registeredDraftOf } from "../state/drafts";
import { receiptOfDraft, refineView } from "../state/refine";
import { DFT, draftDoc, idBody, r3Registration, revisionHeader } from "./fixtures";

const AV = "av_qe_j08_1_0_0";
const registered = { state: "DRAFT" as const, alpha_version_id: AV, registration_id: "reg_aaaaaaaaaaaaaaaaaaaa" };
const source = draftDoc(revisionHeader(), { registration: registered });
const child = draftDoc(revisionHeader(), { registration: registered, origin: { kind: "REGISTERED_VERSION", alpha_version_id: AV } });
const childOfOther = draftDoc(revisionHeader(), { registration: registered, origin: { kind: "REGISTERED_VERSION", alpha_version_id: "av_other_1_0_0" } });

function view(draft: typeof source) {
  return pathAView({ axes: null, mode: "BUILD", draft, proposal: null, previews: previewFacts(null), previewDocs: new Map(), interactionPending: false,
    applying: false, applyAffordance: null, previewAffordance: null, marketPinned: false });
}

describe("S12-P7 · registered bytes lock the registering draft, not its unedited child", () => {
  it("lockedByRegistration: the registering draft is locked; the child of that very version is not; a child of another version is", () => {
    expect(lockedByRegistration(source.registration, source.origin)).toBe(true);
    expect(lockedByRegistration(child.registration, child.origin)).toBe(false);
    expect(lockedByRegistration(childOfOther.registration, childOfOther.origin)).toBe(true);
    expect(lockedByRegistration({ state: "NOT_REGISTERED", alpha_version_id: null }, child.origin)).toBe(false);
  });

  it("02 Path A: the child's editor is not read-only", () => {
    expect(view(source).registered).toBe(true);
    expect(view(child).registered).toBe(false);
  });

  it("03: the child is a candidate to check, not the registered card", () => {
    const facts = { entryRevisionId: null, validation: null, axis: null, checking: false, registration: null };
    expect(refineView({ ...facts, draft: source })).toBe("registered");
    expect(refineView({ ...facts, draft: child })).not.toBe("registered");
  });
});

// S12-P9 (DX-337, code review #1 / #7)
describe("S12-P9 · the parent's registration receipt never stands for its unedited child", () => {
  const CHILD = `dft_${idBody(77)}`;
  const childDraft = draftDoc(revisionHeader(), { draft_id: CHILD, registration: registered, origin: { kind: "REGISTERED_VERSION", alpha_version_id: AV } });
  /* The head's registration is read by digest, so the receipt the child can read is the parent's: same bytes, the parent's draft id. */
  const parentReceipt = r3Registration({ draft_id: DFT, alpha_version_id: AV, source_digest: childDraft.head.source_digest });

  it("receiptOfDraft keeps a receipt only for the draft that registered it", () => {
    expect(receiptOfDraft(parentReceipt, source)).toBe(parentReceipt);
    expect(receiptOfDraft(parentReceipt, childDraft)).toBeNull();
    expect(receiptOfDraft(parentReceipt, null)).toBeNull();
    expect(receiptOfDraft(null, source)).toBeNull();
  });

  it("03: the child stays a candidate once the parent's receipt is read", () => {
    const facts = { entryRevisionId: null, validation: null, axis: null, checking: false };
    expect(refineView({ ...facts, draft: childDraft, registration: parentReceipt })).toBe("clean");
    expect(refineView({ ...facts, draft: source, registration: parentReceipt })).toBe("registered");
  });

  it("the picker row of the unedited child says workspace draft, not read-only", () => {
    expect(draftPickHead(childDraft)).toMatch(/· workspace draft$/);
    expect(draftPickHead(source)).toMatch(/· registered DRAFT · read-only$/);
  });
});
// end S12-P9

// S12-P9 (DX-338, recheck code review HIGH-1 / MEDIUM-2)
describe("S12-P9 · the server's `registration.locked` decides the lock; origin is only the fallback for an older producer", () => {
  const PARENT = { kind: "PARENT_REVISION" as const, parent_revision_id: "dr_aaaaaaaaaaaaaaaaaaaa" };
  const branchChild = draftDoc(revisionHeader(), { draft_id: `dft_${idBody(78)}`, registration: { ...registered, locked: false }, origin: PARENT });
  const registering = draftDoc(revisionHeader(), { registration: { ...registered, locked: true } });

  it("a Branch-to-edit child (PARENT_REVISION) with the registered bytes is editable; the registering draft is locked whatever its origin", () => {
    expect(lockedByRegistration(branchChild.registration, branchChild.origin)).toBe(false);
    expect(lockedByRegistration(registering.registration, registering.origin)).toBe(true);
    expect(lockedByRegistration({ ...registered, locked: true }, { kind: "REGISTERED_VERSION", alpha_version_id: AV })).toBe(true);
    expect(lockedByRegistration({ state: "NOT_REGISTERED", alpha_version_id: null, locked: false }, PARENT)).toBe(false);
    expect(view(branchChild).registered).toBe(false);
  });

  it("03 checks the child, the picker says editable, 02 offers no probe / verify on the parent's registration", () => {
    const facts = { entryRevisionId: null, validation: null, axis: null, checking: false, registration: null };
    expect(refineView({ ...facts, draft: branchChild })).toBe("clean");
    expect(draftPickHead(branchChild)).toMatch(/· workspace draft$/);
    expect(registeredDraftOf(branchChild)).toBeNull();
    expect(registeredDraftOf(registering)).toBe(registering);
    expect(registeredDraftOf(null)).toBeNull();
  });
});
// end S12-P9 (DX-338)
