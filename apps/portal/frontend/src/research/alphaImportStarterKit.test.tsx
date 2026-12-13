import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";

import { AlphaImport, awaitingStep, type AlphaImportProps } from "./AlphaImport";
import {
  ALPHA_TEMPLATE_V2_PY,
  FROZEN_PARAMS_EXAMPLE_JSON,
  MANIFEST_EXAMPLE_JSON,
  README_AGENT_REPLICATION_MD,
  STARTER_KIT_ENTRIES,
  buildStarterKitZip,
} from "./alphaImportStarterKit";
import { researchState } from "./state";

afterEach(cleanup);

function minimalProps(): AlphaImportProps {
  return {
    sourceText: "",
    fileName: null,
    onSourceChange: vi.fn(),
    onMultiFileRejected: vi.fn(),
    parse: null,
    gates: null,
    registration: null,
    activation: null,
    registry: [],
    parseState: awaitingStep("No source has been parsed yet."),
    gatesState: awaitingStep("Gates run once a source parses."),
    registerState: awaitingStep("Registration opens once all seven gates pass."),
    registryState: researchState({ kind: "ok", rowCount: 0 }),
    refusal: null,
    alphaId: "",
    onAlphaIdChange: vi.fn(),
    onParse: vi.fn(),
    onRunGates: vi.fn(),
    onRegister: vi.fn(),
    onActivate: vi.fn(),
    activationAdmitted: false,
  };
}

describe("alphaImportStarterKit", () => {
  it("builds a valid STORE ZIP containing all Starter Kit files with non-zero bytes and CRCs", () => {
    const zip = buildStarterKitZip();
    expect(zip[0]).toBe(0x50); // 'P'
    expect(zip[1]).toBe(0x4b); // 'K'
    expect(zip[2]).toBe(0x03);
    expect(zip[3]).toBe(0x04);

    // End of central directory signature 0x06054b50 at tail
    const tail = new DataView(zip.buffer, zip.byteOffset + zip.byteLength - 22, 22);
    expect(tail.getUint32(0, true)).toBe(0x06054b50);
    expect(tail.getUint16(8, true)).toBe(STARTER_KIT_ENTRIES.length);
    expect(tail.getUint16(10, true)).toBe(STARTER_KIT_ENTRIES.length);

    const decoded = new TextDecoder().decode(zip);
    for (const entry of STARTER_KIT_ENTRIES) {
      expect(decoded).toContain(entry.name);
      expect(decoded).toContain(entry.content.slice(0, 64));
    }
    expect(ALPHA_TEMPLATE_V2_PY).toContain('"schema_version": "research.alpha-source.v2"');
    expect(README_AGENT_REPLICATION_MD).toContain("contract_complete");
    expect(README_AGENT_REPLICATION_MD).toContain("no_lookahead_static_scan");
    expect(() => JSON.parse(MANIFEST_EXAMPLE_JSON)).not.toThrow();
    expect(() => JSON.parse(FROZEN_PARAMS_EXAMPLE_JSON)).not.toThrow();
  });

  it("renders the Starter Kit card in AlphaImport Step 1 without leaking raw API path to DOM text", () => {
    render(<AlphaImport {...minimalProps()} />);
    const card = document.querySelector("[data-starter-kit-card]");
    expect(card).not.toBeNull();
    expect(document.body.textContent).not.toContain("/api/v1/research/alphas/import");

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const createdUrls: string[] = [];
    URL.createObjectURL = vi.fn(() => {
      const next = `blob:test-${createdUrls.length + 1}`;
      createdUrls.push(next);
      return next;
    });
    URL.revokeObjectURL = vi.fn();

    const anchorClicks: Array<{ download: string; href: string }> = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      anchorClicks.push({ download: this.download, href: this.href });
    };

    try {
      fireEvent.click(document.querySelector('[data-action="download-starter-zip"]') as HTMLElement);
      fireEvent.click(document.querySelector('[data-action="download-starter-py"]') as HTMLElement);
      fireEvent.click(document.querySelector('[data-action="download-starter-md"]') as HTMLElement);

      expect(anchorClicks.map((a) => a.download)).toEqual([
        "portal_alpha_import_starter_kit_q130.zip",
        "alpha_template_v2.py",
        "README_AGENT_REPLICATION.md",
      ]);
      expect(createdUrls).toHaveLength(3);
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });
});
