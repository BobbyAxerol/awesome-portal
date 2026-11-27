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
import { EDGE_MANAGER_PUBLICATION_PATH, EDGE_MANAGER_PUBLICATION_PROBLEM_STATUS, EDGE_MANAGER_PUBLICATION_SCHEMA,
  EDGE_MANAGER_PUBLICATION_WIRE_BYTES, edgeManagerPublicationEnvelopeSchema } from "../src/execution-v2/edge-manager-publication-contract";
import { commonName, testCertificate } from "./fixtures/elp210-test-certificates";
import { publicationDocument, SCOPE, SEALS } from "./fixtures/manager-publication-fixtures";

const PROFILE = SCOPE.profile_id, CATALOGUE = `sha256:${SEALS.catalogue_sha256}`, TOKEN = "TESTONLYhead.TESTONLYbody.TESTONLYsig";
const envelope = (extra: Record<string, unknown> = {}, doc = publicationDocument()) => ({ contract_revision: "TEST_ONLY:extension-contract",
  authority: "EXECUTION_CELL", profile_id: PROFILE, availability: "AVAILABLE", catalogue_sha256: CATALOGUE,
  schema_version: EDGE_MANAGER_PUBLICATION_SCHEMA, data: doc, ...extra });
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
  it("accepts the frozen envelope and refuses drift", () => {
    expect(edgeManagerPublicationEnvelopeSchema.safeParse(envelope()).success).toBe(true);
    for (const bad of [envelope({ authority: "PORTAL" }), envelope({ availability: "STALE" }), envelope({ extra: 1 }),
      envelope({ schema_version: "trading-system.manager-publication.v2" }), envelope({ catalogue_sha256: "sha256:zz" }),
      envelope({}, publicationDocument(d => { (d as unknown as Record<string, unknown>).precomputed_series = []; })),
      envelope({}, publicationDocument(d => { d.page.page_count = 2 as never; })),
      envelope({}, publicationDocument(d => { d.supersedes_revision = "TS-must-not-stamp" as never; })),
      envelope({}, publicationDocument(d => { d.census.tuples[0] = { ...d.census.tuples[0]!, extra: 1 } as never; })),
    ]) expect(edgeManagerPublicationEnvelopeSchema.safeParse(bad).success).toBe(false);
  });
  it("problem table: the four Edge codes with their statuses", () => {
    expect(EDGE_MANAGER_PUBLICATION_PROBLEM_STATUS).toEqual({ MANAGER_PUBLICATION_QUERY_INVALID: 400, MANAGER_PUBLICATION_RESPONSE_TOO_LARGE: 502,
      PUBLICATION_SIZE_BOUND: 503, PUBLICATION_NOT_QUALIFIED: 503 });
  });
  it("source-dark guard: the contract reads no environment and no app entry imports the publication modules", () => {
    const src = resolve(__dirname, "../src");
    for (const f of ["edge-manager-publication-contract", "manager-publication-adapter", "manager-publication-source"])
      expect(readFileSync(resolve(src, `execution-v2/${f}.ts`), "utf8")).not.toMatch(/process\.env|@Injectable|@Controller|@Module|console\./);
    for (const f of ["app.module.ts", "main.ts"]) expect(readFileSync(resolve(src, f), "utf8")).not.toMatch(/manager-publication|edge-manager-publication/);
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
    expect(out.data).toEqual(publicationDocument());
    expect(out.meta).toEqual({ profile_id: PROFILE, catalogue_sha256: CATALOGUE });
    expect(lane.received).toEqual([{ path: EDGE_MANAGER_PUBLICATION_PATH, method: "GET", body: 0 }]);
    expect(lane.received[0]!.path).not.toContain("?");
  });

  it("deny-all by default and with no bootstrap: no socket", async () => {
    const lane = await endpoint((_r, res) => send(res, 200, envelope()));
    expect(await client(lane.origin, { grants: undefined }).publication()).toEqual({ kind: "DENIED", reason: "PUBLICATION_AUTHORITY_NOT_GRANTED" });
    expect(await client(lane.origin, { grants: { publication: false } }).publication()).toEqual({ kind: "DENIED", reason: "PUBLICATION_AUTHORITY_NOT_GRANTED" });
    expect(await EDGE_MANAGER_READ_ABSENT.publication()).toEqual({ kind: "ABSENT", reason: "EDGE_MANAGER_READ_NOT_CONFIGURED" });
    expect(lane.received).toHaveLength(0);
  });

  it("identity: profile_id (envelope or document), catalogue echo and the pinned catalogue must match", async () => {
    for (const body of [envelope({ profile_id: "PAPER_BINANCE_USDM" }), envelope({}, publicationDocument(d => { d.profile_id = "PAPER_BINANCE_USDM"; })),
      envelope({ catalogue_sha256: `sha256:${"9".repeat(64)}` }), envelope({}, publicationDocument(d => { d.catalogue_sha256 = `sha256:${"9".repeat(64)}`; }))]) {
      const lane = await endpoint((_r, res) => send(res, 200, body)); await unverified(client(lane.origin).publication());
    }
  });

  it("typed Edge problems pair with their status; unknown code, wrong status and non-problem bodies fail closed", async () => {
    for (const [code, status] of Object.entries(EDGE_MANAGER_PUBLICATION_PROBLEM_STATUS)) {
      const lane = await endpoint((_r, res) => send(res, status, { error: { code, message: "TEST_ONLY" } }));
      expect(await client(lane.origin).publication()).toMatchObject({ kind: "EDGE_PROBLEM", status, code });
    }
    const bound = await endpoint((_r, res) => send(res, 503, { error: { code: "PUBLICATION_SIZE_BOUND", message: "TEST_ONLY", tuple_count: 40, fact_count: 480, bytes: 800000 } }));
    expect(await client(bound.origin).publication()).toMatchObject({ code: "PUBLICATION_SIZE_BOUND", detail: { tuple_count: 40, fact_count: 480, bytes: 800000 } });
    for (const [status, body] of [[503, { error: { code: "SOMETHING_NEW", message: "x" } }], [400, { error: { code: "PUBLICATION_SIZE_BOUND", message: "x" } }],
      [503, { availability: "UNAVAILABLE" }], [500, "not json"]] as const) {
      const lane = await endpoint((_r, res) => send(res, status, body)); await unverified(client(lane.origin).publication());
    }
  });

  it("401/403 empty bodies are typed refusals", async () => {
    const lane = await endpoint((_r, res) => { res.writeHead(403, { "content-length": "0", connection: "close" }); res.end(); });
    expect(await client(lane.origin).publication()).toEqual({ kind: "EDGE_REFUSED", status: 403, code: "EDGE_FORBIDDEN" });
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
});
