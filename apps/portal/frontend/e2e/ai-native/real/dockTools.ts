/**
 * A4-B (QA-04, F63): the routed dock tools of 01 and 05 read against the session's own action rows on the cell.
 *
 * A tool is enabled exactly when the snapshot's row for the action its target performs is enabled; otherwise it is disabled
 * and its reason line (`aria-describedby`) names it, with the server's `reason_detail` in the disclosure when the row has one.
 * Observe only: the rows come from GET snapshot, the states from the page; nothing is routed, stubbed or injected.
 */
import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test";

/** The session action each routed tool's target performs (`requires` of `OpenFocusButton`). */
export const DOCK_ACTION = {
  Check: "authoring.validate",
  "Update chart": "preview.request",
  "Review changes": "proposal.apply",
  "Run with QuantBT": "experiments.approve",
} as const;
export type DockLabel = keyof typeof DOCK_ACTION;
export const DOCK_LABELS = Object.keys(DOCK_ACTION) as DockLabel[];

export interface ActionRow {
  action_id: string;
  enabled: boolean;
  reason_code: string;
  reason_detail?: string | null;
}

export interface ToolState {
  enabled: boolean;
  reason: string | null;
  kind: string | null;
  detail: string | null;
}

/** The page's state of one tool: enabled, and its reason line, kind and detail when it has them. Read in one evaluation: a tool re-renders
 *  when the snapshot's rows or the run's evidence land, and an id read a moment earlier may no longer be in the document (DX-485). */
export async function toolState(page: Page, group: Locator, label: string): Promise<ToolState> {
  const button = group.getByRole("button", { name: label, exact: true });
  await expect(button).toBeVisible({ timeout: 60_000 });
  void page; // kept in the signature for the callers; the read is one evaluation on the button
  return button.evaluate((el) => {
    const enabled = !(el as HTMLButtonElement).disabled && el.getAttribute("aria-disabled") !== "true";
    const describedBy = el.getAttribute("aria-describedby");
    const line = describedBy ? document.getElementById(describedBy) : null;
    if (!line) return { enabled, reason: null, kind: null, detail: null };
    const reason = (line.textContent ?? "").trim().replace(/\s+/g, " ");
    const kind = line.getAttribute("data-reason-kind");
    /* The disclosure follows the reason line inside the same group (OpenFocusButton draws them as siblings). */
    const next = line.nextElementSibling;
    const detail = next && next.tagName === "DETAILS" ? (next.textContent ?? "").replace(/^details/, "").trim() : null;
    return { enabled, reason, kind, detail };
  });
}

/** The session's action rows, as the server publishes them now. */
export async function actionRows(context: BrowserContext, api: string, sessionId: string): Promise<ActionRow[]> {
  const response = await context.request.get(`${api}/sessions/${sessionId}/snapshot`);
  expect(response.status(), "GET snapshot").toBe(200);
  return ((await response.json()).available_actions ?? []) as ActionRow[];
}

/**
 * Every routed tool of `group` against the rows: enabled iff its row is; a disabled one has a reason line naming it, never the
 * NOT_BUILT kind, and the row's own detail when it has one. Returns one assertion line per tool and the states read.
 */
export async function expectToolsMatchRows(page: Page, group: Locator, rows: readonly ActionRow[], where: string, labels: readonly DockLabel[] = DOCK_LABELS): Promise<{ lines: string[]; states: Record<string, ToolState> }> {
  const lines: string[] = [];
  const states: Record<string, ToolState> = {};
  for (const label of labels) {
    const row = rows.find((item) => item.action_id === DOCK_ACTION[label]) ?? null;
    const expected = row?.enabled === true;
    /* The snapshot read on the page may land after ours: poll the page until it agrees, then read once. */
    await expect.poll(async () => (await toolState(page, group, label)).enabled, { timeout: 60_000, message: `${where}: ${label} enabled = row ${DOCK_ACTION[label]} enabled (${row ? `${row.enabled} ${row.reason_code}` : "no row"})` }).toBe(expected);
    const state = await toolState(page, group, label);
    states[label] = state;
    if (expected) {
      expect(state.reason, `${where}: ${label} enabled with no reason line`).toBeNull();
    } else {
      expect(state.reason, `${where}: ${label} disabled names itself in its reason`).toMatch(new RegExp(`^${label} · .+`));
      expect(state.kind, `${where}: ${label} is a typed rule, never missing work`).not.toBe("NOT_BUILT");
      if (row?.reason_detail) expect(state.detail, `${where}: ${label} shows the row's own detail`).toBe(row.reason_detail);
    }
    lines.push(`${where}: ${label} · row ${DOCK_ACTION[label]} ${row ? `enabled ${row.enabled} ${row.reason_code}${row.reason_detail ? ` "${row.reason_detail}"` : ""}` : "absent"} → page ${state.enabled ? "enabled, no reason" : `disabled "${state.reason}" kind ${state.kind}${state.detail ? ` detail "${state.detail}"` : ""}`}`);
  }
  return { lines, states };
}
