/**
 * AI Native lane · S11-F2 scenarios (CA-03 / CA-04 / CA-05) on the published samples.
 *
 * Each scenario reuses a VS world and adds only the reads and writes its
 * journey drives; every body served and received is parsed by the
 * control-api zod in `stubs.ts`:
 *   - 02 import · `s11PathBScenario` (cold entry from the wave-2
 *     `drafts/samples/draft-cold-entry` default, then Path B) with the created
 *     draft's head carrying the `drafts/samples/draft.analysis-origin`
 *     `version_label` / `contract_parse` verbatim (NO_CONTRACT).
 *   - 03 inputs + 02 pins · `authoringScenario` with the head's contract read
 *     answered by `drafts/samples/draft-revision-contract.template` re-keyed
 *     to the fixture draft head (one range without `user_selected` until the
 *     value is chosen elsewhere), an empty TARGET preview list, and one
 *     `POST previews` answered as a QUEUED preview of the FE `previewDoc`
 *     builder carrying the pins the page sent.
 *   - 03 check · `authoringScenario` with `POST authoring/validations`
 *     answered by `drafts/samples/validation-latest.fail` (its record re-keyed
 *     to the head bytes); the latest read (BR-61) serves the same record, and
 *     an EXPIRED record derived from it (`expired: true`, axis EXPIRED) once
 *     the TTL passes (no EXPIRED sample is published; DX-S11-F2-7).
 * Nothing here runs a model, a QuantBT run, a parse or a gate.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { SessionSnapshot } from "../../src/features/ai-native/api/types";
import { DFT, pathAFixture, PP, previewDoc, previewList, r3Snapshot, S4_SOURCE_CANDIDATE } from "../../src/features/ai-native/__tests__/fixtures";

import { CONTRACTS } from "./paths";
import { latestValidationBody, type HeldValidation } from "./s11-bodies";
import { authoringRoutes, authoringScenario } from "./sc-authoring";
import { pathBState, s11PathBScenario } from "./sc-s11";
import { contractFixture, idempotent, ok, refuse, revalidate, type Reply, type RouteCtx, type Scenario } from "./stubs";
import { now, overlaySnapshot, type StubSession, type World } from "./world";

const DRAFT_SAMPLES = join(CONTRACTS, "ai-native", "drafts", "samples");
const draftSample = <T = Record<string, unknown>>(name: string): T => JSON.parse(readFileSync(join(DRAFT_SAMPLES, `${name}.json`), "utf8")) as T;

/* ================================================================ 02 import + declared label */

/** 02 cold entry (Import source) and Path B, the created head carrying the sample's declared-version fields verbatim. */
export function s11f2ImportScenario(): Scenario {
  const base = s11PathBScenario();
  const origin = draftSample<{ head: { version_label: string | null; contract_parse: unknown } }>("draft.analysis-origin");
  return {
    ...base,
    name: "s11f2-import",
    async route(ctx) {
      /* the Alpha Import route reads the research registry once on mount (contract fixture) */
      if (ctx.method === "GET" && ctx.path === "/api/v1/research/alphas") return ok(contractFixture("research-alpha-import.registry"), "CONTRACT research-alpha-import.registry");
      const reply = await base.route?.(ctx);
      if (ctx.method === "POST" && ctx.sub === "/drafts" && reply && reply.status === 201) {
        const s = [...ctx.world.sessions.values()].find((x) => x.ext.s11pathB);
        const created = s ? pathBState(s).created : null;
        /* the reply body is the created draft itself: one in-place patch keeps the answer, the replay and the reads the same */
        if (created) Object.assign(created.head as object, { version_label: origin.head.version_label, contract_parse: origin.head.contract_parse });
      }
      return reply ?? null;
    },
  };
}

/* ================================================================ 03 inputs / check + 02 pins */

export interface RefineS11F2 {
  /** `slow` has no `user_selected` until the value is chosen elsewhere. */
  contract: "partial" | "full";
  posted: Record<string, unknown> | null;
  validation: HeldValidation & Record<string, unknown> | null;
  expired: boolean;
  validations: number;
}

export function refineS11F2(s: StubSession): RefineS11F2 {
  return s.ext.s11f2 as RefineS11F2;
}

const head = () => pathAFixture("applied").draft.head;

/** The template contract re-keyed to the fixture draft head; `partial` drops the chosen value of `slow`. */
function contractBody(x: RefineS11F2): Record<string, unknown> {
  const sample = draftSample<Record<string, unknown> & { parameters: Array<Record<string, unknown>>; etag: string }>("draft-revision-contract.template");
  const h = head();
  const parameters = sample.parameters.map((p) => (x.contract === "partial" && p.name === "slow" ? { ...p, user_selected: null } : p));
  return { ...sample, draft_id: DFT, revision_id: h.revision_id, source_digest: h.source_digest, parameters, etag: `"ctr-s11f2-${x.contract}"` };
}

/** The FAIL sample's record on the head bytes (and its EXPIRED form once the TTL passed). */
function failRecord(expired: boolean): HeldValidation & Record<string, unknown> {
  const sample = draftSample<{ validation: Record<string, unknown> }>("validation-latest.fail");
  const h = head();
  return {
    ...sample.validation,
    draft_id: DFT,
    revision_id: h.revision_id,
    source_digest: h.source_digest,
    expired,
    etag: expired ? 'W/"aival_s11f2_expired"' : String(sample.validation.etag),
  } as unknown as HeldValidation & Record<string, unknown>;
}

/** The TTL of the held FAIL record passes (the server derives `expired` at read time). */
export function expireFailElsewhere(world: World, s: StubSession): void {
  const x = refineS11F2(s);
  x.expired = true;
  x.validation = failRecord(true);
  world.invalidate(s, "AUTHORING_CHANGED");
}

/** The missing range value is chosen in another tab: the head's contract now names it. */
export function chooseSlowElsewhere(world: World, s: StubSession): void {
  refineS11F2(s).contract = "full";
  world.invalidate(s, "AUTHORING_CHANGED");
}

function refineS11F2Routes(ctx: RouteCtx): Reply | null {
  const { method, sub, world, url } = ctx;
  const s = world.byId.get([...world.byId.keys()][0] ?? "");
  if (!s?.ext.s11f2) return null;
  const x = refineS11F2(s);
  const h = head();
  const body = ctx.body as Record<string, unknown> | undefined;
  if (method === "GET") {
    if (sub === `/drafts/${DFT}/revisions/${h.revision_id}/contract`) {
      const doc = contractBody(x);
      return revalidate(ctx, String(doc.etag), doc, `SAMPLE drafts/draft-revision-contract.template re-keyed (${x.contract})`);
    }
    if (sub === `/drafts/${DFT}/previews` && url.searchParams.get("mode") !== "REFACTOR_PARITY") {
      const items = x.posted ? [x.posted as unknown as ReturnType<typeof previewDoc>] : [];
      const list = previewList(items, null, x.posted ? String(x.posted.preview_id) : null);
      return ok({ ...list, etag: `"pv-s11f2-${items.length}"` }, "FE_FIXTURE previewList (no current preview · the posted one running)");
    }
    if (x.posted && sub === `/previews/${String(x.posted.preview_id)}`) return revalidate(ctx, String(x.posted.etag), x.posted, "FE_FIXTURE previewDoc QUEUED with the pins sent");
    /* 02 on the same draft: the session's analysis list (none) and the applied proposal the snapshot names */
    if (sub === "/analyses") return ok({ schema_version: "ai_native.analysis_list.v1", session_id: url.searchParams.get("session_id") ?? s.session_id, items: [], as_of_utc_ms: now(), complete: true, continuation: null, etag: '"an-none"' }, "BUILT empty analysis list (AiNativeAnalysisListV1ResponseSchema)");
    if (sub === `/proposals/${PP}`) {
      const proposal = pathAFixture("applied").proposal;
      return proposal ? ok(proposal, "FE_FIXTURE pathAFixture(applied).proposal") : null;
    }
    if (x.validation && sub === `/authoring/validations/${x.validation.validation_id}`) return ok(x.validation, "SAMPLE drafts/validation-latest.fail#validation re-keyed");
    if (sub === "/authoring/validations" && url.searchParams.get("draft_id") === DFT) {
      const revisionId = url.searchParams.get("revision_id") ?? h.revision_id;
      const latest = latestValidationBody(DFT, revisionId, h.source_digest, x.validation);
      const doc = x.expired && latest.validation !== null ? { ...latest, axis: "EXPIRED", etag: `"vl-s11f2-expired"` } : latest;
      return revalidate(ctx, String(doc.etag), doc, "SAMPLE drafts/validation-latest.fail re-keyed (EXPIRED derived)");
    }
    return null;
  }
  if (sub === "/previews" && method === "POST") {
    return idempotent(ctx, "s11f2-preview", String(body?.idempotency_key), body, () => {
      const doc = previewDoc(3, { kind: "WORKSPACE_REVISION", revision: 2, text: S4_SOURCE_CANDIDATE }, { status: "QUEUED", current: false, queue_position: 1 });
      const posted = { ...doc, spec: { ...doc.spec, pins: body?.pins as typeof doc.spec.pins, window: body?.window as typeof doc.spec.window }, etag: `"pv-3-QUEUED"` };
      x.posted = posted as unknown as Record<string, unknown>;
      return ok(posted, "FE_FIXTURE previewDoc(3) QUEUED with the request's pins and window", 202);
    });
  }
  if (sub === "/authoring/validations" && method === "POST") {
    return idempotent(ctx, "s11f2-validate", String(body?.idempotency_key), body, () => {
      if (body?.expected_source_digest !== h.source_digest) return refuse(409, "VALIDATION_SOURCE_CHANGED", "The source changed; read it again.");
      x.validation = failRecord(false);
      x.validations += 1;
      world.invalidate(s, "AUTHORING_CHANGED");
      return ok(x.validation, "SAMPLE drafts/validation-latest.fail#validation re-keyed", 201);
    });
  }
  return null;
}

/** 03 / 02 on the fixture draft with the S11-F2 contract, preview and validation reads. */
export function s11f2RefineScenario(): Scenario {
  const base = authoringScenario();
  return {
    ...base,
    name: "s11f2-refine",
    setup(world, stub) {
      base.setup?.(world, stub);
      for (const s of world.sessions.values()) s.ext.s11f2 = { contract: "partial", posted: null, validation: null, expired: false, validations: 0 } satisfies RefineS11F2;
      world.exts.push({
        name: "s11f2-refine",
        snapshot: (s, snap, url): SessionSnapshot => {
          const x = s.ext.s11f2 as RefineS11F2 | undefined;
          if (!x?.validation) return snap;
          return overlaySnapshot(s, r3Snapshot(x.expired ? "EXPIRED" : "FAIL"), url);
        },
      });
    },
    route: (ctx) => refineS11F2Routes(ctx) ?? authoringRoutes(ctx),
  };
}
