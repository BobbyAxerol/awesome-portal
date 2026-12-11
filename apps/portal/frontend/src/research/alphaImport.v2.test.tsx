import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AlphaImport, awaitingStep, type AlphaImportProps } from "./AlphaImport";
import { researchState } from "./state";

afterEach(cleanup);

function makeProps(overrides: Partial<AlphaImportProps> = {}): AlphaImportProps {
  return {
    sourceText: "",
    fileName: null,
    onSourceChange: vi.fn(),
    parse: null,
    gates: null,
    registration: null,
    activation: null,
    registry: [],
    parseState: awaitingStep("Nothing parsed yet."),
    gatesState: awaitingStep("Parse a source first."),
    registerState: awaitingStep("Run gates first."),
    registryState: researchState({ kind: "ok", rowCount: 0 }),
    refusal: null,
    alphaId: "",
    onAlphaIdChange: vi.fn(),
    onParse: vi.fn(),
    onRunGates: vi.fn(),
    onRegister: vi.fn(),
    onActivate: vi.fn(),
    activationAdmitted: false,
    ...overrides,
  };
}

describe("AlphaImport v2 .zip package support", () => {
  it("keeps the primary .py dropzone intact while wiring the secondary .zip package upload button", async () => {
    const onUploadBundle = vi.fn();
    render(<AlphaImport {...makeProps({ onUploadBundle, bundleMeta: { quantbt_version: "1.3.0", venue: "OKX", default_preset: "mode5_sobol_032", bundle_sha256: "abcdef1234567890" } })} />);

    expect(document.querySelector('[data-bundle-meta]')?.textContent).toContain("QuantBT 1.3.0");
    expect(document.querySelector('[data-bundle-meta]')?.textContent).toContain("OKX");

    const zipInput = screen.getByLabelText("Alpha package bundle (.zip)") as HTMLInputElement;
    const badFile = new File(["not zip"], "notes.txt", { type: "text/plain" });
    fireEvent.change(zipInput, { target: { files: [badFile] } });
    await waitFor(() => expect(document.querySelector('[data-bundle-error]')?.textContent).toBe(".zip packages only."));
    expect(onUploadBundle).not.toHaveBeenCalled();

    const goodFile = new File([new Uint8Array([80, 75, 3, 4])], "v2_1_okx.zip", { type: "application/zip" });
    fireEvent.change(zipInput, { target: { files: [goodFile] } });
    expect(onUploadBundle).toHaveBeenCalledWith(goodFile);
  });
});
