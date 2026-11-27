/**
 * Test reading of the shared absence cell (`AbsentValue`): a muted dash on screen, the reason only in the tooltip and the accessible name.
 * Tests assert the dash and the reason through these helpers instead of searching the cell for the old visible words.
 */
export const DASH = "\u2014";

/** Every absent-value element at or under `root`. */
export const absentIn = (root: Element | null): Element[] => (root === null ? [] : [...(root.matches(".exec-absent") ? [root] : []), ...root.querySelectorAll(".exec-absent")]);

/** The reason of the first absent value under `root` (tooltip), or `null` when it has none or there is no absent value. */
export const reasonOf = (root: Element | null): string | null => absentIn(root)[0]?.getAttribute("title") ?? null;

/** The accessible names of every absent value under `root`. */
export const absentNames = (root: Element | null): string[] => absentIn(root).map((node) => node.getAttribute("aria-label") ?? "");

/** True when `root` shows an absent value and nothing else in the way of a figure. */
export const isDash = (root: Element | null): boolean => root !== null && absentIn(root).length > 0 && (root.textContent ?? "").trim() === DASH;

/**
 * Everything a reader of the cell is told: its text, and every tooltip and accessible name under it (where the shared absence cell keeps
 * its reason). For assertions about the words a cell carries now that the screen itself prints only a dash.
 */
export function seen(root: Element | null | undefined): string {
  if (!root) return "";
  const parts = [root.textContent ?? ""];
  for (const node of [root, ...root.querySelectorAll("[title], [aria-label]")]) {
    for (const name of ["title", "aria-label"]) {
      const value = node.getAttribute(name);
      if (value) parts.push(value);
    }
  }
  return parts.join(" · ");
}
