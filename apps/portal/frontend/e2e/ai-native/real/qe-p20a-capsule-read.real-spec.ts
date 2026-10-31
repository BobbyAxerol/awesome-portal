/**
 * QF-BE-03 · `GET capsules/imports/{importId}`, the capsule import receipt read (CA-08; S12-P20). Lane DOMAIN_API_REAL: the route has no consumer on any screen, so the request is the
 * control. The read is compared field by field with the POST receipt, read again from a second signed-in context of the same person, revalidated with its ETag, and refused to another
 * member of the workspace and for an id nobody holds, in the same words.
 *
 * Setup through the API (not under test): a session, the ALPHA pin, one decision, the export and the import. QE-T043 in `qe-w4-next-capsule-child` drives export and import on the screen.
 */
import { expect, test, type APIResponse, type BrowserContext } from "@playwright/test";

import { ORIGIN, csrf, observe, signedIn, workspaceOf, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;

test.setTimeout(10 * 60_000);

const headers = async (context: BrowserContext) => ({ Origin: ORIGIN, "x-portal-csrf": await csrf(context) });

async function getJson<T = any>(context: BrowserContext, path: string): Promise<T> {
  const response = await context.request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

async function postJson(context: BrowserContext, path: string, data: unknown): Promise<any> {
  const response = await context.request.post(`${API}${path}`, { headers: await headers(context), data });
  expect(response.status(), `${path}: ${(await response.text()).slice(0, 400)}`).toBeLessThan(300);
  return response.json();
}

test("QE-P20A-capsule-read: GET capsules/imports/{id} answers the stored import to its importer, again from a second context, with a working ETag; another member and an unknown id read the same 404", async ({ browser }) => {
  const context = await signedIn(browser, "cell-admin");
  const page = await context.newPage();
  const network = observe(page);
  const assertions: string[] = [];
  /* These requests leave no page event, so the log of the reads under test is written here. */
  const reads: typeof network.entries = [];
  const logged = (response: APIResponse) => {
    reads.push({ method: "GET", path: new URL(response.url()).pathname, status: response.status(), requestId: response.headers()["x-request-id"] ?? null, at: new Date().toISOString() });
    return response;
  };

  const items = (await getJson(context, `/api/v1/quantbt/runs?workspace_id=${workspaceOf("cell-admin")}&status=COMPLETED&limit=50`)).items as { run_id: string; binding?: { alpha_id?: string | null } | null }[];
  const run = items.find((item) => /^qe-(?!p20b)/.test(item.binding?.alpha_id ?? ""));
  expect(run, "a COMPLETED run with an alpha").toBeTruthy();
  const alphaId = run!.binding!.alpha_id!;
  const session = await postJson(context, "/sessions", { title: `QE-P20A ${NONCE} capsule`, mode: "ASK", idempotency_key: `p20a-cap-${NONCE}` });
  const sessionId = session.session.session_id as string;
  const snapshot = await getJson(context, `${API}/sessions/${sessionId}/snapshot`);
  const pinned = await context.request.patch(`${API}/sessions/${sessionId}/context`, { headers: await headers(context), data: { expected_revision: snapshot.context.revision, pin: [{ ref_kind: "ALPHA", ref: alphaId }] } });
  expect(pinned.status(), await pinned.text()).toBeLessThan(300);
  const decision = await postJson(context, "/decisions", { alpha_id: alphaId, decision: "PAUSE", rationale: `QE-P20A ${NONCE}: a capsule record.`, refs: [], assessment_ids: [], idempotency_key: `p20a-cap-d-${NONCE}` });
  const exported = await postJson(context, "/capsules/exports", { session_id: sessionId, selection: { alpha_id: alphaId, experiment_ids: [], run_ids: [], record_ids: [], include_decisions: true }, target: "WORKSPACE_DOWNLOAD", idempotency_key: `p20a-cap-e-${NONCE}` });
  const manifest = await getJson(context, `${API}/capsules/exports/${exported.capsule_id}`);
  expect((manifest.refs as unknown[]).length, "the capsule names refs").toBeGreaterThan(0);
  const receipt = await postJson(context, "/capsules/imports", { session_id: sessionId, manifest, idempotency_key: `p20a-cap-i-${NONCE}` });
  expect(receipt.replayed).toBe(false);
  assertions.push(`setup (API, not under test): session ${sessionId}, ALPHA ${alphaId}, decision ${decision.record_id}, capsule ${exported.capsule_id} with ${(manifest.refs as unknown[]).length} refs; POST capsules/imports → ${receipt.import_id}`);

  /* The read. */
  const url = `${API}/capsules/imports/${receipt.import_id}`;
  const first = logged(await context.request.get(url));
  expect(first.status()).toBe(200);
  const stored = await first.json();
  const { replayed: _replayed, ...withoutReplay } = receipt;
  expect(stored).toEqual(withoutReplay);
  expect(stored.schema_version).toBe("ai_native.capsule_import.v1");
  expect(stored.trust).toBe("UNTRUSTED_REFERENCE_DATA");
  expect(stored.instructions).toBe("NONE");
  expect(stored.digest_verified).toBe(true);
  expect(stored.source_capsule_id).toBe(exported.capsule_id);
  expect(stored.source_manifest_digest).toBe(exported.manifest_digest);
  expect(stored.session_id).toBe(sessionId);
  expect(stored.alpha_id).toBe(alphaId);
  expect(stored.ref_count, "the import holds refs").toBeGreaterThan(0);
  expect(stored.refs).toHaveLength(stored.ref_count);
  assertions.push(`GET capsules/imports/${receipt.import_id} 200: every field equals the POST receipt less "replayed"; trust UNTRUSTED_REFERENCE_DATA, instructions NONE, digest_verified true, source ${exported.capsule_id} and its manifest digest, ${stored.ref_count} refs`);

  const etag = first.headers().etag;
  expect(etag, "the read carries a validator").toBeTruthy();
  const revalidated = logged(await context.request.get(url, { headers: { "if-none-match": etag! } }));
  expect(revalidated.status()).toBe(304);
  assertions.push(`GET with If-None-Match ${etag} → 304`);

  const second = await signedIn(browser, "cell-admin");
  const again = logged(await second.request.get(url));
  expect(again.status()).toBe(200);
  expect(await again.json()).toEqual(stored);
  await second.close();
  assertions.push("a second signed-in context of the same person reads the same document");

  /* Another reader. */
  const member = await signedIn(browser, "cell-researcher");
  const other = logged(await member.request.get(url));
  const otherBody = await other.text();
  const nobody = logged(await member.request.get(`${API}/capsules/imports/cim_${"a".repeat(20)}`));
  const nobodyBody = await nobody.text();
  await member.close();
  expect(other.status()).toBe(404);
  expect(nobody.status()).toBe(404);
  const code = (text: string) => { const body = JSON.parse(text) as { error: { code: string; message: string } }; return `${body.error.code} · ${body.error.message}`; };
  expect(code(otherBody)).toBe(code(nobodyBody));
  expect(otherBody).not.toContain(exported.capsule_id);
  expect(otherBody).not.toContain(receipt.import_id);
  assertions.push(`the researcher (member of the workspace) → 404 "${code(otherBody)}", the same words as an id nobody holds; no id echoed`);
  const malformed = logged(await context.request.get(`${API}/capsules/imports/not-an-id`));
  expect(malformed.status()).toBeGreaterThanOrEqual(400);
  expect(malformed.status()).toBeLessThan(500);
  assertions.push(`a malformed id → ${malformed.status()}, no read`);

  writeReceipt({ test_id: "QE-P20A-capsule-read", mapped_requirement_ids: ["QF-BE-03"], lane: "DOMAIN_API_REAL", status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: ["cell-admin", "cell-researcher"], actor_roles: ["ADMIN", "USER"], provider_mode: "OFF", assertions, network: [...network.entries, ...reads], canonical_run_refs: [],
    persistence_assertion_refs: ["GET capsules/imports/{id} from a second signed-in context returns the stored document", "the ETag revalidates to 304"],
    expected_source_refs: ["the POST capsules/imports receipt", "GET capsules/exports/{id} manifest"],
    limitation: "no screen reads this route (the row says no FE consumer): the request itself is the control; the 06 card shows the POST receipt, which QE-T043 drives on the screen" });
  await context.close();
});
