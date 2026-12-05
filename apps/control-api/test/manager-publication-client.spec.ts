/** S6 Edge publication() call over real loopback TLS1.3/mTLS (synthetic wire, TEST_ONLY certificates, no real Edge). */
import { createHash, generateKeyPairSync, X509Certificate, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { Duplex } from "node:stream";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { EDGE_MANAGER_READ_ABSENT, EdgeManagerReadClient, EdgeManagerReadError, edgeManagerReadBootstrap,
  type EdgeManagerReadBootstrapInput } from "../src/execution-v2/edge-manager-read-client";
import { EDGE_MANAGER_PUBLICATION_CONTRACT_REVISION, EDGE_MANAGER_PUBLICATION_ENVELOPE_SCHEMA, EDGE_MANAGER_PUBLICATION_PATH,
  EDGE_MANAGER_PUBLICATION_PROBLEM_STATUS, EDGE_MANAGER_PUBLICATION_UNAVAILABLE_REASONS, EDGE_MANAGER_PUBLICATION_WIRE_BYTES,
  edgeManagerPublicationEnvelopeSchema, managerPublicationDocumentDigest, type ManagerPublicationBody } from "../src/execution-v2/edge-manager-publication-contract";
import { commonName, testCertificate } from "./fixtures/elp210-test-certificates";
import { make, SAMPLE_DOCUMENT_DIGEST, sampleBody, SCOPE, SEALS } from "./fixtures/manager-publication-fixtures";

const PROFILE = SCOPE.profile_id, CATALOGUE = `sha256:${SEALS.catalogue_sha256}`, TOKEN = "TESTONLYhead.TESTONLYbody.TESTONLYsig";
const envelope = (extra: Record<string, unknown> = {}, body: ManagerPublicationBody = sampleBody()) => ({
  contract_revision: EDGE_MANAGER_PUBLICATION_CONTRACT_REVISION, schema_version: EDGE_MANAGER_PUBLICATION_ENVELOPE_SCHEMA,
  authority: "EXECUTION_CELL", profile_id: PROFILE, availability: "AVAILABLE", freshness: body.document.quality.freshness,
  completeness: body.document.quality.completeness, as_of_ms: body.document.cut.as_of_ms, catalogue_sha256: CATALOGUE, data: body, ...extra });
const unavailableBody = (reason: string, extra: Record<string, unknown> = {}) => ({ authority: "EXECUTION_CELL", profile_id: PROFILE,
  availability: "UNAVAILABLE", reason_code: reason, ...extra });
const digest = (b: string | Uint8Array) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
type Authority = { key: KeyObject; name: Buffer; cert: Buffer };
type Identity = { key: Buffer; cert: Buffer; ca: Buffer; pin: string };
function authority(label: string): Authority {
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" }), dn = commonName(`TEST_ONLY_${label}`);
  return { key: keys.privateKey, name: dn, cert: testCertificate(dn, keys, { name: dn, key: keys.privateKey }, true) };
}
function identity(label: string, ca: Authority): Identity {
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const cert = testCertificate(commonName(`TEST_ONLY_${label}`), keys, ca, false, "localhost");
  return { key: Buffer.from(keys.privateKey.export({ type: "pkcs8", format: "pem" })), cert, ca: ca.cert, pin: digest(new X509Certificate(cert).raw) };
}

describe("publication envelope contract", () => {
  it("accepts the frozen envelope around the real TS sample (as sent, TEST_ONLY included) and refuses drift", () => {
    expect(edgeManagerPublicationEnvelopeSchema.safeParse(envelope()).success).toBe(true);
    const bad = (b: Record<string, unknown>) => expect(edgeManagerPublicationEnvelopeSchema.safeParse(b).success).toBe(false);
    for (const x of [envelope({ authority: "PORTAL" }), envelope({ availability: "STALE" }), envelope({ extra: 1 }), envelope({ contract_revision: "x" }),
      envelope({ schema_version: "trading-system.manager-publication.v1" }), envelope({ catalogue_sha256: "sha256:zz" }),
      envelope({ freshness: "AGING" }), envelope({ completeness: "PARTIAL" }), envelope({ as_of_ms: 1 }),
      envelope({ catalogue_sha256: `sha256:${"9".repeat(64)}` }), envelope({ profile_id: "PAPER_BINANCE_USDM" })]) bad(x);
    const { freshness: _f, ...noFreshness } = envelope(); bad(noFreshness);
    const { as_of_ms: _a, ...noAsOf } = envelope(); bad(noAsOf);
    for (const mutate of [(d: ManagerPublicationBody["document"]) => { (d as unknown as Record<string, unknown>).precomputed_series = []; },
      (d: ManagerPublicationBody["document"]) => { d.supersedes_revision = "TS-must-not-stamp" as never; },
      (d: ManagerPublicationBody["document"]) => { d.census.tuples[0] = { ...d.census.tuples[0]!, alpha_version_source: "UNPINNED" } as never; },
      (d: ManagerPublicationBody["document"]) => { d.seals.catalogue_sha256 = `sha256:${"1".repeat(64)}`; }]) bad(envelope({}, make(mutate, { keepTestOnly: true })));
    const paged = sampleBody(); paged.page.page_count = 2 as never; bad(envelope({}, paged));
  });
  it("problem table and unavailable reasons (Edge answers 3)", () => {
    expect(EDGE_MANAGER_PUBLICATION_PROBLEM_STATUS).toMatchObject({ MANAGER_PUBLICATION_QUERY_INVALID: 400, MANAGER_PUBLICATION_RESPONSE_TOO_LARGE: 502,
      N21_SHARED_CONCURRENCY_EXHAUSTED: 503, N21_SHARED_RATE_BUDGET_EXHAUSTED: 503, N21_SHARED_ADMISSION_UNAVAILABLE: 503,
      MANAGER_V2_SOURCE_UNAVAILABLE: 503, MANAGER_V2_SOURCE_RESPONSE_TOO_LARGE: 413, MANAGER_V2_SOURCE_CONTRACT_REJECTED: 502,
      MANAGER_V2_RESPONSE_LIMIT_EXCEEDED: 502, MANAGER_V2_RESPONSE_SERIALIZATION_FAILED: 502, MANAGER_EXTENSION_UNEXPECTED_PAYLOAD: 502 });
    expect([...EDGE_MANAGER_PUBLICATION_UNAVAILABLE_REASONS]).toEqual(["PUBLICATION_SIZE_BOUND", "PUBLICATION_NOT_QUALIFIED", "PUBLICATION_SOURCE_ROUTE_ABSENT"]);
  });
  it("source-dark guard: pure contract/adapter/source & app.module read no env; main.ts keeps runtime behind explicit flag", () => {
    const src = resolve(__dirname, "../src");
    for (const f of ["edge-manager-publication-contract", "manager-publication-adapter", "manager-publication-source"])
      expect(readFileSync(resolve(src, `execution-v2/${f}.ts`), "utf8")).not.toMatch(/process\.env|@Injectable|@Controller|@Module|console\./);
    expect(readFileSync(resolve(src, "app.module.ts"), "utf8")).not.toMatch(/manager-publication|edge-manager-publication/);
    const main = readFileSync(resolve(src, "main.ts"), "utf8");
    expect(main).toContain("managerPublicationReadEnabled");
    expect(main).toContain("managerPublicationRuntimeReference");
    expect(readFileSync(resolve(src, "execution/current-source.proxy.ts"), "utf8")).not.toContain("manager/publication");
  });
});

describe("EdgeManagerReadClient.publication() over TLS1.3/mTLS", () => {
  let core: Identity, edge: Identity;
  const allocations: Array<{ server: Server; sockets: Set<Duplex> }> = [];
  beforeAll(() => { const ca = authority("manager_root"); core = identity("core", ca); edge = identity("edge", ca); }, 15000);
  afterEach(async () => {
    for (const { server, sockets } of allocations.splice(0)) {
      const closed = new Promise<void>(r => server.close(() => r())); for (const s of sockets) s.destroy(); server.closeAllConnections(); await closed;
    }
  });
  afterAll(() => { for (const i of [core, edge]) i?.key.fill(0); });
  async function endpoint(handler: (req: IncomingMessage, res: ServerResponse) => void) {
    const sockets = new Set<Duplex>(), received: Array<{ path: string; method: string; body: number }> = [];
    const server = createServer({ key: edge.key, cert: edge.cert, ca: core.ca, requestCert: true, rejectUnauthorized: true, minVersion: "TLSv1.3", maxVersion: "TLSv1.3" }, (req, res) => {
      let bytes = 0; req.on("error", () => {}); res.on("error", () => {}); req.on("data", c => { bytes += c.length; });
      req.on("end", () => { received.push({ path: req.url ?? "", method: req.method ?? "", body: bytes }); handler(req, res); });
    });
    server.on("tlsClientError", () => {}); server.on("clientError", (_e, s) => s.destroy());
    server.on("connection", s => { sockets.add(s); s.once("close", () => sockets.delete(s)); });
    allocations.push({ server, sockets });
    await new Promise<void>((ok, bad) => { server.once("error", bad); server.listen(0, "127.0.0.1", () => { server.off("error", bad); ok(); }); });
    const address = server.address(); if (!address || typeof address === "string") throw new Error("TEST_ONLY_LISTEN");
    return { origin: `https://127.0.0.1:${address.port}`, received };
  }
  const send = (res: ServerResponse, status: number, value: unknown, ok = true, length?: number) => {
    const body = Buffer.from(typeof value === "string" ? value : JSON.stringify(value));
    res.writeHead(status, { "content-type": "application/json", "content-length": String(length ?? body.length), connection: "close",
      ...(ok ? { "cache-control": "no-store", "x-content-type-options": "nosniff" } : {}) });
    res.end(body);
  };
  const input = (origin: string, changes: Partial<EdgeManagerReadBootstrapInput> = {}): EdgeManagerReadBootstrapInput => ({ origin,
    tls: { key: core.key, cert: core.cert, ca: edge.ca }, edge_leaf_sha256: edge.pin, profile_id: PROFILE, catalogue_sha256: CATALOGUE,
    deadline_ms: 2000, response_bytes: 1_048_576, max_inflight: 1, token_provider: () => TOKEN, grants: { publication: true }, ...changes });
  const client = (origin: string, changes: Partial<EdgeManagerReadBootstrapInput> = {}) => new EdgeManagerReadClient(edgeManagerReadBootstrap(input(origin, changes)));
  async function unverified(p: Promise<unknown>) {
    let caught: unknown; try { await p; } catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(EdgeManagerReadError);
    expect(caught).toMatchObject({ code: "EDGE_MANAGER_READ_RESPONSE_UNVERIFIED" });
  }

  it("GETs the fixed path with no query and no body, and returns the verbatim document", async () => {
    const lane = await endpoint((_r, res) => send(res, 200, envelope()));
    const out = await client(lane.origin).publication();
    expect(out.kind).toBe("AVAILABLE");
    if (out.kind !== "AVAILABLE") return;
    expect(out.data).toEqual(sampleBody());
    expect(out.wire_bytes).toBe(JSON.stringify(envelope()).length);
    expect(out.meta).toEqual({ profile_id: PROFILE, catalogue_sha256: CATALOGUE });
    expect(lane.received).toEqual([{ path: EDGE_MANAGER_PUBLICATION_PATH, method: "GET", body: 0 }]);
    expect(lane.received[0]!.path).not.toContain("?");
  });

  it("S6 Q3: accepts Rust serde_json-style sorted-key compact re-serialization of the real TS sample", async () => {
    const sortKeys = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(sortKeys);
      if (value !== null && typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(value as Record<string, unknown>).sort()) out[k] = sortKeys((value as Record<string, unknown>)[k]);
        return out;
      }
      return value;
    };
    const sortedWire = JSON.stringify(sortKeys(envelope()));
    const lane = await endpoint((_r, res) => send(res, 200, sortedWire));
    const out = await client(lane.origin).publication();
    expect(out.kind).toBe("AVAILABLE");
    if (out.kind !== "AVAILABLE") return;
    expect(managerPublicationDocumentDigest(out.data.document)).toBe(SAMPLE_DOCUMENT_DIGEST);
  });

  it("deny-all by default and with no bootstrap: no socket", async () => {
    const lane = await endpoint((_r, res) => send(res, 200, envelope()));
    expect(await client(lane.origin, { grants: undefined }).publication()).toEqual({ kind: "DENIED", reason: "PUBLICATION_AUTHORITY_NOT_GRANTED" });
    expect(await client(lane.origin, { grants: { publication: false } }).publication()).toEqual({ kind: "DENIED", reason: "PUBLICATION_AUTHORITY_NOT_GRANTED" });
    expect(await EDGE_MANAGER_READ_ABSENT.publication()).toEqual({ kind: "ABSENT", reason: "EDGE_MANAGER_READ_NOT_CONFIGURED" });
    expect(lane.received).toHaveLength(0);
  });

  it("identity: envelope and document profile, catalogue echo and the pinned catalogue must match", async () => {
    const other = make(d => { d.profile_id = "PAPER_BINANCE_USDM"; }, { keepTestOnly: true });
    for (const body of [envelope({ profile_id: "PAPER_BINANCE_USDM" }), envelope({}, other), envelope({ catalogue_sha256: `sha256:${"9".repeat(64)}` })]) {
      const lane = await endpoint((_r, res) => send(res, 200, body)); await unverified(client(lane.origin).publication());
    }
    const lane = await endpoint((_r, res) => send(res, 200, envelope()));
    await unverified(client(lane.origin, { catalogue_sha256: `sha256:${"7".repeat(64)}` }).publication());
  });

  it("503 unavailable envelope: reason_code only (no counts), including the route-absent code and Edge compact wire form; unknown reasons fail closed", async () => {
    for (const reason of EDGE_MANAGER_PUBLICATION_UNAVAILABLE_REASONS) {
      const lane = await endpoint((_r, res) => send(res, 503, unavailableBody(reason)));
      expect(await client(lane.origin).publication()).toEqual({ kind: "EDGE_UNAVAILABLE", status: 503, reason_code: reason });
      const compactLane = await endpoint((_r, res) => send(res, 503, { profile_id: PROFILE, reason_code: reason }));
      expect(await client(compactLane.origin).publication()).toEqual({ kind: "EDGE_UNAVAILABLE", status: 503, reason_code: reason });
    }
    for (const body of [
      unavailableBody("SOMETHING_NEW"),
      unavailableBody("PUBLICATION_SIZE_BOUND", { tuple_count: 40 }),
      unavailableBody("PUBLICATION_SIZE_BOUND", { profile_id: "PAPER_BINANCE_USDM" }),
      { profile_id: PROFILE, reason_code: "SOMETHING_NEW" },
      { profile_id: PROFILE, reason_code: "PUBLICATION_NOT_QUALIFIED", tuple_count: 40 },
      { profile_id: "PAPER_BINANCE_USDM", reason_code: "PUBLICATION_NOT_QUALIFIED" },
      { reason_code: "PUBLICATION_NOT_QUALIFIED" },
    ]) {
      const lane = await endpoint((_r, res) => send(res, 503, body)); await unverified(client(lane.origin).publication());
    }
  });

  it("typed `{error}` problems pair with their status; unknown code, wrong status and non-problem bodies fail closed", async () => {
    for (const [code, status] of Object.entries(EDGE_MANAGER_PUBLICATION_PROBLEM_STATUS)) {
      const lane = await endpoint((_r, res) => send(res, status, { error: { code, message: "TEST_ONLY" } }));
      expect(await client(lane.origin).publication()).toEqual({ kind: "EDGE_PROBLEM", status, code });
    }
    for (const [status, body] of [[503, { error: { code: "SOMETHING_NEW", message: "x" } }], [400, { error: { code: "PUBLICATION_SIZE_BOUND", message: "x" } }],
      [502, { error: { code: "SOURCE_DB_IDENTITY_MISMATCH", message: "x" } }], [503, { availability: "UNAVAILABLE" }], [500, "not json"]] as const) {
      const lane = await endpoint((_r, res) => send(res, status, body)); await unverified(client(lane.origin).publication());
    }
  });

  it("401/403 empty bodies are typed refusals; any other empty body fails closed", async () => {
    const empty = (status: number) => endpoint((_r, res) => { res.writeHead(status, { "content-length": "0", connection: "close" }); res.end(); });
    expect(await client((await empty(401)).origin).publication()).toEqual({ kind: "EDGE_REFUSED", status: 401, code: "EDGE_UNAUTHENTICATED" });
    expect(await client((await empty(403)).origin).publication()).toEqual({ kind: "EDGE_REFUSED", status: 403, code: "EDGE_FORBIDDEN" });
    for (const status of [200, 404, 500, 502, 503]) await expect(client((await empty(status)).origin).publication()).rejects.toBeInstanceOf(EdgeManagerReadError);
  });

  it("source DB identity mismatch (502) and extension read disabled (503) are typed refusals; database names never surface", async () => {
    const mismatch = { error: { code: "MANAGER_V2_SOURCE_DB_IDENTITY_MISMATCH", message: "TEST_ONLY", reason: "TEST_ONLY", pinned_database_name: "pinned_db", observed_database_name: "observed_db" } };
    const lane = await endpoint((_r, res) => send(res, 502, mismatch));
    const out = await client(lane.origin).publication();
    expect(out).toEqual({ kind: "EDGE_PROBLEM", status: 502, code: "MANAGER_V2_SOURCE_DB_IDENTITY_MISMATCH" });
    expect(JSON.stringify(out)).not.toMatch(/pinned_db|observed_db/);
    const off = await endpoint((_r, res) => send(res, 503, { error: { code: "MANAGER_EXTENSION_READ_DISABLED", message: "TEST_ONLY" } }));
    expect(await client(off.origin).publication()).toEqual({ kind: "EDGE_PROBLEM", status: 503, code: "MANAGER_EXTENSION_READ_DISABLED" });
    // detail fields belong to the mismatch code only; a wrong status still fails closed
    for (const [status, body] of [[503, mismatch], [502, { error: { code: "MANAGER_EXTENSION_READ_DISABLED", message: "x" } }],
      [503, { error: { code: "MANAGER_EXTENSION_READ_DISABLED", message: "x", pinned_database_name: "pinned_db" } }]] as const) {
      const bad = await endpoint((_r, res) => send(res, status, body)); await unverified(client(bad.origin).publication());
    }
  });

  it("byte cap: default 786_432, configurable only inside [786_432, 1 MiB]; an oversize body is refused before reading", async () => {
    expect(() => edgeManagerReadBootstrap(input("https://127.0.0.1:1", { publication_response_bytes: EDGE_MANAGER_PUBLICATION_WIRE_BYTES - 1 }))).toThrow(EdgeManagerReadError);
    expect(() => edgeManagerReadBootstrap(input("https://127.0.0.1:1", { publication_response_bytes: 1_048_577 }))).toThrow(EdgeManagerReadError);
    const lane = await endpoint((_r, res) => send(res, 200, envelope(), true, EDGE_MANAGER_PUBLICATION_WIRE_BYTES + 1));
    await expect(client(lane.origin).publication()).rejects.toBeInstanceOf(EdgeManagerReadError);
  });

  it("a body that is not compact JSON, or lacks no-store/nosniff, is refused", async () => {
    const pretty = await endpoint((_r, res) => send(res, 200, JSON.stringify(envelope(), null, 1))); await unverified(client(pretty.origin).publication());
    const dup = await endpoint((_r, res) => send(res, 200, JSON.stringify(envelope()).replace('"availability":"AVAILABLE"', '"availability":"AVAILABLE","availability":"AVAILABLE"')));
    await unverified(client(dup.origin).publication());
    const headers = await endpoint((_r, res) => send(res, 200, envelope(), false)); await unverified(client(headers.origin).publication());
  });

  it("Wave D: accepts census.identity_supersedes (populated and empty) + census.members[].owner_principal, and refuses top-level document.identity_supersedes", async () => {
    const populated = make(d => {
      d.census.members[0]!.owner_principal = { issuer: "https://keycloak.primusspark.com/realms/main", subject: "sub-uuid-1" };
      d.census.members[1]!.owner_principal = null;
      d.census.identity_supersedes = [{
        from_tuple: { ...d.census.tuples[0]!, alpha_id: "inst-alpha-canonical", alpha_version_id: "ts-unpinned:tok-1" },
        to_tuple: d.census.tuples[0]!,
        association_id: "assoc-req-digest-1",
      }];
    }, { keepTestOnly: true });
    const lanePopulated = await endpoint((_r, res) => send(res, 200, envelope({}, populated)));
    const outPopulated = await client(lanePopulated.origin).publication();
    expect(outPopulated.kind).toBe("AVAILABLE");
    if (outPopulated.kind === "AVAILABLE") {
      expect(outPopulated.data.document.census.identity_supersedes).toHaveLength(1);
      expect(outPopulated.data.document.census.members[0]!.owner_principal).toEqual({ issuer: "https://keycloak.primusspark.com/realms/main", subject: "sub-uuid-1" });
      expect(outPopulated.data.document.census.members[1]!.owner_principal).toBeNull();
      expect(managerPublicationDocumentDigest(outPopulated.data.document)).toBe(populated.page.document_digest);
    }

    const empty = make(d => {
      d.census.members[0]!.owner_principal = null;
      d.census.identity_supersedes = [];
    }, { keepTestOnly: true });
    const laneEmpty = await endpoint((_r, res) => send(res, 200, envelope({}, empty)));
    const outEmpty = await client(laneEmpty.origin).publication();
    expect(outEmpty.kind).toBe("AVAILABLE");
    if (outEmpty.kind === "AVAILABLE") {
      expect(outEmpty.data.document.census.identity_supersedes).toEqual([]);
      expect(managerPublicationDocumentDigest(outEmpty.data.document)).toBe(empty.page.document_digest);
    }

    const misplacedDoc = make(() => undefined, { keepTestOnly: true });
    (misplacedDoc.document as unknown as Record<string, unknown>).identity_supersedes = [];
    const laneMisplaced = await endpoint((_r, res) => send(res, 200, envelope({}, misplacedDoc)));
    await unverified(client(laneMisplaced.origin).publication());
  });
});
