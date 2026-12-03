// The expand marks of the tree rows are plain characters, and the toggle of automatic detection is a bordered button: they
// are styled by different classes, so that a rule for one cannot reach the other (it did, once: the marks were boxes).

import { type Page, expect, test } from '@playwright/test';
import { loadExample } from './fixture.js';

async function ready(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { doe?: { ready: boolean } }).doe?.ready === true);
}

const border = (page: Page, selector: string): Promise<string> => page.locator(selector).first().evaluate((el) => getComputedStyle(el).borderTopWidth);

test('the expand marks of the tree have no border, for a row with children and for a leaf, and show the same characters as the files view', async ({ page }) => {
  await ready(page);
  await loadExample(page);
  const marks = page.locator('#tree .tree-row .toggle');
  expect(await marks.count()).toBeGreaterThan(2);
  for (const mark of await marks.all()) {
    expect(await mark.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px');
    expect(await mark.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  }
  // a row with children shows a character of the files view's, and a leaf shows nothing
  const texts = (await marks.allTextContents()).map((text) => text.trim());
  expect(texts.some((text) => text === '▸' || text === '▾')).toBe(true);
  expect(texts.every((text) => text === '' || text === '▸' || text === '▾')).toBe(true);
});

test('the toggle of automatic detection keeps its border', async ({ page }) => {
  await ready(page);
  expect(await border(page, '#detect-auto-box')).toBe('1px');
  await expect(page.locator('#detect-auto-box')).toHaveClass(/auto-toggle/);
  await expect(page.locator('#detect-auto-box')).not.toHaveClass(/(^|\s)toggle(\s|$)/);
});
