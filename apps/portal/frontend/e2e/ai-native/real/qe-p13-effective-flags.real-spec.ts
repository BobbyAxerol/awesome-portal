/**
 * QE-T003 · the core feature matrix gives the effective enabled / disabled reason for the right actor (A2 §17; S12-P13).
 * Lane BROWSER_DOMAIN_REAL.
 *
 * For each identity of the cell (ADMIN owner, USER member, non-member) in its own fresh session: every server-driven control
 * on 01–06 (`[data-action-id]`, rendered by ActionButton from one affordance) is compared with the snapshot the server
 * answers for that session at that moment: enabled exactly when the affordance is enabled (a local precondition may only
 * disable more, and then says so), and a disabled control's reason line carries the sentence of the server's `reason_code`
 * (the client's copy table, `state/axes.ts`, read from the source tree). Then the capability that differs by role: usage
 * totals asked for the WORKSPACE scope are answered WORKSPACE only to the Portal ADMIN, otherwise ACTOR with
 * `WORKSPACE_TOTALS_NOT_PERMITTED`, and the Context panel shows the scope the server applied with its reason. The module flag
 * off reason is QE-J12's; the run-creation refusal for a USER is QE-J09's.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { ROOT, observe, signedIn, writeReceipt } from "./cell";

const API = "/api/v1/quantbt/ai-native";
const NONCE = `${Date.now().toString(36)}`;
const AXES = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "src", "features", "ai-native", "state", "axes.ts"), "utf8");
/** The client's reason sentences (`ACTION_REASON_SENTENCES`), read from the source the cell was built from. */
const SENTENCES = new Map([...AXES.matchAll(/^\s+(AI_NATIVE_REASON_[A-Z0-9_]+): "([^"]+)",?$/gm)].map((m) => [m[1]!, m[2]!]));
const CONTRACT = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "control-api", "src", "ai-native", "session.contract.ts"), "utf8");
/** The server's action matrix (`AiNativeActionIdSchema`); a control tagged with another id (a plain read such as `authoring.sources`) is not part of it. */
const ACTION_IDS = new Set([...CONTRACT.slice(CONTRACT.indexOf("export const AiNativeActionIdSchema = z.enum(["), CONTRACT.indexOf("]);", CONTRACT.indexOf("export const AiNativeActionIdSchema = z.enum(["))).matchAll(/"([a-z_]+\.[a-z_]+)"/g)].map((m) => m[1]!));
const SCREENS = [["01", "s"], ["02", "write"], ["03", "refine"], ["04", "verify"], ["05", "read"], ["06", "next"]] as const;

type Affordance = { action_id: string; enabled: boolean; reason_code: string };

test.setTimeout(20 * 60_000);

async function send(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && /\/ai-native\/sessions(\/[^/]+\/messages)?$/.test(new URL(r.url()).pathname));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await posted).status()).toBeLessThan(300);
}

async function settled(context: BrowserContext, sessionId: string) {
  await expect.poll(async () => (await (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json()).axes.task, { timeout: 180_000, intervals: [1_000] })
    .toMatch(/^(IDLE|COMPLETED|FAILED|STOPPED|WAITING_INPUT)$/);
}

async function snapshot(context: BrowserContext, sessionId: string): Promise<{ workspace_id: string; snapshot_revision: unknown; available_actions: Affordance[] }> {
  return (await context.request.get(`${API}/sessions/${sessionId}/snapshot`)).json();
}

test("QE-P13-effective-flags: every server-driven control on 01–06 shows the actor's effective state and reason; workspace totals by role", async ({ browser }) => {
  expect(SENTENCES.size).toBeGreaterThan(40);
  expect(ACTION_IDS.size).toBeGreaterThan(30);
  const reads = new Set<string>();
  const locals = new Set<string>();
  /* A disabled reason line without `data-reason-kind` (S12-P4A asks every hard-coded disabled state to name its kind). */
  const untyped = new Set<string>();
  const titleOnly = new Set<string>();
  const assertions: string[] = [];
  const persistence: string[] = [];
  const network: ReturnType<typeof observe>["entries"] = [];
  const actors = [["cell-admin", "ADMIN"], ["cell-researcher", "USER"], ["cell-outsider", "USER (non-member)"]] as const;
  for (const [actor, role] of actors) {
    const context = await signedIn(browser, actor);
    const page = await context.newPage();
    const observed = observe(page);
    await page.goto(`${ROOT}/start`);
    await send(page, `QE-P13 ${NONCE}: effective capabilities for ${actor}.`);
    await page.waitForURL(/\/s\/ses_[a-z2-7]{20}$/, { timeout: 60_000 });
    const sessionId = /\/(ses_[a-z2-7]{20})$/.exec(page.url())![1]!;
    await settled(context, sessionId);
    const counted: string[] = [];
    for (const [screen, path] of SCREENS) {
      await page.goto(`${ROOT}/${path}/${sessionId}`);
      await expect(page.locator("main")).toBeVisible({ timeout: 60_000 });
      await page.waitForLoadState("networkidle").catch(() => undefined);
      const snap = await snapshot(context, sessionId);
      /* One action id may be published several times with different targets (drafts.create from a template or from a registered version). */
      const byId = new Map<string, Affordance[]>();
      for (const a of snap.available_actions) byId.set(a.action_id, [...(byId.get(a.action_id) ?? []), a]);
      const controls = page.locator("[data-action-id]:not([data-action-id='absent'])");
      const n = await controls.count();
      let checked = 0;
      for (let i = 0; i < n; i += 1) {
        const control = controls.nth(i);
        if (!(await control.isVisible())) continue;
        const id = (await control.getAttribute("data-action-id"))!;
        if (!ACTION_IDS.has(id)) {
          reads.add(`${screen} ${id}`);
          continue;
        }
        const group = byId.get(id) ?? [];
        expect(group.length, `${actor} ${screen}: the control ${id} is drawn from an affordance the server published`).toBeGreaterThan(0);
        /* Read-only DOM read: the control is an ActionButton span (button + reason line) or a button carrying the id itself,
           whose reason is the element its aria-describedby names. */
        const state = await control.evaluate((el) => {
          const button = (el.tagName === "BUTTON" ? el : el.querySelector("button")) as HTMLButtonElement | null;
          const described = button?.getAttribute("aria-describedby");
          const reasonEl = el.querySelector("[data-reason]") ?? (described ? document.getElementById(described) : null);
          return { hasButton: button !== null, disabled: button?.disabled ?? false, reason: reasonEl?.textContent ?? "", kind: reasonEl?.getAttribute("data-reason-kind") ?? null, title: button?.getAttribute("title") ?? "" };
        });
        if (!state.hasButton) continue;
        const disabled = state.disabled;
        const reason = state.reason.replace(/\s+/g, " ").trim();
        let verdict: string;
        if (!disabled) {
          expect(group.some((a) => a.enabled), `${actor} ${screen} ${id} drawn enabled: the server enables it (${group.map((a) => a.reason_code).join(", ")})`).toBe(true);
          verdict = "enabled";
        } else {
          const match = group.find((a) => !a.enabled && SENTENCES.has(a.reason_code) && reason.includes(SENTENCES.get(a.reason_code)!));
          if (match) {
            verdict = `disabled ${match.reason_code}`;
          } else {
            /* The screen's own precondition (a local block, typed by kind): allowed to disable more than the server, and to word a
               disabled state its own way; it must say why. Recorded, so a screen that bypasses the shared copy is visible. */
            if (reason === "") {
              /* No reason on the page: only the title (a mouse-only hint) may say why. Recorded as a finding, still not silent. */
              expect(state.title, `${actor} ${screen} ${id} disabled says why somewhere`).not.toBe("");
              titleOnly.add(`${screen} ${id}: title "${state.title.slice(0, 80)}"`);
            }
            if (state.kind === null && reason !== "") untyped.add(`${screen} ${id}: "${reason}"`);
            /* An enabled row of this id may be for another target (navigation.resolve: alpha_import is offered only without a session); the control does not show its target. */
            const serverSays = group.some((a) => a.enabled) ? "enabled for some target of this id" : group.map((a) => a.reason_code).join(" / ");
            verdict = `local block (${state.kind}) "${reason}" · server ${serverSays}`;
            locals.add(`${screen} ${id}: "${reason}" (server ${serverSays})`);
          }
        }
        checked += 1;
        counted.push(`${screen} ${id} ${verdict}`);
      }
      assertions.push(`${actor} (${role}) ${screen}: ${checked} server-driven control(s) = snapshot ${String(snap.snapshot_revision)} affordances`);
    }
    assertions.push(`${actor} (${role}) controls checked: ${counted.join("; ")}`);
    if (reads.size > 0) assertions.push(`controls tagged with an id outside the action matrix (plain reads, not counted): ${[...reads].join(", ")}`);
    reads.clear();

    /* The role-dependent capability: workspace totals. */
    const workspaceId = (await snapshot(context, sessionId)).workspace_id;
    const totals = await (await context.request.get(`${API}/usage/totals?workspace_id=${workspaceId}&scope=WORKSPACE`)).json();
    if (role === "ADMIN") {
      expect(totals).toMatchObject({ scope_requested: "WORKSPACE", scope_applied: "WORKSPACE", scope_reason: null });
    } else {
      expect(totals).toMatchObject({ scope_requested: "WORKSPACE", scope_applied: "ACTOR", scope_reason: "WORKSPACE_TOTALS_NOT_PERMITTED" });
    }
    await page.goto(`${ROOT}/s/${sessionId}`);
    await page.getByRole("tab", { name: "Context" }).first().click();
    /* Context › provider opens the Provider drawer (capabilities, consents, usage); the totals block is one of its sections. */
    await page.locator("[data-provider-open]").first().click();
    const drawer = page.getByRole("dialog");
    const block = drawer.locator("[data-usage-totals]");
    if (!(await block.isVisible().catch(() => false))) {
      await drawer.locator("summary", { hasText: "usage totals by capability" }).first().click().catch(() => undefined);
    }
    await expect(block).toBeVisible({ timeout: 60_000 });
    await block.getByRole("button", { name: "workspace" }).click();
    await expect(page.locator("[data-usage-totals='WORKSPACE']")).toContainText(` · ${totals.scope_applied} · `, { timeout: 60_000 });
    const shown = ((await page.locator("[data-usage-totals='WORKSPACE']").textContent()) ?? "").replace(/\s+/g, " ").trim();
    if (role !== "ADMIN") expect(shown).toContain("workspace totals are not permitted for your role · your own sessions shown");
    else expect(shown).not.toContain("not permitted");
    assertions.push(`${actor} (${role}) usage totals asked WORKSPACE → server ${totals.scope_applied}${totals.scope_reason ? ` ${totals.scope_reason}` : ""}; the Context panel reads "${shown.slice(0, 200)}"`);
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "Conversation" }).first().click();
    await page.reload();
    await expect(page.locator("main")).toBeVisible();
    persistence.push(`${actor}: every screen's controls compared with a snapshot read right after the screen settled; the totals scope read from GET usage/totals`);
    network.push(...observed.entries);
    await context.close();
  }
  if (titleOnly.size > 0) assertions.push(`finding: disabled controls whose reason is only in the title (mouse-only): ${[...titleOnly].join("; ")}`);
  if (untyped.size > 0) assertions.push(`finding: disabled reason lines without data-reason-kind: ${[...untyped].join("; ")}`);
  if (locals.size > 0) assertions.push(`disabled with the screen's own typed precondition instead of the server's reason sentence (recorded, not a wrong state): ${[...locals].join("; ")}`);
  writeReceipt({
    test_id: "QE-P13-effective-flags",
    mapped_requirement_ids: ["QE-T003"],
    lane: "BROWSER_DOMAIN_REAL",
    status: test.info().errors.length === 0 ? "PASS" : "FAIL",
    actors: actors.map(([a]) => a), actor_roles: ["ADMIN", "USER", "USER"], provider_mode: "TEST_ADAPTER",
    assertions, network, canonical_run_refs: [],
    persistence_assertion_refs: persistence,
    expected_source_refs: ["GET /ai-native/sessions/{id}/snapshot available_actions (enabled, reason_code) per actor", "GET /ai-native/usage/totals?scope=WORKSPACE per actor", "state/axes.ts ACTION_REASON_SENTENCES (the client copy of each reason code)"],
    limitation: "each actor in its own fresh session (no experiment, draft or run, so most actions read their typed precondition reasons); the module flag-off reason is QE-J12's receipt and the run-creation refusal for a USER is QE-J09's; controls the hi-fi has without an affordance (AbsentAction) are not part of the server matrix and are not counted",
  });
});
