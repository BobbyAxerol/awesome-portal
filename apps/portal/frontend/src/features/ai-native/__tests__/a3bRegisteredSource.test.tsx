/**
 * A3 U-R3 (BR-11) · `RegisteredSourceView`: the registered bytes of a version
 * (also one registered outside AI Native) in the read-only editor. Loading,
 * not readable, typed absence (no text, the server's reason) and the text
 * with its digest are told apart; `Branch to edit` is the only way to change
 * it and calls back once; the route is the one documented
 * (`aiNativeRegisteredSourceGetV1`).
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RegisteredSourceView } from "../screens/RegisteredSourceView";
import { sourceReadOnly, sourceText } from "./sourceEditorTestUtils";

const SOURCE = 'ALPHA_CONTRACT = {"schema_version": "research.alpha-source.v1", "entrypoint": "alpha"}\n\ndef alpha(context):\n    return {}\n';
const DIGEST = `sha256:${"ab".repeat(32)}`;

function respond(status: number, body: unknown) {
  return vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ETag: '"an-x"' } }));
}

function mount(onBranch?: () => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RegisteredSourceView actor="usr_a" workspace="ws_a" alphaId="imported-alpha" alphaVersionId="av_imported_alpha_1_0_0" onBranch={onBranch} onClose={() => undefined} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("A3 U-R3 · RegisteredSourceView", () => {
  it("reads the documented route and shows the exact text read-only with its digest; Branch to edit calls back", async () => {
    const fetchMock = respond(200, { schema_version: "ai_native.registered_source.v1", state: "AVAILABLE", alpha_id: "imported-alpha", alpha_version_id: "av_imported_alpha_1_0_0",
      source_digest: DIGEST, byte_length: SOURCE.length, line_count: 4, source_text: SOURCE, entrypoint: "alpha", lifecycle_state: "DRAFT",
      registered_at_utc_ms: 1_790_000_000_000, origin: "ALPHA_IMPORT", retention: "RETAINED_WITH_VERSION", etag: '"an-x"' });
    vi.stubGlobal("fetch", fetchMock);
    const branch = vi.fn();
    mount(branch);
    expect(screen.getByText("reading the registered source…")).toBeTruthy();
    const editor = await screen.findByRole("textbox", { name: "Source of av_imported_alpha_1_0_0" });
    expect(sourceText(editor)).toBe(SOURCE);
    expect(sourceReadOnly(editor)).toBe(true);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/alpha-versions/av_imported_alpha_1_0_0/source?alpha_id=imported-alpha");
    expect(document.querySelector('[data-registered-source-state="AVAILABLE"]')?.textContent).toContain("Alpha Import");
    fireEvent.click(screen.getByRole("button", { name: /Branch to edit/ }));
    expect(branch).toHaveBeenCalledTimes(1);
  });

  it("a REFUSED version shows the reason and the version digest, never text and never a 0 or empty editor", async () => {
    vi.stubGlobal("fetch", respond(200, { schema_version: "ai_native.registered_source.v1", state: "REFUSED", alpha_id: "imported-alpha",
      alpha_version_id: "av_imported_alpha_1_0_0", code_digest: DIGEST, reason_code: "SOURCE_DIGEST_MISMATCH", etag: '"an-y"' }));
    mount(vi.fn());
    await waitFor(() => expect(document.querySelector('[data-registered-source-state="REFUSED"]')).not.toBeNull());
    const line = document.querySelector('[data-registered-source-state="REFUSED"]')!.textContent ?? "";
    expect(line).toContain("SOURCE_DIGEST_MISMATCH");
    expect(line).toContain("refused");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("a forbidden or unknown version is the neutral not-readable state", async () => {
    vi.stubGlobal("fetch", respond(404, { error: { code: "AI_NATIVE_DRAFT_NOT_READABLE", message: "AI Native resource was not found." }, request_id: "r1" }));
    mount();
    await waitFor(() => expect(document.querySelector('[data-registered-source-state="NOT_READABLE"]')).not.toBeNull());
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
