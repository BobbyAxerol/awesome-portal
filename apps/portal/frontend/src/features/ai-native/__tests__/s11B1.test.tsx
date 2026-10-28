/**
 * S11-B1 · the drafts / authoring closeout on 02 and 03, pure parts and
 * clients: the declared version word (BR-59), the pins a preview carries from
 * the contract read and the `Update chart` reason when a declared range has
 * no value (BR-60), Inputs with provenance, the gate → line span map located
 * by the AI Native parse (F7-18), the latest validation bound to the head
 * digest (BR-61), and the three new reads' URLs.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { authoringApi } from "../api/authoringClient";
import { draftsApi } from "../api/draftsClient";
import { belongsToScope } from "../api/queryKeys";
import { findAffordance } from "../api/actionDispatcher"; // S12-P4A
import {
  coldEntryOf,
  contractInputRows,
  contractOf,
  declarationText,
  declaredVersionText,
  draftKeys,
  pathAView,
  previewFacts,
  previewPinsPlan,
  VERSION_NOT_READ,
} from "../state/drafts";
import { gateSpan, latestKeys, latestRecordOf, problemRows, SPAN_LOCATED_BY } from "../state/refine";
import { DFT, DR, json, pathAFixture, PV, r3Validation, revisionHeader, S4_SOURCE_BASE, S4_SOURCE_CANDIDATE, sha } from "./fixtures";
import { coldEntryDoc, contractDoc, GATE, latestDoc, NOTIONAL, rangeParameter, s4Parameters, userSelected } from "./s11B1Fixtures";

const API = "/api/v1/quantbt/ai-native";
const CARRIED = { fast: 12, slow: 48, gate: { decimal: "0.006" }, notional: 1000 };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("S11-B1 · BR-59 the declared version word", () => {
  it("prints the header's label as declared, never as a registered version, and says why there is none", () => {
    expect(declaredVersionText(revisionHeader({ version_label: "1.0.0", contract_parse: { state: "PARSED", reason_code: null } }))).toBe("declared 1.0.0");
    expect(declaredVersionText(revisionHeader({ version_label: null, contract_parse: { state: "NO_CONTRACT", reason_code: "CONTRACT_NOT_DECLARED" } }))).toBe("no ALPHA_CONTRACT · version not declared");
    expect(declaredVersionText(revisionHeader({ version_label: null, contract_parse: { state: "PARSE_FAILED", reason_code: "CONTRACT_NOT_LITERAL" } }))).toBe("contract not parsed · CONTRACT_NOT_LITERAL");
    expect(declaredVersionText(revisionHeader({ version_label: null, contract_parse: { state: "PARSED", reason_code: null } }))).toBe("version not declared");
    expect(declaredVersionText(revisionHeader({ version_label: null, contract_parse: { state: "NOT_PARSED", reason_code: "CONTRACT_NOT_PARSED" } }))).toBe(VERSION_NOT_READ);
    /* A header from before the field (an S4 server) reads "not read", never a guess from the source text. */
    expect(declaredVersionText(revisionHeader())).toBe(VERSION_NOT_READ);
    expect(declaredVersionText(null)).toBe(VERSION_NOT_READ);
    expect(declaredVersionText(revisionHeader({ version_label: "1.0.0", contract_parse: { state: "PARSED", reason_code: null } }))).not.toMatch(/^av_/);
  });
});

describe("S11-B1 · BR-60 pins from the contract read", () => {
  it("never sends `{}` for a declared range: a name with no fixed value, no user selection and no carried pin blocks with its reason", () => {
    const contract = contractDoc([...s4Parameters(), rangeParameter("vol_len", 24, 80, { suggested: { value: 24, preview_id: PV(1) } })]);
    const plan = previewPinsPlan(contract, CARRIED);
    expect(plan.pins).toBeNull();
    expect(plan.missing).toEqual(["vol_len"]);
    expect(plan.reason).toBe("pins required · vol_len · no value selected · a range gets no invented default");
    /* The agent's suggestion is never sent as the user's. */
    expect(previewPinsPlan(contract, {}).missing).toEqual(["fast", "slow", "gate", "vol_len"]);
  });

  it("sends the fixed value, then the user's selection on these bytes, then the pin the chart carries", () => {
    const contract = contractDoc([rangeParameter("fast", 5, 20, { user_selected: userSelected(9) }), rangeParameter("slow", 30, 120), GATE, NOTIONAL]);
    const plan = previewPinsPlan(contract, { ...CARRIED, notional: 5 });
    expect(plan.pins).toEqual({ fast: 9, slow: 48, gate: { decimal: "0.006" }, notional: 1000 });
    expect(plan.sources).toEqual({ fast: "USER_SELECTED", slow: "CARRIED", gate: "CARRIED", notional: "FIXED" });
    expect(plan.reason).toBeNull();
    /* A carried key the contract does not declare is not sent. */
    expect(previewPinsPlan(contractDoc(s4Parameters()), { ...CARRIED, extra: 3 }).pins).toEqual(CARRIED);
  });

  it("leaves the loader the authority when the contract is not read, not parsed or not valid", () => {
    expect(previewPinsPlan(null, CARRIED).pins).toEqual(CARRIED);
    expect(previewPinsPlan(null, null).pins).toEqual({});
    expect(previewPinsPlan(contractDoc([], { parse: { state: "NO_CONTRACT", reason_code: "CONTRACT_NOT_DECLARED", message: "x", line: null }, declaration: null }), CARRIED).pins).toEqual(CARRIED);
    expect(contractOf({ schema_version: "ai_native.session_list_page.v1" })).toBeNull();
    expect(contractOf(contractDoc([]))).not.toBeNull();
    expect(coldEntryOf({ items: [] })).toBeNull();
    expect(coldEntryOf(coldEntryDoc())).not.toBeNull();
  });

  it("disables Update chart with the pins reason (title kept), and only while nothing is running", () => {
    const applied = pathAFixture("applied");
    const facts = previewFacts({ ...applied.list, current_preview_id: null });
    const input = {
      axes: applied.snapshot.axes,
      mode: "BUILD",
      draft: applied.draft,
      proposal: applied.proposal,
      previews: facts,
      previewDocs: new Map(),
      interactionPending: false,
      applying: false,
      applyAffordance: null,
      previewAffordance: findAffordance(applied.snapshot.available_actions, "preview.request"), // S12-P4A: an absent preview.request is not enabled
      marketPinned: true,
    };
    const reason = "pins required · vol_len · no value selected · a range gets no invented default";
    expect(pathAView({ ...input, pinsBlocked: reason }).update).toEqual({ enabled: false, reason, title: reason });
    expect(pathAView({ ...input, pinsBlocked: null }).update.enabled).toBe(true);
  });

  it("draws Inputs with fixed / default / user / agent kept apart, only for the contract of these exact bytes", () => {
    const contract = contractDoc([rangeParameter("fast", 5, 20, { user_selected: userSelected(9, 2), suggested: { value: 12, preview_id: PV(1) }, span: { start_line: 4, end_line: 6 } }), NOTIONAL, GATE]);
    const rows = contractInputRows(contract, sha(S4_SOURCE_CANDIDATE));
    expect(rows).toEqual([
      { name: "fast", declaration: "int_range 5–20 step 1", provenance: ["default · not declared", `user 9 · ${PV(2)}`, `agent 12 · ${PV(1)}`], span: "lines 4–6" },
      { name: "notional", declaration: "fixed 1000", provenance: ["fixed · declared", "user · not selected", "agent · no suggestion"], span: "line 1" },
      { name: "gate", declaration: "float_range 0.001–0.02 step 0.001", provenance: ["default · not declared", "user · not selected", "agent · no suggestion"], span: "line 1" },
    ]);
    expect(contractInputRows(contract, sha(S4_SOURCE_BASE))).toBeNull();
    expect(declarationText({ kind: "categorical", values: ["fast", 2, { decimal: "0.5" }, null] })).toBe("categorical fast | 2 | 0.5 | None");
  });
});

describe("S11-B1 · F7-18 gate spans and BR-61 the latest validation", () => {
  it("maps gates 1, 2, 4, 5, 6 to the contract parts the AI Native parse located; 3 and 7 name none", () => {
    const contract = contractDoc(s4Parameters(), {
      spans: {
        contract: { start_line: 1, end_line: 9 },
        keys: { parameter_space: { start_line: 3, end_line: 5 }, determinism: { start_line: 6, end_line: 6 }, required_columns: { start_line: 7, end_line: 7 } },
        entrypoint: { start_line: 11, end_line: 14 },
        located_by: "AI_NATIVE_PARSE",
      },
    });
    const digest = sha(S4_SOURCE_CANDIDATE);
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => gateSpan(contract, digest, n))).toEqual([
      { start_line: 1, end_line: 9 },
      { start_line: 11, end_line: 14 },
      null,
      { start_line: 3, end_line: 5 },
      { start_line: 6, end_line: 6 },
      { start_line: 7, end_line: 7 },
      null,
    ]);
    expect(gateSpan(contract, sha(S4_SOURCE_BASE), 1)).toBeNull();
  });

  it("prints the lines of a FAIL gate with who located them, and nothing when the contract is of other bytes", () => {
    const validation = r3Validation("FAIL");
    const rows = problemRows({ view: "problems", validation, dr: DR(2), refusals: [], failDetail: null, contract: contractDoc(s4Parameters()) });
    const gate = rows.find((row) => row.key === "gate-2");
    expect(gate?.text).toMatch(/· lines 3–7$/);
    expect(gate?.title).toContain(SPAN_LOCATED_BY);
    expect(gate?.span).toEqual({ start_line: 3, end_line: 7 });
    const other = problemRows({ view: "problems", validation, dr: DR(2), refusals: [], failDetail: null, contract: contractDoc(s4Parameters(), {}, S4_SOURCE_BASE) });
    expect(other.find((row) => row.key === "gate-2")?.text).not.toMatch(/lines/);
    expect(problemRows({ view: "problems", validation, dr: DR(2), refusals: [], failDetail: null }).find((row) => row.key === "gate-2")?.span).toBeUndefined();
  });

  it("keeps a FAIL record of the head bytes after a reload and never shows a record of older bytes as this source's", () => {
    const head = revisionHeader({ revision_id: DR(2), seq: 2, kind: "APPLY", parent_revision_id: DR(1) }, S4_SOURCE_CANDIDATE);
    const draft = { ...pathAFixture("applied").draft, head };
    const fail = r3Validation("FAIL");
    expect(latestRecordOf(latestDoc(fail), draft)).toEqual(fail);
    expect(latestRecordOf(latestDoc(r3Validation("PASS", { expired: true })), draft)?.expired).toBe(true);
    /* A record on other bytes, another revision, another draft or another shape is "not held". */
    expect(latestRecordOf(latestDoc({ ...fail, source_digest: sha(S4_SOURCE_BASE) }), draft)).toBeNull();
    expect(latestRecordOf(latestDoc(fail, { revision_id: DR(1) }), draft)).toBeNull();
    expect(latestRecordOf(latestDoc(fail, { draft_id: "dft_otherdraftaaaaaaaaa" }), draft)).toBeNull();
    expect(latestRecordOf({ items: [] }, draft)).toBeNull();
    expect(latestRecordOf(latestDoc(null, { axis: "STALE", other_bytes: { validation_id: fail.validation_id, revision_id: DR(1), source_digest: sha(S4_SOURCE_BASE), outcome: "FAIL", created_at_utc_ms: 1 } }), draft)).toBeNull();
  });
});

describe("S11-B1 · reads and keys", () => {
  it("reads the contract, the cold entry and the latest validation on their routes, with the ETag", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        urls.push(`${init?.method ?? "GET"} ${url} ${(init?.headers as Record<string, string> | undefined)?.["If-None-Match"] ?? "-"}`);
        return json(200, {}, { ETag: '"e1"' });
      }),
    );
    await draftsApi.contract(DFT, DR(2), { etag: '"c0"' });
    await draftsApi.coldEntry();
    await authoringApi.latestValidation(DFT, { revisionId: DR(2) });
    await authoringApi.latestValidation(DFT);
    expect(urls).toEqual([
      `GET ${API}/drafts/${DFT}/revisions/${DR(2)}/contract "c0"`,
      `GET ${API}/drafts/cold-entry -`,
      `GET ${API}/authoring/validations?draft_id=${DFT}&revision_id=${DR(2)} -`,
      `GET ${API}/authoring/validations?draft_id=${DFT} -`,
    ]);
  });

  it("scopes the new keys by actor and workspace", () => {
    for (const key of [draftKeys.contract("u1", "ws", DFT, DR(2)), draftKeys.coldEntry("u1", "ws"), latestKeys.latest("u1", "ws", DFT, DR(2))]) {
      expect(belongsToScope(key, "u1", "ws")).toBe(true);
      expect(belongsToScope(key, "u2", "ws")).toBe(false);
    }
  });
});
