/**
 * S12-P12 (p12b, A2 §11.4 "long source") · the source editor scrolls inside
 * its pane. On the cell (QE-P12-long-source, d1113d4a images) a 2 452-line
 * source on 02 made the editor 41 713 px tall at 1440×900: the gutter's
 * `<pre>` (17 px per line, overflow hidden but still its content height)
 * stretched the flex row, the textarea grew with it and never scrolled
 * (scrollTop 0, scrollHeight = clientHeight), and the dock pane scrolled
 * instead, so Save and Check sat 40 865 px above the viewport once the caret
 * was at the end. jsdom has no layout, so these checks read the stylesheet
 * (the pattern of nextVersion / refineCandidate tests); the real-lane spec
 * measures the boxes after the cell is rebuilt.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PortalApiError } from "../../../lib/api";
import { toAiNativeRefusal } from "../api/aiNativeRefusal";
import { saveOutcomeOf } from "../state/drafts";

const css = readFileSync(join(process.cwd(), "src", "features", "ai-native", "aiNative.css"), "utf8");
const inputCss = readFileSync(join(process.cwd(), "src", "features", "ai-native", "sourceInput", "sourceInput.css"), "utf8");

/** Every declaration block whose selector list contains `selector` exactly, joined. */
function blocksOf(selector: string, stylesheet = css): string {
  const out: string[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  for (let match = pattern.exec(stylesheet); match; match = pattern.exec(stylesheet)) {
    const selectors = match[1]!.replace(/\/\*[\s\S]*?\*\//g, "").split(",").map((part) => part.trim());
    if (selectors.includes(selector)) out.push(match[2]!);
  }
  return out.join("\n");
}

describe("S12-P12 long source · the editor scrolls in its pane", () => {
  it("the source body bounds the viewport; the model gutter cannot grow it to the full document", () => {
    expect(blocksOf(".an-src-body")).toMatch(/height:\s*calc\(var\(--an-source-rows/);
    expect(blocksOf(".an-src-body")).toMatch(/overflow:\s*hidden/);
    expect(blocksOf(".an-source-input .cm-scroller", inputCss)).toMatch(/overflow:\s*auto/);
    expect(blocksOf(".an-source-input .cm-editor", inputCss)).toMatch(/max-height:\s*100%/);
  });

  it("on 02 the editor takes the dock height left under the toolbar and shrinks to it, never below a few lines", () => {
    expect(blocksOf("[data-path-a-dock]")).toMatch(/display:\s*flex/);
    expect(blocksOf("[data-path-a-dock]")).toMatch(/flex-direction:\s*column/);
    expect(blocksOf("[data-path-a-dock]")).toMatch(/min-height:\s*0/);
    expect(blocksOf("[data-path-a-dock] .an-src-body")).toMatch(/flex:\s*1 1 auto/);
    expect(blocksOf("[data-path-a-dock] .an-src-body")).toMatch(/min-height:\s*\d+px/);
    expect(blocksOf("[data-path-a-dock] .an-src-editor")).toMatch(/flex:\s*1 1 auto/);
    expect(blocksOf("[data-path-a-dock] > .an-path-a-source")).toMatch(/flex:\s*1 1 auto/);
  });
});

describe("S12-P12 long source · a refused save says why", () => {
  /* On the cell 02 showed "DRAFT_SOURCE_TOO_LARGE · The server refused this request." for a 262 145-byte source: typed, but
     neither the limit nor "nothing was saved". The screen copy stays fixed (never the server's sentence). */
  it("DRAFT_SOURCE_TOO_LARGE names the byte limit and that nothing was saved; the editor line keeps the code first", () => {
    const refusal = toAiNativeRefusal(new PortalApiError("The source is larger than 262 144 UTF-8 bytes; nothing was saved.", 413, "DRAFT_SOURCE_TOO_LARGE", "req_1"));
    expect(refusal.message).toBe("the source is larger than 262 144 UTF-8 bytes · nothing was saved · shorten it, then Save again");
    expect(refusal.code).toBe("DRAFT_SOURCE_TOO_LARGE");
    const outcome = saveOutcomeOf(new PortalApiError("x", 413, "DRAFT_SOURCE_TOO_LARGE", null), refusal.message);
    expect(outcome).toEqual({ kind: "REFUSED", code: "DRAFT_SOURCE_TOO_LARGE", message: "the source is larger than 262 144 UTF-8 bytes · nothing was saved · shorten it, then Save again" });
  });

  it("DRAFT_SOURCE_NOT_UTF8 says the bytes are not UTF-8 text and nothing was saved", () => {
    expect(toAiNativeRefusal(new PortalApiError("x", 422, "DRAFT_SOURCE_NOT_UTF8", null)).message).toBe("the source is not valid UTF-8 text · nothing was saved");
  });
});
