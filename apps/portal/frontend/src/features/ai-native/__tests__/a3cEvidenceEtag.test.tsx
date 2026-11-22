/**
 * A3-C item 5 (A3 §13.2): the evidence card states the ETag rule. The agent reads the Hub without methodology claims, so its
 * full-Hub ETag differs from the Evidence Hub page's at the same revision (the page carries the person's claims); the card names
 * the ETag as the agent read's and says to compare revisions, never two ETags of different representations as one payload.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import { ETAG_ABSENT, ETAG_RULE, EvidenceCard } from "../screens/EvidenceCard";
import { evidenceCard } from "./fixtures";

afterEach(cleanup);

describe("A3-C · evidence ETag rule", () => {
  it("labels the ETag as the agent read's and states the rule on the value, with and without an ETag", () => {
    const etag = `W/"p13h1_${"a".repeat(64)}"`;
    render(<MemoryRouter><EvidenceCard card={{ ...evidenceCard(), etag }} /></MemoryRouter>);
    expect(screen.getByText("agent etag")).toBeTruthy();
    const value = screen.getByText(etag);
    expect(value.getAttribute("title")).toBe(`${etag} · ${ETAG_RULE}`);
    expect(ETAG_RULE).toMatch(/compare revisions, not ETags/);
    cleanup();
    render(<MemoryRouter><EvidenceCard card={{ ...evidenceCard(), etag: null }} /></MemoryRouter>);
    expect(screen.getByText(ETAG_ABSENT).getAttribute("title")).toBe(ETAG_RULE);
  });
});
