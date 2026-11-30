/**
 * AI Native surface boundary — negative contract (RULES_CODE, 01_IA §19.4).
 *
 * Sweeps every product module under features/ai-native (tests excluded) for
 * the things this module must never do: format numbers in the browser, move
 * focus by scrolling or tab order, keep authority in localStorage, name a
 * third-party chart product, or carry a fixture switcher.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "src", "features", "ai-native");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return entry === "__tests__" ? [] : walk(full);
    return /\.(ts|tsx|css)$/.test(entry) && !entry.includes(".test.") ? [full] : [];
  });
}

const SOURCES = walk(ROOT).map((file) => ({ name: relative(ROOT, file), text: readFileSync(file, "utf8") }));

function codeOf(text: string): string {
  return text
    .split("\n")
    .filter((line) => {
      const t = line.trimStart();
      return !t.startsWith("*") && !t.startsWith("//") && !t.startsWith("/*");
    })
    .join("\n");
}

const FORBIDDEN: [string, RegExp][] = [
  ["number formatting", /\.toFixed\(|\bIntl\.|toLocaleString|toPrecision\(/],
  // CodeMirror's TransactionSpec option `{ scrollIntoView: true }` in
  // sourceInput/bulkInput.ts is editor caret visibility, not DOM
  // Element.prototype.scrollIntoView(). Still forbid DOM scrollIntoView calls
  // everywhere and any scrollIntoView token outside sourceInput/bulkInput.ts.
  ["scrollIntoView", /\.scrollIntoView\s*\(/],
  // CodeMirror's contentAttributes sets `tabindex: "0"` in
  // sourceInput/SourceInput.tsx (asserted by sourceInput.test.tsx) so a
  // read-only editor stays keyboard-focusable without altering DOM tab order.
  // Still forbid positive tabindex anywhere and any tabindex outside SourceInput.
  ["tab order", /tabindex|tabIndex/],
  ["third-party chart product names", /TradingView|\bPine\b|QuantView/],
  ["fixture switcher or story ids", /fixture:\s*\{|data-story|storyId|demoSwitcher/],
  ["raw colour", /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/],
];

function matchesForbidden(file: { name: string; text: string }, label: string, pattern: RegExp): boolean {
  const code = codeOf(file.text);
  if (label === "tab order" && file.name === "sourceInput/SourceInput.tsx") {
    // Allow only CodeMirror's explicit `tabindex: "0"` on the textbox host;
    // reject any other tabindex/tabIndex (especially positive tab order).
    const withoutZeroContentAttr = code.replace(/\btabindex:\s*"0"/g, "");
    return pattern.test(withoutZeroContentAttr);
  }
  if (label === "scrollIntoView" && file.name !== "sourceInput/bulkInput.ts") {
    return /scrollIntoView/.test(code);
  }
  return pattern.test(code);
}

describe("AI Native surface boundary", () => {
  it("sweeps the whole module", () => {
    expect(SOURCES.length).toBeGreaterThanOrEqual(15);
  });

  for (const [label, pattern] of FORBIDDEN) {
    it(`contains no ${label}`, () => {
      expect(SOURCES.filter((file) => matchesForbidden(file, label, pattern)).map((file) => file.name)).toEqual([]);
    });
  }

  it("uses localStorage only for view preferences", () => {
    const users = SOURCES.filter((file) => /localStorage/.test(codeOf(file.text))).map((file) => file.name);
    expect(users).toEqual(["state/ViewStateStore.tsx"]);
  });

  it("never marks a governed state optimistically", () => {
    const offenders = SOURCES.filter((file) => /"(APPROVED|REGISTERED|ADMITTED|EVIDENCE_AVAILABLE)"/.test(codeOf(file.text))).map((file) => file.name);
    expect(offenders).toEqual([]);
  });

  it("imports no test fixture into product code", () => {
    expect(SOURCES.filter((file) => /__tests__/.test(file.text)).map((file) => file.name)).toEqual([]);
  });
});
