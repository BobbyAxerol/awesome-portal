/**
 * ANPI-P7 responsive acceptance: fixture browser evidence only. Every pane remains
 * mounted; pane selection is reader state, never an action grant or compute.
 * Linux qualification may supply its pinned Chromium config; the repo lane uses
 * the standard AI Native config and its actual configured browser.
 */
import { expect, test } from '@playwright/test';
import { axe, lane, open, outDir, quiet, ROOT, writeJson } from './harness';
import { providerScenario } from './sc-provider';
import { analysisScenario } from './sc-analysis';
import { authoringScenario } from './sc-authoring';
import { batchScenario } from './sc-batch';
import { memoryScenario } from './sc-memory';
import { s11ReadScenario } from './sc-s11';
import { SID } from '../../src/features/ai-native/__tests__/fixtures';

const CASES = [
 ['01', () => providerScenario(), `/s/${SID}`],
 ['02-analysis', () => analysisScenario(), '/write'],
 ['02-authoring', () => authoringScenario(), `/write/${SID}`],
 ['03', () => authoringScenario(), `/refine/${SID}`],
 ['04', () => batchScenario({ start: 'ready' }), `/verify/${SID}`],
 ['05', () => memoryScenario(), `/read-results/${SID}`],
 ['05-chart', () => s11ReadScenario(), `/read-results/${SID}`],
 ['06', () => memoryScenario({ start: 'child' }), `/next/${SID}`],
] as const;
const WIDTHS = [[390, 844], [660, 900], [1280, 800], [1440, 900], [1680, 1050]] as const;

for (const [key, scenario, path] of CASES) {
  test(`P7 panes, composer and keyboard · ${key}`, async ({ browser }) => {
    const l = await lane(browser, scenario());
    const rows: unknown[] = [];
    try {
      await open(l.page, l.stub, ROOT + path, '.an-shell');
      for (const [width, height] of WIDTHS) {
        await l.page.setViewportSize({ width, height });
        await quiet(l.page, l.stub);
        const writes = l.stub.net.writes().length;
        const scope = await l.page.locator('[data-selected-work]').textContent();
        const panes = l.page.getByRole('navigation', { name: 'Workspace panes' });
        if (width < 1024) {
          await expect(panes).toBeVisible();
          for (const control of await panes.getByRole('button').all()) {
            expect((await control.boundingBox())!.height, 'mobile pane controls meet the touch target').toBeGreaterThanOrEqual(44);
          }
          await panes.getByRole('button', { name: 'Workspace', exact: true }).click();
          await expect(l.page.locator('.an-centre')).toBeVisible();
          await expect(l.page.locator('.an-left')).toBeHidden();
          await expect(l.page.locator('.an-agent')).toBeHidden();
          const centre = await l.page.locator('.an-centre').boundingBox();
          expect(centre!.width, 'workspace must not collapse to zero').toBeGreaterThan(300);
          await panes.getByRole('button', { name: 'Agent', exact: true }).click();
          await expect(l.page.locator('.an-agent')).toBeVisible();
          const message = l.page.getByRole('textbox', { name: 'Message', exact: true });
          await expect(message).toBeVisible();
          for (const control of await l.page.locator('.an-composer-row button').all()) {
            const target = await control.boundingBox();
            const debug = await control.evaluate(el => ({text:el.textContent, minHeight:getComputedStyle(el).minHeight, minWidth:getComputedStyle(el).minWidth, innerWidth:innerWidth}));
            expect(target!.height, `mobile composer touch height: ${JSON.stringify(debug)}`).toBeGreaterThanOrEqual(44);
            expect(target!.width, `mobile composer touch width: ${JSON.stringify(debug)}`).toBeGreaterThanOrEqual(44);
          }
          const editable = await message.isEnabled();
          const draft = `P7 draft survives pane switch · ${key} · ${width}`;
          if (editable) await message.fill(draft);
          await l.page.evaluate(() => window.scrollTo(0, 0));
          await l.page.screenshot({ path: `${outDir()}/p7-${key}-${width}-agent.png`, fullPage: true });
          await panes.getByRole('button', { name: 'Layers & tools', exact: true }).click();
          await expect(l.page.getByRole('tab', { name: 'Layers', exact: true })).toBeVisible();
          await expect(l.page.locator('.an-agent')).toBeHidden();
          const skip = l.page.getByRole('link', { name: 'Skip to conversation', exact: true });
          await skip.focus();
          await l.page.keyboard.press('Enter');
          await expect(l.page.locator('.an-agent')).toBeVisible();
          await expect(panes.getByRole('button', { name: 'Agent', exact: true })).toHaveAttribute('aria-pressed', 'true');
          if (editable) await expect(message).toBeFocused();
          else await expect(l.page.locator('.an-agent [role="tab"][aria-selected="true"]')).toBeFocused();
          if (editable) await expect(message).toHaveValue(draft);
          const agentBounds = await l.page.locator('.an-agent').boundingBox();
          const composerBounds = await l.page.locator('.an-composer').boundingBox();
          expect(composerBounds!.x).toBeGreaterThanOrEqual(agentBounds!.x - 1);
          expect(composerBounds!.x + composerBounds!.width).toBeLessThanOrEqual(agentBounds!.x + agentBounds!.width + 1);
          expect((await axe(l.page)).violations, `${key}/${width}: Agent axe`).toEqual([]);
          await panes.getByRole('button', { name: 'Workspace', exact: true }).click();
        } else {
          await expect(panes).toBeHidden();
          for (const selector of ['.an-left', '.an-centre', '.an-agent']) await expect(l.page.locator(selector)).toBeVisible();
          expect((await l.page.locator('.an-centre').boundingBox())!.width).toBeGreaterThan(300);
        }
        const plot = l.page.locator('[data-chart-plot]').first();
        if (await plot.count()) {
          expect((await plot.boundingBox())!.height, `${key}/${width}: chart plot height`).toBeGreaterThanOrEqual(110);
          const returnControl = plot.getByRole('button', { name: 'Back to chart controls', exact: true });
          await returnControl.focus();
          await expect(returnControl).toBeFocused();
          await l.page.keyboard.press('Enter');
          await expect(l.page.locator('.an-cs-viewbar button:not([disabled])').first()).toBeFocused();
          const previousBar = l.page.locator('.an-cs-inspector-keys button').filter({ hasText: 'previous bar' });
          const clearCursor = l.page.locator('.an-cs-inspector-keys button').filter({ hasText: 'clear cursor' });
          if (await clearCursor.isEnabled()) await clearCursor.click();
          await expect(previousBar).toBeEnabled();
          await previousBar.click();
          await expect(l.page.locator('[data-inspector-values]')).toBeVisible();
          const valuesReturn = l.page.getByRole('button', { name: 'Back to bar controls', exact: true });
          await valuesReturn.focus();
          await l.page.keyboard.press('Enter');
          await expect(l.page.locator('.an-cs-inspector-keys button:not([disabled])').first()).toBeFocused();
        }
        const toolbarReturn = l.page.locator('.an-dock-tools [data-panel-return]').first();
        if (await toolbarReturn.count()) {
          await toolbarReturn.focus();
          await l.page.keyboard.press('Enter');
          await expect(l.page.locator('[aria-label="Dock"] [aria-selected="true"]')).toBeFocused();
        }
        const overflow = await l.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${key}/${width}: horizontal page overflow`).toBeLessThanOrEqual(1);
        expect(await l.page.locator('[data-selected-work]').textContent()).toBe(scope);
        expect(l.stub.net.writes().length, 'view changes must not emit mutations').toBe(writes);
        const accessibility = await axe(l.page);
        expect(accessibility.violations, `${key}/${width}: Workspace axe`).toEqual([]);
        rows.push({ width, height, overflow, axe: accessibility, writes, scope,
          workspace: await l.page.locator('.an-centre').boundingBox(),
          plot: await plot.count() ? await plot.boundingBox() : null });
        await l.page.evaluate(() => window.scrollTo(0, 0));
        await l.page.screenshot({ path: `${outDir()}/p7-${key}-${width}-workspace.png`, fullPage: true });
      }
      expect(l.console.filter(line => line.startsWith('pageerror:'))).toEqual([]);
      expect(l.stub.ledger.failures, 'fixture bodies must match published API schemas').toEqual([]);
    } finally {
      writeJson(`p7-responsive-${key}.json`, { label: 'UI_FIXTURE_BROWSER', rows, console: l.console, zod: l.stub.ledger, native_posts: 0, compute_posts: 0 });
      await l.close();
    }
  });
}
